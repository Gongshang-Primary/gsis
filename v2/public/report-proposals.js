import { el, modal } from './ui.js';
import {
  arrangements, combinationLabel, lessonDetails, sameProposal, sameSavedLesson, savedLessonLabel, validChoice,
} from './roster-arrangements.js';
import { reportGuard } from './report-review.js';
import { reportClockPanel } from './roster-report-hours.js';

// Only the period choices belong in the matrix. Leave reasons, instructions
// and historical identities on the original report.
function savedChoices(row,view) {
  return (row.plan || []).filter(item=>item.staffId && sameSavedLesson(view,item) &&
    !view.unverified?.includes(item.period)).map(({period,lessonId,staffId,combine,combineDetails})=>
    ({period,lessonId,staffId,combine,combineDetails}));
}

function describe(view,choice) {
  if (!choice) return 'No colleague proposed';
  const name=view.colleagues.find(c=>c.id===choice.staffId)?.name || 'Unavailable colleague';
  return choice.combine ? 'Combine with '+name+' · '+combinationLabel(choice.combineDetails) : 'Cover by '+name;
}

// Both dialogs live outside the calendar. Remove their private content
// even if a pending preview or save has not returned on sign out.
function closeOnSignOut(dialog) {
  const close=()=>dialog.close();
  window.addEventListener('gsis-session-ended',close);
  dialog.addEventListener('close',()=>window.removeEventListener('gsis-session-ended',close),{once:true});
}

export function editOwnArrangements(ctx,row,starts,command,refresh) {
  const unchanged=reportGuard(ctx,row);
  const stale='The report or timetable changed. Refresh before editing proposals.';
  if (!unchanged()) return ctx.status(stale);
  const {id,date,email,periods}=row;
  const matrix=arrangements({
    date,name:email,starts,
    async load() {
      if (!unchanged()) throw Error(stale);
      const view=await ctx.arrangementPreview({reportId:id,date,email,periods,editProposals:true,expectedRole:ctx.user.role});
      if (!unchanged()) throw Error(stale);
      return view;
    },
    savedChoices:view=>savedChoices(row,view),
    onKeep(picks,view) {
      if (!unchanged()) throw Error(stale);
      const original=savedChoices(row,view);
      const changes=[], lines=[];
      for (const lesson of view.lessons) {
        const {period}=lesson;
        const before=original.find(i=>i.period===period), after=picks.find(i=>i.period===period);
        if (sameProposal(before,after)) continue;
        if (after && !validChoice(view,after)) throw Error('Refresh availability and review your choices.');
        const details=lessonDetails(lesson);
        changes.push({period,lessonId:lesson.id,lessonDetails:details,
          ...(after ? {staffId:after.staffId} : {remove:true}),
          ...(after?.combine && {combine:true,combineDetails:after.combineDetails})});
        const line=el('section');
        line.append(el('strong','P'+period+' · '+savedLessonLabel(details)),
          el('p','Before · '+describe(view,before)),el('p','After · '+describe(view,after)));
        lines.push(line);
      }
      if (!changes.length) throw Error('Change a proposed colleague first.');
      const dialog=modal('Review proposal changes');
      dialog.add(el('strong',email+' · '+date),...lines,
        reportClockPanel(row,view.periodStarts || starts,changes.map(i=>i.period)),
        el('p','Saved instructions stay unchanged. No request is sent or duty assigned. The duty team reviews combinations in Assign Relief.'));
      dialog.submit('Save proposals',async()=>{
        try {
          if (command.pending()) await command.retry();
          else {
            if (!unchanged()) throw Error(stale);
            await command.save({id,proposals:{review:view.review,changes}});
          }
        } finally {
          dialog.actions.lastElementChild.textContent=command.pending() ? 'Retry same proposals' : 'Save proposals';
          if (command.pending()) {
            matrix.close();
            dialog.actions.firstElementChild.textContent='Close';
          }
        }
        matrix.close();
        refresh();
      },'Back to choices');
      dialog.show();
      closeOnSignOut(dialog.actions.closest('dialog'));
      return false;
    },
  });
  closeOnSignOut(matrix);
}
