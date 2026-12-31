import { isDeepStrictEqual as same } from 'node:util';
import { view } from '../server/suite-roster.mjs';
import { schedule } from '../public/suite-roster-policy.js';
import { readRoster, writeRoster, restoreInlineReports } from '../server/suite-roster-storage.mjs';

function check(condition) {
  if (!condition) throw Error();
}
const date = key => typeof key==='string' && /^20\d\d-\d\d-\d\d$/.test(key) &&
  new Date(key).toISOString().slice(0,10)===key;
const text = key => typeof key==='string' && key.length>0;
const unique = ids => ids.every(text) && new Set(ids).size===ids.length;
const byDay = (day,version) => JSON.stringify([day,version]);

// Each logical record has parts numbered consecutively from zero. Deleting a
// part, stranding a part after a header change or crossing dates must stop.
function chunks(rows, key) {
  const parts = new Map();
  for (const row of rows) {
    const id = key(row);
    if (!parts.has(id)) parts.set(id,[]);
    const list = parts.get(id);
    check(row.seq===list.length && text(row.content));
    list.push(row.content);
  }
  return new Map([...parts].map(([id,list])=>[id,JSON.parse(list.join(''))]));
}

function checkIndex(rows,data) {
  const parts = chunks(rows,r=>r.part);
  const index = parts.get('index');
  const expected = ['index'];
  for (const [prefix,keys] of [['day',index.days],['publish',index.published],
    ['run',index.runs],['snapshot',index.archive??[]]]) {
    check(unique(keys));
    for (const key of keys) {
      const id = prefix+'/'+key;
      expected.push(id);
      const record = parts.get(id);
      if (prefix==='day') check(date(key) && record.date===key);
      else if (prefix==='publish') check(date(key) && Array.isArray(record));
      else check(record.id===key && date(record.date));
    }
  }
  check(parts.size===expected.length && expected.every(id=>parts.has(id)));
  // Older manifests lack some or all lightweight projections.
  const {noticeIndex} = index;
  if (noticeIndex) {
    const history = data.archive || [];
    check(same(noticeIndex.latest,Object.fromEntries(history.map(({date,id,at})=>[date,{date,id,at}]))));
    check(same(noticeIndex.runs,data.runs.map(({date,at})=>({date,at}))));
    if (noticeIndex.archiveDates) check(same(noticeIndex.archiveDates,history.map(r=>r.date)));
    if (noticeIndex.absenceDates) check(same([...noticeIndex.absenceDates].sort(),
      index.days.filter(day=>data.days[day].absences.length).sort()));
  }
  return index;
}

function reports(table,data,index,revision,audit) {
  const entries = data.absenceCalendar || [];
  check(unique(entries.map(r=>r.id)));
  for (const r of entries) {
    check(text(r.email) && date(r.date));
    if (r.periods!==undefined) check(Array.isArray(r.periods) && r.periods.length>0 &&
      new Set(r.periods).size===r.periods.length && r.periods.every(p=>Number.isInteger(p) && p>=0 && p<=16));
  }
  const indexed = Object.hasOwn(index,'reportCount');
  const stored = table('roster_absence_rows');
  check(stored.length===(indexed?entries.length:0));
  check(stored.every((row,i)=>row.id===entries[i].id));
  const receipts = table('roster_report_receipts');
  const appliedRevisions = new Set([...audit.values()]
    .filter(row=>['Report absence','Edit report','Cancel report'].includes(row.action)).map(row=>row.revision));
  for (const row of receipts) {
    check(text(row.actor) && text(row.request) && row.revision>0 && row.revision<=revision);
    const applied = audit.get(row.revision);
    check(applied.actor===row.actor && appliedRevisions.delete(row.revision));
    const saved = JSON.parse(row.payload);
    const request = Array.isArray(saved) ? saved : JSON.parse(saved.payload);
    check(Array.isArray(request) && request.length===3 && Number.isSafeInteger(request[0]) &&
      request[0]>=0 && request[0]<row.revision && request[1] && typeof request[1]==='object');
    // The row may have been edited or cancelled since this response.
    if (!Array.isArray(saved)) check(Array.isArray(saved.expected) && unique(saved.expected.map(r=>r.id)));
  }
  check(!appliedRevisions.size);
  return {reports:entries.length,receipts:receipts.length,storage:indexed?'indexed':'inline'};
}

function timetable(grid) {
  const ids = grid.staff.map(person=>person.id);
  check(unique(ids));
  const staff = new Set(ids);
  for (const lesson of grid.lessons)
    check(Array.isArray(lesson.teachers) && lesson.teachers.length && lesson.teachers.every(id=>staff.has(id)));
  return staff;
}

function plans(table,data) {
  const baselines = chunks(table('roster_baseline_parts','id,seq'),r=>r.id);
  const saved = table('roster_baselines');
  check(baselines.size===saved.length);
  for (const row of saved) {
    const pattern = baselines.get(row.id);
    check(unique(pattern.staffIds) && unique(pattern.days.map(r=>r.date)));
    const staff = new Set(pattern.staffIds);
    for (const source of pattern.days) check(date(source.date) &&
      source.lessons.every(lesson=>lesson.teachers.every(id=>staff.has(id))));
    check(same(JSON.parse(row.sources),pattern.days.map(r=>({date:r.date,week:r.week,count:r.lessons.length}))));
  }

  const aliases = table('stapler_aliases');
  const versions = table('stapler_versions','day,version');
  const records = chunks(table('stapler_chunks','day,version,seq'),r=>byDay(r.day,r.version));
  check(records.size===versions.length);
  const confirmed = new Map();
  for (const {day,version,kind,source} of versions) {
    check(date(day) && Number.isSafeInteger(version) && version>=0);
    const plan = records.get(byDay(day,version));
    const staff = timetable(plan);
    // Early plans held their initial grid inside version 1 and kept a
    // separate alias directory. Reverting to that start still uses source 0.
    const legacy = records.get(byDay(day,1))?.baseline;
    if (version>0) check(records.has(byDay(day,version-1)) || (version===1 && Array.isArray(legacy)));
    if (source!=null) check(source<version && (records.has(byDay(day,source)) || (source===0 && Array.isArray(legacy))));
    if (plan.baseline) timetable({staff:plan.staff,lessons:plan.baseline});
    const members = plan.members ?? aliases.filter(r=>r.day===day).map(r=>({id:r.teacher,alias:r.alias}));
    check(unique(members.map(m=>m.id)) && unique(members.map(m=>m.alias)));
    const mapping = new Map(members.map(m=>[m.alias,m.id]));
    check([...staff].every(id=>mapping.has(id)));
    if (kind==='confirm') {
      check(plan.lessons.length>0);
      confirmed.set(byDay(day,version),plan.lessons.map(lesson=>({
        ...lesson,venue:lesson.venue??'',suspended:lesson.suspended===true,
        teachers:lesson.teachers.map(alias=>mapping.get(alias)),
      })));
    }
  }
  const active = new Map();
  for (const {day,version} of table('stapler_applied','day,version')) {
    check(confirmed.has(byDay(day,version)));
    active.set(day,confirmed.get(byDay(day,version)));
  }
  for (const [day,lessons] of active) check(data.days[day]?.staplerDate===day && same(data.days[day].lessons,lessons));
  for (const day of Object.values(data.days)) if (day.staplerDate) check(active.has(day.date) && day.staplerDate===day.date);
  return {baselines:saved.length,versions:versions.length,appliedDays:active.size};
}

function publications(table,data) {
  const history = data.archive || [];
  const saved = new Map(history.map((r,i)=>[r.id,{...r,i}]));
  const latest = new Map(history.map(r=>[r.date,r]));
  for (const record of history) check(Array.isArray(record.rows));
  check(latest.size===Object.keys(data.published).length);
  for (const [day,rows] of Object.entries(data.published)) check(same(rows,latest.get(day)?.rows));
  for (const [day,visible] of Object.entries(data.visibility || {})) check(latest.has(day) && typeof visible==='boolean');
  for (const row of table('roster_visible_prior')) {
    const current = saved.get(row.publication);
    check(current.date===row.day);
    if (row.prior) check(saved.get(row.prior).date===row.day && saved.get(row.prior).i<current.i);
  }
  for (const row of table('roster_duty_basis')) {
    const current = saved.get(row.publication);
    check(current.date===row.day);
    for (const [staff,origin] of JSON.parse(row.origins))
      check(text(staff) && saved.get(origin.id).date===row.day && saved.get(origin.id).i<=current.i);
  }
  for (const row of table('roster_directions')) check(saved.has(row.publication) && Array.isArray(JSON.parse(row.rules)));
  for (const row of table('wa_ack')) check(saved.has(row.publication) && text(row.staff));
  for (const row of table('roster_logs')) check(saved.has(row.id) && JSON.parse(row.detail));
  for (const row of table('roster_edits')) check(date(row.date) && JSON.parse(row.detail));
  for (const row of table('roster_daily_settings')) check(JSON.parse(row.content));
  for (const row of table('roster_daily_activity'))
    check(date(row.day) && (!row.publication || saved.get(row.publication).date===row.day));
  for (const row of table('roster_daily_originals')) {
    const content = JSON.parse(row.content);
    check(saved.get(row.publication).date===row.day && content.date===row.day && content.publication===row.publication);
    check([0,1].includes(row.visible) && !(row.visible && content.staged));
  }
  const projected = chunks(table('roster_public_timetables','publication,seq'),row=>{
    check(saved.get(row.publication).date===row.date);
    return row.publication;
  });
  for (const [id,day] of projected) {
    check(saved.get(id).date===day.date);
    timetable(day);
  }
  const visible = [...latest.keys()].filter(day=>data.visibility?.[day]===true).length;
  return {publications:history.length,visibleDays:visible,hiddenDays:latest.size-visible,
    archivedTimetables:projected.size,publicationsWithoutTimetable:history.length-projected.size};
}

function ordinaryView(sql,data) {
  // A probe with no grants must see only the public columns on visible
  // dates. Scope both the SQL projection and the response projection.
  const probe = {role:'user',email:'rehearsal@example.invalid'};
  const ordinary = view(readRoster(sql,probe),probe);
  const expected = Object.keys(data.published).filter(day=>data.visibility?.[day]===true);
  check(same(Object.keys(ordinary.published).sort(),expected.sort()));
  for (const [day,rows] of Object.entries(ordinary.published)) {
    check(rows.length===data.published[day].length);
    check(rows.every(row=>Object.keys(row).every(key=>['id','period','className','subject','venue','cover'].includes(key))));
  }
  check(!ordinary.days && !ordinary.archive && !ordinary.runs && !ordinary.absenceCalendar);
}

export function verifyRestore(db,progress) {
  progress('audit and role history');
  const names = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row=>row.name));
  const table = (name,order='rowid') => names.has(name) ? db.prepare('SELECT * FROM '+name+' ORDER BY '+order).all() : [];
  const sql = {exec:(q,...args)=>db.prepare(q).all(...args)};
  const [document] = table('suite_documents');
  const revision = document.revision;
  check(Number.isSafeInteger(revision) && revision>=0 && same(JSON.parse(document.data),{}));
  const audit = table('suite_history','revision');
  check(audit.length===revision && audit.every((row,i)=>row.revision===i+1));
  const members = table('module_members');
  check(members.filter(row=>row.role==='admin').length>=2 &&
    members.every(row=>text(row.email) && ['admin','power','user'].includes(row.role)));

  db.exec('SAVEPOINT reader');
  progress('stored records and manifest');
  const data = readRoster(sql);
  const index = checkIndex(table('suite_roster_data','part,seq'),data);
  progress('day assignments');
  const days = Object.values(data.days);
  const assignments = days.reduce((n,day)=>n+schedule(day).assignments.length,0);
  progress('report identities and receipts');
  const reportState = reports(table,data,index,revision,new Map(audit.map(r=>[r.revision,r])));
  progress('publications and staff visibility');
  const publicationState = publications(table,data);
  ordinaryView(sql,data);
  progress('baseline and STAPLER history');
  const summary = {
    revision,days:days.length,assignments,runs:data.runs.length,
    ...reportState,...publicationState,...plans(table,data),
  };
  // An old reader would silently miss indexed rows. Rehearse the actual
  // conversion under a rollback, then a normal current reader save and read.
  progress('inline conversion and current reader');
  const converted = restoreInlineReports(sql);
  if (summary.storage==='indexed') check(converted===summary.reports);
  check(same(readRoster(sql),data));
  writeRoster(sql,data);
  check(same(readRoster(sql),data));
  db.exec('ROLLBACK TO reader; RELEASE reader');
  return {...summary,inlineRehearsal:converted??0,currentRoundTrip:true};
}
