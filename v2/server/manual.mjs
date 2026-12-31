import { authenticate, signIn } from './auth.mjs';

const root = '/v2/manual/';
const files = new Set(['', 'guide.js', 'guide.css', 'chapters.js', 'school.js',
  'operations.js', 'pictures.js', 'image-set.js']);
const image = /^images\/[\w.-]+\.(?:webp|jpe?g)$/i;
const policy = "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'";

// The manual is school-wide. Apply the workspace check separately to its HTML,
// JavaScript, CSS, captions, image list and screenshots on every request.
export async function manualFetch(request, env) {
  const url = new URL(request.url);
  const respond = (response) => {
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', 'private, no-store');
    headers.set('CDN-Cache-Control', 'no-store');
    headers.set('X-Robots-Tag', 'noindex, noarchive, noimageindex');
    headers.set('Cross-Origin-Resource-Policy', 'same-origin');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('X-Content-Type-Options', 'nosniff');
    // School sign in supplies its own nonce and Google origin rules.
    if (!headers.has('Content-Security-Policy')) headers.set('Content-Security-Policy', policy);
    return new Response(request.method === 'HEAD' ? null : response.body, {status: response.status, headers});
  };
  const missing = () => respond(new Response('Not found.', {status:404}));
  if (!['GET','HEAD'].includes(request.method))
    return respond(new Response('Method not allowed.', {status:405,headers:{Allow:'GET, HEAD'}}));
  if (url.pathname === '/v2/manual') return respond(Response.redirect(url.origin + root, 302));
  if (!url.pathname.startsWith(root)) return missing();
  const file = url.pathname.slice(root.length);
  if (!files.has(file) && !image.test(file)) return missing();
  const identity = await authenticate(request, env, 'home');
  if (!identity) {
    if (!file && request.method === 'GET' && env.GOOGLE_CLIENT_ID)
      return respond(await signIn(env, 'home', request));
    return respond(new Response('Sign in with a school account.', {status:401}));
  }
  if (!/^[^@\s]+@gsps\.edu\.sg$/i.test(identity.user?.email || ''))
    return respond(new Response('Use a school account.', {status:403}));
  // Use the folder URL for Workers' index.html handling. Never forward a
  // session cookie, arbitrary query, or asset redirect to the static binding.
  const asset = await env.ASSETS.fetch(new Request(new URL('/manual/' + file, url), {method:request.method}));
  return asset.status === 200 ? respond(asset) : missing();
}
