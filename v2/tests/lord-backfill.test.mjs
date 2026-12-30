import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {compare,applyBackfill} from '../scripts/lord-backfill.mjs';

const rows=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
function fixture(){
  const admins=rows(6,i=>'admin'+i+'@gsps.edu.sg');
  const inventory=rows(30,i=>({id:'item'+i,cart:'Cart '+Math.floor(i/3),enabled:true,name:'Device '+i,capacity:14}));
  const bookings=rows(50,i=>({
    id:'loan'+i,sourceBookingId:'old'+i,date:'2027-01-0'+(5+Math.floor(i/10)),status:'Booked',
    owner:'test@gsps.edu.sg',name:'Cart '+(i%10),requested:42,from:'07:30',to:'13:30',className:'Test',subject:'Test',
    createdAt:'2026-12-28T03:06:16.000Z',notes:'',
    items:inventory.filter(a=>a.cart==='Cart '+(i%10)).map(a=>({...a,out:0,returned:0})),
  }));
  const events=['REIGN_PERIOD_CLOSED','WHATSAPP_TEACHER_CONSENT','EVIDENCE_UPLOAD_PENDING',
    'WHATSAPP_BOOKING_PENDING','GSIS_REFERENCE_BOUND','BOOKING_CREATED']
    .flatMap((type,j)=>rows([2,1,15,50,50,50][j],i=>[type+i,'',type,'28/12/2026 11:06:16','Test','{"state":"test"}']));
  const legacy={admins:admins.map(a=>[a,'Test','Yes','Admin']),events,sessions:[],trolleys:[],
    bookings:bookings.map(b=>[b.sourceBookingId,'BOOKED','',b.owner,'Test','Test',b.date.split('-').reverse().join('/'),
      b.name,'Tab S9','42','1','12','FALSE','FALSE','','','','28/12/2026 11:06:16','28/12/2026 11:06:16',
      '','','FALSE','FALSE','','',b.owner,'','',b.owner,''])};
  return {legacy,backup:structuredClone(legacy),v2:{revision:2,bookings,inventory,admins,queuedBookingIds:[],archive:[]},
    evidence:{checkedAt:Date.now(),backupVerified:true,accessVerified:true,legacyJobsPaused:true,
      directWritesBlocked:true,v2ChangesHeld:true,frozenReadback:true}};
}

function database(t,input){
  const sql=new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  sql.exec(`CREATE TABLE equipment_version(id INTEGER PRIMARY KEY,revision INTEGER,operation TEXT);
    INSERT INTO equipment_version VALUES(1,2,'old');
    CREATE TABLE equipment_bookings(id TEXT PRIMARY KEY,day TEXT,status TEXT,record TEXT);
    CREATE TABLE equipment_inventory(id TEXT PRIMARY KEY,record TEXT);
    CREATE TABLE equipment_events(id TEXT PRIMARY KEY,module TEXT,revision INTEGER,record TEXT);
    CREATE TABLE lord_outbox(booking TEXT,status TEXT);`);
  for(const b of input.v2.bookings)
    sql.prepare('INSERT INTO equipment_bookings VALUES(?,?,?,?)').run(b.id,b.date,b.status,JSON.stringify(b));
  for(const i of input.v2.inventory)
    sql.prepare('INSERT INTO equipment_inventory VALUES(?,?)').run(i.id,JSON.stringify(i));
  const prepare=(q,args=[])=>({
    bind:(...values)=>prepare(q,values),
    run:()=>{
      const stmt=sql.prepare(q);
      return stmt.columns().length?{results:stmt.all(...args)}:{meta:stmt.run(...args)};
    },
  });
  const db={prepare,batch:statements=>{
    if(statements.length>5)db.beforeWrite?.();
    sql.exec('BEGIN');
    try{const results=statements.map(s=>s.run());sql.exec('COMMIT');return results;}
    catch(e){sql.exec('ROLLBACK');throw e;}
  }};
  return {sql,db};
}

test('comparison reports field deficits and role gaps without printing school data',()=>{
  const f=fixture();
  f.v2.admins.length=2;
  const r=compare(f);
  assert.deepEqual(r.failures,['administrator access']);
  assert.equal(r.adminsMatched,2);
  assert.equal(r.missingEvents,168);
  assert.equal(r.fields.headphones,50);
  const cmd=fileURLToPath(new URL('../scripts/lord-backfill.mjs',import.meta.url));
  const p=spawnSync(process.execPath,[cmd],{input:JSON.stringify(f),encoding:'utf8'});
  assert.equal(p.status,1);
  assert.doesNotMatch(p.stdout+p.stderr,/@|test|old[0-9]|loan[0-9]/i);
});

test('all 50 records and 168 private events verified, no dispatch and repeat is a no-op',async t=>{
  const f=fixture(),{sql,db}=database(t,f);
  const result=await applyBackfill(db,f);
  assert.equal(result.complete,true);
  assert.equal(result.archivedEvents,168);
  assert.equal(result.patches,0);
  assert.equal(sql.prepare('SELECT count(*) n FROM lord_outbox').get().n,0);
  await assert.rejects(applyBackfill(db,f));
  f.v2.revision=3;
  f.v2.bookings=sql.prepare('SELECT record FROM equipment_bookings').all().map(r=>JSON.parse(r.record));
  f.v2.archive=sql.prepare('SELECT * FROM lord_legacy_event_archive').all();
  assert.equal((await applyBackfill(db,f)).complete,true);
  assert.equal(sql.prepare('SELECT count(*) n FROM equipment_events').get().n,1);
  f.v2.archive[1].record+=' ';
  assert.equal(compare(f).ok,false);
});

test('extra rows, evidence drift, contradictory fields and incomplete backup block writes',async t=>{
  for(const mutate of [
    f=>f.v2.admins.pop(), f=>f.legacy.events.pop(), f=>f.v2.queuedBookingIds.push('late'),
    f=>f.v2.bookings[1].styluses=true, f=>f.v2.archive.push({id:'extra'}),
    f=>f.evidence.checkedAt=0, f=>f.evidence.directWritesBlocked=false,
    f=>{f.legacy.events[0][5]=f.backup.events[0][5]='{"secret":1}';},
  ]){
    const f=fixture(),{db,sql}=database(t,f);
    mutate(f);
    await assert.rejects(applyBackfill(db,f));
    assert.equal(sql.prepare('SELECT revision FROM equipment_version').get().revision,2);
  }
});

test('same revision data drift or a new queue job prevents all transaction writes',async t=>{
  for(const query of [
    "UPDATE equipment_bookings SET record='{}' WHERE id='loan1'",
    "INSERT INTO equipment_inventory VALUES('extra','{}')",
    "INSERT INTO lord_outbox VALUES('loan1','queued')",
    "UPDATE equipment_version SET revision=3",
  ]){
    const f=fixture(),{db,sql}=database(t,f);
    db.beforeWrite=()=>sql.exec(query);
    await assert.rejects(applyBackfill(db,f));
    assert.equal(sql.prepare('SELECT count(*) n FROM equipment_events').get().n,0);
    assert.equal(sql.prepare('SELECT count(*) n FROM lord_legacy_event_archive').get().n,0);
    assert.equal(sql.prepare("SELECT count(*) n FROM equipment_bookings WHERE json_extract(record,'$.deviceType') IS NOT NULL").get().n,0);
  }
});
