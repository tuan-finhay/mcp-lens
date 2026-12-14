import Ajv from 'ajv';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {annotationDefaults} from '../public/tool-policy.js';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';

const versions=new Set(['2024-11-05','2025-03-26','2025-06-18','2025-11-25']);
const object=v=>v!==null && typeof v==='object' && !Array.isArray(v);
const validId=v=>typeof v==='string' || Number.isInteger(v);
const lifecycle='basic/lifecycle',tools='server/tools',pagination='server/utilities/pagination';
const progress='basic/utilities/progress',cancel='basic/utilities/cancellation';

export function validateTraffic(entries) {
  const groups=new Map(),findings=[],sessions=[];
  const counts={Error:0,Warning:0,Suggestion:0,Transport:0,'JSON-RPC':0,Tool:0};
  const validators=new Map();
  function compile(schema) {
    const dialect=schema.$schema || 'https://json-schema.org/draft/2020-12/schema';
    if (!validators.has(dialect)) {
      const Type=/draft-07/.test(dialect)?Ajv:Ajv2020;
      const ajv=new Type({strict:false,addUsedSchema:false,logger:false,ownProperties:true});
      addFormats(ajv);
      validators.set(dialect,ajv);
    }
    return validators.get(dialect).compile(schema);
  }
  for (const [index,e] of entries.entries()) {
    const key=JSON.stringify([e.server,e.session]);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push({e,index});
  }
  for (const group of groups.values()) {
    const init=group.find(({e})=>e.request?.method==='initialize');
    const info=init?.e.response?.result;
    const version=info?.protocolVersion;
    const known=versions.has(version);
    const summary={server:group[0].e.server,version:known?version:null,requested:init?.e.request?.params?.protocolVersion,
      capabilities:Object.keys(info?.capabilities || {}),count:group.length,tools:0,initialized:false};
    sessions.push(summary);
    const seen=new Map(),pending=new Map(),schemas=new Map(),cursors=new Map();
    for (const {e,index} of group) {
      const req=e.request,res=e.response,method=req?.method || e.method;
      const side=e.direction || 'client',params=req?.params,result=res?.result;
      const id=JSON.stringify([side,req?.id]);
      const at=e.timestamp;
      const add=(level,message,path='basic')=>{
        counts[level]++;
        if (findings.length<500) findings.push({index,method,level,message,
          url:known ? 'https://modelcontextprotocol.io/specification/'+version+'/'+path : null});
      };
      const error=(msg,path)=>add('Error',msg,path);
      const suggest=(msg,path)=>add('Suggestion',msg,path);
      if (index===group[0].index && !known) suggest('Negotiated version missing or unknown. Only common checks are reliable.',lifecycle);
      if (e.transportError) add('Transport',String(e.transportError).slice(0,300));
      if (res) {
        if (res.jsonrpc!=='2.0') error('Response must declare jsonrpc 2.0.');
        if (!req) suggest('Unmatched response. Capture the full session to check correlation.');
        else if (req.id===undefined || req.id!==res.id) error('Response ID does not match a request ID of the same type.');
        if (Object.hasOwn(res,'result')===Object.hasOwn(res,'error')) error('A response needs exactly one of result or error.');
        if (Object.hasOwn(res,'error')) {
          if (!Number.isInteger(res.error?.code) || typeof res.error?.message!=='string') error('Malformed JSON-RPC error code or message.');
          else add('JSON-RPC',String(res.error.code)+' · '+res.error.message.slice(0,250));
        }
        if (result?.isError===true && method==='tools/call') add('Tool','Tool reported an execution error.',tools);
      }
      if (!req) continue;
      if (req.jsonrpc!=='2.0' || typeof req.method!=='string') error('Expected jsonrpc 2.0 and a string method.');
      if (typeof req.method!=='string') continue;
      if (req.method.startsWith('notifications/') && req.id!==undefined) error('Notifications cannot have an ID.');
      if (req.id!==undefined) {
        if (!validId(req.id)) error('Request ID must be an integer or a string.');
        if (seen.has(id)) error('Request ID reused by the same sender in this session.');
        seen.set(id,e);
      } else if (['initialize','ping','tools/list','tools/call','resources/list','prompts/list'].includes(method)) error('Request is missing its ID.');
      if (method==='initialize') {
        if (side!=='client' || !object(params?.clientInfo) || !object(params?.capabilities) || typeof params?.protocolVersion!=='string')
          error('Malformed client initialization.',lifecycle);
        if (res && !res.error && (!object(result) || !object(result.serverInfo) || !object(result.capabilities) || typeof result.protocolVersion!=='string'))
          error('Malformed initialization response.',lifecycle);
        if (index!==group[0].index) error('Initialization must be the first interaction.',lifecycle);
      }
      if (method==='notifications/initialized') {
        summary.initialized=true;
        if (side!=='client') error('Only the client sends initialized.',lifecycle);
      }
      if (init && info && !summary.initialized && side==='client' && ['tools/list','tools/call','resources/list','prompts/list'].includes(method))
        error('Client entered normal operation without an observed initialized notification.',lifecycle);
      if (init && side==='client' && req.id!==undefined && !['initialize','ping'].includes(method) &&
          at<init.e.timestamp+init.e.duration) add('Warning','Client issued a request before initialization finished.',lifecycle);
      const capability=method.split('/')[0];
      if (result && ['tools','resources','prompts'].includes(capability) && info && !object(info.capabilities?.[capability]))
        error('Server supports '+capability+' without declaring its capability.','server/'+capability);
      if (method==='notifications/initialized' && init && at<init.e.timestamp+init.e.duration)
        error('Initialized notification was sent before the initialization response.',lifecycle);
      if (['tools/list','resources/list','resources/templates/list','prompts/list'].includes(method)) {
        if (params?.cursor!==undefined && typeof params.cursor!=='string') error('Cursor must be a string.',pagination);
        if (result?.nextCursor!==undefined) {
          if (typeof result.nextCursor!=='string') error('nextCursor must be a string.',pagination);
          if (params?.cursor===result.nextCursor) suggest('The cursor did not advance. Check for a pagination loop.',pagination);
          if (params?.cursor!==undefined && cursors.has(method) && params.cursor!==cursors.get(method))
            suggest('Page does not follow the previous nextCursor. Check concurrent or restarted pagination.',pagination);
          cursors.set(method,result.nextCursor);
        }
        if (params?.cursor!==undefined && !cursors.has(method)) suggest('No prior page with a cursor captured.',pagination);
      }
      const token=params?._meta?.progressToken;
      if (token!==undefined) {
        if (!validId(token)) error('Progress token must be a string or integer.',progress);
        const prev=pending.get(token);
        if (prev && prev.end>at) error('Progress token reused while a request is active.',progress);
        pending.set(token,{side,end:!e.response || params?.task ? Infinity : at+e.duration});
      }
      if (method==='notifications/progress') {
        const active=pending.get(params?.progressToken);
        if (!validId(params?.progressToken) || !Number.isFinite(params?.progress)) error('Invalid progress token or value.',progress);
        if (!active) suggest('Progress token has no request in this capture.',progress);
        else {
          if (active.side===side || active.end<at) error('Progress is not for an active request from the other peer.',progress);
          if (params.progress<=active.last) error('Progress must increase.',progress);
          active.last=params.progress;
        }
      }
      if (method==='notifications/cancelled') {
        const target=seen.get(JSON.stringify([side,params?.requestId]));
        if (!validId(params?.requestId)) error('Cancellation requires a request ID.',cancel);
        else if (!target) suggest('Cancellation target not captured for this sender.',cancel);
        else if (target.method==='initialize') error('The initialization request cannot be cancelled.',cancel);
        else if (target.request?.params?.task && version==='2025-11-25') error('Task requests use tasks/cancel.',cancel);
      }
      if (method==='tools/list' && result) {
        if (!Array.isArray(result.tools)) {error('Expected an array of tools.',tools);continue;}
        if (params?.cursor===undefined) schemas.clear();
        for (const t of result.tools) {
          if (typeof t?.name!=='string') {error('Tool has no string name.',tools);continue;}
          if (version==='2025-11-25' && (schemas.has(t.name) || !/^[\w.-]{1,128}$/.test(t.name)))
            add('Warning',t.name+' · check tool name syntax or uniqueness.',tools);
          const schema={};
          for (const field of ['inputSchema','outputSchema']) {
            if (field==='outputSchema' && (!Object.hasOwn(t,field) || !known || version<'2025-06-18')) continue;
            if (t[field]?.type!=='object') error(t.name+' · '+field+' must declare type object.',tools);
            else try {schema[field]=compile(t[field]);}
            catch(err) {
              if (err.message.startsWith('schema is invalid')) error(t.name+' · '+err.message.slice(0,200),tools);
              else suggest(t.name+' · cannot compile '+field+' locally. Check dialect and references.',tools);
            }
          }
          schemas.set(t.name,schema);
          if (known && version>='2025-03-26') {
            if (t.annotations!==undefined && !object(t.annotations)) error(t.name+' · annotations must be an object.',tools);
            for (const key of Object.keys(annotationDefaults)) if (t.annotations?.[key]!==undefined && typeof t.annotations[key]!=='boolean')
              error(t.name+' · '+key+' must be boolean.',tools);
            if (t.annotations?.readOnlyHint===true && t.annotations?.destructiveHint===true) suggest(t.name+' · conflicting read-only and destructive hints.',tools);
          }
        }
        summary.tools=schemas.size;
      }
      if (method==='tools/call') {
        if (result && !result.task && !Array.isArray(result.content)) error('Tool result must have a content array.',tools);
        const schema=schemas.get(params?.name);
        if (typeof params?.name!=='string' || (params.arguments!==undefined && !object(params.arguments))) error('Invalid tools/call parameters.',tools);
        if (!schema) {suggest('No captured declaration for '+String(params?.name)+'. Capture tools/list before calling.',tools);continue;}
        if (schema.inputSchema && !schema.inputSchema(params?.arguments ?? {})) error('Arguments do not match inputSchema.',tools);
        if (!result || result.isError || result.task) continue;
        if (schema.outputSchema && !schema.outputSchema(result.structuredContent)) error('Structured result missing or inconsistent with outputSchema.',tools);
        if (known && version>='2025-06-18' && result.structuredContent && !result.content?.some?.(c=>c?.type==='text'))
          add('Warning','Include serialized structured content in text for compatibility.',tools);
      }
    }
  }
  return {sessions,counts,findings,defaults:annotationDefaults};
}

if (!isMainThread && workerData?.lensProtocol) parentPort.postMessage(validateTraffic(workerData.entries));

let busy=false;
export async function checkTraffic(entries) {
  if (busy) throw Error('Another session is being validated.');
  busy=true;
  try {
    return await new Promise((resolve,reject)=>{
      const worker=new Worker(new URL(import.meta.url),{workerData:{lensProtocol:true,entries},
        execArgv:[],resourceLimits:{maxOldGenerationSizeMb:128}});
      const timer=setTimeout(()=>{reject(Error('Validation exceeded 8 seconds.'));worker.terminate();},8000);
      worker.once('message',resolve);
      worker.once('error',reject);
      worker.once('exit',()=>{clearTimeout(timer);reject(Error('Validation stopped before completion.'));});
    });
  } finally {busy=false;}
}
