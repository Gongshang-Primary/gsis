import test from 'node:test';
import assert from 'node:assert/strict';
import { issues } from '../public/checks.js';
import { schoolReport } from '../public/school-stats.js';

function fixture() {
  return {
    teachers: ['a', 'b'].map((id) => ({ id, ttbName: id.toUpperCase(), status: 'Deploy' })),
    groups: [],
    appointments: [],
    classes: ['A', 'B'].map((id) => ({ id, short: id, levels: ['', '', null, null, null, null] })),
    subjects: [{ id: 's', short: 'Science' }],
    types: [{ id: 's', mode: 'both' }],
    loads: [
      { level: 'P1', s: '1.5' },
      { level: 'P2', s: '2' },
    ],
    ip: {
      rows: [
        {
          id: 'group',
          name: 'Club',
          classId: '',
          subjectId: 's',
          allClasses: true,
          levels: ['P1', 'P2'],
          referenceLevel: 'P2',
        },
      ],
      assignments: ['a', 'b'].map((teacherId) => ({ rowId: 'group', subjectId: 's', teacherId })),
    },
    safety: [],
  };
}

const onPage = (plan, page) =>
  issues(plan)
    .filter((r) => r.page === page)
    .map((r) => r.label);

test('whole level TG context does not hide class gaps, duplicate warnings or change planned periods', () => {
  const plan = fixture();
  const before = structuredClone(plan);
  const ip = onPage(plan, 'IP');
  assert.equal(ip.length, 4);
  for (const check of ip) assert.match(check, /Staffed TGs include this class for Science/);
  assert.match(onPage(plan, 'School Stats')[0], /7 uncovered weekly periods.*classes 7.*TGs 0.*safety 0/);
  const { planned, actual } = schoolReport(plan);
  assert.deepEqual([planned, actual], [11, 4]);
  assert.deepEqual(plan, before);
});

test('review only the classes and subjects linked to a staffed TG, including legacy classes', () => {
  const plan = fixture();
  const group = plan.ip.rows[0];
  group.allClasses = false;
  group.classKeys = ['P1:A', 'P2:B'];
  plan.subjects.push({ id: 'm', short: 'Math' });
  plan.types.push({ id: 'm', mode: 'both' });
  plan.loads[0].m = '3';
  const linked = () => onPage(plan, 'IP').filter((s) => s.includes('Staffed TGs'));
  assert.deepEqual(
    linked().map((s) => s.slice(0, 2)),
    ['1A', '2B'],
  );
  assert.match(linked()[0], /Math \(3\).*Staffed TGs include this class for Science\./);
  plan.ip.rows[0] = { id: 'group', name: 'Legacy', level: 'P1', classId: '', classIds: ['B'] };
  assert.deepEqual(
    linked().map((s) => s.slice(0, 2)),
    ['1B'],
  );
});

test('unfilled cross-level TG counts once, using its reference level, separate from safety days', () => {
  const plan = fixture();
  plan.ip.assignments = [];
  plan.types[0].mode = 'tg';
  plan.safety.push({
    id: 'd',
    name: 'Door',
    start: '08:00',
    end: '08:30',
    days: [0, 1, 4],
    teachers: { 1: 'a' },
  });
  const ip = onPage(plan, 'IP');
  assert.equal(ip.length, 1);
  assert.match(ip[0], /Club.*Science \(2\)/);
  assert.match(onPage(plan, 'Safety Duties')[0], /unfilled on Mon, Fri/);
  assert.match(onPage(plan, 'School Stats')[0], /4 uncovered weekly periods.*classes 0.*TGs 2.*safety 2/);
  assert.equal(
    issues(plan).some((i) => i.blocking),
    false,
  );
});

test('named weekday labels survive legacy vacancy and overlap checks', () => {
  const plan = fixture();
  const slot = { name: 'Gate', start: '08:00', end: '08:30', days: ['Mon', 'Tue'], teachers: { Tue: 'a' } };
  plan.safety = [
    { ...slot, id: 'x' },
    { ...slot, id: 'y', days: ['Tue'] },
  ];
  const warnings = issues(plan).filter((r) => r.page === 'Safety Duties');
  assert.equal(warnings.filter((r) => r.blocking && r.label.includes('overlapping duty on Tue')).length, 2);
  assert.match(warnings.find((r) => !r.blocking).label, /unfilled on Mon/);
});

test('staff development does not create class or TG vacancies', () => {
  const plan = fixture();
  plan.specifics = { s: { staffDevt: true, teaching: false } };
  plan.ip.assignments = [];
  assert.deepEqual(onPage(plan, 'IP'), []);
  assert.deepEqual(onPage(plan, 'School Stats'), []);
});
