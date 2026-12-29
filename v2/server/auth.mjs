import { createRemoteJWKSet, jwtVerify } from 'jose';

const google = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const normalize = (value) =>
  String(value || '')
    .trim()
    .toLowerCase();
const now = () => Math.floor(Date.now() / 1000);
const random = () => crypto.randomUUID() + crypto.randomUUID();
const hash = async (value) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
function cookies(contacts) {
  const session =
    typeof contacts === 'string'
      ? '__Host-gsis_' + contacts
      : contacts
        ? '__Host-gsis_contacts'
        : '__Host-gsis_v2';
  return { session, challenge: session + '_login' };
}
const sessionKey = async (token, contacts) =>
  (typeof contacts === 'string' ? contacts + ':' : contacts ? 'contacts:' : '') + (await hash(token));
const read = (req, name) =>
  (req.headers.get('Cookie') || '')
    .split(';')
    .map((v) => v.trim())
    .find((v) => v.startsWith(name + '='))
    ?.slice(name.length + 1);
const cookie = (name, value, seconds) =>
  name + '=' + value + '; Path=/; Max-Age=' + seconds + '; Secure; HttpOnly; SameSite=Lax';
// Stable UAT workspace. The pre-suite object 'school' stays intact for rollback.
// All authentication, data and sockets must use the same namespace.
export const schoolStore = (env) => env.SCHOOL.getByName('school-v2-uat');
const store = schoolStore;

export async function authenticate(request, env, contacts = false) {
  const { session } = cookies(contacts);
  if (!env.GOOGLE_CLIENT_ID) {
    if (!env.LOCAL_EMAIL || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(request.url).hostname))
      return null;
    const email = normalize(read(request, 'gsis_local_role') === 'kp' ? env.KP_EMAILS : env.LOCAL_EMAIL);
    const role = await store(env).entryRole(email, contacts);
    return role ? { user: { email, role }, exp: now() + 86400 } : null;
  }
  const token = read(request, session);
  if (!token) return null;
  const sessionId = await sessionKey(token, contacts);
  const row = await store(env).lookupSession(sessionId, contacts);
  return row && row.exp > now() && row.role
    ? { user: { email: row.email, role: row.role }, exp: row.exp, sessionId }
    : null;
}

export async function loginAction(request, env, action, contacts = false) {
  const { session, challenge } = cookies(contacts);
  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  const reply = (status, error) => Response.json(error ? { error } : { ok: true }, { status, headers });
  if (
    request.method !== 'POST' ||
    request.headers.get('Origin') !== new URL(request.url).origin ||
    request.headers.get('Content-Type') !== 'application/json' ||
    !env.GOOGLE_CLIENT_ID
  )
    return reply(403, 'Request rejected.');
  if (action === 'logout') {
    const token = read(request, session);
    if (token) await store(env).endSession(await sessionKey(token, contacts));
    headers.append('Set-Cookie', cookie(session, '', 0));
    return reply(200);
  }
  const seed = read(request, challenge);
  if (!seed || Number(request.headers.get('Content-Length')) > 16000)
    return reply(403, 'Reload to sign in again.');
  let email;
  try {
    const { credential } = await request.json();
    const { payload } = await jwtVerify(credential, google, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: env.GOOGLE_CLIENT_ID,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat', 'sub', 'email', 'nonce'],
      maxTokenAge: '5m',
    });
    email = normalize(payload.email);
    if (
      payload.nonce !== (await hash(seed)) ||
      payload.email_verified !== true ||
      payload.hd !== 'gsps.edu.sg' ||
      !email.endsWith('@gsps.edu.sg') ||
      !(await store(env).entryRole(email, contacts))
    )
      return reply(403, 'Use an authorised school account.');
  } catch {
    return reply(403, 'Google sign in failed. Reload and try again.');
  }
  const token = random();
  const issued = await store(env).createSession(
    await sessionKey(token, contacts),
    email,
    await hash(seed),
    now() + 28800,
    contacts,
  );
  if (!issued) return reply(403, 'Reload to sign in again.');
  headers.append('Set-Cookie', cookie(session, token, 28800));
  headers.append('Set-Cookie', cookie(challenge, '', 0));
  return reply(200);
}

export async function signIn(env, contacts = false) {
  const { challenge } = cookies(contacts);
  const title = typeof contacts === 'string' ? contacts.toUpperCase() : contacts ? 'Contacts' : 'Deploy',
    path = typeof contacts === 'string' ? '/v2/' + contacts + '/' : contacts ? '/contacts/' : '/deploy/';
  const seed = random();
  const nonce = await hash(seed);
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in · GSiS ${title}</title>
<style>body{margin:0;font:16px system-ui;background:#f1f6fa;color:#17374c}header{padding:14px 20px;background:#16344c;color:white;font-weight:700}main{margin:12vh auto;width:min(80vw,360px);padding:32px;background:white;border:1px solid #d1dee7;border-radius:12px}h1{font-size:24px;margin:0}p{line-height:1.5}#error{color:#992332}</style></head>
<body><header>GSiS ${title} · V2</header><main><h1>Sign in to ${title}</h1><p>Use your @gsps.edu.sg Google account.</p>
<div id="googleButton"></div><p id="error" role="alert"></p></main>
<script nonce="${nonce}">
const error=document.getElementById('error');
async function finish({credential}){
  try{
    const response=await fetch('${path}api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({credential})});
    const result=await response.json();
    if(response.ok&&result.ok)location.replace('${path}');
    else error.textContent=result.error;
  }catch{error.textContent='Connection lost. Reload to try again.'}
}
function startGoogle(){
  google.accounts.id.initialize({client_id:${JSON.stringify(env.GOOGLE_CLIENT_ID)},nonce:'${nonce}',callback:finish,auto_select:false,hd:'gsps.edu.sg'});
  google.accounts.id.renderButton(document.getElementById('googleButton'),{theme:'outline',size:'large',text:'signin_with'});
}
window.addEventListener('load',()=>{if(window.google?.accounts?.id)startGoogle();else error.textContent='Google sign in could not load. Reload to try again.'});
</script><script src="https://accounts.google.com/gsi/client" defer></script></body></html>`,
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'Set-Cookie': cookie(challenge, seed, 300),
        'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}' https://accounts.google.com/gsi/client; frame-src https://accounts.google.com; connect-src 'self' https://accounts.google.com; style-src 'unsafe-inline' https://accounts.google.com; img-src data: https://*.googleusercontent.com https://accounts.google.com; frame-ancestors 'none'; base-uri 'none'`,
      },
    },
  );
}
