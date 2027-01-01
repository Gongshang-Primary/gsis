// v0.9.9y shared/roster-stapler.js uses schema 1. Its recovery file wraps
// the current plan in schema 2 alongside private data and pending actions.
// Never copy that envelope, staff credentials or confirmation into a draft.
import { periods } from './suite-roster-policy.js';
import { periodEnd } from './absence-periods.js';

const check=(ok,error)=>{if (!ok) throw Error(error);};
const key=name=>name.trim().normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
const code=value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,54}$/.test(value);
function label(value) {
  check(typeof value==='string' && value.length<=120 && (value==='' || value.trim()) &&
    !/[\x00-\x1f]/.test(value),'Check the subject, class and venue. V2 accepts up to 120 characters per field.');
  return value;
}
function minute(time) {
  check(typeof time==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time),'Check the Roster period start times.');
  return Number(time.slice(0,2))*60+Number(time.slice(3));
}
function timing(starts) {
  check(starts?.[0] && starts?.[16],'Load the Roster period times before using JSON.');
  return Array.from({length:17},(_,period)=>{
    const startMinutes=minute(starts[period]), endMinutes=minute(periodEnd(period,starts));
    check(endMinutes>startMinutes,'Check the order of Roster periods.');
    return {period,startMinutes,endMinutes};
  });
}
function unique(rows,field) {
  const ids=new Set();
  for (const row of rows) {
    const id=row?.[field];
    check(typeof id==='string' && id.trim() && !ids.has(id),'Missing or duplicate '+field+' in the timetable.');
    ids.add(id);
  }
}
function validateRows(rows,staff) {
  check(rows.length<=5000,'V2 supports up to 5000 lessons.');
  unique(rows,'id');
  const assigned=new Set(), members=new Set(staff.map(p=>p.id));
  for (const row of rows) {
    check(code(row.id) && typeof row.periods==='string' && row.periods.length<=240 &&
      Array.isArray(row.teachers) && (row.teachers.length || row.mat==='class') && row.teachers.every(id=>members.has(id)) &&
      new Set(row.teachers).size===row.teachers.length,'Check lesson identities, periods and teachers.');
    label(row.className); label(row.subject); label(row.venue ?? '');
    const slots=periods(row.periods,!!row.pit);
    check(slots.every(p=>p<=16),'Only P0 to P16 have configured Roster timings.');
    if (row.pit || row.suspended) continue;
    for (const p of slots) for (const id of row.teachers) {
      const slot=p+':'+id;
      check(!assigned.has(slot),'A teacher has more than one active lesson at P'+p+'.');
      assigned.add(slot);
    }
  }
}

// Native cards have one teacher and one period. Keep V2 row boundaries in
// an optional index. Never use it as a second source of lesson content.
export function nativePlan({date,staff,lessons,starts}) {
  check(lessons.length,'Add a lesson before downloading recovery JSON.');
  validateRows(lessons,staff);
  const slots=timing(starts),endOfDayMinutes=slots.at(-1).endMinutes;
  const teachers=staff.map(({name},i)=>({staffId:'v2:'+i,name,timetableName:name}));
  check(endOfDayMinutes>450,'The native school day must end after 07:30.');
  check(teachers.length<=500 && teachers.every(p=>p.name?.trim()) &&
    new Set(teachers.map(t=>key(t.name))).size===teachers.length,'Native recovery needs up to 500 unique timetable names.');
  const ids=new Map(staff.map((p,i)=>[p.id,teachers[i].staffId]));
  const classes=[], classIds=new Map(), tiles=[], groups=[], mats=[];
  for (const row of lessons) {
    check(Object.keys(row).every(k=>['id','teachers','periods','subject','venue','className','pit','suspended','mat'].includes(k)),
      'This lesson contains additional fields. Keep the original plan.');
    const {id,subject,className,venue=''}=row;
    if (className && !classIds.has(className)) {
      const ref='class:'+classes.length;
      classes.push({id:ref,name:className,traditional:false,level:null,venue:''});
      classIds.set(className,ref);
    }
    if (row.mat) {
      const range=periods(row.periods,false);
      mats.push({id,target:row.mat,targetId:row.mat==='teacher' ? ids.get(row.teachers[0]) : classIds.get(className),
        fromPeriod:range[0],toPeriod:range.at(-1),reason:subject});
      continue;
    }
    const group={id,periods:row.periods,pit:!!row.pit,suspended:!!row.suspended,cards:[]};
    const unplaced=group.pit || group.suspended;
    const slots=periods(row.periods);
    for (const t of row.teachers) for (const period of slots.length ? slots : [null]) {
      const fields={teacherId:ids.get(t),classIds:className ? [classIds.get(className)] : [],period,subject,venue,group:''};
      const card='v2:'+tiles.length;
      group.cards.push(card);
      tiles.push({...fields,id:card,kind:'lesson',period:unplaced ? null : period,
        location:unplaced ? 'pit' : 'grid',baselineId:null,source:fields});
      check(tiles.length<=20000,'Too many cards for native recovery.');
    }
    groups.push(group);
  }
  const names=classes.map(c=>key(c.name).replace(/^(?:primary|pri|p)\s*(?=[1-6])/,'').replace(/\s+/g,''));
  check(classes.length<=1000 && new Set(names).size===names.length,'Native recovery requires distinct class names.');
  const baseline={tiles:[],teachers,classes,periods:slots,venues:[...new Set(lessons.map(l=>l.venue).filter(Boolean))],
    endOfDayMinutes,parity:null,recessDefaults:[],subjectCategories:{}};
  return {...baseline,schema:1,date,baselineId:'v2:'+date,id:'stapler:'+date,revision:0,nextId:1,
    status:'draft',baseline,tiles,mats,warnings:[],v2Groups:groups};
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
    const people=[];
    let first;
    for (let i=0;i<group.cards.length;i++) {
      const id=group.cards[i], row=remaining.get(id);
      check(row,message);
      remaining.delete(id);
      first ??= row;
      if (i%slots.length===0) people.push(row.teacher);
      check(row.teacher===people.at(-1) && row.subject===first.subject && row.className===first.className &&
        row.venue===first.venue && row.pit===(group.pit || group.suspended) && row.period===slots[i%slots.length],message);
    }
    check(group.cards.length===people.length*slots.length,message);
    result.push({id:group.id,subject:first.subject,className:first.className,venue:first.venue,
      teachers:people,periods:group.periods,suspended:group.suspended,...(group.pit ? {pit:true} : {})});
  }
  check(!remaining.size,message);
  return result;
}

export function restorePlan(payload,{date,staff,starts}) {
  const wrapped=payload?.schema===2;
  const plan=wrapped ? payload.plan : payload;
  check(plan?.schema===1 && typeof plan.baselineId==='string' && plan.baselineId.trim() && Array.isArray(plan.tiles) && plan.tiles.length<=20000 &&
    Array.isArray(plan.teachers) && plan.teachers.length<=500 && Array.isArray(plan.classes) && plan.classes.length<=1000 &&
    Array.isArray(plan.mats) && Array.isArray(plan.baseline?.tiles),'Choose a native STAPLER plan or recovery JSON file.');
  check(date===plan.date && (!wrapped || !payload.date || payload.date===date),'This recovery belongs to another date.');
  const slots=timing(starts);
  check(plan.periods?.length && Array.isArray(plan.periods) && plan.periods.length<=slots.length &&
    plan.periods.every((p,i)=>p?.period===i && p.startMinutes===slots[i].startMinutes && p.endMinutes===slots[i].endMinutes),
    'The period times differ from Roster. Check period setup before importing.');
  check(JSON.stringify(plan.periods)===JSON.stringify(plan.baseline.periods) &&
    plan.endOfDayMinutes===plan.baseline.endOfDayMinutes,'The baseline period settings changed.');
  unique(plan.tiles,'id'); unique(plan.teachers,'staffId'); unique(plan.classes,'id'); unique(plan.baseline.tiles,'id');
  const cards=new Set(plan.tiles.map(t=>t.id));
  check(plan.baseline.tiles.every(t=>cards.has(t.id)),'A baseline card is missing. Keep the original file.');
  const classes=new Map(plan.classes.map(c=>[c.id,label(c.name)]));
  const teachers=new Map(), used=new Set(), assigned=new Set(plan.tiles.map(t=>t.teacherId));
  const reviewed=plan.teachers.slice().sort((a,b)=>Number(assigned.has(b.staffId))-Number(assigned.has(a.staffId)));
  let unmatched=0;
  for (const t of reviewed) {
    check(typeof t.timetableName==='string' && t.timetableName.trim() && typeof t.name==='string' && t.name.trim(),
      'Every teacher needs a timetable name.');
    const matches=staff.filter(p=>key(p.name)===key(t.timetableName) || key(p.name)===key(t.name));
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
  let recess=0, groups=0, relief=0, multiple=0;
  for (const t of plan.tiles) {
    check(['pit','grid'].includes(t.location) && (t.location==='pit' ? t.period===null :
      Number.isInteger(t.period) && !!plan.periods[t.period]),'Check the native card period and location.');
    check(Array.isArray(t.classIds) && t.classIds.every(id=>classes.has(id)),'Unknown class on a native card.');
    if (t.kind==='recess') { recess++; continue; }
    check(t.kind==='lesson' && teachers.has(t.teacherId) && t.source && typeof t.group==='string','Invalid teacher or lesson card.');
    for (const field of Object.keys(t))
      if (!['id','kind','location','teacherId','classIds','period','subject','venue','group','source','baselineId','offlineSource','importedRelief'].includes(field))
        extras.add(field);
    if (t.group) groups++;
    if (t.importedRelief) relief++;
    if (t.classIds.length>1) multiple++;
    const pit=t.location==='pit';
    const period=pit ? t.source.period : t.period;
    check(period===null || (Number.isInteger(period) && !!plan.periods[period]),'Invalid original period.');
    rows.push({card:t.id,teacher:teachers.get(t.teacherId),period,pit,subject:label(t.subject),
      venue:label(t.venue),className:label([...new Set([t.classIds.map(id=>classes.get(id)).join(', '),t.group].filter(Boolean))].join(' · '))});
  }
  if (extras.size) warnings.push('Additional card fields will not transfer: '+[...extras].slice(0,8).join(', ')+'.');
  if (recess) warnings.push('Class recess cards kept in the source file only: '+recess+'.');

  if (groups) warnings.push('Teaching group labels joined to Class / TG: '+groups+'.');
  if (relief) warnings.push(relief+' relief records will import as lessons without their original relief links.');
  if (multiple) warnings.push(multiple+' cards will combine class names into a single V2 label.');
  if (unmatched) warnings.push(unmatched+' unmatched teachers without cards will not be added.');
  if (plan.warnings?.length) warnings.push('Review the warnings in the source file before continuing.');
  if (plan.endOfDayMinutes!==slots.at(-1).endMinutes || plan.periods.length!==slots.length)
    warnings.push('V2 keeps the Roster day length and all configured periods.');
  if (plan.v2Groups===undefined) warnings.push('Each teacher card becomes a separate lesson. Review any shared classes before saving.');
  const lessons=plan.v2Groups!==undefined ? grouped(plan.v2Groups,rows) : rows.map((r,i)=>({
    id:'native_'+i,subject:r.subject,venue:r.venue,className:r.className,teachers:[r.teacher],
    periods:r.period===null ? '' : String(r.period),suspended:false,...(r.pit ? {pit:true} : {}),
  }));
  for (const mat of plan.mats) {
    const {target,targetId,fromPeriod,toPeriod,reason}=mat;
    const teacher=target==='teacher';
    check((teacher ? teachers : classes).has(targetId) && (teacher || target==='class') &&
      Number.isInteger(fromPeriod) && Number.isInteger(toPeriod) && fromPeriod>=0 && fromPeriod<=toPeriod &&
      toPeriod<slots.length && label(reason).trim(),'Check the suspension marker, target and reason.');
    lessons.push({id:code(mat.id) ? mat.id : 'marker_'+lessons.length,mat:target,subject:reason,
      periods:fromPeriod===toPeriod ? String(fromPeriod) : fromPeriod+'-'+toPeriod,
      teachers:teacher?[teachers.get(targetId)]:[],className:teacher?'':classes.get(targetId),venue:'',suspended:true});
  }
  validateRows(lessons,staff);
  check(lessons.length,'There are no teacher lessons to restore. The current draft is unchanged.');
  return {lessons,warnings};
}
