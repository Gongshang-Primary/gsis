import { linkedStaff, startContacts, setupPull, pullStatus, pullReview, pullReplay, preparePull } from './contact-pull.mjs';
import { setupContactsSource } from './contacts-source.mjs';
import { readerState } from './deploy-reader.mjs';
import { setupPublications, publicationRequest, checkPublication, recordPublication } from './publication.mjs';
import { linkTeacher } from './teacher-link.mjs';
import { setup, history, snapshot, changes as recordChanges } from './recovery.mjs';
import { dutyConflicts } from '../public/safety-policy.js';
import { defaultSafety, saveSafety } from './safety.mjs';
import { saveIP, reconcileIP } from './ip.mjs';
import { resolveReporting, overlapsTeacher } from './span-contacts.mjs';
import { officers, spanError } from '../public/span-policy.js';
import { refreshTeachers, mergeTeachers } from './teachers.mjs';
import { exclusionErrors } from '../public/exclusions.js';
import { factorErrors } from '../public/offloads.js';
import { mergeMemberships, removeMemberships } from './memberships.mjs';
import { canDeploy } from '../public/teacher-policy.js';
import { listKeys, placementRoles, programLists } from '../public/program-lists.js';
import { mergeSplits, mergeSpecifics } from './splits.mjs';
import { typeRows, mergeTypes } from './types.mjs';
import { loadRows, mergeLoads } from './loads.mjs';
import { defaultSubjects } from './subjects.mjs';
import { checkNewVenues, publishedVenues, initialise, refreshVenues, mergeVenues } from './venues.mjs';
import { ambiguousPal, setupPal, palAccess, changePalAccess, canEditPal, requirePalAdmin, permittedPlans, palPlan, palRows } from './pal.mjs';
import { manualPal, canOverridePal, overridesPal } from '../public/ip-policy.js';
import { mergeOrderedRows, Problem, string } from './classes.mjs';

const adminOnly = new Set(['link-teacher', 'delete', 'refresh', 'recover', 'pull-contacts', 'contact-pull-review']);
export const operations = [
  'link-teacher',
  'contact-pull-review',
  'pull-contacts',
  'recover',
  'republish',
  'publication-review',
  'undoSave',
  'redoSave',
  ...listKeys,
  'create',
  'duplicate',
  'rename',
  'delete',
  'note',
  'publish',
  'refresh',
  'classes',
  'appointments',
  'groups',
  'memberships',
  'offloads',
  'exclusions',
  'teachers',
  'span',
  'placements',
  'ip',
  'subjects',
  'loads',
  'types',
  'splits',
  'specifics',
  'venues',
  'safety',
  'pdperiods',
  'pal',
  'pal-access',
  'pal-cells',
];

const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function replacePlacements(plan, { kind, placements }, checkLock) {
  if (!listKeys.includes(kind) || !isMap(placements)) throw new Problem('Invalid deployment grid.');
  const roleLabels = placementRoles(kind);
  const groups = new Map(plan[kind].map((row) => [row.id, row.name]));
  const staff = new Map(plan.teachers.filter(canDeploy).map((row) => [row.id, row.ttbName]));
  const departments = new Map();
  const next = {};
  for (const [group, roles] of Object.entries(placements)) {
    if (!groups.get(group)?.trim() || !isMap(roles)) throw new Problem('Choose a saved group in this Plan.');
    for (const [role, ids] of Object.entries(roles)) {
      if (!Object.hasOwn(roleLabels, role) || !Array.isArray(ids))
        throw new Problem('Invalid deployment role.');
      if (kind === 'plts' && role !== 'members' && ids.length && plan.plts.some((g) => g.id === group && g.imp))
        throw new Problem('IMP groups accept members only.');
      if (new Set(ids).size !== ids.length) throw new Problem('A teacher appears twice in the same role.');
      for (const id of ids) {
        if (!staff.has(id)) throw new Problem('Choose teachers with Deploy status in this Plan.');
        if (kind === 'departments') {
          if (departments.has(id) && departments.get(id) !== group)
            throw new Problem('Each officer may belong to only one department.');
          departments.set(id, group);
        }
      }
      if (ids.length) (next[group] ??= {})[role] = ids;
    }
  }
  const previous = plan.placements[kind] ?? {};
  const changes = [];
  for (const group of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    for (const [role, title] of Object.entries(roleLabels)) {
      const before = previous[group]?.[role] ?? [];
      const after = next[group]?.[role] ?? [];
      if (JSON.stringify(before) === JSON.stringify(after)) continue;
      checkLock(group, role);
      const names = (ids) => ids.map((id) => staff.get(id)).join(', ') || 'None';
      changes.push(
        [programLists[kind], groups.get(group), title, names(before) + ' → ' + names(after)].join(' · '),
      );
    }
  }
  plan.placements[kind] = next;
  return changes;
}

function checkPlacedTeachers(plan) {
  const eligible = new Set(plan.teachers.filter(canDeploy).map((t) => t.id));
  if (plan.safety.some((d) => Object.values(d.teachers).some((id) => !eligible.has(id))))
    throw new Problem(
      'Remove safety duty assignments before deleting a teacher or changing Deploy status.',
      409,
    );
  for (const grid of Object.values(plan.placements)) {
    for (const roles of Object.values(grid)) {
      if (Object.values(roles).some((ids) => ids.some((id) => !eligible.has(id))))
        throw new Problem(
          'Remove deployment assignments before deleting a teacher or changing Deploy status.',
          409,
        );
    }
  }
}

function date(value = '') {
  if (value === '') return '';
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  ) {
    throw new Problem('Enter a valid date.');
  }
  return value;
}

function metadata(body, fallback, plans) {
  const name = string(body.name);
  if (!name) throw new Problem('Enter a plan name.');
  if (plans.some((p) => p.id !== fallback?.id && p.name.toLowerCase() === name.toLowerCase())) {
    throw new Problem('This plan name already exists.');
  }
  const start = date(body.start ?? fallback?.start);
  const end = date(body.end ?? fallback?.end);
  if (start && end && end < start) throw new Problem('End date must be on or after start date.');
  return { name, start, end };
}

// The caller holds a synchronous SQLite transaction throughout each mutation.
// Audit lives separately so long histories do not expand a single plan row.
export class Store {
  constructor(sql, notify) {
    this.notify = notify;
    this.sql = sql;
    setup(sql);
    setupPal(sql);
    sql.exec('CREATE TABLE IF NOT EXISTS plans(id TEXT PRIMARY KEY, data TEXT NOT NULL)');
    sql.exec('CREATE TABLE IF NOT EXISTS audit(plan TEXT NOT NULL, data TEXT NOT NULL)');
    sql.exec('CREATE INDEX IF NOT EXISTS plan_history ON audit(plan)');
    setupPublications(sql);
    setupContactsSource(sql);
    setupPull(sql);
  }

  read(user, internal = false) {
    const [snapshot] = this.sql.exec('SELECT data FROM publications ORDER BY rowid DESC LIMIT 1');
    const published = snapshot ? JSON.parse(snapshot.data) : null;
    // PAL saves can only work with the explicitly granted plans. Readers can inspect all drafts.
    const restricted = internal && user.role === 'user' ? permittedPlans(this.sql,user) : null;
    const plans = restricted
      ? [...restricted].flatMap(id=>[...this.sql.exec('SELECT data FROM plans WHERE id=?',id)].map(r=>JSON.parse(r.data)))
      : [...this.sql.exec('SELECT data FROM plans ORDER BY rowid')].map((r) => JSON.parse(r.data));
    for (const plan of plans) {
      initialise(plan);
      for (const key of listKeys) plan[key] ??= [];
      plan.appointments ??= [];
      plan.groups ??= [];
      plan.memberships ??= {};
      plan.offloads ??= [];
      plan.exclusions ??= [];
      plan.teachers ??= [];
      plan.span ??= {};
      plan.spanContacts ??= [];
      plan.placements ??= {};
      plan.safety ??= defaultSafety();
      plan.pdPeriods ??= 2;
      plan.subjects ??= defaultSubjects();
      plan.types = typeRows(plan.subjects, plan.types);
      plan.loads = loadRows(plan.subjects, plan.loads);
    }
    if (!internal) for (const p of plans) p.audit = history(this.sql, user, p.id);
    if (!internal) for (const plan of [...plans, published])
      for (const officer of plan?.spanContacts ?? []) delete officer.staffId;
    if (!internal && user.role !== 'admin') {
      for (const plan of [...plans, published]) {
        for (const t of plan?.teachers ?? []) delete t.staffId;
        for (const e of plan?.audit ?? [])
          if (e.action === 'exclusions')
            e.detail = e.detail.replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi, '[record]');
      }
    }
    const result = { user, plans, published };
    if (internal) return result;
    if (user.role !== 'user') result.contactPulls=pullStatus(this.sql);
    result.palAccess = palAccess(this.sql,user,plans);
    if (user.role !== 'admin') result.publishedReports = readerState(user,published).plans[0]?.reports ?? [];
    if (user.role === 'user') {
      const editable = plans.filter(p => result.palAccess[p.id]?.canEdit);
      if (editable.length) result.palPlans = editable.map(palPlan);
    }
    return result;
  }

  apply(user, action, body, locks = []) {
    if (user.role !== 'admin' && user.role !== 'power' &&
        !(user.role==='user' && ['pal','pal-cells'].includes(action)))
      throw new Problem('Deploy is read only.',403);
    if (!operations.includes(action)) throw new Problem('Unknown operation.', 404);
    if (!body || typeof body !== 'object' || Array.isArray(body))
      throw new Problem('Expected a JSON object.');
    if (adminOnly.has(action) && user.role !== 'admin')
      throw new Problem('Administrator access required.', 403);
    if (body.expectedActor !== user.email) throw new Problem('Account changed. Reload before saving.', 403);
    const palEditor = canEditPal(this.sql,user,body.id);
    if (action === 'pal' || action === 'pal-cells') {
      requirePalAdmin(user,palEditor);
      const permitted = ['expectedActor','id','revision','clientId',action==='pal'?'enabled':'changes'];
      if (Object.keys(body).some(key=>!permitted.includes(key))) throw new Problem('Save PAL changes separately.');
    }
    if (action==='pull-contacts') {
      const receipt=pullReplay(this.sql,user,body);
      if (receipt) return {...this.read(user),pullReceipt:receipt,pullReplay:true};
    }
    const preview = action === 'publication-review';
    if (preview) action = body.edition === undefined ? 'publish' : 'republish';
    const publication = publicationRequest(this.sql, user.email, action, body);
    if (preview && publication?.replay) throw new Problem('Already published. Check Publications.',409);
    if (publication?.replay) return { ...this.read(user), ...publication.replay };
    const { plans, published } = this.read(user, true);
    if (action === 'recover') {
      const fromEdition = body.edition !== undefined;
      if (fromEdition && (!Number.isSafeInteger(body.edition) || body.edition < 1 || body.point !== undefined))
        throw new Problem('Choose a publication.');
      const [entry] = fromEdition
        ? this.sql.exec('SELECT data FROM publications WHERE rowid=?',body.edition)
        : this.sql.exec('SELECT data FROM recovery WHERE id=?', body.point);
      if (!entry) throw new Problem('Recovery point not found.');
      const restored = JSON.parse(entry.data);
      const original = restored.id;
      restored.id = crypto.randomUUID();
      restored.name = metadata({ name: body.name }, null, plans).name;
      restored.revision = 1;
      if (fromEdition) {
        delete restored.publishedAt;
        delete restored.publishedBy;
        restored.audit=[];
      }
      this.sql.exec('INSERT INTO plans VALUES(?,?)', restored.id, JSON.stringify(restored));
      this.sql.exec(
        'INSERT INTO audit VALUES(?,?)',
        restored.id,
        JSON.stringify({
          actor: user.email,
          action,
          sourcePlanId: original,
          at: new Date().toISOString(),
          detail: fromEdition ? 'Copied publication '+body.edition+' for Contacts review' : 'Recovered into a separate draft',
        }),
      );
      return this.read(user);
    }
    if (action === 'republish') {
      const [entry] = this.sql.exec('SELECT data FROM publications WHERE rowid=?', body.edition);
      if (!entry) throw new Problem('Unknown publication.');
      const edition = JSON.parse(entry.data);
      if (dutyConflicts(edition.safety ?? []).size)
        throw new Problem('Resolve overlapping safety duties.', 409);
      const review = checkPublication(this.sql,publication,body,edition,preview);
      if (preview) return review;
      const at = new Date().toISOString();
      const publicationReceipt = recordPublication(this.sql, publication, {
        ...edition, publishedAt: at, publishedBy: user.email,
      }, this.notify);
      this.sql.exec(
        'INSERT INTO audit VALUES(?,?)',
        edition.id,
        JSON.stringify({
          actor: user.email,
          action,
          sourcePlanId: edition.id,
          at,
          detail: 'Republished revision ' + edition.revision,
        }),
      );
      return { ...this.read(user), publicationReceipt };
    }
    const source = plans.find((p) => p.id === body.id);
    if (action !== 'create' && !source) throw new Problem('Plan not found.', 404);
    if (
      ![
        ...listKeys,
        'create',
        'classes',
        'appointments',
        'groups',
        'memberships',
        'offloads',
        'exclusions',
        'teachers',
        'subjects',
        'loads',
        'types',
        'splits',
        'specifics',
        'venues',
        'note',
      ].includes(action) &&
      body.revision !== source.revision
    ) {
      throw new Problem('This plan has changed. Review the latest version and try again.', 409);
    }
    if (action === 'pal-access') {
      changePalAccess(this.sql,user,body);
      return this.read(user);
    }
    const checkLock = (rowId, field) => {
      if (
        locks.some(
          (lock) =>
            lock.planId === body.id &&
            lock.rowId === rowId &&
            lock.field === field &&
            (lock.clientId !== body.clientId || lock.email !== user.email),
        )
      ) {
        throw new Problem('Another user is editing this cell.', 409);
      }
    };
    if (action==='contact-pull-review') return pullReview(this.sql,source);
    let pull;
    const originalState = source ? structuredClone(source) : null;
    let plan = source;
    let detail;
    const reconcile =
      plan?.ip?.rows &&
      ['classes', 'subjects', 'types', 'loads', 'teachers', 'pull-contacts', 'venues', 'pal'].includes(action);
    const prior = reconcile && {
      subjects: [...plan.subjects],
      classes: [...plan.classes],
      venues: [...plan.venues],
    };
    const removed = [];
    if (body.removals !== undefined) {
      if (
        ![
          ...listKeys,
          'classes',
          'venues',
          'appointments',
          'groups',
          'offloads',
          'exclusions',
          'teachers',
          'subjects',
        ].includes(action) ||
        !Array.isArray(body.removals) ||
        body.removals.length > 500
      )
        throw new Problem('Invalid row deletions.');
      if (action === 'teachers' && body.removals.length && user.role !== 'admin')
        throw new Problem('Only administrators can delete teachers.', 403);
      for (const item of body.removals) {
        const index = plan[action].findIndex((r) => r.id === item?.id);
        if (index < 0 || item.revision !== plan.revision)
          throw new Problem('The Plan changed. Review the latest rows before deleting.', 409);
        const { id } = item;
        if (
          locks.some(
            (l) =>
              l.planId === plan.id &&
              (l.rowId === id ||
                (action === 'groups' && l.field === id) ||
                (action === 'subjects' && (l.field === id || l.rowId.endsWith(':' + id)))),
          )
        )
          throw new Problem('A planner is editing this row.', 409);
        if (
          ['groups', 'appointments'].includes(action) &&
          plan.offloads.some((r) => r.targets === (action === 'groups' ? 'g:' : 'a:') + id)
        )
          throw new Problem('Remove the linked Offload Factor first.', 409);
        if (
          action === 'teachers' &&
          (plan.exclusions.some((e) => e.teacherId === id) ||
            plan.ip?.assignments?.some((a) => a.teacherId === id))
        )
          throw new Problem('Remove linked exclusions and assignments first.', 409);
        if (listKeys.includes(action) && plan.placements[action]?.[id])
          throw new Problem('Remove assignments from this group before deleting it.', 409);
        const [row] = plan[action].splice(index, 1);
        removeMemberships(plan, action, id, removed);
        if (action === 'teachers') removed.push('Deleted teacher ' + row.ttbName);
        else removed.push('Deleted ' + action + ' row ' + JSON.stringify(row));
        if (action === 'subjects') {
          delete plan.specifics?.[id];
          for (const level of plan.loads) delete plan.splits?.[level.level + ':' + id];
        }
        if (action === 'venues' && plan.ip?.venues) delete plan.ip.venues[id];
      }
      if (removed.length && action !== 'venues' && action !== 'teachers') {
        if (
          !Array.isArray(body[action]) ||
          !Array.isArray(body.base) ||
          body.removals.some(
            (item) =>
              !body.base.some((r) => r?.id === item.id) || body[action]?.some((r) => r?.id === item.id),
          )
        )
          throw new Problem('Check the rows marked for deletion.');
        body = {
          ...body,
          base: body.base.filter((r) => !body.removals.some((item) => item.id === r.id)),
        };
      }
    }
    switch (listKeys.includes(action) ? 'programList' : action) {
      case 'create':
      case 'duplicate': {
        const original = action === 'duplicate' ? source : null;
        const defaults = original && {
          start: original.start,
          end: original.end,
        };
        plan = {
          id: crypto.randomUUID(),
          revision: 0,
          ...metadata(body, defaults, plans),
          note: original?.note ?? string(body.note ?? '', 10000),
          classes: original?.classes ?? [],
          appointments: original?.appointments ?? [],
          groups: original?.groups ?? [],
          memberships: original?.memberships ?? {},
          offloads: original?.offloads ?? [],
          exclusions: original?.exclusions ?? [],
          teachers: original?.teachers ?? [],
          span: original?.span ?? {},
          spanContacts: original?.spanContacts ?? [],
          safety: original?.safety ?? defaultSafety(),
          pdPeriods: original?.pdPeriods ?? 2,
          placements: original?.placements ?? {},
          ip: original?.ip ?? {},
          subjects: original?.subjects ?? defaultSubjects(),
          venues: original?.venues ?? publishedVenues(published),
          venueSchema: 1,
          palFormTeachers: original?.palFormTeachers ?? false,
          audit: [],
        };
        for (const key of listKeys) plan[key] = original?.[key] ?? [];
        plan.specifics = original?.specifics ?? {};
        plan.splits = original?.splits ?? {};
        plan.types = typeRows(plan.subjects, original?.types);
        plan.loads = loadRows(plan.subjects, original?.loads);
        startContacts(this.sql,plan,original);
        if (original) {
          detail = 'Copied ' + original.name + ' at revision ' + original.revision + ' as ' + plan.name;
        } else detail = plan.name;
        break;
      }
      case 'rename': {
        const next = metadata(body, plan, plans);
        detail =
          JSON.stringify({
            name: plan.name,
            start: plan.start,
            end: plan.end,
          }) +
          ' → ' +
          JSON.stringify(next);
        Object.assign(plan, next);
        break;
      }
      case 'note':
        checkLock(plan.id, 'note');
        detail = JSON.stringify(plan.note) + ' → ';
        plan.note = string(body.note ?? '', 10000);
        detail += JSON.stringify(plan.note);
        break;
      case 'span': {
        const priorStaff = officers(plan);
        const changes = Object.hasOwn(body, 'spanContacts')
          ? resolveReporting(this, user, plan, published, body.spanContacts) : [];
        const staff = officers(plan);
        const error = spanError(staff, body.span);
        if (error) throw new Problem(error);
        for (const [id, person] of new Map([...priorStaff, ...staff])) {
          if (plan.span[id] === body.span[id]) continue;
          const label = (key) => (staff.get(key) ?? priorStaff.get(key))?.name || 'Unassigned';
          changes.push(person.name + ' · ' + label(plan.span[id]) + ' → ' + label(body.span[id]));
        }
        if (!changes.length) return this.read(user);
        detail = changes.join('\n');
        plan.span = body.span;
        break;
      }
      case 'pal-cells':
      case 'ip': {
        const initial = !plan.ip?.rows;
        const rows = action === 'pal-cells' ? palRows(plan,body.changes) : body.rows;
        const changes = saveIP(plan, rows, user, checkLock, plan, palEditor);
        if (!changes.length && !initial) return this.read(user);
        detail = changes.join('\n') || 'Initialised IP assignments';
        break;
      }
      case 'safety': {
        const changes = saveSafety(plan, body.safety, checkLock);
        if (!changes.length) return this.read(user);
        detail = changes.join('\n');
        break;
      }
      case 'placements': {
        const changes = replacePlacements(plan, body, checkLock);
        if (!changes.length) return this.read(user);
        detail = changes.join('\n');
        break;
      }
      case 'link-teacher':
        detail = linkTeacher(this.sql, plan, published, body);
        linkedStaff(this.sql,[plan.teachers.at(-1).staffId]);
        refreshTeachers(plan, true);
        break;
      case 'pull-contacts': {
        pull=preparePull(this.sql,plan,body,checkLock);
        mergeTeachers(plan,pull.changes,checkLock,body.clearAssignmentsRevision,user);
        checkPlacedTeachers(plan);
        detail='Reviewed Contacts revision ' + body.source.revision + ' · ' + pull.changes.length + ' teacher rows changed';
        break;
      }
      case 'teachers': {
        const changes = mergeTeachers(plan, body.edits, checkLock, body.clearAssignmentsRevision, user, body.revision === plan.revision);
        checkPlacedTeachers(plan);
        if (!removed.length && !changes.length) return this.read(user);
        detail = [...removed, ...changes].join('\n');
        break;
      }
      case 'programList':
      case 'appointments':
      case 'exclusions':
      case 'offloads':
      case 'groups':
      case 'subjects':
      case 'classes': {
        const { rows, changes } = mergeOrderedRows(plan[action], body, checkLock, action);
        changes.unshift(...removed);
        if (!changes.length) return this.read(user);
        if (action === 'exclusions') {
          const [problem] = exclusionErrors(rows, plan);
          if (problem) throw new Problem(problem.label);
        }
        if (action === 'offloads') {
          const [problem] = factorErrors(rows, plan);
          if (problem) throw new Problem(problem.label);
        }
        if (
          listKeys.includes(action) &&
          rows.some((row) => !row.name.trim() && plan.placements[action]?.[row.id])
        )
          throw new Problem('Remove assignments before clearing the group name.', 409);
        if (action === 'plts' && rows.some((g) => g.imp && Object.entries(plan.placements.plts?.[g.id] || {})
          .some(([role, ids]) => role !== 'members' && ids.length)))
          throw new Problem('Remove IC assignments before changing a PLT to IMP.', 409);
        plan[action] = rows;
        if (action === 'subjects') {
          if (ambiguousPal(rows)) throw new Problem('Keep PAL and FT codes distinct and use only one PAL subject.');
          plan.loads = loadRows(rows, plan.loads);
          plan.types = typeRows(rows, plan.types);
        }
        detail = changes.join('\n');
        break;
      }
      case 'specifics':
      case 'splits':
      case 'types':
      case 'memberships':
      case 'loads': {
        const merge = {
          specifics: mergeSpecifics,
          splits: mergeSplits,
          types: mergeTypes,
          loads: mergeLoads,
          memberships: mergeMemberships,
        }[action];
        const { rows, changes } = merge(plan, body.edits, checkLock);
        if (!changes.length) return this.read(user);
        plan[action] = rows;
        detail = changes.join('\n');
        break;
      }
      case 'venues': {
        checkNewVenues(this.sql,body.edits,originalState.venues,plans);
        const { rows, changes } = mergeVenues(plan.venues, body.edits, checkLock, body.revision===plan.revision);
        changes.unshift(...removed);
        if (!changes.length) return this.read(user);
        plan.venues = rows;
        detail = changes.join('\n');
        break;
      }
      case 'pdperiods': {
        const value = body.periods;
        if (typeof value !== 'number' || value < 0 || !Number.isSafeInteger(value * 2))
          throw new Problem('Enter zero or a positive number in half period steps.');
        if (value === plan.pdPeriods) return this.read(user);
        detail = 'Weekly PD periods per PLT · ' + plan.pdPeriods + ' → ' + value;
        plan.pdPeriods = value;
        break;
      }
      case 'pal': {
        if (typeof body.enabled !== 'boolean') throw new Problem('Choose on or off.');
        if (plan.palFormTeachers === body.enabled) return this.read(user);
        if (ambiguousPal(plan.subjects)) throw new Problem('Check the PAL and FT subject codes first.',409);
        for (const row of plan.ip?.rows ?? [])
          for (const subject of plan.subjects)
            if (canOverridePal(row,subject) && !overridesPal(row,subject.id)) checkLock(row.id,subject.id);
        plan.palFormTeachers = body.enabled;
        detail = 'Include P1 and P2 form teachers in PAL · ' + (body.enabled ? 'On' : 'Off');
        break;
      }
      case 'refresh': {
        const venues = refreshVenues(plan.venues,published);
        detail = 'Added ' + (venues.length - plan.venues.length) + ' missing venues';
        plan.venues = venues;
        break;
      }
      case 'undoSave':
      case 'redoSave': {
        const [saved] = this.sql.exec(
          'SELECT data FROM reversals WHERE plan=? AND actor=? AND client=? AND revision=? AND operation=?',
          source.id,
          user.email,
          body.clientId || '',
          source.revision,
          action,
        );
        if (!saved || !body.clientId || locks.some((l) => l.planId === source.id))
          throw new Problem('No matching session change or plan is being edited.', 409);
        const previous = JSON.parse(saved.data);
        if (user.role !== 'admin' && previous.teachers.length !== plan.teachers.length)
          throw new Problem('Administrator required.', 403);
        if (previous.palFormTeachers !== plan.palFormTeachers || manualPal(previous) !== manualPal(plan))
          requirePalAdmin(user,palEditor);
        plan = { ...previous, revision: source.revision };
        detail = action === 'undoSave' ? 'Reverted last session save' : 'Reapplied last session save';
        break;
      }
      case 'publish':
        if (dutyConflicts(plan.safety).size)
          throw new Problem('Resolve overlapping safety duties before publication.', 409);
        if (preview) return checkPublication(this.sql,publication,body,plan,true);
        checkPublication(this.sql,publication,body,plan,false);
        detail = 'Published snapshot of ' + plan.name;
        break;
      case 'delete':
        if (published?.id === plan.id) throw new Problem('Cannot delete the published plan.', 409);
        if (locks.some((lock) => lock.planId === plan.id))
          throw new Problem('This plan is being edited.', 409);
        this.sql.exec('DELETE FROM plans WHERE id=?', plan.id);
        this.sql.exec('DELETE FROM deploy_contact_pulls WHERE plan=?', plan.id);
        this.sql.exec('DELETE FROM deploy_contact_bases WHERE target=?', plan.id);
        this.sql.exec('DELETE FROM deploy_pull_receipts WHERE plan=?', plan.id);
        snapshot(this.sql, plan, user, 'Trash');
        this.sql.exec('DELETE FROM reversals WHERE plan=?', plan.id);
        this.sql.exec(
          'INSERT INTO audit VALUES(?,?)',
          plan.id,
          JSON.stringify({
            actor: user.email,
            action,
            sourcePlanId: plan.id,
            at: new Date().toISOString(),
            detail: 'Moved to Trash',
          }),
        );
        return this.read(user);
    }
    if (['teachers', 'pull-contacts', 'groups', 'appointments', 'memberships', 'subjects', 'specifics'].includes(action))
      refreshTeachers(plan, true);
    if (reconcile) {
      const changes = reconcileIP(
        plan,
        user,
        checkLock,
        prior,
        action === 'loads' && body.clearUnavailable === true,
        palEditor,
      );
      if (changes.length) detail += '\nIP · ' + changes.join('\nIP · ');
    }
    if (plan.spanContacts?.some((r) => overlapsTeacher(plan, r)))
      throw new Problem('Remove the duplicate reporting contact in Span before adding that teacher.', 409);
    // A change of status or SL membership affects only the direct links concerned.
    if (
      ['teachers', 'pull-contacts', 'groups', 'memberships', 'appointments'].includes(action) &&
      Object.keys(plan.span).length
    ) {
      const staff = officers(plan);
      for (const [id, ro] of Object.entries(plan.span)) {
        if (staff.has(id) && !staff.get(id).leader && staff.has(ro)) continue;
        detail +=
          '\nReporting link removed: ' +
          [id, ro]
            .map((key) => plan.teachers.find((t) => t.id === key)?.ttbName || 'Deleted teacher')
            .join(' → ');
        delete plan.span[id];
      }
    }
    if (originalState && action !== 'duplicate') {
      if (
        action === 'pull-contacts' ||
        action === 'link-teacher' ||
        action === 'publish' ||
        body.removals?.length ||
        body.imported ||
        body.edits?.length > 1 ||
        action === 'undoSave' ||
        action === 'redoSave'
      )
        snapshot(this.sql, originalState, user, action);
      if (body.clientId && action !== 'publish' && action !== 'pull-contacts')
        this.sql.exec(
          'INSERT OR REPLACE INTO reversals VALUES(?,?,?,?,?,?)',
          plan.id,
          user.email,
          body.clientId,
          plan.revision + 1,
          action === 'undoSave' ? 'redoSave' : 'undoSave',
          JSON.stringify(originalState),
        );
    }
    plan.revision++;
    const event = {
      revision: plan.revision,
      count: originalState && action !== 'duplicate' ? recordChanges(this.sql, originalState, plan) : 0,
      sourcePlanId: action === 'duplicate' ? source.id : plan.id,
      at: new Date().toISOString(),
      actor: user.email,
      action,
      detail,
    };
    this.sql.exec(
      'INSERT INTO plans(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
      plan.id,
      JSON.stringify({ ...plan, audit: [] }),
    );
    this.sql.exec('INSERT INTO audit(plan,data) VALUES(?,?)', plan.id, JSON.stringify(event));
    if (pull) {
      const pullReceipt=pull.save(plan,user.email);
      return {...this.read(user),pullReceipt};
    }
    if (action === 'publish') {
      const publicationReceipt = recordPublication(this.sql, publication, {
        ...plan, audit: [], publishedAt: event.at, publishedBy: user.email,
      }, this.notify);
      return { ...this.read(user), publicationReceipt };
    }
    return this.read(user);
  }
}
