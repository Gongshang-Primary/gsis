import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Store } from './store.mjs';
import { prepareWorkspace, saveEarlierPlans } from './uat.mjs';
import { unstable_dev } from 'wrangler';

test('earlier plans stay out of new workspace until explicit recovery, idempotent across reopens', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(query, ...args) {
      const result = db.prepare(query).all(...args);
      result.toArray = () => result.slice();
      return result;
    },
  };
  const store = new Store(sql);
  const user = { email: 'admin@gsps.edu.sg', role: 'admin' };
  prepareWorkspace(store);
  const [blank] = store.read(user).plans;
  assert.equal(blank.name, 'UAT');
  assert.equal(blank.teachers.length, 0);
  const existing = { ...blank, name: 'Old plan', id: crypto.randomUUID(), note: 'Previous' };
  for (let i = 0; i < 2; i++) {
    prepareWorkspace(store);
    saveEarlierPlans(sql, [existing]);
  }
  assert.equal(store.read(user).plans.length, 1);
  const points = sql.exec('SELECT id FROM recovery');
  assert.equal(points.length, 1);
  const state = store.apply(user, 'recover', {
    point: points[0].id,
    name: 'Separate',
    expectedActor: user.email,
  });
  assert.equal(state.plans[1].note, 'Previous');
  assert.equal(state.published, null);
});
test('separate school objects can initialise and retrieve prior V2 plans by internal RPC', async (t) => {
  const worker = await unstable_dev('server/index.mjs', {
    local: true,
    ip: '127.0.0.1',
    port: 0,
    persist: false,
    vars: {
      UAT_TEST: 'true',
      LOCAL_EMAIL: 'admin@gsps.edu.sg',
      ADMIN_EMAILS: 'admin@gsps.edu.sg,second@gsps.edu.sg',
    },
    config: 'wrangler.jsonc',
    experimental: { watch: false, disableExperimentalWarning: true, disableDevRegistry: true },
  });
  t.after(() => worker.stop());
  const r = await fetch('http://127.0.0.1:' + worker.port + '/deploy/api/state');
  assert.equal(r.status, 200);
  const data = await r.json();
  assert.equal(data.plans[0].name, 'UAT');
  assert.equal(data.published, null);
});
