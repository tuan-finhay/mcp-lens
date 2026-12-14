#!/usr/bin/env node
import {runCase} from '../public/regression.js';

async function main() {
  const [name,environment,port='4318']=process.argv.slice(2);
  if (!name || !environment || !/^\d{1,5}$/.test(port))
    throw Error('Usage: node scripts/regression.js COLLECTION ENVIRONMENT [PORT]');
  const base='http://127.0.0.1:'+port+'/api/';
  const {token}=await (await fetch(base+'config',{redirect:'error'})).json();
  async function post(path,data={}) {
    const response=await fetch(base+path,{redirect:'error',method:'POST',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)});
    if (!response.ok) throw Error(await response.text());
    return response.json();
  }
  const state=await post('collections/state');
  const server=state.targets.find(t=>t.profiles.includes(environment));
  if (!server) throw Error('Environment unavailable. Check the saved binding and connection.');
  const tests=await post('collections/list',{collection:name});
  if (!tests.length) throw Error('Collection not found.');
  const results=[];
  for (const test of tests) {
    try {
      const {status,duration,metrics,changes}=await runCase(test,server,post,async()=>false);
      results.push({title:test.title,tool:test.tool,status,duration,metrics,differences:changes?.length});
    } catch {results.push({title:test.title,tool:test.tool,status:'Error'});}
  }
  console.log(JSON.stringify({collection:name,environment,results},null,2));
  if (results.some(t=>t.status!=='Passed')) process.exitCode=1;
}
main().catch(error=>{console.error(error.message);process.exitCode=2;});
