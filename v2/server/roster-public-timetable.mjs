import { sourceWeeks } from './roster-baselines.mjs';
import { originalGrid } from './roster-stapler.mjs';
// The authenticated staff reader gets one visible publication. Never fall
// back to a working timetable, even when an old publication lacks a snapshot.
import { display } from '../public/suite-roster-policy.js';
import { Problem } from './classes.mjs';
import { noticeRoster } from './suite-roster-storage.mjs';

function checkDate(date) {
  if (typeof date !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date)
    throw new Problem('Choose a valid timetable date.');
}

function projection(day) {
  const used = new Set(day.lessons.flatMap(l => l.teachers));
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
  const lessons = day.lessons.map(row => ({
    className:row.className,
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
export function teacherPattern(sql,user,date,name) {
  checkDate(date);
  if (typeof name !== 'string' || !name.trim()) throw new Problem('Choose a teacher.');
  const admin = user.role === 'admin';
  const headers = noticeRoster(sql,date,date,true);
  const current = admin ? noticeRoster(sql,date,date).days?.[date] : visibleDay(sql,date,headers).day;
  if (!current) return {days:[]};
  const source = sourceWeeks(sql,date);
  const saved = admin && source ? source.load() : null;
  const people = saved?.staffIds.map((id,i)=>({id,name:saved.names?.[i] || current.staff.find(p=>p.id===id)?.name}));
  const days = [];
  function add(day,week) {
    const matches = day.staff.filter(p=>p.name===name);
    if (matches.length!==1) return;
    const lessons = day.lessons.filter(l=>l.teachers.includes(matches[0].id))
      .map(({subject,className,venue,periods})=>({subject,className,venue,periods,teachers:['teacher']}));
    days.push({date:day.date,week,lessons,staff:[{id:'teacher',name}]});
  }
  const slots = new Set();
  const distance = row => Math.abs(Date.parse(row.date)-Date.parse(date));
  for (const row of (source?.sources || [{date}]).sort((a,b)=>distance(a)-distance(b))) {
    const key = row.week + '/' + new Date(row.date).getUTCDay();
    if (slots.has(key)) continue;
    const day = row.date===date ? current : saved ? null : visibleDay(sql,row.date,headers).day;
    const imported = saved?.days.find(d=>d.date===row.date);
    const baseline = day?.staplerDate ? day.baseline || (admin && originalGrid(sql,row.date)) :
      day || (imported && {...imported,staff:people});
    if (baseline) add(baseline,row.week);
    if (baseline || row.date===date) slots.add(key);
  }
  return {days,active:current.staplerDate===date,week:source?.sources.find(row=>row.date===date)?.week};
}
