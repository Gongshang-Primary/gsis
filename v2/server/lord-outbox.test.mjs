import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { equipmentRequest } from './equipment-db.mjs';
import { relay, photoJobs } from './lord-outbox.mjs';

const jpeg =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AZn//2Q==';
const admin = { email: 'admin@gsps.edu.sg', role: 'admin' };
const user = { email: 'test@gsps.edu.sg', role: 'user' };
async function fixture(t, enabled = true) {
  const mf = new Miniflare(
    convertV4MiniflareOptions({ modules: true, script: 'export default {}', d1Databases: ['EQUIPMENT'] }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database('EQUIPMENT');
  const local = new DatabaseSync(':memory:');
  t.after(() => local.close());
  local.exec(
    'CREATE TABLE publications(data TEXT); CREATE TABLE suite_documents(module TEXT,data TEXT,revision INTEGER); CREATE TABLE contact_profiles(staff TEXT,data TEXT);',
  );
  local
    .prepare('INSERT INTO contact_profiles VALUES(?,?)')
    .run(
      'test',
      JSON.stringify({
        directoryName: 'Test',
        email: user.email,
        ces: 'other@schools.gov.sg',
        mobile: '80000000',
      }),
    );
  const school = {
    env: { EQUIPMENT: db, LORD_SCRIPT_AUDIENCE: 'test', LORD_SCRIPT_EMAIL: enabled ? 'fixture-relay@gsps.edu.sg' : '' },
    suite: { role: (_, email) => (email === admin.email ? 'admin' : 'user') },
    sql: { exec: (q, ...args) => local.prepare(q).all(...args) },
  };
  const read = (who = user, app = 'lord') => equipmentRequest(school, app, 'state', who);
  const save = (revision, data, who = user) =>
    equipmentRequest(school, who === admin ? 'overlord' : 'lord', 'save', who, {
      expectedActor: who.email,
      revision,
      data,
    });
  const claim = async () => (await relay(db, { op: 'claim' })).job;
  const ack = (id, status = 'done', fileId) => relay(db, { op: 'ack', id, status, fileId });
  assert.equal(await claim(), null);
  const inv = await save(
    0,
    { action: 'item', name: 'Test Tablet', capacity: 5, enabled: true, buffer: 0 },
    admin,
  );
  const item = inv.data.items[0].id;
  const booking = {
    action: 'book',
    item,
    date: '2027-01-06',
    from: '08:00',
    to: '09:00',
    requested: 3,
    notes: 'Private note',
  };
  return { db, read, save, claim, ack, item, booking };
}

test('LORD queues one copy per address, suppresses duplicate saves and drops completed payloads', async (t) => {
  const { db, read, save, claim, ack, item, booking } = await fixture(t);
  assert.equal((await read()).proofEnabled, true);
  const race = await Promise.allSettled([save(1, booking), save(1, booking)]);
  assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1);
  const booked = (await read()).data.bookings[0];
  assert.equal(booked.notice.email, 'Queued');
  const [a, b, c] = await Promise.all([claim(), claim(), claim()]);
  const mail = [a, b, c].filter(Boolean);
  assert.equal(mail.length, 2);
  assert.deepEqual(mail.map((m) => m.to).sort(), ['other@schools.gov.sg', user.email]);
  assert.ok(mail.every((m) => m.type === 'mail' && m.text.includes('Private note')));
  await ack(mail[0].id);
  await ack(mail[0].id);
  assert.equal((await read()).data.bookings[0].notice.email, 'Queued');
  await ack(mail[1].id);
  assert.equal((await read()).data.bookings[0].notice.email, 'Sent');
  await assert.rejects(ack(mail[1].id, 'review'), /conflicting/);
  const id = booked.id;
  const collect = { action: 'collect', id, [item]: 2 };
  await assert.rejects(save(2, collect), /photo/);
  assert.equal((await read()).revision, 2);
  const proof = { slot: item, jpeg };
  const saved = await save(2, { ...collect, proofs: [proof] });
  assert.equal(saved.data.bookings[0].proofStatus, 'Pending');
  const photo = await claim();
  assert.equal(photo.type, 'photo');
  assert.equal(photo.jpeg, jpeg);
  assert.match(photo.session, /^LORD-[A-F0-9]{12}$/);
  assert.ok(photo.filename.startsWith(photo.session + '_loan_1_Test_Tablet_'));
  assert.equal(photo.sha256, createHash('sha256').update(Buffer.from(jpeg, 'base64')).digest('hex'));
  await assert.rejects(ack(photo.id), /incomplete/);
  await ack(photo.id, 'done', 'fixture_file');
  assert.equal((await read()).data.bookings[0].proofStatus, 'Stored');
  for (const state of [
    saved,
    await read(),
    await read({ email: 'second@gsps.edu.sg', role: 'user' }),
    await read({ email: '', role: 'user' }, 'starlord'),
  ]) {
    assert.doesNotMatch(JSON.stringify(state), /fixture_file|jpeg|sha256|other@schools|80000000|\/9j\/4AAQ/);
  }
  assert.equal(
    (await db.prepare('SELECT count(*) n FROM lord_outbox WHERE payload IS NOT NULL').first()).n,
    0,
  );
  const partial = { action: 'return', id, [item]: 1, proofs: [proof],
    correctTrolleyDeclaration: true, sameOrientationDeclaration: true };
  await assert.rejects(save(3, partial), /issue|mismatch/);
  await save(3, { ...partial, issue: true, issueNotes: 'One device pending.' });
  const returned = await claim();
  assert.equal(returned.session, photo.session);
  assert.match(returned.filename, /_return_1_/);
  await ack(returned.id, 'review');
  assert.equal((await read()).data.bookings[0].proofStatus, 'Review');
  assert.equal(await claim(), null);
});
test('LORD cancellation discards queued mail. Abandoned claims enter review without redelivery', async (t) => {
  const { db, read, save, claim, ack, booking } = await fixture(t);
  const id = (await save(1, booking)).data.bookings[0].id;
  const cancel = await save(2, { action: 'cancel', id });
  assert.equal(cancel.data.bookings[0].notice.email, 'Cancelled');
  assert.equal((await read()).data.bookings[0].notice.email, 'Cancelled');
  assert.equal(await claim(), null);
  assert.equal(
    (
      await db
        .prepare("SELECT count(*) n FROM lord_outbox WHERE status='cancelled' AND payload IS NULL")
        .first()
    ).n,
    2,
  );
  await save(3, booking);
  const claimed = await claim();
  await db.prepare("UPDATE lord_outbox SET claimed=0 WHERE status='claimed'").run();
  await ack((await claim()).id);
  assert.equal(await claim(), null);
  await assert.rejects(ack(claimed.id), /conflicting/);
  assert.equal((await read()).data.bookings[1].notice.email, 'Review');
});
test('LORD disabled configuration makes no jobs and accepts regular collection', async (t) => {
  const { read, save, claim, booking, item } = await fixture(t, false);
  assert.equal((await read()).proofEnabled, false);
  const id = (await save(1, booking)).data.bookings[0].id;
  await save(2, { action: 'collect', id, [item]: 1 });
  assert.equal(await claim(), null);
});
test('LORD verifies individual JPEG slots, payload size and group count', async () => {
  const b = {
    id: crypto.randomUUID(),
    items: [
      { name: 'One', id: 'a' },
      { name: 'Two', id: 'b' },
    ],
  };
  const event = { id: crypto.randomUUID(), at: new Date().toISOString() };
  const validate = (proofs) => photoJobs({ action: 'collect', a: 1, b: 1, proofs }, b, event);
  const first = { slot: 'a', jpeg };
  await assert.rejects(validate([first, first]), /group/);
  for (const invalid of ['YWJj', '/9j//9k=', jpeg + ' ', 'A'.repeat(409604)])
    await assert.rejects(validate([first, { slot: 'b', jpeg: invalid }]), /JPEG/);
  const items = Array.from({ length: 23 }, (_, i) => ({ id: 'i' + i, name: 'Number ' + i }));
  await assert.rejects(
    photoJobs(
      {
        ...Object.fromEntries(items.map((i) => [i.id, 1])),
        proofs: items.map((i) => ({ slot: i.id, jpeg })),
      },
      { ...b, items },
      event,
    ),
    /up to 22/,
  );
});
