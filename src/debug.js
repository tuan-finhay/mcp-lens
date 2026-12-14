import {setTimeout as wait} from 'node:timers/promises';
import {CallToolResultSchema} from '@modelcontextprotocol/sdk/types.js';

export function decision(input) {
  const {mode,args,delay=0,result,message}=input;
  if (mode==='deny') return {mode};
  if (mode==='live') {
    if (!args || Array.isArray(args) || typeof args!=='object') throw Error('Arguments must be a JSON object.');
    if (input.confirmLive!==true) throw Error('Confirm the live call with its exact arguments.');
    return {mode,args:structuredClone(args)};
  }
  if (!['mock','empty','error','timeout'].includes(mode)) throw Error('Choose a debug action.');
  if (!Number.isInteger(delay) || delay<0 || delay>60000) throw Error('Delay must be 0–60000 ms.');
  let output;
  if (mode==='mock') {
    const parsed=CallToolResultSchema.safeParse(result);
    if (!parsed.success || !Array.isArray(result?.content)) throw Error('Use an MCP result object with a valid content array.');
    output=parsed.data;
  } else if (mode==='empty') output={content:[]};
  else {
    if (message!==undefined && (typeof message!=='string' || message.length>4000)) throw Error('Use an error message of up to 4000 characters.');
    const text=mode==='timeout' ? 'Simulated MCP timeout after '+delay+' ms.' : message || 'Simulated tool error.';
    output={isError:true,content:[{type:'text',text}]};
  }
  if (Buffer.byteLength(JSON.stringify(output))>512*1024) throw Error('Mock result exceeds 512 KiB.');
  return {mode,delay,output};
}

export async function simulate(choice,step,signal) {
  step.simulation={mode:choice.mode,delay:choice.delay,startedAt:Date.now()};
  try {
    if (choice.delay) await wait(choice.delay,undefined,{signal});
    signal.throwIfAborted();
    return choice.output;
  } finally {step.simulation.durationMs=Date.now()-step.simulation.startedAt;}
}
