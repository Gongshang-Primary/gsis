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
  const json = JSON.stringify(projection(day));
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
  const data = noticeRoster(sql,date,date,true);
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
