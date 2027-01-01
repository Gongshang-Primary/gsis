// The monthly review is an administrator read. Aggregate inside SQLite so
// the Worker never receives names, dates, request IDs or stored documents.
// Each query names a known payload, including older installations that only
// have a subset of these tables. Do not initialise tables during inspection.
const sources = [
  ['roster_absence_rows', 'absences', 'content'],
  ['roster_report_receipts', 'receipts', 'payload'],
  ['roster_public_timetables', 'released', 'content', 'distinct publication'],
  ['roster_baseline_parts', 'imports', 'content', 'distinct id'],
  ['roster_baseline_patterns', 'patterns', 'content', 'distinct id'],
  ['roster_personal_links', 'personal', 'detail'],
  ['roster_logs', 'logs', 'detail'],
  ['roster_edits', 'edits', 'detail'],
  ['roster_arrangement_links', 'arrangements', 'detail'],
  ['roster_opening_history', 'opening', 'detail'],
  ['roster_daily_originals', 'daily', 'content'],
];

export function storageSummary(sql) {
  const tables = new Set([...sql.exec("SELECT name FROM sqlite_master WHERE type='table'")].map(r=>r.name));
  const rows = [];
  if (tables.has('suite_roster_data')) {
    for (const row of sql.exec(`SELECT CASE
      WHEN part='index' THEN 'index'
      WHEN part LIKE 'day/%' THEN 'days'
      WHEN part LIKE 'publish/%' THEN 'assignments'
      WHEN part LIKE 'run/%' THEN 'runs'
      WHEN part LIKE 'snapshot/%' THEN 'history'
      ELSE 'other' END AS key,
      count(DISTINCT part) AS records, sum(length(CAST(content AS BLOB))) AS bytes
      FROM suite_roster_data GROUP BY 1`)) rows.push({...row});
  }
  if (tables.has('stapler_chunks')) {
    const [row] = sql.exec(`SELECT count(*) AS records,coalesce(sum(size),0) AS bytes FROM
      (SELECT sum(length(CAST(content AS BLOB))) AS size FROM stapler_chunks GROUP BY day,version)`);
    if (row.records) rows.push({key:'stapler',...row});
  }
  for (const [table,key,column,count='*'] of sources) {
    if (!tables.has(table)) continue;
    const [row] = sql.exec(`SELECT count(${count}) AS records, coalesce(sum(length(CAST(${column} AS BLOB))),0) AS bytes FROM ${table}`);
    if (row.records) rows.push({key,...row});
  }
  rows.sort((a,b)=>b.bytes-a.bytes || a.key.localeCompare(b.key));
  const total = key=>rows.reduce((sum,row)=>sum+row[key],0);
  return {kind:'storage',records:total('records'),bytes:total('bytes'),rows};
}
