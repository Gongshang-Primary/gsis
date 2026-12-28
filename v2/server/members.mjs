import { Problem } from './classes.mjs';

const roles = new Set(['admin', 'power', 'user']);
const schoolEmail = /^[a-z0-9](?:[a-z0-9_.-]*[a-z0-9])?@gsps\.edu\.sg$/;
const validEmail = (email) => email.length <= 76 && !email.includes('..') && schoolEmail.test(email);
export const mayEnter = (role) => role === 'admin' || role === 'power';

// One directory per module. Plans, Contacts and group memberships have no authority here.
export class Members {
  constructor(sql, module, env) {
    this.sql = sql;
    this.module = module;
    sql.exec(
      "CREATE TABLE IF NOT EXISTS module_members(module TEXT,email TEXT,role TEXT NOT NULL CHECK(role IN ('admin','power','user')), PRIMARY KEY(module,email))",
    );
    sql.exec(
      'CREATE TABLE IF NOT EXISTS membership_history(module TEXT,at INTEGER,actor TEXT,email TEXT,prior TEXT,role TEXT)',
    );
    if (this.all().length) return;
    const admins = new Set(
      (env.ADMIN_EMAILS || '')
        .split(',')
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean),
    );
    if (admins.size < 2 || (env.GOOGLE_CLIENT_ID && [...admins].some((email) => !validEmail(email))))
      throw Error('Each module needs two seed administrators.');
    for (const email of admins) this.write('System', email, null, 'admin');
    if (!env.GOOGLE_CLIENT_ID && env.LOCAL_EMAIL && env.KP_EMAILS)
      this.write('System', env.KP_EMAILS, null, 'power');
  }
  all() {
    return this.sql
      .exec('SELECT email,role FROM module_members WHERE module=? ORDER BY rowid', this.module)
      .toArray();
  }
  role(email) {
    return (
      this.sql
        .exec('SELECT role FROM module_members WHERE module=? AND email=?', this.module, email)
        .toArray()[0]?.role ?? null
    );
  }
  read() {
    const history = this.sql
      .exec(
        'SELECT rowid AS revision,at,actor,email,prior AS "before",role AS "after" FROM membership_history WHERE module=? ORDER BY rowid DESC LIMIT 100',
        this.module,
      )
      .toArray();
    return { revision: history[0]?.revision || 0, members: this.all(), history };
  }
  write(actor, email, before, after) {
    if (after)
      this.sql.exec('INSERT OR REPLACE INTO module_members VALUES (?,?,?)', this.module, email, after);
    else this.sql.exec('DELETE FROM module_members WHERE module=? AND email=?', this.module, email);
    this.sql.exec(
      'INSERT INTO membership_history VALUES (?,?,?,?,?,?)',
      this.module,
      Date.now(),
      actor,
      email,
      before,
      after,
    );
  }
  // Called inside the same SQLite transaction as session revocation.
  apply(actor, body) {
    if (this.role(actor) !== 'admin' || body?.expectedActor !== actor)
      throw new Problem('Administrator access required.', 403);
    const { operation, emails, role, revision } = body;
    const state = this.read();
    if (state.revision !== revision)
      throw new Problem('Users changed. Review the latest list and retry.', 409);
    if (
      !['add', 'remove', 'change'].includes(operation) ||
      typeof emails !== 'string' ||
      (operation !== 'remove' && !roles.has(role))
    )
      throw new Problem('Check the action and role.');
    const batch = [
      ...new Set(
        emails
          .toLowerCase()
          .split(';')
          .map((x) => x.trim())
          .filter(Boolean),
      ),
    ];
    if (!batch.length || (operation !== 'add' && batch.length !== 1))
      throw new Problem('Check the email list.');
    const after = operation === 'remove' ? null : role;
    const changes = [];
    for (const email of batch) {
      if (!validEmail(email)) throw new Problem('Use valid @gsps.edu.sg addresses separated by semicolons.');
      const before = this.role(email);
      if (operation === 'add' && before && before !== after)
        throw new Problem(email + ' already has a role. Change it in the list.');
      if (operation !== 'add' && !before) throw new Problem('User not found.', 404);
      if (before !== after) changes.push({ email, before });
    }
    if (
      state.members.filter((m) => m.role === 'admin').length <= 2 &&
      changes.some((c) => c.before === 'admin')
    )
      throw new Problem('Keep at least two administrators.', 409);
    for (const { email, before } of changes) this.write(actor, email, before, after);
    return changes.map((c) => c.email);
  }
}
