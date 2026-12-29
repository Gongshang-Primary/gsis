import test from 'node:test';
import { templateFor, snapshotTemplates } from '../server/wa-catalog.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rosterNotices, defaultPeriodStarts } from '../server/wa-roster.mjs';
import { emptyDay, schedule, display } from '../public/suite-roster-policy.js';
const contracts = JSON.parse(
  readFileSync(new URL('../../notification-worker/template-contracts.json', import.meta.url)),
).templates;
const date = '2027-01-04';
const at = (t, d = date) => Date.parse(d + 'T' + t + ':00+08:00');
const contacts = ['A', 'B', 'C', 'S', 'T'].map((id, i) => ({
  id,
  name: 'Sample ' + id,
  email: id.toLowerCase() + '@gsps.edu.sg',
  mobile: '8000000' + i,
}));
function fixture(cover = 'B', origin = 'manual', id = 'first') {
  const day = emptyDay(date);
  day.staff = contacts
    .slice(0, 3)
    .map(({ id, name }) => ({ id, name, group: 'EO', quota: '3', available: '0-16' }));
  day.lessons = [{ id: 'M', subject: 'EL', venue: 'F1', periods: '2-3', className: '1P', teachers: ['A'] }];
  day.absences = [{ id: 'abs1', staff: 'A', periods: '2-3', note: 'Private reason' }];
  if (cover)
    day.assignments = schedule(day).demands.map((d) => ({ demandId: d.id, staffId: cover, origin }));
  const rows = display(day);
  return {
    days: { [date]: day },
    visibility: { [date]: true },
    published: { [date]: rows },
    onDuty: { [date]: [contacts[3].email] },
    archive: [{ date, rows, id, at: new Date(at('06:30')).toISOString() }],
  };
}
function plan(data, mode = 'publish', t = '06:30', other = {}) {
  const jobs = rosterNotices({ date, contacts, data, mode, now: at(t), ...other });
  for (const j of jobs) {
    assert.ok(templateFor(j.templateKey, j.fields, snapshotTemplates).name);
    assert.ok(j.expiresAt > j.dueAt);
    assert.ok(j.recipient.mobile.startsWith('65'));
    const { sender_contact, absent_teacher_contact, ...safe } = j.fields;
    assert.doesNotMatch(JSON.stringify(safe), /Private reason|8000000/);
    if (sender_contact) assert.equal(j.templateKey, 'urgent_forward');
    if (absent_teacher_contact) assert.equal(j.templateKey, 'conditional_relief_instruction');
    for (const k of contracts[j.templateKey]?.fields || [])
      assert.ok(String(j.fields[k] ?? '').trim(), j.templateKey + ' ' + k);
  }
  return jobs;
}
const keys = (arr) => arr.map((x) => x.templateKey);
test('Only one publication per permanent teacher ID, same date replay and hidden proposals', () => {
  const data = fixture(),
    jobs = plan(data);
  assert.deepEqual(keys(jobs), ['relief_assignment']);
  assert.match(jobs[0].fields.lessons_periods_venues, /P2 08:00 EL 1P at F1.*P3 08:30/);
  assert.match(jobs[0].fields.private_timetable_url, /date=2027-01-04&publication=first/);
  assert.equal(plan(data)[0].key, jobs[0].key);
  assert.equal(plan(data, 'diff', '07:00', { previous: data }).length, 0);
  assert.equal(plan(data, 'publish', '07:00', { previous: data }).length, 0);
  assert.deepEqual(keys(plan(data, 'resend', '07:00', { previous: data })), ['relief_assignment']);
  data.visibility[date] = false;
  assert.equal(plan(data).length, 0);
  assert.equal(plan(data, 'scheduled', '07:40').length, 0);
});
test('Changed, cancelled, peer overridden and near-start urgent notices', () => {
  const data = fixture('C', 'manual', 'second'),
    previous = fixture();
  data.archive.unshift(previous.archive[0]);
  assert.deepEqual(keys(plan(data, 'publish', '07:45')), ['relief_urgent', 'relief_updated']);
  const changes = plan(data, 'publish', '07:00', { previous: fixture('B', 'peer') });
  assert.deepEqual(keys(changes), ['relief_assignment', 'mutual_override']);
  assert.match(changes[1].fields.change_details, /Cancelled P2/);
  assert.deepEqual(keys(plan(fixture(''), 'publish', '06:45', { previous })), ['relief_updated']);
});
test('Timely reminders and escalations use stable keys, expire when started and stop on acknowledgement', () => {
  const data = fixture();
  assert.equal(defaultPeriodStarts[0], '07:00');
  const scheduled = (t, other) => plan(data, 'scheduled', t, other);
  assert.equal(scheduled('07:39').length, 0);
  const reminder = scheduled('07:40'),
    late = scheduled('07:41'),
    smc = scheduled('07:50'),
    escalation = scheduled('07:51');
  assert.deepEqual(keys(reminder), ['relief_reminder']);
  assert.deepEqual(keys(late), ['relief_urgent']);
  assert.equal(reminder[0].key, late[0].key);
  assert.equal(smc[1].templateKey, 'relief_unacknowledged');
  assert.equal(escalation[1].templateKey, 'relief_urgent_smc');
  assert.equal(smc[1].key, escalation[1].key);
  assert.equal(smc[1].recipient.id, 'S');
  assert.equal(smc[1].ackStaffId, 'B');
  assert.equal(reminder[0].ackStaffId, 'B');
  assert.ok(!('ackStaffId' in plan(data)[0]));
  assert.equal(scheduled('07:50', { acknowledgements: { first: { B: true } } }).length, 0);
  assert.equal(scheduled('07:50', { acknowledgements: { older: { B: true } } }).length, 2);
  assert.equal(scheduled('08:00').length, 0);
  assert.equal(scheduled('07:40', { periodStarts: { 2: '08:15' } }).length, 0);
  assert.equal(scheduled('07:40', { schoolDay: false }).length, 0);
});
test('No name based or ambiguous mobile dispatch', () => {
  const data = fixture();
  const bad = contacts.map((x) => ({ ...x }));
  bad[1].mobile = bad[2].mobile;
  const blocked = [];
  assert.equal(
    plan(data, 'publish', '06:45', { contacts: bad, onBlocked: (b) => blocked.push(b) }).length,
    0,
  );
  assert.equal(blocked[0].id, 'B');
  const rows = data.published[date];
  for (const r of rows) delete r.coverStaffId;
  assert.equal(plan(data).length, 0);
});
test('Morning and evening reports plus final run success, gaps and missed cut off', () => {
  const data = fixture();
  assert.deepEqual(keys(plan(data, 'scheduled', '05:45')), ['relief_morning']);
  assert.deepEqual(keys(plan(data, 'scheduled', '06:29')), []);
  assert.deepEqual(keys(plan(data, 'scheduled', '06:30')), ['smc_attention']);
  assert.deepEqual(keys(plan(data, 'scheduled', '06:29', { now: at('16:00', '2027-01-03') })), [
    'relief_evening',
  ]);
  data.runs = [{ date, at: new Date(at('06:29')).toISOString() }];
  assert.deepEqual(keys(plan(data, 'scheduled', '06:30')), ['relief_final']);
  data.days[date].assignments = [];
  assert.deepEqual(keys(plan(data, 'scheduled', '06:30')), ['relief_manual_review']);
});
test('Emergency absence until 14:00, no duplicate alerts, changed periods, LSE and capacity', () => {
  const data = fixture(''),
    previous = fixture('');
  previous.days[date].absences = [];
  assert.ok(keys(plan(data, 'diff', '13:59', { previous })).includes('absence_update'));
  assert.ok(!keys(plan(data, 'diff', '14:00', { previous })).includes('absence_update'));
  assert.ok(keys(plan(data, 'diff', '06:35', { previous })).includes('capacity_warning'));
  assert.deepEqual(keys(plan(data, 'diff', '06:35', { previous: data })), []);
  const edited = fixture('');
  edited.days[date].absences[0].periods = '3';
  assert.ok(keys(plan(edited, 'diff', '06:42', { previous: data })).includes('smc_attention'));
  data.days[date].absences[0].typeId = 'lse';
  const lse = plan(data, 'diff', '05:00', { previous });
  assert.ok(keys(lse).includes('lse_notice'));
  assert.ok(!keys(lse).includes('absence_update'));
  assert.equal(lse[0].dueAt, at('05:45'));
});
test('Explicit peer, contact, timetable and inbound event contracts use verified endpoints', () => {
  const data = fixture();
  const event = (type, values = {}) =>
    plan(data, 'event', '07:00', {
      event: {
        id: 'event',
        type,
        requesterId: 'A',
        recipientId: 'B',
        summary: 'Check the updated periods',
        ...values,
      },
    });
  const request = { linkToken: 'test-token', expiresAt: at('07:45'), status: 'pending' };
  assert.equal(event('mutual_request', request)[0].recipient.id, 'B');
  assert.deepEqual(event('mutual_request', { ...request, status: 'accepted' }), []);
  assert.throws(() => event('mutual_request', { ...request, linkToken: 'bad token' }));
  assert.equal(event('contact_review', { reviewerIds: ['S', 'T', 'T'] }).length, 2);
  assert.equal(event('stapler_request', { sponsorId: 'S', status: 'pending' })[0].recipient.id, 'S');
  assert.equal(event('stapler_decision', { sponsorId: 'S', actorId: 'T', status: 'approved' }).length, 2);
  assert.equal(event('stapler_timetable', { publicationId: 'first' })[0].recipient.id, 'B');
  assert.equal(event('stapler_timetable', { publicationId: 'old' }).length, 0);
  assert.deepEqual(event('inbox_alert', { menuResponse: true, senderId: 'S' }), []);
  assert.equal(event('absence_on_behalf_request', request)[0].recipient.id, 'B');
  const instruction = {
    publicationId: 'first',
    rowId: data.published[date][0].id,
    instruction: 'Complete pages 2 and 3',
    absentStaffId: 'A',
  };
  assert.equal(event('conditional_relief_instruction', instruction)[0].recipient.id, 'B');
  assert.equal(event('conditional_relief_instruction', { ...instruction, absentStaffId: 'C' }).length, 0);
  assert.equal(
    event('urgent_forward', { message: 'Need assistance at hall', senderId: 'A' })[0].recipient.id,
    'S',
  );
  assert.equal(event('inbox_alert', { senderId: 'A' })[0].recipient.id, 'S');
  assert.throws(() => event('system_alert'));
});
