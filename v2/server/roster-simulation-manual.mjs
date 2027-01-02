import {Problem} from './classes.mjs';
import {replaceAgreement,retireCovered} from './roster-exchange.mjs';
import {cellChange,cellValue,applyCell} from '../public/roster-manual.js';
import {manualLoad} from '../public/suite-roster-engine.js';
import {manualRanks} from '../public/roster-manual-ranks.js';
import {peerHolds} from '../public/roster-peer-clock.js';
import {guardRecessDecisions} from '../public/roster-rules.js';
import {schoolInterval} from '../public/roster-period-time.js';
import {reliefPeriods} from '../public/roster-periods.js';

const invalid=()=>new Problem('Review this lesson again as a simulated duty officer.');
const label={reassign:'Reassigned',assign:'Assigned',combine:'Combined lessons',
  skip:'No relief',clear:'Held unassigned',resume:'Returned to Auto'};

// A demand position can point at a different lesson after an absence edit.
// Check the contextual identity again on replay. Only virtual references
// leave this module. The same policy and consent checks run at both steps.
export function simulatedCell(context,actor,key,event) {
  try { return decide(context,actor,key,event); }
  catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(error.message);
  }
}

function decide({day,state,keys,now,starts,peers,step},actor,key,event) {
  if (!peers.onDuty(actor) || typeof key!=='string') throw invalid();
  const d=state.demands.find((row,i)=>key==='D'+(i+1));
  if (!d || d.retainedOnly || state.startedPeriods.includes(d.period) ||
      !reliefPeriods(day.policy).includes(d.period) || !schoolInterval(starts,d.period) ||
      peerHolds(day).has(d.id)) throw invalid();
  const before=cellValue(day,d.id);
  if (before?.protected) throw invalid();
  const data=peers.data(day);
  const replacement=before?.origin==='peer' &&
    replaceAgreement(data.exchange,day,state,d,starts,peers.project,now);
  const {id:request,retainedPeriods}=replacement?.agreement || {};
  const from=keys.get(before?.staffId) ?? null;
  const places=new Map(state.demands.map((row,i)=>[row.id,i]));
  const identity=JSON.stringify([day.date,step,now,actor,key,d.period,d.subject,d.classId,d.venueId,
    d.absentStaffIds.map(id=>keys.get(id)),before?.origin,from,request,retainedPeriods,
    day.absences.map(a=>[keys.get(a.staff),a.periods,!!a.individualRequests]),
    day.assignments.map(a=>[places.get(a.demandId),keys.get(a.staffId),a.origin,a.charge]),
    state.peerReservations.map(r=>[keys.get(r.staffId),r.periods]),
    day.manualBlank?.map(id=>places.get(id)),day.manualNoCover?.map(id=>places.get(id))]);
  if (!event) {
    const ranks=manualRanks(day,state,d.id);
    const candidates=ranks.map(({id,tier,before,after,why,unavailable,daily,combine})=>({
      key:keys.get(id),tier,before,after,why,unavailable,daily,combine,
    }));
    let released;
    if (replacement) {
      const p=state.staff.find(person=>person.staffId===before.staffId);
      released={before:manualLoad(p,state.assignments,day.policy).remaining,
        after:manualLoad(p,state.assignments.filter(a=>a.demandId!==d.id),day.policy).remaining};
    }
    return {key,identity,candidates,request,retainedPeriods,from,released,origin:before?.origin};
  }
  const {action,to}=event;
  const target=day.staff.find(p=>keys.get(p.id)===to);
  const assign=['assign','combine','replacePeer'].includes(action);
  if (event.identity!==identity || (assign ? !target : to!==null) ||
      (!!replacement !== (action==='replacePeer'))) throw invalid();
  const decision=cellChange(day,state,d,action,target?.id ?? null);
  if (!decision) throw invalid();
  if (decision.after?.staffId) decision.after.manualReceiptId='M'+(step+1);
  const next=applyCell(day,decision);
  guardRecessDecisions(next,day);
  peers.scheduled(retireCovered(replacement?.exchange || data.exchange,data.days,{[day.date]:next},now,peers.project));
  const balances=decision.accounting.map(({staffId,before,after})=>({
    key:keys.get(staffId),before:before.remaining,after:after.remaining,load:after,
  }));
  return {day:peers.refreshed(next,now),log:{outcome:replacement?'Replaced peer cover':label[decision.action],
    manual:{actor,from,to,request,retainedPeriods,balances,period:d.period,subject:d.subject,className:d.classId}}};
}
