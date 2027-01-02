import { setupContactsSource } from '../server/contacts-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Contacts } from '../server/contacts.mjs';
import { contacts } from '../server/wa.mjs';

function fixture() {
  const db = new DatabaseSync(':memory:');
  const sql = { exec: (q, ...args) => db.prepare(q).all(...args) };
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE plans(id TEXT,data TEXT)');
  const api = Object.assign(Object.create(Contacts.prototype), {
    sql, store: {sql}, role: email => email.split('@')[0], members: {read: () => ({})}
  });
  db.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT); CREATE TABLE contact_receipts(id TEXT PRIMARY KEY,actor TEXT,action TEXT,at INTEGER,affected TEXT); CREATE TABLE contact_signature(id INTEGER, revision INTEGER, subjects TEXT)');
  setupContactsSource(sql);
  const planId = crypto.randomUUID();
  const teachers = ['Deploy','Active','Inactive'].map((status,i) => ({
    id: 'id'+i, staffId: 's'+i, ttbName: 'TT'+i, basicName: 'Name'+i, status
  }));
  for (const t of teachers)
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)', t.staffId, JSON.stringify({email:t.id+'@example.org'}));
  const publish = () => sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({teachers}));
  publish();
  sql.exec('INSERT INTO plans VALUES(?,?)',planId,JSON.stringify({teachers:teachers.map(t => ({...t,id:'draft'+t.id}))}));
  const admin = {role:'admin',email:'admin@example.org'};
  const save = (id, expected, value, role='admin') => {
    const email = role+'@example.org';
    return api.run({email,role}, 'save-data',{expectedActor:email,requestId:crypto.randomUUID(),changes:[{id,field:'Status',expected,value,edition:1}]});
  };
  const refresh = (user=admin) => api.refreshTeachers(user,{expectedActor:user.email,planId}).rows;
  return {api,sql,publish,admin,save,refresh};
}

test('linked status is local to one edition and Refresh is read only', () => {
  const {api,sql,publish,admin,save,refresh} = fixture();
  const plans = () => JSON.stringify([...sql.exec('SELECT * FROM plans'), ...sql.exec('SELECT * FROM publications')]);
  const original = plans();
  save('id0','Deploy','Inactive');
  save('id2','Inactive','Active');
  assert.deepEqual(contacts(sql).map(r=>r.id).sort(), ['s1','s2']);
  assert.equal(api.run(admin,'data').rows[0].publishedStatus,'Deploy');
  assert.deepEqual(api.run(admin,'bootstrap').inactivePeople.map(p=>p.id),['id0']);
  assert.deepEqual(refresh()[0], {id:'draftid0',status:'Inactive',basicName:'Name0'});
  assert.equal(plans(),original);
  save('id0','Inactive','Deploy');
  assert.equal(refresh()[0].status,'Deploy');
  publish();
  assert.throws(()=>save('id0','Deploy','Inactive'),/published again/);
  assert.equal(refresh()[2].status,'Inactive');
  assert.deepEqual(contacts(sql).map(r=>r.id).sort(), ['s0','s1']);
});
test('reject privilege changes, stale writes and unauthorized pulls', () => {
  const {save,refresh} = fixture();
  assert.throws(()=>save('id1','Active','Deploy'),/Invalid/);
  assert.throws(()=>save('id1','Inactive','Active'),/changed/);
  assert.throws(()=>save('id1','Active','Inactive','power'),/Administrator/);
  assert.throws(()=>refresh({role:'power',email:'power@example.org'}),/administrator/);
});
