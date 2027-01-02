import { reserveUntil } from '../public/roster-peer-clock.js';
import { reportNoteLimit, validReportNote } from '../public/roster-report-size.js';
// Only school accounts uniquely linked to a roster staff ID can act for it.
// Keep personal instructions out of public rows, run reports and Drive exports.
import { periods, schedule, requireThat } from '../public/suite-roster-policy.js';
import { matchesReviewedLesson, combinationMatches, combinationLabel, lessonLabel, lessonScope } from '../public/roster-arrangements.js';
import { startFor, defaultPeriodStarts, instructionForNotice } from './wa-roster.mjs';
import { schoolInterval } from '../public/roster-period-time.js';
import { absenceOwner } from './roster-duty-accounts.mjs';
import { arrangementLinks, confirmationOwner } from './roster-arrangement-links.mjs';
import { newSharedSources } from './roster-shared-sources.mjs';
import { retainedAgreement, demandPeriods, absenceBindings, sameBlock, retireLessons, continueNotes, boundTo } from './roster-lesson-lifecycle.mjs';
import { dutyIdentities } from './roster-duty-identity.mjs';
import { Problem } from './classes.mjs';
import { fitsPeerCover } from './roster-caps.mjs';
const unchanged = day => day;
const peerSchedule = (day,project) => schedule((project.peer || project)(day));
const currentDate = (now) => new Date(now + 28800000).toISOString().slice(0, 10);
function directory(rows) {
  const people = new Map(),
    emails = new Map();
  for (const r of rows) {
    const e = r.email?.trim().toLowerCase();
    if (!e?.match(/^[^@\s]+@gsps\.edu\.sg$/)) continue;
    emails.set(e, emails.has(e) ? null : r.id);
    people.set(r.id, { ...r, email: e });
  }
  for (const [id, r] of people) if (emails.get(r.email) !== id) people.delete(id);
  return { people, emails };
}
function blocks(day, staffId, starts, scheduled, project = unchanged) {
  if (!day?.absences?.some((a) => a.staff === staffId)) return [];
  const bindingsFor=absenceBindings(day);
  const separate = new Set(day.absences.filter(a=>a.staff===staffId && a.individualRequests===true)
    .flatMap(a=>periods(a.periods)));
  const state = scheduled || peerSchedule(day,project),
    result = [];
  for (const d of state.demands
    .filter((d) => d.absentStaffIds.includes(staffId))
    .sort((a, b) => String(a.lessonId).localeCompare(String(b.lessonId)) || a.period - b.period)) {
    let block = result.at(-1);
    const scope = lessonScope(d), bindings=bindingsFor(d);
    if (!block || separate.has(d.period) || separate.has(block.last) || block.lesson !== d.lessonId ||
        d.period !== block.last + 1 || block.scope !== scope || block.rows[0].venueId!==d.venueId ||
        JSON.stringify(bindings)!==JSON.stringify(block.bindings)) {
      block = {
        lesson: d.lessonId,
        scope, bindings,
        rows: [],
        first: d.period,
        at: startFor(d, day.date, starts),
        state,
      };
      result.push(block);
    }
    block.rows.push(d);
    block.last = d.period;
  }
  return result.map(block=>describe(block,staffId,day,starts,block.rows));
}

function describe(block,staffId,day,starts,rows) {
  const d=rows[0], first=d.period, last=rows.at(-1).period;
  return {
    ...block,rows,first,last,at:startFor(d,day.date,starts),
    time:schoolInterval(starts ?? defaultPeriodStarts,first,last),
    id:JSON.stringify([staffId,d.lessonId,d.subject,d.classId,d.venueId,
      rows.map(r=>r.id),...(block.scope ? [block.scope] : [])]),
    label:'P'+first+(last===first ? '' : ' to P'+last)+' · '+lessonLabel(d)+' · '+d.subject,
  };
}

// Instructions always belong to the original lesson. Only a new offer can
// use a smaller span. Never reinterpret an old request as the remaining rows.
function offerBlocks(data,day,staff,block,now,starts,project,people) {
  if (block.rows.length===1) return [block];
  const runs=[];
  for (const row of block.rows) {
    const single={...block,at:startFor(row,day.date,starts),rows:[row]};
    if (!open(data,day.date,single,now) ||
        pendingFor(data,day.date,single,now,starts,project,people)) continue;
    if (runs.at(-1)?.at(-1).period!==row.period-1) runs.push([]);
    runs.at(-1).push(row);
  }
  if (!runs.length || runs[0].length===block.rows.length) return [block];
  return [block,...runs.map(rows=>({...describe(block,staff,day,starts,rows),requestOnly:true,parentId:block.id}))];
}

function reviewedGroup(group,request,day,starts) {
  if (!request.partial) return group;
  const rows=group.rows.filter(d=>request.rows.includes(d.id));
  if (!rows.length || rows.at(-1).period-rows[0].period+1!==rows.length) return;
  return describe(group,request.from,day,starts,rows);
}

function requestBlock(groups,request,day,starts) {
  for (const group of groups) {
    const b=reviewedGroup(group,request,day,starts);
    if (b && sameBlock(request,b)) return b;
  }
}

export function releaseLessonCover(exchange, prior, revised, row, selected, affected, now) {
  return retireLessons(exchange,prior,revised,row,selected,affected,now,blocks);
}

function open(data, date, block, now, request) {
  if (!block || !Number.isFinite(block.at) || now >= block.at || data.visibility?.[date]) return false;
  const day=data.days?.[date];
  if (!day || day.schoolDay===false || day.verified===false) return false;
  const released=now>=reserveUntil(day,block.at,request);
  return block.rows.every(
    (d) =>
      !block.state.startedPeriods.includes(d.period) &&
      !block.state.manualNoCover.includes(d.id) && !block.state.manualBlank?.includes(d.id) &&
      !block.state.assignments.some((a) => a.demandId === d.id && (released || a.origin !== 'automatic' || a.protected)),
  );
}
function eligible(block, id) {
  const s = block.state,
    p = s.staff.find((p) => p.staffId === id);
  return (
    p?.eo &&
    fitsPeerCover(p,s.assignments,block.rows) &&
    block.rows.every(
      (d) =>
        p.available.includes(d.period) &&
        !p.occupied.some((a) => a.period === d.period) &&
        !s.absences.some((a) => a.staffId === id && a.periods.includes(d.period)) &&
        !s.assignments.some(
          (a) => a.staffId === id && a.period === d.period && a.demandId !== d.id,
        ),
    )
  );
}
// The same absence can also be opened through My lessons. A staff ID
// reassigned to a new login cannot reveal or edit the former owner's block.
function ownsBlock(day,block,staffId,confirmed) {
  return day.absences.every(a=>a.staff!==staffId || !block.rows.some(d=>periods(a.periods).includes(d.period))
    || confirmed(a,day.date));
}

function linkedAccounts(proposal, people) {
  return !proposal.reviewRequired && !proposal.retiredAt && !!proposal.reportEmail && !!proposal.recipientEmail &&
    people.get(proposal.from)?.email === proposal.reportEmail &&
    people.get(proposal.staffId)?.email === proposal.recipientEmail;
}

// A combination is reviewed by an officer. A timetable-only colleague is
// a valid choice for that purpose, but a later login is a different choice.
function reviewedAccounts(proposal,people) {
  if (!proposal.reviewed || proposal.reviewRequired || proposal.retiredAt) return false;
  if (!proposal.combine) return linkedAccounts(proposal,people);
  return !!proposal.reportEmail && people.get(proposal.sourceContact || proposal.from)?.email===proposal.reportEmail &&
    people.get(proposal.staffId)?.email===proposal.recipientEmail;
}

function agreementAccounts(request,proposal,people) {
  if (request.proposalId) return proposal && proposal.from===request.from && proposal.staffId===request.to &&
    proposal.date===request.date && !proposal.combine && request.rows.length===1 &&
    proposal.demandId===request.rows[0] && linkedAccounts(proposal,people);
  return !!request.fromEmail && !!request.toEmail &&
    people.get(request.from)?.email===request.fromEmail && people.get(request.to)?.email===request.toEmail;
}

// Contacts can change without a Roster revision. The new publication must
// not transfer an earlier peer agreement or its notes to another account.
// A partial cancellation keeps the original publication account links.
export function guardPeerPublication(data,record,contacts) {
  const rows=record?.rows.filter(row=>row.origin==='peer');
  if (!rows?.length) return;
  const {people}=directory(contacts());
  const agreements=new Map();
  const proposals=new Map(data.exchange?.proposals?.map(p=>[p.id,p]));
  for (const request of data.exchange?.requests || []) {
    if (request.date!==record.date) continue;
    for (const id of request.status==='accepted' ? request.rows : request.retainedRows || [])
      agreements.set(id,request);
  }
  for (const row of rows) {
    const request=agreements.get(row.id);
    if (!request || request.to!==row.coverStaffId || !agreementAccounts(request,proposals.get(request.proposalId),people))
      throw new Problem('A peer agreement cannot be verified. Check both school accounts in Contacts or release the affected periods and review cover before publishing.',409);
  }
}

// Requests are appended in decision order. If hours, links or limits
// recover, an earlier offer must not compete with its replacement.
function overlaps(a,b) {
  return a.date===b.date && (a.block===b.block || a.rows?.some(id=>b.rows?.includes(id)));
}

function appendRequest(requests,request) {
  const prior=requests.map(r=>r.status==='pending' && overlaps(r,request)
    ? {...r,status:'expired',retiredAt:request.at} : r);
  return [...prior,request];
}

// A decision that supersedes an offer ends it in the same transaction.
// Check the prior day too when reopening an older, already occupied cell.
export function retireCovered(exchange,before,days,now,project=unchanged) {
  if (!exchange?.requests?.length) return exchange;
  const decisions=new Map();
  // After the cutoff a volunteer can receive several requests for the
  // same period. Once another lesson takes their time, the expired offer
  // must not reopen when that duty is cancelled. Resolve actual demand
  // periods, including shared and recess rows, without parsing identifiers.
  const byDay=new Map();
  function occupied(source,request) {
    if (!source || !(source.assignments.some(a=>a.staffId===request.to && !request.rows.includes(a.demandId)) ||
        source.absences.some(a=>a.staff===request.to))) return false;
    if (!byDay.has(source)) {
      const state=peerSchedule(source,project);
      const periods=new Map(state.demands.map(d=>[d.id,d.period]));
      const duties=new Map();
      for (const a of state.assignments) {
        if (!duties.has(a.staffId)) duties.set(a.staffId,new Map());
        duties.get(a.staffId).set(a.period,a.demandId);
      }
      byDay.set(source,{periods,duties,state});
    }
    const {periods,duties,state}=byDay.get(source);
    const person=state.staff.find(p=>p.staffId===request.to);
    // A colleague can consent below zero R. A verified employment cap
    // is separate. Do not retire an offer on missing or hidden evidence.
    if (person?.employmentCapRequired && Number.isFinite(person.actualWeeklyCap) &&
        Number.isFinite(person.actualWeeklyOccupied) &&
        !fitsPeerCover(person,state.assignments,request.rows.map(id=>({id})))) return true;
    return request.rows.some(id=>{
      const period=periods.get(id);
      if (state.absences.some(row=>!row.reportOnly && row.staffId===request.to && row.periods.includes(period))) return true;
      const assigned=duties.get(request.to)?.get(period);
      return assigned!==undefined && assigned!==id;
    });
  }
  let changed=false;
  const requests=exchange.requests.map(request=>{
    const date=request.date, day=days[date];
    if (request.status!=='pending' || !day || day===before[date]) return request;
    if (!decisions.has(date)) {
      const closed=new Set(), automatic=new Set();
      for (const source of [before[date],day]) {
        if (!source) continue;
        for (const id of source.manualNoCover || []) closed.add(id);
        for (const id of source.manualBlank || []) closed.add(id);
        for (const a of source.assignments || []) {
          const tentative=a.origin==='automatic' && !a.protected;
          (tentative ? automatic : closed).add(a.demandId);
        }
      }
      decisions.set(date,{closed,automatic});
    }
    const {closed,automatic}=decisions.get(date);
    const released=now>=reserveUntil(day,request.expiresAt ?? Number.MAX_SAFE_INTEGER,request);
    if (!request.rows.some(id=>closed.has(id) || (released && automatic.has(id))) &&
        !occupied(day,request) && !occupied(before[date],request)) return request;
    changed=true;
    return {...request,status:'expired',retiredAt:new Date(now).toISOString()};
  });
  return changed ? {...exchange,requests} : exchange;
}

function pendingFor(data,date,block,now,starts,project,people) {
  const scope={date,block:block.id,rows:block.rows.map(d=>d.id)};
  return data.exchange?.requests?.some(r=>r.status==='pending' && overlaps(r,scope) &&
    status(data,r,now,starts,null,project,people)==='pending');
}

function status(data, r, now, starts, available, project, people, view) {
  const day = data.days?.[r.date];
  if (r.status === 'accepted') {
    if (people && !agreementAccounts(r,r.proposalId && data.exchange?.proposals?.find(p=>p.id===r.proposalId),people))
      return 'unlinked';
    if (!day || !r.rows.every(id=>day.assignments.some(a=>
        a.demandId===id && a.origin==='peer' && a.staffId===r.to))) return 'replaced';
    const groups=available || blocks(day,r.from,starts,null,project);
    const keys=r.appliedBlocks ?? [r.appliedBlock ?? r.block];
    return keys.length && keys.every(block=>requestBlock(groups,{...r,block},day,starts)) ?
      'accepted' : 'replaced';
  }
  if (r.status !== 'pending') return r.status;
  // Older records can contain multiple pending offers for one demand.
  const requests=data.exchange.requests;
  for (let i=requests.length-1; i>=0 && requests[i].id!==r.id; i--)
    if (overlaps(r,requests[i])) return 'expired';
  if (!r.proposalId && (!r.fromEmail || !r.toEmail)) return 'expired';
  if (people && r.fromEmail && (people.get(r.from)?.email !== r.fromEmail ||
      people.get(r.to)?.email !== r.toEmail)) return 'expired';
  if (r.proposalId) {
    const proposal = data.exchange?.proposals?.find(p => p.id === r.proposalId);
    if (!proposal?.reportEmail || !proposal.recipientEmail || (people && !linkedAccounts(proposal, people)) || proposal.combine || proposal.date !== r.date || proposal.from !== r.from ||
        proposal.staffId !== r.to || r.rows.length !== 1 || r.rows[0] !== proposal.demandId ||
        !sameAbsence(day, proposal) || !sourceReport(data, proposal, project)) return 'expired';
  }
  if (r.expiresAt != null && (!Number.isFinite(r.expiresAt) || now >= r.expiresAt)) return 'expired';
  const b = requestBlock(available || blocks(day,r.from,starts,null,project),r,day,starts);
  if (r.time !== undefined && r.time !== b?.time) return 'expired';
  if (!open(data, r.date, b, now, r) || !eligible(b, r.to)) return 'expired';
  if (view) {
    // Older requests can lack a saved cutoff. The first live bell still applies.
    view.expiresAt = Math.min(r.expiresAt ?? b.at, b.at);
    view.reserveUntil=reserveUntil(day,b.at,r);
    view.reliefCharge = b.rows.length;
  }
  return 'pending';
}

// Reserve the lesson and colleague together only until the duty cutoff.
// Rebuild from live rows and the server clock. Never trust a prior projection.
export function withPeerReservations(data, starts, now = Date.now(), project = unchanged, pendingDemands) {
  const days = { ...data.days };
  let changed = false, people;
  for (const [date, day] of Object.entries(days)) {
    if (!Object.hasOwn(day, 'peerReservations')) continue;
    const { peerReservations, ...clean } = day;
    days[date] = clean;
    changed = true;
  }
  const today = currentDate(now), cache = new Map();
  for (const r of data.exchange?.requests || []) {
    const day = days[r.date];
    if (!day || r.status !== 'pending' || r.date < today || data.visibility?.[r.date] ||
        now>=reserveUntil(day,r.expiresAt ?? Number.MAX_SAFE_INTEGER,r)) continue;
    if (!cache.has(r.date)) cache.set(r.date, { state: peerSchedule(day,project), blocks: new Map(), claims: new Map() });
    const entry = cache.get(r.date);
    if (!entry.blocks.has(r.from)) entry.blocks.set(r.from, blocks(day, r.from, starts, entry.state));
    const available = entry.blocks.get(r.from);
    if ((r.proposalId || r.fromEmail) && project.profiles) people ??= directory(project.profiles()).people;
    if (status(data, r, now, starts, available, project, people) !== 'pending') continue;
    const block = requestBlock(available,r,day,starts);
    const until=reserveUntil(day,block.at,r);
    if (now>=until) continue;
    if (!entry.claims.has(r.to)) entry.claims.set(r.to, []);
    for (const row of block.rows) {
      pendingDemands?.add(row.id);
      entry.claims.get(r.to).push({demandId:row.id,period:row.period,until});
    }
  }
  for (const [date, { claims }] of cache) {
    if (!claims.size) continue;
    const peerReservations = [...claims].map(([staffId, holds]) => ({
      staffId, periods: [...new Set(holds.map(h=>h.period))].sort((a,b) => a-b), status: 'pending',holds,
    }));
    days[date] = { ...days[date], peerReservations };
    changed = true;
  }
  return changed ? { ...data, days } : data;
}

function reserved(day, block, recipient,now) {
  return day.peerReservations?.some(r=>r.staffId===recipient &&
    block.rows.some(row=>r.holds ? r.holds.some(h=>h.period===row.period && now<h.until) :
      r.periods.includes(row.period)));
}
function sameAbsence(day, proposal) {
  return !proposal.retiredAt && day?.absences.some(a => a.id === proposal.absenceId && a.staff === proposal.from &&
    periods(a.periods).includes(proposal.period));
}

// A report edit need not change the timetable absence. Match the exact
// reviewed period independently of private notes and unrelated periods.
function sourceReport(data, proposal, project) {
  const {reportId, date, period, reportEmail} = proposal;
  const report = project?.reportFor ? project.reportFor(date, reportId) :
    data.absenceCalendar?.find(row => row.id === reportId && row.date === date);
  if (!reportEmail || !report || report.date !== date || report.email !== reportEmail ||
      report.reliefRequired === false || !report.periods?.includes(period)) return;
  const item = report.plan?.find(row => row.period === period);
  if (item && item.staffId === proposal.staffId && item.lessonId === proposal.lessonId &&
      item.combine === proposal.combine && item.text === proposal.reportText &&
      JSON.stringify(item.lessonDetails) === JSON.stringify(proposal.lessonDetails) &&
      JSON.stringify(item.combineDetails) === JSON.stringify(proposal.combineDetails)) return report;
}

// A proposal is neither a request nor a duty. Recheck both lessons and the
// current booking before displaying a decision or allowing an explicit request.
function proposalState(data, proposal, block, people, now, starts, project) {
  const {date,period,from,staffId:to,combine} = proposal;
  const day = data.days[date];
  const result = (outcome,reason) => ({outcome,reason});
  if (!sameAbsence(day, proposal))
    return result('changed','This period was excluded or the confirmed absence changed.');
  if (proposal.reviewRequired)
    return result('unlinked','The original accounts could not be verified. Review the arrangement again.');
  const demand = block?.rows[0];
  if (!matchesReviewedLesson(proposal,demand) || proposal.demandId !== demand.id ||
      (proposal.bindings && !sameBlock(proposal,block)))
    return result('changed','The reported lesson changed or is no longer available.');
  if (combine && !combinationMatches(day,proposal))
    return result('changed','The colleague’s lesson changed or cannot be verified. Check both classes.');
  const request = data.exchange?.requests?.find(r=>r.proposalId===proposal.id);
  const report = sourceReport(data, proposal, project);
  if (request?.status === 'pending' && !report)
    return result('changed','The original absence changed or was cancelled.');
  if (request) {
    const outcome = status(data,request,now,starts,null,project,people);
    return result(outcome,'Cover request ' + outcome + '.');
  }
  if (!reviewedAccounts(proposal,people))
    return result('unlinked','The teacher or colleague account changed. Review the arrangement again.');
  if (block.state.manualBlank?.includes(demand.id)) return result('closed','Held for manual allocation.');
  if (block.state.manualNoCover.includes(demand.id)) return result('closed','Marked no relief.');
  const assigned = block.state.assignments.find(a=>a.demandId===demand.id);
  if (assigned) {
    if (assigned.staffId !== to) return result('other','Another teacher is assigned.');
    return assigned.charge===0 ? result('combined','Classes combined in Assign Relief.') :
      result('assigned','Cover assigned in Assign Relief.');
  }
  if (!report)
    return result('changed','The original absence changed or was cancelled.');
  if (!open(data,date,block,now)) return result('closed','The period has started or the roster is published.');
  if (reserved(day,block,to,now) || pendingFor(data,date,block,now,starts,project,people))
    return result('reserved','Another cover request is pending.');
  const person = block.state.staff.find(p=>p.staffId===to);
  if (!person?.eo || !person.available.includes(period) ||
      block.state.absences.some(a=>a.staffId===to && a.periods.includes(period)) ||
      block.state.assignments.some(a=>a.staffId===to && a.period===period) ||
      (!combine && !eligible(block,to)))
    return result('unavailable','The colleague is unavailable for this period.');
  if (combine) return result('review','SMC must review both classes in Assign Relief.');
  if (!linkedAccounts(proposal, people))
    return result('unlinked','Check the staff links in Contacts before requesting cover.');
  return result('ready','Ready for review. No request sent.');
}

function proposalBlock(list,item) {
  return list.find(b=>b.first===item.period && b.last===item.period && b.lesson===item.lessonId);
}

// Decline text is never part of a roster snapshot, including the admin's
// editable copy. Read only ids matched to an original participant below.
export function setupPeerReplies(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS roster_peer_replies(request TEXT PRIMARY KEY, reason TEXT NOT NULL)');
}

// The original room is part of the agreed identity, including older
// requests. Do not substitute a room from a later draft or expose the key.
function requestedVenue(request) {
  if (typeof request.block !== 'string') return '';
  try {
    const key = JSON.parse(request.block);
    if (Array.isArray(key) && key[0] === request.from && Array.isArray(key[5]) &&
        typeof key[4] === 'string') return key[4].trim();
  } catch { /* Older requests without a usable key have no verified room. */ }
  return '';
}

function requestViews(data, user, me, people, starts, now, project, sql, onlyDate) {
  const byDate = new Map(), entitled = new Map(), today = currentDate(now), peers=new Map();
  const proposals = new Map((data.exchange?.proposals || []).map(p => [p.id,p]));
  for (const r of data.exchange?.requests || []) {
    if (onlyDate && r.date !== onlyDate) continue;
    const past = r.date < today;
    const proposal = proposals.get(r.proposalId);
    const fromEmail = r.proposalId ? proposal?.reportEmail : r.fromEmail;
    const toEmail = r.proposalId ? proposal?.recipientEmail : r.toEmail;
    // A reused ID is not sufficient to receive a historical request.
    const mine = !!me && me === r.from && fromEmail === user.email;
    const incoming = !!me && me === r.to && toEmail === user.email;
    const duty = !past && (user.role === 'admin' || data.onDuty?.[r.date]?.includes(user.email));
    if (!mine && !incoming && !duty) continue;
    // Past days are absent from the staff draft projection. A historical
    // response is not evidence that the assignment was ultimately published.
    const row = {
      id:r.id, label:r.label, from:r.fromName, to:r.toName, mine, incoming,
      venue:requestedVenue(r), time:r.time || '',
    };
    row.status = past ? (r.status === 'pending' ? 'expired' : r.status)
      : status(data, r, now, starts, null, project, people, row);
    if (past && row.status==='replaced' && r.retainedRows?.length && r.retainedPeriods)
      row.retainedPeriods=r.retainedPeriods;
    if (row.status==='replaced' && r.retainedRows?.length && !past) {
      const day=data.days?.[r.date];
      if (day) {
        if (!peers.has(r.date)) peers.set(r.date,new Map(schedule(day).assignments
          .filter(a=>a.origin==='peer').map(a=>[a.demandId,a])));
        row.retainedPeriods=r.retainedRows.map(id=>peers.get(r.date).get(id))
          .filter(a=>a?.staffId===r.to).map(a=>a.period).sort((a,b)=>a-b);
      }
    }
    if (row.status === 'declined' &&
        ((mine && fromEmail === user.email) || (incoming && toEmail === user.email)))
      entitled.set(r.id, row);
    if (!byDate.has(r.date)) byDate.set(r.date, []);
    byDate.get(r.date).push(row);
  }
  const ids = [...entitled.keys()];
  if (sql) for (let i = 0; i < ids.length; i += 80) {
    const batch = ids.slice(i, i + 80);
    const query = 'SELECT request,reason FROM roster_peer_replies WHERE request IN (' + batch.map(() => '?') + ')';
    for (const {request,reason} of sql.exec(query, ...batch)) entitled.get(request).reason = reason;
  }
  return byDate;
}

export function exchangeView(data, contacts, user, starts, now = Date.now(), project = unchanged, sql, onlyDate) {
  const { people, emails } = directory(contacts),
    me = emails.get(user.email),
    out = {};
  const notes = data.exchange?.notes || [];
  const owns=absenceOwner(sql,data,me,user.email);
  const confirmed=confirmationOwner(sql,data,user.email,project);
  const visibleByDate = requestViews(data,user,me,people,starts,now,project,sql,onlyDate);
  for (const [date, visible] of visibleByDate) out[date] = {blocks:[],requests:visible};
  for (const [date, day] of Object.entries(data.days || {})) {
    if ((onlyDate && date !== onlyDate) || date < currentDate(now)) continue;
    const duty = user.role === 'admin' || data.onDuty?.[date]?.includes(user.email);
    const visible = visibleByDate.get(date) || [];
    const mine = me && day.absences?.some(a=>a.staff===me) && owns(date)
      ? blocks(day, me, starts, null, project).filter(b => ownsBlock(day,b,me,confirmed))
        .flatMap(b=>offerBlocks(data,day,me,b,now,starts,project,people)).map((b) => {
          const pending = pendingFor(data,date,b,now,starts,project,people);
          const choices =
            open(data, date, b, now) && !pending
              ? day.staff
                  .filter((p) => p.id !== me && people.has(p.id) && eligible(b, p.id) && !reserved(day, b, p.id,now))
                  .map(({ id, name }) => ({ id, name }))
              : [];
          return {
            id: b.id,
            ...(b.requestOnly && {requestOnly:true,parentId:b.parentId,periods:'P'+b.first+(b.first===b.last ? '' : ' to P'+b.last)}),
            reserveUntil:reserveUntil(day,b.at),
            label: b.label,
            venue: b.rows[0].venueId || '', time:b.time,
            ...((!Number.isFinite(b.at) || now>=b.at || b.rows.some(d=>b.state.startedPeriods.includes(d.period))) &&
              {instructionsClosed:true}),
            instruction: notes.find((n) => n.date === date && sameBlock(n,b))?.text || '',
            choices,
          };
        })
      : [];
    const proposals = [];
    const byTeacher = new Map();
    let scheduled;
    for (const item of data.exchange?.proposals || []) {
      if (item.date !== date || (!duty && (item.from !== me || item.reportEmail !== user.email))) continue;
      scheduled ??= peerSchedule(day,project);
      if (!byTeacher.has(item.from)) byTeacher.set(item.from,blocks(day,item.from,starts,scheduled));
      const block = proposalBlock(byTeacher.get(item.from),item);
      const cell = duty && block && reviewedAccounts(item,people) &&
        sameAbsence(day,item) && sameBlock(item,block) &&
        block.rows[0].id===item.demandId && matchesReviewedLesson(item,block.rows[0]);
      proposals.push({
        id:item.id, reportId:item.reportId, period:item.period, combine:item.combine,
        ...(block && !item.combine && {reserveUntil:reserveUntil(day,block.at)}),
        fromName:item.fromName, toName:item.toName, label:item.label, at:item.at, atConfirmation:item.atConfirmation,
        venue:requestedVenue(item), time:block && sameBlock(item,block) ? block.time : '',
        ...(item.combineDetails ? {colleagueLesson:combinationLabel(item.combineDetails)} : {}),
        ...(cell ? {from:item.from,demandId:item.demandId} : {}),
        ...proposalState(data,item,block,people,now,starts,project),
      });
    }
    if (mine.length || visible.length || proposals.length)
      out[date] = { blocks: mine, requests: visible, ...(proposals.length ? {proposals} : {}) };
  }
  return out;
}
export function exchangeAction(data, contacts, user, input, starts, now = Date.now(), project = unchanged, sql) {
  return decideExchange(data,contacts,user,input,starts,now,project,{
    sql,identifier:()=>crypto.randomUUID(),
    decline(id,reason) {
      requireThat(sql, 'Refresh before declining this request.');
      sql.exec('INSERT INTO roster_peer_replies VALUES(?,?)',id,reason);
    },
  });
}

// The isolated rehearsal supplies local IDs and a reply sink only. Account,
// lesson, time, availability and charge rules are shared with real requests.
export function decideExchange(data,contacts,user,input,starts,now,project,{sql,identifier,decline}) {
  const { people, emails } = directory(contacts),
    me = emails.get(user.email);
  const { date, id, action, recipientId, text } = input || {},
    day = data.days?.[date];
  if (action === 'requestProposal') {
    const proposal = data.exchange?.proposals?.find(p=>p.date===date && p.id===id);
    const permitted = proposal && ((proposal.from===me && proposal.reportEmail===user.email) ||
      user.role==='admin' || data.onDuty?.[date]?.includes(user.email));
    const block = permitted && day && proposalBlock(blocks(day,proposal.from,starts,null,project),proposal);
    requireThat(block && !proposal.combine && date>=currentDate(now) &&
      proposalState(data,proposal,block,people,now,starts,project).outcome==='ready',
      'This proposal is unavailable. Refresh and review the period.');
    const request = {
      id:identifier(),proposalId:id,date,at:new Date(now).toISOString(),block:block.id,
      label:block.label,time:block.time,bindings:block.bindings,rows:block.rows.map(d=>d.id),status:'pending',expiresAt:block.at,reserveUntil:reserveUntil(day,block.at),
      from:proposal.from,fromName:proposal.fromName,to:proposal.staffId,toName:proposal.toName,
    };
    return withPeerReservations({...data,exchange:{...data.exchange,
      requests:appendRequest(data.exchange.requests || [],request)}},starts,now,project);
  }
  requireThat(
    me && typeof date === 'string' && date >= currentDate(now) && day?.date === date,
    'Check your school account and timetable date.',
  );
  const requests = data.exchange?.requests || [],
    notes = data.exchange?.notes || [];
  const at = new Date(now).toISOString();
  if (action === 'ask' || action === 'instruct') {
    const groups=blocks(day,me,starts,null,project);
    const b = groups.find(group=>group.id===id) || (action==='ask' &&
      groups.flatMap(group=>offerBlocks(data,day,me,group,now,starts,project,people)).find(part=>part.id===id));
    requireThat(b && absenceOwner(sql,data,me,user.email)(date) &&
      ownsBlock(day,b,me,confirmationOwner(sql,data,user.email,project)), 'Refresh your lesson blocks.');
    const record = {
      id: identifier(),
      date,
      at,
      block: id,
      ...(b.requestOnly && {partial:true}),
      bindings:b.bindings,
      from: me,
      label: b.label,
      rows: b.rows.map((d) => d.id),
      fromName: day.staff.find((p) => p.id === me).name,
    };
    if (action === 'instruct') {
      requireThat(Number.isFinite(b.at) && now<b.at && b.rows.every(row=>!b.state.startedPeriods.includes(row.period)),
        'This lesson has started or has no confirmed start time.');
      requireThat(validReportNote(text), 'Use up to '+reportNoteLimit+' characters.');
      const next = notes.filter((n) => n.block !== id || n.date !== date);
      if (text.trim()) {
        if (sql) {
          const [saved]=sql.exec("SELECT revision FROM suite_documents WHERE module='roster'");
          record.senderRevision=(saved?.revision || 0)+1;
        }
        next.push({ ...record, text: text.trim() });
      }
      return { ...data, exchange: { ...data.exchange, requests, notes: next } };
    }
    requireThat(
      open(data, date, b, now) &&
        recipientId !== me &&
        people.has(recipientId) &&
        eligible(b, recipientId) && !reserved(day, b, recipientId,now),
      'This colleague or lesson is unavailable.',
    );
    requireThat(
      !pendingFor(data,date,b,now,starts,project,people),
      'Withdraw the existing request first.',
    );
    // My lessons and the proposal review can reach the same period.
    // Keep a single decision trail whichever entry point was used.
    const proposal = data.exchange?.proposals?.find(p => p.date === date && p.from === me &&
      !p.combine && p.staffId === recipientId && p.demandId === b.rows[0].id && b.first === b.last &&
      proposalState(data, p, b, people, now, starts, project).outcome === 'ready');
    if (proposal) record.proposalId = proposal.id;
    return withPeerReservations({
      ...data,
      exchange: {
        ...data.exchange,
        notes,
        requests: appendRequest(requests,{
          ...record,
          status: 'pending',
          time: b.time,
          ...(!record.proposalId ? {fromEmail:user.email, toEmail:people.get(recipientId).email} : {}),
          to: recipientId,
          toName: day.staff.find((p) => p.id === recipientId).name,
          expiresAt: b.at,reserveUntil:reserveUntil(day,b.at),
        }),
      },
    }, starts, now, project);
  }
  const r = requests.find((r) => r.date === date && r.id === id);
  requireThat(
    r &&
      status(data, r, now, starts, null, project, people) === 'pending' &&
      people.has(r.from) &&
      (action === 'withdraw'
        ? me === r.from
        : ['accept', 'decline'].includes(action) && me === r.to),
    'Request expired or not yours.',
  );
  if (action === 'decline') {
    const reason = input.reason;
    requireThat(typeof reason === 'string' && reason.trim() && reason.length <= 2000,
      'Enter a reason for declining, up to 2000 characters.');
    decline(r.id,reason.trim());
  }
  const outcome = { accept: 'accepted', decline: 'declined', withdraw: 'withdrawn' }[action];
  const next = {
    ...data,
    exchange: {
      ...data.exchange,
      notes,
      requests: requests.map((v) => (v === r ? { ...v, status: outcome, decidedAt: at,
        ...(action === 'decline' && !r.proposalId ? {toEmail:user.email} : {}) } : v)),
    },
  };
  if (action === 'accept') {
    const assignments = [
      ...day.assignments.filter((a) => !r.rows.includes(a.demandId)),
      ...r.rows.map((demandId) => ({ demandId, staffId: me, origin: 'peer' })),
    ];
    const updated = { ...day, assignments };
    const work=dutyIdentities(updated,schedule(updated));
    const accepted=next.exchange.requests.find(item=>item.id===r.id && item.date===date);
    accepted.acceptedWork=r.rows.map(id=>work.get(id).work);
    next.days = { ...data.days, [date]: updated };
  }
  return withPeerReservations(next, starts, now, project);
}
function sameLesson(a,b) {
  return a.id===b.id && a.period===b.period && a.subject===b.subject &&
    (a.classId ?? a.className)===(b.classId ?? b.className) &&
    (a.venueId || a.venue || '')===(b.venueId || b.venue || '') &&
    lessonScope(a)===lessonScope(b);
}

// A peer accepts the original lesson, not every future use of its demand ID.
// The separate release path handles cancellations and unavailable providers.
export function guardPeerCover(before, state, applying=false) {
  const peers=state.assignments.filter(a=>a.origin==='peer');
  if (!peers.length) return;
  requireThat(before,'Accept a peer request first.');
  const prior=new Map(schedule(before).demands.map(d=>[d.id,d]));
  const current=new Map(state.demands.map(d=>[d.id,d]));
  const team=d=>JSON.stringify([[...(d.staffIds || [])].sort(),[...(d.releaseStaffIds ?? d.absentStaffIds)].sort()]);
  for (const {demandId} of peers) {
    const old=prior.get(demandId), next=current.get(demandId);
    const priorLesson=applying && old ? {...old,venueId:next?.venueId} : old;
    requireThat(old && next && sameLesson(priorLesson,next) && old.lessonId===next.lessonId &&
      (applying ? !!old.sharedKey===!!next.sharedKey : old.sharedKey===next.sharedKey) && team(old)===team(next),
      'Resolve peer cover before changing the agreed lesson.');
  }
}
// Check the live block as well as its saved row IDs. Reused IDs after a timetable
// change must never forward instructions to another class.
export function instructions(data, date, row) {
  return (data.exchange?.notes || []).filter(
    (n) =>
      n.date === date &&
      n.rows.includes(row.id) &&
      blocks(data.days?.[date], n.from).some(
        (b) =>
          sameBlock(n,b) &&
          b.rows.some(d => sameLesson(d,row)),
      ),
  );
}
export function exchangeEvents(data, previous, starts, now, publishedStarts) {
  const out = [];
  for (const r of data.exchange?.requests || []) {
    if (
      r.status !== 'pending' ||
      previous.exchange?.requests?.some((x) => x.id === r.id) ||
      status(data, r, now, starts) !== 'pending'
    )
      continue;
    out.push({
      date: r.date,
      id: r.id,
      type: 'mutual_request',
      recipientId: r.to,
      requesterId: r.from,
      status: r.status,
      summary: [r.label,r.time,requestedVenue(r)].filter(Boolean).join(' · '),
      expiresAt: r.expiresAt,
      linkToken: 'Requests',
    });
  }
  for (const n of data.exchange?.notes || []) {
    if (!data.visibility?.[n.date] || n.date < currentDate(now)) continue;
    const existing = previous.exchange?.notes?.some((note) => note.id === n.id || note.id===n.continuedFrom);
    if (
      existing &&
      previous.visibility?.[n.date] &&
      previous.published?.[n.date] === data.published?.[n.date]
    )
      continue;
    const pub = data.archive?.findLast((p) => p.date === n.date);
    if (!pub) continue;
    const hours = publishedStarts?.(pub.id) || starts;
    const targets = new Map();
    for (const row of pub.rows) {
      if (
        !row.coverStaffId ||
        !n.rows.includes(row.id) ||
        !instructions(data, n.date, row).includes(n) ||
        startFor(row, n.date, hours) <= now
      )
        continue;
      if (!targets.has(row.coverStaffId)) targets.set(row.coverStaffId, []);
      targets.get(row.coverStaffId).push(row);
    }
    for (const [staff, rows] of targets) {
      const unchanged =
        previous.visibility?.[n.date] &&
        existing &&
        rows.every((row) =>
          previous.published?.[n.date]?.some((p) => sameLesson(p,row) && p.coverStaffId === staff),
        );
      if (unchanged) continue;
      out.push({
        date: n.date,
        id: n.id + ':' + pub.id,
        type: 'conditional_relief_instruction',
        noteId: n.id,
        absentStaffId: n.from,
        publicationId: pub.id,
        rowId: rows[0].id,
        rowIds: rows.map((r) => r.id),
        instruction: instructionForNotice(n.text),
      });
    }
  }
  return out;
}
export function exchangeCurrent(data, job, starts, now, contacts = [], project=unchanged) {
  const { date, recipient } = job;
  if (job.templateKey === 'mutual_request') {
    const r = data.exchange?.requests?.find((x) => x.id === job.exchangeId && x.date === date);
    return r?.to === recipient.id &&
      status(data, r, now, starts, null, project, directory(contacts).people) === 'pending';
  }
  return (
    data.visibility?.[date] &&
    job.rowIds.every((id) => {
      const row = data.published?.[date]?.find((x) => x.id === id);
      return (
        row?.coverStaffId === recipient.id &&
        instructions(data, date, row).some((n) => n.id === job.exchangeId)
      );
    })
  );
}

// Confirmation keeps a dated review record. Sending a free period request
// and combining classes each require a separate, explicit decision.
export function prepareLessonRequests(data,report,staffId,contacts,starts,project,now=Date.now(),sources=new Map(),sql,revision) {
  if (!report) return data;
  const {date}=report, day=data.days[date];
  let exchange=data.exchange || {};
  if (report.instructionsNA===true) {
    // Only the server can confirm this exact absence. Never infer a choice
    // from missing text or copy a general note into the published timetable.
    const absence=day.absences.at(-1);
    const choice={date,absenceId:absence.id,staffId,reportId:report.id,periods:periods(absence.periods)};
    exchange={...exchange,omissions:[...(exchange.omissions || []),choice]};
    data={...data,exchange};
  }
  if (!report.plan?.length && !exchange.confirmations?.some(c=>c.date===date && c.waiting?.length)) return data;
  const proposals=[...(exchange.proposals || [])], notes=[...(exchange.notes || [])];
  const confirmations=[...(exchange.confirmations || [])];
  const {people,emails}=directory(contacts);
  const at=new Date(now).toISOString();
  const state=peerSchedule(day,project);
  const list=new Map();
  function attach(row,record,item,delayed) {
    const {from,absenceId}=record;
    const {period,lessonId,lessonDetails,staffId:to,combine,combineDetails}=item;
    const proof=record.links.get(period);
    const selected=record.selected.includes(period);
    const verified=proof && proof.teacher===from && proof.source===emails.get(row.email) &&
      proof.owner===row.email && proof.date===date;
    if (selected && proof && !verified && !delayed)
      throw new Problem('The reported teacher’s account or timetable identity changed. Review the report again.',409);
    if (!list.has(from)) list.set(from,blocks(day,from,starts,state));
    const block=proposalBlock(list.get(from),item);
    const demand=block?.rows[0];
    const shared=demand?.sharedKey && demand.absentStaffIds.length>1 ? demand.absentStaffIds : undefined;
    const matching=selected && verified && matchesReviewedLesson(item,demand) &&
      JSON.stringify(shared)===JSON.stringify(proof.shared) && (!delayed || demand.id===delayed.demandId);
    if (!delayed && selected && verified && proof.shared && !demand)
      record.waiting.push({period,source:sources.get(period)});
    const teacher=day.staff.find(p=>p.id===from);
    if (matching && item.text && !notes.some(n=>n.date===date && n.from===from && sameBlock(n,block))) {
      const source=delayed ? delayed.source : sources.get(period);
      notes.push({date,at,block:block.id,bindings:block.bindings,from,fromName:teacher.name,
        absenceId,confirmationRevision:record.revision,label:block.label,rows:[demand.id],
        id:crypto.randomUUID(),text:item.text,...(source ? {source} : {reportId:row.id})});
    }
    if (!to) return;
    const index=proposals.findIndex(p=>p.reportId===row.id && p.period===period &&
        (!selected || p.absenceId===absenceId));
    if (index>=0 && !delayed) return;
    const saved=proposals[index];
    const recipient=people.get(to)?.email;
    const reviewed=verified && proof.recipient===to &&
      (proof.email ? proof.email===recipient : combine && !recipient) && (combine || proof.source===from);
    const proposal={
      id:saved?.id || crypto.randomUUID(),reportId:row.id,absenceId,date,at:saved?.at || at,period,lessonId,lessonDetails,
      // Preserve the original decision. Never attach a later account to a
      // proposal if the reviewed evidence was missing or has since changed.
      reportEmail:row.email,recipientEmail:proof?.email || undefined,reportText:item.text,
      ...(reviewed && combine && proof.source!==from && {sourceContact:proof.source}),
      ...(reviewed && !saved?.reviewRequired ? {reviewed:true} : {reviewRequired:true}),
      from,fromName:teacher.name,staffId:to,toName:day.staff.find(p=>p.id===to)?.name || 'Unknown colleague',
      combine,combineDetails,label:matching ? block.label : 'P'+period,
      ...(matching ? {demandId:demand.id,block:block.id,bindings:block.bindings} : {}),
    };
    proposal.atConfirmation=saved?.atConfirmation || proposalState(data,proposal,block,people,now,starts,project);
    if (index<0) proposals.push(proposal);
    else proposals[index]=proposal;
  }
  if (report.plan?.length) {
    // confirmRelief appends exactly one absence. A confirmation may exclude
    // periods already covered by another record for the same teacher.
    const absence=day.absences.at(-1);
    const record={date,from:staffId,reportId:report.id,absenceId:absence.id,revision,waiting:[],
      links:arrangementLinks(sql,report.id,revision),selected:periods(absence.periods)};
    for (const item of report.plan) attach(report,record,item);
    const {links,selected,waiting,...identity}=record;
    const confirmed=report.plan.map(item=>item.period).filter(period=>selected.includes(period));
    if (confirmed.length) confirmations.push({...identity,periods:confirmed,...(waiting.length && {waiting})});
  }
  // A shared demand may first appear when a different teacher is confirmed.
  // Only a still active, previously reviewed participant can supply its note.
  if (confirmations.some(c=>c.date===date && c.waiting?.length)) {
    for (const prior of newSharedSources(day,staffId)) {
      const i=confirmations.findIndex(c=>c.date===date && c.from===prior.staffId && c.absenceId===prior.absenceId);
      const original=confirmations[i];
      const waiting=original?.waiting?.find(entry=>entry.period===prior.period);
      if (!waiting) continue;
      confirmations[i]={...original,waiting:original.waiting.filter(entry=>entry!==waiting)};
      const row=data.absenceCalendar?.find(r=>r.id===original.reportId && r.date===date);
      const item=row?.plan?.find(p=>p.period===prior.period);
      if (!item || row.reliefRequired===false || !row.periods?.includes(prior.period)) continue;
      const links=arrangementLinks(sql,row.id,original.revision);
      attach(row,{...original,links,selected:[prior.period]},item,{...prior,...waiting});
    }
  }
  return {...data,exchange:{...exchange,requests:exchange.requests || [],notes,confirmations,
    ...(proposals.length ? {proposals} : {})}};
}
// An accepted duty and a pending question are different commitments.
// Keep original IDs, recipients, decisions and timestamps. A pending
// question cannot silently shrink or reappear when a card is restored.
export function planExchange(data,before,day,{starts,now,project,originalProject,old,current}) {
  const exchange=data.exchange;
  const date=day.date;
  const here=row=>row.date===date;
  const affected=new Set([...old.keys()].filter(id=>old.get(id).work!==current.get(id)?.work));
  const retiredAt=new Date(now).toISOString();
  const changed={...data,days:{...data.days,[date]:day}};
  const earlier=new Map(), later=new Map();
  let priorState,nextState,numbers;
  function prior(id) {
    if (!earlier.has(id)) earlier.set(id,blocks(before,id,starts,priorState ??= peerSchedule(before,originalProject)));
    return earlier.get(id);
  }
  function revised(id) {
    if (!later.has(id)) later.set(id,blocks(day,id,starts,nextState ??= peerSchedule(day,project)));
    return later.get(id);
  }
  const {notes,retiredNotes}=continueNotes(exchange,here,affected,retiredAt,prior,revised);
  const peers=new Map(day.assignments.filter(a=>a.origin==='peer').map(a=>[a.demandId,a.staffId]));
  const approved=new Set();
  const proposals=exchange.proposals?.map(p=>{
    if (!here(p) || p.retiredAt) return p;
    const block=proposalBlock(revised(p.from),p);
    if (!affected.has(p.demandId) && sameAbsence(day,p) &&
        matchesReviewedLesson(p,block?.rows[0]) && (!p.combine || combinationMatches(day,p))) return p;
    return {...p,retiredAt};
  });
  const linked=new Map(proposals?.map(p=>[p.id,p]));
  let people;
  const requests=exchange.requests?.map(r=>{
    if (!here(r)) return r;
    if (r.status==='pending') {
      const block=revised(r.from);
      people ??= directory(project.profiles()).people;
      if (!r.rows.some(id=>affected.has(id)) && !linked.get(r.proposalId)?.retiredAt &&
          status(data,r,now,starts,prior(r.from),originalProject,people)==='pending' &&
          status(changed,r,now,starts,block,project,people)==='pending') return r;
      return {...r,status:'expired',retiredAt};
    }
    const active=r.status==='accepted' ? r.rows : r.retainedRows;
    if (!active?.length) return r;
    const retainedRows=active.filter(id=>peers.get(id)===r.to && !affected.has(id));
    for (const id of retainedRows) {
      requireThat(!approved.has(id),'Review conflicting peer agreements.');
      approved.add(id);
    }
    if (retainedRows.length===active.length) {
      if (r.status!=='accepted') return r;
      // A room edit can split one continuous lesson into distinct blocks.
      // Keep the accepted scope only for a complete partition. Never
      // expand it to cover an adjacent lesson in the same class.
      const groups=revised(r.from).map(b=>reviewedGroup(b,r,day,starts)).filter(b=>b && boundTo(r,b) && b.rows.every(d=>r.rows.includes(d.id)));
      if (groups.flatMap(b=>b.rows).length===r.rows.length) {
        const {appliedBlock,appliedBlocks,...original}=r;
        if (groups.length===1) return groups[0].id===r.block ? original : {...original,appliedBlock:groups[0].id};
        return {...original,appliedBlocks:groups.map(b=>b.id)};
      }
    }
    return retainedAgreement(r,retainedRows,retiredAt,numbers ??= demandPeriods(nextState ??= peerSchedule(day,project)));
  });
  requireThat(approved.size===peers.size,'Review the original peer agreements.');
  return {...exchange,...(requests && {requests}),...(notes && {notes}),
    ...(retiredNotes.length && {retiredNotes}),...(proposals && {proposals})};
}

export function verifiedPeerRows(data,day,project) {
  const peers=day.assignments.filter(a=>a.origin==='peer');
  if (!peers.length) return;
  const rows=new Map(), proposals=new Map(data.exchange?.proposals?.map(p=>[p.id,p]));
  const {people}=directory(project.profiles());
  for (const request of data.exchange?.requests || []) {
    if (request.date!==day.date) continue;
    for (const id of request.status==='accepted' ? request.rows : request.retainedRows || []) {
      requireThat(!rows.has(id),'Review conflicting peer agreements.');
      rows.set(id,request);
    }
  }
  const valid=new Set();
  for (const {demandId,staffId} of peers) {
    const request=rows.get(demandId);
    requireThat(request?.to===staffId,'Review the original peer agreements.');
    if (agreementAccounts(request,proposals.get(request.proposalId),people)) valid.add(demandId);
  }
  return valid;
}
// An accepted block records the original response. Replacement retires only
// the named commitments. Never infer acceptance from the duty ID alone.
function agreedRows(r) {
  return r.status==='accepted' ? r.rows : r.status==='replaced' ? r.retainedRows || [] : [];
}

function trimAgreement(r,removed,periods,now) {
  const retainedRows=agreedRows(r).filter(id=>!removed.has(id));
  return retainedAgreement(r,retainedRows,new Date(now).toISOString(),periods);
}

// A full draft can release conflicting future cover only after the service
// has checked the conflict. Preserve that outcome in later historical views.
export function retireReleasedPeers(exchange,before,after,now) {
  if (!exchange?.requests?.length) return exchange;
  const changes=new Map();
  for (const [date,day] of Object.entries(before || {})) {
    const next=after?.[date];
    if (!next || day===next) continue;
    const prior=day.assignments?.filter(a=>a.origin==='peer') || [];
    if (!prior.length) continue;
    const current=new Map((next.assignments || []).filter(a=>a.origin==='peer').map(a=>[a.demandId,a.staffId]));
    const removed=new Map(prior.filter(a=>current.get(a.demandId)!==a.staffId).map(a=>[a.demandId,a.staffId]));
    if (removed.size) changes.set(date,{removed,day});
  }
  if (!changes.size) return exchange;
  const requests=exchange.requests.map(r=>{
    const change=changes.get(r.date);
    if (!change) return r;
    const removed=new Set(agreedRows(r).filter(id=>change.removed.get(id)===r.to));
    if (!removed.size) return r;
    change.periods ??= demandPeriods(schedule(change.day));
    return trimAgreement(r,removed,change.periods,now);
  });
  return {...exchange,requests};
}

export function replaceAgreement(exchange,day,state,demand,starts,project,now) {
  const active=(exchange?.requests || []).filter(r=>r.date===day.date && agreedRows(r).length);
  const matches=active.filter(r=>agreedRows(r).includes(demand.id));
  const r=matches[0];
  const error='Review the original peer agreement, lesson and accounts before replacing cover.';
  requireThat(day.schoolDay!==false && day.verified!==false && matches.length===1 && r.id &&
    exchange.requests.filter(item=>item.id===r.id).length===1 &&
    typeof r.at==='string' && typeof r.decidedAt==='string' &&
    Date.parse(r.at)<=Date.parse(r.decidedAt) && Date.parse(r.decidedAt)<=now &&
    (r.expiresAt==null || (Number.isFinite(r.expiresAt) && Date.parse(r.decidedAt)<r.expiresAt)) &&
    r.bindings?.length && (r.status!=='accepted' || !r.retiredAt),error);
  const parse=key=>{
    let saved;
    try { saved=JSON.parse(key); } catch { requireThat(false,error); }
    requireThat(Array.isArray(saved?.[5]) && saved[0]===r.from,error);
    return saved;
  };
  requireThat(JSON.stringify(parse(r.block)[5])===JSON.stringify(r.rows) &&
    new Set(r.rows).size===r.rows.length,error);
  const {people}=directory(project.profiles());
  const proposals=exchange.proposals?.filter(p=>p.id===r.proposalId) || [];
  requireThat((!r.proposalId || proposals.length===1) && agreementAccounts(r,proposals[0],people),error);
  const rows=agreedRows(r);
  const assignments=new Map(day.assignments.filter(a=>a.origin==='peer').map(a=>[a.demandId,a.staffId]));
  const groups=blocks(day,r.from,starts,state);
  const work=dutyIdentities(day,state);
  const evidence=(r.appliedBlocks || [r.appliedBlock || r.block]).map(parse);
  const applied=evidence.flatMap(saved=>saved[5]);
  requireThat(applied.length===r.rows.length && new Set(applied).size===applied.length &&
    r.rows.every(id=>applied.includes(id)),error);
  const periods=new Map();
  for (const id of rows) {
    requireThat(r.rows.includes(id) && assignments.get(id)===r.to && !periods.has(id) &&
      !active.some(other=>other!==r && agreedRows(other).includes(id)),error);
    const group=groups.find(b=>b.rows.some(d=>d.id===id));
    // On a partial release the original block may have split. Compare only
    // this surviving lesson against its saved original or applied scope.
    requireThat(group && boundTo({from:r.from,bindings:r.bindings,absenceId:r.absenceId},group),error);
    const lesson=group.rows.find(d=>d.id===id);
    // Earlier agreements retain their original block and absence checks.
    // New acceptances also record the full team and shared lesson origin.
    if (r.acceptedWork) requireThat(r.acceptedWork[r.rows.indexOf(id)]===work.get(id)?.work,error);
    const single=describe(group,r.from,day,starts,[lesson]).id;
    const saved=evidence.find(block=>block[5].includes(id)).slice();
    saved[5]=[id];
    requireThat(JSON.stringify(saved)===single,error);
    periods.set(id,lesson.period);
  }
  const next=trimAgreement(r,new Set([demand.id]),periods,now);
  return {exchange:{...exchange,requests:exchange.requests.map(item=>item===r ? next : item)},
    agreement:{id:r.id,at:r.at,decidedAt:r.decidedAt,period:demand.period,
      retainedPeriods:[...next.retainedPeriods].sort((a,b)=>a-b)}};
}
