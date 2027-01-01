import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite, suiteRequest } from '../server/suite.mjs';
import { applyConfirmation } from '../public/roster-live.js';
import { readRoster, writeRoster, noticeRoster } from '../server/suite-roster-storage.mjs';
import { runScheduledDraft } from '../server/suite-roster-scheduler.mjs';
import { protectAbsences, releaseAbsence } from '../server/roster-release.mjs';
import { reports } from '../server/suite-roster.mjs';
import { preferences } from '../server/wa-settings.mjs';
import { emptyDay, display, publishedCounts, reconcileDuties, run, schedule } from '../public/suite-roster-policy.js';
import { confirmationReview, previewRelief, eligibleRelief, reliefTeacher } from '../public/roster-confirm.js';
import { quotaPreview } from '../public/suite-quota.js';

const date = '2099-01-05';
const next = '2099-01-06';
const user = (alias) => ({ email: alias + '@gsps.edu.sg', role: 'user' });
const teacher = user('teacher');
const other = user('other');
const duty = user('duty');

function fixture(t, data) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...params) {
      const rows = db.prepare(query).all(...params);
      rows.toArray = () => rows.slice();
      return rows;
    },
  };
  const suite = new Suite(sql, { ADMIN_EMAILS: 'admin@gsps.edu.sg,second@gsps.edu.sg' });
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const settings = preferences(sql);
  settings.timing.periodStarts[2] = '08:10';
  sql.exec('INSERT OR REPLACE INTO wa_preferences VALUES (1,?)', JSON.stringify(settings));
  writeRoster(sql, { onDuty: { [date]: [duty.email] }, ...data });
  const state = (actor) => suite.run('roster', 'state', actor);
  const save = (actor, absenceEntry, revision = state(actor).revision) =>
    suite.run('roster', 'save', actor, {
      expectedActor: actor.email, revision, data: { absenceEntry },
    });
  const command = (actor, data, revision = state(actor).revision) =>
    suite.run('roster', 'save', actor, { expectedActor: actor.email, revision, data });
  const call = (actor, action, body) =>
    suite.run('roster', action, actor, { expectedActor: actor.email, ...body });
  return { sql, suite, state, save, command, call };
}

test('Configured period boundaries, scoped reads and revision checks survive period report reloads', (t) => {
  const { sql, state, save } = fixture(t, {
    absenceCalendar: [{
      id: crypto.randomUUID(), email: teacher.email, date: next, start: '08:00', end: '08:10',
      at: new Date().toISOString(), by: teacher.email,
    }],
  });
  const request = { alias: 'teacher', date, until: next, periods: [0, 2, 16] };
  assert.equal(state(teacher).periodStarts[2], '08:10');
  const saved = save(teacher, request);
  assert.equal(saved.periodStarts[2], '08:10');
  assert.equal(saved.revision, 1);
  const rows = state(teacher).data.absenceCalendar;
  assert.deepEqual(rows, readRoster(sql).absenceCalendar);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.filter((r) => r.periods).map((r) => r.periods), [[0, 2, 16], [0, 2, 16]]);
  assert.equal(state(other).data.absenceCalendar, undefined);
  const [visible] = state(duty).data.absenceCalendar;
  assert.deepEqual(state(duty).data.absenceCalendar, [rows.find((r) => r.date === date)]);
  const cancel = { id: visible.id, cancel: true };
  assert.throws(() => save(other, cancel));
  assert.throws(() => save(teacher, cancel, 0), { status: 409 });
  assert.throws(() => save(teacher, { ...request, periods: [1, 2] }));
  assert.deepEqual(readRoster(sql).absenceCalendar, rows);
  save(duty, cancel);
  assert.deepEqual(readRoster(sql).absenceCalendar, rows.filter((r) => r.date === next));
  assert.equal(state(teacher).revision, 2);
});

test('A conflict on the last day rejects the whole period range and leaves no partial audit', (t) => {
  const { sql, save, state } = fixture(t, {});
  save(teacher, { alias: 'teacher', date: next, periods: [4] });
  const before = readRoster(sql);
  assert.throws(() => save(teacher, { alias: 'teacher', date, until: next, periods: [1, 4] }));
  assert.deepEqual(readRoster(sql), before);
  assert.equal(state(teacher).revision, 1);
  assert.equal(sql.exec('SELECT * FROM suite_history').length, 1);
  assert.throws(() => save(duty, { alias: 'teacher', date, until: next, periods: [5] }));
  assert.deepEqual(readRoster(sql), before);
});

test('Calendar periods do not replace timetable cover, leak into reports or change a publication', (t) => {
  const day = emptyDay(date);
  day.staff = ['A', 'B', 'C'].map((id) => ({
    id, name: 'Teacher ' + id, group: 'EO', quota: '6', available: '0-16',
  }));
  day.lessons = [{ id: 'lesson', subject: 'Math', className: '1P', teachers: ['A'], periods: '1-5' }];
  day.absences = [{ id: 'cover', staff: 'A', periods: '2,4' }];
  const published = { [date]: display(day) };
  const { sql, save } = fixture(t, { days: { [date]: day }, published, visibility: { [date]: true } });
  const receipt = save(teacher, { alias: 'teacher', date, periods: [1, 3, 5] });
  const [entry] = receipt.data.absenceCalendar;
  assert.equal(noticeRoster(sql, date, date).absenceCalendar, undefined);
  assert.equal(runScheduledDraft(sql, Date.parse(date + 'T06:29:00+08:00')), true);
  const allocated = readRoster(sql);
  assert.deepEqual(allocated.absenceCalendar, [entry]);
  assert.deepEqual(allocated.published, published);
  assert.deepEqual(display(allocated.days[date]).map((r) => r.period), [2, 4]);
  assert.equal(allocated.days[date].assignments.length, 2);
  const [report] = reports(allocated);
  assert.match(report.text, /^2 \| 1P \| Math/m);
  assert.match(report.text, /^4 \| 1P \| Math/m);
  assert.doesNotMatch(report.text, /@gsps|^[135] \| 1P \| Math/m);
  save(teacher, { id: entry.id, cancel: true });
  assert.deepEqual(readRoster(sql), { ...allocated, absenceCalendar: [] });
});

function datedDay() {
  return {
    ...emptyDay(date),
    staff: ['A', 'B', 'C'].map((id) => ({
      id, name: 'Teacher ' + id, group: 'EO', quota: '6', available: '0-16',
    })),
    lessons: [{ id: 'math', subject: 'Math', className: '1P', teachers: ['A'], periods: '1,2,4' }],
    started: '1',
    absences: [{ id: 'existing', staff: 'A', periods: '2' }],
  };
}

test('Any school account may report periods before a timetable exists. Matching is evaluated at review', t => {
  const { sql, state, call, command } = fixture(t, {});
  const entry = { alias:'teacher', date, periods:[4, 0] };
  const submit = (actor, absenceEntry, before) => call(actor, 'report', {
    revision:0, requestId:crypto.randomUUID(), absenceEntry, before,
  });
  assert.throws(() => submit(other, entry), /your own/);
  assert.throws(() => submit({ role:'user', email:'teacher@other.edu.sg' }, entry), {status:403});
  const [row] = submit(teacher, entry).rows;
  assert.deepEqual(row.periods, [0, 4]);
  assert.equal(state(other).data.absenceCalendar, undefined);
  assert.equal(state(teacher).absenceContacts, undefined);
  const canReview = () => {
    const s = state(duty);
    return eligibleRelief(s.data.absenceCalendar?.[0], s.data.days?.[date], s.absenceContacts, s.periodStarts);
  };
  assert.equal(canReview(), false);
  writeRoster(sql, {...readRoster(sql), days:{[date]:datedDay()}});
  assert.equal(canReview(), false);
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','A',JSON.stringify({
    email:teacher.email, directoryName:'Changed name',
  }));
  assert.equal(canReview(), true);
  assert.deepEqual(submit(teacher, {id:row.id, cancel:true}, row).rows, []);
  assert.equal(canReview(), false);
  assert.throws(() => command(duty, {confirmRelief:{
    id:row.id,date,staffId:'A',periods:[0,4],confirmed:true,
  }}), /explicit periods/);
  assert.deepEqual(readRoster(sql).days[date], datedDay());
});

test('Only applied STAPLER lessons allow an exact unique name match for this date', t => {
  const day = {...datedDay(), started:'', absences:[]};
  day.staff[1].baseline = false;
  // The local teacher has an existing lesson. A new placement in a
  // reported period would be blocked before Apply.
  day.lessons.push({...day.lessons[0],id:'existingB',teachers:['B'],periods:'4'});
  const { sql, state, call, command, save } = fixture(t, {days:{[date]:day,[next]:{...day,date:next}}});
  const contact = (id, name, email, directoryStatus='Active') => sql.exec(
    'INSERT OR REPLACE INTO contact_profiles VALUES(?,?)',id,
    JSON.stringify({directoryName:name,email,directoryStatus}));
  contact('current','  TEACHER   b ',teacher.email);
  contact('A','Teacher A',other.email);
  const [report] = save(teacher, {date,alias:'teacher',periods:[0,4]}).data.absenceCalendar;
  const [original] = save(other, {date,alias:'other',periods:[4]}).data.absenceCalendar;
  const prospective = row => {
    const s = state(duty);
    return eligibleRelief(row, s.data.days[date], s.absenceContacts, s.periodStarts);
  };
  const confirm = () => command(duty,{confirmRelief:{
    date,id:report.id,staffId:'B',periods:[0,4],confirmed:true,
  }});
  const revision = state(duty).revision;
  const plan = (action, body) => call(duty,'stapler',{action,date,revision,...body});
  const open = plan('acquire',{version:0,copyLessons:true});
  const token = open.token;
  const alias = open.staff.find(p => p.name==='Teacher B').id;
  const saved = plan('save',{token,version:open.version,
    lessons:[{...open.lessons[0], teachers:[alias], periods:'4'}]});
  const ready = plan('confirm',{token,version:saved.version});
  assert.equal(prospective(original),true);
  assert.equal(prospective(report),false);
  assert.throws(confirm,/No linked/);
  const forged = state(duty).data;
  forged.days[date].staplerDate = date;
  assert.throws(() => command(duty,forged),/applying a STAPLER/);
  command(duty,{applyStapler:{date,token,revision,version:ready.version,reviewedStarts:ready.schoolPeriodStarts}});
  assert.equal(prospective(original),false);
  assert.equal(prospective(report),true);
  assert.equal(prospective({...report,periods:[0]}),false);
  assert.equal(prospective({...report,date:next}),false);
  const latest = readRoster(sql);
  assert.equal(latest.days[next].staplerDate,undefined);
  // Older versions stored the application log without a marker on the grid.
  delete latest.days[date].staplerDate;
  writeRoster(sql,latest);
  assert.equal(noticeRoster(sql,date,date).days[date].staplerDate,date);
  assert.equal(prospective(report),true);
  assert.equal(state(teacher).data.days,undefined);
  assert.equal(state(teacher).absenceContacts,undefined);
  contact('duplicate','Teacher B','');
  assert.equal(prospective(report),false);
  assert.throws(confirm,/No linked/);
  contact('duplicate','Different',teacher.email.toUpperCase());
  assert.equal(prospective(report),false);
  assert.throws(confirm,/One active/);
  contact('duplicate','Different','');
  contact('B','Someone else',user('someone').email);
  assert.equal(prospective(report),false);
  assert.throws(confirm,/No linked/);
  contact('B','Someone else',user('someone').email,'Inactive');
  assert.equal(prospective(report),false);
  assert.throws(confirm,/No linked/);
  sql.exec("DELETE FROM contact_profiles WHERE staff='B'");
  contact('current','Teacher',teacher.email);
  assert.equal(prospective(report),false);
  contact('current','Teacher B',teacher.email);
  const draft = confirm().data.days[date];
  assert.equal(prospective(report),false);
  assert.deepEqual(draft.absences.map(a=>[a.staff,a.periods]),[['B','0,4']]);
  assert.doesNotMatch(JSON.stringify(draft.absences), /@gsps|current|Teacher/);
  assert.deepEqual(schedule(draft).demands.map(d=>[d.period,d.absentStaffIds]),[[4,['B']]]);
  assert.equal(schedule(draft).staff.find(p=>p.staffId==='B').hasBaseline,false);
});

test('A local suspended timetable ID cannot be borrowed from another date in the same directory', t => {
  const first = {...datedDay(), started:'', absences:[]};
  first.staff[0].baseline = false;
  const second = {...structuredClone(first), date:next};
  second.staff[0].name = 'Second teacher';
  const {sql, state, command, save} = fixture(t, {
    days:{[date]:first,[next]:second}, onDuty:{[date]:[duty.email],[next]:[duty.email]},
  });
  sql.exec('CREATE TABLE stapler_applied(day TEXT PRIMARY KEY)');
  sql.exec('INSERT INTO stapler_applied VALUES(?),(?)', date, next);
  for (const [id,name,email] of [['current','Teacher A',teacher.email], ['second','Second teacher',other.email]])
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)',id,JSON.stringify({directoryName:name,email}));
  const [one,two] = save(teacher, {alias:'teacher',date,until:next,periods:[4]}).data.absenceCalendar;
  const officer = state(duty);
  const directory = officer.absenceContacts;
  const contact = directory.find(p=>p.email===teacher.email);
  assert.deepEqual(contact.staplerByDate,{[date]:'A'});
  assert.equal(eligibleRelief(one,officer.data.days[date],directory,officer.periodStarts),true);
  assert.equal(eligibleRelief(two,officer.data.days[next],directory,officer.periodStarts),false);
  // Even if a local grid is renamed between reads, the first date's mapping
  // must not make a new target eligible against the old projection.
  assert.equal(eligibleRelief(two,{...officer.data.days[next],staff:first.staff},directory,
    officer.periodStarts),false);
  assert.throws(()=>command(duty,{confirmRelief:{
    id:two.id,date:next,staffId:'A',periods:[4],confirmed:true,
  }}),/No linked/);
});

test('A name match cannot claim a current or historic Deploy identity missing from Contacts', t => {
  const day = {...datedDay(), started:'', absences:[]};
  day.staff[0].baseline = false;
  const {sql,state,command,save} = fixture(t, {days:{[date]:day}});
  sql.exec('CREATE TABLE stapler_applied(day TEXT PRIMARY KEY)');
  sql.exec('INSERT INTO stapler_applied VALUES(?)',date);
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','new',
    JSON.stringify({directoryName:'Teacher A',email:teacher.email}));
  const [row] = save(teacher,{date,alias:'teacher',periods:[4]}).data.absenceCalendar;
  const review = () => {
    const s = state(duty);
    return eligibleRelief(row,s.data.days[date],s.absenceContacts,s.periodStarts);
  };
  assert.equal(review(),true);
  for (const edition of [
    {teachers:[{id:'T1',staffId:'A',ttbName:'Teacher A',status:'Inactive'}]},
    {teachers:[{id:'T1',staffId:'A',ttbName:'Teacher A',status:'Deploy'}]},
    {teachers:[{id:'A',ttbName:'Teacher A',status:'Deploy'}]},
  ]) {
    sql.exec('DELETE FROM publications');
    sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(edition));
    for (const current of [true,false]) {
      if (!current) sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({teachers:[]}));
      assert.equal(review(),false);
      assert.throws(()=>command(duty,{confirmRelief:{
        id:row.id,date,staffId:'A',periods:[4],confirmed:true,
      }}),/No linked/);
    }
  }
  assert.deepEqual(readRoster(sql).days[date].absences,[]);
});

test('A retained or nonbaseline teacher cannot create ordinary cover by manual save or auto relief', t => {
  const day = datedDay();
  day.staff[0].baseline = false;
  assert.equal(reliefTeacher(day,'A',[2,4]),undefined);
  assert.equal(reliefTeacher({...day,staplerDate:next},'A',[2]),undefined);
  assert.equal(reliefTeacher({...day,staplerDate:date},'A',[2,4]).id,'A');
  assert.equal(reliefTeacher({...day,staplerDate:date},'A',[3]),undefined);
  assert.equal(reliefTeacher({...day,staplerDate:date,schoolDay:false},'A',[2]),undefined);
  assert.deepEqual(schedule(day).demands,[]);
  assert.deepEqual(schedule(day).absences,[{staffId:'A',periods:[2]}]);
  assert.throws(()=>run(day,'trial','auto','06:00'),/No lessons/);
  const existing = {...day, assignments:[{demandId:'math_2:A',staffId:'C',origin:'automatic'}]};
  assert.equal(schedule(existing).demands[0].retainedOnly,true);
  assert.deepEqual(run(existing,'trial','auto','06:00').day.assignments, existing.assignments);
  const shared = structuredClone(day);
  shared.lessons[0].teachers.push('B');
  shared.lessons[0].venue = 'Hall';
  shared.absences.push({id:'second',staff:'B',periods:'2'});
  shared.policy.sharedCoverSubjects = ['Math'];
  assert.deepEqual(schedule(shared).demands.map(d=>d.absentStaffIds),[['B']]);
  const {state, command, sql} = fixture(t, {days:{[date]:day}});
  const attempt = state(duty).data;
  attempt.days[date].assignments.push({demandId:'math_2:A',staffId:'B',origin:'manual'});
  assert.throws(()=>command(duty,attempt),/No matching timetable/);
  assert.deepEqual(readRoster(sql).days[date],day);
  writeRoster(sql,{...readRoster(sql),days:{[date]:existing}});
  const replace = state(duty).data;
  replace.days[date].assignments = [{demandId:'math_2:A',staffId:'B',origin:'manual'}];
  assert.throws(()=>command(duty,replace),/No matching timetable/);
  const skip = state(duty).data;
  skip.days[date].assignments = [];
  skip.days[date].manualNoCover = ['math_2:A'];
  skip.days[date].noCoverReasons = {'math_2:A':'Unavailable'};
  assert.throws(()=>command(duty,skip),/No matching timetable/);
  assert.deepEqual(readRoster(sql).days[date],existing);
});

test('A returning co-teacher releases shared cover even when only the other teacher was listed', t => {
  const { sql } = fixture(t, {});
  const key = 'math_2:shared';
  for (const mode of ['unfilled','assigned','skipped','prior rule']) {
    const day = datedDay();
    day.staff[0].baseline = false;
    day.lessons[0].teachers.push('B');
    day.lessons[0].venue = 'Hall';
    day.absences.push({id:'second',staff:'B',periods:'2'});
    day.policy.sharedCoverSubjects = mode==='prior rule' ? [] : ['Math'];
    if (mode==='assigned' || mode==='prior rule')
      day.assignments=[{demandId:key,staffId:'C',origin:'manual'}];
    if (mode==='skipped') {
      day.manualNoCover = [key];
      day.noCoverReasons = {[key]:'Covered'};
    }
    const rows = display(day);
    assert.deepEqual(rows.map(row=>row.absent),['Teacher B'],mode);
    const data = {days:{[date]:day},onDuty:{[date]:[duty.email]},
      archive:[{date,id:crypto.randomUUID(),rows}],published:{[date]:rows}};
    protectAbsences({},data);
    assert.deepEqual(data.archive[0].sharedAbsences,{[key]:['A','B']},mode);
    const released = releaseAbsence(sql,{releaseAbsence:{
      date,id:'existing',periods:[2],confirmed:true,
    }},data,duty);
    assert.deepEqual(released.published[date],[],mode);
    assert.deepEqual(released.days[date].assignments,[],mode);
    assert.deepEqual(released.days[date].manualNoCover || [],[],mode);
    assert.deepEqual(released.days[date].absences,[day.absences[1]],mode);
    assert.deepEqual(released.archive[0].rows,rows,mode);
    assert.equal(released.archive.length,2,mode);
  }
});

test('Only a confirmed, ID matched absence adds unstarted periods once and leaves published duties intact', (t) => {
  const day = datedDay();
  const published = { [date]: display(day) };
  const { sql, state, save, command } = fixture(t, { days: { [date]: day }, published });
  sql.exec("INSERT INTO contact_profiles VALUES('A',?)", JSON.stringify({
    directoryName: 'A different name', email: teacher.email,
  }));
  const power = { ...user('power'), role: 'power' };
  sql.exec("INSERT INTO module_members VALUES('roster',?,'power')", power.email);
  const [report] = save(teacher, { date, alias: 'teacher', periods: [0, 1, 2, 4] }).data.absenceCalendar;
  const officer = state(duty);
  const preview = previewRelief(report, day, officer.absenceContacts, officer.periodStarts);
  assert.deepEqual(preview.selected, [0, 4]);
  assert.deepEqual(preview.lessons.map((d) => d.period), [4]);
  assert.equal(state(power).absenceContacts[0].id, undefined);
  assert.equal(state(teacher).absenceContacts, undefined);
  const item = { id: report.id, date, confirmed: true, periods: [0, 4], staffId: 'A' };
  const confirm = (actor, edit = {}) => command(actor, { confirmRelief: { ...item, ...edit } });
  for (const actor of [teacher, power, other]) assert.throws(() => confirm(actor), /assigned SMC/);
  assert.throws(() => confirm(duty, { confirmed: false }), /Confirm one/);
  assert.throws(() => confirm(duty, { date: next }), /assigned SMC/);
  assert.throws(() => confirm(duty, { staffId: 'B' }), /changed/);
  assert.throws(() => confirm(duty, { periods: [0, 1, 2, 4] }), /changed/);
  assert.throws(() => command(duty, { confirmRelief: item, days: {} }), /Confirm one/);
  assert.throws(() => command(duty, { confirmRelief: item }, 0), { status: 409 });
  assert.deepEqual(readRoster(sql).days[date], day);
  const result = confirm(duty);
  const draft = result.data.days[date];
  assert.deepEqual(draft.absences.map((r) => r.periods), ['2', '0,4']);
  assert.deepEqual(schedule(draft).demands.map((d) => d.period), [2, 4]);
  assert.deepEqual(result.data.published, published);
  assert.deepEqual(draft.assignments, []);
  assert.throws(() => confirm(duty), /No new unstarted/);
  const [audit] = sql.exec('SELECT * FROM suite_history WHERE revision=2');
  assert.equal(audit.actor, duty.email);
  assert.ok(audit.action.includes(report.id) && audit.action.includes('P0, P4'));
  save(teacher, { id: report.id, cancel: true });
  assert.deepEqual(readRoster(sql).days[date], draft);
  const id = draft.absences.at(-1).id;
  command(teacher, { releaseAbsence: { date, id, periods: [4], confirmed: true } });
  assert.deepEqual(readRoster(sql).days[date].absences.map((r) => r.periods), ['2', '0']);
});

for (const extra of [1,512]) test('Confirmation reads one draft and preserves ' + extra + ' other reports', async t => {
  const day = {...datedDay(),absences:[]};
  Object.assign(day.staff[1],{employmentCapRequired:true,actualWeeklyOccupied:9,actualWeeklyCap:10});
  const otherDay = {...datedDay(),date:next};
  const reports = [{id:'selected',date,periods:[4],email:teacher.email,leaveSchoolEarly:true},
    ...Array.from({length:extra},(_,i)=>({id:'private'+i,date:next,periods:[4],email:user('away'+i).email}))];
  const {sql,suite,state} = fixture(t,{
    days:{[date]:day,[next]:otherDay},absenceCalendar:reports,
    onDuty:{[date]:[duty.email],[next]:[duty.email]},
    visibility:{[date]:true,[next]:false},
    published:{[date]:[],[next]:display(otherDay)},
    archive:[{id:'current',date,at:5,rows:[]},{id:'other',date:next,at:6,rows:display(otherDay)}],
    runs:[{id:'run',date:next,at:7}],
  });
  sql.exec("INSERT INTO contact_profiles VALUES('A',?)",JSON.stringify({directoryName:'Teacher A',email:teacher.email}));
  const before = readRoster(sql), ctx = state(duty);
  const changed = [];
  const school = {suite,ctx:{storage:{transactionSync:fn=>fn()}},
    rosterChanged:revision=>changed.push(revision),scheduleExpiry:async()=>{}};
  const submit = changes => suiteRequest(school,new Request('https://local.test/save',{
    method:'POST',body:JSON.stringify({
      expectedActor:duty.email,expectedRole:duty.role,revision:0,confirmationPatch:true,
      data:{confirmRelief:{date,id:'selected',staffId:'A',periods:[4],confirmed:true}},
      ...changes,
    }),
  }),{user:duty},'roster','save');
  assert.equal((await submit({expectedActor:teacher.email})).status,403);
  assert.equal((await submit({expectedRole:'admin'})).status,403);
  const read = [], written = [], exec = sql.exec;
  sql.exec = (query,...params) => {
    const rows = exec(query,...params);
    if (/FROM suite_roster_data/.test(query)) read.push(...rows.map(r=>r.part));
    if (/INTO suite_roster_data/.test(query)) written.push(params[0]);
    if (/FROM roster_absence_rows/.test(query) && !query.includes('count(*)'))
      assert.ok(rows.every(r=>r.date===date));
    return rows;
  };
  const response = await submit();
  sql.exec = exec;
  const result = await response.json();
  assert.equal(response.status,200,JSON.stringify(result));
  assert.deepEqual(read,['index','day/'+date,'publish/'+date]);
  assert.deepEqual(written,['day/'+date,'index']);
  assert.equal(result.data,undefined);
  assert.equal(JSON.stringify(result).includes('private'),false);
  assert.equal(result.absences[0].lseReportId,'selected');
  assert.equal(result.timetableAbsences.length,1);
  assert.equal((await submit()).status,409);
  assert.deepEqual(changed,[1]);
  const saved = readRoster(sql);
  assert.deepEqual(saved,{...before,days:{...before.days,[date]:{...day,absences:result.absences}}});
  assert.equal(state(teacher).timetableAbsences.some(r=>r.date===date),true);
  // Preserve the second date and publication history. Clear expired requests
  // and reservations for the changed date, including when none remain.
  ctx.data.days[date].peerReservations = [{staffId:'A'}];
  ctx.exchange = {[date]:{requests:['old']},[next]:{requests:['keep']}};
  assert.throws(()=>applyConfirmation(ctx,result,next),/Refresh/);
  applyConfirmation(ctx,result,date);
  assert.deepEqual(ctx.data,state(duty).data);
  assert.deepEqual(ctx.exchange,{[next]:{requests:['keep']}});
  assert.deepEqual(ctx.timetableAbsences.map(r=>r.date).sort(),[date,next]);
  assert.throws(()=>applyConfirmation(ctx,result,date),/Refresh/);
});

function reviewedPair(t,shared=false) {
  const day = {...datedDay(),absences:[]};
  if (shared) day.lessons = [{id:'form',subject:'FORM',venue:'Room',className:'1A',periods:'4',teachers:['A','B']}];
  else day.lessons.push({id:'art',subject:'Art',className:'1B',periods:'4',teachers:['B']});
  const {sql,state,call} = fixture(t,{days:{[date]:day},absenceCalendar:[
    {id:'a',date,email:teacher.email,periods:[4]},
    {id:'b',date,email:other.email,periods:[4]},
  ]});
  for (const [id,email] of [['A',teacher.email],['B',other.email]])
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)',id,JSON.stringify({directoryName:'Teacher '+id,email}));
  const ctx = state(duty);
  const requests = ctx.data.absenceCalendar.map(row=>{
    const preview = previewRelief(row,day,ctx.absenceContacts,ctx.periodStarts);
    return {
      revision:ctx.revision,expectedRole:duty.role,confirmationPatch:true,
      reviewed:confirmationReview(row,day,ctx.periodStarts,preview),
      data:{confirmRelief:{id:row.id,date,staffId:preview.staff.id,periods:preview.selected,confirmed:true}},
    };
  });
  return {ctx,requests,sql,state,call,confirm:request=>call(duty,'save',request)};
}

test('Two independent reviews survive a report burst, retain privacy and apply exactly once', t=>{
  const {ctx,requests:[first,second],state,call,confirm} = reviewedPair(t);
  assert.equal(confirm(first).revision,1);
  for (const day of [date,next]) call(user('new'),'report',{
    requestId:crypto.randomUUID(),revision:0,absenceEntry:{date:day,alias:'new',periods:[3]},
  });
  assert.throws(()=>confirm({...second,reviewed:undefined}),{status:409});
  const result = confirm(second);
  assert.equal(result.rebasedFrom,0);
  assert.equal(result.revision,4);
  assert.deepEqual(result.absences.map(a=>a.staff),['A','B']);
  assert.deepEqual(result.reportRows.map(r=>r.date),[date,date,date]);
  applyConfirmation(ctx,result,date);
  assert.deepEqual(ctx.data,state(duty).data);
  assert.equal(ctx.revision,4);
  assert.throws(()=>confirm(second),{status:409});
  assert.throws(()=>applyConfirmation(ctx,result,date),/Refresh/);
  assert.equal(state(duty).revision,4);
});

test('Concurrent confirmation stops if a co-teacher changes the shared lesson demand', t=>{
  const {requests:[first,second],state,confirm} = reviewedPair(t,true);
  assert.equal(second.reviewed.lessons.length,0);
  confirm(first);
  assert.throws(()=>confirm(second),{status:409});
  assert.deepEqual(state(duty).data.days[date].absences.map(a=>a.staff),['A']);
});

test('Rechecking a stale review rejects a changed report, timings, identity, timetable or history gap', t=>{
  const {requests:[first,second],state,sql,call,confirm} = reviewedPair(t);
  confirm(first);
  for (const change of [
    r=>{r.reviewed.starts[4]='23:59';},
    r=>{r.reviewed.teacher[0]='C';},
    r=>{r.reviewed.lessons[0].classId='Changed';},
    r=>{r.reviewed.report.email=user('otherperson').email;},
    r=>{r.expectedRole=undefined;},
  ]) {
    const stale = structuredClone(second);
    change(stale);
    assert.throws(()=>confirm(stale),{status:409});
  }
  call(other,'report',{revision:1,requestId:crypto.randomUUID(),before:second.reviewed.report,
    absenceEntry:{id:'b',date,alias:'other',periods:[3,4]}});
  assert.throws(()=>confirm(second),{status:409});
  const fresh = state(duty).data.absenceCalendar[1];
  const reviewed = {...second.reviewed,report:fresh,selected:fresh.periods};
  const data = {confirmRelief:{...second.data.confirmRelief,periods:fresh.periods}};
  sql.exec("DELETE FROM suite_history WHERE module='roster' AND revision=1");
  assert.throws(()=>confirm({...second,reviewed,data}),{status:409});
  assert.equal(state(duty).revision,2);
});

test('Any planner edit or publication forces a fresh review, even for unchanged periods', t=>{
  const {requests:[first],state,call,confirm} = reviewedPair(t);
  const admin = {...user('admin'),role:'admin'};
  const {absenceCalendar,...plan} = state(admin).data;
  plan.published[date] = display(plan.days[date]);
  plan.archive = [{id:crypto.randomUUID(),at:new Date().toISOString(),date,rows:plan.published[date]}];
  plan.visibility = {[date]:true};
  call(admin,'save',{revision:0,data:plan});
  assert.throws(()=>confirm(first),{status:409});
  assert.equal(state(duty).revision,1);
});

test('An older browser receives the full permitted view after confirmation', async t => {
  const {sql,suite,state} = fixture(t,{
    days:{[date]:datedDay(),[next]:{...datedDay(),date:next}},
    onDuty:{[date]:[duty.email],[next]:[duty.email]},
    absenceCalendar:[{id:'selected',date,periods:[4],email:teacher.email}],
  });
  sql.exec("INSERT INTO contact_profiles VALUES('A',?)",JSON.stringify({directoryName:'Teacher A',email:teacher.email}));
  const school = {suite,ctx:{storage:{transactionSync:fn=>fn()}},scheduleExpiry:async()=>{}};
  const response = await suiteRequest(school,new Request('https://local.test/save',{
    method:'POST',body:JSON.stringify({expectedActor:duty.email,revision:0,
      data:{confirmRelief:{date,id:'selected',staffId:'A',periods:[4],confirmed:true}}}),
  }),{user:duty},'roster','save');
  const result = await response.json();
  assert.equal(response.status,200);
  assert.equal(result.confirmedDate,undefined);
  assert.ok(result.data.days[next]);
  assert.deepEqual(result.data,state(duty).data);
});

test('Confirmation rejects ambiguous, inactive, detached, suspended and expired timetable links', (t) => {
  const day = datedDay();
  const { sql, state, save, command } = fixture(t, { days: { [date]: day } });
  const [report] = save(teacher, { date, alias: 'teacher', periods: [4] }).data.absenceCalendar;
  const attempt = () => command({ ...user('admin'), role: 'admin' }, {
    confirmRelief: { id: report.id, date, staffId: 'A', periods: [4], confirmed: true },
  });
  const contact = (id, status, email = teacher.email) => sql.exec(
    'INSERT OR REPLACE INTO contact_profiles VALUES(?,?)', id,
    JSON.stringify({ directoryName: 'Teacher A', email, directoryStatus: status }));
  contact('A', 'Inactive');
  assert.throws(attempt, /One active/);
  contact('Z', 'Active');
  assert.throws(attempt, /No linked/);
  contact('A', 'Active', teacher.email.toUpperCase());
  assert.throws(attempt, /One active/);
  const check = (d, now) => previewRelief(report, d, [{ id: 'A', email: teacher.email }], state(duty).periodStarts, now);
  assert.throws(() => check(undefined), /No active timetable/);
  assert.throws(() => check({ ...day, schoolDay: false }), /No active timetable/);
  assert.throws(() => check({ ...day, lessons: [{ ...day.lessons[0], suspended: true }] }), /No active timetable/);
  assert.throws(() => check(day, Date.parse(date + 'T09:00:00+08:00')), /unstarted/);
  contact('Z', 'Inactive');
  contact('A', 'Active');
  assert.equal(attempt().data.days[date].absences.length, 2);
});

test('Weekly quota counts the latest visible duties once. Same totals can hide changed periods.', (t) => {
  const day = datedDay();
  day.assignments = [{ demandId: 'math_2:A', staffId: 'B', origin: 'manual' }];
  const current = display(day);
  const { state } = fixture(t, { days: { [date]: day }, published: { [date]: current },
    visibility: { [date]: true }, archive: [
      { id: crypto.randomUUID(), date, rows: current }, { id: crypto.randomUUID(), date, rows: current },
    ] });
  const history = state(duty).quotaInputs.weeklyGivenByDate;
  assert.deepEqual(history[date], { B: 1 });
  const quotas = [{ id: 'B', name: 'Teacher B', quota: 6 }];
  assert.equal(quotaPreview(quotas, day, history).entries[0].opening, '6');
  assert.equal(quotaPreview(quotas, { ...day, date: next }, history).entries[0].opening, '5');
  assert.equal(publishedCounts([...current, ...current]), null);
  assert.equal(publishedCounts([{ cover: 'Teacher B', period: 2 }]), null);
  assert.equal(reconcileDuties(current, current)('B').comparison, 'Matches');
  const moved = current.map((r) => ({ ...r, period: 4 }));
  assert.deepEqual(reconcileDuties(moved, current)('B'), { comparison: 'Draft differs', published: 1 });
  assert.equal(reconcileDuties(current, undefined)('B').comparison, 'Unpublished');
});

test('Indexed morning reports reopen a full draft before handover and never become timetable records', t => {
  const day = datedDay();
  const history = Array.from({length:512},(_,i)=>({
    date:next,id:crypto.randomUUID(),email:'history'+i+'@gsps.edu.sg',periods:[2],
  }));
  const {sql,save,state} = fixture(t, {days:{[date]:day},absenceCalendar:history});
  sql.exec("INSERT INTO suite_documents VALUES('roster',0,'{}')");
  const reads = [];
  const alarm = {exec(query,...params) {
    const rows = sql.exec(query,...params);
    if (/FROM roster_absence_rows/i.test(query))
      for (const row of rows) if (row.content) reads.push(JSON.parse(row.content).date);
    return rows;
  }};
  const wake = time => runScheduledDraft(alarm,Date.parse(date+'T'+time+':00+08:00'));
  assert.equal(wake('05:30'),true);
  const first = readRoster(sql).days[date].assignments[0];
  assert.equal(first.origin,'automatic');
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)',first.staffId,
    JSON.stringify({directoryName:'Provider',email:teacher.email}));
  save(teacher,{date,alias:'teacher',periods:[2]});
  assert.equal(wake('05:45'),true);
  const after = readRoster(sql);
  assert.equal(after.days[date].assignments.length,1);
  assert.notEqual(after.days[date].assignments[0].staffId,first.staffId);
  assert.equal(wake('06:00'),false);
  assert.equal(wake('06:29'),true);
  assert.deepEqual(reads,[date,date,date]);
  const final = readRoster(sql);
  assert.deepEqual(final.days[date].assignments,after.days[date].assignments);
  assert.deepEqual(final.days[date].absences,day.absences);
  assert.equal(final.absenceCalendar.length,513);
  assert.equal(final.runs.length,3);
  assert.equal('reportedAway' in final.days[date],false);
  assert.equal('reportedAway' in state(duty).data.days[date],false);
  assert.equal(state(other).data.absenceCalendar,undefined);
  assert.deepEqual(final.published,{});
});

test('Server replay uses the latest calendar despite stale revisions and forged derived fields', t => {
  const day = datedDay();
  const {sql,call,command,state} = fixture(t,{days:{[date]:day},runs:[],published:{},archive:[]});
  const base = state(duty);
  const id = crypto.randomUUID(), at = new Date().toISOString();
  const trial = run(day,id,'fill-only',at);
  const chosen = trial.day.assignments[0];
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)',chosen.staffId,
    JSON.stringify({directoryName:'Provider',email:teacher.email}));
  call(teacher,'report',{requestId:crypto.randomUUID(),revision:base.revision,
    absenceEntry:{date,alias:'teacher',periods:[2]}});
  const send = result => command(duty,{...base.data,
    days:{[date]:{...result.day,reportedAway:[]}},runs:[result.report],
  },base.revision);
  assert.throws(()=>send(trial),/Run does not match/);
  const fresh = state(duty);
  const forged = structuredClone(fresh.data);
  forged.absenceCalendar = [];
  forged.days[date].reportedAway = [];
  forged.days[date].assignments = [{...chosen,origin:'manual'}];
  assert.throws(()=>command(duty,forged,base.revision),/calendar entries separately/);
  delete forged.absenceCalendar;
  assert.throws(()=>command(duty,forged,base.revision),/reported an absence/);
  const result = run({...day,reportedAway:[{staffId:chosen.staffId,periods:[2]}]},id,'fill-only',at);
  const saved = send(result);
  assert.notEqual(saved.data.days[date].assignments[0].staffId,chosen.staffId);
  assert.equal('reportedAway' in saved.data.days[date],false);
  const stored = readRoster(sql);
  assert.equal('reportedAway' in stored.days[date],false);
  assert.deepEqual(stored.days[date].absences,day.absences);
  assert.equal(stored.absenceCalendar.length,1);
  assert.deepEqual(stored.runs,[result.report]);
});

test('A started peer duty cannot be removed by editing the start marker or forging unavailability', t => {
  const day = datedDay();
  day.started = '1,2';
  day.assignments = [{demandId:'math_2:A',staffId:'B',origin:'peer'}];
  const {sql,save,command,state} = fixture(t,{days:{[date]:day},runs:[],published:{},archive:[]});
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','B',
    JSON.stringify({directoryName:'Provider',email:teacher.email}));
  const clear = () => {
    const data = state(duty).data;
    data.days[date].started = '';
    data.days[date].reportedAway = [{staffId:'B',periods:[2]}];
    data.days[date].assignments = [];
    command(duty,data);
  };
  assert.throws(clear,/peer/);
  save(teacher,{date,alias:'teacher',periods:[2]});
  assert.throws(clear,/peer/);
  assert.deepEqual(readRoster(sql).days[date],day);
});

test('Shared publication records both classes and releases either absence after row reversal', t => {
  const day = datedDay();
  day.policy.sharedCoverSubjects = ['Math'];
  day.lessons[0].venue = 'Hall';
  day.lessons.push({...day.lessons[0],id:'second',className:'2B · Blue',teachers:['B']});
  day.absences.push({id:'second',staff:'B',periods:'2'});
  day.assignments = [{demandId:'math_2:shared',staffId:'C',origin:'manual'}];
  const {sql,command,state} = fixture(t,{days:{[date]:day}});
  const data = state(duty).data, rows = display(day);
  assert.equal(rows[0].className,'1P + 2B · Blue');
  assert.equal(publishedCounts(rows).C,1);
  data.archive = [{id:crypto.randomUUID(),date,rows,at:new Date().toISOString()}];
  data.published = {[date]:rows};
  data.visibility = {[date]:true};
  command(duty,data);
  const before = readRoster(sql);
  assert.deepEqual(before.archive[0].sharedAbsences,{'math_2:shared':['A','B']});
  before.days[date].lessons.reverse();
  for (const id of ['existing','second']) {
    const after = releaseAbsence(sql,{releaseAbsence:{date,id,periods:[2],confirmed:true}},before,duty);
    assert.deepEqual(after.days[date].assignments,[]);
    assert.deepEqual(after.published[date],[]);
    assert.deepEqual(after.archive[0].rows,rows);
  }
});

test('Old shared decisions in an unknown room cannot be created, redirected or republished', t => {
  const day = datedDay();
  day.policy.sharedCoverSubjects=['Math'];
  day.lessons[0].venue = 'TBC';
  const {sql,command,state} = fixture(t,{days:{[date]:day}});
  const attempted = state(duty).data;
  const assignment = {demandId:'math_2:shared',staffId:'C',origin:'manual'};
  attempted.days[date].assignments=[assignment];
  assert.throws(()=>command(duty,attempted),/No matching timetable/);
  day.assignments = [assignment];
  writeRoster(sql,{...readRoster(sql),days:{[date]:day}});
  const replacement = state(duty).data;
  replacement.days[date].assignments[0].staffId='B';
  assert.throws(()=>command(duty,replacement),/No matching timetable/);
  const next = state(duty).data, rows = display(day);
  next.archive=[{id:crypto.randomUUID(),date,at:new Date().toISOString(),rows}];
  next.published={[date]:rows};
  assert.throws(()=>command(duty,next),/unclear venue/);
  const release = state(duty).data;
  release.days[date].assignments=[];
  command(duty,release);
  assert.equal(display(readRoster(sql).days[date])[0].id,'math_2:A');
});

test('Showing hidden duties checks the venue saved in the publication even after the draft changes',t=>{
  const day=datedDay();
  day.lessons[0].venue='Hall';
  const hidden=[{id:'math_2:shared',period:2,venue:'TBC',className:'1P',subject:'Math',cover:'Teacher C',coverStaffId:'C'}];
  const {command,state,sql}=fixture(t,{days:{[date]:day},published:{[date]:hidden},visibility:{[date]:false}});
  const data=state(duty).data;
  data.visibility[date]=true;
  assert.throws(()=>command(duty,data),/unclear venue/);
  assert.equal(readRoster(sql).visibility[date],false);
  assert.deepEqual(readRoster(sql).published[date],hidden);
});

test('Ordinary duty saves cannot change school calendar or supply arbitrary recess classes',t=>{
  const day=datedDay();
  day.recess={baseName:'Duty',activations:[{id:'plan',from:date,to:date,levels:[1],periodsByLevel:{1:[4]}}]};
  const {command,state,sql}=fixture(t,{days:{[date]:day},recess:day.recess});
  for (const patch of [{verified:false},{schoolDay:false},
    {formClasses:[{name:'1Z',level:1,venue:'New venue'}]}]) {
    const data=state(duty).data;
    Object.assign(data.days[date],patch);
    assert.throws(()=>command(duty,data),/verified school timetable/);
  }
  assert.deepEqual(display(readRoster(sql).days[date]).filter(r=>r.subject==='Recess').map(r=>r.id),['recess:1p:4']);
});
