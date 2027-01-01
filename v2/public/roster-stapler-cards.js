import {membership,matchesClass} from './roster-membership.js';
import { el, button } from './ui.js';
import { periods } from './suite-roster-policy.js';

// Split multi period lessons only when the selection cuts through a block.
export function changeCards(lessons, match, period, values) {
  let count=0;
  const rows=lessons.flatMap(row=>{
    if (row.pit || row.mat || row.recess || !match(row)) return [row];
    const slots=periods(row.periods);
    if (period!==null && !slots.includes(period)) return [row];
    count++;
    if (period===null || slots.length===1) return [{...row,...values}];
    return [
      {...row,periods:slots.filter(n=>n!==period).join(',')},
      {...row,...values,id:crypto.randomUUID(),periods:String(period)},
    ];
  });
  if (!count) throw Error('No placed cards match this selection.');
  return rows;
}

export function bulkCards(dialog,lessons,names,edit) {
  const d=dialog('Edit multiple cards');
  function select(label,items) {
    const wrapper=el('label',label), input=el('select');
    input.setAttribute('aria-label',label);
    for (const [key,text] of items) input.add(new Option(text,key));
    wrapper.append(input);
    d.add(wrapper);
    return input;
  }
  const teacher=select('Teacher',[['','All teachers'],...names]);
  const groups=[...new Set(lessons.filter(l=>!l.pit).map(l=>l.className).filter(Boolean))].sort();
  const group=select('Class / TG',[['','All classes'],...groups.map(g=>[g,g])]);
  const period=select('Period',[['','All periods'],...Array.from({length:17},(_,p)=>[String(p),'P'+p])]);
  const action=select('Action',[['suspend','Suspend'],['resume','Resume'],['park','Move to Card Pit'],['update','Change fields']]);
  const fields=['Subject','Venue','Class / TG'].map(label=>d.field('New '+label,''));
  function describe() {
    for (const input of fields) input.closest('label').hidden=action.value!=='update';
  }
  action.onchange=describe;
  describe();
  d.add(el('p','Applies to matching lesson cards, including all co teachers. Blank fields keep their values. Undo reverses this edit.'));
  d.submit('Update draft',()=>{
    if (!teacher.value && !group.value && !period.value) throw Error('Select a teacher, class or period.');
    const values=action.value==='park' ? {pit:true} : action.value==='update' ?
      Object.fromEntries(fields.map((input,i)=>[['subject','venue','className'][i],input.value.trim()]).filter(([,v])=>v)) :
      {suspended:action.value==='suspend'};
    if (!Object.keys(values).length) throw Error('Enter at least one replacement value.');
    const rows=changeCards(lessons,l=>(!teacher.value || l.teachers.includes(teacher.value)) &&
      (!group.value || l.className===group.value),period.value===''?null:Number(period.value),values);
    if (!edit(rows)) throw Error('Refresh before editing.');
  });
  d.show();
}

export function cardPit(host,lessons,names,editCard,edit,bind,view) {
  const cards=lessons.filter(l=>l.pit);
  const panel=el('details',null,'stapler-pit');
  panel.open=true;
  panel.append(el('summary','Card Pit ('+cards.length+')'));
  panel.append(el('p','Unplaced cards stay with the saved plan. They do not count as lessons or require cover.','hint'));
  const search=el('input'), list=el('div',null,'toolbar');
  search.type='search';
  search.value=view.pitQuery || '';
  search.placeholder='Find an unplaced card';
  search.setAttribute('aria-label',search.placeholder);
  function draw() {
    view.pitQuery=search.value;
    list.replaceChildren();
    for (const card of cards) {
      const label=[card.subject,card.className,card.venue,card.teachers.map(id=>names.get(id)).join(', '),
        card.periods && 'P'+card.periods].filter(Boolean).join(' · ');
      if (label.toLowerCase().includes(search.value.toLowerCase().trim())) {
        const control=edit ? button(label,()=>editCard(card)) : el('span',label);
        bind(control,card);
        list.append(control);
      }
    }
  }
  if (cards.length) { panel.append(search,list); search.oninput=draw; draw(); }
  if (edit) panel.append(button('Move selection here',()=>host.click(),'stapler-drop'));
  host.append(panel);
}

export function suspendCards(rows,target,id,from,to,reason) {
  if (!id || from>to || !reason.trim()) throw Error('Choose a target, period range and reason.');
  const teacher=target==='teacher';
  const next=rows.flatMap(row=>{
    if (row.pit || row.recess || row.suspended || !(teacher ? row.teachers.includes(id) : matchesClass(row,id))) return [row];
    const slots=periods(row.periods);
    const moved=slots.filter(n=>n>=from && n<=to);
    if (!moved.length) return [row];
    const remaining=slots.filter(n=>n<from || n>to);
    const parked={...row,pit:true,periods:moved.join(',')};
    return remaining.length ? [{...row,periods:remaining.join(',')},{...parked,id:crypto.randomUUID()}] : [parked];
  });
  const existing=next.findIndex(row=>row.mat===target && (teacher ? row.teachers[0]===id : row.className===id) &&
    periods(row.periods).join()===periods(from+'-'+to).join());
  if (existing>=0) {
    next[existing]={...next[existing],subject:reason.trim()};
    return next;
  }
  next.push({mat:target,id:crypto.randomUUID(),periods:from===to ? String(from) : from+'-'+to,
    teachers:teacher?[id]:[],className:teacher?'':id,subject:reason.trim(),venue:'',suspended:true});
  return next;
}

export function suspendDialog(dialog,rows,names,edit) {
  const d=dialog('Suspend teacher or class');
  function selector(text,values) {
    const label=el('label',text), s=el('select');
    for (const [id,name] of values) s.add(new Option(name,id));
    label.append(s);
    d.add(label);
    return s;
  }
  const target=selector('Target',[['teacher','Teacher'],['class','Class / TG']]);
  const who=selector('Name',names);
  target.onchange=()=>{
    const groups=[...new Set(rows.flatMap(row=>[membership(row)[0],row.className]).filter(Boolean))].sort();
    who.replaceChildren();
    for (const [key,label] of target.value==='teacher' ? names : groups.map(g=>[g,g])) who.add(new Option(label,key));
  };
  const choices=Array.from({length:17},(_,i)=>[String(i),'P'+i]);
  const from=selector('From period',choices), to=selector('Through period',choices);
  to.value='16';
  const reason=d.field('Reason');
  reason.required=true;
  reason.maxLength=120;
  d.add(el('p','Matching cards move to the Card Pit, including shared lessons. The grey mat keeps the reason. You can place cards over it.'));
  d.submit('Suspend in draft',()=>{
    if (!edit(suspendCards(rows,target.value,who.value,Number(from.value),Number(to.value),reason.value)))
      throw Error('Refresh before editing.');
  });
  d.show();
}

export function setupControls(actions,dialog,state,starts,configure) {
  actions.append(button('Plan staff',()=>{
    const d=dialog('Plan staff');
    const name=d.field('Teacher name');
    name.required=true;
    name.maxLength=100;
    const select=el('select');
    select.setAttribute('aria-label','Teacher source');
    select.add(new Option('Link by exact published Deploy name','link'));
    select.add(new Option('Custom teacher for planning only','guest'));
    const guests=state.staff.filter(p=>p.guest);
    d.add(select,el('p','To link a custom teacher, enter the same name used in Deploy. A custom teacher can only teach in a draft.'));
    if (guests.length) d.add(el('p','Planning only · '+guests.map(p=>p.name).join(', ')));
    d.submit('Save staff revision',()=>configure({teacher:name.value,link:select.value==='link'}));
    d.show();
  }),button('Period setup',()=>{
    const d=dialog('Plan period setup');
    const useSchool=el('input'), label=el('label',null,'check');
    useSchool.type='checkbox';
    useSchool.checked=!state.starts;
    label.append(useSchool,'Use school periods');
    const fields=el('div');
    fields.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(8rem,1fr));gap:8px';
    const inputs=Array.from({length:17},(_,i)=>{
      const input=el('input'), title=el('label','P'+i+' start');
      input.type='time';
      input.value=starts?.[i] || '';
      input.required=true;
      title.append(input);
      fields.append(title);
      return input;
    });
    useSchool.onchange=()=>inputs.forEach(input=>{input.disabled=useSchool.checked;});
    useSchool.onchange();
    d.add(label,fields,el('p','Custom times apply to this draft only. P16 lasts 30 minutes. Apply to Roster requires school timings.'));
    d.submit('Save period revision',()=>configure({starts:useSchool.checked ? null : inputs.map(input=>input.value)}));
    d.show();
  }));
}
