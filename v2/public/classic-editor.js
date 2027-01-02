import {toClassic,fromClassic,importClassic} from './classic-plan.js';
import {classViewRows,teacherRows} from './stapler-order.js';
import {markerControls} from './classic-marker-controls.js';
import {classicAbsences} from './classic-absences.js';
import {classicWorkload} from './classic-workload.js';
import {classicComparison} from './classic-comparison.js';
import {reviewCover} from './stapler-review.js';
import {modal} from './ui.js';
import {classicFiles} from './classic-files.js';
import {planningNotes} from './stapler-worksheet.js';

// A fresh document isolates legacy layout, keyboard handling and drag state.
// All assets come from the authenticated V2 origin. Nothing goes in a URL.
function asset(doc,name) {
  return new Promise((resolve,reject)=>{
    const css=name.endsWith('.css');
    const tag=doc.createElement(css?'link':'script');
    if(css) tag.rel='stylesheet';
    tag[css?'href':'src']=new URL(name,import.meta.url).href;
    tag.onload=resolve;
    tag.onerror=()=>reject(Error('Could not load STAPLER. Check the connection and try again.'));
    doc.head.append(tag);
  });
}

export function editor(options) {
  const dialog=document.createElement('dialog');
  const frame=document.createElement('iframe');
  dialog.className='stapler-fullscreen';
  dialog.setAttribute('aria-label','STAPLER workspace');
  frame.title='Suspended Timetable Advance Planner';
  const loading=document.createElement('div');
  loading.className='stapler-loading';
  const status=document.createElement('span'),cancel=document.createElement('button');
  status.setAttribute('role','status');
  status.textContent=options.preview ? 'Loading STAPLER preview…' : 'Loading STAPLER…';
  cancel.type='button';
  cancel.textContent='Cancel loading';
  cancel.onclick=cancelLoading;
  loading.append(status,cancel);
  frame.inert=true;
  frame.setAttribute('aria-busy','true');
  dialog.append(loading,frame);
  options.page.append(dialog);
  dialog.showModal();
  let finish;
  const closed=new Promise(resolve=>{finish=resolve;});
  let files,review,ui,model,controls,unconverted='',snapshot;
  const active=()=>dialog.open && dialog.isConnected && options.live();
  const data=()=>active() ? options.read() : null;
  const ready=()=>{
    const state=data();
    if(!state?.initialised) throw Error('Review this date in Plan management.');
    return state;
  };
  function present() {
    const state=ready(), draft=options.pending();
    const plan=draft ? importClassic(state,model,draft.lessons,draft.classImport) : toClassic(state,model);
    const guests=new Set(state.staff.filter(p=>p.guest).map(p=>p.id));
    snapshot=state.currentAbsences;
    unconverted='';
    return {plan,preview:!!options.preview,previewUpload:!!state.previewUpload,retainedVersion:state.retainedVersion,dirty:!!draft,name:state.name,canEdit:state.canEdit,canApply:state.canApply,
      source:state.uploadedWeek ? 'Uploaded baseline · '+state.uploadedWeek+' week' :
        state.fromDayTimetable ? 'Working day at start' : 'Independent plan',
      canConfirm:state.canConfirm && state.canEdit,staplerRevision:state.version,
      savedVersion:state.savedVersion ?? state.version,confirmedVersion:state.confirmedVersion,
      staffChoices:state.staffChoices,contactChoices:state.contactChoices?.people,confirmed:state.confirmedVersion===state.version,
      hasGuests:guests.size>0,
      guestLessons:state.lessons.some(row=>!row.pit && !row.mat && !row.recess &&
        (row.teachers.some(id=>guests.has(id)) || row.coverFor?.some(id=>guests.has(id)))),
      published:state.appliedVersion ? {revision:state.appliedVersion} : null,
      ...classicAbsences(state,plan)};
  }
  let preview,workload;
  function checkWorkload(plan) {
    const state=ready();
    if(workload?.plan!==plan || workload.week!==state.weeklyLoad || workload.canApply!==state.canApply)
      workload={plan,week:state.weeklyLoad,canApply:state.canApply,result:classicWorkload(state,plan,model)};
    return workload.result;
  }
  function checkEdit(plan) {
    preview={plan,edit:fromClassic(plan,ready(),model)};
  }
  function draft(plan,restored) {
    try {
      if (restored) {
        const warning=options.resetDraft();
        preview=undefined;
        unconverted='';
        return warning;
      }
      const {lessons,setup}=preview?.plan===plan ? preview.edit : fromClassic(plan,ready(),model);
      preview=undefined;
      const warning=options.retain(lessons,setup);
      unconverted='';
      return warning;
    } catch(error) {
      unconverted=error.message;
      throw error;
    }
  }
  function canLeave() {
    if(ui?.isBusy()) return false;
    return !unconverted || window.confirm(unconverted+' This edit cannot be retained. Discard it and return to the last recoverable draft?');
  }
  function leave(where,date) {
    if(canLeave()) options.leave(where,date);
  }
  function cancelLoading() {
    try { leave('manage'); }
    catch(error) { status.textContent=error.message; }
  }
  function closePanels() {
    controls?.close();
    review?.close();
    files?.close();
  }
  function close() {
    finish();
    closePanels();
    ui?.unmount();
    dialog.close();
    dialog.remove();
  }
  dialog.oncancel=event=>{
    event.preventDefault();
    if (loading.isConnected) cancelLoading();
    else ui.backToManagement();
  };
  async function render(prepare) {
    if (prepare && !await Promise.race([closed,prepare()])) return;
    if (!active()) return;
    const doc=frame.contentDocument;
    doc.documentElement.lang='en';
    doc.body.append(doc.createElement('main'));
    // A closed frame may never fire its asset callbacks. Release the
    // opening guard even if a previous download is still pending.
    const assets=Promise.all(['stapler-editor.css','stapler-editor.js'].map(name=>asset(doc,name)));
    await Promise.race([closed,assets]);
    if(!active()) return;
    ui=frame.contentWindow.RosterStaplerUI;
    model=frame.contentWindow.GSISRosterStapler;
    if(!ui || !model) throw Error('STAPLER did not load. Refresh before retrying.');
    files=classicFiles({data,model,canMapTeachers:options.admin,week:options.week});
    const container=doc.querySelector('main');
    controls=markerControls(ready,model);
    ui.render({container,files,controls,checkWorkload,checkEdit,draft,leave,status:()=>{},
      displayRows(type,rows,tiles) {
        const order=ready().rowOrder;
        return type==='teacher' ? teacherRows(rows,order) :
          classViewRows(rows,order,new Set(tiles.map(tile=>tile.group)));
      },
      hasPlanningNotes() {
        const sheet=options.pending()?.worksheet ?? ready().worksheet;
        return !!(sheet?.notes.length || sheet?.entries.length);
      },
      planningNotes() {
        const state=ready(), local=options.pending();
        const staff=[...state.staff,...(local?.classImport?.guests || [])];
        return planningNotes(local?.worksheet ?? state.worksheet,local?.lessons ?? state.lessons,
          new Map(staff.map(t=>[t.id,t.name])));
      },
      relief(plan,replace) {
        const state=ready();
        const {lessons,setup}=fromClassic(plan,state,model);
        if(!lessons.some(row=>row.coverFor)) return false;
        const names=new Map(plan.teachers.map(t=>[t.staffId,t.name]));
        reviewCover(title=>review=modal(title,true),lessons,names,rows=>{
          const now=ready();
          if(!now.canEdit || now.version!==state.version) return false;
          return replace(importClassic(now,model,rows,setup));
        });
        return true;
      },
      compare:plan=>classicComparison(ready(),plan,model),
      markers:plan=>classicAbsences({...ready(),currentAbsences:snapshot},plan),
      async absences(plan,prior,applicable) {
        const state=ready();
        snapshot=null;
        let currentAbsences;
        try { currentAbsences=await options.absences(state); }
        catch (error) {
          if (applicable()) options.updateAbsences?.(null);
          throw error;
        }
        // Classic checks the request before drawing. Guard the cached
        // markers too, since the next move or Undo projects them again.
        if (!applicable()) return;
        const now=ready();
        if(now.version!==state.version || now.revision!==state.revision)
          throw Error('The plan changed. Refresh before checking absences.');
        const result=classicAbsences({...now,currentAbsences},plan,prior);
        if(result.currentAbsences) snapshot=currentAbsences;
        options.updateAbsences?.(snapshot);
        return result;
      },
      async transact(action,plan,version) {
        if(ready().version!==version) throw Error('Review the latest version in Plan management.');
        const edits=action==='save' ? fromClassic(plan,ready(),model) : undefined;
        if(!await options.transact(action,edits)) return;
        if(active()) return present();
      },
    },present());
    loading.remove();
    frame.inert=false;
    frame.setAttribute('aria-busy','false');
    frame.focus();
  }
  return {render,close,canLeave,refreshWorkload:()=>ui?.refreshWorkload(),
    warn:message=>ui?.recoveryWarning(message),block:message=>{closePanels();ui?.blockAccess(message);}};
}
