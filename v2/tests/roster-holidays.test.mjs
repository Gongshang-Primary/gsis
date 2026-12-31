import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { rosterHolidays } from '../server/roster-holidays.mjs';

test('Only published holiday dates are suggested, without disclosing event details or blocking missing years',t=>{
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql = {exec:(q,...args)=>db.prepare(q).all(...args)};
  sql.exec('CREATE TABLE suite_documents(module TEXT,data TEXT)');
  assert.deepEqual(rosterHolidays(sql),{});
  const published = {
    events:[
      {start:'2027-01-01',lane:'Holiday',title:'New Year',tag:'PH'},
      {start:'2027-01-04',end:'2027-01-06',lane:'School Holidays',title:'Private'},
      {start:'2027-01-05',tag:'RED'},
      {start:'2027-01-07',tag:'hol',title:'Public holiday: New Year'},
      {start:'2027-01-08',title:'School holiday activities'},
      {start:'2027-01-15',tag:'hol'},
      {start:'2027-01-18',title:'[hol] Break'},
      {start:'2027-01-11',tag:'SH',hidden:true},
    ],
    glossary:[{tag:'RED',meaning:'Public holiday',active:true}],
    dayNotes:{'2027-01-12':'School holiday','2027-01-13':'Prepare for public holidays'},
  };
  const years = {2027:{published,events:[{tag:'PH',start:'2027-01-14'}]},
    2028:{visible:false,published:{events:[{tag:'SH',start:'2028-01-03'}]}}};
  sql.exec("INSERT INTO suite_documents VALUES('calendar',?)",JSON.stringify({years}));
  assert.deepEqual(rosterHolidays(sql),{'2027-01-01':'Public holiday','2027-01-04':'School holiday',
    '2027-01-05':'Public holiday','2027-01-06':'School holiday','2027-01-07':'Public holiday',
    '2027-01-12':'School holiday','2027-01-15':'Holiday','2027-01-18':'Holiday'});
});

test('Published holiday tags follow Calendar case matching and ignore damaged entries',()=>{
  const data = JSON.stringify({years:{
    2025:{visible:'false',published:{events:[{tag:'PH',start:'2025-01-01'}]}},
    2026:null,
    2027:{published:{
      glossary:[null,{tag:'RED',meaning:'Public holiday',active:true},{tag:'Blue',meaning:'School holiday',active:false}],
      dayNotes:{invalid:'PH','2027-01-07':{toString:'PH'}},
      events:[null,{tag:'red',start:'2027-01-04'},{tag:'BLUE',start:'2027-01-05'},
        {tag:'RED',start:'2027-01-06',hidden:true},{tag:'SH',start:'2027-02-29'},
        {tag:'PH',start:'2027-02-01',end:'2099-02-01'},{tag:'SH',start:'2028-01-03'}],
    }},
    2028:{published:{events:{},dayNotes:null,glossary:'invalid'}},
  }});
  assert.deepEqual(rosterHolidays({exec:()=>[{data}]}),{'2027-01-04':'Public holiday'});
});

test('An unreadable advisory publication yields no suggestions and never masks database errors',()=>{
  for (const data of ['{','null','{"years":null}','{"years":[]}']) {
    const reads=[];
    const sql={exec:q=>{ reads.push(q); return [{data}]; }};
    assert.deepEqual(rosterHolidays(sql),{});
    assert.deepEqual(reads,["SELECT data FROM suite_documents WHERE module='calendar'"]);
  }
  const failure = new SyntaxError('Database error');
  assert.throws(()=>rosterHolidays({exec(){ throw failure; }}), error=>error===failure);
});
