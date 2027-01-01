import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { Problem } from '../server/classes.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { arrangementPreview, checkPlan } from '../server/roster-arrangements.mjs';

const date='2099-01-05';
const user=(name,role='user')=>({email:name+'@gsps.edu.sg',role});
const report={date,email:user('teacher').email,periods:[2,3,4]};
function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...params) {
    const rows=db.prepare(query).all(...params);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:'admin@gsps.edu.sg,second@gsps.edu.sg'});
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const day=emptyDay(date);
  day.staff=['teacher','peer','other','excluded'].map(id=>({id,name:id,group:id==='excluded'?'Excluded':'EO',quota:'5',available:'0-16'}));
  for (const p of day.staff) sql.exec('INSERT INTO contact_profiles VALUES(?,?)',p.id,
    JSON.stringify({directoryName:p.name,email:user(p.id).email,mobile:'private'}));
  day.lessons=[
    {id:'one',teachers:['teacher'],periods:'2-3',subject:'Math',className:'2A',venue:'Hall'},
    {id:'two',teachers:['peer'],periods:'2,5',subject:'Art',className:'3B'},
    {id:'three',teachers:['other'],periods:'3',subject:'BLK',className:'3C'},
  ];
  const data={days:{[date]:day},onDuty:{[date]:[user('duty').email]},
    absenceCalendar:[{id:'report',date,email:user('other').email,periods:[2],reason:'private'}]};
  writeRoster(sql,data);
  return {sql,day,data,suite};
}
test('Preview gives full timetable for eligible colleagues and limits choices to the selected lessons',t=>{
  const {sql}=fixture(t);
  const view=arrangementPreview(sql,user('teacher'),report);
  assert.deepEqual(view,{name:'teacher',staffId:'teacher',lessons:[2,3].map(period=>({period,id:'one',subject:'Math',className:'2A',venue:'Hall'})),
    colleagues:[{id:'peer',name:'peer',lessons:[2,5].map(period=>({id:'two',period,subject:'Art',className:'3B',venue:''})),available:[3],combine:[2]}]});
  assert.doesNotThrow(()=>checkPlan(view,[{lessonId:'one',period:2,staffId:'peer',combine:true},
    {lessonId:'one',period:3,staffId:'peer'}]));
});
test('Only self and authorised managers can inspect a school report',t=>{
  const {sql}=fixture(t);
  for (const actor of [user('power','power'),user('admin','admin'),user('duty')])
    assert.equal(arrangementPreview(sql,actor,report).name,'teacher');
  for (const actor of [user('other'),user('peer')])
    assert.throws(()=>arrangementPreview(sql,actor,report),{status:403});
  assert.throws(()=>arrangementPreview(sql,user('duty'),{...report,date:'2099-01-06'}),{status:403});
});
test('No date, no linked teacher or free period yields no colleagues',t=>{
  const {sql}=fixture(t);
  for (const patch of [{date:'2099-01-06'},{email:user('unknown').email},{periods:[4]}]) {
    const view=arrangementPreview(sql,user('admin','admin'),{...report,...patch});
    assert.deepEqual(view.lessons,[]);
    assert.deepEqual(view.colleagues,[]);
  }
});
test('Stale lesson, availability changes and incorrect combine flag require new review',t=>{
  const {sql,day,data}=fixture(t);
  const current=()=>arrangementPreview(sql,user('teacher'),report);
  const item={period:3,lessonId:'one',staffId:'peer'};
  const conflict=e=>e instanceof Problem && e.status===409;
  for (const patch of [{combine:true},{period:2},{staffId:'other'},{lessonId:'missing'}])
    assert.throws(()=>checkPlan(current(),[{...item,...patch}]),conflict);
  day.staff[1].available='0-2';
  writeRoster(sql,data);
  assert.throws(()=>checkPlan(current(),[item]),conflict);
  assert.doesNotThrow(()=>checkPlan(current(),[{lessonId:'one',period:3,text:'Read'}]));
  day.lessons[0].id='replacement';
  writeRoster(sql,data);
  assert.throws(()=>checkPlan(current(),[{lessonId:'one',period:3,text:'Read'}]),conflict);
});

test('A batch is atomic and allows blank instructions, including an exact retry',t=>{
  const {suite}=fixture(t), admin=user('admin','admin');
  const aliases=[user('teacher').email,user('peer').email];
  const input={date,alias:aliases[0],aliases,periods:[3]};
  const send=(actor,absenceEntry,requestId=crypto.randomUUID())=>suite.run('roster','report',actor,
    {expectedActor:actor.email,revision:0,requestId,absenceEntry});
  assert.throws(()=>send(user('teacher'),input),/own absence/);
  const item={date,email:aliases[0],period:3,lessonId:'one',staffId:'peer'};
  assert.throws(()=>send(admin,{...input,plan:[item]}),/cannot provide cover/);
  const id=crypto.randomUUID(), result=send(admin,input,id);
  assert.equal(result.rows.filter(r=>aliases.includes(r.email)).length,2);
  assert.equal(send(admin,input,id).applied,result.applied);
});

test('Lesson text belongs only to the selected teacher, period and date',t=>{
  const {suite}=fixture(t), admin=user('admin','admin');
  const aliases=[user('teacher').email,user('peer').email];
  const item={date,email:aliases[0],period:3,lessonId:'one',text:'Read chapter 2'};
  const result=suite.run('roster','report',admin,{expectedActor:admin.email,revision:0,
    requestId:crypto.randomUUID(),absenceEntry:{date,alias:aliases[0],aliases,periods:[3],plan:[item]}});
  assert.equal(result.rows.find(r=>r.email===aliases[0]).plan[0].text,item.text);
  assert.equal(result.rows.find(r=>r.email===aliases[1]).plan,undefined);
});
