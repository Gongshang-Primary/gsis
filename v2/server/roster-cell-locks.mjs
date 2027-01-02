import { reviewPeerCell } from './roster-manual.mjs';
import { Problem } from './classes.mjs';
import { reportIndex } from './suite-roster-storage.mjs';
import { schedule } from '../public/suite-roster-policy.js';
import { dutyIdentities } from './roster-duty-identity.mjs';
import { cellValue } from '../public/roster-manual.js';

// One selection per tab. Only an authenticated observer of this duty date can
// see the scoped list. A deployment, alarm or hibernation needs no process map.
const lifetime=15000;
const open=ws=>ws.readyState===1;
const sockets=school=>school.ctx.getWebSockets('roster').filter(open);
function send(ws,message) {
  try { ws.send(JSON.stringify(message)); }
  catch { ws.close(1011,'Connection lost'); }
}
const active=(school,ws,s)=>{
  const role=s.sessionId ? school.lookupSession(s.sessionId,'roster') :
    {email:s.email,role:school.entryRole(s.email,'roster')};
  if (school.activeSocket(s) && role?.email===s.email && role.role===s.role) return true;
  ws.close(1008,'Session expired');
  return false;
};
const allowed=(session,date,roster)=>session.role==='admin' ||
  !!roster.data.onDuty?.[date]?.includes(session.email);

function observers(school,date,roster) {
  const list=[];
  for (const ws of sockets(school)) {
    const session=ws.deserializeAttachment();
    if (session?.module!=='roster' || !session.cells || (date && session.cells.date!==date)) continue;
    if (!active(school,ws,session)) continue;
    roster ??= reportIndex(school.sql);
    if (!allowed(session,session.cells.date,roster)) {
      delete session.cells;
      ws.serializeAttachment(session);
      send(ws,{type:'cellAccessLost'});
      continue;
    }
    if (session.cells.lock?.until<=Date.now()) {
      delete session.cells.lock;
      ws.serializeAttachment(session);
    }
    list.push({ws,session,...session.cells});
  }
  return list;
}

export function refreshCellLocks(school,date,change) {
  const list=observers(school,date);
  const groups=new Map();
  for (const row of list) if (row.lock) {
    if (!groups.has(row.date)) groups.set(row.date,[]);
    groups.get(row.date).push({demandId:row.lock.demandId,editor:row.session.email.split('@')[0],
      until:row.lock.until});
  }
  for (const row of list) {
    if (change && row.date===change.date) send(row.ws,{type:'cellSaved',change});
    send(row.ws,{type:'cellLocks',date:row.date,locks:groups.get(row.date) || []});
  }
}

export function releaseSocket(school,ws) {
  const s=ws.deserializeAttachment();
  if (!s?.cells) return;
  const {date,lock}=s.cells;
  delete s.cells;
  if (open(ws)) ws.serializeAttachment(s);
  if (lock) refreshCellLocks(school,date);
}

export async function rosterSocket(school,ws,raw) {
  const s=ws.deserializeAttachment();
  if (!open(ws) || s?.module!=='roster' || !active(school,ws,s)) return;
  if (typeof raw!=='string') return;
  let m;
  try { m=JSON.parse(raw); } catch { return; }
  if (m?.type!=='cell') return;
  const {date,id,demandId,action}=m;
  let review;
  const reply=(ok,message)=>send(ws,{type:'cellReply',id,ok,action,date,message,...(review && {review:review.details})});
  if (action==='leave') return releaseSocket(school,ws);
  if (typeof date!=='string' || !/^20\d\d-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date)
    return reply(false,'Check the duty date.');
  const roster=reportIndex(school.sql,s);
  if (!allowed(s,date,roster)) {
    releaseSocket(school,ws);
    return reply(false,'Check your access for this date.');
  }
  if (action==='watch') {
    if (s.cells?.date!==date) {
      releaseSocket(school,ws);
      s.cells={date};
      ws.serializeAttachment(s);
    }
    return refreshCellLocks(school,date);
  }
  if (typeof id!=='string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) return;
  const prior=s.cells?.date===date && s.cells.lock;
  if (action==='release') {
    if (prior?.id!==id) return;
    delete s.cells.lock;
    ws.serializeAttachment(s);
    return refreshCellLocks(school,date);
  }
  if (action==='renew') {
    if (prior?.id!==id || prior.until<=Date.now()) return reply(false,'Editing time expired. Select this lesson again.');
    prior.until=Math.min(s.expires,Date.now()+lifetime);
  } else if (action==='acquire') {
    if (typeof demandId!=='string' || !demandId) return reply(false,'Check the lesson.');
    const held=observers(school,date,roster).find(row=>row.ws!==ws && row.lock?.demandId===demandId);
    if (held) return reply(false,held.session.email.split('@')[0]+' is editing this lesson.');
    const day=roster.review(date).days[date];
    if (!day || day.schoolDay===false || date<new Date(Date.now()+28800000).toISOString().slice(0,10) ||
        !schedule(day).demands.some(d=>d.id===demandId))
      return reply(false,'This lesson is no longer available. Refresh Roster.');
    const choice=cellValue(day,demandId);
    if (choice?.protected) return reply(false,'This duty is protected.');
    if (choice?.origin==='peer') {
      if (typeof m.staffId!=='string' || !m.staffId) return reply(false,'This duty is protected. Choose a replacement for review.');
      try { review=reviewPeerCell(school.sql,s,m,Date.now()); }
      catch (error) { return reply(false,error instanceof Problem ? error.message : 'Refresh and check the peer agreement.'); }
    }
    if (s.cells?.date!==date) releaseSocket(school,ws);
    s.cells={date,lock:{demandId,id,...(review && {review:review.stamp}),until:Math.min(s.expires,Date.now()+lifetime)}};
  } else return;
  ws.serializeAttachment(s);
  reply(true);
  refreshCellLocks(school,date);
  await school.scheduleExpiry();
}

// The Suite transaction rechecks the exact operation after receipt lookup.
// A lost reply can be recovered after the selection was released.
export function requireCellLock(school,identity,command) {
  for (const ws of sockets(school)) {
    const s=ws.deserializeAttachment(),lock=s?.cells?.lock;
    if (s?.module==='roster' && lock && lock.until>Date.now() && lock.id===command.id &&
        lock.review===command.review &&
        lock.demandId===command.demandId && s.cells.date===command.date &&
        s.sessionId===identity.sessionId && s.email===identity.user.email && active(school,ws,s)) return ws;
  }
  throw new Problem('The editing lock expired. Refresh and select the lesson again.',409);
}

export function committedCell(school,ws,change) {
  const session=ws.deserializeAttachment(),date=session.cells.date;
  delete session.cells.lock;
  ws.serializeAttachment(session);
  refreshCellLocks(school,date,change);
}

// Older full draft clients must also respect an active cell. Compare only
// that decision so unrelated work and reports remain available.
// Even a blank cell may be in use. Compare the scoped lesson as well
// as its decision before the transaction commits a changed timetable.
export function guardAppliedCells(school,before,after) {
  if (!school.ctx.getWebSockets || !before) return;
  let old, next;
  for (const {lock} of observers(school,before.date)) {
    if (!lock) continue;
    old ??= dutyIdentities(before,schedule(before));
    next ??= dutyIdentities(after,schedule(after));
    const id=lock.demandId;
    if (old.get(id)?.key!==next.get(id)?.key ||
        JSON.stringify(cellValue(before,id))!==JSON.stringify(cellValue(after,id)))
      throw new Problem('A duty officer is editing an affected relief lesson. Refresh and apply again.',409);
  }
}

export function guardLockedDraft(school,days) {
  if (!days || !school.ctx.getWebSockets) return;
  const current=new Map();
  for (const {date,lock,session} of observers(school)) {
    if (!lock || !days[date]) continue;
    if (!current.has(date)) current.set(date,reportIndex(school.sql,session).review(date).days[date]);
    const value=day=>day && JSON.stringify(cellValue(day,lock.demandId));
    if (value(days[date])!==value(current.get(date)))
      throw new Problem(session.email.split('@')[0]+' is editing a relief lesson. Refresh before saving.',409);
  }
}
