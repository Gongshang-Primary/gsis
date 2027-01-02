import { reviewDraft } from '../tests/fixtures/deploy.mjs';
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

test('permissions, version conflicts, fresh audit, venue snapshot and frozen publication', async () => {
  await api('create', { name: 'Wrong account', expectedActor: kp }, 403);
  const [p] = (await api('create', { name: 'First', start: '2027-01-02', note: 'Hello' }, 200, true)).plans;
  assert.equal(p.audit[0].actor, kp);
  assert.equal(p.venues.length, 143);
  await api('create', { name: ' first ' }, 400);
  await api('create', { name: 'Other', start: '2027-02-29' }, 400);
  for (const op of ['refresh', 'delete']) await api(op, p, 403, true);
  const [fresh] = (await api('refresh', p)).plans;
  assert.deepEqual(fresh.venues, p.venues);
  await api('rename', { ...p, name: 'Stale' }, 409);
  const [original, copied] = (await api('duplicate', { ...fresh, name: 'Copy' })).plans;
  assert.equal(copied.note, 'Hello');
  assert.equal(copied.start, p.start);
  assert.deepEqual(copied.venues, fresh.venues);
  assert.equal(copied.audit.length, 1);
  assert.equal(copied.audit[0].sourcePlanId, original.id);
  const { published, plans } = await api('publish', await reviewDraft((op,body)=>api(op,body,200,true),original), 200, true);
  assert.equal(published.publishedBy, kp);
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

async function liveClient(t) {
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
  return { clientId, socket, receive };
}

test('another actor cannot write a locked cell even with the same client ID', async (t) => {
  const p = (await api('create', { name: 'Locks' })).plans.at(-1);
  const { clientId, socket, receive } = await liveClient(t);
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
  assert.deepEqual((await api('state', null, 200, true)).access, initial);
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

test('Venue snapshot is independent, editable by planners and rejects invalid or forged fields', async () => {
  const plan = (await api('create', { name: 'Venue test' })).plans.at(-1);
  const id = plan.id,
    first = plan.venues[0].id;
  const edit = (values, status = 200) => api('venues', { id, revision:plan.revision, edits: [{
    id: first, values, original:Object.fromEntries(Object.keys(values).map(key=>[key,plan.venues[0][key]])),
  }] }, status, true);
  assert.equal(new Set(plan.venues.map((v) => v.unit)).size, 143);
  assert.equal(plan.venues.filter((v) => v.name === 'Utility Room').length, 6);
  await edit({ unit: '  a1 -24a' }, 400);
  await edit({ capacity: 'thirty' }, 400);
  await edit({ palFormTeachers: true }, 400);
  await edit({ name: 'Changed' });
  await edit({ name: 'Stale change' },409);
  await api('venues',{id,edits:[{id:first,values:{name:'No original'}}]},409,true);
  const current = (await edit({ capacity: '40' })).plans.at(-1);
  assert.equal(current.venues[0].name, 'Changed');
  assert.equal(current.venues[0].capacity, '40');
  const refreshed = (await api('refresh', { id, revision: current.revision })).plans.at(-1);
  assert.deepEqual(refreshed.venues, current.venues);
  const copied = (await api('duplicate', { id, revision: refreshed.revision, name: 'Venues copy' })).plans.at(
    -1,
  );
  assert.deepEqual(copied.venues, current.venues);
  const after = await api('venues', { id, revision: refreshed.revision, edits: [{
    id: first, values: { name: 'New name' }, original: { name: refreshed.venues[0].name },
  }] }, 200, true);
  assert.equal(after.plans.at(-2).venues[0].name, 'New name');
  assert.equal(after.plans.at(-1).venues[0].name, 'Changed');
  assert.equal(after.plans.at(-2).audit[0].actor, kp);
});
test('PAL is admin only, plan specific and deduplicates form teachers in P1 and P2 only', async () => {
  const { palTeachers, requirePalAdmin } = await import('./pal.mjs');
  const p = (await api('create', { name: 'PAL', palFormTeachers: true })).plans.at(-1);
  assert.equal(p.palFormTeachers, false);
  const body = { id: p.id, revision: p.revision, enabled: true };
  await api('pal', body, 403, true);
  await api('pal', { ...body, enabled: 'true' }, 400);
  const changed = (await api('pal', body)).plans.at(-1);
  assert.equal(changed.palFormTeachers, true);
  assert.equal(changed.audit[0].actor, admin);
  await api('pal', { ...body, enabled: false }, 409);
  const copy = (await api('duplicate', { id: p.id, revision: changed.revision, name: 'PAL copy' })).plans.at(
    -1,
  );
  assert.equal(copy.palFormTeachers, true);
  assert.throws(() => requirePalAdmin({ role: 'power' }));
  for (const level of ['P1', 'P2'])
    assert.deepEqual(palTeachers(changed, level, ['A', 'B'], ['B', 'C']), ['B', 'C', 'A']);
  assert.deepEqual(palTeachers(changed, 'P3', ['A']), []);
  assert.deepEqual(palTeachers(p, 'P1', ['A']), []);
});

test('subjects start in fixed order, merge by ID and belong to one draft only', async () => {
  const first = (await api('create', { name: 'Subject plan' })).plans.at(-1);
  const { id, subjects: base } = first;
  assert.deepEqual(
    base.map((r) => r.short),
    'FT|EL|LSP|FEL|RRP|SDR|Math|LSM|FMA|CL|ML|TL|CCE|HCL|HML|HTL|MTSP|FCL|FML|FTL|Science|FSC|SS|PHE|Art|Music|PAL|CCE EL|E2K|PD'.split(
      '|',
    ),
  );
  assert.ok(base.every((r) => r.name && !('levels' in r)));
  const save = (subjects, status = 200) => api('subjects', { id, base, subjects }, status, true);
  await save([...base].reverse(), 400);
  await save(base.slice(1), 400);
  await save([{ ...base[0], short: ' el ' }, ...base.slice(1)], 400);
  await save([{ ...base[0], name: 'Form time' }, ...base.slice(1)]);
  const changed = (await save([{ ...base[0], short: 'Form' }, ...base.slice(1)])).plans.at(-1);
  assert.deepEqual(changed.subjects[0], { ...base[0], name: 'Form time', short: 'Form' });
  assert.equal(changed.audit[0].actor, kp);
  const copy = (await api('duplicate', { id, revision: changed.revision, name: 'Subject copy' })).plans.at(
    -1,
  );
  assert.deepEqual(copy.subjects, changed.subjects);
  const saved = await save([{ ...base[0], short: 'FTime' }, ...base.slice(1)]);
  assert.equal(saved.plans.at(-1).subjects[0].short, 'Form');
  assert.equal((await api('create', { name: 'Fresh subjects' })).plans.at(-1).subjects[0].short, 'FT');
});

test('loads follow subject identity, stay independent and validate saves atomically', async () => {
  const plan = (await api('create', { name: 'Load plan' })).plans.at(-1);
  const { id, subjects, loads } = plan;
  const [ft, el, lsp] = subjects.map((s) => s.id);
  assert.deepEqual(
    loads.map((r) => r.level),
    ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'],
  );
  for (const r of loads) for (const s of subjects) assert.equal(r[s.id], '');
  const save = (values, status = 200) =>
    api('loads', { id, edits: [{ id: loads[0].id, values }] }, status, true);
  for (const invalid of ['-1', '.25', '1.51', 'NaN', null, {}, 'abc'])
    await save({ [ft]: '9', [el]: invalid }, 400);
  await save({ Unknown: '2' }, 409);
  assert.equal((await api('state')).plans.at(-1).loads[0][ft], '');
  await save({ [ft]: 0, [el]: '.5', [lsp]: ' N/A ' });
  const after = (await save({ [el]: 12.5 })).plans.at(-1);
  assert.deepEqual(
    [ft, el, lsp].map((k) => after.loads[0][k]),
    ['0', '12.5', 'n/a'],
  );
  const renamed = structuredClone(subjects);
  renamed[1].short = 'English';
  renamed.push({ id: crypto.randomUUID(), short: 'ZZ', name: 'Extra' });
  const updated = (await api('subjects', { id, base: subjects, subjects: renamed })).plans.at(-1);
  assert.equal(updated.loads[0][el], '12.5');
  assert.equal(updated.loads[0][renamed.at(-1).id], '');
  const copy = (await api('duplicate', { id, revision: updated.revision, name: 'Load copy' })).plans.at(-1);
  assert.deepEqual(copy.loads, updated.loads);
  const cleared = await save({ [el]: '' });
  assert.equal(cleared.plans.at(-2).loads[0][el], '');
  assert.equal(cleared.plans.at(-1).loads[0][el], '12.5');
});

test('power users configure one subject type per subject independently for each plan', async () => {
  const { id, subjects, types } = (await api('create', { name: 'Types' })).plans.at(-1);
  assert.equal(types.length, subjects.length);
  const change = (i, mode) => ({ id: subjects[i].id, values: { mode } });
  const save = (edits, status = 200) => api('types', { id, edits }, status, true);
  await save([change(0, 'tg'), change(1, 'other')], 400);
  await save([{ ...change(0, 'tg'), id: crypto.randomUUID() }], 400);
  await save([change(0, 'tg'), change(0, 'both')], 400);
  await save([{ id: subjects[0].id, values: { name: 'Fake' } }], 400);
  assert.deepEqual((await api('state')).plans.at(-1).types, types);
  await save([change(1, 'tg')]);
  const renamed = structuredClone(subjects);
  renamed[1].short = 'English';
  renamed.push({ id: crypto.randomUUID(), short: 'ZZ', name: 'Custom' });
  const updated = (await api('subjects', { id, base: subjects, subjects: renamed })).plans.at(-1);
  assert.equal(updated.types[1].mode, 'tg');
  assert.equal(updated.types.at(-1).mode, types[0].mode);
  await api('duplicate', { id, revision: updated.revision, name: 'Types copy' });
  const result = await save([change(1, 'both')]);
  assert.equal(result.plans.at(-2).types[1].mode, 'both');
  assert.equal(result.plans.at(-1).types[1].mode, 'tg');
});

test('eligibility follows the subject setting and fails closed for unknown subjects', async () => {
  const { permitsSubject } = await import('../public/type-policy.js');
  for (const [mode, canClass, canTG] of [
    ['class', true, false],
    ['tg', false, true],
    ['both', true, true],
  ]) {
    const plan = { types: [{ id: 'EL', mode }] };
    assert.equal(permitsSubject(plan, 'EL', 'class'), canClass);
    assert.equal(permitsSubject(plan, 'EL', 'tg'), canTG);
    assert.equal(permitsSubject(plan, 'XX', 'tg'), false);
  }
});

test('fortnight edits are atomic, independent and follow the subject ID', async () => {
  const { id, subjects, loads } = (await api('create', { name: 'Fortnight' })).plans.at(-1);
  const el = subjects[1].id;
  const key = 'P1:' + el;
  const save = (values, status = 200) => api('splits', { id, edits: [{ id: key, values }] }, status, true);
  await save({ wt: '2', wd: '2', ws: '5', enabled: true, fd: '1', remarks: 'LSP' });
  for (const invalid of ['-1', '1.25', '201', 'abc']) await save({ remarks: 'bad', ws: invalid }, 400);
  await save({ target: '99' }, 400);
  await save({ enabled: false });
  const updated = (await api('loads', { id, edits: [{ id: loads[0].id, values: { [el]: 15 } }] })).plans.at(
    -1,
  );
  assert.equal(updated.splits[key].fd, '1');
  assert.equal(updated.splits[key].remarks, 'LSP');
  await api('duplicate', { id, revision: updated.revision, name: 'Fortnight copy' });
  const after = await save({ fd: '', enabled: true });
  assert.equal(after.plans.at(-1).splits[key].fd, '1');
  assert.equal(after.plans.at(-1).splits[key].enabled ?? false, false);
  assert.equal(after.plans.at(-2).splits[key].fd, undefined);
});

test('subject specifics validates and copies independent settings for power users', async () => {
  const { id, subjects } = (await api('create', { name: 'Specifics' })).plans.at(-1);
  const save = (values, status = 200) =>
    api('specifics', { id, edits: [{ id: subjects[1].id, values }] }, status, true);
  await save({ staffDevt: true }, 400);
  await save({ staffDevt: 'Yes' }, 400);
  await save({ staffDevt: true, teaching: false });
  await save({ teaching: true }, 400);
  const before = (await save({ staffDevt: false, teaching: false, specialist: true, suffix: 'MTL', offload: '20%' })).plans.at(
    -1,
  );
  for (const offload of ['101%', '-1 periods', '3.25 periods', 'both', ''])
    await save({ suffix: 'new', offload }, 400);
  await save({ suffix: '(MTL)' }, 400);
  await save({ specialist: 'Yes' }, 400);
  await save({ teaching: 'No' }, 400);
  await api('duplicate', { id, revision: before.revision, name: 'Specifics copy' });
  const result = await save({ teaching: true, specialist: false, suffix: null, offload: '15.5 periods' });
  assert.equal(result.plans.at(-1).specifics[subjects[1].id].teaching, false);
  assert.equal(result.plans.at(-1).specifics[subjects[1].id].suffix, 'MTL');
  assert.deepEqual(result.plans.at(-2).specifics[subjects[1].id], { offload: '15.5 periods' });
});

test('Program lists delete only explicit IDs, preserve order and copy independently', async () => {
  const { id } = (await api('create', { name: 'Program lists' })).plans.at(-1);
  let plan;
  for (const kind of ['departments', 'committees', 'ccas', 'plts', 'events', 'duties']) {
    const rows = ['One', 'Two'].map((name) => ({ id: crypto.randomUUID(), name }));
    const submit = (base, draft, removals = [], status = 200) =>
      api(kind, { id, base, [kind]: draft, removals }, status, true);
    plan = (await submit([], rows)).plans.at(-1);
    await submit(rows, rows.slice(1), [], 400);
    await submit(rows, [...rows].reverse(), [], 400);
    await submit(rows, rows.slice(1), [{ id: rows[0].id, revision: plan.revision - 1 }], 409);
    plan = (await submit(rows, rows.slice(1), [{ id: rows[0].id, revision: plan.revision }])).plans.at(-1);
    // Legacy PLTs omit the flag. Saving must retain them as PLTs, even though new UI rows default to IMP.
    assert.deepEqual(plan[kind], [kind === 'plts' ? { ...rows[1], imp: false } : rows[1]]);
  }
  const copy = (await api('duplicate', { id, revision: plan.revision, name: 'Program copied' })).plans.at(-1);
  assert.deepEqual(copy.plts, plan.plts);
  assert.deepEqual(copy.events, plan.events);
  assert.deepEqual(copy.duties, plan.duties);
  assert.notEqual(copy.duties[0].id, copy.events[0].id);
  const edited = await api('duties', {
    id: copy.id,
    base: copy.duties,
    duties: [{ ...copy.duties[0], name: 'Gate duty' }],
  });
  assert.equal(edited.plans.at(-1).duties[0].name, 'Gate duty');
  assert.deepEqual(edited.plans.at(-1).events, plan.events);
  assert.deepEqual(edited.plans.at(-2).duties, plan.duties);
});

test('appointments allow shared formal names, keep unique short names and copy independently', async () => {
  const { id, appointments: base } = (await api('create', { name: 'Appointments' })).plans.at(-1);
  assert.deepEqual(base, []);
  const rows = ['Counsellor', 'SC'].map((short) => ({
    id: crypto.randomUUID(),
    name: 'School Counsellor',
    short,
  }));
  const save = (base, appointments, status = 200, removals = []) =>
    api('appointments', { id, base, appointments, removals }, status, true);
  const plan = (await save(base, rows)).plans.at(-1);
  assert.deepEqual(plan.appointments, rows);
  await save(rows, [rows[0], { ...rows[1], short: ' counsellor ' }], 400);
  await save(rows, [...rows].reverse(), 400);
  await api('duplicate', { id, revision: plan.revision, name: 'HR copy' });
  const result = await save(rows, [rows[1]], 200, [{ id: rows[0].id, revision: plan.revision }]);
  assert.deepEqual(result.plans.at(-1).appointments, rows);
  assert.deepEqual(result.plans.at(-2).appointments, [rows[1]]);
});

test('HR groups keep boolean tags and notes within the Plan', async () => {
  const { id, groups: base } = (await api('create', { name: 'HR groups' })).plans.at(-1);
  assert.deepEqual(base, []);
  const row = {
    id: crypto.randomUUID(),
    name: 'School Leaders',
    short: 'SL',
    employment: false,
    notes: 'One\nTwo',
  };
  const save = (groups, status = 200) => api('groups', { id, base, groups }, status, true);
  await save([{ ...row, employment: 'No' }], 400);
  await save([row, { ...row, id: crypto.randomUUID(), name: 'Other', short: 'sl' }], 400);
  const plan = (await save([row])).plans.at(-1);
  assert.deepEqual(plan.groups, [row]);
  await api('duplicate', { id, revision: plan.revision, name: 'Groups copy' });
  const result = await api(
    'groups',
    { id, base: [row], groups: [], removals: [{ id: row.id, revision: plan.revision }] },
    200,
    true,
  );
  assert.deepEqual(result.plans.at(-1).groups, [row]);
  assert.deepEqual(result.plans.at(-2).groups, []);
});

test('membership saves merge by IDs, isolate copies and remove stale links', async () => {
  const { id } = (await api('create', { name: 'Memberships' })).plans.at(-1);
  const a = { id: crypto.randomUUID(), name: 'Role', short: 'R' };
  const groups = ['One', 'Two'].map((short) => ({
    id: crypto.randomUUID(),
    name: short,
    short,
    employment: false,
    notes: '',
  }));
  const [one, two] = groups.map((g) => g.id);
  await api('appointments', { id, base: [], appointments: [a] });
  await api('groups', { id, base: [], groups });
  const save = (values, status = 200) =>
    api('memberships', { id, edits: [{ id: a.id, values }] }, status, true);
  await save({ [one]: true });
  await save({ [two]: true });
  await save({ [one]: false, [two]: 'Yes' }, 400);
  const plan = (
    await api('appointments', { id, base: [a], appointments: [{ ...a, short: 'Updated' }] })
  ).plans.at(-1);
  assert.deepEqual(plan.memberships[a.id], [one, two]);
  await api('duplicate', { id, revision: plan.revision, name: 'Memberships copy' });
  const result = await api('groups', {
    id,
    base: groups,
    groups: groups.slice(1),
    removals: [{ id: one, revision: plan.revision }],
  });
  assert.deepEqual(result.plans.at(-1).memberships[a.id], [one, two]);
  assert.deepEqual(result.plans.at(-2).memberships[a.id], [two]);
  await save({ [one]: true }, 400);
  assert.deepEqual((await save({ [two]: false })).plans.at(-2).memberships, {});
});

test('HR offload rules stack once per group, support caps and allow custom values', async () => {
  const { teacherOffload } = await import('../public/offloads.js');
  const { id } = (await api('create', { name: 'Offload rules' })).plans.at(-1);
  const a = { id: crypto.randomUUID(), name: 'Role', short: 'SC' };
  const groups = ['SC', 'BT'].map((short) => ({
    id: crypto.randomUUID(),
    name: short,
    short,
    employment: short === 'BT',
    notes: '',
  }));
  const [one, two] = groups.map((g) => g.id);
  await api('appointments', { id, base: [], appointments: [a] });
  await api('groups', { id, base: [], groups });
  await api('memberships', { id, edits: [{ id: a.id, values: { [one]: true } }] });
  const rules = ['a:' + a.id, 'g:' + one, 'g:' + two].map((targets, i) => ({
    id: crypto.randomUUID(),
    targets,
    rate: '10',
    acting: '0',
    cap: ['', '18', '15.5'][i],
    notes: '',
  }));
  const save = (offloads, status = 200) => api('offloads', { id, base: [], offloads }, status, true);
  for (const patch of [{ rate: '101' }, { acting: '-1' }, { cap: '1.25' }, { targets: 'g:' + a.id }])
    await save([{ ...rules[0], ...patch }], 400);
  await save([...rules, { ...rules[0], id: crypto.randomUUID() }], 400);
  const plan = (await save(rules)).plans.at(-1);
  const teacher = { appointments: [a.id], groups: [one, two] };
  assert.deepEqual(teacherOffload(plan, teacher), { percent: 27.1, cap: 15.5, custom: false });
  assert.equal(teacherOffload(plan, { acting: [a.id] }).percent, 0);
  assert.equal(teacherOffload(plan, { acting: [a.id], groups: [one] }).percent, 10);
  const actingPlan = structuredClone(plan);
  actingPlan.offloads[1].acting = '5';
  assert.equal(teacherOffload(actingPlan, { acting: [a.id] }).percent, 5);
  actingPlan.offloads[1].acting = '';
  assert.equal(teacherOffload(actingPlan, { acting: [a.id] }).percent, 10);
  assert.deepEqual(teacherOffload(plan, { ...teacher, custom: { percent: 0, cap: null } }), {
    percent: 0,
    cap: null,
    custom: true,
  });
  await api(
    'groups',
    { id, base: groups, groups: groups.slice(1), removals: [{ id: one, revision: plan.revision }] },
    409,
  );
  const copy = (await api('duplicate', { id, revision: plan.revision, name: 'Offload copy' })).plans.at(-1);
  assert.deepEqual(copy.offloads, rules);
});

test('Teachers generate unique names on the server, retain identity and restrict deletion', async () => {
  const { id, subjects } = (await api('create', { name: 'Teachers register' })).plans.at(-1);
  const role = { id: crypto.randomUUID(), name: 'Teacher', short: 'T' };
  const groups = ['BT', 'FAJT', 'MK'].map((short) => ({
    id: crypto.randomUUID(),
    name: short,
    short,
    employment: short !== 'MK',
    notes: '',
  }));
  await api('appointments', { id, base: [], appointments: [role] });
  await api('groups', { id, base: [], groups });
  await api('memberships', { id, edits: [{ id: role.id, values: { [groups[2].id]: true } }] });
  await api('specifics', {
    id,
    edits: subjects
      .slice(0, 2)
      .map((s, i) => ({ id: s.id, values: { specialist: true, suffix: i ? 'Music' : 'PE' } })),
  });
  const add = (values) => ({ id: crypto.randomUUID(), added: true, values });
  const save = (edits, status = 200) => api('teachers', { id, edits }, status, true);
  const one = add({
    basicName: 'Alex',
    notes: 'First\nSecond',
    appointmentId: role.id,
    acting: true,
    employmentIds: groups
      .slice(0, 2)
      .map((g) => g.id)
      .join(','),
    subjectIds: subjects
      .slice(0, 2)
      .map((s) => s.id)
      .join(','),
    custom: 'PE, Mentor',
  });
  const two = add({ basicName: 'Alex' });
  await save([two, add({ basicName: ' alex ', status: 'Inactive' })], 400);
  await save([add({ basicName: 'Alex', ttbName: 'Forged' })], 400);
  await save([add({ basicName: 'Alex', employmentIds: groups[2].id })], 400);
  await save([add({ basicName: 'Alex', subjectIds: subjects[2].id })], 400);
  const saved = (await save([one, two])).plans.at(-1);
  const [a, b] = saved.teachers;
  assert.equal(a.staffId, undefined);
  const staffId = (await api('state')).plans.at(-1).teachers[0].staffId;
  assert.match(staffId, /^[a-f0-9-]{36}$/);
  assert.notEqual(a.id, one.id);
  assert.notEqual(a.id, b.id);
  assert.equal(a.ttbName, 'Alex (BT) (FAJT) (PE) (Music) (MK) (Mentor)');
  assert.equal(b.ttbName, 'Alex');
  assert.equal(b.status, 'Deploy');
  assert.equal(a.notes, 'First\nSecond');
  const del = { id, edits: [], removals: [{ id: b.id, revision: saved.revision }] };
  await api('teachers', del, 403, true);
  await api('duplicate', { id, revision: saved.revision, name: 'Teachers copy' });
  const { emptyExclusion } = await import('../public/exclusions.js');
  await api('exclusions', {
    id,
    base: [],
    exclusions: [{ ...emptyExclusion, id: crypto.randomUUID(), teacherId: a.id, P1: true }],
  });
  await api('teachers', {id, edits:[{ id:a.id, values:{ basicName:'No review' } }]},409,true);
  const result = await save([{ id: a.id, original:{ basicName:a.basicName }, values: { basicName: 'Robin' } }]);
  const original = result.plans.at(-2);
  assert.equal((await api('state')).plans.at(-2).teachers[0].staffId, staffId);
  assert.ok(!JSON.stringify(result).includes(staffId));
  assert.ok(!original.audit.find((e) => e.action === 'exclusions').detail.includes(a.id));
  assert.equal(original.teachers[0].id, a.id);
  assert.equal(original.exclusions[0].teacherId, a.id);
  assert.equal(result.plans.at(-1).teachers[0].basicName, 'Alex');
  await api('teachers', { id, edits: [], removals: [{ id: a.id, revision: original.revision }] }, 409);
  const deleted = await api('teachers', {
    id,
    edits: [],
    removals: [{ id: b.id, revision: original.revision }],
  });
  assert.deepEqual(
    deleted.plans.at(-2).teachers.map((t) => t.id),
    [a.id],
  );
});
test('Teacher ordering uses form levels, Plan class order, active group priority and inactive names', async () => {
  const { teacherOrder, canDeploy, isActive } = await import('../public/teacher-policy.js');
  const plan = {
    classes: [{ id: 'z' }, { id: 'a' }],
    groups: [{ id: '2' }, { id: '1' }],
    memberships: { x: ['1'], y: ['2', '1'] },
    ip: {
      assignments: [
        ['B', 'P1', 'a'],
        ['Z', 'P1', 'z'],
        ['C', 'P2', 'z'],
      ].map(([teacherId, level, classId]) => ({ teacherId, level, classId, formTeacher: true })),
    },
  };
  const rows = ['A', 'C', 'B', 'Z', 'E', 'D', 'G', 'F'].map((id, i) => ({
    id,
    ttbName: id,
    status: i < 4 ? 'Deploy' : i < 6 ? 'Active' : 'Inactive',
    appointmentId: id === 'D' ? 'x' : 'y',
  }));
  assert.deepEqual(
    rows.sort(teacherOrder(plan)).map((r) => r.id),
    ['Z', 'B', 'C', 'A', 'E', 'D', 'F', 'G'],
  );
  assert.equal(rows.filter(isActive).length, 6);
  assert.equal(rows.filter(canDeploy).length, 4);
});

test('Span validates active links, revisions, team moves and Plan independence', async () => {
  const { id } = (await api('create', { name: 'Reporting lines' })).plans.at(-1);
  const group = {
    id: crypto.randomUUID(),
    name: 'School Leaders',
    short: 'SL',
    employment: false,
    notes: '',
  };
  const role = { id: crypto.randomUUID(), name: 'Principal', short: 'P' };
  await api('appointments', { id, base: [], appointments: [role] });
  await api('groups', { id, base: [], groups: [group] });
  await api('memberships', { id, edits: [{ id: role.id, values: { [group.id]: true } }] });
  const plan = (
    await api('teachers', {
      id,
      edits: ['A', 'B', 'C', 'D', 'E', 'F'].map((basicName, i) => ({
        id: crypto.randomUUID(),
        added: true,
        values: {
          basicName,
          status: i === 5 ? 'Inactive' : i < 2 ? 'Active' : 'Deploy',
          appointmentId: i < 2 ? role.id : '',
        },
      })),
    })
  ).plans.at(-1);
  const [a, b, c, d, e, f] = plan.teachers.map((t) => t.id);
  const save = (span, status = 200, revision = plan.revision) =>
    api('span', { id, revision, span }, status, true);
  for (const links of [
    [],
    null,
    { [a]: b },
    { [c]: c },
    { [c]: d, [d]: e, [e]: c },
    { [c]: f },
    { [f]: a },
    { [c]: crypto.randomUUID() },
  ])
    await save(links, 400);
  const team = { [c]: a, [d]: c, [e]: d };
  const saved = (await save(team)).plans.at(-1);
  await save({}, 409);
  const moved = (await save({ ...team, [c]: b }, 200, saved.revision)).plans.at(-1);
  assert.deepEqual(moved.span, { ...team, [c]: b });
  assert.equal(moved.audit[0].actor, kp);
  const copy = (await api('duplicate', { id, revision: moved.revision, name: 'Reporting copy' })).plans.at(
    -1,
  );
  assert.deepEqual(copy.span, moved.span);
  const state = await api('teachers', { id: copy.id, revision:copy.revision, edits: [{ id: c, values: { status: 'Inactive' } }] });
  assert.deepEqual(state.plans.at(-1).span, { [e]: d });
  assert.deepEqual(state.plans.at(-2).span, moved.span);
});

test('deployment grids validate Plan links and replace only the selected saved grid', async (t) => {
  const { listKeys } = await import('../public/program-lists.js');
  const { id } = (await api('create', { name: 'Deployment' })).plans.at(-1);
  for (const kind of listKeys) {
    const rows = ['Red', 'Blue'].map((name) => ({ id: crypto.randomUUID(), name }));
    await api(kind, { id, base: [], [kind]: rows });
  }
  let plan = (
    await api('teachers', {
      id,
      edits: ['Deploy', 'Deploy', 'Active', 'Inactive'].map((status, i) => ({
        id: crypto.randomUUID(),
        added: true,
        values: { basicName: 'Officer ' + i, status },
      })),
    })
  ).plans.at(-1);
  const [a, b, active, inactive] = plan.teachers.map((row) => row.id);
  const [red, blue] = plan.departments.map((row) => row.id);
  const save = async (kind, placements, status = 200, revision = plan.revision) => {
    const result = await api('placements', { id, revision, kind, placements }, status, true);
    if (status === 200) plan = result.plans.find((p) => p.id === id);
  };
  await save('span', {}, 400);
  for (const invalid of [
    [],
    null,
    { [red]: null },
    { [red]: { typo: [] } },
    { [red]: { members: a } },
    { [red]: { members: [a, a] } },
    { [plan.committees[0].id]: { members: [a] } },
    { [red]: { hod: [a] }, [blue]: { members: [a] } },
    ...[active, inactive, crypto.randomUUID()].map((teacher) => ({ [red]: { members: [teacher] } })),
  ])
    await save('departments', invalid, 400);
  const initial = plan.revision;
  const dept = { [red]: { hod: [a], sh: [b], members: [a] } };
  await save('departments', dept);
  await api(
    'departments',
    { id, base: plan.departments, departments: [{ id: red, name: '' }, plan.departments[1]] },
    409,
  );
  assert.equal(plan.revision, initial + 1);
  assert.equal(plan.audit[0].actor, kp);
  assert.match(plan.audit[0].detail, /Officer 0/);
  await save('departments', {}, 409, initial);
  const { socket, receive } = await liveClient(t);
  const cell = { planId: id, rowId: red, field: 'hod' };
  socket.send(JSON.stringify({ ...cell, type: 'lock' }));
  await receive((message) => message.locks?.some((lock) => lock.rowId === red && lock.field === 'hod'));
  await save('departments', {}, 409);
  await save('departments', { [red]: { ...dept[red], sh: [] } });
  socket.send(JSON.stringify({ ...cell, type: 'unlock' }));
  await receive((message) => message.locks?.length === 0);
  await save('departments', dept);
  for (const kind of listKeys.filter((key) => key !== 'departments')) {
    const grid = { [plan[kind][0].id]: { oic: [a], second: [b] }, [plan[kind][1].id]: { members: [a] } };
    const extra = { boysOic: [a], girlsOic: [b], enrichment: [a, b] };
    if (kind === 'ccas') Object.assign(grid[plan[kind][0].id], extra);
    else await save(kind, { [plan[kind][0].id]: extra }, 400);
    await save(kind, grid);
    assert.deepEqual(plan.placements[kind], grid);
  }
  const changeTeams = (plts, status) => api('plts', { id, base: plan.plts, plts }, status);
  const [lead, member] = plan.plts;
  await changeTeams([{ ...lead, imp: true }, member], 409);
  await changeTeams([lead, { ...member, name: ' ', imp: true }], 400);
  await changeTeams([lead, { ...member, name: lead.name, imp: true }], 400);
  plan = (await changeTeams([lead, { ...member, imp: true }], 200)).plans.at(-1);
  await save('plts', { [member.id]: { hod: [a] } }, 400);
  assert.deepEqual(plan.placements.departments, dept);
  const revision = plan.revision;
  await api(
    'departments',
    { id, base: plan.departments, departments: [plan.departments[1]], removals: [{ id: red, revision }] },
    409,
  );
  await api('teachers', { id, edits: [], removals: [{ id: a, revision }] }, 409);
  for (const status of ['Active', 'Inactive'])
    await api('teachers', { id, revision, edits: [{ id: a, values: { status } }] }, 409);
  const copy = (await api('duplicate', { id, revision, name: 'Deployment copy' })).plans.at(-1);
  assert.deepEqual(copy.plts, plan.plts);
  assert.equal(copy.plts[1].imp, true);
  assert.deepEqual(copy.placements, plan.placements);
  plan = (await api('publish', await reviewDraft(api,{ id, revision }))).plans.at(-2);
  assert.deepEqual(plan.placements, copy.placements);
  await save('departments', { [blue]: { members: [a] } });
  assert.deepEqual(plan.placements.departments, { [blue]: { members: [a] } });
  for (const kind of listKeys) await save(kind, {});
  const result = await api('teachers', { id, revision:plan.revision, edits: [{ id: a, values: { status: 'Inactive' } }] });
  assert.equal(result.plans.at(-2).teachers[0].status, 'Inactive');
  assert.deepEqual(result.plans.at(-1).placements, copy.placements);
  assert.deepEqual(result.published.placements, copy.placements);
});

test('IP rejects class renames and WebSocket locks protect class venue and subject', async (t) => {
  const { classRows } = await import('../public/ip-policy.js');
  const { id } = (await api('create', { name: 'IP locks' })).plans.at(-1);
  const entry = { ...blank(), name: 'Ruby', short: 'R' };
  entry.levels[0] = '';
  await api('classes', { id, base: [], classes: [entry] });
  let plan = (
    await api('teachers', {
      id,
      edits: [{ id: crypto.randomUUID(), added: true, values: { basicName: 'Kim' } }],
    })
  ).plans.at(-1);
  const { socket, receive } = await liveClient(t);
  const rows = classRows(plan),
    first = rows[0],
    el = plan.subjects[1].id;
  await api('ip', {id, revision: plan.revision, rows:[{...first, name:'1 Ruby'}]}, 400, true);
  for (const field of ['venueId', el]) {
    const target = { rowId: first.id, planId: id, field };
    socket.send(JSON.stringify({ ...target, type: 'lock' }));
    await receive((m) => m.locks?.some((l) => l.rowId === first.id && l.field === field));
    if (field === el) first.teachers[el] = [plan.teachers[0].id];
    else first[field] = plan.venues[0].id;
    const body = { id, revision: plan.revision, rows };
    await api('ip', body, 409, true);
    socket.send(JSON.stringify({ ...target, type: 'unlock' }));
    await receive((m) => m.locks?.length === 0);
    plan = (await api('ip', body, 200, true)).plans.at(-1);
    assert.deepEqual(plan.ip.rows, rows);
  }
});

test('PD periods default to two and copy independently', async () => {
  const p = (await api('create', { name: 'PD settings' })).plans.at(-1);
  assert.equal(p.pdPeriods, 2);
  const save = (periods, revision, status = 200) =>
    api('pdperiods', { id: p.id, revision, periods }, status, true);
  for (const bad of [-1, 1.25, null, '2']) await save(bad, p.revision, 400);
  const updated = (await save(3, p.revision)).plans.at(-1);
  await api('duplicate', { id: p.id, revision: updated.revision, name: 'PD copy' });
  const result = await save(0, updated.revision);
  assert.equal(result.plans.at(-1).pdPeriods, 3);
  assert.equal(result.plans.at(-2).pdPeriods, 0);
});

test('Safety duties count each occurrence, prevent publishing overlaps and duplicate independently', async () => {
  const { id } = (await api('create', { name: 'Safety' })).plans.at(-1);
  const p = (
    await api('teachers', {
      id,
      edits: [{ id: crypto.randomUUID(), added: true, values: { basicName: 'Lee', status: 'Deploy' } }],
    })
  ).plans.at(-1);
  const teacher = p.teachers[0].id;
  const list = p.safety;
  assert.equal(list.flatMap((d) => d.days).length, 66);
  const save = (status = 200) => api('safety', { id, revision: p.revision, safety: list }, status, true);
  list[0].teachers[0] = teacher;
  list[1].teachers[0] = teacher;
  const conflicted=(await save()).plans.at(-1);
  p.revision=conflicted.revision;
  await api('publish',{id,revision:p.revision},409);
  list[1].teachers = {};
  list[2].teachers[0] = teacher;
  const saved = (await save()).plans.at(-1);
  await api('teachers', { id, edits: [{ id: teacher, values: { status: 'Inactive' } }] }, 409);
  await api('duplicate', { id, revision: saved.revision, name: 'Safety copy' });
  list[0].teachers = {};
  const result = await api('safety', { id, revision: saved.revision, safety: list });
  assert.equal(result.plans.at(-1).safety[0].teachers[0], teacher);
  assert.equal(result.plans.at(-2).safety[0].teachers[0], undefined);
});
test('Deploy retries return one receipt and never reinstate an edition after another planner published', async () => {
  const draft = (await api('create', { name: 'Publication receipts' })).plans.at(-1);
  const publish = { id: draft.id, revision: draft.revision, operationId: crypto.randomUUID() };
  await api('publish', { ...publish, venueReview: { token: { unexpected: 'object' } } }, 409);
  await api('publish', { ...publish, contactsReview: { token: 'not a receipt' } }, 409);
  await api('republish', { edition: '1', operationId: crypto.randomUUID() }, 400);
  await api('publish', publish,409);
  Object.assign(publish, await api('publication-review',publish));
  const first = await api('publish', publish);
  const receipt = first.publicationReceipt;
  assert.equal(receipt.revision, draft.revision + 1);
  assert.equal(receipt.planId, draft.id);
  assert.equal(receipt.operationId, publish.operationId);
  const retry = await api('publish', { ...publish, clientId: crypto.randomUUID() });
  assert.equal(retry.publicationCurrent, true);
  assert.deepEqual(retry.publicationReceipt, receipt);
  assert.deepEqual(retry.plans, first.plans);
  await api('publish', publish, 409, true);
  await api('publish', { ...publish, expectedActor: kp }, 403);
  await api('publish', { ...publish, revision: receipt.revision }, 409);
  await api('republish', { edition: receipt.edition }, 409);
  await api('republish', { edition: receipt.edition, operationId: publish.operationId }, 409);

  const republish = { edition: receipt.edition, operationId: crypto.randomUUID() };
  Object.assign(republish, await api('publication-review',republish,200,true));
  const back = await api('republish', republish, 200, true);
  const again = await api('republish', republish, 200, true);
  assert.deepEqual(again.publicationReceipt, back.publicationReceipt);
  assert.deepEqual(again.plans, back.plans);
  assert.equal(again.publicationReplay, true);
  assert.equal(again.publicationCurrent, true);
  await api('republish', { ...republish, edition: back.publicationReceipt.edition }, 409, true);
  const late = await api('publish', publish);
  assert.equal(late.publicationCurrent, false);
  assert.deepEqual(late.publicationReceipt, receipt);
  assert.equal(late.published.publishedBy, kp);
  const editions = (await api('editions', {})).editions.filter(e => e.name === draft.name);
  assert.deepEqual(editions.map(e => e.id), [back.publicationReceipt.edition, receipt.edition]);
});
test('The local Worker saves one Contacts pull and commits a private preference through Publish', async () => {
  const draft = (await api('create', {name:'Pull review'})).plans.at(-1);
  const target = ({id,revision}) => ({id,revision});
  const added = (await api('teachers',{...target(draft),edits:[{
    id:crypto.randomUUID(),added:true,values:{basicName:'Test planner',status:'Active'}
  }]})).plans.at(-1);
  const plan=(await api('publish',await reviewDraft(api,added))).plans.at(-1);
  const body=target(plan);
  await api('contact-pull-review',body,403,true);
  const review=await api('contact-pull-review',body);
  assert.equal(review.rows.length,1);
  const request={...body,source:review.source,operationId:crypto.randomUUID(),
    decisions:[{id:review.rows[0].id,fields:{},preferred:'Private choice'}]};
  const saved=await api('pull-contacts',request);
  assert.equal(saved.pullReceipt.matched,1);
  assert.ok(!JSON.stringify(saved).includes('Private choice'));
  assert.equal((await api('pull-contacts',request)).pullReplay,true);
  const publish=await reviewDraft(api,saved.plans.at(-1));
  assert.equal(publish.contacts.proposals,1);
  const after=await api('publish',publish);
  const pull=await api('contact-pull-review',target(after.plans.at(-1)));
  assert.equal(pull.rows[0].incoming,'Private choice');
  assert.equal(pull.rows[0].conflict,false);
  assert.equal(pull.last.source,review.source.revision);
});
