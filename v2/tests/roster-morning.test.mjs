import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { emptyDay, schedule } from '../public/suite-roster-policy.js';
import { rebaseChoice } from '../public/roster-live.js';
import { updateChoice } from '../public/roster-tools.js';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { scheduledWake, draftWindow, nextDraftAlarm } from '../server/suite-roster-scheduler.mjs';

const date = '2099-01-05';
const actor = (id,role='user') => ({email:id+'@gsps.edu.sg',role});
const admin=actor('admin','admin'), duty=actor('duty');
const morning = (time,d=date) => Date.parse(d+'T'+time+'+08:00');

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = {exec(query,...params) {
    const rows = db.prepare(query).all(...params);
    rows.toArray = () => rows.slice();
    return rows;
  }};
  const suite = new Suite(sql, {ADMIN_EMAILS:'admin@gsps.edu.sg,second@gsps.edu.sg'});
  db.exec("CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT); INSERT INTO suite_documents VALUES ('roster',0,'{}')");
  const day = emptyDay(date);
  day.staff = ['A','B','C'].map(id=>({id,name:'Staff '+id,group:'EO',available:'1-12',quota:'5'}));
  day.lessons = [{id:'lesson',className:'1A',subject:'Math',periods:'2-4',teachers:['A']}];
  day.absences = [{id:'out',staff:'A',periods:'2-4'}];
  writeRoster(sql,{days:{[date]:day},onDuty:{[date]:[duty.email]}});
  const storage = {sql,transactionSync(fn) {
    db.exec('BEGIN');
    try { const result=fn(); db.exec('COMMIT'); return result; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }};
  const command=(user,action,body)=>storage.transactionSync(()=>suite.run('roster',action,user,
    body && {expectedActor:user.email,...body}));
  const save=(user,data,revision=0)=>command(user,'save',{data,revision});
  return {sql,db,storage,command,save,day};
}

test('180 independent writers share a base. Exact retries retain one receipt each and stale edits fail',t=>{
  const {sql,command,db}=fixture(t);
  const entries = Array.from({length:180},(_,i)=>[actor('t'+i),{
    requestId:crypto.randomUUID(),revision:0,absenceEntry:{alias:'t'+i,date,periods:[3]},
  }]);
  const results=entries.map(([u,body])=>command(u,'report',body));
  assert.ok(results.every((r,i)=>r.applied===i+1 && r.rows.length===1 && r.rows[0].email===entries[i][0].email));
  entries.reverse().forEach(([u,body],i)=>assert.equal(command(u,'report',body).applied,180-i));
  assert.equal(readRoster(sql).absenceCalendar.length,180);
  assert.equal(sql.exec('SELECT count(*) AS n FROM suite_history')[0].n,180);
  const [user,body]=entries[0];
  assert.throws(()=>command(user,'report',{...body,absenceEntry:{...body.absenceEntry,periods:[4]}}),{status:409});
  assert.throws(()=>command(entries[1][0],'report',body));
  assert.throws(()=>command(user,'report',{...body,expectedActor:admin.email}),{status:403});
  const before=results.at(-1).rows[0];
  const edit={requestId:crypto.randomUUID(),revision:180,before,absenceEntry:{...body.absenceEntry,id:before.id,periods:[5]}};
  assert.equal(command(user,'report',edit).applied,181);
  assert.throws(()=>command(user,'report',{...edit,requestId:crypto.randomUUID()}),{status:409});
  const current=command(user,'report',edit).rows[0];
  db.exec("CREATE TRIGGER interrupt BEFORE INSERT ON roster_report_receipts BEGIN SELECT RAISE(ABORT, 'interruption'); END");
  assert.throws(()=>command(user,'report',{...edit,before:current,requestId:crypto.randomUUID(),
    absenceEntry:{id:current.id,cancel:true}}),/interruption/);
  assert.deepEqual(command(user,'state').data.absenceCalendar,[current]);
  assert.equal(command(admin,'health').revision,181);
  assert.equal(command(admin,'health').receipts,181);
});

test('Officers can merge different choices. A changed cell, assignment to the same teacher or timetable stops the merge',t=>{
  const {command,save,day}=fixture(t);
  const base=command(duty,'state').data;
  const [one,two]=schedule(day).demands.map(d=>d.id);
  const select=(id,staff)=>{
    const next=structuredClone(base);
    updateChoice(next.days[date],id,staff,'','assign');
    return next;
  };
  const mine=select(one,'B');
  const fresh=save(duty,select(two,'C')).data;
  const merge=other=>rebaseChoice(base,mine,other,{date,id:one});
  assert.equal(merge(select(one,'C')),null);
  assert.equal(merge(select(two,'B')),null);
  const changed=structuredClone(fresh);
  changed.days[date].lessons[0].venue='Room';
  assert.equal(merge(changed),null);
  assert.throws(()=>save(duty,mine),{status:409});
  const withBoth=save(duty,merge(fresh),1);
  assert.deepEqual(withBoth.data.days[date].assignments.map(a=>a.staffId).sort(),['B','C']);
  assert.equal(withBoth.revision,2);
});

test('Only administrators can edit the opening balance, even through a bulk staff change',t=>{
  const {command,save}=fixture(t);
  const data=command(duty,'state').data;
  for (const field of ['given','entitlement','annual']) {
    const attempt=structuredClone(data);
    attempt.days[date].staff[1][field]='15';
    assert.throws(()=>save(duty,attempt),/opening balances/);
  }
  data.days[date].staff[1].quota='1';
  assert.equal(save(duty,data).revision,1);
  const all=command(admin,'state').data;
  all.days[date].staff[1].given='9';
  assert.equal(save(admin,all,1).revision,2);
  const next=command(duty,'state').data;
  next.days[date].staff.splice(1,1);
  assert.throws(()=>save(duty,next,2),/opening balances/);
});

test('Singapore draft slots target tomorrow from 16:00 and stop at 06:30, including late and duplicate wakes',t=>{
  const {storage,sql,command}=fixture(t);
  const eve=morning('16:00','2099-01-04');
  assert.equal(draftWindow(eve-1),null);
  assert.equal(draftWindow(eve).date,date);
  assert.equal(nextDraftAlarm(sql,eve),eve+30*60000);
  assert.ok(scheduledWake(storage,eve+16000));
  assert.equal(scheduledWake(storage,eve+100000),false);
  assert.equal(scheduledWake(storage,morning('05:50')),false);
  assert.equal(nextDraftAlarm(sql,morning('05:30')),morning('05:45'));
  assert.equal(nextDraftAlarm(sql,morning('05:45')),morning('06:00'));
  assert.equal(nextDraftAlarm(sql,morning('06:00')),morning('06:15'));
  assert.equal(nextDraftAlarm(sql,morning('06:15')),morning('06:29'));
  assert.ok(scheduledWake(storage,morning('06:29:59')));
  assert.equal(draftWindow(morning('06:30')),null);
  const health=command(admin,'health');
  assert.equal(health.slots.length,3);
  assert.equal(health.revision,2);
  assert.ok(health.bytes>0);
  assert.deepEqual(health.slots.map(r=>r.outcome),['draft','no gaps','draft']);
  assert.doesNotMatch(JSON.stringify(health),/gsps|Staff |1A|Math/);
  assert.throws(()=>command(duty,'health'),{status:403});
  assert.deepEqual(readRoster(sql).published,{});
});

test('A failed alarm rolls back the draft, records a single failure and leaves the next slot usable',t=>{
  const {storage,db,sql,command}=fixture(t);
  db.exec("CREATE TRIGGER fail_run BEFORE INSERT ON suite_history BEGIN SELECT RAISE(ABORT,'stop'); END");
  assert.equal(scheduledWake(storage,morning('05:45')),false);
  assert.equal(command(admin,'health').slots[0].outcome,'failed');
  assert.equal(readRoster(sql).runs.length,0);
  assert.equal(readRoster(sql).days[date].assignments.length,0);
  db.exec('DROP TRIGGER fail_run');
  assert.equal(scheduledWake(storage,morning('05:46')),false);
  assert.equal(scheduledWake(storage,morning('06:00')),true);
  assert.equal(command(admin,'health').revision,1);
});

test('aSc import is bound to an unused date and the reviewed Deploy plan. Wrong roles, stale plans and forged identities fail',t=>{
  const {sql,save,command}=fixture(t);
  const target='2099-01-06';
  const plan={name:'Fixture',revision:7,teachers:[{id:'t1',staffId:'staffA',ttbName:'Source',status:'Deploy'}]};
  sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(plan));
  const input={date:target,week:'even',staffIds:['staffA'],lessons:[
    {id:'asc_0_1',className:'1A',subject:'Math',periods:'1-2',teachers:['staffA']},
  ]};
  const data={importBaseline:input,deployRevision:7};
  assert.throws(()=>save(duty,data),{status:403});
  assert.throws(()=>save(admin,{...data,deployRevision:6}),{status:409});
  assert.throws(()=>save(admin,{...data,importBaseline:{...input,staffIds:['forged']}}),/published Deploy/);
  const result=save(admin,data);
  assert.equal(result.data.days[target].staff[0].name,'Source');
  assert.equal(result.data.days[target].staff[0].quota,'');
  assert.deepEqual(result.data.published,{});
  assert.throws(()=>save(admin,data,1),/unused date/);
  assert.equal(command(admin,'state').history[0].action,'Imported aSc timetable '+target+' · even');
});

test('A lesson becomes fixed at its exact Singapore start even when the manual exclusion list omits it',async t=>{
  const { freezeStarted,run }=await import('../public/suite-roster-policy.js');
  const {day}=fixture(t);
  const starts={2:'08:10',3:'08:45',4:'09:10'};
  day.started='8';
  const [d]=schedule(day).demands;
  day.assignments=[{demandId:d.id,staffId:'C',origin:'automatic',marker:'existing'}];
  assert.equal(freezeStarted(day,starts,morning('08:09:59')).started,'8');
  const locked=freezeStarted(day,starts,morning('08:10:00'));
  assert.equal(locked.started,'2,8');
  const output=run(locked,'r','auto',new Date(morning('08:10')).toISOString());
  assert.equal(output.day.assignments.find(a=>a.demandId===d.id).marker,'existing');
  assert.equal(day.started,'8');
});
