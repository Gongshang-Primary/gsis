import { button,el } from './ui.js';
import { loadText,warningText } from './roster-manual-ranks.js';

export function observeDuties(cells,date,root,changed,notice=()=>{},waiting=()=>false) {
  let locks=[],expiry;
  function paint() {
    clearTimeout(expiry);
    const now=Date.now();
    locks=locks.filter(lock=>lock.until>now);
    const byId=new Map(locks.map(lock=>[lock.demandId,lock.editor]));
    for (const node of root.querySelectorAll('[data-duty-cell]')) {
      const editor=byId.get(node.dataset.dutyCell);
      if (editor) node.dataset.editor=editor;
      else delete node.dataset.editor;
    }
    for (const panel of root.querySelectorAll('[data-edit-duty]')) {
      const editor=byId.get(panel.dataset.editDuty);
      // A socket redraw may arrive before this tab's save receipt. New
      // controls obey the same hold as the ones they replace.
      const held=waiting() || (editor && !cells.editing(panel.dataset.editDuty));
      for (const control of panel.querySelectorAll('[data-pick]')) {
        if (held && !control.disabled) {
          control.dataset.locked='true';
          control.disabled=true;
        } else if (!held && control.dataset.locked) {
          delete control.dataset.locked;
          control.disabled=false;
        }
      }
    }
    if (locks.length) expiry=setTimeout(paint,Math.min(...locks.map(l=>l.until))-now);
  }
  const close=cells.watch(date,event=>{
    if (event.type==='cellLocks') locks=event.locks;
    else if (event.type==='changed') changed(event.change);
    else notice(event);
    paint();
  });
  return {paint,close(){close();clearTimeout(expiry);}};
}

// Keep a tentative choice in this tab until the officer leaves the lesson.
// A click outside can arrive before the acquire reply. Wait for that reply
// and apply only the last selection made within this editing session.
export function cellEditor(cells,date,root,area,changed) {
  const bar=el('div',null,'roster-cell-status');
  const status=el('span');
  status.setAttribute('role','status');
  status.tabIndex=-1;
  const cancel=button('Discard choice',()=>cells.cancel('Choice discarded.'));
  const retry=button('Retry decision',()=>finish(true));
  const confirm=button('Replace peer cover',()=>finish(false,true),'primary');
  bar.append(status,confirm,cancel,retry);
  area.before(bar);
  let active,writing=false,closed=false;
  function tell(message) {
    status.textContent=message;
    cancel.hidden=!active || writing;
    confirm.hidden=writing || !active?.reviewed;
    retry.hidden=writing || !cells.uncertain();
    bar.hidden=!message && retry.hidden;
  }
  function mark() {
    for (const button of area.querySelectorAll('[data-pick]'))
      button.setAttribute('aria-pressed',String(button.dataset.pick===active?.key));
  }
  function release(message) {
    active=null;
    mark();
    tell(message || '');
  }
  const observer=observeDuties(cells,date,root,changed,event=>{
    if (event.type==='accessLost') release('Your duty access changed. Refresh Roster.');
    if (event.type==='released' && !writing) release(event.message);
  },()=>writing || cells.uncertain());
  function pick(row,action,person,rank) {
    if (writing || cells.uncertain()) {
      tell(writing?'Applying the previous decision. Choose again when it finishes.':'Check the last decision before continuing.');
      return;
    }
    if (active && active.row.id!==row.id) {
      finish();
      return;
    }
    const peer=action==='replacePeer';
    if (peer && active) cells.cancel();
    if (!active) {
      const ready=cells.acquire(row.id,peer ? person.id : undefined);
      active={row,ready};
      ready.catch(error=>{if (active?.ready===ready) release(error.message);});
    }
    const label=person ? (action==='combine'?'Combine · ':'')+person.name :
      {clear:'Hold unassigned',skip:'No relief needed',resume:'Return to auto'}[action];
    const text=['P'+row.period,row.className,row.subject,label,
      rank && loadText(rank.after,rank.daily),rank && warningText(rank.after)].filter(Boolean).join(' · ');
    Object.assign(active,{action,staffId:person?.id,key:action+':'+(person?.id || ''),text});
    mark();
    if (peer) {
      const draft=active;
      tell('Checking the agreement and both workloads…');
      draft.ready.then(review=>{
        if (draft!==active || closed || writing) return;
        if (review.period!==row.period || review.balances[0].staffId!==row.coverStaffId) {
          cells.cancel('Refresh to check the current agreement.');
          return;
        }
        const balance=b=>b.daily ? 'no R entitlement' :
          'R '+(b.before ?? 'unverified')+' → '+(b.after ?? 'unverified');
        const [prior,next]=review.balances;
        const retained=review.retainedPeriods.map(p=>'P'+p).join(', ');
        const details=['P'+row.period,review.time,row.className,row.subject,row.venue].filter(Boolean).join(' · ');
        const message=[details,row.cover+' ('+balance(prior)+') to '+person.name+' ('+balance(next)+')',
          retained ? row.cover+' keeps '+retained : 'No other periods in this agreement',
          warningText(review.load),'Draft only. No message until publication'].filter(Boolean).join('. ')+'.';
        draft.reviewed=true;
        confirm.textContent='Replace '+row.cover+' with '+person.name+' for P'+row.period;
        tell(message);
        status.focus({preventScroll:true});
        bar.scrollIntoView({block:'nearest'});
      },()=>{});
    } else tell(text+'. Leave this lesson or press Enter to apply. Esc discards.');
  }
  async function finish(replay=false,confirmed=false) {
    if (writing || (!active && !replay)) return;
    const draft=active;
    if (draft?.action==='replacePeer' && (!confirmed || !draft.reviewed)) {
      cells.cancel('Replacement discarded.');
      return;
    }
    writing=true;
    observer.paint();
    tell(replay?'Checking receipt…':'Applying '+draft.text+'…');
    try {
      if (!replay) {
        await draft.ready;
        if (draft!==active || closed) return;
        cells.choose(draft.action,draft.staffId);
      }
      const saved=await (replay?cells.retry():cells.complete());
      const applied=saved?.accounting?.find(a=>a.staffId===saved.after?.staffId);
      release(saved ? ['Duty saved','Revision '+saved.revision,applied && warningText(applied.after)].filter(Boolean).join(' · ') : 'No change.');
    } catch(error) {
      cells.cancel();
      release(error.message);
    } finally {
      writing=false;
      if (!closed) {
        observer.paint();
        tell(status.textContent);
      }
    }
  }
  function leave(event) {
    if (active && !bar.contains(event.target) && !area.querySelector('[data-edit-duty]')?.contains(event.target))
      finish();
  }
  function key(event) {
    if (!active || writing) return;
    if (event.key==='Escape') cells.cancel('Choice discarded.');
    else if (active.action!=='replacePeer' && event.key==='Enter' && (!event.target.closest('button') ||
      event.target.closest('[data-pick]')?.dataset.pick===active.key)) finish();
    else return;
    event.preventDefault();
  }
  function unload(event) {
    if (active || writing || cells.uncertain()) event.preventDefault();
  }
  // A press can last longer than a round trip. Finishing on pointerdown
  // or its focus event could remove the next button before its click.
  let pointer;
  function press(event) { if (event.isPrimary) pointer=event.pointerId; }
  function lift(event) { if (pointer===event.pointerId) pointer=undefined; }
  function focus(event) {
    // A tap can generate the compatibility mouse focus after pointerup.
    if (pointer===undefined && !event.sourceCapabilities?.firesTouchEvents) leave(event);
  }
  document.addEventListener('pointerdown',press,true);
  document.addEventListener('pointerup',lift,true);
  document.addEventListener('pointercancel',lift,true);
  document.addEventListener('click',leave);
  document.addEventListener('focusin',focus,true);
  document.addEventListener('keydown',key,true);
  window.addEventListener('beforeunload',unload);
  tell(cells.uncertain()?'Check the last decision before continuing.':'');
  function close() {
    closed=true;
    observer.close();
    document.removeEventListener('pointerdown',press,true);
    document.removeEventListener('pointerup',lift,true);
    document.removeEventListener('pointercancel',lift,true);
    document.removeEventListener('click',leave);
    document.removeEventListener('focusin',focus,true);
    document.removeEventListener('keydown',key,true);
    window.removeEventListener('beforeunload',unload);
  }
  close.canLeave=()=>{
    if (!active && !writing && !cells.uncertain()) return true;
    const discarding=active?.action==='replacePeer' && !writing;
    finish();
    return discarding;
  };
  return {pick,close,paint(){observer.paint();mark();}};
}
