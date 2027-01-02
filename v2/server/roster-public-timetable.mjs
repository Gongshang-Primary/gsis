import { setupPersonalLinks, verifiedContacts } from './roster-duty-accounts.mjs';
import { importedLessonsByTeacher, sourceWeeks } from './roster-baselines.mjs';
import { originalSource, operationalLesson } from './roster-stapler.mjs';
// The authenticated staff reader gets one visible publication. Never fall
// back to a working timetable, even when an old publication lacks a snapshot.
import { display, periods, schedule } from '../public/suite-roster-policy.js';
import { timetableClasses as classNames, timetableGroup } from '../public/roster-membership.js';
import { classBreaks, recordedClasses } from '../public/roster-timetable-cells.js';
import { Problem } from './classes.mjs';
import { noticeRoster, publicationSnapshot } from './suite-roster-storage.mjs';
import { personalDay } from '../public/roster-personal-day.js';
import { publishedTimes } from './roster-duty-times.mjs';
import { preferences } from './wa-settings.mjs';
import { contacts } from './wa-directory.mjs';

function checkDate(date) {
  if (typeof date !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date)
    throw new Problem('Choose a valid timetable date.');
}

function projection(day, { includeImportStaff = false, aliases = new Map(), selectedClass, publishedClasses } = {}) {
  // Exclude planning records before collecting aliases. A parked card can
  // be the only reference to a teacher in a historical plan.
  const placed = day.lessons.filter(operationalLesson);
  // The administrator's weekly export keeps imported staff who have no lessons.
  // Public snapshots and filtered views keep just the aliases on visible cards.
  const used = new Set(includeImportStaff ? day.staff.map(p => p.id) : placed.flatMap(l => l.teachers));
  const staff = [];
  const prefix = 'T' + day.date.replaceAll('-','') + '_';
  let serial = 0;
  for (const person of day.staff) {
    if (!used.has(person.id)) continue;
    let id;
    do { id = prefix + (++serial); } while (used.has(id));
    aliases.set(person.id,id);
    staff.push({id,name:person.name});
  }
  const lessons = placed.map(row => ({
    className:row.className,
    ...(row.groupOnly===true ? {groupOnly:true} : {}),
    subject:row.subject,
    venue:row.venue || '',
    periods:String(row.periods),
    teachers:row.teachers.map(id=>aliases.get(id)),
    suspended:row.suspended === true,
  }));
  // Freeze only verified class breaks for names already visible in this
  // view. Never expose form rooms, supervision records or unrelated classes.
  const classLabels=includeImportStaff ? recordedClasses(day) : [];
  const allowed=publishedClasses || (selectedClass===undefined ? new Set([...classLabels,...placed.flatMap(classNames)])
    : new Set(selectedClass ? [selectedClass] : []));
  const breaks=classBreaks(day,allowed);
  return {date:day.date,staff,lessons,...(breaks.length ? {classBreaks:breaks} : {}),
    ...(classLabels.length ? {classLabels} : {})};
}

function dayStart(original,day) {
  if (!original) return null;
  // Only the original forms and the defaults frozen at Apply belong to
  // the day start. A moved marker or a later draft is never the original.
  return {...original,formClasses:day.formClasses,baselineRecess:day.appliedRecess?.defaults};
}

// A shared duty has no instructions only if all confirmed participants
// explicitly opted out for that period. Freeze only the assigned duty IDs.
function instructionChoices(data, day, state) {
  const result=new Map();
  const choices=data.exchange?.omissions?.filter(c=>c.date===day.date);
  if (!choices?.length) return result;
  const reports=new Map((data.absenceCalendar || []).filter(r=>
    r.date===day.date && r.instructionsNA===true && r.reliefRequired!==false).map(r=>[r.id,r]));
  const confirmed=new Map(choices.map(c=>[c.absenceId,c]));
  const omitted=new Map();
  for (const absence of day.absences) {
    const choice=confirmed.get(absence.id);
    if (!choice || choice.staffId!==absence.staff) continue;
    const report=reports.get(choice.reportId);
    for (const p of periods(absence.periods)) {
      if (!choice.periods.includes(p) || !report?.periods?.includes(p)) continue;
      if (!omitted.has(p)) omitted.set(p,new Set());
      omitted.get(p).add(absence.staff);
    }
  }
  const covers=new Map(state.assignments.map(a=>[a.demandId,a.staffId]));
  for (const demand of state.demands) {
    const teacher=covers.get(demand.id), selected=omitted.get(demand.period);
    if (!teacher || !selected || !demand.absentStaffIds.length ||
        !demand.absentStaffIds.every(id=>selected.has(id))) continue;
    if (!result.has(teacher)) result.set(teacher,[]);
    result.get(teacher).push(demand.id);
  }
  return result;
}

// Names cannot prove account ownership. Keep the original alias links
// separate from the school visible timetable, including after a release.
function personalLinks(sql, publication, day, aliases, baseline, prior, start, choices) {
  const absent = new Map();
  for (const row of day?.absences || []) {
    if (!absent.has(row.staff)) absent.set(row.staff, new Set());
    for (const n of periods(row.periods)) absent.get(row.staff).add(n);
  }
  const links = [];
  if (prior) {
    // A release may remove a published absence. It cannot publish unrelated
    // changes to the draft timetable, accounts or absent periods.
    for (const {staff,email,detail} of sql.exec(
      'SELECT staff,email,detail FROM roster_personal_links WHERE publication=?', prior)) {
      const link = JSON.parse(detail);
      link.absent = link.absent.filter(n => absent.get(staff)?.has(n));
      links.push([publication,staff,email,JSON.stringify(link)]);
    }
  } else {
    const people = new Map(day.staff.map(p => [p.id,p]));
    const accounts=verifiedContacts(sql);
    // Keep the exact imported date private to the verified account. An
    // absent lesson on that date is distinct from a missing teacher link.
    const source=!day.staplerDate && accounts.size ? importedLessonsByTeacher(sql,day.date) : undefined;
    for (const [email,staff] of accounts) {
      const person = people.get(staff);
      if (!staff || !person) continue;
      // This is the saved opening for the published date. It may have
      // been adjusted, so never present it as a calculated weekly quota.
      const opening = person.baseline !== false && !['Daily ad hoc','Excluded'].includes(person.group) &&
        person.quota !== '' && person.quota != null;
      // Older planner aliases without a recorded clock cannot establish
      // which original lesson belongs under the issued bell times.
      const originalId=start?.aliases ? (start.times ? start.aliases.get(staff) : undefined) : staff;
      links.push([publication,staff,email,JSON.stringify({
        ...(opening && {openingR:Number(person.quota)}),
        ...(choices.has(staff) && {omissions:choices.get(staff)}),
        ...(source && {usual:person.baseline===false || person.group==='Daily ad hoc' ? null : source.get(staff) ?? null}),
        ...(originalId && start?.times && {baselineTimes:start.times}),
        alias:aliases.get(staff), baseline:baseline.get(originalId), absent:[...(absent.get(staff) || [])],
      })]);
    }
  }
  for (let i=0; i<links.length; i+=20) {
    const batch = links.slice(i,i+20);
    sql.exec('INSERT INTO roster_personal_links VALUES ' + batch.map(() => '(?,?,?,?)'), ...batch.flat());
  }
}

function checkOwn(user,name) {
  if (name !== undefined || !['admin','power','user'].includes(user.role))
    throw new Problem('Open your own timetable without a teacher selection.',403);
}

function linkedDay(sql,user,date,staff,comparison=false) {
  const empty = {day:null};
  if (!staff) return empty;
  const data = noticeRoster(sql,date,date,true);
  const {day,baselineSource:planSource} = visibleDay(sql,date,data,comparison);
  if (!day || ![...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_personal_links'")].length)
    return empty;
  const publication = data.archive.findLast(row => row.date === date).id;
  const [saved] = sql.exec('SELECT detail FROM roster_personal_links WHERE publication=? AND staff=? AND email=?',
    publication,staff,user.email);
  if (!saved) return empty;
  const {alias, baseline, absent, usual, baselineTimes} = JSON.parse(saved.detail);
  const own = (source, id) => !id ? [] : source.lessons.filter(l => l.teachers.includes(id))
    .map(({className,subject,venue,periods,suspended,groupOnly}) => ({
      className,subject,venue,periods,suspended,...(groupOnly ? {groupOnly:true} : {}),
    }));
  const lessons=own(day,alias);
  // Older releases and days without an import keep their published lessons
  // before absence and cover. Never reconstruct them from a newer import.
  const original=day.baseline ? (day.baseline.date===date && (baseline || baselineTimes)
    ? own(day.baseline,baseline) : undefined) :
    comparison && !day.staplerDate ? (usual===undefined ? lessons : usual) : undefined;
  // Only a saved personal import or an explicitly stamped plan identifies
  // the comparison source. Older snapshots still supply their original cells.
  const baselineSource=comparison && Array.isArray(original) && (day.staplerDate===date && day.baseline && baselineTimes
    ? planSource : !day.staplerDate && !day.baseline && Array.isArray(usual) ? 'upload' : undefined);
  // Keep the full released day even for teachers with no afternoon lessons.
  // Only the final column number crosses the personal projection boundary.
  let lastPeriod=16;
  if (comparison) for (const grid of [day,day.baseline]) {
    for (const lesson of grid?.lessons || [])
      lastPeriod=Math.max(lastPeriod,periods(lesson.periods).at(-1) ?? 0);
  }
  return {publication,...(comparison && {lastPeriod}),...(comparison && day.staplerDate===date && {suspendedTimetable:true}),
    day:{date,absent,lessons,...(comparison && baselineTimes && {baselineTimes}),
      ...(Array.isArray(original) && {baseline:original}),...(baselineSource && {baselineSource})}};
}

function personalTimetable(sql,user,date,name) {
  checkOwn(user,name);
  return linkedDay(sql,user,date,verifiedContacts(sql).get(user.email));
}

// This is a projection of an existing release, never a reconciliation or
// an implicit publication. Withheld dates and missing links look identical.
export function dailyTimetable(sql,user,date,name,revision) {
  checkDate(date);
  checkOwn(user,name);
  const staff=verifiedContacts(sql).get(user.email);
  const displayName=staff && contacts(sql).find(row=>row.id===staff)?.name;
  const {publication,day,lastPeriod,suspendedTimetable}=linkedDay(sql,user,date,staff,true);
  const duties=day ? publicationSnapshot(sql,date,publication).rows
    .filter(row=>row.coverStaffId===staff) : [];
  const periodTimes=publication && publishedTimes(sql,publication);
  const starts=periodTimes ? undefined : preferences(sql).timing.periodStarts;
  return {revision,...(publication && {publication}),...(suspendedTimetable && {suspendedTimetable}),
    daily:personalDay({date,name:displayName,day,duties,periodTimes,starts,lastPeriod})};
}

// Called after publication validation, inside the publication transaction.
// Visibility changes alone cannot capture a later draft.
export function saveTimetable(sql, previous, data, release = false) {
  const length = previous.archive?.length || 0;
  if ((data.archive?.length || 0) === length) return;
  const record = data.archive?.[length];
  if (!record?.id || data.archive.length !== length + 1 ||
      previous.archive?.some(row=>row.id === record.id) || !Array.isArray(record.rows) ||
      JSON.stringify(data.published?.[record.date]) !== JSON.stringify(record.rows))
    throw new Problem('Check the timetable publication.',409);
  const {date,id} = record;
  checkDate(date);
  sql.exec(`CREATE TABLE IF NOT EXISTS roster_public_timetables(
    publication TEXT NOT NULL, date TEXT NOT NULL, seq INTEGER NOT NULL, content TEXT NOT NULL,
    PRIMARY KEY(publication,seq))`);
  setupPersonalLinks(sql);
  if (release) {
    // A release removes duties from a previous snapshot. The current draft
    // may have private changes to teachers, classes and rooms.
    const source = previous.archive?.findLast(r=>r.date === date);
    if (source) sql.exec(`INSERT INTO roster_public_timetables(publication,date,seq,content)
      SELECT ?,date,seq,content FROM roster_public_timetables WHERE publication=? AND date=?`,
      id,source.id,date);
    if (source) personalLinks(sql,id,data.days?.[date],null,null,source.id);
    return;
  }
  const day = data.days?.[date];
  const state=day?.date===date && schedule(day);
  if (!state || JSON.stringify(display(day,state)) !== JSON.stringify(record.rows))
    throw new Problem('The timetable changed. Review the publication again.',409);
  const aliases = new Map(), baseline = new Map();
  const start=day.staplerDate===date ? originalSource(sql,date) : null;
  const original=dayStart(start?.grid,day);
  // Removing a class's last lesson does not remove its recorded break.
  // Both lesson grids are frozen for this publication, so use only the
  // headings a reader can already see on one of these two grids.
  const publishedClasses=original ? new Set([...day.lessons,...original.lessons]
    .filter(operationalLesson).flatMap(classNames)) : undefined;
  const snapshot = projection(day,{aliases,publishedClasses});
  if (day.staplerDate === date) {
    snapshot.staplerDate = date;
    if (original) {
      snapshot.baseline = projection(original,{aliases:baseline,publishedClasses});
      if (start.baselineSource) snapshot.baselineSource=start.baselineSource;
    }
  }
  personalLinks(sql,id,day,aliases,baseline,null,start,instructionChoices(data,day,state));
  const json = JSON.stringify(snapshot);
  // Bound every SQLite row and keep Unicode pairs within one chunk.
  for (let from = 0, seq = 0; from < json.length; seq++) {
    let end = Math.min(json.length,from + 128 * 1024);
    if (end < json.length && /[\ud800-\udbff]/.test(json[end-1])) end--;
    sql.exec('INSERT INTO roster_public_timetables VALUES(?,?,?,?)',id,date,seq,json.slice(from,end));
    from = end;
  }
}

// Planning permission and personal timetable visibility are independent.
// Only return date labels. Opening one always rechecks the current release.
export function mySuspensions(sql,user,today,applied) {
  const upcoming=[...applied.keys()].filter(day=>day>=today).sort();
  if (!upcoming.length || ![...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_personal_links'")].length)
    return [];
  const staff=verifiedContacts(sql).get(user.email);
  if (!staff) return [];
  const data=noticeRoster(sql,today,today,true);
  const latest=new Map((data.archive || []).map(row=>[row.date,row.id]));
  return upcoming.filter(date=>{
    const publication=latest.get(date);
    if (!publication || data.visibility?.[date]!==true) return false;
    const [link]=sql.exec('SELECT 1 FROM roster_personal_links WHERE publication=? AND staff=? AND email=?',
      publication,staff,user.email);
    return !!link && visibleDay(sql,date,data).day?.staplerDate===date;
  });
}

export function publishedTimetable(sql,date) {
  checkDate(date);
  return visibleDay(sql,date,noticeRoster(sql,date,date,true));
}

// A damaged historical comparison must not conceal a valid issued day
// or turn an unknown original lesson into a free period.
function usableBaseline(grid,date) {
  if (grid?.date!==date || !Array.isArray(grid.staff) || !Array.isArray(grid.lessons)) return false;
  const ids=new Set(grid.staff.map(person=>person?.id));
  return ids.size===grid.staff.length && grid.staff.every(person=>typeof person?.id==='string' && person.id) &&
    grid.lessons.every(row=>Array.isArray(row?.teachers) && row.teachers.length &&
      row.teachers.every(id=>ids.has(id)));
}

function visibleDay(sql,date,data,comparison=false) {
  if (data.visibility?.[date] !== true) return {day:null};
  const latest = data.archive?.findLast(row=>row.date === date);
  if (!latest || ![...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_public_timetables'")].length)
    return {day:null};
  const chunks = [];
  for (const row of sql.exec(`SELECT seq,content FROM roster_public_timetables
    WHERE publication=? AND date=? ORDER BY seq`,latest.id,date)) {
    if (row.seq !== chunks.length) return {day:null};
    chunks.push(row.content);
  }
  if (!chunks.length) return {day:null};
  try {
    // Keep the personal comparison marker out of the school timetable.
    const {baselineSource,...day} = JSON.parse(chunks.join(''));
    if (day.date!==date) return {day:null};
    if (day.baseline && !usableBaseline(day.baseline,date)) delete day.baseline;
    return {day,...(comparison && day.baseline && {baselineSource})};
  } catch {
    return {day:null};
  }
}

// Only administrators read the stored import. Other users see visible snapshots.
export function teacherPattern(sql,user,date,name,type='teacher',verifiedSource) {
  checkDate(date);
  if (type === 'mine') return personalTimetable(sql,user,date,name);
  const directory = type==='directory', all = type==='all';
  const admin = user.role === 'admin';
  if (all && !admin) throw new Problem('Only an administrator can export all weekly timetables.',403);
  if (!directory && !all && (!['teacher','class','tg'].includes(type) || typeof name!=='string' || !name.trim()))
    throw new Problem('Choose a teacher, class or TG.');
  const headers = noticeRoster(sql,date,date,true);
  const current = admin ? noticeRoster(sql,date,date).days?.[date] : visibleDay(sql,date,headers).day;
  if (!current) return directory ? {names:{teacher:[],class:[],tg:[]}} : {days:[]};
  // The administrator STAPLER export verifies the immutable import first.
  // Its cached loader is private to the same transaction, never a request field.
  const source = admin && all && verifiedSource ? verifiedSource : sourceWeeks(sql,date);
  const saved = admin && source ? source.load() : null;
  const people = saved?.staffIds.map((id,i)=>({id,name:saved.names?.[i] || current.staff.find(p=>p.id===id)?.name}));
  const days = [];
  const names = {teacher:new Set(),class:new Set(),tg:new Set()};
  const groupView=type==='class' || type==='tg';
  const matchesLesson=lesson=>operationalLesson(lesson) && (type==='tg' ?
    timetableGroup(lesson)===name : classNames(lesson).includes(name));
  const hasForm=day=>type==='class' && recordedClasses(day).includes(name);
  let knownGroup=groupView && (hasForm(current) || current.lessons.some(matchesLesson));
  function collect(day,includeImportStaff=false) {
    for (const label of recordedClasses(day)) names.class.add(label);
    if (!includeImportStaff && !day.lessons.length) return;
    for (const p of day.staff) if (p.name) names.teacher.add(p.name);
    for (const lesson of day.lessons) {
      if (!operationalLesson(lesson)) continue;
      for (const name of classNames(lesson)) names.class.add(name);
      const group = timetableGroup(lesson);
      if (group) names.tg.add(group);
    }
  }
  if (directory) collect(current);
  function add(day,week,includeImportStaff,fromDayStart) {
    if (directory) {
      collect(day,includeImportStaff);
      return;
    }
    const details={week,...(fromDayStart ? {dayStart:true} : {})};
    if (all) return days.push({...projection(day,{includeImportStaff}),...details});
    if (type!=='teacher') {
      const lessons=day.lessons.filter(matchesLesson);
      if (lessons.length || hasForm(day)) knownGroup=true;
      // An available date with no matching lessons is a blank row. Hidden
      // dates never reach add() and remain unavailable.
      days.push({...projection({...day,lessons},{selectedClass:type==='class' ? name : ''}),...details});
      return;
    }
    const matches = day.staff.filter(p=>p.name===name);
    if (matches.length!==1) return;
    const lessons = day.lessons.filter(l=>operationalLesson(l) && l.teachers.includes(matches[0].id))
      .map(({subject,className,groupOnly,venue,periods,suspended})=>({
        subject,className,...(groupOnly===true ? {groupOnly:true} : {}),venue,periods,suspended:suspended===true,teachers:['teacher'],
      }));
    days.push({date:day.date,...details,lessons,staff:[{id:'teacher',name}]});
  }
  const slots = new Set();
  const distance = row => Math.abs(Date.parse(row.date)-Date.parse(date));
  for (const row of (source?.sources || [{date}]).sort((a,b)=>distance(a)-distance(b))) {
    // An earlier import can fill the administrator's pattern only. Staff
    // need a visible publication for a date in this reuse batch.
    if (!admin && row.fallbackOriginal) continue;
    const key = row.week + '/' + new Date(row.date).getUTCDay();
    if (slots.has(key)) continue;
    const day = row.date===date ? current : saved ? null : visibleDay(sql,row.date,headers).day;
    const imported = saved?.days.find(d=>d.date===row.date);
    // A blank or copied plan's initial grid is not this date's import.
    // Staff can only compare against the baseline frozen at publication.
    const baseline = imported ? {...imported,staff:people} :
      day?.staplerDate ? (admin ? dayStart(originalSource(sql,day.date)?.grid,day) : day.baseline) : day;
    if (baseline) add(baseline,row.week,!!imported,!imported && !!day?.staplerDate);
    if (baseline || row.date===date) slots.add(key);
  }
  if (directory) return {names:Object.fromEntries(Object.entries(names).map(([key,list])=>[key,[...list]]))};
  // A guessed or hidden-only label must not manufacture a week of free days.
  const visible=groupView && !knownGroup ? [] : days;
  const selected=visible.find(row=>row.date===date);
  const patternSource=saved ? 'Original import' : admin && !source ? 'Working timetable' : 'Published week';
  const comparisonSource=!selected ? 'Unavailable' : selected.dayStart ? 'Day start' : patternSource;
  return {days:visible,active:current.staplerDate===date,patternSource,comparisonSource,
    ...(saved?.maxPeriod!==undefined ? {maxPeriod:saved.maxPeriod} : {}),
    week:source?.sources.find(row=>row.date===date)?.week};
}
