import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareSave} from '../public/roster-live.js';
const date='2099-01-05', id='slot1';
const staff=['Anna','Beth'].map(name=>({id:name,name}));
const day={staff,assignments:[],lessons:[],absences:[]};
const record={date,id:'release',noticeMode:'quiet',at:'2098-01-04',rows:[]};
const state=(day,archive=[])=>({days:{[date]:day},archive});
const manual=staffId=>state({...day,assignments:[{staffId,demandId:id,origin:'manual'}]});
const base=state(day);
test('An uncertain release requires the exact receipt and current publication, even for identical rows',()=>{
  const release={date,id:record.id};
  const sent={...state(day,[record]),visibility:{[date]:true},published:{[date]:[]}};
  const compare=online=>compareSave(base,sent,online,null,release);
  assert.equal(compare(sent).matched,true);
  for (const online of [base,{...sent,archive:[{...record,id:'other'}]},
    {...sent,archive:[record,{...record,id:'newer'}]}, {...sent,visibility:{}},
    {...sent,archive:[{...record,noticeMode:'all'}]},{...sent,published:{}}]) {
    assert.equal(compare(online).matched,false);
    assert.equal(compare(online).retry,false);
  }
});
test('A shared receipt tolerates the server links only and still checks the mode and exact rows',()=>{
  const rows=[{id:'one_2:shared',className:'1A + 2B',period:2}];
  const sent={...record,rows,noticeMode:'changed'};
  const saved={...sent,sharedAbsences:{'one_2:shared':['A','B']}};
  const compare=(row,published=rows)=>compareSave(base,{archive:[sent]},
    {archive:[row],visibility:{[date]:true},published:{[date]:published}},null,{date,id:sent.id});
  assert.equal(compare(saved).matched,true);
  for (const row of [{...saved,noticeMode:'quiet'},{...saved,rows:[]},{...saved,at:'later'},
    {...saved,other:true}]) assert.equal(compare(row).matched,false);
  assert.equal(compare(saved,[]).matched,false);
  assert.equal(compare(saved).retry,false);
});
test('Manual choice compares the exact slot and never offers a retry on a changed day',()=>{
  const draft=manual('Beth');
  const compare=online=>compareSave(base,draft,online,{date,id});
  assert.equal(compare(draft).matched,true);
  assert.equal(compare(base).matched,false);
  const conflict=compare(manual('Anna'));
  assert.equal(conflict.retry,false);
  assert.match(conflict.message,/Beth/);
  assert.match(conflict.message,/Anna/);
  const changed=structuredClone(draft);
  changed.days[date].lessons=[{id:'changed'}];
  assert.equal(compare(changed).matched,false);
  assert.equal(compare({days:{}}).matched,false);
});
