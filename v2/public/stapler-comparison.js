import {plannerClassNames as classNames,membership} from './roster-membership.js';
import {periods} from './suite-roster-policy.js';

// Compare individual occupied periods. A split block, new row ID or a
// reordered team does not change the timetable by itself.
export function originalSlots(before,after,names) {
  const slots={teacher:new Map(),class:new Map(),count:0};
  const current=new Map();
  const active=row=>!(row.pit || row.mat || row.recess || row.suspended);
  const key=(row,n)=>JSON.stringify([n,row.subject,row.className,!!row.groupOnly,row.venue||'',[...row.teachers].sort()]);
  for (const row of after.filter(active)) for (const n of periods(row.periods)) {
    const id=key(row,n);
    current.set(id,(current.get(id)||0)+1);
  }
  function add(axis,id,n,label) {
    if (!axis.has(id)) axis.set(id,new Map());
    const row=axis.get(id);
    if (!row.has(n)) row.set(n,[]);
    row.get(n).push(label);
  }
  for (const row of before.filter(active)) for (const n of periods(row.periods)) {
    const id=key(row,n);
    if (current.get(id)) {current.set(id,current.get(id)-1);continue;}
    slots.count++;
    const team=row.teachers.map(t=>names.get(t)||'Previous teacher').join(', ');
    const text=[row.subject,row.groupOnly?'TG '+row.className:row.className,team,row.venue].filter(Boolean).join(' · ');
    for (const staffId of row.teachers) add(slots.teacher,staffId,n,text);
    for (const name of classNames(row)) add(slots.class,name,n,
      [row.subject,team,membership(row)[1],row.venue].filter(Boolean).join(' · '));
  }
  return slots;
}
