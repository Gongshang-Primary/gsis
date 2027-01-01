import { Problem, uuid } from './classes.mjs';
import { periods } from '../public/suite-roster-policy.js';
import { configuredSchoolDay } from './suite-roster-days.mjs';
import { noticeRoster } from './suite-roster-storage.mjs';
import { contacts } from './wa.mjs';
import { dutyAudience } from './roster-duty-accounts.mjs';
import { noticeDirectory } from './wa-roster.mjs';

// A link grants one teacher's published periods only. It never creates a school
// session or accepts a teacher, publication or date from the unsigned client.
const page = '/v2/roster/external';
const script = '/v2/roster/roster-external.js';
const headers = {
  'Cache-Control':'private, no-store',
  'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff',
  'Cross-Origin-Resource-Policy':'same-origin',
  'X-Robots-Tag':'noindex, nofollow',
};
const reply = (status,error) => Response.json({error},{status,headers});
const denied = () => reply(403,'Check your number or ask the duty officer for a new private link.');
const today = now => new Date(now + 28800000).toISOString().slice(0,10);
const encoded = bytes => btoa(String.fromCharCode(...bytes))
  .replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const digest = async text => encoded(new Uint8Array(
  await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))));
// The second digest binds the issued number to this random token. A directory
// change invalidates the grant for both the previous and replacement number.
const proof = (token,mobile) => Promise.all([digest(token),digest(token+'|'+mobile)]);
function setup(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS roster_external_links(
    digest TEXT PRIMARY KEY, binding TEXT NOT NULL, date TEXT NOT NULL,
    publication TEXT NOT NULL, staff TEXT NOT NULL, expiresAt INTEGER NOT NULL,
    failures INTEGER NOT NULL DEFAULT 0, reviewed INTEGER NOT NULL DEFAULT 0,
    UNIQUE(date,staff))`);
}

function publisher(school,user,body,sessionId) {
  const {date,staff,publication}=body;
  if (!user?.email || user.email!==body.expectedActor ||
      school.suite.role('roster',user.email)!==user.role ||
      (sessionId && school.lookupSession(sessionId,'roster')?.email!==user.email))
    throw new Problem('Access changed. Sign in again.',403);
  if (typeof date!=='string' || !/^20\d\d-\d\d-\d\d$/.test(date) ||
      typeof staff!=='string' || !/^[a-zA-Z0-9_-]{1,54}$/.test(staff) ||
      !uuid(publication) || !['issue','revoke'].includes(body.action))
    throw new Problem('Choose a published ad hoc assignment.');
  const data=noticeRoster(school.sql,date,date);
  if (user.role!=='admin' && !data.onDuty?.[date]?.includes(user.email))
    throw new Problem('Only an administrator or the duty officer can manage links.',403);
  return data;
}

// Only timetable labels are needed. Never forward notes, reasons, contacts,
// editor identity, internal record IDs or other teachers' assignments.
function label(value) {
  if (typeof value!=='string' || value.length>120 || value.includes('@') ||
      value.replace(/\D/g,'').length>=8) return '';
  return value;
}
function current(sql,data,{date,staff,publication},now) {
  const day=data.days?.[date];
  if (date!==today(now) || !configuredSchoolDay(day) || data.visibility?.[date]!==true ||
      data.archive?.findLast(a=>a.date===date)?.id!==publication) return;
  const person=day.staff.find(p=>p.id===staff);
  if (person?.group!=='Daily ad hoc') return;
  const available=new Set(periods(person.available));
  for (const a of day.absences || []) if (a.staff===staff)
    for (const n of periods(a.periods)) available.delete(n);
  const assigned=(data.published?.[date] || []).filter(r=>r.coverStaffId===staff);
  if (!assigned.length || assigned.some(r=>!available.has(r.period))) return;
  const directory=contacts(sql);
  const contact=noticeDirectory(directory)(staff);
  if (!contact || !dutyAudience(sql,directory,publication).canUsePrivateLink(staff)) return;
  return {mobile:contact.mobile, periods:assigned.map(r=>({
    period:r.period,className:label(r.className),subject:label(r.subject),venue:label(r.venue),
  })).sort((a,b)=>a.period-b.period)};
}

export async function manageExternal(school,user,body,sessionId) {
  const {sql}=school;
  const {date,staff,publication}=body;
  const authorise=()=>publisher(school,user,body,sessionId);
  if (body.action==='revoke') return school.ctx.storage.transactionSync(()=>{
    authorise();
    setup(sql);
    const [link]=sql.exec('SELECT publication FROM roster_external_links WHERE date=? AND staff=?',date,staff);
    if (link && link.publication!==publication)
      throw new Problem('The published duties changed. Reload before revoking the current link.',409);
    sql.exec('DELETE FROM roster_external_links WHERE date=? AND staff=? AND publication=?',date,staff,publication);
    return {revoked:true};
  });
  const changed=()=>new Problem('Check today’s published ad hoc duties, availability, school account and unique Contacts mobile.',409);
  const prior=current(sql,authorise(),body,Date.now());
  if (!prior) throw changed();
  const token=encoded(crypto.getRandomValues(new Uint8Array(32)));
  const [key,binding]=await proof(token,prior.mobile);
  return school.ctx.storage.transactionSync(()=>{
    // Hashing yielded to other requests. Recheck the actor, duty and number.
    const now=Date.now();
    if (current(sql,authorise(),body,now)?.mobile!==prior.mobile) throw changed();
    setup(sql);
    const expiresAt=Date.parse(date+'T16:00:00Z'); // Next midnight in Singapore.
    sql.exec('DELETE FROM roster_external_links WHERE expiresAt<=?',now);
    sql.exec(`INSERT OR REPLACE INTO roster_external_links
      (digest,binding,date,publication,staff,expiresAt) VALUES(?,?,?,?,?,?)`,
      key,binding,date,publication,staff,expiresAt);
    return {path:page+'#'+token,expiresAt};
  });
}

const limit=512;
export function rejectExternal(request) {
  const url=new URL(request.url);
  if (request.method!=='POST') return reply(405,'Open the private duty link.');
  if (url.search || request.headers.get('Origin')!==url.origin ||
      request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/json')
    return denied();
  if (Number(request.headers.get('Content-Length'))>limit) return reply(413,'Request too large.');
}
async function readRequest(request) {
  const reader=request.body.getReader();
  const bytes=new Uint8Array(limit);
  let size=0;
  for (;;) {
    const {value,done}=await reader.read();
    if (done) return JSON.parse(new TextDecoder().decode(bytes.subarray(0,size)));
    if (size+value.length>limit) {
      await reader.cancel();
      throw new Problem('Request too large.',413);
    }
    bytes.set(value,size);
    size+=value.length;
  }
}

export async function externalApi(school,request) {
  const invalid=rejectExternal(request);
  if (invalid) return invalid;
  const minute=Math.floor(Date.now()/60000);
  if (school.externalWindow?.minute!==minute)
    school.externalWindow={minute,total:0,counts:new Map()};
  const window=school.externalWindow;
  const ip=request.headers.get('CF-Connecting-IP');
  const attempts=(window.counts.get(ip)||0)+1;
  if (++window.total>600 || attempts>180) return reply(429,'Wait one minute and try again.');
  window.counts.set(ip,attempts);
  let body;
  try { body=await readRequest(request); }
  catch (e) { return reply(e.status===413?413:400,'Check your submission.'); }
  if (!['view','ack'].includes(body?.action) || typeof body.token!=='string' ||
      !/^[\w-]{43}$/.test(body.token) || typeof body.mobile!=='string' ||
      Object.keys(body).some(k=>!['token','mobile','action'].includes(k)))
    return reply(400,'Check your submission.');
  const mobile=body.mobile.replace(/[ +()-]/g,'').replace(/^(?=[89]\d{7}$)/,'65');
  const [key,binding]=await proof(body.token,mobile);
  const {sql}=school;
  try {
    const result=school.ctx.storage.transactionSync(()=>{
      setup(sql);
      const [link]=sql.exec('SELECT * FROM roster_external_links WHERE digest=?',key);
      if (!link) return;
      const now=Date.now();
      const remove=()=>{sql.exec('DELETE FROM roster_external_links WHERE digest=?',key);};
      if (now>=link.expiresAt) return remove();
      // Commit the failure count even when access is denied. The fifth wrong
      // attempt invalidates this link, including across object restarts.
      if (binding!==link.binding) {
        if (link.failures>=4) return remove();
        sql.exec('UPDATE roster_external_links SET failures=failures+1 WHERE digest=?',key);
        return;
      }
      const {date,publication,staff}=link;
      const duty=current(sql,noticeRoster(sql,date,date),link,now);
      if (!duty || duty.mobile!==mobile) return remove();
      if (body.action==='ack') {
        if (!link.reviewed) return;
        sql.exec('INSERT OR IGNORE INTO wa_ack VALUES(?,?,?)',publication,staff,now);
        return {acknowledged:true};
      }
      if (!link.reviewed) sql.exec('UPDATE roster_external_links SET reviewed=1 WHERE digest=?',key);
      const [ack]=sql.exec('SELECT 1 FROM wa_ack WHERE publication=? AND staff=?',publication,staff);
      return {date,periods:duty.periods,acknowledged:!!ack};
    });
    return result ? Response.json(result,{headers}) : denied();
  } catch {
    return reply(503,'Unable to check your duties. Try again.');
  }
}

export async function externalAsset(env,request) {
  const url=new URL(request.url);
  if (!['GET','HEAD'].includes(request.method) || url.search || ![page,script].includes(url.pathname))
    return reply(404,'Not found.');
  const js=url.pathname===script;
  url.pathname=js?'/roster-external.js':'/roster-external';
  const asset=await env.ASSETS.fetch(new Request(url,{method:request.method}));
  if (!asset.ok) return reply(404,'Not found.');
  return new Response(asset.body,{headers:{
    ...headers,
    'Content-Type':js?'text/javascript; charset=utf-8':'text/html; charset=utf-8',
    'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  }});
}
