import {checkLessonSlots,reliefLinks} from './stapler-review.js';
import {planStaff} from './stapler-staff.js';
import {timingEditor} from './stapler-timing-editor.js';
import {planPeriods,freePeriods} from './stapler-board.js';
import {limitLessonField} from './stapler-lesson.js';
import {classLabel,legacyClassKey,plannerClassNames,plannerClassMap,plannerScope,resolvedClassNames,matchesClass,membership,validMembership,lessonTextLimit,combinedLabelLimit} from './roster-membership.js';
import { el, button } from './ui.js';
import { periods } from './suite-roster-policy.js';

// Select whole periods across one or more blocks. A partial edit preserves
// the untouched periods and the original association with any relief duty.
export function planBulkEdit(lessons,{teacher,group,slots,action,values={},create=false,count=17,includePit=false,classGridOnly=false}) {
  if (!teacher && !group && !slots) throw Error('Select a teacher, class or period.');
  if (action==='update' && !Object.keys(values).length) throw Error('Enter at least one replacement value.');
  if (action==='update') for (const [name,value] of Object.entries(values)) {
    const limit=name==='className' ? combinedLabelLimit : lessonTextLimit;
    if (typeof value!=='string' || value.length>limit || /[\x00-\x1f]/.test(value))
      throw Error('Use up to '+limit+' characters without control characters for '+(name==='className'?'Class / TG':name)+'.');
  }
  if (create && (!teacher || !slots || !(values.className || group) || !values.subject))
    throw Error('Choose a teacher, class, specific periods and new subject to fill empty cells.');
  if (values.group && values.className?.includes(' · ')) throw Error('Enter the group once in New group.');
  if (values.group?.includes(' · ')) throw Error('Use a single group name.');
  let changed=0, matched=0, withoutClass=0;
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
      if (!label && nextGroup) {
        fields.groupOnly=true;
        fields.className=nextGroup;
      } else fields.className=nextGroup ? label+' · '+nextGroup : label;
    }
    const members=plannerClassNames(fields).map(legacyClassKey);
    if (fields.className!==undefined && (!validMembership(fields) || new Set(members).size!==members.length))
      throw Error('Enter distinct classes separated by commas and at most one teaching group.');
    return fields;
  }
  const rows=lessons.flatMap(row=>{
    if ((row.pit && !includePit) || row.mat || row.recess || (teacher && !row.teachers.includes(teacher)) ||
        (group && !matchesClass(row,group))) return [row];
    // A parked card has no active period. Count it once on an explicit row edit.
    const block=row.pit ? [null] : periods(row.periods);
    const selected=slots && !row.pit ? block.filter(n=>slots.includes(n)) : block;
    if (!selected.length) return [row];
    // Class headers cover only cards represented by a class row. Keep other
    // cards in the result so their teachers still block conflicting fills.
    if (classGridOnly && !plannerClassNames(row).length) {
      withoutClass+=selected.length;
      return [row];
    }
    const fields=patch(row);
    matched+=selected.length;
    const clearsStandalone=fields.className!==undefined && !fields.groupOnly && row.groupOnly;
    if (!clearsStandalone && Object.entries(fields).every(([name,value])=>row[name]===value ||
        (name==='suspended' && !value && !row.suspended))) return [row];
    changed+=selected.length;
    const updated={...row,...fields};
    if (clearsStandalone) delete updated.groupOnly;
    if (selected.length===block.length) return [updated];
    return [{...row,periods:block.filter(n=>!selected.includes(n)).join(',')},
      {...updated,id:crypto.randomUUID(),periods:selected.join(',')}];
  });
  let created=0;
  if (create) {
    const template={teachers:[teacher],venue:'',className:group,suspended:false,...patch({className:group},true)};
    const free=freePeriods(rows,template,slots,count);
    for (const n of free) rows.push({...template,id:crypto.randomUUID(),periods:String(n)});
    created=free.length;
  }
  if (rows.length>5000) throw Error('Use at most 5000 lesson cards.');
  if (created || (changed && (action==='resume' || values.className))) checkLessonSlots(rows);
  return {rows,changed,created,unchanged:matched-changed,withoutClass};
}

// Match grid labels, including those chosen from lessons in the Pit. A
// linked group remains narrower than either of its whole class targets.
export function classTargets(rows,known=[],bulk=false) {
  const labels=plannerClassMap(rows,known);
  const targets=new Set(plannerClassMap([],known).values());
  for (const row of rows) {
    if (row.groupOnly || bulk && row.pit) continue;
    const members=resolvedClassNames(row,labels), group=membership(row)[1];
    for (const name of members) targets.add(name);
    if (members.length && (group || bulk && members.length>1))
      targets.add(classLabel(row,labels));
  }
  return [...targets].sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
}

export function bulkCards(dialog,lessons,names,edit,extraClasses=[],count=17) {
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
  const groups=classTargets(lessons,extraClasses,true);
  const group=select('Class / TG',[['','All lessons'],...groups.map(g=>[g,g])]);
  const period=select('Period',[['','All periods'],['several','Choose several'],...Array.from({length:count},(_,p)=>[String(p),'P'+p])]);
  const multiple=d.field('Selected periods','');
  multiple.placeholder='2,4,6-8';
  const action=select('Action',[['suspend','Suspend'],['resume','Resume'],['park','Move to Card Pit'],['update','Change fields']]);
  const fields=['Subject','Venue','Class / TG','group'].map(label=>{
    const input=d.field('New '+label,'');
    limitLessonField(input,'New '+label,label==='Class / TG'?combinedLabelLimit:lessonTextLimit,d.error);
    return input;
  });
  const clear=d.field('Clear group','','checkbox');
  const create=d.field('Fill empty periods','','checkbox');
  const review=el('p');
  review.setAttribute('role','status');
  d.add(el('p','Choose All lessons to include standalone groups and lessons without a class. Shared lessons include the whole team. Blank fields keep their values. With Fill, New Class / TG applies only to empty periods. Other values also update matching cards. Undo reverses the whole edit.'),review);
  function proposal() {
    const slots=period.value==='several' ? planPeriods(multiple.value,count) : period.value==='' ? null : [Number(period.value)];
    const values=Object.fromEntries(fields.map((field,i)=>[['subject','venue','className','group'][i],field.value.trim()]).filter(([,v])=>v));
    if (clear.checked) values.group='';
    return planBulkEdit(lessons,{teacher:teacher.value,group:group.value,slots,count,action:action.value,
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

export function cardPit(host,lessons,names,editCard,edit,bind,view,known=[]) {
  const labels=plannerClassMap(lessons,known);
  const cards=lessons.filter(l=>l.pit);
  const links=reliefLinks(lessons,names);
  const panel=el('details',null,'stapler-pit');
  const normalOpen=()=>view.pitClosed===undefined ? cards.length>0 || !matchMedia('(max-width: 850px)').matches : !view.pitClosed;
  const title='Card Pit ('+cards.length+')';
  const summary=el('summary',title), heading=el('strong','Unplaced cards · '+cards.length);
  let focused=false;
  panel.open=normalOpen();
  panel.ontoggle=()=>{if (panel.isConnected && !focused) view.pitClosed=!panel.open;};
  heading.hidden=true;
  panel.append(summary,heading);
  panel.append(el('p','Unplaced cards stay with the saved plan. They do not count as lessons or require cover.','hint'));
  const search=el('input'), list=el('div',null,'toolbar');
  search.type='search';
  search.value=view.pitQuery || '';
  search.placeholder='Find an unplaced card';
  search.setAttribute('aria-label',search.placeholder);
  function draw() {
    view.pitQuery=search.value;
    const query=search.value.toLowerCase().trim(), key=legacyClassKey(query);
    list.replaceChildren();
    for (const card of cards) {
      const label=[card.subject,card.groupOnly?'TG '+card.className:classLabel(card,labels),card.venue,card.teachers.map(id=>names.get(id)).join(', '),
        card.periods && 'P'+card.periods,...(links.get(card.id) || [])].filter(Boolean).join(' · ');
      if (label.toLowerCase().includes(query) || card.className?.toLowerCase().includes(query) ||
          plannerClassNames(card).some(name=>legacyClassKey(name).includes(key))) {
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
  if (view.pitTop && panel.open) host.scrollTop=view.pitTop;
  host.onscroll=()=>{ if (host.isConnected && panel.open && !focused) view.pitTop=host.scrollTop; };
  return {count:cards.length,setFocus(value){
    if (value && !focused) {
      view.pitClosed=!panel.open;
      if (panel.open) view.pitTop=host.scrollTop;
    }
    focused=value;
    summary.hidden=value;
    heading.hidden=!value;
    panel.open=value || normalOpen();
    if (value) {
      host.scrollTop=0;
      search.focus();
    } else if (panel.open) host.scrollTop=view.pitTop || 0;
  }};
}

export function suspendCards(rows,target,id,from,to,reason) {
  if (!id || from>to || !reason.trim()) throw Error('Choose a target, period range and reason.');
  if (reason.trim().length>240) throw Error('Use up to 240 characters for the reason.');
  const teacher=target==='teacher';
  const next=rows.flatMap(row=>{
    if (row.pit || row.suspended || !(teacher ? row.teachers.includes(id) : matchesClass(row,id))) return [row];
    const slots=periods(row.periods);
    const moved=slots.filter(n=>n>=from && n<=to);
    if (!moved.length) return [row];
    // Recess is one continuous break. Keep its last and default periods
    // together when any part falls under this class suspension.
    if (row.recess) return [{...row,pit:true}];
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
  const existing=next.findIndex(row=>row.mat===target && (teacher ? row.teachers[0]===id : plannerScope(row)===plannerScope({className:id})) &&
    periods(row.periods).join()===periods(from+'-'+to).join());
  if (existing>=0) {
    next[existing]={...next[existing],subject:reason.trim()};
    return next;
  }
  next.push({mat:target,id:crypto.randomUUID(),periods:from===to ? String(from) : from+'-'+to,
    teachers:teacher?[id]:[],className:teacher?'':id,subject:reason.trim(),venue:'',suspended:true});
  return next;
}

export function suspendDialog(dialog,rows,names,edit,extraClasses=[],count=17) {
  const d=dialog('Suspend teacher or class');
  function selector(text,values) {
    const label=el('label',text), s=el('select');
    for (const [id,name] of values) s.add(new Option(name,id));
    label.append(s);
    d.add(label);
    return s;
  }
  const target=selector('Target',[['teacher','Teacher'],['class','Class or linked group']]);
  const who=selector('Name',names);
  target.onchange=()=>{
    const groups=classTargets(rows,extraClasses);
    who.replaceChildren();
    for (const [key,label] of target.value==='teacher' ? names : groups.map(g=>[g,g])) who.add(new Option(label,key));
  };
  const choices=Array.from({length:count},(_,i)=>[String(i),'P'+i]);
  const from=selector('From period',choices), to=selector('Through period',choices);
  to.value=String(count-1);
  const reason=d.field('Reason');
  reason.required=true;
  reason.maxLength=240;
  d.add(el('p','A teacher suspension moves only that teacher to the Card Pit. A class suspension moves the whole shared lesson and any overlapping recess to the Card Pit. Selecting a linked group moves only its matching lessons. The grey mat keeps the reason. You can place cards over it.'));
  if (rows.some(row=>row.groupOnly))
    d.add(el('p','Standalone teaching groups have no class row. To suspend one lesson, open it in Teachers and select Suspend lesson.','hint'));
  d.submit('Suspend in draft',()=>{
    if (!edit(suspendCards(rows,target.value,who.value,Number(from.value),Number(to.value),reason.value)))
      throw Error('Refresh before editing.');
  });
  d.show();
}

export function setupControls(actions,dialog,state,starts,configure) {
  actions.append(button('Plan staff',()=>planStaff(dialog,state,configure)),button('Period setup',()=>{
    const d=dialog('Plan period setup');
    const read=timingEditor(d,{...state,starts},!!state.starts);
    d.submit('Save period revision',()=>configure(read()));
    d.show();
  }));
}
