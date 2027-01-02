import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { readRoster } from '../server/suite-roster-storage.mjs';
import { schedule } from '../public/suite-roster-policy.js';
import { updateChoice } from '../public/roster-tools.js';
import { providerAvailability } from '../server/roster-availability.mjs';

export const date='2099-01-05';
const admin={email:'admin@gsps.edu.sg',role:'admin'};
const teachers=['A','B','C'].map(id=>({id:'local'+id,staffId:id,ttbName:'Teacher '+id,status:'Deploy'}));

export function school(t,modifier,profile={},extra={}) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(text,...args) {
    const result=db.prepare(text).all(...args);
    result.toArray=()=>result.slice();
    return result;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const contacts=(changes={})=>sql.exec('INSERT OR REPLACE INTO contact_profiles VALUES(?,?)','B',
    JSON.stringify({directoryName:'Teacher B',email:'b@gsps.edu.sg',...changes}));
  contacts(profile);
  // Backup providers must also be current, uniquely linked contacts.
  for (const id of ['A','C']) sql.exec('INSERT INTO contact_profiles VALUES(?,?)',id,
    JSON.stringify({directoryName:'Teacher '+id,email:id.toLowerCase()+'@gsps.edu.sg'}));
  function publish(code) {
    sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify({
      groups:code?[{id:'group',short:code,employment:true}]:[],
      teachers:teachers.map(row=>row.staffId==='B'?{...row,employmentIds:code?'group':'',...extra}:row),
    }));
  }
  publish(modifier);
  const state=(user=admin)=>suite.run('roster','state',user);
  const save=data=>{
    const {revision}=state();
    db.exec('BEGIN');
    try {
      const result=suite.run('roster','save',admin,{expectedActor:admin.email,revision,data});
      db.exec('COMMIT');
      return result;
    } catch(error) {db.exec('ROLLBACK');throw error;}
  };
  const read=()=>readRoster(sql);
  const lessons=teachers.map(({staffId:id},i)=>({
    id:'l'+i,subject:'Math',className:'1'+id,periods:String([2,4,5][i]),teachers:[id],
  }));
  save({deployRevision:state().quotaInputs.revision,importBaseline:{date,week:'odd',staffIds:['A','B','C'],lessons}});
  const roster=read();
  const day=roster.days[date];
  for (const [i,person] of day.staff.entries()) Object.assign(person,{available:'0-16',quota:String(7-i)});
  day.absences=[{id:'away',staff:'A',periods:'2'}];
  save(roster);
  const current=()=>providerAvailability(sql)(read().days[date]);
  const manual=(id='B')=>{
    const data=read();
    updateChoice(data.days[date],schedule(day).demands[0].id,id,'','assign');
    return save(data);
  };
  return {sql,suite,read,state,publish,contacts,save,manual,current,admin};
}
