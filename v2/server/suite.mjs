import {captureSimulation} from './roster-simulation.mjs';
import { adHocContact, checkAdHocChanges } from './roster-adhoc.mjs';
import {teachingGroupSource,guardTeachingGroups} from './roster-teaching-groups.mjs';
import { checkDecision, decisionReceipt, visibleAction } from './roster-decision.mjs';
import { requireCellLock,committedCell,guardLockedDraft,guardAppliedCells } from './roster-cell-locks.mjs';
import { manualCommit } from './roster-manual.mjs';
import {inReview,validReview} from '../public/roster-review-scope.js';
import { instructionReview } from './roster-instruction-review.mjs';
import {arrangementPreview} from './roster-arrangements.mjs';
import { rosterCalendar } from './roster-holidays.mjs';
import { rosterMailConnected } from './roster-mail.mjs';
import { rememberBaseline, listBaselines, reuseBaseline } from './roster-baselines.mjs';
import { reliefAudit } from './stapler-relief.mjs';
import { stapler, applyStapler, guardStapler, retireDutyRequests, retireMemberRequests } from './roster-stapler.mjs';
import { dailyReport, captureDailyReport } from './roster-daily-report.mjs';
import { saveTimetable, operationalTimetable, teacherPattern, dailyTimetable } from './roster-public-timetable.mjs';
import { manageExternal } from './roster-external.mjs';
import { verifyCaps } from './roster-caps.mjs';
import { personalHistory } from './roster-personal-history.mjs';
import { personalQuota } from './roster-personal-quota.mjs';
import { reportReader } from './roster-report-identity.mjs';
import { instructionSources, reportReceipts, reportAbsence, reportAudience, reportsOnly, reportChanges } from './roster-reports.mjs';
import { rosterHealth, schedulerArchive, importBaseline, rosterPublication } from './roster-operations.mjs';
import { calendarHelper, helperClientId, setupAllowed } from './calendar-helper.mjs';
import { openingHistory, openingReplay, prepareOpening, recordOpening } from './roster-opening-ledger.mjs';
import { recordAbsenceAccounts } from './roster-arrangement-links.mjs';
import { retireReleasedPeers, retireCovered, guardPeerPublication, prepareLessonRequests, exchangeAction, exchangeView, withPeerReservations } from './roster-exchange.mjs';
import { planningClock, reviewClocks } from './roster-duty-times.mjs';
import { ownCancellations } from './roster-cancellations.mjs';
import { preferences } from './wa-settings.mjs';
import { noticeDirectory } from './wa-roster.mjs';
import { timetableAbsences, releaseAbsence, protectAbsences, recordConfirmedReport } from './roster-release.mjs';
import { contacts, setupDispatch, changeNotices, whatsapp, ownDuties, rosterInbox } from './wa.mjs';
import { quotaInputs, validateQuotaSettings, openingCap, rosterGroup } from '../public/roster-quota.js';
import { publishedCounts } from '../public/suite-roster-policy.js';
import {reliefExclusions} from './roster-eligibility.mjs';
import {regularDefaults,markCalculatedOpenings} from './roster-regular.mjs';
import { absenceDirectory, providerAvailability } from './roster-availability.mjs';
import { readRoster, writeRoster, reportIndex, noticeRoster, confirmationDay } from './suite-roster-storage.mjs';
import { allocationView, recordAllocationLogs } from './roster-allocation-log.mjs';
import { dailyDriveChange } from './roster-daily-drive.mjs';
import { Members } from './members.mjs';
import { Problem } from './classes.mjs';
import { authenticate, loginAction, signIn, schoolStore } from './auth.mjs';
import * as calendar from './suite-calendar.mjs';
import { cancelTimetableConflicts, venueAudit, updateOwnerAccess, register, occupancy, checkRegister, checkOccupancy } from './venue-source.mjs';
import * as venues from './suite-venues.mjs';
import * as roster from './suite-roster.mjs';
import { equipmentRequest } from './equipment-db.mjs';
const equipment = {};

const apps = {
  calendar,
  venues,
  roster,
  layout: {},
  lord: equipment,
  starlord: equipment,
  overlord: equipment,
};
const openApps = new Set(['layout', 'starlord']);
const schoolApps = new Set(['calendar', 'venues', 'roster', 'lord']);
const guest = { email: '', role: 'user' };
export const isApp = (app) => Object.hasOwn(apps, app);
const json = (body, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
const fail = (error, status = 403) => json({ error }, status);
export async function suiteFetch(request, env, app) {
  const url = new URL(request.url),
    prefix = '/' + app + '/',
    file = url.pathname.slice(prefix.length);
  if (url.pathname === '/' + app)
    return Response.redirect(url.origin + '/v2' + prefix + url.search, 302);
  if (file === 'api/login' || file === 'api/logout')
    return loginAction(request, env, file.slice(4), app);
  const read = ['GET', 'HEAD'].includes(request.method);
  const board = app === 'starlord';
  const manage = board && url.searchParams.get('manage') === '1';
  if (read && openApps.has(app) && file === 'signin') {
    if (await authenticate(request, env, app))
      return Response.redirect(url.origin + '/v2' + prefix + (board ? '?manage=1' : ''), 302);
    return env.GOOGLE_CLIENT_ID
      ? signIn(env, app, request)
      : fail('Sign in with an authorised account.', 401);
  }
  // The public display never inherits an administrator session from another tab.
  const signage = board && (!manage || file === 'api/board');
  const identity =
    (!signage && (await authenticate(request, env, app))) ||
    ((signage || app === 'layout') && read ? { user: guest } : null);
  if (!identity) {
    if (!file && read && env.GOOGLE_CLIENT_ID) return signIn(env, app, request);
    return fail('Sign in with an authorised account.', 401);
  }
  if (file.startsWith('api/')) {
    if (
      request.method === 'POST' &&
      (request.headers.get('Origin') !== url.origin ||
        !request.headers.get('Content-Type')?.startsWith('application/json'))
    )
      return fail('Origin rejected.');
    const headers = new Headers(request.headers);
    headers.set('X-Verified-User', JSON.stringify(identity));
    return schoolStore(env).fetch(new Request(request, { headers }));
  }
  if (
    !['GET', 'HEAD'].includes(request.method) ||
    !/^([a-z0-9.-]+\.(js|css|svg|json|jpg|webp)|landmark)?$/.test(file)
  )
    return fail('Not found', 404);
  if (file.startsWith('stapler-') && app !== 'roster') return fail('Not found', 404);
  // Preserve the existing script URL, authentication and cache policy.
  const assetName = app === 'roster' && file === 'suite.js' ? 'roster-start.js' : file;
  url.pathname = '/' + (assetName || (signage ? 'starlord' : app === 'roster' ? 'roster' : 'suite'));
  const asset = await env.ASSETS.fetch(new Request(url, request));
  const response = new Response(asset.body, asset);
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  const picker = app === 'overlord' || app === 'roster';
  response.headers.set(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "frame-ancestors 'self'",
      "script-src 'self' https://accounts.google.com/gsi/client" +
        (picker ? ' https://apis.google.com https://www.gstatic.com' : ''),
      "frame-src 'self' https://accounts.google.com" +
        (app === 'overlord' ? ' https://drive.google.com' : '') +
        (picker ? ' https://docs.google.com https://*.googleusercontent.com' : ''),
      "connect-src 'self' https://accounts.google.com https://www.googleapis.com" +
        (['calendar','roster'].includes(app)
          ? ' ' + (url.protocol === 'https:' ? 'wss://' : 'ws://') + url.host
          : '') +
        (picker ? ' https://content.googleapis.com https://docs.google.com' : ''),
      "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
      "media-src 'self' blob:",
      "img-src 'self' blob: data:" +
        (picker ? ' https://*.gstatic.com https://*.googleusercontent.com' : ''),
      "object-src 'none'",
      "base-uri 'self'",
    ].join('; '),
  );
  return response;
}

function rosterInputs(sql, state, user, profiles, brief=false) {
  const periodStarts = preferences(sql).timing.periodStarts;
  const authorised =
    user.role === 'admin' ||
    Object.values(state.onDuty || {}).some((list) => list.includes(user.email));
  if (!authorised && user.role !== 'power') return { periodStarts };
  const { plan, revision } = authorised && !brief ? rosterPublication(sql) : {};
  const absenceContacts = absenceDirectory(sql, profiles, Object.values(state.days || {})
    .filter(day => user.role === 'admin' || state.onDuty?.[day.date]?.includes(user.email)), plan?.teachers);
  if (!authorised || brief) return { absenceContacts, periodStarts };
  const inputs = quotaInputs(plan);
  const {blocked:excluded,datedOnly,collision}=reliefExclusions(sql);
  const dates=new Set(Object.values(state.days || {}).filter(day=>!day.staplerDate &&
    (user.role==='admin' || state.onDuty?.[day.date]?.includes(user.email))).map(day=>day.date));
  const rosterPeriodLimits={};
  const defaults=regularDefaults(sql,{periodStarts,plan,inputs,profiles,dates,rosterPeriodLimits,settings:state.quotaSettings});
  const reliefDefaults={};
  const visibleIds=new Set(inputs.staff.map(p=>p.id)), datedIds=new Set(), reliefIdentityHolds={};
  for (const day of Object.values(state.days || {})) {
    if (user.role!=='admin' && !state.onDuty?.[day.date]?.includes(user.email)) continue;
    const eligible=defaults(day,excluded);
    if (eligible) reliefDefaults[day.date]=eligible;
    for (const person of day.staff || []) {
      visibleIds.add(person.id);
      if (collision(person)) (reliefIdentityHolds[day.date]??=[]).push(person.id);
      else if (person.group==='Daily ad hoc' && datedOnly.has(person.id)) datedIds.add(person.id);
    }
  }
  const blocked=[...excluded].filter(id=>visibleIds.has(id));
  const verified = noticeDirectory(profiles);
  // Only the latest publication per date counts. Withheld dates cannot reveal individual duties.
  const weeklyGivenByDate = {};
  for (const [date, rows] of Object.entries(state.published || {})) {
    const visible =
      user.role === 'admin' ||
      state.visibility?.[date] === true ||
      state.onDuty?.[date]?.includes(user.email);
    weeklyGivenByDate[date] = visible ? publishedCounts(rows) : null;
  }
  return {
    absenceContacts,
    ...rosterCalendar(sql),
    ...(blocked.length ? {reliefExclusions:blocked} : {}),
    ...(Object.keys(rosterPeriodLimits).length ? {rosterPeriodLimits} : {}),
    ...(Object.keys(reliefDefaults).length ? {reliefDefaults} : {}),
    ...(Object.keys(reliefIdentityHolds).length ? {reliefIdentityHolds} : {}),
    ...(datedIds.size ? {datedReliefOnly:[...datedIds]} : {}),
    periodStarts,
    issuedClock: planningClock(sql,state,Date.now(),user),
    quotaInputs: {
      ...inputs,
      weeklyGivenByDate,
      planName: plan?.name || '',
      teachingGroupSource:teachingGroupSource(plan,revision),
      revision,
    },
    staff: inputs.staff.map(row => ({
      id:row.id, ttbName:row.name, group:rosterGroup(row),
      ...openingCap(row),
    })),
    adHocContacts: profiles
      .filter(({ id }) => verified(id) && !excluded.has(id))
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// Store the duty change with its existing actor, revision and timestamp.
// The same audit row goes through recovery and cannot outlive a failed save.
const dutyPrefix = 'SMC duty v1 ';
function dutyAction(previous, data, period) {
  const row = period?.after || period?.before;
  const action = row
    ? (period.after ? period.before ? 'Edited' : 'Added' : 'Removed') +
      ' SMC duty period ' + row.from + ' to ' + row.to
    : 'Edited SMC duty dates';
  // Group identical handovers so a year of dates stores the team only once.
  const changes = new Map();
  const dates = new Set([...Object.keys(previous.onDuty || {}), ...Object.keys(data.onDuty || {})]);
  for (const date of [...dates].sort()) {
    const before = [...(previous.onDuty?.[date] || [])].sort();
    const after = [...(data.onDuty?.[date] || [])].sort();
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    const key = JSON.stringify([before,after]);
    if (!changes.has(key)) changes.set(key,{dates:[],before,after});
    changes.get(key).dates.push(date);
  }
  return dutyPrefix + JSON.stringify({action,changes:[...changes.values()]});
}
function readDutyAction(row, details) {
  if (!row.action?.startsWith(dutyPrefix)) return row;
  const {action,changes} = JSON.parse(row.action.slice(dutyPrefix.length));
  return {...row,action,...(details ? {changes} : {})};
}
function dutyAudit(sql,user) {
  if (user.role!=='admin') return {};
  const dutyHistory=[...sql.exec(`SELECT revision,actor,at,action FROM suite_history
    WHERE module='roster' AND (action LIKE ? OR action LIKE '% SMC duty period %' OR action='Edited SMC duty dates')
    ORDER BY revision DESC LIMIT 100`,dutyPrefix+'%')].map(row=>readDutyAction(row,true));
  return {dutyHistory};
}
// Home and Report Absence do not need timetable IDs or historical plans.
// Single date review adds just the authorised draft, publication and lineup.
// A partial projection is never a source document for a write.
function rosterStart(sql, user, revision, reviewDate, reviewUntil) {
  const today=new Date(Date.now()+28800000).toISOString().slice(0,10);
  const index=reportIndex(sql,user);
  const {onDuty,absenceCalendar,absenceTypes,dutyPeriods}=index.data;
  const day=noticeRoster(sql,today,today);
  const profiles=contacts(sql);
  const {lessons=[],staplerDate}=day.days?.[today] || {};
  const manager=user.role==='admin' || onDuty?.[today]?.includes(user.email);
  const summary=roster.dashboard(day,user);
  const source={onDuty,absenceCalendar,absenceTypes,dutyPeriods};
  let issuedByDate = {};
  const exchange={};
  if (reviewDate) {
    const selected=index.review(reviewDate,reviewUntil);
    issuedByDate=reviewClocks(sql,selected,user);
    const dated={...source,days:selected.days,published:selected.published,
      visibility:selected.visibility,exchange:selected.exchange};
    if (Object.keys(dated.days).length) {
      const starts=preferences(sql).timing.periodStarts;
      const now=Date.now(), project=providerAvailability(sql,absenceCalendar || [],profiles);
      source.days=withPeerReservations(dated,starts,now,project).days;
      if (dated.exchange?.proposals?.some(p=>source.days[p.date])) {
        const scoped=exchangeView({...dated,days:source.days},profiles,user,starts,now,project,undefined,
          reviewUntil ? undefined : reviewDate);
        for(const date of Object.keys(source.days)) {
          const proposals=scoped[date]?.proposals;
          if(proposals?.length)exchange[date]={proposals};
        }
      }
    }
    source.published=dated.published;
    source.visibility=dated.visibility;
    for(const [date,status] of Object.entries(roster.dashboard(dated,user)))
      if (inReview({reviewDate,reviewUntil},date)) summary[date]=status;
    if (user.role==='admin' || user.role==='power') {
      for (const date of index.schoolDates) if (!onDuty?.[date]?.length)
        summary[date]={published:source.visibility?.[date]===true && index.publishedDates.includes(date),
          officers:[],missingDuty:true};
    }
  }
  const visible=roster.view(source,user);
  return {
    brief:true, user, revision, exchange, ...(reviewDate ? dutyAudit(sql,user) : {}),
    data:{onDuty:visible.onDuty, absenceCalendar:visible.absenceCalendar, absenceTypes:visible.absenceTypes,
      // Keep a marker inside the projection in case it is accidentally posted as a full plan.
      ...(reviewDate ? {reviewDate,...(reviewUntil && {reviewUntil}),days:visible.days || {},published:visible.published || {},
        dutyPeriods:visible.dutyPeriods} : {})},
    ...rosterInputs(sql,{onDuty,days:visible.days},user,profiles,true),
    rosterSummary:summary,
    rosterInbox:rosterInbox(sql,user.role,user.email,day),
    waDuties:ownDuties(sql,day,user.email,profiles),
    issuedByDate, waCancellations:{},
    timetable:manager && lessons.length ?
      (staplerDate===today || lessons.some(l=>l.suspended) ? 'Suspended' : 'Regular') : '',
  };
}

// Resolve the same school directory once, within the current transaction.
// Never retain a previous identity or an old publication across requests.
function rosterProjection(sql, data, user) {
  const profiles = contacts(sql);
  const inputs = rosterInputs(sql,data,user,profiles);
  const currentDecisions=new Map();
  const allocation=allocationView(sql,data,user,currentDecisions);
  return {
    ...inputs,
    ...dutyAudit(sql,user),
    ...allocation,
    timetableAbsences: timetableAbsences(sql,data,user,Date.now(),profiles),
    waDuties: ownDuties(sql,data,user.email,profiles,currentDecisions),
    waCancellations: ownCancellations(sql,data,user.email,profiles),
    issuedByDate: reviewClocks(sql,data,user),
    exchange: exchangeView(data,profiles,user,inputs.periodStarts,Date.now(),
      providerAvailability(sql,user.role === 'user' ? undefined : data.absenceCalendar || [],profiles),sql),
    rosterInbox: rosterInbox(sql,user.role,user.email,data),
    rosterSummary: roster.dashboard(data,user),
  };
}

const parityAudit = command => command.weekParity && Object.keys(command.weekParity).length
  ? ' · Week choices ' + Object.entries(command.weekParity).map(([date,parity]) => date + ' ' + parity).join(', ')
  : '';

const confirmationPrefix = date => 'Confirmed timetable absence ' + date + ' · ';

// The client already has the baseline. Only skip a short, complete sequence
// of calendar reports and confirmations whose effects fit the same date patch.
// Any duty, publication, lesson or assignment edit requires a fresh review.
function confirmationGap(sql,base,revision,date) {
  if (!Number.isSafeInteger(base) || base < 0 || base >= revision || revision - base > 64) return;
  let expected = base, reports = false;
  for (const row of sql.exec(
    "SELECT revision,action FROM suite_history WHERE module='roster' AND revision>? AND revision<=? ORDER BY revision",
    base,revision,
  )) {
    if (row.revision !== ++expected) return;
    if (['Report absence','Edit report','Cancel report'].includes(row.action)) reports = true;
    else if (!row.action?.startsWith(confirmationPrefix(date))) return;
  }
  if (expected === revision) return {reports};
}

export class Suite {
  role(app, email) {
    if (!email) return openApps.has(app) ? 'user' : null;
    return (
      this.members.get(app)?.role(email) ||
      (schoolApps.has(app) && /^[^@\s]+@gsps\.edu\.sg$/.test(email) ? 'user' : null)
    );
  }
  constructor(sql, env) {
    this.sql = sql;
    this.env = env;
    setupDispatch(sql);
    this.client = env.GOOGLE_CLIENT_ID;
    this.dailyMail = rosterMailConnected(env);
    this.googlePickerApiKey = env.GOOGLE_PICKER_API_KEY || '';
    this.rosterStaffGroup = env.ROSTER_STAFF_GROUP || '';
    this.rosterManagerGroup = env.ROSTER_MANAGER_GROUP || '';
    this.members = new Map(Object.keys(apps).map((app) => [app, new Members(sql, app, env)]));
    sql.exec(
      'CREATE TABLE IF NOT EXISTS suite_documents(module TEXT PRIMARY KEY,revision INTEGER,data TEXT)',
    );
    sql.exec(
      'CREATE TABLE IF NOT EXISTS suite_history(module TEXT,revision INTEGER,actor TEXT,at INTEGER,action TEXT)',
    );
    sql.exec('CREATE INDEX IF NOT EXISTS suite_history_revisions ON suite_history(module,revision)');
  }
  run(app, action, user, body, checkLock, checkApplied) {
    if (app==='roster') user=reportReader(this.sql,user);
    const directory = this.members.get(app),
      { role, email } = user;
    if (!directory || this.role(app, email) !== role) throw new Problem('Access changed.', 403);
    if (body && body.expectedActor !== email) throw new Problem('Account changed.', 403);
    const reviewDate = app === 'roster' ? body?.reviewDate : undefined;
    const reviewUntil = app === 'roster' ? body?.reviewUntil : undefined;
    if (app === 'roster' && (body?.expectedRole !== undefined || reviewDate !== undefined) &&
        body.expectedRole !== role) throw new Problem('Access changed. Refresh Roster.', 403);
    if (app === 'roster' && action==='save' && body?.data &&
        (Object.hasOwn(body.data,'reviewDate') || Object.hasOwn(body.data,'reviewUntil')))
      throw new Problem('Open the full timetable before saving changes.',409);
    if (app==='roster' && action==='review' && reviewDate===undefined)
      throw new Problem('Select a valid date.');
    if (reviewDate !== undefined || reviewUntil !== undefined) {
      if (!validReview({reviewDate,reviewUntil})) throw new Problem('Select a valid date.');
      if (action==='save') {
        const keys=Object.keys(body.data || {});
        const confirmation=keys[0]==='confirmRelief' && body.confirmationPatch===true &&
          inReview(body,body.data.confirmRelief?.date) &&
          validReview({reviewDate:body.data.confirmRelief.date}) && body.reviewed;
        if (keys.length!==1 || !(confirmation || ['onDuty','dutyPeriod'].includes(keys[0])))
          throw new Problem('Open the full timetable before saving changes.',409);
      } else if (!['review','updates'].includes(action)) throw new Problem('Check the Roster action.');
    }
    if (action === 'members' && body) {
      const changed = directory.apply(email, body);
      if (app==='roster') retireMemberRequests(this.sql,changed,email,Date.now(),body.operation==='remove');
      if (app === 'venues') updateOwnerAccess(this.sql, changed, email,
        body.operation !== 'remove' && body.role === 'power');
      return directory.read();
    }
    const handler = apps[app],
      key = app;
    if (handler === equipment) throw new Problem('Use the equipment database.', 400);
    const [doc] = this.sql.exec('SELECT revision,data FROM suite_documents WHERE module=?', key);
    const revision = doc?.revision || 0;
    if (app==='roster' && action==='save' && Object.hasOwn(body?.data || {},'manualCell'))
      return manualCommit(this.sql,user,body,revision,Date.now(),checkLock);
    if (reviewDate && action==='review') return rosterStart(this.sql,user,revision,reviewDate,reviewUntil);
    if (app === 'roster' && action === 'start' && !body)
      return rosterStart(this.sql,user,revision);
    if (app === 'roster' && action === 'timetable' && body?.daily===true && body.type==='mine')
      return dailyTimetable(this.sql,user,body.date,body.teacher,revision,body.publication);
    if (app === 'roster' && action === 'timetable' && body)
      return body.weekly === true ? teacherPattern(this.sql,user,body.date,body.teacher,body.type) :
        operationalTimetable(this.sql,body.date,body.meeting===true);
    if (app==='roster' && action==='simulate') {
      if (!body) throw new Problem('Choose the simulation dates.',405);
      return captureSimulation(this.sql,user,body,revision,Date.now());
    }
    if (app==='roster' && action==='adhoc-contact' && body)
      return adHocContact(this.sql,user,body,revision,Date.now());
    if (app === 'roster' && action === 'stapler' && body)
      return stapler(this.sql,user,body,revision);
    if (app === 'roster' && action === 'personal-history')
      return personalHistory(this.sql,user,body,revision);
    if (app === 'roster' && action === 'personal-quota' && body)
      return personalQuota(this.sql,user,body,revision);
    if (app === 'roster' && action === 'daily-report' && body)
      return dailyReport(this.sql,user,body,revision,Date.now(),this.dailyMail);
    if (app === 'roster' && action === 'arrangements' && body) return arrangementPreview(this.sql,user,body);
    if (app === 'roster' && action === 'saved-baselines' && body)
      return listBaselines(this.sql,user,body);
    if (app === 'roster' && action === 'opening-history' && body)
      return openingHistory(this.sql,user,body);
    if (app === 'roster' && action === 'scheduler-archive' && body)
      return schedulerArchive(this.sql,user,body);
    if (app === 'roster' && action === 'health' && !body)
      return rosterHealth(this.sql,user,revision);
    if (app === 'roster' && action === 'decision-check' && body)
      return checkDecision(this.sql,user,body);
    if (app === 'roster' && action === 'report-receipts' && body)
      return reportReceipts(this.sql,user,body);
    if (app === 'roster' && action === 'report-instructions' && body)
      return instructionReview(this.sql,user,body,revision);
    if (app === 'roster' && (action === 'report' || action === 'report-preview') && body)
      return reportAbsence(this.sql, user, body, revision, action==='report-preview');
    if (app === 'roster' && action === 'updates' && body) {
      // Only a consecutive sequence of report receipts permits a partial
      // refresh. A changed timetable, publication or duty list requires state.
      return reportsOnly(this.sql,body.revision,revision)
        ? reportChanges(this.sql,user,revision,body)
        : reviewDate ? rosterStart(this.sql,user,revision,reviewDate,reviewUntil)
        : this.run(app,body.brief===true?'start':'state',user);
    }
    // Only this single command is allowed to work from a partial draft.
    // Older browser tabs still need a complete replacement after every save.
    const confirmation = app === 'roster' && action === 'save' && body?.data?.confirmRelief &&
      body.confirmationPatch !== false && Object.keys(body.data).length === 1
      ? confirmationDay(this.sql,body.data.confirmRelief.date) : null;
    const stored = app === 'roster'
      ? confirmation?.data ?? readRoster(this.sql, action === 'state' ? user : null) : null;
    // Scoped state can omit other teachers’ reports. Ask for the exact date
    // privately when computing peer choices, never widen the returned view.
    const project = stored && providerAvailability(this.sql,
      action === 'state' && role === 'user' ? undefined : stored.absenceCalendar || []);
    let previous = stored ? withPeerReservations(stored, preferences(this.sql).timing.periodStarts, Date.now(), project)
      : doc ? JSON.parse(doc.data) : {};
    let context = app, venueOccupancy;
    const projection = {};
    if (app === 'venues') {
      const [snapshot] = this.sql.exec(`SELECT rowid AS edition, json_extract(data,'$.id') AS planId,
        json_extract(data,'$.venues') AS venues FROM publications ORDER BY rowid DESC LIMIT 1`);
      const source = snapshot?.venues && JSON.parse(snapshot.venues);
      previous = register(previous,source);
      projection.deployedIds = (source || []).map(r => r.id);
      projection.venues = (source || []).map(({id,unit,name,short}) => ({id,unit,name,short}));
      context = { deployedIds:projection.deployedIds,
        powerUsers:directory.all().filter(m => m.role === 'power').map(m => m.email) };
      venueOccupancy = rooms => occupancy(this.sql,rooms,source,preferences(this.sql).timing.periodStarts,snapshot);
      if (action !== 'save' || !body) projection.occupancy = venueOccupancy(previous.rooms);
    }
    if (action === 'save' && body) {
      if (
        (!handler.validate && !handler.apply) ||
        (role === 'user' && !['venues', 'lord', 'roster', 'calendar'].includes(app)) ||
        app === 'starlord'
      )
        throw new Problem('Editing is restricted.', 403);
      if (app==='roster' && Object.hasOwn(body,'quotaReview')) {
        const review=body.quotaReview;
        if (!review || review.revision!==revision || body.revision!==revision ||
            body.data?.days?.[review.date]?.date!==review.date)
          throw new Problem('Roster changed. Refresh and review Apply R again.',409);
        if (!review.edition || rosterPublication(this.sql).revision!==review.edition)
          throw new Problem('Published Deploy changed. Refresh and review Apply R again.',409);
      }
      const gap = confirmation && body.confirmationPatch === true && body.expectedRole === role &&
        body.reviewed && confirmationGap(this.sql,body.revision,revision,confirmation.date);
      if (app === 'roster' && Object.hasOwn(body.data || {},'openingBalance')) {
        const receipt=openingReplay(this.sql,user,body.data);
        if (receipt) return {
          ...this.run(app,'state',user),openingReceipt:receipt,openingReplay:true,recovered:true,
          warning:'Opening save verified at revision '+receipt.revision+'. Showing current Roster.',
        };
      }
      if (body.revision !== revision && !gap && !(app === 'roster' &&
          body.data?.days && !body.data.absenceEntry && !body.data.confirmRelief &&
          reportsOnly(this.sql,body.revision,revision)))
        throw new Problem('Another user saved changes. Refresh before retrying.', 409);
      let data = body.data;
      if (!data || typeof data !== 'object' || Array.isArray(data))
        throw new Problem('Invalid data.');
      const receipt=app==='roster' ? decisionReceipt(this.sql,user,body) : '';
      let profiles, opening, openingAction, reliefImpact;
      try {
        if (app==='roster' && Object.hasOwn(data,'workingPeriods')) {
          throw new Problem('This Staff form has been retired. Refresh to use the dated timetable.',409);
        } else if (app==='roster' && Object.hasOwn(data,'dailyLogExport')) {
          if (Object.keys(data).length!==1) throw new Problem('Save the daily log separately.');
          data=dailyDriveChange(this.sql,previous,user,data.dailyLogExport,this.rosterStaffGroup);
        } else if (app === 'roster' && Object.hasOwn(data, 'openingBalance')) {
          const prepared=prepareOpening(previous,user,data.openingBalance);
          opening=prepared.detail;
          data=roster.apply(prepared.next,previous,user,preferences(this.sql).timing.periodStarts,project);
        } else if (app === 'roster' && Object.hasOwn(data, 'applyStapler')) {
          if (Object.keys(data).length !== 1) throw new Problem('Apply one confirmed plan at a time.');
          const effective = applyStapler(this.sql,previous,user,data.applyStapler,revision,Date.now(),
            impact=>{reliefImpact=impact;});
          const date=data.applyStapler.date;
          checkApplied?.(previous.days?.[date],effective.days[date]);
          data = {runs:[],published:{},...effective};
          // Only the server rebuild above can authorise this date. No
          // browser supplied roster, editor role or publishing right.
          roster.validate(data,previous,user,preferences(this.sql).timing.periodStarts,project,planningClock(this.sql,previous),date);
        } else if (app === 'roster' && Object.hasOwn(data, 'importBaseline')) {
          data = importBaseline(this.sql, previous, user, data);
          rememberBaseline(this.sql, user, body.data.importBaseline, data.days);
        } else if (app === 'roster' && Object.hasOwn(data, 'reuseBaseline')) {
          data = reuseBaseline(this.sql, previous, user, data);
        } else if (app === 'roster' && Object.hasOwn(data, 'releaseAbsence')) {
          data = releaseAbsence(this.sql, data, previous, user);
        } else if (
          app === 'roster' &&
          Object.hasOwn(data, 'quotaSettings') &&
          Object.keys(data).length === 1
        ) {
          if (role !== 'admin')
            throw new Problem('Only administrators can change R calculations.', 403);
          data = {
            ...previous,
            quotaSettings: validateQuotaSettings(data.quotaSettings),
          };
        } else if (app === 'roster' && Object.hasOwn(data, 'lessonAction')) {
          if (Object.keys(data).length !== 1) throw new Problem('Save lesson actions separately.');
          data = exchangeAction(
            previous,
            contacts(this.sql),
            user,
            data.lessonAction,
            preferences(this.sql).timing.periodStarts,Date.now(),project,this.sql,
          );
        } else if (app === 'roster' && Object.hasOwn(data, 'confirmRelief')) {
          const day = previous.days?.[data.confirmRelief?.date];
          const allowed = day?.staff && (role === 'admin' || previous.onDuty?.[day.date]?.includes(email));
          if (allowed) profiles = contacts(this.sql);
          data = roster.confirmRelief(data, previous, user,
            allowed ? absenceDirectory(this.sql, profiles, [day]) : [],
            preferences(this.sql).timing.periodStarts,Date.now(),body.reviewed);
        } else if (app === 'roster') {
          data = roster.apply(data, previous, user, preferences(this.sql).timing.periodStarts, project,
            planningClock(this.sql,previous));
          checkAdHocChanges(this.sql,previous,data,body.adHocReview);
        } else if (handler.apply) data = handler.apply(data, previous, user, app);
        else {
          handler.validate(data, previous, user, context);
          if (app === 'venues') {
            checkRegister(data,previous,context.deployedIds);
            // Use the validated links and buffers being saved, including newly extended hours.
            projection.occupancy = venueOccupancy(data.rooms);
            checkOccupancy(data,previous,projection.occupancy);
          }
        }
      } catch (err) {
        if (err instanceof Problem) throw err;
        if (gap) throw new Problem('The report or timetable changed. Refresh and review before confirming.',409);
        throw new Problem(err.message);
      }
      if (app === 'roster') {
        guardTeachingGroups(this.sql,previous,data);
        if (!Object.hasOwn(body.data,'dailyLogExport') &&
            JSON.stringify(data.allocationDaily)!==JSON.stringify(previous.allocationDaily))
          throw new Problem('Save daily log reservations and receipts separately.',409);
        if (Object.keys(body.data).length !== 1 || !Object.hasOwn(body.data, 'quotaSettings')) {
          if (JSON.stringify(data.quotaSettings) !== JSON.stringify(previous.quotaSettings))
            throw new Problem('Save R calculation settings separately.', 403);
        }
        markCalculatedOpenings(previous,data,body.quotaReview);
        if (!Object.hasOwn(body.data, 'releaseAbsence')) protectAbsences(previous, data);
        if (!reliefImpact && !Object.hasOwn(body.data, 'lessonAction') && !Object.hasOwn(body.data,'releaseAbsence')) {
          if (previous.exchange) data = { ...data, exchange: retireReleasedPeers(previous.exchange,previous.days,data.days,Date.now()) };
          else if (Object.hasOwn(data, 'exchange'))
            throw new Problem('Save lesson actions separately.');
        }
        if (Object.hasOwn(body.data,'confirmRelief')) {
          const command=body.data.confirmRelief;
          const report=previous.absenceCalendar.find(r=>r.id===command.id && r.date===command.date);
          data=prepareLessonRequests(data,report,command.staffId,profiles,preferences(this.sql).timing.periodStarts,
            project,Date.now(),instructionSources(this.sql,report,revision+1),this.sql,revision+1);
          recordConfirmedReport(this.sql,command.date,data.days[command.date].absences.at(-1),report);
        }
        if (Object.keys(data.allocationDrive || {}).length !== Object.keys(previous.allocationDrive || {}).length) {
          const available = new Set(allocationView(this.sql, previous).allocationLogs.map((log) => log.id));
          for (const id of Object.keys(data.allocationDrive))
            if (!previous.allocationDrive?.[id] && !available.has(id))
              throw new Problem('Only staff visible allocation logs can be shared.');
        }
        if (!Object.hasOwn(body.data, 'releaseAbsence')) {
          guardPeerPublication(data,data.archive?.[previous.archive?.length || 0],()=>profiles ?? contacts(this.sql));
          verifyCaps(this.sql, previous, data, user);
        }
        if (data.exchange) {
          const exchange=retireCovered(data.exchange,previous.days,data.days,Date.now(),project);
          if (exchange!==data.exchange) data={...data,exchange};
        }
        recordAllocationLogs(this.sql, previous, data, user, revision + 1, body.data);
        data = withPeerReservations(data, preferences(this.sql).timing.periodStarts, Date.now(),
          providerAvailability(this.sql, data.absenceCalendar || [],profiles));
        saveTimetable(this.sql, previous, data, Object.hasOwn(body.data,'releaseAbsence'));
        if (!Object.hasOwn(body.data,'applyStapler')) guardStapler(this.sql,previous,data,
          Object.hasOwn(body.data,'importBaseline') || Object.hasOwn(body.data,'reuseBaseline'));
        if (Object.hasOwn(body.data,'onDuty') || Object.hasOwn(body.data,'dutyPeriod'))
          retireDutyRequests(this.sql,previous,data,email,Date.now());
        captureDailyReport(this.sql,previous,data,user,Date.now(),Object.hasOwn(body.data,'releaseAbsence'));
        openingAction=recordOpening(this.sql,previous,data,user,revision+1,body,opening);
        recordAbsenceAccounts(this.sql,previous,data,profiles);
        if (confirmation) confirmation.save(data.days[confirmation.date],data.exchange);
        else {
          writeRoster(this.sql, data, stored);
          const now = Date.now();
          cancelTimetableConflicts(this.sql,previous,data,preferences(this.sql).timing.periodStarts,email,now,
            (next,prior,rev)=>changeNotices(this.sql,'venues',next,prior,email,rev,now,this.env),body.data.applyStapler);
        }
      }
      // A changed draft is not a new teacher release. Venue conflicts
      // are handled independently above, in the same transaction.
      if (!reliefImpact) changeNotices(this.sql, app, data, previous, email, revision + 1, Date.now(), this.env,
          app==='roster' && Object.hasOwn(body.data,'releaseAbsence'));
      const raw = app === 'roster' ? '{}' : JSON.stringify(data);
      if (new TextEncoder().encode(raw).length > 1800000)
        throw new Problem('Module data exceeds storage capacity. Contact an administrator.');
      this.sql.exec(
        'INSERT OR REPLACE INTO suite_documents VALUES (?,?,?)',
        key,
        revision + 1,
        raw,
      );
      this.sql.exec(
        'INSERT INTO suite_history VALUES (?,?,?,?,?)',
        app,
        revision + 1,
        email,
        Date.now(),
        app === 'venues' ? venueAudit(previous,data,email)
        : openingAction ? openingAction
        : app === 'roster' && Object.keys(body.data).length===1 && (body.data.dutyPeriod || body.data.onDuty)
          ? dutyAction(previous,data,body.data.dutyPeriod)
        : app === 'roster' && body.data.applyStapler
          ? 'Applied shared STAPLER ' + body.data.applyStapler.date + ' · version ' + body.data.applyStapler.version + reliefAudit(reliefImpact)
        : app === 'roster' && body.data.reuseBaseline
          ? 'Reused timetable ' + body.data.reuseBaseline.id + ' · ' + body.data.reuseBaseline.links.map(item=>item.date).join(', ') + parityAudit(body.data.reuseBaseline)
        : app === 'roster' && body.data.importBaseline
          ? 'Imported aSc timetable ' + body.data.importBaseline.date +
            (body.data.importBaseline.through ? ' to ' + body.data.importBaseline.through : '') +
            ' · ' + body.data.importBaseline.week + parityAudit(body.data.importBaseline) +
            (body.data.importBaseline.skipped?.length ? ' · Skipped ' + body.data.importBaseline.skipped.join(', ') : '')
        : app === 'roster' && body.data.confirmRelief
          ? confirmationPrefix(body.data.confirmRelief.date) +
            body.data.confirmRelief.periods.map((p) => 'P' + p).join(', ') + ' · ' + body.data.confirmRelief.id + receipt
          : app === 'calendar' && body.data.publishYear
            ? (body.data.visible ? 'Published ' : 'Hid from staff ') + body.data.publishYear
          : app === 'calendar' && ['start','finish'].includes(body.data.calendarControl?.action)
            ? 'Helper sync ' + body.data.calendarControl.action + ' ' +
              (previous.sync?.target || data.sync?.target) + ' ' + (previous.sync?.year || data.sync?.year) +
              (body.data.calendarControl.action === 'finish' ? ' ' + body.data.calendarControl.completed + '/' + previous.sync.count : '')
            : 'save' + receipt,
      );
      if (confirmation) {
        const {date} = confirmation;
        const {days,published} = roster.view(data,user);
        const {absences,peerReservations} = days[date];
        const periodStarts = preferences(this.sql).timing.periodStarts;
        const now = Date.now();
        const changes=gap?.reports && reportChanges(this.sql,user,revision+1,body);
        return {
          revision: revision + 1, confirmedDate: date, periodStarts,
          ...(gap ? {rebasedFrom:body.revision} : {}),
          ...(changes && {reportRows:changes.reportRows,...(changes.peerUpdates && {peerUpdates:changes.peerUpdates})}),
          ...(body.confirmationPatch === true ? {absences,peerReservations} : {data:{days,published}}),
          timetableAbsences: timetableAbsences(this.sql,data,user,now,profiles),
          exchange: exchangeView(data,profiles,user,periodStarts,now,
            providerAvailability(this.sql,data.absenceCalendar,profiles),this.sql,date),
        };
      }
      // Only the response is scoped. Duty commands still validate and persist
      // the canonical plan, with the same revision, audit and notice steps.
      if (reviewDate) return rosterStart(this.sql,user,revision+1,reviewDate,reviewUntil);
      return {
        revision: revision + 1,
        ...(opening && {openingReceipt:{id:opening.command.requestId,revision:revision+1}}),
        ...(app === 'roster' ? rosterProjection(this.sql,data,user) : {}),
        ...projection,
        data: handler.view ? handler.view(data, user, context) : data,
      };
    }
    if (action !== 'state' || body) throw new Problem('Unknown operation.', 404);
    const result = {
      googleClientId: this.client,
      user,
      revision,
      ...projection,
      data: handler.view ? handler.view(previous, user, context) : role === 'user' ? {} : previous,
    };
    if (role === 'admin') {
      result.access = directory.read();
      if (app === 'roster') {
        result.googlePickerApiKey = this.googlePickerApiKey;
        result.rosterStaffGroup = this.rosterStaffGroup;
        result.rosterManagerGroup = this.rosterManagerGroup;
        result.adminEmails = result.access.members
          .filter((m) => m.role === 'admin')
          .map((m) => m.email);
      }
      result.history = this.sql
        .exec('SELECT * FROM suite_history WHERE module=? ORDER BY rowid DESC LIMIT 100', app)
        .toArray();
      if (app === 'roster') result.history = result.history.map(row=>readDutyAction(visibleAction(row),false));
    }
    if (app === 'roster')
      Object.assign(result,rosterProjection(this.sql,previous,user));
    if (['layout', 'calendar'].includes(app)) {
      const [snapshot] = this.sql.exec('SELECT data FROM publications ORDER BY rowid DESC LIMIT 1');
      if (snapshot) {
        const p = JSON.parse(snapshot.data);
        result.venues = (p.venues || []).map(({ id, unit, name, short }) => ({
          id,
          unit,
          name,
          short,
        }));
        if (app === 'layout') {
          const venues = {};
          for (const { id } of result.venues) {
            const entry = p.ip?.venues?.[id];
            if (entry)
              venues[id] = {
                form: entry.form,
                groups: entry.groups,
                level: entry.level,
              };
          }
          result.plan = {
            name: p.name,
            revision: p.revision,
            venues: result.venues,
            ip: { venues },
          };
        }
      }
    }
    return result;
  }
}
export async function suiteRequest(school, request, identity, app, action) {
  const { user, sessionId } = identity;
  try {
    if (request.method !== 'GET' && request.method !== 'POST')
      return fail('Method not allowed', 405);
    const body = request.method === 'POST' ? await request.json() : null;
    if (
      (request.method === 'POST' && !body) ||
      (sessionId && school.lookupSession(sessionId, app)?.email !== user.email)
    )
      return fail('Session expired.', 401);
    if (app === 'calendar' && action === 'helper' && body)
      return json(await calendarHelper(school, identity, request, body));
    if (app === 'calendar' && action === 'save' && body?.data?.calendarControl &&
        body.data.calendarControl.action !== 'settings')
      return fail('Reload Calendar to use Helper sync.', 409);
    if (apps[app] === equipment && action !== 'members')
      return json(await equipmentRequest(school, app, action, user, body, sessionId));
    if (app === 'roster' && action === 'duty-link' && body)
      return json(await manageExternal(school,user,body,sessionId));
    if (app === 'roster' && action === 'whatsapp' && body) {
      const result = await whatsapp(school, user, body);
      return result instanceof Response ? result : json(result);
    }
    // A client must explicitly support merging just one day's confirmation.
    if (app === 'roster' && action === 'save' && body?.data?.confirmRelief)
      body.confirmationPatch = body.confirmationPatch === true;
    let cellSocket;
    const result = school.ctx.storage.transactionSync(() => {
      if (app==='roster' && action==='save') guardLockedDraft(school,body?.data?.days);
      return school.suite.run(app,action,user,body,command=>{
        cellSocket=requireCellLock(school,identity,command);
      },(before,after)=>guardAppliedCells(school,before,after));
    });
    if (app==='roster' && action==='simulate') return json(await result());
    // Recovery expires with this authenticated session. A tab never stores this
    // date-specific key, sign-in material, or an editing token in web storage.
    if (app==='roster' && action==='stapler' && sessionId && body?.tabRecovery===true &&
        ['read','acquire'].includes(body.action) && result.initialised && result.canEdit) {
      const encode=value=>new TextEncoder().encode(value);
      const secret=await crypto.subtle.importKey('raw',encode(sessionId),'HKDF',false,['deriveBits']);
      const context=[user.email,user.role,result.date];
      if (result.planGrant) context.push(result.planGrant);
      const bits=await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',
        salt:encode('gsis.stapler.tab.v1'),info:encode(JSON.stringify(context))},secret,256);
      result.tabKey=btoa(String.fromCharCode(...new Uint8Array(bits)));
    }
    if (app === 'calendar' && action === 'state' && setupAllowed(school.env, user)) {
      result.helperSetup = true;
      result.helperClientId = helperClientId(school.env);
    }
    if (app==='roster' && action==='save' && body?.data?.manualCell) {
      if (cellSocket) {
        try { committedCell(school,cellSocket,result.manualReceipt); }
        catch { result.warning='Refresh to check live changes.'; }
      }
      if (result.manualReceipt && !result.replay) {
        try { school.rosterChanged?.(result.revision); }
        catch { result.warning='Refresh to check live changes.'; }
      }
    } else if (app === 'roster' && ((action === 'save' && !result.openingReplay) || (action === 'report' && result[reportAudience]))) {
      // The commit has already succeeded. Background work cannot undo it.
      const warnings=[];
      try { school.rosterChanged?.(result.revision,result[reportAudience]); }
      catch { warnings.push('Refresh to check live changes.'); }
      if (action==='save' || result.revision===1) {
        try { await school.scheduleExpiry(); }
        catch {
          warnings.push('Alarm setup pending. Check System Health.');
          school.ctx.waitUntil?.(Promise.resolve().then(()=>school.scheduleExpiry())
            .catch(()=>console.error('Roster alarm retry failed.')));
        }
      }
      if (warnings.length) result.warning=warnings.join(' ');
    }
    if (action === 'save' && app === 'calendar') school.calendarChanged(result.revision);
    if (action === 'save' && app === 'venues') await school.scheduleExpiry();
    return json(result);
  } catch (e) {
    return e instanceof Problem
      ? fail(e.message, e.status)
      : fail('Unable to process request.', 400);
  }
}
