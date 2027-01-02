import {el} from './ui.js';
import {similar,staffName} from './staff-similarity.js';
import {enhanceStaffSelect} from './staff-picker.js';

const key=name=>name.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');

// Choices contain display names and status. The server checks the source at save.
// Existing cards always follow the selected plan alias, never a typed name.
export function planStaff(dialog,state,configure,publishedName) {
  const d=dialog('Plan staff');
  const {edition,names=[]}=state.staffChoices || {};
  const contacts=state.contactChoices?.people || [];
  const guests=state.staff.filter(p=>p.guest);
  function select(label,prompt) {
    const field=el('label',label), input=el('select');
    input.setAttribute('aria-label',label);
    if (prompt) {
      const empty=new Option(prompt,'',true,true);
      empty.disabled=true;
      input.add(empty);
    }
    field.append(input);
    d.add(field);
    return input;
  }
  const action=select('Teacher source');
  if (guests.length && names.length) action.add(new Option('Link a planning teacher','convert'));
  if (names.length) action.add(new Option('Add published teacher','link'));
  if (contacts.length && guests.length) action.add(new Option('Link a planning teacher to Contacts','contactConvert'));
  if (contacts.length) action.add(new Option('Add from Contacts','contact'));
  action.add(new Option('Custom teacher for planning only','guest'));
  const guest=select('Planning teacher','Choose a planning teacher');
  for (const person of guests) guest.add(new Option(person.name,person.id));
  const target=select('Published Deploy teacher','Choose a published teacher');
  for (const name of names) target.add(new Option(name,name));
  if (publishedName && names.includes(publishedName)) {
    action.value='link';
    target.value=publishedName;
  }
  let contact;
  if (contacts.length) {
    contact=select('Contacts staff','Search active or inactive staff');
    for (const item of contacts) contact.add(new Option(item.name+' · '+item.status,item.name));
    enhanceStaffSelect(contact);
    if (publishedName && contacts.some(p=>p.name===publishedName)) {
      action.value='contact';
      contact.value=publishedName;
    }
  }
  enhanceStaffSelect(guest);
  enhanceStaffSelect(target);
  const name=d.field('Teacher name');
  name.maxLength=100;
  name.autocomplete='off';
  const detail=el('p',null,'hint');
  detail.setAttribute('aria-live','polite');
  detail.style.overflowWrap=d.error.style.overflowWrap='anywhere';
  d.add(detail);
  if (state.contactChoicesUnavailable)
    d.add(el('p','Contacts could not be verified. Refresh the plan before linking support staff.','hint'));
  if (!names.length && !contacts.length) d.add(el('p','No additional eligible published teachers. Check Deploy or refresh the plan.','hint'));
  function visible(input,show) {
    input.disabled=input.parentElement.hidden=!show;
    input.required=show;
  }
  function preview() {
    d.error.textContent='';
    const viaContacts=action.value.startsWith('contact');
    const convert=action.value==='convert'||action.value==='contactConvert', custom=action.value==='guest';
    visible(name,custom);
    visible(guest,convert);
    visible(target,!custom && !viaContacts);
    if (contact) visible(contact,viaContacts);
    if (viaContacts) {
      const selected=contacts.find(p=>p.name===contact.value);
      const count=state.lessons.filter(r=>r.teachers.includes(guest.value)).length;
      detail.textContent=(convert && guest.value ? 'Keep '+count+' cards on this date. Review their duties and notes. ' : '')+
        (selected?.status==='Inactive' ?
          'Inactive staff can be added for planning only. Move their duties to the Pit before applying.' :
          'Only active Contacts can take duties without a class or teaching group. A manager must review them before Apply.')+
        ' No relief eligibility or R is granted.';
      return;
    }
    if (custom) detail.textContent=names.some(label=>key(label)===key(name.value)) ?
      'A published teacher has this name. Choose Add published teacher to use that link. This entry stays separate.' :
      'Use a name only. Link this teacher or reassign their lessons before Apply.';
    else if (!convert) detail.textContent='Add a published teacher to this plan only.'+
      (guests.length ? ' To keep a guest’s cards, choose Link a planning teacher.' : '');
    else {
      const person=guests.find(p=>p.id===guest.value);
      const rows=state.lessons.filter(row=>row.teachers.includes(guest.value) || row.coverFor?.includes(guest.value));
      detail.textContent=person && target.value ?
        person.name+' → '+target.value+' · Keep all '+rows.length+' related cards, including '+
        rows.filter(r=>r.pit).length+' in the Card Pit. The previous version stays in History.' :
        'Choose both names. Check the teacher before saving the link.';
      const affected=state.worksheet?.entries.filter(e=>e.teachers.includes(guest.value)).length;
      if(affected) detail.textContent+=' Related instructions ('+affected+') will stay as notes under the original names. Review them before assigning instructions to the linked teacher.';
    }
  }
  action.onchange=()=>{
    name.value=guest.value=target.value='';
    if (contact) contact.value='';
    preview();
  };
  name.oninput=guest.onchange=target.onchange=preview;
  if (contact) contact.onchange=preview;
  preview();
  d.submit('Save staff revision',()=>{
    if (action.value==='guest') {
      if (!name.value.trim()) throw Error('Enter a teacher name.');
      return configure({teacher:name.value.trim(),link:false});
    }
    if (action.value.startsWith('contact')) {
      const convert=action.value==='contactConvert';
      const same=guests.find(p=>key(p.name)===key(contact.value));
      if (same && (!convert || same.id!==guest.value))
        throw Error('Choose Link a planning teacher to Contacts and select '+same.name+'.');
      return configure({teacher:contact.value,link:true,contact:state.contactChoices.source,
        edition:state.contactChoices.edition,...(convert?{guestAlias:guest.value}:{})});
    }
    const convert=action.value==='convert';
    const same=guests.find(p=>key(p.name)===key(target.value));
    if (same && (!convert || same.id!==guest.value))
      throw Error('Use Link a planning teacher and select '+same.name+'.');
    return configure({teacher:target.value,link:true,edition,...(convert ? {guestAlias:guest.value} : {})});
  });
  d.show();
}
export function createInactive(dialog,state,configure) {
  const {source:contact,edition}=state.contactChoices;
  const d=dialog('Create inactive teacher');
  d.add(el('p','This creates a permanent record in Contacts and adds the teacher to the draft for '+state.date+' only. An administrator completes the profile later.'));
  const guests=state.staff.filter(p=>p.guest);
  const target=el('select');
  if (guests.length) {
    const label=el('label','Planning teacher to link');
    target.add(new Option('Add a separate teacher',''));
    for (const guest of guests) target.add(new Option(guest.name,guest.id));
    label.append(target);
    d.add(label);
    enhanceStaffSelect(target);
  }
  const name=d.field('Basic name'), mobile=d.field('Mobile number','','tel');
  const modifier=d.field('Employment modifier','SRE');
  for (const [input,limit] of [[name,80],[mobile,40],[modifier,32]]) {
    input.required=true;
    input.maxLength=limit;
    input.autocomplete='off';
  }
  mobile.placeholder='91234567 or +65 9123 4567';
  const preview=el('p'), list=el('ul');
  preview.setAttribute('role','status');
  d.add(preview,list);
  const confirm=el('label','I checked Contacts. This is a different person.');
  const distinct=el('input');
  distinct.type='checkbox';
  confirm.prepend(distinct);
  confirm.hidden=true;
  d.add(el('p','Inactive staff can only be used for planning. No relief eligibility, R or notification is added.'),confirm);
  let pending;
  const controls=[name,mobile,modifier,distinct,target];
  const link=el('label');
  const checked=el('input'), explanation=el('span');
  checked.type='checkbox';
  link.append(checked,explanation);
  link.hidden=true;
  d.add(link);
  controls.push(checked);

  function reviewName() {
    const display=staffName(name.value,modifier.value);
    const guest=guests.find(g=>g.id===target.value);
    const labels=new Set([...state.staff.filter(p=>p!==guest).map(p=>p.name),...state.contactChoices.people.map(p=>p.name)]);
    link.hidden=!guest;
    checked.checked=false;
    if (guest) {
      const cards=state.lessons.filter(row=>row.teachers.includes(guest.id) || row.coverFor?.includes(guest.id));
      const notes=state.worksheet?.entries.filter(e=>e.teachers.includes(guest.id)).length;
      explanation.textContent='I verified that '+guest.name+' and '+(display || 'this new Contact')+
        ' are the same person. Keep all '+cards.length+' related cards, including '+cards.filter(c=>c.pit).length+
        ' in the Card Pit.'+(notes ? ' Set aside '+notes+' related instructions under the original name for review.' : '');
    }
    const matches=display ? [...labels].filter(value=>similar(name.value,value) || key(value)===key(display)) : [];
    preview.textContent=display ? 'TTb name · '+display+(matches.length ? '. Review similar entries.' : '') : '';
    list.replaceChildren(...matches.map(value=>el('li',value)));
    list.hidden=!matches.length;
  }
  reviewName();
  target.onchange=()=>{
    reviewName();
    confirm.hidden=true;
    distinct.checked=false;
    d.error.textContent='';
  };
  for(const field of [name,mobile,modifier]) field.oninput=()=>{
    checked.checked=false;
    if (field!==mobile) reviewName();
    distinct.checked=false;
    confirm.hidden=true;
    d.error.textContent='';
  };
  const send=d.submit('Create inactive teacher',async()=>{
    if (target.value && !checked.checked)
      throw Error('Verify the planning teacher and new Contact are the same person.');
    pending??={contact,edition,...(target.value ? {guestAlias:target.value} : {}),
      provisional:{name:name.value.trim(),mobile:mobile.value.trim(),modifier:modifier.value.trim(),
        requestId:crypto.randomUUID(),confirmDistinct:distinct.checked}};
    for(const control of controls) control.disabled=true;
    try {
      await configure(pending);
    } catch(error) {
      if (error.status>=400 && error.status<500) {
        pending=undefined;
        for(const control of controls) control.disabled=false;
        if (/similar name/i.test(error.message)) confirm.hidden=false;
        send.textContent='Create inactive teacher';
        throw error;
      }
      send.textContent='Retry same creation';
      throw Error('The result is uncertain. Retry this same request or refresh the plan and check Contacts before starting again.');
    }
  });
  d.show();
}
