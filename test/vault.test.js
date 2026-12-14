import test from 'node:test';
import assert from 'node:assert/strict';
import { KeychainVault } from '../src/vault.js';
import { Playground } from '../src/playground.js';
import { CaptureStore } from '../src/store.js';
import { DirectClient } from '../src/client.js';
import { fileURLToPath } from 'node:url';
const fakeStore=()=>{const values=new Map();return {values,entryFactory:(service,account)=>({async getPassword(){return values.get(service+account)??null;},async setPassword(value){values.set(service+account,value);},async deleteCredential(){return values.delete(service+account);}})};};
test('LLM configuration and API key survive a new instance; secret is absent from status; Forget deletes it',async()=>{
 const f=fakeStore(),vault=new KeychainVault({entryFactory:f.entryFactory});const one=new Playground({},new CaptureStore(),vault);
 await one.configureSaved({baseUrl:'https://example.com/v1',model:'m',apiKey:'private-key',reasoningEffort:'none'});
 assert.equal(one.storage.saved,true);const two=new Playground({},new CaptureStore(),vault);await two.restore();assert.equal(two.config.apiKey,'private-key');assert.equal(two.config.reasoningEffort,'none');assert.ok(!JSON.stringify(two.status()).includes('private-key'));
 await two.forgetSaved();const three=new Playground({},new CaptureStore(),vault);await three.restore();assert.equal(three.config,null);assert.equal(f.values.size,0);
});
test('Keychain denial stays memory-only, does not leak underlying error, and failed delete never reports success',async()=>{
 const vault=new KeychainVault({entryFactory:()=>({async getPassword(){throw Error('sensitive raw details');},async setPassword(){throw Error('sensitive raw details');},async deleteCredential(){throw Error('sensitive raw details');}})});
 const pg=new Playground({},new CaptureStore(),vault);await pg.restore();assert.match(pg.storage.error,/Cannot read/);
 const config=await pg.configureSaved({baseUrl:'https://example.com',model:'m',apiKey:'memory-secret'});assert.equal(config.storage.saved,false);assert.match(config.storage.error,/Cannot save/);assert.ok(!JSON.stringify(pg.status()).includes('sensitive raw details'));
 await assert.rejects(()=>pg.forgetSaved(),/Cannot delete/);assert.equal(pg.config.apiKey,'memory-secret');
});
test('Keychain operations are ordered and isolated by port/profile; corrupted data is rejected',async()=>{
 const f=fakeStore(),one=new KeychainVault({scope:'4318',entryFactory:f.entryFactory}),two=new KeychainVault({scope:'4319',entryFactory:f.entryFactory});
 await Promise.all([one.write('llm',{apiKey:'a'}),one.write('llm',{apiKey:'b'}),one.remove('llm')]);assert.equal(await one.read('llm'),null);
 await one.write('llm',{apiKey:'c'});assert.equal(await two.read('llm'),null);assert.equal(await one.read('mcp'),null);
 f.values.set(one.service+'4318:llm','broken');await assert.rejects(()=>one.read('llm'),/Cannot read/);
});
test('saved stdio connection reconnects after restart, Disconnect retains login and Forget removes it',async t=>{
 const f=fakeStore(),vault=new KeychainVault({entryFactory:f.entryFactory});const one=new DirectClient(new CaptureStore(),vault);t.after(()=>one.close());
 await one.connect({transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('../examples/server.js',import.meta.url))]},'http://127.0.0.1:4318');await one.configureAgent({session:one.context.session,tool:'get_weather',mode:'ask'});
 await one.configureAgent({session:one.context.session,enabled:false});
 assert.equal(one.storage.saved,true);await one.close();
 const two=new DirectClient(new CaptureStore(),vault);t.after(()=>two.close());await two.loadSaved();assert.equal(two.savedProfile.autoReconnect,true);await two.reconnect('http://127.0.0.1:4318');assert.equal(two.status().state,'connected');
 assert.deepEqual(two.agentPolicy,{overrides:[['get_weather','ask']],enabled:false});
 await two.disconnect();assert.equal(two.savedProfile.autoReconnect,false);assert.equal(two.storage.saved,true);await two.reconnect('http://127.0.0.1:4318');await two.forgetSaved();assert.equal(two.status().saved,null);assert.equal(await vault.read('mcp'),null);
});
test('app initialization restores saved LLM and reconnects last MCP without exposing credentials',async t=>{
 const {createApp}=await import('../src/server.js');const f=fakeStore(),vault=new KeychainVault({entryFactory:f.entryFactory});
 const one=createApp({vault});await one.ready;
 await one.playground.configureSaved({baseUrl:'https://example.com/v1',model:'fixture',apiKey:'api-key-private'});
 await one.directClient.connect({transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('../examples/server.js',import.meta.url))]},'http://127.0.0.1:4318');await one.directClient.close();
 const two=createApp({vault});t.after(()=>two.directClient.close());await two.initialize('http://127.0.0.1:4318');assert.equal(two.playground.config.apiKey,'api-key-private');assert.equal(two.directClient.status().state,'connected');assert.equal(two.directClient.status().tools.length,2);
 assert.ok(!JSON.stringify(two.playground.status()).includes('api-key-private'));await two.directClient.forgetSaved();await two.playground.forgetSaved();
});

test('LLM settings migrate role keys, persist defaults and isolate model overrides',async()=>{
  const {Providers}=await import('../src/providers.js');
  const f=fakeStore(),vault=new KeychainVault({entryFactory:f.entryFactory});
  await vault.write('llm',{config:{model:'old',baseUrl:'https://a.example/v1',apiKey:'key-a'}});
  await vault.write('bench-judge',{baseUrl:'https://b.example/v1',apiKey:'key-b'});
  const profiles=new Providers({vault});
  await profiles.restore();
  assert.equal(profiles.resolve().model,'old');
  assert.equal(profiles.resolve('judge','other').apiKey,'key-b');
  await assert.rejects(()=>profiles.edit('save',{id:'judge',model:'new',baseUrl:'https://a.example/v1'}),/new API key/);
  await profiles.edit('save',{id:'judge',model:'new',judgeModel:'grader',baseUrl:'https://b.example/v1/',rates:{input:1,output:2}});
  await profiles.edit('default',{id:'judge'});
  const loaded=new Providers({vault});await loaded.restore();
  assert.equal(loaded.get('playground').apiKey,'key-a');
  assert.equal(loaded.resolve().apiKey,'key-b');
  assert.equal(loaded.resolve('judge','override').rates,undefined);
  assert.equal(loaded.resolve().model,'new');
  assert.equal(loaded.get().judgeModel,'grader');
  assert.doesNotMatch(JSON.stringify(loaded.state()),/key-a|key-b/);
  assert.equal(await vault.read('bench-judge'),null);
  await loaded.edit('remove',{id:'judge'});
  assert.throws(()=>loaded.resolve('judge'),/provider/);
  assert.equal(loaded.resolve().model,'old');
});
