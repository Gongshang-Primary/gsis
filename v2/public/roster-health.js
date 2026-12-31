import {button,el} from './ui.js';

const time = ms => new Date(ms).toLocaleString('en-SG',{
  timeZone:'Asia/Singapore', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', hourCycle:'h23',
});

export async function health(ui,ctx,render) {
  const status = el('p','Checking the scheduler…');
  ui.tools.replaceChildren(button('Check again',()=>render()),status);
  try {
    const result = await ctx.rosterHealth();
    if (!status.isConnected) return;
    const {next,slots,checked,revision,receipts,records,bytes} = result;
    status.textContent = 'Checked ' + time(checked) + ' SGT · Revision ' + revision +
      (next ? ' · Next draft check ' + time(next) : ' · Waiting for a saved roster');
    ui.tools.append(el('p', records + ' records · ' + (bytes / 1048576).toFixed(2) +
      ' MB of roster data · ' + receipts + ' report receipts'));
    if (slots[0]?.outcome === 'failed')
      ui.tools.append(el('strong','Draft failed. Check the timetable, then fill gaps in Assign Relief.'));
    if (!slots.length) ui.tools.append(el('p','No draft checks recorded yet.'));
    ui.render('Recent draft checks',slots.map(r=>({
      id:String(r.slot), at:time(r.slot), date:r.target, result:r.outcome === 'draft' ? 'Draft saved' : r.outcome,
    })),[['at','Checked (SGT)'],['date','Roster date'],['result','Outcome']]);
  } catch (error) {
    if (status.isConnected) status.textContent = error.message;
  }
}
