// Keep the original combobox and its keyboard, search and validation behaviour.
// Never load the operations application or its Contacts actions into the editor.
function locate(source,token) {
  const at = source.indexOf(token);
  if (at < 0 || at !== source.lastIndexOf(token))
    throw Error('Check the Classic teacher adapter at ' + token);
  return at;
}

export function teacherPicker(source) {
  const escape = locate(source,' const esc=v=>String(v??');
  const start = locate(source,' let pickerSerial=0;');
  const end = locate(source,' function teacherMultiPicker(');
  const fold = locate(source,' function foldTeacherText(');
  const picker = locate(source,' function teacherPicker(');
  if (!(escape < start && start < fold && fold < picker && picker < end))
    throw Error('Check the Classic teacher picker helpers.');
  return `(()=>{
 'use strict';
${source.slice(escape,source.indexOf('\n',escape))}
${source.slice(start,end)}
 (window.RosterOpsUI ??= {}).teacherPicker=teacherPicker;
})();`;
}

// Local additions use the original command and can be undone. Only the
// separate staff review can save a link to the current published edition.
const dialogs = String.raw` function addTeacher(s){
  if(!editable(s)||s.data.canApply!==true)return;
  const taken=new Set(people(s).map(p=>planningName(p.name)));
  const choices=[];
  for(const label of s.data.staffChoices?.names||[]){
   if(typeof label!=='string')continue;
   const name=label.trim(),key=planningName(name);
   if(!validPlanningName(name)||taken.has(key))continue;
   taken.add(key);
   choices.push({id:String(choices.length+1),name});
  }
  for(const entry of s.data.contactChoices||[]){
   const name=entry.name?.trim(),key=planningName(name);
   if(!validPlanningName(name)||taken.has(key))continue;
   taken.add(key);
   choices.push({id:String(choices.length+1),name,contact:true});
  }
  const canLink=!s.dirty && choices.length && (s.data.staffChoices?.edition!=null || s.data.contactChoices?.length);
  const hasContacts=choices.some(p=>p.contact);
  const el=dialog(s,'Add teacher','<form><div data-add-teacher-picker></div>'+
   (hasContacts?'<p class="hint">Includes active and inactive Contacts. MK staff are excluded. Check status and duties in Plan staff. Save local edits before linking.</p>':'')+
   (canLink?(hasContacts?'<button type="submit" class="primary" data-review-staff>Review staff link</button>':'<p class="hint">Check the published teacher in Plan staff before saving a linked revision.</p><button type="submit" class="primary" data-review-staff>Review published link</button>'):'')+
   (hasContacts?'<p class="hint">Contacts open for review. A published name can also be added as a local guest.</p>':choices.length?'<p class="hint">Add selected teacher creates a local guest. Use Save to online, then Plan staff to link their lessons.</p>':'<p role="status">No more published names are available. You can enter a guest name.</p>')+
   '<button type="submit"'+(choices.length?'':' disabled')+'>Add selected teacher</button></form><hr>'+
   (s.data.contactChoices ? '<button type="button" data-create-inactive'+(s.dirty?' disabled':'')+'>Add new teacher…</button>'+
    '<p class="hint">'+(s.dirty?'Save local changes first. ':'')+'Creates a permanent inactive entry in Contacts for planning.</p>' : '')+
   '<button type="button" data-new-teacher>Add guest teacher…</button>');
  const form=el.querySelector('form'),host=el.querySelector('[data-add-teacher-picker]');
  window.RosterOpsUI.teacherPicker(host,choices,'',()=>{},hasContacts?'Teacher or staff member':'Published timetable name');
  // A mouse press outside the picker would blur the input, close the
  // results and move its target between press and release. Leave focus
  // in the picker until the action runs. Keyboard focus is unaffected.
  el.addEventListener('mousedown',event=>{
   if (event.target.closest('button') && !host.contains(event.target) && host.contains(document.activeElement))
    event.preventDefault();
  });
  const input=host.querySelector('[data-teacher-search]');
  input.required=true;
  input.disabled=host.querySelector('[data-teacher-toggle]').disabled=!choices.length;
  input.placeholder='Search teachers…';
  const add=guestCommand(s,el);
  form.onsubmit=e=>{
   e.preventDefault();
   if(!form.reportValidity())return;
   const p=choices.find(p=>p.id===host.querySelector('[data-teacher-select]').value);
   if(!p||input.value!==p.name){el.querySelector('[data-dialog-message]').textContent='Choose a name from the list.';return;}
   if(p.contact && !canLink){el.querySelector('[data-dialog-message]').textContent='Save your local changes before linking Contacts.';return;}
   if(canLink && (p.contact || e.submitter?.hasAttribute('data-review-staff'))){
    if(!el.isConnected || !editable(s) || s.data.canApply!==true || s.dirty)return;
    closeDialog();
    return leavePlanner(s,'staff',p.name);
   }
   add(p.name);
  };
  el.querySelector('[data-create-inactive]')?.addEventListener('click',()=>{
   if (!el.isConnected || !editable(s) || !s.data.canApply || s.dirty) return;
   closeDialog();
   leavePlanner(s,'newContact');
  });
  el.querySelector('[data-new-teacher]').onclick=()=>newTeacher(s);
  if(choices.length)input.focus();
 }

 function newTeacher(s){
  if(!editable(s)||s.data.canApply!==true)return;
  const el=dialog(s,'Add guest teacher','<form><label>Guest name<input name="basicName" required maxlength="100" autocomplete="off"></label><p class="hint">Use a display name only. Choose Save to online, then Plan staff to link a published teacher. If no match is available, reassign their lessons before Apply.</p><button class="primary">Add guest teacher</button></form>');
  const form=el.querySelector('form'),add=guestCommand(s,el);
  form.onsubmit=e=>{e.preventDefault();if(form.reportValidity())add(form.elements.basicName.value.trim());};
  form.elements.basicName.focus();
 }

 function planningName(value){return value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');}
 function validPlanningName(value){return value&&value.length<=100&&!/[\x00-\x1f\x7f]/.test(value);}
 function guestCommand(s,el){
  const {plan,date,loadTicket}=s;
  const error=el.querySelector('[data-dialog-message]');
  return name=>{
   if(!el.isConnected||!editable(s)||s.data.canApply!==true||plan!==s.plan||date!==s.date||loadTicket!==s.loadTicket){
    error.textContent='Reopen the plan and check editing access.';return;
   }
   if(!validPlanningName(name)){error.textContent='Enter a guest name up to 100 characters.';return;}
   if(people(s).length>=400){error.textContent='The plan already has 400 teachers.';return;}
   if(people(s).some(p=>planningName(p.name)===planningName(name))){
    error.textContent='That name is already in the plan.';return;
   }
   const teacher={staffId:'guest_'+crypto.randomUUID(),name,timetableName:name};
   if(command(s,{type:'addTeacher',teacher}))closeDialog();
   else error.textContent=s.ctx.container.querySelector('[data-stapler-message]').textContent;
  };
 }
`;

export function adaptTeachers(source) {
  const binding = "root.querySelector('[data-add-teacher]').onclick=()=>addTeacher(s);";
  const start = locate(source,' function addTeacher(s){');
  const end = locate(source,' function addCard(s){');
  const create = locate(source,' function newTeacher(');
  if (!(locate(source,binding) < start && start < create && create < end))
    throw Error('Check the Classic teacher dialogs.');
  return source.slice(0,start).replace(binding,binding +
    "\n  if(d.canApply!==true)root.querySelector('[data-add-teacher]').disabled=true;") + dialogs + source.slice(end);
}
