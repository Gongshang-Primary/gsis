import {manualLoad} from '../public/suite-roster-engine.js';
import {simulatedCell} from './roster-simulation-manual.mjs';
import {simulationNotices} from './roster-simulation-notices.mjs';
import {simulationPeers} from './roster-simulation-peers.mjs';
import {peerHolds} from '../public/roster-peer-clock.js';
import {Problem} from './classes.mjs';
import {planScheduledDraft} from './suite-roster-scheduler.mjs';
import {draftWindow} from '../public/roster-draft-time.js';
import {schedule,freezeStarted,inspectCapacity,periods} from '../public/suite-roster-policy.js';
import {lockStarts} from '../public/roster-issued-hours.js';
import {reliefPeriods} from '../public/roster-periods.js';

const singapore=now=>new Date(now+8*3600000).toISOString().slice(0,16);
const invalid=()=>new Problem('Check the teacher, periods and order of simulation steps.');

function changeAbsence(day,id,selected,individual) {
  if (!id || (individual!==undefined && typeof individual!=='boolean') || !Array.isArray(selected) || selected.some(p=>!Number.isInteger(p) || p<0 || p>16) ||
      selected.length!==new Set(selected).size) throw invalid();
  const existing=day.absences.find(row=>row.staff===id);
  const old=periods(existing?.periods || '');
  if (periods(day.started).some(p=>old.includes(p)!==selected.includes(p)))
    throw new Problem('That period has started. Undo the clock step before changing it.');
  const absences=day.absences.filter(row=>row.staff!==id);
  if (selected.length) absences.push({id:'away'+day.staff.findIndex(p=>p.id===id),staff:id,periods:selected.join(','),...(individual && {individualRequests:true})});
  const next={...day,absences,assignments:[],manualBlank:[],manualNoCover:[],noCoverReasons:{}};
  const marked=day.manualBlank?.length || day.manualNoCover?.length;
  const outcome=!selected.length?'absence cancelled':existing?'absence updated':'absence added';
  if (!day.assignments.length && !marked) return {next,removed:0,outcome};
  const open=new Map(schedule(next).demands.map(d=>[d.id,d]));
  next.manualBlank=(day.manualBlank || []).filter(key=>open.has(key));
  next.manualNoCover=(day.manualNoCover || []).filter(key=>open.has(key));
  for (const key of next.manualNoCover) next.noCoverReasons[key]=day.noCoverReasons[key];
  next.assignments=day.assignments.filter(a=>{
    const row=open.get(a.demandId);
    return row && !(a.staffId===id && selected.includes(row.period));
  });
  const removed=day.assignments.length-next.assignments.length;
  return {next,removed,outcome};
}

// The only public references are positions in this exact snapshot. Preserve
// real keys inside the engine so its priority and tie decisions stay intact.
export function replay(input,events,actor,review,releasePreview) {
  let {issued}=input;
  let starts=lockStarts(input.day.date,input.starts,issued);
  let day=input.day,settled;
  const date=day.date;
  const keys=new Map(day.staff.map(({id},i)=>[id,'T'+(i+1)]));
  const ids=new Map([...keys].map(([id,key])=>[key,id]));
  const peers=simulationPeers({...input,starts},keys,clock=>{
    issued=clock;
    starts=lockStarts(input.day.date,input.starts,issued);
    return starts;
  });
  const notices=simulationNotices(input,keys,peers);
  const log=[],slots=new Set(),runs=[],reasons=new Map();
  const zero=Date.parse(date+'T00:00:00+08:00');
  let now=zero-9*3600000,rules='';
  const context=state=>({day,state,keys,now,starts,peers,step:log.length});
  for (const event of events) {
    if (event?.type==='release') {
      log.push({at:singapore(now),...notices.publish(day,now,log.length,event)});
      day=peers.refreshed(day,now);
      settled=undefined;
      continue;
    }
    if (event?.type==='delivery' || event?.type==='ack') {
      const entry=event.type==='ack'?notices.acknowledge(event,now):notices.deliver(event,now);
      log.push({at:singapore(now),...entry});
      continue;
    }
    if (event?.type==='manual') {
      const state=schedule(day);
      const result=simulatedCell(context(state),event.actor,event.key,event);
      day=result.day;
      settled=undefined;
      const demand=state.demands.find((d,i)=>'D'+(i+1)===event.key);
      if (event.action==='resume') reasons.delete(demand.id);
      else reasons.set(demand.id,result.log.outcome+' by simulated officer');
      log.push({at:singapore(now),...result.log});
      continue;
    }
    if (event?.type==='lineup') {
      log.push({at:singapore(now),...peers.roster(event)});
      continue;
    }
    if (event?.type==='peer') {
      const result=peers.act(day,event,now);
      day=result.day;
      settled=undefined;
      log.push({at:singapore(now),...result.log});
      continue;
    }
    if (event?.type==='absence') {
      const {next,removed,outcome}=changeAbsence(day,ids.get(event.teacher),event.periods,event.individual);
      day=peers.change(day,next,now);
      log.push({outcome,at:singapore(now),teacher:event.teacher,periods:event.periods,removed});
      const retained=new Set([...day.assignments.map(a=>a.demandId),...day.manualBlank,...day.manualNoCover]);
      for (const key of reasons.keys()) if (!retained.has(key)) reasons.delete(key);
      continue;
    }
    if (!['check','advance'].includes(event?.type) || typeof event.time!=='string') throw invalid();
    const instant=Date.parse(event.time+':00+08:00');
    if (!Number.isFinite(instant) || instant<now || instant>=zero+86400000 || singapore(instant)!==event.time)
      throw invalid();
    now=instant;
    day=freezeStarted(day,starts,now);
    day=peers.refreshed(day,now);
    const window=draftWindow(now);
    const at=singapore(now);
    if (event.type==='advance') { log.push({at,outcome:'clock advanced'});continue; }
    if (window?.date!==date) { log.push({at,outcome:'outside schedule'}); continue; }
    if (slots.has(window.start)) { log.push({at,outcome:'slot already checked'}); continue; }
    slots.add(window.start);
    // Once a fill-only check makes no change, the same day cannot
    // allocate more until an edit or a start changes it. The final slot
    // always runs. Timed peer holds must be evaluated at each wake.
    if (!peers.timed() && settled?.day===day && window.label!=='06:29') {
      log.push({...settled.entry,at,slot:window.label});
      continue;
    }
    const result=planScheduledDraft({data:{...peers.data(day),runs},window,now,
      id:'simulation'+log.length,starts,issued,project:peers.project,limit:d=>({day:d,withheld:input.evidence.withheld})});
    const {outcome,report}=result;
    if (report) {
      runs.push({date,at:report.at});
      peers.scheduled(result.exchange);
      day=peers.refreshed({...day,...result.draft},now);
      if (report.review) rules=report.review.rules;
      for (const row of report.review?.rows || []) if (!reasons.has(row.id)) reasons.set(row.id,row.text);
      for (const pick of report.selections || []) reasons.set(pick.demandId,pick.why);
    }
    log.push({at,outcome,slot:window.label,assigned:report?.selections?.length || 0,total:day.assignments.length});
    settled=outcome==='no gaps' || (outcome==='draft' && !report.selections?.length)
      ? {day,entry:log.at(-1)} : undefined;
  }
  const state=schedule(day);
  const window=reliefPeriods(day.policy);
  const capacity=inspectCapacity(state,day.policy,window);
  const balances=new Map(capacity.balances.map(p=>[p.staffId,p]));
  const profiles=new Map(state.staff.map(p=>[p.staffId,p]));
  const assignments=new Map(state.assignments.map(a=>[a.demandId,a]));
  const staff=day.staff.map(person=>{
    const id=person.id,p=profiles.get(id),balance=balances.get(id);
    // Auto floors capacity at zero. Consensual and manual cover can
    // exceed it, so show the signed balance used by the Duty editor.
    const load=manualLoad(p,state.assignments,day.policy);
    return {key:keys.get(id),name:person.name,group:person.group,available:p.available,
      individual:!!day.absences.find(row=>row.staff===id)?.individualRequests,
      absent:periods(day.absences.find(row=>row.staff===id)?.periods || ''),
      opening:p.weekly?.remaining ?? null,remaining:load.remaining,priority:balance?.layer ?? null,
      active:p.active,adHoc:p.dailyAdhoc,support:!!person.contactSupport,
      cap:p.actualWeeklyCap ?? null,occupied:p.actualWeeklyOccupied ?? null};
  });
  const holds=peerHolds(day);
  const blank=new Set(day.manualBlank),waived=new Set(day.manualNoCover);
  const demands=state.demands.map((d,i)=>{
    const a=assignments.get(d.id);
    return {key:'D'+(i+1),period:d.period,subject:d.subject,className:d.classId,venue:d.venueId,
      away:d.absentStaffIds.map(id=>keys.get(id)),cover:keys.get(a?.staffId) || null,charge:a?.charge,
      origin:a?.origin || (blank.has(d.id)?'Manual blank':waived.has(d.id)?'No relief':undefined),
      locked:!!(d.retainedOnly || a?.protected || holds.has(d.id) || state.startedPeriods.includes(d.period) || !window.includes(d.period)),
      hold:holds.has(d.id)?singapore(holds.get(d.id)):null,
      why:a?.origin==='peer'?'Accepted peer cover':holds.has(d.id)?'Tentative peer hold':reasons.get(d.id) || (d.subjectRule?.reliefRequired===false?'No relief required':'')};
  });
  const lessons=day.lessons.filter(row=>!row.suspended).map(row=>({subject:row.subject,className:row.className,
    venue:row.venue,teachers:row.teachers.map(id=>keys.get(id)),periods:periods(row.periods)}));
  const manual=review===undefined ? undefined : simulatedCell(context(state),actor,review);
  const people=peers.result(day,now,actor);
  return {...people,notices:notices.result(day,now,log.length,people.peer.actor,releasePreview),
    ...(manual && {manual}),at:singapore(now),staff,lessons,demands,log,window,rules,
    capacity:capacity.periods.map(row=>({period:row.period,eligible:row.green.map(id=>keys.get(id)),exclusions:row.exclusions}))};
}
