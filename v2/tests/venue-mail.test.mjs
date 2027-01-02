import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { generateKeyPair, SignJWT } from 'jose';
import { changeNotices, setupDispatch } from '../server/wa.mjs';
import { venueMailConnected, venueMailRequest } from '../server/venue-mail.mjs';
import { validate } from '../server/suite-venues.mjs';

const {privateKey, publicKey} = await generateKeyPair('RS256');
const url = 'https://gsis.gsps.edu.sg/v2/venue-mail';
const audience = 'fixture.apps.googleusercontent.com', sender = 'fixture@gsps.edu.sg';
const env = {VENUE_MAIL_EMAIL:sender, VENUE_MAIL_ENABLED:'true', VENUE_MAIL_AUDIENCE:audience};
const owner = 'assigned@gsps.edu.sg';
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = {exec:(query,...args)=>db.prepare(query).all(...args)};
  setupDispatch(sql);
  sql.exec('CREATE TABLE contact_profiles(staff TEXT,data TEXT)');
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE suite_documents(module TEXT, data TEXT)');
  sql.exec('CREATE TABLE module_members(module TEXT, email TEXT, role TEXT)');
  const data = {
    rooms:[{id:'lab', unit:'Lab', special:true, owners:[owner,'revoked@gsps.edu.sg']}],
    bookings:[{id:'first',room:'lab',date:'2099-01-01',from:'08:00',to:'08:30',status:'Pending',
      owner:'holder@gsps.edu.sg',kind:'Booking',purpose:'private'}]
  };
  for (const [email,role] of [[owner,'power'],['other@gsps.edu.sg','power'],['admin@gsps.edu.sg','admin']])
    sql.exec("INSERT INTO module_members VALUES('venues',?,?)",email,role);
  sql.exec("INSERT INTO suite_documents VALUES('venues',?)",JSON.stringify(data));
  function save(revision=1,config=env) {
    changeNotices(sql,'venues',data,{},owner,revision,Date.now(),config);
    sql.exec('UPDATE suite_documents SET data=?',JSON.stringify(data));
  }
  const school = {sql,env:{...env},v2Workspace:true,ctx:{storage:{transactionSync(fn){
    db.exec('BEGIN');
    try {const result=fn(); db.exec('COMMIT');return result;}
    catch(e){db.exec('ROLLBACK');throw e;}
  }}}};
  async function request(body={op:'claim'},claims={}) {
    const token=await new SignJWT({email:sender,email_verified:true,hd:'gsps.edu.sg',...claims})
      .setProtectedHeader({alg:'RS256'}).setIssuedAt().setExpirationTime('5m').setSubject('test')
      .setIssuer('https://accounts.google.com').setAudience(audience).sign(privateKey);
    return venueMailRequest(school,new Request(url,{method:'POST',headers:{
      Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)}),publicKey);
  }
  const claim = async()=>{const r=await request();assert.equal(r.status,200);return (await r.json()).job;};
  return {sql,school,save,data,request,claim};
}

test('Venue mail stays off without a dedicated sender and independent project',async t=>{
  const {request,save,claim,school}=fixture(t);
  for(const config of [{VENUE_MAIL_ENABLED:'false'},{VENUE_MAIL_EMAIL:'someone@example.com'},
    {ROSTER_MAIL_AUDIENCE:audience},{LORD_SCRIPT_AUDIENCE:audience},{GOOGLE_CLIENT_ID:audience}])
    assert.equal(venueMailConnected({...env,...config}),false);
  save(1,{});
  assert.equal(await claim(),null);
  assert.equal((await request(undefined,{email:'other@gsps.edu.sg'})).status,403);
  assert.equal((await request({op:'claim',to:owner})).status,400);
  school.env.VENUE_MAIL_ENABLED='false';
  assert.equal((await request()).status,404);
});

test('Pending special room email requires no WhatsApp number and has one claim and receipt',async t=>{
  const {save,claim,request}=fixture(t);
  save();save();
  const job=await claim();
  assert.equal(job.to,owner);
  assert.equal(job.text,`A staff member wishes to book a venue requiring your approval:
Venue: Lab
Date (Day): 1 Jan 2099 (Thu)
Time: From P2 08:00 to P2 08:30

Sign into GSiS Venue to review this booking.
https://gsis.gsps.edu.sg/v2/venues/?booking=first`);
  assert.doesNotMatch(JSON.stringify(job),/private|holder@|revoked@|other@|admin@/);
  assert.equal(await claim(),null);
  const receipt={op:'ack',id:job.id,status:'accepted'};
  assert.equal((await request(receipt)).status,200);
  assert.equal((await request(receipt)).status,200);
  assert.equal((await request({...receipt,status:'blocked'})).status,409);
  save();
  assert.equal(await claim(),null);
});
test('Each assigned owner receives one fresh claim, without retaining a private purpose',async t=>{
  const {save,claim,sql,data}=fixture(t);
  data.rooms[0].owners.push('other@gsps.edu.sg');
  save();
  data.bookings[0].purpose='private correction';
  save(2);
  assert.doesNotMatch(JSON.stringify(sql.exec('SELECT * FROM venue_mail')),/private|holder@/);
  assert.deepEqual([(await claim()).to,(await claim()).to].sort(),[owner,'other@gsps.edu.sg'].sort());
  assert.equal(await claim(),null);
});

test('A pending approval still goes to its owner after a switch to notify mode',async t=>{
  const {save,claim,sql,data}=fixture(t);
  save();
  Object.assign(data.rooms[0],{special:false,restricted:false});
  sql.exec('UPDATE suite_documents SET data=?',JSON.stringify(data));
  assert.equal((await claim()).to,owner);
  assert.equal(await claim(),null);
});

for(const change of ['assignment','membership','approved','expired','superseded']) {
  test('Venue email skips stale approval after change to '+change,async t=>{
    const {save,claim,sql,data}=fixture(t);
    save();
    if(change==='assignment')data.rooms[0].owners=[];
    if(change==='membership')sql.exec('DELETE FROM module_members WHERE email=?',owner);
    if(change==='approved')data.bookings[0].status='Confirmed';
    if(change==='expired')sql.exec('UPDATE venue_mail SET expires=0');
    if(change==='superseded')data.bookings[0].room='elsewhere';
    sql.exec('UPDATE suite_documents SET data=?',JSON.stringify(data));
    assert.equal(await claim(),null);
  });
}

test('Venue mail resolves a unique current requester without a mobile and drops ambiguous names',async t=>{
  const {save,claim,sql}=fixture(t);
  save();
  const profile=JSON.stringify({email:'holder@gsps.edu.sg',directoryName:'Alex'});
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','one',profile);
  assert.match((await claim()).text,/^Alex wishes to book/);
  save(2);
  sql.exec('INSERT INTO contact_profiles VALUES(?,?)','two',profile);
  assert.match((await claim()).text,/^A staff member wishes to book/);
});

for (const retain of [true,false]) {
  test('Pending room owner changes preserve only current approval claims, retain original = '+retain, async t=>{
    const {save,claim,sql,data}=fixture(t);
    save();
    const previous=structuredClone(data);
    const replacement='other@gsps.edu.sg';
    data.rooms[0].owners=retain ? [owner,replacement] : [replacement];
    changeNotices(sql,'venues',data,previous,owner,2,Date.now(),env);
    sql.exec('UPDATE suite_documents SET data=?',JSON.stringify(data));
    assert.deepEqual(sql.exec('SELECT recipient FROM venue_mail WHERE revision=2').map(r=>r.recipient),[replacement]);
    const recipients=[];
    for(let job=await claim();job;job=await claim()) recipients.push(job.to);
    assert.deepEqual(recipients.sort(),data.rooms[0].owners.slice().sort());
  });
}

for (const source of ['baseline','suspended']) for (const restored of [false,true]) {
  test('A ' + (restored?'restored':'retired') + ' room retains its queued ' + source + ' cancellation email exactly once', async t => {
    const {claim,sql,data}=fixture(t);
    const b=data.bookings[0];
    Object.assign(b,{id:crypto.randomUUID(),status:'Confirmed'});
    Object.assign(data.rooms[0],{name:'Science room',enabled:false});
    const previous=structuredClone(data);
    Object.assign(b,{status:'Cancelled',timetableConflict:source});
    changeNotices(sql,'venues',data,previous,owner,2,Date.now(),env);
    const next={rooms:[],bookings:structuredClone(data.bookings)};
    validate(next,data,{role:'admin'});
    changeNotices(sql,'venues',next,data,owner,3,Date.now(),env);
    if (restored) next.rooms=[{...data.rooms[0],name:'New room'}];
    sql.exec('UPDATE suite_documents SET data=?',JSON.stringify(next));
    const job=await claim();
    assert.equal(job?.to,b.owner);
    assert.ok(job.text.includes('the ' + source + ' timetable requires the room'));
    assert.match(job.text,/Venue: Lab · Science room/);
    assert.doesNotMatch(job.text,/private/);
    assert.equal(await claim(),null);
  });
}

for (const scenario of ['baseline','suspended','manual','pending','reinstated','recipient','reason','expired','outside school']) {
  test('Only current automatic cancellations email the holder once without WhatsApp: '+scenario,async t=>{
    const {claim,sql,data}=fixture(t);
    const b=data.bookings[0];
    if (scenario==='outside school') b.owner='outside@example.com';
    if (scenario!=='pending') b.status='Confirmed';
    const previous=structuredClone(data);
    b.status='Cancelled';
    if (scenario!=='manual') b.timetableConflict=scenario==='suspended'?'suspended':'baseline';
    for(let i=0;i<2;i++) changeNotices(sql,'venues',data,previous,owner,2,Date.now(),env);
    if (scenario==='reinstated') b.status='Confirmed';
    if (scenario==='recipient') b.owner='other@gsps.edu.sg';
    if (scenario==='reason') b.timetableConflict='suspended';
    if (scenario==='expired') sql.exec('UPDATE venue_mail SET expires=0');
    sql.exec('UPDATE suite_documents SET data=?',JSON.stringify(data));
    if (['baseline','suspended'].includes(scenario)) {
      const job=await claim();
      assert.equal(job.to,b.owner);
      assert.equal(job.text,`Your venue booking was cancelled because the ${scenario} timetable requires the room.
Venue: Lab
Date (Day): 1 Jan 2099 (Thu)
Time: From P2 08:00 to P2 08:30

Sign into GSiS Venue to review this booking.
https://gsis.gsps.edu.sg/v2/venues/?booking=first`);
    }
    assert.equal(await claim(),null);
  });
}
const receipts={...env,VENUE_MAIL_RECEIPTS:'true'};
function bookingFixture(t) {
  const f=fixture(t);
  Object.assign(f.school.env,receipts);
  const [b]=f.data.bookings, [room]=f.data.rooms;
  Object.assign(b,{status:'Confirmed',from:'17:00',to:'18:30'});
  Object.assign(room,{special:false,restricted:false,owners:[]});
  const staff=(id,email,directoryStatus='Active')=>f.sql.exec(
    'INSERT INTO contact_profiles VALUES(?,?)',id,JSON.stringify({email,directoryStatus,directoryName:id}));
  const update=(revision,previous={})=>{
    changeNotices(f.sql,'venues',f.data,previous,owner,revision,Date.now(),f.school.env);
    f.sql.exec('UPDATE suite_documents SET data=?',JSON.stringify(f.data));
    return structuredClone(f.data);
  };
  return {...f,b,room,staff,update};
}

test('An explicit confirmation outside school hours has one private receipt with no mobile',async t=>{
  const {b,update,claim,staff,request,sql}=bookingFixture(t);
  staff('Casey',b.owner);
  const prev=update(1);
  update(1);
  update(2,prev);
  const job=await claim();
  assert.equal(job?.to,b.owner);
  assert.match(job.text,/^Your venue booking is confirmed\./);
  assert.match(job.text,/Lab\nDate \(Day\): 1 Jan 2099 \(Thu\)\nTime: From .*17:00 to .*18:30/);
  assert.match(job.text,/venues\/\?booking=first$/);
  assert.doesNotMatch(JSON.stringify(job),/Casey|private/);
  assert.equal((await request({op:'ack',id:job.id,status:'uncertain'})).status,200);
  update(1);
  assert.equal(await claim(),null);
  assert.deepEqual(sql.exec('SELECT status FROM venue_mail').map(r=>r.status),['uncertain']);
});

for(const scenario of ['missing','inactive','duplicate','external','invalid','changed staff','disabled','expired']) {
  test('Receipt checks the active Contacts identity and delivery switch twice: '+scenario,async t=>{
    const {school,b,staff,claim,update,sql}=bookingFixture(t);
    if(scenario==='external') b.owner='somewhere@example.com';
    if(scenario==='invalid') b.owner='wrong..address@gsps.edu.sg';
    if(scenario!=='missing') staff('Casey',b.owner,scenario==='inactive'?'Inactive':'Active');
    if(scenario==='duplicate') staff('Other',b.owner);
    update(1);
    if(scenario==='changed staff') sql.exec("UPDATE contact_profiles SET staff='Other'");
    if(scenario==='disabled') school.env.VENUE_MAIL_RECEIPTS='false';
    if(scenario==='expired') sql.exec('UPDATE venue_mail SET expires=0');
    assert.equal(await claim(),null);
    const [job]=sql.exec('SELECT status,snapshot FROM venue_mail');
    assert.equal(job.status,['changed staff','disabled'].includes(scenario)?'cancelled':
      scenario==='expired'?'expired':'blocked');
    assert.equal(job.snapshot,null);
  });
}

test('Notify mode emails assigned owners once and removes a revoked owner before sending',async t=>{
  const {room,b,staff,claim,update,sql}=bookingFixture(t);
  staff('Casey',b.owner);
  staff('Robin',owner);
  staff('Lee','other@gsps.edu.sg');
  room.owners=[owner,b.owner,'other@gsps.edu.sg'];
  update(1);
  sql.exec("DELETE FROM module_members WHERE email='other@gsps.edu.sg'");
  const jobs=[await claim(),await claim()];
  assert.deepEqual(jobs.map(j=>j?.to),[b.owner,owner]);
  assert.match(jobs[1].text,/^Casey has a confirmed venue booking\./);
  assert.doesNotMatch(jobs[1].text,/private|holder@|approval/);
  assert.equal(await claim(),null);
});

test('Approval to confirmed only sends the new confirmation to the holder',async t=>{
  const {room,b,staff,claim,update}=bookingFixture(t);
  staff('Casey',b.owner);
  staff('Robin',owner);
  room.owners=[owner];
  b.status='Pending';
  const prev=update(1);
  b.status='Confirmed';
  update(2,prev);
  assert.equal((await claim())?.to,b.owner);
  assert.equal(await claim(),null);
});

for(const source of ['manual','baseline','suspended']) {
  test('Cancellation supersedes only the changed occurrence, verifying the same Contacts account: '+source,async t=>{
    const {b,data,update,staff,claim}=bookingFixture(t);
    staff('Casey',b.owner);
    b.series='weekly';
    data.bookings.push({...b,id:'second',date:'2099-01-08'});
    const before=update(1);
    b.to='19:00';
    const amended=update(2,before);
    b.status='Cancelled';
    if(source!=='manual') b.timetableConflict=source;
    update(3,amended);
    update(3,amended);
    const second=await claim(), cancelled=await claim();
    assert.match(second?.text,/booking=second$/);
    assert.equal(cancelled?.to,b.owner);
    assert.match(cancelled.text,/^Your venue booking was cancelled/);
    assert.ok(cancelled.text.includes('19:00'));
    if(source!=='manual') assert.ok(cancelled.text.includes(source));
    assert.equal(await claim(),null);
  });
}

test('A timetable cancellation never bypasses Contacts in receipt mode',async t=>{
  const {data,b,claim,update}=bookingFixture(t);
  const prev=structuredClone(data);
  Object.assign(b,{status:'Cancelled',timetableConflict:'suspended'});
  update(2,prev);
  assert.equal(await claim(),null);
});

test('Ordinary timetable occupancy and declined requests never confirm, pending withdrawals use specific wording',async t=>{
  const {b,data,staff,claim,update}=bookingFixture(t);
  staff('Casey',b.owner);
  b.kind='Lesson';
  data.bookings.push({...b,id:'other',kind:'Booking',status:'Pending'},
    {...b,id:'declined',kind:'Booking',status:'Pending'});
  const prev=update(1);
  data.bookings[1].status='Cancelled';
  data.bookings[2].status='Declined';
  update(2,prev);
  const job=await claim();
  assert.match(job.text,/^Your venue booking request was withdrawn\./);
  assert.match(job.text,/booking=other$/);
  assert.equal(await claim(),null);
});
test('Health distinguishes outstanding work, uncertain attempts and provider acceptance without recipient data',async t=>{
  const {venueMailHealth}=await import('../server/venue-mail.mjs');
  const {b,staff,claim,update,sql,request}=bookingFixture(t);
  assert.deepEqual(venueMailHealth(sql,{}),{enabled:false,receipts:false,counts:{}});
  staff('Casey',b.owner);
  const prev=update(1);
  const waiting=venueMailHealth(sql,receipts);
  assert.equal(waiting.receipts,true);
  assert.equal(waiting.lastPoll,undefined);
  assert.ok(waiting.oldest>0);
  assert.deepEqual(waiting.counts,{queued:1});
  const first=await claim();
  assert.equal((await request({op:'ack',id:first.id,status:'accepted'})).status,200);
  b.to='19:30';
  update(2,prev);
  const second=await claim();
  const fresh=venueMailHealth(sql,receipts);
  assert.ok(fresh.lastPoll>0);
  assert.deepEqual(fresh.counts,{accepted:1,claimed:1});
  const late=venueMailHealth(sql,receipts,fresh.lastPoll+600001);
  assert.deepEqual(late.counts,{accepted:1,uncertain:1});
  assert.equal(venueMailHealth(sql,{...receipts,VENUE_MAIL_EMAIL:'new@gsps.edu.sg'}).lastPoll,undefined);
  assert.doesNotMatch(JSON.stringify(late),/Casey|@|private|first|Lab/);
  assert.ok(!JSON.stringify(late).includes(second.id));
});

test('Retiring the venue retains only the cancelled occurrence label, even after a new room uses the unit',async t=>{
  const {b,data,staff,room,claim,update}=bookingFixture(t);
  staff('Casey',b.owner);
  Object.assign(b,{id:crypto.randomUUID()});
  Object.assign(room,{name:'Science room',enabled:false});
  const prev=structuredClone(data);
  b.status='Cancelled';
  const old=update(2,prev);
  data.rooms=[];
  validate(data,old,{role:'admin'});
  data.rooms.push({...room,name:'Different room'});
  update(3,old);
  const job=await claim();
  assert.equal(job?.to,b.owner);
  assert.match(job.text,/Venue: Lab · Science room/);
  assert.doesNotMatch(job.text,/Different room|private/);
  assert.equal(await claim(),null);
});
for (const mode of ['both','rejected template','blocked mail','uncertain mail']) {
  test('One confirmation, independent channel results and no repeat: '+mode,async t=>{
    const {dispatch,whatsapp}=await import('../server/wa.mjs');
    const {venueTemplate}=await import('../server/wa-catalog.mjs');
    const {school,sql,b,update,claim,request}=bookingFixture(t);
    const admin={email:'admin@gsps.edu.sg',role:'admin'};
    school.suite={role:()=>admin.role};
    school.scheduleExpiry=async()=>{};
    school.env.WHATSAPP_ACCESS_TOKEN='fixture';
    await whatsapp(school,admin,{operation:'configure',expectedActor:admin.email,enabled:true},
      ()=>assert.fail('Unexpected provider call'));
    const status=mode==='rejected template'?'REJECTED':'APPROVED';
    sql.exec('UPDATE wa_settings SET catalog=? WHERE id=1',JSON.stringify([{...venueTemplate,status}]));
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)','stable',
      JSON.stringify({email:b.owner,directoryName:'Alex',mobile:'80000000'}));
    update(1);
    const mail=await claim();
    const outcome=mode==='blocked mail'?'blocked':mode==='uncertain mail'?'uncertain':'accepted';
    assert.equal((await request({op:'ack',id:mail.id,status:outcome})).status,200);
    const sent=[];
    const deliver=async(_,options)=>{
      sent.push(JSON.parse(options.body));
      return Response.json({messages:[{id:'fixture'}]});
    };
    await dispatch(school,deliver);
    update(1);
    await dispatch(school,deliver);
    assert.equal(await claim(),null);
    assert.equal(sent.length,status==='APPROVED'?1:0);
    if(sent.length) {
      assert.equal(sent[0].to,'6580000000');
      assert.match(JSON.stringify(sent),/17:00 to 18:30/);
      assert.doesNotMatch(JSON.stringify(sent),/private/);
    }
    assert.deepEqual(sql.exec('SELECT status FROM venue_mail').map(r=>r.status),[outcome]);
    assert.deepEqual(sql.exec("SELECT status FROM wa_jobs WHERE name IN ('venue_booking',?)",venueTemplate.name).map(r=>r.status),
      [status==='APPROVED'?'accepted':'blocked']);
  });
}
