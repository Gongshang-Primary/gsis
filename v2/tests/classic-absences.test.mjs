import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {stapler} from '../server/roster-stapler.mjs';
import {writeRoster} from '../server/suite-roster-storage.mjs';
import {setupOptions} from '../server/wa-settings.mjs';
import {emptyDay} from '../public/suite-roster-policy.js';
import {toClassic} from '../public/classic-plan.js';
import {classicComparison} from '../public/classic-comparison.js';
import {classicAbsences} from '../public/classic-absences.js';

const model=createRequire(import.meta.url)('../../roster-update/public/roster-stapler-model.js');
const date='2099-01-05', now=Date.parse('2099-01-04T14:00:00+08:00');
function school(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...args){
    const rows=db.prepare(query).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  setupOptions(sql);
  db.exec('CREATE TABLE module_members(module TEXT,email TEXT,role TEXT);CREATE TABLE publications(data TEXT);'+
    'CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const manager={email:'duty@gsps.edu.sg',role:'user'};
  const day=emptyDay(date), email='teacher@gsps.edu.sg';
  day.staff=[{id:'privateId',name:'Teacher One',group:'EO',quota:'5',available:'0-16'}];
  day.lessons=[{id:'lesson',subject:'Art',teachers:['privateId'],className:'4A',periods:'1,2'}];
  day.absences=[{id:'privateDuty',staff:'privateId',periods:'2-3',note:'Private instructions'}];
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','privateId',
    JSON.stringify({directoryName:'Teacher One',email,mobile:'80000000'}));
  const source={days:{[date]:day},onDuty:{[date]:[manager.email]},archive:[],runs:[],published:{},
    absenceCalendar:[{id:'privateReport',email,date,periods:[0,2,16],generalNote:'Private detail'}]};
  writeRoster(sql,source);
  const data=stapler(sql,manager,{date,action:'acquire',version:0,revision:5,copyLessons:true},5,now);
  const plan=toClassic({...data,starts:data.schoolPeriodStarts},model);
  const refresh=()=>stapler(sql,manager,{date,action:'absences',version:0,reviewedStarts:data.schoolPeriodStarts},6,now+500);
  return {data,plan,refresh,clear(){
    source.absenceCalendar=[];
    day.absences=[];
    writeRoster(sql,source);
  }};
}

test('Classic shows only verified V2 aliases and combined dated periods without changing the active plan',t=>{
  const {data,plan,refresh,clear}=school(t);
  const before=structuredClone(plan), staffId=plan.teachers[0].staffId;
  Object.assign(data.currentAbsences.records[0],{name:'Private',note:'Private reason',email:'hidden@email'});
  const {currentAbsences}=classicAbsences(data,plan);
  assert.deepEqual(currentAbsences,{date,revision:5,checkedAt:new Date(now).toISOString(),
    records:[{staffId,name:'Teacher One',periods:[0,2,3,16]}]});
  assert.doesNotMatch(JSON.stringify(currentAbsences),/private|@|80000000/i);
  currentAbsences.records[0].periods.pop();
  assert.equal(data.currentAbsences.records[0].periods.at(-1),16);
  clear();
  const empty=classicAbsences({...data,currentAbsences:refresh()},plan,currentAbsences);
  assert.deepEqual(empty.currentAbsences.records,[]);
  assert.equal(empty.currentAbsences.revision,6);
  assert.deepEqual(classicAbsences(data,plan,empty.currentAbsences),{currentAbsences:null});
  assert.deepEqual(classicAbsences(data,plan,{...currentAbsences,checkedAt:new Date(now+10).toISOString()}),
    {currentAbsences:null});
  assert.deepEqual(plan,before);
});

test('Classic rejects unverified scope, stale snapshots and ambiguous identities',t=>{
  const {data,plan}=school(t);
  for(const patch of [{canApply:false},{canViewPast:true},{viewMode:'confirmed'},{version:1},{revision:6},
      {currentAbsences:null},{staff:[]},{staff:[...data.staff,...data.staff]},
      {staff:[{...data.staff[0],guest:true}]},{staff:[{...data.staff[0],name:'Another teacher'}]}])
    assert.deepEqual(classicAbsences({...data,...patch},plan),{currentAbsences:null});
  const [record]=data.currentAbsences.records;
  for(const patch of [{date:'2099-01-06'},{checkedAt:'bad'},{revision:0},{version:2},{records:null},
      {records:[record,record]},{records:[{...record,staffId:'privateId'}]},
      ...[[],[17],[-1],[2,2],['2'],[1.5],[null]].map(periods=>({records:[{...record,periods}]}))])
    assert.deepEqual(classicAbsences({...data,currentAbsences:{...data.currentAbsences,...patch}},plan),
      {currentAbsences:null});
});

test('Classic never draws school period numbers on missing, shifted or custom intervals',t=>{
  const {data,plan}=school(t);
  const starts=data.schoolPeriodStarts;
  for(const patch of [{schoolPeriodStarts:undefined},{schoolPeriodStarts:starts.slice(1)},
    {starts:['06:55',...starts.slice(1)]},{starts,ends:starts},{ends:[]},{endOfDayMinutes:999}])
    assert.deepEqual(classicAbsences({...data,...patch},plan),{currentAbsences:null});
  for (const edit of [p=>p.endOfDayMinutes++,p=>p.periods.pop(),p=>p.periods[3].endMinutes--,
      p=>p.periods[4].startMinutes++,p=>p.periods[0].period=1,p=>delete p.periods[6].endMinutes,
      p=>p.teachers.push(p.teachers[0]),p=>p.v2Version++,p=>p.date='2099-02-01']) {
    const draft=structuredClone(plan);
    edit(draft);
    assert.deepEqual(classicAbsences(data,draft),{currentAbsences:null});
  }
});


test('one authenticated V2 day supplies both overlays without coupling local edits to the absence snapshot',t=>{
  const {data,plan}=school(t);
  const old=classicAbsences(data,plan);
  assert.equal(classicComparison(data,plan,model).comparisonAvailable,true);
  const moved=model.apply(plan,{type:'move',tileId:plan.tiles[0].id,period:6});
  assert.deepEqual(classicAbsences(data,moved),old);
  const result=classicComparison(data,moved,model);
  assert.deepEqual(result.comparisonDifferences.map(r=>[r.kind,r.period]),[['removed',1],['added',6]]);
  assert.doesNotMatch(JSON.stringify(result),/private|@|80000000/i);
});
