import { el, button } from './ui.js';
import { nativePlan, restorePlan } from './roster-stapler-native.js';
import { classicPlan, restoreClassic } from './roster-stapler-classic.js';
import { resolveRelief } from './roster-stapler-relief.js';
import { periods } from './suite-roster-policy.js';

function reviewRelief(host,candidate,names,update) {
  const choices=new Array(candidate.relief.length);
  const slots=new Map();
  for (const row of candidate.lessons) if (!row.pit && !row.suspended)
    for (const p of periods(row.periods)) for (const id of row.teachers) slots.set(id+':'+p,row);
  host.append(el('h3','Review existing relief'),el('p',
    'Keep the original lesson or turn the selected cover into a timetable lesson. Conversion replaces the teacher for this period. It creates no absence, relief record or notification.'));
  for (const [i,{teacher,period,cover,status,kind,displaced}] of candidate.relief.entries()) {
    const row=slots.get(teacher+':'+period), own=slots.get((displaced ?? cover)+':'+period);
    const item=el('fieldset'), action=el('select'), target=el('select');
    const label=['P'+period,names.get(teacher),row?.subject,row?.className,row?.venue].filter(Boolean).join(' · ');
    item.append(el('legend',label),el('p',status+' · '+(kind==='combine'?'Combination':'Cover')+' · '+names.get(cover)));
    if (kind==='combine' && own) item.append(el('p','Converting this combination parks the original conflicting lesson for '+names.get(displaced ?? cover)+' · '+
      [own.subject,own.className].filter(Boolean).join(' · ')+' in Card Pit.','ops-warning'));
    action.setAttribute('aria-label','Relief decision · '+label);
    target.setAttribute('aria-label','Replacement teacher · '+label);
    action.add(new Option('Choose an action',''));
    action.add(new Option('Remove cover and keep the original lesson','remove'));
    action.add(new Option('Convert cover to a lesson for '+names.get(cover),'convert'));
    action.add(new Option('Reassign','reassign'));
    item.append(action);
    action.onchange=target.onchange=()=>{
      const reassign=action.value==='reassign';
      if (reassign && !target.options.length) {
        target.add(new Option('Choose a teacher',''));
        for (const [id,name] of names) if (id!==teacher && id!==cover) target.add(new Option(name,id));
      }
      if (reassign) item.append(target);
      else target.remove();
      choices[i]=reassign ? target.value : action.value==='remove' ? null : action.value==='convert' ? cover : undefined;
      update(choices);
    };
    host.append(item);
  }
}

function save(data,filename,limit) {
  const file=new Blob([JSON.stringify(data)],{type:'application/json'});
  if (file.size>limit) throw Error('The file exceeds the '+limit/1000000+' MB limit for this format.');
  const link=el('a');
  link.href=URL.createObjectURL(file);
  link.download=filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}

export function interchange(tools,options) {
  const {date,lessons,editing,dialog,edit,isCurrent}=options;
  tools.append(button('Download recovery JSON',()=>{
    const d=dialog('Download recovery JSON');
    d.add(el('p','Save '+date+' with teacher names and lessons. Store this file securely. It contains no approval, access requests or relief assignments.'),
      el('p','Older STAPLER planners show team lessons as separate teacher cards and suspended lessons in the Card Pit. Individual recess defaults and ad hoc class recesses may only appear in V2. Staff identifiers are local to the file. Verify teacher links before using the old planner.'));
    if (lessons.some(l=>l.coverFor))
      d.add(el('p','This file includes original teacher links for converted cover. Only V2 restores these links.','ops-warning'));
    d.submit('Download JSON',()=>{
      save(nativePlan(options),'GSiS_Stapler_Recovery_'+date+'.json',1900000);
    });
    d.show();
  }));
  tools.append(button('Export Classic 4.3 JSON',()=>{
    const d=dialog('Export Classic 4.3 JSON');
    d.add(el('p','Open this file in the GSiS Classic 4.3 download. It contains one weekday and teacher names. It excludes the source workbook and all relief records. Store it securely.'),
      el('p','Classic reads Class · Group as separate fields and shows suspended lessons in the Card Pit. Saving again in Classic splits team lessons into separate cards and removes V2 suspension flags. Keep the recovery JSON to retain the original groups and flags.'));
    if (lessons.some(l=>l.coverFor))
      d.add(el('p','Classic drops original teacher links for converted cover. Download recovery JSON to keep them.','ops-warning'));
    d.submit('Download Classic JSON',()=>{
      save(classicPlan(options),'GSiS_Classic_4.3_'+date+'.json',32000000);
    });
    d.show();
  }));
  if (!editing) return;
  tools.append(button('Import JSON',()=>{
    const d=dialog('Import JSON');
    d.add(el('p','Choose a Classic 4.3 plan, V2 offline backup, native STAPLER plan or recovery file for '+date+'. The file stays on this device. Review lesson cards, Card Pit, suspension markers, recess and any relief decisions. Staff are matched by unique timetable or full name.'),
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
        if (file.size>32*1024*1024) throw Error('Choose a JSON file up to 32 MB.');
        const source=await file.text();
        if (pending!==ticket || !input.isConnected) return;
        const payload=JSON.parse(source);
        const classic=['Staple','Stapler'].includes(payload?.app);
        if (!classic && file.size>8*1024*1024) throw Error('Choose a native recovery file up to 8 MB.');
        function review(separateCards) {
          if (pending!==ticket || !input.isConnected) return;
          preview.replaceChildren();
          d.error.textContent='';
          const restore=classic ? restoreClassic : restorePlan;
          const candidate=restore(payload,{...options,separateCards});
          for (const warning of candidate.warnings) preview.append(el('p',warning,'ops-warning'));
          const names=new Map(options.staff.map(p=>[p.id,p.name]));
          const incoming=el('section');
          function update(choices) {
            result=null;
            agree.checked=false;
            agree.disabled=submit.disabled=true;
            d.error.textContent='';
            incoming.replaceChildren();
            if (candidate.relief && candidate.relief.some((_,i)=>!choices[i] && choices[i]!==null)) return;
            try {
              const rows=resolveRelief(candidate,choices,options.staff);
              const pit=rows.filter(r=>r.pit).length, suspended=rows.filter(r=>r.suspended && !r.pit).length;
              incoming.append(el('p','Current draft · '+lessons.length+' cards. Incoming · '+rows.length+
                ' cards including '+pit+' in Card Pit and '+suspended+' suspended. Preview and save separately. Undo is available before saving.'));
              const details=el('details'), list=el('ol');
              details.append(el('summary','Review incoming lessons'),list);
              for (const row of rows) list.append(el('li',[
                row.pit ? 'Card Pit' : row.suspended ? 'Suspended' : '',row.periods && 'P'+row.periods,
                row.teachers.map(id=>names.get(id)).join(', '),row.subject,row.className,row.venue,
                row.coverFor && 'Original team · '+row.coverFor.map(id=>names.get(id)).join(', '),
              ].filter(Boolean).join(' · ')));
              incoming.append(details);
              result={lessons:rows};
              agree.disabled=submit.disabled=false;
            } catch(error) { d.error.textContent=error.message; }
          }
          if (candidate.relief) reviewRelief(preview,candidate,names,update);
          else update([]);
          preview.append(incoming);
        }
        try { review(false); }
        catch (error) {
          if (error.code!=='CHANGED_CARDS') throw error;
          preview.append(el('p',error.message+' This discards the old grouping and suspension flags.','ops-warning'),
            button('Review as separate cards',()=>{
              try { review(true); }
              catch (error) { d.error.textContent=error.message; }
            }));
        }
      } catch(error) {
        if (pending===ticket) d.error.textContent=error instanceof SyntaxError ?
          'This file does not contain valid JSON.' : error.message;
      }
    };
    d.show();
  }));
}
