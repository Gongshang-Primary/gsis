import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { recordAllocationLogs } from '../server/roster-allocation-log.mjs';
import { saveTimetable } from '../server/roster-public-timetable.mjs';
import { emptyDay, display } from '../public/suite-roster-policy.js';
import { defaultQuotaSettings } from '../public/roster-quota.js';

export const monday='2099-01-05', tuesday='2099-01-06', wednesday='2099-01-07';
export const owner={role:'user',email:'self@gsps.edu.sg'};
export const admin={role:'admin',email:'admin@gsps.edu.sg'};
const privateLabel='Private marker';

export function quotaFixture() {
  const db=new DatabaseSync(':memory:');
  const sql={exec(query,...args) {
    const rows=db.prepare(query).all(...args);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const plan={
    name:privateLabel,
    teachers:['first','second'].map((id,i)=>({id,staffId:'contact'+i,ttbName:privateLabel+i,
      status:'Deploy',manualOffload:i?'auto':'10',notes:privateLabel})),
    subjects:[{id:'EL',short:'English'}],loads:[{level:'P1',EL:'10'}],
    ip:{assignments:[{teacherId:'first',rowId:'1D',level:'P1',subjectId:'EL'}]},
    appointments:[], groups:[],
  };
  const deploy=()=>sql.exec('INSERT INTO publications VALUES(?)',JSON.stringify(plan));
  const contact=(id,email)=>sql.exec('INSERT OR REPLACE INTO contact_profiles VALUES(?,?)',id,
    JSON.stringify({email,directoryName:privateLabel,mobile:'98989898'}));
  deploy();
  contact('contact0',owner.email);
  contact('contact1','colleague@gsps.edu.sg');
  const data={days:{},archive:[],published:{},visibility:{},runs:[],quotaSettings:defaultQuotaSettings()};
  data.quotaSettings.siuePercent=100;
  function publish(date,opening,visible=true,periods='0,2') {
    const previous=structuredClone(data);
    const day=emptyDay(date);
    day.staff=['contact0','contact1'].map((id,i)=>({id,name:privateLabel+i,group:'EO',quota:i?'12':opening,available:'0-16'}));
    if (periods) {
      day.lessons=[{id:'one',className:'1T',subject:'Math',teachers:['contact1'],periods}];
      day.absences=[{id:'away',staff:'contact1',periods}];
      day.assignments=display(day).map(r=>({demandId:r.id,staffId:'contact0',origin:'manual'}));
    }
    const rows=display(day);
    const id=crypto.randomUUID();
    data.days[date]=day;
    data.archive.push({date,id,rows,at:new Date().toISOString()});
    data.published[date]=rows;
    data.visibility[date]=visible;
    saveTimetable(sql,previous,data);
    recordAllocationLogs(sql,previous,data,admin,data.archive.length,{});
    writeRoster(sql,data);
    return id;
  }
  const read=(date=monday,user=owner,override={})=>suite.run('roster','personal-quota',user,{
    date,expectedActor:user.email,expectedRole:user.role,revision:0,...override,
  });
  return {sql,plan,deploy,data,contact,publish,read,suite,close:()=>db.close()};
}
