import { el, button } from './ui.js';
import { nativePlan, restorePlan } from './roster-stapler-native.js';

export function interchange(tools,options) {
  const {date,lessons,editing,dialog,edit,isCurrent}=options;
  tools.append(button('Download recovery JSON',()=>{
    const d=dialog('Download recovery JSON');
    d.add(el('p','Save '+date+' with teacher names and lessons. Store this file securely. It contains no approval, access requests or relief assignments.'),
      el('p','Older STAPLER planners show team lessons as separate teacher cards and suspended lessons in the Card Pit. Staff identifiers are local to the file. Verify teacher links before using the old planner.'));
    d.submit('Download JSON',()=>{
      const file=new Blob([JSON.stringify(nativePlan(options))],{type:'application/json'});
      if (file.size>1900000) throw Error('This plan exceeds the native recovery limit of 1.9 MB.');
      const link=el('a');
      link.href=URL.createObjectURL(file);
      link.download='GSiS_Stapler_Recovery_'+date+'.json';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    });
    d.show();
  }));
  if (!editing) return;
  tools.append(button('Import JSON',()=>{
    const d=dialog('Import JSON');
    d.add(el('p','Choose a native STAPLER plan or recovery file for '+date+'. The file stays on this device. Only the current lesson cards and Card Pit transfer. Staff are matched by unique timetable or full name.'),
      el('p','Roster keeps its staff list and period settings. The original baseline, card history, workload rules, catalogues, approval and pending requests stay in the file.'));
    const input=d.field('Recovery JSON','','file');
    input.accept='.json,application/json';
    input.required=true;
    const preview=el('div'), confirm=el('label'), agree=el('input');
    agree.type='checkbox';
    agree.required=true;
    confirm.append(agree,' Replace my current draft with the reviewed lessons and accept the listed differences.');
    d.add(preview,confirm);
    d.submit('Replace draft',()=>{
      if (!result || !agree.checked || !isCurrent() || !edit(result.lessons))
        throw Error('The plan is no longer current. Reopen it and review the file again.');
    });
    const submit=d.actions.lastElementChild;
    let ticket=0, result;
    submit.disabled=agree.disabled=true;
    input.onchange=async()=>{
      const pending=++ticket, file=input.files[0];
      result=null;
      agree.checked=false;
      agree.disabled=submit.disabled=true;
      d.error.textContent='';
      preview.replaceChildren();
      if (!file) return;
      try {
        if (file.size>8*1024*1024) throw Error('Choose a recovery file up to 8 MB.');
        const source=await file.text();
        if (pending!==ticket || !input.isConnected) return;
        const candidate=restorePlan(JSON.parse(source),options);
        const pit=candidate.lessons.filter(r=>r.pit).length;
        const suspended=candidate.lessons.filter(r=>r.suspended && !r.pit).length;
        preview.append(el('p','Current draft · '+lessons.length+' lessons. Incoming · '+candidate.lessons.length+
          ' lessons including '+pit+' in Card Pit and '+suspended+' suspended. Preview and save separately. Undo is available before saving.'));
        for (const warning of candidate.warnings) preview.append(el('p',warning,'ops-warning'));
        const details=el('details'), list=el('ol');
        const names=new Map(options.staff.map(p=>[p.id,p.name]));
        details.append(el('summary','Review incoming lessons'),list);
        for (const row of candidate.lessons) list.append(el('li',[
          row.pit ? 'Card Pit' : row.suspended ? 'Suspended' : '',row.periods && 'P'+row.periods,
          row.teachers.map(id=>names.get(id)).join(', '),row.subject,row.className,row.venue,
        ].filter(Boolean).join(' · ')));
        preview.append(details);
        result=candidate;
        agree.disabled=submit.disabled=false;
      } catch(error) {
        if (pending===ticket) d.error.textContent=error instanceof SyntaxError ?
          'This file does not contain valid JSON.' : error.message;
      }
    };
    d.show();
  }));
}
