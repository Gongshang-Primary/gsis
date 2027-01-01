import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {applies,directions,validateCustomInstructions} from '../public/roster-notices.js';
import {apply,view} from '../server/suite-roster.mjs';
import {ownDuties,setupDispatch} from '../server/wa.mjs';
import {carryAcknowledgements,publishedRules} from '../server/suite-roster-ack.mjs';
import {directionNotices} from '../server/wa-roster.mjs';

const date='2099-01-05';
const rule=patch=>({id:'hall',text:'Meet by the stage',enabled:true,periods:[1],levels:[],classes:[],groups:[],...patch});
const lesson={id:'first',className:'4A, 5B · Blue',period:1,coverStaffId:'a',cover:'One',absent:'Private teacher',subject:'Art'};
const shared={...lesson,className:'4A, 5B · Blue, 4C · Red',members:[
  {className:'4A, 5B · Blue'},{className:'4C · Red'},{className:'4A, 5B · Blue'},
]};

test('The period, class, level and teaching group must match the same member and class',()=>{
  for (const row of [lesson,shared]) {
    for (const target of [{classes:['4A']},{classes:['5b']},{groups:['BLUE']},{levels:[4]},{levels:[5]},
      {levels:[5],classes:['5B'],groups:['Blue']},{levels:[5],classes:['4A','5B'],groups:['Blue']}])
      assert.equal(applies(rule(target),row),true);
    for (const target of [{levels:[4],classes:['5B']},{classes:['Blue']},{groups:['4A']},{periods:[0,2]},
      {levels:[5],groups:['Red']},{classes:['5B'],groups:['Red']},{groups:['Bl']},{classes:['5']}])
      assert.equal(applies(rule(target),row),false);
  }
  const reversed={...shared,members:shared.members.toReversed()};
  assert.equal(applies(rule({levels:[4]}),{...lesson,className:'Pri 4A'}),true);
  const blue=rule({groups:['Blue']});
  const rules=[blue,rule({id:'class',classes:['4A']}),rule({id:'red',groups:['Red'],text:'Bring the class list'})];
  assert.deepEqual(directions(rules,shared),[blue.text,'Bring the class list']);
  assert.deepEqual(directions(rules,reversed),directions(rules,shared));
  assert.deepEqual(directions([rule({groups:['Blue, Red']})],{...lesson,className:'4A · Blue, Red'}),[blue.text]);
});

test('Group only, missing and malformed memberships do not create a class or a level',()=>{
  const tg={...lesson,className:'5B',groupOnly:true};
  assert.equal(applies(rule({groups:['5B']}),tg),true);
  assert.equal(applies(rule({groups:['5B']}),{...lesson,className:'5B'}),false);
  assert.equal(applies(rule({levels:[5]}),tg),false);
  assert.equal(applies(rule({classes:['5B']}),tg),false);
  const mixed={...shared,members:[tg,{className:'5B'}]};
  assert.equal(applies(rule({groups:['5B'],classes:['5B']}),mixed),false);
  for (const row of [{...lesson,className:''},{...lesson,className:'4A, , 5B · Blue'},
    {...lesson,className:'4A · Red · Blue'},{...lesson,members:[]},{...lesson,members:null},{...lesson,members:[null,{}]}]) {
    assert.equal(applies(rule({}),row),true);
    for (const target of [{levels:[4]},{classes:['4A']},{groups:['Blue']}]) assert.equal(applies(rule(target),row),false);
  }
});

test('An existing exact-label rule stays exact. Only administrators can save validated group filters',()=>{
  const exact={id:'old',enabled:true,text:'Saved direction',classes:['4A'],levels:[4],periods:[1]};
  assert.equal(applies(exact,lesson),false);
  assert.equal(applies(exact,shared),false);
  assert.equal(applies(exact,{...lesson,className:'4a'}),true);
  assert.equal(applies({...exact,classes:[lesson.className]},lesson),true);
  assert.equal(applies({...exact,classes:[],levels:[5]},lesson),false);
  assert.equal(applies({...exact,classes:[]},{...lesson,className:'Pri 4A'}),false);
  const admin={role:'admin'}, rules=[exact,rule({groups:['Blue']})];
  const command={customInstructions:rules};
  assert.deepEqual(apply(command,{},admin),command);
  assert.equal(Object.hasOwn(exact,'groups'),false);
  for (const role of ['user','power']) assert.throws(()=>apply(command,{},{role}),/administrators/);
  const long='G'.repeat(500);
  const longRule=rule({groups:[long],classes:[],levels:[]});
  validateCustomInstructions([longRule]);
  assert.equal(applies(longRule,{...lesson,className:'4A · '+long}),true);
  for (const groups of [null,{},'Blue',[''],[' TG'],['Blue','Blue'],['x'.repeat(501)],
    Array.from({length:101},(_,i)=>String(i)),['Two\nlines']])
    assert.throws(()=>validateCustomInstructions([rule({groups})]),/Check/);
  assert.throws(()=>validateCustomInstructions([rule({groupIds:['Blue']})]),/Check/);
});

test('Publication freezes each recipient’s matching directions, jobs and acknowledgement independently',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec:(q,...args)=>db.prepare(q).all(...args)};
  setupDispatch(sql);
  const contacts=['a','b'].map((id,i)=>({id,name:'Person '+id,email:id+'@gsps.edu.sg',mobile:'8111222'+i}));
  const rows=[shared,{...lesson,id:'two',className:'5B',groupOnly:true,coverStaffId:'b',cover:'Two'}];
  const old=rule({classes:['5B'],groups:['Blue'],levels:[5]});
  const tg=rule({id:'group',groups:['5B'],text:'Bring worksheets'});
  const first={archive:[{id:'p1',date,rows}],published:{[date]:rows},visibility:{[date]:true},customInstructions:[old,tg]};
  carryAcknowledgements(sql,{},first);
  const check=(data,user)=>ownDuties(sql,data,user.email,contacts)[date];
  assert.equal(check(first,contacts[0]).periods[0].instruction,'SMC · '+old.text);
  assert.equal(check(first,contacts[1]).periods[0].instruction,'SMC · '+tg.text);
  const ordinary=view(first,{email:contacts[1].email,role:'user'});
  assert.doesNotMatch(JSON.stringify(ordinary),/members|groupOnly|Private teacher|coverStaffId|stage|worksheets/);
  db.exec("INSERT INTO wa_ack VALUES('p1','a',1),('p1','b',2)");
  const amended={...old,text:'Wait at the library'};
  const draft=apply({customInstructions:[amended,tg]},first,{role:'admin'});
  carryAcknowledgements(sql,first,draft);
  const now=Date.parse(date+'T06:30:00+08:00');
  const jobs=(data,override={})=>directionNotices({date,data,previous:first,contacts,now,...override},
    draft.customInstructions,publishedRules(sql,'p1'));
  assert.deepEqual(jobs(draft),[]);
  assert.equal(check(draft,contacts[0]).periods[0].instruction,'SMC · '+old.text);
  const next={...draft,archive:[...draft.archive,{id:'p2',date,rows}]};
  carryAcknowledgements(sql,draft,next);
  assert.equal(check(next,contacts[0]).acknowledged,false);
  assert.equal(check(next,contacts[1]).acknowledged,true);
  assert.equal(check(next,contacts[0]).periods[0].instruction,'SMC · '+amended.text);
  assert.deepEqual(jobs(next).map(j=>j.recipient.id),['a']);
  assert.equal(jobs(next)[0].fields.changed_or_cancelled_duties.split(amended.text).length,2);
  assert.deepEqual(jobs({...next,visibility:{}}),[]);
  assert.deepEqual(jobs(next,{now:Date.parse(date+'T15:00:00+08:00')}),[]);
  assert.deepEqual(jobs(next,{contacts:[...contacts,{...contacts[0],id:'other'}]}),[]);
});
