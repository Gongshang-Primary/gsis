// Independent of the school Worker. No credentials or school data required.
const hosts = new Map(['lord', 'overlord', 'starlord'].map(app => [app + '.gsps.edu.sg', app]));
const actions = new Set(['view','collect','return','collection-response','return-response','adhoc-return']);
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const app = hosts.get(url.hostname);
    if (!app || !['bridge', 'freeze', 'live'].includes(env.MODE))
      return new Response('Unknown equipment route', {status: 404, headers});
    const read = ['GET', 'HEAD'].includes(request.method);
    const target = new URL('https://gsis.gsps.edu.sg/v2/' + app + '/');
    const q = url.searchParams;
    const id = q.get('bookingId'), flow = q.get('flow');
    const marked = read && app === 'lord' && url.pathname === '/' && q.get('v2') === '1'
      && [...q].length === 3 && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)
      && actions.has(flow);
    if (marked && flow==='adhoc-return') {
      target.pathname += 'adhoc';
      target.hash = id;
    } else if (marked) target.search = new URLSearchParams({bookingId: id, flow});
    if (marked || (env.MODE === 'live' && read && ['/', '/index.html'].includes(url.pathname)))
      return new Response(null, {status: 302, headers: {...headers, Location: target.href}});
    if (env.MODE === 'bridge') return fetch(request);
    return new Response('The previous equipment service is read only. Reopen the equipment page.', {
      status: 503, headers: {...headers, 'Retry-After':'120', 'Content-Type':'text/plain;charset=UTF-8'}
    });
  }
};
