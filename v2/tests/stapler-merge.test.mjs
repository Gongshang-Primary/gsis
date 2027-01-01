import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeCards,mergeChoices,reviewMerge} from '../public/stapler-merge.js';

const card={id:'m',subject:'Math',className:'4A',teachers:['a'],periods:'1',venue:'Room'};
const music={...card,subject:'Music'},hall={...card,venue:'Hall'};

test('changes to independent fields combine in either order, preserving untouched cards',()=>{
  const newer={...card,id:'other'};
  for (const [draft,latest] of [[music,hall],[hall,music]]) {
    const out=mergeCards([card],[draft],[latest,newer]);
    assert.deepEqual(out.conflicts,[]);
    const rows=out.resolve();
    assert.deepEqual(rows,[{...music,venue:'Hall'},newer]);
    rows[1].teachers.push('changed');
    assert.deepEqual(newer.teachers,['a']);
  }
});

test('both planners change the same fields and keep separate choices including original',()=>{
  const local={...music,className:'4A',groupOnly:true,periods:'2',pit:true};
  const online={...hall,subject:'PE',periods:'3',className:'4B'};
  const out=mergeCards([card],[local],[online]);
  assert.deepEqual(out.conflicts.map(x=>x.field),['Subject','Class or TG','Placement']);
  assert.throws(()=>out.resolve(),/every conflict/);
  assert.deepEqual(out.resolve(['original','latest','draft']),
    [{...hall,className:'4B',periods:'2',pit:true}]);
  assert.deepEqual(out.resolve(['latest','draft','latest']),
    [{...online,className:'4A',groupOnly:true}]);
});

test('one sided removal, simultaneous creation and competing removal keep the entire card coherent',()=>{
  assert.deepEqual(mergeCards([card],[],[card]).resolve(),[]);
  assert.deepEqual(mergeCards([card],[card],[]).resolve(),[]);
  assert.deepEqual(mergeCards([card],[],[]).resolve(),[]);
  assert.deepEqual(mergeCards([],[],[hall]).resolve(),[hall]);
  const created=mergeCards([],[music],[hall]);
  assert.equal(created.conflicts[0].field,'Whole card');
  assert.deepEqual(created.resolve(['original']),[]);
  const deleted=mergeCards([card],[],[hall]);
  assert.deepEqual(deleted.resolve(['draft']),[]);
  assert.deepEqual(deleted.resolve(['latest']),[hall]);
  assert.throws(()=>mergeCards([card,card],[],[]),/unique/);
});

test('cover references, mats, recess defaults and unknown fields are never mixed independently',()=>{
  for (const setup of [{mat:'teacher'},{recess:true},{coverFor:['b']},
    {coverRefs:[{period:1,original:'own'}]},{additionalFlag:true}]) {
    const out=mergeCards([{...card,...setup}],[{...music,...setup}],[{...hall,...setup}]);
    assert.deepEqual(out.conflicts.map(x=>x.field),['Whole card']);
    assert.deepEqual(out.resolve(['latest']),[{...hall,...setup}]);
  }
});

test('a lost editing lease or changed setup cannot replace a local draft',async()=>{
  const setup={staff:[],starts:[],customClasses:[],emptyClasses:[]};
  const source={pending:{version:0,setup},state:{version:1,staff:[]},school:[],ready:()=>false,
    request(){throw Error('No request expected');},keep(){throw Error('No changes expected');}};
  await assert.rejects(reviewMerge(source),/editing access/);
  await assert.rejects(reviewMerge({...source,pending:{version:0}}),/hours changed/);
  await assert.rejects(reviewMerge({...source,pending:{version:0,setup,classImport:{}}}),/hours changed/);
});

test('a changed cover identifies the correct displaced card in each version and rejects identical labels',()=>{
  const rows=(id,subject)=>[{...card,coverRefs:[{period:1,displaced:id}]},{...card,id,subject}];
  const base=rows('old','Choir'),local=rows('mine','Basketball'),online=rows('new','Dance');
  const choices=(latest)=>mergeChoices(mergeCards(base,local,latest).conflicts,base,local,latest,new Map([['a','Alex']]));
  const [{values}]=choices(online);
  assert.match(values.original,/Alex P1 displaces 4A · Choir/);
  assert.match(values.draft,/Alex P1 displaces 4A · Basketball/);
  assert.match(values.latest,/Alex P1 displaces 4A · Dance/);
  assert.throws(()=>choices(rows('other','Basketball')),/same label/);
});

test('same name teachers on different accounts cannot be chosen blindly',()=>{
  const base=[card],local=[{...card,teachers:['b']}],online=[{...card,teachers:['c']}];
  const conflicts=mergeCards(base,local,online).conflicts;
  const names=new Map([['a','Alex'],['b','Bo'],['c','Ｂｏ']]);
  assert.throws(()=>mergeChoices(conflicts,base,local,online,names),/same label/);
  names.set('c','Casey');
  assert.deepEqual(mergeChoices(conflicts,base,local,online,names)[0].values,{original:'Alex',draft:'Bo',latest:'Casey'});
});
