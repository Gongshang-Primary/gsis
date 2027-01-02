// Export only the supplied authorised day or saved timetable. ExcelJS is bundled offline.
import { classLabel, classNames, membership, plannerClassNames, plannerClassMap, resolvedClassNames, timetableGroup, validMembership, lessonTextLimit } from './roster-membership.js';
import { excelLibrary } from './excel.js';
import { periods } from './suite-roster-policy.js';
import {cardStatus, originalSlots} from './stapler-comparison.js';
import { planTiming, clock } from './stapler-times.js';

const order = new Intl.Collator('en-SG',{numeric:true});
function checkDate(date,rows) {
  if (typeof date!=='string' || !/^20\d\d-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date ||
      rows.some(row=>row.date!=null && row.date!==date))
    throw Error('Choose one valid date for this workbook.');
}
const words = (...fields) => fields.filter(Boolean).join(' · ');
const cell = (group,name,period,text) => {
  if (!name) return;
  if (!group.has(name)) group.set(name,new Map());
  const cells=group.get(name);
  if (!cells.has(period)) cells.set(period,[]);
  cells.get(period).push(text);
};
function grid(name,label,date,group,last,times) {
  const numbers=Array.from({length:last+1},(_,i)=>i);
  return {name,headers:['Date',label,...numbers.map(n=>'P'+n+(times?' · '+times[n]:''))],
    widths:[15,26,...numbers.map(()=>times?26:22)],
    rows:[...group.keys()].sort(order.compare).map(key=>[date,key,...numbers.map(n=>
      (group.get(key).get(n)||[]).join('\n'))])};
}
const sorted=(a,b)=>a[1]-b[1] || order.compare(a[2],b[2]);

const displayLabel = row => row.groupOnly ? 'TG '+row.className : row.className;

// Keep one charged duty while projecting it into each linked class and TG.
// Only explicit groups gain a separate sheet. Old single labels stay unchanged.
function projectMembership(classes,groups,row,p,details,forms) {
  const linked=new Map(), labels=new Map();
  function add(map,key,value) {
    if (!map.has(key)) map.set(key,new Set());
    if (value) map.get(key).add(value);
  }
  for (const member of row.members || [row]) {
    const [base,group]=membership(member);
    const names=forms ? resolvedClassNames(member,forms) : classNames(member);
    for (const name of names) add(linked,name,group);
    const className=forms ? classLabel(member,forms) : member.className;
    const scoped=timetableGroup({...member,className,subject:member.subject ?? row.subject});
    if (scoped) add(labels,scoped,forms ? names.join(', ') : base);
  }
  for (const [name,tgs] of linked) cell(classes,name,p,words(details,...tgs));
  for (const [name,forms] of labels) cell(groups,name,p,words(details,...forms));
}
function classGrids(date,classes,groups,last,times) {
  const sheets=[grid('Classes','Class',date,classes,last,times)];
  if (groups.size) sheets.push(grid('Teaching groups','TG',date,groups,last,times));
  return sheets;
}

export function staplerSheets(input) {
  const {date,staff,lessons,starts,customClasses=[],emptyClasses=[]}=input;
  checkDate(date,lessons);
  const names=new Map(staff.map(({id,name})=>[id,name]));
  const teachers=new Map(staff.map(({name})=>[name,new Map()]));
  const labels=input.classLabels || plannerClassMap(lessons,[...customClasses,...emptyClasses]);
  const classes=new Map([...customClasses,...emptyClasses].map(name=>[name,new Map()]));
  const groups=new Map(), rows=[];
  const {before,intervals}=input;
  const status=before?.length ? cardStatus(before,intervals,lessons) : null;
  const times=starts && planTiming(input).periods.map(p=>clock(p.startMinutes)+' to '+clock(p.endMinutes));
  let last=(times?.length ?? 17)-1;
  for(const l of lessons) {
    if (l.pit) continue;
    const people=l.teachers.map(id=>names.get(id));
    if (l.mat) {
      // A replacement cannot hide a suspension. The reason stays private.
      const teacher=l.mat==='teacher';
      const targets=teacher ? people : resolvedClassNames(l,labels);
      if (!['class','teacher'].includes(l.mat) || !targets.length || targets.some(name=>!name))
        throw Error('Check the suspended teacher or class.');
      for (const p of periods(l.periods,false)) {
        if (times && p>=times.length) throw Error('Check the plan period times.');
        last=Math.max(last,p);
        for (const target of targets) cell(teacher?teachers:classes,target,p,'Suspended');
      }
      continue;
    }
    if (l.recess===true) {
      // Classic uses the form room for an unstaffed class recess.
      const room=l.venue===undefined ? '' : l.venue;
      if (people.length || !validMembership(l) || plannerClassNames(l).length!==1 || l.subject!=='Recess' || l.suspended ||
          typeof room!=='string' || room.length>lessonTextLimit || (room && !room.trim()) || /[\x00-\x1f]/.test(room))
        throw Error('Check the recess class, room and periods.');
    } else if(!people.length || people.some(name=>!name)) throw Error('Check the teacher for each lesson.');
    const team=people.join(', ');
    const flag=l.suspended?'Suspended':'';
    for (const p of periods(l.periods,false)) {
      if (times && p>=times.length) throw Error('Check the plan period times.');
      last=Math.max(last,p);
      rows.push([date,p,displayLabel(l),l.subject,l.venue||'',team,l.recess===true?'Recess':flag||'Active']);
      const change=status?.(l,p);
      const tag=flag || (['Edited','Transferred','Relief'].includes(change) ? change : '');
      for (const name of people)
        cell(teachers,name,p,words(tag,l.groupOnly?displayLabel(l):classLabel(l,labels),l.subject,l.venue));
      projectMembership(classes,groups,l,p,words(tag,l.subject,team,l.venue),labels);
    }
  }
  if (status) {
    const previous=originalSlots(before,lessons,names,intervals,[...labels.values()]);
    const markEmpty=(grid,key,prior)=>{
      if (!grid.has(key)) return;
      for (const p of prior.keys()) if (p<=last && !grid.get(key).has(p))
        cell(grid,key,p,'Moved or removed');
    };
    for (const [id,ps] of previous.teacher) markEmpty(teachers,names.get(id),ps);
    // A class can lose its last lesson. Only the prior grid supplies these
    // empty rows. A new label found solely in the Card Pit stays private.
    for (const [name,ps] of previous.class) {
      if (!classes.has(name)) classes.set(name,new Map());
      markEmpty(classes,name,ps);
    }
  }
  return [{name:'Plan',headers:['Date','Period','Class / TG','Subject','Room','Teachers','Status'],
    widths:[15,times?26:10,22,20,19,35,16],rows:rows.sort(sorted),times},
    grid('Teachers','Teacher',date,teachers,last,times),...classGrids(date,classes,groups,last,times)];
}

export function reliefSheets({date,rows}) {
  checkDate(date,rows);
  const teachers=new Map(), classes=new Map(), groups=new Map(), absent=new Map(), list=[];
  let last=0;
  for (const row of rows) {
    const p=row.period;
    if (!Number.isInteger(p) || p<0 || p>39) throw Error('Check the relief periods.');
    last=Math.max(last,p);
    const flag=row.cover ? row.charge===0 ? 'Combined' : row.origin : ['Manual blank','No relief'].includes(row.origin) ? row.origin:'Unfilled';
    const count=row.cover && row.charge!==0 ? 1:0;
    list.push([date,p,displayLabel(row),row.subject,row.venue||'',row.absent||'',row.cover||'',flag,count]);
    const cover=words(row.cover,flag);
    cell(teachers,row.cover,p,words(displayLabel(row),row.subject,row.venue,row.absent && 'for '+row.absent,flag));
    projectMembership(classes,groups,row,p,words(row.subject,row.venue,row.absent && 'for '+row.absent,cover));
    cell(absent,row.absent,p,words(displayLabel(row),row.subject,row.venue,cover));
  }
  return [{name:'Relief',headers:['Date','Period','Class / TG','Subject','Room','Absent teacher','Relief teacher','Status','R charged'],
    widths:[15,10,22,19,18,28,28,16,13],rows:list.sort(sorted)},
    grid('Relief teachers','Teacher',date,teachers,last),...classGrids(date,classes,groups,last),
    grid('Absent teachers','Absent teacher',date,absent,last)];
}

// Preserve the exact text when one projected cell exceeds Excel's text
// or row height limit. Use scalar parts and keep line breaks and Unicode.
function fullText(rows,cell,value) {
  let chunk='',lines=1,part=1;
  function write() {
    if (rows.length>=25000) throw Error('Too much text for one workbook. Export a smaller selection or save the recovery JSON.');
    rows.push([cell.worksheet.name,cell.address,part++,chunk]);
    chunk='';
    lines=1;
  }
  for (const letter of value) {
    if (chunk.length+letter.length>320 || lines>=8) write();
    chunk+=letter;
    if (letter==='\n') lines++;
  }
  if (chunk) write();
}

export function buildWorkbook(ExcelJS,kind,date,sheets,state) {
  const book=new ExcelJS.Workbook();
  const extra=[];
  const pages=[...sheets];
  book.creator='GSiS';
  book.title=kind+' '+date;
  for (const {name,headers,widths:original,rows,times,sourceTitle} of pages) {
    const isPlan=kind==='STAPLER' || kind==='STAPLER week';
    const appendix=name==='Full text';
    const fixed=sourceTitle ? 1 : kind==='STAPLER week' && !appendix ? 4 : 2;
    const planGrid=isPlan && !appendix && name!=='Plan';
    const widths=planGrid ? original.map((width,i)=>i<fixed?width:Math.min(width,14)) : original;
    const firstExtra=extra.length;
    const sheet=book.addWorksheet(name,{
      views:[{state:'frozen',xSplit:fixed,ySplit:2}],
      pageSetup:{paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:'1:2'},
    });
    sheet.columns=widths.map(width=>({width}));
    if (sourceTitle || isPlan || appendix) {
      sheet.pageSetup.printArea='A1:'+sheet.getColumn(headers.length).letter+(rows.length+2);
      sheet.pageSetup.printTitlesColumn='A:'+sheet.getColumn(fixed).letter;
      if (planGrid || sourceTitle) sheet.pageSetup.fitToWidth=Math.ceil((headers.length-fixed)/17);
    }
    sheet.mergeCells(1,1,1,headers.length);
    const heading=sheet.getCell(1,1);
    heading.value=sourceTitle || words('GSiS '+kind,date,name,state);
    heading.font={size:14,bold:true,color:{argb:'FFFFFFFF'}};
    heading.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF10344B'}};
    heading.alignment={vertical:'middle',indent:1};
    sheet.getRow(1).height=30;
    if (sourceTitle) {
      heading.alignment={vertical:'middle',wrapText:true};
      const width=widths.reduce((sum,n)=>sum+n,0);
      sheet.getRow(1).height=Math.min(405,10+21*Math.ceil(sourceTitle.length*1.6/width));
    }
    const line=sheet.addRow(headers);
    line.height=sourceTitle || planGrid ? 45 : 22;
    line.eachCell(c=>{
      c.font={bold:true,color:{argb:'FFFFFFFF'}};
      c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF076860'}};
      c.alignment=sourceTitle || planGrid ? {vertical:'middle',wrapText:true} : {vertical:'middle',indent:1};
    });
    for (const values of rows) {
      // Only scalar values enter Excel. Never interpret uploaded text as a formula.
      const row=sheet.addRow(values.map(v=>typeof v==='number'?v:String(v??'')));
      // Show the time range while keeping the period numeric for sorting.
      if (times) row.getCell(2).numFmt='"P"0" · '+times[values[1]]+'"';
      let height=sourceTitle?4:1;
      row.eachCell((c,i)=>{
        c.alignment={wrapText:true,vertical:'middle'};
        const lines=String(c.value??'').split('\n');
        const span=lines.reduce((n,s)=>n+Math.max(1,Math.ceil(s.length/(widths[i-1]-2))),0);
        if (!appendix && typeof c.value==='string' && (span>18 || c.value.length>32767)) {
          fullText(extra,c,c.value);
          if (c.value.length>32767) c.value='See Full text · '+name+' '+c.address;
        }
        height=Math.max(height,appendix?span+4:span);
        const planCell=kind==='STAPLER' && name!=='Plan' && i>2 ||
          kind==='STAPLER week' && values[2]==='Plan' && i>4;
        const warning=['Unfilled','Manual blank','Suspended'].includes(c.value) ||
          (planCell && lines.some(s=>s==='Suspended' || s.startsWith('Suspended · ')));
        const change=planCell && lines.some(s=>/^(?:Edited|Transferred|Relief) · /.test(s));
        const tint=warning ? 'FFFFE4BC' : change ? 'FFDBF3EA' : planCell && c.value==='Moved or removed' ?
          'FFE4E4EC' : row.number%2===0 ? 'FFEAF4F6' : '';
        if (tint) c.fill={type:'pattern',pattern:'solid',fgColor:{argb:tint}};
      });
      row.height=Math.min(405,7+height*15);
    }
    if (extra.length>firstExtra) {
      heading.value+=' · See Full text for long entries';
      heading.alignment={vertical:'middle',wrapText:true};
      sheet.getRow(1).height=Math.min(405,sheet.getRow(1).height+21);
      if (!firstExtra) pages.push({name:'Full text',headers:['Sheet','Cell','Part','Text'],widths:[26,14,10,85],rows:extra});
    }
    if (!sourceTitle) sheet.autoFilter={from:{row:2,column:1},to:{row:2,column:headers.length}};
  }
  return book;
}

async function download(kind,date,sheets,state,isCurrent) {
  const book=buildWorkbook(await excelLibrary(),kind,date,sheets,state);
  const blob=new Blob([await book.xlsx.writeBuffer()],{
    type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  if (isCurrent && !isCurrent()) throw Error('The plan changed. Export again.');
  const link=document.createElement('a');
  link.href=URL.createObjectURL(blob);
  link.download='GSiS '+kind+' '+date+'.xlsx';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
const planState=input=>input.dirty ? 'Unsaved draft' : Number.isSafeInteger(input.version) && input.version>0 ?
  'Version '+input.version : 'Working copy';
export function downloadPlanWeek(input,sheets,week) {
  return download('STAPLER week',input.date,sheets,words(week,planState(input),'Other days use the imported baseline'),input.isCurrent);
}
export async function exportStaplerDay(input) {
  const state=planState(input);
  return download('STAPLER',input.date,staplerSheets(input),
    words(state,input.endOfDayMinutes && 'End of day '+clock(input.endOfDayMinutes)));
}
export async function exportReliefDay(input) {
  return download('Relief',input.date,reliefSheets(input),input.offline?'Offline copy':'Working copy');
}

// Catalogue edits never shift the actual lesson dates. Keep each imported range intact.
export function patternSheets({item,staff,days}) {
  checkDate(item.start,[]);
  checkDate(item.finish,[]);
  const names=new Map(staff.map(({id,name})=>[id,name]));
  const rows=[],counts=new Map();
  for (const {date,week,lessons} of days) {
    checkDate(date,lessons);
    for (const l of lessons) {
      const teachers=l.teachers.map(id=>names.get(id));
      if (!teachers.length || teachers.some(name=>!name)) throw Error('Check the teacher for each lesson.');
      const span=periods(l.periods,false);
      for(const id of l.teachers) counts.set(id,(counts.get(id)||0)+span.length);
      const runs=[];
      for (const slot of span) {
        if (runs.at(-1)?.end===slot-1) runs.at(-1).end=slot;
        else runs.push({start:slot,end:slot});
      }
      const label=runs.map(({start,end})=>'P'+start+(start===end?'':' to P'+end)).join(', ');
      rows.push([date,week,label,l.subject,displayLabel(l),l.venue||'',teachers.join(', ')]);
    }
  }
  const forms=[];
  for (const {date,week,formClasses=[],baselineRecess={}} of days) {
    const recorded=new Set();
    const add=({name='',level,suffix='',venue=''})=>{
      const timing=baselineRecess[level];
      const label=!timing ? 'Not recorded' : timing.length ? timing.map(p=>'P'+p).join(', ') : 'None';
      forms.push([date,week,name,level,suffix,venue,label]);
      recorded.add(level);
    };
    for (const row of formClasses) add(row);
    for (const level of Object.keys(baselineRecess).map(Number)) if (!recorded.has(level)) add({level});
  }
  return [
    {name:'Saved timetable',headers:['Name','Valid from','Valid till','Teachers','Status'],
      widths:[52,18,18,14,18],rows:[[item.name,item.start,item.finish,staff.length,item.pruned?'Pruned':'Saved']]},
    {name:'Lessons',headers:['Date','Week','Period','Subject','Class / TG','Venue','Teachers'],
      widths:[17,12,18,22,24,24,36],rows},
    {name:'Teachers',headers:['Teacher','Periods'],widths:[54,26],
      rows:staff.map(p=>[p.name,counts.get(p.id)||0])},
    ...(forms.length ? [{name:'Form classes',headers:['Date','Week','Class','Level','Suffix','Classroom','Baseline recess'],
      widths:[17,12,22,12,22,24,25],rows:forms}] : []),
  ];
}

export async function exportPattern(input) {
  return download('Baseline',input.item.start+' to '+input.item.finish,patternSheets(input),'Original import');
}

// The timetable presenter supplies only the fields visible in the selected view.
export async function exportTimetableWeeks(date,sheets,view) {
  checkDate(date,[]);
  return download('Weekly timetable',date,sheets,view);
}

// Source cycles have no date. Use a view label for the file, never an
// invented calendar date, a staff alias or a teacher's name.
export function exportSourceWeeks(sheets,view) {
  return download('Complete source',view,sheets);
}
