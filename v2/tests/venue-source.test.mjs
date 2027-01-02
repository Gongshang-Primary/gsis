import { reviewedAction } from '../tests/fixtures/deploy.mjs';
import { timetableRows } from '../public/venue-time.js';
import { clock, periodRange } from '../public/lord-schedule.js';
import { emptyDay } from '../public/suite-roster-policy.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { register, cancelTimetableConflicts } from '../server/venue-source.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { preferences } from '../server/wa-settings.mjs';
const admin = {role:'admin',email:'admin@gsps.edu.sg'};
const staff = {role:'user',email:'ordinary@gsps.edu.sg'};
const owner = {role:'power',email:'owner@gsps.edu.sg'};
const date = '2027-01-05';
const lab = {id:crypto.randomUUID(),unit:'B1-01',name:'Laboratory',short:'Lab',capacity:'40'};
const hall = {id:crypto.randomUUID(),unit:'J1-ISH1',name:'Indoor Hall'};
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = {exec(query,...args) {
    const rows = db.prepare(query).all(...args);
    rows.toArray = () => rows.slice();
    return rows;
  }};
  const suite = new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const publish = venues => sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({venues}));
  const state = (user=admin) => suite.run('venues','state',user);
  const save = (user,{revision,data}) => suite.run('venues','save',user,{revision,data,expectedActor:user.email});
  const roster = (lessons, replacement=false) => writeRoster(sql,{days:{[date]:{date, lessons, ...(replacement && {staplerDate:date})}}});
  publish([lab,hall]);
  return {sql,suite,publish,state,save,roster};
}
function request(room,status='Confirmed') {
  return {id:crypto.randomUUID(),kind:'Booking',room,date,from:'08:00',to:'09:00',owner:staff.email,status,size:2,purpose:'Test'};
}

test('Latest publication supplies closed rooms automatically, keeps rules, closes removed rooms, rejects stale saves',t=>{
  const {state,publish,save,sql} = fixture(t);
  const initial = state();
  assert.deepEqual(initial.deployedIds,[lab.id,hall.id]);
  assert.deepEqual(initial.data.rooms.map(r => r.enabled),[false,false]);
  assert.equal(initial.data.rooms[0].capacity,40);
  assert.equal(sql.exec("SELECT * FROM suite_documents WHERE module='venues'").length,0);
  initial.data.rooms[0].enabled = true;
  initial.data.rooms[1].enabled = true;
  save(admin,initial);
  const stale = state();
  publish([{...lab,name:'Science room'}]);
  assert.throws(()=>save(admin,stale),/register|Deploy/);
  const current = state();
  assert.equal(current.data.rooms[0].name,'Science room');
  assert.equal(current.data.rooms[0].enabled,true);
  assert.equal(current.data.rooms[1].enabled,false);
  current.data.rooms[1].enabled = true;
  assert.throws(()=>save(admin,current),/Deploy/);
});

test('Restoring a retired Deploy room keeps its cancelled history separate and other bookings available',t=>{
  const {state,save,publish}=fixture(t);
  const setup=state();
  for (const r of setup.data.rooms) r.enabled=true;
  save(admin,setup);
  const draft=state(staff);
  draft.data.bookings.push(request(lab.id));
  save(staff,draft);
  const cancelled=state(staff);
  cancelled.data.bookings[0].status='Cancelled';
  save(staff,cancelled);
  publish([hall]);
  const remove=state();
  remove.data.rooms=remove.data.rooms.filter(r=>r.id!==lab.id);
  assert.throws(()=>save(admin,remove),/Deploy/);
  save(admin,state());
  const history=state().data.bookings[0];
  assert.equal(history.roomLabel,'B1-01 · Laboratory');

  const restored={...lab,name:'Science room'};
  publish([hall,restored]);
  const another=state(staff);
  another.data.bookings.push(request(hall.id));
  save(staff,another);
  const reopen=state();
  assert.equal(reopen.data.rooms.find(r=>r.id===lab.id).enabled,false);
  reopen.data.rooms.find(r=>r.id===lab.id).enabled=true;
  save(admin,reopen);
  const fresh=state(staff);
  fresh.data.bookings.push(request(lab.id));
  save(staff,fresh);
  const current=state();
  assert.deepEqual(current.data.bookings[0],history);
  assert.equal(current.data.bookings[2].roomLabel,undefined);
  for (const change of [{roomLabel:'Rewritten'}, {status:'Confirmed'}, {room:hall.id}]) {
    const tampered=state();
    Object.assign(tampered.data.bookings[0],change);
    assert.throws(()=>save(admin,tampered),/reused/);
  }
  publish([hall,{...restored,id:crypto.randomUUID()}]);
  assert.deepEqual(state().data.bookings[0],history);
  publish([hall]);
  save(admin,state());
  assert.deepEqual(state().data.bookings[0],history);
});

test('A matching unit cannot transfer an existing policy, link or reservation to another physical room',()=>{
  const id = crypto.randomUUID();
  const data = register({rooms:[{...lab,id,unit:' b1-01 ',enabled:true},{...hall,link:id}],bookings:[request(id)]},[lab,hall]);
  assert.equal(data.rooms.length,3);
  assert.equal(data.rooms[0].enabled,false);
  assert.equal(data.rooms[1].link,id);
  assert.equal(data.rooms[2].id,id);
  assert.equal(data.rooms[2].enabled,false);
  assert.equal(data.bookings[0].room,id);
});

test('School users see anonymous timetable slots and a save checks the latest applied day',t=>{
  const {suite,state,save,roster} = fixture(t);
  assert.equal(suite.role('venues',staff.email),'user');
  assert.equal(suite.role('venues','outsider@example.test'),null);
  const initial = state();
  initial.data.rooms[0].enabled = true;
  save(admin,initial);
  const attempt = state(staff);
  attempt.data.bookings.push(request(lab.id));
  const lesson = {venue:'Lab',periods:'2-3',subject:'Private',teachers:['Hidden'],className:'Secret class'};
  roster([lesson,lesson]);
  assert.throws(()=>save(staff,attempt),/Roster/);
  const current = state(staff);
  assert.equal(timetableRows(current.occupancy,date).length,1);
  assert.deepEqual(timetableRows(current.occupancy,date).map(r=>[r.room,r.from,r.to]),[[lab.id,'08:00','09:00']]);
  assert.equal(timetableRows(current.occupancy,date)[0].timetableSource,'baseline');
  assert.doesNotMatch(JSON.stringify(current),/Hidden|Private|Secret class/);
  roster([{...lesson,suspended:true},{...lesson,venue:'ISH-1A'}],true);
  const saved = save(staff,attempt);
  assert.equal(timetableRows(saved.occupancy,date)[0].room,hall.id);
  assert.equal(timetableRows(saved.occupancy,date)[0].timetableSource,'suspended');
  assert.doesNotMatch(JSON.stringify(saved),/Hidden|Private|Secret class/);
  assert.equal(saved.data.bookings.length,1);
  assert.equal(state().data.bookings[0].status,'Confirmed');
});

test('Only a current Power User assigned to the room sees the requester. Approval rechecks linked occupancy',t=>{
  const {sql,state,save,roster} = fixture(t);
  const initial = state();
  Object.assign(initial.data.rooms[0],{enabled:true,special:true,restricted:true,owners:[owner.email],link:hall.id});
  assert.throws(()=>save(admin,initial),/Power/);
  sql.exec("INSERT INTO module_members VALUES('venues',?,'power')",owner.email);
  save(admin,initial);
  const draft = state(staff);
  assert.doesNotMatch(JSON.stringify(draft),/owner@/);
  draft.data.bookings.push(request(lab.id,'Pending'));
  save(staff,draft);
  const approval = state(owner);
  assert.equal(approval.data.bookings[0].owner,staff.email);
  approval.data.bookings[0].status = 'Confirmed';
  roster([{periods:'2',venue:'Indoor Hall'}]);
  assert.throws(()=>save(owner,approval),/Roster/);
  sql.exec("DELETE FROM module_members WHERE module='venues' AND email=?",owner.email);
  assert.throws(()=>save(owner,approval),/Access changed/);
});

for (const policy of ['special','approval','notify']) test('Revoking the last owner closes the room even after role restoration for '+policy,t=>{
  const {suite,state,save} = fixture(t);
  function role(operation) {
    const revision = state().access.revision;
    return suite.run('venues','members',admin,{expectedActor:admin.email,revision,operation,role:'power',emails:owner.email});
  }
  role('add');
  const draft = state();
  Object.assign(draft.data.rooms[0],{enabled:true,special:policy==='special',owners:[owner.email],restricted:policy!=='notify'});
  save(admin,draft);
  role('remove');
  role('add');
  const after = state();
  assert.equal(after.revision,2);
  assert.deepEqual(after.data.rooms[0].owners,[]);
  assert.equal(after.data.rooms[0].enabled,false);
});

test('A missing historical owner still blocks booking after a different room is saved',t=>{
  const {sql,state,save}=fixture(t);
  const stored=state().data;
  const first=stored.rooms[0];
  Object.assign(first,{enabled:true,restricted:false,owners:[owner.email]});
  sql.exec("INSERT INTO suite_documents VALUES('venues',1,?)",JSON.stringify(stored));
  const draft=state();
  assert.equal(draft.data.rooms[0].enabled,false);
  draft.data.rooms[1].notes='Use the side door';
  const saved=save(admin,draft);
  assert.equal(saved.data.rooms[0].enabled,false);
  const [row]=sql.exec("SELECT data FROM suite_documents WHERE module='venues'");
  const {rooms}=JSON.parse(row.data);
  assert.deepEqual(rooms[0],first);
  assert.equal(rooms[1].notes,'Use the side door');
  const booking=state(staff);
  assert.equal(booking.data.rooms[0].enabled,false);
  booking.data.bookings.push(request(first.id));
  assert.throws(()=>save(staff,booking),/current approver/);
});

for (const restricted of [true,false]) test('Restoring a historical owner invalidates an old admin room list, restricted '+restricted,t=>{
  const {sql,suite,state,save}=fixture(t);
  const stored=state().data;
  const first=stored.rooms[0];
  Object.assign(first,{enabled:true,restricted,owners:[owner.email]});
  sql.exec("INSERT INTO suite_documents VALUES('venues',1,?)",JSON.stringify(stored));
  const stale=state();
  assert.equal(stale.data.rooms[0].enabled,false);
  suite.run('venues','members',admin,{expectedActor:admin.email,revision:stale.access.revision,
    operation:'add',role:'power',emails:owner.email});
  stale.data.rooms[1].notes='Use the side door';
  assert.throws(()=>save(admin,stale),/Refresh/);
  const fresh=state();
  assert.equal(fresh.revision,2);
  assert.equal(fresh.data.rooms[0].enabled,true);
  assert.deepEqual(fresh.data.rooms[1],stored.rooms[1]);
  const hold=state(staff);
  hold.data.bookings.push(request(first.id,restricted?'Pending':'Confirmed'));
  save(staff,hold);
});

test('A busy term stays compact and only the requested dates are expanded',t=>{
  const {sql,publish,state} = fixture(t);
  const rooms = Array.from({length:60},(_,i)=>({id:crypto.randomUUID(),unit:'R'+i,name:'Room '+i}));
  publish(rooms);
  const lessons = rooms.map(r=>({venue:r.unit,periods:'0,2,4,6,8,10,12,14,16,18'}));
  const days = {};
  for (let i=0;i<200;i++) {
    const date = new Date(Date.UTC(2027,0,i+1)).toISOString().slice(0,10);
    days[date] = {date,lessons};
  }
  writeRoster(sql,{days});
  const result = state(staff);
  const bytes = JSON.stringify(result.occupancy).length;
  assert.ok(bytes < 200000);
  assert.equal(timetableRows(result.occupancy,date).length,1800);
  assert.equal(timetableRows(result.occupancy,'2028-01-01').length,0);
});

test('Calendar editors and proposers receive only published venue labels and retain multiple rooms',t=>{
  const {suite,sql}=fixture(t);
  const state=user=>suite.run('calendar','state',user);
  suite.run('calendar','members',admin,{
    expectedActor:admin.email,revision:state(admin).access.revision,operation:'add',role:'power',emails:owner.email,
  });
  sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({
    venues:[{...lab,name:'New laboratory',internal:'Private room detail'},hall],
    ip:{venues:{[lab.id]:{groups:['Private group']}}},teachers:['Private teacher'],
  }));
  sql.exec("INSERT INTO suite_documents VALUES('calendar',1,?)",JSON.stringify({
    years:{2027:{lanes:['Day'],terms:[],events:[],dayNotes:{[date]:'Private draft'}}},
  }));
  for(const actor of [admin,owner,staff]){
    const snapshot=state(actor);
    assert.deepEqual(snapshot.venues,[
      {id:lab.id,unit:lab.unit,name:'New laboratory',short:lab.short},
      {id:hall.id,unit:hall.unit,name:hall.name,short:undefined},
    ]);
    assert.equal(snapshot.plan,undefined);
    assert.doesNotMatch(JSON.stringify(snapshot),/Private room detail|Private group|Private teacher/);
  }
  assert.deepEqual(state(staff).data.years,{});
  const save=(user,eventRequest)=>suite.run('calendar','save',user,{
    expectedActor:user.email,revision:state(user).revision,data:{eventRequest},
  });
  const venue=lab.unit+'; '+hall.unit;
  const proposal=save(staff,{
    action:'submit',start:date,end:date,from:'',to:'',title:'Joint session',lane:'Day',venue,
  });
  assert.deepEqual(proposal.data.years,{});
  const accepted=save(owner,{action:'accept',id:proposal.data.requests[0].id});
  assert.equal(accepted.data.years[2027].events[0].venue,venue);
  assert.deepEqual(state(staff).data.years,{});
  sql.exec('INSERT INTO publications VALUES(?)','{}');
  assert.deepEqual(state(staff).venues,[]);
});

for (const change of ['booking room link', 'timetable room link', 'timetable buffer']) {
  test('An existing booking cannot gain a Roster conflict through a changed ' + change, t => {
    const {state,save,roster} = fixture(t);
    const initial = state();
    for (const r of initial.data.rooms) r.enabled = true;
    if (change === 'timetable buffer') initial.data.rooms[0].link = hall.id;
    save(admin,initial);
    const draft = state(staff);
    draft.data.bookings.push(request(lab.id));
    save(staff,draft);
    roster([{venue:'ISH-1A',periods:change === 'timetable buffer' ? '4' : '2-3'}],true);
    const next = state();
    const [a,b] = next.data.rooms;
    if (change === 'booking room link') a.link = b.id;
    else if (change === 'timetable room link') b.link = a.id;
    else b.buffer = 30;
    assert.throws(() => save(admin,next), /Roster timetable/);
    const clean = state();
    clean.data.rooms[1].notes = 'Use side door';
    save(admin,clean);
    assert.equal(state().data.bookings[0].status,'Confirmed');
  });
}

test('A later timetable clash does not prevent reducing a room buffer or unlinking the room', t => {
  const {state,save,roster} = fixture(t);
  const setup = state();
  Object.assign(setup.data.rooms[0], {enabled:true, buffer:60, link:hall.id});
  save(admin,setup);
  const draft = state(staff);
  draft.data.bookings.push(request(lab.id));
  save(staff,draft);
  roster([{venue:'ISH-1A', periods:'2-3'}]);
  const reduced = state();
  reduced.data.rooms[0].buffer = 30;
  save(admin,reduced);
  const unlinked = state();
  delete unlinked.data.rooms[0].link;
  save(admin,unlinked);
  assert.equal(state().data.bookings[0].status,'Confirmed');
});

for (const applied of [false, true]) {
  test((applied ? 'Applied STAPLER' : 'Baseline') + ' protects turnaround after the last bookable period', t => {
    const {state,save,roster} = fixture(t);
    const settings = state();
    Object.assign(settings.data.rooms[0],{enabled:true,buffer:30});
    save(admin,settings);
    const draft = state(staff);
    const booking = {...request(lab.id),from:'17:30',to:'18:00'};
    draft.data.bookings.push(booking);
    roster([{venue:'Lab',periods:'22-23',teachers:['Private teacher'],subject:'Private subject'},
      {venue:'Indoor Hall',periods:'22'}],applied);
    assert.throws(()=>save(staff,draft), /Roster timetable/);
    const current = state(staff);
    assert.deepEqual(timetableRows(current.occupancy,date).map(r=>[r.room,r.from,r.to]),
      [[lab.id,'18:00','18:30']]);
    assert.equal(periodRange(timetableRows(current.occupancy,date)[0]),'P22 (18:00 to 18:30)');
    assert.doesNotMatch(JSON.stringify(current),/Private teacher|Private subject/);
    roster([{venue:'Lab',periods:'22',suspended:true},{venue:'Lab',periods:'23'}],applied);
    Object.assign(booking,{from:'18:00',to:'18:30'});
    assert.throws(()=>save(staff,draft), /whole periods/);
    Object.assign(booking,{from:'17:30',to:'18:00'});
    assert.equal(save(staff,draft).data.bookings[0].status,'Confirmed');
  });
}

test('Changing a shared room buffer checks the new cutoff against late lessons on either side', t => {
  const {state,save,roster} = fixture(t);
  const settings = state();
  settings.data.rooms[0].enabled = true;
  settings.data.rooms[1].link = lab.id;
  save(admin,settings);
  const draft = state(staff);
  draft.data.bookings.push({...request(lab.id),from:'17:30',to:'18:00'});
  save(staff,draft);
  roster([{venue:'Indoor Hall',periods:'27-28'}],true);
  const update = state();
  assert.deepEqual(timetableRows(update.occupancy,date),[]);
  update.data.rooms[0].buffer = 151;
  assert.throws(()=>save(admin,update), /Roster timetable/);
  update.data.rooms[0].buffer = 0;
  update.data.rooms[1].buffer = 180;
  assert.throws(()=>save(admin,update), /Roster timetable/);
  update.data.rooms[1].buffer = 150;
  assert.deepEqual(timetableRows(save(admin,update).occupancy,date),[]);
  roster([{venue:'Indoor Hall',periods:'28'}],true);
  const boundary = state();
  boundary.data.rooms[1].buffer = 180;
  assert.deepEqual(timetableRows(save(admin,boundary).occupancy,date),[]);
});

for (const applied of [false,true]) for (const field of ['unit','name','short']) {
  test('A renamed '+field+' keeps '+(applied?'applied STAPLER':'baseline')+' occupancy by room ID',t=>{
    const {sql,state,save,roster}=fixture(t);
    const plan=crypto.randomUUID();
    const publish=venues=>sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({id:plan,venues}));
    publish([lab,hall]);
    const initial=state();
    initial.data.rooms[0].enabled=true;
    save(admin,initial);
    roster([{venue:lab[field],periods:'2-3'}],applied);
    const updated={...lab,[field]:'Revised'};
    publish([updated,hall]);
    publish([updated,hall]);
    const staffView=state(staff);
    assert.deepEqual(timetableRows(staffView.occupancy,date).map(r=>r.room),[lab.id]);
    assert.equal(staffView.venues[0][field],'Revised');
    staffView.data.bookings.push(request(lab.id));
    assert.throws(()=>save(staff,staffView),/Roster timetable/);
    // Current labels win, even when another room now uses an old label.
    publish([updated,{...hall,[field]:lab[field]}]);
    assert.deepEqual(timetableRows(state(staff).occupancy,date).map(r=>r.room),[hall.id]);
  });
}

test('Unmatched Roster rooms never bridge plans or room IDs and history stays bounded',t=>{
  const {sql,state,roster}=fixture(t);
  const plan=crypto.randomUUID();
  const publish=(id,room)=>sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({id,venues:[room]}));
  const rows=()=>timetableRows(state(staff).occupancy,date);
  roster([{venue:'Original',periods:'2-3'}]);
  publish(crypto.randomUUID(),{...lab,unit:'Original'});
  publish(plan,{...lab,id:crypto.randomUUID(),unit:'Original'});
  publish(plan,lab);
  assert.deepEqual(rows(),[]);
  publish(plan,{...lab,unit:'Original'});
  for(let i=0;i<8;i++) publish(plan,lab);
  assert.equal(rows().length,1);
  publish(plan,lab);
  assert.deepEqual(rows(),[]);
});

test('Venue availability reads recent labels only on demand and never exposes them',t=>{
  const {sql,state,roster}=fixture(t);
  const id=crypto.randomUUID();
  for (const unit of ['Former unit',lab.unit])
    sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({id,venues:[{...lab,unit}],private:'Private plan text'}));
  const exec=sql.exec, reads=[];
  sql.exec=(query,...args)=>{
    const rows=exec(query,...args);
    if (/FROM publications/i.test(query)) {
      reads.push(query);
      assert.doesNotMatch(JSON.stringify(rows),/Private plan text/);
    }
    return rows;
  };
  roster([{venue:lab.unit,periods:'2'}]);
  assert.equal(timetableRows(state(staff).occupancy,date).length,1);
  assert.equal(reads.length,1);
  reads.length=0;
  roster([{venue:'Former unit',periods:'2'},{venue:'Former unit',periods:'3'},{venue:'Unknown venue',periods:'4'}]);
  const current=state(staff);
  assert.equal(reads.length,2);
  assert.doesNotMatch(JSON.stringify(current),/Former unit|Private plan text|Unknown venue/);
  assert.deepEqual(timetableRows(current.occupancy,date).map(r=>[r.from,r.to]),[['08:00','09:00']]);
  assert.equal(exec("SELECT * FROM suite_documents WHERE module='venues'").length,0);
});

test('Incomplete historical rows do not break valid room lookups or contribute speculative matches',t=>{
  const {sql,state,roster}=fixture(t);
  const id=crypto.randomUUID();
  for(const venues of [
    ['Old classroom',null,{id:lab.id,name:'Old Lab'},{...lab,unit:'Former unit'}, {...hall,short:3}],
    [lab,hall],
  ]) sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({id,venues}));
  roster([{venue:'Old Lab',periods:'1'},{venue:'Former unit',periods:'2'},{venue:'Old classroom',periods:'3'}]);
  assert.deepEqual(timetableRows(state(staff).occupancy,date).map(r=>[r.room,r.from,r.to]),[[lab.id,'08:00','08:30']]);
});

test('Deploy publisher preserves plan and room identifiers across renames despite malformed venue history', async t=>{
  const {Store}=await import('../server/store.mjs');
  const {sql,state,roster}=fixture(t);
  const store=new Store(sql);
  const save=(action,values={})=>{
    const plan=store.read(admin).plans[0];
    return reviewedAction(store, admin,action,{expectedActor:admin.email,id:plan?.id,revision:plan?.revision,...values});
  };
  const id=save('create',{name:'Fixture plan'}).plans[0].id;
  assert.ok(store.read(admin).plans[0].venues.some(r=>r.id===lab.id));
  save('venues',{edits:[{id:lab.id,values:{name:'Fixture lab',unit:'OLD-101'}}]});
  const first=save('publish').published;
  assert.equal(first.id,id);
  assert.equal(first.venues.find(r=>r.id===lab.id).unit,'OLD-101');
  save('venues',{edits:[{id:lab.id,values:{unit:'NEW-101'}}]});
  const second=save('publish').published;
  assert.equal(second.id,id);
  assert.equal(second.venues.find(r=>r.id===lab.id).unit,'NEW-101');
  // Insert malformed older venue fields before restoring the current edition.
  sql.exec("INSERT INTO publications VALUES('invalid')");
  for (const venues of ['Old classroom',JSON.stringify([{...lab,unit:'Fake unit'}]),42,null,{}])
    sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({id,venues}));
  save('publish');
  roster([{venue:'OLD-101',periods:'2'},{venue:'Fake unit',periods:'3'}]);
  assert.deepEqual(timetableRows(state(staff).occupancy,date).map(r=>[r.room,r.to]),[[lab.id,'08:30']]);
});

function mixedPeriods(t) {
  const f = fixture(t);
  const settings = preferences(f.sql);
  settings.timing.periodStarts[2] = '08:10';
  f.sql.exec('INSERT OR REPLACE INTO wa_preferences VALUES (1,?)', JSON.stringify(settings));
  f.roster([]);
  const setup = f.state();
  for (const room of setup.data.rooms) room.enabled = true;
  f.save(admin,setup);
  return {
    ...f, starts:settings.timing.periodStarts,
    lessons:[{venue:'Lab',periods:'1'}, {venue:'Indoor Hall',periods:'2'}],
    clash:{...request(lab.id),to:'08:30'},
    free:{...request(hall.id),from:'08:30'},
  };
}

test('Venue availability and booking use the next configured Roster start for long and short lessons',t=>{
  const {roster,state,save,lessons,clash,free} = mixedPeriods(t);
  roster(lessons);
  const draft = state(staff);
  assert.deepEqual(timetableRows(draft.occupancy,date).map(r=>[r.room,r.from,r.to]),[
    [lab.id,'07:30','08:10'],[hall.id,'08:10','08:30'],
  ]);
  assert.deepEqual(timetableRows(draft.occupancy,date).map(periodRange),[
    'P1 (07:30 to 08:10)','P2 (08:10 to 08:30)',
  ]);
  draft.data.bookings.push(clash);
  assert.throws(()=>save(staff,draft),/Roster/);
  draft.data.bookings = [free];
  assert.equal(save(staff,draft).data.bookings[0].id,free.id);
});

for (const source of ['baseline','suspended']) {
  test(source + ' preserves Roster numbers for shifted, adjacent and separate room periods',t=>{
    const {sql,roster,state}=fixture(t);
    const settings=preferences(sql);
    for (let p=0;p<=16;p++) settings.timing.periodStarts[p]=clock(p+1);
    sql.exec('INSERT OR REPLACE INTO wa_preferences VALUES (1,?)',JSON.stringify(settings));
    roster([
      {venue:'Lab',periods:'1',subject:'Private subject',teachers:['Private name']},
      {venue:'Lab',periods:'2,4'},
      {venue:'Lab',periods:'3',suspended:true},
      // Shifted P16 ends at the P18 booking boundary. P17 is still absent.
      {venue:'Indoor Hall',periods:'0,3,16,18'},
    ],source==='suspended');
    const rows=timetableRows(state(staff).occupancy,date);
    assert.deepEqual(rows.map(periodRange),[
      'P1 to P2 (08:00 to 09:00)','P4 (09:30 to 10:00)',
      'P0 (07:30 to 08:00)','P3 (09:00 to 09:30)',
      'P16 (15:30 to 16:00)','P18 (16:00 to 16:30)',
    ]);
    assert.ok(rows.every(r=>r.timetableSource===source));
    assert.doesNotMatch(JSON.stringify(rows),/Private/);
    assert.equal(periodRange({kind:'Booking',from:'08:00',to:'09:00'}),'P2 to P3 (08:00 to 09:00)');
    assert.equal(periodRange({kind:'Timetable',from:'08:00',to:'08:10'}),'08:00 to 08:10');
  });

  test(source + ' keeps linked room turnaround at the exact custom lesson end',t=>{
    const {state,save,roster,lessons,free}=mixedPeriods(t);
    const setup=state();
    Object.assign(setup.data.rooms[1],{link:lab.id,buffer:20});
    save(admin,setup);
    roster([lessons[0]],source==='suspended');
    const draft=state(staff);
    assert.deepEqual(timetableRows(draft.occupancy,date).map(periodRange),['P1 (07:30 to 08:10)']);
    draft.data.bookings.push(free);
    assert.equal(save(staff,draft).data.bookings[0].status,'Confirmed');
    const longer=state();
    longer.data.rooms[1].buffer=21;
    assert.throws(()=>save(admin,longer),/Roster timetable/);
    assert.equal(state().data.bookings[0].status,'Confirmed');
  });

  test(source + ' updates cancel only the booking inside the configured lesson boundary',t=>{
    const {sql,state,save,starts,lessons,clash,free} = mixedPeriods(t);
    const draft = state(staff);
    draft.data.bookings.push(clash,free);
    save(staff,draft);
    const day = {date,lessons};
    if (source === 'suspended') day.staplerDate = date;
    const notify = t.mock.fn();
    cancelTimetableConflicts(sql,{}, {days:{[date]:day}}, starts,admin.email,
      Date.parse(date+'T07:00:00+08:00'),notify);
    assert.deepEqual(state().data.bookings,[{...clash,status:'Cancelled',timetableConflict:source},free]);
    assert.equal(notify.mock.callCount(),1);
  });
}

test('A confirmed suspension keeps the existing room and booking until Apply moves custom P1',t=>{
  const {sql,suite,state,save,clash}=mixedPeriods(t);
  const date='2099-01-05';
  const day={...emptyDay(date),
    staff:[{id:'one',name:'Private teacher',group:'EO',quota:'5',available:'1-12'}],
    lessons:[{id:'art',periods:'1',teachers:['one'],subject:'Private subject',className:'4A',venue:'Indoor Hall'}]};
  writeRoster(sql,{days:{[date]:day},runs:[],published:{},archive:[]});
  const draft=state(staff);
  const booking={...clash,date};
  draft.data.bookings.push(booking);
  save(staff,draft);
  const run=(op,body)=>suite.run('roster',op,admin,{expectedActor:admin.email,...body});
  const opened=run('stapler',{date,action:'acquire',version:0,revision:0,copyLessons:true});
  const command=plan=>({date,version:plan.version,revision:plan.revision,token:opened.token});
  const edited=run('stapler',{...command(opened),action:'save',lessons:[{...opened.lessons[0],venue:'Lab'}]});
  assert.equal(opened.venueImpact,undefined); // The starting point is not a saved draft.
  const before=sql.exec('SELECT total_changes() AS n')[0].n;
  const preview=run('stapler',{date,action:'read'});
  assert.equal(sql.exec('SELECT total_changes() AS n')[0].n,before);
  assert.equal(preview.venueImpact.count,1);
  assert.deepEqual(Object.keys(preview.venueImpact).sort(),['count','date','edition','revision','version']);
  assert.deepEqual(preview.venueImpact,edited.venueImpact);
  const confirmed=run('stapler',{...command(edited),action:'confirm'});
  const check=(room,source,expected)=>{
    const view=state(staff);
    assert.deepEqual(view.data.bookings,[expected]);
    assert.deepEqual(timetableRows(view.occupancy,date).map(r=>[r.room,r.timetableSource,periodRange(r)]),
      [[room,source,'P1 (07:30 to 08:10)']]);
    assert.doesNotMatch(JSON.stringify(view),/Private teacher|Private subject/);
  };
  check(hall.id,'baseline',booking);
  const apply=venueReview=>run('save',{revision:0,data:{applyStapler:{...command(confirmed),
    reviewedStarts:confirmed.schoolPeriodStarts,venueReview}}});
  const current=confirmed.venueImpact;
  for (const stale of [undefined,edited.venueImpact,{...current,count:0},{...current,edition:current.edition+1},
    {...current,revision:current.revision+1},{...current,date:'2099-01-06'}]) {
    sql.exec('BEGIN');
    try { assert.throws(()=>apply(stale),/Venue bookings changed or need review/); }
    finally { sql.exec('ROLLBACK'); }
    check(hall.id,'baseline',booking);
    assert.equal(run('stapler',{date,action:'read'}).appliedVersion,null);
    assert.equal(sql.exec('SELECT count(*) AS n FROM stapler_applied')[0].n,0);
  }
  apply(current);
  check(lab.id,'suspended',{...booking,status:'Cancelled',timetableConflict:'suspended'});
});

test('Only new timetable conflicts cancel confirmed bookings. Respect linked spaces, buffers and Singapore end times',t=>{
  const {sql,state,save}=fixture(t);
  writeRoster(sql,{days:{}});
  const initial=state();
  Object.assign(initial.data.rooms[0],{enabled:true,link:hall.id,buffer:30});
  initial.data.rooms[1].enabled=true;
  save(admin,initial);
  const draft=state(staff);
  draft.data.bookings.push(request(lab.id));
  save(staff,draft);
  const plan=periods=>({days:{[date]:{date,lessons:[{periods,venue:'Indoor Hall'}]}}});
  const notify=t.mock.fn();
  const apply=(before,after,time)=>cancelTimetableConflicts(sql,before,after,[],admin.email,
    Date.parse(date+'T'+time+':00+08:00'),notify);
  apply(plan('2'),plan('2,8'),'07:00');
  apply({},plan('2'),'09:00');
  assert.equal(notify.mock.callCount(),0);
  assert.equal(state().data.bookings[0].status,'Confirmed');
  apply({},plan('4'),'07:00');
  assert.equal(state().data.bookings[0].status,'Cancelled');
  apply({},plan('4'),'07:00');
  assert.equal(notify.mock.callCount(),1);
});

function publishedCollision(t, reverse = false) {
  const school = fixture(t);
  const {state, publish, save} = school;
  const opened = state();
  for (const room of opened.data.rooms) room.enabled = true;
  opened.data.rooms.find(r => r.id === lab.id).notes = 'Retired laboratory policy';
  save(admin, opened);

  // A published Hall retains its UUID but moves to a retired Lab unit.
  const current = {...hall, unit:lab.unit};
  publish([current]);
  const settings = state();
  const live = settings.data.rooms.find(r => r.id === current.id);
  assert.equal(live.enabled, true);
  Object.assign(live, {notes:'Current hall policy', restricted:false});
  save(admin, settings);

  const hold = state(staff);
  const booking = request(current.id);
  hold.data.bookings.push(booking);
  save(staff, hold);
  // Equivalent saved documents may have different room ordering.
  if (reverse) {
    const reordered = state();
    reordered.data.rooms.reverse();
    save(admin, reordered);
  }
  return {...school, current, booking};
}

test('Exact Deploy ID wins over a retired venue with the same unit and retains the reservation', t => {
  const {state, publish, save, current, booking} = publishedCollision(t);
  publish([{...current, name:'Updated hall'}]);
  const draft = state(staff);
  const room = draft.data.rooms.find(r => r.id === current.id);
  assert.deepEqual([room.name, room.notes, room.enabled], ['Updated hall', 'Current hall policy', true]);
  assert.deepEqual(draft.data.bookings, [booking]);
  draft.data.bookings.push(request(current.id));
  assert.throws(() => save(staff, draft), /unavailable/);
  const edge = state(staff);
  edge.data.bookings.push({...request(current.id), from:booking.to, to:'09:30'});
  save(staff, edge);
  assert.equal(state().data.bookings.length, 2);
});

test('A reused unit keeps its old booking, links and rules on the retired ID, including after another save', t => {
  const {state, publish, save} = fixture(t);
  const draft = state();
  const inherited = draft.data.rooms.find(r => r.id === hall.id);
  Object.assign(inherited, {enabled:true, restricted:false, notes:'Hall policy'});
  Object.assign(draft.data.rooms.find(r => r.id === lab.id), {enabled:true, link:hall.id});
  save(admin, draft);
  const hold = state(staff);
  hold.data.bookings.push(request(hall.id));
  save(staff, hold);
  const fresh = {...hall, id:crypto.randomUUID()};
  publish([lab, fresh]);
  const next = state(staff);
  const added=next.data.rooms.find(r=>r.id===fresh.id);
  assert.equal(added.enabled,false);
  assert.equal(added.notes,'');
  assert.equal(next.data.rooms.find(r=>r.id===hall.id).notes,'Hall policy');
  assert.equal(next.data.rooms.find(r=>r.id===lab.id).link,hall.id);
  assert.equal(next.data.bookings[0].room,hall.id);
  save(admin,state());
  assert.equal(state().data.bookings[0].room,hall.id);
  next.revision=state().revision;
  next.data.bookings.push(request(lab.id));
  assert.throws(() => save(staff, next), /unavailable/);
});

for (const reverse of [false, true]) {
  test('New Deploy ID after unit reuse cannot strand an active hold, reversed storage ' + reverse, t => {
    const {state, publish, save, current, booking} = publishedCollision(t, reverse);
    const fresh = {...current, id:crypto.randomUUID()};
    publish([fresh]);
    const draft = state();
    const incoming = draft.data.rooms.find(r => r.id === fresh.id);
    // A future solution may block reopening until an explicit resolution.
    // A generic duplicate error, an inherited stale policy or silently
    // dropping the original booking are not a resolution.
    if (!incoming.enabled) {
      Object.assign(incoming, {enabled:true, restricted:false});
      try {
        save(admin, draft);
      } catch (error) {
        assert.match(error.message, /ambiguous|resolve|multiple|more than one|reused|review.*unit/i);
        assert.equal(state().data.rooms.find(r => r.id === fresh.id).enabled, false);
        assert.equal(state(staff).data.bookings.find(b => b.id === booking.id)?.status, 'Confirmed');
        return;
      }
    }
    const duplicate = state(staff);
    duplicate.data.bookings.push(request(fresh.id));
    assert.throws(() => save(staff, duplicate), /unavailable|reserved|already booked/);
    const after = state(staff);
    assert.equal(after.data.bookings.length, 1);
    assert.equal(after.data.bookings[0].id, booking.id);
    assert.equal(after.data.bookings[0].status, 'Confirmed');
    assert.notEqual(after.data.rooms.find(r => r.id === fresh.id).notes, 'Retired laboratory policy');
  });
}

test('Empty published register after unit reuse permits cancellation but no reopening or new bookings', t => {
  const {state, publish, save, current, booking} = publishedCollision(t);
  publish([]);
  const cancel = state(staff);
  assert.deepEqual(cancel.deployedIds, []);
  assert.ok(cancel.data.rooms.every(r => !r.enabled));
  cancel.data.bookings.find(b => b.id === booking.id).status = 'Cancelled';
  save(staff, cancel);
  const disabled = state();
  assert.equal(disabled.data.bookings.find(b => b.id === booking.id).status, 'Cancelled');
  disabled.data.rooms.find(r => r.id === current.id).enabled = true;
  assert.throws(() => save(admin, disabled), /Deploy|published/);
  const bookingAttempt = state(staff);
  bookingAttempt.data.bookings.push(request(current.id));
  assert.throws(() => save(staff, bookingAttempt), /closed/);
  assert.equal(state().data.bookings.length, 1);
});

test('Cancelled history keeps the original retired room label across a later unit collision', t => {
  const {state, publish, save} = fixture(t);
  const opened = state();
  for (const room of opened.data.rooms) room.enabled = true;
  save(admin, opened);
  const hold = state(staff);
  hold.data.bookings.push(request(lab.id));
  save(staff, hold);
  const release = state(staff);
  release.data.bookings[0].status = 'Cancelled';
  save(staff, release);
  publish([hall]);
  const retired = state();
  retired.data.rooms = retired.data.rooms.filter(r => r.id !== lab.id);
  assert.throws(()=>save(admin,retired),/Deploy/);
  save(admin,state());
  const history = state(staff).data.bookings[0];
  assert.equal(history.roomLabel, lab.unit + ' · ' + lab.name);
  publish([{...hall, unit:lab.unit}]);
  save(admin, state());
  publish([{...hall, id:crypto.randomUUID(), unit:lab.unit}]);
  save(admin, state());
  assert.deepEqual(state(staff).data.bookings[0], history);
});

test('A legacy snapshot with no published register still rejects duplicate local units', t => {
  const {state, publish, save} = fixture(t);
  const settings = state();
  save(admin, settings);
  publish(undefined);
  const local = state();
  assert.deepEqual(local.deployedIds, []);
  local.data.rooms.find(r => r.id === hall.id).unit = lab.unit;
  assert.throws(() => save(admin, local), /Duplicate venue unit|Deploy/);
  assert.equal(state().data.rooms.find(r => r.id === hall.id).unit, hall.unit);
});

test('Ambiguous closed rooms cannot lend owners or hide an earlier active reservation after reopening',t=>{
  const {state,publish,save,current,booking}=publishedCollision(t);
  const closed=state();
  closed.data.rooms.find(r=>r.id===current.id).enabled=false;
  save(admin,closed);
  const fresh={...current,id:crypto.randomUUID()};
  publish([fresh]);
  const next=state();
  const candidate=next.data.rooms.find(r=>r.id===fresh.id);
  assert.equal(candidate.enabled,false);
  assert.equal(candidate.notes,'');
  assert.deepEqual(candidate.owners,[]);
  assert.equal(next.data.bookings[0].room,current.id);
  candidate.enabled=true;
  save(admin,next);
  const hold=state(staff);
  hold.data.bookings.push(request(fresh.id));
  assert.throws(()=>save(staff,hold),/unavailable/);
  const cancel=state(staff);
  cancel.data.bookings.find(b=>b.id===booking.id).status='Cancelled';
  save(staff,cancel);
  const reopened=state(staff);
  reopened.data.bookings.push(request(fresh.id));
  save(staff,reopened);
});
for (const side of ['live','retired']) test('A hold at reused unit affects '+side+' shared space',t=>{
 const {state,save,publish}=fixture(t);
 const extra={id:crypto.randomUUID(),unit:'E2-11',name:'Shared'};
 publish([lab,hall,extra]);
 const opened=state();
 for(const row of opened.data.rooms) {row.enabled=true; row.restricted=false;}
 if(side==='retired')opened.data.rooms.find(r=>r.id===extra.id).link=lab.id;
 save(admin,opened);
 const hold=state(staff);
 hold.data.bookings.push(request(side==='retired'?extra.id:lab.id));
 save(staff,hold);
 publish([{...hall,unit:lab.unit},extra]);
 const next=state();
 if (side==='live')next.data.rooms.find(r=>r.id===extra.id).link=hall.id;
 save(admin,next);
 const another=state(staff);
 another.data.bookings.push(request(side==='retired'?hall.id:extra.id));
 assert.throws(()=>save(staff,another),/unavailable|overlap|reserved/i);
});
test('New owners see active preparation only. Exact end and ownership transfer do not erase booking history',t=>{
  const {sql,state,save,publish}=fixture(t);
  const current={role:'power',email:'new@gsps.edu.sg'};
  for(const user of [owner,current]) sql.exec("INSERT INTO module_members VALUES('venues',?,'power')",user.email);
  const room={id:crypto.randomUUID(),unit:'Z1',name:'Project space'};
  const sibling={...room,id:crypto.randomUUID(),unit:'Z2'};
  publish([room,sibling]);
  const configure=(who,restricted=false)=>{
    const snapshot=state();
    Object.assign(snapshot.data.rooms.find(r=>r.id===room.id),{
      enabled:true,restricted,owners:who ? [who.email] : []});
    save(admin,snapshot);
  };
  const end=Date.parse(date+'T09:00:00+08:00');
  let now=end-1;
  t.mock.method(Date,'now',()=>now);
  configure(owner);
  const before=state(staff), first={...request(room.id),purpose:'Prepare glassware'};
  before.data.bookings.push(first);
  save(staff,before);
  const stale=state(owner);
  assert.equal(stale.data.bookings[0].purpose,first.purpose);
  now=end;
  const redacted=state(owner).data.bookings[0];
  for(const key of ['purpose','owner','size']) assert.equal(redacted[key],undefined);
  assert.equal(redacted.id,first.id);
  configure(current,true);
  const later=state(staff);
  later.data.bookings.push({...request(room.id,'Pending'),from:'09:00',to:'10:00',purpose:'Prepare easels'});
  save(staff,later);
  assert.throws(()=>save(owner,stale),{status:409});
  const decision=state(current);
  assert.deepEqual(decision.data.bookings[0],redacted);
  assert.equal(decision.data.bookings[1].purpose,'Prepare easels');
  assert.equal(state(owner).data.bookings[1].purpose,undefined);
  const tamper=structuredClone(decision);
  tamper.data.bookings[0].purpose='Edited';
  assert.throws(()=>save(current,tamper),/cannot be modified/);
  decision.data.bookings[1].status='Confirmed';
  const saved=save(current,decision);
  assert.deepEqual(saved.data.bookings[0],redacted);
  assert.deepEqual(state(staff).data.bookings[0],first);
  assert.deepEqual(state().data.bookings[0],first);
  assert.equal(state().data.rooms.find(r=>r.id===sibling.id).enabled,false);
});

test('Room policy and owner changes identify one exact unit in the audit without preparation or contact details',t=>{
  const {sql,state,save,publish}=fixture(t);
  const second={role:'power',email:'next@gsps.edu.sg'};
  for(const p of [owner,second]) sql.exec("INSERT INTO module_members VALUES('venues',?,'power')",p.email);
  const selected={id:crypto.randomUUID(),unit:'K1',name:'Generic'}, other={...selected,unit:'K2',id:crypto.randomUUID()};
  publish([selected,other]);
  const change=(owners,restricted)=>{
    const draft=state();
    Object.assign(draft.data.rooms.find(r=>r.id===selected.id),{enabled:true,owners,restricted,notes:'Private notes'});
    const {revision}=save(admin,draft);
    const [event]=sql.exec("SELECT * FROM suite_history WHERE module='venues' AND revision=?",revision);
    assert.equal(event.actor,admin.email);
    assert.ok(!event.action.includes(other.id));
    assert.doesNotMatch(event.action,/@|Private notes/);
    return event.action;
  };
  const initial=change([owner.email],false);
  assert.ok(initial.includes(selected.id) && initial.includes('K1'));
  assert.match(initial,/free to notify/);
  assert.match(change([owner.email],true),/notify to approval/);
  assert.match(change([second.email],true),/owners changed/);
  assert.match(change([],false),/approval to free/);
  assert.equal(change([],false),'save');
});
for (const empty of [false,true]) test('A missing or empty publication cannot hand physical authority to Venues · empty '+empty,t=>{
  const {state,save,publish,sql}=fixture(t);
  const ready=state();
  ready.data.rooms[0].enabled=true;
  save(admin,ready);
  if(empty) publish([]);
  else sql.exec('DELETE FROM publications');
  const projected=state();
  assert.deepEqual(projected.deployedIds,[]);
  assert.ok(projected.data.rooms.every(r=>!r.enabled));
  for(const change of [
    rooms=>rooms.push({...rooms[0],unit:'X',id:crypto.randomUUID()}),
    rooms=>rooms.pop(),
    rooms=>rooms[0].unit='New',
    rooms=>rooms[0].name='New',
    rooms=>rooms[0].notes='Changed',
    rooms=>rooms[0].enabled=true,
  ]) {
    const tab=state();
    change(tab.data.rooms);
    assert.throws(()=>save(admin,tab),/Deploy|published/);
  }
  assert.deepEqual(state().data,projected.data);
  assert.equal(JSON.parse(sql.exec("SELECT data FROM suite_documents WHERE module='venues'")[0].data).rooms[0].enabled,true);
});

test('Only published identities can receive new shared space links',t=>{
  const {state,save,publish}=fixture(t);
  save(admin,state());
  publish([lab]);
  const tab=state();
  tab.data.rooms[0].link=hall.id;
  assert.throws(()=>save(admin,tab),/closed|retired|Deploy/);
});
for(const kind of ['Closure','Timetable']) test('A new '+kind+' cannot target a retired room',t=>{
  const {state,save,publish}=fixture(t);
  save(admin,state());
  publish([hall]);
  const stale=state();
  stale.data.bookings.push({...request(lab.id),owner:admin.email,size:0,kind});
  assert.throws(()=>save(admin,stale),/published|Deploy/);
});

test('Retired room links can be reviewed separately without deleting either room',t=>{
  const {state,save,publish}=fixture(t);
  const paired=state();
  paired.data.rooms[0].link=hall.id;
  paired.data.rooms[1].link=lab.id;
  save(admin,paired);
  publish([]);
  for(const id of [lab.id,hall.id]){
    const review=state();
    review.data.rooms.find(room=>room.id===id).link='';
    save(admin,review);
  }
  assert.deepEqual(state().data.rooms.map(r=>[r.enabled,r.link]),[[false,''],[false,'']]);
});
test('A retired closure accepts a reason correction in any property order but never a time extension',t=>{
  const {state,save,publish}=fixture(t);
  const initial=state();
  const block={...request(lab.id),owner:admin.email,kind:'Closure',size:0};
  initial.data.bookings.push(block);
  save(admin,initial);
  publish([hall]);
  const change=state();
  change.data.bookings[0]={...Object.fromEntries(Object.entries(block).reverse()),purpose:'Repair'};
  save(admin,change);
  const extend=state();
  extend.data.bookings[0].to='10:00';
  assert.throws(()=>save(admin,extend),/published|Deploy/);
  assert.equal(state().data.bookings[0].purpose,'Repair');
});
