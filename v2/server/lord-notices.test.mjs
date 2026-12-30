import test from 'node:test';
import assert from 'node:assert/strict';
import { lordNotices } from './lord-notices.mjs';
import { renderTemplate, snapshotTemplates } from './wa-catalog.mjs';

const person = {
  id: 'one',
  name: 'Example Borrower',
  email: 'borrower@gsps.edu.sg',
  ces: 'BORROWER@schools.gov.sg',
  mobile: '80000000',
};
const creator = {
  id: 'two',
  name: 'Example Creator',
  email: 'creator@gsps.edu.sg',
  ces: 'creator@schools.gov.sg',
  mobile: '80000001',
};
const booking = {
  id: '12345678-1234-4091-8123-123456789abc',
  owner: person.email,
  name: 'Cart A',
  date: '2027-01-08',
  from: '08:00',
  to: '09:00',
  requested: 5,
  className: 'Activity',
  subject: 'Demo',
  notes: 'Private details',
  createdAt: '2027-01-07T23:55:00Z',
  status: 'Booked',
};
const now = Date.parse(booking.createdAt);
const plan = (options = {}) =>
  lordNotices({ actor: person.email, contacts: [person], booking, now, ...options });
const approved = { whatsappEnabled: true, schoolAgreement: true };
const wa = (options) => plan({ ...approved, ...options }).find((j) => j.channel === 'whatsapp');
test('LORD receipt uses exact school addresses and a signed-in booking link', () => {
  const jobs = plan();
  assert.deepEqual(
    jobs.map((j) => j.to),
    [person.email, 'borrower@schools.gov.sg', undefined],
  );
  const [mail, second, disabled] = jobs;
  assert.equal(mail.text, second.text);
  assert.match(mail.text, /Loan 12345678/);
  assert.match(mail.text, /08:00 to 09:00/);
  assert.match(mail.text, /Private details/);
  assert.ok(mail.text.includes('https://gsis.gsps.edu.sg/v2/lord/?bookingId=' + booking.id + '&flow=view'));
  assert.doesNotMatch(mail.text, /token=|cancellation code|editCode/i);
  assert.equal(disabled.skipped, 'WhatsApp disabled');
  assert.deepEqual(plan(), jobs);
  assert.equal(new Set(jobs.map((j) => j.key)).size, jobs.length);
});
test('LORD administrator receives only a redacted acknowledgement while borrower gets private details', () => {
  const jobs = plan({ actor: creator.email, contacts: [creator, person], ...approved });
  assert.equal(jobs.length, 5);
  assert.match(jobs[0].text, /on your behalf by Example Creator/);
  for (const copy of jobs.slice(2, 4))
    assert.doesNotMatch(JSON.stringify(copy), /Private details|Cart A|Example Borrower|bookingId/);
  const alert = jobs.at(-1);
  assert.equal(alert.to, '6580000000');
  assert.doesNotMatch(JSON.stringify(alert), /Private details|Example Creator/);
  const current = snapshotTemplates.find((t) => t.name === alert.templateName);
  assert.equal(current.key, alert.templateKey);
  const template = renderTemplate(current, alert.fields);
  assert.equal(template.components.at(-1).parameters[0].text, '?bookingId=' + booking.id + '&flow=view');
});
test('LORD skips ambiguous, missing or unsupported contact details', () => {
  assert.equal(wa({ contacts: [{ ...person, mobile: '' }] }).skipped, 'No mobile number');
  assert.equal(
    wa({ contacts: [person, { ...creator, mobile: person.mobile }] }).skipped,
    'Invalid or shared mobile number',
  );
  assert.equal(wa({ contacts: [person, person] }).skipped, 'No unique active contact');
  assert.equal(wa({ schoolAgreement: false }).skipped, 'No confirmed school agreement');
  assert.equal(wa({ contacts: [{ ...person, status: 'Inactive' }] }).skipped, 'No unique active contact');
  assert.equal(plan({ contacts: [] })[0].to, person.email);
  assert.equal(plan({ contacts: [], actor: creator.email })[0].skipped, 'No verified email address');
  for (const ces of ['outside@example.org', 'a@schools.gov.sg,b@schools.gov.sg', person.email]) {
    assert.deepEqual(
      plan({ contacts: [{ ...person, ces }] }).map((j) => j.to),
      [person.email, undefined],
    );
  }
  const ambiguous = plan({
    actor: creator.email,
    contacts: [person, { ...creator, ces: person.ces.toLowerCase() }],
  });
  assert.deepEqual(
    ambiguous.map((j) => j.to),
    [person.email, creator.email, undefined],
  );
  assert.doesNotMatch(plan({ booking: { ...booking, name: 'A\r\nBcc: X' } })[0].subject, /[\r\n]/);
});
test('LORD confirmations respect Singapore end time, 24 hour limit and booking state', () => {
  assert.equal(wa({ now: Date.parse('2027-01-08T01:00:00Z') }).skipped, 'Booking confirmation expired');
  assert.equal(
    wa({ booking: { ...booking, createdAt: new Date(now - 86400000).toISOString() } }).skipped,
    'Booking confirmation expired',
  );
  assert.ok(wa({ booking: { ...booking, status: 'Collected' } }).to);
  for (const status of ['Cancelled', 'Returned'])
    assert.deepEqual(plan({ booking: { ...booking, status } }), []);
});
test('LORD receipt lists device names and flags only bookings made after the Singapore start time', () => {
  const items = [{ name: 'Tablet A' }, { name: 'Tablet B' }, { name: 'Tablet A' }];
  const at = (createdAt) => plan({ booking: { ...booking, createdAt, items } })[0].text;
  const start = at('2027-01-08T00:00:00.000Z');
  assert.match(start, /^Device type: Tablet A, Tablet B$/m);
  assert.doesNotMatch(start, /back-timed/);
  assert.doesNotMatch(at('2027-01-07T23:59:59.999Z'), /back-timed/);
  assert.match(at('2027-01-08T00:00:00.001Z'), /back-timed/);
});
