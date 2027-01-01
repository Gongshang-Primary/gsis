import test from 'node:test';
import assert from 'node:assert/strict';
import { checkOpeningRecord } from '../server/roster-opening-ledger.mjs';
import { readRoster } from '../server/suite-roster-storage.mjs';
import { openingFixture, date, actor, admin, duty } from './roster-opening-fixture.mjs';

function fixture(t,...args) {
  const school=openingFixture(...args);
  t.after(school.close);
  return school;
}

const through='2099-01-04',next='2099-01-06';
const edit={id:'A',field:'given',before:'',after:'3',source:'proposal',dated:true,reference:'Archive-only-552'};
function review(extra={}) {
  return {openingBalance:{requestId:crypto.randomUUID(),date,through,confirmed:true,
    reason:'Reviewed private marker',edits:[edit],...extra}};
}
const read=(f,actor=admin,target=date)=>f.command(actor,'opening-history',{date:target});

test('Opening receipt is private, records the exact review and cannot overwrite a later correction',t=>{
  const f=fixture(t);
  const first=review();
  assert.deepEqual(read(f),{items:[]});
  const saved=f.save(admin,first);
  const receipt={id:first.openingBalance.requestId,revision:1};
  assert.deepEqual(saved.openingReceipt,receipt);
  const history=read(f);
  assert.equal(history.items.length,1);
  const row=history.items[0];
  assert.equal(row.actor,admin.email);
  assert.equal(row.revision,1);
  assert.equal(row.request,receipt.id);
  assert.ok(row.saved>0);
  assert.deepEqual(row.command,first.openingBalance);
  assert.throws(()=>read(f,duty),e=>e.status===403);
  for(const data of [saved,readRoster(f.sql),f.command(duty,'state'),f.sql.exec('SELECT * FROM suite_history')]) {
    assert.doesNotMatch(JSON.stringify(data),/Archive-only-552|private marker/);
  }
  const correction=review({edits:[{...edit,before:'3',after:'0',source:'manual',dated:false,reference:''}]});
  assert.throws(()=>f.save(admin,correction),e=>e.status===409);
  f.save(admin,correction,1);
  const replay=f.save(admin,first);
  assert.equal(replay.openingReplay,true);
  assert.deepEqual(replay.openingReceipt,receipt);
  assert.equal(replay.revision,2);
  assert.equal(replay.data.days[date].staff[0].given,'0');
  assert.deepEqual(read(f).items.map(r=>r.command),[correction.openingBalance,first.openingBalance]);
  assert.throws(()=>f.save(admin,review({...first.openingBalance,reason:'Changed'}),2),e=>e.status===409);
  assert.throws(()=>f.save(actor('second','admin'),first,2),e=>e.status===409);
  assert.equal(f.sql.exec('SELECT * FROM suite_history').length,2);
  assert.equal(read(f,admin,next).items.length,0);
});

test('Only an admin can apply an exact, confirmed, source-labelled opening to the active day',t=>{
  const f=fixture(t);
  assert.throws(()=>f.save(duty,review()),e=>e.status===403);
  const invalid=[
    {through:date},{date:next},{confirmed:false},{requestId:''},{reason:''},{reason:' '},{reason:'X'.repeat(1001)},
    {edits:[]},{edits:[edit,edit]},{teacher:'A'},
    ...[{id:'missing'},{after:'-1'},{after:'3.2'},{after:'10000'},{after:' 2'},{after:''},
        {field:'quota'},{field:'group'},{before:'7'},{source:'paste'},{source:['proposal']},{source:'alien'},
        {source:'copy'},{reference:''},{dated:false},{quota:1},{source:'csv',dated:false,reference:''},
      ].map(delta=>({edits:[{...edit,...delta}]})),
  ];
  for (const delta of invalid) assert.throws(()=>f.save(admin,review(delta)),JSON.stringify(delta));
  assert.throws(()=>f.save(admin,{...review(),days:{}}));
  assert.deepEqual(read(f),{items:[]});
  assert.equal(f.sql.exec('SELECT * FROM suite_history').length,0);
  assert.equal(readRoster(f.sql).days[date].staff[0].given,undefined);
});

test('Staff editor correction requires a reason, including a change to a blank value',t=>{
  const f=fixture(t);
  const raw=readRoster(f.sql);
  const a=raw.days[date].staff[0];
  a.given='2';
  f.save(admin,raw);
  assert.deepEqual(read(f).items[0].edits,[{id:'A',field:'given',before:'',after:'2'}]);
  a.given='';
  assert.throws(()=>f.save(admin,raw,1),/reason/);
  f.command(admin,'save',{data:raw,revision:1,openingReason:'First entry had the wrong cutoff.'});
  const {edits,reason,through:cutoff,source}=read(f).items[0];
  assert.equal(reason,'First entry had the wrong cutoff.');
  assert.equal(source,'staff');
  assert.equal(cutoff,through);
  assert.deepEqual(edits,[{id:'A',field:'given',before:'2',after:''}]);
});

for (const patch of [{group:'Excluded'},{group:'Daily ad hoc'},{active:false}])
  test('No imported opening for '+JSON.stringify(patch),t=>{
    const f=fixture(t,undefined,patch);
    assert.throws(()=>f.save(admin,review()),/active teacher/);
    assert.equal(read(f).items.length,0);
  });

const row={id:'duty',coverStaffId:'A',cover:'Staff A',period:1,charge:1};
const copy=()=>({openingBalance:{requestId:crypto.randomUUID(),date:next,through:date,
  confirmed:true,copyFrom:date,weekly:true,annual:true}});
test('Carry forward is recomputed from the saved source, including genuine combined cover',t=>{
  const f=fixture(t,[row,{...row,id:'joint',period:2,charge:0}],{given:'2',entitlement:'10'});
  const request=copy();
  const saved=f.save(admin,request);
  const person=saved.data.days[next].staff[0];
  assert.deepEqual([person.given,person.quota,person.entitlement],['3','4','10']);
  const [{command,edits,publications}]=read(f,admin,next).items;
  assert.deepEqual(command,request.openingBalance);
  assert.equal(publications,1);
  assert.deepEqual(edits.find(e=>e.id==='A' && e.field==='given'),
    {id:'A',field:'given',before:'',after:'3',sourceValue:'2',charged:1});
  const [record]=f.sql.exec('SELECT * FROM roster_opening_history');
  checkOpeningRecord(record);
  edits[0].charged=2;
  assert.throws(()=>checkOpeningRecord({...record,detail:JSON.stringify({command,edits,publications})}));
  assert.equal(read(f).items.length,0);
  assert.throws(()=>f.save(admin,copy(),1),/empty/);
});

test('Server rejects an uncertain carry before writing the target',t=>{
  for (const rows of [[row,{...row,id:'other'}],[{...row,actualReviewRequired:true}],[{...row,status:'unconfirmed'}]]) {
    const f=fixture(t,rows,{given:'2',entitlement:'10'});
    assert.throws(()=>f.save(admin,copy()),e=>e.status===409);
    assert.equal(read(f,admin,next).items.length,0);
    assert.equal(readRoster(f.sql).days[next],undefined);
  }
});

test('Opening history pages by saved revision and permits no account or role mismatch',t=>{
  const f=fixture(t);
  for (let i=1;i<=11;i++) {
    const input=review({edits:[{...edit,before:i===1?'':String(i-1),after:String(i)}]});
    f.save(admin,input,i-1);
  }
  const {items,before}=read(f);
  assert.deepEqual(items.map(r=>r.revision),[11,10,9,8,7,6,5,4,3,2]);
  assert.equal(before,2);
  const next=f.command(admin,'opening-history',{date,before});
  assert.deepEqual(next.items.map(r=>r.revision),[1]);
  assert.equal(next.before,undefined);
  assert.throws(()=>f.command(admin,'opening-history',{date,expectedRole:'power'}),e=>e.status===403);
  assert.throws(()=>f.command(admin,'opening-history',{date,expectedActor:duty.email}),e=>e.status===403);
  assert.throws(()=>f.command(admin,'opening-history',{date,before:0}));
  assert.throws(()=>f.command(admin,'opening-history',{date:'2099-02-29'}));
});

test('Manual workbook and reviewed local files retain independent source evidence and unchanged duties',t=>{
  const f=fixture(t);
  const before=readRoster(f.sql);
  const edits=[
    {...edit,field:'quota',source:'workbook',before:'5',after:'4.5',dated:false,reference:''},
    {...edit,source:'drive',after:'0',reference:''},
    {...edit,id:'B',source:'paste',dated:false,reference:''},
    {...edit,id:'C',source:'csv',reference:''},
  ];
  const input=review({edits});
  const after=f.save(admin,input).data;
  assert.deepEqual(read(f).items[0].command.edits,edits);
  for (const key of ['assignments','lessons','absences'])
    assert.deepEqual(after.days[date][key],before.days[date][key]);
  const [a,b,c]=after.days[date].staff;
  assert.deepEqual([a.given,a.quota,b.quota,c.quota],['0','4.5','5','5']);
});
