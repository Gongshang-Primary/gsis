import {personalFixture,monday as date} from './roster-personal-fixture.mjs';
import {stapler,applyStapler} from '../server/roster-stapler.mjs';
import {writeRoster} from '../server/suite-roster-storage.mjs';
import {rememberBaseline} from '../server/roster-baselines.mjs';
import {savePreferences,preferences} from '../server/wa-settings.mjs';
import {recordAllocationLogs} from '../server/roster-allocation-log.mjs';
import {saveTimetable} from '../server/roster-public-timetable.mjs';
import {emptyDay,display} from '../public/suite-roster-policy.js';
const actor={email:'admin@gsps.edu.sg',role:'admin'};
const now=Date.parse(date+'T05:30:00+08:00');

// Keep the real planner aliases and publication links. Two Contacts have
// the same display name but only one teaches Morning.
export function appliedFixture(){
  const fixture=personalFixture(),{sql}=fixture;
  function publish({mode,move=true,beforePublish,starter,releaseRelief=true}={}){
    const id='ReaderPrivate001';
    const data={days:{[date]:{...emptyDay(date),staff:['OtherPrivate002',id,'EmptyPrivate003'].map(id=>({
      id,name:id==='OtherPrivate002'?'Another teacher':id==='EmptyPrivate003'?'Samuel Lee':'Sam Lee',group:'EO',quota:'5',available:'0-16'})),
      lessons:['Morning','Art','Science','Math'].map((subject,i)=>({id:'lesson'+i,periods:String(i),teachers:[id],className:'4A',subject})).concat(
        {id:'else',periods:'2',teachers:['OtherPrivate002'],className:'4B',subject:'Private lesson'})}},
      archive:[],runs:[],published:{},onDuty:{},visibility:{}};
    if (starter) {
      const day=data.days[date];
      rememberBaseline(sql,actor,{date,week:'odd',staffIds:day.staff.map(person=>person.id)},data.days);
      day.lessons[3].subject='Drama';
    }
    writeRoster(sql,data);
    function retime(){
      const prefs=preferences(sql),starts=prefs.timing.periodStarts;
      if(mode==='whole period'){
        for(let n=0;n<17;n++)starts[n]=String(7+Math.floor((n+1)/2)).padStart(2,'0')+((n+1)%2?':30':':00');
      }else starts[2]='08:05';
      savePreferences(sql,prefs);
    }
    const command=(action,body={})=>stapler(sql,actor,{date,action,revision:1,...body},1,now);
    const choice=starter==='upload' ? {upload:command('read').upload} : {};
    const init=command('acquire',{version:0,copyLessons:true,...choice});
    const {token}=init;
    const lessons=init.lessons.map(l=>l.subject!=='Math' ? l :
      starter ? {...l,subject:'Drama'} : move ? {...l,periods:'5'} : l);
    const save=command('save',{token,version:0,lessons,reviewedStarts:init.schoolPeriodStarts});
    const final=command('confirm',{token,version:save.version,reviewedStarts:init.schoolPeriodStarts});
    if(mode==='before apply')retime();
    const reviewed=command('read');
    const applied=applyStapler(sql,data,actor,{date,version:final.version,revision:1,token,reviewedStarts:reviewed.schoolPeriodStarts},1,now);
    writeRoster(sql,applied);
    if (!releaseRelief) return {init,data:applied};
    if(mode==='whole period'||mode==='end and start')retime();
    const rows=display(applied.days[date]);
    const release={date,id:crypto.randomUUID(),rows,at:new Date(now).toISOString()};
    const next={...applied,archive:[release],published:{[date]:rows},visibility:{[date]:true}};
    recordAllocationLogs(sql,applied,next,actor,2,next);
    beforePublish?.(sql);
    saveTimetable(sql,applied,next);writeRoster(sql,next);
    if(mode==='after publication')retime();

    return {init,release,data:next};
  }
  return {...fixture,publish};
}
