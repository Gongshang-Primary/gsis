import test from 'node:test';
import assert from 'node:assert/strict';
import { display, emptyDay } from '../public/suite-roster-policy.js';
import { summariseRange, statistics, statisticsTable } from '../public/roster-tools.js';

const date = i => '2027-01-' + String(i).padStart(2,'0');
const admin = {role:'admin'};
const officer = {role:'power',email:'officer@gsps.edu.sg'};
function fixture() {
  const data = {days:{}, published:{}, visibility:{}, onDuty:{}, archive:[{date:date(1), rows:[{cover:'Private history'}]}]};
  for (let i=1; i<=9; i++) {
    const d = date(i);
    data.days[d] = {
      staff:[{id:'a', name:i===1 ? 'Sam' : 'New name', email:'private@gsps.edu.sg'}, {id:'b',name:'Sam'}],
      absences:[], assignments:[{staffId:'b',demandId:'draft-only'}]
    };
    data.onDuty[d] = [officer.email];
    if (i!==2) data.published[d] = [];
  }
  data.days[date(1)].absences = [
    {staff:'a',periods:'0-2',reason:'Private reason'}, {staff:'a',periods:'2,4'},
  ];
  data.days[date(2)].absences = [{staff:'b',periods:'1-2'}];
  data.published[date(1)] = [
    {coverStaffId:'b',cover:'Sam',period:0,charge:0},
    {coverStaffId:'b',cover:'Sam',period:1},
    {coverStaffId:'b',cover:'Sam',period:1},
    {cover:'Sam',period:2},
    {coverStaffId:'b',cover:'Sam',period:3,charge:8},
    {coverStaffId:'b',cover:'Sam',period:40},
    {cover:'',coverStaffId:null,period:4},
  ];
  data.visibility[date(1)] = true;
  data.days[date(8)].staff.pop();
  data.published[date(9)] = [{coverStaffId:'a',cover:'New name',period:4}];
  return data;
}

const rowValues = (report, id) => {
  const row = report.rows.find(r => r.id===id);
  return report.columns.map(c => c.excel(row));
};

test('Identical teacher names remain distinct by record in summaries, matrix and exported rows',()=>{
  const data=fixture();
  for (const user of [admin,officer]) {
    const summary=summariseRange(data,date(1),date(1),user);
    const teacher=statisticsTable(summary,'teacher');
    const matrix=statisticsTable(summary,'matrix','absent');
    const labels=teacher.rows.map(row=>row.name);
    assert.equal(new Set(labels).size,2);
    for (const row of teacher.rows) {
      assert.equal(rowValues(teacher,row.id)[0],row.name);
      assert.equal(rowValues(matrix,row.id)[0],row.name);
      assert.match(row.name,/^Sam /);
    }
    assert.deepEqual(summary.totals.map(p=>p.name),['Sam','Sam']);
    assert.doesNotMatch(JSON.stringify(labels),/@|private/i);
  }
});

test('Record numbers follow each visible ID across reports, including an earlier annual namesake',()=>{
  const data=fixture();
  data.days[date(1)].staff=[{id:'0',name:'Sam'}];
  data.days[date(2)].staff[0].name='Sam';
  data.days[date(2)].absences.push({staff:'retired',periods:''});
  for (const user of [admin,officer]) {
    const summary=summariseRange(data,date(2),date(2),user);
    const totals=statisticsTable(summary,'teacher');
    const activity=statisticsTable(summary,'activity');
    const record=activity.columns.find(c=>c.key==='record');
    const b=activity.rows.find(row=>row.staff==='b');
    const label='Sam · '+record.excel(b);
    assert.equal(rowValues(totals,'b')[0],label);
    assert.equal(rowValues(totals,'retired')[3],1);
    if (user===admin) assert.equal(rowValues(statisticsTable(summary,'annual'),'b')[1],label);
    else assert.equal(summary.annual.length,0);
    assert.equal(statisticsTable(summary,'date').columns[4].label,'Teachers with unknown periods');
    assert.equal(statisticsTable(summary,'running').columns[4].label,'Teacher days with unknown periods');
  }
});

test('Count an unknown day once per teacher alongside the known periods, including mixed evidence',()=>{
  const data=fixture();
  data.days[date(1)].absences.push({staff:'a',periods:''},{staff:'a',periods:''},{staff:'b',periods:''});
  data.days[date(2)].absences.push({staff:'a',periods:''});
  const summary=summariseRange(data,date(1),date(2),admin);
  const table=statisticsTable(summary,'teacher');
  assert.equal(table.columns.find(c=>c.key==='unknownDays')?.label,'Days with unknown periods');
  assert.deepEqual(rowValues(table,'a').slice(1,4),[2,4,2]);
  assert.deepEqual(rowValues(table,'b').slice(1,4),[2,2,1]);
  assert.deepEqual(summary.details.map(d=>d.unknownDays),[2,1]);
  assert.equal(summary.details.at(-1).running.unknownDays,3);
});

test('unverified charges never appear as zero for the affected teacher or date',()=>{
  for (const flag of [{accountingUnconfirmed:true},{actualReviewRequired:true},{status:'unconfirmed'},{charge:9}]) {
    const data=fixture();
    data.published[date(1)]=[{coverStaffId:'b',cover:'Sam',period:0,...flag}];
    const summary=summariseRange(data,date(1),date(1),admin);
    assert.equal(summary.unknown,1);
    assert.equal(summary.totals.find(p=>p.id==='b').charged,'');
    assert.equal(summary.details[0].relief,'');
    for (const [view,id] of [['teacher','b'],['date',date(1)],['running',date(1)]])
      assert.deepEqual(rowValues(statisticsTable(summary,view),id).slice(-3),Array(3).fill('Unavailable'));
    for (const metric of ['relief','combined','charged']) {
      const table=statisticsTable(summary,'matrix',metric);
      assert.deepEqual(rowValues(table,'b'),['Sam · Record 2','Unavailable','Unavailable']);
      assert.deepEqual(rowValues(table,'a'),['Sam · Record 1',0,0]);
    }
    assert.deepEqual(rowValues(statisticsTable(summary,'matrix','absent'),'a'),['Sam · Record 1',4,4]);
    const completed=summariseRange(data,date(1),date(1),admin,'completed');
    assert.deepEqual(rowValues(statisticsTable(completed,'matrix','charged'),'b'),['Sam · Record 2','','']);
  }
});

test('mixed evidence follows a teacher across days without marking unrelated staff or periods',()=>{
  const data=fixture();
  data.published[date(1)]=[{coverStaffId:'a',cover:'Sam',period:0,accountingUnconfirmed:true},
    {coverStaffId:'b',cover:'Sam',period:1,charge:0}];
  const summary=summariseRange(data,date(1),date(9),admin);
  const matrix=statisticsTable(summary,'matrix','charged');
  assert.deepEqual(rowValues(matrix,'a'),['New name · Record 1','1 known','Unavailable','',0,0,0,0,0,0,1]);
  assert.deepEqual(rowValues(matrix,'b'),['Sam · Record 2',0,0,'',0,0,0,0,0,'',0]);
  assert.deepEqual(rowValues(statisticsTable(summary,'date'),date(1)).slice(-3),['1 known','1 known','0 known']);
  assert.deepEqual(rowValues(statisticsTable(summary,'running'),date(9)).slice(-3),['2 known','1 known','1 known']);
  assert.equal(summary.coverage.assigned,2);
});

test('timetable absence labels and exports exclude calendar reports and private reasons',()=>{
  const data=fixture();
  data.absenceCalendar=[{date:date(3),email:'private@gsps.edu.sg',periods:[1,2],reliefRequired:false,reason:'Private reason'}];
  const summary=summariseRange(data,date(2),date(3),admin);
  const matrix=statisticsTable(summary,'matrix','absent');
  assert.match(matrix.columns[1].label,/timetable/i);
  assert.deepEqual(rowValues(matrix,'a'),['New name',0,0,0]);
  assert.deepEqual(rowValues(matrix,'b'),['Sam',2,2,0]);
  assert.doesNotMatch(JSON.stringify(summary),/private/i);
  assert.equal(summary.entries[0].type,'Timetable absence');
});

test('Activity keeps the original published name for authorised comparison without merging identities',()=>{
  const data=fixture();
  data.published[date(1)]=[{coverStaffId:'a',cover:'Former name',period:0,charge:0}];
  data.published[date(3)]=[{coverStaffId:'b',cover:'Sam',period:1}];
  const activity=user=>statisticsTable(summariseRange(data,date(1),date(3),user),'activity');
  const report=activity(admin);
  const published=report.columns.find(c=>c.key==='publishedName');
  assert.ok(published);
  assert.deepEqual(report.rows.map(r=>[r.staff,r.name,published.excel(r)]),[
    ['a','Sam',''],['a','Sam','Former name'],['b','Sam',''],['b','Sam','']]);
  assert.equal(activity(officer).columns.some(c=>c.key==='publishedName'),false);
  assert.doesNotMatch(JSON.stringify(activity(officer).rows),/Former name/);
});

test('daily activity uses latest publication, counts unique periods and keeps combined cover free', () => {
  const data = fixture(), before = structuredClone(data);
  const summary = summariseRange(data,date(1),date(9),admin);
  assert.deepEqual(data,before);
  assert.equal(summary.unknown,5);
  const daily = statisticsTable(summary,'date');
  assert.deepEqual(rowValues(daily,date(1)),[date(1),'Visible',1,4,0,'1 known','1 known','0 known']);
  assert.deepEqual(rowValues(daily,date(2)),[date(2),'Draft',1,2,0,'','','']);
  assert.deepEqual(rowValues(daily,date(3)),[date(3),'Hidden',0,0,0,0,0,0]);
  const teachers = statisticsTable(summary,'teacher');
  // A publication with a missing teacher ID cannot be assigned by display name.
  assert.deepEqual(rowValues(teachers,'a'),['New name · Record 1',1,4,0,'1 known','0 known','1 known']);
  assert.deepEqual(rowValues(teachers,'b'),['Sam · Record 2',1,2,0,'1 known','1 known','0 known']);
  assert.doesNotMatch(JSON.stringify(summary),/private|draft-only/i);
});

test('matrix pages seven dates, exports all, distinguishes unknown from zero and totals by stable ID', () => {
  const summary = summariseRange(fixture(),date(1),date(9),admin);
  const first = statisticsTable(summary,'matrix','charged',0);
  const last = statisticsTable(summary,'matrix','charged',7);
  assert.equal(first.fields.length,9);
  assert.equal(last.fields.length,4);
  assert.equal(first.columns.length,11);
  assert.deepEqual(first.columns.map(c=>c.label),last.columns.map(c=>c.label));
  assert.match(first.columns[3].label,/2027-01-02.*Draft/);
  assert.match(first.columns.at(-1).label,/2027-01-09.*Hidden/);
  assert.deepEqual(rowValues(first,'b'),['Sam · Record 2','0 known','0 known','',0,0,0,0,0,'',0]);
  assert.equal(rowValues(first,'a')[2],'Unavailable');
  assert.equal(rowValues(last,'a').at(-1),1);
  assert.deepEqual(rowValues(statisticsTable(summary,'matrix','combined'),'b').slice(1,4),['1 known','1 known','']);
  assert.deepEqual(rowValues(statisticsTable(summary,'matrix','relief'),'b').slice(1,4),['1 known','1 known','']);
  assert.deepEqual(rowValues(statisticsTable(summary,'matrix','absent'),'b').slice(1,4),[2,0,2]);
  const draft = summariseRange(fixture(),date(2),date(2),admin);
  assert.deepEqual(rowValues(statisticsTable(draft,'matrix','charged'),'b'),['Sam','','']);
});

test('officers see only authorised saved dates, including in matrix export', () => {
  const data = fixture();
  data.onDuty[date(1)] = ['other@gsps.edu.sg'];
  data.days[date(1)].staff[0].name = 'Confidential';
  delete data.onDuty[date(2)];
  const report = summariseRange(data,date(1),date(5),officer);
  assert.deepEqual(report.details.map(d=>d.date),[date(3),date(4),date(5)]);
  assert.equal(report.unknown,0);
  const table = statisticsTable(report,'matrix','relief');
  assert.equal(table.columns.length,5);
  assert.doesNotMatch(JSON.stringify(table),/Confidential|2027-01-0[12]/);
  for (const role of ['user','power','unknown']) {
    assert.deepEqual(summariseRange(data,date(1),date(2),{...officer,role}).details,[]);
  }
  assert.equal(summariseRange(data,date(1),date(5),{...officer,role:'user'}).details.length,3);
  assert.equal(summariseRange(data,date(1),date(5),{...officer,role:'unknown'}).details.length,0);
});

test('conflicting R for the same staff period is excluded irrespective of input order', () => {
  const data = fixture();
  data.published[date(1)].push({coverStaffId:'b',cover:'Sam',period:0,charge:1});
  for (const reverse of [false,true]) {
    if (reverse) data.published[date(1)].reverse();
    const summary = summariseRange(data,date(1),date(1),admin);
    assert.equal(summary.unknown,7);
    assert.deepEqual(rowValues(statisticsTable(summary,'date'),date(1)),[date(1),'Visible',1,4,0,'Unavailable','Unavailable','Unavailable']);
  }
});

test('matrix controls page locally and pass the entire range to Export All', t => {
  globalThis.document = { createElement: () => ({style:{}, setAttribute(){}, append(){}, add(){}}) };
  globalThis.Option = class {};
  t.after(() => {delete globalThis.document; delete globalThis.Option;});
  let controls, table;
  const ui = {
    tools:{style:{},replaceChildren(...nodes){ controls = nodes; }, after(){}},
    render(name,rows,fields,{columns}) { table = {name,rows,fields,columns}; },
  };
  statistics(ui,{data:fixture(),user:admin,status(){}},date(9),{});
  const [,,group,metric,back,next] = controls;
  assert.equal(metric.hidden,true);
  group.value = 'matrix';
  group.onchange();
  assert.equal(back.disabled,true);
  assert.equal(next.hidden,false);
  next.onclick();
  assert.equal(next.disabled,true);
  metric.value = 'charged';
  metric.onchange();
  assert.equal(table.fields.length,4);
  assert.equal(table.columns.length,11);
  const a = table.rows.find(r => r.id === 'a');
  assert.equal(table.fields.at(-1)[3](a),1);
  assert.equal(table.fields[1][2](a),'1 known');
  back.onclick();
  assert.equal(table.fields.length,9);
  assert.equal(table.columns.length,11);
});

test('cumulative statistics count each teacher day once and retain gaps in the evidence', () => {
  const data = fixture();
  data.days[date(2)].absences[0].periods = '';
  const summary = summariseRange(data,date(1),date(9),admin);
  const table = statisticsTable(summary,'running');
  assert.deepEqual(rowValues(table,date(1)), [date(1),'Visible',1,4,0,'1 known','1 known','0 known']);
  assert.deepEqual(rowValues(table,date(2)), [date(2),'Draft',2,4,1,'1 known','1 known','0 known']);
  assert.deepEqual(rowValues(table,date(9)), [date(9),'Hidden',2,4,1,'2 known','1 known','1 known']);
  const draft = summariseRange(data,date(2),date(2),admin);
  assert.deepEqual(rowValues(statisticsTable(draft,'running'),date(2)), [date(2),'Draft',1,0,1,'','','']);
  assert.equal(rowValues(statisticsTable(draft,'matrix','absent'),'b').at(-1),'');
  assert.deepEqual(statisticsTable(summary,'activity').rows.map(r=>[r.date,r.name,r.type,r.slots]),[
    [date(1),'Sam','Timetable absence','0, 1, 2, 4'], [date(1),'Sam','Combined','0'],
    [date(1),'Sam','Unverified cover','1'], [date(1),'Sam','Unverified cover','1'],
    [date(1),'Unknown','Unverified cover','2'], [date(1),'Sam','Unverified cover','3'],
    [date(1),'Sam','Unverified cover','Unknown'], [date(2),'Sam','Timetable absence','Unknown'], [date(9),'New name','Relief','4']
  ]);
});

test('published snapshots do not attest completion, even with acknowledgements or stray completion flags', () => {
  const day=emptyDay(date(5));
  day.staff=['a','b'].map(id=>({id,name:'Teacher '+id,group:'EO',quota:'5',available:'0-16'}));
  day.lessons=[{id:'lesson',teachers:['a'],periods:'2',subject:'Math',className:'2A'}];
  day.absences=[{id:'absence',staff:'a',periods:'2'}];
  day.assignments=[{demandId:display(day)[0].id,staffId:'b',origin:'manual'}];
  const published=display(day);
  assert.equal(published[0].coverStaffId,'b');
  assert.equal(published[0].completionStatus,undefined);
  const data={days:{[day.date]:day},published:{[day.date]:published}};
  for (const extra of [{},{acknowledged:true},{status:'completed',completionStatus:'completed'}]) {
    Object.assign(published[0],extra);
    const report=summariseRange(data,date(1),date(9),admin,'completed');
    assert.equal(report.details[0].relief,'');
    assert.equal(report.entries.filter(e=>e.type!=='Timetable absence').length,0);
    assert.equal(report.coverage.assigned,1);
    assert.equal(report.coverage.completed,null);
    assert.equal(report.coverage.unavailableDates,8);
    assert.equal(report.coverage.hidden,1);
    assert.equal(rowValues(statisticsTable(report,'matrix','relief'),'b').at(-1),'');
    const all=summariseRange(data,date(1),date(9),admin);
    assert.equal(all.details[0].charged,1);
    assert.equal(all.entries.at(-1).evidence,'Published');
  }
});

test('coverage counts only authorised saved dates and separates drafts from withheld publications',()=>{
  const data=fixture();
  delete data.onDuty[date(1)];
  const report=summariseRange(data,date(1),date(10),officer);
  assert.deepEqual(report.coverage,{
    calendarDays:10,unavailableDates:2,hidden:7,visible:0,draft:1,assigned:1,completed:null,
  });
  assert.equal(report.details[0].status,'Draft');
  assert.equal(report.countedDates,7);
  assert.equal(summariseRange(data,date(2),date(1),admin).coverage.calendarDays,0);
});

test('opening balances alone never prove zero later activity or completed annual R',()=>{
  const data=fixture();
  Object.assign(data.days[date(2)].staff[0],{given:'5',entitlement:'10'});
  const annual=to=>statisticsTable(summariseRange(data,date(1),to,admin),'annual');
  assert.deepEqual(rowValues(annual(date(2)),'a'),['','New name · Record 1',date(2),5,'','',10,'','','Opening only']);
  assert.equal(rowValues(annual(date(3)),'a')[7],50);
  data.days[date(3)].staff.shift();
  assert.equal(rowValues(annual(date(3)),'a').at(-1),'Opening only');
});

test('annual R uses the latest opening once, excludes combined cover and stops on missing evidence', () => {
  const data = fixture();
  const day = n => data.days[date(n)].staff[0];
  Object.assign(day(1),{given:'2',entitlement:'20'});
  Object.assign(day(4),{given:'5',entitlement:'20'});
  Object.assign(data.days[date(4)].staff[1],{given:'0',entitlement:'8'});
  data.published[date(3)] = [{coverStaffId:'a',cover:'New name',period:3}];
  data.published[date(4)] = [{coverStaffId:'a',cover:'New name',period:1,charge:0}];
  data.published[date(6)] = [{coverStaffId:'a',cover:'New name',period:1}];
  const table = () => statisticsTable(summariseRange(data,date(8),date(9),admin),'annual');
  assert.deepEqual(rowValues(table(),'a'), [2,'New name',date(4),5,2,7,20,35,date(9),'Published']);
  assert.deepEqual(rowValues(table(),'b'), [1,'Sam',date(4),0,0,0,8,0,'','Published']);
  assert.equal(statisticsTable(summariseRange(data,date(1),date(9),officer),'annual').rows.length,0);
  data.published[date(6)].push({...data.published[date(6)][0]});
  assert.equal(rowValues(table(),'a')[7],'');
  assert.match(rowValues(table(),'a').at(-1),/Check/);
  Object.assign(day(7),{given:'3',entitlement:''});
  assert.equal(rowValues(table(),'a')[7],'');
  assert.match(rowValues(table(),'a').at(-1),/opening/);
  data.days['2028-01-03'] = {staff:[{...day(1),given:'',entitlement:''}],absences:[]};
  const later = statisticsTable(summariseRange(data,'2028-01-01','2028-01-03',admin),'annual');
  assert.equal(rowValues(later,'a')[7],'');
});

test('statistics details omit private text, archives and dates outside a duty assignment', () => {
  const data = fixture();
  delete data.onDuty[date(1)];
  const row = data.published[date(9)][0];
  Object.assign(row,{className:'4A',subject:'Music',venue:'Room',absent:'Private',reason:'Private'});
  const report = summariseRange(data,date(1),date(9),officer);
  const entries = statisticsTable(report,'activity');
  assert.equal(entries.rows.length,2);
  assert.deepEqual(rowValues(entries,entries.rows.at(-1).id),
    [date(9),'New name','Relief','4','4A','Music','Room','Hidden','Published']);
  assert.doesNotMatch(JSON.stringify(report),/2027-01-01|private|draft-only/i);
});

test('saved teachers without activity show zero on published dates and blanks on drafts', () => {
  const data = fixture();
  const summary = summariseRange(data,date(2),date(3),admin);
  const rows = statisticsTable(summary,'matrix');
  assert.deepEqual(rowValues(rows,'a'),['New name',0,'',0]);
  assert.deepEqual(rowValues(rows,'b'),['Sam',0,'',0]);
  assert.deepEqual(statisticsTable(summariseRange(data,'',date(3),admin),'teacher').rows,[]);
  assert.deepEqual(statisticsTable(summariseRange(data,date(3),'',admin),'annual').rows,[]);
});

test('Admin report dates are distinct from timetable figures and omit account identities and absence details',()=>{
  const data=fixture();
  const report={date:date(3),email:'private@example.org',reason:'Private reason',periods:[0,1],reliefRequired:false};
  data.absenceCalendar=[report,{...report,periods:[1,2]},{...report,periods:undefined,start:'08:00',end:'10:00'},
    {...report,date:date(10),periods:undefined},{...report,date:date(4),email:''},{...report,date:date(2)}];
  const table=user=>statisticsTable(summariseRange(data,date(3),date(10),user),'reports');
  const visible=table(admin);
  assert.equal(visible.rows.length,3);
  assert.deepEqual(rowValues(visible,date(3)),[date(3),3,1,'3 known',1,0,0]);
  assert.deepEqual(rowValues(visible,date(4)),[date(4),1,'Unavailable','Unavailable',0,1,0]);
  assert.deepEqual(rowValues(visible,date(10)),[date(10),1,1,'Unavailable',1,0,'No saved date']);
  assert.doesNotMatch(JSON.stringify(visible.rows),/private|08:00|10:00/i);
  for (const user of [officer,{role:'power'},undefined]) assert.deepEqual(table(user).rows,[]);
});
