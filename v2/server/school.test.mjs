import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { unstable_dev } from 'wrangler';
import { authenticate } from './auth.mjs';

const admin = 'test-admin@example.test',
  kp = 'test-planner@example.test';
const vars = {
  ADMIN_EMAILS: admin + ',second@gsps.edu.sg',
  KP_EMAILS: kp,
  LOCAL_EMAIL: admin,
  VENUES_JSON: '["Room A"]',
};
const blank = () => ({ id: crypto.randomUUID(), name: '', short: '', levels: Array(6).fill(null) });
let worker, url;
before(async () => {
  worker = await unstable_dev('server/index.mjs', {
    local: true,
    ip: '127.0.0.1',
    port: 0,
    persist: false,
    vars,
    config: 'wrangler.jsonc',
    experimental: { watch: false, disableExperimentalWarning: true, disableDevRegistry: true },
  });
  url = 'http://127.0.0.1:' + worker.port + '/deploy/api/';
});
after(async () => {
  await worker?.stop();
});

async function api(action, body, status = 200, asKP = false) {
  const response = await fetch(url + action, {
    method: body ? 'POST' : 'GET',
    body: body && JSON.stringify({ expectedActor: asKP ? kp : admin, ...body }),
    headers: { 'Content-Type': 'application/json', Cookie: asKP ? 'gsis_local_role=kp' : '' },
  });
  const data = await response.text();
  assert.equal(response.status, status, data.slice(0, 300));
  return JSON.parse(data);
}

test('local credentials and forged email headers fail away from loopback', async () => {
  const request = new Request('https://example.test/deploy', {
    headers: {
      'Cf-Access-Authenticated-User-Email': admin,
      'X-Verified-User': admin,
      Cookie: 'gsis_local_role=kp',
    },
  });
  assert.equal(await authenticate(request, vars), null);
  assert.equal(await authenticate(new Request(url), { ...vars, GOOGLE_CLIENT_ID: 'required' }), null);
  assert.equal(
    (await fetch(url + 'create', { method: 'POST', headers: { Origin: 'https://example.test' } })).status,
    403,
  );
});

test('permissions, version conflicts, copied audit, venue snapshot and frozen publication', async () => {
  await api('create', { name: 'Wrong account', expectedActor: kp }, 403);
  const [p] = (await api('create', { name: 'First', start: '2027-01-02', note: 'Hello' }, 200, true)).plans;
  assert.equal(p.audit[0].actor, kp);
  assert.deepEqual(p.venues, []);
  await api('create', { name: ' first ' }, 400);
  await api('create', { name: 'Other', start: '2027-02-29' }, 400);
  for (const op of ['publish', 'refresh', 'delete']) await api(op, p, 403, true);
  const [fresh] = (await api('refresh', p)).plans;
  assert.deepEqual(fresh.venues, ['Room A']);
  await api('rename', { ...p, name: 'Stale' }, 409);
  const [original, copied] = (await api('duplicate', { ...fresh, name: 'Copy' })).plans;
  assert.equal(copied.note, 'Hello');
  assert.equal(copied.start, p.start);
  assert.deepEqual(copied.venues, fresh.venues);
  assert.deepEqual(copied.audit.slice(1), fresh.audit);
  assert.equal(copied.audit[0].sourcePlanId, original.id);
  const { published, plans } = await api('publish', original);
  assert.equal(published.id, p.id);
  await api('delete', plans[0], 409);
  const state = await api('note', { ...plans[0], note: 'Edited' });
  assert.equal(state.published.note, 'Hello');
  assert.equal(state.plans[1].note, 'Hello');
  assert.equal(state.plans[0].note, 'Edited');
  assert.equal((await api('note', { ...plans[0], note: 'Latest' })).plans[0].note, 'Latest');
  await api('delete', copied);
});

test('shared edits preserve order, trim names, revalidate all rows and unform a level', async () => {
  const { id } = (await api('create', { name: 'Classes' })).plans.at(-1);
  const save = async (base, classes, status) =>
    (await api('classes', { id, base, classes }, status)).plans?.at(-1).classes;
  const base = await save([], [{ ...blank(), name: ' A ', short: 'alpha' }, blank(), blank()]);
  assert.equal(base[0].name, 'A');
  const one = structuredClone(base),
    two = structuredClone(base);
  one[0].levels[0] = 'HA';
  two[0].name = 'B';
  await save(base, one);
  const merged = await save(base, two);
  assert.equal(merged[0].levels[0], 'HA');
  assert.equal(merged[0].name, 'B');
  await save(base, [...base, { ...blank(), name: ' b ' }], 400);
  await save(base, [...base, { ...blank(), short: 'ALPHA' }], 400);
  await save(base, [...base].reverse(), 400);
  assert.deepEqual((await api('state')).plans.at(-1).classes, merged);
  assert.equal((await save(merged, two))[0].levels[0], null);
});

test('another actor cannot write a locked cell even with the same client ID', async (t) => {
  const p = (await api('create', { name: 'Locks' })).plans.at(-1);
  const clientId = crypto.randomUUID();
  const socket = new WebSocket(url.replace('http:', 'ws:') + 'live?clientId=' + clientId);
  t.after(() => socket.close());
  function receive(predicate) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Socket timeout')), 3000);
      function handle(e) {
        const msg = JSON.parse(e.data);
        if (!predicate(msg)) return;
        clearTimeout(timer);
        socket.removeEventListener('message', handle);
        resolve(msg);
      }
      socket.addEventListener('message', handle);
    });
  }
  await receive((m) => m.type === 'locks');
  const target = { planId: p.id, rowId: p.id, field: 'note' };
  socket.send(JSON.stringify({ ...target, type: 'lock' }));
  const event = await receive((m) => m.locks?.length === 1);
  assert.equal(event.locks[0].email, admin);
  const note = { ...p, clientId, note: 'KP' };
  await api('note', note, 409, true);
  socket.send(JSON.stringify({ ...target, type: 'unlock' }));
  await receive((m) => m.locks?.length === 0);
  const changed = receive((m) => m.type === 'changed');
  await api('note', note, 200, true);
  await changed;
});

test('a silent socket loses its lease and another user can save', async (t) => {
  const p = (await api('create', { name: 'Expired lock' })).plans.at(-1);
  const clientId = crypto.randomUUID();
  const socket = new WebSocket(url.replace('http:', 'ws:') + 'live?clientId=' + clientId);
  t.after(() => socket.close());
  const cell = { planId: p.id, rowId: p.id, field: 'note' };
  const expiry = new Promise((resolve, reject) => {
    let acquired = false;
    const timeout = setTimeout(() => reject(new Error('Lock expiry timeout')), 22000);
    socket.onmessage = (e) => {
      const event = JSON.parse(e.data);
      if (event.type !== 'locks') return;
      if (event.locks.length) acquired = true;
      else if (acquired) {
        clearTimeout(timeout);
        resolve();
      } else socket.send(JSON.stringify({ ...cell, type: 'lock' }));
    };
  });
  await expiry;
  await api('note', { ...p, note: 'After expiry' }, 200, true);
});

test('manual membership enforces admin floor, batch atomicity, scope and role changes', async () => {
  const initial = (await api('state')).access;
  const revision = initial.revision;
  const add = {
    operation: 'add',
    emails: ' Third.Test@gsps.edu.sg ;fourth@gsps.edu.sg;third.test@gsps.edu.sg;',
    role: 'admin',
    revision,
  };
  assert.equal((await api('state', null, 200, true)).access, undefined);
  await api('users', add, 403, true);
  const second = { emails: 'second@gsps.edu.sg', revision };
  await api('users', { ...second, operation: 'remove' }, 409);
  await api('users', { ...second, operation: 'change', role: 'power' }, 409);
  await api('users', { ...add, emails: 'good@gsps.edu.sg;bad@other.test' }, 400);
  const added = (await api('users', add)).access;
  assert.equal(added.members.length, initial.members.length + 2);
  assert.equal(added.history[0].actor, admin);
  await api('users', add, 409);
  const changed = (
    await api('users', { ...second, operation: 'change', role: 'power', revision: added.revision })
  ).access;
  assert.equal(changed.members.find((m) => m.email === second.emails).role, 'power');
  const removed = (await api('users', { ...second, operation: 'remove', revision: changed.revision })).access;
  assert.equal(
    removed.members.some((m) => m.email === second.emails),
    false,
  );
  assert.equal(removed.history[0].before, 'power');
});
