import { Problem, uuid } from './classes.mjs';
import { unitKey } from '../public/venue-fields.js';
import { periods } from '../public/suite-roster-policy.js';
import { bufferPeriods, minute, periodCount } from '../public/lord-schedule.js';
import { periodTime } from '../public/roster-period-time.js';
import { interval, venueConflict, timetableRows, roomPolicy } from '../public/venue-time.js';

// Deploy owns identity. Venues owns operating rules. Never copy a draft or
// change storage on read. Old manual copies can have a different UUID.
export function register(previous, source) {
  const saved = previous.rooms || [];
  // Missing publication gives no authority to open a legacy local room.
  source ??= [];
  const ids = new Set(source.map(r => r.id));
  const byId = new Map(saved.map(r => [r.id,r]));
  // Unit numbers can be reused after a retirement, merge or split.
  // Only an unchanged physical ID carries settings and reservations.
  const rooms = source.map(({id,unit,name,capacity}) => {
    const existing = byId.get(id);
    if (existing) return { ...existing, unit, name };
    const seats = Number(capacity);
    return { id, unit, name, enabled:false, capacity:Number.isInteger(seats) && seats > 0 && seats <= 10000 ? seats : 0,
      buffer:0, link:'', notes:'', special:false, restricted:false, owners:[] };
  });
  for (const r of saved) if (!ids.has(r.id)) rooms.push({...r,enabled:false});
  const bookings=(previous.bookings || []).map(b=>{
    if (ids.has(b.room) || b.roomLabel || !['Cancelled','Declined'].includes(b.status)) return b;
    const room=byId.get(b.room);
    return room ? {...b,roomLabel:room.unit+' · '+room.name} : b;
  });
  return {rooms,bookings};
}

export function checkRegister(next, previous, deployedIds) {
  const incoming=new Map(next.rooms.map(r=>[r.id,r]));
  const live=new Set(deployedIds);
  const changed=()=>new Problem('The room register is set in Deploy. Refresh Venues to use the latest publication.',409);
  if (incoming.size!==previous.rooms.length) throw changed();
  for (const prior of previous.rooms) {
    const room=incoming.get(prior.id);
    if (!room || room.unit!==prior.unit || room.name!==prior.name) throw changed();
    if (live.has(prior.id)) {
      if (room.link && room.link!==prior.link && !live.has(room.link))
        throw new Problem('Choose a shared space in the published Deploy register.',409);
      continue;
    }
    // Keep historical records. A pair of closed rooms can be unlinked
    // explicitly once both are clear of active bookings and blocks.
    if (JSON.stringify(room)===JSON.stringify(prior)) continue;
    const linked=incoming.get(prior.link);
    if (room.link!=='' || !linked || live.has(linked.id) ||
        prior.enabled || linked.enabled ||
        JSON.stringify(room)!==JSON.stringify({...prior,link:''}) ||
        previous.bookings.some(b=>[prior.id,linked.id].includes(b.room) &&
          ['Confirmed','Pending'].includes(b.status))) throw changed();
  }
}

export function aliases(rooms, source) {
  const units = new Map(), labels = new Map();
  const put = (key,id) => {
    if (!key?.trim()) return;
    const name = unitKey(key);
    if (!labels.has(name)) labels.set(name,new Set());
    labels.get(name).add(id);
  };
  for (const r of rooms) {
    units.set(unitKey(r.unit),[r.id]);
    put(r.name,r.id);
    put(r.unit + ' · ' + r.name,r.id);
    if (unitKey(r.unit) === 'J1-ISH1' || unitKey(r.unit) === 'ISH-1') {
      for (const slot of ['ISH-1A','ISH-1B','ISH-1']) put(slot,r.id);
    }
  }
  for (const r of source || []) put(r.short,r.id);
  for (const [label,ids] of labels) if (!units.has(label)) units.set(label,[...ids]);
  return label => units.get(unitKey(label)) || [];
}

// Roster stores room labels. Only consult earlier publications if today's
// register has no match. A copied plan may reuse the same room IDs.
export function roomResolver(sql, rooms, source, snapshot) {
  const current = aliases(source || rooms,source);
  if (!source) return current;
  // A reviewed edition keeps exact room IDs even when every visible
  // label changes. There is no lookup by name in unrelated drafts.
  let bindings = snapshot?.bindings;
  if (!bindings && snapshot?.edition &&
      [...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='deploy_room_bindings'")].length) {
    const [row] = sql.exec('SELECT data FROM deploy_room_bindings WHERE edition=?', snapshot.edition);
    if (row) bindings = new Map(JSON.parse(row.data));
  }
  // A timetable imported after publication can use a previous label
  // that was not yet present when the active bindings were reviewed.
  if (!uuid(snapshot?.planId)) return label => bindings?.get(unitKey(label)) || current(label);
  const ids = new Set(source.map(r=>r.id).filter(uuid));
  let history;
  return label => {
    const matches = bindings?.get(unitKey(label)) || current(label);
    if (matches.length) return matches;
    if (!history) {
      history = [];
      // Bound the scan before filtering on plan ID, even across plan changes.
      for (const row of sql.exec(`SELECT json_extract(data,'$.venues') AS venues FROM publications
          WHERE rowid BETWEEN ? AND ? AND CASE WHEN json_valid(data) THEN
            json_extract(data,'$.id')=? AND json_type(data,'$.venues')='array' END
          ORDER BY rowid DESC`,
        snapshot.edition-8, snapshot.edition-1, snapshot.planId)) {
        const prior = row.venues && JSON.parse(row.venues);
        if (!Array.isArray(prior)) continue;
        // Older publications may predate the structured room register.
        const valid = prior.filter(r => uuid(r?.id) && typeof r.unit === 'string' && r.unit.trim() &&
          typeof r.name === 'string' && r.name.trim() && (r.short == null || typeof r.short === 'string'));
        history.push(aliases(valid,valid));
      }
    }
    for (const resolve of history) {
      const earlier = resolve(label);
      if (earlier.length) return earlier.filter(id=>ids.has(id));
    }
    return [];
  };
}

// The day record already contains the applied STAPLER replacement. Saved
// versions and relief drafts are not competing sources of room occupancy.
export function occupancy(sql, rooms, source, starts, snapshot, selectedDays) {
  if (!rooms.length || ![...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='suite_roster_data'")].length) return [];
  const resolve = roomResolver(sql, rooms, source, snapshot);
  const ids = (source || rooms).map(r=>r.id);
  const positions = new Map(ids.map((id,i)=>[id,i]));
  // P21 is the last booking slot. A room or a directly linked space may
  // need up to six more periods of anonymous occupancy for turnaround.
  const limits = new Map(rooms.map(r => [r.id, periodCount + bufferPeriods(r)]));
  const byId = new Map(rooms.map(r => [r.id,r]));
  for (const room of rooms) {
    const other = byId.get(room.link);
    if (!other) continue;
    limits.set(room.id, Math.max(limits.get(room.id), periodCount + bufferPeriods(other)));
    limits.set(other.id, Math.max(limits.get(other.id), periodCount + bufferPeriods(room)));
  }
  // Booking slots are fixed, but a lesson runs until the next Roster period.
  const times = Array.from({length:Math.max(...limits.values())},(_,p)=>periodTime(p,starts));
  const days = {}, sources = {};
  function dayRows(day) {
    if (day.schoolDay === false) return;
    const busy = {};
    for (const lesson of day.lessons || []) {
      if (lesson.suspended || !lesson.venue) continue;
      for (const room of resolve(lesson.venue)) {
        const key = positions.get(room);
        for (const p of periods(lesson.periods)) if (p < limits.get(room)) busy[key] |= 1 << p;
      }
    }
    if (Object.keys(busy).length) {
      days[day.date] = busy;
      sources[day.date] = day.staplerDate ? 'suspended' : 'baseline';
    }
  }
  if (selectedDays) {
    selectedDays.forEach(dayRows);
    return {rooms:ids,times,days,sources};
  }
  eachTimetableDay(sql,dayRows);
  return {rooms:ids,times,days,sources};
}

export function eachTimetableDay(sql,dayRows,from = '') {
  let key, chunks = [];
  for (const {part,seq,content} of sql.exec("SELECT part,seq,content FROM suite_roster_data WHERE part GLOB 'day/*' AND part>=? ORDER BY part,seq", 'day/' + from)) {
    if (key !== part) {
      if (key) dayRows(JSON.parse(chunks.join('')));
      key = part;
      chunks = [];
    }
    if (chunks.length !== seq) throw new Problem('Incomplete Roster timetable. Refresh before booking.',409);
    chunks.push(content);
  }
  if (key) dayRows(JSON.parse(chunks.join('')));
}

export function checkOccupancy(data, previous, slots) {
  const rooms = new Map(data.rooms.map(r => [r.id,r]));
  const previousRows = new Map(previous.bookings.map(b => [b.id,b]));
  const priorRooms = new Map(previous.rooms.map(r => [r.id,r]));
  // Either side of a shared space can introduce a new conflict.
  const affected = new Set();
  for (const room of data.rooms) {
    const prior = priorRooms.get(room.id);
    if (room.link !== prior?.link || room.buffer !== prior?.buffer) {
      affected.add(room.id);
      if (room.link) affected.add(room.link);
    }
  }
  for (const room of data.rooms) if (affected.has(room.link)) affected.add(room.id);
  const span = b => interval(rooms.get(b.room),b.date,minute(b.from),minute(b.to));
  const days = new Map();
  for (const b of data.bookings) {
    if (b.kind !== 'Booking' || !['Confirmed','Pending'].includes(b.status)) continue;
    const unchanged = JSON.stringify(previousRows.get(b.id)) === JSON.stringify(b);
    if (unchanged && !affected.has(b.room)) continue;
    const request = span(b);
    if (!days.has(b.date)) days.set(b.date,timetableRows(slots,b.date).filter(b=>rooms.has(b.room)).map(span));
    if (days.get(b.date).some(other => {
      if (!venueConflict(request,other)) return false;
      if (!unchanged) return true;
      // An unrelated settings edit must not be blocked by a preexisting clash.
      const before = priorRooms.get(b.room), prior = priorRooms.get(other.room.id);
      return !before || !prior || !venueConflict({...request,room:before},{...other,room:prior});
    }))
      throw new Problem('The Roster timetable uses this room or a linked space on ' + b.date + '. Refresh and choose another period.',409);
  }
}

// A historical assignment may still exist when Power access is granted.
// Invalidate room lists that showed that room as temporarily closed.
// Revoking Power removes assignments even if access is granted again later.
export function updateOwnerAccess(sql, changed, actor, granted) {
  if (!changed.length) return;
  const [doc] = sql.exec("SELECT revision,data FROM suite_documents WHERE module='venues'");
  if (!doc) return;
  const data = JSON.parse(doc.data);
  let count = 0;
  for (const room of data.rooms || []) {
    if (!room.owners?.some(email => changed.includes(email))) continue;
    count++;
    if (granted) continue;
    room.owners = room.owners.filter(email => !changed.includes(email));
    // Losing access is not an administrator choosing unrestricted booking.
    if (!room.owners.length) room.enabled = false;
  }
  if (!count) return;
  if (granted) sql.exec("UPDATE suite_documents SET revision=revision+1 WHERE module='venues'");
  else sql.exec("UPDATE suite_documents SET data=?,revision=revision+1 WHERE module='venues'",JSON.stringify(data));
  sql.exec("INSERT INTO suite_history VALUES ('venues',?,?,?,?)",doc.revision+1,actor,Date.now(),
    (granted ? 'Restored owner access to ' : 'Removed owner access from ') + count + ' room(s)');
}

export function venueAudit(previous, next, actor) {
  const prior = new Map(previous.bookings.map(b => [b.id,b]));
  const actions = [];
  const rooms=new Map(previous.rooms.map(room=>[room.id,room]));
  for (const room of next.rooms) {
    const before=rooms.get(room.id);
    const oldOwners=new Set(before?.owners || []), owners=room.owners || [];
    const handover=oldOwners.size!==owners.length || owners.some(email=>!oldOwners.has(email));
    const from=before ? roomPolicy(before) : 'new', to=roomPolicy(room);
    if (from===to && !handover) continue;
    const unit=room.unit.replace(/[\r\n\t]/g,' ');
    actions.push('Venue '+unit+' ('+room.id+') '+(from===to ? to : from+' to '+to)+
      (handover ? ', owners changed' : ''));
  }
  for (const b of next.bookings) {
    if (prior.get(b.id)?.status !== 'Pending' || !['Confirmed','Declined'].includes(b.status)) continue;
    actions.push(b.status + ' ' + b.id + (b.owner === actor ? ' (own booking)' : ''));
  }
  const kept = new Set(next.rooms.map(r => r.id));
  for (const r of previous.rooms) if (!kept.has(r.id)) actions.push('Deleted venue ' + r.unit);
  return actions.length ? actions.join(' · ') : 'save';
}

// The draft review and final transaction must use identical room aliases,
// booking windows, linked spaces and turnaround rules.
function timetableConflicts(sql, before, after, starts, now) {
  const [doc] = sql.exec("SELECT revision,data FROM suite_documents WHERE module='venues'");
  if (!doc) return;
  const saved = JSON.parse(doc.data);
  const localNow = now + 8 * 3600000;
  const candidates = saved.bookings.filter(b => after.days?.[b.date] && b.kind === 'Booking' && b.status === 'Confirmed' &&
    Date.parse(b.date) + minute(b.to)*60000 > localNow);
  if (!candidates.length) return;
  const changed = Object.entries(after.days || {}).filter(([date,day]) => {
    const prior = before.days?.[date];
    return day.schoolDay !== false && (prior?.schoolDay === false ||
      JSON.stringify(day.lessons) !== JSON.stringify(prior?.lessons));
  });
  if (!changed.length) return;
  const [snapshot] = sql.exec(`SELECT rowid AS edition, json_extract(data,'$.id') AS planId,
    json_extract(data,'$.venues') AS venues FROM publications ORDER BY rowid DESC LIMIT 1`);
  const source = snapshot?.venues && JSON.parse(snapshot.venues);
  const previous = register(saved,source);
  const index = days => occupancy(sql,previous.rooms,source,starts,snapshot,days);
  const next = index(changed.map(([,day])=>day));
  const old = index(changed.map(([date])=>before.days?.[date]).filter(Boolean));
  if (!next.days) return;
  for (const [date,slots] of Object.entries(next.days))
    for (const key of Object.keys(slots)) slots[key] &= ~(old.days?.[date]?.[key] || 0);
  const rooms = new Map(previous.rooms.map(r=>[r.id,r]));
  const bookings = new Map(previous.bookings.map(b=>[b.id,b]));
  const span = b => interval(rooms.get(b.room),b.date,minute(b.from),minute(b.to));
  const cache = new Map();
  const cancelled = new Map();
  for (const {id} of candidates) {
    const b = bookings.get(id);
    if (!rooms.has(b.room)) continue;
    if (!cache.has(b.date)) cache.set(b.date,timetableRows(next,b.date).filter(row=>rooms.has(row.room)));
    const request = span(b);
    const hit = cache.get(b.date).find(row=>venueConflict(request,span(row)));
    if (!hit) continue;
    cancelled.set(id,{...b,status:'Cancelled',timetableConflict:hit.timetableSource});
  }
  if (!cancelled.size) return;
  return {saved,previous,cancelled,revision:doc.revision,edition:snapshot?.edition || 0};
}

// Return counts only. Never transfer booking details into Roster.
export function venueImpact(sql,day,proposed,starts,now) {
  const date=proposed.date;
  const result=timetableConflicts(sql,{days:{[date]:day}},{days:{[date]:proposed}},starts,now);
  return result ? {count:result.cancelled.size,revision:result.revision,edition:result.edition} : {count:0};
}

// Run inside the Roster save transaction. A stale preview must roll back
// the whole Apply, including its timetable snapshot and editing lease.
export function cancelTimetableConflicts(sql, before, after, starts, actor, now, notify, apply) {
  const result=timetableConflicts(sql,before,after,starts,now);
  if (apply && (result || apply.venueReview?.count)) {
    const review=apply.venueReview;
    if (!result || review?.count!==result.cancelled.size || review.revision!==result.revision ||
        review.edition!==result.edition || review.version!==apply.version || review.date!==apply.date)
      throw new Problem('Venue bookings changed or need review. Refresh the plan and check the cancellations before applying.',409);
  }
  if (!result) return;
  const {saved,previous,cancelled,revision}=result;
  // Roster owns this cancellation only. Projection can close retired
  // rooms or supply historical labels, neither of which is a Roster edit.
  const data = {...saved,bookings:saved.bookings.map(b=>cancelled.get(b.id) || b)};
  const raw = JSON.stringify(data);
  if (new TextEncoder().encode(raw).length > 1800000) throw new Problem('Venue history exceeds storage capacity.');
  sql.exec("UPDATE suite_documents SET data=?,revision=revision+1 WHERE module='venues'",raw);
  sql.exec("INSERT INTO suite_history VALUES ('venues',?,?,?,?)",revision+1,actor,now,
    'Timetable change cancelled ' + cancelled.size + ' booking(s)');
  notify({...previous,bookings:data.bookings},previous,revision+1);
}
