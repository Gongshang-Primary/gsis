import {classicMarkers} from './classic-markers.js';
import {importClassic,fromClassic} from './classic-plan.js';
import {draftSetup} from './stapler-tab.js';
import {moveRecess,parkRecess,resetRecess} from './stapler-board.js';
import {suspendCards,suspendDialog} from './roster-stapler-cards.js';
import {guardCoverEdit} from './stapler-review.js';
import {changeRecess,recessDialog} from './stapler-workspace.js';
import {button,el,modal} from './ui.js';

// The legacy model has no way to encode a discontinuous suspension or
// multiple different recess defaults per level. Edit those through V2 and
// return one undoable draft to the same teacher and class grids.
export function markerControls(ready,model) {
  let cached;
  const opened=new Set();
  function dialog(title) {
    const d=modal(title);
    opened.add(d);
    d.actions.closest('dialog').addEventListener('close',()=>opened.delete(d),{once:true});
    return d;
  }
  function close() {
    for(const d of opened) d.close();
    opened.clear();
  }
  function markers(plan) {
    if (cached?.plan!==plan) {
      const extras=plan.v2Supplementary ? classicMarkers(plan,ready(),model) : {mats:[],breaks:[]};
      cached={plan,extras};
    }
    return cached.extras;
  }
  function manage(plan,action,id,replace,target) {
    const state=ready();
    if(!state.canEdit) throw Error('This plan is view only.');
    const {lessons,setup}=fromClassic(plan,state,model);
    const {starts,ends,staff,customClasses,emptyClasses,formLevels}=draftSetup(state,setup,state.schoolPeriodStarts);
    const classes=[...customClasses,...emptyClasses];
    const names=new Map(staff.map(p=>[p.id,p.name]));
    function edit(rows) {
      const now=ready();
      if(!now.canEdit || state.version!==now.version || state.revision!==now.revision ||
        state.canApply!==now.canApply) throw Error('Review the latest plan before editing.');
      guardCoverEdit(lessons,rows);
      const next=importClassic(now,model,rows,setup);
      if(!replace(next)) throw Error('Review the current plan and try again.');
      close();
      return true;
    }
    if (action==='suspend') {
      const {targetId,fromPeriod,toPeriod,reason}=target;
      const name=plan.classes.find(c=>c.id===targetId)?.name;
      return edit(suspendCards(lessons,'class',name,fromPeriod,toPeriod,reason));
    }
    if (action==='reset') {
      const d=dialog('Reset recesses');
      d.add(el('p','Return all breaks to their original times, including individual breaks in the Card Pit. Review displaced lessons before continuing.'));
      d.submit('Reset recesses',()=>changeRecess(dialog,lessons,resetRecess(lessons,plan.periods.length),edit,names,false,starts,ends));
      return d.show();
    }
    if (action==='recess' || action==='drop') {
      const card=id && lessons.find(r=>r.recess && r.id===id);
      if(id && !card) throw Error('Review the current recess list.');
      const cohorts={customClasses,formLevels};
      if (action==='drop') {
        if(target.type==='pit') return edit(parkRecess(lessons,card));
        const next=moveRecess(lessons,card,target.period,false,starts,ends,cohorts);
        return changeRecess(dialog,lessons,next,edit,names,false,starts,ends);
      }
      return recessDialog(dialog,lessons,edit,card,starts,classes,ends,names,cohorts);
    }
    const d=dialog('Manage suspensions');
    d.add(el('p','Remove a mat to clear its reason. Cards already in the Card Pit stay there.'));
    d.add(button('Suspend teacher, class or linked group',()=>{
      d.close();
      suspendDialog(dialog,lessons,names,edit,classes,plan.periods.length);
    }));
    const mats=lessons.filter(row=>row.mat);
    if(!mats.length) d.add(el('p','No suspension mats for this date.'));
    for(const row of mats) {
      const target=row.mat==='teacher' ? names.get(row.teachers[0]) : row.className;
      const title=target+' · P'+row.periods+' · '+row.subject;
      const item=el('p',title);
      item.append(' ',button('Remove mat',()=>{
        const check=dialog('Remove suspension mat');
        check.add(el('p',title),el('p','Only this marker is removed. Review any parked lessons separately.'));
        check.submit('Remove mat',()=>edit(lessons.filter(r=>r!==row)));
        check.show();
      }));
      d.add(item);
    }
    d.show();
  }
  return {markers,manage,close};
}
