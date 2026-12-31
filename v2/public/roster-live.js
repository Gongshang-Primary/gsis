import { clearSession } from './session-guard.js';
import { schedule } from './suite-roster-policy.js';

const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
function context({ assignments, manualNoCover, noCoverReasons, ...rest }) { return rest; }
function choice(day,id) {
  return [
    day.assignments.find(a=>a.demandId === id),
    !!day.manualNoCover?.includes(id), day.noCoverReasons?.[id],
  ];
}

// Only a single manual choice can move onto a newer revision. Never merge
// publication, roster structure, run results, peer decisions or the same cell.
export function rebaseChoice(base, draft, fresh, {date,id}) {
  const old = base.days?.[date], mine = draft.days?.[date], current = fresh.days?.[date];
  if (!old || !mine || !current ||
      !same(context(old),context(current)) || !same(context(old),context(mine)) ||
      !same(base.visibility?.[date],fresh.visibility?.[date]) ||
      !same(base.archive?.findLast(r=>r.date===date),fresh.archive?.findLast(r=>r.date===date)) ||
      !same(base.onDuty?.[date],fresh.onDuty?.[date]) ||
      !same(choice(old,id),choice(current,id))) return null;
  const [assignment,skip,reason] = choice(mine,id);
  if (assignment && !['manual','smc'].includes(assignment.origin)) return null;
  if (assignment && !same(old.assignments.filter(a=>a.staffId===assignment.staffId),
    current.assignments.filter(a=>a.staffId===assignment.staffId))) return null;
  const next = structuredClone(fresh);
  delete next.absenceCalendar;
  const day = next.days[date];
  day.assignments = day.assignments.filter(a=>a.demandId !== id);
  if (assignment) day.assignments.push(assignment);
  if (day.manualNoCover) day.manualNoCover = day.manualNoCover.filter(v=>v!==id);
  if (day.noCoverReasons) delete day.noCoverReasons[id];
  if (skip) {
    (day.manualNoCover ??= []).push(id);
    (day.noCoverReasons ??= {})[id] = reason;
  }
  if (draft.overrideClear?.demandId === id) next.overrideClear = draft.overrideClear;
  schedule(day);
  return next;
}

// Keep the rest of the plan only when the response covers our whole revision gap.
// An expired reservation may disappear when the teacher is marked absent.
export function applyConfirmation(ctx,saved,date) {
  const prior = ctx.data.days?.[date];
  const consecutive = saved.rebasedFrom === undefined
    ? saved.revision === ctx.revision + 1
    : saved.rebasedFrom === ctx.revision && saved.revision > ctx.revision + 1;
  if (!prior || saved.confirmedDate !== date || !consecutive ||
      !Array.isArray(saved.absences) || !Array.isArray(saved.timetableAbsences))
    throw Error('Refresh Roster to review this confirmation.');
  const day = {...prior,absences:saved.absences};
  if (saved.peerReservations) day.peerReservations = saved.peerReservations;
  else delete day.peerReservations;
  ctx.data = {...ctx.data,days:{...ctx.data.days,[date]:day}};
  if (saved.reportRows) ctx.data.absenceCalendar = saved.reportRows;
  ctx.timetableAbsences = [
    ...(ctx.timetableAbsences || []).filter(row => row.date !== date),
    ...saved.timetableAbsences,
  ];
  ctx.exchange = {...ctx.exchange};
  if (saved.exchange?.[date]) ctx.exchange[date] = saved.exchange[date];
  else delete ctx.exchange[date];
  ctx.periodStarts = saved.periodStarts ?? ctx.periodStarts;
  ctx.rosterWarning = saved.warning || '';
  ctx.revision = saved.revision;
}

export function liveRoster(ctx,api,current) {
  let socket, timer, retry, latest=ctx.revision, delay=1000, refreshing=false;
  const idle = () => current()?.canRefresh?.() && !ctx.rosterSaving && !document.hidden &&
    !document.querySelector('dialog[open]') &&
    !document.activeElement?.matches('input:not([type=checkbox]),textarea,select,[contenteditable]');
  function ready() {
    if (idle()) return true;
    if (!ctx.rosterSaving && !document.hidden) ctx.status('Roster updated. Refresh after editing.');
    return false;
  }
  const refresh = async () => {
    if (latest<=ctx.revision || refreshing || !ready()) return;
    refreshing=true;
    const requested=latest;
    let queueAfterLoad=false;
    try {
      const reviewDate=ctx.brief ? ctx.data.reviewDate : undefined;
      const state=await api('updates',{expectedActor:ctx.user.email,expectedRole:ctx.user.role,
        revision:ctx.revision,brief:!!ctx.brief,reviewDate});
      if (state.user.email!==ctx.user.email || state.user.role!==ctx.user.role) return clearSession();
      if (state.revision<=ctx.revision || !ready()) return;
      if (state.brief && (!ctx.brief || state.data?.reviewDate!==ctx.data.reviewDate)) {
        queueAfterLoad=true;
        return;
      }
      if (Array.isArray(state.reportRows)) {
        ctx.data.absenceCalendar=state.reportRows;
        ctx.revision=state.revision;
        if (current().showingReports?.()) current().refresh();
        return;
      }
      Object.assign(ctx,{
        staff:[], absenceContacts:[], adHocContacts:[], quotaInputs:undefined,
        allocationFolderId:'', allocationLogs:[], exchange:{}, waDuties:{}, timetableAbsences:[],
      },state);
      ctx.state=state;
      current().refresh();
    } catch (error) {
      if (error.status===403) return clearSession();
      ctx.status('Check your connection and refresh.');
    }
    finally { refreshing=false; if ((queueAfterLoad || latest>requested) && latest>ctx.revision) queue(); }
  };
  function queue() {
    // A sustained burst must not keep postponing a reader's first update.
    if (timer != null || refreshing) return;
    timer=setTimeout(()=>{timer=null;return refresh();},500+Math.random()*650);
  }
  function connect() {
    if (document.hidden || (socket && socket.readyState < 2)) return;
    const url = new URL('./api/live',location.href);
    url.protocol = url.protocol==='https:' ? 'wss:' : 'ws:';
    socket = new WebSocket(url);
    socket.onmessage=({data})=>{
      const m=JSON.parse(data);
      if (m.type==='signedOut') return clearSession();
      if (m.type!=='roster' || !Number.isSafeInteger(m.revision)) return;
      delay=1000;
      latest=Math.max(m.revision,latest);
      queue();
    };
    socket.onclose=event=>{
      if (event.code===1008 || event.code===4001) return clearSession();
      clearTimeout(retry);
      retry=setTimeout(connect,delay+Math.random()*500);
      delay=Math.min(30000,delay*2);
    };
  }
  ctx.checkRoster=()=>{ if (latest>ctx.revision) queue(); };
  document.addEventListener('focusout',ctx.checkRoster);
  // Clearing selections, closing a row menu and returning from a subtab
  // need not move focus. Resume queued updates when the view is idle.
  document.addEventListener('click',ctx.checkRoster);
  document.addEventListener('visibilitychange',()=>{connect();queue();});
  document.addEventListener('close',queue,true);
  window.addEventListener('hashchange',queue);
  window.addEventListener('online',connect);
  connect();
}
