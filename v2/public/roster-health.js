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
  const status=el('p'), months=el('div',null,'toolbar');
  const title=el('h3'), records=el('ol'), explanation=el('p');
  const sources={
    checks:['Scheduled checks','Each check shows the outcome at the time the scheduler ran.'],
    reports:['Absence report receipts','The receipt matches the Roster history at that revision. A later change may have replaced it.'],
    mail:['Daily mail receipts','Only accepted or blocked mail linked to the original release is shown. Acceptance by the relay does not confirm delivery.'],
  };
  const picker=el('select'),label=el('label','Record type');
  for (const [kind,[name]] of Object.entries(sources)) {
    picker.add(new Option(name,kind));
  }
  label.append(picker);
  picker.onchange=()=>load();
  status.setAttribute('role','status');
  d.add(el('p','Records older than 30 days are grouped by Singapore month. The full records stay in place to prevent duplicate runs.'),
    label,explanation,months,title,status,records);
  d.show();
  async function load(month,before) {
    const kind=picker.value;
    const [name,hint]=sources[kind];
    d.error.textContent='';
    months.inert=true;
    picker.disabled=true;
    explanation.textContent=hint;
    if (!month) months.replaceChildren();
    if (!before) {
      records.replaceChildren();
      title.textContent='';
    }
    status.textContent='Loading…';
    try {
      const result=await ctx.schedulerArchive(month,before,kind);
      if (!status.isConnected) return;
      if (result.kind!==kind || result.month!==month || !Array.isArray(month?result.rows:result.months))
        throw Error('The requested records could not be verified. Reload Roster and try again.');
      if (!month) {
        status.textContent=result.months.length?'Choose a month.':'No '+name.toLowerCase()+' older than 30 days.';
        for (const item of result.months)
          months.append(button(item.month+' · '+item.total,()=>load(item.month)));
        return;
      }
      title.textContent=month+' · '+name;
      for (const row of result.rows) {
        const reference=kind==='reports'?'Revision '+row.revision:'Roster date '+row.target;
        const audience=kind==='mail'?' · '+row.people+' '+(row.people===1?'recipient':'recipients'):'';
        records.append(el('li',time(row.slot)+' SGT · '+reference+' · '+row.outcome+audience));
      }
      status.textContent=records.childElementCount+' records shown.';
      if (result.next) status.append(' ',button('More records',()=>load(month,result.next)));
    } catch(error) {
      records.replaceChildren();
      months.replaceChildren();
      title.textContent='';
      d.error.textContent=error.message;
      status.replaceChildren(button('Retry',()=>load()));
    } finally {
      picker.disabled=false;
      months.inert=false;
    }
  }
  load();
}
