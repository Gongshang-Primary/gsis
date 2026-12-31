import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { adhocRequest, equipmentRequest, board, initialise } from '../server/equipment-db.mjs';

const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const ref = 'abcdabcd-1234-4567-89ab-123456789abc', slot = crypto.randomUUID();
const jpeg = Buffer.from([255,216,255,192,0,11,8,0,1,0,1,1,1,17,0,255,218,0,8,1,1,0,0,63,0,0,255,217]).toString('base64');
const lookup = { action: 'lookup', ref, name: 'Test Collector', mobile: '+65 8123 4567' };
const collect = { ...lookup, action: 'collect', revision: 0, quantities: { [slot]: 2 }, proofs: [{ slot, jpeg }] };
const back = { ...collect, action: 'return', correctTrolleyDeclaration: true,
  sameOrientationDeclaration: true, issue: true, issueNotes: 'Partial return', revision: 1, quantities: { [slot]: 1 }, mobile: '81234567' };
const booking = {
  id: ref, name: 'Cart X', date: today, from: '07:30', to: '10:30', requested: 2, status: 'Booked',
  owner: 'private@gsps.edu.sg', className: 'Private class', subject: 'Private subject', notes: 'Private notes',
  items: [{ id: slot, name: 'Tray', capacity: 3, out: 0, returned: 0, privateField: 'Private' }],
};

async function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const run = (query, values = []) => ({
    bind: (...args) => run(query, args),
    first: async () => db.prepare(query).get(...values),
    all: async () => ({ results: db.prepare(query).all(...values) }),
    execute: () => {
      const stmt = db.prepare(query);
      if (stmt.columns().length) return { results: stmt.all(...values) };
      return { results: [], meta: stmt.run(...values) };
    },
  });
  const equipment = {
    prepare: run,
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const result = statements.map(s => s.execute());
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const school = {
    v2Workspace: true, suite: { role: () => 'user' }, sql: { exec: () => [] },
    env: { EQUIPMENT: equipment, LORD_SCRIPT_AUDIENCE: 'test', LORD_SCRIPT_EMAIL: 'test@gsps.edu.sg' },
  };
  school.equipmentReady = initialise(equipment, school.sql);
  await school.equipmentReady;
  const put = row => db.prepare('INSERT OR REPLACE INTO equipment_bookings VALUES(?,?,?,?)')
    .run(row.id, row.date, row.status, JSON.stringify(row));
  put(booking);
  const count = table => db.prepare('SELECT COUNT(*) n FROM ' + table).get().n;
  return { school, call: body => adhocRequest(school, body), db, put, count };
}
import { eveningAlarm,eveningSweep } from '../server/lord-evening.mjs';
import { declaration } from '../server/lord-declaration.mjs';
import { lordMessages } from '../server/lord-messaging.mjs';
import { closePeriod } from '../server/lord-period.mjs';
import { commit } from '../server/equipment-db.mjs';

test('atomic two cart write, retry, changed retry and edit with superseded queued receipt', async t=>{
  const {school,db,count}=await setup(t);
  const owner='teacher@gsps.edu.sg';
  const save=(revision,data,role='user')=>equipmentRequest(school,'lord','save',{email:owner,role},{revision,expectedActor:owner,data});
  const bookings=['A','B'].map(name=>{
    const id=crypto.randomUUID();
    db.prepare('INSERT INTO equipment_inventory VALUES(?,?)').run(id, JSON.stringify({id,name,capacity:10,enabled:true,buffer:30}));
    return {item:id,from:'08:00',to:'08:30',date:today,requested:2,subject:'Math',className:'Custom workshop',owner};
  });
  const batch={action:'book',requestId:crypto.randomUUID(),bookings};
  const result=await save(0,batch);
  assert.equal(result.revision,1);
  assert.equal(count('equipment_bookings'),3);
  assert.equal(count('lord_outbox'),2);
  assert.equal((await save(0,structuredClone(batch))).replayed,true);
  assert.equal(count('equipment_events'),1);
  await assert.rejects(save(1,{...batch,bookings:bookings.slice(1)}),{status:409});
  assert.equal(count('lord_outbox'),2);
  school.suite.role=()=> 'admin';
  const id=result.data.bookings.find(b=>b.name==='A').id;
  const edit={...bookings[0],id,action:'editBooking',className:'changed',requestId:crypto.randomUUID()};
  const edited=await save(1,edit,'admin');
  assert.equal(edited.data.bookings.find(b=>b.id===id).notice.email,'Queued');
  assert.deepEqual(db.prepare('SELECT status FROM lord_outbox WHERE booking=? ORDER BY rowid').all(id).map(row=>row.status),['cancelled','queued']);
  await assert.rejects(save(2,{...edit,requestId:crypto.randomUUID(),owner:'unknown@gsps.edu.sg'},'admin'),/active borrower/);
  assert.equal(count('equipment_events'),2);
});
test('evening closure requires activation, records an exception once, leaves physical quantities unchanged',async t=>{
  const {db,put,school,count}=await setup(t);
  school.sql.exec=(q,...args)=>db.prepare(q).all(...args);
  const now=Date.parse(today+'T18:00:00+08:00');
  put({...booking,status:'Collected',collectedAt:new Date(now-60000).toISOString(),items:[{...booking.items[0],out:1}]});
  assert.equal(eveningAlarm(school,now),Infinity);
  school.env.LORD_EVENING_CLOSE='true';
  assert.equal(eveningAlarm(school,now-60000),now);
  await eveningSweep(school,now-1);
  assert.equal(count('equipment_events'),0);
  assert.equal(await eveningSweep(school,now),1);
  await eveningSweep(school,now+300000);
  assert.equal(count('equipment_events'),1);
  const saved=JSON.parse(db.prepare('SELECT record FROM equipment_bookings').get().record);
  assert.equal(saved.status,'Returned');
  assert.equal(saved.unverifiedClosure,true);
  assert.equal(saved.items[0].returned,0);
});
test('declarations check role, timing, quantities, confirmation and preserve missing evidence',()=>{
  const b=structuredClone(booking), data={bookings:[b],events:[]};
  const d={id:ref,action:'declare',reason:'Late camera failure',outcome:'collectedNoPhoto',confirmed:true,quantities:{[slot]:2}};
  const act=(time,cmd=d,email=b.owner)=>declaration(cmd,data,{email,role:'admin'},'lord',Date.parse(today+'T'+time+':00+08:00'));
  assert.throws(()=>act('08:00',d,'admin@gsps.edu.sg'));
  assert.throws(()=>act('07:59'));
  assert.throws(()=>act('08:00',{...d,confirmed:false}));
  assert.equal(act('08:00'),true);
  assert.equal(b.items[0].out,2);
  assert.equal(b.issue,true);
  assert.equal(act('11:00',{...d,outcome:'returnedNoPhoto'}),true);
  assert.equal(b.unverifiedClosure,true);
  assert.equal(b.items[0].returned,0);
});
test('daily relief duty covers the collection without a checkbox or a booking receipt',async t=>{
  const {call,school,db}=await setup(t);
  Object.assign(school.env,{LORD_WHATSAPP_ENABLED:'true',LORD_SCHOOL_AGREEMENT:'true',
    LORD_ADHOC_LINKS_READY:'true',LORD_V2_LINKS_READY:'true'});
  await call({...collect,requestId:crypto.randomUUID()});
  const saved = JSON.parse(db.prepare('SELECT record FROM equipment_bookings WHERE id=?').get(ref).record);
  assert.deepEqual(saved.notifyV2,{reliefDay:today});
  const now=Date.parse(today+'T10:28:00+08:00');
  const options={now,schoolAgreement:true,teacherEnabled:true,booking:{...booking,status:'Collected',collectedBy:'Ad hoc',
    items:[{out:1,returned:0}],createdAt:new Date(now-1e6).toISOString(),collectedAt:new Date(now-1000).toISOString(),notifyV2:saved.notifyV2}};
  assert.equal(lordMessages(options).length,0);
  const [job]=lordMessages({...options,relief:{mobile:'81234567',name:'Relief'}});
  assert.equal(job.to,'6581234567');
  assert.equal(job.fields.booking_suffix,'?v2=1&bookingId='+ref+'&flow=adhoc-return');
  assert.doesNotMatch(job.key,/81234567/);
});

test('REIGN closes once after six, preserving prior records and blocking unresolved custody and delivery',async t=>{
  const {school,put,count,db}=await setup(t);
  const user={email:'keeper@gsps.edu.sg',role:'admin'};
  const cmd={action:'closePeriod',requestId:crypto.randomUUID(),end:today,confirmation:'CLOSE '+today,
    folder:'school-folder',files:['verified-1','verified-2','verified-3'],count:1};
  const now=Date.parse(today+'T18:00:00+08:00');
  const data={events:[],bookings:[structuredClone(booking)]};
  const run=(at=now,actor=user)=>closePeriod(cmd,data,actor,'overlord',cmd.folder,at);
  assert.throws(()=>run(now,{...user,role:'power'}));
  assert.throws(()=>run(now-1));
  assert.throws(()=>run());
  data.bookings[0].status='Cancelled';
  put(data.bookings[0]);
  assert.equal(run(),true);
  db.prepare("INSERT INTO lord_outbox(id,booking,type,status) VALUES('one',?,'mail','review')").run(ref);
  await assert.rejects(commit(school.env.EQUIPMENT,'overlord',0,cmd,data),{status:409});
  assert.equal(count('lord_period_records'),0);
  db.exec("UPDATE lord_outbox SET status='done'");
  await commit(school.env.EQUIPMENT,'overlord',0,cmd,data);
  assert.equal(count('lord_period_records'),1);
  assert.equal(count('equipment_bookings'),1);
  assert.throws(()=>run());
});

test('a cart awaiting physical verification cannot be collected by the next relief teacher',async t=>{
  const {call,put,count}=await setup(t);
  put({...booking,id:crypto.randomUUID(),status:'Returned',unverifiedClosure:true,items:[{...booking.items[0],out:2}]});
  await assert.rejects(call(collect),/Outstanding/);
  assert.equal(count('lord_outbox'),0);
  assert.equal(count('lord_adhoc'),0);
});
test('missing production relay cannot silently waive staff evidence',async t=>{
  const {school,count}=await setup(t);
  school.env.GOOGLE_CLIENT_ID='test';
  delete school.env.LORD_SCRIPT_EMAIL;
  await assert.rejects(equipmentRequest(school,'lord','save',{email:booking.owner,role:'user'},
    {expectedActor:booking.owner,revision:0,data:{action:'collect',id:ref,[slot]:2}}),{status:503});
  assert.equal(count('equipment_events'),0);
});

test('OVERLORD booking editors receive the same published class and TG suggestions as LORD', async t => {
  const {school} = await setup(t);
  const email = 'editor@gsps.edu.sg';
  const classes = [{id:'r',name:'Respect',short:'Rs',levels:[null,null,'A',null,null,null]}];
  const plan = {classes, ip:{rows:[{name:'P3 Math',teachers:{x:'private'}}]}};
  school.sql.exec = query => {
    if (query.includes('FROM publications')) return [{data:JSON.stringify(plan)}];
    if (query.includes('SELECT catalog FROM wa_settings')) return [{catalog:null}];
    return [];
  };
  school.suite.members = new Map([['overlord',{read:()=>({})}]]);
  const state = async (app,role) => {
    school.suite.role = () => role;
    return (await equipmentRequest(school,app,'state',{email,role})).data;
  };
  const published = [{value:'3Rs',label:'3 Respect'}, {value:'P3 Math',label:'TG'}];
  assert.deepEqual((await state('lord','user')).groupChoices, published);
  assert.deepEqual((await state('overlord','admin')).groupChoices, published);
  assert.equal((await state('overlord','power')).groupChoices, undefined);
  assert.equal((await state('overlord','user')).groupChoices, undefined);
  assert.equal((await state('starlord','user')).groupChoices, undefined);
});

test('Legacy inventory, manual choice and explicit reset reach STARLORD without an inventory rewrite', async t => {
  const {school, db, put} = await setup(t);
  const email = 'admin@gsps.edu.sg';
  school.suite.role = () => 'admin';
  const user = {role:'admin',email};
  school.suite.members = new Map([['overlord',{read:()=>({})}]]);
  const item = {id:crypto.randomUUID(), name:'Laptop A01 - A14', cart:'Laptops A', enabled:true, capacity:14, buffer:30};
  db.prepare('INSERT INTO equipment_inventory VALUES(?,?)').run(item.id, JSON.stringify(item));
  const read = () => equipmentRequest(school,'overlord','state',user);
  assert.equal((await read()).data.items[0].deviceType,'MacBook Neo');
  assert.equal(JSON.parse(db.prepare('SELECT record FROM equipment_inventory').get().record).deviceType,undefined);
  const old = {...booking, name:item.cart, items:[item], deviceType:item.name};
  const type = async () => (await board(school.env.EQUIPMENT)).bookings[0].deviceType;
  put(old);
  assert.equal(await type(),'MacBook Neo');
  put({...old,deviceType:'HP Acad Laptop'});
  assert.equal(await type(),'HP Acad Laptop');
  put({...old,deviceType:'Unspecified'});
  assert.equal(await type(),'Unspecified');
});

test('Only an OVERLORD admin can permanently delete an unused asset, retaining history and the revision fence', async t => {
  const { school, db, put, count } = await setup(t);
  const email = 'admin@gsps.edu.sg';
  const item = { id: slot, name: 'Tray', cart: 'Cart X', enabled: true, capacity: 3, buffer: 30 };
  const command = { action: 'deleteItem', id: slot, requestId: crypto.randomUUID() };
  const save = (data = command, role = 'admin', app = 'overlord', revision = 0) => {
    school.suite.role = () => role;
    return equipmentRequest(school, app, 'save', { email, role }, { expectedActor: email, revision, data });
  };
  db.prepare('INSERT INTO equipment_inventory VALUES(?,?)').run(slot, JSON.stringify(item));
  const historical = { ...booking, status: 'Returned' };
  put(historical);
  for (const [role, app] of [['user','overlord'], ['power','overlord'], ['admin','lord'], ['admin','starlord']])
    await assert.rejects(save(command, role, app), error => error.status === 403);
  await assert.rejects(save({ action: 'deleteItem', id: crypto.randomUUID() }), /existing asset/);
  await assert.rejects(save({ action: 'deleteItem' }), /existing asset/);
  await assert.rejects(save(command, 'admin', 'overlord', 1), error => error.status === 409);
  for (const loan of [booking, { ...booking, status: 'Collected' },
      { ...historical, unverifiedClosure: true }, { ...historical, unverifiedReturn: true }]) {
    put(loan);
    await assert.rejects(save(), /outstanding|open/i);
  }
  assert.equal(count('equipment_inventory'), 1);
  assert.equal(count('equipment_events'), 0);
  assert.equal(count('lord_requests'), 0);
  put(historical);
  const result = await save();
  assert.equal(result.revision, 1);
  assert.deepEqual(result.data.items, []);
  assert.equal(count('equipment_inventory'), 0);
  assert.equal(count('lord_outbox'), 0);
  assert.equal(db.prepare('SELECT record FROM equipment_bookings').get().record, JSON.stringify(historical));
  const event = result.data.events.at(-1);
  assert.equal(event.action, 'deleteItem');
  assert.equal(event.actor, email);
  assert.ok(event.detail.includes(item.name) && event.detail.includes(slot));
  assert.equal((await save()).replayed, true);
  await assert.rejects(save(command, 'power'), error => error.status === 403);
  assert.equal(count('equipment_events'), 1);
  await initialise(school.env.EQUIPMENT, { exec: () => [{ revision: 0, data: JSON.stringify({ items: [item] }) }] });
  assert.equal(count('equipment_inventory'), 0);
});
