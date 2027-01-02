import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { reviewPeerCell, manualCommit } from '../server/roster-manual.mjs';
import { Suite } from '../server/suite.mjs';
import { emptyDay, display } from '../public/suite-roster-policy.js';
import { dispatch, whatsapp } from '../server/wa.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { instructions, exchangeCurrent, exchangeView } from '../server/roster-exchange.mjs';
import { preferences } from '../server/wa-settings.mjs';
import { changedHours, dutyTime, receiptText } from '../public/roster-exchange.js';
const date = '2098-01-06';
const user = (id) => ({ email: id + '@gsps.edu.sg', role: id === 'admin' ? 'admin' : 'user' });
function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {
    exec(q, ...args) {
      const rows = db.prepare(q).all(...args);
      rows.toArray = () => [...rows];
      return rows;
    },
  };
  sql.exec('create table publications(data text)');
  sql.exec('create table contact_profiles(staff text,data text)');
  const suite = new Suite(sql, { ADMIN_EMAILS: 'admin@gsps.edu.sg,second@gsps.edu.sg' });
  const day = emptyDay(date);
  for (const id of ['a', 'b', 'c']) {
    sql.exec(
      'insert into contact_profiles values (?,?)',
      id,
      JSON.stringify({
        directoryName: id.toUpperCase(),
        email: user(id).email,
        mobile: '8000000' + day.staff.length,
      }),
    );
    day.staff.push({ id, name: id.toUpperCase(), group: 'EO', available: '0-16', quota: '4' });
  }
  day.lessons.push({
    id: 'first',
    periods: '2-3',
    subject: 'EL',
    className: '1T',
    teachers: ['a'],
  });
  day.absences.push({ id: 'one', staff: 'a', periods: '2-3', note: 'Private reason' });
  const state = (id) => suite.run('roster', 'state', user(id));
  const save = (id, data) =>
    suite.run('roster', 'save', user(id), {
      expectedActor: user(id).email,
      revision: state(id).revision,
      data,
    });
  save('admin', { days: { [date]: day }, published: {}, runs: [] });
  sql.exec('update wa_settings set enabled=1');
  const block = state('a').exchange[date].blocks[0];
  const act = (who, action, params = {}) =>
    save(who, { lessonAction: { date, id: block.id, action, ...params } });
  const send = async () => {
    const bodies = [];
    await dispatch(
      {
        sql,
        env: { WHATSAPP_ACCESS_TOKEN: 'local' },
        ctx: { storage: { transactionSync: (f) => f() } },
      },
      async (_, req) => {
        bodies.push(JSON.parse(req.body));
        return Response.json({ messages: [{ id: crypto.randomUUID() }] });
      },
    );
    return bodies;
  };
  return { sql, state, act, save, block, send };
}
function cappedPeer(sql,cap) {
  const plan={teachers:[{id:'B',staffId:'b',status:'Deploy',ttbName:'B',employmentIds:'under'}],
    groups:[{id:'under',short:'UT',employment:true}],offloads:[{targets:'g:under',rate:'',cap:String(cap)}],
    subjects:[{id:'EL',short:'English'}],ip:{assignments:[{teacherId:'B',subjectId:'EL',weeklyPeriods:10}]}};
  sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(plan));
  const data=readRoster(sql);
  Object.assign(data.days[date].staff[1],{group:'UT',quota:'0',employmentCapRequired:true,
    actualWeeklyCap:cap,actualWeeklyOccupied:10});
  writeRoster(sql,data);
}

test('Peer cover checks the full lesson against the cap and replaces the same automatic slots once',t=>{
  const {sql,state,act}=setup(t);
  const choices=()=>state('a').exchange[date].blocks[0].choices.map(p=>p.id);
  cappedPeer(sql,11);
  assert.deepEqual(choices(),['c']);
  assert.throws(()=>act('a','ask',{recipientId:'b'}),/unavailable/);
  cappedPeer(sql,12);
  const data=readRoster(sql),day=data.days[date];
  day.assignments=display(day).map(row=>({demandId:row.id,staffId:'b',origin:'automatic'}));
  writeRoster(sql,data);
  assert.deepEqual(choices(),['b','c']);
  const [req]=act('a','ask',{recipientId:'b'}).exchange[date].requests;
  act('b','accept',{id:req.id});
  assert.deepEqual(readRoster(sql).days[date].assignments.map(a=>a.origin),['peer','peer']);
});

test('Peer choices withhold a capped volunteer until weekly evidence is visible and current',t=>{
  const {sql,state,act}=setup(t);
  cappedPeer(sql,12);
  const data=readRoster(sql),later='2098-01-07';
  const choices=()=>state('a').exchange[date].blocks[0].choices.map(p=>p.id);
  data.published[later]=[{cover:'B',coverStaffId:'b',period:5,charge:0}];
  data.visibility={[later]:false};
  writeRoster(sql,data);
  const reads=[],exec=sql.exec;
  sql.exec=(query,...args)=>{reads.push(...args);return exec(query,...args);};
  assert.deepEqual(choices(),['c']);
  assert.equal(reads.includes('publish/'+later),false);
  sql.exec=exec;
  data.visibility[later]=true;
  writeRoster(sql,data);
  assert.deepEqual(choices(),['b','c']);
  const plan=JSON.parse(sql.exec('SELECT data FROM publications')[0].data);
  plan.offloads[0].cap='11';
  sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(plan));
  assert.throws(()=>act('a','ask',{recipientId:'b'}),/unavailable/);
  assert.deepEqual(choices(),['c']);
});

test('A later published duty removes a pending offer, its reservation and its queued notice',async t=>{
  const {sql,state,act,send}=setup(t);
  cappedPeer(sql,12);
  const [req]=act('a','ask',{recipientId:'b'}).exchange[date].requests;
  const data=readRoster(sql),later='2098-01-07';
  data.published[later]=[{cover:'B',coverStaffId:'b',period:5}];
  data.visibility={[later]:true};
  writeRoster(sql,data);
  assert.equal(state('a').exchange[date].requests[0].status,'expired');
  assert.equal(state('admin').data.days[date].peerReservations?.length||0,0);
  assert.throws(()=>act('b','accept',{id:req.id}),/expired/);
  assert.deepEqual(await send(),[]);
  assert.deepEqual(readRoster(sql).days[date].assignments,[]);
});

for (const legacy of [false,true]) test('Replacement survives a restored cap and an older pending record · '+legacy,async t=>{
  const {sql,state,act,send}=setup(t);
  cappedPeer(sql,12);
  const [first]=act('a','ask',{recipientId:'b'}).exchange[date].requests;
  cappedPeer(sql,10);
  assert.equal(state('a').exchange[date].requests[0].status,'expired');
  const [,second]=act('a','ask',{recipientId:'c'}).exchange[date].requests;
  const data=readRoster(sql);
  if (legacy) {
    data.exchange.requests[0].status='pending';
    delete data.exchange.requests[0].retiredAt;
    writeRoster(sql,data);
  } else assert.equal(data.exchange.requests[0].status,'expired');
  cappedPeer(sql,12);
  const statuses=()=>state('a').exchange[date].requests.map(r=>r.status);
  assert.deepEqual(statuses(),['expired','pending']);
  assert.deepEqual(state('admin').data.days[date].peerReservations.map(r=>r.staffId),['c']);
  assert.throws(()=>act('b','accept',{id:first.id}),/expired/);
  const sent=await send();
  assert.equal(sent.length,1);
  assert.ok(JSON.stringify(sent).includes(second.id));
  act('c','accept',{id:second.id});
  assert.deepEqual(statuses(),['expired','accepted']);
});

function clock(sql, changes) {
  const settings = preferences(sql);
  Object.assign(settings.timing.periodStarts,changes);
  sql.exec('INSERT OR REPLACE INTO wa_preferences VALUES(1,?)',JSON.stringify(settings));
}

for (const change of ['unchanged','edited','withdrawn','reassigned','retimed','stale payload']) {
  test('Long private instructions stay in the current authenticated duty · '+change,async t=>{
    const {sql,state,save,act,send}=setup(t);
    const data=readRoster(sql), day=data.days[date];
    day.assignments=display(day).map(({id})=>({demandId:id,staffId:'b',origin:'manual'}));
    save('admin',data);
    const text='Private worksheet'.padEnd(8000,'Z');
    act('a','instruct',{text});
    assert.throws(()=>act('a','instruct',{text:text+'!'}));
    assert.equal(state('a').exchange[date].blocks[0].instruction,text);
    const publish=()=>{
      const next=readRoster(sql),rows=display(next.days[date]),id=crypto.randomUUID();
      save('admin',{...next,visibility:{[date]:true},published:{[date]:rows},
        archive:[...(next.archive || []),{id,date,rows,at:new Date().toISOString()}]});
      return id;
    };
    const original=publish();
    assert.equal(state('b').waDuties[date].periods[0].instruction,'A · '+text);
    assert.doesNotMatch(JSON.stringify(state('c')),/Private worksheet|ZZZZ/);
    assert.doesNotMatch(JSON.stringify(sql.exec('SELECT payload FROM wa_jobs')),/Private worksheet|ZZZZ/);
    if (change==='edited') act('a','instruct',{text:'Use the replacement.'});
    if (change==='withdrawn') save('admin',{releaseAbsence:{date,id:'one',periods:[2,3],confirmed:true}});
    if (change==='reassigned') {
      sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff='b'",user('new').email);
      assert.equal(state('new').waDuties[date],undefined);
    }
    if (change==='retimed') clock(sql,{2:'08:15'});
    if (change==='stale payload') {
      // A stale or restored payload must not bypass the current projection.
      sql.exec("UPDATE wa_jobs SET payload=json_set(payload,'$.fields.conditional_instruction',?) WHERE name='conditional_relief_instruction'",text.slice(0,790));
    }
    const current=['unchanged','retimed'].includes(change) ? publish() : original;
    const messages=await send();
    assert.doesNotMatch(JSON.stringify(messages),/Private worksheet|ZZZZ/);
    const alerts=messages.filter(m=>m.template?.name==='gsis_relief_instruction_v1');
    if (change==='unchanged') {
      assert.equal(alerts.length,1);
      const payload=JSON.stringify(alerts[0]);
      assert.match(payload,/My Relief Duties/);
      assert.ok(payload.includes('publication='+current+'#Duties'));
      assert.equal(payload.includes(original),false);
    } else if (change==='edited') {
      assert.equal(alerts.length,1);
      assert.match(JSON.stringify(alerts),/Use the replacement/);
    } else assert.deepEqual(alerts,[]);
  });
}

for (const legacy of [false,true]) test('A peer offer ends at the earlier saved or current cutoff · older record '+legacy,t=>{
  const start=Date.parse(date+'T08:00:00+08:00');
  t.mock.timers.enable({apis:['Date'],now:start-3600000});
  const {sql,state,act}=setup(t);
  const [offer]=act('a','ask',{recipientId:'b'}).exchange[date].requests;
  const data=readRoster(sql);
  if(legacy) delete data.exchange.requests[0].expiresAt;
  else data.exchange.requests[0].expiresAt=start-60000;
  writeRoster(sql,data);
  const cutoff=legacy ? start : start-60000;
  const current=()=>state('b').exchange[date].requests[0];
  assert.equal(current().expiresAt,cutoff);
  t.mock.timers.setTime(cutoff-1);
  assert.equal(current().status,'pending');
  t.mock.timers.tick(1);
  assert.equal(current().status,'expired');
  assert.throws(()=>act('b','accept',{id:offer.id}),/expired/);
  assert.deepEqual(readRoster(sql).days[date].assignments,[]);
});

test('Both participants review the exact room and hours, even when a new draft reuses the lesson ID', t=>{
  const {sql,state,act,block}=setup(t);
  assert.equal(block.venue,'');
  clock(sql,{2:'08:05',3:'08:35',4:'09:10'});
  const room = venue => {
    const data=readRoster(sql);
    data.days[date].lessons[0].venue=venue;
    writeRoster(sql,data);
    return state('a').exchange[date].blocks[0];
  };
  const hall=room('Hall');
  assert.equal(hall.time,'08:05 to 09:10');
  assert.equal(hall.venue,'Hall');
  const [sent]=act('a','ask',{id:hall.id,recipientId:'b'}).exchange[date].requests;
  const current=()=>state('b').exchange[date].requests;
  const [received]=current();
  for (const request of [sent,received]) {
    assert.equal(request.label,'P2 to P3 · 1T · EL');
    assert.equal(request.expiresAt,Date.parse(date+'T08:05:00+08:00'));
    assert.equal(request.reliefCharge,2);
    assert.equal(request.venue,'Hall');
    assert.equal(request.time,hall.time);
    assert.doesNotMatch(JSON.stringify(request),/@|Private reason|first_2/);
  }
  assert.equal(state('c').exchange[date],undefined);
  const lab=room('Lab');
  assert.equal(lab.venue,'Lab');
  assert.equal(current()[0].venue,'Hall');
  assert.equal(current()[0].status,'expired');
  assert.equal(current()[0].reliefCharge,undefined);
  assert.equal(current()[0].expiresAt,undefined);
  assert.throws(()=>act('b','accept',{id:sent.id}));
  act('a','ask',{id:lab.id,recipientId:'b'});
  const second=current()[1];
  assert.equal(second.venue,'Lab');
  clock(sql,{4:'09:20'});
  assert.equal(current()[1].time,'08:05 to 09:10');
  assert.equal(current()[1].status,'expired');
  assert.throws(()=>act('b','accept',{id:second.id}));
  assert.deepEqual(readRoster(sql).days[date].assignments,[]);
});

test('A bell change flags the frozen hours and requires a new receipt only on republication', async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2098-01-05T10:00:00+08:00')});
  const {sql,state,save}=setup(t);
  const data=readRoster(sql), day=data.days[date];
  day.assignments=display(day).map(({id})=>({demandId:id,staffId:'b',origin:'manual'}));
  save('admin',data);
  const publish=()=>{
    const before=readRoster(sql),rows=display(before.days[date]);
    const release={id:crypto.randomUUID(),date,rows,at:new Date().toISOString()};
    save('admin',{...before,visibility:{[date]:true},published:{[date]:rows},
      archive:[...(before.archive || []),release]});
    return release.id;
  };
  const first=publish();
  t.mock.timers.tick(60000);
  const receipt=await whatsapp({sql,suite:{role:()=>user('b').role}},user('b'),
    {expectedActor:user('b').email,date,publication:first,operation:'ack'},()=>assert.fail('unexpected send'));
  clock(sql,{3:'08:45',4:'09:20'});
  const current=preferences(sql).timing.periodStarts;
  const old=state('b').waDuties[date];
  assert.equal(changedHours(old,current),true);
  assert.equal(dutyTime(3,old,current),'08:30 to 09:00');
  assert.equal(dutyTime(3,{},current),'08:45 to 09:20 · Current reference only');
  assert.equal(dutyTime(17,old,current),'Time not recorded');
  t.mock.timers.tick(60000);
  const id=publish(), next=state('b').waDuties[date];
  assert.equal(next.publication,id);
  assert.equal(next.acknowledgedAt,undefined);
  assert.equal(next.acknowledged,false);
  assert.equal(sql.exec('SELECT at FROM wa_ack WHERE publication=? AND staff=?',first,'b')[0].at,receipt.acknowledgedAt);
  assert.equal(changedHours(next,current),false);
  assert.equal(dutyTime(3,next,current),'Now 08:45 to 09:20 · Earlier 08:30 to 09:00');
  assert.deepEqual(next.earlierHours,{2:'08:00 to 08:30',3:'08:30 to 09:00'});
  assert.equal(state('c').waDuties[date],undefined);
  await whatsapp({sql,suite:{role:()=>user('b').role}},user('b'),
    {expectedActor:user('b').email,date,publication:id,operation:'ack'},()=>assert.fail('unexpected send'));
  t.mock.timers.tick(60000);
  publish();
  assert.equal(state('b').waDuties[date].earlierHours,undefined);
  assert.match(receiptText(state('b').waDuties[date]),/carried over/);
});

test('Hidden publication, reveal and partial release preserve the original bell times and room', t=>{
  const {sql,state,save}=setup(t);
  clock(sql,{3:'08:35',4:'09:15'});
  const data=readRoster(sql), day=data.days[date];
  day.lessons[0].venue='Hall';
  day.assignments=display(day).map(({id})=>({demandId:id,staffId:'b',origin:'manual'}));
  const rows=display(day), id=crypto.randomUUID();
  save('admin',{...data,visibility:{[date]:false},published:{[date]:rows},
    archive:[{id,date,rows,at:'2098-01-05T00:00:00.000Z'}]});
  const duty=()=>state('b').waDuties[date];
  assert.equal(duty(),undefined);
  clock(sql,{3:'08:45',4:'09:20'});
  save('admin',{...readRoster(sql),visibility:{[date]:true}});
  const original=duty();
  assert.equal(original.publication,id);
  assert.ok(original.publishedAt > 0 && original.publishedAt <= Date.now());
  assert.equal(original.periodTimes[3],'08:35 to 09:15');
  assert.equal(original.periodTimes[16],'15:00 to 15:30');
  assert.equal(original.periodTimes[17],undefined);
  assert.equal(original.periods[1].venue,'Hall');
  assert.equal(state('c').waDuties[date],undefined);
  save('admin',{releaseAbsence:{date,id:'one',periods:[2],confirmed:true}});
  const next=duty();
  assert.notEqual(next.publication,id);
  assert.deepEqual(next.periods,[original.periods[1]]);
  assert.match(original.publicationAction,/Published by admin/);
  assert.match(next.publicationAction,/Cover released by admin/);
  assert.deepEqual(next.periodTimes,original.periodTimes);
  sql.exec("UPDATE roster_logs SET detail=json_set(detail,'$.periodTimes[3]',?)",'08:35 to 09:15 to Private evidence');
  assert.equal(duty().periodTimes[3],'');
  assert.doesNotMatch(JSON.stringify(duty()),/Private evidence/);
  sql.exec("UPDATE roster_logs SET detail=json_remove(detail,'$.periodTimes','$.publishedAt')");
  assert.equal(duty().periodTimes,undefined);
  assert.equal(duty().publishedAt,undefined);
});
test('a changed teaching group cannot reuse an old note, publication, request or queued instruction',t=>{
  const {sql,state,act,block}=setup(t);
  act('a','instruct',{text:'For the original class'});
  const [{id}]=act('a','ask',{recipientId:'b'}).exchange[date].requests;
  const data=readRoster(sql), day=data.days[date];
  const before={...display(day)[0],coverStaffId:'b'};
  const job={date,rowIds:[before.id],recipient:{id:'b'},exchangeId:data.exchange.notes[0].id};
  const visible={...data,visibility:{[date]:true},published:{[date]:[before]}};
  assert.equal(exchangeCurrent(visible,job),true);
  day.lessons[0].groupOnly=true;
  writeRoster(sql,data);
  const refreshed=state('a').exchange[date].blocks[0];
  assert.notEqual(refreshed.id,block.id);
  assert.equal(refreshed.instruction,'');
  assert.equal(state('b').exchange[date].requests[0].status,'expired');
  assert.throws(()=>act('b','accept',{id}),/expired/);
  assert.equal(exchangeCurrent(visible,job),false);
  act('a','instruct',{id:refreshed.id,text:'Only the new group'});
  const fresh=readRoster(sql);
  assert.deepEqual(instructions(fresh,date,before),[]);
  const published=display(fresh.days[date])[0];
  assert.deepEqual(instructions(fresh,date,published).map(n=>n.text),['Only the new group']);
});

test('an accepted peer duty cannot be moved to a different lesson or teaching group on save or publication',t=>{
  const {sql,act,save,state}=setup(t);
  const [request]=act('a','ask',{recipientId:'b'}).exchange[date].requests;
  act('b','accept',{id:request.id});
  const before=readRoster(sql);
  for (const patch of [{groupOnly:true},{className:'1U'},{subject:'Music'},{venue:'Hall'}]) {
    const changed=structuredClone(before), day=changed.days[date];
    Object.assign(day.lessons[0],patch);
    assert.throws(()=>save('admin',changed),/peer cover/i);
    const rows=display(day);
    changed.visibility={[date]:true};
    changed.published={[date]:rows};
    changed.archive=[{date,rows,id:crypto.randomUUID(),at:new Date().toISOString()}];
    assert.throws(()=>save('admin',changed),/peer cover/i);
    assert.deepEqual(readRoster(sql),before);
  }
  const next=structuredClone(before);
  next.days[date].lessons.push({id:'extra',teachers:['c'],subject:'Art',periods:'4',className:'2A'});
  save('admin',next);
  assert.equal(state('b').exchange[date].requests[0].status,'accepted');
  assert.deepEqual(readRoster(sql).days[date].assignments,before.days[date].assignments);
});

test('accepted shared cover survives row ordering but cannot lose a member with the same class label',t=>{
  const {sql,act,save,state}=setup(t);
  const seed=readRoster(sql), day=seed.days[date];
  Object.assign(day.lessons[0],{subject:'PAL',venue:'Hall'});
  day.lessons.push({...day.lessons[0],id:'second',teachers:['c']});
  day.absences.push({id:'also',staff:'c',periods:'2-3'});
  save('admin',seed);
  const [block]=state('a').exchange[date].blocks;
  const [request]=act('a','ask',{id:block.id,recipientId:'b'}).exchange[date].requests;
  act('b','accept',{id:request.id});
  const reordered=readRoster(sql);
  reordered.days[date].lessons.reverse();
  save('admin',reordered);
  assert.equal(state('b').exchange[date].requests[0].status,'accepted');
  const changed=readRoster(sql);
  changed.days[date].lessons.shift();
  assert.throws(()=>save('admin',changed),/peer cover/i);
  assert.equal(readRoster(sql).days[date].lessons.length,2);
});
test('Only the recipient may agree. Each period becomes peer cover. Instructions follow visible cover once per block.', async (t) => {
  const { state, act, save, block, send, sql } = setup(t);
  assert.deepEqual(
    block.choices.map((r) => r.id),
    ['b', 'c'],
  );
  assert.throws(() => act('b', 'instruct', { text: 'fake' }));
  act('a', 'instruct', { text: 'Read page 40' });
  const req = act('a', 'ask', { recipientId: 'b' }).exchange[date].requests[0];
  assert.throws(() => act('a', 'ask', { recipientId: 'c' }));
  assert.equal(state('c').exchange[date], undefined);
  assert.doesNotMatch(JSON.stringify(state('b')), /Private reason|Read page 40/);
  assert.throws(() => act('c', 'accept', { id: req.id }));
  const messages = await send();
  assert.equal(messages.length, 1);
  assert.ok(JSON.stringify(messages).includes('date='+date+'&peerRequest='+req.id+'#myReliefDuties'));
  act('b', 'accept', { id: req.id });
  assert.throws(() => act('b', 'accept', { id: req.id }));
  const data = readRoster(sql),
    day = data.days[date];
  assert.deepEqual(
    day.assignments.map((a) => [a.origin, a.staffId]),
    [
      ['peer', 'b'],
      ['peer', 'b'],
    ],
  );
  assert.deepEqual(await send(), []);
  const rows = display(day);
  save('admin', {
    ...data,
    visibility: { [date]: true },
    published: { [date]: rows },
    archive: [{ id: crypto.randomUUID(), date, rows, at: new Date().toISOString() }],
  });
  assert.equal(state('b').waDuties[date].periods[0].assignedBy, 'Peer arrangement');
  assert.equal(state('b').waDuties[date].periods[0].instruction, 'A · Read page 40');
  assert.doesNotMatch(JSON.stringify(state('c')), /Private reason|Read page 40/);
  assert.equal((await send()).filter((m) => JSON.stringify(m).includes('Read page 40')).length, 1);
  act('a', 'instruct', { text: 'Read page 41' });
  act('a', 'instruct', { text: 'Read page 42' });
  const final = await send();
  assert.equal(final.length, 1);
  assert.match(JSON.stringify(final), /Read page 42/);
  assert.match(JSON.stringify(final), /gsis\.gsps\.edu\.sg.*#Duties/);
  assert.doesNotMatch(JSON.stringify(final), /a@gsps|80000000/);
  act('a', 'instruct', { text: '' });
  assert.equal(state('b').waDuties[date].periods[0].instruction, undefined);
});
test('A withdrawn request is never sent. Duplicate school emails cannot impersonate a teacher.', async (t) => {
  const { act, send, sql, state } = setup(t);
  const req = act('a', 'ask', { recipientId: 'b' }).exchange[date].requests[0];
  act('a', 'withdraw', { id: req.id });
  assert.throws(() => act('b', 'accept', { id: req.id }));
  assert.deepEqual(await send(), []);
  sql.exec(
    'insert into contact_profiles values(?,?)',
    'extra',
    JSON.stringify({ directoryName: 'extra', email: user('a').email }),
  );
  assert.throws(() => act('a', 'ask', { recipientId: 'b' }));
  assert.deepEqual(state('a').exchange, {});
});

test('An agreement replaces an automatic draft but cannot displace manual cover', (t) => {
  const { act, sql } = setup(t);
  const req = act('a', 'ask', { recipientId: 'b' }).exchange[date].requests[0];
  const draft = readRoster(sql);
  const day = draft.days[date];
  day.assignments = display(day).map((row) => ({
    demandId: row.id,
    staffId: 'c',
    origin: 'manual',
  }));
  writeRoster(sql, draft);
  assert.throws(() => act('b', 'accept', { id: req.id }));
  for (const item of day.assignments) item.origin = 'automatic';
  writeRoster(sql, draft);
  act('b', 'accept', { id: req.id });
  assert.ok(
    readRoster(sql).days[date].assignments.every((a) => a.staffId === 'b' && a.origin === 'peer'),
  );
});

test('Decline requires a bounded reason. Only the two original linked accounts can read it.', async t => {
  const {sql, state, act, send} = setup(t);
  const [{id}] = act('a','ask',{recipientId:'b'}).exchange[date].requests;
  const reason = 'Prior commitment <b>private</b>';
  const data = readRoster(sql);
  data.onDuty = {[date]:[user('c').email]};
  writeRoster(sql,data);
  for (const invalid of [undefined, 1, '', '   ', 'x'.repeat(2001)])
    assert.throws(() => act('b','decline',{id,reason:invalid}),/reason for declining/);
  for (const actor of ['c','a','admin']) assert.throws(() => act(actor,'decline',{id,reason}),/not yours|school account/);
  assert.equal(state('a').exchange[date].requests[0].status,'pending');
  const saved = act('b','decline',{id,reason:'  '+reason+'  '});
  assert.equal(saved.exchange[date].requests[0].reason,reason);
  assert.throws(() => act('b','decline',{id,reason:'changed'}),/expired/);
  for (const actor of ['a','b']) assert.equal(state(actor).exchange[date].requests[0].reason,reason);
  for (const actor of ['c','admin']) {
    const result = state(actor);
    assert.equal(result.exchange[date].requests[0].status,'declined');
    assert.doesNotMatch(JSON.stringify(result),/Prior commitment/);
  }
  assert.equal(readRoster(sql).days[date].peerReservations,undefined);
  assert.deepEqual(await send(),[]);
  for (const table of ['suite_history','roster_edits','roster_logs','wa_jobs','suite_roster_data'])
    assert.doesNotMatch(JSON.stringify(sql.exec('SELECT * FROM '+table)),/Prior commitment/);
  for (const person of ['a','b']) {
    sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff=?",user('new'+person).email,person);
    assert.equal(state('new'+person).exchange[date]?.requests?.length || 0,0);
    assert.doesNotMatch(JSON.stringify(state(person)),/Prior commitment/);
  }
});

test('Account changes expire a pending direct request, release the reservation and cancel dispatch', async t => {
  const {sql,state,act,send} = setup(t);
  const [{id}] = act('a','ask',{recipientId:'b'}).exchange[date].requests;
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff='b'",user('new').email);
  assert.equal(state('a').exchange[date].requests[0].status,'expired');
  assert.equal(state('new').exchange[date],undefined);
  assert.equal(state('admin').data.days[date].peerReservations,undefined);
  assert.throws(()=>act('new','decline',{id,reason:'replacement'}),/expired/);
  assert.deepEqual(await send(),[]);
});

test('Past request history is scoped without loading an old timetable or revealing unpublished duties',t=>{
  const {sql,state,act}=setup(t);
  const [{id}] = act('a','ask',{recipientId:'b'}).exchange[date].requests;
  act('b','decline',{id,reason:'Prior commitment'});
  const data=readRoster(sql), old='2020-01-06';
  const [request]=data.exchange.requests;
  request.date=old;
  data.exchange.requests.push({...request,id:'expired',status:'pending'});
  writeRoster(sql,data);
  for (const actor of ['a','b']) {
    const snapshot=state(actor);
    assert.deepEqual(snapshot.exchange[old].requests.map(r=>[r.status,r.reason]),
      [['declined','Prior commitment'],['expired',undefined]]);
    assert.equal(snapshot.waDuties[old],undefined);
    assert.equal(snapshot.data.days?.[old],undefined);
  }
  for (const actor of ['admin','c']) assert.equal(state(actor).exchange[old],undefined);
  const review = day => exchangeView(data,[{id:'b',...user('b')}],user('b'),undefined,Date.now(),undefined,sql,day);
  assert.deepEqual(review(date),{});
  assert.equal(review(old)[old].requests[0].reason,'Prior commitment');
});

test('Personal duties use the verified assigning name at the published decision, never a later publisher or draft',t=>{
  const {sql,state,save}=setup(t);
  sql.exec('INSERT INTO contact_profiles VALUES (?,?)','operator',
    JSON.stringify({directoryName:'Original operator',email:user('admin').email}));
  const data=readRoster(sql), day=data.days[date];
  day.assignments=display(day).map(({id})=>({demandId:id,staffId:'b',origin:'manual'}));
  save('admin',data);
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.directoryName','New publisher') WHERE staff='operator'");
  const rows=display(day);
  save('admin',{...data,visibility:{[date]:true},published:{[date]:rows},
    archive:[{id:crypto.randomUUID(),date,rows,at:new Date().toISOString()}]});
  const snapshot=state('b').waDuties[date];
  assert.deepEqual(snapshot.periods.map(r=>r.assignedBy),['Original operator','Original operator']);
  for (const row of snapshot.periods) {
    assert.match(row.decision,/Manual override by Original operator/);
  }
  assert.match(snapshot.publicationAction,/Published by admin/);
  const next=readRoster(sql);
  next.days[date].assignments[0].staffId='c';
  save('admin',next);
  assert.deepEqual(state('b').waDuties[date],snapshot);
  assert.equal(state('c').waDuties[date],undefined);
  assert.doesNotMatch(JSON.stringify(snapshot),/@|Private reason|New publisher/);
});

test('An earlier decline remains private when the sender account cannot be verified',t=>{
  const {sql,act,state}=setup(t);
  const [{id}]=act('a','ask',{recipientId:'b'}).exchange[date].requests;
  act('b','decline',{id,reason:'Restricted response'});
  const data=readRoster(sql);
  delete data.exchange.requests[0].fromEmail;
  writeRoster(sql,data);
  assert.equal(state('b').exchange[date].requests[0].reason,'Restricted response');
  assert.doesNotMatch(JSON.stringify(state('a')),/Restricted response/);
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff='b'",user('new').email);
  assert.equal(state('new').exchange[date],undefined);
});

test('Earlier requests with no account snapshots cannot be claimed or dispatched',async t=>{
  const {sql,act,state,send}=setup(t);
  const [{id}]=act('a','ask',{recipientId:'b'}).exchange[date].requests;
  const data=readRoster(sql);
  const [request]=data.exchange.requests;
  delete request.fromEmail;
  delete request.toEmail;
  delete request.bindings;
  writeRoster(sql,data);
  assert.equal(state('admin').exchange[date].requests[0].status,'expired');
  assert.equal(state('admin').data.days[date].peerReservations,undefined);
  assert.equal(state('b').exchange[date],undefined);
  sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff='b'",user('new').email);
  assert.equal(state('new').exchange[date],undefined);
  for (const action of ['accept','decline'])
    assert.throws(()=>act('new',action,{id,reason:'Unverified'}),/expired/);
  assert.throws(()=>act('a','withdraw',{id}),/expired/);
  assert.deepEqual(await send(),[]);
});

test('Combined SMC cover keeps its group label and acknowledgement bound to the current visible publication',async t=>{
  const {sql,state,save}=setup(t);
  const data=readRoster(sql), day=data.days[date];
  day.lessons[0].groupOnly=true;
  day.lessons.push({id:'base',periods:'2',subject:'English',className:'3B',teachers:['b']});
  day.assignments=[{demandId:display(day)[0].id,staffId:'b',origin:'smc',charge:0,overrideReason:'Supervise together'}];
  const rows=display(day);
  const publication=crypto.randomUUID();
  save('admin',{...data,visibility:{[date]:true},published:{[date]:rows},
    archive:[{id:publication,date,rows,at:new Date().toISOString()}]});
  const duty=()=>state('b').waDuties[date];
  const [{decision}]=duty().periods;
  assert.match(decision,/Combined lesson by admin .*Supervise together/);
  assert.deepEqual(duty().periods,[{period:2,className:'TG 1T',subject:'EL',venue:'',combined:true,decision}]);
  assert.equal(duty().acknowledged,false);
  const ack=(id,target=publication)=>whatsapp({sql,suite:{role:()=>user(id).role}},user(id),
    {expectedActor:user(id).email,date,publication:target,operation:'ack'},()=>assert.fail('unexpected send'));
  await assert.rejects(ack('c'),/Refresh/);
  await assert.rejects(ack('b',crypto.randomUUID()),/Refresh/);
  const receipt=await ack('b');
  assert.equal(receipt.publication,publication);
  assert.equal(duty().acknowledged,true);
  assert.ok(Number.isSafeInteger(receipt.acknowledgedAt));
  assert.equal(duty().acknowledgedAt,receipt.acknowledgedAt);
  assert.equal((await ack('b')).acknowledgedAt,receipt.acknowledgedAt);
  save('admin',{...readRoster(sql),visibility:{[date]:false}});
  assert.equal(duty(),undefined);
  await assert.rejects(ack('b'),/Refresh/);
});

test('Teacher instructions and cancellation rights do not follow a changed login, including hidden publications', t=>{
  const {state,act,sql,save}=setup(t);
  const change=(staff,id)=>sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff=?",user(id).email,staff);
  const note='Use only the original class worksheet';
  act('a','instruct',{text:note});
  assert.equal(state('a').exchange[date].blocks[0].instruction,note);
  assert.doesNotMatch(JSON.stringify(readRoster(sql).exchange.notes),/@/);
  change('a','replacement');
  assert.doesNotMatch(JSON.stringify(state('replacement').exchange),/original class worksheet/);
  assert.throws(()=>act('replacement','instruct',{text:'Overwrite'}),/Refresh/);
  change('a','a');
  const data=readRoster(sql), day=data.days[date];
  day.assignments=display(day).map(row=>({demandId:row.id,staffId:'b',origin:'manual'}));
  const rows=display(day);
  save('admin',{...data,visibility:{[date]:true},published:{[date]:rows},
    archive:[{date,rows,id:crypto.randomUUID(),at:new Date().toISOString()}]});
  assert.equal(state('b').waDuties[date].periods[0].instruction,'A · '+note);
  assert.equal(state('a').timetableAbsences.length,1);

  change('b','newcover');
  act('a','instruct',{text:'Only the original cover should see this'});
  assert.equal(state('newcover').waDuties[date],undefined);
  assert.equal(sql.exec("SELECT 1 FROM wa_jobs WHERE payload LIKE '%Only the original cover%'").length,0);

  change('a','replacement');
  const verify=()=>{
    assert.deepEqual(state('replacement').timetableAbsences,[]);
    assert.doesNotMatch(JSON.stringify(state('replacement')),/Only the original cover/);
    assert.throws(()=>act('replacement','instruct',{text:'Overwrite'}),/Refresh/);
    assert.throws(()=>save('replacement',{releaseAbsence:{date,id:'one',periods:[2],confirmed:true}}),{status:403});
  };
  verify();
  save('admin',{...readRoster(sql),visibility:{[date]:false}});
  verify();
  change('a','a');
  assert.equal(state('a').exchange[date].blocks[0].instruction,'Only the original cover should see this');
  assert.equal(state('a').timetableAbsences.length,1);
});

test('Every hidden publication uses its own account even when staff cannot load the archive', t=>{
  const {state,sql,save}=setup(t);
  const next='2098-01-07';
  const change=id=>sql.exec("UPDATE contact_profiles SET data=json_set(data,'$.email',?) WHERE staff='a'",user(id).email);
  const publish=target=>{
    const data=readRoster(sql);
    if (target!==date) data.days[target]={...structuredClone(data.days[date]),date:target};
    const rows=display(data.days[target]);
    save('admin',{...data,visibility:{...data.visibility,[target]:false},
      published:{...data.published,[target]:rows},
      archive:[...(data.archive || []),{date:target,rows,id:crypto.randomUUID(),at:new Date().toISOString()}]});
  };
  const check=(id,expected)=>{
    const result=state(id);
    assert.equal(result.data.archive,undefined);
    assert.deepEqual(result.timetableAbsences.map(day=>day.date),expected);
    assert.deepEqual(Object.keys(result.exchange),expected);
  };
  publish(date);
  change('newteacher');
  publish(next);
  check('newteacher',[next]);
  change('a');
  check('a',[date]);
  change('other');
  check('other',[]);
});
for (const closed of ['started','manualNoCover','manualBlank']) test('Only the open part of a lesson can be requested after '+closed,t=>{
  const {sql,state,act,block}=setup(t);
  act('a','instruct',{text:'Read the story'});
  const data=readRoster(sql), day=data.days[date];
  const [first,last]=display(day);
  day[closed]=closed==='started' ? '2' : [first.id];
  writeRoster(sql,data);
  const lessons=()=>state('a').exchange[date].blocks;
  const available=lessons().find(b=>b.choices.length);
  assert.match(available?.label ?? '',/^P3 ·/);
  assert.equal(lessons().find(b=>b.id===block.id).instruction,'Read the story');
  assert.throws(()=>act('a','instruct',{id:available.id,text:'Do not split notes'}));
  assert.throws(()=>act('a','ask',{recipientId:'b'}));
  const [request]=act('a','ask',{id:available.id,recipientId:'b'}).exchange[date].requests;
  assert.equal(request.status,'pending');
  assert.equal(request.reliefCharge,1);
  assert.deepEqual(readRoster(sql).days[date].peerReservations[0].periods,[3]);
  assert.equal(lessons().some(b=>b.choices.length),false);
  if(closed!=='started'){
    const reopened=readRoster(sql);
    reopened.days[date][closed]=[];
    writeRoster(sql,reopened);
    assert.match(lessons().find(b=>b.choices.length)?.label ?? '',/^P2 ·/);
  }
  act('b','accept',{id:request.id});
  const saved=readRoster(sql);
  assert.equal(state('b').exchange[date].requests[0].status,'accepted');
  assert.deepEqual(saved.days[date].assignments.map(a=>a.demandId),[last.id]);
  for(const row of [first,last]) assert.equal(instructions(saved,date,row)[0].text,'Read the story');
});

test('A stale offer for only one period cannot be submitted once the whole lesson reopens',t=>{
  const {sql,state,act}=setup(t);
  const data=readRoster(sql), day=data.days[date];
  day.manualBlank=[display(day)[0].id];
  writeRoster(sql,data);
  const part=state('a').exchange[date].blocks.find(b=>b.choices.length);
  assert.match(part?.label ?? '',/^P3 ·/);
  day.manualBlank=[];
  writeRoster(sql,data);
  assert.throws(()=>act('a','ask',{id:part.id,recipientId:'b'}));
});
for (const [next,cap] of [['3-4'],['4-5'],['4-5',13],['4-5',14]])
test('Post cutoff competing requests for P'+next+' with weekly cap '+(cap ?? 'none'),t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse(date+'T06:01:00+08:00')});
  const {sql,state,save,act}=setup(t);
  const data=readRoster(sql);
  data.days[date].lessons.push({id:'other',teachers:['c'],subject:'EL',periods:next,className:'1C'});
  data.days[date].absences.push({id:'two',staff:'c',periods:next});
  save('admin',data);
  if (cap) cappedPeer(sql,cap);
  const ask=who=>act(who,'ask',{id:state(who).exchange[date].blocks[0].id,recipientId:'b'});
  ask('a');
  ask('c');
  const saved=()=>readRoster(sql).exchange.requests;
  const [first,second]=saved();
  assert.deepEqual(saved().map(r=>r.status),['pending','pending']);
  act('b','accept',{id:first.id});
  const conflicting=next==='3-4' || cap===13;
  assert.equal(saved()[1].status,conflicting?'expired':'pending');
  save('admin',{releaseAbsence:{date,id:'one',periods:[2,3],confirmed:true}});
  const accept=()=>act('b','accept',{id:second.id});
  if (conflicting) {
    assert.throws(accept,/expired/);
    assert.equal(saved()[1].status,'expired');
    assert.equal(readRoster(sql).days[date].assignments.length,0);
  } else {
    accept();
    assert.equal(saved()[1].status,'accepted');
  }
});
for (const p of [3,4]) test('The volunteer returns after an absence at P'+p,t=>{
  const {sql,state,save,act}=setup(t);
  act('a','ask',{recipientId:'b'});
  const [request]=readRoster(sql).exchange.requests;
  const data=state('admin').data;
  data.days[date].absences.push({id:'volunteer',staff:'b',periods:String(p)});
  save('admin',data);
  save('admin',{releaseAbsence:{date,id:'volunteer',periods:[p],confirmed:true}});
  const status=readRoster(sql).exchange.requests[0].status;
  assert.equal(status,p===3?'expired':'pending');
  const accept=()=>act('b','accept',{id:request.id});
  if (p===3) assert.throws(accept,/expired/);
  else accept();
});
function replacement(t) {
  const {sql,act,state}=setup(t);
  const [request]=act('a','ask',{recipientId:'b'}).exchange[date].requests;
  act('b','accept',{id:request.id});
  const read=()=>readRoster(sql);
  const saved=read();
  const [first,second]=saved.days[date].assignments;
  const c={date,id:crypto.randomUUID(),action:'replacePeer',staffId:'c',demandId:first.demandId};
  const actor=user('admin'),now=Date.now(),revision=state('admin').revision;
  const review=()=>reviewPeerCell(sql,actor,c,now);
  const body={expectedRole:'admin',data:{manualCell:c},revision};
  function commit(stamp,rev=revision) {
    sql.exec('BEGIN');
    try {
      const result=manualCommit(sql,actor,body,rev,now,choice=>assert.equal(choice.review,stamp));
      sql.exec('COMMIT');
      return result;
    } catch (error) {
      sql.exec('ROLLBACK');
      throw error;
    }
  }
  return {read,saved,first,second,c,revision,sql,state,review,commit};
}

test('A reviewed peer change transfers one R, retains consent and remaining periods, and replays once',t=>{
  const {sql,read,saved,first,second,review,commit,state,revision}=replacement(t);
  const before=saved.exchange.requests[0];
  const queued=()=>sql.exec('SELECT count(*) AS n FROM wa_jobs')[0].n;
  const count=queued();
  const {stamp,details}=review();
  assert.deepEqual(details.retainedPeriods,[3]);
  assert.deepEqual(details.balances.map(p=>[p.staffId,p.before,p.after]),[['b',2,3],['c',4,3]]);
  assert.doesNotMatch(JSON.stringify(details),/Private reason|@gsps/);
  assert.deepEqual(read(),saved);
  const result=commit(stamp);
  const {manualReceipt:receipt}=result;
  assert.equal(result.refreshPeers,true);
  assert.deepEqual(receipt.before,first);
  assert.equal(receipt.after.origin,'smc');
  assert.equal(receipt.after.staffId,'c');
  assert.equal(receipt.agreement.id,before.id);
  assert.match(receipt.event.heading,/Replaced peer cover by admin/);
  assert.doesNotMatch(JSON.stringify(receipt),/Private reason|@gsps/);
  const after=read();
  const request=after.exchange.requests[0];
  for (const k of ['id','at','decidedAt','from','to','rows','bindings','acceptedWork'])
    assert.deepEqual(request[k],before[k]);
  assert.equal(request.status,'replaced');
  assert.deepEqual(request.retainedRows,[second.demandId]);
  assert.deepEqual(after.days[date].assignments,[second,receipt.after]);
  for (const id of ['a','b','admin']) assert.deepEqual(state(id).exchange[date].requests[0].retainedPeriods,[3]);
  assert.deepEqual(after.published,saved.published);
  assert.deepEqual(after.archive,saved.archive);
  const replay=commit(undefined,revision+1);
  assert.equal(replay.replay,true);
  assert.deepEqual(replay.manualReceipt,receipt);
  assert.deepEqual(read(),after);
  assert.equal(queued(),count);
});

test('An old peer preview cannot merge through another officer’s decision',t=>{
  const {review,commit,revision,saved,read}=replacement(t);
  const {stamp}=review();
  assert.throws(()=>commit(stamp,revision+1),/Roster changed/);
  assert.deepEqual(read(),saved);
});

test('A failed peer replacement receipt rolls back the agreement, assignment and allocation event',t=>{
  const {review,commit,saved,read,sql}=replacement(t);
  const {stamp}=review();
  sql.exec('CREATE TABLE IF NOT EXISTS roster_manual_receipts(id TEXT PRIMARY KEY,revision INTEGER UNIQUE,date TEXT,demand TEXT,actor TEXT,command TEXT,receipt TEXT)');
  sql.exec("CREATE TRIGGER fail_receipt BEFORE INSERT ON roster_manual_receipts BEGIN SELECT RAISE(ABORT,'Synthetic failure'); END");
  const edits=()=>Array.from(sql.exec('SELECT * FROM roster_edits'));
  const previous=edits();
  assert.throws(()=>commit(stamp),/Synthetic failure/);
  assert.deepEqual(read(),saved);
  assert.deepEqual(edits(),previous);
  sql.exec('DROP TRIGGER fail_receipt');
  assert.equal(commit(stamp).manualReceipt.action,'reassign');
});

for (const [reason,edit] of [
  ['reused absence',(r,d)=>d.absences[0].id='new'],
  ['different team',(r,d)=>d.lessons[0].teachers.push('c')],
  ['unverified date',(r,d)=>d.verified=false],
  ['missing period',r=>r.rows.pop()],
  ['missing decision',r=>delete r.decidedAt],
  ['late acceptance',r=>r.expiresAt=Date.parse(r.decidedAt)],
  ['changed account',r=>r.toEmail=user('other').email],
  ['unaccepted request',r=>r.status='declined'],
  ['duplicated request',(r,d,rows)=>rows.push({...r})],
]) test('No peer replacement after '+reason,t=>{
  const {review,sql,saved,read}=replacement(t);
  const {requests}=saved.exchange;
  edit(requests[0],saved.days[date],requests);
  writeRoster(sql,saved);
  const before=read();
  assert.throws(review,/agreement|pending|teacher|booked/);
  assert.deepEqual(read(),before);
});
