import test from 'node:test';
import assert from 'node:assert/strict';
import { validate, view } from '../server/suite-calendar.mjs';
import { snapshot } from '../public/suite-calendar-policy.js';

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
  const { apply } = await import('../server/suite-calendar.mjs');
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
