import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {stapler} from '../server/roster-stapler.mjs';
import {rememberBaseline} from '../server/roster-baselines.mjs';
import {readRoster,writeRoster} from '../server/suite-roster-storage.mjs';
import {setupOptions} from '../server/wa-settings.mjs';
import {emptyDay} from '../public/suite-roster-policy.js';
import {dayLoads,projectedLoad} from '../public/stapler-workload.js';
import {reviseCover} from '../public/stapler-review.js';

const odd='2099-01-05', even='2099-01-12';
const user=(name,role='user')=>({email:name+'@gsps.edu.sg',role});
const admin=user('admin','admin'), duty=user('duty'), all=user('all'), author=user('staff');
const now=Date.parse('2099-01-02T10:00:00+08:00');
const first='private_A', second='private_B';
const lesson=(id,subject,periods,teacher=first)=>({id,subject,periods,teachers:[teacher],className:'1A',venue:'Room'});

function fixture(t,{skip,unknown,withoutDeploy=false}={}) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(q,...values) {
    const rows=db.prepare(q).all(...values);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  setupOptions(sql);
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE module_members(module TEXT,email TEXT,role TEXT);');
  sql.exec("INSERT INTO module_members VALUES('roster',?,'admin')",admin.email);
  const deploy={
    teachers:[{id:'t1',staffId:first,status:'Deploy',ttbName:'Alex',employmentIds:'ut'},
      {id:'t2',staffId:second,status:'Deploy',ttbName:'Kim',employmentIds:'pt'}],
    groups:[{id:'ut',short:'UT',employment:true},{id:'pt',short:'4/5',employment:true}],
    subjects:[{id:'math',short:'NUM'},{id:'pd',short:'PD'},{id:'ft',short:'FT'}],
    offloads:[{targets:'g:ut',rate:'',cap:'12'},{targets:'g:pt',rate:'',cap:'10'}],
    ip:{assignments:[{teacherId:'t1',subjectId:'math',weeklyPeriods:8},{teacherId:'t2',subjectId:'ft',weeklyPeriods:5}]},
    plts:[{id:'group'}],placements:{plts:{group:{members:['t1']}}},
    safety:[{teachers:{first:'t1'}}],
  };
  if (!withoutDeploy) sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(deploy));
  const days={},onDuty={},sources=[];
  for (const monday of [odd,even]) for (let n=0;n<5;n++) {
    const date=new Date(Date.parse(monday)+n*86400000).toISOString().slice(0,10);
    if (date===skip) continue;
    const week=monday===odd?'odd':'even';
    onDuty[date]=[all.email,...(date===odd?[duty.email]:[])];
    const lessons=[lesson('num',date===unknown?'Unlisted':'NUM',week==='odd'?'1-2':'1'),lesson('ft','FT','1',second)];
    if (!n) lessons.push(lesson('pd','TTT','3-4'),lesson('guard','DUTY','5'),lesson('training','PD','4',second));
    days[date]={...emptyDay(date),staff:[{id:first,name:'Alex',group:'UT',baseline:true},{id:second,name:'Kim',group:'4/5',baseline:true}],lessons};
    sources.push({date,week});
  }
  rememberBaseline(sql,admin,{date:odd,through:sources.at(-1).date,week:'odd',staffIds:[first,second],days:sources},days);
  writeRoster(sql,{days,onDuty,runs:[],archive:[],published:{}});
  const call=(person,date,action='read',extra={})=>stapler(sql,person,{date,action,...extra},1,now);
  const acquire=(date=odd,person=admin)=>call(person,date,'acquire',{copyLessons:true,version:0,revision:1});
  return {sql,deploy,call,acquire};
}

function estimate(plan,lessons=plan.lessons,name='Alex') {
  const {categories,staff}=plan.weeklyLoad;
  const alias=plan.staff.find(p=>p.name===name).id;
  const person=staff.find(p=>p.alias===alias);
  return projectedLoad(person,dayLoads(lessons,new Map(categories)).get(alias));
}

test('Selected odd and even loads use the complete import, printed reservations and current draft',t=>{
  const f=fixture(t);
  const a=f.acquire(), b=f.acquire(even);
  assert.equal(a.weeklyLoad.week,'odd');
  assert.equal(b.weeklyLoad.week,'even');
  assert.deepEqual(estimate(a),{total:13,exceeded:true});
  assert.deepEqual(estimate(b),{total:8,exceeded:false});
  assert.deepEqual(estimate(a,a.lessons,'Kim'),{total:5,exceeded:false});
  const parked=a.lessons.map(r=>r.subject==='NUM'?{...r,pit:true,periods:''}:r);
  assert.deepEqual(estimate(a,parked),{total:11,exceeded:false});
  const fewer=a.lessons.filter(r=>!['TTT','DUTY'].includes(r.subject));
  assert.equal(estimate(a,fewer).total,13);
  const id=a.staff[0].id;
  assert.equal(estimate(a,[...a.lessons,lesson('more','PD','7',id)]).total,14);
  const skipped=[{suspended:true},{mat:'teacher'},{recess:true}].map((flags,i)=>({...lesson('m'+i,'NUM','7',id),...flags}));
  assert.equal(estimate(a,[...a.lessons,...skipped]).total,13);
  assert.match(estimate(a,[...a.lessons,lesson('more','EL','1',id)]).reason,/Overlapping/);
  assert.match(estimate(a,[...a.lessons,lesson('more','RESEARCH','7',id)]).reason,/classification/);
  const saved=f.call(admin,odd,'save',{version:0,token:a.token,lessons:a.lessons});
  assert.equal(f.call(admin,odd,'confirm',{version:saved.version,token:a.token}).confirmedVersion,2);
  assert.doesNotMatch(JSON.stringify(f.sql.exec('SELECT content FROM stapler_chunks')),/weeklyLoad|otherDays|remaining/);
});

test('Only a manager with the entire week can review caps and guest teachers have no evidence',t=>{
  const f=fixture(t), plan=f.acquire(odd,all);
  assert.equal(estimate(plan).total,13);
  assert.doesNotMatch(JSON.stringify(plan.weeklyLoad),/private_|Alex|Kim|Room|@|1A/);
  const one=f.call(duty,odd);
  assert.equal(one.canApply,true);
  assert.match(one.weeklyLoad.reason,/all five/);
  assert.equal(one.weeklyLoad.staff,undefined);
  assert.equal(f.call(author,odd).weeklyLoad,undefined);
  const request=f.call(author,odd,'request',{sponsor:all.email}).requests[0];
  f.call(all,odd,'decide',{id:request.id,decision:'approve'});
  const approved=f.call(author,odd);
  assert.equal(approved.canEdit,true);
  assert.equal(approved.weeklyLoad,undefined);
  const added=f.call(all,odd,'configure',{version:0,token:plan.token,teacher:'Visiting'});
  const guest=added.staff.find(p=>p.guest);
  assert.ok(guest);
  assert.ok(!JSON.stringify(added.weeklyLoad).includes(guest.id));
});

test('Missing weekday, published cap, unclassified activity and damaged sources report unavailable',t=>{
  for (const options of [{skip:'2099-01-08'},{withoutDeploy:true}]) {
    const result=fixture(t,options).acquire().weeklyLoad;
    assert.ok(result.reason);
    assert.equal(result.staff,undefined);
  }
  const f=fixture(t,{unknown:'2099-01-08'});
  const plan=f.acquire();
  assert.match(estimate(plan).reason,/classification/);
  assert.equal(estimate(plan).total,undefined);
  assert.equal(estimate(plan,plan.lessons,'Kim').total,5);
  f.sql.exec('DELETE FROM roster_baseline_parts');
  const saved=f.call(admin,odd,'save',{version:0,token:plan.token,lessons:plan.lessons});
  assert.equal(saved.version,1);
  assert.ok(saved.weeklyLoad.reason);
  assert.equal(saved.weeklyLoad.staff,undefined);
});

test('The selected weekday replaces its own baseline and refreshed Deploy settings control the cap',t=>{
  const f=fixture(t);
  const wednesday='2099-01-07';
  const opened=f.acquire(wednesday);
  assert.equal(estimate(opened).total,13);
  assert.equal(estimate(opened,opened.lessons.filter(r=>r.subject!=='NUM')).total,11);
  const publish=()=>f.sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(f.deploy));
  f.deploy.offloads[0].cap='13.5';
  publish();
  assert.deepEqual(estimate(f.call(admin,wednesday)),{total:13,exceeded:false});
  f.deploy.offloads[0].cap='';
  publish();
  assert.match(estimate(f.call(admin,wednesday)).reason,/Deploy/);
  f.deploy.teachers.push({...f.deploy.teachers[1],id:'duplicate'});
  publish();
  const duplicate=f.call(admin,wednesday);
  assert.match(estimate(duplicate,duplicate.lessons,'Kim').reason,/Deploy/);
});

test('A Thursday duty loss restricts the weekly check on renewal without revoking the Monday lock',t=>{
  const f=fixture(t), opened=f.acquire(odd,all);
  assert.equal(estimate(opened).total,13);
  const data=readRoster(f.sql);
  delete data.onDuty['2099-01-08'];
  writeRoster(f.sql,data);
  const renewal=f.call(all,odd,'renew',{token:opened.token});
  assert.equal(renewal.canApply,true);
  assert.equal(renewal.lock.owner,all.email);
  assert.match(renewal.weeklyLoad.reason,/all five/);
  assert.equal(renewal.weeklyLoad.staff,undefined);
});

test('Linked relief stays separate until converted to regular teaching, including a mixed team',t=>{
  const f=fixture(t), plan=f.acquire();
  const [alex,kim]=plan.staff.map(p=>p.id);
  const cover={...lesson('linked','NUM','6-11',kim),coverFor:[alex]};
  const rows=[...plan.lessons,cover];
  assert.deepEqual(estimate(plan,rows,'Kim'),{total:5,exceeded:false});
  const converted=reviseCover(rows,[{row:cover,index:0,choice:'convert'}]);
  assert.deepEqual(estimate(plan,converted,'Kim'),{total:11,exceeded:true});
  const mixed={...cover,teachers:[alex,kim],coverFor:[alex,'third']};
  assert.equal(estimate(plan,[...plan.lessons,mixed]).total,19);
  assert.equal(estimate(plan,[...plan.lessons,mixed],'Kim').total,5);
});
