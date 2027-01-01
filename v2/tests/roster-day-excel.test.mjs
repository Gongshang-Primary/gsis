import test from 'node:test';
import assert from 'node:assert/strict';
import { patternSheets, reliefSheets, staplerSheets } from '../public/roster-day-excel.js';
import legacy from '../../shared/roster-stapler.js';
import { restorePlan } from '../public/roster-stapler-native.js';
import { ascGuideHTML } from '../public/roster-asc-guide.js';
const date='2027-01-04';
const staff=[{id:'one',name:'ET',mobile:'PRIVATE'},{id:'two',name:'Music'}];
const lesson={subject:'Math',periods:'0-2',className:'P1',venue:'Hall',teachers:['one'],note:'PRIVATE'};

test('a complete STAPLER day has timetable and teacher sheets without other days or private metadata',()=>{
  const sheets=staplerSheets({date,staff,lessons:[lesson,{...lesson,periods:'4',suspended:true},
    {...lesson,periods:'6',subject:'Art',teachers:['one','two']}],
    days:{'2027-01-05':{lessons:[{...lesson,subject:'OTHER'}]}}});
  const all=JSON.stringify(sheets);
  for(const sheet of sheets) assert.ok(sheet.rows.every(row=>row[0]===date));
  assert.equal(sheets[0].rows.length,5);
  assert.match(all,/ET, Music/);
  assert.match(all,/Suspended/);
  assert.doesNotMatch(all,/PRIVATE|OTHER|2027-01-05/);
  assert.throws(()=>staplerSheets({date,staff,lessons:[{...lesson,teachers:['missing']}]}),/teacher/i);
  assert.throws(()=>staplerSheets({date,staff,lessons:[{...lesson,date:'2027-01-05'}]}),/date/);
});

test('STAPLER exports each recess period for the class without assigning a teacher',()=>{
  const recess={className:'4A',subject:'Recess',periods:'3,5',defaultPeriods:'4,5',
    teachers:[],venue:'',recess:true,suspended:false};
  const [plan,teachers,classes]=staplerSheets({date,staff,lessons:[lesson,recess,
    {...lesson,pit:true,periods:'',subject:'Parked'},
    {...lesson,mat:'class',suspended:true,subject:'Private reason',teachers:[]}]});
  assert.deepEqual(plan.rows.slice(3),[3,5].map(p=>[date,p,'4A','Recess','','','Recess']));
  assert.deepEqual(classes.rows.find(row=>row[1]==='4A'),[date,'4A','','','','Recess','','Recess',...Array(11).fill('')]);
  assert.doesNotMatch(JSON.stringify(teachers),/Recess/);
  assert.doesNotMatch(JSON.stringify([plan,teachers,classes]),/Private reason|Parked/);
  for(const invalid of [{...lesson,teachers:[]},{...recess,teachers:['one']},{...recess,subject:'Art'}])
    assert.throws(()=>staplerSheets({date,staff,lessons:[invalid]}),/teacher|recess/i);
});

test('A restored Classic form room survives the STAPLER workbook without inventing a recess teacher or relief duty',()=>{
  const periods=Array.from({length:17},(_,period)=>({period,startMinutes:420+30*period,endMinutes:450+30*period}));
  const starts=periods.map(({period:p})=>String(7+Math.floor(p/2)).padStart(2,'0')+':'+(p%2?'30':'00'));
  const cells=periods.map(()=>['','','','']);
  cells[1]=['Music','4A','Hall',''];
  const source=legacy.create({date,id:'base',periods,teachers:[{name:'ET',staffId:'one',cells}],
    formClasses:[{id:'form',name:'4A',level:4,venue:'Room A'}],recesses:[{level:4,period:4}]});
  const {lessons}=restorePlan(source,{date,staff,starts});
  const recess=lessons.find(l=>l.recess);
  assert.equal(recess.venue,'Room A');
  const venue='V'.repeat(500);
  assert.equal(staplerSheets({date,staff,lessons:[{...recess,venue}],starts})[0].rows[0][4],venue);
  const [plan,teachers,classes]=staplerSheets({date,staff,lessons,starts});
  assert.deepEqual(plan.rows,[
    [date,1,'4A','Music','Hall','ET','Active'],[date,4,'4A','Recess','Room A','','Recess'],
  ]);
  assert.equal(classes.rows[0][6],'Recess · Room A');
  assert.ok(teachers.rows.every(row=>row[6]===''));
  assert.doesNotMatch(JSON.stringify(teachers),/Recess|Room A|PRIVATE/);
  const [daily,cover,forms]=reliefSheets({date,rows:[
    {date,period:1,className:'4A',subject:'Music',venue:'Hall',absent:'ET',cover:'Alex',origin:'manual'},
  ]});
  assert.equal(daily.rows[0][4],'Hall');
  assert.match(cover.rows[0][3],/Hall/);
  assert.match(forms.rows[0][3],/Hall/);
  assert.doesNotMatch(JSON.stringify([daily,cover,forms]),/Recess|Room A/);
  for (const patch of [{teachers:['one']},{className:'4A, 4B'},{className:'4A/4B'},{className:'4A;4B'},{className:'4A · Blue'},{groupOnly:true},
    {suspended:true},{subject:'Math'},{className:''},{periods:''},{venue:42},{venue:'Room\nA'},{venue:'x'.repeat(501)}])
    assert.throws(()=>staplerSheets({date,staff,lessons:[{...recess,...patch}]}),/teacher|recess|period/i);
});

test('STAPLER splits only the class field, keeps catalogue rows and exports empty periods through P16',()=>{
  const group='Blue/Green;4D';
  const lessons=['4A/4B','4A;4B'].map((forms,i)=>({
    ...lesson,className:forms+' · '+group,periods:String(i+1),
  }));
  const catalogue={customClasses:['4A','Band'],emptyClasses:['4C']};
  const [plan,teachers,classes,groups]=staplerSheets({date,staff,lessons,...catalogue});
  assert.deepEqual(plan.rows.map(r=>r[2]),lessons.map(l=>l.className));
  assert.deepEqual(classes.rows.map(r=>r[1]),['4A','4B','4C','Band']);
  for (const row of classes.rows.slice(0,2)) {
    assert.deepEqual(row.slice(3,5),Array(2).fill('Math · ET · Hall · '+group));
  }
  for (const row of classes.rows.slice(2)) assert.deepEqual(row.slice(2),Array(17).fill(''));
  assert.deepEqual(groups.rows.map(r=>r[1]),['4A/4B · '+group]);
  for (const sheet of [teachers,classes,groups]) {
    assert.equal(sheet.headers[18],'P16');
    assert.ok(sheet.rows.every(r=>r.length===19 && r[18]===''));
  }
  const empty=staplerSheets({date,staff:[],lessons:[],...catalogue});
  assert.deepEqual(empty[2].rows.map(r=>r[1]),['4A','4C','Band']);
  assert.ok(empty[2].rows.every(r=>r.length===19));
  const daily=reliefSheets({date,rows:[{...lessons[0],period:1,cover:'ET',origin:'manual'}]});
  assert.deepEqual(daily[2].rows.map(r=>r[1]),['4A/4B']);
  assert.equal(daily[2].headers.at(-1),'P1');
});

test('STAPLER keeps P0, team members, class and group, gaps and custom period boundaries',()=>{
  const starts=Array.from({length:17},(_,i)=>String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'35':'00'));
  const team={...lesson,className:'4A · G1',periods:'0,2,16',teachers:['one','two']};
  for(const times of [starts,{...starts}]) {
    const [plan,teachers,classes]=staplerSheets({date,staff,lessons:[team],starts:times});
    assert.deepEqual(plan.rows.map(row=>row[1]),[0,2,16]);
    assert.deepEqual(plan.rows[0],[date,0,'4A · G1','Math','Hall','ET, Music','Active']);
    for(const sheet of [teachers,classes]) {
      assert.equal(sheet.headers[2],'P0 · 07:00 to 07:35');
      assert.equal(sheet.headers[18],'P16 · 15:00 to 15:30');
      assert.ok(sheet.rows.every(row=>row[3]===''));
    }
    assert.deepEqual(teachers.rows.map(row=>row[1]),['ET','Music']);
    assert.ok(teachers.rows.every(row=>row[2].includes('4A · G1') && row[18].includes('Math')));
    assert.equal(classes.rows[0][1],'4A');
    assert.match(classes.rows[0][2],/G1/);
    assert.match(classes.rows[0][2],/ET, Music/);
  }
});

test('Relief includes unfilled, waived, combined and parallel duties and rejects mixed dates',()=>{
  const duty={period:3,subject:'Art',className:'1A',venue:'Room',absent:'Anne',note:'PRIVATE',coverStaffId:'internal'};
  const rows=[{...duty,cover:'Bina',origin:'manual',charge:0},{...duty,cover:'Cal',origin:'peer'},
    {...duty,period:4,origin:'No relief'},{...duty,period:6,origin:'Unfilled'}];
  const sheets=reliefSheets({date,rows});
  assert.equal(sheets[0].rows.length,4);
  for(const sheet of sheets) assert.ok(sheet.rows.every(row=>row[0]===date));
  const all=JSON.stringify(sheets);
  assert.match(all,/No relief/);
  assert.match(all,/Unfilled/);
  assert.match(all,/Combined/);
  assert.match(JSON.stringify(sheets.find(x=>x.name==='Classes')),/Bina.*Cal/);
  assert.doesNotMatch(all,/PRIVATE|internal/);
  assert.throws(()=>reliefSheets({date,rows:[{...duty,date:'2027-01-05'}]}),/date/);
  assert.throws(()=>reliefSheets({date:'2027-02-30',rows}),/date/);
});

test('Guide follows the school five row profile and accepts the four row profile',()=>{
  assert.match(ascGuideHTML,/Timetable online.*Export.*XLS.*Summary timetable of teachers.*Subject.*Class.*Classroom.*Group.*Time.*Background Color.*four row/s);
  assert.doesNotMatch(ascGuideHTML,/src=|href=|<script/);
});

test('Saved pattern labels new validity separately and retains original dates, week, blanks and staff',()=>{
  const item={name:'Trial',start:'2027-02-01',finish:'2027-02-28',pruned:true};
  const days=[{date,week:'odd',lessons:[lesson]},
    {date:'2027-01-11',week:'even',lessons:[{...lesson,subject:'',className:'',venue:'',periods:'3'}]}];
  const sheets=patternSheets({item,staff,days});
  assert.deepEqual(sheets[0].rows,[[item.name,item.start,item.finish,2,'Pruned']]);
  assert.deepEqual(sheets[1].rows,[[date,'odd','P0 to P2','Math','P1','Hall','ET'],
    ['2027-01-11','even','P3','','','','ET']]);
  assert.deepEqual(sheets[2].rows,[['ET',4],['Music',0]]);
  assert.doesNotMatch(JSON.stringify(sheets),/PRIVATE/);
  assert.throws(()=>patternSheets({item,staff:[],days}),/teacher/);
});

test('Saved baseline exports never fill gaps between teaching periods',()=>{
  const item={name:'Demo',start:date,finish:date};
  const days=[{date,week:'odd',lessons:[{...lesson,periods:'0,2-3,16'}]}];
  const sheets=patternSheets({item,staff,days});
  assert.equal(sheets[1].rows[0][2],'P0, P2 to P3, P16');
  assert.equal(sheets[2].rows[0][1],4);
});

test('Class and TG sheets separate identical labels and repeat a shared duty without charging twice',()=>{
  const only={...lesson,periods:'1',className:'5B',groupOnly:true};
  const shared={...lesson,periods:'2',className:'4A, 5B · Blue'};
  const [plan,,forms,groups]=staplerSheets({date,staff,lessons:[only,shared]});
  assert.equal(plan.rows.length,2);
  assert.equal(plan.rows[0][2],'TG 5B');
  assert.deepEqual(forms.rows.map(r=>r[1]),['4A','5B']);
  assert.ok(forms.rows.every(r=>!r[3] && r[4].includes('Blue')));
  assert.ok(groups.rows.find(r=>r[1]==='Unspecified level · 5B')[3].includes('Math'));
  assert.ok(groups.rows.find(r=>r[1]==='4A/5B · Blue')[4].includes('4A, 5B'));
  const rows=[{period:1,className:'4A · Red + 5B · Blue',subject:'English',cover:'One',origin:'manual',
    members:[{className:'4A · Red'},{className:'5B · Blue'}],instructions:'Private'}];
  const sheets=reliefSheets({date,rows});
  assert.equal(sheets[0].rows.length,1);
  assert.equal(sheets[0].rows[0].at(-1),1);
  assert.deepEqual(sheets[2].rows.map(r=>r[1]),['4A','5B']);
  assert.deepEqual(sheets[3].rows.map(r=>r[1]),['4A · Red','5B · Blue']);
  assert.doesNotMatch(JSON.stringify(sheets),/Private/);
});

test('Saved baseline exports distinguish a missing timing from no break and preserve the original form list',()=>{
  const item={name:'Demo',start:date,finish:date};
  const day={date,week:'odd',lessons:[lesson],formClasses:[
    {name:'1A',level:1,suffix:'Apple',venue:'Room A',note:'Not for export'},
    {name:'2B',level:2},{name:'3C',level:3}],baselineRecess:{1:[5,6],2:[]}};
  const sheets=patternSheets({item,staff,days:[day]});
  assert.deepEqual(sheets.at(-1).rows,[
    [date,'odd','1A',1,'Apple','Room A','P5, P6'],
    [date,'odd','2B',2,'','','None'],
    [date,'odd','3C',3,'','','Not recorded'],
  ]);
  assert.equal(sheets.at(-1).name,'Form classes');
  assert.doesNotMatch(JSON.stringify(sheets),/Not for export/);
  const noForm=patternSheets({item,staff,days:[{...day,formClasses:[]}]});
  assert.deepEqual(noForm.at(-1).rows.map(r=>[r[3],r[6]]),[[1,'P5, P6'],[2,'None']]);
  assert.equal(patternSheets({item,staff,days:[{date,week:'single',lessons:[lesson]}]}).length,3);
});

test('STAPLER grids mark suspended teachers and forms under replacements without exporting the reason',()=>{
  const marker={mat:'teacher',subject:'Private reason',suspended:true,teachers:['one'],periods:'2',className:''};
  const before=[{...lesson,id:'original',periods:'1-2'}];
  const current={...before[0],periods:'2-3'};
  const [plan,teachers,classes]=staplerSheets({date,staff,before,lessons:[
    current,marker,{...marker,mat:'class',className:'P1',teachers:[],periods:'3'}]});
  assert.equal(plan.rows.length,2);
  assert.deepEqual(teachers.rows[0].slice(3,6),['Moved or removed','P1 · Math · Hall\nSuspended','Edited · P1 · Math · Hall']);
  assert.deepEqual(classes.rows[0].slice(3,6),['Moved or removed','Math · ET · Hall','Edited · Math · ET · Hall\nSuspended']);
  assert.doesNotMatch(JSON.stringify([plan,teachers,classes]),/Private reason|PRIVATE/);
  assert.throws(()=>staplerSheets({date,staff,lessons:[{...marker,teachers:['missing']}]}),/teacher/);
});
