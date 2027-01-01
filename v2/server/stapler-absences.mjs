import {periods} from '../public/suite-roster-policy.js';
import {providerAvailability} from './roster-availability.mjs';

// Combine reported availability and confirmed timetable absences at read time.
// Match server identities, then return plan aliases and period numbers only.
export function currentAbsences(sql,date,revision,version,now,plan,day) {
  const members=plan.members ?? [...sql.exec('SELECT teacher AS id,alias FROM stapler_aliases WHERE day=?',date)];
  const linked=new Map(members.filter(p=>!p.guest).map(p=>[p.alias,p.id]));
  // Simulate the staff that Apply will retain, including people omitted
  // from this plan. A duplicate name must still prevent a local name match.
  const existing=new Map((day?.staff || []).map(p=>[p.id,p]));
  for (const p of plan.staff) {
    const id=linked.get(p.id);
    if (id && !existing.has(id)) existing.set(id,{id,name:p.name});
  }
  const staff=[...existing.values()];
  const aliases=new Map(members.filter(p=>!p.guest).map(p=>[p.id,p.alias]));
  const slots=new Map();
  function mark(id,numbers) {
    const staffId=aliases.get(id);
    if (!staffId) return;
    for (const p of numbers) {
      if (!Number.isInteger(p) || p<0 || p>16) throw Error('Check the reported periods.');
      if (!slots.has(staffId)) slots.set(staffId,new Set());
      slots.get(staffId).add(p);
    }
  }
  const projected=providerAvailability(sql).absences({date,staff,staplerDate:date});
  // The manager overlay applies to school hours. The relief projection
  // can also include untimed periods from a longer historical roster.
  for (const row of projected.reportedAway || []) mark(row.staffId,row.periods.filter(p=>p<=16));
  for (const row of day?.absences || []) mark(row.staff,periods(row.periods,false));
  return {date,revision,version,checkedAt:new Date(now).toISOString(),
    records:Array.from(slots,([staffId,values])=>({staffId,periods:[...values].sort((a,b)=>a-b)}))};
}
