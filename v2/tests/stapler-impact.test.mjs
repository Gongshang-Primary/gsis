import assert from 'node:assert/strict';
import test from 'node:test';
import legacy from '../../shared/roster-stapler.js';
import {impactReport} from '../public/stapler-impact.js';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';

const staff=['Ada','Bo','Cal'].map(name=>({id:'alias_'+name,name}));
const [a,b,c]=staff.map(p=>p.id);
const initialTiming={starts:Object.values(defaultPeriodStarts)};
const card={id:'lesson',subject:'Art',venue:'Hall',className:'4A, 4B · Red',teachers:[a,b],periods:'0-2'};
const base={canEdit:true,canApply:false,startLinksVerified:true,staff,initialTiming,startLessons:[card]};
const plan={staff,timing:initialTiming,school:initialTiming};
const review=(lessons,state=base,adjust={})=>impactReport({...plan,...adjust,lessons,state},'start');

test('Split, regrouped and reordered cards do not multiply teacher and time changes',()=>{
  const split=[{...card,id:'one',periods:'0',teachers:[b,a],className:'P4A / Pri 4B · Red'},
    ...[a,b].map(id=>({...card,teachers:[id],periods:'1-2',id}))];
  assert.deepEqual(review(split).rows,[]);
  const result=review([split[0],split[1],{...split[2],venue:'Studio'}]);
  assert.deepEqual(result.rows.map(r=>[r.teacher,r.time,r.kind]),[
    ['Bo','07:30 to 08:00','Changed'],['Bo','08:00 to 08:30','Changed']]);
  assert.match(result.rows[0].before,/Hall/);
  assert.match(result.rows[0].after,/Studio/);
  assert.doesNotMatch(JSON.stringify(result),/alias_|lesson/);
});

test('A new teacher changes two cells. A shared lesson only affects teachers whose actual cells changed',()=>{
  const changed=review([{...card,periods:'0,2'},{...card,id:'sub',periods:'1',teachers:[c,a],coverFor:[b,a]}]);
  assert.deepEqual(changed.rows.map(r=>[r.teacher,r.kind]),[['Bo','Removed'],['Cal','Added']]);
  assert.equal(changed.rows[0].after,'Empty');
  assert.equal(changed.rows[1].before,'Empty');
  const original={...card,className:'4A',periods:'0',teachers:[a]};
  const tg=review([{...original,groupOnly:true}],{...base,startLessons:[original]});
  assert.equal(tg.rows[0].kind,'Changed');
  assert.match(tg.rows[0].after,/TG 4A/);
  assert.doesNotMatch(tg.rows[0].before,/TG/);
});

test('Parked cards, suspension reasons, notes and recess markers do not appear in a teaching slot',()=>{
  const rows=review([{...card,pit:true},{...card,suspended:true},{...card,mat:'teacher',subject:'Private'},
    {...card,recess:true,teachers:[],subject:'Recess'}]);
  assert.equal(rows.rows.length,6);
  assert.ok(rows.rows.every(r=>r.kind==='Removed'));
  assert.doesNotMatch(JSON.stringify(rows),/Private|Recess|alias_/);
  const added=review([{...card,note:'Private',subject:'New',periods:'0'}],{...base,startLessons:[]});
  assert.equal(added.rows.length,2);
  assert.doesNotMatch(JSON.stringify(added),/Private/);
});

test('Only identical time intervals align. Retiming creates a removal and addition even with the same period number',()=>{
  const start={...card,teachers:[a],periods:'1'};
  const state={...base,startLessons:[start]};
  const timing={starts:['07:30'],ends:['08:00'],endOfDayMinutes:480};
  const next={...start,periods:'0'};
  assert.deepEqual(review([next],state,{timing}).rows,[]);
  const changed=review([{...next,subject:'English'}],state,{timing}).rows;
  assert.equal(changed.length,1);
  assert.match(changed[0].before,/P1/);
  assert.match(changed[0].after,/P0/);
  const later=review([next],state,{timing:{...timing,ends:['07:55']}});
  assert.deepEqual(later.rows.map(r=>[r.time,r.kind]),[['07:30 to 07:55','Added'],['07:30 to 08:00','Removed']]);
});

test('Decline uncertain teacher matches, timing gaps and overlapping bookings without inventing totals',()=>{
  for (const [state,adjust,lessons] of [
    [{...base,startLinksVerified:false}],[{...base,startLinksVerified:undefined}],[{...base,initialTiming:undefined}],
    [base,{timing:{starts:['07:30']}}],[base,{timing:{starts:['07:30'],ends:['08:30'],endOfDayMinutes:510}}],
    [base,{staff:[staff[0]]}],[base,{staff:[staff[0],{...staff[1],name:' ADA '}]}],
    [base,{},[card,card]],[base,{},[{...card,periods:'38'}]],
  ]) {
    const result=review(lessons || [card],state,adjust);
    assert.ok(result.issue);
    assert.equal(result.rows,undefined);
  }
});

test('Only an authorised manager gets the operational comparison. A missing alias never falls back to a name',()=>{
  const state={...base,get operational(){throw Error('Restricted');}};
  const input={...plan,state,lessons:[card]};
  assert.deepEqual(impactReport(input,'start').rows,[]);
  assert.equal(impactReport(input,'roster'),null);
  assert.equal(impactReport({...input,state:{...base,canEdit:false}},'start'),null);
  const manager={...base,canApply:true,operationalStaff:staff,operational:[{...card,venue:'Lab'}]};
  const roster=changes=>impactReport({...input,state:{...manager,...changes}},'roster');
  assert.equal(roster({}).rows.length,6);
  assert.match(roster({}).rows[0].before,/Lab/);
  assert.ok(roster({operationalStaff:[{id:'another',name:'Ada'},staff[1]]}).issue);
  assert.ok(roster({operationalStaff:[{id:a,name:'Someone else'},staff[1]]}).issue);
  assert.ok(roster({operationalStaff:undefined}).issue);
  assert.ok(impactReport({...input,state:manager,school:undefined},'roster').issue);
  const school={...initialTiming,stale:true};
  assert.match(impactReport({...input,state:manager,school},'roster').issue,/Refresh Roster/);
  assert.match(review([card],base,{timing:school}).issue,/Refresh Roster/);
  assert.deepEqual(impactReport({...input,state:manager,school},'start').rows,[]);
});

test('Legacy cell differences and V2 agree on teacher changes, a changed room and an unchanged period',()=>{
  const periods=initialTiming.starts.map((_,period)=>({period,startMinutes:420+30*period,endMinutes:450+30*period}));
  const teachers=staff.map(({id:staffId,name})=>({staffId,name,cells:periods.map(()=>['','','',''])}));
  for (const person of teachers.slice(0,2)) for (const n of [0,1,2]) person.cells[n]=['Art','4A, 4B','Hall','Red'];
  const day={date:'2099-01-05',id:'start',periods,teachers,formClasses:[],recesses:[]};
  const start=legacy.create(day);
  const id=(teacher,n)=>start.tiles.find(t=>t.teacherId===teacher && t.period===n).id;
  const moved=legacy.apply(start,{type:'move',tileId:id(a,0),teacherId:c,period:0});
  const edited=legacy.apply(moved,{type:'edit',tileId:id(b,1),patch:{venue:'Lab'}});
  const differences=legacy.comparison(edited,day).differences;
  const result=review([{...card,periods:'0',teachers:[b,c]},{...card,periods:'1',teachers:[a]},
    {...card,periods:'1',teachers:[b],venue:'Lab'},{...card,periods:'2'}]);
  assert.equal(differences.length,3);
  assert.deepEqual(result.rows.map(r=>[r.teacher,r.time,r.kind.toLowerCase()]),
    differences.map(d=>[d.name,initialTiming.starts[d.period]+' to '+initialTiming.starts[d.period+1],d.kind]));
});

test('Custom P39 has a real end time and an unverified school slot cannot borrow it',()=>{
  const at=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
  const timing={starts:Array.from({length:40},(_,i)=>at(420+20*i)),ends:Array.from({length:40},(_,i)=>at(440+20*i)),endOfDayMinutes:1220};
  const lesson={...card,teachers:[a],periods:'39'};
  const state={...base,startLessons:[lesson],initialTiming:timing,canApply:true,operationalStaff:staff,operational:[lesson]};
  const lessons=[{...lesson,venue:'New room'}];
  assert.equal(review(lessons,state,{timing}).rows[0].time,'20:00 to 20:20');
  assert.ok(impactReport({state,lessons,staff,timing,school:initialTiming},'roster').issue);
});
