import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tabDraft,forgetTabDrafts,interruptedResult,draftSetup,localDraftOptions} from '../public/stapler-tab.js';
import {recoveryPlan,restorePlan} from '../public/roster-stapler-native.js';

const date='2099-01-05', actor={email:'admin@gsps.edu.sg',role:'admin'};
const secret=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
const lesson={id:'m',className:'4A, 4B',teachers:['Alex','Beta'],subject:'Art',periods:'2',
  coverFor:['Alex','Gamma'],coverRefs:[null,{period:2,displaced:'own'}]};
const draft={version:3,lessons:[lesson,{id:'own',subject:'Math',teachers:['Beta'],periods:'2',pit:true}],
  classImport:{starts:['07:30'],ends:['08:00'],endOfDayMinutes:480,
    guests:[{id:'Gamma',name:'Guest'}],customClasses:['Club'],emptyClasses:['5B']}};
function storage(t) {
  const items=new Map();
  globalThis.sessionStorage={get length(){return items.size;},key:i=>[...items.keys()][i],
    getItem:k=>items.get(k),setItem:(k,v)=>items.set(k,v),removeItem:k=>items.delete(k)};
  t.after(()=>delete globalThis.sessionStorage);
  return items;
}
test('Each encrypted copy exports its own teachers, periods, classes and lessons after an online setup change',async t=>{
  const items=storage(t), tab=tabDraft(date,secret,actor);
  const starts=Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));
  const original={date,version:2,staff:[{id:'privateA',name:'Alpha',email:actor.email}],customClasses:['Club'],emptyClasses:['5A']};
  const guest={id:'guest_local',name:'Visitor'};
  const imported={starts:['08:00','09:00'],ends:['08:30','10:15'],endOfDayMinutes:690,
    customClasses:['Band'],emptyClasses:['6A'],guests:[guest]};
  // Use an unmistakable fixture label. A short word like Art can also
  // appear by chance inside a correctly stored recovery record.
  const card={id:'L1',subject:'Art (test lesson)',className:'4A',teachers:['privateA'],periods:'2',venue:'Room',suspended:false};
  const first={version:2,lessons:[card],setup:draftSetup(original,undefined,starts)};
  const second={version:2,lessons:[{...card,subject:'English',teachers:[guest.id],periods:'1'}],classImport:imported,
    setup:draftSetup(original,imported,starts)};
  await tab.write(first);
  await tab.begin({action:'save',version:2,token:'secret'},second);
  const online={date,version:5,staff:[{id:'privateA',name:'Replacement'}],lessons:[{...card,subject:'Music'}]};
  const {drafts}=await tabDraft(date,secret,actor).inspect();
  assert.deepEqual(drafts,[second,first]);
  assert.doesNotMatch(JSON.stringify([...items]),/Alpha|Visitor|privateA|English|Art \(test lesson\)|@gsps/);
  for (const copy of drafts) {
    const selected=localDraftOptions(copy,online,starts);
    const {plan}=recoveryPlan(selected);
    const restored=restorePlan(plan,selected);
    assert.deepEqual(restored.lessons,copy.lessons);
    assert.deepEqual(restored.customClasses,copy.setup.customClasses);
    assert.deepEqual(restored.emptyClasses,copy.setup.emptyClasses);
    assert.equal(plan.periods.length,copy.setup.starts.length);
    assert.equal(plan.endOfDayMinutes,copy.classImport ? 690 : 930);
    assert.equal(selected.staff[0].name,'Alpha');
    assert.equal(selected.staff.length,copy.classImport ? 2 : 1);
    assert.doesNotMatch(JSON.stringify(plan),/privateA|guest_local|Replacement|Music|token|pending|@gsps/);
  }
  assert.deepEqual((await tab.inspect()).drafts,drafts);
});
test('Older drafts require a matching revision and unambiguous teacher aliases for download',()=>{
  const state={date,version:3,staff:[{id:'a',name:'Alpha'}]};
  const copy={version:3,lessons:[{...lesson,teachers:['a'],coverFor:undefined,coverRefs:undefined}]};
  assert.deepEqual(localDraftOptions(copy,state,['07:00']).staff,state.staff);
  assert.throws(()=>localDraftOptions(copy,{...state,version:4}),/setup.*version 3/i);
  assert.throws(()=>localDraftOptions(copy,{...state,staff:[]}),/teacher/i);
  assert.throws(()=>localDraftOptions({...copy,classImport:{guests:[{id:'a',name:'Mia'}]}},state),/teacher/i);
});
test('tab snapshots keep the latest five distinct team and setup drafts in edit order, without request details',async t=>{
  const items=storage(t), tab=tabDraft(date,secret,actor);
  await Promise.all([1,2,3,4,5,6,6].map(version=>tab.write({...draft,version})));
  const {drafts}=await tab.inspect();
  assert.deepEqual(drafts.map(row=>row.version),[6,5,4,3,2]);
  assert.deepEqual(drafts[3],draft);
  await tab.begin({action:'save',version:3,token:'private'},{
    ...draft,tabKey:secret,lessons:[{...lesson,secret},draft.lessons[1]],
    classImport:{...draft.classImport,guests:[{...draft.classImport.guests[0],token:'private'}]},
  });
  const reopened=tabDraft(date,secret,actor);
  assert.deepEqual((await reopened.inspect()).pending,{action:'save',version:3});
  assert.deepEqual(await reopened.read(),draft);
  assert.doesNotMatch(JSON.stringify([...items]),/Math|Guest|Admin|@gsps|private/);
  await reopened.finish();
  assert.equal((await reopened.inspect()).pending,undefined);
  assert.deepEqual(await reopened.read(),draft);
});
test('same tab refuses mismatched dates, roles and accounts, and logout cancels queued recovery',async t=>{
  const items=storage(t), tab=tabDraft(date,secret,actor);
  await tab.write(draft);
  for (const other of [{...actor,email:'teacher@gsps.edu.sg'},{...actor,role:'user'}]) {
    const different=tabDraft(date,secret,other);
    await assert.rejects(different.read());
    await assert.rejects(different.write(draft));
  }
  const [[key,value]]=[...items];
  const tomorrow='2099-01-06';
  items.set(key.replace(date,tomorrow),value);
  await assert.rejects(tabDraft(tomorrow,secret,actor).read());
  const later=tab.begin({action:'confirm',version:3});
  forgetTabDrafts();
  await later;
  await tab.write(draft);
  assert.equal(items.size,0);
});
test('a prior single encrypted draft migrates on write. Limited storage retains the latest recoverable copy',async t=>{
  const items=storage(t);
  const key=await crypto.subtle.importKey('raw',Buffer.from(secret,'base64'),'AES-GCM',false,['encrypt']);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(draft)));
  const value=Buffer.from(iv).toString('base64')+'.'+Buffer.from(sealed).toString('base64');
  items.set('gsis.stapler.recovery.v1.'+date,value);
  const tab=tabDraft(date,secret,actor);
  assert.deepEqual(await tab.read(),draft);
  const set=sessionStorage.setItem;
  sessionStorage.setItem=(k,v)=>{
    if (v.length>value.length+120) throw new DOMException('full','QuotaExceededError');
    set(k,v);
  };
  await tab.write({...draft,version:4});
  assert.equal((await tab.read()).version,4);
  sessionStorage.setItem=()=>{throw new DOMException('full','QuotaExceededError');};
  await assert.rejects(tab.write({...draft,version:5}));
  assert.equal((await tab.read()).version,4);
});
test('interrupted outcomes require a matching current receipt, team and setup, or confirmed or applied evidence',async t=>{
  const items=storage(t), tab=tabDraft(date,secret,actor);
  const row={by:actor.email,kind:'save',version:4};
  const {guests,...setup}=draft.classImport;
  const online={version:4,lessons:draft.lessons,history:[row],...setup,staff:guests.map(g=>({...g,guest:true}))};
  const pending={action:'save',version:3};
  const status=patch=>interruptedResult(pending,draft,{...online,...patch},actor.email);
  assert.equal(status({}).matched,true);
  for (const patch of [{version:5},{version:3},{staff:[]},{customClasses:[]},{emptyClasses:[]},{starts:[]},{ends:[]},{endOfDayMinutes:0},
    {history:[{...row,by:'other@gsps.edu.sg'}]},{history:[{...row,kind:'revert'}]},
    {lessons:[{...lesson,coverFor:['Gamma','Alex']},draft.lessons[1]]}]) assert.equal(status(patch).matched,false);
  for (const action of ['confirm','apply']) {
    const interrupted={action,version:3};
    await tab.begin(interrupted);
    assert.deepEqual(await tab.inspect(),{drafts:[],pending:interrupted});
    const result=patch=>interruptedResult(interrupted,undefined,{...online,history:[{...row,kind:action}],...patch},actor.email);
    assert.equal(result({}).matched,false);
    assert.equal(result(action==='apply'?{version:3,appliedVersion:3}:{confirmedVersion:4}).matched,true);
    await tab.finish();
    assert.equal(items.size,0);
  }
});

test('changed links cannot transfer local lessons or cover to the same alias in another setup',async()=>{
  const {draftSetup,recoveryIssueFor}=await import('../public/stapler-tab.js');
  const {comparisonLabels}=await import('../public/stapler-comparison.js');
  const starts=['09:00','11:00'];
  const old={version:2,staff:[{id:'a',name:'Visiting artist',guest:true},{id:'b',name:'Beta'}],
    starts,ends:['10:00','12:00'],endOfDayMinutes:730};
  const current={...old,version:3,staff:[{id:'a',name:'Alex'},old.staff[1]]};
  const art={id:'art',subject:'Art',className:'4A',teachers:['a'],periods:'0'};
  const local={version:old.version,lessons:[art],setup:draftSetup(old,null,starts)};
  assert.equal(recoveryIssueFor(local,old,starts),'');
  assert.match(recoveryIssueFor(local,current,starts),/teacher name or link changed/);
  const labels=rows=>new Map(rows.map(p=>[p.id,p.name]));
  const describe=comparisonLabels([],local.lessons,labels(current.staff),labels(local.setup.staff));
  assert.match(describe([null,art])[1],/Visiting artist/);
  assert.doesNotMatch(describe([null,art])[1],/Alex/);
  const cover={...art,teachers:['b'],coverFor:['a']};
  assert.match(recoveryIssueFor({...local,lessons:[cover]},current,starts),/link changed/);
  assert.match(recoveryIssueFor(local,{...old,staff:[{id:'a',name:'Visiting artist'}]},starts),/link changed/);
  assert.equal(recoveryIssueFor(local,{...old,staff:[...old.staff,{id:'c',name:'New'}]},starts),'');
  assert.match(recoveryIssueFor(local,{...old,ends:['10:05','12:00']},starts),/Period times changed/);
  assert.match(recoveryIssueFor(local,{...old,customClasses:['4E']},starts),/class list changed/);
  assert.match(recoveryIssueFor({...local,setup:null},current,starts),/no verified teacher list/);
});
