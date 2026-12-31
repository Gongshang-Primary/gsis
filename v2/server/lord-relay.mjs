import { createRemoteJWKSet, jwtVerify } from 'jose';

const google = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

// Use one identity check for setup, custody and the delivery boundary.
// The LORD script alone may claim private proof and borrower receipts.
export function lordRelayReady(env) {
  const {LORD_SCRIPT_AUDIENCE:audience, LORD_SCRIPT_EMAIL:email}=env;
  return !!env.EQUIPMENT && typeof audience==='string' && !!audience && audience.trim()===audience &&
    ![env.GOOGLE_CLIENT_ID,env.CALENDAR_CLIENT_ID,env.ROSTER_MAIL_AUDIENCE]
      .some(other=>typeof other==='string' && other.trim()===audience) &&
    typeof email==='string' && email.toLowerCase()===email && /^[^@\s]+@gsps\.edu\.sg$/.test(email);
}

// No browser sessions or end user OAuth clients may claim private deliveries.
export async function lordRelayRequest(request, env, dispatch, keys = google) {
  const reply = (status, data = { ok: false }) =>
    Response.json(data, {
      status,
      headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  const audience = env.LORD_SCRIPT_AUDIENCE,
    email = env.LORD_SCRIPT_EMAIL;
  if (!lordRelayReady(env)) return reply(404);
  if (request.method !== 'POST') return reply(405);
  const token = /^Bearer ([\w.-]{1,8192})$/.exec(request.headers.get('Authorization') || '')?.[1];
  if (!token) return reply(401);
  try {
    const { payload } = await jwtVerify(token, keys, {
      audience,
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'exp', 'iat'],
      maxTokenAge: '65m',
      clockTolerance: 10,
    });
    if (
      payload.aud !== audience ||
      payload.email_verified !== true ||
      payload.email?.toLowerCase() !== email ||
      (payload.hd && payload.hd !== 'gsps.edu.sg')
    )
      return reply(403);
  } catch {
    return reply(401);
  }
  let body;
  try {
    const raw = await request.text();
    if (raw.length > 2048) return reply(413);
    body = JSON.parse(raw);
    if (!['claim', 'ack'].includes(body?.op)) return reply(400);
  } catch {
    return reply(400);
  }
  try {
    return reply(200, await dispatch(env.EQUIPMENT, body));
  } catch {
    return reply(503);
  }
}
