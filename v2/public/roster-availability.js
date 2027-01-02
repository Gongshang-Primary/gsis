import { installTableScroll } from './table.js';
import { button, el } from './ui.js';
import { pick } from './suite-calendar-ui.js';
import { enhanceStaffSelect } from './staff-picker.js';
import { periods, availabilityPeriods } from './roster-periods.js';
import { periodTimeText } from './roster-period-time.js';
export { availabilityPeriods };

const selections = new WeakMap();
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
  const previous = selections.get(ctx?.selectionOwner || ctx);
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
    if (ctx) selections.set(ctx.selectionOwner || ctx,{editor,entries:[...selected].map(id=>[id,names.get(id)])});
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
  const unlisted=staff.filter(p=>!p.available.length && !offDuty.has(p.staffId)).length;
  const unverified=staff.filter(p=>balances.get(p.staffId)===null).length;
  if (!unlisted && !unverified) return;
  const panel=el('section',null,'card');
  panel.setAttribute('aria-label','Relief inputs');
  panel.append(el('h3','Relief inputs'));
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
    const active = person?.active && person.eo && (person.hasBaseline || person.dailyAdhoc && person.adhocEligible);
    block(id,numbers.filter(p=>!active || !person.available.includes(p)));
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

function teacherCell(ids,names,busy=false) {
  const cell = el('td');
  if (!ids.length) cell.append('None');
  else if (busy) cell.append(el('span',ids.map(id=>names.get(id)).join(', ')));
  else for (const id of ids) cell.append(el('span',names.get(id),'available-teacher'),' ');
  return cell;
}

export function meetingAvailability(ui, day, options={}) {
  const {ctx,snapshot} = options;
  const editor = !!snapshot;
  if (!day.lessons.length || !day.staff.length) {
    ui.tools.after(el('p','No timetable for this date.','empty-state'));
    return;
  }
  const numbers = availabilityPeriods(day,ctx?.periodStarts);
  const lessons = blockedPeriods(day);
  const blocked = editor ? blockedPeriods(day,snapshot,numbers) : lessons;
  const summary = el('p',null,'common-label');
  summary.setAttribute('role','status');
  const box = el('div',null,'table-scroll'), hint = el('p',null,'hint');
  ui.tools.after(hint,summary,box);
  const stale = freshness(ui,options,editor,()=>draw());
  const comparison = baselineComparison(ui,day,ctx,editor,()=>draw());
  let lessonsOnly=false;
  const scope=button('Show lesson gaps only',()=>{
    lessonsOnly=!lessonsOnly;
    draw();
  });
  if (editor) ui.tools.append(scope);
  const draw = teacherSelection(ui,day,'Clear selection',(ids,names)=>{
    const current=editor && activeDay(day) && !stale();
    scope.hidden=!current;
    scope.textContent=lessonsOnly?'Check all conflicts':'Show lesson gaps only';
    const full = current && !lessonsOnly;
    hint.replaceChildren(el('strong',timetableSource(day,ctx,editor)), ' · ', full ?
      'Roster snapshot. Checks lessons, working periods, absences, relief and pending arrangements. Check relief eligibility separately.' :
      (editor ? 'Saved lessons only. Working periods, absences, relief and pending arrangements are excluded. ' :
        ctx?.appliedVersion ? 'Applied lessons only. ' : ctx?.baselineTimetable ?
          'Baseline lessons only. ' : 'Published lessons only. ') +
      'A timetable gap does not confirm availability. Check with the teacher.');
    box.replaceChildren();
    if (!ids.length) {
      summary.textContent = 'Choose teachers to compare their periods.';
      return;
    }
    const table = el('table',null,'availability-table');
    table.setAttribute('aria-label','Meeting times · '+day.date);
    const header = el('tr'), head = el('thead'), body = el('tbody');
    const baseline = comparison();
    header.append(el('th','Period and time'),el('th',full?'No recorded conflict':'No lesson shown'),
      el('th',full?'Busy or unavailable':'Lesson shown'));
    if (baseline) header.append(el('th','No baseline lesson'));
    head.append(header);
    const busy = full ? blocked : lessons;
    const common = [];
    const matched = baseline && ids.filter(id=>baseline.get(names.get(id)));
    if (baseline && matched.length!==ids.length) {
      const missing = ids.filter(id=>!baseline.get(names.get(id))).map(id=>names.get(id));
      hint.append(el('strong',' Baseline unavailable for '+missing.join(', ')+'.'));
    }
    for (const p of numbers) {
      const gaps = ids.filter(id=>!busy.get(id).has(p));
      const together = gaps.length===ids.length;
      const row = el('tr',null,together ? full?'common-free':'baseline-common-free' : '');
      const label = el('th','P'+p);
      label.scope = 'row';
      label.append(el('small',periodTimeText(p,ctx?.periodStarts)));
      const cell = teacherCell(gaps,names);
      if (together) {
        common.push('P'+p);
        cell.append(el('strong',full?'No recorded conflict for all':'Shared lesson gap','common-label'));
      }
      row.append(label,cell,teacherCell(ids.filter(id=>busy.get(id).has(p)),names,true));
      if (baseline) row.append(matched.length ?
        teacherCell(matched.filter(id=>!baseline.get(names.get(id)).has(p)),names) : el('td','Unavailable'));
      body.append(row);
    }
    summary.textContent = (full?'No recorded conflict for all':'Common lesson gaps')+' · '+
      (common.join(', ') || 'None');
    table.append(head,body);
    box.append(table);
    installTableScroll(box,table);
  },ctx,editor);
}
