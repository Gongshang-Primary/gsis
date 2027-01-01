import { checkOpeningRecord } from '../server/roster-opening-ledger.mjs';
import {validateSavedPattern} from '../server/roster-source-evidence.mjs';
import {appliedBreaks} from '../server/stapler-recess.mjs';
import {validClasses} from '../public/stapler-classes.js';
import { isDeepStrictEqual as same } from 'node:util';
import { view } from '../server/suite-roster.mjs';
import { guardDutyPeriods, periodDates } from '../public/roster-duty-periods.js';
import { baselineDates, buildBaselines } from '../public/roster-import.js';
import { schedule } from '../public/suite-roster-policy.js';
import { readRoster, writeRoster, restoreInlineReports } from '../server/suite-roster-storage.mjs';
import { applicationSetupIssue, operationalLessons, validatedStaplerLessons } from '../server/roster-stapler.mjs';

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

// A cancelled report or released absence can still have private audit rows.
// Compare them with the receipt at the time of the change. Earlier backups
// may have no link tables.
function reportLinks(table,data,revisions) {
  const account=value=>typeof value==='string' && value===value.toLowerCase() && /^[^@\s]+@gsps\.edu\.sg$/.test(value);
  const lesson=(r,p)=>r?.plan?.find(item=>item.period===p);
  const valid=p=>Number.isInteger(p) && p>=0 && p<=16;
  for (const {report,period,revision,editor,action} of table('roster_instruction_versions')) {
    const receipt=revisions.get(revision);
    check(valid(period) && receipt && receipt.actor===editor);
    const before=lesson(receipt.before.get(report),period);
    const after=lesson(receipt.after.get(report),period);
    check(before?.text || after?.text);
    check(action===(after?.text ? before?.text ? 'revised' : 'added' : 'cleared'));
  }
  for (const {report,period,revision,detail} of table('roster_arrangement_links')) {
    const row=revisions.get(revision)?.after.get(report);
    const item=lesson(row,period);
    const link=JSON.parse(detail);
    check(valid(period) && item && link.date===row.date && date(link.date) &&
      account(link.owner) && link.owner===row.email && text(link.teacher) && text(link.source));
    check(link.recipient===item.staffId && (item.staffId ?
      account(link.email) || (item.combine && link.email===null) : link.email===undefined));
    if (link.shared!==undefined)
      check(Array.isArray(link.shared) && link.shared.length>1 && unique(link.shared));
  }
  const staffByDate=new Map();
  for (const {date:day,id,staff,email} of table('roster_absence_accounts')) {
    check(date(day) && text(id) && text(staff) && (email==='' || account(email)));
    if (!staffByDate.has(day)) staffByDate.set(day,
      new Map((data.days?.[day]?.absences || []).map(row=>[row.id,row.staff])));
    const current=staffByDate.get(day);
    if (current.has(id)) check(current.get(id)===staff);
  }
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
  const revisions = new Map();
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
    if (!Array.isArray(saved)) {
      check(Array.isArray(saved.expected) && unique(saved.expected.map(r=>r.id)));
      const indexRows=rows=>new Map(rows.map(r=>[r.id,r]));
      const before=request[2];
      revisions.set(row.revision,{actor:row.actor,after:indexRows(saved.expected),
        before:indexRows(Array.isArray(before)?before:before?[before]:[])});
    }
  }
  check(!appliedRevisions.size);
  reportLinks(table,data,revisions);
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
  const patterns=chunks(table('roster_baseline_patterns','id,seq'),r=>r.id);
  check([...patterns.keys()].every(id=>baselines.has(id)));
  const saved = table('roster_baselines');
  check(baselines.size===saved.length);
  for (const row of saved) {
    const {staffIds,days,weekParity} = baselines.get(row.id);
    validateSavedPattern(row.id,baselines.get(row.id),patterns.get(row.id));
    check(unique(staffIds) && days.length && unique(days.map(r=>r.date)));
    check(same(JSON.parse(row.sources),days.map(r=>({date:r.date,week:r.week,count:r.lessons.length}))));
    // Saved patterns retain dates, not the original closure list. Reconstruct
    // skipped weekdays using the original first week, even if it was all skipped.
    const span = baselineDates(row.start,row.finish,row.week,12,weekParity);
    const included = new Set(days.map(d=>d.date));
    const skipped = span.map(d=>d.date).filter(day=>!included.has(day));
    if (span.length===1) check(days.length===1 && !skipped.length && days[0].week===row.week);
    const input = span.length===1 ? {...days[0],staffIds} :
      {date:row.start,through:row.finish,week:row.week,weekParity,staffIds,days,skipped};
    // Validate the saved lessons against their historical IDs in memory.
    // No current profiles, roles or operational timetable are required.
    buildBaselines(input,staffIds.map((id,i)=>({id,name:'Teacher '+i,employment:'Full time'})));
  }

  const originals=new Set([...baselines.values()].flatMap(plan=>plan.days.map(day=>day.date)));
  const batches=new Map();
  for (const row of table('roster_baseline_reuse','date')) {
    const original=baselines.get(row.id)?.days.find(day=>day.date===row.source);
    check(original && text(row.batch) && date(row.date) && data.days[row.date] && !originals.has(row.date) &&
      new Date(row.date).getUTCDay()===new Date(row.source).getUTCDay());
    const batch=batches.get(row.batch) || {id:row.id,dates:[]};
    batch.dates.push(row.date);
    check(row.id===batch.id && batch.dates.length<=10);
    baselineDates(batch.dates[0],row.date,'single',2);
    batches.set(row.batch,batch);
  }

  const revisions=new Map();
  for (const row of table('roster_baseline_versions','id,revision')) {
    const source=baselines.get(row.id);
    // Legacy imports first gain metadata at revision 1 on their first edit.
    check(source && row.teachers===source.staffIds.length && [0,1].includes(row.pruned) &&
      date(row.start) && date(row.finish) && row.start<=row.finish &&
      text(row.name) && row.name.length<=160 && text(row.actor) && Number.isSafeInteger(row.at));
    check(revisions.has(row.id) ? row.revision===revisions.get(row.id)+1 : [0,1].includes(row.revision));
    revisions.set(row.id,row.revision);
  }

  const requests=new Set(table('stapler_requests').map(row=>row.id));
  for (const row of table('stapler_comments')) {
    check(requests.has(row.request) && ['approved','rejected','revoked'].includes(row.status) &&
      text(row.comment) && row.comment.length<=500 && !/[\x00-\x1F]/.test(row.comment));
  }
  const aliases = table('stapler_aliases');
  const versions = table('stapler_versions','day,version');
  const records = chunks(table('stapler_chunks','day,version,seq'),r=>byDay(r.day,r.version));
  check(records.size===versions.length);
  const savedDays=new Set(versions.map(r=>r.day));
  for(const row of table('stapler_names')) {
    check(savedDays.has(row.day) && text(row.name) && row.name.length<=100 &&
      text(row.actor) && Number.isSafeInteger(row.at));
  }
  const confirmed = new Map();
  for (const {day,version,kind,source} of versions) {
    check(date(day) && Number.isSafeInteger(version) && version>=0);
    const plan = records.get(byDay(day,version));
    if (plan.customClasses!==undefined) check(validClasses(plan.customClasses));
    // Validate planning cards before excluding them from the applied grid.
    // Earlier plans without cards keep the original recovery checks.
    const hasCards=plan.lessons.some(row=>'pit' in row || 'mat' in row || 'recess' in row ||
      'defaultPeriods' in row || 'coverFor' in row);
    const timed='starts' in plan || 'ends' in plan || 'endOfDayMinutes' in plan;
    const lessons=hasCards || timed ?
      operationalLessons(validatedStaplerLessons(day,plan.staff,plan.lessons,plan)) : plan.lessons;
    const staff = timetable({staff:plan.staff,lessons});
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
      check(lessons.length>0);
      confirmed.set(byDay(day,version),lessons.map(lesson=>({
        ...lesson,venue:lesson.venue??'',suspended:lesson.suspended===true,
        teachers:lesson.teachers.map(alias=>mapping.get(alias)),
      })));
    }
  }
  const appliedVersions = new Map();
  const active = new Map();
  for (const {day,version} of table('stapler_applied','day,version')) {
    check(confirmed.has(byDay(day,version)));
    check(!applicationSetupIssue(records.get(byDay(day,version))));
    appliedVersions.set(day,version);
    active.set(day,confirmed.get(byDay(day,version)));
  }
  for (const [day,lessons] of active) check(data.days[day]?.staplerDate===day && same(data.days[day].lessons,lessons));
  for (const day of Object.values(data.days)) {
    if (day.staplerDate) check(active.has(day.date) && day.staplerDate===day.date);
    if (day.appliedRecess!==undefined) {
      const version=appliedVersions.get(day.date);
      check(version && same(day.appliedRecess,appliedBreaks(day,records.get(byDay(day.date,version)),version)));
    }
  }
  return {baselines:saved.length,versions:versions.length,appliedDays:active.size};
}

const uuid = value => typeof value==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
const school = value => typeof value==='string' && /^[a-z0-9][a-z0-9._-]{0,63}@gsps\.edu\.sg$/.test(value) &&
  !value.includes('..') && !value.includes('.@');

// A saved duty period owns its selected dates only. Standalone dates and
// older schedules need no matching period, but linked dates must agree.
function dutyPeriods(data) {
  if (!Object.hasOwn(data,'dutyPeriods')) return;
  const rows=data.dutyPeriods;
  check(Array.isArray(rows) && unique(rows.map(row=>row.id)));
  const owners=new Set();
  for (const row of rows) {
    const {id,from,to,emails,weekdays,exclude}=row;
    check(uuid(id) && date(from) && date(to) && typeof weekdays==='boolean' &&
      typeof exclude==='string' && exclude.length<=6000 && /^[0-9,\s-]*$/.test(exclude));
    check(Array.isArray(emails) && emails.length>=1 && emails.length<=200 &&
      unique(emails) && emails.every(school));
    for (const day of periodDates(row)) {
      check(!owners.has(day));
      owners.add(day);
    }
  }
  guardDutyPeriods({onDuty:data.onDuty},data);
}

// These are single-use receipts, never executable mail jobs. Keep the
// original day and claim together even if a later publication is hidden.
function dailyMail(table) {
  for (const row of table('roster_daily_settings')) {
    const settings = JSON.parse(row.content);
    check(settings && (row.scope==='school' || date(row.scope)));
    if (settings.automatic === undefined || settings.automatic === false) continue;
    const {recipients,time,subject} = settings;
    check(settings.automatic===true && school(settings.authorisedBy) && uuid(settings.version));
    check(typeof time==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) &&
      text(subject) && subject.trim() && subject.length<=180 &&
      !/[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(subject));
    check(Array.isArray(recipients) && recipients.length>=1 && recipients.length<=49 &&
      unique(recipients.map(r=>r.id)) && unique(recipients.map(r=>r.email)) &&
      recipients.every(r=>school(r.email)));
  }
  const originals = new Map(table('roster_daily_originals').filter(r=>r.visible===1).map(r=>[r.day,r.publication]));
  const receipts = new Map(table('roster_daily_mail').map(r=>[r.day,r]));
  const claims = new Set(), outcomes = new Set();
  for (const event of table('roster_daily_activity')) {
    if (!event.action?.startsWith('Mail ')) continue;
    const row = receipts.get(event.day);
    check(row && row.publication===event.publication && event.version===row.version && event.people===row.people);
    check(Number.isSafeInteger(event.at) && event.at>0 && event.at<=row.at);
    if (event.action==='Mail claimed') {
      check(!claims.has(row.day) && new Date(event.at+28800000).toISOString().slice(0,10)===row.day);
      claims.add(row.day);
    } else {
      check(!outcomes.has(row.day) && event.action==='Mail '+row.status && event.at===row.at);
      outcomes.add(row.day);
    }
  }
  for (const row of receipts.values()) {
    check(uuid(row.id) && uuid(row.version) && originals.get(row.day)===row.publication &&
      Number.isSafeInteger(row.people) && row.people>=1 && row.people<=49 &&
      Number.isSafeInteger(row.at) && ['claimed','accepted','blocked','uncertain'].includes(row.status));
    check(claims.has(row.day) && outcomes.has(row.day)===(row.status!=='claimed'));
  }
}

function personalLinks(table,projected) {
  // Links refer to the frozen publication, never the current Contacts list.
  // A teacher can have no lessons or appear in just one of the two grids.
  const assigned=new Set();
  function claim(publication,field,value) {
    const key=JSON.stringify([publication,field,value]);
    check(!assigned.has(key));
    assigned.add(key);
  }
  for (const {publication,staff,email,detail} of table('roster_personal_links')) {
    const day=projected.get(publication), link=JSON.parse(detail);
    check(day && text(staff) && text(email) && email===email.toLowerCase() && /^[^@\s]+@gsps\.edu\.sg$/.test(email));
    claim(publication,'email',email);
    // Older published Roster dates can contain P17 to P39 even though new
    // STAPLER plans are limited to the configured P0 to P16 timetable.
    check(link && Object.keys(link).every(k=>['alias','baseline','absent','openingR'].includes(k)) &&
      (!Object.hasOwn(link,'openingR') || (Number.isFinite(link.openingR) && link.openingR>=0 && link.openingR<=100)) &&
      Array.isArray(link.absent) && new Set(link.absent).size===link.absent.length &&
      link.absent.every(n=>Number.isInteger(n) && n>=0 && n<40));
    for (const [field,grid] of [['alias',day],['baseline',day.baseline]]) {
      if (!Object.hasOwn(link,field)) continue;
      const id=link[field];
      check(text(id) && grid?.date===day.date && grid.staff.some(person=>person.id===id));
      claim(publication,field,id);
    }
  }
}

function openingReceipts(table,audit) {
  const prefix='Reviewed opening balances · ';
  const expected=new Map();
  for (const row of audit) if (row.action?.startsWith(prefix))
    expected.set(row.revision,{actor:row.actor,dates:new Set(row.action.slice(prefix.length).split(', '))});
  for (const row of table('roster_opening_history')) {
    const action=expected.get(row.revision);
    check(text(row.actor) && action?.actor===row.actor && action.dates.delete(row.date));
    checkOpeningRecord(row);
  }
  for (const action of expected.values()) check(!action.dates.size);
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
  dailyMail(table);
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
  personalLinks(table,projected);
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
  progress('duty periods');
  dutyPeriods(data);
  progress('day assignments');
  const days = Object.values(data.days);
  const assignments = days.reduce((n,day)=>n+schedule(day).assignments.length,0);
  progress('report identities and receipts');
  const reportState = reports(table,data,index,revision,new Map(audit.map(r=>[r.revision,r])));
  progress('opening balance receipts');
  openingReceipts(table,audit);
  progress('private peer replies');
  // Earlier backups have neither a table nor reasons. A restored reason
  // must resolve to exactly one declined request, never an unrelated reply.
  const replies=table('roster_peer_replies');
  if (replies.length) {
    const requests=new Map();
    for (const row of data.exchange?.requests || [])
      requests.set(row.id,requests.has(row.id) ? null : row.status);
    for (const {request,reason} of replies)
      check(uuid(request) && requests.get(request)==='declined' &&
        text(reason) && reason===reason.trim() && reason.length<=2000);
  }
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
