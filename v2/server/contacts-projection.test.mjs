import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { classRows } from '../public/ip-policy.js';
import { Store } from './store.mjs';
import { projection, publishedTeachers } from './contacts-projection.mjs';
import { reviewedAction } from '../tests/fixtures/deploy.mjs';

const id = () => crypto.randomUUID();

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = new Store({ exec: (sql, ...args) => db.prepare(sql).all(...args) });
  const admin = { email: 'publisher@example.test', role: 'admin' };
  let plan;
  const apply = (action, data = {}) => {
    const result = reviewedAction(store, admin, action, {
      id: plan?.id,
      revision: plan?.revision,
      expectedActor: admin.email,
      ...data,
    });
    return (plan = result.plans.at(-1));
  };
  apply('create', { name: 'Term 1', note: 'Private note' });
  const { teachers } = apply('teachers', {
    edits: ['Deploy', 'Active', 'Inactive'].map((status, i) => ({
      id: id(),
      added: true,
      values: { status, basicName: 'Officer ' + i, notes: 'Private HR' },
    })),
  });
  return { store, apply, teachers };
}

test('directory reads the last published copy exclusively, including after republication or switching Plans', (t) => {
  const {
    store,
    apply,
    teachers: [teacher],
  } = fixture(t);
  const profiles = new Map([[teacher.staffId, { email: 'linked@gsps.edu.sg', statutoryName: 'My Name' }]]);
  const read = () => projection(store, profiles);
  assert.deepEqual(read().people, []);
  assert.equal(read().deploymentAvailable, false);
  assert.deepEqual(read().publishedClasses, []);
  assert.deepEqual(publishedTeachers(store), []);
  apply('publish');
  assert.equal(read().deploymentAvailable, true);
  apply('teachers', { edits: [{ id: teacher.id, values: { basicName: 'Draft' } }] });
  assert.equal(read().people[0].name, 'Officer 0');
  assert.equal(publishedTeachers(store)[0].ttbName, 'Officer 0');
  apply('publish');
  assert.equal(read().people[0].name, 'Draft');
  apply('duplicate', { name: 'Term 2' });
  assert.equal(read().planName, 'Term 1');
  apply('publish');
  assert.equal(read().planName, 'Term 2');
  assert.equal(read().people[0].statutoryName, 'My Name');
  apply('create', { name: 'Term 3' });
  apply('publish');
  assert.deepEqual(read().people, []);
  assert.equal(read().deploymentAvailable, true);
});

test('class choices come from the last publication even without an assignment', (t) => {
  const {store, apply}=fixture(t);
  const read=()=>projection(store,new Map());
  const classes=[{ id:id(), name:'Respect', short:'Rs', levels:[null,null,null,'',null,null] }];
  apply('classes',{base:[], classes});
  assert.deepEqual(read().publishedClasses,[]);
  apply('publish');
  const published=read();
  assert.deepEqual(published.publishedClasses,['4Rs']);
  assert.deepEqual(published.people.flatMap(p=>p.teachingAssignments),[]);
  apply('classes',{base:classes,classes:[...classes,{id:id(),name:'Peace',short:'P',levels:[null,null,'',null,null,null]}]});
  assert.deepEqual(read().publishedClasses,['4Rs']);
  apply('publish');
  assert.deepEqual(read().publishedClasses,['3P','4Rs']);
});

test('directory allowlist excludes private IDs, notes, publisher, unlinked details and inactive staff', (t) => {
  const {
    store,
    apply,
    teachers: [teacher, active, inactive],
  } = fixture(t);
  const profiles = new Map([
    [
      teacher.staffId,
      { email: 'one@gsps.edu.sg', statutoryName: 'One', mobile: '11111111', revision: 'Private revision' },
    ],
    [inactive.staffId, { email: 'Private@gsps.edu.sg' }],
    [active.id, { email: 'Private@gsps.edu.sg' }],
  ]);
  apply('publish');
  const result = projection(store, profiles);
  assert.deepEqual(
    result.people.map((p) => p.status),
    ['Deploy', 'Active'],
  );
  assert.deepEqual(
    publishedTeachers(store).map((p) => p.staffId),
    [teacher.staffId, active.staffId],
  );
  const [one, two] = result.people;
  assert.equal(one.id, teacher.id);
  assert.equal(one.mobile, '11111111');
  assert.equal(one.emails.gsps, 'one@gsps.edu.sg');
  assert.equal(two.emails.gsps, '');
  const encoded = JSON.stringify(result);
  assert.doesNotMatch(encoded, /staffId|Private|publisher|Officer 2|audit|notes|safety|offload|exclusions/i);
  for (const hidden of [teacher.staffId, active.staffId, inactive.staffId, inactive.id])
    assert.ok(!encoded.includes(hidden));
});

test('published classes, PAL, multi level TG, appointment and programme membership match directory filters', (t) => {
  const {
    store,
    apply,
    teachers: [teacher],
  } = fixture(t);
  const role = { id: id(), short: 'SH', name: 'Subject Head' };
  const group = { id: id(), short: 'MK', name: 'Kindergarten', employment: false, notes: 'Private' };
  apply('appointments', { base: [], appointments: [role] });
  apply('groups', { base: [], groups: [group] });
  apply('memberships', { edits: [{ id: role.id, values: { [group.id]: true } }] });
  apply('teachers', { edits: [{ id: teacher.id, values: { appointmentId: role.id } }] });
  const duty = { id: id(), name: 'Arrival' };
  apply('duties', { base: [], duties: [duty] });
  apply('placements', {
    kind: 'duties',
    placements: { [duty.id]: { members: [teacher.id], oic: [teacher.id] } },
  });
  const plan = apply('classes', {
    base: [],
    classes: [{ id: id(), name: 'Kindness', short: 'K', levels: ['', '', null, null, null, null] }],
  });
  const sub = (code) => plan.subjects.find((s) => s.short === code).id;
  const ft = sub('FT'),
    el = sub('EL');
  apply('types', { edits: [el, sub('PAL')].map((id) => ({ id, values: { mode: 'both' } })) });
  apply('pal', { enabled: true });
  const rows = classRows(plan);
  rows[0].teachers[ft] = [teacher.id];
  rows.push({
    id: id(),
    name: 'Reading',
    level: 'P1',
    levels: ['P1', 'P2'],
    classId: '',
    classIds: [],
    classKeys: [],
    allClasses: true,
    subjectId: el,
    weeklyPeriods: '',
    venueId: '',
    teachers: { [el]: [teacher.id] },
  });
  apply('ip', { rows });
  apply('publish');
  const result = projection(store, new Map());
  const [one] = result.people;
  assert.equal(one.name, 'Officer 0 (MK)');
  assert.equal(one.formalRole, 'Subject Head');
  assert.equal(one.role, 'SH');
  assert.deepEqual(one.groups, ['MK']);
  assert.deepEqual(one.memberships.duties, [duty.id]);
  assert.equal(result.organisations.duties[0].name, 'Arrival');
  assert.equal(one.formTeacher, '1K');
  assert.deepEqual(one.ftLevels, ['P1']);
  assert.deepEqual(
    one.teachingAssignments.map((a) => [a.level, a.subject, a.groupName]),
    [
      [1, 'FT', '1K'],
      [1, 'PAL', '1K'],
      [1, 'EL', 'Reading'],
      [2, 'EL', 'Reading'],
    ],
  );
  assert.ok(result.subjectHeaders.includes('EL'));
  assert.deepEqual(result.publishedClasses,['1K','2K']);
  assert.deepEqual(one.teachingAssignments.map((a) => a.classNames), [['1K'], ['1K'], ['1K'], ['2K']]);
  assert.doesNotMatch(JSON.stringify(result), /Private/);
});

test('personal details join via staffId while employment and specialist selections follow published settings', (t) => {
  const {
    store,
    apply,
    teachers: [teacher],
  } = fixture(t);
  const part = { id: id(), name: 'Part time', short: '4/5', employment: true, notes: 'Private' };
  const { subjects } = apply('groups', { base: [], groups: [part] });
  const selected = subjects.filter((s) => ['CL', 'ML'].includes(s.short));
  const art = subjects.find((s) => s.short === 'Art');
  apply('specifics', {
    edits: [...selected, art].map((s) => ({
      id: s.id,
      values: { specialist: true, suffix: s === art ? 'Art' : 'MTL' },
    })),
  });
  apply('teachers', {
    edits: [
      { id: teacher.id, values: { subjectIds: selected.map((s) => s.id).join(','), employmentIds: part.id } },
    ],
  });
  apply('publish');
  const profile = {
    email: 'teacher@gsps.edu.sg',
    icon: 'teacher@moe.edu.sg',
    ces: 'teacher@schools.gov.sg',
    ext: '007',
    dayOfBirth: '8',
    monthOfBirth: '4',
  };
  const result = projection(store, new Map([[teacher.staffId, profile]]));
  const [person, other] = result.people;
  assert.equal(person.subject, 'MTL');
  assert.equal(other.subject, '');
  assert.equal(person.name, 'Officer 0 (4/5) (MTL)');
  assert.equal(person.employment, '4/5');
  assert.deepEqual(person.groups, ['4/5']);
  assert.deepEqual(person.emails, { gsps: profile.email, icon: profile.icon, ces: profile.ces });
  for (const key of ['ext', 'dayOfBirth', 'monthOfBirth']) assert.equal(person[key], profile[key]);
});
