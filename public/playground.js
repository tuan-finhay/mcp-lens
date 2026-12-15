import MarkdownIt from '/markdown-it.js';
import {styleButton} from './ui.js';
import {modelDiffRows,metrics} from './diff.js';
import {shareJSON} from './share.js';
import {costText,savingsText} from './cost.js';
import {openWaterfall,openRunInsights} from './waterfall.js';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const selectionKey = id => 'mcp-lens:tool-selection:v1:' + id;

// Model output is untrusted. Keep HTML literal and never fetch embedded media.
const markdown = new MarkdownIt({html:false, breaks:true, linkify:true});
markdown.validateLink = url => /^(?:https?:\/\/|mailto:)/i.test(url);
markdown.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
  tokens[index].attrSet('target','_blank');
  tokens[index].attrSet('rel','noopener noreferrer');
  return renderer.renderToken(tokens,index,options);
};
markdown.renderer.rules.image = (tokens,index) => markdown.utils.escapeHtml(tokens[index].content);
markdown.renderer.rules.table_open = () => '<div class="pg-table"><table>';
markdown.renderer.rules.table_close = () => '</table></div>';

// The page's CSP disallows inline styles, including table alignment.
for(const type of ['th_open','td_open']){
  markdown.renderer.rules[type]=(tokens,index)=>{
    const tag=tokens[index].tag;
    const align=tokens[index].attrGet('style')?.split(':')[1];
    return ['center','right'].includes(align) ? `<${tag} class="align-${align}">` : `<${tag}>`;
  };
}

export function renderAnswer(body,text) {
  try { body.innerHTML=markdown.render(text); }
  catch { body.textContent=text; }
}

function chatTurn(run) {
  const user = document.createElement('article');
  user.className = 'pg-bubble user';
  user.innerHTML = `<small>${run.kind==='connection_test'?'Connection test':'You'}</small><div>${esc(run.prompt)}</div>`;
  const assistant = document.createElement('article');
  assistant.className = 'pg-bubble assistant';
  assistant.innerHTML = '<small><i class="ri-robot-2-line" aria-hidden="true"></i><strong>Agent</strong><span></span></small><div class="pg-markdown"></div><p class="pg-run-error"></p><p class="pg-notice"></p>';
  const [header,body,error,notice] = assistant.children;
  const label = header.querySelector('span');
  let previous;
  return {user,assistant,update(current) {
    const title = current.model+' · '+current.status;
    if(label.textContent!==title) label.textContent=title;
    const text = current.answer || (['running','approval_required'].includes(current.status)?'Working…':'');
    if(previous!==text){
      renderAnswer(body,text);
      previous=text;
    }
    for(const [node,value] of [[error,current.error],[notice,current.notice]]){
      node.hidden=!value;
      if(node.textContent!==(value||''))node.textContent=value||'';
    }
  }};
}

export function clearToolSelection(id) {
  localStorage.removeItem(selectionKey(id));
}

import {modelChoice} from './providers.js';
export function mountPlayground({token}){
  let state={runs:[],revision:0},runId,stepId,detail,detailStatus,detailRound,tab='request',timer,fetching=false,pending=false;
  const main=document.querySelector('main');
  async function api(path,data){const r=await fetch(`/api/playground/${path}`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(data||{})});if(!r.ok)throw Error(await r.text());return r.json();}
  async function attempt(work){$('pgError').textContent='';try{return await work();}catch(e){$('pgError').textContent=e.message;}}
  const selectedRun=()=>state.runs.find(r=>r.id===runId);
  function show(){refresh(true);loadTools();}
  $('playgroundButton').onclick=show;
  $('pgConnectMcp').onclick=()=>{$('directClientButton').click();};
  async function loadTools() {
    await attempt(async () => {
      const response = await fetch('/api/playground/tools');
      if (!response.ok) throw Error('Could not load MCP permissions.');
      const catalog = await response.json();
      $('pgMcp').textContent = catalog.tools.length + ' tools available' + (catalog.name ? ' · ' + catalog.name : '');
    });
  }
  const choice=modelChoice('pgChoice','Chat','pgModelOverride');
  $('pgSettingsButton').onclick=()=>$('settingsOpen').click();
  $('pgComposer').onsubmit=e=>{e.preventDefault();attempt(async()=>{if(pending||state.activeId)return;pending=true;try{const result=await api('run',{...choice.read(),prompt:$('pgPrompt').value,debug:$('pgDebug').checked});runId=result.id;stepId=null;detail=null;$('pgPrompt').value='';await refresh(true);}finally{pending=false;}});};
  $('pgPrompt').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('pgComposer').requestSubmit();}};
  const send=$('pgSend');
  send.onclick=event=>{
    if(!state.activeId)return;
    event.preventDefault();
    attempt(async()=>{
      send.disabled=true;
      try{await api('stop');await refresh(true);}
      finally{send.disabled=false;}
    });
  };
  function updateComposer(active){
    send.type=active?'button':'submit';
    send.querySelector('i').className=active?'ri-stop-line':'ri-arrow-up-line';
    send.title=active?'Stop':'Send';
    send.setAttribute('aria-label',send.title);
    if(active)send.dataset.status='destruction';
    else delete send.dataset.status;
  }
  $('pgNew').onclick=()=>attempt(async()=>{await api('clear');runId=null;stepId=null;detail=null;await refresh(true);});
  function withTrace(open){
    return attempt(async()=>{
      const id=runId;
      const r=await fetch('/api/playground/run?id='+encodeURIComponent(id));
      if (!r.ok) throw Error(await r.text());
      const run=await r.json();
      if(id===runId)open(run);
    });
  }
  $('pgWaterfall').onclick=()=>withTrace(run=>openWaterfall(run,openPayloadReader));
  $('pgInsights').onclick=()=>withTrace(run=>openRunInsights(run,(index,side)=>{
    if(run.id!==runId)return;
    stepId=run.steps[index].id;
    tab=side;
    detail=null;
    detailStatus=undefined;
    render();
    const row=$('pgSteps').querySelector('.selected');
    row?.focus({preventScroll:true});
    row?.scrollIntoView({block:'center'});
    if(innerWidth<=1100)$('pgStepMeta').scrollIntoView({block:'center'});
  }));
  $('pgRunSelect').onchange=()=>{runId=$('pgRunSelect').value;stepId=null;detail=null;render();};
  function nextRound(run,id) {
    const index=run?.steps.findIndex(s=>s.id===id);
    if (!(index>=0) || run.steps[index].type!=='mcp') return;
    return run.steps.slice(index+1).find(s=>s.type==='llm')?.requestStartedAt;
  }
  async function getDetail(){const expected=stepId;
    const round=nextRound(state.runs.find(r=>r.id===runId),stepId);
    const expectedRun=runId;if(!expected)return;await attempt(async()=>{const r=await fetch(`/api/playground/run?id=${encodeURIComponent(runId)}&step=${encodeURIComponent(stepId)}`);if(!r.ok)throw Error(await r.text());const d=await r.json();if(expected===stepId && expectedRun===runId){detail=d;detailStatus=d?.status;detailRound=round;renderDetail();}});}
  function renderDetail(){const step=detail;$('pgStepMeta').textContent=step ? `${step.label} · ${step.simulation?'Simulated '+step.simulation.mode+' · ':''}${step.status}${step.durationMs!==undefined?' · '+step.durationMs+' ms':''}${step.ttftMs!==undefined?' · TTFT '+step.ttftMs+' ms':''}${step.http?' · HTTP '+step.http.status:''}${step.approvalMs!==undefined?' · approval '+step.approvalMs+' ms':''}${step.executionMs!==undefined?' · MCP '+step.executionMs+' ms':''}${step.forwardedTruncated?' · result not forwarded (too large)':''}` : 'Select a step to see its payload.';
    if (step?.dedup) {
      const {before,after,saved}=step.dedup;
      $('pgStepMeta').textContent+=' · Raw → model ≈ '+before.toLocaleString()+' → '+after.toLocaleString()+' tokens'+savingsText(saved);
    }
    const response=step ? {...(step.type==='mcp' ? {result:step.response,mcpCapture:step.wire} : step.response),...(step.error?{error:step.error}:{})} : {};
    const mcp=step?.type==='mcp';
    if (step && !mcp && ['raw','model'].includes(tab)) tab='response';
    const compare=$('pgCompare');
    compare.hidden=!mcp;
    compare.disabled=step?.response===undefined || step?.response?.captureOmitted===true || typeof step?.modelContent!=='string';
    compare.title=compare.disabled ? 'Requires a captured MCP result and a subsequent model request' : 'Compare Raw result and To LLM side by side';
    compare.onclick=()=>openModelDiff(step);
    const comparing=tab==='raw' || tab==='model';
    for (const button of document.querySelectorAll('[data-pg-tab]')) {
      const mode=button.dataset.pgTab;
      button.hidden=!mcp && ['raw','model'].includes(mode);
      button.classList.toggle('selected',mode===tab);
      button.setAttribute('aria-pressed',String(mode===tab));
    }
    let model;
    if (comparing && typeof step?.modelContent==='string') {
      try { model=JSON.parse(step.modelContent); }
      catch { model=step.modelContent; }
    }
    const payload=step && {request:step.request,response,raw:step.response,model}[tab];
    const missing=payload===undefined || !step;
    const note=tab==='model' ? 'No matching tool message in a subsequent LLM request.' :
      tab==='raw' ? 'No MCP result captured.' : 'No payload captured.';
    $('pgExpand').disabled=missing;
    $('pgExpand').onclick=()=>comparing
      ? openPayloadReader(step.label,step.response,model,tab==='raw'?'request':'response','',['Raw result','To LLM'])
      : openPayloadReader(step.label,step.request,response,tab);
    $('pgPayload').textContent=!step ? '{}' : missing ? note : JSON.stringify(payload,null,2);
    $('pgCopy').disabled=missing;
  }
  document.querySelectorAll('[data-pg-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.pgTab;renderDetail();$('pgPayload').scrollTop=0;$('pgPayload').scrollLeft=0;});
  $('pgCopy').onclick=()=>attempt(()=>navigator.clipboard.writeText(tab==='model' ? detail.modelContent : $('pgPayload').textContent));
  $('pgExport').onclick=()=>attempt(async()=>{if(!runId)throw Error('Choose a trace first.');const r=await fetch('/api/playground/run?id='+encodeURIComponent(runId));if(!r.ok)throw Error(await r.text());const run=await r.json();const blob=new Blob([shareJSON({format:'mcp-lens/agent-trace/v1',run},2)],{type:'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`agent-${run.id}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
  const dialog=$('debugDialog');
  let debugStep;
  function debugMode() {
    const mode=$('debugAction').value;
    $('debugArgs').readOnly=mode!=='live';
    $('debugMockBox').hidden=mode!=='mock';
    $('debugMessageBox').hidden=mode!=='error';
    $('debugDelayBox').hidden=mode==='live';
    $('debugApply').textContent=mode==='live'?'Approve & run once':'Send simulated result';
    $('debugHint').textContent=mode==='live'?'Review the arguments above. This may modify real data.':
      'The result goes to your configured model for this turn. No MCP request will be sent.';
    $('debugError').textContent='';
    $('debugDelay').value=mode==='timeout'?'1000':'0';
  }
  $('debugAction').onchange=debugMode;
  $('debugHide').onclick=()=>dialog.close();
  function breakpoint(run) {
    const a=run.approval;
    const card=document.createElement('div');
    card.className='pg-approval';
    const open=styleButton(document.createElement('button'));
    open.textContent='Inspect paused call';
    card.append('Breakpoint · '+a.name+' ',open);
    $('pgSteps').append(card);
    open.onclick=()=>dialog.showModal();
    if (debugStep===a.stepId) return;
    debugStep=a.stepId;
    $('debugTool').textContent=a.name;
    $('debugAction').value='mock';
    $('debugArgs').value=JSON.stringify(a.arguments,null,2);
    $('debugResult').value=JSON.stringify({content:[{type:'text',text:'Mock response'}]},null,2);
    $('debugMessage').value='Simulated tool error.';
    debugMode();
    async function decide(mode) {
      const input={runId:run.id,stepId:a.stepId,mode};
      try {
        if (mode==='live') {
          input.args=JSON.parse($('debugArgs').value);
          input.confirmLive=true;
        } else if (mode!=='deny') {
          if (!$('debugDelay').value || !$('debugDelay').checkValidity()) throw Error('Enter a delay from 0 to 60000 ms.');
          input.delay=$('debugDelay').valueAsNumber;
          if (mode==='mock') input.result=JSON.parse($('debugResult').value);
          if (mode==='error') input.message=$('debugMessage').value;
        }
        $('debugDeny').disabled=$('debugApply').disabled=true;
        await api('approve',input);
        if (debugStep===a.stepId) dialog.close();
        await refresh(true);
      } catch(error) {$('debugError').textContent=error.message;}
      finally {$('debugDeny').disabled=$('debugApply').disabled=false;}
    }
    $('debugApply').onclick=()=>decide($('debugAction').value);
    $('debugDeny').onclick=()=>decide('deny');
    if (main.classList.contains('playground-mode') && !document.querySelector('dialog[open]')) dialog.showModal();
  }
  // Keep finished messages mounted while streaming or inspecting another step.
  const turns = new Map();
  function render(){
    const active=Boolean(state.activeId);$('pgDebug').disabled=active;updateComposer(active);$('pgNew').disabled=active;choice.disable(active);

    if(!state.runs.some(r=>r.id===runId))runId=state.runs.at(-1)?.id;
    const run=selectedRun();$('pgRunState').textContent=state.runs.find(r=>r.id===state.activeId)?.status || 'Ready';
    const chat=$('pgMessages');const nearBottom=chat.scrollHeight-chat.scrollTop-chat.clientHeight<80;
    const ids=new Set(state.runs.map(r=>r.id));
    for(const [id,turn] of turns){
      if(ids.has(id))continue;
      turn.user.remove();
      turn.assistant.remove();
      turns.delete(id);
    }
    if(state.runs.length){
      chat.querySelector('.pg-empty')?.remove();
      for(const item of state.runs){
        if(!turns.has(item.id)){
          const turn=chatTurn(item);
          turns.set(item.id,turn);
          chat.append(turn.user,turn.assistant);
        }
        turns.get(item.id).update(item);
      }
    }
    else chat.innerHTML='<div class="pg-empty"><span aria-hidden="true"><i class="ri-robot-2-line"></i></span><h2>What would you like to explore?</h2><p>Send a message to begin a trace.</p></div>';
    if(nearBottom)chat.scrollTop=chat.scrollHeight;
    $('pgRunSelect').hidden=state.runs.length<2;
    $('pgRunSelect').replaceChildren(...state.runs.map((r,i)=>new Option(`${i+1}. ${r.prompt.slice(0,25)}`,r.id)));if(runId)$('pgRunSelect').value=runId;
    $('pgInsights').disabled=$('pgWaterfall').disabled=!run?.steps.length || run.durationMs===undefined;
    $('pgSteps').innerHTML=run?.steps.map((s,i)=>`<button class="pg-step ${s.id===stepId?'selected':''}" data-step="${s.id}"><span class="pg-step-icon"><i class="ri-${s.type==='llm'?'robot-2':'plug'}-line" aria-hidden="true"></i></span><span><strong>${i+1}. ${esc(s.label)}</strong><small>${s.simulation?esc("Simulated "+s.simulation.mode+" · "):""}${esc(s.status)}${s.durationMs!==undefined?' · '+s.durationMs+' ms':''}${savingsText(s.dedup?.saved)}</small></span></button>`).join('') || '<p class="pg-placeholder">Each model request and MCP call appears here.</p>';
    if (dialog.open && debugStep!==run?.approval?.stepId) dialog.close();
    if (run?.approval?.debug) breakpoint(run);
    else if(run?.approval){const a=run.approval;const approval=document.createElement('div');approval.className='pg-approval';approval.innerHTML=`<strong>Approve tool execution</strong><p>${esc(a.name)}</p><pre>${esc(JSON.stringify(a.arguments,null,2))}</pre><p>This tool may write data or interact with external systems. Run this exact call?</p><button class="lens-button" data-size="sm" data-priority="primary" data-allow="true">Approve once</button> <button class="lens-button" data-size="sm" data-priority="secondary" data-allow="false">Deny</button>`;$('pgSteps').append(approval);approval.querySelectorAll('button').forEach(b=>b.onclick=()=>attempt(async()=>{await api('approve',{runId:run.id,stepId:a.stepId,allow:b.dataset.allow==='true'});await refresh(true);}));}
    $('pgSteps').querySelectorAll('[data-step]').forEach(b=>b.onclick=()=>{stepId=b.dataset.step;detail=null;render();getDetail();});
    $('pgMetrics').textContent=run ? `${run.steps.filter(s=>s.type==='llm').length} LLM rounds · ${run.steps.filter(s=>s.type==='mcp').length} tool calls\n${run.usage.reportedRounds ? run.usage.total_tokens+' tokens reported ('+run.usage.reportedRounds+' rounds)' : 'Token usage not reported'}${run.durationMs!==undefined?' · '+(run.durationMs/1000).toFixed(1)+'s':''}\nTrace ${run.id}` : '';
    if (run && Number.isFinite(run.costUSD)) $('pgMetrics').textContent+=' · Turn ≈ $'+run.costUSD.toFixed(6);
    if (run?.savedTokens) {
      const savings=document.createElement('strong');
      savings.textContent='Turn'+savingsText(run.savedTokens);
      savings.title='Duplicate MCP text removed before sending to the model. Estimated at 4 UTF-8 bytes per token, counted once per result. Provider usage is unchanged.';
      $('pgMetrics').append(savings);
    }
    if (state.totals?.turns) $('pgMetrics').append('\n'+costText(state.totals));
    const selected=run?.steps.find(s=>s.id===stepId);
    if (selected && (detailStatus!==selected.status || detailRound!==nextRound(run,stepId))) getDetail();
    else if (selected && detail?.id===selected.id && selected.dedup) detail.dedup=selected.dedup;
    renderDetail();
  }
  async function refresh(force=false){clearTimeout(timer);if(fetching)return;fetching=true;try{const r=await fetch(`/api/playground?compact=1&since=${force?0:state.revision}`);if(!r.ok)throw Error(await r.text());const data=await r.json();if(!data.unchanged){state=data;render();}}catch(e){$('pgError').textContent=e.message;}finally{fetching=false;if(main.classList.contains('playground-mode'))timer=setTimeout(refresh,state.activeId?350:2500);}}
  refresh(true);
}

export function openPayloadReader(title, request, response, side, search = '', labels = ['Request','Response'], rawBodies) {
  const dialog = $('payloadReader');
  const body = $('readerBody');
  const mode=$('readerMode'),previousMode=mode.value;
  const rawOption=rawBodies?new Option('Raw','Raw'):null;
  if(rawOption){mode.add(rawOption);mode.value='Raw';}
  $('readerTitle').textContent = title;
  const query = $('readerQuery');
  const prev = $('readerPrev'), next = $('readerNext');
  const listeners = new AbortController();
  const options = {signal:listeners.signal};
  let matches = [], current = 0, marker;
  query.value = search;
  if (search) $('readerMode').value = 'Tree';
  function unmark() {
    if (!marker) return;
    const parent = marker.parentNode;
    marker.replaceWith(document.createTextNode(marker.textContent));
    parent.normalize();
    marker = null;
  }
  function showMatch() {
    unmark();
    prev.disabled = next.disabled = !matches.length;
    $('readerCount').textContent = !query.value ? '' : matches.length ? (current + 1) + ' / ' + matches.length : 'No matches';
    if (!matches.length) return;
    const hit = matches[current];
    let row = body.firstElementChild;
    for (const key of hit.path) row = row.revealKey(key);
    const line = row.tagName === 'DETAILS' ? row.firstElementChild : row;
    const node = hit.scalar ? line.lastElementChild.firstChild : line.firstChild;
    const range = document.createRange();
    range.setStart(node, hit.start);
    range.setEnd(node, hit.end);
    marker = document.createElement('mark');
    range.surroundContents(marker);
    marker.scrollIntoView({block:'center', inline:'nearest'});
  }
  function findMatches() {
    matches = [];
    current = 0;
    if (query.value && $('readerMode').value === 'Tree') {
      const pattern = new RegExp(query.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      const path = [];
      function collect(text, scalar) {
        for (const match of text.matchAll(pattern)) matches.push({path:[...path], scalar, start:match.index, end:match.index + match[0].length});
      }
      function visit(raw) {
        const value = unpack(raw);
        if (value === null || typeof value !== 'object') { collect(String(value), true); return; }
        for (const key of Object.keys(value)) {
          path.push(key);
          collect(key, false);
          visit(value[key]);
          path.pop();
        }
      }
      const value = side === 'request' ? request : response;
      if (value !== undefined) visit(value);
    }
    showMatch();
  }
  function move(delta) {
    if (matches.length) { current = (current + delta + matches.length) % matches.length; showMatch(); }
  }
  dialog.addEventListener('keydown', event => {
    if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'f') return;
    event.preventDefault();
    query.focus();
    query.select();
  }, options);
  query.addEventListener('input', () => {
    if ($('readerMode').value !== 'Tree' && query.value) { $('readerMode').value = 'Tree'; draw(); }
    else findMatches();
  }, options);
  query.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); move(event.shiftKey ? -1 : 1); }
  }, options);
  prev.addEventListener('click', () => move(-1), options);
  next.addEventListener('click', () => move(1), options);
  function draw() {
    unmark();
    const value = side === 'request' ? request : response;
    for (const button of dialog.querySelectorAll('[data-side]')) {
      button.textContent=labels[button.dataset.side==='request' ? 0 : 1];
      button.setAttribute('aria-pressed', String(side === button.dataset.side));
      button.onclick = () => { side = button.dataset.side; draw(); };
    }
    body.replaceChildren();
    if (value === undefined) body.textContent = 'No payload captured.';
    else if (rawBodies && mode.value==='Raw') body.textContent=rawBodies[side];
    else if ($('readerMode').value === 'JSON') body.textContent = JSON.stringify(value, null, 2);
    else body.append(jsonBranch('', value, true));
    body.scrollTop = 0;
    findMatches();
  }
  $('readerMode').onchange = () => { if (mode.value !== 'Tree') query.value = ''; draw(); };
  dialog.onclose = () => {
    listeners.abort();
    dialog.onclose = null;
    body.replaceChildren();
    $('readerMode').onchange = null;
    if(rawOption){rawOption.remove();mode.value=previousMode;}
    for (const button of dialog.querySelectorAll('[data-side]')) button.onclick = null;
  };
  draw();
  dialog.showModal();
}

function unpack(value) {
  if (typeof value === 'string' && /^\s*[[{]/.test(value)) {
    try { return JSON.parse(value); } catch { /* Keep original text. */ }
  }
  return value;
}

function jsonBranch(label, raw, expanded = false) {
  const value = unpack(raw);
  const embedded = raw !== value;
  if (value === null || typeof value !== 'object') {
    const line = document.createElement('div');
    line.className = 'reader-value';
    line.append(label);
    const scalar = document.createElement('span');
    scalar.className = typeof value === 'string' ? 'json-string' : 'json-number';
    scalar.textContent = typeof value === 'string' ? value : JSON.stringify(value);
    line.append(scalar);
    return line;
  }
  const branch = document.createElement('details');
  const summary = document.createElement('summary');
  const keys = Object.keys(value);
  const kind = Array.isArray(value) ? 'Array' : 'Object';
  summary.textContent = label + (embedded ? 'JSON text · ' : '') + kind + ' (' + keys.length + ')';
  branch.append(summary);
  let index = 0;
  const children = new Map();
  function child(key) {
    if (!children.has(key)) children.set(key, jsonBranch(key + ': ', value[key]));
    return children.get(key);
  }
  branch.revealKey = key => {
    branch.open = true;
    const target = child(key);
    if (!target.parentNode) branch.insertBefore(target, branch.querySelector(':scope > button'));
    return target;
  };
  function appendPage() {
    const end = Math.min(index + 100, keys.length);
    for (; index < end; index++) {
      const key = keys[index];
      branch.append(child(key));
    }
    if (index < keys.length) {
      const more = styleButton(document.createElement('button'));
      more.textContent = 'Show more (' + (keys.length - index) + ' remaining)';
      more.onclick = () => { more.remove(); appendPage(); };
      branch.append(more);
    }
  }
  branch.ontoggle = () => { if (branch.open && index === 0) appendPage(); };
  branch.open = expanded;
  return branch;
}

export function openModelDiff(step) {
  const dialog=$('pgDiff'),body=$('pgDiffRows'),only=$('pgDiffOnly'),expand=$('pgDiffText');
  const raw=step.response;
  let model;
  try { model=JSON.parse(step.modelContent); } catch { model=step.modelContent; }
  const rows=modelDiffRows(raw,model);
  const changes=rows.filter(row=>row.type!=='Unchanged');
  $('pgDiffTitle').textContent=step.label;
  const counts=['Removed','Changed','Added'].map(type=>{
    const n=changes.filter(row=>row.type===type).length;
    return n ? n+' '+type.toLowerCase() : '';
  }).filter(Boolean);
  $('pgDiffSummary').textContent=(step.forwardedTruncated ? 'Result too large · replacement sent · ' : '')+
    (counts.join(' · ') || 'No JSON differences')+savingsText(step.dedup?.saved);
  only.checked=false;
  only.disabled=!changes.length;
  for (const [key,value] of [['Raw',raw],['Model',model]]) {
    $('pg'+key+'Size').textContent='≈ '+metrics(value).tokens.toLocaleString()+' tokens';
    const copy=$('pgCopy'+key);
    copy.textContent='Copy JSON';
    copy.onclick=async()=>{
      try {
        await navigator.clipboard.writeText(key==='Raw'?JSON.stringify(raw,null,2):step.modelContent);
        copy.textContent='Copied';
      } catch { copy.textContent='Copy failed'; }
    };
  }
  function draw() {
    body.replaceChildren();
    body.scrollTop=0;
    const visible=only.checked ? changes : rows;
    let index=0;
    function page() {
      const end=Math.min(index+100,visible.length);
      for (;index<end;index++) {
        const {path,otherPath,a,b,type}=visible[index];
        const row=document.createElement('article');
        row.className='pg-diff-row '+type.toLowerCase();
        const previews=[];
        for (const [name,value] of [[path,a],[otherPath,b]]) {
          const cell=document.createElement('div'),title=document.createElement('strong');
          title.textContent=value===undefined ? '—' : name;
          cell.append(title);
          if (value!==undefined) {
            const shown=expand.checked && value?.type==='text' && typeof value.text==='string'
              ? {...value,text:unpack(value.text)} : value;
            const text=JSON.stringify(shown,null,2);
            const pre=document.createElement('pre');
            previews.push({pre,text});
            cell.append(pre);
          }
          row.append(cell);
        }
        const badge=document.createElement('span');
        badge.textContent=type;
        row.children[type==='Added'?1:0].firstChild.prepend(badge);
        let expanded=false;
        const toggle=document.createElement('button');
        function preview() {
          let long=false;
          for (const {pre,text} of previews) {
            const cut=Math.min(1600,text.split('\n',17).slice(0,16).join('\n').length);
            long ||= cut<text.length;
            pre.textContent=expanded || cut===text.length ? text : text.slice(0,cut)+'…';
          }
          toggle.textContent=expanded?'Collapse':'Show full value';
          toggle.setAttribute('aria-expanded',String(expanded));
          if (long && !toggle.parentNode) row.append(toggle);
        }
        toggle.onclick=()=>{expanded=!expanded;preview();};
        preview();
        body.append(row);
      }
      if (index<visible.length) {
        const more=styleButton(document.createElement('button'));
        more.textContent='Show more';
        more.onclick=()=>{more.remove();page();};
        body.append(more);
      }
    }
    page();
  }
  only.onchange=expand.onchange=draw;
  dialog.onclose=()=>{
    only.onchange=expand.onchange=$('pgCopyRaw').onclick=$('pgCopyModel').onclick=dialog.onclose=null;
    body.replaceChildren();
  };
  draw();
  dialog.showModal();
}
