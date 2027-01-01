// File review is local. Never put reasons, offline identities, assignments or
// protected decisions in a shared lesson. A conversion only changes the grid.
import { periods } from './suite-roster-policy.js';

const slot=(id,p)=>id+':'+p;
const check=(ok,message)=>{if (!ok) throw Error(message);};
const normalize=s=>s.trim().normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const sameClass=(a,b)=>same(a.classIds,b.classIds) && a.group===b.group && a.venue===b.venue;
const annotation=/^(.+) \((for|swapped w\/) (.+)\)$/;
export const privateText=/(?:^absent\s*[—–-]|\(absent\s*[—–-])/i;
const uncertain='Needs review. A relief link is missing, ambiguous or edited. Check the original Offline JSON before importing.';

// A linked legacy card may be parked or reassigned. The date, period,
// lesson details, original teacher and linked source must still agree.
export function nativeRelief(plan,teachers) {
  const slots=new Map(), absent=new Set(), links=new Set(), relief=[], replacements=new Map();
  const names=new Map(), parked=new Map(), displaced=[];
  const classes=new Map(plan.classes.map(c=>[c.id,c.name]));
  for (const t of plan.teachers) for (const name of new Set([t.name,t.timetableName].map(normalize))) {
    names.set(name,names.has(name) ? null : t.staffId);
  }
  function verified(t,linked=false) {
    const s=t.source, o=t.offlineSource;
    return t.kind==='lesson' && /^offline:\d+:\d+$/.test(t.id) && !t.baselineId && s && o &&
      Number.isInteger(s.period) && !!plan.periods[s.period] && teachers.has(t.teacherId) && teachers.has(s.teacherId) &&
      s.teacherId===o.teacherId && typeof o.teacher==='string' && names.get(normalize(o.teacher))===s.teacherId &&
      Array.isArray(s.classIds) && s.classIds.every(id=>classes.has(id)) &&
      s.classIds.map(id=>classes.get(id)).join(', ')===o.className && sameClass(t,s) &&
      t.subject===s.subject && ['period','subject','venue','group'].every(k=>s[k]===o[k]) &&
      (linked || t.teacherId===s.teacherId) &&
      (t.location==='grid' && t.period===s.period || linked && t.location==='pit' && t.period===null);
  }
  for (const t of plan.tiles) {
    if (t.kind!=='lesson') continue;
    if (t.offlineSource) {
      const id=slot(t.source?.teacherId,t.source?.period);
      slots.set(id,slots.has(id) ? null : t);
    }
    if (privateText.test(t.subject) || privateText.test(t.source?.subject)) {
      check(verified(t),uncertain);
      const match=/^(.+) \(absent — [\s\S]+\)$/.exec(t.subject);
      check(match || /^Absent — .+/.test(t.subject),uncertain);
      absent.add(slot(teachers.get(t.teacherId),t.period));
      replacements.set(t,match ? {...t,subject:match[1]} : null);
    }
  }
  for (const t of plan.tiles) {
    const r=t.importedRelief, mark=annotation.exec(t.source?.subject);
    if (!r && !((mark || annotation.test(t.subject)) && (t.offlineSource || plan.importSource?.mode==='final-day'))) continue;
    check(mark && plan.importSource?.mode==='final-day' && verified(t,!!r),uncertain);
    const {period,teacherId:sourceTeacher}=t.source;
    const id=names.get(normalize(mark[3])), original=slots.get(slot(id,period));
    const combine=mark[2]!=='for', lesson=r?.lesson;
    check(id && id!==t.teacherId && id!==sourceTeacher && original && verified(original) && !links.has(original) &&
      slots.get(slot(sourceTeacher,period))===t,uncertain);
    links.add(original);
    if (r) {
      check(r.version===1 && r.kind===(combine?'combine':'cover') && r.linkedTileId===original.id &&
        lesson?.tileId===original.id && lesson.date===plan.date && lesson.teacherId===id &&
        lesson.period===period && sameClass(lesson,t) && typeof lesson.subject==='string' &&
        (lesson.subject || 'Relief')===mark[1],uncertain);
    }
    const subject=lesson?.subject ?? mark[1];
    let own;
    if (combine && original.subject.includes('(dropped — swapped w/ ')) {
      const match=/^(.+) \(dropped — swapped w\/ (.+)\)$/.exec(original.subject);
      check(r && match && names.get(normalize(match[2]))===sourceTeacher,uncertain);
      own={...original,teacherId:sourceTeacher,subject:match[1]};
    } else {
      check(!combine || r,uncertain);
      check(sameClass(original,t) && replacements.get(original)?.subject===(subject || 'Lesson'),uncertain);
    }
    const teacher=teachers.get(id);
    absent.add(slot(teacher,period));
    replacements.set(original,{...original,classIds:t.classIds,group:t.group,venue:t.venue,subject});
    if (t.location==='pit') {
      // A removed cover must never become an active lesson on import.
      const card={...t,subject};
      replacements.set(t,card);
      parked.set(card,teacher);
      if (own) displaced.push({...own,id:'displaced:'+t.id,location:'pit',period:null});
      continue;
    }
    replacements.set(t,own ?? null);
    relief.push({teacher,cover:teachers.get(t.teacherId),period,
      ...(own ? {displaced:teachers.get(sourceTeacher)} : {}),
      kind:combine?'combine':'cover',status:r?'Already converted':'Ready to convert'});
  }
  const tiles=plan.tiles.map(t=>replacements.has(t)?replacements.get(t):t).filter(Boolean).concat(displaced);
  for (const t of tiles) check(!privateText.test(t.subject) && !/\(dropped — swapped w\/ /.test(t.subject),uncertain);
  return {tiles,relief,absent,parked};
}

export function classicRelief(file,cards,staff,count) {
  const relief=[], absent=new Set(), assigned=new Set(), active=new Map();
  const names=new Map();
  for (const person of staff) {
    const key=normalize(person.name);
    names.set(key,names.has(key)?null:person.id);
  }
  const id=name=>{
    const value=typeof name==='string' && names.get(normalize(name));
    check(value,'A relief teacher has no unique match. Check Plan staff first.');
    return value;
  };
  const period=value=>{
    check(/^(0|[1-9]\d*)$/.test(String(value)) && Number(value)<count,'Check the Classic relief period.');
    return Number(value);
  };
  if (!file.reliefAbsences?.length) return {relief,absent};
  for (const t of cards) if (t.location!=='pit') active.set(slot(id(t.teacher),t.assignedPeriod),t);
  const signature=(tile,p)=>[file.startTime,file.periodMinutes,p].join('|')+'␞'+
    (tile?[tile.id,...[tile.subject,tile.className,tile.venue,tile.group].map(v=>v.trim())].join('␟'):'');
  for (const a of file.reliefAbsences || []) {
    check(Array.isArray(a?.periods) && Array.isArray(a.noRelief ?? []) &&
      [a.assignments,a.swaps,a.planSignatures,a.swapPlanSignatures].every(o=>o==null || (typeof o==='object' && !Array.isArray(o))),
      'Check the Classic absence and relief decisions.');
    const teacher=id(a.teacher), slots=a.periods.map(period), none=(a.noRelief || []).map(period);
    check(none.every(p=>slots.includes(p)),'Check the no relief periods.');
    for (const p of slots) {
      check(!absent.has(slot(teacher,p)),'Overlapping Classic absences.');
      absent.add(slot(teacher,p));
    }
    for (const [key,name] of Object.entries(a.assignments ?? {})) {
      const p=period(key), cover=id(name), target=slot(cover,p), own=active.get(target);
      const original=active.get(slot(teacher,p)), combine=!!a.swaps?.[key];
      check(slots.includes(p) && !none.includes(p) && a.reliefNeeded!==false && original,
        'Classic relief has no matching lesson.');
      check((a.planSignatures?.[key]==null || a.planSignatures[key]===signature(original,p)) &&
        (!combine || a.swapPlanSignatures?.[key]==null || a.swapPlanSignatures[key]===signature(own,p)),
        'Classic relief refers to an older planning timetable. Review the original file.');
      check(!assigned.has(target) && (!own || combine),'Clashing Classic relief assignments.');
      assigned.add(target);
      relief.push({teacher,cover,period:p,kind:combine?'combine':'cover',status:'Ready to convert'});
    }
  }
  check([...assigned].every(key=>!absent.has(key)),'Classic relief assigns a teacher who is absent.');
  return {relief,absent};
}

export function resolveRelief({lessons,relief,absent},choices,staff) {
  if (!relief?.length) return lessons;
  const moves=new Map(), reserved=new Set(), busy=new Set();
  for (const row of lessons) if (!row.pit && !row.suspended)
    for (const p of periods(row.periods)) for (const id of row.teachers) busy.add(slot(id,p));
  relief.forEach(({teacher,period,cover,kind,displaced},i)=>{
    const id=choices[i];
    if (id===null) return; // remove cover and keep the original lesson
    check(id && staff.some(s=>s.id===id),'Choose what to do with each relief assignment.');
    const target=slot(id,period), from=slot(teacher,period);
    check(busy.has(from) && !moves.has(from),'Check the original lesson.');
    check(!reserved.has(target) && !absent.has(target),'The selected teacher is absent or already assigned.');
    const own=slot(displaced ?? cover,period);
    if (busy.has(target)) check(kind==='combine' && target===own,'The selected teacher is busy.');
    if (kind==='combine' && busy.has(own) && (displaced || target===own)) moves.set(own,null);
    reserved.add(target);
    moves.set(from,id);
  });
  if (!moves.size) return lessons;
  const result=lessons.flatMap(row=>{
    if (row.pit || row.suspended || row.recess) return [row];
    const kept=[], changed=[];
    for (const p of periods(row.periods)) {
      if (!row.teachers.some(id=>moves.has(slot(id,p)))) {kept.push(p);continue;}
      const next=[], original=[], parked=[];
      for (const id of row.teachers) {
        const to=moves.get(slot(id,p));
        if (to===null) parked.push(id);
        else { next.push(to ?? id); original.push(id); }
      }
      const piece={...row,periods:String(p)};
      const link=original.some((id,i)=>id!==next[i]) ? {coverFor:original} : {};
      if (next.length) changed.push({...piece,id:crypto.randomUUID(),teachers:next,...link});
      if (parked.length) changed.push({...piece,id:crypto.randomUUID(),teachers:parked,pit:true});
    }
    if (!changed.length) return [row];
    return kept.length ? [{...row,periods:kept.join(',')},...changed] : changed;
  });
  check(result.length<=5000,'Too many lessons after splitting relief periods.');
  return result;
}
