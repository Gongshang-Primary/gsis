// The server returns visible publications in reverse archive order. Ignore
// client timestamps and Drive receipt order. Private runs never enter here.
export function dailyAllocationLog(logs,date) {
  const parts=/^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const stamp=Date.parse(date+'T00:00:00Z');
  if (!parts || !Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0,10)!==date)
    throw Error('Select a valid roster date.');
  const [,year,month,day]=parts;
  const label=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(month)-1];
  const name=year+' '+month+label+' '+day+' - log.txt';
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
