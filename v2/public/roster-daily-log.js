// The server returns visible publications in reverse archive order. Ignore
// client timestamps and Drive receipt order. Private runs never enter here.
export function recordedCover(row,gap='OPEN') {
  if (row.cover) return row.cover;
  if (row.origin==='No relief') return 'Not required';
  if (row.origin==='Manual blank') return 'Held';
  return gap;
}

function datedName(date,kind='log') {
  const parts=/^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const stamp=Date.parse(date+'T00:00:00Z');
  if (!parts || !Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0,10)!==date)
    throw Error('Select a valid roster date.');
  const [,year,month,day]=parts;
  const label=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(month)-1];
  return year+' '+month+label+' '+day+' - '+kind+'.txt';
}

export function dailyAllocationLog(logs,date) {
  const name=datedName(date);
  const records=new Map();
  for (const row of logs) {
    if (row.date!==date) continue;
    if (!row.id || !row.text?.startsWith('GSiS Roster | '+date+' | Publication '+row.id+'\n') ||
        (records.has(row.id) && records.get(row.id)!==row.text))
      throw Error('Refresh the allocation log and check the published records.');
    records.set(row.id,row.text);
  }
  if (!records.size) return null;
  const heading='GSiS Roster | '+date+' | Published allocation history | Singapore time\n\n';
  return {date,name,text:heading+[...records.values()].reverse().join('\n')};
}
// Only the authorised duty view receives this trail. Keep it separate from
// staff publications and shared Drive exports, including before first publish.
export function dutyAudit(events,date) {
  const name=datedName(date,'Private duty history');
  const lines=['GSiS Roster | '+date+' | Duty history | Singapore time','For authorised duty officers only'];
  // Preserve verified dates and IDs even if a historical free text field
  // contains a phone number immediately before one of them.
  const clean=value=>String(value)
    .split(/\b([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|20\d\d-\d\d-\d\d)\b/gi)
    .map((part,i)=>i%2 ? part : part.replace(/\S+@\S+|(?:\d[ .-]?){8,}/g,'[redacted]'))
    .join('').replace(/[\x00-\x1f]/g,' ');
  let ordered=true;
  for (const event of [...events].sort((a,b)=>(a.revision ?? Infinity)-(b.revision ?? Infinity))) {
    if (event.revision==null && ordered) {
      lines.push('','Records without verified order');
      ordered=false;
    }
    lines.push('',clean(event.heading));
    if (event.reference) lines.push(clean(event.reference));
    for (const row of event.rows) {
      lines.push((row.lesson ? clean(row.lesson)+' | ' : '')+clean(row.text ?? ''));
    }
  }
  return {date,name,text:lines.join('\n')+'\n'};
}
