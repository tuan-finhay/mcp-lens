import {AjvJsonSchemaValidator} from '@modelcontextprotocol/sdk/validation/ajv-provider.js';
import {mirrorsStructured} from './model-result.js';
import {modelDefinition} from './definition.js';
import {annotationDefaults} from '../public/tool-policy.js';

const bytes=v=>Buffer.byteLength(JSON.stringify(v) ?? '');
const tokens=v=>Math.ceil(bytes(v)/4);
const words=s=>new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));

export function catalog(pool) {
  const active=pool.catalog().tools;
  const selected=new Map(active.map((t,i)=>[JSON.stringify([t.serverId,t.rawName]),i]));
  const entries=[], definitions=[];
  for (const [serverId,client] of pool.clients) {
    const c=client.context;
    if (c?.state!=='connected') continue;
    const serverLabel=client.displayName || c.name;
    for (const tool of c.tools) {
      const index=selected.get(JSON.stringify([serverId,tool.name]));
      const def=modelDefinition('mcp_'+(definitions.length+1),{...tool,serverId,serverLabel});
      definitions.push(def);
      entries.push({serverId,serverLabel,session:c.session,name:tool.name,description:tool.description,
        enabled:index!==undefined,tokens:tokens(index===undefined ? def : modelDefinition('mcp_'+(index+1),active[index]))});
    }
  }
  const sent=active.map((t,i)=>modelDefinition('mcp_'+(i+1),t));
  return {entries,all:entries.length ? tokens(definitions) : 0,selected:active.length ? tokens(sent) : 0,
    overLimit:active.length>128 || bytes(sent)>1048576};
}

export function review(tool,version,others) {
  const suggestions=[],warnings=[];
  if (tool.name.length<4 || /^(run|execute|process|tool|query|search)$/i.test(tool.name))
    suggestions.push('Use a name identifying both the action and the resource.');
  if ((tool.description?.trim().length || 0)<24) suggestions.push('Explain when to use this tool and what it returns.');
  const schema=tool.inputSchema || {};
  function check(node,path) {
    if (!node || typeof node!=='object') return;
    const fields=Object.keys(node.properties || {});
    if (fields.length && node.required===undefined) suggestions.push(path+': verify whether all fields are optional.');
    for (const name of fields) {
      const child=node.properties[name], key=path+'.'+name;
      if (!child || typeof child!=='object') continue;
      const missing=[];
      if (!child.description?.trim?.()) missing.push('description');
      if (child.example===undefined && !child.examples?.length && !child.enum) missing.push('example');
      if (/^(mode|action|type|sort|order|format|status)$/i.test(name) && !child.enum && !child.oneOf && !child.anyOf)
        missing.push('enum if choices are fixed');
      if (missing.length) suggestions.push(key+' · consider adding '+missing.join(', '));
      check(child,key);
    }
    if (node.items) check(node.items,path+'[]');
  }
  check(schema,'arguments');
  const hints=tool.annotations || {};
  if (version && version<'2025-03-26' && tool.annotations) warnings.push('The negotiated protocol predates tool annotations. Treat them as extensions.');
  if (version && version<'2025-06-18' && tool.outputSchema) warnings.push('Structured output is an extension for this protocol version.');
  for (const key of Object.keys(annotationDefaults)) if (key in hints && typeof hints[key]!=='boolean') warnings.push(key+' must be boolean.');
  if (hints.readOnlyHint===true && hints.destructiveHint===true) warnings.push('Read-only and destructive hints conflict.');
  const names=words(tool.name), desc=words(tool.description || '');
  function similar(a,b) {
    if (!a.size || !b.size) return false;
    let count=0;
    for (const w of a) if (b.has(w)) count++;
    return count/(a.size+b.size-count)>=0.8;
  }
  const overlap=others.filter(t=>similar(names,words(t.name)) ||
    (desc.size>=4 && similar(desc,words(t.description || ''))));
  return {warnings,suggestions,overlap:overlap.map(t=>t.serverLabel+' · '+t.name)};
}

function parseText(text) {
  if (typeof text==='string' && /^\s*[{[]/.test(text)) {
    try { return JSON.parse(text); } catch {}
  }
  return text;
}
export function analyze(tool,entry) {
  const args=entry.request?.params?.arguments ?? {};
  const result=entry.response?.result ?? entry.response?.error ?? entry.transportError;
  const structured=result?.structuredContent;
  const findings=[];
  let validation='No output schema declared';
  if (entry.status==='error') validation='Skipped for error response';
  else if (tool.outputSchema) {
    if (structured===undefined) validation='Missing structuredContent';
    else try {
      const checked=new AjvJsonSchemaValidator().getValidator(tool.outputSchema)(structured);
      validation=checked.valid ? 'Valid structuredContent' : 'Invalid · '+checked.errorMessage;
    } catch (e) {validation='Unable to validate · '+e.message;}
  }
  const texts=Array.isArray(result?.content) ? result.content.filter(c=>c?.type==='text').map(c=>parseText(c.text)) : [];
  if (Array.isArray(result?.content) && result.content.some(block=>mirrorsStructured(block,structured)))
    findings.push('content mirrors structuredContent. Playground removes duplicate text for the model and preserves the raw result.');
  const payload=structured ?? (texts.length===1 ? texts[0] : result);
  const stats=new Map(), seen=new Map();
  let repeats=0, metadata=0, visited=0;
  function walk(value,path,depth) {
    if (++visited>50000 || depth>30) return;
    const stat=stats.get(path) || {count:0,nulls:0,bytes:0};
    stats.set(path,stat);stat.count++;
    if (value===null) stat.nulls++;
    if (!value || typeof value!=='object') {
      stat.bytes+=bytes(value);
      return;
    }
    if (!Array.isArray(value) && Object.keys(value).length) {
      const key=JSON.stringify(value);
      if (key.length<=4096) {
        if (seen.has(key)) {
          repeats++;
          if (/meta(data)?\b/i.test(path)) metadata++;
        }
        seen.set(key,true);
      }
    }
    for (const [k,v] of Object.entries(value)) {
      if (visited>50000) break;
      walk(v,Array.isArray(value)?path+'[]':path+'.'+k,depth+1);
    }
  }
  walk(payload,'$',0);
  const nulls=[...stats].filter(([,v])=>v.nulls===v.count).map(([k])=>k);
  if (nulls.length) findings.push(nulls.length+' paths only contain null where present in this sample: '+nulls.slice(0,8).join(', '));
  if (repeats) findings.push(repeats+' repeated objects, including '+metadata+' metadata objects.');
  if (visited>50000) findings.push('Structural scan limited to 50,000 nodes.');
  if (tokens(result)>4000) {
    findings.push('Large response. Consider reducing the fields forwarded to the model.');
    if (!Object.keys(tool.inputSchema?.properties || {}).some(k=>/limit|page|cursor|offset/i.test(k))) findings.push('No obvious pagination parameters.');
  }
  function breakdown(value) {
    const fields=value && typeof value==='object' && !Array.isArray(value) ? Object.entries(value) : [['$',value]];
    return fields.map(([key,v])=>({key,tokens:tokens(v),bytes:bytes(v)})).sort((a,b)=>b.bytes-a.bytes).slice(0,50);
  }
  const paths=[...stats].filter(([,stat])=>stat.bytes>0)
    .map(([key,stat])=>({key,bytes:stat.bytes,tokens:Math.ceil(stat.bytes/4)}))
    .sort((a,b)=>b.bytes-a.bytes).slice(0,50);
  return {paths,validation,findings,bytes:bytes(result),arguments:tokens(args),response:tokens(result),
    fields:breakdown(payload),envelope:breakdown(result),inputs:breakdown(args)};
}

export function inspectTool(pool,archive,{serverId,session,name,rid}) {
  const c=pool.clients.get(serverId)?.context;
  if (!c || c.state!=='connected' || c.session!==session) throw Error('Server changed. Refresh the catalog.');
  const tool=c.tools.find(t=>t.name===name);
  if (!tool) throw Error('Tool no longer available.');
  const others=[];
  for (const [id,client] of pool.clients) if (client.context?.state==='connected') {
    for (const t of client.context.tools) if (id!==serverId || t.name!==name)
      others.push({name:t.name,description:t.description,serverLabel:client.displayName || client.context.name});
  }
  const samples=archive.db.prepare(`SELECT sid,rid,at,duration,failure FROM tool_metrics
    WHERE server=? AND tool=? ORDER BY at DESC LIMIT 30`).all(c.name,name);
  const sample=rid ? samples.find(s=>s.rid===rid) : samples[0];
  return {tool,version:c.protocolVersion,server:c.name,samples,review:review(tool,c.protocolVersion,others),
    sample,analysis:sample ? analyze(tool,archive.metrics.inspect(sample)) : null};
}
