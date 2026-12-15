// Bound retained payloads without making the debug recorder an execution limit.
const MiB=1024*1024;
const size=value=>Buffer.byteLength(JSON.stringify(value));

export class TraceRecorder {
  constructor(run,limit=16*MiB) {
    this.run=run;
    this.remaining=limit;
  }
  keep(value,bytes=size(value)) {
    if(bytes<=this.remaining){
      this.remaining-=bytes;
      return value;
    }
    this.run.traceLimited=true;
    return {captureOmitted:true,bytes,reason:'Trace payload budget reached. Execution continued.'};
  }
  capture(value) {
    const bytes=size(value);
    if(bytes>MiB)return {captureOmitted:true,bytes,reason:'Payload exceeds the 1 MiB per-field trace limit.'};
    return bytes>this.remaining?this.keep(value,bytes):this.keep(structuredClone(value),bytes);
  }
  wire(entries,result) {
    // Share only byte-identical JSON. Transport errors and different wire
    // payloads must remain independent from the normalized MCP result.
    const frame=entries.length===1 && entries[0].response;
    if(!result || result.captureOmitted || !frame?.result ||
       JSON.stringify(frame.result)!==JSON.stringify(result))return this.capture(entries);
    const slim=[{...entries[0],response:{...frame,result:undefined}}];
    const wire=this.capture(slim);
    if(Array.isArray(wire))wire[0].response.result=result;
    return wire;
  }
}

// SQLite stores a single copy. Keep the original API / export shape on read.
export function serializeTrace(run) {
  if(!Array.isArray(run.steps))return JSON.stringify(run);
  const steps=run.steps.map(step=>{
    if(step.type!=='mcp'||!step.response||step.wire?.length!==1||
       step.wire[0].response?.result!==step.response)return step;
    const frame=step.wire[0];
    return {...step,sharedWireResult:true,wire:[{...frame,response:{...frame.response,result:undefined}}]};
  });
  return JSON.stringify({...run,steps});
}

export function parseTrace(text) {
  const run=JSON.parse(text);
  for(const step of run.steps??[]) {
    if(step.sharedWireResult && step.wire?.length===1 && step.wire[0]?.response){
      step.wire[0].response.result=step.response;
      delete step.sharedWireResult;
    }
  }
  return run;
}
