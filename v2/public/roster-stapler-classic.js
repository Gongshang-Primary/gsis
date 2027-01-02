// STAPLER 4.3 has two file layouts. Legacy files hold workbook cards for
// several days. The V2 Classic build saves just the selected weekday.
// Embedded files must pass the local workbook reader before this conversion.
import { legacyClassKey, plannerScope, validMembership } from './roster-membership.js';
import { validClasses } from './stapler-classes.js';
import { planCount } from './stapler-times.js';
import { workbookReview } from './stapler-workbook.js';
import { periods as parsePeriods } from './suite-roster-policy.js';
import { classicRelief } from './roster-stapler-relief.js';
import { nativePlan, restorePlan } from './roster-stapler-native.js';

const days=['Monday','Tuesday','Wednesday','Thursday','Friday'];
const check=(condition,message)=>{ if (!condition) throw Error(message); };
const dayOf=date=>{
  const value=new Date(date);
  check(typeof date==='string' && /^20\d\d-\d\d-\d\d$/.test(date) && Number.isFinite(value.getTime()) &&
    value.toISOString().slice(0,10)===date && days[value.getUTCDay()-1],'Classic 4.3 needs a valid Monday to Friday date.');
  return days[value.getUTCDay()-1];
};
const fields=['suspensions','teacherSuspensions','customClasses','selectedSuspClasses',
  'selectedSuspTeachers','reliefAbsences','addedTeachers','adHocTeachers'];
const text=value=>typeof value==='string' && value.trim().length>0;
const allowedCard=new Set(['id','teacher','sheet','day','location','assignedPeriod','sourcePeriod','sourceTeacher',
  'subject','venue','className','group','sourceSubject','sourceVenue','sourceClassName','sourceGroup',
  'sourceRow','sourceCol','isNew']);
const supported=new Set(['app','version','stateType','savedAt','eventName','selectedSheet','selectedDay','selectedDate',
  'startTime','periodMinutes','tiles','dayFormat','teachers','periodsPerDay','fileName','workbookBase64','planMode',
  'selectedAbsenceId','selectedReliefPeriod','reliefNeededSelection','reliefSettings','v2Groups',...fields]);

export function restoreClassic(file,options) {
  check(['Staple','Stapler'].includes(file?.app) && file.version==='4.3' && ['plan','relief'].includes(file.stateType),
    'Choose a Classic STAPLER 4.3 plan or relief file.');
  const {selectedDate:date,selectedSheet:sheet,selectedDay:day}=file;
  check(date===options.date,'This Classic plan belongs to another date.');
  check(day===dayOf(date) && text(sheet),'Check the selected sheet and weekday.');
  const single=file.dayFormat===1;
  check(single ? !file.workbookBase64 : (file.dayFormat==null && text(file.workbookBase64)),'Unsupported Classic layout. Save the day in Classic 4.3 first.');
  check(Array.isArray(file.tiles) && file.tiles.length<=30000 && fields.every(k=>file[k]==null || Array.isArray(file[k])),
    'Check the Classic cards and saved plan lists.');
  check((file.suspensions?.length || 0)+(file.teacherSuspensions?.length || 0)<=5000,
    'V2 supports up to 5000 lesson cards and suspension markers.');
  const workbook=single ? null : options.workbook;
  if (!single) {
    check(workbook?.sheet===sheet && workbook.day===day && ['single','odd','even'].includes(workbook.week) &&
      workbook.names?.length,'Read the embedded workbook before importing this Classic plan.');
    const expected=options.parity || options.week;
    check(!['odd','even'].includes(expected) || workbook.week==='single' || expected===workbook.week,
      'The workbook week does not match the Roster week for this date. Check the selected sheet in Classic.');
  }
  const count=single ? file.periodsPerDay : workbook.perDay;
  check(Number.isInteger(count) && count>=1 && count<=Math.min(40,planCount(options.starts)) && Number.isInteger(file.periodMinutes) &&
    file.periodMinutes>0 && typeof file.startTime==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(file.startTime),
    'Check Classic period settings. The file must fit the current plan, up to 40 periods.');
  const start=Number(file.startTime.slice(0,2))*60+Number(file.startTime.slice(3));
  const periods=Array.from({length:count},(_,period)=>({period,
    startMinutes:start+period*file.periodMinutes,endMinutes:start+(period+1)*file.periodMinutes}));
  const warnings=[];
  const extra=Object.keys(file).filter(k=>!supported.has(k));
  const ids=new Set(), selected=[];
  for (const tile of file.tiles) {
    check(tile && text(tile.id) && /^[\w.-]+$/.test(tile.id) && !ids.has(tile.id),'Missing or duplicate Classic card ID.');
    ids.add(tile.id);
    check(text(tile.sheet) && days.includes(tile.day),'Check the weekday and sheet on every Classic card.');
    if (tile.sheet!==sheet || tile.day!==day) {
      check(!single,'A single day file has cards from another day or week.');
      continue;
    }
    selected.push(tile);
  }
  if (!selected.length) {
    check(file.suspensions?.length || file.teacherSuspensions?.length,'No lesson cards match the selected sheet and day.');
    warnings.push('This date has suspension markers only. '+(single ?
      'Replacing the draft removes all current lessons.' : 'Check which teachers to retain before replacing the draft.'));
  }
  if (!single) warnings.push('Only '+sheet+' · '+day+' transfers. The workbook was checked on this device. Cards from other days or weeks: '+(file.tiles.length-selected.length)+'.');
  const roster=single ? file.teachers : workbook.names;
  check(Array.isArray(roster) && roster.length<=500 && roster.every(text) && new Set(roster).size===roster.length,
    'Check the Classic teacher list. Use up to 500 distinct teacher names.');
  const names=new Set(roster);
  check((file.addedTeachers?.length || 0)<=500,'Use up to 500 added teachers.');
  for (const name of file.addedTeachers || []) {
    check(text(name) && name.length<=160,'Check the added teacher names.');
    names.add(name);
  }
  check(names.size<=500,'Use up to 500 distinct teacher names.');
  const added=new Set([...(file.addedTeachers || []),...(file.adHocTeachers || [])]);
  const reliefNames=file.adHocTeachers ?? [];
  check(reliefNames.length<=500 && reliefNames.every(n=>text(n) && n.length<=160),'Check the ad hoc relief teacher names.');
  const extraRelief=new Set(reliefNames.filter(n=>!names.has(n)));
  check(names.size+extraRelief.size<=500,'Use up to 500 distinct teacher names.');
  const teachers=[...names].map((name,i)=>({staffId:'classic:'+i,name,timetableName:name,...(added.has(name)?{adhoc:true}:{})}));
  const teacherIds=new Map(teachers.map(t=>[t.name,t.staffId]));
  // Relief-only names can be matched for review but they never become
  // timetable rows or cause the workbook to park a current lesson.
  for (const name of extraRelief)
    teachers.push({staffId:'classic:'+teachers.length,name,timetableName:name,adhoc:true});
  const reviewed=new Map();
  if (options.teacherMapping?.size) {
    check(options.canMapTeachers===true && options.canConfigure===true,'Only a Roster administrator managing this date can match teachers.');
    for (const t of teachers) if (options.teacherMapping.has(t.staffId))
      reviewed.set(t.name,options.teacherMapping.get(t.staffId));
    check(reviewed.size===options.teacherMapping.size,'Check the teacher rows in this Classic file.');
  }
  const rosterReview=single ? null : workbookReview(names,selected,options.staff,reviewed);
  const classes=[], classIds=new Map(), unknown=new Set();
  check(validClasses(file.customClasses || []),'Check the Classic custom class names. Use distinct names without commas or teaching groups.');
  function classId(name) {
    const key=legacyClassKey(name);
    if (!classIds.has(key)) {
      const id='c'+classes.length;
      classes.push({id,name,adhoc:!!file.customClasses?.includes(name)});
      classIds.set(key,id);
    }
    return classIds.get(key);
  }
  for (const name of file.customClasses || []) classId(name);
  let groups=0, groupOnly=0;
  const valid=p=>Number.isInteger(p) && p>=0 && p<count;
  const tiles=selected.map(t=>{
    check(teacherIds.has(t.teacher),'A Classic card refers to a missing teacher. Check the source roster and added teachers.');
    check(['teacher','class','pit'].includes(t.location) &&
      (t.location==='pit' ? t.assignedPeriod===null : valid(t.assignedPeriod)) &&
      (t.sourcePeriod===null || valid(t.sourcePeriod)), 'Check assigned and original Classic periods.');
    check(['subject','className','venue','group'].every(k=>typeof t[k]==='string'),'Check the Classic subject, class, venue and group.');
    for (const k of Object.keys(t)) if (!allowedCard.has(k)) unknown.add(k);
    // The 4.3 class grid reads this field with splitCsv. Each custom class is a single name.
    const members=t.className ? t.className.split(',').map(name=>name.trim()) : [];
    if (t.group && members.length) groups++;
    else if (t.group) groupOnly++;
    return {id:t.id,kind:'lesson',teacherId:teacherIds.get(t.teacher),location:t.location==='pit'?'pit':'grid',
      period:t.assignedPeriod,source:{period:t.sourcePeriod},classIds:members.map(classId),
      subject:t.subject,venue:t.venue,group:t.group};
  });
  const endOfDayMinutes=periods.at(-1).endMinutes;
  // Classic stores ranges without IDs or reasons. Keep its actual card
  // placements, including lessons placed back onto a suspension marker.
  const mats=[];
  const taken=new Set(Array.isArray(file.v2Groups) ? file.v2Groups.map(g=>g?.id) : []);
  let sequence=0;
  for (const target of ['class','teacher']) {
    const isClass=target==='class';
    for (const marker of (isClass ? file.suspensions : file.teacherSuspensions) || []) {
      check(valid(marker?.from) && valid(marker?.to) && marker.from<=marker.to &&
        !marker.group && !marker.groupOnly && !marker.classIds && marker.periods==null,
        'Check the Classic suspension range and group. Use one whole class or teacher per range.');
      const name=isClass ? marker.className : marker.teacher;
      check(isClass ? text(name) && !name.includes(',') && !name.includes(' · ') && !marker.teacher :
        teacherIds.has(name) && !marker.className,'Check the suspended '+target+' name.');
      let id;
      do { id='classic_mat_'+sequence++; } while (taken.has(id));
      mats.push({id,target,targetId:isClass ? classId(name) : teacherIds.get(name),
        ...(isClass ? {v2ClassName:marker.v2ClassName ?? name} : {}),
        fromPeriod:marker.from,toPeriod:marker.to,reason:'Classic suspension'});
    }
  }
  if (mats.length) warnings.push('Classic suspension markers use the label “Classic suspension”. Review the parked lessons and times before saving.');
  const result=restorePlan({schema:1,baselineId:'classic:'+date,date,periods,endOfDayMinutes,
    baseline:{periods,endOfDayMinutes,tiles:[]},teachers,classes,tiles,
    mats,v2Groups:file.v2Groups},options);
  // Without the V2 group index the native reader returns one lesson per
  // selected tile, in order. Restore the source spelling only after checking
  // that the tile resolves to the very same classes and group.
  if (file.v2Groups===undefined || options.separateCards) {
    for (const [index,tile] of selected.entries()) {
      const row=result.lessons[index];
      const className=[tile.className,tile.group].filter(Boolean).join(' · ');
      if (row.className===className) continue;
      const original={className,groupOnly:row.groupOnly};
      check(validMembership(original) && plannerScope(original)===plannerScope(row),'Check the Classic class name and group.');
      row.className=className;
    }
  }
  check(!classicMarkerIssue(result.lessons,count),'Check duplicate or overlapping suspension markers in Classic before importing.');
  warnings.push('Classic 4.3 · '+sheet+' · '+day+'. Roster retains its own plan name. Only current card values and the original period of unplaced cards transfer. Filters and relief settings remain in the file.');
  if (groups) warnings.push('Teaching groups appear as Class · Group in V2. Check '+groups+' cards.');
  if (groupOnly) warnings.push('Teaching group cards without a linked class: '+groupOnly+'. Review the group names before saving.');
  const {relief,absent}=classicRelief(file,selected,options.staff,count,reviewed);
  if (file.stateType==='relief' || file.reliefAbsences?.length || file.adHocTeachers?.length)
    warnings.push('Absences, relief assignments, swaps, settings and ad hoc staff stay in the file. You may convert reviewed cover to timetable lessons.');
  if (file.addedTeachers?.length || file.customClasses?.length)
    warnings.push('Teachers on cards must already match this plan. Review custom classes before saving.');
  if (extra.length || unknown.size)
    warnings.push('Additional Classic fields will not transfer: '+[...extra,...unknown].slice(0,8).join(', ')+'.');
  return {...result,warnings:[...warnings,...result.warnings],...(rosterReview ? {rosterReview,represented:rosterReview.represented} : {}),...(relief.length ? {relief,absent} : {})};
}

// Match the two Classic range editors. Teacher ranges may not overlap.
// The class editor allows overlapping ranges but never repeats an exact one.
export function classicMarkerIssue(lessons,count=17) {
  const problem=detail=>'Classic cannot retain suspension markers '+detail+'. Download recovery JSON instead.';
  const seen=new Set();
  for (const row of lessons) {
    if (row.recess) return 'Classic cannot retain class recess. Download recovery JSON instead.';
    if (!row.mat) continue;
    if (row.venue) return problem('with a venue');
    const teacher=row.mat==='teacher';
    if (row.groupOnly || (teacher ? row.teachers?.length!==1 || row.className :
        row.mat!=='class' || !text(row.className) || row.className!==row.className.trim() ||
        /[,;/]/.test(row.className) || row.className.includes(' · ')))
      return problem('for groups or multiple classes. Use one whole class or teacher per marker');
    let span;
    try { span=parsePeriods(row.periods,false); }
    catch { return problem('outside the current period range'); }
    if (!span.length || span.at(-1)>=count || span.at(-1)-span[0]+1!==span.length)
      return problem('with gaps or periods outside the current plan');
    for (const part of teacher ? span : [span.join(',')]) {
      const key=JSON.stringify([row.mat,teacher ? row.teachers[0] : legacyClassKey(row.className),part]);
      if (seen.has(key)) return problem(teacher ? 'with overlapping teacher ranges' : 'with duplicate class ranges');
      seen.add(key);
    }
  }
  return '';
}

// Use the workbook-free dayFormat consumed by offline/classic-day.js.
// An opaque card index allows an unchanged file to retain V2 lesson groups.
// Classic itself writes one card per teacher and period on its next save.
export function classicPlan(options) {
  check(options.lessons.length,'Classic needs at least one lesson. Download recovery JSON instead.');
  const issue=classicMarkerIssue(options.lessons,planCount(options.starts));
  check(!issue,issue);
  const day=dayOf(options.date), plan=nativePlan(options);
  check(!plan.v2Mats?.length,'Classic cannot retain suspension markers for these targets. Download recovery JSON instead.');
  const {periods,teachers,classes}=plan;
  const duration=periods[0].endMinutes-periods[0].startMinutes;
  check(periods.every(p=>p.endMinutes-p.startMinutes===duration),
    'Classic needs equal period lengths. Download recovery JSON instead.');
  check(periods.every((p,i)=>!i || p.startMinutes===periods[i-1].endMinutes) &&
    plan.endOfDayMinutes===periods.at(-1).endMinutes,
    'Classic cannot retain gaps or a later end of day. Download recovery JSON instead.');
  check(teachers.every(t=>t.name===t.name.trim()),'Remove leading and trailing spaces from the teacher names before exporting.');
  const names=new Map(teachers.map(t=>[t.staffId,t.name]));
  const labels=new Map(classes.map(c=>[c.id,c.name]));
  const suspensions=[], teacherSuspensions=[], classSlots=new Set();
  for (const {target,targetId,fromPeriod:from,toPeriod:to,v2ClassName} of plan.mats) {
    if (target==='teacher') teacherSuspensions.push({teacher:names.get(targetId),from,to});
    else {
      suspensions.push({className:labels.get(targetId),from,to,...(v2ClassName ? {v2ClassName} : {})});
      for (let p=from;p<=to;p++) classSlots.add(targetId+':'+p);
    }
  }
  const ids=new Map(plan.tiles.map((t,i)=>[t.id,'v2_'+i]));
  const tiles=plan.tiles.map(t=>{
    const className=t.classIds.map(id=>labels.get(id)).join(', '),group=t.group;
    const teacher=names.get(t.teacherId);
    // Classic shows all placed cards on the teacher grid. Only location
    // 'class' also renders a card in the suspended class grid.
    const inClass=t.classIds.some(id=>classSlots.has(id+':'+t.period));
    return {id:ids.get(t.id),sheet:'Week',day,teacher,subject:t.subject,className,venue:t.venue,group,
      location:t.location==='pit' ? 'pit' : inClass ? 'class' : 'teacher',assignedPeriod:t.period,sourcePeriod:t.source.period,
      sourceTeacher:teacher,sourceClassName:className,sourceGroup:group,sourceVenue:t.venue,
      sourceSubject:t.subject,sourceRow:null,sourceCol:null,isNew:t.source.period===null};
  });
  return {app:'Stapler',version:'4.3',stateType:'plan',dayFormat:1,eventName:options.name || 'Suspension '+options.date,
    selectedSheet:'Week',selectedDay:day,selectedDate:options.date,teachers:[...names.values()],
    startTime:options.starts[0],periodMinutes:duration,periodsPerDay:periods.length,planMode:'classes',tiles,
    suspensions,teacherSuspensions,customClasses:classes.filter(c=>c.adhoc).map(c=>c.name),selectedSuspClasses:[],selectedSuspTeachers:[],
    reliefAbsences:[],selectedAbsenceId:'',selectedReliefPeriod:null,reliefNeededSelection:true,adHocTeachers:[],addedTeachers:teachers.filter(t=>t.adhoc).map(t=>t.name),
    v2Groups:plan.v2Groups.map(g=>({...g,cards:g.cards.map(id=>ids.get(id))}))};
}
