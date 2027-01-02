import {personalFixture,user,monday} from './roster-personal-fixture.mjs';
import {rememberBaseline} from '../server/roster-baselines.mjs';
import {emptyDay} from '../public/suite-roster-policy.js';
import {writeRoster} from '../server/suite-roster-storage.mjs';

const admin={role:'admin',email:'admin@gsps.edu.sg'};
const teacher='ReaderPrivate001', other='OtherPrivate002';
export function school(t,{meeting=false,threeGaps=false}={}) {
  const f=personalFixture(),days={},source=[];
  t.after(()=>f.db.close());
  for (let i=0;i<12;i++) {
    if (i===5 || i===6) continue;
    const date=new Date(Date.parse(monday)+86400000*i).toISOString().slice(0,10);
    source.push({date,week:i<5?'odd':'even'});
    const day=days[date]=emptyDay(date);
    day.staff=[{id:teacher,name:'Sam Lee'},{id:other,name:'Another teacher'}];
    if (meeting) day.staff.push({id:'EmptyPrivate003',name:'Third teacher'});
    for (const person of day.staff) Object.assign(person,{group:'EO',available:'',quota:'6'});
    day.lessons=[{id:'private_lesson',subject:i<5?'SS':'Art',periods:'1-2',className:'3P · SS group',
      teachers:[teacher],venue:'Hall'},{id:'second',subject:'Math',className:'4A',periods:'3',teachers:[other]}];
    if (threeGaps) day.lessons=['1-4','5-8','9-12','14-15'].map((periods,n)=>({
      id:'lesson'+n,periods,subject:'Music',className:'3P',teachers:[day.staff[n%3].id],
    }));
  }
  rememberBaseline(f.sql,admin,{date:monday,through:source.at(-1).date,week:'odd',days:source,
    staffIds:days[monday].staff.map(row=>row.id),maxPeriod:16},days);
  days[monday].lessons[0].subject='Unapplied private draft';
  days[monday].staff[0].available='0-16';
  days[monday].absences=[{id:'secret',staff:teacher,periods:'1',note:'Private reason'}];
  if (meeting) for (const d of Object.values(days)) {
    for (const person of d.staff) Object.assign(person,{available:'',quota:''});
  }
  writeRoster(f.sql,{days,archive:[],published:{},visibility:{},runs:[]});
  const get=(date=monday,more={})=>f.suite.run('roster','timetable',user,{date,expectedActor:user.email,...more});
  return {...f,get};
}

