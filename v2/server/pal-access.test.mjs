import { reviewedAction } from '../tests/fixtures/deploy.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Store } from './store.mjs';
import { Members } from './members.mjs';
import { classRows } from '../public/ip-policy.js';

const person = (name, role) => ({ email: name + '@gsps.edu.sg', role });
const admin = person('admin', 'admin'), planner = person('planner', 'power');
const peer = person('another', 'power'), reader = person('reader', 'user');

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const sql = { exec(query,...args) {
    const rows = db.prepare(query).all(...args);
    rows.toArray = () => rows.slice();
    return rows;
  }};
  const members = new Members(sql, 'deploy', { ADMIN_EMAILS: admin.email + ',second@gsps.edu.sg' });
  const store = new Store(sql);
  const member = (who, operation='add', role=who.role) => members.apply(admin.email, {
    expectedActor:admin.email, emails:who.email, operation, role, revision:members.read().revision,
  });
  for (const who of [planner,peer,reader]) member(who);
  const plan = () => store.read(admin).plans[0];
  const save = (who, action, data={}) => {
    const p = plan();
    return reviewedAction(store, who, action, {
      id:p?.id, revision:p?.revision, expectedActor:who.email, clientId:'browser', ...data,
    });
  };
  const access = (who=admin, enabled=true, email=planner.email, extra={}) =>
    store.apply(who, 'pal-access', {
      expectedActor:who.email, id:plan().id, email, enabled, membersRevision:members.read().revision,
      revision:plan().revision, accessRevision:store.read(admin).palAccess?.[plan().id]?.revision || 0, ...extra,
    });
  save(admin,'create',{name:'First'});
  save(admin,'classes',{base:[],classes:[
    {id:crypto.randomUUID(),name:'Red',short:'R',levels:['',null,null,null,null,null]},
  ]});
  save(admin,'teachers',{edits:['One','Two'].map(basicName=>({
    id:crypto.randomUUID(),added:true,values:{status:'Deploy',basicName},
  }))});
  const [a,b] = plan().teachers.map(t=>t.id);
  const subject = code=>plan().subjects.find(s=>s.short===code).id;
  const pal=subject('PAL'), ft=subject('FT');
  const rows=classRows(plan());
  rows[0].teachers[ft]=[a];
  save(planner,'ip',{rows});
  return {access,save,plan,rows,pal,ft,a,b,member,store,members,sql};
}

test('Only administrators can manage PAL editors. Access stays separate from plan data',t=>{
  const {access,store,plan,members,save}=fixture(t);
  const original=plan();
  assert.throws(()=>access(planner),{status:403});
  assert.throws(()=>access(reader),{status:403});
  assert.throws(()=>access(admin,true,'outsider@example.org'),{status:403});
  assert.throws(()=>access(admin,true,admin.email),{status:403});
  assert.throws(()=>access(admin,true,planner.email,{expectedActor:peer.email}),{status:403});
  const result=access();
  assert.deepEqual(result.palAccess[plan().id].editors,[planner.email]);
  assert.equal(result.palAccess[plan().id].history[0].actor,admin.email);
  assert.deepEqual(plan(),original);
  assert.equal(members.role(planner.email),'power');
  assert.equal(store.read(planner).palAccess[plan().id].canEdit,true);
  assert.equal(store.read(planner).palAccess[plan().id].history,undefined);
  assert.deepEqual(store.read(reader).palAccess[plan().id],{canEdit:false,editors:[planner.email],blocked:[]});
  assert.throws(()=>access(admin,true,peer.email,{accessRevision:0}),{status:409});
  assert.throws(()=>access(admin,true,peer.email,{membersRevision:0}),{status:409});
  const second=save(admin,'duplicate',{name:'Duplicate'}).plans[1];
  assert.equal(second.palAccess,undefined);
  assert.throws(()=>save(planner,'pal',{id:second.id,revision:second.revision,enabled:true}),{status:403});
  assert.equal(store.read(admin).palAccess[second.id].editors.length,0);
  assert.equal(plan().palFormTeachers,false);
  assert.equal(save(planner,'publish').published.palAccess,undefined);
  assert.equal(store.read(reader).published.palAccess,undefined);
});

test('Delegation enables toggle and manual PAL IP cells only. Form teachers still follow the switch',t=>{
  const {access,plan,save,rows,ft,pal,a,b}=fixture(t);
  rows[0].teachers[pal]=[b];
  assert.throws(()=>save(planner,'pal',{enabled:true,palAccess:true}),{status:403});
  assert.throws(()=>save({...planner,palEditor:true},'ip',{rows,imported:true}),{status:403});
  access();
  assert.throws(()=>save(peer,'ip',{rows,imported:true}),{status:403});
  assert.throws(()=>save(planner,'delete'),{status:403});
  assert.throws(()=>access(planner,true,peer.email),{status:403});
  save(planner,'ip',{rows,imported:true});
  save(planner,'pal',{enabled:true});
  const actual=()=>plan().ip.assignments.filter(a=>a.subjectId===pal).map(a=>a.teacherId);
  assert.deepEqual(actual(),[b,a]);
  assert.deepEqual(plan().ip.rows[0].teachers[pal],[b]);
  rows[0].teachers[ft]=[b];
  save(peer,'ip',{rows});
  assert.deepEqual(actual(),[b]);
  rows[0].teachers[ft]=[a];
  save(peer,'ip',{rows});
  save(planner,'pal',{enabled:false});
  assert.deepEqual(plan().ip.rows[0].teachers[pal],[b,a]);
  save(planner,'undoSave');
  assert.equal(plan().palFormTeachers,true);
  save(planner,'redoSave');
  assert.equal(plan().palFormTeachers,false);
  access(admin,false);
  assert.throws(()=>save(planner,'undoSave'),{status:403});
  assert.throws(()=>save(planner,'pal',{enabled:true}),{status:403});
});

test('Revocation blocks old tabs, imported assignments and session undo without losing unrelated rights',t=>{
  const {save,plan,access,rows,pal,b}=fixture(t);
  access();
  rows[0].teachers[pal]=[b];
  save(planner,'ip',{rows});
  const before=plan();
  access(admin,false);
  assert.throws(()=>save(planner,'undoSave'),{status:403});
  delete rows[0].teachers[pal];
  assert.throws(()=>save(planner,'ip',{rows,imported:true}),{status:403});
  assert.deepEqual(plan(),before);
  save(planner,'note',{note:'unrelated'});
  save(planner,'undoSave');
  assert.equal(plan().note,before.note);
  save(admin,'ip',{rows});
  assert.equal(plan().ip.rows[0].teachers[pal],undefined);
});

test('Removal and rejoining, or changing role, cannot silently restore a PAL grant',t=>{
  const {member,access,store,save,plan}=fixture(t);
  for (const operation of ['remove','change']) {
    access();
    member(planner,operation,'user');
    member(planner,operation==='remove'?'add':'change','power');
    assert.deepEqual(store.read(admin).palAccess[plan().id].editors,[]);
    assert.throws(()=>save(planner,'pal',{enabled:true}),{status:403});
  }
});

test('A listed User reads every draft with scoped PAL controls and can never replace other IP cells or publish',t=>{
  const {save,plan,access,rows,pal,ft,a,b,store}=fixture(t);
  save(admin,'note',{note:'Confidential draft text'});
  const second=save(admin,'duplicate',{name:'Private copy'}).plans[1];
  assert.throws(()=>save(reader,'pal',{enabled:true}),{status:403});
  assert.equal(store.read(reader).palPlans,undefined);
  access(admin,true,reader.email);
  const view = store.read(reader);
  assert.equal(view.plans.length,2);
  assert.equal(view.plans[1].name,'Private copy');
  assert.equal(view.palAccess[second.id].canEdit,false);
  assert.equal(view.palAccess[plan().id].canEdit,true);
  assert.deepEqual(view.palPlans.map(p=>p.id),[plan().id]);
  assert.doesNotMatch(JSON.stringify(view.palPlans),/Private copy|Confidential|staffId|palAccess|audit|appointments|notes|workload|admin@|planner@/);
  assert.equal(view.palPlans[0].cells.length,1);
  assert.deepEqual(view.palPlans[0].cells[0].manual,[]);
  const changes=[{rowId:rows[0].id,subjectId:pal,teachers:[b]}];
  for (const op of ['ip','create','publish','delete','undoSave','teachers','pal-access','note'])
    assert.throws(()=>save(reader,op,{rows}),{status:403});
  assert.throws(()=>save(reader,'pal',{id:second.id,revision:second.revision,enabled:true}),{status:403});
  assert.throws(()=>save(reader,'pal-cells',{changes,rows}),{status:400});
  assert.throws(()=>save(reader,'pal-cells',{changes:[{...changes[0],subjectId:ft}]}),{status:403});
  assert.throws(()=>save(reader,'pal-cells',{changes:[...changes,...changes]}),{status:400});
  assert.throws(()=>save(reader,'pal-cells',{changes:[{...changes[0],teachers:['unknown']}]}),{status:400});
  const assigned=save(reader,'pal-cells',{changes});
  assert.deepEqual(assigned.palPlans[0].cells[0].manual,[b]);
  assert.equal(assigned.published,null);
  const stale=plan().revision;
  const result=save(reader,'pal',{enabled:true});
  assert.deepEqual(result.palPlans[0].cells[0].automatic,[a]);
  assert.throws(()=>save(reader,'pal-cells',{changes,revision:stale}),{status:409});
  assert.deepEqual(plan().ip.rows[0].teachers,{[ft]:[a],[pal]:[b]});
  access(admin,false,reader.email);
  assert.equal(store.read(reader).palPlans,undefined);
  assert.throws(()=>save(reader,'pal-cells',{changes}),{status:403});
  assert.throws(()=>save(reader,'pal',{enabled:false}),{status:403});
});

test('A PAL override, including an empty cell, survives FT changes, switches, publication and copying', t=>{
  const {save,plan,access,rows,pal,ft,a,b,store}=fixture(t);
  access(admin,true,reader.email);
  save(admin,'pal',{enabled:true});
  const actual=(p=plan())=>p.ip.assignments.filter(x=>x.subjectId===pal).map(x=>x.teacherId);
  const edit=(override,teachers=[])=>save(reader,'pal-cells',{changes:[{rowId:rows[0].id,subjectId:pal,teachers,override}]});
  assert.deepEqual(actual(),[a]);
  edit(true);
  assert.deepEqual(actual(),[]);
  assert.equal(store.read(reader).palPlans[0].cells[0].override,true);
  assert.deepEqual(store.read(reader).palPlans[0].cells[0].automatic,[]);
  assert.throws(()=>save(peer,'ip',{rows,imported:true}),{status:403});
  rows[0].palOverrides=[pal];
  rows[0].teachers[ft]=[b];
  save(peer,'ip',{rows});
  assert.deepEqual(actual(),[]);
  assert.deepEqual(actual(save(admin,'publish').published),[]);
  const copy=save(admin,'duplicate',{name:'Copy'}).plans[1];
  assert.deepEqual(copy.ip.rows[0].palOverrides,[pal]);
  assert.deepEqual(actual(copy),[]);
  assert.equal(store.read(reader).palPlans.length,1);
  save(reader,'pal',{enabled:false});
  save(reader,'pal',{enabled:true});
  assert.deepEqual(actual(),[]);
  edit(true,[a]);
  assert.deepEqual(actual(),[a]);
  edit(false,[a]);
  assert.deepEqual(actual(),[a,b]);
  edit(false);
  assert.deepEqual(actual(),[b]);
  assert.throws(()=>save(admin,'ip',{rows:[{...rows[0],palOverrides:[ft]}]}),{status:400});
  assert.throws(()=>save(admin,'ip',{rows:[{...rows[0],palOverrides:[pal,pal]}]}),{status:400});
  assert.throws(()=>edit('true'),{status:400});
  access();
  save(planner,'ip',{rows,imported:true});
  assert.deepEqual(actual(),[]);
  access(admin,false);
  assert.throws(()=>save(planner,'undoSave'),{status:403});
});

import { setupPal } from './pal.mjs';

function appointments(t, edit = () => {}) {
  const f=fixture(t);
  const source=f.plan();
  source.name='2027 T1';
  source.appointments=[{id:'yh',short:'YH',name:'Year Head'},{id:'ayh',short:'AYH',name:'Assistant Year Head'}];
  source.teachers=[planner,reader,peer,admin].map((who,i)=>({
    id:crypto.randomUUID(),staffId:crypto.randomUUID(),ttbName:'Head '+i,
    appointmentId:i===3?'ayh':'yh',status:'Deploy',
  }));
  const profiles=[planner.email,reader.email,'',admin.email].map(email=>({email}));
  edit(source,profiles);
  f.sql.exec('UPDATE plans SET data=? WHERE id=?',JSON.stringify(source),source.id);
  f.sql.exec('INSERT INTO publications(data) VALUES(?)',JSON.stringify(source));
  f.sql.exec('CREATE TABLE IF NOT EXISTS contact_profiles(staff TEXT PRIMARY KEY,data TEXT NOT NULL)');
  source.teachers.forEach((teacher,i)=>f.sql.exec('INSERT INTO contact_profiles VALUES(?,?)',
    teacher.staffId,JSON.stringify(profiles[i]||{})));
  return {...f,source,info:()=>f.store.read(admin).palAccess[source.id]};
}

test('Published appointments never grant access or propose names. Admins can grant zero or many editors',t=>{
  const {sql,info,save,store,access,members}=appointments(t);
  setupPal(sql);
  assert.deepEqual(info().editors,[]);
  assert.equal(store.read(admin).palYearHeads,undefined);
  assert.equal(info().pending,undefined);
  const revisions={membersRevision:members.read().revision,accessRevision:0};
  assert.throws(()=>save(admin,'pal-access',{...revisions,yearHeads:[]}),{status:409});
  assert.throws(()=>access(admin,true,peer.email,{pending:'old'}),{status:409});
  for (const who of [reader,peer,planner]) access(admin,true,who.email);
  setupPal(sql);
  assert.equal(info().editors.length,3);
  for (const who of [reader,peer,planner]) access(admin,false,who.email);
  setupPal(sql);
  assert.deepEqual(info().editors,[]);
});

test('Upgrade revokes only system grants once, keeps history and permits later manual additions',t=>{
  const {sql,store,access,info,source}=appointments(t);
  const grant=(who,actor,i)=>sql.exec(`INSERT INTO deploy_pal_history(plan,at,actor,email,enabled,membership,staff)
    SELECT ?,0,?,?,1,max(rowid),? FROM membership_history WHERE module='deploy' AND email=?`,
    source.id,actor,who.email,source.teachers[i].staffId,who.email);
  grant(planner,'System',0);
  grant(reader,admin.email,1);
  setupPal(sql);
  setupPal(sql);
  assert.equal(info().history.length,3);
  assert.deepEqual(info().editors,[reader.email]);
  assert.equal(store.read(planner).palAccess[source.id].canEdit,false);
  access(admin,true,planner.email);
  setupPal(sql);
  assert.deepEqual(info().editors,[planner.email,reader.email]);
  sql.exec('UPDATE contact_profiles SET data=? WHERE staff=?',JSON.stringify({email:peer.email}),source.teachers[1].staffId);
  assert.deepEqual(info().blocked,[reader.email]);
  assert.equal(store.read(reader).palPlans,undefined);
  access(admin,false,reader.email);
  assert.deepEqual(info().blocked,[]);
});

test('Aliasing PAL as FT or FT as PAL cannot expose other subjects through delegation',t=>{
  const {store,plan,save,access,pal,ft,rows,sql}=fixture(t);
  access(admin,true,reader.email);
  const source=plan();
  const subjects=source.subjects.map(s=>({...s,short:s.id===ft?'PAL':s.id===pal?'FT':s.short}));
  assert.throws(()=>save(planner,'subjects',{subjects,base:source.subjects}),{status:400});
  source.subjects=subjects;
  sql.exec('UPDATE plans SET data=? WHERE id=?',JSON.stringify(source),source.id);
  assert.deepEqual(store.read(reader).palPlans[0].cells,[]);
  assert.throws(()=>save(reader,'pal',{enabled:true}),{status:409});
  assert.throws(()=>save(reader,'pal-cells',{changes:[{rowId:rows[0].id,subjectId:ft,teachers:[]}]}),{status:409});
});

test('A cell lock blocks delegated switch and override writes without changing the plan',t=>{
  const {access,plan,store,rows,pal}=fixture(t);
  access(admin,true,reader.email);
  const before=plan();
  const body={id:before.id,revision:before.revision,clientId:'browser',expectedActor:reader.email};
  const locks=[{planId:before.id,rowId:rows[0].id,field:pal,email:planner.email,clientId:'other'}];
  const changes=[{rowId:rows[0].id,subjectId:pal,teachers:[],override:true}];
  assert.throws(()=>store.apply(reader,'pal',{...body,enabled:true},locks),{status:409});
  assert.throws(()=>store.apply(reader,'pal-cells',{...body,changes},locks),{status:409});
  assert.deepEqual(plan(),before);
});
