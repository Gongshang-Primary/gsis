import { reviewedAction } from '../tests/fixtures/deploy.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Store} from '../server/store.mjs';

function setup(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...values){
    const rows=db.prepare(query).all(...values);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const admin={role:'admin',email:'fixture@gsps.edu.sg'};
  const store=new Store(sql);
  const first=store.apply(admin,'create',{name:'Rooms',expectedActor:admin.email}).plans[0];
  const read=()=>store.read(admin).plans.find(p=>p.id===first.id);
  const room=first.venues[0];
  const save=(values,original,revision=first.revision)=>store.apply(admin,'venues',{
    id:first.id,expectedActor:admin.email,revision,edits:[{id:room.id,values,original}],
  });
  const replace=(newId,removals=[])=>store.apply(admin,'venues',{
    id:first.id,expectedActor:admin.email,revision:read().revision,removals,
    edits:newId?[{id:newId,added:true,values:{unit:'NEW',name:'Replacement'}}]:[],
  });
  const publish=()=>reviewedAction(store, admin,'publish',{
    id:first.id,expectedActor:admin.email,revision:read().revision,
  });
  return {room,first,save,read,replace,publish};
}

test('Planners can save disjoint venue fields from the same revision but a conflicting edit stays private',t=>{
  const {room,save,read}=setup(t);
  save({capacity:'25'},{capacity:room.capacity});
  save({notes:'Court shoes'},{notes:room.notes});
  const before=read();
  assert.equal(before.venues[0].notes,'Court shoes');
  assert.equal(before.venues[0].capacity,'25');
  for(const original of [{capacity:room.capacity},{},undefined,null,'25']){
    assert.throws(()=>save({capacity:'30'},original),/changed|refresh|review/i);
    assert.deepEqual(read(),before);
  }
  save({capacity:'25'},{capacity:room.capacity});
  assert.deepEqual(read(),before);
});

test('A late physical edit is rejected as a unit even when the stale field is last',t=>{
  const {room,save,read}=setup(t);
  save({unit:'RR1'},undefined);
  const before=read();
  assert.throws(()=>save({name:'New room',unit:'RR2'},{name:room.name,unit:room.unit}),/changed|review/i);
  assert.deepEqual(read(),before);
  save({unit:'RR3'},{unit:'RR1'},before.revision);
  assert.equal(read().venues[0].unit,'RR3');
});
for(const separate of [true,false]) test('Removing and adding a physical room requires a fresh ID · separate '+separate,t=>{
  const {room,read,replace,publish}=setup(t);
  publish();
  const removals=[{id:room.id,revision:read().revision}];
  if(separate) replace(null,removals);
  const before=read();
  assert.throws(()=>replace(room.id,separate?[]:removals),/room|venue|new ID/i);
  assert.deepEqual(read(),before);
  const fresh=crypto.randomUUID();
  replace(fresh,separate?[]:removals);
  assert.equal(read().venues.at(-1).id,fresh);
});
