import {styleButton} from './ui.js';
import { annotationDefaults, approvalReasons, canRunWithoutApproval, wasSelected } from './tool-policy.js';

const $ = id => document.getElementById(id);
const modes = [['default','MCP default'],['ask','Always ask'],['auto','Auto-run']];

export function mountPermissions({token, selectedSlot, close}) {
  const dialog = $('connectionSettings');
  let generation = 0;
  let profile, slot, saving = false;
  function matches(tool) {
    const group = $('permGroup').value;
    const text = [tool.name, tool.title, tool.description].join(' ').toLowerCase();
    return text.includes($('permSearch').value.trim().toLowerCase()) &&
      (group === 'all' || (tool.annotations?.readOnlyHint === true) === (group === 'read'));
  }
  function inspect(tool) {
      const hints = tool.annotations ?? {};
      $('annotationTool').textContent = (tool.rawName || tool.name) + ' · ' + profile.label;
      $('annotationRows').replaceChildren(...Object.entries(annotationDefaults).map(([key, fallback]) => {
        const row = document.createElement('tr');
        const declared = Object.hasOwn(hints, key);
        for (const text of [key, String(declared ? hints[key] : fallback), declared ? 'MCP server' : 'MCP default']) {
          row.insertCell().textContent = text;
        }
        return row;
      }));
      const reasons = approvalReasons(tool);
      $('annotationDecision').textContent = reasons.length ? 'Ask before running' : 'Read-only';
      if (!reasons.length) reasons.push('The server declares readOnlyHint: true and openWorldHint: false, without a conflicting destructive declaration. Lens can run this tool once selected.');
      if (hints.readOnlyHint === true) reasons.push('MCP defines destructiveHint and idempotentHint for tools that can write. Their default values do not override a read-only declaration.');
      $('annotationReasons').replaceChildren(...reasons.map(text => {
        const item = document.createElement('li');
        item.textContent = text;
        return item;
      }));
      $('annotationRaw').textContent = tool.annotations == null ? 'No annotations supplied.' : JSON.stringify(hints, null, 2);
      $('toolAnnotations').querySelector('details').open = false;
      $('toolAnnotations').showModal();
  }
  const selectAll = $('permAll');
  function syncSelection(visible) {
    const count = visible.filter(tool => tool.exposed).length;
    selectAll.disabled = !visible.length;
    selectAll.checked = count > 0 && count === visible.length;
    selectAll.indeterminate = count > 0 && count < visible.length;
    $('permCount').textContent = visible.length ? count + '/' + visible.length : '';
  }
  function render() {
    if (!profile) return;
    const visible = profile.tools.filter(matches);
    $('permScope').textContent = visible.length + ' matching / ' + profile.tools.length + ' tools';
    $('permBulk').disabled = !visible.length;
    syncSelection(visible);
    const rows = visible.map(tool => {
      const row = document.createElement('div');
      row.className = 'perm-row';
      const label = document.createElement('label');
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = tool.exposed;
      check.onchange = () => { tool.exposed = check.checked; syncSelection(visible); };
      label.append(check, tool.name);
      const description = document.createElement('span');
      description.textContent = tool.description || '';
      description.title = description.textContent;
      const policy = document.createElement('select');
      policy.setAttribute('aria-label','Policy for ' + tool.name);
      policy.replaceChildren(...modes.map(([value,text]) => new Option(text,value)));
      policy.value = tool.mode;
      policy.onchange = () => { tool.mode = policy.value; };
      const info = styleButton(document.createElement('button'));
      info.textContent = canRunWithoutApproval(tool) ? 'Read-only' : 'Ask before running';
      info.title = 'Inspect MCP annotations';
      info.onclick = () => inspect(tool);
      const policyCell = document.createElement('div');
      policyCell.className = 'perm-policy';
      policyCell.append(policy);
      const defaultCell = document.createElement('div');
      defaultCell.className = 'perm-default';
      defaultCell.append(info);
      info.setAttribute('aria-label', 'MCP default: ' + info.textContent + ' for ' + tool.name);
      row.append(label, description, policyCell, defaultCell);
      return row;
    });
    $('permItems').replaceChildren(...rows);
  }
  async function load() {
    if (profile) return;
    const request = ++generation;
    $('permSave').disabled = true;
    $('permFeedback').textContent = 'Loading tools…';
    try {
      const requestedSlot = selectedSlot();
      const response = await fetch('/api/client/permissions?server=' + requestedSlot);
      if (!response.ok) throw Error(await response.text());
      const loaded = await response.json();
      if (requestedSlot !== selectedSlot() || !dialog.open || request !== generation) return;
      slot = requestedSlot;
      profile = loaded;
      if (profile.hasSelection === false) {
        try {
          const legacy = JSON.parse(localStorage.getItem('mcp-lens:tool-selection:v1:' + slot));
          if (Array.isArray(legacy)) {
            const selected = new Map(legacy);
            for (const tool of profile.tools) tool.exposed = wasSelected(tool, selected);
          }
        } catch { /* No legacy browser preferences. */ }
      }

      $('permEnabled').checked = profile.enabled;
      $('permGroup').value = 'all';
      $('permSearch').value = '';
      $('permFeedback').textContent = '';
      for (const id of ['permEnabled','permGroup','permSearch','permSave']) $(id).disabled = false;
      render();
    } catch (error) {
      if (request === generation) $('permFeedback').textContent = error.message;
    }
  }
  function reset() {
    generation++;
    profile = null;
    syncSelection([]);
    $('permItems').replaceChildren();
    $('permScope').textContent = '';
    for (const id of ['permEnabled','permGroup','permSearch','permBulk','permSave']) $(id).disabled = true;
    $('permBulk').value = '';
  }
  $('permSearch').oninput = render;
  $('permGroup').onchange = render;
  function applyBulk(action) {
    if (!profile || !action) return;
    for (const tool of profile.tools.filter(matches)) {
      if (action === 'include' || action === 'exclude') tool.exposed = action === 'include';
      else tool.mode = action;
    }
    render();
  }
  selectAll.onchange = () => applyBulk(selectAll.checked ? 'include' : 'exclude');
  $('permBulk').onchange = event => {
    applyBulk(event.target.value);
    event.target.value = '';
  };

  $('permSave').onclick = async () => {
    if (saving) return;
    saving = true;
    dialog.inert = true;
    try {
      const tools = profile.tools.map(({name, exposed, mode}) => ({name, exposed, mode}));
      const response = await fetch('/api/client/permissions?server=' + slot, {
        method:'POST', headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
        body:JSON.stringify({session:profile.session,revision:profile.revision,enabled:$('permEnabled').checked,tools})
      });
      if (!response.ok) throw Error(await response.text());
      close();
    } catch(error) { $('permFeedback').textContent = error.message; }
    finally { saving = false; dialog.inert = false; }
  };
  return {load, reset, isSaving:() => saving};
}
