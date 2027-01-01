import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {stapler} from '../server/roster-stapler.mjs';
import {readRoster,writeRoster} from '../server/suite-roster-storage.mjs';
import {setupOptions} from '../server/wa-settings.mjs';
import {emptyDay} from '../public/suite-roster-policy.js';
import model from '../../shared/roster-stapler.js';
import {fromClassic,importClassic,toClassic} from '../public/classic-plan.js';
import {changeClass} from '../public/stapler-classes.js';
import {nativeScope} from '../public/stapler-native-setup.js';
import {draftSetup,interruptedResult,localDraftOptions,matchesImport,recoveryIssueFor,tabDraft} from '../public/stapler-tab.js';

const date='2099-01-05',now=Date.parse('2099-01-04T11:00:00+08:00');
const duty={email:'duty@gsps.edu.sg',role:'user'},editor={email:'editor@gsps.edu.sg',role:'user'};
const rename={action:'rename',name:'Band',next:'Choir'},remove={action:'delete',name:'4B'};

function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...args) {
    const rows=db.prepare(query).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  setupOptions(sql);
  db.exec('CREATE TABLE module_members(module TEXT,email TEXT,role TEXT)');
  const day=emptyDay(date);
  day.staff=[{id:'private',name:'First',group:'EO',quota:'5',available:'0-16'}];
  day.lessons=[{id:'lesson',subject:'Art',className:'4A',teachers:['private'],periods:'0'}];
  writeRoster(sql,{days:{[date]:day},onDuty:{[date]:[duty.email]},archive:[],runs:[],published:{}});
  const call=(action,fields={},user=duty)=>stapler(sql,user,{date,action,...fields},1,now);
  const {token,lessons}=call('acquire',{version:0,revision:1,copyLessons:true});
  const card=lessons[0];
  const saved=call('save',{token,version:0,classImport:{
    customClasses:['Band','4B','Club'],emptyClasses:['5A'],formLevels:[{name:'5A',level:5}]},
    lessons:[card,{...card,id:'shared',className:'4A, Band · Blue',periods:'1'},
      {...card,id:'pit',className:'Pri 4B · Group',periods:'2,3'},
      {...card,id:'mat',className:'4B',periods:'5',mat:'class',teachers:[],suspended:true},
      {...card,id:'break',className:'Band',periods:'6',defaultPeriods:'6',recess:true,teachers:[],subject:'Recess'},
      {...card,id:'group',className:'4B',groupOnly:true,periods:'7'}]});
  const after=changeClass(changeClass(saved,rename),remove);
  const classImport={classChanges:[rename,remove],customClasses:[...after.customClasses,'Extra'],emptyClasses:saved.emptyClasses};
  const draft={classImport,lessons:after.lessons,version:saved.version};
  return {call,saved,draft,token,roster:()=>readRoster(sql)};
}

test('A manager previews, saves and confirms class edits and cards in one draft revision. History retains the original',t=>{
  const {call,saved,draft,token,roster}=fixture(t);
  const before=roster(),body={...draft,token};
  const guest={id:'guest_'+crypto.randomUUID(),name:'Visitor'};
  body.classImport.guests=[guest];
  const preview=call('validate',body);
  assert.ok(matchesImport(body.classImport,preview.previewSetup,preview));
  assert.deepEqual(preview.previewSetup.customClasses,['Choir','Club','Extra']);
  assert.deepEqual(preview.previewSetup.staff.at(-1),{...guest,guest:true});
  assert.deepEqual(call('read').lessons,saved.lessons);
  assert.deepEqual(call('read').customClasses,saved.customClasses);
  const posted=call('save',{...body,lessons:preview.preview});
  assert.equal(posted.version,saved.version+1);
  assert.deepEqual(posted.lessons,preview.preview);
  assert.deepEqual(posted.formLevels,saved.formLevels);
  assert.deepEqual(posted.customClasses,preview.previewSetup.customClasses);
  assert.ok(!('classChanges' in posted));
  const row=id=>posted.lessons.find(r=>r.id===id);
  assert.equal(row('shared').className,'4A, Choir · Blue');
  assert.equal(row('break').className,'Choir');
  assert.equal(row('mat'),undefined);
  assert.deepEqual(row('pit'),{...saved.lessons[2],pit:true,className:'Group',groupOnly:true});
  assert.equal(row('group').className,'4B');
  assert.throws(()=>call('save',body),{status:409});
  const confirmed=call('confirm',{token,version:posted.version});
  assert.equal(confirmed.confirmedVersion,posted.version+1);
  assert.deepEqual(confirmed.customClasses,posted.customClasses);
  assert.deepEqual(confirmed.lessons,posted.lessons);
  const original=call('preview',{token,version:confirmed.version,targetVersion:saved.version});
  assert.deepEqual(original.preview,saved.lessons);
  assert.deepEqual(original.previewSetup.customClasses,saved.customClasses);
  assert.deepEqual(roster().days,before.days);
});

test('No implicit class removal, conflicting rename, chained edits or stale aliases can survive validation or direct save',t=>{
  const {call,saved,draft,token}=fixture(t);
  const bad=[
    {classChanges:undefined},{classChanges:[]},{classChanges:null},{classChanges:[null]},
    {classChanges:[{...rename,action:'add'},remove]}, {classChanges:[{...rename,next:'4A'},remove]},
    {classChanges:[{...rename,next:'5A'},remove]}, {classChanges:[{...rename,next:'X/Y'},remove]},
    {classChanges:[{...rename,extra:true},remove]}, {classChanges:[rename,{...remove,next:'Renamed'}]},
    {classChanges:[rename,{...remove,name:'Choir'}]}, {classChanges:[rename,{...remove,name:'Band'}]},
    {classChanges:[rename,{...remove,name:'5A'}]}, {classChanges:[rename,{...remove,name:'4A'}]},
    {customClasses:['Club','Choir']},{customClasses:['Choir']},{customClasses:['Club']},{emptyClasses:[]},
    {formLevels:[]},{customClasses:['Choir','Club','Band']},{emptyClasses:['5A','P4 B']},
  ];
  for (const action of ['validate','save']) {
    for (const change of bad) assert.throws(()=>call(action,{...draft,token,
      classImport:{...draft.classImport,...change}}),{status:400},JSON.stringify(change));
    for (const row of saved.lessons.slice(1,5))
      assert.throws(()=>call(action,{...draft,token,lessons:[saved.lessons[0],row]}),/removed class/);
    assert.throws(()=>call(action,{...draft,token:crypto.randomUUID()}),{status:409});
  }
  assert.equal(call('read').version,saved.version);
});

test('A sponsored editor cannot edit setup, even when the supplied cards match',t=>{
  const {call,saved,draft,token}=fixture(t);
  const request=call('request',{sponsor:duty.email},editor).requests[0];
  call('decide',{id:request.id,decision:'approve'});
  call('release',{token});
  const acquired=call('acquire',{version:saved.version},editor);
  assert.equal(acquired.canApply,false);
  for (const action of ['validate','save','confirm'])
    assert.throws(()=>call(action,{...draft,token:acquired.token},editor),{status:403});
  assert.equal(call('read').version,saved.version);
});

test('Encrypted recovery preserves class actions only for the reviewed revision. Exports contain only the resulting setup',async t=>{
  const {call,saved,draft,token}=fixture(t);
  const items=new Map();
  globalThis.sessionStorage={getItem:k=>items.get(k),setItem:(k,v)=>items.set(k,v),removeItem:k=>items.delete(k)};
  t.after(()=>delete globalThis.sessionStorage);
  const key=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  const tab=tabDraft(date,key,duty);
  const setup=draftSetup(saved,draft.classImport,saved.schoolPeriodStarts);
  const pending={action:'save',version:draft.version};
  await tab.begin(pending,{...draft,setup,token});
  assert.doesNotMatch(JSON.stringify([...items]),/Band|Choir|classChanges/);
  const copy=await tabDraft(date,key,duty).read();
  assert.deepEqual(copy,{...draft,setup});
  assert.equal(recoveryIssueFor(copy,saved,saved.schoolPeriodStarts),'');
  assert.match(recoveryIssueFor(copy,{...saved,version:saved.version+1},saved.schoolPeriodStarts),/renames and deletions/);
  const exported=localDraftOptions(copy,saved,saved.schoolPeriodStarts);
  assert.deepEqual(exported.customClasses,draft.classImport.customClasses);
  assert.ok(!('classChanges' in exported || 'classImport' in exported));
  const imported=nativeScope({additions:['New']},{...exported,canConfigure:true,classImport:copy.classImport},'setup');
  assert.deepEqual(imported.classImport.classChanges,draft.classImport.classChanges);
  const posted=call('save',{...copy,token});
  assert.ok(interruptedResult(pending,copy,posted,duty.email).matched);
  assert.equal(interruptedResult(pending,copy,{...posted,customClasses:saved.customClasses},duty.email).matched,false);
});

test('The real Classic model can reopen and commit two class actions through the authenticated V2 plan shape',t=>{
  const {call,saved,token}=fixture(t);
  const initial=toClassic(saved,model);
  const renamed=model.apply(initial,{type:'renameClass',classId:'form:band',name:'Choir'});
  const deleted=model.apply(renamed,{type:'deleteClass',classId:'form:4b'});
  const edits=fromClassic(deleted,saved,model);
  assert.deepEqual(edits.setup.classChanges,[rename,remove]);
  const recovered=importClassic(saved,model,edits.lessons,edits.setup);
  const {lessons,setup}=fromClassic(recovered,saved,model);
  assert.deepEqual({lessons,setup},edits);
  const body={token,version:saved.version,lessons,classImport:setup};
  const preview=call('validate',body);
  const online=call('save',{...body,lessons:preview.preview});
  assert.deepEqual(online.customClasses,['Choir','Club']);
  assert.deepEqual(fromClassic(toClassic(online,model),online,model),{lessons:online.lessons});
});
