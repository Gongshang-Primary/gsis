import {recessLevel,validFormLevels} from './stapler-cohorts.js';
import {plannerClassNames as classNames,membership,plannerClassMap,plannerScope,validMembership,combinedLabelLimit,lessonTextLimit,classListLimit} from './roster-membership.js';
import {recessClassKeys,recessFormKey} from './roster-rules.js';
import {legacyClassKey,validClasses} from './stapler-classes.js';
// v0.9.9y shared/roster-stapler.js uses schema 1. Its recovery file wraps
// the current plan in schema 2 alongside private data and pending actions.
// Never copy that envelope, staff credentials or confirmation into a draft.
import { periods, schedule } from './suite-roster-policy.js';
import { nativeRelief, privateText, validateCoverRefs } from './roster-stapler-relief.js';
import { planTiming, planCount, sameBreakMinutes } from './stapler-times.js';

const check=(ok,error)=>{if (!ok) throw Error(error);};
const key=name=>name.trim().normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
const code=value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,54}$/.test(value);
function label(value,limit=classListLimit,field='the subject, class and venue') {
  check(typeof value==='string' && value.length<=limit && (value==='' || value.trim()) &&
    !/[\x00-\x1f\x7f]/.test(value),'Check '+field+'. V2 accepts up to '+limit+' characters per field.');
  return value;
}
function timing(starts,ends,endOfDayMinutes) {
  return planTiming({starts,ends,endOfDayMinutes}).periods;
}
// File origins constrain automatic matches. Only the current plan or a
// reviewed administrator choice can supply an identity.
export function checkPlanningMatch(planning, matches, reviewed) {
  check(planning===undefined || typeof planning==='boolean','Check the planning teacher marker.');
  if (planning && !reviewed && matches.some(person=>!person.guest))
    throw Error('No unique current match for a planning teacher. Review the file row before assigning a school teacher.');
}
export function compactGuests(file) {
  const rows=file.guestRows===undefined ? [] : file.guestRows;
  check(Array.isArray(rows) && rows.length<=file.names.length &&
    rows.every(i=>Number.isInteger(i) && i>=0 && i<file.names.length) &&
    new Set(rows).size===rows.length,'Check the planning teacher rows.');
  return new Set(rows);
}

// Manual matches are scoped to the reviewed file and the current staff list.
// They must not follow an export or enter the saved plan.
export function checkedMapping({teacherMapping,staff,canConfigure,canMapTeachers},sources) {
  if (teacherMapping===undefined) return new Map();
  check(teacherMapping instanceof Map,'Check the teacher matches.');
  if (teacherMapping.size) {
    check(canConfigure===true && canMapTeachers===true,'Only a Roster administrator managing this plan can match teachers.');
    const known=new Set(sources), used=new Set();
    for (const [source,target] of teacherMapping) {
      check(known.has(source) && !used.has(target) && staff.filter(p=>p.id===target).length===1,
        'Choose one unique current teacher for each match.');
      used.add(target);
    }
  }
  return teacherMapping;
}
function unique(rows,field) {
  const ids=new Set();
  for (const row of rows) {
    const id=row?.[field];
    check(typeof id==='string' && id.trim() && !ids.has(id),'Missing or duplicate '+field+' in the timetable.');
    ids.add(id);
  }
}
const rowFields=['id','teachers','periods','subject','venue','className','groupOnly','pit','suspended','mat','recess','defaultPeriods','coverFor','coverRefs'];
function validateRows(rows,staff,count,bells) {
  check(rows.length<=5000,'V2 supports up to 5000 lessons.');
  unique(rows,'id');
  const occupied=new Map(), recesses=new Set();
  const assigned=new Set(), members=new Set(staff.map(p=>p.id));
  for (const [index,row] of rows.entries()) {
    const card='card '+(index+1)+' ';
    check(Object.keys(row).every(k=>rowFields.includes(k)),
      'This lesson contains additional fields. Keep the original plan.');
    label(row.className,combinedLabelLimit,card+'class and group');
    label(row.subject,row.mat?240:lessonTextLimit,card+(row.mat?'reason':'subject'));
    label(row.venue===undefined ? '' : row.venue,lessonTextLimit,card+'venue');
    check(row.groupOnly===undefined || validMembership(row),'Check the teaching group without a class.');
    check((row.pit===undefined || typeof row.pit==='boolean') &&
      (row.suspended===undefined || typeof row.suspended==='boolean') &&
      (row.mat===undefined || (['class','teacher'].includes(row.mat) && row.suspended && !row.pit &&
        row.subject?.trim() && row.teachers?.length===(row.mat==='teacher'?1:0) &&
        (row.mat==='teacher' || row.className?.trim()))) &&
      (row.recess===true || (row.recess===undefined && row.defaultPeriods===undefined)),
      'Check the suspension and recess markers.');
    check(code(row.id) && typeof row.periods==='string' && row.periods.length<=240 &&
      Array.isArray(row.teachers) && (row.teachers.length || row.mat==='class' || row.recess===true) && row.teachers.every(id=>members.has(id)) &&
      new Set(row.teachers).size===row.teachers.length,'Check lesson identities, periods and teachers.');
    if (row.coverFor!==undefined) {
      const original=row.coverFor;
      check(!row.recess && !row.mat && Array.isArray(original) && original.length===row.teachers.length &&
        original.every(id=>members.has(id)) && new Set(original).size===original.length &&
        original.some((id,i)=>id!==row.teachers[i]),'Check original teacher links for imported cover.');
    }
    check(!privateText.test(row.subject) && !/\(dropped — swapped w\/ /.test(row.subject),'Check private absence annotations before importing or exporting.');
    const slots=periods(row.periods,!!row.pit && !row.recess);
    check(slots.every(p=>p<count),'Only P0 to P'+(count-1)+' have configured Roster timings.');
    const classes=recessClassKeys(row);
    if (row.recess) {
      const [name]=classes;
      check(validMembership(row) && classes.length===1 && name && !recesses.has(name) && !row.mat && !row.suspended && !row.teachers.length &&
        row.subject==='Recess' && typeof row.defaultPeriods==='string' && row.defaultPeriods.length<=240,
        'Check the class recess card.');
      const base=periods(row.defaultPeriods,false);
      check(base.at(-1)<count && [base,slots].every(list=>list.at(-1)-list[0]+1===list.length) &&
        (slots.length===base.length || (bells && sameBreakMinutes(base,slots,bells))),
        'Check the recess duration and default periods.');
      recesses.add(name);
    }
    if (row.pit || row.suspended) continue;
    for (const name of classes) for (const p of slots) {
      const at=name+':'+p;
      check(!occupied.has(at) || (!occupied.get(at) && !row.recess),'Class recess overlaps another card at P'+p+'.');
      occupied.set(at,!!row.recess);
    }
    for (const p of slots) for (const id of row.teachers) {
      const slot=p+':'+id;
      check(!assigned.has(slot),'A teacher has more than one active lesson at P'+p+'.');
      assigned.add(slot);
    }
  }
  validateCoverRefs(rows);
}

// Native cards have one teacher and one period. Keep V2 row boundaries in
// an optional index. Never use it as a second source of lesson content.
function continuous(slots) {
  return slots.every((p,i)=>!i || slots[i-1].endMinutes===p.startMinutes);
}
function checkClassNames(names) {
  check(!names.some(name=>/[;/]/.test(name)),
    'A single class name contains a slash or semicolon. Rename that class in the original planner before importing.');
}

export function nativePlan(options,{separateIncomplete=false,individualLevels}={}) {
  const {date,staff,lessons,customClasses=[],emptyClasses=[],formLevels}=options;
  check(lessons.length || customClasses.length || emptyClasses.length || options.ends || staff.some(p=>p.guest),'Add a lesson or class before downloading recovery JSON.');
  const {periods:slots,endOfDayMinutes}=planTiming(options);
  validateRows(lessons,staff,slots.length,slots);
  const teachers=staff.map(({name,guest},i)=>({staffId:'v2:'+i,name,timetableName:name,...(guest ? {adhoc:true} : {})}));
  check(teachers.length<=500 && teachers.every(p=>p.name?.trim()) &&
    new Set(teachers.map(t=>key(t.name))).size===teachers.length,'Native recovery needs up to 500 unique timetable names.');
  const ids=new Map(staff.map((p,i)=>[p.id,teachers[i].staffId]));
  const classes=[], classIds=new Map(), tiles=[], groups=[], mats=[], v2Mats=[], recessDefaults=[], v2Recesses=[];
  check(validClasses(customClasses) && validClasses([...customClasses,...emptyClasses],1000),
    'Native recovery requires distinct class names without commas or teaching groups. Check for aliases such as 4A and P4A.');
  checkClassNames([...customClasses,...emptyClasses]);
  check(formLevels===undefined || validFormLevels(formLevels,customClasses),'Check the form levels and custom classes.');
  const grade=recessLevel(options);
  const labels=plannerClassMap(lessons,[...customClasses,...emptyClasses,...(formLevels || []).map(f=>f.name)]);
  function addClass(name) {
    const id='class:'+classes.length;
    const level=formLevels ? grade(name) : undefined;
    classes.push({id,name,...(customClasses.includes(name)?{adhoc:true}:{}),traditional:!!level,level:level ?? null,venue:''});
    classIds.set(name,id);
  }
  for (const name of [...customClasses,...emptyClasses]) addClass(name);
  for (const row of lessons) {
    const {id,subject,className,venue=''}=row;
    const members=classNames(row).map(name=>labels.get(legacyClassKey(name))), tg=membership(row)[1];
    const resolved=[members.join(', '),tg].filter(Boolean).join(' · ');
    check(validMembership(row) && validClasses(members) && resolved.length<=combinedLabelLimit,
      'Check class memberships. Separate class names with commas and use one class per recess.');
    for (const name of members) if (!classIds.has(name)) addClass(name);
    if (row.recess) {
      const cls=classes.find(c=>c.name===members[0]);
      const level=grade(cls.name);
      const alias=cls.name===className ? {} : {v2ClassName:className};
      const now=periods(row.periods,false), base=periods(row.defaultPeriods,false);
      const startMinutes=slots[base[0]].startMinutes,endMinutes=slots[base.at(-1)].endMinutes;
      const durationMinutes=endMinutes-startMinutes;
      const def=recessDefaults.find(r=>r.level===level);
      // Legacy allows a single default per level. Keep overrides in a
      // separate V2 index instead of inventing a level or losing changes.
      if (!level || individualLevels?.has(level) || ![base,now].every(span=>continuous(span.map(p=>slots[p]))) ||
          (def && (def.startMinutes!==startMinutes || def.endMinutes!==endMinutes)) ||
        slots[now.at(-1)].endMinutes-slots[now[0]].startMinutes!==durationMinutes) {
        v2Recesses.push({id,classId:cls.id,...alias,periods:row.periods,defaultPeriods:row.defaultPeriods,venue,
          ...(row.pit ? {pit:true} : {})});
        continue;
      }
      if (!def) recessDefaults.push({level,startMinutes,endMinutes});
      Object.assign(cls,{level,traditional:true,venue});
      const source={teacherId:null,classIds:[cls.id],period:base[0],subject:'Recess',venue,group:''};
      tiles.push({...source,id:'recess:'+encodeURIComponent(cls.id),kind:'recess',source,
        period:row.pit?null:now[0],durationMinutes,location:row.pit?'pit':'grid',baselineId:null,v2Id:id,...alias,
        ...(row.pit || row.periods!==now.join(',') ? {v2Periods:row.periods} : {}),
        ...(row.defaultPeriods!==base.join(',') ? {v2DefaultPeriods:row.defaultPeriods} : {})});
      continue;
    }
    if (row.mat) {
      const range=periods(row.periods,false);
      // A legacy mat can target only one whole class or teacher. Never
      // widen a group suspension or turn gaps into suspended periods.
      if ((row.mat==='class' && (tg || members.length!==1)) ||
          range.length!==range.at(-1)-range[0]+1) {
        v2Mats.push({id,target:row.mat,teacherId:row.mat==='teacher' ? ids.get(row.teachers[0]) : null,
          classIds:members.map(name=>classIds.get(name)),group:tg,className,periods:row.periods,reason:subject,venue});
        continue;
      }
      mats.push({id,target:row.mat,targetId:row.mat==='teacher' ? ids.get(row.teachers[0]) : classIds.get(members[0]),
        ...(row.mat==='class' && resolved!==className ? {v2ClassName:className} : {}),
        fromPeriod:range[0],toPeriod:range.at(-1),reason:subject,v2Periods:row.periods,...(venue ? {v2Venue:venue} : {})});
      continue;
    }
    const group={id,periods:row.periods,pit:!!row.pit,suspended:!!row.suspended,cards:[],
      ...(row.groupOnly ? {groupOnly:true,className} : resolved!==className ? {className} : {})};
    const unplaced=group.pit || group.suspended;
    const cardPeriods=periods(row.periods);
    for (const [i,t] of row.teachers.entries()) for (const period of cardPeriods.length ? cardPeriods : [null]) {
      const fields={teacherId:ids.get(t),classIds:members.map(name=>classIds.get(name)),period,subject,venue,group:tg};
      const card='v2:'+tiles.length;
      group.cards.push(card);
      const original=row.coverFor?.[i];
      tiles.push({...fields,id:card,kind:'lesson',period:unplaced ? null : period,
        ...(original && original!==t ? {v2CoverFor:ids.get(original)} : {}),
        ...(row.coverRefs?.[i] ? {v2CoverRef:{...row.coverRefs[i]}} : {}),
        location:unplaced ? 'pit' : 'grid',baselineId:null,source:fields});
      check(tiles.length<=20000,'Too many cards for native recovery.');
    }
    groups.push(group);
  }
  const formRows=formLevels?.map(f=>{
    const name=labels.get(legacyClassKey(f.name));
    if (!classIds.has(name)) addClass(name);
    return classIds.get(name);
  });
  // Classic requires one recess card for every traditional class at a
  // level with a default. Never demote a form to make an incomplete level fit.
  if (formLevels) {
    const marked=new Set(tiles.filter(t=>t.kind==='recess').map(t=>t.classIds[0]));
    const missing=new Set(classes.filter(c=>c.traditional && !marked.has(c.id) &&
      recessDefaults.some(d=>d.level===c.level)).map(c=>c.level));
    // Only the embedded editor has separate V2 controls for these breaks.
    // Retry once, keeping complete cohorts and the full form catalogue.
    if (missing.size && separateIncomplete) return nativePlan(options,{individualLevels:missing});
    check(!missing.size,'This level has individual or missing class breaks. Keep the form levels with V2 recovery.');
  }
  const names=classes.map(c=>legacyClassKey(c.name));
  check(classes.length<=1000 && new Set(names).size===names.length,'Native recovery requires distinct class names. Check for aliases such as 4A and P4A.');
  const baseline={tiles:[],teachers:teachers.filter(t=>!t.adhoc),classes:classes.filter(c=>!c.adhoc),periods:slots,venues:[...new Set(lessons.map(l=>l.venue).filter(Boolean))],
    endOfDayMinutes,parity:null,recessDefaults,subjectCategories:{}};
  return {...baseline,teachers,classes,schema:1,date,baselineId:'v2:'+date,id:'stapler:'+date,revision:0,nextId:1,
    ...(formRows ? {v2FormRows:formRows} : {}),
    ...(emptyClasses.length ? {v2ClassRows:emptyClasses.map(name=>classIds.get(name))} : {}),
    status:'draft',baseline,tiles,mats,warnings:[],v2Groups:groups,...(v2Mats.length ? {v2Mats} : {}),...(v2Recesses.length ? {v2Recesses} : {})};
}

function grouped(index,rows) {
  check(Array.isArray(index) && index.length<=5000,'Invalid V2 lesson index.');
  const message='The native cards changed. Review the edited file before restoring it as separate cards.';
  const remaining=new Map(rows.map(r=>[r.card,r]));
  const result=[];
  for (const group of index) {
    check(group && Array.isArray(group.cards) && group.cards.length && group.cards.length<=remaining.size &&
      typeof group.periods==='string' && group.periods.length<=240 &&
      typeof group.pit==='boolean' && typeof group.suspended==='boolean',message);
    const slots=periods(group.periods,group.pit);
    if (!slots.length) slots.push(null);
    const people=[],original=[],refs=[];
    let first;
    for (let i=0;i<group.cards.length;i++) {
      const id=group.cards[i], row=remaining.get(id);
      check(row,message);
      remaining.delete(id);
      first ??= row;
      if (i%slots.length===0) {
        people.push(row.teacher);
        original.push(row.coverFor ?? row.teacher);
        refs.push(row.ref ?? null);
      }
      check((row.coverFor ?? row.teacher)===original.at(-1),'Inconsistent cover links in a lesson group.');
      check(row.teacher===people.at(-1) && row.subject===first.subject && row.className===first.className && row.groupOnly===first.groupOnly &&
        row.venue===first.venue && row.pit===(group.pit || group.suspended) && row.period===slots[i%slots.length],message);
    }
    check(group.cards.length===people.length*slots.length,message);
    check(group.groupOnly===first.groupOnly,message);
    if (group.className!==undefined)
      check(validMembership(group) && plannerScope({className:group.className,groupOnly:group.groupOnly})===plannerScope(first),message);
    result.push({id:group.id,subject:first.subject,className:group.className ?? first.className,venue:first.venue,
      ...(first.groupOnly ? {groupOnly:true} : {}),
      ...(original.some((id,i)=>id!==people[i]) ? {coverFor:original} : {}),
      ...(refs.some(Boolean) ? {coverRefs:refs} : {}),
      teachers:people,periods:group.periods,suspended:group.suspended,...(group.pit ? {pit:true} : {})});
  }
  check(!remaining.size,message);
  return result;
}

function recessClass(row,classes,id) {
  const canonical=classes.get(id);
  check(canonical,'Check the recess class.');
  if (row.v2ClassName===undefined) return canonical;
  const name=label(row.v2ClassName);
  check(validMembership({className:name,recess:true}) && legacyClassKey(name)===legacyClassKey(canonical),
    'Check the original recess class name.');
  return name;
}

// Legacy parks the entire marker with a null period. Its immutable source
// gives the last known block when no V2 period history is available.
// Reset uses the level default, independently of the current placement.
function restoreRecess(t,plan,classes,index) {
  check(t.teacherId===null && t.classIds.length===1,'Check the recess class.');
  const [id]=t.classIds, className=recessClass(t,classes,id), pit=t.location==='pit';
  const {periods:slots}=plan, cls=plan.classes.find(c=>c.id===id);
  const def=plan.recessDefaults?.find(r=>r.level===cls.level);
  const base=def ? slots.findIndex(p=>p.startMinutes===def.startMinutes) : t.period;
  const duration=t.durationMinutes ?? (!pit ? slots[t.period].endMinutes-slots[t.period].startMinutes : null);
  // Only the old, placed marker format lacks a level and source card.
  if (pit || cls.traditional || def) {
    const source=t.source, venue=cls.venue || '';
    check(def && cls.traditional && base>=0 &&
      t.durationMinutes===def.endMinutes-def.startMinutes && t.id==='recess:'+encodeURIComponent(id) &&
      t.baselineId===null && t.subject==='Recess' && t.venue===venue && t.group==='' &&
      source?.period===base && source.teacherId===null && Array.isArray(source.classIds) &&
      source.classIds.length===1 && source.classIds[0]===id && source.subject==='Recess' &&
      source.venue===venue && source.group==='','Check the original recess class, source period and duration.');
  }
  function span(start,length) {
    check(Number.isInteger(start) && slots[start] && Number.isInteger(length) && length>0,'Check the recess start and duration.');
    const end=slots[start].startMinutes+length;
    const range=slots.slice(start).filter(p=>p.startMinutes<end);
    check(continuous(range) && range.at(-1)?.endMinutes===end,'The recess duration does not match the period times.');
    return range.map(p=>p.period);
  }
  function notation(value) {
    if (value===undefined) return [];
    check(typeof value==='string' && value.length<=240,'Check the saved recess periods.');
    return periods(value,false);
  }
  const saved=notation(t.v2Periods), savedBase=notation(t.v2DefaultPeriods);
  const current=span(pit ? saved[0] ?? base : t.period,duration);
  const original=span(t.source?.period ?? base,duration);
  check((!pit || !saved.length || saved.join()===current.join()) &&
    (!savedBase.length || savedBase.join()===original.join()),'Check the saved recess block and default periods.');
  return {id:code(t.v2Id)?t.v2Id:'recess_'+index,recess:true,className,subject:'Recess',
    venue:label(t.venue ?? '',lessonTextLimit),teachers:[],periods:saved.join()===current.join()?t.v2Periods:current.join(','),
    defaultPeriods:t.v2DefaultPeriods ?? original.join(','),suspended:false,...(pit ? {pit:true} : {})};
}

// A comma in an old offline label can also be part of one name. A lesson
// cannot establish its own forms. Require both dated catalogues to agree.
function sharedOfflineClasses(lessons,day,{emptyClasses=[],formLevels,customClasses=[]}) {
  const shared=lessons.filter(row=>membership(row)[0].includes(','));
  if (!shared.length) return;
  const issue='Resolve ambiguous class names in the offline file. Each class needs a matching form and level in this dated plan.';
  check(Array.isArray(day.formClasses) && day.formClasses.length<=500 &&
    validFormLevels(formLevels,customClasses) && validClasses([...emptyClasses,...customClasses],1000),issue);
  const source=day.formClasses.map(form=>{
    check(form && !form.adhoc && form.traditional!==false &&
      (!form.name || !form.className || form.name===form.className),issue);
    return {name:form.name || form.className,level:form.level};
  });
  const distinct=forms=>new Set(forms.map(f=>recessFormKey(f.name))).size===forms.length;
  check(validFormLevels(source) && distinct(source) && distinct(formLevels),issue);
  const levels=forms=>new Map(forms.map(f=>[legacyClassKey(f.name),f.level]));
  const incoming=levels(source), current=levels(formLevels);
  const regular=new Set(emptyClasses.map(legacyClassKey));
  for (const row of shared) {
    const names=classNames(row);
    check(validMembership(row) && !/[;/]/.test(membership(row)[0]) && validClasses(names) &&
      names.every(name=>{
        const id=legacyClassKey(name);
        return regular.has(id) && current.has(id) && current.get(id)===incoming.get(id);
      }),issue);
  }
}

// A V2 offline file may contain several dates, names, balances and reports.
// Select the requested date only and regenerate lesson IDs before preview.
function restoreOffline(payload,options) {
  const {date,staff,starts}=options;
  const day=payload.data?.days?.[date];
  check(day?.date===date && Array.isArray(day.staff) && Array.isArray(day.lessons) && day.lessons.length &&
    Array.isArray(day.assignments) && Array.isArray(day.absences),'No V2 offline timetable for this date.');
  const state=schedule(day);
  const mapping=checkedMapping(options,day.staff.map(p=>p.id));
  const teacherIds=new Map(), taken=new Set();
  for (const person of day.staff) {
    const matches=staff.filter(p=>mapping.has(person.id) ? p.id===mapping.get(person.id) : key(p.name)===key(person.name));
    checkPlanningMatch(person.guest,matches,mapping.has(person.id));
    if (mapping.size && matches.length===1) check(!taken.has(matches[0].id),'Choose a unique current teacher for each match.');
    if (matches.length===1 && !taken.has(matches[0].id)) {
      teacherIds.set(person.id,matches[0].id);
      taken.add(matches[0].id);
    }
  }
  const resolve=id=>{
    check(teacherIds.has(id),'No unique match for a V2 offline teacher. Check Plan staff first.');
    return teacherIds.get(id);
  };
  const lessons=day.lessons.map((row,i)=>({
    id:'offline_'+i,className:row.className,...(row.groupOnly!==undefined ? {groupOnly:row.groupOnly} : {}),subject:row.subject,venue:row.venue ?? '',periods:row.periods,
    teachers:row.teachers.map(resolve),suspended:row.suspended===true,
  }));
  validateRows(lessons,staff,Math.min(17,planCount(starts)));
  sharedOfflineClasses(lessons,day,options);
  const warnings=['Only the V2 timetable for '+date+' transfers. Other dates, absences, notes, balances, settings and operational decisions stay in the file.'];
  const absent=new Set(), relief=[];
  for (const {staffId,periods} of state.absences) if (teacherIds.has(staffId))
    for (const p of periods) absent.add(resolve(staffId)+':'+p);
  const demands=new Map(state.demands.map(d=>[d.id,d]));
  for (const item of state.assignments) {
    const demand=demands.get(item.demandId);
    if (demand.absentStaffIds.length!==1 || demand.sharedKey || item.protected || item.origin==='peer' || item.charge===0) continue;
    relief.push({teacher:resolve(demand.absentStaffIds[0]),cover:resolve(item.staffId),period:demand.period,
      kind:'cover',status:'Ready to convert'});
  }
  if (state.assignments.length>relief.length)
    warnings.push('Cover requiring separate review in Roster: '+(state.assignments.length-relief.length)+'. Shared, protected, peer, combined and recess decisions remain in the file.');
  return {lessons,warnings,...(taken.size<staff.length ? {represented:[...taken]} : {}),...(relief.length ? {relief,absent} : {})};
}

// A legacy projection can exceed the card limit or merge aliases, such
// as 4A and P4A. Offer a strictly local V2 backup in these cases. Store
// numeric teacher positions only, never account IDs or operational data.
const compactFormat='gsis-stapler/recovery/1';
// Compact V2 files keep one row per lesson. They can contain the full
// school day in multiple languages, without any embedded workbook.
export const maxRecoveryBytes=32*1024*1024;
export function checkRecoverySize(payload,size) {
  const compact=payload?.format===compactFormat;
  check(size<=(compact?maxRecoveryBytes:8*1024*1024),
    compact?'This V2 backup exceeds 32 MiB. Keep this tab open and review the plan size before leaving.':
      'Choose a native recovery file up to 8 MiB.');
}

export function recoveryBlob(plan) {
  const file=new Blob([JSON.stringify(plan)],{type:'application/json'});
  checkRecoverySize(plan,file.size);
  return file;
}

function mapTeam(row,resolve) {
  check(Array.isArray(row?.teachers) && (row.coverFor===undefined || Array.isArray(row.coverFor)),
    'Check the V2 teacher list.');
  return {...row,teachers:row.teachers.map(resolve),...(row.coverFor ? {coverFor:row.coverFor.map(resolve)} : {})};
}
export function recoveryPlan(options) {
  const {lessons,staff,date,customClasses=[],emptyClasses=[]}=options;
  let reason;
  try {
    const plan=nativePlan(options);
    // Classic separates mats and recesses from regular cards. V2 also
    // needs their positions in the original ordered draft.
    if (lessons.some(row=>row.mat || row.recess)) plan.v2Order=lessons.map(row=>row.id);
    if (new Blob([JSON.stringify(plan)]).size<=1900000) {
      const restored=restorePlan(plan,{...options,teacherMapping:undefined,separateCards:false});
      const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
      if (lessons.length===restored.lessons.length && lessons.every((row,i)=>
        (!row.mat || row.venue===restored.lessons[i].venue) &&
        Object.keys(row).every(field=>field==='pit' ? !!row.pit===!!restored.lessons[i].pit :
          same(row[field],restored.lessons[i][field]))) &&
        same(customClasses,restored.customClasses || []) && same(emptyClasses,restored.emptyClasses || []) &&
        same(options.formLevels,restored.formLevels)) return {plan};
      reason='An older planner would change the order or content of this plan.';
    } else reason='The older planner cannot fit this timetable in one file.';
  } catch (error) { reason=error.message; }
  const times=planTiming(options);
  validateRows(lessons,staff,times.periods.length,times.periods);
  const positions=new Map(staff.map(({id},i)=>[id,i]));
  const guestRows=staff.flatMap((p,i)=>p.guest ? [i] : []);
  const plan={format:compactFormat,date,...times,names:staff.map(p=>p.name),
    ...(guestRows.length ? {guestRows} : {}),
    lessons:lessons.map(row=>mapTeam(row,id=>positions.get(id))),customClasses,emptyClasses,
    ...(options.formLevels!==undefined ? {formLevels:options.formLevels} : {})};
  restoreCompact(plan,{...options,teacherMapping:undefined});
  return {plan,reason};
}
function restoreCompact(file,options) {
  const {date,staff}=options, times=planTiming(options);
  const {names,lessons,customClasses,emptyClasses,formLevels}=file;
  check(file.date===date && JSON.stringify(file.periods)===JSON.stringify(times.periods) &&
    (file.endOfDayMinutes===undefined ? file.periods.at(-1).endMinutes : file.endOfDayMinutes)===times.endOfDayMinutes,
    'Check the V2 recovery date and period times.');
  check(Array.isArray(names) && names.length<=512 && names.every(n=>typeof n==='string' && n.trim()) &&
    Array.isArray(lessons) && lessons.length<=5000 && validClasses(customClasses) && validClasses(emptyClasses,1000) &&
    !customClasses.some(name=>emptyClasses.includes(name)) &&
    (lessons.length || customClasses.length || emptyClasses.length || options.ends || staff.some(p=>p.guest)),
    'Check the V2 recovery lessons and class lists.');
  if (formLevels!==undefined) {
    const regular=plannerClassMap(lessons,emptyClasses);
    check(validFormLevels(formLevels,customClasses) && formLevels.every(f=>regular.has(legacyClassKey(f.name))),
      'Check the V2 form levels.');
  }
  const exact=name=>name.trim().toLowerCase();
  const mapping=checkedMapping(options,names.keys()), guests=compactGuests(file);
  const refs=names.map((name,i)=>{
    if (mapping.has(i)) return mapping.get(i);
    const matches=staff.filter(p=>exact(p.name)===exact(name));
    checkPlanningMatch(guests.has(i),matches,false);
    return matches.length===1 ? matches[0].id : undefined;
  });
  check(new Set(names.map(exact)).size===names.length,'V2 recovery needs unique teacher names.');
  const rows=lessons.map(row=>mapTeam(row,i=>{
    check(Number.isInteger(i) && refs[i],'No unique current match for a V2 teacher.');
    return refs[i];
  }));
  const represented=refs.filter(Boolean);
  check(new Set(represented).size===represented.length,'Choose one unique current teacher for each match.');
  validateRows(rows,staff,times.periods.length,times.periods);
  return {lessons:rows,customClasses,emptyClasses,...(formLevels ? {formLevels} : {}),...(represented.length<staff.length ? {represented} : {}),
    warnings:['V2 recovery only. Review class names and groups before saving. Older planners cannot read this file.']};
}

function restoreForms(plan,customClasses) {
  // Earlier V2 files had no authoritative form list. They used the same
  // label fallback as old online drafts. A real legacy class is explicit.
  if (plan.v2FormRows===undefined && (plan.baselineId==='v2:'+plan.date ||
      !plan.classes.some(c=>c.traditional!==undefined))) return;
  const recorded=new Map((plan.baseline.classes || []).map(c=>[c.id,c]));
  const forms=new Map();
  for (const c of plan.classes) {
    const original=recorded.get(c.id);
    if (original?.traditional!==undefined)
      check(original.traditional===c.traditional && original.name===c.name && original.level===c.level,
        'Check the original form class and level.');
    check(c.traditional===undefined || typeof c.traditional==='boolean','Check the traditional form flags.');
    if (!c.adhoc && c.traditional && c.level!=null) forms.set(c.id,{name:c.name,level:c.level});
  }
  const index=plan.v2FormRows===undefined ? [...forms.keys()] : plan.v2FormRows;
  check(Array.isArray(index) && index.length===forms.size && new Set(index).size===index.length &&
    index.every(id=>forms.has(id)),'Check the saved form class rows.');
  const levels=index.map(id=>forms.get(id));
  check(validFormLevels(levels,customClasses),'Check the form levels and custom classes.');
  return levels;
}

export function restorePlan(payload,options) {
  const {date,staff,separateCards=false}=options;
  if (payload?.format===compactFormat) return restoreCompact(payload,options);
  if (payload?.format==='gsis-stapler/2') return restoreOffline(payload,options);
  const wrapped=payload?.schema===2;
  const plan=wrapped ? payload.plan : payload;
  check(plan?.schema===1 && typeof plan.baselineId==='string' && plan.baselineId.trim() && Array.isArray(plan.tiles) && plan.tiles.length<=20000 &&
    Array.isArray(plan.teachers) && plan.teachers.length<=500 && Array.isArray(plan.classes) && plan.classes.length<=1000 &&
    Array.isArray(plan.mats) && Array.isArray(plan.baseline?.tiles),'Choose a native STAPLER plan or recovery JSON file.');
  check(date===plan.date && (!wrapped || !payload.date || payload.date===date),'This recovery belongs to another date.');
  const {periods:slots,endOfDayMinutes}=planTiming(options);
  check(plan.periods?.length && Array.isArray(plan.periods) && plan.periods.length<=slots.length &&
    plan.periods.every((p,i)=>p?.period===i && p.startMinutes===slots[i].startMinutes && p.endMinutes===slots[i].endMinutes),
    'The period times differ from Roster. Check period setup before importing.');
  check(JSON.stringify(plan.periods)===JSON.stringify(plan.baseline.periods) &&
    Number.isInteger(plan.endOfDayMinutes) && plan.endOfDayMinutes>450 && plan.endOfDayMinutes<=1440 &&
    plan.endOfDayMinutes===plan.baseline.endOfDayMinutes,'The baseline period settings changed.');
  unique(plan.tiles,'id'); unique(plan.teachers,'staffId'); unique(plan.classes,'id'); unique(plan.baseline.tiles,'id');
  const cards=new Set(plan.tiles.map(t=>t.id));
  check(plan.baseline.tiles.every(t=>cards.has(t.id)),'A baseline card is missing. Keep the original file.');
  const classes=new Map(plan.classes.map(c=>[c.id,label(c.name)]));
  check(validClasses([...classes.values()],1000) && plan.classes.every(c=>c.adhoc==null || typeof c.adhoc==='boolean'),
    'Check class names and custom flags. Use distinct names without commas or teaching groups. Check aliases such as 4A and P4A.');
  checkClassNames([...classes.values()]);
  const customClasses=plan.classes.filter(c=>c.adhoc).map(c=>c.name);
  check(validClasses(customClasses),'Use up to 500 custom classes.');
  const formLevels=restoreForms(plan,customClasses);
  const teachers=new Map(), used=new Set(), assigned=new Set(plan.tiles.flatMap(t=>[t.teacherId,t.v2CoverFor]));
  for (const mat of plan.mats) if (mat?.target==='teacher') assigned.add(mat.targetId);
  const v2Mats=plan.v2Mats===undefined ? [] : plan.v2Mats;
  check(Array.isArray(v2Mats) && v2Mats.length<=5000,'Check the V2 suspension markers.');
  for (const mat of v2Mats) if (mat?.target==='teacher') assigned.add(mat.teacherId);
  const mapping=checkedMapping(options,plan.teachers.map(t=>t.staffId));
  const reviewed=plan.teachers.slice().sort((a,b)=>Number(assigned.has(b.staffId))-Number(assigned.has(a.staffId)));
  let unmatched=0;
  for (const t of reviewed) {
    check(typeof t.timetableName==='string' && t.timetableName.trim() && typeof t.name==='string' && t.name.trim(),
      'Every teacher needs a timetable name.');
    const matches=staff.filter(p=>mapping.has(t.staffId) ? p.id===mapping.get(t.staffId) :
      key(p.name)===key(t.timetableName) || key(p.name)===key(t.name));
    checkPlanningMatch(t.adhoc,matches,mapping.has(t.staffId));
    if (mapping.size && matches.length===1) check(!used.has(matches[0].id),'Choose a unique current teacher for each match.');
    if (matches.length!==1 || used.has(matches[0].id)) {
      check(!assigned.has(t.staffId),'No unique current match for '+t.timetableName+'. Check the plan staff first.');
      unmatched++;
      continue;
    }
    teachers.set(t.staffId,matches[0].id);
    used.add(matches[0].id);
  }
  const warnings=[],rows=[];
  const extras=new Set();
  const {tiles,relief,absent,parked}=nativeRelief(plan,teachers);
  const recess=[];
  if (tiles.some(t=>t.kind==='recess')) {
    const defaults=plan.recessDefaults ?? [];
    check(Array.isArray(defaults) && defaults.length<=6 &&
      defaults.every(d=>Number.isInteger(d?.level) && d.level>=1 && d.level<=6 &&
        Number.isInteger(d.startMinutes) && Number.isInteger(d.endMinutes) && d.startMinutes<d.endMinutes) &&
      new Set(defaults.map(d=>d.level)).size===defaults.length &&
      JSON.stringify(defaults)===JSON.stringify(plan.baseline.recessDefaults ?? []),'Check the baseline recess defaults.');
  }
  let groups=0, multiple=0;
  for (const t of tiles) {
    check(['pit','grid'].includes(t.location) && (t.location==='pit' ? t.period===null :
      Number.isInteger(t.period) && !!plan.periods[t.period]),'Check the native card period and location.');
    check(Array.isArray(t.classIds) && new Set(t.classIds).size===t.classIds.length && t.classIds.every(id=>classes.has(id)),'Unknown class on a native card.');
    if (t.v2CoverFor!==undefined)
      check(plan.baselineId==='v2:'+date && /^v2:\d+$/.test(t.id) && t.kind==='lesson' &&
        !t.importedRelief && !t.offlineSource && !t.baselineId && t.source?.teacherId===t.teacherId &&
        teachers.has(t.v2CoverFor) && t.teacherId!==t.v2CoverFor,'Check the V2 cover link and original teacher.');
    if (t.v2CoverRef!==undefined) check(t.v2CoverFor && t.v2CoverRef &&
      Array.isArray(plan.v2Groups) && !separateCards,
      'Recover linked cover with the original V2 lesson index. Separate cards would lose the original period.');
    if (t.kind==='recess') {
      recess.push(restoreRecess(t,plan,classes,recess.length));
      continue;
    }
    check(t.kind==='lesson' && teachers.has(t.teacherId) && t.source && typeof t.group==='string','Invalid teacher or lesson card.');
    for (const field of Object.keys(t))
      if (!['id','kind','location','teacherId','classIds','period','subject','venue','group','source','baselineId','offlineSource','importedRelief','v2CoverFor','v2CoverRef'].includes(field))
        extras.add(field);
    check(!t.group || (t.group===t.group.trim() && !t.group.includes(' · ')),
      'A native teaching group needs an unambiguous class mapping. Review the original plan.');
    if (t.group) groups++;
    if (t.classIds.length>1) multiple++;
    const card='card '+(rows.length+recess.length+1)+' ';
    label(t.group,lessonTextLimit,card+'group');
    const classesText=label(t.classIds.map(id=>classes.get(id)).join(', '),classListLimit,card+'class list');
    const pit=t.location==='pit';
    const period=pit ? t.source.period : t.period;
    check(period===null || (Number.isInteger(period) && !!plan.periods[period]),'Invalid original period.');
    rows.push({card:t.id,teacher:teachers.get(t.teacherId),period,pit,subject:label(t.subject,lessonTextLimit,card+'subject'),
      ...(t.group && !t.classIds.length ? {groupOnly:true} : {}),
      coverFor:parked.get(t)?.teacher ?? teachers.get(t.v2CoverFor),ref:t.v2CoverRef,
      parkedOriginal:parked.get(t)?.original,
      venue:label(t.venue,lessonTextLimit,card+'venue'),className:[classesText,t.group].filter(Boolean).join(' · ')});
  }
  if (extras.size) warnings.push('Additional card fields will not transfer: '+[...extras].slice(0,8).join(', ')+'.');
  if (recess.length) warnings.push('Class recess cards restored: '+recess.length+'. Check times and defaults.');
  if (parked.size) warnings.push('Removed cover remains in Card Pit. The original lesson stays on the timetable.');
  if (absent.size) warnings.push('Absence records and reasons stay in the source file. Review the original lessons.');

  if (groups) warnings.push('Teaching group labels retained in Class / TG: '+groups+'.');
  if (multiple) warnings.push(multiple+' shared cards will appear in every linked class.');
  if (unmatched) warnings.push(unmatched+' unmatched teachers without cards will not be added.');
  if (plan.warnings?.length) warnings.push('Review the warnings in the source file before continuing.');
  if (plan.endOfDayMinutes!==endOfDayMinutes || plan.periods.length!==slots.length)
    warnings.push('V2 keeps the Roster day length and all configured periods.');
  if (plan.v2Groups===undefined) warnings.push('Each teacher card becomes a separate lesson. Review any shared classes before saving.');
  let lessons;
  if (plan.v2Groups!==undefined && !separateCards) {
    try { lessons=grouped(plan.v2Groups,rows); }
    catch (error) {
      if (error.message.includes('native cards changed')) error.code='CHANGED_CARDS';
      throw error;
    }
  }
  if (separateCards) warnings.push('Separate cards selected. Review every team and suspended lesson. Unplaced cards remain in the Pit.');
  const ids=new Map(rows.map((r,i)=>[r.card,'native_'+i]));
  lessons ??= rows.map((r,i)=>({
    id:'native_'+i,subject:r.subject,venue:r.venue,className:r.className,teachers:[r.teacher],
    ...(r.groupOnly ? {groupOnly:true} : {}),
    ...(r.coverFor ? {coverFor:[r.coverFor]} : {}),
    ...(r.parkedOriginal ? {coverRefs:[{period:r.period,original:ids.get(r.parkedOriginal)}]} : {}),
    periods:r.period===null ? '' : String(r.period),suspended:false,...(r.pit ? {pit:true} : {}),
  }));
  for (const mat of plan.mats) {
    const {target,targetId,fromPeriod,toPeriod,reason}=mat;
    const teacher=target==='teacher';
    check((teacher ? teachers : classes).has(targetId) && (teacher || target==='class') &&
      Number.isInteger(fromPeriod) && Number.isInteger(toPeriod) && fromPeriod>=0 && fromPeriod<=toPeriod &&
      toPeriod<plan.periods.length && label(reason,240).trim(),'Check the suspension marker, target and reason.');
    const className=teacher ? '' : classes.get(targetId);
    if (mat.v2ClassName!==undefined)
      check(!teacher && validMembership({className:mat.v2ClassName,mat:'class'}) &&
        legacyClassKey(mat.v2ClassName)===legacyClassKey(className),'Check the suspension marker name.');
    const span=fromPeriod===toPeriod ? String(fromPeriod) : fromPeriod+'-'+toPeriod;
    const same=typeof mat.v2Periods==='string' && mat.v2Periods.length<=240 && periods(mat.v2Periods).join()===periods(span).join();
    lessons.push({id:code(mat.id) ? mat.id : 'marker_'+lessons.length,mat:target,subject:reason,
      periods:same ? mat.v2Periods : span,
      teachers:teacher?[teachers.get(targetId)]:[],className:mat.v2ClassName ?? className,
      venue:label(mat.v2Venue ?? '',lessonTextLimit),suspended:true});
  }
  for (const marker of v2Mats) {
    const teacher=marker?.target==='teacher';
    check(marker && validMembership(marker) && Array.isArray(marker.classIds) && marker.classIds.length<=1000 &&
      new Set(marker.classIds).size===marker.classIds.length && marker.classIds.every(id=>classes.has(id)) && typeof marker.group==='string' &&
      (teacher ? teachers.has(marker.teacherId) && !marker.className :
        marker.target==='class' && marker.teacherId===null && marker.classIds.length) &&
      plannerScope({className:marker.className})===plannerScope({className:[marker.classIds.map(id=>classes.get(id)).join(', '),marker.group].filter(Boolean).join(' · ')}) &&
      label(marker.reason,240).trim(),'Check the V2 suspension marker, target and reason.');
    lessons.push({id:marker.id,mat:marker.target,subject:marker.reason,periods:marker.periods,
      teachers:teacher?[teachers.get(marker.teacherId)]:[],className:marker.className,
      venue:label(marker.venue ?? '',lessonTextLimit),suspended:true});
  }
  if (v2Mats.length) warnings.push('Suspension markers restored in V2 only: '+v2Mats.length+'.');
  if (plan.v2Recesses!==undefined) {
    check(Array.isArray(plan.v2Recesses) && plan.v2Recesses.length<=1000,'Check the V2 recess list.');
    for (const r of plan.v2Recesses) {
      check(classes.has(r?.classId) && (r.pit===undefined || typeof r.pit==='boolean'),'Check the V2 recess class and placement.');
      recess.push({id:r.id,recess:true,periods:r.periods,defaultPeriods:r.defaultPeriods,...(r.pit ? {pit:true} : {}),
        className:recessClass(r,classes,r.classId),subject:'Recess',venue:label(r.venue,lessonTextLimit),teachers:[],suspended:false});
    }
    warnings.push('Individual recess settings restored in V2 only: '+plan.v2Recesses.length+'.');
  }
  lessons.push(...recess);
  validateRows(lessons,staff,plan.periods.length,plan.periods);
  if (plan.v2Order!==undefined && plan.v2Groups!==undefined && !separateCards) {
    const index=new Map(lessons.map(row=>[row.id,row]));
    const order=plan.v2Order;
    check(Array.isArray(order) && order.length<=5000 && order.every(code) && new Set(order).size===order.length,
      'Check the saved card order.');
    if (order.length!==lessons.length || !order.every(id=>index.has(id)))
      throw Object.assign(Error('The saved card order does not match the latest cards or markers.'),{code:'CHANGED_CARDS'});
    lessons=order.map(id=>index.get(id));
  }
  check(lessons.length || (!plan.tiles.length && (classes.size || options.ends || staff.some(p=>p.guest))),
    'There are no teacher lessons to restore. The current draft is unchanged.');
  const usedClasses=new Set(lessons.flatMap(classNames).map(legacyClassKey));
  // A formerly empty row must stay in the catalogue after its last lesson is removed.
  const kept=plan.v2ClassRows ?? [];
  const regular=new Set(plan.classes.filter(c=>!c.adhoc).map(c=>c.id));
  check(Array.isArray(kept) && kept.length<=regular.size && new Set(kept).size===kept.length &&
    kept.every(id=>regular.has(id)),'Check the saved class rows.');
  const saved=new Set(kept);
  const emptyClasses=plan.classes.filter(c=>!c.adhoc && (saved.has(c.id) || !usedClasses.has(legacyClassKey(c.name)))).map(c=>c.name);
  return {lessons,warnings,...(formLevels ? {formLevels} : {}),...(used.size<staff.length ? {represented:[...used]} : {}),...(relief.length ? {relief,absent} : {}),
    ...(customClasses.length ? {customClasses} : {}),...(emptyClasses.length ? {emptyClasses} : {})};
}

export {key as nativeName,timing as nativePeriods,compactFormat};
