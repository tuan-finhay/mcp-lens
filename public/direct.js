import { mountCombo } from './providers.js';
import { mountPermissions } from './permissions.js';
import { clearToolSelection } from '/playground.js';
const $ = id => document.getElementById(id);
export function mountDirectClient({token,onCapture}) {
  let state = {state:'disconnected',tools:[]}; let pollTimer; let busy = false;
  let slot = Number(new URLSearchParams(location.search).get('server') || 0);
  const toolInput=$('toolSelect');
  let chosenTool;
  const normalize=value=>value.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replaceAll('đ','d');
  toolInput.onfocus=()=>toolInput.select();
  const picker=mountCombo(toolInput,'available tools','directToolOptions',{
    height:320,selectFirst:true,empty:'No matching tools',
    matches(tools,term){
      if(!term)return tools;
      const words=normalize(term).split(/\s+/);
      const hits=tools.filter(t=>words.every(w=>t.search.includes(w)));
      const exact=hits.findIndex(t=>t.name.toLowerCase()===term);
      if(exact>0)hits.unshift(...hits.splice(exact,1));
      return hits;
    },
    selected:t=>t.name===chosenTool?.name,
    render(row,t){
      const text=document.createElement('span');
      text.textContent=t.title||t.name;
      if(t.title&&t.title!==t.name){
        const id=document.createElement('code');
        id.textContent=t.name;
        text.append(id);
      }
      row.append(text);
    },
    choose(t){
      if(chosenTool?.name===t.name)return;
      chosenTool=t;
      selectedTool();
    },
    restore(){
      toolInput.value=chosenTool?.title||chosenTool?.name||'';
    }
  });
  const permissions = mountPermissions({token, selectedSlot:()=>slot, close:cancelSettingsAfterSave});
  function cancelSettingsAfterSave() {
    for (const [field,value] of previousFields || []) field.value = value;
    fields();
    closeSettings();
  }
  function switchTab(showPermissions) {
    $('overviewPanel').hidden = showPermissions;
    $('permissions').hidden = !showPermissions;
    for (const [id,selected] of [['overviewTab',!showPermissions],['permissionsTab',showPermissions]]) {
      $(id).setAttribute('aria-selected', String(selected));
      $(id).tabIndex = selected ? 0 : -1;
    }
    if (showPermissions) permissions.load();
  }
  $('overviewTab').onclick = () => switchTab(false);
  $('permissionsTab').onclick = () => switchTab(true);
  document.querySelector('.server-tabs').onkeydown = event => {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key) || $('permissionsTab').disabled) return;
    event.preventDefault();
    const next = event.key === 'End' || (event.key !== 'Home' && event.target === $('overviewTab'));
    switchTab(next);
    $(next ? 'permissionsTab' : 'overviewTab').focus();
  };
  let loadedName;
  const dialog = $('connectionSettings');
  let draft = false;
  let previousFields;
  function openSettings(isNew) {
    draft = isNew;
    previousFields = [...$('clientForm').querySelectorAll('input,select,textarea')].map(field => [field,field.value]);
    if (draft) { $('clientForm').reset(); $('clientUrl').value = ''; fields(); }
    $('clientDialogTitle').textContent = draft ? 'Add server' : ($('serverSelect').selectedOptions[0]?.dataset.name || 'Manage server');
    $('configError').textContent = draft ? '' : state.error || '';
    controls();
    permissions.reset();
    switchTab(false);
    dialog.showModal();
  }
  function cancelSettings() {
    if (!busy && !permissions.isSaving()) cancelSettingsAfterSave();
  }
  function closeSettings() {
    draft = false;
    previousFields = null;
    dialog.close();
    controls();
  }
  $('openClientSettings').onclick = () => openSettings(false);
  $('serverAdd').onclick = () => openSettings(true);
  $('closeClientSettings').onclick = cancelSettings;
  dialog.oncancel = event => { event.preventDefault(); cancelSettings(); };

  async function listServers() {
    const response = await fetch('/api/client/list');
    // The API keeps slot zero as the default connection endpoint even when
    // empty. Only configured servers belong in the picker.
    const servers = await response.json();
    const primary = servers.find(server => server.id === 0);
    if (primary?.state === 'disconnected' && primary.label === 'Server' && !primary.displayName) {
      const saved = await fetch('/api/client/status?server=0').then(result => result.json());
      if (!saved.saved && !saved.storage?.error) servers.splice(servers.indexOf(primary), 1);
    }
    if (!servers.some(server => server.id === slot)) slot = servers[0]?.id ?? 0;
    $('serverSelect').replaceChildren(...servers.map(server => {
      const option = new Option('#' + (server.id + 1) + ' · ' + server.label + ' · ' + server.state, server.id);
      option.dataset.name = server.label;
      return option;
    }));
    if (servers.length) $('serverSelect').value = String(slot);
    else $('serverSelect').add(new Option('No servers',''));
    const displayName = servers.find(s => s.id === slot)?.displayName || '';
    if (!draft && loadedName !== displayName) $('clientName').value = displayName;
    loadedName = displayName;
  }
  function resetForm() {
    loadedName = undefined;
    $('clientForm').reset();
    $('clientUrl').value = '';
    $('callStatus').textContent = '';
    $('toolArguments').value = '{}';
    fields();
  }
  $('serverSelect').onchange = () => action(async () => {
    slot = Number($('serverSelect').value);
    resetForm();
    await readStatus();
  });
  const show = () => { $('clientPanel').hidden = false; document.querySelector('main').classList.add('client-mode'); $('directClientButton').classList.add('active'); readStatus(); };
  $('directClientButton').onclick = show;
  $('hideClient').onclick = () => { $('clientPanel').hidden = true; document.querySelector('main').classList.remove('client-mode'); $('directClientButton').classList.remove('active'); clearTimeout(pollTimer); };
  function fields() { $('httpFields').hidden = $('clientTransport').value !== 'http'; $('stdioFields').hidden = $('clientTransport').value !== 'stdio'; $('tokenField').hidden = $('clientAuth').value !== 'bearer'; }
  $('clientTransport').onchange = fields; $('clientAuth').onchange = fields;
  async function api(path,data,target=slot) {
    const response = await fetch(`/api/client/${path}?server=${target}`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(data || {})});
    if (!response.ok) throw Error(await response.text()); return response.json();
  }
  function controls() {
    $('permissionsTab').disabled = draft || busy || state.state !== 'connected';
    $('openClientSettings').disabled = busy;
    $('closeClientSettings').disabled = busy;
    for (const id of ['saveClientName','clientDisconnect','clientReconnect','clientForget','clientStorage']) $(id).hidden = draft;
    $('clientSignIn').hidden = draft || !state.authorizationUrl;
    $('serverSelect').disabled = busy || $('serverSelect').value === ''; $('serverAdd').disabled = busy;
    $('saveClientName').disabled = busy || (!state.saved && state.state === 'disconnected');
    const connected = state.state === 'connected';
    $('clientConnect').disabled = busy; $('clientConnect').textContent = busy ? 'Working…' : draft ? 'Save & connect' : connected ? 'Reconnect →' : 'Connect server →';
    $('clientDisconnect').disabled = busy || state.state === 'disconnected'; $('refreshTools').disabled = busy || !connected; $('callTool').disabled = busy || !connected || !state.tools?.length;
    $('clientReconnect').disabled=busy || !state.saved; $('clientForget').disabled=busy || (!slot && state.state === 'disconnected' && !state.saved && !state.storage?.error && !state.storage?.saved);
    picker.disable(busy || !connected || !state.tools?.length);
  }
  function showReference(schema){
    $('toolDescription').hidden=schema;
    $('toolSchema').hidden=!schema;
    $('showDescription').setAttribute('aria-pressed',String(!schema));
    $('showSchema').setAttribute('aria-pressed',String(schema));
  }
  $('showDescription').onclick=()=>showReference(false);
  $('showSchema').onclick=()=>showReference(true);
  $('expandTool').onclick=()=>{
    const expanded=$('directTools').classList.toggle('expanded');
    $('expandTool').setAttribute('aria-expanded',String(expanded));
    $('expandTool').textContent=expanded?'Collapse':'Expand';
  };
  let referenceKey;
  function selectedTool() {
    const tool = chosenTool;
    $('toolDescription').textContent = tool?.description || 'No tool description available.';
    $('toolSchema').textContent = JSON.stringify(tool?.inputSchema || {},null,2);
    $('directToolName').textContent=tool?.name||'';
    $('directToolName').title=tool?.name||'';
    const key=JSON.stringify([slot,tool?.name]);
    if(key!==referenceKey){
      referenceKey=key;
      $('toolArguments').value='{}';
      $('callStatus').textContent='';
      showReference(false);
      $('toolDescription').scrollTop=$('toolSchema').scrollTop=0;
    }
  }
  function render() {
    const connected = state.state === 'connected';
    $('directPicker').hidden = $('directTools').hidden = !connected;
    const labels = {disconnected:'Not connected',connecting:'Connecting…',auth_required:'Sign-in required',connected:'Connected',error:'Connection failed'};
    $('clientStatus').textContent = labels[state.state] || state.state;
    $('clientStatus').hidden = connected;
    $('clientStatus').dataset.state = state.state;
    $('clientError').textContent = state.error || '';
    $('clientStorage').textContent=state.storage?.error || (state.storage?.saved?'Login saved in '+state.storage.backend+'. Disconnect keeps it; deleting the server removes it.':state.storage?.backend==='Memory only'?'Memory-only session.':'Login will be saved in macOS Keychain.');
    $('clientSignIn').hidden = !state.authorizationUrl;
    if (state.authorizationUrl) $('clientSignIn').href = state.authorizationUrl; else $('clientSignIn').removeAttribute('href');
    const tools=(state.tools||[]).map(t=>({...t,search:normalize((t.title||'')+' '+t.name)}));
    chosenTool=tools.find(t=>t.name===chosenTool?.name)||tools[0];
    toolInput.placeholder=tools.length?'Search by tool name or ID':'This server exposes no tools';
    picker.set(tools);
    $('toolsCount').textContent = state.tools?.length ? `(${state.tools.length})` : '';
    selectedTool(); controls();
  }
  async function readStatus() {
    clearTimeout(pollTimer);
    try { await listServers(); const requested=slot; const response = await fetch('/api/client/status?server='+slot); if(requested!==slot)return; if (!response.ok) throw Error('Cannot reach local client'); const previous = state.state; state = await response.json(); if(!dialog.open && state.saved?.transport){$('clientTransport').value=state.saved.transport;fields();} if(!dialog.open && state.saved?.url && !$('clientUrl').matches(':focus')){$('clientUrl').value=state.saved.url;$('clientAuth').value=state.saved.auth;$('clientTransport').value=state.saved.transport;fields();} render(); if (previous !== 'connected' && state.state === 'connected') { if(dialog.open && !draft) closeSettings(); await onCapture(); } }
    catch (error) { $('clientError').textContent = error.message; }
    if (!$('clientPanel').hidden && ['auth_required','connecting'].includes(state.state)) pollTimer = setTimeout(readStatus,1500);
  }
  async function action(work) {
    if (busy) return; busy = true; $('clientError').textContent = ''; controls();
    try { await work(); } catch(error) { (dialog.open ? $('configError') : $('clientError')).textContent = error.message; }
    finally { await listServers().catch(()=>{}); busy = false; controls(); await onCapture(); }
  }
  $('saveClientName').onclick = () => action(async () => {
    state = await api('name', {displayName:$('clientName').value});
    loadedName = undefined;
    closeSettings();
    render();
  });
  $('clientForm').onsubmit = e => { e.preventDefault(); action(async()=>{
    const input = {displayName:$('clientName').value,transport:$('clientTransport').value};
    if(input.transport === 'http') Object.assign(input,{url:$('clientUrl').value,auth:$('clientAuth').value,token:$('clientToken').value});
    else { input.command=$('clientCommand').value; try { input.args=JSON.parse($('clientArgs').value); } catch { throw Error('Arguments must be a JSON array, for example ["-mcp"].'); } }
    const endpoint = input.transport === 'http' ? ['http', new URL(input.url).href, input.auth] : ['stdio',input.command,input.args];
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(endpoint)));
    const signature = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('');
    const target = draft ? (await api('add')).id : slot;
    try {
      const result = await api('connect',input,target);
      if (draft && result.state === 'error') throw Error(result.error || 'Connection failed.');
      const endpointKey = 'mcp-lens:endpoint:' + target;
      try {
        const previous = localStorage.getItem(endpointKey);
        if (draft || (previous ? previous !== signature : input.url !== state.url || input.transport !== 'http')) clearToolSelection(target);
        localStorage.setItem(endpointKey, signature);
      } catch { /* Browser storage is optional for connecting. */ }
      state = result;
    } catch (error) {
      if (draft) await api('forget',{},target);
      throw error;
    }
    slot = target;
    draft = false;
    previousFields = null;
    $('configError').textContent = state.error || '';
    $('clientDialogTitle').textContent = 'Server settings';
    if (state.state === 'connected') closeSettings();
    $('clientToken').value = ''; render(); if (state.state === 'auth_required') pollTimer=setTimeout(readStatus,1500);
  }); };
  $('clientReconnect').onclick=()=>action(async()=>{state=await api('reconnect');if(state.state==='connected')closeSettings();$('configError').textContent=state.error || '';render();if(state.state==='auth_required')pollTimer=setTimeout(readStatus,1500);});
  const confirmation = $('deleteServerDialog');
  let deleteTarget;
  $('clientForget').onclick = () => {
    deleteTarget = slot;
    $('deleteServerName').textContent = $('serverSelect').selectedOptions[0].dataset.name;
    confirmation.showModal();
  };
  $('cancelDeleteServer').onclick = () => confirmation.close();
  $('confirmDeleteServer').onclick = () => {
    const target = deleteTarget;
    confirmation.close();
    if (slot !== target || !dialog.open) return;
    action(async () => {
      clearTimeout(pollTimer);
      state = await api('forget', {}, target);
      try { clearToolSelection(target); localStorage.removeItem('mcp-lens:endpoint:' + target); } catch { /* Storage may be disabled. */ }
      closeSettings();
      resetForm();
      await readStatus();
    });
  };
  $('clientDisconnect').onclick = () => action(async()=>{ clearTimeout(pollTimer); state=await api('disconnect'); render(); });
  $('refreshTools').onclick = () => action(async()=>{ state=await api('tools'); render(); });
  $('callTool').onclick = () => action(async()=>{
    let args; try { args=JSON.parse($('toolArguments').value); } catch { throw Error('Tool arguments are not valid JSON.'); }
    if (!args || typeof args!=='object' || Array.isArray(args)) throw Error('Tool arguments must be a JSON object.');
    $('callStatus').textContent='Running…';
    try { const data=await api('call',{name:chosenTool.name,arguments:args}); $('callStatus').textContent=data.result?.isError ? 'Tool returned an error · see traffic' : 'Completed · see traffic'; }
    catch(error) { $('callStatus').textContent='Request failed · see traffic'; await readStatus(); throw error; }
  });
  fields(); readStatus();

}
