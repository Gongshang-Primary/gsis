import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import model from '../../shared/roster-stapler.js';
import {fromClassic,importClassic,toClassic} from '../public/classic-plan.js';
import {recoveryPlan,restorePlan} from '../public/roster-stapler-native.js';
import {emptyDay} from '../public/suite-roster-policy.js';
import {readRoster,writeRoster} from '../server/suite-roster-storage.mjs';
import {setupOptions} from '../server/wa-settings.mjs';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';
import {stapler} from '../server/roster-stapler.mjs';

const date='2099-01-05', schoolPeriodStarts=Object.values(defaultPeriodStarts);
const staff=['One','Two','Three'].map((name,i)=>({name,id:'T'+i}));
const card={id:'music',className:'4A/4B · Blue',subject:'Music',venue:'Hall',teachers:['T0','T1'],periods:'1-3',suspended:false};
const lesson=(id,patch)=>({...card,id,...patch});
const recess=(id,name)=>({id,subject:'Recess',venue:'Room',className:name,recess:true,teachers:[],
  periods:'4,5',defaultPeriods:'4,5',suspended:false});
const data={date,schoolPeriodStarts,staff,version:3,startLinksVerified:true,canApply:true,canEdit:true,startLessons:[card],lessons:[card]};
const to=(value=data)=>toClassic(value,model);
const save=(plan,value=data)=>fromClassic(plan,value,model);
const apply=(plan,cmd)=>model.apply(plan,cmd);
const move=(plan,tile,period,extra={})=>apply(plan,{type:'move',tileId:tile.id,period,...extra});
const copy=value=>JSON.parse(JSON.stringify(value));

test('The actual Classic model opens an independent plan with teacher aliases, times and exact original comparisons',()=>{
  const original=structuredClone(data);
  const plan=to({...data,parity:'odd',token:'private',currentAbsences:[{reason:'medical'}]});
  assert.equal(model.validate(plan),plan);
  assert.deepEqual(plan.teachers.map(t=>t.staffId),staff.map(t=>t.id));
  assert.deepEqual(plan.classes.map(c=>c.name),['4A','4B']);
  assert.equal(plan.tiles.length,6);
  assert.equal(plan.v2ComparisonTiles.length,6);
  assert.equal(plan.baseline.tiles.length,6);
  assert.deepEqual(plan.periods[0],{period:0,startMinutes:420,endMinutes:450,start:'07:00',end:'07:30'});
  assert.deepEqual(model.ghosts(plan),[]);
  assert.deepEqual(model.changes(plan),[]);
  assert.doesNotMatch(JSON.stringify(plan),/private|medical/);
  assert.deepEqual(save(copy(plan),{...data,parity:'odd'}),{lessons:data.lessons});
  assert.deepEqual(data,original);
});

test('Moving one card splits only the selected assignment and leaves the remaining team and original ID intact',()=>{
  const plan=model.canonical(to());
  const changed=move(plan,plan.tiles[0],8);
  assert.deepEqual(model.ghosts(changed).map(t=>[t.teacherId,t.period]),[['T0',1]]);
  const result=save(changed);
  assert.deepEqual(save(changed),result);
  assert.equal(new Set(result.lessons.map(r=>r.id)).size,3);
  assert.deepEqual(result.lessons.find(r=>r.id===card.id),{...card,periods:'2,3'});
  const reopened=to({...data,...result});
  assert.equal(reopened.tiles.length,6);
  assert.deepEqual(model.effectiveDay(reopened).teachers.map(t=>t.cells),model.effectiveDay(changed).teachers.map(t=>t.cells));
  assert.ok(result.lessons.every(r=>r.className===card.className));
});

function transferFromP2(input) {
  const plan=to(input);
  return move(plan,plan.tiles.find(t=>t.period===2 && t.teacherId===input.staff[0].id),8,
    {teacherId:input.staff[2].id});
}

function checkTransfer(plan) {
  const [first,,third]=plan.teachers.map(t=>t.staffId);
  const moved=plan.tiles.find(t=>t.teacherId===third && t.period===8);
  assert.equal(model.tileState(plan,moved),'transfer');
  assert.deepEqual([moved.source.teacherId,moved.source.period],[first,2]);
  assert.deepEqual(model.ghosts(plan).map(t=>[t.teacherId,t.period]),[[first,2]]);
  assert.equal(plan.tiles.filter(t=>model.tileState(plan,t)==='original').length,5);
  assert.equal(new Set(plan.baseline.tiles.map(t=>t.id)).size,6);
  const account=model.accounting(plan).find(r=>r.staffId===third);
  assert.deepEqual(account.reliefPeriods,[8]);
  assert.equal(account.transfers[0].sourceTeacherId,first);
}

test('A split transfer retains its dated source in the draft and on reopen without creating imported cover',()=>{
  const changed=transferFromP2(data);
  checkTransfer(changed);
  const {lessons}=save(changed);
  assert.ok(lessons.every(r=>!r.coverFor && !r.coverRefs && r.id.length<=54));
  assert.deepEqual(lessons.find(r=>r.id===card.id),{...card,periods:'1,3'});
  const retained=importClassic(data,model,copy(lessons));
  checkTransfer(retained);
  assert.deepEqual(save(retained),{lessons});
  const options={date,lessons,staff,starts:schoolPeriodStarts};
  const file=recoveryPlan(options).plan;
  const recovered=restorePlan(copy(file),options);
  checkTransfer(importClassic(data,model,recovered.lessons));
  const read={...data,lessons:copy(lessons).reverse()};
  const reopened=to(read);
  checkTransfer(reopened);
  assert.deepEqual(save(reopened,read),{lessons:read.lessons});
});

test('Two moves from the same team, teacher-only and period-only changes retain the correct source',()=>{
  const baseline=to();
  const original=baseline.tiles.find(t=>t.teacherId==='T0' && t.period===2);
  const transfer=move(baseline,original,2,{teacherId:'T2'});
  const period=move(baseline,original,8);
  const first=move(baseline,original,9,{teacherId:'T2'});
  const second=move(first,first.tiles.find(t=>t.teacherId==='T0' && t.period===3),8,{teacherId:'T2'});
  for (const changed of [transfer,period,second]) {
    const fields=p=>p.tiles.map(t=>[t.teacherId,t.period,t.source.teacherId,t.source.period,model.tileState(p,t)]).sort();
    const {lessons}=save(changed);
    const reopened=to({...data,lessons});
    assert.deepEqual(fields(reopened),fields(changed));
  }
  assert.deepEqual(save(baseline),{lessons:[card]});
});

test('Placing a single parked team member retains every original cell through successive saves',()=>{
  for (const member of ['T0','T1']) for (const period of [1,2,3]) {
    let read={...data,lessons:[{...card,pit:true}]};
    let plan=to(read);
    const fields=p=>p.tiles.map(t=>[t.teacherId,t.period,t.location,t.source.teacherId,t.source.period,model.tileState(p,t)]).sort();
    const order=[member,member==='T0'?'T1':'T0'].flatMap(who=>
      [0,1,2].map(offset=>[who,(period+offset-1)%3+1]));
    for (const [index,[who,slot]] of order.entries()) {
      const tile=plan.tiles.find(t=>t.teacherId===who && t.source.period===slot);
      const placed=move(plan,tile,9+index,{teacherId:'T2'});
      const {lessons}=save(placed,read);
      read={...read,version:read.version+1,lessons:copy(lessons).reverse()};
      plan=to(read);
      assert.equal(plan.v2ComparisonTiles.length,6);
      assert.equal(plan.baseline.tiles.length,6,JSON.stringify(lessons));
      assert.deepEqual(fields(plan),fields(placed));
      assert.deepEqual(save(plan,read),{lessons:read.lessons});
    }
  }
});

test('Several parked periods move before one save without merging their source identities',()=>{
  for(const teachers of [['T0'],['T1'],['T0','T1']]) for(const targets of [[8,9],[9,8],[9,8,7]]) {
    const input={...data,lessons:[{...card,pit:true}]};
    let plan=to(input);
    for (const [i,destination] of targets.entries()) for (const id of teachers) {
      const tile=plan.tiles.find(t=>t.source.period===i+1 && t.teacherId===id);
      plan=move(plan,tile,destination);
    }
    const {lessons}=save(plan,input);
    const read={...input,version:input.version+1,lessons:copy(lessons).reverse()};
    const reopened=to(read);
    assert.equal(reopened.baseline.tiles.length,6,JSON.stringify(lessons));
    for(const tile of reopened.tiles.filter(t=>t.location==='grid')) {
      assert.equal(tile.source.period,targets.indexOf(tile.period)+1);
      assert.equal(tile.source.teacherId,tile.teacherId);
    }
    for(const row of lessons.filter(r=>!r.pit))assert.deepEqual(row.teachers,teachers);
    assert.deepEqual(save(reopened,read),{lessons:read.lessons});
  }
});

test('A reopened team can split again without reassigning a card to the period it moves into',()=>{
  for (const remainder of [false,true])
  for (const who of ['T0','T1']) for(const from of [8,9]) for(const destination of [12,from===8 ? 2 : 1,'Studio']) {
    const initial=remainder?card:{...card,periods:'1,2'};
    let read={...data,startLessons:[initial],lessons:[{...initial,pit:true}]};
    let plan=to(read);
    for(const tile of plan.tiles)if(tile.source.period<3)plan=move(plan,tile,tile.source.period+7);
    const count=plan.tiles.length;
    read={...read,...save(plan,read),version:4};
    plan=to(read);
    const target=plan.tiles.find(t=>t.teacherId===who && t.period===from);
    const edited=destination==='Studio'
      ? apply(plan,{type:'edit',tileId:target.id,patch:{venue:destination}})
      : move(plan,target,destination);
    const {lessons}=save(edited,read);
    const next={...read,version:5,lessons:copy(lessons).reverse()};
    const reopened=to(next);
    const msg=JSON.stringify({who,from,destination,lessons});
    assert.equal(reopened.v2ComparisonTiles.length,count);
    assert.equal(reopened.baseline.tiles.length,count-Number(destination==='Studio'),msg);
    for(const tile of reopened.tiles) {
      if(tile.venue==='Studio') {assert.equal(tile.baselineId,null);continue;}
      const prior=edited.tiles.find(t=>t.teacherId===tile.teacherId && t.period===tile.period);
      assert.deepEqual(tile.source,prior.source,msg);
    }
    assert.deepEqual(save(reopened,next),{lessons:next.lessons});
  }
});

test('A parked split needs its exact original anchor, unchanged content and a unique destination',()=>{
  const read={...data,lessons:[{...card,pit:true}]};
  const plan=to(read);
  const {lessons}=save(move(plan,plan.tiles[0],9,{teacherId:'T2'}),read);
  const peer=lessons.find(r=>r.pit && r.id!==card.id);
  const other=lessons.filter(r=>r!==peer);
  const variants=[
    {teachers:['T2']},{periods:'12'},{venue:'Studio'},{subject:'Art'},
    {className:'4A · Blue'},{id:peer.id.replace(date,'2099-01-06')},
  ];
  for (const patch of variants) {
    const split={...peer,...patch};
    const reopened=to({...read,lessons:[...other,split]});
    const tile=reopened.tiles.find(t=>t.id==='block:'+split.id+':0');
    assert.equal(tile.baselineId,null,JSON.stringify(patch));
  }
  for (const state of [{startLinksVerified:false},{startLinksVerified:undefined},
    {lessons:lessons.filter(r=>r.id!==card.id)}]) {
    const reopened=to({...read,lessons,...state});
    assert.equal(reopened.tiles.find(t=>t.id==='block:'+peer.id+':0').baselineId,null);
  }
});

test('Similar assignments, changed content, missing evidence and unverified links cannot claim a transfer',()=>{
  const {lessons}=save(transferFromP2(data));
  const moved=lessons.find(r=>r.periods==='8');
  const kept=lessons.filter(r=>r!==moved);
  const edited=patch=>[...kept,{...moved,...patch}];
  for (const state of [
    {lessons:edited({id:'classic_999'})},
    {lessons:edited({subject:'Art'})},
    {lessons:edited({venue:'Gym'})},
    {lessons:edited({className:'4A/4B · Green'})},
    {lessons:edited({className:'4A · Blue'})},
    {lessons:edited({periods:'8,9'})},
    {lessons:edited({teachers:['T2','T1']})},
    {lessons:lessons.filter(r=>r.id!==card.id)},
    {lessons:lessons.map(r=>r.id===card.id ? {...r,subject:'Art'} : r)},
    {lessons:[...lessons.map(r=>r.id===card.id ? {...r,id:'replacement'} : r),
      {...card,periods:'13',teachers:['T2']}]},
    {lessons:[...lessons,{...moved,id:'duplicate',periods:'9'}].map(r=>r.id===card.id ? {...r,periods:'1,3,14'} : r)},
    {lessons:[card,moved]},
    {startLinksVerified:false},{startLinksVerified:undefined,initialised:true,canViewPast:true},
    {date:'2099-01-06'},
    {initialTiming:{starts:schoolPeriodStarts.map(s=>s.replace(/0$/,'5'))}},
    {lessons:[{...card,teachers:['T2'],periods:'2',subject:'Other'}]},
  ]) {
    const plan=to({...data,lessons,...state});
    assert.ok(plan.tiles.every(t=>model.tileState(plan,t)!=='transfer'),JSON.stringify(state));
  }
});

test('Every member of an intact moved team keeps the same teacher and original slot',()=>{
  const start=lesson('team',{periods:'4'});
  const plan=to({...data,startLessons:[start],lessons:[{...start,periods:'7',teachers:['T1','T0']}]});
  assert.deepEqual(plan.tiles.map(t=>[t.teacherId,t.source.teacherId,t.source.period]),[['T1','T1',4],['T0','T0',4]]);
  assert.equal(model.ghosts(plan).length,2);
});

test('A group may become a standalone TG, then a new shared membership with the same name',()=>{
  let plan=to();
  const tileId=plan.tiles[0].id;
  plan=apply(plan,{type:'edit',tileId,patch:{classIds:[],group:'4A',teacherId:'T2',subject:'Art'}});
  let edited=save(plan).lessons.find(r=>r.subject==='Art');
  assert.deepEqual(edited.teachers,['T2']);
  assert.equal(edited.groupOnly,true);
  assert.equal(edited.className,'4A');
  plan=apply(plan,{type:'edit',tileId,patch:{classIds:['form:4b','form:4a'],group:'Green'}});
  edited=save(plan).lessons.find(r=>r.subject==='Art');
  assert.equal(edited.groupOnly,undefined);
  assert.equal(edited.className,'4B, 4A · Green');
});

test('Existing Pit, plain suspension, grouped mats, custom breaks, unplaced cards and empty forms survive ordinary edits',()=>{
  const pit=lesson('p',{teachers:['T2'],periods:'1,3',pit:true});
  const suspended=lesson('s',{teachers:['T2'],periods:'5',suspended:true});
  const mat=lesson('m',{teachers:[],periods:'2,4',mat:'class',suspended:true});
  const extra=recess('custom','4 Dance');
  const input={...data,lessons:[card,pit,mat,suspended,extra],customClasses:['4 Dance'],emptyClasses:['Orchid']};
  const plan=to(input);
  assert.match(plan.warnings.join(' '),/individual breaks/);
  assert.match(plan.warnings.join(' '),/Suspended lessons/);
  assert.deepEqual(save(copy(plan),input).lessons,input.lessons);
  const moved=move(plan,plan.tiles.find(t=>t.id==='block:s:0'),7);
  assert.deepEqual(save(moved,input).lessons,[card,pit,mat,{...suspended,suspended:false,periods:'7'},extra]);
  const add=apply(plan,{type:'addTile',tile:{teacherId:'T0',subject:'Duty',classIds:[]},quantity:2});
  const output=save(add,input).lessons;
  assert.deepEqual(output.slice(0,5),input.lessons);
  assert.deepEqual(output.slice(5).map(t=>[t.pit,t.periods]),[[true,''],[true,'']]);
});

test('A class mat parks the chosen cards, retains a stable marker and allows removal',()=>{
  const mark={type:'suspend',target:'class',targetId:'form:4a',fromPeriod:1,toPeriod:2,reason:'Assembly'};
  const plan=apply(to(),mark);
  const result=save(plan);
  assert.equal(result.lessons.filter(r=>r.pit).length,1);
  assert.equal(result.lessons.find(r=>r.pit).periods,'1,2');
  const marker=result.lessons.find(r=>r.mat);
  assert.deepEqual([marker.className,marker.subject,marker.periods],['4A','Assembly','1-2']);
  const input={...data,...result};
  const changed=apply(to(input),{...mark,reason:'Changed'});
  const updated=save(changed,input).lessons.find(r=>r.mat);
  assert.deepEqual(updated,{...marker,subject:'Changed'});
  const removed=apply(changed,{type:'removeMat',matId:marker.id});
  assert.equal(save(removed,input).lessons.some(r=>r.mat),false);
});

test('Classic places a parked break from two fifteen minute periods into one, reopens and resets it',()=>{
  const input={...data,starts:['07:00','07:30','08:00','08:15','08:30','09:00'],
    ends:['07:30','08:00','08:15','08:30','09:00','09:30'],endOfDayMinutes:570,
    emptyClasses:['4A'],formLevels:[{name:'4A',level:4}],
    lessons:[lesson('m',{periods:'4',teachers:['T0'],className:'4A'}),
      {...recess('break','4A'),periods:'2,3',defaultPeriods:'2,3',pit:true}]};
  const plan=to(input);
  const tileId=plan.tiles.find(t=>t.kind==='recess').id;
  const moved=apply(plan,{type:'recessMove',tileId,period:4});
  const saved=save(moved,input);
  const [music,marker]=saved.lessons;
  assert.equal(music.pit,true);
  assert.deepEqual(marker,{...recess('break','4A'),periods:'4',defaultPeriods:'2,3'});
  const next={...input,...saved,version:4};
  const reopened=to(next);
  const reset=save(apply(reopened,{type:'resetRecesses'}),next);
  assert.deepEqual(reset.lessons,[music,{...marker,periods:'2,3'}]);
});

test('Classic recess cohort moves respect explicit form records and preserve rooms, defaults and Pit state',()=>{
  const input={...data,emptyClasses:['4A','Orchid'],formLevels:['4A','Orchid'].map(name=>({name,level:4})),
    lessons:[card,recess('r1','4A'),recess('r2','Orchid')]};
  const plan=to(input),[group]=model.recessGroups(plan);
  assert.deepEqual(group.classIds,['form:4a','form:orchid']);
  const changed=apply(plan,{type:'recessLevelMove',tileId:group.tileId,period:6});
  const saved=save(changed,input);
  assert.deepEqual(saved.lessons.slice(1),input.lessons.slice(1).map(r=>({...r,periods:'6,7'})));
  const parked=apply(changed,{type:'pit',tileId:group.tileId});
  assert.equal(save(parked,input).lessons.find(r=>r.id==='r1').pit,true);
  const reset=apply(parked,{type:'resetRecesses'});
  assert.deepEqual(save(reset,input).lessons,input.lessons);
  const partial={...input,lessons:input.lessons.slice(0,2)};
  const hidden=to(partial);
  assert.match(hidden.warnings.join(' '),/individual breaks/);
  assert.deepEqual(save(hidden,partial).lessons,partial.lessons);
  assert.throws(()=>save(move(hidden,hidden.tiles[0],4),partial),/overlap/i);
});

test('A protected replacement, its original and its displaced card cannot be edited through ordinary Classic moves',()=>{
  const original=lesson('old',{periods:'7',teachers:['T0']});
  const cover=lesson('cover',{periods:'8',teachers:['T1'],coverFor:['T0'],coverRefs:[{period:7,original:'old'}]});
  const displaced=lesson('displaced',{periods:'9',teachers:['T2'],pit:true});
  const team=lesson('team',{periods:'9',teachers:['T2'],coverFor:['T0'],coverRefs:[{period:9,displaced:'displaced'}]});
  const input={...data,lessons:[card,original,cover,displaced,team]};
  const plan=to(input);
  assert.deepEqual(save(copy(plan),input).lessons,input.lessons);
  const moved=save(move(plan,plan.tiles[0],6),input);
  assert.deepEqual(moved.lessons.slice(-4),input.lessons.slice(-4));
  for (const id of ['old','cover','team','displaced']) {
    const tile=plan.tiles.find(t=>t.id==='block:'+id+':0');
    assert.throws(()=>save(move(plan,tile,11),input),/Review existing relief/);
  }
});

test('Only plan managers add guests and manage custom classes in a draft',()=>{
  const id='guest_'+crypto.randomUUID();
  let plan=apply(to(),{type:'addTeacher',teacher:{name:'Guest',staffId:id}});
  plan=apply(plan,{type:'addClass',class:{name:'Dance'}});
  const cls=plan.classes.find(c=>c.name==='Dance');
  plan=apply(plan,{type:'addTile',tile:{period:10,subject:'Art',teacherId:id,classIds:[cls.id]}});
  const out=save(plan);
  assert.deepEqual(out.setup,{customClasses:['Dance'],emptyClasses:[],guests:[{id,name:'Guest'}]});
  assert.equal(out.lessons.at(-1).teachers[0],id);
  assert.throws(()=>save(plan,{...data,canApply:false}),/setup/);
  const stored={...data,lessons:out.lessons,customClasses:['Dance'],staff:[...data.staff,{id,name:'Guest',guest:true}]};
  for (const type of ['renameClass','deleteClass']) {
    const renamed=apply(to(stored),{type,classId:'form:dance',name:'Other'});
    const result=save(renamed,stored);
    const remove=type==='deleteClass';
    assert.deepEqual(result.setup.classChanges,[remove ? {action:'delete',name:'Dance'} :
      {action:'rename',name:'Dance',next:'Other'}]);
    assert.deepEqual(result.setup.customClasses,remove ? [] : ['Other']);
    assert.equal(result.lessons.at(-1).className,remove ? '' : 'Other');
    assert.equal(!!result.lessons.at(-1).pit,remove);
    assert.throws(()=>save(renamed,{...stored,canApply:false}),/setup/);
  }
  const unsafe=apply(to(),{type:'addTeacher',teacher:{name:'Fake',staffId:'unknown'}});
  assert.throws(()=>save(unsafe),/setup/);
});

test('Reviewed JSON import, setup changes and subsequent native edits survive the same undo and save boundary',()=>{
  const guests=[{id:'guest_'+crypto.randomUUID(),name:'Guest'}];
  const setup={emptyClasses:['Orchid'],customClasses:['Dance'],formLevels:[{name:'Orchid',level:4}],guests};
  const incoming=[lesson('imported',{teachers:[guests[0].id],periods:'2',className:'Dance'})];
  const plan=importClassic(data,model,incoming,setup);
  assert.deepEqual(save(copy(plan)),{lessons:incoming,setup});
  const changed=move(plan,plan.tiles[0],4);
  assert.deepEqual(save(changed),{lessons:[{...incoming[0],periods:'4'}],setup});
  assert.throws(()=>importClassic({...data,canApply:false},model,incoming,setup),/setup/);
  assert.throws(()=>importClassic(data,model,incoming,{...setup,token:'hidden'}),/setup/);
});

test('Removed original assignments stay as comparison evidence only. Different dates, revisions and changed evidence fail',()=>{
  const empty={...data,lessons:[]};
  const plan=to(empty);
  assert.equal(plan.v2ComparisonTiles.length,6);
  assert.deepEqual(plan.tiles,[]);
  assert.deepEqual(save(plan,empty),{lessons:[]});
  const active=to();
  assert.throws(()=>save(active,{...data,version:4}),/changed/);
  assert.throws(()=>save(active,{...data,date:'2099-01-06'}),/changed/);
  active.baseline.tiles[0].venue='Changed';
  assert.throws(()=>save(active),/baseline/i);
  assert.equal(to({...data,startLinksVerified:false}).v2ComparisonTiles.length,0);
});

test('Custom clocks expose real gaps, P39 and end of day without widening school hours',()=>{
  const label=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
  const input={...data,starts:Array.from({length:40},(_,i)=>label(420+15*i)),
    ends:Array.from({length:40},(_,i)=>label(430+15*i)),endOfDayMinutes:1080};
  const plan=to(input);
  assert.equal(plan.endOfDayMinutes,1080);
  assert.deepEqual(plan.periods.at(-1),{period:39,start:'16:45',end:'16:55',startMinutes:1005,endMinutes:1015});
  assert.equal(save(move(plan,plan.tiles[0],39),input).lessons[0].periods,'39');
  assert.throws(()=>save(plan),/baseline/i);
});

test('Real V2 acquire, Classic edit, validate, save, reopen and confirm never alter the working timetable',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...parameters) {
    const rows=db.prepare(query).all(...parameters);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  setupOptions(sql);
  sql.exec('CREATE TABLE module_members(module TEXT,email TEXT,role TEXT, PRIMARY KEY(module,email))');
  const admin={email:'example@gsps.edu.sg',role:'admin'};
  sql.exec("INSERT INTO module_members VALUES('roster',?,?)",admin.email,admin.role);
  const day=emptyDay(date);
  day.staff=staff.map(({name},i)=>({id:'private_'+i,name,group:'EO',quota:'5',available:'0-16',mobile:'80000000'}));
  day.lessons=[{...card,teachers:['private_0','private_1']}];
  day.formClasses=[{name:'4A',level:4},{name:'Orchid',level:4}];
  day.baselineRecess={4:[4,5]};
  writeRoster(sql,{days:{[date]:day},runs:[],published:{},onDuty:{},archive:[]});
  const before=readRoster(sql);
  const call=(action,props={})=>stapler(sql,admin,{date,revision:1,version:0,action,...props},1,Date.parse('2099-01-04T12:00Z'));
  const read=call('acquire',{copyLessons:true});
  const context={...read,schoolPeriodStarts};
  assert.equal(context.startLinksVerified,true);
  const plan=to(context);
  assert.deepEqual(save(copy(plan),context).lessons,read.lessons);
  assert.doesNotMatch(JSON.stringify(plan),/private_|80000000|@gsps|token/);
  assert.deepEqual(model.recessGroups(plan)[0].classIds,['form:4a','form:orchid']);
  let changed=transferFromP2(context);
  checkTransfer(changed);
  const guest='guest_'+crypto.randomUUID();
  changed=apply(changed,{type:'addTeacher',teacher:{name:'Visitor',staffId:guest}});
  changed=apply(changed,{type:'addClass',class:{name:'Dance'}});
  changed=apply(changed,{type:'addTile',tile:{teacherId:guest,subject:'Games',classIds:['class:Dance']}});
  const {lessons,setup}=save(changed,context);
  const request={lessons,classImport:setup,token:read.token};
  checkTransfer(importClassic(context,model,lessons,setup));
  const preview=call('validate',request);
  assert.deepEqual(preview.preview,lessons);
  assert.equal(preview.previewSetup.staff.at(-1).id,guest);
  const saved=call('save',request);
  assert.equal(saved.version,1);
  assert.deepEqual(saved.formLevels,read.formLevels);
  assert.deepEqual(saved.customClasses,['Dance']);
  const latest={...call('read'),schoolPeriodStarts};
  const reopened=to(latest);
  checkTransfer(reopened);
  assert.deepEqual(save(reopened,latest),{lessons:saved.lessons});
  assert.deepEqual(model.effectiveDay(reopened).teachers.map(r=>r.cells),model.effectiveDay(changed).teachers.map(r=>r.cells));
  const confirmed=call('confirm',{token:read.token,version:1});
  assert.equal(to({...confirmed,schoolPeriodStarts}).status,'confirmed');
  let working=confirmed;
  for (const [from,toName] of [['Dance','Drama'],['Drama',null]]) {
    const read={...working,schoolPeriodStarts};
    const current=to(read);
    const change=toName ? rename(current,'form:'+from.toLowerCase(),toName) : remove(current,'form:'+from.toLowerCase());
    const next=save(change,read);
    const patch={version:working.version,token:context.token,lessons:next.lessons,classImport:next.setup};
    assert.deepEqual(call('validate',patch).preview,next.lessons);
    assert.deepEqual(call('read').customClasses,[from]);
    working=call('save',patch);
    assert.deepEqual(working.customClasses,toName ? [toName] : []);
    assert.equal(working.lessons.at(-1).className,toName || '');
    assert.equal(working.lessons.at(-1).pit,true);
    assert.equal(working.lessons.at(-1).teachers[0],guest);
  }
  assert.deepEqual(readRoster(sql),before);
});

test('A split block reopens without relabelling unchanged teammate slots as transfers',()=>{
  const plan=to();
  const result=save(move(plan,plan.tiles[0],8));
  const reopened=to({...data,...result});
  for (const t of reopened.tiles.filter(t=>t.period!==8)) {
    assert.equal(t.source.teacherId,t.teacherId);
    assert.equal(t.source.period,t.period);
    assert.equal(model.tileState(reopened,t),'original');
  }
});

test('A different school clock never paints an unchanged lesson as an original timed slot',()=>{
  const initialTiming={starts:schoolPeriodStarts.map(t=>t.replace(/0$/,'5'))};
  const plan=to({...data,initialTiming});
  assert.equal(plan.v2ComparisonTiles.length,6);
  assert.equal(plan.baseline.tiles.length,0);
  assert.ok(plan.tiles.every(t=>model.tileState(plan,t)!=='original'));
});

const customPlan={...data,customClasses:['Dance','Singing'],emptyClasses:['Orchid'],lessons:[
  card,
  lesson('block',{periods:'6,8',className:'P4A, Dance · Dance'}),
  lesson('parked',{periods:'9-11',className:'Dance · Blue',pit:true}),
  lesson('group',{periods:'12',className:'Dance',groupOnly:true}),
  lesson('mat',{periods:'13',teachers:[],mat:'class',className:'Dance',suspended:true}),
  recess('break','Dance'),
]};
const rename=(plan,id,name)=>apply(plan,{type:'renameClass',classId:id,name});
const remove=(plan,id)=>apply(plan,{type:'deleteClass',classId:id});

test('A single atomic rename preserves memberships, aliases, TG, class markers, individual breaks, and the undo base',()=>{
  const plan=model.canonical(to(customPlan));
  const changed=rename(plan,'form:dance','Drama');
  const out=save(changed,customPlan);
  assert.deepEqual(out.setup,{customClasses:['Drama','Singing'],emptyClasses:['Orchid'],
    classChanges:[{action:'rename',name:'Dance',next:'Drama'}]});
  assert.deepEqual(out.lessons.map(r=>r.className),
    ['4A/4B · Blue','P4A, Drama · Dance','Drama · Blue','Dance','Drama','Drama']);
  assert.deepEqual(out.lessons.map(r=>r.id),customPlan.lessons.map(r=>r.id));
  assert.deepEqual(save(plan,customPlan),{lessons:customPlan.lessons});
  assert.deepEqual(save(rename(changed,'form:dance','Dance'),customPlan),{lessons:customPlan.lessons});
});

test('Custom class deletion parks complete blocks, keeps remaining class and TG and removes its class markers',()=>{
  const out=save(remove(to(customPlan),'form:dance'),customPlan);
  assert.deepEqual(out.setup,{customClasses:['Singing'],emptyClasses:['Orchid'],
    classChanges:[{action:'delete',name:'Dance'}]});
  assert.deepEqual(out.lessons.map(r=>r.id),['music','block','parked','group']);
  assert.deepEqual(out.lessons[1],{...customPlan.lessons[1],className:'P4A · Dance',pit:true});
  assert.deepEqual(out.lessons[2],{...customPlan.lessons[2],className:'Blue',groupOnly:true});
  assert.deepEqual(out.lessons[3],customPlan.lessons[3]);
  assert.equal(to({...customPlan,...out.setup,...out}).tiles.filter(t=>t.location==='pit').length,10);
});

test('A retained rename can be changed, deleted or undone by the original identity across a reviewed import',()=>{
  const out=save(rename(to(customPlan),'form:dance','Drama'),customPlan);
  const pending=importClassic(customPlan,model,out.lessons,out.setup);
  assert.deepEqual(save(pending,customPlan),out);
  const next=save(rename(pending,'form:drama','Film'),customPlan);
  assert.deepEqual(next.setup.classChanges,[{action:'rename',name:'Dance',next:'Film'}]);
  const deleted=save(remove(pending,'form:drama'),customPlan);
  assert.deepEqual(deleted.setup.classChanges,[{action:'delete',name:'Dance'}]);
  const reset=save(rename(pending,'form:drama','Dance'),customPlan);
  assert.deepEqual(reset,{lessons:customPlan.lessons});
  const unsafe={customClasses:['Singing'],emptyClasses:['Orchid']};
  assert.throws(()=>importClassic(customPlan,model,[],unsafe),/setup/);
  assert.throws(()=>importClassic(customPlan,model,customPlan.lessons,out.setup),/removed class/);
});

test('A rename never overwrites another class or deletes a hidden shared suspension',()=>{
  const input={...customPlan,lessons:[...customPlan.lessons,
    lesson('special',{mat:'class',teachers:[],periods:'9',className:'Dance, 4B',suspended:true})]};
  assert.throws(()=>save(remove(to(input),'form:dance'),input),/shared suspension/);
  const changed=rename(to(customPlan),'form:dance','Another');
  assert.throws(()=>save(apply(changed,{type:'addClass',class:{name:'Dance'}}),customPlan),/removed class/);
});

test('Stored literal custom names stay distinct from slash memberships and group text throughout repair',()=>{
  const lessons=[
    lesson('l',{className:'P4A, Music/Theatre · Group;Red'}),
    lesson('s',{className:'Science;Tech · Music/Theatre',periods:'4,6'}),
    lesson('g',{className:'Music/Theatre',groupOnly:true,periods:'8'}),
    lesson('z',{className:'4A/4B · Blue',periods:'9'}),
  ];
  const input={...data,customClasses:['Music/Theatre','Science;Tech'],lessons,startLessons:lessons};
  const plan=to(input);
  assert.deepEqual(plan.classes.map(c=>c.name),['Music/Theatre','Science;Tech','4A','4B']);
  const members=['form:4a','form:music/theatre'];
  assert.deepEqual(plan.tiles[0].classIds,members);
  assert.deepEqual(plan.v2ComparisonTiles[0].classIds,members);
  assert.deepEqual(save(plan,input),{lessons});
  const moved=save(move(plan,plan.tiles[0],12),input);
  assert.equal(moved.lessons.find(l=>l.periods==='12').className,lessons[0].className);
  assert.throws(()=>importClassic(data,model,lessons,{customClasses:input.customClasses,emptyClasses:[]}),/setup/);
  const next=rename(plan,'form:music/theatre','Drama');
  const out=save(remove(next,'form:science;tech'),input);
  assert.deepEqual(out.setup,{customClasses:['Drama'],emptyClasses:[],classChanges:[
    {action:'rename',name:'Music/Theatre',next:'Drama'},{action:'delete',name:'Science;Tech'}]});
  assert.deepEqual(out.lessons,[{...lessons[0],className:'P4A, Drama · Group;Red'},
    {...lessons[1],pit:true,className:'Music/Theatre',groupOnly:true},...lessons.slice(2)]);
  assert.throws(()=>save(apply(plan,{type:'addClass',class:{name:'New/Class'}}),input),/setup/);
});

for (const variant of ['complete','missing','divergent']) test(
  'An independent P5 cohort remains movable when P4 breaks are '+variant,async()=>{
    const {seedBreaks}=await import('../server/stapler-recess.mjs');
    const emptyClasses=['4A','4B','5A','5B'];
    const formLevels=emptyClasses.map(name=>({name,level:Number(name[0])}));
    const day={date,formClasses:formLevels,baselineRecess:{4:[4],5:[4]}};
    const rows=[
      lesson('math',{className:'5A',subject:'Math',teachers:['T0'],periods:'5'}),
      lesson('music',{className:'4B',teachers:['T1'],periods:variant==='missing'?'4':'2'}),
    ];
    const lessons=seedBreaks(day,rows).map(row=>variant==='divergent' && row.recess && row.className==='4B'
      ? {...row,periods:'7',defaultPeriods:'7'} : row);
    const input={...data,emptyClasses,formLevels,startLessons:rows,lessons};
    const plan=to(input), groups=model.recessGroups(plan);
    const fifth=groups.find(g=>g.level===5);
    assert.deepEqual(fifth?.classIds,['form:5a','form:5b']);
    if (variant==='complete') assert.equal(groups.find(g=>g.level===4).classIds.length,2);
    const moved=apply(plan,{type:'recessLevelMove',tileId:fifth.tileId,period:5});
    const result=save(moved,input);
    assert.deepEqual(result.lessons.filter(r=>r.className.startsWith('4')),lessons.filter(r=>r.className.startsWith('4')));
    assert.deepEqual(result.lessons.filter(r=>r.recess && r.className.startsWith('5')).map(r=>[r.periods,r.defaultPeriods]),
      [['5','4'],['5','4']]);
    assert.equal(result.lessons.find(r=>r.id==='math').periods,'4');
    const reopened=to({...input,...result});
    assert.equal(model.recessGroups(reopened).find(g=>g.level===5)?.period,5);
    assert.deepEqual(save(plan,input).lessons,lessons);
    const options={...input,...result,starts:schoolPeriodStarts};
    const {plan:file}=recoveryPlan(options);
    const restored=restorePlan(copy(file),options);
    assert.deepEqual(restored.formLevels,formLevels);
    assert.deepEqual(restored.lessons.map(r=>[r.id,r.className,r.periods,r.defaultPeriods]),
      result.lessons.map(r=>[r.id,r.className,r.periods,r.defaultPeriods]));
  });
