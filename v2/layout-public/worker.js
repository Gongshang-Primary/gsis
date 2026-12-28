export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const key = pathname === '/landmark.html' ? '/landmark' : pathname;
    if (!Object.hasOwn(files, key)) return fetch(request);
    if (!['GET', 'HEAD'].includes(request.method))
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    const headers = {
      'Content-Type':
        key === '/landmark' ? 'text/html; charset=utf-8' : 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
      'Referrer-Policy': 'no-referrer',
    };
    return new Response(request.method === 'HEAD' ? null : files[key], { headers });
  },
};
