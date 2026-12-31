// Only explicit holiday markers in the visible staff publication count.
// Unpublished terms, blank dates and missing years do not restrict imports.
function holidayKind(label) {
  const value = String(label || '').trim();
  if (/^(?:PH|public hol(?:s|idays?)?)$/i.test(value)) return 'Public holiday';
  if (/^(?:hol|holidays?)$/i.test(value)) return 'Holiday';
  if (/^(?:SH|school hol(?:s|idays?)?|school break|term break)$/i.test(value)) return 'School holiday';
  return '';
}
function markedTitle(value) {
  const match = /^\s*(?:\[|\()?((?:public|school) hol(?:s|idays?)?|PH|SH|hol|term break|school break)(?:$|[\]):·–—-]|\s+[–—:-])/i.exec(value || '');
  return match ? holidayKind(match[1]) : '';
}
export function rosterHolidays(sql) {
  const [calendar] = sql.exec("SELECT data FROM suite_documents WHERE module='calendar'");
  if (!calendar) return {};
  const dates = {};
  for (const entry of Object.values(JSON.parse(calendar.data).years || {})) {
    if (entry.visible === false || !entry.published) continue;
    const {events = [], glossary = [], dayNotes = {}} = entry.published;
    const tags = new Map(glossary.filter(row => row.active !== false).map(row => [row.tag,holidayKind(row.meaning)]));
    function mark(date, kind) {
      if (kind && (!dates[date] || kind === 'Public holiday' || dates[date] === 'Holiday')) dates[date] = kind;
    }
    for (const [date,note] of Object.entries(dayNotes)) mark(date,markedTitle(note));
    for (const event of events) {
      if (event.hidden) continue;
      const labels = [tags.get(event.tag), holidayKind(event.tag), markedTitle(event.title), holidayKind(event.lane)];
      const kind = ['Public holiday', 'School holiday', 'Holiday'].find(label => labels.includes(label));
      if (!kind) continue;
      for (let day = Date.parse(event.start), end = Date.parse(event.end || event.start); day <= end; day += 86400000)
        mark(new Date(day).toISOString().slice(0,10),kind);
    }
  }
  return dates;
}
