import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveOffload } from '../public/offloads.js';
import { emptyTeacher, roleLabel, groupIds } from '../public/teacher-policy.js';
import { benchmark } from '../public/school-stats.js';
import { loadBand } from '../public/teacher-load.js';
import { mergeTeachers } from './teachers.mjs';

function fixture() {
  return {
    teachers: [
      {
        ...emptyTeacher,
        id: crypto.randomUUID(),
        basicName: 'Lee',
        ttbName: 'Lee',
        appointmentId: 'one,two',
      },
    ],
    groups: [{ id: 'dept', short: 'HOD' }],
    subjects: [],
    specifics: {},
    memberships: { one: ['dept'], two: ['dept'] },
    appointments: [
      { id: 'one', short: 'HOD Art' },
      { id: 'two', short: 'HOD EL' },
    ],
    offloads: [
      { targets: 'a:one', rate: '30', acting: '', cap: '35' },
      { targets: 'g:dept', rate: '30', acting: '', cap: '30.5' },
    ],
    revision: 7,
  };
}
test('stack retained percentages and count a shared group once across several appointments', () => {
  const plan = fixture(),
    row = plan.teachers[0];
  assert.deepEqual([...groupIds(row, plan)], ['dept']);
  assert.deepEqual(effectiveOffload(plan, row), { percent: 51, custom: false, cap: 30.5 });
  row.actingIds = 'one';
  assert.equal(roleLabel(row, plan.appointments), 'Ag. HOD Art; HOD EL');
  assert.equal(effectiveOffload(plan, row).percent, 44);
  row.actingIds = 'one,two';
  assert.equal(effectiveOffload(plan, row).percent, 36);
  row.manualOffload = '10';
  assert.deepEqual(effectiveOffload(plan, row), { percent: 10, custom: true, cap: 30.5 });
});
test('manual rates persist and clear to blank until the next role change', () => {
  const plan = fixture(),
    row = plan.teachers[0];
  const change = (values) => mergeTeachers(plan, [{ id: row.id, values }], () => {});
  assert.match(change({ manualOffload: '15' })[0], /Offload %/);
  change({ appointmentId: 'two' });
  assert.equal(effectiveOffload(plan, row).percent, 15);
  change({ manualOffload: '' });
  change({ notes: 'Keep the blank' });
  assert.equal(row.manualOffload, '');
  change({ appointmentId: 'one' });
  assert.equal(row.manualOffload, 'auto');
  assert.equal(effectiveOffload(plan, row).percent, 51);
});
test('teacher status cleanup checks the reviewed revision and removes only affected occurrences', () => {
  const plan = fixture(),
    row = plan.teachers[0];
  plan.safety = [{ id: 'd', name: 'Foyer', teachers: { 0: row.id, 1: 'other' } }];
  plan.placements = { departments: { dep: { members: [row.id, 'other'] } } };
  const apply = (plan, revision) =>
    mergeTeachers(plan, [{ id: row.id, values: { status: 'Active' } }], () => {}, revision);
  assert.throws(() => apply(structuredClone(plan), 6), /Plan changed/);
  assert.match(apply(plan, 7).join(' '), /Foyer/);
  assert.deepEqual(plan.safety[0].teachers, { 1: 'other' });
  assert.deepEqual(plan.placements.departments.dep.members, ['other']);
});
test('An offloaded teacher keeps the same target when assigned more or fewer periods', () => {
  assert.equal(benchmark(30, 50), 15);
  assert.equal(benchmark(30, 50, 12), 12);
  const cases = [[12, 'Underload'], [13, 'At load'], [17, 'At load'], [18, 'Overload']];
  for (const [actual, status] of cases) {
    const band = loadBand(30, actual, 50);
    assert.equal(band.range, '13 – 17');
    assert.equal(band.status, status);
    assert.equal(loadBand(30, actual + 5, 50, 5).status, status);
  }
  assert.equal(loadBand(30, 17, 50, 5, 12).status, 'Over cap');
  assert.equal(loadBand(30, 8, 0, 0, 7).status, 'Over cap');
});

test('PD is excluded from load comparison and a cap takes priority', () => {
  assert.equal(loadBand(35, 40, 100, 4).status, 'At load');
  assert.equal(loadBand(35, 40, 100, 4, 39).status, 'Over cap');
  assert.equal(loadBand(35, 25, 70).range, '22 – 27');
  assert.equal(loadBand(35, 2, 0).status, 'At load');
});

test('a specialist family pools only matching lessons for manually selected teachers', async () => {
  const { schoolReport } = await import('../public/school-stats.js');
  const plan = fixture();
  const [t] = plan.teachers;
  t.subjectIds = 'TL';
  plan.subjects = ['TL', 'HTL', 'Art'].map((id) => ({ short: id, id }));
  plan.types = plan.subjects.map((s) => ({ id: s.id, mode: 'class' }));
  plan.specifics = {
    TL: { specialist: true, family: 'Tamil' },
    HTL: { family: 'Tamil' },
    Art: { specialist: true },
  };
  plan.loads = [{ level: 'P1', TL: '10', HTL: '2', Art: '3' }];
  plan.classes = [{ id: 'x', levels: ['', null, null, null, null, null] }];
  plan.ip = { assignments: plan.subjects.map((s) => ({ rowId: 'P1:x', teacherId: t.id, subjectId: s.id })) };
  plan.safety = [];
  const report = schoolReport(plan);
  assert.deepEqual(report.specialistGaps, ['Art']);
  assert.deepEqual(report.staff[0].specialists, [{ label: 'Tamil', periods: 12, average: 12 }]);
  assert.equal(report.planned, 15);
  assert.equal(report.actual, 15);
});

test('history pages and recovery metadata hide staff IDs and restrict backup contents', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const { Store } = await import('./store.mjs');
  const { extra } = await import('./recovery.mjs');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec: (q, ...args) => db.prepare(q).all(...args) };
  const store = new Store(sql);
  const admin = { email: 'admin@example.test', role: 'admin' },
    editor = { email: 'editor@example.test', role: 'power' };
  const plan = store.apply(admin, 'create', { expectedActor: admin.email, name: 'Privacy' }).plans[0];
  const data = { id: plan.id, expectedActor: editor.email };
  const updated = store.apply(admin, 'teachers', {
    id: plan.id,
    expectedActor: admin.email,
    edits: [{ id: crypto.randomUUID(), added: true, values: { basicName: 'Lee' } }],
  }).plans[0];
  const id = updated.teachers[0].staffId;
  assert.ok(id);
  const result = extra(sql, editor, 'details', { ...data, revision: updated.revision });
  assert.ok(JSON.stringify(result).includes('Lee'));
  assert.ok(!JSON.stringify(result).includes(id));
  assert.ok(!JSON.stringify(store.read(editor)).includes(id));
  assert.throws(() => extra(sql, editor, 'backup', data), /Administrator/);
  const backup = extra(sql, admin, 'backup', { ...data, expectedActor: admin.email });
  assert.equal(backup.plan.teachers[0].staffId, id);
  const { points } = extra(sql, editor, 'points', data);
  assert.ok(points.some(point => point.id === backup.id));
  assert.ok(points.every(point => !('data' in point)));
  assert.ok(!JSON.stringify(points).includes(id));
  assert.throws(
    () => store.apply(editor, 'recover', { ...data, point: backup.id, name: 'Wrong' }),
    /Administrator/,
  );
  for (let i = 0; i < 51; i++) store.apply(editor, 'note', { ...data, note: String(i) });
  const latest = store.read(editor).plans[0].audit;
  assert.equal(latest.length, 50);
  const older = extra(sql, editor, 'older', { ...data, before: latest.at(-1).cursor }).events;
  assert.equal(older.length, 3);
  assert.equal(older.at(-1).action, 'create');
  assert.ok(!JSON.stringify(older).includes(id));
});

test('HOD fixed benchmark counts Form once, excludes PD and keeps combined relief multiplicative', () => {
  const demand = 2976.5 / 81;
  for (const teaching of [20, 21]) {
    assert.deepEqual(loadBand(demand, teaching + 5 + 2, 70, 2), { status: 'At load', range: '23 – 29' });
  }
  const plan = fixture();
  const factors = [];
  const { percent } = effectiveOffload(plan, plan.teachers[0], new Map(), factors);
  assert.deepEqual(factors.map((x) => x.rate), [30, 30]);
  assert.deepEqual(loadBand(demand, 19, 100 - percent, 2), { status: 'At load', range: '16 – 20' });
});
