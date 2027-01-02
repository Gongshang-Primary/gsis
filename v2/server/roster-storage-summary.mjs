// The monthly review is an administrator read. Aggregate inside SQLite so
// the Worker never receives names, dates, request IDs or stored documents.
// Each query names a known payload, including older installations that only
// have a subset of these tables. Do not initialise tables during inspection.
const sources = [
  ['roster_absence_rows', 'absences', 'content'],
  ['roster_report_receipts', 'receipts', 'payload'],
  ['roster_public_timetables', 'released', 'content', 'publication'],
  ['roster_baseline_parts', 'imports', 'content', 'id'],
  ['roster_baseline_patterns', 'patterns', 'content', 'id'],
  ['roster_personal_links', 'personal', 'detail'],
  ['roster_logs', 'logs', 'detail'],
  ['roster_edits', 'edits', 'detail'],
  ['roster_manual_receipts', 'manual', 'receipt'],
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
      count(DISTINCT part) AS records, coalesce(sum(length(CAST(content AS BLOB))),0) AS bytes
      FROM suite_roster_data GROUP BY 1`)) rows.push({...row});
  }
  if (tables.has('stapler_chunks')) {
    const [row] = sql.exec(`SELECT count(*) AS records,coalesce(sum(size),0) AS bytes FROM
      (SELECT sum(length(CAST(content AS BLOB))) AS size FROM stapler_chunks GROUP BY day,version)`);
    if (row.records) rows.push({key:'stapler',...row});
  }
  const unidentified={key:'unidentified',records:0,bytes:0};
  for (const [table,key,column,id] of sources) {
    if (!tables.has(table)) continue;
    // A nullable composite key can leave fragments without an import ID.
    // Count these pieces separately, never as complete uploads.
    const size=`length(CAST(${column} AS BLOB))`;
    const query=id ? `SELECT ${id} IS NULL AS missing,
      CASE WHEN ${id} IS NULL THEN count(*) ELSE count(DISTINCT ${id}) END AS records,
      coalesce(sum(${size}),0) AS bytes FROM ${table} GROUP BY 1` :
      `SELECT count(*) AS records, coalesce(sum(${size}),0) AS bytes FROM ${table}`;
    for (const {missing,records,bytes} of sql.exec(query)) {
      if (missing) {
        unidentified.records+=records;
        unidentified.bytes+=bytes;
      } else if (records) rows.push({key,records,bytes});
    }
  }
  if (unidentified.records) rows.push(unidentified);
  rows.sort((a,b)=>b.bytes-a.bytes || a.key.localeCompare(b.key));
  const total = key=>rows.reduce((sum,row)=>sum+row[key],0);
  return {kind:'storage',records:total('records'),bytes:total('bytes'),rows};
}
