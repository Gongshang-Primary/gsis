import {test} from 'node:test';
import assert from 'node:assert/strict';
import {suiteRequest} from '../server/suite.mjs';

const date='2099-04-10';
const user={email:'test@gsps.edu.sg',role:'user'};
const sessionId=crypto.randomUUID();
async function read(id=sessionId,extra={},action='read',actor=user) {
  const request=new Request('https://roster.test/api/stapler',{method:'POST',body:JSON.stringify({date,action,tabRecovery:true})});
  const school={lookupSession:()=>actor,ctx:{storage:{transactionSync:fn=>fn()}},
    suite:{run:()=>({date,initialised:true,canEdit:true,...extra})}};
  const response=await suiteRequest(school,request,{user:actor,sessionId:id},'roster','stapler');
  assert.equal(response.status,200);
  assert.match(response.headers.get('Cache-Control'),/no-store/);
  return (await response.json()).tabKey;
}

test('Recovery only accompanies a verified editable plan in the same session, role and date',async()=>{
  const key=await read();
  assert.equal(typeof key,'string');
  assert.equal(key,await read(sessionId,{},'acquire'));
  assert.notEqual(key,await read(crypto.randomUUID()));
  assert.notEqual(key,await read(sessionId,{date:'2099-04-11'}));
  assert.notEqual(key,await read(sessionId,{},'read',{...user,role:'admin'}));
  for (const k of [await read(null),await read(sessionId,{canEdit:false}),await read(sessionId,{initialised:false}),
    await read(sessionId,{},'dates'),await read(sessionId,{},'validate')]) assert.equal(k,undefined);
});

test('Tab recovery seals only edits and revision, isolates sessions and clears delayed writes',async t=>{
  const {tabDraft,forgetTabDrafts}=await import('../public/stapler-tab.js');
  const items=new Map();
  globalThis.sessionStorage={get length(){return items.size;},key:i=>[...items.keys()][i],
    getItem:k=>items.get(k),setItem:(k,v)=>items.set(k,v),removeItem:k=>items.delete(k)};
  t.after(()=>delete globalThis.sessionStorage);
  const key=await read(), draft=tabDraft(date,key);
  const row={version:3,lessons:[{id:'a',teachers:['one'],subject:'Private Art'}],
    worksheet:{date,notes:['Private guidance'],entries:[{ref:'A2',teachers:['one'],periods:'3',subject:'Private Art',venue:'',className:'',instruction:'Collect paper'}]},
    classImport:{customClasses:['Private Band'],emptyClasses:['Orchid'],formLevels:[{name:'Orchid',level:4}]}};
  await draft.write({...row,token:'Not a token'});
  assert.equal(items.size,1);
  assert.doesNotMatch(JSON.stringify([...items]),/Private Art|Private Band|Orchid|Not a token|Private guidance|Collect paper|@/);
  assert.deepEqual(await tabDraft(date,key).read(),row);
  await assert.rejects(tabDraft(date,await read(crypto.randomUUID())).read());
  const later=draft.write(row);
  draft.clear();
  await later;
  assert.equal(items.size,0);
  await draft.write(row);
  items.set('other','stay');
  forgetTabDrafts();
  assert.deepEqual([...items],[['other','stay']]);
});
