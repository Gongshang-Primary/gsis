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
