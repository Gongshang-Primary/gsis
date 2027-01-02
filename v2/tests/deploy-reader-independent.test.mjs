import { reviewDraft } from '../tests/fixtures/deploy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { unstable_dev } from 'wrangler';
import { operations } from '../server/store.mjs';
import { readerState } from '../server/deploy-reader.mjs';

test('Deploy User sees all plans, history and the current publication, cannot edit or lock, and loses access on removal', async t => {
  const admin = 'admin@gsps.edu.sg';
  const viewer = 'reader@gsps.edu.sg';
  const worker = await unstable_dev('server/index.mjs', {
    local: true, ip: '127.0.0.1', port: 0, persist: false, config: 'wrangler.jsonc',
    vars: { ADMIN_EMAILS: admin + ',second@gsps.edu.sg', LOCAL_EMAIL: admin, KP_EMAILS: viewer },
    experimental: { watch: false, disableExperimentalWarning: true, disableDevRegistry: true },
  });
  t.after(() => worker.stop());
  const url = 'http://127.0.0.1:' + worker.port + '/deploy/api/';
  async function api(action, body, reader = false, expected = 200) {
    const response = await fetch(url + action, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Cookie: reader ? 'gsis_local_role=kp' : '' },
      body: body && JSON.stringify({ ...body, expectedActor: reader ? viewer : admin }),
    });
    const data = await response.json();
    assert.equal(response.status, expected, action + ': ' + (data.error || response.status));
    return data;
  }
  const read = () => api('state', null, true);
  const member = async (operation) => api('users', {
    operation, emails: viewer, role: 'user', revision: (await api('state')).access.revision,
  });
  assert.equal((await read()).user.role, 'power');
  await member('change');
  const { id } = (await api('create', { name: 'First', note: 'Private plan note' })).plans[0];
  const empty = await read();
  assert.equal(empty.user.role, 'user');
  assert.equal(empty.plans[0].note, 'Private plan note');
  assert.deepEqual(empty.publishedReports, []);
  assert.equal(empty.published, null);

  const [plan] = (await api('teachers', {
    id, edits: [{ id: crypto.randomUUID(), added: true, values: { basicName: 'Alex', notes: 'Private profile note' } }],
  })).plans;
  const staffId = plan.teachers[0].staffId;
  assert.ok(staffId);
  const result = await api('publish', await reviewDraft(api,plan));
  await api('rename', { id, revision: result.plans[0].revision, name: 'Draft renamed' });
  const second = (await api('create', { name: 'Future' })).plans[1];
  const initial = await read();
  assert.deepEqual(initial.plans.map(p => p.name), ['Draft renamed', 'Future']);
  assert.equal(initial.plans[0].teachers[0].notes, 'Private profile note');
  assert.equal(initial.plans[0].note, 'Private plan note');
  assert.ok(initial.plans[0].audit.length);
  assert.equal(initial.published.id, id);
  assert.equal(initial.published.name, 'First');
  assert.equal(initial.published.revision, result.published.revision);
  assert.ok(initial.publishedReports.some(report => report.rows.some(row => row.includes('Alex'))));
  assert.deepEqual(initial.access, (await api('state')).access);
  assert.equal(initial.palAccess[id].canEdit,false);
  assert.equal(initial.palPlans,undefined);
  const {events} = await api('older',{id},true);
  assert.deepEqual(events, initial.plans[0].audit);
  const {fields} = await api('details',{id,revision:plan.revision},true);
  assert.ok(fields.length);
  assert.equal((await api('editions',{},true)).editions[0].name,'First');
  const {points} = await api('points',{},true);
  assert.ok(points.length);
  for (const point of points) assert.equal(point.data,undefined);
  const text = JSON.stringify({initial, fields, points});
  for (const privateValue of [staffId, '"staffId"', '"googleClientId"', '"sessionId"'])
    assert.equal(text.includes(privateValue), false, 'Unexpected private field or value');

  const before = await api('state');
  for (const action of [
    ...operations, 'users', 'backup', 'refresh-contacts', 'span-contacts',
  ]) await api(action, { id, revision: result.published.revision, name: 'Blocked' }, true, 403);
  await api('live?clientId=' + crypto.randomUUID(), null, true, 403);
  assert.deepEqual(await api('state'), before);

  await api('publish', await reviewDraft(api,second));
  assert.equal((await read()).published.name,'Future');
  assert.deepEqual((await read()).plans.map(p => p.name), ['Draft renamed','Future']);
  await member('remove');
  await api('state', null, true, 401);
  await api('create', {name:'Blocked'}, true, 401);
  await api('older', {id}, true, 401);
  const options = {headers:{Cookie:'gsis_local_role=kp'}};
  assert.equal((await fetch(new URL('/deploy/',url),options)).status,401);
  const session = await fetch(new URL('/v2/api/session?module=deploy',url),options);
  assert.equal((await session.json()).role,'');
});

test('published assignments resolve names in both directions and suppress nondeployed staff', () => {
  const { plans } = readerState({ role: 'user' }, {
    teachers: [
      { id: 'a', status: 'Deploy', ttbName: 'Alex' },
      { id: 'b', status: 'Inactive', ttbName: 'Private' },
    ],
    classes: [{ id: 'alpha', short: 'A', levels: [1, null, null, null, null, null] }],
    subjects: [{ id: 'pal', short: 'PAL' }],
    ip: { assignments: [{ teacherId: 'a', rowId: 'P1:alpha', subjectId: 'pal' }] },
    committees: [{ id: 'team', name: 'Green' }],
    placements: { committees: { team: { members: ['a', 'b'] } } },
    safety: [{ name: 'Gate', start: '07:00', end: '07:30', days: [0, 1], teachers: { 0: 'a' } }],
  });
  const rows = (title) => plans[0].reports.find((r) => r.title === title).rows;
  assert.deepEqual(rows('Teachers'), [['Alex', '1A']]);
  assert.deepEqual(rows('IP'), [['1A', 'Alex']]);
  assert.deepEqual(rows('Committees'), [['Green', '', '', '', '', 'Alex']]);
  assert.deepEqual(rows('Safety Duties')[0].slice(2), ['Alex', '', 'N/A', 'N/A', 'N/A']);
  assert.ok(!JSON.stringify(plans).includes('Private'));
});
