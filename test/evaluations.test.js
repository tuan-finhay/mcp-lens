import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {Evaluations,scoreCase} from '../src/evaluations.js';
import {History} from '../src/history.js';
import {normalizeConfig} from '../src/llm.js';
async function provider(t,handler){const requests=[];const server=http.createServer(async(req,res)=>{let raw='';for await(const c of req)raw+=c;const data=JSON.parse(raw);requests.push(data);await handler(data,res,requests.length,req);});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});return {url:`http://127.0.0.1:${server.address().port}/v1`,requests};}
const response=(res,message,reason='stop')=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({id:'reply',model:'fixture',choices:[{index:0,message:{role:'assistant',...message},finish_reason:reason}],usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15}}));};
const toolCall=(name='mcp_1',args='{"city":"Saigon"}')=>({id:'call-1',type:'function',function:{name,arguments:args}});
function setup(t,url) {
  const h=new History(':memory:');
  t.after(()=>h.close());
  const tool={name:'weather',description:'Weather',runPolicy:'ask'};
  const config=normalizeConfig({model:'A',baseUrl:url,apiKey:'private-test'});
  const pool={catalog:()=>({tools:[tool]})};
  return new Evaluations(h.db,{config},pool);
}
test('isolated evaluation compares model and description with mock replies, usage, persistence and no-tool cases',async t=>{
  const p=await provider(t,(data,res)=>{
    if (data.messages.at(-1).role==='tool') return response(res,{content:'Sunny day'});
    if (data.messages.at(-1).content==='Hi') return response(res,{content:'Hello'});
    return response(res,{tool_calls:[toolCall()]},'tool_calls');
  });
  const ev=setup(t,p.url);
  const suite={name:'Test',rates:{input:1,output:2},cases:[
    {prompt:'Weather?',expected:[{tool:'weather',arguments:{city:'Saigon'}}],answerIncludes:'Sunny',mocks:{weather:{sun:true}}},
    {prompt:'Hi',expected:[]}],variant:{model:'B',descriptions:{weather:'Only for weather'}}};
  ev.save(suite);
  assert.deepEqual(ev.get('Test'),suite);
  const {id}=ev.start(suite);
  assert.throws(()=>ev.start(suite),/already/);
  await ev.task;
  const result=ev.read(id);
  assert.equal(result.status,'completed');
  assert.equal(result.results.length,4);
  assert.ok(result.results.every(r=>r.pass));
  assert.equal(result.results[0].usd,0.00004);
  assert.equal(result.results[1].usd,null);
  assert.equal(p.requests.length,6);
  assert.match(p.requests[1].messages.at(-1).content,/sun/);
  assert.equal(p.requests[2].model,'B');
  assert.match(p.requests[2].tools[0].function.description,/Only for weather/);
  assert.equal(p.requests[4].messages.length,2);
  assert.ok(!JSON.stringify(result).includes('private-test'));
  assert.throws(()=>ev.start({...suite,cases:[{prompt:'test',expected:[{tool:'missing'}]}]}),/unavailable/);
});
test('evaluation flags wrong order, extra calls and arguments',()=>{
  const row=scoreCase({expected:[{tool:'a',arguments:{x:1}},{tool:'b'}]},
    {status:'completed',answer:'',usage:{},steps:['b','a','c'].map(name=>({type:'mcp',status:'success',request:{name,arguments:{}}}))});
  assert.equal(row.pass,false);
  assert.equal(row.issues.length,4);
  assert.equal(row.usage,null);
});
test('stop cancels pending evaluation and skips remaining cases',async t=>{
  const p=await provider(t,()=>{});
  const ev=setup(t,p.url);
  const {id}=ev.start({name:'stop',cases:Array(3).fill({prompt:'Hello',expected:[]})});
  ev.stop();
  await ev.task;
  assert.equal(ev.read(id).status,'stopped');
  assert.equal(ev.read(id).results.length,1);
});
