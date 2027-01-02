import {Problem} from './classes.mjs';
import {display,excludedFromRelief,periods} from '../public/suite-roster-policy.js';
import {keepIssuedHours} from '../public/roster-issued-hours.js';
import {schoolInterval} from '../public/roster-period-time.js';
import {personalDay} from '../public/roster-personal-day.js';
import {duties} from './suite-roster-ack.mjs';
import {rosterNotices} from './wa-roster.mjs';
import {receiptOrder} from './wa-receipt-order.mjs';

const stamp=at=>new Date(at+28800000).toISOString().slice(0,16);
const invalid=()=>new Problem('Check the simulated release, duty officer, teacher and message status.');
const assigned=(row,keys)=>({period:row.period,className:row.className,subject:row.subject,
  venue:row.venue,origin:row.origin,cover:keys.get(row.coverStaffId),charge:row.charge,
  groupOnly:row.groupOnly,members:row.members?.map(({className,groupOnly})=>({className,groupOnly}))});
const summary=fields=>fields.change_details || fields.changed_or_cancelled_duties ||
  fields.lesson_period_start_venue || fields.lessons_periods_venues;

// A virtual publication freezes what was visible at that step. This module
// has no SQL, real contact lookup, queue, provider or application session.
export function simulationNotices(input,keys,peers) {
  const {day:{date},notifications={}}=input;
  const byKey=peers.lookup;
  const bells=input.evidence.times ?? Array.from({length:17},(_,p)=>schoolInterval(input.starts,p));
  const people=new Map([...byKey.values()].map(p=>[p.id,p]));
  const emails=new Map([...byKey.values()].map(p=>[p.email,p]));
  const resolve=(id,byEmail)=>byEmail ? emails.get(id) : people.get(id);
  let current,sequence=0;
  const messages=[];
  const checked=actor=>{
    if (!peers.onDuty(actor)) throw invalid();
  };

  function plan(day,now,step,actor,mode) {
    checked(actor);
    if (!['changed','all','quiet'].includes(mode)) throw invalid();
    // A lock can close one period early. A release uses a complete school
    // clock. Keep a previous clock only if a retimed duty already started.
    const times=current?.times ?? (input.issued && keepIssuedHours(input.issued,input.starts,now)
      ? input.issued.times : bells);
    const starts=times.map(t=>t.slice(0,5));
    const rows=display(day);
    if (rows.some(r=>r.coverStaffId && excludedFromRelief(day,r.coverStaffId,r.period))) throw invalid();
    const publication='R'+(sequence+1);
    const record={id:publication,date,rows,at:new Date(now).toISOString()};
    const visible={visibility:{[date]:true},published:{[date]:rows},archive:[record]};
    const before=current?.signatures || new Map(),signatures=duties(rows,[]);
    const ack=new Map(),prior=new Map(),includeUnchanged=new Set();
    for (const [id,signature] of signatures) {
      if (signature!==before.get(id)) continue;
      if (current.ack.has(id)) ack.set(id,current.ack.get(id));
      if (current.prior.has(id)) prior.set(id,current.prior.get(id));
      if (mode==='all') includeUnchanged.add(id);
    }
    // A pending cancellation still belongs to the teacher on a later
    // unchanged release, even though they no longer have an assignment.
    if (current) for (const [id,message] of current.prior)
      if (!before.has(id) && !signatures.has(id)) prior.set(id,message);
    const skipped=[],prepared=[];
    if (mode!=='quiet') {
      const options={mode:'publish',date,now,periodStarts:starts,includeUnchanged,
        reminderMinutes:notifications.reminderMinutes,escalationMinutes:notifications.escalationMinutes,
        data:{...visible,days:{[date]:day}},previous:current?.visible || {},
        onBlocked:({id})=>skipped.push({to:keys.get(id),reason:'No verified account'})};
      for (const job of rosterNotices(options,resolve)) {
        const id=job.recipient.id,to=keys.get(id),kind=job.templateKey;
        const held=messages.find(m=>m.to===to && m.status==='uncertain');
        const reason=held?'Earlier submission uncertain':ack.has(id)?'Already acknowledged':
          prior.has(id)?'Earlier notice · '+prior.get(id).status:
          notifications.enabled && !notifications.enabled.includes(job.ruleKey || kind)?'Category off':'';
        if (reason) skipped.push({to,reason});
        else prepared.push({to,kind,publication,detail:summary(job.fields),dueAt:job.dueAt,expiresAt:job.expiresAt});
      }
    }
    const identity=JSON.stringify([date,step,now,actor,mode,publication,times,rows.map(r=>assigned(r,keys)),
      day.absences.map(a=>[keys.get(a.staff),periods(a.periods)]),prepared,skipped]);
    const preview={identity,mode,publication,messages:prepared.map(({to,kind,detail})=>({to,kind,detail})),skipped};
    return {preview,prepared,saved:{day,rows,visible,publication,signatures,ack,prior,times}};
  }

  function enqueue(item,now,parent) {
    const m={...item,key:'N'+(messages.length+1),status:'queued',at:now,
      ...(parent && {parent:parent.key})};
    messages.push(m);
    current.prior.set(byKey.get(m.to).id,m);
    return m;
  }

  function publish(day,now,step,event) {
    const {preview,prepared,saved}=plan(day,now,step,event.actor,event.mode);
    if (event.identity!==preview.identity) throw invalid();
    current=saved;
    sequence++;
    const issued={date,times:saved.times,periods:[...new Set(saved.rows.map(r=>r.period))]};
    peers.released(saved.visible,issued);
    for (const item of prepared) enqueue(item,now);
    for (const m of messages) if (m.status==='queued' && !active(m)) m.status='superseded';
    return {outcome:'Simulated release '+current.publication+' · '+prepared.length+' queued'};
  }

  function active(m) {
    const id=byKey.get(m.to).id;
    return current.prior.get(id)===m && !current.ack.has(id);
  }

  function retryable(m,now) {
    return m.status==='rejected' && !m.parent && !m.retry && active(m) &&
      now<m.expiresAt && now<m.at+15*60000;
  }

  function deliver(event,now) {
    checked(event.actor);
    const m=messages.find(row=>row.key===event.key);
    if (!m) throw invalid();
    const {status}=event;
    if (status==='retry') {
      if (!retryable(m,now)) throw invalid();
      const copy=enqueue({to:m.to,kind:m.kind,detail:m.detail,dueAt:now,expiresAt:m.expiresAt,
        publication:m.publication},now,m);
      m.retry=copy.key;
      return {outcome:'Simulated retry · '+copy.key};
    }
    if (m.status==='queued') {
      if (!active(m) || now<m.dueAt || now>=m.expiresAt ||
          !['accepted','rejected','uncertain'].includes(status)) throw invalid();
      m.status=status;
      m.at=now;
    } else if (receiptOrder.includes(status) && (m.status==='accepted' || receiptOrder.includes(m.status))) {
      if (receiptOrder.indexOf(status)>receiptOrder.indexOf(m.status)) {
        m.status=status;
        m.at=now;
      }
    } else if (m.status!==status || !['accepted','rejected','uncertain'].includes(status)) throw invalid();
    return {outcome:'Simulated '+m.key+' · '+m.status};
  }

  function acknowledge(event,now) {
    const id=byKey.get(event.actor)?.id;
    if (!id || !current || event.publication!==current.publication || !current.signatures.has(id)) throw invalid();
    if (!current.ack.has(id)) current.ack.set(id,now);
    return {outcome:'Simulated acknowledgment · '+current.publication};
  }

  function personal(actor) {
    const person=byKey.get(actor);
    if (!person) return;
    if (!current) return {duties:[],acknowledged:false};
    const {day,rows,ack}=current,id=person.id;
    const own=rows.filter(row=>row.coverStaffId===id).map(row=>assigned(row,keys));
    const lessons=day.lessons.filter(r=>r.teachers.includes(id));
    const absent=day.absences.filter(r=>r.staff===id).flatMap(r=>periods(r.periods));
    const comparison=day.staplerDate ? input.original?.find(o=>o.id===id) : {baseline:lessons,baselineSource:'upload'};
    const grid=personalDay({date,name:person.name,day:{date,lessons,absent,...comparison},
      duties:own,periodTimes:current.times,lastPeriod:16});
    return {duties:own,acknowledged:ack.has(id),acknowledgedAt:ack.has(id)?stamp(ack.get(id)):undefined,grid};
  }

  function result(day,now,step,actor,mode) {
    const preview=mode===undefined || !peers.onDuty(actor)?undefined:plan(day,now,step,actor,mode).preview;
    const ledger=peers.onDuty(actor)?messages.map(m=>({
      key:m.key,to:m.to,kind:m.kind,detail:m.detail,publication:m.publication,
      status:m.status==='queued' && now>=m.expiresAt?'expired':m.status,
      parent:m.parent,retry:m.retry,at:stamp(m.at),retryable:retryable(m,now),
      ready:m.status==='queued' && active(m) && now>=m.dueAt && now<m.expiresAt,
    })):[];
    return {publication:current?.publication || null,preview,messages:ledger,personal:personal(actor)};
  }

  return {publish,deliver,acknowledge,result};
}
