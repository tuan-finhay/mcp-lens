import test from 'node:test';
import assert from 'node:assert/strict';
import {timeline} from '../public/waterfall.js';

test('wall time includes streaming, approval, execution, overhead and gaps once',()=>{
  const run={startedAt:1000,durationMs:500,steps:[
    {type:'llm',startedAt:1010,durationMs:200,requestStartedAt:1020,requestEndedAt:1200,ttftMs:30},
    {type:'mcp',startedAt:1220,durationMs:250,approvalStartedAt:1230,approvalMs:100,executionStartedAt:1340,executionMs:120}
  ]};
  const result=timeline(run);
  assert.deepEqual(result.totals,{wait:30,generation:150,model:0,approval:100,simulation:0,mcp:120,lens:100,unknown:0});
  assert.deepEqual(result.gaps.map(s=>s.end-s.start),[10,10,30]);
  assert.equal(result.total,500);
  assert.equal(result.overlap,false);
});
test('older and interrupted traces preserve unsplit model time and avoid fabricated MCP timings',()=>{
  const result=timeline({startedAt:100,steps:[
    {type:'llm',startedAt:100,durationMs:50},
    {type:'mcp',startedAt:140,durationMs:50,wire:[{method:'tools/call',timestamp:150,duration:30}]},
    {type:'mcp',startedAt:190,durationMs:40},
    {type:'mcp',startedAt:230}
  ]});
  assert.equal(result.overlap,true);
  assert.equal(result.partial,true);
  assert.equal(result.totals.model,50);
  assert.equal(result.totals.wait,0);
  assert.equal(result.totals.mcp,30);
  assert.equal(result.totals.unknown,40);
});
