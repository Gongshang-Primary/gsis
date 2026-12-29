import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../lord-suite/Source/lord/_worker.js';
import { bookingWhatsApp } from '../public/suite-lord.js';

const id = '12345678-1111-4444-8888-123456789012';
const flows = ['view', 'collect', 'return', 'collection-response', 'return-response'];
const request = (path, method = 'GET') =>
  worker.fetch(new Request('https://lord.gsps.edu.sg' + path, { method }), {
    ASSETS: { fetch: () => new Response('legacy') },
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
