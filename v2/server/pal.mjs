import { Problem } from './classes.mjs';
import { classRows, allowed, ftSubject, palSubject, rowName, canOverridePal, overridesPal, setPalOverride } from '../public/ip-policy.js';
import { canDeploy, isActive, rolesOf, shortName } from '../public/teacher-policy.js';

// Grants are bound to one plan and one uninterrupted Deploy membership. A
// duplicate, recovery or later re-addition of an account inherits no rights.
export function setupPal(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS deploy_pal_history(
    revision INTEGER PRIMARY KEY, plan TEXT, at INTEGER, actor TEXT, email TEXT, enabled INTEGER, membership INTEGER, staff TEXT)`);
  sql.exec('CREATE INDEX IF NOT EXISTS deploy_pal_by_user ON deploy_pal_history(plan,email,revision)');
  sql.exec('CREATE TABLE IF NOT EXISTS deploy_pal_pending(plan TEXT, staff TEXT, name TEXT, PRIMARY KEY(plan,staff))');
  sql.exec('CREATE TABLE IF NOT EXISTS deploy_pal_seed(plan TEXT PRIMARY KEY, at INTEGER, actor TEXT)');
}

// Use only the published appointments and their stable Contacts links. The
// editable draft, a matching name and directory-only labels confer no access.
function contactLinks(sql) {
  return [...sql.exec(`SELECT staff,lower(trim(json_extract(data,'$.email'))) AS email,
    json_extract(data,'$.contactsOverride.edition') AS edition,
    json_extract(data,'$.contactsOverride.status') AS status,
    json_extract(data,'$.directoryStatus') AS directoryStatus FROM contact_profiles`)];
}

function publication(sql) {
  const [r] = sql.exec('SELECT rowid AS edition,data FROM publications ORDER BY rowid DESC LIMIT 1');
  return r && { ...JSON.parse(r.data), edition: r.edition };
}

export function yearHeads(sql, source = publication(sql)) {
  if (!source?.teachers || !source.appointments) return [];
  const roles = source.appointments.filter(a => /^(YH|Year Head)$/i.test(shortName(a)?.trim()));
  if (roles.length !== 1) return [];
  const heads = source.teachers.filter(t => rolesOf(t).appointments.includes(roles[0].id));
  if (heads.length !== 3 || heads.some(t => !t.staffId || !isActive(t) || t.directoryOnly ||
      source.teachers.filter(other => other.staffId === t.staffId).length !== 1)) return [];
  const profiles = contactLinks(sql);
  const preview = [];
  for (const teacher of heads) {
    const profile = profiles.find(p => p.staff === teacher.staffId);
    const email = profile?.email || '';
    if (profile?.directoryStatus === 'Inactive' ||
        (profile?.edition === source.edition && !isActive(profile)) ||
        (email && profiles.filter(p => p.email === email).length !== 1)) return [];
    const valid = /^[a-z0-9][a-z0-9._-]*@gsps\.edu\.sg$/.test(email);
    const target = valid && member(sql,email);
    const reason = !valid ? 'Verify the GSPS email in Contacts.'
      : !target?.membership ? 'No Deploy account.' : '';
    preview.push({ staffId: teacher.staffId, name: teacher.ttbName, email: valid ? email : '', reason });
  }
  return preview;
}

function pendingHeads(sql, id, heads) {
  return [...sql.exec('SELECT staff,name FROM deploy_pal_pending WHERE plan=?', id)].map(({staff,name}) => {
    const current = heads.find(h => h.staffId === staff);
    return current || { name, staffId: staff, email: '', reason: 'Verify the appointment and Contacts link.' };
  });
}

function addHeads(sql, id, actor, heads, current) {
  if (heads.length !== 3 || current.seeded)
    throw new Problem('Year Heads changed or already added. Review PAL access.',409);
  sql.exec('INSERT INTO deploy_pal_seed VALUES(?,?,?)',id,Date.now(),actor);
  for (const h of heads) {
    if (h.reason) {
      sql.exec('INSERT INTO deploy_pal_pending VALUES(?,?,?)',id,h.staffId,h.name);
      continue;
    }
    const target = member(sql,h.email);
    if (target.role !== 'admin' && !current.editors.includes(h.email))
      record(sql,id,actor,h.email,true,target.membership,h.staffId);
  }
}

// Called once in the school's SQLite transaction. Record the attempt even
// when the target is absent, so later publications cannot trigger grants.
export function seedPal(sql) {
  if ([...sql.exec("SELECT 1 FROM deploy_pal_seed WHERE plan=''")].length) return;
  sql.exec("INSERT INTO deploy_pal_seed VALUES('',?,'System')", Date.now());
  const source = publication(sql);
  if (source?.name !== '2027 T1') return;
  const [draft] = sql.exec('SELECT data FROM plans WHERE id=?',source.id);
  if (!draft || JSON.parse(draft.data).name !== source.name) return;
  const current = planAccess(sql,source.id,grants(sql),[]);
  if (current.seeded || current.revision) return;
  const heads = yearHeads(sql,source);
  if (heads.length === 3) addHeads(sql,source.id,'System',heads,current);
}

function grants(sql, email = '') {
  // Old stores and test databases can have plans but no membership table.
  if (![...sql.exec('SELECT 1 FROM deploy_pal_history LIMIT 1')].length) return [];
  const rows = [...sql.exec(`SELECT h.plan, h.email, h.staff FROM deploy_pal_history h
    JOIN module_members m ON m.module='deploy' AND m.email=h.email AND m.role IN ('power','user')
    WHERE h.enabled=1 AND (?='' OR h.email=?) AND h.revision=(SELECT MAX(revision) FROM deploy_pal_history WHERE plan=h.plan AND email=h.email)
    AND h.membership=(SELECT MAX(rowid) FROM membership_history WHERE module='deploy' AND email=h.email)
    ORDER BY h.email`,email,email)];
  if (!rows.some(r => r.staff)) return rows;
  // Never follow a staff link to a replacement account. Validate the original
  // identity on every use, including saves from an older browser tab.
  const source = publication(sql);
  const profiles = contactLinks(sql);
  return rows.map(row => {
    if (!row.staff) return row;
    const people = source?.teachers?.filter(t => t.staffId === row.staff) || [];
    const matches = profiles.filter(p => p.email === row.email);
    const [profile] = matches;
    const active = people.length === 1 && isActive(people[0]) && matches.length === 1 && profile.staff === row.staff &&
      profile.directoryStatus !== 'Inactive' && (profile.edition !== source.edition || isActive(profile));
    return { ...row, blocked: !active };
  });
}

export function permittedPlans(sql,user) {
  return new Set(grants(sql,user.email).filter(g=>!g.blocked).map(g=>g.plan));
}

function planAccess(sql,id,current,heads) {
  const editors=current.filter(g=>g.plan===id && !g.blocked).map(g=>g.email);
  const blocked=current.filter(g=>g.plan===id && g.blocked).map(g=>g.email);
  const history=[...sql.exec('SELECT revision,at,actor,email,enabled FROM deploy_pal_history WHERE plan=? ORDER BY revision DESC LIMIT 30',id)];
  const seeded=!![...sql.exec('SELECT 1 FROM deploy_pal_seed WHERE plan=?',id)].length;
  const pending = seeded ? pendingHeads(sql,id,heads) : [];
  return {canEdit:true,editors,blocked,history,revision:history[0]?.revision || 0,seeded,pending};
}

export function palAccess(sql,user,plans,heads) {
  if (user.role!=='admin') return Object.fromEntries([...permittedPlans(sql,user)].map(id=>[id,{canEdit:true}]));
  const current=grants(sql);
  return Object.fromEntries(plans.map(plan=>[plan.id,planAccess(sql,plan.id,current,heads)]));
}

function member(sql,email) {
  const [row]=sql.exec(`SELECT m.role,
    (SELECT MAX(rowid) FROM membership_history WHERE module='deploy' AND email=m.email) AS membership
    FROM module_members m WHERE m.module='deploy' AND m.email=?`,email);
  return row;
}

function record(sql,plan,actor,email,enabled,membership,staff=null) {
  sql.exec('INSERT INTO deploy_pal_history(plan,at,actor,email,enabled,membership,staff) VALUES(?,?,?,?,?,?,?)',
    plan,Date.now(),actor,email,Number(enabled),membership,staff);
}

export function changePalAccess(sql,user,body) {
  if (user.role!=='admin') throw new Problem('Only Admins can manage PAL access.',403);
  const {id,email,enabled,accessRevision,membersRevision}=body;
  const heads=yearHeads(sql);
  const current=planAccess(sql,id,grants(sql),heads);
  const [directory]=sql.exec("SELECT MAX(rowid) AS revision FROM membership_history WHERE module='deploy'");
  if (accessRevision!==current.revision || membersRevision!==directory.revision)
    throw new Problem('Users or PAL access changed. Refresh and check the list.',409);
  if (body.yearHeads !== undefined) {
    if (JSON.stringify(body.yearHeads) !== JSON.stringify(heads))
      throw new Problem('Year Heads changed. Review PAL access.',409);
    return addHeads(sql,id,user.email,heads,current);
  }
  if (typeof enabled!=='boolean' || typeof email!=='string')
    throw new Problem('Choose a Deploy user and an access change.');
  const target=member(sql,email);
  if (!['power','user'].includes(target?.role) || !target.membership)
    throw new Problem('Select a current Deploy User or Power User.',403);
  const pending = enabled && current.pending.find(entry => entry.email === email && !entry.reason);
  if (body.pending !== undefined && (!pending || pending.staffId !== body.pending))
    throw new Problem('The pending account changed. Refresh and check the address.',409);
  if (pending) sql.exec('DELETE FROM deploy_pal_pending WHERE plan=? AND staff=?',id,pending.staffId);
  if (current.blocked.includes(email)) {
    if (enabled) throw new Problem('Resolve the inactive Contacts link or remove its old grant first.', 409);
  } else if (current.editors.includes(email)===enabled) return;
  record(sql,id,user.email,email,enabled,target.membership,pending?.staffId);
}

export function canEditPal(sql,user,id) {
  return user.role==='admin' || (['power','user'].includes(user.role) && permittedPlans(sql,user).has(id));
}

export function requirePalAdmin(user, delegated=false) {
  if (user.role!=='admin' && !(delegated===true && ['power','user'].includes(user.role)))
    throw new Problem('Administrator access required for PAL unless listed in Settings › Program › PAL.',403);
}

// A delegated User can see assignment handles and timetable names only.
// Never share a staff profile, another draft subject, the access list or audit.
function rowsOf(plan) {
  return plan.ip?.rows ?? classRows(plan);
}
export function ambiguousPal(subjects) {
  const matches = subjects.filter(palSubject);
  return matches.length > 1 || matches.some(ftSubject);
}

export function palPlan(plan) {
  const {id,name,revision,palFormTeachers=false}=plan;
  const staff=plan.teachers.filter(canDeploy).map(t=>({id:t.id,name:t.ttbName}));
  const subjects=ambiguousPal(plan.subjects) ? [] : plan.subjects.filter(palSubject);
  const cells=[];
  for (const row of rowsOf(plan)) {
    for (const s of subjects) {
      if (!allowed(plan,row,s)) continue;
      const override = overridesPal(row,s.id);
      const canOverride = canOverridePal(row,s);
      const automatic = canOverride && palFormTeachers && !override
        ? plan.subjects.filter(ftSubject).flatMap(ft=>row.teachers[ft.id] || []) : [];
      cells.push({rowId:row.id,subjectId:s.id,label:rowName(plan,row),manual:row.teachers[s.id] || [],automatic,override,canOverride});
    }
  }
  return {id,name,revision,palFormTeachers,staff,cells};
}

// Never accept an edited draft from a delegated reader. Overlay teacher IDs on
// their named, existing PAL cells only. saveIP still verifies locks and staff.
export function palRows(plan,changes) {
  if (ambiguousPal(plan.subjects)) throw new Problem('Ask an Admin to fix duplicate PAL or FT codes first.',409);
  const rows=structuredClone(rowsOf(plan));
  if (!Array.isArray(changes) || !changes.length || changes.length>rows.length*plan.subjects.length)
    throw new Problem('Choose at least one PAL cell.');
  const seen=new Set();
  for (const cell of changes) {
    if (!cell || Object.keys(cell).some(key=>!['rowId','subjectId','teachers','override'].includes(key)) ||
        (cell.override!==undefined && typeof cell.override!=='boolean') || typeof cell.rowId!=='string' ||
        typeof cell.subjectId!=='string' || !Array.isArray(cell.teachers))
      throw new Problem('Choose a PAL row and teachers.');
    const row=rows.find(r=>r.id===cell.rowId), subject=plan.subjects.find(s=>s.id===cell.subjectId);
    if (!row || !subject || !palSubject(subject) || !allowed(plan,row,subject))
      throw new Problem('Only available PAL cells can be changed.',403);
    const key=row.id+':'+subject.id;
    if (seen.has(key)) throw new Problem('Check duplicate PAL cells.');
    seen.add(key);
    if (cell.override !== undefined) setPalOverride(row, subject.id, cell.override);
    if (cell.teachers.length) row.teachers[subject.id]=cell.teachers;
    else delete row.teachers[subject.id];
  }
  return rows;
}

// Form teachers are derived, so removing a form assignment cannot leave a stale PAL entry.
export function palTeachers(plan, level, formTeachers, assigned = []) {
  const include = plan.palFormTeachers && ['P1', 'P2'].includes(level);
  return [...new Set([...assigned, ...(include ? formTeachers : [])].filter(Boolean))];
}
