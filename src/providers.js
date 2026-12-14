import {randomUUID} from 'node:crypto';
import {normalizeConnection,normalizeConfig,publicConfig,listModels,redact} from './llm.js';

export class Providers {
  constructor(pg){
    this.pg=pg;
    pg.storage??={};
    this.vault=pg.vault;
    this.entries=new Map();
    this.defaultId='';
    this.version=0;
    this.legacy=[];
    this.pending=Promise.resolve();
    this.drafts=new Map();
  }
  async restore(){
    if(!this.vault)return;
    try{
      const saved=await this.vault.read('llm');
      if(saved?.providers){
        for(const [id,p] of saved.providers)this.entries.set(id,{name:p.name,config:p.config.model?normalizeConfig(p.config):normalizeConnection(p.config)});
        this.defaultId=saved.defaultId;
        this.legacy=saved.cleanup||[];
      }else{
        if(saved?.config||saved?.draft){
          const config=saved.config?normalizeConfig(saved.config):normalizeConnection(saved.draft);
          this.entries.set('playground',{name:new URL(config.baseUrl).hostname,config});
          if(config.model)this.defaultId='playground';
          if(saved.config&&saved.draft&&(saved.draft.baseUrl!==config.baseUrl||saved.draft.apiKey!==config.apiKey))
            this.entries.set('draft',{name:'Saved connection',config:normalizeConnection(saved.draft)});
        }
        for(const role of ['test','judge']){
          const old=await this.vault.read('bench-'+role);
          if(old){
            this.entries.set(role,{name:'Benchmark '+role,config:normalizeConnection(old)});
            this.legacy.push('bench-'+role);
          }
        }
      }
      this.sync();
      if(saved?.providers)await this.cleanup();
    }catch{
      this.error='Cannot load all LLM profiles from Keychain. Check access and restart before editing.';
      this.pg.storage.error=this.error;
    }
  }
  async cleanup(){
    // Only remove old copies after the entire library is committed to Keychain.
    for(const name of [...this.legacy]){
      if(!['bench-test','bench-judge'].includes(name))continue;
      try{
        if(await this.vault.read(name))await this.vault.remove(name);
        this.legacy=this.legacy.filter(n=>n!==name);
      }catch{this.warning='An old benchmark credential could not be removed. Check Keychain access.';}
    }
  }
  sync(){
    const pg=this.pg;
    const next=this.entries.get(this.defaultId)?.config;
    pg.config=next?.model?next:null;
    pg.storage.saved=!!this.vault&&!!pg.config;
    pg.providerDraft=null;
    pg.connectionVersion=(pg.connectionVersion||0)+1;
    pg.changed?.();
  }
  state(){
    return {version:this.version,defaultId:this.defaultId,storage:this.vault?.backend||'Memory only',error:this.error||this.warning,
      providers:[...this.entries].map(([id,p])=>({id,name:p.name,...publicConfig(p.config)}))};
  }
  get(id){
    const item=this.entries.get(id||this.defaultId);
    if(!item)throw Error('Select an available LLM provider in Settings.');
    return item.config;
  }
  resolve(id,model){
    const source=this.get(id);
    const target=model?.trim()||source.model;
    if(!target)throw Error('Select a model or set a default model in Settings.');
    return normalizeConfig({...source,model:target,...(target!==source.model?{rates:undefined,tokenParameter:'auto',reasoningEffort:'auto'}:{})});
  }
  draftKey({id,baseUrl,apiKey,draft}){
    if(apiKey!==undefined||!draft)return apiKey;
    const item=this.drafts.get(draft);
    if(!item||item.expires<Date.now()||item.id!==id||item.config.baseUrl!==normalizeConnection({baseUrl}).baseUrl)
      throw Error('Fetch models again or re-enter the API key.');
    return item.config.apiKey;
  }
  async models(input){
    const {id,baseUrl}=input,apiKey=this.draftKey(input);
    const config=baseUrl!==undefined?normalizeConnection({baseUrl,apiKey},id?this.get(id):undefined):this.get(id);
    try{
      const result=await listModels(config);
      if(baseUrl===undefined)return result;
      const draft=randomUUID();
      for(const [k,v] of this.drafts)if(v.expires<Date.now()||this.drafts.size>=16)this.drafts.delete(k);
      this.drafts.set(draft,{id,config,expires:Date.now()+15*60*1000});
      return {...result,draft,hasKey:!!config.apiKey};
    }catch(e){throw Error(redact(e.message,config.apiKey));}
  }
  edit(action,data){
    const task=this.pending.then(()=>this.commit(action,data));
    this.pending=task.catch(()=>{});
    return task;
  }
  async commit(action,data){
    if(this.error)throw Error(this.error);
    if(this.pg.active)throw Error('Finish the current chat turn before changing providers.');
    if(data.version!==undefined&&this.version!==data.version)throw Error('Providers changed. Reopen Settings.');
    const entries=new Map(this.entries);
    let defaultId=this.defaultId;
    const id=data.id||randomUUID();
    if(data.id&&!entries.has(id))throw Error('Provider unavailable.');
    if(action==='save'){
      const previous=entries.get(id)?.config;
      const key=this.draftKey(data);
      const config=normalizeConfig({...data,apiKey:key},previous);
      if(previous?.apiKey&&previous.baseUrl!==config.baseUrl&&key===undefined)
        throw Error('Enter a new API key for the changed URL or add a separate provider.');
      const name=data.name?.trim()||new URL(config.baseUrl).hostname;
      if(name.length>100)throw Error('Use a shorter provider name.');
      entries.set(id,{name,config});
      if(!defaultId||data.makeDefault===true)defaultId=id;
    }else if(action==='default'){
      if(!entries.get(id)?.config.model)throw Error('Save a default model for this provider first.');
      defaultId=id;
    }else if(action==='remove'){
      if(!entries.delete(id))throw Error('Provider unavailable.');
      if(defaultId===id)defaultId=[...entries].find(([,p])=>p.config.model)?.[0]||'';
    }else throw Error('Unknown provider action.');
    if(this.vault)await this.vault.write('llm',{providers:[...entries],defaultId,cleanup:this.legacy});
    if(this.pg.historySession && JSON.parse(this.pg.historySession)[0]===id && this.entries.get(id)?.config.apiKey!==entries.get(id)?.config.apiKey){
      this.pg.history=[];
      this.pg.historySession=null;
    }
    this.entries=entries;this.defaultId=defaultId;
    this.version++;this.drafts.clear();this.sync();
    await this.cleanup();
    return {...this.state(),id};
  }
}
