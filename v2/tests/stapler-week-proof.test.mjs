import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Suite} from '../server/suite.mjs';
import {rememberBaseline,listBaselines} from '../server/roster-baselines.mjs';
import {emptyDay} from '../public/suite-roster-policy.js';
import {readRoster,writeRoster} from '../server/suite-roster-storage.mjs';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';
import {planWeekSheets} from '../public/stapler-week.js';

const date='2099-01-05',other='2099-01-06',next='2099-01-12',week='odd';
const starts=Object.values(defaultPeriodStarts);
const admin={role:'admin',email:'admin@gsps.edu.sg'};
const duty={role:'user',email:'duty@gsps.edu.sg'};
const teacher={role:'user',email:'teacher@gsps.edu.sg'};
const power={role:'power',email:'power@gsps.edu.sg'};
const person=(id,name)=>({id,name,group:'EO',quota:'5',available:'0-16'});
const original=person('private_A','Alex');
const beta=person('private_B','Beta');
const build=(date,subject,staff)=>({...emptyDay(date),staff,
  lessons:[{id:'lesson',subject,className:'4A',venue:'Hall',teachers:[staff[0].id],periods:'1'}]});

function school(t,{baseline=true,staff=[original,beta],working=staff,maxPeriod=16}={}) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...args){
    const rows=db.prepare(query).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg',LOCAL_EMAIL:admin.email,KP_EMAILS:power.email});
  db.exec('CREATE TABLE publications(data TEXT);CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const records=(people,label)=>({[date]:build(date,'Monday lesson',people),
    [other]:build(other,label,people),[next]:build(next,'Other parity',people)});
  const remember=(people=staff,label='Tuesday original')=>{
    const days=records(people,label);
    const requestId=crypto.randomUUID();
    rememberBaseline(sql,admin,{requestId,date,through:next,week,staffIds:people.map(p=>p.id),maxPeriod,
      days:Object.keys(days).map(day=>({date:day,week:day===next?'even':'odd'}))},days);
    return requestId;
  };
  const id=baseline ? remember() : null;
  writeRoster(sql,{days:records(working,'New working day'),published:{},runs:[],onDuty:{[date]:[duty.email]}});
  function call(action,extra={},actor=admin) {
    return suite.run('roster','stapler',actor,{action,date,version:0,revision:0,expectedActor:actor.email,...extra});
  }
  const start=(extra={},actor)=>call('acquire',{copyLessons:true,...extra},actor);
  const read=(extra={},actor)=>call('exportWeek',extra,actor);
  const rows=()=>sql.exec('SELECT day,version,seq,content FROM stapler_chunks ORDER BY day,version,seq').slice();
  const generic=(actor=admin)=>suite.run('roster','timetable',actor,{expectedActor:actor.email,date,
    weekly:true,type:'all',verifiedSource:{sources:[],importId:'forged'}});
  return {db,sql,call,start,read,rows,remember,id,generic};
}

test('An administrator can export just the original parity and the verified plan aliases, without mutating either day',t=>{
  const {sql,call,start,read,rows,id}=school(t);
  const plan=start();
  assert.equal(plan.weekLinked,true);
  const before=readRoster(sql),snapshots=rows();
  const week=read();
  assert.equal(week.planVersion,0);
  assert.deepEqual(week.days.map(day=>day.date),[date,other]);
  for (const row of week.days) assert.deepEqual(row.staff,plan.staff);
  const [sheet]=planWeekSheets({...plan,starts},week);
  assert.match(sheet.rows[1][5],/Tuesday original/);
  for (const result of [plan,week,call('read'),sheet])
    assert.doesNotMatch(JSON.stringify(result),new RegExp(id+'|private_|weekBasis|New working day|Other parity'));
  assert.deepEqual(readRoster(sql),before);
  assert.deepEqual(rows(),snapshots);
  listBaselines(sql,admin,{action:'prune',id,revision:0});
  assert.deepEqual(read(),week);
});

test('Guest and unrelated staff with a matching normalized workbook name never join by label',t=>{
  for (const working of [[original],[original,person('private_C','ＢＥＴＡ  ')]]) {
    const {start,read,call}=school(t,{working});
    const opened=start();
    if (working.length===1) {
      const changed=call('configure',{token:opened.token,teacher:'ＢＥＴＡ'});
      assert.equal(changed.version,1);
    }
    assert.throws(()=>read({version:working.length===1?1:0}),/teacher|staff/i);
  }
});

test('A unique planning guest stays separate and missing baseline teachers keep an anonymous workbook row',t=>{
  const {start,read,call}=school(t,{working:[original]});
  const opened=start();
  const plan=call('configure',{token:opened.token,teacher:'Guest'});
  const source=read({version:1});
  const guest=plan.staff.at(-1);
  const [sheet]=planWeekSheets({...plan,starts,lessons:[...plan.lessons,{...plan.lessons[0],id:'guest',
    teachers:[guest.id],subject:'Guest lesson'}]},source);
  assert.match(sheet.rows.find(r=>r[0]==='Guest' && r[1]==='Monday')[5],/Guest lesson/);
  assert.equal(sheet.rows.find(r=>r[0]==='Guest' && r[1]==='Tuesday')[4],'No baseline row');
  assert.equal(sheet.rows.find(r=>r[0]==='Beta' && r[1]==='Monday')[4],'Not on plan');
  assert.doesNotMatch(JSON.stringify(source),/private_|Guest/);
});

test('A different import for the same date and name cannot replace the original evidence',t=>{
  const {start,read,call,remember,rows}=school(t);
  const initial=start();
  const before=rows();
  remember([person('unrelated','Alex'),beta],'Unrelated Tuesday');
  assert.throws(()=>read(),{status:409});
  assert.deepEqual(call('read').lessons,initial.lessons);
  assert.deepEqual(rows(),before);
});

test('Older plans, blank starts and plans with no initial source keep their own grid and the dated workbook',t=>{
  for (const kind of ['historical','blank','unverified']) {
    const {start,read,call,remember,rows,db}=school(t,{baseline:kind!=='unverified'});
    const initial=start(kind==='blank'?{copyLessons:false,blank:true}:{});
    if (kind==='historical') db.exec("UPDATE stapler_chunks SET content=json_remove(content,'$.weekBasis') WHERE version=0");
    if (kind==='unverified') remember();
    const before=rows();
    const plan=call('read');
    assert.deepEqual(plan.lessons,initial.lessons);
    assert.equal(plan.weekLinked,undefined);
    assert.throws(()=>read(),{status:409});
    assert.deepEqual(rows(),before);
  }
});

test('A duty officer, ordinary staff, stale revision or stale plan version cannot export a complete week',t=>{
  const {start,read,call}=school(t);
  start();
  for (const actor of [duty,teacher,power]) {
    assert.equal(call('read',{},actor).weekLinked,undefined);
    assert.throws(()=>read({},actor),{status:403});
  }
  assert.throws(()=>read({revision:1}),{status:409});
  assert.throws(()=>read({version:1}),{status:409});
});

test('Week exports require the recorded period axis and the frozen initial school clock',t=>{
  for (const maxPeriod of [14,16,20]) {
    const {db,start,read}=school(t,{maxPeriod});
    start();
    if (maxPeriod===16) db.exec("UPDATE stapler_chunks SET content=json_set(content,'$.initialStarts[0]','06:45') WHERE version=0");
    assert.throws(()=>read(),/period|clock|timing/i);
  }
});

test('Reuse honours the exact original and batch, including current names and the authorized fallback weekday',t=>{
  const {sql,id,start,read,call}=school(t);
  const target='2099-01-19',batch=crypto.randomUUID();
  const state=readRoster(sql);
  const staff=[{...beta,name:'Renamed Beta'},{...original,name:'Renamed Alex'}];
  state.days[target]=build(target,'Reused Monday',staff);
  writeRoster(sql,state);
  sql.exec('INSERT INTO roster_baseline_reuse VALUES(?,?,?,?)',target,id,date,batch);
  const opened=start({date:target});
  const source=read({date:target});
  assert.equal(source.days[0].date,target);
  assert.equal(source.days[1].date,other);
  const [sheet]=planWeekSheets({...opened,starts},source);
  assert.match(sheet.rows.find(r=>r[0]==='Renamed Alex' && r[1]==='Tuesday')[5],/Tuesday original/);
  assert.match(sheet.rows.find(r=>r[0]==='Renamed Beta' && r[1]==='Monday')[5],/Reused Monday/);
  assert.doesNotMatch(JSON.stringify([source,sheet]),new RegExp(batch+'|'+id+'|private_'));
  sql.exec('UPDATE roster_baseline_reuse SET batch=? WHERE date=?',crypto.randomUUID(),target);
  assert.throws(()=>read({date:target}),{status:409});
  assert.equal(call('read',{date:target}).weekLinked,undefined);
  assert.deepEqual(call('read',{date:target}).lessons,opened.lessons);
});

test('A new plan can identify an older baseline without stored names by stable dated staff IDs',t=>{
  const {db,start,read,generic}=school(t);
  db.exec("UPDATE roster_baseline_parts SET content=json_remove(content,'$.names','$.maxPeriod')");
  const opened=start();
  const source=read();
  assert.deepEqual(source.days[1].staff,opened.staff);
  const projection=generic();
  assert.notDeepEqual(projection.days[0].staff,opened.staff);
  assert.notDeepEqual(projection.days[0].staff,projection.days[1].staff);
  assert.doesNotMatch(JSON.stringify(projection),/private_|weekBasis|importId|reuseBatch|planVersion|verifiedSource/);
  assert.throws(()=>generic(duty),{status:403});
});

test('Revision saves and independent copies never become new source authorities',t=>{
  const {start,read,call,rows}=school(t);
  const {token,lessons}=start();
  const saved=call('save',{token,lessons});
  const confirmed=call('confirm',{token,version:saved.version});
  const destination='2099-01-26';
  const copy=call('acquire',{date:destination,copy:{date,version:confirmed.version}});
  assert.equal(copy.weekLinked,undefined);
  assert.throws(()=>read({date:destination}),{status:409});
  assert.deepEqual(rows().filter(row=>row.content.includes('"weekBasis"')).map(row=>[row.day,row.version]),[[date,0]]);
  assert.equal(read({version:confirmed.version}).planVersion,confirmed.version);
});

test('Legacy plans without private membership, and a replaced teacher with the same name, never export by name',t=>{
  for (const change of [
    "json_remove(content,'$.members')",
    "json_set(content,'$.members[0].id','private_unknown')",
    "json_set(content,'$.staff[1].name','ａｌｅｘ')",
  ]) {
    const {start,read,db}=school(t);
    start();
    db.exec('UPDATE stapler_chunks SET content='+change+' WHERE version=0');
    assert.throws(()=>read(),{status:409});
  }
});

test('A starting roster outside the selected import cannot be mistaken for added workbook teachers',t=>{
  const {start,read}=school(t,{working:[original,person('private_C','Casey')]});
  start();
  assert.throws(()=>read(),/teacher|staff/i);
});

test('Broken dated evidence cannot substitute the working day, guess names or expose a private teacher ID',t=>{
  for (const change of [
    "json_remove(content,'$.days[0]')",
    "json_remove(content,'$.names[0]')",
    "json_set(content,'$.names[1]','')",
  ]) {
    const {start,read,db}=school(t);
    start();
    db.exec('UPDATE roster_baseline_parts SET content='+change);
    assert.throws(()=>read(),{status:409});
  }
  const {start,read,db}=school(t,{working:[original]});
  start();
  db.exec("UPDATE stapler_chunks SET content=json_set(content,'$.members[0].alias','private_B','$.staff[0].id','private_B') WHERE version=0");
  assert.throws(()=>read(),{status:409});
});
