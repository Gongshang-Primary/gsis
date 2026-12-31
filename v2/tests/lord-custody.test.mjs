import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCustody } from '../server/lord-custody.mjs';
import { handoffInput } from '../server/lord-adhoc.mjs';
import { outstandingItems } from '../public/suite-lord.js';
import { photoJobs } from '../server/lord-outbox.mjs';

const operator = { email: 'teacher@example.test' };
const booking = () => ({
  id: crypto.randomUUID(), status: 'Booked', requested: 5, styluses: true, headphones: true,
  items: [{ id: 'one', name: 'One', capacity: 5, out: 0, returned: 0 }],
});
const collect = { action: 'collect', one: 4, accessories: { styluses: 3, headphones: 1 } };
const back = { ...collect, action: 'return', correctTrolleyDeclaration: true, sameOrientationDeclaration: true };
const record = (b, cmd) => applyCustody(cmd,b,[b],operator);
const jpeg = Buffer.from([255,216,255,192,0,11,8,0,1,0,1,1,1,17,0,255,218,0,8,1,1,0,0,63,0,0,255,217]).toString('base64');

test('booked accessory counts must be explicit and cannot exceed devices collected', () => {
  const b = booking();
  const before = structuredClone(b);
  for (const accessories of [{}, { styluses: 5, headphones: 1 }, { styluses: true, headphones: 0 },
    { styluses: 1, headphones: -1 }, { styluses: 2, headphones: 1, other: 1 }]) {
    assert.throws(() => record(b, { ...collect, accessories }));
    assert.deepEqual(structuredClone(b),before);
  }
  b.styluses = false;
  assert.throws(() => record(b, collect));
  record(b, { ...collect, accessories: { headphones: 0 } });
  assert.equal(b.status,'Collected');
});

test('both orientation checks and notes for partial or damaged returns are mandatory', () => {
  const b = booking();
  record(b, collect);
  const before = structuredClone(b);
  for (const extra of [{ correctTrolleyDeclaration: false }, { sameOrientationDeclaration: 'true' },
    { issue: true }, { one: 3 }, { accessories: { styluses: 3, headphones: 0 } },
    { issue: true, issueNotes: ' ' }]) {
    assert.throws(() => record(b, { ...back, ...extra }));
    assert.deepEqual(structuredClone(b),before);
  }
  record(b, { ...back, comments: 'Left at office', accessories: { styluses: 2, headphones: 1 }, issueNotes: 'Missing stylus' });
  assert.equal(b.issue,true);
  assert.equal(b.status,'Collected');
  assert.equal(b.custody[1].comments,'Left at office');
  assert.equal(b.accessories.styluses.returned,2);
  record(b,{ ...back, one: 0, accessories: { styluses: 1 } });
  assert.equal(b.status,'Returned');
  assert.equal(b.accessories.styluses.returned,3);
  assert.equal(b.issueNotes,'Missing stylus');
});

test('loan views retain the accessory balance after all devices have been returned', () => {
  const b = booking();
  record(b, collect);
  assert.deepEqual(outstandingItems(b), ['One × 4', 'Styluses × 3', 'Headphones × 1']);
  record(b, { ...back, accessories: { styluses: 2, headphones: 1 }, issueNotes: 'One stylus pending' });
  assert.equal(b.status, 'Collected');
  assert.deepEqual(outstandingItems(b), ['Styluses × 1']);
  record(b, { ...back, one: 0, accessories: { styluses: 1 } });
  assert.deepEqual(outstandingItems(b), []);
  assert.deepEqual(outstandingItems({status: 'Collected'}), []);
});

test('accessory proof slots are mandatory and no image bytes are written to booking state', async () => {
  const b = booking();
  const proofs = ['one','styluses','headphones'].map(slot => ({ slot, jpeg }));
  record(b, { ...collect, proofs });
  const event = { at: new Date().toISOString(), id: crypto.randomUUID() };
  await assert.rejects(photoJobs({ ...collect, proofs: proofs.slice(0,2) }, b, event));
  assert.equal((await photoJobs({ ...collect, proofs }, b, event)).length,3);
  const missing = { ...back, one: 0, issueNotes: 'Cart missing' };
  record(b,missing);
  await assert.rejects(photoJobs({ ...missing, proofs: proofs.slice(1) }, b, event));
  assert.equal((await photoJobs({ ...missing, proofs }, b, event)).length,3);
  assert.ok(!JSON.stringify(b).includes(jpeg));
});

test('collector input cannot override the school duty agreement', () => {
  const input = { name:'Relief',mobile:'65123456',ref:crypto.randomUUID(),action:'collect' };
  for (const remindMe of [undefined, false, 'true', 1]) assert.ok(!handoffInput({ ...input, remindMe }).remindMe);
  assert.deepEqual(handoffInput({ ...input,remindMe:true }), handoffInput(input));
  assert.ok(!handoffInput({ ...input,remindMe:true, action:'return' }).remindMe);
});
