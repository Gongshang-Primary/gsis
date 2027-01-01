import {fromClassic,importClassic} from './classic-plan.js';
import {interchange,recoveryDownload} from './roster-stapler-interchange.js';
import {draftSetup} from './stapler-tab.js';
import {modal} from './ui.js';
import {excelLibrary} from './excel.js';
import {alignIntervals} from './stapler-comparison.js';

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
export function classicFiles({data,model,canMapTeachers=false}) {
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
  return {recovery,importPlan,excel,close};
}
