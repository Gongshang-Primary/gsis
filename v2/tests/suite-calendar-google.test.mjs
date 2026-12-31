import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { apply, view } from '../server/suite-calendar.mjs';
import { feed, reviewChanges, plannedChanges } from '../public/suite-calendar-google.js';

const admin = { role: 'admin', email: 'calendar@gsps.edu.sg' };
const user = { role: 'user', email: 'u@gsps.edu.sg' };
const power = { ...user, role: 'power' };
const item = {
  id: crypto.randomUUID(),
  title: 'Staff detail',
  notes: 'Never send',
  lane: 'Evening',
  venue: 'Hall',
  parentText: 'Concert',
  start: '2027-02-28',
  end: '2027-02-28',
  from: '',
  to: '',
  audience: 'Staff and parents',
};
const publication = {
  events: [
    item,
    { ...item, id: crypto.randomUUID(), audience: 'Staff', from: '09:00', to: '10:00', title: 'Internal' },
  ],
};
const previous = { years: { 2027: { ...publication, published: publication } } };
const command = (args, state = previous, actor = admin) => apply({ calendarControl: args }, state, actor);

test('Both default subscriptions match v0.9 and only admins may configure shared calendars', async () => {
  const legacy = await readFile(new URL('../../calendar-backend/Code.gs', import.meta.url), 'utf8');
  assert.equal(view(previous, user).calendars, undefined);
  const { calendars } = view(previous, power);
  for (const t of Object.values(calendars)) {
    assert.ok(legacy.includes(t.id));
    assert.ok(legacy.includes(t.url));
  }
  const changes = {
    action: 'settings',
    school: calendars.school.url,
    parent: 'new@group.calendar.google.com',
  };
  assert.throws(() => command(changes, previous, power), /administrators/);
  assert.throws(() => command({ ...changes, parent: 'https://example.org/calendar' }));
  assert.throws(() => command({ ...changes, parent: calendars.school.id }));
  assert.throws(() => command({ ...changes, school: calendars.parent.url }));
  const next = command(changes);
  assert.equal(view(next, power).calendars.parent.id, changes.parent);
  assert.deepEqual(next.years, previous.years);
});
test('Independent Google feed targets, locked settings, publication guard and batch history', () => {
  const { calendars } = view(previous, admin);
  const begin = {
    action: 'start',
    target: 'school',
    calendarId: calendars.school.id,
    year: '2027',
    count: 8,
  };
  assert.throws(() => command({ ...begin, target: 'parent' }));
  assert.throws(() => command({ ...begin, year: '2028' }));
  const state = command(begin);
  assert.throws(() => command(begin, state), /in progress/);
  assert.throws(() =>
    command({ action: 'finish', id: state.sync.id, completed: 1 }, state, {
      ...admin,
      email: 'other@gsps.edu.sg',
    }),
  );
  const end = command({ action: 'finish', id: state.sync.id, completed: 1 }, state);
  assert.equal(end.lastSync.school.completed, 1);
  assert.ok(!view(end, user).lastSync);
  assert.deepEqual(view(end, power).lastSync.school, {
    year: '2027', at: end.lastSync.school.at, count: 8, completed: 1,
  });
  assert.ok(!view(end, power).sync);
  assert.ok(!view(end, { ...user, role: 'parent-cal' }).lastSync);
  assert.throws(() =>
    command(
      { action: 'settings', school: 'other@group.calendar.google.com', parent: calendars.parent.id },
      end,
    ),
  );
});
test('Parent feed has explicit public titles only, correct all-day and Singapore intervals', () => {
  const parents = feed(publication, 'parent', '2027'),
    school = feed(publication, 'school', '2027');
  assert.equal(parents.length, 1);
  assert.equal(parents[0].end.date, '2027-03-01');
  assert.equal(parents[0].summary, 'Concert');
  assert.doesNotMatch(JSON.stringify(parents), /Staff|Never send|Internal|Evening/);
  assert.notEqual(parents[0].id, school[0].id);
  assert.equal(school[1].start.dateTime, '2027-02-28T09:00:00+08:00');
  assert.throws(() => feed({ events: [{ ...item, parentText: '' }] }, 'parent', '2027'));
});
test('Preview respects ownership, attendees, legacy copies and manual events', () => {
  const wanted = feed(publication, 'parent', '2027'),
    [a] = wanted;
  const actions = (all) => reviewChanges(wanted, all, 'parent', '2027').map((r) => r.action);
  const current = { ...a, etag: 'v1' };
  assert.deepEqual(actions([]), ['Create']);
  assert.deepEqual(actions([current]), ['Unchanged']);
  assert.deepEqual(actions([{ ...current, summary: 'Old title' }]), ['Update']);
  assert.deepEqual(actions([{ ...current, attendees: [{}] }]), ['Protected']);
  assert.deepEqual(actions([{ ...current, extendedProperties: {} }]), ['Protected']);
  assert.deepEqual(actions([{ ...current, id: 'other', extendedProperties: {} }]), [
    'Existing external event',
  ]);
  assert.deepEqual(
    reviewChanges([], [current, { id: 'other' }], 'parent', '2027').map((c) => c.action),
    ['Remove'],
  );
});
test('Helper and preview select the same 50 eligible changes with explicit removal consent', () => {
  const rows = ['Unchanged', 'Protected', 'Existing external event', 'Remove', 'Create', 'Update']
    .map(action => ({ action }));
  assert.deepEqual(plannedChanges(rows), rows.slice(4));
  assert.deepEqual(plannedChanges(rows, 'true'), rows.slice(4));
  assert.deepEqual(plannedChanges(rows, true), rows.slice(3));
  const large = [...rows, ...Array.from({ length: 60 }, (_, id) => ({ action: 'Create', id }))];
  assert.deepEqual(plannedChanges(large, true), large.slice(3, 53));
  assert.deepEqual(plannedChanges(large), large.slice(4, 54));
});

test('Parent description changes update managed parent events only', () => {
  const entry = { ...item, parentDetails: 'Bring an umbrella.\nMeet at the hall.' };
  const parent = feed({ events: [entry] }, 'parent', '2027');
  const [prior] = feed(publication, 'parent', '2027');
  delete prior.description;
  prior.etag = 'v1';
  assert.equal(parent[0].description, entry.parentDetails);
  assert.equal(reviewChanges(parent, [prior], 'parent', '2027')[0].action, 'Update');
  assert.equal(
    reviewChanges(parent, [{ ...prior, description: entry.parentDetails }], 'parent', '2027')[0].action,
    'Unchanged',
  );
  const school = feed({ events: [entry] }, 'school', '2027');
  assert.equal(school[0].description, undefined);
  assert.equal(
    reviewChanges(
      school,
      [{ ...school[0], description: 'Existing school information', etag: 'v2' }],
      'school',
      '2027',
    )[0].action,
    'Unchanged',
  );
  assert.doesNotMatch(JSON.stringify(parent), /Never send|Staff detail/);
});

test('Only the school Google feed gets the glossary prefix. Neither feed gets daily notes or planning metadata', () => {
  const tagged = {
    dayNotes: { '2027-02-28': 'Planning note for staff' },
    glossary: [{ tag: 'EL', meaning: 'Internal meaning' }],
    events: [{ ...item, tag: 'EL', shift: 'PM_I', notes: 'Private comment' }],
  };
  const staff = feed(tagged, 'school', '2027');
  const parents = feed(tagged, 'parent', '2027');
  assert.equal(staff[0].summary, '[EL] ' + item.title);
  assert.equal(parents[0].summary, item.parentText);
  assert.doesNotMatch(
    JSON.stringify([staff, parents]),
    /Planning note|Internal meaning|Private comment|PM_I/,
  );
  assert.doesNotMatch(JSON.stringify(parents), /\[EL\]/);
});


test('Calendar feeds omit hidden drafts even when given an unsanitised publication', () => {
  for (const target of ['parent','school']) {
    const events=[{...item,hidden:true}, {...item,id:crypto.randomUUID(),title:'Public event'}];
    const result=feed({events},target,2027);
    assert.deepEqual(result.map(e=>e.extendedProperties.private.gsisKey),[events[1].id]);
  }
});

test('Indexed Calendar preview preserves source, dates, case and the two duplicate rules', () => {
  const desired=feed({events:[{...item,from:'09:00',to:'10:30',tag:'M',title:'Talk | Part [2]'}]},'school',2027);
  const earlier={
    id:'outside',summary:'  talk | PART [2] ',etag:'v1',
    start:{dateTime:'2027-02-28T01:00:00Z'},end:{dateTime:'2027-02-28T02:30:00Z'},
  };
  const action=(remote,target='school')=>reviewChanges(desired,remote,target,2027)[0].action;
  assert.equal(action([earlier]),'Legacy title match');
  assert.equal(action([earlier],'parent'),'Create');
  assert.equal(action([{...earlier,extendedProperties:{private:{gsisSource:'other'}}}]),'Create');
  assert.equal(action([{...earlier,end:{dateTime:'2027-02-28T02:31:00Z'}}]),'Create');
  assert.equal(action([{...earlier,start:{date:'2027-02-28'}}]),'Create');
  const exact={...earlier,id:'external2',summary:' [M] TALK | part [2]',end:earlier.start};
  assert.equal(action([earlier,exact]),'Existing external event');
  assert.equal(action([earlier,exact, {...desired[0],etag:'v1'}]),'Unchanged');
  assert.equal(action([earlier,exact, {...desired[0],etag:'v1',locked:true}]),'Protected');
});

test('Publishing staff descriptions keeps school and parent fields separate even after clearing text', () => {
  const year = {
    lanes:['Evening'], terms:[], dayNotes:{ '2027-02-28':'Day detail' },
    events:[{...item,description:'Staff information',parentDetails:'Family information'}],
  };
  const publish = doc => apply({publishYear:'2027',visible:true},doc,admin);
  const saved = publish({years:{2027:year}});
  const snapshot = saved.years[2027].published;
  const school = feed(snapshot,'school','2027');
  const parents = feed(snapshot,'parent','2027');
  assert.equal(school[0].description,'Staff information');
  assert.equal(parents[0].description,'Family information');
  assert.doesNotMatch(JSON.stringify(school),/Family information|Day detail|Never send/);
  assert.doesNotMatch(JSON.stringify(parents),/Staff information|Day detail|Never send/);
  const limited = { role:'parent-cal' };
  const editor = view(saved,limited);
  assert.doesNotMatch(JSON.stringify(editor),/Staff information|Day detail|Never send/);
  editor.years[2027].events[0].parentDetails = 'Updated invitation';
  const next = apply(editor,saved,limited);
  assert.equal(next.years[2027].events[0].description,'Staff information');
  editor.years[2027].events[0].description = 'Other text';
  assert.throws(()=>apply(editor,saved,limited), /Only parent/);
  next.years[2027].events[0].description = '';
  const republished = publish(next).years[2027].published;
  assert.equal(feed(republished,'school','2027')[0].description,'');
  assert.equal(feed(republished,'parent','2027')[0].description,'Updated invitation');
  for (const value of [123, null, 'a'.repeat(2001), 'a\0b']) {
    next.years[2027].events[0].description = value;
    assert.throws(()=>publish(next),/valid text/);
  }
});

for (const target of ['school', 'parent']) {
  test(target + ' recreated event holds the old managed copy for review, even with removals enabled', () => {
    const wanted = feed({ events: [item] }, target, 2027);
    const old = () => ({
      ...feed({ events: [{ ...item, id: crypto.randomUUID() }] }, target, 2027)[0], etag: 'old',
    });
    const prior = old();
    prior.summary = ' ' + prior.summary.toUpperCase() + ' ';
    prior.end = { date: '2027-03-02' };
    const compare = remote => reviewChanges(wanted, remote, target, 2027);
    const rows = compare([prior]);
    assert.deepEqual(rows, [{ action: 'Review managed match', before: prior, event: wanted[0] }]);
    assert.deepEqual(plannedChanges(rows), []);
    assert.deepEqual(plannedChanges(rows, true), []);
    const external = { id: 'manual', summary: wanted[0].summary, start: prior.start, etag: 'external' };
    assert.equal(compare([external])[0].action, 'Existing external event');
    const mixed = compare([external, prior, old()]);
    assert.equal(mixed[0].action, 'Review managed match');
    assert.deepEqual(plannedChanges(mixed, true), []);
    // If another published event is moving away, review again after its update.
    const moved = { ...prior, start: { date: '2027-03-01' } };
    const moving = reviewChanges([...wanted, moved], [prior], target, 2027);
    assert.deepEqual(moving.map(r => r.action), ['Review managed match', 'Update']);
    assert.deepEqual(plannedChanges(moving, true).map(r => r.action), ['Update']);
    assert.equal(reviewChanges([...wanted, moved], [moved], target, 2027)[0].action, 'Create');
    const unrelated = { ...old(), start: { date: '2027-02-27' } };
    assert.deepEqual(plannedChanges(compare([prior, unrelated]), true).map(r => r.event.id), [unrelated.id]);
    const removed = reviewChanges([], [prior], target, 2027);
    assert.deepEqual(plannedChanges(removed), []);
    assert.deepEqual(plannedChanges(removed, true).map(r => r.action), ['Remove']);
  });
}
