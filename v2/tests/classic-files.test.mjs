import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium} from '@playwright/test';
import ExcelJS from 'exceljs';
import model from '../../shared/roster-stapler.js';
import {toClassic} from '../public/classic-plan.js';
import {restorePlan} from '../public/roster-stapler-native.js';
import {classicFiles} from '../public/classic-files.js';
import {adaptFiles} from '../scripts/classic-files.mjs';

const legacy=name=>readFileSync(new URL('../../roster-update/public/'+name+'.js',import.meta.url),'utf8');
const source=legacy('roster-stapler-ui'), ui=adaptFiles(source);
const handlers=ui.slice(ui.indexOf(' function importOffline(s)'),ui.indexOf(' function reviewRelief(s)'))+
  ui.slice(ui.indexOf(' async function exportExcel(s'),ui.indexOf(' async function personal(s,holder)'));
const starts=Array.from({length:17},(_,i)=>
  String(7+Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'));
const date='2099-01-05';
function fixture() {
  const staff=[{id:'staff_private1',name:'One'},{id:'staff_private2',name:'Two'}];
  const first={id:'lesson',className:'4A, Band · Blue',teachers:staff.map(p=>p.id),subject:'Music',venue:'Hall',
    periods:'2,3',suspended:false};
  return {date,version:5,canEdit:true,canApply:true,staff,starts,customClasses:['Band','Empty'],emptyClasses:['4A'],
    formLevels:[{name:'4A',level:4}],lessons:[
      first,
      {...first,id:'pit',subject:'Parked',teachers:[staff[0].id],periods:'6',pit:true},
      {...first,id:'break',className:'4A',teachers:[],subject:'Recess',periods:'5',defaultPeriods:'4',recess:true},
      {...first,id:'marker',className:'',teachers:[staff[1].id],subject:'Training',periods:'7-8',mat:'teacher',suspended:true,venue:''},
    ],
    token:'lease_private',currentAbsences:{reason:'medical_private'},owner:'owner@example.test'};
}

test('Classic editor file controls fail closed on source drift and remove old reads',()=>{
  assert.doesNotThrow(()=>new Function(ui));
  assert.doesNotMatch(ui,/data-legacy-file|cachedTimetable|localTimetable|importIssues\(plan/);
  assert.doesNotMatch(handlers,/ctx\.api|draftSnapshot|fetch\(|localStorage/);
  assert.match(handlers,/mark\(s,imported,true\)/);
  assert.throws(()=>adaptFiles(source.replace('function importOffline','function changed')),/file control/);
  assert.throws(()=>adaptFiles(source+source),/file control/);
});

test('Classic Excel never mixes dates or downloads an incomplete or outdated export',async()=>{
  let read=fixture();
  const plan=toClassic(read,model), files=classicFiles({model,data:()=>read});
  let calls=0;
  const frame={RosterStaplerExport:{makeWorkbook(copy,base,options) {
    calls++;
    assert.notEqual(copy,plan);
    assert.equal(base,null);
    assert.equal(options.hideAbsenceReasons,true);
    assert.equal(options.includeClassPov,true);
    if (calls===2) read={...read,version:6};
    return {blob:new Blob(['incomplete']),sheetNames:['Teacher Summary']};
  }}};
  await assert.rejects(files.excel(plan,frame,()=>false),/plan changed/);
  await assert.rejects(files.excel(plan,frame,()=>true),/two timetable sheets/);
  await assert.rejects(files.excel(plan,frame,()=>true),/plan changed/);
  assert.equal(calls,2);
});

function weekly() {
  return {...fixture(),initialised:true,revision:0,fromDayTimetable:true,weekLinked:true,schoolPeriodStarts:starts};
}

test('Classic week requires administrator access, verified linkage and the reviewed school clock',async()=>{
  const base=weekly(), plan=toClassic(base,model);
  let read=base;
  const session={model,data:()=>read};
  assert.equal(classicFiles(session).canWeek(plan),false);
  const files=classicFiles({...session,week:()=>assert.fail('Ineligible week queried')});
  assert.equal(files.canWeek(plan),true);
  for (const change of [{canApply:false},{weekLinked:undefined},{fromDayTimetable:false},{initialised:false},
    {revision:undefined},{revision:-1},{version:7},{date:'2099-01-06'},{schoolPeriodStarts:undefined},
    {starts:['06:59',...starts.slice(1)]},{schoolPeriodStarts:['06:59',...starts.slice(1)]}]) {
    read={...base,...change};
    assert.equal(files.canWeek(plan),false,JSON.stringify(change));
    await assert.rejects(files.exportWeek(plan,()=>true,true),/week|plan changed/);
  }
  read={...base,date:'2099-01-10'};
  assert.equal(files.canWeek(toClassic(read,model)),false);
  read=base;
  const retimed=toClassic({...base,starts:['06:59',...starts.slice(1)]},model);
  assert.equal(files.canWeek(retimed),false);
  assert.equal(files.canWeek({...plan,endOfDayMinutes:plan.endOfDayMinutes+10}),false);
  assert.equal(files.canWeek(toClassic({...base,version:0},model)),false);
  read={...base,version:0};
  assert.equal(files.canWeek(toClassic(read,model)),true);
});

test('Classic week requests only the reviewed identifiers and rejects changed or unverified results',async()=>{
  const base=weekly(), plan=toClassic(base,model);
  for (const change of [{revision:1},{version:6},{canApply:false},{weekLinked:false},
    {schoolPeriodStarts:['06:59',...starts.slice(1)]},'closed','dirty','unverified']) {
    let read=base, active=true, calls=0;
    const files=classicFiles({model,data:()=>read,week:input=>{
      calls++;
      assert.deepEqual(input,{action:'exportWeek',date,version:5,revision:0,reviewedStarts:starts});
      if (change==='closed') files.close();
      else if (change==='dirty') active=false;
      else read={...read,...change};
      return {date,planVersion:5,patternSource:'Published week'};
    }});
    await assert.rejects(files.exportWeek(plan,()=>active,true),
      change==='unverified' ? /matching baseline/ : /plan changed/);
    assert.equal(calls,1);
  }
});

test('Classic file controls distinguish day and verified week, then recover local edits inside the V2 host',async t=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  page.setDefaultTimeout(15000);
  const unexpected=[];
  page.on('pageerror',e=>unexpected.push(e.message));
  await page.route('**/*',route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://classic.test' || route.request().method()!=='GET') {
      unexpected.push(pathname);
      return route.abort();
    }
    if (pathname==='/') return route.fulfill({contentType:'text/html',
      body:'<!doctype html><dialog id="editor"><iframe></iframe></dialog>'});
    if (pathname==='/exceljs.min.js') return route.fulfill({contentType:'text/javascript',
      body:readFileSync(new URL('../node_modules/exceljs/dist/exceljs.min.js',import.meta.url))});
    if (!/^\/[\w-]+\.js$/.test(pathname)) {
      unexpected.push(pathname);
      return route.abort();
    }
    return route.fulfill({contentType:'text/javascript',body:readFileSync(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://classic.test/');
  const frame=page.frames().find(f=>f!==page.mainFrame());
  for (const name of ['jszip.min','roster-stapler-model','roster-export','roster-stapler-export'])
    await frame.addScriptTag({content:legacy(name)});
  const data=weekly();
  await page.evaluate(async({data,handlers})=>{
    const {classicFiles}=await import('./classic-files.js');
    const {toClassic,fromClassic}=await import('./classic-plan.js');
    const frame=document.querySelector('iframe').contentWindow;
    const model=frame.GSISRosterStapler;
    const requests=window.requests=[];
    const files=classicFiles({data:()=>data,model,canMapTeachers:true,week:input=>{
      requests.push(input);
      const {date,staff,starts}=data, week='odd';
      const day={date,week,staff,lessons:[{className:'4A',subject:'Replaced',periods:'3',teachers:[staff[0].id]}]};
      return {date,week,starts,planVersion:5,patternSource:'Original import',days:[
        day,{...day,date:'2099-01-06',lessons:[{...day.lessons[0],subject:'Dance'}]},
      ]};
    }});
    const original=toClassic(data,model);
    // A single unsaved teacher card moves out of a shared block.
    const moving=original.tiles.find(t=>t.location==='grid' && t.period===2 && t.teacherId===data.staff[0].id);
    const plan=model.apply(original,{type:'move',tileId:moving.id,period:1});
    window.state={ctx:{files},date:data.date,plan,dirty:true,loadTicket:1,edits:[]};
    const mark=(s,plan,native)=>{s.plan=model.canonical(plan);s.edits.push(native);};
    const controls=new Function('window','live','editable','busy','tell','mark',handlers+
      'return {importOffline,exportRecovery,exportExcel}')(
      frame,()=>true,()=>data.canEdit,(s,value)=>s.busy=value,(s,text)=>s.status=text,mark);
    window.run=key=>key==='week'?controls.exportExcel(state,true):controls[key](state);
    window.rows=()=>fromClassic(state.plan,data,model).lessons;
    window.reset=()=>{state.plan=original;};
    window.individual=()=>{
      data.lessons.push({...data.lessons[2],id:'secondbreak',className:'Band',periods:'9',defaultPeriods:'10',venue:'Workshop'});
      state.plan=toClassic(data,model);
    };
    document.querySelector('#editor').showModal();
  },{data,handlers});
  const rows=await page.evaluate(()=>window.rows());
  assert.notDeepEqual(rows,data.lessons);
  const run=key=>page.evaluate(key=>window.run(key),key);
  const excel=page.waitForEvent('download');
  await run('exportExcel');
  const xlsx=await excel;
  assert.match(xlsx.suggestedFilename(),/^2099 Jan 05 .+\.xlsx$/);
  const book=new ExcelJS.Workbook();
  await book.xlsx.readFile(await xlsx.path());
  assert.deepEqual(book.worksheets.map(w=>w.name),['Teacher Summary','Class POV']);
  const [teachers,classes]=book.worksheets;
  assert.equal(teachers.columnCount,18);
  assert.equal(teachers.getCell('C5').value,'Music');
  assert.equal(teachers.getCell('D5').value,null);
  assert.equal(teachers.getCell('D9').value,'Music');
  assert.equal(teachers.getCell('C8').value,'Blue');
  assert.equal(teachers.getCell('I9').fill.fgColor.argb,'FFDDEBF7');
  const output=book.worksheets.map(w=>JSON.stringify(w.getSheetValues()));
  for (const sheet of output) {
    assert.match(sheet,/2099-01-05/);
    assert.match(sheet,/Music/);
    assert.doesNotMatch(sheet,/undefined|_private|@example|Parked|Training/);
  }
  assert.match(output[1],/Recess/);
  assert.match(output[1],/Empty/);
  assert.equal(classes.columnCount,18);
  assert.match(await page.evaluate(()=>state.status),/unsaved/);
  assert.deepEqual(await page.evaluate(()=>window.requests),[]);
  const weeklyDownload=page.waitForEvent('download');
  await run('week');
  assert.match(await page.evaluate(()=>state.status),/2099-01-05 includes unsaved changes/);
  const weekFile=await weeklyDownload;
  assert.equal(weekFile.suggestedFilename(),'GSiS STAPLER week '+date+'.xlsx');
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await weekFile.path());
  assert.deepEqual(workbook.worksheets.map(sheet=>sheet.name),['Teachers','Classes','Teaching groups']);
  const summary=workbook.getWorksheet('Teachers').getSheetValues();
  assert.match(summary[1][1],/Odd week · Unsaved draft/);
  const [monday,tuesday]=summary.filter(row=>row?.[1]==='One');
  assert.deepEqual(monday.slice(2,5),['Monday','Plan',date]);
  assert.match(monday[6],/Music/);
  assert.doesNotMatch(monday[7] || '',/Music/);
  assert.deepEqual(tuesday.slice(2,5),['Tuesday','Baseline','2099-01-06']);
  assert.match(tuesday[8],/Dance/);
  assert.doesNotMatch(JSON.stringify(workbook.worksheets.map(w=>w.getSheetValues())),/_private|@example|Parked|Replaced|Training/);
  assert.deepEqual(await page.evaluate(()=>window.requests),[
    {action:'exportWeek',date,version:5,revision:0,reviewedStarts:starts},
  ]);
  // A draft can be replaced while ExcelJS is still writing the file.
  const attempted=await page.evaluate(async()=>{
    const writer=Object.getPrototypeOf(new ExcelJS.Workbook().xlsx);
    const write=writer.writeBuffer, click=HTMLAnchorElement.prototype.click;
    let count=0;
    try {
      HTMLAnchorElement.prototype.click=()=>count++;
      writer.writeBuffer=async function() {
        const buffer=await write.call(this);
        state.dirty=false;
        return buffer;
      };
      await window.run('week');
      return {count,written:!state.dirty};
    } finally {
      writer.writeBuffer=write;
      HTMLAnchorElement.prototype.click=click;
      state.dirty=true;
    }
  });
  assert.deepEqual(attempted,{count:0,written:true});
  assert.equal(await page.evaluate(()=>state.busy),false);
  const download=page.waitForEvent('download');
  await run('exportRecovery');
  await page.getByRole('button',{name:'Download JSON'}).click();
  const file=await download, bytes=readFileSync(await file.path());
  assert.doesNotMatch(bytes.toString(),/_private|@example|v2Import|daySnapshot|comparisonTiles/);
  const payload=JSON.parse(bytes);
  assert.equal(model.importNative(payload,{date}).date,date);
  assert.deepEqual(restorePlan(payload,data).lessons,rows);
  assert.deepEqual(await page.evaluate(()=>state.edits),[]);
  await page.evaluate(()=>window.reset());
  // A closed dialog remains in the DOM until its close event is delivered.
  const upload=page.getByRole('dialog',{name:'Import JSON',exact:true});
  const choose=async source=>{
    await run('importOffline');
    await upload.getByLabel('Recovery JSON').setInputFiles({name:'day.json',mimeType:'application/json',buffer:source});
  };
  const button=upload.getByRole('button',{name:'Replace draft'});
  const accept=upload.getByRole('checkbox',{name:/Replace my current draft/});
  await choose(Buffer.from(JSON.stringify({...payload,date:'2099-01-06'})));
  await page.getByRole('alert').filter({hasText:/date/i}).waitFor();
  assert.equal(await button.isDisabled(),true);
  await upload.getByRole('button',{name:'Cancel'}).click();
  await upload.waitFor({state:'hidden'});
  await choose(bytes);
  await upload.getByText('Review incoming lessons').waitFor();
  assert.equal(await button.isDisabled(),true);
  await accept.check();
  await page.evaluate(()=>state.loadTicket++);
  await button.click();
  await page.getByText(/plan is no longer current/).waitFor();
  assert.deepEqual(await page.evaluate(()=>state.edits),[]);
  await upload.getByRole('button',{name:'Cancel'}).click();
  await upload.waitFor({state:'hidden'});
  await choose(bytes);
  await upload.getByText('Review incoming lessons').waitFor();
  await accept.check();
  await button.click();
  assert.deepEqual(await page.evaluate(()=>state.edits),[true]);
  assert.deepEqual(await page.evaluate(()=>window.rows()),rows);
  // An ad hoc class break has no traditional cohort in Classic. It must
  // still appear in the V2 day sheets, never a partially populated export.
  await page.evaluate(()=>window.individual());
  const complete=page.waitForEvent('download');
  await run('exportExcel');
  const other=new ExcelJS.Workbook();
  await other.xlsx.readFile(await (await complete).path());
  assert.match(await page.evaluate(()=>state.status),/V2 sheets/);
  const band=other.getWorksheet('Classes').getSheetValues().find(row=>row?.[2]==='Band');
  assert.equal(band[12],'Recess · Workshop');
  assert.doesNotMatch(JSON.stringify(other.worksheets.map(w=>w.getSheetValues())),/_private|@example|Parked|Training/);
  assert.deepEqual(unexpected,[]);
});
