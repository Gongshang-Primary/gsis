import { applyPeerUpdates } from './roster-live.js';
import { selectedHours } from './roster-report-hours.js';
import {reportPayload,reportReceipt,reportSizeWarning} from './roster-report-size.js';

// Store only opaque references. Keep a single UUID in the original format so
// a pending report survives a release while this tab stays open.
const receiptKey = 'gsis.roster.unconfirmed';
let fallback, session=0;
if (typeof window!=='undefined') window.addEventListener('gsis-session-ended',()=>{session++;});
export function pendingReceipts() {
  if (fallback) return [...fallback];
  try {
    const value=sessionStorage.getItem(receiptKey);
    if (!value) return [];
    const refs=value.startsWith('[') ? JSON.parse(value) : [value];
    return refs.filter(id=>typeof id==='string' && /^[0-9a-f-]{36}$/i.test(id));
  } catch { return []; }
}
export function pendingReceipt() { return pendingReceipts().at(-1) || null; }
function store(refs) {
  try {
    if (!refs.length) sessionStorage.removeItem(receiptKey);
    else sessionStorage.setItem(receiptKey,refs.length===1 ? refs[0] : JSON.stringify(refs));
    fallback=undefined;
  } catch { fallback=refs; }
}
export function clearReceipt(id) {
  store(pendingReceipts().filter(ref=>ref!==id));
}
function rememberReceipt(id) {
  store([...pendingReceipts().filter(ref=>ref!==id),id]);
}
export const uncertainReport = e=>!e.status || e.status>=500 || [401,408,429].includes(e.status);
export function reporter(ctx, api) {
  const pending = new Map();
  const {email,role}=ctx.user, epoch=session;
  const current=()=>epoch===session && ctx.user.email===email && ctx.user.role===role;
  function checkAccount() {
    if (!current()) throw Object.assign(Error('Account changed. Refresh Roster.'),{status:403});
  }
  let latest = ctx.revision;
  return async (absenceEntry) => {
    checkAccount();
    const signature = JSON.stringify(absenceEntry);
    let request = pending.get(signature);
    if (!request) {
      const rows = new Map((ctx.data.absenceCalendar || []).map(row=>[row.id,row]));
      request = structuredClone({
        requestId: crypto.randomUUID(), revision: ctx.revision, expectedActor: email,
        expectedRole: role,
        ...(ctx.brief && {brief:true,reportReviewDate:ctx.data.reviewDate,reportReviewUntil:ctx.data.reviewUntil}),
        ...(absenceEntry.periods && ctx.periodStarts &&
          {reviewedHours:selectedHours(absenceEntry.periods,ctx.periodStarts)}),
        absenceEntry, before: absenceEntry.ids
          ? absenceEntry.ids.map(id => rows.get(id)) : rows.get(absenceEntry.id),
      });
      const payload=reportPayload(request);
      if (payload===null || reportReceipt(payload,[])===null)
        throw Object.assign(Error(reportSizeWarning(absenceEntry,true)),{status:413});
      pending.set(signature, request);
    }
    try {
      rememberReceipt(request.requestId);
      let result;
      try {
        result = await api('report',request);
      } catch (e) {
        if (e.status || !navigator.onLine) throw e;
        checkAccount();
        result = await api('report',request);
      }
      checkAccount();
      if (!Number.isSafeInteger(result?.applied) || result.applied<=request.revision ||
          !Number.isSafeInteger(result.revision) || result.revision<result.applied || !Array.isArray(result.rows))
        throw Error('The report receipt could not be verified.');
      pending.delete(signature);
      clearReceipt(request.requestId);
      ctx.lastReportReceipt={email,role,applied:result.applied};
      if (result.revision >= Math.max(latest,ctx.revision)) {
        latest = result.revision;
        ctx.data.absenceCalendar = result.rows;
        // Only a consecutive receipt can update the current timetable. Other
        // gaps still need the live revision check before projecting peer duties.
        if (result.revision === ctx.revision + 1 && result.applied === result.revision) {
          applyPeerUpdates(ctx,result.peerUpdates);
          ctx.revision = result.revision;
        }
      }
      if (result.warning) ctx.rosterWarning=result.warning;
      ctx.status('Saved · receipt ' + result.applied);
      return result.applied;
    } catch (e) {
      if (!current()) throw e;
      if (!uncertainReport(e)) {
        pending.delete(signature);
        clearReceipt(request.requestId);
      }
      ctx.status(uncertainReport(e)
        ? 'Save unconfirmed. Retry the same '+(absenceEntry.cancel ? 'cancellation' : 'report')+' to check its receipt.'
        : e.message);
      throw e;
    }
  };
}
