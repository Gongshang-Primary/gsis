import { schoolInterval } from './roster-period-time.js';
import { el } from './ui.js';

function recordedTime(row, period) {
  if (!row?.periodTimes || Array.isArray(row.periodTimes)) return '';
  const time = row.periodTimes[period];
  if (typeof time !== 'string' || !row.periods?.includes(period)) return '';
  const [start, end] = time.split(' to ');
  if (!end || period < 16 && end === '24:00') return '';
  // The next start is part of this period's evidence. Adjacent selections
  // can come from different edits, so do not join them into a new timetable.
  return schoolInterval({[period]:start, [period+1]:end},period) === time ? time : '';
}

// Earlier reports have no original clock. A period added on a later edit
// must never backfill its neighbours with the new school timetable.
export function selectedHours(periods, starts, previous) {
  const times = {};
  if (!Array.isArray(periods) || periods.length>17) return times;
  for (const period of periods) {
    if (!Number.isInteger(period) || period<0 || period>16) continue;
    const time = previous?.periods?.includes(period)
      ? recordedTime(previous,period) : schoolInterval(starts,period);
    if (time) times[period] = time;
  }
  return times;
}

export function validReportHours(row) {
  const times = row.periodTimes;
  if (times === undefined) return true;
  if (!Array.isArray(row.periods) || row.start || row.end ||
      new Set(row.periods).size !== row.periods.length ||
      row.periods.some(p=>!Number.isInteger(p) || p<0 || p>16) ||
      !times || typeof times !== 'object' || Array.isArray(times)) return false;
  const keys = Object.keys(times);
  return keys.length > 0 && keys.every(key =>
    /^(?:[0-9]|1[0-6])$/.test(key) && recordedTime(row,Number(key)));
}

export function reportClockComparison(row, starts, periods = row.periods) {
  return (periods || []).filter(period => row.periods?.includes(period)).map(period => {
    const recorded = recordedTime(row,period);
    const current = schoolInterval(starts,period);
    return {period, recorded, current, changed:!!(recorded && current && recorded !== current)};
  });
}

export function reportClockPanel(row, starts, periods = row.periods) {
  const rows = reportClockComparison(row,starts,periods);
  if (!rows.length) return null;
  const panel = el('section',null,'report-clock');
  const changed = rows.filter(item => item.changed).map(item => 'P'+item.period);
  if (changed.length) panel.append(el('p','Bell times changed for '+changed.join(', ')+
    '. The report still follows the period numbers. Reported hours reflect the timetable when each period was selected.','report-clock-change'));
  if (rows.some(item => !item.recorded))
    panel.append(el('p','Where earlier times were not recorded, only the current timetable is shown.','hint'));
  const table = el('table');
  table.append(el('caption','Period times in Singapore'));
  const head = table.createTHead().insertRow();
  for (const title of ['Period','Reported','Current']) {
    const cell = el('th',title);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = table.createTBody();
  for (const {period,recorded,current,changed} of rows) {
    const line = body.insertRow();
    const number = el('th','P'+period);
    number.scope = 'row';
    line.append(number,el('td',recorded || 'Not recorded'),el('td',current || 'Unavailable'));
    if (changed) line.className = 'report-clock-change';
  }
  panel.append(table);
  return panel;
}
