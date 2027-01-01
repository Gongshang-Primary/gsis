import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './lord-fixture.mjs';
import { declaration } from '../server/lord-declaration.mjs';
import { applyBooking } from '../server/lord-booking.mjs';

test('Only an editing admin receives the isolated loan flag and no notification settings', async t => {
  const f = await fixture({ live: 1 });
  t.after(() => f.db.close());
  const booking = f.existing[0];
  const marker = 'LORD-UAT-FIXTURE';
  f.put({ ...booking, notifyV2: { uat: marker } });
  for (const app of ['lord', 'overlord']) {
    const admin = await f.state(f.admin, app);
    assert.equal(admin.data.bookings[0].isolatedTest, true);
    assert.equal(admin.data.bookings[0].notifyV2, undefined);
    assert.doesNotMatch(JSON.stringify(admin.data.bookings), /LORD-UAT-FIXTURE/);
    const command = { ...f.command(0), action: 'editBooking', id: booking.id, isolatedTest: false };
    await assert.rejects(f.save(admin.revision, command, f.admin, app), /Isolated test bookings/);
  }
  for (const [who, app] of [[f.email, 'lord'], [booking.owner, 'lord'], ['fixture-power@gsps.edu.sg', 'overlord']]) {
    const { data } = await f.state(who, app);
    assert.equal(data.bookings[0].isolatedTest, undefined);
    assert.equal(data.bookings[0].notifyV2, undefined);
  }
  const saved = JSON.parse(f.sql.exec('SELECT record FROM equipment_bookings')[0].record);
  assert.equal(saved.notifyV2.uat, marker);
  assert.equal(saved.isolatedTest, undefined);
});

test('A later collection declaration locks the borrower without preventing other admin amendments', async t => {
  const f = await fixture({ live: 1 });
  t.after(() => f.db.close());
  const b = f.existing[0];
  const data = { bookings: [b], items: f.carts, events: [] };
  const admin = { role: 'admin', email: f.admin };
  declaration({ action: 'declare', id: b.id, outcome: 'later', reason: 'Collect after recess', confirmed: true },
    data, { role: 'user', email: b.owner }, 'lord', Date.parse(b.date + 'T08:40:00+08:00'));
  assert.equal(b.status, 'Booked');
  assert.ok(!b.issue);
  const edit = { ...f.command(0), id: b.id, action: 'editBooking', subject: 'Revised' };
  assert.throws(() => applyBooking({ ...edit, owner: f.admin }, data, admin, 'overlord'), /cancel.*new booking/i);
  applyBooking(edit, data, admin, 'overlord');
  assert.equal(data.bookings[0].subject, 'Revised');
  assert.equal(data.bookings[0].owner, b.owner);
  assert.deepEqual(data.bookings[0].declarations, b.declarations);
});
