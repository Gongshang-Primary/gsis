import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { apply, confirmRelief, view } from '../server/suite-roster.mjs';
import { writeRoster, readRoster } from '../server/suite-roster-storage.mjs';
import { saveTimetable, publishedTimetable } from '../server/roster-public-timetable.mjs';
import { emptyDay, display } from '../public/suite-roster-policy.js';
import { lseNotices } from '../public/roster-confirm.js';
import { staplerSnapshot } from '../public/suite-stapler.js';
import { validateAbsenceTypes } from '../public/roster-rules.js';
import { dispatch, whatsapp } from '../server/wa.mjs';
import { nextDraftAlarm, runScheduledDraft } from '../server/suite-roster-scheduler.mjs';
import { preferences } from '../server/wa-settings.mjs';
import { defaultPeriodStarts, rosterNotices, rosterChangeDates } from '../server/wa-roster.mjs';

const date = '2099-01-05', now = Date.parse(date + 'T11:16:00+08:00');
const teacher = { email:'teacher@gsps.edu.sg', role:'user' };
const officer = { email:'officer@gsps.edu.sg', role:'user' };
const admin = { email:'admin@gsps.edu.sg', role:'admin' };
const power = { email:'other@gsps.edu.sg', role:'power' };
const contacts = [
  { id:'A', email:teacher.email, name:'Teacher A' },
  { id:'B', email:officer.email, name:'Officer B', mobile:'90000001' },
  { id:'C', email:power.email, name:'Officer C', mobile:'90000002' },
];
const marked = { id:'type-123', label:'Private reason', allowSelectAll:true, todayOnly:false,
  allowedPeriods:null, leaveSchoolEarly:true };
const ordinary = { ...marked, id:'lse', label:'Leave School Early', leaveSchoolEarly:false };
const onDuty = { [date]:[officer.email] };
const entry = { alias:'teacher', date, periods:[11,12], typeId:marked.id };
function initial() {
  const day = emptyDay(date);
  day.staff = contacts.map(p => ({ id:p.id, name:p.name, group:'EO', quota:'6', available:'0-16' }));
  day.lessons = [{ id:'lesson', subject:'Music', className:'1A', teachers:['A'], periods:'11,12' }];
  return { onDuty, days:{[date]:day}, published:{[date]:[]}, requests:[], runs:[], archive:[],
    absenceTypes:[ordinary,marked] };
}
function confirm(previous, extra = {}) {
  const report = previous.absenceCalendar[0];
  return confirmRelief({ confirmRelief:{ id:report.id, date, confirmed:true, staffId:'A',
    periods:report.periods, ...extra } }, previous, officer, contacts, defaultPeriodStarts, now);
}
const plan = (data, previous, extra = {}) => rosterNotices({ data, previous, date, now, contacts, ...extra });

test('Only an explicit administrator choice enables LSE. Confirmation uses the saved choice', () => {
  for (const leaveSchoolEarly of [null, 'true', 1])
    assert.throws(() => validateAbsenceTypes([{...marked, leaveSchoolEarly}]));
  for (const actor of [teacher,power,officer])
    assert.throws(() => apply({absenceTypes:[marked]},initial(),actor), /administrators/);
  assert.throws(() => apply({absenceEntry:{...entry,leaveSchoolEarly:true}},initial(),teacher), /Invalid/);
  const first = apply({absenceEntry:entry}, initial(), teacher);
  assert.equal(first.absenceCalendar[0].leaveSchoolEarly, true);
  const changed = apply({absenceTypes:[ordinary]},first,admin);
  assert.throws(() => confirm(changed,{typeId:'lse'}), /Confirm one/);
  const saved = confirm(changed), [absence] = saved.days[date].absences;
  assert.deepEqual(absence, { id:absence.id, staff:'A', periods:'11,12',
    typeId:'lse', lseReportId:first.absenceCalendar[0].id });
  assert.deepEqual(saved.published,first.published);
  assert.ok(!plan(saved,changed).some(j => ['lse_notice','absence_update'].includes(j.templateKey)));
  const regular = apply({absenceEntry:{...entry,typeId:ordinary.id}},initial(),teacher);
  assert.equal(regular.absenceCalendar[0].leaveSchoolEarly,undefined);
  const normalDay = confirm(regular);
  assert.equal(normalDay.days[date].absences[0].typeId,undefined);
  assert.ok(plan(normalDay,regular).some(j => j.templateKey==='absence_update' && j.urgent));
});

test('A general save cannot inject, retag or transfer a confirmed LSE absence', () => {
  const before = initial();
  const forged = structuredClone(before);
  forged.days[date].absences.push({id:'fake',staff:'B',periods:'11',typeId:'lse'});
  assert.throws(() => apply(forged,before,admin),/Leave School Early/);
  const saved = confirm(apply({absenceEntry:entry},before,teacher));
  assert.doesNotThrow(() => apply(structuredClone(saved),saved,admin));
  for (const edit of [{typeId:'other'},{staff:'C'},{periods:'10,11,12'},{lseReportId:'fake'}]) {
    const next = structuredClone(saved);
    Object.assign(next.days[date].absences[0],edit);
    assert.throws(() => apply(next,saved,admin),/Leave School Early/);
  }
});

test('First report without timetable alerts dated SMC only, once and without quiet delay or urgency', () => {
  const previous = { onDuty, absenceTypes:[marked] };
  const data = apply({absenceEntry:entry}, previous, officer);
  const early = Date.parse(date + 'T05:00:00+08:00');
  assert.deepEqual(rosterChangeDates(data,previous,date),[date]);
  const jobs = plan(data,previous,{now:early});
  assert.equal(jobs.length,1);
  const [job] = jobs;
  assert.equal(job.templateKey,'lse_notice');
  assert.equal(job.urgent,false);
  assert.equal(job.dueAt,early);
  assert.equal(job.recipient.email,officer.email);
  assert.equal(job.fields.absent_teacher_name,'Teacher A');
  assert.deepEqual(Object.keys(job.fields).sort(), ['absent_teacher_name','duty_date','duty_smc_name']);
  assert.doesNotMatch(JSON.stringify(job.fields), /Private reason|@|9000000/);
  const edited = apply({absenceEntry:{...entry,id:data.absenceCalendar[0].id,periods:[11]}}, data,teacher);
  assert.deepEqual(plan(edited,data),[]);
  assert.deepEqual(plan(previous,data),[]);
  const blocked = [];
  assert.deepEqual(plan({...data,onDuty:{}},previous,{onBlocked:e=>blocked.push(e)}),[]);
  assert.deepEqual(plan(data,previous,{contacts:[...contacts,contacts[0]],onBlocked:e=>blocked.push(e)}),[]);
  assert.match(blocked[0].reason,/No duty SMC/);
  assert.match(blocked[1].reason,/Contacts/);
});

function fixture(t, data = {onDuty,absenceTypes:[marked,ordinary]}, env={}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec(query, ...params) {
    const rows = db.prepare(query).all(...params);
    rows.toArray = () => rows.slice();
    return rows;
  }};
  const suite = new Suite(sql,{ADMIN_EMAILS:admin.email + ',otheradmin@gsps.edu.sg', ...env});
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY, data TEXT)');
  for (const person of contacts) sql.exec('INSERT INTO contact_profiles VALUES(?,?)',person.id,
    JSON.stringify({ ...person,directoryName:person.name }));
  sql.exec('UPDATE wa_settings SET enabled=1');
  writeRoster(sql,data);
  const report = (absenceEntry = entry, before, requestId = crypto.randomUUID()) => suite.run(
    'roster','report',teacher,{requestId,revision:0,expectedActor:teacher.email,absenceEntry,before});
  const jobs = () => sql.exec('SELECT * FROM wa_jobs');
  return {sql,suite,report,jobs};
}

test('Intake saves a real early leave report once without notifying, allocating, or releasing relief', async t => {
  const env={ROSTER_MODE:'intake',ADMIN_EMAILS:admin.email+',otheradmin@gsps.edu.sg'};
  const {sql,suite,report,jobs}=fixture(t,initial(),env);
  const requestId=crypto.randomUUID();
  const first=report(entry,undefined,requestId);
  assert.equal(first.applied,1);
  assert.equal(first.rows[0].leaveSchoolEarly,true);
  assert.equal(jobs().length,0);
  const restarted=new Suite(sql,env);
  const call=(user,action,body)=>restarted.run('roster',action,user,body && {...body,expectedActor:user.email});
  assert.equal(call(teacher,'start').intakeOnly,true);
  assert.equal(call(teacher,'state').intakeOnly,true);
  assert.equal(call(teacher,'report',{revision:0,requestId,absenceEntry:entry}).applied,1);
  assert.equal(call(teacher,'report-receipts',{pending:requestId}).matched,1);
  assert.deepEqual(call(teacher,'start').data.absenceCalendar,first.rows);
  assert.deepEqual(call(admin,'start').data.absenceCalendar,first.rows);
  const slot=Date.parse(date+'T06:29:00+08:00');
  assert.equal(nextDraftAlarm(sql,slot,env),Infinity);
  assert.equal(runScheduledDraft(sql,slot,env),false);
  const health=call(admin,'health');
  assert.equal(health.next,null);
  assert.equal(health.intakeOnly,true);
  assert.equal(health.receipts,1);
  for(const data of [{absenceEntry:entry},{confirmRelief:{}},{publication:{}},{exchange:{}},{applyStapler:{}}])
    assert.throws(()=>call(admin,'save',{revision:1,data}),/intake only/i);
  for(const input of [{...entry,plan:[{staffId:'B'}]},{proposals:{}}])
    assert.throws(()=>call(teacher,'report',{revision:1,requestId:crypto.randomUUID(),absenceEntry:input}),/intake only/i);
  assert.throws(()=>call(admin,'daily-report',{action:'send'}),/intake only/i);
  await assert.rejects(whatsapp({sql,suite,env},admin,{expectedActor:admin.email,operation:'dailySend'}),/intake only/i);
  const original=first.rows[0];
  const edit=call(teacher,'report',{revision:1,requestId:crypto.randomUUID(),absenceEntry:{id:original.id,generalNote:'Office only'},before:original});
  assert.equal(edit.rows[0].generalNote,'Office only');
  const register=(user,day=date)=>call(user,'intake-register',{reviewDate:day,expectedRole:user.role});
  assert.deepEqual(register(officer).rows,edit.rows);
  assert.deepEqual(register(admin).rows,edit.rows);
  assert.throws(()=>register(teacher),/access/i);
  assert.throws(()=>register(officer,'2099-01-06'),/access/i);
  assert.deepEqual(edit.rows[0].periodTimes,original.periodTimes);
  const cancellation={revision:2,requestId:crypto.randomUUID(),absenceEntry:{id:original.id,cancel:true},before:edit.rows[0]};
  assert.equal(call(teacher,'report',cancellation).applied,3);
  assert.equal(call(teacher,'report',cancellation).applied,3);
  assert.equal(call(admin,'health').receipts,3);
  assert.deepEqual(register(officer).rows,[]);
  assert.deepEqual(call(teacher,'start').data.absenceCalendar || [],[]);
  assert.equal(jobs().length,0);
  assert.deepEqual(readRoster(sql).runs,[]);
  assert.deepEqual(readRoster(sql).archive,[]);
});

test('A queued Roster notice due during intake is blocked without later replay',async t=>{
  const {sql,report,jobs}=fixture(t);
  report();
  const at=Date.now()+1000;
  const env={ROSTER_MODE:'intake',WHATSAPP_ACCESS_TOKEN:'offline-test'};
  const send=()=>assert.fail('No provider call during intake or after reopening');
  await dispatch({sql,env},send,at);
  assert.equal(jobs()[0].status,'blocked');
  assert.equal(jobs()[0].payload,null);
  await dispatch({sql,env:{...env,ROSTER_MODE:'full'}},send,at+1000);
  assert.equal(jobs()[0].status,'blocked');
});

test('Fast report and retry share one outbox job. Cancellation prevents dispatch', async t => {
  const {sql,report,jobs} = fixture(t);
  const key = crypto.randomUUID();
  const saved = report(entry,undefined,key);
  assert.equal(report(entry,undefined,key).applied,saved.applied);
  assert.equal(jobs().length,1);
  assert.equal(jobs()[0].name,'lse_notice');
  assert.equal(jobs()[0].status,'queued');
  const [row] = saved.rows;
  assert.ok(row.leaveSchoolEarly);
  assert.doesNotMatch(JSON.stringify(saved),/90000001|Officer B/);
  report({...entry,periods:[13]});
  assert.equal(jobs().length,1);
  report({id:row.id,cancel:true},row);
  const at = Date.now()+1000;
  const school = {sql,env:{WHATSAPP_ACCESS_TOKEN:'offline-test'},lastNoticeTick:Math.floor(at/60000)};
  await dispatch(school,() => assert.fail('Provider must never be called'),at);
  assert.equal(jobs().length,1);
  assert.equal(jobs()[0].status,'cancelled');
  assert.equal(jobs()[0].payload,null);
});

test('The offline provider receives only the approved LSE fields for the current duty contact', async t => {
  const {sql,report,jobs} = fixture(t);
  report();
  const at = Date.now()+1000;
  const school = {sql,env:{WHATSAPP_ACCESS_TOKEN:'offline-test'},lastNoticeTick:Math.floor(at/60000)};
  const calls = [];
  const mock = async (_,options) => {
    calls.push(JSON.parse(options.body));
    return Response.json({messages:[{id:crypto.randomUUID()}]});
  };
  await dispatch(school,mock,at);
  await dispatch(school,mock,at);
  assert.equal(calls.length,1);
  assert.equal(calls[0].to,'6590000001');
  assert.equal(calls[0].template.name,'gsis_lse_notice_v1');
  const fields = calls[0].template.components.flatMap(c => c.parameters.map(p => p.text));
  assert.deepEqual(fields.slice(0,2),['Officer B','Teacher A']);
  assert.equal(fields.length,3);
  assert.match(fields[2], /5 Jan 2099/);
  assert.doesNotMatch(JSON.stringify(calls), /Private reason|@|Officer C|periods|reportId/);
  assert.equal(jobs()[0].payload,null);
});

test('Removing the duty officer before dispatch invalidates the queued recipient', async t => {
  const {sql,report,jobs} = fixture(t);
  report();
  writeRoster(sql,{...readRoster(sql),onDuty:{[date]:[power.email]}});
  const at = Date.now()+1000;
  const school = {sql,env:{WHATSAPP_ACCESS_TOKEN:'offline-test'},lastNoticeTick:Math.floor(at/60000)};
  await dispatch(school,() => assert.fail('Provider must never be called'),at);
  assert.equal(jobs().length,1);
  assert.equal(jobs()[0].status,'cancelled');
});

test('Disabled LSE, ordinary reports and changing an existing report to LSE never queue a job', t => {
  const {sql,report,jobs} = fixture(t);
  const [before] = report({...entry,typeId:ordinary.id}).rows;
  report({...entry,id:before.id},before);
  assert.equal(jobs().length,0);
  const settings = preferences(sql);
  settings.enabled = settings.enabled.filter(key => key !== 'lse_notice');
  sql.exec('INSERT INTO wa_preferences VALUES(1,?)', JSON.stringify(settings));
  report({...entry,periods:[13]});
  assert.equal(jobs().length,0);
  assert.equal(readRoster(sql).absenceCalendar.length,2);
});

test('Published cover and timetable exclude private report metadata, Daily Notify is dated duty or admin only', t => {
  const {sql} = fixture(t);
  const saved = confirm(apply({absenceEntry:entry},initial(),teacher));
  const rows = display(saved.days[date]);
  const data = {...saved,published:{[date]:rows},visibility:{[date]:true},
    archive:[{id:crypto.randomUUID(),date,rows}]};
  saveTimetable(sql,saved,data);
  writeRoster(sql,data);
  const snapshot = publishedTimetable(sql,date);
  assert.equal(snapshot.day.lessons.length,1);
  const staffView = view(data,{role:'user',email:power.email});
  const publicFields = JSON.stringify([staffView.published, snapshot,rows,staplerSnapshot(saved.days[date])]);
  assert.doesNotMatch(publicFields,/lseReportId|typeId|typeLabel|leaveSchoolEarly|Private reason|@|9000000/);
  assert.ok(!publicFields.includes(saved.absenceCalendar[0].id));
  assert.doesNotMatch(JSON.stringify(staffView.published),/Teacher A/);
  const ctx = {data,absenceContacts:contacts}, day = data.days[date];
  for (const user of [power,teacher,{...officer,role:'guest'}])
    assert.equal(lseNotices({...ctx,user},day),null);
  assert.equal(lseNotices({...ctx,user:officer},{...day,date:'2099-01-06'}),null);
  const before = globalThis.document;
  t.after(() => { if (before) globalThis.document=before; else delete globalThis.document; });
  globalThis.document = {createElement:() => ({children:[],append(...n){this.children.push(...n)},setAttribute(){}})};
  for (const user of [admin,officer]) {
    const panel = JSON.stringify(lseNotices({...ctx,user},day));
    assert.match(panel,/Teacher A/);
    assert.doesNotMatch(panel,/Private reason|@|9000000|Officer B/);
  }
  assert.match(JSON.stringify(lseNotices({...ctx,user:admin,data:{...data,onDuty:{}}},day)),/No duty SMC/);
});
