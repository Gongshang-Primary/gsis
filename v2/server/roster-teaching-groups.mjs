import {Problem} from './classes.mjs';
import {rosterPublication} from './roster-operations.mjs';

const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const label=(s,max)=>typeof s==='string' && s.trim() && s.length<=max && !/[@\x00-\x1f\x7f]|(?:\d[ .-]*){8}/.test(s);

// A deploy teaching group is an IP row, never a staff membership or a class.
// Keep the public code, name and stable row identity only.
export function teachingGroupSource(plan,revision) {
  if (!revision || !Array.isArray(plan?.ip?.rows)) return;
  if ((plan.subjects && !Array.isArray(plan.subjects)) || (plan.ip.assignments && !Array.isArray(plan.ip.assignments))) return;
  const subjects=new Map();
  for(const s of plan.subjects || []) {
    if (!s?.id || subjects.has(s.id)) return;
    subjects.set(s.id,s.short || s.name);
  }
  const assigned=new Map();
  for(const a of plan.ip.assignments || []) {
    if (!a?.rowId) return;
    if (!assigned.has(a.rowId)) assigned.set(a.rowId,new Set());
    if (a.subjectId) assigned.get(a.rowId).add(a.subjectId);
  }
  const seen=new Set(), rows=[];
  for(const row of plan.ip.rows) {
    if(!row) return;
    if(row.classId) continue;
    if(typeof row.id!=='string' || !row.id.trim() || row.id.length>200 || !label(row.name,200) || seen.has(row.id)) return;
    seen.add(row.id);
    const keys=new Set([...Object.keys(row.teachers || {}),...(assigned.get(row.id)||[])]);
    const subject=subjects.get(row.subjectId || (keys.size===1 ? keys.values().next().value : null));
    const level=String((Array.isArray(row.levels) ? [...row.levels].sort()[0] : row.level) || '');
    rows.push({id:row.id,name:row.name.trim(),subject:label(subject,100) ? subject.trim() : '',level});
  }
  rows.sort((a,b)=>a.level.localeCompare(b.level,'en',{numeric:true}) ||
    a.name.localeCompare(b.name,'en',{numeric:true}) || a.id.localeCompare(b.id));
  return {edition:revision,groups:rows.map(({level,...row})=>row)};
}

const basis=p=>[p?.teachingGroupEdition,p?.teachingGroups,p?.teachingGroupOverrides];
export function guardTeachingGroups(sql,previous,next) {
  let source;
  function check(before,after) {
    if (before===after || same(basis(before),basis(after))) return;
    // A new date may inherit the exact school defaults. Do not force a
    // review of a saved catalogue just to add an absence or run relief.
    if (!before && same(basis(previous.policy),basis(after))) return;
    const prior=before?.teachingGroupOverrides || [];
    const current=after?.teachingGroupOverrides || [];
    if (same(before?.teachingGroups,after?.teachingGroups) &&
        before?.teachingGroupEdition===after?.teachingGroupEdition &&
        current.every(r=>prior.some(p=>same(p,r)))) return;
    if (!source) {
      const {plan,revision}=rosterPublication(sql);
      source=teachingGroupSource(plan,revision);
    }
    if (!source || source.edition!==after?.teachingGroupEdition || !same(source.groups,after.teachingGroups))
      throw new Problem('Deploy changed. Refresh and review the published teaching groups again.',409);
    const usable=new Set(source.groups.filter(g=>g.subject).map(g=>g.id));
    if (current.some(row=>!usable.has(row.groupId) && !prior.some(p=>same(p,row))))
      throw new Problem('A teaching group or its subject is missing. Review this exception.',409);
  }
  check(previous.policy,next.policy);
  for(const [date,day] of Object.entries(next.days || {}))
    check(previous.days?.[date]?.policy,day.policy);
}
