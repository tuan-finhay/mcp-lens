const finite=Number.isFinite;
const phases={
  wait:'LLM · first token',generation:'LLM · streaming',model:'LLM · unsplit',
  approval:'Approval',simulation:'Simulation',mcp:'MCP',lens:'Lens / overhead',unknown:'Unmeasured'
};
const ms=n=>n.toLocaleString('en-US',{maximumFractionDigits:1})+' ms';

// Steps can overlap in imported traces. Charge only uncovered wall time to
// overhead and preserve concurrent spans on their original tracks.
export function timeline(run) {
  const steps=run.steps.filter(s=>finite(s.startedAt) && finite(s.durationMs) && s.durationMs>=0);
  const origin=finite(run.startedAt) ? run.startedAt : steps.reduce((n,s)=>Math.min(n,s.startedAt),Infinity);
  const total=steps.reduce((n,s)=>Math.max(n,s.startedAt-origin+s.durationMs),finite(run.durationMs)?run.durationMs:0);
  const totals=Object.fromEntries(Object.keys(phases).map(k=>[k,0]));
  function span(type,start,end) {
    totals[type]+=end-start;
    return {type,start,end};
  }
  const rows=steps.map(step=>{
    const start=Math.max(0,step.startedAt-origin),end=start+step.durationMs;
    const segments=[];
    let cursor=start;
    function add(type,at,until) {
      const a=Math.max(cursor,Math.min(end,at-origin)),b=Math.max(a,Math.min(end,until-origin));
      if (a>cursor) segments.push(span('lens',cursor,a));
      if (b>a) segments.push(span(type,a,b));
      cursor=b;
    }
    if (step.type==='llm') {
      const begin=step.requestStartedAt ?? step.startedAt,finish=step.requestEndedAt ?? end+origin;
      if (finite(step.ttftMs)) {
        add('wait',begin,begin+step.ttftMs);
        add('generation',begin+step.ttftMs,finish);
      } else add('model',begin,finish);
    } else {
      if (finite(step.approvalMs)) {
        const begin=step.approvalStartedAt ?? step.startedAt;
        add('approval',begin,begin+step.approvalMs);
      }
      const wire=Array.isArray(step.wire) && step.wire.find(e=>e?.method==='tools/call');
      const duration=step.executionMs ?? wire?.duration;
      if (finite(step.simulation?.durationMs)) {
        add('simulation',step.simulation.startedAt,step.simulation.startedAt+step.simulation.durationMs);
      } else if (finite(duration)) {
        const begin=step.executionStartedAt ?? wire?.timestamp ?? origin+cursor;
        add('mcp',begin,begin+duration);
      } else if (finite(step.dispatchAt)) add('unknown',step.dispatchAt,step.returnedAt ?? end+origin);
      else if (step.approved!==false && step.status!=='denied') add('unknown',cursor+origin,end+origin);
    }
    if (cursor<end) segments.push(span('lens',cursor,end));
    return {step,start,end,segments};
  });
  const gaps=[];
  let last=0,overlap=false;
  for (const row of [...rows].sort((a,b)=>a.start-b.start)) {
    if (row.start>last) gaps.push(span('lens',last,row.start));
    if (row.start<last) overlap=true;
    last=Math.max(last,row.end);
  }
  if (last<total) gaps.push(span('lens',last,total));
  return {total,rows,totals,gaps,overlap,partial:steps.length!==run.steps.length || !finite(run.durationMs)};
}

function node(tag,text='',cls='') {
  const n=document.createElement(tag);
  n.textContent=text;n.className=cls;return n;
}
function track(segments,total) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 1000 24');
  svg.setAttribute('preserveAspectRatio','none');
  svg.setAttribute('aria-hidden','true');
  for (const s of segments) {
    const rect=document.createElementNS(svg.namespaceURI,'rect');
    const x=s.start*1000/total;
    rect.setAttribute('x',String(Math.min(998,x)));
    rect.setAttribute('width',String(Math.max(2,(s.end-s.start)*1000/total)));
    rect.setAttribute('height','16');rect.setAttribute('y','4');
    rect.setAttribute('class','wf-'+s.type);
    const title=document.createElementNS(svg.namespaceURI,'title');
    title.textContent=phases[s.type]+' · '+ms(s.end-s.start);
    rect.append(title);svg.append(rect);
  }
  return svg;
}

export function openWaterfall(run,inspect) {
  const {rows,totals,total,gaps,overlap,partial}=timeline(run);
  const dialog=node('dialog','','waterfall');
  dialog.setAttribute('aria-label','Waterfall timeline');
  const head=node('div','','modal-head'),close=node('button','Close');
  close.onclick=()=>dialog.close();
  head.append(node('h2','Waterfall · '+ms(total)),close);
  const summary=node('div','','wf-summary');
  for (const [type,value] of Object.entries(totals)) if (value) {
    const label=node('span');
    label.append(node('i','','wf-'+type),phases[type]+' · '+ms(value));
    summary.append(label);
  }
  dialog.append(head,node('p',run.prompt),summary);
  if (partial) dialog.append(node('p','Incomplete trace. Only steps with recorded timings are shown.'));
  if (overlap) dialog.append(node('p','Overlapping steps contribute to each phase separately.'));
  const chart=node('div','','wf-chart');
  const axis=node('div','','wf-row wf-axis'),ticks=node('div','','wf-ticks');
  for (let i=0;i<=4;i++) ticks.append(node('span',ms(total*i/4)));
  axis.append(node('strong','Step'),ticks,node('strong','Duration'));
  chart.append(axis);
  for (const [i,{step,start,end,segments}] of rows.entries()) {
    const row=node('button','','wf-row'),info=node('div');
    const times=segments.map(s=>phases[s.type]+' '+ms(s.end-s.start));
    info.append(node('strong',(i+1)+'. '+step.label),node('small',step.status+' · +'+ms(start)+
      (finite(step.ttftMs)?' · TTFT '+ms(step.ttftMs):'')));
    if (step.type==='mcp') info.append(node('small',times.join(' · ')));
    row.title=times.join(' · ');
    row.append(info,track(segments,total || 1),node('strong',ms(end-start)));
    row.onclick=()=>inspect(step.label,step.request,step.wire ? {result:step.response,wire:step.wire,error:step.error} : step.response ?? step.error,'response');
    chart.append(row);
  }
  if (gaps.length) {
    const row=node('div','','wf-row');
    row.append(node('small','Between steps'),track(gaps,total),node('strong',ms(gaps.reduce((sum,s)=>sum+s.end-s.start,0))));
    chart.append(row);
  }
  dialog.append(chart,node('p','Select a step to inspect it. TTFT measures the first streamed text or tool delta. Unsplit LLM time has no observed first token. Overhead is residual wall time, including gaps.'));
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
}
