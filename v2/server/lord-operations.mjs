import { uuid } from './classes.mjs';
import { check, text } from './suite-calendar.mjs';

const lease = 600000;
const recoveries = new WeakMap();
const actions = new Set(['raiseIssue','resolveIssue','manualClose','forceClose','recoverJob']);
const filePattern = /^[a-zA-Z0-9_-]{1,200}$/;

export function publicLabel(value) {
  return typeof value === 'string' && !/@|(?:\d[ ().-]*){8}/.test(value) ? value : '';
}

// Only administrators see private Drive references and job metadata.
// Never select the payload, recipient address or contact details.
export async function operationViews(db, data, user, app) {
  if (app !== 'overlord' || user.role !== 'admin') return data;
  const {results} = await db.prepare(`SELECT id,booking,type,status,claimed,filename,fileId
    FROM lord_outbox WHERE type IN ('photo','mail') ORDER BY rowid DESC`).all();
  const cutoff = Date.now() - lease;
  data.jobs = results.map(({id,booking,type,status,claimed,filename,fileId}) => ({
    id, booking, type,
    status: status === 'claimed' && claimed <= cutoff ? 'review' : status,
    ...(type === 'photo' && {filename, fileId: status === 'done' && filePattern.test(fileId || '') ? fileId : null}),
  }));
  return data;
}

function recovery(cmd,b) {
  const {job,type,outcome,fileId} = cmd;
  check(uuid(job) && ['mail','photo'].includes(type) && cmd.checked === true,
    'Check the original delivery or storage location before deciding.');
  check(['done','queued'].includes(outcome) || (type === 'mail' && outcome === 'cancelled'),
    'Choose a valid queue decision.');
  if (type === 'photo' && outcome === 'done')
    check(typeof fileId === 'string' && filePattern.test(fileId), 'Enter the verified Drive file ID.');
  if (type === 'mail' && outcome === 'queued')
    check(b.status === 'Booked', 'Do not resend a receipt for an inactive booking.');
  recoveries.set(cmd, {
    job, type, outcome, revision:b.notificationRevision || 0, booking:b.id, file:type === 'photo' && outcome === 'done' ? fileId : null,
  });
}

export function operations(cmd,data,user,app,scheduled=false) {
  if (!actions.has(cmd.action)) return false;
  check(app === 'overlord' && user.role === 'admin','OVERLORD administrator access required.');
  const b = data.bookings.find(row => row.id === cmd.id);
  check(b, 'Choose a booking.');
  const reason = text(cmd.reason,300).trim();
  const at = new Date().toISOString();
  const details = [b.name,b.id];
  const issue = () => {
    b.issue = true;
    b.issueNotes = reason;
  };
  switch(cmd.action) {
    case 'raiseIssue':
      check(!b.issue, 'This issue is already open.');
      issue();
      break;
    case 'resolveIssue':
      // Older returns can have a pending custody check without an issue record.
      if (b.unverifiedClosure || b.unverifiedReturn) {
        check(b.issue || b.status === 'Returned', 'No open issue.');
        check(cmd.checked === true, 'Confirm physical custody of every outstanding item first.');
        reconcile(b,details);
        b.unverifiedClosure = false;
        b.unverifiedReturn = false;
        b.verifiedAt = at;
      } else check(b.issue, 'No open issue.');
      if (b.issueNotes) details.push('Original issue: ' + b.issueNotes);
      b.issue = false;
      break;
    case 'manualClose':
    case 'forceClose':
      check(b.status === 'Collected','Choose a collected loan.');
      if (cmd.action === 'forceClose') {
        check(scheduled === true,'Automatic closure is unavailable.');
        b.unverifiedClosure = true;
      } else {
        check(cmd.checked === true,'Confirm physical receipt of all outstanding equipment.');
        reconcile(b,details);
      }
      if (b.issueNotes) details.push('Previous issue: ' + b.issueNotes);
      b.status = 'Returned';
      b.returnedAt = at;
      b.closure = cmd.action;
      issue();
      break;
    case 'recoverJob':
      recovery(cmd,b);
      details.push(cmd.job,cmd.type,cmd.outcome);
      break;
  }
  details.push(reason);
  data.events.push({id:crypto.randomUUID(),action:cmd.action,at,actor:user.email,detail:details.join(' · ')});
  return true;
}

function reconcile(b,details) {
  for (const [name,item] of [...b.items.map(i => [i.name,i]),...Object.entries(b.accessories || {})]) {
    check(Number.isInteger(item.out) && Number.isInteger(item.returned) && item.out >= item.returned,
      'Check outstanding quantities.');
    details.push(name + ' × ' + (item.out - item.returned));
    item.returned = item.out;
  }
}

// The relay writes independently of the equipment revision. Check the job in
// the same CAS as the booking and audit event. Never reopen a finished job.
export function operationVersion(db,revision,cmd,operation) {
  const update = 'UPDATE equipment_version SET revision=revision+1, operation=? WHERE id=1 AND revision=?';
  const job = recoveries.get(cmd);
  if (!job) return db.prepare(update).bind(operation, revision);
  return db.prepare(update + ` AND EXISTS (SELECT 1 FROM lord_outbox
    WHERE id=? AND booking=? AND type=? AND payload IS NOT NULL
    AND (status='review' OR (status='claimed' AND claimed<=?))
    AND CASE WHEN ?=0 THEN 1 ELSE coalesce(json_extract(payload,'$.noticeRevision'),0)=? END)`)
    .bind(operation,revision,job.job,job.booking,job.type,Date.now()-lease,Number(job.type==='mail' && job.outcome==='queued'),job.revision);
}

export function queueWrites(db,cmd,operation) {
  const job = recoveries.get(cmd);
  if (!job) return [];
  return [db.prepare(`UPDATE lord_outbox SET status=?, claimed=NULL, fileId=?,
    payload=CASE WHEN ?='queued' THEN payload ELSE NULL END
    WHERE id=? AND booking=? AND type=? AND (SELECT operation FROM equipment_version WHERE id=1)=?`)
    .bind(job.outcome,job.file,job.outcome,job.job,job.booking,job.type,operation)];
}
