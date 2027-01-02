import {classLabel,plannerClassMap,plannerClasses,plannerScope,resolvedClassNames,membership} from './roster-membership.js';
import {periods} from './suite-roster-policy.js';

import {planTime,planCount} from './stapler-times.js';

// Match on both ends of the interval. P1 can move to P2 when the day
// gains a short opening period. Never show a ghost at an unrelated time.
export function alignIntervals(start,current,fallback) {
  const times=timing=>Array.from({length:planCount(timing.starts)},(_,n)=>
    planTime(n,timing.starts,timing.ends).join(' to '));
  const after=times(current);
  const before=times(start || fallback || current);
  const shifted=before.map(time=>after.indexOf(time));
  return {before,after,shifted,inferred:!start,changed:JSON.stringify(before)!==JSON.stringify(after)};
}
const match=(clock,n)=>clock ? clock.shifted[n] ?? -1 : n;
const active=row=>!(row.pit || row.mat || row.recess || row.suspended);

// Compare individual occupied periods. A split block, new row ID or a
// reordered team does not change the timetable by itself.
export function originalSlots(before,after,names,clock,known=[]) {
  const labels=plannerClassMap(before,plannerClasses(after,known));
  const slots={teacher:new Map(),class:new Map(),count:0,unmatched:[]};
  const current=new Map();
  const key=(row,n)=>JSON.stringify([n,row.subject,plannerScope(row),row.venue||'',[...row.teachers].sort()]);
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
    const destination=match(clock,n);
    const id=key(row,destination);
    if (current.get(id)) {current.set(id,current.get(id)-1);continue;}
    slots.count++;
    const team=row.teachers.map(t=>names.get(t)||'Previous teacher').join(', ');
    const text=[row.subject,row.groupOnly?'TG '+row.className:classLabel(row,labels),team,row.venue].filter(Boolean).join(' · ');
    if (destination===-1) {
      slots.unmatched.push(['P'+n,clock.before[n] || 'Time not recorded',text].join(' · '));
      continue;
    }
    for (const staffId of row.teachers) add(slots.teacher,staffId,destination,text);
    const group=membership(row)[1];
    if (group) add(slots.groups ??= new Map(),group,destination,text);
    for (const name of resolvedClassNames(row,labels)) add(slots.class,name,destination,
      [row.subject,team,membership(row)[1],row.venue].filter(Boolean).join(' · '));
  }
  return slots;
}

// Moving one period gives the moved piece a new ID. Recognise one teacher
// substitution only when the original block kept every other slot and the
// lesson is unique on both sides at the same time.
function splitTransfers(before,after,clock) {
  const transfers=new Map();
  const known=new Set(before.map(row=>row.id));
  const current=new Map(after.map(row=>[row.id,row]));
  const label=row=>JSON.stringify([row.subject,plannerScope(row),row.venue || '']);
  const slots=new Map();
  for (const row of after) {
    if (!active(row) || !row.id || known.has(row.id) || !row.className || row.coverFor) continue;
    const ps=periods(row.periods);
    if (ps.length!==1) continue;
    const key=label(row);
    if (!slots.has(key)) slots.set(key,new Map());
    slots.get(key).set(ps[0],{row,old:[],now:[]});
  }
  if (!slots.size) return transfers;
  function index(rows,side,intervals) {
    for (const row of rows) {
      if (!active(row)) continue;
      const group=slots.get(label(row));
      if (!group) continue;
      for (const n of periods(row.periods)) group.get(match(intervals,n))?.[side].push(row);
    }
  }
  index(before,'old',clock);
  index(after,'now');
  for (const [key,group] of slots) for (const [n,{row,old,now}] of group) {
    if (old.length!==1 || now.length!==1) continue;
    const prior=old[0], rest=current.get(prior.id);
    if (!prior.id || prior.coverFor || !rest || !active(rest) || rest.coverFor || label(rest)!==key ||
        JSON.stringify(prior.teachers)!==JSON.stringify(rest.teachers) ||
        prior.teachers.length!==row.teachers.length || row.teachers.filter(id=>!prior.teachers.includes(id)).length!==1) continue;
    const remaining=periods(prior.periods).map(p=>match(clock,p)).filter(p=>p!==n);
    if (remaining.length && remaining.join()===periods(rest.periods).join()) transfers.set(row.id,n);
  }
  return transfers;
}

// Match content per occupied period so a split block keeps its unchanged
// cells. A known teacher change is distinct from an ordinary lesson edit.
export function cardStatus(before,clock,after) {
  const byId=new Map(), cells=new Map();
  const split=after && before.length ? splitTransfers(before,after,clock) : null;
  const key=row=>JSON.stringify([row.subject,plannerScope(row),row.venue || '',[...row.teachers].sort()]);
  for (const row of before) {
    if (!active(row)) continue;
    byId.set(row.id,row);
    const label=key(row);
    if (!cells.has(label)) cells.set(label,new Set());
    for (const p of periods(row.periods)) cells.get(label).add(match(clock,p));
  }
  return (row,period)=>{
    if (row.mat) return 'Suspension';
    if (row.recess) return 'Recess';
    if (row.suspended) return 'Suspended';
    if (row.coverFor?.some((id,i)=>id!==row.teachers[i])) return 'Relief';
    if (cells.get(key(row))?.has(period)) return 'Original';
    if (split?.get(row.id)===period) return 'Transferred';
    const prior=byId.get(row.id);
    return prior && row.teachers.some(id=>!prior.teachers.includes(id)) ? 'Transferred' : 'Edited';
  };
}

// Compare the saved state, including the placement to which a parked or
// linked card can return. No internal teacher or lesson IDs belong in labels.
export function describeCards(rows,people) {
  const label=item=>item.groupOnly ? 'TG '+item.className : item.className;
  const teacher=id=>people.get(id) || 'Unknown teacher';
  const cards=new Map(rows.map(r=>[r.id,r]));
  function linked(id) {
    const other=cards.get(id);
    return other ? [label(other),other.subject,other.venue,other.teachers.map(teacher).join(', ')]
      .filter(Boolean).join(' · ') : 'Card unavailable';
  }
  return item=>{
    if (!item) return '—';
    const parts=[item.pit ? 'Card Pit' : 'P'+item.periods,label(item),item.subject,item.venue,
      item.teachers.map(teacher).join(', '),item.suspended && 'Suspended'];
    if (item.mat) parts.push(item.mat==='class' ? 'Class suspension' : 'Teacher suspension');
    if (item.recess) parts.push(item.defaultPeriods ? 'Reset to P'+item.defaultPeriods : 'No reset period');
    if (item.pit) parts.push(item.periods ? 'From P'+item.periods : 'No previous period');
    if (item.coverFor) parts.push('Original team · '+item.coverFor.map(teacher).join(', '));
    item.coverRefs?.forEach((ref,i)=>{
      if (!ref) return;
      const who=teacher(item.teachers[i])+' P'+ref.period;
      if (ref.original) parts.push(who+' covers '+linked(ref.original));
      if (ref.displaced) parts.push(who+' displaces '+linked(ref.displaced));
    });
    return parts.filter(Boolean).join(' · ');
  };
}

export const lessonKey = (row,includeId=true) => row && JSON.stringify([includeId && row.id,row.periods,row.subject,row.className,!!row.groupOnly,
  row.venue || '',row.teachers,!!row.suspended,!!row.pit,row.mat,row.recess,row.defaultPeriods,row.coverFor,row.coverRefs]);

// Restoring a covered period can give it a new card ID. Pair only an
// unambiguous removal and addition with identical operational fields.
// Keep both links on display. Never rewrite saved or proposed lessons.
export function rosterChanges(before,after,delta) {
  const unique=rows=>{
    const index=new Map();
    for (const row of rows) {
      const key=lessonKey(row,false);
      index.set(key,index.has(key) ? null : row);
    }
    return index;
  };
  const previous=unique(before), current=unique(after);
  const removed=new Set(delta.filter(([,b])=>!b).map(([a])=>a));
  const links=[], paired=new Set();
  for (const [a,b] of delta) {
    if (a || !b) continue;
    const key=lessonKey(b,false), old=previous.get(key);
    if (!old || current.get(key)!==b || !removed.has(old)) continue;
    links.push([old,b]);
    paired.add(old);
    paired.add(b);
  }
  return {links,changes:delta.filter(([a,b])=>!paired.has(a || b))};
}

export function comparisonLabels(before,after,names,afterNames=names) {
  const earlier=describeCards(before,names), current=describeCards(after,afterNames);
  return ([a,b])=>{
    const left=earlier(a), right=current(b);
    if (!a || !b || left!==right) return [left,right];
    // Distinct cards or teachers may have identical display names.
    const sameTeam=JSON.stringify([a.teachers,a.coverFor])===JSON.stringify([b.teachers,b.coverFor]);
    return [left,right+' · '+(sameTeam ? 'Card link changed' : 'Teacher identity changed')];
  };
}
