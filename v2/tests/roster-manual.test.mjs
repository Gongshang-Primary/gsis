import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSchool, date, admin, duty, colleague, provider, absent } from './roster-default-school.mjs';
import { schedule } from '../public/suite-roster-policy.js';

function cell(t,options) {
  const school=defaultSchool(t,options);
  const day=()=>school.read().days[date];
  const ids=()=>schedule(day()).demands.map(row=>row.id);
  function select(action='assign',staffId=provider,demandId=ids()[0]) {
    return {manualCell:{date,demandId,id:crypto.randomUUID(),action,staffId}};
  }
  const save=(command,ctx=school.state(duty))=>school.send(command,ctx);
  const history=()=>school.sql.exec('SELECT * FROM roster_edits WHERE date=? ORDER BY revision',date)
    .map(row=>JSON.parse(row.detail));
  return {...school,day,ids,select,save,history};
}

for (const stapler of [false,true]) test('one completed duty edit and exact retry • '+(stapler?'STAPLER':'baseline'),t=>{
  const f=cell(t,{stapler});
  const original=f.state(duty), choice=f.select();
  const first=f.save(choice,original);
  assert.equal(first.revision,original.revision+1);
  assert.equal(first.manualReceipt.id,choice.manualCell.id);
  assert.equal(first.manualReceipt.actor,'duty');
  assert.equal(first.manualReceipt.action,'assign');
  assert.equal(first.manualReceipt.after.staffId,provider);
  assert.equal(first.manualReceipt.before,null);
  assert.ok(!first.data && !JSON.stringify(first).includes('@'));
  assert.equal(f.history().length,1);
  assert.match(f.history()[0].change,/R .*→/);
  assert.equal(f.day().assignments.length,1);
  const noChange=f.save(f.select());
  assert.equal(noChange.unchanged,true);
  assert.equal(noChange.revision,first.revision);
  assert.equal(f.history().length,1);
  assert.throws(()=>f.save(choice,f.state(admin)),/receipt|another edit/i);
  assert.throws(()=>f.save({...choice,manualCell:{...choice.manualCell,action:'combine'}},original),/receipt|another edit/i);
  const cleared=f.save(f.select('clear',null));
  const retry=f.save(choice,original);
  assert.equal(retry.replay,true);
  assert.deepEqual(retry.manualReceipt,first.manualReceipt);
  assert.equal(retry.revision,cleared.revision);
  assert.equal(f.history().length,2);
  assert.deepEqual(f.day().assignments,[]);
  assert.throws(()=>f.save(f.select(),original),/refresh|changed/i,'ABA at same cell');
  f.send({onDuty:{[date]:[colleague.email]}});
  assert.throws(()=>f.save(choice,original),/duty|access/i);
});

test('two officers can commit disjoint changes from the same revision',t=>{
  const f=cell(t,{required:'1-2'});
  const a=f.state(duty), b=f.state(admin);
  const [one,two]=f.ids();
  f.save(f.select('assign',provider,one),a);
  const latest=f.save(f.select('assign',provider,two),b);
  assert.equal(latest.revision,a.revision+2);
  assert.deepEqual(latest.changes.map(row=>row.demandId),[one,two]);
  assert.equal(f.day().assignments.length,2);
  f.edit(day=>{day.absences[0].note='private';});
  assert.throws(()=>f.save(f.select('clear',null),{...a,revision:latest.revision}),/refresh|changed/i);
  assert.equal(f.history().length,2);
});

test('zero R and configured daily and consecutive limits warn but manual cover survives publish',t=>{
  const f=cell(t);
  f.edit(day=>{
    const p=day.staff.find(row=>row.id===provider);
    p.quota='0';
    Object.assign(day.policy.layers[2],{maxTotal:1,maxConsecutive:1,maxRelief:1});
  });
  assert.ok(!f.capacity().green.includes(provider));
  const result=f.save(f.select());
  const {before,after,warnings}=result.manualReceipt.accounting[0];
  assert.equal(before.remaining,0);
  assert.equal(after.remaining,-1);
  assert.equal(after.consecutive,2);
  assert.equal(after.total,2);
  assert.deepEqual(warnings,['quota-exhausted','daily-total','consecutive']);
  f.allocate();
  assert.equal(f.day().assignments[0].origin,'smc');
  f.publish();
  assert.equal(f.read().published[date][0].coverStaffId,provider);
  assert.equal(f.history().filter(h=>h.heading).length,1);
});

test('authority, absence, occupied lesson, clock and protected cover remain hard stops',t=>{
  const f=cell(t,{busy:2});
  assert.throws(()=>f.save(f.select(),f.state(colleague)),/duty|access/i);
  assert.throws(()=>f.save(f.select('assign',absent)),/absent|unavailable/i);
  assert.throws(()=>f.save(f.select()),/booked|unavailable|occupied/i);
  const combined=f.save(f.select('combine'));
  assert.equal(combined.manualReceipt.after.charge,0);
  assert.equal(f.day().assignments[0].charge,0);
  const [r]=combined.manualReceipt.accounting;
  assert.equal(r.before.remaining,r.after.remaining);
  t.mock.timers.setTime(Date.parse(date+'T12:00:00+08:00'));
  assert.throws(()=>f.save(f.select('clear',null)),/started/i);
  assert.equal(f.history().length,1);
});

test('reported absence and mixed commands cannot change a cell or issue a receipt',t=>{
  const f=cell(t);
  f.report();
  const before=f.state(duty);
  assert.throws(()=>f.save(f.select(),before),/absent|absence|unavailable/i);
  assert.throws(()=>f.save({...f.select(),days:{}},before),/one|invalid/i);
  assert.equal(f.state().revision,before.revision);
  assert.deepEqual(f.history(),[]);
});

test('no cover and return to auto are distinct material decisions',t=>{
  const f=cell(t);
  f.save(f.select('skip',null));
  assert.deepEqual(f.day().manualNoCover,f.ids());
  const resumed=f.save(f.select('resume',null));
  assert.equal(resumed.manualReceipt.action,'resume');
  assert.deepEqual(f.day().manualNoCover,[]);
  assert.equal(f.history().length,2);
  f.allocate();
  assert.equal(f.day().assignments.length,1);
});
test('explicit manual overage survives rerun and publication while later Auto counts the commitment',t=>{
  const f=cell(t,{employment:'UT',weeklyCap:11,required:'1-3',busy:4});
  assert.equal(f.day().staff.find(p=>p.id===provider).actualWeeklyOccupied,10);
  f.save(f.select());
  const second=f.save(f.select('assign',provider,f.ids()[1]));
  const accounting=second.manualReceipt.accounting[0];
  assert.equal(accounting.after.weekly,12);
  assert.equal(accounting.after.limits.weekly,11);
  assert.ok(accounting.warnings.includes('employment-cap'));
  assert.equal(accounting.after.remaining,-1);
  f.allocate();
  assert.equal(f.day().assignments.length,2);
  assert.ok(f.day().assignments.every(a=>a.origin==='smc'));
  f.publish();
  assert.equal(f.read().published[date].filter(row=>row.coverStaffId===provider).length,2);
});

test('a receipt cannot be created through full draft saves or reused for a different lesson',t=>{
  const f=cell(t,{required:'1-2'});
  const [a,b]=f.ids();
  const fake={demandId:a,staffId:provider,origin:'smc',manualReceiptId:crypto.randomUUID()};
  assert.throws(()=>f.edit(day=>day.assignments.push(fake)),/receipt/);
  const saved=f.save(f.select());
  assert.throws(()=>f.edit(day=>day.assignments.push({...saved.manualReceipt.after,demandId:b})),/receipt/);
  assert.equal(f.day().assignments.length,1);
});

test('transaction failure leaves no receipt, no duty, no allocation log and no revision change',t=>{
  const f=cell(t);
  const before=f.state(duty);
  const choice=f.select();
  f.sql.exec("CREATE TRIGGER fail_cell BEFORE INSERT ON suite_history BEGIN SELECT RAISE(ABORT,'test rollback'); END");
  assert.throws(()=>f.save(choice,before),/test rollback/);
  assert.deepEqual(f.day().assignments,[]);
  assert.equal(f.history().length,0);
  assert.equal(f.state().revision,before.revision);
  f.sql.exec('DROP TRIGGER fail_cell');
  assert.equal(f.save(choice,before).manualReceipt.revision,before.revision+1);
});

test('protected commitments, accepted peer duties, and later changes of policy cannot be overwritten',async t=>{
  const f=cell(t);
  const {writeRoster}=await import('../server/suite-roster-storage.mjs');
  for (const flags of [{origin:'manual',protected:true},{origin:'peer'}]) {
    const saved=f.read();
    saved.days[date].assignments=[{demandId:f.ids()[0],staffId:provider,...flags}];
    writeRoster(f.sql,saved);
    assert.throws(()=>f.save(f.select('clear',null)),/protected/);
    assert.equal(f.history().length,0);
  }
  const saved=f.read();
  saved.days[date].assignments=[];
  saved.days[date].policy.reliefPeriods=[];
  const command=f.select();
  writeRoster(f.sql,saved);
  assert.throws(()=>f.save(command),/window/);
});

test('draft trail stays private and publication credits the duty editor instead of the publisher',t=>{
  const f=cell(t);
  const result=f.save(f.select());
  const entries=f.state(duty).allocationTrail[date];
  assert.equal(entries.length,1);
  assert.ok(entries[0].rows[0].text.includes(result.manualReceipt.id));
  assert.ok(!f.state(colleague).allocationTrail[date]);
  assert.deepEqual(f.read().published,{});
  f.publish();
  const staff=f.state(colleague);
  assert.match(staff.allocationLogs[0].text,/Assigned by duty/);
  assert.ok(!staff.allocationLogs[0].text.includes(result.manualReceipt.id));
  assert.doesNotMatch(staff.allocationLogs[0].text,/Daily total|Consecutive|@/);
});
test('full duty log orders every completed session but never passes private evidence to staff',async t=>{
  const {dutyAudit}=await import('../public/roster-daily-log.js');
  const f=cell(t);
  f.allocate();
  const ctx=f.state(duty);
  const choice=f.select('skip',null);
  const first=f.save(choice,ctx);
  f.save(choice,ctx);
  f.publish();
  const shared=f.state(colleague).allocationLogs[0].text;
  assert.match(shared,/Automatic selection/);
  assert.match(shared,/No relief by duty/);
  assert.doesNotMatch(shared,/Receipt |Daily total|quota-exhausted/);
  const last=f.save(f.select('resume',null),f.state(admin));
  const events=f.state(duty).allocationTrail[date];
  const log=dutyAudit(events.toReversed(),date);
  assert.equal(log.name,'2027 01Jan 04 - Private duty history.txt');
  assert.ok(log.text.includes('P2 · 1A · EL'));
  assert.equal(log.text.split(first.manualReceipt.id).length,2);
  assert.ok(log.text.indexOf(first.manualReceipt.id)<log.text.indexOf(last.manualReceipt.id));
  assert.match(log.text,/Returned to Auto by admin.*SGT/);
  assert.match(log.text,/Published by admin/);
  assert.doesNotMatch(log.text,/@|Private marker/);
  const bad=[{heading:'a@gsps.edu.sg',rows:[{lesson:date,text:'9632 1234 12345678-1234-1234-1234-123456789012'}]}];
  const audit=dutyAudit(bad,date);
  assert.doesNotMatch(audit.text,/@|9632/);
  assert.match(audit.text,/12345678-1234-1234-1234-123456789012/);
});
test('later class or subject edits must release the original manual exception first',t=>{
  const f=cell(t,{employment:'UT',weeklyCap:11,required:'1-2',busy:4});
  f.save(f.select());
  f.save(f.select('assign',provider,f.ids()[1]));
  const revise=day=>Object.assign(day.lessons[0],{className:'6G',subject:'Art'});
  assert.throws(()=>f.edit(revise),/Clear the manual cover/);
  assert.equal(f.history().length,2);
  for (const id of f.ids()) f.save(f.select('clear',null,id));
  f.edit(revise);
  assert.equal(f.day().lessons[0].subject,'Art');
  assert.equal(f.day().assignments.length,0);
});
test('manual clear leaves an unresolved protected blank until Return to Auto',async t=>{
  const {display}=await import('../public/suite-roster-policy.js');
  const f=cell(t,{required:'1-2'});
  const [held,open]=f.ids();
  f.save(f.select());
  const cleared=f.save(f.select('clear',null,held));
  assert.equal(cleared.manualReceipt.after.origin,'Manual blank');
  assert.deepEqual(f.day().manualBlank,[held]);
  assert.equal(f.save(f.select('clear',null,held)).unchanged,true);
  assert.equal(f.history().length,2);
  for (const mode of ['auto','fill-only','auto']) {
    f.allocate(admin,mode);
    const rows=display(f.day());
    assert.equal(rows[0].origin,'Manual blank');
    assert.equal(rows[0].coverStaffId,null);
    assert.equal(f.day().assignments[0].demandId,open);
    assert.match(f.read().runs.at(-1).text,/1 unfilled/);
    assert.match(f.read().runs.at(-1).text,/Manual blank/);
    assert.deepEqual(f.state(duty).data.days[date].manualBlank,[held]);
  }
  f.publish();
  assert.equal(f.read().published[date][0].origin,'Manual blank');
  assert.throws(()=>f.edit(day=>{delete day.manualBlank;}),/manual holds/);
  f.save(f.select('resume',null,held));
  assert.equal(display(f.day())[0].origin,'Unfilled');
  f.allocate();
  assert.equal(f.day().assignments.length,2);
});

test('pending then accepted colleague cover protects the exact lesson and its provider',t=>{
  const f=cell(t);
  const ctx=f.state({role:'user',email:'absent@gsps.edu.sg'});
  const [block]=ctx.exchange[date].blocks;
  f.send({lessonAction:{action:'ask',date,id:block.id,recipientId:provider}},ctx);
  const recipient=f.state(colleague);
  const [request]=recipient.exchange[date].requests;
  assert.equal(request.status,'pending');
  for (const action of ['assign','clear','skip'])
    assert.throws(()=>f.save(f.select(action,action==='assign'?provider:null)),/pending/);
  f.send({lessonAction:{action:'accept',date,id:request.id}},recipient);
  assert.throws(()=>f.save(f.select('clear',null)),/protected/);
  assert.equal(f.day().assignments[0].origin,'peer');
});

test('manual blank, waiver, resumed open and assigned are four distinct states across fresh views',async t=>{
  const {display}=await import('../public/suite-roster-policy.js');
  const f=cell(t);
  const status=()=>display(f.state(duty).data.days[date])[0].origin;
  for (const [action,want] of [['clear','Manual blank'],['skip','No relief'],['resume','Unfilled'],
    ['assign','smc'],['resume','Unfilled'],['clear','Manual blank'],['assign','smc']]) {
    f.save(f.select(action,action==='assign'?provider:null));
    assert.equal(status(),want);
  }
  assert.equal(f.history().length,7);
});
test('unique teacher periods, distinct school duties and open manual blanks stay consistent',async t=>{
  const {coverage}=await import('../public/roster-cover-summary.js');
  const {display}=await import('../public/suite-roster-policy.js');
  const {reliefSheets}=await import('../public/roster-day-excel.js');
  const f=cell(t,{required:'0-16',busy:3,stapler:true});
  function totals() {
    const day=f.state(duty).data.days[date],state=schedule(day);
    const rows=display(day,state),counts=coverage(state);
    const {open,required}=counts.tally([...rows,...rows]);
    return [open,required,counts.open];
  }
  assert.deepEqual(totals(),[13,13,13]);
  const [a,b,c,d]=f.ids();
  f.save(f.select('clear',null,a));
  const row=reliefSheets({date,rows:display(f.day())})[0].rows[0];
  assert.deepEqual(row.slice(-2),['Manual blank',0]);
  assert.deepEqual(totals(),[13,13,13]);
  f.save(f.select('skip',null,b));
  f.save(f.select('assign',provider,c));
  f.save(f.select('combine',provider,d));
  assert.deepEqual(totals(),[10,12,10]);
  f.save(f.select('resume',null,b));
  assert.deepEqual(totals(),[11,13,11]);
  f.save(f.select('resume',null,a));
  assert.deepEqual(totals(),[11,13,11]);
});

test('a shared lesson across class and TG cards remains one demand, two lessons in a period count separately',async()=>{
  const {coverage}=await import('../public/roster-cover-summary.js');
  const a={id:'a',period:2,absentStaffIds:['A','B'],members:['1A','1B']};
  const b={id:'b',period:2,absentStaffIds:['A'],classId:'P1 TG'};
  const c={id:'c',period:3,absentStaffIds:['A']};
  const state={staff:[{staffId:'C',active:true,eo:true}],absences:[],manualNoCover:[],
    demands:[a,b,c],assignments:[{demandId:c.id,staffId:'C',origin:'peer'}]};
  const result=coverage(state);
  assert.equal(result.open,2);
  assert.deepEqual(result.tally([a,a,b,c]),{required:2,open:1});
  assert.deepEqual(result.tally([a]),{required:1,open:1});
  state.absences=[{staffId:'C',periods:[3],reportOnly:true}];
  assert.equal(coverage(state).open,3);
  state.demands=[b];
  assert.equal(coverage(state).open,1);
});
