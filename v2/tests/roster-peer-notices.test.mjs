import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { recordAbsenceAccounts } from '../server/roster-arrangement-links.mjs';
import { dispatch, whatsapp } from '../server/wa.mjs';
import { heldDutyNotices } from '../server/wa-publication.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { display, emptyDay } from '../public/suite-roster-policy.js';

const date = '2099-01-05';
const admin = { email: 'admin@gsps.edu.sg', role: 'admin' };
const duty = { email: 'officer@gsps.edu.sg', role: 'user' };
const quiet = () => ({ id: crypto.randomUUID(), noticeMode: 'quiet' });
const createDay = (...ids) => {
  const day = emptyDay(date);
  day.staff = ['a', 'b', 'c', 'x'].map((id) => ({
    id,
    name: id.toUpperCase(),
    group: 'EO',
    quota: '4',
    available: '1-12',
  }));
  day.lessons = [{ id: 'm', subject: 'Math', className: '2A', periods: '1-3', teachers: ['x'] }];
  day.absences = [{ id: 'away', staff: 'x', periods: '1-3', note: 'PRIVATE' }];
  day.assignments = ids.map((staffId, i) => ({ demandId: 'm_' + (i + 1) + ':x', staffId, origin: 'manual' }));
  return day;
};

// Exercise the same save transaction as the Worker. No credentials or network.
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(q, ...args) {
      const rows = db.prepare(q).all(...args);
      rows.toArray = () => rows.slice();
      return rows;
    },
  };
  const env = { ADMIN_EMAILS: admin.email + ',second@gsps.edu.sg', WHATSAPP_ACCESS_TOKEN: 'fixture' };
  const suite = new Suite(sql, env);
  db.exec(
    'CREATE TABLE contact_profiles(staff TEXT,data TEXT); CREATE TABLE publications(data TEXT); UPDATE wa_settings SET enabled=1',
  );
  for (const [i, id] of ['a', 'b', 'c'].entries())
    sql.exec(
      'INSERT INTO contact_profiles VALUES(?,?)',
      id,
      JSON.stringify({
        directoryName: id.toUpperCase(),
        email: id + '@gsps.edu.sg',
        mobile: '8000000' + i,
      }),
    );
  const transactionSync = (fn) => {
    db.exec('BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };
  const school = { sql, env, suite, ctx: { storage: { transactionSync } }, async scheduleExpiry() {} };
  const call = (operation, values = {}, user = admin) =>
    whatsapp(school, user, { operation, date, expectedActor: user.email, ...values }, () =>
      assert.fail('No provider calls'),
    );
  const read = () => readRoster(sql);
  writeRoster(sql, {
    days: { [date]: createDay('a', 'b') },
    runs: [],
    published: {},
    archive: [],
    onDuty: { [date]: [duty.email] },
  });
  const draft = (...ids) => writeRoster(sql, { ...read(), days: { [date]: createDay(...ids) } });
  const save = (edit, user = admin) => {
    const { data, revision } = suite.run('roster', 'state', user);
    edit(data);
    return transactionSync(() =>
      suite.run('roster', 'save', user, { expectedActor: user.email, revision, data }),
    );
  };
  const publish = (release, user = admin, visible = true) =>
    save((data) => {
      const rows = display(data.days[date]);
      data.published[date] = rows;
      (data.visibility ??= {})[date] = visible;
      data.archive.push({ ...release, date, rows, at: new Date().toISOString() });
    }, user);
  const show = (visible) =>
    save((data) => {
      data.visibility[date] = visible;
    });
  const jobs = () =>
    sql.exec("SELECT payload FROM wa_jobs WHERE status='queued'").map((r) => JSON.parse(r.payload));
  const preview = (mode, user = admin) => call('publicationPreview', { mode }, user);
  const drain = async (fail = false, wake = false) => {
    const submitted = [];
    school.submitted = [];
    if (!wake) school.lastNoticeTick = Math.floor(Date.now() / 60000);
    await dispatch(school, async (_, options) => {
      submitted.push(JSON.parse(options.body).to);
      school.submitted.push(JSON.parse(options.body));
      if (fail) throw Error('Interrupted');
      return Response.json({ messages: [{ id: crypto.randomUUID() }] });
    });
    return submitted;
  };
  return {
    db,
    sql,
    env,
    suite,
    school,
    transactionSync,
    read,
    draft,
    preview,
    call,
    show,
    publish,
    jobs,
    drain,
  };
}
const user = (id) => ({ email: id + '@gsps.edu.sg', role: 'user' });
async function peer(t) {
  const f = fixture(t);
  const { sql, suite } = f;
  f.draft();
  sql.exec(
    'INSERT INTO contact_profiles VALUES(?,?)',
    'x',
    JSON.stringify({ directoryName: 'X', email: 'x@gsps.edu.sg', mobile: '80000003' }),
  );
  recordAbsenceAccounts(sql, {}, readRoster(sql));
  const state = (u) => suite.run('roster', 'state', u);
  const send = (u, data) =>
    f.transactionSync(() =>
      suite.run('roster', 'save', u, { revision: state(u).revision, expectedActor: u.email, data }),
    );
  const action = (who, action, id, more = {}) =>
    send(user(who), { lessonAction: { date, action, id, ...more } });
  const block = state(user('x')).exchange[date].blocks[0];
  const req = action('x', 'ask', block.id, { recipientId: 'b' }).exchange[date].requests[0];
  assert.deepEqual(await f.drain(), ['6580000001']);
  action('b', 'accept', req.id);
  return {
    ...f,
    send,
    state,
    action,
    req,
    rel: (periods) => send(admin, { releaseAbsence: { date, id: 'away', periods, confirmed: true } }),
  };
}
test('Peer only. Grouped save, selective cancellation, remaining cancellation', async (t) => {
  const f = await peer(t);
  await assert.rejects(() => f.preview('all', user('c')));
  const r = await f.preview('all', duty);
  assert.deepEqual(
    r.messages.map((x) => x.name),
    ['B'],
  );
  assert.match(r.messages[0].summary, /P1.*P2.*P3/);
  f.publish(r.release, duty);
  assert.deepEqual(
    f.jobs().map((j) => [j.templateKey, j.recipient.id]),
    [['relief_assignment', 'b']],
  );
  assert.deepEqual(await f.drain(), ['6580000001']);
  assert.deepEqual((await f.preview('all')).messages, []);
  f.rel([2]);
  assert.deepEqual(
    f.jobs().map((j) => [j.templateKey, j.recipient.id, j.fields.change_details]),
    [
      [
        'mutual_override',
        'b',
        'Cancelled P2 08:00 Math 2A · Still assigned P1 07:30 Math 2A · Still assigned P3 08:30 Math 2A',
      ],
    ],
  );
  assert.deepEqual(await f.drain(), ['6580000001']);
  assert.deepEqual(
    (await f.call('dailyNotices')).messages.map((m) => [m.id, m.periods]),
    [['b', ['P1 2A', 'P3 2A']]],
  );
  f.rel([1, 3]);
  assert.deepEqual(
    f.jobs().map((j) => [j.templateKey, j.recipient.id, j.fields.change_details]),
    [['mutual_override', 'b', 'Cancelled P1 07:30 Math 2A · Cancelled P3 08:30 Math 2A']],
  );
  assert.deepEqual(await f.drain(), ['6580000001']);
  assert.deepEqual(await f.drain(), []);
});
for (const outcome of ['uncertain', 'sent', 'queued']) {
  test('Identical peer duties republished ' + outcome, async (t) => {
    const f = await peer(t);
    f.publish((await f.preview('all')).release);
    if (outcome !== 'queued') assert.deepEqual(await f.drain(outcome === 'uncertain'), ['6580000001']);
    assert.deepEqual((await f.preview('all')).messages, []);
    f.publish(quiet());
    assert.deepEqual((await f.preview('all')).messages, []);
    assert.deepEqual((await f.preview('changed')).messages, []);
    const m = (await f.call('dailyNotices')).messages;
    assert.deepEqual(
      m.map((x) => [x.id, x.status, x.canSend, x.review]),
      [['b', outcome === 'sent' ? 'accepted' : outcome, false, undefined]],
    );
    assert.deepEqual(await f.drain(), outcome === 'queued' ? ['6580000001'] : []);
    assert.deepEqual(await f.drain(), []);
  });
}
for (const outcome of ['uncertain', 'queued', 'quiet']) {
  test('Partial peer release after ' + outcome, async (t) => {
    const f = await peer(t);
    f.publish(outcome === 'quiet' ? quiet() : (await f.preview('all')).release);
    if (outcome === 'uncertain') assert.deepEqual(await f.drain(true), ['6580000001']);
    f.rel([2]);
    if (outcome === 'uncertain') {
      assert.deepEqual(await f.drain(), []);
      const [notice] = (await f.call('dailyNotices')).messages;
      assert.equal(notice.status, 'uncertain');
      assert.equal(notice.canSend, false);
      assert.deepEqual((await f.preview('all')).messages, []);
      return;
    }
    assert.deepEqual(await f.drain(), ['6580000001']);
    const raw = JSON.stringify(f.school.submitted);
    assert.match(raw, /Cancelled P2/);
    assert.match(raw, /Still assigned P1 .*Still assigned P3 /);
    assert.deepEqual((await f.preview('all')).messages, []);
    assert.deepEqual(
      (await f.call('dailyNotices')).messages.map((m) => [m.id, m.periods, m.status, m.review]),
      [['b', ['P1 2A', 'P3 2A'], 'accepted', undefined]],
    );
    assert.deepEqual(await f.drain(), []);
  });
}
for (const status of ['unpublished', 'hidden']) {
  test('Full release when ' + status, async (t) => {
    const f = await peer(t);
    if (status === 'hidden') {
      f.publish(quiet());
      f.show(false);
    }
    f.rel([1, 2, 3]);
    assert.deepEqual(f.jobs(), []);
    assert.deepEqual(await f.drain(), []);
  });
}
test('Request uncertain then withdrawn never retried', async (t) => {
  const f = fixture(t);
  const { sql, suite } = f;
  f.draft();
  sql.exec(
    'INSERT INTO contact_profiles VALUES(?,?)',
    'x',
    JSON.stringify({ directoryName: 'X', email: 'x@gsps.edu.sg', mobile: '80000003' }),
  );
  recordAbsenceAccounts(sql, {}, readRoster(sql));
  const caller = user('x'),
    state = () => suite.run('roster', 'state', caller);
  const send = (lessonAction) =>
    f.transactionSync(() =>
      suite.run('roster', 'save', caller, {
        revision: state().revision,
        expectedActor: caller.email,
        data: { lessonAction },
      }),
    );
  const req = send({ date, action: 'ask', id: state().exchange[date].blocks[0].id, recipientId: 'b' })
    .exchange[date].requests[0];
  assert.deepEqual(await f.drain(true), ['6580000001']);
  assert.deepEqual(await f.drain(), []);
  send({ date, action: 'withdraw', id: req.id });
  assert.deepEqual(await f.drain(), []);
});
for (const mode of ['accepted', 'uncertain'])
  test('Manual send after ' + mode, async (t) => {
    const f = await peer(t);
    f.publish((await f.preview('all')).release);
    assert.deepEqual(await f.drain(mode === 'uncertain'), ['6580000001']);
    const current = await f.call('dailyNotices');
    const m = current.messages[0];
    const submit = () =>
      f.call('dailySend', {
        publication: current.publication,
        staff: m.id,
        status: m.status,
        recipient: m.recipient,
        reviewId: m.reviewId,
        requestId: crypto.randomUUID(),
      });
    assert.equal(m.canSend, false);
    assert.equal(m.reviewId, undefined);
    await assert.rejects(submit);
    assert.deepEqual(await f.drain(), []);
  });

test('Uncertain manual notice stays with the original teacher and date through a partial release', async (t) => {
  const f = await peer(t);
  f.publish(quiet());
  const current = await f.call('dailyNotices');
  const [m] = current.messages;
  assert.equal(m.canSend, true);
  await f.call('dailySend', {
    publication: current.publication,
    staff: m.id,
    status: m.status,
    recipient: m.recipient,
    reviewId: m.reviewId,
    requestId: crypto.randomUUID(),
  });
  assert.deepEqual(await f.drain(true), ['6580000001']);
  f.rel([2]);
  assert.deepEqual([...heldDutyNotices(f.sql, date)], [['b', 'uncertain']]);
  assert.deepEqual([...heldDutyNotices(f.sql, '2099-01-06')], []);
  assert.deepEqual(await f.drain(), []);
  const [changed] = (await f.call('dailyNotices')).messages;
  assert.equal(changed.status, 'uncertain');
  assert.equal(changed.canSend, false);
  assert.deepEqual((await f.preview('all')).messages, []);
});

test('A peer offer includes the actual lesson time and venue without the absence reason', async (t) => {
  const f = fixture(t);
  const { sql, suite } = f;
  const roster = readRoster(sql);
  const day = roster.days[date];
  day.assignments = [];
  day.lessons[0].venue = 'Music Hall';
  writeRoster(sql, roster);
  sql.exec(
    'INSERT INTO contact_profiles VALUES(?,?)',
    'x',
    JSON.stringify({ directoryName: 'X', email: 'x@gsps.edu.sg', mobile: '80000003' }),
  );
  recordAbsenceAccounts(sql, {}, readRoster(sql));
  const caller = user('x'),
    state = suite.run('roster', 'state', caller);
  f.transactionSync(() =>
    suite.run('roster', 'save', caller, {
      revision: state.revision,
      expectedActor: caller.email,
      data: {
        lessonAction: { date, action: 'ask', id: state.exchange[date].blocks[0].id, recipientId: 'b' },
      },
    }),
  );
  const [job] = f.jobs();
  assert.match(job.fields.lessons_and_periods, /07:30 to 09:00/);
  assert.match(job.fields.lessons_and_periods, /Music Hall/);
  assert.doesNotMatch(JSON.stringify(job.fields), /PRIVATE/);
  assert.deepEqual(await f.drain(), ['6580000001']);
});
