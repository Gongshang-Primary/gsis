import { DatabaseSync } from 'node:sqlite';
import { Suite } from '../server/suite.mjs';
import { saveTimetable } from '../server/roster-public-timetable.mjs';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { display,emptyDay } from '../public/suite-roster-policy.js';
import { defaultPeriodStarts } from '../server/wa-roster.mjs';
import { schoolInterval } from '../public/roster-period-time.js';

export const saturday='2027-01-02', monday='2027-01-04';
export const user={role:'user',email:'reader@gsps.edu.sg'};

export function personalFixture() {
  const db=new DatabaseSync(':memory:');
  const sql={exec(query,...params) {
    const rows=db.prepare(query).all(...params);
    rows.toArray=()=>rows.slice();
    return rows;
  }};
  const suite=new Suite(sql,{ADMIN_EMAILS:'admin@gsps.edu.sg,other@gsps.edu.sg'});
  db.exec('CREATE TABLE publications(data TEXT); CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  const contact=(id,email,name='Sam Lee',directoryStatus='Active')=>sql.exec(
    'INSERT OR REPLACE INTO contact_profiles VALUES(?,?)',id,JSON.stringify({directoryName:name,directoryStatus,email}));
  contact('ReaderPrivate001',user.email);
  contact('OtherPrivate002','otherstaff@gsps.edu.sg','Another teacher');
  contact('EmptyPrivate003','empty@gsps.edu.sg','Sam Lee');
  const read=(date=monday,who=user,extra={})=>suite.run('roster','timetable',who,{
    expectedActor:who.email,expectedRole:who.role,type:'mine',weekly:true,daily:true,date,...extra});
  function publish({visible=true,stapler=false,original=true,clock=true,extended=false}={}) {
    const day=emptyDay(monday);
    day.staff=['ReaderPrivate001','OtherPrivate002','EmptyPrivate003'].map(id=>({
      id,name:'Private source '+id,group:'EO',quota:'5',available:'0-16',
    }));
    day.lessons=[
      {id:'a',teachers:['ReaderPrivate001'],subject:'Math',className:'4A',venue:'Library',periods:'0-1'},
      {id:'x',teachers:['OtherPrivate002'],subject:'Relief Art',className:'4B',venue:'Studio',periods:'3'},
      {id:'y',teachers:['OtherPrivate002'],subject:'Never visible',className:'4C',periods:extended?'18':'5'},
    ];
    if (stapler) {
      if (original) {
        db.exec('CREATE TABLE stapler_applied(day TEXT); CREATE TABLE stapler_chunks(day TEXT, version INTEGER, seq INTEGER, content TEXT)');
        sql.exec('INSERT INTO stapler_applied VALUES (?)',monday);
        sql.exec('INSERT INTO stapler_chunks VALUES (?,0,0,?)',monday,JSON.stringify(day));
      }
      day.staplerDate=monday;
      day.lessons[0].subject='Switched Science';
      day.lessons[0].periods='1,16';
    }
    day.absences=[{id:'away',staff:'ReaderPrivate001',periods:'1',note:'Private medical reason'},
      {id:'other',staff:'OtherPrivate002',periods:'3',note:'Other private reason'}];
    day.assignments=[{staffId:'ReaderPrivate001',origin:'manual',demandId:display(day).find(r=>r.period===3).id}];
    const rows=display(day), id=crypto.randomUUID();
    const data={days:{[monday]:day},runs:[],visibility:{[monday]:visible},published:{[monday]:rows},
      archive:[{id,date:monday,rows,at:'2027-01-01T21:00:00Z'}]};
    saveTimetable(sql,{},data);
    const bells={...defaultPeriodStarts,1:'07:40',16:'23:50'};
    const periodTimes=Array.from({length:17},(_,n)=>schoolInterval(bells,n));
    sql.exec('INSERT INTO roster_logs VALUES(?,?,?)',id,Number(visible),JSON.stringify({
      accountLinks:true,...(clock && {periodTimes})}));
    day.lessons[0].subject='Private draft only';
    day.absences=[];
    writeRoster(sql,data);
    return {id,data};
  }
  return {db,sql,suite,read,publish,contact,state:who=>suite.run('roster','state',who)};
}
