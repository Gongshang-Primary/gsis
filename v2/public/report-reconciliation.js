import { modal, el } from './ui.js';
import { privateDialog } from './report-evidence.js';
import { selectedHours } from './roster-report-hours.js';

const periods=values=>values?.length ? values.map(p=>'P'+p).join(', ') : 'None';
const time=row=>row.periods ? periods(row.periods) : row.start ? row.start+' to '+row.end : 'All day';
function description(row) {
  return [time(row),row.typeLabel,row.otherReason,
    row.reliefRequired===false ? 'No relief required' : 'Relief required',
    row.hasInstructions && 'Instructions on file'].filter(Boolean).join(' · ');
}

function comparison(change,input) {
  const section=el('section',null,'absence-comparison');
  section.append(el('h3',change.email+' · '+change.date));
  for (const row of change.reports) section.append(el('p','Saved · '+description(row)));
  if (change.proposed) section.append(el('p','Proposed · '+description(change.proposed)));
  const table=el('table');
  table.setAttribute('aria-label','Effective periods for '+change.email+' on '+change.date);
  for (const [label,values] of [['Before',change.existing],['After',change.effective],
      ['Added',change.added],['Released',change.removed]]) {
    const line=table.insertRow();
    const th=el('th',label);
    th.scope='row';
    line.append(th,el('td',periods(values)));
    if (values.length && label==='Released') line.className='ops-warning';
  }
  section.append(table);
  if (change.unchanged) section.append(el('p','Already covered. No new record for this teacher and date.','hint'));
  if (change.different) section.append(el('p',
    'Details differ. Saving keeps the other report, including its reason, instructions and relief choice. '+
    'To correct that report, go back and choose Edit existing.','ops-warning'));
  if (change.removed.length) section.append(el('p',
    'These periods will no longer be reported absent. Confirmed cover stays in place.','ops-warning'));
  if (change.confirmed.length) section.append(el('p','Already confirmed on the timetable · '+periods(change.confirmed)+
    '. Check Lesson cover separately before changing duties.','ops-warning'));
  if (change.source==='unlinked') section.append(el('p','No verified timetable link for this date. You can still report your absence.','hint'));
  else if (!input.cancel) section.append(el('p','Matching lessons on the '+change.source+' · '+periods(change.lessons),'hint'));
  return section;
}

// No new request ID until the reporter accepts. A stale comparison must
// never replace the original form or its instruction drafts.
export async function combinedReview(ctx,input,label) {
  const original=structuredClone(input);
  const records=new Map((ctx.data.absenceCalendar || []).map(row=>[row.id,row]));
  const before=input.ids ? input.ids.map(id=>records.get(id)) : records.get(input.id);
  const revision=ctx.revision;
  const dialog=modal('Review combined absence',true);
  const active=privateDialog(dialog,ctx);
  const node=dialog.actions.closest('dialog');
  const status=el('p','Checking the latest reports and timetable…','hint');
  status.setAttribute('role','status');
  dialog.add(status);
  dialog.show();
  let approved;
  const closed=new Promise(resolve=>node.addEventListener('close',()=>resolve(approved),{once:true}));
  try {
    const result=await ctx.previewAbsence({absenceEntry:original,before,revision,
      ...(input.periods && ctx.periodStarts && {reviewedHours:selectedHours(input.periods,ctx.periodStarts)})});
    if (!active()) return;
    if (!result?.review || !result.changes?.length) throw Error('Refresh Roster and review these reports again.');
    status.textContent=result.unchanged ? 'Already covered. Nothing was saved twice.' :
      'Periods show the combined effect of all reports. This step does not assign, release or publish relief.';
    const body=el('div',null,'absence-comparisons');
    for (const change of result.changes) body.append(comparison(change,original));
    dialog.add(body);
    if (!result.unchanged) dialog.submit(label,()=>{
      if (!active() || revision!==ctx.revision || JSON.stringify(original)!==JSON.stringify(input))
        throw Error('The report changed. Go back and review again.');
      approved={...original,reconcile:result.review};
    },'Go back');
  } catch (e) {
    if (active()) { status.textContent='Nothing saved.'; dialog.error.textContent=e.message; }
  }
  return closed;
}
