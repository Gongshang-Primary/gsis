import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { carryAcknowledgements } from '../server/suite-roster-ack.mjs';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';
import { schoolInterval } from '../public/roster-period-time.js';
import { whatsapp } from '../server/wa.mjs';

export const date='2027-01-04', staff='PrivateStaffID', other='OtherStaffID';
export const user={role:'user',email:'reader@gsps.edu.sg'};
export const admin={role:'admin',email:'admin@gsps.edu.sg'};
export const lesson=(period,subject='Art',extra={})=>({
  id:crypto.randomUUID(),period,subject,className:'4A',venue:'Studio',coverStaffId:staff,
  cover:'Private teacher',absentName:'Private absence',instruction:'Private example',...extra,
});
export const rule=(id,text,settings={})=>({id,text,periods:[],classes:[],levels:[],groups:[],enabled:true,...settings});
export const times=Array.from({length:17},(_,p)=>schoolInterval(defaultPeriodStarts,p));

export function historyFixture(t) {
  const db=new DatabaseSync(':memory:');
  t?.after(()=>db.close());
  const sql={exec(query,...params) {
    assert.ok(params.length<=100);
    const rows=db.prepare(query).all(...params);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:'admin@gsps.edu.sg,other@gsps.edu.sg'});
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  function contact(id,email,directoryStatus='Active',name='Duplicate name') {
    sql.exec('INSERT OR REPLACE INTO contact_profiles VALUES(?,?)',id,
      JSON.stringify({directoryName:name,directoryStatus,email}));
  }
  contact(staff,user.email);
  contact(other,admin.email);
  let revision=0, data={days:{},archive:[],visibility:{},published:{},exchange:{notes:[],requests:[]}};
  function save(next) {
    writeRoster(sql,next);
    carryAcknowledgements(sql,data,next);
    sql.exec("INSERT OR REPLACE INTO suite_documents VALUES ('roster',?,'{}')",++revision);
    data=next;
  }
  function publish(rows,rules=[],{day=date,visible=true,email=user.email,periodTimes=times,
      publishedAt=Date.now(),accountLinks=true}={}) {
    const id=crypto.randomUUID();
    const record={date:day,rows,id,at:'2001-01-01T12:00:00.000Z'};
    sql.exec('INSERT INTO roster_logs VALUES(?,?,?)',id,Number(visible),JSON.stringify({
      publishedAt,periodTimes,...(accountLinks && {accountLinks}),header:'Private sender',decisions:['Private reason']}));
    if (email) sql.exec('INSERT INTO roster_personal_links VALUES(?,?,?,?)',id,staff,email,'{}');
    sql.exec('INSERT INTO roster_personal_links VALUES(?,?,?,?)',id,other,admin.email,'{}');
    save({...data,days:{...data.days,[day]:{date:day,lessons:[],absences:[]}},
      visibility:{...data.visibility,[day]:visible},published:{...data.published,[day]:rows},
      archive:[...data.archive,record],customInstructions:rules});
    return id;
  }
  function visible(value,day=date) {
    if (value) sql.exec('UPDATE roster_logs SET shared=1 WHERE id=?',data.archive.findLast(r=>r.date===day).id);
    save({...data,visibility:{...data.visibility,[day]:value}});
  }
  const changes=()=>db.prepare('SELECT total_changes() AS n').get().n;
  function read(extra={},actor=user) {
    const before=changes();
    try {
      return suite.run('roster','personal-history',actor,{
        expectedActor:actor.email,expectedRole:actor.role,revision,...extra});
    } finally { assert.equal(changes(),before); }
  }
  const ack=publication=>whatsapp({sql,suite},user,{operation:'ack',date,publication,
    expectedActor:user.email},()=>assert.fail('Unexpected provider request'));
  return {read,publish,visible,sql,ack,contact,db,suite,get data(){return data},get revision(){return revision}};
}
