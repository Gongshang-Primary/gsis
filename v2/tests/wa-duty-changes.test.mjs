import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { emptyDay, schedule, display } from '../public/suite-roster-policy.js';
import { rosterNotices } from '../server/wa-roster.mjs';
import { dispatch, whatsapp } from '../server/wa.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
const date = '2027-01-04',
  sunday = '2027-01-03';
const at = (time, d = time < '12:00' ? date : sunday) => Date.parse(d + 'T' + time + ':00+08:00');
const email = (id) => id.toLowerCase() + '@gsps.edu.sg';
const contact = (id, i, extra = {}) => ({
  id,
  name: 'Test ' + id,
  email: email(id),
  mobile: '8000000' + i,
  ...extra,
});
function setup(t) {
  t.mock.timers.enable({ apis: ['Date'], now: at('15:59') });
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(q, ...args) {
      const rows = db.prepare(q).all(...args);
      rows.toArray = () => rows.slice();
      return rows;
    },
  };
  const env = { ADMIN_EMAILS: email('admin') + ',' + email('second'), WHATSAPP_ACCESS_TOKEN: 'synthetic' };
  const suite = new Suite(sql, env);
  db.exec(
    'CREATE TABLE publications(data TEXT);CREATE TABLE contact_profiles(staff TEXT,data TEXT);UPDATE wa_settings SET enabled=1;',
  );
  const school = {
    sql,
    env,
    suite,
    ctx: { storage: { transactionSync: (f) => f() } },
    async scheduleExpiry() {},
  };
  const contacts = ['A', 'B', 'C', 'S', 'T', 'admin', 'U'].map((id, i) => contact(id, i));
  const sync = () => {
    db.exec('DELETE FROM contact_profiles');
    for (const c of contacts)
      sql.exec(
        'INSERT INTO contact_profiles VALUES(?,?)',
        c.id,
        JSON.stringify({ ...c, directoryName: c.name }),
      );
  };
  sync();
  const day = emptyDay(date);
  day.staff = contacts
    .slice(0, 3)
    .map(({ id, name }) => ({ id, name, group: 'EO', available: '0-16', quota: '4' }));
  day.lessons = [
    { id: 'math', subject: 'Math', venue: 'Hall', className: '4A', teachers: ['A'], periods: '2-3' },
  ];
  day.absences = [{ id: 'away', staff: 'A', periods: '2-3', note: 'PRIVATE' }];
  const data = {
    days: { [date]: day },
    published: {},
    archive: [],
    runs: [],
    onDuty: { [date]: [email('S')], [sunday]: [email('T')] },
  };
  const save = () => writeRoster(sql, data);
  const assign = (id, origin) => {
    day.assignments = id ? schedule(day).demands.map((d) => ({ demandId: d.id, staffId: id, origin })) : [];
    save();
  };
  assign('B', 'automatic');
  const history = () =>
    sql.exec('SELECT id,status,name,recipient,detail FROM wa_jobs ORDER BY rowid').slice();
  async function tick(time, fail = false) {
    const now = at(time);
    t.mock.timers.setTime(now);
    const blocked = [];
    const jobs = rosterNotices({
      now,
      date,
      contacts,
      mode: 'scheduled',
      nextSchoolDay: date,
      data: readRoster(sql),
      onBlocked: (b) => blocked.push(b),
    });
    const actual = [];
    await dispatch(
      school,
      async (_, opts) => {
        const m = JSON.parse(opts.body);
        actual.push({
          to: m.to,
          name: m.template.name,
          body: m.template.components[0].parameters.map((p) => p.text),
        });
        if (fail==='rejected') return Response.json({error:{code:100}},{status:400});
        if (fail) throw Error('interrupted');
        return Response.json({ messages: [{ id: crypto.randomUUID() }] });
      },
      now,
    );
    const result = {
      time,
      absent: day.absences.map((a) => a.staff),
      cover: display(readRoster(sql).days[date]).map((r) => r.coverStaffId + ' ' + r.origin),
      keys: jobs.map((j) => j.key),
      templates: jobs.map((j) => j.templateKey),
      actual,
      blocked,
      history: history().map((h) => h.status),
    };
    assert.doesNotMatch(JSON.stringify(actual), /PRIVATE/);
    return result;
  }
  return { sql, contacts, sync, day, data, assign, tick, save, history, school };
}
test('Sunday handover and equal totals after peer then manual', async (t) => {
  const f = setup(t);
  let rows = [];
  for (const [time, id, origin] of [
    ['15:59'],
    ['16:00'],
    ['16:30'],
    ['17:00', 'C', 'peer'],
    ['17:30', 'B', 'manual'],
    ['18:00'],
  ]) {
    if (id) f.assign(id, origin);
    rows.push(await f.tick(time));
  }
  assert.deepEqual(
    rows.map((r) => r.actual.length),
    [0, 1, 0, 1, 1, 0],
  );
});
const targets = (result) => result.actual.map((m) => m.to).sort();
test('Recipient eligibility and duty substitution', async (t) => {
  const f = setup(t);
  const valid = () => assert.equal(f.data.onDuty[sunday][0], email('T'));
  valid();
  f.data.onDuty[date] = [email('S'), email('S'), email('missing')];
  f.save();
  assert.deepEqual(targets(await f.tick('16:00')), ['6580000003']);
  f.data.onDuty[date] = [email('S'), email('T')];
  f.save();
  assert.deepEqual(targets(await f.tick('16:30')), ['6580000004']);
  f.data.onDuty[date] = [];
  f.save();
  assert.deepEqual(targets(await f.tick('17:00')), []);
});
for (const why of [
  'ambiguous mobile',
  'ambiguous email',
  'inactive',
  'invalid mobile',
  'closed',
  'suspended',
  'empty',
]) {
  test('Eligibility: ' + why, async (t) => {
    const f = setup(t),
      s = f.contacts[3],
      u = f.contacts[6];
    if (why === 'ambiguous mobile') u.mobile = s.mobile;
    if (why === 'ambiguous email') u.email = s.email;
    if (why === 'inactive') {
      s.directoryStatus = 'Inactive';
      s.status = 'Inactive';
    }
    if (why === 'invalid mobile') s.mobile = '00000000';
    if (why === 'closed') f.day.schoolDay = false;
    if (why === 'suspended') {
      f.day.assignments = [];
      f.day.lessons[0].suspended = true;
    }
    if (why === 'empty') {
      f.day.assignments = [];
      f.day.absences = [];
      f.day.lessons = [];
    }
    f.sync();
    f.save();
    assert.deepEqual(targets(await f.tick('16:00')), []);
  });
}
test('First morning and handover checks, actual slot sequence', async (t) => {
  const f = setup(t);
  const rows = [];
  for (const time of ['05:30', '05:45', '06:00', '06:15', '06:29', '06:30', '06:31'])
    rows.push(await f.tick(time));
  assert.deepEqual(
    rows.map((r) => r.actual.length),
    [0, 1, 0, 0, 0, 1, 0],
  );
  assert.deepEqual(rows[5].templates, ['smc_attention']);
});
for (const outcome of ['final', 'gaps', 'late']) {
  test('06:29 versus 06:30 ' + outcome, async (t) => {
    const f = setup(t);
    if (outcome === 'gaps') f.assign(null);
    f.data.runs.push({
      id: 'final',
      date,
      at: new Date(at(outcome === 'late' ? '06:30' : '06:29')).toISOString(),
    });
    f.save();
    const before = await f.tick('06:29');
    assert.deepEqual(targets(before), []);
    const after = await f.tick('06:30');
    assert.deepEqual(targets(after), ['6580000003']);
    assert.deepEqual(after.templates, [
      { final: 'relief_final', gaps: 'relief_manual_review', late: 'smc_attention' }[outcome],
    ]);
    delete f.school.lastNoticeTick;
    assert.deepEqual(targets(await f.tick('06:30')), []);
  });
}
test('Accepted then changed absent identity alone with equal totals', async (t) => {
  const f = setup(t);
  const rows = [await f.tick('16:00')];
  for (const [time, id] of [
    ['16:30', 'C'],
    ['17:00', 'A'],
  ]) {
    f.day.absences[0].staff = id;
    f.day.lessons[0].teachers = [id];
    f.day.assignments = [];
    f.assign('B', 'automatic');
    rows.push(await f.tick(time));
  }
  assert.deepEqual(
    rows.map((r) => r.actual.length),
    [1, 1, 1],
  );
});
test('A to B to A, coverage count changes then reverts', async (t) => {
  const f = setup(t);
  const rows = [await f.tick('16:00')];
  f.day.absences = [];
  f.assign(null);
  rows.push(await f.tick('16:30'));
  f.day.absences = [{ id: 'away', staff: 'A', periods: '2-3', note: 'PRIVATE' }];
  f.assign('B', 'automatic');
  rows.push(await f.tick('17:00'));
  assert.deepEqual(
    rows.map((r) => r.actual.length),
    [1, 1, 1],
  );
});
test('No replay on restart after an uncertain submission', async (t) => {
  const f = setup(t);
  assert.deepEqual(targets(await f.tick('16:00', true)), ['6580000003']);
  delete f.school.lastNoticeTick;
  assert.deepEqual(targets(await f.tick('16:00')), []);
  assert.deepEqual(targets(await f.tick('16:30')), []);
  assert.deepEqual(
    f.history().map((x) => x.status),
    ['uncertain'],
  );
});
import { runScheduledDraft } from '../server/suite-roster-scheduler.mjs';
test('Real scheduler once at 06:29 then one 06:30 final', async (t) => {
  const f = setup(t);
  f.sql.exec("INSERT OR IGNORE INTO suite_documents(module,revision,data) VALUES('roster', 8, '{}')");
  t.mock.timers.setTime(at('06:29'));
  assert.equal(runScheduledDraft(f.sql, at('06:29')), true);
  assert.equal(runScheduledDraft(f.sql, at('06:29')), false);
  assert.equal(readRoster(f.sql).runs.length, 1);
  assert.deepEqual(targets(await f.tick('06:29')), []);
  const r = await f.tick('06:30');
  assert.deepEqual(r.templates, ['relief_final']);
  assert.deepEqual(targets(r), ['6580000003']);
});
for (const why of ['duty substitution', 'changed absent identity', 'changed peer']) {
  test('Queued summary revalidation: ' + why, async (t) => {
    const f = setup(t);
    const [job] = rosterNotices({
      date,
      now: at('16:00'),
      contacts: f.contacts,
      mode: 'scheduled',
      nextSchoolDay: date,
      data: f.data,
    });
    f.sql.exec(
      "INSERT INTO wa_jobs(id, name, status, due, payload) VALUES (?, ?, 'queued', ?, ?)",
      job.key,
      job.templateKey,
      job.dueAt,
      JSON.stringify(job),
    );
    if (why === 'duty substitution') {
      f.data.onDuty[date] = [email('T')];
      f.save();
    }
    if (why === 'changed absent identity') {
      f.day.absences[0].staff = 'C';
      f.day.lessons[0].teachers = ['C'];
      f.day.assignments = [];
      f.assign('B', 'automatic');
    }
    if (why === 'changed peer') f.assign('C', 'peer');
    assert.deepEqual(targets(await f.tick('16:01')), []);
    assert.equal(f.history()[0].status, 'cancelled');
  });
}
test('Morning equal totals after peer change', async (t) => {
  const f = setup(t);
  const rows = [await f.tick('05:45')];
  f.assign('C', 'peer');
  rows.push(await f.tick('06:00'));
  rows.push(await f.tick('06:15'));
  assert.deepEqual(
    rows.map((r) => r.actual.length),
    [1, 1, 0],
  );
});

test('Private notes, input order, and a new clock slot alone do not send updates', async (t) => {
  const f = setup(t);
  const first = await f.tick('16:00');
  assert.equal(first.actual.length, 1);
  assert.match(first.actual[0].body.join(' '), /Draft at 16:00 SGT/);
  f.day.absences[0].note = 'PRIVATE changed';
  f.day.assignments.reverse();
  f.save();
  assert.deepEqual(targets(await f.tick('16:30')), []);
  assert.deepEqual(targets(await f.tick('05:45')), []);
  f.assign('B', 'peer');
  const peer = await f.tick('06:00');
  assert.match(peer.actual[0].body.join(' '), /Peer cover 2/);
  assert.doesNotMatch(peer.actual[0].body.join(' '), /PRIVATE|@gsps|Test B/);
  assert.deepEqual(targets(await f.tick('06:15')), []);
});
test('Visibility and an unpublished edit are separate states', async (t) => {
  const f = setup(t);
  await f.tick('16:00');
  f.data.visibility = { [date]: true };
  f.data.published[date] = display(f.day);
  f.save();
  assert.match((await f.tick('16:30')).actual[0].body.join(' '), /Published cover/);
  f.assign('C', 'manual');
  assert.match((await f.tick('17:00')).actual[0].body.join(' '), /Draft changes.*Manual cover 2/);
  assert.deepEqual(targets(await f.tick('17:30')), []);
});
test('A different assignment still waits for an uncertain submission to be resolved', async (t) => {
  const f = setup(t);
  await f.tick('16:00', true);
  f.assign('C', 'peer');
  assert.deepEqual(targets(await f.tick('16:30')), []);
  assert.deepEqual(
    f.history().map((x) => x.status),
    ['uncertain'],
  );
});
test('Only the preceding calendar day can start a Monday summary',async t=>{
  const f=setup(t);
  const sent=[];
  for(const stamp of ['2027-01-01T16:00','2027-01-02T16:00','2027-01-03T15:59','2027-01-03T16:00','2027-01-03T16:30']) {
    const now=Date.parse(stamp+':00+08:00');
    t.mock.timers.setTime(now);
    await dispatch(f.school,async (_,opts)=>{
      const m=JSON.parse(opts.body);
      sent.push([stamp,m.to===('65'+f.contacts[3].mobile)?'Monday officer':'other']);
      return Response.json({messages:[{id:crypto.randomUUID()}]});
    },now);
  }
  assert.deepEqual(sent,[['2027-01-03T16:00','Monday officer']]);
});

test('a premature evening job retained from an earlier build stops before the provider',async t=>{
  const f=setup(t);
  const [job]=rosterNotices({date,now:at('16:00'),contacts:f.contacts,mode:'scheduled',data:f.data});
  const friday=at('16:00','2027-01-01');
  job.dueAt=friday;
  f.sql.exec("INSERT INTO wa_jobs(id,name,status,due,payload) VALUES(?,?,'queued',?,?)",
    job.key,job.templateKey,friday,JSON.stringify(job));
  t.mock.timers.setTime(friday+60000);
  let attempts=0;
  await dispatch(f.school,async()=>{attempts++;return Response.json({messages:[{id:'wrong-day'}]});},friday+60000);
  assert.equal(attempts,0);
  assert.equal(f.history()[0].status,'cancelled');
});

test('an explicitly unverified day cannot trigger a scheduled status',async t=>{
  const f=setup(t);
  f.day.verified=false;
  f.save();
  assert.deepEqual(targets(await f.tick('16:00')),[]);
  assert.deepEqual(targets(await f.tick('06:30')),[]);
});
test('six assigned officers alone receive an empty day status, without adding an administrator',async t=>{
  const f=setup(t);
  const officers=Array.from({length:6},(_,i)=>contact('officer'+i,i,{mobile:'8100000'+i}));
  f.contacts.push(...officers);
  f.sync();
  f.day.absences=[];
  f.day.assignments=[];
  f.data.onDuty[date]=officers.map(person=>person.email);
  f.save();
  assert.deepEqual(targets(await f.tick('15:59')),[]);
  assert.deepEqual(targets(await f.tick('16:00')),officers.map(p=>'65'+p.mobile));
  assert.deepEqual(targets(await f.tick('16:30')),[]);
  assert.equal(f.data.published[date],undefined);
});
test('a Saturday school day with lessons can receive its own Friday evening status',async t=>{
  const f=setup(t);
  const saturday='2027-01-02', friday=at('16:00','2027-01-01');
  f.data.days[saturday]={...f.day,date:saturday,verified:true,schoolDay:true,assignments:[],absences:[]};
  f.data.onDuty[saturday]=[email('T')];
  f.save();
  const sent=[];
  t.mock.timers.setTime(friday);
  await dispatch(f.school,async (_,opts)=>{
    sent.push(JSON.parse(opts.body).to);
    return Response.json({messages:[{id:crypto.randomUUID()}]});
  },friday);
  assert.deepEqual(sent,['65'+f.contacts[4].mobile]);
  assert.deepEqual(targets(await f.tick('16:00')),['65'+f.contacts[3].mobile]);
});
for (const changed of [false,true]) test('Earlier version already sent a Monday summary on Friday, changed = '+changed,async t=>{
  const f=setup(t);
  const [job]=rosterNotices({date,now:at('16:30'),contacts:f.contacts,mode:'scheduled',data:f.data});
  const friday=at('16:30','2027-01-01');
  f.sql.exec("INSERT INTO wa_jobs(id,at,actor,name,status,due,payload) VALUES(?,?,'Roster','gsis_relief_evening_v2','read',?,NULL)",
    job.key,friday,friday);
  if(changed) f.assign(null);
  assert.deepEqual(targets(await f.tick('16:00')),changed?['6580000003']:[]);
  assert.deepEqual(targets(await f.tick('16:30')),[]);
});
for (const outcome of ['accepted','rejected','uncertain']) test('An administrator retry with status '+outcome+' is scoped to the original officer and date',async t=>{
  const f=setup(t);
  assert.deepEqual((await f.tick('16:00','rejected')).history,['rejected']);
  const [{id}]=f.sql.exec('SELECT id FROM wa_retry');
  const admin={role:'admin',email:email('admin')};
  await whatsapp(f.school,admin,{operation:'retry',expectedActor:admin.email,id,requestId:crypto.randomUUID()},()=>assert.fail());
  const replay=await f.tick('16:01',outcome==='uncertain' ? true : outcome==='rejected' ? 'rejected' : false);
  assert.deepEqual(replay.history,['rejected',outcome]);
  assert.deepEqual(targets(await f.tick('16:30')),[]);
  f.data.onDuty[date].push(email('T'));
  f.assign('C','peer');
  const changed=await f.tick('17:00');
  assert.deepEqual(targets(changed),outcome==='uncertain' ? ['6580000004'] : ['6580000003','6580000004']);
  assert.deepEqual(targets(await f.tick('17:30')),[]);
});

for (const outcome of ['uncertain','accepted']) test('Queued while older dispatch logic was active, after linked retry '+outcome,async t=>{
 const f=setup(t);
 await f.tick('16:00','rejected');const [{id}]=f.sql.exec("SELECT id FROM wa_retry");
 const admin={role:'admin',email:email('admin')};
 await whatsapp(f.school,admin,{operation:'retry',expectedActor:admin.email,id,requestId:crypto.randomUUID()},()=>assert.fail());
 const attempt=await f.tick('16:01',outcome==='uncertain');
 assert.deepEqual(attempt.history,['rejected',outcome]);
 f.assign('C','peer');
 const due=at('16:30');
 const [job]=rosterNotices({date,contacts:f.contacts,data:f.data,mode:'scheduled',now:due});
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(job.summaryState));
 const digest=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
 job.summaryId='duty-summary:'+job.date+':'+encodeURIComponent(job.recipient.id)+':'+digest+':'+job.dueAt;
 f.sql.exec("INSERT INTO wa_jobs(id,at,name,status,due,payload) VALUES(?,?,?,'queued',?,?)",job.summaryId,due,job.templateKey,due,JSON.stringify(job));
 const now=due+61_000;t.mock.timers.setTime(now);
 let attempts=0;
 await dispatch(f.school,async()=>{attempts++;return Response.json({messages:[{id:crypto.randomUUID()}]});},now);
 assert.equal(attempts,outcome==='accepted'?1:0,'History '+f.history().map(h=>h.status).join(', '));
});
test('Only an administrator with the current revision can change the two checks',async t=>{
  const f=setup(t), admin={email:email('admin'),role:'admin'};
  const send=()=>assert.fail('Saving cannot send');
  const read={expectedActor:admin.email,operation:'summaryTimes'};
  const state=await whatsapp(f.school,admin,read,send);
  assert.deepEqual(state.smcSummaryTimes.morning,['05:45','06:00','06:15']);
  const body={...read,operation:'saveSummaryTimes',revision:state.revision,
    smcSummaryTimes:{evening:['21:29','16:04'],morning:['06:29']}};
  await assert.rejects(whatsapp(f.school,{...admin,role:'power'},body,send),e=>e.status===403);
  for(const times of [['16:00','16:00'],['15:59'],['24:00'],['17:0']])
    await assert.rejects(whatsapp(f.school,admin,{...body,smcSummaryTimes:{evening:times,morning:[]}},send),e=>e.status===400);
  const changed=await whatsapp(f.school,admin,body,send);
  assert.deepEqual(changed.smcSummaryTimes.evening,['16:04','21:29']);
  assert.equal(changed.enabled,state.enabled);
  assert.equal(changed.revision,state.revision+1);
  await assert.rejects(whatsapp(f.school,admin,body,send),e=>e.status===409);
  assert.deepEqual(targets(await f.tick('16:00')),[]);
  assert.deepEqual(targets(await f.tick('16:04')),['6580000003']);
  assert.deepEqual(targets(await f.tick('21:29')),[]);
  f.assign('C','peer');
  assert.deepEqual(targets(await f.tick('06:29')),['6580000003']);
});

test('Early and late checks stay on the intended date and expire within thirty minutes',t=>{
  const f=setup(t);
  const smcSummaryTimes={evening:['21:29','21:30','23:59'],morning:['00:00','06:29']};
  for (const [time,end] of [['21:29','21:59'],['21:30','22:00'],['23:59','00:00'],['00:00','00:30'],['06:29','06:30']]) {
    const [job]=rosterNotices({mode:'scheduled',smcSummaryTimes,contacts:f.contacts,date,data:f.data,now:at(time)});
    assert.equal(job.dueAt,at(time));
    assert.equal(job.expiresAt,at(end));
    assert.equal(job.recipient.id,'S');
  }
});
