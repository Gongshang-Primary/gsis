import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {adaptTeachers,teacherPicker} from '../scripts/classic-teachers.mjs';
import model from '../../shared/roster-stapler.js';

const read = name => readFileSync(new URL('../../roster-update/public/roster-'+name+'-ui.js',import.meta.url),'utf8');
const operations = read('operations'), source = read('stapler');
const picker = teacherPicker(operations), editor = adaptTeachers(source);
const dialogs = editor.slice(editor.indexOf(' function addTeacher(s){'),editor.indexOf(' function addCard(s){'));
const event = key => ({key,preventDefault(){}});
function pickerWindow() {
  const window = {RosterOpsUI:{keep:true}};
  new Function('window',picker)(window);
  return window;
}

// Only the controls used by the actual Classic keyboard and submit handlers.
function controls() {
  const input = {focus(){},setAttribute(){},removeAttribute(){},setCustomValidity(value){this.validation=value;}};
  const list = {hidden:true,children:[],querySelectorAll(){return [];}}, selected={}, toggle={};
  const nodes = {'[data-teacher-search]':input,'[data-teacher-select]':selected,'[data-teacher-toggle]':toggle,'[role=listbox]':list};
  const host = {classList:{add(){}},addEventListener(){},querySelector:key=>nodes[key]};
  return {host,input,list,selected,toggle};
}

test('Extract the real Classic picker only. Preserve selection by id, keyboard search, escaping and existing helpers',()=>{
  const api = pickerWindow().RosterOpsUI;
  assert.equal(api.keep,true);
  assert.ok(operations.includes(api.teacherPicker.toString()));
  assert.doesNotMatch(picker,/contactCreate|teacherMultiPicker|fetch\(|ctx\.api/);
  const {host,input,selected,list,toggle}=controls();
  const changes=[];
  const entry=api.teacherPicker(host,[{id:'one',name:'A <B>'},{id:'two',name:'Émile',timetableName:'Tester'}],
    'one',value=>changes.push(value),'Teacher <test>');
  assert.match(host.innerHTML,/Teacher &lt;test&gt;/);
  assert.equal(selected.value,'one');
  toggle.onclick();
  assert.match(list.innerHTML,/A &lt;B&gt;/);
  input.value='emile';
  input.oninput();
  assert.ok(input.validation);
  input.onkeydown(event('Enter'));
  assert.equal(input.value,'Émile');
  assert.equal(selected.value,'two');
  assert.equal(input.validation,'');
  input.value='unknown';
  input.oninput();
  input.onkeydown(event('Escape'));
  assert.equal(input.value,'Émile');
  entry.clear();
  assert.deepEqual(changes,['two','']);
});

function fixture(names,canApply=true) {
  const date='2099-01-05';
  const plan=model.createStandalone({date,periods:[{period:0,startMinutes:450,endMinutes:480}],endOfDayMinutes:480});
  const state={plan,date,loadTicket:4,data:{canApply,canEdit:true,staffChoices:names && {names},
    get people(){throw Error('Do not read contacts');}}};
  let current;
  const document={activeElement:null};
  function close(){if(current)current.isConnected=false;}
  function dialog(s,title,html) {
    close();
    const {host,input,selected,toggle,list}=controls();
    const basicName={focus(){}},form={elements:{basicName},reportValidity:()=>true},message={},next={};
    const nodes={'[data-add-teacher-picker]':host,'[data-new-teacher]':next,form,'[data-dialog-message]':message};
    const listeners=new Map();
    host.contains=node=>node===input || node===toggle;
    return current={isConnected:true,html,title,input,selected,toggle,list,next,basicName,message,
      addEventListener:(type,listener)=>listeners.set(type,listener),
      press(target,focused){
        let prevented=false;
        document.activeElement=focused;
        target.closest=selector=>selector==='button' ? target : null;
        listeners.get('mousedown')({target,preventDefault(){prevented=true;}});
        return prevented;
      },
      submit:()=>form.onsubmit(event()),querySelector:key=>nodes[key]};
  }
  function command(s,command) {
    assert.equal(command.type,'addTeacher');
    s.plan=model.apply(s.plan,command,{previous:plan});
    return true;
  }
  const add=new Function('document','window','editable','people','dialog','closeDialog','command',dialogs+'\nreturn addTeacher;')(
    document,pickerWindow(),s=>s.data.canEdit&&!s.busy,s=>s.plan.teachers,dialog,close,command);
  return {state,open(){add(state);return current;},guest(){add(state);current.next.onclick();return current;}};
}

test('Only a press outside the focused picker holds the list until the action runs',()=>{
  const view=fixture(['Ada']).open();
  assert.equal(view.press(view.next,view.input),true);
  assert.equal(view.press(view.toggle,view.input),false);
  assert.equal(view.press(view.next,null),false);
});

test('Picking an approved label adds a plan guest via the original command with no link to a published teacher',()=>{
  const f=fixture(['Áda','Existing','ＥＸＩＳＴＩＮＧ']);
  const opening=f.state.plan;
  const view=f.open();
  view.input.value='ada';
  view.input.oninput();
  view.input.onkeydown(event('Enter'));
  assert.equal(view.input.value,'Áda');
  view.input.value='Different';
  view.submit();
  assert.equal(f.state.plan,opening);
  view.input.value='Áda';
  view.submit();
  const [guest]=f.state.plan.teachers;
  assert.match(guest.staffId,/^guest_[\da-f-]{36}$/);
  assert.deepEqual(guest,{staffId:guest.staffId,name:'Áda',timetableName:'Áda',adhoc:true});
  assert.equal(opening.teachers.length,0);
  assert.equal(view.isConnected,false);
  const next=f.open();
  next.toggle.onclick();
  assert.doesNotMatch(next.list.innerHTML,/Áda|ＥＸＩＳＴＩＮＧ/);
  assert.match(next.list.innerHTML,/Existing/);
});

test('A custom guest needs only a valid and distinct V2 display name, even without published options',()=>{
  const f=fixture();
  const opening=f.open();
  assert.ok(opening.input.disabled && opening.toggle.disabled);
  const guest=f.guest();
  assert.doesNotMatch(guest.html,/mobile|modifier|inactive|contact/i);
  for(const name of ['  ','a'.repeat(101),'A\u007fB']){
    guest.basicName.value=name;
    guest.submit();
    assert.match(guest.message.textContent,/guest name/);
    assert.equal(f.state.plan.teachers.length,0);
  }
  guest.basicName.value='  Example Name  ';
  guest.submit();
  assert.equal(f.state.plan.teachers[0].name,'Example Name');
  const duplicate=f.guest();
  duplicate.basicName.value='ＥＸＡＭＰＬＥ   name';
  duplicate.submit();
  assert.match(duplicate.message.textContent,/already/);
  assert.equal(f.state.plan.teachers.length,1);
});

test('Detached dialogs and full plans leave the teacher list untouched',()=>{
  const f=fixture();
  const closed=f.guest();
  const active=f.guest();
  closed.basicName.value='Ignored';
  closed.submit();
  assert.equal(f.state.plan.teachers.length,0);
  f.state.plan.teachers=Array.from({length:400},(_,id)=>({name:'Teacher '+id}));
  active.basicName.value='One too many';
  active.submit();
  assert.match(active.message.textContent,/400 teachers/);
  assert.equal(f.state.plan.teachers.length,400);
});

test('Opening and submitting both require a current editable plan and date manager access',()=>{
  const denied=fixture(undefined,false);
  Object.defineProperty(denied.state.data,'staffChoices',{get(){throw Error('No choice access');}});
  assert.equal(denied.open(),undefined);
  for (const change of [s=>s.data.canApply=false,s=>s.data.canEdit=false,s=>s.busy=true,s=>s.date='2099-01-06',
    s=>s.loadTicket++,s=>s.plan=structuredClone(s.plan)]){
    const f=fixture(['Tester']);
    const guest=f.guest();
    guest.basicName.value='Tester';
    change(f.state);
    guest.submit();
    assert.match(guest.message.textContent,/Reopen/);
    assert.deepEqual(f.state.plan.teachers,[]);
  }
});

test('The adapter keeps native lesson pickers, drops contact writes and fails if source boundaries move',()=>{
  assert.doesNotThrow(()=>new Function(editor));
  assert.match(editor,/data-bulk-teacher-picker/);
  assert.doesNotMatch(dialogs,/contactCreate|importContactEligible|s\.data\.people|ctx\.api|fetch\(/);
  assert.doesNotMatch(editor,/operation:'contactCreate'/);
  assert.throws(()=>adaptTeachers(source.replace(' function newTeacher(',' function renamed(')),/Classic/);
  assert.throws(()=>teacherPicker(operations+operations),/Classic/);
});
