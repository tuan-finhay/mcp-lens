// Export-only masking. Keep raw captures intact for local debugging.
const sensitive=/^(?:authorization|proxy-authorization|cookie|set-cookie|mcp-session-id|.*api[-_]?key|.*token|password|passwd|client[-_]?secret|secret|private[-_]?key|session[-_]?id)$/i;

function cleanText(value,depth) {
  if (/^\s*[{[]/.test(value)) {
    if (depth>=16) return '[redacted nested JSON]';
    try {
      const parsed=JSON.parse(value);
      const sanitized=serialize(parsed,depth+1);
      return sanitized===JSON.stringify(parsed) ? value : sanitized;
    } catch { /* Non-JSON strings also get pattern-based masking. */ }
  }
  return value
    .replace(/\b(Bearer|Basic)\s+[\w.+=\/-]+|\bsk-[\w-]{12,}/gi,'[redacted]')
    .replace(/([?&](?:api[-_]?key|token|access_token|refresh_token|code|signature|client_secret)=)[^&#\s]*/gi,'$1[redacted]')
    .replace(/(https?:\/\/)[^/\s@]+@/gi,'$1[redacted]@');
}
function serialize(input,depth,space) {
  const sessions=new Map();
  return JSON.stringify(input,(key,value)=>{
    if (sensitive.test(key)) return '[redacted]';
    if (key==='session' && typeof value==='string') {
      if (!sessions.has(value)) sessions.set(value,'session-'+(sessions.size+1));
      return sessions.get(value);
    }
    return typeof value==='string' ? cleanText(value,depth) : value;
  },space);
}
export const shareJSON=(input,space)=>serialize(input,0,space);
