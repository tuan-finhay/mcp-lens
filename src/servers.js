import { DirectClient } from './client.js';

// Slot zero keeps the original Keychain account. Other slots have independent
// accounts so saving or forgetting a login cannot replace another server.
export class ServerPool {
  constructor(store, vault) {
    this.store = store;
    this.vault = vault;
    this.clients = new Map([[0, new DirectClient(store, vault)]]);
    this.routes = new Map();
  }

  create(slot) {
    const vault = this.vault;
    const account = 'mcp-' + slot;
    return new DirectClient(this.store, vault && {
      backend: vault.backend,
      read: () => vault.read(account),
      write: (_, profile) => vault.write(account, profile),
      remove: () => vault.remove(account)
    });
  }

  async restore() {
    await this.clients.get(0).loadSaved();
    if (!this.vault) return;
    for (let slot = 1; slot < 16; slot++) {
      const client = this.create(slot);
      await client.loadSaved();
      if (client.savedProfile || client.storage.error) this.clients.set(slot, client);
    }
  }

  add() {
    for (let slot = 1; slot < 16; slot++) {
      if (!this.clients.has(slot)) {
        this.clients.set(slot, this.create(slot));
        return slot;
      }
    }
    throw Error('All 16 server slots are in use. Forget a server to free a slot.');
  }

  list() {
    return Array.from(this.clients, ([id, client]) => {
      const status = client.status();
      return {id, displayName:client.displayName, label:client.displayName || status.name || status.saved?.url || 'Server', state:status.state};
    });
  }

  catalog() {
    const tools = [];
    const servers = [];
    const selections = {};
    for (const [id, client] of this.clients) {
      const c = client.context;
      if (c?.state !== 'connected') continue;
      const label = client.displayName || c.name;
      const enabled = client.agentPolicy?.enabled !== false;
      selections[id] = {label, enabled, session:c.session, entries:client.toolSelection ?? null};
      if (!enabled) continue;
      servers.push(label);
      for (const tool of client.permissions().tools.filter(tool => tool.exposed)) {
        const name = id === 0 && !tool.name.startsWith('@') ? tool.name : '@' + id + '/' + tool.name;
        tools.push({...tool, name, rawName:tool.name, serverId:id, serverLabel:label, runPolicy:tool.mode});
      }
    }
    return {tools, selections, state:servers.length ? 'connected' : 'disconnected', name:servers.join(', ')};
  }

  acquire(owner, names) {
    const catalog = this.catalog();
    const selected = names.map(name => {
      const tool = catalog.tools.find(t => t.name === name);
      if (!tool) throw Error('Tool is not available: ' + name);
      return tool;
    });
    const routes = new Map();
    try {
      for (const id of new Set(selected.map(t => t.serverId))) this.clients.get(id).acquire(owner);
      for (const tool of selected) routes.set(tool.name, tool);
      this.routes.set(owner, routes);
      const sessions = [...this.clients.values()].filter(c => c.context?.state === 'connected' && c.agentPolicy?.enabled !== false).map(c => c.context.session);
      return {tools:selected, name:catalog.name, session:sessions.join('|')};
    } catch (error) { this.release(owner); throw error; }
  }

  callTool({name, arguments:args}, options) {
    const tool = this.routes.get(options.owner)?.get(name);
    if (!tool) throw Error('Tool unavailable for this run.');
    return this.clients.get(tool.serverId).callTool({name:tool.rawName, arguments:args}, options);
  }

  release(owner) {
    this.routes.delete(owner);
    for (const client of this.clients.values()) client.release(owner);
  }
}
