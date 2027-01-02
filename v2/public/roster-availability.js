import { installTableScroll } from './table.js';
import { button, el } from './ui.js';
import { pick } from './suite-calendar-ui.js';
import { enhanceStaffSelect } from './staff-picker.js';
import { periods, availabilityPeriods } from './roster-periods.js';
import { periodTimeText } from './roster-period-time.js';
export { availabilityPeriods };

const selections = new WeakMap(), reliefSelections = new WeakMap();
const dayLabel=new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Singapore'});
function timetableSource(day,ctx,editor) {
  const source=ctx?.offline ? 'Offline timetable' : editor ? 'Working timetable' :
    ctx?.appliedVersion ? 'Applied suspended timetable · v'+ctx.appliedVersion :
    ctx?.baselineTimetable ? 'Baseline timetable' : 'Published timetable';
  return [source,dayLabel.format(new Date(day.date)),day.staplerDate===day.date && 'Applied STAPLER'].filter(Boolean).join(' · ');
}

// These are totals for the whole team. One teacher can fail more than
// one check. Do not associate an exclusion with an individual teacher.
const exclusionLabels={
  inactive:'Inactive', 'not-eligible-EO':'Staff eligibility', 'no-timetable':'No baseline',
  'quota-unverified':'R unverified', 'quota-exhausted':'Insufficient R',
  unavailable:'Busy or outside working periods', absent:'Absent', 'peer-reserved':'Pending arrangement',
  'employment-period':'Employment restriction', started:'Period started', exempt:'Exempt',
  'daily-total':'Daily workload limit', 'daily-relief':'Daily relief limit', consecutive:'Consecutive period limit',
  'employment-cap-unverified':'Weekly cap unverified', 'employment-cap':'Weekly cap',
};
function teacherSelection(ui, day, resetLabel, show, ctx, editor) {
  const names = new Map(day.staff.map(s => [s.id, s.name]));
  // Never transfer a selection to another person using a recycled alias.
  const store=editor ? reliefSelections : selections;
  const previous = store.get(ctx?.selectionOwner || ctx);
  const selected = new Set(previous?.editor===editor ?
    previous.entries.filter(([id,name])=>names.get(id)===name).map(([id])=>id) : []);
  const list = el('div', null, 'teacher-chips');
  const picker = pick('Check teachers together',
    [['', 'Choose teachers…'], ...names], '', id => {
      if (names.has(id)) selected.add(id);
      picker.value = '';
      draw();
    });
  enhanceStaffSelect(picker);
  const reset = button(resetLabel, () => { selected.clear(); draw(); });
  ui.tools.append(picker, reset);
  ui.tools.after(list);
  function draw() {
    reset.disabled = !selected.size;
    list.replaceChildren(...[...selected].map(id => {
      const chip = button(names.get(id) + ' ×', () => {
        selected.delete(id);
        draw();
      }, 'teacher-chip');
      chip.setAttribute('aria-label', 'Remove ' + names.get(id));
      return chip;
    }));
    if (ctx) store.set(ctx.selectionOwner || ctx,{editor,entries:[...selected].map(id=>[id,names.get(id)])});
    show([...selected],names);
  }
  draw();
  return draw;
}

// A closure, an unverified date or a completely suspended timetable cannot
// establish a working school day.
function activeDay(day) {
  return day.schoolDay!==false && day.verified!==false && day.lessons.some(lesson=>!lesson.suspended);
}

// Use the same active staff and balances as the allocator. A blank R is
// different from zero, and a blank working day may be intentional.
function reliefInputs(cap,{snapshot,go},day) {
  if (!snapshot) return;
  const balances=new Map(cap.balances.map(row=>[row.staffId,row.remainingR]));
  const staff=snapshot.staff.filter(p=>p.hasBaseline && balances.has(p.staffId));
  const offDuty=new Set(day.staff.filter(p=>day.date && p.approvedFor===day.date && !p.available).map(p=>p.id));
  const defaults=new Set(day.reliefDefaults?.map(row=>row.id));
  const regular=day.staff.filter(p=>!p.available && defaults.has(p.id) && balances.has(p.id)).length;
  const unlisted=staff.filter(p=>!p.available.length && !offDuty.has(p.staffId) && !defaults.has(p.staffId)).length;
  const unverified=staff.filter(p=>balances.get(p.staffId)===null).length;
  if (!unlisted && !unverified && !regular) return;
  const panel=el('section',null,'card');
  panel.setAttribute('aria-label','Relief inputs');
  panel.append(el('h3','Relief inputs'));
  if (regular) panel.append(el('p','Policy default · '+regular+' of '+staff.length+
    '. Timetable gaps are checked against absences, commitments, R and workload limits.'));
  const actions=el('div',null,'toolbar');
  for (const [count,label,action,target] of [
    [unlisted,'No working periods listed','Review staff periods','Staff'],
    [unverified,'Weekly R unverified','Review relief calculations','Relief calculations'],
  ]) {
    if (!count) continue;
    panel.append(el('p',label+' · '+count+' of '+staff.length));
    if (go) actions.append(button(action,()=>go(target)));
  }
  panel.append(el('p','Counts cover active baseline staff and can overlap. A lesson gap does not set working periods. Applying R does not change them.','hint'),actions);
  return panel;
}

export function availability(ui, day, cap, options={}) {
  const {ctx} = options;
  const source=el('p',null,'hint');
  const common=el('p',null,'common-label');
  const inputs=reliefInputs(cap,options,day);
  common.setAttribute('role','status');
  ui.tools.after(source,common);
  if (inputs) source.after(inputs);
  const stale = freshness(ui,options,true,()=>draw());
  const draw = teacherSelection(ui, day, 'All teachers', (selected,names) => {
    source.hidden=common.hidden=true;
    if (inputs) inputs.hidden=true;
    common.textContent='';
    if (!activeDay(day)) return ui.showContent(el('p','No verified school timetable for this date.','hint'));
    if (stale()) return ui.showContent(el('p','Refresh to check relief eligibility.','hint'));
    source.hidden=false;
    if (inputs) inputs.hidden=false;
    source.replaceChildren(el('strong',timetableSource(day,ctx,true)),
      ' · Relief eligibility includes workload limits. Choose Find meeting time to check timetable gaps.');
    const rows = cap.periods.map(p => {
      const available = new Set(p.green);
      return {
        id: p.period,
        period: 'P'+p.period,
        time: periodTimeText(p.period,ctx?.periodStarts),
        count: available.size,
        names: p.green.map(x => names.get(x)).join(', '),
        blocked: Object.entries(p.exclusions).map(([k, n]) => (exclusionLabels[k] || k) + ' × ' + n).join(', '),
        together: selected.every(id => available.has(id)) ? 'Yes' : 'No',
      };
    });
    if (selected.length) {
      const periods=rows.filter(row=>row.together==='Yes').map(row=>row.period);
      common.hidden=false;
      common.textContent='Eligible together for relief · '+periods.length+' of '+rows.length+' periods'+
        (periods.length && periods.length<rows.length ? ' · '+periods.join(', ') : '');
    }
    ui.render('Capacity', rows, [
      ['period', 'Period'], ['time','Time'],
      ...(selected.length ? [['together', 'All selected eligible']] : []),
      ['count', 'Available'], ['names', 'Eligible teachers'], ['blocked', 'Exclusions across all teachers'],
    ]);
  },ctx,true);
}

// A mode switch is not a fresh roster read. Only a new revision or an
// explicit reload can renew the editor's one minute snapshot.
const checked = new WeakMap();
function freshness(ui, {ctx,refresh}, editor, redraw) {
  if (!ctx || ctx.offline || !refresh) return ()=>false;
  let stamp = checked.get(ctx);
  if (!editor || !stamp || stamp.revision!==ctx.revision || stamp.data!==ctx.data) {
    stamp = {revision:ctx.revision,data:ctx.data,until:Date.now()+60000};
    if (editor) checked.set(ctx,stamp);
  }
  const stale = ()=>stamp.until<=Date.now();
  const notice = el('span',null,'hint');
  notice.setAttribute('role','status');
  const retry = button('Refresh availability',async()=>{
    retry.disabled = true;
    notice.textContent = 'Refreshing availability…';
    try {
      if (editor) {
        if (!await ctx.refreshRoster()) throw Error();
        checked.delete(ctx);
      }
      if (retry.isConnected) refresh();
    } catch {
      if (!retry.isConnected) return;
      stamp.until = 0;
      redraw();
      retry.disabled = false;
      retry.textContent = 'Retry availability';
      notice.textContent = 'Refresh failed. Availability is unconfirmed.';
    }
  });
  ui.tools.append(retry,notice);
  function expire() {
    if (!retry.isConnected || !stale()) return;
    notice.textContent = 'This view may be out of date. Refresh availability.';
    redraw();
  }
  if (stale()) notice.textContent = 'This view may be out of date. Refresh availability.';
  else setTimeout(expire,stamp.until-Date.now()+10);
  return stale;
}

// The staff reader supplies a published lesson projection only. The
// editor supplies schedule(withReports(day)), including free period reports.
function blockedPeriods(day, snapshot, numbers) {
  const blocked = new Map(day.staff.map(p=>[p.id,new Set()]));
  function block(id,slots) {
    for (const p of slots) blocked.get(id)?.add(p);
  }
  for (const lesson of day.lessons) {
    if (!lesson.suspended) for (const id of lesson.teachers) block(id,periods(lesson.periods));
  }
  if (!snapshot) return blocked;
  for (const {id} of day.staff) {
    const person = snapshot.staff.find(p=>p.staffId===id);
    const hoursKnown=person?.available.length || day.staff.find(s=>s.id===id)?.approvedFor===day.date;
    if (hoursKnown) block(id,numbers.filter(p=>!person.available.includes(p)));
  }
  for (const row of snapshot.absences) block(row.staffId,row.periods);
  for (const row of snapshot.assignments) block(row.staffId,[row.period]);
  for (const row of snapshot.peerReservations) if (row.status==='pending') block(row.staffId,row.periods);
  return blocked;
}

// Only a dated original can be compared. Never use a nearby weekday,
// a copied plan or a private draft as the staff baseline.
async function original(day,ctx,editor) {
  if (!editor) return day.baseline;
  if (ctx.user.role==='admin') {
    const result = await ctx.teacherPattern(day.date,undefined,'all');
    return result.active ? result.days.find(row=>row.date===day.date) : null;
  }
  const {day:published} = await ctx.readTimetable(day.date);
  return published?.date===day.date && published.staplerDate===day.date ? published.baseline : null;
}

function baselineComparison(ui, day, ctx, editor, redraw) {
  if (day.staplerDate!==day.date || !ctx || ctx.offline) return ()=>null;
  let baseline;
  const status = el('span',null,'hint');
  status.setAttribute('role','status');
  const compare = button('Compare baseline',async()=>{
    if (baseline) {
      baseline = null;
      compare.textContent = 'Compare baseline';
      redraw();
      return;
    }
    compare.disabled = true;
    status.textContent = 'Checking the baseline…';
    try {
      const source = await original(day,ctx,editor);
      if (!compare.isConnected) return;
      if (source?.date!==day.date) {
        status.textContent = 'No verified baseline for this date.';
        return;
      }
      const blocked = blockedPeriods(source);
      const unique = new Map();
      for (const {name,id} of source.staff) unique.set(name,unique.has(name) ? null : blocked.get(id));
      const current = new Set();
      for (const {name} of day.staff) {
        if (current.has(name)) unique.delete(name);
        current.add(name);
      }
      baseline = unique;
      compare.textContent = 'Hide baseline';
      status.textContent = '';
      redraw();
    } catch {
      status.textContent = 'Could not load the baseline. Try again.';
    } finally { compare.disabled = false; }
  });
  ui.tools.append(compare,status);
  return ()=>baseline;
}

function teacherCell(ids,names) {
  const cell = el('td');
  if (!ids.length) cell.append('None');
  else for (const id of ids) cell.append(el('span',names.get(id),'available-teacher'),' ');
  return cell;
}

function downloadMeeting(date,rows) {
  const cell=text=>{
    const value=String(text);
    return '"'+(/^\s*[=+\-@]/.test(value) ? "'" : '')+value.replaceAll('"','""')+'"';
  };
  const csv=rows.map(row=>row.map(cell).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
  const link=el('a','Download');
  link.href=url;
  link.download='Meeting periods '+date+'.csv';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function meetingAvailability(ui,day,options={}) {
  const {ctx,snapshot,meeting}=options;
  if (!day.lessons.length || !day.staff.length) {
    ui.tools.after(el('p','No timetable for this date.','empty-state'));
    return;
  }
  const numbers=availabilityPeriods(day,ctx?.periodStarts);
  const lessons=blockedPeriods(day);
  const local=snapshot && blockedPeriods(day,snapshot,numbers);
  const people=new Map(day.staff.map(p=>[p.id,p]));
  const summary=el('p',null,'meeting-summary');
  summary.setAttribute('role','status');
  const hint=el('p',null,'hint meeting-source');
  const box=el('div',null,'table-scroll meeting-table');
  const legend=el('div',null,'meeting-legend');
  legend.append(el('span','All free','meeting-all'),el('span','Free','meeting-free'),
    el('span','Gap · check first','meeting-gap'),el('span','Unavailable','meeting-busy'));
  ui.tools.after(hint,legend,summary,box);
  const stale=freshness(ui,options,!!snapshot,()=>draw());
  const comparison=baselineComparison(ui,day,ctx,!!snapshot,()=>draw());
  let rows=[];
  const download=button('Export CSV',()=>{if (!stale()) downloadMeeting(day.date,rows);});
  ui.tools.append(download);
  const draw=teacherSelection(ui,day,'Clear selection',(ids,names)=>{
    const expired=stale();
    const source=timetableSource(day,ctx,!!snapshot);
    const checked=!expired && !!(meeting || (local && activeDay(day)));
    hint.replaceChildren(el('strong',source),' · ',checked ?
      'Blue names have no recorded conflict. A timetable gap does not confirm availability.' :
      (ctx?.appliedVersion ? 'Applied lessons only. ' : ctx?.baselineTimetable ?
        'Baseline lessons only. ' : ctx?.offline ? 'Offline lessons only. ' : 'Published lessons only. ')+
      'A timetable gap does not confirm availability. Check with the teacher.');
    const baseline=comparison();
    const matched=baseline && ids.filter(id=>baseline.get(names.get(id)));
    if (baseline && matched.length!==ids.length) {
      const missing=ids.filter(id=>!baseline.get(names.get(id))).map(id=>names.get(id));
      hint.append(el('strong',' Baseline unavailable for '+missing.join(', ')+'.'));
    }
    const table=el('table',null,'availability-table');
    table.setAttribute('aria-label','Meeting times · '+day.date);
    const header=el('tr'),head=el('thead'),body=el('tbody');
    header.append(el('th','Period'),el('th','Available teachers'));
    if (baseline) header.append(el('th','No baseline lesson'));
    head.append(header);
    rows=[['Date','Timetable','Period','Time','Free','Gap · check first','Unavailable','All free',
      ...(baseline ? ['No baseline lesson'] : [])]];
    const common=[],shared=[];
    const labels=list=>list.map(id=>names.get(id)).join(', ');
    for (const p of numbers) {
      const free=[],unknown=[],busy=[];
      for (const id of ids) {
        const state=checked && meeting?.[id];
        const person=people.get(id);
        if (lessons.get(id).has(p) || state?.busy?.includes(p) || (checked && local?.get(id)?.has(p))) busy.push(id);
        else if (state?.free?.includes(p) || (checked && local && person.available && !ctx?.offline)) free.push(id);
        else unknown.push(id);
      }
      const together=ids.length>0 && free.length===ids.length;
      const gap=ids.length>0 && !busy.length && !together;
      const row=el('tr',null,together?'common-free':gap?'baseline-common-free':'');
      const label=el('th','P'+p),time=periodTimeText(p,ctx?.periodStarts);
      label.scope='row';
      label.append(el('small',time));
      const cell=el('td');
      if (!ids.length) cell.append('None');
      else {
        if (together) common.push('P'+p);
        if (gap) shared.push('P'+p);
        const count=unknown.length && !free.length ? unknown.length+' of '+ids.length+' gaps · check first' :
          free.length+' of '+ids.length+' free';
        cell.append(el('strong',together?'All free · '+count:gap?'Shared lesson gap · check first':count,'meeting-count'));
        for (const id of free) cell.append(el('span',names.get(id),'available-teacher'),' ');
        if (unknown.length) cell.append(el('small','Gap · '+labels(unknown),'meeting-unknown'));
        if (busy.length) cell.append(el('small','Unavailable · '+labels(busy),'meeting-unavailable'));
      }
      row.append(label,cell);
      const usual=matched?.filter(id=>!baseline.get(names.get(id)).has(p));
      if (baseline) row.append(matched.length ? teacherCell(usual,names) : el('td','Unavailable'));
      rows.push([day.date,source,'P'+p,time,labels(free),labels(unknown),labels(busy),together?'Yes':'No',
        ...(baseline ? [matched.length ? labels(usual) : 'Unavailable'] : [])]);
      body.append(row);
    }
    download.disabled=!ids.length || expired;
    summary.textContent=!ids.length ? 'Choose teachers to find common periods for a meeting or lunch.' :
      [checked && (common.length>0 || !shared.length) && 'All free · '+(common.join(', ') || 'None'),
        (shared.length || !checked) && 'Common lesson gaps · '+(shared.join(', ') || 'None')].filter(Boolean).join('  |  ');
    table.append(head,body);
    box.replaceChildren(table);
    installTableScroll(box,table);
  },ctx,!!snapshot);
}
