import { el, modal } from './ui.js';
import { absenceEvidence, classicDuties, weeklyEvidence } from './roster-history-evidence.js';
import { compareHistory, historyJson } from './roster-history.js';
import { historyWorkbook } from './roster-history-workbook.js';
import { requireThat } from './suite-roster-policy.js';

function table(headings,rows) {
  const box=el('div',null,'opening-preview');
  const grid=el('table'), header=grid.createTHead().insertRow(), body=grid.createTBody();
  box.tabIndex=0;
  grid.style.minWidth=headings.length*6+'rem';
  for (const label of headings) header.append(el('th',label));
  for (const values of rows) {
    const row=body.insertRow();
    for (const [i,value] of values.entries()) row.append(el(i?'td':'th',value));
  }
  box.append(grid);
  return box;
}

function detail(results,title,headings,rows) {
  if (!rows.length) return;
  const panel=el('details'),body=el('div'),more=el('button','Show more');
  panel.append(el('summary',title+' · '+rows.length),body,more);
  let offset=0;
  function append(){
    body.append(table(headings,rows.slice(offset,offset+50)));
    offset+=50;
    more.hidden=offset>=rows.length;
  }
  more.type='button';
  more.onclick=append;
  panel.ontoggle=()=>{if (panel.open && !offset) append();};
  results.append(panel);
}

function display(results,source,summary) {
  const {days,weeks,ranking}=source;
  results.append(el('h3',source.source),
    el('p',source.from+' to '+source.to+' · Checked '+new Date(source.checkedAt).toLocaleString('en-SG',
      {timeZone:'Asia/Singapore'})+' SGT'));
  if (source.warnings) results.append(el('p','Classic included coverage notes. Review the original file before using its figures.','ops-warning'));
  if (days.length) {
    const rows=compareHistory(source,summary);
    const comparable=rows.filter(r=>!['Check Classic coverage','V2 unavailable'].includes(r.result));
    const different=comparable.filter(r=>r.result!=='Same counts').length;
    results.append(el('strong',comparable.length+' of '+days.length+' dates comparable · '+different+' needing review'),
      el('p','Each pair shows total cover / combined periods. V2 includes hidden publications. Partial dates and unresolved duties cannot establish matching totals.'),
      el('p','Matching counts do not prove who covered a period. Combined lessons can share one period. No figures are transferred.'),
      table(['Date','Classic','V2','Classic coverage','V2 status','Review','Comparison basis'],rows.map(r=>
        [r.date,r.classic,r.v2,r.coverage+(r.unknown?' · Check duties':''),r.status,r.result,r.scope])));
    detail(results,'Differences and ambiguous matches',['Date','Classic','V2','Check'],
      rows.flatMap(r=>r.discrepancies.map(d=>[r.date,d.classic,d.v2,d.reason])));
    detail(results,'Classic duty records',['Date','Teacher and duty','Record and source','Status'],
      classicDuties(source).map(r=>[r.date,r.duty,r.origin,r.status]));
    if (days.some(d=>d.absent!==undefined)) {
      const details=el('details');
      details.append(el('summary','Absence days and recorded completion'),
        el('p','Classic counts reported absences. V2 counts timetable absences. Completed cover includes only explicit Classic records. V2 completion remains unavailable.'),
        table(['Date','Classic absent','V2 absent','Classic completed cover'],rows.map(r=>
          [r.date,r.classicAbsent,r.v2Absent,r.recorded])));
      results.append(details);
      detail(results,'Reported periods by teacher ID',
        ['Date','Classic teacher','Classic reported periods','V2 teacher','V2 timetable periods'],
        absenceEvidence(source,summary).map(r=>[r.date,r.teacher,r.reported,r.v2Teacher,r.timetable]));
    }
  }
  if (weeks.length) {
    const totals=new Map();
    for (const row of weeks) {
      const week=totals.get(row.week) || {value:0,partial:row.week<source.from || row.end>source.to};
      week.value+=row.periods;
      totals.set(row.week,week);
    }
    results.append(el('h3','Classic weekly relief'),el('p','Whole weeks only. These amounts are separate from daily activity and V2 balances.'),
      table(['Week starts','Weekly R','Coverage'],[...totals].sort().map(([week,total])=>
        [week,total.value,total.partial?'Partial range':'Full week'])));
  }
  detail(results,'Weekly relief by teacher',['Teacher','Teacher ID','Week starts','Week ends','Weekly R'],
    weeklyEvidence(source).map(r=>[r.name || 'Unknown',r.staff || 'Not supplied',r.week,r.end,r.periods]));
  if (ranking) {
    results.append(el('p','Classic ranking only. Annual figures include commitments. Long term SRE uses weekly R. Classic may count elapsed duties as done. These figures cannot verify completion or predict a V2 assignment.'),
      table(['Rank','Teacher','Done','Committed','Entitlement','R%','Last relief date','Basis'],ranking.map(row=>
        [row.rank,row.name,row.done,row.committed,row.quota,Number(row.percent.toFixed(2)),row.last || 'Unavailable',row.basis])));
  }
}

export function historyReview(ctx,trigger,summariseRange) {
  const allowed=()=>ctx.user?.role==='admin' && trigger.isConnected;
  if (!allowed()) return;
  const dialog=modal('Compare Classic statistics',true);
  dialog.add(el('p','Choose one unfiltered Classic by Date, matrix, weekly or R% workbook, or a Statistics JSON report.'),
    el('p','Read only on this device. The file sets the date range. No records are merged, saved or sent.'));
  const file=dialog.field('Classic Statistics file','','file');
  file.accept='.xlsx,.json';
  const status=el('p'),results=el('div');
  results.style.minWidth='0';
  status.setAttribute('role','status');
  dialog.add(status,results);
  const box=dialog.actions.closest('dialog');
  const close=()=>dialog.close();
  const observer=new MutationObserver(()=>{ if (!allowed()) close(); });
  observer.observe(document.body,{childList:true,subtree:true});
  window.addEventListener('hashchange',close);
  box.addEventListener('close',()=>{
    observer.disconnect();
    window.removeEventListener('hashchange',close);
    results.replaceChildren();
    file.value='';
  },{once:true});
  file.onchange=async()=>{
    const input=file.files[0];
    results.replaceChildren();
    dialog.error.textContent=status.textContent='';
    if (!input) return;
    file.disabled=true;
    status.textContent='Reading the report…';
    try {
      requireThat(input.size<=17000000 && /\.(json|xlsx)$/i.test(input.name),
        'Choose a Statistics JSON or Excel file up to 17 MB.');
      const bytes=await input.arrayBuffer();
      const source=/\.xlsx$/i.test(input.name) ? await historyWorkbook(bytes)
        : await historyJson(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
      if (!allowed() || !box.open) return close();
      const summary=source.days.length && summariseRange(ctx.data,source.from,source.to,ctx.user);
      display(results,source,summary);
    } catch(error) {
      results.replaceChildren();
      dialog.error.textContent=error instanceof TypeError ? 'The report could not be read. Choose the original file.' : error.message;
    } finally {
      status.textContent='';
      file.disabled=false;
    }
  };
  dialog.show();
}
