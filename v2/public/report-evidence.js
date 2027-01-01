import { button, el, modal } from './ui.js';
import { pendingReceipt, pendingReceipts, clearReceipt } from './roster-reports.js';

const clock = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Singapore',dateStyle:'medium',timeStyle:'medium'});

// These dialogs sit outside the roster page. Never apply a response after
// Close, sign out, a different account, or a role change.
export function privateDialog(dialog, ctx) {
  const {email,role}=ctx.user;
  const node=dialog.actions.closest('dialog');
  window.addEventListener('gsis-session-ended',dialog.close);
  node.addEventListener('close',()=>window.removeEventListener('gsis-session-ended',dialog.close),{once:true});
  return () => {
    if (!node.open || !node.isConnected) return false;
    if (ctx.user?.email===email && ctx.user.role===role) return true;
    dialog.close();
    return false;
  };
}

export function receiptButton(ctx) {
  const {email,role}=ctx.user;
  const label=()=>pendingReceipt() ? 'Check last save' : 'My save receipts';
  const receipts=button(label(),open);
  function open() {
    if (ctx.user?.email!==email || ctx.user.role!==role) return;
    const dialog=modal('My save receipts');
    const active=privateDialog(dialog,ctx);
    const refs=pendingReceipts();
    const checks=el('ol'), recent=el('div');
    checks.setAttribute('aria-label','Interrupted saves');
    const unresolved=new Map();
    for (const ref of refs) {
      const result=el('li','Waiting to check…');
      checks.append(result);
      unresolved.set(ref,result);
    }
    if (!refs.length) unresolved.set(null,recent);
    const retry=button(refs.length ? 'Retry unresolved only' : 'Retry receipt check',check);
    const status=el('p');
    status.setAttribute('role','status');
    dialog.add(status,checks,retry,recent,el('p','A receipt confirms a save. Check Manage my absences for later edits and cancellations. The duty team confirms cover separately.'));
    dialog.show();
    check();

    async function check() {
      if (retry.disabled || !active()) return;
      retry.disabled=true;
      status.textContent='Checking saved reports…';
      for (const [ref,result] of unresolved) {
        if (!active()) return;
        result.textContent='Checking…';
        try {
          const answer=await ctx.reportReceipts(ref);
          if (!active()) return;
          const list=el('ol');
          for (const row of answer.recent)
            list.append(el('li',clock.format(row.at)+' · '+row.action+' · Receipt '+row.revision));
          recent.replaceChildren(el('p',list.children.length ? 'Your latest saves, in Singapore time.' :
            'No recent saves found for this account.'),list);
          if (ref) {
            if (!Number.isSafeInteger(answer.matched) || answer.matched<=0) {
              result.textContent='No matching receipt yet for this account. Check Manage my absences before submitting again.';
              continue;
            }
            // Record this outcome before retiring its reference. A later
            // failure must not hide a receipt older than the recent list.
            result.textContent=(refs.length>1 ? 'Save confirmed' : 'Last save confirmed')+' · receipt '+answer.matched+
              (answer.changed ? '. This report has since changed or is no longer available. Refresh records.' : '');
            clearReceipt(ref);
            receipts.textContent=label();
          }
          unresolved.delete(ref);
        } catch (error) {
          if (!active()) return;
          if ([401,403].includes(error.status)) {
            dialog.close();
            ctx.status('Access changed. Refresh Roster.');
            return;
          }
          result.textContent=ref ? 'Unable to check this save. Reconnect and try again.' : 'Unable to check receipts. Reconnect and try again.';
        }
      }
      status.textContent=unresolved.size ? 'Check unresolved saves before submitting again.' : '';
      retry.hidden=!unresolved.size;
      retry.disabled=false;
    }
  }
  return receipts;
}

const editors = {self:'Your account',reporter:'Original reporter',editor:'Latest report editor',private:'Private editor'};
function describe(record) {
  if (!record || !Object.hasOwn(editors,record.editor) || !Number.isSafeInteger(record.revision) ||
      !Number.isSafeInteger(record.at)) return 'Unknown';
  return editors[record.editor]+' · revision '+record.revision+' · '+clock.format(record.at);
}

export function instructionEvidence(dialog,ctx,row,current) {
  const active=privateDialog(dialog,ctx);
  const periods=row.plan?.filter(item=>item.text).map(item=>item.period);
  if (!periods?.length || !ctx.reportInstructions) return;
  const {id,email,date}=row, revision=ctx.revision;
  const evidence=el('section');
  evidence.setAttribute('aria-live','polite');
  const lookup=button('Check instruction editors',async()=>{
    if (!active()) return;
    lookup.disabled=true;
    const stale=()=> {
      if (current() && revision===ctx.revision) return false;
      dialog.close();
      ctx.status('The report changed. Refresh and reopen it.');
      return true;
    };
    if (stale()) return;
    evidence.replaceChildren(el('p','Checking instruction editors…'));
    try {
      const result=await ctx.reportInstructions({id,email,date,revision});
      if (!active() || stale()) return;
      if (result.revision!==revision) throw Error();
      const lines=[el('h3','Instruction editors'),el('p','Times are in Singapore time. Unknown entries need officer review.')];
      for (const period of periods) {
        const lesson=result.lessons.find(item=>item.period===period);
        lines.push(el('strong','P'+period),el('p','Original · '+describe(lesson?.original)),
          el('p','Latest · '+describe(lesson?.current)));
      }
      evidence.replaceChildren(...lines);
      lookup.hidden=true;
    } catch (error) {
      if (!active() || stale()) return;
      if ([401,403,409].includes(error.status)) {
        dialog.close();
        ctx.status('Access or the report changed. Refresh and reopen it.');
        return;
      }
      evidence.replaceChildren(el('p','Unable to verify instruction editors. Reconnect and try again.'));
      lookup.disabled=false;
    }
  });
  dialog.add(lookup,evidence);
}
