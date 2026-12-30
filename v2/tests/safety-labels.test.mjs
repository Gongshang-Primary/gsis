import test from 'node:test';
import assert from 'node:assert/strict';
import { issues } from '../public/checks.js';

test('safety checks show weekday names for vacancies and conflicts', () => {
  const slot = { name: 'Gate', days: [0, 2, 4], teachers: { 2: 't' }, start: '07:00', end: '07:30' };
  const plan = {
    teachers: [{ id: 't', ttbName: 'T', status: 'Deploy' }],
    safety: [{ ...slot, id: 'a' }, { ...slot, id: 'b', days: [2] }],
    subjects: [], classes: [], groups: [], appointments: [], exclusions: [],
    teachingGroups: [], loads: [], subjectSpecifics: [], subjectTypes: [],
  };
  const warnings = issues(plan).filter((i) => i.page === 'Safety Duties');
  assert.equal(warnings.length, 3);
  assert.match(warnings.find((i) => !i.blocking).label, /unfilled on Mon, Fri$/);
  for (const i of warnings.filter((i) => i.blocking)) assert.match(i.label, /overlapping duty on Wed/);
});
