import {styleButton} from './ui.js';
import {differences,metrics} from './diff.js';
export {differences} from './diff.js';
import {openPayloadReader} from './playground.js';
const $ = id => document.getElementById(id);
const pretty = value => JSON.stringify(value,null,2);

function compare(runs) {
  const before = runs[$('replayBefore').value];
  const after = runs[$('replayAfter').value];
  const changes = differences(before.result,after.result,$('diffIgnore').value);
  $('diffStats').replaceChildren(...[before,after].map(item=>{
    const box=document.createElement('div');
    const m=metrics(item.result);
    box.textContent=[item.label,item.duration==null?'':item.duration+' ms',m.bytes.toLocaleString()+' B','≈ '+m.tokens.toLocaleString()+' tokens',m.count==null?'':m.count+' items'].filter(Boolean).join(' · ');
    return box;
  }));
  const rows = $('diffRows');
  rows.replaceChildren();
  $('diffSummary').textContent = changes.length ? changes.length + ' differences · JSON inside text expanded' : 'No JSON differences';
  let index = 0;
  function page() {
    const end = Math.min(index+100,changes.length);
    for (;index<end;index++) {
      const {path,a,b,type} = changes[index];
      const row = document.createElement('article');
      const title = document.createElement('strong');
      title.textContent = type+' · '+path;
      row.append(title);
      for (const value of [a,b]) {
        const cell = document.createElement('pre');
        cell.textContent = value === undefined ? '—' : pretty(value);
        row.append(cell);
      }
      rows.append(row);
    }
    if (index < changes.length) {
      const more = styleButton(document.createElement('button'));
      more.textContent = 'Show more';
      more.onclick = () => { more.remove(); page(); };
      rows.append(more);
    }
  }
  page();
  $('replayInspect').onclick = () => openPayloadReader(after.label,after.args,after.result,'response');
}

export function replayButton(entry,token) {
  if (entry?.request?.method !== 'tools/call' || typeof entry.request.params?.name !== 'string') return;
  const button = styleButton(document.createElement('button'));
  button.textContent = 'Replay & Compare';
  button.onclick = () => openReplay(entry,token);
  return button;
}

async function openReplay(entry,token) {
  const dialog = $('replayDialog'), target = $('replayTarget'), editor = $('replayArgs');
  const run = $('replayRun'), status = $('replayStatus'), confirm = $('replayConfirm');
  const {name,arguments:original = {}} = entry.request.params;
  const runs = [{label:'Original · '+entry.server,args:original,result:entry.response?.result ?? entry.response?.error ?? entry.transportError,duration:entry.duration,hasResult:entry.response?.result!==undefined}];
  const before = $('replayBefore'), after = $('replayAfter');
  const controller = new AbortController();
  async function post(path,data) {
    const r = await fetch('/api/'+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data),signal:controller.signal});
    if (!r.ok) throw Error(await r.text());
    return r.json();
  }
  let busy = false;
  $('replayTool').textContent = name+' · '+entry.server;
  editor.value = pretty(original);
  $('diffIgnore').value='';
  $('diffIgnore').oninput=()=>{if (runs.length>1) compare(runs);};
  const save=$('caseSave'),form=$('caseForm');
  save.disabled=!runs[0].hasResult;
  save.onclick=async()=>{
    const sample=runs.length===1 ? runs[0] : runs[Number(after.value)];
    if (!sample?.hasResult) {status.textContent='Select a captured tool result as baseline.';return;}
    $('caseName').value=name;
    $('caseBaseline').textContent=sample.label+' · '+name;
    $('caseArgs').value=pretty(sample.args);
    $('caseError').textContent='';
    $('caseIgnore').value=$('diffIgnore').value;
    form.showModal();
    $('caseSubmit').onclick=async()=>{
      try {
        $('caseSubmit').disabled=true;
        const args=JSON.parse($('caseArgs').value);
        const record=await post('collections/save',{collection:$('caseCollection').value,title:$('caseName').value,
          tool:name,args,expected:sample.result,ignore:$('caseIgnore').value});
        status.textContent='Saved to '+record.collection+' · '+record.title;
        form.close();
      } catch(e) {$('caseError').textContent=e.message;}
      finally {$('caseSubmit').disabled=false;}
    };
    try {
      const data=await post('collections/state',{});
      $('caseChoices').replaceChildren(...data.collections.map(c=>new Option(c.name,c.name)));
    } catch(e) {$('caseError').textContent=e.message;}
  };
  $('replayReset').onclick = () => { editor.value = pretty(original); };
  $('replayResults').hidden = true;
  target.replaceChildren();
  status.textContent = 'Finding connected servers…';
  run.disabled = true;
  $('replayClose').onclick = () => { if (!busy) dialog.close(); };
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onclose = () => {
    controller.abort();
    save.onclick=$('caseSubmit').onclick=$('diffIgnore').oninput=target.onchange=null;
    $('replayReset').onclick=null;
    run.onclick = before.onchange = after.onchange = $('replayInspect').onclick = null;
    $('diffRows').replaceChildren();
  };
  dialog.showModal();
  try {
    const targets = await post('replay/targets',{name});
    if (!targets.length) { status.textContent = 'Connect a server offering this tool in Direct client.'; return; }
    target.replaceChildren(new Option('Choose server',''),...targets.map(t=>new Option([...(t.profiles || []),t.label,t.server+' #'+(t.id+1)].join(' · '),t.id)));
    const matches = targets.filter(t=>t.server===entry.server);
    const match = targets.find(t=>t.session===entry.session) || (matches.length===1 ? matches[0] : null);
    target.value = match ? String(match.id) : '';
    target.onchange = () => {
      run.disabled = !target.value;
      status.textContent = target.value ? '' : 'Choose a target before replaying.';
    };
    target.onchange();
    run.onclick = async () => {
      const server = targets.find(t=>String(t.id)===target.value);
      let args;
      try { args = JSON.parse(editor.value); } catch { status.textContent = 'Invalid JSON. Check arguments.'; return; }
      if (!args || typeof args !== 'object' || Array.isArray(args)) { status.textContent = 'Arguments must be a JSON object.'; return; }
      if (server.approval) {
        confirm.returnValue = '';
        $('replayDestination').textContent = name+' → '+target.selectedOptions[0].text;
        $('replayPreview').textContent = pretty(args);
        confirm.showModal();
        await new Promise(resolve=>confirm.addEventListener('close',resolve,{once:true}));
        if (confirm.returnValue !== 'approve') return;
      }
      busy = true;
      run.disabled = target.disabled = editor.disabled = $('replayReset').disabled = $('replayClose').disabled = true;
      status.textContent = 'Running…';
      try {
        const {result,duration} = await post('client/replay?server='+server.id,{name,arguments:args,session:server.session,approved:server.approval});
        const label = 'Replay '+runs.length+' · '+server.label;
        runs.push({label,args,result,duration,hasResult:true}); save.disabled=false;
        status.textContent = (result.isError ? 'Tool error' : 'Completed')+' · '+duration+' ms';
        for (const select of [before,after]) {
          select.replaceChildren(...runs.map((item,i)=>new Option(item.label,i)));
          select.onchange = () => compare(runs);
        }
        before.value = String(runs.length-2);
        after.value = String(runs.length-1);
        $('replayResults').hidden = false;
        compare(runs);
      } catch (error) { status.textContent = error.message; }
      finally {
        busy = false;
        run.disabled = target.disabled = editor.disabled = $('replayReset').disabled = $('replayClose').disabled = false;
      }
    };
  } catch (error) { if (!controller.signal.aborted) status.textContent = error.message; }
}
