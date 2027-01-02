import {membership} from './roster-membership.js';

const normal=value=>String(value??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const code=value=>normal(value).replace(/\s+\((?:for|swapped w\/) .+\)$/,'').replace(/\s*\([^)]*\)\s*$/,'').trim();
const broad=new Map([
  ['mtl',['cl','ml','tl','hcl','hml','htl','fcl','fml','ftl']],
  ['hmtl',['hcl','hml','htl']],['fmtl',['fcl','fml','ftl']],
]);
export function defaultSubjectFamilies(){
  return [
    {id:'chinese',name:'Chinese',subjects:['CL','HCL','FCL'],reliefRequired:true},
    {id:'malay',name:'Malay',subjects:['ML','HML','FML'],reliefRequired:true},
    {id:'tamil',name:'Tamil',subjects:['TL','HTL','FTL'],reliefRequired:false},
  ];
}
const text=(value,max)=>typeof value==='string' && value.trim() && value.length<=max && !/[\x00-\x1f\x7f]/.test(value);
const unique=(map,key,value)=>map.set(key,map.has(key) ? null : value);

// Compile once for the timetable. An ambiguous identity is never settled by source order.
export function subjectRules({subjectFamilies=defaultSubjectFamilies(),teachingGroupOverrides=[],teachingGroups=[]}={}) {
  const byId=new Map(),byName=new Map(),families=new Map(),subjects=new Map(),overrides=new Map();
  if (!Array.isArray(subjectFamilies) || subjectFamilies.length>50) throw Error('Choose at most 50 subject families.');
  for (const row of subjectFamilies) {
    if (!text(row?.id,80) || !/^[a-z][a-z0-9_-]*$/.test(row.id) || families.has(row.id) ||
        !text(row.name,80) || typeof row.reliefRequired!=='boolean' ||
        !Array.isArray(row.subjects) || !row.subjects.length || row.subjects.length>100)
      throw Error('Each subject family needs a unique ID, a name, subject codes and a relief rule.');
    families.set(row.id,row);
    for (const raw of row.subjects) {
      if (!text(raw,100) || !code(raw)) throw Error('Enter a valid subject code.');
      const key=code(raw);
      if (subjects.has(key)) throw Error('Each subject code can belong to only one family.');
      subjects.set(key,row);
    }
  }
  if (!Array.isArray(teachingGroupOverrides) || teachingGroupOverrides.length>2000)
    throw Error('Choose at most 2000 teaching group exceptions.');
  for (const row of teachingGroupOverrides) {
    if (!text(row?.groupId,200) || overrides.has(row.groupId)) throw Error('Choose a unique teaching group.');
    if (row.familyId!==undefined && !families.has(row.familyId)) throw Error('Clear teaching group exceptions before removing this family.');
    if (row.reliefRequired!==undefined && typeof row.reliefRequired!=='boolean') throw Error('Choose a teaching group relief rule.');
    overrides.set(row.groupId,row);
  }
  if (!Array.isArray(teachingGroups)) throw Error('Check the teaching group catalogue.');
  for (const group of teachingGroups) {
    if (!text(group?.id,200) || !text(group.name,200) || (group.subject!=='' && !text(group.subject,100)))
      throw Error('Check the published teaching group names and subjects.');
    unique(byId,group.id,group);
    unique(byName,normal(group.name),group);
  }
  return lesson=>{
    const raw=code(lesson.subject);
    const direct=subjects.get(raw);
    const ids=lesson.groupIds?.length ? lesson.groupIds : lesson.groupId ? [lesson.groupId] : [];
    const label=lesson.groupName || lesson.group || membership(lesson)[1];
    const group=ids.length ? ids.length===1 && byId.get(ids[0]) :
      byId.has(label) ? byId.get(label) : byName.get(normal(label));
    const target=code(group?.subject);
    const resolved=target && (target===raw || broad.get(raw)?.includes(target) ||
      (direct && direct.id===subjects.get(target)?.id)) ? group : null;
    const override=resolved && overrides.get(resolved.id);
    const effective=resolved ? target : raw;
    const family=override?.familyId ? families.get(override.familyId) : subjects.get(effective);
    return {
      key:family ? 'family:'+family.id : broad.has(effective) ? '' : effective,
      subject:effective, groupId:resolved?.id??null, familyId:family?.id??null,familyName:family?.name??null,
      reliefRequired:override?.reliefRequired??family?.reliefRequired??true,
      explicit:override?.reliefRequired!==undefined,
    };
  };
}

export function subjectDecision(rule) {
  if (!rule) return '';
  const origin=[rule.groupId && 'Teaching group',rule.familyName,rule.explicit && 'group exception'].filter(Boolean).join(' · ');
  return origin ? origin+' · '+(rule.reliefRequired?'Relief required':'No relief required') : '';
}
