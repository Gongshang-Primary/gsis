import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { baselineCommand, baselineRows, buildBaseline, checkImportDate, matchNames,
  resolveTimetable } from '../public/roster-import.js';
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
    ...[{teachers:['unknown']}, {periods:'40'}, {periods:'1,3'}, {subject:''}, {className:''},
      {venue:{}}, {suspended:true}, {staff:[{quota:100}]}].map(change => ({lessons:[{...lesson,...change}]})),
  ]) assert.throws(() => buildBaseline({...valid, ...edit}, deploy));
  assert.throws(() => buildBaseline(valid, [...deploy,deploy[0]]), /unique ID/);
  assert.throws(() => buildBaseline(valid, [{...deploy[0],employment:'Unknown'},deploy[1]]), /employment/);
  assert.throws(() => buildBaseline(valid, []), /unique ID/);
  const missing = single();
  missing.single.blocks[0].cells[1] = ['PD','','',''];
  const rows = baselineRows(resolve(missing), date, 'single');
  assert.throws(() => buildBaseline(baselineCommand(date,'single',staffIds,rows), deploy), /subject, class/);
  rows.find(r => r.subject === 'PD').className = 'Staff';
  assert.doesNotThrow(() => buildBaseline(baselineCommand(date,'single',staffIds,rows), deploy));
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
