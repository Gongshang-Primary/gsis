import test from 'node:test';
import assert from 'node:assert/strict';
import {revisionTeachers,revisionRows} from '../public/stapler-revision.js';

const staff=[{id:'alias',name:'Sam'},{id:'former',name:'Pat',guest:true}];
const lesson={id:'music',subject:'Music',className:'4A / 4B',periods:'0,2',teachers:['alias']};

test('revision distinguishes an unchanged name with a new link and labels only the affected teachers',()=>{
  const extra={id:'new',name:'Ren',guest:true};
  const other={id:'other',name:'Other'};
  const review=revisionTeachers([...staff,other],{staff:[staff[0],other,extra],changedLinks:['alias']});
  assert.deepEqual(review.changes,['Sam → Sam · Teacher link changed','Removed · Pat (planning only)','Added · Ren (planning only)']);
  assert.equal(review.names.get('alias'),'Sam');
  assert.equal(review.restored.get('alias'),'Sam · Teacher link changed');
  const rename=revisionTeachers(staff,{staff:[staff[0],{id:'former',name:'Robin'}],changedLinks:['former']});
  assert.deepEqual(rename.changes,['Pat (planning only) → Robin · Teacher link changed']);
});

test('saved grids retain every class, empty rows, mats, shared teams and the original Pit placement',()=>{
  const setup={staff,customClasses:['4C'],emptyClasses:['4D']};
  const cards=[lesson,{...lesson,id:'pit',pit:true,subject:'Parked',periods:'39'},
    {...lesson,id:'mat',teachers:[],className:'4B',subject:'Meeting',mat:'class',suspended:true},
    {...lesson,id:'team',className:'4A',teachers:['alias','former'],periods:'39',subject:'Team'}];
  const original=structuredClone(cards);
  const [sam,pat]=revisionRows(cards,setup,'Teachers');
  assert.deepEqual([...sam.cells.keys()],[0,2,39]);
  assert.deepEqual([...pat.cells.keys()],[39]);
  assert.match(pat.cells.get(39)[0],/Sam, Pat/);
  const groups=new Map(revisionRows(cards,setup,'Classes').map(r=>[r.label,r.cells]));
  assert.equal(groups.size,4);
  assert.equal(groups.get('4B').get(2).length,2);
  assert.equal(groups.get('4A').get(39).length,1);
  assert.equal(groups.get('4D').size,0);
  assert.deepEqual(revisionRows(cards,setup,'Card Pit').map(r=>r.label),['Card Pit · 4A / 4B · Parked · Sam · From P39']);
  assert.match(revisionRows(cards,setup,'Suspension mats')[0].label,/Meeting.*Class suspension/);
  assert.deepEqual(cards,original);
});
