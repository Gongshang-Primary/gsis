import { validReportHours } from '../public/roster-report-hours.js';
import { validReportNote } from '../public/roster-report-size.js';
import { schoolInterval } from '../public/roster-period-time.js';
import { alignedDecisions, publicationAuthors } from '../server/roster-allocation-log.mjs';
import { readInterval } from '../server/roster-duty-times.mjs';
import { verifyMorningNote, frozenMorning } from '../server/roster-morning.mjs';
import { rowKey } from '../server/wa-roster.mjs';
import { checkOpeningRecord } from '../server/roster-opening-ledger.mjs';
import {validateSavedPattern} from '../server/roster-source-evidence.mjs';
import { importedLessonsByTeacher } from '../server/roster-baselines.mjs';
import {recessForms,validateBaselineRecess} from '../public/roster-rules.js';
import {splitOrigins} from '../server/stapler-split.mjs';
import {appliedBreaks} from '../server/stapler-recess.mjs';
import {validClasses} from '../public/stapler-classes.js';
import {validFormLevels} from '../public/stapler-cohorts.js';
import { isDeepStrictEqual as same } from 'node:util';
import { view } from '../server/suite-roster.mjs';
import { guardDutyPeriods, periodDates } from '../public/roster-duty-periods.js';
import { baselineDates, buildBaselines } from '../public/roster-import.js';
import { schedule } from '../public/suite-roster-policy.js';
import { readRoster, writeRoster, restoreInlineReports } from '../server/suite-roster-storage.mjs';
import { applicationSetupIssue, operationalLessons, validatedStaplerLessons, originalSource } from '../server/roster-stapler.mjs';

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
  for (const {date:day,absence,staff,report} of table('roster_confirmed_reports')) {
    check(date(day) && text(absence) && text(staff) && text(report));
    const row=data.days?.[day]?.absences?.find(r=>r.id===absence);
    if (row) check(row.staff===staff);
  }
  for (const {date:day,id,staff,email} of table('roster_absence_accounts')) {
    check(date(day) && text(id) && text(staff) && (email==='' || account(email)));
    if (!staffByDate.has(day)) staffByDate.set(day,
      new Map((data.days?.[day]?.absences || []).map(row=>[row.id,row.staff])));
    const current=staffByDate.get(day);
    if (current.has(id)) check(current.get(id)===staff);
  }
}

// Validate field limits, not the current aggregate write limits. Old
// receipts can be larger and still need exact replay after recovery.
function reportText(row) {
  check(validReportHours(row));
  if (row.generalNote!==undefined) check(validReportNote(row.generalNote));
  if (row.instructionsNA!==undefined) check(typeof row.instructionsNA==='boolean');
  if (row.instructionsNA) check(!row.generalNote);
  for (const item of row.plan || []) {
    if (item.text!==undefined) check(validReportNote(item.text));
    if (row.instructionsNA) check(!item.text);
  }
}

function reportClocks(entries,revisions,audit) {
  const last = new Map(), saves = new Map();
  let fullWrites = 0;
  function retained(before,after,reselected=false) {
    if (!before || before.date!==after.date || before.email!==after.email) return;
    for (const p of after.periods || []) if (before.periods?.includes(p)) {
      if (reselected && after.periodTimes?.[p]) continue;
      check(before.periodTimes?.[p]===after.periodTimes?.[p]);
    }
  }
  function compare(row) {
    const prior=last.get(row.id);
    if (!prior || same(prior.row.periodTimes,row.periodTimes)) return;
    // The full Suite save path updates an authorised calendar entry
    // without a report receipt. Its generic audit lacks a report ID.
    const save=saves.get(row.editedBy);
    check(save && save.revision>prior.revision && Date.parse(row.editedAt)<=save.at);
    // Multiple such edits may remove and then reselect a period. Only
    // a single edit proves which periods remained continuously selected.
    retained(prior.row,row,prior.fullWrites+1<fullWrites);
  }
  // suite_history was read in verified revision order. Each receipt binds
  // its own before and after, including when a whole clock map was lost.
  for (const event of audit.values()) {
    if (event.action==='save') {
      fullWrites++;
      saves.set(event.actor,event);
    }
    const receipt=revisions.get(event.revision);
    if (!receipt) continue;
    for (const row of receipt.before.values()) compare(row);
    for (const row of receipt.after.values()) {
      retained(receipt.before.get(row.id),row);
      last.set(row.id,{row,revision:event.revision,fullWrites});
    }
  }
  for (const row of entries) compare(row);
}

function reports(table,data,index,revision,audit) {
  const entries = data.absenceCalendar || [];
  check(unique(entries.map(r=>r.id)));
  for (const note of data.exchange?.notes || []) check(validReportNote(note.text));
  for (const r of entries) {
    reportText(r);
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
      const before=Array.isArray(request[2]) ? request[2] : request[2] ? [request[2]] : [];
      before.forEach(reportText);
      saved.expected.forEach(reportText);
      const input=request[1];
      const omission=input.instructions || input;
      if (omission.instructionsNA===true) {
        check(saved.expected.length && saved.expected.every(r=>r.instructionsNA===true));
        check(!omission.generalNote && !omission.generalNotes?.length &&
          !(omission.plan || omission.lessons || []).some(item=>item.text));
      }
      revisions.set(row.revision,{actor:row.actor,after:indexRows(saved.expected),before:indexRows(before)});
    }
  }
  check(!appliedRevisions.size);
  reportClocks(entries,revisions,audit);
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

function plans(table,data,sql) {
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

  const requests=new Map(table('stapler_requests').map(row=>[row.id,row]));
  for (const row of table('stapler_comments')) {
    check(requests.has(row.request) && ['approved','rejected','revoked'].includes(row.status) &&
      text(row.comment) && row.comment.length<=500 && !/[\x00-\x1F]/.test(row.comment));
  }
  const aliases = table('stapler_aliases');
  const versions = table('stapler_versions','day,version');
  const records = chunks(table('stapler_chunks','day,version,seq'),r=>byDay(r.day,r.version));
  check(records.size===versions.length);
  const savedDays=new Set(versions.map(r=>r.day));
  const entries=new Map(versions.map(row=>[byDay(row.day,row.version),row]));
  const starts=new Map(), scopeAt=new Map();
  for(const row of versions) {
    if (!starts.has(row.day) || ['Deleted','Moved','Restored','Reset','Recovered'].includes(row.kind))
      starts.set(row.day,row.version);
    scopeAt.set(byDay(row.day,row.version),starts.get(row.day));
  }
  const grants=new Map();
  for(const grant of table('stapler_grants')) {
    const {request,firstVersion,approvedBy,approvedAt}=grant;
    const r=requests.get(request);
    check(r && uuid(request) && date(r.day) && text(r.email) && text(r.sponsor) && r.email!==r.sponsor);
    check(firstVersion===-1 || scopeAt.get(byDay(r.day,firstVersion))===firstVersion);
    if (['approved','pending'].includes(r.status)) check(firstVersion===(starts.get(r.day) ?? -1));
    if (approvedBy!==null || approvedAt!==null)
      check(text(approvedBy) && Number.isSafeInteger(approvedAt) && approvedAt>=r.created &&
        ['approved','revoked','expired'].includes(r.status));
    if (r.status==='approved') check(approvedBy===r.decidedBy && approvedAt===r.decidedAt && text(approvedBy));
    grants.set(request,grant);
  }
  const activations=new Set();
  for(const {request} of table('stapler_activation_grants')) {
    check(grants.get(request)?.approvedBy);
    activations.add(request);
  }
  for(const row of table('stapler_names')) {
    check(savedDays.has(row.day) && text(row.name) && row.name.length<=100 &&
      text(row.actor) && Number.isSafeInteger(row.at));
  }
  const confirmed = new Map(), beginnings=new Map();
  for (const {day,version,kind,source} of versions) {
    check(date(day) && Number.isSafeInteger(version) && version>=0);
    const plan = records.get(byDay(day,version));
    if (Object.hasOwn(plan,'dateReceipt')) {
      const receipt=plan.dateReceipt, event=entries.get(byDay(day,version));
      check(receipt && uuid(receipt.id) && ['Deleted','Moved','Restored','Reset','Recovered'].includes(kind) &&
        source===version-1 && version>0);
      const keys=['id'];
      if (kind==='Moved') {
        keys.push('destination');
        const moved=entries.get(byDay(receipt.destination,0));
        check(date(receipt.destination) && receipt.destination!==day && moved?.kind==='Moved draft' &&
          moved.at===event.at && moved.actor===event.actor);
      }
      if (kind==='Recovered') {
        keys.push('targetVersion');
        const target=receipt.targetVersion;
        check(Number.isSafeInteger(target) && target>=0 && target<version &&
          records.has(byDay(day,target)) && versions.some(row=>row.day===day && row.source===target &&
            row.version<version && ['Reset','Recovered'].includes(row.kind)));
      }
      check(Object.keys(receipt).every(key=>keys.includes(key)));
    }
    if (plan.classSource!==undefined) {
      const {forms,defaults}=plan.classSource;
      check(version===0 && kind==='Day timetable' && Array.isArray(forms) &&
        Object.keys(plan.classSource).every(k=>k==='forms' || k==='defaults') &&
        same(forms.map(f=>f.name),plan.emptyClasses || []) &&
        same(forms,recessForms({formClasses:forms}).map(({key,...form})=>form)));
      if (defaults!==undefined) validateBaselineRecess(defaults);
    }
    if (plan.customClasses!==undefined) check(validClasses(plan.customClasses));
    if (plan.formLevels!==undefined) {
      check(validFormLevels(plan.formLevels,plan.customClasses) && validClasses(plan.emptyClasses,1000));
      const regular=new Set(plan.emptyClasses);
      check(plan.formLevels.every(f=>regular.has(f.name)));
    }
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
    if (kind==='confirm' || (version===0 && kind==='Day timetable' && plan.members)) {
      if (kind==='confirm') check(lessons.length>0);
      const target=kind==='confirm' ? confirmed : beginnings;
      target.set(byDay(day,version),lessons.map(lesson=>({
        ...lesson,venue:lesson.venue??'',suspended:lesson.suspended===true,
        teachers:lesson.teachers.map(alias=>mapping.get(alias)),
      })));
    }
  }
  const appliedVersions = new Map();
  const appliedKeys=new Set();
  const active = new Map(), origins=new Map();
  const appliedEvents=new Map();
  for (const {day,version,actor,at} of table('stapler_applied','day,version')) {
    appliedEvents.set(byDay(day,version),{actor,at});
    appliedKeys.add(byDay(day,version));
    check(confirmed.has(byDay(day,version)));
    check(!applicationSetupIssue(records.get(byDay(day,version))));
    const saved=data.days[day]?.staplerOrigins;
    if (saved) {
      const previous=appliedVersions.get(day) ?? 0;
      if (previous>=saved.from) {
        const source=active.get(day) ?? beginnings.get(byDay(day,0));
        check(source && (previous===saved.from || origins.has(day)));
        const computed=splitOrigins({lessons:source,staplerOrigins:origins.get(day)},confirmed.get(byDay(day,version)),previous);
        check(computed);
        origins.set(day,{version,...computed});
      }
    }
    appliedVersions.set(day,version);
    active.set(day,confirmed.get(byDay(day,version)));
  }
  const sponsored=new Map();
  for(const event of table('stapler_sponsored_actions','day,version,kind DESC')) {
    const {day,version,kind,request,actor,at}=event, key=byDay(day,version);
    const r=requests.get(request), grant=grants.get(request);
    check(grant?.approvedBy && r.day===day && scopeAt.get(key)===grant.firstVersion &&
      confirmed.has(key) && grant.approvedAt<=at);
    const original=kind==='confirm' ? entries.get(key) : appliedEvents.get(key);
    check(original && actor===original.actor && at===original.at);
    if (kind==='confirm') {
      check(r.email===actor);
      sponsored.set(key,request);
    } else check(kind==='apply' && (sponsored.get(key)===request ||
      (activations.has(request) && actor===r.email)));
  }
  const snapshots=new Map();
  for(const [key,{snapshot,periodTimes}] of chunks(table('stapler_grid','day,version,seq'),r=>byDay(r.day,r.version))) {
    const [date]=JSON.parse(key);
    check(appliedKeys.has(key) && snapshot.date===date && snapshot.staplerDate===date);
    check(Array.isArray(periodTimes) && periodTimes.length===17 && periodTimes.every(text));
    timetable(snapshot);
    if (snapshot.baseline) timetable(snapshot.baseline);
    snapshots.set(key,snapshot);
  }
  for(const {day,version} of table('stapler_grid_required')) check(snapshots.has(byDay(day,version)));
  personalLinks(table,snapshots,sql,table('stapler_grid_accounts').map(row=>{
    const link=JSON.parse(row.detail);
    check(Object.keys(link).every(k=>['alias','baseline','baselineTimes'].includes(k)));
    return {...row,publication:byDay(row.day,row.version),detail:JSON.stringify({...link,absent:[]})};
  }));
  for (const [day,lessons] of active) check(data.days[day]?.staplerDate===day && same(data.days[day].lessons,lessons));
  for (const day of Object.values(data.days)) {
    check(same(day.staplerOrigins,origins.get(day.date)));
    if (day.staplerDate) check(active.has(day.date) && day.staplerDate===day.date);
    if (day.appliedRecess!==undefined) {
      const version=appliedVersions.get(day.date);
      check(version && same(day.appliedRecess,appliedBreaks(day,records.get(byDay(day.date,version)),version,
        records.get(byDay(day.date,0)))));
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

function personalLinks(table,projected,sql,links=table('roster_personal_links')) {
  // Links refer to the frozen publication, never the current Contacts list.
  // A teacher can have no lessons or appear in just one of the two grids.
  const assigned=new Set();
  const imports=new Map(), originals=new Map();
  function claim(publication,field,value) {
    const key=JSON.stringify([publication,field,value]);
    check(!assigned.has(key));
    assigned.add(key);
  }
  // The label is optional on earlier releases. If recorded, it must
  // match the starting plan, even on a date with no personal links.
  function startingPlan(date) {
    if (!originals.has(date)) originals.set(date,originalSource(sql,date));
    return originals.get(date);
  }
  for (const day of projected.values()) {
    if (!Object.hasOwn(day,'baselineSource')) continue;
    check(day.staplerDate===day.date && day.baseline?.date===day.date && ['working','upload'].includes(day.baselineSource) &&
      day.baselineSource===startingPlan(day.date)?.baselineSource);
    timetable(day.baseline);
  }
  for (const {publication,staff,email,detail} of links) {
    const day=projected.get(publication), link=JSON.parse(detail);
    check(day && text(staff) && text(email) && email===email.toLowerCase() && /^[^@\s]+@gsps\.edu\.sg$/.test(email));
    claim(publication,'email',email);
    // Older published Roster dates can contain P17 to P39 even though new
    // STAPLER plans are limited to the configured P0 to P16 timetable.
    check(link && Object.keys(link).every(k=>['alias','baseline','absent','openingR','usual','baselineTimes','timetableChanged','omissions'].includes(k)) &&
      (!Object.hasOwn(link,'timetableChanged') || (link.timetableChanged===true && day.staplerDate===day.date && day.baseline)) &&
      (!Object.hasOwn(link,'openingR') || (Number.isFinite(link.openingR) && link.openingR>=0 && link.openingR<=100)) &&
      Array.isArray(link.absent) && new Set(link.absent).size===link.absent.length &&
      link.absent.every(n=>Number.isInteger(n) && n>=0 && n<40));
    if (Object.hasOwn(link,'baselineTimes')) {
      check(day.staplerDate===day.date && day.baseline && Array.isArray(link.baselineTimes));
      const start=startingPlan(day.date);
      check(start?.aliases?.has(staff) && same(link.baselineTimes,start.times));
    }
    if (Object.hasOwn(link,'usual')) {
      check(!day.staplerDate && !day.baseline && !Object.hasOwn(link,'baseline'));
      if (link.usual!==null) {
        if (!imports.has(day.date)) imports.set(day.date,importedLessonsByTeacher(sql,day.date));
        check(Array.isArray(link.usual) && same(link.usual,imports.get(day.date)?.get(staff)));
      }
    }
    for (const [field,grid] of [['alias',day],['baseline',day.baseline]]) {
      if (!Object.hasOwn(link,field)) continue;
      const id=link[field];
      check(text(id) && grid?.date===day.date && grid.staff.some(person=>person.id===id));
      claim(publication,field,id);
    }
  }
}

// Retain original command IDs for exact retries after recovery. Neither a
// matching draft value nor an unrelated edit at the same revision is proof.
function manualReceipts(table,audit,data) {
  const decisions=new Map(audit.filter(row=>row.action?.startsWith('Manual relief · ')).map(row=>[row.revision,row]));
  const receipts=new Map(),replaced=new Set();
  const agreements=new Map();
  for (const r of data.exchange?.requests || []) agreements.set(r.id,agreements.has(r.id)?null:r);
  const edits=new Map(table('roster_edits').filter(e=>decisions.has(e.revision)).map(e=>[e.revision,e]));
  for (const row of table('roster_manual_receipts')) {
    const log=decisions.get(row.revision), edit=edits.get(row.revision);
    const receipt=JSON.parse(row.receipt);
    const [prior,command]=JSON.parse(row.command);
    check(uuid(row.id) && row.id===receipt.id && command.id===row.id &&
      date(row.date) && row.date===receipt.date && command.date===row.date &&
      text(row.demand) && row.demand===receipt.demandId && command.demandId===row.demand &&
      Number.isSafeInteger(prior) && prior>=1 && prior<row.revision && row.revision===receipt.revision &&
      log?.actor===row.actor && log.at===receipt.at && receipt.actor===row.actor.split('@')[0] &&
      log.action.startsWith('Manual relief · '+row.date+' · P') && log.action.endsWith(' · '+receipt.action) &&
      edit?.date===row.date && edit.demand===row.demand);
    const detail=JSON.parse(edit.detail);
    check(detail.tracked && detail.change.endsWith('Receipt '+row.id) && receipt.event.revision===row.revision &&
      receipt.event.heading===detail.heading && same(receipt.event.rows,[{id:row.demand,lesson:detail.lesson,text:detail.change}]));
    const {before,after,agreement}=receipt;
    const peer=command.action==='replacePeer';
    if (peer) {
      const request=agreements.get(agreement?.id);
      const key=JSON.stringify([agreement?.id,row.demand]);
      check(prior===row.revision-1 && request?.status==='replaced' && request.date===row.date &&
        request.rows.includes(row.demand) && !request.retainedRows?.includes(row.demand) &&
        request.at===agreement.at && request.decidedAt===agreement.decidedAt &&
        Date.parse(request.at)<=Date.parse(request.decidedAt) &&
        Date.parse(request.decidedAt)<=Date.parse(request.retiredAt) && Date.parse(request.retiredAt)<=receipt.at &&
        (request.expiresAt==null || Date.parse(request.decidedAt)<request.expiresAt) &&
        before?.origin==='peer' && before.staffId===request.to && before.demandId===row.demand &&
        after?.staffId && before.staffId!==after.staffId && (after.charge ?? 1)===1 &&
        log.action==='Manual relief · '+row.date+' · P'+agreement.period+' · reassign' &&
        Array.isArray(agreement.retainedPeriods) && !replaced.has(key));
      replaced.add(key);
      const kept=agreement.retainedPeriods;
      check(kept.every((p,i)=>Number.isInteger(p) && p>=0 && p<=16 &&
        p!==agreement.period && (!i || p>kept[i-1])) &&
        detail.change.includes(kept.length?'Peer keeps '+kept.map(p=>'P'+p).join(', ') : 'No peer periods left in this agreement'));
      const loads=receipt.accounting;
      check(loads.length===2 && loads[0].staffId===before.staffId && loads[1].staffId===after.staffId);
      for (const [i,{before:b,after:a}] of loads.entries()) {
        const delta=i===0?-1:1;
        check(a.charged===b.charged+delta && a.relief===b.relief+delta &&
          (b.remaining===null ? a.remaining===null : Number.isFinite(b.remaining) && a.remaining===b.remaining-delta));
      }
    } else check(!agreement && before?.origin!=='peer');
    if (after?.staffId) {
      check(after.manualReceiptId===row.id && after.origin==='smc' && after.demandId===row.demand &&
        command.staffId===after.staffId && command.action===(peer?'replacePeer':after.charge===0?'combine':'assign') &&
        receipt.action===(after.charge===0?'combine':receipt.before?.staffId?'reassign':'assign'));
    } else {
      const expected={clear:'Manual blank',skip:'No relief',resume:null};
      check(Object.hasOwn(expected,command.action) && command.action===receipt.action && command.staffId===null &&
        (after?.origin ?? null)===expected[command.action]);
    }
    receipts.set(row.id,receipt);
    decisions.delete(row.revision);
  }
  check(!decisions.size);
  for (const day of Object.values(data.days)) for (const a of day.assignments) if (a.manualReceiptId) {
    const receipt=receipts.get(a.manualReceiptId);
    check(receipt?.date===day.date && same(receipt.after,a));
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

// A frozen clock is either absent on a legacy issue or one complete school
// day. Do not fill missing intervals from today's preferences during restore.
function publicationClocks(table,saved) {
  const clocks=new Map();
  for (const {id,shared,detail} of table('roster_logs')) {
    const log=JSON.parse(detail);
    check(saved.has(id) && log && typeof log==='object' && !Array.isArray(log) && [0,1].includes(shared));
    // Older records may have no reasons. Never attach a partial list by index.
    if (Object.hasOwn(log,'decisions')) check(alignedDecisions(saved.get(id).rows,log.decisions));
    if (Object.hasOwn(log,'assignedBy')) {
      const authors=publicationAuthors(log.assignedBy);
      const ids=new Set(saved.get(id).rows.map(row=>row.id));
      check(authors && [...authors.keys()].every(key=>ids.has(key)));
    }
    if (!Object.hasOwn(log,'periodTimes')) continue;
    const times=log.periodTimes;
    check(Array.isArray(times) && times.length===17 && times.every(readInterval));
    const starts=times.map(value=>value.slice(0,5));
    check(times.every((time,period)=>time===schoolInterval(starts,period)));
    if (shared) clocks.set(id,times);
  }
  return clocks;
}

function dutyBases(table,saved,prior,projected) {
  const clocks=publicationClocks(table,saved);
  const links=table('roster_personal_links');
  const owners=new Map(links.map(r=>[byDay(r.publication,r.staff),r.email]));
  const byPublication=new Map();
  for (const {publication,staff,detail} of links) {
    if (!byPublication.has(publication)) byPublication.set(publication,new Map());
    byPublication.get(publication).set(staff,JSON.parse(detail));
  }
  const rules=new Map(table('roster_directions').map(r=>[r.publication,JSON.parse(r.rules)]));
  const marked=new Map();
  const latestVisible=new Map();
  for (const record of saved.values()) if (prior.has(record.id)) latestVisible.set(record.date,record.id);
  const bases=new Map(table('roster_duty_basis').map(row=>[row.day,row.publication]));
  for (const {publication,staff,detail} of links) {
    const link=JSON.parse(detail);
    if (!Object.hasOwn(link,'omissions')) continue;
    const record=saved.get(publication);
    check(Array.isArray(link.omissions) && unique(link.omissions) && link.omissions.every(text));
    // Before removed duties were pruned, absence releases could inherit
    // an omission. Trace that choice to the same login and original duty.
    for (const id of link.omissions) {
      let issued=record;
      while (!issued.rows.some(row=>row.id===id && row.coverStaffId===staff)) {
        check(issued.noticeMode===undefined);
        issued=[...saved.values()].slice(0,issued.i).findLast(r=>r.date===record.date);
        check(issued && owners.get(byDay(issued.id,staff))===owners.get(byDay(publication,staff)) &&
          byPublication.get(issued.id)?.get(staff)?.omissions?.includes(id));
      }
    }
  }
  for (const row of links) if (JSON.parse(row.detail).timetableChanged===true) {
    if (!marked.has(row.publication)) marked.set(row.publication,new Set());
    marked.get(row.publication).add(row.staff);
  }
  for (const {publication,staff} of table('wa_ack')) if (marked.has(publication))
    check(marked.get(publication).has(staff) || saved.get(publication)?.rows.some(row=>row.coverStaffId===staff));
  for (const [date,id] of latestVisible) if (marked.has(id)) check(bases.get(date)===id);
  // Reconstruct the exact columns the teacher could read. Assignment
  // identifiers stay private to the server. Compare them using the frozen
  // demand IDs and shared cohort membership, never today's staff directory.
  const issued=new Map();
  function original(id,staff) {
    if (!issued.has(id)) {
      const materials=frozenMorning(saved.get(id),projected.get(id),clocks.get(id),
        byPublication.get(id),rules.get(id),new Map());
      for (const item of materials.values()) if (!item.issue) item.cells=JSON.parse(item.signature);
      issued.set(id,materials);
    }
    return issued.get(id).get(staff);
  }
  function matches(id,staff,p,cell) {
    const source=original(id,staff);
    if (!source || source.issue) return false;
    const [time,lesson,cover]=source.cells[p];
    if (time!==cell[0] || !same(lesson,cell[1])) return false;
    if (!cover || !cell[2]) return cover===cell[2];
    if (!same(cover.slice(1),cell[2].slice(1))) return false;
    const record=saved.get(id);
    const row=record.rows.find(r=>r.coverStaffId===staff && r.period===p);
    const ids=cell[2][0];
    if (row.id.startsWith('recess:')) return !ids.length;
    const group=record.sharedAbsences?.[row.id];
    return group ? ids.length && unique(ids) && ids.every(x=>group.includes(x)) :
      ids.length===1 && row.id.endsWith('_'+p+':'+ids[0]);
  }
  function evidence(id,staff,note) {
    if (note.material) {
      const actual=original(id,staff);
      check(actual && !actual.issue && same(actual.timetablePeriods,note.material.timetablePeriods) &&
        same(actual.absentPeriods,note.material.absentPeriods) &&
        JSON.parse(note.material.signature).every((cell,p)=>matches(id,staff,p,cell)));
    }
    // An exposure can combine several earlier releases where the teacher
    // was present for different periods. A hidden draft is never proof.
    if (!note.seen) return;
    const cells=JSON.parse(note.seen.signature);
    const unseen=new Set(cells.map((_,i)=>i).filter(p=>!note.seen.absentPeriods.includes(p)));
    for (let earlier=prior.get(id); earlier && unseen.size; earlier=prior.get(earlier)) {
      if (owners.get(byDay(earlier,staff))!==owners.get(byDay(id,staff))) break;
      if (!marked.get(earlier)?.has(staff)) continue;
      for (const p of unseen) if (!original(earlier,staff).absentPeriods?.includes(p) &&
        matches(earlier,staff,p,cells[p])) unseen.delete(p);
    }
    check(!unseen.size);
  }
  const acknowledged=new Set(table('wa_ack').map(r=>byDay(r.publication,r.staff)));
  const iso=value=>text(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value;
  for (const {publication,day,origins} of table('roster_duty_basis')) {
    const current=saved.get(publication), entries=JSON.parse(origins);
    check(current.date===day && Array.isArray(entries) && unique(entries.map(entry=>entry[0])));
    const pending=new Set(marked.get(publication));
    for (const [staff,origin] of entries) {
      const owner=id=>owners.get(byDay(id,staff));
      const account=owner(publication);
      if (origin.morning) {
        check(account && owner(origin.id)===account);
        verifyMorningNote(origin.morning,day,staff,clocks.get(publication),current.rows);
        evidence(publication,staff,origin.morning);
        check(origin.morning.active===pending.delete(staff));
      }
      if (!origin.morning && !Object.hasOwn(origin,'coverCancelledBy')) continue;
      // Verify a cancellation only through the visible releases for this
      // same login. A partial removal has at least one remaining duty.
      const assigned=id=>saved.get(id)?.rows.some(r=>r.coverStaffId===staff);
      let cancelled,id=publication;
      while (account && !assigned(id)) {
        const before=prior.get(id);
        if (!before || owner(before)!==account) break;
        if (assigned(before)) { cancelled=id; break; }
        id=before;
      }
      check(cancelled===origin.coverCancelledBy);
    }
    check(!pending.size);
    for (const entry of entries) {
      check(Array.isArray(entry) && entry.length===2);
      const [staff,origin]=entry, source=saved.get(origin.id);
      check(source.date===day && source.i<=current.i);
      // Older origins only held the release ID, timestamp and cancellation.
      if (!['hours','held','reviewedAt','inherited','previous'].some(key=>Object.hasOwn(origin,key))) continue;
      const owner=id=>owners.get(byDay(id,staff)), account=owner(publication);
      check(account && owner(source.id)===account && !origin.cancelled && iso(origin.at) && source.at===origin.at);
      check(origin.held===true ? !Object.hasOwn(origin,'reviewedAt') :
        !Object.hasOwn(origin,'held') && iso(origin.reviewedAt) && !Object.hasOwn(origin,'previous'));
      const periods=new Map(current.rows.filter(r=>r.coverStaffId===staff).map(r=>[r.period,rowKey(r)]));
      const assigned=(id,p)=>saved.get(id).rows.some(r=>periods.get(p)===rowKey(r));
      const earlier=id=>{
        const old=saved.get(id);
        check(old?.date===day && old.i<source.i && owner(id)===account);
        return old;
      };
      if (Object.hasOwn(origin,'previous')) {
        const {id,publication:previous}=origin.previous;
        check(earlier(id).i<=earlier(previous).i);
      }
      const changed=new Set();
      check(Array.isArray(origin.hours) && origin.hours.length>0);
      for (const {period,before,after} of origin.hours) {
        check(Number.isInteger(period) && !changed.has(period) && assigned(source.id,period));
        check(readInterval(after) && clocks.get(source.id)?.[period]===after && clocks.get(publication)?.[period]===after);
        changed.add(period);
        // An unrelated edit may carry an unresolved comparison forward.
        // Follow only earlier visible issues of the same teacher and lesson.
        let id=source.id;
        do {
          id=earlier(prior.get(id)).id;
          check(assigned(id,period));
        } while (clocks.get(id)?.[period]===after);
        check(before===(clocks.get(id)?.[period] || ''));
      }
      if (!Object.hasOwn(origin,'inherited')) continue;
      const inherited=origin.inherited;
      check(inherited && typeof inherited==='object' && !Array.isArray(inherited) && Object.keys(inherited).length);
      for (const [key,old] of Object.entries(inherited)) {
        const period=Number(key);
        check(String(period)===key && Number.isInteger(period) && !changed.has(period) && assigned(source.id,period));
        const received=old.acknowledged===true;
        check(received ? same(old,{acknowledged:true}) : text(old.id) && iso(old.at));
        // Suppressing a reminder needs a real earlier receipt. Otherwise
        // the persisted reminder key must lead to that same unchanged slot.
        let id=source.id;
        do {
          id=earlier(prior.get(id)).id;
          check(assigned(id,period) && clocks.get(id)?.[period]===clocks.get(source.id)?.[period]);
        } while (received ? !acknowledged.has(byDay(id,staff)) : old.id!==id);
      }
    }
  }
}

function publications(table,data,sql) {
  const history = data.archive || [];
  const saved = new Map(history.map((r,i)=>[r.id,{...r,i}]));
  const latest = new Map(history.map(r=>[r.date,r]));
  for (const record of history) check(Array.isArray(record.rows));
  check(latest.size===Object.keys(data.published).length);
  for (const [day,rows] of Object.entries(data.published)) check(same(rows,latest.get(day)?.rows));
  for (const [day,visible] of Object.entries(data.visibility || {})) check(latest.has(day) && typeof visible==='boolean');
  const prior=new Map();
  for (const row of table('roster_visible_prior')) {
    const current = saved.get(row.publication);
    check(current.date===row.day);
    if (row.prior) check(saved.get(row.prior).date===row.day && saved.get(row.prior).i<current.i);
    prior.set(row.publication,row.prior);
  }

  for (const row of table('roster_directions')) check(saved.has(row.publication) && Array.isArray(JSON.parse(row.rules)));
  for (const row of table('wa_ack')) check(saved.has(row.publication) && text(row.staff));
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
  personalLinks(table,projected,sql);
  dutyBases(table,saved,prior,projected);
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
  progress('manual decision receipts');
  manualReceipts(table,audit,data);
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
  const publicationState = publications(table,data,sql);
  ordinaryView(sql,data);
  progress('baseline and STAPLER history');
  const summary = {
    revision,days:days.length,assignments,runs:data.runs.length,
    ...reportState,...publicationState,...plans(table,data,sql),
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
