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
  assert.deepEqual(rows.map((r) => [r.actual, r.pd, r.staffDevt, r.teaching]), [
    [5.5, 3, 2.5, 0],
    [4, 1.5, 2.5, 0],
  ]);
  const staff = columns.find((c) => c.key === 'staffDevt');
  assert.equal(staff.excel(rows[0]), 2.5);
  const pd = columns.find((c) => c.key === 'subject-PD');
  assert.match(pd.label, /IMP/);
  assert.equal(pd.value(rows[0]), 'Team\nIMP1');
  assert.equal(teacherReport(fixture()).columns.some((c) => c.key === 'staffDevt'), false);
});
