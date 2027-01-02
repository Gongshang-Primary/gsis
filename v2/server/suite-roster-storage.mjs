import { configuredSchoolDay } from './suite-roster-days.mjs';
import { indexedCalendar, persistCalendar } from './roster-report-store.mjs';
// Cloudflare SQLite limits individual records. Keep each date, publication and run
// independent so appending a day never shifts historical rows. The caller's
// storage.transactionSync covers revision checks, chunks, manifest and audit.
const step = 128 * 1024;
function setup(sql) {
  if (sql.readOnly) return;
  sql.exec(
    'CREATE TABLE IF NOT EXISTS suite_roster_data (part TEXT NOT NULL, seq INTEGER NOT NULL, content TEXT NOT NULL, PRIMARY KEY(part,seq))',
  );
}
function readChunks(sql, records, names) {
  const where = names ? ' WHERE part IN (' + names.map(() => '?').join(',') + ')' : '';
  for (const { part, seq, content } of sql.exec(
    'SELECT part,seq,content FROM suite_roster_data' + where + ' ORDER BY part,seq', ...(names || []),
  )) {
    if (!records.has(part)) records.set(part, []);
    const row = records.get(part);
    if (row.length !== seq) throw Error('Missing Roster chunk.');
    row.push(content);
  }
}
// Changing bell times only needs the current rules. Keep historical records
// and private absence details out of the notification settings path.
export function absenceTypeSettings(sql) {
  setup(sql);
  const records=new Map();
  readChunks(sql,records,['index']);
  const index=records.get('index');
  return index ? JSON.parse(index.join('')).other?.absenceTypes || [] : [];
}
function stored(sql) {
  setup(sql);
  const records = new Map();
  readChunks(sql, records);
  return records;
}
// Older applied days have no source marker. Recover it from the application
// log only, never from draft versions, a copied date or a suspended lesson.
function appliedDates(sql, days) {
  if (!Object.keys(days).length ||
    ![...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='stapler_applied'")].length) return;
  for (const {day} of sql.exec('SELECT DISTINCT day FROM stapler_applied')) {
    if (Object.hasOwn(days, day)) days[day].staplerDate = day;
  }
}
// Reuse raw chunks only in the same synchronous transaction, never across requests.
const originals = new WeakMap();
export function readRoster(sql, reader = null) {
  const scoped = reader && reader.role !== 'admin';
  const records = scoped ? new Map() : stored(sql);
  if (scoped) {
    setup(sql);
    readChunks(sql, records, ['index']);
  }
  if (!records.size) return {};
  function get(key) {
    const row = records.get(key);
    if (!row) throw Error('Incomplete Roster storage.');
    return JSON.parse(row.join(''));
  }
  const index = get('index');
  const { noticeIndex, other } = index;
  let { days, published, runs, archive } = index;
  if (scoped) {
    // This is an I/O projection, not a grant. The normal permission checks
    // still apply to every result. Older manifests must not hide any evidence.
    const duty = (date) => other.onDuty?.[date]?.includes(reader.email);
    const visible = (date) => other.visibility?.[date] === true;
    const officer = Object.keys(other.onDuty || {}).some(duty);
    if (reader.role === 'user' && Array.isArray(noticeIndex?.absenceDates)) {
      // Staff need their timetable releases, peer requests and instructions
      // even when those dates are not assigned to them as duty officers.
      const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
      const dates = new Set(noticeIndex.absenceDates.filter((date) => date >= today));
      for (const r of other.exchange?.requests || []) if (r.date >= today) dates.add(r.date);
      // Published instructions can still refer to past lessons.
      for (const n of other.exchange?.notes || []) if (visible(n.date)) dates.add(n.date);
      days = days.filter((date) => dates.has(date) || duty(date));
    }
    // Managers need all timetable dates for missing duty warnings. Any duty
    // officer also needs hidden publication dates as "unknown" in weekly R.
    if (!officer && reader.role === 'user') published = published.filter(visible);
    if (archive && noticeIndex?.archiveDates?.length === archive.length)
      archive = archive.filter((id, i) => visible(noticeIndex.archiveDates[i]) || duty(noticeIndex.archiveDates[i]));
    if (!officer) runs = [];
    else if (noticeIndex?.runs?.length === runs.length)
      runs = runs.filter((id, i) => duty(noticeIndex.runs[i].date));
    const parts = [
      ...days.map((date) => 'day/' + date),
      ...published.map((date) => 'publish/' + date),
      ...runs.map((id) => 'run/' + id),
      ...(archive || []).map((id) => 'snapshot/' + id),
    ];
    // Keep each indexed lookup within the Worker SQL bind limit.
    for (let i = 0; i < parts.length; i += 80) readChunks(sql, records, parts.slice(i, i + 80));
  }
  const reports = indexedCalendar(sql,index,reader);
  const result = {
    ...other,
    ...(reports ? {absenceCalendar:reports} : {}),
    ...(archive ? { archive: archive.map((id) => get('snapshot/' + id)) } : {}),
    days: Object.fromEntries(days.map((date) => [date, get('day/' + date)])),
    published: Object.fromEntries(published.map((date) => [date, get('publish/' + date)])),
    runs: runs.map((id) => get('run/' + id)),
  };
  appliedDates(sql, result.days);
  if (!scoped) originals.set(result, records);
  return result;
}
function writer(sql, records) {
  return (part, value) => {
    const text = JSON.stringify(value);
    if (typeof text !== 'string') throw Error('Invalid Roster record.');
    const old = records.get(part) || [];
    records.delete(part);
    let seq = 0;
    for (let from = 0; from < text.length;) {
      let to = Math.min(from + step, text.length);
      if (to < text.length && /[\ud800-\udbff]/.test(text[to - 1])) to--;
      const chunk = text.slice(from, to);
      if (old[seq] !== chunk)
        sql.exec(
          'INSERT OR REPLACE INTO suite_roster_data(part,seq,content) VALUES (?,?,?)',
          part,
          seq,
          chunk,
        );
      from = to;
      seq++;
    }
    if (old.length > seq) sql.exec('DELETE FROM suite_roster_data WHERE part=? AND seq>=?', part, seq);
  };
}

const suspended = (day,date) => day.staplerDate===date || day.lessons?.some(l=>l.suspended===true);
const planningStaff = day => day.staff?.some(p=>p.group!=='Daily ad hoc');

export function writeRoster(sql, data, source = null) {
  const records = originals.get(source) || stored(sql);
  if (source) originals.delete(source);
  const write = writer(sql, records);
  const { days = {}, published = {}, runs = [], archive, ...other } = data;
  const ids = runs.map((r) => r.id);
  const publications = archive?.map((r) => r.id);
  if (publications && new Set(publications).size !== publications.length)
    throw Error('Duplicate publication identifiers.');
  if (new Set(ids).size !== ids.length) throw Error('Duplicate run identifiers.');
  for (const [date, day] of Object.entries(days)) write('day/' + date, day);
  for (const [date, value] of Object.entries(published)) write('publish/' + date, value);
  for (const r of runs) write('run/' + r.id, r);
  for (const row of archive || []) write('snapshot/' + row.id, row);
  const prior = records.has('index') ? JSON.parse(records.get('index').join('')) : {};
  const { absenceCalendar, ...metadata } = other;
  const index = {
    ...(Object.hasOwn(prior,'reportCount') ? {reportCount:prior.reportCount} : {}),
    days: Object.keys(days),
    published: Object.keys(published),
    runs: ids,
    archive: publications,
    noticeIndex: {
      suspendedDates: Object.keys(days).filter(date => suspended(days[date],date)),
      planningStaffDates: Object.keys(days).filter(date => planningStaff(days[date])),
      schoolDates: Object.keys(days).filter(date => configuredSchoolDay(days[date])),
      absenceDates: Object.keys(days).filter((date) => days[date].absences?.length),
      archiveDates: (archive || []).map((r) => r.date),
      latest: Object.fromEntries((archive || []).map(({ date, id, at }) => [date, { date, id, at }])),
      runs: runs.map(({ date, at }) => ({ date, at })),
    },
    other:metadata,
  };
  persistCalendar(sql,index,absenceCalendar);
  write('index',index);
  for (const part of records.keys()) {
    if (part.startsWith('snapshot/')) throw Error('Cannot remove publication history.');
    if (part.startsWith('run/')) throw Error('Cannot remove saved auto relief reports.');
    sql.exec('DELETE FROM suite_roster_data WHERE part=?', part);
  }
}

// Read exactly one immutable publication for Daily Notify. Never assume that
// the preceding archive entry was visible to teachers.
export function visiblePredecessor(sql,date,publication) {
  const [edge] = sql.exec('SELECT prior FROM roster_visible_prior WHERE publication=? AND day=?', publication, date);
  if (!edge) return undefined;
  if (!edge.prior) return [];
  return publicationRows(sql,date,edge.prior);
}

export function publicationRows(sql,date,id) {
  return publicationSnapshot(sql,date,id).rows;
}

export function publicationSnapshot(sql,date,id) {
  const rows = new Map(), key = 'snapshot/' + id;
  readChunks(sql, rows, [key]);
  const prior = JSON.parse(rows.get(key)?.join('') || 'null');
  if (prior?.id !== id || prior.date !== date || !Array.isArray(prior.rows))
    throw Error('Check the previous visible publication before messaging.');
  return prior;
}

// Alarms only need the current day, the next configured day and publication identity.
// Read older manifests normally until their next save writes the lightweight index.
export function noticeRoster(sql, from, until, headersOnly = false) {
  setup(sql);
  function part(name) {
    const rows = [...sql.exec('SELECT content FROM suite_roster_data WHERE part=? ORDER BY seq', name)];
    return rows.length ? JSON.parse(rows.map((r) => r.content).join('')) : null;
  }
  const index = part('index');
  if (!index) return {};
  if (!index.noticeIndex) return readRoster(sql);
  const { latest, runs } = index.noticeIndex;
  const data = {
    visibility: index.other.visibility,
    customInstructions: index.other.customInstructions,
    ...(index.other.exchange ? {exchange: index.other.exchange} : {}),
    onDuty: index.other.onDuty,
    archive: Object.values(latest),
    runs,
    days: {},
    published: {},
  };
  if (headersOnly) return data;
  const next = index.days.filter((d) => d > from && d <= until).sort()[0];
  for (const date of [from, next]) {
    if (!date || !index.days.includes(date)) continue;
    data.days[date] = part('day/' + date);
    if (index.published.includes(date)) data.published[date] = part('publish/' + date);
  }
  appliedDates(sql, data.days);
  return data;
}

// A daily alarm must not load or reserialise the school's historical reports.
// The caller holds the same transaction as the revision and audit updates.
export function appendDraft(sql, day, report, exchange) {
  const key = 'day/' + day.date;
  const parts = new Map([['index', []], [key, []]]);
  for (const { part, content, seq } of sql.exec(
    "SELECT part,content,seq FROM suite_roster_data WHERE part IN ('index',?) ORDER BY part,seq", key,
  )) {
    const chunks = parts.get(part);
    if (chunks.length !== seq) throw Error('Missing Roster chunk.');
    chunks.push(content);
  }
  const index = JSON.parse(parts.get('index').join(''));
  if (index.runs.includes(report.id) || !index.days.includes(day.date) || day.date !== report.date)
    throw Error('Invalid scheduled draft.');
  if (!index.noticeIndex) {
    const data = readRoster(sql);
    data.days[day.date] = day;
    if (exchange) data.exchange=exchange;
    data.runs.push(report);
    return writeRoster(sql, data);
  }
  if (exchange) index.other.exchange=exchange;
  index.runs.push(report.id);
  index.noticeIndex.runs.push({ date: report.date, at: report.at });
  if (index.noticeIndex.absenceDates) {
    const dates = new Set(index.noticeIndex.absenceDates);
    if (day.absences?.length) dates.add(day.date);
    else dates.delete(day.date);
    index.noticeIndex.absenceDates = [...dates];
  }
  const write = writer(sql, parts);
  write(key, day);
  write('run/' + report.id, report);
  write('index', index);
}

// The manifest describes the report format. Reading it alone does not scan
// old reports. A scoped reader can only commit its own reviewed rows.
function manifest(sql) {
  setup(sql);
  const records = new Map();
  readChunks(sql,records,['index']);
  const index = records.has('index') ? JSON.parse(records.get('index').join('')) : {
    days: [], published: [], runs: [], noticeIndex: {latest:{},runs:[]}, other: {},
  };
  return {index,write:writer(sql,records)};
}

// Use only current, visible release headers. A legacy manifest without
// account-bound snapshots cannot establish a personal charge or opening.
export function quotaPublications(sql) {
  const {index} = manifest(sql);
  const {visibility,quotaSettings} = index.other;
  const latest = index.noticeIndex?.latest || {};
  const publications = index.published.filter(d => visibility?.[d] === true && latest[d]?.date === d)
    .map(d => latest[d]);
  return {quotaSettings,publications};
}

// List planning dates without loading reports, lessons, or saved plan contents.
// Older manifests need a bounded read of the relevant days until the next save.
export function staplerIndex(sql,user) {
  const {index} = manifest(sql);
  const onDuty=index.other.onDuty || {};
  const {suspendedDates,planningStaffDates}=index.noticeIndex || {};
  if (Array.isArray(suspendedDates) && Array.isArray(planningStaffDates))
    return {onDuty,suspendedDates,planningStaffDates};
  const result={onDuty,suspendedDates:[],planningStaffDates:[]};
  const requests=new Set([...sql.exec(
    "SELECT day FROM stapler_requests WHERE email=? AND status='approved'",user.email)].map(r=>r.day));
  for (const date of index.days) {
    if (user.role!=='admin' && !onDuty[date]?.includes(user.email) && !requests.has(date)) continue;
    const parts=new Map(), key='day/'+date;
    readChunks(sql,parts,[key]);
    const day=JSON.parse(parts.get(key).join(''));
    if (suspended(day,date)) result.suspendedDates.push(date);
    if (planningStaff(day)) result.planningStaffDates.push(date);
  }
  return result;
}

// Confirming a report only appends a timetable absence to the selected draft.
// Keep the complete manifest private. In particular, never pass this partial
// calendar to writeRoster, which would remove every other date.
export function confirmationDay(sql,date) {
  const {index,write} = manifest(sql);
  const dates = index.noticeIndex?.absenceDates;
  // Fall back to the full reader for older manifests without a date index.
  if (!Array.isArray(dates) || !index.noticeIndex.latest || !index.days.includes(date)) return null;
  const key = 'day/' + date, publication = 'publish/' + date;
  const published = index.published.includes(date);
  const records = new Map();
  readChunks(sql,records,published ? [key,publication] : [key]);
  const load = part => {
    if (!records.has(part)) throw Error('Incomplete Roster storage.');
    return JSON.parse(records.get(part).join(''));
  };
  const days = { [date]:load(key) };
  if (days[date]?.date !== date) throw Error('Check the Roster date.');
  appliedDates(sql,days);
  const latest = index.noticeIndex.latest[date];
  const absenceCalendar = indexedCalendar(sql,index,null,date) ??
    (index.other.absenceCalendar || []).filter(row => row.date === date);
  return {
    date,
    data: {
      ...index.other,
      absenceCalendar,
      days,
      published: published ? { [date]:load(publication) } : {},
      // The notification link needs the current publication identity only.
      archive: latest ? [latest] : [],
    },
    saveAssignments(day,exchange) {
      if (day?.date!==date) throw Error('Invalid Roster date.');
      writer(sql,records)(key,day);
      if (exchange && exchange!==index.other.exchange) {
        index.other.exchange=exchange;
        write('index',index);
      }
    },
    save(day,exchange) {
      if (day?.date !== date || !day.absences?.length) throw Error('Invalid Roster confirmation.');
      writer(sql,records)(key,day);
      const added=!dates.includes(date);
      if (added) dates.push(date);
      if (exchange) index.other.exchange=exchange;
      if (added || exchange) write('index',index);
    },
  };
}

// Candidate checks require every report on the selected date, even when
// the requesting teacher can only view their own reports. Keep this private.
export function datedReports(sql) {
  const {index} = manifest(sql);
  const cache = new Map();
  return date => {
    if (!cache.has(date)) cache.set(date, indexedCalendar(sql,index,null,date) ??
      (index.other.absenceCalendar || []).filter(row => row.date === date));
    return cache.get(date);
  };
}

export function reportIndex(sql,reader=null) {
  const {index,write} = manifest(sql);
  let rows;
  return {
    data:{
      ...index.other,
      get absenceCalendar() {
        return rows ??= indexedCalendar(sql,index,reader) ?? index.other.absenceCalendar ?? [];
      },
    },
    publishedDates: index.published,
    review(from,until=from) {
      const allowed=date=>reader.role==='admin' || index.other.onDuty?.[date]?.includes(reader.email);
      const selected=date=>from<=date && date<=until;
      const days=index.days.filter(date=>selected(date) && allowed(date));
      const published=index.published.filter(date=>selected(date) && (allowed(date) || index.other.visibility?.[date]===true));
      const parts=[...days.map(date=>'day/'+date),...published.map(date=>'publish/'+date)];
      const records=new Map();
      // Stay within the SQLite parameter limit while reading all requested dates.
      for(let i=0;i<parts.length;i+=80)readChunks(sql,records,parts.slice(i,i+80));
      function dated(dates,prefix) {
        return Object.fromEntries(dates.map(date=>{
          const rows=records.get(prefix+date);
          if(!rows)throw Error('Incomplete Roster storage.');
          return [date,JSON.parse(rows.join(''))];
        }));
      }
      const drafts=dated(days,'day/');
      appliedDates(sql,drafts);
      const archive=index.noticeIndex?.latest ? Object.values(index.noticeIndex.latest) : readRoster(sql).archive;
      return {days:drafts,published:dated(published,'publish/'),archive,onDuty:index.other.onDuty,
        visibility:index.other.visibility,exchange:index.other.exchange};
    },
    // A lineup still needs every missing duty date. Older manifests retain
    // the original dashboard behaviour until the next complete write.
    get schoolDates() {
      if (Array.isArray(index.noticeIndex?.schoolDates)) return index.noticeIndex.schoolDates;
      if (!index.days.length) return [];
      return Object.entries(readRoster(sql).days).filter(([,day])=>configuredSchoolDay(day)).map(([date])=>date);
    },
    save(next) {
      persistCalendar(sql,index,next,reader,rows);
      write('index',index);
    },
  };
}

// Maintenance only. Freeze writes, back up and run in transactionSync before
// returning to a Worker that only understands the old inline manifest.
export function restoreInlineReports(sql) {
  const {index,write} = manifest(sql);
  const rows = indexedCalendar(sql,index);
  if (!rows) return;
  index.other.absenceCalendar = rows;
  delete index.reportCount;
  write('index',index);
  const restored = manifest(sql).index.other.absenceCalendar;
  if (JSON.stringify(restored) !== JSON.stringify(rows)) throw Error('Absence restore verification failed.');
  sql.exec('DELETE FROM roster_absence_rows');
  return rows.length;
}
