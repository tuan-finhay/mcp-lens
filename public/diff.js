function unpack(value) {
  if (typeof value === 'string' && /^\s*[[{]/.test(value)) {
    try { return JSON.parse(value); } catch { /* Plain text */ }
  }
  return value;
}

// Compare objects by key and arrays by index. MCP often wraps JSON in content[].text.
export function differences(left,right,ignore='') {
  const changes = [];
  const excluded=new Set(ignore.split(',').map(k=>k.trim()).filter(Boolean));
  function visit(a,b,path,depth) {
    if (a === b) return;
    const x = unpack(a), y = unpack(b);
    if (depth < 100 && x && y && typeof x === 'object' && typeof y === 'object' && Array.isArray(x) === Array.isArray(y)) {
      for (const key of new Set([...Object.keys(x),...Object.keys(y)])) {
        const part = Array.isArray(x) ? '['+key+']' : /^[\w-]+$/.test(key) ? '.'+key : '['+JSON.stringify(key)+']';
        if ((!Array.isArray(x) && excluded.has(key)) || excluded.has(path+part)) continue;
        visit(Object.hasOwn(x,key) ? x[key] : undefined,Object.hasOwn(y,key) ? y[key] : undefined,path+part,depth+1);
      }
    } else changes.push({path,a,b,type:a === undefined ? 'Added' : b === undefined ? 'Removed' : 'Changed'});
  }
  visit(left,right,'$',0);
  return changes;
}

export function metrics(result) {
  const bytes=new TextEncoder().encode(JSON.stringify(result) ?? '').length;
  const payload=result?.structuredContent ?? (result?.content?.length===1 ? unpack(result.content[0]?.text) : result);
  const list=Array.isArray(payload) ? payload : ['items','data','results','rows','records'].map(k=>payload?.[k]).find(Array.isArray);
  return {bytes,tokens:Math.ceil(bytes/4),count:list?.length};
}

// Conservative compatibility checks. Unknown changes remain in the full diff.
export function schemaChanges(previous,next) {
  const before=new Map(previous.map(t=>[t.name,t])),after=new Map(next.map(t=>[t.name,t]));
  const changes=[];
  for (const name of new Set([...before.keys(),...after.keys()])) {
    const old=before.get(name),now=after.get(name);
    const diff=differences(old,now);
    if (!diff.length) continue;
    const risks=[];
    if (!now) risks.push('Tool removed');
    function check(a,b,path,input) {
      if (!a || !b) return;
      if (JSON.stringify(a.type)!==JSON.stringify(b.type)) risks.push(path+' · type changed');
      if (input && b.additionalProperties===false && a.additionalProperties!==false) risks.push(path+' · rejects extra properties');
      const from=input ? a : b,to=input ? b : a;
      for (const key of to.required || []) if (!from.required?.includes(key))
        risks.push(path+'.'+key+(input?' · now required':' · no longer guaranteed'));
      if (to.enum && (!from.enum || from.enum.some(v=>!to.enum.includes(v)))) risks.push(path+' · incompatible enum');
      for (const [key,child] of Object.entries(a.properties || {})) {
        if (!Object.hasOwn(b.properties || {},key)) risks.push(path+'.'+key+' · removed');
        else check(child,b.properties[key],path+'.'+key,input);
      }
      if (a.items && b.items) check(a.items,b.items,path+'[]',input);
    }
    if (now && old) {
      check(old.inputSchema,now.inputSchema,'input',true);
      if (old.outputSchema && !now.outputSchema) risks.push('Output schema removed');
      check(old.outputSchema,now.outputSchema,'output',false);
    }
    changes.push({name,kind:!old?'Added':!now?'Removed':'Changed',risks,diff});
  }
  return changes;
}

// Playground removes whole text blocks, preserving the order of everything else.
// Match that subsequence before comparing so a deletion doesn't shift every row.
export function modelDiffRows(raw,model) {
  const rows=[];
  function add(path,a,b,otherPath=path) {
    const type=a===undefined ? 'Added' : b===undefined ? 'Removed' :
      JSON.stringify(a)===JSON.stringify(b) ? 'Unchanged' : 'Changed';
    rows.push({path,otherPath,a,b,type});
  }
  if (![raw,model].every(x=>x && typeof x==='object' && !Array.isArray(x))) {
    add('$',raw,model);
    return rows;
  }
  for (const key of new Set([...Object.keys(raw),...Object.keys(model)])) {
    const a=Object.hasOwn(raw,key)?raw[key]:undefined;
    const b=Object.hasOwn(model,key)?model[key]:undefined;
    const path=/^[\w-]+$/.test(key)?'$.'+key:'$['+JSON.stringify(key)+']';
    if (key==='content' && Array.isArray(a) && a.length && (b===undefined || Array.isArray(b))) {
      const kept=(b || []).map(block=>JSON.stringify(block));
      let j=0;
      const matched=a.map(block=>j<kept.length && JSON.stringify(block)===kept[j] ? j++ : -1);
      if (j===kept.length && (b===undefined || b.length)) {
        matched.forEach((index,i)=>add(path+'['+i+']',a[i],index<0?undefined:b[index],
          index<0?path+'['+i+']':path+'['+index+']'));
        continue;
      }
    }
    add(path,a,b);
  }
  return rows;
}

// Only the final group of tool messages belongs to this round. Older traces
// predate requestStartedAt, but still record the outbound request and call IDs.
export function recordedModelContent(steps,index,{requireStarted=false}={}) {
  const callId=steps[index]?.request?.toolCallId;
  if (typeof callId!=='string' || !callId) return null;
  let i=index+1;
  while (steps[i]?.type==='mcp') i++;
  const next=steps[i],messages=next?.request?.messages;
  if (next?.type!=='llm' || (requireStarted && !next.requestStartedAt) || !Array.isArray(messages)) return null;
  let match;
  for (let j=messages.length-1;j>=0 && messages[j]?.role==='tool';j--) {
    if (messages[j].tool_call_id!==callId) continue;
    if (match) return null;
    match=messages[j];
  }
  return typeof match?.content==='string' ? match.content : null;
}
