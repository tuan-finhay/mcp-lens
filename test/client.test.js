import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DirectClient } from '../src/client.js';
import { CaptureStore } from '../src/store.js';
import { createApp } from '../src/server.js';
import { KeychainVault } from '../src/vault.js';
async function listen(server) { await new Promise(r=>server.listen(0,'127.0.0.1',r));return `http://127.0.0.1:${server.address().port}`; }
async function fixture(t,{oauth=false}={}) {
  let base, challenge, redirectUri, validToken='test-oauth-token', registrations=0, refreshes=0; const received=[];
  const server=http.createServer(async(req,res)=>{
    let raw='';for await(const c of req)raw+=c;
    const json=(data,status=200,headers={})=>{res.writeHead(status,{'Content-Type':'application/json',...headers});res.end(JSON.stringify(data));};
    if(req.url.startsWith('/.well-known/oauth-protected-resource'))return json({resource:base,authorization_servers:[base]});
    if(req.url.startsWith('/.well-known/oauth-authorization-server'))return json({issuer:base,authorization_endpoint:base+'/authorize',token_endpoint:base+'/token',registration_endpoint:base+'/register',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none']});
    if(req.url==='/register'){ registrations++; const metadata=JSON.parse(raw);redirectUri=metadata.redirect_uris[0];return json({...metadata,client_id:'lens-test-client'},201); }
    if(req.url==='/token') {const params=new URLSearchParams(raw);if(params.get('grant_type')==='refresh_token'){refreshes++;assert.equal(params.get('refresh_token'),'refresh-test');return json({access_token:validToken,token_type:'Bearer',expires_in:3600,refresh_token:'refresh-test'});} assert.equal(params.get('redirect_uri'),redirectUri);assert.equal(params.get('code'),'one-time-code');assert.equal(createHash('sha256').update(params.get('code_verifier')).digest('base64url'),challenge);return json({access_token:'test-oauth-token',token_type:'Bearer',expires_in:3600,refresh_token:'refresh-test'});}
    if(req.url!=='/mcp')return json({},404);
    if(oauth && req.headers.authorization!==`Bearer ${validToken}`)return json({error:'invalid_token'},401,{'WWW-Authenticate':`Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`});
    if(req.method==='GET'){res.writeHead(405);return res.end();}
    if(req.method==='DELETE'){res.writeHead(200);return res.end();}
    const m=JSON.parse(raw);received.push({message:m,headers:req.headers});
    if(m.id===undefined){res.writeHead(202);return res.end();}
    const send=result=>json({jsonrpc:'2.0',id:m.id,result},200,{'Mcp-Session-Id':'fixture-session'});
    if(m.method==='initialize')return send({protocolVersion:m.params.protocolVersion,serverInfo:{name:'fixture',version:'1'},capabilities:{tools:{}}});
    if(m.method==='tools/list') {
      if(m.params?.cursor==='next')return send({tools:[{name:'fail',description:'Return tool error',inputSchema:{type:'object'}}]});
      res.writeHead(200,{'Content-Type':'text/event-stream'});const result=JSON.stringify({jsonrpc:'2.0',id:m.id,result:{tools:[{name:'echo',description:'Echo input',inputSchema:{type:'object',properties:{text:{type:'string'}}}}],nextCursor:'next'}});res.write('data: '+result.slice(0,30));setTimeout(()=>res.end(result.slice(30)+'\n\n'),5);return;
    }
    if(m.method==='tools/call')return send({isError:m.params.name==='fail',content:[{type:'text',text:JSON.stringify(m.params.arguments)}]});
    return json({jsonrpc:'2.0',id:m.id,error:{code:-32601,message:'Not found'}});
  });
  base=await listen(server); t.after(()=>{server.closeAllConnections();server.close();});
  return {base,received,setChallenge:value=>challenge=value,expire:()=>{validToken='refreshed-test-token';},get registrations(){return registrations;},get refreshes(){return refreshes;}};
}
test('independent HTTP client initializes, discovers paginated SSE tools and captures calls',async t=>{
  const f=await fixture(t);const store=new CaptureStore();const client=new DirectClient(store);t.after(()=>client.close());
  const status=await client.connect({url:f.base+'/mcp',auth:'none'},'http://127.0.0.1:4318');
  assert.equal(status.state,'connected');assert.deepEqual(status.tools.map(t=>t.name),['echo','fail']);
  assert.equal(f.received[1].message.method,'notifications/initialized');
  assert.equal(f.received[2].headers['mcp-session-id'],'fixture-session');
  const {result}=await client.callTool({name:'echo',arguments:{text:'hello'}});assert.equal(result.content[0].text,'{"text":"hello"}');
  await client.callTool({name:'fail',arguments:{}});assert.equal(store.entries.at(-1).status,'error');
  assert.equal(store.entries.filter(e=>e.status==='pending').length,0);
  await client.disconnect();assert.equal(client.status().state,'disconnected');
});
test('OAuth discovery, PKCE, callback state validation and secret isolation',async t=>{
  const f=await fixture(t,{oauth:true});const {app,store,directClient,token}=createApp();const origin=await listen(app);t.after(async()=>{await directClient.close();app.closeAllConnections();app.close();});
  const response=await fetch(origin+'/api/client/connect',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({url:f.base+'/mcp',auth:'oauth'})});
  const status=await response.json();assert.equal(status.state,'auth_required');const authorization=new URL(status.authorizationUrl);f.setChallenge(authorization.searchParams.get('code_challenge'));
  assert.equal(authorization.searchParams.get('code_challenge_method'),'S256');
  const wrong=await fetch(origin+'/oauth/callback?code=one-time-code&state=wrong');assert.equal(wrong.status,400);
  const callback=new URL(authorization.searchParams.get('redirect_uri'));callback.searchParams.set('code','one-time-code');callback.searchParams.set('state',authorization.searchParams.get('state'));
  const result=await fetch(callback,{redirect:'manual'});assert.equal(result.status,303);assert.equal(directClient.status().state,'connected');
  const replay=await fetch(callback,{redirect:'manual'});assert.equal(replay.status,400);
  assert.ok(!JSON.stringify(directClient.status()).includes('test-oauth-token'));assert.ok(!JSON.stringify(store.snapshot()).includes('test-oauth-token'));
  assert.equal((await fetch(origin+'/api/client/disconnect',{method:'POST'})).status,401);
});
test('independent stdio client launches and closes its own server',async t=>{
  const store=new CaptureStore();const client=new DirectClient(store);t.after(()=>client.close());
  const status=await client.connect({transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('../examples/server.js',import.meta.url))]},'http://127.0.0.1:4318');
  assert.equal(status.state,'connected');assert.equal(status.tools.length,2);
  const {result}=await client.callTool({name:'get_weather',arguments:{city:'Atlantis'}});assert.equal(result.isError,true);assert.equal(store.entries.at(-1).status,'error');
  await client.disconnect();assert.equal(client.status().state,'disconnected');
});
test('no-auth 401 and bad input are actionable without leaking credentials',async t=>{
  const f=await fixture(t,{oauth:true});const client=new DirectClient(new CaptureStore());t.after(()=>client.close());
  const status=await client.connect({url:f.base+'/mcp',auth:'bearer',token:'private-test-token'},'http://127.0.0.1:4318');
  assert.equal(status.state,'error');assert.match(status.error,/401/);assert.ok(!JSON.stringify(status).includes('private-test-token'));
  await assert.rejects(()=>client.callTool({name:'echo',arguments:{}}),/Connect/);
  await assert.rejects(()=>client.connect({url:'file:///etc/passwd'},'http://127.0.0.1:4318'),/HTTP/);
});

test('OAuth login survives restart, refreshes an expired access token, and Forget deletes saved tokens',async t=>{
  const f=await fixture(t,{oauth:true});const values=new Map();
  const vault=new KeychainVault({entryFactory:(_s,a)=>({async getPassword(){return values.get(a)??null;},async setPassword(v){values.set(a,v);},async deleteCredential(){return values.delete(a);}})});
  const one=new DirectClient(new CaptureStore(),vault);t.after(()=>one.close());const status=await one.connect({url:f.base+'/mcp',auth:'oauth'},'http://127.0.0.1:4318');
  const auth=new URL(status.authorizationUrl);f.setChallenge(auth.searchParams.get('code_challenge'));
  await one.callback(new URLSearchParams({state:auth.searchParams.get('state'),code:'one-time-code'}));assert.equal(one.status().state,'connected');assert.equal(f.registrations,1);
  const persisted=await vault.read('mcp');assert.equal(persisted.oauth.credentials.refresh_token,'refresh-test');assert.equal(persisted.oauth.verifier,undefined);assert.equal(persisted.oauth.nonce,undefined);
  await one.close();f.expire();
  const two=new DirectClient(new CaptureStore(),vault);t.after(()=>two.close());await two.loadSaved();await two.reconnect('http://127.0.0.1:4318');
  assert.equal(two.status().state,'connected');assert.equal(f.registrations,1);assert.equal(f.refreshes,1);assert.equal((await vault.read('mcp')).oauth.credentials.access_token,'refreshed-test-token');assert.ok(!JSON.stringify(two.status()).includes('refresh-test'));
  await two.forgetSaved();assert.equal(await vault.read('mcp'),null);
});

test('CLI regression runs only auto-approved tool cases and exits nonzero for skipped calls',async t=>{
  const {execFile}=await import('node:child_process');
  const f=await fixture(t);
  const {app,token,directClient}=createApp({});
  const host=await listen(app);
  t.after(()=>{app.closeAllConnections();app.close();});
  await directClient.connect({transport:'http',url:f.base+'/mcp',auth:'none'},host);
  const perms=directClient.permissions();
  await directClient.savePermissions({...perms,tools:perms.tools.map(tool=>({...tool,mode:tool.name==='echo'?'auto':'ask'}))});
  async function post(path,data) {
    const r=await fetch(host+'/api/collections/'+path,{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify(data)});
    assert.equal(r.status,200);
    return r.json();
  }
  await post('profile',{name:'CI',id:0,session:perms.session});
  const entry={collection:'Suite',title:'echo',tool:'echo',args:{text:'ok'},expected:{isError:false,content:[{type:'text',text:'{"text":"ok"}'}]}};
  await post('save',entry);
  const run=()=>new Promise(resolve=>execFile(process.execPath,['scripts/regression.js','Suite','CI',String(app.address().port)],
    (error,out,err)=>resolve({code:error?.code ?? 0,out,err})));
  const first=await run();
  assert.equal(first.code,0,first.err+first.out);
  assert.equal(JSON.parse(first.out).results[0].status,'Passed');
  await post('save',{...entry,tool:'fail',title:'needs approval'});
  const second=await run();
  assert.equal(second.code,1);
  assert.equal(JSON.parse(second.out).results[1].status,'Skipped');
  assert.deepEqual(f.received.filter(r=>r.message.method==='tools/call').map(r=>r.message.params.name),['echo','echo']);
});

test('replay checks the destination session and policy for identically named tools',async t=>{
  const a=await fixture(t),b=await fixture(t);
  const {app,token,directClient}=createApp({});
  const host=await listen(app);
  t.after(()=>{app.closeAllConnections();app.close();});
  async function post(path,data={},status=200) {
    const response=await fetch(host+'/api/'+path,{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify(data)});
    const text=await response.text();
    assert.equal(response.status,status,text);
    return status===200 ? JSON.parse(text) : text;
  }
  const config=f=>({transport:'http',url:f.base+'/mcp',auth:'none'});
  await post('client/connect',config(a));
  const perms=directClient.permissions();
  await directClient.savePermissions({...perms,tools:perms.tools.map(tool=>({...tool,mode:'auto'}))});
  const {id}=await post('client/add');
  await post('client/connect?server='+id,config(b));
  const targets=await post('replay/targets',{name:'echo'});
  assert.deepEqual(targets.map(x=>[x.id,x.approval]),[[0,false],[id,true]]);
  const path='client/replay?server='+id;
  const input={name:'echo',arguments:{text:'edited'},session:targets[1].session};
  assert.match(await post(path,input,400),/Approval required/);
  assert.match(await post(path,{...input,approved:true,session:targets[0].session},400),/Server changed/);
  await post(path,{...input,approved:true});
  const calls=f=>f.received.filter(r=>r.message.method==='tools/call').map(r=>r.message.params.arguments);
  assert.deepEqual(calls(a),[]);
  assert.deepEqual(calls(b),[input.arguments]);
});
