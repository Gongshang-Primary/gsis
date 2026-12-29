import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboard } from '../server/suite-roster.mjs';

test('Home shows duty names only within the viewer’s existing permissions', () => {
  const date = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const data = {
    onDuty: { [date]: ['one@gsps.edu.sg', 'two@gsps.edu.sg'] },
    published: { [date]: [{ private: true }] },
  };
  const row = (role, name) => dashboard(data, { role, email: name + '@gsps.edu.sg' })[date];
  assert.deepEqual(row('user', 'other'), { published: false, officers: null });
  assert.deepEqual(row('user', 'one').officers, ['One']);
  assert.deepEqual(row('power', 'other').officers, ['One', 'Two']);
  data.visibility = { [date]: true };
  assert.deepEqual(row('user', 'other'), { published: true, officers: null });
});
