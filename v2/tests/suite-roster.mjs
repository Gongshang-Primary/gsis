import assert from 'node:assert/strict';
import {
  emptyDay,
  periods,
  schedule,
  display,
  run,
  inspectCapacity,
} from '../public/suite-roster-policy.js';
import { reports, validate, view } from '../server/suite-roster.mjs';
const date = '2027-01-04';
const stamp = '2027-01-04T01:00:00.000Z';
const role = { role: 'admin' },
  viewer = { role: 'user' };
const test = (name, fn) => {
  fn();
  console.log('PASS ' + name);
};
const teacher = (id, attrs = {}) => ({
  id,
  name: 'Example ' + id,
  group: 'EO',
  available: '0-16',
  quota: '6',
  annual: '50',
  // These layer tests include an eligible UT with six weekly periods left.
  ...(attrs.group==='UT' ? {employmentCapRequired:true,actualWeeklyCap:24,actualWeeklyOccupied:18} : {}),
  ...attrs,
});
const lesson = (id, person, n, subject = 'EL') => ({
  id,
  periods: n,
  className: '3' + id,
  teachers: [person],
  subject,
  venue: 'Demo',
  suspended: false,
});
const absent = (id, n = '0-16') => ({ id, staff: id, note: 'Private note', periods: n });
const baseline = () => ({
  ...emptyDay(date),
  staff: ['A', 'B', 'C'].map((id) => teacher(id)),
  lessons: [lesson('L', 'A', '1-3')],
  absences: [absent('A')],
});
const wrap = (day, runs = []) => ({ days: { [date]: day }, runs, published: {} });
let count = 0;
const auto = (d, mode = 'auto') => {
  const result = run(d, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', mode, stamp);
  if (process.env.ROSTER_EVIDENCE) console.log('Synthetic test run ' + ++count + '\n' + result.report.text);
  return result;
};
const copy = structuredClone;
test('Period syntax, half day absences and duplicates', () => {
  assert.deepEqual(periods('0,1-4,3,7'), [0, 1, 2, 3, 4, 7]);
  for (const bad of ['33-11', '40', 'a', '1.5', '1,-2']) assert.throws(() => periods(bad));
  const d = baseline();
  d.absences[0].periods = '2,4';
  assert.deepEqual(
    schedule(d).demands.map((x) => x.period),
    [2],
  );
  d.absences.push({ ...absent('A', '2'), id: 'A2' });
  assert.equal(schedule(d).demands.length, 1);
  d.lessons.push(lesson('M', 'A', '2'));
  assert.throws(() => schedule(d), /already timetabled/);
});
test('Suspended lessons and non cover subjects', () => {
  const d = baseline();
  d.lessons.push(lesson('M', 'A', '4', 'PD'));
  d.lessons[0].suspended = true;
  assert.equal(schedule(d).demands.length, 0);
  assert.throws(() => auto(d), /No lessons/);
});
test('Joint Form cover only when all absent', () => {
  const d = baseline();
  d.lessons[0].teachers = ['A', 'B'];
  d.lessons[0].subject = 'FORM';
  assert.equal(schedule(d).demands.length, 0);
  d.absences.push(absent('B', '1-2'));
  assert.deepEqual(
    display(d).map((r) => r.period),
    [1, 2],
  );
});
test('Ad hoc prioritised, restricted employment periods, blank R and unavailable staff', () => {
  const d = baseline();
  d.policy.reliefPeriods = [13]; // Test employment rules inside an explicitly extended window.
  d.lessons[0].periods = '13';
  d.staff[1].group = 'FAJT';
  d.staff[2].quota = '';
  assert.equal(auto(d).day.assignments.length, 0);
  d.staff.push(teacher('D', { group: 'Daily ad hoc', quota: '' }));
  assert.equal(auto(d).day.assignments[0].staffId, 'D');
  d.staff[3].available = '4';
  assert.equal(auto(d).day.assignments.length, 0);
});
test('Annual usage is for reporting. Weekly R gap ranks eligible staff and started periods are fixed', () => {
  const d = baseline();
  d.lessons[0].periods = '1';
  const first=auto(d).day.assignments[0].staffId;
  d.staff[2].annual = '1';
  assert.equal(auto(d).day.assignments[0].staffId,first);
  d.staff[2].annual = '99';
  d.staff[2].quota = '7';
  assert.equal(auto(d).day.assignments[0].staffId, 'C');
  d.started = '1';
  assert.equal(auto(d).day.assignments.length, 0);
});
test('Date and private data isolation', () => {
  const d = baseline();
  const data = wrap(d);
  validate(data, {}, role);
  assert.throws(() => validate(data, {}, viewer), /editors/);
  assert.deepEqual(view(data, viewer), { published: {}, requests: [] });
  data.published[date] = display(d);
  data.visibility = { [date]: true };
  data.archive = [
    { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', at: stamp, date, rows: data.published[date] },
  ];
  validate(data, {}, role);
  assert.ok(!JSON.stringify(view(data, viewer)).match(/Example A|Private note|demands/));
  assert.equal(view(data, viewer).published[date].length, 3);
});
test('Fill gaps, manual, peer and SMC protected; rejected double booking', () => {
  for (const origin of ['peer', 'smc', 'manual', 'automatic']) {
    const d = baseline();
    d.assignments = [{ demandId: schedule(d).demands[0].id, staffId: 'C', origin }];
    assert.deepEqual(auto(d, 'fill-only').day.assignments[0], d.assignments[0]);
    if (origin !== 'automatic') assert.deepEqual(auto(d).day.assignments[0], d.assignments[0]);
    d.lessons.push(lesson('X', 'C', '1'));
    assert.throws(() => schedule(d), /unavailable/);
  }
});
test('Capacity respects daily, occupied and absent exclusions', () => {
  const d = baseline();
  d.lessons.push(lesson('M', 'B', '2'));
  d.absences.push(absent('C', '1'));
  assert.deepEqual(
    inspectCapacity(schedule(d), d.policy, [1, 2, 3]).periods.map((r) => r.green),
    [['B'], ['C'], ['B', 'C']],
  );
});
test('Saved run evidence replay, immutable history, projection and publication validation', () => {
  const d = baseline();
  const { day, report } = auto(d);
  const data = wrap(day, [report]);
  validate(data, wrap(d), role);
  assert.equal(reports(data)[0].text, report.text);
  const bad = copy(data);
  bad.runs[0].text = 'not original';
  assert.throws(() => validate(bad, wrap(d), role));
  assert.throws(() => validate(bad, data, role));
  assert.throws(() => validate(wrap(day), data, role));
  bad.runs = data.runs;
  bad.published[date] = [{ name: 'Unknown' }];
  assert.throws(() => validate(bad, data, role));
  console.log('\nSYNTHETIC EXAMPLE\n' + report.text);
});
test('V2 run replay and coverage invariants across 240 generated small rosters', () => {
  for (let i = 1; i <= 240; i++) {
    const d = baseline();
    d.staff[1].available = i % 3 ? '2-3' : '0-16';
    d.staff[2].quota = String(i % 4);
    d.staff.push(teacher('D', { group: i % 2 ? 'Daily ad hoc' : 'EO', available: i % 7 ? '3-5' : '1-8' }));
    d.staff.push(teacher('E', { group: 'FAJT' }));
    d.lessons.push(lesson('M', 'B', '4-5', i % 3 ? 'PAL' : 'EL'));
    d.absences.push(absent('B', i % 4 ? '4-5' : '1-4'));
    d.policy.layers[2].maxRelief = (i % 3) + 1;
    const result = auto(d);
    assert.deepEqual(result, auto(d));
    const s = schedule(result.day);
    assert.equal(s.demands.length, display(result.day).length);
    const arr = s.assignments.map((a) => a.staffId + ':' + a.period);
    assert.equal(new Set(arr).size, arr.length);
    validate(wrap(result.day, [result.report]), wrap(d), role);
  }
});
test('200 staff, 16 classes, 80 demands with 50,000 comparison budget', () => {
  const d = emptyDay(date);
  for (let i = 0; i < 200; i++) {
    const id = 'T' + i;
    d.staff.push(teacher(id));
    if (i < 16) {
      d.lessons.push(lesson('c' + i, id, '1-5'));
      d.absences.push(absent(id));
    }
  }
  const start = performance.now(),
    result = auto(d);
  console.log(
    'Synthetic result ' +
      result.day.assignments.length +
      ' assigned of 80. Time ' +
      Math.round(performance.now() - start) +
      ' ms.',
  );
  console.log(result.report.text);
  assert.equal(display(result.day).length, 80);
  assert.equal(result.day.assignments.length, 80);
});

test('Every EO and ancillary employment group levels up Given before a repeat', () => {
  const d = baseline();
  d.staff = [
    teacher('A'),
    ...['EO', 'HOD', 'JnrKP', 'TLs', 'UT', 'BT', '4/5'].map((group, i) =>
      teacher('T' + i, { group, annual: String(i * 10) }),
    ),
  ];
  d.lessons[0].periods = '1-8';
  const result = auto(d);
  const first = result.day.assignments.slice(0, 7);
  assert.equal(new Set(first.map((a) => a.staffId)).size, 7);
  assert.equal(result.day.assignments[7].staffId, 'T0');
  assert.match(result.report.text, /Given today by employment layer/);
});
test('Explicit layers and verified baseline required, manual commitments count towards Given', () => {
  const d = baseline();
  d.staff[1].group = 'FAJT';
  d.staff[1].baseline = false;
  d.staff[2].group = 'HOD';
  d.staff.push(teacher('D', { group: 'UT' }));
  d.assignments.push({ origin: 'manual', staffId: 'C', demandId: schedule(d).demands[0].id });
  const r = auto(d);
  assert.equal(r.day.assignments[1].staffId, 'D');
  assert.ok(!r.day.assignments.some((a) => a.staffId === 'B'));
  d.staff[1].baseline = true;
  d.policy.layers.reverse();
  assert.ok(!auto(d).day.assignments.some((a) => a.staffId === 'B'));
  d.policy.layers.reverse();
  assert.equal(auto(d).day.assignments[1].staffId, 'B');
});
test('Largest R gap and rotation supersede annual preferences and saved legacy rotate settings', () => {
  const d = baseline();
  d.staff[1].given = 0;
  d.staff[1].entitlement = 2;
  d.staff[2].given = 1;
  d.staff[2].entitlement = 10;
  d.policy.layers[2].spiral = false;
  assert.deepEqual(
    auto(d).day.assignments.map((a) => a.staffId),
    ['B', 'C', 'B'],
  );
});
test('Wildcard exclusions and shared cover work across separate teacher lines at one venue', () => {
  const d = baseline();
  d.lessons[0].subject = 'FORM';
  d.lessons.push(lesson('M', 'B', '1-3', 'FORM'));
  assert.equal(schedule(d).demands.length, 0);
  d.absences.push(absent('B', '1-3'));
  assert.equal(schedule(d).demands.length, 3);
  d.lessons.push(lesson('P', 'A', '6', 'PD (Music)'), lesson('K', 'B', '6', 'BLK (Afternoon)'));
  assert.equal(schedule(d).demands.length, 3);
  d.absences.pop();
  d.lessons[1].venue = 'A second room';
  assert.equal(schedule(d).demands.length, 3);
  d.assignments.push({ demandId: schedule(d).demands[0].id, staffId: 'C', origin: 'manual' });
  d.policy.noReliefSubjects.push('FORM');
  const result = auto(d);
  assert.deepEqual(result.day.assignments, d.assignments);
});
test('PAL locks each 3 period block without joining separate blocks', () => {
  const d = baseline();
  d.lessons[0].subject = 'PAL';
  d.lessons[0].periods = '1-6';
  d.lessons[0].teachers = ['A'];
  const r = auto(d).day;
  assert.deepEqual(
    r.assignments.map((a) => a.staffId),
    ['B', 'B', 'B', 'C', 'C', 'C'],
  );
  const locked = baseline();
  locked.lessons[0].subject = 'PAL';
  locked.assignments.push({ origin: 'manual', staffId: 'C', demandId: schedule(locked).demands[1].id });
  assert.ok(auto(locked).day.assignments.every((a) => a.staffId === 'C'));
});

test('R is the remaining gap after protected commitments. Ties rotate before optional preferences.', () => {
  const d = baseline();
  d.lessons[0].periods = '1-6';
  d.policy.layers[2].maxRelief = 6;
  d.policy.layers[2].maxConsecutive = 6;
  d.policy.layers[2].preferences = ['annualUtilisation'];
  d.staff[1].quota = '5';
  d.staff[2].quota = '3';
  d.staff[1].annual = '99';
  d.staff[2].annual = '1';
  assert.deepEqual(
    auto(d).day.assignments.map((a) => a.staffId),
    ['B', 'B', 'C', 'B', 'C', 'B'],
  );
  d.assignments = [{ staffId: 'B', demandId: schedule(d).demands[0].id, origin: 'manual' }];
  const replay = auto(d);
  assert.equal(replay.day.assignments[0].origin, 'manual');
  assert.deepEqual(
    replay.day.assignments.map((a) => a.staffId),
    ['B', 'B', 'C', 'B', 'C', 'B'],
  );
  d.staff.push(teacher('D', { quota: '1', group: 'FAJT' }));
  assert.equal(auto(d).day.assignments[1].staffId, 'D');
});
test('Ad hoc receives first opportunity and levels Given without R quotas', () => {
  const d = baseline();
  d.staff.push(teacher('D', { group: 'Daily ad hoc', quota: '' }));
  d.staff.push(teacher('E', { group: 'Daily ad hoc', quota: '' }));
  d.staff[1].quota = '100';
  d.lessons[0].periods = '1-4';
  assert.deepEqual(
    auto(d).day.assignments.map((a) => a.staffId),
    ['D', 'E', 'D', 'E'],
  );
});
test('CAJT starts in the FAJT and SRE layer, before higher EO gaps', () => {
  const d = baseline();
  d.staff[2].group = 'CAJT';
  d.staff[2].quota = '1';
  assert.deepEqual(d.policy.layers[1].groups, ['FAJT', 'CAJT', 'SRE']);
  assert.equal(auto(d).day.assignments[0].staffId, 'C');
});
