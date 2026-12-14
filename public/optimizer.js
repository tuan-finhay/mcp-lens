import {openPayloadReader} from './playground.js';
import {annotationDefaults} from './tool-policy.js';

const $=id=>document.getElementById(id);
const fmt=n=>n.toLocaleString('en-US');
function node(tag,text='') {
  const element=document.createElement(tag);
  element.textContent=text;
  return element;
}
function cards(box,values) {
  box.className='opt-cards';
  box.replaceChildren(...values.map(([label,value])=>{
    const card=node('div',label);
    card.append(node('strong',value));
    return card;
  }));
}
function fields(box,label,data) {
  if (!data.length) return;
  const section=node('details');
  section.open=label==='Result fields';
  section.append(node('summary',label+' · estimated tokens'));
  const total=data.reduce((sum,d)=>sum+d.bytes,0);
  for (const field of data) {
    const row=node('div'),bar=node('progress');
    bar.max=total || 1;
    bar.value=field.bytes;
    row.append(node('code',field.key),bar,node('span',fmt(field.tokens)));
    section.append(row);
  }
  box.append(section);
}
export function mountOptimizer(token) {
  const list=$('optList'), report=$('optReport'), status=$('optStatus'), server=$('optServer');
  let catalog=[],selected,serial=0,loadId=0;
  async function api(path,data={}) {
    const res=await fetch('/api/'+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)});
    if (!res.ok) throw Error(await res.text());
    return res.json();
  }
  function render(data) {
    const {tool,review,analysis,samples,sample,version}=data;
    $('optSchema').hidden=false;
    $('optSchema').onclick=()=>openPayloadReader(tool.name,tool,undefined,'request');
    report.replaceChildren(node('small',selected.serverLabel+' · MCP '+(version || 'unknown')+' · '+fmt(selected.tokens)+' est. definition tokens'),
      node('p',tool.description || 'No description supplied.'));
    const notes=(label,items)=>{
      if (!items.length) return;
      const ul=node('ul');
      for (const text of items) ul.append(node('li',text));
      report.append(node('h3',label),ul);
    };
    notes('Warnings',review.warnings);
    notes('Schema & description suggestions',review.suggestions);
    notes('Possible overlap · similar names or descriptions',review.overlap);
    const hints=node('details');
    hints.append(node('summary','Tool annotations'));
    const supported=version && version>='2025-03-26';
    for (const [key,fallback] of Object.entries(annotationDefaults)) {
      const declared=Object.hasOwn(tool.annotations || {},key);
      const value=declared ? String(tool.annotations[key])+' · declared' : supported ? fallback+' · default' : 'Not declared';
      hints.append(node('p',key+' · '+value));
    }
    report.append(hints,node('h3','Captured sample'));
    if (!analysis) {
      report.append(node('p','No completed calls for this tool in local traffic.'));
      return;
    }
    const select=node('select');
    select.setAttribute('aria-label','Captured sample');
    for (const s of samples) select.append(new Option(new Date(s.at).toLocaleString()+' · '+s.duration+' ms · '+(s.failure || 'Success'),s.rid));
    select.value=sample.rid;
    select.onchange=()=>inspect(selected,select.value);
    const inspectButton=node('button','Inspect payload');
    inspectButton.onclick=async()=>{
      try {
        const item=await api('performance/inspect',sample);
        openPayloadReader(tool.name,item.request,item.response ?? item.transportError,'response');
      } catch(e) {status.textContent=e.message;}
    };
    const controls=node('div');
    controls.className='metric-filters';
    controls.append(select,inspectButton);
    const stats=node('div');
    cards(stats,[['Arguments',fmt(analysis.arguments)+' tok'],['Result',fmt(analysis.response)+' tok'],['Result size',fmt(analysis.bytes)+' B']]);
    report.append(controls,node('p','Latest 30 calls matching '+data.server+' and tool name. Checked against the current schema.'),stats,
      node('p','Output schema · '+analysis.validation));
    notes('Sample findings',analysis.findings);
    fields(report,'Result fields',analysis.fields);
    fields(report,'Nested values by path',analysis.paths);
    fields(report,'Response envelope',analysis.envelope);
    fields(report,'Arguments',analysis.inputs);
    report.append(node('small','Up to 50 largest fields per view. Estimates use 4 UTF-8 bytes per token. Nested views overlap.'));
  }
  async function inspect(entry,rid) {
    const id=++serial;
    selected=entry;
    $('optSchema').hidden=true;
    $('optName').textContent=entry?.name || 'Choose a tool';
    for (const row of list.children) row.setAttribute('aria-pressed',String(row.dataset.index===String(entry?.index)));
    report.textContent=entry ? 'Analyzing…' : 'No matching tools.';
    if (!entry) return;
    try {
      const {serverId,name,session}=entry;
      const data=await api('optimizer/tool',{serverId,name,session,rid});
      if (id===serial) render(data);
    } catch(e) {if (id===serial) report.textContent=e.message;}
  }
  let timer;
  function filter({reload=false}={}) {
    // A catalog response may already include the current query before debounce fires.
    clearTimeout(timer);
    const q=$('optQuery').value.trim().toLowerCase(),sort=$('optSort').value;
    const tools=catalog.filter(t=>(!server.value || String(t.serverId)===server.value) &&
      (sort!=='agent' || t.enabled) && (t.name+' '+(t.description || '')).toLowerCase().includes(q));
    tools.sort((a,b)=>sort==='name' ? a.name.localeCompare(b.name) : b.tokens-a.tokens);
    $('optCount').textContent=tools.length+' tools · ≈ '+fmt(tools.reduce((sum,t)=>sum+t.tokens,0))+' tokens';
    list.replaceChildren();
    for (const t of tools) {
      const row=node('button');
      row.dataset.index=t.index;
      row.setAttribute('aria-pressed',String(t===selected));
      row.className='history-row';
      row.append(node('strong',t.name),node('span',t.serverLabel+' · '+fmt(t.tokens)+' tok'+(t.enabled?' · Agent':'')));
      row.onclick=()=>inspect(t);
      list.append(row);
    }
    list.scrollTop=0;
    // Filtering the list must not reset a visible tool's captured sample.
    if (!tools.includes(selected)) inspect(tools[0]);
    else if (reload) inspect(selected);
  }
  async function load() {
    const id=++loadId;
    status.textContent='Reading connected tools…';
    try {
      const data=await api('optimizer');
      if (id!==loadId) return;
      catalog=data.entries.map((t,index)=>({...t,index}));
      selected=catalog.find(t=>t.serverId===selected?.serverId && t.name===selected?.name);
      status.textContent=!catalog.length ? 'Connect an MCP server in Direct client to analyze its tools.' :
        data.overLimit ? 'Agent selection exceeds the 128-tool or 1 MiB limit.' : '';
      const active=catalog.filter(t=>t.enabled).length;
      cards($('optBudget'),[['Connected tools',catalog.length],['Full catalog · est. tokens',fmt(data.all)],
        ['Available to agent',active],['Per model request · est. tokens',fmt(data.selected)]]);
      const prior=server.value;
      server.replaceChildren(new Option('All servers',''));
      for (const [id,name] of new Map(catalog.map(t=>[t.serverId,t.serverLabel]))) server.append(new Option(name+' #'+(id+1),id));
      server.value=catalog.some(t=>String(t.serverId)===prior) ? prior : '';
      filter({reload:true});
    } catch(e) {if(id===loadId) status.textContent=e.message;}
  }
  $('optimizerOpen').onclick=$('optRefresh').onclick=load;
  $('optQuery').oninput=()=>{ clearTimeout(timer); timer=setTimeout(filter,180); };
  server.onchange=$('optSort').onchange=()=>filter();
}
