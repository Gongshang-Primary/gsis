import {planPeriods,freePeriods} from './stapler-board.js';
import {plannerClassNames as classNames,matchesClass,membership,validMembership} from './roster-membership.js';
import { el, button } from './ui.js';
import { periods } from './suite-roster-policy.js';

// Select whole periods across one or more blocks. A partial edit preserves
// the untouched periods and the original association with any relief duty.
export function planBulkEdit(lessons,{teacher,group,slots,action,values={},create=false}) {
  if (!teacher && !group && !slots) throw Error('Select a teacher, class or period.');
  if (action==='update' && !Object.keys(values).length) throw Error('Enter at least one replacement value.');
  if (create && (!teacher || !slots || !(values.className || group) || !values.subject))
    throw Error('Choose a teacher, class, specific periods and new subject to fill empty cells.');
  if (values.group && values.className?.includes(' · ')) throw Error('Enter the group once in New group.');
  if (values.group?.includes(' · ')) throw Error('Use a single group name.');
  let changed=0, matched=0;
  function patch(row,empty=false) {
    if (action==='park') return {pit:true};
    if (action!=='update') return {suspended:action==='suspend'};
    const {group:nextGroup,...fields}=values;
    // A class selected while filling a teacher row belongs to new cards.
    // Existing lessons retain their own classes and their own teaching group.
    if (create && !empty) delete fields.className;
    if (row.groupOnly && !fields.className) {
      if (nextGroup!==undefined) fields.className=nextGroup;
      if (nextGroup) fields.groupOnly=true;
    } else if (fields.className && nextGroup===undefined && !membership(fields)[1]) {
      const prior=membership(row)[1];
      if (prior) fields.className+=' · '+prior;
    } else if (nextGroup!==undefined) {
      const label=membership({className:fields.className||row.className})[0];
      if (!label) throw Error('Choose a class before changing its group.');
      fields.className=nextGroup ? label+' · '+nextGroup : label;
    }
    if (fields.className!==undefined && !validMembership(fields))
      throw Error('Enter distinct classes separated by commas and at most one teaching group.');
    return fields;
  }
  const rows=lessons.flatMap(row=>{
    if (row.pit || row.mat || row.recess || (teacher && !row.teachers.includes(teacher)) ||
        (group && !matchesClass(row,group))) return [row];
    const block=periods(row.periods);
    const selected=slots ? block.filter(n=>slots.includes(n)) : block;
    if (!selected.length) return [row];
    const fields=patch(row);
    matched+=selected.length;
    if (Object.entries(fields).every(([name,value])=>row[name]===value ||
        (name==='suspended' && !value && !row.suspended))) return [row];
    changed+=selected.length;
    const updated={...row,...fields};
    if (fields.className!==undefined && !fields.groupOnly) delete updated.groupOnly;
    if (selected.length===block.length) return [updated];
    return [{...row,periods:block.filter(n=>!selected.includes(n)).join(',')},
      {...updated,id:crypto.randomUUID(),periods:selected.join(',')}];
  });
  let created=0;
  if (create) {
    const template={teachers:[teacher],venue:'',className:group,suspended:false,...patch({className:group},true)};
    const free=freePeriods(rows,template,slots);
    for (const n of free) rows.push({...template,id:crypto.randomUUID(),periods:String(n)});
    created=free.length;
  }
  return {rows,changed,created,unchanged:matched-changed};
}

export function bulkCards(dialog,lessons,names,edit,extraClasses=[]) {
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
  const groups=[...new Set([...extraClasses,...lessons.filter(l=>!l.pit && !l.groupOnly).flatMap(l=>[...classNames(l),l.className]).filter(Boolean)])].sort();
  const group=select('Class / TG',[['','All classes'],...groups.map(g=>[g,g])]);
  const period=select('Period',[['','All periods'],['several','Choose several'],...Array.from({length:17},(_,p)=>[String(p),'P'+p])]);
  const multiple=d.field('Selected periods','');
  multiple.placeholder='2,4,6-8';
  const action=select('Action',[['suspend','Suspend'],['resume','Resume'],['park','Move to Card Pit'],['update','Change fields']]);
  const fields=['Subject','Venue','Class / TG','group'].map(label=>d.field('New '+label,''));
  const clear=d.field('Clear group','','checkbox');
  const create=d.field('Fill empty periods','','checkbox');
  const review=el('p');
  review.setAttribute('role','status');
  d.add(el('p','Includes all co teachers. Blank fields keep their values. With Fill, New Class / TG applies only to empty periods. Other values also update matching cards. Undo reverses the whole edit.'),review);
  function proposal() {
    const slots=period.value==='several' ? planPeriods(multiple.value) : period.value==='' ? null : [Number(period.value)];
    const values=Object.fromEntries(fields.map((field,i)=>[['subject','venue','className','group'][i],field.value.trim()]).filter(([,v])=>v));
    if (clear.checked) values.group='';
    return planBulkEdit(lessons,{teacher:teacher.value,group:group.value,slots,action:action.value,
      values:action.value==='update'?values:{},create:action.value==='update' && create.checked});
  }
  function describe() {
    multiple.closest('label').hidden=period.value!=='several';
    for (const input of [...fields,clear,create]) input.closest('label').hidden=action.value!=='update';
    fields[3].disabled=clear.checked;
    try {
      const result=proposal();
      review.textContent='Lesson periods · '+result.changed+' changed · '+result.created+' created · '+result.unchanged+' unchanged';
    } catch(error) {review.textContent=error.message;}
  }
  d.actions.closest('form').addEventListener('input',describe);
  describe();
  d.submit('Update draft',()=>{
    const result=proposal();
    if (!(result.changed+result.created)) throw Error('No changes. Check your selection and the current cards.');
    if (!edit(result.rows)) throw Error('Refresh before editing.');
  });
  d.show();
}

export function cardPit(host,lessons,names,editCard,edit,bind,view) {
  const cards=lessons.filter(l=>l.pit);
  const panel=el('details',null,'stapler-pit');
  panel.open=!view.pitClosed;
  panel.ontoggle=()=>{if (panel.isConnected) view.pitClosed=!panel.open;};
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
      const label=[card.subject,card.groupOnly?'TG '+card.className:card.className,card.venue,card.teachers.map(id=>names.get(id)).join(', '),
        card.periods && 'P'+card.periods].filter(Boolean).join(' · ');
      if (label.toLowerCase().includes(search.value.toLowerCase().trim())) {
        const control=edit ? button(label,()=>editCard(card)) : el('span',label);
        bind(control,card);
        list.append(control);
      }
    }
    if (!list.childElementCount) list.append(el('p','No unplaced cards match this search.','hint'));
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
    if (teacher && row.teachers.length>1 && !row.coverFor) {
      const pieces=remaining.length ? [{...row,periods:remaining.join(',')}] : [];
      pieces.push({...row,id:remaining.length ? crypto.randomUUID() : row.id,
        periods:parked.periods,teachers:row.teachers.filter(person=>person!==id)});
      pieces.push({...parked,id:crypto.randomUUID(),teachers:[id]});
      return pieces;
    }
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

export function suspendDialog(dialog,rows,names,edit,extraClasses=[]) {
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
    const groups=[...new Set([...extraClasses,...rows.flatMap(row=>[...classNames(row),...(!row.groupOnly && membership(row)[1] ? [row.className] : [])])])].sort();
    who.replaceChildren();
    for (const [key,label] of target.value==='teacher' ? names : groups.map(g=>[g,g])) who.add(new Option(label,key));
  };
  const choices=Array.from({length:17},(_,i)=>[String(i),'P'+i]);
  const from=selector('From period',choices), to=selector('Through period',choices);
  to.value='16';
  const reason=d.field('Reason');
  reason.required=true;
  reason.maxLength=120;
  d.add(el('p','A teacher suspension moves only that teacher to the Card Pit. A class suspension moves the whole shared lesson. The grey mat keeps the reason. You can place cards over it.'));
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
