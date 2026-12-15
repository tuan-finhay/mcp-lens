import {recordedModelContent} from './diff.js';
const finite=Number.isFinite;
const phases={
  wait:'LLM · first token',generation:'LLM · streaming',model:'LLM · unsplit',
  approval:'Approval',simulation:'Simulation',mcp:'MCP',lens:'Lens / overhead',unknown:'Unmeasured'
};
const ms=n=>n.toLocaleString('en-US',{maximumFractionDigits:1})+' ms';

// Steps can overlap in imported traces. Charge only uncovered wall time to
// overhead and preserve concurrent spans on their original tracks.
export function timeline(run) {
  const steps=run.steps.filter(s=>finite(s.startedAt) && finite(s.durationMs) && s.durationMs>=0);
  const origin=finite(run.startedAt) ? run.startedAt : steps.reduce((n,s)=>Math.min(n,s.startedAt),Infinity);
  const total=steps.reduce((n,s)=>Math.max(n,s.startedAt-origin+s.durationMs),finite(run.durationMs)?run.durationMs:0);
  const totals=Object.fromEntries(Object.keys(phases).map(k=>[k,0]));
  function span(type,start,end) {
    totals[type]+=end-start;
    return {type,start,end};
  }
  const rows=steps.map(step=>{
    const start=Math.max(0,step.startedAt-origin),end=start+step.durationMs;
    const segments=[];
    let cursor=start;
    function add(type,at,until) {
      const a=Math.max(cursor,Math.min(end,at-origin)),b=Math.max(a,Math.min(end,until-origin));
      if (a>cursor) segments.push(span('lens',cursor,a));
      if (b>a) segments.push(span(type,a,b));
      cursor=b;
    }
    if (step.type==='llm') {
      const begin=step.requestStartedAt ?? step.startedAt,finish=step.requestEndedAt ?? end+origin;
      if (finite(step.ttftMs)) {
        add('wait',begin,begin+step.ttftMs);
        add('generation',begin+step.ttftMs,finish);
      } else add('model',begin,finish);
    } else {
      if (finite(step.approvalMs)) {
        const begin=step.approvalStartedAt ?? step.startedAt;
        add('approval',begin,begin+step.approvalMs);
      }
      const wire=Array.isArray(step.wire) && step.wire.find(e=>e?.method==='tools/call');
      const duration=step.executionMs ?? wire?.duration;
      if (finite(step.simulation?.durationMs)) {
        add('simulation',step.simulation.startedAt,step.simulation.startedAt+step.simulation.durationMs);
      } else if (finite(duration)) {
        const begin=step.executionStartedAt ?? wire?.timestamp ?? origin+cursor;
        add('mcp',begin,begin+duration);
      } else if (finite(step.dispatchAt)) add('unknown',step.dispatchAt,step.returnedAt ?? end+origin);
      else if (step.approved!==false && step.status!=='denied') add('unknown',cursor+origin,end+origin);
    }
    if (cursor<end) segments.push(span('lens',cursor,end));
    return {step,start,end,segments};
  });
  const gaps=[];
  let last=0,overlap=false;
  for (const row of [...rows].sort((a,b)=>a.start-b.start)) {
    if (row.start>last) gaps.push(span('lens',last,row.start));
    if (row.start<last) overlap=true;
    last=Math.max(last,row.end);
  }
  if (last<total) gaps.push(span('lens',last,total));
  return {total,rows,totals,gaps,overlap,partial:steps.length!==run.steps.length || !finite(run.durationMs)};
}

function node(tag,text='',cls='') {
  const n=document.createElement(tag);
  n.textContent=text;n.className=cls;return n;
}
function track(segments,total) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 1000 24');
  svg.setAttribute('preserveAspectRatio','none');
  svg.setAttribute('aria-hidden','true');
  for (const s of segments) {
    const rect=document.createElementNS(svg.namespaceURI,'rect');
    const x=s.start*1000/total;
    rect.setAttribute('x',String(Math.min(998,x)));
    rect.setAttribute('width',String(Math.max(2,(s.end-s.start)*1000/total)));
    rect.setAttribute('height','16');rect.setAttribute('y','4');
    rect.setAttribute('class','wf-'+s.type);
    const title=document.createElementNS(svg.namespaceURI,'title');
    title.textContent=phases[s.type]+' · '+ms(s.end-s.start);
    rect.append(title);svg.append(rect);
  }
  return svg;
}

export function openWaterfall(run,inspect) {
  const {rows,totals,total,gaps,overlap,partial}=timeline(run);
  const dialog=node('dialog','','waterfall');
  dialog.setAttribute('aria-label','Waterfall timeline');
  const head=node('div','','modal-head'),close=node('button','Close');
  close.onclick=()=>dialog.close();
  head.append(node('h2','Waterfall · '+ms(total)),close);
  const summary=node('div','','wf-summary');
  for (const [type,value] of Object.entries(totals)) if (value) {
    const label=node('span');
    label.append(node('i','','wf-'+type),phases[type]+' · '+ms(value));
    summary.append(label);
  }
  dialog.append(head,node('p',run.prompt),summary);
  if (partial) dialog.append(node('p','Incomplete trace. Only steps with recorded timings are shown.'));
  if (overlap) dialog.append(node('p','Overlapping steps contribute to each phase separately.'));
  const chart=node('div','','wf-chart');
  const axis=node('div','','wf-row wf-axis'),ticks=node('div','','wf-ticks');
  for (let i=0;i<=4;i++) ticks.append(node('span',ms(total*i/4)));
  axis.append(node('strong','Step'),ticks,node('strong','Duration'));
  chart.append(axis);
  for (const [i,{step,start,end,segments}] of rows.entries()) {
    const row=node('button','','wf-row'),info=node('div');
    const times=segments.map(s=>phases[s.type]+' '+ms(s.end-s.start));
    info.append(node('strong',(i+1)+'. '+step.label),node('small',step.status+' · +'+ms(start)+
      (finite(step.ttftMs)?' · TTFT '+ms(step.ttftMs):'')));
    if (step.type==='mcp') info.append(node('small',times.join(' · ')));
    row.title=times.join(' · ');
    row.append(info,track(segments,total || 1),node('strong',ms(end-start)));
    row.onclick=()=>inspect(step.label,step.request,step.wire ? {result:step.response,wire:step.wire,error:step.error} : step.response ?? step.error,'response');
    chart.append(row);
  }
  if (gaps.length) {
    const row=node('div','','wf-row');
    row.append(node('small','Between steps'),track(gaps,total),node('strong',ms(gaps.reduce((sum,s)=>sum+s.end-s.start,0))));
    chart.append(row);
  }
  dialog.append(chart,node('p','Select a step to inspect it. TTFT measures the first streamed text or tool delta. Unsplit LLM time has no observed first token. Overhead is residual wall time, including gaps.'));
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
}

// Run diagnostics use the original step offsets, including unmeasured and
// imported steps. Never infer answer accuracy from a completed transport.
const fmt=n=>n.toLocaleString('en-US',{maximumFractionDigits:1});
const levels=['Critical','Warning','Info'];
function bucket(map,key,value){
  if(!map.has(key))map.set(key,[]);
  map.get(key).push(value);
}
function argumentKey(args){
  return JSON.stringify(args,(_,v)=>v && typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
}
function toolError(s){
  const content=s.response?.content;
  return [s.error,s.response?.error?.message,Array.isArray(content)?content[0]?.text:null]
    .filter(Boolean).join(' ').slice(0,2000);
}
function outputKeys(result){
  let data=result?.structuredContent;
  if(data==null && result?.content?.length===1){
    try{data=JSON.parse(result.content[0].text);}catch{return null;}
  }
  if(!data || Array.isArray(data)||typeof data!=='object')return null;
  return Object.keys(data).map(k=>k.toLowerCase());
}

export function runInsights(run){
  const {steps}=run,findings=[],calls=[],rounds=[],batches=[],omitted=[],slow=[],errors=new Map();
  const tools=new Map(),identical=new Map(),seen=new Map(),encoder=new TextEncoder();
  function add(level,title,evidence,advice,indices,side='response'){
    if(indices.length)findings.push({level,title,evidence,advice,indices,side});
  }
  let forwarded=0,failed=0;
  for(const [i,s] of steps.entries()){
    if(s.request?.captureOmitted||s.response?.captureOmitted||s.wire?.captureOmitted||s.forwardedTruncated)omitted.push(i);
    if(s.type==='llm'){
      const usage=s.response?.usage;
      rounds.push({i,input:usage?.prompt_tokens,cached:usage?.prompt_tokens_details?.cached_tokens});
      const count=s.response?.message?.tool_calls?.length;
      if(count>=10)batches.push({i,count});
      if(s.status==='error')bucket(errors,'LLM error',i);
      continue;
    }
    if(s.type!=='mcp'||s.simulation)continue;
    const name=JSON.stringify([s.label,s.request?.name]);
    const content=recordedModelContent(steps,i);
    const bytes=content===null?s.modelBytes:encoder.encode(content).byteLength;
    const tokens=finite(bytes)?Math.ceil(bytes/4):0;
    forwarded+=tokens;
    const call={i,tokens,ms:s.executionMs??(s.returnedAt-s.dispatchAt)};
    calls.push(call);
    bucket(tools,name,call);
    if(call.ms>=1000)slow.push(call);
    if(s.request?.arguments!=null){
      const key=JSON.stringify([name,argumentKey(s.request.arguments)]);
      if(seen.has(key))bucket(identical,key,i);
      else seen.set(key,i);
    }
    if(s.status==='error'||s.response?.isError){
      failed++;
      const text=toolError(s);
      const reason=/rate limit|too many requests|\b429\b/i.test(text)?'Rate limit':
        /session not found|session expired/i.test(text)?'Session unavailable':
        /not supported|unsupported field|invalid (arguments|params)|unknown field/i.test(text)?'Invalid parameters':'Tool error';
      bucket(errors,reason,i);
    }
  }
  for(const [reason,indices] of errors){
    const first=steps[indices[0]],sample=toolError(first);
    const examples=[...new Set(indices.map(i=>steps[i].label))].filter(Boolean);
    let evidence=examples.slice(0,3).join(', ')+(examples.length>3?' and '+(examples.length-3)+' more':'');
    let advice='Inspect the first failed request and response before retrying.';
    if(reason==='Rate limit'){
      const wait=sample.match(/retry after\s+(\d+)\s*(?:seconds?|s)\b/i)?.[1];
      if(wait){
        const end=first.returnedAt??(first.startedAt+first.durationMs);
        const early=indices.slice(1).filter(i=>{
          const t=steps[i].dispatchAt??steps[i].startedAt;
          return t>=end && t<end+Number(wait)*1000 && steps[i].wire?.[0]?.server===first.wire?.[0]?.server;
        });
        evidence+=' · Retry after '+wait+'s'+(early.length?' · '+early.length+' more rate-limit errors started within that window':'');
      }
      advice='Pause calls to the affected server until the retry window expires. Request smaller batches.';
    }
    if(reason==='Session unavailable')advice='Reconnect this server and verify the session before making more calls.';
    if(reason==='Invalid parameters'){
      evidence+=' · '+sample.slice(0,115);
      advice='Check the input schema and supported fields. Use a different tool for missing metrics.';
    }
    if(reason==='LLM error'||reason==='Tool error')evidence+=' · '+sample.slice(0,150);
    add(reason==='Invalid parameters'?'Warning':'Critical',reason+' · '+indices.length+' failed '+(indices.length===1?'step':'steps'),evidence,advice,indices);
  }
  if(batches.length){
    batches.sort((a,b)=>b.count-a.count);
    add('Warning','Large tool batches',batches.slice(0,4).map(b=>'Step '+(b.i+1)+' requested '+b.count+' calls').join(' · '),
      'Try a filtered query or a batch endpoint. Validate one result before requesting the entire set.',batches.map(b=>b.i));
  }
  const metrics=String(run.prompt??'').match(/\b(?:ROE|ROA|ROIC|EPS|EBITDA|P\/E|P\/B)\b/gi)??[];
  for(const [name,rows] of tools){
    const first=steps[rows[0].i];
    const label=first.label||first.request?.name||'Unknown tool';
    const total=rows.reduce((sum,c)=>sum+c.tokens,0);
    if(total>=4000){
      const ranked=rows.filter(c=>c.tokens).sort((a,b)=>b.tokens-a.tokens);
      add('Warning','Large model payload · '+label,
        '≈ '+fmt(total)+' tokens · '+fmt(total*100/forwarded)+'% of recorded tool tokens to LLM across '+rows.length+' calls.',
        'Check the largest result. Filter by ID, limit fields or paginate before returning data to the model.',ranked.map(c=>c.i));
    }
    // This is a key-presence heuristic, not a semantic judgment about the tool.
    const ok=rows.filter(c=>steps[c.i].status==='success');
    if(ok.length>=5 && metrics.length){
      const keys=ok.map(c=>outputKeys(steps[c.i].response));
      const missing=[...new Set(metrics.map(m=>m.toUpperCase()))].filter(m=>
        keys.every(list=>list && !list.some(k=>k.replace(/[^a-z]/g,'').includes(m.replace('/','').toLowerCase()))));
      if(missing.length)add('Warning','Check field coverage · '+label,
        'The prompt mentions '+missing.join(', ')+'. No matching top-level key was found in '+ok.length+' successful results.',
        'Check nested values and aliases. Verify the output schema on one example before repeating this lookup.',ok.map(c=>c.i));
    }
  }
  if(identical.size){
    const repeats=[...identical.values()].flat().sort((a,b)=>a-b);
    add('Warning',repeats.length+' repeated tool calls','Repeated tool and argument combinations: '+identical.size+'.',
      'Compare with earlier steps. Reuse a previous successful result only if the tool is read-only and the data is still current.',repeats,'request');
  }
  if(slow.length){
    slow.sort((a,b)=>b.ms-a.ms);
    add('Warning','Slow MCP calls',slow.length+' took at least 1s excluding approval. Slowest: '+ms(slow[0].ms)+' · '+steps[slow[0].i].label,
      'Check server timing, query scope and response size. Repeat this measurement before drawing conclusions.',slow.map(c=>c.i));
  }
  if(omitted.length)add('Warning','Incomplete payloads',omitted.length+' steps had omitted captures or truncated forwarding.',
    'Check the step for size limits. Request smaller pages and inspect linked traffic where available.',omitted);
  const measured=rounds.filter(x=>finite(x.input)&&x.input>0);
  const peak=measured.reduce((a,b)=>!a||b.input>a.input?b:a,null);
  if(peak && peak.input>=measured[0].input*2 && peak.input-measured[0].input>=4000)
    add('Warning','Growing context',fmt(measured[0].input)+' → '+fmt(peak.input)+' input tokens per request (first measured → peak).',
      'Inspect the peak request for large prior messages and repeated tool outputs. Limit results and exposed schemas.',[peak.i,measured[0].i],'request');
  if(measured.length && measured.every(x=>finite(x.cached)&&x.cached>=0&&x.cached<=x.input)){
    const cached=measured.reduce((n,x)=>n+x.cached,0),input=measured.reduce((n,x)=>n+x.input,0);
    add('Info','Prompt cache · '+fmt(100*cached/input)+'%',fmt(cached)+' of '+fmt(input)+' measured input tokens were cached.',
      'Keep shared prompts and tool definitions stable. Cached tokens still count toward context length.',measured.sort((a,b)=>b.cached-a.cached).map(x=>x.i));
  }
  if(run.error && steps.length && !errors.has('LLM error'))
    add(run.status==='error'?'Critical':'Warning','Run ended · '+run.status,String(run.error).slice(0,200),
      'Inspect the last recorded step and check whether the requested work completed.',[steps.length-1]);
  if(!findings.length && steps.length)add('Info','No flagged patterns','No tracked threshold was crossed in the recorded steps.',
    'Check the final response against the source data. These diagnostics do not verify answer quality.',[steps.length-1]);
  findings.sort((a,b)=>levels.indexOf(a.level)-levels.indexOf(b.level));
  return {findings,calls:calls.length,failed,rounds:rounds.length,forwarded};
}

export function openRunInsights(run,inspect){
  const {findings,calls,rounds,failed,forwarded}=runInsights(run);
  const dialog=node('dialog','','run-insights');
  dialog.setAttribute('aria-label','Agent Run Insights');
  const head=node('div','','modal-head'),close=node('button','Close');
  close.onclick=()=>dialog.close();
  head.append(node('h2','Agent Run Insights'),close);
  const meta=node('div','','run-metrics');
  for(const [title,value] of [['LLM rounds',rounds],['MCP calls',calls],['Tool errors',failed],
    ['Tool tokens to LLM',forwarded?'≈ '+fmt(forwarded):'—']]){
    const tile=node('div');
    tile.append(node('small',title),node('strong',value));
    meta.append(tile);
  }
  const filters=node('div','','metric-tabs'),list=node('div','','run-list');
  for(const level of ['All',...levels]){
    const count=findings.filter(f=>level==='All'||f.level===level).length;
    if(!count)continue;
    const btn=node('button',level+' · '+count);
    btn.setAttribute('aria-pressed',String(level==='All'));
    btn.onclick=()=>{
      for(const b of filters.children)b.setAttribute('aria-pressed',String(b===btn));
      for(const card of list.children)card.hidden=level!=='All' && card.dataset.level!==level;
      list.scrollTop=0;
    };
    filters.append(btn);
  }
  for(const f of findings){
    const card=node('article'),jump=node('button','','run-jump');
    card.dataset.level=f.level;
    const open=i=>{
      dialog.close();
      inspect(i,f.side);
    };
    const title=node('span','','run-heading');
    title.append(node('small',f.level),node('strong',f.title));
    const link=node('span','Step '+(f.indices[0]+1)+' ↗','run-step');
    title.append(link);
    jump.append(title,node('span',f.evidence),node('span',f.advice,'run-advice'));
    jump.onclick=()=>open(f.indices[0]);
    card.append(jump);
    if(f.indices.length>1){
      const pick=node('select');
      pick.setAttribute('aria-label','Related steps for '+f.title);
      pick.add(new Option('View all '+f.indices.length+' related steps…',''));
      for(const i of f.indices)pick.add(new Option('Step '+(i+1)+' · '+run.steps[i].label,i));
      pick.onchange=()=>{if(pick.value!=='')open(Number(pick.value));};
      card.append(pick);
    }
    list.append(card);
  }
  dialog.append(head,node('p',run.prompt),meta,filters,list,
    node('small','Local analysis of recorded steps. Tool tokens are estimated at 4 bytes per token. Select a finding to inspect its evidence.'));
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
}
