#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { MessageObserver } from './store.js';
const split = process.argv.indexOf('--');
if (split < 0 || !process.argv[split + 1]) { console.error('Usage: node src/cli.js [--hub http://127.0.0.1:4318] [--name server] -- command [args...]'); process.exit(1); }
const options = process.argv.slice(2, split); const opt = (name, fallback) => options.includes(name) ? options[options.indexOf(name) + 1] : fallback;
const hub = opt('--hub', 'http://127.0.0.1:4318'); const server = opt('--name', process.argv[split + 1]); const session = randomUUID();
if (!['127.0.0.1','localhost'].includes(new URL(hub).hostname)) throw new Error('Capture hub must be local');
let token, queue = [], queuedBytes = 0, busy = false, dropped = 0;
async function flush() {
  if (busy) return; busy = true; let sending = 0;
  try {
    if (!token) { const response = await fetch(`${hub}/api/config`, { signal: AbortSignal.timeout(1000) }); token = (await response.json()).token; }
    if (queue.length) { const batch = queue.splice(0, 50); sending = batch.length; queuedBytes -= batch.reduce((n, e) => n + e.bytes, 0); const response = await fetch(`${hub}/api/ingest`, { method:'POST', headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`}, body:JSON.stringify(batch.map(e => e.event)), signal:AbortSignal.timeout(1000) }); if (!response.ok) { dropped += batch.length; if (response.status === 401) token = undefined; } }
  } catch { dropped += sending; token = undefined; } finally { busy = false; }
}
function record(direction, message) {
  const event = { session, server, transport:'stdio', direction, message, timestamp:Date.now() }; const bytes = Buffer.byteLength(JSON.stringify(event));
  if (bytes > 1024 * 1024 || queue.length >= 200 || queuedBytes + bytes > 4 * 1024 * 1024) { dropped++; return; }
  queue.push({event,bytes}); queuedBytes += bytes;
}
const timer = setInterval(flush, 100); timer.unref();
const child = spawn(process.argv[split + 1], process.argv.slice(split + 2), { stdio:['pipe','pipe','pipe'], env:process.env });
function observe(stream, direction) { const decoder = new StringDecoder('utf8'); const observer = new MessageObserver(m => record(direction, m)); stream.on('data', c => observer.push(decoder.write(c))); stream.on('end', () => { observer.push(decoder.end()); observer.end(); }); }
observe(process.stdin, 'client'); observe(child.stdout, 'server');
process.stdin.pipe(child.stdin); child.stdout.pipe(process.stdout); child.stderr.pipe(process.stderr);
child.stdin.on('error', e => { if (e.code !== 'EPIPE') console.error(e.message); });
child.on('error', e => { console.error(`MCP Lens: ${e.message}`); process.exitCode = 1; });
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => { child.kill(signal); setTimeout(() => child.kill('SIGKILL'), 2000).unref(); });
child.on('close', async (code, signal) => { process.stdin.unpipe(); process.stdin.pause(); clearInterval(timer); const deadline = Date.now() + 1500; while ((busy || queue.length) && Date.now() < deadline) { await flush(); await new Promise(r => setTimeout(r, 20)); } if (dropped || queue.length) console.error(`MCP Lens: ${dropped + queue.length} capture events omitted; forwarded traffic was unaffected.`); process.exit(code ?? (signal ? 1 : 0)); });
