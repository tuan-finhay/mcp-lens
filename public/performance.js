import {openPayloadReader} from './playground.js';

const $=id=>document.getElementById(id);
const fmt=n=>n.toLocaleString('en-US',{maximumFractionDigits:1});
const pct=(n,d)=>d ? fmt(100*n/d)+'%' : '—';
const bytes=n=>n>=1024 ? fmt(n/1024)+' KB' : fmt(n)+' B';
function el(tag,text='') {
  const node=document.createElement(tag);
  node.textContent=text;
  return node;
}
const reports={
  latency:{
    columns:['Success','Errors','P50','P95','P99','Slowest'],
    hint:'Nearest-rank latency in ms. Select a percentile to inspect its call, or an error rate for the latest failure.',
    cells:r=>[[pct(r.calls-r.errors,r.calls),r.calls>r.errors && 'success'],[r.errors+' · '+pct(r.errors,r.calls),r.latest],
      ...['p50','p95','p99','max'].map(k=>[fmt(r[k].duration)+' ms',r[k]])]
  },
  payload:{
    columns:['Avg request','Avg response','Avg tokens','Total tokens'],
    hint:'Average JSON-RPC sizes in UTF-8. Tokens approximate arguments + result or error at 4 bytes/token. Select a metric for its largest sample.',
    cells:r=>[[bytes(r.req/r.calls),r.reqRef,'request'],[bytes(r.res/r.calls),r.resRef],
      [fmt(r.tokens/r.calls),r.tokensRef],[fmt(r.tokens),r.tokensRef]]
  },
  behavior:{
    columns:['Repeats','Empty results','Agent calls','Chats','Calls / chat'],
    hint:'Repeats share arguments in a turn or traffic session. Empty means successful with no usable content or structured data. Calls/chat counts linked Playground chats using this tool.',
    cells:r=>[[r.duplicates,r.repeat],[r.empty,r.emptyRef],[r.agentCalls,r.agentCalls && 'agent'],[r.conversations,r.agentCalls && 'agent'],
      [r.conversations ? fmt(r.agentCalls/r.conversations) : '—',r.agentCalls && 'agent']]
  }
};
export function mountPerformance(token,showLive) {
  let data=[],mode='latency',revision=0;
  const server=$('metricServer'),status=$('metricStatus'),order=$('metricOrder');
  async function api(path,input) {
    const response=await fetch('/api/performance'+path,{method:'POST',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(input)});
    if (!response.ok) throw Error(await response.text());
    return response.json();
  }
  async function inspect(ref,side='response') {
    if (showLive(ref.rid,side)) return;
    try {
      const entry=await api('/inspect',ref);
      openPayloadReader(entry.tool+' · '+entry.server+' · '+entry.duration+' ms',entry.request,entry.response ?? entry.transportError,side);
    } catch (error) {status.textContent=error.message;}
  }
  const dialog=$('metricSamples');
  let sampleRevision=0;
  async function samples({server,tool},scope,page=0) {
    const current=++sampleRevision;
    const title={all:'All calls',success:'Successful calls',agent:'Agent calls'}[scope];
    $('sampleHeading').textContent=[title,tool,server].join(' · ');
    const body=$('sampleRows'),message=$('sampleStatus');
    const back=$('sampleBack'),next=$('sampleMore');
    back.disabled=next.disabled=true;
    body.replaceChildren();
    message.textContent='Loading…';
    if (!dialog.open) dialog.showModal();
    try {
      const {rows,more}=await api('/samples',{server,tool,scope,page,hours:Number($('metricRange').value)});
      if (current!==sampleRevision || !dialog.open) return;
      for (const ref of rows) {
        const tr=el('tr'),time=el('td'),action=el('button',new Date(ref.at).toLocaleString());
        action.onclick=()=>{dialog.close();inspect(ref);};
        time.append(action);
        tr.append(time,el('td',ref.failure || 'Success'),el('td',ref.chat || '—'),
          el('td',fmt(ref.duration)+' ms'),el('td',bytes(ref.req)),el('td',bytes(ref.res)),el('td',fmt(ref.tokens)));
        body.append(tr);
      }
      body.closest('.metric-table').scrollTop=0;
      message.textContent=rows.length ? 'Page '+(page+1)+' · Select a time to inspect' : 'No calls left in range.';
      back.disabled=!page;
      next.disabled=!more;
      back.onclick=()=>samples({server,tool},scope,page-1);
      next.onclick=()=>samples({server,tool},scope,page+1);
    } catch (error) {if (current===sampleRevision) message.textContent=error.message;}
  }
  function render() {
    const q=$('metricQuery').value.toLowerCase().trim();
    const rows=data.filter(r=>(!server.value || r.server===server.value) && r.tool.toLowerCase().includes(q));
    const score=r=>order.value==='rate' ? r.errors/r.calls : order.value==='res' ? r.res/r.calls :
      r[order.value]?.duration ?? r[order.value];
    rows.sort((a,b)=>score(b)-score(a));
    const total=k=>rows.reduce((sum,r)=>sum+r[k],0);
    const summary=$('metricSummary');
    summary.replaceChildren();
    for (const [name,value] of [['Calls',fmt(total('calls'))],['Error rate',pct(total('errors'),total('calls'))],
      ['Response data',bytes(total('res'))],['Est. tokens',fmt(total('tokens'))]]) {
      const card=el('div',name);
      card.append(el('strong',value));
      summary.append(card);
    }
    status.textContent=rows.length ? '' : 'No completed calls match this view. Try another range or filter.';
    const report=reports[mode];
    for (const button of document.querySelectorAll('[data-report]'))
      button.setAttribute('aria-pressed',String(button.dataset.report===mode));
    $('metricLegend').textContent=report.hint;
    const head=el('tr');
    for (const title of ['Tool / Server','Calls',...report.columns]) head.append(el('th',title));
    $('metricHeader').replaceChildren(head);
    const body=$('metricRows');
    body.replaceChildren();
    for (const row of rows) {
      const tr=el('tr'),name=el('td',row.tool);
      name.append(el('small',row.server));
      tr.append(name);
      for (const [text,ref,side] of [[row.calls,'all'],...report.cells(row)]) {
        const td=el('td');
        if (ref) {
          const action=el('button',text);
          if (typeof ref==='string') {
            action.dataset.scope=ref;
            action.title='Browse matching calls';
            action.onclick=()=>samples(row,ref);
          } else {
            action.className='sample-direct';
            action.title=[ref.failure,'Inspect call',new Date(ref.at).toLocaleString()].filter(Boolean).join(' · ');
            action.onclick=()=>inspect(ref,side);
          }
          td.append(action);
        } else td.textContent=text;
        tr.append(td);
      }
      body.append(tr);
    }
  }
  async function load() {
    const id=++revision;
    status.textContent='Loading metrics…';
    try {
      const next=await api('',{hours:Number($('metricRange').value)});
      if (id!==revision) return;
      data=next;
      const prior=server.value;
      server.replaceChildren(new Option('All servers',''),...Array.from(new Set(data.map(r=>r.server)),name=>new Option(name,name)));
      server.value=data.some(r=>r.server===prior) ? prior : '';
      render();
    } catch (error) {if (id===revision) status.textContent=error.message;}
  }
  for (const button of document.querySelectorAll('[data-report]')) button.onclick=()=>{mode=button.dataset.report;render();};
  $('performanceOpen').onclick=$('metricRefresh').onclick=$('metricRange').onchange=load;
  $('metricQuery').oninput=server.onchange=order.onchange=render;
}
