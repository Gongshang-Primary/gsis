import { checkedImportDay, sourceWeeks } from './roster-baselines.mjs';
import { Problem } from './classes.mjs';
import { contacts } from './wa-directory.mjs';

// Select the exact dated source. Neither an edited lesson nor a nearby
// weekday is evidence that a school timetable exists for the requested date.
// A reuse batch owns its own dates, independent of the source catalogue.
export function staffBaseline(sql,date) {
  try {
    const source=sourceWeeks(sql,date,true);
    if (!source) return;
    let dates=source.sources.filter(row=>!row.fallbackOriginal);
    if (!source.reuseBatch && [...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='roster_baseline_versions'")].length) {
      const [item]=sql.exec('SELECT start,finish,pruned FROM roster_baseline_versions WHERE id=? ORDER BY revision DESC LIMIT 1',
        source.importId);
      if (item?.pruned) return;
      if (item) dates=dates.filter(row=>row.date>=item.start && row.date<=item.finish);
    }
    if (!dates.some(row=>row.date===date)) return;
    const saved=source.load();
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
