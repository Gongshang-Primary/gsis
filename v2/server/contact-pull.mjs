import { compareAppointments, assignmentValues, sameRoles } from './contact-appointments.mjs';
import { affectedByStatus } from '../public/teacher-policy.js';
import { Problem, uuid } from './classes.mjs';
import { contactsVersion } from './contacts-source.mjs';
import { linkedContacts } from './contacts-projection.mjs';
import { preferredValue } from './contact-preferred.mjs';

export function setupPull(sql) {
  sql.exec(
    'CREATE TABLE IF NOT EXISTS deploy_known_contacts(staff TEXT PRIMARY KEY, profiled INTEGER NOT NULL)',
  );
  sql.exec(`CREATE TABLE IF NOT EXISTS deploy_contact_bases(
    target TEXT PRIMARY KEY,epoch TEXT NOT NULL,source INTEGER NOT NULL,data TEXT NOT NULL)`);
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
  const required = new Set(
    [...sql.exec('SELECT staff FROM deploy_known_contacts WHERE profiled=1')].map((r) => r.staff),
  );
  for (const t of linkedContacts({ sql }, profiles, true)) {
    if (required.has(t.staffId) && !profiles.has(t.staffId)) continue;
    if (source.has(t.staffId))
      throw new Problem('Multiple Contacts rows share a staff identity. Review Contacts.', 409);
    source.set(t.staffId, {
      basicName: t.basicName || '',
      ttbName: t.ttbName,
      status: t.status,
      roles: t.roles,
      preferredName: profiles.get(t.staffId)?.preferredName || '',
    });
  }
  for (const [staff, p] of profiles) {
    if (source.has(staff) || !p.directoryName) continue;
    source.set(staff, {
      basicName: p.directoryBasicName || p.directoryName,
      ttbName: p.directoryName,
      status: p.directoryStatus || 'Active',
      roleLabel: p.directoryRole || '',
      preferredName: p.preferredName || '',
    });
  }
  return source;
}

function knownStaff(sql) {
  return new Set([...sql.exec('SELECT staff FROM deploy_known_contacts')].map((r) => r.staff));
}

export function linkedStaff(sql, staffIds) {
  if (!staffIds.length) return;
  sql.exec(
    `INSERT INTO deploy_known_contacts
    SELECT s.value,EXISTS(SELECT 1 FROM contact_profiles WHERE staff=s.value)
    FROM json_each(?) AS s WHERE 1
    ON CONFLICT(staff) DO UPDATE SET profiled=1 WHERE profiled=0 AND excluded.profiled=1`,
    JSON.stringify(staffIds),
  );
}

function choices(sql, plan, source, prior) {
  const known = knownStaff(sql);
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
      if (was?.source || known.has(staffId))
        throw new Problem(
          'A previously matched teacher is missing from Contacts. Check the directory before retrying.',
          409,
        );
      rows.push({
        id,
        name: teacher.ttbName,
        sourceName: teacher.ttbName,
        fields: [],
        newTeacher: true,
        preferred: was?.preferred ?? '',
        incoming: '',
        conflict: false,
      });
      draftOnly++;
      continue;
    }
    const fields = [];
    for (const key of ['basicName', 'status']) {
      if (!next[key] || next[key] === teacher[key]) continue;
      const changed = !was?.source || was.source[key] !== next[key];
      const own = !was?.source || was.draft[key] !== teacher[key] || was.source[key] !== was.draft[key];
      fields.push({
        key,
        saved: teacher[key],
        incoming: next[key],
        choice: changed ? (own ? '' : 'contacts') : 'draft',
      });
    }
    const appointment = compareAppointments(plan, teacher, next);
    if (appointment) fields.push(appointment);
    const preferred = was?.preferred ?? next.preferredName;
    const conflict =
      was?.preferred !== undefined &&
      was.source?.preferredName !== next.preferredName &&
      preferred !== next.preferredName;
    rows.push({
      id,
      name: teacher.ttbName,
      sourceName: next.ttbName,
      roleLabel: next.roleLabel,
      fields,
      removes: removes(teacher, next.status),
      preferred,
      previous:
        was?.source && was.source.preferredName !== next.preferredName ? was.source.preferredName : undefined,
      incoming: next.preferredName,
      conflict,
    });
  }
  return { rows, draftOnly, unlinked: source.size - rows.length + draftOnly };
}

export function pullReview(sql, plan) {
  const source = contactsVersion(sql);
  const prior = lastPull(sql, plan.id);
  return {
    source,
    revision: plan.revision,
    ...choices(sql, plan, sourceRows(sql), anchor(sql, plan.id)),
    last: prior && { source: prior.source, saved: prior.saved },
  };
}

// Never accept a different decision set under a prior receipt. The command
// is private and is never included in plan reads, history or backup exports.
function pullCommand(body) {
  return JSON.stringify([
    body.source?.epoch,
    body.source?.revision,
    body.decisions,
    body.clearAssignmentsRevision,
  ]);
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
  const { rows, draftOnly } = choices(sql, plan, directory, anchor(sql, plan.id));
  const selected = body.decisions;
  if (!Array.isArray(selected) || selected.length !== rows.length)
    throw new Problem('Review every matched teacher before saving this pull.', 409);
  const decisions = new Map(selected.map((r) => [r?.id, r]));
  const changes = [];
  const planned = new Map();
  const staffByRow = new Map(plan.teachers.map((t) => [t.id, t.staffId]));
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
      if (value !== 'contacts') continue;
      if (field.manual) throw new Problem('Reconcile the appointment list before taking this role.', 409);
      if (field.key === 'appointmentId') {
        if (field.removes && body.clearAssignmentsRevision !== plan.revision)
          throw new Problem('Confirm removal of the affected reporting link.', 409);
        Object.assign(values, assignmentValues(directory.get(staffByRow.get(row.id)).roles));
      } else values[field.key] = field.incoming;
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

        const draft = { basicName: teacher.basicName, status: teacher.status };
        entries.push([teacher.staffId, { source, draft, preferred: planned.get(teacher.id) }]);
      }
      linkedStaff(
        sql,
        entries.filter(([, r]) => r.source).map(([staffId]) => staffId),
      );
      writeBase(sql, updated.id, version, entries);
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
        matched: entries.length - draftOnly,
        draftOnly,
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
// A base records what this exact draft or edition was compared against.
// It cannot stand in for the administrator's last explicit pull receipt.
function writeBase(sql, target, version, entries) {
  sql.exec(
    'INSERT OR REPLACE INTO deploy_contact_bases VALUES(?,?,?,?)',
    target,
    version.epoch,
    version.revision,
    JSON.stringify(entries),
  );
}

function base(sql, target) {
  const [row] = sql.exec('SELECT * FROM deploy_contact_bases WHERE target=?', target);
  if (!row) return;
  return { ...row, staff: new Map(JSON.parse(row.data)) };
}

function anchor(sql, id) {
  return base(sql, id) ?? lastPull(sql, id);
}

export function startContacts(sql, plan, original) {
  if (!original) {
    // A brand new empty plan has not copied any old choices.
    const [version] = sql.exec('SELECT epoch,revision FROM contacts_source WHERE id=1');
    if (version) writeBase(sql, plan.id, version, []);
    return;
  }
  const prior = anchor(sql, original.id);
  if (!prior) return;
  // Copy the source that was actually checked, even when it is now stale.
  // Private preferred name proposals remain in the original draft.
  const entries = [...prior.staff].map(([id, { source, draft }]) => [id, { source, draft }]);
  writeBase(sql, plan.id, { epoch: prior.epoch, revision: prior.source }, entries);
}

export function compareContacts(sql, plan, edition, version) {
  const prior = edition ? base(sql, 'edition:' + edition) : anchor(sql, plan.id);
  const last = edition ? null : lastPull(sql, plan.id);
  const display = last && { source: last.source, saved: last.saved };
  if (prior?.epoch === version.epoch && prior.source === version.revision)
    return {
      fresh: true,
      last: display,
      proposals: (plan.teachers ?? []).filter((t) => prior.staff.get(t.staffId)?.preferred !== undefined)
        .length,
    };
  const directory = sourceRows(sql);
  const known = knownStaff(sql);
  let changed = 0,
    missing = 0,
    matched = 0;
  for (const { staffId } of plan.teachers ?? []) {
    const now = directory.get(staffId);
    const was = prior?.staff.get(staffId)?.source;
    if (!now) {
      if (was || known.has(staffId)) missing++;
    } else {
      matched++;
      if (
        !was ||
        !sameRoles(was.roles, now.roles) ||
        ['basicName', 'ttbName', 'status', 'preferredName', 'roleLabel'].some((key) => was[key] !== now[key])
      )
        changed++;
    }
  }
  return { fresh: false, last: display, previous: prior?.source, matched, changed, missing };
}

// Independent directory entries reappear when a plan omits a linked teacher.
// Never let an edition scoped Inactive decision silently expire into Active.
export function preserveInactive(sql, plan) {
  const retained = new Set((plan.teachers ?? []).map((t) => t.staffId));
  const profiles = new Map(
    [...sql.exec('SELECT staff,data FROM contact_profiles')].map((row) => [row.staff, JSON.parse(row.data)]),
  );
  for (const t of linkedContacts({ sql }, profiles)) {
    const profile = profiles.get(t.staffId);
    if (
      retained.has(t.staffId) ||
      t.status !== 'Inactive' ||
      !profile?.directoryName ||
      profile.directoryStatus === 'Inactive'
    )
      continue;
    profile.directoryStatus = 'Inactive';
    sql.exec('UPDATE contact_profiles SET data=? WHERE staff=?', JSON.stringify(profile), t.staffId);
  }
}

export function publishPreferences(sql, plan) {
  const prior = anchor(sql, plan.id);
  for (const { staffId } of plan.teachers ?? []) {
    const name = prior?.staff.get(staffId)?.preferred;
    if (name === undefined) continue;
    const [row] = sql.exec('SELECT data FROM contact_profiles WHERE staff=?', staffId);
    const profile = row ? JSON.parse(row.data) : {};
    if (name) profile.preferredName = preferredValue(name);
    else delete profile.preferredName;
    sql.exec(
      `INSERT INTO contact_profiles(staff,data) VALUES(?,?)
      ON CONFLICT(staff) DO UPDATE SET data=excluded.data WHERE data<>excluded.data`,
      staffId,
      JSON.stringify(profile),
    );
  }
}

export function publishedContacts(sql, snapshot, edition, fromDraft) {
  const directory = sourceRows(sql);
  const entries = [];
  for (const { staffId, basicName, status } of snapshot.teachers ?? []) {
    const source = directory.get(staffId);
    if (source) {
      entries.push([staffId, { source, draft: { basicName, status } }]);
    }
  }
  const version = contactsVersion(sql);
  linkedStaff(
    sql,
    entries.map(([staffId]) => staffId),
  );
  writeBase(sql, 'edition:' + edition, version, entries);
  if (fromDraft) writeBase(sql, snapshot.id, version, entries);
}
