import {recessLevel} from './stapler-cohorts.js';
import {plannerClasses} from './roster-membership.js';
import {recessFormKey} from './roster-rules.js';
import {button,el} from './ui.js';
import {moveCard,moveRecess,parkRecess,placeRecess,resetRecess} from './stapler-board.js';
import {cardPit} from './roster-stapler-cards.js';
import {planCount,planTime} from './stapler-times.js';
import {periods} from './suite-roster-policy.js';

function choose(d,title,choices) {
  const label=el('label',title), select=el('select');
  select.setAttribute('aria-label',title);
  for (const [key,name] of choices) select.add(new Option(name,key));
  label.append(select);
  d.add(label);
  return select;
}
export function changeRecess(dialog,rows,next,edit,teachers,level=false,starts,ends) {
  if (next===rows) return;
  const parked=new Set(rows.filter(row=>row.pit).map(row=>row.id));
  const displaced=next.filter(row=>row.pit && !row.recess && !parked.has(row.id));
  function apply() {
    if (!edit(next)) throw Error('Refresh before editing.');
  }
  const prior=new Map(rows.filter(row=>row.recess).map(row=>[row.id,row]));
  const moved=level ? next.filter(row=>row.recess && row.periods!==prior.get(row.id)?.periods) : [];
  if (!displaced.length && moved.length<2) return apply();
  const review=dialog('Review recess change');
  const interval=row=>{
    const slots=periods(row.periods);
    const start=planTime(slots[0],starts,ends)[0],end=planTime(slots.at(-1),starts,ends)[1];
    return 'P'+row.periods+' ('+start+' to '+end+')';
  };
  const placed=next.filter(row=>row.recess && !row.pit && prior.get(row.id)?.pit);
  if (placed.length===1) review.add(el('p','Place recess for '+placed[0].className+' at '+interval(placed[0])+'.'));
  if (moved.length) {
    review.add(el('p',moved.length+(moved.length===1?' class':' classes')+
      ' · '+moved.map(row=>row.className).join(', ')),
      el('p','Move recess from '+interval(prior.get(moved[0].id))+' to '+interval(moved[0])+'. This includes classes outside the current view.'));
  }
  if (!displaced.length) {
    review.add(el('p','No lesson cards will move to the Card Pit.'));
    review.submit('Move level together',apply);
    review.show();
    return;
  }
  const list=el('ul');
  for (const row of displaced) {
    const slots=periods(row.periods).map(p=>'P'+p).join(', ');
    const team=row.teachers.map(id=>teachers.get(id) || 'Unknown teacher').join(', ');
    list.append(el('li',[slots,row.className,row.subject,row.venue,team].filter(Boolean).join(' · ')));
  }
  review.add(el('p',displaced.length+(displaced.length===1?' lesson card':' lesson cards')+
    ' will leave the timetable. Check each affected class before continuing.'),list,
    el('p','Cards in the Card Pit have no teaching assignment. Review recess supervision separately.'));
  review.submit('Move to Card Pit',apply);
  review.show();
}
export function recessDialog(dialog,rows,edit,card,starts,extraClasses=[],ends,teachers=new Map(),cohorts={}) {
  const title=card?.pit ? 'Place recess' : card ? 'Move recess' : 'Manage recess';
  const d=dialog(title);
  const count=planCount(starts);
  const slots=Array.from({length:count},(_,n)=>[n,'P'+n]);
  const names=plannerClasses(rows,extraClasses);
  const available=names.filter(name=>!rows.some(r=>r.recess && recessFormKey(r.className)===recessFormKey(name)));
  const markers=rows.filter(r=>r.recess);
  if (card) {
    const [start]=periods(card.periods);
    d.add(el('p',card.className+' · P'+card.periods));
    const level=recessLevel(cohorts)(card.className);
    const mode=!card.pit && level && choose(d,'Move',[['class','Only this class'],['level','Same level and recess time']]);
    if (mode) d.add(el('p','This dialog starts with one class. Choose Same level and recess time to include other classes, even when filtered.','hint'));
    if (!card.pit && !level) d.add(el('p','This class has no form level. Move only this class.','hint'));
    const at=choose(d,'Start at',slots);
    at.value=start;
    d.add(el('p',card.pit ?
      'This break is in the Card Pit. Placing it sends overlapping lessons to the Card Pit.' :
      'Lessons move into the vacated periods with all their teachers and classes. A level move sends teacher conflicts and lessons shared with classes outside this break to the Card Pit.'));
    function apply(next) {
      try { if (edit(next())) d.close(); }
      catch (error) { d.error.textContent=error.message; }
    }
    if (!card.pit) d.add(button('Send recess to Pit',()=>apply(()=>parkRecess(rows,card))));
    d.add(button('Remove recess',()=>apply(()=>rows.filter(r=>r!==card))));
    d.submit(title,()=>changeRecess(dialog,rows,
      moveRecess(rows,card,Number(at.value),mode?.value==='level',starts,ends,cohorts),edit,teachers,mode?.value==='level',starts,ends));
  } else {
    d.add(el('p','Choose classes. Overlapping lessons move to the Card Pit. When an officer applies the plan, only supervision rules that follow the timetable use the moved breaks. Fixed periods stay in place.'));
    const selected=available.map(name=>{
      const label=el('label',null,'check'), input=el('input');
      input.type='checkbox';
      label.append(input,name);
      d.add(label);
      return {name,input};
    });
    if (selected.length) {
      const from=choose(d,'From period',slots), to=choose(d,'Through period',slots);
      from.onchange=()=>{to.value=from.value;};
      d.submit('Add recess',()=>{
        const classes=selected.filter(s=>s.input.checked).map(s=>s.name);
        changeRecess(dialog,rows,placeRecess(rows,classes,Number(from.value),Number(to.value),count),edit,teachers);
      });
    } else if (!markers.length) d.add(el('p','Add a lesson with a class first.'));
    if (markers.length) {
      d.add(el('h3','Current breaks'));
      for (const r of markers) d.add(button(r.className+(r.pit?' · Card Pit':'')+' · P'+r.periods,()=>{
        d.close();recessDialog(dialog,rows,edit,r,starts,extraClasses,ends,teachers,cohorts);
      }));
      d.add(el('p','Reset returns each class to its first recess time. Overlapping lessons move to the Card Pit.'));
      d.add(button('Reset recesses',()=>{
        try { changeRecess(dialog,rows,resetRecess(rows,count),edit,teachers,false,starts,ends); d.close(); }
        catch (error) { d.error.textContent=error.message; }
      }));
    }
  }
  d.show();
}

export function workspace(host,{dialog,recessEdit,editTools,compare,absences,rows,customClasses,names,view,edit,editCard,starts,ends,grid,bulk,statusOf,cohorts,order}) {
  const board=el('section',null,'stapler-board'), panes=el('div',null,'stapler-panes');
  const tools=el('div',null,'toolbar stapler-selection'), status=el('span');
  const pit=el('div',null,'stapler-bin');
  let selected,dragging;
  const selectedTeacher=new WeakMap();
  const clear=button('Cancel move',()=>select(null));
  const editSelection=button('Edit selected',()=>editCard(selected.card));
  const park=button('Send to Pit',()=>place({axis:'pit'}));
  status.setAttribute('role','status');
  tools.append(status,editSelection,park,clear);
  if (edit) board.append(tools);
  const screen=el('dialog',null,'stapler-screen');
  screen.setAttribute('aria-label','Expanded timetables');
  screen.oncancel=e=>{
    e.preventDefault();
    if (selected) select(null);
    else if (view.pitOnly) togglePit();
    else expand.click();
  };
  const expand=button('Expand grids',()=>{
    view.expanded=!view.expanded;
    syncLayout();
    expand.focus({preventScroll:true});
    if (!view.expanded) board.scrollIntoView({block:'nearest'});
  });
  // Move the controls with the board. Saving and applying stay in the plan.
  const planActions=editTools?.parentNode;
  function syncLayout() {
    board.classList.toggle('expanded',!!view.expanded);
    expand.textContent=view.expanded?'Return to plan':'Expand grids';
    expand.setAttribute('aria-pressed',String(!!view.expanded));
    if (view.expanded) {
      if (editTools) expand.after(editTools);
      host.append(screen);
      screen.append(board);
      screen.showModal();
    } else if (screen.open) {
      if (editTools) planActions.prepend(editTools);
      screen.close();
      host.append(board);
      screen.remove();
    }
  }
  if (!edit) {board.append(tools); status.hidden=true;}
  const focusPit=button('Focus Pit',togglePit);
  function togglePit() {
    view.pitOnly=!view.pitOnly;
    syncPit();
    select(selected);
    if (!view.pitOnly) focusPit.focus();
  }
  function syncPit() {
    board.classList.toggle('pit-only',!!view.pitOnly);
    expand.hidden=!!view.pitOnly;
    focusPit.textContent=view.pitOnly ? 'Show grids' : 'Focus Pit ('+bin.count+')';
    bin.setFocus(!!view.pitOnly);
  }
  tools.append(expand,focusPit);
  const compact=window.matchMedia('(max-width: 700px)').matches;
  let options=tools;
  if (compact) {
    const menu=el('details',null,'stapler-actions');
    options=el('div',null,'toolbar');
    menu.append(el('summary',absences?'Grid and absences':'Grid options'),options);
    tools.append(menu);
    if (absences) menu.open=!!absences.panel.querySelector('.ops-warning-text');
    if (edit) options.append(el('span','Select a card, then a destination. Select Edit selected for lesson details.','hint'));
  }
  if (compare) {
    const toggle=button(compare.label,()=>{
      view.compare=!view.compare;
      compare.draw();
      host.querySelector('[data-compare-start]')?.focus({preventScroll:true});
    });
    toggle.dataset.compareStart='';
    toggle.setAttribute('aria-pressed',String(!!view.compare));
    options.append(toggle);
    if (compare.original && compare.intervals?.inferred)
      options.append(el('span','Original times unavailable. Using the current school day.','hint'));
    if (compare.original?.unmatched?.length) {
      const outside=el('details',null,'stapler-unmatched');
      outside.append(el('summary','Earlier lessons without matching times ('+compare.original.unmatched.length+')'),
        el('p','These earlier lessons have no identical time slot in this plan.','hint'));
      const list=el('ul');
      for (const text of compare.original.unmatched) list.append(el('li',text));
      outside.append(list);
      options.append(outside);
    }
    if (compare.original) options.append(el('span',compare.original.unmatched?.length ?
      'Earlier periods replaced · '+compare.original.count : compare.original.count ?
      'Earlier periods shown · '+compare.original.count : 'No earlier periods replaced.','hint'));
  }
  if (absences) options.append(absences.panel);
  board.append(panes,pit);
  host.append(board);
  syncLayout();
  function markSelection(b) {
    b.setAttribute('aria-pressed',String(!!selected && b.dataset.card===selected.card.id &&
      selectedTeacher.get(b)===selected.teacher &&
      (selected.card.recess || b.dataset.period===String(selected.from))));
  }
  function select(value) {
    selected=value;
    board.classList.toggle('placing',!!value);
    board.classList.toggle('from-pit',!!value?.card.pit);
    for (const b of board.querySelectorAll('[data-card]')) markSelection(b);
    for (const cell of board.querySelectorAll('[data-target]')) {
      cell.tabIndex=value && (cell===pit || cell.querySelector('[aria-pressed=true]') ||
        cell.hasAttribute('data-grid-entry')) ? 0 : -1;
    }
    editSelection.hidden=clear.hidden=!value;
    park.hidden=!value || value.card.pit || (value.card.recess && view.cohort);
    status.hidden=!edit || (compact && !value);
    const team=value?.card.teachers.map(id=>names.get(id)).filter(Boolean) || [];
    status.textContent=value ? [value.card.subject,value.card.className,value.from!=null && 'P'+value.from,
      team.length>1 ? 'Team · '+team.join(', ') : team[0],
      team.length>1 && value.teacher && 'Changing teacher replaces '+names.get(value.teacher)+' only.',
      team.length>1 && 'Moving time or parking moves the whole team.',
      view.pitOnly ? 'Select Show grids to choose a destination.' : 'Choose a destination. Escape cancels.'].filter(Boolean).join(' · ') :
      view.pitOnly ? 'Select a card to place it. Double click to edit.' :
      'Drag a card or select it and choose a cell. Double click to edit.';
  }
  function place(target) {
    if (!selected) return;
    const {card,from,teacher}=selected;
    if (target.axis==='pit' && card.pit) return select(null);
    try {
      if (card.recess) {
        if (target.axis==='pit' && view.cohort) throw Error('Choose Move one class to park a break.');
        if (target.axis!=='class' && target.axis!=='pit') throw Error('Move recess within its own class row.');
        const next=target.axis==='pit' ? parkRecess(rows,card) :
          moveRecess(rows,card,target.period,view.cohort,starts,ends,{...cohorts,from,key:target.key});
        changeRecess(dialog,rows,next,recessEdit,names,view.cohort,starts,ends);
        return select(null);
      }
      const next=moveCard(rows,card,from,teacher,{...target,count:planCount(starts)});
      if (next===rows) return select(null);
      if (!edit(next)) throw Error('Refresh before editing.');
    } catch(error) {
      status.textContent=error.message;
    }
  }
  function destination(cell,target) {
    if (!edit) return;
    cell.dataset.target=target.axis;
    // An earlier class may appear only in the comparison. The first
    // editable row on each page must still be reachable from the Pit.
    if (cell.cellIndex===1 && !cell.closest('tbody').querySelector('[data-grid-entry]'))
      cell.dataset.gridEntry='';
    cell.tabIndex=selected && cell.hasAttribute('data-grid-entry') ? 0 : -1;
    // A lesson may fill the entire destination. A selected recess can
    // displace it, so handle this click before the lesson selects itself.
    if (target.axis==='class') cell.addEventListener('click',e=>{
      const card=e.target.closest('[data-card]');
      if (!selected?.card.recess || !card) return;
      if (card.dataset.card===selected.card.id && target.period===selected.from) return;
      e.stopPropagation();
      place(target);
    },true);
    cell.addEventListener('click',e=>{if (e.target===cell) place(target);});
    cell.addEventListener('keydown',e=>{
      if (!selected) return;
      if (e.target===cell && ['Enter',' '].includes(e.key)) {e.preventDefault();place(target);return;}
      if (target.axis==='pit') return;
      const delta={ArrowLeft:[0,-1],ArrowRight:[0,1],ArrowUp:[-1,0],ArrowDown:[1,0]}[e.key];
      if (!delta) return;
      e.preventDefault();
      const row=cell.parentElement;
      const rows=row.parentElement.rows;
      let index=row.sectionRowIndex+delta[0];
      const column=cell.cellIndex+delta[1];
      while (delta[0] && rows[index] && !rows[index].cells[column]?.dataset.target) index+=delta[0];
      const next=rows[index]?.cells[column];
      if (next?.dataset.target) {
        cell.tabIndex=-1;
        next.tabIndex=0;
        next.focus();
      }
    });
    cell.ondragover=e=>{
      if (!dragging) return;
      e.preventDefault();
      e.dataTransfer.dropEffect='move';
      cell.classList.add('drop-here');
    };
    cell.ondragleave=()=>cell.classList.remove('drop-here');
    cell.ondrop=e=>{
      e.preventDefault();
      cell.classList.remove('drop-here');
      if (!dragging) return;
      select(dragging);
      dragging=null;
      place(target);
    };
  }
  function bind(b,card,from=null,teacher=null) {
    if (!edit) return;
    const value={card,from,teacher};
    selectedTeacher.set(b,teacher);
    b.dataset.card=card.id;
    b.dataset.period=String(from);
    b.draggable=true;
    markSelection(b);
    b.onclick=()=>{
      if (selected?.card===card && selected.from===from && selected.teacher===teacher) editCard(card);
      else select(value);
    };

    b.ondragstart=e=>{
      // Opening the selection toolbar here can move the grid out from
      // under the pointer. Keep the source stable until a cell accepts it.
      dragging=value;
      e.dataTransfer.setData('text/plain','STAPLER');
      e.dataTransfer.effectAllowed='move';
    };
    b.ondragend=()=>{
      dragging=null;
      for (const cell of board.querySelectorAll('.drop-here')) cell.classList.remove('drop-here');
    };
  }
  board.onkeydown=e=>{
    if (view.expanded || e.key!=='Escape' || (e.target.type==='search' && e.target.value)) return;
    if (selected) select(null);
    else if (view.pitOnly) togglePit();
  };
  if (edit && rows.some(r=>r.recess)) {
    const mode=el('select');
    mode.setAttribute('aria-label','Recess movement');
    mode.add(new Option('Move one class','single'));
    mode.add(new Option('Move level together','level'));
    mode.value=view.cohort?'level':'single';
    mode.onchange=()=>{view.cohort=mode.value==='level'; select(null);};
    tools.append(mode);
  }
  const both=view.tab==='Both';
  if (both) panes.classList.add('both');
  for (const tab of both ? ['Teachers','Classes'] : [view.tab]) {
    const pane=el('div',null,'stapler-pane');
    panes.append(pane);
    const filter=view[tab]??={tab,query:'',offset:0,top:0};
    grid(pane,rows,names,filter,edit?editCard:null,starts,{order,bind,ends,bulk,status:statusOf,original:compare?.original,absences,customClasses,destination,scroll(box){
      box.scrollLeft=view.left || 0;
      box.scrollTop=filter.top;
      box.addEventListener('scroll',()=>{
        filter.top=box.scrollTop;
        if (box.scrollLeft===view.left) return;
        view.left=box.scrollLeft;
        for (const other of panes.querySelectorAll('.table-scroll')) if (other!==box) other.scrollLeft=view.left;
      });
    }});
    if (both && tab==='Teachers') divider(panes,view);
  }
  const bin=cardPit(pit,rows,names,editCard,edit,bind,view,customClasses);
  focusPit.hidden=!bin.count;
  if (!bin.count) view.pitOnly=false;
  syncPit();
  heightControl(board,panes,view);
  destination(pit,{axis:'pit'});
  pit.setAttribute('aria-label','Card Pit');
  select(null);
}
function divider(panes,view) {
  const bar=el('div',null,'stapler-divider');
  bar.tabIndex=0;
  bar.setAttribute('role','separator');
  bar.setAttribute('aria-label','Resize teacher and class grids');
  bar.title='Drag left or right to scroll both timetables. Drag up or down to resize them.';
  bar.setAttribute('aria-valuemin','25');
  bar.setAttribute('aria-valuemax','75');
  panes.append(bar);
  function resize(value) {
    view.ratio=Math.round(Math.max(25,Math.min(75,value)));
    bar.setAttribute('aria-valuenow',view.ratio);
    panes.style.gridTemplateRows='minmax(0,'+view.ratio+'fr) 18px minmax(0,'+(100-view.ratio)+'fr)';
  }
  resize(view.ratio??50);
  bar.onpointerdown=e=>{
    if (e.button!==0 || !e.isPrimary) return;
    bar.setPointerCapture(e.pointerId);
    const ratio=view.ratio, left=panes.querySelector('.table-scroll').scrollLeft;
    const height=panes.clientHeight-bar.clientHeight;
    let axis;
    bar.onpointermove=move=>{
      if (!bar.hasPointerCapture(move.pointerId)) return;
      const dx=move.clientX-e.clientX, dy=move.clientY-e.clientY;
      if (!axis && Math.max(Math.abs(dx),Math.abs(dy))>5)
        axis=Math.abs(dx)>Math.abs(dy) ? 'x' : 'y';
      if (axis==='x') {
        for (const box of panes.querySelectorAll('.table-scroll')) box.scrollLeft=left-dx;
      } else if (axis==='y') resize(ratio+dy*100/height);
    };
  };
  bar.onlostpointercapture=()=>{bar.onpointermove=null;};
  bar.onkeydown=e=>{
    if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    if (['ArrowUp','ArrowDown'].includes(e.key)) resize(view.ratio+(e.key==='ArrowUp'?-5:5));
    else panes.querySelector('.table-scroll').scrollLeft+=e.key==='ArrowLeft'?-110:110;
  };
}

function heightControl(board,panes,view) {
  const bar=el('div',null,'stapler-divider stapler-size');
  bar.tabIndex=0;
  bar.setAttribute('role','separator');
  bar.setAttribute('aria-label','Resize planner height');
  bar.setAttribute('aria-valuemin','460');
  bar.setAttribute('aria-valuemax','3000');
  bar.title='Drag or use the up and down arrows to resize the planner.';
  board.append(bar);
  function resize(height) {
    view.height=Math.max(460,Math.min(3000,Math.round(height)));
    board.classList.add('resized');
    board.style.setProperty('--planner-height',view.height+'px');
    bar.setAttribute('aria-valuenow',view.height);
  }
  if (view.height) resize(view.height);
  else bar.setAttribute('aria-valuenow',panes.offsetHeight);
  bar.onkeydown=e=>{
    if (e.key!=='ArrowUp' && e.key!=='ArrowDown') return;
    e.preventDefault();
    resize(panes.offsetHeight+(e.key==='ArrowDown'?100:-100));
    bar.scrollIntoView({block:'nearest'});
  };
  bar.onpointerdown=e=>{
    if (e.button!==0 || !e.isPrimary) return;
    bar.setPointerCapture(e.pointerId);
    const start=panes.offsetHeight-e.pageY;
    bar.onpointermove=move=>{
      if (bar.hasPointerCapture(move.pointerId)) resize(start+move.pageY);
    };
  };
  bar.onlostpointercapture=()=>{bar.onpointermove=null;};
}
