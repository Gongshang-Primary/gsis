import {recessClassKeys,recessTeachingSlots,recessForms,recessFormKey,reviewRecessDay} from '../public/roster-rules.js';
import {periods} from '../public/suite-roster-policy.js';
import {Problem} from './classes.mjs';

// Seed only conflict free breaks when copying the day's timetable. A missing
// or conflicting period must never move a lesson without an editor's choice.
export function seedBreaks(day,lessons) {
  if (!day?.baselineRecess || day.staplerDate) return lessons;
  const busy=recessTeachingSlots(lessons);
  const markers=[];
  for (const form of recessForms(day)) {
    const block=day.baselineRecess[form.level];
    if (!block?.length || block.some(p=>busy.has(form.key+':'+p))) continue;
    markers.push({id:crypto.randomUUID(),className:form.name,recess:true,
      periods:block.join(','),defaultPeriods:block.join(','),teachers:[],subject:'Recess',venue:'',suspended:false});
  }
  return [...lessons,...markers];
}

// A date move carries reset periods too, even for a break parked in the Pit.
// Compare recorded defaults, never the planner's chosen placement.
export function checkMoveBreaks(source,destination,plan) {
  if (!source?.baselineRecess || !destination?.baselineRecess) return;
  const carried=new Map(plan.lessons.filter(row=>row.recess).map(row=>[recessClassKeys(row)[0],row]));
  if (!carried.size) return;
  const levels=new Map(recessForms(destination).map(form=>[form.key,form.level]));
  const label=ps=>ps.length ? ps.map(p=>'P'+p).join(', ') : 'None';
  for (const {name,key,level} of recessForms(source)) {
    if (!carried.has(key) || levels.get(key)!==level) continue;
    const before=source.baselineRecess[level], after=destination.baselineRecess[level];
    if (!Array.isArray(before) || !Array.isArray(after) || before.join()===after.join()) continue;
    // A recreated marker can already reset to the new day's periods.
    if (periods(carried.get(key).defaultPeriods,false).join()===after.join()) continue;
    throw new Problem(name+' has a different recess default on '+destination.date+' ('+label(after)+
      ' instead of '+label(before)+'). Choose a date with matching recess periods or start a separate plan.',409);
  }
}

// A confirmed draft has no effect until Apply. Capture only dated evidence,
// including verified empty classes. Never copy Pit contents or marker notes.
export function appliedBreaks(day,plan,version,initial) {
  const breaks=plan.lessons.filter(row=>row.recess && !row.pit).map(row=>({
    className:row.className,periods:periods(row.periods,false),defaultPeriods:periods(row.defaultPeriods,false),
  }));
  // Older uploads have no form catalogue. Freeze just the original dated
  // class names before replacing the grid. A later draft cannot silently
  // remove supervision by parking or deleting the last lesson of a form.
  // Parse the stored names again on recovery, never trust arbitrary fields.
  const source=initial?.classSource;
  const catalogue=source ? source.forms : day.formClasses;
  const defaults=source ? source.defaults : day.baselineRecess;
  const original=source ? initial.lessons : day.appliedRecess
    ? (day.appliedRecess.originalForms || []).map(className=>({className}))
    : day.lessons;
  const inferred=catalogue?.length ? [] : recessForms({lessons:original});
  const formClasses=catalogue?.length ? catalogue : inferred;
  // Lessons for custom classes are valid timetable entries. Only the
  // original timetable can establish that such a label also names a form.
  const custom=new Set((plan.customClasses || []).flatMap(className=>recessClassKeys({className})));
  for (const form of formClasses) custom.delete(recessFormKey(form.className || form.name));
  const forms=recessForms({formClasses,lessons:plan.lessons})
    .filter(form=>!custom.has(form.key))
    .map(({name,level,suffix,venue})=>({name,level,suffix,venue}));
  const shifted=breaks.some(b=>b.periods.length!==b.defaultPeriods.length);
  return {version,forms,breaks,...(inferred.length ? {originalForms:inferred.map(f=>f.name)} : {}),
    ...(shifted ? {periodStarts:structuredClone(plan.starts)} : {}),
    ...(defaults ? {defaults:structuredClone(defaults)} : {})};
}

export function checkBreaks(day,starts) {
  if (!day.recess?.activations?.some(a=>a.from<=day.date && day.date<=a.to)) return;
  const {issues}=reviewRecessDay(day.recess,day,starts);
  if (issues.length) throw new Problem(issues[0],409);
}

// Returned only to an officer authorised for this date. The proposed result
// must be checked again with current rules inside the applying transaction.
export function reviewBreaks(day,plan,version,starts,initial) {
  if (!day.recess?.activations?.some(a=>a.from<=day.date && day.date<=a.to)) return;
  const appliedRecess=appliedBreaks(day,plan,Math.max(1,version),initial);
  const proposed={...day,lessons:plan.lessons,staplerDate:day.date,appliedRecess};
  const previous=reviewRecessDay(day.recess,day,starts);
  const next=reviewRecessDay(proposed.recess,proposed,starts);
  const overridden=appliedRecess.breaks.filter(b=>next.slots.some(s=>
    recessFormKey(s.className)===recessFormKey(b.className) && s.sources.includes('Explicit periods') &&
    !b.periods.includes(s.period))).map(b=>b.className);
  return {before:previous.slots,after:next.slots,issues:next.issues,priorIssues:previous.issues,overridden};
}
