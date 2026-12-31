import assert from 'node:assert/strict';
import test from 'node:test';
import { scheduleFor, slotFor } from '../public/calendar-schedule.js';
import { apply, validate, view } from '../server/suite-calendar.mjs';

const admin = { role: 'admin' }, power = { role: 'power' };
const template = () => ({
  years: {
    2027: {
      terms: [],
      lanes: ['Day', 'Assembly', 'FTT', 'CCE / FTGP'],
      events: [{
        id: crypto.randomUUID(), title: 'Briefing', lane: 'Assembly',
        start: '2027-01-04', end: '2027-01-04', from: '07:30', to: '08:30',
        venue: 'Hall', notes: '', audience: 'Staff', parentText: '',
      }],
    },
  },
});

test('V1 category defaults use school weekdays independent of local time zone', () => {
  const school = {};
  for (const [lane, weekday, to] of [
    ['Assembly', 1, '08:30'], ['FTT', 3, '08:00'], ['CCE / FTGP', 5, '08:30'], ['FTGP', 5, '08:30'],
  ]) {
    for (let i = 0; i <= 6; i++) {
      const date = '2027-01-0' + (3 + i);
      assert.deepEqual(slotFor(school, lane, date), i === weekday ? { from: '07:30', to } : false);
    }
  }
  assert.deepEqual(slotFor(school, 'In-Curriculum', '2027-01-03'), { from: '07:30', to: '13:30' });
  assert.deepEqual(slotFor(school, 'Evening', '2027-01-04'), { from: '18:00', to: '20:00' });
  assert.equal(scheduleFor(school, 'Day'), null);
  assert.equal(scheduleFor(school, 'constructor'), null);
});

test('Only admins change the schedule. Publishing copies the schedule without changing older events', () => {
  const prior = template();
  const next = structuredClone(prior);
  next.years[2027].laneSchedule = {
    FTT: null,
    Day: { 0: { from: '', to: '' } },
    Assembly: { 4: { from: '09:30', to: '10:00' } },
  };
  assert.throws(() => apply(next, prior, power), /Administrator/);
  const state = apply(next, prior, admin);
  const published = apply({ publishYear: '2027', visible: true }, state, power);
  const entry = view(published, { role: 'user' }).years[2027];
  assert.equal(slotFor(entry, 'FTT', '2027-01-04'), null);
  assert.deepEqual(slotFor(entry, 'Day', '2027-01-03'), { from: '', to: '' });
  assert.equal(slotFor(entry, 'Assembly', '2027-01-04'), false);
  assert.deepEqual(slotFor(entry, 'Assembly', '2027-01-07'), { from: '09:30', to: '10:00' });
  assert.equal(entry.events[0].start, '2027-01-04');
  published.years[2027].laneSchedule.Assembly[4].from = '09:00';
  assert.equal(published.years[2027].published.laneSchedule.Assembly[4].from, '09:30');
});

test('Reject unknown categories, malformed settings, incomplete times and invalid intervals', () => {
  for (const invalid of [
    [], null, { Other: null }, { FTT: {} }, { FTT: 'none' }, { FTT: [] },
    { FTT: { 7: { from: '', to: '' } } }, { FTT: { 2: null } },
    ...[
      {}, { from: '07:30' }, { from: '24:00', to: '25:00' }, { from: '', to: '12:30' },
      { from: '12:00', to: '12:00' }, { from: '11:00', to: '10:00' },
      { from: '', to: '', extra: '' },
    ].map(slot => ({ Assembly: { 0: slot } })),
  ]) {
    const next = template();
    next.years[2027].laneSchedule = invalid;
    assert.throws(() => validate(next, {}, admin));
  }
});

test('New placements including proposals respect weekday, while original placements can still be edited', () => {
  const prior = template();
  const event = prior.years[2027].events[0];
  event.start = event.end = '2027-01-05';
  const next = structuredClone(prior);
  const edited = next.years[2027].events[0];
  edited.title = 'Updated';
  validate(next, prior, power);
  assert.throws(() => validate(next, {}, admin), /unavailable/);
  edited.lane = 'FTT';
  assert.throws(() => validate(next, prior, power), /unavailable/);
  edited.start = edited.end = '2027-01-06';
  validate(next, prior, power);
  const submitted = apply({ eventRequest: { ...event, action: 'submit' } }, prior,
    { role: 'user', email: 'staff@example.test' });
  const command = { action: 'accept', id: submitted.requests[0].id, lane: 'Assembly' };
  assert.throws(() => apply({ eventRequest: command }, submitted, admin), /unavailable/);
  assert.equal(submitted.requests[0].status, 'Pending');
});
