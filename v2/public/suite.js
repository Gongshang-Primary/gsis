import { clearSession, sessionChanged, watchSession } from './session-guard.js';
import {inReview} from './roster-review-scope.js';
import { el, button } from './ui.js';
import { users } from './users.js';
const app = location.pathname.split('/').filter(Boolean).at(-1);
const label =
  {
    roster: 'Roster',
    venues: 'Venues',
    calendar: 'Calendar',
    layout: 'Layout',
  }[app] || app.toUpperCase();
const roster = app === 'roster';
const root = document.querySelector('#content'),
  bar = document.querySelector('#suite-actions'),
  account = document.querySelector('#account'),
  logout = roster ? document.querySelector('#logout') : account;
const status = (message) => {
  const node = document.querySelector(roster ? '#status' : '#connection');
  node.title = node.textContent = message;
};
document.title = 'GSiS ' + label;
if (!roster) {
  document.querySelector('#brand').textContent = document.title;
  document.querySelector('#path').textContent = '› ' + label;
} else {
  document.querySelector('#refresh').onclick = () => location.reload();
}
async function api(action, body) {
  const res = await fetch(
    './api/' + action + (app === 'starlord' ? '?manage=1' : ''),
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(action === 'helper' ? { 'X-Requested-With': 'XMLHttpRequest' } : {}) },
          body: JSON.stringify(body),
        }
      : {},
  );
  if (res.status === 401) {
    clearSession();
    throw Object.assign(Error('Sign in again.'),{status:401});
  }
  if (res.ok && action==='whatsapp' && body?.operation==='inboxMedia') return res.blob();
  const result = await res.json();
  if (!res.ok) throw Object.assign(Error(result.error || 'Request failed.'), { status: res.status });
  return result;
}
// A tab can already contain a recovery copy while the first Roster
// request is pending. Protect it from the first sign out click.
const planGuard = roster && import('./stapler-tab.js');
logout.onclick = async () => {
  if (roster && !(await planGuard).confirmPlanLogout()) return;
  await api('logout', {});
  sessionChanged('logout');
  if (roster) document.body.replaceChildren();
  location.replace('/v2/');
};
window.addEventListener('unhandledrejection', (e) => status(e.reason.message));
window.addEventListener('offline', () => status('Offline · changes are not saved'));
window.addEventListener('online', () => status('Connected · check for changes'));
async function start() {
  const review = roster && ['#Absences','#absencesByDate','#Duty%20roster','#smcDuty'].includes(location.hash);
  const brief = review || (roster && (['#Report','#reportAbsence','#report'].includes(location.hash) ||
    (!location.search && ['', '#Home'].includes(location.hash))));
  const state = await api(brief ? 'start' : 'state'),
    { user } = state;
  watchSession(app, user);
  let report, rebaseChoice, applyConfirmation, reviewInterruptedSave, saveDecision;
  const unverifiedReleases=new Map();
  const ctx = {
    ...state,
    state,
    module: app,
    online: true,
    staff: state.staff || [],
    venues: state.venues || [],
    status,
    alert: status,
    whatsapp: (operation, values = {}) =>
      api('whatsapp', { ...values, operation, expectedActor: user.email }),
    save: async (data, choice, publication, openingReason, quotaReview, adHocReview) => {
      if (roster && ctx.rosterSaving) throw Error('Wait for the current save.');
      if (roster) ctx.rosterSaving = true;
      try {
        if (report && Object.keys(data).length === 1 && data.absenceEntry) return await report(data.absenceEntry);
        const reviewDate = ctx.brief ? ctx.data.reviewDate : undefined;
        const reviewUntil = ctx.brief ? ctx.data.reviewUntil : undefined;
        if (ctx.brief && !(reviewDate && Object.keys(data).length===1 &&
            (data.dutyPeriod || data.onDuty || (inReview(ctx.data,data.confirmRelief?.date) && choice?.reviewed))))
          throw Error('Open the full timetable before saving changes.');
        const submit = (revision,data,operationId) => api('save',{
          ...(operationId && {operationId}),
          expectedActor:user.email,revision,data,
          ...(roster && openingReason ? {openingReason} : {}),
          ...(roster && quotaReview ? {quotaReview} : {}),
          ...(roster && adHocReview ? {adHocReview} : {}),
          ...(roster ? {expectedRole:user.role,reviewDate,reviewUntil} : {}),
          ...(roster && data.confirmRelief
            ? {confirmationPatch:true,reviewed:choice?.reviewed} : {}),
        });
        async function checkRelease(attempt) {
          try {
            const verified=await reviewInterruptedSave({api,user,...attempt});
            unverifiedReleases.delete(attempt.publication.date);
            return verified;
          } catch (error) {
            error.publicationUnverified=true;
            throw error;
          }
        }
        async function send(revision,draft) {
          // A second click checks the original receipt only. It never resubmits
          // a publication when the first response or the fresh read was lost.
          if (publication && unverifiedReleases.has(publication.date)) {
            const previous=unverifiedReleases.get(publication.date);
            const verified=await checkRelease(previous);
            if (publication.id!==previous.publication.id)
              verified.warning='The earlier publication was verified. This new release was not submitted. Review the updated day and WhatsApp status before publishing again.';
            return verified;
          }
          if (roster && (draft.lessonAction || draft.confirmRelief || draft.releaseAbsence))
            return saveDecision(draft,revision,reviewDate,id=>submit(revision,draft,id),reviewUntil);
          try { return await submit(revision,draft); }
          catch (error) {
            if (!roster || ctx.brief || !(publication || choice?.id) || data.confirmRelief ||
                (error.status && error.status<500)) throw error;
            if (publication) {
              const pending={publication,revision,draft:{archive:[draft.archive.at(-1)]}};
              unverifiedReleases.set(publication.date,pending);
              return checkRelease(pending);
            }
            return reviewInterruptedSave({api,user,choice,base:ctx.data,draft,revision,submit});
          }
        }
        let saved;
        try { saved = await send(ctx.revision,data); }
        catch (error) {
          if (!roster || ctx.brief || !choice || publication || data.confirmRelief || error.status !== 409) throw error;
          const fresh = await api('state');
          if (fresh.user.email!==user.email || fresh.user.role!==user.role) throw Error('Access changed. Refresh.');
          const merged = rebaseChoice(ctx.data,data,fresh.data,choice);
          if (!merged) throw Error('This duty or timetable changed. Refresh and compare before assigning.');
          saved = await send(fresh.revision,merged);
        }
        if (roster && data.openingBalance &&
            (saved.openingReceipt?.id!==data.openingBalance.requestId ||
             !Number.isSafeInteger(saved.openingReceipt?.revision) ||
             saved.openingReceipt.revision<1 || !(saved.openingReceipt.revision<=saved.revision)))
          throw Error('Opening receipt unavailable. Retry the same review.');
        if (roster && saved.confirmedDate) {
          applyConfirmation(ctx,saved,data.confirmRelief?.date);
          status('Saved');
          return;
        }
        if (reviewDate && (!saved.brief || saved.user?.email!==user.email ||
            saved.user?.role!==user.role || saved.data?.reviewDate!==reviewDate || saved.data?.reviewUntil!==reviewUntil))
          throw Error('Refresh Roster to check the saved duty list.');
        ctx.data = saved.data;
        if (app === 'venues') {
          ctx.occupancy = saved.occupancy || [];
          ctx.deployedIds = saved.deployedIds;
          ctx.venues = saved.venues;
        }
        if (typeof saved.proofEnabled === 'boolean') ctx.proofEnabled = saved.proofEnabled;
        if (app === 'roster') {
          ctx.rosterWarning = saved.warning || '';
          ctx.waDuties = saved.waDuties;
          ctx.waCancellations = saved.waCancellations;
          ctx.issuedByDate = saved.issuedByDate;
          ctx.exchange = saved.exchange;
          ctx.timetableAbsences = saved.timetableAbsences;
          ctx.rosterInbox = saved.rosterInbox;
          ctx.rosterSummary = saved.rosterSummary;
          if (saved.rosterHolidays) ctx.rosterHolidays = saved.rosterHolidays;
          ctx.rosterTerms = saved.rosterTerms ?? [];
          ctx.quotaInputs = saved.quotaInputs;
          ctx.reliefExclusions = saved.reliefExclusions || [];
          ctx.reliefDefaults = saved.reliefDefaults || {};
          ctx.rosterPeriodLimits = saved.rosterPeriodLimits || {};
          ctx.datedReliefOnly = saved.datedReliefOnly || [];
          ctx.reliefIdentityHolds = saved.reliefIdentityHolds || {};
          ctx.staff = saved.staff || [];
          ctx.adHocContacts = saved.adHocContacts || [];
          ctx.absenceContacts = saved.absenceContacts || [];
          ctx.periodStarts = saved.periodStarts ?? ctx.periodStarts;
          ctx.issuedClock = saved.issuedClock;
          ctx.dutyHistory = saved.dutyHistory ?? [];
          ctx.allocationLogs = saved.allocationLogs ?? [];
          ctx.allocationTrail = saved.allocationTrail ?? {};
          ctx.allocationFolderId = saved.allocationFolderId ?? '';
        }
        ctx.revision = saved.revision;
        status(saved.recovered ? saved.warning : 'Saved');
        if (roster && saved.openingReceipt) return {openingReceipt:saved.openingReceipt,warning:saved.warning};
        if (saved.recovered) return {recovered:true,warning:saved.warning};
      } catch (e) {
        status(e.message);
        throw e;
      } finally {
        if (roster) { ctx.rosterSaving = false; ctx.checkRoster?.(); }
      }
    },
    mutate: async (_, change) => {
      ctx.state.access = await api('members', {
        ...change,
        expectedActor: user.email,
      });
      if (app === 'venues') {
        const fresh = await api('state');
        if (fresh.user.email !== user.email || fresh.user.role !== user.role) return clearSession();
        Object.assign(ctx, fresh, { state:fresh });
      }
      status('Access updated');
      draw(true);
    },
    redraw: () => draw(true),
  };
  if (roster || !user.email) account.textContent = roster ? user.email : 'Staff sign in';
  else {
    const identity = el('span', user.email, 'account-name');
    identity.title = user.email;
    account.replaceChildren(identity, el('span', ' · Sign out'));
  }
  if (!user.email) account.onclick = () => location.assign('./signin');
  const client = ['lord', 'overlord', 'starlord'].includes(app) ? 'equipment' : app;
  const path = './suite-' + client + '.js';
  // A literal import lets the Roster build share one module instance for
  // each dependency. The other apps still load their own clients by path.
  const mod = roster ? await import('./suite-roster.js') : await import(path);
  let page;
  if (roster) {
    const loading = new Map();
    let navigation = 0;
    // Share only identical reads. A late date response cannot replace a
    // different day or downgrade the full editor to a partial document.
    ctx.cancelRosterOpen = () => { navigation++; };
    ctx.refreshRoster = () => ctx.openRoster(undefined, true);
    ctx.openRoster = async (reviewDate, force = false, reviewUntil) => {
      const target = ++navigation;
      if (!force && (!ctx.brief || (reviewDate && ctx.data.reviewDate===reviewDate &&
          ctx.data.reviewUntil===reviewUntil))) return true;
      if (ctx.rosterSaving) { status('Wait for the current save.'); return false; }
      try {
        status('Loading timetable…');
        const scope=JSON.stringify([reviewDate,reviewUntil]);
        if (!loading.has(scope)) {
          const read = reviewDate
            ? api('review',{expectedActor:user.email,expectedRole:user.role,reviewDate,reviewUntil})
            : api('state');
          loading.set(scope, read.finally(()=>loading.delete(scope)));
        }
        const fresh = await loading.get(scope);
        if (user.email!==fresh.user.email || user.role!==fresh.user.role) { clearSession(); return false; }
        if (target !== navigation) return false;
        if (ctx.rosterSaving || fresh.revision<ctx.revision || !!fresh.brief!==!!reviewDate ||
            (reviewDate && (fresh.data?.reviewDate!==reviewDate || fresh.data?.reviewUntil!==reviewUntil))) {
          status('Roster changed. Open the page again.');
          return false;
        }
        Object.assign(ctx,{brief:false,absenceContacts:[],reliefExclusions:[],reliefDefaults:{},rosterPeriodLimits:{},datedReliefOnly:[],reliefIdentityHolds:{},state:fresh},fresh);
        return true;
      } catch (e) {
        if (e.status===403) clearSession();
        else if (target === navigation) status(e.message);
        return false;
      }
    };
    // A teacher may resume editing before the timetable finishes loading.
    const keepForm = event => {
      if (loading.size && event.target.closest('[data-absence-form], .report-review')) {
        ctx.cancelRosterOpen();
        status('Report Absence');
      }
    };
    root.addEventListener('input', keepForm);
    root.addEventListener('change', keepForm, true);
    root.addEventListener('click', keepForm, true);
    ctx.manageDutyLink = input => api('duty-link',{...input,expectedActor:user.email});
    ctx.arrangementPreview = values => api("arrangements",{...values,expectedActor:user.email});
    ctx.openingHistory = (date,before) => api('opening-history',{date,before,expectedActor:user.email,expectedRole:user.role});
    ctx.savedBaselines = (options={}) => api('saved-baselines',{action:'list',...options,expectedActor:user.email});
    const signOut = logout.onclick;
    logout.onclick = async () => {
      if (page?.leaveReport?.('logout') === false) return;
      await signOut();
    };
    ctx.simulate = input => api('simulate',{...input,revision:ctx.revision,expectedActor:user.email,expectedRole:user.role});
    ctx.adHocContact = input => api('adhoc-contact',{...input,expectedActor:user.email,expectedRole:user.role});
    ctx.stapler = input => api('stapler',{...input,expectedActor:user.email});
    ctx.personalHistory = (revision,after) => api('personal-history',{
      revision,after,expectedActor:user.email,expectedRole:user.role,
    });
    ctx.personalQuota = date => api('personal-quota',{
      date,revision:ctx.revision,expectedActor:user.email,expectedRole:user.role,
    });
    ctx.dailyReport = input => api('daily-report',{revision:ctx.revision,...input,expectedActor:user.email});
    ctx.rosterHealth = () => api('health');
    ctx.schedulerArchive = (month,before,kind) => api('scheduler-archive',{month,before,kind,expectedActor:user.email,expectedRole:user.role});
    ctx.teacherPattern = (date,teacher,type,publication) => api('timetable',{date,teacher,type,weekly:true,
      ...(type==='mine' && {daily:true,publication,expectedRole:user.role}),expectedActor:user.email});
    ctx.readTimetable = (date,meeting=false) => api('timetable',{date,...(meeting && {meeting:true}),expectedActor:user.email});
    const { reporter } = await import('./roster-reports.js');
    report = reporter(ctx, api);
    ctx.previewAbsence = values => api('report-preview',{...values,expectedActor:user.email,expectedRole:user.role});
    ctx.reportReceipts = pending => api('report-receipts',{expectedActor:user.email,expectedRole:user.role,pending});
    ctx.reportInstructions = values => api('report-instructions',{...values,expectedActor:user.email,expectedRole:user.role});
    if (review) {
      const requested = new URLSearchParams(location.search).get('date');
      const valid = /^20\d\d-\d\d-\d\d$/.test(requested) && Number.isFinite(Date.parse(requested)) &&
        new Date(requested).toISOString().slice(0,10)===requested;
      const date = valid ? requested : new Date(Date.now()+28800000).toISOString().slice(0,10);
      if (!(await ctx.openRoster(date))) return;
    }
    const { decisionSaver } = await import('./roster-decision.js');
    saveDecision=decisionSaver(api,user);
    const live = await import('./roster-live.js');
    rebaseChoice = live.rebaseChoice;
    reviewInterruptedSave = live.reviewInterruptedSave;
    applyConfirmation = live.applyConfirmation;
    if ('WebSocket' in window) live.liveRoster(ctx, api, () => page);
  }
  if (app === 'calendar') {
    if (state.helperSetup && location.hash === '#helper') {
      const { helperSetup } = await import('./calendar-helper-setup.js');
      return helperSetup(root, ctx, api);
    }
    const { liveCalendar } = await import('./calendar-live.js');
    ctx.save = liveCalendar(ctx, api, () => page?.refresh?.());
    const signOut = logout.onclick;
    logout.onclick = async () => {
      if (ctx.calendarDraft.dirty && !confirm('Discard local calendar changes and sign out?')) return;
      ctx.calendarDraft.clear();
      await signOut();
    };
  }
  function draw(access = false) {
    page?.destroy?.();
    root.replaceChildren();
    if (roster) {
      const members = document.querySelector('#users');
      members.hidden = user.role !== 'admin';
      members.textContent = access ? 'Back to Roster' : 'Users';
      members.onclick = async () => {
        if (page?.leaveReport?.() === false) return;
        if (await ctx.openRoster()) draw(!access);
      };
      if (access) {
        document.querySelector('#nav').replaceChildren(button('Home', () => draw()));
        document.querySelector('#rosterHome').onclick = () => draw();
        status('Users');
      }
    } else {
      bar.replaceChildren(
        el('h1', access ? 'Users' : label),
        button('Refresh', () => location.reload()),
      );
      if (app === 'calendar' && state.helperSetup)
        bar.append(button('Helper setup', () => {
          if (ctx.calendarDraft.dirty) return status('Save or discard changes first.');
          location.hash = 'helper';
          location.reload();
        }));
      if (user.role === 'admin')
        bar.append(button(access ? 'Back to ' + label : 'Users', () => draw(!access)));
    }
    page = access ? users(root, ctx) : mod.mount(root, ctx);
  }
  status(
    !user.email
      ? 'Public view'
      : { admin: 'Administrator', power: 'Power User', 'parent-cal': 'Parent Calendar', user: 'User' }[user.role],
  );
  draw();
}
start().catch((error) => status(error.message));
