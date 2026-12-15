// Keep tool names scoped to a server. A repeated call is counted only within
// its own execution, never across independent cases or benchmark repeats.
export function aggregateTools(report) {
  const groups=new Map(), totals=new Map();
  const servers=new Map(report.servers.map(s=>[s.id,s]));
  for(const row of report.results) {
    for(const item of row.toolStats??[]) {
      const key=JSON.stringify([row.server,item.name]);
      if(!groups.has(key)) groups.set(key,{
        server:servers.get(row.server),name:item.name,calls:0,raw:0,forwarded:0,
        ms:0,timed:0,delivered:0,errors:0,duplicates:0,peak:{}
      });
      const group=groups.get(key);
      group.calls++;
      if(item.duplicate)group.duplicates++;
      if(item.status==='error')group.errors++;
      if(item.ms!=null)group.timed++;
      if(item.forwarded!=null)group.delivered++;
      for(const metric of ['raw','forwarded','ms']) {
        if(item[metric]==null)continue;
        group[metric]+=item[metric];
        if(!group.peak[metric]||item[metric]>group.peak[metric][metric])
          group.peak[metric]={...item,row};
      }
      totals.set(row.server,(totals.get(row.server)??0)+(item.forwarded??0));
    }
  }
  return [...groups.values()].map(g=>({...g,serverTokens:totals.get(g.server.id),
    avgMs:g.timed?g.ms/g.timed:null,maxMs:g.peak.ms?.ms??null}));
}

export function diagnose(group,call,metric) {
  const time=metric==='maxMs'||metric==='avgMs';
  const notes=[];
  if(call.status==='error') notes.push('This call failed. Inspect the error and validate arguments before retrying.');
  if(call.status==='denied') notes.push('Approval was denied. Review the permission policy before comparing server timings.');
  if(call.truncated) notes.push('The result exceeded the forwarding limit. Return fewer fields or a smaller page.');
  if(group.duplicates) notes.push(group.duplicates+' identical repeat(s) within a turn. Reuse results for unchanged read-only queries when freshness permits.');
  if(call.items>=100 || (call.emptyArgs && call.raw>=4000)) {
    notes.push((call.items!=null?call.items.toLocaleString('en-US')+' items returned':'Large result')+
      (call.emptyArgs?' with no arguments. ':'. ')+
      'Check whether a targeted lookup can replace the full list. Add filters or pagination and document when to skip this call.');
  } else if(call.forwarded>=4000) {
    notes.push('A large response reached the model. Project only requested fields and paginate long results.');
  }
  if(call.raw>=1000 && call.forwarded!=null && !call.truncated && call.raw>1.7*call.forwarded)
    notes.push('The raw payload is much larger than the model message. Compare Raw → LLM for redundant fields.');
  if(call.ms>=1000)notes.push('MCP took at least one second excluding approval. Check upstream timings and compare repeated calls with the same inputs.');
  // Sample size alone is not evidence of a performance problem.
  const limited=(time || call.ms>=1000) && group.timed<3;
  const severity=call.status==='error'?'error':notes.length?'warning':'neutral';
  if(limited)notes.push('Too few timed calls to establish a trend. Repeat this case before changing the server.');
  if(!notes.length)notes.push('No clear bottleneck in this sample. Compare the arguments and output with another run before optimizing.');
  return {severity,limited,notes};
}
