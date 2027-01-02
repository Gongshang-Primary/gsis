import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSchool, date, sunday, admin, provider, duty, colleague } from './roster-default-school.mjs';
import { updateChoice } from '../public/roster-tools.js';
import { schedule } from '../public/suite-roster-policy.js';

const staff=day=>day.staff.find(p=>p.id===provider);
const chosen=day=>day.assignments.map(a=>[a.staffId,a.origin]);

for(const [title,user,mode,override] of [
  ['explicit P2 control',admin,'auto','2'],
  ['regular default',admin,'auto'],
  ['duty officer default',duty,'fill-only'],
]) test('Auto Relief with '+title+' persists only the decision and reopens for publication',t=>{
  const f=defaultSchool(t);
  if(override) f.approve(override);
  const before=f.read().days[date];
  assert.equal(staff(before).available,override || '');
  f.allocate(user,mode);
  const day=f.read().days[date];
  assert.deepEqual(chosen(day),[[provider,'automatic']]);
  assert.deepEqual(day.staff,before.staff);
  assert.ok(!Object.hasOwn(day,'reliefDefaults'));
  assert.deepEqual(schedule(day).assignments.map(a=>a.period),[2]);
  assert.deepEqual(f.state(duty).data.days[date].assignments,day.assignments);
  assert.equal(f.read().runs.length,1);
  f.edit(next=>{next.absences[0].note='Private reason for review';});
  f.publish();
  const published=f.read().published[date];
  assert.deepEqual(published.map(r=>[r.coverStaffId,r.period]),[[provider,2]]);
  assert.deepEqual(f.read().days[date].staff,before.staff);
  assert.doesNotMatch(JSON.stringify(f.state(colleague).allocationLogs),/Private reason for review/);
});

for(const [target,slot,override] of [[sunday,'16:00','2'],[sunday,'16:00'],[date,'06:29']])
  test('Scheduled '+slot+' '+(override?'explicit':'default')+' uses the same gap and never seeds hours',t=>{
    const f=defaultSchool(t);
    if(override) f.approve(override);
    const before=f.read();
    assert.equal(f.wake(target,slot),true);
    assert.equal(f.wake(target,slot),false);
    const after=f.read(),day=after.days[date];
    assert.deepEqual(chosen(day),[[provider,'automatic']]);
    assert.deepEqual(day.staff,before.days[date].staff);
    assert.ok(!Object.hasOwn(day,'reliefDefaults'));
    assert.deepEqual(after.published,before.published);
    assert.deepEqual(after.archive,before.archive);
    assert.equal(after.runs.length,1);
    assert.deepEqual(f.state().data.days[date].assignments,day.assignments);
  });

test('A timetable gap is eligible for admin and SMC but a lesson still blocks its actual period',t=>{
  const f=defaultSchool(t);
  assert.deepEqual(f.capacity().green,[provider]);
  assert.deepEqual(f.capacity(duty).green,[provider]);
  assert.ok(!f.capacity(admin,3).green.includes(provider));
});

for(const [title,options,change] of [
  ['explicit NONE',{},f=>f.approve('NONE')],
  ['approved periods outside P2',{},f=>f.approve('1,4')],
  ['manual hours outside P2',{},f=>f.edit(day=>{staff(day).available='4';})],
  ['unactivated ad hoc',{busy:null},f=>f.edit(day=>Object.assign(staff(day),{baseline:false,group:'Daily ad hoc'}))],
  ['applied R with missing identity',{},f=>{f.plan.teachers[1].staffId='replacement';f.deploy();}],
  ['dated entry without a saved baseline',{},f=>f.sql.exec('DELETE FROM roster_baselines')],
  ['a reported absence during a timetable gap',{},f=>assert.deepEqual(f.report().rows[0].periods,[2])],
  ['a started period',{},f=>f.edit(day=>{day.started='2';})],
  ['zero R',{},f=>f.edit(day=>{staff(day).quota='0';})],
  ['unknown R',{},f=>f.edit(day=>{staff(day).quota='';})],
  ['existing lesson',{busy:2}],
  ['current employment rule',{},f=>f.edit(day=>{day.policy.employmentRestrictedPeriods.EO=[2];})],
  ['current Contacts inactive override',{},f=>f.sql.exec(
    "UPDATE contact_profiles SET data=json_set(data,'$.contactsOverride.edition',1,'$.contactsOverride.status','Inactive') WHERE staff=?",provider)],
  ['outside original import, added by Apply R',{listed:false}],
  ['a second active class after STAPLER Apply',{stapler:true,busy:2}],
  ['FAJT restricted P13',{employment:'FAJT',required:13}],
  ['SRE restricted P13',{employment:'SRE',required:13}],
]) test(title+' excludes automatic cover despite a linked provider and an open demand',t=>{
  const f=defaultSchool(t,options);
  change?.(f);
  const before=f.read().days[date];
  assert.equal(schedule(before).demands.length,1);
  assert.deepEqual(f.capacity().green,[]);
  f.allocate();
  assert.deepEqual(chosen(f.read().days[date]),[]);
  assert.equal(f.wake(),true);
  assert.deepEqual(chosen(f.read().days[date]),[]);
  assert.deepEqual(f.read().days[date].staff,before.staff);
});

test('Listed staff remain eligible on their day with no lessons',t=>{
  const f=defaultSchool(t,{busy:null});
  assert.deepEqual(f.capacity().green,[provider]);
  assert.equal(f.wake(),true);
  assert.deepEqual(chosen(f.read().days[date]),[[provider,'automatic']]);
});

for(const explicit of [true,false]) test('Pending then accepted peer arrangement '+(explicit?'explicit':'default'),t=>{
  const f=defaultSchool(t);
  if(explicit) f.approve('2');
  const ctx=f.state({role:'user',email:'absent@gsps.edu.sg'});
  const [block]=ctx.exchange[date].blocks;
  assert.deepEqual(block.choices.map(p=>p.id),[provider]);
  f.send({lessonAction:{action:'ask',date,id:block.id,recipientId:provider}},ctx);
  const request=f.state(colleague).exchange[date].requests[0];
  assert.equal(request.status,'pending');
  assert.equal(f.capacity().exclusions['peer-reserved'],1);
  assert.equal(f.wake(),true);
  assert.deepEqual(chosen(f.read().days[date]),[]);
  f.send({lessonAction:{action:'accept',date,id:request.id}},f.state(colleague));
  assert.deepEqual(chosen(f.read().days[date]),[[provider,'peer']]);
  f.allocate();
  assert.deepEqual(chosen(f.read().days[date]),[[provider,'peer']]);
});

for(const explicit of [true,false]) test('Manual cover survives automatic rerun '+(explicit?'explicit':'default'),t=>{
  const f=defaultSchool(t);
  if(explicit) f.approve('2');
  f.edit(day=>updateChoice(day,schedule(day).demands[0].id,provider,'Use same subject','assign'));
  const before=f.read().days[date];
  assert.deepEqual(chosen(before),[[provider,'manual']]);
  f.allocate();
  assert.deepEqual(f.read().days[date].assignments,before.assignments);
});

for(const employment of ['FAJT','SRE']) test(employment+' with published teaching follows configured period exceptions',t=>{
  const f=defaultSchool(t,{employment});
  assert.equal(staff(f.read().days[date]).group,employment);
  assert.deepEqual(f.capacity().green,[provider]);
  assert.ok(!f.capacity(admin,13).green.includes(provider));
  f.edit(day=>{day.policy.employmentRestrictedPeriods[employment]=[2];});
  assert.deepEqual(f.capacity().green,[]);
  assert.ok(f.capacity(admin,13).green.includes(provider));
  f.allocate();
  assert.deepEqual(chosen(f.read().days[date]),[]);
  assert.equal(f.wake(),true);
  assert.deepEqual(chosen(f.read().days[date]),[]);
});

for(const explicit of [true,false]) test('Applied STAPLER day without a prior baseline '+(explicit?'explicit':'default'),t=>{
  const f=defaultSchool(t,{stapler:true});
  if (explicit) f.approve('2');
  const before=f.read().days[date];
  assert.equal(before.staplerDate,date);
  assert.deepEqual(f.capacity().green,[provider]);
  assert.equal(f.wake(),true);
  const day=f.read().days[date];
  assert.deepEqual(chosen(day),[[provider,'automatic']]);
  assert.deepEqual(day.staff,before.staff);
});
test('Only authorised duty dates receive transient evidence and gaps stay unconfirmed for meetings',t=>{
  const f=defaultSchool(t);
  assert.deepEqual(f.state(admin).reliefDefaults,f.state(duty).reliefDefaults);
  assert.equal(f.state(colleague).reliefDefaults,undefined);
  assert.equal(f.read().days[date].reliefDefaults,undefined);
  const view=f.suite.run('roster','timetable',colleague,{expectedActor:colleague.email,date,meeting:true});
  const id=view.day.staff.find(p=>p.name==='Teacher B').id;
  assert.deepEqual(view.meeting[id],{busy:[],free:[]});
  assert.ok(!JSON.stringify(view).includes('reliefDefaults'));
});

test('a client projection cannot turn an unlisted teacher into a new manual choice',t=>{
  const f=defaultSchool(t,{listed:false});
  assert.throws(()=>f.edit(day=>{
    day.reliefDefaults=[{id:provider,group:'EO'}];
    updateChoice(day,schedule(day).demands[0].id,provider,'Same level','assign');
  }),/eligible for relief/);
  assert.deepEqual(f.read().days[date].assignments,[]);
});

test('a later lost link keeps an earlier duty readable, but blocks new publication',t=>{
  const f=defaultSchool(t);
  f.allocate();
  f.plan.teachers[1].staffId='different';
  f.deploy();
  const before=f.read().days[date];
  assert.deepEqual(chosen(before),[[provider,'automatic']]);
  assert.equal(schedule(before).assignments[0].period,2);
  f.edit(day=>{day.absences[0].note='Updated detail';});
  assert.throws(()=>f.publish(),/eligible for relief/);
  assert.deepEqual(chosen(f.read().days[date]),[[provider,'automatic']]);
});

for(const [name,change] of [
  ['missing contact',f=>f.sql.exec('DELETE FROM contact_profiles WHERE staff=?',provider)],
  ['duplicate login',f=>f.sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?)",colleague.email)],
  ['changed teacher group',f=>f.edit(day=>{staff(day).group='BT';})],
  ['inactive staff',f=>f.edit(day=>{staff(day).active=false;})],
  ['closed date',f=>f.edit(day=>{day.schoolDay=false;})],
  ['unverified school day',f=>f.edit(day=>{day.verified=false;})],
  ['pruned date',f=>f.sql.exec('UPDATE roster_baseline_versions SET pruned=1')],
  ['missing source',f=>f.sql.exec('DELETE FROM roster_baseline_parts')],
  ['restricted appointment',f=>{f.plan.teachers[1].role='SL';f.deploy();}],
  ['inactive edition',f=>{f.plan.teachers[1].status='Inactive';f.deploy();}],
  ['two Deploy rows',f=>{f.plan.teachers.push({...f.plan.teachers[1],id:'third'});f.deploy();}],
]) test(name+' does not authorise a policy default',t=>{
  const f=defaultSchool(t);
  change(f);
  assert.ok(!f.state().reliefDefaults?.[date]?.some(row=>row.id===provider));
  assert.ok(!f.capacity().green.includes(provider));
});

test('the configured empty restriction list permits an otherwise eligible FAJT gap',t=>{
  const f=defaultSchool(t,{employment:'FAJT',required:13});
  f.edit(day=>{day.policy.employmentRestrictedPeriods.FAJT=[];});
  assert.deepEqual(f.capacity().green,[provider]);
  f.allocate();
  assert.deepEqual(chosen(f.read().days[date]),[[provider,'automatic']]);
});

test('a period zero override is one period and cannot be silently cleared',async t=>{
  const {staffPeriods}=await import('../public/roster-working-periods.js');
  const f=defaultSchool(t);
  f.approve('0');
  const before=staff(f.read().days[date]);
  assert.equal(before.available,'0');
  assert.deepEqual(f.capacity().green,[]);
  assert.ok(f.capacity(admin,0).green.includes(provider));
  assert.throws(()=>staffPeriods({...before,available:''},before,date),/DEFAULT/);
  f.edit(day=>{
    const person=staff(day);
    person.available='DEFAULT';
    staffPeriods(person,before,date);
  });
  assert.deepEqual(f.capacity().green,[provider]);
});
test('whole review and single date evidence agree for reuse, pruned and missing days',async t=>{
  const {school}=await import('./staff-baseline-school.mjs');
  const {reviewImports}=await import('../server/roster-baselines.mjs');
  const {staffBaseline}=await import('../server/roster-staff-baseline.mjs');
  const {sql}=school(t,{meeting:true});
  const [item]=sql.exec('SELECT id,sources FROM roster_baselines');
  const dates=new Set(JSON.parse(item.sources).map(s=>s.date));
  dates.add('2027-02-01');
  dates.add('2027-02-02');
  sql.exec("INSERT INTO roster_baseline_reuse VALUES('2027-02-01',?,'2027-01-04','batch')",item.id);
  function verify() {
    const review=reviewImports(sql,dates);
    for(const key of dates) assert.deepEqual(staffBaseline(sql,key,false,review.get(key))?.day,staffBaseline(sql,key)?.day,key);
  }
  verify();
  sql.exec("UPDATE roster_baseline_versions SET start='2027-01-05'");
  verify();
  sql.exec('UPDATE roster_baseline_versions SET pruned=1');
  verify();
  sql.exec('UPDATE roster_baseline_versions SET pruned=0');
  sql.exec("UPDATE roster_baseline_parts SET content=json_remove(content,'$.days[2].lessons[0].teachers')");
  verify();
});
for (const employment of ['SRE','FAJT']) test('a stale weekly balance cannot supply missing '+employment+' workload evidence',t=>{
  const f=defaultSchool(t,{employment});
  if(employment==='SRE') f.plan.ip.assignments=f.plan.ip.assignments.slice(0,1);
  else f.plan.loads=[];
  f.deploy();
  assert.ok(Number(staff(f.read().days[date]).quota)>0);
  assert.deepEqual(f.capacity().green,[]);
  assert.equal(f.wake(),true);
  assert.deepEqual(chosen(f.read().days[date]),[]);
});
for (const explicit of [false,true]) test('both employment tags apply even with explicit hours '+explicit,t=>{
  const f=defaultSchool(t,{employment:'FAJT'});
  if(explicit) f.approve('2');
  f.edit(day=>{day.policy.employmentRestrictedPeriods.SRE=[2];});
  f.plan.teachers[1].employmentIds='special,extra';
  f.plan.groups.push({id:'extra',short:'SRE',employment:true});
  f.deploy();
  const before=staff(f.read().days[date]);
  assert.deepEqual(f.capacity().green,[]);
  assert.equal(f.wake(),true);
  assert.deepEqual(chosen(f.read().days[date]),[]);
  assert.deepEqual(staff(f.read().days[date]),before);
});
test('an explicit period override cannot revive missing SRE workload evidence',t=>{
  const f=defaultSchool(t,{employment:'SRE'});
  f.approve('2');
  f.plan.ip.assignments=f.plan.ip.assignments.slice(0,1);
  f.deploy();
  assert.deepEqual(f.capacity().green,[]);
  assert.equal(f.wake(),true);
  assert.deepEqual(chosen(f.read().days[date]),[]);
  assert.equal(staff(f.read().days[date]).available,'2');
});

for(const manual of [false,true]) test('a newly calculated zero distinguishes saved R from a manual adjustment '+manual,t=>{
  const f=defaultSchool(t);
  const original=staff(f.read().days[date]);
  assert.equal(original.calculatedR,true);
  f.plan.loads[0].EL='100';
  f.deploy();
  assert.deepEqual(f.capacity().green,[]);
  f.edit(day=>{delete staff(day).calculatedR;});
  assert.equal(staff(f.read().days[date]).calculatedR,true);
  if(manual) f.edit(day=>{staff(day).quota='1';});
  assert.deepEqual(f.capacity().green,manual?[provider]:[]);
  assert.equal(f.wake(),true);
  const after=f.read().days[date];
  assert.deepEqual(chosen(after),manual?[[provider,'automatic']]:[]);
  assert.equal(staff(after).quota,manual?'1':original.quota);
});
