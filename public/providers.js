import {styleButton,inputField,icon} from './ui.js';
// Curated for Chat Completions. Suggestions only, never a model allowlist.
// https://developers.openai.com/api/docs/models
// https://platform.claude.com/docs/en/api/openai-sdk
const presets={
  openai:{url:'https://api.openai.com/v1',
    defaultModel:'gpt-6-luna',
    test:['gpt-6.3-astra','gpt-6.2-sol','gpt-6.2-astra','gpt-6.1-sol','gpt-6.1-terra',
      'gpt-6-astra','gpt-6-luna','gpt-6-sol','gpt-5.5','gpt-5.4','gpt-5.4-mini','gpt-5.2'],
    extraJudge:['chat-latest']},
  anthropic:{url:'https://api.anthropic.com/v1',
    defaultModel:'claude-sonnet-5-5',
    test:['claude-sonnet-5-5','claude-haiku-5-5','claude-opus-5-5','claude-fable-5-2']}
};
function presetFor(url){
  try{
    const origin=new URL(url).origin;
    return Object.keys(presets).find(key=>new URL(presets[key].url).origin===origin);
  }catch{return undefined;}
}
export function suggestions(url,judge=false){
  const preset=presets[presetFor(url)];
  return preset?[...preset.test,...(judge?preset.extraJudge||[]:[])]:null;
}

// This is a display filter only. Providers do not consistently advertise tool support.
const specializedModel=/(?:^|[^a-z0-9])(?:embeddings?|whisper|tts|stt|speech|transcrib(?:e|er)|transcription|moderation|image|audio|voice|live|real[-_ ]?time|sora|video|dall-e|babbage|davinci|rerank)(?=$|[^a-z0-9]|v?\d)/i;

export function visibleModels(data,all=false,query='') {
  const ids=new Set(data.models),term=query.trim().toLowerCase();
  return data.models.filter(id=>{
    if(!id.toLowerCase().includes(term))return false;
    if(all)return true;
    const alias=id.replace(/-\d{4}-\d{2}-\d{2}$/,'');
    if(alias!==id && ids.has(alias))return false;
    if(data.shutdown?.[id])return false;
    return !specializedModel.test(id);
  });
}

const $=id=>document.getElementById(id);
let token,library={providers:[]},panel,editing,draft;
const updates=new EventTarget();
export const onProviders=fn=>updates.addEventListener('change',fn);
export const provider=id=>library.providers.find(p=>p.id===(id||library.defaultId));
export function options(select,id=select.value,label){
  const selected=provider(id);
  select.replaceChildren(new Option(label||('Default · '+(provider()?.name||'Set in Settings')),''),
    ...library.providers.map(p=>new Option(p.name,p.id)));
  if(id&&!selected)select.add(new Option('Missing provider · select another',id));
  select.value=id;
  select.title=selected?.baseUrl||'';
}
async function api(action,data={}){
  const r=await fetch('/api/'+action,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)});
  if(!r.ok)throw Error(await r.text());
  return r.json();
}
export const models=id=>api('providers/models',{id});
function update(state){
  library=state;
  updates.dispatchEvent(new Event('change'));
  if(panel)render();
}
export async function mountProviders(auth){
  token=auth;
  setupEditor();
  try{update(await api('providers/state'));}catch(e){library.error=e.message;}
}
function el(tag,text){
  const item=document.createElement(tag);
  if(text)item.textContent=text;
  return item;
}
function button(text,action){
  const b=styleButton(el('button',text));b.type='button';b.onclick=action;return b;
}
export function modelChoice(container,label,modelId,parent,onChange){
  const box=$(container),select=el('select'),input=el('input'),status=el('small');
  select.id=container+'Provider';select.setAttribute('aria-label',label+' provider');
  input.id=modelId;input.setAttribute('aria-label',label+' model');
  const combo=mountModelCombo(input,label,modelId+'List');
  const read=()=>({providerId:select.value,model:input.value.trim()||undefined});
  const current=()=>provider(select.value||parent?.read().providerId);
  const model=()=>read().model||(!select.value&&parent?parent.model():current()?.model);
  let revision=0;
  function refresh(){
    revision++;
    options(select,select.value,parent?'Use A provider':null);
    if(parent&&!select.value)select.title=parent.current()?.baseUrl||'';
    input.placeholder=(!select.value&&parent?parent.model():current()?.model)||'Enter model ID';
    const ids=suggestions(current()?.baseUrl);
    fetchButton.hidden=!!ids;
    combo.set(ids||[]);status.textContent='';
    box.dispatchEvent(new Event('selection'));
  }
  const fetchButton=button('Fetch models',async()=>{
    const seq=++revision;
    fetchButton.disabled=true;
    try{
      const data=await models(select.value || parent?.read().providerId || '');
      if(seq!==revision)return;
      const ids=visibleModels(data);
      combo.set(ids);
      status.textContent=ids.length+' / '+data.models.length;

    }catch(e){if(seq===revision)status.textContent=e.message;}
    finally{fetchButton.disabled=false;}
  });
  select.onchange=()=>{input.value='';refresh();onChange?.();};
  input.oninput=()=>{box.dispatchEvent(new Event('selection'));onChange?.();};
  parent?.box.addEventListener('selection',()=>{if(!select.value)refresh();});
  box.append(el('strong',label),select,combo.box,fetchButton,status);
  onProviders(refresh);refresh();
  return {box,read,current,model,set(id='',value=''){options(select,id);input.value=value;refresh();},
    disable(active){combo.disable(active);select.disabled=fetchButton.disabled=active;}};
}
export async function providerPanel(){
  panel=el('section');panel.className='provider-list';
  update(await api('providers/state'));
  return panel;
}
function render(){
  const header=el('div'),add=button('Add provider',()=>edit());
  add.classList.add('primary');add.dataset.priority='primary';header.className='provider-head';
  header.append(el('h2','LLM providers'),add);
  const note=el('p',library.error||('Choose the default for Playground, Evaluations and Benchmarks. Each can override it. · '+library.storage));
  panel.replaceChildren(header,note);
  for(const p of library.providers){
    const row=el('div'),detail=el('div'),actions=el('div');
    row.className='workspace-row';actions.className='provider-actions';
    detail.append(el('strong',p.name),el('p',p.baseUrl+' · '+(p.hasKey?'Key configured':'No key')));
    const model=el('div');
    model.className='provider-defaults';
    model.append(el('span','Test'),el('code',p.model||'Choose a model'),el('span','Judge'),el('code',p.judgeModel||'Same as test'));
    if(p.id===library.defaultId)actions.append(el('strong','Default'));
    else if(p.model)actions.append(button('Make default',async()=>{
      try{update(await api('providers/default',{id:p.id,version:library.version}));}catch(e){note.textContent=e.message;}
    }));
    actions.append(button('Edit',()=>edit(p)));
    row.append(detail,model,actions);panel.append(row);
  }
}
function ratesChanged(){
  const rates=editing?.baseUrl===$('pgBaseUrl').value && editing.model===$('pgModel').value ? editing.rates : null;
  $('pgInputRate').value=rates?.input??'';$('pgOutputRate').value=rates?.output??'';
}
function savedState(){
  $('pgKey').value='';
  $('pgKey').placeholder=editing?.hasKey?'Key configured · leave blank to keep it':'API key (optional for local providers)';
  $('pgMakeDefault').checked=!library.defaultId||editing?.id===library.defaultId;
  $('pgMakeDefault').disabled=$('pgMakeDefault').checked;
  $('pgMakeDefault').parentElement.hidden=$('pgMakeDefault').disabled;
  $('pgEditorTitle').textContent=editing?'Edit provider':'Add provider';
  $('pgForget').hidden=!editing;$('pgForget').textContent='Remove provider';
}
function edit(p){
  editing=p;
  $('pgConfigForm').reset();
  $('pgAdvanced').open=false;
  resetModels();savedState();
  if(p){
    $('pgProviderName').value=p.name;$('pgBaseUrl').value=p.baseUrl;
    if(p.model){
      for(const k of ['model','maxRounds','maxTokens','tokenParameter','reasoningEffort'])$('pg'+k[0].toUpperCase()+k.slice(1)).value=p[k];
      $('pgIncludeUsage').checked=p.includeUsage;
      $('pgJudgeModel').value=p.judgeModel||'';
    }
  }
  if(!p)$('pgModel').value=presets.openai.defaultModel;
  updatePreset();ratesChanged();showRecommendation();
  $('pgModelsStatus').textContent='Fetch available models or enter a default ID below.';
  $('pgConfigStatus').textContent=library.error||library.storage+' · Save & test sends one model request.';
  $('pgSettings').showModal();
  $('pgSettings').scrollTop=0;
}
export function mountModelCombo(input,label,listId,emptyLabel=()=>input.placeholder==='Enter model ID'?'Use default':'Default · '+input.placeholder){
  return mountCombo(input,label+' models',listId,{
    matches(catalog,term,value){
      const items=catalog.filter(id=>id.toLowerCase().includes(term));
      if(value&&!catalog.includes(value))items.push(value);
      if(!term&&emptyLabel)items.unshift('');
      return items;
    },
    render(row,id,catalog){
      row.textContent=!id?emptyLabel():id===input.value.trim()&&!catalog.includes(id)?'Use “'+id+'”':id;
    },
    selected:id=>id===input.value.trim(),
    choose(id){
      input.value=id;
      input.dispatchEvent(new Event('input',{bubbles:true}));
    },
    empty:'Enter a model ID or fetch models first.'
  });
}

export function mountCombo(input,label,listId,config){
  const toggle=styleButton(el('button'),'ghost'),list=el('div');
  input.autocomplete='off';input.spellcheck=false;input.maxLength=200;
  input.setAttribute('role','combobox');
  input.setAttribute('aria-controls',listId);
  input.setAttribute('aria-autocomplete','list');
  toggle.type='button';toggle.tabIndex=-1;
  toggle.setAttribute('aria-label','Show '+label);
  list.id=listId;list.setAttribute('role','listbox');list.setAttribute('aria-label',label);
  toggle.dataset.iconOnly='true';
  toggle.append(icon('arrow-down-s'));
  const box=inputField(input,toggle);
  box.classList.add('model-combo');
  box.append(list);
  let choosing=false;
  let catalog=[],active=-1,items=[],searching=false;
  function close(){
    list.hidden=true;
    config.restore?.();
    input.setAttribute('aria-expanded','false');
    input.removeAttribute('aria-activedescendant');
    active=-1;
  }
  function highlight(index){
    list.children[active]?.classList.remove('highlight');
    active=index;
    const row=list.children[index];
    row.classList.add('highlight');
    row.scrollIntoView({block:'nearest'});
    input.setAttribute('aria-activedescendant',row.id);
  }
  function choose(index){
    choosing=true;
    try{config.choose(items[index]);}finally{choosing=false;}
    close();
    input.focus();
  }
  function open(filter=false){
    const value=input.value.trim(),term=filter?value.toLowerCase():'';
    searching=filter;
    items=config.matches(catalog,term,value);
    active=-1;
    input.removeAttribute('aria-activedescendant');
    const rows=items.map((id,i)=>{
      const row=el('div');
      config.render(row,id,catalog);
      row.id=list.id+'-'+i;
      row.setAttribute('role','option');
      row.setAttribute('aria-selected',String(config.selected(id)));
      row.onclick=()=>choose(i);
      return row;
    });
    if(!rows.length)rows.push(el('small',config.empty));
    list.replaceChildren(...rows);
    const panel=input.closest('dialog,#evalPanel,#benchPanel,main');
    const bounds=panel.getBoundingClientRect(),rect=input.getBoundingClientRect();
    const below=Math.min(innerHeight,bounds.bottom)-rect.bottom,above=rect.top-Math.max(0,bounds.top);
    const up=below<170&&above>below;
    list.classList.toggle('above',up);
    list.style.maxHeight=Math.max(75,Math.min(config.height||216,(up?above:below)-10))+'px';
    list.hidden=false;
    list.scrollTop=0;
    input.setAttribute('aria-expanded','true');
    if(config.restore&&!filter){
      const selected=list.querySelector('[aria-selected=true]');
      if(selected)list.scrollTop=Math.max(0,selected.offsetTop-(list.clientHeight-selected.offsetHeight)/2);
    }
  }
  list.onmousedown=e=>e.preventDefault();
  toggle.onmousedown=e=>e.preventDefault();
  function show(){input.focus();input.select();open();}
  toggle.onclick=()=>list.hidden?show():close();
  input.onclick=()=>{if(list.hidden){input.select();open();}};
  input.onblur=close;
  input.addEventListener('input',()=>{if(!choosing)open(true);});
  input.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();
      if(list.hidden)open();
      if(items.length)highlight(e.key==='ArrowDown'?(active+1)%items.length:active<=0?items.length-1:active-1);
    }else if(!list.hidden&&e.key==='Enter'){
      e.preventDefault();
      if(active>=0)choose(active);
      else if(config.selectFirst&&searching&&items.length&&input.value.trim())choose(0);
      else close();
    }else if(!list.hidden&&e.key==='Escape'){
      e.preventDefault();e.stopPropagation();close();
    }
  };
  close();
  return {box,set(ids){catalog=ids;close();list.replaceChildren();},
    disable(active){input.disabled=toggle.disabled=active;if(active)close();}};

}
let setTestOptions,setJudgeOptions;
function updatePreset(){
  const url=$('pgBaseUrl').value;
  const key=presetFor(url);
  $('pgPreset').value=key||'custom';
  $('pgCustomModels').hidden=!!key;
  $('pgCustomUrl').hidden=!!key && url===presets[key].url && document.activeElement!==$('pgBaseUrl');
  setTestOptions(suggestions(url)||[]);
  setJudgeOptions(suggestions(url,true)||[]);
}
let resetModels;
const runtimeDefaults=['pgMaxRounds','pgMaxTokens','pgTokenParameter','pgReasoningEffort','pgIncludeUsage'];
function recommended(field){
  if(field.type==='checkbox')return field.defaultChecked;
  if(field.tagName==='SELECT')return field.options[0].value;
  return field.defaultValue;
}
function showRecommendation(){
  const same=runtimeDefaults.every(id=>{
    const field=$(id);
    return (field.type==='checkbox'?field.checked:field.value)===recommended(field);
  });
  $('pgAdvancedState').textContent=same?'Recommended':'Custom';
  $('pgRecommended').disabled=same;
}
function setupEditor(){
  setTestOptions=mountModelCombo($('pgModel'),'test','pgTestOptions',null).set;
  setJudgeOptions=mountModelCombo($('pgJudgeModel'),'judge','pgJudgeOptions',()=>'Same as test model').set;
  $('pgRecommended').onclick=()=>{
    for(const id of runtimeDefaults){
      const field=$(id);
      if(field.type==='checkbox')field.checked=recommended(field);
      else field.value=recommended(field);
    }
    showRecommendation();
  };
  $('pgAdvanced').addEventListener('input',showRecommendation);
  $('pgAdvanced').addEventListener('invalid',()=>{$('pgAdvanced').open=true;},true);
  $('pgCloseSettings').onclick=()=>$('pgSettings').close();
  $('pgSettings').onclose=()=>{$('pgKey').value='';draft=null;};
  $('pgForget').onclick=async()=>{
    if($('pgForget').textContent==='Remove provider'){
      $('pgForget').textContent='Confirm removal';
      $('pgConfigStatus').textContent='Remove '+editing.name+' and its key? Saved suites referencing this provider will need a new selection.';
      return;
    }
    try{update(await api('providers/remove',{id:editing.id,version:library.version}));$('pgSettings').close();}
    catch(e){$('pgConfigStatus').textContent=e.message;}
  };
  async function save(test){
    if(!$('pgConfigForm').reportValidity())return;
    const buttons=$('pgConfigForm').querySelectorAll('button');
    buttons.forEach(b=>b.disabled=true);
    try{
      const state=await api('providers/save',{...configInput(),id:editing?.id,draft,version:library.version,
        name:$('pgProviderName').value,makeDefault:$('pgMakeDefault').checked});
      update(state);editing=provider(state.id);draft=null;savedState();
      $('pgConfigStatus').textContent='Saved · '+library.storage;
      if(test){
        await api('playground/run',{test:true,providerId:editing.id});
        $('pgSettings').close();$('playgroundButton').click();
      }
    }catch(e){$('pgConfigStatus').textContent=e.message;}
    finally{buttons.forEach(b=>b.disabled=false);}
  }
  function configInput(){
    const input=$('pgInputRate').value,output=$('pgOutputRate').value;
    if (!!input!==!!output){$('pgAdvanced').open=true;throw Error('Set both prices or leave both blank.');}
    return {rates:input ? {input:Number(input),output:Number(output)} : undefined,baseUrl:$('pgBaseUrl').value,model:$('pgModel').value,judgeModel:$('pgJudgeModel').value,...($('pgKey').value ? {apiKey:$('pgKey').value} : {}),maxRounds:Number($('pgMaxRounds').value),maxTokens:Number($('pgMaxTokens').value),tokenParameter:$('pgTokenParameter').value,reasoningEffort:$('pgReasoningEffort').value,includeUsage:$('pgIncludeUsage').checked};}
  let modelData;
  function filterModels(){
    if(!modelData)return;
    const ids=visibleModels(modelData,$('pgAllModels').checked);
    setTestOptions(ids);setJudgeOptions(ids);
    $('pgModelCount').textContent=ids.length+' / '+modelData.models.length;
  }
  $('pgAllModels').onchange=filterModels;
  resetModels=()=>{ updatePreset();$('pgAllModels').checked=false;draft=null; modelData=null;$('pgFilters').hidden=true;$('pgModelsStatus').textContent='Connection changed. Fetch models again, or enter an ID manually.'; }
  $('pgPreset').onchange=()=>{
    const url=presets[$('pgPreset').value]?.url||'';
    $('pgBaseUrl').value=url;
    if(!$('pgRecommended').disabled)$('pgRecommended').click();
    $('pgModel').value=presets[presetFor(url)]?.defaultModel||'';
    $('pgJudgeModel').value='';
    $('pgBaseUrl').dispatchEvent(new Event('input'));
    if(!url)$('pgBaseUrl').focus();
  };
  $('pgBaseUrl').addEventListener('input',()=>{
    $('pgKey').value='';
    $('pgKey').placeholder=editing?.hasKey&&editing.baseUrl===$('pgBaseUrl').value?'Key configured · leave blank to keep it':'Enter API key';
  });
  $('pgBaseUrl').addEventListener('input',ratesChanged);$('pgBaseUrl').addEventListener('input',resetModels);$('pgKey').addEventListener('input',resetModels);
  $('pgModel').addEventListener('input',ratesChanged);

  $('pgFetchModels').onclick=async()=>{
    const baseUrl=$('pgBaseUrl').value,apiKey=$('pgKey').value;
    if($('pgPreset').value!=='custom')return;
    $('pgFetchModels').disabled=true;$('pgFetchModels').textContent='Fetching…';$('pgModelsStatus').textContent='Loading models from provider…';
    try{
      const target=editing;
      const data=await api('providers/models',{id:editing?.id,baseUrl,draft,...(apiKey?{apiKey}:{})});
      if(target!==editing||!$('pgSettings').open||baseUrl!==$('pgBaseUrl').value || apiKey!==$('pgKey').value)return;
      draft=data.draft;$('pgKey').value='';$('pgKey').placeholder=data.hasKey?'Key configured · leave blank to keep it':'API key (optional for local providers)';
      modelData={models:data.models,shutdown:data.shutdown};
      $('pgFilters').hidden=!data.models.length;
      filterModels();
      $('pgModelsStatus').textContent=(data.models.length ? `${data.models.length} models loaded${data.truncated?' (list limited to 5,000)':''}. Select one below.` : 'No models returned. Enter a model ID manually.');
    }catch(e){$('pgModelsStatus').textContent=`${e.message} You can still enter a model ID manually.`;}
    finally{$('pgFetchModels').disabled=false;$('pgFetchModels').textContent='Fetch models →';}
  };
  $('pgConfigForm').onsubmit=e=>{e.preventDefault();save(false);};$('pgTest').onclick=()=>save(true);
}
