import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { apply, view } from '../server/suite-calendar.mjs';
import {
  connectCalendar,
  disconnectCalendar,
  feed,
  reviewChanges,
  review,
  sendChange,
} from '../public/suite-calendar-google.js';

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
const previous = { years: { 2027: { published: publication } } };
const command = (args, state = previous, actor = admin) => apply({ calendarControl: args }, state, actor);

test('Both default subscriptions match v0.9 and only admins may configure shared calendars', async () => {
  const legacy = await readFile(new URL('../../calendar-backend/Code.gs', import.meta.url), 'utf8');
  const { calendars } = view(previous, user);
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
  assert.equal(view(next, user).calendars.parent.id, changes.parent);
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
  assert.ok(!view(end, power).lastSync);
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
test('Verified account, review only reads, writes require etag and suppress notifications', async (t) => {
  const calls = [],
    auth = globalThis.google;
  t.after(() => {
    globalThis.google = auth;
    disconnectCalendar();
  });
  globalThis.google = {
    accounts: {
      oauth2: {
        initTokenClient: (opt) => ({
          requestAccessToken: () => opt.callback({ scope: opt.scope, access_token: 'mocked' }),
        }),
      },
    },
  };
  const [a] = feed(publication, 'parent', '2027');
  let email = 'other@gsps.edu.sg';
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.includes('userinfo')) return Response.json({ email, email_verified: true });
    calls.push({ url, init });
    if (!init.method)
      return Response.json({
        accessRole: 'writer',
        items: [{ ...a, description: 'Old parent information', etag: '"e1"' }],
      });
    return Response.json(a);
  });
  await assert.rejects(connectCalendar('test', admin.email), /same verified/);
  email = admin.email;
  await connectCalendar('test', email);
  const { rows } = await review(email, 'test@group.calendar.google.com', publication, 'parent', '2027');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, undefined);
  assert.match(calls[0].url, /description/);
  assert.equal(rows[0].action, 'Update');
  await sendChange(email, 'test@group.calendar.google.com', rows[0]);
  assert.equal(calls[1].init.method, 'PATCH');
  assert.equal(JSON.parse(calls[1].init.body).description, '');
  assert.equal(calls[1].init.headers['If-Match'], '"e1"');
  assert.match(calls[1].url, /sendUpdates=none/);
  assert.doesNotMatch(calls[1].init.body, /Internal|Staff|Never send/);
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
