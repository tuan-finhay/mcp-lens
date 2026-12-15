import {serializeTrace,parseTrace} from './trace.js';
import {recordedModelContent} from '../public/diff.js';
import {shareJSON} from '../public/share.js';
import {ToolMetrics} from './performance.js';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';

const day = 86400000;
const format = 'mcp-lens/session-v1';
const limit = 24 * 1024 * 1024;

export class History {
  constructor(file) {
    if (file !== ':memory:') mkdirSync(dirname(file), {recursive:true, mode:0o700});
    const db = this.db = new DatabaseSync(file);
    if (file !== ':memory:') chmodSync(file,0o600);
    db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=NORMAL;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS settings(days INTEGER);
      INSERT INTO settings SELECT 30 WHERE NOT EXISTS(SELECT 1 FROM settings);
      CREATE TABLE IF NOT EXISTS sessions(
        id TEXT PRIMARY KEY, title TEXT, kind TEXT, updated INTEGER, imported INTEGER);
      CREATE INDEX IF NOT EXISTS recent ON sessions(updated);
      CREATE TABLE IF NOT EXISTS records(
        sid TEXT REFERENCES sessions ON DELETE CASCADE, rid TEXT, data TEXT, bytes INTEGER,
        PRIMARY KEY(sid,rid));
      CREATE TABLE IF NOT EXISTS model_usage(
        sid TEXT,rid TEXT,at INTEGER,model TEXT,input INTEGER,output INTEGER,cost REAL,reported INTEGER,
        PRIMARY KEY(sid,rid),FOREIGN KEY(sid,rid) REFERENCES records(sid,rid) ON DELETE CASCADE);
      CREATE INDEX IF NOT EXISTS usage_time ON model_usage(at);
      CREATE TABLE IF NOT EXISTS activity(
        sid TEXT, rid TEXT, server TEXT, tool TEXT, at INTEGER,
        FOREIGN KEY(sid,rid) REFERENCES records(sid,rid) ON DELETE CASCADE);
      CREATE INDEX IF NOT EXISTS activity_record ON activity(sid,rid);
      CREATE INDEX IF NOT EXISTS activity_server ON activity(server,tool);
      CREATE INDEX IF NOT EXISTS activity_tool ON activity(tool);
      CREATE INDEX IF NOT EXISTS by_record ON records(rid);
      CREATE TABLE IF NOT EXISTS history_limits(id INTEGER PRIMARY KEY, mib INTEGER DEFAULT 0);
      INSERT OR IGNORE INTO history_limits(id) VALUES(1);
      CREATE TABLE IF NOT EXISTS session_notes(
        sid TEXT PRIMARY KEY REFERENCES sessions ON DELETE CASCADE, pinned INTEGER DEFAULT 0, note TEXT DEFAULT '');
      CREATE TABLE IF NOT EXISTS bookmarks(sid TEXT,rid TEXT,PRIMARY KEY(sid,rid),
        FOREIGN KEY(sid,rid) REFERENCES records(sid,rid) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS history_sizes(sid TEXT PRIMARY KEY REFERENCES sessions ON DELETE CASCADE, size INTEGER);
      CREATE TRIGGER IF NOT EXISTS history_new AFTER INSERT ON records BEGIN
        INSERT INTO history_sizes VALUES(new.sid,new.bytes) ON CONFLICT(sid) DO UPDATE SET size=size+new.bytes;
      END;
      CREATE TRIGGER IF NOT EXISTS history_update AFTER UPDATE OF bytes ON records BEGIN
        UPDATE history_sizes SET size=size+new.bytes-old.bytes WHERE sid=new.sid;
      END;
    `);
    db.function('fold_text', {deterministic:true}, value => value.toLowerCase());
    this.days = db.prepare('SELECT days FROM settings').get().days;
    this.mib=db.prepare('SELECT mib FROM history_limits WHERE id=1').get().mib;
    this.pending=new Map();
    this.groups = new Map();
    this.session = db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated');
    this.record = db.prepare('INSERT INTO records VALUES(?,?,?,?) ON CONFLICT(sid,rid) DO UPDATE SET data=excluded.data,bytes=excluded.bytes');
    this.findPrior=db.prepare('SELECT sid,bytes FROM records WHERE rid=?');
    this.clearActivity=db.prepare('DELETE FROM activity WHERE sid=? AND rid=?');
    this.addActivity = db.prepare('INSERT INTO activity VALUES(?,?,?,?,?)');
    this.transaction(() => {
      this.metrics=new ToolMetrics(db);
      this.usageInsert=db.prepare('INSERT OR REPLACE INTO model_usage VALUES(?,?,?,?,?,?,?,?)');
      if (db.prepare('PRAGMA user_version').get().user_version>=2) return;
      db.exec('INSERT OR IGNORE INTO history_sizes SELECT sid,sum(bytes) FROM records GROUP BY sid');
      const unindexed=db.prepare(`SELECT sid,rid,data FROM records r JOIN sessions s ON r.sid=s.id
        WHERE s.kind='chat' AND s.imported=0 AND NOT EXISTS(SELECT 1 FROM model_usage u WHERE u.sid=r.sid AND u.rid=r.rid)`);
      for (const r of unindexed.iterate()) this.indexUsage(r.sid,r.rid,JSON.parse(r.data));
      const missing = db.prepare(`SELECT r.*,s.updated FROM records r JOIN sessions s ON s.id=r.sid
        WHERE NOT EXISTS (SELECT 1 FROM activity a WHERE a.sid=r.sid AND a.rid=r.rid) LIMIT 50`);
      for (let rows; (rows=missing.all()).length;) {
        for (const row of rows) this.indexItem(row.sid,row.rid,JSON.parse(row.data),row.updated);
      }
      db.exec('PRAGMA user_version=2');
    });
    this.prune();
    this.timer = setInterval(() => this.guard(() => this.prune()), 3600000);
    this.timer.unref();
  }
  guard(work) {
    try { work(); } catch { this.error = 'History write failed. Check available disk space and file permissions.'; }
  }
  transaction(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try { work(); this.db.exec('COMMIT'); }
    catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  storage() {
    return this.db.prepare(`SELECT coalesce(sum(size),0) AS used,
      coalesce(sum(CASE WHEN pinned THEN size ELSE 0 END),0) AS protected
      FROM history_sizes LEFT JOIN session_notes USING(sid)`).get();
  }
  prune(keep) {
    const cutoff=this.days ? Date.now()-this.days*day : -1;
    const max=this.mib*1024*1024;
    let used=max ? this.storage().used : 0;
    if (!this.days && used<=max) return;
    const active=new Set(this.pending.values());
    const remove=this.db.prepare('DELETE FROM sessions WHERE id=?');
    const candidates=this.db.prepare(`SELECT sid,size,updated FROM history_sizes
      JOIN sessions ON id=sid LEFT JOIN session_notes USING(sid)
      WHERE coalesce(pinned,0)=0 AND (updated<? OR ?) ORDER BY updated ASC,sessions.rowid ASC`).all(cutoff,Number(used>max));
    for (const {sid,size,updated} of candidates) {
      if (updated>=cutoff && used<=max) break;
      if (sid===keep || active.has(sid)) continue;
      remove.run(sid);
      used-=size;
    }
  }
  retention(days,mib=this.mib) {
    if (!Number.isInteger(days) || days < 0 || days > 3650) throw Error('Choose 0–3650 days.');
    if (!Number.isInteger(mib) || mib<0 || mib>1048576) throw Error('Choose 0–1048576 MiB.');
    this.transaction(()=>{
      this.db.prepare('UPDATE settings SET days=?').run(days);
      this.db.prepare('UPDATE history_limits SET mib=? WHERE id=1').run(mib);
    });
    this.days=days;this.mib=mib;
    this.prune();
    return {days,mib};
  }
  annotate({id,title,pinned,note}) {
    if (typeof title!=='string' || !title.trim() || title.length>140 || typeof pinned!=='boolean' ||
        typeof note!=='string' || note.length>4000) throw Error('Enter a title and up to 4000 characters of notes.');
    this.transaction(()=>{
      if (!this.db.prepare('UPDATE sessions SET title=? WHERE id=?').run(title.trim(),id).changes)
        throw Error('Session not found or expired.');
      this.db.prepare('INSERT OR REPLACE INTO session_notes VALUES(?,?,?)').run(id,Number(pinned),note);
    });
    return {ok:true};
  }
  bookmark({id,index,enabled}) {
    if (!Number.isSafeInteger(index) || index<0 || typeof enabled!=='boolean') throw Error('Invalid bookmark.');
    const record=this.db.prepare('SELECT rid FROM records WHERE sid=? ORDER BY rowid LIMIT 1 OFFSET ?').get(id,index);
    if (!record) throw Error('Record not found or expired.');
    this.db.prepare(enabled ? 'INSERT OR IGNORE INTO bookmarks VALUES(?,?)' :
      'DELETE FROM bookmarks WHERE sid=? AND rid=?').run(id,record.rid);
    return {enabled};
  }
  indexItem(sid,rid,item,fallback=Date.now()) {
    const text = value => typeof value === 'string' ? value : '';
    const time = value => Number.isFinite(value) ? value : fallback;
    const add = (source,at) => this.addActivity.run(sid,rid,text(source.server),
      source.method === 'tools/call' ? text(source.tool || source.request?.params?.name) : '',time(at));
    if (!Array.isArray(item.steps)) return add(item,item.timestamp);
    add({},item.startedAt);
    for (const step of item.steps) {
      if (Array.isArray(step.wire)) for (const call of step.wire) {
        if (call) add(call,call.timestamp ?? step.startedAt ?? item.startedAt);
      }
    }
  }
  // A wrapper flush is synchronous. Persist each changed capture once, including
  // responses paired with a request from the same flush.
  batch(work) {
    const dirty=new Map();
    this.batchEntries=dirty;
    try {work();}
    finally {
      this.batchEntries=null;
      if (dirty.size) this.guard(()=>this.transaction(()=>{
        for (const args of dirty.values()) this.write(...args);
      }));
    }
  }
  save(kind,key,title,item) {
    if (this.batchEntries) {
      this.batchEntries.set(item.id,[kind,key,title,item]);
      return;
    }
    this.guard(()=>this.transaction(()=>this.write(kind,key,title,item)));
  }
  write(kind,key,title,item) {
    const data = kind==='chat'?serializeTrace(item):JSON.stringify(item);
    const bytes = Buffer.byteLength(data);
    const groupKey = JSON.stringify([kind,key]);
    let group = this.groups.get(groupKey);
    if (!group || group.size + bytes > limit) {
      group = {id:randomUUID(),size:0};
      if (this.groups.size >= 4096) this.groups.delete(this.groups.keys().next().value);
      this.groups.set(groupKey,group);
    }
    const prior=this.findPrior.get(item.id);
    const id = prior?.sid || group.id;
    this.session.run(id,String(title).slice(0,140),kind,Date.now(),0);
    this.record.run(id,item.id,data,bytes);
    if (prior) this.clearActivity.run(id,item.id);
    this.indexItem(id,item.id,item);
    if (kind==='traffic') this.metrics.record(id,item);
    else this.indexUsage(id,item.id,item);
    if (['pending','running','approval_required'].includes(item.status)) {
      if (this.pending.size>=4096) this.pending.delete(this.pending.keys().next().value);
      this.pending.set(item.id,id);
    } else this.pending.delete(item.id);
    if (this.mib && !this.pruneTimer) {
      this.pruneTimer=setTimeout(()=>{this.pruneTimer=null;this.guard(()=>this.prune());},1500);
      this.pruneTimer.unref();
    }
    if (id === group.id) group.size += bytes - (prior?.bytes || 0);
  }
  indexUsage(sid,rid,item) {
    const u=item.usage;
    this.usageInsert.run(sid,rid,item.startedAt ?? 0,item.model ?? 'Unknown',
      u?.prompt_tokens || 0,u?.completion_tokens || 0,item.costUSD ?? null,Number(!!u?.reportedRounds));
  }
  usage(hours=0) {
    if (![0,24,168,720].includes(hours)) throw Error('Invalid time range.');
    return this.db.prepare(`SELECT model,count(*) AS turns,sum(input) AS input,sum(output) AS output,
      sum(cost) AS cost,count(cost) AS priced,sum(reported) AS reported,count(DISTINCT sid) AS sessions
      FROM model_usage WHERE at>=? GROUP BY model ORDER BY sum(input+output) DESC`).all(hours ? Date.now()-hours*3600000 : 0);
  }
  list(page, {server,tool,from,to,q,scope,trafficOnly,callsOnly}={}) {
    const filters=[], args=[], where=[];
    for (const [field,value] of [['server =',server],['tool =',tool],['at >=',from],['at <',to]]) {
      if (value != null && value !== '') { filters.push(field+' ?'); args.push(value); }
    }
    const marked=scope==='bookmarks' ? ' JOIN bookmarks USING(sid,rid)' : '';
    if (filters.length) where.push(`EXISTS (SELECT 1 FROM activity${marked} WHERE sid=s.id AND ${filters.join(' AND ')})`);
    if (callsOnly) where.push("EXISTS (SELECT 1 FROM activity WHERE sid=s.id AND tool<>'')");
    if (trafficOnly) where.push("s.kind='traffic'");
    if (scope==='pinned') where.push('n.pinned=1');
    if (scope==='bookmarks') where.push('EXISTS (SELECT 1 FROM bookmarks WHERE sid=s.id)');
    if (scope==='notes') where.push("n.note<>''");
    if (q?.trim()) {
      const fold = /[^\x00-\x7f]/.test(q) ? 'fold_text' : 'lower';
      where.push(`(instr(${fold}(s.title),?) OR instr(${fold}(coalesce(n.note,'')),?) OR EXISTS (SELECT 1 FROM records${marked} WHERE sid=s.id AND instr(${fold}(data),?)))`);
      const term=q.trim().toLowerCase();
      args.push(term,term,term);
    }
    const sessions = this.db.prepare(`SELECT s.*,(SELECT count(*) FROM records WHERE sid=s.id) AS total,h.size AS bytes
      FROM (SELECT s.*,coalesce(n.pinned,0) AS pinned,length(n.note)>0 AS noted,
        (SELECT count(*) FROM bookmarks WHERE sid=s.id) AS marked FROM sessions s
        LEFT JOIN session_notes n ON n.sid=s.id ${where.length?'WHERE '+where.join(' AND '):''}
        ORDER BY pinned DESC,updated DESC,id LIMIT 51 OFFSET ?) s
      JOIN history_sizes h ON h.sid=s.id ORDER BY pinned DESC,updated DESC,s.id`).all(...args,page*50);
    const options = field => this.db.prepare(`SELECT DISTINCT ${field} AS value FROM activity
      WHERE ${field} <> '' ORDER BY 1 COLLATE NOCASE`).all().map(row=>row.value);
    return {sessions:sessions.slice(0,50),more:sessions.length>50,days:this.days,mib:this.mib,storage:this.storage(),error:this.error,
      servers:options('server'),tools:options('tool')};
  }
  linkedComparison({sid,rid}) {
    // Resolve links from the stored local capture, never from imported IDs.
    const capture=this.db.prepare(`SELECT data FROM records JOIN sessions ON sid=id
      WHERE sid=? AND rid=? AND kind='traffic' AND imported=0`).get(sid,rid);
    const call=capture && JSON.parse(capture.data);
    if (!call?.traceId || !call.stepId || call.method!=='tools/call') throw Error('No linked Playground call.');
    const record=this.db.prepare(`SELECT data FROM records JOIN sessions ON sid=id
      WHERE rid=? AND kind='chat' AND imported=0`).get(call.traceId);
    let data=record?.data;
    if(!data && this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='bench_links'").get())
      data=this.db.prepare('SELECT trace FROM bench_links JOIN bench_results USING(id,seq) WHERE traceId=?').get(call.traceId)?.trace;
    if (!data) throw Error('The linked conversation or benchmark is no longer in History.');
    const {steps}=JSON.parse(data);
    const index=steps.findIndex(s=>s.id===call.stepId && s.type==='mcp');
    const step=steps[index];
    if (!step) throw Error('The linked tool step was not captured.');
    return {modelContent:recordedModelContent(steps,index),dedup:step.dedup,forwardedTruncated:step.forwardedTruncated};
  }
  read(id) {
    const session = this.db.prepare('SELECT * FROM sessions WHERE id=?').get(id);
    if (!session) throw Error('Session not found or expired.');
    const meta=this.db.prepare('SELECT pinned,note FROM session_notes WHERE sid=?').get(id);
    const bookmarks=[];
    const items=this.db.prepare(`SELECT data,b.rid AS marked FROM records r LEFT JOIN bookmarks b USING(sid,rid)
      WHERE r.sid=? ORDER BY r.rowid`).all(id).map((row,i)=>{
        if(row.marked) bookmarks.push(i);
        return session.kind==='chat'&&!session.imported?parseTrace(row.data):JSON.parse(row.data);
      });
    return {format,...session,pinned:!!meta?.pinned,note:meta?.note || '',bookmarks,items};
  }
  import(data) {
    if (data?.format === 'mcp-lens/v1') data = {format,kind:'traffic',title:'Imported traffic',items:data.entries};
    if (data?.format === 'mcp-lens/agent-trace/v1') data = {format,kind:'chat',title:'Imported trace',items:[data.run]};
    const {kind,title,items} = data || {};
    if (data?.format !== format || !['chat','traffic'].includes(kind) || typeof title !== 'string' ||
        !Array.isArray(items) || !items.length || items.length > 100000 ||
        items.some(item => !item || (kind === 'chat' ? typeof item.prompt !== 'string' || !Array.isArray(item.steps) || item.steps.some(step=>!step || typeof step !== 'object') : typeof item.method !== 'string'))) {
      throw Error('Invalid Lens session or unsupported format.');
    }
    const id = randomUUID();
    this.transaction(() => {
      this.session.run(id,title.slice(0,140),kind,Date.now(),1);
      for (const item of items) {
        const raw = JSON.stringify(item);
        const rid=randomUUID();
        this.record.run(id,rid,raw,Buffer.byteLength(raw));
        this.indexItem(id,rid,item);
      }
    });
    if (this.mib) this.prune(id);
    return {id};
  }
  close() { clearTimeout(this.pruneTimer); clearInterval(this.timer); this.db.close(); }
}

export function shareSession(session) {
  const {pinned,note,bookmarks,...shared}=session;
  return JSON.parse(shareJSON(shared));
}
