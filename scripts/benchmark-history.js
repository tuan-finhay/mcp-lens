import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {History} from '../src/history.js';
import {CaptureStore} from '../src/store.js';

const count=Number(process.argv[2] || 10000);
if (!Number.isInteger(count) || count<100 || count>100000) throw Error('Choose 100 to 100000 calls.');
const temp=mkdtempSync(join(tmpdir(),'lens-perf-'));
const dbFile=join(temp,'load.sqlite');
let h;
try {
  h=new History(dbFile);
  const store=new CaptureStore();
  store.on('change',entry=>h.save('traffic',[entry.server,entry.session],entry.server,entry));
  const timings={};
  function measure(label,fn) {
    const started=performance.now();
    const data=fn();
    timings[label]=Number((performance.now()-started).toFixed(2));
    return data;
  }
  measure('ingestMs',()=>{
    const text='x'.repeat(512);
    const batch=process.argv[3]==='batch';
    for(let i=0;i<count;i+=25) {
      const emit=()=>{
      for(let id=i;id<Math.min(i+25,count);id++) {
      const context={session:'session-'+Math.floor(id/200),server:'test',timestamp:Date.now()};
      store.record({...context,direction:'client',message:{id,jsonrpc:'2.0',method:'tools/call',params:{name:'tool_'+id%50,arguments:{id}}}});
      store.record({...context,timestamp:context.timestamp+id%101,direction:'server',message:{id,jsonrpc:'2.0',result:{content:[{type:'text',text}]}}});
      }
      };
      if (batch) h.batch(emit); else emit();
    }
  });
  assert.ok(!h.error);
  const report=measure('reportMs',()=>h.metrics.report(0));
  assert.equal(report.reduce((s,r)=>s+r.calls,0),count);
  measure('repeatReportMs',()=>h.metrics.report(0));
  measure('listMs',()=>h.list(0));
  measure('searchNoMatchMs',()=>h.list(0,{q:'not-present'}));
  h.close();
  h=measure('reopenMs',()=>new History(dbFile));
  assert.equal(h.db.prepare('SELECT count(*) AS n FROM records').get().n,count);
  console.log(JSON.stringify({count,...timings,callsPerSec:Math.round(count*1000/timings.ingestMs),
    retained:store.entries.length,payloadMiB:+(h.storage().used/1048576).toFixed(1),
    peakRssMiB:+(process.resourceUsage().maxRSS/1024).toFixed(1)}));
} finally {
  h?.close();
  rmSync(temp,{recursive:true,force:true});
}
