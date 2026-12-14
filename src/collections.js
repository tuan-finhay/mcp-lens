import {createHash,randomUUID} from 'node:crypto';

function label(value) {
  if (typeof value!=='string' || !value.trim() || value.length>120) throw Error('Use a name of 1–120 characters.');
  return value.trim();
}
function fingerprint(c) {
  const {transport,url,auth,command,args}=c.options;
  return createHash('sha256').update(JSON.stringify([transport,url,auth,command,args])).digest('hex');
}
export class Collections {
  constructor(db,pool) {
    this.db=db;
    this.pool=pool;
    db.exec(`CREATE TABLE IF NOT EXISTS regression_cases(id TEXT PRIMARY KEY, collection TEXT, title TEXT, data TEXT);
      CREATE INDEX IF NOT EXISTS by_collection ON regression_cases(collection);
      CREATE TABLE IF NOT EXISTS environments(name TEXT PRIMARY KEY, slot INTEGER, endpoint TEXT);
      CREATE TABLE IF NOT EXISTS schema_versions(id TEXT PRIMARY KEY, label TEXT, server TEXT, at INTEGER, data TEXT);`);
  }
  targets() {
    const result=[];
    for (const [id,client] of this.pool.clients) {
      const c=client.context;
      if (c?.state!=='connected') continue;
      const profiles=this.db.prepare('SELECT name FROM environments WHERE slot=? AND endpoint=? ORDER BY name').all(id,fingerprint(c));
      result.push({id,label:client.displayName || c.name,server:c.name,session:c.session,profiles:profiles.map(p=>p.name)});
    }
    return result;
  }
  state() {
    return {targets:this.targets(),
      profiles:this.db.prepare('SELECT name FROM environments ORDER BY name').all().map(p=>p.name),
      collections:this.db.prepare('SELECT collection AS name,count(*) AS count FROM regression_cases GROUP BY collection ORDER BY collection').all(),
      snapshots:this.db.prepare('SELECT id,label,server,at FROM schema_versions ORDER BY rowid DESC').all()};
  }
  save({collection,title,tool,args,expected,ignore=''}) {
    collection=label(collection);title=label(title);
    if (!tool || typeof tool!=='string' || !args || typeof args!=='object' || Array.isArray(args) ||
        !expected || typeof expected!=='object' || Array.isArray(expected) || typeof ignore!=='string')
      throw Error('Provide tool arguments and a captured MCP result.');
    const data=JSON.stringify({tool,args,expected,ignore});
    const size=this.db.prepare('SELECT coalesce(sum(length(CAST(data AS BLOB))),0) AS bytes FROM regression_cases WHERE collection=?').get(collection).bytes;
    if (Buffer.byteLength(data)+size>24*1024*1024) throw Error('Collection exceeds 24 MiB. Choose another collection.');
    const id=randomUUID();
    this.db.prepare('INSERT INTO regression_cases VALUES(?,?,?,?)').run(id,collection,title,data);
    return {id,collection,title};
  }
  list({collection}) {
    return this.db.prepare('SELECT id,title,data FROM regression_cases WHERE collection=? ORDER BY rowid').all(collection)
      .map(({id,title,data})=>({id,title,...JSON.parse(data)}));
  }
  target({id,session}) {
    const c=this.pool.clients.get(id)?.context;
    if (!c || c.state!=='connected' || session!==c.session) throw Error('Target changed. Refresh the server list.');
    return c;
  }
  action(action,data) {
    switch(action) {
      case 'state':return this.state();
      case 'save':return this.save(data);
      case 'list':return this.list(data);
      case 'remove':this.db.prepare('DELETE FROM regression_cases WHERE id=?').run(data.id);break;
      case 'profile':{
        const c=this.target(data);
        this.db.prepare('INSERT INTO environments VALUES(?,?,?)').run(label(data.name),data.id,fingerprint(c));
        break;
      }
      case 'unprofile':this.db.prepare('DELETE FROM environments WHERE name=?').run(data.name);break;
      case 'snapshot':{
        const c=this.target(data);
        const id=randomUUID();
        this.db.prepare('INSERT INTO schema_versions VALUES(?,?,?,?,?)').run(id,label(data.name),this.pool.clients.get(data.id).displayName || c.name,Date.now(),JSON.stringify(c.tools));
        return {id};
      }
      case 'drop':this.db.prepare('DELETE FROM schema_versions WHERE id=?').run(data.snapshot);break;
      case 'schemas':{
        if (!data.snapshot) return this.target(data).tools;
        const row=this.db.prepare('SELECT data FROM schema_versions WHERE id=?').get(data.snapshot);
        if (!row) throw Error('Snapshot not found.');
        return JSON.parse(row.data);
      }
      default: throw Error('Unknown collection operation.');
    }
    return {ok:true};
  }
}
