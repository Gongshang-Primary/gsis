import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../server/suite-equipment.mjs';
import { cartDirectory, responseKind } from '../public/suite-lord.js';
const teacher = { email: 'teacher@gsps.edu.sg', role: 'user' };
const admin = { email: 'admin@gsps.edu.sg', role: 'admin' };
const item = (id, cart) => ({ id, name: 'Tray ' + id, capacity: 14, cart, enabled: true, buffer: 30 });
const data = () => ({ items: [item('A', 'Cart A'), item('B', 'Cart A'), item('C', 'Cart B')], bookings: [], events: [] });
const row = {
  item: 'A', owner: teacher.email, requested: 14, className: 'Test group', subject: 'Science',
  date: '2025-01-15', from: '07:30', to: '08:30', startPeriod: 1, endPeriod: 2,
  styluses: true, headphones: false, notes: 'Test',
};
const command = (props = {}) => ({ action: 'book', requestId: crypto.randomUUID(), ...row, ...props });
const next = { ...row, from: '08:30', to: '09:00', startPeriod: 3, endPeriod: 3 };
test('The booking grid and timeline resolve every tray by ID and retain historical labels', () => {
  const solo = {...item('solo',''),name:'Atlas'};
  const tray = item('A','Atlas'), sibling = item('B','Atlas');
  const old = {...item('old','Atlas'),enabled:false};
  const other = item('C','Cedar');
  const {carts,forBooking} = cartDirectory([tray,solo,old,sibling,other]);
  assert.deepEqual(carts.map(c=>[c.id,c.name,c.capacity]),[
    ['A','Atlas · Cart',28],['solo','Atlas · Standalone',14],['C','Cedar',14],
  ]);
  assert.equal(forBooking({name:'Atlas',stockId:'B'}),carts[0]);
  assert.equal(forBooking({name:'Atlas',items:[old,sibling]}),carts[0]);
  assert.equal(forBooking({name:'Atlas',stockId:'solo'}),carts[1]);
  const renamed=forBooking({name:'Before rename',items:[sibling]});
  assert.equal(renamed.name,'Before rename');
  assert.notEqual(renamed.id,forBooking({name:'Earlier name',items:[sibling]}).id);
  assert.notEqual(renamed.id,carts[0].id);
  assert.notEqual(forBooking({name:'Atlas',items:[old]}).id,carts[0].id);
});

test('batch shares one audit and reserves every trolley in each cart', () => {
  const d = data(), cmd = command({ bookings: [row, { ...row, item: 'C', owner: admin.email }] });
  apply(cmd, d, teacher, 'lord');
  assert.deepEqual(d.bookings.map(b => b.items.length), [2, 1]);
  assert.equal(d.events.length, 1);
  assert.equal(d.events[0].requestId, cmd.requestId);
  assert.deepEqual(d.events[0].bookingIds, d.bookings.map(b => b.id));
  for (const b of d.bookings) {
    assert.equal(b.owner, teacher.email);
    assert.equal(b.backTimed, true);
    assert.equal(b.styluses, true);
    assert.equal(b.headphones, false);
    assert.equal(b.endPeriod, 2);
  }
});
test('invalid or conflicting batches do not partially mutate state', () => {
  const d = data();
  for (const bookings of [[], Array(13).fill(row), [row, { ...row, item: 'B' }], [row, next],
    [row, { ...row, item: 'C', requested: 15 }], [row, null]]) {
    assert.throws(() => apply(command({ bookings }), d, teacher, 'lord'));
    assert.deepEqual(d, data());
  }
  for (const bad of [{ startPeriod: 0 }, { endPeriod: 4 }, { subject: ' ' }, { className: '' },
    { headphones: 'false' }, { requested: false }, { requestId: 'bad' }, { date: '2025-02-29' }]) {
    assert.throws(() => apply(command(bad), d, teacher, 'lord'));
    assert.deepEqual(d, data());
  }
});
test('A cart always needs one clear period even with zero or missing legacy turnaround settings', () => {
  const d = data();
  d.items[0].buffer = 0;
  delete d.items[1].buffer;
  const overrideReason = 'Direct handover at the desk';
  apply(command(), d, teacher, 'lord');
  const original = structuredClone(d);
  const before = {...row, item:'B', from:'07:00', to:'07:30', startPeriod:0, endPeriod:0};
  for (const slot of [before, next]) {
    for (const actor of [teacher, {...admin,role:'power'}])
      assert.throws(()=>apply(command({...slot,overrideReason}),d,actor,'lord'),/buffer/);
    assert.throws(()=>apply(command({...slot,overrideReason:'  '}),d,admin,'lord'),/reason/);
  }
  assert.throws(()=>apply(command({overrideReason}),d,admin,'lord'),/overlap/i);
  assert.deepEqual(d,original);
  apply(command({...next,overrideReason}),d,admin,'lord');
  assert.equal(d.bookings[1].bufferOverrideUsed,true);
  assert.equal(d.bookings[1].overrideReason,overrideReason);
  assert.deepEqual(d.bookings[0],original.bookings[0]);
  assert.deepEqual(d.items,original.items);
  const edit=command({...next,action:'editBooking',id:d.bookings[1].id});
  assert.throws(()=>apply(edit,d,admin,'overlord'),/reason/);
  apply({...edit,overrideReason},d,admin,'overlord');
  assert.equal(d.bookings[1].overrideReason,overrideReason);
});

test('The longest equipment buffer applies to both sides of a batch without changing room buffers', async () => {
  const {bufferPeriods}=await import('../public/lord-schedule.js');
  const d = data();
  d.items[0].buffer = 0;
  d.items[1].buffer = 0;
  assert.equal(bufferPeriods({buffer:0}),0);
  const pair = (first,second) => command({bookings:[first,second]});
  const clear = {...next,from:'09:00',to:'09:30',startPeriod:4,endPeriod:4};
  for (const [a,b] of [[row,next],[next,row]])
    assert.throws(()=>apply(pair(a,b),d,teacher,'lord'),/buffer/);
  assert.equal(d.bookings.length,0);
  apply(pair(row,clear),structuredClone(d),teacher,'lord');
  d.items[1].buffer = 60;
  for (const [a,b] of [[row,clear],[clear,row]])
    assert.throws(()=>apply(pair(a,b),d,teacher,'lord'),/buffer/);
  const later={...clear,from:'09:30',to:'10:00',startPeriod:5,endPeriod:5};
  apply(pair(row,later),d,teacher,'lord');
  assert.equal(d.bookings.length,2);
});

test('only an administrator with a reason can shorten a buffer, never override an overlap', () => {
  const d = apply(command(), data(), teacher, 'lord');
  const overrideReason = 'Handed over directly';
  assert.throws(() => apply(command({ ...next, overrideReason }), d, teacher, 'lord'), /buffer/);
  assert.throws(() => apply(command({ ...next, overrideReason }), d, { ...admin, role: 'power' }, 'lord'), /buffer/);
  assert.throws(() => apply(command(next), d, admin, 'lord'), /reason/);
  assert.throws(() => apply(command({ overrideReason }), d, admin, 'lord'), /overlap/i);
  apply(command({ ...next, overrideReason }), d, admin, 'lord');
  assert.equal(d.bookings[1].bufferOverrideUsed, true);
  assert.equal(d.bookings[1].overrideReason, overrideReason);
  assert.match(d.events[1].detail, /directly/);
});
test('admin edit preserves the booking identity and provenance, ignores self and checks other reservations', () => {
  const d = apply(command(), data(), teacher, 'lord');
  apply(command({ item: 'C' }), d, teacher, 'lord');
  const b = d.bookings[0];
  b.sourceBookingId = 'legacy';
  b.notice = { email: 'Sent', preview: 'Private message' };
  const edit = command({ action: 'editBooking', id: b.id, subject: 'Math' });
  assert.throws(() => apply(edit, d, teacher, 'lord'), /administrators/);
  assert.throws(() => apply({ ...edit, item: 'C' }, d, admin, 'lord'), /overlap/i);
  apply(edit, d, admin, 'lord');
  const result = d.bookings[0];
  assert.equal(result.id, b.id);
  assert.equal(result.sourceBookingId, 'legacy');
  assert.equal(result.createdAt, b.createdAt);
  assert.equal(result.createdBy, teacher.email);
  assert.equal(result.editedAt, d.events.at(-1).at);
  assert.equal(result.subject, 'Math');
  assert.equal(d.events.at(-1).before.receipt.email, 'Sent');
  assert.doesNotMatch(JSON.stringify(d.events), /Private message/);
  result.status = 'Collected';
  assert.throws(() => apply(edit, d, admin, 'lord'), /uncollected/);
});
test('only the borrower sees the missing photo response after thirty Singapore minutes', () => {
  const b = { ...row, status: 'Booked', collectedBy: admin.email };
  const at = time => Date.parse(row.date + 'T' + time + ':00+08:00');
  assert.equal(responseKind(b, teacher, at('07:59')), '');
  assert.equal(responseKind(b, teacher, at('08:00')), 'collection');
  assert.equal(responseKind(b, admin, at('08:00')), '');
  b.status = 'Collected';
  assert.equal(responseKind(b, admin, at('09:00')), '');
  assert.equal(responseKind(b, teacher, at('08:59')), '');
  assert.equal(responseKind(b, teacher, at('09:00')), 'return');
  b.status = 'Returned';
  assert.equal(responseKind(b, teacher, at('09:01')), '');
});

test('Inventory cannot create a cart with more device groups than a booking supports',()=>{
  const d={items:Array.from({length:20},(_,i)=>item(String(i),'Class set')),bookings:[],events:[]};
  const add={action:'item',name:'Extra tray',cart:'Class set',capacity:1,buffer:0,enabled:true};
  assert.throws(()=>apply(add,d,admin,'overlord'),/20/);
  assert.equal(d.items.length,20);
  assert.equal(d.events.length,0);
  apply({...add,enabled:false},d,admin,'overlord');
  assert.throws(()=>apply({...add,id:d.items.at(-1).id},d,admin,'overlord'),/20/);
  apply({...add,id:d.items.at(-1).id,cart:'Another set'},d,admin,'overlord');
  apply({...command(),item:'0'},d,teacher,'lord');
  assert.equal(d.bookings[0].items.length,20);
});

test('Inventory provides the public device type. Periods work without clock fields and include the last slot.', () => {
  const d = data();
  const set = {action:'item', ...d.items[0], deviceType:'iPad', bufferPeriods:1};
  assert.throws(()=>apply({...set,bufferPeriods:0},d,admin,'overlord'),/1 to 4/);
  apply(set, d, admin, 'overlord');
  assert.throws(() => apply({...set, id:'B', name:'Tray B', deviceType:'Samsung Tablet'}, d, admin, 'overlord'), /same device/);
  const create = command({from:undefined, to:undefined, startPeriod:21, endPeriod:21, deviceType:'Untrusted'});
  apply(create, d, teacher, 'lord');
  assert.equal(d.bookings[0].deviceType,'iPad');
  assert.equal(d.bookings[0].from,'17:30');
  assert.equal(d.bookings[0].to,'18:00');
  for (const props of [{startPeriod:22,endPeriod:22},{from:'17:31'},{endPeriod:undefined}])
    assert.throws(()=>apply({...create,...props},data(),teacher,'lord'),/period/);
  assert.throws(()=>apply(command({startPeriod:undefined,endPeriod:undefined,from:'07:35'}),data(),teacher,'lord'),/period/);
});

test('Admin may shorten the period buffer editing from OVERLORD but cannot double book', () => {
  const d = data();
  apply(command(),d,teacher,'lord');
  apply(command({item:'C'}),d,teacher,'lord');
  const edit = command({...next, action:'editBooking', id:d.bookings[1].id, overrideReason:'Hand over directly'});
  apply(edit,d,admin,'overlord');
  assert.ok(d.bookings[1].bufferOverrideUsed);
  assert.match(d.events.at(-1).detail,/Hand over directly/);
  assert.throws(()=>apply({...edit,...row},d,admin,'overlord'),/Overlap/);
});

test('Legacy device labels recognise exact school trolley ranges only', async () => {
  const { legacyDevice, deviceLabel } = await import('../public/lord-devices.js');
  for (const [cart, asset, type] of [
    ['Cart E', 'Tablet E01 - E14', 'iPad'],
    ['Cart T', 'Tablet T15 - T28', 'Samsung Tablet'],
    ['Cart X', 'Tablet X29 - X42', 'Samsung Tablet'],
    ['Laptops A', 'Laptop A01 - A14', 'MacBook Neo'],
    ['Laptops B', 'Laptop B29 - B42', 'MacBook Neo'],
    ['Cart B', 'Laptop B29 - B41', 'MacBook Neo'],
    ['Cart Y', 'Tablet T01 - T14', ''],
    ['Laptops B', 'Laptop B15 - B42', ''],
    ['Cart E', 'Unknown 1', ''],
  ]) assert.equal(legacyDevice(cart, asset), type);
  assert.equal(deviceLabel('Laptop A01 - A14', 'Laptops A', 'Laptop A01 - A14'), 'MacBook Neo');
  assert.equal(deviceLabel('HP Acad Laptop', 'Laptops A', 'Laptop A01 - A14'), 'HP Acad Laptop');
  assert.equal(deviceLabel('Unspecified', 'Laptops A', 'Laptop A01 - A14'), 'Unspecified');
  assert.equal(deviceLabel('Private details @gsps.edu.sg'), '');
});
