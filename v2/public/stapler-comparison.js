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

// Match content per occupied period so a split block keeps its unchanged
// cells. A known teacher change is distinct from an ordinary lesson edit.
export function cardStatus(before) {
  const byId=new Map(), cells=new Map();
  const key=row=>JSON.stringify([row.subject,row.className,!!row.groupOnly,row.venue || '',[...row.teachers].sort()]);
  for (const row of before) {
    if (row.mat || row.pit || row.recess || row.suspended) continue;
    byId.set(row.id,row);
    cells.set(key(row),new Set([...(cells.get(key(row)) || []),...periods(row.periods)]));
  }
  return (row,period)=>{
    if (row.mat) return 'Suspension';
    if (row.recess) return 'Recess';
    if (row.suspended) return 'Suspended';
    if (row.coverFor?.some((id,i)=>id!==row.teachers[i])) return 'Relief';
    if (cells.get(key(row))?.has(period)) return 'Original';
    const prior=byId.get(row.id);
    return prior && row.teachers.some(id=>!prior.teachers.includes(id)) ? 'Transferred' : 'Edited';
  };
}
