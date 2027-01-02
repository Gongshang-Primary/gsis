import {DatabaseSync} from 'node:sqlite';
import {Suite} from '../server/suite.mjs';
import {whatsapp,ownDuties} from '../server/wa.mjs';
import {readRoster,writeRoster} from '../server/suite-roster-storage.mjs';
import {display,emptyDay} from '../public/suite-roster-policy.js';
import {preferences,savePreferences,describe} from '../server/wa-settings.mjs';

export const date='2027-01-04', at=(clock='06:30',day=date)=>Date.parse(day+'T'+clock+':00+08:00');
export const ids=['away','both','move','cover','still','skip'];
const who=(id,role='user')=>({role,email:id+'@gsps.edu.sg'});
const admin=who('officer','admin');
export function school(t,opts={}){
 t?.mock.method(globalThis,'fetch',()=>{throw Error('Unexpected remote call')});
 t?.mock.timers.enable({apis:['Date'],now:at(opts.clock,opts.day)});
 const db=new DatabaseSync(':memory:'); t?.after(()=>db.close());
 const sql={exec(q,...args){const r=db.prepare(q).all(...args); r.toArray=()=>r.slice();return r}};
 const env={ADMIN_EMAILS:admin.email+',second@gsps.edu.sg',WHATSAPP_ACCESS_TOKEN:'fixture'};
 const suite=new Suite(sql,env);
 db.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT); CREATE TABLE publications(data TEXT); UPDATE wa_settings SET enabled=1');
 const contact=(id,patch={})=>sql.exec('INSERT OR REPLACE INTO contact_profiles VALUES(?,?)',id,JSON.stringify({
  directoryName:'Fixture '+id,email:who(id).email,mobile:'8000000'+ids.indexOf(id),directoryStatus:'Active',...patch}));
 ids.forEach(id=>contact(id));
 sql.exec("INSERT INTO publications VALUES(?)",JSON.stringify({name:"Fixture",revision:3,teachers:ids.map((id,i)=>({id:"source"+i,staffId:id,status:"Deploy",ttbName:"Fixture "+id}))}));
 const transactionSync=fn=>{db.exec('BEGIN');try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}};
 const service={sql,suite,env,ctx:{storage:{transactionSync}},async scheduleExpiry(){}};
 const call=(op,body={},id)=>{const user=id?who(id):admin;return whatsapp(service,user,{date,operation:op,expectedActor:user.email,...body},()=>{throw Error('No provider')})};
 const read=()=>readRoster(sql), write=data=>writeRoster(sql,data);
 const run=(op,body,user=admin)=>transactionSync(()=>suite.run('roster',op,user,{expectedActor:user.email,expectedRole:user.role,...body}));
 const day=emptyDay(date);
 day.staff=ids.map(id=>({id,name:'Fixture '+id,group:'EO',quota:'6',available:'0-16'}));
 day.lessons=ids.map((id,i)=>({id:'l'+i,subject:['Math','Drama','Art','Health','Science','Music'][i],
  teachers:[id],periods:['4-5','2','6','1','8','10'][i],className:(i+1)+'A'}));
 write({days:{[date]:day},onDuty:{[date]:[who('duty').email]},published:{},archive:[],runs:[],visibility:{}});
 const revision=()=>sql.exec("SELECT revision FROM suite_documents WHERE module='roster'")[0]?.revision??0;
 const plan=(action,b={})=>run('stapler',{action,date,revision:revision(),...b});
 const apply=(edit=l=>l)=>{
  const before=plan('read');
  const open=plan('acquire',{version:before.version,copyLessons:before.version===0});
  const command=s=>({date,version:s.version,revision:revision(),token:open.token,reviewedStarts:s.schoolPeriodStarts});
  const saved=plan('save',{...command(open),lessons:open.lessons.map(l=>edit({...l}))});
  const final=plan('confirm',command(saved));
  return run('save',{revision:revision(),data:{applyStapler:{...command(final),venueReview:final.venueImpact}}});
 };
 const absence=(skip='0-16',cover=true)=>{
  const data=read(), d=data.days[date];
  d.absences=cover?[{id:'a',staff:'away',periods:'4-5',note:'Private instruction'}]:[];
  if(skip)d.absences.push({id:'s',staff:'skip',periods:skip,note:'Private reason'});
  d.assignments=display(d).filter(r=>r.period===4||r.period===5).map(r=>({demandId:r.id,staffId:r.period===4?'both':'cover',origin:'manual'}));
  write(data);
 };
 const preview=(id,mode='changed')=>call('publicationPreview',{mode},id);
 const publish=(release,id)=>{
  const user=id?who(id):admin;
  const {revision,data}=suite.run('roster','state',user);
  const rows=display(data.days[date]);
  data.published[date]=rows;data.visibility[date]=true;
  data.archive.push({...release,rows,date,at:new Date().toISOString()});
  return run('save',{revision,data},user);
 };
 const ack=(id,publication)=>call('ack',{publication},id);
 const daily=(id,extra={})=>run('timetable',{type:'mine',date,weekly:true,daily:true,...extra},who(id));
 const own=id=>ownDuties(sql,read(),who(id).email)[date];
 const jobs=()=>sql.exec("SELECT payload FROM wa_jobs WHERE status='queued'").map(r=>JSON.parse(r.payload));
 const category=(enabled=true)=>{const prefs=preferences(sql);prefs.enabled=prefs.enabled.filter(k=>k!=='stapler_timetable');if(enabled)prefs.enabled.push('stapler_timetable');savePreferences(sql,prefs)};
 const move=l=>({...l,periods:({Drama:'3',Art:'7',Music:'11'})[l.subject]||l.periods});
 if(describe(sql).categories.some(c=>c.key==="stapler_timetable" && !c.enabled)) category();
 return {who,db,sql,service,run,plan,call,contact,read,write,revision,apply,move,absence,preview,publish,ack,daily,own,jobs,category};
}
