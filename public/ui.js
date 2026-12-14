export function styleButton(node,priority='secondary'){
  node.classList.add('lens-button');
  node.dataset.priority=priority;
  node.dataset.size='sm';
  return node;
}
export function statusBadge(status){
  const color=({success:'green',error:'red',pending:'orange',notification:'neutral'})[status]||'neutral';
  return '<span class="lens-badge" data-size="sm" data-appearance="soft" data-color="'+color+'">';
}
let noticeTimer;
export function notify(message){
  const notice=document.getElementById('notice');
  notice.textContent=message;
  clearTimeout(noticeTimer);
  noticeTimer=setTimeout(()=>{notice.textContent='';},3200);
}
export function icon(name){
  const span=document.createElement('span');
  span.className='lens-button__icon';
  span.setAttribute('aria-hidden','true');
  const glyph=document.createElement('i');
  glyph.className='ri-'+name+'-line';
  span.append(glyph);
  return span;
}

// Preserve the control itself so form validation, labels and event handlers still work.
export function inputField(control,action){
  const multiline=control.tagName==='TEXTAREA';
  const field=document.createElement('div');
  field.className=multiline?'lens-input lens-textarea':'lens-input';
  field.dataset.variant=multiline?'field':'inline';
  field.innerHTML='<div class="lens-input__shell"><div class="lens-input__body"><div class="lens-input__main"></div></div></div>';
  control.replaceWith(field);
  control.classList.add('lens-input__control','body-4');
  if(multiline)control.classList.add('lens-textarea__control');
  field.querySelector('.lens-input__main').append(control);
  if(action){
    const slot=document.createElement('div');
    slot.className='lens-input__action';
    slot.append(action);
    field.firstElementChild.append(slot);
  }
  return field;
}

export function initUI(){
  document.querySelectorAll('[data-lens-field]').forEach(control=>inputField(control));

  // Existing panels own their selection and loading lifecycle.
  for(const tabs of document.querySelectorAll('.tabs,.metric-tabs,.server-tabs,.tool-bar [role=group]')){
    tabs.classList.add('lens-tabs');
    tabs.dataset.variant='subcontent';
    tabs.dataset.size='sm';
    for(const button of tabs.querySelectorAll('button')){
      button.classList.remove('lens-button');
      button.classList.add('lens-tab');
      if(button.getAttribute('role')==='tab')continue;
      const sync=()=>button.setAttribute('aria-selected',String(button.getAttribute('aria-pressed')==='true'||button.classList.contains('selected')));
      sync();
      new MutationObserver(sync).observe(button,{attributeFilter:['aria-pressed','class']});
    }
  }
}
