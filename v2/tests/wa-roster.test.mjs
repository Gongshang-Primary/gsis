import test from 'node:test';
import { templateFor, snapshotTemplates } from '../server/wa-catalog.mjs';
import assert from 'node:assert/strict';
import templates from '../server/wa-templates.json' with { type: 'json' };
import { rosterNotices, defaultPeriodStarts, rosterChangeDates } from '../server/wa-roster.mjs';
import { emptyDay, schedule, display } from '../public/suite-roster-policy.js';
const contracts = Object.fromEntries(templates.filter((t) => t.preferred).map((t) => [t.key, t]));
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
  day.lessons = [
    { id: 'M', subject: 'EL', venue: 'F1', periods: '2-3', className: '1P', teachers: ['A'] },
  ];
  day.absences = [{ id: 'abs1', staff: 'A', periods: '2-3', note: 'Private reason' }];
  if (cover)
    day.assignments = schedule(day).demands.map((d) => ({
      demandId: d.id,
      staffId: cover,
      origin,
    }));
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
  assert.equal(
    event('stapler_request', { sponsorId: 'S', status: 'pending' })[0].recipient.id,
    'S',
  );
  assert.equal(
    event('stapler_decision', { sponsorId: 'S', actorId: 'T', status: 'approved' }).length,
    2,
  );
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
  const note = text => event('conditional_relief_instruction',{...instruction,instruction:text})[0];
  assert.equal(note('a'.repeat(750)).fields.conditional_instruction,'a'.repeat(750));
  for (const body of ['x'.repeat(751), 'Private'.padEnd(900,' ')+' detail', 'Classwork'.repeat(880)]) {
    const alert = note(body);
    assert.match(alert.fields.conditional_instruction,/My Relief Duties/);
    assert.match(alert.fields.absent_teacher_contact,/publication=first#Duties$/);
    assert.doesNotMatch(JSON.stringify(alert),/xxx|Private|Classwork/);
  }
  assert.equal(
    event('conditional_relief_instruction', { ...instruction, absentStaffId: 'C' }).length,
    0,
  );
  assert.equal(
    event('urgent_forward', { message: 'Need assistance at hall', senderId: 'A' })[0].recipient.id,
    'S',
  );
  assert.equal(event('inbox_alert', { senderId: 'A' })[0].recipient.id, 'S');
  assert.throws(() => event('system_alert'));
});

const tomorrow = '2027-01-05';
const duty = contacts[3].email;
const nextDuty = contacts[4].email;
const calendarEntry = {
  id: 'a1',
  email: 'alias@gsps.edu.sg',
  date,
  start: '',
  end: '',
  by: 'recorder@gsps.edu.sg',
  note: 'Private reason',
};
const calendar = (...rows) => ({
  onDuty: { [date]: [duty], [tomorrow]: [nextDuty] },
  absenceCalendar: rows,
});
test('Standalone calendar changes and SMC membership never generate WhatsApp notices', () => {
  const saved = calendar(calendarEntry);
  const changed = { ...saved, onDuty: { [date]: [nextDuty] }, absenceCalendar: [] };
  assert.deepEqual(rosterChangeDates(saved, changed, date), []);
  assert.deepEqual(plan(saved, 'diff', '07:00', { previous: changed }), []);
  assert.deepEqual(plan(changed, 'diff', '07:00', { previous: saved }), []);
  for (const t of ['05:45', '06:30', '16:00']) assert.deepEqual(plan(saved, 'scheduled', t), []);
  const data = fixture();
  assert.deepEqual(
    plan({ ...data, ...saved }, 'scheduled', '05:45'),
    plan(data, 'scheduled', '05:45'),
  );
  for (const previous of [
    { ...data, archive: [] },
    { ...data, visibility: {} },
    { ...data, days: {} },
  ])
    assert.deepEqual(rosterChangeDates(data, previous, date), [date]);
});
test('Custom period times and thresholds use dynamic approved text and the correct settings switches', () => {
  const data = fixture();
  const settings = { reminderMinutes: 15, escalationMinutes: 7, periodStarts: { P2: '08:15' } };
  const scheduled = (t) => plan(data, 'scheduled', t, settings);
  assert.deepEqual(scheduled('07:59'), []);
  const [teacher] = scheduled('08:00');
  assert.equal(teacher.templateKey, 'relief_urgent');
  assert.equal(teacher.fields.minutes_remaining, 15);
  assert.match(teacher.fields.lesson_period_start_venue, /P2 08:15/);
  assert.equal(teacher.ruleKey, 'relief_reminder');
  assert.equal(teacher.ackStaffId, 'B');
  assert.equal(teacher.expiresAt, at('08:15'));
  assert.deepEqual(keys(scheduled('08:07')), ['relief_urgent']);
  const [late, smc] = scheduled('08:08');
  assert.equal(late.ruleKey, teacher.ruleKey);
  assert.equal(late.key, teacher.key);
  assert.equal(smc.templateKey, 'relief_urgent_smc');
  assert.equal(smc.ruleKey, 'relief_unacknowledged');
  assert.equal(smc.fields.minutes_remaining, 7);
  assert.equal(smc.ackStaffId, 'B');
  assert.equal(smc.expiresAt, teacher.expiresAt);
  assert.equal(scheduled('08:09')[1].ruleKey, smc.ruleKey);
  const [urgent] = plan(data, 'publish', '08:00', settings);
  assert.equal(urgent.templateKey, 'relief_urgent');
  assert.equal(urgent.fields.minutes_remaining, 15);
  assert.ok(!urgent.ruleKey);
  data.archive[0].at = new Date(at('08:00')).toISOString();
  assert.deepEqual(keys(scheduled('08:08')), ['relief_urgent_smc']);
  const earlier = plan(fixture(), 'scheduled', '07:45', {
    reminderMinutes: 30,
    escalationMinutes: 25,
    periodStarts: { [date]: { 2: '08:10' } },
  });
  assert.deepEqual(
    earlier.map((job) => job.fields.minutes_remaining),
    [25, 25],
  );
  assert.deepEqual(
    earlier.map((job) => job.ruleKey),
    ['relief_reminder', 'relief_unacknowledged'],
  );
});

test('A duty list alone never schedules routine reports for closed, suspended or empty days', () => {
  for (const update of [
    day => { day.schoolDay = false; },
    day => { day.lessons[0].suspended = true; },
    day => { day.lessons = []; },
  ]) {
    const data = fixture();
    update(data.days[date]);
    assert.deepEqual(plan(data, 'scheduled', '05:45'), []);
    assert.deepEqual(plan(data, 'scheduled', '06:30'), []);
    assert.deepEqual(plan(data, 'scheduled', '16:00', {now: at('16:00', '2027-01-03')}), []);
    // A visible publication still carries its own acknowledgement obligation.
    assert.deepEqual(keys(plan(data, 'scheduled', '07:40')), ['relief_reminder']);
  }
});

test('Report windows respect the preceding calendar date and expire at handover boundaries',()=>{
  const data=fixture();
  const friday='2027-01-01';
  const sunday='2027-01-03';
  assert.deepEqual(plan(data,'scheduled','16:00',{now:at('16:00',friday),nextSchoolDay:date}),[]);
  const [evening]=plan(data,'scheduled','16:00',{now:at('16:00',sunday),nextSchoolDay:date});
  assert.equal(evening.expiresAt,at('21:30',sunday));
  const [morning]=plan(data,'scheduled','05:45');
  assert.equal(morning.expiresAt,at('06:30'));
  const [handover]=plan(data,'scheduled','06:30');
  assert.equal(handover.expiresAt,at('07:00'));
});

test('External ad hoc teachers need private delivery. No sign-in reminder is queued, but officers still see escalations.',()=>{
  const data=fixture();
  data.days[date].staff.find(p=>p.id==='B').group='Daily ad hoc';
  const directory=contacts.map(p=>p.id==='B'?{...p,email:'helper@example.test'}:p);
  const blocked=[];
  const options={contacts:directory,onBlocked:notice=>blocked.push(notice)};
  assert.deepEqual(plan(data,'publish','07:00',options),[]);
  assert.deepEqual(plan(data,'scheduled','07:40',options),[]);
  const [escalation]=plan(data,'scheduled','07:50',options);
  assert.equal(escalation.recipient.email,contacts[3].email);
  assert.equal(escalation.ruleKey,'relief_unacknowledged');
  assert.ok(blocked.every(entry=>entry.privateDuty && entry.reason.includes('Private duties')));
  assert.equal(plan(data,'scheduled','07:40')[0].recipient.id,'B');
});
