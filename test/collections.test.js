import test from 'node:test';
import assert from 'node:assert/strict';
import {History} from '../src/history.js';
import {Collections} from '../src/collections.js';
import {differences,schemaChanges,metrics,modelDiffRows} from '../public/diff.js';
import {runCase} from '../public/regression.js';

test('case data and profile bindings persist independently from capture retention',t=>{
  const h=new History(':memory:');
  t.after(()=>h.close());
  const context={session:'abc',state:'connected',name:'example',options:{transport:'http',url:'https://example.com/mcp',token:'private'},tools:[{name:'lookup'}]};
  const pool={clients:new Map([[0,{context}]])};
  const c=new Collections(h.db,pool);
  const sample={title:'sample',tool:'lookup',collection:'team',args:{id:1},expected:{content:[]},ignore:'timestamp'};
  const {id}=c.save(sample);
  assert.throws(()=>c.save({...sample,args:null}));
  c.action('profile',{id:0,session:'abc',name:'Dev'});
  const {id:snapshot}=c.action('snapshot',{id:0,session:'abc',name:'v1'});
  const restored=new Collections(h.db,pool);
  assert.equal(restored.list(sample)[0].args.id,1);
  assert.deepEqual(restored.state().targets[0].profiles,['Dev']);
  assert.ok(!JSON.stringify(restored.state()).includes('private'));
  context.options.url='https://prod.example.com/mcp';
  context.session='def';
  assert.deepEqual(restored.state().targets[0].profiles,[]);
  assert.throws(()=>restored.target({id:0,session:'abc'}));
  context.tools=[];
  assert.equal(restored.action('schemas',{snapshot})[0].name,'lookup');
  restored.action('remove',{id});
  assert.deepEqual(restored.list(sample),[]);
});
test('ignore keys across embedded text and paths with exact array indexes',()=>{
  const left={text:'{"timestamp":1,"items":[1,2]}'},right={text:'{"timestamp":2,"items":[1,3]}'};
  assert.equal(differences(left,right).length,2);
  assert.deepEqual(differences(left,right,'timestamp, $.text.items[1]'),[]);
  assert.equal(metrics({content:[left]}).count,2);
});
test('schema changes identify removals, narrowed inputs, optional outputs and additions',()=>{
  const old={name:'test',inputSchema:{properties:{a:{enum:[1,2]}}},outputSchema:{required:['b']}};
  const next={name:'test',inputSchema:{properties:{a:{enum:[1]}},required:['a']},outputSchema:{}};
  const changes=schemaChanges([old,{name:'gone'}],[next,{name:'new'}]);
  assert.equal(changes[0].risks.length,3);
  assert.equal(changes[1].kind,'Removed');
  assert.equal(changes[2].kind,'Added');
});
test('regression never replays a stale target or denied case, even with ignored error flag',async()=>{
  const target={id:0,session:'a',approval:true};
  let calls=0;
  const post=async path=>{
    if (path==='replay/targets') return [target];
    calls++;return {result:{isError:true},duration:5};
  };
  const data={tool:'lookup',args:{},ignore:'isError',expected:{isError:false}};
  await assert.rejects(runCase(data,{...target,session:'old'},post,()=>true),/changed/);
  assert.equal((await runCase(data,target,post,()=>false)).status,'Skipped');
  assert.equal(calls,0);
  assert.equal((await runCase(data,target,post,()=>true)).status,'Failed');
  assert.equal(calls,1);
});

test('model comparison aligns retained blocks, full content removal and replacement messages',()=>{
  const text={type:'text',text:'{"a":1}'},note={type:'text',text:'keep'},structuredContent={a:1};
  const raw={content:[text,note,text],structuredContent};
  const rows=modelDiffRows(raw,{content:[note],structuredContent});
  assert.deepEqual(rows.map(r=>r.type),['Removed','Unchanged','Removed','Unchanged']);
  assert.equal(rows[1].otherPath,'$.content[0]');
  assert.equal(rows[1].path,'$.content[1]');
  assert.deepEqual(modelDiffRows(raw,{structuredContent}).map(r=>r.type),['Removed','Removed','Removed','Unchanged']);
  assert.deepEqual(modelDiffRows({isError:false},{isError:true,error:'too large'}).map(r=>r.type),['Changed','Added']);
});
