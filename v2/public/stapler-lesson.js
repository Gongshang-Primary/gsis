import {button,el} from './ui.js';
import {legacyClassKey,membership,plannerClassNames,plannerClasses,plannerScope,validMembership,fitsMembership,lessonTextLimit,combinedLabelLimit,classListLimit} from './roster-membership.js';

const unique = values => [...new Set(values.filter(Boolean))]
  .sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
const normal = value => value.trim().normalize('NFKC').toLowerCase();

export function lessonChoices(rows,known=[],options={}) {
  const cards=rows.filter(row=>!row.recess && !row.mat);
  const classes=plannerClasses(rows,known);
  const labels=new Map(classes.map(className=>[plannerScope({className}),className]));
  for (const row of cards) if (!row.groupOnly && row.className) {
    const key=plannerScope(row);
    if (!labels.has(key)) labels.set(key,row.className);
  }
  const venues=(options.venues || []).map(row=>typeof row==='string' ? row : row?.name || row?.code);
  return {
    classes,
    labels:unique([...labels.values()]),
    subject:unique([...(options.subjects || []),...cards.map(row=>row.subject)]),
    venue:unique([...venues,...cards.map(row=>row.venue)]),
    group:unique(cards.map(row=>membership(row)[1])),
  };
}

// Only an explicit custom entry can become a managed plan row. Never claim
// a form, a prior card label or a previously unchecked name.
export function addedClasses(row,known,added) {
  const existing=new Set(known.map(legacyClassKey));
  const requested=new Set(added.map(legacyClassKey));
  return plannerClassNames(row).filter(name=>{
    const key=legacyClassKey(name);
    if (!requested.has(key) || existing.has(key)) return false;
    existing.add(key);
    return true;
  });
}

function checked(row) {
  if (!fitsMembership(row)) throw Error('Use up to '+classListLimit+' characters for classes and '+lessonTextLimit+' for the group.');
  if (!validMembership(row) || /[\x00-\x1f]/.test(row.className))
    throw Error('Enter distinct classes separated by commas and at most one teaching group.');
  return row;
}

export function lessonLabel(classes,group) {
  classes=classes.trim();
  group=group.trim();
  if (group.includes(' · ')) throw Error('Enter only one teaching group.');
  const className=[classes,group].filter(Boolean).join(' · ');
  return checked(!classes && group ? {className,groupOnly:true} : {className});
}

export function toggleClass(row,value,selected,known=[]) {
  const label=value.trim();
  if (!label || /[\x00-\x1f,;/]/.test(label) || label.includes(' · '))
    throw Error('Enter one class without commas, slashes, semicolons or a teaching group.');
  const key=legacyClassKey(label), same=name=>legacyClassKey(name)===key;
  const members=plannerClassNames(checked(row));
  if (selected===members.some(same)) return row;
  const names=selected ? [...members,known.find(same) || label] : members.filter(name=>!same(name));
  return lessonLabel(names.join(', '),membership(row)[1]);
}

// Browsers truncate pasted text at maxlength. Reject a long paste as a
// unit so the planner can shorten the original without losing the end.
export function limitLessonField(field,label,limit,error) {
  field.maxLength=limit;
  const warn=label+' accepts up to '+limit+' characters. No text was added.';
  function check(event,inserted) {
    if (!inserted) return;
    const retained=field.value.length-(field.selectionEnd-field.selectionStart);
    if (retained+inserted.length<=limit) return;
    event.preventDefault();
    error.textContent=warn;
  }
  field.addEventListener('paste',event=>check(event,event.clipboardData?.getData('text/plain')));
  field.addEventListener('beforeinput',event=>check(event,event.data));
  field.addEventListener('input',()=>{if (error.textContent===warn) error.textContent='';});
}

function suggest(d,label,value,options,limit=lessonTextLimit) {
  const field=d.field(label,value);
  limitLessonField(field,label,limit,d.error);
  field.placeholder='Search or enter your own';
  const list=el('datalist');
  list.id='lesson-'+crypto.randomUUID();
  for (const name of options) list.append(new Option(name,name));
  field.setAttribute('list',list.id);
  d.add(list);
  return field;
}

// Class / TG remains editable for pasted labels and older plans. Both the
// checkboxes and the separate Group field update that same stored label.
export function lessonFields(d,lessons,original,known,options) {
  const choices=lessonChoices(lessons,known,options);
  const added=[];
  const form=d.actions.closest('form');
  form.style.gridTemplateColumns='minmax(0,1fr)';
  form.style.gap='8px';
  const subject=suggest(d,'Subject',original?.subject,choices.subject);
  const venue=suggest(d,'Venue',original?.venue,choices.venue);
  const text=suggest(d,'Class / TG',original?.className,choices.labels,combinedLabelLimit);
  text.placeholder='4A, 4B · Blue';
  const group=suggest(d,'Group',membership(original || {})[1],choices.group);
  const fields=el('div');
  fields.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(min(8rem,100%),1fr));gap:8px;min-width:0';
  for (const input of [subject,venue,text,group]) fields.append(input.closest('label'));
  d.add(fields);
  const only=d.field('Teaching group only, no class','','checkbox');
  only.checked=!!original?.groupOnly;
  only.style.width='auto';
  only.closest('label').className='check';

  const panel=el('details'), summary=el('summary');
  panel.style.cssText='margin:0;padding:8px;min-width:0;overflow-wrap:anywhere';
  const find=d.field('Find a class','','search'), custom=d.field('Custom class');
  custom.maxLength=120;
  const list=el('div'), checkboxes=new Map();
  list.style.cssText='display:flex;flex-wrap:wrap;max-height:12rem;overflow:auto';
  const message=el('div',null,'error');
  message.setAttribute('aria-live','polite');
  panel.append(summary,find.closest('label'),list,custom.closest('label'),
    button('Add custom class',add),message,
    el('small',options.canConfigure ?
      'Select any number of classes. Selected custom names will also appear in Plan classes.' :
      'Select any number of classes. Custom names apply to this lesson only.'));
  d.add(panel);

  const current=()=>({className:text.value.trim(),...(only.checked ? {groupOnly:true} : {})});
  let heldClasses='';
  function set(row) {
    heldClasses='';
    text.value=row.className;
    only.checked=!!row.groupOnly;
    sync();
  }
  function option(name,keep=false) {
    const key=legacyClassKey(name);
    const existing=checkboxes.get(key);
    if (existing) {
      if (keep) existing.keep=true;
      return;
    }
    const label=el('label',null,'check'), box=el('input');
    box.type='checkbox';
    box.style.width='auto';
    label.append(box,el('span',name));
    list.append(label);
    checkboxes.set(key,{name,box,label,keep});
    box.onchange=()=>{
      if (!group.reportValidity()) {box.checked=!box.checked; return;}
      try { set(toggleClass(current(),name,box.checked)); }
      catch (error) { box.checked=!box.checked; message.textContent=error.message; }
    };
  }
  function filter() {
    const query=normal(find.value);
    const key=legacyClassKey(query);
    for (const {name,label} of checkboxes.values())
      label.hidden=!normal(name).includes(query) && !legacyClassKey(name).includes(key);
  }
  function sync() {
    const row=current(), members=plannerClassNames(row);
    group.value=membership(row)[1];
    group.setCustomValidity('');
    const keys=new Set(members.map(legacyClassKey));
    for (const [key,{box,label,keep}] of checkboxes) {
      box.checked=keys.has(key);
      // A pasted name later marked as a standalone group is not a class.
      if (!keep && !box.checked) {
        label.remove();
        checkboxes.delete(key);
      }
    }
    summary.textContent='Classes · '+(members.map(name=>checkboxes.get(legacyClassKey(name))?.name || name).join(', ') || 'None selected');
    message.textContent='';
  }
  function add() {
    if (!custom.value.trim() || !group.reportValidity()) return;
    try {
      const row=toggleClass(current(),custom.value,true,[...choices.classes,...added]);
      added.push(custom.value.trim());
      for (const name of plannerClassNames(row)) option(name,legacyClassKey(name)===legacyClassKey(custom.value));
      find.value=custom.value='';
      filter();
      set(row);
    } catch (error) { message.textContent=error.message; }
  }
  for (const name of choices.classes) option(name,true);
  find.oninput=filter;
  find.onkeydown=event=>{if (event.key==='Enter') event.preventDefault();};
  custom.onkeydown=event=>{if (event.key==='Enter') {event.preventDefault(); add();}};
  text.oninput=sync;
  text.onchange=()=>{
    for (const name of plannerClassNames(current())) option(name);
    filter();
    sync();
  };
  only.onchange=()=>{
    // Toggling off a standalone TG interprets its label as a class, as in
    // earlier V2. When a class list was just hidden, restore that list.
    if (only.checked) {
      const [classes,groupName]=membership({className:text.value});
      heldClasses=groupName ? classes : '';
      if (groupName) text.value=groupName;
    } else if (heldClasses) {
      try { set(lessonLabel(heldClasses,text.value)); }
      catch (error) { only.checked=true; d.error.textContent=error.message; return; }
    }
    text.onchange();
  };
  group.oninput=()=>{
    // Keep the caret and any trailing space while typing a multiword group.
    try {
      const row=lessonLabel(membership(current())[0],group.value);
      text.value=row.className;
      only.checked=!!row.groupOnly;
      group.setCustomValidity('');
    } catch (error) { group.setCustomValidity(error.message); }
  };
  sync();

  return ()=>{
    let row=checked(current());
    if (custom.value.trim()) row=toggleClass(row,custom.value,true,[...choices.classes,...added]);
    const members=plannerClassNames(row).map(legacyClassKey);
    if (membership(original || {})[0]!==membership(row)[0] && new Set(members).size!==members.length)
      throw Error('Enter each class once. Check alternate spellings.');
    const values={...row,subject:subject.value.trim(),venue:venue.value.trim()};
    const newClasses=options.canConfigure ? addedClasses(row,choices.classes,[...added,custom.value]) : [];
    return {values,newClasses};
  };
}
