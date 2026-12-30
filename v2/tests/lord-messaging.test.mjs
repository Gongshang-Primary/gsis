import test from 'node:test';
import assert from 'node:assert/strict';
import { lordMessages, lordTemplateReady, lordButtonSuffix } from '../server/lord-messaging.mjs';
import { snapshotTemplates, renderTemplate, mergeTemplates } from '../server/wa-catalog.mjs';

const start = Date.parse('2027-01-04T08:00:00+08:00');
const minute = 60000;
const end = start + 60 * minute;
const contacts = ['owner', 'collector', 'admin', 'power'].map((name, i) => ({
  name, email: name + '@gsps.edu.sg', mobile: '8000000' + i, id: 'staff' + i,
}));
const [owner, collector, admin, power] = contacts;
const booked = {
  id: 'booking-1', owner: owner.email, createdAt: new Date(start - 10 * minute).toISOString(),
  notifyV2: { whatsapp: true, telegram: true }, name: 'Cart A', requested: 25,
  className: '3R', subject: 'Science', notes: 'Do not share', date: '2027-01-04',
  from: '08:00', to: '09:00', status: 'Booked',
};
const collected = {
  ...booked, status: 'Collected', collectedAt: new Date(start).toISOString(),
  collectedBy: collector.email, items: [{ out: 24, returned: 8 }, { out: 1, returned: 1 }],
};
function plan(booking, now, options = {}) {
  return lordMessages({
    booking, contacts, now, admins: [{ ...admin, role: 'admin' }, admin.email, { ...power, role: 'power' }],
    schoolAgreement: true, teacherEnabled: true, followupsApproved: true, ...options,
  });
}
const kinds = (...args) => plan(...args).map((job) => job.kind).sort();

test('new bookings only, independent gates and no synthetic closure or stale reminders', () => {
  for (const status of ['Cancelled', 'Returned', 'Deleted']) {
    assert.deepEqual(plan({ ...collected, status }, end + 31 * minute), []);
  }
  assert.deepEqual(plan({ ...collected, notifyV2: undefined }, end + 31 * minute), []);
  assert.deepEqual(plan(booked, start, { schoolAgreement: false }), []);
  assert.deepEqual(plan(booked, start, { teacherEnabled: false }), []);
  assert.deepEqual(plan(booked, start - 11 * minute), []);
  assert.deepEqual(plan({ ...collected, items: [{ out: 2, returned: 2 }] }, end + 31 * minute), []);
  assert.ok(plan(collected, end + 86400000).every((j) => j.kind === 'overdue'));
});

test('teacher windows use Singapore time, approved followups and current custody', () => {
  assert.deepEqual(kinds(booked, start - 5 * minute - 1), ['bookingSuccess']);
  assert.deepEqual(kinds(booked, start - 5 * minute), ['bookingSuccess', 'collectReminder']);
  assert.deepEqual(kinds(booked, start), ['bookingSuccess']);
  assert.deepEqual(kinds(booked, start + 30 * minute), ['bookingSuccess', 'collectionFollowup']);
  assert.deepEqual(kinds(booked, start + 30 * minute, { followupsApproved: false }), ['bookingSuccess']);
  assert.deepEqual(kinds(booked, end), []);
  assert.deepEqual(kinds(collected, end - 5 * minute), ['bookingSuccess', 'returnReminder']);
  assert.deepEqual(kinds(collected, end), []);
  const [follow] = plan(collected, end + 30 * minute);
  assert.equal(follow.kind, 'returnFollowup');
  // Only the owner can make a missing-photo declaration. Return reminders
  // remain addressed to the collector, including for delegated custody.
  assert.equal(follow.to, '65' + owner.mobile);
  assert.equal(follow.fields.recipient_name, owner.name);
  assert.equal(plan(collected,end-minute).find(j=>j.kind==='returnReminder').to,'65'+collector.mobile);
  assert.equal(follow.expiresAt, end + 86400000);
  assert.deepEqual(kinds(collected, end + 30 * minute, { followupsApproved: false }), []);
  const older = { ...booked, createdAt: new Date(start - 86400000).toISOString() };
  assert.deepEqual(kinds(older, start), []);
});

test('overdue administrator channels use different verified contact links and stable keys', () => {
  const now = end + 30 * minute + 1;
  const jobs = plan(collected, now, { teacherEnabled: false });
  assert.equal(jobs.length, 2);
  const wa = jobs.find((job) => job.channel === 'whatsapp');
  const tg = jobs.find((job) => job.channel === 'telegram');
  assert.equal(wa.to, '65' + admin.mobile);
  assert.equal(wa.fields.contact_url, 'https://wa.me/65' + owner.mobile);
  assert.equal(String(wa.fields.devices_out), '16');
  assert.match(tg.text, /https:\/\/wa.me\/6580000001/);
  assert.ok(!tg.text.includes(collected.notes));
  assert.deepEqual(plan(collected, now + minute, { teacherEnabled: false }).map((job) => job.key),
    jobs.map((job) => job.key));
  assert.deepEqual(plan(collected, now, { schoolAgreement: false }).map((j) => j.channel), ['telegram']);
  assert.deepEqual(plan(collected, now, { admins: [], teacherEnabled: false }).map((j) => j.channel), ['telegram']);
});

test('inactive, duplicate and missing mobiles cannot be used as teacher destinations', () => {
  for (const rows of [
    [], [{ ...owner, active: 'N' }], [{ ...owner, mobile: '' }],
    [owner, { ...admin, mobile: owner.mobile }], [owner, { ...owner, mobile: admin.mobile }],
  ]) assert.deepEqual(plan(booked, start, { contacts: rows }), []);
});

test('all eligible WhatsApp jobs render only exact approved contracts with correct button fields', () => {
  const jobs = [
    ...plan(booked, start - minute), ...plan(booked, start + 31 * minute),
    ...plan(collected, end - minute), ...plan(collected, end + 31 * minute),
  ].filter((j) => j.channel === 'whatsapp');
  const flows = {
    bookingSuccess: 'view', collectReminder: 'collect', returnReminder: 'return',
    collectionFollowup: 'collection-response', returnFollowup: 'return-response',
  };
  assert.equal(new Set(jobs.map((j) => j.kind)).size, 6);
  for (const job of jobs) {
    const template = snapshotTemplates.find((t) => lordTemplateReady(t, job.kind));
    assert.equal(template.key, job.templateKey);
    const payload = renderTemplate(template, job.fields);
    assert.equal(lordTemplateReady({ ...template, status: 'REJECTED' }, job.kind), false);
    const changed = structuredClone(template);
    changed.components[0].text += ' extra';
    assert.equal(lordTemplateReady(mergeTemplates([changed]).find((t) => t.key === job.templateKey), job.kind), false);
    if (job.kind === 'overdue') {
      assert.equal(payload.components.length, 1);
      assert.equal(payload.components[0].parameters.length, 9);
    } else {
      const suffix = payload.components[1].parameters[0].text;
      assert.equal(suffix, '?v2=1&bookingId=booking-1&flow=' + flows[job.kind]);
      assert.equal(payload.components[1].index, '0');
      assert.equal(payload.components[1].sub_type, 'url');
    }
  }
  assert.equal(lordButtonSuffix('a&b', 'bookingSuccess'), '?v2=1&bookingId=a%26b&flow=view');
  assert.equal(lordTemplateReady(null, 'bookingSuccess'), false);
});

test('an accessory balance still triggers overdue escalation',()=>{
  const jobs=plan({...collected,items:[{out:1,returned:1}],accessories:{headphones:{out:3,returned:1}}},end+31*minute);
  assert.match(jobs.find(j=>j.channel==='telegram').text,/Accessories out: 2/);
  assert.ok(jobs.some(j=>j.kind==='overdue' && j.channel==='whatsapp'));
});
