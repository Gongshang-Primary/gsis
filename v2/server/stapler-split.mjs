import { periods } from '../public/roster-periods.js';
import { lessonOrigins } from '../public/roster-lesson-origin.js';
import { Problem } from './classes.mjs';

const scope=row=>JSON.stringify([row.className,!!row.groupOnly,row.subject,[...row.teachers].sort()]);
const active=row=>row && !row.suspended && !row.recess && !row.mat && !row.pit;

// Compare two server resolved timetables on one date. Classic and native
// editors issue different IDs, neither of which proves a split. Require a
// surviving parent, a complete partition and the exact original team.
export function splitOrigins(before,lessons,from) {
  const origin=lessonOrigins(before);
  const former=new Set(before.lessons.map(row=>row.id));
  const current=new Map(), occupied=new Map(), reserved=new Set();
  for (const row of lessons) {
    if (!active(row)) continue;
    const part={id:row.id,scope:scope(row),periods:periods(row.periods)};
    current.set(row.id,part);
    for (const p of part.periods) {
      reserved.add(row.id+'_'+p);
      for (const teacher of row.teachers) occupied.set(teacher+'_'+p,part);
    }
  }
  const slots=[];
  function retain(parent,child,p) {
    const source=origin(parent.id,p);
    if (source===child.id) return;
    const key=source+'_'+p;
    if (reserved.has(key)) throw new Problem('Two cards claim the same earlier period. Review the split.',409);
    reserved.add(key);
    slots.push([child.id,p,source]);
  }
  for (const row of before.lessons) {
    const anchor=current.get(row.id);
    if (!active(row) || !anchor || anchor.scope!==scope(row)) continue;
    const prior=periods(row.periods);
    for (const p of anchor.periods) if (prior.includes(p)) retain(row,anchor,p);
    if (prior.length<=anchor.periods.length || anchor.periods.some(p=>!prior.includes(p)) ||
        prior.at(-1)-prior[0]+1!==prior.length) continue;
    const parts=prior.map(p=>occupied.get(row.teachers[0]+'_'+p));
    if (parts.some(part=>part?.scope!==anchor.scope || (part!==anchor && former.has(part.id)) ||
        part.periods.some(p=>!prior.includes(p)))) continue;
    for (const [i,part] of parts.entries()) if (part!==anchor) retain(row,part,prior[i]);
  }
  if (slots.length) return {from:before.staplerOrigins?.from ?? from,slots};
}
