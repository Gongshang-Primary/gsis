import { classRows, rowName } from '../public/ip-policy.js';

// Mirror IP Deploy's class labels. Keep staff, assignments and draft plans out of LORD.
export function publishedGroups(sql) {
  const [snapshot] = sql.exec('SELECT data FROM publications ORDER BY rowid DESC LIMIT 1');
  if (!snapshot) return [];
  const plan = JSON.parse(snapshot.data);
  const names = new Map();
  function add(value, label) {
    value = value?.trim();
    if (!value || value.length > 100 || names.has(value.toLowerCase())) return;
    names.set(value.toLowerCase(), { value, label });
  }
  if (Array.isArray(plan.classes)) {
    for (const row of classRows(plan)) {
      const source = plan.classes.find(c => c.id === row.classId);
      add(rowName(plan, row), row.level.slice(1) + ' ' + source.name);
    }
  }
  for (const row of plan.ip?.rows ?? []) {
    if (!row.classId) add(row.name, 'TG');
  }
  return [...names.values()];
}
