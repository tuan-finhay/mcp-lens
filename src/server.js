import {Providers} from './providers.js';
import {Benchmarks} from './benchmarks.js';
import {Collections} from './collections.js';
import {checkTraffic} from './protocol.js';
import {Evaluations} from './evaluations.js';
import {catalog,inspectTool} from './optimizer.js';
import {History,shareSession} from './history.js';
import {homedir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { readFile } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';
import { CaptureStore, MessageObserver } from './store.js';
import { ServerPool } from './servers.js';
import { Playground } from './playground.js';
import { KeychainVault } from './vault.js';
const root = new URL('../public/', import.meta.url);
// Serve only the pinned browser bundles, even when dependencies are hoisted.
const remixRoot=import.meta.resolve('remixicon/fonts/remixicon.css');
const uiAssets=new Map([
  ['/markdown-it.js',new URL(import.meta.resolve('markdown-it/browser'))],
  ['/remixicon.css',new URL(remixRoot)],
  ['/remixicon.woff2',new URL('remixicon.woff2',remixRoot)],
  ...['latin','latin-ext','vietnamese'].map(name=>['/fonts/'+name+'.woff2',new URL('fonts/'+name+'.woff2',root)])
]);
async function body(req, limit = 6 * 1024 * 1024) { let length = 0; const chunks = []; for await (const c of req) { length += c.length; if (length > limit) throw new Error('Payload too large'); chunks.push(c); } return JSON.parse(Buffer.concat(chunks).toString()); }
const hop = new Set(['host','connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade']);
function headers(input) { const excluded = new Set([...hop, ...(input.connection || '').split(',').map(x => x.trim().toLowerCase())]); return Object.fromEntries(Object.entries(input).filter(([k]) => !excluded.has(k.toLowerCase()))); }
export function createApp({ port = 4318, upstream, store = new CaptureStore(), vault = null, archive = new History(':memory:') } = {}) {
  const pool = new ServerPool(store,vault);
  const directClient = pool.clients.get(0);
  const playground = new Playground(pool,store,vault);
  playground.archive = archive;
  const providers=playground.providers=new Providers(playground);
  const collections=new Collections(archive.db,pool);
  const evaluations=new Evaluations(archive.db,playground,pool);
  const benchmarks=new Benchmarks(archive.db,playground,pool);
  const ready=Promise.all([providers.restore(),pool.restore()]);
  const initialize=async origin=>{await ready;await Promise.all([...pool.clients.values()].map(async directClient=>{if(directClient.savedProfile?.autoReconnect){try{await directClient.reconnect(origin);}catch{directClient.storage.error='Saved MCP profile could not reconnect. Connect again manually.';}}}));};
  const token = randomBytes(24).toString('hex'); const clients = new Set(); let dirty = false;
  if (upstream && !['http:', 'https:'].includes(new URL(upstream).protocol)) throw new Error('Upstream must be HTTP(S)');
  store.on('change', entry => {
    dirty = true;
    if (entry) archive.save('traffic',[entry.server,entry.session],entry.server,entry);
  });
  const ticker = setInterval(() => { if (!dirty) return; dirty = false; for (const res of clients) { if (res.writableLength > 65536) { res.destroy(); clients.delete(res); } else res.write('event: update\ndata: {}\n\n'); } }, 150); ticker.unref();
  function proxy(req, res) {
    if (!upstream) { res.writeHead(503); res.end('Start with --upstream URL to enable HTTP capture'); return; }
    const url = new URL(upstream); const fallback = randomUUID();
    let session = req.headers['mcp-session-id'] || `http-${fallback}`;
    const server = url.host; const decoderIn = new StringDecoder('utf8');
    const observed = [];
    const fail = reason => observed.forEach(entry => store.fail(entry, reason));
    const incoming = new MessageObserver(message => { observed.push(store.record({ session, server, transport: 'http', direction: 'client', message })); }, 'json');
    const forwarded = (url.protocol === 'https:' ? https : http).request(url, { method: req.method, headers: { ...headers(req.headers), 'accept-encoding': 'identity' } }, remote => {
      // Pair initialization using the pre-session identity; subsequent requests use the assigned session.
      res.writeHead(remote.statusCode, headers(remote.headers));
      const observer = new MessageObserver(message => store.record({ session, server, transport: 'http', direction: 'server', message }), String(remote.headers['content-type']).includes('text/event-stream') ? 'sse' : 'json');
      const decoder = new StringDecoder('utf8'); remote.on('data', c => observer.push(decoder.write(c))); remote.on('end', () => { observer.push(decoder.end()); observer.end(); if (remote.statusCode >= 400) fail(`HTTP ${remote.statusCode} ${remote.statusMessage}`); });
      remote.on('error', error => { fail(`Upstream stream interrupted: ${error.message}`); res.destroy(); }); remote.pipe(res);
    });
    req.on('data', c => incoming.push(decoderIn.write(c))); req.on('end', () => { incoming.push(decoderIn.end()); incoming.end(); });
    forwarded.on('error', error => { fail(`Upstream connection failed: ${error.message}`); if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }); res.end(`Upstream connection failed: ${error.message}`); });
    req.on('aborted', () => forwarded.destroy()); res.on('close', () => forwarded.destroy()); req.pipe(forwarded);
  }
  const app = http.createServer(async (req, res) => {
    const host = req.headers.host; const actualPort = app.address()?.port || port;
    const validHosts = [`127.0.0.1:${actualPort}`, `localhost:${actualPort}`];
    if (!validHosts.includes(host) || (req.headers.origin && !validHosts.map(h => `http://${h}`).includes(req.headers.origin))) { res.writeHead(403); res.end('Forbidden origin or host'); return; }
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'no-store');
    const path = new URL(req.url, `http://${host}`).pathname;
    try {
      await ready;
      const params = new URL(req.url, `http://${host}`).searchParams;
      const slot = Number(params.get('server') || 0);
      const directClient = pool.clients.get(slot);
      if (path.startsWith('/api/client/') && !directClient) throw Error('Unknown server.');
      if (path === '/oauth/callback' && req.method === 'GET') { const match=[...pool.clients].find(([,c])=>params.get('state') && c.context?.provider?.nonce===params.get('state')); if(!match) throw Error('Invalid OAuth state.'); await match[1].callback(params); res.writeHead(303,{Location:'/?client=1&server='+match[0]}); return res.end(); }
      if (path === '/mcp' && ['POST','GET','DELETE'].includes(req.method)) return proxy(req, res);
      const json = data => { res.setHeader('Content-Type','application/json'); res.end(JSON.stringify(data)); };
      if (path === '/api/playground/run' && req.method === 'GET') {const query=new URL(req.url, `http://${host}`).searchParams;const run=playground.runs.find(r=>r.id===query.get('id'));if(!run){res.writeHead(404);return res.end('Trace not found or evicted.');}return json(query.has('step') ? playground.inspectStep(run,query.get('step')) : run);}
      if (path === '/api/playground' && req.method === 'GET') { const since=Number(new URL(req.url, `http://${host}`).searchParams.get('since')); if(since && since===playground.revision)return json({unchanged:true,revision:since}); return json(playground.status(new URL(req.url, `http://${host}`).searchParams.get('compact') === '1')); }
      if (path === '/api/client/list' && req.method === 'GET') return json(pool.list());
      if (path === '/api/client/permissions' && req.method === 'GET') return json(directClient.permissions());
      if (path === '/api/client/status' && req.method === 'GET') return json(directClient.status());
      if (path === '/api/playground/tools' && req.method === 'GET') return json(pool.catalog());
      if (path === '/api/config' && req.method === 'GET') return json({ token, port: actualPort, upstream: upstream ? new URL(upstream).origin + new URL(upstream).pathname : null, cli: fileURLToPath(new URL('./cli.js', import.meta.url)) });
      if (path === '/api/captures' && req.method === 'GET') return json(store.snapshot(Number(new URL(req.url, `http://${host}`).searchParams.get('since')) || 0));
      if (path === '/api/events' && req.method === 'GET') { res.writeHead(200, { 'Content-Type':'text/event-stream','Connection':'keep-alive' }); res.write(': connected\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return; }
      if (path.startsWith('/api/') && req.method === 'POST') {
        if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401); return res.end(); }
        if (path.startsWith('/api/collections/')) return json(collections.action(path.slice('/api/collections/'.length),await body(req,24*1024*1024)));
        if (path === '/api/protocol') {
          const {sessionId,entryId}=await body(req);
          if (sessionId) {
            const session=archive.read(sessionId);
            if (session.kind!=='traffic') throw Error('Choose a traffic session.');
            return json(await checkTraffic(session.items));
          }
          const entry=store.entries.find(e=>e.id===entryId);
          if (!entry) throw Error('Capture expired. Open the session from History.');
          const entries=store.entries.filter(e=>e.session===entry.session && e.server===entry.server);
          return json({...await checkTraffic(entries),ids:entries.map(e=>e.id)});
        }
        if (path === '/api/providers/state') return json(providers.state());
        if (path === '/api/providers/models') return json(await providers.models(await body(req)));
        if (path.startsWith('/api/providers/')) return json(await providers.edit(path.slice('/api/providers/'.length),await body(req)));
        if (path.startsWith('/api/bench/')) return json(await benchmarks.action(path.slice(11),await body(req,2*1024*1024)));
        if (path === '/api/eval/state') return json(evaluations.state());
        if (path === '/api/eval/save') return json(evaluations.save(await body(req,1024*1024)));
        if (path === '/api/eval/get') return json(evaluations.get((await body(req)).name));
        if (path === '/api/eval/start') return json(evaluations.start(await body(req,1024*1024)));
        if (path === '/api/eval/stop') return json(evaluations.stop());
        if (path === '/api/eval/read') return json(evaluations.read((await body(req)).id));
        if (path === '/api/optimizer') return json(catalog(pool));
        if (path === '/api/optimizer/tool') return json(inspectTool(pool,archive,await body(req)));
        if (path === '/api/performance') return json(archive.metrics.report((await body(req)).hours));
        if (path === '/api/performance/samples') return json(archive.metrics.samples(await body(req)));
        if (path === '/api/performance/inspect') return json(archive.metrics.inspect(await body(req)));
        if (path === '/api/usage') return json(archive.usage((await body(req)).hours));
        if (path === '/api/history/list') return json(archive.list(Math.max(0,Number(params.get('page')) || 0), await body(req)));
        if (path === '/api/history/compare') return json(archive.linkedComparison(await body(req)));
        if (path === '/api/history/read') return json(archive.read(params.get('id')));
        if (path === '/api/history/export') return json(shareSession(archive.read(params.get('id'))));
        if (path === '/api/history/import') return json(archive.import(await body(req,64*1024*1024)));
        if (path === '/api/history/annotate') return json(archive.annotate(await body(req)));
        if (path === '/api/history/bookmark') return json(archive.bookmark(await body(req)));
        if (path === '/api/history/retention') {
          const {days,mib}=await body(req);
          return json(archive.retention(days,mib));
        }
        if (path === '/api/playground/run') {
          const input=await body(req);
          const config=providers.resolve(input.providerId,input.model);
          return json(playground.start({...input,tools:input.test ? [] : pool.catalog().tools.map(t=>t.name)},config,
            input.providerId||providers.defaultId));
        }
        if (path === '/api/playground/stop') return json(playground.stop());
        if (path === '/api/playground/approve') return json(playground.approve(await body(req)));
        if (path === '/api/playground/clear') return json(playground.clear());
        if (path === '/api/client/add') return json({id:pool.add()});
        if (path === '/api/client/permissions') return json(await directClient.savePermissions(await body(req)));
        if (path === '/api/client/agent-policy') return json(await directClient.configureAgent(await body(req)));
        if (path === '/api/client/selection') return json(await directClient.selectTools(await body(req)));
        if (path === '/api/client/name') return json(await directClient.rename((await body(req)).displayName));
        if (path === '/api/client/connect') return json(await directClient.connect(await body(req), `http://${host}`));
        if (path === '/api/client/reconnect') return json(await directClient.reconnect(`http://${host}`));
        if (path === '/api/client/forget') { const status=await directClient.forgetSaved(); archive.db.prepare('DELETE FROM environments WHERE slot=?').run(slot); if(slot)pool.clients.delete(slot); return json(status); }
        if (path === '/api/client/disconnect') return json(await directClient.disconnect());
        if (path === '/api/client/tools') return json(await directClient.refreshTools());
        if (path === '/api/replay/targets') {
          const {name} = await body(req);
          const targets = [];
          const bindings=collections.targets();
          for (const [id,client] of pool.clients) {
            const c = client.context;
            if (c?.state === 'connected' && c.tools.some(tool => tool.name === name)) {
              targets.push({id,session:c.session,server:c.name,label:client.displayName || c.name,
                profiles:bindings.find(t=>t.id===id)?.profiles,approval:client.requiresApproval(name)});
            }
          }
          return json(targets);
        }
        if (path === '/api/client/replay') {
          const input = await body(req);
          const started = performance.now();
          const response = await directClient.callTool(input, {replay:input});
          return json({...response,duration:Math.round(performance.now()-started)});
        }
        if (path === '/api/client/call') return json(await directClient.callTool(await body(req)));
        if (path === '/api/clear') { if(playground.active)throw Error('Stop the agent run before clearing its MCP capture.'); store.clear(); return json({ ok: true }); }
        if (path === '/api/ingest') { const payload = await body(req); if (!Array.isArray(payload) || payload.length > 100) throw new Error('Expected up to 100 events'); archive.batch(()=>{for (const event of payload) store.record(event);}); return json({ ok: true }); }
      }
      if (path === '/favicon.ico' && req.method === 'GET') {
        res.writeHead(204);
        return res.end();
      }
      const asset=uiAssets.get(path);
      if(asset && req.method==='GET'){
        res.setHeader('Content-Type',path.endsWith('.css')?'text/css':path.endsWith('.woff2')?'font/woff2':'text/javascript');
        res.setHeader('Cache-Control','private, max-age=3600');
        return res.end(await readFile(asset));
      }
      const files = { '/ui.js':'ui.js','/providers.js':'providers.js', '/benchmarks.js':'benchmarks.js', '/benchmark-review.js':'benchmark-review.js', '/benchmark-insights.js':'benchmark-insights.js', '/share.js':'share.js', '/workspace.js':'workspace.js', '/cost.js':'cost.js', '/collections.js':'collections.js', '/regression.js':'regression.js', '/diff.js':'diff.js', '/protocol.js':'protocol.js', '/waterfall.js':'waterfall.js', '/evaluations.js':'evaluations.js', '/optimizer.js':'optimizer.js', '/performance.js':'performance.js', '/':'index.html','/replay.js':'replay.js','/history.js':'history.js','/app.js':'app.js','/tool-policy.js':'tool-policy.js','/permissions.js':'permissions.js','/direct.js':'direct.js','/playground.js':'playground.js','/style.css':'style.css' }; const file = files[path];
      if (!file || req.method !== 'GET') { res.writeHead(404); return res.end(); }
      res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
      res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html'); res.end(await readFile(new URL(file, root)));
    } catch (error) { if (!res.headersSent) res.writeHead(400); res.end(error.message); }
  });
  app.on('close', () => { clearInterval(ticker); playground.stop(); evaluations.stop(); benchmarks.stop(); Promise.allSettled([benchmarks.task,evaluations.task]).then(()=>archive.close()); for(const client of pool.clients.values()) void client.close(); for (const client of clients) client.end(); });
  return { app, store, token, directClient, playground, ready, initialize };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = name => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };
  const port = Number(arg('--port') || 4318);
  const vault=process.env.MCP_LENS_EPHEMERAL==='1' || process.argv.includes('--ephemeral') ? null : new KeychainVault({scope:String(port)});
  const archive = new History(vault ? join(homedir(),'.mcp-lens','history-'+port+'.sqlite') : ':memory:');
  const { app, initialize } = createApp({ port, upstream: arg('--upstream'), vault, archive });
  app.on('error', e => { console.error(e.message); process.exitCode = 1; });
  app.listen(port, '127.0.0.1', () => {console.log(`MCP Lens → http://127.0.0.1:${port}`);void initialize(`http://127.0.0.1:${port}`);});
}
