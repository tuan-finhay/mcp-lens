import {randomUUID,createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {Playground} from './playground.js';
import {redact} from './llm.js';

const object=v=>v && typeof v==='object' && !Array.isArray(v);
function validate(suite) {
  if (!object(suite) || typeof suite.name!=='string' || !suite.name.trim() || suite.name.length>120)
    throw Error('Enter a suite name (1–120 characters).');
  for(const v of [suite,suite.variant])if(v && [v.providerId,v.model].some(x=>x!==undefined && (typeof x!=='string'||x.length>200)))throw Error('Invalid model selection.');
  if (!Array.isArray(suite.cases) || !suite.cases.length || suite.cases.length>200)
    throw Error('Provide 1–200 cases.');
  for (const [i,c] of suite.cases.entries()) {
    if (!object(c) || typeof c.prompt!=='string' || !c.prompt.trim() || c.prompt.length>16000 ||
        !Array.isArray(c.expected) || c.expected.length>24 ||
        c.expected.some(e=>!object(e) || typeof e.tool!=='string' || !e.tool || (e.arguments!==undefined && !object(e.arguments))) ||
        (c.answerIncludes!==undefined && typeof c.answerIncludes!=='string') ||
        (c.mocks!==undefined && !object(c.mocks))) throw Error('Check prompt, expected calls and mocks in case '+(i+1)+'.');
  }
  if (suite.variant!==undefined && (!object(suite.variant) || (suite.variant.model!==undefined &&
    (typeof suite.variant.model!=='string' || !suite.variant.model.trim() || suite.variant.model.length>200)) ||
    !object(suite.variant.descriptions ?? {}) || Object.values(suite.variant.descriptions ?? {}).some(v=>typeof v!=='string')))
    throw Error('Variant B needs an optional model ID and a descriptions map.');
  for (const rates of [suite.rates,suite.variant?.rates]) if (rates!==undefined &&
    (!object(rates) || ![rates.input,rates.output].every(v=>Number.isFinite(v) && v>=0))) throw Error('Provide input and output prices per million tokens.');
}

export function scoreCase(test,run,rates) {
  const actual=run.steps.filter(s=>s.type==='mcp').map(s=>({tool:s.request.name || s.label,arguments:s.request.arguments,status:s.status}));
  const issues=[];
  if (run.status!=='completed') issues.push(run.error || run.status);
  if (actual.length!==test.expected.length) issues.push(actual.length>test.expected.length?'Extra calls':'Missing calls');
  for (const [i,expected] of test.expected.entries()) {
    if (!actual[i]) continue;
    if (expected.tool!==actual[i].tool) issues.push('Wrong tool or order at call '+(i+1));
    if (expected.arguments && !isDeepStrictEqual(expected.arguments,actual[i].arguments)) issues.push('Arguments differ at call '+(i+1));
  }
  if (actual.some(c=>c.status!=='success')) issues.push('Invalid or failed tool call');
  if (test.answerIncludes && !run.answer.includes(test.answerIncludes)) issues.push('Answer does not contain expected text');
  const complete=run.usage.reportedRounds>0 && run.usage.reportedRounds===run.steps.filter(s=>s.type==='llm').length;
  const usage=complete ? run.usage : null;
  const usd=usage && rates ? (usage.prompt_tokens*rates.input+usage.completion_tokens*rates.output)/1e6 : null;
  return {actual,issues,pass:!issues.length,usage,usd,duration:run.durationMs,answer:run.answer.slice(0,8000),status:run.status};
}

export class Evaluations {
  constructor(db,playground,pool) {
    this.db=db;
    this.pg=playground;
    this.pool=pool;
    db.exec(`CREATE TABLE IF NOT EXISTS eval_suites(name TEXT PRIMARY KEY, data TEXT);
      CREATE TABLE IF NOT EXISTS eval_runs(id TEXT PRIMARY KEY, at INTEGER, name TEXT, data TEXT);
      CREATE TABLE IF NOT EXISTS eval_results(id TEXT REFERENCES eval_runs ON DELETE CASCADE, position INTEGER, data TEXT, PRIMARY KEY(id,position));`);
  }
  state() {
    return {model:this.pg.config?.model,rounds:this.pg.config?.maxRounds,
      tools:this.pool.catalog().tools.map(t=>({name:t.name,label:t.serverLabel+' · '+t.rawName})),
      suites:this.db.prepare('SELECT name FROM eval_suites ORDER BY name').all().map(r=>r.name),
      runs:this.db.prepare('SELECT id,at,name FROM eval_runs ORDER BY rowid DESC LIMIT 30').all(),
      active:this.active ? {id:this.active.id,done:this.active.done,total:this.active.total} : null};
  }
  get(name) {
    const row=this.db.prepare('SELECT data FROM eval_suites WHERE name=?').get(name);
    if (!row) throw Error('Select a saved suite.');
    return JSON.parse(row.data);
  }
  save(suite) {
    validate(suite);
    this.db.prepare('INSERT OR REPLACE INTO eval_suites VALUES(?,?)').run(suite.name,JSON.stringify(suite));
    return {name:suite.name};
  }
  read(id) {
    const row=this.db.prepare('SELECT data FROM eval_runs WHERE id=?').get(id);
    if (!row) throw Error('Run not found.');
    const report=JSON.parse(row.data);
    report.results=this.db.prepare('SELECT data FROM eval_results WHERE id=? ORDER BY position').all(id).map(r=>JSON.parse(r.data));
    if (report.status==='running' && this.active?.id!==id) report.status='interrupted';
    return report;
  }
  stop() {
    if (this.active) {this.active.stop=true; this.active.runner?.stop();}
    return {ok:true};
  }
  start(suite) {
    if (this.active) throw Error('An evaluation is already running.');
    if (!this.pg.config && !this.pg.providers) throw Error('Configure a model in Settings first.');
    validate(suite);
    const pick=(id,model)=>this.pg.providers?this.pg.providers.resolve(id,model):{...this.pg.config,model:model||this.pg.config.model};
    const config=pick(suite.providerId,suite.model);
    const configs={A:config};
    if(suite.variant)configs.B=pick(suite.variant.providerId||suite.providerId,suite.variant.model||(!suite.variant.providerId?config.model:undefined));
    const tools=structuredClone(this.pool.catalog().tools);
    if (tools.length>128) throw Error('Reduce agent selection to 128 tools.');
    const names=new Set(tools.map(t=>t.name));
    const overrides=suite.variant?.descriptions ?? {};
    for (const key of [...Object.keys(overrides),...suite.cases.flatMap(c=>c.expected.map(e=>e.tool))])
      if (!names.has(key)) throw Error('Tool unavailable to agent: '+key);
    const variants=Object.entries(configs).map(([label,c])=>({label,model:c.model,provider:c.baseUrl,
      rates:label==='A'?suite.rates??c.rates:suite.variant.rates??(!suite.variant.providerId && c.model===config.model?suite.rates:undefined)??c.rates}));
    const job={id:randomUUID(),total:variants.length*suite.cases.length,done:0};
    const report={suite,variants,status:'running',total:job.total,toolCount:tools.length,
      catalogHash:createHash('sha256').update(JSON.stringify(tools)).digest('hex')};
    this.db.prepare('INSERT INTO eval_runs VALUES(?,?,?,?)').run(job.id,Date.now(),suite.name,JSON.stringify(report));
    this.db.exec('DELETE FROM eval_runs WHERE rowid NOT IN (SELECT rowid FROM eval_runs ORDER BY rowid DESC LIMIT 30)');
    this.active=job;
    let resultBytes=0;
    const execute=async()=>{
      try {
        for (const [i,test] of suite.cases.entries()) for (const variant of variants) {
          if (job.stop) return;
          // This isolated Playground has no reference to any live MCP client.
          const definitions=tools.map(tool=>({...tool,runPolicy:'auto',description:
            variant.label==='B' && Object.hasOwn(overrides,tool.name) ? overrides[tool.name] : tool.description}));
          const mock={
            acquire:()=>({session:job.id,tools:definitions}),release:()=>{},
            callTool:async({name})=>{
              const value=Object.hasOwn(test.mocks ?? {},name) ? test.mocks[name] : {ok:true};
              return {result:{content:[{type:'text',text:JSON.stringify(value)}]}};
            }
          };
          const runner=job.runner=new Playground(mock,{entries:[]});
          runner.config=configs[variant.label];
          runner.start({prompt:test.prompt,tools:[...names]});
          await runner.task;
          const run=runner.runs[0];
          const result={index:i,variant:variant.label,...scoreCase(test,run,variant.rates)};
          const serialized=redact(result,runner.config.apiKey);
          resultBytes+=Buffer.byteLength(serialized);
          if (resultBytes>12*1024*1024) throw Error('Evaluation results exceeded 12 MiB. Split the suite into smaller batches.');
          this.db.prepare('INSERT INTO eval_results VALUES(?,?,?)').run(job.id,job.done,serialized);
          job.done++;
          if (run.status==='error') throw Error(run.error || 'Model request failed.');
        }
      } catch(e) {report.error=redact(e.message,job.runner?.config?.apiKey);}
      finally {
        this.active=null;
        report.status=job.stop?'stopped':report.error?'error':'completed';
        this.db.prepare('UPDATE eval_runs SET data=? WHERE id=?').run(JSON.stringify(report),job.id);
      }
    };
    this.task=execute();
    this.task.catch(()=>{this.active=null;});
    return {id:job.id};
  }
}
