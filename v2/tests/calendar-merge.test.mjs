import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeEvents } from '../public/calendar-live.js';
const base = {
  years: {
    2026: {
      lanes: ['Main'],
      terms: [],
      events: [
        { id: 'a', title: 'Open house', venue: 'Hall' },
        { id: 'b', title: 'Sports' },
      ],
    },
  },
};
const copy = () => structuredClone(base);
const events = (obj) => obj.years[2026].events;

test('Shared Calendar combines independent fields, additions and requests without editing the originals', () => {
  const mine = copy(),
    latest = copy();
  latest.requests = [{ id: 'q' }];
  events(mine)[0].title = 'Meet the school';
  events(latest)[0].venue = 'Foyer';
  events(mine).push({ id: 'c', title: 'Assembly' });
  events(latest).push({ id: 'd', title: 'Reading' });
  const result = mergeEvents(base, mine, latest);
  assert.deepEqual(events(result)[0], { id: 'a', title: 'Meet the school', venue: 'Foyer' });
  assert.deepEqual(
    events(result).map((e) => e.id),
    ['a', 'b', 'd', 'c'],
  );
  assert.deepEqual(result.requests, latest.requests);
  assert.equal(events(latest)[0].title, 'Open house');
});
test('Shared Calendar protects review steps, a simultaneous field change and an edited deletion', () => {
  const mine = copy(),
    latest = copy();
  events(mine)[0].title = 'Meet the school';
  events(latest)[0].title = 'Community visit';
  assert.throws(() => mergeEvents(base, mine, latest), /changed/);
  events(mine).shift();
  assert.throws(() => mergeEvents(base, mine, latest), /changed/);
  assert.throws(() => mergeEvents(base, latest, mine), /changed/);
  const publish = copy();
  publish.years[2026].published = {};
  assert.equal(mergeEvents(base, publish, latest), null);
  assert.equal(mergeEvents(base, { calendarControl: {} }, latest), null);
});

test('Independent day notes and event edits merge, including note removal and tag clearing', () => {
  const original = copy();
  original.years[2026].dayNotes = { '2026-03-04': 'Original note' };
  events(original)[0].tag = 'EL';
  const mine = structuredClone(original),
    fresh = structuredClone(original);
  delete mine.years[2026].dayNotes;
  delete events(mine)[0].tag;
  fresh.years[2026].dayNotes['2026-03-05'] = 'Fresh note';
  events(fresh)[0].shift = 'PM_II';
  const merged = mergeEvents(original, mine, fresh);
  assert.deepEqual(merged.years[2026].dayNotes, { '2026-03-05': 'Fresh note' });
  assert.equal(events(merged)[0].tag, undefined);
  assert.equal(events(merged)[0].shift, 'PM_II');
  assert.equal(fresh.years[2026].dayNotes['2026-03-04'], 'Original note');
  assert.equal(events(fresh)[0].tag, 'EL');
});

test('Conflicting daily notes, tags and shifts stay open for review, including simultaneous deletion', () => {
  const mine = copy(),
    latest = copy();
  mine.years[2026].dayNotes = { '2026-03-04': 'A' };
  latest.years[2026].dayNotes = { '2026-03-04': 'B' };
  assert.throws(() => mergeEvents(base, mine, latest), /Planning note.*2026-03-04/);
  assert.throws(() => mergeEvents(mine, base, latest), /Planning note.*2026-03-04/);
  for (const key of ['tag', 'shift']) {
    const mine = copy(),
      latest = copy();
    events(mine)[0][key] = 'A';
    events(latest)[0][key] = 'B';
    assert.throws(() => mergeEvents(base, mine, latest), new RegExp(key));
    events(mine)[0][key] = '';
    events(mine)[0].venue = 'Hall 2';
    assert.equal(events(mergeEvents(base, mine, latest))[0][key], 'B');
  }
});

test('Changing year settings or rule priority always requires a current revision', () => {
  for (const key of ['shifts', 'glossary', 'formatting', 'ramadan']) {
    const mine = copy();
    mine.years[2026][key] = [];
    mine.years[2026].dayNotes = { '2026-03-04': 'A' };
    assert.equal(mergeEvents(base, mine, copy()), null);
  }
});
