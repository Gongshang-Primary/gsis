import {el} from './ui.js';
import {lessonChoices,lessonLabel,toggleClass,addedClasses,limitLessonField} from './stapler-lesson.js';
import {legacyClassKey,plannerClassNames,matchesClass,plannerClasses,lessonTextLimit,classListLimit} from './roster-membership.js';
import {planBulkEdit} from './roster-stapler-cards.js';
import {planPeriods} from './stapler-board.js';
import {checkLessonSlots,guardCoverEdit} from './stapler-review.js';
import {recessClassKeys} from './roster-rules.js';
import {enhanceStaffSelect} from './staff-picker.js';

// A teacher chosen to fill empty cells never narrows the existing cards.
// A conflicting fill rejects the whole proposal before it reaches Undo.
export function planRange(rows,{axis,key,slots,count,teachers,classes,values,create,teacher,fillClass='',includePit=false}) {
  const byClass=axis==='class';
  if (!byClass && axis!=='teacher') throw Error('Choose a grid.');
  if (!slots?.length || slots.some(p=>!Number.isInteger(p) || p<0 || p>=count))
    throw Error('Check the selected periods.');
  const ids=byClass ? plannerClasses([],classes) : teachers;
  if (byClass && key) key=ids.find(name=>legacyClassKey(name)===legacyClassKey(key)) || key;
  if (key && !ids.includes(key)) throw Error('Refresh the plan and choose the row again.');
  if (create && byClass && !teachers.includes(teacher)) throw Error('Choose a teacher for new cards.');
  const result=planBulkEdit(rows,{slots,action:'update',values,includePit:!!key && includePit,
    ...(byClass ? {group:key,classGridOnly:true} : {teacher:key})});
  guardCoverEdit(rows,result.rows);
  if (!create) return result;
  const staff=new Map(), occupied=new Map(), recess=new Map();
  function mark(map,id,n) {
    if (!map.has(id)) map.set(id,new Set());
    map.get(id).add(n);
  }
  // Fill only cells that were empty when the dialog opened. Class
  // replacement can vacate one row and occupy a previously empty row.
  const beforeReplacement=byClass && values.className ? new Map() : null;
  if (beforeReplacement) for (const card of rows) {
    if (card.pit || card.mat || card.recess) continue;
    for (const n of planPeriods(card.periods,count))
      for (const name of plannerClassNames(card)) mark(beforeReplacement,legacyClassKey(name),n);
  }
  for (const card of result.rows) {
    if (card.pit || card.mat) continue;
    for (const n of planPeriods(card.periods,count)) {
      for (const id of card.teachers) mark(staff,id,n);
      if (card.recess) for (const name of recessClassKeys(card)) mark(recess,name,n);
      else for (const label of plannerClassNames(card)) mark(occupied,legacyClassKey(label),n);
    }
  }
  const original=beforeReplacement || occupied;
  const targets=key ? [key] : ids;
  if (!targets.length) throw Error('Add a row before filling empty periods.');
  for (const id of targets) {
    const person=byClass ? teacher : id;
    const label=lessonLabel(byClass ? id : values.className || fillClass,values.group || '');
    const members=plannerClassNames(label).map(legacyClassKey);
    const breakKeys=recessClassKeys(label);
    if (members.length!==new Set(members).size) throw Error('Choose each class once.');
    for (const n of slots) {
      if (byClass ? original.get(legacyClassKey(id))?.has(n) : staff.get(id)?.has(n)) continue;
      if (breakKeys.some(name=>recess.get(name)?.has(n))) continue;
      if (staff.get(person)?.has(n)) throw Error('Teacher already has a lesson at P'+n+'. No changes applied.');
      if (members.some(name=>occupied.get(name)?.has(n))) throw Error('Class already covered at P'+n+'. No changes applied.');
      if (result.rows.length>=5000) throw Error('Use at most 5000 lesson cards.');
      result.rows.push({...label,id:crypto.randomUUID(),teachers:[person],periods:String(n),
        subject:values.subject || '',venue:values.venue || '',suspended:false});
      result.created++;
      mark(staff,person,n);
      for (const name of members) mark(occupied,name,n);
    }
  }
  if (result.created) checkLessonSlots(result.rows);
  return result;
}

export function editRange(dialog,rows,names,known,edit,count,{axis,key,period,hiddenRows},canConfigure=false,catalogue) {
  const byClass=axis==='class', teachers=[...names.keys()];
  const choices=lessonChoices(rows,known,catalogue);
  const title=key ? (byClass ? key : names.get(key)) : 'P'+period;
  const d=dialog('Apply values to '+title);
  const scope=key ? 'this row' : 'the '+(byClass?'class':'teacher')+' grid';
  d.add(el('p','Update lessons across '+scope+'. Blank fields keep existing values. Shared cards update for the whole team.'));
  if (!key && hiddenRows) d.add(el('p','This includes rows outside the current search or page ('+hiddenRows+').','ops-warning'));
  if (!key && byClass) d.add(el('p','Standalone teaching groups and lessons without a class stay unchanged. Use Teachers to edit the whole period.','hint'));
  const selected=d.field('Periods',key ? '0-'+(count-1) : String(period));
  selected.placeholder='2,4,6-8';
  selected.maxLength=120;
  function suggest(label,options,limit=lessonTextLimit) {
    const input=d.field(label);
    limitLessonField(input,label,limit,d.error);
    const list=el('datalist');
    list.id=crypto.randomUUID();
    for (const option of options) list.append(new Option(option,option));
    input.setAttribute('list',list.id);
    d.add(list);
    return input;
  }
  const subject=suggest('Subject',choices.subject);
  const venue=suggest('Venue',choices.venue);
  const group=suggest('Group',choices.group);
  const replace=!key && suggest('Replace classes on all selected lessons',choices.classes,classListLimit);
  if (replace) {
    replace.placeholder='Leave blank to keep each class';
    const panel=el('details');
    panel.append(el('summary','Choose classes or add your own'));
    const list=el('div',null,'stapler-bulk-options');
    panel.append(el('p','Choose multiple classes or type your own, separated by commas. This replaces the full class list on each selected card.','hint'),list);
    const checks=[];
    for (const name of choices.classes) {
      const label=el('label',null,'check'), box=el('input');
      box.type='checkbox';
      label.append(box,name);
      list.append(label);
      checks.push({name,box});
      box.onchange=()=>{
        try {
          const row=toggleClass({className:replace.value.trim()},name,box.checked,choices.classes);
          replace.value=row.className;
          preview();
        } catch (error) {box.checked=!box.checked; d.error.textContent=error.message;}
      };
    }
    replace.oninput=()=>{
      const members=new Set(plannerClassNames({className:replace.value}).map(legacyClassKey));
      for (const {name,box} of checks) box.checked=members.has(legacyClassKey(name));
    };
    d.add(panel);
  }
  const parked=key && rows.some(row=>row.pit && (byClass ? matchesClass(row,key) : row.teachers.includes(key)));
  const pit=parked ? d.field('Include unplaced cards for the whole row','','checkbox') : null;
  if (pit) {
    pit.checked=true;
    pit.closest('label').classList.add('check');
  }
  const create=d.field('Also fill empty periods','','checkbox');
  create.closest('label').classList.add('check');
  const extra=el('div');
  let person,fill;
  if (byClass) {
    person=el('select');
    person.setAttribute('aria-label','Teacher for new cards');
    person.add(new Option('Choose a teacher',''));
    for (const [id,name] of names) person.add(new Option(name,id));
    const label=el('label','Teacher for new cards');
    label.append(person);
    extra.append(label);
    enhanceStaffSelect(person);
  } else {
    fill=suggest('Classes for new cards',choices.classes);
    fill.placeholder='Optional, e.g. 4A, 4B';
    extra.append(fill.closest('label'));
  }
  extra.append(el('p','Recess stays clear. A teacher or class clash stops the whole edit.','hint'));
  const review=el('p',null,'stapler-range-review');
  review.setAttribute('role','status');
  d.add(extra,review);
  function proposal() {
    const values=Object.fromEntries(Object.entries({subject,venue,group})
      .map(([key,field])=>[key,field.value.trim()]).filter(([,value])=>value));
    if (replace && replace.value.trim()) {
      values.className=replace.value.trim();
      if (values.className.includes(' · ')) throw Error('Enter the group in Group.');
      const members=plannerClassNames(values).map(legacyClassKey);
      if (!members.length || members.length!==new Set(members).size) throw Error('Choose each class once.');
    }
    if (create.checked && values.className && fill?.value.trim())
      throw Error('Use either replacement classes or classes for new cards.');
    const result=planRange(rows,{axis,key,includePit:pit?.checked,slots:planPeriods(selected.value,count),count,teachers,classes:choices.classes,
      values,create:create.checked,teacher:person?.value,fillClass:fill?.value.trim()});
    const extraNames={className:values.className || (result.created ? fill?.value.trim() : '') || ''};
    result.newClasses=canConfigure ? addedClasses(extraNames,choices.classes,plannerClassNames(extraNames)) : [];
    return result;
  }
  function preview() {
    extra.hidden=!create.checked;
    try {
      const result=proposal();
      review.textContent=result.changed+' changed · '+result.created+' created · '+result.unchanged+' unchanged'+
        (result.withoutClass ? ' · '+result.withoutClass+' skipped without a class' : '');
    } catch (error) {review.textContent=error.message;}
  }
  d.actions.closest('form').addEventListener('input',preview);
  if (person) person.addEventListener('change',preview);
  preview();
  d.submit(key?'Apply to row':'Apply to periods',()=>{
    const result=proposal();
    if (!result.changed && !result.created) throw Error('No changes. Review the periods and values.');
    if (!edit(result.rows,result.newClasses)) throw Error('Refresh the plan before editing.');
  });
  d.show();
}
