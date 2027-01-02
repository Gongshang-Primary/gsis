import { applyCell,cellValue } from './roster-manual.js';

// One temporary selection per officer tab. Only the final choice crosses
// the wire. A retry keeps the initial revision, actor and operation ID.
export function dutyCells(ctx,api,wire,refresh) {
  let view,edit,pending,sending,heartbeat,deadline;
  const emit=event=>view?.notify(event);
  const send=(action,fields={})=>wire({type:'cell',date:view?.date,action,...fields});
  function clear() {
    clearInterval(heartbeat);
    clearTimeout(deadline);
    edit=undefined;
  }
  function cancel(message) {
    if (!edit || sending) return;
    const {id,reject}=edit;
    clear();
    send('release',{id});
    reject?.(Error(message || 'Selection closed.'));
    emit({type:'released',message});
    ctx.checkRoster?.();
  }
  function apply(change) {
    if (!change || change.date!==view?.date || !Number.isSafeInteger(change.revision) ||
        change.revision<=ctx.revision) return false;
    const day=ctx.data.days?.[change.date];
    if (!day || !change.event || change.revision!==ctx.revision+1 ||
        JSON.stringify(cellValue(day,change.demandId))!==JSON.stringify(change.before ?? null)) {
      refresh(change.revision);
      return false;
    }
    ctx.data.days[change.date]=applyCell(day,change);
    const trail=ctx.allocationTrail ??= {};
    (trail[change.date] ??= []).push(change.event);
    ctx.revision=change.revision;
    emit({type:'changed',change});
    if (change.agreement) refresh(change.revision,true);
    return true;
  }
  function receive(m) {
    if (m.type==='cellSaved') {
      apply(m.change);
      return;
    }
    if (m.type==='cellAccessLost') {
      cancel('Your duty access changed.');
      emit({type:'accessLost'});
      return;
    }
    if (m.date!==view?.date) return;
    if (m.type==='cellLocks') return emit(m);
    if (m.type!=='cellReply' || !edit || m.id!==edit.id) return;
    if (!m.ok) return cancel(m.message || 'This lesson is being edited.');
    if (m.action!=='acquire' || !edit.resolve) return;
    clearTimeout(deadline);
    const {resolve,reject,id}=edit;
    delete edit.resolve;
    delete edit.reject;
    heartbeat=setInterval(()=>send('renew',{id}),5000);
    if (edit.replacement && (m.review?.revision!==edit.revision ||
        m.review?.balances?.[0]?.staffId!==edit.before?.staffId ||
        m.review?.balances?.[1]?.staffId!==edit.replacement)) {
      const message='Peer cover changed. Refresh and review this period again.';
      reject(Error(message));
      cancel(message);
      refresh(ctx.revision,true);
      return;
    }
    resolve(edit.replacement ? m.review : id);
  }
  function acquire(demandId,replacement) {
    if (!view || sending || pending || ctx.rosterSaving) return Promise.reject(Error('Complete the current duty edit first.'));
    cancel();
    const id=crypto.randomUUID(),date=view.date;
    return new Promise((resolve,reject)=>{
      const before=cellValue(ctx.data.days[date],demandId);
      edit={date,id,demandId,before,replacement,revision:ctx.revision,resolve,reject};
      deadline=setTimeout(()=>cancel('No editing lock received. Check the connection and try again.'),15000);
      if (!send('acquire',{id,demandId,...(replacement && {staffId:replacement})})) cancel('Reconnect before editing this lesson.');
    });
  }
  function choose(action,staffId=null) {
    if (!edit || edit.resolve || sending) throw Error('Select this lesson again.');
    const {date,id,demandId,before}=edit;
    if (action==='replacePeer' ? !edit.replacement || staffId!==edit.replacement : edit.replacement)
      throw Error('Review this peer replacement first.');
    const same=action==='assign' || action==='combine'
      ? !!staffId && before?.staffId===staffId && (before.charge===0)===(action==='combine')
      : action==='skip' ? before?.origin==='No relief'
      : action==='clear' ? before?.origin==='Manual blank'
      : action==='resume' && !before;
    edit.choice=same ? null : {id,date,demandId,action,staffId};
  }
  async function submit(body) {
    const command=body.data.manualCell;
    let result;
    for (let attempt=0;attempt<2;attempt++) {
      try {
        result=await api('save',body);
        break;
      } catch (error) {
        if (error.status>=400 && error.status<500 && ![408,429].includes(error.status)) {
          pending=null;
          refresh(ctx.revision,true);
          throw error;
        }
      }
    }
    const receipt=result?.manualReceipt;
    if (result?.unchanged) {
      for (const change of result.changes || []) apply(change);
      pending=null;
      return null;
    }
    if (receipt?.id!==command.id || receipt?.date!==command.date ||
        receipt?.demandId!==command.demandId || receipt.actor!==body.expectedActor.split('@')[0] ||
        !Number.isSafeInteger(receipt.revision) || receipt.revision<=body.revision) {
      throw Error('Save not verified. Retry the same decision to check its receipt.');
    }
    for (const change of result.changes || [receipt]) apply(change);
    if (result.refreshPeers || result.replay || result.revision>ctx.revision || ctx.revision!==receipt.revision ||
        !ctx.allocationTrail?.[receipt.date]?.some(e=>e.revision===receipt.revision && e.heading===receipt.event?.heading))
      refresh(result.revision,true);
    pending=null;
    return receipt;
  }
  function commit(body) {
    pending=body;
    ctx.rosterSaving=true;
    const {id,date}=body.data.manualCell;
    sending=submit(body).finally(()=>{
      clear();
      sending=null;
      ctx.rosterSaving=false;
      send('release',{id,date});
      if (view?.date!==date) send('leave',{date});
      emit({type:'released',uncertain:!!pending});
      ctx.checkRoster?.();
    });
    return sending;
  }
  function complete() {
    if (sending) return sending;
    if (!edit?.choice) {
      cancel();
      return Promise.resolve(null);
    }
    return commit({expectedActor:ctx.user.email,expectedRole:ctx.user.role,revision:edit.revision,
      data:{manualCell:edit.choice}});
  }
  function watch(date,notify) {
    view?.close();
    function close() {
      if (view?.close!==close) return;
      cancel();
      if (!sending) send('leave');
      view=undefined;
    }
    view={date,notify,close};
    send('watch');
    return close;
  }
  return {watch,receive,acquire,choose,cancel,complete,
    editing:demandId=>edit?.demandId===demandId && !edit.resolve,
    busy:()=>!!edit || !!sending,uncertain:()=>!!pending && !sending,
    retry:()=>sending || (pending ? commit(pending) : Promise.resolve(null)),
    connected:()=>{if(view) send('watch');},
    disconnected:()=>{
      cancel('Connection lost. Select the lesson again after reconnecting.');
      emit({type:'cellLocks',date:view?.date,locks:[]});
    }};
}
