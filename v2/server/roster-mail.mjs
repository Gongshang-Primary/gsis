import { createRemoteJWKSet, jwtVerify } from 'jose';
import { uuid } from './classes.mjs';
import { claimDailyMail, acknowledgeDailyMail } from './roster-daily-report.mjs';
import { intakeOnly } from './roster-mode.mjs';

const google = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const endpoint = 'https://gsis.gsps.edu.sg/v2/roster-mail';
const limit = 512;
const bearer = request => /^Bearer ([\w.-]{1,8192})$/.exec(request.headers.get('Authorization') || '')?.[1];
const reply = (status, data={ok:false}) => Response.json(data,{
  status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'},
});

export function rosterMailConnected(env) {
  const { ROSTER_MAIL_ENABLED, ROSTER_MAIL_EMAIL:email, ROSTER_MAIL_AUDIENCE:audience } = env;
  return !intakeOnly(env) && ROSTER_MAIL_ENABLED === 'true' &&
    typeof audience === 'string' && /^[a-zA-Z0-9._-]{1,256}$/.test(audience) &&
    ![env.GOOGLE_CLIENT_ID,env.CALENDAR_CLIENT_ID,env.LORD_SCRIPT_AUDIENCE]
      .some(other=>other?.trim()===audience) &&
    typeof email === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}@gsps\.edu\.sg$/.test(email) &&
    !email.includes('..') && !email.includes('.@');
}

// Reject unrelated traffic before waking the School object. Repeat this
// inside the binding. Browser login and the other relays grant no access.
export function rejectRosterMail(request,env) {
  if (!rosterMailConnected(env) || request.url !== endpoint) return reply(404);
  if (request.method !== 'POST') return reply(405);
  if (!bearer(request)) return reply(401);
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return reply(415);
  if (Number(request.headers.get('Content-Length')) > limit) return reply(413);
}

async function readCommand(request) {
  const reader = request.body.getReader(), bytes = new Uint8Array(limit);
  let total = 0;
  for (;;) {
    const {value,done} = await reader.read();
    if (done) break;
    if (total+value.length>limit) {
      await reader.cancel();
      return;
    }
    bytes.set(value,total);
    total += value.length;
  }
  const body = JSON.parse(new TextDecoder().decode(bytes.subarray(0,total)));
  if (body?.op === 'claim' && Object.keys(body).length===1) return body;
  if (body?.op === 'ack' && Object.keys(body).length===3 && uuid(body.id) &&
      ['accepted','uncertain','blocked'].includes(body.status)) return body;
}

export async function rosterMailRequest(school,request,keys=google) {
  const {env,sql} = school;
  if (!school.v2Workspace) return reply(404);
  const invalid = rejectRosterMail(request,env);
  if (invalid) return invalid;
  const audience = env.ROSTER_MAIL_AUDIENCE, sender = env.ROSTER_MAIL_EMAIL;
  try {
    const {payload} = await jwtVerify(bearer(request),keys,{
      audience,issuer:['https://accounts.google.com','accounts.google.com'],algorithms:['RS256'],
      requiredClaims:['sub','exp','iat'],maxTokenAge:'65m',clockTolerance:10,currentDate:new Date(Date.now()),
    });
    if (payload.aud !== audience || payload.email_verified !== true ||
        payload.email?.toLowerCase() !== sender || (payload.hd && payload.hd !== 'gsps.edu.sg'))
      return reply(403);
  } catch {
    return reply(403);
  }
  const body = await readCommand(request).catch(()=>null);
  if (!body) return reply(400);
  try {
    // One job per school date. A dropped response never reopens a claim.
    const result = school.ctx.storage.transactionSync(()=>{
      const now = Date.now();
      if (body.op==='claim')
        return {ok:true,job:claimDailyMail(sql,email=>school.suite.role('roster',email),now,sender)};
      acknowledgeDailyMail(sql,body,now,sender);
      return {ok:true};
    });
    return reply(200,result);
  } catch (error) {
    return reply(error?.status===409 ? 409 : 503);
  }
}
