import { uniqueAccounts } from './roster-duty-accounts.mjs';
import { Problem } from './classes.mjs';
import { confirmationDay,readRoster,writeRoster } from './suite-roster-storage.mjs';
import { schoolInterval } from '../public/roster-period-time.js';
import { capReader } from './roster-caps.mjs';
import { preferences } from './wa-settings.mjs';
import { planningClock } from './roster-duty-times.mjs';
import { providerAvailability } from './roster-availability.mjs';
import { withPeerReservations, retireCovered, replaceAgreement } from './roster-exchange.mjs';
import { setupAllocationLogs,recordManualCell } from './roster-allocation-log.mjs';
import { lockStarts } from '../public/roster-issued-hours.js';
import { freezeStarted,schedule } from '../public/suite-roster-policy.js';
import { guardRecessDecisions } from '../public/roster-rules.js';
import { applyCell,cellChange } from '../public/roster-manual.js';

function command(body,user) {
  const cell=body.data.manualCell;
  const {date,id,demandId,action,staffId}=cell || {};
  if (Object.keys(body.data).length!==1 || body.expectedRole!==user.role ||
      !Number.isSafeInteger(body.revision) || body.revision<1 ||
      typeof date!=='string' || !/^20\d\d-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date ||
      typeof id!=='string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ||
      typeof demandId!=='string' || !demandId ||
      !['assign','combine','replacePeer','skip','resume','clear'].includes(action) ||
      (['assign','combine','replacePeer'].includes(action) ? typeof staffId!=='string' || !staffId : staffId!==null) ||
      Object.keys(cell).some(k=>!['id','date','demandId','action','staffId'].includes(k)))
    throw new Problem('Submit one valid manual decision.');
  return {date,id,demandId,action,staffId};
}

// Cross only independently committed changes for other cells on this day.
// Checking every intervening revision catches even an A to B to A change.
function changesSince(sql,date,demandId,from,to) {
  if (from===to) return [];
  const changes=[];
  for (const r of sql.exec('SELECT revision,date,demand,receipt FROM roster_manual_receipts WHERE revision>? AND revision<=? ORDER BY revision',from,to)) {
    if (r.revision!==from+changes.length+1 || r.date!==date || r.demand===demandId) break;
    changes.push(JSON.parse(r.receipt));
  }
  if (from+changes.length!==to) throw new Problem('Roster changed. Refresh and check this lesson again.',409);
  return changes;
}

// Called only inside the Suite transaction. No publication, recipient changes
// or notification scheduling are part of a draft allocation decision.
export function manualCommit(sql,user,body,revision,now=Date.now(),checkLock) {
  const c=command(body,user);
  const {date,demandId,id,action}=c;
  const scoped=confirmationDay(sql,date);
  const data=scoped?.data ?? readRoster(sql);
  const day=data.days?.[date];
  if (!day || (user.role!=='admin' && !data.onDuty?.[date]?.includes(user.email)))
    throw new Problem('Only the assigned duty officer or administrator can edit this date.',403);
  sql.exec(`CREATE TABLE IF NOT EXISTS roster_manual_receipts(
    id TEXT PRIMARY KEY,revision INTEGER UNIQUE,date TEXT,demand TEXT,actor TEXT,command TEXT,receipt TEXT)`);
  const [prior]=sql.exec('SELECT actor,command,receipt FROM roster_manual_receipts WHERE id=?',id);
  const key=JSON.stringify([body.revision,c]);
  if (prior) {
    if (prior.actor!==user.email || prior.command!==key)
      throw new Problem('Receipt belongs to another edit. Refresh Roster.',409);
    return {revision,replay:true,manualReceipt:JSON.parse(prior.receipt)};
  }
  if (action==='replacePeer') {
    if (body.revision!==revision) throw new Problem('Roster changed. Review the peer cover again.',409);
  } else checkLock?.(c);
  const changes=changesSince(sql,date,demandId,body.revision,revision);
  const {change,next,demand,exchange,review}=planCell(sql,user,c,revision,now,data,day);
  if (!change) return {unchanged:true,revision,changes};
  if (review) {
    if (!checkLock) throw new Problem('Review the peer replacement first.',409);
    checkLock({...c,review:review.stamp});
  }
  const receipt={id,revision:revision+1,date,at:now,actor:user.email.split('@')[0],...change};
  if (scoped) scoped.saveAssignments(next,exchange);
  else {
    const previous={...data,exchange,days:{...data.days,[date]:next}};
    writeRoster(sql,previous,data);
  }
  setupAllocationLogs(sql);
  receipt.event=recordManualCell(sql,day,demand,receipt);
  sql.exec('INSERT INTO roster_manual_receipts VALUES(?,?,?,?,?,?,?)',id,receipt.revision,date,demandId,
    user.email,key,JSON.stringify(receipt));
  sql.exec('INSERT OR REPLACE INTO suite_documents VALUES (?,?,?)','roster',receipt.revision,'{}');
  sql.exec('INSERT INTO suite_history VALUES (?,?,?,?,?)','roster',receipt.revision,user.email,now,
    'Manual relief · '+date+' · P'+demand.period+' · '+receipt.action);
  return {revision:receipt.revision,manualReceipt:receipt,changes:[...changes,receipt],
    ...((review || data.exchange?.requests?.some(r=>r.date===date && r.status==='pending')) && {refreshPeers:true})};
}

// The socket sends a preview, never a receipt. Rebuild it from current
// records at commit, including account and timing changes outside Roster.
export function reviewPeerCell(sql,user,{date,demandId,id,staffId},now) {
  const data=confirmationDay(sql,date)?.data ?? readRoster(sql);
  const day=data.days?.[date];
  if (!day || (user.role!=='admin' && !data.onDuty?.[date]?.includes(user.email)))
    throw new Problem('Review your duty access.',403);
  const [doc]=sql.exec("SELECT revision FROM suite_documents WHERE module='roster'");
  const command={date,demandId,id,staffId,action:'replacePeer'};
  return planCell(sql,user,command,doc?.revision,now,data,day).review;
}

function planCell(sql,user,c,revision,now,data,day) {
  const {date,demandId,id,action,staffId}=c;
  if (date<new Date(now+28800000).toISOString().slice(0,10) || day.schoolDay===false)
    throw new Problem('Choose a current or future school day.',409);
  const starts=preferences(sql).timing.periodStarts;
  const issued=planningClock(sql,data,now,user);
  if (issued?.date===date && issued.times?.length===0)
    throw new Problem('Check the saved bell times before editing.',409);
  const project=providerAvailability(sql,data.absenceCalendar || []);
  const pending=new Set();
  const reserved=withPeerReservations({...data,days:{[date]:day}},starts,now,project,pending);
  if (pending.has(demandId))
    throw new Problem('Resolve the pending colleague request before changing this lesson.',409);
  let available=project(freezeStarted(reserved.days[date],lockStarts(date,starts,issued),now));
  if (available.staff.some(p=>p.employmentCapRequired || p.group==='UT' || p.actualWeeklyCap!=null))
    available=capReader(sql,user.role!=='admin')(available).day;
  const state=schedule(available);
  const demand=state.demands.find(d=>d.id===demandId);
  if (!demand || !schoolInterval(starts,demand.period))
    throw new Problem('Check the lesson, relief window and period times.',409);
  let change,next,review,exchange=data.exchange;
  try {
    change=cellChange(available,state,demand,action,staffId);
    if (!change) return {};
    if (action==='replacePeer') {
      const decision=replaceAgreement(exchange,day,state,demand,starts,project,now);
      exchange=decision.exchange;
      change.agreement=decision.agreement;
      const {period,retainedPeriods,decidedAt}=change.agreement;
      const time=schoolInterval(starts,period);
      const balances=change.accounting.map(({staffId,before,after})=>({
        staffId,before:before.remaining,after:after.remaining,warnings:after.warnings,
        daily:!!state.staff.find(p=>p.staffId===staffId)?.dailyAdhoc
      }));
      const profiles=project.profiles();
      const recipient=profiles.find(p=>p.id===staffId);
      if (recipient?.email && uniqueAccounts(profiles).get(recipient.email.trim().toLowerCase())!==staffId)
        throw new Error('Review the replacement teacher’s school account before assigning cover.');
      const details={revision,period,time,retainedPeriods,decidedAt,balances};
      const stamp=JSON.stringify([change.agreement.id,recipient?.email,details,
        change.accounting.map(({after:a})=>[a.relief,a.total,a.consecutive,a.weekly,a.limits])]);
      review={stamp,details:{...details,load:change.accounting[1].after}};
    }
    // Keep the server identity of a completed decision through subsequent
    // drafts and publications. A generic save cannot mint or repurpose it.
    if (change.after?.staffId) change.after.manualReceiptId=id;
    next=applyCell(day,change);
    guardRecessDecisions(next,day);
  } catch (error) {
    throw new Problem(error.message,409);
  }
  return {change,next,demand,exchange:retireCovered(exchange,data.days,{[date]:next},now,project),review};
}
