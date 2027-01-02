// Offline operator tooling only. Never load the Worker, start alarms, run SQL
// from an export or enable dispatch. The only writable database is :memory:.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, lstatSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { verifyRestore } from './roster-recovery-checks.mjs';

// Explicit DDL prevents copied triggers, views or command tables. Keep rowid
// because report order and membership history revisions are externally visible.
const schemas = {
  suite_documents: 'module TEXT PRIMARY KEY,revision INTEGER,data TEXT',
  suite_history: 'module TEXT,revision INTEGER,actor TEXT,at INTEGER,action TEXT',
  module_members: 'module TEXT,email TEXT,role TEXT,PRIMARY KEY(module,email)',
  membership_history: 'module TEXT,at INTEGER,actor TEXT,email TEXT,prior TEXT,role TEXT',
  suite_roster_data: 'part TEXT,seq INTEGER,content TEXT,PRIMARY KEY(part,seq)',
  roster_absence_rows: 'id TEXT UNIQUE,email TEXT,date TEXT,content TEXT',
  roster_absence_accounts: 'date TEXT,id TEXT,staff TEXT,email TEXT,PRIMARY KEY(date,id)',
  roster_confirmed_reports: 'date TEXT,absence TEXT,staff TEXT,report TEXT,PRIMARY KEY(date,absence)',
  roster_arrangement_links: 'report TEXT,period INTEGER,revision INTEGER,detail TEXT,PRIMARY KEY(report,period,revision)',
  roster_instruction_versions: 'report TEXT,period INTEGER,revision INTEGER,editor TEXT,action TEXT,PRIMARY KEY(report,period,revision)',
  roster_report_receipts: 'actor TEXT,request TEXT,payload TEXT,revision INTEGER,PRIMARY KEY(actor,request)',
  roster_peer_replies: 'request TEXT PRIMARY KEY,reason TEXT NOT NULL',
  roster_baselines: 'id TEXT PRIMARY KEY,name TEXT,start TEXT,finish TEXT,week TEXT,sources TEXT,actor TEXT,saved INTEGER',
  roster_baseline_versions: 'id TEXT,revision INTEGER,name TEXT,start TEXT,finish TEXT,teachers INTEGER,pruned INTEGER,actor TEXT,at INTEGER,PRIMARY KEY(id,revision)',
  roster_baseline_reuse: 'date TEXT PRIMARY KEY,id TEXT,source TEXT,batch TEXT',
  roster_baseline_patterns: 'id TEXT,seq INTEGER,content TEXT,PRIMARY KEY(id,seq)',
  roster_baseline_parts: 'id TEXT,seq INTEGER,content TEXT,PRIMARY KEY(id,seq)',
  roster_public_timetables: 'publication TEXT,date TEXT,seq INTEGER,content TEXT,PRIMARY KEY(publication,seq)',
  roster_personal_links: 'publication TEXT NOT NULL,staff TEXT NOT NULL,email TEXT NOT NULL,detail TEXT NOT NULL,PRIMARY KEY(publication,staff)',
  roster_opening_history: 'date TEXT,revision INTEGER,actor TEXT,saved INTEGER,request TEXT UNIQUE,detail TEXT,PRIMARY KEY(date,revision)',
  roster_daily_originals: 'day TEXT PRIMARY KEY,publication TEXT,visible INTEGER,content TEXT',
  roster_daily_settings: 'scope TEXT PRIMARY KEY,content TEXT',
  roster_daily_activity: 'day TEXT,at INTEGER,actor TEXT,action TEXT,publication TEXT,version TEXT,people INTEGER',
  roster_daily_mail: 'day TEXT PRIMARY KEY,id TEXT UNIQUE NOT NULL,publication TEXT NOT NULL,version TEXT NOT NULL,people INTEGER NOT NULL,status TEXT NOT NULL,at INTEGER NOT NULL',
  roster_logs: 'id TEXT PRIMARY KEY,shared INTEGER,detail TEXT',
  roster_manual_receipts: 'id TEXT PRIMARY KEY,revision INTEGER UNIQUE,date TEXT,demand TEXT,actor TEXT,command TEXT,receipt TEXT',
  roster_edits: 'date TEXT,demand TEXT,revision INTEGER,detail TEXT,PRIMARY KEY(date,demand,revision)',
  roster_visible_prior: 'publication TEXT PRIMARY KEY,day TEXT,prior TEXT',
  roster_duty_basis: 'day TEXT PRIMARY KEY,publication TEXT,origins TEXT',
  roster_directions: 'publication TEXT PRIMARY KEY,rules TEXT',
  roster_slots: 'slot INTEGER PRIMARY KEY,target TEXT,outcome TEXT',
  wa_ack: 'publication TEXT,staff TEXT,at INTEGER,PRIMARY KEY(publication,staff)',
  stapler_names: 'day TEXT PRIMARY KEY,name TEXT,actor TEXT,at INTEGER',
  stapler_comments: 'request TEXT,status TEXT,comment TEXT,PRIMARY KEY(request,status)',
  stapler_requests: 'id TEXT PRIMARY KEY,day TEXT,email TEXT,sponsor TEXT,status TEXT,created INTEGER,decidedBy TEXT,decidedAt INTEGER',
  stapler_grants: 'request TEXT PRIMARY KEY,firstVersion INTEGER NOT NULL,approvedBy TEXT,approvedAt INTEGER',
  stapler_activation_grants: 'request TEXT PRIMARY KEY',
  stapler_sponsored_actions: 'day TEXT,version INTEGER,kind TEXT,request TEXT,actor TEXT,at INTEGER,PRIMARY KEY(day,version,kind)',
  stapler_versions: 'day TEXT,version INTEGER,actor TEXT,at INTEGER,kind TEXT,source INTEGER,PRIMARY KEY(day,version)',
  stapler_chunks: 'day TEXT,version INTEGER,seq INTEGER,content TEXT,PRIMARY KEY(day,version,seq)',
  stapler_applied: 'day TEXT,version INTEGER,actor TEXT,at INTEGER,PRIMARY KEY(day,version)',
  stapler_grid_required: 'day TEXT,version INTEGER,PRIMARY KEY(day,version)',
  stapler_grid: 'day TEXT,version INTEGER,seq INTEGER,content TEXT NOT NULL,PRIMARY KEY(day,version,seq)',
  stapler_grid_accounts: 'day TEXT,version INTEGER,staff TEXT,email TEXT,detail TEXT NOT NULL,PRIMARY KEY(day,version,staff)',
  stapler_aliases: 'day TEXT,teacher TEXT,alias TEXT UNIQUE,PRIMARY KEY(day,teacher)',
};
const moduleTables = new Set(['suite_documents','suite_history','module_members','membership_history']);
// These remain in the sealed backup only. Count and hash the complete rows,
// including private link state and shared jobs, without copying payloads.
const held = new Set([
  'publications','contact_profiles','contact_legacy_accounts','stapler_locks','roster_external_links',
  'wa_settings','wa_connection','wa_venue_review','wa_jobs','wa_retry','wa_retry_attempts','wa_receipts','wa_preferences',
  'wa_menu_sessions','wa_menu_rate','wa_threads','wa_messages','wa_actions',
  'wa_archives','wa_removed','wa_replay',
]);
const required = [
  ...moduleTables,'suite_roster_data','wa_ack','wa_jobs','wa_retry','wa_receipts',
  'wa_settings','wa_preferences','contact_profiles','publications',
];

function requireValid(condition) {
  if (!condition) throw Error();
}
function rows(db, table) {
  const where = moduleTables.has(table) ? " WHERE module='roster'" : '';
  // A live lock uses a random signed 64 bit rowid as its edit fence.
  // Keep existing witnesses for small rowids. Larger fences must be read
  // as exact text or Node SQLite stops the inventory before rehearsal.
  const id = table==='stapler_locks' ?
    'CASE WHEN rowid BETWEEN -9007199254740991 AND 9007199254740991 THEN rowid ELSE CAST(rowid AS TEXT) END' : 'rowid';
  return db.prepare('SELECT '+id+' AS originalRow,* FROM '+table+where+' ORDER BY rowid').iterate();
}
function fingerprint(db, table) {
  const hash = createHash('sha256');
  let count = 0;
  for (const row of rows(db,table)) {
    hash.update(JSON.stringify(row)).update('\n');
    count++;
  }
  return {count,sha256:hash.digest('hex')};
}
function inventory(db, sha256) {
  const tables = {}, isolated = {};
  const available = new Set();
  for (const row of db.prepare("SELECT name,type,sql FROM sqlite_master WHERE type IN ('table','view')").iterate()) {
    if (!Object.hasOwn(schemas,row.name) && !held.has(row.name)) {
      requireValid(!/^(?:suite_roster_|roster_|stapler_|wa_)/i.test(row.name));
      continue;
    }
    requireValid(row.type==='table' && /^CREATE TABLE\b/i.test(row.sql));
    available.add(row.name);
  }
  requireValid(required.every(name=>available.has(name)));
  for (const name of [...available].sort()) {
    const group = held.has(name) ? isolated : tables;
    group[name] = fingerprint(db,name);
  }
  const jobs = {queued:0,sending:0,uncertain:0,rejected:0,other:0};
  for (const row of db.prepare('SELECT status,count(*) AS n FROM wa_jobs GROUP BY status').iterate()) {
    jobs[Object.hasOwn(jobs,row.status) ? row.status : 'other'] += row.n;
  }
  return {format:'gsis-roster-sqlite-v1',sha256,tables,isolated,jobs};
}

function restore(source, manifest, progress) {
  const shadow = new DatabaseSync(':memory:',{allowExtension:false});
  try {
    shadow.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; BEGIN');
    for (const [name,expected] of Object.entries(manifest.tables)) {
      progress('copying '+name);
      shadow.exec('CREATE TABLE '+name+'('+schemas[name]+')');
      const columns = db => db.prepare('PRAGMA table_xinfo('+name+')').all().map(row=>[row.name,row.type,row.hidden]);
      const target = columns(shadow);
      requireValid(isDeepStrictEqual(columns(source),target));
      const names = ['rowid',...target.map(([column])=>column)];
      const insert = shadow.prepare('INSERT INTO '+name+'('+names.join(',')+') VALUES('+names.map(()=>'?').join(',')+')');
      for (const row of rows(source,name)) insert.run(...Object.values(row));
      requireValid(isDeepStrictEqual(fingerprint(shadow,name),expected));
    }
    const result = verifyRestore(shadow,progress);
    progress('rollback verification');
    // The validation writes and conversion must have rolled back in full.
    for (const [name,expected] of Object.entries(manifest.tables))
      requireValid(isDeepStrictEqual(fingerprint(shadow,name),expected));
    requireValid(shadow.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table'").get().n===
      Object.keys(manifest.tables).length);
    return result;
  } finally {
    if (shadow.isTransaction) shadow.exec('ROLLBACK');
    shadow.close();
  }
}

async function digest(path) {
  requireValid(lstatSync(path).isFile() && !['-wal','-shm','-journal'].some(ext=>existsSync(path+ext)));
  const hash = createHash('sha256');
  let first = true;
  for await (const chunk of createReadStream(path)) {
    // Require a closed standalone DELETE journal snapshot. A WAL database
    // may create sidecars or depend on committed pages in another file.
    if (first) requireValid(chunk.toString('ascii',0,16)==='SQLite format 3\0' && chunk[18]===1 && chunk[19]===1);
    first = false;
    hash.update(chunk);
  }
  requireValid(!first);
  return hash.digest('hex');
}

async function main([command,path,witness,...extra],progress) {
  requireValid(path && !extra.length && ((command==='inspect' && !witness) || (command==='rehearse' && witness)));
  progress('snapshot and witness');
  const expected = witness ? JSON.parse(readFileSync(witness,'utf8')) : null;
  const checksum = await digest(path);
  if (witness) requireValid(expected?.sha256===checksum);
  progress('SQLite integrity');
  const source = new DatabaseSync(path,{readOnly:true,allowExtension:false});
  try {
    source.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; BEGIN');
    requireValid(source.prepare('PRAGMA integrity_check').get().integrity_check==='ok');
    progress('table inventory');
    const manifest = inventory(source,checksum);
    progress('comparing the witness');
    if (witness) requireValid(isDeepStrictEqual(manifest,expected));
    const result = witness ? {verified:checksum,restore:restore(source,manifest,progress),jobsHeld:manifest.jobs,
      rehearsalDispatchEnabled:false,productionApproved:false} : manifest;
    progress('final file comparison');
    requireValid(await digest(path)===checksum);
    return result;
  } finally {
    source.close();
  }
}

// SQLite and JSON exceptions can quote real records or file paths.
export async function runRecovery(args) {
  let stage='arguments';
  try {
    return await main(args,value=>{stage=value;});
  } catch {
    throw Error('Roster recovery stopped at '+stage+'. See ROSTER-RECOVERY.md.');
  }
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await runRecovery(process.argv.slice(2)),null,2));
  } catch (error) {
    console.error(error.message);
    process.exitCode=1;
  }
}
