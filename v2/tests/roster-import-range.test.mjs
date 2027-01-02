import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { readRoster } from '../server/suite-roster-storage.mjs';

function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...args){
    const rows=db.prepare(query).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const admin={role:'admin',email:'admin@gsps.edu.sg'};
  const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({
    revision:3,teachers:[{id:'T',staffId:'teacher',ttbName:'School name',status:'Deploy'}],
  }));
  const date='2027-01-08', through='2027-01-11';
  const days=[date,through].map((date,i)=>({date,week:i?'even':'odd',lessons:[
    {id:'asc_0_1',subject:i?'EL':'Math',periods:'1',className:'1A',teachers:['teacher']},
  ]}));
  const data={deployRevision:suite.run('roster','state',admin).quotaInputs.revision,importBaseline:{date,through,week:'odd',staffIds:['teacher'],days}};
  const save=(user=admin,revision=0)=>{
    db.exec('BEGIN');
    try {
      const response=suite.run('roster','save',user,{expectedActor:user.email,revision,data});
      db.exec('COMMIT');
      return response;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  return {admin,db,sql,save,data,days,date,through};
}

test('First and second week import uses one authorised revision and keeps existing dates intact',t=>{
  const {admin,db,sql,save,data,days,date,through}=fixture(t);
  assert.throws(()=>save({role:'user',email:'user@gsps.edu.sg'}),{status:403});
  const reviewed=data.deployRevision;
  data.deployRevision=3;
  assert.throws(()=>save(),/Deploy changed/);
  data.deployRevision=reviewed;
  days[1].lessons[0].teachers=['missing'];
  assert.throws(()=>save(),/2027-01-11/);
  days[1].lessons[0].teachers=['teacher'];
  assert.deepEqual(readRoster(sql),{});
  db.exec("CREATE TRIGGER unavailable BEFORE INSERT ON suite_roster_data WHEN NEW.part='day/2027-01-11' BEGIN SELECT RAISE(ABORT,'storage unavailable'); END");
  assert.throws(()=>save(),/storage unavailable/);
  assert.deepEqual(readRoster(sql),{});
  assert.equal(sql.exec('SELECT * FROM suite_history').length,0);
  db.exec('DROP TRIGGER unavailable');
  const saved=save();
  assert.equal(saved.revision,1);
  const stored=readRoster(sql);
  assert.deepEqual(Object.keys(stored.days),[date,through]);
  assert.equal(stored.days[date].lessons[0].subject,'Math');
  assert.equal(stored.days[through].lessons[0].subject,'EL');
  assert.equal(stored.days[through].staff[0].name,'School name');
  assert.deepEqual(stored.published,{});
  assert.throws(()=>save(admin,1),/unused date/);
  assert.throws(()=>save(admin,0),{status:409});
  assert.deepEqual(readRoster(sql),stored);
  const history=sql.exec('SELECT action FROM suite_history');
  assert.equal(history.length,1);
  assert.match(history[0].action,/2027-01-08 to 2027-01-11 · odd/);
});

test('An explicit closure range saves only included weekdays and never overwrites an existing start date',t=>{
  const {admin,db,sql,save,data,days,date,through}=fixture(t);
  save();
  const prior=readRoster(sql);
  const included=['2027-01-12','2027-01-14'];
  const skipped=[date,through,'2027-01-13','2027-01-15'];
  const command=data.importBaseline;
  Object.assign(command,{
    through:'2027-01-15',skipped,days:included.map(date=>({...days[1],date})),
  });
  const attempt=()=>save(admin,1);
  assert.throws(()=>save({role:'user',email:'user@gsps.edu.sg'},1),{status:403});
  command.skipped=skipped.slice(1);
  assert.throws(attempt,/each weekday/);
  command.skipped=skipped;
  command.days[1].week='odd';
  assert.throws(attempt,/week/);
  command.days[1].week='even';
  db.exec("CREATE TRIGGER stop BEFORE INSERT ON suite_roster_data WHEN NEW.part='day/2027-01-14' BEGIN SELECT RAISE(ABORT,'interrupted'); END");
  assert.throws(attempt,/interrupted/);
  db.exec('DROP TRIGGER stop');
  assert.deepEqual(readRoster(sql),prior);
  assert.equal(sql.exec('SELECT * FROM suite_history').length,1);
  assert.equal(attempt().revision,2);
  const current=readRoster(sql);
  assert.deepEqual(Object.keys(current.days).sort(),[date,through,...included]);
  for (const d of included) {
    assert.equal(current.days[d].lessons[0].subject,'EL');
    delete current.days[d];
  }
  assert.deepEqual(current,prior);
  const history=sql.exec('SELECT action FROM suite_history ORDER BY revision');
  assert.equal(history.length,2);
  assert.equal(history[1].action,
    'Imported aSc timetable 2027-01-08 to 2027-01-15 · odd · Skipped ' + skipped.join(', '));
});

test('Baseline save cancels only newly conflicting confirmed occurrences and fences stale venue writes',t=>{
  t.mock.method(Date,'now',()=>Date.parse('2027-01-07T00:00:00+08:00'));
  const {sql,save,date,through,days,admin}=fixture(t);
  const room=crypto.randomUUID(), series=crypto.randomUUID();
  const booking=day=>({id:crypto.randomUUID(),kind:'Booking',room,date:day,from:'07:30',to:'08:00',
    owner:admin.email,status:'Confirmed',size:1,purpose:'Test',series});
  const rows=[booking(date),booking(through),{...booking(date),status:'Cancelled'}];
  sql.exec("INSERT INTO suite_documents VALUES ('venues',7,?)",JSON.stringify({
    rooms:[{id:room,unit:'A1',name:'Art room',buffer:0,enabled:true}],bookings:rows}));
  days[0].lessons[0].venue='A1';
  save();
  const [doc]=sql.exec("SELECT * FROM suite_documents WHERE module='venues'");
  assert.equal(doc.revision,8);
  assert.deepEqual(JSON.parse(doc.data).rooms,[{id:room,unit:'A1',name:'Art room',buffer:0,enabled:true}]);
  assert.deepEqual(JSON.parse(doc.data).bookings,[{...rows[0],status:'Cancelled',timetableConflict:'baseline'},...rows.slice(1)]);
  assert.equal(sql.exec("SELECT * FROM suite_history WHERE module='venues'").length,1);
});
