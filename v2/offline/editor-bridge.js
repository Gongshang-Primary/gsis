// Appended inside the 0.9.9y editor closure. The parent owns the V2 session.
function guestWarning(s) {
  if (s.dirty || !s.data.guestLessons || !s.data.canApply) return '';
  return s.data.staffChoices?.names?.length || s.data.contactChoices?.length ?
    'Link planning teachers in Plan staff or reassign their lessons before Apply. ' :
    'No published teacher is available to link. Reassign guest lessons or check Deploy before Apply. ';
}
function updateConfirm(s) {
  const root=s.ctx.container;
  const reason=s.accessBlocked || (!s.data.canEdit ? 'View only.' :
    s.dirty || !s.data.staplerRevision ? 'Save this draft before confirming.' :
    s.data.confirmed ? 'This revision is confirmed.' :
    !s.data.canConfirm ? 'Confirmation is unavailable.' : '');
  root.querySelector('[data-confirm]').disabled=!!reason;
  root.querySelector('[data-confirm-hint]').textContent=
    guestWarning(s)+reason+' Confirm records agreement. Open Plan management to review Apply for this date.';
  root.querySelector('[data-save]').disabled=!s.data.canEdit || !!s.accessBlocked ||
    (!s.dirty && !!s.data.staplerRevision);
}
function leavePlanner(s,where,date) {
  if (!live(s) || s.busy) return;
  try { s.ctx.leave(where,date); }
  catch (error) {
    if(where==='manage') s.exitWarning=error.message;
    tell(s,error.message,true);
  }
}
function drawLease(s) {
  const holder=s.ctx.container.querySelector('[data-editing-lock]');
  holder.innerHTML='<span role="status"></span> <button data-refresh-lock>Refresh online records</button> <button data-manage>Plan management</button>';
  holder.firstChild.textContent=s.storageError || (s.data.canEdit ?
    'This tab holds the editing lock. Changes stay local until Save to online.' : 'View only.');
  holder.querySelector('[data-refresh-lock]').onclick=()=>transact(s,'read');
  const manage=holder.querySelector('[data-manage]');
  if(s.accessBlocked) {
    holder.firstChild.textContent=s.accessBlocked;
    holder.querySelector('[data-refresh-lock]').remove();
  }
  if(s.data.preview) {
    const {staplerRevision,savedVersion,confirmedVersion,published}=s.data;
    const status=staplerRevision===published?.revision ? 'Applied' :
      staplerRevision===confirmedVersion ? 'Confirmed' : 'Saved';
    holder.firstChild.textContent=status+' revision '+staplerRevision+
      (savedVersion!==staplerRevision?' · Latest saved revision '+savedVersion:'')+
      '. No editing lock taken. Local changes are excluded.';
    if (s.data.previewUpload)
      holder.firstChild.textContent=s.data.retainedVersion!==undefined ?
        'Uploaded baseline. Saved plan unchanged. No editing lock taken. Current school times shown for reference.' :
        'Uploaded baseline. No plan created. No editing lock taken.';
    manage.textContent='Close preview';
  }
  manage.onclick=()=>leavePlanner(s,'manage');
  if (!s.data.preview && !s.accessBlocked && s.data.canEdit && s.data.canApply &&
      s.data.hasGuests && (s.data.staffChoices?.names?.length || s.data.contactChoices?.length) && !s.dirty) {
    const staff=document.createElement('button');
    staff.type='button';
    staff.textContent='Plan staff';
    staff.onclick=()=>leavePlanner(s,'staff');
    holder.append(' ',staff);
  }
  drawSelection(s);
}
function highlightSelection(s) {
  updatePitAction(s);
  const selector='[data-tile].selected'+(s.selected?', [data-tile="'+CSS.escape(s.selected)+'"]':'');
  for(const el of s.ctx.container.querySelectorAll(selector)) {
    const selected=el.dataset.tile===s.selected;
    el.classList.toggle('selected',selected);
    el.setAttribute('aria-pressed',String(selected));
  }
}
function clearSelection(s) {
  s.selected=null;
  highlightSelection(s);
  drawSelection(s);
}

function displayGroups(rows,groups,idOf) {
  const indices=new Map(),tgRows=new Map();
  for(const [i,row] of rows.entries()) {
    indices.set(idOf(row),i);
    if(!row.tg) continue;
    if(!tgRows.has(row.name)) tgRows.set(row.name,[]);
    tgRows.get(row.name).push(row.id);
  }
  for(const group of groups) {
    group.visibleRows=rows.filter(row=>group.classIds.includes(idOf(row)));
    group.separated=group.visibleRows.some((row,i)=>indices.get(row.id)!==indices.get(group.visibleRows[0].id)+i);
  }
  return tgRows;
}

function refreshTables(s,previous,moved) {
  const available=s.data.comparisonAvailable;
  drawComparison(s);
  const before=moved && previous.tiles.find(t=>t.id===moved);
  const after=moved && s.plan.tiles.find(t=>t.id===moved);
  if(before?.kind!=='lesson' || after?.kind!=='lesson' || available!==s.data.comparisonAvailable)
    return drawTables(s);

  // A teacher's original class may differ from both ends of the move.
  // Include that slot even when the move puts the original card back.
  const endpoints=[before,after].filter(t=>t.location==='grid');
  const affected=t=>endpoints.some(e=>t.teacherId===e.teacherId && t.period===e.period);
  const originals=s.showComparison ? (s.data.comparisonTiles||[]).filter(affected) : [];
  const cells=new Set();
  for(const t of [...endpoints,...originals]) {
    if(t.group) for(const cell of s.ctx.container.querySelectorAll('td[data-tg="'+CSS.escape(t.group)+'"][data-period="'+t.period+'"]'))
      cells.add(cell);
    for(const [type,id] of [['teacher',t.teacherId],...t.classIds.map(id=>['class',id])]) {
      const selector='td[data-target="'+type+'"][data-row="'+CSS.escape(id)+'"][data-period="'+t.period+'"]';
      const cell=s.ctx.container.querySelector(selector);
      // Filters and merged recesses can change the visible table structure.
      if(!cell || cell.hasAttribute('data-periods')) return drawTables(s);
      cells.add(cell);
    }
  }
  const ghosts=comparisonGhosts(s);
  const cards=s.plan.tiles.filter(t=>t.location==='grid' && t.kind==='lesson');
  for(const cell of cells) {
    const {target,row,period}=cell.dataset;
    const here=t=>t.period===Number(period) && (cell.dataset.tg ? t.group===cell.dataset.tg :
      target==='teacher'?t.teacherId===row:t.classIds.includes(row));
    // Keep mat, break and absence markers as well as keyboard focus on the cell.
    cell.querySelectorAll(':scope > .planner-tile:not(.recess)').forEach(el=>el.remove());
    cell.insertAdjacentHTML('beforeend',cards.filter(here).map(t=>tileHtml(s,t)).join('')+
      ghosts.filter(here).map(t=>tileHtml(s,t,true)).join(''));
  }
  if(before.location==='pit' || after.location==='pit') drawPit(s);
}
// A planner can deliberately find a destination by filtering away the
// source row. Keep the chosen lesson identifiable across both filters.
function drawSelection(s) {
  const holder=s.ctx.container.querySelector('[data-editing-lock]');
  holder.querySelector('[data-selected-card]')?.remove();
  if(!s.selected || !s.data.canEdit || s.accessBlocked) return;
  const tile=s.plan.tiles.find(t=>t.id===s.selected);
  if(!tile) return clearSelection(s);
  const group=tile.kind==='recess' && s.recessMode!=='individual' &&
    model().recessGroups(s.plan).find(g=>g.tileIds.includes(tile.id));
  const details=group ? ['P'+group.level+' Recess',group.classIds.length+' classes'] :
    [tile.teacherId && name(s,tile.teacherId),tile.subject,tile.classIds.map(id=>className(s,id)).join(', '),tile.group];
  const info=document.createElement('span'),clear=document.createElement('button');
  info.dataset.selectedCard='';
  info.setAttribute('role','status');
  info.textContent=' Selected · '+[tile.location==='pit'?'Card Pit':'P'+tile.period,...details].filter(Boolean).join(' · ')+' ';
  clear.type='button';
  clear.textContent='Clear selection';
  clear.onclick=()=>clearSelection(s);
  info.append(clear);
  holder.append(info);
}
function persistDraft(s) {
  // Never replace a recoverable draft with a partial conversion.
  try {
    // Classic Undo restores the exact prior plan object. A reopened draft
    // also has an initial object, but it still has edits to retain.
    const restored=s.plan===s.data.plan;
    s.storageError=s.ctx.draft(s.plan,restored) || '';
    if (restored) s.dirty=!!s.data.dirty;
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
  // Keep the draft in the parent. A stale editor cannot refresh, edit
  // or export. Leave one clear route back to the recoverable copy.
  const root=s.ctx.container;
  root.querySelector('[data-stapler-app]').hidden=true;
  root.prepend(root.querySelector('[data-editing-lock]'));
  drawLease(s);
  root.querySelector('[data-manage]').focus();
}
function breakHtml(s,card,parked) {
  const name=className(s,card.classId);
  const label=parked ? name+' · Recess' : 'Recess';
  const content='<strong>'+esc(label)+'</strong><small>'+esc(card.venue)+'</small>';
  if(!s.data.canEdit) return '<div class="individual-break">'+content+'</div>';
  return '<button type="button" class="individual-break" draggable="true" data-individual-break="'+esc(card.id)+
    '" aria-label="'+esc((parked?'Place':'Move')+' recess for '+name)+'">'+content+'</button>';
}
function recessComparison(s,group,id,oldCells) {
  if(!group.splitRows) return '';
  return group.periods.map(p=>{
    const originals=oldCells.get(id+'|'+p);
    if(!originals) return '';
    const period=group.periods.length>1 ? '<small>P'+p+'</small>' : '';
    return period+originals.map(tile=>tileHtml(s,tile,true)).join('');
  }).join('');
}
function addMarkers(s,type,cells,put) {
  const {mats,breaks}=s.ctx.controls.markers(s.plan);
  const labels=new Map();
  for(const mat of mats) {
    if(mat.target!==type) continue;
    const reason=[mat.group,mat.reason].filter(Boolean).join(' · ');
    for(const id of mat.targetIds) for(const p of mat.periods) put(cells,id+'|'+p,{reason});
  }
  if(type==='class') for(const card of breaks) {
    if(card.pit) continue;
    for(const p of card.periods) labels.set(card.classId+'|'+p,p===card.periods[0] ?
      breakHtml(s,card,false) : '<div class="planner-recess-continuation">Recess continues</div>');
  }
  return labels;
}
function extraPit(s,q) {
  return s.ctx.controls.markers(s.plan).breaks.filter(card=>card.pit &&
    [className(s,card.classId),'Recess',card.venue].join(' ').toLowerCase().includes(q))
    .map(card=>breakHtml(s,card,true)).join('');
}
function dropBreak(s,card,target) {
  const {target:type,row,period}=target.dataset;
  if(type!=='pit' && (type!=='class'||row!==card.classId)) {
    tell(s,'Move an individual break within its own class row or to the Card Pit.',true);
    return;
  }
  manageMarkers(s,'drop',card.id,{type,period:Number(period)});
}
function manageMarkers(s,action,id,target) {
  if(!editable(s)) return;
  const original=s.plan;
  try {
    return s.ctx.controls.manage(original,action,id,next=>{
      if(!editable(s)||s.plan!==original) return false;
      s.selected=null;
      mark(s,next,true);
      tell(s,'Local draft updated. Review the grids and Card Pit before saving.');
      return true;
    },target);
  } catch(error) { tell(s,error.message,true); }
}
function alignViews(s) {
  const root=s.ctx.container;
  for (const button of root.querySelectorAll('[data-jump-pane]'))
    button.disabled=!s.views[button.dataset.jumpPane];
  for(const grid of root.querySelectorAll('[data-scroll]')) {
    if(grid.clientWidth) grid.scrollLeft=s.scrollLeft;
  }
  s.fitDivider();
}
function dividerRatio(left,bar,ratio) {
  const height=left.clientHeight-bar.offsetHeight;
  const classes=left.querySelector('[data-scroll=class] thead');
  if(classes?.offsetHeight) left.style.setProperty('--class-head',classes.offsetHeight+'px');
  if(bar.hidden || height<=0) return ratio;
  // Sticky rows and the horizontal scrollbar must leave a drop target
  // in each pane. Only the class pane has a second period heading.
  function minimum(pane) {
    const grid=left.querySelector('[data-scroll='+pane+']');
    const top=grid.querySelector('thead')?.offsetHeight || 0;
    const bottom=grid.querySelector('tfoot')?.offsetHeight || 0;
    return (top+bottom+grid.offsetHeight-grid.clientHeight+48)/height;
  }
  const min=minimum('teacher'),max=1-minimum('class');
  bar.setAttribute('aria-valuemin',String(Math.round(100*min)));
  bar.setAttribute('aria-valuemax',String(Math.round(100*max)));
  return Math.min(max,Math.max(min,ratio));
}
// On a phone the legacy toolbar and checks can occupy an entire screen.
// Move focus inside this frame without changing the URL, toggling views,
// selecting a card or changing the scroll position within either grid.
function plannerNavigation(s) {
  const root=s.ctx.container, heading=root.querySelector('.planner-heading');
  const nav=document.createElement('nav');
  nav.className='planner-jumps';
  nav.setAttribute('aria-label','Jump to planner section');
  for (const [key,label] of [['','Controls'],['teacher','Teachers'],['class','Classes'],['pit','Pit']]) {
    const target=key ? root.querySelector('[data-pane="'+key+'"]') : heading;
    target.tabIndex=-1;
    const button=document.createElement('button');
    button.type='button';
    button.textContent=label;
    if (key) {
      button.dataset.jumpPane=key;
      button.disabled=!s.views[key];
    }
    button.onclick=()=>{
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'start',inline:'nearest'});
    };
    nav.append(button);
  }
  heading.after(nav);
}

function minimumWorkspaceHeight(workspace) {
  return Number.parseFloat(getComputedStyle(workspace).minHeight)||460;
}
function install(s,data) {
  s.data=data;
  // Initial load and Undo must have the same immutable model as a saved edit.
  s.plan=model().canonical(data.plan);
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
  plannerNavigation(s);
  if(data.canEdit) {
    const actions=s.ctx.container.querySelector('[data-reset-recess]').parentNode;
    for(const [label,action] of [['Manage recess','recess'],['Manage suspensions','mats']]) {
      const button=document.createElement('button');
      button.type='button';
      button.textContent=label;
      button.dataset.manageMarker=action;
      button.onclick=()=>manageMarkers(s,action);
      actions.insertBefore(button,actions.querySelector('[data-pit-selected]'));
    }
  }
  if(data.preview) {
    s.ctx.container.querySelectorAll('[data-plan-date],[data-recess-mode]').forEach(el=>el.disabled=true);
  }
  const workspace=s.ctx.container.querySelector('.planner-workspace');
  if(s.plan.periods.length<=17) {
    const toggle=document.createElement('button');
    toggle.type='button';
    toggle.dataset.fitPeriods='';
    toggle.textContent='Fit periods';
    const update=()=>{
      workspace.classList.toggle('fit-periods',!!s.fitPeriods);
      toggle.setAttribute('aria-pressed',String(!!s.fitPeriods));
    };
    toggle.onclick=()=>{ s.fitPeriods=!s.fitPeriods; update(); };
    s.ctx.container.querySelector('.planner-pills').prepend(toggle);
    update();
  }
  const checks=document.createElement('div');
  checks.className='planner-checks';
  workspace.before(checks);
  checks.append(...s.ctx.container.querySelectorAll('[data-comparison],[data-plan-warnings],[data-current-absences]'));
  if(s.ctx.hasPlanningNotes?.()) {
    const open=document.createElement('button');
    open.type='button';
    open.textContent='Planning notes';
    open.onclick=()=>{
      if(!live(s) || s.accessBlocked)return;
      const notes=s.ctx.planningNotes();
      if(!notes)return;
      const panel=dialog(s,'Planning notes','');
      notes.open=true;
      panel.append(notes);
    };
    s.ctx.container.querySelector('.planner-pills').append(open);
  }
  workspace.style.setProperty('--slots',s.plan.periods.length);
  function fit() {
    const top=workspace.getBoundingClientRect().top+window.scrollY;
    // CSS sets the minimum for each layout. Allow a short window to
    // use its compact minimum without overriding a manual resize.
    workspace.style.setProperty('--editor-fit',Math.max(0,window.innerHeight-top-32)+'px');
    const bar=s.ctx.container.querySelector('.planner-resizer');
    bar.setAttribute('aria-valuemin',String(minimumWorkspaceHeight(workspace)));
    bar.setAttribute('aria-valuenow',String(Math.round(workspace.getBoundingClientRect().height)));
    s.fitDivider();
  }
  s.resize?.disconnect();
  s.resize=new ResizeObserver(fit);
  for(const el of workspace.parentNode.children) {
    if(el===workspace) break;
    s.resize.observe(el);
  }
  s.resize.observe(document.documentElement);
  s.resize.observe(workspace);
  fit();
}
async function transact(s,action) {
  if(!live(s)||s.busy||s.accessBlocked) return;
  if(action!=='read' && !editable(s)) return;
  if(action==='confirm' && (s.dirty||!s.data.canConfirm||s.data.confirmed)) return;
  if(action==='confirm' && !confirm(guestWarning(s)+'Confirm saved revision '+s.baseRevision+' for '+s.date+' as revision '+(s.baseRevision+1)+'? The visible timetable stays unchanged until Apply in Plan management.')) return;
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
    const version=data.previewUpload ? 'Uploaded baseline' :
      data.staplerRevision ? 'Revision '+data.staplerRevision : 'Starting plan';
    tell(s,({save:'Saved draft',confirm:'Confirmed',read:'Refreshed'})[action]+' · '+version);
  } catch(error) {
    if(live(s)) tell(s,error.message,true);
  } finally {
    if(live(s)) busy(s,false);
  }
}
// Native date inputs can emit a change on every digit of a year.
// Keep the editor and its lease until the user enters a full school date.
function bindPlanDate(s,field) {
  // A native input may show month first. Label the grids from the open
  // plan even while the user is entering a different date.
  const openDate=document.createElement('time');
  openDate.id='open-plan-date';
  openDate.dateTime=s.date;
  openDate.textContent=new Intl.DateTimeFormat('en-GB',{
    weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Singapore'
  }).format(new Date(s.date));
  s.ctx.container.querySelector('[data-plan-meta]').before(openDate);
  field.setAttribute('aria-describedby',openDate.id);
  field.min='2000-01-01';
  field.max='2099-12-31';
  field.onchange=()=>{
    const date=field.value;
    if(!date || !field.validity.valid) return;
    field.value=s.date;
    if(date!==s.date) leavePlanner(s,'date',date);
  };
  field.onblur=()=>{ field.value=s.date; };
}

function bulkPreview(form,el,tiles) {
  if(tiles) {
    const parked=tiles.filter(t=>t.location==='pit').length;
    const scope=document.createElement('p');
    scope.textContent=tiles.length+(tiles.length===1?' lesson tile':' lesson tiles')+
      (parked?' including '+parked+' in Card Pit':'')+'.';
    form.prepend(scope);
  }
  const apply=form.querySelector('button.primary[type=submit]');
  const preview=document.createElement('button'),status=document.createElement('p');
  preview.type='submit';
  preview.textContent='Preview changes';
  status.setAttribute('role','status');
  // The first submit button handles Enter from a text field. A preview
  // must never edit every row, including rows hidden by the search.
  apply.before(preview);
  form.append(status);
  const clear=()=>{status.textContent='';el.querySelector('[data-dialog-message]').textContent='';};
  form.addEventListener('input',clear);
  form.addEventListener('click',clear);
  return event=>event.submitter===apply ? null : status;
}

function moveLesson(s,tile,type,row,period) {
  if(!editable(s)) return;
  const input={type:'move',tileId:tile.id,period};
  if(type==='teacher') input.teacherId=row;
  // A displayed row represents one member of a shared lesson. Sending
  // classId to Classic replaces the whole list, even on a horizontal move.
  else if(!tile.classIds.includes(row)) {
    if(tile.classIds.length>1) {
      const current=tile.classIds.map(id=>className(s,id)).join(', ');
      if(!confirm('Replace '+current+' with '+className(s,row)+' for this lesson at P'+period+'?')) return;
    }
    input.classId=row;
  }
  command(s,input);
}

function keyboardDestination(s,id,cell) {
  const pane=cell.dataset.target, previous=s.plan;
  destination(s,id,cell);
  if(s.plan===previous) return;
  const root=s.ctx.container.querySelector('[data-pane="'+pane+'"]');
  const tile=[...root?.querySelectorAll('[data-tile="'+CSS.escape(id)+'"]')||[]].find(el=>
    (!cell.dataset.row || el.closest('[data-row]')?.dataset.row===cell.dataset.row));
  tile?.focus();
}
// Native Escape inside the editor frame cannot reliably cancel the parent
// dialog. Give local controls and open dialogs the first chance to use it.
document.addEventListener('keydown',event=>{
  const s=current;
  if(event.key!=='Escape' || event.defaultPrevented || event.isComposing || event.repeat ||
     !s || s.dragged || document.querySelector('dialog[open]') ||
     event.target.closest('input,select,textarea,[contenteditable]')) return;
  event.preventDefault();
  if(s.selected) clearSelection(s);
  else leavePlanner(s,'manage');
});
window.RosterStaplerUI={
  render(ctx,data) {
    current={ctx,date:data.plan.date,mode:'planner',loadTicket:0,absenceTicket:0,busy:false,
      showComparison:true,filters:{teacher:'',class:'',pit:''},
      views:{teacher:true,class:true,pit:true},heightRatio:.55,scrollLeft:0};
    install(current,data);
  },
  backToManagement() {
    if(current) leavePlanner(current,'manage');
  },
  refreshWorkload() {
    if(!current || !live(current)) return;
    drawPlanningNotes(current);
    // A lock renewal can delay either exit. Keep later feedback from edits.
    if(current.exitWarning && current.ctx.container.querySelector('[data-stapler-message]')?.textContent===current.exitWarning)
      tell(current,'Check complete. You can return to Plan management.');
    current.exitWarning='';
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
