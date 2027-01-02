import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { display, emptyDay } from '../public/suite-roster-policy.js';
import { writeRoster } from '../server/suite-roster-storage.mjs';
import { teacherPattern, publishedTimetable, saveTimetable } from '../server/roster-public-timetable.mjs';

const date = '2099-01-05', other = '2099-01-06';
function school(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const reads = [];
  const sql = {exec(query,...values) {
    if (query.startsWith('SELECT') && query.includes('FROM suite_roster_data')) reads.push(values);
    return db.prepare(query).all(...values);
  }};
  function save(before,data,release = false) {
    db.exec('BEGIN');
    try {
      saveTimetable(sql,before,data,release);
      writeRoster(sql,data);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return {sql,reads,save,read:(d=date)=>publishedTimetable(sql,d)};
}
function draft(d = date) {
  const day = emptyDay(d);
  day.staff = ['A','B','C','D'].map(letter=>({
    id:'private_'+letter,name:'Name '+letter,available:'0-16',group:'EO',quota:'6',
    email:'private@gsps.edu.sg',mobile:'90000000',annual:17,
  }));
  day.lessons = [
    {id:'private_l1',className:'4A',subject:'Math',venue:'Room',periods:'0-1',
      teachers:['private_A','private_B'],note:'Private note'},
    {id:'private_l2',className:'TG 1',subject:'Art',periods:'3,5',teachers:['private_B'],suspended:true},
  ];
  day.absences = [{id:'private_a',staff:'private_A',periods:'1',note:'Private reason'}];
  day.assignments = [{demandId:display(day)[0].id,staffId:'private_C',origin:'manual',overrideReason:'Private'}];
  return day;
}
function publish(before,day,visible = true) {
  const rows = display(day), date = day.date;
  return {...before,
    days:{...before.days,[date]:day},
    archive:[...(before.archive || []),{date,id:crypto.randomUUID(),at:new Date().toISOString(),rows}],
    published:{...before.published,[date]:rows},
    visibility:{...before.visibility,[date]:visible},
  };
}

test('teacher and class views receive only dated timetable aliases and lesson fields', t => {
  const {sql,save,read,reads} = school(t);
  const first = publish({},draft());
  const data = publish(first,draft(other));
  save({},first);
  save(first,data);
  reads.length = 0;
  const {day} = read();
  const [a,b] = day.staff.map(p=>p.id);
  assert.notEqual(a,b);
  assert.deepEqual(day,{date,staff:[{id:a,name:'Name A'},{id:b,name:'Name B'}],lessons:[
    {className:'4A',subject:'Math',venue:'Room',periods:'0-1',teachers:[a,b],suspended:false},
    {className:'TG 1',subject:'Art',venue:'',periods:'3,5',teachers:[b],suspended:true},
  ]});
  assert.deepEqual(reads,[['index']]);
  assert.deepEqual(read().day,day);
  assert.ok(read(other).day.staff.every(p=>![a,b].includes(p.id)));
  const stored = sql.exec('SELECT content FROM roster_public_timetables').map(row=>row.content).join('');
  assert.doesNotMatch(stored,/private|Name [CD]|quota|available|email|absence|override|manual|90000000|annual/i);
  day.staff[0].name = 'Changed locally';
  assert.equal(read().day.staff[0].name,'Name A');
});

test('visibility and the latest publication are rechecked. No snapshot can be inferred from a draft', t => {
  const {sql,save,read} = school(t);
  assert.deepEqual(read(),{day:null});
  const old = publish({},draft());
  writeRoster(sql,old);
  assert.deepEqual(read(),{day:null});
  const hidden = publish(old,draft(),false);
  save(old,hidden);
  assert.deepEqual(read(),{day:null});
  const reveal = structuredClone(hidden);
  reveal.visibility[date] = true;
  reveal.days[date].staff[0].name = 'Draft name';
  reveal.days[date].lessons[0].venue = 'Draft room';
  save(hidden,reveal);
  assert.equal(read().day.lessons[0].venue,'Room');
  assert.equal(read().day.staff[0].name,'Name A');
  const again = publish(reveal,reveal.days[date]);
  save(reveal,again);
  assert.equal(read().day.lessons[0].venue,'Draft room');
  const hide = {...again,visibility:{[date]:false}};
  save(again,hide);
  assert.deepEqual(read(),{day:null});
  writeRoster(sql,publish(hide,draft()));
  assert.deepEqual(read(),{day:null});
});

test('release reuses the correct dated snapshot even when hidden. Legacy releases stay unavailable', t => {
  for (const legacy of [false,true]) {
    const {sql,save,read} = school(t);
    const first = publish({},draft(),false);
    if (legacy) writeRoster(sql,first);
    else save({},first);
    const prior = publish(first,draft(other));
    save(first,prior);
    const changed = structuredClone(prior.days[date]);
    changed.absences = changed.assignments = [];
    changed.lessons[0].subject = 'New draft subject';
    changed.staff[0].name = 'New draft name';
    const release = publish(prior,changed,false);
    save(prior,release,true);
    assert.deepEqual(read(),{day:null});
    const reveal = {...release,visibility:{[date]:true}};
    save(release,reveal);
    if (legacy) assert.deepEqual(read(),{day:null});
    else {
      assert.equal(read().day.date,date);
      assert.equal(read().day.staff[0].name,'Name A');
      assert.equal(read().day.lessons[0].subject,'Math');
    }
  }
});

test('reject invalid requests before storage access and mismatched publications before snapshotting', t => {
  const {save,read,reads} = school(t);
  for (const d of ['2099-02-29','2099-00-07','2099-01-05T00:00:00Z','1/5/99',null,{},[date]])
    assert.throws(()=>read(d),{status:400});
  assert.deepEqual(reads,[]);
  const first = publish({},draft());
  save({},first);
  const bad = publish(first,draft());
  bad.archive.at(-1).rows = [];
  assert.throws(()=>save(first,bad),{status:409});
  bad.published[date] = [];
  assert.throws(()=>save(first,bad),{status:409});
  assert.equal(read().day.staff.length,2);
  assert.throws(()=>save(first,publish(bad,draft())),{status:409});
});

test('large Unicode snapshots are chunked, missing chunks fail closed and storage failures roll back', t => {
  const {sql,save,read} = school(t);
  const original = publish({},draft());
  save({},original);
  const day = draft();
  const venue = '🌿'.repeat(59);
  for (let n=0;n<1800;n++) day.lessons.push({...day.lessons[1],id:'extra'+n,venue});
  const next = publish(original,day);
  sql.exec("CREATE TRIGGER fail_write BEFORE INSERT ON roster_public_timetables WHEN NEW.seq=1 BEGIN SELECT RAISE(ABORT,'storage unavailable'); END");
  assert.throws(()=>save(original,next),/storage unavailable/);
  assert.equal(sql.exec('SELECT count(*) AS n FROM roster_public_timetables')[0].n,1);
  assert.equal(read().day.lessons.length,2);
  sql.exec('DROP TRIGGER fail_write');
  save(original,next);
  const {lessons} = read().day;
  assert.equal(lessons.length,1802);
  assert.ok(lessons.slice(2).every(l=>l.venue===venue));
  sql.exec('DELETE FROM roster_public_timetables WHERE publication=? AND seq=1',next.archive.at(-1).id);
  assert.deepEqual(read(),{day:null});
});

test('Suite.run checks the actor and preserves the published timetable through a private draft and release', async t => {
  const { Suite } = await import('../server/suite.mjs');
  const {sql:storage} = school(t);
  const sql = {exec(query,...params) {
    const rows = storage.exec(query,...params);
    rows.toArray = () => rows.slice();
    return rows;
  }};
  const admin = {role:'admin',email:'admin@gsps.edu.sg'};
  const reader = {role:'user',email:'reader@gsps.edu.sg'};
  const suite = new Suite(sql,{ADMIN_EMAILS:admin.email+',second@gsps.edu.sg'});
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  writeRoster(sql,{days:{[date]:draft()},archive:[],published:{},runs:[],visibility:{}});
  const read = (expectedActor = reader.email) => suite.run('roster','timetable',reader,{expectedActor,date});
  const save = (data,revision) => suite.run('roster','save',admin,{expectedActor:admin.email,revision,data});
  assert.deepEqual(read(),{day:null});
  assert.throws(()=>read(admin.email),{status:403});
  const state = suite.run('roster','state',admin);
  const first = save(publish(state.data,state.data.days[date]),state.revision);
  const published = read();
  assert.deepEqual(published.day.staff.map(p=>p.name),['Name A','Name B']);
  assert.equal(published.day.lessons[0].venue,'Room');
  first.data.days[date].lessons[0].venue = 'Private draft room';
  const edited = save(first.data,first.revision);
  assert.deepEqual(read(),published);
  const released = save({releaseAbsence:{date,id:'private_a',periods:[1],confirmed:true}},edited.revision);
  assert.deepEqual(released.data.published[date],[]);
  assert.deepEqual(read(),published);
});

test('teacher weeks use saved parity and never expose hidden rows', async t => {
  const {rememberBaseline} = await import('../server/roster-baselines.mjs');
  const {sql,save} = school(t);
  const next='2099-01-12';
  const first=publish({},draft());
  const second=publish(first,draft(next),false);
  save({},first);
  save(first,second);
  const admin={role:'admin',email:'admin@gsps.edu.sg'};
  rememberBaseline(sql,admin,{date,through:next,week:'even',staffIds:first.days[date].staff.map(s=>s.id),
    days:[{date,week:'even'},{date:next,week:'odd'}]},second.days);
  const full=teacherPattern(sql,admin,date,'Name A');
  assert.deepEqual(full.days.map(d=>d.week),['even','odd']);
  const staff=teacherPattern(sql,{role:'staff'},date,'Name A');
  assert.deepEqual(staff.days.map(d=>d.week),['even']);
  assert.equal(JSON.stringify(staff).includes('private'),false);
  assert.deepEqual(teacherPattern(sql,{role:'staff'},next,'Name A').days,[]);
});

test('an applied STAPLER day retains its original period for comparison', t => {
  const {sql,save,mine} = personalSchool(t);
  const day=draft();
  day.staplerDate=date;
  sql.exec('CREATE TABLE stapler_applied(day TEXT)');
  sql.exec('INSERT INTO stapler_applied VALUES(?)',date);
  sql.exec('CREATE TABLE stapler_chunks(day TEXT, version INTEGER, seq INTEGER, content TEXT)');
  sql.exec('INSERT INTO stapler_chunks VALUES(?,0,0,?)',date,JSON.stringify(day));
  day.lessons[0].subject='Special programme';
  day.staff.reverse(); // The teacher's public alias differs between the two grids.
  save({},publish({},day));
  const result=teacherPattern(sql,{role:'staff'},date,'Name A');
  assert.equal(result.active,true);
  assert.equal(result.days[0].lessons[0].subject,'Math');
  assert.equal(publishedTimetable(sql,date).day.lessons[0].subject,'Special programme');
  const own=mine().day;
  assert.deepEqual(own.baseline.map(l=>l.subject),['Math']);
  assert.deepEqual(own.lessons.map(l=>l.subject),['Special programme']);
  assert.deepEqual(mine('b').day.lessons.map(l=>l.subject),['Special programme','Art']);
});

async function sparseWeeks(t, monday='4A · Red') {
  const {rememberBaseline}=await import('../server/roster-baselines.mjs');
  const {sql,save,read}=school(t);
  const admin={role:'admin',email:'admin@gsps.edu.sg'};
  const reader={role:'user',email:'user@gsps.edu.sg'};
  const sources=[];
  let state={};
  // Monday is taught in both parities. Tuesday has lessons for another class.
  // Wednesday has a real publication which is withheld from ordinary staff.
  for (const n of [5,6,7,12,13,14]) {
    const date='2099-01-'+String(n).padStart(2,'0');
    const day=draft(date);
    const weekday=new Date(date).getUTCDay();
    day.assignments=[];
    day.absences=[];
    day.lessons=[{...day.lessons[0],
      className:['',monday,'5B · Green','6C · Blue'][weekday],
      subject:['','Science','English','Hidden'][weekday],
      teachers:[weekday===1?'private_A':'private_B']}];
    const next=publish(state,day,weekday!==3);
    save(state,next);
    state=next;
    sources.push({date,week:n<12?'odd':'even'});
  }
  rememberBaseline(sql,admin,{date,through:sources.at(-1).date,week:'odd',
    staffIds:state.days[date].staff.map(person=>person.id),days:sources},state.days);
  const pattern=(type,name,user=reader)=>teacherPattern(sql,user,other,name,type);
  return {admin,reader,pattern,read};
}

test('Known classes and TGs keep empty authorised weekdays without revealing a hidden publication',async t=>{
  const {pattern}=await sparseWeeks(t);
  for (const [type,name] of [['class','4A'],['tg','4A · Red']]) {
    const {days}=pattern(type,name);
    for (const week of ['odd','even']) {
      const visible=days.filter(day=>day.week===week);
      assert.equal(visible.length,2);
      assert.equal(visible.find(day=>new Date(day.date).getUTCDay()===1).lessons[0].subject,'Science');
      const tuesday=visible.find(day=>new Date(day.date).getUTCDay()===2);
      assert.deepEqual(tuesday.staff,[]);
      assert.deepEqual(tuesday.lessons,[]);
    }
    assert.doesNotMatch(JSON.stringify(days),/English|Hidden|private|Name B|2099-01-07|2099-01-14/);
  }
  for (const [type,name] of [['tg','6C · Blue'],['class','6C'],['class','Unknown'],['tg','Unknown']])
    assert.deepEqual(pattern(type,name).days,[]);
});

test('Only administrator bulk weeks retain all imported teachers, including those with no lessons',async t=>{
  const {admin,pattern,read}=await sparseWeeks(t);
  const bulk=pattern('all',undefined,admin);
  assert.equal(bulk.days.length,6);
  for (const day of bulk.days) {
    assert.deepEqual(day.staff.map(p=>p.name),['Name A','Name B','Name C','Name D']);
    assert.ok(day.lessons.every(l=>l.teachers.every(id=>day.staff.some(p=>p.id===id))));
  }
  assert.doesNotMatch(JSON.stringify(bulk),/private|available|email|quota|mobile/);
  assert.throws(()=>pattern('all'),{status:403});
  assert.deepEqual(pattern('teacher','Name C').days,[]);
  assert.deepEqual(pattern('directory').names.teacher.sort(),['Name A','Name B']);
  assert.deepEqual(read(other).day.staff.map(p=>p.name),['Name B']);
  assert.deepEqual(pattern('teacher','Name A').days.map(day=>day.week),['odd','even']);
  const empty=pattern('teacher','Name A',admin).days.filter(day=>new Date(day.date).getUTCDay()===2);
  assert.deepEqual(empty.map(day=>day.lessons),[[],[]]);
});

test('Both member classes and the exact group find the same lesson through both weeks',async t=>{
  const {admin,reader,pattern}=await sparseWeeks(t,'4A, Band · Blue Team');
  for (const user of [admin,reader]) {
    const {names}=pattern('directory',undefined,user);
    assert.ok(names.class.includes('4A') && names.class.includes('Band'));
    assert.ok(!names.class.includes('4A, Band'));
    assert.ok(names.tg.includes('4A/Band · Blue Team') && !names.tg.includes('Band'));
    for (const [type,name] of [['class','4A'],['class','Band'],['tg','4A/Band · Blue Team']]) {
      const slots=pattern(type,name,user).days.filter(d=>d.lessons.length);
      assert.deepEqual(slots.map(d=>d.week),['odd','even']);
      assert.ok(slots.every(d=>d.lessons.length===1 && d.lessons[0].subject==='Science'));
    }
  }
});

test('Published TG only cards never create classes and teacher snapshots keep their scope',t=>{
  const {sql,save,read}=school(t);
  const day=draft();
  day.lessons[0].groupOnly=true;
  save({},publish({},day));
  const pattern=(type,name)=>teacherPattern(sql,{role:'user'},date,name,type);
  assert.equal(read().day.lessons[0].groupOnly,true);
  assert.deepEqual(pattern('directory').names.class,['TG 1']);
  assert.deepEqual(pattern('directory').names.tg,['Unspecified level · 4A']);
  assert.deepEqual(pattern('class','4A').days,[]);
  for (const [type,name] of [['teacher','Name A'],['tg','Unspecified level · 4A']]) {
    const output=pattern(type,name);
    assert.equal(output.days[0].lessons[0].groupOnly,true);
    assert.doesNotMatch(JSON.stringify(output),/private/i);
  }
});

test('Published TG directory scopes interventions, joins numbered language groups by level and excludes placeholders',t=>{
  const {sql,save}=school(t);
  const day=draft();
  day.assignments=[];
  day.absences=[];
  day.lessons=[
    ['4A · Blue','Art'],['5B · Blue','Music'],['4A','Math'],['4A','Science',true],
    ['4A · CL1','Chinese A'],['Pri 4B, 4C · CL1','Chinese B'],['5B · CL1','Chinese C'],
    ['P6A/4C · ML2 support','Malay'],['P4A, 4B · TL2','Tamil'],
    ['4A · whole class','English'],['5B · Red','Form'],['4A · SC','Science'],
    ['5B · Hall, Class','PE'],['5B · EL','Reading'],['5B · .','Art'],
    ['5A; 4B · Red','Art'],['4B;5A · ML1','Malay'],
  ].map(([className,subject,groupOnly],i)=>({
    id:'card'+i,className,subject,periods:String(i),teachers:['private_A'],...(groupOnly?{groupOnly}:{}),
  }));
  save({},publish({},day));
  const pattern=(type,name)=>teacherPattern(sql,{role:'user'},date,name,type);
  const subjects=(name,type='tg')=>pattern(type,name).days.flatMap(day=>day.lessons.map(l=>l.subject));
  assert.deepEqual(pattern('directory').names.tg,[
    '4A · Blue','5B · Blue','Unspecified level · 4A','P4 · CL1','P5 · CL1','P4/P6 · ML2 support','P4 · TL2',
    '4B/5A · Red','P4/P5 · ML1',
  ]);
  assert.deepEqual(subjects('Blue'),[]);
  assert.deepEqual(subjects('4A'),[]);
  assert.deepEqual(subjects('4A · Blue'),['Art']);
  assert.deepEqual(subjects('5B · Blue'),['Music']);
  assert.deepEqual(subjects('P4 · CL1'),['Chinese A','Chinese B']);
  assert.deepEqual(subjects('P5 · CL1'),['Chinese C']);
  assert.deepEqual(subjects('Unspecified level · 4A'),['Science']);
  assert.deepEqual(subjects('4A','class'),['Art','Math','Chinese A','English','Science']);
});

test('A published blank date opens its weekly directory without exposing hidden dates or unused staff',async t=>{
  const {rememberBaseline}=await import('../server/roster-baselines.mjs');
  const {sql,save}=school(t);
  const admin={role:'admin',email:'admin@gsps.edu.sg'},reader={role:'user'};
  const source=[];
  let state={};
  for (const [d,week,cls] of [[date,'odd','4A'],[other,'odd',''],['2099-01-07','odd','5B'],['2099-01-12','even','4B']]) {
    const day=draft(d);
    day.assignments=[];
    day.absences=[];
    day.lessons=cls?[{...day.lessons[0],className:cls+' · CL1',teachers:['private_A']}]:[];
    const next=publish(state,day,cls!=='5B');
    save(state,next);
    state=next;
    source.push({date:d,week});
  }
  rememberBaseline(sql,admin,{date,through:'2099-01-12',week:'odd',staffIds:state.days[date].staff.map(p=>p.id),
    days:source},state.days);
  const directory=()=>teacherPattern(sql,reader,other,undefined,'directory');
  assert.deepEqual(directory().names,{teacher:['Name A'],class:['4A','4B'],tg:['P4 · CL1']});
  const result=teacherPattern(sql,reader,other,'P4 · CL1','tg');
  assert.equal(result.week,'odd');
  assert.deepEqual(result.days.map(d=>[d.date,d.week,d.lessons.length]),[
    [other,'odd',0],[date,'odd',1],['2099-01-12','even',1],
  ]);
  assert.doesNotMatch(JSON.stringify(result),/private|Name [BCD]|5B|2099-01-07/);
  save(state,{...state,visibility:{...state.visibility,[other]:false}});
  assert.deepEqual(directory().names,{teacher:[],class:[],tg:[]});
  assert.deepEqual(teacherPattern(sql,reader,other,'P4 · CL1','tg'),{days:[]});
});

test('A reused baseline grants staff only frozen target dates even if an original date is separately visible',async t=>{
  const {rememberBaseline}=await import('../server/roster-baselines.mjs');
  const {sql,save}=school(t);
  const admin={role:'admin',email:'admin@gsps.edu.sg'},reader={role:'user'};
  const original='2099-01-12',target='2099-01-19';
  let state={};
  for (const [d,cls,subject] of [[date,'4A · Red','Science'],[original,'5B · Blue','Archive'],[target,'4A · Red','Published lesson']]) {
    const day=draft(d);
    day.assignments=[];
    day.absences=[];
    day.lessons=[{...day.lessons[0],className:cls,subject,teachers:['private_A']}];
    const next=publish(state,day);
    save(state,next);
    state=next;
  }
  rememberBaseline(sql,admin,{date,through:original,week:'odd',staffIds:state.days[date].staff.map(p=>p.id),
    days:[{date,week:'odd'},{date:original,week:'even'}]},state.days);
  const [{id}]=sql.exec('SELECT id FROM roster_baselines');
  sql.exec('INSERT INTO roster_baseline_reuse VALUES(?,?,?,?)',target,id,date,'example');
  const draftState=structuredClone(state);
  draftState.days[target].lessons[0].subject='Later draft';
  save(state,draftState);
  const pattern=(type,name,user=reader)=>teacherPattern(sql,user,target,name,type);
  assert.deepEqual(pattern('directory').names,{teacher:['Name A'],class:['4A'],tg:['4A · Red']});
  for (const [type,name] of [['class','4A'],['tg','4A · Red'],['teacher','Name A']]) {
    const result=pattern(type,name);
    assert.deepEqual(result.days.map(day=>day.date),[target]);
    assert.equal(result.days[0].lessons[0].subject,'Published lesson');
    assert.doesNotMatch(JSON.stringify(result),/private|Archive|Later draft|Science/);
  }
  assert.deepEqual(pattern('tg','5B · Blue').days,[]);
  assert.deepEqual(pattern('all',undefined,admin).days.map(day=>[day.week,day.lessons[0].subject]),
    [['odd','Science'],['even','Archive']]);
});

function personalSchool(t) {
  const schoolState = school(t);
  const {sql} = schoolState;
  sql.exec('CREATE TABLE publications(data TEXT)');
  sql.exec('CREATE TABLE contact_profiles(staff TEXT PRIMARY KEY,data TEXT)');
  function contact(suffix,email,directoryStatus='Active') {
    sql.exec('INSERT OR REPLACE INTO contact_profiles VALUES (?,?)','private_'+suffix,
      JSON.stringify({email,directoryStatus,directoryName:'Same name'}));
  }
  contact('A','a@gsps.edu.sg');
  contact('B','b@gsps.edu.sg');
  contact('C','c@gsps.edu.sg','Inactive');
  const mine = (who='a', role='user', name) =>
    teacherPattern(sql,{role,email:who+'@gsps.edu.sg'},date,name,'mine');
  return {...schoolState,contact,mine};
}

test('My timetable matches only an original active account and the exact visible snapshot, even for managers',t=>{
  const {save,mine,contact,read}=personalSchool(t);
  const day=draft();
  const hidden=publish({},day,false);
  save({},hidden);
  for (const role of ['user','admin','power']) assert.deepEqual(mine('a',role),{day:null});
  const visible=structuredClone(hidden);
  visible.visibility[date]=true;
  visible.days[date].lessons[0].subject='Private draft';
  save(hidden,visible);
  const own=mine();
  assert.deepEqual(own,{publication:visible.archive[0].id,day:{date,absent:[1],lessons:[
    {className:'4A',subject:'Math',venue:'Room',periods:'0-1',suspended:false},
  ]}});
  assert.doesNotMatch(JSON.stringify(own),/private|teacher|"name"|Art|TG 1|@|90000000/i);
  assert.equal(mine('b').day.lessons.length,2);
  assert.deepEqual(mine('b').day.absent,[]);
  assert.deepEqual(mine('a','admin'),own);
  for (const role of ['user','power','admin']) assert.throws(()=>mine('a',role,'Name B'),{status:403});
  assert.deepEqual(mine('unmapped'),{day:null});
  assert.deepEqual(mine('c'),{day:null});
  contact('C','c@gsps.edu.sg');
  assert.deepEqual(mine('c'),{day:null});
  contact('D','A@gsps.edu.sg');
  assert.deepEqual(mine(),{day:null});
  contact('D','d@gsps.edu.sg');
  contact('A','a@gsps.edu.sg','Inactive');
  assert.deepEqual(mine(),{day:null});
  contact('A','replacement@gsps.edu.sg');
  assert.deepEqual(mine('replacement'),{day:null});
  contact('D','a@gsps.edu.sg');
  assert.deepEqual(mine(),{day:null});
  assert.doesNotMatch(JSON.stringify(read()),/private|@|absent/i);
});

test('My timetable omits duplicate links at publication and carries only published lessons on release',t=>{
  const {save,contact,mine,sql}=personalSchool(t);
  const first=publish({},draft());
  contact('D','a@gsps.edu.sg');
  save({},first);
  contact('D','d@gsps.edu.sg');
  assert.deepEqual(mine(),{day:null});
  const second=publish(first,draft());
  save(first,second);
  assert.deepEqual(mine().day.absent,[1]);
  const released=structuredClone(second);
  released.days[date].absences[0].periods='0';
  released.days[date].lessons[0].subject='Private draft';
  released.published[date]=[];
  released.archive.push({date,id:crypto.randomUUID(),rows:[]});
  save(second,released,true);
  assert.deepEqual(mine().day.absent,[]);
  assert.equal(mine().day.lessons[0].subject,'Math');
  sql.exec('DROP TABLE roster_personal_links');
  assert.deepEqual(mine(),{day:null});
});

test('Published class breaks are narrow and frozen, keeping original imports distinct from day starts',async t=>{
  const {rememberBaseline}=await import('../server/roster-baselines.mjs');
  const {sql,save,read}=school(t);
  const admin={role:'admin',email:'admin@gsps.edu.sg'},reader={role:'user'};
  const day=draft();
  day.lessons[0].className='4A;4B · Blue';
  day.formClasses=[{name:'4A',level:4,venue:'Private room'},{name:'4B',level:4},{name:'4C',level:4}];
  day.baselineRecess={4:[5]};
  rememberBaseline(sql,admin,{date,week:'single',staffIds:day.staff.map(s=>s.id)},{[date]:day});
  sql.exec('CREATE TABLE stapler_applied(day TEXT)');
  sql.exec('INSERT INTO stapler_applied VALUES(?)',date);
  sql.exec('CREATE TABLE stapler_chunks(day TEXT, version INTEGER, seq INTEGER, content TEXT)');
  day.lessons[0].subject='Before planning';
  sql.exec('INSERT INTO stapler_chunks VALUES(?,0,0,?)',date,JSON.stringify(day));
  day.staplerDate=date;
  day.appliedRecess={version:2,forms:day.formClasses,defaults:{4:[5]},breaks:[
    {className:'4A',periods:[6],defaultPeriods:[5]},{className:'4C',periods:[8],defaultPeriods:[5]}]};
  day.lessons[0].subject='After Apply';
  day.lessons[1].className='6C · Orange';
  const published=publish({},day);
  save({},published);
  const weekly=(type,name,user=reader)=>teacherPattern(sql,user,date,name,type);
  assert.deepEqual(weekly('directory').names.class,['4A','4B','6C','TG 1']);
  assert.deepEqual(weekly('directory').names.tg,['4A/4B · Blue','6C · Orange']);
  const snapshot=read().day;
  assert.deepEqual(snapshot.classBreaks,[{className:'4A',periods:[6]},{className:'4B',periods:[5]}]);
  assert.doesNotMatch(JSON.stringify(snapshot),/private|4C|formClasses|appliedRecess|defaults/i);
  const selected=weekly('class','4A');
  assert.equal(selected.patternSource,'Published week');
  assert.equal(selected.comparisonSource,'Day start');
  assert.equal(selected.days[0].dayStart,true);
  assert.equal(selected.days[0].lessons[0].subject,'Before planning');
  assert.deepEqual(selected.days[0].classBreaks,[{className:'4A',periods:[5]}]);
  assert.equal(weekly('tg','4A/4B · Blue').days[0].classBreaks,undefined);
  assert.equal(weekly('teacher','Name A').days[0].classBreaks,undefined);
  const original=weekly('class','4B',admin);
  assert.equal(original.comparisonSource,'Original import');
  assert.equal(original.days[0].lessons[0].subject,'Math');
  assert.deepEqual(original.days[0].classBreaks,[{className:'4B',periods:[5]}]);
  assert.deepEqual(weekly('all',undefined,admin).days[0].classLabels,['4A','4B','4C']);
  for (const [type,name] of [['class','6C'],['tg','6C · Orange']]) {
    const actual=weekly(type,name);
    assert.equal(actual.comparisonSource,'Day start');
    assert.deepEqual(actual.days[0].lessons,[]);
    assert.deepEqual(actual.days[0].staff,[]);
  }
  assert.deepEqual(weekly('class','4C').days,[]);
  const privateChange=structuredClone(published);
  privateChange.days[date].appliedRecess.breaks[0].periods=[11];
  save(published,privateChange);
  assert.deepEqual(read().day,snapshot);
  save(privateChange,{...privateChange,visibility:{[date]:false}});
  assert.deepEqual(weekly('class','6C'),{days:[]});
});

test('An ordinary publication is a published week and a missing frozen original stays unavailable',t=>{
  const {sql,save}=school(t);
  const day=draft();
  const normal=publish({},day);
  save({},normal);
  const visible=()=>teacherPattern(sql,{role:'user'},date,'4A','class');
  assert.equal(visible().patternSource,'Published week');
  assert.equal(visible().comparisonSource,'Published week');
  const applied=publish(normal,{...day,staplerDate:date});
  save(normal,applied);
  assert.equal(visible().comparisonSource,'Unavailable');
  assert.deepEqual(visible().days,[]);
});

test('Removing the last lesson preserves only a published class break from the same comparison',t=>{
  const {sql,save,read}=school(t);
  const day=draft();
  day.formClasses=[{name:'4A',level:4},{name:'4B',level:4}];
  day.baselineRecess={4:[5]};
  sql.exec('CREATE TABLE stapler_applied(day TEXT)');
  sql.exec('INSERT INTO stapler_applied VALUES(?)',date);
  sql.exec('CREATE TABLE stapler_chunks(day TEXT, version INTEGER, seq INTEGER, content TEXT)');
  sql.exec('INSERT INTO stapler_chunks VALUES(?,0,0,?)',date,JSON.stringify(day));
  day.staplerDate=date;
  day.appliedRecess={version:1,forms:day.formClasses,defaults:{4:[5]},breaks:[
    {className:'4A',periods:[7],defaultPeriods:[5]}]};
  day.lessons[0].className='6C · Orange';
  save({},publish({},day));
  const current=read().day;
  assert.deepEqual(current.classBreaks,[{className:'4A',periods:[7]}]);
  assert.deepEqual(current.baseline.classBreaks,[{className:'4A',periods:[5]}]);
  assert.doesNotMatch(JSON.stringify(current),/4B|private|defaults/i);
});

test('Neither public nor working timetable reads open the private source, including skipped and hidden slots',async t=>{
  const {rememberBaseline}=await import('../server/roster-baselines.mjs');
  const {sql,save,read}=school(t);
  const admin={role:'admin',email:'synthetic.admin@gsps.edu.sg'};
  const reader={role:'user',email:'synthetic.user@gsps.edu.sg'};
  const slots=['odd','even'].flatMap(week=>[1,2,3,4,5].map(weekday=>({week,weekday,runs:[]})));
  slots[0].runs=[[0,1,1,'Music','4A','Hall','Red']];
  slots[1].runs=[[0,1,1,'Hidden subject','4B','Lab','Blue']];
  slots[5].runs=[[0,1,1,'Unselected subject','5C','Studio','Orange']];
  const sourcePattern={version:1,teacherCount:1,maxPeriod:16,layoutMode:'odd-even',slots,
    timing:{startMinutes:410,periodMinutes:25,endOfDayMinutes:810}};
  const days=[{date,week:'odd'},{date:other,week:'odd'}];
  let state={};
  for (const [i,row] of days.entries()) {
    const day=emptyDay(row.date);
    day.staff=draft(row.date).staff.slice(0,1);
    const [,,,subject,label,venue,group]=slots[i].runs[0];
    day.lessons=[{id:'asc_0_1',subject,className:label+' · '+group,venue,teachers:['private_A'],periods:'1'}];
    const next=publish(state,day,!i);
    save(state,next);
    state=next;
  }
  rememberBaseline(sql,admin,{date,through:other,week:'odd',days,staffIds:['private_A'],sourcePattern,maxPeriod:16},state.days);
  const original=sql.exec;
  sql.exec=(query,...args)=>{
    assert.doesNotMatch(query,/roster_baseline_patterns/);
    return original(query,...args);
  };
  for (const [type,name] of [['teacher','Name A'],['class','4A'],['tg','4A · Red']]) {
    const weekly=teacherPattern(sql,reader,date,name,type);
    assert.deepEqual(weekly.days.map(day=>day.date),[date,other]);
    assert.equal(weekly.days[0].lessons[0].subject,'Music');
    if(type==='teacher') assert.equal(weekly.days[1].lessons[0].subject,'Hidden subject');
    else assert.deepEqual(weekly.days[1].lessons,[]);
    assert.doesNotMatch(JSON.stringify(weekly),/private_|Unselected|sourcePattern|periodMinutes/);
  }
  for (const [type,name] of [['class','5C'],['tg','5C · Orange']])
    assert.deepEqual(teacherPattern(sql,reader,date,name,type).days,[]);
  for (const [type,name] of [['class','4B'],['tg','4B · Blue'],['teacher','Name A']])
    assert.equal(teacherPattern(sql,reader,other,name,type).days[0].lessons[0].subject,'Hidden subject');
  assert.deepEqual(teacherPattern(sql,admin,'2099-01-12','Name A').days,[]);
  assert.doesNotMatch(JSON.stringify([read(),teacherPattern(sql,reader,date,undefined,'directory')]),
    /private_|Hidden subject|5C|Unselected|sourcePattern|periodMinutes/);
  const working=teacherPattern(sql,admin,date,undefined,'all');
  assert.deepEqual(working.days.map(day=>day.date),[date,other]);
  assert.doesNotMatch(JSON.stringify(working),/5C|Unselected|sourcePattern|periodMinutes/);
});
