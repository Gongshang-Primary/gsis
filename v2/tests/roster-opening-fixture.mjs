import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';
import { writeRoster } from '../server/suite-roster-storage.mjs';

export const date = '2099-01-05';
export const actor = (id,role='user') => ({email:id+'@gsps.edu.sg',role});
export const admin=actor('admin','admin'), duty=actor('duty');

export function openingFixture(rows,patch={}) {
  const db = new DatabaseSync(':memory:');
  const sql = {exec(query,...params) {
    const rows = db.prepare(query).all(...params);
    rows.toArray = () => rows.slice();
    return rows;
  }};
  const suite = new Suite(sql, {ADMIN_EMAILS:'admin@gsps.edu.sg,second@gsps.edu.sg'});
  db.exec("CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT); INSERT INTO suite_documents VALUES ('roster',0,'{}')");
  const day = emptyDay(date);
  day.staff = ['A','B','C'].map(id=>({id,name:'Staff '+id,group:'EO',available:'1-12',quota:'5'}));
  day.lessons = [{id:'lesson',className:'1A',subject:'Math',periods:'2-4',teachers:['A']}];
  day.absences = [{id:'out',staff:'A',periods:'2-4'}];
  Object.assign(day.staff[0],patch);
  writeRoster(sql,{days:{[date]:day},runs:[],published:rows?{[date]:rows}:{},onDuty:{[date]:[duty.email]}});
  const storage = {sql,transactionSync(fn) {
    db.exec('BEGIN');
    try { const result=fn(); db.exec('COMMIT'); return result; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }};
  const request=(user,action,body)=>storage.transactionSync(()=>suite.run('roster',action,user,body));
  const command=(user,action,body)=>request(user,action,body && {expectedActor:user.email,...body});
  const save=(user,data,revision=0)=>command(user,'save',{data,revision});
  return {sql,request,command,save,close:()=>db.close()};
}
