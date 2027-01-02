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
