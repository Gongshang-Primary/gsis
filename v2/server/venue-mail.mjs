import { createRemoteJWKSet, jwtVerify } from 'jose';
import { uuid } from './classes.mjs';
import { lseTeacher } from './wa-roster.mjs';
import { contacts } from './wa-directory.mjs';
import { approvalFields, approvalOwners, cancellationReason, noticeRoom, notifiedOwners, venueMembers } from './wa-venues.mjs';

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
        return {ok:true,job:claimVenueMail(sql,now,sender,env.VENUE_MAIL_RECEIPTS==='true')};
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
  sql.exec('CREATE TABLE IF NOT EXISTS venue_mail_poll(id INTEGER PRIMARY KEY, sender TEXT, at INTEGER)');
}
// Exclude purpose and contact details from the pending payload. A later booking
// revision supersedes the old job even if only the private purpose changed.
// Preserve the original snapshot format for pending approvals.
const slot = b => JSON.stringify([b.room,b.date,b.from,b.to,b.kind,b.status,
  ...(cancellationReason(b) ? [b.timetableConflict] : [])]);
const schoolAddress=address=>/^[a-z0-9][a-z0-9._-]{0,63}@gsps\.edu\.sg$/.test(address) &&
  !address.includes('..') && !address.includes('.@');

// No addresses, booking IDs or content leave the queue. Show recent
// outcomes and all waiting work even if the timer has stopped.
export function venueMailHealth(sql,env,now=Date.now()) {
  const enabled=venueMailConnected(env);
  const result={enabled,receipts:enabled && env.VENUE_MAIL_RECEIPTS==='true',counts:{}};
  const tables=new Set([...sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('venue_mail','venue_mail_poll')")].map(r=>r.name));
  if (enabled && tables.has('venue_mail_poll')) {
    const [poll]=sql.exec('SELECT at FROM venue_mail_poll WHERE id=1 AND sender=?',env.VENUE_MAIL_EMAIL);
    if (poll) result.lastPoll=poll.at;
  }
  if (tables.has('venue_mail')) {
    const since=now-86400000;
    for (const {outcome,total,oldest} of sql.exec(`
      SELECT CASE WHEN status='claimed' AND at<? THEN 'uncertain'
                  WHEN status='queued' AND expires<=? THEN 'expired'
                  ELSE status END AS outcome,count(*) AS total,min(at) AS oldest
      FROM venue_mail WHERE at>=? OR status IN ('queued','claimed') GROUP BY outcome`,
      now-600000,now,since)) {
      result.counts[outcome]=total;
      if (outcome==='queued') result.oldest=oldest;
    }
  }
  return result;
}

export function venueMailQueue(sql,revision,now,sender,directory) {
  const checked=new Map();
  let ready=false;
  return (booking,recipient,expires,role)=>{
    if (!ready) { setup(sql); ready=true; }
    let status='queued',snapshot=slot(booking);
    if (role) {
      // Bind a new receipt to the exact Contacts identity as well as
      // its school address. A reassigned mailbox cannot inherit a job.
      if (!checked.has(recipient)) checked.set(recipient,
        schoolAddress(recipient) && lseTeacher(directory,recipient)?.id);
      const staff=checked.get(recipient);
      if (staff) snapshot=JSON.stringify({slot:snapshot,role,staff});
      else { status='blocked'; snapshot=null; }
    }
    sql.exec("UPDATE venue_mail SET status='cancelled',snapshot=NULL WHERE booking=? AND recipient=? AND revision<? AND status='queued'",
      booking.id,recipient,revision);
    sql.exec("INSERT OR IGNORE INTO venue_mail VALUES(?,?,?,?,?,?,?,?,?)",
      crypto.randomUUID(),booking.id,revision,recipient,sender,status,now,expires,snapshot);
  };
}

function claimVenueMail(sql,now,sender,receipts) {
  sql.exec('INSERT OR REPLACE INTO venue_mail_poll VALUES(1,?,?)',sender,now);
  sql.exec("UPDATE venue_mail SET status='uncertain' WHERE status='claimed' AND at<?",now-600000);
  const rows=[...sql.exec("SELECT * FROM venue_mail WHERE status='queued' ORDER BY at,rowid LIMIT 50")];
  if (!rows.length) return null;
  const [saved]=sql.exec("SELECT data FROM suite_documents WHERE module='venues'");
  const data=saved && JSON.parse(saved.data);
  const members=venueMembers(sql);
  const bookings=new Map(data?.bookings.map(b=>[b.id,b]));
  let directory;
  const teacher=address=>lseTeacher(directory ??= contacts(sql),address);
  for (const row of rows) {
    const b=bookings.get(row.booking);
    const room=noticeRoom(data,b);
    const reason = b && cancellationReason(b);
    // Original approval and timetable jobs use an array snapshot.
    // Never downgrade an identity bound receipt to the older route.
    const receipt=row.snapshot?.startsWith('{') && JSON.parse(row.snapshot);
    let valid=row.sender===sender && row.expires>now && room && b.kind==='Booking' &&
      (receipt ? receipt.slot : row.snapshot)===slot(b) && schoolAddress(row.recipient);
    const holder=b?.owner===row.recipient;
    if (valid && receipt) {
      valid=receipts && receipt.staff===teacher(row.recipient)?.id &&
        (receipt.role==='holder' ? holder && ['Confirmed','Cancelled'].includes(b.status) :
          receipt.role==='withdrawal' ? holder && b.status==='Cancelled' && !reason :
          receipt.role==='owner' && notifiedOwners(b,room,members).includes(row.recipient));
    } else if (valid) {
      valid=reason ? !receipts && holder : approvalOwners(b,room,members).includes(row.recipient);
    }
    sql.exec("UPDATE venue_mail SET status=?,at=?,snapshot=NULL WHERE id=? AND status='queued'",
      valid ? 'claimed' : row.expires<=now ? 'expired' : 'cancelled', now, row.id);
    if (!valid) continue;
    const fields=approvalFields(b,room,holder ? undefined : teacher(b.owner)?.name);
    let heading;
    if (receipt?.role==='withdrawal') heading='Your venue booking request was withdrawn.';
    else if (b.status==='Cancelled') heading='Your venue booking was cancelled' + (reason ? ' because '+reason : '') + '.';
    else if (b.status==='Confirmed') heading=holder ? 'Your venue booking is confirmed.' :
      fields.requester+' has a confirmed venue booking.';
    else heading=fields.requester+' wishes to book a venue requiring your approval:';
    return {
      id:row.id, to:row.recipient, expiresAt:Math.min(row.expires,now+120000),
      text:[
        heading,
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
