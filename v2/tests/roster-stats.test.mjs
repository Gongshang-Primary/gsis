import test from 'node:test';
import assert from 'node:assert/strict';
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

test('daily activity uses latest publication, counts unique periods and keeps combined cover free', () => {
  const data = fixture(), before = structuredClone(data);
  const summary = summariseRange(data,date(1),date(9),admin);
  assert.deepEqual(data,before);
  assert.equal(summary.unknown,4);
  const daily = statisticsTable(summary,'date');
  assert.deepEqual(rowValues(daily,date(1)),[date(1),'Visible',1,4,2,1,1]);
  assert.deepEqual(rowValues(daily,date(2)),[date(2),'Draft',1,2,'','','']);
  assert.deepEqual(rowValues(daily,date(3)),[date(3),'Hidden',0,0,0,0,0]);
  const teachers = statisticsTable(summary,'teacher');
  assert.deepEqual(rowValues(teachers,'a'),['New name',1,4,1,0,1]);
  assert.deepEqual(rowValues(teachers,'b'),['Sam',1,2,2,1,1]);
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
  assert.deepEqual(rowValues(first,'b'),['Sam',1,1,'',0,0,0,0,0,'',0]);
  assert.equal(rowValues(last,'a').at(-1),1);
  assert.deepEqual(rowValues(statisticsTable(summary,'matrix','combined'),'b').slice(1,4),[1,1,'']);
  assert.deepEqual(rowValues(statisticsTable(summary,'matrix','relief'),'b').slice(1,4),[2,2,'']);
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
    assert.equal(summary.unknown,6);
    assert.deepEqual(rowValues(statisticsTable(summary,'date'),date(1)),[date(1),'Visible',1,4,1,0,1]);
  }
});

test('matrix controls page locally and pass the entire range to Export All', t => {
  globalThis.document = { createElement: () => ({style:{}, setAttribute(){}, append(){}, add(){}}) };
  globalThis.Option = class {};
  t.after(() => {delete globalThis.document; delete globalThis.Option;});
  let controls, table;
  const ui = {
    tools:{replaceChildren(...nodes){ controls = nodes; }, after(){}},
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
  assert.match(table.fields[1][2](a).style.background,/100%/);
  back.onclick();
  assert.equal(table.fields.length,9);
  assert.equal(table.columns.length,11);
});
