import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';
import {toClassic,fromClassic,importClassic} from '../public/classic-plan.js';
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
  assert.deepEqual(clean.comparisonGhosts,[]);
  assert.ok(clean.comparisonTiles.every(t=>!t.changedMembership));
  assert.deepEqual(clean.comparisonTiles.map(t=>[t.teacherId,t.period,t.classIds,t.group]),
    [2,3].map(p=>['a',p,['form:4a','form:4b'],'Blue']));
  const tileId=plan.tiles.find(t=>t.period===2).id;
  const edit=model.apply(plan,{type:'edit',tileId,patch:{group:'Red',venue:'Gym',classIds:['form:4a']}});
  const before=structuredClone(edit), changed=compare(edit).comparisonDifferences;
  assert.deepEqual(compare(edit).comparisonGhosts.map(t=>t.period),[2]);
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
    assert.deepEqual(result.comparisonGhosts,[]);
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

test('Registered literal class names remain distinct from split memberships and teaching groups',()=>{
  const lessons=[{...row,className:'P4A, Music/Theatre · Red;Blue',periods:'2'},
    {...row,id:'other',className:'Science;Tech',periods:'3'},
    {...row,id:'split',className:'4A/4B · Music/Theatre',periods:'4'},
    {...row,id:'group',className:'Music/Theatre',groupOnly:true,periods:'5'}];
  const registered=['Music/Theatre','Science;Tech'];
  const {data,plan,compare}=source({customClasses:registered,initialClasses:registered,
    lessons,startLessons:lessons,canApply:true});
  const clean=compare();
  assert.equal(clean.comparisonAvailable,true);
  assert.deepEqual(clean.comparisonIssues,[]);
  assert.deepEqual(clean.comparisonDifferences,[]);
  assert.deepEqual(clean.comparisonTiles.map(t=>[t.classIds,t.group]),[
    [['form:4a','form:music/theatre'],'Red;Blue'],[['form:science;tech'],''],
    [['form:4a','form:4b'],'Music/Theatre'],[[],'Music/Theatre']]);
  const moved=model.apply(plan,{type:'move',tileId:plan.tiles[0].id,period:8,teacherId:'b'});
  assert.deepEqual(compare(moved).comparisonDifferences.map(r=>[r.before[1],r.after[1]]),
    [['4A, Music/Theatre',''],['','4A, Music/Theatre']]);
  for (const initialClasses of [undefined,[],['Music/Theatre','Music / Theatre'],['Other']])
    assert.equal(classicComparison({...data,initialClasses},plan,model).comparisonAvailable,false);
  const tampered=structuredClone(plan);
  tampered.v2ComparisonTiles[0].classIds=['form:4a','form:music','form:theatre'];
  assert.equal(compare(tampered).comparisonAvailable,false);
});

test('A verified custom rename compares the old label through undo, recovery and a new saved version',()=>{
  for (const label of ['Dance','Music/Theatre','Science;Tech']) {
    const lessons=[{...row,className:'P4A, '+label+' · '+label,periods:'2'}];
    const {data,plan,compare}=source({initialClasses:[label],customClasses:[label],lessons,startLessons:lessons,canApply:true});
    const changed=model.apply(plan,{type:'renameClass',classId:'form:'+label.toLowerCase(),name:'Drama'});
    const before=structuredClone(changed);
    const renamed=compare(changed);
    const expected=[{kind:'changed',staffId:'a',name:'One',period:2,startMinutes:480,endMinutes:510,
      before:['Art','P4A, '+label,'Hall',label],after:['Art','P4A, Drama','Hall',label]}];
    assert.deepEqual(renamed.comparisonDifferences,expected);
    assert.deepEqual(renamed.comparisonTiles,[]);
    assert.match(renamed.comparisonIssues[0],/renamed/i);
    assert.deepEqual(changed,before);
    assert.deepEqual(compare().comparisonDifferences,[]);
    assert.equal(classicComparison({...data,canApply:false},changed,model).comparisonAvailable,false);
    const edit=fromClassic(changed,data,model);
    const retained=importClassic(data,model,edit.lessons,edit.setup);
    const saved={...data,lessons:edit.lessons,customClasses:['Drama'],version:data.version+1};
    for (const [record,draft] of [[data,retained],[saved,toClassic(saved,model)]]) {
      const reopened=classicComparison(record,draft,model);
      assert.deepEqual(reopened.comparisonDifferences,expected);
      assert.deepEqual(reopened.comparisonTiles[0].classIds,['form:4a','form:'+label.toLowerCase()]);
      assert.deepEqual(reopened.comparisonIssues,[]);
      assert.deepEqual(fromClassic(draft,record,model).lessons,edit.lessons);
    }
  }
});

test('Literal starting classes do not merge current memberships using the same separator',()=>{
  const startLessons=[{...row,className:'Music/Theatre'}];
  const {data,plan,compare}=source({initialClasses:['Music/Theatre'],startLessons,lessons:startLessons});
  assert.deepEqual(plan.tiles[0].classIds,['form:music','form:theatre']);
  const shifted=model.apply(plan,{type:'move',tileId:plan.tiles[0].id,period:7});
  assert.ok(fromClassic(shifted,data,model).lessons.every(row=>row.className==='Music/Theatre'));
  assert.ok(compare().comparisonTiles.every(t=>t.changedMembership));
  assert.deepEqual(compare().comparisonDifferences.map(r=>[r.before[1],r.after[1]]),
    [['Music/Theatre','Music, Theatre'],['Music/Theatre','Music, Theatre']]);
  const reverse=source({initialClasses:[],customClasses:['Music/Theatre'],startLessons,lessons:startLessons});
  assert.deepEqual(reverse.plan.tiles[0].classIds,['form:music/theatre']);
  assert.ok(reverse.compare().comparisonTiles.every(t=>t.changedMembership));
  assert.deepEqual(reverse.compare().comparisonDifferences.map(r=>[r.before[1],r.after[1]]),
    [['Music, Theatre','Music/Theatre'],['Music, Theatre','Music/Theatre']]);
});
