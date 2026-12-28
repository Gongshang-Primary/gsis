import { categories, days, dutyConflicts, safetyField, timeRange } from '../public/safety-policy.js';
import { canDeploy } from '../public/teacher-policy.js';
import { Problem, uuid } from './classes.mjs';

// V1 roster definitions only. Each Plan owns its assignments.
export function defaultSafety() {
  const list = [];
  function add(category, name, start, end, weekdays, description = '') {
    const id = '5afe7000-0000-4000-8000-' + String(list.length + 1).padStart(12, '0');
    list.push({
      id,
      category,
      name,
      start,
      end,
      days: weekdays ?? [0, 1, 2, 3, 4],
      description,
      teachers: {},
    });
  }
  add(
    'Before School',
    'D/A',
    '07:00',
    '07:30',
    null,
    'During Hall Assembly, maintain discipline and ensure every child is reading a book.',
  );
  add(
    'Before School',
    'PUDO (AM)',
    '07:00',
    '07:30',
    null,
    'Maintain discipline and ensure safety of pupils alighting from private transport. Visual check on well-being.',
  );
  add(
    'Before School',
    'LATE/C',
    '07:30',
    '08:00',
    null,
    'Prefects record the names of latecomers. Record latecomers in SC Mobile. Pupils arriving after the 07:30 bell stand near the gate. Bring pupils to the canteen and mark them as LATE. During heavy rain, do not book pupils for latecoming.',
  );
  for (let n = 1; n <= 6; n++) {
    const m = 480 + n * 30;
    add(
      'Recess',
      'P' + n,
      time(m),
      time(m + 30),
      null,
      'Pupils do not run or play in the canteen. Queue when buying food and return crockery to the respective basins. Gather pupils in classes and send them back near the end of recess. In an emergency, group pupils by class and send them to AA/CP via Parade Square.',
    );
  }
  add(
    'Dismissal',
    'FOYER',
    '13:20',
    '13:50',
    null,
    'Direct pupils taking school buses and privately operated student care transport. Hold pupils taking private transport; private vehicles may enter at 13:45. Direct bus drivers towards Staircase 1 and then the student care centres.',
  );
  add('Dismissal', 'GATE3', '13:20', '13:50', null, 'General safety and visual check for wellness.');
  add(
    'Dismissal',
    'PUDO (PM)',
    '13:30',
    '14:00',
    null,
    'Maintain discipline and ensure safety of pupils waiting for private transport. Gather pupils at the foyer. After 14:00, send pupils still waiting to the GO to call their parents and inform the front desk.',
  );
  add(
    'After School',
    'LUNCH',
    '13:30',
    '14:00',
    [0, 1],
    'Maintain discipline; pupils are not to play. Send pupils back to classrooms near the end of lunch.',
  );
  add('Dismissal', 'CCA HALL 1', '13:15', '13:45', [2]);
  add('Dismissal', 'CCA HALL 2', '13:45', '14:15', [2]);
  add('After School', 'LUNCH 1', '13:30', '13:50', [2], 'Maintain discipline; pupils are not to play.');
  add(
    'After School',
    'LUNCH 2',
    '13:50',
    '14:15',
    [2],
    'Maintain discipline and send pupils back to classrooms near the end of lunch.',
  );
  return list;
}
function time(n) {
  return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
}
const validTime = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const definition = (d) =>
  d
    ? [d.category, d.name, timeRange(d), d.days.map((i) => days[i]).join(', '), d.description].join(' · ')
    : 'None';
export function saveSafety(plan, raw, checkLock) {
  if (!Array.isArray(raw) || raw.length > 200) throw new Problem('Use up to 200 safety duties.');
  const staff = new Map(plan.teachers.filter(canDeploy).map((t) => [t.id, t.ttbName]));
  const ids = new Set();
  const next = raw.map((d) => {
    if (
      !uuid(d?.id) ||
      ids.has(d.id) ||
      !categories.includes(d.category) ||
      typeof d.name !== 'string' ||
      !d.name.trim() ||
      d.name.length > 120
    )
      throw new Problem('Check duty names, categories and IDs.');
    ids.add(d.id);
    if (!validTime(d.start) || !validTime(d.end) || d.end <= d.start)
      throw new Problem('End time must be later than start time.');
    if (
      !Array.isArray(d.days) ||
      !d.days.length ||
      new Set(d.days).size !== d.days.length ||
      d.days.some((n) => !Number.isInteger(n) || n < 0 || n > 4)
    )
      throw new Problem('Choose valid weekdays.');
    if (
      typeof d.description !== 'string' ||
      d.description.length > 4000 ||
      !d.teachers ||
      typeof d.teachers !== 'object' ||
      Array.isArray(d.teachers)
    )
      throw new Problem('Invalid duty details.');
    const teachers = {};
    for (const [key, id] of Object.entries(d.teachers)) {
      if (!d.days.some((n) => String(n) === key) || !staff.has(id))
        throw new Problem('Choose a Deploy teacher on a scheduled day.');
      teachers[key] = id;
    }
    return {
      id: d.id,
      name: d.name.trim(),
      category: d.category,
      start: d.start,
      end: d.end,
      days: d.days.slice().sort(),
      description: d.description,
      teachers,
    };
  });
  if (dutyConflicts(next).size) throw new Problem('The same teacher has overlapping safety duties.');
  const old = new Map(plan.safety.map((d) => [d.id, d])),
    after = new Map(next.map((d) => [d.id, d]));
  const changes = [];
  for (const id of new Set([...old.keys(), ...after.keys()])) {
    const a = old.get(id),
      b = after.get(id);
    const changed = definition(a) !== definition(b);
    if (changed) {
      checkLock(id, 'safetyEdit');
      changes.push(definition(a) + ' → ' + definition(b));
    }
    for (let day = 0; day < 5; day++) {
      const from = a?.teachers[day],
        to = b?.teachers[day];
      if (changed || from !== to) checkLock(id, safetyField(day));
      if (from !== to) checkLock(id, 'safetyEdit');
      if (from !== to)
        changes.push(
          days[day] +
            ' · ' +
            (b ?? a).name +
            ' · ' +
            (staff.get(from) ?? 'Unfilled') +
            ' → ' +
            (staff.get(to) ?? 'Unfilled'),
        );
    }
  }
  if (changes.length) plan.safety = next;
  return changes;
}
