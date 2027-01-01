import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';
import {toClassic} from '../public/classic-plan.js';
import {classicComparison} from '../public/classic-comparison.js';

const model=createRequire(import.meta.url)('../../roster-update/public/roster-stapler-model.js');
const date='2099-01-05';
const starts=Object.values(defaultPeriodStarts);
const row={id:'lesson',subject:'Art',className:'4A / 4B · Blue',venue:'Hall',periods:'2-3',teachers:['a']};
function source(patch={}) {
  const data={initialised:true,fromDayTimetable:true,startLinksVerified:true,parity:'even',date,version:3,
    staff:[{id:'a',name:'One'},{id:'b',name:'Two'}],lessons:[row],startLessons:[row],
    initialTiming:{starts},schoolPeriodStarts:starts,starts,...patch};
  const plan=toClassic(data,model);
  return {data,plan,compare:draft=>classicComparison(data,draft||plan,model)};
}

test('Classic compares unsaved teacher, class, venue and group edits against the day start',()=>{
  const {plan,compare}=source();
  const clean=compare();
  assert.equal(clean.comparisonAvailable,true);
  assert.deepEqual(clean.comparisonIssues,[]);
  assert.deepEqual(clean.comparisonDifferences,[]);
  assert.deepEqual(clean.comparisonTiles.map(t=>[t.teacherId,t.period,t.classIds,t.group]),
    [2,3].map(p=>['a',p,['form:4a','form:4b'],'Blue']));
  const tileId=plan.tiles.find(t=>t.period===2).id;
  const edit=model.apply(plan,{type:'edit',tileId,patch:{group:'Red',venue:'Gym',classIds:['form:4a']}});
  const before=structuredClone(edit), changed=compare(edit).comparisonDifferences;
  assert.deepEqual(changed,[{kind:'changed',staffId:'a',name:'One',period:2,startMinutes:480,endMinutes:510,
    before:['Art','4A, 4B','Hall','Blue'],after:['Art','4A','Gym','Red']}]);
  assert.deepEqual(edit,before);
  const move=model.apply(edit,{type:'move',tileId,teacherId:'b',period:4});
  assert.deepEqual(compare(move).comparisonDifferences.map(r=>[r.kind,r.name,r.period]),
    [['removed','One',2],['added','Two',4]]);
  const suspended=model.apply(plan,{type:'suspend',target:'class',targetId:'form:4b',
    fromPeriod:2,toPeriod:3,reason:'Event'});
  assert.deepEqual(compare(suspended).comparisonDifferences.map(r=>r.kind),['removed','removed']);
  assert.deepEqual(compare(plan),clean);
});

test('Classic retains removed lessons, ignores planning markers and keeps teaching groups separate',()=>{
  const group={...row,id:'tg',className:'CL1',groupOnly:true,periods:'5',teachers:['b']};
  const {compare}=source({lessons:[group],startLessons:[row,group,{...row,id:'off',suspended:true}]});
  const result=compare();
  assert.equal(result.comparisonAvailable,true);
  assert.deepEqual(result.comparisonDifferences.map(r=>[r.kind,r.period]),[['removed',2],['removed',3]]);
  const item=result.comparisonTiles.find(t=>t.period===5);
  assert.deepEqual(item.classIds,[]);
  assert.equal(item.group,'CL1');
});

test('Classic aligns both ends of each interval and never draws a ghost over a retimed lesson',()=>{
  const shifted=source({starts:['06:45',...starts],ends:[...starts,'15:30'],endOfDayMinutes:930,
    lessons:[{...row,periods:'3,4'}]}).compare();
  assert.equal(shifted.comparisonAvailable,true);
  assert.deepEqual(shifted.comparisonDifferences,[]);
  assert.deepEqual(shifted.comparisonTiles.map(t=>t.period),[3,4]);
  const ends=[...starts.slice(1),'15:30'];
  ends[2]='08:25';
  const mismatch=source({ends,endOfDayMinutes:930}).compare();
  assert.equal(mismatch.comparisonAvailable,true);
  assert.deepEqual(mismatch.comparisonTiles.map(t=>t.period),[3]);
  assert.match(mismatch.comparisonIssues[0],/period 2 has no matching time/);
  assert.deepEqual(mismatch.comparisonDifferences.map(r=>[r.kind,r.startMinutes,r.endMinutes]),
    [['added',480,505],['removed',480,510]]);
  const short=source({starts:starts.slice(0,3),ends:starts.slice(1,4),endOfDayMinutes:510,
    lessons:[{...row,periods:'2'}]}).compare();
  assert.deepEqual(short.comparisonTiles.map(t=>t.period),[2]);
  assert.deepEqual(short.comparisonDifferences.map(r=>[r.kind,r.period]),[['removed',3]]);
});

test('Classic cannot mistake a copy, altered source, broken link or unverifiable clock for a day timetable',()=>{
  const {data,plan}=source();
  const unavailable=(source,draft)=>{
    const result=classicComparison(source,draft,model);
    assert.equal(result.comparisonAvailable,false);
    assert.deepEqual(result.comparisonTiles,[]);
    assert.deepEqual(result.comparisonDifferences,[]);
    assert.ok(result.comparisonIssues.length);
  };
  for (const patch of [{initialised:false},{fromDayTimetable:false},{startLinksVerified:false},{version:99},
      {date:'2099-01-06'},{initialTiming:undefined},{initialTiming:{starts:['07:30']}},
      {startLessons:[]},{startLessons:[row,row]},{startLessons:[{...row,subject:'Changed'}]}])
    unavailable({...data,...patch},plan);
  for (const edit of [p=>delete p.v2ComparisonTiles,p=>p.v2ComparisonTiles.pop(),
      p=>p.v2ComparisonTiles[0].teacherId='b',p=>p.v2ComparisonTiles[0].group='Other',
      p=>p.v2ComparisonTiles[0].classIds=[],p=>p.periods[1].startMinutes--,
      p=>p.teachers[0].name='Wrong teacher']) {
    const draft=structuredClone(plan);
    edit(draft);
    unavailable(data,draft);
  }
});
