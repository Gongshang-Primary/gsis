import { test } from 'node:test';
import assert from 'node:assert/strict';
import { venueNotices } from '../server/wa-venues.mjs';
const contacts = ['User', 'Reviewer'].map((name, i) => ({
  id: name,
  name,
  email: name.toLowerCase() + '@gsps.edu.sg',
  mobile: '8000000' + i,
}));
const booking = {
  id: 'venue_1',
  room: 'hall',
  date: '2027-01-06',
  from: '09:00',
  to: '10:30',
  owner: contacts[0].email,
  status: 'Pending',
  kind: 'Booking',
  size: 50,
  purpose: 'Sensitive reason',
};
const data = (b) => ({
  rooms: [{ id: 'hall', unit: 'A2-01', name: 'Hall', special: true, owners: [contacts[1].email] }],
  bookings: [b],
});
const now = Date.parse('2027-01-04T06:45:00+08:00');
const opts = {
  now,
  revision: 1,
  contacts,
  members: contacts.map(({ email }, i) => ({ email, role: i === 2 ? 'admin' : 'power' })),
};
test('Pending venue notices require current membership and ownership of this room', () => {
  const current = data(booking);
  const room = current.rooms[0];
  const recipients = (options = {}) =>
    venueNotices({ ...opts, data: current, ...options }).map(j => j.recipient.id);
  current.rooms.push({ id: 'other', special: true, owners: [contacts[1].email] });
  room.owners = [];
  assert.deepEqual(recipients(), ['User']);
  room.owners = [contacts[1].email, contacts[0].email];
  assert.deepEqual(recipients(), ['User', 'Reviewer']);
  assert.deepEqual(recipients({ members: opts.members.slice(2) }), ['User']);
  assert.deepEqual(recipients({ contacts: contacts.map(c => c.id === 'Reviewer' ? {...c, active:false} : c) }),
    ['User']);
  room.special = false;
  assert.deepEqual(recipients(), ['User', 'Reviewer']);
});
test('Booking and pending amendments go to the holder, assigned owner only once', () => {
  const args = { ...opts, data: data(booking) },
    jobs = venueNotices(args);
  assert.deepEqual(
    jobs.map((j) => j.recipient.id),
    ['User', 'Reviewer'],
  );
  assert.equal(new Set(jobs.map((j) => j.key)).size, 2);
  assert.deepEqual(venueNotices(args), jobs);
  assert.equal(venueNotices({ ...args, previous: args.data }).length, 0);
  assert.deepEqual(Object.keys(jobs[0].fields), [
    'recipient_name',
    'event',
    'venue',
    'date',
    'status',
    'manage_url',
  ]);
  assert.equal(jobs[0].fields.venue, 'A2-01');
  assert.equal(jobs[0].fields.event, 'booked');
  assert.equal(jobs[1].templateKey, 'venue_approval');
  assert.deepEqual(jobs[1].fields, {requester:'User',venue:'A2-01 · Hall',day:'6 Jan 2027 (Wed)',
    start:'P4 09:00',end:'P6 10:30',booking_suffix:'venue_1'});
  assert.equal(jobs[0].bookingId, booking.id);
  assert.doesNotMatch(JSON.stringify(jobs), /Sensitive/);
  const edits = venueNotices({
    ...args,
    previous: args.data,
    data: data({ ...booking, size: 47 }),
    revision: 2,
  });
  assert.equal(edits.length, 2);
  assert.equal(edits[0].fields.event, 'amended');
  assert.notEqual(edits[0].key, jobs[0].key);
});
test('Decisions and cancellations go only to the current owner. No timetable, closure, stale or ambiguous notices.', () => {
  for (const status of ['Confirmed', 'Cancelled', 'Declined']) {
    const jobs = venueNotices({ ...opts, previous: data(booking), data: data({ ...booking, status }) });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].fields.event, status.toLowerCase());
    assert.equal(jobs[0].recipient.name, 'User');
  }
  for (const kind of ['Timetable', 'Closure'])
    assert.deepEqual(venueNotices({ ...opts, data: data({ ...booking, kind }) }), []);
  const missing = [];
  const details = {
    ...opts,
    data: data({ ...booking, status: 'Confirmed' }),
    onBlocked: (r) => missing.push(r),
  };
  assert.equal(venueNotices({ ...details, now: Date.parse('2027-01-06T10:30:00+08:00') }).length, 0);
  assert.equal(venueNotices({ ...details, contacts: [...contacts, contacts[0]] }).length, 0);
  assert.equal(missing.length, 2);
});

test('Only new current owners get approval notices when a pending special room changes hands', () => {
  const next = { id:'New', name:'New', email:'new@gsps.edu.sg', mobile:'80000003' };
  const previous = data(booking);
  const updated = structuredClone(previous);
  updated.rooms[0].owners.push(next.email, 'revoked@gsps.edu.sg');
  const approvals = [];
  const run = (options = {}) => venueNotices({
    ...opts, revision:2, contacts:[...contacts,next], members:[...opts.members,{email:next.email,role:'power'}],
    previous, data:updated, onApproval:(b,address)=>approvals.push(address), ...options,
  });
  assert.deepEqual(run().map(job=>[job.templateKey,job.recipient.email]), [['venue_approval',next.email]]);
  assert.deepEqual(approvals,[next.email]);
  assert.deepEqual(run({previous:updated}),[]);
  assert.deepEqual(run({now:Date.parse('2027-01-07')}),[]);
  updated.rooms[0].owners = [next.email];
  assert.deepEqual(run().map(job=>job.recipient.email),[next.email]);
  updated.rooms[0].owners = [];
  assert.deepEqual(run(),[]);
  updated.rooms[0].owners = [next.email];
  updated.rooms[0].special = false;
  assert.deepEqual(run().map(job=>job.recipient.email),[next.email]);
  updated.rooms[0].special = true;
  for (const status of ['Confirmed','Cancelled','Declined']) {
    const approved={...booking,status};
    assert.deepEqual(run({previous:data(approved),data:{...updated,bookings:[approved]}}),[]);
  }
  assert.deepEqual(approvals,[next.email,next.email,next.email]);
});

test('Confirm and notify targets each current owner once on creation or amendment only',()=>{
  const fresh=data({...booking,status:'Confirmed'});
  Object.assign(fresh.rooms[0],{special:false,restricted:false,owners:[contacts[0].email,contacts[1].email]});
  const run=(previous={},options={})=>venueNotices({...opts,data:fresh,previous,...options});
  const jobs=run();
  assert.deepEqual(jobs.map(j=>[j.templateKey,j.recipient.id]),[['venue_booking','User'],['venue_owner','Reviewer']]);
  assert.equal(jobs[1].ruleKey,'venue_booking');
  assert.doesNotMatch(JSON.stringify(jobs[1].fields),/Sensitive|@gsps|800000/);
  assert.equal(jobs[1].fields.booking_suffix,booking.id);
  assert.deepEqual(run(fresh),[]);
  assert.deepEqual(run({}, {members:[]}).map(j=>j.templateKey),['venue_booking']);
  assert.deepEqual(run(data(booking)).map(j=>j.templateKey),['venue_booking']);
  const before=structuredClone(fresh);
  fresh.bookings[0].from='08:00';
  assert.deepEqual(run(before).map(j=>j.templateKey),['venue_booking','venue_owner']);
  fresh.rooms[0].owners=[];
  assert.deepEqual(run().map(j=>j.templateKey),['venue_booking']);
});

test('Only cancellation from confirmed due to a recorded timetable change gets the dedicated notice',()=>{
  const cancelled=data({...booking,status:'Cancelled',timetableConflict:'baseline'});
  const previous=data({...booking,status:'Confirmed'});
  const run=(prior=previous)=>venueNotices({...opts,data:cancelled,previous:prior}).map(j=>j.templateKey);
  assert.deepEqual(run(),['venue_cancellation']);
  assert.deepEqual(run(data(booking)),['venue_booking']);
  assert.deepEqual(run(cancelled),[]);
  delete cancelled.bookings[0].timetableConflict;
  assert.deepEqual(run(),['venue_booking']);
});
