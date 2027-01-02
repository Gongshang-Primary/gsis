import { reliefPeriods } from './roster-periods.js';
import { dutyCaption, dutyDates, dutyRange, lineUpDuty, periodDates } from './roster-duty-periods.js';
export { dutyDates, dutyRange };
import { el, button, modal } from './ui.js';
import { pick, dateControl, plusDays, daysBetween, today } from './suite-calendar-ui.js';
import { enhanceStaffSelect } from './staff-picker.js';
import { requireThat } from './suite-roster-policy.js';
import { ENGINE_VERSION, validatePolicy } from './suite-roster-engine.js';
import { preferenceDescriptions } from './suite-roster-settings.js';
import { historyButton, reviewOpening } from './roster-opening-ui.js';
import { openingEligible, openingHeader, openingSource, openingProposal } from './roster-opening-source.js';
export { readOpeningPaste } from './roster-opening-source.js';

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
  dialog.add(el('p','Choose a team for this duty period. Saving grants access immediately. Officers can edit and publish relief on the selected dates.'));
  const start = dialog.field('Start date', date, 'date');
  const end = dialog.field('End date', before?.to || date, 'date');
  start.min = today();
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

// Exclusions stay visible until the administrator accepts the matched
// subset. Never guess an identity from a partial or duplicate name.
export function openingReview(rows, matrix) {
  requireThat(matrix.length && matrix.length <= 512,'Enter 1 to 512 teachers.');
  const counts = new Map(), matches = new Map(), accepted = [], excluded = [];
  for (const row of rows) {
    if (!openingEligible(row)) continue;
    const name = balanceName(row.name);
    matches.set(name, matches.has(name) ? null : row);
  }
  for (const [teacher] of matrix) {
    const name = balanceName(teacher);
    counts.set(name,(counts.get(name) || 0)+1);
  }
  for (const [i,record] of matrix.entries()) {
    const name = balanceName(record[0]), person = matches.get(name);
    const reason = !name ? 'Missing name' : counts.get(name)>1 ? 'Duplicate in file' :
      person===null ? 'Several staff share this name' : !person ? 'No matching teacher' :
      record.rowId && record.rowId!==person.id ? 'Teacher ID changed' : '';
    if (reason) excluded.push({row:i+1,name:record[0],reason});
    else accepted.push({record,person});
  }
  const included = new Set(accepted.map(r=>r.person.id));
  const missing = rows.filter(p=>openingEligible(p) && !included.has(p.id));
  return {accepted,excluded,missing};
}

export function openingCsv(rows,date) {
  const cutoff = plusDays(date,-1);
  requireThat(cutoff.slice(0,4)===date.slice(0,4),'Use the Excel export for a new accounting year.');
  const output = [openingHeader];
  for (const p of rows) {
    if (!openingEligible(p)) continue;
    const name = String(p.name || '').trim();
    requireThat(name && !/^[=+@\-＝＋＠－]|[\r\n\t]/u.test(name),'Check teacher names before exporting CSV.');
    const amounts = [p.entitlement,p.given].map(v=>String(v ?? '').trim());
    requireThat(amounts.every(v=>/^\d{1,4}$/.test(v)), 'Check '+name+'. The earlier CSV needs both annual amounts in whole periods from 0 to 9999. Use Excel to preserve blanks or fractions.');
    output.push([name,...amounts,cutoff]);
  }
  requireThat(output.length>1,'There are no balances to export.');
  requireThat(new Set(output.slice(1).map(r=>balanceName(r[0]))).size===output.length-1,
    'Use the Excel export to distinguish teachers who share a name.');
  return '\uFEFF'+output.map(row=>row.map(value=>'"'+value.replaceAll('"','""')+'"').join(',')).join('\r\n');
}


// Fail the whole import on an unknown teacher, duplicate row or stale ID.
// Empty cells preserve existing values. Zero is a valid explicit balance.
export function openingChanges(rows, matrix) {
  const {accepted,excluded}=openingReview(rows,matrix);
  if (excluded.length) {
    const first=excluded[0];
    throw Error(first.reason+' in row '+first.row+'. Check the teacher name or ID.');
  }
  const edits=[];
  for (const [i,{person,record:values}] of accepted.entries()) {
    const row=' in row '+(i+1)+'.';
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

export function openingBalances(ui, day, save, readCsv, readHistory) {
  const rows = day.staff.filter(openingEligible);
  if (!save) {
    ui.tools.append(el('span', 'Opening balances before this day. Only admins can edit here.'));
    return ui.render('Opening balances', rows, [['name', 'Teacher'],
      ...openingFields.map(([field, label]) => [field, label])]);
  }
  const edits = new Map(), invalid = new Set();
  const proposed = (person, field) => edits.get(person.id + '/' + field)?.value ?? person[field] ?? '';
  const warning = el('span', '', 'ops-warning');
  warning.setAttribute('role', 'status');
  const apply = button('Save opening balances', () =>
    reviewOpening(day,edits,save,apply,warning), 'primary');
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
  function applyImport(matrix,proof={source:'workbook',dated:false,reference:''}) {
    requireThat(!invalid.size, 'Correct the highlighted cells before importing.');
    for (const edit of openingChanges(rows,matrix)) stage({...edit,...proof});
    draw();
    update();
  }
  function paste(initial = '') {
    const dialog = modal('Paste opening balances', true);
    const through=plusDays(day.date,-1);
    dialog.add(el('p','Review figures through '+through+'. Files must include this cutoff. Weekly R stays unchanged.'),
      el('strong','Manual entry'),el('p','Paste teacher, cumulative quota, relief done and optional cutoff. Check any undated figures yourself.'));
    const text = el('textarea'), preview = el('div',null,'opening-preview');
    text.setAttribute('aria-label','Pasted balances');
    text.rows = 5;
    dialog.add(text,el('strong','Local file'),el('p',through.slice(0,4)===day.date.slice(0,4)
      ? 'Classic JSON must cover the previous calendar day in the same year. Check the archive source and use whole periods.'
      : 'Classic JSON cannot carry balances across 1 January. Review the accounting year first.','hint'));
    const file = dialog.field('Open a CSV or tab separated file, or a Classic opening proposal (JSON)','','file');
    file.accept='.csv,.tsv,.txt,.json';
    dialog.add(preview);
    let current, loaded;
    const matches = () => {
      const {caption,matrix,...proof}=loaded || openingSource(text.value,day.date);
      return {caption,proof,...openingReview(rows,matrix)};
    };
    dialog.submit('Apply to draft', () => {
      requireThat(current && !text.disabled && apply.isConnected,'Review the balances again.');
      const {accepted,proof} = matches();
      requireThat(JSON.stringify(accepted.map(snapshot)) === current,'The balances changed. Check the figures again.');
      applyImport(accepted.map(({record})=>record),proof);
    });
    const confirm = dialog.actions.lastElementChild;
    function snapshot({person,record}) {
      return [person.id,proposed(person,'entitlement'),proposed(person,'given'),...record];
    }
    function review() {
      current = null;
      confirm.disabled = true;
      preview.replaceChildren();
      dialog.error.textContent = '';
      if (!loaded && !text.value.trim()) return;
      try {
        const {accepted,excluded,missing,caption} = matches();
        const status=el('p',accepted.length+' matched · '+excluded.length+' excluded. Nothing saved.');
        status.setAttribute('role','status');
        preview.append(el('p',caption),status);
        if (excluded.length) {
          const list = el('ul',null,'ops-warning');
          for (const row of excluded) list.append(el('li','Row '+row.row+' · '+row.name+' · '+row.reason));
          preview.append(list);
        }
        if (missing.length) {
          const details=el('details');
          details.append(el('summary',missing.length+' eligible teacher'+(missing.length===1?'':'s')+' without a match · unchanged'),
            el('p',missing.map(p=>p.name).join(', ')));
          preview.append(details);
        }
        if (!accepted.length) return;
        const over=accepted.filter(({record})=>+record[2]>+record[3]);
        if (over.length) preview.append(el('p','Relief exceeds quota for '+over.map(({person})=>person.name).join(', '),'ops-warning'));
        const table=el('table'), header=table.createTHead().insertRow(), body=table.createTBody();
        for (const name of ['Teacher','Annual quota','Relief done']) header.append(el('th',name));
        const compare = (before,after) => (String(before) || 'Blank') + ' → ' + after;
        for (const {record,person} of accepted) {
          const tr=body.insertRow();
          tr.append(el('th',person.name),
            el('td',compare(proposed(person,'entitlement'),record[3])),
            el('td',compare(proposed(person,'given'),record[2])));
        }
        preview.append(table);
        current = JSON.stringify(accepted.map(snapshot));
        confirm.textContent = excluded.length ? 'Apply '+accepted.length+' matched only' : 'Apply to draft';
        confirm.disabled = false;
      } catch (err) { dialog.error.textContent=err.message; }
    }
    text.oninput = () => { loaded=null; file.value=''; review(); };
    file.onchange = async () => {
      const selected = file.files[0];
      if (!selected) { loaded=null; review(); return; }
      file.disabled = text.disabled = confirm.disabled = true;
      preview.replaceChildren();
      current = loaded = null;
      text.value = '';
      try {
        requireThat(selected.size<=600000,'Choose a file up to 600 KB.');
        const content = new TextDecoder('utf-8',{fatal:true}).decode(await selected.arrayBuffer());
        loaded = /\.json$/i.test(selected.name) ? openingProposal(content,day.date) : openingSource(content,day.date,true);
        review();
      } catch (err) {
        dialog.error.textContent = err instanceof TypeError ? 'Choose a UTF 8 text file.' : err.message;
      } finally { file.disabled = text.disabled = false; }
    };
    if (initial) {
      try { loaded={...openingSource(initial,day.date,true),source:'drive'}; }
      catch(error) { dialog.error.textContent=error.message; }
    }
    if (dialog.error.textContent) confirm.disabled=true;
    else review();
    dialog.show();
  }
  function exportCsv() {
    const dialog=modal('Export opening balances');
    dialog.add(el('p','Download annual values from this draft through '+plusDays(day.date,-1)+'. Keep the CSV private. Weekly R is excluded.'));
    dialog.submit('Download CSV',()=>{
      requireThat(!invalid.size,'Correct the highlighted cells before exporting.');
      const text=openingCsv(rows.map(p=>({...p,entitlement:proposed(p,'entitlement'),given:proposed(p,'given')})),day.date);
      const link=el('a');
      link.href=URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));
      link.download='GSiS-opening-balances-'+day.date+'.csv';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    });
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
      onImport:matrix=>applyImport(matrix),
    });
  }
  update();
  ui.tools.append(el('span', 'Before this day’s relief. Blank means unknown. Inactive, excluded and daily ad hoc teachers are omitted.'),
    button('Paste balances',()=>paste()), button('Export opening CSV',exportCsv), apply, warning);
  if (readHistory) ui.tools.append(historyButton(day.date,readHistory));
  if (readCsv) {
    const drive = button('Open CSV from Drive',async () => {
      drive.disabled = true;
      status.textContent = 'Choose a file exported from Opening balances.';
      try {
        const text = await readCsv();
        if (drive.isConnected) {
          status.textContent = '';
          paste(text);
        }
      } catch (error) { status.textContent = error.message; }
      finally { drive.disabled = false; }
    });
    const status=el('span');
    status.setAttribute('role','status');
    ui.tools.append(drive,status);
  }
  draw();
}

export { summariseRange, statisticsTable, statistics } from './roster-stats.js';

export { availability, meetingAvailability, availabilityPeriods } from './roster-availability.js';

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

export function classView(ui, rows, open, refresh=false) {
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
    (['Manual blank','No relief'].includes(row.origin) ? row.origin : row.cover || 'Open') +
    (row.charge === 0 ? ' · Combined' : '')+(row.pendingUntil?' · Pending colleague':'')].filter(Boolean).join(' · ');
  const columns = [...slots].sort((a,b) => a - b).map(period => [
    'p' + period, 'P' + period, entry => {
      const box = el('div', null, 'roster-class-slot');
      for (const row of entry.cells.get(period) || []) {
        const cell = button(content(row), () => open(row));
        cell.dataset.dutyCell=row.id;
        cell.setAttribute('aria-label', row.className + ' P' + period + ' · ' + content(row));
        if (row.origin === 'Unfilled') cell.className = 'needs-cover';
        box.append(cell);
      }
      return box;
    }, entry => (entry.cells.get(period) || []).map(content).join('\n'),
  ]);
  if (!refresh) ui.tools.append(el('span', 'Choose a class period to review cover.'));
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

function ruleSource({source = 'Current rules', date, revision} = {}) {
  return [source, date, Number.isSafeInteger(revision) && 'Roster revision ' + revision].filter(Boolean).join(' · ');
}

function appliedRules(policy) {
  const restrictions = Object.entries(policy.employmentRestrictedPeriods)
    .filter(([,ns]) => ns.length).map(([group, ns]) => group + ' ' + ns.map(n => 'P' + n).join(', '));
  const list = items => items.map(item => {
    if (typeof item === 'string') return item;
    return item.value + (item.value.includes('*') && item.type !== 'wildcard' ? ' (exact)' : '');
  }).join(', ') || 'none';
  return [
    'Periods requiring relief · '+(reliefPeriods(policy).map(n=>'P'+n).join(', ') || 'none')+'.',
    'Employment restrictions: ' + (restrictions.join(' | ') || 'none') + '.',
    'Subjects that break consecutive periods: ' + list(policy.consecutiveBreakSubjects) + '.',
    'Search limit: ' + policy.maxComparisons + ' comparisons. A stopped search does not prove no other choice was possible.',
    'No relief subjects: ' + list(policy.noReliefSubjects) + '. Shared cover subjects: ' + list(policy.sharedCoverSubjects) + '.',
  ];
}

const continuityRules = layer => Object.entries(layer.continuity)
  .map(([subject,n])=>subject+' '+n).join(', ') || 'none';

function preferenceGuide(policy) {
  return [...new Set(policy.layers.flatMap(layer=>layer.preferences))]
    .map(key=>ruleLabel(key)+' · '+preferenceDescriptions[key][1]);
}

export function allocationPrompt(rawPolicy, context) {
  const policy = validatePolicy(rawPolicy);
  const limits = value => value ?? 'unlimited';
  return [
    'Explain my relief allocation in plain English using only the supplied, anonymised log.',
    'Identify the date, publication, run, class and period. Quote short supporting entries in order.',
    'Separate automatic choices from peer arrangements and manual assignments or overrides.',
    'For a change, identify the recorded editor, previous choice, new choice and recorded reason. The publisher may be a different person.',
    'State any missing evidence. Never infer an editor or an exclusion from the duty list or from current rules alone.',
    '',
    'Current rules for comparison. The recorded run is the evidence for a past decision.',
    ruleSource(context) + ' · Engine ' + ENGINE_VERSION + ' · Policy ' + policy.version,
    ...appliedRules(policy),
    'The priority group can be smaller than the eligible pool. Missing alternatives do not prove ineligibility.',
    'Keep started periods and protected, manual and peer choices. Fill gaps retains existing assignments except future automatic choices affected by a new report.',
    'Check availability, absence, existing duties, pending peer requests, weekly relief balance and employment limits before preferences.',
    'Use the following layers in order. Limits apply to total periods, relief periods and consecutive periods each day.',
    ...policy.layers.map((layer, i) => {
      const group = layer.groups.map(g => g === 'dailyAdhoc' ? 'Daily ad hoc' : g).join(', ') || 'Empty layer';
      const continuity = continuityRules(layer);
      return (i+1)+'. '+group+' | '+limits(layer.maxTotal)+' total, '+limits(layer.maxRelief)+' relief, '+
        limits(layer.maxConsecutive)+' consecutive. Continuity: '+continuity+'. '+
        (policy.ranking === 'capacity' && layer.spiral ? 'Spiral by relief count. ' : '')+
        'Preferences in order: '+(layer.preferences.map(ruleLabel).join(', ') || 'none')+'.';
    }),
    policy.ranking === 'gap'
      ? 'Rank by remaining relief first, then rotation, then the listed preferences. Daily ad hoc staff without baseline lessons rotate by relief count.'
      : 'Use spiral order where enabled, then the listed preferences.',
    ...preferenceGuide(policy),
    'Staff ID breaks any remaining tie. Explain which limit, preference or tie breaker mattered only if recorded.',
    '',
    'My question: Why was I assigned this period?',
  ].join('\n');
}

export function learn(ui, day, go, folder, context, calculation) {
  const guide = el('section', null, 'roster-guide');
  const policy = validatePolicy(day.policy);
  const rulesHeading=el('h3','Business rules');
  const logHeading=el('h3','Understand an allocation log');
  const jumps=el('nav',null,'guide-jumps');
  jumps.setAttribute('aria-label','How relief works sections');
  function jump(label,target) {
    target.tabIndex=-1;
    return button(label,()=>{
      if (target===calculation) calculation.open=true;
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'start'});
    });
  }
  if (calculation) jumps.append(jump('My calculations',calculation));
  jumps.append(jump('Business rules',rulesHeading),jump('Read a log',logHeading));
  guide.append(jumps);
  if (calculation) guide.append(calculation);
  const layers = el('ol');
  for (const layer of policy.layers) {
    const labels = layer.groups.map(g => g === 'dailyAdhoc' ? 'Daily ad hoc' : g);
    const rules = [[layer.maxTotal, 'total'], [layer.maxRelief, 'relief'], [layer.maxConsecutive, 'in a row']]
      .filter(([limit]) => limit != null).map(([limit, name]) => limit + ' ' + name);
    const entry = el('li');
    entry.append(el('strong', labels.join(', ') || 'Empty layer'), ' · ' + (rules.join(', ') || 'No period limits'));
    entry.append(el('div','Consecutive cover blocks in periods · ' + continuityRules(layer)));
    if (policy.ranking==='capacity' && layer.spiral)
      entry.append(el('div','Consider teachers with fewer relief periods first.'));
    entry.append(el('div','Preferences in order · ' + (layer.preferences.map(ruleLabel).join(', ') || 'none')));
    layers.append(entry);
  }
  const details = el('details');
  details.append(el('summary','Period and subject rules'),...appliedRules(policy).map(rule => el('p',rule)));
  const preferences=el('details');
  preferences.append(el('summary','How preferences work'),...preferenceGuide(policy).map(text=>el('p',text)));
  const actions=el('div',null,'guide-actions');
  actions.append(button('Open allocation log', () => go('Runs')));
  if (!calculation) actions.append(button('Relief calculations', () => go('Relief calculations')));
  if (folder) actions.append(folder);
  guide.append(rulesHeading,
    el('p',ruleSource(context) + ' · Engine ' + ENGINE_VERSION + ' · Policy ' + policy.version),
    el('h4','Who gets picked?'),
    el('p', 'Check each group in order. Skip teachers who are absent, busy or outside their limits. The daily limits below cover all periods, relief periods and consecutive periods.'),
    layers, el('p', policy.ranking === 'capacity'
      ? 'Apply the preferences in the order shown for each group.'
      : 'Start with the most R left. Rotate between teachers who tie, then apply the preferences in order. Daily ad hoc teachers without a baseline go first in their group, starting with the fewest duties.'),
    preferences, details, el('h3', 'When does it run?'),
    el('p', 'On scheduled school days, fill gaps every 30 minutes from 4 pm the day before to 5.30 am. Then run at 5.45, 6, 6.15 and 6.29 am. From 6.30 am the duty team takes over.'),
    logHeading,
    el('p', 'Choose the date, open the published log and find the class and period. Look for the deciding rule and any recorded change. Only the duty team can review alternative candidates in Decision history.'),
    el('p', 'The published log shows the final choice. Decision history shows previous choices and recorded edits. Peer exchange records a colleague arrangement. Published by identifies who released the timetable.'),
    actions,
  );
  const label = el('label', 'Explanation prompt');
  const prompt = el('textarea');
  prompt.rows = 12;
  prompt.readOnly = true;
  prompt.spellcheck = false;
  prompt.value = allocationPrompt(day.policy,context);
  label.append(prompt);
  const status = el('span');
  status.setAttribute('role','status');
  const copy = button('Copy prompt', async () => {
    try {
      await navigator.clipboard.writeText(prompt.value);
      status.textContent = 'Prompt copied.';
    } catch {
      if (!guide.isConnected) return;
      prompt.focus();
      prompt.select();
      status.textContent = 'Use Copy on the selected text.';
    }
  });
  guide.append(el('p','The prompt includes current rules only. Remove names and personal details before sharing any log.'),
    label, copy, status);
  ui.tools.after(guide);
}
