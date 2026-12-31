import { lordEntries } from '../public/lord-relief-entry.js';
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
// One V2 identity on this host. Keep challenges module scoped so parallel
// login pages do not overwrite one another. No V1 or legacy cookies are read.
const session = '__Host-gsis_school_v2';
const sessionKey = async (token) => 'school-v2:' + (await hash(token));
export const moduleName = (scope) => (typeof scope === 'string' ? scope : scope ? 'contacts' : 'deploy');
const challengeName = (scope) => session + '_' + moduleName(scope) + '_login';
const challengeHash = (name, seed) => hash(name + ':' + seed);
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

export async function authenticate(request, env, scope = false) {
  if (!env.GOOGLE_CLIENT_ID) {
    if (!env.LOCAL_EMAIL || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(request.url).hostname))
      return null;
    const email = normalize(read(request, 'gsis_local_role') === 'kp' ? env.KP_EMAILS : env.LOCAL_EMAIL);
    const role = await store(env).entryRole(email, scope);
    return role ? { user: { email, role }, exp: now() + 86400 } : null;
  }
  const token = read(request, session);
  if (!token) return null;
  const sessionId = await sessionKey(token);
  const row = await store(env).lookupSession(sessionId, scope);
  return row && row.exp > now() && row.role
    ? { user: { email: row.email, role: row.role }, exp: row.exp, sessionId }
    : null;
}

export async function loginAction(request, env, action, scope = false) {
  const challenge = challengeName(scope);
  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  const reply = (status, error) => Response.json(error ? { error } : { ok: true }, { status, headers });
  if (
    request.method !== 'POST' ||
    request.headers.get('Origin') !== new URL(request.url).origin ||
    request.headers.get('Content-Type') !== 'application/json' ||
    !env.GOOGLE_CLIENT_ID
  )
    return reply(403, 'Request rejected.');
  const previous = read(request, session);
  const previousId = previous ? await sessionKey(previous) : null;
  if (action === 'logout') {
    if (previousId) await store(env).endSession(previousId);
    headers.append('Set-Cookie', cookie(session, '', 0));
    return reply(200);
  }
  if (action !== 'login') return reply(403, 'Request rejected.');
  const seed = read(request, challenge);
  if (!seed || Number(request.headers.get('Content-Length')) > 16000)
    return reply(403, 'Reload to sign in again.');
  let email;
  try {
    const text = await request.text();
    if (text.length > 16000) return reply(403, 'Request rejected.');
    const { credential } = JSON.parse(text);
    const { payload } = await jwtVerify(credential, google, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: env.GOOGLE_CLIENT_ID,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat', 'sub', 'email', 'nonce'],
      maxTokenAge: '5m',
    });
    email = normalize(payload.email);
    if (
      payload.nonce !== (await challengeHash(challenge, seed)) ||
      payload.email_verified !== true ||
      payload.hd !== 'gsps.edu.sg' ||
      !/^[^@\s]+@gsps\.edu\.sg$/.test(email) ||
      !(await store(env).entryRole(email, scope))
    )
      return reply(403, 'Use an authorised school account.');
  } catch {
    return reply(403, 'Google sign in failed. Reload and try again.');
  }
  const token = random();
  const issued = await store(env).createSession(
    await sessionKey(token),
    email,
    await challengeHash(challenge, seed),
    now() + 28800,
    scope,
    previousId,
  );
  if (!issued) return reply(403, 'Reload to sign in again.');
  headers.append('Set-Cookie', cookie(session, token, 28800));
  headers.append('Set-Cookie', cookie(challenge, '', 0));
  return reply(200);
}

export async function signIn(env, scope = false, request) {
  const challenge = challengeName(scope);
  const app = moduleName(scope);
  const home = app === 'home';
  const manual = home && request && new URL(request.url).pathname === '/v2/manual/';
  const title =
    {
      home: manual ? 'User manual' : 'GSiS',
      deploy: 'Deploy',
      contacts: 'Contacts',
      calendar: 'Calendar',
      venues: 'Venues',
      roster: 'Roster',
      layout: 'Layout',
    }[app] || app.toUpperCase();
  const moduleTitle = home && !manual ? '' : ' ' + title;
  const path = home ? '/v2/' : ['contacts', 'deploy'].includes(app) ? '/' + app + '/' : '/v2/' + app + '/';
  const destination = manual ? '/v2/manual/' : app === 'starlord' ? path + '?manage=1' : path;
  let guidance = app === 'lord' ? '' : 'Use your @gsps.edu.sg Google account. One sign in covers all V2 modules you can access.';
  if (!home && request) {
    const current = await authenticate(request, env, 'home');
    if (current)
      guidance = (await store(env).entryRole(current.user.email, scope))
        ? 'Your access changed. Sign in again to use this module.'
        : app === 'lord'
          ? 'This school account does not have access to LORD. Choose another authorised account.'
          : 'Your current school account does not have access to this module. Choose another authorised account or return to GSiS.';
  }
  const seed = random();
  const nonce = await challengeHash(challenge, seed);
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in · GSiS${moduleTitle}</title>
${app==='roster'?`<link rel="stylesheet" href="/v2/roster-classic.css">
<link rel="icon" href="/v2/roster-logo.png"></head>
<body><header><img src="/v2/roster-logo.png" alt="Gongshang Primary School"><h1><a href="/">GSiS</a> Roster</h1><span>V2</span></header>
<div class="status-row"><p id="status">${guidance}</p></div>
<div id="signin"><div id="googleButton"></div><p id="error" role="alert"></p></div>
<main><section><h2>Roster</h2><p>Sign in to open your school timetable and relief duties.</p></section></main>`:`<style>body{margin:0;font:16px system-ui;background:#f1f6fa;color:#17374c}header{padding:14px 20px;background:#16344c;color:white;font-weight:700}header a{color:inherit;text-underline-offset:4px}
@media(max-width:680px){header{padding-block:2px}header a{display:inline-grid;place-items:center;vertical-align:middle;min-width:44px;min-height:44px;outline-offset:-3px}}
main{margin:12vh auto;width:min(92vw,424px);box-sizing:border-box;padding:clamp(16px,5vw,32px);background:white;border:1px solid #d1dee7;border-radius:12px}h1{font-size:24px;margin:0}p{line-height:1.5}#error{color:#992332}</style></head>
<body><header><a href="/">GSiS</a>${moduleTitle} · V2</header><main><h1>Sign in to ${title}</h1>${guidance ? `<p>${guidance}</p>` : ''}
${app === 'lord' ? lordEntries : '<div id="googleButton"></div>'}<p id="error" role="alert"></p>
</main>
`}
<script nonce="${nonce}">
const error=document.getElementById('error');
async function finish({credential}){
  try{
    const response=await fetch('${path}api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({credential})});
    const result=await response.json();
    if(response.ok&&result.ok){
      try { localStorage.setItem('gsis-school-v2-session','changed:'+crypto.randomUUID()); } catch {}
      ${app === 'lord' ? `// Replacing a URL with the same fragment can leave the signed-out document in place.
      if(location.pathname==='/v2/lord/' && location.hash) return location.reload();` : ''}
      location.replace('${destination}'${manual ? '+location.hash' : scope === 'starlord' || home ? '' : '+location.search+location.hash'});
    } else error.textContent=result.error;
  }catch{error.textContent='Connection lost. Reload to try again.'}
}
${app === 'lord' ? `
const teacherEntry=document.getElementById('lordTeacherEntry');
const googleSlot=document.getElementById('googleButton');
let showGoogle;
teacherEntry.addEventListener('click',()=>{
  googleSlot.hidden=!googleSlot.hidden;
  teacherEntry.setAttribute('aria-expanded',String(!googleSlot.hidden));
  if(!googleSlot.hidden)showGoogle?.();
});
` : ''}
function startGoogle(){
  google.accounts.id.initialize({client_id:${JSON.stringify(env.GOOGLE_CLIENT_ID)},nonce:'${nonce}',callback:finish,auto_select:false,hd:'gsps.edu.sg'});
  ${app === 'lord' ? `
  showGoogle=()=>{
    google.accounts.id.renderButton(googleSlot,{theme:'outline',size:'large',text:'signin_with'});
    showGoogle=null;
  };
  if(!googleSlot.hidden)showGoogle();
  ` : `google.accounts.id.renderButton(document.getElementById('googleButton'),{theme:'outline',size:'large',text:'signin_with'});`}
}
window.addEventListener('load',()=>{if(window.google?.accounts?.id)startGoogle();else error.textContent='Google sign in could not load. Reload to try again.'});
</script><script src="https://accounts.google.com/gsi/client" defer></script></body></html>`,
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'Set-Cookie': cookie(challenge, seed, 300),
        'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
        'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}' https://accounts.google.com/gsi/client; frame-src https://accounts.google.com; connect-src 'self' https://accounts.google.com; style-src 'unsafe-inline' ${app==='roster'?"'self' ":''}https://accounts.google.com; img-src ${app==='roster'?"'self' ":''}data: https://*.googleusercontent.com https://accounts.google.com; frame-ancestors 'none'; base-uri 'none'`,
      },
    },
  );
}
