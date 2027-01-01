import { createRemoteJWKSet, jwtVerify } from 'jose';
import { uuid } from './classes.mjs';
import { lseTeacher } from './wa-roster.mjs';
import { contacts } from './wa-directory.mjs';
import { approvalFields, approvalOwners, cancellationReason, venueMembers } from './wa-venues.mjs';

const google = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const endpoint = 'https://gsis.gsps.edu.sg/v2/venue-mail';
const limit = 512;
const bearer = request => /^Bearer ([\w.-]{1,8192})$/.exec(request.headers.get('Authorization') || '')?.[1];
const reply = (status, data={ok:false}) => Response.json(data,{
  status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'},
});

export function venueMailConnected(env) {
  const { VENUE_MAIL_ENABLED, VENUE_MAIL_EMAIL:email, VENUE_MAIL_AUDIENCE:audience } = env;
  return VENUE_MAIL_ENABLED === 'true' &&
    typeof audience === 'string' && /^[a-zA-Z0-9._-]{1,200}\.apps\.googleusercontent\.com$/.test(audience) &&
    ![env.GOOGLE_CLIENT_ID,env.CALENDAR_CLIENT_ID,env.LORD_SCRIPT_AUDIENCE,env.ROSTER_MAIL_AUDIENCE]
      .some(other=>other?.trim()===audience) &&
    typeof email === 'string' && /^[a-z0-9][a-z0-9._-]{0,63}@gsps\.edu\.sg$/.test(email) &&
    !email.includes('..') && !email.includes('.@');
}

// Reject unrelated traffic before waking the School object. Repeat this
// inside the binding. Browser login and the other relays grant no access.
export function rejectVenueMail(request,env) {
  if (!venueMailConnected(env) || request.url !== endpoint) return reply(404);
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

export async function venueMailRequest(school,request,keys=google) {
  const {env,sql} = school;
  if (!school.v2Workspace) return reply(404);
  const invalid = rejectVenueMail(request,env);
  if (invalid) return invalid;
  const audience = env.VENUE_MAIL_AUDIENCE, sender = env.VENUE_MAIL_EMAIL;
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
    // A dropped response never reopens a claim.
    const result = school.ctx.storage.transactionSync(()=>{
      setup(sql);
      const now = Date.now();
      if (body.op==='claim')
        return {ok:true,job:claimVenueMail(sql,now,sender)};
      const [row]=sql.exec('SELECT status FROM venue_mail WHERE id=? AND sender=?',body.id,sender);
      if (!row || (row.status!=='claimed' && row.status!==body.status)) return null;
      sql.exec("UPDATE venue_mail SET status=?,at=? WHERE id=?",body.status,now,body.id);
      return {ok:true};
    });
    return result ? reply(200,result) : reply(409);
  } catch (error) {
    return reply(error?.status===409 ? 409 : 503);
  }
}

// Only the dedicated, opted-in Venues channel creates a queue. No historical backfill.
function setup(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS venue_mail(
    id TEXT PRIMARY KEY, booking TEXT, revision INTEGER, recipient TEXT,
    sender TEXT, status TEXT, at INTEGER, expires INTEGER, snapshot TEXT,
    UNIQUE(booking, revision, recipient))`);
  sql.exec('CREATE INDEX IF NOT EXISTS venue_mail_due ON venue_mail(status,at)');
}
// Exclude purpose and contact details from the pending payload. A later booking
// revision supersedes the old job even if only the private purpose changed.
// Preserve the original snapshot format for pending approvals.
const slot = b => JSON.stringify([b.room,b.date,b.from,b.to,b.kind,b.status,
  ...(cancellationReason(b) ? [b.timetableConflict] : [])]);
export function queueVenueMail(sql, booking, recipient, expires, revision, now, sender) {
  setup(sql);
  // A new co-owner must not cancel another current owner's pending notice.
  sql.exec("UPDATE venue_mail SET status='cancelled',snapshot=NULL WHERE booking=? AND recipient=? AND revision<? AND status='queued'",
    booking.id,recipient,revision);
  sql.exec("INSERT OR IGNORE INTO venue_mail VALUES(?,?,?,?,?,'queued',?,?,?)",
    crypto.randomUUID(),booking.id,revision,recipient,sender,now,expires,slot(booking));
}
function claimVenueMail(sql,now,sender) {
  sql.exec("UPDATE venue_mail SET status='uncertain' WHERE status='claimed' AND at<?",now-600000);
  const rows=[...sql.exec("SELECT * FROM venue_mail WHERE status='queued' ORDER BY at,rowid LIMIT 50")];
  if (!rows.length) return null;
  const [saved]=sql.exec("SELECT data FROM suite_documents WHERE module='venues'");
  const data=saved && JSON.parse(saved.data);
  const members=venueMembers(sql);
  for (const row of rows) {
    const b=data?.bookings.find(r=>r.id===row.booking);
    const room=b && data.rooms.find(r=>r.id===b.room);
    const reason = b && cancellationReason(b);
    const valid = row.sender===sender && row.expires>now && room && row.snapshot===slot(b) &&
      (reason ? b.owner===row.recipient && /^[a-z0-9][a-z0-9._-]{0,63}@gsps\.edu\.sg$/.test(row.recipient)
              : approvalOwners(b,room,members).includes(row.recipient));
    sql.exec("UPDATE venue_mail SET status=?,at=?,snapshot=NULL WHERE id=? AND status='queued'",
      valid ? 'claimed' : 'cancelled', now, row.id);
    if (!valid) continue;
    // Resolve the current display name at claim time. Email requires no mobile number.
    const fields=approvalFields(b,room,reason ? undefined : lseTeacher(contacts(sql),b.owner)?.name);
    return {
      id:row.id, to:row.recipient, expiresAt:Math.min(row.expires,now+120000),
      text:[
        reason ? 'Your venue booking was cancelled because ' + reason + '.'
          : fields.requester + ' wishes to book a venue requiring your approval:',
        'Venue: ' + fields.venue,
        'Date (Day): ' + fields.day,
        'Time: From ' + fields.start + ' to ' + fields.end,
        '',
        'Sign into GSiS Venue to review this booking.',
        'https://gsis.gsps.edu.sg/v2/venues/?booking=' + fields.booking_suffix,
      ].join('\n'),
    };
  }
  return null;
}
