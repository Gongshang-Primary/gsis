import { installTableScroll } from './table.js';
import { button, el } from './ui.js';
import { pick } from './suite-calendar-ui.js';
import { enhanceStaffSelect } from './staff-picker.js';
import { periods } from './roster-periods.js';
import { periodTime } from './roster-period-time.js';

// Show the whole configured day, including gaps before and after lessons.
// A longer imported timetable can still have periods beyond P16.
export function availabilityPeriods(day, starts) {
  let last = 16;
  for (const p of Object.keys(starts || {})) if (+p < 40 && Number.isInteger(+p)) last = Math.max(last,+p);
  for (const lesson of day.lessons) last = Math.max(last,periods(lesson.periods).at(-1) ?? 0);
  for (const person of day.staff) last = Math.max(last,periods(person.available).at(-1) ?? 0);
  return Array.from({length:last+1},(_,p)=>p);
}

const selections = new WeakMap();
function teacherSelection(ui, day, resetLabel, show, ctx, editor) {
  const names = new Map(day.staff.map(s => [s.id, s.name]));
  // Never transfer a selection to another person using a recycled alias.
  const previous = selections.get(ctx);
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
    if (ctx) selections.set(ctx,{editor,entries:[...selected].map(id=>[id,names.get(id)])});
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

export function availability(ui, day, cap, options={}) {
  const {ctx} = options;
  const stale = freshness(ui,options,true,()=>draw());
  const draw = teacherSelection(ui, day, 'All teachers', (selected,names) => {
    if (!activeDay(day)) return ui.showContent(el('p','No verified school timetable for this date.','hint'));
    if (stale()) return ui.showContent(el('p','Refresh to check relief eligibility.','hint'));
    const rows = cap.periods.map(p => {
      const available = new Set(p.green);
      return {
        id: p.period,
        period: 'P'+p.period,
        time: periodTime(p.period,ctx?.periodStarts).join(' to '),
        count: available.size,
        names: p.green.map(x => names.get(x)).join(', '),
        blocked: Object.entries(p.exclusions).map(([k, n]) => k + ' × ' + n).join(', '),
        together: selected.every(id => available.has(id)) ? 'Yes' : 'No',
      };
    });
    ui.render('Capacity', rows, [
      ['period', 'Period'], ['time','Time'],
      ...(selected.length ? [['together', 'All selected eligible']] : []),
      ['count', 'Available'], ['names', 'Eligible teachers'], ['blocked', 'Exclusions'],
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
  const draw = teacherSelection(ui,day,'Clear selection',(ids,names)=>{
    const full = editor && activeDay(day) && !stale();
    hint.textContent = full ?
      'Roster snapshot. Checks lessons, working periods, absences, relief and pending arrangements. Check relief eligibility separately.' :
      (editor ? 'Saved lessons only. ' : 'Published lessons only. ') +
      'A timetable gap does not confirm availability. Check with the teacher.';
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
      label.append(el('small',periodTime(p,ctx?.periodStarts).join(' to ')));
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
