import { sourceWeeks } from './roster-baselines.mjs';
import { rosterPublication } from './roster-operations.mjs';
import { calculateQuotas, quotaInputs } from '../public/roster-quota.js';
import { developmentGroups, imp, isDevelopment, pd, placedGroup } from '../public/development.js';
import { ftSubject, tgLoad } from '../public/ip-policy.js';
import { normalLoad } from '../public/load-policy.js';
import { shortName } from '../public/teacher-policy.js';
import { activityCode, dayLoads, projectedLoad } from '../public/stapler-workload.js';

const codeOf=subject=>activityCode(shortName(subject));
const safeCode=code=>code && code.length<=80 && !/[@\x00-\x1f]|(?:\d[ .-]*){8}/.test(code);
function activity(plan,subject) {
  if (isDevelopment(plan,subject)) return 'other';
  if (ftSubject(subject) || codeOf(subject)==='FORM') return 'teaching';
  return (plan.specifics?.[subject.id]?.teaching ?? !pd(subject)) ? 'teaching' : 'other';
}

// Only subject codes and their counting rules go to the manager. Never
// include Deploy assignments, staff IDs, group names or teacher profiles.
function catalogue(plan) {
  const result=new Map();
  for (const subject of plan.subjects || []) {
    const code=codeOf(subject);
    if (!safeCode(code)) continue;
    const type=activity(plan,subject);
    result.set(code,result.has(code) && result.get(code)!==type ? 'unknown' : type);
  }
  return result;
}

// Deploy's quota ledger totals non-teaching time by category. Recover the
// individual activity codes to match printed reservations once, then require
// the amounts to reconcile with that ledger before reporting a total cap.
function reservations(plan,people) {
  const groups=developmentGroups(plan);
  const subjects=new Map((plan.subjects || []).map(s=>[s.id,s]));
  const rows=new Map((plan.ip?.rows || []).map(r=>[r.id,r]));
  const accounts=new Map();
  const induction=plan.subjects?.find(imp);
  const regular=plan.subjects?.find(pd);
  for (const t of plan.teachers || []) {
    const person=people.get(t.staffId || t.id);
    if (t.status!=='Deploy' || person?.capBasis!=='total') continue;
    const reserved=new Map([['DUTY',person.duties]]);
    const add=(code,value)=>reserved.set(code,(reserved.get(code) || 0)+value);
    for (const group of groups.get(t.id)?.groups || [])
      add(group.imp && induction ? codeOf(induction) : regular ? codeOf(regular) : 'PD',plan.pdPeriods ?? 2);
    accounts.set(t.id,add);
    person.reserved=reserved;
  }
  for (const item of plan.ip?.assignments || []) {
    const add=accounts.get(item.teacherId), subject=subjects.get(item.subjectId);
    if (!add || !subject || activity(plan,subject)!=='other') continue;
    const row=rows.get(item.rowId) || item;
    if (placedGroup(groups.get(item.teacherId)?.groups,subject,row)) continue;
    const load=row.weeklyPeriods!=='' && row.weeklyPeriods!=null ? normalLoad(row.weeklyPeriods)
      : tgLoad(plan,row.levels ?? [row.level],subject.id,row.referenceLevel);
    add(codeOf(subject),Number(load));
  }
}

function evidence(member,person,days,selected) {
  const alias=member.alias;
  if (!person || person.reason || !Number.isFinite(person.cap) || person.cap<0 ||
      (member.group==='UT' && person.capBasis!=='total'))
    return {alias,reason:'Check the published Deploy cap and workload.'};
  const result={alias,cap:person.cap,basis:person.capBasis,otherDays:0};
  const printed=new Map();
  for (const day of days) {
    if (!day.ids.has(member.id)) return {alias,reason:'Teacher missing from the imported week.'};
    if (day===selected) continue;
    const load=day.loads.get(member.id);
    if (load?.reason) return {alias,reason:load.reason};
    result.otherDays+=load?.teaching ?? 0;
    for (const [code,count] of load?.other || []) printed.set(code,(printed.get(code) || 0)+count);
  }
  if (result.basis==='total') {
    const reserved=person.reserved;
    if (!reserved || [...reserved].some(([code,n])=>!safeCode(code) || !Number.isFinite(n) || n<0) ||
        [...reserved.values()].reduce((sum,n)=>sum+n,0)!==person.pd+person.duties+person.other)
      return {alias,reason:'Weekly reservations cannot be verified.'};
    result.remaining=[];
    for (const code of new Set([...reserved.keys(),...printed.keys()])) {
      const required=reserved.get(code) || 0, shown=printed.get(code) || 0;
      result.otherDays+=Math.max(required,shown);
      if (required>shown) result.remaining.push([code,required-shown]);
    }
  }
  result.baseline=projectedLoad(result,selected.loads.get(member.id)).total ?? null;
  return result;
}

// A duty officer's access to a single date does not expose the rest of the
// imported week. A visible staff timetable has aliases, not stable IDs, and
// cannot be joined to private staff records by guessing from a name.
export function weeklyLoad(sql,user,date,data,plan) {
  const unavailable=reason=>({date,reason});
  const weekday=new Date(date).getUTCDay();
  const missing='A complete imported Monday to Friday timetable is required.';
  if (weekday<1 || weekday>5) return unavailable(missing);
  const dates=Array.from({length:5},(_,i)=>new Date(Date.parse(date)+(i+1-weekday)*86400000).toISOString().slice(0,10));
  if (user.role!=='admin' && (!['user','power'].includes(user.role) || !dates.every(d=>data.onDuty?.[d]?.includes(user.email))))
    return unavailable('An administrator or an officer on duty for all five dates can check the imported week.');
  const source=sourceWeeks(sql,date);
  const week=source?.sources.find(s=>s.date===date)?.week;
  if (!['single','odd','even'].includes(week)) return unavailable(missing);
  const {plan:deploy}=rosterPublication(sql);
  if (!deploy) return unavailable('Publish the weekly caps in Deploy.');
  const codes=catalogue(deploy);
  const loaded=source.load();
  const ids=new Set(loaded.staffIds);
  if (!ids.size || ids.size!==loaded.staffIds.length) return unavailable(missing);
  const days=[];
  for (const day of dates) {
    const rows=loaded.days.filter(r=>r.date===day && r.week===week);
    const stamp=source.sources.find(s=>s.date===day);
    if (rows.length!==1 || stamp?.week!==week || !stamp.count || stamp.count!==rows[0].lessons.length)
      return unavailable(missing);
    const loads=dayLoads(rows[0].lessons,codes);
    if ([...loads.keys()].some(id=>!ids.has(id))) return unavailable(missing);
    days.push({ids,loads});
  }
  const people=new Map();
  for (const row of calculateQuotas(quotaInputs(deploy))) people.set(row.id,people.has(row.id) ? null : row);
  reservations(deploy,people);
  const staff=[];
  for (const member of plan.members || []) {
    if (member.guest) continue;
    const person=people.get(member.id);
    if (person && person.cap==null && person.capBasis!=='total' && !member.employmentCapRequired) continue;
    staff.push(evidence(member,person,days,days[weekday-1]));
  }
  return {date,week,categories:[...codes],staff};
}
