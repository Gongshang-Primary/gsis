import { setupContactsSource, contactsVersion } from './contacts-source.mjs';
import { designation } from '../public/contacts-signature.js';
import { linkChoices } from './teacher-link.mjs';
import { authenticate, loginAction, signIn, schoolStore } from './auth.mjs';
import { Problem, uuid, string } from './classes.mjs';
import { Members } from './members.mjs';
import { projection, linkedContacts } from './contacts-projection.mjs';

const headers = { 'Cache-Control': 'private, no-store' };
const error = (status, message) => Response.json({ error: message }, { status, headers });
const sharedAssets = new Set([
  'base.css',
  'users.css',
  'users.js',
  'table.css',
  'table.js',
  'ui.js',
  'session-guard.js',
  'excel.js',
  'exceljs.min.js',
]);
const reads = new Set(['bootstrap', 'diy', 'data', 'signature']);
const writes = new Set([
  'add-contact',
  'save-diy',
  'save-receipt',
  'save-data',
  'users',
  'save-signature-settings',
]);

export async function contactsFetch(request, env) {
  const url = new URL(request.url),
    path = url.pathname.slice('/contacts/'.length);
  if (url.pathname === '/contacts') return Response.redirect(url.origin + '/contacts/', 302);
  if (path === 'api/login' || path === 'api/logout') return loginAction(request, env, path.slice(4), true);
  const identity = await authenticate(request, env, true);
  const get = ['GET', 'HEAD'].includes(request.method);
  if (!identity) {
    if (!path && get && env.GOOGLE_CLIENT_ID) return signIn(env, true, request);
    return error(401, 'Sign in with your school account.');
  }
  if (path.startsWith('api/')) {
    const action = path.slice(4),
      post = request.method === 'POST';
    if (!(post ? writes : reads).has(action) || (!post && request.method !== 'GET'))
      return error(404, 'Unknown Contacts action.');
    const origin = request.headers.get('Origin');
    if ((origin || post) && origin !== url.origin) return error(403, 'Origin rejected.');
    if (post && request.headers.get('Content-Type') !== 'application/json')
      return error(400, 'Expected JSON.');
    if (+request.headers.get('Content-Length') > 1000000) return error(413, 'Request too large.');
    const forwarded = new Headers(request.headers);
    forwarded.set('X-Verified-User', JSON.stringify(identity));
    return schoolStore(env).fetch(new Request(request, { headers: forwarded }));
  }
  if (!get || (path && !sharedAssets.has(path) && !/^contacts[-.][\w.-]+$/.test(path)))
    return error(404, 'Not found.');
  url.pathname = '/' + (path || 'contacts');
  const asset = await env.ASSETS.fetch(new Request(url, request));
  const response = new Response(asset.body, asset);
  response.headers.set('Cache-Control', headers['Cache-Control']);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
  );
  return response;
}
const fields = {
  'GSPS email': 'email',
  'Statutory Name': 'statutoryName',
  'Mobile No': 'mobile',
  EXT: 'ext',
  'iCON email': 'icon',
  'CES email': 'ces',
  'Day of Birth': 'dayOfBirth',
  'Month of birth': 'monthOfBirth',
};
// Labels for independent directory entries only. They confer no appointment,
// employment, access, publication or automatic group membership.
const directoryFields = {
  'Basic Name': 'directoryBasicName',
  Role: 'directoryRole',
  'EO Appt Level': 'directoryEoLevel',
  'Appointment Status': 'directoryAppointmentStatus',
  'Employment Modifier': 'directoryEmployment',
  'Subject Modifier': 'directorySubject',
  'MK Modifier': 'directoryMk',
};
function directoryStatus(value) {
  if (value !== 'Active' && value !== 'Inactive') throw new Problem('Choose Active or Inactive.');
  return value;
}
const personal = { 'Preferred Name':'preferredName', 'Mobile No':'mobile' };
const diyFields=Object.keys(personal);
const emailPattern = /^[a-z0-9][a-z0-9._+-]*@gsps\.edu\.sg$/;
const codes = ['Art', 'CL', 'TL', 'ML', 'SS', 'Sci', 'Music', 'EL', 'Math', 'PHE'];
const domains = { email: 'gsps.edu.sg', icon: 'moe.edu.sg', ces: 'schools.gov.sg' };
function validated(key, raw) {
  let value = string(raw, 150);
  if (!value) return '';
  if (key === 'directoryMk' && value !== 'MK') throw new Problem('Choose MK or leave blank.');
  if (Object.hasOwn(domains, key)) {
    value = value.toLowerCase();
    const [local, domain, ...rest] = value.split('@');
    if (
      !emailPattern.test(local + '@gsps.edu.sg') ||
      local.includes('..') ||
      domain !== domains[key] ||
      rest.length
    )
      throw new Problem('Use a valid @' + domains[key] + ' email address.');
  }
  if (key === 'mobile') {
    value = value.replace(/\s/g, '');
    if (!/^[89]\d{7}$/.test(value)) throw new Problem('Enter an eight digit mobile number starting with 8 or 9, or leave it blank.');
  }
  if (key==='preferredName' && /[\x00-\x1f\x7f]/.test(value))
    throw new Problem('Use one line for your preferred name.');
  if (key === 'ext' && !/^\d{1,8}$/.test(value)) throw new Problem('Enter a numeric extension.');
  if (
    ['dayOfBirth', 'monthOfBirth'].includes(key) &&
    (!/^\d{1,2}$/.test(value) || Number(value) < 1 || Number(value) > (key === 'dayOfBirth' ? 31 : 12))
  )
    throw new Problem('Check the birthday.');
  return value;
}

export class Contacts {
  constructor(sql, store, env) {
    this.sql = sql;
    this.store = store;
    this.members = new Members(sql, 'contacts', env);
    setupContactsSource(sql);
    sql.exec(
      'CREATE TABLE IF NOT EXISTS contact_receipts(id TEXT PRIMARY KEY, actor TEXT, action TEXT, at INTEGER, affected TEXT)',
    );
    sql.exec(
      'CREATE TABLE IF NOT EXISTS contact_signature(id INTEGER PRIMARY KEY, revision INTEGER, subjects TEXT)',
    );
  }
  role(email) {
    return emailPattern.test(email) ? this.members.role(email) || 'user' : null;
  }
  // Called only through the authenticated Deploy route. No contact details leave this boundary.
  refreshTeachers(user, body) {
    if (user.role !== 'admin' || body?.expectedActor !== user.email)
      throw new Problem('Deploy administrator access required.', 403);
    if (!uuid(body.planId)) throw new Problem('Choose a plan.');
    const [plan] = this.sql.exec('SELECT data FROM plans WHERE id=?', body.planId);
    if (!plan) throw new Problem('Plan no longer available.', 409);
    const profiles = new Map([...this.sql.exec('SELECT staff,data FROM contact_profiles')]
      .map(r => [r.staff, JSON.parse(r.data)]));
    const draft = JSON.parse(plan.data);
    if (body.independent === true) {
      const [current] = this.sql.exec('SELECT data FROM publications ORDER BY rowid DESC LIMIT 1');
      return { contacts: linkChoices(profiles, draft, current && JSON.parse(current.data)) };
    }
    const linked = new Map(linkedContacts(this.store, profiles).map(t => [t.staffId, t]));
    const rows = [];
    for (const { id, staffId } of draft.teachers ?? []) {
      const t = linked.get(staffId);
      if (t) rows.push({ id, status: t.status, basicName: t.basicName || '' });
    }
    return { rows, source:contactsVersion(this.sql) };
  }
  settings() {
    const [r] = this.sql.exec('SELECT revision,subjects FROM contact_signature WHERE id=1');
    return r ? { revision: r.revision, subjects: JSON.parse(r.subjects) } : { revision: 0, subjects: codes };
  }
  // Each operation runs in one synchronous transaction on the school object.
  run(user, action, body) {
    const { email, role } = user,
      admin = role === 'admin';
    if (!role || this.role(email) !== role) throw new Problem('Sign in again.', 401);
    if (writes.has(action) && body?.expectedActor !== email)
      throw new Problem('Account changed. Reload before saving.', 403);
    if (action === 'users') {
      this.members.apply(email, body);
      return { saved: true };
    }
    if (action === 'save-signature-settings') {
      if (!admin) throw new Problem('Administrator access required.', 403);
      const { subjects, expectedRevision } = body || {};
      if (
        !Array.isArray(subjects) ||
        subjects.some((x) => !codes.includes(x)) ||
        new Set(subjects).size !== subjects.length
      )
        throw new Problem('Check the selected subjects.');
      if (expectedRevision !== this.settings().revision)
        throw new Problem('Settings changed. Refresh first.', 409);
      this.sql.exec(
        'INSERT OR REPLACE INTO contact_signature VALUES(1,?,?)',
        expectedRevision + 1,
        JSON.stringify(subjects),
      );
      return this.settings();
    }
    const profiles = new Map(
      [...this.sql.exec('SELECT staff,data FROM contact_profiles')].map((r) => [r.staff, JSON.parse(r.data)]),
    );
    // Keep the original directory record for earlier publications and rollback.
    const linked = linkedContacts(this.store, profiles);
    const represented = new Set(linked.map(t => t.staffId));
    const extra = [...profiles]
      .filter(([staffId, p]) => p.directoryName && !represented.has(staffId))
      .map(([staffId, p]) => ({
        staffId,
        id: p.directoryId,
        ttbName: p.directoryName,
        basicName: p.directoryName,
        status: p.directoryStatus ?? 'Active',
        directoryOnly: true,
      }));
    if (action === 'bootstrap') {
      const directory = projection(this.store, profiles, extra, { includeInactive: true });
      // Keep inactive entries separate from active lookups and messaging recipients.
      if (!admin)
        directory.inactivePeople = directory.inactivePeople.map(({ id, name, role, status, active }) => ({
          id, name, role, status, active,
        }));
      return {
        ...directory,
        user: { email, role },
        ...(admin ? { access: this.members.read() } : {}),
        signatureSettings: this.settings(),
      };
    }
    const own=()=>[...linked,...extra].filter(t=>t.status!=='Inactive' && profiles.get(t.staffId)?.email===email);
    if (action==='signature') {
      const matches=own();
      if (matches.length!==1) throw new Problem('Ask an administrator to link your school email to one active contact.',403);
      const directory=projection(this.store,profiles,extra);
      const person=directory.people.find(p=>p.id===matches[0].id && p.emails.gsps===email);
      if (!person) throw new Problem('Refresh your Contacts record.',409);
      return {email,name:person.preferredName || person.statutoryName,
        title:designation(person,{deploymentAvailable:directory.deploymentAvailable,signatureSettings:this.settings()})};
    }
    if (!['add-contact', 'diy', 'save-diy', 'save-receipt', 'data', 'save-data'].includes(action))
      throw new Problem('Unknown operation.', 404);
    if (body) {
      if (!uuid(body.requestId)) throw new Problem('Missing save reference.');
      const [receipt] = this.sql.exec('SELECT actor,action,affected FROM contact_receipts WHERE id=?',body.requestId);
      // Losing the original reply does not extend the old permissions.
      // A school address may now be linked to another staff record.
      let authorised=receipt?.actor===email;
      if (authorised && receipt.action==='save-diy') {
        const matches=own(), affected=JSON.parse(receipt.affected);
        authorised=matches.length===1 && affected.length===1 && affected[0]===matches[0].staffId;
        if (authorised && action==='save-diy') {
          const profile=profiles.get(affected[0]);
          authorised=Array.isArray(body.changes) && body.changes.length>0 && body.changes.length<=diyFields.length &&
            body.changes.every(c=>c?.id===matches[0].id && diyFields.includes(c.field) &&
              validated(personal[c.field],c.value)===(profile[personal[c.field]] ?? ''));
        }
      } else if (authorised) authorised=admin;
      if (action==='save-receipt') return {saved:authorised};
      if (receipt) {
        if (!authorised || receipt.action!==action) throw new Problem('Invalid save reference.',409);
        return {saved:true};
      }
    }
    const diy = action.endsWith('diy');
    if (!diy && !admin && (action !== 'data' || role !== 'power'))
      throw new Problem('Administrator access required.', 403);
    // Only administrative profile operations may see or reserve inactive identities.
    const includeInactive = admin && !diy;
    const current = [
      ...linked.filter(t => includeInactive || t.status !== 'Inactive'),
      ...extra.filter((t) => includeInactive || t.status === 'Active'),
    ];
    if (action === 'add-contact') {
      const name = string(body.name, 80).trim(),
        address = validated('email', body.email ?? ''),
        status = directoryStatus(body.status ?? 'Active');
      if (!name) throw new Problem('Display name required.');
      if (
        current.some((t) => t.ttbName.toLowerCase() === name.toLowerCase()) ||
        (address && [...profiles.values()].some((p) => p.email === address))
      )
        throw new Problem('Name or email already exists. Check the existing record.', 409);
      const staffId = crypto.randomUUID();
      this.sql.exec(
        'INSERT INTO contact_profiles VALUES(?,?)',
        staffId,
        JSON.stringify({
          email: address,
          directoryName: name,
          directoryId: crypto.randomUUID(),
          directoryStatus: status,
        }),
      );
      this.sql.exec(
        'INSERT INTO contact_receipts VALUES(?,?,?,?,?)',
        body.requestId,
        email,
        action,
        Date.now(),
        JSON.stringify([staffId]),
      );
      return { saved: true };
    }
    const teachers = current.filter((t) => t.staffId && (!diy || profiles.get(t.staffId)?.email === email));
    if (diy && teachers.length !== 1)
      throw new Problem('Ask a Contacts administrator to link your school email to one staff record.', 403);
    const keys=diy ? personal : fields;
    const names = Object.keys(keys);
    if (['diy', 'data'].includes(action))
      return {
        fields: names,
        ...(includeInactive ? { directoryFields: Object.keys(directoryFields) } : {}),
        editable: diy || admin,
        rows: teachers.map((t) => ({
          id: t.id,
          name: t.ttbName,
          ...(includeInactive ? { status: t.status, publishedStatus: t.publishedStatus, edition: t.edition, directoryOnly: !!t.directoryOnly } : {}),
          ...(includeInactive && t.directoryOnly
            ? { directoryValues: Object.values(directoryFields).map((key) => profiles.get(t.staffId)[key] || '') }
            : {}),
          values: names.map((f) => profiles.get(t.staffId)?.[keys[f]] || ''),
        })),
      };
    if (!Array.isArray(body?.changes) || !body.changes.length || body.changes.length > 4000)
      throw new Problem('Check the changes.');
    const changed = new Map(), mobiles=new Set(), addresses=new Set(), personalFields=new Set();
    for (const change of body.changes) {
      const t = teachers.find((t) => t.id === change?.id);
      const directoryEdit = includeInactive && t?.directoryOnly && typeof change.field === 'string';
      const statusEdit = includeInactive && t && change.field === 'Status';
      const detail = directoryEdit && Object.hasOwn(directoryFields, change.field);
      if (!t || (!statusEdit && !detail && !names.includes(change.field)))
        throw new Problem('You cannot edit this record or field.', 403);
      const key = statusEdit ? 'directoryStatus' : detail ? directoryFields[change.field] : keys[change.field];
      if (diy && personalFields.has(key)) throw new Problem('Use each personal field once.');
      if (diy) personalFields.add(key);
      if (key==='mobile') mobiles.add(t.staffId);
      if (key==='email') addresses.add(t.staffId);
      const profile = profiles.get(t.staffId) || {};
      const before = statusEdit ? t.status : profile[key] ?? '';
      if (before !== change.expected)
        throw new Problem('Record changed. Refresh before saving.', 409);
      if (statusEdit && !t.directoryOnly) {
        if (change.edition !== t.edition) throw new Problem('Deploy published again. Refresh before saving.', 409);
        const active = t.publishedStatus === 'Deploy' ? 'Deploy' : 'Active';
        if (![active, 'Inactive'].includes(change.value)) throw new Problem('Invalid Contacts status.');
        if (change.value === t.publishedStatus) delete profile.contactsOverride;
        else profile.contactsOverride = { edition: t.edition, status: change.value };
      } else profile[key] = statusEdit ? directoryStatus(change.value) : validated(key, change.value);
      profiles.set(t.staffId, profile);
      changed.set(t.staffId, profile);
    }
    // Check the final values across the whole directory, including
    // staff outside the caller's view. Never disclose the other owner.
    function unique(changes,read,message) {
      if (!changes.size) return;
      const seen=new Map();
      for (const [staff,p] of profiles) {
        const value=read(p);
        if (!value) continue;
        if (seen.has(value) && (changes.has(staff) || changes.has(seen.get(value))))
          throw new Problem(message,409);
        seen.set(value,staff);
      }
    }
    unique(mobiles,p=>String(p.mobile || '').replace(/[ +()-]/g,'').replace(/^65(?=[89]\d{7}$)/,''),
      'Mobile number already in use. Check with a Contacts administrator.');
    unique(addresses,p=>p.email?.trim().toLowerCase(),
      'Each school email must belong to one current contact. Check earlier profiles before relinking.');
    for (const t of teachers) {
      const p = profiles.get(t.staffId);
      if (!p) continue;
      if (+p.dayOfBirth && +p.monthOfBirth && +p.dayOfBirth > new Date(2000, +p.monthOfBirth, 0).getDate())
        throw new Problem('Invalid birthday.');
    }
    for (const [staff, profile] of changed)
      this.sql.exec(`INSERT INTO contact_profiles VALUES(?,?) ON CONFLICT(staff) DO UPDATE SET data=excluded.data
        WHERE contact_profiles.data IS NOT excluded.data`, staff, JSON.stringify(profile));
    this.sql.exec(
      'INSERT INTO contact_receipts VALUES(?,?,?,?,?)',
      body.requestId,
      email,
      action,
      Date.now(),
      JSON.stringify([...changed.keys()]),
    );
    return { saved: true };
  }
}
