import { Problem } from './classes.mjs';
import { rosterPublication } from './roster-operations.mjs';
import { reliefExclusions } from './roster-eligibility.mjs';
import { quotaInputs } from '../public/roster-quota.js';
import { reviewSchedule,scheduleRows,schoolDay,scheduleBells } from '../public/roster-working-periods.js';

export function prepareSchedule(sql,previous,user,revision,starts,command) {
  const {date,edition,confirmed,bells,updates}=command || {};
  if(user.role!=='admin' && !previous.onDuty?.[date]?.includes(user.email))
    throw new Problem('Only an administrator or the duty officer for this date can set working periods.',403);
  const day=previous.days?.[date];
  if(!schoolDay(day) || date!==day.date || date<new Date(Date.now()+28800000).toISOString().slice(0,10))
    throw new Problem('Choose a current or future verified school day.');
  if(confirmed!==true || Object.keys(command).length!==6)
    throw new Problem('Confirm the approved schedule and individual exceptions.');
  if(command.revision!==revision) throw new Problem('Roster revision changed. Refresh and review again.',409);
  const publication=rosterPublication(sql);
  if(!edition || edition!==publication.revision) throw new Problem('Deploy changed. Refresh and review again.',409);
  if(JSON.stringify(bells)!==JSON.stringify(scheduleBells(starts)))
    throw new Problem('School bells changed. Refresh and review again.',409);
  const rows=scheduleRows(day,quotaInputs(publication.plan),reliefExclusions(sql).blocked);
  const reviewed=reviewSchedule(rows,updates,starts);
  const chosen=new Map(reviewed.map(row=>[row.id,row.approved]));
  const staff=day.staff.map(p=>chosen.has(p.id) ? {...p,approvedFor:date,
    available:chosen.get(p.id)==='NONE'?'':chosen.get(p.id)} : p);
  return {...previous,days:{...previous.days,[date]:{...day,staff}}};
}
