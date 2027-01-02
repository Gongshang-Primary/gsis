// One writer at a time, ordered by the same durable revision as publications.
// This is a reservation, not proof that an administrator completed a Drive write.
import { Problem } from './classes.mjs';
import { allocationView } from './roster-allocation-log.mjs';

export function dailyDriveChange(sql,previous,user,command,group) {
  if (user.role!=='admin') throw new Problem('An administrator must save daily logs.',403);
  if (!/^[-._a-z0-9]+@gsps\.edu\.sg$/i.test(group.trim()))
    throw new Problem('Configure the school staff reader group before uploading.');
  const {action,date,file,through,ticket}=command || {};
  if (!previous.allocationFolderId || !/^20\d\d-\d\d-\d\d$/.test(date) ||
      !/^[a-zA-Z0-9_-]{5,200}$/.test(file || '') || typeof file!=='string' ||
      !['reserve','begin','verify','refused','resume'].includes(action)) throw new Problem('Check the daily log and its Shared Drive folder.');
  const visible=allocationView(sql,previous).allocationLogs.filter(log=>log.date===date);
  if (!visible.length) throw new Problem('Only visible releases can be shared.',409);
  const records=previous.allocationDaily || {};
  const prior=records[date];
  if (action==='reserve') {
    if (prior?.pending) throw new Problem('A daily log upload is in progress. Refresh to verify it.',409);
    if (through!==visible[0].id) throw new Problem('Review the latest visible release.',409);
    if (prior?.through===through) throw new Problem('This release is already in the daily file.',409);
    if (prior ? prior.file!==file : Object.values(records).some(entry=>entry.file===file) ||
        Object.values(previous.allocationDrive || {}).some(entry=>entry.file===file))
      throw new Problem('Use the same file for one date only.',409);
    // Old tabs write immediately after reservation. Only a staged tab can
    // prove that a replacement has not left the browser yet.
    const pending={phase:command.staged===true ? 'reserved' : 'writing',ticket:crypto.randomUUID(),through,by:user.email,at:new Date().toISOString()};
    return {...previous,allocationDaily:{...records,[date]:{...prior,file,pending}}};
  }
  const pending=prior?.pending;
  if (!pending || pending.ticket!==ticket || pending.through!==through || prior.file!==file)
    throw new Problem('Refresh to check the daily log reservation.',409);
  const index=visible.findIndex(row=>row.id===through);
  if (index<0) throw new Problem('Check the visible release for this date.',409);
  if (action==='resume') {
    if (prior.through) throw new Problem('Only a reserved first upload can be resumed.',409);
    const resumed={...pending,phase:command.staged===true ? 'reserved' : 'writing',by:user.email,at:new Date().toISOString()};
    return {...previous,allocationDaily:{...records,[date]:{...prior,pending:resumed}}};
  }
  if (action==='begin') {
    if (pending.phase!=='reserved') throw new Problem('Verify the previous upload before writing.',409);
    const writing={...pending,phase:'writing',by:user.email,at:new Date().toISOString()};
    return {...previous,allocationDaily:{...records,[date]:{...prior,pending:writing}}};
  }
  if (pending.phase==='reserved')
    throw new Problem('Start the reserved daily upload before recording its outcome.',409);
  if (action==='refused') {
    if (!prior.through || pending.by!==user.email)
      throw new Problem('Check the administrator who started this update.',403);
    const completed={...prior};
    delete completed.pending;
    return {...previous,allocationDaily:{...records,[date]:completed}};
  }
  const receipts={...previous.allocationDrive};
  const at=new Date().toISOString();
  for (const log of visible.slice(index)) {
    // Existing individual file receipts remain permanent.
    receipts[log.id] ??= {file,by:user.email,at};
  }
  return {...previous,allocationDrive:receipts,allocationDaily:{...records,[date]:{file,through,by:user.email,at}}};
}
