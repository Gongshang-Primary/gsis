import { el, button } from './ui.js';
import { periodEnd } from './absence-periods.js';

const periods=Array.from({length:17},(_,i)=>i);
const describe=l=>[l.subject,l.className,l.venue].filter(Boolean).join(' · ') || 'Lesson';
export function validChoice(data,choice) {
  return data.lessons.some(l=>l.period===choice.period && (!choice.lessonId || l.id===choice.lessonId)) &&
    !!data.colleagues.find(c=>c.id===choice.staffId)?.[choice.combine ? 'combine' : 'available']?.includes(choice.period);
}

export function arrangements({date,name,starts,load,selected=[],onKeep}) {
  const panel=el('dialog',null,'roster-arrange');
  const title='Arrange relief with colleagues';
  panel.setAttribute('aria-label',title);
  const heading=el('div',null,'arrange-tools');
  const close=button('×',()=>panel.close());
  close.setAttribute('aria-label','Close arrangements');
  heading.append(el('h2',title),close);
  const when=new Date(date);
  const fmt=options=>when.toLocaleDateString('en-GB',{timeZone:'UTC',...options});
  const day=fmt({day:'numeric',month:'short',year:'numeric'})+' ('+fmt({weekday:'short'})+')';
  const sub=el('strong',name+' · '+day);
  const tools=el('div',null,'arrange-tools');
  const filter=el('label','Find colleagues'), input=el('input');
  input.type='search';
  input.placeholder='Enter part of a name';
  filter.append(input);
  const refresh=button('Refresh availability',update);
  tools.append(filter,refresh);
  const status=el('p');
  status.setAttribute('role','status');
  const scroll=el('div',null,'arrange-scroll'), summary=el('div',null,'arrange-summary');
  const table=el('table');
  table.setAttribute('aria-label','Colleague availability');
  scroll.append(table);
  const actions=el('div',null,'arrange-tools');
  const keep=button('Keep arrangements',()=>{
    if (keep.disabled) return;
    onKeep([...choices.values()]);
    panel.close();
  },'primary');
  actions.append(el('span','Draft only. Unselected lessons go to automatic allocation.'),keep);
  panel.append(heading,sub,tools,status,scroll,summary,actions);
  document.body.append(panel);
  const choices=new Map(selected.filter(c=>c.staffId).map(c=>[c.period,{...c}]));
  let data, active;
  input.oninput=()=>{if (data) draw();};
  panel.onclose=()=>panel.remove();
  panel.showModal();
  update();
  return panel;

  async function update() {
    data=null;
    active=null;
    refresh.disabled=keep.disabled=true;
    status.textContent='Checking availability…';
    table.replaceChildren();
    summary.replaceChildren();
    try {
      const result=await load();
      if (!panel.open) return;
      data=result;
      draw();
    } catch(error) {
      data=null;
      status.textContent=error.message || 'Unable to check availability. Refresh to try again.';
    } finally {
      refresh.disabled=false;
    }
  }

  function draw() {
    const {lessons,colleagues}=data;
    sub.textContent=(data.name || name)+' · '+day;
    const query=input.value.trim().toLowerCase();
    const visible=colleagues.filter(c=>c.name.toLowerCase().includes(query));
    status.textContent=data.message || (active ?
      'P'+active.period+': choose a blank slot for cover or an existing class to combine. Availability is checked again when you submit.' :
      'Choose your lesson in the first row, then a colleague in the same period column.');
    const left=scroll.scrollLeft, top=scroll.scrollTop;
    table.replaceChildren();
    const header=table.createTHead().insertRow();
    header.append(el('th','Teacher'));
    for (const p of periods) {
      const th=el('th','P'+p,p===active?.period ? 'current-period' : '');
      if (starts?.[p]) th.append(el('br'),starts[p],el('br'),periodEnd(p,starts));
      header.append(th);
    }
    const body=table.createTBody();
    const first=body.insertRow();
    const label=el('th',data.name || name);
    label.append(el('br'),el('small','Absent teacher'));
    first.append(label);
    for (const p of periods) {
      const cell=first.insertCell();
      if (p===active?.period) cell.className='current-period';
      for (const lesson of lessons.filter(l=>l.period===p)) {
        const b=button(describe(lesson),()=>{
          active=lesson;
          draw();
          table.querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
        });
        b.setAttribute('aria-label','P'+p+' · '+describe(lesson));
        b.setAttribute('aria-pressed',String(active===lesson));
        cell.append(b);
      }
    }
    for (const c of visible) {
      const tr=body.insertRow();
      tr.append(el('th',c.name));
      for (const p of periods) {
        const cell=tr.insertCell();
        const text=c.lessons.filter(l=>l.period===p).map(describe).join(' / ');
        if (active?.period===p) {
          cell.className='current-period';
          const combine=c.combine?.includes(p);
          if (combine || c.available.includes(p)) {
            const chosen=choices.get(p)?.staffId===c.id;
            const b=button(text,()=>{
              if (chosen) choices.delete(p);
              else choices.set(p,{period:p,lessonId:active.id,staffId:c.id,...(combine ? {combine:true} : {})});
              draw();
              table.tBodies[0].rows[visible.indexOf(c)+1].cells[p+1].querySelector('button').focus({preventScroll:true});
            });
            b.title=(combine ? 'Combine with ' : 'Cover by ')+c.name+' · P'+p;
            b.setAttribute('aria-label',b.title);
            b.className=chosen ? 'arrange-chosen' : '';
            if (chosen) b.prepend('✓ ');
            cell.append(b);
            continue;
          }
          cell.classList.add('arrange-busy');
        }
        cell.textContent=text;
      }
    }
    scroll.scrollTop=top;
    scroll.scrollLeft=left;
    summary.replaceChildren();
    if (!visible.length && lessons.length) summary.append(el('span',query ? 'No matching colleagues.' : 'No eligible colleagues.'));
    keep.disabled=false;
    for (const choice of choices.values()) {
      const colleague=colleagues.find(c=>c.id===choice.staffId);
      const valid=validChoice(data,choice);
      if (!valid) keep.disabled=true;
      const label='P'+choice.period+' · '+(valid ? (choice.combine ? 'Combine · ' : '')+colleague.name : 'Unavailable. Remove this choice.');
      const remove=button(label+' ×',()=>{choices.delete(choice.period);draw();});
      remove.setAttribute('aria-label','Remove '+label);
      summary.append(remove);
    }
  }
}
