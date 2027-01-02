import {mySuspensions} from '../server/roster-public-timetable.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { personalFixture,user,monday,saturday } from './roster-personal-fixture.mjs';
import { personalDay } from '../public/roster-personal-day.js';
import { writeRoster } from '../server/suite-roster-storage.mjs';

function school(t) {
  const fixture=personalFixture();
  t.after(()=>fixture.db.close());
  return fixture;
}
const as=alias=>({...user,email:alias+'@gsps.edu.sg'});
const blank=grid=>grid.cells.every(cell=>cell.every(value=>!value));

test('Saturday has two blank rows, a verified display name and labelled school times. A read has no side effects',t=>{
  const {read,publish,db}=school(t);
  publish();
  const count=()=>db.prepare('SELECT total_changes() AS n').get().n;
  const before=count();
  const response=read(saturday);
  assert.equal(count(),before);
  const {daily}=response;
  assert.equal(daily.name,'Sam Lee');
  assert.equal(daily.date,saturday);
  assert.equal(daily.clock,'reference');
  assert.equal(daily.periods.length,17);
  assert.equal(daily.baselineKnown,false);
  assert.equal(daily.linked,false);
  assert.ok(blank(daily.baseline) && blank(daily.modified));
  assert.deepEqual(daily.periods[0],{period:0,start:'07:00',end:'07:30'});
  assert.deepEqual(daily.periods[16],{period:16,start:'15:00',end:'15:30'});
  assert.doesNotMatch(JSON.stringify(response),/Math|Private|@|publication/);
});

test('The original visible timetable stays below the published absence and relief. Never read a newer draft',t=>{
  const {read,publish}=school(t);
  const {id}=publish();
  const response=read();
  assert.equal(response.publication,id);
  const {baseline,modified,clock,periods}=response.daily;
  assert.equal(clock,'published');
  assert.deepEqual(periods[0],{period:0,start:'07:00',end:'07:40'});
  assert.deepEqual(periods[16],{period:16,start:'23:50',end:'24:00'});
  assert.deepEqual(baseline.cells[1],['Math','4A','Library','']);
  assert.deepEqual(modified.cells[0],baseline.cells[0]);
  assert.deepEqual(modified.cells[1],['Absent','','','']);
  assert.deepEqual(modified.cells[3],['Relief Art','4B','Studio','']);
  assert.deepEqual(baseline.cells[3],['','','','']);
  assert.doesNotMatch(JSON.stringify(response),/Private|Never visible|Another teacher|medical|@|staffId|openingR|instruction/i);
  const mine=read(monday,user,{daily:false});
  assert.equal(mine.daily,undefined);
  assert.equal(mine.day.baseline,undefined);
  assert.deepEqual(mine.day.absent,[1]);
});

test('A verified empty schedule differs from an unavailable account and a withheld publication',t=>{
  const {read,publish,sql,contact}=school(t);
  const unavailable=read();
  publish({visible:false});
  assert.deepEqual(read(),unavailable);
  assert.equal(read(monday,as('unknown')).daily.name,'');
  assert.throws(()=>read(monday,user,{teacher:'Another teacher'}),{status:403});
  assert.throws(()=>read(monday,user,{expectedActor:as('otherstaff').email}),{status:403});
  assert.throws(()=>read(monday,user,{expectedRole:'admin'}),{status:403});
  assert.throws(()=>read('2027-02-31'),/valid timetable date/);
  const other=school(t);
  other.publish();
  const empty=other.read(monday,as('empty')).daily;
  assert.ok(empty.linked && empty.baselineKnown && blank(empty.modified) && blank(empty.baseline));
  other.contact('ReaderPrivate001','replacement@gsps.edu.sg');
  assert.equal(other.read().daily.linked,false);
  assert.deepEqual(other.read(monday,as('replacement')),unavailable);
  contact('EmptyPrivate003',user.email);
  assert.equal(read().daily.name,'');
  assert.equal(sql.exec('SELECT * FROM wa_jobs').length,0);
});

for (const original of [true,false]) test('A STAPLER day never promotes the modified timetable to the original · '+original,t=>{
  const {read,publish}=school(t);
  publish({stapler:true,original,clock:false});
  const {daily}=read();
  assert.equal(daily.linked,true);
  assert.equal(daily.baselineKnown,original);
  assert.equal(daily.clock,'reference');
  assert.equal(daily.modified.cells[16][0],'Switched Science');
  assert.equal(daily.modified.cells[1][0],'Absent');
  if (original) assert.equal(daily.baseline.cells[0][0],'Math');
  else assert.ok(blank(daily.baseline));
});

test('Daily classes and teaching groups stay in separate fields for lessons, absences and relief',()=>{
  const lesson={subject:'Chinese',className:'4A, 4B · CL2',venue:'Hall',periods:'1-2'};
  const day={date:monday,baseline:[lesson],lessons:[lesson],absent:[2]};
  const {baseline,modified}=personalDay({date:monday,day,duties:[
    {period:3,subject:'English',className:'4B, 4C · CL3',venue:'Hall'},
    {period:4,subject:'Reading',members:[{className:'4A · East'},{className:'4B · West'}],venue:'Lab'},
    {period:5,subject:'Writing',className:'4B',venue:'Studio',groupName:'Blue'},
  ]});
  assert.deepEqual(baseline.cells[1],['Chinese','4A, 4B','Hall','CL2']);
  assert.deepEqual(modified.cells[1],baseline.cells[1]);
  assert.deepEqual(modified.cells[2],['Absent','','','']);
  assert.deepEqual(modified.cells[3],['English','4B, 4C','Hall','CL3']);
  assert.deepEqual(modified.cells[4],['Reading','4A + 4B','Lab','East + West']);
  assert.deepEqual(modified.cells[5],['Writing','4B','Studio','Blue']);
});

test('An earlier application may have released lessons beyond P16. Combine fields and never guess late hours',()=>{
  const day={date:monday,absent:[2],baseline:[],lessons:[
    {subject:'Math',className:'4C',venue:'Hall',periods:'0,3'},
    {subject:'Inactive',className:'2A',periods:'4',suspended:true},
  ]};
  const result=personalDay({date:monday,day,duties:[
    {period:0,subject:'English',className:'Blue',groupOnly:true,combined:true},
    {period:3,subject:'Science',className:'4B'},{period:39,subject:'Late',className:'5A'},
  ]});
  assert.deepEqual(result.modified.cells[0],['Math + English','4C','Hall','Blue']);
  assert.deepEqual(result.modified.cells[3],['Science','4B','','']);
  assert.equal(result.modified.cells[4][0],'');
  assert.equal(result.modified.cells[39][0],'Late');
  assert.deepEqual(result.periods[39],{period:39,start:'',end:''});
});

test('A later hide clears the publication, schedule, history and issued hours together',t=>{
  const {sql,read,publish}=school(t);
  const empty=read();
  const {data}=publish({stapler:true});
  assert.equal(read().daily.baselineKnown,true);
  data.visibility[monday]=false;
  writeRoster(sql,data);
  assert.deepEqual(read(),empty);
});

test('A released P18 sets the same final column for every linked teacher without sharing lessons',t=>{
  const {publish,read}=school(t);
  publish({extended:true,stapler:true});
  const result=read();
  for(const who of [user,as('otherstaff'),as('empty')]) {
    const {daily}=read(monday,who);
    assert.equal(daily.periods.length,19);
    assert.equal(daily.modified.cells.length,19);
    assert.equal(daily.baseline.cells.length,19);
  }
  assert.equal(result.daily.periods[18].start,'');
  assert.ok(result.daily.modified.cells[18].every(x=>!x));
  assert.ok(!JSON.stringify(result).includes('Never visible'));
  assert.equal(read(monday,as('unlinked')).daily.periods.length,17);
});

test('Personal suspension dates require a current link and a visible STAPLER release',t=>{
  for (const opts of [{stapler:true},{stapler:true,visible:false},{stapler:false}]) {
    const {sql,publish,contact}=school(t);
    publish(opts);
    const applied=new Map([[monday,2],[saturday,1]]);
    const mine=()=>mySuspensions(sql,user,saturday,applied);
    assert.deepEqual(mine(),opts.stapler && opts.visible!==false ? [monday] : []);
    assert.deepEqual(mySuspensions(sql,user,'2027-01-05',applied),[]);
    contact('ReaderPrivate001',as('replacement').email);
    assert.deepEqual(mine(),[]);
    assert.deepEqual(mySuspensions(sql,as('replacement'),saturday,applied),[]);
  }
});

for (const kind of ['conflicting','damaged','not a list']) test('Keep duty without assigning a name when the officer record is '+kind,t=>{
  const {read,state,sql,publish}=school(t);
  const {id,data}=publish({stapler:true});
  const key=data.published[monday].find(row=>row.coverStaffId==='ReaderPrivate001').id;
  const authors=kind==='conflicting' ? [[key,'First'],[key,'Second']] : kind==='damaged' ? [null] : 'Unknown';
  sql.exec("UPDATE roster_logs SET detail=json_set(detail,'$.assignedBy',json(?)) WHERE id=?",JSON.stringify(authors),id);
  const duty=state(user).waDuties[monday];
  assert.equal(duty.publication,id);
  assert.deepEqual(duty.periods.map(r=>[r.period,r.subject,r.assignedBy]),[[3,'Relief Art',undefined]]);
  assert.equal(read().daily.modified.cells[3][0],'Relief Art');
});
