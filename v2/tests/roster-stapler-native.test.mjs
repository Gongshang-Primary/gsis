import test from 'node:test';
import assert from 'node:assert/strict';
import { nativePlan, restorePlan } from '../public/roster-stapler-native.js';

const date='2027-01-04';
const starts=Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));
const staff=[{id:'a',name:'One'},{id:'b',name:'Two'}];
const row={id:'m',periods:'2-3',className:'4A',subject:'Math',venue:'Hall',teachers:['a','b'],suspended:false};
const lessons=[row,{...row,id:'arch',periods:'',pit:true},{...row,id:'off',periods:'1',suspended:true}];
const context={date,starts,staff,lessons};
const clone=obj=>JSON.parse(JSON.stringify(obj));

test('Native cards restore grouped teachers, suspended periods, and unplaced lessons with no account details',()=>{
  const backup=nativePlan({...context,staff:staff.map(p=>({...p,email:'private@example.org'}))});
  assert.equal(backup.status,'draft');
  assert.ok(!JSON.stringify(backup).includes('private'));
  assert.equal(backup.tiles.filter(t=>t.location==='grid').length,4);
  const wrapped={schema:2,plan:{...clone(backup),status:'confirmed'},pending:{action:'apply'},date};
  const result=restorePlan(wrapped,context);
  assert.deepEqual(result,{lessons,warnings:[]});
  assert.deepEqual(restorePlan(clone(backup),{...context,staff:staff.slice().reverse()}),result);
});

function nativeFixture() {
  const teachers=[{staffId:'src1',name:'One',timetableName:'One'}];
  const classes=[{id:'class1',name:'4A',traditional:false}];
  const slots=[{period:0,startMinutes:420,endMinutes:450},{period:1,startMinutes:450,endMinutes:480}];
  const source={teacherId:'src1',classIds:['class1'],subject:'Math',period:1,venue:'Room',group:''};
  const tile={...source,kind:'lesson',id:'extra:1',location:'grid',source,baselineId:null};
  const baseline={teachers,classes,periods:slots,tiles:[],endOfDayMinutes:480,venues:[],parity:null,recessDefaults:[],subjectCategories:{}};
  return {...baseline,date,schema:1,baselineId:'day',baseline,status:'draft',tiles:[tile],mats:[]};
}

test('Old native Pit cards retain their source period, with explicit warnings about unsupported metadata',()=>{
  const plan=nativeFixture();
  Object.assign(plan.tiles[0],{period:null,location:'pit',group:'G',colour:'blue'});
  plan.mats.push({target:'teacher',targetId:'src1',fromPeriod:1,toPeriod:1,reason:'Assembly'});
  plan.tiles.push({kind:'recess',id:'r1',classIds:['class1'],teacherId:null,period:0,location:'grid'});
  const result=restorePlan(plan,context);
  assert.match(result.warnings.join(' '),/Class recess/);
  assert.equal(result.lessons[0].periods,'1');
  assert.equal(result.lessons[0].pit,true);
  assert.equal(result.lessons[1].mat,'teacher');
  assert.equal(result.lessons[1].subject,'Assembly');
  assert.equal(result.lessons[0].className,'4A · G');
  assert.match(result.warnings.join(' '),/group labels/);
  assert.match(result.warnings.join(' '),/colour/);
});

test('Wrong dates, staff ambiguity, custom timings, duplicate cards and mismatched indexes cannot replace a draft',()=>{
  const plan=nativeFixture();
  assert.throws(()=>restorePlan({...plan,date:'2027-01-05'},context),/another date/);
  assert.throws(()=>restorePlan({schema:2,date:'2027-01-05',plan},context),/another date/);
  assert.throws(()=>restorePlan(plan,{...context,staff:[]}),/unique current match/);
  assert.throws(()=>restorePlan(plan,{...context,staff:[...staff,{id:'c',name:'ONE'}]}),/unique current match/);
  assert.throws(()=>restorePlan(plan,{...context,starts:['07:01',...starts.slice(1)]}),/period times/);
  assert.throws(()=>restorePlan({...plan,tiles:plan.tiles.concat(plan.tiles)},context),/duplicate/);
  const modified=nativePlan(context);
  modified.tiles[0].subject='Different';
  assert.throws(()=>restorePlan(modified,context),/cards changed/);
  assert.throws(()=>nativePlan({...context,lessons:[row,{...row,id:'next'}]}),/more than one/);
});

test('Native export retains an empty custom class apart from baseline classes',()=>{
  const saved=nativePlan({...context,customClasses:['4B']});
  assert.ok(saved.classes.some(c=>c.name==='4B' && c.adhoc));
  assert.ok(saved.baseline.classes.every(c=>c.name!=='4B'));
  assert.deepEqual(restorePlan(saved,context).lessons,lessons);
  assert.deepEqual(restorePlan(nativePlan({...context,customClasses:['P4A']}),context).lessons,lessons);
  assert.throws(()=>nativePlan({...context,customClasses:['P4A'],emptyClasses:['4A']}),/distinct/);
});

test('Teaching groups with no linked class survive both native formats and cannot acquire a class silently',()=>{
  const only=lessons.map(l=>({...l,className:'5B, Blue',groupOnly:true}));
  const saved=nativePlan({...context,lessons:only});
  assert.deepEqual(saved.classes,[]);
  assert.ok(saved.tiles.every(t=>t.classIds.length===0 && t.group==='5B, Blue'));
  assert.deepEqual(restorePlan({schema:2,plan:clone(saved)},context).lessons,only);
  const legacy=clone(saved);
  delete legacy.v2Groups;
  assert.ok(restorePlan(legacy,context).lessons.every(l=>l.groupOnly && l.className==='5B, Blue'));
  const changed=clone(saved);
  changed.classes.push({id:'c',name:'5B, Blue'});
  changed.tiles[0].classIds=['c'];
  changed.tiles[0].group='';
  assert.throws(()=>restorePlan(changed,context));
  const switched=nativePlan({...context,lessons:[{...row,className:'5B',groupOnly:true}]});
  switched.classes.push({id:'c',name:'5B'});
  for(const tile of switched.tiles) Object.assign(tile,{classIds:['c'],group:''});
  assert.throws(()=>restorePlan(switched,context),/native cards changed/);
  assert.throws(()=>nativePlan({...context,lessons:[{...row,groupOnly:'true'}]}));
});

test('Offline snapshot preserves a group without a class and strips unrelated private fields',async()=>{
  const {staplerSnapshot}=await import('../public/suite-stapler.js');
  const {emptyDay}=await import('../public/suite-roster-policy.js');
  const day=emptyDay(date);
  day.lessons=[{...row,groupOnly:true,note:'Private lesson'}];
  day.staff=staff.map(p=>({...p,group:'EO',quota:1,available:'1-12',email:'private@example.org'}));
  const payload=clone(staplerSnapshot(day));
  assert.doesNotMatch(JSON.stringify(payload),/private/i);
  const restored=restorePlan(payload,context);
  assert.equal(restored.lessons[0].groupOnly,true);
  assert.equal(restored.lessons[0].className,row.className);
});

test('Legacy maximum sized subjects, venues and groups survive native recovery and the school day validator',async()=>{
  const {validatedStaplerLessons}=await import('../server/roster-stapler.mjs');
  const {schedule,emptyDay}=await import('../public/suite-roster-policy.js');
  for (const size of [120,121,500]) for (const standalone of [false,true]) {
    const original=nativeFixture();
    const values={subject:'课'.repeat(size),venue:'v'.repeat(size),group:'g'.repeat(size)};
    Object.assign(original.tiles[0],values,standalone?{classIds:[]}:{});
    const {lessons}=restorePlan(original,context);
    assert.equal(lessons[0].subject,values.subject);
    assert.equal(lessons[0].venue,values.venue);
    assert.equal(lessons[0].className,(standalone?'':'4A · ')+values.group);
    assert.equal(!!lessons[0].groupOnly,standalone);
    const validated=validatedStaplerLessons(date,staff,lessons);
    assert.deepEqual(restorePlan(clone(nativePlan({...context,lessons:validated})),context).lessons,validated);
    schedule({...emptyDay(date),staff:staff.map(p=>({...p,group:'EO',available:'0-16',quota:'5'})),lessons:validated});
  }
});

test('Reject invalid native text with a card position and field, leaving the source intact',async()=>{
  const {validatedStaplerLessons}=await import('../server/roster-stapler.mjs');
  for (const name of ['subject','venue','group']) {
    const original=nativeFixture();
    original.tiles[0][name]='x'.repeat(501);
    const copy=clone(original);
    assert.throws(()=>restorePlan(original,context),new RegExp('card 1.*'+name+'.*500','i'));
    assert.deepEqual(original,copy);
    const override=name==='group'?{className:'4A · '+'x'.repeat(501)}:{[name]:'x'.repeat(501)};
    assert.throws(()=>validatedStaplerLessons(date,staff,[{...row,...override}]));
  }
  assert.throws(()=>validatedStaplerLessons(date,staff,[{...row,className:'A'.repeat(121)}]));
});

test('compact V2 recovery fits a school day with long multilingual labels without enlarging other formats',async()=>{
  const {recoveryPlan,recoveryBlob,checkRecoverySize,maxRecoveryBytes}=await import('../public/roster-stapler-native.js');
  const staff=Array.from({length:140},(_,i)=>({id:'private_'+i,name:'Teacher '+i}));
  const lessons=staff.flatMap(({id},i)=>Array.from({length:14},(_,p)=>({
    id:'lesson'+i+'_'+p,periods:String(p),teachers:[id],subject:'文'.repeat(500),
    venue:'室'.repeat(500),className:'4A · '+'語'.repeat(500),suspended:false
  })));
  const options={date,starts,staff,lessons};
  const {plan,reason}=recoveryPlan(options);
  assert.ok(reason);
  const file=recoveryBlob(plan);
  assert.ok(file.size>8*1024*1024 && file.size<maxRecoveryBytes);
  const raw=await file.text();
  assert.ok(!raw.includes('private_'));
  const payload=JSON.parse(raw);
  checkRecoverySize(payload,file.size);
  assert.deepEqual(restorePlan(payload,options).lessons,lessons);
  assert.throws(()=>checkRecoverySize(payload,maxRecoveryBytes+1),/32 MiB/);
  assert.throws(()=>checkRecoverySize({format:'other'},file.size),/8 MiB/);
});
