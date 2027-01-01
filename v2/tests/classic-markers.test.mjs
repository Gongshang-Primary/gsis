import test from 'node:test';
import assert from 'node:assert/strict';
import model from '../../shared/roster-stapler.js';
import {toClassic,importClassic,fromClassic} from '../public/classic-plan.js';
import {classicMarkers} from '../public/classic-markers.js';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';

const date='2099-01-05', schoolPeriodStarts=Object.values(defaultPeriodStarts);
const staff=['One','Two'].map((name,i)=>({name,id:'alias'+i}));
const card={id:'art',subject:'Art',teachers:['alias0'],periods:'2',className:'Dance',venue:'Room A',suspended:false};
const mat=(id,className,periods,subject='Trip')=>({id,mat:'class',teachers:[],className,periods,subject,venue:'',suspended:true});
const recess=(id,className,periods,defaultPeriods=periods)=>({
  id,className,periods,defaultPeriods,teachers:[],subject:'Recess',venue:'Room '+id,recess:true,suspended:false,
});
const data={date,schoolPeriodStarts,staff,version:7,canEdit:true,canApply:true,lessons:[
  card,
  mat('ordinary','4A','11-12'),
  mat('forms','P4 A/4B · Blue/Green;4D','2,4-5'),
  mat('group','4B · Dance','4-6','Practice'),
  mat('dance','Dance, 4B','2-3','Sports'),
  {...mat('teacher','','0,2,5-6'),mat:'teacher',teachers:['alias1']},
  recess('level','4A','4-5'),
  recess('individual','Dance','7-8','9-10'),
  {...recess('parked','Choir','5,6','7,8'),pit:true},
],customClasses:['Dance','Choir'],emptyClasses:['4A','4B'],startLessons:[card],
  token:'secret',currentAbsences:{reason:'confidential'},staffChoices:[{email:'unrelated@example.invalid'}]};
const expected={
  mats:[
    {id:'forms',target:'class',targetIds:['form:4a','form:4b'],periods:[2,4,5],reason:'Trip',group:'Blue/Green;4D'},
    {id:'group',target:'class',targetIds:['form:4b'],periods:[4,5,6],reason:'Practice',group:'Dance'},
    {id:'dance',target:'class',targetIds:['form:dance','form:4b'],periods:[2,3],reason:'Sports',group:''},
    {id:'teacher',target:'teacher',targetIds:['alias1'],periods:[0,2,5,6],reason:'Trip',group:''},
  ],
  breaks:[
    {id:'individual',classId:'form:dance',periods:[7,8],defaultPeriods:[9,10],venue:'Room individual',pit:false},
    {id:'parked',classId:'form:choir',periods:[5,6],defaultPeriods:[7,8],venue:'Room parked',pit:true},
  ],
};
const read=(plan,state=data)=>classicMarkers(plan,state,model);
const open=(state=data)=>toClassic(state,model);

test('Only extra markers appear, preserving aliases, groups, overlapping periods, gaps, rooms and parked breaks',()=>{
  const state={...data,canApply:false,canEdit:false};
  const plan=open(state);
  assert.deepEqual(plan.mats.map(m=>m.id),['ordinary']);
  assert.deepEqual(plan.tiles.filter(t=>t.kind==='recess').map(t=>t.v2Id),['level']);
  const before=structuredClone({plan,state});
  const markers=read(plan,state);
  assert.deepEqual(markers,expected);
  assert.doesNotMatch(JSON.stringify(markers),/secret|confidential|example.invalid/);
  markers.mats[0].targetIds.length=0;
  markers.breaks[0].periods.push(99);
  assert.deepEqual({plan,state},before);
  assert.deepEqual(read(plan,state),expected);
});

test('Current Classic identities survive rename, lesson move, undo, draft recovery and save',()=>{
  const plan=open();
  const rename=model.apply(plan,{type:'renameClass',classId:'form:dance',name:'Drama'});
  const moved=model.apply(rename,{type:'move',tileId:'block:art:0',teacherId:'alias1',period:13});
  assert.deepEqual(read(moved),expected);
  assert.deepEqual(read(plan),expected);
  const {lessons,setup}=fromClassic(moved,data,model);
  const recovered=importClassic(data,model,lessons,setup);
  const latest={...data,...setup,version:8,lessons};
  const changed=structuredClone(expected);
  changed.mats[2].targetIds[0]='form:drama';
  changed.breaks[0].classId='form:drama';
  assert.deepEqual(read(recovered),changed);
  assert.deepEqual(read(open(latest),latest),changed);
  assert.throws(()=>read(moved,latest),/changed/);
  assert.equal(lessons.find(r=>r.id==='art').periods,'13');
});

test('Classic mat edits and recess moves never duplicate a visible marker',()=>{
  const plan=open();
  const tile=plan.tiles.find(t=>t.kind==='recess');
  const moved=model.apply(plan,{type:'move',tileId:tile.id,period:13});
  const removed=model.apply(moved,{type:'removeMat',matId:'ordinary'});
  const added=model.apply(removed,{type:'suspend',target:'class',targetId:'form:4b',fromPeriod:4,toPeriod:5,reason:'Test'});
  assert.deepEqual(read(added),expected);
  const parked=model.apply(added,{type:'pit',tileId:tile.id});
  assert.deepEqual(read(parked),expected);
  const after=model.apply(parked,{type:'deleteClass',classId:'form:choir'});
  assert.deepEqual(read(after),{mats:expected.mats,breaks:expected.breaks.slice(0,1)});
  const conflict=model.apply(plan,{type:'move',tileId:'block:art:0',period:8});
  assert.throws(()=>read(conflict),/recess overlaps/);
});

test('An older literal class name is never split into unrelated forms, even during repair',()=>{
  const state={...data,startLessons:[],customClasses:['Music/Theatre','Dance;Art'],lessons:[
    mat('joined','Music/Theatre, Dance;Art, 4A/4B · Blue/Red;4D','5-6'),
    recess('break','Music/Theatre','8'),
  ]};
  const plan=open(state);
  const original={
    mats:[{id:'joined',target:'class',targetIds:['form:music/theatre','form:dance;art','form:4a','form:4b'],
      periods:[5,6],reason:'Trip',group:'Blue/Red;4D'}],
    breaks:[{id:'break',classId:'form:music/theatre',periods:[8],defaultPeriods:[8],venue:'Room break',pit:false}],
  };
  assert.deepEqual(read(plan,state),original);
  const changed=model.apply(plan,{type:'renameClass',classId:'form:music/theatre',name:'Drama'});
  assert.deepEqual(read(changed,state),original);
});

test('A reviewed import supplies the current markers independently of the saved plan',()=>{
  const state={...data,lessons:[]};
  const plan=importClassic(state,model,data.lessons);
  assert.deepEqual(read(plan,state),expected);
  assert.deepEqual(read(importClassic(data,model,[card])),{mats:[],breaks:[]});
});

test('A recognised form can have an individual break on a gapped P0 through P39 clock',()=>{
  const time=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
  const state={...data,startLessons:[],starts:Array.from({length:40},(_,i)=>time(420+15*i)),
    ends:Array.from({length:40},(_,i)=>time(430+15*i)),endOfDayMinutes:1080,
    formLevels:[{name:'4A',level:4}],lessons:[recess('late','Pri 4 A','38,39','1,2'),
      mat('day','4A','0,39','Excursion')]};
  const plan=open(state);
  assert.equal(plan.tiles.length,0);
  const before=read(plan,state);
  assert.deepEqual(before,{
    mats:[{id:'day',target:'class',targetIds:['form:4a'],periods:[0,39],reason:'Excursion',group:''}],
    breaks:[{id:'late',classId:'form:4a',periods:[38,39],defaultPeriods:[1,2],pit:false,venue:'Room late'}],
  });
  const changed=importClassic(state,model,[{...state.lessons[0],periods:'35,36',venue:'Canteen'},state.lessons[1]]);
  assert.deepEqual(read(changed,state),{mats:before.mats,breaks:[{...before.breaks[0],periods:[35,36],venue:'Canteen'}]});
  assert.deepEqual(read(plan,state),before);
});
