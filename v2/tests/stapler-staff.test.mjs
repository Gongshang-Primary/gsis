import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { emptyDay } from '../public/suite-roster-policy.js';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { setupOptions } from '../server/wa-settings.mjs';
import { setupContactsSource } from '../server/contacts-source.mjs';
import { stapler, applyStapler } from '../server/roster-stapler.mjs';

const date='2099-01-05', admin={email:'admin@gsps.edu.sg',role:'admin'};
const officer={email:'officer@gsps.edu.sg',role:'user'}, editor={email:'editor@gsps.edu.sg',role:'user'};
const stand={blank:true,standalone:true,name:'Trial'};
const person=name=>({name,id:'private_'+name,group:'EO',baseline:true,quota:'',available:''});
const lesson=(alias,id='lesson')=>({id,teachers:[alias],className:'4A',subject:'Art',periods:'1'});

function fixture(t,staff=[]) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(q,...args) {
    const rows=db.prepare(q).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  setupOptions(sql);
  db.exec('CREATE TABLE module_members(module TEXT,email TEXT,role TEXT); CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const day={...emptyDay(date),staff};
  const data={days:{[date]:day},runs:[],published:{},onDuty:{[date]:[officer.email]}};
  writeRoster(sql,data);
  const plan={appointments:[{id:'a',name:'Appointment'},{id:'b',name:'Ag. MKE'}],
    groups:[{id:'mk',short:'MK',name:'Kindergarten'}],memberships:{a:['mk']},
    teachers:['Alex','Cam','Drew','Fran','Mel','Pat','Sam','Inactive','Active','Tess','Other','Copy','Copy2','Third']
      .map((name,i)=>({id:'local_'+i,staffId:person(name).id,ttbName:name,status:'Deploy'}))};
  const teacher=name=>plan.teachers.find(p=>p.staffId===person(name).id);
  teacher('Mel').appointmentId='a';
  teacher('Pat').employmentIds='mk';
  teacher('Sam').appointmentId='b';
  teacher('Active').status='Active';
  teacher('Inactive').status='Inactive';
  teacher('Copy2').ttbName='Ｃｏｐｙ ';
  const profile=(name,values)=>sql.exec('INSERT OR REPLACE INTO contact_profiles VALUES(?,?)',person(name).id,JSON.stringify(values));
  profile('Cam',{mobile:'89999000'});
  profile('Drew',{mobile:'+65 8999 9000'});
  profile('Third',{directoryMk:'MK'});
  profile('Other',{contactsOverride:{edition:1,status:'Inactive'}});
  profile('Directory',{directoryName:'Outside directory',directoryStatus:'Active'});
  const publish=()=>sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(plan));
  publish();
  const call=(user,action,body={})=>stapler(sql,user,{date,action,...body},1);
  let version=0,token,reviewedStarts;
  const run=(action,fields={})=>{
    const result=call(officer,action,{version,token,revision:1,...fields});
    version=result.version;
    token=result.token || token;
    reviewedStarts=result.schoolPeriodStarts;
    return result;
  };
  const link=(name,extra)=>run('configure',{teacher:name,link:true,...extra});
  const apply=(extra={})=>applyStapler(sql,data,officer,{date,version,revision:1,token,reviewedStarts,...extra},1);
  return {call,run,link,apply,publish,profile,teacher,sql};
}

// Check the actual profile fields and both forms of the fixture number.
// Quotes also catch an isolated or masked prefix in nested JSON.
const contactEvidence=/mobile|directoryMk|contact_profiles|Outside directory|8999[ -]?9000|"8999["\\*•]/i;
test('the contact check detects copied values, masked prefixes and private keys',()=>{
  for (const value of ['89999000','+65 8999 9000','6589999000','8999','8999****',{mobile:''},{directoryMk:'MK'}]) {
    assert.match(JSON.stringify({value}),contactEvidence);
    assert.match(JSON.stringify({content:JSON.stringify({value})}),contactEvidence);
  }
});

test('Planning choices require published unique eligible staff and stay outside the saved plan',t=>{
  // Reproduce the CI lock expiry containing the first four phone digits.
  t.mock.method(Date,'now',()=>1798899875649);
  const f=fixture(t);
  const ready=f.call(officer,'read');
  assert.deepEqual(ready.staff.map(p=>p.name),['Alex','Fran','Tess']);
  assert.equal(ready.staffChoices,undefined);
  const start=f.run('acquire',stand);
  assert.equal(start.lock.expiresAt,1798899995649);
  assert.deepEqual(start.staffChoices,{edition:1,names:['Alex','Fran','Tess']});
  assert.doesNotMatch(JSON.stringify(start),/private_/);
  assert.doesNotMatch(JSON.stringify(start),contactEvidence);
  for (const name of ['Cam','Drew','Mel','Pat','Sam','Inactive','Active','Copy','Third','Other','Outside directory'])
    assert.throws(()=>f.link(name),/published Deploy/);
  const linked=f.link(' ＡＬＥＸ ',{edition:1});
  assert.equal(linked.staff[0].name,'Alex');
  assert.deepEqual(linked.staffChoices.names,['Fran','Tess']);
  assert.throws(()=>f.link('alex'),/already/);
  const {id}=f.call(editor,'request',{sponsor:officer.email}).requests[0];
  f.call(officer,'decide',{id,decision:'approve'});
  assert.equal(f.call(editor,'read').staffChoices,undefined);
  assert.equal(f.call(admin,'read').staffChoices,undefined);
  const saved=JSON.stringify(f.sql.exec('SELECT content FROM stapler_chunks'));
  assert.doesNotMatch(saved,/staffChoices|Tess/);
  assert.doesNotMatch(saved,contactEvidence);
});

test('Explicit guest conversion retains shared lessons, mats, cover and parked cards without a second row',t=>{
  const f=fixture(t);
  f.run('acquire',stand);
  const a=f.run('configure',{teacher:'Visiting artist'}).staff[0].id;
  const b=f.link('Fran').staff[1].id;
  const cards=[{...lesson(a),teachers:[a,b]}, {...lesson(b,'pit'),pit:true,coverFor:[a],periods:''},
    {...lesson(a,'mat'),className:'',subject:'Training',mat:'teacher',suspended:true,periods:'4'}];
  const draft=f.run('save',{lessons:cards});
  assert.throws(()=>f.link('Alex',{guestAlias:b,edition:1}),/guest/);
  assert.throws(()=>f.link('Alex',{guestAlias:'unknown',edition:1}),/guest/);
  assert.throws(()=>f.link('Fran',{guestAlias:a,edition:1}),/already/);
  assert.throws(()=>f.link('Alex',{guestAlias:a}),/Refresh/);
  const linked=f.link('Alex',{guestAlias:a,edition:1});
  assert.deepEqual(linked.staff,[{id:a,name:'Alex'},{id:b,name:'Fran'}]);
  assert.deepEqual(linked.lessons,draft.lessons);
  assert.deepEqual(f.run('preview',{targetVersion:draft.version}).previewSetup.staff,draft.staff);
  assert.equal(f.run('confirm').blocked,'');
  assert.deepEqual(f.apply().days[date].lessons[0].teachers,['private_Alex','private_Fran']);
});

test('A stale edition or newly duplicated contact cannot silently replace a guest',t=>{
  const f=fixture(t);
  f.run('acquire',stand);
  const guest=f.run('configure',{teacher:'Visitor'});
  const guestAlias=guest.staff[0].id;
  f.publish();
  assert.throws(()=>f.link('Alex',{edition:1,guestAlias}),/Refresh/);
  f.profile('Alex',{mobile:'89999000'});
  assert.throws(()=>f.link('Alex',{edition:2,guestAlias}),/published Deploy/);
  const current=f.run('read');
  assert.equal(current.version,guest.version);
  assert.deepEqual(current.staff,guest.staff);
  assert.ok(current.staffChoices.names.includes('Other'));
});

for (const present of [false,true]) test('New links are checked on review and Apply even if present on date = '+present,t=>{
  const f=fixture(t,present?[person('Alex')]:[]);
  f.run('acquire',stand);
  const a=f.link('Alex').staff[0].id;
  f.run('save',{lessons:[lesson(a)]});
  assert.equal(f.run('confirm').blocked,'');
  f.teacher('Alex').status='Inactive';
  f.publish();
  assert.match(f.run('read').blocked,/Alex.*Deploy/);
  assert.throws(f.apply,/Alex.*Deploy/);
  assert.equal(f.sql.exec('SELECT * FROM stapler_applied').length,0);
});

test('Current date records survive an unrelated later publication without extra staff authority',t=>{
  const f=fixture(t,[person('Alex')]);
  const start=f.run('acquire',{blank:true});
  f.run('save',{lessons:[lesson(start.staff[0].id)]});
  f.run('confirm');
  f.teacher('Alex').status='Inactive';
  f.publish();
  assert.equal(f.run('read').blocked,'');
  assert.deepEqual(f.apply().days[date].staff,[person('Alex')]);
});

test('Old additions can be distinguished from a frozen timetable using the original member map',t=>{
  const f=fixture(t,[person('Alex')]);
  f.run('acquire',stand);
  const {staff}=f.link('Alex');
  f.run('save',{lessons:[lesson(staff[0].id)]});
  f.run('confirm');
  // Before the link provenance field, the earlier version still proves the
  // selected teacher was added later, even if already listed on the date.
  f.sql.exec("UPDATE stapler_chunks SET content=json_remove(content,'$.members[0].fromDeploy') WHERE version>0");
  f.profile('Alex',{mobile:'89999000'});
  assert.match(f.run('read').blocked,/Alex.*Deploy/);
  assert.throws(f.apply,/Alex.*Deploy/);
});

test('Staff from an independent publication retain their eligibility check when copied',t=>{
  const f=fixture(t);
  const start=f.run('acquire',{blank:true});
  f.run('save',{lessons:[lesson(start.staff[0].id)]});
  const {version}=f.run('confirm');
  const other='2099-01-06';
  const copy=f.call(admin,'acquire',{date:other,copy:{date,version},revision:1,version:0});
  assert.notEqual(copy.staff[0].id,start.staff[0].id);
  f.teacher('Alex').appointmentId='a';
  f.publish();
  assert.match(f.call(admin,'read',{date:other}).blocked,/Alex.*Deploy/);
});

test('Do not add personal directory entries, row keys, duplicate names or a dated ad hoc entry as a teacher',t=>{
  const f=fixture(t,[{...person('Alex'),group:'Daily ad hoc'}, {...person('Fran'),id:'distinct'}]);
  delete f.teacher('Tess').staffId;
  f.publish();
  const setup=f.run('acquire',stand);
  assert.deepEqual(setup.staffChoices.names,['Other']);
  for (const name of ['Alex','Fran','Tess','Directory','ＣＯＰＹ']) assert.throws(()=>f.link(name),/published Deploy/);
});

test('Resolve stale validation on a changed contact without editing previous versions',t=>{
  const f=fixture(t);
  f.run('acquire',stand);
  const {staff}=f.link('Alex');
  const lessons=[lesson(staff[0].id)];
  f.run('save',{lessons});
  const saved=f.run('confirm');
  const chunks=()=>f.sql.exec('SELECT content FROM stapler_chunks').map(r=>r.content);
  const before=chunks();
  f.profile('Alex',{contactsOverride:{edition:1,status:'Inactive'}});
  assert.match(f.run('validate',{lessons}).blocked,/Alex.*Deploy/);
  assert.throws(f.apply,/Alex.*Deploy/);
  assert.deepEqual(chunks(),before);
  f.publish();
  assert.equal(f.run('read').confirmedVersion,saved.version);
  assert.equal(f.run('read').blocked,'');
  assert.deepEqual(f.apply().days[date].lessons[0].teachers,['private_Alex']);
});

test('An unavailable candidate directory cannot authorise a link or invalidate a frozen day',t=>{
  const f=fixture(t,[person('Fran')]);
  const start=f.run('acquire',{blank:true});
  f.sql.exec("INSERT INTO contact_profiles VALUES('broken','invalid')");
  assert.throws(()=>f.link('Alex'),{status:503});
  const draft=f.run('save',{lessons:[lesson(start.staff[0].id)]});
  assert.equal(draft.staffChoices,undefined);
  assert.equal(draft.blocked,'');
  assert.equal(f.run('confirm').blocked,'');
  assert.deepEqual(f.apply().days[date].staff,[person('Fran')]);
});

test('An unverified or stale identity cannot enter a reviewed guest lesson from an earlier edition',t=>{
  const f=fixture(t);
  f.run('acquire',stand);
  const guest=f.run('configure',{teacher:'Visitor'}).staff[0].id;
  f.run('save',{lessons:[lesson(guest)]});
  f.link('Fran',{guestAlias:guest,edition:1});
  f.run('confirm');
  f.sql.exec("INSERT INTO contact_profiles VALUES('broken','invalid')");
  assert.match(f.run('read').blocked,/verification is unavailable/);
  assert.throws(f.apply,{status:503});
  f.sql.exec("DELETE FROM contact_profiles WHERE staff='broken'");
  f.sql.exec('DELETE FROM publications');
  assert.match(f.run('read').blocked,/Fran.*Deploy/);
  assert.throws(f.apply,/Fran.*Deploy/);
});
function supported(t,patch={}) {
  const f=fixture(t);
  setupContactsSource(f.sql);
  const id=crypto.randomUUID();
  const profile={directoryId:crypto.randomUUID(),directoryName:'Support',directoryStatus:'Active',...patch};
  const update=(extra)=>f.sql.exec('INSERT OR REPLACE INTO contact_profiles VALUES(?,?)',id,JSON.stringify({...profile,...extra}));
  update({});
  const opened=f.run('acquire',stand);
  const {source,edition}=opened.contactChoices;
  const link=(extra={})=>f.link('Support',{contact:source,edition,...extra});
  return {...f,update,opened,link,id};
}

test('Contacts can fill a classless duty only after explicit manager review. No R, baseline or relief eligibility',t=>{
  const f=supported(t);
  const alias=f.run('configure',{teacher:'Guest'}).staff[0].id;
  const duty={...lesson(alias),className:'',subject:'Reception'};
  f.run('save',{lessons:[duty]});
  const linked=f.link({guestAlias:alias});
  assert.equal(linked.staff[0].id,alias);
  assert.equal(linked.lessons[0].teachers[0],alias);
  assert.ok(!JSON.stringify(linked).includes(f.id));
  const confirmed=f.run('confirm');
  assert.equal(confirmed.supportReview[0].duties[0].subject,'Reception');
  assert.throws(()=>f.apply(),/classless support/);
  const applied=f.apply({reviewedSupport:true}).days[date];
  const staff=applied.staff.find(p=>p.id===f.id);
  assert.equal(staff.contactSupport,true);
  assert.equal(staff.group,'Excluded');
  assert.equal(staff.baseline,false);
  assert.equal(staff.quota,'');
  assert.equal(staff.available,'');
});

for(const extra of [{className:'3P'},{className:'Reading',groupOnly:true}])
  test('Contacts support cannot teach '+extra.className,t=>{
    const f=supported(t);
    const teacher=f.link().staff[0].id;
    f.run('save',{lessons:[{...lesson(teacher),...extra}]});
    assert.match(f.run('confirm').blocked,/without a class/);
    assert.throws(()=>f.apply({reviewedSupport:true}),/without a class/);
  });

for (const patch of [{directoryEoLevel:'MK'},{directoryRole:'Teacher; Ag. MKE'},{directoryEmployment:'Regular, MK'}])
  test('Kindergarten exclusion at '+Object.keys(patch)[0],t=>{
    const f=supported(t,patch);
    assert.ok(!f.opened.contactChoices.people.some(p=>p.name==='Support'));
    assert.throws(()=>f.link(),/Contacts entry/);
  });

test('A stale Contacts choice and a later inactivation cannot be used for Apply',t=>{
  const f=supported(t);
  f.update({directoryStatus:'Inactive'});
  assert.throws(()=>f.link(),/Contacts entry/);
  const {contactChoices}=f.run('read');
  const alias=f.link({contact:contactChoices.source}).staff[0].id;
  f.run('save',{lessons:[{...lesson(alias),className:''}]});
  assert.match(f.run('confirm').blocked,/active Contacts/);
  assert.throws(()=>f.apply({reviewedSupport:true}),/active Contacts/);
});
function creating(t) {
  const f=supported(t);
  f.sql.exec('CREATE TABLE contact_receipts(id TEXT PRIMARY KEY,actor TEXT,action TEXT,at INTEGER,affected TEXT)');
  const {source:contact,edition}=f.opened.contactChoices;
  const initial={name:'Trial Helper',mobile:'+65 8111 1111',modifier:'SRE',requestId:crypto.randomUUID()};
  return {...f,create:(changes={},extra={})=>f.run('configure',{
    contact,edition,provisional:{...initial,...changes},...extra
  })};
}

test('Creating a contact saves one permanent inactive profile and one private dated link, even on retry',t=>{
  const f=creating(t);
  const first=f.create();
  const retry=f.create({},{version:0});
  assert.equal(first.version,1);
  assert.equal(retry.version,1);
  assert.deepEqual(first.staff,retry.staff);
  assert.equal(first.staff.length,1);
  const [row]=f.sql.exec("SELECT data FROM contact_profiles WHERE json_extract(data,'$.directoryBasicName')='Trial Helper'");
  const p=JSON.parse(row.data);
  assert.equal(p.mobile,'81111111');
  assert.equal(p.directoryStatus,'Inactive');
  assert.equal(p.directoryEmployment,'SRE');
  for(const state of [first,retry,f.run('read'),f.sql.exec('SELECT * FROM contact_receipts')])
    assert.doesNotMatch(JSON.stringify(state),/8111/);
  f.run('save',{lessons:[{...lesson(first.staff[0].id),className:''}]});
  assert.match(f.run('confirm').blocked,/active Contacts/);
  assert.throws(()=>f.apply({reviewedSupport:true}),/active Contacts/);
});

for (const patch of [{name:' Ｓｕｐｐｏｒｔ '},{mobile:'0065 8999 9000'},{mobile:'61234567'},
  {modifier:'Acting MK'},{name:'Bad@example.edu.sg'},{requestId:'missing'}])
  test('Provisional checks before writing · '+Object.values(patch)[0],t=>{
    const f=creating(t);
    assert.throws(()=>f.create({...patch,confirmDistinct:true}));
    assert.equal(f.run('read').version,0);
    assert.equal(f.sql.exec('SELECT * FROM contact_receipts').length,0);
  });

test('Check similar names again after edits and keep exact duplicates blocked',t=>{
  const f=creating(t);
  assert.throws(()=>f.create({name:'Support (Music)'}),/similar/i);
  assert.equal(f.create({name:'Support (Music)',confirmDistinct:true}).staff.length,1);
});

test('A changed directory or lost lease prevents provisional creation',t=>{
  const f=creating(t);
  assert.throws(()=>f.create({},{token:crypto.randomUUID()}));
  f.update({mobile:'81111111'});
  assert.throws(()=>f.create(),/Refresh/);
  assert.equal(f.sql.exec('SELECT * FROM contact_receipts').length,0);
});
for (const old of ['Trial Helper (SRE)','Guest artist']) test('A new inactive Contact keeps the reviewed guest alias · '+old,t=>{
  const f=creating(t);
  const guestAlias=f.run('configure',{teacher:old}).staff[0].id;
  const lessons=[{...lesson(guestAlias),className:''}];
  const draft=f.run('save',{lessons});
  assert.throws(()=>f.create({guestAlias}),/Open Create/);
  assert.throws(()=>f.create({},{guestAlias:'unverified'}));
  const linked=f.create({},{guestAlias});
  assert.deepEqual(linked.staff,[{id:guestAlias,name:'Trial Helper (SRE)'}]);
  assert.deepEqual(linked.lessons,draft.lessons);
  const replay=f.create({},{guestAlias,version:draft.version});
  assert.equal(replay.version,linked.version);
  assert.throws(()=>f.create({},{version:draft.version}),/already been used/);
  assert.throws(()=>f.create({},{guestAlias:crypto.randomUUID(),version:draft.version}),/already been used/);
  assert.equal(f.sql.exec('SELECT * FROM contact_receipts').length,1);
  assert.match(f.run('confirm').blocked,/active Contacts/);
  assert.throws(()=>f.apply({reviewedSupport:true}),/active Contacts/);
});
