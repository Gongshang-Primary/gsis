import { button, el, modal } from './ui.js';
import { installTableScroll } from './table.js';
import { dateLabel } from './roster-personal-timetable.js';

function periodCell(cell, row) {
  cell.append(el('strong', 'P' + row.period));
  // Only a recorded interval has two unqualified bells. Keep the full
  // explanation for a changed interval, a reference clock or a missing one.
  const issued = /^(\d\d:\d\d) to (\d\d:\d\d)$/.exec(row.time);
  const hours = el('small');
  if (issued) hours.append(issued[1], el('br'), issued[2]);
  else hours.textContent = row.time;
  cell.append(hours);
}

function lessonCell(cell, row) {
  // The personal projection supplies the class and TG labels, including
  // shared rooms. A class name alone does not establish a teaching group.
  cell.append(el('strong', row.subject || 'Subject not recorded'));
  const place = [row.className, row.venue].filter(Boolean).join(' / ');
  if (place) cell.append(el('span', place));
  if (!row.className) cell.append(el('small', 'Class or TG not recorded', 'hint'));
  if (!row.venue) cell.append(el('small', 'Venue not recorded', 'hint'));
}

export function assignmentDetails(row) {
  const author=row.author || row.assignedBy;
  if (!row.decision) return el('span',author);
  const host=el('div',author);
  host.append(el('br'),button('Why this duty?',()=>{
    const dialog=modal('P'+row.period+' · '+[row.className,row.subject].filter(Boolean).join(' · '));
    dialog.add(el('strong',[row.time,row.venue].filter(Boolean).join(' · ')));
    for (const line of row.decision.split('\n'))
      dialog.add(el('p',line,'allocation-log'));
    dialog.show();
  }));
  return host;
}

export function personalDutyTable(title, days, personalDuties) {
  const wrap = el('div', null, 'table-scroll');
  const table = el('table', null, 'ops-duty-table');
  table.setAttribute('aria-label', title);
  const heading = table.createTHead().insertRow();
  for (const label of ['Date', 'Period and time', 'Class / TG / venue', 'Assigned By', 'Relief instructions']) {
    const cell = el('th', label);
    cell.scope = 'col';
    heading.append(cell);
  }
  for (const {date, rows, publication} of days) {
    const body = table.createTBody();
    const label = dateLabel(date);
    for (const row of rows) {
      const tr = body.insertRow();
      const day = el('time', label);
      day.dateTime = date;
      tr.insertCell().append(day);
      periodCell(tr.insertCell(), row);
      lessonCell(tr.insertCell(), row);
      const assigned=tr.insertCell();
      if (row.decision) assigned.append(assignmentDetails(row));
      else assigned.textContent=row.author || row.assignedBy || '';
      const text = tr.insertCell();
      text.className = 'ops-text';
      if (row.instruction) text.textContent = row.instruction;
      else text.append(el('small', 'No instructions recorded.', 'hint'));
    }
    // A receipt is for one publication, not one period. Keep the warnings
    // and review action together without obscuring the lesson columns.
    const footer = body.insertRow().insertCell();
    footer.colSpan = heading.cells.length;
    footer.className = 'duty-publication';
    const controls = el('div');
    controls.append(el('small', publication, 'hint'));
    personalDuties(date, controls);
    footer.append(controls);
  }
  wrap.append(table);
  installTableScroll(wrap, table);
  return wrap;
}
