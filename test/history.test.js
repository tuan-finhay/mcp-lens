import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {History,shareSession} from '../src/history.js';

test('history survives restart, pairs replies, imports independently and prunes expired sessions', t=>{
  const dir=mkdtempSync(join(tmpdir(),'lens-test-'));
  const file=join(dir,'history.sqlite');
  let history=new History(file);
  t.after(()=>{history.close();rmSync(dir,{recursive:true,force:true});});
  const entry={id:'call',method:'tools/call',request:{params:{apiKey:'private'}}};
  history.save('traffic','a','Fixture',entry);
  history.save('traffic','a','Fixture',{...entry,response:{result:'ok'}});
  history.retention(7);
  history.close();
  history=new History(file);
  assert.equal(history.days,7);
  const [session]=history.list(0).sessions;
  assert.equal(session.total,1);
  const copy=shareSession(history.read(session.id));
  assert.equal(copy.items[0].response.result,'ok');
  assert.equal(copy.items[0].request.params.apiKey,'[redacted]');
  const imported=history.import(copy);
  assert.notEqual(imported.id,session.id);
  assert.throws(()=>history.import({...copy,items:[{}]}));
  history.db.prepare('UPDATE sessions SET updated=0 WHERE id=?').run(session.id);
  history.prune();
  assert.deepEqual(history.list(0).sessions.map(s=>s.id),[imported.id]);
});

test('history filters by paired server/tool, original call dates and payload across pages', t=>{
  const h=new History(':memory:');
  t.after(()=>h.close());
  const call=(server,tool,timestamp)=>({server,tool,method:'tools/call',timestamp});
  const item={prompt:'Giá cổ phiếu',startedAt:100,steps:[{wire:[call('A','price',101),call('B','list',102)]}]};
  const {id}=h.import({format:'mcp-lens/session-v1',kind:'chat',title:'sample',items:[item]});
  h.db.prepare('UPDATE sessions SET updated=1').run();
  for(let i=0;i<52;i++) h.save('traffic',i,'other',{id:String(i),...call('C','other',110)});
  assert.equal(h.list(0).more,true);
  assert.equal(h.list(0,{server:'A',tool:'price',from:101,to:102,q:'CỔ'}).sessions[0].id,id);
  assert.equal(h.list(0,{server:'A',tool:'list'}).sessions.length,0);
  assert.equal(h.list(0,{server:'A',to:101}).sessions.length,0);
  assert.deepEqual(h.list(0).servers,['A','B','C']);
  h.prune();
  assert.deepEqual(h.list(0).servers,['C']);
});

test('analytics deduplicates chat copies, tracks payloads, scope, errors and retention',t=>{
  const h=new History(':memory:');
  t.after(()=>h.close());
  const timestamp=Date.now()-7200000;
  h.save('chat','conversation','hello',{id:'turn',steps:[]});
  for (let i=1;i<=100;i++) {
    const call={id:'c'+i,method:'tools/call',tool:'price',server:'A',timestamp,traceId:'turn',
      request:{params:{arguments:i%2 ? {x:1,y:2} : {y:2,x:1}}}};
    h.save('traffic','a','A',{...call,status:'pending'});
    h.save('traffic','a','A',{...call,status:i===100?'error':'success',duration:i,
      response:i===100?{error:{code:1}}:{result:{content:[]}}});
  }
  assert.equal(h.metrics.report(1).length,0);
  const [r]=h.metrics.report(24);
  assert.deepEqual([r.calls,r.errors,r.p50.duration,r.p95.duration,r.p99.duration,r.max.duration],[100,1,50,95,99,100]);
  assert.deepEqual([r.empty,r.duplicates,r.agentCalls,r.conversations],[99,99,100,1]);
  assert.equal(r.latest.failure,'JSON-RPC');
  assert.equal(h.metrics.inspect(r.latest).id,'c100');
  const sample=options=>h.metrics.samples({server:'A',tool:'price',...options});
  assert.equal(sample().more,true);
  assert.equal(sample({page:1}).rows[0].rid,'c50');
  assert.equal(sample({scope:'agent',page:1}).more,false);
  assert.equal(sample({scope:'success'}).rows[0].rid,'c99');
  assert.equal(sample({hours:1}).rows.length,0);
  assert.equal(sample({server:'B'}).rows.length,0);
  assert.throws(()=>sample({scope:'unknown'}));
  assert.ok(r.req && r.res && r.tokens);
  h.import(h.read(r.latest.sid));
  assert.equal(h.metrics.report()[0].calls,100);
  h.db.prepare('UPDATE sessions SET updated=0').run();
  h.prune();
  assert.equal(h.metrics.report().length,0);
});

test('names, notes, bookmarks survive restart, updates and pinned retention but local metadata stays private', t=>{
  const dir=mkdtempSync(join(tmpdir(),'lens-meta-'));
  const file=join(dir,'history.sqlite');
  let h=new History(file);
  t.after(()=>{h.close();rmSync(dir,{recursive:true,force:true});});
  h.save('traffic','a','A',{id:'first',method:'ping',status:'pending'});
  const {id}=h.list(0).sessions[0];
  h.bookmark({id,index:0,enabled:true});
  h.annotate({id,title:'Latency',note:'Điều tra',pinned:true});
  h.save('traffic','a','A',{id:'first',method:'ping',status:'success',response:{result:{}}});
  h.save('traffic','b','B',{id:'second',method:'ping'});
  h.close();
  h=new History(file);
  assert.equal(h.list(0).sessions[0].id,id);
  assert.equal(h.list(0,{scope:'bookmarks',q:'ĐIỀU'}).sessions.length,1);
  assert.equal(h.list(0,{scope:'notes'}).sessions[0].title,'Latency');
  assert.deepEqual(h.read(id).bookmarks,[0]);
  assert.equal(shareSession(h.read(id)).note,undefined);
  assert.equal(shareSession(h.read(id)).bookmarks,undefined);
  h.db.exec('UPDATE sessions SET updated=1');
  h.retention(1,2);
  assert.equal(h.list(0).sessions.length,1);
  assert.equal(h.list(0).storage.used,h.list(0).storage.protected);
  h.annotate({id,title:'Latency',note:'',pinned:false});
  h.prune();
  assert.equal(h.list(0).storage.used,0);
});
test('payload cap evicts oldest unpinned sessions and protects in-flight calls',t=>{
  const h=new History(':memory:');
  t.after(()=>h.close());
  const payload='x'.repeat(600000);
  for(const id of ['a','b','c']) h.save('traffic',id,id,{id,method:'ping',status:id==='a'?'pending':'success',payload});
  assert.ok(h.storage().used>1800000);
  h.retention(0,1);
  assert.deepEqual(h.list(0).sessions.map(s=>s.title),['a']);
  h.save('traffic','a','a',{id:'a',method:'ping',status:'success',payload:'small'});
  assert.ok(h.storage().used<200);
  assert.throws(()=>h.retention(0,-1));
});
test('bookmarked scope restricts payload and tool search to marked records',t=>{
  const h=new History(':memory:');
  t.after(()=>h.close());
  for (const tool of ['marked','hidden']) h.save('traffic','s','S',{id:tool,tool,method:'tools/call'});
  const id=h.list(0).sessions[0].id;
  h.bookmark({id,index:0,enabled:true});
  assert.equal(h.list(0,{scope:'bookmarks',tool:'hidden'}).sessions.length,0);
  assert.equal(h.list(0,{scope:'bookmarks',q:'hidden'}).sessions.length,0);
  assert.equal(h.list(0,{scope:'bookmarks',q:'marked',tool:'marked'}).sessions.length,1);
});

test('model usage replaces in-flight samples and excludes imported wire copies',t=>{
  const history=new History(':memory:');
  t.after(()=>history.close());
  const item={id:'turn',model:'sample',startedAt:Date.now(),steps:[],prompt:'Hello'};
  history.save('chat','a','A',item);
  history.save('chat','a','A',{...item,costUSD:0.01,usage:{reportedRounds:1,prompt_tokens:20,completion_tokens:10}});
  history.import(history.read(history.list(0).sessions[0].id));
  assert.deepEqual({...history.usage(24)[0]},{model:'sample',turns:1,input:20,output:10,cost:0.01,reported:1,priced:1,sessions:1});
  assert.equal(history.list(0,{trafficOnly:true}).sessions.length,0);
  history.db.exec('UPDATE sessions SET updated=1');
  history.prune();
  assert.equal(history.usage().length,0);
});

test('share masking protects nested credentials, sessions and URL tokens without changing local payload',()=>{
  const item={session:'secret-session',request:{params:{accessToken:'abc',url:'https://host/mcp?token=private',headers:{Cookie:'hidden'}}},
    response:{result:{content:[{text:'{"api_key":"other","public":"ok"}'}]}}};
  const out=shareSession({items:[item,item,{session:'different'}]});
  for (const value of ['secret-session','abc','private','hidden','other','different']) assert.ok(!JSON.stringify(out).includes(value));
  assert.equal(out.items[0].session,out.items[1].session);
  assert.notEqual(out.items[0].session,out.items[2].session);
  assert.equal(item.request.params.accessToken,'abc');
  assert.equal(JSON.parse(out.items[0].response.result.content[0].text).public,'ok');
});

test('synchronous ingest batches pair late replies, invalidate cached reports and reopen correctly',t=>{
  const dir=mkdtempSync(join(tmpdir(),'lens-batch-'));
  let h=new History(join(dir,'history.sqlite'));
  t.after(()=>{h.close();rmSync(dir,{recursive:true,force:true});});
  const sample={method:'tools/call',server:'s',tool:'echo',timestamp:Date.now(),status:'pending'};
  const save=(id,done)=>h.save('traffic','s','s',{...sample,id,...(done?{duration:5,status:'success',response:{result:{content:[]}}}:{})});
  h.batch(()=>{save('1',false);save('2',false);save('2',true);});
  assert.equal(h.metrics.report()[0].calls,1);
  assert.equal(h.metrics.report()[0].calls,1);
  h.batch(()=>save('1',true));
  assert.equal(h.metrics.report()[0].calls,2);
  h.close();h=new History(join(dir,'history.sqlite'));
  const session=h.list(0).sessions[0];
  assert.equal(session.total,2);
  assert.ok(h.read(session.id).items.every(i=>i.status==='success'));
  assert.equal(h.metrics.report()[0].calls,2);
});

test('linked traffic reads the archived next round only, including legacy calls and expired chats',t=>{
  const h=new History(':memory:');
  t.after(()=>h.close());
  const entry={method:'tools/call',id:'capture',traceId:'turn',stepId:'selected'};
  h.save('traffic','a','A',entry);
  const message=(tool_call_id,content)=>({role:'tool',tool_call_id,content});
  const turn={id:'turn',prompt:'legacy',steps:[
    {type:'mcp',id:'selected',request:{toolCallId:'a'}},
    {type:'mcp',id:'other',request:{toolCallId:'b'}},
    {type:'llm',request:{messages:[message('a','old'),{role:'assistant'},message('a','right'),message('b','other')]}}
  ]};
  h.save('chat','turn','Legacy',turn);
  const {sid}=h.db.prepare('SELECT sid FROM records WHERE rid=?').get(entry.id);
  const read=()=>h.linkedComparison({sid,rid:entry.id});
  assert.equal(read().modelContent,'right');
  const imported=h.import(h.read(sid));
  assert.throws(()=>h.linkedComparison({sid:imported.id,rid:entry.id}),/No linked/);
  turn.steps[2].request.messages.splice(2,1);
  h.save('chat','turn','Legacy',turn);
  assert.equal(read().modelContent,null);
  h.db.prepare("DELETE FROM sessions WHERE kind='chat'").run();
  assert.throws(read,/no longer/);
});

test('chat storage round-trips shared wire results and preserves distinct transport data',async t=>{
  const {TraceRecorder}=await import('../src/trace.js');
  const h=new History(':memory:');
  t.after(()=>h.close());
  const run={id:'roundtrip',prompt:'Check traces',steps:[]};
  const recorder=new TraceRecorder(run);
  for(const value of ['same','different']){
    const response=recorder.capture({value:'same'});
    const wire=recorder.wire([{method:'tools/call',response:{id:1,result:{value}}}],response);
    run.steps.push({type:'mcp',wire,response});
  }
  h.save('chat','s',run.prompt,run);
  const data=JSON.parse(h.db.prepare('SELECT data FROM records WHERE rid=?').get(run.id).data);
  assert.equal(data.steps[0].wire[0].response.result,undefined);
  assert.equal(data.steps[1].wire[0].response.result.value,'different');
  assert.deepEqual(h.read(h.list(0).sessions[0].id).items[0],run);
});
