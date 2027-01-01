import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { baselineCommand, baselineRows, buildBaseline, checkImportDate, matchNames,
  baselineDates, baselineRangeCommand, buildBaselines, resolveTimetable } from '../public/roster-import.js';
import { defaultPolicy } from '../public/suite-roster-engine.js';
import { schedule } from '../public/suite-roster-policy.js';

// Run the original classic scripts as scripts, just as the browser does.
// These fixtures begin at aSc's parsed teacher grid and use no school data.
const scripts = { TextEncoder, TextDecoder };
scripts.window = scripts;
for (const file of ['roster-model.js', 'converter.js']) {
  const source = await readFile(new URL('../../roster-update/public/' + file, import.meta.url), 'utf8');
  runInNewContext(source, scripts);
}
const resolve = (input, choices = {}) =>
  resolveTimetable(input, choices, scripts.RosterConverter, scripts.GSISRoster);
const date = '2099-01-05';
const deploy = [
  { id:'teacher1', name:'One', employment:'Full time' },
  { id:'teacher2', name:'Two', employment:'FAJT' },
];
const staffIds = deploy.map(p => p.id);
const blank = () => ['','','',''];
const timing = {startMinutes:420,periodMinutes:30};
function week(subject = 'Math') {
  const days = ['Monday','Tuesday','Wednesday','Thursday','Friday'];
  const blocks = ['One','Different'].map(name => ({name, cells:Array.from({length:25}, blank)}));
  const cell = [subject, '4A', 'B2', 'G1'];
  for (const n of [0,1,3]) blocks[0].cells[n] = [...cell];
  blocks[0].cells[9] = ['Science', '4B', 'Lab', ''];
  blocks[1].cells[0] = [...cell];
  blocks[1].cells[24] = ['English', '', '', 'TG3'];
  return {days, blocks, maxPeriod:4, perDay:5};
}
const single = () => ({ layoutMode:'single-week', timing, single:week() });
function command() {
  return baselineCommand(date, 'single', staffIds, baselineRows(resolve(single()), date, 'single'));
}

test('Original clash resolver requires a choice for each slot and never changes its input', () => {
  const raw = single();
  raw.single.blocks[0].cells[0] = blank();
  raw.single.blocks[1].cells[0] = blank();
  raw.importClashes = [0,1].map(n => ({
    id:'single:'+n+':0', teacherIndex:n, cellIndex:0, week:'single', day:'Monday', period:0,
    teacher:raw.single.blocks[n].name, options:[['Art','4A','Hall',''],['Music','4A','Music Room','']],
  }));
  const before = structuredClone(raw);
  assert.throws(() => resolve(raw), /Resolve 2/);
  assert.throws(() => resolve(raw, {'single:0:0':1,'single:1:0':2}), /Resolve 1/);
  const model = resolve(raw, {'single:0:0':1,'single:1:0':0});
  assert.equal(model.single.blocks[0].cells[0][0], 'Music');
  assert.equal(model.single.blocks[1].cells[0][0], 'Art');
  assert.deepEqual(raw, before);
  assert.equal(Object.hasOwn(model,'importClashes'), false);
});

test('Explicit week and weekday select only their periods, preserving P0, gaps, Class and TG', () => {
  const model = resolve({layoutMode:'odd-even', timing, odd:week(), even:week('Art')});
  assert.throws(() => baselineRows(model, date, ''), /week/);
  assert.throws(() => baselineRows(model, date, 'single'), /week/);
  const monday = baselineRows(model, date, 'odd');
  assert.deepEqual(monday.map(r => [r.source, r.periods, r.subject, r.className, r.venue]), [
    [0,'0-1','Math','4A · G1','B2'], [0,'3','Math','4A · G1','B2'], [1,'0','Math','4A · G1','B2'],
  ]);
  assert.equal(baselineRows(model, date, 'even')[0].subject, 'Art');
  const [tuesday] = baselineRows(model, '2099-01-06', 'even');
  assert.equal(tuesday.subject, 'Science');
  assert.equal(tuesday.periods, '4');
  const [friday] = baselineRows(model, '2099-01-09', 'odd');
  assert.equal(friday.className,'TG3');
  assert.equal(friday.periods,'4');
  const mismatch = { layoutMode:'odd-even', timing, odd:week(), even:week() };
  mismatch.even.blocks[0].name = 'Replaced';
  assert.throws(() => resolve(mismatch), /matching teachers/);
});

test('Matching requires unique names and never changes an explicit choice', () => {
  const names = ['One', 'Different'];
  assert.deepEqual(matchNames(names, deploy, []), ['teacher1','']);
  assert.deepEqual(matchNames(names, deploy, ['', 'teacher1']), ['', 'teacher1']);
  assert.deepEqual(matchNames(names, [...deploy,{id:'third',name:'ONE'}], []), ['','']);
  assert.deepEqual(matchNames(['On','Tw'], deploy, []), ['','']);
  assert.throws(() => baselineCommand(date, 'single', ['teacher1',''], []), /Link/);
});

test('Baseline uses fresh Deploy identities and policy, grants no automatic availability or quota', () => {
  const policy = defaultPolicy();
  policy.layers[0].maxTotal = 7;
  const input = command();
  const day = buildBaseline(input, deploy, policy);
  assert.equal(day.policy.layers[0].maxTotal, 7);
  assert.deepEqual(day.staff.map(p => [p.id,p.name,p.group,p.available,p.quota]),
    [['teacher1','One','EO','',''],['teacher2','Two','FAJT','','']]);
  assert.equal(day.lessons.length, 3);
  assert.deepEqual(day.assignments, []);
  assert.deepEqual(day.absences, []);
  assert.deepEqual(schedule(day).staff.map(p => p.occupied.map(o => o.period)), [[0,1,3],[0]]);
  input.lessons[0].teachers[0] = 'changed';
  assert.deepEqual(day.lessons[0].teachers, ['teacher1']);
});

test('Invalid and stale commands cannot add unknown staff, override fields or schedule a teacher twice', () => {
  const valid = command();
  const lesson = valid.lessons[0];
  for (const edit of [
    {week:''}, {date:'2099-01-10'}, {assignments:[]}, {staffIds:['teacher1','teacher1']},
    {staffIds:['teacher1','missing']}, {lessons:[]},
    {lessons:[lesson, {...lesson,id:'other'}]},
    ...[{teachers:['unknown']}, {periods:'40'}, {periods:'1,3'}, {subject:undefined}, {className:null}, {subject:'x'.repeat(121)}, {className:'A\nB'},
      {venue:{}}, {suspended:true}, {staff:[{quota:100}]}].map(change => ({lessons:[{...lesson,...change}]})),
  ]) assert.throws(() => buildBaseline({...valid, ...edit}, deploy));
  assert.throws(() => buildBaseline(valid, [...deploy,deploy[0]]), /unique ID/);
  assert.throws(() => buildBaseline(valid, [{...deploy[0],employment:'Unknown'},deploy[1]]), /employment/);
  assert.throws(() => buildBaseline(valid, []), /unique ID/);
  const missing = single();
  missing.single.blocks[0].cells[1] = ['PD','','',''];
  const rows = baselineRows(resolve(missing), date, 'single');
  assert.doesNotThrow(() => buildBaseline(baselineCommand(date,'single',staffIds,rows), deploy));
  assert.equal(rows.find(r => r.subject === 'PD').className, '');
});

test('Import refuses existing dates and history, including hidden publications', () => {
  assert.equal(checkImportDate({days:{}}, date), 'Monday');
  for (const data of [{days:{[date]:{}}}, {published:{[date]:[]}}, {archive:[{date}]}, {runs:[{date}]}])
    assert.throws(() => checkImportDate(data,date), /unused date/);
  for (const invalid of ['2099-01-10','2099-01-04','2099-02-30',''])
    assert.throws(() => checkImportDate({},invalid), /Monday to Friday/);
});

test('Legacy parser rejects empty input, oversized files and unsupported binary XLS', async () => {
  for (const n of [0,8000001])
    await assert.rejects(scripts.RosterConverter.parseFile(new ArrayBuffer(n)), /8 MB/);
  await assert.rejects(scripts.RosterConverter.parseFile(Uint8Array.of(0xd0,0xcf).buffer), /binary Excel/);
});

const last = '2099-01-16';
function selection(first = 'odd', through = last) {
  function filled(subject) {
    const grid = week(subject);
    grid.blocks[0].cells[10] = ['Music','2A','',''];
    grid.blocks[1].cells[15] = ['PE','3A','Hall',''];
    return grid;
  }
  const model = resolve(first === 'single'
    ? {layoutMode:'single-week',timing,single:filled('Math')}
    : {layoutMode:'odd-even',timing,odd:filled('Math'),even:filled('Art')});
  return baselineDates(date,through,first).map(d => ({...d,rows:baselineRows(model,d.date,d.week)}));
}

test('range includes only weekdays and switches on Monday even for Friday starts and year boundaries', () => {
  assert.deepEqual(baselineDates('2099-01-09','2099-01-12','even'),
    [{date:'2099-01-09',week:'even'},{date:'2099-01-12',week:'odd'}]);
  assert.deepEqual(baselineDates('2027-12-31','2028-01-03','odd'),
    [{date:'2027-12-31',week:'odd'},{date:'2028-01-03',week:'even'}]);
  assert.equal(baselineDates('2028-02-28','2028-03-01','single')[1].date,'2028-02-29');
  assert.throws(() => baselineDates(date,last,''), /week/);
  for (const invalid of ['2099-01-02','2099-01-10','2099-01-11','2099-03-30','2099-02-30',undefined])
    assert.throws(() => baselineDates(date,invalid,'odd'));
  assert.throws(() => baselineDates('2099-01-09','2099-03-30','single'),/2099-03-27/);
  assert.throws(() => baselineDates('2099-01-09','2099-01-19','single',2),/2099-01-16/);
});

test('a single chosen day retains the existing command and uses the same server checks', () => {
  const input = baselineRangeCommand(selection('single',date),staffIds);
  assert.deepEqual(input,command());
  assert.deepEqual(buildBaselines(input,deploy,{}),[buildBaseline(input,deploy)]);
  assert.throws(() => buildBaselines(input,deploy,{published:{[date]:[]}}),/unused date/);
  assert.throws(() => buildBaselines({...input,through:last},deploy),/import/);
  assert.throws(() => baselineRangeCommand([],staffIds),/weekday/);
});

test('ten days use one explicit mapping, fresh Deploy data, current recess and independent day records', () => {
  const previous = {policy:defaultPolicy(),recess:{baseName:'Duty',activations:[]},days:{}};
  previous.policy.layers[0].maxTotal = 7;
  for (const first of ['single','odd','even']) {
    const source = selection(first);
    const input = baselineRangeCommand(source,staffIds);
    assert.deepEqual(input.days.map(d => d.date),[5,6,7,8,9,12,13,14,15,16].map(n=>'2099-01-'+String(n).padStart(2,'0')));
    assert.equal(input.days[0].week,first);
    assert.equal(input.days[5].week,first === 'single' ? first : first === 'odd' ? 'even' : 'odd');
    assert.doesNotMatch(JSON.stringify(input),/Different|teacherCount|source|cell|quota/);
    const before = structuredClone({input,previous});
    const result = buildBaselines(input,deploy,previous);
    assert.deepEqual({input,previous},before);
    assert.equal(result.length,10);
    assert.deepEqual(result.map(d => d.lessons.length),[3,1,1,1,1,3,1,1,1,1]);
    assert.equal(result[0].lessons[0].subject,first === 'even' ? 'Art' : 'Math');
    assert.equal(result[5].lessons[0].subject,first === 'odd' ? 'Art' : 'Math');
    for (const day of result) {
      assert.equal(day.policy.layers[0].maxTotal,7);
      assert.deepEqual(day.recess,previous.recess);
      assert.deepEqual(day.staff.map(p=>p.name),['One','Two']);
      assert.deepEqual(day.assignments,[]);
    }
    result[0].staff[0].name = 'Other';
    result[0].recess.baseName = 'Other';
    result[0].lessons[0].teachers[0] = 'Other';
    assert.equal(result[1].staff[0].name,'One');
    assert.equal(result[1].recess.baseName,'Duty');
    assert.deepEqual({input,previous},before);
  }
});

test('never save a partial range, silently skip a day, or accept a per day override', () => {
  const valid = baselineRangeCommand(selection(),staffIds);
  const used = valid.days[6].date;
  for (const previous of [{days:{[used]:{}}},{published:{[used]:[]}},{archive:[{date:used}]},{runs:[{date:used}]}]) {
    const before = structuredClone(previous);
    assert.throws(() => buildBaselines(valid,deploy,previous),new RegExp(used));
    assert.deepEqual(previous,before);
  }
  for (const change of [
    x=>x.days.splice(4,1), x=>x.days.reverse(), x=>x.days.push(x.days[0]),
    x=>x.days[5].date = x.days[4].date, x=>x.days[5].week='odd',
    x=>x.days[8].staffIds=['teacher1'], x=>x.days[3].assignments=[],
    x=>x.days.at(-1).lessons = [], x=>x.days.at(-1).lessons[0].teachers=['unknown'],
    x=>x.days[5].lessons[0].periods='40', x=>x.through=date,
    x=>x.staffIds=['teacher1','teacher1'], x=>x.days[0].quota=1, x=>x.policy={},
  ]) {
    const bad = structuredClone(valid);
    change(bad);
    const previous = {days:{}};
    assert.throws(()=>buildBaselines(bad,deploy,previous));
    assert.deepEqual(previous,{days:{}});
  }
});

test('Closures preserve the original week, including an omitted first week, Monday and trailing Friday', () => {
  for (const first of ['odd','even','single']) {
    const source = selection(first);
    const ids = [...staffIds];
    for (const [i,day] of source.entries()) {
      day.skip = i !== 6;
      if (day.skip) day.rows = [];
    }
    const skipped = source.filter(day => day.skip).map(day => day.date);
    const target = source[6].date;
    const input = baselineRangeCommand(source,ids);
    const before = structuredClone(input);
    assert.equal(input.date,date);
    assert.equal(input.week,first);
    assert.equal(input.through,last);
    assert.deepEqual(input.skipped,skipped);
    assert.deepEqual(input.days.map(d => [d.date,d.week]),[
      [target,first === 'single' ? first : first === 'odd' ? 'even' : 'odd'],
    ]);
    const previous = {days:{[date]:{schoolDay:false}},archive:[{date:last}],published:{[skipped[1]]:[]}};
    const old = structuredClone(previous);
    const [day] = buildBaselines(input,deploy,previous);
    assert.equal(day.date,target);
    assert.equal(day.lessons[0].subject,'Science');
    assert.deepEqual(previous,old);
    // The command is a detached review. Later form changes cannot affect it.
    source[0].skip = false;
    source[6].rows[0].subject = 'Changed';
    ids[0] = 'Changed';
    assert.deepEqual(input,before);
    assert.throws(()=>buildBaselines(input,deploy,{runs:[{date:target}]}),/unused date/);
  }
});

test('Only explicit ordered weekday skips can remove a date from an import', () => {
  const source = selection();
  for (const n of [0,3,5]) source[n].skip = true;
  const input = baselineRangeCommand(source,staffIds);
  assert.deepEqual(input.skipped,[date,'2099-01-08','2099-01-12']);
  assert.deepEqual(buildBaselines(input,deploy).map(d=>d.date),source.filter(d=>!d.skip).map(d=>d.date));
  for (const change of [
    x=>delete x.skipped, x=>x.skipped=null, x=>x.skipped='2099-01-05', x=>x.skipped.reverse(),
    x=>x.skipped[1]=date, x=>x.skipped[0]='2099-01-04', x=>x.skipped[1]='2099-01-10',
    x=>x.skipped[2]='2099-01-19', x=>x.skipped[1]=x.days[1].date, x=>x.skipped[0]=[date],
    x=>x.days[0].date=date, x=>x.days[3].week='odd', x=>x.days[1].skip=true,
    x=>x.days.splice(3,1), x=>x.through='2099-01-19',
    x=>{ x.days=[]; x.skipped=source.map(d=>d.date); },
  ]) {
    const bad = structuredClone(input);
    change(bad);
    assert.throws(()=>buildBaselines(bad,deploy));
  }
  assert.throws(()=>baselineRangeCommand(source.map(d=>({...d,skip:true})),staffIds),/at least one weekday/);
  assert.throws(()=>buildBaselines({...command(),skipped:[date]},deploy),/import/);
});

test('Twelve school weeks switch each Monday independently of skipped weeks, dates and holidays', () => {
  for (const first of ['single','odd','even']) {
    const source = selection(first,'2099-03-27');
    assert.equal(source.length,60);
    for (const [i,day] of source.entries()) {
      const alternate = first === 'single' ? first : first === 'odd' ? 'even' : 'odd';
      assert.equal(day.week, i % 10 < 5 ? first : alternate);
      day.skip = (i>=10 && i<15) || i===20;
    }
    const command = baselineRangeCommand(source,staffIds);
    const days = buildBaselines(command,deploy);
    assert.equal(days.length,54);
    assert.equal(days.at(-1).date,'2099-03-27');
    const old = command.days.at(-1).week;
    command.days.at(-1).week = old === 'odd' ? 'even' : 'odd';
    assert.throws(()=>buildBaselines(command,deploy),/2099-03-27/);
    command.days.at(-1).week = old;
    assert.throws(()=>buildBaselines({...command,through:'2099-03-30'},deploy),/through 2099-03-27/);
  }
  const partial = baselineDates('2099-01-09','2099-03-27','even');
  assert.equal(partial.length,56);
  assert.equal(partial[1].week,'odd');
  assert.equal(partial[6].week,'even');
  assert.equal(partial.at(-1).week,'odd');
  assert.deepEqual(baselineDates('2027-12-31','2028-01-10','odd').map(day=>day.week),
    ['odd','even','even','even','even','even','odd']);
});

test('Long imports accept 36,000 lessons, reject one more and preserve the original two week limit per day', () => {
  const staff = Array.from({length:400},(_,i)=>({id:'t'+i,name:'Teacher '+i,employment:'Full time'}));
  const ids = staff.map(t=>t.id);
  const lessons = Array.from({length:5000},(_,i)=>({
    id:'l'+i,subject:'Math',className:'1A',periods:String(Math.floor(i/400)+1),teachers:[ids[i%400]],
  }));
  const input = (through,count)=>({
    date,through,week:'single',staffIds:ids,
    days:baselineDates(date,through,'single').map(day=>({...day,lessons:lessons.slice(0,count)})),
  });
  const full = input('2099-03-27',600);
  assert.equal(buildBaselines(full,staff).length,60);
  full.days.at(-1).lessons.push(lessons[600]);
  assert.throws(()=>buildBaselines(full,staff),/36,000/);
  const short = input(last,5000);
  assert.equal(buildBaselines(short,staff).length,10);
  short.days[0].lessons.push(lessons[0]);
  assert.throws(()=>buildBaselines(short,staff),/5000 lessons/);
});

test('Week choices are independent of skipped holidays, partial weeks and the year boundary',()=>{
  const days=baselineDates('2027-12-31','2028-01-17','odd',12,{'2028-01-03':'odd','2028-01-10':'even'});
  assert.deepEqual(days.filter(d=>d.date.endsWith('31')||new Date(d.date).getUTCDay()===1),
    [{date:'2027-12-31',week:'odd'},{date:'2028-01-03',week:'odd'},
     {date:'2028-01-10',week:'even'},{date:'2028-01-17',week:'even'}]);
  assert.equal(days.length,12);
  const model=resolve({layoutMode:'odd-even',timing,odd:week('Math'),even:week('Art')});
  const selection=days.map(day=>({...day,skip:!['2028-01-03','2028-01-17'].includes(day.date),
    rows:baselineRows(model,day.date,day.week)}));
  const command=baselineRangeCommand(selection,staffIds);
  assert.deepEqual(command.weekParity,{'2028-01-03':'odd','2028-01-10':'even'});
  assert.deepEqual(buildBaselines(command,deploy).map(d=>[d.date,d.lessons[0].subject]),
    [['2028-01-03','Math'],['2028-01-17','Art']]);
  assert.throws(()=>buildBaselines({...command,weekParity:{}},deploy),/2028-01-03/);
});

test('Server rejects invalid parity keys, mixed weekdays and week choices on a single week file',()=>{
  const input=baselineRangeCommand(selection(),staffIds);
  assert.equal(Object.hasOwn(input,'weekParity'),false);
  for (const weekParity of [[],null,'odd',{'2099-01-06':'odd'},{'2099-01-19':'even'},
    {'2099-01-12':'single'},{'2099-01-12':'Odd'},{'2099-01-05':'even'},{'2099-01-12':'odd'}])
    assert.throws(()=>buildBaselines({...input,weekParity},deploy));
  const single=baselineRangeCommand(selection('single'),staffIds);
  assert.throws(()=>buildBaselines({...single,weekParity:{'2099-01-12':'odd'}},deploy));
});


test('Incomplete labels keep teacher occupation without inferring shared cover, continuity or specialisms', () => {
  const input = command();
  const row = (id, periods, teacher, subject, className, venue) =>
    ({id, periods, teachers:[teacher], subject, className, venue});
  input.lessons = [
    row('first','1','teacher1','FORM','','Hall'),
    row('second','2','teacher1','FORM','','Hall'),
    row('present','1','teacher2','FORM','','Hall'),
    row('unknown','3-4','teacher1','','4A',''),
    row('roomOnly','5','teacher2','','','Lab'),
    row('pd','6','teacher1','PD','',''),
  ];
  const day = buildBaseline(input, deploy);
  assert.deepEqual(day.lessons, input.lessons);
  day.absences = [{id:'away', staff:'teacher1', periods:'1-6'}];
  const state = schedule(day);
  assert.deepEqual(state.staff.map(p=>p.occupied.map(o=>o.period)), [[1,2,3,4,6],[1,5]]);
  assert.deepEqual(state.staff[1].subjects,['FORM']);
  assert.deepEqual(state.staff[1].levels,[]);
  assert.deepEqual(state.demands.map(d=>d.lessonId),['first','second','unknown','unknown']);
  assert.ok(state.demands.every(d=>!d.sourceBlock && !d.sharedKey));
  day.absences.push({id:'alsoAway', staff:'teacher2', periods:'1,5'});
  assert.deepEqual(schedule(day).demands.map(d=>d.lessonId),['first','present','second','unknown','unknown','roomOnly']);
  day.policy.noReliefSubjects = ['*'];
  assert.deepEqual(schedule(day).demands.map(d=>d.lessonId),['unknown','unknown','roomOnly']);
});

test('aSc preserves a group without a form class, including a class shaped group label',async()=>{
  const data=single(), friday='2099-01-09';
  data.single.blocks[1].cells[24]=['English','','','5B'];
  const rows=baselineRows(resolve(data),friday,'single');
  const input=baselineCommand(friday,'single',staffIds,rows);
  const day=buildBaseline(input,deploy);
  const {ascDay,standaloneDay}=await import('../offline/day.js');
  const local=ascDay(resolve(data),friday,'single');
  for (const row of [rows[0],input.lessons[0],day.lessons[0],local.lessons[0],standaloneDay(local).lessons[0]]) {
    assert.equal(row.className,'5B');
    assert.equal(row.groupOnly,true);
  }
  const first=command();
  assert.ok(!('groupOnly' in first.lessons[0]));
  for (const patch of [{groupOnly:1},{groupOnly:false},{className:''},{className:'4A · 5B'}])
    assert.throws(()=>buildBaseline({...input,lessons:[{...input.lessons[0],...patch}]},deploy));
});

test('Both weeks supply form classes even for one imported day. Group labels and lesson venues are excluded',async()=>{
  const {baselineForms}=await import('../public/roster-import.js');
  const model={layoutMode:'odd-even',odd:week(),even:week()};
  model.even.blocks[0].cells[6]=['Math','P4A, 6Brave','Shared hall','5B'];
  model.even.blocks[1].cells[7]=['Art','','Hall','1A'];
  const forms=baselineForms(model);
  assert.deepEqual(forms,[{name:'4A',level:4,suffix:'A'},{name:'4B',level:4,suffix:'B'},
    {name:'6Brave',level:6,suffix:'Brave'}]);
  const metadata={baselineRecess:{4:[5,6],6:[]},formClasses:forms};
  const one=baselineRangeCommand([{date,week:'odd',rows:baselineRows(model,date,'odd')}],staffIds,metadata);
  const [day]=buildBaselines(one,deploy);
  assert.deepEqual(day.formClasses,forms);
  assert.deepEqual(day.baselineRecess,metadata.baselineRecess);
  day.baselineRecess[4].push(7);
  assert.deepEqual(one.baselineRecess[4],[5,6]);
  for(const k of ['formClasses','baselineRecess']) assert.equal(Object.hasOwn(buildBaseline(command(),deploy),k),false);
});

test('An explicit group equal to its class survives the original aSc reader and adjacent lesson import',()=>{
  const raw=single();
  const {cells}=raw.single.blocks[0];
  cells[0]=['Math','4A','Hall',''];
  cells[1]=['Math','4A','Hall','4A'];
  cells[2]=['Math','4A','Hall','4A'];
  cells[3]=['Art','4A;4B','Lab','Blue'];
  const rows=baselineRows(resolve(raw),date,'single');
  const day=buildBaseline(baselineCommand(date,'single',staffIds,rows),deploy);
  assert.deepEqual(day.lessons.filter(l=>l.teachers[0]==='teacher1').map(l=>[l.className,l.periods]),
    [['4A','0'],['4A · 4A','1-2'],['4A;4B · Blue','3']]);
});

test('A literal source delimiter needs a reviewed correction before creating class or group membership',async()=>{
  const {baselineForms}=await import('../public/roster-import.js');
  for (const [label,group,corrected] of [['5A · North','','5A North'],['','Blue · Red','Blue Red'],
    ['5A · North','Blue','5A North · Blue'],['5A','Blue · Red','5A · Blue Red']]) {
    const raw=single();
    raw.single.blocks[0].cells[0]=['Art',label,'Hall',group];
    const model=resolve(raw);
    if (label==='5A · North') assert.equal(baselineForms(model).some(form=>form.name==='5A'),false);
    const rows=baselineRows(model,date,'single');
    assert.throws(()=>baselineCommand(date,'single',staffIds,rows),/Review the Class/);
    rows[0].className=corrected;
    const lesson=buildBaseline(baselineCommand(date,'single',staffIds,rows),deploy).lessons[0];
    assert.equal(lesson.className,corrected);
    assert.equal(!!lesson.groupOnly,!label);
  }
});
