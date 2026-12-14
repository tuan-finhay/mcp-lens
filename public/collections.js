import {styleButton} from './ui.js';
import {schemaChanges} from './diff.js';
import {runCase} from './regression.js';
import {openPayloadReader} from './playground.js';

const $=id=>document.getElementById(id);
function el(tag,text='') {
  const node=document.createElement(tag);
  node.textContent=text;
  return node;
}
function button(label,fn) {
  const node=styleButton(el('button',label));
  node.onclick=fn;
  return node;
}
async function ask(title,notice,action,environment=false) {
  const dialog=$('collectionConfirm');
  $('collectionQuestion').textContent=title;
  $('collectionNotice').textContent=notice;
  $('collectionOk').textContent=action;
  $('environmentName').hidden=!environment;
  $('environmentName').value='';
  dialog.returnValue='';
  dialog.showModal();
  await new Promise(resolve=>dialog.addEventListener('close',resolve,{once:true}));
  return dialog.returnValue==='ok';
}
async function approve(test,server) {
  const dialog=$('replayConfirm');
  $('replayDestination').textContent=test.tool+' → '+[...(server.profiles || []),server.label,server.server+' #'+(server.id+1)].join(' · ');
  $('replayPreview').textContent=JSON.stringify(test.args,null,2);
  dialog.returnValue='';
  dialog.showModal();
  await new Promise(resolve=>dialog.addEventListener('close',resolve,{once:true}));
  return dialog.returnValue==='approve';
}
function showDiff(changes) {
  const details=el('details');
  details.append(el('summary',changes.length+' differences'));
  let offset=0;
  function more() {
    for (const change of changes.slice(offset,offset+50)) {
      const {type,path,a,b}=change;
      details.append(el('strong',type+' · '+path),el('pre',JSON.stringify({before:a,after:b},null,2)));
    }
    offset+=50;
    if (offset<changes.length) details.append(button('More',e=>{e.target.remove();more();}));
  }
  details.addEventListener('toggle',()=>{if (!offset) more();});
  return details;
}
export function mountCollections(token) {
  const target=$('collectionTarget'),collection=$('collectionName'),status=$('collectionStatus');
  const before=$('snapshotBefore'),after=$('snapshotAfter'),changes=$('schemaChanges');
  let state,rows=[],busy=false,stop=false,revision=0;
  async function post(path,data={}) {
    const res=await fetch('/api/'+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)});
    if (!res.ok) throw Error(await res.text());
    return res.json();
  }
  const api=(path,data)=>post('collections/'+path,data);
  const action=fn=>async()=>{
    if (busy) return;
    status.textContent='';
    try {await fn();} catch(e) {status.textContent=e.message;}
  };
  function chosen() {
    const server=state.targets.find(t=>String(t.id)===target.value);
    if (!server) throw Error('Choose a connected target first.');
    return server;
  }
  async function cases() {
    const id=++revision;
    $('collectionSummary').textContent='';
    $('caseRows').replaceChildren();
    rows=[];
    const tests=collection.value ? await api('list',{collection:collection.value}) : [];
    if (id!==revision) return;
    if (!tests.length) $('caseRows').append(el('p','No cases yet. Open a captured tools/call and select Replay & Compare → Save as test case.'));
    for (const test of tests) {
      const row=el('article'),label=el('label'),check=el('input'),out=el('div');
      check.type='checkbox';check.checked=true;
      label.append(check,' '+test.title+' · '+test.tool);
      row.append(label,button('Baseline',()=>openPayloadReader(test.title,test.args,test.expected,'response')),
        button('Delete',action(async()=>{
          if (await ask('Delete test case?',test.title+' · '+collection.value,'Delete')) {
            await api('remove',{id:test.id});await refresh();
          }
        })));
      if (test.ignore) row.append(el('small','Ignored · '+test.ignore));
      row.append(out);
      $('caseRows').append(row);
      rows.push({test,check,out});
    }
  }
  async function refresh() {
    const data=await api('state');
    if (busy) return;
    const prior=state?.targets.find(t=>String(t.id)===target.value);
    state=data;
    const old=collection.value;
    target.replaceChildren(new Option('Choose target environment or server',''),...data.targets.map(s=>new Option(
      [...s.profiles,s.label,s.server+' #'+(s.id+1)].join(' · '),s.id)));
    if (prior && data.targets.some(t=>t.session===prior.session)) target.value=String(prior.id);
    $('profileList').replaceChildren(...data.profiles.map(name=>button(name+(data.targets.some(t=>t.profiles.includes(name))?'':' · offline')+' ×',action(async()=>{
      if (await ask('Remove environment?',name+' · The MCP connection will be kept.','Remove')) {
        await api('unprofile',{name});await refresh();
      }
    }))));
    collection.replaceChildren(...data.collections.map(c=>new Option(c.name+' · '+c.count,c.name)));
    if (data.collections.some(c=>c.name===old)) collection.value=old;
    const options=()=>data.snapshots.map(s=>new Option(s.label+' · '+s.server+' · '+new Date(s.at).toLocaleString(),s.id));
    before.replaceChildren(...options());
    after.replaceChildren(new Option('Connected target',''),...options());
    changes.replaceChildren();
    await cases();
  }
  $('collectionOpen').onclick=$('collectionRefresh').onclick=action(refresh);
  collection.onchange=action(cases);
  $('profileAdd').onclick=action(async()=>{
    const server=chosen();
    if (await ask('Name environment',target.selectedOptions[0].text+' · Bound to this endpoint and server slot.','Save',true)) {
      await api('profile',{...server,name:$('environmentName').value}); await refresh();
    }
  });
  $('collectionStop').onclick=()=>{stop=true;};
  $('collectionRun').onclick=action(async()=>{
    const server=chosen(),selected=rows.filter(r=>r.check.checked);
    if (!selected.length) throw Error('Select at least one case.');
    const destination=target.selectedOptions[0].text;
    if (!await ask('Run '+selected.length+' test cases?',destination+' · Real tool calls may change data. Each tool follows its current approval policy.','Run tests')) return;
    busy=true;stop=false;
    const controls=[...$('collectionPanel').querySelectorAll('button,input,select')].filter(b=>b.id!=='collectionStop');
    for (const control of controls) control.disabled=true;
    $('collectionStop').hidden=false;
    let done=0,passed=0,skipped=0;
    for (const r of rows) r.out.replaceChildren();
    try {
      for (const {test,out} of selected) {
        if (stop) break;
        out.textContent='Running…';
        try {
          const result=await runCase(test,server,post,approve);
          if (result.status==='Passed') passed++;
          if (result.status==='Skipped') skipped++;
          out.replaceChildren(el('strong',result.status));
          if (result.metrics) {
            out.append(' · '+result.duration+' ms · '+result.metrics.bytes+' B · ≈ '+result.metrics.tokens+' tokens ',
              button('Actual',()=>openPayloadReader(test.title,test.args,result.result,'response')));
            if (result.changes.length) out.append(showDiff(result.changes));
          }
        } catch(error) {out.textContent='Error · '+error.message;}
        done++;
        $('collectionSummary').textContent=destination+' · '+done+'/'+selected.length+' · '+passed+' passed · '+(done-passed-skipped)+' failed · '+skipped+' skipped';
      }
    } finally {
      busy=false;
      for (const control of controls) control.disabled=false;
      $('collectionStop').hidden=true;
      if (stop) status.textContent='Stopped after current call.';
    }
  });
  for (const id of ['collectionTab','schemaTab']) $(id).onclick=()=>{
    const schema=id==='schemaTab';
    $('collectionCases').hidden=schema;
    $('collectionSchemas').hidden=!schema;
    $('collectionTab').setAttribute('aria-pressed',String(!schema));
    $('schemaTab').setAttribute('aria-pressed',String(schema));
  };
  $('snapshotSave').onclick=action(async()=>{
    await api('snapshot',{...chosen(),name:$('snapshotName').value});
    $('snapshotName').value='';await refresh();
  });
  $('snapshotDrop').onclick=action(async()=>{
    if (before.value && await ask('Delete snapshot?',before.selectedOptions[0].text,'Delete')) {
      await api('drop',{snapshot:before.value});await refresh();
    }
  });
  before.onchange=after.onchange=target.onchange=()=>changes.replaceChildren();
  $('schemaCompare').onclick=action(async()=>{
    if (!before.value) throw Error('Save a baseline snapshot first.');
    const [a,b]=await Promise.all([api('schemas',{snapshot:before.value}),api('schemas',after.value ? {snapshot:after.value} : chosen())]);
    const diff=schemaChanges(a,b);
    changes.replaceChildren(el('p',diff.length+' changed tools · '+diff.filter(t=>t.risks.length).length+' potentially breaking. Review the full diff before release.'));
    for (const t of diff) {
      const row=el('article');
      row.append(el('strong',t.kind+' · '+t.name));
      for (const risk of t.risks) row.append(el('p',risk));
      row.append(showDiff(t.diff));
      changes.append(row);
    }
  });
}
