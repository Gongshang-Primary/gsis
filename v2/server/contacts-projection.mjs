import { appointmentRecord } from './contact-appointments.mjs';
import { classRows, ftSubject, rowName } from '../public/ip-policy.js';
import { roleLabel, groupIds, ids, isActive, normal, shortName } from '../public/teacher-policy.js';

const programmes = {
  dept: 'departments',
  comm: 'committees',
  cca: 'ccas',
  plt: 'plts',
  events: 'events',
  duties: 'duties',
};

// Match Store.read's single current publication. Never read editable plans or audit.
function publication(store) {
  const [snapshot] = store.sql.exec('SELECT rowid AS edition,data FROM publications ORDER BY rowid DESC LIMIT 1');
  return snapshot ? { ...JSON.parse(snapshot.data), edition: snapshot.edition } : null;
}

// Server only. Use staffId as the private account link and id as the public row key.
export function publishedTeachers(store, { includeInactive = false } = {}) {
  return (publication(store)?.teachers ?? [])
    .filter((teacher) => isActive(teacher) || (includeInactive && teacher.status === 'Inactive'))
    .map(({ id, staffId, ttbName, status }) => ({ id, staffId, ttbName, status }));
}

// An override belongs to one immutable edition. Publish and republish both advance it.
function effectiveTeacher(teacher, plan, profile) {
  if (teacher.directoryOnly) return teacher;
  const override = profile?.contactsOverride;
  const status = override && override.edition === plan.edition ? override.status : teacher.status;
  return { ...teacher, publishedStatus: teacher.status, edition: plan.edition, status };
}

export function linkedContacts(store, profiles, includeRoles=false) {
  const plan = publication(store);
  return (plan?.teachers ?? []).filter(t => t.staffId && (isActive(t) || t.status === 'Inactive'))
    .map(t => {
      const row=effectiveTeacher(t,plan,profiles.get(t.staffId));
      if (includeRoles) row.roles=appointmentRecord(t,plan);
      return row;
    });
}

function organisationMemberships(plan, people) {
  const organisations = {};
  for (const [key, kind] of Object.entries(programmes)) {
    const groups = (plan[kind] ?? []).filter((g) => g.name);
    organisations[key] = groups.map(({ id, name }) => ({ id, name }));
    for (const person of people.values()) person.memberships[key] = [];
    for (const group of groups) {
      const roles = plan.placements?.[kind]?.[group.id] ?? {};
      for (const id of new Set(Object.values(roles).flat())) {
        people.get(id)?.memberships[key].push(group.id);
      }
    }
  }
  return organisations;
}

function teachingAssignments(plan, people) {
  const subjects = new Map((plan.subjects ?? []).map((s) => [s.id, ftSubject(s) ? 'FT' : shortName(s)]));
  const rows = new Map((plan.ip?.rows ?? []).map((row) => [row.id, row]));
  const forms = classRows({ classes: (plan.classes ?? []).filter((c) => c.levels?.length === 6) });
  // Use the published class scope, never the name of a teaching group or a teacher's FT.
  function classesFor(row, level) {
    const keys = new Set(row.classKeys ?? (row.classIds ?? []).map((id) => row.level + ':' + id));
    const whole = row.allClasses ?? (Array.isArray(row.classIds) && !keys.size);
    return forms.filter((c) => c.level === level && (whole || keys.has(c.id))).map((c) => rowName(plan, c));
  }
  for (const a of plan.ip?.assignments ?? []) {
    const person = people.get(a.teacherId);
    const subject = subjects.get(a.subjectId);
    const row = rows.get(a.rowId);
    const groupName = row && rowName(plan, row);
    if (!person || !subject || !groupName) continue;
    if (a.formTeacher) {
      person.ftLevels.push(a.level);
      person.formTeacher = groupName;
    }
    for (const level of a.levels ?? [a.level]) {
      const classNames = row.classId ? [groupName] : classesFor(row, level);
      person.teachingAssignments.push({ level: Number(level.slice(1)), subject, groupName, classNames });
    }
  }
  return {
    subjectHeaders: [...new Set(subjects.values())].filter(Boolean),
    publishedClasses: forms.map((row) => rowName(plan, row)),
  };
}

function contact(teacher, plan, profile = {}) {
  const member = groupIds(teacher, plan);
  const groups = (plan.groups ?? [])
    .filter((g) => member.has(g.id))
    .map(shortName)
    .filter(Boolean);
  const employment = ids(teacher.employmentIds);
  const specialists = ids(teacher.subjectIds);
  return {
    id: teacher.id,
    name: teacher.ttbName,
    basicName: teacher.basicName,
    status: teacher.status,
    active: isActive(teacher) ? 'Y' : 'N',
    role: roleLabel(teacher, plan.appointments || []),
    formalRole: roleLabel(teacher, plan.appointments || [], (a) => a.name),
    groups,
    mk: groups.some((g) => normal(g) === 'mk') ? 'MK' : '',
    employment: (plan.groups ?? [])
      .filter((g) => g.employment && employment.includes(g.id))
      .map(shortName)
      .join(', '),
    subject: [
      ...new Set(
        (plan.subjects ?? [])
          .filter((s) => specialists.includes(s.id))
          .map((s) => plan.specifics?.[s.id]?.suffix || shortName(s))
          .filter(Boolean),
      ),
    ].join(', '),
    // These labels are for directory display and filtering only. Leave
    // groups, formal signature title and teaching assignments untouched.
    ...(teacher.directoryOnly
      ? {
          basicName: profile.directoryBasicName || '',
          role: profile.directoryRole || '',
          eoApptLevel: profile.directoryEoLevel || '',
          appointmentStatus: profile.directoryAppointmentStatus || '',
          employment: profile.directoryEmployment || '',
          subject: profile.directorySubject || '',
          mk: profile.directoryMk === 'MK' ? 'MK' : '',
        }
      : {}),
    statutoryName: profile.statutoryName || '',
    preferredName: profile.preferredName || '',
    mobile: profile.mobile || '',
    ext: profile.ext || '',
    dayOfBirth: profile.dayOfBirth || '',
    monthOfBirth: profile.monthOfBirth || '',
    emails: { gsps: profile.email || '', icon: profile.icon || '', ces: profile.ces || '' },
    memberships: {},
    teachingAssignments: [],
    ftLevels: [],
    formTeacher: '',
  };
}

export function projection(store, profiles = new Map(), extra = [], { includeInactive = false } = {}) {
  const plan = publication(store);
  const people = new Map();
  const inactivePeople = [];
  for (const row of [...(plan?.teachers ?? []), ...extra]) {
    const teacher = effectiveTeacher(row, plan, profiles.get(row.staffId));
    if (!isActive(teacher)) {
      if (includeInactive && teacher.status === 'Inactive')
        inactivePeople.push(contact(teacher, plan ?? {}, profiles.get(teacher.staffId)));
      continue;
    }
    people.set(teacher.id, contact(teacher, plan ?? {}, teacher.staffId && profiles.get(teacher.staffId)));
  }
  return {
    planName: plan?.name ?? '',
    publishedAt: plan?.publishedAt ?? '',
    deploymentAvailable: !!plan,
    deploymentPending: false,
    groups: (plan?.groups ?? []).map(shortName).filter(Boolean),
    ...teachingAssignments(plan ?? {}, people),
    organisations: organisationMemberships(plan ?? {}, people),
    people: [...people.values()],
    ...(includeInactive ? { inactivePeople } : {}),
  };
}
