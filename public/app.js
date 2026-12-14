import {initUI,notify,icon,statusBadge,styleButton} from './ui.js';
import {mountProviders} from './providers.js';
import {shareJSON} from './share.js';
import {mountWorkspace} from './workspace.js';
import {mountCollections} from './collections.js';
import {showProtocol} from './protocol.js';
import {mountEvaluations} from './evaluations.js';
import {mountOptimizer} from './optimizer.js';
import {mountPerformance} from './performance.js';
import { replayButton } from './replay.js';
import { mountHistory } from './history.js';
import { mountPlayground, openPayloadReader } from '/playground.js';
import { mountDirectClient } from '/direct.js';
const $ = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let revision = 0;
const refreshWaiters = [];
let config, entries = [], selected, selectedServer = '', paused = false, tab = 'request', loading = false, refreshAgain = false;
function toast(message) { notify(message); }
async function copy(value) { try { await navigator.clipboard.writeText(value); toast('Copied to clipboard'); return true; } catch { toast('Clipboard unavailable. Select and copy the text.'); return false; } }
function json(value) { return escape(JSON.stringify(value, null, 2)).replace(/(&quot;(?:[^&]|&(?!quot;))*?&quot;)(\s*:)?|\b(-?\d+(?:\.\d+)?|true|false|null)\b/g, (m, s, key, number) => `<span class="${s ? key ? 'json-key' : 'json-string' : 'json-number'}">${m}</span>`); }
async function refresh() {
  if (paused) return; if (loading) { refreshAgain = true; return new Promise(resolve => refreshWaiters.push(resolve)); } loading = true;
  try { const response = await fetch(`/api/captures?since=${revision}`); if (!response.ok) throw Error(); const data = await response.json(); if (data.reset) entries = data.entries; else { const changes = new Map(data.entries.map(e => [e.id, e])); const retained = data.retained ? new Set(data.retained) : null; entries = entries.filter(e => !retained || retained.has(e.id)).map(e => { const updated = changes.get(e.id); changes.delete(e.id); return updated || e; }); entries.push(...changes.values()); } revision = data.revision;
    $('memory').textContent = `${(data.bytes / 1024).toFixed(0)} KB buffered`; $('retention').textContent = data.dropped ? `${data.dropped} older calls evicted · bounded buffer` : 'Bounded buffer · 2,000 calls / 32 MB'; render();
  } catch { toast('Cannot reach the capture service'); } finally { loading = false; if (refreshAgain) { refreshAgain = false; await refresh(); } for (const resolve of refreshWaiters.splice(0)) resolve(); }
}
let detailEntry,detailTab,previousQuery;
let searchCache=new WeakMap();
function render() {
  const completed = entries.filter(e => e.duration !== undefined); $('total').textContent = entries.length; $('sideCount').textContent = entries.length;
  $('successful').textContent = entries.filter(e => e.status === 'success').length; $('errors').textContent = entries.filter(e => e.status === 'error').length;
  $('latency').textContent = completed.length ? `${Math.round(completed.reduce((n,e) => n + e.duration,0) / completed.length)} ms` : '—';
  const servers = [...new Set(entries.map(e => e.server))]; $('serverCount').textContent = servers.length;
  $('servers').innerHTML = servers.map(s => `<button class="lens-sidebar__item" data-active="${selectedServer === s}" data-server="${escape(s)}"><span class="lens-sidebar__icon" aria-hidden="true"><i class="ri-server-line"></i></span><span class="lens-sidebar__label">${escape(s)}</span></button>`).join('');
  $('servers').querySelectorAll('button').forEach(b => b.onclick = () => { const server = b.dataset.server; $('allTraffic').click(); selectedServer = server; render(); });
  if ($('allTraffic').classList.contains('active') || $('directClientButton').classList.contains('active')) {
    renderRows(); renderDetail();
  }
}
function renderRows() {
  const query = $('search').value.toLowerCase(); const status = $('status').value; const transport = $('transport').value;
  if (previousQuery!==query) {previousQuery=query;searchCache=new WeakMap();}
  function matches(entry) {
    if (!searchCache.has(entry)) searchCache.set(entry,JSON.stringify(entry).toLowerCase().includes(query));
    return searchCache.get(entry);
  }
  const filtered = entries.filter(e => (!selectedServer || e.server === selectedServer) && (status === 'all' || e.status === status) && (transport === 'all' || e.transport === transport) && (!query || matches(e))).reverse();
  // Keep DOM work bounded independently of capture retention.
  const visible = filtered.slice(0, 300);
  $('rows').innerHTML = visible.map(e => `<button class="row ${e.id === selected ? 'selected' : ''}" data-id="${e.id}" aria-label="${escape(e.tool || e.method)} ${escape(e.status)}"><span class="method">${escape(e.tool || e.method)}<small>${escape(e.server)} · ${escape(e.transport)}${e.tool ? ' · tools/call' : ''}</small></span>${statusBadge(e.status)}${e.status}</span><span class="duration">${e.duration === undefined ? '—' : e.duration + ' ms'}</span><span class="time">${new Date(e.timestamp).toLocaleTimeString('en-GB')}</span></button>`).join('');
  $('shown').textContent = `${filtered.length} calls${filtered.length > 300 ? ' · newest 300 shown; narrow your search' : ''}`;
  $('empty').hidden = filtered.length > 0;
  if (!filtered.length) { $('empty').querySelector('h2').textContent = entries.length ? 'No matching calls' : 'Ready to see what’s happening?'; $('empty').querySelector('p').textContent = entries.length ? 'Try a different search or filter.' : 'Connect an MCP server to inspect its calls here.'; }
  $('rows').querySelectorAll('button').forEach(b => b.onclick = () => { selected = b.dataset.id; renderRows(); renderDetail(); });
}
function renderDetail() {
  const entry = entries.find(e => e.id === selected);
  if (entry===detailEntry && tab===detailTab) return;
  detailEntry=entry; detailTab=tab;
  if (!entry) { $('detail').innerHTML = '<div class="detail-empty"><span aria-hidden="true"><i class="ri-search-line"></i></span><h3>Call inspector</h3><p>Select a call to inspect its payload,<br>response and timing.</p></div>'; return; }
  const value = entry[tab];
  $('detail').innerHTML = `<div class="detail-header"><div class="eyebrow">CALL INSPECTOR</div><h2>${escape(entry.tool || entry.method)}</h2>${statusBadge(entry.status)}${entry.status}</span><div class="detail-meta"><div><span>Server</span>${escape(entry.server)}</div><div><span>Duration</span>${entry.duration === undefined ? '—' : entry.duration + ' ms'}</div><div><span>Direction</span>${entry.direction === 'client' ? 'Client → Server' : 'Server → Client'}</div><div><span>Request ID</span>${escape(JSON.stringify(entry.request?.id ?? entry.response?.id ?? 'notification'))}</div></div></div><div class="tabs lens-tabs" data-variant="subcontent" data-size="sm"><button class="lens-tab" data-tab="request" aria-selected="${tab === 'request'}">Request</button><button class="lens-tab" data-tab="response" aria-selected="${tab === 'response'}">Response</button></div><div class="payload-toolbar"><span>JSON · ${escape(entry.transport.toUpperCase())}</span><button class="lens-button" data-size="sm" data-priority="secondary" id="expandCall">Expand inspector</button><button class="lens-button" data-size="sm" data-priority="secondary" id="copyPayload">Copy JSON</button></div><pre>${value ? json(value) : tab === 'response' ? entry.transportError ? escape(entry.transportError) : entry.status === 'notification' ? 'Notifications have no response.' : 'No response captured yet.' : 'No matching request in this capture.'}</pre>`;
  const validator=styleButton(document.createElement('button'));
  validator.textContent='Validate session';
  validator.onclick=()=>showProtocol(config.token,{entryId:entry.id},entries,openPayloadReader);
  $('detail').querySelector('.detail-header').append(validator);
  const replay = replayButton(entry, config.token);
  if (replay) $('detail').querySelector('.detail-header').append(replay);
  $('detail').querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; renderDetail(); }); $('expandCall').onclick = () => openPayloadReader(entry.tool || entry.method, entry.request, entry.response ?? entry.transportError, tab); $('copyPayload').onclick = () => copy(JSON.stringify(value, null, 2));
}
function copyField(value, label) {
  return `<div class="guide-field"><pre>${escape(value)}</pre><button class="lens-button" data-size="sm" data-priority="secondary" type="button" aria-label="Copy ${escape(label)}">Copy</button></div>`;
}
$('setupContent').addEventListener('click', async event => {
  const button = event.target.closest('.guide-field button');
  if (!button) return;
  const ok = await copy(button.previousElementSibling.textContent);
  button.textContent = ok ? 'Copied' : 'Select text to copy';
  setTimeout(() => { button.textContent = 'Copy'; }, 1800);
});
function setup(mode = 'direct') {
  $('setup').querySelectorAll('[data-setup]').forEach(b => { const current = b.dataset.setup === mode; b.classList.toggle('selected', current); b.setAttribute('aria-pressed', String(current)); });
  const cwd = config.cli.replace(/\/src\/cli.js$/, '');
  if (mode === 'direct') {
    $('setupContent').innerHTML = '<h3>Connect without changing your agent</h3><p>Lens can initialize its own MCP session, authenticate, discover tools and run requests directly. Use proxy mode to observe traffic from an existing agent.</p><button class="lens-button" data-size="md" data-priority="primary" id="openDirectClient">Open direct client →</button>';
    $('openDirectClient').onclick = () => { $('setup').close(); $('directClientButton').click(); };
  } else if (mode === 'stdio') {
    const example = { mcpServers: { 'my-server': { command: 'node', args: [config.cli, '--name', 'my-server', '--hub', location.origin, '--', 'npx', '-y', 'your-mcp-server'] } } };
    $('setupContent').innerHTML = `<h3>Wrap the command in your MCP client configuration</h3><p>Replace <code>your-mcp-server</code> with your server package. Keep its arguments and environment variables.</p>${copyField(JSON.stringify(example,null,2), 'configuration')}<p>Restart the server in your client after updating its configuration.</p>`;
  } else if (mode === 'http') {
    $('setupContent').innerHTML = `<h3>1. Start Lens with your upstream server</h3>${copyField('npm start -- --upstream https://your-server.example/mcp', 'startup command')}<h3>2. Point your MCP client at the proxy</h3>${copyField(location.origin + '/mcp', 'proxy URL')}<p>Keep your client’s authentication settings. Session and protocol headers pass through automatically.</p><p>Current upstream</p>${config.upstream ? copyField(config.upstream, 'current upstream URL') : '<p>Not configured — restart with --upstream.</p>'}`;
  } else {
    $('setupContent').innerHTML = `<h3>See real traffic from the included demo server</h3><p>Run this in a second terminal while Lens is running:</p>${copyField("cd '" + cwd.replaceAll("'", "'\\''") + "'\nnpm run demo" + (config.port===4318?'':' -- --port '+config.port), 'demo commands')}<p>The demo sends a real MCP initialization, tool discovery, concurrent tool calls, a tool error and a notification through the stdio proxy.</p>`;
  }
  if (!$('setup').open) $('setup').showModal();
}
for (const id of ['connect','setupButton','emptyConnect']) $(id).onclick = () => setup();
$('demoGuide').onclick = () => setup('demo'); $('closeSetup').onclick = () => $('setup').close(); $('setup').querySelectorAll('[data-setup]').forEach(b => b.onclick = () => setup(b.dataset.setup));
const main = document.querySelector('main');
const navigation = document.querySelectorAll('.lens-sidebar__list .lens-sidebar__item');
function selectPage(button) {
  for (const item of navigation) {
    item.classList.toggle('active', item === button);
    item.dataset.active=String(item===button);
    if (item === button) item.setAttribute('aria-current','page');
    else item.removeAttribute('aria-current');
  }
  main.classList.toggle('workspace-mode',!!button.dataset.page);
  main.classList.toggle('collection-mode', button === $('collectionOpen'));
  main.classList.toggle('bench-mode', button === $('benchOpen'));
  main.classList.toggle('eval-mode', button === $('evalOpen'));
  main.classList.toggle('optimizer-mode', button === $('optimizerOpen'));
  main.classList.toggle('performance-mode', button === $('performanceOpen'));
  main.classList.toggle('history-mode', button === $('historyOpen'));
  main.classList.toggle('playground-mode', button === $('playgroundButton'));
  main.scrollTop = 0;
}
for (const button of navigation) button.addEventListener('click', () => {
  if (button !== $('directClientButton') && !$('clientPanel').hidden) $('hideClient').click();
  selectPage(button);
  if (button===$('directClientButton')) render();
});
$('hideClient').addEventListener('click', () => selectPage($('allTraffic')));
selectPage($('allTraffic'));
$('allTraffic').onclick = () => { selectedServer = ''; render(); };
$('search').oninput = renderRows; $('status').onchange = renderRows; $('transport').onchange = renderRows;
$('pause').onclick = () => { paused = !paused; $('pause').replaceChildren(icon(paused?'play':'pause'),paused?'Resume view':'Pause view');$('liveBadge').dataset.color=paused?'orange':'green'; $('liveBadge').textContent = paused ? 'Paused' : 'Live'; if (!paused) refresh(); };
$('clear').onclick = async () => { if (!confirm('Clear all captured calls from memory?')) return; try { const response = await fetch('/api/clear',{method:'POST',headers:{Authorization:`Bearer ${config.token}`}}); if (!response.ok) throw Error(); entries = []; selected = undefined; render(); $('memory').textContent = '0 KB buffered'; } catch { toast('Could not clear capture'); } };
$('export').onclick = () => { const blob = new Blob([shareJSON({format:'mcp-lens/v1',exportedAt:new Date().toISOString(),entries},2)],{type:'application/json'}); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href=url; link.download=`mcp-lens-${new Date().toISOString().replace(/[:.]/g,'-')}.capture.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url),1000); toast('Capture exported'); };
document.addEventListener('keydown', e => { if (e.key === '/' && !['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName) && !$('setup').open) { e.preventDefault(); $('search').focus(); } });
initUI();
try { config = await (await fetch('/api/config')).json(); await mountProviders(config.token); mountHistory(config.token); mountCollections(config.token); mountEvaluations(config.token); mountOptimizer(config.token); mountPerformance(config.token, (id,side)=>{
    if (!entries.some(e=>e.id===id)) return false;
    $('search').value=id;
    $('status').value=$('transport').value='all';
    selected=id; tab=side;
    $('allTraffic').click();
    return true;
  }); mountPlayground({token:config.token}); mountDirectClient({token:config.token,onCapture:async () => { await refresh(); const entry = [...entries].reverse().find(e=>e.method==='tools/call'); if(entry){selected=entry.id;tab='response';render();} }});
  const query = new URLSearchParams(location.search);
  mountWorkspace(config.token);
  let benchmarkModule;
  $('benchOpen').onclick=async()=>{
    try {
      benchmarkModule??=import('./benchmarks.js').then(m=>m.mountBenchmarks(config.token));
      await (await benchmarkModule)();
    } catch(e) {benchmarkModule=null;$('bmStatus').textContent=e.message;}
  };
  const workspaceButton=Array.from(navigation).find(b=>b.dataset.page && query.has(b.dataset.page));
  if (workspaceButton) workspaceButton.click();
  else if (query.has('collections')) $('collectionOpen').click();
  else if (query.has('benchmarks')) $('benchOpen').click();
  else if (query.has('eval')) $('evalOpen').click();
  else if (query.has('optimizer')) $('optimizerOpen').click();
  else if (query.has('performance')) $('performanceOpen').click();
  else if (query.has('history')) $('historyOpen').click();
  else if (query.has('playground')) $('playgroundButton').click();
  else if (query.has('client')) $('directClientButton').click();
  await refresh(); const events = new EventSource('/api/events'); events.addEventListener('update', refresh); events.onopen = () => { revision = 0; $('liveBadge').textContent = paused ? 'Paused' : 'Live'; refresh(); }; events.onerror = () => { $('liveBadge').textContent = 'Reconnecting'; }; } catch { toast('Cannot connect. Start the local service and reload.'); }
