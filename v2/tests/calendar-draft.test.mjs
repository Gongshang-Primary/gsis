import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarDraft } from '../public/calendar-draft.js';
import { liveCalendar, mergeEvents } from '../public/calendar-live.js';

const year = (title) => ({ terms: [], lanes: ['Day'], events: [{ id: 'a', title }] });
const make = (role = 'admin') => ({
  user: { email: 'editor@example.test', role },
  revision: 1, data: { years: { 2027: year('Initial') } }, status() {},
});
function memory() {
  const cache = new Map();
  return { getItem: (k) => cache.get(k), setItem: (k, v) => cache.set(k, v), removeItem: (k) => cache.delete(k) };
}
test('reload restores only the signed in editor draft with its original revision', () => {
  const cache = memory(), ctx = make(), original = calendarDraft(ctx, () => cache);
  original.stage('2027', year('Local'));
  original.persist();
  const other = make();
  other.user.email = 'someone@example.test';
  assert.equal(calendarDraft(other, () => cache).dirty, false);
  const next = make();
  next.revision = 2;
  next.data.years[2027] = year('Other edit');
  const draft = calendarDraft(next, () => cache);
  assert.equal(draft.revision, 1);
  assert.equal(next.data.years[2027].events[0].title, 'Local');
  assert.equal(draft.base.years[2027].events[0].title, 'Initial');
  assert.equal(calendarDraft(make('user'), () => cache).dirty, false);
  assert.equal(calendarDraft(make(), () => cache).dirty, false);
  original.clear();
});
test('storage failure is visible and never initiates a server write', () => {
  const ctx = make();
  const draft = calendarDraft(ctx, () => { throw Error('Storage blocked'); });
  draft.stage('2027', year('New'));
  draft.persist();
  assert.match(draft.warning, /only in memory/);
  assert.equal(draft.dirty, true);
  draft.clear();
});
test('recurring event conflicts protect the entire series and allow unrelated edits', () => {
  const base = make().data;
  const a = base.years[2027].events[0];
  Object.assign(a, { recurrence: { interval: 1 }, seriesId: 's' });
  base.years[2027].events.push({ ...a, id: 'b' });
  const local = structuredClone(base), remote = structuredClone(base);
  local.years[2027].events[0].title = 'New';
  remote.years[2027].events.push({ id: 'c' });
  assert.equal(mergeEvents(base, local, remote).years[2027].events.length, 3);
  remote.years[2027].events[1].title = 'Conflict';
  assert.throws(() => mergeEvents(base, local, remote), /Recurring events/);
});
test('no write until Save, live refresh cannot overwrite a draft, errors preserve it, discard reloads', async () => {
  const ctx = make(), server = make(), calls = [];
  let socket, fail = true, resolveSave;
  const listener = { addEventListener() {}, querySelector: () => null };
  Object.assign(globalThis, {
    WebSocket: class { constructor() { socket = this; } },
    window: listener, document: listener, sessionStorage: memory(),
    location: { href: 'https://example.test/v2/calendar/', protocol: 'https:' },
  });
  const commit = liveCalendar(ctx, async (action, body) => {
    calls.push(action);
    if (action === 'state') return structuredClone({ ...server, status: undefined });
    if (fail) throw Error('Offline');
    await new Promise((resolve) => { resolveSave = resolve; });
    return { revision: 3, data: body.data };
  }, () => {});
  const d = ctx.calendarDraft;
  d.stage('2027', year('A'));
  d.stage('2027', year('B'));
  socket.onmessage({ data: JSON.stringify({ type: 'calendar', revision: 2 }) });
  assert.deepEqual(calls, []);
  await assert.rejects(commit({ calendarControl: {} }), /Save or discard/);
  await assert.rejects(commit(ctx.data), /Offline/);
  assert.equal(d.dirty, true);
  fail = false;
  const pending = commit(ctx.data);
  assert.throws(() => d.stage('2027', year('C')), /Wait/);
  resolveSave();
  await pending;
  assert.equal(d.dirty, false);
  assert.deepEqual(calls, ['save', 'save']);
  server.revision = 4;
  d.stage('2027', year('D'));
  await ctx.discardCalendar();
  assert.equal(d.dirty, false);
  assert.equal(ctx.data.years[2027].events[0].title, 'Initial');
  assert.equal(ctx.revision, 4);
});

test('Teacher visibility requires the exact saved revision and cannot overwrite local changes', async () => {
  const ctx = make(), calls = [];
  const listener = { addEventListener() {}, querySelector: () => null };
  Object.assign(globalThis, {
    WebSocket: class {}, window: listener, document: listener, sessionStorage: memory(),
    location: { href: 'https://example.test/v2/calendar/', protocol: 'https:' },
  });
  const publish = { publishYear: '2027', visible: true };
  const commit = liveCalendar(ctx, async (action, body) => {
    calls.push(action);
    if (action === 'state') return { user: ctx.user, revision: 2, data: make().data };
    assert.deepEqual(body, { revision: 1, expectedActor: ctx.user.email, data: publish });
    throw Object.assign(Error('Stale review'), { status: 409 });
  }, () => {});
  await assert.rejects(commit(publish), /Stale review/);
  assert.equal(calls.filter(x => x === 'save').length, 1);
  ctx.calendarDraft.stage('2027', year('Local'));
  await assert.rejects(commit(publish), /Save or discard/);
  await assert.rejects(commit({ ...publish, visible: false }), /Save or discard/);
  assert.equal(ctx.data.years[2027].events[0].title, 'Local');
  assert.equal(ctx.calendarDraft.dirty, true);
  assert.equal(calls.includes('helper'), false);
  ctx.calendarDraft.clear();
});
