import { dutyCells } from './roster-cell-client.js';
import { clearSession } from './session-guard.js';
import {inReview} from './roster-review-scope.js';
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

// Apply only the reported dates. An empty list clears old reservations.
// A calendar delta must never replace a timetable or widen a brief review.
export function applyPeerUpdates(ctx, updates) {
  let changed=false;
  for (const [date,patch] of Object.entries(updates || {})) {
    if (ctx.brief && !inReview(ctx.data,date)) continue;
    const prior=ctx.data.days?.[date];
    if (prior && Array.isArray(patch.reservations)) {
      const day={...prior};
      if (patch.reservations.length) day.peerReservations=patch.reservations;
      else delete day.peerReservations;
      ctx.data={...ctx.data,days:{...ctx.data.days,[date]:day}};
    }
    ctx.exchange={...ctx.exchange};
    if (patch.exchange) ctx.exchange[date]=patch.exchange;
    else delete ctx.exchange[date];
    changed=true;
  }
  return changed;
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
  applyPeerUpdates(ctx,saved.peerUpdates);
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
  let force=false;
  const channel=ctx.dutyCells=dutyCells(ctx,api,message=>{
    if (socket?.readyState!==1) return false;
    socket.send(JSON.stringify(message));
    return true;
  },(revision,reset=false)=>{
    if (Number.isSafeInteger(revision)) latest=Math.max(latest,revision);
    if (reset) force=true;
    queue();
  });
  const idle = () => !channel.busy() && current()?.canRefresh?.() && !ctx.rosterSaving && !document.hidden &&
    !document.querySelector('dialog[open]') &&
    !document.activeElement?.matches('input:not([type=checkbox]),textarea,select,[contenteditable]');
  function ready() {
    if (idle()) return true;
    if (!ctx.rosterSaving && !document.hidden) ctx.status('Roster updated. Refresh after editing.');
    return false;
  }
  const refresh = async () => {
    if ((!force && latest<=ctx.revision) || refreshing || !ready()) return;
    refreshing=true;
    const requested=latest;
    let queueAfterLoad=false;
    try {
      const brief=!!ctx.brief, reviewDate=brief ? ctx.data.reviewDate : undefined;
      const reviewUntil=brief ? ctx.data.reviewUntil : undefined;
      const reload=force && !brief;
      const state=reload ? await api('state') : await api('updates',{expectedActor:ctx.user.email,expectedRole:ctx.user.role,
        revision:ctx.revision,brief:!!ctx.brief,reviewDate,reviewUntil});
      if (state.user.email!==ctx.user.email || state.user.role!==ctx.user.role) return clearSession();
      if (state.revision<ctx.revision || (!reload && state.revision===ctx.revision) || !ready()) return;
      if (reload) force=false;
      if (brief!==!!ctx.brief || reviewDate!==(ctx.brief ? ctx.data.reviewDate : undefined) ||
          reviewUntil!==(ctx.brief ? ctx.data.reviewUntil : undefined) ||
          (state.brief && (!ctx.brief || state.data?.reviewDate!==reviewDate || state.data?.reviewUntil!==reviewUntil))) {
        queueAfterLoad=true;
        return;
      }
      if (Array.isArray(state.reportRows)) {
        ctx.data.absenceCalendar=state.reportRows;
        ctx.revision=state.revision;
        if (applyPeerUpdates(ctx,state.peerUpdates) || current().showingReports?.()) current().refresh();
        return;
      }
      Object.assign(ctx,{
        staff:[], absenceContacts:[], adHocContacts:[], reliefExclusions:[], reliefDefaults:{}, rosterPeriodLimits:{},
        datedReliefOnly:[], reliefIdentityHolds:{}, quotaInputs:undefined, issuedClock:undefined,
        issuedByDate:{}, waCancellations:{},
        allocationFolderId:'', allocationLogs:[], allocationTrail:{}, dutyHistory:[], exchange:{}, waDuties:{}, timetableAbsences:[],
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
    socket.onopen=()=>channel.connected();
    socket.onmessage=({data})=>{
      const m=JSON.parse(data);
      if (m.type==='signedOut') return clearSession();
      if (m.type?.startsWith('cell')) return channel.receive(m);
      if (m.type!=='roster' || !Number.isSafeInteger(m.revision)) return;
      delay=1000;
      latest=Math.max(m.revision,latest);
      queue();
    };
    socket.onclose=event=>{
      channel.disconnected();
      if (event.code===1008 || event.code===4001) return clearSession();
      clearTimeout(retry);
      retry=setTimeout(connect,delay+Math.random()*500);
      delay=Math.min(30000,delay*2);
    };
  }
  ctx.checkRoster=()=>{ if (force || latest>ctx.revision) queue(); };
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

// A lost response cannot establish delivery. Compare an authorised fresh read
// with the exact release or manual choice. Never replay a publication.
export function compareSave(base,draft,online,cell,publication) {
  const result=(matched,message,retry=false)=>({matched,message,retry});
  if (publication) {
    const {date,id}=publication;
    const sent=draft.archive?.at(-1);
    // protectAbsences adds staff links for future shared cover releases.
    // Only the server writes these links. Compare every submitted field.
    const {sharedAbsences,...latest}=online.archive?.findLast(row=>row.date===date) || {};
    if (sent?.date===date && sent.id===id && same(sent,latest) &&
        online.visibility?.[date]===true && same(online.published?.[date],sent.rows))
      return result(true,'Publication verified against the saved record. Check WhatsApp status separately.');
    const found=online.archive?.some(row=>row.date===date && row.id===id);
    return result(false,found ?
      'The release exists but the visible publication changed. Review publication history before sending anything.' :
      'No matching release was found for '+date+'. Refresh and check publication history and WhatsApp status before publishing again.');
  }
  const {date,id}=cell;
  const mine=draft.days?.[date], current=online.days?.[date];
  if (!current || !mine || !same(context(current),context(mine)) ||
      !same(base.onDuty?.[date],online.onDuty?.[date]) ||
      !same(base.visibility?.[date],online.visibility?.[date]) ||
      !same(base.archive?.findLast(r=>r.date===date),online.archive?.findLast(r=>r.date===date)))
    return result(false,'The timetable, access or publication changed. Refresh and review this date again.');
  const describe=day=>{
    const [row,skip]=choice(day,id);
    if (skip) return 'No relief';
    if (!row) return 'Unassigned';
    return day.staff.find(s=>s.id===row.staffId)?.name || 'Unknown teacher';
  };
  if (same(choice(mine,id),choice(current,id)))
    return result(true,'The online duty matches your choice. No further change was sent.');
  let retry=false;
  try {retry=!!rebaseChoice(base,draft,online,cell);} catch { /* A changed schedule cannot be retried. */ }
  return result(false,'Your choice was '+describe(mine)+'. The online duty shows '+describe(current)+'. '+
    (retry?'Review before retrying this choice.':'Refresh before making another change.'),retry);
}

export async function reviewInterruptedSave({api,user,choice,publication,base,draft,revision,submit}) {
  let state;
  try { state=await api('state'); }
  catch { throw Error('Save response lost. Reconnect and review the current Roster before trying again.'); }
  if (state.user?.email!==user.email || state.user?.role!==user.role || state.brief ||
      !state.data || !Number.isSafeInteger(state.revision) || state.revision<revision)
    throw Error('Access or the online version changed. Refresh Roster.');
  const result=compareSave(base,draft,state.data,choice,publication);
  if (result.matched) return {...state,warning:result.message,recovered:true};
  if (!result.retry || publication) throw Error('Save response lost. '+result.message);
  const {modal,el}=await import('./ui.js');
  const dialog=modal('Review interrupted assignment');
  dialog.add(el('p',choice.date+' · Online revision '+state.revision),
    el('p',result.message),el('p','Retry updates only this duty. Close to keep the online version.'));
  const retry=await new Promise(resolve=>{
    const box=dialog.actions.closest('dialog');
    box.addEventListener('close',()=>resolve(false),{once:true});
    dialog.submit('Retry this assignment',()=>resolve(true));
    dialog.show();
  });
  if (!retry) throw Error('No retry sent. Refresh Roster to view the current version.');
  const merged=rebaseChoice(base,draft,state.data,choice);
  if (!merged) throw Error('Refresh before editing the duty.');
  try {return await submit(state.revision,merged);}
  catch {throw Error('Could not verify the retry. Refresh and compare the duty before continuing.');}
}
