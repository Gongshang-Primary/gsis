import assert from 'node:assert/strict';
import test from 'node:test';
import {
  validateAbsenceTypes, validateAbsenceType, typePeriods, validateRecess, recessSlots, validateBaselineRecess, reviewRecessDay,
} from '../public/roster-rules.js';

const starts = Object.fromEntries(Array.from({ length: 17 }, (_, p) =>
  [p, String(7 + (p >> 1)).padStart(2, '0') + (p % 2 ? ':30' : ':00')]));
const now = Date.parse('2083-01-06T07:30:00+08:00');
const date = '2083-01-06';
const type = {id:'late', label:'Late arrival', allowSelectAll:false, todayOnly:true,
  allowedPeriods:[0,1,4], afterMinutes:450, minStartMinutes:450};
const input = {typeId:'late',date,periods:[1,4]};
const check = (values, time=now) => validateAbsenceType([type],{...input,...values},starts,time);

test('settings preserve order and reject duplicate IDs, empty names and invalid restrictions',()=>{
  const other = {...type,id:'second',label:'Training',allowedPeriods:null};
  assert.deepEqual(validateAbsenceTypes([other,type]),[other,type]);
  for(const change of [{id:'second'}, {id:' '}, {label:' '}, {label:'Training'}, {afterMinutes:1440},
    {todayOnly:'true'},{allowedPeriods:[0,17]},{allowedPeriods:[1,1]},{allowedPeriods:[]},{html:'x'}])
    assert.throws(()=>validateAbsenceTypes([other,{...type,...change}]));
  assert.throws(()=>validateAbsenceTypes(Array(81).fill(type)));
});

test('Singapore time, full date ranges, period restrictions and label snapshot',()=>{
  assert.deepEqual(typePeriods(type,starts),[1,4]);
  assert.deepEqual(check({}),{typeId:type.id,typeLabel:type.label});
  assert.throws(()=>check({},now-1),/07:30/);
  for(const args of [{typeId:''},{typeId:'unknown'},{periods:[0]},{periods:[3]},
    {periods:undefined,start:'07:00',end:'10:00'},{until:'2083-01-07'},{date:'2083-01-05'}])
    assert.throws(()=>check(args));
  assert.deepEqual(validateAbsenceType([],{date},starts),{});
  assert.throws(()=>validateAbsenceType([],input,starts));
});

const row = {id:'r1',from:date,to:'2083-01-08',levels:[4],periodsByLevel:{4:[6,7]}};
const recess = {baseName:'Haze Recess',activations:[row,{...row,id:'r2'}]};
const day = {date,lessons:['4A','4A','4B','3B','4 Math TG 2','P4','J4'].map(className=>({className}))};

test('overlapping recess dates produce one vacancy per class and period, no publication',()=>{
  const slots=recessSlots(validateRecess(recess),day);
  assert.deepEqual(slots.map(x=>[x.className,x.period]),[['4A',6],['4A',7],['4B',6],['4B',7]]);
  assert.equal(new Set(slots.map(x=>x.id)).size,4);
  assert.deepEqual(slots,recessSlots({...recess,activations:[row]},day));
  assert.deepEqual(recessSlots(recess,{...day,date:'2083-01-09'}),[]);
  assert.deepEqual(recessSlots(recess,{...day,schoolDay:false}),[]);
  assert.deepEqual(recessSlots(undefined,day),[]);
  assert.equal(day.assignments,undefined);
});

test('recess settings require valid dates, levels and selected periods',()=>{
  for(const change of [{from:'2083-02-31'}, {to:'2082-12-31'}, {levels:[0]}, {levels:[4,4]},
    {levels:[]}, {periodsByLevel:{4:[]}}, {periodsByLevel:{5:[1]}}, {periodsByLevel:{4:[-1]}}])
    assert.throws(()=>validateRecess({...recess,activations:[{...row,...change}]}));
});

import { apply, view } from '../server/suite-roster.mjs';
const admin = {email:'admin@gsps.edu.sg',role:'admin'};
const staff = {email:'staff@gsps.edu.sg',role:'user'};
const current = {...type,afterMinutes:null,todayOnly:false};

test('server enforces type settings, persists valid ranges and retains historic labels',()=>{
  const settings={absenceTypes:[current]};
  for(const role of ['power','user']) {
    assert.throws(()=>apply(settings, {}, {...staff,role},starts), /administrators/);
    assert.throws(()=>apply({recess}, {}, {...staff,role},starts), /administrators/);
  }
  const saved=apply(settings, {}, admin,starts);
  assert.deepEqual(view(saved,staff).absenceTypes,[current]);
  const request={alias:'staff',date,until:'2083-01-07',periods:[1,4]};
  assert.throws(()=>apply({absenceEntry:request},saved,staff,starts),/type/);
  const add={...request,typeId:current.id};
  assert.throws(()=>apply({absenceEntry:{...add,periods:[1,5]}},saved,staff,starts),/permitted/);
  const reports=apply({absenceEntry:add},saved,staff,starts);
  const removed=apply({absenceTypes:[]},reports,admin,starts);
  assert.deepEqual(removed.absenceCalendar.map(r=>r.typeLabel),[current.label,current.label]);
  assert.equal(view(removed,{...staff,email:'other@gsps.edu.sg'}).absenceCalendar,undefined);
  assert.equal(apply({absenceEntry:{id:removed.absenceCalendar[0].id,cancel:true}},removed,staff,starts)
    .absenceCalendar.length,1);
});

test('future recess plans are administrative, scoped by date and do not publish',()=>{
  const future={...recess,activations:recess.activations.map(a=>({...a,from:'2099-01-05',to:'2099-01-07'}))};
  const saved=apply({recess:future},{},admin,starts);
  assert.deepEqual(saved.recess,future);
  assert.equal(saved.published,undefined);
  assert.deepEqual(saved.days,{});
});

import { reviewAbsence, reportSubmitter } from '../public/suite-absence-calendar.js';
import { reporter } from '../public/roster-reports.js';
const prior = { id:'previous',email:staff.email,date,periods:[1,4],typeId:'late' };
const incoming = { alias:'staff',date,periods:[2,4],typeId:'late' };

test('overlap review proposes sorted union for the same record only and detects exact duplicates',()=>{
  const rows=[prior,{...prior,id:'private',email:'other@gsps.edu.sg'}];
  const plan=reviewAbsence(rows,incoming,starts);
  assert.deepEqual(plan.conflicts,[prior]);
  assert.deepEqual(plan.merge,{...incoming,id:prior.id,periods:[1,2,4]});
  assert.deepEqual(prior.periods,[1,4]);
  const duplicate=reviewAbsence(rows,{...incoming,periods:[4,1]},starts);
  assert.equal(duplicate.duplicate,true);
  assert.equal(duplicate.merge,undefined);
  assert.equal(reviewAbsence(rows,{...incoming,periods:[2]},starts).conflicts.length,0);
});

test('an overlap is the same report only for matching effective relief and trimmed reason detail',()=>{
  for(const [original,extension] of [
    [prior,incoming],
    [{id:'old',date,email:staff.email,start:'07:20',end:'08:10'},
      {date,alias:'staff',start:'08:00',end:'09:00'}],
  ]){
    const same=original.periods ? {...extension,periods:original.periods} :
      {...extension,start:original.start,end:original.end};
    for(const [saved,requested] of [
      [{reliefRequired:false},{}], [{},{reliefRequired:false}],
      [{otherReason:'Meeting'},{otherReason:'Workshop'}], [{otherReason:'Meeting'},{}],
    ]){
      const row={...original,...saved};
      for(const input of [same,extension]){
        const review=reviewAbsence([row],{...input,...requested},starts);
        assert.deepEqual(review.conflicts,[row]);
        assert.equal(review.merge,undefined);
        assert.ok(!review.duplicate);
      }
    }
    assert.ok(reviewAbsence([original],{...same,reliefRequired:true,otherReason:' '},starts).duplicate);
    const details={reliefRequired:false,otherReason:'Workshop'};
    const review=reviewAbsence([{...original,...details}],{...extension,...details,otherReason:' Workshop '},starts);
    assert.equal(review.merge.id,original.id);
    assert.equal(review.merge.reliefRequired,undefined);
    assert.equal(review.merge.otherReason,undefined);
  }
});

test('mismatched types, multiple records and ranges cannot silently merge',()=>{
  const many=reviewAbsence([prior,{...prior,id:'later',periods:[2]}],incoming,starts);
  assert.equal(many.conflicts.length,2);
  assert.equal(many.merge,undefined);
  for(const command of [{...incoming,until:'2083-01-07'},{...incoming,typeId:'leave'}])
    assert.equal(reviewAbsence([prior],command,starts).merge,undefined);
  const timed={id:'old',date,email:staff.email,start:'07:20',end:'08:10'};
  const change={date,alias:'staff',start:'08:00',end:'09:00'};
  assert.deepEqual(reviewAbsence([timed],change,starts).merge,{...change,start:'07:20',id:'old'});
});

test('retry reuses the same receipt after an ambiguous save, refuses replacement and accepts definitive denials',async()=>{
  const ctx={revision:0,user:staff,data:{absenceCalendar:[prior]},status(){}};
  const requests=[];
  const send=reporter(ctx,async(_,body)=>{
    requests.push(body);
    if(requests.length===1) throw Object.assign(Error('Unknown'),{status:503});
    if(requests.length===3) throw Object.assign(Error('Conflict'),{status:409});
    return {applied:1,revision:1,rows:[prior]};
  });
  const submit=reportSubmitter({save:({absenceEntry})=>send(absenceEntry)});
  await assert.rejects(submit.save(incoming),/unconfirmed/);
  assert.equal(submit.pending(),true);
  await assert.rejects(submit.save({...incoming,periods:[0]}),/same report/);
  await submit.retry();
  assert.equal(requests.length,2);
  assert.equal(requests[0].requestId,requests[1].requestId);
  assert.equal(submit.pending(),false);
  await assert.rejects(submit.save(incoming),/Conflict/);
  assert.equal(submit.pending(),false);
});

test('required detail follows a renamed type, rejects whitespace and preserves the saved absence on deactivation',()=>{
  const rule={...current,label:'Training',requiresDetail:true};
  const saved=apply({absenceTypes:[rule]}, {}, admin, starts);
  const add={...input,alias:'staff'};
  for (const otherReason of [undefined,null,42,'  \n\t ','a'.repeat(251)])
    assert.throws(()=>apply({absenceEntry:{...add,otherReason}},saved,staff,starts),/detail/i);
  const reports=apply({absenceEntry:{...add,otherReason:'  Staff workshop  '}},saved,staff,starts);
  const [row]=reports.absenceCalendar;
  assert.equal(row.otherReason,'Staff workshop');
  const edit={...add,id:row.id,periods:[4]};
  const merged=apply({absenceEntry:edit},reports,staff,starts);
  assert.equal(merged.absenceCalendar[0].otherReason,'Staff workshop');
  assert.throws(()=>apply({absenceEntry:{...edit,otherReason:'  '}},reports,staff,starts),/detail/i);
  for (const patch of [{date:'2083-01-07'},{alias:'someone'}])
    assert.throws(()=>apply({absenceEntry:{...edit,...patch}},reports,admin,starts),/detail/i);
  const inactive=apply({absenceTypes:[{...rule,active:false}]},reports,admin,starts);
  assert.deepEqual(inactive.absenceCalendar,[row]);
  assert.throws(()=>apply({absenceEntry:{...add,date:'2083-01-07',otherReason:'Done'}},inactive,staff,starts),/current absence type/);
  assert.equal(apply({absenceEntry:{id:row.id,cancel:true}},inactive,staff,starts).absenceCalendar.length,0);
  assert.equal(view(reports,{...staff,email:'peer@gsps.edu.sg'}).absenceCalendar,undefined);
});

test('legacy Others defaults to required, explicit false takes precedence and malformed flags fail',()=>{
  const rule={...current,label:'Others'};
  assert.throws(()=>validateAbsenceType([rule],input,starts),/detail/i);
  assert.deepEqual(validateAbsenceType([{...rule,requiresDetail:false}],input,starts),
    {typeId:rule.id,typeLabel:rule.label});
  for(const field of ['requiresDetail','active']) for(const value of [1,null,'true'])
    assert.throws(()=>validateAbsenceTypes([{...rule,[field]:value}]));
  assert.deepEqual(validateAbsenceType([],{date,otherReason:'  Optional  '},starts),{otherReason:'Optional'});
});

test('an older settings editor cannot erase a renamed requirement or reactivate a retired type by omission',()=>{
  const state={absenceTypes:[{...current,label:'Other'}]};
  const renamed=apply({absenceTypes:[current]},state,admin,starts);
  assert.equal(renamed.absenceTypes[0].requiresDetail,true);
  const report={...input,alias:'staff'};
  assert.throws(()=>apply({absenceEntry:report},renamed,staff,starts),/detail/i);
  const added=apply({absenceEntry:{...report,otherReason:'Workshop'}},renamed,staff,starts);
  const retired=apply({absenceTypes:[{...current,active:false}]},added,admin,starts);
  const legacy=apply({absenceTypes:[current]},retired,admin,starts);
  assert.equal(legacy.absenceTypes[0].active,false);
  const [saved]=legacy.absenceCalendar;
  const edited=apply({absenceEntry:{date,id:saved.id,alias:'staff',periods:[1]}},legacy,staff,starts);
  assert.equal(edited.absenceCalendar[0].typeLabel,saved.typeLabel);
  assert.equal(edited.absenceCalendar[0].otherReason,saved.otherReason);
});

const twoLevels = { ...row, levels:[4,5], periodsByLevel:{4:[6,7],5:[7]} };
const twoPlans = {baseName:'Haze',activations:[twoLevels,{...twoLevels,id:'second'}]};
const roster = {
  date, formClasses:[{name:'P4 Alpha',level:4,venue:'Room 4'}, {name:'4Apple',level:4}],
  lessons:[
    {className:'4Alpha, 5B · Blue, 5X',venue:'Hall'},
    {className:'P4 Alpha, Primary 5 B · Red'},
    {className:'4B',suspended:true},
    {className:'5C',groupOnly:true},
    {className:'4D',recess:true},
  ],
};

test('recess combines explicit, suspended and linked form classes, retaining full suffixes and known venues',()=>{
  const slots = recessSlots(twoPlans,roster);
  assert.deepEqual(slots.filter(s=>s.period===7).map(s=>[s.id,s.className,s.level,s.group,s.venue]),[
    ['recess:4alpha:7','P4 Alpha',4,'Haze Alpha','Room 4'],
    ['recess:4apple:7','4Apple',4,'Haze Apple',''],
    ['recess:4b:7','4B',4,'Haze B',''],
    ['recess:5b:7','5B',5,'Haze B',''],
  ]);
  assert.equal(slots.length,7);
  assert.deepEqual(recessSlots(twoPlans,{...roster,lessons:roster.lessons.toReversed()}),slots);
  assert.deepEqual(recessSlots(twoPlans,{...roster,verified:false}),[]);
  assert.deepEqual(recessSlots(twoPlans,{date,lessons:[{className:'5B',groupOnly:true}]}),[]);
});

test('alias changes preserve saved cover and No relief identities independently by period',()=>{
  const day = {date,lessons:[{className:'4A · Blue'},{className:'P4A'}],
    assignments:[{demandId:'recess:p4a:6',staffId:'A'}],manualNoCover:['recess:primary4a:7']};
  const before=structuredClone(day);
  assert.deepEqual(recessSlots(recess,day).map(s=>s.id),['recess:p4a:6','recess:primary4a:7']);
  assert.deepEqual(day,before);
  assert.deepEqual(recessSlots(recess,{date,lessons:day.lessons}).map(s=>s.id),['recess:4a:6','recess:4a:7']);
});

import { emptyDay, schedule } from '../public/suite-roster-policy.js';
const monday = '2099-01-05', tuesday = '2099-01-06', wednesday = '2099-01-07';
const plan = {...twoLevels,from:monday,to:wednesday};
const rules = {baseName:'Indoor',activations:[plan]};
const formDay = date => ({...emptyDay(date),formClasses:[{name:'4A',level:4,venue:'Room A'},{name:'5B',level:5}]});
const dated = {days:{[monday]:formDay(monday),[tuesday]:{...emptyDay(tuesday),schoolDay:false},
  [wednesday]:formDay(wednesday)}};

test('new recess plans require every selected level and period on the dated timetable, excluding known closures',()=>{
  const saved=apply({recess:rules},dated,admin,starts);
  const demands=schedule(saved.days[monday]).demands;
  assert.deepEqual(demands.map(d=>[d.classId,d.venueId,d.recessGroup]),[
    ['4A','Room A','Indoor A'],['4A','Room A','Indoor A'],['5B','','Indoor B'],
  ]);
  assert.deepEqual(schedule(saved.days[tuesday]).demands,[]);
  assert.equal(schedule(saved.days[wednesday]).demands.length,3);
  assert.equal(saved.published,undefined);
  const change = (day,timing=starts)=>apply({recess:rules},{days:{...dated.days,[wednesday]:day}},admin,timing);
  assert.throws(()=>change(undefined),/2099-01-07.*No timetable/);
  assert.throws(()=>change({...formDay(wednesday),verified:false}),/2099-01-07.*Verify/);
  assert.throws(()=>change({...formDay(wednesday),formClasses:[{name:'4A'}]}),/2099-01-07.*Primary 5/);
  assert.throws(()=>change(formDay(wednesday),{...starts,[wednesday]:{6:'10:00'}}),/2099-01-07.*P7.*start time/);
  assert.throws(()=>change(formDay(wednesday),{6:'10:00',7:'25:00'}),/P7.*start time/);
  assert.equal(dated.days[monday].recess,undefined);
});

test('weekends without school skip, historical actions and previous settings are not rewritten',()=>{
  const friday='2099-01-09', sunday='2099-01-11', past='2000-01-03';
  const settings={baseName:'Indoor',activations:[{...plan,from:friday,to:sunday}]};
  const old={...formDay(past),recess,manualNoCover:['recess:4a:6']};
  const previous={days:{[friday]:formDay(friday),[past]:old},published:{[past]:[{id:'recess:4a:6'}]}};
  const saved=apply({recess:settings},previous,admin,starts);
  assert.deepEqual(saved.days[past],old);
  assert.deepEqual(saved.published,previous.published);
  const later={...saved,days:{...saved.days,[friday]:emptyDay(friday)}};
  const renamed=apply({recess:{...settings,baseName:'New'}},later,admin,starts);
  assert.equal(renamed.recess.baseName,'New');
  assert.throws(()=>apply({recess:{...settings,activations:[{...plan,from:sunday,to:sunday}]}},
    previous,admin,starts),/school day/);
});

test('a direct save cannot add a second alias decision but historical decisions can be cleared',()=>{
  const data=ids=>({recess:rules,published:{},runs:[],days:{[monday]:{
    ...formDay(monday),recess:rules,manualNoCover:ids,noCoverReasons:Object.fromEntries(ids.map(id=>[id,'No cover needed'])),
  }}});
  const one=data(['recess:4a:6']), both=data(['recess:p4a:6','recess:4a:6']);
  assert.throws(()=>apply(both,one,admin,starts),/one recess decision/);
  assert.deepEqual(schedule(both.days[monday]).demands.filter(s=>s.period===6).map(s=>s.id),
    ['recess:p4a:6','recess:4a:6']);
  assert.deepEqual(apply(one,both,admin,starts).days[monday].manualNoCover,['recess:4a:6']);
});

const follow={id:'follow',from:monday,to:wednesday,levels:[4],followLevels:[4],periodsByLevel:{}};
const indoor={baseName:'Indoor',activations:[follow]};
const baseline={...formDay(monday),formClasses:[{name:'4Alpha',level:4,venue:'Room A'},{name:'4B',level:4}],
  baselineRecess:{4:[6]}};
const moved={...baseline,staplerDate:monday,appliedRecess:{
  version:3,forms:baseline.formClasses,defaults:{4:[6]},
  breaks:[{className:'Primary 4 Alpha',periods:[8],defaultPeriods:[6]}],
}};

test('recess validates ordered baseline intervals, explicit None and exactly one mode per level',()=>{
  for(const value of [{},{4:[]},{1:[0],4:[6,7],6:[16]}]) assert.equal(validateBaselineRecess(value),value);
  for(const value of [null,[],{0:[]},{4:null},{4:[7,7]},{4:[6,8]},{4:[7,6]},{4:[17]},{4:['6']}])
    assert.throws(()=>validateBaselineRecess(value));
  assert.equal(validateRecess(indoor),indoor);
  validateRecess({...indoor,activations:[{...follow,levels:[4,5],periodsByLevel:{5:[6]}}]});
  for(const patch of [{followLevels:[5]}, {followLevels:[4,4]}, {followLevels:null}, {followLevels:'4'},
    {periodsByLevel:{4:[6]}}, {periodsByLevel:{4:[]}}, {levels:[4,5]}])
    assert.throws(()=>validateRecess({...indoor,activations:[{...follow,...patch}]}));
});

test('applied breaks override only the matching form, preserve plan defaults and union independent activations',()=>{
  const rows=day=>reviewRecessDay(indoor,day,starts);
  const preview=rows(moved);
  assert.deepEqual(preview.issues,[]);
  assert.deepEqual(preview.slots.map(s=>[s.id,s.venue,s.sources]),[
    ['recess:4alpha:8','Room A',['Applied STAPLER v3']],['recess:4b:6','',['Plan default v3']]]);
  assert.deepEqual(rows({...moved,baselineRecess:{4:[2]}}),preview);
  assert.deepEqual(rows(baseline).slots.map(s=>[s.period,s.sources]),[[6,['Baseline']],[6,['Baseline']]]);
  const fixed={...follow,id:'fixed',periodsByLevel:{4:[6,7]}};
  delete fixed.followLevels;
  const both={...indoor,activations:[fixed,follow]};
  const slots=recessSlots(both,moved);
  assert.deepEqual(slots.map(s=>s.period),[6,7,8,6,7]);
  assert.deepEqual(slots,recessSlots({...both,activations:[follow,fixed]},moved));
  assert.deepEqual(recessSlots({...indoor,activations:[fixed]},moved).map(s=>s.period),[6,7,6,7]);
  assert.deepEqual(recessSlots(indoor,{...moved,appliedRecess:{...moved.appliedRecess,breaks:[]}})
    .map(s=>s.period),[6,6]);
  assert.deepEqual(recessSlots({baseName:'Indoor',activations:[]},moved),[]);
  assert.deepEqual(schedule({...moved,recess:indoor}).demands.map(d=>[d.period,d.classId]),[[6,'4B'],[8,'4Alpha']]);
});

test('incomplete or ambiguous recess evidence blocks following the timetable without creating partial duties',()=>{
  const applied=patch=>({...moved,appliedRecess:{...moved.appliedRecess,...patch}});
  const marker=moved.appliedRecess.breaks[0];
  for (const day of [{...baseline,baselineRecess:{}},{...baseline,staplerDate:monday},applied({version:0}),
    applied({defaults:{}}),applied({forms:[...baseline.formClasses,{name:'P4B',level:4}]}),
    applied({breaks:[marker,{...marker,className:'4Alpha'}]}),
    applied({breaks:[{...marker,periods:[9,8]}]}),applied({breaks:[{...marker,periods:[8,9]}]})]) {
    assert.ok(reviewRecessDay(indoor,day,starts).issues.length);
    assert.throws(()=>recessSlots(indoor,day));
  }
  const missing={...starts}; delete missing[8];
  assert.match(reviewRecessDay(indoor,moved,missing).issues.join(' '),/P8.*start time/);
  assert.match(reviewRecessDay(indoor,moved,{...starts,9:'11:40'}).issues.join(' '),/duration/i);
  assert.throws(()=>apply({recess:indoor},{},admin,starts),/timetable/i);
});

test('A replacement marker must retain the verified period count and minutes even after resetting its own default',()=>{
  const replaced=periods=>({...moved,appliedRecess:{...moved.appliedRecess,
    breaks:[{className:'Pri 4 Alpha',periods,defaultPeriods:periods}]}});
  const changed=replaced([8,9]);
  assert.throws(()=>recessSlots(indoor,changed),/period count/);
  assert.match(reviewRecessDay(indoor,replaced([8]),{...starts,9:'11:40'}).issues.join(' '),/duration/);
  assert.deepEqual(reviewRecessDay(indoor,replaced([8]),starts).issues,[]);
});

test('follow and fixed levels on one plan use their own timings across dates and publish nothing',()=>{
  const mixed={...follow,levels:[4,5],periodsByLevel:{5:[2,4]}};
  const rules={...indoor,activations:[mixed]};
  const mondayForms=[...moved.appliedRecess.forms,{name:'5B',level:5}];
  const dates={days:{
    [monday]:{...moved,appliedRecess:{...moved.appliedRecess,forms:mondayForms}},
    [tuesday]:{...formDay(tuesday),schoolDay:false},
    [wednesday]:{...formDay(wednesday),baselineRecess:{4:[7,8]}},
  }};
  const saved=apply({recess:rules},dates,admin,starts);
  const demands=date=>schedule(saved.days[date]).demands.map(d=>d.id);
  assert.deepEqual(demands(monday),['recess:5b:2','recess:5b:4','recess:4b:6','recess:4alpha:8']);
  assert.deepEqual(demands(tuesday),[]);
  assert.deepEqual(demands(wednesday),['recess:5b:2','recess:5b:4','recess:4a:7','recess:4a:8']);
  assert.equal(saved.published,undefined);
  assert.deepEqual(saved.days[monday].assignments,[]);
  const remove=apply({recess:{...rules,activations:[]}},saved,admin,starts);
  assert.deepEqual(schedule(remove.days[monday]).demands,[]);
  assert.deepEqual(remove.days[monday].appliedRecess,dates.days[monday].appliedRecess);
  delete dates.days[wednesday].baselineRecess;
  assert.throws(()=>apply({recess:rules},dates,admin,starts),/2099-01-07.*4A.*timing/);
  assert.equal(dates.days[monday].recess,undefined);
});

test('verified None, older missing defaults, class aliases and the final period remain distinct',()=>{
  const review=baselineRecess=>reviewRecessDay(indoor,{...baseline,baselineRecess},starts);
  assert.deepEqual(review({4:[]}),{issues:[],slots:[]});
  assert.ok(review({}).issues.length);
  assert.deepEqual(review({4:[16]}).slots.map(s=>s.period),[16,16]);
  const allMarked={...moved,appliedRecess:{...moved.appliedRecess,defaults:undefined,breaks:[
    ...moved.appliedRecess.breaks,{className:'4B',periods:[0],defaultPeriods:[6]},
  ]}};
  assert.deepEqual(reviewRecessDay(indoor,allMarked,starts).slots.map(s=>s.period),[8,0]);
  const decisions={...moved,manualNoCover:['recess:p4alpha:8']};
  assert.deepEqual(recessSlots(indoor,decisions).map(s=>s.id),['recess:p4alpha:8','recess:4b:6']);
});

test('form punctuation and prefix aliases retain one matching break without joining a group',()=>{
  const day={...baseline,formClasses:[],lessons:[
    {className:'Pri 4.Apple-Tree · Green',periods:'1'},{className:'4Apple Tree, 4Alpha · Red',periods:'2'},
    {className:'4Apple',groupOnly:true},
  ]};
  assert.deepEqual(recessSlots(indoor,day).map(s=>s.id),['recess:4alpha:6','recess:4appletree:6']);
});

test('follow checks every class sharing a lesson on preview, activation and later schedule changes',()=>{
  const lesson={className:'4B, Pri 4 Alpha · Green',periods:'5–6,8'};
  const day={...baseline,lessons:[lesson]};
  const preview=reviewRecessDay(indoor,day,starts);
  assert.deepEqual(preview.issues,[
    '4Alpha has a lesson during recess at P6. Check the lesson or move the break.',
    '4B has a lesson during recess at P6. Check the lesson or move the break.',
  ]);
  const tomorrow={...moved,date:tuesday,staplerDate:tuesday,lessons:[lesson]};
  assert.match(reviewRecessDay(indoor,tomorrow,starts).issues.join(' '),/4Alpha.*P8/);
  assert.throws(()=>apply({recess:indoor},{days:{[monday]:baseline,[tuesday]:tomorrow,
    [wednesday]:{...baseline,date:wednesday}}},admin,starts),/2099-01-06.*4Alpha.*lesson.*P8/);
  assert.throws(()=>recessSlots(indoor,day),/lesson during recess/);
  const fixed={...follow,id:'fixed',periodsByLevel:{4:[6]}};
  delete fixed.followLevels;
  assert.deepEqual(reviewRecessDay({...indoor,activations:[fixed]},day,starts).issues,[]);
  assert.throws(()=>recessSlots({...indoor,activations:[fixed,follow]},day),/lesson during recess/);
  for (const flag of ['groupOnly','suspended','recess','mat','pit'])
    assert.deepEqual(reviewRecessDay(indoor,{...day,lessons:[{...lesson,[flag]:true}]},starts).issues,[]);
});

test('A saved active type must leave a selectable period, including when an older editor omits active',async()=>{
  const {apply}=await import('../server/suite-roster.mjs');
  const admin={role:'admin'};
  const impossible={...type,allowedPeriods:[0]};
  const save=(entry,previous={})=>apply({absenceTypes:[entry]},previous,admin,starts);
  assert.throws(()=>save(impossible),/at least one period/);
  const inactive=save({...impossible,active:false});
  assert.equal(inactive.absenceTypes[0].active,false);
  assert.equal(save(impossible,inactive).absenceTypes[0].active,false);
  assert.throws(()=>save({...impossible,active:true},inactive),/at least one period/);
  assert.deepEqual(typePeriods(save(type).absenceTypes[0],starts),[1,4]);
});
