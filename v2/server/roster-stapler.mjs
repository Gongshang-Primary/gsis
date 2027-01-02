import { provisionalContact } from './stapler-provisional.mjs';
import { contactChoices, contactDirectory, resolveContact, supportReview } from './stapler-contacts.mjs';
import {validFormLevels} from '../public/stapler-cohorts.js';
import {checkWorksheet,instructionStatus,separateInstructions} from '../public/stapler-dated-rows.js';
import {recessClassKeys,recessForms} from '../public/roster-rules.js';
import {appliedBreaks,checkBreaks,checkMoveBreaks,reviewBreaks,seedBreaks} from './stapler-recess.mjs';
import {sourceWeeks,checkedImportDay} from './roster-baselines.mjs';
import {plannerOrder} from './stapler-order.mjs';
import {venueImpact} from './venue-source.mjs';
import {mySuspensions,saveAppliedTimetable,teacherPattern} from './roster-public-timetable.mjs';
import {validateCoverRefs,remapCoverRefs} from '../public/roster-stapler-relief.js';
import {placementIssue} from '../public/stapler-placement.js';
import {planTiming,sameBreakMinutes} from '../public/stapler-times.js';
import {schoolInterval} from '../public/roster-period-time.js';
import {currentAbsences} from './stapler-absences.mjs';
import {weeklyLoad} from './stapler-workload.mjs';
import {changeClass,validClasses} from '../public/stapler-classes.js';
import {legacyClassKey,plannerClasses,validMembership} from '../public/roster-membership.js';
// Suite.run authenticates the school account and holds the SQLite transaction.
// Editing a plan never changes operational Roster data. Only applyStapler can
// promote the saved, confirmed version, through the normal audited save path.
import { splitOrigins } from './stapler-split.mjs';
import { reliefReview } from './stapler-relief.mjs';
import { Problem, uuid } from './classes.mjs';
import { noticeRoster, staplerIndex } from './suite-roster-storage.mjs';
import { emptyDay, freezeStarted, periods, schedule } from '../public/suite-roster-policy.js';
import { preferences } from './wa-settings.mjs';
import { openingCap } from '../public/roster-quota.js';
import {reviewedMembers,staffChoices,staffDirectory,staffIssue,staffKey} from './stapler-staff.mjs';

const lease = 120000;
const first = (sql,q,...args) => [...sql.exec(q,...args)][0];
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const schoolEmail = s => typeof s === 'string' && /^[-._a-z0-9]+@gsps\.edu\.sg$/.test(s);
function check(ok,message,status=400) {
  if (!ok) throw new Problem(message,status);
}
function checkUser(user,date) {
  check(schoolEmail(user?.email) && ['user','power','admin'].includes(user.role),'School account required.',403);
  check(typeof date === 'string' && /^20\d\d-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0,10) === date,'Choose a valid timetable date.');
}
function setup(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_requests(
    id TEXT PRIMARY KEY,day TEXT,email TEXT,sponsor TEXT,status TEXT,created INTEGER,decidedBy TEXT,decidedAt INTEGER)`);
  sql.exec('CREATE TABLE IF NOT EXISTS stapler_comments(request TEXT,status TEXT,comment TEXT,PRIMARY KEY(request,status))');
  sql.exec('CREATE INDEX IF NOT EXISTS stapler_requests_day ON stapler_requests(day,email)');
  // Keep the original approval intact even after revocation or retirement.
  // A request to start a plan has no saved version yet. Zero is a real plan.
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_grants(
    request TEXT PRIMARY KEY,firstVersion INTEGER NOT NULL,approvedBy TEXT,approvedAt INTEGER)`);
  // Older sponsors agreed only to editing and confirmation. Do not
  // extend those decisions when the new application control is installed.
  sql.exec('CREATE TABLE IF NOT EXISTS stapler_activation_grants(request TEXT PRIMARY KEY)');
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_sponsored_actions(
    day TEXT,version INTEGER,kind TEXT,request TEXT,actor TEXT,at INTEGER,PRIMARY KEY(day,version,kind))`);
  sql.exec('CREATE TABLE IF NOT EXISTS stapler_names(day TEXT PRIMARY KEY,name TEXT,actor TEXT,at INTEGER)');
  sql.exec('CREATE TABLE IF NOT EXISTS stapler_locks(day TEXT PRIMARY KEY,owner TEXT,token TEXT,expiresAt INTEGER)');
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_versions(
    day TEXT,version INTEGER,actor TEXT,at INTEGER,kind TEXT,source INTEGER,PRIMARY KEY(day,version))`);
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_chunks(
    day TEXT,version INTEGER,seq INTEGER,content TEXT,PRIMARY KEY(day,version,seq))`);
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_applied(
    day TEXT,version INTEGER,actor TEXT,at INTEGER,PRIMARY KEY(day,version))`);
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_aliases(
    day TEXT,teacher TEXT,alias TEXT UNIQUE,PRIMARY KEY(day,teacher))`);
}

// Historical plans contain the full lesson grid and teacher labels, never a
// pointer to a mutable source, absence reasons, relief work or the staff directory.
function save(sql,date,version,actor,at,kind,source,snapshot) {
  // A new or restored date, a move and a return to school times must
  // all open in the original grids. Allow removal and explicit repairs.
  if (!hasTiming(snapshot) && !removed(kind)) {
    const starts=reviewedClock(sql);
    timing({starts});
    // Preserve the comparison clock separately from the editable plan.
    if (!version) snapshot={...snapshot,initialStarts:starts};
  }
  // Keep export evidence on the starting version only. A later draft,
  // reset or independent copy cannot supply a different import identity.
  const {weekBasis:stamp,classSource,...contents}=snapshot;
  const text = JSON.stringify(version ? contents : snapshot);
  // Version zero is the initial date snapshot. A new date may be empty.
  sql.exec('INSERT INTO stapler_versions VALUES(?,?,?,?,?,?)',date,version,actor,at,kind,source);
  for (let start=0,seq=0;start<text.length;seq++) {
    let end = Math.min(text.length,start+128*1024);
    if (end<text.length && /[\ud800-\udbff]/.test(text[end-1])) end--;
    sql.exec('INSERT INTO stapler_chunks VALUES(?,?,?,?)',date,version,seq,text.slice(start,end));
    start=end;
  }
  return snapshot;
}
function savedSnapshot(sql,date,version) {
  const chunks=[];
  for (const {seq,content} of sql.exec('SELECT seq,content FROM stapler_chunks WHERE day=? AND version=? ORDER BY seq',date,version)) {
    check(seq===chunks.length,'Incomplete STAPLER plan.',409);
    chunks.push(content);
  }
  check(chunks.length,'STAPLER plan unavailable.',409);
  return JSON.parse(chunks.join(''));
}
// Only an applied version proves inclusion. A later edit, a copied label
// or a teacher added to the working list must not expand the relief pool.
export function appliedMembers(sql,date) {
  const tables=new Set([...sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('stapler_applied','stapler_chunks','stapler_aliases')")].map(r=>r.name));
  if (!tables.has('stapler_applied') || !first(sql,'SELECT 1 FROM stapler_applied WHERE day=?',date)) return;
  if (!tables.has('stapler_chunks')) return new Set();
  const state=first(sql,'SELECT MAX(version) AS version, MIN(version) AS initialVersion FROM stapler_applied WHERE day=?',date);
  try {
    const plan=read(sql,date,state.version);
    const members=plan.members ? reviewedMembers(plan.members,initialPlan(sql,date,state)) :
      tables.has('stapler_aliases') ? [...sql.exec('SELECT teacher AS id,alias FROM stapler_aliases WHERE day=?',date)] : [];
    const regular=new Set(plan.staff.filter(p=>!p.guest).map(p=>p.id));
    return new Set(members.filter(m=>!m.guest && regular.has(m.alias)).map(m=>m.id));
  } catch(error) {
    if (error instanceof Problem || error instanceof SyntaxError || error instanceof TypeError) return new Set();
    throw error;
  }
}
function read(sql,date,version) {
  // A receipt belongs only to the operation that wrote this revision.
  // Never restore or copy it into another plan, or return it with cards.
  const {dateReceipt,...plan}=savedSnapshot(sql,date,version);
  return plan;
}
// A plan owns its own staff list and complete lessons. Only the server sees
// the identity map. Never copy contact details, absences, availability or R.
function source(sql,date,day,published,known) {
  let people=(day?.staff||[]).filter(p=>p.group!=='Daily ad hoc');
  if (!people.length && published) people=published()?.rows || [];
  // Only store new aliases in the chosen plan. A read or a comparison
  // must never persist a link to a teacher or a source timetable.
  const aliases=new Map((known || [...sql.exec('SELECT teacher AS id,alias FROM stapler_aliases WHERE day=?',date)])
    .map(r=>[r.id,r.alias]));
  const members=people.map(p=>{
    if (!aliases.has(p.id)) aliases.set(p.id,crypto.randomUUID());
    return {id:p.id,alias:aliases.get(p.id),group:p.group,...openingCap(p),
      ...(p.contactSupport && {contactSupport:true}),...(p.fromDeploy ? {fromDeploy:true} : {})};
  });
  const staff=people.map(({id,name})=>({id:aliases.get(id),name}));
  const lessons=(day?.lessons||[]).map(row=>({
    id:row.id,className:row.className,...(row.groupOnly===true ? {groupOnly:true} : {}),subject:row.subject,venue:row.venue || '',periods:String(row.periods),
    teachers:row.teachers.map(id=>aliases.get(id)),suspended:row.suspended===true,
  }));
  return {staff,members,lessons};
}
function initialPlan(sql,date,state) {
  if (first(sql,'SELECT 1 FROM stapler_chunks WHERE day=? AND version=0',date)) return read(sql,date,0);
  // Older snapshots saved the complete starting grid inside the first version.
  // No live timetable lookup is required to recover those versions.
  if (state.version) {
    const old=read(sql,date,state.initialVersion ?? 1);
    return {staff:old.staff,lessons:old.baseline,members:old.members};
  }
  return null;
}
// A planning alias can be kept when a guest is linked to a different
// teacher. A comparison must not silently relabel that earlier lesson.
function startLinksVerified(initial,plan) {
  if (!Array.isArray(initial.lessons)) return false;
  const links=snapshot=>{
    if (!Array.isArray(snapshot.members) || !Array.isArray(snapshot.staff)) return;
    const people=new Map(snapshot.staff.map(p=>[p.id,p]));
    if (people.size!==snapshot.staff.length || new Set(snapshot.members.map(m=>m.id)).size!==snapshot.members.length) return;
    return new Map(snapshot.members.map(m=>[m.alias,{member:m,person:people.get(m.alias)}]));
  };
  const before=links(initial),after=links(plan);
  if (!before || !after || before.size!==initial.members.length || after.size!==plan.members.length) return false;
  return initial.lessons.every(row=>!operationalLesson(row) || row.suspended ||
    row.teachers.every(id=>{
      const a=before.get(id),b=after.get(id);
      return a?.member.id && a.member.id===b?.member.id && !!a.member.guest===!!b.member.guest &&
        a.person?.name && a.person.name===b.person?.name && !!a.person.guest===!!b.person.guest;
    }));
}
// A previously scheduled lesson still generates relief when absent.
function originalPlacements(state,initial,plan,starts) {
  const start=state.history.at(-1);
  if (start?.version===0 && start.kind==='Day timetable' && initial?.initialStarts &&
      same(initial.initialStarts,starts) && startLinksVerified(initial,plan)) return initial.lessons;
  return [];
}
const fields = ['id','className','groupOnly','subject','venue','periods','teachers','suspended','pit','mat','recess','defaultPeriods','coverFor','coverRefs'];
export const operationalLesson = row => !row.pit && !row.mat && !row.recess;
// Imported cover describes the planning change only. Neither Apply nor
// recovery may interpret the original teachers as assigned staff.
export function operationalLessons(rows) {
  return rows.filter(operationalLesson).map(({coverFor,coverRefs,...lesson})=>lesson);
}
function planName(value) {
  check(typeof value==='string' && value.trim() && value.length<=100 && !/[\x00-\x1f\x7f]/.test(value),
    'Enter a plan name of 1 to 100 characters.');
  return value.trim();
}
const hasTiming=plan=>plan.starts!==undefined || plan.ends!==undefined || plan.endOfDayMinutes!==undefined;
// No explicit times means school hours. Older plans can store just the
// seventeen starts. Variable length plans always have full intervals.
function timing(plan) {
  if (!hasTiming(plan)) return {};
  const {starts,ends,endOfDayMinutes}=plan;
  check(Array.isArray(starts),'Choose a start time for each period.');
  try { planTiming(plan); }
  catch (error) { throw new Problem(error.message); }
  if (ends===undefined) return {starts};
  return {starts,ends,endOfDayMinutes};
}
function planPeriods(value,count,blank=false) {
  check(typeof value==='string' && value.length<=240,'Check the period range.');
  let slots;
  try { slots=periods(value,blank); }
  catch { throw new Problem('Use periods P0 through P'+(count-1)+'.'); }
  check(slots.every(p=>p<count),'Only P0 to P'+(count-1)+' have configured timings in this plan.');
  return slots;
}
// Without a clock in the saved revision, a later school timing change
// could make a valid placement impossible to recover from the backup.
function pinBreakClock(sql,plan,rows) {
  if (hasTiming(plan) || !Array.isArray(rows) || rows.length>5000) return plan;
  const changed=rows.some(row=>row?.recess===true &&
    planPeriods(row.periods,17).length!==planPeriods(row.defaultPeriods,17).length);
  return changed ? {...plan,starts:reviewedClock(sql)} : plan;
}
function validated(date,staff,rows,plan={}) {
  const count=timing(plan).starts?.length ?? 17;
  let bells;
  check(Array.isArray(rows) && rows.length<=5000,'Use at most 5000 lessons.');
  const occupied=new Map(), recessClasses=new Set(), aliases=new Set(staff.map(p=>p.id));
  const lessons=rows.map(r=>{
    check(r && typeof r==='object' && Object.keys(r).every(k=>fields.includes(k)) &&
      typeof r.className==='string' &&
      (r.venue===undefined || typeof r.venue==='string') &&
      (r.mat===undefined || (['teacher','class'].includes(r.mat) && !r.pit && r.suspended===true &&
        typeof r.subject==='string' && r.subject.trim() && r.subject.length<=240 && !/[\x00-\x1f\x7f]/.test(r.subject) &&
        r.teachers?.length===(r.mat==='teacher'?1:0) && (r.mat==='teacher' || (typeof r.className==='string' && r.className.trim())))) &&
      (r.pit===undefined || typeof r.pit==='boolean') &&
      (r.suspended===undefined || typeof r.suspended==='boolean') &&
      Array.isArray(r.teachers) && r.teachers.length<=staff.length && new Set(r.teachers).size===r.teachers.length,
      'Check lesson fields, periods and teachers.');
    const slots=planPeriods(r.periods,count,r.pit===true && !r.recess);
    check(validMembership(r),'Check class membership. Use distinct classes, at most one group and one class per recess.');
    const groups=recessClassKeys(r),group=groups[0];
    const {coverFor}=r;
    if (coverFor!==undefined)
      check(!r.mat && !r.recess && Array.isArray(coverFor) && coverFor.length===r.teachers.length &&
        new Set(coverFor).size===coverFor.length && coverFor.every(id=>aliases.has(id)),
        'Check the original teachers for this cover.');
    if (r.recess!==undefined || r.defaultPeriods!==undefined) {
      const original=planPeriods(r.defaultPeriods,count);
      check(r.recess===true && !r.mat && !r.suspended && !r.teachers.length &&
        groups.length===1 && !recessClasses.has(group) && r.subject==='Recess' &&
        [original,slots].every(block=>block.at(-1)-block[0]+1===block.length),'Check the recess class and periods.');
      if (original.length!==slots.length) {
        check(plan.starts,'Check the period times before moving recess.');
        bells ??= planTiming(plan).periods;
        check(sameBreakMinutes(original,slots,bells),'Check the recess duration and gaps between periods.');
      }
      recessClasses.add(group);
    }
    if (!r.pit && !r.suspended) for (const group of groups) for (const p of slots) {
      const key=group+':'+p;
      check(!occupied.has(key) || (!occupied.get(key) && !r.recess),'Recess overlaps another card for this class at P'+p+'.');
      occupied.set(key,!!r.recess);
    }
    return {id:r.id,className:r.className,...(r.groupOnly ? {groupOnly:true} : {}),subject:r.subject,venue:r.venue ?? '',periods:r.periods,
      teachers:r.teachers,suspended:r.suspended===true,...(r.pit ? {pit:true} : {}),...(r.mat ? {mat:r.mat} : {}),
      ...(coverFor?.some((id,i)=>id!==r.teachers[i]) ? {coverFor} : {}),
      ...(r.coverRefs!==undefined ? {coverRefs:r.coverRefs} : {}),
      ...(r.recess ? {recess:true,defaultPeriods:r.defaultPeriods} : {})};
  });
  // Validate the timetable alone. Planning users cannot infer availability
  // from errors about absences or operational assignments.
  const people=staff.map(p=>({...p,group:'EO',quota:'',available:''}));
  // The school validator expects a teacher and short subject even for
  // suspended rows. Only the validation copy uses these placeholders.
  if (!people.length && lessons.some(row=>row.recess || row.mat==='class'))
    people.push({id:'marker',name:'Marker',group:'EO',quota:'',available:''});
  const grid=lessons.map(row=>{
    if (row.mat || row.recess) return {...row,suspended:true,subject:'Marker',
      teachers:row.mat==='teacher' ? row.teachers : [people[0].id]};
    if (row.pit) return {...row,suspended:true,periods:row.periods || '0'};
    return row;
  });
  try {
    schedule({...emptyDay(date),staff:people,lessons:grid});
    validateCoverRefs(lessons);
  }
  catch (error) { throw new Problem(error.message); }
  return lessons;
}
function blocked(sql,data,date,now,applying=false) {
  const day=data.days?.[date] || emptyDay(date);
  if (day.schoolDay===false) return 'This date is marked closed.';
  if (day.verified===false) return 'Verify the school calendar and dated timetable before applying this plan.';
  const published=data.published?.[date];
  const receipt=data.archive?.findLast(r=>r.date===date);
  if (published || receipt) {
    if (!applying) return 'This date already has a publication.';
    if (!Array.isArray(published) || !receipt?.id || (receipt.rows && !same(receipt.rows,published)))
      return 'Verify the release history before applying this plan.';
  }
  const open=data.exchange?.requests?.filter(r=>r.date===date && ['pending','accepted'].includes(r.status)) || [];
  const notes=data.exchange?.notes?.filter(r=>r.date===date) || [];
  if ((!applying && (day.assignments.length || day.manualNoCover?.length || day.manualBlank?.length ||
      day.peerReservations?.length || open.length || notes.length)) ||
      [...open,...notes].some(r=>!Array.isArray(r.rows) || !r.rows.length || !r.from || !r.block) ||
      (day.peerReservations?.length && !open.some(r=>r.status==='pending')))
    return 'Resolve existing cover, peer requests or instructions first.';
  if (!applying && freezeStarted(day,preferences(sql).timing.periodStarts,now).started)
    return 'This school day has started.';
  return '';
}
function held(sql,date,now) {
  return first(sql,'SELECT owner,token,expiresAt,CAST(rowid AS TEXT) AS fence FROM stapler_locks WHERE day=? AND expiresAt>?',date,now);
}
function requireLock(lock,user,command) {
  check(lock && lock.owner===user.email && uuid(command.token) && command.token===lock.token,
    'Editing access expired or moved. Reopen the plan.',409);
}
// A revision replaces the complete plan, including private links. Expose
// their change to the reviewer without exposing any Deploy identifiers.
function previewSetup(current,selected,manager) {
  const staffChanged=!same(current.staff,selected.staff) || !same(current.members,selected.members);
  const before=new Map((current.members || []).map(m=>[m.alias,m]));
  const changedLinks=(selected.members || []).filter(m=>{
    const old=before.get(m.alias);
    return old && (old.id!==m.id || !!old.guest!==!!m.guest);
  }).map(m=>m.alias);
  const timesChanged=!same(timing(current),timing(selected));
  const formChange=!same(current.formLevels,selected.formLevels);
  const classChange=formChange || !same(current.customClasses || [],selected.customClasses || []) ||
    !same(current.emptyClasses || [],selected.emptyClasses || []);
  return {staff:selected.staff,starts:null,...timing(selected),staffChanged,timesChanged,
    ...(selected.worksheet ? {worksheet:selected.worksheet} : {}),
    ...(changedLinks.length ? {changedLinks} : {}),
    ...(!current.members || !selected.members ? {linkReviewUnavailable:true} : {}),
    ...(formChange ? {formLevels:selected.formLevels ?? null} : {}),
    ...(classChange ? {customClasses:selected.customClasses || [],emptyClasses:selected.emptyClasses || []} : {}),
    canRestore:manager || !(staffChanged || timesChanged || classChange)};
}
// Retain all snapshots. No confirmation crosses a deletion, move or reset.
const boundary = ['Deleted','Moved','Restored','Reset','Recovered'];
const removed = kind => kind==='Deleted' || kind==='Moved';
const dateActions={deletePlan:'Deleted',movePlan:'Moved',restorePlan:'Restored',resetPlan:'Reset',recoverPlan:'Recovered'};
function lifecycle(sql,user,body,now,data) {
  const {date,version,destination,requestId}=body;
  const checking=body.action==='checkDateChange', preparing=body.action==='prepareDateChange';
  const action=checking || preparing ? body.operation : body.action;
  check(Object.hasOwn(dateActions,action) || (!checking && !preparing && action==='reviewReset'),
    'Choose a date action.');
  check(Number.isSafeInteger(version) && version>=0,'Choose a saved revision.');
  if (checking || requestId!==undefined) check(uuid(requestId),'Open the date action again.');
  if (checking) {
    check(manages(user,data,date),'Manage this date before reviewing the change.',403);
    const kind=dateActions[action];
    const row=first(sql,'SELECT actor,kind FROM stapler_versions WHERE day=? AND version=?',date,version+1);
    if (row?.actor!==user.email || row.kind!==kind) return {recorded:false};
    const saved=savedSnapshot(sql,date,version+1).dateReceipt;
    if (saved?.id!==requestId || action==='movePlan' && saved.destination!==destination ||
        action==='recoverPlan' && saved.targetVersion!==body.targetVersion) return {recorded:false};
    return {recorded:true,date,version:version+1,kind,requestId};
  }
  const today=new Date(now+8*3600000).toISOString().slice(0,10);
  function guard(day,roster) {
    check(manages(user,roster,day),'Manage this date before changing the plan.',403);
    check(day>=today && !held(sql,day,now),'This date is past or being edited.',409);
    check(!first(sql,'SELECT 1 FROM stapler_applied WHERE day=?',day),'An applied plan must stay on its date.',409);
    const reason=blocked(sql,roster,day,now);
    check(!reason,reason,409);
  }
  guard(date,data);
  const state=current(sql,date);
  const name=first(sql,'SELECT name FROM stapler_names WHERE day=?',date)?.name || '';
  check(state.history.length && version===state.version && name===body.previousName,
    'The plan changed. Refresh dates.',409);
  check(removed(state.history[0].kind)===(action==='restorePlan'),'Refresh dates before continuing.',409);
  const recovering=action==='recoverPlan' || action==='reviewReset';
  const target=recovering ? body.targetVersion : version;
  if (recovering) check(state.history.some(row=>row.source===target && ['Reset','Recovered'].includes(row.kind)),
    'Choose an archived revision.',409);
  // Older browsers could implicitly submit a restore from the search box.
  // Require the explicit decision for this exact archive and current draft.
  if (action==='recoverPlan' && !preparing)
    check(body.reviewedArchive===true,'Preview this revision and confirm the restore before continuing.',409);
  if (preparing) return {date,version,operation:action};
  const plan=read(sql,date,target);
  if (action==='reviewReset') {
    const prior=read(sql,date,version);
    return {date,version,targetVersion:target,staff:plan.staff,lessons:plan.lessons,current:{staff:prior.staff,lessons:prior.lessons,
      ...(prior.customClasses ? {customClasses:prior.customClasses} : {}),
      ...(prior.emptyClasses ? {emptyClasses:prior.emptyClasses} : {})},
      previewSetup:previewSetup(prior,plan,true)};
  }
  if (action==='movePlan') {
    check(!plan.worksheet?.notes.length && !plan.worksheet?.entries.length,
      'This plan has dated instructions. Keep the original and import a reviewed file on the new date.');
    checkUser(user,destination);
    const dest=noticeRoster(sql,destination,destination);
    guard(destination,dest);
    checkMoveBreaks(data.days?.[date],dest.days?.[destination],plan);
    // Persist the expiry shown in access() before the new draft arrives.
    // Reinstating a sponsor must never grant access to the moved plan.
    sql.exec(`UPDATE stapler_requests SET status='expired',decidedAt=?,decidedBy=?
      WHERE day=? AND status IN ('pending','approved')
        AND NOT EXISTS (SELECT 1 FROM json_each(?) WHERE value=stapler_requests.sponsor)`,
      now,user.email,destination,JSON.stringify(sponsors(sql,dest,destination)));
    check(destination!==date && !current(sql,destination).history.length &&
      !dest.days?.[destination]?.lessons?.some(row=>row.suspended) &&
      !first(sql,"SELECT 1 FROM stapler_requests WHERE day=? AND status IN ('pending','approved')",destination),
      'Choose an empty destination without planning requests.',409);
    const copy=independentPlan(sql,destination,plan,initialPlan(sql,date,state));
    validated(destination,copy.staff,copy.lessons,copy);
    save(sql,destination,0,user.email,now,'Moved draft',null,copy);
    if (name) sql.exec('INSERT INTO stapler_names VALUES(?,?,?,?)',destination,name,user.email,now);
  }
  const kind=dateActions[action];
  sql.exec("UPDATE stapler_requests SET status='expired',decidedAt=?,decidedBy=? WHERE day=? AND status IN ('pending','approved')",now,user.email,date);
  const next=action==='resetPlan' ? {...plan,lessons:[]} : plan;
  if (action==='resetPlan') delete next.worksheet;
  if (requestId) next.dateReceipt={id:requestId,...(action==='movePlan' ? {destination} : {}),
    ...(recovering ? {targetVersion:target} : {})};
  save(sql,date,version+1,user.email,now,kind,version,next);
  return {date,version:version+1,kind,...(requestId ? {requestId} : {})};
}

function configure(plan,body,{visitorAlias,directory,contact}={}) {
  check(Array.isArray(plan.members),'This older plan needs its original staff links.',409);
  const next={...plan,staff:[...plan.staff],members:[...plan.members]};
  if (hasTiming(body)) {
    delete next.starts;
    delete next.ends;
    delete next.endOfDayMinutes;
    if (body.starts===null) check(body.ends===undefined && body.endOfDayMinutes===undefined,
      'Reset all period times together.');
    else Object.assign(next,timing(body));
  } else {
    let name=typeof body.teacher==='string' && body.teacher.trim();
    const link=body.link===true;
    check(name && name.length<=(link ? 120 : 100) && !/[\x00-\x1f\x7f]/.test(name),'Enter a teacher name.');
    const sameName=next.staff.find(p=>staffKey(p.name)===staffKey(name));
    // Old clients submitted only the exact name. New clients explicitly
    // select the guest alias, even for a spelling change or a new suffix.
    let old;
    if (body.guestAlias!==undefined) {
      old=next.staff.find(p=>p.id===body.guestAlias);
      check(link && old?.guest && next.members.some(m=>m.alias===old.id && m.guest),
        'Choose a current guest teacher to link.',409);
    } else if (link && body.edition===undefined && sameName?.guest) old=sameName;
    check(!sameName || old===sameName,'That name is already in the plan.');
    check(old || next.staff.length<400,'The plan already has 400 teachers.');
    const alias=old?.id || visitorAlias || crypto.randomUUID();
    let member;
    if (contact) {
      check(!next.members.some(m=>m.id===contact.id),'That contact is already linked to this plan.',409);
      name=contact.name;
      member={id:contact.id,alias,group:'Excluded',contactSupport:true};
    } else if (link) {
      if (body.guestAlias!==undefined || body.edition!==undefined)
        check(directory && body.edition===directory.edition,'Refresh the plan and choose the published teacher again.',409);
      const person=directory?.rows.find(p=>staffKey(p.name)===staffKey(name));
      check(person && !next.members.some(m=>m.id===person.id),
        'Use a unique eligible published Deploy name that is not already linked.');
      name=person.name;
      member={id:person.id,alias,group:person.group,fromDeploy:true,...openingCap(person)};
    } else member={id:crypto.randomUUID(),alias,group:'EO',guest:true};
    const staff={id:alias,name,...(member.guest?{guest:true}:{})};
    if (old) {
      if(plan.worksheet) next.worksheet=separateInstructions(plan.worksheet,plan.staff,
        e=>e.teachers.includes(alias),'Teacher link changed');
      next.staff[next.staff.indexOf(old)]=staff;
      next.members[next.members.findIndex(m=>m.alias===alias)]=member;
    } else {
      next.staff.push(staff);
      next.members.push(member);
    }
  }
  return next;
}

// Classic sends the final cards (including moves after a class edit). Replay
// only the explicit catalogue edits against the locked revision. Include
// original card labels in collision checks without rewriting each card for
// every operation. Ordinary file imports have no authority to remove a row.
function changedClasses(plan,changes) {
  const remaining=new Set(plan.customClasses || []);
  check(Array.isArray(changes) && changes.length && changes.length<=remaining.size,
    'Choose changes to existing custom classes.');
  let catalogue={customClasses:plan.customClasses,emptyClasses:plannerClasses(plan.lessons,plan.emptyClasses),lessons:[]};
  for (const edit of changes) {
    check(edit && ['rename','delete'].includes(edit.action) && remaining.delete(edit.name) &&
      Object.keys(edit).every(key=>key==='action' || key==='name' || (key==='next' && edit.action==='rename')),
      'Choose one change per existing custom class.');
    try { catalogue=changeClass(catalogue,edit); }
    catch (error) { throw new Problem(error.message); }
  }
  return catalogue.customClasses;
}

// Restore only reviewed planning fields. Existing staff links, the school
// timetable and confirmation history remain under the server's control.
function restoreSetup(plan,setup) {
  check(setup && typeof setup==='object' && Object.keys(setup).every(key=>
    ['customClasses','emptyClasses','formLevels','starts','ends','endOfDayMinutes','guests','classChanges'].includes(key)),'Check the imported plan settings.');
  const {customClasses,emptyClasses,guests=[],starts}=setup;
  check(validClasses(customClasses) && validClasses(emptyClasses,1000) &&
    validClasses([...customClasses,...emptyClasses],1000),'Check imported class names.');
  const required=setup.classChanges===undefined ? plan.customClasses || [] : changedClasses(plan,setup.classChanges);
  check(required.every((name,i)=>setup.classChanges ? customClasses[i]===name : customClasses.includes(name)) &&
    (plan.emptyClasses || []).every(name=>emptyClasses.includes(name)),
    'Class import cannot remove existing classes. Refresh the plan before importing.');
  check(Array.isArray(guests) && guests.length<=400 && starts!==null,'Check imported staff and times.');
  const {formLevels=plan.formLevels}=setup;
  if (formLevels!==undefined) {
    check(validFormLevels(formLevels,customClasses),'Check the form levels and custom classes.');
    const retained=new Map(formLevels.map(f=>[f.name,f.level]));
    const regular=new Set(emptyClasses);
    check(formLevels.every(f=>regular.has(f.name)) &&
      (plan.formLevels || []).every(f=>retained.get(f.name)===f.level),
      'Keep existing form levels and include each form in the regular class list.');
  }
  let next={...plan,customClasses,emptyClasses,...(formLevels ? {formLevels} : {})};
  if (hasTiming(setup)) next=configure(next,setup);
  for (const guest of guests) {
    const id=guest?.id;
    check(typeof id==='string' && id.startsWith('guest_') && uuid(id.slice(6)) &&
      !next.staff.some(p=>p.id===id) && Object.keys(guest).every(k=>['id','name'].includes(k)),
      'Check the imported guest teacher.');
    next=configure(next,{teacher:guest.name},{visitorAlias:id});
  }
  return next;
}

// Rehearsal has no historical school clock. It can still check the number
// and duration of periods, gaps, and that the last period ends the day.
function schoolIntervals(plan,starts) {
  if (plan.starts?.length!==17) return false;
  try { return same(planTiming(plan),planTiming({starts})); }
  catch { return false; }
}
export function applicationSetupIssue(plan,starts=plan.starts) {
  if (hasTiming(plan) && !schoolIntervals(plan,starts))
    return 'Custom times differ from Roster. Use school times before applying this plan.';
  const guests=new Set(plan.staff.filter(p=>p.guest).map(p=>p.id));
  for (const member of plan.members || []) if (member.guest) guests.add(member.alias);
  if (plan.lessons.some(l=>operationalLesson(l) &&
    (l.teachers.some(id=>guests.has(id)) || l.coverFor?.some(id=>guests.has(id)))))
    return 'Link custom teachers to Deploy or reassign their lessons before applying.';
  return '';
}
function setupIssue(sql,plan) {
  const starts=preferences(sql).timing.periodStarts;
  try { planTiming({starts}); }
  catch (error) { return 'Check Roster school times. '+error.message; }
  return applicationSetupIssue(plan,starts);
}

// A day plan stays self contained. This private version zero stamp is only
// for an optional administrator export. It never supplies the plan grid,
// controls recovery or changes which lessons can be applied.
function weekBasis(source,date) {
  const week=source?.sources.find(row=>row.date===date)?.week;
  if (!uuid(source?.importId) || !['single','odd','even'].includes(week)) return;
  const {importId,reuseBatch}=source;
  if (reuseBatch!==undefined && !uuid(reuseBatch)) return;
  return {importId,week,...(reuseBatch ? {reuseBatch} : {})};
}

// A date can be edited after import. The working day and the actual
// import are separate choices. Never infer identity from display names.
function uploadedStart(sql,date,day,previewSource=false) {
  try {
    const weeks=sourceWeeks(sql,date,true);
    if (!weeks) return;
    const stamp=weekBasis(weeks,date);
    if (!stamp || !day || (day.staplerDate && !previewSource)) return null;
    const {day:original,staffIds}=checkedImportDay(weeks,date,weeks.load());
    const people=new Map(day.staff.map(person=>[person.id,person]));
    const staff=staffIds.map(id=>people.get(id));
    if (people.size!==day.staff.length || staff.some(p=>!p || p.group==='Daily ad hoc' || p.baseline===false))
      return null;
    if (original.lessons.some(l=>periods(l.periods).some(p=>p>16))) return null;
    const fields=l=>[l.id,l.subject,l.className,!!l.groupOnly,l.venue||'',String(l.periods),l.teachers,!!l.suspended];
    const details={week:stamp.week,reused:!!stamp.reuseBatch,teachers:staff.length,
      lessons:original.lessons.length,breaks:seedBreaks(original,original.lessons).length-original.lessons.length,
      changed:!same(original.lessons.map(fields),day.lessons.map(fields)) ||
        !same(staffIds,day.staff.filter(person=>person.group!=='Daily ad hoc').map(person=>person.id))};
    return {stamp,details,day:{...original,staff}};
  } catch {
    // A missing or damaged upload cannot invalidate a working timetable.
    return null;
  }
}

function startingGrid(startDay,plan) {
  // Save explicit absence of a catalogue or default too. A later import
  // cannot fill either gap for an existing plan.
  const forms=recessForms({formClasses:startDay.formClasses}).map(({name,level,venue,suffix})=>({name,level,venue,suffix}));
  const classSource={forms,...(startDay.baselineRecess && {defaults:structuredClone(startDay.baselineRecess)})};
  const initial={...plan,classSource,lessons:seedBreaks(startDay,plan.lessons)};
  if (startDay.formClasses?.length) {
    // Keep the dated rows even after the final lesson or recess is removed.
    // Form names identify the rows. Preserve each card's source spelling.
    const catalogue=forms.map(form=>form.name);
    if (catalogue.length) {
      check(validClasses(catalogue,1000),'Check the form class names before copying.');
      initial.emptyClasses=catalogue;
      // A teacher's lesson label cannot establish a form level. Freeze
      // only dated records and leave historic plans untouched.
      const verified=startDay.formClasses.filter(f=>!f.adhoc && f.traditional!==false && Number.isInteger(f.level));
      initial.formLevels=recessForms({formClasses:verified}).map(({name,level})=>({name,level}));
      check(validFormLevels(initial.formLevels),'Check the form names and levels before copying.');
    }
  }
  return initial;
}

function exportWeek(sql,user,date,day,initial,plan,state) {
  const missing='The original import cannot be verified. Export the day instead.';
  const identity='Check the original teachers and any added or renamed staff. Export the day instead.';
  const clock='The period times do not match this plan. Export the day instead.';
  const source=sourceWeeks(sql,date,true);
  check(day && state.history.at(-1)?.kind==='Day timetable' && initial?.weekBasis &&
    same(weekBasis(source,date),initial.weekBasis),missing,409);
  const saved=source.load();
  const week=initial.weekBasis.week;
  check(saved.days.some(row=>row.date===date && row.week===week),missing,409);
  const school=preferences(sql).timing.periodStarts;
  const starts=Array.from({length:17},(_,p)=>school[p]);
  check((saved.maxPeriod===undefined || saved.maxPeriod===16) &&
    schoolIntervals(initial.starts ? initial : {starts:initial.initialStarts},starts) &&
    (!hasTiming(plan) || schoolIntervals(plan,starts)),clock,409);

  // The normal timetable projection deliberately changes aliases every
  // day. Use private stable IDs to give this workbook a consistent roster.
  // Added guests must stay separate even when their labels look identical.
  const originals=new Map(initial.members?.map(m=>[m.id,m.alias]));
  const members=new Map(plan.members?.map(m=>[m.id,m]));
  const people=new Map(plan.staff.map(p=>[p.id,p]));
  const ids=new Set(saved.staffIds);
  check(ids.size===saved.staffIds.length && originals.size && originals.size===initial.staff.length &&
    [...originals.keys()].every(id=>ids.has(id)) && members.size===plan.staff.length &&
    people.size===plan.staff.length && (saved.names===undefined ||
      (Array.isArray(saved.names) && saved.names.length===ids.size)),identity,409);
  const labels=new Set();
  const imported=saved.staffIds.map((id,i)=>{
    const name=saved.names ? saved.names[i] : day.staff.find(p=>p.id===id)?.name;
    const key=staffKey(name);
    const member=members.get(id);
    const person=people.get(member?.alias);
    check(typeof name==='string' && key && !labels.has(key),identity,409);
    labels.add(key);
    if (member) check(originals.get(id)===member.alias && !member.guest && person &&
      !person.guest && staffKey(person.name)===key && !ids.has(member.alias) && !members.has(member.alias),identity,409);
    else check(!originals.has(id),identity,409);
    return {id:member?.alias || crypto.randomUUID(),name};
  });
  const linked=new Map(imported.map(p=>[staffKey(p.name),p.id]));
  for (const person of plan.staff) {
    const id=linked.get(staffKey(person.name));
    check(!id || id===person.id,identity,409);
  }
  const pattern=teacherPattern(sql,user,date,undefined,'all',{...source,load:()=>saved});
  const days=pattern.days.filter(row=>row.week===week);
  check(pattern.patternSource==='Original import' && pattern.week===week &&
    days.some(row=>row.date===date),missing,409);
  check(days.length>1,'No other imported weekday is available for this week. Export the day instead.',409);
  for (const row of days) {
    // All imported staff are projected, including those without lessons.
    // Reject reordered or incomplete rows before remapping the day aliases.
    check(row.staff.length===imported.length && row.staff.every((p,i)=>p.name===imported[i].name),identity,409);
    const aliases=new Map(row.staff.map((p,i)=>[p.id,imported[i].id]));
    row.staff=imported;
    for (const card of row.lessons) {
      check(card.teachers.every(id=>aliases.has(id)),identity,409);
      card.teachers=card.teachers.map(id=>aliases.get(id));
    }
  }
  return {date,week,days,starts,planVersion:state.version,patternSource:pattern.patternSource};
}

function current(sql,date) {
  const history=[...sql.exec(`SELECT version,actor AS "by",at,kind,source FROM stapler_versions
    WHERE day=? ORDER BY version DESC`,date)];
  const version=history[0]?.version || 0;
  const {appliedVersion,initialVersion}=first(sql,
    'SELECT MAX(version) AS appliedVersion, MIN(version) AS initialVersion FROM stapler_applied WHERE day=?',date);
  const last=history.find(row=>row.kind==='confirm' || boundary.includes(row.kind));
  const confirmedVersion=last?.kind==='confirm' ? last.version : null;
  return {history,version,appliedVersion,initialVersion,confirmedVersion};
}
const manages = (user,data,date) => user.role==='admin' || !!data.onDuty?.[date]?.includes(user.email);
// A confirmed date is a possible starting point, never a live link.
// Access must cover both dates at the moment the copy is made.
function copies(sql,user,date,data) {
  return [...sql.exec(`SELECT day AS date,MAX(version) AS version FROM stapler_versions
    WHERE kind='confirm' AND day<>? GROUP BY day ORDER BY day DESC`,date)]
    .filter(row=>manages(user,data,row.date) && current(sql,row.date).confirmedVersion===row.version);
}
function copyPlan(sql,user,date,data,copy) {
  checkUser(user,copy.date);
  check(manages(user,data,copy.date) && manages(user,data,date),'Manage both dates to copy a plan.',403);
  const state=current(sql,copy.date);
  check(copy.date!==date && Number.isSafeInteger(copy.version) && copy.version>0 &&
    state.confirmedVersion===copy.version,'Check the confirmed date and version again.',409);
  return independentPlan(sql,date,read(sql,copy.date,copy.version),initialPlan(sql,copy.date,state));
}
function independentPlan(sql,date,plan,initial) {
  check(Array.isArray(plan.members),'Check the staff of this earlier version before copying.',409);
  const members=new Map(reviewedMembers(plan.members,initial).map(m=>[m.alias,m]));
  const staff=plan.staff.map(p=>{
    const member=members.get(p.id);
    check(member?.id,'Check the staff for the selected plan.',409);
    return {...member,name:p.name};
  });
  const cardIds=new Map(plan.lessons.map(row=>[row.id,crypto.randomUUID()]));
  const lessons=plan.lessons.map(l=>({...l,id:cardIds.get(l.id),teachers:l.teachers.map(id=>members.get(id)?.id)}));
  const snapshot=source(sql,date,{staff,lessons},false);
  const aliases=new Map(snapshot.members.map(m=>[m.id,m.alias]));
  snapshot.lessons.forEach((row,i)=>{
    const {pit,mat,recess,defaultPeriods,coverFor}=lessons[i];
    if (lessons[i].coverRefs) row.coverRefs=remapCoverRefs(lessons[i],id=>cardIds.get(id));
    if (coverFor) row.coverFor=coverFor.map(id=>aliases.get(members.get(id)?.id));
    if (pit) row.pit=true;
    if (mat) row.mat=mat;
    if (recess) Object.assign(row,{recess,defaultPeriods});
  });
  Object.assign(snapshot,timing(plan));
  if (plan.customClasses) snapshot.customClasses=plan.customClasses;
  if (plan.emptyClasses) snapshot.emptyClasses=plan.emptyClasses;
  if (plan.formLevels) snapshot.formLevels=plan.formLevels;
  for (const guest of plan.members.filter(m=>m.guest)) {
    const entry=snapshot.members.find(m=>m.id===guest.id);
    entry.guest=true;
    snapshot.staff.find(p=>p.id===entry.alias).guest=true;
  }
  return snapshot;
}
function sponsors(sql,data,date) {
  const admins=[...sql.exec("SELECT email FROM module_members WHERE module='roster' AND role='admin'")];
  return [...new Set([...(data.onDuty?.[date] || []),...admins.map(r=>r.email)])].filter(schoolEmail);
}
// Run inside the duty save. Reading a date must never change a request.
// Check both sides so adding someone back cannot reactivate an earlier grant.
export function retireDutyRequests(sql,before,after,actor,now) {
  const prior=before.onDuty || {}, next=after.onDuty || {};
  const changed=new Set([...Object.keys(prior),...Object.keys(next)].filter(d=>!same(prior[d],next[d])));
  if (!changed.size || !first(sql,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='stapler_requests'")) return;
  const admins=new Set([...sql.exec("SELECT email FROM module_members WHERE module='roster' AND role='admin'")].map(r=>r.email));
  const active=(day,email)=>admins.has(email) || next[day]?.includes(email);
  const rows=[...sql.exec("SELECT id,day,sponsor FROM stapler_requests WHERE status IN ('approved','pending')")];
  for (const {id,day,sponsor} of rows) {
    if (!changed.has(day) || admins.has(sponsor)) continue;
    if (prior[day]?.includes(sponsor) && next[day]?.includes(sponsor)) continue;
    sql.exec("UPDATE stapler_requests SET status='expired',decidedBy=?,decidedAt=? WHERE id=?",actor,now,id);
  }
  for (const {day,owner} of [...sql.exec('SELECT day,owner FROM stapler_locks')]) {
    if (!changed.has(day) || active(day,owner)) continue;
    if (!first(sql,"SELECT 1 FROM stapler_requests WHERE day=? AND email=? AND status='approved'",day,owner))
      sql.exec('DELETE FROM stapler_locks WHERE day=? AND owner=?',day,owner);
  }
}
// A plan lives through ordinary revisions, including rename and confirmation.
// Lifecycle events start another history even when the date stays the same.
const startExpression=`COALESCE(MAX(CASE WHEN kind IN ('Deleted','Moved','Restored','Reset','Recovered')
  THEN version END), MIN(version), -1)`;
function planStart(sql,date) {
  return first(sql,`SELECT ${startExpression} AS start FROM stapler_versions WHERE day=?`,date).start;
}
function bindStart(sql,date,request,actor,now) {
  if (request) sql.exec('UPDATE stapler_grants SET firstVersion=0 WHERE request=? AND firstVersion=-1',request);
  sql.exec(`UPDATE stapler_requests SET status='expired',decidedBy=?,decidedAt=?
    WHERE day=? AND id<>? AND status IN ('approved','pending')`,actor,now,date,request || '');
}

export function retireMemberRequests(sql,changed,actor,now,removedMember) {
  if (!changed.length || !first(sql,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='stapler_requests'")) return;
  const {onDuty={}}=noticeRoster(sql,'','',true);
  const admins=new Set([...sql.exec("SELECT email FROM module_members WHERE module='roster' AND role='admin'")].map(r=>r.email));
  const manager=(day,email)=>admins.has(email) || onDuty[day]?.includes(email);
  const affected=new Set(changed);
  for (const {day,id,email,sponsor} of [...sql.exec("SELECT * FROM stapler_requests WHERE status IN ('pending','approved')")]) {
    if (!(removedMember && affected.has(email)) && !(affected.has(sponsor) && !manager(day,sponsor))) continue;
    sql.exec("UPDATE stapler_requests SET status='expired',decidedBy=?,decidedAt=? WHERE id=?",actor,now,id);
    if (!manager(day,email) || removedMember && affected.has(email))
      sql.exec('DELETE FROM stapler_locks WHERE day=? AND owner=?',day,email);
  }
  for (const {day,owner} of [...sql.exec('SELECT day,owner FROM stapler_locks')])
    if (affected.has(owner) && (removedMember || !manager(day,owner)))
      sql.exec('DELETE FROM stapler_locks WHERE day=? AND owner=?',day,owner);
}
function access(sql,user,date,data,now) {
  const {email,role}=user, manager=manages(user,data,date);
  const options=sponsors(sql,data,date);
  const upcoming=date>=new Date(now+8*3600000).toISOString().slice(0,10);
  const start=planStart(sql,date);
  const requests=[...sql.exec(`SELECT id,email,sponsor,status,g.firstVersion,
    (SELECT comment FROM stapler_comments c WHERE c.request=r.id AND c.status=r.status) AS comment FROM stapler_requests r
    LEFT JOIN stapler_grants g ON g.request=r.id
    WHERE day=? AND (email=? OR sponsor=? OR ?=1) ORDER BY created DESC,r.rowid DESC`,
    date,email,manager ? email : '',Number(role==='admin'))];
  for (const r of requests) {
    if (['pending','approved'].includes(r.status) && (!upcoming || !options.includes(r.sponsor) || r.firstVersion!==start))
      r.status='expired';
    delete r.firstVersion;
    if (!r.comment || r.status==='expired') delete r.comment;
  }
  const active=requests.find(r=>r.email===email && ['pending','approved'].includes(r.status));
  const permitted=manager || active?.status==='approved';
  // A sponsor may expose this date's plan, never fetch the entire Deploy
  // directory simply by approving a request on an empty date.
  const writable=upcoming && (manager || data.days?.[date]?.staff.some(p=>p.group!=='Daily ad hoc') ||
    !!first(sql,'SELECT 1 FROM stapler_chunks WHERE day=?',date));
  return {
    permitted, sponsors:options, requests, canSponsor:manager && upcoming,
    ...(!manager && permitted && {planGrant:active.id,planStart:start}),
    ...(!manager && permitted && writable &&
      first(sql,'SELECT 1 FROM stapler_activation_grants WHERE request=?',active.id) && {canApplyPlan:true}),
    canRequest:upcoming && !manager && !active && !!options.length,
    canEdit:writable && permitted,canConfirm:writable && permitted,canApply:writable && manager,
  };
}
function authority(sql,user,date,body,rights,now) {
  if (body.action==='request') {
    check(rights.canRequest && rights.sponsors.includes(body.sponsor) && body.sponsor!==user.email,
      'Choose an available sponsor for this date.',403);
    sql.exec("UPDATE stapler_requests SET status='expired' WHERE day=? AND email=? AND status IN ('pending','approved')",
      date,user.email);
    // An earlier grant without provable plan scope may still have a live
    // lease. A new approval must never revive its tab or editing token.
    sql.exec('DELETE FROM stapler_locks WHERE day=? AND owner=?',date,user.email);
    const id=crypto.randomUUID();
    sql.exec("INSERT INTO stapler_requests VALUES(?,?,?,?,'pending',?,NULL,NULL)",
      id,date,user.email,body.sponsor,now);
    sql.exec('INSERT INTO stapler_grants(request,firstVersion) VALUES(?,?)',id,planStart(sql,date));
    return;
  }
  const row=rights.requests.find(r=>r.id===body.id);
  check(rights.canSponsor && row && row.email!==user.email &&
    (user.role==='admin' || row.sponsor===user.email),'Only the sponsor or an administrator may decide.',403);
  const {decision,comment=''}=body;
  check(typeof comment==='string' && comment.length<=500 && !/[\x00-\x1F]/.test(comment),
    'Use one line and at most 500 characters for the comment.');
  check(['approve','reject','revoke'].includes(decision),'Choose an access decision.');
  check(row.status===(decision==='revoke'?'approved':'pending') &&
    (decision!=='approve' || rights.sponsors.includes(row.sponsor)),'The request changed. Refresh the date.',409);
  const status=decision==='approve'?'approved':decision==='reject'?'rejected':'revoked';
  sql.exec('UPDATE stapler_requests SET status=?,decidedBy=?,decidedAt=? WHERE id=?',status,user.email,now,row.id);
  if (decision==='approve')
    sql.exec('UPDATE stapler_grants SET approvedBy=?,approvedAt=? WHERE request=?',user.email,now,row.id);
  if (decision==='approve' && body.allowApply===true)
    sql.exec('INSERT INTO stapler_activation_grants VALUES(?)',row.id);
  if (comment.trim()) sql.exec('INSERT INTO stapler_comments(request,status,comment) VALUES(?,?,?)',row.id,status,comment.trim());
  // A grant can predate the planner's own duty or administrator role.
  // Revoking it must not take away their independent editing authority.
  if (decision==='revoke' && !rights.sponsors.includes(row.email))
    sql.exec('DELETE FROM stapler_locks WHERE day=? AND owner=?',date,row.email);
}

// Date summaries never include staff, lock owners, requesters or lesson content.
// Match the per-date access check, including sponsor expiry at Singapore midnight.
function planningDates(sql,user,now) {
  const data=staplerIndex(sql,user);
  const today=new Date(now+8*3600000).toISOString().slice(0,10);
  const admins=new Set([...sql.exec("SELECT email FROM module_members WHERE module='roster' AND role='admin'")]
    .map(row=>row.email));
  const requesters=new Map(), pending=new Map(), requests=new Set();
  const plans=new Map();
  for (const row of sql.exec(`SELECT day,${startExpression} AS start,MAX(version) AS version,
      MAX(CASE WHEN kind='confirm' THEN version END) AS confirmedVersion
      FROM stapler_versions GROUP BY day`)) plans.set(row.day,row);
  for (const r of sql.exec(`SELECT day,email,sponsor,status,g.firstVersion FROM stapler_requests r
    LEFT JOIN stapler_grants g ON g.request=r.id
    WHERE day>=? AND (email=? OR (status IN ('pending','approved') AND (sponsor=? OR ?=1)))
    ORDER BY created DESC,r.rowid DESC`,today,user.email,user.email,Number(user.role==='admin'))) {
    if (['approved','pending'].includes(r.status)) {
      if (r.firstVersion!==(plans.get(r.day)?.start ?? -1) || !schoolEmail(r.sponsor) ||
          !(admins.has(r.sponsor) || data.onDuty[r.day]?.includes(r.sponsor))) r.status='expired';
    }
    if (['rejected','revoked','expired'].includes(r.status)) {
      if (r.email===user.email && !manages(user,data,r.day) && !requesters.has(r.day)) {
        requesters.set(r.day,r.status);
        requests.add(r.day);
      }
      continue;
    }
    if (r.email===user.email) {
      if (!requesters.has(r.day)) requesters.set(r.day,r.status);
    } else {
      if (!manages(user,data,r.day)) continue;
      if (r.status==='pending') pending.set(r.day,(pending.get(r.day)||0)+1);
    }
    requests.add(r.day);
  }
  const applied=new Map([...sql.exec('SELECT day,MAX(version) AS version FROM stapler_applied GROUP BY day')]
    .map(r=>[r.day,r.version]));
  const suspended=new Set(data.suspendedDates), staff=new Set(data.planningStaffDates);
  const names=new Map([...sql.exec('SELECT day,name FROM stapler_names')].map(r=>[r.day,r.name]));
  const locked=new Set([...sql.exec('SELECT day FROM stapler_locks WHERE expiresAt>?',now)].map(r=>r.day));
  const dates=[], deleted=[], resets=[], events=new Map();
  for (const row of sql.exec(`SELECT event.day,event.version,event.kind,event.source,event.at,
      prior.kind AS sourceKind FROM stapler_versions event LEFT JOIN stapler_versions prior
      ON prior.day=event.day AND prior.version=event.source
      WHERE event.kind IN ('Deleted','Moved','Restored','Reset','Recovered') ORDER BY event.version DESC`)) {
    if (!events.has(row.day)) events.set(row.day,[]);
    events.get(row.day).push(row);
  }
  for (const date of [...new Set([...plans.keys(),...applied.keys(),...suspended,...requests])].sort().reverse()) {
    const manager=manages(user,data,date);
    if (events.has(date)) {
      const latest=events.get(date)[0];
      if (latest.version>plans.get(date).confirmedVersion) plans.get(date).confirmedVersion=null;
      const item={date,name:names.get(date)||'',version:plans.get(date).version,editing:locked.has(date)};
      if (removed(latest.kind)) {
        if (manager) deleted.push({...item,at:latest.at});
        continue;
      }
      if (manager) for (const row of events.get(date)) {
        if (['Reset','Recovered'].includes(row.kind))
          resets.push({...item,at:row.at,targetVersion:row.source,applied:applied.has(date),
            ...(row.sourceKind ? {originallyConfirmed:row.sourceKind==='confirm'} : {})});
      }
    }
    const requestStatus=requesters.get(date) || null;
    const permitted=manager || requestStatus==='approved';
    if (!permitted && !requestStatus) continue;
    const plan=permitted && plans.get(date);
    const canApply=manager && date>=today;
    dates.push({date,name:plan ? names.get(date) || '' : '',editing:!!plan && locked.has(date),
      version:plan?.version ?? 0,confirmedVersion:plan?.confirmedVersion ?? null,
      appliedVersion:permitted && (manager || applied.get(date)>=plan?.start) ? applied.get(date) ?? null : null,initialised:!!plan,
      canEdit:canApply || (permitted && date>=today && (!!plan || staff.has(date))),canApply,
      ...(manager && date<today && plan ? {canPreviewUpload:true} : {}),
      operational:permitted && (suspended.has(date) || applied.has(date)),
      requestStatus,pendingCount:pending.get(date) || 0});
  }
  const publishedDates=mySuspensions(sql,user,today,applied);
  return {dates,deleted,resets,today,...(publishedDates.length ? {publishedDates} : {}),managedDates:Object.keys(data.onDuty || {}).filter(day=>day>=today && data.onDuty[day]?.includes(user.email))};
}

// Period settings change independently of the Roster revision. Compare
// the exact hours reviewed in the planner before using that review.
function reviewedClock(sql,expected) {
  const hours=preferences(sql).timing.periodStarts;
  const starts=Array.from({length:17},(_,p)=>hours[p]);
  check(expected===undefined || same(expected,starts),'School times changed. Refresh Roster and review the plan again.',409);
  return starts;
}

export function stapler(sql,user,body,revision,now=Date.now()) {
  const {date,action}=body || {};
  checkUser(user,date);
  check(body.worksheet===undefined || ['validate','save'].includes(action),'Only a dated draft accepts worksheet notes.');
  setup(sql);
  if (body.snapshot!==undefined) check(['read','absences'].includes(action) &&
    ['confirmed','applied'].includes(body.snapshot),'Choose a saved timetable to preview.');
  // A saved plan's source preview is strictly read only. It is separate
  // from the one time choice to seed a date from the original upload.
  if (body.previewSource!==undefined)
    check(body.previewSource===true && action==='read' && body.snapshot===undefined &&
      body.upload===undefined && body.copyLessons===undefined,'Choose only a baseline preview.');
  if (action==='dates') return {...planningDates(sql,user,now),revision};
  const data=noticeRoster(sql,date,date);
  if (Object.hasOwn(dateActions,action) || ['reviewReset','prepareDateChange','checkDateChange'].includes(action))
    return lifecycle(sql,user,body,now,data);
  check(!removed(first(sql,'SELECT kind FROM stapler_versions WHERE day=? ORDER BY version DESC LIMIT 1',date)?.kind),
    'Plan unavailable. Return to suspension dates.',409);
  if (action==='reviewLock' || action==='releaseAbandoned') {
    check(user.role==='admin','Only an administrator can release an abandoned lock.',403);
    const lock=held(sql,date,now), {version}=current(sql,date);
    check(lock && version===body.version,'Editing changed. Refresh dates.',409);
    const {fence,owner,expiresAt}=lock;
    if (action==='reviewLock') return {date,version,lock:{fence,owner,expiresAt}};
    check(body.lock?.fence===fence && body.lock.owner===owner && body.lock.expiresAt===expiresAt,
      'The editor changed or renewed the lock. Refresh dates.',409);
    sql.exec('DELETE FROM stapler_locks WHERE day=? AND token=?',date,lock.token);
    return {released:true,date,version};
  }
  let rights=access(sql,user,date,data,now);
  if (action==='request' || action==='decide') {
    authority(sql,user,date,body,rights,now);
    rights=access(sql,user,date,data,now);
  }
  if (body.previewSource)
    check(manages(user,data,date),'Only a date manager can preview the uploaded baseline.',403);
  const {permitted,...publicRights}=rights;
  const output={date,revision,...publicRights,version:0,confirmedVersion:null,appliedVersion:null,
    blocked:'',lock:null,staff:[],startLessons:[],lessons:[],history:[],initialised:false};
  if (!permitted) {
    check(['read','request','decide'].includes(action),'Request a sponsor for this date.',403);
    return output;
  }
  output.schoolPeriodStarts=reviewedClock(sql,body.reviewedStarts);
  let state=current(sql,date);
  if (body.snapshot) {
    const selected=body.snapshot==='confirmed' ? state.confirmedVersion : state.appliedVersion;
    check(!rights.planGrant || selected>=rights.planStart,'Choose a revision of the approved plan.',403);
    check(selected && body.version===selected,'This revision changed. Refresh suspension dates.',409);
    output.savedVersion=state.version;
    state={...state,version:selected};
    output.canEdit=output.canConfirm=false;
    delete output.canApplyPlan;
  }
  const day=data.days?.[date];
  const original=initialPlan(sql,date,state);
  let initial=rights.planStart>0 ? read(sql,date,rights.planStart) : original;
  let proposedSetup;
  const published=staffDirectory(sql,day);
  let plan=state.version ? read(sql,date,state.version) : initial;
  if (action==='reviewHistory') {
    check(manages(user,data,date),'Only a date manager can inspect this history without editing.',403);
    const {targetVersion}=body;
    check(initial && body.version===state.version && revision===body.revision &&
      Number.isSafeInteger(targetVersion) && targetVersion>=0 && targetVersion<state.version &&
      (targetVersion===0 || state.history.some(row=>row.version===targetVersion)),
      'Refresh this date and choose an earlier saved version.',409);
    const archived=targetVersion===0 ? initial : read(sql,date,targetVersion);
    return {date,version:state.version,revision,targetVersion,lessons:archived.lessons,
      previewSetup:{...previewSetup(plan,archived,true),canRestore:false,viewOnly:true}};
  }
  if (action==='exportWeek') {
    check(user.role==='admin' && rights.canApply,'Only an administrator can export a plan week.',403);
    check(body.version===state.version && body.revision===revision,'Refresh the plan before exporting its week.',409);
    try { return exportWeek(sql,user,date,day,initial,plan,state); }
    catch (error) {
      if (error instanceof Problem) throw error;
      throw new Problem('The original import cannot be verified. Export the day instead.',409);
    }
  }
  if (action==='absences') {
    check(rights.canApply,'Only a manager for this date may check absences.',403);
    check(initial && body.version===state.version,'Refresh the plan before checking absences.',409);
    try { return currentAbsences(sql,date,revision,state.version,now,plan,day); }
    catch { throw new Problem('Current absences are unavailable. Retry the check.',503); }
  }
  let startDay=day, upload;
  if (body.upload!==undefined || body.previewSource) {
    if (body.previewSource) {
      check(initial && state.version===body.version,'The plan changed. Refresh suspension dates.',409);
      upload=uploadedStart(sql,date,day,true);
      check(upload,'No verified upload for this date. The saved plan stays unchanged.',409);
    } else {
      check((action==='read' || (action==='acquire' && body.copyLessons===true)) && rights.canApply,
        'Only a date manager can start a new plan from the uploaded baseline.',403);
      check(!initial,'This date already has a plan. Refresh suspension dates.',409);
      upload=uploadedStart(sql,date,day);
      check(upload && same(upload.details,body.upload),'The uploaded baseline changed. Refresh the date and review it again.',409);
    }
    startDay=upload.day;
    if (action==='read') {
      check(body.revision===revision,'The timetable changed. Refresh the date before previewing.',409);
      const grid=startingGrid(startDay,source(sql,date,startDay,false));
      validated(date,grid.staff,grid.lessons,grid);
      // A preview is never a saved plan. Return only the original rows,
      // temporary aliases and timing needed by the read only renderer.
      return {date,revision,previewUpload:true,initialised:false,version:0,
        ...(body.previewSource ? {retainedVersion:state.version} : {}),
        canEdit:false,canApply:false,canConfirm:false,uploadedWeek:upload.stamp.week,
        staff:grid.staff,lessons:grid.lessons,emptyClasses:grid.emptyClasses,formLevels:grid.formLevels,
        rowOrder:plannerOrder(sql,grid,{weekBasis:upload.stamp}),
        schoolPeriodStarts:output.schoolPeriodStarts};
    }
  }
  if (!initial && rights.canApply && action==='read') {
    const available=uploadedStart(sql,date,day);
    if (available) output.upload=available.details;
    else if (available===null) output.uploadUnavailable=true;
  }
  const standalone=action==='acquire' && body.standalone===true;
  if (!plan && standalone) plan={staff:[],members:[],lessons:[]};
  if (!plan && !(action==='acquire' && body.copy)) plan=source(sql,date,startDay,rights.canApply && published);
  let lock=held(sql,date,now);
  let provisional;
  if (body.provisional!==undefined) {
    check(action==='configure' && rights.canEdit && rights.canApply && initial,
      'Only a date manager can create an inactive teacher.',403);
    requireLock(lock,user,body);
    check(!hasTiming(body),'Save staff and timing separately.');
    provisional=provisionalContact(sql,body,user.email,day,now);
    if (provisional.recorded)
      return stapler(sql,user,{date,action:'read'},revision,now);
  }
  let name=first(sql,'SELECT name FROM stapler_names WHERE day=?',date)?.name || '';
  if (!['read','request','decide'].includes(action)) {
    check(rights.canEdit,'Editing unavailable for this date.',403);
    if (!['release','renew'].includes(action))
      check(body.version===state.version,'The plan changed. Review again.',409);
    if (action==='acquire') {
      if (standalone || body.name!==undefined || hasTiming(body)) {
        check(rights.canApply,'Only plan managers may choose a name, staff or period times.',403);
        check(body.blank===true,'Choose a blank plan for this setup.');
      }
      check(!lock,'Another editing session holds this date.',409);
      check(!initial || (!body.blank && !body.copy && !body.copyLessons),'This date already has its own plan. Refresh to review it.',409);
      if (!initial) {
        check(body.revision===revision,'The starting timetable changed. Refresh and review it.',409);
        check([body.blank,body.copy,body.copyLessons].filter(Boolean).length===1 &&
          (body.blank===true || body.copy || body.copyLessons===true),'Choose one starting point.');
        if (body.copy) plan=copyPlan(sql,user,date,data,body.copy);
        check(plan.staff.length || (body.blank && rights.canApply),'Publish teachers in Deploy or add staff for this date first.');
        if (standalone || body.name!==undefined) name=planName(body.name);
        if (hasTiming(body)) {
          check(body.ends!==undefined && body.endOfDayMinutes!==undefined,
            'Choose explicit starts, ends and an end of day.');
          Object.assign(plan,timing(body));
        }
        if (body.copyLessons) check(plan.lessons.length,'There are no lessons to copy for this date.');
        // Store the explicitly chosen starting plan as a visible version.
        // Never copy a live comparison, mutable timetable or another plan’s source.
        initial=body.copyLessons ? startingGrid(startDay,plan) : {...plan,lessons:body.blank ? [] : plan.lessons};
        if (upload) {
          initial.weekBasis=upload.stamp;
          initial.fromUpload=true;
        } else if (body.copyLessons) {
          try {
            const stamp=weekBasis(sourceWeeks(sql,date,true),date);
            if (stamp) initial.weekBasis=stamp;
          } catch { /* A missing import cannot stop independent day planning. */ }
        }
        validated(date,initial.staff,initial.lessons,initial);
        const kind=body.blank ? 'Started blank' : body.copy ? 'Independent copy' : 'Day timetable';
        initial=save(sql,date,0,user.email,now,kind,null,initial);
        bindStart(sql,date,rights.planGrant,user.email,now);
        if (rights.planGrant) output.planStart=0;
        if (name) sql.exec('INSERT INTO stapler_names VALUES(?,?,?,?)',date,name,user.email,now);
        state=current(sql,date);
        plan=initial;
      }
      output.token=crypto.randomUUID();
      // A new row must have a distinct public reference even for immediate reacquisition
      // by the same editor. The private edit token never leaves the owning tab.
      sql.exec('DELETE FROM stapler_locks WHERE day=? AND expiresAt<=?',date,now);
      sql.exec('INSERT INTO stapler_locks(rowid,day,owner,token,expiresAt) VALUES(random(),?,?,?,?)',
        date,user.email,output.token,now+lease);
    } else {
      requireLock(lock,user,body);
      if (action==='configure') {
        check(rights.canApply && initial,'Only plan managers may change setup.',403);
        if (provisional) {
          plan=configure(plan,{teacher:provisional.name,edition:body.edition,
            guestAlias:body.guestAlias,link:true},{contact:provisional});
        } else if (body.classEdit!==undefined) {
          check(body.classEdit && typeof body.classEdit==='object','Choose a class action.');
          const original=plan;
          try { plan=changeClass(plan,body.classEdit); }
          catch (error) { throw new Problem(error.message); }
          if (plan.worksheet?.entries.length && body.classEdit.action!=='add') {
            // Only detach instructions affected by this class revision.
            const before=instructionStatus(plan.worksheet,original.lessons);
            const after=instructionStatus(plan.worksheet,plan.lessons);
            plan.worksheet=separateInstructions(plan.worksheet,plan.staff,
              (_,i)=>before[i] && !after[i],'Class changed');
          }
        } else if (body.contact!==undefined) {
          check(!hasTiming(body),'Save staff and timing separately.');
          plan=configure(plan,body,{contact:resolveContact(contactDirectory(sql,day),body)});
        } else plan=configure(plan,body,{directory:body.link===true ? published() : null});
        plan=pinBreakClock(sql,plan,plan.lessons);
        plan.lessons=validated(date,plan.staff,plan.lessons,plan);
        provisional?.save();
        save(sql,date,state.version+1,user.email,now,'configure',null,plan);
        state=current(sql,date);
      } else if (action==='rename') {
        check(rights.canApply && initial,'Only managers can name this plan.',403);
        check(body.previousName===name,'The plan name changed. Refresh the plan.',409);
        name=planName(body.name);
        sql.exec('INSERT OR REPLACE INTO stapler_names VALUES(?,?,?,?)',date,name,user.email,now);
      } else if (action==='release') sql.exec('DELETE FROM stapler_locks WHERE day=?',date);
      else if (action==='renew') sql.exec('UPDATE stapler_locks SET expiresAt=? WHERE day=?',now+lease,date);
      else {
        check(['save','validate','preview','revert','confirm'].includes(action),'Choose a planning action.');
        const target=['preview','revert'].includes(action);
        if (target && rights.planGrant)
          check(body.targetVersion>=rights.planStart,'Choose a revision of the approved plan.',403);
        if (target) check(state.version && Number.isSafeInteger(body.targetVersion) && body.targetVersion>=0 &&
          body.targetVersion<=state.version,'Choose a saved plan.');
        const confirm=action==='confirm';
        if (confirm) check(rights.canConfirm,'Confirmation requires current planning access.',403);
        if (confirm) check(state.version && state.version!==state.confirmedVersion,
          'Save a reviewed draft before confirming.',409);
        const selected=target ? (body.targetVersion===0 ? initial : read(sql,date,body.targetVersion)) : plan;
        if (target) {
          const setup=previewSetup(plan,selected,rights.canApply);
          if (action==='preview') output.previewSetup=setup;
          else check(setup.canRestore,'Only plan managers may restore different staff or period times.',403);
        }
        if (body.classImport!==undefined) {
          check(rights.canApply && ['save','validate'].includes(action),'Only plan managers may import class setup.',403);
          proposedSetup=restoreSetup(selected,body.classImport);
          output.previewSetup=previewSetup(selected,proposedSetup,true);
        }
        const rows=target || confirm ? selected.lessons : body.lessons;
        const setup=pinBreakClock(sql,proposedSetup || selected,rows);
        const lessons=validated(date,setup.staff,rows,setup);
        // A new visit normally submits only the edited lessons. Check the
        // instructions that will actually survive in the saved revision.
        const worksheet=body.worksheet===undefined ? setup.worksheet : body.worksheet;
        if (worksheet!==undefined && action!=='preview') {
          try { checkWorksheet(worksheet,date,lessons); }
          catch (error) { throw new Problem(error.message); }
          if (action==='validate') output.previewWorksheet=worksheet;
        }
        if (proposedSetup) {
          const catalogue=plannerClasses(lessons,[...setup.customClasses,...setup.emptyClasses]);
          check(validClasses(catalogue,1000),'Imported class names conflict with the timetable.');
          if (body.classImport.classChanges) {
            // A stale card, marker or additional row would silently recreate
            // the removed class, including aliases such as P4 A for 4A.
            const present=new Set(catalogue.map(legacyClassKey));
            for (const {name,next} of body.classImport.classChanges)
              check(!present.has(legacyClassKey(name)) || (next && legacyClassKey(name)===legacyClassKey(next)),
                'A removed class is still listed in the draft. Check its cards and markers.');
          }
        }
        if (action==='preview' || action==='validate') {
          output.preview=lessons;
          output.validated=true;
        } else {
          if (confirm) check(lessons.some(operationalLesson),'Save at least one lesson before confirming.');
          plan={...setup,lessons,...(body.worksheet!==undefined ? {worksheet:body.worksheet} : {})};
          save(sql,date,state.version+1,user.email,now,action,target?body.targetVersion:null,plan);
          if (confirm && rights.planGrant)
            sql.exec("INSERT INTO stapler_sponsored_actions VALUES(?,?,'confirm',?,?,?)",
              date,state.version+1,rights.planGrant,user.email,now);
          state=current(sql,date);
        }
      }
    }
    lock=held(sql,date,now);
  }
  if (initial && output.canEdit && lock?.owner===user.email) {
    try {
      const labels=published()?.lessonCatalogue();
      if (labels && (labels.subjects.length || labels.venues.length)) output.lessonCatalogue=labels;
    } catch { /* A catalogue outage must not prevent planning. */ }
  }
  const {initialVersion,...visible}=state;
  if (rights.planStart>0) {
    visible.history=visible.history.filter(r=>r.version>=rights.planStart)
      .map(r=>r.source<rights.planStart ? {...r,source:null} : r);
    if (visible.appliedVersion<rights.planStart) visible.appliedVersion=null;
  }
  // A sponsored editor sees only the impact of the exact confirmed
  // revision while holding its lease. Never include the operational grid.
  if (output.canApplyPlan && lock?.owner===user.email && state.version &&
      state.version===state.confirmedVersion && state.version!==state.appliedVersion) {
    const starts=output.schoolPeriodStarts;
    const proposed={date,staplerDate:date,lessons:operationalLessons(plan.lessons)};
    try {
      const members=reviewedMembers(plan.members,original);
      const reviewDay=day || {...emptyDay(date),recess:data.recess};
      output.blocked=blocked(sql,data,date,now,true) || setupIssue(sql,plan) || '';
      if (!output.blocked && supportReview(sql,reviewDay,plan,operationalLesson).length)
        output.blocked='A plan manager must review the classless support duties before applying.';
      if (!output.blocked && (staffIssue({...plan,members},reviewDay,published,operationalLesson) ||
          placementIssue(plan.lessons,source(sql,date,day,false,members).lessons,plan.staff,
            currentAbsences(sql,date,revision,state.version,now,plan,day),originalPlacements(state,original,plan,starts)) ||
          (reviewDay.recess && reviewBreaks(reviewDay,plan,state.version,starts,original)?.issues.length)))
        output.blocked=sponsoredReview;
      if (!output.blocked) {
        reviewedDay(sql,reviewDay,plan,original,members,published,state,starts,data,now);
        output.venueImpact={date,version:state.version,...venueImpact(sql,day,proposed,starts,now)};
      }
    } catch { output.blocked=sponsoredReview; }
  }
  // Only the applying officer reviews what the selected date would replace.
  // Changes to that grid never alter the draft, its history or its staff.
  if (rights.canApply) {
    if (!initial) output.copies=copies(sql,user,date,data);
    const operational=day ? source(sql,date,day,false,plan.members) : {lessons:[],staff:[]};
    output.operational=operational.lessons;
    output.operationalStaff=operational.staff;
    if (initial && state.version && state.appliedVersion!==state.version && !body.snapshot) {
      // Saved versions only. A missing staff link can block Apply but does
      // not affect the lesson periods and rooms that need review.
      const proposed={...day,date,staplerDate:date,lessons:operationalLessons(plan.lessons)};
      try {
        output.venueImpact={date,version:state.version,
          ...venueImpact(sql,day,proposed,output.schoolPeriodStarts,now)};
      } catch { output.venueImpact=null; }
    }
    // An unavailable reporting source must not discard a planning edit.
    try { output.currentAbsences=currentAbsences(sql,date,revision,state.version,now,plan,day); }
    catch { output.currentAbsences=null; }
    if (initial) {
      if (['odd','even'].includes(initial.weekBasis?.week)) output.parity=initial.weekBasis.week;
      // Give Classic only this date's stored parity. Manual overrides can
      // differ from the calendar week. Missing history needs explicit review.
      try {
        const source=sourceWeeks(sql,date,true);
        if (user.role==='admin' && initial.weekBasis && same(initial.weekBasis,weekBasis(source,date)))
          output.weekLinked=true;
        if (!initial.weekBasis) {
          const week=source?.sources.find(s=>s.date===date)?.week;
          if (['odd','even'].includes(week)) output.parity=week;
        }
      } catch { /* A workbook import will require a manual week choice. */ }
      try { output.weeklyLoad=weeklyLoad(sql,user,date,data,plan); }
      catch { output.weeklyLoad={date,reason:'Check the imported timetable and published Deploy settings.'}; }
    }
    const proposed=action==='validate' ? {...(proposedSetup || plan),lessons:output.preview} : plan;
    const reviewDay=day || {...emptyDay(date),recess:data.recess};
    if (initial && reviewDay.recess) {
      const review=reviewBreaks(reviewDay,proposed,state.version+(action==='validate'?1:0),output.schoolPeriodStarts,initial);
      if (review) output.recessReview=review;
    }
    let staffBlock='';
    if (initial && plan.members) {
      try {
        const members=reviewedMembers(proposed.members,initial);
        staffBlock=staffIssue({...proposed,members},reviewDay,published,operationalLesson);
        const support=supportReview(sql,reviewDay,{...proposed,members},operationalLesson);
        if (support.length) output.supportReview=support;
      } catch (error) {
        staffBlock=error instanceof Problem ? error.message : 'Staff verification is unavailable. Refresh before applying.';
      }
      if (output.canEdit && lock?.owner===user.email) {
        try { output.contactChoices=contactChoices(contactDirectory(sql,reviewDay),plan); }
        catch { output.contactChoicesUnavailable=true; }
        try { output.staffChoices=staffChoices(published(),plan); }
        catch { /* Keep planning guests available without exposing a partial list. */ }
      }
    }
    output.blocked=blocked(sql,data,date,now,true) || setupIssue(sql,proposed) || staffBlock || output.recessReview?.issues[0] || '';
    const starting=originalPlacements(state,initial,proposed,output.schoolPeriodStarts);
    if (starting.length) output.canCheckOriginalPlacement=true;
    if (!output.blocked) {
      output.blocked=placementIssue(proposed.lessons,
        operational.lessons,proposed.staff,output.currentAbsences,starting);
      if (output.blocked) output.placementBlocked=true;
      else if (initial && state.version && state.confirmedVersion===state.version &&
          state.appliedVersion!==state.version && !body.snapshot && action!=='validate') {
        try {
          const members=plan.members ? reviewedMembers(plan.members,initial) :
            [...sql.exec('SELECT teacher AS id,alias FROM stapler_aliases WHERE day=?',date)];
          output.reliefImpact=reviewedDay(sql,reviewDay,plan,initial,members,published,state,output.schoolPeriodStarts,data,now).impact;
        } catch (error) {
          output.blocked=error instanceof Problem ? error.message : 'Review existing relief before applying.';
        }
      }
    }
  }
  if (initial && state.version>=0 && !(rights.planStart>0))
    output.fromDayTimetable=first(sql,'SELECT kind FROM stapler_versions WHERE day=? AND version=0',date)?.kind==='Day timetable';
  if (output.fromDayTimetable && initial.fromUpload && initial.weekBasis)
    output.uploadedWeek=initial.weekBasis.week;
  // A past day is read only. Its authorised manager still needs the
  // original aliases to compare the two snapshots already in this reply.
  const past=date<new Date(now+8*3600000).toISOString().slice(0,10);
  if (initial && (rights.canEdit || (past && action==='read' && permitted))) {
    output.startLinksVerified=startLinksVerified(initial,plan);
    // Keep literal starting names intact even after a later class rename.
    if (output.startLinksVerified)
      output.initialClasses=[...(initial.customClasses || []),...(initial.emptyClasses || [])];
  }
  output.rowOrder=plannerOrder(sql,plan,initial,date,!!initial && output.canEdit && lock?.owner===user.email);
  Object.assign(output,visible,{
    lock:lock ? {owner:lock.owner,expiresAt:lock.expiresAt} : null,
    name,canViewPast:past,
    ...(plan.customClasses ? {customClasses:plan.customClasses} : {}),
    ...(plan.emptyClasses ? {emptyClasses:plan.emptyClasses} : {}),
    ...(plan.formLevels ? {formLevels:plan.formLevels} : {}),
    ...(initial && (initial.starts || initial.initialStarts) ?
      {initialTiming:initial.starts ? timing(initial) : {starts:initial.initialStarts}} : {}),
    ...timing(plan),initialised:!!initial,staff:plan.staff,startLessons:initial?.lessons || [],
    ...(plan.worksheet ? {worksheet:plan.worksheet} : {}),
    lessons:plan.lessons,
  });
  return output;
}

function reviewedDay(sql,day,plan,initial,members,published,state,starts,data,now) {
  const {date}=day;
  const teachers=new Map(members.map(r=>[r.alias,r.id]));
  const lessons=operationalLessons(validated(date,plan.staff,plan.lessons,plan)).map(row=>({...row,teachers:row.teachers.map(id=>{
    check(teachers.has(id),'Check teacher links before applying this version.',409);
    return teachers.get(id);
  })}));
  // Preserve the operational staff and every existing absence. New staff
  // enter with blank availability and weekly R, never inherited balances.
  const labels=new Map(plan.staff.filter(p=>!p.guest).map(p=>[teachers.get(p.id),p.name]));
  const staff=day.staff.map(p=>labels.has(p.id) ? {...p,name:labels.get(p.id)} : p);
  const present=new Map(staff.map(p=>[p.id,p]));
  const needed=new Set(lessons.flatMap(row=>row.teachers));
  const missing=plan.staff.filter(p=>!p.guest && !present.has(teachers.get(p.id)));
  const directory=missing.length ? published() : null;
  for (const p of missing) {
    const member=members.find(m=>m.alias===p.id);
    if (member?.contactSupport) {
      if (needed.has(member.id)) staff.push({id:member.id,name:p.name,group:'Excluded',
        contactSupport:true,baseline:false,available:'',quota:''});
      continue;
    }
    const row=directory || member?.fromDeploy ? directory?.byId.get(member?.id) : member;
    if (!row?.group && !needed.has(member?.id)) continue;
    check(row?.group && row.group!=='Daily ad hoc','Check this plan’s missing teacher in Deploy before applying.',409);
    staff.push({id:row.id,name:p.name,group:row.group,...openingCap(row),
      baseline:true,available:'',quota:''});
  }
  for (const id of needed) check(present.get(id)?.group!=='Daily ad hoc',
    'A planned teacher is now marked daily ad hoc. Review the staff list.',409);
  const updated={...day,staff,lessons,staplerDate:date,appliedRecess:appliedBreaks(day,plan,state.version,initial)};
  delete updated.staplerOrigins;
  const from=state.appliedVersion ?? 0;
  if (from || state.history.at(-1)?.kind==='Day timetable' && initial?.members) {
    let source=day;
    if (!from) {
      const mapping=new Map(initial.members.map(m=>[m.alias,m.id]));
      source={lessons:operationalLessons(initial.lessons).map(row=>({
        ...row,teachers:row.teachers.map(id=>mapping.get(id)),
      }))};
    }
    const origins=splitOrigins(source,lessons,from);
    if (origins) updated.staplerOrigins={version:state.version,...origins};
  }
  if (updated.recess) checkBreaks(updated,starts);
  return reliefReview(sql,day,updated,new Set(labels.keys()),data,starts,now);
}

const sponsoredReview='This timetable needs review by the duty officer before Apply.';
export function applyStapler(sql,previous,user,command,revision,now=Date.now(),onImpact) {
  const {date}=command || {};
  checkUser(user,date);
  setup(sql);
  const sponsored=!manages(user,previous,date);
  if (sponsored) {
    const rights=access(sql,user,date,previous,now);
    check(rights.canApplyPlan && command.planGrant===rights.planGrant,
      'Approval to apply this dated plan is required.',403);
    check(Object.keys(command).every(k=>['date','version','revision','token','reviewedStarts','planGrant','venueReview'].includes(k)),
      'Apply only this reviewed plan.');
    check(command.venueReview?.date===date && command.venueReview.version===command.version &&
      Number.isSafeInteger(command.venueReview.count) && command.venueReview.count>=0,
      'Refresh this plan and review the booking impact.',409);
  }
  check(date>=new Date(now+8*3600000).toISOString().slice(0,10),'This date has passed.',409);
  const state=current(sql,date);
  check(state.version && command.revision===revision && command.version===state.version &&
    state.version===state.confirmedVersion && state.version!==state.appliedVersion,
    'Choose the latest confirmed plan and review it again.',409);
  requireLock(held(sql,date,now),user,command);
  // A tab opened before clock review cannot show which bells the editor
  // checked. Keep its confirmed version and ask the editor to refresh.
  check(Array.isArray(command.reviewedStarts),'Refresh Roster and review the school times before applying.',409);
  const starts=reviewedClock(sql,command.reviewedStarts);
  const reason=blocked(sql,previous,date,now,true);
  check(!reason,reason,409);
  const day=previous.days?.[date] || {
    ...emptyDay(date),...(previous.policy ? {policy:previous.policy} : {}),
    ...(previous.recess ? {recess:previous.recess} : {}),
  };
  const plan=read(sql,date,state.version);
  const issue=setupIssue(sql,plan);
  check(!issue,issue,409);
  const initial=initialPlan(sql,date,state);
  const members=plan.members ? reviewedMembers(plan.members,initial) :
    [...sql.exec('SELECT teacher AS id,alias FROM stapler_aliases WHERE day=?',date)];
  const published=staffDirectory(sql,day);
  if (sponsored && members.some(m=>m.contactSupport && plan.lessons.some(row=>
      operationalLesson(row) && (row.teachers.includes(m.alias) || row.coverFor?.includes(m.alias)))))
    throw new Problem('A plan manager must review the classless support duties before applying.',403);
  const support=supportReview(sql,day,{...plan,members},operationalLesson);
  if (support.length) check(command.reviewedSupport===true,
    'Review and confirm the classless support duties before applying.',409);
  const staffBlock=staffIssue({...plan,members},day,published,operationalLesson);
  check(!staffBlock,sponsored ? sponsoredReview : staffBlock,409);
  // Recheck inside the applying transaction. A saved version, an earlier
  // preview and even the user's editing lease are not availability evidence.
  let availability;
  try { availability=currentAbsences(sql,date,revision,state.version,now,plan,day); }
  catch { throw new Problem('Current absences are unavailable. Refresh the plan before applying.',503); }
  const conflict=placementIssue(plan.lessons,source(sql,date,day,false,members).lessons,plan.staff,availability,
    originalPlacements(state,initial,plan,starts));
  check(!conflict,sponsored ? sponsoredReview : conflict,409);
  let result;
  try { result=reviewedDay(sql,day,plan,initial,members,published,state,starts,previous,now); }
  catch (error) {
    if (sponsored) throw new Problem(sponsoredReview,409);
    throw error;
  }
  const {day:updated,impact}=result;
  onImpact?.(impact);
  sql.exec('INSERT INTO stapler_applied VALUES(?,?,?,?)',date,state.version,user.email,now);
  const request=sponsored ? command.planGrant : first(sql,
    "SELECT request FROM stapler_sponsored_actions WHERE day=? AND version=? AND kind='confirm'",date,state.version)?.request;
  if (request) sql.exec("INSERT INTO stapler_sponsored_actions VALUES(?,?,'apply',?,?,?)",
    date,state.version,request,user.email,now);
  saveAppliedTimetable(sql,updated,state.version,command.reviewedStarts);
  sql.exec('DELETE FROM stapler_locks WHERE day=?',date);
  return {...previous,days:{...previous.days,[date]:updated},...(result.exchange && {exchange:result.exchange})};
}

// Ordinary save commands must never silently replace an activated timetable.
// Do not create planning tables for schools which have not used the planner.
export function guardStapler(sql,previous,data,importing=false) {
  for (const [date,day] of Object.entries(data.days || {})) {
    const original=previous.days?.[date];
    const support=rows=>(rows||[]).filter(p=>p.contactSupport).map(p=>[p.id,p.name,p.group,p.baseline,p.available,p.quota])
      .sort(([a],[b])=>a.localeCompare(b));
    check(same(support(day.staff),support(original?.staff)),
      'Change classless support links only in STAPLER.',409);
    check(same(day.staplerOrigins,original?.staplerOrigins),
      'Only STAPLER can record the original teaching periods.',409);
    check(same(day.appliedRecess,original?.appliedRecess),
      'Only applying a STAPLER plan can change its saved breaks.',409);
    if (!importing) check(same(day.baselineRecess,original?.baselineRecess) &&
      same(day.formClasses,original?.formClasses),'Only a timetable import can change class and break settings.',409);
    check(day.staplerDate===previous.days?.[date]?.staplerDate,
      'Only applying a STAPLER plan can change the timetable source.',409);
  }
  if (!first(sql,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='stapler_applied'")) return;
  for (const {day} of sql.exec('SELECT DISTINCT day FROM stapler_applied')) {
    const before=previous.days?.[day], after=data.days?.[day];
    if (!before && !after) continue;
    check(before && after && same(before.lessons,after.lessons),
      'Edit the applied timetable in STAPLER for '+day+'.',409);
    const names=new Map(after.staff.map(p=>[p.id,p.name]));
    const changed=before.staff.filter(p=>names.get(p.id)!==p.name);
    if (changed.length) {
      const members=appliedMembers(sql,day);
      check(members && changed.every(p=>!members.has(p.id) && !before.lessons.some(row=>row.teachers.includes(p.id))),
        'Edit applied teacher names in STAPLER for '+day+'.',409);
    }
  }
}

function hasOwnBaseline(sql,date) {
  // Older "Independent copy" records did not distinguish another date's
  // plan from this day's timetable. Never publish an ambiguous comparison.
  if (!first(sql,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='stapler_versions'")) return true;
  const start=first(sql,'SELECT kind FROM stapler_versions WHERE day=? AND version=0',date);
  return !start || start.kind==='Day timetable';
}
export function originalGrid(sql,date) {
  return originalSource(sql,date)?.grid ?? null;
}

// Only the grid may be projected into a public timetable. The source map
// translates the original planner aliases, never later staff replacements.
export function originalSource(sql,date) {
  if (!first(sql,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='stapler_applied'") ||
      !first(sql,'SELECT 1 FROM stapler_applied WHERE day=?',date) || !hasOwnBaseline(sql,date)) return null;
  const plan=initialPlan(sql,date,{version:1});
  const lessons=operationalLessons(plan?.lessons || []);
  if (!lessons?.length) return null;
  const grid={date,staff:plan.staff,lessons};
  if (plan.classSource) grid.formClasses=plan.classSource.forms.map(({name,level})=>({name,level}));
  // The oldest direct snapshots predate private planner membership.
  if (!Object.hasOwn(plan,'members')) return {grid};
  const aliases=new Map();
  if (!startLinksVerified(plan,plan)) return {grid,aliases};
  for (const member of plan.members) {
    if (!member.guest && member.id && member.alias) aliases.set(member.id,member.alias);
  }
  const starts=plan.initialStarts;
  if (!Array.isArray(starts) || starts.length!==17) return {grid,aliases};
  const times=starts.map((_,p)=>schoolInterval(starts,p));
  if (!times.every(Boolean)) return {grid,aliases};
  // Version zero records a Day timetable start. Only an explicit upload
  // overrides that choice. A working day can have the same weekly link.
  const dated=first(sql,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='stapler_versions'") &&
    first(sql,"SELECT 1 FROM stapler_versions WHERE day=? AND version=0 AND kind='Day timetable'",date);
  const stamp=plan.weekBasis;
  const uploaded=plan.fromUpload===true && uuid(stamp?.importId) &&
    ['single','odd','even'].includes(stamp.week) && (stamp.reuseBatch===undefined || uuid(stamp.reuseBatch));
  const baselineSource=dated && (uploaded ? 'upload' : plan.fromUpload===undefined ? 'working' : undefined);
  return {grid,aliases,times,...(baselineSource && {baselineSource})};
}

export { validated as validatedStaplerLessons };
