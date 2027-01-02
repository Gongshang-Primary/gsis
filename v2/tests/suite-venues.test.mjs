import test from 'node:test';
import assert from 'node:assert/strict';
import { validate, view } from '../server/suite-venues.mjs';
const admin = { role: 'admin', email: 'a@gsps.edu.sg' },
  power = { role: 'power', email: 'p@gsps.edu.sg' },
  user = { role: 'user', email: 'b@gsps.edu.sg' };
const id = () => crypto.randomUUID();
const hall = {
  id: id(),
  unit: 'A2-01',
  name: 'Hall',
  enabled: true,
  restricted: false,
  capacity: 30,
  buffer: 10,
  link: '',
  notes: '',
};
const linked = { ...hall, id: id(), unit: 'A2-02', link: hall.id };
const create = () => ({
  rooms: [hall, linked],
  bookings: [
    {
      id: id(),
      kind: 'Booking',
      room: hall.id,
      date: '2027-04-09',
      from: '09:00',
      to: '10:00',
      purpose: 'Staff only',
      size: 5,
      owner: power.email,
      status: 'Confirmed',
      series: '',
    },
  ],
});
test('Venues validates linked room, direct room, cooldown and capacity', () => {
  const d = create();
  validate(d, {}, admin);
  for (const invalid of [
    { from: '09:20' },
    { from: '10:09' },
    { room: linked.id, from: '08:10', to: '09:00' },
    { date: '2027-02-29' },
    { size: 31 },
    { room: 'no' },
  ]) {
    const doc = structuredClone(d);
    doc.bookings.push({ ...d.bookings[0], id: id(), from: '10:10', to: '10:45', ...invalid });
    assert.throws(() => validate(doc, d, power));
  }
  const ok = structuredClone(d);
  ok.bookings.push({ ...d.bookings[0], id: id(), from: '10:30', to: '11:00' });
  validate(ok, d, power);
});
test('Venues owner privacy and protection for other staff across ordinary booking request', () => {
  const d = create();
  const scope = { powerUsers: [power.email] };
  d.rooms[0] = { ...hall, restricted: true, owners: [power.email] };
  const publicDoc = view(d, user, scope);
  assert.doesNotMatch(JSON.stringify(publicDoc), /Staff only|@gsps/);
  const next = structuredClone(publicDoc);
  next.bookings.push({
    ...d.bookings[0],
    id: id(),
    from: '11:00',
    to: '12:30',
    owner: user.email,
    status: 'Pending',
  });
  validate(next, d, user, scope);
  assert.deepEqual(next.bookings[0], d.bookings[0]);
  for (const status of ['Confirmed', 'Cancelled']) {
    const edit = structuredClone(view(next, user, scope));
    edit.bookings[0].status = status;
    if (status === 'Confirmed') edit.bookings[1].status = 'Confirmed';
    assert.throws(() => validate(edit, next, user, scope));
  }
  const approved = structuredClone(next);
  approved.bookings[1].status = 'Confirmed';
  validate(approved, next, power, scope);
  const cancel = structuredClone(view(approved, user, scope));
  cancel.bookings[1].status = 'Cancelled';
  validate(cancel, approved, user, scope);
});
test('Venues protects room setup, timetable blocks and history', () => {
  const d = create();
  const next = structuredClone(d);
  next.rooms[0].name = 'Changed';
  assert.throws(() => validate(next, d, power), /Administrator/);
  assert.throws(() => validate({ ...d, bookings: [] }, d, admin), /Cancel/);
  const block = structuredClone(d);
  block.bookings.push({ ...block.bookings[0], id: id(), date: '2027-04-10', kind: 'Timetable' });
  assert.throws(() => validate(block, d, power), /administrator/);
  validate(block, d, admin);
  const attempt = structuredClone(block);
  attempt.bookings.push({ ...block.bookings[0], id: id(), date: '2027-04-10' });
  assert.throws(() => validate(attempt, block, admin), /unavailable/);
});

test('Staff see timetable and closure labels without private booking data', () => {
  for (const kind of ['Closure', 'Timetable']) {
    const stored = create();
    Object.assign(stored.bookings[0], {kind, owner:admin.email});
    validate(stored, {}, admin);
    const visible = view(stored, user);
    const [row] = visible.bookings;
    assert.equal(row.kind, kind);
    assert.deepEqual(Object.keys(row).sort(), ['date','from','id','kind','room','status','to']);
    assert.doesNotMatch(JSON.stringify(row), /Staff only|@gsps/);
    const changed = structuredClone(visible);
    changed.bookings[0].kind = 'Booking';
    assert.throws(() => validate(changed, stored, user), /cannot be modified/);
    const current = structuredClone(visible);
    validate(current, stored, user);
    assert.deepEqual(current, stored);
    // An open tab from the previous release still posts occupancy without a type.
    delete row.kind;
    validate(visible, stored, user);
    assert.deepEqual(visible, stored);
  }
  assert.equal(Object.hasOwn(view(create(), user).bookings[0], 'kind'), false);
});

test('Turnaround applies across midnight in either direction for a room and shared space', () => {
  for (const [from, to] of [
    ['2027-12-31', '2028-01-01'],
    ['2028-02-29', '2028-03-01'],
  ]) {
    for (const room of [hall.id, linked.id]) {
      const late = {
        ...create().bookings[0],
        // Existing exact time blocks still participate in cross day conflicts.
        kind: 'Timetable',
        date: from,
        from: '23:10',
        to: '23:55',
      };
      const early = {
        ...late,
        id: id(),
        room,
        date: to,
        from: '00:01',
        to: '00:45',
      };
      const document = { rooms: [hall, linked], bookings: [late, early] };
      assert.throws(() => validate(structuredClone(document), {}, admin), /unavailable/);
      assert.throws(() => validate({ ...document, bookings: [early, late] }, {}, admin), /unavailable/);
      validate({ ...document, bookings: [late, { ...early, from: '00:05' }] }, {}, admin);
      validate(
        {
          ...document,
          bookings: [late, { ...early, from: '00:05', room: hall.id }],
        },
        {},
        admin,
      );
      // Earlier releases allowed both. Keep unrelated saves and cancellation possible.
      const later = { ...early, id: id(), from: '10:00', to: '11:00' };
      validate({ ...document, bookings: [late, early, later] }, document, admin);
      validate({ ...document, bookings: [late, { ...early, status: 'Cancelled' }] }, document, admin);
    }
  }
});

const other = { role: 'power', email: 'other@gsps.edu.sg' };
const scope = { powerUsers: [power.email, other.email] };
const special = { ...hall, special: true, owners: [power.email, other.email] };
const request = (values = {}) => ({
  ...create().bookings[0], status: 'Pending', owner: user.email, ...values,
});
const draft = (stored, actor, options = scope) => structuredClone(view(stored, actor, options));

test('An unrelated admin save preserves a room shown closed because its owner is unavailable', () => {
  for (const restricted of [true,false]) {
    const assigned = {...hall, restricted, owners:[power.email]};
    const stored = {rooms:[assigned,linked], bookings:[]};
    const missing = {powerUsers:[]};
    const next = draft(stored, admin, missing);
    assert.equal(next.rooms[0].enabled,false);
    next.rooms[1].notes='Use the main entrance';
    validate(next,stored,admin,missing);
    assert.deepEqual(next.rooms[0],assigned);
    assert.equal(next.rooms[1].notes,'Use the main entrance');
    assert.equal(view(next,admin,missing).rooms[0].enabled,false);
    const edit=draft(stored,admin,missing);
    edit.rooms[0].owners=[];
    edit.rooms[0].restricted=false;
    validate(edit,stored,admin,missing);
    assert.equal(edit.rooms[0].enabled,false);
    const close=draft(stored,admin);
    close.rooms[0].enabled=false;
    validate(close,stored,admin,scope);
    assert.equal(close.rooms[0].enabled,false);
  }
});

test('An assigned current Power User can decide pending bookings, not edit or cancel for others', () => {
  const stored = {
    rooms: [special, { ...linked, owners: [other.email] }],
    bookings: [request(), request({ room: linked.id, date:'2027-04-10', purpose:'Private' })],
  };
  const visible = draft(stored, power);
  assert.deepEqual(visible.rooms[0].owners, [power.email]);
  assert.deepEqual(visible.rooms[1].owners, []);
  assert.equal(visible.bookings[0].purpose, 'Staff only');
  assert.equal(visible.bookings[1].owner, undefined);
  assert.doesNotMatch(JSON.stringify(visible), /Private|other@/);
  for (const status of ['Confirmed','Declined']) {
    const next = draft(stored, power);
    next.bookings[0].status = status;
    validate(next, stored, power, scope);
    assert.deepEqual(next.rooms, stored.rooms);
    assert.deepEqual(next.bookings[1], stored.bookings[1]);
  }
  for (const change of [{ status:'Cancelled' }, { purpose:'Edited' }, { owner: power.email },
    { status:'Confirmed', date:'2027-04-11' }, { room: linked.id }]) {
    const next = draft(stored, power);
    Object.assign(next.bookings[0], change);
    assert.throws(() => validate(next, stored, power, scope));
  }
  visible.bookings[1].status = 'Confirmed';
  assert.throws(() => validate(visible, stored, power, scope), /cannot be modified/);
  const revoked = { powerUsers: [other.email] };
  const stale = draft(stored, power);
  stale.bookings[0].status = 'Confirmed';
  assert.throws(() => validate(stale, stored, power, revoked));
  assert.equal(draft(stored, power, revoked).bookings[0].owner, undefined);
});

test('Special room requests need a current assigned owner even after a role change', () => {
  const stored = { rooms: [special, linked], bookings: [request()] };
  const revoked = { powerUsers: ['unassigned@gsps.edu.sg'] };
  const remaining = { powerUsers: [other.email] };
  for (const actor of [user, admin]) {
    for (const amend of [false, true]) {
      // Membership can change while the booking page is open.
      const next = draft(stored, actor);
      if (amend) next.bookings[0].purpose = 'Updated purpose';
      else next.bookings.push(request({ date: '2027-04-10' }));
      assert.throws(() => validate(structuredClone(next), stored, actor, revoked), /contact the Venues administrator/i);
      validate(next, stored, actor, remaining);
    }
  }
  for (const actor of [admin, power, user]) {
    assert.equal(draft(stored, actor, revoked).rooms[0].enabled, false);
    assert.equal(draft(stored, actor, remaining).rooms[0].enabled, true);
  }
  assert.equal(stored.rooms[0].enabled, true);
  for (const options of [scope, revoked]) {
    const stale = draft(stored, admin, options);
    stale.bookings[0].status = 'Confirmed';
    assert.throws(() => validate(stale, stored, admin, revoked), /no current approver/);
  }
  for (const status of ['Declined', 'Cancelled']) {
    const actor = status === 'Cancelled' ? user : admin;
    const next = draft(stored, actor, revoked);
    next.bookings[0].status = status;
    validate(next, stored, actor, revoked);
  }
  const ordinary = draft(stored, user, revoked);
  ordinary.bookings.push(request({ room: linked.id, date: '2027-04-10', status: 'Confirmed' }));
  validate(ordinary, stored, user, revoked);
});

test('Admins grant current Power Users, and owners can only configure their own approval policy', () => {
  const stored = { rooms:[{ ...hall, owners:special.owners }, linked], bookings:[] };
  validate(stored, {}, admin, scope);
  for (const owners of [[user.email], [power.email, power.email], [admin.email], 'all']) {
    assert.throws(() => validate({ rooms:[{ ...hall, owners }], bookings:[] }, {}, admin, scope));
  }
  for (const owners of [undefined, []]) {
    assert.throws(() => validate({ rooms:[{ ...special, owners }], bookings:[] }, {}, admin, scope), /Power User/);
  }
  const edit = draft(stored, power);
  edit.rooms[0].restricted = true;
  validate(edit, stored, power, scope);
  assert.deepEqual(edit.rooms[0], { ...stored.rooms[0], restricted:true });
  for (const [index, change] of [[0, { enabled:false }], [0, { owners:[] }], [0, { special:true }],
    [0, { buffer:0 }], [1, { restricted:true }]]) {
    const next = draft(stored, power);
    Object.assign(next.rooms[index], change);
    assert.throws(() => validate(next, stored, power, scope), /Administrator/);
  }
});

const notifyRoom = { ...hall, owners:[power.email] };

for (const repeat of [true,false]) test('An approved '+(repeat?'repeat':'single booking')+' cannot be reopened without a change',()=>{
  const series=repeat ? id() : '';
  const target=request({status:'Confirmed',series,date:'2099-02-09'});
  const first=repeat ? [request({status:'Confirmed',series,date:'2099-02-02'})] : [];
  const stored={rooms:[{...notifyRoom,restricted:!repeat}],bookings:[...first,target]};
  for (const actor of [admin,user]) {
    for (const purpose of [target.purpose,'  '+target.purpose+'  ']) {
      const next=draft(stored,actor);
      next.bookings[next.bookings.length-1]={owner:target.owner,...target,status:'Pending',purpose};
      assert.throws(()=>validate(next,stored,actor,scope),/change.*booking/i);
      assert.equal(target.status,'Confirmed');
    }
    const changed=draft(stored,actor);
    Object.assign(changed.bookings.at(-1),{size:target.size+1,status:'Pending'});
    validate(changed,stored,actor,scope);
    assert.equal(changed.bookings.at(-1).status,'Pending');
  }
});

test('All callers follow the same first and later date rules, even with a reversed submission order', () => {
  for (const [room, firstStatus, laterStatus] of [
    [hall,'Confirmed','Confirmed'],
    [{...hall,restricted:true,owners:[]},'Confirmed','Confirmed'],
    [{...hall,restricted:undefined},'Confirmed','Confirmed'],
    [notifyRoom,'Confirmed','Pending'],
    [{...notifyRoom,restricted:true},'Pending','Pending'],
    [{...notifyRoom,restricted:undefined},'Pending','Pending'],
    [special,'Pending','Pending'],
  ]) {
    for (const actor of [user, power, admin]) {
      const stored = { rooms: [room], bookings:[] };
      const series = id();
      const next = draft(stored, actor);
      if (actor === user && room.owners?.length) {
        assert.equal(next.rooms[0].hasOwners,true);
        assert.deepEqual(next.rooms[0].owners,[]);
        assert.doesNotMatch(JSON.stringify(next), /p@gsps|other@gsps/);
        const forged = structuredClone(next);
        delete forged.rooms[0].hasOwners;
        assert.throws(()=>validate(forged, stored, actor, scope),/Administrator/);
      }
      const first = request({ owner:actor.email, purpose:'', series, status:firstStatus });
      const second = { ...first, id:id(), date:'2027-04-16', status:laterStatus };
      next.bookings.push(second, first);
      validate(next, stored, actor, scope);
      assert.deepEqual(next.rooms,stored.rooms);
      for (const index of [0, 1]) {
        const wrong = draft(stored, actor);
        wrong.bookings = structuredClone(next.bookings);
        wrong.bookings[index].status = wrong.bookings[index].status==='Confirmed' ? 'Pending' : 'Confirmed';
        assert.throws(() => validate(wrong, stored, actor, scope));
      }
      if (laterStatus !== 'Pending') continue;
      const separate = draft(next, actor);
      separate.bookings[0].status = 'Confirmed';
      if (actor === admin || actor === power) validate(separate, next, actor, scope);
      else assert.throws(() => validate(separate, next, actor, scope), /assigned room/);
    }
  }
});

test('An owner can change a former special room to notify without releasing pending reservations',()=>{
  const stored={rooms:[special],bookings:[request()]};
  const edit=draft(stored,power);
  Object.assign(edit.rooms[0],{special:false,restricted:false});
  validate(edit,stored,power,scope);
  assert.deepEqual(edit.rooms,[{...special,special:false,restricted:false}]);
  assert.deepEqual(edit.bookings,stored.bookings);
  const removed=draft(edit,admin);
  removed.rooms[0].owners=[];
  validate(removed,edit,admin,scope);
  assert.deepEqual(removed.bookings,stored.bookings);
});

test('Stale notify owners close the venue until deliberate reconfiguration',()=>{
  const stored={rooms:[notifyRoom],bookings:[]};
  const revoked={powerUsers:[]};
  const next=draft(stored,user,revoked);
  assert.equal(next.rooms[0].enabled,false);
  next.bookings.push(request({status:'Confirmed'}));
  assert.throws(()=>validate(next,stored,user,revoked),/current approver/);
  assert.equal(stored.rooms[0].enabled,true);
});

function weeklyRequest() {
  const first = request({series:id(),status:'Confirmed'});
  const second = {...first,id:id(),date:'2027-04-16',status:'Pending'};
  const base = {rooms:[notifyRoom],bookings:[]};
  const stored = draft(base,user);
  stored.bookings.push(first,second);
  validate(stored,base,user,scope);
  return stored;
}

test('Amendments cannot switch the first date of a series, including in a single batch', () => {
  const stored = weeklyRequest();
  for (const [first,second] of [
    ['2027-04-23','2027-04-16'],
    ['2027-04-09','2027-04-02'],
    ['2027-04-16','2027-04-09'],
  ]) {
    const edit = draft(stored,user);
    edit.bookings[0].date = first;
    edit.bookings[1].date = second;
    edit.bookings.reverse();
    assert.throws(()=>validate(edit,stored,user,scope),/first occurrence/);
  }
  const safe = draft(stored,user);
  safe.bookings[0].date = '2027-04-14';
  safe.bookings.reverse();
  validate(safe,stored,user,scope);
  const cancel = draft(safe,user);
  cancel.bookings[1].status = 'Cancelled';
  validate(cancel,safe,user,scope);
  const amend = draft(cancel,user);
  amend.bookings[0].purpose = 'Still awaits approval';
  validate(amend,cancel,user,scope);
  assert.equal(amend.bookings[0].status,'Pending');
});

test('A legacy reordered series keeps pending amendments separate from the actual decision', () => {
  const legacy = weeklyRequest();
  legacy.bookings[0].date = '2027-04-23';
  for (const actor of [user,admin]) {
    const edit = draft(legacy,actor);
    Object.assign(edit.bookings[1],{purpose:'Different meeting',status:'Confirmed'});
    assert.throws(()=>validate(structuredClone(edit),legacy,actor,scope),/approval/);
    edit.bookings[1].status = 'Pending';
    validate(edit,legacy,actor,scope);
    const approved = draft(edit,admin);
    approved.bookings[1].status = 'Confirmed';
    validate(approved,edit,admin,scope);
  }
  const decision = draft(legacy,user);
  decision.bookings[1].status = 'Confirmed';
  assert.throws(()=>validate(decision,legacy,user,scope),/administrator/);
});

test('Admin reassignment and batch decisions keep each review scoped without exposing another holder', () => {
  const stored = weeklyRequest();
  stored.rooms = [{...hall,owners:[power.email]}];
  stored.bookings.push({...stored.bookings[1],id:id(),date:'2027-04-23'});
  const reassigned = draft(stored,admin);
  reassigned.bookings[1].owner = other.email;
  validate(reassigned,stored,admin,scope);
  const pendingHolder = draft(reassigned,other);
  assert.deepEqual(pendingHolder.approvalOnAmend,[reassigned.bookings[1].id]);
  assert.equal(pendingHolder.bookings[0].series,undefined);
  assert.doesNotMatch(JSON.stringify(pendingHolder), /b@gsps/);
  const decisions = draft(reassigned,power);
  decisions.bookings[1].status = 'Confirmed';
  decisions.bookings[2].status = 'Declined';
  validate(decisions,reassigned,power,scope);
  const holder = draft(decisions,other);
  assert.deepEqual(holder.approvalOnAmend,[decisions.bookings[1].id]);
  assert.doesNotMatch(JSON.stringify(holder), /b@gsps|Declined/);
  assert.equal(holder.bookings[0].series,undefined);
  delete holder.approvalOnAmend;
  holder.bookings[1].purpose = 'New request';
  assert.throws(()=>validate(structuredClone(holder),decisions,other,scope),/approval/);
  const amended = draft(decisions,other);
  Object.assign(amended.bookings[1],{purpose:'New request',status:'Pending'});
  validate(amended,decisions,other,scope);
  assert.equal(Object.hasOwn(amended,'approvalOnAmend'),false);
  assert.deepEqual(amended.bookings[0],decisions.bookings[0]);
});

test('Moving a standalone request to an ordinary room still follows the destination policy', () => {
  const ordinary = {...hall,id:id(),unit:'A2-03'};
  const before = {rooms:[special,ordinary],bookings:[request()]};
  const edit = draft(before,user);
  Object.assign(edit.bookings[0],{room:ordinary.id,status:'Confirmed'});
  validate(edit,before,user,scope);
});

test('Permanent local deletion retains immutable labels and does not permit reuse or removing active or deployed rooms', () => {
  for (const status of ['Cancelled','Declined']) {
    const stored = { rooms: [hall], bookings: [request({ status })] };
    const next = draft(stored, admin);
    next.rooms = [];
    assert.throws(() => validate(next, stored, admin, { deployedIds:[hall.id] }), /Deployed/);
    assert.throws(() => validate(next, stored, user), /Administrator/);
    validate(next, stored, admin);
    assert.equal(next.bookings[0].roomLabel, 'A2-01 · Hall');
    assert.equal(next.rooms.length, 0);
    validate(draft(next, user), next, user);
    for (const patch of [{ roomLabel:'Another' }, { status:'Confirmed' }, { owner:admin.email }]) {
      const altered = draft(next, admin);
      Object.assign(altered.bookings[0], patch);
      assert.throws(() => validate(altered, next, admin));
    }
    assert.throws(() => validate({ ...next, rooms:[hall] }, next, admin), /reused/);
  }
  for (const status of ['Confirmed','Pending']) {
    const doc = { rooms:[hall], bookings:[request({status})] };
    assert.throws(() => validate({...doc, rooms:[]}, doc, admin), /open bookings/);
  }
});

test('Booking periods use 07:00 to 18:00 with exact historical cancellation and decision preserved', () => {
  const stored = { rooms:[hall], bookings:[] };
  for (const [from, to] of [['07:00','07:30'],['17:30','18:00'],['07:00','18:00']])
    validate({ rooms:[hall], bookings:[request({from,to,status:'Confirmed'})] }, stored, user);
  for (const [from,to] of [['06:30','07:00'],['17:30','18:30'],['10:01','11:00'],['10:30','11:01']]) {
    const legacy = { rooms:[hall], bookings:[request({from,to,status:'Confirmed'})] };
    assert.throws(() => validate(legacy, stored, user), /periods/);
    validate(draft(legacy, user), legacy, user);
    const cancel = draft(legacy, user);
    cancel.bookings[0].status = 'Cancelled';
    validate(cancel, legacy, user);
    const pending = { ...legacy, bookings:[request({from,to})] };
    const approve = draft(pending, admin);
    approve.bookings[0].status = 'Confirmed';
    validate(approve, pending, admin);
  }
});

test('Deployed catalogue accepts 500 source rows and 500 local legacy rows with full length unit labels', () => {
  const rooms = Array.from({length:1000},(_,i)=>({...hall,id:id(),unit:String(i).padStart(200,'A'),name:'R'.repeat(200)}));
  const deployedIds = rooms.slice(0,500).map(r => r.id);
  validate({ rooms, bookings:[] }, {}, admin, { deployedIds });
  assert.throws(() => validate({ rooms, bookings:[] }, {}, admin), /500/);
});

test('A retired closed local room cannot block a published unit or bypass active unit uniqueness', () => {
  const retired = { ...linked, unit:hall.unit, enabled:false };
  const prior = { rooms:[hall, retired], bookings:[] };
  const options = { deployedIds:[hall.id] };
  validate(draft(prior, admin), prior, admin, options);
  const reopen = draft(prior, admin);
  reopen.rooms[1].enabled = true;
  assert.throws(() => validate(reopen, prior, admin, options), /Duplicate venue/);
  assert.throws(() => validate(draft(prior, admin), prior, admin,
    {deployedIds:[hall.id, retired.id]}), /Duplicate venue/);
});

test('Only the timetable service can record a conflict and its cancelled history survives venue deletion', () => {
  for (const timetableConflict of ['baseline', 'suspended']) {
    const room = { ...hall, unit:'UAT18', name:'UAT 18 test only', enabled:false };
    const cancelled = request({ status:'Cancelled', timetableConflict });
    const stored = { rooms:[room], bookings:[cancelled] };
    assert.deepEqual(draft(stored, power).bookings, []);
    for (const actor of [admin, user]) {
      const copy = draft(stored, actor);
      validate(copy, stored, actor, scope);
      assert.deepEqual(copy, stored);
      const pending = { rooms:[room], bookings:[{ ...cancelled, status:'Pending' }] };
      delete pending.bookings[0].timetableConflict;
      assert.throws(() => validate(draft(stored, actor), pending, actor, scope), /cancellation history/);
      const fresh = { rooms:[room], bookings:[] };
      assert.throws(() => validate(draft(stored, actor), fresh, actor, scope), /cancellation history/);
    }
    const removed = draft(stored, admin);
    removed.rooms = [];
    validate(removed, stored, admin, { deployedIds:[linked.id] });
    assert.deepEqual(removed.bookings, [{ ...cancelled, roomLabel:'UAT18 · UAT 18 test only' }]);
    for (const previous of [stored, removed]) {
      for (const actor of [admin, user]) {
        validate(draft(previous, actor), previous, actor, scope);
        for (const key of ['status','room','owner','purpose','timetableConflict']) {
          const tampered = draft(previous, actor);
          tampered.bookings[0][key] = key === 'timetableConflict'
            ? (timetableConflict === 'baseline' ? 'suspended' : 'baseline') : 'changed';
          assert.throws(() => validate(tampered, previous, actor, scope), /cancellation history/);
        }
        const stripped = draft(previous, actor);
        delete stripped.bookings[0].timetableConflict;
        assert.throws(() => validate(stripped, previous, actor, scope), /cancellation history/);
      }
    }
  }
});

for (const room of [notifyRoom,hall]) for (const series of ['',id()]) {
  test('Existing pending requests stay pending on same room edits for '+
    (room===hall?'no owner':'notify')+(series?' series':' single'),()=>{
    const stored={rooms:[room,linked],bookings:[request({series})]};
    const edit=draft(stored,user);
    Object.assign(edit.bookings[0],{purpose:'Updated',status:'Confirmed'});
    assert.throws(()=>validate(structuredClone(edit),stored,user,scope),/approval/);
    edit.bookings[0].status='Pending';
    validate(edit,stored,user,scope);
    const move=draft(stored,user);
    Object.assign(move.bookings[0],{room:linked.id,status:'Confirmed'});
    validate(move,stored,user,scope);
    const decide=draft(edit,admin);
    decide.bookings[0].status='Confirmed';
    validate(decide,edit,admin,scope);
  });
}

test('A reservation that ended can still be declined but cannot gain a late approval',()=>{
  const stored={rooms:[notifyRoom],bookings:[request({date:'2020-02-03'})]};
  for(const actor of [admin,power]) {
    const late=draft(stored,actor);
    late.bookings[0].status='Confirmed';
    assert.throws(()=>validate(late,stored,actor,scope),/ended/);
    const decline=draft(stored,actor);
    decline.bookings[0].status='Declined';
    validate(decline,stored,actor,scope);
  }
});
