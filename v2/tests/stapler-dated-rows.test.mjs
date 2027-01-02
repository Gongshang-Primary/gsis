import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareRows,checkWorksheet,gridTotals,instructionStatus,notesBackup,restoreNotes} from '../public/stapler-dated-rows.js';
const date='2027-01-04';
const plan={
  date,count:17,knownClasses:['1A','1B','4Rp'],
  staff:[{id:'a',name:'Example One'},{id:'b',name:'Example Two'},{id:'c',name:'Example Three'}],
  lessons:[
    {id:'old',subject:'EL',className:'1A',venue:'Room 1',periods:'1,2,3',teachers:['a']},
    {id:'rest',subject:'Recess',className:'1A',periods:'4',defaultPeriods:'4',recess:true,teachers:[]},
    {id:'park',subject:'Art',className:'1B',periods:'2',pit:true,teachers:['c']},
    {id:'mat',subject:'Event',className:'',mat:'teacher',periods:'5',suspended:true,teachers:['c']},
  ],
};
const input=()=>({
  format:'gsis-stapler-rows-v1',date,mode:'replace',notes:['Hall opens at 07:30'],
  rows:[
    {ref:'B6',subject:'Gate duty',classes:[],teachers:['Example One'],periods:[2],venue:'Side gate',instruction:'Meet visitors'},
    {ref:'D7',subject:'Intro',classes:['1A','1B'],group:'Blue',teachers:['Example One','Example Two'],periods:[4,5]},
    {ref:'F4',recess:true,classes:['1A'],periods:[6]},
  ]
});
test('Private dated notes keep only the relevant planning aliases and exact duties',()=>{
  const source=input();
  source.rows[1].instruction='Line one\n准备材料';
  const result=prepareRows(source,plan);
  const p={...structuredClone(plan),...result,version:4,starts:Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+(i%2?':30':':00'))};
  p.staff[1].guest=true;
  p.staff[0].email='private@example.test';
  const file=notesBackup(p);
  assert.doesNotMatch(JSON.stringify(file),/private@example|Example Three|lessons|recess|\.xlsx/);
  assert.equal(file.version,4);
  const read=(file,overrides)=>restoreNotes(JSON.parse(JSON.stringify(file)),{...p,version:6,...overrides});
  assert.deepEqual(read(file),p.worksheet);
  const rows=p.lessons.flatMap(row=>row.periods==='4,5' ? ['4','5'].map(periods=>({...row,periods,id:'split'+periods})):[row]);
  assert.deepEqual(read(file,{lessons:rows}),p.worksheet);
  for(const change of [
    f=>f.date='2027-01-05',f=>f.format='gsis-stapler-rows-v1',f=>f.version=-1,
    f=>f.notes.push({}),f=>f.entries.push(f.entries[0]),f=>f.entries[0].instruction='',
    f=>f.entries[0].teachers[0].alias='c',f=>f.entries[0].teachers[0].name='Example Two',
    f=>f.entries[1].teachers[1].guest=false,f=>f.entries[1].teachers.reverse().pop(),
    f=>f.entries[0].times[0][1]='09:42',f=>f.entries[1].venue='Gym',f=>f.entries[1].className='1B',
    f=>f.entries[0].groupOnly=true,f=>f.entries[1].periods='4',f=>f.entries[0].id='wrong',
    f=>f.entries[0].teachers[0].email='unrelated',f=>{f.notes=[];f.entries=[];},
  ]) {
    const bad=structuredClone(file);
    change(bad);
    assert.throws(()=>read(bad));
  }
  for(const change of [
    s=>s.staff[1].guest=false,s=>s.staff[0].name='Different',s=>s.staff.push({id:'d',name:s.staff[0].name}),
    s=>s.starts[5]='09:32',s=>s.lessons.find(row=>row.subject==='Intro').pit=true,
    s=>s.lessons.find(row=>row.subject==='Intro').coverFor=['c'],
    s=>s.lessons.find(row=>row.subject==='Intro').coverRefs=[{}],
    s=>s.lessons.find(row=>row.subject==='Intro').periods='6,7'
  ]) {
    const other=structuredClone(p);
    change(other);
    assert.throws(()=>read(file,other));
  }
  assert.deepEqual(read(file),p.worksheet);
  const day={date,notes:['Only the morning'],entries:[]};
  assert.deepEqual(read(notesBackup({...p,worksheet:day})),day);
});

test('Grid totals distinguish team cards, multiple classes, classless duties and unverified groups',()=>{
  const file=input();
  file.rows.push({ref:'B9',subject:'Read',classes:[],group:'Blue, Green',teachers:['Example Three'],periods:[1,2]});
  const result=prepareRows(file,plan);
  assert.deepEqual(result.issues,[]);
  const {teachers,classes,groups,other,shared}=gridTotals(result.lessons,plan.knownClasses);
  assert.deepEqual([teachers,classes],[7,8]);
  const totals=gridTotals(result.lessons,plan.knownClasses);
  assert.deepEqual([totals.unassignedGroupPeriods,totals.otherPeriods,totals.sharedPeriods,totals.extraAppearances],[2,1,4,4]);
  assert.equal(classes,teachers-totals.unassignedGroupPeriods-totals.otherPeriods+totals.extraAppearances);
  assert.deepEqual(groups.map(r=>r.className),['Blue, Green']);
  assert.deepEqual(other.map(r=>r.subject),['Gate duty']);
  assert.deepEqual(shared.map(r=>r.subject),['Intro']);
  const joined=[{...shared[0],className:'1A/1B'}];
  assert.equal(gridTotals(joined,[]).classes,8);
  assert.equal(gridTotals(joined,['1A/1B']).classes,4);
  assert.equal(gridTotals([{...joined[0],suspended:true}]).teachers,0);
});

test('full dated rows preserve the snapshot, break origin, marker and Pit and keep instructions separate',()=>{
  const before=structuredClone(plan);
  const r=prepareRows(input(),plan);
  assert.deepEqual(r.issues,[]);
  assert.deepEqual(before,plan);
  assert.equal(r.lessons.length,5);
  for(const item of plan.lessons.slice(2))assert(r.lessons.includes(item));
  assert.equal(r.lessons.find(l=>l.recess).defaultPeriods,'4');
  assert.equal(r.lessons.find(l=>l.recess).periods,'6');
  const duty=r.lessons.find(l=>l.subject==='Gate duty');
  assert.equal(duty.className,'');
  assert.equal(duty.venue,'Side gate');
  assert(!('instruction' in duty));
  const shared=r.lessons.find(l=>l.subject==='Intro');
  assert.equal(shared.className,'1A, 1B · Blue');
  assert.deepEqual(shared.teachers,['a','b']);
  assert.deepEqual(r.worksheet.notes,['Hall opens at 07:30']);
  assert.equal(r.worksheet.entries[0].instruction,'Meet visitors');
  checkWorksheet(r.worksheet,date,r.lessons);
  const changed=structuredClone(r.lessons);
  changed.find(l=>l.subject==='Gate duty').teachers=['b'];
  assert.throws(()=>checkWorksheet(r.worksheet,date,changed));
  assert.deepEqual(instructionStatus(r.worksheet,changed),[false]);
});
test('overlay preserves all unlisted slots and classless TG and rejects partial team replacement',()=>{
  const f=input(); f.mode='overlay';f.rows=f.rows.slice(0,1);f.rows[0].group='Duty A';
  const result=prepareRows(f,plan);
  assert.deepEqual(result.issues,[]);
  assert.equal(result.lessons.find(l=>l.id==='old').periods,'1,3');
  assert.equal(result.lessons.find(l=>l.groupOnly).className,'Duty A');
  const prior=structuredClone(plan);prior.lessons[0].teachers.push('b');
  assert.match(prepareRows(f,prior).issues.join(' '),/shared/i);
});
test('no partial result on unresolved teachers, class, duplicates, timing, hidden fields or linked cover',()=>{
  for(const mutate of [
    f=>f.date='2027-01-05',f=>f.mode='',f=>f.rows[0].teachers=['Missing'],
    f=>f.rows[0].teachers=['Example One','Example One'],f=>f.rows[0].teachers=[],
    f=>f.rows[0].classes=['4Rs'],f=>f.rows[1].classes=['1A','1A'],f=>f.rows[0].room='Hall',
    f=>f.rows[0].periods=[1,3],f=>f.rows[0].periods=[17],f=>f.rows[0].periods=['2'],
    f=>f.rows[0].periods=[5],f=>f.rows[1].ref='B6',f=>f.rows.pop(),f=>f.rows[0].venue='x'.repeat(501),
    f=>f.rows[2].classes=['1B'],f=>f.rows[2].instruction='omit',f=>f.notes=[2],
    (f,p)=>p.staff.push({id:'other',name:'Example One'}),(f,p)=>p.lessons[0].coverFor=['b'],
  ]){
    const f=input(),p=structuredClone(plan);mutate(f,p);
    const r=prepareRows(f,p);
    assert.ok(r.issues.length,String(mutate));assert.equal(r.lessons,undefined);
  }
});

test('Classic teacher days replace only named days, even when an explicitly listed day is blank',()=>{
  const p=structuredClone(plan);
  for (const id of ['b','c']) p.lessons.push({...p.lessons[0],id:'old_'+id,teachers:[id]});
  const f=input();f.mode='teachers';f.represented=['Example One','Example Two'];f.rows=f.rows.slice(0,1);
  const got=prepareRows(f,p);
  assert.deepEqual(got.issues,[]);
  assert.deepEqual(got.lessons.filter(r=>r.subject==='EL').map(r=>r.teachers),[['c']]);
  f.represented=['Example Two'];
  assert.match(prepareRows(f,p).issues.join(' '),/represented/);
});

test('partial additions retain general notes and instructions outside the replaced periods',()=>{
  const p=structuredClone(plan);
  const f=input();
  const first=prepareRows(f,p);
  Object.assign(p,{lessons:first.lessons,worksheet:first.worksheet});
  const g=input();g.mode='overlay';g.notes=['Use foyer'];g.rows=[{...g.rows[0],ref:'H3',periods:[1],instruction:'Unlock first'}];
  const next=prepareRows(g,p);
  assert.deepEqual(next.issues,[]);
  assert.deepEqual(next.worksheet.notes,['Hall opens at 07:30','Use foyer']);
  assert.deepEqual(next.worksheet.entries.map(e=>e.instruction),['Unlock first','Meet visitors']);
  assert.throws(()=>checkWorksheet(next.worksheet,'2027-01-07',next.lessons));
});

test('a day of explicit blanks clears those active rows only and needs a nonempty teacher list',()=>{
  const p=structuredClone(plan);
  p.lessons.push({...p.lessons[0],id:'keep',teachers:['b']});
  const f={...input(),mode:'teachers',represented:['Example One'],rows:[],notes:[]};
  const result=prepareRows(f,p);
  assert.deepEqual(result.issues,[]);
  assert.deepEqual(result.removed.map(r=>r.id),['old']);
  assert.deepEqual(result.lessons,p.lessons.slice(1));
  for(const represented of [undefined,[],['Example One','Example One'],['Example']])
    assert.ok(prepareRows({...f,represented},p).issues.length);
  for(const mode of ['replace','overlay'])
    assert.ok(prepareRows({...input(),mode,rows:[]},p).issues.length);
});

test('an unrelated overlay preserves a changed duty as a dated note without assigning its instructions',()=>{
  const p=structuredClone(plan),initial=prepareRows(input(),p);
  Object.assign(p,{lessons:initial.lessons,worksheet:initial.worksheet});
  const duty=p.lessons.find(r=>r.subject==='Gate duty');
  duty.venue='Classroom';
  const f={...input(),notes:[],mode:'overlay',rows:[
    {ref:'H3',periods:[9],subject:'Duty',classes:[],teachers:['Example Two'],instruction:'Bring folder'},
  ]};
  const next=prepareRows(f,p);
  assert.deepEqual(next.issues,[]);
  assert.equal(next.archived,1);
  assert.deepEqual(next.worksheet.entries.map(e=>e.ref),['H3']);
  assert.match(next.worksheet.notes.at(-1),/B6.*Example One.*Gate duty.*Side gate.*\nMeet visitors/);
  assert.doesNotMatch(next.worksheet.notes.at(-1),/Classroom/);
  assert.deepEqual(instructionStatus(next.worksheet,next.lessons),[true]);
  assert.equal(initial.worksheet.entries[0].instruction,'Meet visitors');
  assert.throws(()=>checkWorksheet(initial.worksheet,date,p.lessons),/B6/);
  const repeat=prepareRows(f,{...p,...next});
  assert.deepEqual(repeat.worksheet.notes,next.worksheet.notes);
});

test('authoritative duty rows park omitted lessons and preserve every original identity and period',()=>{
  const p=structuredClone(plan);
  p.lessons.push({...p.lessons[0],id:'omitted',teachers:['c'],periods:'2,3'});
  const before=structuredClone(p),file={...input(),mode:'authoritative'};
  const result=prepareRows(file,p);
  assert.deepEqual(result.issues,[]);
  assert.deepEqual(p,before);
  assert.equal(result.assignments,5);
  assert.deepEqual(result.parked,[{...before.lessons[0],pit:true},{...before.lessons.at(-1),pit:true}]);
  assert.deepEqual(result.lessons.filter(r=>r.pit).map(r=>r.id),['park','old','omitted']);
  assert.ok(result.lessons.every(row=>row.pit || row.mat || !row.teachers.includes('c')));
  const again=prepareRows({...file,rows:file.rows.toReversed()},{...p,lessons:result.lessons});
  assert.deepEqual(again.issues,[]);
  assert.ok(again.unchanged);
  assert.deepEqual(again.parked,[]);
  assert.deepEqual(again.lessons,result.lessons);
  assert.ok(prepareRows({...file,rows:[file.rows[2]]},p).issues.length);
  assert.ok(prepareRows({...file,represented:['Example One']},p).issues.length);
});

test('recess checks match original class aliases, Pit occupancy and duration before accepting a full day',()=>{
  const p=structuredClone(plan),f={...input(),mode:'authoritative'};
  f.rows.pop();
  p.lessons[1].className='P1A';
  assert.match(prepareRows(f,p).issues.join(' '),/recess/);
  p.lessons[1].className='1A';
  p.lessons[1].pit=true;
  assert.deepEqual(prepareRows(f,p).issues,[]);
  f.rows.push(input().rows.at(-1));
  assert.match(prepareRows(f,p).issues.join(' '),/parked break/);
  delete p.lessons[1].pit;
  f.rows.at(-1).periods=[6,7];
  assert.match(prepareRows(f,p).issues.join(' '),/period times/);
});
