import { affectedByStatus } from '../public/teacher-policy.js';
import { Problem, uuid } from './classes.mjs';
import { contactsVersion } from './contacts-source.mjs';
import { linkedContacts } from './contacts-projection.mjs';
import { preferredValue } from './contact-preferred.mjs';

export function setupPull(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS deploy_contact_pulls(
    plan TEXT PRIMARY KEY, epoch TEXT NOT NULL, source INTEGER NOT NULL,
    revision INTEGER NOT NULL, saved INTEGER NOT NULL, data TEXT NOT NULL)`);
  sql.exec(`CREATE TABLE IF NOT EXISTS deploy_pull_receipts(
    operation TEXT PRIMARY KEY, actor TEXT NOT NULL, plan TEXT NOT NULL,
    revision INTEGER NOT NULL, token TEXT NOT NULL, result TEXT NOT NULL)`);
}

export function lastPull(sql, id) {
  const [row] = sql.exec('SELECT * FROM deploy_contact_pulls WHERE plan=?', id);
  if (!row) return;
  const { data, ...stamp } = row;
  return { ...stamp, staff: new Map(JSON.parse(data)) };
}

export function pullStatus(sql) {
  return Object.fromEntries(
    [...sql.exec('SELECT plan,source,revision,saved FROM deploy_contact_pulls')].map(({ plan, ...last }) => [
      plan,
      last,
    ]),
  );
}

function sourceRows(sql) {
  const profiles = new Map(
    [...sql.exec('SELECT staff,data FROM contact_profiles')].map((row) => [row.staff, JSON.parse(row.data)]),
  );
  const source = new Map();
  for (const t of linkedContacts({ sql }, profiles)) {
    if (source.has(t.staffId))
      throw new Problem('Multiple Contacts rows share a staff identity. Review Contacts.', 409);
    source.set(t.staffId, {
      basicName: t.basicName || '',
      ttbName: t.ttbName,
      status: t.status,
      preferredName: profiles.get(t.staffId)?.preferredName || '',
    });
  }
  for (const [staff, p] of profiles) {
    if (source.has(staff) || !p.directoryName) continue;
    source.set(staff, {
      basicName: p.directoryName,
      ttbName: p.directoryName,
      status: p.directoryStatus || 'Active',
      preferredName: p.preferredName || '',
    });
  }
  return source;
}

function choices(plan, source, prior) {
  const removes = affectedByStatus(plan);
  const seen = new Set();
  const rows = [];
  let draftOnly = 0;
  for (const teacher of plan.teachers) {
    const { id, staffId } = teacher;
    if (!uuid(staffId) || seen.has(staffId))
      throw new Problem('Review the teacher identities before pulling Contacts.', 409);
    seen.add(staffId);
    const next = source.get(staffId);
    const was = prior?.staff.get(staffId);
    if (!next) {
      if (was)
        throw new Problem(
          'A previously matched teacher is missing from Contacts. Check the directory before retrying.',
          409,
        );
      draftOnly++;
      continue;
    }
    const fields = [];
    for (const key of ['basicName', 'status']) {
      if (!next[key] || next[key] === teacher[key]) continue;
      const changed = !was || was.source[key] !== next[key];
      const own = !was || was.draft[key] !== teacher[key] || was.source[key] !== was.draft[key];
      fields.push({
        key,
        saved: teacher[key],
        incoming: next[key],
        choice: changed ? (own ? '' : 'contacts') : 'draft',
      });
    }
    const preferred = was?.preferred ?? next.preferredName;
    const conflict =
      was?.preferred !== undefined &&
      was.source.preferredName !== next.preferredName &&
      preferred !== next.preferredName;
    rows.push({
      id,
      name: teacher.ttbName,
      sourceName: next.ttbName,
      fields,
      removes: removes(teacher, next.status),
      preferred,
      incoming: next.preferredName,
      conflict,
    });
  }
  return { rows, draftOnly, unlinked: source.size - rows.length };
}

export function pullReview(sql, plan) {
  const source = contactsVersion(sql);
  const prior = lastPull(sql, plan.id);
  return {
    source,
    revision: plan.revision,
    ...choices(plan, sourceRows(sql), prior),
    last: prior && { source: prior.source, saved: prior.saved },
  };
}

// Never accept a different decision set under a prior receipt. The command
// is private and is never included in plan reads, history or backup exports.
function pullCommand(body) {
  return JSON.stringify([body.source?.epoch, body.source?.revision, body.decisions, body.clearAssignmentsRevision]);
}

export function pullReplay(sql, user, body) {
  if (!uuid(body.operationId)) throw new Problem('Retry the pull from Teachers.', 409);
  const [previous] = sql.exec('SELECT * FROM deploy_pull_receipts WHERE operation=?', body.operationId);
  if (!previous) return;
  if (
    previous.actor !== user.email ||
    previous.plan !== body.id ||
    previous.revision !== body.revision ||
    previous.token !== pullCommand(body)
  )
    throw new Problem('This operation was used for another Contacts pull.', 409);
  return JSON.parse(previous.result);
}

export function preparePull(sql, plan, body, checkLock) {
  const version = contactsVersion(sql);
  if (body.source?.epoch !== version.epoch || body.source?.revision !== version.revision)
    throw new Problem('Contacts changed during review. Pull the latest version and compare again.', 409);
  const directory = sourceRows(sql);
  const { rows } = choices(plan, directory, lastPull(sql, plan.id));
  const selected = body.decisions;
  if (!Array.isArray(selected) || selected.length !== rows.length)
    throw new Problem('Review every matched teacher before saving this pull.', 409);
  const decisions = new Map(selected.map((r) => [r?.id, r]));
  const changes = [];
  const planned = new Map();
  for (const row of rows) {
    const decision = decisions.get(row.id);
    if (
      !decision ||
      !decision.fields ||
      typeof decision.fields !== 'object' ||
      Array.isArray(decision.fields) ||
      Object.keys(decision.fields).length !== row.fields.length
    )
      throw new Problem('Teacher choices changed. Review the pull again.', 409);
    const values = {};
    for (const field of row.fields) {
      const value = decision.fields[field.key];
      if (!['draft', 'contacts'].includes(value))
        throw new Problem('Choose the saved draft or Contacts for each conflict.');
      checkLock(row.id, field.key);
      if (value === 'contacts') values[field.key] = field.incoming;
    }
    if (row.removes && values.status && body.clearAssignmentsRevision !== plan.revision)
      throw new Problem('Confirm assignment and reporting link removal before saving the pull.', 409);
    if (Object.keys(values).length) changes.push({ id: row.id, values });
    if (typeof decision.preferred !== 'string' || (row.conflict && decision.reviewed !== true))
      throw new Problem('Review the preferred name before saving the pull.');
    const preferred = preferredValue(decision.preferred);
    if (preferred !== row.incoming) planned.set(row.id, preferred);
  }
  return {
    changes,
    save(updated, actor) {
      const entries = [];
      for (const teacher of updated.teachers) {
        const source = directory.get(teacher.staffId);
        if (!source) continue;
        const draft = { basicName: teacher.basicName, status: teacher.status };
        entries.push([teacher.staffId, { source, draft, preferred: planned.get(teacher.id) }]);
      }
      const saved = Date.now();
      sql.exec(
        'INSERT OR REPLACE INTO deploy_contact_pulls VALUES(?,?,?,?,?,?)',
        updated.id,
        version.epoch,
        version.revision,
        updated.revision,
        saved,
        JSON.stringify(entries),
      );
      const result = {
        source: version.revision,
        revision: updated.revision,
        saved,
        matched: entries.length,
        plan: updated.id,
      };
      sql.exec(
        'INSERT INTO deploy_pull_receipts VALUES(?,?,?,?,?,?)',
        body.operationId,
        actor,
        updated.id,
        body.revision,
        pullCommand(body),
        JSON.stringify(result),
      );
      return result;
    },
  };
}
