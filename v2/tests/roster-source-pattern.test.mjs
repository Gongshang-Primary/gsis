import assert from 'node:assert/strict';
import test from 'node:test';
import {baselineRows,baselineDates,baselineRangeCommand,buildBaselines} from '../public/roster-import.js';
import {completeSource,sourceIntervals,sourceWarnings} from '../public/roster-source-pattern.js';

const date='2027-01-04',through='2027-01-15';
const staff=[{id:'a',name:'One',employment:'Full time'},{id:'b',name:'Two',employment:'Full time'}];
const names=['Monday','Tuesday','Wednesday','Thursday','Friday'];
const blank=()=>['','','',''];
function model(perDay=18,single=false) {
  const make=week=>({days:names,perDay,maxPeriod:perDay-1,blocks:staff.map(({name},i)=>({
    name,cells:Array.from({length:5*perDay},(_,n)=>{
      const weekday=Math.floor(n/perDay);
      if (i || n%perDay>1 || weekday===2) return blank();
      return [week+' '+names[weekday],week==='Odd'?'4A':'4B','Hall',week==='Odd'?'4A':'Blue'];
    }),
  }))});
  return {layoutMode:single?'single-week':'odd-even',maxPeriod:perDay-1,
    timing:{startMinutes:420,periodMinutes:20,endOfDayMinutes:810,normalLastPeriod:perDay-1},
    ...(single?{single:make('Single')}:{odd:make('Odd'),even:make('Even')})};
}
function input(raw=model(),finish=through,keep=[date]) {
  const week=raw.single?'single':'odd';
  const selection=baselineDates(date,finish,week).map(row=>({...row,rows:baselineRows(raw,row.date,row.week),
    skip:!keep.includes(row.date)}));
  return {...baselineRangeCommand(selection,staff.map(p=>p.id)),maxPeriod:raw.maxPeriod,sourcePattern:completeSource(raw)};
}

test('Complete alternating source keeps all ten slots independently of included dates, empty days and empty teachers',()=>{
  const command=input(),copy=structuredClone(command);
  const [day]=buildBaselines(command,staff);
  assert.deepEqual(command,copy);
  assert.equal(day.date,date);
  assert.deepEqual(day.lessons.map(l=>l.className),['4A · 4A']);
  assert.equal(day.sourcePattern,undefined);
  const {slots,timing}=command.sourcePattern;
  assert.equal(slots.length,10);
  assert.deepEqual(slots[0],{week:'odd',weekday:1,runs:[[0,0,1,'Odd Monday','4A','Hall','4A']]});
  assert.deepEqual(slots[7],{week:'even',weekday:3,runs:[]});
  assert.deepEqual(slots.at(-1).runs,[[0,0,1,'Even Friday','4B','Hall','Blue']]);
  assert.deepEqual(sourceIntervals(timing,18).at(-1),['12:40','13:00']);
  assert.doesNotMatch(JSON.stringify(command.sourcePattern),/One|Two|2027-|teachers|Deploy/);
  const ordinary={...command};delete ordinary.sourcePattern;
  assert.deepEqual(buildBaselines(ordinary,staff),[day]);
});

test('Single week supports a verified one period axis and a full forty period source without changing dated fields',()=>{
  for (const count of [1,40]) {
    const command=input(model(count,true),date);
    assert.equal(command.sourcePattern.slots.length,5);
    const [day]=buildBaselines(command,staff);
    assert.equal(day.maxPeriod,undefined);
    assert.equal(day.timing,undefined);
    assert.equal(day.lessons[0].periods,count===1?'0':'0-1');
    assert.equal(sourceIntervals(command.sourcePattern.timing,count).length,count);
  }
  assert.deepEqual(sourceIntervals({startMinutes:420,periodMinutes:30,endOfDayMinutes:810},34).at(-1),['23:30','24:00']);
});

test('An invalid source, malformed axis or incomplete matching evidence is rejected before any save',()=>{
  const changes=[
    p=>p.version++,p=>p.layoutMode='odd',p=>p.maxPeriod--,p=>p.slots.pop(),p=>p.slots.reverse(),
    p=>p.slots[4].weekday=6,p=>p.slots[5].week='odd',p=>p.slots[3].date=date,p=>p.rawFile='omitted',
    p=>p.timing.startMinutes=-1,p=>p.timing.periodMinutes=4,p=>p.timing.endOfDayMinutes=420,
    p=>p.timing.periodMinutes=6.25,p=>p.timing.periodMinutes=120,p=>p.timing.endOfDayMinutes=1441,
    p=>p.slots[0].runs[0][0]=1,p=>p.slots[0].runs[0][1]=1,p=>p.slots[0].runs[0][2]=2,
    p=>p.slots[0].runs[0][3]='Changed',p=>p.slots[0].runs[0][4]='5A',
    p=>p.slots[0].runs[0][5]='Park',p=>p.slots[0].runs[0][6]='',p=>p.slots[0].runs=[],
    p=>p.slots[9].runs[0][2]=18,p=>p.slots[9].runs[0][0]=3,p=>p.slots[9].runs[0][1]=-1,
    p=>p.slots[9].runs.push([...p.slots[9].runs[0]]),p=>p.slots[9].runs[0][3]='x'.repeat(501),
    p=>p.slots[9].runs[0][3]='\u0001',p=>p.slots[9].runs[0].push('extra'),p=>p.slots[9].runs[0][6]=null,
    p=>p.slots[9].runs[0]=[0,0,0,'','','',''],p=>p.slots[9].runs.push([0,2,2,...p.slots[9].runs[0].slice(3)]),
  ];
  for (const change of changes) {
    const command=input();
    change(command.sourcePattern);
    assert.throws(()=>buildBaselines(command,staff),undefined,String(change));
  }
  const command=input();
  command.days[0].lessons[0].id='invented';
  assert.throws(()=>buildBaselines(command,staff),/source/i);
});

test('An original ambiguous label stays separate from independent dated corrections and requires review',()=>{
  const raw=model(),next='2027-01-18';
  for (const n of [0,1]) raw.odd.blocks[0].cells[n]=['Art','4A · North','Hall','Blue'];
  raw.even.blocks[0].cells[5*18-1]=['x'.repeat(150),'','','5B'];
  const select=baselineDates(date,next,'odd').map(day=>{
    const rows=baselineRows(raw,day.date,day.week);
    if (rows[0]) rows[0].className=day.date===date?'4C · Blue':'4D · Blue';
    return {...day,rows,skip:![date,next].includes(day.date)};
  });
  const sourcePattern=completeSource(raw);
  assert.equal([...sourceWarnings(sourcePattern)].length,2);
  const command={...baselineRangeCommand(select,['a','b']),maxPeriod:17,sourcePattern};
  assert.throws(()=>buildBaselines(command,staff),/review/i);
  sourcePattern.reviewedLabels=true;
  const days=buildBaselines(command,staff);
  assert.deepEqual(days.map(d=>d.lessons[0].className),['4C · Blue','4D · Blue']);
  assert.equal(sourcePattern.slots[0].runs[0][4],'4A · North');
  command.days[1].lessons[0].subject='Unrelated change';
  assert.throws(()=>buildBaselines(command,staff),/source/i);
});

test('Source display and downloads use the exact undated axis, raw groups, linked names and recorded breaks',async()=>{
  const {sourceIndex,sourcePages,sourceSheets,sourcePrintPages}=await import('../public/roster-source-view.js');
  const raw=model(40);
  raw.odd.blocks[1].cells[0]=['Odd Monday','4A','Hall','4A'];
  raw.even.blocks[1].cells[3]=['=Formula()','4A · North','Room B','Blue'];
  raw.even.blocks[1].cells[4]=['Language','5B;5C','Room A','CL1'];
  raw.even.blocks[1].cells[6]=['Only TG','','Room F','6F'];
  const data={item:{name:'Cycle A'},names:staff.map(p=>p.name),sourcePattern:completeSource(raw),
    formClasses:[{name:'4A',level:4},{name:'4Z',level:4}],baselineRecess:{4:[3]}};
  const original=structuredClone(data);
  const index=sourceIndex(data);
  assert.deepEqual(index.names.teacher,['One','Two']);
  assert.deepEqual(index.names.class,['4A','4A · North','4B','4Z','5B','5C']);
  assert.deepEqual(index.names.tg,['4A · 4A','4A · North · Blue','4B · Blue','P5 · CL1','Unspecified level · 6F']);
  const pages=sourcePages(index,'class',['4A','4Z']);
  assert.equal(pages.length,4);
  assert.match(pages[0].title,/Complete source.*Cycle A/);
  assert.equal(pages[0].rows.length,5);
  assert.equal(pages[0].rows[2].date,undefined);
  assert.equal(pages[0].rows[2].label,'Wednesday');
  assert.deepEqual(pages[0].rows[0].cells.get(0),[['Odd Monday','One, Two','4A','Hall']]);
  assert.deepEqual(pages[0].rows[0].cells.get(3),[['Recess']]);
  assert.equal(pages[1].parity,'Even week');
  assert.equal(pages[1].rows[0].cells.size,1);
  assert.equal(pages[0].times.length,40);
  assert.deepEqual(pages[0].times.at(-1),['20:00','20:20']);
  const blank=sourcePages(index,'teacher',['One'])[1].rows[2];
  assert.equal(blank.cells.size,0);
  const [first,second]=sourceSheets(sourcePages(index,'teacher',['Two']));
  assert.equal(first.rows.length,5);
  assert.equal(first.headers.at(-1),'P39 · 20:00 to 20:20');
  assert.equal(first.rows.at(-1).at(-1),'');
  assert.equal(second.rows[0][4],'=Formula()\n4A · North\nRoom B\nBlue');
  assert.equal(first.rows[0][0],'Monday');
  assert.doesNotMatch(JSON.stringify([first,second]),/Unavailable|20\d\d-\d\d-/);
  const printed=sourcePrintPages(pages.slice(0,1));
  assert.deepEqual(printed.flatMap(p=>p.times),pages[0].times);
  assert.ok(printed.every(p=>p.times.length<=14));
  assert.match(printed.at(-1).title,/P39/);
  assert.match(printed.at(-1).sourceCaption,/Complete source.*20 minutes/);
  const regular=sourcePrintPages(sourcePages(index,'class',['4A'],undefined,16));
  assert.equal(regular.length,2);
  assert.match(regular[0].title,/Odd week.*P0 to P16/);
  assert.doesNotMatch(regular[1].sourceCaption,/P39/);
  const hidden=new Set(['teachers','venue','group']);
  const [filtered]=sourcePages(index,'class',['4A'],hidden,1);
  assert.deepEqual(filtered.rows[0].cells.get(0),[['Odd Monday']]);
  assert.equal(filtered.times.length,2);
  assert.deepEqual(data,original);
});

test('Short single source, repeated display names and colliding sheet names retain distinct records',async()=>{
  const {sourceIndex,sourcePages,sourceSheets}=await import('../public/roster-source-view.js');
  const index=sourceIndex({item:{name:'Single'},names:["'Long?Teacher:*Name/[]".repeat(5),"'Long?Teacher:*Name/[]".repeat(5)],
    sourcePattern:completeSource(model(1,true))});
  assert.equal(index.names.teacher.length,2);
  const pages=sourcePages(index,'teacher',index.names.teacher);
  assert.equal(pages.length,2);
  assert.equal(pages[0].times.length,1);
  assert.equal(pages[0].rows[0].cells.size,1);
  assert.equal(pages[1].rows[0].cells.size,0);
  const sheets=sourceSheets(pages);
  assert.ok(sheets.every(s=>s.name.length<=31 && !/['?:*\[\]\/]/.test(s.name)));
  assert.equal(new Set(sheets.map(s=>s.name.toLowerCase())).size,2);
});

test('Archive and combined import byte limits count UTF8 and include the JSON wrapper',async()=>{
  const {checkSourceBudget}=await import('../public/roster-source-pattern.js');
  // Include quotes, multibyte labels and characters occupying two JS units.
  const sourcePattern='漢'.repeat(999998)+'🏫';
  assert.equal(Buffer.byteLength(JSON.stringify(sourcePattern)),3000000);
  checkSourceBudget({sourcePattern});
  assert.throws(()=>checkSourceBudget({sourcePattern:sourcePattern+'A'}),/3 MB/);
  const frame={sourcePattern:{},lessons:''};
  frame.lessons='A'.repeat(6000000-Buffer.byteLength(JSON.stringify(frame)));
  assert.equal(Buffer.byteLength(JSON.stringify(frame)),6000000);
  checkSourceBudget(frame);
  assert.throws(()=>checkSourceBudget({...frame,lessons:frame.lessons+'A'}),/6 MB/);
});

test('Only newly supported wide sources restrict selected duties to current operational periods',()=>{
  const raw=model(40,true);
  raw.single.blocks[0].cells[39]=['Late','4A','Stage',''];
  const command=input(raw,date);
  assert.throws(()=>buildBaselines(command,staff),/P0 to P16/);
  raw.single.blocks[0].cells[39]=blank();
  raw.single.blocks[0].cells[199]=['Late','4A','Stage',''];
  const [day]=buildBaselines(input(raw,date),staff);
  assert.equal(day.lessons.length,1);
  assert.equal(day.lessons[0].periods,'0-1');
  const short=input(model(3,true),date);
  short.baselineRecess={4:[3]};
  assert.throws(()=>buildBaselines(short,staff),/recess/i);
  delete short.sourcePattern;
  // The legacy selected-only path records operational settings independently.
  assert.deepEqual(buildBaselines(short,staff)[0].baselineRecess,{4:[3]});
});

test('Import freezes active controls while saving and restores only those controls after rejection',async()=>{
  const {baselineSave}=await import('../public/roster-import.js');
  const file={disabled:false},minutes={disabled:true},action={disabled:false};
  const dialog={actions:{closest:()=>({elements:[file,minutes,action]}),contains:item=>item===action}};
  const save=baselineSave({async save(){
    assert.equal(file.disabled,true);
    assert.equal(minutes.disabled,true);
    assert.equal(action.disabled,false);
    throw Object.assign(Error('Review the selection.'),{status:400});
  }},dialog);
  await assert.rejects(save({importBaseline:input()}),/Review the selection/);
  assert.equal(file.disabled,false);
  assert.equal(minutes.disabled,true);
  assert.equal(action.disabled,false);
});
