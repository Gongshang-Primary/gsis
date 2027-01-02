import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, date, tomorrow, uuid } from './adhoc-contact-fixture.mjs';
import { withReliefExclusions } from '../public/suite-roster-policy.js';
import { providerAvailability } from '../server/roster-availability.mjs';

for (const status of ['Deploy', 'Active', 'Inactive'])
  test('Published ' + status + ' teacher with unique mobile and no row on this date', (t) => {
    const f = setup(t),
      p = f.add('Linden (SRE)', 'SRE', '89111221', { directoryStatus: 'Active' });
    const person = { staffId: p.id, id: uuid(), ttbName: p.name, basicName: 'Linden', status };
    f.sql.exec(
      'INSERT INTO publications VALUES(?)',
      JSON.stringify({ teachers: [person], appointments: [], groups: [] }),
    );
    const ctx = f.state(),
      before = ctx.adHocContacts.some((c) => c.id === p.id);
    const view = f.choices();
    const fresh = view.people.some((c) => c.id === p.id);
    let accepted = false;
    try {
      f.insert(p);
      accepted = true;
    } catch (e) {
      assert.match(e.message, /contact|refresh|eligib/i);
    }
    assert.deepEqual(
      { before, fresh, accepted },
      { before: status !== 'Inactive', fresh: true, accepted: true },
    );
  });
for (const directoryStatus of ['Active', 'Inactive'])
  test(
    'Only a mismatched date is held in the browser if ' +
      directoryStatus +
      ' person was correctly reengaged under their current label on another date',
    (t) => {
      const f = setup(t),
        p = f.add('Linden (SRE)', 'SRE', '89111221', { directoryStatus });
      f.insert(p);
      f.change(p.id, { directoryName: 'Quince (SRE)' });
      const newLabel = { ...p, name: 'Quince (SRE)' };
      const other = f.state('admin');
      other.data.days[tomorrow].staff.push(f.row(newLabel));
      f.save(other, 'admin', f.review(newLabel, f.choices('admin', tomorrow), tomorrow));
      const ctx = f.state('admin');
      for (const day of [date, tomorrow]) {
        const editor = withReliefExclusions(ctx.data.days[day], {
          blocked: new Set(ctx.reliefExclusions),
          datedOnly: new Set(ctx.datedReliefOnly),
          identityHolds: ctx.reliefIdentityHolds,
        });
        const server = providerAvailability(f.sql)(f.read().days[day]);
        assert.equal(!!server.reliefExclusions?.includes(p.id), day === date);
        assert.equal(!!editor.reliefExclusions?.includes(p.id), day === date, 'Editor diverged ' + day);
      }
    },
  );

import { staplerSnapshot } from '../public/suite-stapler.js';
test('Offline snapshot preserves the identity hold under its anonymous date alias and omits Contact identifiers', (t) => {
  const f = setup(t),
    p = f.add('Linden (SRE)', 'SRE', '89111221', { directoryStatus: 'Active' });
  f.insert(p);
  f.change(p.id, { directoryName: 'Quince (SRE)' });
  const ctx = f.state(),
    snapshot = staplerSnapshot(ctx.data.days[date], ctx);
  const day = snapshot.data.days[date],
    offered = day.staff.find((r) => r.name === p.name);
  assert.ok(offered);
  assert.ok(day.reliefExclusions?.includes(offered.id));
  assert.ok(!JSON.stringify(snapshot).includes(p.id));
  assert.doesNotMatch(JSON.stringify(snapshot), /89111221|Quince|@gsps/i);
});
