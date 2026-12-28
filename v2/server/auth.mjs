import { createRemoteJWKSet, jwtVerify } from 'jose';

let keyset;
const normalize = (value) =>
  String(value || '')
    .trim()
    .toLowerCase();
const listed = (list, email) =>
  String(list || '')
    .split(',')
    .map(normalize)
    .includes(email);

export async function authenticate(request, env) {
  const hostname = new URL(request.url).hostname;
  let email, exp;
  if (
    ['localhost', '127.0.0.1', '[::1]'].includes(hostname) &&
    env.LOCAL_EMAIL &&
    !env.ACCESS_ISSUER &&
    !env.ACCESS_AUD
  ) {
    email = normalize(env.LOCAL_EMAIL);
    if (/(?:^|;\s*)gsis_local_role=kp(?:;|$)/.test(request.headers.get('Cookie'))) {
      email = normalize(env.KP_EMAILS?.split(',')[0]);
    }
    exp = Math.floor(Date.now() / 1000) + 86400;
  } else {
    const token = request.headers.get('Cf-Access-Jwt-Assertion');
    const issuer = env.ACCESS_ISSUER;
    if (!token || !env.ACCESS_AUD || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer))
      return null;
    if (keyset?.issuer !== issuer) {
      keyset = { issuer, keys: createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer)) };
    }
    try {
      const { payload } = await jwtVerify(token, keyset.keys, {
        issuer,
        audience: env.ACCESS_AUD,
        algorithms: ['RS256'],
        requiredClaims: ['email', 'exp'],
      });
      if (typeof payload.email !== 'string') return null;
      email = normalize(payload.email);
      exp = payload.exp;
    } catch {
      return null;
    }
  }
  if (!email) return null;
  const role = listed(env.ADMIN_EMAILS, email) ? 'admin' : listed(env.KP_EMAILS, email) ? 'kp' : null;
  return role ? { user: { email, role }, exp } : null;
}
