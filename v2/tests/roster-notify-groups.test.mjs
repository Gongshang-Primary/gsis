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

test('Recess remains visible in both review tabs without inventing an absent colleague',()=>{
  const staff=[{id:'a',name:'Teacher One'}];
  const rows=[{id:'break',period:6,className:'4A',coverStaffId:'a',origin:'manual'},
    {id:'other',period:4,className:'4B',origin:'Unfilled'}];
  const demands=rows.map(r=>({id:r.id,absentStaffIds:[],recessGroup:'Lunch'}));
  const absent=noticeGroups(rows,demands,staff,'absent');
  assert.deepEqual(absent,[{name:'Recess supervision',rows:[rows[1],rows[0]]}]);
  assert.deepEqual(noticeGroups(rows,demands,staff,'relief').map(g=>g.name),['Teacher One','Unfilled']);
  assert.deepEqual(noticeGroups(rows,[],staff,'absent').map(g=>g.name),['No linked absence']);
  assert.equal(rows[0].period,6);
});
