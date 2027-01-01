// Only explicit holiday markers in the visible staff publication count.
// Unpublished terms, blank dates and missing years do not restrict imports.
function holidayKind(label) {
  if (typeof label !== 'string') return '';
  const value = label.trim();
  if (/^(?:PH|public hol(?:s|idays?)?)$/i.test(value)) return 'Public holiday';
  if (/^(?:hol|holidays?)$/i.test(value)) return 'Holiday';
  if (/^(?:SH|school hol(?:s|idays?)?|school break|term break)$/i.test(value)) return 'School holiday';
  return '';
}
function markedTitle(value) {
  if (typeof value !== 'string') return '';
  const match = /^\s*(?:\[|\()?((?:public|school) hol(?:s|idays?)?|PH|SH|hol|term break|school break)(?:$|[\]):·–—-]|\s+[–—:-])/i.exec(value || '');
  return match ? holidayKind(match[1]) : '';
}
function inYear(date, year) {
  return typeof date === 'string' && date.startsWith(year) && /^20\d\d-\d\d-\d\d$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
}
// V2 stores one boundary per term. Keep only the term number and dates from
// the visible publication. Unrecognised labels cannot establish a semester.
function releasedTerms(year, terms) {
  if (!Array.isArray(terms) || terms.length > 12) return [];
  const rows = [];
  for (const item of terms) {
    if (!item || item.hidden || item.deletedAt || typeof item.name !== 'string') continue;
    const match = /^(?:T(?:erm)?\s*)?(\d{1,2})$/i.exec(item.name.trim());
    if (!match || Number(match[1]) < 1 || Number(match[1]) > 12) continue;
    if (!inYear(item.start,year) || !inYear(item.end,year) || item.end < item.start) return [];
    rows.push({term:Number(match[1]),from:item.start,to:item.end});
  }
  rows.sort((a,b)=>a.from.localeCompare(b.from));
  if (rows.some((r,i)=>i && (r.from <= rows[i-1].to || r.term <= rows[i-1].term))) return [];
  return rows;
}

export function rosterHolidays(sql) {
  return rosterCalendar(sql).rosterHolidays;
}

export function rosterCalendar(sql) {
  const dates = {}, rosterTerms = [], result = {rosterHolidays:dates, rosterTerms};
  const [calendar] = sql.exec("SELECT data FROM suite_documents WHERE module='calendar'");
  if (typeof calendar?.data !== 'string') return result;
  let years;
  try {
    years = JSON.parse(calendar.data)?.years;
  } catch (error) {
    if (error instanceof SyntaxError) return result;
    throw error;
  }
  if (!years || typeof years !== 'object' || Array.isArray(years)) return result;
  for (const [year,entry] of Object.entries(years)) {
    if (!/^20\d\d$/.test(year) || !entry?.published || (entry.visible !== undefined && entry.visible !== true)) continue;
    if (entry.archived || (typeof entry.status === 'string' && entry.status.toUpperCase()==='ARCHIVED')) continue;
    rosterTerms.push(...releasedTerms(year,entry.published.terms));
    const {events, glossary, dayNotes} = entry.published;
    const tags = new Map();
    for (const row of Array.isArray(glossary) ? glossary : [])
      if (typeof row?.tag === 'string' && (row.active === undefined || row.active === true))
        tags.set(row.tag.toLowerCase(),holidayKind(row.meaning));
    function mark(date, kind) {
      if (kind && (!dates[date] || kind === 'Public holiday' || dates[date] === 'Holiday')) dates[date] = kind;
    }
    if (dayNotes && typeof dayNotes === 'object' && !Array.isArray(dayNotes))
      for (const [date,note] of Object.entries(dayNotes))
        if (inYear(date, year)) mark(date,markedTitle(note));
    for (const event of Array.isArray(events) ? events : []) {
      if (!event || event.hidden || !inYear(event.start, year) || !inYear(event.end ?? event.start, year)) continue;
      const tag = typeof event.tag === 'string' && tags.get(event.tag.toLowerCase());
      const labels = [tag, holidayKind(event.tag), markedTitle(event.title), holidayKind(event.lane)];
      const kind = ['Public holiday', 'School holiday', 'Holiday'].find(label => labels.includes(label));
      if (!kind) continue;
      for (let day = Date.parse(event.start), end = Date.parse(event.end || event.start); day <= end; day += 86400000)
        mark(new Date(day).toISOString().slice(0,10),kind);
    }
  }
  return result;
}
