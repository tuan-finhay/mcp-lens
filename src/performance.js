import {createHash} from 'node:crypto';

function fingerprint(args) {
  const canonical=JSON.stringify(args,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
  return createHash('sha256').update(canonical).digest('hex');
}
function emptyResult(result) {
  const blank=v=>v==null || (typeof v==='string' && !v.trim()) ||
    (typeof v==='object' && !Object.keys(v).length);
  if (blank(result)) return true;
  if (!('content' in Object(result)) && !('structuredContent' in Object(result))) return false;
  return blank(result.structuredContent) && (blank(result.content) ||
    (Array.isArray(result.content) && result.content.every(c=>c?.type==='text' && blank(c.text))));
}
const bytes=value=>Buffer.byteLength(JSON.stringify(value) ?? '');

// Compute measurements once per completed traffic record, never for chat wire copies.
export class ToolMetrics {
  constructor(db) {
    this.db=db;
    db.exec(`CREATE TABLE IF NOT EXISTS tool_metrics(
      sid TEXT, rid TEXT, server TEXT, tool TEXT, at INTEGER, duration REAL, failure TEXT,
      req INTEGER, res INTEGER, tokens INTEGER, empty INTEGER, trace TEXT, signature TEXT,
      PRIMARY KEY(sid,rid), FOREIGN KEY(sid,rid) REFERENCES records(sid,rid) ON DELETE CASCADE);
      CREATE INDEX IF NOT EXISTS metric_tool ON tool_metrics(server,tool,at);
      CREATE INDEX IF NOT EXISTS metric_time ON tool_metrics(at);`);
    this.cacheKey=db.prepare('SELECT total_changes() AS revision');
    this.insert=db.prepare('INSERT OR REPLACE INTO tool_metrics VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
    if (!db.prepare('PRAGMA user_version').get().user_version) {
      const prior=db.prepare(`SELECT sid,data FROM records JOIN sessions ON sid=id
        WHERE kind='traffic' AND imported=0 AND json_extract(data,'$.method')='tools/call'`);
      for (const row of prior.iterate()) this.record(row.sid,JSON.parse(row.data));
      db.exec('PRAGMA user_version=1');
    }
  }
  record(sid,item) {
    if (item.method!=='tools/call' || !['error','success'].includes(item.status) ||
        typeof item.tool!=='string' || !Number.isFinite(item.duration)) return;
    const failure=item.status==='success' ? null : item.transportError ? 'Transport' :
      item.response?.error ? 'JSON-RPC' : 'Tool';
    const args=item.request?.params?.arguments ?? {};
    const result=item.response?.result;
    this.insert.run(sid,item.id,String(item.server || 'unknown'),item.tool,item.timestamp,item.duration,failure,
      bytes(item.request),bytes(item.response),Math.ceil((bytes(args)+bytes(result ?? item.response?.error))/4),
      Number(!failure && emptyResult(result)),item.traceId || null,fingerprint(args));
  }
  report(hours=24) {
    if (![0,1,24,168,720].includes(hours)) throw Error('Invalid time range');
    const now=Date.now();
    const revision=this.cacheKey.get().revision;
    if (this.last?.revision===revision && this.last.hours===hours && now>=this.last.at && now<=this.last.expires) return this.last.report;
    let expires=Infinity;
    const groups=new Map();
    const rows=this.db.prepare(`SELECT m.*, r.sid AS chat FROM tool_metrics m
      LEFT JOIN records r ON r.rid=m.trace WHERE m.at>=? ORDER BY m.at,m.rowid`);
    for (const row of rows.iterate(hours ? now-hours*3600000 : 0)) {
      const {server,tool,failure,at,sid,rid,trace,chat,signature}=row;
      if (hours && expires===Infinity) expires=at+hours*3600000;
      const key=JSON.stringify([server,tool]);
      if (!groups.has(key)) groups.set(key,{server,tool,samples:[],seen:new Set(),chats:new Set(),
        errors:0,agentCalls:0,duplicates:0,req:0,res:0,tokens:0,empty:0});
      const group=groups.get(key);
      const ref={sid,rid,at,failure};
      const hash=(trace || sid)+':'+signature;
      if (group.seen.has(hash)) { group.duplicates++; group.repeat=ref; }
      group.seen.add(hash);
      if (chat) {group.chats.add(chat);group.agentCalls++;}
      for (const field of ['req','res','tokens','empty']) {
        group[field]+=row[field];
        if (row[field] && (!group[field+'Ref'] || row[field]>group[field+'Ref'].value))
          group[field+'Ref']={...ref,value:row[field]};
      }
      group.samples.push({...ref,duration:row.duration});
      if (failure) { group.errors++; group.latest=ref; }
    }
    const report=Array.from(groups.values(),({samples,seen,chats,...group})=>{
      samples.sort((a,b)=>a.duration-b.duration);
      const calls=samples.length;
      const rank=p=>samples[Math.ceil(calls*p/100)-1];
      return {...group,calls,conversations:chats.size,p50:rank(50),p95:rank(95),p99:rank(99),max:rank(100)};
    });
    this.last={revision,hours,at:now,expires,report};
    return report;
  }
  samples({hours=24,server,tool,scope='all',page=0}) {
    if (![0,1,24,168,720].includes(hours) || !Number.isSafeInteger(page) || page<0 || page>1e7 ||
        !['all','success','agent'].includes(scope)) throw Error('Invalid sample filter');
    const filter=scope==='success' ? 'AND m.failure IS NULL' : scope==='agent' ? 'AND r.sid IS NOT NULL' : '';
    const rows=this.db.prepare(`SELECT m.sid,m.rid,m.at,m.duration,m.failure,m.req,m.res,m.tokens,r.sid AS chat
      FROM tool_metrics m LEFT JOIN records r ON r.rid=m.trace
      WHERE m.server=? AND m.tool=? AND m.at>=? ${filter}
      ORDER BY m.at DESC,m.rowid DESC LIMIT 51 OFFSET ?`)
      .all(server,tool,hours ? Date.now()-hours*3600000 : 0,page*50);
    return {rows:rows.slice(0,50),more:rows.length>50};
  }
  inspect({sid,rid}) {
    const row=this.db.prepare('SELECT data FROM records JOIN tool_metrics USING(sid,rid) WHERE sid=? AND rid=?').get(sid,rid);
    if (!row) throw Error('Capture expired. Refresh the report.');
    return JSON.parse(row.data);
  }
}
