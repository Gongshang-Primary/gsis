import {subjectDecision} from './roster-subjects.js';
import { peerHolds } from './roster-peer-clock.js';
import { installTableScroll } from './table.js';
import { enhanceStaffSelect } from './staff-picker.js';
import { pick } from './suite-calendar-ui.js';
import { button, el, modal } from './ui.js';
import { cellEditor } from './roster-cell-editor.js';
import { manualRanks,loadText,warningText } from './roster-manual-ranks.js';
import { periods, combinableLesson,includeWeeklyDuties } from './suite-roster-policy.js';
import { inspectCapacity, resolveLayer, manualLoad } from './suite-roster-engine.js';
import { reliefTeacher } from './roster-confirm.js';

import { coverage } from './roster-cover-summary.js';

// A single shared assignment can appear under several teachers. Keep its original
// identity so that the all-teachers sheet and its totals count it only once.
function indexTeachers(day, schedule, rows) {
  const teachers = new Map();
  for (const { staffId, periods, reportOnly } of schedule.absences) {
    if (reportOnly) continue;
    if (!teachers.has(staffId))
      teachers.set(staffId, { periods: new Set(), rows: [] });
    const entry = teachers.get(staffId);
    for (const p of periods) entry.periods.add(p);
  }
  // A teacher may have separate absence entries for lessons and free periods.
  // Keep all periods on one card when at least one matches today's timetable.
  for (const [id, entry] of teachers) {
    const teacher = reliefTeacher(day, id, [...entry.periods]);
    if (teacher) entry.name = teacher.name;
    else teachers.delete(id);
  }
  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const demand of schedule.demands) {
    if (demand.retainedOnly) continue;
    if (!demand.absentStaffIds.length) {
      const key = 'recess:' + demand.classId;
      if (!teachers.has(key)) teachers.set(key, {name: (demand.recessGroup || 'Recess') + ' · ' + demand.classId, periods: new Set(), rows: []});
      teachers.get(key).periods.add(demand.period);
      teachers.get(key).rows.push(byId.get(demand.id));
    }
    for (const id of demand.absentStaffIds) teachers.get(id)?.rows.push(byId.get(demand.id));
  }
  return teachers;
}

function periodRange(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const labels = [];
  for (let i = 0; i < sorted.length; i++) {
    const first = sorted[i];
    while (sorted[i + 1] === sorted[i] + 1) i++;
    labels.push('P' + first + (first === sorted[i] ? '' : '–' + sorted[i]));
  }
  return labels.join(', ');
}

function timetable(day, schedule) {
  const byId = new Map(
    day.staff.map((p) => [p.id, { ...p, lessons: new Map(), relief: new Map(), absent: new Set() }]),
  );
  for(const p of schedule.staff) byId.get(p.staffId).eligiblePeriods=p.available;
  const times = new Set();
  for (const lesson of day.lessons) {
    for (const p of periods(lesson.periods)) {
      times.add(p);
      for (const id of lesson.teachers) {
        const slots = byId.get(id).lessons;
        if (!slots.has(p) || !lesson.suspended) slots.set(p, lesson);
      }
    }
  }
  for (const a of schedule.absences)
    for (const p of a.periods) {
      times.add(p);
      byId.get(a.staffId).absent.add(p);
    }
  for (const d of schedule.demands) times.add(d.period);
  for (const a of schedule.assignments) byId.get(a.staffId).relief.set(a.period, a);
  return { byId, times: [...times].sort((a, b) => a - b) };
}

function lessonText(parent, lesson) {
  if (!lesson) return;
  const lines = [lesson.subject, lesson.className || lesson.classId, lesson.venue || lesson.venueId];
  parent.title = lines.filter(Boolean).join(' · ');
  lines.forEach((text, i) => parent.append(el('span', text || '\u00a0', i === 0 ? 'subject' : '')));
}

function decision(row, staff, assign, action, label, note) {
  const dialog = modal(label + ' · P' + row.period);
  dialog.add(el('p', [row.className, row.subject, staff?.name].filter(Boolean).join(' · ')), el('p', note));
  const reason = dialog.field('Reason visible to staff');
  reason.maxLength = 250;
  reason.required = true;
  reason.placeholder = 'Omit personal details';
  dialog.submit(label, () => assign(row, staff?.id, reason.value.trim(), action));
  dialog.show();
}

function confirmCover(row, staff, assign) {
  const dialog = modal(staff ? 'Assign ' + staff.name + '?' : 'Clear assignment?');
  dialog.add(
    el(
      'p',
      ['P' + row.period, row.className, row.subject, row.venue, row.absent].filter(Boolean).join(' · '),
    ),
  );
  if (row.cover) dialog.add(el('p', 'Current cover: ' + row.cover + ' · ' + row.origin));
  const reason = dialog.field('Reason visible to staff (optional)');
  reason.maxLength = 250;
  reason.placeholder = 'No personal or absence details';
  dialog.submit(staff ? 'Assign' : 'Clear', () => assign(row, staff?.id, reason.value.trim()));
  dialog.show();
}

function candidateStrip(person,times) {
  const slots = el('div', null, 'ops-candidate-day');
  slots.style.setProperty('--ops-periods', times.length);
  for (const p of times) {
    const slot = el('div', null, 'ops-candidate-period');
    slot.append(el('b', p));
    if (person.absent.has(p)) {
      slot.classList.add('absent');
      slot.append(el('span', 'Absent', 'ops-cell-absence'));
    }
    const lesson = person.relief.get(p) || person.lessons.get(p);
    lessonText(slot, lesson);
    if (person.relief.has(p)) slot.append(el('small', 'Relief'));
    else if (lesson?.suspended) slot.append(el('small', 'Suspended'));
    slots.append(slot);
  }
  return slots;
}

function candidateCard(person, row, times, balance, tier, eligible, assign, rank) {
  const card = el('article', null, 'ops-work-card');
  const head = el('div', null, 'ops-work-head');
  const count = [...person.lessons].filter(([p, l]) => !l.suspended && !person.absent.has(p)).length;
  const relief = person.relief.size;
  head.append(
    el('span', tier, 'ops-tier-badge'),
    el('strong', person.name),
    el(
      'span',
      rank ? 'Before · '+loadText(rank.before,rank.daily) : count +
        relief +
        ' periods today · ' +
        relief +
        ' relief assigned · R left ' +
        (balance?.remainingR ?? 'N/A'),
      'ops-work-stats',
    ),
  );
  if (rank) {
    const warning=warningText(rank.after);
    const forecast=rank.unavailable ? rank.why :
      [rank.why,'After choice',loadText(rank.after,rank.daily),warning].filter(Boolean).join(' · ');
    head.append(el('span',forecast,rank.unavailable?'ops-blocked':warning?'ops-limit':'ops-forecast'));
  }
  // The dated model owns each teacher's lesson strip. On a period switch
  // move only the action and target highlight. A receipt replaces the model.
  const slots=rank ? (person.strip ??= candidateStrip(person,times)) : candidateStrip(person,times);
  const previous=slots.querySelector('.target');
  if (previous) {
    previous.classList.remove('target');
    previous.querySelector('button')?.remove();
  }
  const p=row.period,slot=slots.children[times.indexOf(p)];
  const lesson=person.relief.get(p) || person.lessons.get(p);
  slot.classList.add('target');
  const action = button(
    eligible ? 'Assign' : 'Unavailable',
    () => confirmCover(row, person, assign),
    'ops-assign-button',
  );
  const combine = rank ? rank.combine : !eligible && lesson && !lesson.suspended && !person.absent.has(p) &&
    !person.relief.has(p) && person.eligiblePeriods.includes(p) &&
    combinableLesson(lesson);
  if (combine) {
    action.textContent = 'Combine';
    action.onclick = () => decision(row, person, assign, 'combine', 'Combine',
      'Teach both together with ' + (lesson.className || lesson.subject) + '. No extra relief period is charged.');
  }
  if (rank) {
    const choice=row.origin==='peer'?'replacePeer':combine?'combine':'assign';
    if (choice==='replacePeer' && eligible) action.textContent='Review';
    if (!rank.unavailable) action.dataset.pick=choice+':'+person.id;
    action.onclick=()=>assign.direct(row,choice,person,rank);
  }
  action.disabled = !eligible && !combine;
  action.setAttribute('aria-label', action.textContent + ' ' + person.name + ' for P' + p);
  slot.append(action);
  card.append(head, slots);
  if (!rank) installTableScroll(card, slots, null);
  return card;
}

function candidates(day, schedule, model, row, assign) {
  const panel = el('section', null, 'ops-assign-panel');
  const header = el('div', null, 'ops-assign-heading');
  const label = el('label', 'Find a teacher');
  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Search teachers…';
  label.append(search);
  const choice=row.origin==='peer'?'replacePeer':'assign';
  header.append(el('h3', (choice==='replacePeer'?'Review replacement · P':'Assign Teacher · P') + row.period), label);
  const list = el('div', null, 'ops-candidate-scroll');
  const grid=assign.direct ? el('div',null,'ops-candidate-grid') : list;
  if (grid!==list) {
    list.classList.add('shared-periods');
    grid.style.setProperty('--ops-periods',model.times.length);
    list.append(grid);
  }
  const quick = el('div', null, 'ops-top-candidates');
  const picks = el('div');
  quick.append(el('strong', assign.direct?'Top available choices':'Available by tier'), picks);
  panel.append(header, quick, list);

  const groups = [];
  function group(title,layer) {
    const section = el('section', null, 'ops-candidate-tier');
    const heading = el('h4', title);
    const count = el('small');
    heading.append(count);
    section.append(heading);
    grid.append(section);
    const entry={ section,count,cards:[],layer,title };
    groups.push(entry);
    return entry;
  }
  if (assign.direct) {
    for (const rank of manualRanks(day,schedule,row.id)) {
      const person=model.byId.get(rank.id);
      const tier=rank.tier ? 'Tier '+rank.tier : 'No tier';
      const title=[tier,tier+' · Check limits','Combine · 0 R','Unavailable'][rank.category];
      const entry=groups.at(-1)?.title===title?groups.at(-1):group(title,rank.category<2?rank.tier:null);
      const card=candidateCard(person,row,model.times,null,tier,rank.category<2,assign,rank);
      entry.section.append(card);
      entry.cards.push({name:person.name.toLowerCase(),card,person,rank});
    }
  } else {
    const capacity=inspectCapacity(
      {...schedule,assignments:schedule.assignments.filter(a=>a.demandId!==row.id)},day.policy,[row.period]);
    const allowed=new Set(capacity.periods[0].green);
    const balances=new Map(capacity.balances.map(b=>[b.staffId,b]));
    const tiers=new Map(day.policy.layers.map(l=>[l.id,[]]));
    tiers.set(null,[]);
    for (const p of schedule.staff) {
      if (!p.eo || p.staffId===row.coverStaffId) continue;
      const layer=allowed.has(p.staffId)?resolveLayer(p,day.policy):null;
      tiers.get(layer).push(model.byId.get(p.staffId));
    }
    for (const [layer,people] of tiers) {
      if (!people.length) continue;
      const title=layer===null?'Unavailable':'Tier '+layer;
      const entry=group(title,layer);
      for (const person of people.sort((a,b)=>a.name.localeCompare(b.name))) {
        const card=candidateCard(person,row,model.times,balances.get(person.id),title,layer!==null,assign);
        entry.section.append(card);
        entry.cards.push({name:person.name.toLowerCase(),card,person});
      }
    }
  }
  const empty = el('p', 'No matching teachers.');
  list.append(empty);
  function filter() {
    const query = search.value.trim().toLowerCase();
    let total = 0;
    picks.replaceChildren();
    for (const { cards, count, section, layer } of groups) {
      let n = 0;
      for (const { name, card, person,rank } of cards) {
        card.hidden = !name.includes(query);
        if (card.hidden) continue;
        n++;
        if (layer !== null && picks.childElementCount < 3) {
          const pick=button(person.name+' · Tier '+layer,()=>rank ?
            assign.direct(row,choice,person,rank) : confirmCover(row,person,assign));
          if (rank) {
            pick.dataset.pick=choice+':'+person.id;
            pick.append(el('small',loadText(rank.after,rank.daily)));
            const warning=warningText(rank.after);
            if (warning) pick.append(el('small',warning,'ops-limit'));
          }
          picks.append(pick);
        }
      }
      section.hidden = !n;
      count.textContent = n + (n === 1 ? ' candidate' : ' candidates');
      total += n;
    }
    quick.hidden = !picks.childElementCount;
    empty.hidden = total > 0;
  }
  // One horizontal viewport keeps every row on the same period, even
  // after rotating a phone or clearing a search with no matches.
  function align() {
    const first=grid.querySelector('.ops-work-card:not([hidden]) .target');
    if (!first || list.scrollWidth<=list.clientWidth) return;
    const slot=first.getBoundingClientRect(),box=list.getBoundingClientRect();
    list.scrollLeft+=slot.left-box.left-(list.clientWidth-slot.width)/2;
  }
  if (assign.direct) {
    installTableScroll(list,grid,null);
    const resize=new ResizeObserver(()=>{
      if (!list.isConnected) return resize.disconnect();
      align();
    });
    resize.observe(list);
    resize.observe(grid);
  }
  search.oninput = () => {
    filter();
    assign.repaint?.();
    list.scrollTop = 0;
    if (assign.direct) align();
  };
  filter();
  return panel;
}

function allocationHistory(date, events, selected) {
  const title = selected ? ['P' + selected.period, selected.className, selected.subject].filter(Boolean).join(' · ') : 'All periods';
  const dialog = modal('Decision history · ' + title, true);
  dialog.add(el('p', date + ' · Editors only. Saved changes appear in revision order. A draft may differ from the published cover.'));
  const ordered = el('ol');
  const undated = el('ul');
  for (const event of events) {
    const rows = selected ? event.rows.filter(r => r.id === selected.id) : event.rows;
    if (selected && !rows.length) continue;
    const item = el('li');
    item.style.overflowWrap = 'anywhere';
    item.append(el('strong',event.heading));
    if (event.reference) item.append(el('div',event.reference,'ops-assignment-provenance'));
    let target = item;
    if (!selected && rows.length > 1) {
      target = el('details');
      target.append(el('summary','Review ' + rows.length + ' periods'));
      item.append(target);
    }
    for (const row of rows) {
      const entry = el('p');
      if (row.lesson) entry.append(el('strong',row.lesson),el('br'));
      entry.append(el('span',row.text));
      if (row.unverified) entry.append(el('small',' Earlier record. Lesson identity was not tracked.'));
      target.append(entry);
    }
    (event.revision == null ? undated : ordered).append(item);
  }
  if (ordered.childElementCount) dialog.add(ordered);
  else dialog.add(el('p','No changes with a verified revision were found.'));
  if (undated.childElementCount) dialog.add(el('h3','Records without verified order'),undated);
  dialog.show();
}

function selectedDetails(row, model, assign, date, trail, rule) {
  const actions = el('div', null, 'ops-period-actions');
  const others = el('section', null, 'ops-coteachers');
  others.append(el('h4', 'Other teachers in the same venue'));
  const chips = el('div');
  if (row.venue)
    for (const p of model.byId.values()) {
      const l = p.lessons.get(row.period);
      if (!l || l.suspended || l.venue !== row.venue || p.absent.has(row.period)) continue;
      const chip = el('span', null, 'ops-coteacher');
      chip.append(el('strong', p.name), el('small', [l.subject, l.className, l.venue].join(' · ')));
      chips.append(chip);
    }
  others.append(chips.childElementCount ? chips : el('p', 'None'));
  const clear = button('Clear assignment', () => confirmCover(row, null, assign));
  clear.dataset.clearAssignment = '';
  clear.disabled = !row.coverStaffId;
  actions.append(others);
  if (rule) actions.append(el('p',subjectDecision(rule)));
  if (rule?.reliefRequired===false && !row.cover && row.origin!=='peer') {
    actions.append(el('small','Automatic allocation skips this lesson. You can still choose a teacher for manual cover.'));
  } else if (assign.direct && row.origin!=='peer') {
    function option(key,label) {
      const control=button(label,()=>assign.direct(row,key));
      control.dataset.pick=key+':';
      actions.append(control);
    }
    if (row.origin!=='Manual blank') option('clear',row.coverStaffId?'Clear assignment':'Hold unassigned');
    if (row.origin!=='No relief') option('skip','No relief needed');
    if (['smc','manual','No relief','Manual blank'].includes(row.origin)) option('resume','Return to auto');
    if (rule?.reliefRequired===false) actions.append(el('small','After clearing this cover, the subject rule still applies.'));
    else actions.append(el('small','Clearing holds this gap open. No relief removes it from demand. Return to auto reopens it for the next run.'));
  } else if (row.origin === 'peer') {
    actions.append(el('span','Agreed peer cover'));
    if (assign.direct) actions.append(el('small','Choose a teacher below to review a replacement for this period only.'));
  }
  else if (row.origin === 'No relief') {
    actions.append(button('Resume cover', () => assign(row, null, '', 'resume')));
  } else {
    actions.append(clear, button('No relief needed', () => decision(row, null, assign, 'skip',
      'No relief needed', 'Automatic runs will leave this period uncovered until you resume cover.')));
    if (row.origin==='Manual blank' || (row.coverStaffId && ['manual','smc'].includes(row.origin)))
      actions.append(button('Return to auto', () => decision(row, null, assign, 'release',
        'Return to auto', 'Remove this choice and let the next run select a teacher.')));
  }
  const info = el('div', null, 'ops-selected-relief');
  info.append(
    el('strong', [row.className, row.subject, row.venue].filter(Boolean).join(' · ')),
    el('span', row.cover ? row.cover + ' · ' + (row.charge === 0 ? 'Combined' : row.origin) : ['No relief','Manual blank'].includes(row.origin) ? row.origin : 'Unassigned'),
  );
  if (row.workload) {
    info.append(el('span',row.workload,'ops-forecast'));
    if (row.warning) info.append(el('strong',row.warning,'ops-limit'));
  }
  if (trail) {
    // Changing a lesson can keep its old slot ID. Earlier decisions remain in
    // Day history but cannot explain the current lesson.
    const boundary = trail.findLastIndex(event => event.rows.some(r => r.id === row.id && r.reset));
    const current = boundary < 0 ? trail : trail.slice(boundary).filter(event => event.revision != null);
    const last = current.findLast(event => !event.publication && event.revision != null &&
      event.rows.some(r => r.id === row.id && !r.unverified && !r.retained && !r.unchanged));
    info.append(
      el('span',last ? 'Latest decision · ' + last.heading : 'No verified decision for this period.', 'ops-assignment-provenance'),
      button('Decision history', () => allocationHistory(date, current, row)),
    );
  }
  const group = document.createDocumentFragment();
  group.append(actions, info);
  return group;
}

export function planner({ ui, day, rows, reportColumns, schedule, state = {}, assign, allocationTrail, live }) {
  const teachers = indexTeachers(day, schedule, rows);
  let counts=coverage(schedule),holds=peerHolds(schedule);
  const deadline=until=>new Date(until+28800000).toISOString().slice(11,16)+' SGT';
  const unfilled=row=>counts.unfilled(row);
  let model=timetable(day,schedule);
  function workload() {
    includeWeeklyDuties(day,schedule,live.counts);
    const loads=new Map();
    for (const row of rows) {
      const id=row.coverStaffId;
      if (!id) {
        delete row.workload;
        delete row.warning;
        continue;
      }
      if (!loads.has(id)) {
        const person=schedule.staff.find(p=>p.staffId===id);
        const load=manualLoad(person,schedule.assignments,day.policy);
        loads.set(id,{workload:loadText(load,person.dailyAdhoc),warning:warningText(load)});
      }
      Object.assign(row,loads.get(id));
    }
  }
  if (live) {
    workload();
    reportColumns.push(['workload','Assigned workload',r=>{
      const content=el('span',r.workload || '');
      if (r.warning) content.append(el('strong',r.warning,'ops-limit'));
      return content;
    },r=>[r.workload,r.warning].filter(Boolean).join(' · ')]);
  }
  if (state.date !== day.date || (state.id !== null && !teachers.has(state.id))) {
    state.id =
      [...teachers].find(([, entry]) => entry.rows.some(unfilled))?.[0] ?? teachers.keys().next().value;
    state.date = day.date;
    state.period = null;
    state.demandId = null;
  }
  const area = el('div', null, 'roster-planner ops-page ops-assign-page');
  ui.tools.append(area);
  const editor=live && cellEditor(live.cells,day.date,live.root,area,refresh);
  if (editor) Object.assign(assign,{direct:editor.pick,repaint:editor.paint});
  const bank = el('section', null, 'ops-absence-bank');
  const heading = el('h3', 'Absent Teachers');
  const all = button('All teachers', () => select(null));
  const summary=el('small');
  function updateSummary() {
    summary.textContent=teachers.size+(teachers.size===1?' entry · ':' entries · ')+
      counts.open+' unfilled '+(counts.open===1?'duty':'duties')+
      (holds.size ? ' · '+holds.size+' awaiting colleague replies' : '');
  }
  updateSummary();
  heading.append(summary);
  const jump = pick(
    'Find absent teacher',
    [['', 'All teachers'], ...Array.from(teachers, ([id, person]) => [id, person.name])],
    state.id ?? '',
    (id) => select(id || null),
  );
  if (teachers.size > 1) {
    jump.style.maxWidth = '100%';
    heading.append(jump);
    enhanceStaffSelect(jump);
  }
  if (teachers.size) heading.append(all);
  // A released lesson can disappear from the grid entirely.
  if (allocationTrail?.length || live) heading.append(button('Day history', () => allocationHistory(day.date, allocationTrail)));
  const cards = el('div', null, 'ops-absence-cards');
  bank.append(heading, cards);
  if (!teachers.size) bank.append(el('p', 'No confirmed absences match this timetable. Check Manage school-wide absences for all reports.'));
  const workspace = el('div');
  area.append(bank, workspace);
  const buttons = new Map();
  function drawCards() {
    cards.replaceChildren();
    buttons.clear();
    for (const [id, teacher] of teachers) {
      const {required:total,open}=counts.tally(teacher.rows);
      const covered=total-open;
      const status = !total
        ? 'complete no-relief'
        : covered === total
          ? 'complete'
          : covered
            ? 'partial'
            : 'unresolved';
      const card = el('article', null, 'ops-absence-card ' + status);
      const b = button('', () => select(id));
      b.dataset.selectAbsence = id;
      const fraction = el('span', String(open), 'ops-absence-fraction');
      fraction.setAttribute('aria-label', open + ' of ' + total + ' required periods unfilled');
      b.append(
        fraction,
        el('strong', teacher.name),
        el('small', periodRange(teacher.periods)),
        el('span', open ? (open===1 ? 'Period unfilled' : 'Periods unfilled') : total ? 'Covered' : 'No Relief', 'ops-absence-state'),
      );
      card.append(b);
      cards.append(card);
      buttons.set(id, b);
    }
  }
  drawCards();
  function refresh(change) {
    const search=workspace.querySelector('input[type=search]');
    const query=search?.value;
    const focused=search && document.activeElement===search;
    const scrollTop=workspace.querySelector('.ops-candidate-scroll')?.scrollTop;
    live.update(change);
    workload();
    counts=coverage(schedule);
    holds=peerHolds(schedule);
    model=timetable(day,schedule);
    updateSummary();
    drawCards();
    show();
    const input=workspace.querySelector('input[type=search]');
    if (input && query) {
      input.value=query;
      input.oninput();
    }
    if (input && focused) input.focus({preventScroll:true});
    if (input && scrollTop) workspace.querySelector('.ops-candidate-scroll').scrollTop=scrollTop;
    editor.paint();
  }
  function select(id,period=null,demandId=null) {
    state.id = id;
    jump.value = id ?? '';
    state.period = period;
    state.demandId = demandId;
    show();
  }
  function show() {
    all.setAttribute('aria-pressed', String(state.id === null));
    for (const [id, b] of buttons) {
      b.setAttribute('aria-pressed', String(id === state.id));
      b.parentElement.classList.toggle('selected', id === state.id);
    }
    workspace.replaceChildren();
    const teacher = teachers.get(state.id);
    if (!teacher) {
      ui.render('Relief', rows, reportColumns);
      editor?.paint();
      return;
    }
    const anchor = el('div', null, 'ops-relief-anchor');
    const {open,required}=counts.tally(teacher.rows);
    const tally=open+' of '+required+' required periods unfilled';
    const reset = button('All periods', () => choose(null));
    anchor.append(
      el('h3', teacher.name),
      el('span', periodRange(teacher.periods) + ' · ' + tally),
      reset,
    );
    const scroll = el('div', null, 'ops-full-day-scroll');
    const strip = el('div', null, 'ops-full-day');
    strip.style.setProperty('--ops-periods', model.times.length);
    scroll.append(strip);
    installTableScroll(scroll, strip, null);
    const detail = el('div');
    workspace.append(anchor, scroll, detail);
    const byPeriod = new Map();
    for (const row of teacher.rows) {
      if (!byPeriod.has(row.period)) byPeriod.set(row.period,[]);
      byPeriod.get(row.period).push(row);
    }
    const choices = new Map();
    for (const p of model.times) {
      const entries=byPeriod.get(p) || [];
      const row=entries.length===1?entries[0]:null;
      const affected = teacher.periods.has(p);
      const cell = button('', () => choose(p), 'ops-day-period' + (affected ? ' affected' : ''));
      cell.disabled = !affected;
      const head = el('span', null, 'ops-day-head');
      head.append(el('b', 'P' + p));
      const lesson = el('span', null, 'ops-day-lesson');
      const topic = model.byId.get(state.id)?.lessons.get(p);
      if (entries.length>1) lesson.append(el('strong',entries.length+' duties'));
      else lessonText(lesson, row || topic);
      const status = entries.length>1 ? entries.filter(unfilled).length+' unfilled' : row
        ? row.cover || (['No relief','Manual blank'].includes(row.origin) ? row.origin : 'Unassigned')
        : topic?.suspended
          ? 'Suspended'
          : affected
            ? 'No cover needed'
            : '';
      const decision = el('span', status, 'ops-day-decision' + (row?.cover ? ' resolved' : ''));
      decision.title = status;
      cell.append(head, lesson, decision);
      if (row?.cover) {
        const source = el('span', row.origin === 'smc' ? 'SMC' : row.origin, 'ops-assignment-source');
        source.dataset.assignmentSource = source.textContent;
        cell.append(source);
        if (row.warning) cell.append(el('small',row.warning,'ops-limit'));
      }
      if (entries.length===1) cell.dataset.dutyCell=row.id;
      for (const r of entries) if (holds.has(r.id))
        cell.append(el('small','Pending · '+deadline(holds.get(r.id)),'ops-limit'));
      if (entries.length>1) {
        for (const entry of entries) {
          const item=el('span',entry.className+' · '+entry.subject+' · '+(entry.cover || entry.origin));
          item.dataset.dutyCell=entry.id;
          cell.append(item);
        }
      }
      strip.append(cell);
      choices.set(p, cell);
    }
    function choose(period,demandId) {
      state.period = teacher.periods.has(period) ? period : null;
      const selected =
        state.period == null
          ? teacher.rows.find(r=>r.id===demandId) || teacher.rows.find(unfilled) || teacher.rows[0]
          : byPeriod.get(state.period)?.find(row=>row.id===demandId) ||
            byPeriod.get(state.period)?.find(unfilled) || byPeriod.get(state.period)?.[0];
      state.demandId=selected?.id;
      const active = state.period ?? selected?.period;
      reset.setAttribute('aria-pressed', String(state.period == null));
      for (const [p, cell] of choices) {
        cell.classList.toggle('selected', p === active);
        cell.setAttribute('aria-pressed', String(p === active));
      }
      detail.replaceChildren();
      const entries=byPeriod.get(active);
      if (entries?.length>1) {
        const lessonChoices=el('div',null,'buttons');
        for (const r of entries) {
          const option=button([r.className,r.subject,r.venue,r.cover || r.origin].filter(Boolean).join(' · '),
            ()=>choose(active,r.id));
          option.dataset.dutyCell=r.id;
          option.setAttribute('aria-pressed',String(r===selected));
          lessonChoices.append(option);
        }
        detail.append(lessonChoices);
      }
      const edit=el('div');
      edit.dataset.editDuty=selected?.id || '';
      detail.append(edit);
      const pending=selected && holds.get(selected.id);
      const locked=live && selected && (pending || live.started.has(selected.period) ||
        schedule.assignments.some(a=>a.demandId===selected.id && a.protected));
      const rule=selected && schedule.demands.find(d=>d.id===selected.id)?.subjectRule;
      if (locked) {
        const info=selectedDetails(selected,model,assign,day.date,allocationTrail,rule);
        info.querySelector('.ops-period-actions').remove();
        edit.append(info,el('p',pending ? 'Awaiting a colleague. Reserved until '+deadline(pending)+'.' :
          'This duty has started or is protected. Review its history before changing the schedule.'));
      }
      if (selected && assign && !locked)
        edit.append(
          selectedDetails(selected, model, assign, day.date, allocationTrail,rule),
          ...(!live && (selected.origin==='peer' || (selected.origin==='No relief' && rule?.reliefRequired!==false))
            ? [] : [candidates(day, schedule, model, selected, assign)]),
        );
      if (!selected) detail.append(el('p', 'No cover needed.'));
      ui.render(
        'Relief',
        state.period == null ? teacher.rows : teacher.rows.filter((r) => r.period === state.period),
        reportColumns,
      );
      // Every candidate has the same timetable grid. Read its geometry once,
      // then bring the target slot into view without moving the page.
      const first = detail.querySelector('.ops-work-card');
      if (first && !live && first.scrollWidth > first.clientWidth) {
        const slot = first.querySelector('.target');
        const offset = slot.offsetLeft - first.offsetLeft - (first.clientWidth - slot.offsetWidth) / 2;
        for (const card of detail.querySelectorAll('.ops-work-card')) card.scrollLeft = offset;
      }
      editor?.paint();
      const target = choices.get(active);
      if (target)
        scroll.scrollLeft =
          target.offsetLeft - strip.offsetLeft - (scroll.clientWidth - target.clientWidth) / 2;
    }
    choose(state.period,state.demandId);
  }
  if (live) live.refresh=refresh;
  if (live) live.open=(id,row)=>{
    select(id,row.period,row.id);
    workspace.scrollIntoView({block:'nearest'});
  };
  show();
  return editor?.close;
}
