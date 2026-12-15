import test from 'node:test';
import assert from 'node:assert/strict';
import {runInsights} from '../public/waterfall.js';

const tool=(name,id,args={})=>({label:name,type:'mcp',status:'success',request:{name,toolCallId:id,arguments:args}});
const llm=(input,cached)=>({type:'llm',response:{usage:{prompt_tokens:input,prompt_tokens_details:{cached_tokens:cached}}}});
test('groups retries and exact repeated arguments with original step offsets',()=>{
  const blocked=(start,server,args)=>({...tool('search',String(start),args),status:'error',
    response:{isError:true,content:[{text:'Rate limit exceeded. Retry after 39 seconds.'}]},
    dispatchAt:start,returnedAt:start+10,wire:[{server}]});
  const steps=[llm(5000,0),blocked(100,'one',{a:1,b:2}),blocked(200,'one',{b:2,a:1}),
    blocked(300,'two',{a:3}),blocked(50000,'one',{a:4}),llm(20000,10000)];
  const {findings,failed}=runInsights({steps});
  assert.equal(failed,4);
  assert.equal(findings[0].level,'Critical');
  assert.match(findings[0].evidence,/1 more rate-limit/);
  assert.deepEqual(findings[0].indices,[1,2,3,4]);
  const duplicate=findings.find(f=>f.title.includes('repeated'));
  assert.deepEqual(duplicate.indices,[2]);
  assert.equal(duplicate.side,'request');
  assert.deepEqual(findings.find(f=>f.title==='Growing context').indices,[5,0]);
  assert.match(findings.at(-1).title,/40%/);
});

test('attributes model payload once, identifies large batches and reports missing keys as evidence',()=>{
  const batch=llm(1000);
  batch.response.message={tool_calls:Array(40).fill({})};
  const quotes=Array.from({length:5},(_,i)=>({...tool('quote',String(i),{id:i}),response:{structuredContent:{price:10}}}));
  const messages=quotes.map((s,i)=>({role:'tool',tool_call_id:String(i),content:i===3?'x'.repeat(20000):'abc'}));
  const steps=[batch,...quotes,{...llm(8000),request:{messages}},llm(8000)];
  const {findings,forwarded}=runInsights({prompt:'ROE',steps});
  assert.equal(forwarded,5004);
  assert.deepEqual(findings.find(f=>f.title.startsWith('Large model')).indices,[4,1,2,3,5]);
  assert.deepEqual(findings.find(f=>f.title.includes('batches')).indices,[0]);
  assert.ok(findings.some(f=>f.title.includes('coverage')));
  quotes[0].response.structuredContent.roe=0.3;
  assert.ok(!runInsights({prompt:'ROE',steps}).findings.some(f=>f.title.includes('coverage')));
  assert.ok(!findings.some(f=>f.title.includes('cache')));
});
