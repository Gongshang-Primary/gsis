import {baselineTeacherOrder,sourceWeeks} from './roster-baselines.mjs';
import {classRows,rowName,orderedTeachingGroups} from '../public/ip-policy.js';
import {legacyClassKey,membership,plannerClassMap} from '../public/roster-membership.js';

// Presentation only. Never change an alias, the order of saved members or
// the baseline. Only the current editor needs ranks for prospective rows.
export function plannerOrder(sql,plan,initial,date,editing=false) {
  const order={};
  try {
    // A blank start or older copy has no comparison source. Rank its
    // matched aliases from this date without attaching a baseline to it.
    const id=initial?.weekBasis ? initial.weekBasis.importId : date && sourceWeeks(sql,date,true)?.importId;
    if (id) {
      const aliases=new Map(plan.members.map(m=>[m.id,m.alias]));
      const ids=baselineTeacherOrder(sql,id);
      if (new Set(ids).size===ids.length) order.teachers=ids.map(id=>aliases.get(id)).filter(Boolean);
    }
  } catch { /* Keep the dated staff order if its source was retired. */ }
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
      if (editing || forms.has(key)) levels.get(row.level).push({form:key});
    }
    for (const group of orderedTeachingGroups(rows)) {
      const prospective=!groups.has(group.name);
      if (prospective && !editing) continue;
      for (const level of group.levels ?? [group.level])
        levels.get(level)?.push({group:group.name,level,...(prospective && {prospective:true})});
    }
    const classesAndGroups=[...levels.values()].flat();
    if (classesAndGroups.length) order.classes=classesAndGroups;
  } catch { /* A missing or damaged Deploy publication cannot block a draft. */ }
  return order;
}
