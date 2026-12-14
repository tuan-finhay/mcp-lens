// Native Keychain API: secrets never enter shell arguments, environment variables or files.
export class KeychainVault {
  constructor({scope='4318',service='vn.mcp-lens.credentials',entryFactory}={}) {
    this.scope=String(scope);this.service=service;this.entryFactory=entryFactory;this.pending=Promise.resolve();
    this.backend='macOS Keychain';
  }
  async entry(name){
    if(! /^(llm|bench-test|bench-judge|mcp|mcp-(?:[1-9]|1[0-5]))$/.test(name))throw Error('Unknown credential profile.');
    if(this.entryFactory)return this.entryFactory(this.service,`${this.scope}:${name}`);
    if(process.platform!=='darwin')throw Error('Secure persistence currently requires macOS Keychain.');
    const {AsyncEntry}=await import('@napi-rs/keyring');return new AsyncEntry(this.service,`${this.scope}:${name}`);
  }
  async serial(work){const task=this.pending.then(work);this.pending=task.catch(()=>{});return task;}
  async read(name){return this.serial(async()=>{
    try{const raw=await(await this.entry(name)).getPassword();if(raw===null)return null;
      if(Buffer.byteLength(raw)>128*1024)throw Error();const parsed=JSON.parse(raw);if(parsed.version!==1 || !parsed.payload || typeof parsed.payload!=='object')throw Error();return parsed.payload;
    }catch{throw Error('Cannot read macOS Keychain. Unlock/allow access and try again; no plaintext fallback is used.');}
  });}
  async write(name,payload){const raw=JSON.stringify({version:1,payload});if(Buffer.byteLength(raw)>128*1024)throw Error('Credential profile exceeds the 128 KiB Keychain limit.');
    return this.serial(async()=>{try{await(await this.entry(name)).setPassword(raw);}catch{throw Error('Cannot save to macOS Keychain. Credentials are currently memory-only; unlock/allow access and save again.');}});
  }
  async remove(name){return this.serial(async()=>{try{await(await this.entry(name)).deleteCredential();}catch{throw Error('Cannot delete credentials from macOS Keychain. Unlock/allow access and try again.');}});}
}
