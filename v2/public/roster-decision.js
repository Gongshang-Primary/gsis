// A fresh operation ID belongs to exactly one confirmed command. Never send
// a lesson key, teacher ID, reason, instruction or reviewed report to a check.
export function decisionReference(data) {
  if (Object.keys(data || {}).length!==1) return;
  const [key]=Object.keys(data);
  if (!['lessonAction','confirmRelief','releaseAbsence'].includes(key)) return;
  const {date,id,action,periods}=data[key] || {};
  if (key==='lessonAction' && !['accept','decline','withdraw','requestProposal','ask','instruct'].includes(action)) return;
  return {
    kind:key==='lessonAction' ? action : key,date,
    ...(typeof id==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) && {target:id}),
    ...(key!=='lessonAction' && {periods:Array.isArray(periods) ? [...periods] : periods}),
  };
}

function outcome(pending, state, applied) {
  const {kind,date,target}=pending;
  const title={
    accept:'acceptance',decline:'decline',withdraw:'withdrawal',requestProposal:'cover request',
    ask:'cover request',instruct:'instruction change',confirmRelief:'relief confirmation',releaseAbsence:'release',
  }[kind];
  const message='Earlier '+title+' saved for '+date+'. ';
  const current=target && state.exchange?.[date]?.requests?.find(r=>r.id===target && r.incoming);
  if (kind==='accept' && current?.status==='replaced') return message+'This cover has since been replaced.';
  if (state.revision>applied || (kind==='accept' && current?.status!=='accepted'))
    return message+'Review the current roster before relying on the earlier decision.';
  return message+'No further change was sent.';
}

// A failed read leaves this action pending. A second click only checks the
// original operation, even if the user changed the form or chose the opposite
// decision. Hold no private text in the pending map or web storage.
export function decisionSaver(api,user) {
  const pending=new Map();
  return async function save(data,revision,reviewDate,submit,reviewUntil) {
    const reference=decisionReference(data);
    if (!reference) return submit();
    const key=JSON.stringify([Object.keys(data)[0],reference.date,reference.target]);
    let attempt=pending.get(key);
    if (!attempt) {
      attempt={...reference,operationId:crypto.randomUUID(),revision,
        expectedActor:user.email,expectedRole:user.role};
      try { return await submit(attempt.operationId); }
      catch (error) {
        if (error.status && error.status<500 && ![408,429].includes(error.status)) throw error;
        pending.set(key,attempt);
      }
    }
    const check=async()=>{
      const {matched}=await api('decision-check',attempt);
      if (!Number.isSafeInteger(matched) || matched<=attempt.revision)
        throw Error('No matching save found. Refresh and review the current roster before trying again.');
      const state=reviewDate ? await api('review',{reviewDate,reviewUntil,expectedActor:user.email,expectedRole:user.role})
        : await api('state');
      if (state.user?.email!==user.email || state.user?.role!==user.role)
        throw Object.assign(Error('Account or access changed. Refresh Roster.'),{status:403});
      if (!state.data || !!state.brief!==!!reviewDate || state.data.reviewDate!==reviewDate || state.data.reviewUntil!==reviewUntil ||
          !Number.isSafeInteger(state.revision) || state.revision<Math.max(matched,revision))
        throw Error('Access or the online version changed. Refresh Roster.');
      pending.delete(key);
      return {...state,recovered:true,warning:outcome(attempt,state,matched)};
    };
    try {return await check();}
    catch (error) {
      if ([401,403].includes(error.status)) throw error;
      const {modal,el}=await import('./ui.js');
      const dialog=modal('Check original save');
      dialog.add(el('p',attempt.date+' · The save reply was lost. Check the original decision without sending another change.'),
        el('p','If the save cannot be verified, close and refresh Roster before making another decision.'));
      return new Promise((resolve,reject)=>{
        dialog.actions.closest('dialog').addEventListener('close',()=>reject(
          Error('Save unverified. Refresh Roster to review the current status. No retry sent.')),{once:true});
        dialog.submit('Check original save',async()=>{
          try { resolve(await check()); }
          catch (err) {
            if ([401,403].includes(err.status)) return reject(err);
            throw Error(err.status || err.name==='TypeError' ?
              'Could not check the original save. Reconnect and check again.' : err.message);
          }
        },'Close');
        dialog.show();
      });
    }
  };
}
