import {styleButton} from './ui.js';
import {modelChoice} from './providers.js';
import {shareJSON} from './share.js';
const $=id=>document.getElementById(id);
function el(tag,text='') {
  const n=document.createElement(tag);
  n.textContent=text;
  return n;
}
function parse(text,label) {
  try { return JSON.parse(text); } catch { throw Error('Invalid JSON in '+label); }
}
function toolOptions(select,tools,prior) {
  select.replaceChildren(new Option('No tool expected',''));
  for (const tool of tools) select.add(new Option(tool.label,tool.name));
  if (prior && !tools.some(t=>t.name===prior)) select.add(new Option('Unavailable · '+prior,prior));
  select.value=prior || '';
}
function rates(key) {
  const input=$('evalInput'+key).value,output=$('evalOutput'+key).value;
  if (!input && !output) return;
  if (!input || !output) throw Error('Set both prices for '+key+'.');
  return {input:Number(input),output:Number(output)};
}
export function mountEvaluations(token) {
  const cases=$('evalCases'),message=$('evalStatus'),runs=$('evalRuns'),report=$('evalReport');
  const clearRates=key=>{$('evalInput'+key).value=$('evalOutput'+key).value='';};
  const a=modelChoice('evalA','A','evalModelA',null,()=>clearRates('A'));
  const b=modelChoice('evalB','B','evalModel',a,()=>clearRates('B'));
  let state,pending,timer,shown,serial=0;
  async function api(path,params={}) {
    const response=await fetch('/api/eval/'+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(params)});
    if (!response.ok) throw Error(await response.text());
    return response.json();
  }
  async function attempt(work) {
    message.textContent='';
    try { await work(); } catch(e) {message.textContent=e.message;}
  }
  function tab(results) {
    $('evalResults').hidden=!results;
    $('evalEditor').hidden=results;
    $('evalEdit').setAttribute('aria-pressed',String(!results));
    $('evalView').setAttribute('aria-pressed',String(results));
  }
  function addCase(c={prompt:'',expected:[]}) {
    const box=el('article');
    const prompt=el('textarea');
    prompt.rows=2; prompt.placeholder='Prompt to evaluate'; prompt.value=c.prompt;
    const remove=styleButton(el('button','Remove case'));
    remove.onclick=()=>box.remove();
    const expected=el('div');
    function addCall(call={}) {
      const row=el('div'); row.className='eval-controls';
      const select=el('select');select.setAttribute('aria-label','Expected tool');
      toolOptions(select,state.tools,call.tool);
      const args=el('input');args.placeholder='Exact arguments JSON · optional';
      args.value=call.arguments ? JSON.stringify(call.arguments) : '';
      const del=styleButton(el('button','Remove call'));del.onclick=()=>row.remove();
      row.append(select,args,del);
      row.read=()=>select.value ? {tool:select.value,arguments:args.value.trim() ? parse(args.value,'expected arguments') : undefined} : null;
      expected.append(row);
    }
    if (c.expected.length) c.expected.forEach(addCall); else addCall();
    const more=styleButton(el('button','＋ Expected call'));more.onclick=()=>addCall();
    const options=el('details');
    const answer=el('input');answer.placeholder='Answer must contain · optional';answer.value=c.answerIncludes || '';
    const mock=el('textarea');mock.rows=3;mock.value=JSON.stringify(c.mocks || {},null,2);
    const fill=styleButton(el('button','Insert expected tool IDs'));
    fill.onclick=()=>attempt(()=>{
      const map=new Map(Object.entries(parse(mock.value,'mock data')));
      for (const select of expected.querySelectorAll('select')) if (select.value && !map.has(select.value)) map.set(select.value,{ok:true});
      mock.value=JSON.stringify(Object.fromEntries(map),null,2);
    });
    options.append(el('summary','Answer check & mock data'),answer,el('p','Mock JSON by tool ID. Unspecified tools return {"ok":true}.'),fill,mock);
    const actions=el('div');
    actions.className='eval-case-actions';
    actions.append(more,remove);
    box.append(prompt,expected,actions,options);
    box.read=()=>({prompt:prompt.value,expected:[...expected.children].map(r=>r.read()).filter(Boolean),
      answerIncludes:answer.value,mocks:parse(mock.value,'mock data')});
    cases.append(box);
  }
  function loadSuite(s={name:'',cases:[]}) {
    $('evalName').value=s.name;
    cases.replaceChildren();
    s.cases.forEach(addCase);
    if (!s.cases.length) addCase();
    $('evalCompare').checked=!!s.variant;
    a.set(s.providerId,s.model);b.set(s.variant?.providerId,s.variant?.model);
    $('evalDescriptions').value=JSON.stringify(s.variant?.descriptions || {},null,2);
    for (const [key,r] of [['A',s.rates],['B',s.variant?.rates]]) {
      $('evalInput'+key).value=r?.input ?? '';
      $('evalOutput'+key).value=r?.output ?? '';
    }
    $('evalSettings').open=!!s.variant;
    tab(false);
  }
  function suite() {
    return {...a.read(),name:$('evalName').value.trim(),cases:[...cases.children].map(b=>b.read()),rates:rates('A'),
      variant:$('evalCompare').checked ? {...b.read(),
        descriptions:parse($('evalDescriptions').value,'description overrides'),rates:rates('B')} : undefined};
  }
  async function refresh() {
    clearTimeout(timer);
    const previous=state;
    state=await api('state');
    $('evalInfo').textContent=(state.model?'':'Choose a provider in Settings · ')+state.tools.length+' tools · '+(state.active ?
      state.active.done+' / '+state.active.total+' evaluations finished' : 'Each case starts with an empty chat.');
    $('evalRun').disabled=!!state.active;
    $('evalStop').hidden=!state.active;
    const select=$('evalSuites'),prior=select.value,run=runs.value;
    select.replaceChildren(new Option('Load suite…',''),...state.suites.map(name=>new Option(name,name)));
    select.value=state.suites.includes(prior) ? prior : '';
    runs.replaceChildren(...state.runs.map(r=>new Option(r.name+' · '+new Date(r.at).toLocaleString(),r.id)));
    if (state.runs.some(r=>r.id===run)) runs.value=run;
    if (JSON.stringify(previous?.tools)!==JSON.stringify(state.tools)) {
      toolOptions($('evalOverrideTool'),state.tools,$('evalOverrideTool').value);
      for (const field of cases.querySelectorAll('select')) toolOptions(field,state.tools,field.value);
    }
    if (state.active) timer=setTimeout(()=>attempt(async()=>{
      const id=state.active?.id;
      await refresh();
      if (!state.active && runs.value===id) await show();
    }),1200);
  }
  async function show() {
    const id=++serial;
    shown=null;
    report.textContent='No results yet.';
    if (!runs.value) return;
    const data=await api('read',{id:runs.value});
    if (id!==serial) return;
    shown=data;
    report.replaceChildren(el('p',data.status+' · '+data.results.length+'/'+data.total+' · '+data.toolCount+' tools '+(data.error || '')));
    const summary=el('div');summary.className='eval-summary';
    for (const v of data.variants) {
      const rows=data.results.filter(r=>r.variant===v.label),pass=rows.filter(r=>r.pass).length;
      const cost=rows.length && rows.every(r=>r.usd!=null) ? '$'+rows.reduce((s,r)=>s+r.usd,0).toFixed(6) : 'cost unavailable';
      const usage=rows.length && rows.every(r=>r.usage) ? rows.reduce((s,r)=>s+r.usage.total_tokens,0)+' tokens' : 'usage unavailable';
      const card=el('article');
      card.append(el('strong',v.label+' · '+v.model),el('h2',rows.length ? Math.round(pass*100/rows.length)+'% passed' : 'Waiting'),
        el('p',pass+'/'+rows.length+' · '+rows.reduce((s,r)=>s+r.duration,0)+' ms · '+usage+' · '+cost));
      summary.append(card);
    }
    report.append(summary);
    const groups=data.suite.cases.map(()=>[]);
    for (const row of data.results) groups[row.index].push(row);
    const change=rows=>rows.length!==2 ? 'Pending' : rows[0].pass===rows[1].pass ? 'Unchanged' : rows[1].pass ? 'Improved' : 'Regressed';
    const list=el('div');
    if (data.variants.length===2) {
      const filters=el('div');
      filters.className='metric-tabs';
      for (const label of ['All','Improved','Regressed','Unchanged','Pending']) {
        const count=groups.filter(rows=>label==='All' || label===change(rows)).length;
        const button=el('button',label+' · '+count);
        button.setAttribute('aria-pressed',String(label==='All'));
        button.onclick=()=>{
          for(const item of filters.children) item.setAttribute('aria-pressed',String(item===button));
          for(const item of list.children) item.hidden=label!=='All' && label!==item.dataset.change;
        };
        filters.append(button);
      }
      report.append(filters);
    }
    report.append(list);
    for (const [index,c] of data.suite.cases.entries()) {
      const details=el('details'),rows=groups[index];
      details.dataset.change=change(rows);
      const names=items=>items.map(i=>i.tool).join(' → ') || 'No tool';
      details.append(el('summary',rows.map(r=>r.variant+' '+(r.pass?'✓':'✕')).join('  ')+' · '+c.prompt),
        el('p','Expected · '+names(c.expected)),el('pre',JSON.stringify(c.expected,null,2)));
      for (const r of rows) details.append(el('strong',r.variant+' · '+names(r.actual)+' · '+r.duration+' ms'),
        el('p',r.issues.join(' · ') || 'Passed'),el('pre',JSON.stringify(r.actual,null,2)),el('p',r.answer));
      list.append(details);
    }
  }
  $('evalOpen').onclick=()=>attempt(async()=>{
    const first=!state;
    await refresh();
    if(first) loadSuite();
    if(state.active || !$('evalResults').hidden) {tab(true);await show();}
  });
  $('evalNew').onclick=()=>{ $('evalSuites').value='';loadSuite(); };
  $('evalAdd').onclick=()=>addCase();
  $('evalEdit').onclick=()=>tab(false);
  $('evalView').onclick=()=>attempt(async()=>{tab(true);await refresh();await show();});
  $('evalOverride').onclick=()=>attempt(()=>{
    const key=$('evalOverrideTool').value;
    if (!key) throw Error('Choose a tool first.');
    const box=$('evalDescriptions'),data=parse(box.value,'descriptions');
    box.value=JSON.stringify({[key]:'',...data},null,2);
  });
  $('evalSuites').onchange=event=>attempt(async()=>{if(event.target.value) loadSuite(await api('get',{name:event.target.value}));});
  $('evalSave').onclick=()=>attempt(async()=>{
    const data=suite();
    if (state.suites.includes(data.name) && $('evalSuites').value!==data.name &&
        !confirm('Replace saved suite “'+data.name+'”?')) return;
    const saved=await api('save',data);
    await refresh();$('evalSuites').value=saved.name;message.textContent='Saved locally.';
  });
  $('evalRun').onclick=()=>attempt(()=>{
    pending=suite();
    if (!pending.name || !pending.cases.length || pending.cases.some(c=>!c.prompt.trim())) throw Error('Enter a suite name and a prompt for each case.');
    const n=pending.cases.length*(pending.variant ? 2 : 1);
    const choices=pending.variant?[a,b]:[a];
    if(choices.some(x=>!x.current()||!x.model()))throw Error('Choose a provider and model first. Manage providers in Settings.');
    const limit=choices.reduce((sum,x)=>sum+(x.current().maxRounds||6),0)*pending.cases.length;
    $('evalEstimate').textContent=n+' evaluations · up to '+limit+' model requests · '+choices.map(x=>x.current().name+' / '+x.model()+' ('+x.current().baseUrl+')').join(' vs ');
    $('evalConfirm').showModal();
  });
  $('evalCancel').onclick=()=>$('evalConfirm').close();
  $('evalStart').onclick=()=>attempt(async()=>{
    $('evalConfirm').close();
    const job=await api('start',pending);
    await refresh();runs.value=job.id;tab(true);await show();
  });
  $('evalStop').onclick=()=>attempt(async()=>{await api('stop');await refresh();await show();});
  runs.onchange=()=>attempt(show);
  $('evalExport').onclick=()=>{
    if(!shown) return;
    if (!confirm('Export prompts, mock data, responses and arguments? Review the JSON for sensitive information before sharing.')) return;
    const link=el('a');
    link.download='evaluation.json';
    link.href=URL.createObjectURL(new Blob([shareJSON(shown,2)],{type:'application/json'}));
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),10000);
  };
}
