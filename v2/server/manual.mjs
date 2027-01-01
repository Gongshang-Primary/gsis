import { reviewedImages } from './manual-images.mjs';
import { authenticate } from './auth.mjs';

const root = '/v2/manual/';
const files = new Set(['', 'guide.js', 'guide.css', 'chapters.js', 'school.js',
  'operations.js', 'pictures.js', 'image-set.js']);
const image = /^images\/[\w.-]+\.(?:webp|jpe?g)$/i;
const policy = "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'";

// Only the listed guide files are public. Other captures still require a school session.
export async function manualFetch(request, env) {
  const url = new URL(request.url);
  const respond = (response, type) => {
    const headers = new Headers(response.headers);
    if (type) headers.set('Content-Type',type+'; charset=utf-8');
    headers.set('Cache-Control', 'private, no-store');
    headers.set('CDN-Cache-Control', 'no-store');
    headers.set('X-Robots-Tag', 'noindex, noarchive, noimageindex');
    headers.set('Cross-Origin-Resource-Policy', 'same-origin');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('X-Content-Type-Options', 'nosniff');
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
  if (image.test(file) && !reviewedImages.has(file.slice('images/'.length))) {
    const identity = await authenticate(request, env, 'home');
    if (!identity) return respond(new Response('Sign in with a school account.', {status:401}));
    if (!/^[^@\s]+@gsps\.edu\.sg$/i.test(identity.user?.email || ''))
      return respond(new Response('Use a school account.', {status:403}));
  }
  // Use the folder URL for Workers' index.html handling. Never forward a
  // session cookie, arbitrary query, or asset redirect to the static binding.
  const asset = await env.ASSETS.fetch(new Request(new URL('/manual/' + file, url), {method:request.method}));
  if (asset.status !== 200) return missing();
  // Some uploads used the nested path as the media type. Browsers refuse
  // those modules. Only the fixed guide documents receive a type here.
  if (!files.has(file)) return respond(asset);
  return respond(asset,!file ? 'text/html' : file==='guide.css' ? 'text/css' : 'text/javascript');
}
