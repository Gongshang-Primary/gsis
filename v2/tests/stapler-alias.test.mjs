import assert from 'node:assert/strict';
import test from 'node:test';
import legacy from '../../shared/roster-stapler.js';
import {plannerClassMap,resolvedClassNames,matchesClass} from '../public/roster-membership.js';
import {classTargets,planBulkEdit,suspendCards} from '../public/roster-stapler-cards.js';
import {lessonChoices} from '../public/stapler-lesson.js';
import {moveCard} from '../public/stapler-board.js';
import {changeClass} from '../public/stapler-classes.js';
import {plannerGridRows} from '../public/roster-stapler.js';
import {planRange} from '../public/stapler-range.js';
import {cardStatus,originalSlots} from '../public/stapler-comparison.js';
import {staplerSheets} from '../public/roster-day-excel.js';
import {recoveryPlan,restorePlan} from '../public/roster-stapler-native.js';
import {classicPlan,restoreClassic} from '../public/roster-stapler-classic.js';
import {mergeWorkbook} from '../public/stapler-workbook.js';

const staff=[{id:'one',name:'Alex'},{id:'two',name:'Bea'}];
const names=new Map(staff.map(({id,name})=>[id,name]));
const starts=Array.from({length:17},(_,p)=>String(7+Math.floor(p/2)).padStart(2,'0')+':'+(p%2?'30':'00'));
const base={staff,starts,date:'2027-01-04'};
const math={id:'m',className:'4A',teachers:['one'],periods:'1',subject:'Math',venue:'',suspended:false};
const music={...math,id:'u',className:'P4A / 4B · Blue',periods:'2',subject:'Music'};
const group={...math,id:'g',className:'4A',periods:'3',subject:'Choir',groupOnly:true};
const marker={...math,id:'s',className:'P4A',periods:'4',subject:'Trip',mat:'class',suspended:true,teachers:[]};
const recess={id:'r',className:'Primary 4A',periods:'5',defaultPeriods:'5',subject:'Recess',
  teachers:[],venue:'Room',recess:true,suspended:false};

for (const known of [[],['Pri 4A']]) for (const reverse of [false,true]) {
  const label=known[0] || '4A';
  const lessons=reverse?[group,music,math]:[math,music,group];
  const context={...base,lessons,emptyClasses:known};
  const order=reverse?'reversed':'original';
  test('Class grid, selectors, row edits, Excel and native recovery share '+label+' in '+order+' order',()=>{
    const before=structuredClone(lessons);
    const labels=plannerClassMap(lessons,known);
    assert.deepEqual([...labels.values()].sort(),[label,'4B'].sort());
    assert.deepEqual(resolvedClassNames(music,labels),[label,'4B']);
    assert.deepEqual(resolvedClassNames(group,labels),[]);
    const {rows}=plannerGridRows(lessons,names,{known});
    assert.deepEqual(rows.map(row=>row.key),[label,'4B'].sort());
    const cells=rows.find(row=>row.key===label).cells;
    assert.deepEqual(cells.get(1),[math]);
    assert.deepEqual(cells.get(2),[music]);
    assert.equal(cells.has(3),false);
    const {classes,labels:suggestions}=lessonChoices(lessons,known);
    assert.deepEqual(suggestions.sort(),[label,'4B',music.className].sort());
    assert.deepEqual(classes,[label,'4B'].sort());
    for (const bulk of [false,true])
      assert.deepEqual(classTargets(lessons,known,bulk).sort(),[label,'4B',label+', 4B · Blue'].sort());
    for (const key of ['P4A','4A','Primary 4 A']) {
      const updated=planRange(lessons,{axis:'class',key,slots:[1,2,3],count:17,
        classes,teachers:[...names.keys()],values:{venue:'Hall'}});
      assert.equal(updated.changed,2);
      for (const row of updated.rows) assert.equal(row.venue,row.id==='g'?'':'Hall');
      assert.deepEqual(updated.rows.map(r=>r.className),lessons.map(r=>r.className));
    }
    const [plan,teachers,forms,groups]=staplerSheets(context);
    assert.deepEqual(forms.rows.map(row=>row[1]).sort(),[label,'4B'].sort());
    const row=forms.rows.find(row=>row[1]===label);
    assert.match(row[3],/Math/);
    assert.match(row[4],/Music.*Blue/);
    assert.equal(row[5],'');
    assert.match(forms.rows.find(row=>row[1]==='4B')[4],/Music/);
    assert.ok(teachers.rows[0][4].includes(label+', 4B · Blue'));
    assert.ok(groups.rows.some(row=>row[1]===[label,'4B'].sort().join('/')+' · Blue'));
    assert.equal(plan.rows.find(row=>row[3]==='Music')[2],music.className);
    const file=recoveryPlan(context);
    assert.equal(file.reason,undefined);
    assert.equal(file.plan.schema,1);
    legacy.validate(structuredClone(file.plan));
    assert.deepEqual(file.plan.classes.map(c=>c.name).sort(),[label,'4B'].sort());
    const restored=restorePlan(structuredClone(file.plan),base);
    assert.deepEqual(restored.lessons,lessons);
    assert.deepEqual(restored.emptyClasses || [],known);
    assert.deepEqual(lessons,before);
  });
}

test('A class drop within a linked membership preserves the source and stays distinct from a standalone TG',()=>{
  const lessons=[music,group];
  const target={axis:'class',key:'4A',period:2};
  assert.equal(moveCard(lessons,music,2,null,target),lessons);
  const moved=moveCard(lessons,music,2,null,{...target,period:6});
  assert.equal(moved[0].className,music.className);
  assert.equal(moved[0].periods,'6');
  assert.throws(()=>moveCard(lessons,music,2,null,{...target,key:'4C'}),/shared/);
  assert.throws(()=>moveCard([...lessons,recess],music,2,null,{...target,period:5}),/recess/);
  const original=originalSlots(lessons,moved,names,undefined,['Pri 4A']);
  assert.deepEqual([...original.class.keys()],['Pri 4A','4B']);
  assert.match(original.class.get('Pri 4A').get(2)[0],/Music/);
  const alias={...music,className:'4A, 4B · Blue'};
  assert.equal(originalSlots([music],[alias],names).count,0);
  assert.equal(cardStatus([music])(alias,2),'Original');
  assert.equal(cardStatus([math])({...math,groupOnly:true},1),'Edited');
});

test('Group edits and suspensions match aliases without widening scope or duplicating markers',()=>{
  const red={...music,id:'red',className:'4A, 4B · Red',teachers:['two']};
  const lessons=[math,music,red,group];
  const target='Primary 4A,4B · Blue';
  assert.deepEqual(lessons.map(r=>matchesClass(r,target)),[false,true,false,false]);
  const edited=planBulkEdit(lessons,{group:target,action:'update',values:{venue:'Hall'}});
  assert.deepEqual(edited.rows.map(r=>r.venue),['','Hall','','']);
  assert.throws(()=>planBulkEdit(lessons,{group:target,action:'update',values:{className:'P4A / 4A'}}),/distinct/);
  const parked=suspendCards(lessons,'class',target,2,2,'Visit');
  const revised=suspendCards(parked,'class',music.className,2,2,'Training');
  assert.deepEqual(revised.filter(row=>row.pit).map(r=>r.id),['u']);
  assert.deepEqual(revised.filter(r=>r.mat).map(r=>[r.className,r.subject]),[[target,'Training']]);
  const both=suspendCards(revised,'class','4A',2,2,'Other');
  assert.equal(both.filter(r=>r.mat).length,2);
  assert.equal(both.find(r=>r.id==='g'),group);
});

test('Named custom classes resolve aliases consistently on rename and removal, including the Pit',()=>{
  const plan={customClasses:['4A'],lessons:[{...music,pit:true},group,marker,recess]};
  assert.throws(()=>changeClass(plan,{action:'rename',name:'4A',next:'4A'}),/different/);
  const renamed=changeClass(plan,{action:'rename',name:'4A',next:'Pri 4A'});
  assert.deepEqual(renamed.lessons.map(r=>r.className),['Pri 4A, 4B · Blue','4A','Pri 4A','Pri 4A']);
  const removed=changeClass(plan,{action:'delete',name:'4A'});
  assert.deepEqual(removed.lessons.map(r=>r.className),['4B · Blue','4A']);
  assert.equal(removed.lessons[1],group);
  assert.throws(()=>changeClass(plan,{action:'add',name:'Pri 4A'}),/already/);
  assert.throws(()=>changeClass(plan,{action:'rename',name:'4A',next:'P4B'}),/already/);
});

test('Recovery preserves alias spellings on lessons, markers and recess and rejects changed identities',()=>{
  const shared={...marker,id:'linked',className:music.className};
  const context={...base,lessons:[math,music,marker,shared,recess]};
  const {plan,reason}=recoveryPlan(context);
  assert.equal(reason,undefined);
  legacy.validate(structuredClone(plan));
  assert.deepEqual(restorePlan(plan,base).lessons,context.lessons);
  for (const alter of [
    p=>p.v2Groups[1].className='4D, 4B · Blue',
    p=>p.v2Groups[1].className='4A, 4B · Red',
    p=>p.mats[0].v2ClassName='4B',
    p=>p.v2Mats[0].className='4A · Blue',
    p=>p.tiles.find(t=>t.kind==='recess').v2ClassName='4B',
  ]) {
    const bad=structuredClone(plan);
    alter(bad);
    assert.throws(()=>restorePlan(bad,base),/changed|marker|recess/);
  }
});

test('Classic and workbook merge resolve one class row while keeping source spellings and duplicate checks',()=>{
  const file=classicPlan({...base,lessons:[math,music,marker,group]});
  const restored=restoreClassic(file,base);
  assert.deepEqual(restored.lessons.map(r=>r.className),[math.className,music.className,group.className,marker.className]);
  delete file.v2Groups;
  file.tiles[1].className='Primary 4A, 4B';
  const separate=restoreClassic(file,base);
  assert.equal(separate.lessons[1].className,'Primary 4A, 4B · Blue');
  assert.equal(separate.lessons[2].groupOnly,true);
  assert.equal(separate.lessons[3].className,'P4A');
  assert.equal(mergeWorkbook([math],[{...music,teachers:['two']}],['two']).length,2);
  const source={...math,className:'P4A'};
  const copy=mergeWorkbook([math],[source],['one']);
  assert.deepEqual(copy.map(r=>r.className),['P4A']);
  assert.throws(()=>mergeWorkbook([marker],[{...marker,id:'other',className:'4A',subject:'Other'}],[]),/duplicate/);
  file.customClasses=['4A','P4A'];
  assert.throws(()=>restoreClassic(file,base),/custom class/);
});

test('Pit cards, removed originals and visible class mats do not create extra rows or expose a private reason',()=>{
  const lessons=[{...math,pit:true},{...math,id:'pit',className:'5Z',pit:true},music,marker];
  const before=[math,{...music,className:'Pri 4A / 4B · Blue'}];
  const previous=originalSlots(before,lessons,names);
  const {rows,forms}=plannerGridRows(lessons,names,{previous:previous.class});
  assert.deepEqual(rows.map(r=>r.key),['4A','4B','5Z']);
  assert.equal(rows[0].cells.get(4)[0],marker);
  assert.equal(rows[2].cells.size,0);
  const sheets=staplerSheets({...base,lessons:lessons.filter(r=>!r.pit),classLabels:forms,before});
  assert.deepEqual(sheets[2].rows.map(r=>r[1]),['4A','4B']);
  assert.equal(sheets[2].rows[0][3],'Moved or removed');
  assert.equal(sheets[2].rows[0][6],'Suspended');
  assert.doesNotMatch(JSON.stringify(sheets),/Trip|5Z/);
});
