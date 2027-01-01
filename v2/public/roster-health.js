import {button,el} from './ui.js';

const time = ms => new Date(ms).toLocaleString('en-SG',{
  timeZone:'Asia/Singapore', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
});

const dayLabel = date => new Date(date+'T00:00:00Z').toLocaleDateString('en-GB',{
  timeZone:'UTC', weekday:'short', day:'numeric', month:'short', year:'numeric',
});

export function timetableStatus(date, current, historical = false) {
  const weekday = new Date(date+'T00:00:00Z').getUTCDay();
  const weekend = weekday === 0 || weekday === 6;
  const label = dayLabel(date) + (weekend ? ' (weekend)' : '');
  if (!historical && current?.configured) return 'Timetable saved for ' + label + '.';
  const missing = 'No active timetable for ' + label + (historical ? ' at check time.' : '.');
  if (!current) return missing;
  if (current.configured) return missing + ' A timetable is now saved for this date.';
  return missing + (current.nextSaved
    ? ' Next saved timetable: ' + dayLabel(current.nextSaved) + '.'
    : ' No later active timetable is saved.');
}

export async function health(ui,ctx,render) {
  const status = el('p','Checking the scheduler…');
  ui.tools.replaceChildren(button('Check again',()=>render()),status);
  try {
    const result = await ctx.rosterHealth();
    if (!status.isConnected) return;
    const {next,slots,checked,revision,receipts,records,bytes} = result;
    status.textContent = 'Checked ' + time(checked) + ' SGT · Revision ' + revision +
      (next ? ' · Next draft check ' + time(next) : ' · Waiting for a saved roster');
    if (result.target) ui.tools.append(el('p','Next roster check · ' +
      timetableStatus(result.target,result.timetable?.[result.target])));
    if (slots.some(row => row.outcome === 'no timetable') || (result.target && !result.timetable?.[result.target]?.configured))
      ui.tools.append(el('p','Each check covers one roster date. An uploaded baseline can cover other days. ' +
        'If you expected lessons, check Baseline Timetable › Roster days for that date, closures and suspended lessons.', 'hint'));
    ui.tools.append(el('p', records + ' records · ' + (bytes / 1048576).toFixed(2) +
      ' MB of roster data · ' + receipts + ' report receipts'));
    if (slots[0]?.outcome === 'failed')
      ui.tools.append(el('strong','Draft failed. Check the timetable, then fill gaps in Assign Relief.'));
    if (!slots.length) ui.tools.append(el('p','No draft checks recorded yet.'));
    ui.render('Recent draft checks',slots.map(r=>({
      id:String(r.slot), at:time(r.slot), date:r.target, result:r.outcome === 'no timetable'
        ? timetableStatus(r.target,result.timetable?.[r.target],true)
        : r.outcome === 'draft' ? 'Draft saved' : r.outcome,
    })),[['at','Checked (SGT)'],['date','Roster date'],['result','Outcome']]);
  } catch (error) {
    if (status.isConnected) status.textContent = error.message;
  }
}
