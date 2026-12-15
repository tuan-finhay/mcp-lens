// OpenAI-compatible Chat Completions adapter. No credentials are added to trace payloads.
export function normalizeConnection(input, previous) {
  const url = new URL(input.baseUrl);
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('Base URL must be HTTP(S), without credentials, query or fragment.');
  if(url.protocol === 'http:' && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw Error('Use HTTPS for remote LLM providers.');
  const baseUrl=url.href.replace(/\/+$/,'').replace(/\/chat\/completions$/,'');
  const apiKey=input.apiKey === undefined ? (previous?.baseUrl === baseUrl ? previous.apiKey : '') : input.apiKey;
  if(typeof apiKey !== 'string' || apiKey.length>4096 || /[\r\n]/.test(apiKey)) throw Error('Invalid API key.');
  return {baseUrl,apiKey};
}
export function normalizeConfig(input, previous) {
  const {baseUrl,apiKey}=normalizeConnection(input,previous);
  if(typeof input.model !== 'string' || !input.model.trim() || input.model.length > 200) throw Error('Enter a model ID.');
  if(input.judgeModel!=null&&(typeof input.judgeModel!=='string'||input.judgeModel.length>200))throw Error('Invalid judge model ID.');
  const judgeModel=input.judgeModel?.trim();
  const maxRounds=Number(input.maxRounds ?? 6), maxTokens=Number(input.maxTokens ?? 2048);
  if(!Number.isInteger(maxRounds) || maxRounds<1 || maxRounds>100) throw Error('LLM rounds must be between 1 and 100.');
  if(!Number.isInteger(maxTokens) || maxTokens<16 || maxTokens>8192) throw Error('Output limit must be between 16 and 8192 tokens per round.');
  const tokenParameter=input.tokenParameter || 'auto';
  const reasoningEffort=input.reasoningEffort || 'auto';
  if(!['auto','none','minimal','low','medium','high','xhigh'].includes(reasoningEffort))throw Error('Invalid reasoning effort.');
  if(!['auto','max_tokens','max_completion_tokens'].includes(tokenParameter)) throw Error('Invalid token parameter.');
  const rates=input.rates;
  if (rates!==undefined && ![rates?.input,rates?.output].every(n=>Number.isFinite(n) && n>=0 && n<=1e9))
    throw Error('Set both input and output prices in USD per million tokens, or leave both blank.');
  return {baseUrl,model:input.model.trim(),...(judgeModel?{judgeModel}:{}),apiKey,...(rates ? {rates:{input:rates.input,output:rates.output}} : {}),maxRounds,maxTokens,tokenParameter,reasoningEffort,includeUsage:input.includeUsage !== false};
}
export function publicConfig(config) { if(!config)return null; const {apiKey,...safe}=config; return {...safe,hasKey:Boolean(apiKey)}; }
export function redact(value,key) { const text=typeof value === 'string' ? value : JSON.stringify(value); return key ? text.split(key).join('[redacted]') : text; }
// One budget per agent turn. Stream fragments can repeat a tool index and
// providers may use sparse indexes, so count distinct calls, not index values.
export async function completion(config, request, {signal,usedToolCalls=0,onRaw,onUpdate=()=>{},onHeaders=()=>{},onFirstToken=()=>{}}={}) {
  const limit=Math.max(24,2*(config.maxRounds??6));
  const remaining=limit-usedToolCalls;
  const response=await fetch(`${config.baseUrl}/chat/completions`,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Accept:'text/event-stream, application/json',...(config.apiKey ? {Authorization:`Bearer ${config.apiKey}`} : {})},body:JSON.stringify(request),signal});
  onHeaders({status:response.status,requestId:response.headers.get('x-request-id')});
  // Bound the stream including error bodies, so a stalled/misbehaving provider cannot grow RAM forever.
  const reader=response.body?.getReader(); if(!reader)throw Error('LLM returned an empty body.');
  let bytes=0, buffer='', text='', done=false, finishReason, usage, id, model; const calls=new Map(); const decoder=new TextDecoder();
  const asMessage=()=>({role:'assistant',content:text || null,...(calls.size ? {tool_calls:[...calls.values()]} : {})});
  let firstToken=false;
  function chunk(data) {
    if(data==='[DONE]'){done=true;return;}
    const item=JSON.parse(data); if(item.error)throw Error(item.error.message || 'LLM stream error');
    id=item.id || id; model=item.model || model; usage=item.usage || usage;
    const choice=item.choices?.find(c=>c.index===0) || item.choices?.[0];
    if(!choice)return;
    const delta=choice.delta || choice.message || {};
    if(!firstToken && choice.delta && (delta.content || delta.tool_calls?.some(c=>c.function?.name || c.function?.arguments))) {
      firstToken=true;
      onFirstToken();
    }
    if(typeof delta.content==='string')text+=delta.content;
    for(const call of delta.tool_calls || []) {
      const index=call.index ?? calls.size;
      if(!Number.isSafeInteger(index) || index<0)throw Error('Invalid tool call index in LLM response.');
      if(!calls.has(index) && calls.size>=remaining){
        throw Error(`Turn limit: ${limit} tool calls. Already used ${usedToolCalls}, remaining ${remaining}. The model requested at least ${calls.size+1} calls in this response. None of this batch ran. Split the task or increase Maximum LLM rounds.`);
      }
      const current=calls.get(index) || {id:'',type:'function',function:{name:'',arguments:''}};
      if(call.id)current.id+=call.id;
      if(call.type && call.type!=='function')throw Error('Unsupported LLM tool-call type.');
      current.function.name+=call.function?.name || '';current.function.arguments+=call.function?.arguments || '';calls.set(index,current);
    }
    if(choice.finish_reason)finishReason=choice.finish_reason;
    onUpdate({id,model,message:asMessage(),usage,finishReason});
  }
  try {
    const sse=response.ok && String(response.headers.get('content-type')).includes('text/event-stream');
    while(true){
      const result=await reader.read(); if(result.done)break;
      bytes+=result.value.byteLength;if(bytes>4*1024*1024)throw Error('LLM response exceeded 4 MiB capture limit.');
      const part=decoder.decode(result.value,{stream:true});
      onRaw?.(part);
      buffer+=part;
      if(sse){
        let match;while((match=/\r?\n\r?\n/.exec(buffer))){const frame=buffer.slice(0,match.index);buffer=buffer.slice(match.index+match[0].length);const data=frame.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).replace(/^ /,'')).join('\n');if(data)chunk(data);}
        if(done)break;
        if(buffer.length>1024*1024)throw Error('LLM stream frame exceeded 1 MiB.');
      }
    }
    const tail=decoder.decode();
    onRaw?.(tail);
    buffer+=tail;
    if(!response.ok)throw Error(`LLM HTTP ${response.status}: ${buffer.slice(0,1500)}`);
    if(!sse)chunk(buffer);
    else if(buffer.trim() && !done){const data=buffer.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');if(data)chunk(data);}
    if(!finishReason)throw Error('LLM stream ended before finish_reason; partial output was not executed.');
    return {id,model,message:asMessage(),usage,finishReason};
  } finally { await reader.cancel().catch(()=>{}); }
}

export async function listModels(config) {
  try {
    const response=await fetch(`${config.baseUrl}/models`,{headers:{Accept:'application/json',...(config.apiKey ? {Authorization:`Bearer ${config.apiKey}`} : {})},redirect:'error',signal:AbortSignal.timeout(20000)});
    const reader=response.body?.getReader();if(!reader)throw Error('Provider returned an empty model list.');
    const chunks=[];let bytes=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>2*1024*1024)throw Error('Model list exceeds 2 MiB. Enter a model ID manually.');chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}
    const text=Buffer.concat(chunks).toString();
    if(!response.ok)throw Error(`Models API HTTP ${response.status}: ${text.slice(0,500)}`);
    let data;try{data=JSON.parse(text);}catch{throw Error('Models API did not return JSON. Enter a model ID manually.');}
    if(!Array.isArray(data.data))throw Error('Expected an OpenAI-compatible {data: [{id: ...}]} model list. Enter a model ID manually.');
    const models=[...new Set(data.data.filter(m=>typeof m?.id==='string' && m.id.length>0 && m.id.length<=200).map(m=>m.id))].sort();
    const limited=models.slice(0,5000),known=new Set(limited);
    const shutdown=Object.fromEntries(data.data.filter(m=>known.has(m?.id) &&
      typeof m.shutdown_date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(m.shutdown_date)).map(m=>[m.id,m.shutdown_date]));
    return {models:limited,shutdown,truncated:models.length>5000};
  }catch(error){throw Error(redact(error.message,config.apiKey));}
}

export function modelParameters(config){
  const toolsWithoutReasoning=/^gpt-6-(luna|sol)(?:-|$)/.test(config.model);
  const modernGPT=/^gpt-[56](?:[.-]|$)/.test(config.model);
  const tokenParameter=!config.tokenParameter || config.tokenParameter==='auto' ? (modernGPT?'max_completion_tokens':'max_tokens') : config.tokenParameter;
  const effort=!config.reasoningEffort || config.reasoningEffort==='auto' ? (toolsWithoutReasoning?'none':undefined) : config.reasoningEffort;
  return {[tokenParameter]:config.maxTokens,...(effort?{reasoning_effort:effort}:{})};
}
