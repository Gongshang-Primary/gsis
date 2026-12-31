// Daily Updates stays outside the editable roster and the ordinary staff projection.
// A prepared file is separate from the single claim allowed per scheduled day.
import { Problem } from './classes.mjs';
import { contacts } from './wa.mjs';
import { noticeRoster } from './suite-roster-storage.mjs';
import { publishedCounts } from '../public/suite-roster-policy.js';

const dayOf = ms => new Date(ms + 28800000).toISOString().slice(0,10);
const first = (sql, query, ...args) => [...sql.exec(query, ...args)][0];
const sorted = arr => arr.sort((a,b) => a.name.localeCompare(b.name,'en-SG'));
const stale = () => { throw new Problem('The report changed. Refresh and review it again.',409); };
const defaults = {subject:'Daily Updates', time:'08:00', recipients:[], version:'initial'};
const schoolAccount = /^[a-z0-9][a-z0-9._-]{0,63}@gsps\.edu\.sg$/;
const singleLine = value => typeof value === 'string' && value.trim() &&
  !/[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(value);
const safeName = value => singleLine(value) && !/@|(?:\d[ .-]*){8}/.test(value)
  ? value.trim() : 'Check name in Roster';

function setup(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS roster_daily_originals(day TEXT PRIMARY KEY, publication TEXT NOT NULL, visible INTEGER NOT NULL, content TEXT NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS roster_daily_settings(scope TEXT PRIMARY KEY, content TEXT NOT NULL)');
  sql.exec('CREATE TABLE IF NOT EXISTS roster_daily_activity(day TEXT, at INTEGER, actor TEXT, action TEXT, publication TEXT, version TEXT, people INTEGER)');
  sql.exec('CREATE TABLE IF NOT EXISTS roster_daily_mail(day TEXT PRIMARY KEY,id TEXT UNIQUE NOT NULL,publication TEXT NOT NULL,version TEXT NOT NULL,people INTEGER NOT NULL,status TEXT NOT NULL,at INTEGER NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS roster_daily_activity_by_date ON roster_daily_activity(day,at)');
}

// A release keeps a subset of the published rows. Retain only the labels
// needed to split shared absences and the ad hoc flag for each row. A hidden
// publication must never pick these up from a subsequent private draft.
function classification(record,day) {
  const people = new Map((day?.staff || []).map(row => [row.id,row]));
  const names = new Map();
  const rows = record.rows.map(row=>{
    const person=people.get(row.coverStaffId);
    const adhoc=person?.group==='Daily ad hoc' && person.name===row.cover;
    const shared=record.sharedAbsences?.[row.id]?.map(id=>people.get(id)?.name);
    if (!shared?.length || !shared.every(Boolean) || shared.join(', ')!==row.absent) return {adhoc};
    const labels=shared.map(name=>{
      if (!names.has(name)) names.set(name,names.size);
      return names.get(name);
    });
    return {adhoc,labels};
  });
  return {rows,names:[...names.keys()].map(safeName)};
}
function retained(previous,record,prior) {
  const before=previous.archive?.findLast(r=>r.date===record.date);
  if (!before || before.id!==prior?.publication) return null;
  const staged=JSON.parse(prior.content).staged;
  if (!staged || staged.rows.length!==before.rows.length) return null;
  let cursor=0;
  const rows=[];
  for (const row of record.rows) {
    while (cursor<before.rows.length && before.rows[cursor].id!==row.id) cursor++;
    if (JSON.stringify(before.rows[cursor])!==JSON.stringify(row)) return null;
    rows.push(staged.rows[cursor++]);
  }
  return {rows,names:staged.names};
}

// Never serialize an absence type, note, identity, lesson or contact record.
function summary(record, classification, now) {
  const charges = publishedCounts(record.rows);
  if (!charges) throw new Problem('Check published duty periods before preparing Daily Updates.',409);
  const absent = new Map(), cover = new Map();
  let covered = 0, skipped = 0, open = 0;
  for (const [i,row] of record.rows.entries()) {
    const info=classification.rows[i];
    if (row.absent) {
      // Shared names can contain commas. Only split with a verified shared
      // membership whose labels agree with the saved publication.
      const labels = info.labels?.map(n=>classification.names[n]) || [row.absent];
      for (const label of labels) {
        if (!absent.has(label)) absent.set(label,new Set());
        absent.get(label).add(row.period);
      }
    }
    const id = row.coverStaffId;
    if (!id) {
      if (row.origin === 'No relief') skipped++;
      else open++;
      continue;
    }
    covered++;
    if (!cover.has(id)) {
      cover.set(id,{name:safeName(row.cover),load:charges[id],periods:[],adhoc:info.adhoc});
    }
    cover.get(id).periods.push(row.period);
  }
  const periods = numbers => [...numbers].sort((a,b) => a-b);
  return {
    date:record.date, publication:record.id, capturedAt:now,
    health:{covered,open,skipped},
    absences:sorted([...absent].map(([name,p]) => ({name:safeName(name),periods:periods(p)}))),
    relief:sorted([...cover.values()].map(row => ({...row,periods:periods(row.periods)}))),
  };
}

// Called in the validated save transaction. Stage a hidden publication so
// revealing it later cannot accidentally include subsequent draft edits.
// Once visible, the original survives republishing, hiding and cancellation.
export function captureDailyReport(sql, previous, next, user, now=Date.now(), release=false) {
  const count = previous.archive?.length || 0;
  const added = next.archive?.[count];
  const changed = new Set(Object.keys(next.visibility || {}).filter(date =>
    next.visibility[date] === true && !previous.visibility?.[date]));
  if (added) changed.add(added.date);
  if (!changed.size) return;
  setup(sql);
  for (const date of changed) {
    if (date < dayOf(now)) continue;
    const record = added?.date === date ? added : next.archive?.findLast(r => r.date === date);
    if (!record?.id) continue;
    const prior = first(sql,'SELECT visible,publication,content FROM roster_daily_originals WHERE day=?',date);
    if (prior?.visible) continue;
    const visible=next.visibility?.[date]===true;
    if (record === added) {
      // Earlier publications made before this feature have no proven original.
      if (!prior && previous.archive?.some(r => r.date === date)) continue;
      if (JSON.stringify(record.rows) !== JSON.stringify(next.published?.[date])) stale();
      const details=release ? retained(previous,record,prior) : classification(record,next.days?.[date]);
      // An older staged snapshot may lack row evidence. Still allow the
      // release, but never infer the new report from a changed timetable.
      if (!details) {
        sql.exec('DELETE FROM roster_daily_originals WHERE day=? AND visible=0',date);
        continue;
      }
      const snapshot=summary(record,details,now);
      if (!visible) snapshot.staged=details;
      sql.exec(`INSERT INTO roster_daily_originals VALUES(?,?,?,?)
        ON CONFLICT(day) DO UPDATE SET publication=excluded.publication,visible=excluded.visible,content=excluded.content
        WHERE roster_daily_originals.visible=0`,date,record.id,Number(visible),JSON.stringify(snapshot));
    } else if (visible && prior?.publication===record.id) {
      const snapshot=JSON.parse(prior.content);
      delete snapshot.staged;
      snapshot.capturedAt=now;
      sql.exec('UPDATE roster_daily_originals SET visible=1,content=? WHERE day=? AND publication=? AND visible=0',
        JSON.stringify(snapshot),date,record.id);
    }
  }
}

function directory(sql) {
  const byEmail = new Map();
  for (const p of contacts(sql)) {
    const email = p.email?.trim().toLowerCase();
    if (!p.id || !schoolAccount.test(email) || email.includes('..') || email.includes('.@')) continue;
    byEmail.set(email,byEmail.has(email) ? null : {id:p.id,email,name:safeName(p.name)});
  }
  return sorted([...byEmail.values()].filter(Boolean));
}

function settings(sql,scope) {
  const row = first(sql,'SELECT content FROM roster_daily_settings WHERE scope=?',scope);
  return row ? JSON.parse(row.content) : null;
}

function selected(saved,people) {
  const {authorisedBy,...publicSettings}=saved;
  return {...publicSettings,recipients:saved.recipients.map(r => {
    const person = people.get(r.id);
    return person && person.email === r.email ? person : {id:r.id,unavailable:true};
  })};
}

function checked(input,people) {
  if (!singleLine(input?.subject) || input.subject.length > 180 ||
      typeof input.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time))
    throw new Problem('Enter a single line subject and a valid Singapore time.');
  if (!Array.isArray(input.recipients) || input.recipients.length > 200)
    throw new Problem('Select up to 200 recipients.');
  const seen = new Set();
  const recipients = input.recipients.map(r => {
    const person = people.get(r?.id);
    if (!person || r.email !== person.email || seen.has(r.id))
      throw new Problem('Select each active school contact once. Check changed addresses.',409);
    seen.add(r.id);
    return {id:r.id,email:person.email};
  });
  return {subject:input.subject.trim(),time:input.time,recipients,version:crypto.randomUUID()};
}

function reportText(snapshot) {
  const {date,health,absences,relief} = snapshot;
  const lines = (rows,format) => rows.length ? rows.map(format) : ['None'];
  const periods = row => row.periods.map(n=>'P'+n).join(', ');
  return ['Daily Updates | '+date, 'Original visible publication · School use only',
    health.covered+' covered · '+health.open+' open · '+health.skipped+' no relief',
    '', 'Absences in published cover',
    ...lines(absences,row=>row.name+' | '+periods(row)),
    '', 'Relief load',
    ...lines(relief,row=>row.name+' | '+periods(row)+' | '+row.load+' R'),
    '', 'Ad hoc relief',
    ...lines(relief.filter(r=>r.adhoc),row=>row.name+' | Daily ad hoc'),
  ].join('\n');
}

export function dailyReport(sql,user,body,revision,now=Date.now(),connected=false) {
  const {date,action} = body || {};
  if (typeof date !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date)
    throw new Problem('Choose a valid date.');
  const state = noticeRoster(sql,date,date,true);
  const admin = user?.role === 'admin';
  if (!schoolAccount.test(user?.email) || (!admin &&
      (!['user','power'].includes(user?.role) || !state.onDuty?.[date]?.includes(user.email))))
    throw new Problem('Only an administrator or the duty officer for this date can open Daily Updates reports.',403);
  if (body.expectedActor !== user.email) throw new Problem('Account changed.',403);
  if (!['read','save','inherit','prepare'].includes(action)) throw new Problem('Choose a report action.');
  if (action !== 'read' && revision !== body.revision) stale();
  setup(sql);
  const contacts = directory(sql);
  const people = new Map(contacts.map(p=>[p.id,p]));
  let school = settings(sql,'school') || defaults, custom = settings(sql,date);
  const log = (event,version,count,publication=null) => sql.exec(
    'INSERT INTO roster_daily_activity VALUES(?,?,?,?,?,?,?)',date,now,user.email,event,publication,version,count);
  if (action === 'save' || action === 'inherit') {
    if (!['date','school'].includes(body.scope)) throw new Problem('Choose a settings scope.');
    const global = body.scope === 'school';
    if (global && !admin) throw new Problem('Only administrators can change school defaults.',403);
    const scope = global ? 'school' : date;
    if (body.version !== (global ? school : custom || school).version) stale();
    if (action === 'inherit') {
      if (global || !custom || body.defaultsVersion !== school.version) stale();
      if (school.automatic && !admin) throw new Problem('An administrator must restore automatic delivery.',403);
      if (school.automatic && !connected) throw new Problem('Connect the school mail relay first.',409);
      if (school.automatic) checked(school,people);
      sql.exec('DELETE FROM roster_daily_settings WHERE scope=?',date);
      custom = null;
      log('Restored school defaults',school.version,school.recipients.length);
    } else {
      const saved = checked(body.settings,people);
      if (body.settings.automatic === true) {
        if (!admin) throw new Problem('Only an administrator can enable automatic mail.',403);
        if (!connected) throw new Problem('Connect the school mail relay first.',409);
        if (!saved.recipients.length || saved.recipients.length>49)
          throw new Problem('Automatic mail requires 1 to 49 recipients.');
        saved.automatic = true;
        saved.authorisedBy = user.email;
      }
      sql.exec('INSERT OR REPLACE INTO roster_daily_settings VALUES(?,?)',scope,JSON.stringify(saved));
      if (global) school = saved;
      else custom = saved;
      log(global ? 'Saved school defaults' : 'Saved date settings',saved.version,saved.recipients.length);
    }
  }
  const current = selected(custom || school,people);
  const latest = state.archive?.findLast(row=>row.date===date)?.id;
  const visible = !!latest && state.visibility?.[date] === true;
  const original = visible && first(sql,
    'SELECT publication,content FROM roster_daily_originals WHERE day=? AND visible=1',date);
  const snapshot = original ? JSON.parse(original.content) : null;
  if (snapshot && (snapshot.date !== date || snapshot.publication !== original.publication)) stale();
  const preview = snapshot ? {
    subject:current.subject+' | '+date,
    text:reportText(snapshot),
    recipients:current.recipients,
    original:snapshot.publication,
    latest,version:current.version,
  } : null;
  if (action === 'prepare') {
    if (!preview || date > dayOf(now)) throw new Problem('A visible report for today or an earlier date is required.',409);
    if (!['text','email'].includes(body.format) ||
        JSON.stringify(body.reviewed) !== JSON.stringify(preview)) stale();
    const email = body.format === 'email';
    if (email && (!current.recipients.length || current.recipients.some(p=>p.unavailable)))
      throw new Problem('Save eligible recipients before preparing the email.',409);
    const bcc = email ? current.recipients.map(p=>p.email) : [];
    log(email ? 'Prepared email draft' : 'Prepared text report',current.version,bcc.length,snapshot.publication);
    return {date,subject:preview.subject,text:preview.text,bcc};
  }
  const history = [...sql.exec('SELECT at,action,people FROM roster_daily_activity WHERE day=? ORDER BY at DESC,rowid DESC LIMIT 8',date)];
  return {
    date,revision,contacts,settings:current,custom:!!custom,defaultsVersion:school.version,defaultsAutomatic:!!school.automatic,
    ...(admin ? {school:selected(school,people)} : {}),
    snapshot,preview,history,visible,deliveryConnected:connected,
    delivery:first(sql,'SELECT at,status,people FROM roster_daily_mail WHERE day=?',date) || null,
    canPrepare:!!snapshot && date<=dayOf(now),
  };
}

// Invoked only by the authenticated school relay inside a synchronous transaction.
// A claim is final even when either side loses a response. No automatic replay.
export function claimDailyMail(sql,roleFor,now=Date.now(),sender='') {
  setup(sql);
  const date=dayOf(now);
  const plan=settings(sql,date) || settings(sql,'school');
  if (!plan?.automatic || !plan.authorisedBy || roleFor(plan.authorisedBy)!=='admin') return null;
  const start=Date.parse(date+'T'+plan.time+':00+08:00');
  const end=Math.min(start+3600000,Date.parse(date+'T00:00:00+08:00')+86400000);
  if (!Number.isFinite(start) || now<start || now>=end ||
    first(sql,'SELECT 1 FROM roster_daily_mail WHERE day=?',date)) return null;
  const original=first(sql,'SELECT publication,content FROM roster_daily_originals WHERE day=? AND visible=1',date);
  if (!original) return null;
  const state=noticeRoster(sql,date,date,true);
  if (state.visibility?.[date]!==true || !state.archive?.some(row=>row.date===date)) return null;
  const snapshot=JSON.parse(original.content);
  if (snapshot.date!==date || snapshot.publication!==original.publication) return null;
  const people=new Map(directory(sql).map(p=>[p.id,p]));
  const recipients=selected(plan,people).recipients;
  if (recipients.length>49 || recipients.some(p=>p.unavailable)) return null;
  const bcc=recipients.map(p=>p.email).filter(email=>email!==sender);
  if (!bcc.length || new Set(bcc).size!==bcc.length || !singleLine(plan.subject)) return null;
  const id=crypto.randomUUID();
  sql.exec('INSERT INTO roster_daily_mail VALUES(?,?,?,?,?,?,?)',date,id,original.publication,plan.version,bcc.length,'claimed',now);
  sql.exec('INSERT INTO roster_daily_activity VALUES(?,?,?,?,?,?,?)',date,now,plan.authorisedBy,'Mail claimed',original.publication,plan.version,bcc.length);
  return {id,date,subject:plan.subject+' | '+date,text:reportText(snapshot),bcc,expiresAt:Math.min(now+90000,end)};
}

export function acknowledgeDailyMail(sql,{id,status},now=Date.now(),actor='relay') {
  setup(sql);
  const invalid=()=>{ throw new Problem('Invalid mail receipt.',409); };
  if (typeof id!=='string' || !['accepted','blocked','uncertain'].includes(status)) invalid();
  const prior=first(sql,'SELECT * FROM roster_daily_mail WHERE id=?',id);
  if (!prior) invalid();
  if (prior.status===status) return;
  if (prior.status!=='claimed') invalid();
  sql.exec('UPDATE roster_daily_mail SET status=?,at=? WHERE id=?',status,now,id);
  sql.exec('INSERT INTO roster_daily_activity VALUES(?,?,?,?,?,?,?)',prior.day,now,actor,
    'Mail '+status,prior.publication,prior.version,prior.people);
}
