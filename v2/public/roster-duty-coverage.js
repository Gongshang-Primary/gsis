import { installTableScroll } from './table.js';
import { dutyCaption, dutyDates } from './roster-duty-periods.js';
import { el, modal } from './ui.js';

// Form runs over the selected dates. A skipped date neither contributes
// to the total nor interrupts an otherwise unchanged team.
export function dutyCoverage(schedule, contacts, from, to, options = {}) {
  // The editor restricts past ranges. Reviewing history makes no change.
  const dates = dutyDates(from,to,options,from);
  const names = new Map();
  for (const contact of contacts || []) {
    const email = contact.email?.trim().toLowerCase();
    if (!email) continue;
    names.set(email,names.has(email) ? null : contact.name?.trim());
  }
  const runs = [];
  let covered = 0, previous;
  for (const date of dates) {
    const team = [...new Set((schedule?.[date] || []).map(email=>email.trim().toLowerCase()))].sort();
    const key = JSON.stringify(team);
    if (team.length) covered++;
    if (key !== previous) {
      runs.push({start:date,end:date,count:1,officers:team.map(email=>names.get(email) || email)});
      previous = key;
    } else {
      const current = runs.at(-1);
      current.end = date;
      current.count++;
    }
  }
  return {selected:dates.length,covered,uncovered:dates.length-covered,runs};
}

export function reviewDutyCoverage(ctx, date) {
  const allowed = () => !ctx.offline && ['admin','power'].includes(ctx.user?.role);
  if (!allowed()) return;
  const dialog = modal('SMC duty coverage',true);
  const year = date.slice(0,4);
  const start = dialog.field('Start date',year+'-01-01','date');
  const end = dialog.field('End date',year+'-12-31','date');
  const weekdays = dialog.field('Weekdays only','','checkbox');
  const filters = el('div',null,'duty-coverage-filters');
  filters.append(start.parentElement,end.parentElement,weekdays.parentElement);
  const label = el('label','Skip dates');
  const skip = el('textarea');
  skip.rows = 2;
  skip.placeholder = 'YYYY-MM-DD, separated by commas or lines';
  label.append(skip);
  const caption=el('strong',null,'duty-caption');
  const totals = el('strong');
  totals.setAttribute('role','status');
  const list = el('div',null,'duty-coverage-list');
  list.tabIndex = 0;
  list.setAttribute('role','region');
  list.setAttribute('aria-label','Duty periods and gaps');
  const table = el('table');
  table.setAttribute('aria-label','SMC duty periods');
  const header = table.createTHead().insertRow();
  for (const title of ['Start date','End date','Dates','SMC on duty']) {
    const th = el('th',title);
    th.scope = 'col';
    header.append(th);
  }
  const body = table.createTBody();
  list.append(table);
  installTableScroll(list, table);
  function update() {
    if (!allowed()) return dialog.close();
    caption.textContent = dutyCaption(start.value,end.value);
    totals.textContent = dialog.error.textContent = '';
    body.replaceChildren();
    list.hidden = true;
    let result;
    try {
      result = dutyCoverage(ctx.data.onDuty,ctx.absenceContacts,start.value,end.value,
        {weekdays:weekdays.checked,exclude:skip.value});
    } catch (error) {
      dialog.error.textContent = error.message;
      return;
    }
    const {selected,covered,uncovered,runs} = result;
    totals.textContent = selected+' selected · '+covered+' covered · '+uncovered+' uncovered';
    for (const run of runs) {
      const tr = body.insertRow();
      for (const value of [run.start,run.end,run.count]) tr.insertCell().textContent = value;
      const staff = tr.insertCell();
      if (run.officers.length) staff.textContent = run.officers.join(', ');
      else {
        tr.className = 'uncovered';
        staff.append(el('strong','Uncovered'));
      }
    }
    list.hidden = false;
    list.scrollTop = 0;
  }
  for (const field of [start,end,weekdays,skip]) field.addEventListener('input',update);
  dialog.add(el('p','Read only. Includes both dates. Enter holidays or closures to skip.'),
    filters,caption,label,totals,list);
  update();
  dialog.show();
}
