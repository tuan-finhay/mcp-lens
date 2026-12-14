import { performance } from 'node:perf_hooks';
import { CaptureStore } from '../src/store.js';
const store=new CaptureStore(); const start=performance.now();
for(let id=0;id<100000;id++) { store.record({session:'bench',server:'benchmark',direction:'client',message:{id,method:'tools/call',params:{name:'echo',arguments:{text:'x'.repeat(256)}}}}); store.record({session:'bench',server:'benchmark',direction:'server',message:{id,result:{content:[{type:'text',text:'x'.repeat(256)}]}}}); }
const elapsed=performance.now()-start;
console.log(JSON.stringify({calls:100000,elapsedMs:Math.round(elapsed),callsPerSecond:Math.round(100000/elapsed*1000),retained:store.entries.length,bufferMB:+(store.bytes/1024/1024).toFixed(2),processRssMB:+(process.memoryUsage().rss/1024/1024).toFixed(1)},null,2));
