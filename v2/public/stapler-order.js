import {legacyClassKey} from './roster-membership.js';

// Rows are projections only. Neither the stored teacher array nor the class
// IDs used by the editor and recovery file are ever reordered or extended.
export function teacherRows(rows,order) {
  if (!order?.teachers?.length) return rows;
  const ranks=new Map(order.teachers.map((id,i)=>[id,i]));
  const rank=row=>ranks.get(row.staffId ?? row.key) ?? ranks.size;
  return [...rows].sort((a,b)=>rank(a)-rank(b));
}

export function classViewRows(rows,order,draftGroups) {
  if (!order?.classes?.length) return rows;
  const forms=new Map(rows.map(row=>[legacyClassKey(row.name),row]));
  const ordered=[];
  for (const {form,group,level,prospective} of order.classes) {
    if (group) {
      if (prospective && !draftGroups?.has(group)) continue;
      const id='tg:'+level+':'+encodeURIComponent(group);
      ordered.push({id,key:id,name:group,tg:true,level});
    } else if (forms.has(form)) {
      ordered.push(forms.get(form));
      forms.delete(form);
    }
  }
  return ordered.concat([...forms.values()]);
}
