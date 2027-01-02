import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, date, tomorrow, sample, alias } from './adhoc-contact-fixture.mjs';

const refused = (e) => e.status === 403;
const problem = (e) => [400, 403, 409, 422].includes(e.status);
const stale = (e) => e.status === 409;
const verifyPrivacy = (value) =>
  assert.doesNotMatch(
    JSON.stringify(value),
    /8911|@|mobile|BasicName|directoryId|contact_receipts|directoryRole|support aide/i,
  );
for (const who of ['teacher', 'duty', 'admin'])
  test(
    'Create by ' +
      who +
      ' on a duty date gives private inactive identity but no assignment, appointment or R',
    (t) => {
      const f = setup(t),
        before = f.read(),
        revision = f.rev();
      const view = f.choices(who);
      assert.deepEqual(view.source, f.source());
      assert.ok('edition' in view);
      const body = f.payload(view);
      const result = f.call(body, who);
      verifyPrivacy(result);
      const { id, name } = result.created;
      assert.deepEqual(result.created, { id, name: 'Opal Fern (SRE)', status: 'Inactive' });
      assert.deepEqual(
        result.people.find((r) => r.id === id),
        result.created,
      );
      assert.deepEqual(
        f.choices(who).people.find((p) => p.id === id),
        result.created,
      );
      const p = f.profile(id);
      assert.equal(p.directoryName, name);
      assert.equal(p.directoryStatus, 'Inactive');
      assert.equal(p.directoryBasicName, 'Opal Fern');
      assert.equal(p.directoryEmployment, 'SRE');
      assert.equal(p.mobile, '89111137');
      assert.equal(p.email, '');
      assert.ok(p.directoryId);
      assert.deepEqual(f.read(), before);
      assert.equal(f.rev(), revision);
      assert.equal(
        f.state().adHocContacts.some((c) => c.id === id),
        false,
      );
      assert.equal(
        f.state().quotaInputs.staff.some((c) => c.id === id),
        false,
      );
      assert.ok(!JSON.stringify(f.state('outsider')).includes(name));
      assert.deepEqual(f.source(), result.source);
      assert.equal(f.receipt().length, 1);
      assert.equal(f.receipt()[0].actor, alias(who));
      assert.equal(f.receipt()[0].id, body.provisional.requestId);
      assert.deepEqual(JSON.parse(f.receipt()[0].affected), [id]);
    },
  );
test('Ordinary user with current duty has date access. Unrelated power and ordinary accounts do not', (t) => {
  const f = setup(t),
    view = f.choices('teacher');
  assert.ok(view.people);
  assert.throws(() => f.choices('manager'), refused);
  assert.throws(() => f.choices('outsider'), refused);
  assert.throws(() => f.choices('duty', tomorrow), refused);
  assert.ok(f.choices('manager', tomorrow).people);
  assert.throws(() => f.call(f.payload(view), 'manager'), refused);
  assert.throws(() => f.call({ ...f.payload(view), expectedActor: alias('admin') }), refused);
  assert.throws(() => f.choices('admin', '2027-01-31'), problem);
  assert.deepEqual(f.receipt(), []);
});
test('Names and status only in choices. Eligible inactive and active retained. Hidden roles and duplicates omitted', (t) => {
  const f = setup(t),
    a = f.add('Linden (SRE)', 'SRE', '89111221');
  const b = f.add('Cobalt', 'EO', '89111222', { directoryStatus: 'Active' });
  const hidden = ['Acting AM (ICT)', 'SENO', 'MK', 'OSO', 'Support Staff', 'Librarian', 'SAT', 'SL'].map(
    (directoryRole, i) => f.add('Support aide ' + i, 'SRE', '8911123' + i, { directoryRole }),
  );
  const dup1 = f.add('Duplicate One', 'SRE', '89111241');
  const dup2 = f.add('Duplicate Two', 'SRE', '+65 8911 1241', { directoryStatus: 'Active' });
  const x = f.choices('teacher');
  verifyPrivacy(x);
  for (const p of [...hidden, dup1, dup2]) assert.ok(!x.people.some((r) => r.id === p.id));
  assert.deepEqual(
    x.people.find((p) => p.id === a.id),
    { ...a, status: 'Inactive' },
  );
  assert.deepEqual(
    x.people.find((p) => p.id === b.id),
    { ...b, status: 'Active' },
  );
});
test('Lost creation response with identical actor, identity and date replays one contact and receipt', (t) => {
  const f = setup(t),
    body = f.payload(f.choices());
  const { created } = f.call(body);
  const source = f.source();
  assert.deepEqual(f.call(body).created, created);
  assert.deepEqual(f.source(), source);
  assert.throws(() => f.call({ ...body, provisional: { ...body.provisional, name: 'Another name' } }), stale);
  assert.throws(() => f.call({ ...body, provisional: { ...body.provisional, mobile: '89111202' } }), stale);
  assert.throws(() => f.call(body, 'admin'), stale);
  assert.throws(() => f.call({ ...body, date: tomorrow }, 'admin'), stale);
  assert.equal(f.receipt().length, 1);
  assert.equal(
    f.sql.exec("SELECT COUNT(*) n FROM contact_profiles WHERE json_extract(data,'$.mobile')='89111137'")[0].n,
    1,
  );
});
test('Fresh review mandatory after directory change. Known number under hidden support identity never creates a duplicate', (t) => {
  const f = setup(t),
    body = f.payload(f.choices()),
    before = f.read();
  f.add('Support aide', 'OSO', '89111137');
  assert.throws(() => f.call(body), stale);
  const fresh = f.choices();
  for (const patch of [
    { confirmDistinct: true },
    { name: 'Ｓｕｐｐｏｒｔ   aide', mobile: '89991123', confirmDistinct: true },
  ]) {
    assert.throws(
      () => f.call(f.payload(fresh, { ...sample(), ...patch })),
      (e) => {
        assert.ok(problem(e));
        verifyPrivacy({ message: e.message.replace(/mobile/gi, 'identifier') });
        return true;
      },
    );
  }
  assert.deepEqual(f.receipt(), []);
  assert.deepEqual(f.read(), before);
});
test('A similar basic name needs deliberate confirmation before creation', (t) => {
  const f = setup(t);
  f.add('Opal Ferne (SRE)', 'SRE', '89111249');
  const body = f.payload(f.choices());
  assert.throws(() => f.call(body), /similar|different person|confirm/i);
  assert.deepEqual(f.receipt(), []);
  body.provisional.confirmDistinct = true;
  const result = f.call(body);
  assert.equal(result.created.name, 'Opal Fern (SRE)');
  assert.equal(f.receipt().length, 1);
});
test('Reject nonteaching modifier, invalid Singapore number and changed directory edition before any private write', (t) => {
  const f = setup(t),
    view = f.choices();
  for (const patch of [
    { modifier: 'OSO' },
    { modifier: 'Support' },
    { modifier: 'MK' },
    { modifier: 'Acting AM' },
    { mobile: '61234567' },
  ]) {
    assert.throws(() => f.call(f.payload(view, { ...sample(), ...patch })), problem, JSON.stringify(patch));
    assert.deepEqual(f.receipt(), []);
  }
  f.sql.exec('INSERT INTO publications VALUES(?)', JSON.stringify({ teachers: [] }));
  assert.throws(() => f.call(f.payload(view)), stale);
  assert.deepEqual(f.receipt(), []);
});
test('Activation is separate. After fresh review a duty manager can use exactly P2 today, no change to global status or tomorrow', (t) => {
  const f = setup(t);
  const { created } = f.call(f.payload(f.choices('teacher')), 'teacher');
  const fresh = f.choices('duty'),
    selected = fresh.people.find((p) => p.id === created.id);
  assert.deepEqual(selected, created);
  const source = f.source();
  const ctx = f.state('duty');
  ctx.data.days[date].staff.push(f.row(selected));
  f.save(ctx, 'duty', f.review(selected, fresh));
  assert.deepEqual(f.source(), source);
  assert.equal(f.profile(created.id).directoryStatus, 'Inactive');
  assert.equal(
    f.read().days[tomorrow].staff.some((s) => s.id === created.id),
    false,
  );
  assert.equal(
    f.state().quotaInputs.staff.some((s) => s.id === created.id),
    false,
  );
  assert.throws(() => f.assign(created, 3), /available|eligible/i);
  f.assign(created);
  assert.deepEqual(
    f.read().days[date].assignments.map((r) => r.staffId),
    [created.id],
  );
  assert.equal(f.receipt().length, 1);
});
test('Role change between review and activating a new contact must not save a stale selection', (t) => {
  const f = setup(t),
    p = f.add('Linden (SRE)', 'SRE', '89111221');
  const choices = f.choices(),
    reviewed = choices.people.find((c) => c.id === p.id);
  assert.ok(reviewed);
  const before = f.read(),
    ctx = f.state('duty');
  ctx.data.days[date].staff.push(f.row(reviewed));
  f.change(p.id, { directoryRole: 'Support' });
  assert.throws(
    () => f.save(ctx, 'duty', f.review(reviewed, choices)),
    /verify|contact|reload|refresh|eligible|review|changed/i,
  );
  assert.deepEqual(f.read(), before);
});
test('Unrelated power cannot activate a reviewed identity even with the correct contact review', (t) => {
  const f = setup(t),
    p = f.add('Linden (SRE)', 'SRE', '89111221');
  const view = f.choices('teacher'),
    review = f.review(p, view);
  const before = f.read(),
    ctx = f.state('teacher');
  ctx.data.days[date].staff.push(f.row(p));
  assert.throws(() => f.save(ctx, 'manager', review), /date|duty|roster|access|permission|scope|review/i);
  assert.deepEqual(f.read(), before);
  f.save(ctx, 'teacher', review);
  assert.ok(f.read().days[date].staff.some((s) => s.id === p.id));
});
test('A review for one date and person cannot activate another one', (t) => {
  const f = setup(t),
    p = f.add('Linden (SRE)', 'SRE', '89111221');
  const other = f.add('Hexagon', 'SRE', '89111222'),
    view = f.choices();
  const before = f.read(),
    ctx = f.state();
  ctx.data.days[date].staff.push(f.row(p));
  for (const bad of [f.review(other, view), f.review(p, view, tomorrow)]) {
    assert.throws(() => f.save(ctx, 'duty', bad), problem);
    assert.deepEqual(f.read(), before);
  }
});
test('A reviewed person becoming differently named must not be activated under the old label by a legacy client', (t) => {
  const f = setup(t),
    p = f.add('Linden (SRE)', 'SRE', '89111221', { directoryStatus: 'Active' });
  const ctx = f.state();
  assert.deepEqual(
    ctx.adHocContacts.find((c) => c.id === p.id),
    p,
  );
  const before = f.read();
  ctx.data.days[date].staff.push(f.row(p));
  f.change(p.id, { directoryName: 'New Linden (SRE)' });
  assert.throws(() => f.save(ctx), /contact|reload|refresh|eligible|review|name|changed/i);
  assert.deepEqual(f.read(), before);
});
test('Loss of eligibility does not erase a recorded teacher or interfere with an unrelated change', (t) => {
  const f = setup(t),
    p = f.add('Linden (SRE)', 'SRE', '89111221');
  const view = f.choices();
  const ctx = f.state();
  ctx.data.days[date].staff.push(f.row(p));
  f.save(ctx, 'duty', f.review(p, view));
  f.change(p.id, { directoryName: 'New Linden (SRE)', directoryRole: 'SENO' });
  const prior = f.read().days[date].staff.find((s) => s.id === p.id);
  const other = f.state('admin');
  other.data.days[tomorrow].staff[0].quota = '3';
  f.save(other, 'admin');
  const now = f.read();
  assert.deepEqual(
    now.days[date].staff.find((s) => s.id === p.id),
    prior,
  );
  assert.equal(now.days[tomorrow].staff[0].quota, '3');
  assert.throws(() => f.assign(p), /available|eligible/i);
});
