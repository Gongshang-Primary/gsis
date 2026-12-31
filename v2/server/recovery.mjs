import { Problem } from './classes.mjs';
export function setup(sql) {
  sql.exec(
    'CREATE TABLE IF NOT EXISTS recovery (id TEXT PRIMARY KEY, plan TEXT, name TEXT, revision INTEGER, actor TEXT, at INTEGER, kind TEXT, data TEXT)',
  );
  sql.exec('CREATE INDEX IF NOT EXISTS recovery_by_plan ON recovery(plan,kind,at)');
  sql.exec(
    'CREATE TABLE IF NOT EXISTS reversals(plan TEXT PRIMARY KEY,actor TEXT,client TEXT,revision INTEGER,operation TEXT,data TEXT)',
  );
  sql.exec(
    'CREATE TABLE IF NOT EXISTS change_detail(plan TEXT, revision INTEGER, part INTEGER, data TEXT, PRIMARY KEY(plan,revision,part))',
  );
}
export function history(sql, user, id, before = Number.MAX_SAFE_INTEGER) {
  const rows = [
    ...sql.exec(
      'SELECT rowid AS cursor,data FROM audit WHERE plan=? AND rowid<? ORDER BY rowid DESC LIMIT 50',
      id,
      before,
    ),
  ];
  return rows.map((r) => {
    const e = JSON.parse(r.data);
    if (user.role !== 'admin' && e.action === 'exclusions')
      e.detail = e.detail.replace(/[0-9a-f-]{36}/gi, '[record]');
    return { ...e, cursor: r.cursor };
  });
}
export function snapshot(sql, p, user, kind) {
  const id = crypto.randomUUID();
  sql.exec(
    'INSERT INTO recovery VALUES(?,?,?,?,?,?,?,?)',
    id,
    p.id,
    p.name,
    p.revision,
    user.email,
    Date.now(),
    kind,
    JSON.stringify({ ...p, audit: [] }),
  );
  return id;
}
export function changes(sql, prior, plan) {
  const edits = [];
  function walk(a, b, key) {
    if (a === b) return;
    if (typeof a === 'object' && a && typeof b === 'object' && b) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
        if (!['audit', 'revision', 'staffId'].includes(k)) walk(a[k], b[k], key ? key + '.' + k : k);
    } else edits.push({ field: key, before: a ?? null, after: b ?? null });
  }
  walk(prior, plan, '');
  if (!edits.length) return;
  const raw = JSON.stringify(edits, (key, value) => (key === 'staffId' ? undefined : value));
  for (let i = 0, n = 0; i < raw.length; n++) {
    let end = Math.min(i + 64000, raw.length);
    if (end < raw.length && /[\uD800-\uDBFF]/.test(raw[end - 1])) end--;
    sql.exec('INSERT INTO change_detail VALUES(?,?,?,?)', plan.id, plan.revision, n, raw.slice(i, end));
    i = end;
  }
  return edits.length;
}
export function extra(sql, user, action, b) {
  if (b.expectedActor !== user.email) throw new Problem('Reload to continue.', 403);
  if (action === 'older') return { events: history(sql, user, b.id, b.before) };
  if (action === 'details') {
    const parts = [
      ...sql.exec(
        'SELECT data FROM change_detail WHERE plan=? AND revision=? ORDER BY part',
        b.id,
        b.revision,
      ),
    ];
    const fields = JSON.parse(parts.map((r) => r.data).join('') || '[]', (key, value) =>
      key === 'staffId' ? undefined : value,
    );
    return { fields };
  }
  if (action === 'editions')
    return {
      editions: [
        ...sql.exec(
          "SELECT rowid AS id,json_extract(data,'$.name') AS name,json_extract(data,'$.publishedAt') AS at,json_extract(data,'$.revision') AS revision FROM publications ORDER BY rowid DESC",
        ),
      ],
    };
  if (action === 'points')
    return { points: [...sql.exec('SELECT id,name,revision,actor,at,kind FROM recovery ORDER BY at DESC')] };
  if (user.role !== 'admin') throw new Problem('Administrator access required.', 403);
  if (action === 'backup') {
    const [p] = sql.exec('SELECT data FROM plans WHERE id=?', b.id);
    if (!p) throw new Problem('Plan not found.');
    const plan = JSON.parse(p.data);
    const id = snapshot(sql, plan, user, 'Drive backup');
    return { format: 'gsis-plan-v2', id, plan };
  }
  throw new Problem('Unknown action.');
}
