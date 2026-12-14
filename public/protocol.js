import {styleButton} from './ui.js';
function el(tag,text='',cls='') {
  const node=document.createElement(tag);
  node.textContent=text;
  node.className=cls;
  return node;
}
export async function showProtocol(token,input,entries,inspect) {
  const dialog=el('dialog','','protocol');
  dialog.setAttribute('aria-label','Protocol validator');
  const header=el('div','','modal-head'),close=styleButton(el('button','Close'));
  header.append(el('h2','MCP Protocol Validator'),close);
  const content=el('div','Checking captured traffic…');
  dialog.append(header,content);
  document.body.append(dialog);
  close.onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
  try {
    const response=await fetch('/api/protocol',{method:'POST',headers:{Authorization:'Bearer '+token,
      'Content-Type':'application/json'},body:JSON.stringify(input)});
    if (!response.ok) throw Error(await response.text());
    const {sessions,findings,counts,defaults,ids}=await response.json();
    const map=new Map(entries.map(e=>[e.id,e]));
    content.replaceChildren();
    for (const s of sessions) {
      const info=el('div','','protocol-info');
      info.append(el('strong',(s.server || 'Capture')+' · '+s.count+' records · '+s.tools+' tools'),
        el('p','Requested '+(s.requested || 'unknown')+' → negotiated '+(s.version || 'unknown')+
          ' · initialized notification '+(s.initialized?'observed':'not observed')),
        el('p','Server capabilities · '+(s.capabilities.join(', ') || 'none observed')));
      content.append(info);
    }
    if (sessions.some(s=>s.version>='2025-03-26')) {
      content.append(el('p','Annotation defaults where supported · '+Object.entries(defaults).map(([k,v])=>k+' = '+v).join(' · ')));
    }
    content.append(el('p','Errors flag required rules, warnings flag recommendations, suggestions are Lens checks. Transport, JSON-RPC and tool failures are counted separately. Partial captures may lack context.'));
    const filters=el('div','','metric-tabs'),list=el('div');
    for (const [level,n] of [['All',Object.values(counts).reduce((a,b)=>a+b,0)],...Object.entries(counts)]) {
      const btn=el('button',level+' · '+n);
      btn.setAttribute('aria-pressed',String(level==='All'));
      btn.onclick=()=>{
        for(const b of filters.children) b.setAttribute('aria-pressed',String(b===btn));
        for(const row of list.children) row.hidden=level!=='All' && row.dataset.level!==level;
      };
      filters.append(btn);
    }
    content.append(filters,list);
    if (Object.values(counts).reduce((a,b)=>a+b,0)>findings.length) content.append(el('p','Showing the first 500 findings.'));
    if (!findings.length) content.append(el('p','No findings in the checks performed.'));
    for (const f of findings) {
      const row=el('article'),label=el('strong',f.level);
      row.dataset.level=f.level;
      const e=ids ? map.get(ids[f.index]) : entries[f.index];
      row.append(label,el('span',f.message));
      const action=el('button','#'+(f.index+1)+' · '+f.method);
      action.disabled=!e;
      action.onclick=()=>inspect(f.method,e.request,e.response ?? e.transportError,e.response?'response':'request');
      row.append(action);
      if (f.url) {
        const link=el('a','MCP spec ↗');link.href=f.url;link.target='_blank';link.rel='noopener noreferrer';
        row.append(link);
      }
      list.append(row);
    }
  } catch(error) {content.textContent=error.message;}
}
