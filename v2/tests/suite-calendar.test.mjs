import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, validate, view } from '../server/suite-calendar.mjs';
import { snapshot, systemRules } from '../public/suite-calendar-policy.js';

const admin = { role: 'admin' },
  power = { role: 'power' },
  user = { role: 'user' };
const create = () => ({
  years: {
    2027: {
      lanes: ['Assembly'],
      terms: [{ id: crypto.randomUUID(), name: 'Term 1', start: '2027-01-04', end: '2027-03-12' }],
      events: [
        {
          id: crypto.randomUUID(),
          start: '2027-02-02',
          end: '2027-02-02',
          from: '08:00',
          to: '08:30',
          title: 'School assembly',
          lane: 'Assembly',
          venue: 'Hall',
          notes: 'Restricted private note',
          audience: 'Staff',
          parentText: 'Unreleased title',
        },
      ],
    },
  },
});
test('Calendar visible only after publish and never includes private draft notes', () => {
  const d = create(),
    live = structuredClone(d);
  validate(d, {}, admin);
  assert.deepEqual(view(d, user).years, {});
  live.years[2027].published = snapshot(live.years[2027]);
  validate(live, d, power);
  const saved = structuredClone(live);
  saved.years[2027].events[0].title = 'Future';
  validate(saved, live, power);
  const projection = JSON.stringify(view(saved, user));
  assert.match(projection, /School assembly/);
  assert.doesNotMatch(projection, /Future|Restricted|Unreleased/);
});
test('Calendar denies user mutations and privileged setup edits', () => {
  const prior = create();
  assert.throws(() => validate(prior, {}, power), /Administrator/);
  assert.throws(() => validate(prior, {}, user), /editor/);
  assert.throws(() => validate({ years: {} }, prior, admin), /retained/);
  const next = structuredClone(prior);
  next.years[2027].lanes.push('Holiday');
  assert.throws(() => validate(next, prior, power), /Administrator/);
  next.years[2027].published = next.years[2027].events;
  assert.throws(() => validate(next, prior, admin), /current/);
});
test('Calendar guards terms, categories and event fields before committing', () => {
  const d = create();
  for (const invalid of [
    { start: '2027-02-29' },
    { end: '2028-02-02' },
    { from: '10:10' },
    { to: '24:00' },
    { to: '' },
    { lane: 'XXX' },
    { title: '' },
    { audience: 'Staff and parents', parentText: '' },
  ]) {
    const copy = structuredClone(d);
    Object.assign(copy.years[2027].events[0], invalid);
    assert.throws(() => validate(copy, d, power));
  }
  const other = create();
  other.years[2027].terms.push(d.years[2027].terms[0]);
  assert.throws(() => validate(other, d, admin), /overlap/);
});

test('Calendar accepts private proposals, authorises decisions and only copies approved events to draft', async () => {
  const d = create(),
    me = { ...user, email: 'me@gsps.edu.sg' },
    other = { ...user, email: 'other@gsps.edu.sg' };
  const submit = (data, eventRequest, user) => apply({ eventRequest }, data, user);
  const entry = { ...d.years[2027].events[0], title: 'New item', action: 'submit' };
  const pending = submit(d, entry, me);
  const id = pending.requests[0].id;
  assert.equal(pending.requests[0].by, me.email);
  assert.equal(view(pending, me).requests[0].title, 'New item');
  assert.equal(view(pending, other).requests.length, 0);
  assert.throws(() => submit(pending, { action: 'withdraw', id }, other));
  assert.throws(() => submit(pending, { action: 'accept', id, lane: 'Assembly' }, me));
  assert.throws(() => apply(d, pending, power));
  const approved = submit(pending, { action: 'accept', id, lane: 'Assembly' }, power);
  assert.equal(approved.years[2027].events.length, 2);
  assert.equal(approved.requests[0].status, 'Added to draft');
  assert.deepEqual(view(approved, other).years, {});
  assert.throws(() => submit(approved, { action: 'accept', id, lane: 'Assembly' }, admin));
  assert.equal(submit(pending, { action: 'withdraw', id }, me).requests[0].status, 'Withdrawn');
});

test('Calendar supports legacy events, publishes only parent details and hides editor notes', () => {
  const d = create(),
    year = d.years[2027],
    event = year.events[0];
  validate(d, {}, admin);
  event.parentDetails = 'Private draft';
  assert.throws(() => validate(d, {}, admin));
  event.audience = 'Staff and parents';
  event.parentDetails = 'x'.repeat(2001);
  assert.throws(() => validate(d, {}, admin));
  event.parentDetails = 'Gate 3\nBring water.';
  year.published = snapshot(year);
  validate(d, {}, admin);
  assert.equal(view(d, user).years[2027].events[0].parentDetails, event.parentDetails);
  assert.equal(view(d, user).years[2027].events[0].notes, undefined);
  event.parentDetails = '';
  assert.equal(snapshot(year).events[0].parentDetails, undefined);
});

function configured() {
  const state = create(),
    year = state.years[2027];
  year.dayNotes = { '2027-03-02': 'Hall unavailable', '2027-03-03': 'Assembly on the field' };
  year.shifts = [
    {
      lane: 'Assembly',
      first: 'PM(i)',
      second: 'PM(ii)',
      schedule: {
        1: { from: '12:30', to: '13:30', secondFrom: '13:30', secondTo: '14:30' },
        7: { secondFrom: '14:00', secondTo: '15:00' },
      },
    },
  ];
  year.glossary = [
    { id: crypto.randomUUID(), tag: 'EL', meaning: 'English Language', active: true },
    { id: crypto.randomUUID(), tag: 'OLD', meaning: 'Retired abbreviation', active: false },
  ];
  year.ramadan = { start: '2027-02-08', end: '2027-03-09' };
  year.formatting = [
    ...systemRules(),
    ...[
      ['tag', 'EL'],
      ['title', 'assembly'],
      ['lane', 'Assembly'],
      ['date', '2027-02-01|2027-02-04'],
    ].map(([type, value]) => ({
      id: crypto.randomUUID(),
      type,
      value,
      fill: '#123ABC',
      text: '',
      border: '#99AAbB',
      active: type !== 'title',
      notes: 'Private rule note',
    })),
  ];
  Object.assign(year.events[0], { tag: 'EL', shift: 'BOTH' });
  return state;
}
test('Published school calendar includes dates with no events, active tags, shifts and ordered styles only', () => {
  const state = configured(),
    year = state.years[2027];
  validate(state, {}, admin);
  assert.deepEqual(view(state, user).years, {});
  year.published = snapshot(year);
  validate(state, {}, admin);
  year.dayNotes['2027-03-02'] = 'Draft change';
  year.shifts[0].schedule[1].from = '12:00';
  year.glossary[0].meaning = 'Draft glossary';
  year.formatting[4].fill = '#778899';
  const visible = view(state, user).years[2027];
  assert.deepEqual(visible, year.published);
  assert.equal(visible.dayNotes['2027-03-02'], 'Hall unavailable');
  assert.equal(visible.shifts[0].schedule[1].from, '12:30');
  assert.equal(visible.events[0].shift, 'BOTH');
  assert.equal(visible.events[0].tag, 'EL');
  assert.equal(visible.glossary.length, 1);
  assert.equal(visible.formatting[4].fill, '#123ABC');
  assert.equal(visible.formatting.length, 7);
  assert.deepEqual(visible.ramadan, year.ramadan);
  assert.doesNotMatch(JSON.stringify(visible), /Draft|Private rule note|Retired|Restricted/);
  assert.equal(view(state, power).years[2027].dayNotes['2027-03-02'], 'Draft change');
});

test('Only administrators can change daily notes and setup. Editors may use existing shifts and tags', () => {
  const state = configured();
  for (const key of ['dayNotes', 'glossary', 'shifts', 'formatting', 'ramadan']) {
    const edit = structuredClone(state);
    if (key === 'dayNotes') edit.years[2027].dayNotes['2027-03-02'] = 'New note';
    if (key === 'glossary') edit.years[2027].glossary[0].meaning = 'EL Department';
    if (key === 'shifts') edit.years[2027].shifts[0].second = 'Group B';
    if (key === 'formatting') edit.years[2027].formatting.reverse();
    if (key === 'ramadan') delete edit.years[2027].ramadan;
    validate(edit, state, admin);
    assert.throws(() => validate(edit, state, power), /Administrator/);
    assert.throws(() => validate(edit, state, user), /editor/);
  }
  const edit = structuredClone(state);
  Object.assign(edit.years[2027].events[0], { tag: 'el', shift: 'PM_II' });
  edit.years[2027].published = snapshot(edit.years[2027]);
  validate(edit, state, power);
  const stale = structuredClone(edit);
  stale.years[2027].published.dayNotes['2027-03-02'] = 'Unreviewed note';
  assert.throws(() => validate(stale, edit, power), /current year draft/);
});
test('Planning dates, shift schedules and split event labels are checked before saving', () => {
  const state = configured();
  for (const change of [
    (y) => (y.dayNotes = { '2027-02-29': 'Wrong date' }),
    (y) => (y.dayNotes = { '2028-01-01': 'Wrong year' }),
    (y) => (y.dayNotes = { '2027-01-01': 'x'.repeat(2001) }),
    (y) => (y.dayNotes = { '2027-01-01': '' }),
    (y) => (y.dayNotes = []),
    (y) => (y.shifts[0].lane = 'Missing'),
    (y) => y.shifts.push({ ...y.shifts[0] }),
    (y) => (y.shifts[0].first = 'pm(ii)'),
    (y) => (y.shifts[0].first = ''),
    (y) => (y.shifts[0].schedule[0] = { from: '11:00', to: '13:00' }),
    (y) => (y.shifts[0].schedule[1].from = '13:30'),
    (y) => delete y.shifts[0].schedule[7].secondTo,
    (y) => (y.shifts[0].schedule[1].from = '25:00'),
    (y) => (y.shifts[0].schedule[1].notes = 'Unexpected field'),
    (y) => (y.events[0].shift = 'A'),
    (y) => delete y.shifts,
  ]) {
    const edit = structuredClone(state);
    change(edit.years[2027]);
    assert.throws(() => validate(edit, state, admin), String(change));
  }
  const edit = structuredClone(state);
  delete edit.years[2027].shifts;
  delete edit.years[2027].events[0].shift;
  delete edit.years[2027].dayNotes['2027-03-03'];
  validate(edit, state, admin);
});
test('Tags are unique and active when first assigned. Existing references survive retirement', () => {
  const state = configured();
  const retired = structuredClone(state);
  retired.years[2027].glossary[0].active = false;
  validate(retired, state, admin);
  const next = structuredClone(retired);
  next.years[2027].events[0].title = 'New title';
  validate(next, retired, power);
  next.years[2027].events.push({ ...next.years[2027].events[0], id: crypto.randomUUID() });
  assert.throws(() => validate(next, retired, power), /active glossary/);
  for (const change of [
    (y) => (y.glossary[0].tag = 'English'),
    (y) => y.glossary.push({ ...y.glossary[0], id: crypto.randomUUID(), tag: 'el' }),
    (y) => y.glossary.push({ ...y.glossary[0], id: crypto.randomUUID(), tag: '[ABC]' }),
    (y) => y.glossary.shift(),
    (y) => (y.events[0].tag = 'UNKNOWN'),
    (y) => (y.events[0].tag = 'OLD'),
    (y) => (y.formatting[4].value = 'OLD'),
    (y) => (y.formatting[4].value = 'UNKNOWN'),
  ]) {
    const edit = structuredClone(state);
    change(edit.years[2027]);
    assert.throws(() => validate(edit, state, admin), String(change));
  }
});
test('Formatting rules can be reordered but locked rules cannot be edited, deleted or duplicated', () => {
  const state = configured();
  for (const change of [
    (y) => (y.formatting[0].border = '#000000'),
    (y) => y.formatting.shift(),
    (y) => y.formatting.push({ ...y.formatting[0] }),
    (y) => (y.formatting[4].fill = 'url(https://example.com)'),
    (y) => (y.formatting[4].text = '#FFFF'),
    (y) => (y.formatting[4].type = 'today'),
    (y) => (y.formatting[6].value = 'Missing'),
    (y) => (y.formatting[7].value = '2027-02-04|2027-02-01'),
    (y) => (y.ramadan.end = '2028-02-01'),
    (y) => (y.ramadan.start = '2027-03-20'),
  ]) {
    const edit = structuredClone(state);
    change(edit.years[2027]);
    assert.throws(() => validate(edit, state, admin), String(change));
  }
});
test('Only an accepting editor assigns a shift and tag to a proposed event', () => {
  const state = configured(),
    event = state.years[2027].events[0];
  const pending = apply({ eventRequest: { ...event, action: 'submit', tag: 'INVALID' } }, state, {
    role: 'user',
    email: 'staff@gsps.edu.sg',
  });
  assert.equal(pending.requests[0].tag, undefined);
  const accept = { action: 'accept', id: pending.requests[0].id, lane: 'Assembly', tag: 'EL', shift: 'PM_I' };
  assert.throws(() => apply({ eventRequest: { ...accept, tag: 'OLD' } }, pending, power), /active glossary/);
  assert.throws(() => apply({ eventRequest: { ...accept, shift: 'A' } }, pending, power), /valid shift/);
  const result = apply({ eventRequest: accept }, pending, power);
  assert.equal(result.years[2027].events.at(-1).tag, 'EL');
  assert.equal(result.years[2027].events.at(-1).shift, 'PM_I');
  assert.equal(result.years[2027].events.length, 2);
});

test('Publish controls teacher visibility separately from drafts and Google sync', async () => {
  const { feed } = await import('../public/suite-calendar-google.js');
  const draft = create();
  const year = draft.years[2027];
  const item = year.events[0];
  year.events.push(
    { ...item, id: crypto.randomUUID(), hidden: true, title: 'Hidden' },
    { ...item, id: crypto.randomUUID(), audience: 'Staff and parents', parentText: 'Parent event' },
  );
  draft.years[2028] = { terms: [], lanes: ['Day'], events: [] };
  draft.lastSync = { school: { year: '2027', completed: 1 } };
  const show = { publishYear: '2027', visible: true };
  const hide = { ...show, visible: false };
  const published = apply(show, draft, power);
  assert.equal(draft.years[2027].published, undefined);
  assert.deepEqual(published.years[2028], draft.years[2028]);
  assert.equal(view(published, user).years[2027].events.length, 2);
  assert.doesNotMatch(JSON.stringify(view(published, user).years), /Hidden|Restricted/);
  const edited = structuredClone(published);
  edited.years[2027].events[0].title = 'Further draft changes';
  const saved = apply(edited, published, power);
  assert.equal(view(saved, user).years[2027].events[0].title, 'School assembly');
  const hidden = apply(hide, saved, admin);
  assert.deepEqual(view(hidden, user).years, {});
  assert.equal(view(hidden, power).years[2027].events[0].title, 'Further draft changes');
  assert.deepEqual(hidden.years[2027].published, published.years[2027].published);
  for (const target of ['parent', 'school'])
    assert.deepEqual(feed(hidden.years[2027].published, target, '2027'), feed(published.years[2027].published, target, '2027'));
  const legacy = structuredClone(published);
  delete legacy.years[2027].visible;
  assert.deepEqual(view(legacy, user), view(published, user));
  const republished = apply(show, hidden, admin);
  assert.equal(view(republished, user).years[2027].events[0].title, 'Further draft changes');
  assert.deepEqual(republished.lastSync, draft.lastSync);
  assert.equal(republished.sync, undefined);
});

test('Staff visibility cannot be forged through ordinary saves or bypass an active sync lock', () => {
  const draft = create();
  const show = { publishYear: '2027', visible: true };
  const hide = { ...show, visible: false };
  const published = apply(show, draft, power);
  for (const cmd of [show, hide]) assert.throws(() => apply(cmd, published, user), /editor/);
  assert.throws(() => apply({ ...show, visible: 'false' }, draft, admin), /staff/);
  assert.throws(() => apply({ ...show, years: {} }, draft, admin), /publication/);
  assert.throws(() => apply({ ...show, publishYear: '2026' }, draft, admin), /saved year/);
  assert.throws(() => apply(hide, draft, admin), /not published/);
  const forged = structuredClone(draft);
  forged.years[2027].published = snapshot(forged.years[2027]);
  assert.throws(() => apply(forged, draft, admin), /Publish year/);
  const hidden = apply(hide, published, admin);
  const unhide = structuredClone(hidden);
  delete unhide.years[2027].visible;
  assert.throws(() => apply(unhide, hidden, power), /Publish year/);
  hidden.sync = { year: '2027', expires: Date.now() + 60000 };
  hidden.years[2027].events[0].title = 'New draft';
  assert.throws(() => apply(show, hidden, admin), /sync in progress/);
});
