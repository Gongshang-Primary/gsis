import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { readRoster } from '../server/suite-roster-storage.mjs';

test('First and second week import uses one authorised revision and keeps existing dates intact',t=>{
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
  const data={deployRevision:3,importBaseline:{date,through,week:'odd',staffIds:['teacher'],days}};
  const save=(user=admin,revision=0)=>{
    db.exec('BEGIN');
    try {
      const response=suite.run('roster','save',user,{expectedActor:user.email,revision,data});
      db.exec('COMMIT');
      return response;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  assert.throws(()=>save({role:'user',email:'user@gsps.edu.sg'}),{status:403});
  data.deployRevision=2;
  assert.throws(()=>save(),/Deploy changed/);
  data.deployRevision=3;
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
