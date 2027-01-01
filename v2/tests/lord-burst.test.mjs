import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './lord-fixture.mjs';

const sample=async(t,options)=>{
  const f=await fixture(options);
  t.after(()=>f.db.close());
  return f;
};
const count=(f,table)=>f.sql.exec('SELECT count(*) n FROM '+table)[0].n;

test('A zero turnaround cart requires an audited override without rewriting existing loans or inventory',async t=>{
  const f=await sample(t,{live:1,spare:1});
  const stored=()=>[
    f.sql.exec('SELECT record FROM equipment_inventory WHERE id=?',f.carts[0].id)[0].record,
    f.sql.exec('SELECT record FROM equipment_bookings WHERE id=?',f.existing[0].id)[0].record,
  ];
  const original=stored();
  const adjacent={...f.command(0),from:'09:00',to:'09:30'};
  const override={...adjacent,overrideReason:'Direct handover'};
  for (const actor of [f.email,'fixture-power@gsps.edu.sg'])
    await assert.rejects(f.save(0,override,actor),/buffer/);
  await assert.rejects(f.save(0,adjacent,f.admin),/reason/);
  assert.equal(count(f,'lord_requests'),0);
  assert.equal(count(f,'lord_outbox'),1);
  const accepted=await f.save(0,override,f.admin);
  assert.equal(accepted.revision,1);
  assert.equal(accepted.data.bookings.at(-1).bufferOverrideUsed,true);
  assert.equal(accepted.data.bookings.at(-1).overrideReason,override.overrideReason);
  assert.equal((await f.save(0,override,f.admin)).replayed,true);
  assert.equal(count(f,'equipment_bookings'),2);
  assert.equal(count(f,'equipment_events'),2);
  assert.deepEqual(stored(),original);
});

test('A normal borrower reads only their history and current reservations. Other receipts and notes stay private.',async t=>{
  const f=await sample(t,{history:700,live:4});
  f.sql.exec("UPDATE equipment_bookings SET record=json_set(record,'$.unverifiedClosure',json('false')) WHERE status='Returned'");
  const before=f.rowCount(), {data}=await f.state();
  const mine=data.bookings.filter(b=>b.owner);
  assert.equal(mine.length,7);
  assert.equal(mine.every(b=>b.owner===f.email && b.notice.email==='Sent'),true);
  assert.equal(data.bookings.length,11);
  assert.deepEqual(data.events,[]);
  for(const b of data.bookings.filter(b=>!b.owner)) {
    assert.deepEqual(Object.keys(b).sort(),['date','from','id','name','status','stockId','to']);
    assert.equal(b.stockId,data.items.find(i=>i.cart===b.name).id);
    assert.equal(b.id.length,8);
  }
  assert.ok(f.rowCount()-before<60,'Do not load another borrower’s history or receipt summaries');
  const manager=await f.state(f.admin,'overlord');
  assert.equal(manager.data.bookings.length,704);
  assert.equal(manager.data.jobs.length,704);
  assert.equal(manager.data.events.length,704);
});

test('Anonymous reservations reference only visible LORD stock even when a cart and asset have the same name',async t=>{
  const f=await sample(t,{spare:4});
  const [solo,tray,sibling,hidden]=f.carts;
  Object.assign(solo,{name:'Shared',cart:''});
  tray.cart=sibling.cart=hidden.cart='Shared';
  hidden.enabled=false;
  for (const item of f.carts)
    f.sql.exec('UPDATE equipment_inventory SET record=? WHERE id=?',JSON.stringify(item),item.id);
  const other='fixture-other@gsps.edu.sg';
  const first=await f.save(0,f.command(0),other);
  const second=await f.save(1,f.command(2),other);
  const cart=second.data.bookings[1];
  assert.deepEqual(cart.items.map(i=>i.id),[tray.id,sibling.id]);
  f.put({...cart,items:[{...hidden},...cart.items]});
  const {data}=await f.state();
  assert.deepEqual(data.bookings.map(b=>[b.name,b.stockId]),[['Shared',solo.id],['Shared',tray.id]]);
  assert.equal(data.bookings[0].id,first.data.bookings[0].id.slice(0,8));
  assert.ok(data.bookings.every(b=>data.items.some(i=>i.id===b.stockId)));
  for (const field of [other,hidden.id,hidden.name,cart.id]) assert.ok(!JSON.stringify(data).includes(field));
  const owner=await f.state(other);
  assert.ok(owner.data.bookings.every(b=>b.items && !('stockId' in b)));
  const publicBoard=await f.board();
  assert.ok(publicBoard.bookings.length===2 && publicBoard.bookings.every(b=>!('stockId' in b)));
  assert.ok(!JSON.stringify(publicBoard).includes(solo.id));
  await assert.rejects(f.save(2,f.command(0)),/overlap/i);
  await assert.rejects(f.save(2,f.command(1)),/overlap/i);
  f.put({...cart,items:[{...hidden}]});
  const unavailable=(await f.state()).data.bookings[1];
  assert.equal(unavailable.stockId,null);
  assert.ok(!JSON.stringify(unavailable).includes(hidden.id));
});

test('Simultaneous attempts to reserve one cart yield one booking, one receipt and one audit event',async t=>{
  const f=await sample(t,{history:200,live:2});
  const commands=Array.from({length:16},()=>f.command());
  const before=f.rowCount();
  const answers=await Promise.allSettled(commands.map(b=>f.save(0,b)));
  const accepted=answers.findIndex(r=>r.status==='fulfilled');
  assert.ok(accepted>=0);
  assert.equal(answers.filter(r=>r.reason?.status===409).length,15);
  const booked=answers[accepted].value;
  assert.equal(booked.revision,1);
  assert.equal(booked.data.bookings.at(-1).notice.email,'Queued');
  assert.ok(f.rowCount()-before<700,'Conflict paths must not load the full ledger');
  assert.equal((await f.save(0,commands[accepted])).replayed,true);
  const next=commands[(accepted+1)%commands.length];
  await assert.rejects(f.save(1,next),/overlap/i);
  assert.equal(count(f,'equipment_bookings'),203);
  assert.equal(count(f,'equipment_events'),203);
  assert.equal(count(f,'lord_outbox'),203);
  assert.equal(count(f,'lord_requests'),1);
});

test('Independent edits require a fresh revision before retry. A closed period and open custody still apply.',async t=>{
  const f=await sample(t,{live:1});
  const requests=[f.command(1),f.command(2)];
  const result=await Promise.allSettled(requests.map(cmd=>f.save(0,cmd)));
  const conflict=result.findIndex(r=>r.reason?.status===409);
  assert.ok(conflict>=0);
  const saved=await f.save(1,requests[conflict]);
  assert.equal(saved.revision,2);
  const b=saved.data.bookings.at(-1);
  const pending={...b,id:crypto.randomUUID(),owner:'fixture-other@gsps.edu.sg',status:'Returned',unverifiedClosure:true};
  f.put(pending);
  await assert.rejects(f.save(2,{id:b.id,action:'collect',[b.items[0].id]:1}),/Outstanding return/);
  f.sql.exec("INSERT INTO equipment_events VALUES(?,'overlord',?,?)",crypto.randomUUID(),3,
    JSON.stringify({action:'closePeriod',end:f.date}));
  await assert.rejects(f.save(2,f.command(3)),/logging period/);
  assert.equal(count(f,'equipment_bookings'),4);
});

test('Only the borrower or an authorised manager may change custody. User and signage paths stay read only.',async t=>{
  const f=await sample(t,{live:1});
  const cmd={action:'cancel',id:f.existing[0].id};
  await assert.rejects(f.save(0,cmd),/open booking/);
  for (const app of ['overlord','starlord'])
    await assert.rejects(f.save(0,cmd,f.email,app),{status:403});
  await assert.rejects(f.save(0,{action:'item',name:'No',capacity:1,buffer:0}),/Inventory/);
  await assert.rejects(f.save(0,{action:'raiseIssue',id:cmd.id,reason:'Fixture'},'fixture-power@gsps.edu.sg','overlord'),
    /administrator access/);
  await assert.rejects(f.save(0,{...f.command(1),owner:'unlinked@gsps.edu.sg'},f.admin),/active borrower/);
  assert.equal(count(f,'equipment_events'),1);
  const result=await f.save(0,cmd,f.admin,'overlord');
  assert.equal(result.data.bookings[0].status,'Cancelled');
});

test('The public board and guest handoff remove contact details from cart and asset labels',async t=>{
  const f=await sample(t,{live:1});
  const b=f.existing[0];
  b.name='Cart · fixture@gsps.edu.sg';
  b.items[0].name='Tray 8123.4567';
  b.className='Group 8123 4567';
  b.subject='Example@gsps.edu.sg';
  b.headphones=true;
  b.accessories={headphones:{out:0,returned:0,private:'Private fixture'},other:'Private fixture'};
  f.put(b);
  const contact={name:'Fixture',mobile:'81234567'};
  const list=await f.guest({...contact,action:'list'});
  const selected=await f.guest({...contact,action:'lookup',ref:list.bookings[0].ref});
  const sign=await f.board();
  for(const response of [list,selected,sign])
    assert.doesNotMatch(JSON.stringify(response),/@gsps|8123[. ]?4567|Private fixture/);
  assert.equal(sign.bookings[0].accessories,'Headphones');
  assert.deepEqual(selected.booking.accessories,{headphones:{out:0,returned:0}});
});

test('Evening and declared returns stay unverified until a physical check. STARLORD conveys no reason.',async t=>{
  const f=await sample(t,{live:2});
  for(const [i,b] of f.existing.entries()) {
    b.status='Returned';
    b[i?'unverifiedReturn':'unverifiedClosure']=true;
    b.items[0].out=3;
    b.issue=true;
    b.issueNotes='Private reason';
    f.put(b);
  }
  const first=await f.board();
  assert.equal(first.bookings.every(b=>b.movementState==='Awaiting check'),true);
  assert.doesNotMatch(JSON.stringify(first),/Private reason|fixture|owner|email|issueNotes/);
  const action={action:'resolveIssue',id:f.existing[0].id,reason:'Physical inventory checked'};
  await assert.rejects(f.save(0,action,f.admin,'overlord'),/physical custody/);
  await f.save(0,{...action,checked:true},f.admin,'overlord');
  assert.deepEqual((await f.board()).bookings.map(b=>b.movementState).sort(),['Awaiting check','Returned']);
});

test('A 14 loan sweep resumes once, leaves late and test loans open and records uncertain Telegram separately',async t=>{
  const {eveningSweep}=await import('../server/lord-evening.mjs');
  const {notifyEvening,lordHistory}=await import('../server/lord-dispatch.mjs');
  const {default:templates}=await import('../server/wa-templates.json',{with:{type:'json'}});
  const f=await sample(t,{live:17});
  const now=Date.parse(f.date+'T18:00:00+08:00');
  Object.assign(f.school.env,{
    LORD_EVENING_CLOSE:'true',LORD_TELEGRAM_ENABLED:'true',LORD_TELEGRAM_BOT_TOKEN:'123:unit',
    LORD_TELEGRAM_CHAT_ID:'-123',LORD_WHATSAPP_ENABLED:'true',LORD_SCHOOL_AGREEMENT:'true',WHATSAPP_ACCESS_TOKEN:'unit',
  });
  f.sql.exec("INSERT INTO module_members VALUES('overlord',?,'admin')",f.admin);
  f.sql.exec("INSERT INTO contact_profiles VALUES('fixture',?)",JSON.stringify({
    directoryName:'Example',email:f.admin,mobile:'80000000'}));
  f.sql.exec('UPDATE wa_settings SET enabled=1,catalog=?,updatedAt=?',JSON.stringify(templates),now);
  f.sql.exec("UPDATE wa_connection SET checkedAt=?,problem=''",now);
  f.existing.forEach((b,i)=>{
    b.status='Collected';
    b.items[0].out=2;
    b.collectedAt=new Date(i===15?now+1:now-3600000).toISOString();
    if(i===14) b.to='18:01';
    if(i===16) b.notifyV2={uat:'isolated'};
    f.put(b);
  });
  await eveningSweep(f.school,now-1);
  assert.equal(count(f,'equipment_events'),17);
  assert.equal(await eveningSweep(f.school,now),undefined);
  assert.equal(count(f,'equipment_events'),29);
  const closed=await eveningSweep(f.school,now+300000);
  assert.equal(closed,14);
  await eveningSweep(f.school,now+600000);
  assert.equal(count(f,'equipment_events'),31);
  const records=f.sql.exec('SELECT record FROM equipment_bookings ORDER BY rowid').map(r=>JSON.parse(r.record));
  assert.equal(records.slice(0,14).every(b=>b.issue && b.unverifiedClosure && b.items[0].returned===0),true);
  assert.equal(records.slice(-3).every(b=>b.status==='Collected'),true);
  const attempts=[];
  const mocked=async (url,options)=>{
    attempts.push(JSON.parse(options.body));
    if(new URL(url).hostname==='api.telegram.org') throw Error('Lost response');
    return Response.json({messages:[{id:'fixture-receipt'}]});
  };
  await Promise.all([notifyEvening(f.school,closed,mocked,now+300000),notifyEvening(f.school,closed,mocked,now+300000)]);
  assert.equal(attempts.length,2);
  assert.ok(attempts.find(a=>a.text?.includes('14 open loans')));
  assert.equal(attempts.find(a=>a.template)?.template.name,'lord_force_close_v18');
  const history=lordHistory(f.school);
  assert.deepEqual(history.map(row=>row.status).sort(),['Accepted','Review']);
  assert.equal(history.every(row=>row.reference==='Evening · '+f.date),true);
  assert.doesNotMatch(JSON.stringify(history),/@|80000000|fixture-receipt|Lost response/);
});

test('Shared relay audiences disable staff and guest proof before any equipment write',async t=>{
  const f=await sample(t,{live:1});
  const booking=f.existing[0];
  for(const key of ['CALENDAR_CLIENT_ID','ROSTER_MAIL_AUDIENCE','GOOGLE_CLIENT_ID']) {
    f.school.env.GOOGLE_CLIENT_ID='web';
    f.school.env[key]=f.school.env.LORD_SCRIPT_AUDIENCE;
    const view=await f.state(f.admin,'overlord');
    assert.equal(view.proofEnabled,false);
    assert.equal(view.lordReadiness.find(([label])=>label==='Email and photo relay')[1],'Check relay identity');
    await assert.rejects(f.guest({action:'list',name:'Fixture',mobile:'81234567'}),{status:503});
    await assert.rejects(f.save(0,{action:'collect',id:booking.id,[booking.items[0].id]:2},booking.owner),{status:503});
    delete f.school.env[key];
  }
  assert.equal(count(f,'equipment_events'),1);
  assert.equal((await f.state()).proofEnabled,true);
});
