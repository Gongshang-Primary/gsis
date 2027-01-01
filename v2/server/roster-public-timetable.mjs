import { sourceWeeks } from './roster-baselines.mjs';
import { originalGrid, operationalLesson } from './roster-stapler.mjs';
// The authenticated staff reader gets one visible publication. Never fall
// back to a working timetable, even when an old publication lacks a snapshot.
import { display } from '../public/suite-roster-policy.js';
import { classNames, timetableGroup } from '../public/roster-membership.js';
import { Problem } from './classes.mjs';
import { noticeRoster } from './suite-roster-storage.mjs';

function checkDate(date) {
  if (typeof date !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date)
    throw new Problem('Choose a valid timetable date.');
}

function projection(day, { includeImportStaff = false } = {}) {
  // Exclude planning records before collecting aliases. A parked card can
  // be the only reference to a teacher in a historical plan.
  const placed = day.lessons.filter(operationalLesson);
  // The administrator's weekly export keeps imported staff who have no lessons.
  // Public snapshots and filtered views keep just the aliases on visible cards.
  const used = new Set(includeImportStaff ? day.staff.map(p => p.id) : placed.flatMap(l => l.teachers));
  const aliases = new Map(), staff = [];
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
  return {date:day.date,staff,lessons};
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
  if (release) {
    // A release removes duties from a previous snapshot. The current draft
    // may have private changes to teachers, classes and rooms.
    const source = previous.archive?.findLast(r=>r.date === date);
    if (source) sql.exec(`INSERT INTO roster_public_timetables(publication,date,seq,content)
      SELECT ?,date,seq,content FROM roster_public_timetables WHERE publication=? AND date=?`,
      id,source.id,date);
    return;
  }
  const day = data.days?.[date];
  if (day?.date !== date || JSON.stringify(display(day)) !== JSON.stringify(record.rows))
    throw new Problem('The timetable changed. Review the publication again.',409);
  const snapshot = projection(day);
  if (day.staplerDate === date) {
    snapshot.staplerDate = date;
    const original = originalGrid(sql,date);
    if (original) snapshot.baseline = projection(original);
  }
  const json = JSON.stringify(snapshot);
  // Bound every SQLite row and keep Unicode pairs within one chunk.
  for (let from = 0, seq = 0; from < json.length; seq++) {
    let end = Math.min(json.length,from + 128 * 1024);
    if (end < json.length && /[\ud800-\udbff]/.test(json[end-1])) end--;
    sql.exec('INSERT INTO roster_public_timetables VALUES(?,?,?,?)',id,date,seq,json.slice(from,end));
    from = end;
  }
}

export function publishedTimetable(sql,date) {
  checkDate(date);
  return visibleDay(sql,date,noticeRoster(sql,date,date,true));
}

function visibleDay(sql,date,data) {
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
    const day = JSON.parse(chunks.join(''));
    return {day:day.date === date ? day : null};
  } catch {
    return {day:null};
  }
}

// Only administrators read the stored import. Other users see visible snapshots.
export function teacherPattern(sql,user,date,name,type='teacher') {
  checkDate(date);
  const directory = type==='directory', all = type==='all';
  const admin = user.role === 'admin';
  if (all && !admin) throw new Problem('Only an administrator can export all weekly timetables.',403);
  if (!directory && !all && (!['teacher','class','tg'].includes(type) || typeof name!=='string' || !name.trim()))
    throw new Problem('Choose a teacher, class or TG.');
  const headers = noticeRoster(sql,date,date,true);
  const current = admin ? noticeRoster(sql,date,date).days?.[date] : visibleDay(sql,date,headers).day;
  if (!current) return directory ? {names:{teacher:[],class:[],tg:[]}} : {days:[]};
  const source = sourceWeeks(sql,date);
  const saved = admin && source ? source.load() : null;
  const people = saved?.staffIds.map((id,i)=>({id,name:saved.names?.[i] || current.staff.find(p=>p.id===id)?.name}));
  const days = [];
  const names = {teacher:new Set(),class:new Set(),tg:new Set()};
  function collect(day) {
    for (const p of day.staff) if (p.name) names.teacher.add(p.name);
    for (const lesson of day.lessons) {
      if (!operationalLesson(lesson)) continue;
      for (const name of classNames(lesson)) names.class.add(name);
      const group = timetableGroup(lesson);
      if (group) names.tg.add(group);
    }
  }
  if (directory && current.lessons.length) collect(current);
  function add(day,week,includeImportStaff) {
    if (directory) {
      if (day.lessons.length || includeImportStaff) collect(day);
      return;
    }
    if (all) return days.push({...projection(day,{includeImportStaff}),week});
    if (type!=='teacher') {
      const lessons = day.lessons.filter(lesson=>type==='tg' ?
        timetableGroup(lesson)===name : classNames(lesson).includes(name));
      // An available date with no matching lessons is a blank row. Hidden
      // dates never reach add() and remain unavailable.
      days.push({...projection({...day,lessons}),week});
      return;
    }
    const matches = day.staff.filter(p=>p.name===name);
    if (matches.length!==1) return;
    const lessons = day.lessons.filter(l=>operationalLesson(l) && l.teachers.includes(matches[0].id))
      .map(({subject,className,groupOnly,venue,periods,suspended})=>({
        subject,className,...(groupOnly===true ? {groupOnly:true} : {}),venue,periods,suspended:suspended===true,teachers:['teacher'],
      }));
    days.push({date:day.date,week,lessons,staff:[{id:'teacher',name}]});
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
      day?.staplerDate ? (admin ? originalGrid(sql,row.date) : day.baseline) : day;
    if (baseline) add(baseline,row.week,!!imported);
    if (baseline || row.date===date) slots.add(key);
  }
  if (directory) return {names:Object.fromEntries(Object.entries(names).map(([key,list])=>[key,[...list]]))};
  // A guessed or hidden-only label must not manufacture a week of free days.
  const unknownGroup = (type==='class' || type==='tg') && !days.some(day=>day.lessons.length);
  return {days:unknownGroup ? [] : days,active:current.staplerDate===date,
    week:source?.sources.find(row=>row.date===date)?.week};
}
