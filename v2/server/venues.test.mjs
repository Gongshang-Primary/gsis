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
  const edits = rows.slice(0, 2).map((row) => ({ id: row.id, original: {notes:row.notes}, values: { notes: 'edited' } }));
  assert.throws(
    () =>
      mergeVenues(rows, edits, (id, field) => {
        if (id === rows[1].id && field === 'notes') throw Error('Locked');
      }),
    /Locked/,
  );
  assert.equal(rows[0].notes, '');
});
test('Create and Refresh read the latest Deploy publication, including a deliberately empty register',async t=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {Store}=await import('./store.mjs');
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec:(q,...args)=>db.prepare(q).all(...args)};
  const store=new Store(sql);
  const admin={email:'fixture@gsps.edu.sg',role:'admin'};
  const apply=(action,body)=>store.apply(admin,action,{...body,expectedActor:admin.email});
  const [a,b]=defaultVenues();
  const venue={...a,id:crypto.randomUUID(),name:'Workshop'};
  const publish=venues=>sql.exec('INSERT INTO publications(data) VALUES(?)',
    JSON.stringify({id:crypto.randomUUID(),venueSchema:1,venues,teachers:[]}));
  publish([venue]);
  const first=apply('create',{name:'Term One'}).plans[0];
  assert.deepEqual(first.venues,[venue]);
  publish([{...venue,name:'Renamed elsewhere'},b]);
  const latest=apply('refresh',{id:first.id,revision:first.revision}).plans[0];
  assert.deepEqual(latest.venues,[venue,b]);
  assert.equal(sql.exec('SELECT count(*) AS n FROM publications')[0].n,2);
  publish([]);
  assert.deepEqual(apply('create',{name:'Term Two'}).plans.at(-1).venues,[]);
  assert.deepEqual(store.read(admin).plans[0].venues,[venue,b]);
});
