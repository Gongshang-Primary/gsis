import { test, expect } from '@playwright/test';
import { seriesDates, editOccurrences } from '../public/calendar-series.js';
import { snapshot } from '../public/suite-calendar-policy.js';
import { apply, view } from '../server/suite-calendar.mjs';

const draft = {
  title: 'Staff meeting', start: '2027-01-04', end: '2027-01-04', lane: 'Day',
  from: '09:00', to: '10:00', audience: 'Staff', venue: 'Hall', parentText: '', notes: 'Draft only',
};
const weekly = { start: draft.start, frequency: 'weekly', interval: 1, count: 4 };
const calendar = (events) => ({ years: { 2027: { terms: [], lanes: ['Day'], events } } });
const create = () => editOccurrences([], '2027', null, draft, weekly);

test('daily, weekly, and custom dates use Monday weeks and inclusive limits', () => {
  expect(seriesDates('2027', weekly)).toEqual(['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']);
  expect(seriesDates('2027', {
    start: '2027-01-06', frequency: 'custom', interval: 2, weekdays: [1, 3, 7], until: '2027-01-20',
  })).toEqual(['2027-01-06', '2027-01-10', '2027-01-18', '2027-01-20']);
  expect(seriesDates('2028', {
    start: '2028-02-28', frequency: 'daily', interval: 1, count: 3,
  })).toEqual(['2028-02-28', '2028-02-29', '2028-03-01']);
  expect(seriesDates('2027', { ...weekly, count: 1 })).toEqual([draft.start]);
});

test('invalid rules and events crossing the year never create a partial series', () => {
  for (const bad of [
    { count: 0 }, { count: 2.5 }, { count: 367 }, { count: '3' }, { interval: 0 }, { interval: 1.5 },
    { frequency: 'monthly' }, { frequency: 'custom', weekdays: [] }, { weekdays: [1] },
    { frequency: 'custom', weekdays: [1, 1] }, { frequency: 'custom', weekdays: [0, 1] },
    { until: '2027-04-01' }, { start: '2027-02-29' }, { start: '2027-12-30' },
  ]) expect(() => seriesDates('2027', { ...weekly, ...bad })).toThrow();
  expect(() => seriesDates('2027', {
    start: draft.start, frequency: 'daily', interval: 1, until: '2028-01-01',
  })).toThrow();
  const start = '2027-12-24';
  expect(() => editOccurrences([], '2027', null, { ...draft, start, end: '2027-12-25' },
    { ...weekly, start, count: 2 })).toThrow();
});

test('one edit, one deletion, and a whole series change preserve independent exceptions', () => {
  const events = create();
  expect(new Set(events.map((event) => event.seriesId)).size).toBe(1);
  expect(new Set(events.map((event) => event.id)).size).toBe(4);
  const moved = editOccurrences(events, '2027', events[1], {
    ...draft, start: '2027-01-12', end: '2027-01-13', venue: 'Studio',
  });
  expect(moved[1]).toMatchObject({ id: events[1].id, occurrenceDate: '2027-01-11', venue: 'Studio' });
  expect(moved[0]).toEqual(events[0]);
  const remaining = moved.slice(1);
  const extended = editOccurrences(remaining, '2027', remaining[1], { ...draft, title: 'Workshop' },
    { ...weekly, count: 5 });
  expect(extended.map((e) => e.start)).toEqual(['2027-01-12', '2027-01-18', '2027-01-25', '2027-02-01']);
  expect(extended.map((e) => e.title)).toEqual(Array(4).fill('Workshop'));
  expect(extended[0]).toMatchObject({ id: events[1].id, venue: 'Studio', end: '2027-01-13' });
  expect(extended.slice(0, 3).map((e) => e.id)).toEqual(remaining.map((e) => e.id));
  expect(events[1].venue).toBe('Hall');
});

test('server checks series metadata and published events contain no draft recurrence or notes', () => {
  const data = calendar(create());
  const admin = { role: 'admin' };
  expect(apply(data, {}, admin).years).toEqual(data.years);
  for (const change of [
    { seriesId: 'invalid' }, { occurrenceDate: '2027-01-05' }, { occurrenceDate: draft.start },
    { recurrence: { ...weekly, count: 3 } }, { recurrence: { ...weekly, comment: 'private' } },
  ]) {
    const bad = structuredClone(data);
    Object.assign(bad.years[2027].events[1], change);
    expect(() => apply(bad, {}, admin)).toThrow();
  }
  data.years[2027].published = snapshot(data.years[2027]);
  const staff = view(apply(data, {}, admin), { role: 'user' });
  expect(staff.years[2027].events).toHaveLength(4);
  for (const e of staff.years[2027].events)
    for (const key of ['seriesId', 'recurrence', 'occurrenceDate', 'notes']) expect(e).not.toHaveProperty(key);
});
