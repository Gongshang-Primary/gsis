// A static shell only. The existing host handles its own cookies, login and /api requests.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/temp') return Response.redirect(url.origin + '/temp/', 302);
    if (
      !['GET', 'HEAD'].includes(request.method) ||
      (url.pathname !== '/' && !url.pathname.startsWith('/temp/'))
    )
      return new Response('Not found', { status: 404 });
    url.pathname = url.pathname === '/' || url.pathname === '/temp/' ? '/contacts' : url.pathname.slice(5);
    const asset = await env.ASSETS.fetch(new Request(url, request));
    const response = new Response(asset.body, asset);
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; frame-src https://accounts.google.com; connect-src 'self' https://accounts.google.com; style-src 'self' 'unsafe-inline' https://accounts.google.com; img-src 'self' blob: data: https://*.googleusercontent.com https://accounts.google.com; frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
    );
    return response;
  },
};
