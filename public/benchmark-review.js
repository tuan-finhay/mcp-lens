import {openPayloadReader,renderAnswer} from './playground.js';

const $=id=>document.getElementById('bm'+id);
const verdict=pass=>pass==null?'Inconclusive':pass?'Passed':'Failed';
const kind=event=>({judge:'Judge',manual:'Manual',restore:'Automatic restored'})[event.kind];
function jsonOrText(raw){
  try{return JSON.parse(raw);}catch{return raw;}
}

export function mountReview(api,onChange) {
  const dialog=$('Inspector'),status=$('ReviewStatus'),history=$('Attempt');
  let key,view,busy=false;
  function tab(manual){
    $('Inspection').hidden=manual;
    $('ManualForm').hidden=!manual;
    $('InspectTab').setAttribute('aria-pressed',String(!manual));
    $('ManualTab').setAttribute('aria-pressed',String(manual));
  }
  $('ManualTab').onclick=()=>tab(true);
  $('InspectTab').onclick=()=>tab(false);
  function detail(){
    const event=view.result.reviews[history.value];
    $('PayloadActions').hidden=!event?.captured;
    $('ReviewDetail').textContent=event?[
      event.model,event.http && 'HTTP '+event.http,event.finishReason,event.durationMs!=null && event.durationMs+' ms',
      event.kind!=='restore' && verdict(event.pass),event.reason,
      event.kind==='judge'&&!event.captured && 'Raw payload unavailable for this older attempt.'
    ].filter(Boolean).join(' · '):'No Judge attempt recorded.';
  }
  history.onchange=detail;
  for(const side of ['Request','Response']){
    $('Raw'+side).onclick=async()=>{
      const current=key,attempt=Number(history.value);
      try{
        const raw=await api('judge-payload',{...key,attempt});
        if(key!==current || !dialog.open || attempt!==Number(history.value))return;
        openPayloadReader('Judge · '+$('ReviewContext').textContent+' · #'+(attempt+1),
          jsonOrText(raw.request),raw.response?jsonOrText(raw.response):undefined,side.toLowerCase(),'',undefined,raw);
      }catch(error){if(key===current)status.textContent=error.message;}
    };
  }
  function controls(){
    $('Rejudge').disabled=busy||view.running||!view.destination||!view.result.completed||!$('Rubric').value.trim();
    $('ManualForm').querySelector('button').disabled=busy||view.running;
    $('Rubric').disabled=busy;
  }
  $('Rubric').oninput=controls;
  async function load(current){
    const saved=await api('review',current);
    if(key!==current)return;
    view=saved;
    const {result:r,destination:d}=saved;
    renderAnswer($('Answer'),saved.answer||'No final answer');
    $('Effective').textContent=[
      (r.manual?'Manual':'Automatic')+' · '+verdict(r.pass),
      r.manual?.reason,r.manual && 'Automatic: '+verdict(r.autoPass),...r.problems
    ].filter(Boolean).join(' · ');
    $('Verdict').querySelector('[value=restore]').disabled=!r.manual;
    $('ManualForm').reset();
    history.replaceChildren();
    for(let i=r.reviews.length-1;i>=0;i--){
      const e=r.reviews[i];
      history.add(new Option(['#'+(i+1),kind(e),e.kind!=='restore'&&verdict(e.pass),e.at&&new Date(e.at).toLocaleString()].filter(Boolean).join(' · '),i));
    }
    history.disabled=!history.length;
    detail();
    $('Rubric').value=saved.reference;
    $('Destination').textContent=d?d.model+' · '+d.baseUrl:saved.unavailable;
    $('ReviewBody').hidden=false;
    status.textContent=saved.running?'Wait for the benchmark to finish before reviewing.':'';
    controls();
  }
  async function submit(action,fields){
    if(busy)return;
    const current=key;
    busy=true;controls();
    status.textContent=action==='rejudge'?'Waiting for Judge…':'Saving review…';
    try{
      await api(action,{...current,version:view.version,...fields});
      await onChange(current);
      if(key!==current)return;
      await load(current);
      if(key!==current)return;
      tab(false);
      const last=view.result.reviews.at(-1);
      status.textContent=action==='rejudge'?
        (last.pass===null?'Inconclusive. Previous decisions are preserved.':view.result.manual?'Re-judged. Manual verdict still applies.':'Re-judged using the saved answer.'):'Review saved.';
    }catch(error){if(key===current)status.textContent=error.message;}
    finally{busy=false;if(view)controls();}
  }
  $('Rejudge').onclick=()=>submit('rejudge',{destination:view.destination,reference:$('Rubric').value});
  $('ManualForm').onsubmit=event=>{
    event.preventDefault();
    const value=$('Verdict').value,reason=$('Reason').value.trim();
    if(!reason){status.textContent='Please enter a reason.';return;}
    submit(value==='restore'?'restore':'manual',{pass:value==='unknown'?null:value==='pass',reason});
  };
  dialog.onclose=()=>{key=null;view=null;};
  return async (report,row)=>{
    key={id:report.id,seq:row.seq};
    const server=report.servers.find(s=>s.id===row.server);
    $('ReviewContext').textContent=server.label+' #'+(server.id+1)+' · Case '+(row.index+1)+' · Run '+(row.repeat+1);
    $('Task').textContent=report.suite.cases[row.index].prompt;
    $('ReviewBody').hidden=true;
    status.textContent='Loading saved result…';
    tab(false);
    dialog.showModal();
    try{await load(key);}catch(error){status.textContent=error.message;}
  };
}
