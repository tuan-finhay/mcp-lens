import {usageTotals,costText,savingsText} from './cost.js';
import {showProtocol} from './protocol.js';
import {openWaterfall,openRunInsights} from './waterfall.js';
import { replayButton } from './replay.js';
import {recordedModelContent} from './diff.js';
import {openModelDiff,openPayloadReader} from './playground.js';

const $ = id => document.getElementById(id);
function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}
function button(label, action) {
  const node = element('button',label);
  node.onclick = action;
  return node;
}

export function mountHistory(token) {
  let page = 0, current, requestId = 0;
  const content = $('historyContent');
  async function api(path, data = {}) {
    const response = await fetch('/api/history/' + path, {
      method:'POST', headers:{Authorization:'Bearer ' + token,'Content-Type':'application/json'},
      body:JSON.stringify(data)
    });
    if (!response.ok) throw Error(await response.text());
    return response.json();
  }
  async function run(work) {
    $('historyError').textContent = '';
    try { await work(); } catch (error) { $('historyError').textContent = error.message; }
  }
  const sessions = $('historySessions');
  let timer;
  function dateBound(id, end=false) {
    const value = $(id).value;
    if (!value) return null;
    const date = new Date(value+'T00:00:00');
    if (end) date.setDate(date.getDate()+1);
    return date.getTime();
  }
  function options(id,label,values) {
    const select = $(id), previous=select.value;
    const names=new Set(values);
    if (previous) names.add(previous);
    select.replaceChildren(new Option(label,''), ...Array.from(names,name=>new Option(name,name)));
    select.value=previous;
  }
  function clearDetail(message) {
    $('historyMatches').hidden=true;
    $('historyPrev').onclick=$('historyNext').onclick=null;
    current=null;
    $('historySelected').textContent='Session details';
    $('historyCost').hidden=true;
    $('historyNote').hidden=true;
    $('historyEdit').hidden=true;
    $('historyEdit').onclick=null;
    $('historyValidate').hidden=true;
    $('historyValidate').onclick=null;
    $('historyExport').hidden=true;
    content.replaceChildren(element('p',message));
  }
  function list(preferred) {
    clearTimeout(timer);
    timer=null;
    const id = ++requestId;
    const filters={scope:$('historyScope').value,q:$('historyQuery').value,server:$('historyServer').value,tool:$('historyTool').value,
      from:dateBound('historyFrom'),to:dateBound('historyTo',true)};
    sessions.replaceChildren();
    clearDetail('Loading sessions…');
    if (filters.from!=null && filters.to!=null && filters.from>=filters.to) {
      clearDetail('Choose an end date on or after the start date.');
      return;
    }
    run(async () => {
      const data = await api('list?page=' + page,filters);
      if (id !== requestId) return;
      options('historyServer','All servers',data.servers);
      options('historyTool','All tools',data.tools);
      if (!$('historyDays').matches(':focus')) $('historyDays').value = data.days;
      if (!$('historyMiB').matches(':focus')) $('historyMiB').value=data.mib;
      const mib=value=>(value/1048576).toFixed(2);
      $('historyUsage').textContent=mib(data.storage.used)+' MiB stored · '+mib(data.storage.protected)+' MiB pinned';
      const warnings = data.error || '';
      sessions.scrollTop=0;
      for (const session of data.sessions) {
        const row = button('', () => view(session.id,filters));
        row.className = 'history-row';
        row.dataset.session=session.id;
        row.append(element('strong',session.title),element('span',
          [session.pinned ? 'Pinned' : '',session.marked ? '★ '+session.marked : '',session.noted ? 'Notes' : '',session.imported ? 'Imported' : '',session.kind === 'chat' ? 'Conversation' : 'Traffic',
          session.total + (session.kind === 'chat' ? ' turns' : ' calls'),new Date(session.updated).toLocaleString()].filter(Boolean).join(' · ')));
        sessions.append(row);
      }
      if (!data.sessions.length) {
        sessions.append(element('p','No sessions found.'));
        clearDetail('No sessions to display. Try changing the filters.');
      } else view(data.sessions.find(s=>s.id===preferred)?.id || data.sessions[0].id,filters);
      $('historyError').textContent=warnings;
      if (page) sessions.append(button('Previous',()=>{page--;list();}));
      if (data.more) sessions.append(button('Next',()=>{page++;list();}));
    });
  }
  function view(sessionId,filters) {
    const id = ++requestId;
    for (const row of sessions.querySelectorAll('[data-session]')) {
      row.setAttribute('aria-pressed',String(row.dataset.session===sessionId));
    }
    clearDetail('Loading session…');
    run(async () => {
      const session = await api('read?id=' + sessionId);
      if (id !== requestId) return;
      current = session.id;
      $('historySelected').textContent=session.title;
      $('historySelected').title=session.title;
      $('historyEdit').hidden=false;
      $('historyEdit').onclick=()=>{
        $('sessionTitle').value=session.title;
        $('sessionNote').value=session.note;
        $('sessionPin').checked=session.pinned;
        $('sessionError').textContent='';
        $('sessionEditor').showModal();
      };
      const cost=session.kind==='chat' ? costText(usageTotals(session.items)) : '';
      $('historyCost').hidden=!cost;
      $('historyCost').textContent=cost;
      $('historyNote').textContent=session.note;
      $('historyNote').hidden=!session.note;
      $('historyExport').hidden=false;
      $('historyValidate').hidden=session.kind!=='traffic';
      $('historyValidate').onclick=()=>showProtocol(token,{sessionId:session.id},session.items,openPayloadReader);
      content.replaceChildren();
      renderDetails(session,filters);
    });
  }
  function renderDetails(session,{scope,q,server,tool,from,to}) {
    const term=q.trim().toLowerCase();
    const filtered=!!(server || tool || from!=null || to!=null);
    const rows=[], hits=[];
    function accepts(call,at) {
      return (!server || call.server===server) &&
        (!tool || (call.method==='tools/call' && (call.tool || call.request?.params?.name)===tool)) &&
        (from==null || at>=from) && (to==null || at<to);
    }
    function add(row,hit) {
      if (hit) { row.hit=hits.length; hits.push(rows.length); }
      rows.push(row);
    }
    function highlight(node) {
      if (!term) return;
      const text=node.textContent, lower=text.toLowerCase();
      let start=0;
      node.replaceChildren();
      for (let i=lower.indexOf(term);i>=0;i=lower.indexOf(term,start)) {
        node.append(text.slice(start,i),element('mark',text.slice(i,i+term.length)));
        start=i+term.length;
      }
      node.append(text.slice(start));
    }
    highlight($('historySelected'));
    highlight($('historyNote'));
    const marks=new Set(session.bookmarks);
    for (const [index,item] of session.items.entries()) {
      if (scope==='bookmarks' && !marks.has(index)) continue;
      const chat=session.kind==='chat';
      if (chat) {
        const meta=new Date(item.startedAt).toLocaleString()+' · '+item.model+' · '+item.status+(Number.isFinite(item.costUSD)?' · ≈ $'+item.costUSD.toFixed(6):'');
        for (const [text,tag,style] of [[meta,'small'],[item.prompt,'p','history-prompt'],[item.answer || item.error,'p']]) {
          if (text) add({text:String(text),tag,style,run:tag==='small'?item:null,index:tag==='small'?index:null},accepts({},item.startedAt) &&
            (term ? String(text).toLowerCase().includes(term) : filtered && tag==='small'));
        }
      }
      for (const [stepIndex,step] of (chat ? item.steps : [item]).entries()) {
        const label=String(step.label || step.tool || step.method || 'Step');
        const wire=Array.isArray(step.wire) ? step.wire : [];
        const calls=chat ? wire : [step];
        const eligible=!filtered || calls.some(c=>c && accepts(c,c.timestamp ?? step.startedAt ?? item.startedAt));
        const row={index:chat ? null : index,turn:chat ? item : null,stepIndex,step,label,source:chat ? wire.find(c=>c?.method==='tools/call') : step};
        if (eligible && term) {
          const {request,response,wire:rawWire,...metadata}=step;
          for (const [field,value] of [['Request',request],['Response',response],['Wire',rawWire],['Details',metadata]]) {
            if (value==null) continue;
            const text=JSON.stringify(value);
            const i=text.toLowerCase().indexOf(term);
            if (i<0) continue;
            row.side=field==='Request'?'request':'response';
            row.preview=field+' · '+(i>55?'…':'')+text.slice(Math.max(0,i-55),i+term.length+75)+(text.length>i+term.length+75?'…':'');
            break;
          }
        }
        add(row,eligible && (term ? !!row.preview : filtered));
      }
    }
    let active=-1, start=0, end=0;
    function stepResult(step) {
      return step.wire ? {result:step.response,wire:step.wire,error:step.error} : step.response ?? step.error ?? step.transportError;
    }
    function renderRow(data) {
      const {step,label,source,preview,side,hit}=data;
      let node;
      if (!step) {
        node=element(data.tag,data.text,data.style);
        highlight(node);
        if (data.run?.steps.length) {
          const action=button('Waterfall',()=>openWaterfall(data.run,openPayloadReader));
          action.className='history-waterfall';
          const insights=button('Insights',()=>openRunInsights(data.run,(stepIndex,side)=>{
            const position=rows.findIndex(r=>r.turn===data.run && r.stepIndex===stepIndex);
            if(position<0 || current!==session.id)return;
            if(position<start||position>=end)showPage(position);
            content.querySelector('.history-current')?.classList.remove('history-current');
            const target=content.children[position-start+(start?1:0)];
            target.classList.add('history-current');
            target.scrollIntoView({block:'center'});
            const step=data.run.steps[stepIndex];
            const error=step.response?.content?.[0]?.text??step.response?.error?.message??step.error;
            const search=side==='response' && (step.status==='error'||step.response?.isError) && typeof error==='string'
              ?error.slice(0,80):'';
            openPayloadReader('Step '+(stepIndex+1)+' · '+step.label,step.request,stepResult(step),side,search);
          }));
          insights.className='history-insights';
          node.append(insights,action);
        }
      } else {
        const result=stepResult(step);
        const row=button('',()=>openPayloadReader(label,step.request,result,side || 'response',preview ? q.trim() : ''));
        row.className='history-row';
        const duration=step.durationMs ?? step.duration;
        const info=[step.simulation ? 'Simulated '+step.simulation.mode : '',step.status,duration==null ? '' : duration+' ms',new Date(step.timestamp ?? step.startedAt).toLocaleTimeString()+savingsText(step.dedup?.saved)];
        row.append(element('strong',label),element('span',info.filter(Boolean).join(' · ')));
        if (preview) row.append(element('code',preview));
        for (const child of row.children) highlight(child);
        const replay=replayButton(source,token);
        node=row;
        const chatCall=data.turn && step.type==='mcp';
        const linked=!data.turn && step.method==='tools/call' && step.traceId && step.stepId && !session.imported;
        if (replay || chatCall || linked) {
          node=element('div','','history-call');
          node.append(row);
          if (chatCall || linked) {
            const compare=button('Compare',()=>run(async()=>{
              const raw=chatCall ? step.response : step.response?.result;
              const response=raw?.captureOmitted || raw===undefined ? source?.response?.result : raw;
              if (response===undefined || response?.captureOmitted)
                throw Error('Raw MCP result missing or over the capture limit.');
              compare.disabled=true;
              try {
                const saved=chatCall ? {
                  modelContent:recordedModelContent(data.turn.steps,data.stepIndex),
                  dedup:step.dedup,forwardedTruncated:step.forwardedTruncated
                } : await api('compare',{sid:session.id,rid:step.id});
                if (!compare.isConnected || current!==session.id) return;
                if (typeof saved.modelContent!=='string')
                  throw Error('No matching tool message in the next saved LLM request.');
                openModelDiff({label,response,...saved});
              } finally {compare.disabled=false;}
            }));
            compare.className='history-compare';
            compare.title='Compare Raw result and To LLM from History without replaying';
            compare.setAttribute('aria-haspopup','dialog');
            node.append(compare);
          }
          if (replay) node.append(replay);
        }
      }
      if (data.index!=null) {
        const index=data.index;
        const star=button('',()=>run(async()=>{
          const enabled=!marks.has(index);
          star.disabled=true;
          try {
            await api('bookmark',{id:session.id,index,enabled});
            if (enabled) marks.add(index); else marks.delete(index);
            updateStar();
            if (current===session.id) {
              const selected=sessions.querySelector('[aria-pressed=true] span');
              if (selected) selected.textContent=selected.textContent.replace(/★ \d+ · /,'');
              if (selected && marks.size) selected.prepend('★ '+marks.size+' · ');
              if (scope==='bookmarks') list(session.id);
            }
          } finally {star.disabled=false;}
        }));
        function updateStar() {
          star.textContent=marks.has(index)?'★':'☆';
          star.setAttribute('aria-pressed',String(marks.has(index)));
          star.title=marks.has(index)?'Remove bookmark':'Bookmark this '+(data.run?'turn':'call');
          star.setAttribute('aria-label',star.title);
        }
        updateStar();
        star.className='history-star';
        if (data.step && !node.classList.contains('history-call')) {
          const group=element('div','','history-entry');
          group.append(node);
          node=group;
        }
        node.prepend(star);
      }
      if (hit!=null) node.dataset.hit=hit;
      return node;
    }
    function showPage(index) {
      start=Math.floor(index/100)*100;
      end=Math.min(start+100,rows.length);
      content.replaceChildren();
      if (start) content.append(button('Previous 100',()=>showPage(start-1)));
      for (const data of rows.slice(start,end)) content.append(renderRow(data));
      if (end<rows.length) content.append(button('Show more',()=>showPage(end)));
      content.scrollTop=0;
    }
    function move(delta) {
      if (!hits.length) return;
      active=(active+delta+hits.length)%hits.length;
      const index=hits[active];
      if (index<start || index>=end) showPage(index);
      content.querySelector('.history-current')?.classList.remove('history-current');
      const node=content.querySelector('[data-hit="'+active+'"]');
      node.classList.add('history-current');
      const target=node.querySelector('mark') || node;
      content.scrollTop+=target.getBoundingClientRect().top-content.getBoundingClientRect().top-content.clientHeight/3;
      $('historyCount').textContent=(active+1)+' / '+hits.length;
    }
    $('historyMatches').hidden=!term && !filtered;
    $('historyCount').textContent='No matches';
    $('historyPrev').disabled=$('historyNext').disabled=!hits.length;
    $('historyPrev').onclick=()=>move(-1);
    $('historyNext').onclick=()=>move(1);
    if (hits.length) move(1);
    else showPage(0);
  }
  $('sessionCancel').onclick=()=>$('sessionEditor').close();
  $('sessionForm').onsubmit=async event=>{
    event.preventDefault();
    const id=current;
    try {
      await api('annotate',{id,title:$('sessionTitle').value,note:$('sessionNote').value,pinned:$('sessionPin').checked});
      $('sessionEditor').close();
      if ($('sessionPin').checked) page=0;
      list(id);
    } catch(error) {$('sessionError').textContent=error.message;}
  };
  $('historyOpen').onclick = () => { page=0; list(); };
  $('retentionToggle').onclick = () => {
    $('historyList').hidden=!$('historyList').hidden;
    $('retentionToggle').setAttribute('aria-expanded',String(!$('historyList').hidden));
  };
  const filters=$('historyFilters');
  $('historyQuery').onkeydown=event=>{
    if (event.key!=='Enter' || event.isComposing || timer || $('historyMatches').hidden) return;
    event.preventDefault();
    $(event.shiftKey?'historyPrev':'historyNext').click();
  };
  filters.onsubmit=event=>{event.preventDefault();page=0;list();};
  filters.oninput=event=>{
    clearTimeout(timer);
    page=0;
    timer=setTimeout(()=>list(),event.target.type==='search'?300:0);
  };
  filters.onreset=()=>{page=0;clearTimeout(timer);timer=setTimeout(()=>list(),0);};
  $('historyRetention').onsubmit = event => {
    event.preventDefault();
    const days = $('historyDays').valueAsNumber;
    const mib=$('historyMiB').valueAsNumber;
    const limits=[days ? days+' days of inactivity' : '',mib ? mib+' MiB of stored payloads' : ''].filter(Boolean);
    if (limits.length && !confirm('Apply '+limits.join(' and ')+'? Older unpinned sessions beyond either limit will be permanently removed.')) return;
    run(async()=>{await api('retention',{days,mib});page=0;list();});
  };
  $('historyExport').onclick = () => run(async () => {
    if (!confirm('Common credential fields are masked. Prompts, personal data and tool results may still be sensitive. Review the file before sharing.')) return;
    const session = await api('export?id=' + current);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(session)],{type:'application/json'}));
    link.download = 'lens-' + session.id + '.mcplens';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),10000);
  });
  $('historyImport').onclick = () => $('historyFile').click();
  $('historyFile').onchange = () => run(async () => {
    const file = $('historyFile').files[0];
    $('historyFile').value = '';
    if (!file) return;
    if (file.size > 64*1024*1024) throw Error('File exceeds 64 MiB.');
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw Error('Invalid JSON file.'); }
    const imported = await api('import',data);
    page=0;
    filters.reset();
    list(imported.id);
  });
}
