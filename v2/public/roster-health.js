import {button,el,modal} from './ui.js';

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
    if (ctx.schedulerArchive) ui.tools.append(button('Storage and monthly checks',()=>archive(ctx)));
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

function archive(ctx) {
  const d=modal('Storage and monthly checks',true);
  const status=el('p','Loading earlier checks…'), months=el('div',null,'toolbar');
  const title=el('h3'), records=el('ol');
  status.setAttribute('role','status');
  d.add(el('p','Scheduler checks older than 30 days are grouped by Singapore month. The full records stay in place to prevent duplicate runs. Opening a month changes no rosters, receipts or pending work.'),
    months,title,status,records);
  d.show();
  async function load(month,before) {
    d.error.textContent='';
    months.inert=true;
    if (!before) records.replaceChildren();
    status.textContent='Loading…';
    try {
      const result=await ctx.schedulerArchive(month,before);
      if (!status.isConnected) return;
      if (!month) {
        status.textContent=result.months.length?'Choose a month.':'No checks older than 30 days.';
        for (const item of result.months)
          months.append(button(item.month+' · '+item.total,()=>load(item.month)));
        return;
      }
      title.textContent=month+' · Scheduled checks';
      for (const row of result.rows)
        records.append(el('li',time(row.slot)+' SGT · Roster date '+row.target+' · '+row.outcome));
      status.textContent=records.childElementCount+' checks shown.';
      if (result.next) status.append(' ',button('More records',()=>load(month,result.next)));
    } catch(error) {
      records.replaceChildren();
      months.replaceChildren();
      title.textContent='';
      d.error.textContent=error.message;
      status.replaceChildren(button('Retry',()=>load()));
    } finally { months.inert=false; }
  }
  load();
}
