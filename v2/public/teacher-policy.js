export const teacherFields = {
  custom: 'Modifiers',
  basicName: 'Basic Name',
  appointmentId: 'Appointment',
  acting: 'Ag.',
  actingIds: 'Acting appointments',
  employmentIds: 'Employment',
  subjectIds: 'Subj modifier',
  status: 'Status',
  notes: 'Notes',
  manualOffload: 'Offload %',
};
export const emptyTeacher = {
  basicName: '',
  custom: '',
  appointmentId: '',
  acting: false,
  actingIds: '',
  employmentIds: '',
  subjectIds: '',
  status: 'Deploy',
  notes: '',
  manualOffload: 'auto',
};
export const statuses = ['Deploy', 'Active', 'Inactive'];
export const isActive = (t) => t.status === 'Deploy' || t.status === 'Active';
export const canDeploy = (t) => t.status === 'Deploy';
export const ids = (value) => (value ? value.split(',') : []);
export const normal = (value) => value.trim().replace(/\s+/g, ' ').toLowerCase();
export const shortName = (item) => item.short || item.name;
export function teacherCatalog(plan) {
  const appointments = plan.appointments.filter(shortName);
  const employment = plan.groups.filter((g) => g.employment && shortName(g));
  const subjects = plan.subjects.filter((s) => plan.specifics?.[s.id]?.specialist && shortName(s));
  return { appointments, employment, subjects };
}
// Keep single appointment plans readable. Mixed roles carry their own acting flags.
export function rolesOf(row) {
  const all = ids(row.appointmentId);
  const acting = row.acting ? all : ids(row.actingIds);
  return { all, acting, appointments: all.filter((id) => !acting.includes(id)) };
}
export function roleLabel(row, items, label = shortName) {
  const { all, acting } = rolesOf(row);
  return items
    .filter((item) => all.includes(item.id))
    .map((item) => (acting.includes(item.id) ? 'Ag. ' : '') + label(item))
    .join('; ');
}
export function groupIds(row, plan) {
  return new Set([
    ...ids(row.appointmentId).flatMap((id) => plan.memberships?.[id] ?? []),
    ...ids(row.employmentIds),
  ]);
}
export function teacherOrder(plan) {
  const classes = new Map(plan.classes.map((r, i) => [r.id, i]));
  const form = new Map();
  for (const a of plan.ip?.assignments ?? []) {
    if (!a.formTeacher || !/^P[1-6]$/.test(a.level) || !classes.has(a.classId)) continue;
    const rank = Number(a.level[1]) * 1000 + classes.get(a.classId);
    form.set(a.teacherId, Math.min(rank, form.get(a.teacherId) ?? Infinity));
  }
  const rank = (row) => {
    if (canDeploy(row)) return form.get(row.id) ?? Infinity;
    if (row.status === 'Active') {
      const groups = groupIds(row, plan);
      const index = plan.groups.findIndex((g) => groups.has(g.id));
      return index < 0 ? Infinity : index;
    }
    return Infinity;
  };
  return (a, b) =>
    statuses.indexOf(a.status) - statuses.indexOf(b.status) ||
    rank(a) - rank(b) ||
    a.ttbName.localeCompare(b.ttbName, 'en', { sensitivity: 'base', numeric: true });
}

export function teacherName(row, plan, catalog = teacherCatalog(plan)) {
  const base = row.basicName.trim();
  const seen = new Set([...base.matchAll(/\(([^()]+)\)/g)].map((m) => normal(m[1])));
  const tags = [];
  function append(raw) {
    const tag = raw
      ?.trim()
      .replace(/^\(([^()]*)\)$/, '$1')
      .trim();
    if (!tag || seen.has(normal(tag))) return;
    seen.add(normal(tag));
    tags.push('(' + tag + ')');
  }
  const employment = ids(row.employmentIds),
    subjects = ids(row.subjectIds);
  for (const g of catalog.employment)
    if (employment.includes(g.id) && normal(shortName(g)) !== 'mk') append(shortName(g));
  for (const subject of catalog.subjects)
    if (subjects.includes(subject.id)) append(plan.specifics[subject.id].suffix);
  const groups = groupIds(row, plan);
  if (plan.groups.some((g) => groups.has(g.id) && normal(shortName(g)) === 'mk')) append('MK');
  const automatic = tags.join(' ');
  for (const tag of row.custom.split(/[,;]+/)) append(tag);
  return { automatic, ttbName: base ? [base, ...tags].join(' ') : '' };
}
export function teacherErrors(rows, plan) {
  const catalog = teacherCatalog(plan),
    issues = [],
    seen = new Map();
  rows.forEach((row, i) => {
    const error = (key, message) =>
      issues.push({ id: row.id, key, label: 'Row ' + (i + 1) + ' · ' + message });
    if (!row.basicName.trim() || row.basicName.length > 160 || /[\r\n\0]/.test(row.basicName))
      error('basicName', 'Enter a Basic Name of up to 160 characters.');
    if (row.custom.length > 160 || /[\r\n\0]/.test(row.custom))
      error('custom', 'Enter modifiers on one line, up to 160 characters.');
    if (row.notes.length > 4000 || row.notes.includes('\0'))
      error('notes', 'Use up to 4000 characters for Notes.');
    if (!statuses.includes(row.status)) error('status', 'Choose Deploy, Active or Inactive.');
    const { all, acting } = rolesOf(row);
    if (
      (row.acting && (!all.length || row.actingIds)) ||
      new Set(acting).size !== acting.length ||
      acting.some((id) => !all.includes(id))
    )
      error('appointmentId', 'Choose a selected appointment for Ag.');
    const manual = row.manualOffload ?? 'auto';
    if (manual && manual !== 'auto' && (!/^\d+(?:\.\d+)?%?$/.test(manual) || parseFloat(manual) > 100))
      error('manualOffload', 'Use an offload from 0 to 100%.');
    for (const [field, options] of [
      ['appointmentId', catalog.appointments],
      ['employmentIds', catalog.employment],
      ['subjectIds', catalog.subjects],
    ]) {
      const keys = ids(row[field]);
      if (new Set(keys).size !== keys.length || keys.some((id) => !options.some((o) => o.id === id)))
        error(field, 'Review ' + teacherFields[field] + ' choices.');
    }
    const { ttbName } = teacherName(row, plan, catalog);
    if (ttbName.length > 160) error('ttbName', 'TTb Name exceeds 160 characters.');
    if (ttbName) {
      const key = normal(ttbName);
      if (!seen.has(key)) seen.set(key, []);
      seen
        .get(key)
        .push({ id: row.id, key: 'ttbName', label: 'Row ' + (i + 1) + ' · Duplicate TTb Name ' + ttbName });
    }
  });
  for (const matches of seen.values()) if (matches.length > 1) issues.push(...matches);
  return issues;
}
export function affectedByStatus(plan) {
  const placed = new Set([
    ...(plan.ip?.assignments || []).map((a) => a.teacherId),
    ...plan.safety.flatMap((slot) => Object.values(slot.teachers)),
    ...Object.values(plan.placements || {}).flatMap((grid) =>
      Object.values(grid).flatMap((roles) => Object.values(roles).flat()),
    ),
  ]);
  const links = new Set([...Object.keys(plan.span || {}), ...Object.values(plan.span || {})]);
  return (teacher, status) =>
    (teacher.status === 'Deploy' && status !== 'Deploy' && placed.has(teacher.id)) ||
    (teacher.status !== 'Inactive' && status === 'Inactive' && links.has(teacher.id));
}
