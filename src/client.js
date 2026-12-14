import { canRunWithoutApproval, wasSelected } from '../public/tool-policy.js';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';

// Credentials may be persisted through the native vault, never in captures or browser storage.
class MemoryOAuthProvider {
  constructor(redirectUrl, saved={}, onChange=async()=>{}) { this.redirectUrl = redirectUrl;this.registration=saved.registration;this.credentials=saved.credentials;this.discovery=saved.discovery;this.onChange=onChange; }
  snapshot(){return {registration:this.registration,credentials:this.credentials,discovery:this.discovery};}
  get clientMetadata() { return { client_name:'MCP Lens', redirect_uris:[this.redirectUrl], grant_types:['authorization_code','refresh_token'], response_types:['code'], token_endpoint_auth_method:'none' }; }
  state() { this.nonce = randomBytes(32).toString('hex'); return this.nonce; }
  clientInformation() { return this.registration; }
  async saveClientInformation(value) { this.registration = value; await this.onChange(); }
  tokens() { return this.credentials; }
  async saveTokens(value) { const refresh=this.credentials?.issuer===value.issuer ? this.credentials?.refresh_token : undefined;this.credentials = {...value,...(!value.refresh_token && refresh ? {refresh_token:refresh} : {})}; this.authorizationUrl = undefined; await this.onChange(); }
  saveCodeVerifier(value) { this.verifier = value; }
  codeVerifier() { if (!this.verifier) throw Error('Missing OAuth verifier. Connect again.'); return this.verifier; }
  redirectToAuthorization(url) { if (!['http:','https:'].includes(url.protocol)) throw Error('Invalid authorization URL'); this.authorizationUrl = url.href; this.expiresAt = Date.now() + 10 * 60_000; }
  async saveDiscoveryState(value) { this.discovery = value; await this.onChange(); }
  discoveryState() { return this.discovery; }
  async invalidateCredentials(scope) {
    if (scope === 'all' || scope === 'tokens') this.credentials = undefined;
    if (scope === 'all' || scope === 'client') this.registration = undefined;
    if (scope === 'all' || scope === 'verifier') this.verifier = undefined;
    if (scope === 'all' || scope === 'discovery') this.discovery = undefined;
    await this.onChange();
  }
  consumeState(value) {
    const actual = Buffer.from(value || ''); const expected = Buffer.from(this.nonce || '');
    if (!this.authorizationUrl || Date.now() > this.expiresAt || !expected.length || actual.length !== expected.length || !timingSafeEqual(actual,expected)) throw Error('Invalid or expired OAuth state. Connect again.');
    this.nonce = undefined; this.authorizationUrl = undefined;
  }
}

function observedTransport(inner, store, context) {
  const record = (direction,message) => store.record({session:context.session,server:context.name,transport:context.options.transport,traceId:context.trace?.traceId,stepId:context.trace?.stepId,direction,message});
  const wrapper = {
    start: async () => {
      inner.onmessage = (message,extra) => { record('server',message); wrapper.onmessage?.(message,extra); };
      inner.onerror = error => wrapper.onerror?.(error);
      inner.onclose = () => wrapper.onclose?.();
      await inner.start();
    },
    send: async (message,options) => {
      const entry = record('client',message);
      try { await inner.send(message,options); }
      catch (error) { store.fail(entry,context.cleanError(error)); throw error; }
    },
    close: () => inner.close(),
    setProtocolVersion: version => { context.protocolVersion=version; inner.setProtocolVersion?.(version); },
    get sessionId() { return inner.sessionId; }
  };
  return wrapper;
}

export class DirectClient {
  constructor(store,vault=null) { this.displayName = '';this.vault=vault;this.savedProfile=null;this.storage={backend:vault?.backend || 'Memory only',saved:false,error:null};this.store = store; this.context = null; this.busy = false; }
  status() {
    const c = this.context;
    const saved=this.savedProfile ? {transport:this.savedProfile.options.transport,auth:this.savedProfile.options.auth,url:this.savedProfile.options.url ? new URL(this.savedProfile.options.url).origin+new URL(this.savedProfile.options.url).pathname : undefined,autoReconnect:this.savedProfile.autoReconnect} : null;
    if (!c) return {state:'disconnected',tools:[],storage:{...this.storage},saved};
    return {state:c.state, storage:{...this.storage},saved, name:c.name, transport:c.options.transport, url:c.displayUrl, auth:c.options.auth, error:c.error, authorizationUrl:c.provider?.authorizationUrl, serverInfo:c.serverInfo, capabilities:c.capabilities, tools:c.tools || []};
  }
  async loadSaved(){if(!this.vault)return;try{const profile=await this.vault.read('mcp');if(profile && (!profile.options || !['http','stdio'].includes(profile.options.transport)))throw Error('Saved MCP profile is invalid; forget it and connect again.');this.displayName=profile?.displayName || '';this.agentPolicy=profile?.agentPolicy;this.toolSelection=profile?.toolSelection;this.savedProfile=profile;this.storage.saved=Boolean(this.savedProfile);this.storage.error=null;}catch(e){this.storage.error=e.message;}}
  async persist(c,autoReconnect=true){
    if(!this.vault || this.context!==c || c.persistBlocked)return;
    const profile={agentPolicy:this.agentPolicy,toolSelection:this.toolSelection,displayName:this.displayName,options:{...c.options},origin:c.origin,autoReconnect,oauth:c.provider?.snapshot()};
    try{await this.vault.write('mcp',profile);this.savedProfile=profile;this.storage.saved=true;this.storage.error=null;}catch(e){this.storage.saved=false;this.storage.error=e.message;}
  }
  async selectTools({session, entries, migrate}) {
    return this.exclusive(async () => {
      const c = this.requireConnected();
      if (c.session !== session) throw Error('Connection changed. Refresh tools.');
      if (migrate && this.toolSelection !== undefined) return {entries:this.toolSelection};
      if (!Array.isArray(entries) || entries.some(e => !Array.isArray(e) || typeof e[0] !== 'string' || typeof e[1] !== 'boolean')) {
        throw Error('Invalid tool selection.');
      }
      const requested = new Map(entries);
      const selection = [];
      for (const tool of c.tools) {
        if (wasSelected(tool, requested)) selection.push([tool.name, canRunWithoutApproval(tool)]);
      }
      const previous = this.toolSelection;
      this.toolSelection = selection;
      await this.persist(c);
      if (this.storage.error && this.vault) {
        this.toolSelection = previous;
        throw Error(this.storage.error);
      }
      return {entries:selection};
    });
  }
  permissions() {
    const c = this.requireConnected();
    const selected = this.toolSelection && new Map(this.toolSelection);
    const overrides = new Map(this.agentPolicy?.overrides);
    return {session:c.session, revision:c.permissionRevision || 0, hasSelection:this.toolSelection !== undefined, enabled:this.agentPolicy?.enabled !== false,
      label:this.displayName || c.name, tools:c.tools.map(tool => ({
        ...tool, exposed:selected ? wasSelected(tool, selected) : canRunWithoutApproval(tool),
        mode:overrides.get(tool.name) || 'default'
      }))};
  }

  async savePermissions({session, revision, enabled, tools}) {
    return this.exclusive(async () => {
      const c = this.requireConnected();
      if (session !== c.session || revision !== (c.permissionRevision || 0)) throw Error('Settings changed. Reopen Permissions to load the latest configuration.');
      const names = new Set(c.tools.map(t => t.name));
      if (typeof enabled !== 'boolean' || !Array.isArray(tools) || tools.length !== names.size ||
          tools.some(t => !t || !names.delete(t.name) || typeof t.exposed !== 'boolean' ||
            !['default','auto','ask'].includes(t.mode))) throw Error('Tool list changed. Reopen Permissions.');
      const previous = [this.toolSelection, this.agentPolicy];
      const byName = new Map(c.tools.map(tool => [tool.name,tool]));
      this.toolSelection = tools.filter(t => t.exposed).map(t => [t.name,canRunWithoutApproval(byName.get(t.name))]);
      this.agentPolicy = {enabled, overrides:tools.filter(t => t.mode !== 'default').map(t => [t.name,t.mode])};
      await this.persist(c);
      if (this.vault && this.storage.error) {
        [this.toolSelection,this.agentPolicy] = previous;
        throw Error(this.storage.error);
      }
      c.permissionRevision = (c.permissionRevision || 0) + 1;
      return {ok:true};
    });
  }

  async configureAgent({session, enabled, tool, mode}) {
    return this.exclusive(async () => {
      const context = this.requireConnected();
      if (context.session !== session) throw Error('Connection changed. Refresh tools.');
      const previous = this.agentPolicy;
      const policy = {...previous};
      if (typeof enabled === 'boolean') {
        policy.enabled = enabled;
      } else {
        if (!context.tools.some(t => t.name === tool) || !['default','ask','auto'].includes(mode)) {
          throw Error('Unknown tool or execution policy.');
        }
        const overrides = new Map(policy.overrides);
        if (mode === 'default') overrides.delete(tool);
        else overrides.set(tool, mode);
        policy.overrides = [...overrides];
      }
      this.agentPolicy = policy;
      await this.persist(context);
      if (this.storage.error && this.vault) {
        this.agentPolicy = previous;
        throw Error(this.storage.error);
      }
      return {ok:true};
    });
  }
  normalizeName(value) {
    if (typeof value !== 'string' || value.trim().length > 80 || /[\x00-\x1f\x7f]/.test(value)) {
      throw Error('Enter a display name of up to 80 characters.');
    }
    return value.trim();
  }
  async rename(value) {
    return this.exclusive(async () => {
      const name = this.normalizeName(value);
      if (!this.context && !this.savedProfile) throw Error('Connect this server first.');
      if (this.vault) {
        const c = this.context;
        const profile = c ? {options:{...c.options}, origin:c.origin, autoReconnect:true, oauth:c.provider?.snapshot()} : this.savedProfile;
        const updated = {...profile, agentPolicy:this.agentPolicy,toolSelection:this.toolSelection, displayName:name};
        await this.vault.write('mcp', updated);
        this.savedProfile = updated;
        this.storage.saved = true;
        this.storage.error = null;
      }
      this.displayName = name;
      return this.status();
    });
  }
  async reconnect(origin){if(!this.savedProfile)throw Error('No saved MCP connection.');return this.connect(this.savedProfile.options,origin);}
  async forgetSaved(){return this.exclusive(async()=>{const c=this.context;if(c)c.persistBlocked=true;try{if(this.vault)await this.vault.remove('mcp');}catch(e){if(c)c.persistBlocked=false;throw e;}await this.close();this.agentPolicy=undefined;this.toolSelection=undefined;this.displayName='';this.savedProfile=null;this.storage.saved=false;this.storage.error=null;return this.status();});}
  acquire(owner) { if (this.busy || this.lease) throw Error('MCP client is busy.'); this.requireConnected(); this.lease = owner; return this.context; }
  release(owner) { if(this.lease === owner) this.lease = null; }
  async exclusive(action, owner) { if(this.lease && this.lease !== owner) throw Error('Agent Playground is using this MCP connection. Stop the run first.'); if (this.busy) throw Error('Another client operation is in progress.'); this.busy = true; try { return await action(); } finally { this.busy = false; } }
  async connect(input, origin) {
    return this.exclusive(async () => {
      const options = {transport:input.transport || 'http',auth:input.auth || 'oauth'};
      if (!['http','stdio'].includes(options.transport)) throw Error('Choose HTTP or stdio.');
      if (options.transport === 'http') {
        const url = new URL(input.url);
        if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.hash) throw Error('Enter an HTTP(S) URL without embedded credentials or a fragment.');
        if (url.protocol === 'http:' && !['127.0.0.1','localhost','[::1]'].includes(url.hostname)) throw Error('Use HTTPS for remote servers.');
        if (!['oauth','bearer','none'].includes(options.auth)) throw Error('Invalid authentication mode.');
        options.url = url.href; options.token = input.token;
        const saved=this.savedProfile?.options;if(options.auth==='bearer' && !options.token && saved?.url===options.url && saved?.auth==='bearer')options.token=saved.token;
        if (options.auth === 'bearer' && (typeof options.token !== 'string' || !options.token.trim() || /[\r\n]/.test(options.token))) throw Error('Enter a valid bearer token.');
      } else {
        if (typeof input.command !== 'string' || !input.command.trim() || !Array.isArray(input.args) || !input.args.every(a=>typeof a==='string')) throw Error('Enter a command and a JSON array of string arguments.');
        options.command = input.command; options.args = input.args;
      }
      const name = input.displayName === undefined ? this.displayName : this.normalizeName(input.displayName);
      const previous = this.context?.options || this.savedProfile?.options;
      if (!previous || previous.transport !== options.transport || previous.url !== options.url ||
          previous.auth !== options.auth || previous.command !== options.command ||
          JSON.stringify(previous.args) !== JSON.stringify(options.args)) { this.toolSelection = undefined; this.agentPolicy = undefined; }
      await this.close();
      this.displayName = name;
      const c = {options,origin,session:randomUUID(),state:'connecting',tools:[]};
      c.name = options.transport === 'http' ? new URL(options.url).host : options.command.split('/').pop();
      c.displayUrl = options.url ? new URL(options.url).origin + new URL(options.url).pathname : undefined;
      c.cleanError = error => {
        let message = (error instanceof UnauthorizedError || error.code === 401) ? 'HTTP 401 — authentication required. Sign in, or check your bearer token.' : String(error.message || error);
        for (const secret of [options.token,c.provider?.credentials?.access_token,c.provider?.credentials?.refresh_token,c.provider?.registration?.client_secret]) if (secret) message = message.split(secret).join('[redacted]');
        return message.slice(0,1500);
      };
      if (options.transport === 'http' && options.auth === 'oauth') {
        const saved=this.savedProfile;const matches=saved?.options?.url===options.url && saved?.options?.auth==='oauth';
        // Reuse the original loopback callback identity only on the same listening port.
        if(matches && saved.origin){try{const old=new URL(saved.origin),current=new URL(origin);if(old.protocol==='http:' && ['127.0.0.1','localhost'].includes(old.hostname) && old.port===current.port)c.origin=old.origin;}catch{}}
        const oauth=matches && saved.origin===c.origin ? saved.oauth : undefined;
        c.provider = new MemoryOAuthProvider(`${c.origin}/oauth/callback`,oauth,()=>this.persist(c));
      }
      this.context = c;
      await this.start(c);
      await this.persist(c);
      return this.status();
    });
  }
  async start(c) {
    c.abort?.abort(); c.abort = new AbortController(); c.state = 'connecting'; c.error = undefined;
    const fetchFn = (url,init={}) => fetch(url,{...init,signal:AbortSignal.any([c.abort.signal,init.signal,AbortSignal.timeout(60_000)].filter(Boolean))});
    c.inner = c.options.transport === 'stdio' ? new StdioClientTransport({command:c.options.command,args:c.options.args,stderr:'pipe'}) : new StreamableHTTPClientTransport(new URL(c.options.url),{
      authProvider:c.provider, fetch:fetchFn,
      requestInit:c.options.auth === 'bearer' ? {headers:{Authorization:`Bearer ${c.options.token}`}} : undefined
    });
    // Drain stderr without storing possible secrets in the traffic capture.
    if (c.options.transport === 'stdio') c.inner.stderr?.resume();
    c.client = new Client({name:'mcp-lens',version:'0.2.0'},{capabilities:{}});
    c.client.onerror = () => {}; // Request errors are exposed in status and capture instead of process output.
    c.client.onclose = () => { if (c.state === 'connected') { c.state = 'disconnected'; this.failPending(c,'Connection closed.'); } };
    try {
      await c.client.connect(observedTransport(c.inner,this.store,c),{timeout:20_000});
      c.state = 'connected'; c.serverInfo = c.client.getServerVersion(); c.capabilities = c.client.getServerCapabilities();
      await this.loadTools(c);
    } catch (error) {
      c.state = c.provider?.authorizationUrl ? 'auth_required' : 'error'; c.error = c.cleanError(error);
      this.failPending(c,c.error);
      c.abort.abort(); await c.client.close().catch(()=>{});
    }
  }
  failPending(c,reason) { for (const e of this.store.entries) if (e.session === c.session) this.store.fail(e,reason); }
  async loadTools(c) {
    if (!c.capabilities?.tools) { c.tools = []; return; }
    const all = []; const cursors = new Set(); let cursor;
    do {
      const result = await c.client.listTools(cursor ? {cursor} : undefined,{timeout:20_000}); all.push(...result.tools); cursor = result.nextCursor;
      if (cursor && cursors.has(cursor)) throw Error('Server repeated its tools pagination cursor.');
      cursors.add(cursor);
      if (all.length > 2000 || cursors.size > 100) throw Error('Tool discovery limit exceeded.');
    } while(cursor);
    c.tools = all;
  }
  async refreshTools() { return this.exclusive(async()=>{ const c = this.requireConnected(); try { await this.loadTools(c); c.error = undefined; return this.status(); } catch(e) { this.failPending(c,c.cleanError(e)); throw Error(c.cleanError(e)); } }); }
  requireConnected() { const c = this.context; if (c?.state !== 'connected') throw Error('Connect a server first.'); return c; }
  requiresApproval(name) {
    const tool = this.requireConnected().tools.find(t => t.name === name);
    if (!tool) throw Error('Tool unavailable. Refresh the connection.');
    const mode = new Map(this.agentPolicy?.overrides).get(name) || 'default';
    return mode !== 'auto' && (mode !== 'default' || !canRunWithoutApproval(tool));
  }
  async callTool({name,arguments:args}, options = {}) {
    return this.exclusive(async()=>{
      const c = this.requireConnected();
      if (!c.tools.some(t=>t.name === name)) throw Error('Choose a tool from the connected server.');
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('Tool arguments must be a JSON object.');
      if (options.replay) {
        if (options.replay.session !== c.session) throw Error('Server changed. Reopen Replay & Compare.');
        if (this.requiresApproval(name) && options.replay.approved !== true) throw Error('Approval required. Reopen Replay & Compare.');
      }
      c.trace = options.trace;
      try { const result = await c.client.callTool({name,arguments:args},undefined,{timeout:60_000,signal:options.signal}); return {result}; }
      catch(error) { const message = c.cleanError(error); this.failPending(c,message); if (c.provider?.authorizationUrl) { c.state = 'auth_required'; c.error = message; } throw Error(message); }
      finally { c.trace = undefined; }
    }, options.owner);
  }
  async callback(params) {
    return this.exclusive(async()=>{
      const c = this.context; if (!c?.provider) throw Error('No OAuth connection pending.');
      c.provider.consumeState(params.get('state'));
      if (params.has('error')) { c.state = 'error'; c.error = `OAuth sign-in was not completed (${params.get('error').slice(0,100)}).`; return; }
      const code = params.get('code'); if (!code) throw Error('Missing authorization code.');
      try {
        // finishAuth needs a fresh fetch controller after the initial 401 closed the transport.
        c.abort = new AbortController(); await c.inner.finishAuth(code); await this.start(c);
      } catch(error) { c.state = 'error'; c.error = c.cleanError(error); }
    });
  }
  async close() {
    const c = this.context; this.context = null;
    if (c) { c.state = 'disconnected'; c.abort?.abort(); await c.client?.close().catch(()=>{}); this.failPending(c,'Disconnected by user.'); if(c.provider){c.provider.onChange=async()=>{};c.provider.credentials=undefined;c.provider.registration=undefined;c.provider.verifier=undefined;} c.options.token = undefined; }
  }
  async disconnect() { return this.exclusive(async()=>{ if(this.context)await this.persist(this.context,false);await this.close(); return this.status(); }); }
}
