import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyDay, publishedCounts, reconcileDuties } from '../public/suite-roster-policy.js';
import { summariseRange, statisticsTable } from '../public/roster-stats.js';
import { copyPreview } from '../public/suite-roster-copy.js';

const date='2099-01-05',next='2099-01-06';
function day() {
  const src=emptyDay(date);
  src.staff=['A','B'].map(id=>({id,name:id,group:'EO',available:'1-12',quota:'5',given:'2',entitlement:'5'}));
  return src;
}
const duty={id:'math_1:x',cover:'A',coverStaffId:'A',period:1,charge:1};
const options={annual:true,weekly:true};
const admin={role:'admin'};
for (const [kind,extra] of [
  ['accounting unconfirmed',{accountingUnconfirmed:true}],
  ['actual review required',{actualReviewRequired:true}],
  ['unconfirmed status',{status:'unconfirmed'}],
  ['invalid R charge',{charge:2}],
  ['missing staff ID',{coverStaffId:''}],
  ['orphan charge',{coverStaffId:null,cover:''}],
  ['malformed cover name',{cover:' '}],
  ['broken duty ID',{id:''}],
]) test('Uncertain charges never become a trusted new opening · '+kind,()=>{
  const data={days:{[date]:day()},published:{[date]:[{...duty,...extra}]}};
  assert.equal(publishedCounts(data.published[date]),null);
  assert.equal(reconcileDuties([duty],data.published[date])('A').published,'');
  const result=copyPreview(data,emptyDay(next),date,options);
  assert.equal(result.unknown,1);
  assert.equal(result.canAnnual,false);
  assert.equal(result.canWeekly,false);
  const [t]=result.day.staff;
  assert.deepEqual([t.given,t.entitlement,t.quota],['','','']);
  data.days[next]=result.day;
  data.published[next]=[];
  const [a]=summariseRange(data,next,next,admin).annual;
  assert.equal(a.evidence,'Check published records');
  assert.equal(a.rank,undefined);
  assert.equal(a.percent,'');
});

for (const [kind,extra] of [
  ['different duty in the same period',{id:'art_1:y'}],
  ['incompatible charges',{id:'art_1:y',charge:0}],
  ['repeated receipt',{}],
  ['one receipt for two periods',{period:2}],
  ['one receipt for different staff',{cover:'B',coverStaffId:'B'}],
]) test('Every disputed receipt is excluded from reports and exports · '+kind,()=>{
  for(const reverse of [false,true]){
    const records=[duty,{...duty,...extra}];
    const data={days:{[date]:day()},published:{[date]:reverse?records.reverse():records}};
    const summary=summariseRange(data,date,date,admin);
    assert.equal(summary.unknown,2);
    assert.equal(summary.disputedPeriods,extra.period || extra.coverStaffId ? 0 : 1);
    assert.equal(summary.coverage.assigned,0);
    assert.equal(summary.details[0].relief,'');
    assert.ok(summary.entries.every(e=>/Duplicate/.test(e.evidence)));
    for (const view of ['teacher','matrix','date','running']) {
      const table=statisticsTable(summary,view,'charged');
      const target=table.rows.find(row=>row.id===(view==='date'||view==='running'?date:'A'));
      assert.equal(table.columns.at(-1).excel(target),'Unavailable');
    }
    assert.equal(publishedCounts(records),null);
    assert.equal(copyPreview(data,emptyDay(next),date,options).canAnnual,false);
  }
});

test('Genuine combined cover has one period and no R charge. Other dates are independent.',()=>{
  const data={days:{[date]:day()},published:{
    [date]:[{...duty,charge:0}],
    ['2099-01-07']:[{...duty,status:'unconfirmed'}],
  }};
  assert.deepEqual(publishedCounts(data.published[date]),{A:0});
  assert.deepEqual(publishedCounts(data.published[date],{includeCombined:true}),{A:1});
  const copy=copyPreview(data,emptyDay(next),date,options);
  assert.equal(copy.day.staff[0].quota,'5');
  assert.equal(copy.day.staff[0].given,'2');
  assert.equal(summariseRange(data,date,date,admin).details[0].combined,1);
});

test('One receipt cannot be both filled and unfilled in either order',()=>{
  const rows=[duty,{id:duty.id,period:1,cover:'',coverStaffId:null,origin:'Unfilled'}];
  assert.deepEqual(publishedCounts([rows[1]]),{});
  assert.equal(publishedCounts(rows),null);
  assert.equal(publishedCounts(rows.reverse()),null);
});

test('Copy and annual rankings keep malformed, excluded and inactive balances out of the calculation',()=>{
  const source=day(),target=day();
  target.date=next;
  const data={days:{[date]:source,[next]:target},published:{[date]:[],[next]:[]}};
  for (const patch of [{active:false},{group:'Excluded'},{given:' ',quota:false,entitlement:['2']}]) {
    target.staff[0]={...source.staff[0],...patch};
    const copy=copyPreview(data,emptyDay('2099-01-07'),next,options);
    const [a]=copy.day.staff;
    assert.deepEqual([a.given,a.entitlement,a.quota],['','','']);
    assert.equal(copy.day.staff[1].given,'2');
    const annual=summariseRange(data,date,next,admin).annual;
    assert.equal(annual.find(row=>row.id==='A').rank,undefined);
    assert.equal(annual.find(row=>row.id==='B').rank,1);
    assert.equal(summariseRange(data,date,date,admin).annual.filter(row=>row.rank).length,2);
  }
});

test('Annual usage rank compares the exact amounts when both displayed percentages round to 50',()=>{
  const source=day();
  Object.assign(source.staff[0],{given:'1',entitlement:'2'});
  Object.assign(source.staff[1],{given:'10000',entitlement:'20001'});
  const data={days:{[date]:source},published:{[date]:[]}};
  assert.deepEqual(summariseRange(data,date,date,admin).annual.map(p=>[p.id,p.percent,p.rank]),
    [['B',50,1],['A',50,2]]);
});
