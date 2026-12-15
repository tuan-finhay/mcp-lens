import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { Playground } from '../src/playground.js';
import { CaptureStore } from '../src/store.js';
import { DirectClient } from '../src/client.js';
import { normalizeConfig } from '../src/llm.js';
async function provider(t,handler){const requests=[];const server=http.createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;const data=JSON.parse(raw);requests.push(data);await handler(data,res,requests.length,req);});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});return {url:`http://127.0.0.1:${server.address().port}/v1`,requests};}
const response=(res,message,reason='stop')=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({id:'reply',model:'fixture',choices:[{index:0,message:{role:'assistant',...message},finish_reason:reason}],usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15}}));};
const toolCall=(name='mcp_1',args='{"city":"Saigon"}')=>({id:'call-1',type:'function',function:{name,arguments:args}});
async function setup(t,handler,{real=false,write=false}={}){const p=await provider(t,handler);const store=new CaptureStore();let direct;if(real){direct=new DirectClient(store);await direct.connect({transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('../examples/server.js',import.meta.url))]},'http://localhost:4318');direct.context.tools.forEach(t=>t.annotations={readOnlyHint:true,destructiveHint:false,openWorldHint:false});t.after(()=>direct.close());}else{const context={session:'s',name:'fixture',tools:[{name:'weather',description:'weather',inputSchema:{type:'object'},annotations:{readOnlyHint:!write,destructiveHint:write,openWorldHint:false}}]};direct={context,count:0,acquire(){return context;},release(){},async callTool(){this.count++;return {result:{content:[{type:'text',text:'29 C'}]}};}};}const pg=new Playground(direct,store);pg.configure({baseUrl:p.url,model:'fixture',apiKey:'secret-test-key',maxRounds:3,maxTokens:128});return {pg,p,direct,store};}
async function waitFor(predicate){const start=Date.now();while(!predicate()){if(Date.now()-start>3000)throw Error('Timed out');await new Promise(r=>setTimeout(r,10));}}
test('streams fragmented tool-call deltas, executes real MCP, links raw capture and completes multi-turn chat',async t=>{
 const {pg,p,store,direct}=await setup(t,(data,res,n,req)=>{assert.equal(req.headers.authorization,'Bearer secret-test-key');if(n!==1)return response(res,{content:n===2?'Saigon is warm.':'Follow-up answer.'});res.writeHead(200,{'Content-Type':'text/event-stream'});const frames=[{choices:[{index:0,delta:{tool_calls:[{index:0,id:'call-',type:'function',function:{name:'mcp_',arguments:'{"city":'}}]}}]},{choices:[{index:0,delta:{tool_calls:[{index:0,id:'1',function:{name:'1',arguments:'"Saigon"}'}}]},finish_reason:'tool_calls'}]}, {choices:[],usage:{prompt_tokens:15,completion_tokens:8,total_tokens:23}}];const text=frames.map(f=>'data: '+JSON.stringify(f)+'\r\n\r\n').join('')+'data: [DONE]\r\n\r\n';res.write(text.slice(0,77));setTimeout(()=>res.end(text.slice(77)),5);},{real:true});
 pg.start({prompt:'Weather?',tools:['get_weather']});await pg.task;const run=pg.runs[0];assert.equal(run.status,'completed');assert.deepEqual(run.steps.map(s=>s.type),['llm','mcp','llm']);assert.equal(run.usage.total_tokens,38);assert.equal(run.steps[1].wire[0].request.method,'tools/call');assert.equal(store.entries.at(-1).traceId,run.id);assert.equal(p.requests[1].messages.at(-1).role,'tool');assert.ok(!JSON.stringify(pg.status()).includes('secret-test-key'));assert.equal(direct.lease,null);
 pg.start({prompt:'And tomorrow?',tools:['get_weather']});await pg.task;assert.ok(p.requests[2].messages.some(m=>m.content==='Weather?'));
});
test('write tools wait for exact approval, denial never invokes MCP, stale approval rejected',async t=>{
 const {pg,direct}=await setup(t,(data,res,n)=>response(res,n===1?{content:null,tool_calls:[toolCall()]}:{content:'Denied.'},n===1?'tool_calls':'stop'),{write:true});pg.start({prompt:'Do something',tools:['weather']});await waitFor(()=>pg.approvePending);assert.equal(direct.count,0);const a=pg.approvePending;assert.throws(()=>pg.approve({runId:a.runId,stepId:'wrong',allow:true}),/no longer/);pg.approve({runId:a.runId,stepId:a.stepId,allow:false});await pg.task;assert.equal(direct.count,0);assert.equal(pg.runs[0].steps[1].status,'denied');assert.throws(()=>pg.approve({runId:a.runId,stepId:a.stepId,allow:true}),/no longer/);
});
test('approval permits exactly one execution and stop releases waiting approvals',async t=>{
 const {pg,direct}=await setup(t,(data,res,n)=>response(res,n%2?{content:null,tool_calls:[toolCall()]}:{content:'Done'},n%2?'tool_calls':'stop'),{write:true});pg.start({prompt:'Run',tools:['weather']});await waitFor(()=>pg.approvePending);const a=pg.approvePending;pg.approve({runId:a.runId,stepId:a.stepId,allow:true});await pg.task;assert.equal(direct.count,1);
 pg.start({prompt:'Again',tools:['weather']});await waitFor(()=>pg.approvePending);pg.stop();await pg.task;assert.equal(pg.runs.at(-1).status,'stopped');assert.equal(pg.approvePending,null);assert.equal(direct.count,1);
});
test('unknown tools and invalid JSON become trace errors without invoking MCP',async t=>{
 const {pg,direct}=await setup(t,(data,res,n)=>response(res,n===1?{tool_calls:[toolCall('unknown'),{...toolCall('mcp_1','invalid'),id:'call-2'}]}:{content:'Could not run'},n===1?'tool_calls':'stop'));pg.start({prompt:'Test',tools:['weather']});await pg.task;assert.equal(direct.count,0);assert.deepEqual(pg.runs[0].steps.filter(s=>s.type==='mcp').map(s=>s.status),['error','error']);
});
test('provider error redacts credentials, does not retry, and truncated streams do not execute tools',async t=>{
 const {pg,p,direct}=await setup(t,(data,res,n)=>{if(n===1){res.writeHead(401);return res.end('bad secret-test-key');}res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{index:0,delta:{tool_calls:[{...toolCall(),index:0}]}}]})+'\n\n');});pg.start({prompt:'Test',tools:['weather']});await pg.task;assert.equal(pg.runs[0].status,'error');assert.ok(!JSON.stringify(pg.status()).includes('secret-test-key'));assert.equal(p.requests.length,1);pg.start({prompt:'Again',tools:['weather']});await pg.task;assert.match(pg.runs[1].error,/finish_reason/);assert.equal(direct.count,0);
});
test('Stop aborts LLM I/O and max rounds bounds tool loops',async t=>{
 const {pg,p}=await setup(t,()=>{});pg.start({prompt:'Wait'});await waitFor(()=>p.requests.length===1);pg.stop();await pg.task;assert.equal(pg.runs[0].status,'stopped');
 const loop=await setup(t,(data,res)=>response(res,{tool_calls:[toolCall()]},'tool_calls'));loop.pg.configure({baseUrl:loop.p.url,model:'fixture',maxRounds:2,maxTokens:128});loop.pg.start({prompt:'Loop',tools:['weather']});await loop.pg.task;assert.equal(loop.p.requests.length,2);assert.equal(loop.pg.runs[0].status,'limited');
});
test('configuration validates origins and never carries a key to a new provider',()=>{const c=normalizeConfig({baseUrl:'https://example.com/v1',model:'m',apiKey:'key'});assert.equal(normalizeConfig({baseUrl:'https://other.example/v1',model:'m'},c).apiKey,'');assert.throws(()=>normalizeConfig({baseUrl:'http://remote.example',model:'m'}),/HTTPS/);assert.equal(normalizeConfig({baseUrl:'http://127.0.0.1:9999/v1/chat/completions',model:'m'}).baseUrl,'http://127.0.0.1:9999/v1');});
test('fetches models before selecting one, stages credentials privately, preserves manual fallback',async t=>{
 const seen=[];const server=http.createServer((req,res)=>{seen.push({url:req.url,auth:req.headers.authorization});if(req.url==='/bad/models'){res.writeHead(401);return res.end('bad draft-secret');}res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:[{id:'z-model'},{id:'a-model'},{id:'z-model'},{name:'invalid'}]}));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
 const base=`http://127.0.0.1:${server.address().port}`;const pg=new Playground({},new CaptureStore());
 const result=await pg.models({baseUrl:base+'/v1',apiKey:'draft-secret'});assert.deepEqual(result.models,['a-model','z-model']);assert.equal(pg.status().config,null);assert.ok(!JSON.stringify(result).includes('draft-secret'));assert.equal(seen[0].url,'/v1/models');assert.equal(seen[0].auth,'Bearer draft-secret');
 pg.configure({baseUrl:base+'/v1',model:'a-model'});assert.equal(pg.config.apiKey,'draft-secret');assert.equal(pg.status().config.hasKey,true);
 await assert.rejects(()=>pg.models({baseUrl:base+'/bad',apiKey:'draft-secret'}),e=>e.message.includes('401')&&!e.message.includes('draft-secret'));
 pg.configure({baseUrl:base+'/bad',model:'manual-model',apiKey:'other-secret'});assert.equal(pg.config.model,'manual-model');pg.forget();assert.equal(pg.providerDraft,null);
});
test('gpt-6-luna sends compatible reasoning and token limits for every tool round',async t=>{
 const {pg,p,direct}=await setup(t,(data,res,n)=>{
   assert.equal(data.reasoning_effort,'none');assert.equal(data.max_completion_tokens,128);assert.ok(!('max_tokens' in data));assert.ok(data.tools.length);
   response(res,n===1?{tool_calls:[toolCall()]}:{content:'Tool result received.'},n===1?'tool_calls':'stop');
 });
 pg.configure({baseUrl:p.url,model:'gpt-6-luna',maxTokens:128});pg.start({prompt:'Get weather',tools:['weather']});await pg.task;
 assert.equal(pg.runs[0].status,'completed');assert.equal(direct.count,1);assert.equal(p.requests.length,2);
});
test('connection test checks function-tool schema without invoking MCP and explicit reasoning is configurable',async t=>{
 const {pg,p,direct}=await setup(t,(data,res)=>{assert.equal(data.reasoning_effort,'none');assert.equal(data.tool_choice,'none');assert.equal(data.tools[0].function.name,'lens_connection_probe');response(res,{content:'OK'});});
 pg.configure({baseUrl:p.url,model:'custom-model',reasoningEffort:'none'});pg.start({test:true});await pg.task;assert.equal(pg.runs[0].status,'completed');assert.equal(direct.count,0);
 const other=normalizeConfig({baseUrl:p.url,model:'other-model'});assert.ok(!('reasoning_effort' in pg.request([],[],other)));
 assert.throws(()=>normalizeConfig({baseUrl:p.url,model:'m',reasoningEffort:'invalid'}),/reasoning effort/);
});

test('a selected read-only tool with omitted openWorldHint waits before every MCP call', async t => {
  const {pg,direct} = await setup(t, (_,res,n) => {
    if (n % 2) response(res,{tool_calls:[toolCall()]},'tool_calls');
    else response(res,{content:'Done'});
  });
  direct.context.tools[0].annotations = {readOnlyHint:true};
  for (const allow of [false,true]) {
    pg.start({prompt:'Read weather',tools:['weather']});
    await waitFor(() => pg.approvePending);
    assert.equal(direct.count,0);
    const {runId,stepId} = pg.approvePending;
    pg.approve({runId,stepId,allow});
    await pg.task;
    assert.equal(direct.count,allow ? 1 : 0);
  }
});

test('always ask overrides a normally automatic read-only tool', async t => {
  const {pg,direct} = await setup(t, (_,res,n) => response(res,
    n === 1 ? {tool_calls:[toolCall()]} : {content:'Done'}, n === 1 ? 'tool_calls' : 'stop'));
  direct.context.tools[0].runPolicy = 'ask';
  pg.start({prompt:'Weather', tools:['weather']});
  await waitFor(() => pg.approvePending);
  assert.equal(direct.count,0);
  pg.approve({...pg.approvePending,allow:false});
  await pg.task;
  assert.equal(direct.count,0);
});

test('conversation pricing counts all billed rounds, retains snapshots and resets on clear',async t=>{
  const {pg}=await setup(t,(data,res)=>response(res,{content:'Hello'}));
  assert.throws(()=>normalizeConfig({...pg.config,rates:{input:1}}));
  pg.configure({...pg.config,rates:{input:2,output:4}});
  pg.start({prompt:'Hello'});await pg.task;
  assert.equal(pg.runs[0].costUSD,0.00004);
  pg.configure({...pg.config,rates:{input:1,output:2}});
  pg.start({prompt:'Again'});await pg.task;
  assert.equal(pg.runs[0].rates.input,2);
  assert.equal(pg.status().totals.priced,2);
  assert.equal(pg.status().totals.usd.toFixed(6),'0.000060');
  pg.clear();
  assert.equal(pg.status().totals.turns,0);
});

for(const mode of ['empty','timeout','error','mock']) test('debug '+mode+' bypasses MCP and isolates simulated context',async t=>{
  const {pg,direct,p}=await setup(t,(_,res,n)=>response(res,n===1?{tool_calls:[toolCall()]}:{content:'Done'},n===1?'tool_calls':'stop'));
  pg.start({prompt:'debug me',tools:['weather'],debug:true});
  await waitFor(()=>pg.approvePending);
  const {runId,stepId}=pg.approvePending;
  assert.throws(()=>pg.approve({runId,stepId,allow:true}));
  assert.throws(()=>pg.approve({runId,stepId,mode:'mock',result:{}}));
  assert.throws(()=>pg.approve({runId,stepId,mode:'live',args:{}}));
  pg.approve({runId,stepId,mode,delay:10,result:{content:[{type:'text',text:'custom'}]}});
  await pg.task;
  assert.equal(direct.count,0);
  const step=pg.runs[0].steps[1];
  assert.equal(step.simulation.mode,mode);
  assert.equal(step.dispatchAt,undefined);
  const payload=JSON.parse(p.requests[1].messages.at(-1).content);
  if (mode==='mock') assert.equal(payload.content[0].text,'custom');
  else if (mode==='empty') assert.deepEqual(payload.content,[]);
  else assert.equal(payload.isError,true);
  pg.start({prompt:'next',tools:['weather']});await pg.task;
  assert.equal(p.requests[2].messages.length,2);
});
test('debug edited arguments dispatched once after explicit approval and recorded beside originals',async t=>{
  const {pg,direct,p}=await setup(t,(_,res,n)=>response(res,n===1?{tool_calls:[toolCall()]}:{content:'Done'},n===1?'tool_calls':'stop'),{write:true});
  let sent;
  direct.callTool=async input=>{sent=input;return {result:{content:[]}};};
  pg.start({prompt:'edit',tools:['weather'],debug:true});
  await waitFor(()=>pg.approvePending);
  const {runId,stepId}=pg.approvePending;
  const input={runId,stepId,mode:'live',args:{city:'Rome'},confirmLive:true};
  pg.approve(input);
  assert.throws(()=>pg.approve(input));
  await pg.task;
  assert.deepEqual(sent.arguments,{city:'Rome'});
  assert.equal(pg.runs[0].steps[1].request.originalArguments.city,'Saigon');
  assert.equal(JSON.parse(p.requests[1].messages[2].tool_calls[0].function.arguments).city,'Rome');
});
test('debug stop interrupts simulated latency without dispatch',async t=>{
  const {pg,direct}=await setup(t,(_,res)=>response(res,{tool_calls:[toolCall()]},'tool_calls'));
  pg.start({prompt:'stop',tools:['weather'],debug:true});
  await waitFor(()=>pg.approvePending);
  const {runId,stepId}=pg.approvePending;
  pg.approve({runId,stepId,mode:'timeout',delay:60000});
  await waitFor(()=>pg.runs[0].steps[1].simulation);
  pg.stop();await pg.task;
  assert.equal(pg.runs[0].status,'stopped');
  assert.equal(direct.count,0);
});

test('dedup preserves raw trace and non-mirror blocks and counts once across turns',async t=>{
  const {pg,p,direct}=await setup(t,(data,res,n)=>n===1 ?
    response(res,{tool_calls:[toolCall()]},'tool_calls') : response(res,{content:'ok'}));
  const structuredContent={items:[{symbol:'ABC',name:'Tiếng Việt'}],total:1};
  const text=value=>({type:'text',text:JSON.stringify(value)});
  const keep=[text({items:[]}),{type:'text',text:'Extra context'}, {...text(structuredContent),annotations:{priority:1}},
    {type:'image',data:'AA==',mimeType:'image/png'}];
  const raw={content:[text(structuredContent.items),...keep,text({total:1,items:structuredContent.items})],structuredContent,isError:false};
  const original=structuredClone(raw);
  direct.callTool=async()=>({result:raw});
  pg.start({prompt:'Test',tools:['weather']});await pg.task;
  const run=pg.runs[0],step=run.steps[1];
  assert.deepEqual(step.response,original);
  assert.deepEqual(raw,original);
  const sent=p.requests[1].messages.at(-1).content;
  assert.equal(pg.inspectStep(run,step.id).modelContent,sent);
  assert.equal(step.modelContent,undefined);
  assert.deepEqual(JSON.parse(sent),{...original,content:keep});
  const before=Math.ceil(Buffer.byteLength(JSON.stringify(raw))/4),after=Math.ceil(Buffer.byteLength(sent)/4);
  assert.deepEqual(step.dedup,{before,after,saved:before-after,blocks:2});
  assert.equal(run.savedTokens,before-after);
  assert.equal(run.usage.total_tokens,30);
  pg.start({prompt:'Follow up',tools:['weather']});await pg.task;
  assert.equal(p.requests[2].messages.find(m=>m.role==='tool').content,sent);
  assert.equal(pg.status(true).totals.savedTokens,before-after);
});
test('dedup cannot claim savings for a result without a subsequent model request',async t=>{
  const {pg,p,direct}=await setup(t,(_,res)=>response(res,{tool_calls:[toolCall()]},'tool_calls'));
  pg.configure({baseUrl:p.url,model:'fixture',maxRounds:1,maxTokens:128});
  direct.callTool=async()=>({result:{content:[{type:'text',text:'{"a":1}'}],structuredContent:{a:1}}});
  pg.start({prompt:'Test',tools:['weather']});await pg.task;
  assert.equal(pg.runs[0].status,'limited');
  assert.equal(pg.runs[0].savedTokens,undefined);
  assert.equal(pg.runs[0].steps[1].dedup,undefined);
  assert.equal(pg.inspectStep(pg.runs[0],pg.runs[0].steps[1].id).modelContent,null);
});

test('ambiguous JSON, lossy integer IDs and mixed text stay intact',async()=>{
  const {modelResult}=await import('../src/model-result.js');
  for(const [text,structuredContent] of [
    ['{"k":1,"k":2}',{k:2}],
    ['{"id":9007199254740993}',{id:9007199254740992}],
    ['{"k":1} additional notes',{k:1}],
    ['[1,2]',{items:[2,1]}]
  ]){
    const result={content:[{type:'text',text}],structuredContent};
    assert.deepEqual(modelResult(result),{serialized:JSON.stringify(result)});
  }
});

test('inspector reads the exact outbound replacement when a tool result exceeds the forwarding limit',async t=>{
  const {pg,p,direct}=await setup(t,(_,res,n)=>n===1 ?
    response(res,{tool_calls:[toolCall()]},'tool_calls') : response(res,{content:'ok'}));
  const raw={content:[{type:'text',text:'X'.repeat(530000)}]};
  direct.callTool=async()=>({result:raw});
  pg.start({prompt:'Test',tools:['weather']});await pg.task;
  const run=pg.runs[0],detail=pg.inspectStep(run,run.steps[1].id);
  assert.deepEqual(detail.response,raw);
  assert.equal(detail.modelContent,p.requests[1].messages.at(-1).content);
  assert.match(detail.modelContent,/exceeds 512 KiB/);
});

test('same endpoint and model with two accounts keeps conversation and keys separate',async t=>{
  const {Providers}=await import('../src/providers.js');
  const auth=[];
  const {pg,p}=await setup(t,(_,res,i,req)=>{
    auth.push(req.headers.authorization);
    response(res,{content:'done'});
  });
  const providers=new Providers(pg);
  const {id:a}=await providers.edit('save',{...pg.config,apiKey:'account-a'});
  const {id:b}=await providers.edit('save',{...pg.config,apiKey:'account-b'});
  for(const id of [a,a,b]){
    pg.start({prompt:id===a?'first account':'second account'},providers.resolve(id),id);
    await pg.task;
  }
  assert.deepEqual(auth,['Bearer account-a','Bearer account-a','Bearer account-b']);
  assert.equal(p.requests[1].messages.length,4);
  assert.equal(p.requests[2].messages.length,2);
  assert.doesNotMatch(JSON.stringify(p.requests[2]),/first account/);
  assert.equal(providers.defaultId,a);
  assert.equal(pg.config.apiKey,'account-a');
});

test('extended rounds allow long tool chains while keeping a finite limit',async t=>{
  const {pg,p,direct}=await setup(t,(data,res,n)=>{
    if(n===100)return response(res,{content:'Done'});
    response(res,{tool_calls:[{...toolCall(),id:'call-'+n}]},'tool_calls');
  });
  const config={baseUrl:p.url,model:'fixture',maxRounds:100};
  for(const maxRounds of [0,12.5,101])assert.throws(()=>normalizeConfig({...config,maxRounds}),/between 1 and 100/);
  pg.configure(config);
  pg.start({prompt:'Long chain',tools:['weather']});
  await pg.task;
  assert.equal(pg.runs[0].status,'completed',pg.runs[0].error);
  assert.equal(p.requests.length,100);
  assert.equal(direct.count,99);
});

test('tool call budget stays at 24 for existing settings and scales for longer turns',async t=>{
  for(const [maxRounds,budget] of [[12,24],[13,26]]){
    const calls=Array.from({length:budget+1},(_,i)=>({...toolCall(),id:'call-'+i}));
    const {pg,p,direct}=await setup(t,(data,res,n)=>response(res,{tool_calls:n===1?calls.slice(0,budget):calls.slice(budget)},'tool_calls'));
    pg.configure({baseUrl:p.url,model:'fixture',maxRounds});
    pg.start({prompt:'Batch',tools:['weather']});
    await pg.task;
    assert.equal(direct.count,budget);
    assert.match(pg.runs[0].error,new RegExp(budget+' tool calls'));
  }
});

test('50 LLM rounds allow 100 fragmented tool calls in a single response and a final answer',async t=>{
  const {pg,p,direct}=await setup(t,(data,res,n)=>{
    if(n===2)return response(res,{content:'Done'});
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    for(const last of [false,true]){
      const tool_calls=Array.from({length:100},(_,i)=>({
        index:i*2,...(last?{}:{id:'call-'+i,type:'function'}),
        function:last?{arguments:'"Saigon"}'}:{name:'mcp_1',arguments:'{"city":'}
      }));
      res.write('data: '+JSON.stringify({choices:[{delta:{tool_calls},finish_reason:last?'tool_calls':null}]})+'\n\n');
    }
    res.end('data: [DONE]\n\n');
  });
  pg.configure({baseUrl:p.url,model:'fixture',maxRounds:50});
  pg.start({prompt:'Batch',tools:['weather']});
  await pg.task;
  assert.equal(pg.runs[0].status,'completed',pg.runs[0].error);
  assert.equal(direct.count,100);
  assert.equal(p.requests[1].messages.filter(m=>m.role==='tool').length,100);
});

test('an oversized batch fails before dispatch even after earlier successful calls',async t=>{
  const {pg,direct}=await setup(t,(data,res,n)=>response(res,{
    tool_calls:Array.from({length:n===1?2:23},(_,i)=>({...toolCall(),id:n+'-'+i}))
  },'tool_calls'));
  pg.start({prompt:'Batch',tools:['weather']});
  await pg.task;
  assert.equal(direct.count,2);
  assert.match(pg.runs[0].error,/Already used 2, remaining 22.*23 calls.*None of this batch ran/);
});

test('large batch crosses the old 6 MiB limit, keeps the wire result and finishes normally',async t=>{
  const {pg,direct,store,p}=await setup(t,(data,res,n)=>n===1?
    response(res,{tool_calls:Array.from({length:17},(_,i)=>({...toolCall(),id:'batch-'+i}))},'tool_calls'):
    response(res,{content:'Done'}));
  const structuredContent={items:['x'.repeat(100000)]};
  const result={structuredContent,content:[{type:'text',text:JSON.stringify(structuredContent)}]};
  direct.callTool=async(_, {trace})=>{
    store.entries.push({...trace,id:trace.stepId,method:'tools/call',response:{jsonrpc:'2.0',result:structuredClone(result)}});
    return {result};
  };
  pg.start({prompt:'Batch',tools:['weather']});
  await pg.task;
  const run=pg.runs[0];
  assert.equal(run.status,'completed',run.error);
  assert.equal(run.traceLimited,undefined);
  assert.ok(Buffer.byteLength(JSON.stringify(run))>6*1024*1024);
  assert.equal(p.requests[1].messages.filter(m=>m.role==='tool').length,17);
  assert.equal(run.steps[1].wire[0].response.result,run.steps[1].response);
  const {serializeTrace,parseTrace}=await import('../src/trace.js');
  const saved=serializeTrace(run);
  assert.ok(Buffer.byteLength(saved)<6*1024*1024);
  assert.deepEqual(parseTrace(saved),JSON.parse(JSON.stringify(run)));
});

test('trace overflow omits payloads but preserves model input, usage and benchmark attribution',async t=>{
  const {pg,direct,p}=await setup(t,(data,res,n)=>n<=21?
    response(res,{tool_calls:[{...toolCall(),id:'id-'+n}]},'tool_calls'):
    response(res,{content:'Finished'}));
  direct.callTool=async()=>({result:{content:[{type:'text',text:'x'.repeat(80000)}]}});
  pg.configure({baseUrl:p.url,model:'fixture',maxRounds:25});
  pg.start({prompt:'Long trace',tools:['weather']});
  await pg.task;
  const run=pg.runs[0];
  assert.equal(run.status,'completed',run.error);
  assert.equal(run.answer,'Finished');
  assert.equal(run.traceLimited,true);
  assert.match(run.notice,/omitted/);
  assert.equal(run.steps.at(-1).request.captureOmitted,true);
  assert.equal(p.requests.at(-1).messages.filter(m=>m.role==='tool').length,21);
  const {score}=await import('../src/benchmarks.js');
  const summary=score(run,{});
  assert.ok(summary.input>0);
  assert.ok(summary.toolStats.every(s=>s.forwarded>=20000));
});
