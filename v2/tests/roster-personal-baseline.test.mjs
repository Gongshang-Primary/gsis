import test from 'node:test';
import assert from 'node:assert/strict';
import { personalFixture,user,monday } from './roster-personal-fixture.mjs';
import { display, emptyDay } from '../public/suite-roster-policy.js';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { rememberBaseline } from '../server/roster-baselines.mjs';
import { publishedTimetable,saveTimetable } from '../server/roster-public-timetable.mjs';

const teacher='ReaderPrivate001', other='OtherPrivate002', empty='EmptyPrivate003';
const admin={role:'admin',email:'admin@gsps.edu.sg'};
const as=name=>({...user,email:name+'@gsps.edu.sg'});
const blank=grid=>grid.cells.every(cell=>cell.every(value=>!value));

function ordinary(t,date=monday) {
  const f=personalFixture(),{sql}=f;
  t.after(()=>f.db.close());
  const day=emptyDay(monday);
  day.staff=[teacher,other,empty].map(id=>({id,name:id===teacher?'Sam Lee':id===other?'Other':'Namesake',
    group:'EO',quota:'5',baseline:true,available:'0-16'}));
  day.lessons=[
    {id:'original',className:'4A',subject:'Original',venue:'Hall',teachers:[teacher],periods:'1-2'},
    {id:'second',className:'Blue',groupOnly:true,subject:'Language',venue:'Lab',teachers:[teacher],periods:'3'},
    {id:'class',className:'TG Blue',subject:'Language',venue:'Lab',teachers:[teacher],periods:'4'},
    {id:'other',className:'4C',subject:'Another original',teachers:[other],periods:'5'},
  ];
  rememberBaseline(sql,admin,{date,week:'odd',staffIds:day.staff.map(p=>p.id)}, {[date]:day});
  if (date!==monday) sql.exec('INSERT INTO roster_baseline_reuse SELECT ?,id,?,? FROM roster_baselines',
    monday,date,crypto.randomUUID());
  day.lessons[0].subject='Amended';
  day.lessons[0].venue='Studio';
  day.lessons[1].suspended=true;
  Object.assign(day.lessons[2],{className:'Blue',groupOnly:true});
  day.lessons.pop();
  day.absences=[{id:'away',staff:teacher,periods:'2',note:'Private note'}];
  let data={days:{[monday]:day},archive:[],published:{},visibility:{},runs:[]};
  writeRoster(sql,data);
  function publish({visible=true,release=false}={}) {
    const rows=display(day),id=crypto.randomUUID();
    const next={...data,published:{[monday]:rows},visibility:{[monday]:visible},
      archive:[...data.archive,{id,date:monday,rows,at:'2027-01-01T21:00:00Z'}]};
    saveTimetable(sql,data,next,release);
    sql.exec('INSERT INTO roster_logs VALUES(?,?,?)',id,Number(visible),JSON.stringify({accountLinks:true}));
    writeRoster(sql,next);
    data=next;
  }
  return {...f,publish,day};
}

for (const date of [monday,'2026-12-21']) test('Ordinary comparison freezes only the linked teacher’s imported day from '+date,t=>{
  const {read,sql,publish,day,contact}=ordinary(t,date);
  const unpublished=read();
  assert.equal(unpublished.daily.linked,true);
  assert.equal(unpublished.source,'baseline');
  assert.equal(unpublished.daily.baseline.cells[1][0],'Original');
  assert.equal(unpublished.daily.modified.cells[1][0],'Original');
  assert.doesNotMatch(JSON.stringify(unpublished),/Amended|Private|Another original|Absent|Studio|@/);
  publish({visible:false});
  assert.deepEqual(read(),unpublished);
  publish();
  const result=read(),{baseline,modified,baselineKnown}=result.daily;
  assert.ok(!Object.hasOwn(result,'suspendedTimetable'));
  assert.ok(baselineKnown);
  assert.equal(result.daily.baselineSource,'upload');
  assert.deepEqual(baseline.cells[1],['Original','4A','Hall','']);
  assert.deepEqual(modified.cells[1],['Amended','4A','Studio','']);
  assert.equal(baseline.cells[2][0],'Original');
  assert.equal(modified.cells[2][0],'Absent');
  assert.deepEqual(baseline.cells[3],['Language','','Lab','Blue']);
  assert.equal(modified.cells[3][0],'');
  // Identical compact labels still represent a real change of membership.
  assert.deepEqual(baseline.cells[4],['Language','TG Blue','Lab','']);
  assert.deepEqual(modified.cells[4],['Language','','Lab','Blue']);
  assert.notDeepEqual(modified.cells[4],baseline.cells[4]);
  assert.doesNotMatch(JSON.stringify(result),/Another original|Private|@/);
  assert.doesNotMatch(JSON.stringify([publishedTimetable(sql,monday),read(monday,user,{daily:false})]),
    /Original|Another original|Hall|Private|@/);
  const removed=read(monday,as('otherstaff')).daily;
  assert.equal(removed.baseline.cells[5][0],'Another original');
  assert.ok(blank(removed.modified));
  const namesake=read(monday,as('empty')).daily;
  assert.ok(namesake.baselineKnown && blank(namesake.baseline));
  day.absences=[];
  day.lessons[0].subject='Later private edit';
  sql.exec('DELETE FROM roster_baseline_parts');
  assert.deepEqual(read(),result);
  publish({release:true});
  const restored=read().daily;
  assert.deepEqual(restored.baseline,baseline);
  assert.equal(restored.baselineSource,'upload');
  assert.equal(restored.modified.cells[2][0],'Amended');
  contact(teacher,as('replacement').email);
  assert.equal(read().daily.linked,false);
  const replacement=read(monday,as('replacement'));
  assert.equal(replacement.daily.linked,false);
  assert.ok(blank(replacement.daily.baseline) && blank(replacement.daily.modified));
});

test('An earlier ordinary release never acquires an imported baseline after publication',t=>{
  const {sql,publish,read}=ordinary(t);
  publish();
  sql.exec("UPDATE roster_personal_links SET detail=json_remove(detail,'$.usual')");
  const before=read();
  assert.equal(before.daily.baseline.cells[1][0],'Amended');
  assert.equal(before.daily.baselineSource,undefined);
  sql.exec('DELETE FROM roster_baseline_parts');
  assert.deepEqual(read(),before);
});

test('An incomplete ordinary source cannot turn the amended lesson into a known baseline',t=>{
  const {sql,publish,read}=ordinary(t);
  sql.exec('DELETE FROM roster_baseline_parts');
  publish();
  const {daily}=read();
  assert.equal(daily.modified.cells[1][0],'Amended');
  assert.equal(daily.baselineKnown,false);
  assert.equal(daily.baselineSource,undefined);
  assert.ok(blank(daily.baseline));
});

test('An ordinary source storage failure must let the publication transaction roll back',t=>{
  const {sql,publish}=ordinary(t);
  const exec=sql.exec;
  sql.exec=(query,...args)=>{
    if (query.includes('FROM roster_baseline_parts')) throw Error('Source storage failed');
    return exec(query,...args);
  };
  assert.throws(()=>publish(),/Source storage failed/);
});

test('Only a verified current personal comparison flags a published STAPLER day',t=>{
  for (const options of [{stapler:false},{stapler:true,visible:false},{stapler:true},{stapler:true,original:false}]) {
    const {read,publish,contact,db}=personalFixture();
    t.after(()=>db.close());
    assert.ok(!Object.hasOwn(read(),'suspendedTimetable'));
    publish(options);
    const result=read();
    if (options.stapler && options.visible!==false) assert.equal(result.suspendedTimetable,true);
    else assert.ok(!Object.hasOwn(result,'suspendedTimetable'));
    assert.ok(!Object.hasOwn(result.daily,'suspendedTimetable'));
    assert.ok(!Object.hasOwn(read(monday,user,{daily:false}),'suspendedTimetable'));
    contact(teacher,as('replacement').email);
    assert.ok(!Object.hasOwn(read(monday,as('replacement')),'suspendedTimetable'));
  }
});
