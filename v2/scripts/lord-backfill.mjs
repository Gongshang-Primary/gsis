// Private Node 24 operator tool. CLI reads one JSON snapshot from stdin, never writes.
// legacy and backup: objects with bookings (A:AD), admins (A:D), events (A:F),
// sessions and trolleys as formatted rows WITHOUT headers. Exclude passkeys and
// contacts. Omit or blank booking cells P:Q, Y, AB before transport.
// v2: {revision, bookings: parsed records, inventory: parsed records, admins:
// effective OVERLORD administrator emails, queuedBookingIds, archive: [{id,record,digest}]}.
// archive.record is the exact JSON string of the six formatted cells.
// applyBackfill(db,input) requires a trusted D1 binding and fresh freeze evidence.
// No live endpoint or credential handling. Do not log inputs, parameters or DB errors.
import {createHash, randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {reconcile} from './lord-reconcile.mjs';

const digest=x=>createHash('sha256').update(x).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const requireOk=ok=>{if(!ok)throw Error('Inventory mismatch');};
const eventTypes=new Map(Object.entries({
  REIGN_PERIOD_CLOSED:2, WHATSAPP_TEACHER_CONSENT:1, EVIDENCE_UPLOAD_PENDING:15,
  WHATSAPP_BOOKING_PENDING:50, GSIS_REFERENCE_BOUND:50, BOOKING_CREATED:50,
}));
const email=v=>{
  requireOk(typeof v==='string' && /^[a-z0-9_.+-]+@gsps\.edu\.sg$/i.test(v));
  return v.toLowerCase();
};
function timestamp(value) {
  requireOk(/^\d{2}\/\d{2}\/20\d\d \d\d:\d\d:\d\d$/.test(value));
  const s=value.slice(0,10).split('/').reverse().join('-')+'T'+value.slice(11);
  const date=new Date(s+'+08:00');
  requireOk(new Date(+date+28800000).toISOString().slice(0,19)===s);
  return date.toISOString();
}

function history(rows) {
  const counts=new Map(eventTypes);
  const events=rows.map(row=>{
    requireOk(row.length===6 && row.every(v=>typeof v==='string') && row[0].trim() && counts.has(row[2]));
    counts.set(row[2],counts.get(row[2])-1);
    const record=JSON.stringify(row);
    requireOk(!/authToken|bearer\s|password|refresh_token|access_token|secret|private_key|editToken|editCode/i.test(record));
    requireOk(JSON.parse(row[5])!==null);
    return {id:row[0],record,digest:digest(record)};
  });
  requireOk([...counts.values()].every(n=>n===0));
  return events;
}

function plan({legacy,backup,v2}) {
  for(const key of ['bookings','admins','events','sessions','trolleys'])
    requireOk(Array.isArray(legacy[key]) && same(legacy[key],backup[key]));
  const events=history(legacy.events), archived=new Map(v2.archive.map(r=>[r.id,r]));
  requireOk(Number.isSafeInteger(v2.revision) && v2.revision>=0 && archived.size===v2.archive.length);
  requireOk(archived.size===0 || archived.size===events.length);
  const admins=legacy.admins.map(([address,,active,role])=>{
    requireOk(active==='Yes' && role==='Admin');
    return email(address);
  });
  const current=new Map(v2.bookings.map(b=>[b.sourceBookingId,b]));
  const fields={}, patches=[];
  const bookings=legacy.bookings.map(r=>{
    const b=current.get(r[0]);
    requireOk(b && r.length>=29 && !r[19] && !r[20] && !r[23] && email(r[25])===email(r[28]));
    requireOk([12,13,21,22].every(i=>r[i]==='FALSE'));
    requireOk(['Tab S9','iPad 9Gen','MacBook Neo'].includes(r[8]));
    requireOk(b.createdAt===timestamp(r[17]) && r[17]===r[18]);
    const desired={createdBy:email(r[28]),updatedAt:timestamp(r[18]),deviceType:r[8],
      startPeriod:Number(r[10]),endPeriod:Number(r[11]),headphones:false,styluses:false,
      backTimed:false,bufferOverrideUsed:false};
    const patch={};
    for(const [key,value] of Object.entries(desired)) {
      if(Object.hasOwn(b,key)) requireOk(b[key]===value);
      else {patch[key]=value;fields[key]=(fields[key]||0)+1;}
    }
    if(Object.keys(patch).length) patches.push({id:b.id,patch});
    return {id:r[0],status:r[1],owner:r[25],className:r[4],subject:r[5],notes:r[14]||'',
      date:r[6],resource:r[7],requested:r[9],startPeriod:r[10],endPeriod:r[11]};
  });
  const source={...legacy,admins,bookings,events};
  const parity=reconcile({legacy:source,v2:{...v2,events:history(backup.events)}});
  const matched=events.filter(e=>archived.get(e.id)?.record===e.record &&
    archived.get(e.id)?.digest===e.digest).length;
  requireOk(matched===archived.size);
  const report={...parity,bookings:bookings.length,patches:patches.length,fields,
    adminsMatched:admins.filter(a=>v2.admins.map(email).includes(a)).length,
    backupEvents:events.length,archivedEvents:matched,missingEvents:events.length-matched,
    complete:parity.ok && !patches.length && matched===events.length};
  return {report,patches,events};
}

export function compare(input) {
  try{return plan(input).report;}
  catch{return {ok:false,complete:false,failures:['Invalid, incomplete or conflicting source, backup or target']};}
}

const archiveTable='lord_legacy_event_archive';
const schema='CREATE TABLE IF NOT EXISTS '+archiveTable+' (id TEXT PRIMARY KEY, record TEXT NOT NULL, digest TEXT NOT NULL)';
async function snapshot(db,admins) {
  const queries=[
    'SELECT revision FROM equipment_version WHERE id=1',
    'SELECT id,status,day,record FROM equipment_bookings ORDER BY id',
    'SELECT id,record FROM equipment_inventory ORDER BY id',
    "SELECT DISTINCT booking FROM lord_outbox WHERE status NOT IN ('cancelled','done')",
    'SELECT id,record,digest FROM '+archiveTable+' ORDER BY id',
  ];
  const [version,bookings,inventory,jobs,archive]=(await db.batch(queries.map(q=>db.prepare(q)))).map(r=>r.results);
  const parse=r=>{
    const b=JSON.parse(r.record);
    requireOk(r.id===b.id && (!Object.hasOwn(r,'day') || (r.day===b.date && r.status===b.status)));
    return b;
  };
  return {revision:version[0].revision,bookings:bookings.map(parse),inventory:inventory.map(parse),
    captured:{equipment_bookings:bookings,equipment_inventory:inventory,[archiveTable]:archive},
    queuedBookingIds:jobs.map(j=>j.booking),archive,admins};
}
const ordered=rows=>[...rows].sort((a,b)=>a.id.localeCompare(b.id));
function verifyTarget(actual,expected) {
  requireOk(actual.revision===expected.revision);
  for(const k of ['bookings','inventory','archive']) requireOk(same(ordered(actual[k]),ordered(expected[k])));
  requireOk(!actual.queuedBookingIds.length);
}

export async function applyBackfill(db,input) {
  const {legacy,backup,v2,evidence}=input;
  const {report,patches,events}=plan(input);
  requireOk(report.ok);
  for(const k of ['backupVerified','accessVerified','legacyJobsPaused','directWritesBlocked','v2ChangesHeld','frozenReadback'])
    requireOk(evidence?.[k]===true);
  requireOk(Number.isFinite(evidence.checkedAt) && evidence.checkedAt<=Date.now() && Date.now()-evidence.checkedAt<300000);
  await db.prepare(schema).run();
  const before=await snapshot(db,v2.admins);
  verifyTarget(before,v2);
  if(report.complete)return report;
  const fingerprint=digest(JSON.stringify([v2.revision,ordered(patches),ordered(events).map(e=>e.digest)]));
  const eventId='lord-backfill-'+fingerprint;
  // Fresh CAS nonce prevents a second concurrent invocation of the same plan
  // from satisfying the first writer's guard. Batch identity remains deterministic.
  const operation=randomUUID();
  const guard='(SELECT operation FROM equipment_version WHERE id=1)=?';
  const tableGuards=[], params=[];
  for(const [table,rows] of Object.entries(before.captured)) {
    tableGuards.push('(SELECT COUNT(*) FROM '+table+')=?');
    params.push(rows.length);
    for(let offset=0;offset<rows.length;offset+=20) {
      const keys=Object.keys(rows[offset]);
      const match=keys.map(key=>'t.'+key+" IS json_extract(j.value,'$."+key+"')").join(' AND ');
      tableGuards.push('NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE NOT EXISTS (SELECT 1 FROM '+table+' t WHERE '+match+'))');
      params.push(JSON.stringify(rows.slice(offset,offset+20)));
    }
  }
  const writes=[db.prepare(`UPDATE equipment_version SET revision=revision+1,operation=?
    WHERE id=1 AND revision=? AND NOT EXISTS (SELECT 1 FROM lord_outbox WHERE status NOT IN ('done','cancelled'))
    AND ${tableGuards.join(' AND ')}
    AND NOT EXISTS (SELECT 1 FROM equipment_events WHERE id=?)`)
    .bind(operation,v2.revision,...params,eventId)];
  if(patches.length) writes.push(db.prepare(`UPDATE equipment_bookings AS b
    SET record=json_patch(record,p.value) FROM json_each(?) AS p WHERE b.id=p.key AND ${guard}`)
    .bind(JSON.stringify(Object.fromEntries(patches.map(p=>[p.id,p.patch]))),operation));
  if(!v2.archive.length) for(let i=0;i<events.length;i+=20) {
    writes.push(db.prepare(`INSERT INTO ${archiveTable}(id,record,digest)
      SELECT json_extract(value,'$.id'),json_extract(value,'$.record'),json_extract(value,'$.digest')
      FROM json_each(?) WHERE ${guard}`).bind(JSON.stringify(events.slice(i,i+20)),operation));
  }
  const event={id:eventId,action:'legacyBackfill',at:new Date(evidence.checkedAt).toISOString(),
    actor:'system',detail:report.patches+' bookings · '+report.missingEvents+' archived events'};
  writes.push(db.prepare(`INSERT INTO equipment_events(id,module,revision,record)
    SELECT ?,'overlord',?,? WHERE ${guard}`).bind(eventId,v2.revision+1,JSON.stringify(event),operation));
  const results=await db.batch(writes);
  requireOk(results[0].meta.changes===1 && results.at(-1).meta.changes===1);
  const after=await snapshot(db,v2.admins);
  const changes=new Map(patches.map(p=>[p.id,p.patch]));
  verifyTarget(after,{...before,bookings:before.bookings.map(b=>({...b,...changes.get(b.id)})),
    revision:v2.revision+1,archive:events});
  const verified=compare({legacy,backup,v2:after});
  requireOk(verified.complete);
  return verified;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  let result;
  try{result=compare(JSON.parse(readFileSync(0,'utf8')));}
  catch{result={ok:false,complete:false,failures:['Invalid input']};}
  console.log(JSON.stringify(result));
  if(!result.complete)process.exitCode=1;
}
