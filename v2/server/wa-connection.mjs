import { Problem } from './classes.mjs';
import { displayNumber, ready, verifySender, retrieve } from './wa-provider.mjs';
import { mergeTemplates } from './wa-catalog.mjs';
import { preferences, savePreferences } from './wa-settings.mjs';

export function setupConnection(sql) {
  sql.exec(
    'CREATE TABLE IF NOT EXISTS wa_connection(id INTEGER PRIMARY KEY,generation INTEGER DEFAULT 0,checkedAt INTEGER,problem TEXT,challengeAt INTEGER,eventAt INTEGER)',
  );
  sql.exec('INSERT OR IGNORE INTO wa_connection(id) VALUES(1)');
}

const required = ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN'];
export function connectionState(sql, env) {
  const [row] = sql.exec(
    'SELECT checkedAt,problem,challengeAt,eventAt FROM wa_connection WHERE id=1',
  );
  return { ...row, displayNumber, missing: required.filter((name) => !env[name]?.trim()) };
}

// The network step only reads Meta. Revalidate both authority and the admin's intent
// before committing the catalogue and any explicitly confirmed activation together.
export async function checkConnection(school, user, body, send) {
  const { sql, env, suite } = school;
  const activate = body.operation === 'connect';
  if (user.role !== 'admin') throw new Problem('Administrator required.', 403);
  if (!ready(env)) throw new Problem('Add the WhatsApp access token first.', 503);
  if (activate && connectionState(sql, env).missing.length)
    throw new Problem('Configure all three WhatsApp secrets first.', 409);
  const [claim] = sql.exec(
    'UPDATE wa_connection SET generation=generation+1 WHERE id=1 RETURNING generation',
  );
  const now = Date.now();
  let rows,
    problem = '';
  try {
    await verifySender(env, send);
    rows = await retrieve(env, send);
    const usable = mergeTemplates(rows).some(
      (t) => t.preferred && t.status === 'APPROVED' && !t.unsupported,
    );
    if (!usable) problem = 'No approved school notification templates were found.';
  } catch (e) {
    problem = e instanceof Problem ? e.message : 'Could not check the school account.';
  }
  if (suite.role('roster', user.email) !== 'admin') throw new Problem('Access changed.', 403);
  school.ctx.storage.transactionSync(() => {
    const [current] = sql.exec(
      'SELECT generation, updatedAt FROM wa_connection CROSS JOIN wa_settings WHERE wa_connection.id=1 AND wa_settings.id=1',
    );
    if (current.generation !== claim.generation || current.updatedAt > now)
      throw new Problem('Connection settings changed. Reload first.', 409);
    const prefs = preferences(sql);
    if (activate && prefs.revision !== body.revision)
      throw new Problem('WhatsApp settings changed. Review before enabling.', 409);
    sql.exec('UPDATE wa_connection SET checkedAt=?,problem=? WHERE id=1', now, problem);
    if (problem) return;
    sql.exec('UPDATE wa_settings SET updatedAt=?,catalog=? WHERE id=1', now, JSON.stringify(rows));
    if (activate) {
      if (!prefs.menu.enabled)
        savePreferences(sql, { ...prefs, menu: { ...prefs.menu, enabled: true } });
      sql.exec('UPDATE wa_settings SET enabled=1 WHERE id=1');
      sql.exec(
        "INSERT INTO wa_jobs(id,at,actor,name,recipient,status,detail) VALUES(?,?,?,'WhatsApp connection','','enabled','Dispatch and school menu enabled. Saved category choices retained.')",
        crypto.randomUUID(),
        Date.now(),
        user.email,
      );
    }
  });
  if (activate && !problem) await school.scheduleExpiry();
}
