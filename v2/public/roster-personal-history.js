import { button, el } from './ui.js';
import { dateLabel } from './roster-personal-timetable.js';
import { publicationLabel } from './roster-publication-label.js';

const format = new Intl.DateTimeFormat('en-SG',{
  dateStyle:'medium',timeStyle:'medium',timeZone:'Asia/Singapore',
});

function entry(row) {
  const item=el('details');
  const kind=row.latest ? 'Published duty' : 'Earlier published duty';
  const receipt=!row.acknowledgedAt ? 'No recorded duty receipt' :
    (row.acknowledgedAt<row.publishedAt ? 'Earlier receipt carried forward' : 'Recorded duty receipt')+
    ' · '+format.format(row.acknowledgedAt)+' SGT';
  const summary=el('summary',[dateLabel(row.date),'P'+row.period,kind,receipt].join(' · '));
  const lesson=[row.time || 'Time not recorded',row.subject || 'Subject not recorded',
    row.className || 'Class or TG not recorded',row.venue || 'Venue not recorded',
    row.combined && 'Combined'].filter(Boolean).join(' · ');
  item.append(summary,el('p',lesson),el('p',publicationLabel({id:row.publication,publishedAt:row.publishedAt}),'hint'));
  if (row.directions.length) {
    item.append(el('strong','Published SMC directions'));
    for (const direction of row.directions) item.append(el('p',direction,'ops-text'));
  } else item.append(el('p','No matching SMC direction recorded.','hint'));
  return item;
}

export function personalHistoryPanel(ctx) {
  const {email,role}=ctx.user, revision=ctx.revision;
  const panel=el('details',null,'ops-notification-history');
  panel.style.overflowWrap='anywhere';
  const body=el('div'), list=el('div'), controls=el('div');
  controls.setAttribute('role','status');
  panel.append(el('summary','My published duty history'),body);
  const scope=el('p','Your visible V2 duty publications. Earlier Google records and messages are separate. '+
    'A recorded receipt covers that publication’s duties. It does not confirm delivery or completion. '+
    'Original teacher notes cannot be verified here.','hint');
  let generation=0, busy=false;
  const seen=new Set();
  const current=()=>ctx.user?.email===email && ctx.user?.role===role && ctx.revision===revision;
  function reset() {
    generation++;
    busy=false;
    seen.clear();
    list.replaceChildren();
    controls.replaceChildren();
    body.replaceChildren();
  }
  function refresh() {
    reset();
    body.append(el('p','Refresh Roster before reviewing earlier duties.','hint'));
  }
  async function load(after) {
    if (busy || !panel.open || !panel.isConnected) return;
    if (!current()) return refresh();
    const request=++generation;
    busy=true;
    controls.replaceChildren(el('p','Loading duty history…','hint'));
    try {
      const page=await ctx.personalHistory(revision,after);
      if (generation!==request || !panel.open || !panel.isConnected) return;
      if (!current() || page.revision!==revision) return refresh();
      const rows=page.entries.map(row=>[row.publication+':'+row.period,entry(row)]);
      for (const [key,node] of rows) if (!seen.has(key)) {
        seen.add(key);
        list.append(node);
      }
      controls.replaceChildren();
      if (page.next && page.next!==after)
        controls.append(button('Earlier publications',()=>load(page.next)));
      else controls.append(el('p',seen.size ? 'Earlier records cannot be verified here.' :
        'No verified duty publications to show. Earlier records cannot be verified here.','hint'));
    } catch (error) {
      if (generation!==request || !panel.open || !panel.isConnected) return;
      if (!current() || [401,403,409].includes(error.status)) return refresh();
      controls.replaceChildren(el('p','Duty history could not load.','hint'),button('Retry',()=>load(after)));
    } finally {
      if (generation===request) busy=false;
    }
  }
  panel.ontoggle=()=>{
    reset();
    if (!panel.open) return;
    body.append(scope,list,controls);
    load();
  };
  panel.addEventListener('toggle',event=>{
    if (event.target!==panel && !current()) refresh();
  },true);
  return panel;
}
