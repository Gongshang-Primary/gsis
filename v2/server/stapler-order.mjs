import {baselineTeacherOrder} from './roster-baselines.mjs';
import {classRows,rowName,orderedTeachingGroups} from '../public/ip-policy.js';
import {legacyClassKey,membership,plannerClassMap} from '../public/roster-membership.js';

// Presentation only. Never change an alias, the order of saved members or
// the baseline. Emit only aliases and labels already present on this plan.
export function plannerOrder(sql,plan,initial) {
  const order={};
  if (initial?.weekBasis?.importId) {
    try {
      const aliases=new Map(plan.members.map(m=>[m.id,m.alias]));
      const ids=baselineTeacherOrder(sql,initial.weekBasis.importId);
      if (new Set(ids).size===ids.length) order.teachers=ids.map(id=>aliases.get(id)).filter(Boolean);
    } catch { /* Keep the dated staff order if its source was retired. */ }
  }
  try {
    const [source]=sql.exec(`SELECT json_extract(data,'$.classes') AS forms,
      json_extract(data,'$.ip.rows') AS rows FROM publications ORDER BY rowid DESC LIMIT 1`);
    if (!source?.forms) return order;
    const classes=JSON.parse(source.forms);
    const rows=JSON.parse(source.rows || '[]');
    const lessons=[...plan.lessons,...(initial?.lessons || [])];
    const forms=plannerClassMap(lessons,[...(plan.emptyClasses || []),...(plan.customClasses || [])]);
    const groups=new Set(lessons.map(row=>membership(row)[1]).filter(Boolean));
    const levels=new Map(Array.from({length:6},(_,i)=>['P'+(i+1),[]]));
    for (const row of classRows({classes})) {
      const key=legacyClassKey(rowName({classes},row));
      if (forms.has(key)) levels.get(row.level).push({form:key});
    }
    for (const group of orderedTeachingGroups(rows)) {
      if (!groups.has(group.name)) continue;
      for (const level of group.levels ?? [group.level])
        levels.get(level)?.push({group:group.name,level});
    }
    const classesAndGroups=[...levels.values()].flat();
    if (classesAndGroups.length) order.classes=classesAndGroups;
  } catch { /* A missing or damaged Deploy publication cannot block a draft. */ }
  return order;
}
