import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultVenues, initialise, mergeVenues, refreshVenues } from './venues.mjs';
import { venueErrors, unitKey } from '../public/venue-fields.js';
import { uuid } from './classes.mjs';
import { positions } from '../public/room-positions.js';
import template from '../public/layout-excel-template.json' with { type: 'json' };

test('default venue snapshot agrees with the map, Excel, blocks and floors', () => {
  const rows = defaultVenues();
  assert.deepEqual(venueErrors(rows), []);
  assert.equal(rows.length, 143);
  const ids = new Set(rows.map((r) => r.id));
  assert.equal(ids.size, 143);
  const units = new Set(rows.map((r) => unitKey(r.unit)));
  assert.equal(units.size, 143);
  for (const r of rows) {
    assert.ok(uuid(r.id));
    assert.ok(r.unit.startsWith(r.block + r.level + '-'), r.unit);
  }
  assert.equal(positions.length, 130);
  assert.deepEqual(new Set(positions.map((r) => r.id)), new Set(Object.keys(template.placements)));
  for (const room of positions) assert.ok(units.has(room.id), room.id);
  assert.equal(rows.find((r) => r.unit === 'K2-01').notes, 'Position in 3D model not yet confirmed.');
});

test('old plans initialise once and preserve edits when defaults refresh', () => {
  const old = { venues: [] },
    another = { venues: [] };
  initialise(old);
  initialise(another);
  assert.deepEqual(old.venues, another.venues);
  old.venues[0].name = 'Renamed';
  old.venues.pop();
  initialise(old);
  assert.equal(old.venues.length, 142);
  const refreshed = refreshVenues(old.venues);
  assert.equal(refreshed.length, 143);
  assert.equal(refreshed[0].name, 'Renamed');
  assert.equal(another.venues[0].name, 'General Office');
  const prior = { venues: ['Hall', { id: 'A1-24', name: 'Admin' }] };
  initialise(prior);
  assert.equal(prior.venues.length, 2);
  assert.equal(prior.venues[1].unit, 'A1-24');
  assert.equal(prior.venues[1].name, 'Admin');
});

test('a lock on one venue prevents a partial save of the submitted batch', () => {
  const rows = defaultVenues();
  const edits = rows.slice(0, 2).map((row) => ({ id: row.id, values: { notes: 'edited' } }));
  assert.throws(
    () =>
      mergeVenues(rows, edits, (id, field) => {
        if (id === rows[1].id && field === 'notes') throw Error('Locked');
      }),
    /Locked/,
  );
  assert.equal(rows[0].notes, '');
});
