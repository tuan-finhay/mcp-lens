import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { CaptureStore, MessageObserver } from '../src/store.js';
import { createApp } from '../src/server.js';
const record = (s, direction, message, extra={}) => s.record({session:'one',server:'test',direction,message,...extra});
async function listen(server) { await new Promise(r => server.listen(0,'127.0.0.1',r)); return `http://127.0.0.1:${server.address().port}`; }
function cleanup(t, server) { t.after(() => { server.closeAllConnections(); server.close(); }); }
test('correlates both directions, ID types, sessions and out-of-order responses', () => {
  const s = new CaptureStore();
  record(s,'client',{id:1,method:'tools/call'}, {timestamp:100}); record(s,'server',{id:1,method:'sampling/createMessage'});
  record(s,'client',{id:'1',method:'ping'}); record(s,'client',{id:1,method:'ping'},{session:'two'});
  record(s,'server',{id:'1',result:{}}); record(s,'client',{id:1,result:{}}); record(s,'server',{id:1,result:{isError:true}},{timestamp:140});
  assert.deepEqual(s.entries.map(e=>e.status),['error','success','success','pending']); assert.equal(s.entries[0].duration,40);
});
test('bounded retention, pending map cleanup, delta snapshots and clear', () => {
  const s = new CaptureStore({maxEntries:2}); for(let id=0;id<3;id++) record(s,'client',{id,method:'ping'});
  assert.equal(s.entries.length,2); assert.equal(s.pending.size,2); assert.equal(s.dropped,1);
  const revision=s.revision; record(s,'server',{id:2,result:{}}); assert.equal(s.snapshot(revision).entries.length,1);
  s.clear(); assert.equal(s.bytes,0); assert.equal(s.snapshot(revision).reset,true);
  const tiny = new CaptureStore({maxBytes:10}); record(tiny,'client',{id:1,method:'ping'}); assert.equal(tiny.entries.length,0); assert.equal(tiny.pending.size,0);
});
test('observes split SSE, pretty JSON and oversized frames without corrupting next message', () => {
  const seen=[]; const s=new MessageObserver(m=>seen.push(m),'sse'); s.push('event: message\r\ndata: {"id":'); s.push('1,"result":{}}\r\n\r\n'); assert.equal(seen[0].id,1);
  const j=new MessageObserver(m=>seen.push(m),'json'); j.push('{\n "id":2,\n "result":{}\n}'); j.end(); assert.equal(seen[1].id,2);
  const l=new MessageObserver(m=>seen.push(m),'lines',30); l.push('x'.repeat(100)); l.push('\n{"id":3}\n'); assert.equal(seen[2].id,3);
});
test('HTTP proxy preserves headers, body, status and streamed SSE; rejects foreign origins', async t => {
  const upstream=http.createServer((req,res)=> { let body=''; req.on('data',c=>body+=c); req.on('end',()=> {
    assert.equal(req.headers.authorization,'Bearer example'); assert.equal(req.headers['mcp-session-id'],'session-a');
    const message=JSON.parse(body); res.writeHead(200,{'content-type':'text/event-stream','mcp-session-id':'session-a'});
    res.write('event: message\ndata: '+JSON.stringify({jsonrpc:'2.0',id:message.id,result:{content:[{type:'text',text:'✓'}]}}).slice(0,20));
    setTimeout(()=>res.end(JSON.stringify({jsonrpc:'2.0',id:message.id,result:{content:[{type:'text',text:'✓'}]}}).slice(20)+'\n\n'),15);
  }); }); cleanup(t,upstream); const upstreamUrl=await listen(upstream);
  const {app,store}=createApp({upstream:upstreamUrl}); cleanup(t,app); const url=await listen(app);
  const response=await fetch(url+'/mcp',{method:'POST',headers:{authorization:'Bearer example','mcp-session-id':'session-a'},body:JSON.stringify({id:4,method:'tools/call',params:{name:'demo'}},null,2)});
  assert.equal(response.headers.get('mcp-session-id'),'session-a'); assert.match(await response.text(),/✓/); assert.equal(store.entries[0].status,'success');
  assert.equal((await fetch(url+'/api/config',{headers:{origin:'https://evil.example'}})).status,403);
  assert.equal((await fetch(url+'/api/clear',{method:'POST'})).status,401);
});
test('stdio wrapper forwards exact bytes and captures real exchanges', async t => {
  const {app,store}=createApp(); cleanup(t,app); const url=await listen(app);
  const child=spawn(process.execPath,['src/cli.js','--hub',url,'--name','test-server','--',process.execPath,'-e',`process.stdin.on('data',c=>process.stdout.write(c))`],{cwd:process.cwd()});
  let out=''; let err=''; child.stdout.on('data',c=>out+=c); child.stderr.on('data',c=>err+=c);
  const input='{"jsonrpc":"2.0","id":9,"method":"ping"}\n'; child.stdin.end(input);
  const code=await new Promise(r=>child.on('close',r)); assert.equal(code,0,err); assert.equal(out,input); assert.equal(store.entries.length,2); assert.equal(store.entries[0].server,'test-server');
});
test('HTTP transport errors do not leave calls pending', async t => {
  const upstream=http.createServer((req,res)=>{ req.resume(); req.on('end',()=>{res.writeHead(503);res.end('unavailable');}); }); cleanup(t,upstream);
  const {app,store}=createApp({upstream:await listen(upstream)}); cleanup(t,app); const url=await listen(app);
  const res=await fetch(url+'/mcp',{method:'POST',body:JSON.stringify({id:1,method:'ping'})}); await res.text();
  assert.equal(res.status,503); assert.equal(store.entries[0].status,'error'); assert.match(store.entries[0].transportError,/503/); assert.equal(store.entries[0].response,null);
});
