import { createRemoteJWKSet, jwtVerify } from 'jose';

const google = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

// No browser sessions or end user OAuth clients may claim private deliveries.
export async function lordRelayRequest(request, env, dispatch, keys = google) {
  const reply = (status, data = { ok: false }) =>
    Response.json(data, {
      status,
      headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  const audience = env.LORD_SCRIPT_AUDIENCE,
    email = env.LORD_SCRIPT_EMAIL;
  if (
    !audience ||
    audience === env.GOOGLE_CLIENT_ID ||
    !/^[^@\s]+@gsps\.edu\.sg$/.test(email) ||
    !env.EQUIPMENT
  )
    return reply(404);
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
