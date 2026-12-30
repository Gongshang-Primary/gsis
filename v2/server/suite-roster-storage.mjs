// Cloudflare SQLite limits individual records. Keep each date, publication and run
// independent so appending a day never shifts historical rows. The caller's
// storage.transactionSync covers revision checks, chunks, manifest and audit.
const step = 128 * 1024;
function setup(sql) {
  sql.exec(
    'CREATE TABLE IF NOT EXISTS suite_roster_data (part TEXT NOT NULL, seq INTEGER NOT NULL, content TEXT NOT NULL, PRIMARY KEY(part,seq))',
  );
}
function stored(sql) {
  setup(sql);
  const records = new Map();
  for (const { part, seq, content } of sql.exec(
    'SELECT part,seq,content FROM suite_roster_data ORDER BY part,seq',
  )) {
    if (!records.has(part)) records.set(part, []);
    const row = records.get(part);
    if (row.length !== seq) throw Error('Missing Roster chunk.');
    row.push(content);
  }
  return records;
}
export function readRoster(sql) {
  const records = stored(sql);
  if (!records.size) return {};
  function get(key) {
    const row = records.get(key);
    if (!row) throw Error('Incomplete Roster storage.');
    return JSON.parse(row.join(''));
  }
  const { days, published, runs, archive, other } = get('index');
  return {
    ...other,
    ...(archive ? { archive: archive.map((id) => get('snapshot/' + id)) } : {}),
    days: Object.fromEntries(days.map((date) => [date, get('day/' + date)])),
    published: Object.fromEntries(published.map((date) => [date, get('publish/' + date)])),
    runs: runs.map((id) => get('run/' + id)),
  };
}
function writer(sql, records) {
  return (part, value) => {
    const text = JSON.stringify(value);
    if (typeof text !== 'string') throw Error('Invalid Roster record.');
    const old = records.get(part) || [];
    records.delete(part);
    let seq = 0;
    for (let from = 0; from < text.length;) {
      let to = Math.min(from + step, text.length);
      if (to < text.length && /[\ud800-\udbff]/.test(text[to - 1])) to--;
      const chunk = text.slice(from, to);
      if (old[seq] !== chunk)
        sql.exec(
          'INSERT OR REPLACE INTO suite_roster_data(part,seq,content) VALUES (?,?,?)',
          part,
          seq,
          chunk,
        );
      from = to;
      seq++;
    }
    if (old.length > seq) sql.exec('DELETE FROM suite_roster_data WHERE part=? AND seq>=?', part, seq);
  };
}

export function writeRoster(sql, data) {
  const records = stored(sql);
  const write = writer(sql, records);
  const { days = {}, published = {}, runs = [], archive, ...other } = data;
  const ids = runs.map((r) => r.id);
  const publications = archive?.map((r) => r.id);
  if (publications && new Set(publications).size !== publications.length)
    throw Error('Duplicate publication identifiers.');
  if (new Set(ids).size !== ids.length) throw Error('Duplicate run identifiers.');
  for (const [date, day] of Object.entries(days)) write('day/' + date, day);
  for (const [date, value] of Object.entries(published)) write('publish/' + date, value);
  for (const r of runs) write('run/' + r.id, r);
  for (const row of archive || []) write('snapshot/' + row.id, row);
  write('index', {
    days: Object.keys(days),
    published: Object.keys(published),
    runs: ids,
    archive: publications,
    noticeIndex: {
      latest: Object.fromEntries((archive || []).map(({ date, id, at }) => [date, { date, id, at }])),
      runs: runs.map(({ date, at }) => ({ date, at })),
    },
    other,
  });
  for (const part of records.keys()) {
    if (part.startsWith('snapshot/')) throw Error('Cannot remove publication history.');
    if (part.startsWith('run/')) throw Error('Cannot remove saved auto relief reports.');
    sql.exec('DELETE FROM suite_roster_data WHERE part=?', part);
  }
}

// Alarms only need the current day, the next configured day and publication identity.
// Read older manifests normally until their next save writes the lightweight index.
export function noticeRoster(sql, from, until, headersOnly = false) {
  setup(sql);
  function part(name) {
    const rows = [...sql.exec('SELECT content FROM suite_roster_data WHERE part=? ORDER BY seq', name)];
    return rows.length ? JSON.parse(rows.map((r) => r.content).join('')) : null;
  }
  const index = part('index');
  if (!index) return {};
  if (!index.noticeIndex) return readRoster(sql);
  const { latest, runs } = index.noticeIndex;
  const data = {
    visibility: index.other.visibility,
    onDuty: index.other.onDuty,
    archive: Object.values(latest),
    runs,
    days: {},
    published: {},
  };
  if (headersOnly) return data;
  const next = index.days.filter((d) => d > from && d <= until).sort()[0];
  for (const date of [from, next]) {
    if (!date || !index.days.includes(date)) continue;
    data.days[date] = part('day/' + date);
    if (index.published.includes(date)) data.published[date] = part('publish/' + date);
  }
  return data;
}

// A daily alarm must not load or reserialise the school's historical reports.
// The caller holds the same transaction as the revision and audit updates.
export function appendDraft(sql, day, report) {
  const key = 'day/' + day.date;
  const parts = new Map([['index', []], [key, []]]);
  for (const { part, content, seq } of sql.exec(
    "SELECT part,content,seq FROM suite_roster_data WHERE part IN ('index',?) ORDER BY part,seq", key,
  )) {
    const chunks = parts.get(part);
    if (chunks.length !== seq) throw Error('Missing Roster chunk.');
    chunks.push(content);
  }
  const index = JSON.parse(parts.get('index').join(''));
  if (index.runs.includes(report.id) || !index.days.includes(day.date) || day.date !== report.date)
    throw Error('Invalid scheduled draft.');
  if (!index.noticeIndex) {
    const data = readRoster(sql);
    data.days[day.date] = day;
    data.runs.push(report);
    return writeRoster(sql, data);
  }
  index.runs.push(report.id);
  index.noticeIndex.runs.push({ date: report.date, at: report.at });
  const write = writer(sql, parts);
  write(key, day);
  write('run/' + report.id, report);
  write('index', index);
}
