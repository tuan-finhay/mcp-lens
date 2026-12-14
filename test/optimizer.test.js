import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog,review,analyze} from '../src/optimizer.js';
import {modelDefinition} from '../src/definition.js';

test('catalog budget uses active agent aliases and counts disabled servers only in full budget',()=>{
  const tool={name:'price',description:'Price lookup'};
  const active={...tool,rawName:'price',serverLabel:'Main',serverId:0};
  const pool={catalog:()=>({tools:[active]}),clients:new Map(['Main','Disabled'].map((name,i)=>[i,{context:{state:'connected',name,tools:[tool]}}]))};
  const budget=catalog(pool);
  assert.equal(budget.selected,Math.ceil(Buffer.byteLength(JSON.stringify([modelDefinition('mcp_1',active)]))/4));
  assert.ok(budget.all>budget.selected);
  assert.deepEqual(budget.entries.map(t=>t.enabled),[true,false]);
});

test('tool review separates hints, parameter suggestions and overlap',()=>{
  const tool={name:'run',annotations:{readOnlyHint:true,destructiveHint:true},inputSchema:{properties:{action:{type:'string'}}}};
  const data=review(tool,'2024-11-05',[{name:'run',serverLabel:'Other'}]);
  assert.ok(data.suggestions.some(s=>s.includes('enum')));
  assert.equal(data.warnings.length,2);
  assert.deepEqual(data.overlap,['Other · run']);
});

test('optimizer checks structured output and duplicate content without executing the tool',()=>{
  const tool={outputSchema:{type:'object',properties:{rows:{type:'array'}},required:['rows']}};
  const rows=Array.from({length:3},()=>({unused:null,metadata:{id:3}}));
  const result={structuredContent:{rows},content:[{type:'text',text:JSON.stringify({rows})}]};
  const entry={request:{params:{arguments:{query:'Việt'}}},response:{result}};
  const report=analyze(tool,entry);
  assert.equal(report.validation,'Valid structuredContent');
  assert.equal(report.fields[0].key,'rows');
  assert.equal(report.paths.find(p=>p.key==='$.rows[].metadata.id').bytes,3);
  assert.equal(report.inputs[0].key,'query');
  assert.equal(report.bytes,Buffer.byteLength(JSON.stringify(result)));
  for(const word of ['mirrors','unused','metadata']) assert.ok(report.findings.some(f=>f.includes(word)));
  result.structuredContent={rows:'wrong'};
  assert.match(analyze(tool,entry).validation,/Invalid/);
  delete result.structuredContent;
  assert.match(analyze(tool,entry).validation,/Missing/);
  assert.match(analyze(tool,{...entry,status:'error'}).validation,/Skipped/);
});
