import { button, el } from './ui.js';

const stamp = new Intl.DateTimeFormat('en-SG', {
  timeZone:'Asia/Singapore', dateStyle:'medium', timeStyle:'short',
});

export function currentCancellations(ctx, date) {
  const notice=ctx.waCancellations?.[date];
  const duty=ctx.waDuties?.[date];
  if (!notice?.publication || !notice.removed?.length ||
      (duty && duty.publication!==notice.publication)) return;
  const removed=notice.removed.filter(row=>!duty?.periods?.some(item=>item.period===row.period));
  if (removed.length) return {...notice,removed};
}

// A receipt for a superseded duty does not confirm that a cancellation
// reached the teacher. There is no separate cancellation receipt in V2.
export function cancellationCard(date, notice) {
  const article=el('article',null,'relief-cancelled');
  article.append(el('strong','Relief cancelled · '+date+' · '+notice.removed.map(r=>'P'+r.period).join(', ')),
    el('p','Follow your current timetable for these periods. Check any remaining relief duties separately.'));
  const groups=new Map();
  for (const {period,publishedAt,earlierAcknowledgedAt} of notice.removed) {
    const evidence=[publishedAt && 'Publication saved '+stamp.format(publishedAt)+' SGT',
      earlierAcknowledgedAt && 'Earlier publication acknowledged '+stamp.format(earlierAcknowledgedAt)+' SGT']
      .filter(Boolean).join(' · ');
    if (!evidence) continue;
    if (!groups.has(evidence)) groups.set(evidence,[]);
    groups.get(evidence).push('P'+period);
  }
  for (const [label,periods] of groups) article.append(el('p',periods.join(', ')+' · '+label,'hint'));
  if (notice.removed.some(row=>row.earlierAcknowledgedAt))
    article.append(el('p','The earlier receipt applies only to the previous duties.','hint'));
  return article;
}

export function cancellationHistory(content, ctx, today, selected) {
  const dates=Object.keys(ctx.waCancellations || {}).filter(day=>day!==selected && currentCancellations(ctx,day)).sort();
  for (const day of dates.filter(d=>d>=today))
    content.append(cancellationCard(day,currentCancellations(ctx,day)));
  const earlier=dates.filter(d=>d<today).reverse();
  if (!earlier.length) return;
  const history=el('details');
  history.append(el('summary','Past cancellations · '+earlier.length));
  let offset=0;
  const more=button('Show more cancellations',add);
  function add() {
    more.remove();
    for (const day of earlier.slice(offset,offset+30)) {
      const notice=currentCancellations(ctx,day);
      if (notice) history.append(cancellationCard(day,notice));
    }
    offset+=30;
    if (offset<earlier.length) history.append(more);
  }
  history.ontoggle=()=>{if (history.open && !offset) add();};
  content.append(history);
}
