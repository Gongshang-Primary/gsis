// Classifications affect who can take a new relief duty, never who appears
// on the teaching timetable. Match published keys, never display names.
import {groupIds,ids} from '../public/teacher-policy.js';

function excludedRole(value) {
  // Contacts can show several roles, including acting appointments.
  // Use complete classification tokens so English words such as
  // “Saturday” and subject labels such as “P1” do not determine status.
  return String(value || '').normalize('NFKC').toLowerCase().split(/[;,\n]/).some(item=>{
    const role=item.trim().replace(/\s+/g,' ').replace(/^(?:acting|ag)\.?\s+/,'');
    return /^(?:p|sls?|school leaders?|vp|principal|vice[ -]principal|mk|mke|sat|osos?)(?:\s*\([^)]*\))?$/.test(role) ||
      /^(?:mk|vp)\s+/.test(role);
  });
}
const excludedLabel=row=>excludedRole(row.name) || excludedRole(row.short) || excludedRole(row.level);
const hasTable=(sql,name)=>[...sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",name)].length>0;

// A missing Contacts link alone is not evidence of ineligibility. An
// administrator's Contacts override is valid for one published edition.
export function reliefExclusions(sql) {
  const blocked=new Set(), inactive=new Set();
  const [publication]=hasTable(sql,'publications') ?
    sql.exec('SELECT rowid AS edition,data FROM publications ORDER BY rowid DESC LIMIT 1') : [];
  const plan=publication ? JSON.parse(publication.data) : {};
  const groups=new Set((plan.groups || []).filter(excludedLabel).map(g=>g.id));
  const roles=new Set((plan.appointments || []).filter(excludedLabel).map(a=>a.id));
  const linked=new Map();
  for (const teacher of plan.teachers || []) {
    const id=teacher.staffId || teacher.id;
    if (!id) continue;
    linked.set(id,teacher);
    if (teacher.mk || [teacher.role,teacher.employment,teacher.appointmentLevel,teacher.eoApptLevel].some(excludedRole) ||
        ids(teacher.appointmentId).some(key=>roles.has(key)) ||
        [...groupIds(teacher,plan)].some(key=>groups.has(key))) blocked.add(id);
  }
  if (hasTable(sql,'contact_profiles')) {
    for (const profile of sql.exec(`SELECT staff,
      json_extract(data,'$.contactsOverride.edition') AS edition,
      json_extract(data,'$.contactsOverride.status') AS status,
      json_extract(data,'$.directoryStatus') AS directoryStatus,
      json_extract(data,'$.directoryRole') AS role,
      json_extract(data,'$.directoryEoLevel') AS level,
      json_extract(data,'$.directoryEmployment') AS employment,
      json_extract(data,'$.directoryMk') AS mk
      FROM contact_profiles`)) {
      const teacher=linked.get(profile.staff);
      const override=teacher && !teacher.directoryOnly && profile.edition===publication.edition;
      const status=override ? profile.status : teacher?.status ?? profile.directoryStatus;
      if (status==='Inactive') inactive.add(profile.staff);
      // Labels can flag a conflicting relief candidate for review. They
      // never grant employment, a tier or availability on a new date.
      if (profile.mk || [profile.role,profile.level,profile.employment].some(excludedRole))
        blocked.add(profile.staff);
      linked.delete(profile.staff);
    }
  }
  for (const [id,teacher] of linked) if (teacher.status==='Inactive') inactive.add(id);
  // A dated ad hoc activation can qualify an otherwise inactive teacher.
  // It can never override a category exclusion.
  const datedOnly=new Set([...inactive].filter(id=>!blocked.has(id)));
  return {blocked:new Set([...blocked,...inactive]),datedOnly};
}
