import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './lord-fixture.mjs';

test('A held standalone asset does not lock an unrelated cart of the same name',async t=>{
  const f=await fixture({live:1,spare:2});
  t.after(()=>f.db.close());
  const [solo,tray,sibling]=f.carts;
  Object.assign(solo,{cart:'',name:'Atlas'});
  tray.cart=sibling.cart=solo.name;
  sibling.enabled=false;
  for (const item of f.carts)
    f.sql.exec('UPDATE equipment_inventory SET record=? WHERE id=?',JSON.stringify(item),item.id);
  const [b]=f.existing;
  b.name=b.items[0].name=solo.name;
  const save=(cmd,rev)=>f.save(rev,cmd,f.admin,'overlord');
  for (const [rev,status] of ['Booked','Collected','Returned'].entries()) {
    b.items[0].out=status==='Booked'?0:2;
    f.put({...b,status,unverifiedReturn:status==='Returned'});
    await assert.rejects(save({action:'deleteItem',id:solo.id},rev),/outstanding returns/);
    const updated=await save({...tray,action:'item',location:'Desk '+rev},rev);
    assert.equal(updated.data.items.find(i=>i.id===tray.id).location,'Desk '+rev);
  }
  await save({action:'deleteItem',id:sibling.id},3);
  await save({action:'deleteItem',id:tray.id},4);
  assert.deepEqual((await f.state(f.admin,'overlord')).data.items.map(i=>i.id),[solo.id]);
});

test('A missing or renamed historical tray keeps its recorded cart protected',async t=>{
  const f=await fixture({live:1,spare:1});
  t.after(()=>f.db.close());
  const [loan]=f.existing;
  const [tray,sibling]=f.carts;
  sibling.cart=loan.name;
  tray.cart='';
  for (const item of f.carts)
    f.sql.exec('UPDATE equipment_inventory SET record=? WHERE id=?',JSON.stringify(item),item.id);
  const remove={action:'deleteItem',id:sibling.id};
  await assert.rejects(f.save(0,remove,f.admin,'overlord'),/outstanding returns/);
  f.put({...loan,items:[{...loan.items[0],id:crypto.randomUUID()}]});
  await assert.rejects(f.save(0,remove,f.admin,'overlord'),/outstanding returns/);
});

for (const flag of ['unverifiedReturn', 'unverifiedClosure']) {
  test('A sibling tray cannot leave a cart awaiting ' + flag, async t => {
    const f = await fixture({ live: 1, spare: 1 });
    t.after(() => f.db.close());
    const [loan] = f.existing;
    const sibling = { ...f.carts[1], cart: loan.name, enabled: false };
    f.sql.exec('UPDATE equipment_inventory SET record=? WHERE id=?', JSON.stringify(sibling), sibling.id);
    const move = { ...sibling, action: 'item', cart: 'Another cart', enabled: true };
    const save = (data, actor=f.admin, revision=0) => f.save(revision,data,actor,'overlord');
    const remove = {action:'deleteItem',id:sibling.id};
    for (const status of ['Booked', 'Collected', 'Returned']) {
      loan.items[0].out = status === 'Booked' ? 0 : 3;
      f.put({ ...loan, status, [flag]: status === 'Returned' });
      await assert.rejects(save(remove), /outstanding returns/);
      for (const actor of [f.admin,'fixture-power@gsps.edu.sg']) {
        await assert.rejects(save(move,actor), /outstanding returns/);
        await assert.rejects(save({...move,cart:''},actor), /outstanding returns/);
      }
    }
    const checked = await save({action:'resolveIssue',id:loan.id,reason:'Counted all devices',checked:true});
    const moved = await save(move,'fixture-power@gsps.edu.sg',checked.revision);
    assert.equal(moved.data.items.find(i => i.id === sibling.id).cart,move.cart);
  });
}

test('Reconciling one return keeps the same stock locked for a second outstanding physical check', async (t) => {
  const f = await fixture({ live: 1, spare: 0 });
  t.after(() => f.db.close());
  const item = f.carts[0];
  const loan = f.existing[0];
  Object.assign(loan, { status: 'Returned', unverifiedClosure: true, issue: true });
  loan.items[0].out = 4;
  f.put(loan);
  const earlier = {
    ...loan,
    id: crypto.randomUUID(),
    date: '2020-01-02',
    issue: false,
    unverifiedClosure: false,
    unverifiedReturn: true,
  };
  f.put(earlier);
  const save = (revision, data, actor = f.admin) => f.save(revision, data, actor, 'overlord');
  const resolve = (id) => ({
    action: 'resolveIssue',
    id,
    reason: 'Physically counted this return',
    checked: true,
  });
  const remove = { action: 'deleteItem', id: item.id };
  const first = await save(0, resolve(loan.id));
  assert.equal(first.data.bookings.find((b) => b.id === earlier.id).items[0].returned, 0);
  await assert.rejects(save(first.revision, remove), /outstanding returns/);
  await assert.rejects(
    save(first.revision, { ...item, action: 'item', cart: 'Elsewhere' }, 'fixture-power@gsps.edu.sg'),
    /outstanding returns/,
  );
  const second = await save(first.revision, resolve(earlier.id));
  assert.equal(second.revision, first.revision + 1);
  await assert.rejects(save(first.revision, remove), { status: 409 });
  const result = await save(second.revision, remove);
  assert.deepEqual(result.data.items, []);
  assert.equal(result.data.bookings.length, 2);
  for (const b of result.data.bookings) {
    assert.equal(b.items[0].returned, 4);
    assert.equal(b.items[0].id, item.id);
    assert.ok(b.verifiedAt);
  }
});
