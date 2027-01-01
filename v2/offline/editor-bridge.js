// Appended inside the 0.9.9y editor closure. The parent owns the V2 session.
function updateConfirm(s) {
  const root=s.ctx.container;
  const reason=s.accessBlocked || (!s.data.canEdit ? 'View only.' :
    s.dirty || !s.data.staplerRevision ? 'Save this draft before confirming.' :
    s.data.confirmed ? 'This revision is confirmed.' :
    !s.data.canConfirm ? 'Confirmation is unavailable.' : '');
  root.querySelector('[data-confirm]').disabled=!!reason;
  root.querySelector('[data-confirm-hint]').textContent=
    reason+' The duty team applies a confirmed plan separately. Confirmation does not publish it.';
  root.querySelector('[data-save]').disabled=!s.data.canEdit || !!s.accessBlocked ||
    (!s.dirty && !!s.data.staplerRevision);
}
function leavePlanner(s,where,date) {
  if (!live(s) || s.busy) return;
  try { s.ctx.leave(where,date); }
  catch (error) { tell(s,error.message,true); }
}
function drawLease(s) {
  const holder=s.ctx.container.querySelector('[data-editing-lock]');
  holder.innerHTML='<span role="status"></span> <button data-refresh-lock>Refresh online records</button> <button data-manage>Plan management</button>';
  holder.firstChild.textContent=s.storageError || (s.data.canEdit ?
    'This tab holds the editing lock. Changes stay local until Save to online.' : 'View only.');
  holder.querySelector('[data-refresh-lock]').onclick=()=>transact(s,'read');
  const manage=holder.querySelector('[data-manage]');
  if(s.data.preview) {
    holder.firstChild.textContent='Preview of the saved plan. No editing lock taken. Local changes are excluded.';
    manage.textContent='Close preview';
  }
  manage.onclick=()=>leavePlanner(s,'manage');
}
function persistDraft(s) {
  // Never replace a recoverable draft with a partial conversion.
  try {
    s.storageError=s.ctx.draft(s.plan) || '';
  } catch(error) {
    s.storageError=error.message;
  }
  s.absenceTicket++;
  s.absencesLoading=false;
  acceptAbsences(s,s.ctx.markers(s.plan));
  drawAbsences(s);
  drawLease(s);
}
function blockAccess(message) {
  const s=current;
  if(!s || !live(s)) return;
  s.accessBlocked=message;
  s.absenceTicket++;
  s.data.canEdit=false;
  s.data.canApply=false;
  s.currentAbsences=null;
  closeDialog();
  drawAbsences(s);
  markAbsences(s);
  updateConfirm(s);
  tell(s,message,true);
}
function install(s,data) {
  s.data=data;
  s.plan=data.plan;
  s.baseRevision=data.staplerRevision;
  s.dirty=!!data.dirty;
  s.nativeImport=!!s.plan.v2Import;
  s.selected=null;
  s.loadTicket++;
  s.absenceTicket++;
  s.absencesLoading=false;
  s.currentAbsences=null;
  s.storageError='';
  s.undo=[];
  s.redo=[];
  acceptAbsences(s,data);
  Object.assign(s.data,s.ctx.compare(s.plan));
  renderWorkspace(s);
  if(data.preview) {
    s.ctx.container.querySelectorAll('[data-plan-date],[data-recess-mode]').forEach(el=>el.disabled=true);
  }
  const workspace=s.ctx.container.querySelector('.planner-workspace');
  const checks=document.createElement('div');
  checks.className='planner-checks';
  workspace.before(checks);
  checks.append(...s.ctx.container.querySelectorAll('[data-comparison],[data-plan-warnings],[data-current-absences]'));
  workspace.style.setProperty('--slots',s.plan.periods.length);
  function fit() {
    const top=workspace.getBoundingClientRect().top+window.scrollY;
    workspace.style.setProperty('--editor-fit',Math.max(460,window.innerHeight-top-32)+'px');
  }
  s.resize?.disconnect();
  s.resize=new ResizeObserver(fit);
  for(const el of workspace.parentNode.children) {
    if(el===workspace) break;
    s.resize.observe(el);
  }
  s.resize.observe(document.documentElement);
  fit();
}
async function transact(s,action) {
  if(!live(s)||s.busy||s.accessBlocked) return;
  if(action!=='read' && !editable(s)) return;
  if(action==='confirm' && (s.dirty||!s.data.canConfirm||s.data.confirmed)) return;
  if(action==='confirm' && !confirm('Confirm saved revision '+s.baseRevision+' for '+s.date+'? The duty team applies it separately.')) return;
  if(action==='read' && s.dirty) {
    tell(s,'Your local draft is open. Save it or review it in Plan management before reloading.',true);
    return;
  }
  busy(s,true,action==='read'?'Checking online records…':action==='confirm'?'Confirming…':'Checking draft…');
  try {
    const data=await s.ctx.transact(action,s.plan,s.baseRevision);
    if(!live(s)||!data) return;
    // The row fields and period controls read editable() while rendering.
    busy(s,false);
    install(s,data);
    tell(s,({save:'Saved draft',confirm:'Confirmed',read:'Refreshed'})[action]+' · Revision '+data.staplerRevision);
  } catch(error) {
    if(live(s)) tell(s,error.message,true);
  } finally {
    if(live(s)) busy(s,false);
  }
}
function keyboardDestination(s,id,cell) {
  const pane=cell.dataset.target;
  destination(s,id,cell);
  if(cell.isConnected) return;
  const root=s.ctx.container.querySelector('[data-pane="'+pane+'"]');
  const tile=[...root?.querySelectorAll('[data-tile]')||[]].find(el=>el.dataset.tile===id);
  tile?.focus();
}
window.RosterStaplerUI={
  render(ctx,data) {
    current={ctx,date:data.plan.date,mode:'planner',loadTicket:0,absenceTicket:0,busy:false,
      showComparison:true,filters:{teacher:'',class:'',pit:''},
      views:{teacher:true,class:true,pit:true},heightRatio:.55,scrollLeft:0};
    install(current,data);
  },
  refreshWorkload() {
    if(current && live(current)) drawPlanningNotes(current);
  },
  recoveryWarning(message) {
    if(!current || !live(current)) return;
    current.storageError=message;
    drawLease(current);
    tell(current,message,true);
  },
  blockAccess,
  isDirty:()=>!!current?.dirty,
  isBusy:()=>!!current?.busy,
  unmount(){current?.resize?.disconnect();closeDialog();current=null;}
};
