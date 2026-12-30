import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { reconcile } from '../scripts/lord-reconcile.mjs';

const rows = (n, make) => Array.from({ length: n }, (_, i) => make(i));
function fixture() {
  const inventory = rows(30, i => ({
    id: 'asset-' + i, name: 'Device ' + i, cart: 'Cart ' + Math.floor(i / 3), enabled: true, capacity: 14,
  }));
  const admins = rows(6, i => 'test' + i + '@gsps.edu.sg');
  const events = rows(168, i => ({ id: 'event' + i, digest: i.toString(16).padStart(64, '0') }));
  const bookings = rows(50, i => ({
    id: 'legacy' + i, owner: 'teacher@gsps.edu.sg', status: 'BOOKED',
    className: 'Synthetic', subject: 'Test', notes: '', resource: 'Cart ' + (i % 10),
    date: '0' + (5 + Math.floor(i / 10)) + '/01/2027', requested: '42', startPeriod: '1', endPeriod: '12',
  }));
  return {
    legacy: { bookings, sessions: [], trolleys: [], admins, events },
    v2: {
      inventory, admins: admins.slice().reverse(), events: structuredClone(events).reverse(), queuedBookingIds: [],
      bookings: bookings.map((b, i) => ({
        id: 'v2-' + i, sourceBookingId: b.id, status: 'Booked', owner: b.owner,
        className: b.className, subject: b.subject, notes: b.notes, name: b.resource, requested: 42,
        date: '2027-01-0' + (5 + Math.floor(i / 10)), from: '07:30', to: '13:30',
        items: inventory.filter(a => a.cart === b.resource).map(({ id, name, capacity }) =>
          ({ id, name, capacity, out: 0, returned: 0 })),
      })).reverse(),
    },
  };
}

test('all 50 bookings match independently of order, including inclusive period ends', () => {
  const data = fixture();
  data.v2.bookings.push({ id: 'closed', status: 'Returned', items: [{ out: 1, returned: 1 }] });
  assert.deepEqual(reconcile(data), { ok: true, failures: [] });
});

test('missing and duplicate keys or invalid fields cannot produce a pass', () => {
  for (const side of ['legacy', 'v2']) {
    for (const key of Object.keys(fixture()[side].bookings[0])) {
      const data = fixture();
      delete data[side].bookings[0][key];
      assert.equal(reconcile(data).ok, false, side + ' missing ' + key);
    }
    for (const list of ['bookings', 'admins', 'events']) {
      const data = fixture();
      data[side][list][0] = data[side][list][1];
      assert.equal(reconcile(data).ok, false, side + ' duplicate ' + list);
    }
  }
});

test('changed fields, native open bookings, custody, replay, access and archive discrepancies block cutover', () => {
  const changes = {
    sourceBookingId: 'legacy48', status: 'Cancelled', owner: 'other@gsps.edu.sg', className: 'Wrong',
    subject: 'Wrong', notes: 'Changed', requested: 41, name: 'Cart 7', date: '2027-01-11',
    from: '07:00', to: '13:00', notifyV2: { whatsapp: true }, notice: { whatsapp: 'Queued' },
  };
  for (const [key, value] of Object.entries(changes)) {
    const data = fixture();
    data.v2.bookings[0][key] = value;
    assert.equal(reconcile(data).ok, false, key);
  }
  for (const change of [
    a => a.sessions.push({}), a => a.trolleys.push({}), a => delete a.sessions,
    a => { a.bookings[0].date = '31/02/2027'; }, a => { a.bookings[0].endPeriod = '17'; },
    (_, b) => b.bookings.push({ id: 'open', status: 'Collected', items: [{ out: 1, returned: 0 }] }),
    (_, b) => { b.bookings[0].items[0].out = 1; }, (_, b) => { b.inventory[0].capacity = 13; },
    (_, b) => b.queuedBookingIds.push('v2-1'), (_, b) => { b.admins[0] = 'other@gsps.edu.sg'; },
    (_, b) => { b.events[0].digest = 'c'.repeat(64); }, (a, b) => { a.events.pop(); b.events.shift(); },
    (a, b) => { a.bookings.pop(); b.bookings.shift(); },
  ]) {
    const { legacy, v2 } = fixture();
    change(legacy, v2);
    assert.equal(reconcile({ legacy, v2 }).ok, false, change.toString());
  }
});

test('CLI returns nonzero for malformed input and prints no school fields', () => {
  const script = fileURLToPath(new URL('../scripts/lord-reconcile.mjs', import.meta.url));
  for (const [input, status] of [[JSON.stringify(fixture()), 0], ['{"private":"teacher@gsps.edu.sg"', 1], ['{}', 1]]) {
    const result = spawnSync(process.execPath, [script], { input, encoding: 'utf8' });
    assert.equal(result.status, status);
    assert.equal(JSON.parse(result.stdout).ok, status === 0);
    assert.doesNotMatch(result.stdout + result.stderr, /@|Synthetic|legacy49/);
  }
});

import {release,build} from '../scripts/lord-release.mjs';
test('missing evidence, role mismatch and drift stop promotion',async()=>{
  const data=fixture(),blocked=()=>{throw Error('unexpected upload')};
  assert.equal((await release(data,'check',blocked)).ok,true);
  await assert.rejects(release(data,'freeze',blocked),/backupVerified/);
  data.evidence=new Proxy({checkedAt:Date.now()},{get:(obj,k)=>obj[k]??true});
  data.v2.admins.pop();
  await assert.rejects(release(data,'live',blocked),/administrator access/);
  await assert.rejects(release(data,'freeze',async()=>({})),/production drift/);
});
test('verify all three releases and stop if repeated',async()=>{
  for(const mode of ['freeze','live']){
    const data=fixture();
    data.previous={lord:'a',overlord:'b',starlord:'c'};
    data.evidence=new Proxy({checkedAt:Date.now()},{get:(obj,k)=>obj[k]??true});
    const ids={...data.previous},posted=[];
    const api=async(path,body)=>{
      const app=path.split('gsps-')[1].split('/')[0];
      if(body){
        assert.equal(body.get('branch'),'main');
        assert.equal(await body.get('_worker.js').text(),build(app,mode));
        posted.push(app);
        return {id:ids[app]='new-'+app,environment:'production'};
      }
      if(path.includes('/deployments/'))return {latest_stage:{name:'deploy',status:'success'}};
      return {production_branch:'main',canonical_deployment:{id:ids[app],deployment_trigger:{metadata:{commit_message:'LORD V2 freeze'}}}};
    };
    assert.equal((await release(data,mode,api,()=>{})).ok,true);
    assert.deepEqual(posted,Object.keys(ids));
    await assert.rejects(release(data,mode,api,()=>{}),/production drift/);
  }
});
