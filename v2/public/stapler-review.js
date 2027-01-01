import {el} from './ui.js';
import {periods} from './suite-roster-policy.js';

// A planning link records teachers only. It is never an absence, an allocation
// or permission to contact the replacement.
export function planningLinks(lessons) {
  return lessons.flatMap(row=>(row.coverFor || []).flatMap((original,index)=>
    original===row.teachers[index] ? [] : [{row,index,original,current:row.teachers[index]}]));
}
function withLinks(row,teachers,original) {
  if (new Set(teachers).size!==teachers.length || new Set(original).size!==original.length)
    throw Error('That teacher is already part of this lesson.');
  const result={...row,teachers};
  if (original.some((id,i)=>id!==teachers[i])) result.coverFor=original;
  else delete result.coverFor;
  return result;
}
export function changeTeam(row,teachers) {
  if (!row.coverFor) return {...row,teachers};
  if (teachers.length!==row.teachers.length)
    throw Error('Use Review existing relief before changing the size of this team.');
  return withLinks(row,teachers,row.coverFor.map((id,i)=>id===row.teachers[i]?teachers[i]:id));
}
export function reviseCover(rows,decisions) {
  const updated=new Map();
  for (const {row,index,choice,teacher} of decisions) {
    const item=updated.get(row) || row;
    const original=item.coverFor?.[index];
    if (!rows.includes(row) || !original || original===item.teachers[index])
      throw Error('This lesson changed. Review the links again.');
    const previous=[...item.coverFor], teachers=[...item.teachers];
    if (choice==='restore') teachers[index]=original;
    else if (choice==='convert') previous[index]=teachers[index];
    else if (choice==='replace' && teacher) teachers[index]=teacher;
    else throw Error('Choose a replacement teacher.');
    updated.set(row,withLinks(item,teachers,previous));
  }
  const busy=new Set();
  return rows.map(row=>{
    const item=updated.get(row) || row;
    if (!item.pit && !item.suspended && !item.recess) for (const id of item.teachers)
      for (const p of periods(item.periods)) {
        const key=id+':'+p;
        if (busy.has(key)) throw Error('A teacher already has a lesson in P'+p+'. Check both cards.');
        busy.add(key);
      }
    return item;
  });
}

export function reviewCover(dialog,lessons,names,edit) {
  const d=dialog('Review existing relief');
  const links=planningLinks(lessons);
  d.add(el('p',links.length ?
    'These are links in the plan. Changes leave operational cover, absences and messages untouched. Check the Card Pit for displaced lessons.' :
    'There are no linked covers in this plan. Import a final day file to review existing relief.'));
  const decisions=[];
  for (const link of links) {
    const {row,original,current}=link;
    const label=[row.pit?'Card Pit':'P'+row.periods,row.suspended && 'Suspended',row.className,row.subject].filter(Boolean).join(' · ');
    const box=el('fieldset'), who=names.get(current)+' for '+names.get(original);
    box.append(el('legend',label),el('p',who));
    if (edit) {
      const action=el('select'), teacher=el('select');
      action.setAttribute('aria-label',label+' · '+who);
      action.add(new Option('Keep current cover',''));
      action.add(new Option('Restore '+names.get(original),'restore'));
      action.add(new Option('Reassign cover','replace'));
      action.add(new Option('Keep '+names.get(current)+' as the regular teacher','convert'));
      teacher.setAttribute('aria-label','Replacement · '+label);
      teacher.hidden=true;
      teacher.add(new Option('Choose a teacher',''));
      action.onchange=()=>{
        teacher.hidden=action.value!=='replace';
        if (!teacher.hidden && teacher.options.length===1) for (const [id,name] of names)
          if (!row.teachers.includes(id) && !row.coverFor.includes(id)) teacher.add(new Option(name,id));
      };
      box.append(action,teacher);
      decisions.push(()=>({...link,choice:action.value,teacher:teacher.value}));
    }
    d.add(box);
  }
  if (decisions.length) d.submit('Update draft',()=>{
    const changes=decisions.map(read=>read()).filter(c=>c.choice);
    if (!changes.length) throw Error('Choose a change or cancel the review.');
    if (!edit(reviseCover(lessons,changes))) throw Error('This plan changed. Reopen the review.');
  });
  d.show();
}
