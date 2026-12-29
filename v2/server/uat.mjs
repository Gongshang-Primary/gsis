// Transition only the pre-suite V2 workspace. No V1 or v0.9 bindings exist here.
import { snapshot } from './recovery.mjs';

export function prepareWorkspace(store) {
  const sql = store.sql;
  sql.exec('CREATE TABLE IF NOT EXISTS workspace_setup (step TEXT PRIMARY KEY)');
  if (!sql.exec("INSERT OR IGNORE INTO workspace_setup VALUES('blank') RETURNING step").toArray().length)
    return;
  if (!sql.exec('SELECT id FROM plans LIMIT 1').toArray().length) {
    const system = { role: 'admin', email: 'System' };
    store.apply(system, 'create', { expectedActor: 'System', name: 'UAT' });
  }
}

export function saveEarlierPlans(sql, plans) {
  if (
    !sql.exec("INSERT OR IGNORE INTO workspace_setup VALUES('prior plans') RETURNING step").toArray().length
  )
    return;
  for (const plan of plans) snapshot(sql, plan, { email: 'System' }, 'Before V2 UAT');
}
