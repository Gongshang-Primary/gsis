import { button, el, modal } from './ui.js';
import { plusDays } from './suite-calendar-ui.js';
import { requireThat } from './suite-roster-policy.js';
import { balanceFields, openingDifferences, openingSources, openingValue } from './roster-opening-record.js';

function reasonField(dialog) {
  const input=dialog.field('Reason for this change');
  input.maxLength=1000;
  input.required=true;
  return input;
}

function description({source,dated,reference}) {
  const sourceDate=dated?' · Dated source':source==='paste'||source==='workbook'?' · Check cutoff manually':'';
  return openingSources[source]+sourceDate+(reference?' · '+reference:'');
}

function changes(list,labels) {
  const preview=el('ul');
  preview.style.cssText='margin:0;max-height:42dvh;overflow:auto;overflow-wrap:anywhere;padding-inline-start:1.25rem';
  if (list.length>5) {
    preview.tabIndex=0;
    preview.setAttribute('aria-label','Balance changes');
  }
  for (const {id,field,before,after,...meta} of list) {
    const item=el('li',(labels?.get(id) || id)+' · '+balanceFields[field]+' · '+
      (before || 'Blank')+' → '+(after || 'Blank'));
    if (meta.source) item.append(el('small',' · '+description(meta)));
    if (meta.sourceValue!==undefined) item.append(el('small',' · Source '+meta.sourceValue+
      (field==='entitlement'?'':' · '+meta.charged+' R charged')));
    preview.append(item);
  }
  return preview;
}

export function reviewOpening(day,edits,save,apply,warning) {
  const through=plusDays(day.date,-1);
  const reviewed=Array.from(edits.values(),({person,field,value,source='manual',dated=false,reference=''})=>
    ({id:person.id,field,before:openingValue(person,field),after:value,source,dated,reference}));
  const dialog=modal('Review balances · '+day.date,true);
  const labels=new Map(day.staff.map(p=>[p.id,p.name]));
  dialog.add(el('p','Check balances through '+through+'. Only '+day.date+' changes. Existing duties stay in place.'),
    changes(reviewed,labels));
  if (reviewed.some(e=>e.source==='proposal'))
    dialog.add(el('p','Imported Classic proposal. Archive origin unverified. Check the source before saving.'));
  if (reviewed.some(e=>!['manual','workbook'].includes(e.source)))
    dialog.add(el('p','Imported figures do not verify completion or full archive coverage.'));
  if (!warning.hidden) dialog.add(el('p',warning.textContent,'ops-warning'));
  const reason=reasonField(dialog);
  let command;
  dialog.submit('Save changes',async()=>{
    requireThat(apply.isConnected,'Reopen Opening balances for the selected date.');
    requireThat(reason.value.trim(),'Give a reason for the opening balances.');
    // The server can check this exact receipt even after a lost response.
    command ??= {requestId:crypto.randomUUID(),date:day.date,through,confirmed:true,reason:reason.value.trim(),edits:reviewed};
    reason.readOnly=true;
    const next=structuredClone(day);
    const staff=new Map(next.staff.map(p=>[p.id,p]));
    for (const {id,field,after} of reviewed) staff.get(id)[field]=after;
    try { await save(next,command); }
    catch (error) {
      if (error.status && error.status<500) {
        command=undefined;
        reason.readOnly=false;
      } else dialog.actions.lastElementChild.textContent='Retry same review';
      throw error;
    }
  });
  dialog.show();
}

// Staff editing also permits corrections to annual figures, for example
// through Excel. Keep this separate from operational weekly adjustments.
export async function annualCorrection(previous,day) {
  const list=openingDifferences(previous?.staff,day.staff,['given','entitlement','annual']);
  if (!list.some(edit=>edit.before!=='')) return;
  const dialog=modal('Review annual corrections · '+day.date,true);
  const labels=new Map([...(previous?.staff || []),...day.staff].map(p=>[p.id,p.name]));
  dialog.add(el('p','Check balances through '+plusDays(day.date,-1)+'. Only this date changes.'),changes(list,labels));
  const reason=reasonField(dialog);
  return new Promise((resolve,reject)=>{
    dialog.actions.closest('dialog').addEventListener('close',()=>reject(Error('Review cancelled. Nothing saved.')),{once:true});
    dialog.submit('Confirm corrections',()=>{
      requireThat(reason.value.trim(),'Give a reason for the opening balances.');
      resolve(reason.value.trim());
    });
    dialog.show();
  });
}

export function historyButton(date,read) {
  const open=button('Opening history',()=>{
    const dialog=modal('Opening history · '+date,true);
    const host=dialog.actions.closest('dialog');
    const body=el('div'), status=el('p');
    body.style.cssText='min-width:0;overflow-wrap:anywhere';
    status.setAttribute('role','status');
    const more=button('Earlier changes',()=>load(before));
    let before;
    const format=new Intl.DateTimeFormat('en-SG',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Singapore'});
    async function load(cursor) {
      more.disabled=true;
      status.textContent='Loading changes…';
      dialog.error.textContent='';
      try {
        const response=await read(date,cursor);
        if (!host.open || !open.isConnected) return;
        for (const item of response.items) {
          const {actor,saved,revision,command}=item;
          const content=command || item;
          const record=el('details');
          record.append(el('summary','Revision '+revision+' · '+format.format(saved)+' Singapore · '+actor),
            el('p','Through '+content.through+' · '+(command?.copyFrom ?
              'Copied from '+command.copyFrom+' at revision '+(revision-1)+' · '+item.publications+' published dates' :
              command?'Reviewed opening balances':openingSources.staff)));
          if (content.reason) record.append(el('p',content.reason));
          record.ontoggle=()=>{
            if (!record.open) return;
            record.append(changes(item.edits || command.edits));
            record.ontoggle=null;
          };
          body.append(record);
        }
        if (!body.children.length) status.textContent='No saved reviews for this date.';
        else status.textContent=body.children.length+' saved review'+(body.children.length===1?'':'s')+' shown.';
        before=response.before;
        more.hidden=!before;
      } catch(error) {
        body.replaceChildren();
        status.textContent='';
        more.hidden=true;
        dialog.error.textContent=error.message;
      } finally { more.disabled=false; }
    }
    dialog.add(el('p','Changes by teacher ID. Earlier entries may predate this history. Source labels describe what the administrator reviewed.'),body,status,more);
    const watcher=new MutationObserver(()=>{ if (!open.isConnected) dialog.close(); });
    watcher.observe(document.body,{subtree:true,childList:true});
    host.addEventListener('close',()=>watcher.disconnect(),{once:true});
    dialog.show();
    load();
  });
  return open;
}
