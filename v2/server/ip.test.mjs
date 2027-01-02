import { reviewedAction } from '../tests/fixtures/deploy.mjs';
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
    const state = reviewedAction(store,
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
  assert.throws(() => save([{ ...first, name: 'Custom' }, ...rows.slice(1)]), /Settings/);
  first.venueId = venueId;
  for (const field of ['venueId', ft]) {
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
  assert.deepEqual(effective(), [b, a]);
  assert.deepEqual(f.plan.ip.rows[0].teachers[pal], [b, a]);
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

function teachingGroup(f) {
  return {
    ...f.group,
    classIds: [],
    levels: ['P1', 'P2'],
    allClasses: true,
    classKeys: [],
    subjectId: f.el,
    weeklyPeriods: '',
  };
}

test('one multi level TG covers all selected levels once and inherits only a consistent weekly load', (t) => {
  const f = fixture(t);
  const { apply, rows, el, b } = f;
  const group = teachingGroup(f);
  const save = () => apply('ip', { rows: [...rows, group] });
  const setLoads = (one, two) =>
    apply('loads', {
      edits: [one, two].map((value, i) => ({ id: f.plan.loads[i].id, values: { [el]: value } })),
    });
  const assignment = () => {
    assert.equal(f.plan.ip.assignments.length, 1);
    const [a] = f.plan.ip.assignments;
    assert.equal(a.teacherId, b);
    assert.deepEqual(a.levels, ['P1', 'P2']);
    return a;
  };
  save();
  assert.equal(assignment().weeklyPeriods, '');
  assert.match(exclusionStatus({ teacherId: b, P2: true }, f.plan), /1 assignment · P2 EL/);
  assert.match(exclusionStatus({ teacherId: b, P1: true, P2: true }, f.plan), /1 assignment · P1\/P2 EL/);
  assert.equal(exclusionStatus({ teacherId: b, P3: true }, f.plan), '');
  assert.throws(() => setLoads('0', ''), /different subject loads/);
  setLoads('0', '0');
  assert.equal(assignment().weeklyPeriods, '0');
  setLoads('4.5', '4.50');
  assert.equal(assignment().weeklyPeriods, '4.5');
  assert.equal(f.plan.ip.rows.at(-1).weeklyPeriods, '');
  assert.throws(() => setLoads('4', '5'), /different subject loads/);
  group.weeklyPeriods = '3.5';
  assert.throws(save, /Use Subject Load/);
  group.weeklyPeriods = '';
  group.referenceLevel = 'P1';
  save();
  setLoads('4', '5');
  assert.equal(assignment().weeklyPeriods, '4');
  delete group.referenceLevel;
  assert.throws(save, /different subject loads/);
  assert.throws(() => setLoads('4', 'n/a'), { status: 409 });
  assert.equal(assignment().weeklyPeriods, '4');
  const copy = apply('duplicate', { name: 'Teaching group copy' }).plans.at(-1);
  assert.deepEqual(copy.ip, f.plan.ip);
});

test('TG scope checks formed class keys, every level, eligible subject, period units and links', (t) => {
  const f = fixture(t);
  const { apply, rows, el, ft, a, classes } = f;
  const group = teachingGroup(f);
  const save = (patch) => apply('ip', { rows: [...rows, { ...group, ...patch }] });
  for (const patch of [
    { referenceLevel: 'P6' },
    { levels: [] },
    { levels: ['P1', 'P1'] },
    { levels: ['P1', 'P7'] },
    { levels: ['P2', 'P1'] },
    { allClasses: false },
    { allClasses: 1 },
    { classKeys: [rows[0].id] },
    { allClasses: false, classKeys: [rows[0].id, rows[1].id] },
    { allClasses: false, classKeys: [rows[0].id, rows[2].id, rows[2].id] },
    { allClasses: false, classKeys: [rows[0].id, 'P2:' + rows[0].classId] },
    { classIds: [rows[0].classId] },
    { subjectId: ft },
    { subjectId: random() },
    { subjectId: '' },
    { teachers: { [f.pal]: [a] } },
    { subjectId: f.plan.subjects[2].id, teachers: {} },
    ...['n/a', '-1', '0.25', '%', '2 hours', 2].map((weeklyPeriods) => ({ weeklyPeriods })),
  ])
    assert.throws(() => save(patch), { status: 400 });
  save({ levels: ['P1', 'P6'] });
  const keys = [rows[0].id, rows[2].id];
  save({ allClasses: false, classKeys: keys });
  assert.deepEqual(f.plan.ip.rows.at(-1).classKeys, keys);
  assert.throws(() => save({ teachers: {} }), { status: 409 });
  assert.throws(() => apply('ip', { rows: [...rows, f.group] }), { status: 409 });
  const next = structuredClone(classes);
  next[0].levels[0] = null;
  assert.throws(() => apply('classes', { base: classes, classes: next }), { status: 409 });
  save({ allClasses: false, classKeys: keys, teachers: {} });
  assert.throws(() => apply('types', { edits: [{ id: el, values: { mode: 'class' } }] }), { status: 409 });
});

test('changing a shared TG respects PAL permissions and locks even when assignments stay the same', (t) => {
  const f = fixture(t);
  const { apply, rows, pal, b } = f;
  const group = { ...teachingGroup(f), subjectId: pal, teachers: { [pal]: [b] } };
  const save = (user, locks) => apply('ip', { rows: [...rows, group] }, user, locks);
  assert.throws(() => save(planner), { status: 403 });
  save(admin);
  group.referenceLevel = 'P2';
  assert.throws(() => save(planner), { status: 403 });
  for (const field of ['name', pal]) {
    assert.throws(
      () => save(admin, [{ planId: f.plan.id, rowId: group.id, field, email: 'peer@example.test' }]),
      { status: 409 },
    );
  }
  save(admin);
  assert.equal(f.plan.ip.rows.at(-1).referenceLevel, 'P2');
});

test('legacy TG rows keep assignments and the all classes shortcut works before subjects are set up', (t) => {
  const f = fixture(t);
  const { apply, group, rows, el, pal } = f;
  apply('ip', { rows: [...rows, group] });
  assert.deepEqual(f.plan.ip.rows.at(-1), group);
  const legacyEdit = { ...teachingGroup(f), subjectId: '', levels: ['P1'] };
  apply('ip', { rows: [...rows, legacyEdit] });
  assert.deepEqual(f.plan.ip.rows.at(-1).teachers, group.teachers);
  apply('ip', { rows });
  apply('types', { edits: [el, pal].map((id) => ({ id, values: { mode: 'class' } })) });
  const empty = { ...legacyEdit, id: random(), teachers: {} };
  apply('ip', { rows: [...rows, empty] });
  assert.deepEqual(f.plan.ip.rows.at(-1), empty);
  assert.throws(
    () => apply('ip', { rows: [...rows, { ...empty, weeklyPeriods: '2' }] }),
    /Choose a TG subject/,
  );
});

test('n/a needs explicit confirmation to remove assignments and a shared TG', (t) => {
  const f=fixture(t), {apply,rows,a,el}=f;
  rows[0].teachers[el]=[a];
  apply('ip',{rows:[...rows,teachingGroup(f)]});
  const edits=[{id:f.plan.loads[0].id,values:{[el]:'n/a'}}];
  assert.throws(()=>apply('loads',{edits}),{status:409});
  assert.equal(f.plan.ip.assignments.length,2);
  apply('loads',{edits,clearUnavailable:true});
  assert.equal(f.plan.ip.assignments.length,0);
  assert.ok(f.plan.ip.rows.every(row=>row.classId));
});

test('legacy TG override survives unrelated edits until replaced with Subject Load', async (t) => {
  const {saveIP} = await import('./ip.mjs');
  const f=fixture(t), {apply,rows}=f;
  apply('ip',{rows:[...rows,teachingGroup(f)]});
  const plan=f.plan;
  plan.ip.rows.at(-1).weeklyPeriods='3.5';
  const input=structuredClone(plan.ip.rows);
  input[0].venueId=f.venueId;
  saveIP(plan,input,admin,()=>{});
  assert.equal(plan.ip.assignments[0].weeklyPeriods,'3.5');
  input.at(-1).weeklyPeriods='';
  saveIP(plan,input,admin,()=>{});
  assert.equal(plan.ip.assignments[0].weeklyPeriods,'');
});

test('Checks reports uncovered lessons and duties, only overlaps block publication', async (t) => {
  const {issues}=await import('../public/checks.js');
  const f=fixture(t), {apply,rows,a,b,el}=f;
  rows[0].teachers[el]=[a,b];
  apply('ip',{rows});
  assert.ok(issues(f.plan).some(r=>r.page==='Subject Load' && r.label.includes('EL')));
  apply('loads',{edits:[{id:f.plan.loads[0].id,values:{[el]:'2'}}]});
  const plan=f.plan;
  plan.safety=[
    {id:'a',name:'Door',start:'07:00',end:'07:30',days:['Mon','Wed'],teachers:{Mon:a}},
    {id:'b',name:'Gate',start:'07:20',end:'08:00',days:['Mon'],teachers:{Mon:a}},
  ];
  plan.exclusions=[{teacherId:a,P1:true}];
  plan.splits={['P1:'+el]:{ws:'0.5'}};
  const result=issues(plan);
  assert.equal(result.filter(r=>r.blocking).length,2);
  assert.ok(result.some(r=>r.page==='Exclusions' && r.label.includes('P1 EL')));
  assert.ok(result.some(r=>r.page==='Fortnight Split' && r.label.includes('0.5')));
  assert.ok(result.some(r=>r.page==='IP' && r.label.includes('1B') && r.label.includes('EL (2)')));
  assert.ok(result.some(r=>r.page==='School Stats' && r.label.includes('3 uncovered')));
  plan.safety[1].teachers.Mon=b;
  assert.ok(issues(plan).every(r=>!r.blocking));
});

test('split pattern accepts half weekly blocks but only whole fortnight blocks', async () => {
  const {splitError}=await import('../public/split-policy.js');
  assert.equal(splitError('wt','1.5'),'');
  assert.equal(splitError('wd','.5'),'');
  assert.ok(splitError('ws','0.25'));
  assert.ok(splitError('ft','1.5'));
  assert.equal(splitError('fd','1'),'');
});
