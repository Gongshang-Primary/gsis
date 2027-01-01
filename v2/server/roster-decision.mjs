import { Problem, uuid } from './classes.mjs';
import { decisionReference } from '../public/roster-decision.js';

const marker='\nRoster receipt ';

// Keep one atomic history row per revision and the existing confirmation
// prefix. The receipt suffix stays private, including in the admin history.
export function visibleAction(row) {
  const start=row.action?.lastIndexOf(marker);
  if (!(start>0) || !(row.action.startsWith('save'+marker) || row.action.startsWith('Confirmed timetable absence '))) return row;
  return {...row,action:row.action.slice(0,start)};
}

function receipt(user,body,reference) {
  const {operationId,expectedRole,revision}=body;
  if (typeof reference?.date!=='string' || (reference.target!==undefined && !uuid(reference.target)) ||
      (reference.periods!==undefined && (!Array.isArray(reference.periods) || reference.periods.length>40 ||
        reference.periods.some(p=>!Number.isSafeInteger(p)))) ||
      typeof reference.kind!=='string' || reference.kind.length>24) throw new Problem('Check the original save.');
  if (!uuid(operationId) || expectedRole!==user.role || !Number.isSafeInteger(revision) || revision<0 ||
      !/^20\d\d-\d\d-\d\d$/.test(reference.date)) throw new Problem('Check the original save.');
  return marker+JSON.stringify([operationId,user.role,revision,reference.kind,reference.date,reference.target,reference.periods]);
}

// Only confirmations can move past the next revision. Their authorised rebase
// is at most 64 revisions. Never scan the full history or disclose its rows.
function lookup(sql,user,base,suffix) {
  const [row]=sql.exec("SELECT revision,action FROM suite_history WHERE module='roster' AND revision>? AND revision<=? AND actor=? AND substr(action,-length(?))=? LIMIT 1",
    base,base+65,user.email,suffix,suffix);
  if (!row || visibleAction(row).action!==row.action.slice(0,-suffix.length)) return null;
  return row.revision;
}

export function decisionReceipt(sql,user,body) {
  if (!Object.hasOwn(body,'operationId')) return '';
  const suffix=receipt(user,body,decisionReference(body.data));
  if (lookup(sql,user,body.revision,suffix)) throw new Problem('This decision was already saved. Refresh Roster.',409);
  return suffix;
}

export function checkDecision(sql,user,body) {
  const suffix=receipt(user,body,body);
  return {matched:lookup(sql,user,body.revision,suffix)};
}
