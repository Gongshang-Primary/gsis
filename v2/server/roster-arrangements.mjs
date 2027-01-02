import { Problem } from './classes.mjs';
import { contacts } from './wa.mjs';
import { preferences } from './wa-settings.mjs';
import { confirmationDay, readRoster } from './suite-roster-storage.mjs';
import { absenceDirectory, providerAvailability } from './roster-availability.mjs';
import { withPeerReservations } from './roster-exchange.mjs';
import { fitsPeerCover } from './roster-caps.mjs';
import { reliefSelection, reportedAway } from '../public/roster-confirm.js';
import { uniqueAccounts } from './roster-duty-accounts.mjs';
import { recordSharedStaff, sharedStaff } from './roster-shared-sources.mjs';
import { arrangementLinks } from './roster-arrangement-links.mjs';
import { lessonOrigins } from '../public/roster-lesson-origin.js';
import { schedule, periods, combinableLesson } from '../public/suite-roster-policy.js';
import { lessonDetails, combinationDetails, lessonScope, sameSavedLesson } from '../public/roster-arrangements.js';

const empty = message => ({name:'', lessons:[], colleagues:[], message});

const schoolEmail = email => typeof email==='string' && email.length<=76 &&
  /^[a-z0-9][a-z0-9._-]*@gsps\.edu\.sg$/i.test(email);

// A display label cannot identify the person or the class behind it.
// Keep the private mapping in this school object only. Eviction requires
// another preview, while a committed receipt always replays first.
const draftReferences = new WeakMap();
export function draftReference(sql, scope) {
  let refs = draftReferences.get(sql);
  if (!refs) draftReferences.set(sql, refs = new Map());
  const key = JSON.stringify(scope);
  const prior = refs.get(key);
  if (prior) return prior;
  if (refs.size >= 16384) refs.delete(refs.keys().next().value);
  const ref = crypto.randomUUID();
  refs.set(key, ref);
  return ref;
}

// A common note can cover teachers whose lesson tabs were never opened.
// Bind the whole selection without disclosing extra Contacts identifiers
// or loading a timetable for each day of a long absence.
export function noteReview(sql,user,emails,dates) {
  const targets=new Map(emails.map(email=>[email.toLowerCase(),[]]));
  for (const person of contacts(sql))
    targets.get(person.email?.trim().toLowerCase())?.push(person.id);
  const people=[...targets.keys()].sort().map(email=>[email,targets.get(email).sort()]);
  return draftReference(sql,['common note',user.email,people,[...dates].sort()]);
}

export function arrangementPreview(sql,user,input) {
  if (input.editProposals && !input.reportId) throw new Problem('Choose a saved report first.');
  const result=arrangementBatch(sql,user,input).review(input.email.toLowerCase(),input.editProposals===true);
  if (!input.reportId && input.batch?.length>1) {
    const dates=input.noteDates ?? [input.date];
    if (!Array.isArray(dates) || !dates.includes(input.date) || dates.length*input.batch.length>366 ||
        !dates.every(d=>typeof d==='string' && /^20\d\d-\d\d-\d\d$/.test(d)) || new Set(dates).size!==dates.length)
      throw new Problem('Check the dates for the general note.');
    result.noteReview=noteReview(sql,user,input.batch,dates);
  }
  return result;
}

// A saved editor cannot supply its own batch. Reconstruct only the shared
// periods this report reviewed that are still explicitly reported as absent.
// This simulation never confirms a duty.
function sharedReviewAbsences(links,report,preview,day,calendar,directory,starts) {
  if (!report?.plan?.length) return [];
  const permitted=new Map();
  for (const {period} of report.plan) {
    const link=links.get(period);
    if (!link?.shared || link.owner!==report.email || link.date!==day.date ||
        link.teacher!==preview.staff.id || !preview.selected.includes(period)) continue;
    for (const id of link.shared) {
      if (id===preview.staff.id) continue;
      if (!permitted.has(id)) permitted.set(id,new Set());
      permitted.get(id).add(period);
    }
  }
  if (!permitted.size) return [];
  for (const a of day.absences) if (permitted.has(a.staff))
    for (const p of periods(a.periods)) permitted.get(a.staff).delete(p);
  const relevant=calendar.filter(row=>row.date===day.date && row.periods && row.reliefRequired!==false);
  const additions=[];
  for (const {staffId,periods:away} of reportedAway(day,relevant,directory,starts)) {
    const selection=away.filter(p=>permitted.get(staffId)?.has(p));
    if (selection.length) additions.push({id:crypto.randomUUID(),staff:staffId,periods:selection.join(',')});
  }
  return additions;
}

// One dated projection per transaction. The form can preview only its own
// selection. Saving reconstructs that selection from authorised report rows.
export function arrangementBatch(sql,user,{date,email,periods:requested,reportId,batch=[email]}) {
  const saved = reportId !== undefined;
  if (typeof date!=='string' || !/^20\d\d-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0,10)!==date || !schoolEmail(email) ||
      !Array.isArray(requested) || requested.length>17 || !requested.every(p=>Number.isInteger(p) && p>=0 && p<=16) ||
      new Set(requested).size!==requested.length || !Array.isArray(batch) || !batch.length || batch.length>366 ||
      (saved && batch.length!==1) || !batch.every(schoolEmail))
    throw new Problem('Check the teacher, date and periods.');
  email=email.toLowerCase();
  const selectedEmails = new Set(batch.map(e=>e.toLowerCase()));
  if (!selectedEmails.has(email) || selectedEmails.size!==batch.length)
    throw new Problem('Check the selected teachers.');
  const data=confirmationDay(sql,date)?.data ?? readRoster(sql);
  if (!['admin','power','user'].includes(user.role) ||
      ((user.email!==email || batch.length>1) && user.role==='user' && !data.onDuty?.[date]?.includes(user.email)))
    throw new Problem('You cannot review this report.',403);
  const report = saved && data.absenceCalendar?.find(r => r.id === reportId && r.date === date && r.email === email);
  if (saved) {
    if (!report || report.reliefRequired === false || !report.periods?.length ||
        JSON.stringify(report.periods) !== JSON.stringify(requested))
      throw new Problem('This report changed. Refresh before editing instructions.',409);
  }
  const closed = 'These periods are unavailable or already confirmed. Use Lesson cover for confirmed relief.';
  const day=data.days?.[date];
  const unavailable = message => ({absent:new Set(),review:()=>empty(message)});
  if (!day?.lessons?.length || day.schoolDay===false) return unavailable('No active timetable for this date.');
  if (saved && data.visibility?.[date]) return unavailable(closed);
  const profiles=contacts(sql);
  const directory=absenceDirectory(sql,profiles,[day]);
  const starts=preferences(sql).timing.periodStarts;
  const project=providerAvailability(sql,data.absenceCalendar || [],profiles);
  const accounts=uniqueAccounts(profiles);
  const identities = new Map(directory.map(p => [p.id, p.email]));
  const linked=new Set(directory.filter(p=>p.id && accounts.get(p.email)===p.id).map(p=>p.id));
  // A reported free period disqualifies a provider even if the timetable
  // has no lesson to confirm, including a dated STAPLER local identity.
  const reports=[...selectedEmails].map(address=>({date,email:address,periods:requested}));
  const absent=new Set(reportedAway(day,reports,directory,starts).map(a=>a.staffId));
  for (const p of directory) if (p.id && selectedEmails.has(p.email)) absent.add(p.id);
  const now=Date.now(), eligible=new Map(), absences=[...day.absences];
  for (const report of reports) {
    let preview;
    try {
      preview=reliefSelection(report,day,directory,starts,now);
    } catch {
      continue;
    }
    eligible.set(report.email,preview);
    absences.push({id:crypto.randomUUID(),staff:preview.staff.id,periods:preview.selected.join(',')});
  }
  const noLessons=saved ? closed : 'No eligible lessons. Check the teacher, date and selected periods.';
  if (!eligible.size) return {absent,review:()=>empty(noLessons)};
  const links=report?.plan?.length ? arrangementLinks(sql,report.id) : new Map();
  if (saved) absences.push(...sharedReviewAbsences(links,report,eligible.get(email),day,data.absenceCalendar,directory,starts));
  const draft=project.peer({...day,absences});
  let state;
  try {
    state=schedule(draft);
  } catch {
    // A late report can conflict with a previously assigned duty. Do not
    // expose that assignment or present an invalid lesson choice.
    return unavailable('Review current timetable duties before adding lesson instructions.');
  }
  const reservations=withPeerReservations({...data,days:{[date]:day}},starts,now,project).days[date].peerReservations || [];
  const timetable=candidateTimetables(day,state,requested,reservations,absent,linked);
  function review(address,editProposals=false) {
    const preview=eligible.get(address);
    if (!preview) return empty(noLessons);
    const {staff,selected}=preview;
    const demands=state.demands.filter(d=>selected.includes(d.period) && d.absentStaffIds.includes(staff.id));
    if (!demands.length) return empty('No lessons need relief for these periods.');
    const lessons=reviewedLessons(timetable,staff,demands);
    if (!saved) {
      for (const [index, lesson] of lessons.entries()) {
        const demand = demands[index];
        const sources = [...demand.absentStaffIds].sort().map(id => {
          const source = timetable.rows.get(id)?.find(l => l.period === lesson.period);
          return [id,identities.get(id),source?.id,source?.className,timetable.teams.get(source?.id+'_'+lesson.period)];
        });
        lesson.review = draftReference(sql, ['lesson',user.email,date,address,staff.id,
          lesson.period,lesson.id,sources]);
      }
    }
    const colleagues=[];
    const affected=new Set(lessons.map(l=>l.period));
    for (const candidate of timetable.candidates) {
      const available=linked.has(staff.id) ? candidate.available.filter(p=>affected.has(p)) : [];
      const combine=candidate.combine.filter(p=>affected.has(p));
      if (available.length || combine.length) colleagues.push({...candidate,available,combine,
        ...(!saved && {review:draftReference(sql,['colleague',user.email,candidate.id,
          identities.get(candidate.id),linked.has(candidate.id)])})});
    }
    // A proposal on an earlier confirmation does not lock an unrelated
    // future period. A released period becomes editable on fresh review.
    const locked=saved ? requested.filter(p=>!selected.includes(p)) : [];
    const view=recordSharedStaff({staffId:staff.id,name:staff.name,lessons,colleagues,
      ...(locked.length && {locked})},demands);
    if (report?.plan?.length) {
      const unverified=report.plan.filter(item=>!locked.includes(item.period) &&
        !verifiedLink(links.get(item.period),report,item,view,accounts,linked));
      if (unverified.length) view.unverified=unverified.map(item=>item.period);
    }
    if (editProposals) return proposalView(sql,user,report,view,profiles,accounts,links,starts,data.absenceCalendar);
    return view;
  }
  return {absent,review};
}

function candidateTimetables(day,state,requested,reservations,absent,linked) {
  // Build a public timetable per colleague. Never return staff records, absence details or assignments.
  const rows=new Map(), teams=new Map(), origin=lessonOrigins(day);
  for (const l of day.lessons) {
    if (l.suspended) continue;
    const team=l.teachers.length>1 ? [...l.teachers].sort() : null;
    for (const period of periods(l.periods)) {
      const lessonId=origin(l.id,period);
      if (team) teams.set(lessonId+'_'+period,team);
      for (const id of l.teachers) {
        if (!rows.has(id)) rows.set(id,[]);
        rows.get(id).push({id:lessonId,period,subject:l.subject,className:l.className,
          venue:l.venue || '',...(l.groupOnly && {groupOnly:true})});
      }
    }
  }
  // Availability is the same for every source in this dated batch.
  const names=new Map(day.staff.map(p=>[p.id,p.name]));
  const busy=new Set(state.assignments.map(a=>a.staffId+':'+a.period));
  for (const block of [...state.absences,...reservations])
    for (const p of block.periods) busy.add(block.staffId+':'+p);
  const candidates=[];
  const range=[...requested].sort((a,b)=>a-b);
  for (const person of state.staff) {
    const id=person.staffId;
    if (!person.eo || absent.has(id)) continue;
    const canCover=linked.has(id) && fitsPeerCover(person,state.assignments);
    const timetable=(rows.get(id) || []).sort((a,b)=>a.period-b.period);
    const available=[], combine=[];
    for (const period of range) {
      if (!person.available.includes(period) || busy.has(id+':'+period)) continue;
      const base=timetable.find(l=>l.period===period);
      if (!base) {
        if (canCover) available.push(period);
      } else if (combinableLesson(base)) combine.push(period);
    }
    if (available.length || combine.length)
      candidates.push({id,name:names.get(id),lessons:timetable,available,combine});
  }
  return {rows,teams,candidates};
}

function reviewedLessons({rows,teams},staff,demands) {
  // Indices are local to this preview. Group adjacent lessons by the
  // actual teaching team without disclosing other staff IDs or accounts.
  const teamKeys=new Map();
  const teamIndex=d=>{
    const lesson=rows.get(staff.id)?.find(l=>l.period===d.period);
    const teachers=teams.get(lesson?.id+'_'+d.period);
    const shared=d.sharedKey && d.absentStaffIds.length>1 ? d.absentStaffIds : undefined;
    if (!teachers && !shared) return {};
    // Equal combined labels can still swap a teacher between classes.
    const source=shared && lesson?.className.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
    const key=JSON.stringify([teachers,shared,source]);
    if (!teamKeys.has(key)) teamKeys.set(key,teamKeys.size);
    return {teamIndex:teamKeys.get(key)};
  };
  return demands.map(d=>({id:d.lessonId,period:d.period,subject:d.subject,className:d.classId,venue:d.venueId || '',
    ...teamIndex(d),
    ...(d.groupOnly && {groupOnly:true}),
    ...(d.sharedKey && d.absentStaffIds.length>1 && {shared:true}),
    ...(d.members && {members:d.members.map(({className,groupOnly})=>({className,...(groupOnly && {groupOnly:true})}))})}));
}

// Return only period numbers for links that must be reviewed. Never send
// the old or replacement addresses or the identities of other team members.
function verifiedLink(proof,report,item,view,accounts,linked) {
  if (!proof || proof.teacher!==view.staffId || proof.owner!==report.email ||
      proof.source!==accounts.get(report.email) || proof.date!==report.date ||
      JSON.stringify(proof.shared)!==JSON.stringify(sharedStaff(view,item.period))) return false;
  if (!item.staffId) return true;
  if (item.staffId!==proof.recipient) return false;
  return proof.email ? accounts.get(proof.email)===item.staffId : item.combine && !linked.has(item.staffId);
}

export function checkPlan(view,items) {
  const verified = new Map();
  for (const {period,lessonId,staffId,combine,lessonDetails:reviewed,combineDetails} of items) {
    const lesson=view.lessons.find(l=>l.period===period && l.id===lessonId);
    if (!lesson || ((reviewed!==undefined || lessonScope(lesson)) &&
        JSON.stringify(reviewed)!==JSON.stringify(lessonDetails(lesson))))
      throw new Problem('The lesson changed. Review your arrangements again.',409);
    const colleague=view.colleagues.find(c=>c.id===staffId);
    if ((staffId || combine) && !colleague?.[combine ? 'combine' : 'available'].includes(period))
      throw new Problem('The colleague is no longer available for this period. Review your arrangements again.',409);
    const other=combine && colleague.lessons.find(l=>l.period===period);
    if ((combineDetails!==undefined || (other && lessonScope(other))) &&
        (!other || JSON.stringify(combineDetails)!==JSON.stringify(combinationDetails(colleague,period))))
      throw new Problem('The colleague’s lesson changed. Review your arrangements again.',409);
    verified.set(period,lessonDetails(lesson));
  }
  return verified;
}

// Contacts can change while the roster revision stays the same. A preview is
// read only. Keep one private account snapshot per school and short lived
// references per authorised report. Tabs reviewing the same scope can coexist.
// A cold object requires a fresh preview. Completed receipts replay first.
const proposalReviews=new WeakMap();
function proposalReference(sql,user,report,view,profiles,starts) {
  const [doc]=sql.exec("SELECT revision FROM suite_documents WHERE module='roster'");
  const snapshot=JSON.stringify([doc?.revision,starts,
    profiles.map(p=>[p.id,p.email,p.name]).sort(([a],[b])=>a.localeCompare(b))]);
  let state=proposalReviews.get(sql);
  if (!state || state.snapshot!==snapshot) {
    state={snapshot,reviews:new Map()};
    proposalReviews.set(sql,state);
  }
  // The roster revision covers class and team membership. Keep only the
  // eligible slots here, since lesson starts can pass without a revision.
  const scope=JSON.stringify([user.email,user.role,report.id,report.date,report.email,view.staffId,
    view.lessons.map(l=>[l.period,l.id])]);
  const {reviews}=state, now=Date.now();
  const prior=reviews.get(scope);
  if (prior?.until>now) return prior.id;
  if (reviews.size>=1024) {
    for (const [key,value] of reviews) if (value.until<=now) reviews.delete(key);
    if (reviews.size>=1024) reviews.delete(reviews.keys().next().value);
  }
  const id=crypto.randomUUID();
  reviews.set(scope,{id,until:now+15*60000});
  return id;
}

function proposalView(sql,user,report,view,profiles,accounts,links,starts,calendar) {
  const source=accounts.get(report.email);
  if (!source || report.plan?.some(item=>{
    const proof=links.get(item.period);
    return proof && (proof.teacher!==view.staffId || proof.source!==source ||
      proof.owner!==report.email || proof.date!==report.date);
  })) return empty('The original teacher account cannot be verified. Check the report before arranging relief.');
  const locked=new Set(view.locked);
  const stale=new Set(view.unverified);
  for (const item of report.plan || [])
    if (!locked.has(item.period) && !sameSavedLesson(view,item)) stale.add(item.period);
  // Only one proposal can cover a shared demand. Do not disclose another
  // teacher's report, chosen colleague, notes or identity.
  const held=new Set();
  for (const lesson of view.lessons) {
    if (!lesson.shared) continue;
    if (calendar.some(row=>row.id!==report.id && row.date===report.date && row.reliefRequired!==false &&
      row.plan?.some(item=>item.period===lesson.period && item.staffId && sameSavedLesson(view,item))))
      held.add(lesson.period);
  }
  const labels=set=>[...set].map(p=>'P'+p).join(', ');
  const message=[
    locked.size && labels(locked)+' already started or confirmed. Check Lesson cover.',
    stale.size && labels(stale)+' changed or could not be verified. Review the saved item in Edit relief instructions.',
    held.size && labels(held)+' already has a proposal for this shared lesson.',
  ].filter(Boolean).join(' ');
  view.lessons=view.lessons.filter(l=>!stale.has(l.period) && !held.has(l.period));
  if (!view.lessons.length) return empty(message);
  const eligible=p=>view.lessons.some(l=>l.period===p);
  view.colleagues=view.colleagues.map(c=>({...c,available:c.available.filter(eligible),combine:c.combine.filter(eligible)}))
    .filter(c=>c.available.length || c.combine.length);
  if (message) view.message=message;
  view.periodStarts=starts;
  view.review=proposalReference(sql,user,report,view,profiles,starts);
  return view;
}
