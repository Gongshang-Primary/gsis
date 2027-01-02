import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { recordAbsenceAccounts } from '../server/roster-arrangement-links.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { runScheduledDraft } from '../server/suite-roster-scheduler.mjs';
import { display, emptyDay, schedule } from '../public/suite-roster-policy.js';
import { preferences } from '../server/wa-settings.mjs';
import { reportedAway, eligibleRelief } from '../public/roster-confirm.js';
import { staplerSnapshot } from '../public/suite-stapler.js';
import { updateChoice } from '../public/roster-tools.js';

const date = '2099-01-05';
const actor = (name, role = 'user') => ({ email: name + '@gsps.edu.sg', role });
const admin = actor('admin', 'admin'), a = actor('absent'), b = actor('provider');
const conflict = /absen|unavailable|report|conflict|cannot cover|not available|expired|another teacher/i;

// A needs P3 cover. B teaches P5 only, so B's own P3 report must block
// cover without creating another demand, or requiring an officer to link it.
function morning(t, later = false, needed = '3', available = '0-16') {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec(query, ...args) {
    const rows = db.prepare(query).all(...args);
    rows.toArray = () => rows.slice();
    return rows;
  }};
  const suite = new Suite(sql, { ADMIN_EMAILS: admin.email + ',second@gsps.edu.sg' });
  db.exec("CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT); INSERT INTO suite_documents VALUES ('roster',0,'{}')");
  const day = emptyDay(date);
  // The extended day cases exercise explicitly enabled duties up to P39.
  day.policy.reliefPeriods=Array.from({length:40},(_,p)=>p);
  for (const [id, person] of [['A', a], ['B', b]]) {
    const name = 'Teacher ' + id;
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)', id, JSON.stringify({ directoryName: name, email: person.email }));
    day.staff.push({ id, name, group: 'EO', quota: '6', available });
  }
  day.lessons = [
    { id: 'math', subject: 'Math', className: '1P', teachers: ['A'], periods: needed },
    { id: 'science', subject: 'Science', className: '2B', teachers: ['B'], periods: '5' },
  ];
  if (later) {
    day.staff.push({id:'C',name:'Teacher C',group:'EO',quota:'6',available:'0-16'});
    day.lessons.push({id:'later',subject:'Art',className:'1P',teachers:['A'],periods:'6'});
  }
  day.absences = [{ id: 'cover', staff: 'A', periods: later ? '3,6' : needed }];
  recordAbsenceAccounts(sql,{},{days:{[date]:day}});
  writeRoster(sql, { days: { [date]: day }, archive: [], published: {}, visibility: {}, runs: [] });
  function transaction(fn) {
    db.exec('BEGIN');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  const read = () => readRoster(sql);
  const state = person => suite.run('roster', 'state', person);
  const send = (person, action, body) => transaction(() => suite.run('roster', action, person,
    { expectedActor: person.email, revision: state(person).revision, ...body }));
  const save = (person, data) => send(person, 'save', { data });
  const report = (day = date, periods = [3]) => send(b, 'report', {
    requestId: crypto.randomUUID(), absenceEntry: { alias: 'provider', date: day, periods },
  }).rows[0];
  const legacy = (start='',end='') => send(b, 'report', {
    requestId:crypto.randomUUID(), absenceEntry:{alias:'provider', date, start, end},
  }).rows[0];
  const timetable = changes => {
    const options=preferences(sql);
    Object.assign(options.timing.periodStarts,changes);
    sql.exec('INSERT OR REPLACE INTO wa_preferences VALUES(1,?)',JSON.stringify(options));
  };
  const cancel = before => send(b, 'report', {
    requestId: crypto.randomUUID(), before, absenceEntry: { id: before.id, cancel: true },
  });
  const wake = (time = '06:29') => transaction(() =>
    runScheduledDraft(sql, Date.parse(date + 'T' + time + ':00+08:00')));
  function manual() {
    const data = read();
    updateChoice(data.days[date], schedule(day).demands[0].id, 'B', '', 'assign');
    save(admin, data);
  }
  const block = () => state(a).exchange[date].blocks.find(row => row.label.startsWith('P'+needed.split('-')[0]));
  function ask() {
    save(a, { lessonAction: { action: 'ask', date, id: block().id, recipientId: 'B' } });
    return state(b).exchange[date].requests[0].id;
  }
  const accept = id => save(b, { lessonAction: { action: 'accept', date, id } });
  function publish(visible = true) {
    const data = read(), rows = display(data.days[date]);
    data.archive.push({ date, id: crypto.randomUUID(), at: new Date().toISOString(), rows });
    data.published[date] = rows;
    data.visibility[date] = visible;
    save(admin, data);
  }
  const seed = data => writeRoster(sql,data);
  return { read, state, report, legacy, timetable, cancel, wake, manual, block, ask, accept, publish, save, seed };
}

test('A free-period report blocks scheduled cover without creating another absence or demand', t => {
  const f = morning(t);
  f.report();
  f.wake();
  const day = f.read().days[date];
  assert.deepEqual(day.absences.map(r => r.staff), ['A']);
  assert.equal(schedule(day).demands.length, 1);
  assert.deepEqual(day.assignments, []);
});

test('A new manual choice cannot bypass a reported period', t => {
  const f = morning(t);
  f.report();
  assert.throws(f.manual, conflict);
  assert.deepEqual(f.read().days[date].assignments, []);
});

test('Peer choices and new requests exclude an absent provider', t => {
  const f = morning(t);
  f.report();
  assert.throws(f.ask, conflict);
  assert.deepEqual(f.block().choices, []);
});

test('A report between a peer request and acceptance blocks the acceptance', t => {
  const f = morning(t);
  const request = f.ask();
  f.report();
  assert.throws(() => f.accept(request), conflict);
  assert.deepEqual(f.read().days[date].assignments, []);
});

for (const origin of ['manual', 'peer']) {
  test('A late report preserves ' + origin + ' work but stops publication until resolved', t => {
    const f = morning(t);
    if (origin === 'manual') f.manual();
    else f.accept(f.ask());
    const prior = f.read().days[date].assignments;
    assert.equal(prior[0].origin, origin);
    f.report();
    f.wake();
    assert.deepEqual(f.read().days[date].assignments, prior);
    assert.throws(f.publish, conflict);
    assert.deepEqual(f.read().archive, []);
    assert.deepEqual(f.state(b).data.published, {});
  });
}

test('A late report removes a conflicting unprotected automatic choice on the next draft', t => {
  const f = morning(t);
  f.wake('05:30');
  const first = f.read().days[date].assignments[0];
  assert.equal(first.origin, 'automatic');
  assert.equal(first.staffId, 'B');
  f.report();
  assert.throws(f.publish, conflict);
  f.wake();
  assert.deepEqual(f.read().days[date].assignments, []);
  const latest=f.state(admin).allocationTrail[date].at(-1);
  assert.match(latest.heading,/Scheduler/);
  assert.equal(latest.rows[0].retained,false);
  assert.match(latest.rows[0].text,/Reopened.*Unfilled/);
});

test('A late report leaves the last publication and protected duties intact', t => {
  const f = morning(t);
  f.wake('05:30');
  f.publish();
  const before = f.read();
  assert.equal(before.days[date].assignments[0].protected, true);
  f.report();
  f.wake();
  const after = f.read();
  assert.deepEqual(after.published, before.published);
  assert.deepEqual(after.archive, before.archive);
  assert.deepEqual(after.days[date].assignments, before.days[date].assignments);
  assert.throws(f.publish, conflict);
});

test('A hidden publication cannot become visible while the provider is absent', t => {
  const f = morning(t);
  f.manual();
  f.publish(false);
  f.report();
  const data = f.read();
  data.visibility[date] = true;
  assert.throws(() => f.save(admin, data), conflict);
  assert.deepEqual(f.state(b).data.published, {});
});

test('A different date, a different period and a cancelled report leave P3 available', t => {
  const f = morning(t);
  f.cancel(f.report());
  f.report('2099-01-06');
  f.report(date, [4]);
  f.wake();
  f.publish();
  assert.equal(f.state(b).data.published[date][0].cover, 'Teacher B');
});

test('An Admin can release a conflicting peer duty without ending the original absence', t => {
  const f = morning(t);
  f.accept(f.ask());
  const clear = () => {
    const data = f.read();
    data.days[date].assignments = [];
    f.save(admin, data);
  };
  assert.throws(clear, /peer|protected/i);
  f.report();
  clear();
  const after = f.read();
  assert.deepEqual(after.days[date].assignments, []);
  assert.deepEqual(after.days[date].absences.map(r => r.staff), ['A']);
  assert.equal(after.absenceCalendar[0].email, b.email);
  assert.equal(f.state(a).exchange[date].requests[0].status, 'replaced');
});

test('only a visible, unchanged past duty can carry forward during a later correction', t => {
  const f = morning(t,true);
  f.accept(f.ask());
  f.publish();
  const first = f.read().published[date];
  f.report();
  const early = f.read();
  early.days[date].started = '3';
  f.save(admin,early);
  assert.throws(f.publish,conflict);
  t.mock.method(Date,'now',()=>Date.parse(date+'T09:15:00+08:00'));
  const clear = f.read();
  clear.days[date].assignments = [];
  assert.throws(()=>f.save(admin,clear), /peer|started/);
  const data = f.read(), day = data.days[date];
  const p6 = schedule(day).demands.find(x => x.period === 6);
  updateChoice(day,p6.id,'C','','assign');
  f.save(admin,data);
  f.publish();
  const after = f.read();
  assert.deepEqual(after.published[date].find(r => r.period === 3), first.find(r=>r.period === 3));
  assert.equal(f.state(b).data.published[date].find(r=>r.period === 6).cover,'Teacher C');
  after.visibility[date] = false;
  f.save(admin, after);
  const reveal = f.read();
  reveal.visibility[date] = true;
  assert.throws(()=>f.save(admin,reveal),conflict);
});


for (const [kind,clock] of [['all day',[]],['one minute overlap',['08:59','09:01']]]) {
  test('A late '+kind+' report prevents cover without creating relief demand', t => {
    const f=morning(t);
    f.wake('05:30');
    assert.equal(f.read().days[date].assignments[0].staffId,'B');
    const report=f.legacy(...clock);
    assert.throws(f.publish, conflict);
    f.wake('06:00');
    const day=f.read().days[date];
    assert.deepEqual(day.assignments,[]);
    assert.deepEqual(day.absences.map(a=>a.staff),['A']);
    assert.equal(Object.hasOwn(day,'reportedAway'),false);
    const state=f.state(admin);
    assert.equal(eligibleRelief(report,day,state.absenceContacts,state.periodStarts),false);
    assert.throws(f.manual, conflict);
    f.cancel(report);
    f.wake();
    assert.equal(f.read().days[date].assignments[0].staffId,'B');
  });
}

test('School clock changes reach peer requests, staff preview, offline copies and the scheduler', t => {
  const f=morning(t);
  f.timetable({3:'08:25',4:'08:58'});
  const id=f.ask();
  f.legacy('08:25','08:26');
  assert.throws(()=>f.accept(id),conflict);
  const ctx=f.state(admin),day=ctx.data.days[date];
  const away=reportedAway(day,ctx.data.absenceCalendar,ctx.absenceContacts,ctx.periodStarts);
  assert.deepEqual(away,[{staffId:'B',periods:[3]}]);
  const offline=staplerSnapshot(day,ctx);
  assert.deepEqual(offline.data.days[date].reportedAway.map(a=>a.periods),[[3]]);
  assert.doesNotMatch(JSON.stringify(offline),/08:25|08:26|@gsps/);
  f.wake();
  assert.deepEqual(f.read().days[date].assignments,[]);
});

test('A clock report touching either boundary leaves the short P3 available', t => {
  const f=morning(t);
  f.timetable({3:'08:25',4:'08:58'});
  f.legacy('08:00','08:25');
  f.legacy('08:58','09:00');
  f.wake();
  assert.equal(f.read().days[date].assignments[0].staffId,'B');
});

test('P16 ends thirty minutes after the configured last bell', t => {
  const f=morning(t);
  f.timetable({16:'15:10'});
  const {periodStarts,absenceContacts,data}=f.state(admin);
  const away=(start,end)=>reportedAway(data.days[date],[{email:b.email,date,start,end}],absenceContacts,periodStarts);
  assert.deepEqual(away('15:39','15:41'),[{staffId:'B',periods:[16]}]);
  assert.deepEqual(away('15:40','15:45'),[]);
});

for (const [label,clock] of [['whole day',[]],['clock without later timings',['08:30','08:45']]]) {
  for (const [slot,availability] of [['17','0-19'],['39','0-39']]) {
    test(label+' blocks manual, automatic and offline cover at P'+slot, t => {
      const f=morning(t,false,slot,availability);
      const report=f.legacy(...clock);
      assert.throws(f.manual,conflict);
      f.wake();
      const stored=f.read().days[date];
      assert.deepEqual(stored.assignments,[]);
      assert.equal('reportedAway' in stored,false);
      assert.deepEqual(stored.absences.map(row=>row.staff),['A']);
      const ctx=f.state(admin), offline=staplerSnapshot(stored,ctx).data.days[date];
      const state=schedule(offline);
      assert.deepEqual(state.demands.map(d=>d.period),[Number(slot)]);
      const away=state.absences.find(row=>row.reportOnly);
      assert.equal(away.staffId,offline.staff[1].id);
      assert.ok(away.periods.includes(Number(slot)));
      assert.doesNotMatch(JSON.stringify(offline),/@gsps|08:30|08:45/);
      f.cancel(report);
      f.manual();
      f.publish();
      assert.equal(f.read().published[date][0].coverStaffId,'B');
    });
  }

  test(label+' stops a late release at P17 and preserves protected history',t=>{
    const f=morning(t,false,'17','0-19');
    f.wake('05:30');
    f.publish();
    const before=f.read();
    assert.equal(before.published[date][0].coverStaffId,'B');
    f.legacy(...clock);
    f.wake();
    assert.throws(f.publish,conflict);
    const after=f.read();
    assert.deepEqual(after.days[date].assignments,before.days[date].assignments);
    assert.deepEqual(after.published,before.published);
    assert.deepEqual(after.archive,before.archive);
  });

  test(label+' checks the hidden historical duty even after removing its period and teacher',t=>{
    const f=morning(t,false,'39','0-39');
    f.manual();
    f.publish(false);
    // A historical archive can outlive its original timetable. Current
    // editing guards prohibit dropping that absence through a normal save.
    const draft=f.read();
    draft.days[date]=emptyDay(date);
    f.seed(draft);
    f.legacy(...clock);
    const release=f.read();
    release.visibility[date]=true;
    assert.throws(()=>f.save(admin,release),conflict);
    assert.equal(f.read().visibility[date],false);
  });
}

test('A clock report blocks a P16 and P17 peer block when only P17 has no timing',t=>{
  const f=morning(t,false,'16-17','0-19');
  assert.equal(f.block().choices.length,1);
  const request=f.ask();
  f.legacy('08:30','08:45');
  assert.deepEqual(f.block().choices,[]);
  assert.throws(()=>f.accept(request),conflict);
  assert.deepEqual(f.read().days[date].assignments,[]);
});

test('Explicit reports stay limited to P0 through P16, even on a longer timetable',t=>{
  const f=morning(t,false,'17','0-19');
  assert.throws(()=>f.report(date,[17]),/P0 to P16/);
  assert.throws(()=>f.report(date,[39]),/P0 to P16/);
  f.report(date,Array.from({length:17},(_,i)=>i));
  f.manual();
  f.publish();
  assert.equal(f.read().published[date][0].coverStaffId,'B');
  const projected={...f.read().days[date],reportedAway:[{staffId:'B',periods:[40]}]};
  assert.throws(()=>schedule(projected),/reported periods/);
});

test('Historical period boundaries use their recorded clocks without guessing a missing end',t=>{
  const f=morning(t,false,'17','0-19');
  f.timetable({17:'15:40',18:'16:30'});
  const {periodStarts,absenceContacts,data}=f.state(admin);
  const blocked=(start,end)=>reportedAway(data.days[date],[{email:b.email,date,start,end}],
    absenceContacts,periodStarts).flatMap(row=>row.periods).filter(p=>p>16);
  assert.deepEqual(blocked('15:35','15:40'),[19]);
  assert.deepEqual(blocked('16:29','16:30'),[17,19]);
  assert.deepEqual(blocked('16:30','16:31'),[18,19]);
  f.legacy('16:29','16:30');
  assert.throws(f.manual,conflict);
});

test('A late whole day report reopens automatic P17 before publication and covers later free periods',t=>{
  const f=morning(t,false,'17','0-19');
  f.timetable({P21:'17:00'});
  f.wake('05:30');
  assert.equal(f.read().days[date].assignments[0].staffId,'B');
  f.legacy();
  const {data,periodStarts,absenceContacts}=f.state(admin);
  const away=reportedAway(data.days[date],data.absenceCalendar,absenceContacts,periodStarts);
  assert.deepEqual(away,[{staffId:'B',periods:Array.from({length:22},(_,p)=>p)}]);
  assert.throws(f.publish,conflict);
  f.wake();
  assert.deepEqual(f.read().days[date].assignments,[]);
  f.publish();
  assert.equal(f.read().published[date][0].coverStaffId,null);
});

test('Later cover checks timed reports against the complete retained publication clock',t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse(date+'T06:00:00+08:00')});
  const f=morning(t,true);
  f.manual();
  f.publish();
  const {periodStarts}=f.state(admin);
  assert.equal(periodStarts[6],'10:00');
  f.timetable({3:'08:45',6:'10:10'});
  t.mock.timers.setTime(Date.parse(date+'T08:35:00+08:00'));
  f.legacy('10:00','10:05');
  const data=f.read(), day=data.days[date];
  const later=schedule(day).demands.find(d=>d.period===6).id;
  updateChoice(day,later,'B','','assign');
  f.save(admin,data);
  assert.throws(f.publish,conflict);
  assert.equal(f.read().archive.length,1);
  updateChoice(day,later,'C','','assign');
  f.save(admin,data);
  f.publish();
  assert.equal(f.read().published[date].find(row=>row.period===6).coverStaffId,'C');
});
