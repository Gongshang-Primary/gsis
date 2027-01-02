import { checkedImportDay, sourceWeeks } from './roster-baselines.mjs';
import { Problem } from './classes.mjs';
import { contacts } from './wa-directory.mjs';

// Locate day boundaries in the existing, immutable JSON without copying the
// whole term to the Worker. Only the first date marker per chunk is needed.
// A chunk can start half way through a label, a date or a lesson. Bracket
// the requested days with the preceding and following markers, then check
// the actual dates against the index before using any selected lessons.
function datedSlice(sql,source,dates) {
  const {sources,importId}=source;
  if (source.reuseBatch || dates.length===sources.length) return;
  const wanted=new Set(dates.map(row=>row.date));
  const left=sources.findIndex(row=>wanted.has(row.date));
  const right=sources.findLastIndex(row=>wanted.has(row.date));
  if (left<0 || sources.some((row,i)=>i && sources[i-1].date>=row.date)) return;
  const first=sources[left].date,last=sources[right].date;
  // Byte offsets avoid decoding entire chunks to find a fixed ASCII token.
  const chunks=[...sql.exec(`SELECT seq, CAST(substr(body,-2) AS BLOB)=CAST(']}' AS BLOB) AS closed,
    CAST(substr(body,nullif(instr(body,CAST('{"date":"' AS BLOB)),0),20) AS TEXT) AS marker
    FROM (SELECT seq,CAST(content AS BLOB) AS body FROM roster_baseline_parts WHERE id=?) ORDER BY seq`,importId)];
  if (!chunks.at(-1)?.closed || chunks.some((row,i)=>row.seq!==i)) return;
  let start=0,end=chunks.length-1,previous;
  for (const {seq,marker} of chunks) {
    if (!marker) continue;
    const anchor=/^\{"date":"(\d{4}-\d{2}-\d{2})"$/.exec(marker)?.[1];
    if (!anchor || anchor<=previous || !sources.some(row=>row.date===anchor)) return;
    previous=anchor;
    if (anchor<=first) start=seq;
    if (anchor>last && seq<end) end=seq;
  }
  const parts=[...sql.exec(`SELECT seq,content FROM roster_baseline_parts
    WHERE id=? AND (seq=0 OR seq BETWEEN ? AND ?) ORDER BY seq`,importId,start,end)];
  const header=parts[0]?.content,mark=',"days":[';
  if (!header?.includes(mark)) return;
  const text=parts.slice(start ? 1 : 0).map(p=>p.content).join('');
  const begin=text.indexOf('{"date":"'+first+'",');
  if (begin<0) return;
  const next=sources[right+1];
  const finish=next ? text.indexOf(',{"date":"'+next.date+'",',begin) : text.length-2;
  if (finish<=begin || (!next && !text.endsWith(']}'))) return;
  const days=JSON.parse('['+text.slice(begin,finish)+']');
  if (days.length!==right-left+1 || days.some((day,i)=>day.date!==sources[left+i].date)) return;
  return {...JSON.parse(header.slice(0,header.indexOf(mark))+'}'),days};
}

function nearestWeekdays(dates,date) {
  const slots=new Map();
  const distance=row=>Math.abs(Date.parse(row.date)-Date.parse(date));
  for (const row of dates) {
    const slot=row.week+'/'+new Date(row.date).getUTCDay();
    if (!slots.has(slot) || distance(row)<distance(slots.get(slot))) slots.set(slot,row);
  }
  return [...slots.values()];
}

// Select the exact dated source. Neither an edited lesson nor a nearby
// weekday is evidence that a school timetable exists for the requested date.
// A reuse batch owns its own dates, independent of the source catalogue.
export function staffBaseline(sql,date,weekly=false,review) {
  try {
    if (review===null) return;
    const source=review ?? sourceWeeks(sql,date,true);
    if (!source) return;
    let dates=source.sources.filter(row=>!row.fallbackOriginal);
    if (!review && !source.reuseBatch && [...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_baseline_versions'")].length) {
      const [item]=sql.exec('SELECT start,finish,pruned FROM roster_baseline_versions WHERE id=? ORDER BY revision DESC LIMIT 1',
        source.importId);
      if (item?.pruned) return;
      if (item) dates=dates.filter(row=>row.date>=item.start && row.date<=item.finish);
    }
    if (!dates.some(row=>row.date===date)) return;
    dates=weekly ? nearestWeekdays(dates,date) : dates.filter(row=>row.date===date);
    const saved=review?.saved || datedSlice(sql,source,dates) || source.load();
    let names=saved.names;
    // Reused and older imports have IDs only. Match a unique active name
    // from the directory. Do not display an account or raw ID as a name.
    if (!names) {
      if ([...sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('contact_profiles','publications')")].length!==2)
        return;
      const directory=new Map(contacts(sql).map(p=>[p.id,p.name]));
      names=saved.staffIds.map(id=>directory.get(id));
    }
    if (!Array.isArray(names) || names.length!==saved.staffIds.length ||
        names.some(name=>typeof name!=='string' || !name.trim())) return;
    const staff=saved.staffIds.map((id,i)=>({id,name:names[i]}));
    function verified(requested) {
      // This pure validator also rejects private fields and older rows
      // which cannot be verified. Storage failures propagate separately.
      try {
        const {day}=checkedImportDay(source,requested,saved);
        return {...day,staff};
      } catch { return null; }
    }
    const day=verified(date);
    if (!day) return;
    // Build only the requested weekday of each parity. A term can have many
    // more dates than the ten rows a weekly comparison can display.
    return {day,dates,maxPeriod:saved.maxPeriod,at:requested=>requested===date ? day : verified(requested)};
  } catch (error) {
    if (error instanceof Problem || error instanceof SyntaxError || error instanceof TypeError) return;
    throw error;
  }
}
