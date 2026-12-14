import {styleButton} from './ui.js';
import {providerPanel} from './providers.js';
import {replayButton} from './replay.js';
import {showProtocol} from './protocol.js';
import {openPayloadReader} from './playground.js';
const $=id=>document.getElementById(id);
function el(tag,text='',cls='') {
  const node=document.createElement(tag);
  node.className=cls;
  node.textContent=text;
  return node;
}
function button(text,fn) {
  const node=styleButton(el('button',text));
  node.onclick=fn;
  return node;
}
const pages={
  overview:['Monitor','Overview','Local activity over the last 24 hours. Imported sessions are excluded from usage and latency.'],
  replay:['Develop','Replay & compare','Select a captured tool call to edit arguments, replay or save a regression case.'],
  validator:['Analyze','Protocol validator','Validate a traffic session offline against its negotiated MCP version.'],
  usage:['Analyze','Token usage','Provider-reported usage by model across local Playground sessions, including connection tests. Excludes evaluations and imports.'],
  settings:['Workspace','Settings','Manage LLM providers, connections and local storage.']
};
const fmt=n=>Number(n).toLocaleString('en-US');
function cards(values) {
  const box=el('div','','opt-cards');
  for (const [label,value] of values) {
    const card=el('div',label);card.append(el('strong',value));box.append(card);
  }
  return box;
}
function line(title,detail,action) {
  const row=el('div','','workspace-row'),text=el('div');
  text.append(el('strong',title),el('p',detail));row.append(text);
  if(action) row.append(action);
  return row;
}
export function mountWorkspace(token) {
  const controls=$('workspaceControls'),body=$('workspaceBody');
  let page,revision=0,offset=0,query='',hours=168,timer;
  async function post(path,data={}) {
    const r=await fetch('/api/'+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)});
    if(!r.ok) throw Error(await r.text());
    return r.json();
  }
  async function load() {
    const id=++revision;
    const panel=el('div');
    body.textContent='Loading…';
    try {
      if (page==='settings') {
        const history=await post('history/list?page=0');
        panel.append(
          await providerPanel(),
          line('MCP connections & permissions','Manage servers, agent access and approval policies.',button('Direct client',()=>$('directClientButton').click())),
          line('History storage',[(history.storage.used/1048576).toFixed(2)+' MiB saved',history.days?history.days+' days':'No age limit',history.mib?history.mib+' MiB limit':'No size limit'].join(' · '),button('Retention',()=>{
            $('historyOpen').click();if ($('historyList').hidden) $('retentionToggle').click();
          })),
          line('Connection guide','Configure a proxy or try the local demo.',button('Open guide',()=>$('setupButton').click()))
        );
      } else if (page==='overview') {
        const [servers,groups,usage]=await Promise.all([fetch('/api/client/list').then(r=>r.json()),post('performance',{hours:24}),post('usage',{hours:24})]);
        const total=field=>groups.reduce((sum,t)=>sum+t[field],0);
        panel.append(cards([['Connected servers',servers.filter(t=>t.state==='connected').length],['Tool calls',fmt(total('calls'))],
          ['Failed calls',fmt(total('errors'))],['Reported LLM tokens',fmt(usage.reduce((s,u)=>s+u.input+u.output,0))]]));
        panel.append(el('h2','MCP servers'));
        for (const s of servers) panel.append(line(s.label+' #'+(s.id+1),s.state,button('Open',()=>{
          $('directClientButton').click();
          const select=$('serverSelect');
          if ([...select.options].some(o=>o.value===String(s.id))) {
            select.value=String(s.id);select.dispatchEvent(new Event('change'));
          }
        })));
        panel.append(el('h2','Highest P95 latency'));
        if (!groups.length) panel.append(el('p','No completed tool calls in this window.'));
        for (const g of groups.sort((a,b)=>b.p95.duration-a.p95.duration).slice(0,5))
          panel.append(line(g.tool,g.server+' · '+g.calls+' calls · '+g.errors+' errors',el('strong',fmt(g.p95.duration)+' ms')));
        panel.append(button('All metrics',()=>$('performanceOpen').click()));
      } else if (page==='usage') {
        const rows=await post('usage',{hours});
        const total=k=>rows.reduce((s,u)=>s+(u[k] || 0),0);
        panel.append(cards([['Input tokens',fmt(total('input'))],['Output tokens',fmt(total('output'))],
          ['Turns reporting usage',total('reported')+' / '+total('turns')],['Estimated cost · priced turns only',total('priced')?'$'+total('cost').toFixed(6):'Unavailable']]));
        panel.append(el('h2','Models'));
        if(!rows.length) panel.append(el('p','No local turns for this period.'));
        for (const r of rows) panel.append(line(r.model,fmt(r.input)+' input · '+fmt(r.output)+' output · '+r.sessions+' sessions · '+r.reported+'/'+r.turns+' turns with usage · '+r.priced+' priced',
          el('strong',r.priced?'$'+r.cost.toFixed(6):'—')));
        panel.append(button('Tool token estimates',()=>$('optimizerOpen').click()));
      } else {
        const replay=page==='replay';
        const data=await post('history/list?page='+offset,{trafficOnly:true,callsOnly:replay,q:query});
        if (!data.sessions.length) panel.append(el('p','No matching traffic sessions.'));
        for (const s of data.sessions) {
          const samples=el('div','','workspace-samples');
          const open=button(replay?'Show calls':'Validate session',async()=>{
            if (samples.childElementCount) {samples.hidden=!samples.hidden;open.textContent=samples.hidden?'Show calls':'Hide calls';return;}
            open.disabled=true;
            try {
              const session=await post('history/read?id='+s.id);
              if (!replay) return showProtocol(token,{sessionId:s.id},session.items,openPayloadReader);
              open.textContent='Hide calls';
              const items=session.items.filter(e=>e.request?.method==='tools/call').reverse();
              let index=0;
              function chunk(){
                for(const item of items.slice(index,index+50)) samples.append(line(item.request.params?.name || 'Unknown tool',
                  item.status+' · '+new Date(item.timestamp).toLocaleString(),replayButton(item,token)));
                index+=50;
                if(index<items.length) samples.append(button('More',e=>{e.target.remove();chunk();}));
              }
              chunk();
            } catch(e) {samples.textContent=e.message;}
            finally {open.disabled=false;}
          });
          panel.append(line(s.title,[s.imported?'Imported':'Local',new Date(s.updated).toLocaleString(),s.total+' records'].join(' · '),open),samples);
        }
        if (offset) panel.append(button('Previous',()=>{offset--;load();}));
        if (data.more) panel.append(button('Next',()=>{offset++;load();}));
      }
      if(id===revision) body.replaceChildren(panel);
    } catch(error) {if(id===revision)body.textContent=error.message;}
  }
  for(const link of document.querySelectorAll('.lens-sidebar__item[data-page]')) link.onclick=()=>{
    clearTimeout(timer);page=link.dataset.page;
    const [label,title,hint]=pages[page];
    $('workspaceLabel').textContent=label.toUpperCase();$('workspaceTitle').textContent=title;$('workspaceHint').textContent=hint;
    controls.replaceChildren();offset=0;query='';
    if (page==='usage') {
      const range=el('select');range.setAttribute('aria-label','Usage range');
      for (const [value,name] of [[24,'Last 24 hours'],[168,'Last 7 days'],[720,'Last 30 days'],[0,'All history']]) range.add(new Option(name,value));
      range.value=String(hours);range.onchange=()=>{hours=Number(range.value);load();};
      controls.append(range);
    }
    if (['replay','validator'].includes(page)) {
      const input=el('input');input.type='search';input.placeholder='Search traffic sessions…';
      input.oninput=()=>{clearTimeout(timer);query=input.value;offset=0;timer=setTimeout(load,300);};
      controls.append(input);
    }
    load();
  };
  $('workspaceReload').onclick=load;
}
