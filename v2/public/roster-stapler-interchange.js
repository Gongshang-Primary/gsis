import {combinedForms} from './stapler-cohorts.js';
import {planCount} from './stapler-times.js';
import {teacherMatches,reviewTeacherMatches} from './stapler-teacher-matches.js';
import {inspectNativeSetup,nativeScope,reviewNativeSetup} from './stapler-native-setup.js';
import {readClassicWorkbook,mergeWorkbook} from './stapler-workbook.js';
import {validClasses} from './stapler-classes.js';
import {legacyClassKey,plannerClassMap,plannerScope} from './roster-membership.js';
import { el, button } from './ui.js';
import { recoveryPlan, restorePlan, recoveryBlob, checkRecoverySize, maxRecoveryBytes } from './roster-stapler-native.js';
import { classicMarkerIssue, classicPlan, restoreClassic } from './roster-stapler-classic.js';
import { resolveRelief } from './roster-stapler-relief.js';
import { periods } from './suite-roster-policy.js';

const periodList=value=>periods(value).map(n=>'P'+n).join(', ');

// An import can change a future reset or restoration without moving a
// single tile. Resolve file references locally before comparing the cards.
function reviewRecovery(host,current,incoming,names) {
  const defaults=new Map(), links=new Map();
  const signature=row=>[row.subject,plannerScope(row),row.venue || '',!!row.groupOnly,
    row.teachers,periods(row.periods),!!row.pit];
  const label=row=>[row.subject,row.groupOnly?'TG '+row.className:row.className,row.venue].filter(Boolean).join(' · ');
  function collect(rows,side) {
    const cards=new Map(rows.map(row=>[row.id,row]));
    for (const row of rows) {
      if (row.recess) {
        const key=legacyClassKey(row.className);
        if (!defaults.has(key)) defaults.set(key,{name:row.className});
        defaults.get(key)[side]=periodList(row.defaultPeriods);
      }
      row.coverRefs?.forEach((ref,i)=>{
        if (!ref?.displaced && !ref?.original) return;
        const target=cards.get(ref.displaced || ref.original);
        if (!target) throw Error('Check the original and displaced cards in Review existing relief.');
        const key=JSON.stringify([signature(row),i,row.coverFor[i],ref.period,signature(target)]);
        if (!links.has(key)) {
          const who=(names.get(row.teachers[i]) || 'Replacement')+' covering '+(names.get(row.coverFor[i]) || 'original teacher');
          const kind=ref.displaced?'Card Pit':'Original lesson';
          const text=[who,row.pit?'Cover in Card Pit':periodList(row.periods),label(row),kind,label(target),'P'+ref.period].join(' · ');
          links.set(key,{text,balance:0});
        }
        links.get(key).balance+=side==='before'?-1:1;
      });
    }
  }
  collect(current,'before');
  collect(incoming,'after');
  const list=el('ul');
  for (const {name,before,after} of defaults.values()) if (before!==after)
    list.append(el('li',name+' · Reset recesses · '+(before || 'None')+' → '+(after || 'None')));
  for (const {text,balance} of links.values()) if (balance)
    list.append(el('li',(balance<0?'Removed link':'New link')+' · '+text+
      (Math.abs(balance)>1?' × '+Math.abs(balance):'')));
  if (!list.childElementCount) return;
  host.append(el('h4','Relief links and recess defaults'),list);
  if ([...links.values()].some(link=>link.balance<0))
    host.append(el('p','Removing a link changes what happens when you restore the original teacher. A displaced lesson without its link stays in Card Pit.','ops-warning'));
}

// Include every displaced period, including unplaced cards and blocks.
// Grouping and row identifiers can change on an otherwise identical import.
function reviewDisplaced(host,current,incoming,names,represented) {
  const counts=new Map();
  function keys(row) {
    const slots=periods(row.periods);
    return (slots.length ? slots : [null]).map(n=>[n,JSON.stringify([n,row.subject,plannerScope(row),
      row.venue||'',!!row.groupOnly,row.teachers,row.coverFor,!!row.suspended,!!row.pit,!!row.recess,row.mat])]);
  }
  for (const row of incoming) for (const [,key] of keys(row)) counts.set(key,(counts.get(key)||0)+1);
  const list=el('ul'), missing=new Set(), known=new Set(represented);
  for (const row of current) {
    const absent=[];
    for (const [n,key] of keys(row)) {
      if (counts.get(key)) counts.set(key,counts.get(key)-1);
      else absent.push(n===null?'No period':'P'+n);
    }
    if (!absent.length) continue;
    for (const id of row.teachers) if (represented && !known.has(id)) missing.add(names.get(id));
    list.append(el('li',[row.pit?'Card Pit':row.mat?'Suspension':row.recess?'Recess':'',
      absent.join(', '),row.teachers.map(id=>names.get(id)).join(', '),row.subject,row.groupOnly ? 'TG '+row.className : row.className,row.venue]
      .filter(Boolean).join(' · ')));
  }
  if (!list.childElementCount) return;
  const review=el('details');
  review.open=true;
  review.append(el('summary','Current cards that change or disappear · '+list.childElementCount),list);
  if (missing.size) host.append(el('p','No matching teacher entry in this file for '+[...missing].join(', ')+
    '. Replacing the draft will remove their current cards. Check the source before continuing.','ops-warning'));
  host.append(review);
}

// Make the scope explicit. A teacher present in the workbook with no cards
// on this day differs from a teacher who was never in the source roster.
function reviewWorkbook(host,workbook,candidate,options,refresh) {
  const {blank,missing,unmatched,represented}=candidate.rosterReview;
  const names=new Map(options.staff.map(p=>[p.id,p.name]));
  host.append(el('h3','Review workbook teachers'));
  for (const [label,values] of [['Matched teachers',represented.map(id=>names.get(id))],
      ['No lesson cards on this day',blank],['In the plan only',missing],['No match in Plan staff',unmatched]]) {
    const section=el('details');
    section.open=values.length>0 && values.length<=8;
    section.append(el('summary',label+' · '+values.length),el('p',values.join(', ') || 'None'));
    host.append(section);
  }
  function choose(label,values) {
    const wrapper=el('label',label), input=el('select');
    input.add(new Option('Choose an option',''));
    for (const [value,name] of values) input.add(new Option(name,value));
    wrapper.append(input);
    input.onchange=refresh;
    host.append(wrapper);
    return input;
  }
  const week=workbook.week!=='single' && !['odd','even'].includes(options.parity || options.week) &&
    choose('School week for '+options.date,[['odd','Odd Week'],['even','Even Week']]);
  if (week) host.append(el('p','The school week is unavailable here. Check the date against the school timetable.','ops-warning'));
  const scope=choose('Current lessons',[
    ['keep','Keep teachers outside the workbook and park replaced lessons'],
    ['replace','Replace all current lessons with the selected day'],
  ]);
  host.append(el('p','Keeping teachers also keeps current mats, recess and parked cards. A workbook teacher with no cards on this date will have their current lessons parked.'));
  return ()=>{
    if (!scope.value || week && !week.value) return '';
    if (week && week.value!==workbook.week) throw Error('The school week does not match the selected sheet. Check the date in Classic.');
    return scope.value;
  };
}

function reviewRelief(host,candidate,names,update) {
  const choices=new Array(candidate.relief.length);
  const slots=new Map();
  for (const row of candidate.lessons) if (!row.pit && !row.suspended)
    for (const p of periods(row.periods)) for (const id of row.teachers) slots.set(id+':'+p,row);
  host.append(el('h3','Review existing relief'),el('p',
    'Keep the original lesson or turn the selected cover into a timetable lesson. When cover has moved to another period, the original lesson stays in its own slot. It creates no absence, relief record or notification.'));
  host.append(el('p','Removing cover keeps the original lesson and parks the linked cover in Card Pit.'));
  for (const [i,{teacher,period,cover,status,kind,displaced,targetPeriod}] of candidate.relief.entries()) {
    const row=slots.get(teacher+':'+period), own=slots.get((displaced ?? cover)+':'+period);
    const item=el('fieldset'), action=el('select'), target=el('select');
    const label=['P'+period,names.get(teacher),row?.subject,row?.className,row?.venue].filter(Boolean).join(' · ');
    item.append(el('legend',label),el('p',status+' · '+(kind==='combine'?'Combination':'Cover')+' · '+names.get(cover)));
    if (kind==='combine' && targetPeriod===undefined && own) item.append(el('p','If the selected teacher has a conflicting lesson, combining parks it in Card Pit. Choosing another teacher keeps this lesson active for '+names.get(displaced ?? cover)+' · '+
      [own.subject,own.className].filter(Boolean).join(' · ')+'.','ops-warning'));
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
  downloadFile(file,filename);
}
export function downloadFile(file,filename) {
  const link=el('a');
  link.href=URL.createObjectURL(file);
  link.download=filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}

export function recoveryDownload(dialog,source,{title='Download recovery JSON',detail,filename='Recovery',verify}={}) {
  return button(title,()=>{
    const d=dialog(title);
    if (detail) d.add(el('p',detail));
    try {
      const options=source(), {date,lessons}=options;
      d.add(el('p','Planning notes are separate. In Plan management, start editing and choose Files, then Download private planning notes. Keep both files securely.'));
      d.add(el('p','Save '+date+' with teacher names and lessons. Store this file securely. It contains no approval, access requests or relief assignments.'),
        el('p','Older STAPLER planners show team lessons as separate teacher cards and suspended lessons in the Card Pit. Individual recess defaults and ad hoc class recesses may only appear in V2. Staff identifiers are local to the file. Verify teacher links before using the old planner.'));
      if (lessons.some(l=>l.mat))
        d.add(el('p','Only V2 restores group, shared class and nonconsecutive suspension markers. Earlier versions omit these markers.','ops-warning'));
      if (lessons.some(l=>l.coverFor))
        d.add(el('p','This file includes original teacher links for converted cover. Only V2 restores these links.','ops-warning'));
      const {plan,reason}=recoveryPlan(options);
      const file=recoveryBlob(plan);
      if (file.size>8*1024*1024)
        d.add(el('p','Large backup · '+(file.size/1024/1024).toFixed(1)+' MiB. Earlier V2 builds cannot open files above 8 MiB. Verify this file in the current planner before leaving.','ops-warning'));
      if (reason) d.add(el('p','V2 recovery only. '+reason+' This backup keeps the original V2 cards. Older planners cannot open it.','ops-warning'));
      d.submit('Download JSON',async()=>{
        if (verify) await verify();
        downloadFile(file,'GSiS_Stapler_'+filename+'_'+date+'.json');
      });
    } catch (error) { d.error.textContent=error.message; }
    d.show();
  });
}

export function classicDownload(dialog,options,verify) {
  const {date,lessons}=options;
  return button('Export Classic 4.3 JSON',()=>{
    const d=dialog('Export Classic 4.3 JSON');
    d.add(el('p','Open this file in the GSiS Classic 4.3 download. It contains one weekday and teacher names. It excludes the source workbook and all relief records. Store it securely.'),
      el('p','Classic reads Class · Group as separate fields and shows suspended lessons in the Card Pit. Saving again in Classic splits team lessons into separate cards and removes V2 suspension flags. Keep the recovery JSON to retain the original groups and flags.'));
    const issue = classicMarkerIssue(lessons,planCount(options.starts));
    if (issue) {
      d.add(el('p',issue,'ops-warning'));
      d.show();
      return;
    }
    if (lessons.some(l=>l.mat))
      d.add(el('p','Classic retains the suspended periods. Keep the recovery JSON for marker IDs and reasons.','ops-warning'));
    if (options.formLevels!==undefined)
      d.add(el('p','Classic drops form levels. Use recovery JSON to keep recess groups.','ops-warning'));
    if (options.emptyClasses?.length)
      d.add(el('p','Classic drops empty regular classes. Download recovery JSON to keep them.','ops-warning'));
    if (lessons.some(l=>l.coverFor))
      d.add(el('p','Classic drops original teacher links for converted cover. Download recovery JSON to keep them.','ops-warning'));
    d.submit('Download Classic JSON',()=>{
      verify?.();
      save(classicPlan(options),'GSiS_Classic_4.3_'+date+'.json',32000000);
    });
    d.show();
  });
}

export function interchange(tools,options) {
  const {date,lessons,editing,dialog,edit,isCurrent}=options;
  tools.append(recoveryDownload(dialog,()=>options,options.recovery));
  tools.append(classicDownload(dialog,options));
  if (!editing) return;
  tools.append(button('Import JSON',()=>{
    const d=dialog('Import JSON');
    d.add(el('p','Choose a Classic 4.3 plan, V2 offline backup, native STAPLER plan or recovery file for '+date+'. The file stays on this device. Review lesson cards, Card Pit, suspension markers, recess and any relief decisions. Staff are matched by unique timetable or full name.'),
      el('p','Only a plan manager can restore compatible native setup. Existing staff links, school settings, the uploaded baseline and access stay unchanged. File approvals, pending actions, private notes and absence records stay in the file.'));
    const input=d.field('Recovery JSON','','file');
    input.accept='.json,application/json';
    input.required=true;
    const preview=el('div'), confirm=el('label'), agree=el('input');
    agree.type='checkbox';
    agree.required=true;
    confirm.append(agree,' Replace my current draft with the reviewed lessons and accept the listed differences.');
    d.add(preview,confirm);
    d.submit('Replace draft',()=>{
      if (!result || !agree.checked || !isCurrent() || !edit(result.lessons,result.classImport))
        throw Error('The plan is no longer current. Reopen it and review the file again.');
    });
    const submit=d.actions.lastElementChild;
    let ticket=0, result;
    submit.disabled=agree.disabled=true;
    agree.onchange=()=>{submit.disabled=!result || !agree.checked;};
    input.onchange=async()=>{
      const pending=++ticket, file=input.files[0];
      result=null;
      agree.checked=false;
      agree.disabled=submit.disabled=true;
      d.error.textContent='';
      preview.replaceChildren();
      if (!file) return;
      try {
        if (file.size>maxRecoveryBytes) throw Error('Choose a JSON file up to 32 MiB.');
        const source=await file.text();
        if (pending!==ticket || !input.isConnected) return;
        const payload=JSON.parse(source);
        const classic=['Staple','Stapler'].includes(payload?.app);
        if (!classic) checkRecoverySize(payload,file.size);
        let workbook;
        if (classic && payload.dayFormat!==1) {
          const progress=el('p','Checking the embedded workbook on this device…');
          preview.append(progress);
          try { workbook=await readClassicWorkbook(payload); }
          finally { progress.remove(); }
          if (pending!==ticket || !input.isConnected) return;
        }
        const rows=teacherMatches(payload,options,workbook);
        const choices={mapping:new Map()};
        function review(mode,separateCards=false) {
          if (pending!==ticket || !input.isConnected) return;
          result=null;
          agree.checked=false;
          agree.disabled=submit.disabled=true;
          preview.replaceChildren();
          d.error.textContent='';
          reviewTeacherMatches(preview,rows,choices,options,()=>render(''));
          const reviewed=choices.mapping.size ? {...options,teacherMapping:new Map(choices.mapping)} : options;
          const setup=classic ? null : inspectNativeSetup(payload,reviewed);
          if (!reviewNativeSetup(preview,setup,reviewed,mode,separateCards,render)) return;
          const source=nativeScope(setup,reviewed,mode);
          const restore=classic ? restoreClassic : restorePlan;
          const candidate=restore(payload,{...source,workbook,separateCards});
          if ([...(candidate.customClasses || []),...(candidate.emptyClasses || [])].some(name=>/[;/]/.test(name)))
            throw Error('Rename the single class containing a slash or semicolon in Plan classes before transferring this backup.');
          for (const warning of candidate.warnings) preview.append(el('p',warning,'ops-warning'));
          const incomingNames=plannerClassMap(candidate.lessons,candidate.emptyClasses);
          if (!candidate.lessons.length) {
            const count=planCount(source.starts);
            if (lessons.some(row=>[...periods(row.periods),...periods(row.defaultPeriods)].some(p=>p>=count) ||
                row.coverRefs?.some(ref=>ref?.period>=count)))
              throw Error('The new period times would leave current cards outside this plan. Review the lessons first.');
            candidate.lessons=lessons;
            const text=candidate.customClasses?.length || candidate.emptyClasses?.length ?
              'This file contains only class names.' : 'This file contains no lessons.';
            preview.append(el('p',text+' Your existing lessons will stay in the draft.','ops-warning'));
          }
          let classImport=source.classImport;
          if (candidate.formLevels || candidate.customClasses || candidate.emptyClasses || options.customClasses?.length || options.emptyClasses?.length) {
            const current={customClasses:options.customClasses || [],emptyClasses:options.emptyClasses || [],formLevels:options.formLevels};
            if (payload.format!=='gsis-stapler/2' && current.customClasses.some(name=>
              incomingNames.has(legacyClassKey(name)) && !candidate.customClasses?.some(label=>legacyClassKey(label)===legacyClassKey(name))))
              throw Error('A regular class in this file is a custom class here. Review the class list before importing.');
            const customClasses=[...plannerClassMap([],[...current.customClasses,...(candidate.customClasses || [])]).values()];
            const forms=combinedForms(current.formLevels,candidate.formLevels,customClasses,incomingNames);
            const regular=plannerClassMap([],[...current.emptyClasses,...(candidate.emptyClasses || []),...(forms || []).map(f=>f.name)]);
            const emptyClasses=[...regular.values()];
            const formLevels=forms?.map(f=>({name:regular.get(legacyClassKey(f.name)),level:f.level}));
            const all=[...plannerClassMap(candidate.lessons,[...customClasses,...emptyClasses]).values()];
            const changed=JSON.stringify(current)!==JSON.stringify({customClasses,emptyClasses,formLevels});
            if ((changed || payload.format!=='gsis-stapler/recovery/1') &&
                (!validClasses(customClasses) || !validClasses([...customClasses,...emptyClasses],1000) || !validClasses(all,1000)))
              throw Error('Imported class names conflict with this plan. Check aliases and custom classes first.');
            preview.append(el('p','Custom classes · '+(customClasses.join(', ') || 'None')),
              el('p','Additional class rows · '+(emptyClasses.join(', ') || 'None')));
            if (candidate.formLevels) preview.append(el('p','Planning form levels · '+
              (formLevels.map(f=>f.name+' (P'+f.level+')').join(', ') || 'None')+'. This does not change supervision rules.'));
            if (changed) {
              if (!options.canConfigure) throw Error('Only a plan manager can import a changed class list.');
              classImport={...classImport,customClasses,emptyClasses,...(formLevels ? {formLevels} : {})};
              preview.append(el('p','Saving this draft also updates the planning class list.','ops-warning'));
            }
          }
          if (mode==='setup') preview.append(el('p','Saving adds the reviewed setup to this plan. The import remains a draft until you preview and save.','ops-warning'));
          const names=new Map(source.staff.map(p=>[p.id,p.name]));
          const incoming=el('section');
          let previous=[];
          const selection=workbook && reviewWorkbook(preview,workbook,candidate,options,()=>update(previous));
          function update(choices) {
            previous=choices;
            result=null;
            agree.checked=false;
            agree.disabled=submit.disabled=true;
            d.error.textContent='';
            incoming.replaceChildren();
            if (candidate.relief && candidate.relief.some((_,i)=>!choices[i] && choices[i]!==null)) return;
            try {
              const scope=selection ? selection() : 'replace';
              if (!scope) return;
              let rows=resolveRelief(candidate,choices,source.staff);
              if (scope==='keep') rows=mergeWorkbook(lessons,rows,candidate.represented,classImport || options);
              const pit=rows.filter(r=>r.pit).length, suspended=rows.filter(r=>r.suspended && !r.pit).length;
              incoming.append(el('p','Current draft · '+lessons.length+' cards. Incoming · '+rows.length+
                ' cards including '+pit+' in Card Pit and '+suspended+' suspended. Preview and save separately. Undo is available before saving.'));
              const details=el('details'), list=el('ol');
              details.append(el('summary','Review incoming lessons'),list);
              for (const row of rows) list.append(el('li',[
                row.pit ? 'Card Pit' : row.suspended ? 'Suspended' : '',row.periods && 'P'+row.periods,
                row.teachers.map(id=>names.get(id)).join(', '),row.subject,row.className,row.venue,
                row.recess && 'Reset to '+periodList(row.defaultPeriods),
                row.coverFor && 'Original team · '+row.coverFor.map(id=>names.get(id)).join(', '),
              ].filter(Boolean).join(' · ')));
              reviewRecovery(incoming,lessons,rows,names);
              reviewDisplaced(incoming,lessons,rows,names,scope==='keep' ? undefined : candidate.represented);
              incoming.append(details);
              result={lessons:rows,classImport};
              agree.disabled=false;
            } catch(error) { d.error.textContent=error.message; }
          }
          if (candidate.relief) reviewRelief(preview,candidate,names,update);
          else update([]);
          preview.append(incoming);
        }
        function render(mode,separateCards=false) {
          try { review(mode,separateCards); }
          catch (error) {
            if (error.code!=='CHANGED_CARDS' || separateCards) { d.error.textContent=error.message; return; }
            preview.append(el('p',error.message+' This discards the old grouping and suspension flags.','ops-warning'),
              button('Review as separate cards',()=>render(mode,true)));
          }
        }
        render('');
      } catch(error) {
        if (pending===ticket) d.error.textContent=error instanceof SyntaxError ?
          'This file does not contain valid JSON.' : error.message;
      }
    };
    d.show();
  }));
}
