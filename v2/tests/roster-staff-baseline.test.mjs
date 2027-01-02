import assert from 'node:assert/strict';
import test from 'node:test';
import {monday} from './roster-personal-fixture.mjs';
import {school} from './staff-baseline-school.mjs';

test('a saved baseline is visible on Jan 4 and Jan 5 before any relief publication, with no draft fields',t=>{
  const {get,read}=school(t);
  for(const date of [monday,'2027-01-05']) {
    const result=get(date);
    assert.equal(result.source,'baseline');
    assert.equal(result.day.date,date);
    assert.equal(result.day.lessons[0].subject,'SS');
    assert.deepEqual(result.day.staff.map(p=>p.name),['Sam Lee','Another teacher']);
    assert.doesNotMatch(JSON.stringify(result),/private|@|absence|available|quota|assignment|email|annual|working|secret/i);
    const own=read(date);
    assert.equal(own.source,'baseline');
    assert.equal(own.daily.linked,true);
    assert.equal(own.daily.modified.cells[1][0],'SS');
    assert.equal(own.daily.baseline.cells[1][0],'SS');
    assert.doesNotMatch(JSON.stringify(own),/private|Another teacher|Math|secret|@/i);
  }
  assert.equal(get('2027-01-02').day,null);
  assert.equal(get('2027-01-11').day.lessons[0].subject,'Art');
  assert.equal(get('2027-01-18').day,null);
});

test('staff teacher, class and TG weekly patterns use both parities while the private draft stays separate',t=>{
  const {get}=school(t);
  const directory=get(monday,{weekly:true,type:'directory'}).names;
  assert.ok(directory.teacher.includes('Sam Lee'));
  assert.ok(directory.class.includes('3P'));
  assert.ok(directory.tg.includes('3P · SS group'));
  for (const [type,teacher] of [['teacher','Sam Lee'],['class','3P'],['tg','3P · SS group']]) {
    const result=get(monday,{weekly:true,type,teacher});
    assert.equal(result.days.length,10);
    assert.equal(result.patternSource,'Baseline timetable');
    assert.deepEqual(result.days.map(row=>row.lessons[0].subject).sort(),[...Array(5).fill('Art'),...Array(5).fill('SS')]);
    assert.doesNotMatch(JSON.stringify(result),/private|@|available|quota|Math|secret|absence|assignment/i);
  }
  assert.throws(()=>get(monday,{weekly:true,type:'all'}),/administrator/);
});

test('no readable date is manufactured from missing, out of range or damaged import evidence',t=>{
  const {get,sql}=school(t);
  sql.exec("UPDATE roster_baseline_versions SET finish='2027-01-06'");
  assert.equal(get('2027-01-07').day,null);
  assert.equal(get('2027-01-04',{weekly:true,type:'teacher',teacher:'Sam Lee'}).days.length,3);
  sql.exec("UPDATE roster_baseline_parts SET content='no data'");
  assert.equal(get().day,null);
});
test('Apply supersedes only the dated lesson grid before Daily Notify and never exposes a later draft',async t=>{
  const {get,read,sql}=school(t);
  const {saveAppliedTimetable}=await import('../server/roster-public-timetable.mjs');
  const {defaultPeriodStarts}=await import('../server/wa-roster.mjs');
  const {readRoster,writeRoster}=await import('../server/suite-roster-storage.mjs');
  const data=readRoster(sql),day=data.days[monday];
  day.staplerDate=monday;
  day.lessons[0].subject='Science';
  saveAppliedTimetable(sql,day,4,Array.from({length:17},(_,p)=>defaultPeriodStarts[p]));
  sql.exec('CREATE TABLE stapler_applied(day TEXT, version INTEGER)');
  sql.exec('INSERT INTO stapler_applied VALUES (?,4)',monday);
  day.lessons[0].subject='Later planning edit';
  writeRoster(sql,data);
  const applied=get();
  assert.equal(applied.appliedVersion,4);
  assert.equal(applied.day.lessons[0].subject,'Science');
  assert.doesNotMatch(JSON.stringify(applied),/Private|planning|note|absence|quota|available|secret|@/i);
  assert.equal(read().daily.modified.cells[1][0],'Science');
  assert.equal(read().publication,undefined);
  assert.equal(get('2027-01-05').source,'baseline');
  const usual=get(monday,{weekly:true,type:'teacher',teacher:'Sam Lee'});
  assert.equal(usual.active,true);
  assert.equal(usual.days[0].lessons[0].subject,'SS');
  assert.equal(usual.days.length,10);
  sql.exec("UPDATE stapler_grid SET content='damaged' WHERE day=?",monday);
  assert.equal(get().day,null);
  assert.equal(read().daily.linked,false);
  sql.exec('DELETE FROM stapler_grid WHERE day=?',monday);
  assert.equal(get().day,null);
  assert.equal(read().daily.linked,false);
});
test('a dated read handles split chunks and quoted lesson labels with Unicode',t=>{
  const {get,sql}=school(t);
  const [{id,content}]=sql.exec('SELECT id,content FROM roster_baseline_parts');
  const term=JSON.parse(content);
  const label='Art },{"date":"2027-01-11","week":"even","lessons":[ 喜';
  term.days[0].lessons[0].subject=label;
  const text=JSON.stringify(term);
  const split=text.indexOf('},{"date":"')+4;
  assert.ok(split>4);
  sql.exec('UPDATE roster_baseline_parts SET content=?',text.slice(0,split));
  sql.exec('INSERT INTO roster_baseline_parts VALUES(?,1,?)',id,text.slice(split));
  assert.equal(get().day.lessons[0].subject,label);
  assert.equal(get('2027-01-05').day.lessons[0].subject,'SS');
  assert.equal(get('2027-01-15').day.lessons[0].subject,'Art');
  assert.equal(get('2027-01-16').day,null);
  sql.exec('UPDATE roster_baseline_parts SET seq=2 WHERE seq=1');
  assert.equal(get().day,null);
});

test('a middle date asks SQLite only for the header and its neighbouring chunks',t=>{
  const {get,sql}=school(t);
  const [{id,content}]=sql.exec('SELECT id,content FROM roster_baseline_parts');
  const parts=content.split(/(?=\{"date":")/);
  sql.exec('DELETE FROM roster_baseline_parts');
  parts.forEach((part,i)=>sql.exec('INSERT INTO roster_baseline_parts VALUES(?,?,?)',id,i,part));
  const seen=[],exec=sql.exec;
  sql.exec=(query,...args)=>{
    const rows=exec(query,...args);
    if (query.includes('FROM roster_baseline_parts')) {
      for (const {seq,content} of rows) if (content) seen.push(seq);
    }
    return rows;
  };
  assert.equal(get('2027-01-11').day.lessons[0].subject,'Art');
  assert.deepEqual(seen,[0,6,7]);
  sql.exec('DELETE FROM roster_baseline_parts WHERE seq=2');
  assert.equal(get('2027-01-11').day,null);
});

test('unrecognised storage layout keeps full validation including duplicates and wrong periods',t=>{
  const {get,sql}=school(t);
  const term=JSON.parse(sql.exec('SELECT content FROM roster_baseline_parts')[0].content);
  const replace=()=>sql.exec('UPDATE roster_baseline_parts SET content=?',JSON.stringify(term,null,1));
  replace();
  assert.equal(get('2027-01-15').day.lessons[0].subject,'Art');
  term.days.push(term.days[0]);
  replace();
  assert.equal(get().day,null);
  term.days.pop();
  term.days[0].lessons[0].periods='19';
  replace();
  assert.equal(get().day,null);
});

test('the selected saved day must still pass period, staff, lesson field and date checks',t=>{
  const {get,sql}=school(t);
  const [{content}]=sql.exec('SELECT content FROM roster_baseline_parts');
  for(const change of [
    row=>row.lessons[0].teachers=['missing'],
    row=>row.lessons[0].periods='18',
    row=>row.lessons[0].note='Private field',
    row=>row.lessons[0].id=row.lessons[1].id,
    row=>row.week='even',
    row=>row.date='2027-01-05',
    row=>row.lessons.pop()
  ]) {
    const term=JSON.parse(content);
    change(term.days[0]);
    sql.exec('UPDATE roster_baseline_parts SET content=?',JSON.stringify(term));
    assert.equal(get().day,null);
  }
});
