import {aggregateTools,diagnose} from '../public/benchmark-insights.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {Benchmarks,score,validate} from '../src/benchmarks.js';
import {History} from '../src/history.js';
import {ServerPool} from '../src/servers.js';
import {CaptureStore} from '../src/store.js';
import {normalizeConfig} from '../src/llm.js';
const suite={name:'Quotes',ids:[0,1],model:'test',rates:{input:1,output:2},readOnly:true,judge:true,repeats:2,
  cases:[{prompt:'FPT price?',reference:'judge-only rubric',value:42,tolerance:0.1,unit:'VND',asOf:'2026-01-02'}]};
const names=['get_stock_quote','market_price'];
async function setup(t) {
  const requests=[],auth=[];
  const provider=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    const r=JSON.parse(raw);requests.push(r);auth.push(req.headers.authorization);
    const last=r.messages.at(-1);
    const answer=!r.tools?{content:'{"pass":true,"reason":"ok"}'}:last.role==='tool'?
      {content:JSON.stringify(JSON.parse(last.content).structuredContent??{})}:
      {tool_calls:[{id:'one',type:'function',function:{name:'mcp_1',arguments:'{"symbol":"FPT"}'}}]};
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{role:'assistant',...answer},finish_reason:answer.tool_calls?'tool_calls':'stop'}],
      usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15}}));
  });
  await new Promise(r=>provider.listen(0,'127.0.0.1',r));
  const dir=mkdtempSync(join(tmpdir(),'bm-test-')),file=join(dir,'history.db');
  const h=new History(file),pool=new ServerPool(new CaptureStore());pool.add();
  const pg={config:normalizeConfig({model:'test',baseUrl:'http://127.0.0.1:'+provider.address().port,apiKey:'private-key'})};
  const bench=new Benchmarks(h.db,pg,pool);
  pool.store.on('change',entry=>{if(entry)h.save('traffic',entry.session,entry.server,entry);});
  t.after(async()=>{
    bench.stop();await bench.task;
    for(const c of pool.clients.values())await c.close();
    provider.closeAllConnections();provider.close();h.close();rmSync(dir,{recursive:true,force:true});
  });
  for(const [id,c] of pool.clients)await c.connect({transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('fixtures/bench-mcp.js',import.meta.url)),names[id]]},'http://localhost:4318');
  return {bench,pool,requests,file,pg,auth};
}
test('live bench isolates catalogs, rotates trials, grades numeric answers and preserves reports across reopen',async t=>{
  const {bench,pool,requests,file,pg}=await setup(t);
  const plan=bench.action('preview',suite);
  assert.equal(plan.total,4);assert.equal(plan.judgeCalls,4);assert.ok(plan.estimate>0);
  assert.equal(requests.length,0);
  bench.action('save',suite);
  assert.throws(()=>bench.action('start',{suite,confirm:'bad'}),/changed/);
  const {id}=bench.action('start',{suite,confirm:plan.key});await bench.task;
  const other=new History(file);
  const saved=new Benchmarks(other.db,pg,pool);
  const report=saved.action('report',{id});
  const derived=saved.action('insights',{id,seqs:[0,1]});
  assert.deepEqual(derived.map(d=>d.toolStats),report.results.slice(0,2).map(r=>r.toolStats));
  assert.equal(derived[0].toolStats[0].name,names[0]);
  assert.equal(derived[0].toolStats[0].forwarded,report.results[0].forwarded);
  assert.throws(()=>saved.action('insights',{id,seqs:Array(9).fill(0)}),/batch/);
  assert.equal(report.status,'completed');
  assert.deepEqual(report.results.map(r=>r.server),[0,1,1,0]);
  assert.deepEqual(report.results.map(r=>r.pass),[true,false,false,true]);
  assert.deepEqual(report.results.map(r=>r.observation.value),[42,43,43,42]);
  assert.equal(requests.length,12);
  assert.ok(report.results.every(r=>r.input===20&&r.output===10&&r.cost===0.00004&&r.judge.cost===0.00002&&r.calls===1&&r.raw>r.forwarded));
  assert.ok(!JSON.stringify(report).includes('private-key'));
  for(const [i,r] of report.results.entries()){
    const [initial,next,judge]=requests.slice(i*3,i*3+3);
    assert.equal(initial.messages.length,2);assert.equal(initial.tools.length,1);
    assert.ok(initial.tools[0].function.description.includes(names[r.server]));
    assert.ok(!JSON.stringify(initial).includes('judge-only rubric'));
    assert.equal(JSON.parse(next.messages.at(-1).content).structuredContent.source,names[r.server]);
    assert.ok(!judge.tools && judge.messages.at(-1).content.includes('judge-only rubric'));
    assert.equal(saved.action('trace',{id,seq:i}).steps[1].wire[0].tool,names[r.server]);
  }
  assert.equal(saved.action('get',{name:suite.name}).cases[0].value,42);
  const entry=saved.action('trace',{id,seq:0}).steps[1].wire[0];
  const ref=other.db.prepare('SELECT sid,rid FROM records WHERE rid=?').get(entry.id);
  assert.equal(other.linkedComparison(ref).modelContent,requests[1].messages.at(-1).content);
  saved.action('delete',{id});
  assert.throws(()=>other.linkedComparison(ref),/no longer/);assert.equal(saved.action('trace',{id,seq:0}),null);other.close();
});
test('benchmark rechecks settings, gates live calls and stops before the next server',async t=>{
  const {bench,pool,requests}=await setup(t);
  const plan=bench.plan(suite),client=pool.clients.get(0);
  client.agentPolicy={enabled:false};
  assert.throws(()=>bench.plan(suite),/enabled/);
  client.agentPolicy={enabled:true,overrides:[[names[0],'ask']]};
  assert.throws(()=>bench.action('start',{suite,confirm:plan.key}),/changed/);
  const {id}=bench.action('start',{suite,confirm:bench.plan(suite).key});
  for(let n=0;n<100&&!bench.progress()?.approval;n++)await new Promise(r=>setTimeout(r,10));
  const a=bench.progress();assert.equal(a.approval.arguments.symbol,'FPT');
  assert.throws(()=>bench.action('approve',{id,runId:a.runId,stepId:'wrong',allow:true}));
  bench.action('stop',{id});await bench.task;
  assert.equal(requests.length,1);assert.equal(bench.action('report',{id}).status,'stopped');
  assert.equal(client.lease,null);
});
test('benchmark validates workload, ungraded results, missing evidence and unit mismatches',()=>{
  assert.throws(()=>validate({...suite,ids:[0,0]}));
  assert.throws(()=>validate({...suite,repeats:999}));
  const run={status:'completed',durationMs:40,answer:'OK',steps:[]};
  assert.equal(score(run,{}).grounded,false);
  run.steps=[{type:'mcp',status:'success',request:{toolCallId:'q1',name:'q',arguments:{a:1}},response:{structuredContent:{a:1,b:null}}}];
  assert.equal(score(run,{}).grounded,false);
  run.steps.push({type:'llm',request:{messages:[{role:'tool',tool_call_id:'q1',content:'{"a":1}'}]}});
  assert.equal(score(run,{}).grounded,true);
  assert.equal(score(run,{}).nulls,1);
  assert.equal(score(run,{}).checked,false);
  run.answer='{"value":42,"unit":"USD","asOf":"2025-01-01"}';
  assert.deepEqual(score(run,suite.cases[0]).problems,['Unit mismatch','As-of date mismatch']);
});
test('denial does not run the tool and changing a later server halts its calls',async t=>{
  const {bench,pool,requests}=await setup(t);
  const selected={...suite,judge:false,repeats:1};
  pool.clients.get(0).agentPolicy={enabled:true,overrides:[[names[0],'ask']]};
  const {id}=bench.action('start',{suite:selected,confirm:bench.plan(selected).key});
  for(let n=0;n<100&&!bench.progress()?.approval;n++)await new Promise(r=>setTimeout(r,10));
  const a=bench.progress();
  pool.clients.get(1).agentPolicy={enabled:false};
  bench.action('approve',{id,runId:a.runId,stepId:a.approval.stepId,allow:false});
  await bench.task;
  const report=bench.action('report',{id});
  assert.equal(report.results[0].denied,1);
  assert.equal(report.results[0].pass,false);
  assert.match(report.results[1].problems[0],/changed/);
  assert.equal(requests.length,2);
  assert.equal(pool.store.entries.some(e=>e.method==='tools/call'),false);
});

test('separate judge model, automatic parameters, billing and saved suite',async t=>{
  const {bench,requests}=await setup(t);
  const custom={...suite,repeats:1,judgeModel:'gpt-6-luna',judgeRates:{input:5,output:8}};
  const preview=bench.action('preview',custom);
  assert.equal(preview.judgeModel,'gpt-6-luna');
  assert.equal(preview.judgeEstimate,0.0124);
  assert.equal(preview.estimate,preview.testEstimate+preview.judgeEstimate);
  assert.equal(bench.plan({...custom,judgeRates:null}).preview.estimate,null);
  assert.throws(()=>bench.plan({...custom,judgeRates:{input:5}}));
  bench.action('save',custom);
  const saved=bench.action('get',{name:custom.name});
  assert.equal(saved.judgeModel,'gpt-6-luna');
  const {id}=bench.action('start',{suite:saved,confirm:preview.key});await bench.task;
  const report=bench.action('report',{id});
  assert.deepEqual(requests.map(r=>r.model),['test','test','gpt-6-luna','test','test','gpt-6-luna']);
  assert.ok(requests[2].max_completion_tokens && !requests[2].tools);
  assert.ok(report.results.every(r=>r.judge.model==='gpt-6-luna' && r.judge.cost===0.00009 && r.cost===0.00004));
  assert.ok(!JSON.stringify(report).includes('private-key'));
});

test('independent provider credentials, model lists and judge calls stay isolated without Playground',async t=>{
  const {bench,pg,requests,auth}=await setup(t);
  const seen=[];
  const judge=http.createServer(async(req,res)=>{
    let text='';for await(const c of req)text+=c;
    seen.push({path:req.url,auth:req.headers.authorization,body:text});
    res.setHeader('Content-Type','application/json');
    if(req.method==='GET')return res.end(JSON.stringify({data:[{id:'judge-model'}]}));
    res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'{"pass":true,"reason":"ok"}'},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:5}}));
  });
  await new Promise(r=>judge.listen(0,'127.0.0.1',r));
  t.after(()=>{judge.closeAllConnections();judge.close();});
  const url=pg.config.baseUrl;
  pg.config=null;
  const {id:testId}=await bench.providers.edit('save',{model:'test',baseUrl:url,apiKey:'test-secret'});
  const {id:judgeId}=await bench.providers.edit('save',{model:'test',baseUrl:'http://127.0.0.1:'+judge.address().port+'/v1',apiKey:'judge-secret'});
  assert.deepEqual((await bench.providers.models({id:judgeId})).models,['judge-model']);
  const input={...suite,repeats:1,providerId:testId,judgeProviderId:judgeId,shareProvider:false,judgeModel:suite.model,judgeRates:{input:4,output:2}};
  const previous=bench.plan(input).key;
  await bench.providers.edit('save',{id:testId,model:'test',baseUrl:url,apiKey:'rotated-test-key'});
  assert.throws(()=>bench.action('start',{suite:input,confirm:previous}),/changed/);
  const plan=bench.plan(input);
  assert.equal(plan.config.apiKey,'rotated-test-key');
  assert.notEqual(plan.preview.testUrl,plan.preview.judgeUrl);
  const {id}=bench.action('start',{suite:input,confirm:plan.key});await bench.task;
  assert.equal(requests.length,4);assert.equal(seen.length,3);
  assert.ok(auth.every(v=>v==='Bearer rotated-test-key'));
  assert.ok(seen.every(r=>r.auth==='Bearer judge-secret'));
  assert.ok(seen.slice(1).every(r=>!JSON.parse(r.body).tools && r.body.includes('judge-only rubric')));
  const report=bench.action('report',{id});
  assert.ok(report.results.every(r=>r.judge.cost===0.00005));
  assert.doesNotMatch(JSON.stringify([bench.state(),report]),/judge-secret|rotated-test-key/);
  assert.equal(bench.plan({...input,shareProvider:true}).judgeConfig.apiKey,'rotated-test-key');
  await bench.providers.edit('remove',{id:judgeId});
  assert.throws(()=>bench.plan(input),/provider/);
});

test('shared provider uses separate role defaults, suite overrides and one credential', async t=>{
  const {bench,pg,requests,auth}=await setup(t);
  await bench.providers.edit('save',{...pg.config,id:'playground',model:'gpt-5.4-mini',judgeModel:'gpt-6-sol'});
  const input={...suite,model:'',repeats:1};
  const plan=bench.plan(input);
  assert.equal(plan.preview.model,'gpt-5.4-mini');
  assert.equal(plan.preview.judgeModel,'gpt-6-sol');
  assert.equal(bench.plan({...input,model:'custom-test'}).preview.judgeModel,'gpt-6-sol');
  assert.equal(bench.plan({...input,judgeModel:'custom-judge'}).preview.judgeModel,'custom-judge');
  bench.action('start',{suite:input,confirm:plan.key});
  await bench.task;
  assert.deepEqual(requests.map(x=>x.model),['gpt-5.4-mini','gpt-5.4-mini','gpt-6-sol','gpt-5.4-mini','gpt-5.4-mini','gpt-6-sol']);
  assert.ok(auth.every(x=>x==='Bearer private-key'));
  assert.ok(requests.every(x=>x.max_completion_tokens));
  assert.ok(!requests[2].tools);
  await bench.providers.edit('save',{...pg.config,id:'playground',judgeModel:''});
  assert.equal(bench.plan({...input,model:'custom-test'}).preview.judgeModel,'custom-test');
});

test('tool insights separate names by server and link peak tokens and execution time to different steps',()=>{
  const call=(id,ms)=>({type:'mcp',status:'success',executionMs:ms,durationMs:7000,approvalMs:3000,
    request:{name:'@1/list',toolCallId:id,arguments:{}},response:{structuredContent:{items:Array(120).fill('abc')}}});
  const llm=(id,content)=>({type:'llm',requestStartedAt:1,request:{messages:[{role:'tool',tool_call_id:id,content}]}});
  const steps=[call('a',50),llm('a','x'.repeat(200)),call('b',2500),llm('b','small')];
  const first=score({steps,answer:'done',status:'completed',durationMs:15000},{});
  const second=score({steps:[{...call('c',null),status:'denied'}],answer:'',durationMs:10},{});
  const groups=aggregateTools({servers:[{id:1},{id:2}],results:[
    {...first,seq:4,server:1},{...second,seq:5,server:2}
  ]});
  assert.equal(groups.length,2);
  const [a,b]=groups;
  assert.equal(a.duplicates,1);
  assert.equal(a.peak.forwarded.step,0);
  assert.equal(a.peak.ms.step,2);
  assert.equal(a.peak.ms.row.seq,4);
  assert.equal(a.maxMs,2500);
  assert.equal(a.avgMs,1275);
  assert.equal(a.forwarded,52);
  assert.equal(a.serverTokens,52);
  const finding=diagnose(a,a.peak.forwarded,'forwarded');
  assert.equal(finding.severity,'warning');
  assert.match(finding.notes.join(' '),/120 items returned with no arguments/);
  assert.equal(b.avgMs,null);
  assert.equal(b.delivered,0);
  assert.equal(b.serverTokens,0);
  assert.doesNotMatch(JSON.stringify(first.toolStats),/abc|arguments/);
});

test('insight severity distinguishes failed calls, optimization signals and sparse samples',()=>{
  const check=call=>diagnose({timed:1,duplicates:0},{status:'success',ms:50,...call},'avgMs');
  assert.equal(check({}).severity,'neutral');
  assert.equal(check({}).limited,true);
  assert.equal(check({ms:1200}).severity,'warning');
  assert.equal(check({forwarded:5000}).severity,'warning');
  assert.equal(check({status:'error',ms:1200}).severity,'error');
});

test('review history and raw payloads survive reopen, re-judge offline from MCP, manual decision wins',async t=>{
  const {bench,requests,pool,file,pg}=await setup(t);
  const input={...suite,repeats:1};
  const {id}=bench.action('start',{suite:input,confirm:bench.plan(input).key});
  await bench.task;
  const db=new History(file); t.after(()=>db.close());
  const saved=new Benchmarks(db.db,pg,pool);
  const key={id,seq:0};
  const start=await saved.action('review',key);
  assert.equal(start.version,1);
  assert.equal(start.result.pass,true);
  const raw=await saved.action('judge-payload',{...key,attempt:0});
  assert.deepEqual(JSON.parse(raw.request),requests[2]);
  assert.ok(JSON.parse(raw.response).choices.length);
  assert.doesNotMatch(JSON.stringify(raw),/private-key/);
  await assert.rejects(saved.action('manual',{...key,version:1,pass:false,reason:'  '}),/reason/);
  await saved.action('manual',{...key,version:1,pass:false,reason:'Not enough evidence'});
  await assert.rejects(saved.action('manual',{...key,version:1,pass:true,reason:'stale'}),/changed/);
  for(const c of pool.clients.values())await c.close();
  const before=requests.length;
  const retry={...key,version:2,reference:'Updated rubric',destination:start.destination};
  await assert.rejects(saved.action('rejudge',{...retry,destination:{}}),/changed/);
  await saved.action('rejudge',retry);
  assert.equal(requests.length,before+1);
  assert.ok(!requests.at(-1).tools);
  const body=JSON.parse(requests.at(-1).messages[1].content);
  assert.equal(body.answer,start.answer);
  assert.equal(body.reference,retry.reference);
  const current=bench.action('report',{id}).results[0];
  assert.equal(current.pass,false);
  assert.equal(current.autoPass,true);
  assert.equal(current.reviews.length,3);
  assert.equal(current.manual.reason,'Not enough evidence');
  await saved.action('restore',{...key,version:3,reason:'Reviewed evidence'});
  assert.equal(bench.action('report',{id}).results[0].pass,true);
  assert.ok(!JSON.stringify(bench.action('report',{id})).includes('Updated rubric'));
  saved.action('delete',{id});
  await assert.rejects(saved.action('judge-payload',{...key,attempt:0}),/No Judge payload/);
});

test('Judge retains SSE frames and error bodies, masking provider credentials',async t=>{
  const {judgeAnswer}=await import('../src/benchmark-reviews.js');
  const frame='data: '+JSON.stringify({choices:[{delta:{content:'{"pass":null,"reason":"Need more evidence"}'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n';
  let fail=false;
  const server=http.createServer((req,res)=>{
    if(fail){res.writeHead(429);res.end('limited private-test-key');return;}
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.write(frame.slice(0,16));res.end(frame.slice(16));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const config={model:'judge',apiKey:'private-test-key',baseUrl:'http://127.0.0.1:'+server.address().port,maxTokens:256};
  const run=()=>judgeAnswer(config,suite.cases[0],'private-test-key',new AbortController().signal);
  const first=await run();
  assert.equal(first.raw.response,frame);
  assert.equal(first.grade.reason,'Need more evidence');
  assert.doesNotMatch(first.raw.request,/private-test-key/);
  fail=true;
  const retry=await run();
  assert.equal(retry.grade.http,429);
  assert.equal(retry.raw.response,'limited [redacted]');
  assert.doesNotMatch(JSON.stringify(retry),/private-test-key/);
});
