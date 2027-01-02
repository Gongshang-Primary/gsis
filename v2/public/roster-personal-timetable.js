import { currentCancellations } from './roster-cancellations.js';
import { today } from './suite-calendar-ui.js';
import { personalDay } from './roster-personal-day.js';
import { button, el } from './ui.js';
import { installTableScroll } from './table.js';

export const dateLabel = date => {
  const day = new Date(date+'T12:00:00Z');
  return day.toLocaleDateString('en-GB',{dateStyle:'medium',timeZone:'UTC'}) +
    ' ('+day.toLocaleDateString('en-GB',{weekday:'short',timeZone:'UTC'})+')';
};
const currentRelease = (ctx,date) =>
  ctx.waDuties?.[date]?.publication || currentCancellations(ctx,date)?.publication;

// The two rows share one set of period columns, as in Classic renderDaily.
// Do not present an unknown baseline as a change to a free period.
export function renderPersonalGrid(body,daily,appliedVersion,publication,source) {
  const {date,periods,baseline,modified,baselineKnown,linked} = daily;
  const regular=source==='baseline';
  const simulated=source==='simulation';
  const label = simulated ? 'Simulated release '+publication : regular ? 'Baseline timetable' :
    appliedVersion && !publication ? (date===today() ? 'Today’s applied timetable' : 'Applied timetable')+' · v'+appliedVersion :
    date===today() ? 'Today’s published timetable' : 'Published timetable';
  const wrap = el('div',null,'table-scroll');
  const table = el('table',null,'ops-teacher-overlay ops-daily-overlay');
  table.append(el('caption',(daily.name || 'Your timetable')+' · '+date));
  const header=table.createTHead().insertRow();
  header.append(el('th','Timetable','timetable-day'));
  for (const {period,start,end} of periods) {
    const cell=el('th','P'+period);
    cell.scope='col';
    const hours=el('small');
    if (start && end) hours.append(start,el('br'),end);
    else hours.textContent='Time not recorded';
    cell.append(hours);
    header.append(cell);
  }
  const unmatched=new Set(daily.unmatchedPeriods);
  const rows=table.createTBody();
  const key=cell=>JSON.stringify(cell.map(value=>value.trim()));
  for (const updated of [true,false]) {
    const row=rows.insertRow();
    const heading=el('th',updated?label:'Usual baseline','timetable-day');
    heading.scope='row';
    row.append(heading);
    for (const {period} of periods) {
      const details=(updated?modified:baseline).cells[period];
      const cell=row.insertCell();
      for (const text of details.filter(Boolean)) {
        if (cell.childNodes.length) cell.append(el('br'));
        cell.append(text);
      }
      if (!updated && unmatched.has(period)) cell.append(el('small','No matching time','hint'));
      if (updated && baselineKnown && !unmatched.has(period) && key(details)!==key(baseline.cells[period])) {
        cell.className='published-overlay';
        cell.dataset.timetableChanged='true';
        cell.append(el('small','Changed','ops-change-label'));
      }
    }
  }
  wrap.append(table);
  const message=simulated ? 'This copy includes simulated absences and cover.' : regular ? 'The saved baseline is shown. Relief duties are released separately.' :
    appliedVersion ? 'Applied timetable v'+appliedVersion+' is visible to Roster users. '+
    (publication ? 'This view also includes released absences and relief.' : 'Relief assignments are released separately.') :
    label+' includes suspended timetable, absence and relief changes.';
  body.replaceChildren(wrap,el('p',message+' The usual baseline is aligned below for comparison.','hint'));
  const hints=[];
  if (!regular && linked && baselineKnown) {
    if (daily.baselineSource==='upload')
      hints.push(appliedVersion && !publication ? 'Usual baseline shows the upload used to start this plan.' : 'Usual baseline shows the uploaded timetable saved with this publication.');
    else if (daily.baselineSource==='working')
      hints.push('Usual baseline shows the working timetable used to start this STAPLER plan.');
    else hints.push(appliedVersion ? 'The starting timetable source could not be verified.' : 'Usual baseline was saved with this publication. Its source could not be verified.');
  }
  if (!linked) hints.push('No verified publication for this account and date. Blank cells do not confirm availability.');
  else if (!baselineKnown) hints.push(appliedVersion ? 'The original baseline is unavailable for this plan.' : 'The original baseline was not recorded for this publication.');
  else if (unmatched.size) hints.push('School times changed or could not be verified. Only periods with the same start and end times are compared.');
  else if (![...modified.cells,...baseline.cells].some(cell=>cell.some(Boolean)))
    hints.push(regular ? 'No baseline lessons are listed for you on this date.' :
      appliedVersion ? 'No lessons or released changes are shown for you.' : 'This publication has no lessons, absences or relief for you.');
  if (daily.clock==='reference') hints.push('Current school times are shown for reference.');
  if (hints.length) body.append(el('p',hints.join(' '),'hint'));
  installTableScroll(wrap,table);
}

export function personalTimetable(content,ctx,date,publication,suspensionOnly=false,reviewReady) {
  const expected=publication ?? currentRelease(ctx,date);
  const host=el('section'), body=el('div');
  const revision=ctx.revision, owner=ctx.user?.email, role=ctx.user?.role;
  host.append(el('h3','Your timetable · '+dateLabel(date)),body);
  content.prepend(host);
  async function load() {
    body.replaceChildren(el('p','Loading your timetable…','hint'));
    try {
      const reply=publication ? await ctx.teacherPattern(date,undefined,'mine',publication)
        : await ctx.teacherPattern(date,undefined,'mine');
      if (!host.isConnected) return;
      if (ctx.revision!==revision || ctx.user?.email!==owner || ctx.user?.role!==role ||
          (reply.revision!==undefined && reply.revision!==revision) ||
          currentRelease(ctx,date)!==expected || (expected && reply.publication!==expected) ||
          (reply.daily && reply.daily.date!==date) || (reply.day && reply.day.date!==date))
        return body.replaceChildren(el('p','The roster changed. Refresh before comparing your timetable.','hint'));
      const applied=Number.isSafeInteger(reply.appliedVersion) && reply.appliedVersion>0 ? reply.appliedVersion : null;
      if (reviewReady && (!reply.daily?.linked || !reply.suspendedTimetable))
        return body.replaceChildren(el('p','Check the released timetable with the duty officer before acknowledging.','ops-warning'));
      if (suspensionOnly && (!reply.suspendedTimetable || !reply.daily?.linked || !(reply.publication || applied)))
        return body.replaceChildren(el('p','No published suspended timetable is linked to your account for this date.','hint'));
      // Older servers return the same authorised personal view without a
      // comparison. Do not infer an original row from a modified one.
      const duty=ctx.waDuties?.[date];
      const daily=reply.daily || personalDay({date,day:reply.day,duties:duty?.periods,
        periodTimes:duty?.periodTimes,starts:ctx.periodStarts});
      renderPersonalGrid(body,daily,applied,reply.publication,reply.source);
      if (publication && reply.suspendedTimetable)
        body.append(el('p','This shows the timetable at release. Check Timetable for later changes.','hint'));
      reviewReady?.();
    } catch {
      if (host.isConnected) body.replaceChildren(el('p','The timetable could not load.','hint'),
        button('Retry timetable',load));
    }
  }
  load();
}
