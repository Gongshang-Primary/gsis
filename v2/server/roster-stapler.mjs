// Suite.run authenticates the school account and holds the SQLite transaction.
// Editing a plan never changes operational Roster data. Only applyStapler can
// promote the saved, confirmed version, through the normal audited save path.
import { Problem, uuid } from './classes.mjs';
import { noticeRoster } from './suite-roster-storage.mjs';
import { emptyDay, freezeStarted, schedule } from '../public/suite-roster-policy.js';
import { preferences } from './wa-settings.mjs';

const lease = 120000;
const first = (sql,q,...args) => [...sql.exec(q,...args)][0];
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const schoolEmail = s => typeof s === 'string' && /^[-._a-z0-9]+@gsps\.edu\.sg$/.test(s);
function check(ok,message,status=400) {
  if (!ok) throw new Problem(message,status);
}
function checkUser(user,date) {
  check(schoolEmail(user?.email) && ['user','power','admin'].includes(user.role),'School account required.',403);
  check(typeof date === 'string' && /^20\d\d-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0,10) === date,'Choose a valid timetable date.');
}
function setup(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_requests(
    id TEXT PRIMARY KEY,day TEXT,email TEXT,sponsor TEXT,status TEXT,created INTEGER,decidedBy TEXT,decidedAt INTEGER)`);
  sql.exec('CREATE INDEX IF NOT EXISTS stapler_requests_day ON stapler_requests(day,email)');
  sql.exec('CREATE TABLE IF NOT EXISTS stapler_locks(day TEXT PRIMARY KEY,owner TEXT,token TEXT,expiresAt INTEGER)');
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_versions(
    day TEXT,version INTEGER,actor TEXT,at INTEGER,kind TEXT,source INTEGER,PRIMARY KEY(day,version))`);
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_chunks(
    day TEXT,version INTEGER,seq INTEGER,content TEXT,PRIMARY KEY(day,version,seq))`);
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_applied(
    day TEXT,version INTEGER,actor TEXT,at INTEGER,PRIMARY KEY(day,version))`);
  sql.exec(`CREATE TABLE IF NOT EXISTS stapler_aliases(
    day TEXT,teacher TEXT,alias TEXT UNIQUE,PRIMARY KEY(day,teacher))`);
}

// Historical plans contain the full lesson grid and teacher labels, never a
// pointer to a mutable source, absence reasons, relief work or the staff directory.
function save(sql,date,version,actor,at,kind,source,snapshot) {
  const text = JSON.stringify(snapshot);
  sql.exec('INSERT INTO stapler_versions VALUES(?,?,?,?,?,?)',date,version,actor,at,kind,source);
  for (let start=0,seq=0;start<text.length;seq++) {
    let end = Math.min(text.length,start+128*1024);
    if (end<text.length && /[\ud800-\udbff]/.test(text[end-1])) end--;
    sql.exec('INSERT INTO stapler_chunks VALUES(?,?,?,?)',date,version,seq,text.slice(start,end));
    start=end;
  }
}
function read(sql,date,version) {
  const chunks=[];
  for (const {seq,content} of sql.exec('SELECT seq,content FROM stapler_chunks WHERE day=? AND version=? ORDER BY seq',date,version)) {
    check(seq===chunks.length,'Incomplete STAPLER plan.',409);
    chunks.push(content);
  }
  check(chunks.length,'STAPLER plan unavailable.',409);
  return JSON.parse(chunks.join(''));
}
function source(sql,day) {
  if (!day) return null;
  const aliases=new Map([...sql.exec('SELECT teacher,alias FROM stapler_aliases WHERE day=?',day.date)]
    .map(r=>[r.teacher,r.alias]));
  const staff=day.staff.filter(p=>p.group!=='Daily ad hoc').map(({id,name})=>{
    if (!aliases.has(id)) {
      const alias=crypto.randomUUID();
      sql.exec('INSERT INTO stapler_aliases VALUES(?,?,?)',day.date,id,alias);
      aliases.set(id,alias);
    }
    return {id:aliases.get(id),name};
  });
  const lessons=day.lessons.map(row=>({
    id:row.id,className:row.className,subject:row.subject,venue:row.venue || '',periods:String(row.periods),
    teachers:row.teachers.map(id=>aliases.get(id)),suspended:row.suspended===true,
  }));
  return {staff,lessons};
}
const fields = ['id','className','subject','venue','periods','teachers','suspended'];
function validated(date,staff,rows) {
  check(Array.isArray(rows) && rows.length<=5000,'Use at most 5000 lessons.');
  const lessons=rows.map(r=>{
    check(r && typeof r==='object' && Object.keys(r).every(k=>fields.includes(k)) &&
      typeof r.periods==='string' && r.periods.length<=240 &&
      (r.venue===undefined || typeof r.venue==='string') &&
      (r.suspended===undefined || typeof r.suspended==='boolean') &&
      Array.isArray(r.teachers) && r.teachers.length<=staff.length && new Set(r.teachers).size===r.teachers.length,
      'Check lesson fields, periods and teachers.');
    return {id:r.id,className:r.className,subject:r.subject,venue:r.venue ?? '',periods:r.periods,
      teachers:r.teachers,suspended:r.suspended===true};
  });
  // Validate the timetable alone. Planning users cannot infer availability
  // from errors about absences or operational assignments.
  const people=staff.map(p=>({...p,group:'EO',quota:'',available:''}));
  try { schedule({...emptyDay(date),staff:people,lessons}); }
  catch (error) { throw new Problem(error.message); }
  return lessons;
}
function blocked(sql,data,date,now) {
  const day=data.days?.[date];
  if (!day) return 'Set up the timetable first.';
  if (Object.hasOwn(data.published || {},date) || data.archive?.some(r=>r.date===date))
    return 'This date already has a publication.';
  if (day.assignments.length || day.manualNoCover?.length || day.peerReservations?.length ||
      data.exchange?.requests?.some(r=>r.date===date && ['pending','accepted'].includes(r.status)) ||
      data.exchange?.notes?.some(r=>r.date===date))
    return 'Resolve existing cover, peer requests or instructions first.';
  if (freezeStarted(day,preferences(sql).timing.periodStarts,now).started)
    return 'This school day has started.';
  return '';
}
function held(sql,date,now) {
  return first(sql,'SELECT owner,token,expiresAt FROM stapler_locks WHERE day=? AND expiresAt>?',date,now);
}
function requireLock(lock,user,command) {
  check(lock && lock.owner===user.email && uuid(command.token) && command.token===lock.token,
    'Editing access expired or moved. Reopen the plan.',409);
}
function current(sql,date) {
  const history=[...sql.exec(`SELECT version,actor AS "by",at,kind,source FROM stapler_versions
    WHERE day=? ORDER BY version DESC`,date)];
  const version=history[0]?.version || 0;
  const {appliedVersion,initialVersion}=first(sql,
    'SELECT MAX(version) AS appliedVersion, MIN(version) AS initialVersion FROM stapler_applied WHERE day=?',date);
  const confirmedVersion=history.find(row=>row.kind==='confirm')?.version ?? null;
  return {history,version,appliedVersion,initialVersion,confirmedVersion};
}
function stale(plan,version,appliedVersion,base) {
  return !!plan && (!base || !same(plan.staff,base.staff) ||
    !same(version===appliedVersion ? plan.lessons : plan.baseline,base.lessons));
}
const manages = (user,data,date) => user.role==='admin' || !!data.onDuty?.[date]?.includes(user.email);
function sponsors(sql,data,date) {
  const admins=[...sql.exec("SELECT email FROM module_members WHERE module='roster' AND role='admin'")];
  return [...new Set([...(data.onDuty?.[date] || []),...admins.map(r=>r.email)])].filter(schoolEmail);
}
function access(sql,user,date,data,now) {
  const {email,role}=user, manager=manages(user,data,date);
  const options=sponsors(sql,data,date);
  const upcoming=date>=new Date(now+8*3600000).toISOString().slice(0,10);
  const requests=[...sql.exec(`SELECT id,email,sponsor,status FROM stapler_requests
    WHERE day=? AND (email=? OR sponsor=? OR ?=1) ORDER BY created DESC,rowid DESC`,
    date,email,manager ? email : '',Number(role==='admin'))];
  for (const r of requests)
    if (['pending','approved'].includes(r.status) && (!upcoming || !options.includes(r.sponsor)))
      r.status='expired';
  const active=requests.find(r=>r.email===email && ['pending','approved'].includes(r.status));
  const permitted=manager || active?.status==='approved';
  const writable=!!data.days?.[date] && upcoming;
  return {
    permitted, sponsors:options, requests, canSponsor:manager && upcoming,
    canRequest:writable && !manager && !active && !!options.length,
    canEdit:writable && permitted,canConfirm:writable && permitted,canApply:writable && manager,
  };
}
function authority(sql,user,date,body,rights,now) {
  if (body.action==='request') {
    check(rights.canRequest && rights.sponsors.includes(body.sponsor) && body.sponsor!==user.email,
      'Choose an available sponsor for this date.',403);
    sql.exec("UPDATE stapler_requests SET status='expired' WHERE day=? AND email=? AND status IN ('pending','approved')",
      date,user.email);
    sql.exec("INSERT INTO stapler_requests VALUES(?,?,?,?,'pending',?,NULL,NULL)",
      crypto.randomUUID(),date,user.email,body.sponsor,now);
    return;
  }
  const row=rights.requests.find(r=>r.id===body.id);
  check(rights.canSponsor && row && row.email!==user.email &&
    (user.role==='admin' || row.sponsor===user.email),'Only the sponsor or an administrator may decide.',403);
  const {decision}=body;
  check(['approve','reject','revoke'].includes(decision),'Choose an access decision.');
  check(row.status===(decision==='revoke'?'approved':'pending') &&
    (decision!=='approve' || rights.sponsors.includes(row.sponsor)),'The request changed. Refresh the date.',409);
  const status=decision==='approve'?'approved':decision==='reject'?'rejected':'revoked';
  sql.exec('UPDATE stapler_requests SET status=?,decidedBy=?,decidedAt=? WHERE id=?',status,user.email,now,row.id);
  if (decision==='revoke') sql.exec('DELETE FROM stapler_locks WHERE day=? AND owner=?',date,row.email);
}

export function stapler(sql,user,body,revision,now=Date.now()) {
  const {date,action}=body || {};
  checkUser(user,date);
  setup(sql);
  const data=noticeRoster(sql,date,date);
  let rights=access(sql,user,date,data,now);
  if (action==='request' || action==='decide') {
    authority(sql,user,date,body,rights,now);
    rights=access(sql,user,date,data,now);
  }
  const {permitted,...publicRights}=rights;
  const output={date,revision,...publicRights,version:0,confirmedVersion:null,appliedVersion:null,
    stale:false,blocked:'',lock:null,staff:[],baseline:[],lessons:[],history:[]};
  if (!permitted) {
    check(['read','request','decide'].includes(action),'Request a sponsor for this date.',403);
    return output;
  }
  const base=source(sql,data.days?.[date]);
  let state=current(sql,date);
  let plan=state.version ? read(sql,date,state.version) : null;
  let lock=held(sql,date,now);
  if (!['read','request','decide'].includes(action)) {
    check(rights.canEdit,'Editing unavailable for this date.',403);
    if (!['release','renew'].includes(action))
      check(body.version===state.version && body.revision===revision,'The timetable or plan changed. Review again.',409);
    if (action==='acquire') {
      check(!lock,'Another editing session holds this date.',409);
      output.token=crypto.randomUUID();
      sql.exec('INSERT OR REPLACE INTO stapler_locks VALUES(?,?,?,?)',date,user.email,output.token,now+lease);
    } else {
      requireLock(lock,user,body);
      if (action==='release') sql.exec('DELETE FROM stapler_locks WHERE day=?',date);
      else if (action==='renew') sql.exec('UPDATE stapler_locks SET expiresAt=? WHERE day=?',now+lease,date);
      else {
        check(['save','validate','preview','revert','confirm'].includes(action),'Choose a planning action.');
        const target=['preview','revert'].includes(action);
        if (target) check(state.version && Number.isSafeInteger(body.targetVersion) && body.targetVersion>=0 &&
          body.targetVersion<=state.version,'Choose a saved plan.');
        const confirm=action==='confirm';
        if (confirm) check(plan && !stale(plan,state.version,state.appliedVersion,base) &&
          state.version!==state.confirmedVersion,'Save a reviewed draft before confirming.',409);
        const rows=target ? (body.targetVersion===0 ? read(sql,date,state.initialVersion ?? 1).baseline :
          read(sql,date,body.targetVersion).lessons) : confirm ? plan.lessons : body.lessons;
        const lessons=validated(date,base.staff,rows);
        if (action==='preview' || action==='validate') {
          output.preview=lessons;
          output.validated=true;
        } else {
          if (confirm) check(lessons.length,'Save at least one lesson before confirming.');
          plan={staff:base.staff,baseline:base.lessons,lessons};
          save(sql,date,state.version+1,user.email,now,action,target?body.targetVersion:null,plan);
          state=current(sql,date);
        }
      }
    }
    lock=held(sql,date,now);
  }
  const {initialVersion,...visible}=state;
  const original=initialVersion ? read(sql,date,initialVersion).baseline : base?.lessons;
  Object.assign(output,visible,{
    lock:lock ? {owner:lock.owner,expiresAt:lock.expiresAt} : null,
    blocked:rights.canApply ? blocked(sql,data,date,now) : '',
    stale:stale(plan,state.version,state.appliedVersion,base),
    staff:base?.staff || plan?.staff || [],baseline:original || plan?.baseline || [],
    lessons:plan?.lessons || base?.lessons || [],
  });
  return output;
}

export function applyStapler(sql,previous,user,command,revision,now=Date.now()) {
  const {date}=command || {};
  checkUser(user,date);
  check(manages(user,previous,date),'Only an administrator or the duty officer can apply this plan.',403);
  check(date>=new Date(now+8*3600000).toISOString().slice(0,10),'This date has passed.',409);
  setup(sql);
  const state=current(sql,date);
  check(state.version && command.revision===revision && command.version===state.version &&
    state.version===state.confirmedVersion && state.version!==state.appliedVersion,
    'Choose the latest confirmed plan and review it again.',409);
  requireLock(held(sql,date,now),user,command);
  const reason=blocked(sql,previous,date,now);
  check(!reason,reason,409);
  const day=previous.days[date];
  const base=source(sql,day),plan=read(sql,date,state.version);
  check(!stale(plan,state.version,state.appliedVersion,base),'The timetable changed. Compare and save again.',409);
  const teachers=new Map([...sql.exec('SELECT teacher,alias FROM stapler_aliases WHERE day=?',date)]
    .map(r=>[r.alias,r.teacher]));
  const lessons=validated(date,base.staff,plan.lessons).map(row=>({...row,teachers:row.teachers.map(id=>teachers.get(id))}));
  const updated={...day,lessons};
  schedule(updated);
  sql.exec('INSERT INTO stapler_applied VALUES(?,?,?,?)',date,state.version,user.email,now);
  sql.exec('DELETE FROM stapler_locks WHERE day=?',date);
  return {...previous,days:{...previous.days,[date]:updated}};
}

// Ordinary save commands must never silently replace an activated timetable.
// Do not create planning tables for schools which have not used the planner.
export function guardStapler(sql,previous,data) {
  if (!first(sql,"SELECT 1 FROM sqlite_master WHERE type='table' AND name='stapler_applied'")) return;
  for (const {day} of sql.exec('SELECT DISTINCT day FROM stapler_applied')) {
    const before=previous.days?.[day], after=data.days?.[day];
    if (!before && !after) continue;
    check(before && after && same(before.lessons,after.lessons),
      'Edit the applied timetable in STAPLER for '+day+'.',409);
  }
}
