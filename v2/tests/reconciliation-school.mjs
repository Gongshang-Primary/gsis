import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { readRoster, writeRoster } from '../server/suite-roster-storage.mjs';
import { emptyDay } from '../public/suite-roster-policy.js';
import { reportedAway } from '../public/roster-confirm.js';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';

export const date='2099-01-09', until='2099-01-12';
export const actor=name=>({role:name==='admin'?'admin':'user',email:name+'@gsps.edu.sg'});
export const absent=(periods,more={})=>({date,alias:'a',periods,...more});

export function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const sql={exec(query,...args){
    const rows=db.prepare(query).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:actor('admin').email+',second@gsps.edu.sg'});
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const directory=['a','b','c'].map(name=>({id:'id'+name,name,email:actor(name).email}));
  for (const p of directory)
    sql.exec('INSERT INTO contact_profiles VALUES(?,?)',p.id,JSON.stringify({directoryName:p.name,email:p.email}));
  const day=emptyDay(date);
  day.staff=directory.map(({id,name})=>({id,name,group:'EO',available:'0-16',quota:'6'}));
  day.lessons=[{id:'math',subject:'Math',className:'2A',venue:'Room',periods:'1-6',teachers:['ida']}];
  writeRoster(sql,{days:{[date]:day},published:{},archive:[],runs:[]});
  const read=()=>readRoster(sql);
  const rows=()=>read().absenceCalendar || [];
  const run=(name,action,body)=>suite.run('roster',action,actor(name),body && {expectedActor:actor(name).email,...body});
  const submit=(input,name='a',extra={})=>run(name,'report',{revision:0,requestId:crypto.randomUUID(),absenceEntry:input,...extra});
  const preview=(input,name='a',before)=>run(name,'report-preview',{revision:0,absenceEntry:input,before});
  const review=(input,name='a',before)=>({...input,reconcile:preview(input,name,before).review});
  const away=()=>reportedAway(day,rows(),directory,defaultPeriodStarts);
  return {sql,suite,rows,read,submit,run,preview,review,away};
}

