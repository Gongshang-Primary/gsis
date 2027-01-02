import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Suite } from '../server/suite.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';
import { confirmationReview, previewRelief } from '../public/roster-confirm.js';
import { applyConfirmation } from '../public/roster-live.js';

const first='2099-01-05', second='2099-01-06', third='2099-01-07';
const as=(name,role='user')=>({email:name+'@gsps.edu.sg',role});
const admin=as('admin','admin'), power=as('coordinator','power'), officer=as('officer'), teacher=as('teacher');
const lineup={id:crypto.randomUUID(),from:first,to:first,weekdays:false,exclude:'',emails:[officer.email,admin.email]};
function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const reads=[];
  const sql={exec(q,...params) {
    const rows=db.prepare(q).all(...params);
    if (/SELECT part,seq,content FROM suite_roster_data/.test(q)) reads.push(...rows.map(r=>r.part));
    if (/SELECT content FROM suite_roster_data WHERE part=/.test(q)) reads.push(params[0]);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  sql.exec("INSERT INTO module_members VALUES('roster',?,'power')",power.email);
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const day=emptyDay(first);
  day.staff=['teacher','provider'].map(id=>({id,name:'Person '+id,group:'EO',quota:'5',available:'0-16'}));
  for (const p of day.staff) sql.exec('INSERT INTO contact_profiles VALUES(?,?)',p.id,
    JSON.stringify({directoryName:p.name,email:as(p.id).email}));
  day.lessons=[{id:'one',teachers:['teacher'],periods:'2-3',subject:'Math',className:'2A'}];
  const days={[first]:day,[second]:{...day,date:second},[third]:{...day,date:third,schoolDay:false}};
  const rows=[{period:2,className:'1A',cover:'Teacher',absent:'Private',coverStaffId:'provider'}];
  const data={days,archive:[{id:crypto.randomUUID(),date:second,rows,at:'2098-01-01T00:00:00.000Z'}],
    runs:[],onDuty:{[first]:lineup.emails},dutyPeriods:[lineup],
    published:{[first]:[],[second]:rows},visibility:{[first]:false,[second]:true}};
  writeRoster(sql,data);
  const call=(actor,action,body)=>suite.run('roster',action,actor,body && {
    expectedActor:actor.email,expectedRole:actor.role,...body,
  });
  const review=(actor,reviewDate=first)=>call(actor,'review',{reviewDate});
  const report=call(teacher,'report',{requestId:crypto.randomUUID(),revision:0,absenceEntry:{
    date:first,alias:'teacher',periods:[2,3],
  }});
  reads.length=0;
  return {sql,call,review,reads,report};
}

test('Range review reads only selected drafts and filters each date independently',t=>{
  const {call,reads,sql}=fixture(t);
  const scope={reviewDate:first,reviewUntil:second};
  const original=readRoster(sql);
  reads.length=0;
  const result=call(admin,'review',scope);
  assert.equal(result.data.reviewUntil,second);
  assert.deepEqual(Object.keys(result.data.days),[first,second]);
  assert.deepEqual(Object.keys(result.data.published),[first,second]);
  assert.ok(!reads.includes('day/'+third));
  assert.equal(result.data.archive,undefined);
  assert.equal(result.data.runs,undefined);
  reads.length=0;
  const duty=call(officer,'review',scope);
  assert.deepEqual(Object.keys(duty.data.days),[first]);
  assert.deepEqual(duty.data.published[first],[]);
  assert.equal(duty.data.published[second][0].absent,undefined);
  assert.equal(duty.issuedByDate[second],undefined);
  assert.ok(!reads.includes('day/'+second));
  for (const actor of [power,teacher]) {
    const view=call(actor,'review',scope);
    assert.deepEqual(view.data.days,{});
    assert.deepEqual(Object.keys(view.data.published),[second]);
    assert.equal(view.data.published[second][0].coverStaffId,undefined);
  }
  assert.deepEqual(Object.keys(call(admin,'review',{...scope,reviewUntil:third}).data.days),[first,second,third]);
  for (const bad of [{reviewUntil:second},{...scope,reviewUntil:'2099-02-29'},
    {...scope,reviewUntil:null},{...scope,reviewUntil:'2099-01-01'},{...scope,reviewUntil:[second]}])
    assert.throws(()=>call(admin,'review',bad),/valid date/);
  assert.throws(()=>call(admin,'save',{...scope,revision:1,data:{days:result.data.days}}),{status:409});
  assert.throws(()=>call(admin,'save',{...scope,revision:1,confirmationPatch:true,reviewed:{},
    data:{confirmRelief:{date:third}}}),{status:409});
  assert.deepEqual(readRoster(sql),original);
});

test('Dated review reads one draft. Archive, contacts, hidden publications and officer lists follow the role', t=>{
  const {review,call,reads}=fixture(t);
  const manager=review(admin);
  assert.ok(reads.includes('day/'+first));
  for(const part of reads) assert.ok(!['day/'+second,'day/'+third,'publish/'+second].includes(part) &&
    !part.startsWith('snapshot/'),part);
  assert.equal(manager.brief,true);
  assert.equal(manager.data.reviewDate,first);
  assert.deepEqual(Object.keys(manager.data.days),[first]);
  assert.equal(manager.data.runs,undefined);
  assert.equal(manager.data.archive,undefined);
  assert.equal(manager.rosterSummary[second].missingDuty,true);
  assert.equal(manager.rosterSummary[second].published,true);
  assert.equal(manager.rosterSummary[third],undefined);
  assert.deepEqual(manager.data.dutyPeriods,[lineup]);
  assert.deepEqual(manager.data.published,{[first]:[]});
  const coordinator=review(power);
  assert.deepEqual(coordinator.data.days,{});
  assert.deepEqual(coordinator.data.dutyPeriods,[lineup]);
  assert.deepEqual(coordinator.data.published,{});
  assert.ok(coordinator.absenceContacts.every(p=>!p.id));
  const duty=review(officer);
  assert.deepEqual(duty.data.onDuty,{[first]:[officer.email]});
  assert.equal(duty.data.dutyPeriods,undefined);
  assert.deepEqual(duty.data.days,manager.data.days);
  assert.equal(duty.absenceContacts.filter(p=>p.id).length,2);
  const other=review(officer,second);
  assert.deepEqual(other.data.days,{});
  assert.equal(other.data.published[second][0].absent,undefined);
  assert.ok(other.absenceContacts.every(p=>!p.id));
  const own=review(teacher);
  assert.deepEqual(own.data.days,{});
  assert.deepEqual(own.data.published,{});
  assert.equal(own.data.dutyPeriods,undefined);
  assert.equal(own.data.onDuty,undefined);
  assert.equal(own.absenceContacts,undefined);
  assert.equal(call(admin,'start').data.days,undefined);
  assert.equal(Object.keys(call(admin,'state').data.days).length,3);
});

test('Reject complete saves of projections, mixed commands, wrong roles, invalid dates and stale duty edits', t=>{
  const {sql,review,call}=fixture(t);
  const original=readRoster(sql);
  const data=review(admin).data;
  const save=body=>call(admin,'save',{revision:1,reviewDate:first,data,...body});
  const dutyPeriod={before:lineup,after:null};
  for(const patch of [{},{reviewDate:undefined},{data:{days:{}}},{data:{dutyPeriod,days:{}}}])
    assert.throws(()=>save(patch),{status:409});
  for(const expectedRole of [undefined,'power','user']) {
    assert.throws(()=>save({expectedRole,data:{dutyPeriod}}),{status:403});
    assert.throws(()=>call(admin,'review',{expectedRole,reviewDate:first}),{status:403});
    assert.throws(()=>call(admin,'updates',{expectedRole,reviewDate:first,revision:0}),{status:403});
  }
  assert.throws(()=>call(admin,'review',{expectedActor:teacher.email,reviewDate:first}),{status:403});
  for(const invalid of ['2099-02-30','invalid',null,[first]]) assert.throws(()=>review(admin,invalid));
  assert.throws(()=>save({revision:0,data:{dutyPeriod}}),{status:409});
  assert.throws(()=>call(officer,'save',{reviewDate:first,revision:1,data:{dutyPeriod}}),/administrator/);
  assert.deepEqual(readRoster(sql),original);
});

test('Duty changes keep complete records and live updates revoke access. Old clients still get the full plan', t=>{
  const {sql,review,call}=fixture(t);
  const original=readRoster(sql);
  const dutyPeriod={before:lineup,after:{...lineup,emails:[power.email]}};
  const changed=call(admin,'save',{revision:1,reviewDate:first,data:{dutyPeriod}});
  assert.equal(changed.brief,true);
  assert.equal(changed.revision,2);
  assert.deepEqual(changed.data.dutyPeriods,[dutyPeriod.after]);
  assert.deepEqual(Object.keys(changed.data.days),[first]);
  const update=call(officer,'updates',{revision:1,brief:true,reviewDate:first});
  assert.deepEqual(update.data,review(officer).data);
  assert.deepEqual(update.data.days,{});
  assert.equal(update.absenceContacts,undefined);
  assert.equal(update.data.absenceCalendar,undefined);
  const legacy=call(admin,'save',{revision:2,data:{onDuty:{[first]:[power.email],[second]:[officer.email]}}});
  assert.equal(legacy.brief,undefined);
  assert.deepEqual(legacy.data.days,original.days);
  assert.deepEqual(legacy.data.archive,original.archive);
  const stored=readRoster(sql);
  for(const key of ['days','archive','published','visibility','runs','absenceCalendar'])
    assert.deepEqual(stored[key],original[key]);
  assert.equal(stored.reviewDate,undefined);
  assert.equal(review(admin).rosterSummary[second].missingDuty,undefined);
});

test('A one-date review can confirm only a reviewed report from that date and keep all other data', t=>{
  const {sql,call,review}=fixture(t);
  const ctx=review(officer);
  const before=readRoster(sql);
  const report=ctx.data.absenceCalendar[0], day=ctx.data.days[first];
  const preview=previewRelief(report,day,ctx.absenceContacts,ctx.periodStarts);
  const reviewed=confirmationReview(report,day,ctx.periodStarts,preview);
  const confirmRelief={confirmed:true,date:first,id:report.id,staffId:'teacher',periods:preview.selected};
  const save=extra=>call(officer,'save',{revision:1,confirmationPatch:true,reviewed,
    data:{confirmRelief},reviewDate:first,...extra});
  for(const invalid of [{reviewDate:second},{confirmationPatch:false},{reviewed:undefined}])
    assert.throws(()=>save(invalid),{status:409});
  const saved=save();
  assert.equal(saved.confirmedDate,first);
  assert.equal(saved.data,undefined);
  applyConfirmation(ctx,saved,first);
  assert.deepEqual(ctx.data,review(officer).data);
  const after=readRoster(sql);
  assert.equal(after.days[first].absences.length,1);
  assert.deepEqual({...after,days:{...after.days,[first]:before.days[first]}},before);
});

test('A range confirms a later reviewed day and keeps both boundaries on refresh',t=>{
  const {call,sql}=fixture(t);
  const scope={reviewDate:'2099-01-04',reviewUntil:second};
  const ctx=call(officer,'review',scope);
  const report=ctx.data.absenceCalendar[0], day=ctx.data.days[first];
  const preview=previewRelief(report,day,ctx.absenceContacts,ctx.periodStarts);
  const reviewed=confirmationReview(report,day,ctx.periodStarts,preview);
  const confirmRelief={confirmed:true,date:first,id:report.id,staffId:'teacher',periods:preview.selected};
  const command={...scope,revision:1,confirmationPatch:true,reviewed,data:{confirmRelief}};
  assert.throws(()=>call(officer,'save',{...command,reviewUntil:scope.reviewDate}),{status:409});
  const saved=call(officer,'save',command);
  assert.equal(saved.confirmedDate,first);
  applyConfirmation(ctx,saved,first);
  const fresh=call(officer,'updates',{...scope,brief:true,revision:1});
  assert.deepEqual(fresh.data,ctx.data);
  assert.equal(fresh.data.reviewUntil,second);
  assert.equal(readRoster(sql).days[second].absences.length,0);
  assert.equal(readRoster(sql).reviewUntil,undefined);
});

test('Older manifests still show missing dates and withhold unrelated plans',t=>{
  const {sql,review}=fixture(t);
  for(const key of ['$.noticeIndex.schoolDates','$.noticeIndex']) {
    sql.exec("UPDATE suite_roster_data SET content=json_remove(content,?) WHERE part='index'",key);
    const data=review(admin);
    assert.deepEqual(Object.keys(data.data.days),[first]);
    assert.deepEqual(Object.keys(data.data.published),[first]);
    assert.equal(data.rosterSummary[second].missingDuty,true);
    const other=review(teacher);
    assert.deepEqual(other.data.days,{});
    assert.equal(other.data.dutyPeriods,undefined);
    assert.deepEqual(other.data.published,{});
  }
});
