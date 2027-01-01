import { installTableScroll } from './table.js';
import { dutyCaption, dutyDates, dutyRange, lineUpDuty, periodDates } from './roster-duty-periods.js';
export { dutyDates, dutyRange };
import { el, button, modal } from './ui.js';
import { pick, dateControl, plusDays, daysBetween, today } from './suite-calendar-ui.js';
import { enhanceStaffSelect } from './staff-picker.js';
import { requireThat, periods } from './suite-roster-policy.js';

export function updateChoice(day, demandId, staffId, reason, operation, origin = 'manual') {
  const current = day.assignments.find(a => a.demandId === demandId);
  requireThat(current?.origin !== 'peer', 'Resolve the peer request before changing this duty.');
  requireThat(['manual', 'smc'].includes(origin), 'Choose a valid source.');
  if (operation === 'combine' || operation === 'skip')
    requireThat(reason?.trim(), 'Give a reason that staff can read.');
  if (operation === 'combine') requireThat(staffId, 'Choose a teacher.');
  if (operation === 'skip') {
    day.manualNoCover = [...new Set([...(day.manualNoCover || []), demandId])];
    (day.noCoverReasons ??= {})[demandId] = reason.trim();
  } else {
    if (day.manualNoCover) day.manualNoCover = day.manualNoCover.filter(id => id !== demandId);
    if (day.noCoverReasons) delete day.noCoverReasons[demandId];
  }
  day.assignments = day.assignments.filter(a => a.demandId !== demandId);
  if (staffId && !['skip','resume','release'].includes(operation)) {
    day.assignments.push({
      demandId, staffId, origin, overrideReason: reason || '',
      ...(operation === 'combine' ? { charge: 0 } : {}),
    });
  }
  return current && (!staffId || operation === 'skip' || operation === 'release') && reason
    ? { date: day.date, demandId, reason } : null;
}

export function teamAt(data,date) {
  return data.dutyPeriods?.find(row=>row.from<=date && row.to>=date && periodDates(row).includes(date));
}

export function dutyEditor(ctx, date, render, before = undefined) {
  // An ungrouped legacy day still uses the original individual editor.
  const grouped = before !== undefined;
  const id = before?.id || (grouped && crypto.randomUUID());
  if (before) date = before.from < today() ? today() : before.from;
  const dialog = modal(grouped ? before ? 'Edit duty period' : 'Add duty period' : 'SMC on duty');
  const names = new Map((ctx.absenceContacts || []).map(p => [p.email, p.name]));
  const schedule = ctx.data.onDuty || {};
  const emails = new Set(grouped ? before?.emails : schedule[date]);
  dialog.add(el('p','Choose a team for this duty period. Officers can edit and publish relief on the selected dates.'));
  const start = dialog.field('Start date', date, 'date');
  const end = dialog.field('End date', before?.to || date, 'date');
  if (grouped) start.min = today();
  if (before?.from < date) dialog.add(el('p','Earlier dates stay in the lineup with their original officers.'));
  start.required = end.required = true;
  const period = el('div',null,'duty-period-dates');
  const caption = el('strong',null,'duty-caption');
  period.append(start.parentElement,end.parentElement);
  dialog.add(period,caption);
  let previousStart = date;
  function setBounds() {
    if (!start.value) { preview(); return; }
    if (end.value === previousStart || end.value < start.value) end.value = start.value;
    previousStart = start.value;
    end.min = start.value;
    end.max = start.value < today() ? start.value : plusDays(start.value,365);
    preview();
  }
  const weekday = dialog.field('Weekdays only', '', 'checkbox');
  weekday.parentElement.classList.add('duty-weekdays');
  const skipLabel = el('label','Skip dates');
  const skip = el('textarea');
  weekday.checked = !!before?.weekdays;
  skip.value = before?.exclude.split(/[\s,]+/).filter(d=>d && d>=date).join(', ') || '';
  skip.rows = 2;
  skip.placeholder = 'YYYY-MM-DD, separated by commas or lines';
  skipLabel.append(skip);
  dialog.add(skipLabel);
  const teams = new Map();
  for (const d of Object.keys(schedule).sort().reverse()) {
    const key = [...schedule[d]].sort().join(',');
    if (key && !teams.has(key)) teams.set(key, d + ' · ' + schedule[d].map(e => names.get(e) || e).join(', '));
  }
  if (teams.size) {
    const reuse = pick('Reuse a duty team', [['','Reuse a duty team…'], ...teams], '', key => {
      if (!key) return;
      emails.clear();
      key.split(',').forEach(email => emails.add(email));
      more.value = '';
      reuse.value = '';
      refresh();
    });
    dialog.add(reuse);
  }
  const picker = pick('Find a duty officer', [['', 'Find a duty officer…'],
    ...[...names].map(([email, name]) => [email, name + ' · ' + email])], '', email => {
      if (email) emails.add(email);
      picker.value = '';
      refresh();
    });
  enhanceStaffSelect(picker);
  const list = el('div', null, 'teacher-chips');
  function refresh() {
    list.replaceChildren(...[...emails].map(email => {
      const label = names.has(email) ? names.get(email) + ' · ' + email : email;
      const chip = button(label + ' ×', () => {
        emails.delete(email);
        refresh();
      }, 'teacher-chip');
      chip.setAttribute('aria-label', 'Remove ' + label);
      return chip;
    }));
    if (!emails.size) list.append(el('span', 'No officers selected.'));
    preview();
  }
  dialog.add(picker, list, button('Clear selection', () => { emails.clear(); more.value = ''; refresh(); }));
  const more = dialog.field('School email addresses, separated by commas');
  more.placeholder = 'name@gsps.edu.sg';
  const check = el('input'), confirm = el('label',null,'check');
  check.type = 'checkbox';
  const info = el('span');
  confirm.append(check,info);
  const review = el('details'), dates = el('p'), status = el('p');
  status.setAttribute('role','status');
  review.append(el('summary','Review dates'), dates);
  dialog.add(status,review,confirm);
  const options = () => end.value === start.value ? {} : { weekdays:weekday.checked,exclude:skip.value };
  const officers = () => [...new Set([...emails,...more.value.toLowerCase().split(',').map(s => s.trim()).filter(Boolean)])];
  const command = () => ({before,after:{id,from:start.value,to:end.value,emails:officers(),
    weekdays:options().weekdays || false,exclude:options().exclude?.trim() || ''}});
  function preview() {
    caption.textContent = dutyCaption(start.value,end.value);
    const range = end.value !== start.value;
    const moved = start.value !== date;
    weekday.parentElement.hidden = skipLabel.hidden = !range;
    review.hidden = confirm.hidden = !range && !moved && !before;
    check.checked = false;
    check.required = range || moved || !!before;
    dates.textContent = status.textContent = '';
    status.className = '';
    if (!range && !moved && !before) return;
    info.textContent = 'Confirm the date range';
    try {
      const selected = dutyDates(start.value,end.value,options());
      const team = officers();
      dates.textContent = selected.join(', ');
      if (!grouped && moved && selected.includes(start.value) && schedule[start.value]?.length)
        requireThat([...schedule[start.value]].sort().join(',') === [...team].sort().join(','),
          'An existing team covers ' + start.value + '. Choose Edit dates on that row to change its members.');

      const count = selected.length + (selected.length === 1 ? ' date' : ' dates');
      const action = team.length ? 'Assign ' + team.length + (team.length === 1 ? ' officer' : ' officers') : 'Clear duty';
      status.textContent = action + ' for ' + count + '. ' +
        (!range ? start.value : (weekday.checked ? 'Check school holidays.' : 'Weekends included unless skipped.'));
      info.textContent = 'Confirm ' + count + ' and the selected team';
      if (grouped) {
        if (!team.length) { status.textContent = 'Choose SMC members for ' + count + '.'; return; }
        const after = lineUpDuty(ctx.data,command());
        const removed = before ? periodDates(before).filter(d=>!after.onDuty[d]).length : 0;
        if (removed) status.textContent += ' Remove duty from ' + removed + (removed===1?' previous date.':' previous dates.');
      } else dutyRange(schedule,start.value,end.value,team,today(),options());
    } catch (err) {
      status.className = 'error';
      status.textContent = err.message;
    }
  }
  start.oninput = setBounds;
  for (const control of [end,weekday,skip,more]) control.oninput = preview;
  setBounds();
  refresh();
  dialog.submit('Save changes', async () => {
    requireThat(!check.required || check.checked, 'Confirm the date range.');
    requireThat(!status.className, status.textContent);
    requireThat(JSON.stringify(ctx.data.onDuty || {}) === JSON.stringify(schedule),
      'Duty has changed. Reopen the list and check the dates.');
    if (grouped) {
      const dutyPeriod=command();
      lineUpDuty(ctx.data,dutyPeriod);
      await ctx.save({ dutyPeriod });
    } else {
      const onDuty = dutyRange(schedule,start.value,end.value,officers(),today(),options());
      await ctx.save({ onDuty });
    }
    render();
  });
  dialog.show();
}

const openingFields = [
  ['quota', 'Weekly R left', 100],
  ['given', 'Annual R given', 100000],
  ['entitlement', 'Annual R quota', 100000],
];
const balanceName = name => String(name || '').trim().replace(/\s+/gu, ' ').toLowerCase();

// The earlier export is quota, relief done, as-of date. It never supplies
// weekly capacity. Accept copied spreadsheet cells and the original quoted CSV.
export function readOpeningPaste(text, date) {
  requireThat(typeof text === 'string' && text.length <= 200000, 'Paste up to 512 teachers.');
  const delimiter = text.includes('\t') ? '\t' : ',';
  const rows = [];
  let record = [], value = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i+1] === '"') { value += '"'; i++; }
      else if (quoted || !value.trim()) quoted = !quoted;
      else throw Error('Check the quotes in the pasted table.');
    } else if (!quoted && (char === delimiter || char === '\r' || char === '\n')) {
      record.push(value.trim());
      value = '';
      if (char !== delimiter) {
        if (record.some(Boolean)) rows.push(record);
        record = [];
      }
    } else value += char;
  }
  requireThat(!quoted, 'Close the last quoted cell.');
  record.push(value.trim());
  if (record.some(Boolean)) rows.push(record);
  if (['teacher','name','teacher name'].includes(balanceName(rows[0]?.[0])) &&
      /quota/i.test(rows[0]?.[1]) && /relief|done/i.test(rows[0]?.[2])) rows.shift();
  const through = plusDays(date,-1);
  return rows.map((cells,i) => {
    const [name,quota,given,asOf] = cells;
    requireThat([3,4].includes(cells.length) && [quota,given].every(v => /^\d{1,4}$/.test(v)),
      'Check row ' + (i+1) + '. Use a name, annual quota and relief done, both from 0 to 9999.');
    requireThat(!asOf || (asOf === through && asOf.slice(0,4) === date.slice(0,4)),
      'Check row ' + (i+1) + '. Use balances through ' + through + ' in the same year.');
    return [name, '', given, quota];
  });
}

// Fail the whole import on an unknown teacher, duplicate row or stale ID.
// Empty cells preserve existing values. Zero is a valid explicit balance.
export function openingChanges(rows, matrix) {
  requireThat(matrix.length > 0 && matrix.length <= 512, 'Enter 1 to 512 teachers.');
  const byName = new Map();
  for (const person of rows) {
    if (person.group === 'Daily ad hoc') continue;
    const key = balanceName(person.name);
    byName.set(key, byName.has(key) ? null : person);
  }
  const seen = new Set(), edits = [];
  for (const [i, values] of matrix.entries()) {
    const person = byName.get(balanceName(values[0]));
    const row = ' in row ' + (i+1) + '.';
    requireThat(person && (!values.rowId || values.rowId === person.id),
      'Check the teacher name or ID' + row);
    requireThat(!seen.has(person.id), 'Duplicate teacher' + row);
    seen.add(person.id);
    requireThat(values.length === 4, 'Check the number of columns' + row);
    for (const [j,[field,label,max]] of openingFields.entries()) {
      const value = String(values[j+1] ?? '').trim();
      if (!value) continue;
      requireThat(/^\d+(\.\d+)?$/.test(value) && +value <= max, 'Check ' + label + row);
      edits.push({person,field,value});
    }
  }
  return edits;
}

export function openingBalances(ui, day, save) {
  const rows = day.staff.filter(s => s.group !== 'Daily ad hoc');
  if (!save) {
    ui.tools.append(el('span', 'Opening balances before this day. Only admins can edit here.'));
    return ui.render('Opening balances', rows, [['name', 'Teacher'],
      ...openingFields.map(([field, label]) => [field, label])]);
  }
  const edits = new Map(), invalid = new Set();
  const proposed = (person, field) => edits.get(person.id + '/' + field)?.value ?? person[field] ?? '';
  const warning = el('span', '', 'ops-warning');
  warning.setAttribute('role', 'status');
  const apply = button('Save opening balances', () => {
    const dialog = modal('Review balances · ' + day.date, true);
    dialog.add(el('p', 'Only this date changes. Existing duties stay in place.'));
    const preview = el('ul');
    for (const {person,field,value} of edits.values()) {
      const [,label] = openingFields.find(([key]) => key === field);
      preview.append(el('li', person.name + ' · ' + label + ' · ' +
        (String(person[field] ?? '') || 'Blank') + ' → ' + (value || 'Blank')));
    }
    dialog.add(preview);
    if (!warning.hidden) dialog.add(el('p', warning.textContent, 'ops-warning'));
    dialog.submit('Save changes', async () => {
      const next = structuredClone(day);
      const staff = new Map(next.staff.map(p => [p.id,p]));
      for (const edit of edits.values()) staff.get(edit.person.id)[edit.field] = edit.value;
      await save(next);
    });
    dialog.show();
  }, 'primary');
  function update() {
    apply.disabled = !edits.size || !!invalid.size;
    const over = rows.filter(p => proposed(p,'entitlement') !== '' &&
      +proposed(p,'given') > +proposed(p,'entitlement'));
    warning.hidden = !over.length;
    warning.textContent = over.length ? 'Relief exceeds quota for ' + over.map(p => p.name).join(', ') : '';
  }
  function stage(edit) {
    const {person,field,value} = edit;
    const key = person.id + '/' + field;
    if (value === String(person[field] ?? '')) edits.delete(key);
    else edits.set(key,edit);
  }
  function applyImport(matrix) {
    requireThat(!invalid.size, 'Correct the highlighted cells before importing.');
    for (const edit of openingChanges(rows,matrix)) stage(edit);
    draw();
    update();
  }
  function paste() {
    const dialog = modal('Paste opening balances', true);
    dialog.add(el('p','Paste the earlier export or spreadsheet rows. Use teacher, annual quota, relief done and optional date through ' + plusDays(day.date,-1) + '. Weekly R stays unchanged.'));
    const text = el('textarea');
    text.setAttribute('aria-label','Pasted balances');
    text.rows = 8;
    text.required = true;
    dialog.add(text);
    dialog.submit('Apply to draft', () => applyImport(readOpeningPaste(text.value,day.date)));
    dialog.show();
  }
  function draw() {
    ui.render('Opening balances', rows, [
      ['name', 'Teacher'],
      ...openingFields.map(([field, label, max]) => [field, label, person => {
        const key = person.id + '/' + field;
        const input = el('input');
        Object.assign(input, { type: 'number', min: '0', max, step: 'any', value: proposed(person,field) });
        input.setAttribute('aria-label', person.name + ' · ' + label);
        input.oninput = () => {
          if (input.validity.valid && (!input.value || /^\d+(\.\d+)?$/.test(input.value))) invalid.delete(key);
          else invalid.add(key);
          input.setAttribute('aria-invalid', String(invalid.has(key)));
          stage({person, field, value: input.value});
          update();
        };
        return input;
      }, person => proposed(person, field)]),
    ], {
      maxRows: 512, rowIds: true, hint:'Export this date first. Blank cells leave balances unchanged.',
      validate(matrix) {
        const values = new Map(openingChanges(rows,matrix).map(e => [e.person.id + '/' + e.field,e.value]));
        return rows.map(p => [p.name,...openingFields.map(([k]) => values.get(p.id + '/' + k) ?? String(proposed(p,k)))]);
      },
      onImport:applyImport,
    });
  }
  update();
  ui.tools.append(el('span', 'Before this day’s relief. Blank means unknown.'),
    button('Paste balances',paste), apply, warning);
  draw();
}

const measures = [['absent', 'Periods absent'], ['relief', 'Cover periods'], ['combined', 'Combined'], ['charged', 'R used']];
const pageSize = 7;

export function summariseRange(data, from, to, user) {
  // Only saved, editable dates. Neither public copies nor older publications
  // supply a trustworthy staff identity for statistics.
  const allowed = d => user === undefined || user?.role === 'admin' ||
    (['power','user'].includes(user?.role) && data.onDuty?.[d]?.includes(user.email));
  const dates = Object.keys(data.days || {}).filter(d => d >= from && d <= to && allowed(d)).sort();
  const totals = new Map(), names = new Map(), publishedStaff = new Set(), details = [];
  let unknown = 0;
  const counts = () => ({absentDays:0, absent:0, relief:0, combined:0, charged:0});
  for (const date of dates) {
    const day = data.days[date], published = data.published?.[date];
    const members = new Set(), activity = new Map();
    const daily = { id:date, date, ...counts(), members, activity,
      status: !published ? 'Draft' : data.visibility?.[date] ? 'Visible' : 'Hidden' };
    for (const p of day.staff) {
      names.set(p.id, p.name);
      members.add(p.id);
    }
    function person(id) {
      if (!activity.has(id)) activity.set(id, counts());
      return activity.get(id);
    }
    const seen = new Map();
    for (const row of day.absences) {
      if (!seen.has(row.staff)) seen.set(row.staff, new Set());
      for (const p of periods(row.periods)) seen.get(row.staff).add(p);
    }
    for (const [id, set] of seen) {
      person(id).absentDays = 1;
      person(id).absent = set.size;
    }
    const duties = new Map();
    for (const row of published || []) {
      if (!row?.coverStaffId && !row?.cover) continue;
      const id = row.coverStaffId;
      if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,54}$/.test(id) ||
          !Number.isInteger(row.period) || row.period < 0 || row.period > 39 ||
          (row.charge !== undefined && ![0,1].includes(row.charge))) { unknown++; continue; }
      const key = id + '/' + row.period;
      if (duties.has(key)) {
        // Conflicting charges cannot be resolved by the order of the rows.
        const prior = duties.get(key);
        if (prior && (prior.charge ?? 1) !== (row.charge ?? 1)) { duties.set(key,null); unknown++; }
        unknown++;
      } else duties.set(key,row);
    }
    for (const row of duties.values()) {
      if (!row) continue;
      const id = row.coverStaffId, p = person(id);
      if (!members.has(id) && row.cover) names.set(id,row.cover);
      members.add(id);
      p.relief++;
      if (row.charge === 0) p.combined++;
      else p.charged++;
    }
    for (const [id, cell] of activity) {
      if (!totals.has(id)) totals.set(id, {id, ...counts()});
      for (const key of Object.keys(cell)) {
        totals.get(id)[key] += cell[key];
        daily[key] += cell[key];
      }
    }
    if (published) for (const id of members) publishedStaff.add(id);
    else daily.relief = daily.combined = daily.charged = '';
    details.push(daily);
  }
  for (const p of totals.values()) {
    p.name = names.get(p.id) || 'Unknown';
    if (!publishedStaff.has(p.id)) p.relief = p.combined = p.charged = '';
  }
  return { totals: [...totals.values()], details, unknown };
}

// Charts render only the visible page. Numeric values drive sorting and Excel.
export function statisticsTable({ totals, details }, group, metric = 'relief', offset = 0) {
  const daily = group === 'date', matrix = group === 'matrix', rows = daily ? details : totals;
  const base = daily ? [['date','Date'],['status','Publication']] : [['name','Teacher']];
  const fields = [...base];
  const metrics = matrix ? measures.filter(([key]) => key === metric)
    : [['absentDays', daily ? 'Absent teachers' : 'Days absent'], ...measures];
  for (const [key, label] of metrics) {
    const max = rows.reduce((n,r) => Math.max(n,r[key]),0);
    fields.push([key, matrix ? 'Range · ' + label : label, row => {
      if (row[key] === '') return '';
      const bar = el('span', row[key]);
      bar.style.display = 'block';
      if (max) bar.style.background = 'linear-gradient(90deg, #16837b35 ' + (100 * row[key] / max) + '%, transparent 0)';
      bar.title = label + ' · ' + row[key] + ' (highest ' + max + ')';
      return bar;
    }]);
  }
  const dates = matrix ? details.map(({date,status,members,activity}) => [
    date, date + ' · ' + status, undefined, row => {
      if (!members.has(row.id) || (status === 'Draft' && metric !== 'absent')) return '';
      return activity.get(row.id)?.[metric] ?? 0;
    },
  ]) : [];
  const columns = [...fields, ...dates].map(([key,label,,value = row => row[key]]) =>
    ({key,label,value,excel:value}));
  fields.push(...dates.slice(offset,offset + pageSize));
  return {rows,fields,columns};
}

export function statistics(ui, ctx, date, state) {
  state.from ??= date.slice(0, 8) + '01';
  state.to ??= date;
  state.metric ??= 'relief';
  const label = (name, field) => {
    const l = el('label', name);
    l.append(field);
    return l;
  };
  const start = dateControl('From date', state.from, d => range(d,state.to));
  const end = dateControl('To date', state.to, d => range(state.from,d));
  let summary;
  function range(from, to) {
    state.from = start.value = from;
    state.to = end.value = to;
    state.offset = 0;
    summary = null;
    draw();
  }
  const group = pick('Group by', [['teacher', 'By teacher'], ['date', 'By date'], ['matrix','Teacher by date']],
    state.group || 'teacher', v => { state.group = v; draw(); });
  const metric = pick('Measure', measures, state.metric, v => { state.metric = v; draw(); });
  const back = button('Earlier dates', () => { state.offset -= pageSize; draw(); });
  const next = button('Later dates', () => { state.offset += pageSize; draw(); });
  const monday = plusDays(date, -((new Date(date).getUTCDay() + 6) % 7));
  ui.tools.replaceChildren(label('From', start), label('To', end), group, metric, back, next,
    button('This week', () => range(monday, plusDays(monday, 6))),
    button('Year to date', () => range(date.slice(0,4) + '-01-01', date)));
  const hint = el('p', '', 'hint');
  ui.tools.after(hint);
  function draw() {
    summary ??= summariseRange(ctx.data, state.from, state.to, ctx.user);
    const { totals, details, unknown } = summary;
    const matrix = state.group === 'matrix';
    if (!state.offset || state.offset >= details.length) state.offset = 0;
    metric.hidden = !matrix;
    back.hidden = next.hidden = !matrix || details.length <= pageSize;
    back.disabled = !state.offset;
    next.disabled = state.offset + pageSize >= details.length;
    hint.textContent = 'Editable dates only. Cover includes published combined lessons, which use no R. Blank means unavailable.' +
      (matrix ? ' Export All includes every date in range.' : '');
    ctx.status(state.from > state.to ? 'Choose an end date on or after the start.' :
      details.length + ' saved dates · ' + totals.length + ' teachers' +
      (unknown ? ' · ' + unknown + ' invalid or duplicate duties excluded' : ''));
    const table = statisticsTable(summary,state.group,state.metric,state.offset);
    ui.render(matrix ? 'Teacher by date' : state.group === 'date' ? 'Daily statistics' : 'Teacher statistics',
      table.rows, table.fields, {columns:table.columns});
  }
  draw();
}

function teacherSelection(ui, day, resetLabel, show) {
  const names = new Map(day.staff.map(s => [s.id, s.name]));
  const selected = new Set();
  const list = el('div', null, 'teacher-chips');
  const picker = pick('Check teachers together',
    [['', 'Choose teachers…'], ...names], '', id => {
      if (id) selected.add(id);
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
    show(selected,names);
  }
  draw();
}

// Use the same period span as Timetable, including gaps and suspended slots.
// No relief, absence, workload or contact data is needed to find a meeting.
export function meetingAvailability(ui, day) {
  const busy = [];
  for (const lesson of day.lessons) {
    for (const number of periods(lesson.periods)) {
      while (busy.length <= number) busy.push(new Set());
      if (lesson.suspended !== true)
        for (const id of lesson.teachers) busy[number].add(id);
    }
  }
  if (!busy.length || !day.staff.length) {
    ui.tools.after(el('p','No timetable for this date.','empty-state'));
    return;
  }
  const summary = el('p', null, 'common-label');
  summary.setAttribute('role','status');
  const box = el('div', null, 'table-scroll');
  ui.tools.after(el('p','Timetable only. Check absences, other duties and relief eligibility separately.','hint'),
    summary, box);
  teacherSelection(ui, day, 'Clear selection', (selected,names) => {
    box.replaceChildren();
    if (!selected.size) {
      summary.textContent = 'Choose teachers to find a meeting time.';
      return;
    }
    const table = el('table', null, 'availability-table');
    table.setAttribute('aria-label','Meeting times · ' + day.date);
    const header = el('tr'), head = el('thead'), body = el('tbody');
    header.append(el('th','Period'),el('th','Teachers with no lesson'));
    head.append(header);
    const common = [];
    const ids = [...selected];
    busy.forEach((occupied,number) => {
      const free = ids.filter(id => !occupied.has(id));
      const period = 'P' + number;
      const together = free.length === ids.length;
      const row = el('tr', null, together ? 'common-free' : '');
      const label = el('th',period), cell = el('td');
      label.scope = 'row';
      if (!free.length) cell.append('None');
      for (const id of free) cell.append(el('span', names.get(id), 'available-teacher'), ' ');
      if (together) {
        common.push(period);
        cell.append(el('strong', 'All selected free', 'common-label'));
      }
      row.append(label,cell);
      body.append(row);
    });
    summary.textContent = common.length ? 'All selected free · ' + common.join(', ') : 'No shared free periods.';
    table.append(head,body);
    box.append(table);
    installTableScroll(box, table);
  });
}

export function availability(ui, day, cap) {
  teacherSelection(ui, day, 'All teachers', (selected,names) => {
    const rows = cap.periods.map(p => {
      const available = new Set(p.green);
      return {
        id: p.period,
        period: p.period,
        count: available.size,
        names: p.green.map(x => names.get(x)).join(', '),
        blocked: Object.entries(p.exclusions).map(([k, n]) => k + ' × ' + n).join(', '),
        together: [...selected].every(id => available.has(id)) ? 'Yes' : 'No',
      };
    });
    ui.render('Capacity', rows, [
      ['period', 'Period'],
      ...(selected.size ? [['together', 'All selected eligible']] : []),
      ['count', 'Available'], ['names', 'Eligible teachers'], ['blocked', 'Exclusions'],
    ]);
  });
}

export function notifySummary(ui, rows, published) {
  const summary = el('div', null, 'roster-summary');
  const covered = rows.filter(row => row.coverStaffId);
  const skipped = rows.filter(row => row.origin === 'No relief');
  const gaps = rows.length - covered.length - skipped.length;
  const status = published ? 'Compared with latest publication' : 'Unpublished draft';
  summary.setAttribute('aria-label', status);
  for (const [number, label] of [
    [new Set(covered.map(row => row.coverStaffId)).size, 'relief teachers'],
    [covered.length, 'covered'], [gaps, 'open'], [skipped.length, 'no relief'],
  ]) {
    const item = el('span');
    item.append(el('strong', String(number)), ' ' + label);
    if (gaps && label === 'open') item.classList.add('needs-cover');
    summary.append(item);
  }
  if (published) {
    const key = row => JSON.stringify([row.period, row.coverStaffId, row.className, row.subject, row.venue, row.origin, row.charge ?? 1]);
    const previous = new Map(published.map(row => [row.id, key(row)]));
    let changes = 0;
    for (const row of rows) {
      if (previous.get(row.id) !== key(row)) changes++;
      previous.delete(row.id);
    }
    summary.append(el('span', (changes + previous.size) + ' changes since publication'));
  } else summary.append(el('span', status));
  ui.tools.after(summary);
}

export function classView(ui, rows, open) {
  const classes = new Map();
  const slots = new Set();
  for (const row of rows) {
    const name = row.className;
    slots.add(row.period);
    if (!classes.has(name)) classes.set(name, { id: name, name, cells: new Map() });
    const cells = classes.get(name).cells;
    if (!cells.has(row.period)) cells.set(row.period, []);
    cells.get(row.period).push(row);
  }
  const content = row => [row.subject, row.venue, (row.absent ? row.absent + ' → ' : '') +
    (row.origin === 'No relief' ? 'No relief' : row.cover || 'Open') +
    (row.charge === 0 ? ' · Combined' : '')].filter(Boolean).join(' · ');
  const columns = [...slots].sort((a,b) => a - b).map(period => [
    'p' + period, 'P' + period, entry => {
      const box = el('div', null, 'roster-class-slot');
      for (const row of entry.cells.get(period) || []) {
        const cell = button(content(row), () => open(row));
        cell.setAttribute('aria-label', row.className + ' P' + period + ' · ' + content(row));
        if (row.origin === 'Unfilled') cell.className = 'needs-cover';
        box.append(cell);
      }
      return box;
    }, entry => (entry.cells.get(period) || []).map(content).join('\n'),
  ]);
  ui.tools.append(el('span', 'Choose a class period to review cover.'));
  ui.render('Class relief', [...classes.values()].sort((a,b) =>
    a.name.localeCompare(b.name, 'en', { numeric: true })), [['name','Class / TG'], ...columns]);
}

export function baseline(ui, data, choose, copy) {
  const rows = Object.values(data.days || {})
    .filter(saved => saved.staff.length || saved.lessons.length)
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(saved => ({
      id: saved.date, date: saved.date,
      teachers: saved.staff.filter(p => p.group !== 'Daily ad hoc').length,
      lessons: saved.lessons.length,
      suspended: saved.lessons.filter(l => l.suspended).length,
      status: data.visibility?.[saved.date] ? 'Published' : data.published?.[saved.date] ? 'Hidden' : 'Draft',
    }));
  ui.tools.append(button('Copy earlier day', copy),
    el('span', 'Open a saved date or copy staff and lessons to an empty date.'));
  ui.render('Saved timetables', rows, [
    ['date', 'Date', r => button(r.date, () => choose(r.date), 'roster-link')],
    ['teachers','Teachers'], ['lessons','Lessons'], ['suspended','Suspended'], ['status','Roster'],
  ]);
}

const ruleLabel = value => value === 'dailyAdhoc' ? 'Daily ad hoc' :
  value.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

export function allocationPrompt(policy) {
  const list = items => items.map(item => typeof item === 'string' ? item : item.value).join(', ') || 'none';
  const limits = value => value ?? 'unlimited';
  return [
    'Explain my relief allocation in plain English using only the supplied, anonymised log.',
    'Identify the date, publication, run, class and period. Quote short supporting entries in order.',
    'Separate automatic choices from peer arrangements and manual assignments or overrides.',
    'For a change, identify the recorded editor, previous choice, new choice and recorded reason. The publisher may be a different person.',
    'State any missing evidence. Never infer an editor or an exclusion from the duty list or from current rules alone.',
    '',
    'Current rules for comparison. The recorded run is the evidence for a past decision.',
    'Keep started periods and protected, manual and peer choices. Fill gaps retains existing assignments.',
    'No relief subjects: ' + list(policy.noReliefSubjects) + '. Shared cover subjects: ' + list(policy.sharedCoverSubjects) + '.',
    'Check availability, absence, existing duties, pending peer requests, weekly relief balance and employment limits before preferences.',
    'Use the following layers in order. Limits apply to total periods, relief periods and consecutive periods each day.',
    ...policy.layers.map((layer, i) => {
      const group = layer.groups.map(g => g === 'dailyAdhoc' ? 'Daily ad hoc' : g).join(', ') || 'Empty layer';
      const continuity = Object.entries(layer.continuity).map(([subject,n])=>subject+' '+n).join(', ') || 'none';
      return (i+1)+'. '+group+' | '+limits(layer.maxTotal)+' total, '+limits(layer.maxRelief)+' relief, '+
        limits(layer.maxConsecutive)+' consecutive. Continuity: '+continuity+'. '+
        (policy.ranking === 'capacity' && layer.spiral ? 'Spiral by relief count. ' : '')+
        'Preferences in order: '+(layer.preferences.map(ruleLabel).join(', ') || 'none')+'.';
    }),
    policy.ranking === 'gap'
      ? 'Rank by remaining relief first, then rotation, then the listed preferences. Daily ad hoc staff without baseline lessons rotate by relief count.'
      : 'Use spiral order where enabled, then the listed preferences.',
    'Staff ID breaks any remaining tie. Explain which limit, preference or tie breaker mattered only if recorded.',
    '',
    'My question: Why was I assigned this period?',
  ].join('\n');
}

export function learn(ui, day, go, folder) {
  const guide = el('section', null, 'roster-guide');
  const layers = el('ol');
  for (const layer of day.policy.layers) {
    const labels = layer.groups.map(g => g === 'dailyAdhoc' ? 'Daily ad hoc' : g);
    const rules = [[layer.maxTotal, 'total'], [layer.maxRelief, 'relief'], [layer.maxConsecutive, 'in a row']]
      .filter(([limit]) => limit != null).map(([limit, name]) => limit + ' ' + name);
    const entry = el('li');
    entry.append(el('strong', labels.join(', ') || 'Empty layer'), ' · ' + (rules.join(', ') || 'No period limits'));
    layers.append(entry);
  }
  guide.append(el('h3','Who gets picked?'),
    el('p', 'Check each group in order. Skip teachers who are absent, busy or outside their limits.'),
    layers, el('p', day.policy.ranking === 'capacity'
      ? 'Use each layer’s preferences. Spiral shares one round of duties before the next.'
      : 'Start with the most R left. Rotate between teachers who tie.'),
    el('h3', 'When does it run?'),
    el('p', 'On scheduled school days, fill gaps every 30 minutes from 4 pm the day before to 5.30 am. Then run at 5.45, 6, 6.15 and 6.29 am. From 6.30 am the duty team takes over.'),
    el('h3', 'Understand an allocation log'),
    el('p', 'Choose the date, open the published log and find the class and period. Check who was eligible, which rule decided the duty and whether an officer changed it.'),
    el('p', 'Read each change in order. Manual override shows the editor, the previous teacher and the new choice. Peer exchange records a colleague arrangement. Published by identifies who released the timetable.'),
    button('Open allocation log', () => go('Runs')),
  );
  if (folder) guide.append(folder);
  const label = el('label', 'Explanation prompt');
  const prompt = el('textarea');
  prompt.rows = 12;
  prompt.value = allocationPrompt(day.policy);
  label.append(prompt);
  const status = el('span');
  status.setAttribute('role','status');
  const copy = button('Copy prompt', async () => {
    try {
      await navigator.clipboard.writeText(prompt.value);
      status.textContent = 'Prompt copied.';
    } catch {
      prompt.select();
      status.textContent = 'Use Copy on the selected text.';
    }
  });
  guide.append(el('p','The prompt includes current rules only. Remove names and personal details before sharing any log.'),
    label, copy, status);
  ui.tools.after(guide);
}
