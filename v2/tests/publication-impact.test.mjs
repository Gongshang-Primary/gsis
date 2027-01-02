import assert from 'node:assert/strict';
import test from 'node:test';
import { school, room, booking, id, admin, officer, date } from './fixtures/publication.mjs';
const status = (f, row) => f.current().bookings.find((r) => r.id === row.id)?.status;
const changed = (f, row) => {
  const r = f.current().bookings.find((b) => b.id === row.id);
  assert.equal(r?.id, row.id);
  assert.equal(r?.room, row.room);
  assert.equal(r?.series, row.series);
  assert.equal(r?.owner, row.owner);
  assert.equal(r?.status, 'Cancelled', 'Each invalid future occurrence needs one durable cancellation');
  assert.ok(r.timetableConflict || r.inventoryConflict, 'Snapshot a controlled cancellation cause');
};
const refused = (
  f,
  run,
  pattern = /impact|review|booking|changed|stale|publication|receipt|conflict|room|venue|inventory|already|identity|retir|reuse/i,
) => {
  const before = f.snapshot();
  assert.throws(run, pattern);
  assert.equal(f.snapshot(), before, 'No write on failed review');
};
test('Delete and add in the same mutation may not reuse an existing UUID to transfer IP classes', (t) => {
  const f = school(t);
  f.place();
  refused(f, () => f.venue([f.a], [{ ...room('Z1', 'Rebuilt'), id: f.a.id }]));
});
test('A stale edit from a second planner cannot overwrite the exact same room field', (t) => {
  const f = school(t),
    base = f.target();
  f.rename(f.a, { name: 'Planner 1' });
  refused(f, () =>
    f.deploy('venues', { ...base, edits: [{ id: f.a.id, values: { name: 'Planner 2' } }] }, officer),
  );
});
for (const mode of ['publish', 'republish']) {
  test(mode + ' must require review of affected bookings', (t) => {
    const f = school(t);
    f.book(booking(f.a));
    if (mode === 'publish') f.venue([f.a]);
    refused(f, () =>
      f.deploy(mode, { ...(mode === 'publish' ? f.target() : { edition: f.old }), operationId: id() }),
    );
  });
  test(mode + ' rejects a concurrent booking substitution even when the total is unchanged', (t) => {
    const f = school(t);
    const before = booking(f.a);
    f.book(before);
    if (mode === 'publish') f.venue([f.a]);
    const request = f.request(1, mode === 'republish');
    f.edit((d) => {
      d.bookings[0].status = 'Cancelled';
      d.bookings.push(booking(f.a, { from: '12:00', to: '12:30' }));
    });
    refused(f, () => f.commit(request));
  });
  test(mode + ' cancels only the impacted occurrence and appends a single dated Venues audit', (t) => {
    const f = school(t),
      confirmed = booking(f.a),
      other = booking(f.c);
    f.book(confirmed, other);
    if (mode === 'publish') f.venue([f.a]);
    const request = f.request(1, mode === 'republish'),
      before = f.state().revision,
      audit = f.audit().length;
    const source = f.sql.exec('SELECT data FROM publications WHERE rowid=?', f.live)[0].data;
    f.commit(request);
    changed(f, confirmed);
    assert.equal(status(f, other), 'Confirmed');
    assert.equal(f.latest(), f.live + 1);
    assert.equal(f.state().revision, before + 1);
    assert.equal(f.audit().length, audit + 1);
    assert.equal(f.sql.exec('SELECT data FROM publications WHERE rowid=?', f.live)[0].data, source);
  });
  test(
    mode + ' lost reply returns the first receipt without adding a second edition or changing the plan',
    (t) => {
      const f = school(t);
      f.book(booking(f.a));
      if (mode === 'publish') f.venue([f.a]);
      const request = f.request(1, mode === 'republish');
      const first = f.commit(request),
        after = f.snapshot();
      const retry = f.commit(request);
      assert.equal(f.latest(), f.live + 1, 'Duplicate edition on replay');
      assert.equal(f.snapshot(), after);
      assert.ok(first.publicationReceipt?.operationId === request.operationId);
      assert.deepEqual(retry.publicationReceipt, first.publicationReceipt);
    },
  );
}
test('A reviewed zero cannot become a cancellation after a new booking arrives', (t) => {
  const f = school(t);
  f.venue([f.a]);
  const request = f.request(0);
  f.book(booking(f.a));
  refused(f, () => f.commit(request));
});
test('A different published edition of the same plan invalidates an existing review', (t) => {
  const f = school(t);
  f.book(booking(f.a));
  f.venue([f.a]);
  const request = f.request(1);
  f.edition([f.a, f.b, f.c], f.basePlan);
  refused(f, () => f.commit(request));
});
test('Split into two new IDs, one reusing the old unit, cancels the source occurrence without moving the holder', (t) => {
  const f = school(t);
  const existing = booking(f.a),
    untouched = booking(f.c);
  f.book(existing, untouched);
  const left = room(f.a.unit, 'Left'),
    right = room('X4', 'Right');
  f.venue([f.a], [left, right]);
  f.commit(f.request(1));
  changed(f, existing);
  assert.deepEqual(
    f.current().bookings.find((r) => r.id === untouched.id),
    untouched,
  );
  assert.equal(
    f.current().bookings.some((r) => [left.id, right.id].includes(r.room)),
    false,
  );
});
test('Merge retires both sources, including pending approval, without lending owners to output', (t) => {
  const f = school(t, { pending: true });
  const rows = [booking(f.a), booking(f.b, { status: 'Pending' })];
  f.book(...rows);
  const merged = room(f.b.unit, 'Combined');
  f.venue([f.a, f.b], [merged]);
  f.commit(f.request(2));
  const next = f.state().data.rooms.find((r) => r.id === merged.id);
  assert.deepEqual([next.enabled, next.owners, next.notes], [false, [], '']);
  for (const row of rows) changed(f, row);
});
test('Mixed recurring bookings leave past, underway, unrelated, withdrawn and Closure entries untouched', (t) => {
  const f = school(t),
    series = id();
  const make = (room, d) => booking(room, { date: d, series });
  const rows = [
    make(f.a, '2098-12-28'),
    make(f.a, '2099-01-04'),
    make(f.a, '2099-01-11'),
    make(f.c, '2099-01-18'),
    make(f.a, '2099-01-25'),
    booking(f.a, { kind: 'Closure', from: '15:00', to: '16:00' }),
  ];
  f.book(...rows);
  f.edit((d) => (d.bookings[4].status = 'Cancelled'));
  const prior = f.current();
  f.venue([f.a]);
  f.commit(f.request(1));
  const statuses = f.current().bookings.map((b) => b.status);
  assert.deepEqual(statuses, ['Confirmed', 'Confirmed', 'Cancelled', 'Confirmed', 'Cancelled', 'Confirmed']);
  assert.deepEqual(
    f.current().bookings.map((b) => [b.id, b.series, b.room]),
    prior.bookings.map((b) => [b.id, b.series, b.room]),
  );
});
for (const applied of [false, true])
  test(
    (applied ? 'STAPLER' : 'Baseline') +
      ' newly resolved alias cancels only the occurrence inside the occupied period',
    (t) => {
      const f = school(t),
        series = id();
      const inside = booking(f.a, { series }),
        later = booking(f.a, { series, date: '2099-01-12' });
      f.book(inside, later);
      f.timetable('Previously unknown alias', applied);
      assert.deepEqual(f.occupied(), []);
      f.rename(f.a, { short: 'Previously unknown alias' });
      f.commit(f.request(1));
      assert.deepEqual(f.occupied(), [f.a.id]);
      assert.equal(status(f, later), 'Confirmed');
      changed(f, inside);
    },
  );
test('Stable room ID across a new plan must not lose a previously resolved Roster alias', (t) => {
  const f = school(t);
  f.timetable(f.a.short);
  assert.deepEqual(f.occupied(), [f.a.id]);
  f.rename(f.a, { name: 'New red', unit: 'X4', short: 'RR2' });
  f.commit(f.request());
  assert.deepEqual(f.occupied(), [f.a.id]);
});
test('Reusing an occupied short name on a different ID needs explicit resolution before publication', (t) => {
  const f = school(t);
  f.timetable(f.a.short, true);
  assert.deepEqual(f.occupied(), [f.a.id]);
  f.rename(f.a, { short: 'RR2' });
  f.rename(f.c, { short: f.a.short });
  refused(f, () => f.commit(f.request()));
});
test('Aborting the downstream history insert also rolls back the publication, cancellations and draft revision', (t) => {
  const f = school(t);
  f.book(booking(f.a));
  f.venue([f.a]);
  const prior = f.snapshot(),
    request = f.request(1);
  f.db.exec(
    "CREATE TRIGGER auditfail BEFORE INSERT ON suite_history WHEN NEW.module='venues' BEGIN SELECT RAISE(ABORT,'synthetic venue failure'); END",
  );
  assert.throws(() => f.commit(request), /synthetic venue failure/);
  assert.equal(f.snapshot(), prior);
});
test('Same operation ID cannot be reused for a different target on republish', (t) => {
  const f = school(t);
  const request = f.request(0, true);
  f.commit(request);
  refused(
    f,
    () => f.commit({ ...f.request(0, true), operationId: request.operationId, edition: f.live }),
    /different|operation|request|replay|already|conflict/i,
  );
});
test('Timetable changed after review while Venues revision and source edition stayed the same', (t) => {
  const f = school(t);
  f.book(booking(f.a));
  f.rename(f.a, { short: 'Dawn' });
  const request = f.request();
  f.timetable('Dawn', true);
  assert.equal(f.state().revision, request.venueReview.revision);
  assert.equal(f.latest(), request.venueReview.edition);
  refused(f, () => f.commit(request));
});
for (const prior of ['Pending', 'Confirmed']) {
  test(
    'Publication cancellation alerts only the ' + prior + ' holder, once, under the original room label',
    async (t) => {
      const { venueNotices } = await import('../server/wa-venues.mjs');
      const f = school(t, { pending: true });
      const source = prior === 'Pending' ? f.b : f.a;
      const entry = booking(source, { status: prior });
      f.book(entry);
      f.venue([source], [room(source.unit, 'Replacement')]);
      const messages = [],
        mail = [];
      f.store.notify = (data, previous, actor, revision, now) => {
        messages.push(
          ...venueNotices({
            data,
            previous,
            revision,
            now,
            contacts: [{ id: 'holder', name: 'Holder', email: entry.owner, mobile: '80000001' }],
            members: [officer],
            onCancellation: (_booking, owner) => mail.push(owner),
          }),
        );
      };
      const review = f.request(1);
      const preview = JSON.stringify(review.venueReview);
      assert.doesNotMatch(preview, /PRIVATE|fixtureholder/);
      assert.ok(!preview.includes(entry.id));
      const first = f.commit(review);
      assert.equal(first.publicationReceipt.cancellations, 1);
      f.commit(review);
      assert.deepEqual(mail, [entry.owner]);
      assert.equal(messages.length, 1);
      assert.equal(messages[0].templateKey, 'venue_cancellation');
      assert.equal(messages[0].recipient.id, 'holder');
      assert.equal(messages[0].fields.venue, source.unit + ' · ' + source.name);
      assert.match(messages[0].fields.reason, /book another room/);
      assert.doesNotMatch(JSON.stringify(messages), /PRIVATE|Replacement/);
      const previous = f.current();
      f.edit((d) => {
        d.rooms.find((r) => r.id === f.c.id).notes = 'Updated';
      });
      assert.deepEqual(f.current().bookings, previous.bookings);
      assert.throws(() =>
        f.edit((d) => {
          d.bookings[0].timetableConflict = 'baseline';
        }),
      );
    },
  );
}

test('A new room review requires explicit acknowledgement and its original actor and operation', (t) => {
  const f = school(t);
  f.book(booking(f.a));
  f.venue([f.a]);
  const request = f.request(1);
  const change = (patch) => ({ ...request, venueReview: { ...request.venueReview, ...patch } });
  refused(f, () => f.commit(change({ acknowledged: false })));
  refused(f, () => f.commit(change({ count: 0 })));
  refused(f, () => f.deploy('publish', request, officer));
  refused(f, () => f.commit({ ...request, operationId: id() }));
  assert.equal(f.commit(request).publicationReceipt.cancellations, 1);
});

test('A booking that has started since review stops the old confirmation', (t) => {
  const f = school(t);
  const next = booking(f.a, { date: '2099-01-04', from: '09:00', to: '10:00' });
  f.book(next);
  f.venue([f.a]);
  const request = f.request(1);
  t.mock.timers.tick(30 * 60000);
  refused(f, () => f.commit(request));
  assert.equal(status(f, next), 'Confirmed');
});

test('A queue failure also rolls back edition, venues, audit, and receipt. The reviewed retry works once', (t) => {
  const f = school(t);
  f.book(booking(f.a));
  f.venue([f.a]);
  const request = f.request(1);
  f.store.notify = () => {
    throw Error('synthetic queue unavailable');
  };
  refused(f, () => f.commit(request), /synthetic queue/);
  let count = 0;
  f.store.notify = () => {
    count++;
  };
  assert.equal(f.commit(request).publicationReceipt.cancellations, 1);
  assert.equal(f.commit(request).publicationReplay, true);
  assert.equal(count, 1);
});
