import { checkSource, checkSourceBudget, datedRow, sourceRuns } from './roster-source-pattern.js';
import { recessClassNames, recessForms, recessFormKey, validateBaselineRecess } from './roster-rules.js';
import { membership, validMembership } from './roster-membership.js';
import { periodTimeText } from './roster-period-time.js';
import { installTableScroll } from './table.js';
import { baselineEditor } from './roster-baseline-forms.js';
import { ascGuide } from './roster-asc-guide.js';
import { openingCap, rosterGroup } from './roster-quota.js';
import { emptyDay, groups, requireThat, schedule } from './suite-roster-policy.js';
import { button, el, modal } from './ui.js';
import { enhanceStaffSelect } from './staff-picker.js';

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const fields = (value, names) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).every(key => names.includes(key));
const weekday = date => {
  const index = new Date(date).getUTCDay() - 1;
  requireThat(typeof date === 'string' && /^20\d\d-\d\d-\d\d$/.test(date) && days[index] &&
    new Date(date).toISOString().slice(0,10) === date, 'Choose a valid Monday to Friday date.');
  return index;
};
const key = name => name.trim().toLowerCase();

// Only the aSc class field can supply form identity. Keep the complete
// source catalogue even if this upload selects one weekday or one parity.
export function baselineForms(model) {
  const names=new Set();
  const weeks=model.layoutMode==='single-week' ? [model.single] : [model.odd,model.even];
  for (const week of weeks) for (const {cells} of week.blocks) for (const cell of cells) {
    if (cell[1].includes(' · ')) continue; // Wait for an explicit correction.
    for (const name of recessClassNames({className:cell[1]}))
      if (name.length<=120) names.add(name);
  }
  return recessForms({lessons:[...names].map(className=>({className}))})
    .filter(row=>row.key.length<=60)
    .map(({name,level,suffix})=>({name,level,suffix}));
}

// This metadata is independent of the current supervisor rules. No times
// or classes are inferred for old imports without a saved catalogue.
const setupKeys=['baselineRecess','formClasses'];
const plain=s=>typeof s==='string' && s===s.trim() && s.length<=120 && !/[\x00-\x1f\x7f]/.test(s);
function baselineSetup(input) {
  const result={};
  if (Object.hasOwn(input,'baselineRecess')) {
    const times=validateBaselineRecess(input.baselineRecess);
    if (Object.keys(times).length) result.baselineRecess=structuredClone(times);
  }
  if (Object.hasOwn(input,'formClasses')) {
    const rows=input.formClasses;
    requireThat(Array.isArray(rows) && rows.length<=500,'Check the timetable form classes.');
    const keys=new Set();
    for (const row of rows) {
      requireThat(fields(row,['name','level','venue','suffix']) && plain(row.name) &&
        (row.venue===undefined || plain(row.venue)) && (row.suffix===undefined || plain(row.suffix)),
        'Check the form class name, suffix and classroom.');
      const key=recessFormKey(row.name);
      const [form]=recessForms({lessons:[{className:row.name}]});
      requireThat(form && form.key===key && key.length<=60 && form.level===row.level && !keys.has(key),
        'Use distinct form class names with matching levels.');
      keys.add(key);
    }
    result.formClasses=structuredClone(rows);
  }
  return result;
}

// Server and preview use the same command. Rebuild staff on the server using
// the latest published Deploy IDs, never a name or a quota supplied by a file.
export function buildBaseline(input, deployStaff, policy, recess) {
  requireThat(fields(input, ['date','week','staffIds','lessons','maxPeriod','requestId',...setupKeys]), 'Check the timetable import.');
  const { date, week, staffIds, lessons, maxPeriod } = input;
  // The uploaded axis describes the manager's original file only. Never
  // replace operational period settings or invent unrecorded bell times.
  if (maxPeriod!==undefined) requireThat(Number.isInteger(maxPeriod) && maxPeriod>=0 && maxPeriod<40,
    'Check the last period in the timetable.');
  weekday(date);
  requireThat(['single','odd','even'].includes(week), 'Choose the timetable week.');
  requireThat(Array.isArray(staffIds) && staffIds.length && staffIds.length <= 400 &&
    new Set(staffIds).size === staffIds.length, 'Link each teacher to a different Deploy record.');
  requireThat(Array.isArray(lessons) && lessons.length && lessons.length <= 5000,
    'Import 1 to 5000 lessons for the chosen day.');
  const roster = {...emptyDay(date),...baselineSetup(input)};
  if (policy) roster.policy = structuredClone(policy);
  if (recess) roster.recess = structuredClone(recess);
  const published = new Map();
  for (const row of deployStaff || []) published.set(row.id, published.has(row.id) ? null : row);
  roster.staff = staffIds.map(id => {
    const row = published.get(id);
    requireThat(row && typeof row.name === 'string' && row.name.trim(),
      'Each teacher needs a unique ID in the published Deploy plan.');
    const group = rosterGroup(row);
    requireThat(groups.includes(group) && group !== 'Daily ad hoc', 'Check employment in Deploy for ' + row.name + '.');
    return { id, name:row.name.trim(), group, ...openingCap(row), baseline:true, available:'', quota:'' };
  });
  roster.lessons = lessons.map(lesson => {
    requireThat(fields(lesson, ['id','subject','className','groupOnly','venue','periods','teachers']) &&
      (lesson.groupOnly===undefined || validMembership(lesson)) &&
      typeof lesson.periods === 'string' && /^\d{1,2}(-\d{1,2})?$/.test(lesson.periods) &&
      (lesson.venue === undefined || typeof lesson.venue === 'string') &&
      Array.isArray(lesson.teachers) && lesson.teachers.length === 1, 'Check the imported lesson fields.');
    const { id, subject, className, venue = '', periods, teachers } = lesson;
    // Match the aSc review form, independent of longer STAPLER card labels.
    requireThat([subject,className,venue].every(value=>typeof value==='string' && value.length<=120),
      'Check the imported lesson fields. Use up to 120 characters per source label.');
    if (maxPeriod!==undefined) requireThat(Number(periods.split('-').at(-1))<=maxPeriod,
      'A lesson ends after the last period in the timetable.');
    return { id, subject, className, ...(lesson.groupOnly ? {groupOnly:true} : {}), venue, periods, teachers:[...teachers] };
  });
  schedule(roster);
  return roster;
}

export function resolveTimetable(parsed, choices, converter, model) {
  return model.validate(converter.resolveClashes(parsed, choices));
}

export function baselineRows(model, date, week) {
  const day = weekday(date);
  requireThat((model.layoutMode === 'single-week' && week === 'single') ||
    (model.layoutMode === 'odd-even' && ['odd','even'].includes(week)), 'Choose the timetable week.');
  return sourceRuns(model,week,day+1).map(datedRow);
}

// Propose unique names on load and retain explicit choices on retry. A partial match is
// useful for the picker but never sufficient to identify a member of staff.
export function matchNames(names, staff, selected) {
  const matches = new Map();
  for (const {id, name} of staff) {
    if (!name) continue;
    const k = key(name);
    matches.set(k, matches.has(k) ? null : id);
  }
  const used = new Set(selected.filter(Boolean));
  return names.map((name, i) => {
    if (selected[i]) return selected[i];
    const id = matches.get(key(name));
    if (!id || used.has(id)) return '';
    used.add(id);
    return id;
  });
}

// A literal delimiter within either source field would silently change
// membership on display. Require an explicit review of those rare labels.
function ambiguousMembership(row) {
  return row.cell?.[1]?.includes(' · ') || row.cell?.[3]?.includes(' · ');
}
function reviewedMembership(row) {
  if (!ambiguousMembership(row)) return true;
  const [label,group]=membership(row);
  return validMembership(row) && !!label===!!row.cell[1] && !!group===!!row.cell[3];
}
export function baselineCommand(date, week, staffIds, rows) {
  for (const row of rows) {
    requireThat(reviewedMembership(row),
      'Review the Class / TG label for '+date+' P'+row.periods+'. Keep a middle dot only between class and group.');
  }
  requireThat(staffIds.every(id => !!id), 'Link every source teacher to Deploy.');
  const lessons = rows.map(({ id, subject, className, groupOnly, venue, periods, source }) =>
    ({ id, subject, className, ...(groupOnly && className ? {groupOnly} : {}), venue, periods, teachers:[staffIds[source]] }));
  return { date, week, staffIds:[...staffIds], lessons };
}

function usedDate(data,date) {
  return Object.hasOwn(data.days || {}, date) || Object.hasOwn(data.published || {}, date) ||
    data.archive?.some(r => r.date === date) || data.runs?.some(r => r.date === date);
}

export function checkImportDate(data, date) {
  const i = weekday(date);
  requireThat(!usedDate(data,date),
    date + ' already has a timetable or history. Choose an unused date.');
  return days[i];
}

const advance = (date,n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0,10);
const lastFriday = (date,weeks) => advance(date,7 * (weeks - 1) + 4 - weekday(date));

// Count weeks from the Monday containing the start. Closures and skipped dates
// never shift the alternating schedule. Reuse still covers two weeks per save.
export function baselineDates(date, through, week, weeks = 12, weekParity = {}) {
  const limit = lastFriday(date,weeks);
  weekday(through);
  requireThat(through >= date && through <= limit, 'Choose a weekday from ' + date + ' through ' +
    (limit > '2099-12-31' ? '2099-12-31' : limit) + '.');
  requireThat(['single','odd','even'].includes(week), 'Choose the timetable week.');
  const next = {single:'single',odd:'even',even:'odd'};
  const result = [];
  const firstMonday = advance(date,-weekday(date));
  requireThat(weekParity && typeof weekParity === 'object' && !Array.isArray(weekParity),
    'Check the week choices.');
  for (const [monday,value] of Object.entries(weekParity)) {
    requireThat(monday>=firstMonday && monday<=through && weekday(monday)===0,
      'Choose only Mondays in the selected weeks.');
    requireThat(week !== 'single' && ['odd','even'].includes(value),
      'Choose Odd or Even for the week of ' + monday + '.');
  }
  // Each override applies only to its Monday, even if the previous week
  // was skipped. The default pattern remains anchored to the first week.
  for (let monday=firstMonday; monday<=through; monday=advance(monday,7)) {
    for (let i=0; i<5; i++) {
      const d=advance(monday,i);
      if (d>=date && d<=through) result.push({date:d,week:weekParity[monday] ?? week});
    }
    week=next[week];
  }
  return result;
}

export function baselineRangeCommand(selection, staffIds, setup = {}) {
  const metadata=baselineSetup(setup);
  const included = selection.filter(day => day.skip !== true);
  requireThat(included.length, 'Choose at least one weekday.');
  const commands = included.map(({date,week,rows}) => baselineCommand(date,week,staffIds,rows));
  if (selection.length === 1) return {...commands[0],...metadata};
  // Preserve the original calendar span, even when the entire first week closes.
  const {date, week} = selection[0];
  const skipped = selection.filter(day => day.skip === true).map(day => day.date);
  const weekParity = {};
  const base = baselineDates(date,selection.at(-1).date,week);
  for (const [i,day] of selection.entries()) {
    if (base[i]?.week !== day.week) weekParity[advance(day.date,-weekday(day.date))] = day.week;
  }
  return { date, through:selection.at(-1).date, week, staffIds:[...staffIds],...metadata,
    ...(skipped.length ? {skipped} : {}),
    ...(Object.keys(weekParity).length ? {weekParity} : {}),
    days:commands.map(({date,week,lessons}) => ({date,week,lessons})) };
}

// Validate every command against one snapshot before the caller writes any day.
export function buildBaselines(input, deployStaff, previous = {}) {
  if (input && Object.hasOwn(input,'sourcePattern')) {
    checkSourceBudget(input);
    const {sourcePattern,...dated}=input;
    const result=buildBaselines(dated,deployStaff,previous);
    const selected=dated.days || [dated];
    checkSource(sourcePattern,{staffIds:dated.staffIds,maxPeriod:dated.maxPeriod,
      days:result.map((day,i)=>({...day,week:selected[i].week}))});
    return result;
  }
  const { date, through, week, staffIds } = input || {};
  let commands = [input];
  if (input && Object.hasOwn(input,'days')) {
    requireThat(fields(input,['date','through','week','staffIds','days','skipped','weekParity','maxPeriod','requestId',...setupKeys]) && Array.isArray(input.days),
      'Check the timetable range.');
    const span = baselineDates(date,through,week,12,input.weekParity);
    requireThat(span[0].week === week, 'Check the first timetable week.');
    const {skipped = []} = input;
    requireThat(Array.isArray(skipped) && skipped.length < span.length,
      'Choose at least one weekday. Check the skipped dates.');
    // A sorted, explicit list disallows duplicates, weekends and out of range skips.
    let i = 0;
    const expected = span.filter(day => {
      if (day.date !== skipped[i]) return true;
      i++;
      return false;
    });
    requireThat(i === skipped.length && span.length > 1 && input.days.length === expected.length,
      'Include or skip each weekday in the range exactly once.');
    const metadata=baselineSetup(input);
    commands = expected.map(({date,week},i) => {
      const day = input.days[i];
      requireThat(fields(day,['date','week','lessons',...setupKeys]) &&
        !setupKeys.some(k=>Object.hasOwn(day,k) && Object.hasOwn(input,k)) && day.date === date && day.week === week,
        'Check the date and timetable week for ' + date + '.');
      return { ...day, ...metadata, staffIds, maxPeriod:input.maxPeriod };
    });
    if (through > lastFriday(date,2)) {
      const total = commands.reduce((sum,day) => sum + (Array.isArray(day.lessons) ? day.lessons.length : 0),0);
      requireThat(total <= 36000,
        'A range longer than two weeks can contain up to 36,000 lessons. Choose a shorter range.');
    }
  }
  for (const command of commands) checkImportDate(previous,command?.date);
  return commands.map(command => {
    try {
      return buildBaseline(command,deployStaff,previous.policy,previous.recess);
    } catch (error) {
      throw Error(command.date + ' · ' + error.message);
    }
  });
}

let readers;

// Keep the receipt in this dialog only. If the response is interrupted,
// further clicks verify the first request without writing the dates again.
export function baselineSave(ctx,dialog) {
  let pending;
  return async command=>{
    if (!pending) {
      const requestId=crypto.randomUUID();
      const key=command.reuseBaseline ? 'reuseBaseline' : 'importBaseline';
      const input=command[key];
      if (input.sourcePattern) checkSourceBudget({...input,requestId});
      // Capture exactly the controls in use. A late reply must not verify
      // another file, date selection or source setting changed mid request.
      const frozen=[...(dialog?.actions?.closest?.('form')?.elements || [])]
        .filter(control=>!control.disabled && !dialog.actions.contains(control));
      for (const control of frozen) control.disabled=true;
      try {
        await ctx.save({...command,[key]:{...input,requestId}});
        return;
      } catch (error) {
        if (error.status && error.status<500 && error.status!==408) {
          for (const control of frozen) control.disabled=false;
          throw error;
        }
        pending={action:'receipt',requestId,
          dates:(input.links || input.days || [input]).map(day=>day.date),
          ...(input.sourcePattern ? {sourcePattern:input.sourcePattern,sourceStaff:input.staffIds} : {}),
          ...(input.links ? {sourceId:input.id,sources:input.links.map(row=>row.source)} : {})};
        if (dialog) dialog.actions.lastElementChild.textContent='Check save';
      }
    }
    let result;
    try { result=await ctx.savedBaselines(pending); } catch { /* Keep the same receipt. */ }
    if (!result?.verified) throw Error('Save unverified. Check save again or refresh Saved timetables. No second request was sent.');
    if (!await ctx.refreshRoster?.() || !pending.dates.every(date=>ctx.data?.days?.[date]))
      throw Error('Save verified. Refresh Roster to see the dates. No second request was sent.');
  };
}

async function loadReaders() {
  function script(file) {
    return new Promise((resolve, reject) => {
      const node = el('script');
      node.onload = resolve;
      node.onerror = () => reject(Error('Could not load the timetable reader. Try again.'));
      node.src = new URL('./roster-asc-' + file, import.meta.url).href;
      document.head.append(node);
    });
  }
  readers ||= script('jszip.min.js').then(() => script('roster-model.js')).then(() => script('converter.js'))
    .catch(error => { readers = null; throw error; });
  await readers;
  return [window.RosterConverter, window.GSISRoster];
}

function table(host, columns) {
  const wrap = el('div', null, 'sheet-scroll');
  wrap.style.maxHeight = '32vh';
  const grid = el('table', null, 'sheet-grid');
  const head = grid.createTHead().insertRow();
  for (const label of columns) head.append(el('th', label));
  wrap.append(grid);
  installTableScroll(wrap, grid);
  host.append(wrap);
  return grid.createTBody();
}

function linkStaff(host, names, staff, changed) {
  const choices = staff.filter(row => row.name).slice().sort((a,b) => a.name.localeCompare(b.name));
  const byId = new Map(choices.map(person => [person.id, person]));
  function frequencies(values) {
    const counts = new Map();
    for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
    return counts;
  }
  const sourceCounts = frequencies(names.map(key));
  const deployCounts = frequencies(choices.map(person => key(person.name)));
  // A name must identify just one row on both sides before it can be linked automatically.
  const candidates = choices.filter(person => sourceCounts.get(key(person.name)) === 1);
  let selected = matchNames(names, candidates, []);
  const count = el('span');
  count.setAttribute('role', 'status');
  const tools = el('div', null, 'toolbar');
  const controls = [];
  function refresh() {
    const used = frequencies(selected);
    let exact = 0, different = 0, missing = 0, duplicates = 0;
    controls.forEach(({field, note}, i) => {
      const person = byId.get(selected[i]);
      const source = key(names[i]);
      let message = '', state = 'exact';
      if (!person) {
        state = 'error';
        if (sourceCounts.get(source) > 1 || deployCounts.get(source) > 1) {
          duplicates++;
          message = 'Duplicate name. Choose the correct teacher.';
        } else {
          missing++;
          message = 'Missing link. Choose a teacher.';
        }
      } else if (used.get(person.id) > 1) {
        state = 'error';
        duplicates++;
        message = 'Duplicate link. Choose a different teacher for each row.';
      } else if (key(person.name) !== source) {
        state = 'review';
        different++;
        message = 'Names differ. Check this link.';
      } else exact++;
      if (field.dataset.nameMatch !== state || note.textContent !== message) {
        note.textContent = message;
        field.dataset.nameMatch = state;
        field.setAttribute('aria-invalid', String(state === 'error'));
      }
    });
    count.textContent = (exact + different) + ' of ' + names.length + ' linked · ' +
      exact + ' identical · ' + different + ' different · ' + missing + ' missing · ' + duplicates + ' duplicate rows';
    changed();
  }
  tools.append(button('Match identical names', () => {
    const next = matchNames(names, candidates, selected);
    controls.forEach(({set}, i) => { if (next[i] !== selected[i]) set(next[i]); });
    selected = next;
    refresh();
  }), count);
  host.append(tools);
  const body = table(host, ['aSc teacher', 'Published Deploy teacher']);
  for (const [i, name] of names.entries()) {
    const row = body.insertRow();
    row.append(el('td', name));
    const field = el('select');
    field.setAttribute('aria-label', 'Link ' + name);
    field.add(new Option('Choose teacher', ''));
    // Populate options on demand. A 400 by 400 list would block the browser.
    let loaded = false;
    function fill() {
      if (loaded) return;
      loaded = true;
      field.length = 1;
      for (const {id, name} of choices) field.add(new Option(name, id));
      field.value = selected[i];
    }
    field.addEventListener('focus', fill);
    field.addEventListener('pointerdown', fill);
    field.addEventListener('keydown', fill);
    field.onchange = () => { selected[i] = field.value; refresh(); };
    const note = el('small', null, 'asc-link-note');
    note.id = 'asc-link-note-' + i;
    field.setAttribute('aria-describedby', note.id);
    function set(id) {
      if (!loaded) {
        field.length = 1;
        const person = byId.get(id);
        if (person) field.add(new Option(person.name, person.id));
      }
      field.value = id;
    }
    set(selected[i]);
    controls.push({field, note, set});
    row.insertCell().append(enhanceStaffSelect(field), note);
  }
  refresh();
  return () => selected;
}

function resolveSlots(host, clashes, starts, complete) {
  const choices = Object.create(null);
  if (!clashes.length) {complete(choices);return;}
  const labels=[];
  const progress = el('p');
  progress.setAttribute('role', 'status');
  host.append(el('h3', 'Resolve lesson clashes'),
    el('p', 'Choose one lesson for each clash. Your choice applies only to this import. Correct the timetable in EduPage before exporting it again.'), progress);
  function update() {
    const left = clashes.length - Object.keys(choices).length;
    progress.textContent = left ? left + (left === 1 ? ' choice left' : ' choices left') : 'All clashes resolved.';
    if (!left) complete(choices);
  }
  for (const slot of clashes) {
    const fieldset = el('fieldset', null, 'asc-clash');
    const week = {odd:'Odd week', even:'Even week', single:'Single week'}[slot.week];
    const legend=el('legend');
    const show=times=>{
      const timing=times===null?'Check source times':periodTimeText(slot.period,times);
      legend.textContent=[slot.teacher,week,slot.day,'P'+slot.period+' ('+timing+')'].join(' · ');
    };
    labels.push(show);
    show(starts);
    const options = el('div', null, 'asc-clash-options');
    fieldset.append(legend, options);
    slot.options.forEach((values, i) => {
      const card = el('label');
      const radio = el('input');
      Object.assign(radio, {type:'radio', name:'asc-clash-' + slot.id, value:String(i)});
      radio.onchange = () => {
        choices[slot.id] = i;
        update();
      };
      const heading = el('span', null, 'asc-clash-choice');
      heading.append(radio, 'Keep this lesson');
      card.append(heading);
      ['Subject','Class','Venue','Group'].forEach((field, n) => {
        card.append(el('span', field), el('strong', values[n] || '—'));
      });
      options.append(card);
    });
    host.append(fieldset);
  }
  update();
  return times=>labels.forEach(show=>show(times));
}

function checkLabels(host, day, names, changed, corrections) {
  const {rows,date,week}=day;
  const invalid = (value) => value.length > 120 || /[\x00-\x1F]/.test(value);
  const keys = ['subject','className','venue'];
  const fixes = rows.filter(row => ambiguousMembership(row) || keys.some(k => invalid(row[k])));
  if (!fixes.length) return;
  day.corrected=fixes.filter(row=>ambiguousMembership(row) || invalid(row.className));
  host.append(el('h3', date + ' · Check long or invalid labels'),
    el('p', 'Blank fields are allowed. Use up to 120 characters without control characters.'));
  if (fixes.some(ambiguousMembership)) host.append(el('p',
    'A class or teaching group contains a middle dot. Replace the dot within that name. Keep one middle dot between the class and group.','ops-warning'));
  const body = table(host, ['Teacher', 'Periods', 'Subject', 'Class / TG', 'Venue']);
  for (const row of fixes) {
    const line = body.insertRow();
    line.append(el('td', names[row.source]), el('td', row.periods));
    for (const k of keys) {
      const cell = line.insertCell();
      if (!invalid(row[k]) && !(k==='className' && ambiguousMembership(row))) {
        cell.textContent = row[k];
        continue;
      }
      // Rebuilding the date range must not erase a correction or copy it
      // to a different lesson chosen for this slot during clash review.
      const key = JSON.stringify([date, week, row.id, row.periods, row.cell, k]);
      const input = el('input');
      row[k] = corrections.get(key) ?? row[k];
      input.value = row[k];
      input.setAttribute('aria-label', date + ' ' + names[row.source] + ' P' + row.periods + ' ' + k);
      input.oninput = () => {
        row[k] = input.value.trim();
        corrections.set(key, row[k]);
        changed();
      };
      if (k==='className' && ambiguousMembership(row))
        cell.append(el('small','Class '+(row.cell[1] || 'None')+' / Group '+(row.cell[3] || 'None')));
      cell.append(input);
    }
  }
}

// Keep large previews responsive. Each selected date has its own complete grid.
function previewLessons(host, dates, selection, names, starts, maxPeriod) {
  const numberOf = (n,label) => n + ' ' + label + (n === 1 ? '' : 's');
  const count = dates.reduce((n,day) => n + day.lessons.length,0);
  const header = el('strong', [numberOf(dates.length,'day'),numberOf(names.length,'teacher'),
    numberOf(count,'lesson')].join(' · '));
  const viewer=el('section');
  host.append(header,viewer);
  import('./roster-baselines.js').then(({showWeeks})=>
    showWeeks(viewer,dates.map((day,i)=>({...day,week:selection[i].week})),starts,maxPeriod,'Preview')
  ).catch(()=>{viewer.textContent='Weekly view unavailable. Review the dated lessons below.';});
  for (const [i, day] of dates.entries()) {
    const { week, rows } = selection[i];
    const section = el('details');
    section.append(el('summary', days[weekday(day.date)] + ' · ' + day.date + ' · ' +
      week + ' week · ' + numberOf(day.lessons.length,'lesson')));
    host.append(section);
    function show() {
      if (!section.open) return;
      section.ontoggle = null;
      const body = table(section, ['aSc teacher', 'Deploy teacher', 'Periods', 'Subject', 'Class / TG', 'Venue']);
      for (const [j, lesson] of day.lessons.entries()) {
        const source = rows[j].source, line = body.insertRow();
        for (const text of [names[source], day.staff[source].name, lesson.periods, lesson.subject, lesson.className, lesson.venue])
          line.append(el('td', text));
      }
    }
    section.open = i === 0;
    if (section.open) show();
    else section.ontoggle = show;
  }
  return header;
}

// The workbook stays in the browser. Save rebuilds the command from the current form.
export function importRoster(ctx, date, render) {
  if (ctx.user.role !== 'admin' || ctx.offline) return;
  const dialog = modal('Import aSc timetable', true);
  dialog.add(ascGuide());
  const staff = ctx.quotaInputs?.staff;
  const revision = ctx.revision;
  const deployRevision = ctx.quotaInputs?.revision ?? null;
  if (!staff?.length || deployRevision == null) {
    dialog.error.textContent = 'Publish a Deploy plan with staff before importing.';
    return dialog.show();
  }
  const validity = el('fieldset',null,'asc-validity');
  const range = el('div',null,'asc-range');
  const fullDate = new Intl.DateTimeFormat('en-SG',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
  function dateField(title) {
    const label = el('label',title), input = el('input');
    input.type = 'date';
    input.min = '2000-01-01';
    input.max = '2099-12-31';
    input.value = date;
    label.append(input);
    range.append(label);
    return input;
  }
  const from = dateField('Valid from'), through = dateField('Valid till');
  const week = el('select');
  week.setAttribute('aria-label','Timetable week');
  const overrides = new Map();
  const included = new Map();
  const mondayOf = date => advance(date, -weekday(date));
  const calendarDate = new Intl.DateTimeFormat('en-SG',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  const span = el('p',null,'asc-span'), count = el('strong');
  count.setAttribute('role','status');
  const include = el('div',null,'asc-weekdays');
  include.setAttribute('role','group');
  include.setAttribute('aria-label','Weekdays to import');
  const actions = el('div',null,'toolbar');
  const recap = el('span'), coverage=el('p',null,'ops-warning');
  const corrections = new Map();
  let selection, modelForDates, namesForDates, sourceForms, editor;
  const fixes = el('div');
  function updateCount() {
    const total = selection?.length || 0;
    const n = selection?.filter(day=>!day.skip).length || 0;
    count.textContent = n + ' of ' + total + ' selected' + (total && !n ? ' · Tick at least one weekday.' : '');
    count.classList.toggle('error', !!total && !n);
    recap.textContent = [span.textContent, count.textContent].filter(Boolean).join(' · ');
    const slots=new Set(selection?.filter(row=>!row.skip).map(row=>row.week+weekday(row.date)));
    const full=modelForDates?.layoutMode==='odd-even' ? 10 : 5;
    if (modelForDates && editor?.enabled()) {
      coverage.hidden=false;
      const skipped=week.value ? full-slots.size : null;
      coverage.textContent=full+' source weekdays for administrators · '+n+' working '+(n===1?'date':'dates')+
        (skipped===null?' · Choose the first week.':skipped?' · '+skipped+' source weekdays without a selected date.':'');
      return;
    }
    coverage.hidden=!modelForDates || !week.value || !n || slots.size===full;
    coverage.textContent=coverage.hidden ? '' : 'Partial timetable · '+slots.size+' of '+full+
      ' weekday slots selected. Only selected lessons are saved. Keep the original file for the other days.';
  }
  function toggleAll(checked) {
    for (const box of include.querySelectorAll('input')) {
      if (checked && box.closest('.asc-holiday')) continue;
      if (box.checked !== checked) { box.checked = checked; box.onchange(); }
    }
  }
  actions.append(el('h3','Weekdays to import'), count,
    button('Select all',()=>toggleAll(true)),button('Clear all',()=>toggleAll(false)));
  validity.append(el('legend','Timetable validity'), range, span,
    el('p','Choose up to 12 weeks. Both dates count. Select all covers regular weekdays. Tick Active on each holiday you need. Untick dates in use. The timetable has no weekend lessons.', 'hint'),
    actions, include,coverage);
  dialog.add(validity,el('p', 'Choose a Teachers Summary export up to 8 MB. The file stays on your device. Roster receives the lessons and settings you save.', 'hint'));
  const source = dialog.field('Teachers Summary', '', 'file');
  source.accept = '.xlsx,.xls,.html,.htm';
  const status = el('p');
  status.setAttribute('role', 'status');
  const clashes = el('div'), form = el('div'), preview = el('div');
  const sourceConfig=el('div',null,'source-config');
  dialog.add(status,sourceConfig,clashes,form,preview);
  let ticket = 0, selectedStaff, setup;
  function clear() {
    preview.replaceChildren();
    dialog.error.textContent = '';
  }
  function reviewForms() {
    if (!modelForDates) return;
    // Date corrections to an invalid class label belong only to selected
    // days. A corrected group label never becomes a form.
    const extras=selection?.filter(day=>!day.skip).flatMap(day=>day.corrected || []) || [];
    const forms=recessForms({formClasses:sourceForms,lessons:extras.filter(reviewedMembership)});
    setup.review(forms.filter(form=>form.key.length<=60).map(({name,level,suffix})=>({name,level,suffix})));
  }
  function dayChoice(day) {
    const holiday = ctx.rosterHolidays?.[day.date];
    day.skip = !(included.get(day.date) ?? !holiday);
    const labels = el('div');
    if (modelForDates && week.value) {
      day.rows = baselineRows(modelForDates,day.date,day.week);
      checkLabels(labels, day, namesForDates, ()=>{ clear(); reviewForms(); }, corrections);
      labels.hidden = day.skip;
      fixes.append(labels);
    }
    const choice = el('label',null,holiday ? 'asc-holiday' : ''), box = el('input');
    box.type = 'checkbox';
    box.checked = !day.skip;
    const used = usedDate(ctx.data,day.date) ? ' · In use' : '';
    const dayName = days[weekday(day.date)];
    box.setAttribute('aria-label','Include ' + dayName + ' ' + day.date + (holiday ? ' · ' + holiday + ' · Active' : '') + used);
    const text = calendarDate.format(new Date(day.date));
    choice.append(el('span',text + (week.value && day.week !== 'single' ? ' · ' + day.week : '') + used));
    if (holiday) choice.append(el('small',holiday));
    const tick = el('span',null,'asc-tick');
    tick.append(box);
    if (holiday) tick.append('Active');
    choice.append(tick);
    box.onchange = () => {
      clear();
      day.skip = labels.hidden = !box.checked;
      included.set(day.date,box.checked);
      if (day.corrected?.length) reviewForms();
      updateCount();
    };
    return choice;
  }
  function weekPicker(monday, day, first) {
    const header = el('th');
    header.scope = 'row';
    header.append(el('small',calendarDate.format(new Date(monday))));
    if (!modelForDates) return header;
    if (first) header.append(week);
    else if (modelForDates.layoutMode === 'single-week') header.append('Single');
    else {
      const picker = el('select');
      picker.setAttribute('aria-label','Week beginning ' + monday);
      picker.add(new Option('Odd','odd'));
      picker.add(new Option('Even','even'));
      picker.disabled = !week.value;
      if (picker.disabled) picker.add(new Option('Choose first',''));
      picker.value = week.value ? day.week : '';
      picker.onchange = () => {
        overrides.set(monday,picker.value);
        chooseWeek(monday);
      };
      header.append(picker);
    }
    return header;
  }
  function chooseWeek(focusWeek) {
    clear();
    fixes.replaceChildren();
    const top = include.scrollTop, left = include.scrollLeft;
    include.replaceChildren();
    selection = null;
    week.removeAttribute('aria-invalid');
    span.textContent = '';
    try {
      const first = mondayOf(from.value);
      // A later row can become the first row when the validity range changes.
      if (week.value && week.value !== 'single' && week.dataset.monday !== first) {
        const weeks = (Date.parse(first) - Date.parse(week.dataset.monday)) / (7 * 86400000);
        const alternate = week.value === 'odd' ? 'even' : 'odd';
        week.value = overrides.get(first) ?? (weeks % 2 ? alternate : week.value);
      }
      week.dataset.monday = first;
      const parity = week.value ? Object.fromEntries([...overrides].filter(([m])=>m>first && m<=through.value)) : {};
      const dates = baselineDates(from.value,through.value,week.value || 'single',12,parity);
      span.textContent = fullDate.format(new Date(from.value)) +
        (from.value === through.value ? ' · One day' : ' to ' + fullDate.format(new Date(through.value)));
      if (modelForDates?.layoutMode === 'odd-even')
        span.textContent += ' · Set the first week. Later weeks alternate unless you change them individually.';
      const table = el('table');
      table.setAttribute('aria-label','Timetable dates');
      const head = table.createTHead().insertRow();
      for (const name of ['Week',...days,'Saturday','Sunday']) {
        const cell = el('th',name);
        cell.scope = 'col';
        head.append(cell);
      }
      const body = table.createTBody();
      const byDate = new Map(dates.map(d=>[d.date,d]));
      for (let monday=first;monday<=through.value;monday=advance(monday,7)) {
        const row = body.insertRow();
        const header = weekPicker(monday,byDate.get(monday) || dates[0],monday===first);
        row.append(header);
        for (let n=0;n<7;n++) {
          const key = advance(monday,n), cell = row.insertCell();
          const day = byDate.get(key);
          if (day) cell.append(dayChoice(day));
          else {
            cell.className = 'asc-unavailable';
            cell.append(calendarDate.format(new Date(key)),el('small',n>=5 ? 'Unavailable' : 'Outside range'));
          }
        }
      }
      include.append(table);
      include.scrollTop = top;
      include.scrollLeft = left;
      if (focusWeek) include.querySelector('[aria-label="Week beginning ' + focusWeek + '"]')?.focus();
      selection = dates;
      if (dates.some(d=>!d.skip && usedDate(ctx.data,d.date)))
        dialog.error.textContent = 'A date is in use. Choose an unused date or untick it in the range.';
    } catch (error) {
      span.textContent = dialog.error.textContent = error.message;
    }
    reviewForms();
    updateCount();
  }
  let previousStart = date;
  from.oninput = () => {
    if (from.value && (through.value === previousStart || through.value < from.value)) through.value = from.value;
    previousStart = from.value;
    chooseWeek();
  };
  through.oninput = () => chooseWeek();
  week.onchange = () => {
    if (week.value) overrides.set(week.dataset.monday,week.value);
    else overrides.delete(week.dataset.monday);
    chooseWeek();
    week.focus({preventScroll:true});
  };
  chooseWeek();
  function review(model) {
    editor.setModel(model);
    sourceForms = baselineForms(model);
    const single = model.layoutMode === 'single-week';
    const names = (single ? model.single : model.odd).blocks.map(b => b.name);
    // Revising a clash in the same upload changes lessons, not reviewed teacher links.
    // Never carry choices across uploads or a different teacher order.
    if (modelForDates?.layoutMode === model.layoutMode && names.length === namesForDates.length &&
        names.every((name,i) => name === namesForDates[i])) {
      modelForDates = model;
      form.querySelector('details').open = true;
      chooseWeek();
      return;
    }
    form.replaceChildren();
    week.replaceChildren();
    if (single) week.add(new Option('Single week', 'single'));
    else {
      week.add(new Option('Choose', ''));
      week.add(new Option('Odd', 'odd'));
      week.add(new Option('Even', 'even'));
    }
    const links = el('details');
    links.open = true;
    links.append(el('summary', 'Link teachers · ' + (ctx.quotaInputs.planName || 'Published Deploy')));
    form.append(links, fixes);
    selectedStaff = linkStaff(links, names, staff, clear);
    setup = baselineEditor(form, ctx.periodStarts, clear);
    modelForDates = model;
    namesForDates = names;
    chooseWeek();
    const summary = el('div', null, 'asc-recap');
    summary.append(recap, button('Review dates', () => {
      from.focus();
      validity.scrollIntoView({block:'start'});
    }));
    form.append(summary, button('Preview lessons', () => {
      clear();
      try {
        const {command, dates} = prepareImport();
        const header = previewLessons(preview,dates,selection.filter(day => !day.skip),names,ctx.periodStarts,command.maxPeriod);
        if (command.skipped) preview.append(el('p','Skipped · ' + command.skipped.join(', ')));
        links.open = dates.length > 1;
        header.scrollIntoView({ block:'nearest' });
      } catch (error) {
        dialog.error.textContent = error.message;
      }
    }), el('p', 'Preview is optional. Set availability and weekly R before allocating relief.', 'hint'));
  }
  function prepareImport() {
    requireThat(modelForDates && selectedStaff, 'Choose a Teachers Summary file and resolve any lesson clashes.');
    if (!selection) chooseWeek();
    if (!selection) {
      validity.scrollIntoView({block:'start'});
      throw Error(dialog.error.textContent || 'Check the timetable dates.');
    }
    if (!selection.some(day=>!day.skip)) {
      dialog.error.textContent = 'Choose at least one weekday under Timetable validity.';
      include.querySelector('input')?.focus();
      validity.scrollIntoView({block:'start'});
      throw Error(dialog.error.textContent || 'Check the timetable dates.');
    }
    if (!week.value) {
      dialog.error.textContent = 'Choose the timetable week.';
      week.focus();
      week.setAttribute('aria-invalid','true');
      throw Error(dialog.error.textContent || 'Check the timetable dates.');
    }
    const command = {...baselineRangeCommand(selection, selectedStaff(), setup.read()),maxPeriod:modelForDates.maxPeriod};
    const sourcePattern=editor.read();
    if (sourcePattern) command.sourcePattern=sourcePattern;
    return {command, dates:buildBaselines(command,staff,ctx.data)};

  }
  source.onchange = async () => {
    const token = ++ticket, file = source.files[0];
    corrections.clear();
    if (token>1) included.clear();
    sourceConfig.replaceChildren();
    editor=setup=null;
    clear();
    modelForDates = selectedStaff = null;
    week.replaceChildren();
    overrides.clear();
    chooseWeek();
    clashes.replaceChildren();
    form.replaceChildren();
    status.textContent = file ? 'Reading timetable…' : '';
    if (!file) return;
    try {
      requireThat(file.size > 0 && file.size <= 8000000, 'Choose a timetable up to 8 MB.');
      const [[converter,validator],{sourceEditor}]=await Promise.all([loadReaders(),import('./roster-source-editor.js')]);
      const parsed = await converter.parseFile(await file.arrayBuffer());
      if (token !== ticket || !source.isConnected) return;
      const fields = parsed.sourceMode === 'five-line-time' ? ' · 5 rows with Time' :
        ['legacy-four-line','xlsx-four-row'].includes(parsed.sourceMode) ? ' · 4 rows' : '';
      status.textContent = parsed.teacherCount + ' teachers · P0 to P' + parsed.maxPeriod + fields;
      let choices,updateClashes,needsReview=false;
      function refresh() {
        clear();
        updateCount();
        let current;
        try { current=editor.timing(); }
        catch (error) {
          updateClashes?.(null);
          setup?.setTimes([],parsed.maxPeriod);
          dialog.error.textContent=error.message+(editor.enabled()?'':' Choose Complete source to review the timing.');
          return;
        }
        const starts=editor.enabled() ? current.starts : ctx.periodStarts;
        updateClashes?.(starts);
        if (needsReview) {
          try {
            review(resolveTimetable({...parsed,timing:{...parsed.timing,...current.timing}},choices,converter,validator));
            needsReview=false;
          } catch (error) {
            editor.setModel(null);
            modelForDates=selectedStaff=null;
            form.replaceChildren();
            week.replaceChildren();
            overrides.clear();
            chooseWeek();
            dialog.error.textContent=error.message;
          }
        }
        setup?.setTimes(starts,editor.enabled()?parsed.maxPeriod:16);
      }
      editor=sourceEditor(sourceConfig,parsed,refresh,()=>setup.read());
      updateClashes=resolveSlots(clashes,parsed.importClashes || [],ctx.periodStarts,value=>{
        choices=value;
        needsReview=true;
        editor.setModel(null);
        refresh();
      });
      if (updateClashes) refresh();
    } catch (error) {
      if (token !== ticket) return;
      status.textContent = '';
      dialog.error.textContent = error.message;
    }
  };
  dialog.add(el('p','Saving can cancel confirmed venue bookings that newly conflict with the timetable. This does not publish the relief roster.','ops-warning'));
  const save=baselineSave(ctx,dialog);
  dialog.submit('Save timetable', async () => {
    requireThat(ctx.revision === revision, 'Roster changed. Refresh and review the timetable again.');
    requireThat((ctx.quotaInputs?.revision ?? null) === deployRevision,
      'Deploy changed. Reload the timetable and check the staff links.');
    const {command} = prepareImport();
    await save({ importBaseline:command, deployRevision });
    render(command.days?.[0]?.date || command.date);
  });
  dialog.show();
}
