import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../lord-suite/Source/lord/_worker.js';
import { bookingWhatsApp, linkedLoanAccess } from '../public/suite-lord.js';

const id = '12345678-1111-4444-8888-123456789012';
const flows = ['view', 'collect', 'return', 'collection-response', 'return-response'];
const request = (path, method = 'GET') =>
  worker.fetch(new Request('https://lord.gsps.edu.sg' + path, { method }), {
    ASSETS: { fetch: () => new Response('legacy') },
  });

test('manager collection only admits that active collector to the matching return link', () => {
  const owner = 'owner@example.test', email = 'collector@example.test';
  const booking = { id, status: 'Collected', owner, collectedBy: email };
  for (const flow of flows) {
    const link = { id, flow };
    assert.equal(linkedLoanAccess(booking, { role: 'user', email: owner }, link), true);
    for (const role of ['admin', 'power', 'user']) {
      const user = { role, email };
      assert.equal(linkedLoanAccess(booking, user, link),
        role !== 'user' && ['return', 'return-response'].includes(flow));
      assert.equal(linkedLoanAccess(booking, { role, email: 'another@example.test' }, link), false);
      assert.equal(linkedLoanAccess({ ...booking, status: 'Returned' }, user, link), false);
      assert.equal(linkedLoanAccess({ ...booking, id: id + '0' }, user, link), false);
    }
  }
});

test('explicit V2 booking buttons redirect to the fixed sign in boundary', async () => {
  for (const method of ['GET', 'HEAD'])
    for (const flow of flows) {
      const suffix = 'bookingId=' + id + '&flow=' + flow;
      const response = await request('/?v2=1&' + suffix, method);
      assert.equal(response.status, 302);
      assert.equal(response.headers.get('Location'), 'https://gsis.gsps.edu.sg/v2/lord/?' + suffix);
      assert.match(response.headers.get('cache-control'), /no-store/);
    }
});

test('all unmarked, ambiguous and malformed links keep their old behaviour', async () => {
  const path = '/?v2=1&bookingId=' + id + '&flow=collect';
  for (const url of [
    '/', ...flows.map((flow) => '/?bookingId=' + id + '&flow=' + flow),
    path.replace('v2=1', 'v2=0'), path.replace(id, 'bad'), path.replace('collect', 'cancel'),
    path + '&flow=view', path + '&bookingId=' + id, path + '&next=https://example.test',
    '/other' + path,
  ]) assert.equal(await (await request(url)).text(), 'legacy');
  assert.equal(await (await request(path, 'POST')).text(), 'legacy');
});

test('WhatsApp receipt uses the reported state without implying delivery', () => {
  for (const whatsapp of ['Queued', 'Accepted', 'Rejected', 'Review', 'Skipped'])
    assert.equal(bookingWhatsApp({ whatsapp }), whatsapp);
  assert.equal(bookingWhatsApp({ whatsapp: 'No mobile' }), 'Skipped · No mobile');
  assert.equal(bookingWhatsApp(), 'No record');
});
