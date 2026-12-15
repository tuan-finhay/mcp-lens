import {mountReview} from './benchmark-review.js';
import {aggregateTools,diagnose} from './benchmark-insights.js';
import {styleButton} from './ui.js';
import {mountModelCombo,provider,options,onProviders,visibleModels,models,suggestions} from './providers.js';
import {openPayloadReader,openModelDiff} from './playground.js';
import {openWaterfall} from './waterfall.js';
import {recordedModelContent,metrics} from './diff.js';
import {shareJSON} from './share.js';

const $=id=>document.getElementById('bm'+id);
const fmt=n=>Number.isFinite(n)?n.toLocaleString('en-US',{maximumFractionDigits:1}):'—';
const usd=n=>Number.isFinite(n)?'$'+n.toFixed(6):'—';
const label=s=>s.label+' #'+(s.id+1);
const sum=(rows,k)=>rows.reduce((n,r)=>n+r[k],0);
const avg=(rows,k)=>rows.length && rows.every(r=>Number.isFinite(r[k]))?sum(rows,k)/rows.length:null;
const rate=(n,d)=>d?fmt(100*n/d)+'%':'—';
const examples=[
  'Giá đóng cửa FPT ở phiên gần nhất là bao nhiêu? Ghi rõ ngày và đơn vị.',
  'So sánh P/E của FPT, CMG và ELC ở cùng một thời điểm. Nêu ngày dữ liệu.',
  'Liệt kê 5 mã trên HOSE có ROE trên 20% và P/E từ 1 đến 15. Ghi rõ nguồn và kỳ dữ liệu.',
  'So sánh doanh thu HPG trong 4 quý gần nhất đã công bố theo tỷ VND.',
  'Tóm tắt 3 tin mới nhất liên quan đến VNM, ghi ngày và nguồn từng tin.',
  'Khối ngoại mua ròng bao nhiêu VND cổ phiếu FPT trong 5 phiên gần nhất?'
];
function el(tag,text,cls){
  const n=document.createElement(tag);
  if(text!=null)n.textContent=text;
  if(cls)n.className=cls;
  return n;
}
function btn(text,action){
  const b=styleButton(el('button',text));
  b.onclick=()=>attempt(action);
  return b;
}
async function attempt(action){
  $('Status').textContent='';
  try{return await action();}
  catch(e){$('Status').textContent=e.message;$('Status').scrollIntoView({block:'nearest'});}
}
function table(parent,columns){
  const frame=el('div',null,'metric-table'),t=el('table'),head=el('thead'),body=el('tbody'),tr=el('tr');
  for(const column of columns)tr.append(el('th',column));
  head.append(tr);t.append(head,body);frame.append(t);parent.append(frame);
  return cells=>{
    const row=el('tr');
    for(const value of cells){
      const td=el('td');
      if(value instanceof Node)td.append(value);else td.textContent=value;
      row.append(td);
    }
    body.append(row);
  };
}
function details(title,...items){
  const box=el('details');box.append(el('summary',title),...items);return box;
}
function matrix(parent,servers){
  parent.replaceChildren(el('h2','Capability comparison'),el('p','Candidates from names and descriptions across the full catalog. A missing match is not proof of missing functionality. Open a match to verify its schema.'));
  if(!servers.length)return;
  const add=table(parent,['Securities tasks',...servers.map(label)]);
  for(const [i,{feature}] of servers[0].capabilities.entries()){
    add([feature,...servers.map(server=>{
      const matches=server.capabilities[i].tools;
      if(!matches.length)return 'No match';
      return details(matches.length+(matches.length===1?' candidate':' candidates'),...matches.map(name=>{
        const tool=server.catalog.find(t=>t.name===name);
        return btn(name,()=>openPayloadReader(label(server)+' · '+name,tool.inputSchema,tool,'response','',['Input schema','Definition']));
      }));
    })]);
  }
  parent.append(el('h2','Catalog snapshots'));
  for(const s of servers){
    const list=details(label(s)+' · '+s.catalog.length+' tools · '+s.names.length+' in benchmark · ≈ '+fmt(s.tokens)+' tokens');
    const addTool=table(list,['Tool','Exposure','Policy','Read only','Output schema']);
    for(const tool of s.catalog)addTool([btn(tool.name,()=>openPayloadReader(tool.name,tool.inputSchema,tool,'response','',['Input schema','Definition'])),
      tool.included?'Included':'Excluded',tool.mode,tool.annotations?.readOnlyHint===true?'Yes':'No',tool.outputSchema?'Yes':'—']);
    parent.append(list);
  }
}
function confirmAction(title,lines,action){
  const dialog=$('Confirm');
  $('Question').textContent=title;$('Yes').textContent=action;
  $('Notice').replaceChildren(...lines.map(line=>el('p',line)));
  dialog.returnValue='';
  return new Promise(resolve=>{dialog.onclose=()=>resolve(dialog.returnValue==='yes');dialog.showModal();});
}
function addCase(c={}){
  const item=el('article',null,'bm-case');
  const prompt=el('textarea');prompt.rows=2;prompt.placeholder='Prompt for every server';prompt.value=c.prompt??'';prompt.maxLength=16000;
  const fields=el('div',null,'bm-fields');
  for(const [key,name] of Object.entries({contains:'Answer contains',reference:'Judge reference / rubric',value:'Expected number',unit:'Unit',tolerance:'Absolute tolerance',asOf:'As-of date',source:'Reference source'})){
    const field=el('label',name),input=el('input');
    if(['value','tolerance'].includes(key)){input.type='number';input.step='any';}
    if(key==='asOf')input.type='date';
    input.value=c[key]??'';input.dataset.key=key;field.append(input);fields.append(field);
  }
  const checks=details('Answer checks & reference data',el('p','Optional. For numeric checks, specify the date, unit and adjustment basis in the prompt. Lens requests a JSON answer in the chosen unit. Only cases with a rubric use the optional judge.'),fields);
  checks.open=!!c.contains||!!c.reference||c.value!=null;
  const line=el('div',null,'bm-line');
  line.append(prompt,btn('Remove',()=>{item.remove();totals();}));
  item.append(line,checks);$('Cases').append(item);totals();
}
function ids(){return Array.from($('Servers').querySelectorAll(':checked'),n=>Number(n.value));}
function totals(){
  const count=$('Cases').childElementCount;
  $('Count').textContent='Prompts · '+count;
  $('Total').textContent=ids().length+' servers × '+count+' prompts × '+$('Repeat').value+' runs = '+fmt(ids().length*count*Number($('Repeat').value))+' executions';
}
function rates(prefix=''){
  const [input,output]=['Input','Output'].map(key=>$(prefix+key).value===''?null:Number($(prefix+key).value));
  return input==null&&output==null?null:{input,output};
}
function suite(){
  return {providerId:$('TestProvider').value,judgeProviderId:$('JudgeProvider').value,shareProvider:$('ShareProvider').checked,name:$('Name').value,ids:ids(),model:$('Model').value,readOnly:$('Safe').checked,judge:$('Judge').checked,
    rates:rates(),judgeModel:$('JudgeModel').value,judgeRates:$('JudgeInput').disabled||!$('Judge').checked?null:rates('Judge'),repeats:Number($('Repeat').value),
    cases:Array.from($('Cases').children,item=>{
      const c={prompt:item.querySelector('textarea').value};
      for(const input of item.querySelectorAll('input'))if(input.value!=='')c[input.dataset.key]=input.type==='number'?Number(input.value):input.value;
      return c;
    })};
}
function performanceInsights(parent,report,trace) {
  const groups=aggregateTools(report);
  parent.replaceChildren();
  const header=el('div',null,'bm-line'),server=el('select'),sort=el('select');
  header.append(el('h2','Performance insights'));
  parent.append(header);
  if(!groups.length){
    parent.append(el('p','No tool calls recorded for these executions.'));
    return;
  }
  server.setAttribute('aria-label','Filter insights by server');
  server.add(new Option('All servers',''));
  for(const s of report.servers)server.add(new Option(label(s),s.id));
  sort.setAttribute('aria-label','Rank tools by');
  const metrics={forwarded:'Tokens to LLM',raw:'Raw tokens',maxMs:'Peak latency',avgMs:'Avg latency',calls:'Calls'};
  for(const [value,text] of Object.entries(metrics))sort.add(new Option(text,value));
  header.append(server,sort);
  const focus=el('article',null,'bm-diagnosis'),list=el('div');
  parent.append(focus,list,el('p','Token estimates use 4 bytes per token and count each tool response once, excluding schemas and replayed context. Share is relative to each server. MCP timings exclude approval and LLM time. A dash means no recorded measurement.'));
  function draw(){
    const metric=sort.value;
    const ranked=groups.filter(g=>!server.value||String(g.server.id)===server.value)
      .sort((a,b)=>(b[metric]??-1)-(a[metric]??-1)||b.forwarded-a.forwarded);
    list.replaceChildren();
    focus.hidden=!ranked.length;
    if(!ranked.length){list.append(el('p','No tool calls recorded for this server.'));return;}
    const add=table(list,['Tool / server','Calls','Raw ≈','To LLM ≈','Share','Avg ms','Peak ms','Inspect']);
    const byTime=metric==='avgMs'||metric==='maxMs';
    const sampleFor=g=>(byTime?g.peak.ms:g.peak[metric])??g.peak.forwarded??g.peak.raw;
    function show(g){
      const call=sampleFor(g);
      const {row}=call;
      const heading=el('div',null,'bm-line');
      const diagnosis=diagnose(g,call,metric);
      parent.dataset.severity=diagnosis.severity;
      const [title,icon]={
        error:['Call failed','ri-error-warning-line'],
        warning:['Needs review','ri-alert-line'],
        neutral:[diagnosis.limited?'Limited data':'Observation','ri-information-line']
      }[diagnosis.severity];
      const badge=el('span',title,'bm-severity');
      const symbol=el('i',null,icon);
      symbol.setAttribute('aria-hidden','true');
      badge.prepend(symbol);
      heading.append(badge,el('strong',g.name),el('span',label(g.server)),btn('Open trace',()=>inspect(call)));
      const facts=el('div',null,'bm-facts');
      for(const [title,value] of [
        ['Case '+(row.index+1)+' · Run '+(row.repeat+1),'Step '+(call.step+1)],
        ['Raw tokens ≈',fmt(call.raw)],['To LLM ≈',fmt(call.forwarded)],
        ['MCP time',call.ms==null?'—':fmt(call.ms)+' ms']
      ]){
        const fact=el('div');fact.append(el('small',title),el('strong',value));facts.append(fact);
      }
      const notes=el('ul');
      for(const text of diagnosis.notes)notes.append(el('li',text));
      const basis=byTime && g.timed?'Slowest recorded call':metric==='raw'||!g.delivered?'Largest raw response':'Largest message to LLM';
      const summary=el('p',basis+' · '+g.calls+' call'+(g.calls===1?'':'s')+' in report'+
        (g.serverTokens?' · '+rate(g.forwarded,g.serverTokens)+' of this server’s tool tokens to LLM':''));
      focus.replaceChildren(heading,summary,facts,notes);
      for(const button of list.querySelectorAll('[aria-pressed]'))
        button.setAttribute('aria-pressed',String(button===g.button));
    }
    function inspect(call){
      const {row}=call;
      const rows=report.results.filter(r=>r.index===row.index&&r.repeat===row.repeat);
      return trace(report.suite.cases[row.index],rows,{seq:row.seq,step:call.step});
    }
    for(const g of ranked){
      const name=el('div');
      g.button=el('button',g.name);
      g.button.type='button';
      g.button.onclick=()=>show(g);
      g.button.setAttribute('aria-pressed','false');
      name.append(g.button,el('small',label(g.server)+(g.errors?' · '+g.errors+' errors':'')));
      const share=el('div',rate(g.forwarded,g.serverTokens));
      if(g.serverTokens){
        const bar=el('progress');bar.max=g.serverTokens;bar.value=g.forwarded;
        bar.setAttribute('aria-label','Share of server tool tokens');share.append(bar);
      }
      const sample=sampleFor(g);
      const link=el('button','Trace');
      link.type='button';
      link.onclick=()=>attempt(()=>inspect(sample));
      add([name,fmt(g.calls),fmt(g.raw),g.delivered?fmt(g.forwarded):'—',share,
        fmt(g.avgMs),fmt(g.maxMs),link]);
    }
    show(ranked[0]);
  }
  server.onchange=sort.onchange=draw;
  draw();
}

function reportStats(report,server){
  const rows=report.results.filter(r=>r.server===server.id);
  const scored=rows.filter(r=>r.pass!=null),correct=scored.filter(r=>r.pass);
  const times=rows.filter(r=>r.completed).map(r=>r.latency).sort((a,b)=>a-b);
  const percentile=p=>times[Math.ceil(times.length*p)-1];
  const calls=sum(rows,'calls');
  const successes=rows.filter(r=>r.completed&&r.grounded).length;
  return {server,rows,scored:scored.length,correct:correct.length,successes,calls,p50:percentile(.5),p95:percentile(.95),
    repeats:sum(rows,'duplicates'),errors:sum(rows,'errors'),denied:sum(rows,'denied')};
}
function overview(parent,report,trace,review){
  const {suite,results,servers,config}=report;
  const stats=servers.map(s=>reportStats(report,s)).sort((a,b)=>b.correct-a.correct||b.successes-a.successes);
  parent.append(el('h2','Overview'),el('p','Ordered by verified passes, then completed tasks with tool results. Unchecked answers remain ungraded. Only compare equal sample sizes.'));
  const ranking=table(parent,['Outcome',...stats.map(s=>label(s.server))]);
  const row=(name,fn)=>ranking([name,...stats.map(fn)]);
  row('Executions',s=>s.rows.length);
  row('Tool-backed answers',s=>s.successes+' / '+s.rows.length+' · '+rate(s.successes,s.rows.length));
  row('Passed / graded',s=>s.correct+' / '+s.scored+' · '+rate(s.correct,s.scored));
  row('Manual verdicts',s=>s.rows.filter(r=>r.manual).length);
  row('Ungraded',s=>s.rows.length-s.scored);
  row('Avg calls',s=>fmt(avg(s.rows,'calls')));
  row('Tool errors',s=>s.errors+' / '+s.calls+' · '+rate(s.errors,s.calls));
  row('Duplicates',s=>s.repeats+' · '+rate(s.repeats,s.calls));
  row('Denied',s=>s.denied);
  row('Null values in JSON',s=>rate(sum(s.rows,'nulls'),sum(s.rows,'fields'))+(s.rows.some(r=>r.scanLimited)?' (sample)':''));
  if(suite.repeats>1)row('Cases with mixed verdicts',s=>suite.cases.filter((c,i)=>{
    const verdicts=s.rows.filter(r=>r.index===i).map(r=>r.pass);
    return verdicts.includes(true)&&verdicts.includes(false);
  }).length);
  parent.append(el('h2','Performance'),el('p','P50 and P95 cover completed answers without approval wait. Other averages include failures. Usage and cost require complete provider data. Judge fees are separate.'));
  const perf=table(parent,['Metric',...stats.map(s=>label(s.server))]);
  const metric=(name,fn)=>perf([name,...stats.map(fn)]);
  metric('P50 / P95 (ms)',s=>fmt(s.p50)+' / '+fmt(s.p95));
  for(const [key,title] of [['llm','LLM (ms)'],['mcp','MCP (ms)'],['approval','approval (ms)'],['rounds','LLM rounds'],
    ['raw','raw tokens ≈'],['forwarded','tokens to LLM ≈'],['input','input tokens'],['output','output tokens']])
    metric('Avg '+title,s=>fmt(avg(s.rows,key)));
  metric('Catalog tokens ≈',s=>fmt(s.server.tokens));
  metric('Avg cost',s=>usd(avg(s.rows,'cost')));
  metric('Total agent cost',s=>usd(avg(s.rows,'cost')==null?null:sum(s.rows,'cost')));
  metric('Total judge cost',s=>{
    const grades=s.rows.flatMap(r=>r.reviews?.filter(e=>e.kind==='judge')??(r.judge?[r.judge]:[]));
    return usd(avg(grades,'cost')==null?null:sum(grades,'cost'));
  });
  parent.append(el('h2','Findings'));
  const findings=el('ul');
  if(stats.length>1 && stats.every(s=>s.rows.length===stats[0].rows.length)){
    const high=stats.reduce((a,b)=>avg(a.rows,'forwarded')>avg(b.rows,'forwarded')?a:b);
    const low=stats.reduce((a,b)=>avg(a.rows,'forwarded')<avg(b.rows,'forwarded')?a:b);
    const large=avg(high.rows,'forwarded'),small=avg(low.rows,'forwarded');
    if(small>0 && large>small*1.25)findings.append(el('li',label(high.server)+' forwarded ≈ '+fmt(large/small)+'× as many tool tokens per task as '+label(low.server)+'. Check answer coverage before reducing fields.'));
  }
  for(const s of stats){
    const notes=[];
    if(s.rows.some(r=>r.judge?.pass===null))notes.push('Some judge calls were inconclusive. Review the trace and rubric.');
    if(s.repeats)notes.push(s.repeats+' repeated calls. Check argument reuse.');
    if(s.errors)notes.push(s.errors+' tool errors. Inspect the failed steps.');
    if(s.denied)notes.push('Approval denials may bias this result.');
    if(s.server.tokens>10000)notes.push('Large catalog. Review tool definitions and exposure.');
    const peak=s.rows.reduce((top,r)=>r.forwarded>(top?.forwarded||0)?r:top,null);
    if(peak?.forwarded>4000)notes.push('Largest model payload in case '+(peak.index+1)+' (≈ '+fmt(peak.forwarded)+' tokens). Check pagination and field selection.');
    if(s.rows.some(r=>r.problems.some(p=>/tolerance|mismatch/.test(p))))notes.push('Reference mismatch. Check units, date and adjustment basis.');
    if(s.rows.some(r=>!r.grounded))notes.push('Some tasks had no forwarded successful tool call. Review coverage and permissions.');
    if(s.rows.some(r=>r.pass===null&&!r.judge&&!r.manual))notes.push('Add answer checks or a reference to grade remaining answers.');
    if(notes.length)findings.append(el('li',label(s.server)+' · '+notes.join(' ')));
  }
  if(!findings.children.length)findings.append(el('li','No automatic findings on these samples.'));
  parent.append(findings,el('h2','Test cases'));
  const add=table(parent,['Prompt / run',...servers.map(label),'Inspect']);
  for(const [index,c] of suite.cases.entries()) for(let repeat=0;repeat<suite.repeats;repeat++){
    const rows=results.filter(r=>r.index===index&&r.repeat===repeat);
    if(!rows.length)continue;
    const task=el('div',(index+1)+'. '+c.prompt);
    task.append(el('small','Run '+(repeat+1)+(c.value!=null?' · '+c.value+' ± '+c.tolerance+' '+c.unit+' '+(c.asOf||''):'')+(c.source?' · '+c.source:'')));
    add([task,...servers.map(s=>{
      const r=rows.find(r=>r.server===s.id);
      if(!r)return '—';
      const cell=el('div',r.pass==null?(r.manual||r.judge?'Inconclusive':'Ungraded'):r.pass?'Passed':'Failed',r.pass==null?'':r.pass?'bm-pass':'bm-fail');
      cell.append(el('small',r.calls+' calls · '+fmt(r.latency)+' ms'));
      if(r.observation)cell.append(el('small',[r.observation.value,r.observation.unit,r.observation.asOf].join(' ')));
      if(r.manual)cell.append(el('small','Manual · '+r.manual.reason.slice(0,100)));
      else if(r.problems.length)cell.append(el('small',r.problems[0].slice(0,100)));
      const inspect=btn('Judge Inspector',()=>review(report,r));
      inspect.title=label(s)+' · Case '+(index+1)+' · Run '+(repeat+1);
      cell.append(inspect);
      return cell;
    }),btn('Compare traces',()=>trace(c,rows))]);
  }
  parent.append(el('p','Model '+config.model+' · '+config.maxRounds+' rounds max · '+config.maxTokens+' output tokens max per round.'));
  const snapshot=details('Capability matrix & catalog at run time');
  snapshot.ontoggle=()=>{if(snapshot.open && snapshot.children.length===1){const box=el('div');matrix(box,servers);snapshot.append(box);}};
  parent.append(snapshot);
}

export function mountBenchmarks(token){
  let state,tab='setup',pollTimer,report,activeId,initialized=false,loadId=0;
  async function api(path,data={}){
    const r=await fetch('/api/bench/'+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)});
    if(!r.ok)throw Error(await r.text());
    return r.json();
  }
  const review=mountReview(api,async ({id,seq})=>{
    if(report?.id!==id)return;
    const updated=await api('report',{id});
    if(report?.id!==id)return;
    const row=report.results.find(r=>r.seq===seq);
    Object.assign(row,updated.results.find(r=>r.seq===seq));
    const panel=$('Result').querySelector('.bm-insights');
    if(panel){
      while(panel.nextSibling)panel.nextSibling.remove();
      overview($('Result'),report,trace,review);
    }
  });
  const combos={
    Models:mountModelCombo($('Model'),'test','bmModels'),
    JudgeModels:mountModelCombo($('JudgeModel'),'judge','bmJudgeModels')
  };
  function updateJudge(){
    $('JudgeFields').hidden=!$('Judge').checked;
    const id=$('JudgeModel').value.trim();
    const shared=$('ShareProvider').checked;

    const test=provider($('TestProvider').value);
    const judge=shared?test:provider($('JudgeProvider').value);
    $('JudgeProvider').hidden=shared;
    $('Fetch').hidden=!!suggestions(test?.baseUrl);
    $('FetchJudge').hidden=shared||!!suggestions(judge?.baseUrl);

    const testModel=$('Model').value.trim()||test?.model;
    const judgeModel=judge?.judgeModel||(shared?testModel:judge?.model);
    $('Model').placeholder=test?.model||'Enter model ID';
    $('JudgeModel').placeholder=judgeModel||'Enter model ID';
    const same=shared && (id||judgeModel)===testModel;
    for(const key of ['Input','Output']){
      const target=$('Judge'+key);
      target.disabled=same;
      target.placeholder=same?'Test rate':'Optional';
      if(same)target.value='';
    }
  }
  $('Judge').onchange=()=>{displayModels();updateJudge();};
  $('JudgeModel').oninput=()=>{
    $('JudgeInput').value=$('JudgeOutput').value='';
    updateJudge();
  };
  $('Model').oninput=()=>{$('Input').value=$('Output').value='';updateJudge();};
  const catalogs={};
  function displayModels(){
    const labels=[];
    for(const key of ['Models','JudgeModels']){
      const judge=key==='JudgeModels';
      const select=judge&&!$('ShareProvider').checked?'JudgeProvider':'TestProvider';
      const idsForRole=suggestions(provider($(select).value)?.baseUrl,judge);
      const shared=judge&&$('ShareProvider').checked;
      const data=catalogs[shared?'Models':key];
      const ids=idsForRole||(data?visibleModels(data,$('AllModels').checked):[]);
      combos[key].set(ids);
      if(idsForRole||!data||shared||(judge&&!$('Judge').checked))continue;
      labels.push((key==='Models'?'Test':'Judge')+' '+ids.length+' / '+data.models.length);
    }
    $('Filters').hidden=!labels.length;
    $('ModelCount').textContent=labels.join(' · ');
  }
  function resetList(key){
    delete catalogs[key];displayModels();
  }
  $('AllModels').onchange=displayModels;
  function loadChoices(testId,judgeId){
    options($('TestProvider'),testId);
    options($('JudgeProvider'),judgeId);
    delete catalogs.Models;delete catalogs.JudgeModels;displayModels();updateJudge();
  }
  onProviders(()=>loadChoices());
  loadChoices();
  for(const role of ['Test','Judge']){
    const test=role==='Test',key=test?'Models':'JudgeModels',select=$(role+'Provider');
    const fetchButton=$(test?'Fetch':'FetchJudge'),input=$(test?'Model':'JudgeModel');
    select.onchange=()=>{resetList(key);input.value='';input.oninput();};
    fetchButton.onclick=()=>attempt(async()=>{
      const id=select.value,profile=provider(id);
      fetchButton.disabled=true;
      try{
        const result=await models(id);
        if(select.value!==id||provider(id)!==profile)return;
        catalogs[key]=result;displayModels();

      }finally{fetchButton.disabled=false;}
    });
  }
  $('ShareProvider').onchange=()=>{
    displayModels();
    $('JudgeInput').value=$('JudgeOutput').value='';
    updateJudge();
  };
  function show(next){
    tab=next;
    for(const b of document.querySelectorAll('[data-bm]')) b.setAttribute('aria-pressed',String(next===b.dataset.bm));
    $('Setup').hidden=next!=='setup';$('Selection').hidden=next==='reports';
    $('Reports').hidden=next!=='reports';$('Matrix').hidden=next!=='matrix';
    if(tab==='matrix')matrix($('Matrix'),state.servers.filter(s=>ids().includes(s.id)));
    if(tab==='reports')return read();
  }
  for(const b of document.querySelectorAll('[data-bm]'))b.onclick=()=>attempt(()=>show(b.dataset.bm));
  function selection(){
    const selected=state.servers.filter(s=>ids().includes(s.id));
    $('Hint').textContent=selected.length<2?'Connect and select at least two servers. Catalog review is local and free.':
      selected.some(s=>!s.names.length)?'Some servers have no eligible tools. Check Direct client → Permissions or the read-only filter. Catalog review is available.':
      'Only included tools are sent. Catalog sizes are estimated at 4 bytes per token.';
    totals();
    if(tab==='matrix')matrix($('Matrix'),selected);
  }
  async function refresh(selectionIds){
    const saved=selectionIds??(initialized?ids():null);
    const revision=++loadId;
    const next=await api('state',{readOnly:$('Safe').checked});
    if(revision!==loadId)return;
    state=next;
    if(!initialized){
      addCase({prompt:examples[0]});initialized=true;
    }
    $('Servers').replaceChildren();
    for(const s of state.servers){
      const card=el('label',null,'bm-card'),check=el('input');check.type='checkbox';check.value=s.id;
      check.checked=saved?saved.includes(s.id):state.servers.length<=2;
      const title=el('strong',label(s));
      title.prepend(check);
      card.append(title,el('span',s.enabled?s.names.length+' of '+s.catalog.length+' tools included':'Agent disabled · '+s.catalog.length+' tools'),
        el('small','≈ '+fmt(s.tokens)+' tokens · '+s.approvals+' ask first'));
      $('Servers').append(card);
    }
    const prior=$('Suites').value;
    $('Suites').replaceChildren(new Option('Load saved suite…',''),...state.suites.map(n=>new Option(n,n)));
    $('Suites').value=state.suites.includes(prior)?prior:'';
    const current=$('Runs').value;
    $('Runs').replaceChildren(...state.reports.map(r=>new Option(r.name+' · '+new Date(r.at).toLocaleString()+' · '+r.status,r.id)));
    if(state.reports.some(r=>r.id===current))$('Runs').value=current;
    updateJudge();selection();progress(state.active);
  }
  async function load(s){
    if(!s)return;
    loadChoices(s.providerId??(s.usePlayground===false?'test':''),s.judgeProviderId??(s.shareProvider===false?'judge':''));
    $('ShareProvider').checked=s.shareProvider??true;
    resetList('Models');
    $('Name').value=s.name;$('Safe').checked=s.readOnly;$('Judge').checked=s.judge;
    $('Model').value=s.model;$('Repeat').value=s.repeats;
    $('Input').value=s.rates?.input??'';$('Output').value=s.rates?.output??'';
    $('JudgeModel').value=s.judgeModel||'';
    $('JudgeInput').value=s.judgeRates?.input??'';$('JudgeOutput').value=s.judgeRates?.output??'';
    updateJudge();
    $('Cases').replaceChildren();s.cases.forEach(addCase);
    await refresh(s.ids);show('setup');
    document.getElementById('benchPanel').scrollTop=0;
    $('Status').textContent='Review selected server slots and current permissions before running.';
  }
  function progress(a){
    clearTimeout(pollTimer);
    activeId=a?.id;
    $('Live').hidden=!a;$('Review').disabled=!!a;
    document.getElementById('benchOpen').classList.toggle('bm-wait',!!a?.approval);
    if(!a)return;
    $('Progress').textContent=[a.done+' / '+a.total,a.phase,a.server,'Case '+(a.index+1),'Run '+(a.repeat+1)].join(' · ');
    $('Bar').max=a.total;$('Bar').value=a.done;
    $('Approval').hidden=!a.approval;
    if(a.approval){
      $('Action').textContent=a.approval.name+' · '+a.prompt;
      $('Args').textContent=JSON.stringify(a.approval.arguments,null,2);
      for(const allow of [true,false])$(allow?'Allow':'Deny').onclick=()=>attempt(async()=>{
        await api('approve',{id:a.id,runId:a.runId,stepId:a.approval.stepId,allow});await poll();
      });
    }
    pollTimer=setTimeout(()=>attempt(poll),800);
  }
  async function poll(){
    clearTimeout(pollTimer);
    const was=activeId;
    const {active}=await api('progress');
    if(was!==activeId)return;
    if(!active&&was){
      progress(null);await refresh();$('Runs').value=was;
      await show('reports');document.getElementById('benchPanel').scrollTop=0;
    }else progress(active);
  }
  async function trace(c,rows,target){
    const grid=$('TraceGrid'),dialog=$('Traces');
    const current=report;
    grid.replaceChildren();$('TraceTitle').textContent=c.prompt;
    dialog.onclose=()=>grid.replaceChildren();
    dialog.showModal();
    let selected;
    for(const server of current.servers){
      const r=rows.find(row=>row.server===server.id);
      if(!r)continue;
      const col=el('article');grid.append(col);
      col.append(el('h3',label(server)),el('p',r.calls+' calls · '+fmt(r.latency)+' ms · '+usd(r.cost)),
        el('p','LLM '+fmt(r.llm)+' ms · MCP '+fmt(r.mcp)+' ms · Approval '+fmt(r.approval)+' ms'),
        el('p','Input '+fmt(r.input)+' · Output '+fmt(r.output)+' · Forwarded ≈ '+fmt(r.forwarded)));
      const grade=el('div');
      function renderGrade(){
        grade.replaceChildren();
        if(r.problems.length)grade.append(el('p',r.problems.join(' · '),'bm-fail'));
        if(r.manual)grade.append(el('p','Manual · '+(r.manual.pass==null?'Inconclusive':r.manual.pass?'Passed':'Failed')+' · '+r.manual.reason));
        if(r.judge)grade.append(el('p','Judge · '+(r.judge.model||current.config.model)+' · '+r.judge.reason));
      }
      renderGrade();
      col.append(grade,btn('Judge Inspector',async()=>{
        await review(current,r);
        $('Inspector').addEventListener('close',renderGrade,{once:true});
      }));
      const run=await api('trace',{id:current.id,seq:r.seq});
      if(!col.isConnected)return;
      if(!run){col.append(el('p','Trace unavailable'));continue;}
      if(run.traceLimited)col.append(el('p',run.notice));
      col.append(el('h4','Answer'),el('pre',run.answer||run.error||'—'));
      if(run.steps.length)col.append(btn('Waterfall',()=>openWaterfall(run,openPayloadReader)));
      for(const [i,s] of run.steps.entries()){
        const line=el('div',null,'bm-step');
        const link=btn((i+1)+'. '+s.label,()=>openPayloadReader(s.label,s.request,s.response??s.error,'response'));
        line.append(link,el('small',s.status+' · '+fmt(s.durationMs)+' ms total'+
          (s.type==='mcp'&&s.executionMs!=null?' · '+fmt(s.executionMs)+' ms MCP':'')));
        if(s.type==='mcp'){
          if(s.response && !s.response.captureOmitted){
            const m=metrics(s.response);
            line.append(el('small',fmt(m.bytes)+' B · ≈ '+fmt(m.tokens)+' tokens'+(m.count!=null?' · '+m.count+' items':'')));
          }
          const modelContent=recordedModelContent(run.steps,i);
          if(modelContent!=null && s.response && !s.response.captureOmitted)line.append(btn('Raw → LLM',()=>openModelDiff({...s,modelContent})));
        }
        if(target?.seq===r.seq && target.step===i){
          line.classList.add('bm-target');
          selected=link;
        }
        col.append(line);
      }
    }
    if(selected?.isConnected){
      selected.focus({preventScroll:true});
      selected.parentElement.scrollIntoView({block:'center',inline:'center'});
    }
  }
  let reportRequest=0;
  async function read(){
    const revision=++reportRequest;
    const id=$('Runs').value,body=$('Result');
    body.replaceChildren();report=null;
    for(const name of ['Delete','Export','Reuse'])$(name).disabled=true;
    if(!id){body.append(el('p','Completed and stopped benchmarks will appear here.'));return;}
    const result=await api('report',{id});
    if(revision!==reportRequest || id!==$('Runs').value)return;
    report=result;
    $('Reuse').disabled=$('Export').disabled=false;$('Delete').disabled=report.status==='running';
    body.append(el('p',report.name+' · '+report.status+' · '+report.results.length+' / '+report.preview.total+' executions · Test '+report.config.model+(report.suite.judge?' · Judge '+(report.preview.judgeModel||report.config.model):'')));
    body.append(el('p','Test · '+report.config.baseUrl+(report.suite.judge?' · Judge · '+(report.preview.judgeUrl||report.config.baseUrl):'')));
    const panel=el('section',null,'bm-insights');
    body.append(panel);
    overview(body,report,trace,review);
    const legacy=result.results.filter(r=>r.calls&&!r.toolStats);
    try{
      for(let i=0;i<legacy.length;i+=8){
        panel.textContent='Analyzing saved traces… '+i+' / '+legacy.length;
        const rows=legacy.slice(i,i+8);
        const batch=await api('insights',{id,seqs:rows.map(r=>r.seq)});
        if(report!==result)return;
        for(const [j,r] of rows.entries()){
          if(!batch[j]?.toolStats)throw Error('Saved trace unavailable.');
          r.toolStats=batch[j].toolStats;
        }
      }
      performanceInsights(panel,result,trace);
    }catch(error){panel.textContent='Performance insights unavailable. '+error.message;}
  }
  $('Reload').onclick=()=>attempt(async()=>{await refresh();if(tab==='reports')await read();});
  $('Servers').onchange=selection;$('Repeat').oninput=totals;
  $('Safe').onchange=()=>attempt(()=>refresh());
  $('Manage').onclick=()=>document.getElementById('directClientButton').click();
  $('Config').onclick=()=>document.getElementById('settingsOpen').click();
  $('Add').onclick=()=>{addCase();$('Cases').lastChild.querySelector('textarea').focus();};
  $('Bulk').onclick=()=>{$('Lines').value='';$('PasteError').textContent='';$('Paste').showModal();};
  $('CancelPaste').onclick=()=>$('Paste').close();
  $('ApplyPaste').onclick=()=>{
    const existing=new Set(suite().cases.map(c=>c.prompt.trim()));
    const prompts=[...new Set($('Lines').value.split(/\r?\n/).map(s=>s.trim()).filter(s=>s&&!existing.has(s)))];
    if(!prompts.length || prompts.some(p=>p.length>16000) || prompts.length+$('Cases').childElementCount>200){
      $('PasteError').textContent='Add unique prompts under 16,000 characters, up to 200 total cases.';
      return;
    }
    for(const prompt of prompts)addCase({prompt});
    $('Paste').close();
  };
  $('Examples').onclick=()=>{
    const existing=suite().cases.map(c=>c.prompt);
    for(const prompt of examples)if(!existing.includes(prompt))addCase({prompt});
  };
  $('Suites').onchange=()=>attempt(async()=>{if($('Suites').value)await load(await api('get',{name:$('Suites').value}));});
  $('Save').onclick=()=>attempt(async()=>{
    const s=suite();
    if(state.suites.includes(s.name.trim())&&!await confirmAction('Replace saved suite?',[s.name],'Replace'))return;
    const saved=await api('save',s);await refresh();$('Suites').value=saved.name;$('Status').textContent='Saved locally.';
  });
  $('Review').onclick=()=>attempt(async()=>{

    const s=suite(),p=await api('preview',s);
    const ok=await confirmAction('Run live benchmark?',[
      p.total+' executions · Test '+p.model+' · up to '+p.rounds+' LLM rounds each · '+p.maxTokens+' output tokens per round.',
      ...p.servers.map(x=>label(x)+' · '+x.count+' tools · '+x.approvals+' require approval'),
      (s.readOnly?'Only tools marked read-only.':'Includes tools that may write or change data.')+' Auto-run permissions apply. This sends prompts, schemas and results to your configured provider and calls real servers.',
      'Test · '+p.testUrl+' · '+usd(p.testEstimate),
      ...(p.judgeCalls?[p.judgeCalls+' judge requests · '+p.judgeModel+' · '+usd(p.judgeEstimate)+' · '+p.judgeUrl+' receives answers and references.']:[]),
      'Estimated '+fmt(p.input)+' input and '+fmt(p.output)+' output tokens · '+(p.estimate==null?'Total unavailable until both prices are set for each model.':usd(p.estimate)),
      'Assumes two rounds, 1,500 tool tokens and 500 output tokens per execution. Actual usage may be higher. Reports retain raw traces locally until deleted.'
    ],'Run benchmark');
    if(!ok)return;
    $('Review').disabled=true;
    try{const job=await api('start',{suite:s,confirm:p.key});activeId=job.id;document.getElementById('benchPanel').scrollTop=0;await poll();}
    finally{$('Review').disabled=!!activeId;}
  });
  $('Stop').onclick=()=>attempt(async()=>{await api('stop',{id:activeId});await poll();});
  $('Runs').onchange=()=>attempt(read);
  $('Reuse').onclick=()=>attempt(()=>load(report.suite));
  $('Delete').onclick=()=>attempt(async()=>{
    const id=report.id;
    if(await confirmAction('Delete this report?',[report.name,'This removes the report and benchmark traces. Traffic in History follows its own retention.'],'Delete')){
      await api('delete',{id});await refresh();await read();
    }
  });
  $('Export').onclick=()=>{
    const link=el('a'),url=URL.createObjectURL(new Blob([shareJSON(report,2)],{type:'application/json'}));
    link.href=url;link.download='benchmark-'+report.id+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  return ()=>attempt(async()=>{await refresh();if(tab==='reports')await read();});
}
