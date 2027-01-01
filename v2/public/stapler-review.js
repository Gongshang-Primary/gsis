import {el} from './ui.js';
import {periods} from './suite-roster-policy.js';
import {validateCoverRefs} from './roster-stapler-relief.js';
import {recessClassKeys} from './roster-rules.js';

// These links are planning data only. They convey no absence or permission
// to contact the replacement.
export function planningLinks(lessons) {
  return lessons.flatMap(row=>(row.coverFor || []).flatMap((original,index)=>
    original===row.teachers[index] ? [] : [{row,index,original,current:row.teachers[index]}]));
}
// The original, replacement and displaced cards are one decision. The
// same map drives Pit labels and the route into the relief review.
export function reliefLinks(lessons,names) {
  const links=new Map();
  const add=(id,label)=>{
    if (!id) return;
    if (!links.has(id)) links.set(id,new Set());
    links.get(id).add(label);
  };
  for (const {row,index,original,current} of planningLinks(lessons)) {
    const ref=row.coverRefs?.[index];
    const name=names.get(original) || 'previous teacher';
    const who=names.get(current) || 'replacement';
    add(row.id,'Cover for '+name);
    add(ref?.original,'Original lesson · Cover by '+who);
    add(ref?.displaced,'Displaced by cover for '+name+' · '+row.subject);
  }
  return links;
}

const reviewFirst='Use Review existing relief before editing this cover or its linked lesson.';
export function guardCoverEdit(before,after) {
  const protectedIds=new Set();
  for (const row of before) if (row.coverFor) {
    protectedIds.add(row.id);
    for (const ref of row.coverRefs || []) {
      if (ref?.original) protectedIds.add(ref.original);
      if (ref?.displaced) protectedIds.add(ref.displaced);
    }
  }
  if (!protectedIds.size) return;
  const next=new Map(after.map(row=>[row.id,row]));
  for (const row of before) if (protectedIds.has(row.id) && row!==next.get(row.id) &&
      JSON.stringify(row)!==JSON.stringify(next.get(row.id)))
    throw Error(reviewFirst);
}
function withLinks(row,teachers,original,refs=[]) {
  if (new Set(teachers).size!==teachers.length || new Set(original).size!==original.length)
    throw Error('That teacher is already part of this lesson.');
  const result={...row,teachers};
  if (original.some((id,i)=>id!==teachers[i])) result.coverFor=original;
  else delete result.coverFor;
  if (refs.some(Boolean)) result.coverRefs=refs;
  else delete result.coverRefs;
  return result;
}
export function changeTeam(row,teachers) {
  if (!row.coverFor) return {...row,teachers};
  if (row.coverRefs) throw Error(reviewFirst);
  if (teachers.length!==row.teachers.length)
    throw Error('Use Review existing relief before changing the size of this team.');
  return withLinks(row,teachers,row.coverFor.map((id,i)=>id===row.teachers[i]?teachers[i]:id));
}
function finishCoverEdit(edited,extra,release,consume) {
  const rows=edited.filter(r=>!consume.has(r.id)).map(r=>{
    if (!release.has(r.id)) return r;
    const {pit,...lesson}=r;
    return lesson;
  }).concat(extra);
  if (rows.length>5000) throw Error('Use at most 5000 lessons.');
  validateCoverRefs(rows);
  checkLessonSlots(rows,{restoring:true});
  return rows;
}

// Bulk changes and restored cover must remain eligible for preview and
// recovery. Check the resulting timetable, including untouched team members.
export function checkLessonSlots(rows,{restoring=false}={}) {
  const busy=new Set(), recess=new Map();
  for (const row of rows) if (row.recess && !row.pit)
    for (const name of recessClassKeys(row)) for (const p of periods(row.periods)) recess.set(name+':'+p,row.className);
  for (const row of rows) if (!row.pit && !row.suspended && !row.mat && !row.recess) {
    const names=recessClassKeys(row);
    for (const p of periods(row.periods)) {
      for (const name of names) {
        const label=recess.get(name+':'+p);
        if (label) throw Error(restoring ? 'The restored lesson overlaps recess in P'+p+'. Review both cards.' :
          label+' has recess at P'+p+'. No changes applied.');
      }
      for (const id of row.teachers) {
        const key=id+':'+p;
        if (busy.has(key)) throw Error('A teacher already has a lesson in P'+p+'. Check both cards.');
        busy.add(key);
      }
    }
  }
}

function single(row,teacher,period) {
  const {coverFor,coverRefs,pit,...lesson}=row;
  return {...lesson,id:crypto.randomUUID(),periods:String(period),teachers:[teacher]};
}

// Rebuild each team once. The original comes back when its cover leaves
// that period. A displaced lesson comes back when its teacher becomes free.
export function reviseCover(rows,decisions) {
  validateCoverRefs(rows);
  const cards=new Set(rows), changes=new Map(), extra=[], release=new Set(), consume=new Set();
  for (const decision of decisions) {
    const {row,index}=decision;
    if (!cards.has(row) || !row.coverFor?.[index] || row.coverFor[index]===row.teachers[index] ||
        changes.get(row)?.has(index)) throw Error('This lesson changed. Review the links again.');
    if (!changes.has(row)) changes.set(row,new Map());
    changes.get(row).set(index,decision);
  }
  const edited=rows.flatMap(row=>{
    if (!changes.has(row)) return [row];
    const teachers=[], previous=[], refs=[];
    const slots=periods(row.periods);
    let activate=false;
    for (const [i,current] of row.teachers.entries()) {
      const original=row.coverFor[i], ref=row.coverRefs?.[i] ?? null;
      const decision=changes.get(row).get(i);
      if (!decision) {
        teachers.push(current); previous.push(original); refs.push(ref);
        continue;
      }
      const {choice,teacher}=decision;
      if (choice==='convert') {
        teachers.push(current); previous.push(current); refs.push(null);
        continue;
      }
      if (ref?.displaced && (choice!=='replace' || current!==teacher)) release.add(ref.displaced);
      if (choice==='restore') {
        if (!ref?.original) {
          teachers.push(original); previous.push(original); refs.push(null);
        }
      } else if (choice==='remove' && !row.pit && !row.suspended) {
        for (const p of slots) {
          let id=ref?.original;
          if (!id) {
            const active=single(row,original,p);
            extra.push(active);
            id=active.id;
          }
          extra.push({...single(row,current,p),pit:true,coverFor:[original],
            coverRefs:[{period:ref?.period ?? p,original:id}]});
        }
      } else if (choice==='replace' && teacher && teacher!==original) {
        if (row.pit && ref?.original) {
          consume.add(ref.original);
          activate=true;
        }
        teachers.push(teacher); previous.push(original);
        refs.push(ref && (activate || ref.displaced && current!==teacher ? {period:ref.period} : ref));
      } else throw Error('Choose a replacement teacher.');
    }
    if (!teachers.length) return [];
    const item=withLinks(row,teachers,previous,refs);
    if (activate) {
      delete item.pit;
      item.periods=String(row.coverRefs.find(Boolean).period);
    }
    return [item];
  });
  return finishCoverEdit(edited,extra,release,consume);
}

export function moveLinkedCover(rows,card,from,patch) {
  validateCoverRefs(rows);
  const slots=periods(card.periods);
  if (card.suspended || !slots.length || (card.pit && (!card.coverRefs || slots.length!==1)) ||
      (patch.className!==undefined && patch.className!==card.className)) throw Error(reviewFirst);
  const rest=slots.filter(p=>p!==from);
  const piece=rest.length ? {...card,id:crypto.randomUUID(),periods:String(from)} : card;
  const base=rest.length ? rows.flatMap(row=>row===card ? [{...card,periods:rest.join(',')},piece] : [row]) : rows;
  if (patch.pit) return reviseCover(base,planningLinks([piece]).map(link=>({...link,choice:'remove'})));
  const target=Number(patch.periods);
  const teachers=patch.teachers || card.teachers, previous=[], refs=[], extra=[], release=new Set(), consume=new Set();
  for (const [i,original] of card.coverFor.entries()) {
    const current=card.teachers[i], teacher=teachers[i], prior=card.coverRefs?.[i];
    if (current===original) {
      previous.push(teacher); refs.push(null);
      continue;
    }
    const period=prior?.period ?? from;
    const ref={period};
    if (prior?.displaced) {
      if (teacher!==current || target!==period) release.add(prior.displaced);
      else ref.displaced=prior.displaced;
    }
    if (target!==period) {
      ref.original=prior?.original;
      if (!ref.original) {
        const active=single(piece,original,period);
        extra.push(active);
        ref.original=active.id;
      }
    } else if (prior?.original) consume.add(prior.original);
    previous.push(original);
    refs.push(original===teacher ? null : ref);
  }
  const moved=withLinks({...piece,...patch},teachers,previous,refs);
  delete moved.pit;
  return finishCoverEdit(base.map(row=>row===piece ? moved : row),extra,release,consume);
}

export function reviewCover(dialog,lessons,names,edit) {
  const d=dialog('Review existing relief');
  const links=planningLinks(lessons);
  d.add(el('p',links.length ?
    'These are links in the plan. Changes leave operational cover, absences and messages untouched. Check the Card Pit for displaced lessons.' :
    'There are no linked covers in this plan. Import a final day file to review existing relief.'));
  const decisions=[], byId=new Map(lessons.map(r=>[r.id,r]));
  for (const link of links) {
    const {row,index,original,current}=link;
    const ref=row.coverRefs?.[index], displaced=byId.get(ref?.displaced);
    const label=[row.pit?'Card Pit':'P'+row.periods,row.suspended && 'Suspended',row.className,row.subject].filter(Boolean).join(' · ');
    const box=el('fieldset'), who=names.get(current)+' for '+names.get(original);
    box.append(el('legend',label),el('p',who));
    const period=ref ? 'P'+ref.period : row.periods ? 'P'+row.periods : 'Period unknown';
    box.append(el('p',[ref ? 'Original lesson' : 'Original teacher',names.get(original),period,row.className,row.subject,row.venue,
      ref?.original && 'On timetable'].filter(Boolean).join(' · ')));
    if (displaced) box.append(el('p',['Displaced lesson in Card Pit',names.get(current),'P'+displaced.periods,
      displaced.className,displaced.subject,displaced.venue].filter(Boolean).join(' · ')));
    if (!ref) box.append(el('p',row.pit || row.suspended ?
      'This older link has no verified original placement. Editing it keeps the card off the timetable.' :
      'This older link records the original teacher only. Changes use the current periods and lesson details.','ops-warning'));
    if (edit) {
      const action=el('select'), teacher=el('select'), preview=el('p',null,'hint');
      preview.setAttribute('role','status');
      action.setAttribute('aria-label',label+' · '+who);
      action.add(new Option('Keep current cover',''));
      if (!row.pit && !row.suspended) action.add(new Option('Remove cover to Card Pit','remove'));
      action.add(new Option(ref?.original ? 'Keep original and discard cover' : 'Restore '+names.get(original),'restore'));
      action.add(new Option('Reassign cover','replace'));
      action.add(new Option('Keep '+names.get(current)+' as the regular teacher','convert'));
      teacher.setAttribute('aria-label','Replacement · '+label);
      teacher.hidden=true;
      teacher.add(new Option('Choose a teacher',''));
      action.onchange=teacher.onchange=()=>{
        teacher.hidden=action.value!=='replace';
        if (!teacher.hidden && teacher.options.length===1) for (const [id,name] of names)
          if ((!row.teachers.includes(id) || row.pit && ref?.original && current===id) && !row.coverFor.includes(id))
            teacher.add(new Option(name,id));
        const target=row.pit && ref ? period : row.pit || row.suspended ? 'off timetable' : 'P'+row.periods;
        const result={
          remove:(ref?.original ? 'Keep ' : 'Restore ')+names.get(original)+' at '+period+'. '+names.get(current)+' moves to Card Pit.',
          restore:ref?.original ? 'Discard the linked cover. Keep '+names.get(original)+' at '+period+'.' :
            'Return this card to '+names.get(original)+' · '+target+'. No cover card will remain.',
          replace:teacher.value ? 'Replacement · '+names.get(teacher.value)+' · '+target+
            (ref?.original && !row.pit ? '. Keep '+names.get(original)+' at '+period+'.' : '.') :
            'Choose a replacement teacher.',
          convert:'Remove the link. Keep the current placement as a regular lesson.',
        }[action.value];
        preview.textContent=result ? result+(displaced ? action.value==='convert' ?
          ' The displaced lesson stays in Card Pit.' :
          ' Return '+displaced.subject+' to '+names.get(current)+' at '+period+'.' : '') : '';
      };
      box.append(action,teacher,preview);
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
