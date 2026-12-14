import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
export class CaptureStore extends EventEmitter {
  constructor({ maxEntries = 2000, maxBytes = 32 * 1024 * 1024 } = {}) {
    super(); this.maxEntries = maxEntries; this.maxBytes = maxBytes; this.entries = []; this.pending = new Map(); this.bytes = 0; this.dropped = 0; this.revision = 0; this.clearRevision = 0;
  }
  clear() { this.entries = []; this.pending.clear(); this.bytes = 0; this.dropped = 0; this.clearRevision = ++this.revision; this.emit('change'); }
  record({ session = 'default', server = 'unknown', transport = 'stdio', direction, message, timestamp = Date.now(), traceId, stepId }) {
    if (!message || typeof message !== 'object') return;
    const key = (side) => JSON.stringify([session, side, typeof message.id, message.id]);
    const response = !message.method && ('result' in message || 'error' in message);
    let entry = response ? this.pending.get(key(direction === 'server' ? 'client' : 'server')) : undefined;
    if (entry) {
      this.bytes -= entry.size; entry.response = message; entry.duration = Math.max(0, timestamp - entry.timestamp);
      entry.status = message.error || message.result?.isError ? 'error' : 'success'; this.pending.delete(entry.pendingKey);
    } else {
      entry = { id: randomUUID(), traceId, stepId, session, server, transport, direction, timestamp, method: message.method || 'response (unmatched)', tool: message.params?.name, request: response ? null : message, response: response ? message : null, status: response ? (message.error || message.result?.isError ? 'error' : 'success') : message.id !== undefined ? 'pending' : 'notification' };
      if (!response && message.id !== undefined) { entry.pendingKey = key(direction); this.pending.set(entry.pendingKey, entry); }
      this.entries.push(entry);
    }
    entry.revision = ++this.revision;
    entry.size = Buffer.byteLength(JSON.stringify({ ...entry, size: undefined })); this.bytes += entry.size;
    while (this.entries.length > this.maxEntries || this.bytes > this.maxBytes) {
      const old = this.entries.shift(); this.bytes -= old.size; if (this.pending.get(old.pendingKey) === old) this.pending.delete(old.pendingKey); this.dropped++;
    }
    this.emit('change',entry); return entry;
  }
  fail(entry, reason) {
    if (!entry || entry.status !== 'pending' || !this.entries.includes(entry)) return;
    this.bytes -= entry.size; entry.status = 'error'; entry.transportError = reason; entry.duration = Math.max(0, Date.now() - entry.timestamp);
    entry.revision = ++this.revision; entry.size = Buffer.byteLength(JSON.stringify({ ...entry, size: undefined })); this.bytes += entry.size;
    if (this.pending.get(entry.pendingKey) === entry) this.pending.delete(entry.pendingKey);
    this.emit('change',entry);
  }
  snapshot(since = 0) { const reset = !since || since < this.clearRevision; return { entries: reset ? this.entries : this.entries.filter(e => e.revision > since), revision: this.revision, reset, retained: this.dropped ? this.entries.map(e => e.id) : undefined, bytes: this.bytes, dropped: this.dropped, maxEntries: this.maxEntries }; }
}
// Observation is bounded; forwarding never depends on parsing successfully.
export class MessageObserver {
  constructor(callback, mode = 'lines', limit = 1024 * 1024) { this.callback = callback; this.mode = mode; this.limit = limit; this.buffer = ''; this.skipping = false; }
  push(text) {
    this.buffer += text;
    if (this.mode === 'json') { if (this.buffer.length > this.limit) { this.buffer = ''; this.skipping = true; } return; }
    const separator = this.mode === 'sse' ? /\r?\n\r?\n/ : /\n/;
    let match;
    while ((match = separator.exec(this.buffer))) {
      const frame = this.buffer.slice(0, match.index); this.buffer = this.buffer.slice(match.index + match[0].length);
      if (!this.skipping && frame.length <= this.limit) this.parse(frame);
      this.skipping = false;
    }
    if (this.buffer.length > this.limit) { this.buffer = ''; this.skipping = true; }
  }
  parse(frame) {
    try { const value = this.mode === 'sse' ? frame.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).replace(/^ /, '')).join('\n') : frame; const parsed = JSON.parse(value); if (Array.isArray(parsed)) parsed.forEach(this.callback); else this.callback(parsed); } catch { /* invalid/incomplete traffic is forwarded unchanged */ }
  }
  end() { if (!this.skipping && this.buffer) this.parse(this.buffer); this.buffer = ''; }
}
