import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';
import { rosterCalendar } from '../server/roster-holidays.mjs';
import { pastSchoolRanges } from '../public/roster-stats.js';

const term = (name,start,end) => ({id:crypto.randomUUID(),name,start,end});
const first = term('Term 1','2027-01-04','2027-03-12');
const second = term('T2','2027-03-22','2027-05-28');
const third = term('3','2027-06-28','2027-09-03');
const fourth = term('Term 4','2027-09-13','2027-11-19');
const previous = [
  term('Term 3','2026-06-29','2026-09-04'),
  term('T4','2026-09-14','2026-11-20'),
];
const source = {
  2025:{visible:false,published:{terms:[term('Term 4','2025-09-01','2025-11-21')]}},
  2026:{published:{terms:previous}},
  2027:{visible:true,terms:[{...first,start:'2027-01-05'}],published:{
    terms:[third,first,fourth,second],dayNotes:{'2027-01-04':'Private'},
    events:[{title:'Confidential',lane:'Holiday',start:'2027-08-09'}],
  }},
  2028:{terms:[term('Term 1','2028-01-04','2028-03-10')]},
};
const read = years=>rosterCalendar({exec:()=>[{data:JSON.stringify({years})}]});
const span = (from,to=from)=>({from:from.start,to:to.end});

test('authorised full Roster views receive only published school boundaries and public holiday labels',t=>{
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...args){
    const result=db.prepare(query).all(...args);
    result.toArray=()=>result.slice();
    return result;
  }};
  const admin={email:'admin@gsps.edu.sg',role:'admin'};
  const officer={email:'duty@gsps.edu.sg',role:'user'};
  const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  sql.exec("INSERT INTO suite_documents VALUES ('calendar',1,?)",JSON.stringify({years:source}));
  sql.exec("INSERT INTO module_members VALUES('roster',?,'power')",'power@gsps.edu.sg');
  writeRoster(sql,{days:{[first.start]:emptyDay(first.start)},published:{},runs:[],onDuty:{[first.start]:[officer.email]}});
  const state=(user,action='state')=>suite.run('roster',action,user);
  for (const user of [admin,officer]) {
    const result=state(user);
    assert.deepEqual(result.rosterHolidays,{'2027-08-09':'Holiday'});
    assert.deepEqual(result.rosterTerms,[...previous,first,second,third,fourth].map((t,i)=>({
      term:((i+2)%4)+1,...span(t),
    })));
    assert.equal(state(user,'start').rosterTerms,undefined);
  }
  for (const role of ['power','user']) assert.equal(state({role,email:role+'@gsps.edu.sg'}).rosterTerms,undefined);
  sql.exec("UPDATE suite_documents SET data=? WHERE module='calendar'",JSON.stringify({years:{
    2027:{...source[2027],visible:false},
  }}));
  assert.deepEqual(state(officer).rosterTerms,[]);
});

test('past term and semester require a fully elapsed same year group within the two released years',()=>{
  const {rosterTerms}=read(source);
  const past=date=>pastSchoolRanges(rosterTerms,date);
  const prev = {term:span(previous[1]),semester:span(...previous)};
  assert.deepEqual(past('2027-01-01'),prev);
  assert.deepEqual(past('2027-03-12'),prev);
  assert.deepEqual(past('2027-03-13'),{term:span(first),semester:prev.semester});
  assert.deepEqual(past('2027-05-28'),{term:span(first),semester:prev.semester});
  assert.deepEqual(past('2027-05-29'),{term:span(second),semester:span(first,second)});
  assert.deepEqual(past('2027-11-19'),{term:span(third),semester:span(first,second)});
  assert.deepEqual(past('2027-11-20'),{term:span(fourth),semester:span(third,fourth)});
  assert.deepEqual(past('2028-01-01'),{term:span(fourth),semester:span(third,fourth)});
  assert.deepEqual(past('2029-01-01'),{});
});

test('calendar projection rejects ambiguous terms and preserves valid dates when a semester is incomplete',()=>{
  const visible=terms=>read({2027:{published:{terms}}}).rosterTerms;
  for(const rows of [
    [{...first,start:'2027-02-29'}],[{...second,start:'2026-12-30'}],[{...second,end:first.start}],
    [first,{...second,start:first.end}], [first,{...second,name:'T1'}], [third,{...fourth,hidden:true}],
    [term('Vacation','2027-01-02','2027-01-06')], [null], [],
  ]) assert.equal(pastSchoolRanges(visible(rows),'2027-12-31').semester,undefined);
  assert.deepEqual(pastSchoolRanges(visible([second]),'2027-06-01'),{term:span(second)});
  assert.deepEqual(pastSchoolRanges(visible([third,fourth]),'2027-08-01'),{});
  assert.deepEqual(read({2027:{visible:'false',published:{terms:[first]}}}).rosterTerms,[]);
  assert.deepEqual(read({2027:{archived:true,published:{terms:[first]}}}).rosterTerms,[]);
  assert.deepEqual(pastSchoolRanges(undefined,'2027-06-01'),{});
});
