import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, view } from '../server/suite-roster.mjs';
import { emptyDay, run, display } from '../public/suite-roster-policy.js';
const date = '2027-01-04',
  at = '2027-01-04T01:00:00.000Z',
  id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const actor = (name, role = 'user') => ({ role, email: name + '@gsps.edu.sg' });
const admin = actor('admin', 'admin'),
  smc = actor('smc', 'power'),
  other = actor('other', 'power'),
  teacher = actor('user');
const initial = {
  days: { [date]: emptyDay(date) },
  runs: [],
  published: {},
  onDuty: { [date]: [smc.email] },
};
const published = {
  ...initial,
  published: { [date]: [] },
  archive: [{ id, date, at, rows: [] }],
  visibility: { [date]: true },
};
test('School publication, visibility and irreversible folder setup are server gated', () => {
  assert.throws(() => apply(published, initial, other));
  assert.throws(() => apply({ ...published, onDuty: { [date]: [other.email] } }, initial, other));
  assert.deepEqual(apply(published, initial, smc), published);
  assert.deepEqual(view(published, teacher).published, { [date]: [] });
  const hidden = { ...published, visibility: { [date]: false } };
  assert.deepEqual(view(apply(hidden, published, admin), teacher).published, {});
  assert.throws(() => apply(hidden, published, other));
  assert.deepEqual(apply(hidden, published, smc), hidden);
  assert.throws(() => apply({ ...hidden, folderId: 'folder_1' }, hidden, smc));
  const linked = apply({ ...hidden, folderId: 'folder_1' }, hidden, admin);
  assert.throws(() => apply({ ...linked, folderId: 'folder_2' }, linked, admin));
  assert.throws(() =>
    apply({ ...linked, schoolDrive: { [id]: { file: 'file_123', by: admin.email, at } } }, linked, admin),
  );
});
test('Own requests only, verified identity, no draft leakage or tampering', () => {
  const item = {
    id,
    date,
    at,
    periods: '1-2',
    note: 'Synthetic private note',
    by: teacher.email,
    status: 'pending',
  };
  const next = apply({ requests: [item] }, initial, teacher);
  assert.deepEqual(view(next, teacher), { published: {}, requests: [item] });
  assert.deepEqual(view(next, actor('other')), { published: {}, requests: [] });
  const changed = (status) => [{ ...item, status }];
  assert.throws(() => apply({ requests: [item] }, initial, actor('other')));
  assert.throws(() => apply({ requests: [item], runs: [] }, initial, teacher));
  assert.throws(() => apply({ requests: changed('approved') }, next, teacher));
  assert.throws(() => apply({ ...next, requests: changed('approved') }, next, other));
  assert.throws(() => apply({ ...next, requests: [{ ...item, note: 'change' }] }, next, admin));
  assert.throws(() => apply({ ...next, requests: [] }, next, admin));
  const withdrawn = apply({ requests: changed('withdrawn') }, next, teacher);
  assert.deepEqual(withdrawn.requests, changed('withdrawn'));
  assert.throws(() => apply({ requests: changed('pending') }, withdrawn, teacher));
  assert.deepEqual(
    apply({ ...next, requests: changed('approved') }, next, smc).requests,
    changed('approved'),
  );
});
test('Power projections omit private dates and restore evidence on every save', () => {
  const off = '2027-01-05',
    secret = '2027-01-06';
  const duty = emptyDay(date);
  const sealed = emptyDay(secret);
  sealed.staff = [{ id: 'school', name: 'Restricted name', group: 'EO', available: '1-3', quota: 2 }];
  sealed.absences = [{ id: 'absent', staff: 'school', periods: '2', note: 'Restricted reason' }];
  const row = {
    period: 1,
    subject: 'Math',
    className: '3P',
    venue: 'C',
    absent: 'Restricted absent',
    cover: 'Public Cover',
    coverStaffId: 'restrictedId',
    origin: 'Restricted proposal',
  };
  const req = {
    id,
    date: secret,
    by: teacher.email,
    periods: '1',
    at,
    note: 'Restricted request',
    status: 'pending',
  };
  const local = { ...req, id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', note: 'Current local request', date };
  const own = { ...req, id: 'cccccccc-cccc-cccc-cccc-cccccccccccc', note: 'My request', by: smc.email };
  const state = {
    days: { [date]: duty, [secret]: sealed, [off]: emptyDay(off) },
    onDuty: { [date]: [smc.email, other.email], [secret]: [other.email] },
    published: { [off]: [row], [secret]: [row] },
    visibility: { [off]: true, [secret]: false },
    archive: [{ id, date: secret, at, rows: [row] }],
    requests: [req, local, own],
    runs: [{ id, date: secret, text: 'Restricted report' }],
    drive: { [id]: { file: 'restrictedDrive', by: admin.email, at } },
    schoolDrive: { [id]: { file: 'restrictedSchool', by: admin.email, at } },
    folderId: 'Restricted_folder',
  };
  const projection = view(state, smc);
  assert.doesNotMatch(JSON.stringify(projection), /"restricted/i);
  assert.equal(projection.published[off][0].cover, 'Public Cover');
  assert.deepEqual(projection.requests, [local, own]);
  assert.deepEqual(Object.keys(projection.days), [date]);
  const next = structuredClone(projection);
  next.days[date].started = '1';
  next.requests[0].status = 'approved';
  const saved = apply(next, state, smc);
  assert.equal(saved.days[date].started, '1');
  assert.equal(saved.requests[1].status, 'approved');
  assert.deepEqual(saved.days[secret], sealed);
  assert.deepEqual(saved.requests[0], req);
  for (const k of [
    'published',
    'drive',
    'folderId',
    'schoolDrive',
    'archive',
    'runs',
    'onDuty',
    'visibility',
  ])
    assert.deepEqual(saved[k], state[k]);
  const withdrawal = apply({ requests: [{ ...own, status: 'withdrawn' }] }, state, smc);
  assert.deepEqual(withdrawal.requests, [req, local, { ...own, status: 'withdrawn' }]);
  for (const bad of [
    { days: { [secret]: emptyDay(secret) } },
    { visibility: { [off]: false } },
    { published: { [off]: [] } },

    { requests: [req] },
    { runs: [{ date: secret, id }] },
    { archive: [{ date: secret, id }] },
    { folderId: 'foreign' },
    { drive: { [id]: { file: 'new' } } },
  ])
    assert.throws(() => apply({ ...projection, ...bad }, state, smc));
  const policy = structuredClone(duty.policy);
  policy.layers[1].maxRelief = 4;
  const offDuty = actor('offduty', 'power');
  assert.throws(() => apply({ policy }, state, offDuty));
  assert.deepEqual(apply({ policy }, state, admin), { ...state, policy });
  assert.deepEqual(view(state, offDuty).days, {});
  assert.throws(() => apply({ policy }, state, teacher));
});
test('On duty editor can allocate and publish while previous private evidence remains in place', () => {
  const d = emptyDay(date);
  d.staff = ['A', 'B'].map((id) => ({
    id,
    name: 'Example ' + id,
    quota: '3',
    available: '1-6',
    group: 'EO',
  }));
  d.lessons = [{ id: 'M', subject: 'Math', className: '2P', periods: '2', teachers: ['A'] }];
  d.absences = [{ id: 'abs', staff: 'A', periods: '2' }];
  const old = { id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', date: '2027-01-05', text: 'other private run' };
  const base = { ...initial, days: { [date]: d }, runs: [old] };
  const projected = structuredClone(view(base, smc));
  const next = run(projected.days[date], id, 'auto', at);
  console.log(next.report.text);
  projected.days[date] = next.day;
  projected.runs.push(next.report);
  const after = apply(projected, base, smc);
  assert.deepEqual(after.runs, [old, next.report]);
  const publication = structuredClone(view(after, smc));
  const rows = display(publication.days[date]);
  publication.published[date] = rows;
  publication.visibility[date] = true;
  publication.archive.push({ id, date, rows, at });
  const final = apply(publication, after, smc);
  assert.equal(final.published[date][0].coverStaffId, 'B');
  assert.equal(view(final, other).published[date][0].cover, 'Example B');
  assert.ok(!('coverStaffId' in view(final, other).published[date][0]));
  assert.deepEqual(final.runs, [old, next.report]);
  assert.throws(() => apply(projected, { ...base, onDuty: {} }, smc));
});

test('Admin alone edits R and layer policy. Power schedules individuals. Any scheduled account works only its date.', t => {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2027-01-03T15:00:00+08:00')});
  const policy = emptyDay(date).policy;
  policy.layers[0].maxTotal = 10;
  const quotaSettings = { maximum: 10 };
  const start = { days: {}, runs: [], published: {}, policy, quotaSettings };
  for (const user of [teacher, smc]) {
    const read = view(start, user);
    assert.deepEqual(read.policy, policy);
    assert.deepEqual(read.quotaSettings, quotaSettings);
    assert.throws(() => apply({ policy }, start, user));
    assert.throws(() => apply({ ...read, quotaSettings: { maximum: 99 } }, start, user));
  }
  const shift = { onDuty: { [date]: [teacher.email, smc.email] } };
  assert.throws(() => apply(shift, start, teacher));
  assert.throws(() => apply({ onDuty: { [date]: ['outsider@example.com'] } }, start, smc));
  assert.throws(() => apply({ onDuty: { [date]: [teacher.email, teacher.email] } }, start, admin));
  const state = apply(shift, start, smc);
  assert.deepEqual(view(state, smc).onDuty, shift.onDuty);
  assert.deepEqual(view(state, teacher).onDuty, { [date]: [teacher.email] });
  const day = { ...emptyDay(date), policy };
  for (const user of [smc, teacher]) {
    const doc = structuredClone(view(state, user));
    doc.days[date] = day;
    const saved = apply(doc, state, user);
    assert.deepEqual(saved.days[date], day);
    assert.deepEqual(saved.onDuty, state.onDuty);
    assert.throws(() => apply({ ...doc, policy: emptyDay(date).policy }, state, user));
    assert.throws(() => apply({ ...doc, days: { [date]: emptyDay(date) } }, state, user));
    assert.throws(() => apply({ ...doc, days: { '2027-01-05': emptyDay('2027-01-05') } }, state, user));
    doc.published[date] = [];
    doc.visibility[date] = true;
    doc.archive.push({ id, date, at, rows: [] });
    const shown = apply(doc, saved, user);
    assert.deepEqual(view(shown, actor('outside')).published, { [date]: [] });
    doc.visibility[date] = false;
    const hidden = apply(doc, shown, user);
    assert.deepEqual(view(hidden, actor('outside')).published, {});
    const revoked = apply({ onDuty: {} }, hidden, smc);
    assert.throws(() => apply(doc, revoked, user));
    assert.equal(view(revoked, user).days?.[date], undefined);
  }
});
