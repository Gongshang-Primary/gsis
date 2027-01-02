import {verifiedAppliedGrid} from './roster-public-timetable.mjs';
import {uniqueAccounts,dutyAccounts} from './roster-duty-accounts.mjs';
import {morningMaterials,morningDecision,frozenMorning} from './roster-morning.mjs';
import {schedule} from '../public/suite-roster-policy.js';
import {directions} from '../public/roster-notices.js';

// A later notice only replaces earlier evidence for periods the teacher
// was present to see. Preserve older information across partial absences.
function presented(previous,seen) {
  if (!seen || !previous.absentPeriods.length) return previous;
  const cells=JSON.parse(previous.signature),older=JSON.parse(seen.signature);
  for (const p of previous.absentPeriods) cells[p]=older[p];
  return {...previous,signature:JSON.stringify(cells),
    absentPeriods:previous.absentPeriods.filter(p=>seen.absentPeriods.includes(p))};
}

// Removing a period is not a fresh publication of the working plan.
// Keep the remaining timetable on the issued grid, including exposures
// that still require a correction. No job is created by this calculation.
export function partialMorning(sql,record,origins,rules,times,receipt) {
  const earlier=new Map([...origins].filter(([,o])=>o.morning).map(([id,o])=>[id,o.morning]));
  if (!earlier.size) return;
  const entries=new Map();
  const links=new Map([...sql.exec('SELECT staff,detail FROM roster_personal_links WHERE publication=?',record.id)]
    .map(r=>[r.staff,JSON.parse(r.detail)]));
  const day=JSON.parse([...sql.exec('SELECT content FROM roster_public_timetables WHERE publication=? ORDER BY seq',record.id)]
    .map(r=>r.content).join(''));
  const cells=new Map([...earlier].filter(([,n])=>n.material).map(([id,n])=>[id,JSON.parse(n.material.signature)]));
  const materials=frozenMorning(record,day,times,links,rules,cells);
  for (const [staff,note] of earlier) {
    const material=materials.get(staff);
    if (!note.active) {
      if (note.seen) entries.set(staff,{active:false,seen:note.seen});
      continue;
    }
    if (!material || material.issue) throw Error('Check the issued personal timetable before releasing cover.');
    const previous=note.material;
    if (previous.signature===material.signature &&
        JSON.stringify(previous.absentPeriods)===JSON.stringify(material.absentPeriods)) {
      entries.set(staff,note);
      continue;
    }
    const status=receipt(staff,origins.get(staff));
    const seen=submitted(status) ? presented(previous,note.seen) : note.seen;
    const decision=morningDecision(material,{previous,exposures:seen?[{state:'accepted',material:seen}]:[]});
    if (material.timetablePeriods.length || decision.correctionOwed) {
      entries.set(staff,{active:true,material,alreadyShown:!!decision.alreadyShown,
        summary:decision.summary,parts:decision.parts,...(seen && {seen})});
    } else if (seen) entries.set(staff,{active:false,seen});
  }
  return entries;
}

const submitted=status=>['ack','read','sent','accepted','delivered','sending','uncertain'].includes(status);

// Keep this evidence on the server. Only the short list of present
// periods and the reviewed description belong in a message.
export function morningReview(sql,day,record,prior,contacts,times,rules,acknowledged,receipt,now,enabled) {
  const {date,rows,noticeMode}=record;
  const review={entries:new Map(),notices:new Map(),skipped:[]};
  if (day?.staplerDate!==date) return review;
  const today=new Date(now+28800000).toISOString().slice(0,10);
  const grid=verifiedAppliedGrid(sql,day,true);
  const names=new Map(day.staff.map(s=>[s.id,s.name]));
  const skip=(id,reason)=>review.skipped.push({name:names.get(id) || 'Suspended timetable',reason});
  if (!grid?.applied || !grid.baselineSource || times.some((t,p)=>grid.times[p]!==t)) {
    skip(null,'Check the applied plan, original timetable and bell times before sending timetable updates.');
    return review;
  }
  const accounts=uniqueAccounts(contacts);
  const links=new Map();
  const old=dutyAccounts(sql,prior.id);
  const matches=new Set(),recorded=new Set();
  for (const {staff,email,detail} of sql.exec(
    'SELECT staff,email,detail FROM stapler_grid_accounts WHERE day=? AND version=? ORDER BY staff',date,grid.version)) {
    recorded.add(staff);
    if (accounts.get(email)!==staff) {
      skip(staff,'The account has changed since Apply. Check Contacts.');
      continue;
    }
    links.set(staff,JSON.parse(detail));
    if (old?.emails?.get(staff)===email) matches.add(staff);
  }
  for (const id of new Set(accounts.values())) if (names.has(id) && !recorded.has(id))
    skip(id,'No verified account recorded for this Apply.');
  const demands=new Map(schedule(day).demands.map(d=>[d.id,d]));
  let materials;
  try {
    materials=morningMaterials({date,day:grid.applied,baselineSource:grid.baselineSource,
      periodTimes:times,links,absences:day.absences,rows:rows.map(r=>({...r,
        absentStaffIds:demands.get(r.id)?.absentStaffIds,conditionalRules:directions(rules,r)}))});
  } catch {
    skip(null,'Check the applied lessons and original timetable.');
    return review;
  }
  for (const [staff,material] of materials) {
    if (material.issue) {
      if (links.has(staff)) skip(staff,material.issue);
      continue;
    }
    const origin=matches.has(staff) && prior.origins.get(staff);
    const earlier=origin?.morning;
    if (!earlier && !material.timetablePeriods.length) continue;
    const previous=earlier?.active ? earlier.material : undefined;
    const status=previous && (acknowledged.has(staff)?'ack':receipt(staff,origin)?.status);
    const delivered=submitted(status);
    const seen=delivered ? presented(previous,earlier.seen) : earlier?.seen;
    const exposures=seen?[{material:seen,state:delivered?status:'accepted'}]:[];
    const decision=morningDecision(material,{previous,exposures});
    const same=previous && !decision.changedPeriods.length &&
      previous.fullyAbsent===material.fullyAbsent &&
      JSON.stringify(previous.timetablePeriods)===JSON.stringify(material.timetablePeriods);
    // A restored timetable is still a correction when unchanged relief
    // remains on the same day. The teacher needs one combined review.
    const active=!!(material.timetablePeriods.length || decision.correctionRequired ||
      (earlier?.active && decision.canNotify && (seen || (status==='queued' && material.reliefPeriods.length))) ||
      (same && earlier.active && !material.fullyAbsent));
    // A quiet intervening release cannot erase a correction owed for a
    // notice already presented. Retain only the last exposed material.
    // Tomorrow's relief receipt is independent. It is not proof that a
    // teacher was sent or read the following morning's timetable.
    if (!enabled) {
      if (active && decision.canNotify) skip(staff,'Timetable category off');
      if (same && delivered) review.entries.set(staff,earlier);
      else if (seen) review.entries.set(staff,{active:false,seen});
      continue;
    }
    if (today!==date) {
      if (active) skip(staff,'Review timetable changes on the duty date.');
      continue;
    }
    if (active || seen) review.entries.set(staff,{material,active,alreadyShown:!!decision.alreadyShown,summary:decision.summary || (same?earlier.summary:''),
      parts:decision.summary?decision.parts:(same?earlier.parts:undefined),...(seen && {seen})});
    if (!active) continue;
    if (noticeMode==='quiet') continue;
    // The original queue identity remains authoritative on an unchanged
    // issue, including a correction waiting for its first delivery.
    const include=decision.canNotify && (!same || (!status &&
      (noticeMode==='all' || decision.correctionOwed)));
    review.notices.set(staff,include?decision.summary:null);
    if (!include && (noticeMode==='all' || !same))
      skip(staff,decision.reason || (status?'Earlier notice · '+status:'Already reviewed for this release.'));
  }
  return review;
}
