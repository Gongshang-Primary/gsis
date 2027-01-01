import {fromClassic,importClassic} from './classic-plan.js';
import {classicDownload,interchange,recoveryDownload} from './roster-stapler-interchange.js';
import {draftSetup} from './stapler-tab.js';
import {modal} from './ui.js';
import {excelLibrary} from './excel.js';
import {alignIntervals} from './stapler-comparison.js';
import {plannerClassMap} from './roster-membership.js';
import {schoolDay} from './classic-absences.js';

const stale='This plan changed. Reopen the file controls for the current date.';

// A single level in Classic has a single recess default. V2 can have
// individual breaks or suspension ranges that Classic cannot represent.
// Use V2's complete day sheets in that case, retaining the same download guard.
async function completeDay(input,read,unsaved) {
  const {buildWorkbook,staplerSheets}=await import('./roster-day-excel.js');
  const current=input.lessons.filter(row=>!row.pit);
  const intervals=alignIntervals(read.initialTiming,input,read.schoolPeriodStarts && {starts:read.schoolPeriodStarts});
  const sheets=staplerSheets({...input,lessons:current,before:read.startLessons,intervals});
  const label='V2 · '+(unsaved?'Unsaved draft':'Version '+read.version);
  const book=buildWorkbook(await excelLibrary(),'STAPLER',input.date,sheets,label);
  const blob=new Blob([await book.xlsx.writeBuffer()],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  return {blob,filename:'GSiS STAPLER V2 '+input.date+'.xlsx'};
}

// The editor lives in an iframe. File reviews stay with the signed in V2
// page, while the original workbook writer uses the editor's own libraries.
export function classicFiles({data,model,canMapTeachers=false,week}) {
  let open, generation=0;
  function close() {
    generation++;
    open?.close();
    open=undefined;
  }
  function dialog(title) {
    const d=modal(title,true);
    open=d;
    const node=d.actions.closest('dialog');
    window.addEventListener('gsis-session-ended',close);
    node.addEventListener('close',()=>{
      if (open===d) open=undefined;
      if (!open) window.removeEventListener('gsis-session-ended',close);
    },{once:true});
    return d;
  }
  function session(plan,active) {
    close();
    const read=data(), token=generation;
    if (!read || plan.date!==read.date || plan.v2Version!==(read.version ?? 0) || !active()) throw Error(stale);
    const {date,version,canApply,canEdit}=read;
    const current=()=>{
      if (token!==generation || !active()) return false;
      const latest=data();
      return latest?.date===date && latest.version===version &&
        latest.canApply===canApply && latest.canEdit===canEdit;
    };
    return {read,current};
  }
  function options(plan,read) {
    const {lessons,setup}=fromClassic(plan,read,model);
    return {date:read.date,parity:read.parity,lessons,classImport:setup,
      ...draftSetup(read,setup,read.schoolPeriodStarts)};
  }
  function recovery(plan,active) {
    const {read,current}=session(plan,active);
    // Build the reviewed V2 recovery, never serialize the editor state,
    // staff IDs, lease, current absences, pending writes or comparison data.
    recoveryDownload(dialog,()=>options(plan,read),{
      verify(){if (!current()) throw Error(stale);},
    }).click();
  }
  function exportClassic(plan,active) {
    const {read,current}=session(plan,active);
    classicDownload(dialog,options(plan,read),()=>{
      if (!current()) throw Error(stale);
    }).click();
  }
  function importPlan(plan,active,replace) {
    const {read,current}=session(plan,active);
    const editable=()=>current() && data().canEdit===true;
    if (!editable()) throw Error(stale);
    // Keep one import implementation for both editors. This includes the
    // bounded workbook reader, private subject checks, and explicit consent
    // for replaced cards, relief decisions, teacher links and custom setup.
    const controls=document.createElement('div');
    interchange(controls,{...options(plan,read),dialog,editing:true,isCurrent:editable,
      canConfigure:read.canApply===true,canMapTeachers:read.canApply===true && canMapTeachers===true,
      edit(lessons,setup) {
        if (!editable()) return false;
        const next=importClassic(read,model,lessons,setup);
        if (!editable()) return false;
        replace(next);
        return true;
      }});
    const upload=[...controls.children].find(control=>control.textContent==='Import JSON');
    if (!upload) throw Error('Open the V2 file tools to review this import.');
    upload.click();
  }
  // Only the administrator host supplies week. Match the actual draft
  // clock too, since a reviewed import can change the bell times locally.
  function canWeek(plan,read=data()) {
    if (typeof week!=='function' || read?.initialised!==true || !plan || read.canApply!==true ||
        read.fromDayTimetable!==true || read.weekLinked!==true || !Number.isSafeInteger(read.revision) ||
        read.revision<0 || !Number.isSafeInteger(read.version) || read.version<0 ||
        read.date!==plan.date || plan.v2Version!==read.version || !schoolDay(read,plan)) return false;
    const day=new Date(plan.date).getUTCDay();
    return day>=1 && day<=5 && !plan.classes.some(c=>/[;/]/.test(c.name)) &&
      !!(plan.classes.length || plan.mats.length || plan.tiles.some(t=>t.location==='grid'));
  }
  async function exportWeek(plan,active,unsaved) {
    const {read,current}=session(plan,active);
    const unavailable='No matching plan week. Use Export Excel for the day.';
    if (!canWeek(plan,read)) throw Error(unavailable);
    const {date,version,revision}=read, reviewedStarts=read.schoolPeriodStarts.slice();
    const input=options(plan,read), known=[...input.customClasses,...input.emptyClasses];
    const lessons=input.lessons.filter(row=>!row.pit);
    if ((!lessons.length && !known.length) || known.some(name=>/[;/]/.test(name)) ||
        !schoolDay({...input,schoolPeriodStarts:reviewedStarts},plan)) throw Error(unavailable);
    const isCurrent=()=>current() && data().revision===revision && canWeek(plan);
    globalThis.addEventListener?.('gsis-session-ended',close);
    try {
      const [{exportPlanWeek},source]=await Promise.all([
        import('./stapler-week.js'),week({action:'exportWeek',date,version,revision,reviewedStarts})]);
      if (!isCurrent()) throw Error(stale);
      await exportPlanWeek({...input,version,lessons,dirty:unsaved,isCurrent,
        before:read.startLessons,classLabels:plannerClassMap(input.lessons,known),
        intervals:alignIntervals(read.initialTiming,input,{starts:reviewedStarts})},source);
    } finally { globalThis.removeEventListener?.('gsis-session-ended',close); }
    return 'Week exported. '+date+(unsaved?' includes unsaved changes.':' uses this plan.')+
      ' Other days use the original import.';
  }
  async function excel(plan,frame,active,unsaved) {
    const {read,current}=session(plan,active);
    const input=options(plan,read);
    const outside=input.lessons.filter(row=>row.recess && !row.pit).length!==plan.tiles.filter(t=>t.kind==='recess' && t.location==='grid').length ||
      input.lessons.filter(row=>row.mat).length!==plan.mats.length;
    let book;
    const expire=()=>close();
    globalThis.addEventListener?.('gsis-session-ended',expire);
    try {
      // No synthetic weekly source. No operational absences or cover decisions.
      book=outside ? await completeDay(input,read,unsaved) :
        await frame.RosterStaplerExport.makeWorkbook(model.copyValidated(plan),null,{
          eventName:'Stapler',includeClassPov:true,hideAbsenceReasons:true,
        });
    } finally { globalThis.removeEventListener?.('gsis-session-ended',expire); }
    if (!current()) throw Error(stale);
    if (!book.blob?.size || (!outside && JSON.stringify(book.sheetNames)!==JSON.stringify(['Teacher Summary','Class POV'])))
      throw Error('The two timetable sheets could not be verified.');
    const link=document.createElement('a');
    link.href=URL.createObjectURL(book.blob);
    link.download=book.filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    const groupOnly=!outside && plan.tiles.some(t=>t.kind==='lesson' && t.location==='grid' && !t.classIds.length);
    return 'Excel exported for '+plan.date+' only.'+(unsaved?' Includes unsaved changes.':'')+
      (outside?' V2 sheets include recess or suspension markers outside the Classic grid.':'')+
      (groupOnly?' Cards without a class appear in Teacher Summary only.':'')+
      ' Use recovery JSON to keep Card Pit and suspension details.';
  }
  return {recovery,exportClassic,importPlan,excel,canWeek,exportWeek,close};
}
