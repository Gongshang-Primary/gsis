import test from 'node:test';
import assert from 'node:assert/strict';
import { schoolReport } from '../public/school-stats.js';
import { teacherReport } from '../public/teacher-load.js';

function fixture() {
  return {
    teachers: ['A', 'B'].map((id) => ({ id, status: 'Deploy', ttbName: id })),
    subjects: ['Music', 'PD'].map((id) => ({ id, short: id })),
    specifics: { Music: { specialist: true } },
    types: [{ id: 'Music', mode: 'tg' }],
    classes: [],
    loads: ['P1', 'P2'].map((level) => ({ level, Music: '2.5' })),
    safety: [],
    appointments: [],
    groups: [],
    ip: {
      rows: [
        { id: 'shared', levels: ['P1', 'P2'], name: 'Ensemble', subjectId: 'Music' },
        { id: 'vacant', levels: ['P1'], name: 'Choir', subjectId: 'Music' },
      ],
      assignments: ['A', 'B'].map((teacherId) => ({ rowId: 'shared', teacherId, subjectId: 'Music' })),
    },
  };
}

test('Shared groups use one timetable load but plan a period for each teacher and each vacancy', () => {
  const plan = fixture();
  const { planned, actual, reports, specialistGaps } = schoolReport(plan);
  assert.equal(planned, 7.5);
  assert.equal(actual, 5);
  const [, headers, [row]] = reports[2];
  assert.equal(row[headers.indexOf('Timetable periods')], 5);
  assert.equal(row[headers.indexOf('Planned teacher periods')], planned);
  assert.deepEqual(specialistGaps, ['Music']);
  plan.teachers[0].subjectIds = 'Music';
  const tagged = schoolReport(plan);
  assert.deepEqual(tagged.specialistGaps, []);
  assert.deepEqual(tagged.reports[1][2][0], ['Music', 2.5, 1, 2.5, '']);
  assert.equal(tagged.planned, planned);
});

test('Staff Devt occupancy and distinct IMP and PLT periods remain visible without generating demand', () => {
  const plan = fixture();
  plan.specifics.Music = { staffDevt: true, teaching: false };
  plan.plts = [{ id: 'p', name: 'Team' }, { id: 'i', name: 'IMP1', imp: true }];
  plan.placements = { plts: { p: { hod: ['A'], members: ['A'] }, i: { members: ['A', 'B'] } } };
  plan.pdPeriods = 1.5;
  const stats = schoolReport(plan);
  assert.deepEqual([stats.actual, stats.planned], [0, 0]);
  const { rows, columns } = teacherReport(plan);
  assert.deepEqual(rows.map((r) => [r.actual, r.pd, r.compared, r.teaching]), [
    [5.5, 5.5, 0, 0],
    [4, 4, 0, 0],
  ]);
  assert.equal(columns.some(c => c.key === 'staffDevt'), false);
  assert.equal(columns.find(c => c.key === 'pd').excel(rows[0]), 5.5);
  const pd = columns.find((c) => c.key === 'subject-PD');
  assert.match(pd.label, /IMP/);
  assert.equal(pd.value(rows[0]), 'Team\nIMP1');
  assert.equal(teacherReport(fixture()).columns.some((c) => c.key === 'staffDevt'), false);
});

import { mergeSpecifics } from './splits.mjs';
import { specificRows } from '../public/specific-policy.js';
import { quotaInputs } from '../public/roster-quota.js';

test('The same enabled groups produce 0, 2 and 4 PD periods in Deploy, Excel and Roster', () => {
  const plan = fixture();
  plan.teachers.push({ id: 'C', status: 'Deploy', ttbName: 'C' });
  plan.subjects.push({id: 'IMP', short: 'IMP'});
  plan.specifics.IMP = {staffDevt: true, teaching: false};
  plan.plts = [{id: 'p', name: 'Team'}, {id: 'i', name: 'IMP1', imp: true}];
  plan.placements = {plts:{p:{hod:['A'],members:['A','B']}, i:{members:['A']}}};
  plan.ip.rows.push({ id: 'i', levels:['P1'], subjectId:'IMP', name:'IMP1', weeklyPeriods:'2' });
  plan.ip.assignments.push({ rowId:'i', teacherId:'A', subjectId:'IMP' });
  const totals = () => {
    const { rows, columns } = teacherReport(plan);
    const count = columns.find(c => c.key === 'pd');
    assert.equal(columns.some(c => c.label === 'Staff Devt'), false);
    const values = rows.map(r => count.excel(r));
    assert.deepEqual(values, quotaInputs(plan).staff.map(r => r.pd));
    return values;
  };
  const setPD = staffDevt => {
    plan.specifics = mergeSpecifics(plan, [{id:'PD', values:{staffDevt}}], () => {}).rows;
    assert.equal(specificRows(plan).find(s => s.id === 'PD').staffDevt, staffDevt);
  };
  assert.deepEqual(totals(), [4, 2, 0]);
  const { rows, columns } = teacherReport(plan);
  assert.equal(columns.find(c => c.key === 'subject-PD').value(rows[0]), 'Team');
  assert.equal(columns.find(c => c.key === 'subject-IMP').value(rows[0]), 'IMP1');
  setPD(false);
  assert.deepEqual(totals(), [2, 0, 0]);
  assert.deepEqual(teacherReport(plan).rows.map(r => r.actual), rows.map(r => r.actual));
  setPD(true);
  assert.deepEqual(totals(), [4, 2, 0]);
  plan.specifics.IMP.staffDevt = false;
  assert.deepEqual(totals(), [2, 2, 0]);
});

test('Direct PD applies without PLTs and distinct named PD groups are not lost or counted twice', () => {
  const plan = fixture();
  plan.classes = [{ id: 'c', short: 'C', levels: ['', null, null, null, null, null] }];
  plan.specifics.PD = { staffDevt: true, teaching: false };
  plan.loads[0].PD = '2';
  plan.ip.assignments.push({ rowId: 'P1:c', level: 'P1', classId: 'c', subjectId: 'PD', teacherId: 'A' });
  const check = expected => {
    assert.equal(teacherReport(plan).rows[0].pd, expected);
    assert.equal(quotaInputs(plan).staff[0].pd, expected);
  };
  check(2);
  plan.plts = [{ id:'p', name:'Team' }];
  plan.placements = {plts:{p:{members:['A']}}};
  for (const name of ['Team','Second']) {
    plan.ip.rows.push({ id:name, name, subjectId:'PD', levels:['P1'], weeklyPeriods:'2' });
    plan.ip.assignments.push({ rowId:name, subjectId:'PD', teacherId:'A' });
  }
  check(4);
  plan.specifics.PD.staffDevt = false;
  check(0);
});
