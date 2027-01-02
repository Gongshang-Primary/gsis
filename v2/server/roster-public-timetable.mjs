import { setupPersonalLinks, verifiedContacts } from './roster-duty-accounts.mjs';
import { importedLessonsByTeacher, sourceWeeks } from './roster-baselines.mjs';
import { originalSource, operationalLesson } from './roster-stapler.mjs';
import { schoolInterval } from '../public/roster-period-time.js';
import { display, periods, schedule } from '../public/suite-roster-policy.js';
import { timetableClasses as classNames, timetableGroup } from '../public/roster-membership.js';
import { classBreaks, recordedClasses } from '../public/roster-timetable-cells.js';
import { Problem } from './classes.mjs';
import { noticeRoster, publicationSnapshot } from './suite-roster-storage.mjs';
import { personalDay } from '../public/roster-personal-day.js';
import { publishedTimes } from './roster-duty-times.mjs';
import { preferences } from './wa-settings.mjs';
import { contacts } from './wa-directory.mjs';
import { staffBaseline } from './roster-staff-baseline.mjs';
import { meetingStatus } from './roster-meeting.mjs';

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
  return {...original,formClasses:original.formClasses ?? day.formClasses,baselineRecess:day.appliedRecess?.defaults};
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
function personalLinks(sql, publication, day, aliases, baseline, prior, start, choices, retained) {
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
      delete link.timetableChanged;
      if (link.omissions) {
        link.omissions=link.omissions.filter(id=>retained.get(id)===staff);
        if (!link.omissions.length) delete link.omissions;
      }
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

function linkedDay(sql,user,date,staff,comparison=false,expected) {
  const empty = {day:null};
  if (!staff) return empty;
  const data = noticeRoster(sql,date,date,true);
  // Following a receipt reviews only the current visible release. A later
  // Apply can change the operational day without publishing new duties.
  const receipt=expected!==undefined;
  if (receipt && (!expected || data.visibility?.[date]!==true ||
      data.archive?.findLast(row=>row.date===date)?.id!==expected)) return empty;
  const appliedGrid=receipt ? null : appliedDay(sql,date,comparison,data);
  if (appliedGrid && !appliedGrid.day) return empty;
  const {day,baselineSource:planSource,appliedVersion,periodTimes}=appliedGrid || releasedDay(sql,date,data,comparison);
  if (!day) {
    if (receipt) return empty;
    const baseline=staffBaseline(sql,date);
    if (!baseline || !baseline.day.staff.some(p=>p.id===staff)) return empty;
    const lessons=baseline.day.lessons.filter(l=>l.teachers.includes(staff))
      .map(({className,subject,venue,periods,groupOnly})=>({
        className,subject,venue,periods,suspended:false,...(groupOnly && {groupOnly:true})}));
    return {source:'baseline',lastPeriod:Math.max(16,baseline.maxPeriod ?? 0,
      ...lessons.map(l=>periods(l.periods).at(-1))),
      day:{date,absent:[],lessons,...(comparison && {baseline:lessons,baselineSource:'upload'})}};
  }
  const released=data.visibility?.[date] && data.archive?.findLast(row=>row.date===date)?.id;
  const hasLinks=released && [...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_personal_links'")].length;
  const [saved]=hasLinks ? sql.exec('SELECT detail FROM roster_personal_links WHERE publication=? AND staff=? AND email=?',
    released,staff,user.email) : [];
  const [applied]=appliedVersion ? sql.exec('SELECT detail FROM stapler_grid_accounts WHERE day=? AND version=? AND staff=? AND email=?',
    date,appliedVersion,staff,user.email) : [];
  if (appliedVersion ? !applied : !saved) return empty;
  const publication=saved ? released : undefined;
  const release=saved ? JSON.parse(saved.detail) : {};
  const {alias,baseline,usual,baselineTimes}=applied ? JSON.parse(applied.detail) : release;
  const absent=release.absent || [];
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
  return {...(publication && {publication}),...(appliedVersion && {appliedVersion,periodTimes}),...(comparison && {lastPeriod}),...(comparison && day.staplerDate===date && {suspendedTimetable:true}),
    day:{date,absent,lessons,...(comparison && baselineTimes && {baselineTimes}),
      ...(Array.isArray(original) && {baseline:original}),...(baselineSource && {baselineSource})}};
}

function personalTimetable(sql,user,date,name) {
  checkOwn(user,name);
  return linkedDay(sql,user,date,verifiedContacts(sql).get(user.email));
}

// This is a projection of an existing release, never a reconciliation or
// an implicit publication. Withheld dates and missing links look identical.
export function dailyTimetable(sql,user,date,name,revision,expected) {
  checkDate(date);
  checkOwn(user,name);
  const staff=verifiedContacts(sql).get(user.email);
  const displayName=staff && contacts(sql).find(row=>row.id===staff)?.name;
  const {publication,day,lastPeriod,suspendedTimetable,appliedVersion,periodTimes:appliedTimes,source}=linkedDay(sql,user,date,staff,true,expected);
  if (expected!==undefined && (!publication || publication!==expected))
    throw new Problem('Refresh and review your current published duties.',409);
  const duties=publication ? publicationSnapshot(sql,date,publication).rows
    .filter(row=>row.coverStaffId===staff) : [];
  const periodTimes=appliedTimes || (publication && publishedTimes(sql,publication));
  const starts=periodTimes ? undefined : preferences(sql).timing.periodStarts;
  const daily=personalDay({date,name:displayName,day,duties,periodTimes,starts,lastPeriod});
  if(appliedVersion)daily.clock='applied';
  return {revision,...(source && {source}),...(publication && {publication}),...(appliedVersion && {appliedVersion}),
    ...(suspendedTimetable && {suspendedTimetable}),daily};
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
    if (source) personalLinks(sql,id,data.days?.[date],null,null,source.id,null,null,
      new Map(record.rows.map(row=>[row.id,row.coverStaffId])));
    return;
  }
  const day = data.days?.[date];
  const state=day?.date===date && schedule(day);
  if (!state || JSON.stringify(display(day,state)) !== JSON.stringify(record.rows))
    throw new Problem('The timetable changed. Review the publication again.',409);
  const {snapshot,aliases,baseline,start}=timetableSnapshot(sql,day);
  personalLinks(sql,id,day,aliases,baseline,null,start,instructionChoices(data,day,state));
  for (const [seq,part] of chunksOf(snapshot))
    sql.exec('INSERT INTO roster_public_timetables VALUES(?,?,?,?)',id,date,seq,part);
}

function timetableSnapshot(sql,day) {
  const {date}=day;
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
  return {snapshot,aliases,baseline,start};
}

// Capture only the visible lesson grid inside the successful Apply
// transaction. The separate relief release may come later or be withdrawn.
// Never reconstruct this snapshot from mutable day or planning records.
export function saveAppliedTimetable(sql,day,version,starts) {
  const {date}=day;
  const {snapshot,aliases,baseline,start}=timetableSnapshot(sql,day);
  const periodTimes=starts.map((_,p)=>schoolInterval(starts,p));
  if (periodTimes.length!==17 || !periodTimes.every(Boolean))
    throw new Problem('Review the school timetable clock before applying.',409);
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_grid(
    day TEXT,version INTEGER,seq INTEGER,content TEXT NOT NULL,PRIMARY KEY(day,version,seq))`);
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_grid_accounts(
    day TEXT,version INTEGER,staff TEXT,email TEXT,detail TEXT NOT NULL,PRIMARY KEY(day,version,staff))`);
  // A missing modern grid must never be confused with a publication only
  // installation. Preserve the requirement independently of chunks and links.
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_grid_required(
    day TEXT,version INTEGER,PRIMARY KEY(day,version))`);
  sql.exec('INSERT INTO stapler_grid_required VALUES (?,?)',date,version);
  for(const [seq,part] of chunksOf({snapshot,periodTimes}))
    sql.exec('INSERT INTO stapler_grid VALUES (?,?,?,?)',date,version,seq,part);
  const eligible=new Set(day.staff.map(p=>p.id));
  const links=[];
  // A broken directory cannot supply a personal identity. The dated grid
  // remains available to authorised Roster readers without personal links.
  let verified;
  try { verified=verifiedContacts(sql); } catch { return; }
  for(const [email,staff] of verified) {
    if (!staff || !eligible.has(staff)) continue;
    const originalId=start?.aliases ? start.aliases.get(staff) : staff;
    const detail={alias:aliases.get(staff),baseline:baseline.get(originalId),
      ...(originalId && start?.times && {baselineTimes:start.times})};
    links.push([date,version,staff,email,JSON.stringify(detail)]);
  }
  // Five values per record, within SQLite's statement parameter limit.
  for(let i=0;i<links.length;i+=20) {
    const batch=links.slice(i,i+20);
    sql.exec('INSERT INTO stapler_grid_accounts VALUES '+batch.map(()=>'(?,?,?,?,?)'),...batch.flat());
  }
}

function* chunksOf(value) {
  const json=JSON.stringify(value);
  for (let from=0,seq=0;from<json.length;seq++) {
    let end=Math.min(json.length,from+128*1024);
    if(end<json.length && /[\ud800-\udbff]/.test(json[end-1]))end--;
    yield [seq,json.slice(from,end)];
    from=end;
  }
}

function hasGrid(sql) {
  return !![...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='stapler_grid'")].length;
}

// A training copy must use the same lessons as the frozen Apply receipt.
// A later planning revision or a mutable working day cannot replace it.
export function verifiedAppliedGrid(sql,day,comparison=false) {
  const saved=appliedDay(sql,day.date,comparison);
  if (!saved?.appliedVersion || !saved.day) return;
  const current=projection(day);
  if (JSON.stringify(current.staff)!==JSON.stringify(saved.day.staff) ||
      JSON.stringify(current.lessons)!==JSON.stringify(saved.day.lessons)) return;
  return {version:saved.appliedVersion,times:saved.periodTimes,
    ...(comparison && saved.day.baseline?.date===day.date &&
      {original:saved.day.baseline,baselineSource:saved.baselineSource,applied:saved.day})};
}

function appliedDay(sql,date,comparison,headers) {
  const tables=new Set([...sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('stapler_applied','stapler_grid','stapler_grid_required','stapler_grid_accounts')")].map(r=>r.name));
  if(!tables.has('stapler_applied'))return;
  const chunks=[];
  let appliedVersion;
  if(tables.has('stapler_grid')) for(const row of sql.exec(`SELECT version,seq,content FROM stapler_grid
    WHERE day=? AND version=(SELECT MAX(version) FROM stapler_applied WHERE day=?) ORDER BY seq`,date,date)) {
    if(row.seq!==chunks.length)return {day:null};
    chunks.push(row.content);
    appliedVersion=row.version;
  }
  if(!chunks.length) {
    if (![...sql.exec('SELECT 1 FROM stapler_applied WHERE day=? LIMIT 1',date)].length) return;
    for(const table of ['stapler_grid_required','stapler_grid_accounts']) {
      if(tables.has(table) && [...sql.exec(`SELECT 1 FROM ${table} WHERE day=? LIMIT 1`,date)].length)
        return {day:null};
    }
    // Older Apply records only exposed lessons through Daily Notify.
    // Another date's first independent grid must not change their source.
    const issued=releasedDay(sql,date,headers ?? noticeRoster(sql,date,date,true),comparison);
    return issued.day?.staplerDate===date && usableBaseline(issued.day,date) ? issued : {day:null};
  }
  try {
    const {snapshot,periodTimes}=JSON.parse(chunks.join(''));
    const {baselineSource,...day}=snapshot;
    if(day.staplerDate!==date || !usableBaseline(day,date) || !Array.isArray(periodTimes) ||
        periodTimes.length!==17 || periodTimes.some(t=>typeof t!=='string'))return {day:null};
    if(day.baseline && !usableBaseline(day.baseline,date))delete day.baseline;
    return {day,appliedVersion,periodTimes,...(comparison && day.baseline &&
      ['working','upload'].includes(baselineSource) && {baselineSource})};
  } catch {return {day:null};}
}

// Planning permission and personal timetable visibility are independent.
// Only return date labels. Opening one always rechecks the current release.
export function mySuspensions(sql,user,today,applied) {
  const upcoming=[...applied.keys()].filter(day=>day>=today).sort();
  if (!upcoming.length) return [];
  const hasApplied=hasGrid(sql);
  const hasPublished=[...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_personal_links'")].length;
  if(!hasApplied && !hasPublished)return [];
  const staff=verifiedContacts(sql).get(user.email);
  if (!staff) return [];
  const links=new Map();
  if(hasApplied) for(const row of sql.exec(`SELECT g.day,g.version,a.staff FROM stapler_grid g
    LEFT JOIN stapler_grid_accounts a ON a.day=g.day AND a.version=g.version AND a.staff=? AND a.email=?
    WHERE g.day>=? AND g.seq=0`,staff,user.email,today))
    if(applied.get(row.day)===row.version)links.set(row.day,!!row.staff);
  if(!hasPublished || upcoming.every(date=>links.has(date)))return upcoming.filter(date=>links.get(date));
  const data=noticeRoster(sql,today,today,true);
  const latest=new Map((data.archive || []).map(row=>[row.date,row.id]));
  const released=new Set([...sql.exec('SELECT publication FROM roster_personal_links WHERE staff=? AND email=?',
    staff,user.email)].map(row=>row.publication));
  return upcoming.filter(date=>{
    if(links.has(date))return links.get(date);
    const publication=latest.get(date);
    if (!publication || data.visibility?.[date]!==true) return false;
    return released.has(publication) && visibleDay(sql,date,data).day?.staplerDate===date;
  });
}

export function publishedTimetable(sql,date) {
  checkDate(date);
  return visibleDay(sql,date,noticeRoster(sql,date,date,true));
}

// Staff lesson grids are independent of relief release. Retain an older
// public snapshot only for dates without a saved or applied source.
export function operationalTimetable(sql,date,meeting=false) {
  checkDate(date);
  const applied=appliedDay(sql,date,false);
  const baseline=!applied && staffBaseline(sql,date);
  const aliases=baseline ? new Map() : undefined;
  const view=applied || (baseline ?
    {day:projection(baseline.day,{includeImportStaff:true,aliases}),source:'baseline'} :
    releasedDay(sql,date,noticeRoster(sql,date,date,true)));
  if (meeting && view.day) Object.assign(view,meetingStatus(sql,view,aliases));
  return view;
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
  return appliedDay(sql,date,comparison,data) || releasedDay(sql,date,data,comparison);
}

function releasedDay(sql,date,data,comparison=false) {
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
  const regular=admin ? undefined : staffBaseline(sql,date,true);
  const current = admin ? noticeRoster(sql,date,date).days?.[date] :
    (appliedDay(sql,date,false,headers) || regular || releasedDay(sql,date,headers)).day;
  if (!current) return directory ? {names:{teacher:[],class:[],tg:[]}} : {days:[]};
  // The administrator STAPLER export verifies the immutable import first.
  // Its cached loader is private to the same transaction, never a request field.
  const source = regular ? {sources:regular.dates} :
    admin && all && verifiedSource ? verifiedSource : sourceWeeks(sql,date);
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
    if (regular) {
      const grid=regular.at(row.date);
      if (grid) add(grid,row.week,true,false);
      slots.add(key);
      continue;
    }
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
  const patternSource=regular ? 'Baseline timetable' : saved ? 'Original import' : admin && !source ? 'Working timetable' : 'Published week';
  const comparisonSource=!selected ? 'Unavailable' : selected.dayStart ? 'Day start' : patternSource;
  return {days:visible,active:current.staplerDate===date,patternSource,comparisonSource,
    ...((regular || saved)?.maxPeriod!==undefined ? {maxPeriod:(regular || saved).maxPeriod} : {}),
    week:source?.sources.find(row=>row.date===date)?.week};
}
