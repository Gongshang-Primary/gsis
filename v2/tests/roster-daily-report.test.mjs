import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { captureDailyReport, dailyReport } from '../server/roster-daily-report.mjs';
import { claimDailyMail, acknowledgeDailyMail } from '../server/roster-daily-report.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { Suite } from '../server/suite.mjs';
import { emailDraft } from '../public/roster-daily-report.js';
import { display, emptyDay } from '../public/suite-roster-policy.js';

const date = '2099-01-05', tomorrow = '2099-01-06';
const now = Date.parse(date+'T08:00:00+08:00');
const person=(id,role='user')=>({role,email:id+'@gsps.edu.sg'});
const admin=person('admin','admin'), duty=person('officer'), power=person('power','power');
const initial=()=>({onDuty:{[date]:[duty.email],[tomorrow]:[power.email]},published:{},archive:[],days:{},
  absenceCalendar:[{date,email:'confidential@gsps.edu.sg',typeLabel:'SECRET REASON'}]});
const recipient = {id:'one',email:'one@gsps.edu.sg'};
const settings = {subject:'Cover summary',time:'07:45',recipients:[recipient]};
function publish(before,visible=true,name='Absent A',d=date) {
  const day = {date:d,staff:[{id:'B',name:'Relief B',group:'Daily ad hoc'},
    {id:'private',name:'Private teacher',mobile:'90000001'}],absences:[{typeId:'lse',note:'Private reason'}]};
  const rows=[
    {id:'a',absent:name,period:4,cover:'Relief B',coverStaffId:'B',subject:'Private details',charge:0},
    {id:'b',absent:name,period:2,cover:'Relief B',coverStaffId:'B'},
    {id:'c',absent:name,period:3,origin:'No relief'},
    {id:'d',absent:name,period:6,origin:'Unfilled'},
    {id:'e',absent:name,period:6,origin:'Unfilled'},
  ];
  const record = {date:d,id:crypto.randomUUID(),rows,at:new Date(now).toISOString()};
  return {...before,archive:[...before.archive,record],days:{...before.days,[d]:day},
    visibility:{...before.visibility,[d]:visible},published:{...before.published,[d]:rows}};
}
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = {exec(query,...args) {
    const rows=db.prepare(query).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite = new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  function profile(id,email,extra={}) {
    sql.exec('INSERT OR REPLACE INTO contact_profiles VALUES(?,?)',id,
      JSON.stringify({email,directoryName:'Officer '+id,mobile:'90000001',...extra}));
  }
  profile('one',recipient.email);
  profile('two','two@gsps.edu.sg');
  profile('inactive','inactive@gsps.edu.sg',{directoryStatus:'Inactive'});
  profile('duplicate','dup@gsps.edu.sg');
  profile('another','DUP@gsps.edu.sg');
  profile('external','external@other.edu.sg');
  writeRoster(sql,initial());
  const revision=7;
  function call(actor,action='read',extra={},at=now) {
    return dailyReport(sql,actor,{expectedActor:actor.email,date,action,revision,...extra},revision,at);
  }
  function save(actor=duty,overrides={}) {
    return call(actor,'save',{settings,scope:'date',version:'initial',...overrides});
  }
  function update(next=publish(initial()),at=now) {
    const before = readRoster(sql);
    captureDailyReport(sql,before,next,admin,at);
    writeRoster(sql,next);
    return next;
  }
  const prepare=(reviewed,format='email',extra={},at=now)=>call(duty,'prepare',{reviewed,format,...extra},at);
  return {db,sql,suite,call,save,update,profile,prepare};
}

test('Only admin or current dated duty can view, edit or prepare a report. Defaults are admin only',t=>{
  const {sql,call,save}=fixture(t);
  for (const actor of [power,person('reader'),{...duty,role:'guest'}])
    for (const action of ['read','save','prepare','inherit'])
      assert.throws(()=>call(actor,action),{status:403});
  assert.throws(()=>call(duty,'read',{date:tomorrow}),{status:403});
  assert.equal(call(power,'read',{date:tomorrow}).school,undefined);
  assert.throws(()=>call(admin,'read',{date:'2099-02-30'}),{status:400});
  assert.throws(()=>call(admin,'read',{expectedActor:duty.email}),{status:403});
  assert.throws(()=>save(duty,{scope:'school'}),{status:403});
  const school = save(admin,{scope:'school'});
  assert.equal(school.custom,false);
  assert.deepEqual(call(duty).settings,school.settings);
  const custom = save(duty,{version:school.settings.version,settings:{...settings,subject:'For today'}});
  assert.equal(custom.custom,true);
  assert.equal(call(admin,'read',{date:tomorrow}).settings.subject,settings.subject);
  assert.throws(()=>call(duty,'inherit',{scope:'date',version:custom.settings.version,defaultsVersion:'old'}),{status:409});
  const inherited=call(duty,'inherit',{scope:'date',version:custom.settings.version,defaultsVersion:custom.defaultsVersion});
  assert.equal(inherited.custom,false);
  assert.equal(inherited.settings.subject,settings.subject);
  writeRoster(sql,{...initial(),onDuty:{}});
  assert.throws(()=>call(duty),{status:403});
});

test('Recipients come from active, unambiguous school contacts. Reject stale settings and header injection',t=>{
  const {call,save} = fixture(t);
  const state=call(duty);
  assert.deepEqual(state.contacts.map(p=>p.id),['one','two']);
  assert.doesNotMatch(JSON.stringify(state),/mobile|90000001|@other|SECRET|confidential/);
  for (const patch of [{subject:'   '},{subject:'A\r\nBcc: injected'}, {subject:'a'.repeat(181)},
    {time:'24:00'},{time:'07:66'},{recipients:[recipient,recipient]},
    {recipients:[{...recipient,email:'other@gsps.edu.sg'}]},
    {recipients:[{id:'inactive',email:'inactive@gsps.edu.sg'}]},
    {recipients:[{id:'external',email:'external@other.edu.sg'}]}])
    assert.throws(()=>save(duty,{settings:{...settings,...patch}}));
  assert.throws(()=>save(duty,{revision:6}),{status:409});
  const result=save();
  assert.equal(result.settings.time,'07:45');
  assert.equal(result.deliveryConnected,false);
  assert.throws(()=>save(),{status:409});
  assert.equal(call(duty).settings.version,result.settings.version);
});

test('Only the first visible publication is captured. Hidden history and later drafts never replace it',t=>{
  const {update,call,save,prepare}=fixture(t);
  const hidden = update(publish(initial(),false,'Hidden teacher'));
  assert.equal(call(admin).snapshot,null);
  const actual = update(publish(hidden,true));
  const first = save();
  const {snapshot}=first;
  assert.equal(snapshot.publication,actual.archive.at(-1).id);
  assert.deepEqual(snapshot.health,{covered:2,open:2,skipped:1});
  assert.deepEqual(snapshot.absences,[{name:'Absent A',periods:[2,3,4,6]}]);
  assert.deepEqual(snapshot.relief,[{name:'Relief B',periods:[2,4],load:1,adhoc:true}]);
  assert.doesNotMatch(JSON.stringify(snapshot),/Hidden|Private|confidential|SECRET|typeId|90000001|@|lse/);
  const updated=update(publish(actual,true,'Replacement teacher'));
  assert.deepEqual(call(admin).snapshot,snapshot);
  assert.throws(()=>prepare(first.preview),{status:409});
  const current=call(duty);
  assert.equal(current.preview.original,snapshot.publication);
  assert.notEqual(current.preview.latest,snapshot.publication);
  update({...updated,visibility:{[date]:false}});
  assert.equal(call(admin).preview,null);
  assert.throws(()=>prepare(current.preview),{status:409});
  update(updated);
  assert.deepEqual(call(admin).snapshot,snapshot);
});

test('Revealing a hidden publication uses its saved names and load. No reconstruction of older history',t=>{
  const {sql,update,call}=fixture(t);
  const hidden=update(publish(initial(),false));
  hidden.days[date].staff[0].name='Private draft';
  update({...hidden,visibility:{[date]:true}});
  assert.equal(call(admin).snapshot.relief[0].adhoc,true);
  const old=publish(readRoster(sql),true,'Legacy teacher',tomorrow);
  writeRoster(sql,old);
  update(publish(old,true,'Latest teacher',tomorrow));
  assert.equal(call(admin,'read',{date:tomorrow}).snapshot,null);
});

test('The reviewed draft is checked against changed contacts, current visibility, version and exact preview',t=>{
  const {update,save,call,prepare,profile,sql}=fixture(t);
  update();
  const original=save();
  for (const patch of [{text:'replacement'},{subject:'different'},{recipients:[]},{original:'bad'}])
    assert.throws(()=>prepare({...original.preview,...patch}),{status:409});
  assert.throws(()=>prepare(original.preview,'email',{revision:8}),{status:409});
  assert.throws(()=>prepare(original.preview,'send'),{status:409});
  profile('one','changed@gsps.edu.sg');
  assert.throws(()=>prepare(original.preview),{status:409});
  const stale=call(duty);
  assert.equal(stale.settings.recipients[0].unavailable,true);
  assert.throws(()=>prepare(stale.preview),{status:409});
  assert.deepEqual(prepare(stale.preview,'text').bcc,[]);
  profile('one',recipient.email);
  const draft=prepare(original.preview);
  assert.deepEqual(draft.bcc,[recipient.email]);
  assert.match(draft.text,/Relief B \| P2, P4 \| 1 R/);
  assert.doesNotMatch(draft.text,/Private|SECRET|@|90000001/);
  assert.equal(call(duty).history[0].action,'Prepared email draft');
  assert.equal(sql.exec('SELECT count(*) AS n FROM wa_jobs')[0].n,0);
  const saved=save(duty,{version:original.settings.version,settings:{...settings,recipients:[]}});
  assert.throws(()=>prepare(original.preview),{status:409});
  assert.throws(()=>prepare(saved.preview),{status:409});
});

test('Downloads use the Singapore day boundary and archived dates are never backfilled',t=>{
  const {call,save,update,prepare}=fixture(t);
  const midnight = Date.parse('2099-01-04T16:00:00Z');
  const first=update(publish(initial()),midnight-1);
  const saved = save();
  assert.equal(call(duty,'read',{},midnight-1).canPrepare,false);
  assert.throws(()=>prepare(saved.preview,'email',{},midnight-1),{status:409});
  assert.deepEqual(prepare(saved.preview,'email',{},midnight).bcc,[recipient.email]);
  const later=Date.parse('2099-01-07T00:00:00+08:00');
  update(publish(first,true,'Historical record',tomorrow),later);
  assert.equal(call(admin,'read',{date:tomorrow},later).snapshot,null);
});

test('The .eml download is an unsent UTF8 draft with Bcc recipients and safe folded headers',()=>{
  const subject = '学校更新 📅 '.repeat(12);
  const email = {subject,text:'早安\nCover P1',bcc:[recipient.email,'two@gsps.edu.sg']};
  const [headers,content]=emailDraft(email).split('\r\n\r\n');
  assert.match(headers,/X-Unsent: 1/);
  assert.match(headers,/Bcc: one@gsps.edu.sg,\r\n two@gsps.edu.sg/);
  assert.doesNotMatch(headers,/^To: .*@/m);
  assert.ok(headers.split('\r\n').every(line=>line.length<80));
  const decoded=[...headers.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map(m=>Buffer.from(m[1],'base64').toString()).join('');
  assert.equal(decoded,subject);
  assert.equal(Buffer.from(content,'base64').toString(),'早安\r\nCover P1');
  assert.throws(()=>emailDraft({...email,subject:'Subject\nTo: other'}));
  assert.throws(()=>emailDraft({...email,bcc:['one@gsps.edu.sg\r\nTo: other']}));
});

test('Suite save captures a report without adding it or recipients to the ordinary staff response',t=>{
  const {suite,sql}=fixture(t);
  const day=emptyDay(date);
  day.staff=[{id:'A',name:'Name A',available:'0-16',group:'EO',quota:'6'}];
  day.lessons=[{id:'lesson',subject:'Math',className:'4A',periods:'1',teachers:['A']}];
  day.absences=[{id:'absence',staff:'A',periods:'1',note:'Private reason'}];
  const before={days:{[date]:day},archive:[],published:{},visibility:{},runs:[],onDuty:initial().onDuty};
  writeRoster(sql,before);
  const rows=display(day), record={date,id:crypto.randomUUID(),at:new Date().toISOString(),rows};
  const data={...before,archive:[record],published:{[date]:rows},visibility:{[date]:true}};
  suite.run('roster','save',admin,{expectedActor:admin.email,revision:0,data});
  const read=actor=>suite.run('roster','daily-report',actor,{expectedActor:actor.email,date,action:'read'});
  assert.equal(read(duty).snapshot.absences[0].name,'Name A');
  assert.throws(()=>read(person('reader')),{status:403});
  const result=suite.run('roster','state',person('reader'));
  assert.equal(result.data.published[date].length,1);
  assert.doesNotMatch(JSON.stringify(result),/Name A|Private reason|officer one|one@gsps|daily_originals|Daily Updates/i);
});

test('Hidden releases retain the original shared names and ad hoc classification until first visibility',t=>{
  const {suite,sql,call}=fixture(t);
  const day=emptyDay(date);
  day.policy.sharedCoverSubjects=['Art'];
  day.staff=['First, Name','Second','Relief B'].map((name,i)=>({
    id:'T'+i,name,group:i===2?'Daily ad hoc':'EO',available:'0-16',quota:'6',
  }));
  day.lessons=[
    {id:'a',subject:'Math',className:'4A',venue:'Hall',periods:'1',teachers:['T0']},
    {id:'b',subject:'Art',className:'4B',venue:'Hall',periods:'2',teachers:['T0','T1']},
    {id:'c',subject:'Music',className:'4A',venue:'Room',periods:'3',teachers:['T1']},
  ];
  day.absences=[{id:'x',staff:'T0',periods:'1-2'},{id:'y',staff:'T1',periods:'2-3'}];
  day.assignments=display(day).map(r=>({demandId:r.id,staffId:'T2',origin:'manual'}));
  const before={days:{[date]:day},archive:[],published:{},visibility:{},runs:[],onDuty:initial().onDuty};
  writeRoster(sql,before);
  const save=(data,revision)=>suite.run('roster','save',admin,{expectedActor:admin.email,revision,data}).data;
  const rows=display(day), record={date,id:crypto.randomUUID(),at:new Date().toISOString(),rows};
  const hidden=save({...before,archive:[record],published:{[date]:rows},visibility:{[date]:false}},0);
  hidden.days[date].staff[2].group='EO';
  hidden.days[date].staff[1].name='Private later name';
  save(hidden,1);
  save({releaseAbsence:{date,id:'x',periods:[1],confirmed:true}},2);
  const remaining=save({releaseAbsence:{date,id:'y',periods:[3],confirmed:true}},3);
  assert.equal(call(duty).snapshot,null);
  const staged=JSON.parse(sql.exec('SELECT content FROM roster_daily_originals')[0].content);
  assert.doesNotMatch(JSON.stringify(staged),/Private later name|T[012]|Music|Hall/);
  const shownAt=now+60000;
  const visible={...remaining,visibility:{[date]:true}};
  captureDailyReport(sql,remaining,visible,admin,shownAt);
  writeRoster(sql,visible);
  const {snapshot}=call(duty,'read',{},shownAt);
  assert.equal(snapshot.capturedAt,shownAt);
  assert.equal(snapshot.publication,remaining.archive.at(-1).id);
  assert.deepEqual(snapshot.absences,[{name:'First, Name',periods:[2]},{name:'Second',periods:[2]}]);
  assert.deepEqual(snapshot.relief,[{name:'Relief B',periods:[2],adhoc:true,load:1}]);
  assert.equal(snapshot.staged,undefined);
});

test('A legacy hidden release without source evidence cannot reconstruct an original from a private draft',t=>{
  const {sql,call,update}=fixture(t);
  const hidden=update(publish(initial(),false));
  sql.exec("UPDATE roster_daily_originals SET content=json_remove(content,'$.staged')");
  const next=publish(hidden,false);
  captureDailyReport(sql,hidden,next,admin,now,true);
  writeRoster(sql,next);
  update({...next,visibility:{[date]:true}});
  assert.equal(call(duty).snapshot,null);
});

const scheduleMail=(sql,actor=admin,opt={}) => dailyReport(sql,actor,{
  expectedActor:actor.email,date,action:'save',scope:'date',revision:7,version:'initial',
  settings:{...settings,automatic:true}, ...opt
},7,now,true);
const approved=(actor)=>actor === admin.email ? 'admin' : 'user';
test('Daily mail is disabled by default and requires an explicit administrator decision and active recipients',t=>{
  const {save,sql,update}=fixture(t);
  update();
  assert.throws(()=>save(admin,{settings:{...settings,automatic:true}}),/connect/i);
  assert.throws(()=>scheduleMail(sql,duty),{status:403});
  assert.throws(()=>scheduleMail(sql,admin,{settings:{...settings,automatic:true,recipients:[]}}),/recipient/i);
  save(admin);
  assert.equal(claimDailyMail(sql,approved,now),null);
});
test('One claim for the original visible school report. A lost response never triggers a second email.',t=>{
  const {sql,update,call}=fixture(t);
  const first=update();
  update(publish(first,true,'Second version'));
  const result=scheduleMail(sql);
  assert.equal(result.deliveryConnected,true);
  assert.equal(result.settings.automatic,true);
  assert.equal(claimDailyMail(sql,approved,now-16*60000),null);
  assert.equal(claimDailyMail(sql,approved,now+60*60000),null);
  assert.equal(claimDailyMail(sql,()=> 'user',now),null);
  const job=claimDailyMail(sql,approved,now);
  assert.deepEqual(job.bcc,[recipient.email]);
  assert.equal(job.date,date);
  assert.match(job.text,/Absent A/);
  assert.doesNotMatch(job.text,/Second version|SECRET|Private|90000001/);
  assert.ok(job.expiresAt>now);
  assert.equal(claimDailyMail(sql,approved,now+60000),null);
  assert.equal(call(duty).delivery.status,'claimed');
  assert.throws(()=>acknowledgeDailyMail(sql,{id:job.id,status:'invented'},now),/receipt/i);
  assert.throws(()=>acknowledgeDailyMail(sql,{id:crypto.randomUUID(),status:'accepted'},now),/receipt/i);
  acknowledgeDailyMail(sql,{id:job.id,status:'accepted'},now+245);
  acknowledgeDailyMail(sql,{id:job.id,status:'accepted'},now+246);
  assert.equal(call(duty).delivery.status,'accepted');
  assert.throws(()=>acknowledgeDailyMail(sql,{id:job.id,status:'uncertain'},now+247),/receipt/i);
  assert.equal(claimDailyMail(sql,approved,now+248),null);
  assert.doesNotMatch(JSON.stringify(call(duty).delivery),/id|bcc|@/);
});
test('Hidden, unavailable, edited or expired recipient plans cannot generate an automatic report',t=>{
  const {sql,update,profile,save,call}=fixture(t);
  const current=update();
  const {settings:saved}=scheduleMail(sql);
  writeRoster(sql,{...current,visibility:{[date]:false}});
  assert.equal(claimDailyMail(sql,approved,now),null);
  writeRoster(sql,current);
  profile('one','changed@gsps.edu.sg');
  assert.equal(claimDailyMail(sql,approved,now),null);
  profile('one',recipient.email);
  assert.throws(()=>scheduleMail(sql,admin,{version:'initial'}),{status:409});
  save(duty,{version:saved.version,settings:{...settings,subject:'A private override'}});
  assert.ok(!call(duty).settings.automatic);
  assert.equal(claimDailyMail(sql,approved,now),null);
});
for (const status of ['blocked','uncertain']) test('Do not replay a '+status+' mail job',t=>{
  const {sql,update,call}=fixture(t);
  update();
  scheduleMail(sql);
  const {id}=claimDailyMail(sql,approved,now);
  acknowledgeDailyMail(sql,{id,status},now);
  assert.equal(call(duty).delivery.status,status);
  assert.equal(claimDailyMail(sql,approved,now+1000),null);
});

test('An officer cannot enable delivery by restoring automatic defaults. A disconnected relay stays off.',t=>{
  const {sql,call}=fixture(t);
  const school=scheduleMail(sql,admin,{scope:'school'});
  const local=call(duty,'save',{settings,scope:'date',version:school.defaultsVersion});
  const restore={action:'inherit',scope:'date',date,revision:7,version:local.settings.version,
    defaultsVersion:local.defaultsVersion};
  assert.equal(local.defaultsAutomatic,true);
  assert.throws(()=>dailyReport(sql,duty,{...restore,expectedActor:duty.email},7,now,true),{status:403});
  assert.throws(()=>dailyReport(sql,admin,{...restore,expectedActor:admin.email},7,now,false),{status:409});
  assert.equal(call(duty).custom,true);
  assert.equal(dailyReport(sql,admin,{...restore,expectedActor:admin.email},7,now,true).settings.automatic,true);
});
