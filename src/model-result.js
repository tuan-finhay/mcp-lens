import {isDeepStrictEqual} from 'node:util';

// Only plain JSON text may be dropped. Annotations and other block metadata
// can carry additional meaning even when the visible text is identical.
export function mirrorsStructured(block,structured) {
  if (!structured || typeof structured!=='object' || block?.type!=='text' ||
      typeof block.text!=='string' || !/^\s*[{[]/.test(block.text) ||
      Object.keys(block).some(k=>k!=='type' && k!=='text')) return false;
  try {
    const value=JSON.parse(block.text);
    const target=Array.isArray(value) ? structured.items : structured;
    if (!isDeepStrictEqual(value,target)) return false;
    // Parsing can silently collapse duplicate keys or round long numeric IDs.
    // Compare the JSON structure and numeric literals across a round trip.
    const skeleton=text=>text.replace(/"(?:[^"\\]|\\.)*"|\s+/g,part=>part[0]==='"' ? '""' : '');
    return skeleton(block.text)===skeleton(JSON.stringify(value));
  } catch { return false; }
}

export function modelResult(result) {
  const raw=JSON.stringify(result);
  if (!result?.structuredContent || !Array.isArray(result.content)) return {serialized:raw};
  const content=result.content.filter(block=>!mirrorsStructured(block,result.structuredContent));
  if (content.length===result.content.length) return {serialized:raw};
  const serialized=JSON.stringify({...result,content:content.length ? content : undefined});
  const before=Math.ceil(Buffer.byteLength(raw)/4);
  const after=Math.ceil(Buffer.byteLength(serialized)/4);
  return {serialized,dedup:{before,after,saved:before-after,blocks:result.content.length-content.length}};
}
