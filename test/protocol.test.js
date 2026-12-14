import test from 'node:test';
import assert from 'node:assert/strict';
import {validateTraffic,checkTraffic} from '../src/protocol.js';
const call=(method,params,id,result,direction='client')=>({method,direction,server:'test',session:'a',timestamp:1,duration:100,
  request:{method,jsonrpc:'2.0',params,id},response:result?{id,jsonrpc:'2.0',result}:undefined});
const version='2025-11-25';
const handshake=[
  {...call('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'lens',version:'1'}},1,
    {protocolVersion:version,capabilities:{tools:{}},serverInfo:{name:'test',version:'1'}}),duration:0},
  call('notifications/initialized')
];
const schema={type:'object',properties:{v:{type:'integer'}},required:['v']};
const list=call('tools/list',{},2,{tools:[{name:'price',inputSchema:schema,outputSchema:schema}]});
const invoke=call('tools/call',{name:'price',arguments:{v:1}},3,{structuredContent:{v:1},content:[{type:'text',text:'{"v":1}'}]});
test('worker validates versioned traffic and schema without reporting valid calls',async()=>{
  const report=await checkTraffic([...handshake,list,invoke]);
  assert.deepEqual(report.findings,[]);
  assert.equal(report.sessions[0].version,version);
  assert.equal(report.defaults.openWorldHint,true);
});
test('schema, cursor, cancellation, progress and correlation errors are linked to the negotiated spec',()=>{
  const bad=structuredClone(invoke);
  bad.request.params.arguments.v='wrong';
  bad.response.result.structuredContent={};
  bad.response.id='3';
  bad.request.params._meta={progressToken:0};
  const progress=call('notifications/progress',{progressToken:0,progress:1},undefined,undefined,'server');
  const report=validateTraffic([...handshake,list,bad,progress,progress,
    call('notifications/cancelled',{requestId:1}),call('prompts/list',{cursor:'abc'},3,{nextCursor:'abc'})]);
  for (const key of ['inputSchema','outputSchema','ID does not match','increase','cancelled','reused','cursor did not advance'])
    assert.ok(report.findings.some(f=>f.message.includes(key)),key);
  assert.ok(report.findings.every(f=>f.url.includes(version)));
});
test('transport, tool and JSON-RPC failures do not imply protocol violations',()=>{
  const report=validateTraffic([...handshake,list,
    call('tools/call',{name:'price',arguments:{v:2}},3,{isError:true,content:[]}),
    {...call('ping',{},4),transportError:'timeout'},
    {...call('ping',{},5),response:{jsonrpc:'2.0',id:5,error:{code:-32601,message:'missing'}}}]);
  assert.deepEqual(report.counts,{Error:0,Warning:0,Suggestion:0,Tool:1,Transport:1,'JSON-RPC':1});
});
