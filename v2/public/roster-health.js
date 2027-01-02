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
      (result.intakeOnly ? ' · Absence intake only · Scheduled drafts paused' :
        next ? ' · Next draft check ' + time(next) : ' · Waiting for a saved roster');
    if (ctx.schedulerArchive) ui.tools.append(button('Storage and monthly checks',()=>archive(ctx)));
    if (result.target) ui.tools.append(el('p','Next roster check · ' +
      timetableStatus(result.target,result.timetable?.[result.target])));
    if (slots.some(row => row.outcome === 'no timetable') || (result.target && !result.timetable?.[result.target]?.configured))
      ui.tools.append(el('p','Each check covers one roster date. An uploaded baseline can cover other days. ' +
        'If you expected lessons, check Baseline Timetable › Roster days for that date, closures and suspended lessons.', 'hint'));
    ui.tools.append(el('p','Working records and releases · '+records+' records · '+
      (bytes / 1048576).toFixed(2)+' MiB · '+receipts+' report receipts'));
    if (ctx.schedulerArchive) ui.tools.append(el('p','For STAPLER revisions and baseline imports, open Storage and monthly checks and choose Storage breakdown.','hint'));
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

const categories = {
  unidentified:'Stored parts without an identifier',
  index:'Settings and index', days:'Working days', runs:'Allocation runs',
  assignments:'Published assignments', history:'Publication history', other:'Other Roster records',
  absences:'Absence records', receipts:'Report receipts', released:'Released timetables',
  imports:'Baseline imports', patterns:'Weekly patterns', stapler:'STAPLER revisions',
  edits:'Allocation edits', arrangements:'Colleague arrangements', opening:'Opening history',
  personal:'Personal timetable links', logs:'Allocation logs', daily:'Daily reports',
};

function breakdown(result) {
  const keys=new Set();
  const valid=n=>Number.isSafeInteger(n) && n>=0;
  let count=0, bytes=0;
  const table=el('table',null,'ops-duty-table');
  table.append(el('caption','Stored Roster data'));
  const header=table.createTHead().insertRow();
  for (const label of ['Record type','Items','Bytes']) {
    const cell=el('th',label);
    cell.scope='col';
    header.append(cell);
  }
  const add=(section,label,n,size)=>{
    const row=section.insertRow();
    const heading=el('th',label);
    heading.scope='row';
    row.append(heading);
    for (const value of [n,size]) row.insertCell().textContent=value.toLocaleString('en-SG');
  };
  const body=table.createTBody();
  for (const row of result.rows) {
    if (!row || typeof row.key!=='string' || !Object.hasOwn(categories,row.key) || keys.has(row.key) ||
      !valid(row.records) || !valid(row.bytes)) return;
    keys.add(row.key);
    add(body,categories[row.key],row.records,row.bytes);
    count+=row.records;
    bytes+=row.bytes;
  }
  if (count!==result.records || bytes!==result.bytes) return;
  add(table.createTFoot(),'Total',count,bytes);
  return table;
}

function archive(ctx) {
  const d=modal('Storage and monthly checks',true);
  const status=el('p'), months=el('div',null,'toolbar');
  const title=el('h3'), records=el('ol'), explanation=el('p');
  const storage=el('div',null,'table-scroll');
  const monthly=el('p','Records older than 30 days are grouped by Singapore month. The full records stay in place to prevent duplicate runs.');
  const sources={
    storage:['Storage breakdown','All dates. Counts include each saved revision. The total covers the listed content only. It excludes database indexes, metadata, attachments and other services. This view leaves all records in place.'],
    checks:['Scheduled checks','Each check shows the outcome at the time the scheduler ran.'],
    reports:['Absence report receipts','The receipt matches the Roster history at that revision. A later change may have replaced it.'],
    mail:['Daily mail receipts','Only accepted or blocked mail linked to the original release is shown. Acceptance by the relay does not confirm delivery.'],
  };
  const picker=el('select'),label=el('label','Record type');
  for (const [kind,[name]] of Object.entries(sources)) {
    picker.add(new Option(name,kind));
  }
  picker.value='checks';
  label.append(picker);
  picker.onchange=()=>load();
  status.setAttribute('role','status');
  d.add(label,monthly,explanation,months,title,status,storage,records);
  d.show();
  async function load(month,before) {
    const kind=picker.value;
    const [name,hint]=sources[kind];
    d.error.textContent='';
    months.inert=true;
    picker.disabled=true;
    monthly.hidden=kind==='storage';
    storage.replaceChildren();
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
      if (kind==='storage') {
        const table=result.kind===kind && Array.isArray(result.rows) && breakdown(result);
        if (!table) throw Error('Storage totals could not be verified. Try again.');
        storage.append(table);
        status.textContent=result.records ? '' : 'No stored records in these categories.';
        return;
      }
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
