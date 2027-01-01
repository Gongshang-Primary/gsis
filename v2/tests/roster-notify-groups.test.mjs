import {test} from 'node:test';
import assert from 'node:assert/strict';
import {noticeGroups} from '../public/roster-notify-groups.js';

test('Daily Notify groups shared absences by staff identity without doubling cover or splitting names',()=>{
  const staff=[{id:'a',name:'Taylor, A'},{id:'b',name:'Taylor, A'},{id:'c',name:'Sam'}];
  const rows=[{id:'pair',period:3,className:'4B',coverStaffId:'c',cover:'Sam',origin:'manual',charge:0},
    {id:'free',period:1,origin:'Unfilled'},{id:'skip',period:2,origin:'No relief'}];
  const demands=[{id:'pair',absentStaffIds:['a','b']},{id:'skip',absentStaffIds:['a']},{id:'free',absentStaffIds:['a']}];
  const absent=noticeGroups(rows,demands,staff,'absent');
  assert.equal(absent.length,2);
  assert.deepEqual(absent.map(group=>group.rows.map(r=>r.period)),[[1,2,3],[3]]);
  assert.deepEqual(absent.map(group=>group.name),['Taylor, A','Taylor, A']);
  const relief=noticeGroups(rows,demands,staff,'relief');
  assert.equal(relief.find(group=>group.name==='Sam').rows.length,1);
  assert.deepEqual(relief.map(group=>group.name),['Sam','Unfilled','No relief']);
  assert.equal(rows[0].period,3);
});
