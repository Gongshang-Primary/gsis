import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Store } from './store.mjs';
import { classRows } from '../public/ip-policy.js';
import { exclusionStatus } from '../public/exclusions.js';

const admin = { role: 'admin', email: 'admin@example.test' };
const planner = { role: 'power', email: 'planner@example.test' };
const random = () => crypto.randomUUID();

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new Store({ exec: (sql, ...args) => db.prepare(sql).all(...args) });
  let plan;
  function apply(action, data, user = planner, locks = []) {
    const state = store.apply(
      user,
      action,
      { id: plan?.id, revision: plan?.revision, expectedActor: user.email, ...data },
      locks,
    );
    plan = state.plans[0];
    return state;
  }
  apply('create', { name: 'Teaching' });
  const classes = ['Red', 'Blue'].map((name, i) => ({
    name,
    short: name[0],
    id: random(),
    levels: ['', i ? '' : null, null, null, null, null],
  }));
  apply('classes', { base: [], classes });
  const subject = (short) => plan.subjects.find((s) => s.short === short).id;
  const el = subject('EL'),
    ft = subject('FT'),
    pal = subject('PAL');
  apply('types', { edits: [el, pal].map((id) => ({ id, values: { mode: 'both' } })) });
  apply('teachers', {
    edits: ['Deploy', 'Deploy', 'Active', 'Inactive'].map((status, i) => ({
      id: random(),
      added: true,
      values: { status, basicName: 'Teacher ' + i },
    })),
  });
  const [a, b, active, inactive] = plan.teachers.map((t) => t.id);
  const rows = classRows(plan);
  const venueId = plan.venues[0].id;
  const group = {
    id: random(),
    level: 'P1',
    classId: '',
    name: 'Reading',
    venueId,
    classIds: [classes[0].id],
    teachers: { [el]: [b] },
  };
  return {
    apply,
    rows,
    group,
    get plan() {
      return plan;
    },
    a,
    b,
    active,
    inactive,
    ft,
    el,
    pal,
    venueId,
    classes,
  };
}

test('IP checks row identity, teacher eligibility, subject types, form conflicts, revisions and locks', (t) => {
  const f = fixture(t);
  const { apply, rows, group, a, b, active, inactive, ft, el, venueId } = f;
  const [first, second] = rows;
  const save = (input) => apply('ip', { rows: input });
  for (const invalid of [
    null,
    [],
    [...rows, first],
    [...rows, { ...group, name: ' 1r ' }],
    [...rows, { ...group, name: '  ' }],
    [...rows, { ...group, classIds: [random()] }],
    [...rows, { ...group, classIds: [first.classId, first.classId] }],
    [...rows, { ...group, level: 'P2' }],
    [...rows, { ...group, teachers: { [ft]: [a] } }],
    [...rows, { ...group, teachers: { [f.plan.subjects[2].id]: [a] } }],
    [{ ...first, level: 'P3' }, ...rows.slice(1)],
    [{ ...first, venueId: random() }, ...rows.slice(1)],
    [{ ...first, teachers: { [random()]: [a] } }, ...rows.slice(1)],
    ...[[a, a], [active], [inactive], [random()]].map((ids) => [
      { ...first, teachers: { [el]: ids } },
      ...rows.slice(1),
    ]),
  ])
    assert.throws(() => save(invalid), { status: 400 });
  first.teachers[ft] = [a];
  second.teachers[ft] = [a];
  assert.throws(() => save(rows), /form teacher/i);
  second.teachers[ft] = [b];
  first.name = 'Custom';
  first.venueId = venueId;
  for (const field of ['venueId', 'name', ft]) {
    const lock = { planId: f.plan.id, rowId: first.id, field, email: 'peer@example.test' };
    assert.throws(() => apply('ip', { rows }, planner, [lock]), { status: 409 });
  }
  const prior = f.plan.revision;
  save(rows);
  assert.equal(f.plan.revision, prior + 1);
  assert.throws(() => apply('ip', { revision: prior, rows }), { status: 409 });
  assert.deepEqual(f.plan.ip.rows, rows);
});

test('IP projects independent class and TG rows into shared rooms, Exclusions and copied Plan snapshots', (t) => {
  const f = fixture(t);
  const { apply, rows, group, a, b, ft, el, venueId } = f;
  rows[0].teachers[ft] = [a];
  rows[0].venueId = venueId;
  rows[2].venueId = venueId;
  apply('ip', { rows: [group, ...rows] });
  assert.deepEqual(f.plan.ip.venues[venueId], { form: '1R, 2B', groups: ['Reading'], level: 1 });
  assert.equal(f.plan.ip.assignments.find((r) => r.formTeacher).classId, rows[0].classId);
  assert.match(exclusionStatus({ teacherId: b, P1: true }, f.plan), /P1 EL/);
  const snapshot = apply('publish', {}, admin).published;
  const copy = apply('duplicate', { name: 'Teaching copy' }).plans[1];
  assert.deepEqual(copy.ip, snapshot.ip);
  const state = apply('ip', { rows });
  assert.equal(
    state.plans[0].ip.assignments.some((r) => r.subjectId === el),
    false,
  );
  assert.deepEqual(state.plans[1].ip, copy.ip);
  assert.deepEqual(state.published.ip, snapshot.ip);
});

test('PAL manual changes and TG deletion require admin. Derived teachers follow the FT switch', (t) => {
  const f = fixture(t);
  const { apply, rows, group, a, b, ft, pal } = f;
  rows[0].teachers = { [ft]: [a], [pal]: [b] };
  group.teachers = { [pal]: [a] };
  const save = () => apply('ip', { rows: [...rows, group] });
  assert.throws(save, { status: 403 });
  apply('ip', { rows: [...rows, group] }, admin);
  assert.throws(() => apply('ip', { rows }), { status: 403 });
  const effective = () =>
    f.plan.ip.assignments
      .filter((r) => r.rowId === rows[0].id && r.subjectId === pal)
      .map((r) => r.teacherId);
  apply('pal', { enabled: true }, admin);
  assert.deepEqual(effective(), [b, a]);
  assert.deepEqual(f.plan.ip.rows[0].teachers[pal], [b]);
  rows[0].teachers[ft] = [b];
  save();
  assert.deepEqual(effective(), [b]);
  rows[0].teachers[ft] = [a];
  save();
  apply('pal', { enabled: false }, admin);
  assert.deepEqual(effective(), [b]);
});

test('IP blocks destructive settings changes and reconciles unformed classes and removed venues', (t) => {
  const f = fixture(t);
  const { apply, rows, group, a, el, classes, venueId } = f;
  rows[0].teachers[el] = [a];
  rows[0].venueId = venueId;
  apply('ip', { rows: [...rows, group] });
  const removal = (id) => [{ id, revision: f.plan.revision }];
  assert.throws(() => apply('teachers', { edits: [{ id: a, values: { status: 'Active' } }] }), /Remove IP/);
  assert.throws(() => apply('teachers', { edits: [], removals: removal(a) }, admin), { status: 409 });
  assert.throws(() => apply('types', { edits: [{ id: el, values: { mode: 'class' } }] }), /Remove IP/);
  assert.throws(
    () => apply('loads', { edits: [{ id: f.plan.loads[0].id, values: { [el]: 'n\/a' } }] }),
    /Remove IP/,
  );
  assert.throws(
    () =>
      apply('subjects', {
        base: f.plan.subjects,
        subjects: f.plan.subjects.filter((s) => s.id !== el),
        removals: removal(el),
      }),
    /Remove IP/,
  );
  apply('venues', { edits: [], removals: removal(venueId) });
  assert.deepEqual(f.plan.ip.venues, {});
  assert.doesNotMatch(f.plan.audit[0].detail, /Venue None → None/);
  assert.ok(f.plan.ip.rows.every((r) => !r.venueId));
  const next = structuredClone(classes);
  next[0].levels[0] = null;
  apply('classes', { base: classes, classes: next });
  assert.equal(
    f.plan.ip.rows.some((r) => r.id === rows[0].id),
    false,
  );
  assert.equal(
    f.plan.ip.assignments.some((r) => r.teacherId === a),
    false,
  );
  assert.deepEqual(f.plan.ip.rows.find((r) => r.id === group.id).classIds, []);
  assert.match(f.plan.audit[0].detail, /IP/);
});

test('unforming a class cannot bypass PAL permissions and updates its TG links on confirmation', (t) => {
  const f = fixture(t);
  const { apply, rows, group, a, pal, classes } = f;
  rows[0].teachers[pal] = [a];
  apply('ip', { rows: [...rows, group] }, admin);
  const next = structuredClone(classes);
  next[0].levels[0] = null;
  const change = { base: classes, classes: next };
  assert.throws(() => apply('classes', change), { status: 403 });
  apply('classes', change, admin);
  assert.equal(
    f.plan.ip.assignments.some((r) => r.teacherId === a),
    false,
  );
  assert.deepEqual(f.plan.ip.rows.find((r) => r.id === group.id).classIds, []);
  assert.match(f.plan.audit[0].detail, /PAL/);
});
