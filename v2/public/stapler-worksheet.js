import {el,button} from './ui.js';
import {checkWorksheet,describeDuty as describe,gridTotals,instructionStatus,notesBackup,prepareRows,restoreNotes,separateChangedDuties,teacherPeriods} from './stapler-dated-rows.js';
import {downloadFile} from './roster-stapler-interchange.js';
import {plannerClasses} from './roster-membership.js';
import {planTime} from './stapler-times.js';
import {periods} from './suite-roster-policy.js';
import {maxRecoveryBytes} from './roster-stapler-native.js';

function section(title,lines) {
  const details=el('details');
  details.append(el('summary',title+' ('+lines.length+')'));
  const list=el('ol');
  list.style.whiteSpace='pre-wrap';
  list.style.overflowWrap='anywhere';
  for(const line of lines)list.append(el('li',line));
  details.append(list);
  return details;
}

const words=value=>value.toLowerCase().trim().split(/\s+/);
const includes=(text,terms)=>terms.every(term=>text.includes(term));

export function planningNotes(sheet,lessons,names,matches) {
  if (!sheet || (!sheet.entries.length && !sheet.notes.length)) return;
  matches??=instructionStatus(sheet,lessons);
  const lines=sheet.entries.map((e,i)=>(matches[i]?'':'Original duty changed. Review before use. ')+
    e.ref+' · '+describe(e,names)+'\n'+e.instruction);
  const all=[...sheet.notes,...lines];
  const panel=section('Planning notes · '+sheet.date,all);
  if(all.length>1) {
    const search=el('input'),count=el('span',null,'hint');
    search.type='search';
    search.placeholder='Teacher, period, venue or text';
    search.setAttribute('aria-label','Find planning notes');
    count.setAttribute('role','status');
    const list=panel.lastChild,items=[...list.children];
    search.oninput=()=>{
      const terms=words(search.value);
      let found=0;
      items.forEach((item,i)=>{
        item.hidden=!includes(all[i].toLowerCase(),terms);
        if(!item.hidden) found++;
      });
      count.textContent=search.value ? ' '+found+' of '+items.length+' notes' : '';
    };
    list.before(search,count);
  }
  panel.firstChild.after(el('p','For planners only. These notes are separate from relief instructions, lesson exports and notifications. Keep the source file with your recovery copy.','hint'));
  if(matches.includes(false)) {
    panel.open=true;
    panel.firstChild.after(el('p','Some duties changed. Review the original instructions below.','ops-warning'));
  }
  return panel;
}

function noteCounts(sheet,matches) {
  const attached=sheet.entries.filter((_,i)=>matches[i]);
  const count=attached.reduce((n,row)=>n+teacherPeriods(row),0);
  return el('p','Day notes '+sheet.notes.length+' · Duty instructions '+attached.length+
    ' · Teacher periods with instructions '+count,'hint');
}

function gridReview(rows,known,names) {
  const {teachers,classes,groups,other,shared,unassignedGroupPeriods,otherPeriods,sharedPeriods,extraAppearances}=gridTotals(rows,known);
  const panel=el('details');
  panel.append(el('summary','Active lessons · Teacher POV '+teachers+' · Class POV '+classes+
    (groups.length?' · Groups without a class '+groups.length:'')));
  panel.addEventListener('toggle',function populate(){
    if(!panel.open)return;
    panel.removeEventListener('toggle',populate);
    panel.append(el('p','Teacher periods without a class '+(unassignedGroupPeriods+otherPeriods)+
      ' · Shared across classes '+sharedPeriods+' · Extra class appearances '+extraAppearances));
    if(groups.length) panel.append(el('p','Teacher periods in groups without a verified class '+unassignedGroupPeriods));
    panel.append(el('p','Counts exclude breaks, the Card Pit and grey originals. Each teacher has one card per period. That card appears under every listed class. Duties without a class appear only in Teacher POV.'));
    if(groups.length)panel.append(el('p','Check the teaching groups against the source. Only add classes when membership is verified.','ops-warning'));
    for(const [title,list] of [['Teaching groups without a class',groups],['Other duties without a class',other],['Lessons in several classes',shared]])
      if(list.length)panel.append(section(title,list.map(row=>describe(row,names))));
  });
  return panel;
}

export function worksheetControls(files,host,plan) {
  const names=new Map(plan.staff.map(t=>[t.id,t.name]));
  if(plan.worksheet)host.append(gridReview(plan.lessons,plan.knownClasses,names));
  const matches=plan.worksheet && instructionStatus(plan.worksheet,plan.lessons);
  const notes=planningNotes(plan.worksheet,plan.lessons,names,matches);
  if(notes)host.append(noteCounts(plan.worksheet,matches),notes);
  if(!plan.editing)return;
  if(notes && matches.includes(false)) {
    notes.append(button('Review changed instructions',()=>{
      const d=plan.dialog('Review changed instructions',true);
      const next=separateChangedDuties(plan.worksheet,plan.staff,plan.lessons);
      d.add(el('p','Keep the original teacher, periods and text in planning notes. Changed instructions will no longer be attached to lessons. Save the draft separately.'),
        section('Previous duties',next.notes.slice(plan.worksheet.notes.length)));
      d.actions.append(button('Keep as notes in local draft',()=>{
        if(!plan.current() || !plan.accept(plan.lessons,next)) {
          d.error.textContent='The plan or editing lock changed. Reopen the current plan.';
          return;
        }
        d.close();
      },'primary'));
      d.show();
    }));
  } else {
    files.append(button('Write planning notes',()=>writeNotes(plan,names)));
    if(notes)files.append(button('Download private planning notes',()=>downloadNotes(plan,matches)));
    files.append(button('Restore private planning notes',()=>reviewNotes(plan,names)));
  }
  files.append(button('Import timetable rows',()=>review(plan,names)));
}

function downloadNotes(plan,matches) {
  const d=plan.dialog('Download private planning notes');
  d.add(el('p',plan.date+' · Version '+plan.version+(plan.dirty?' · Includes local changes':'')),
    noteCounts(plan.worksheet,matches),
    el('p','This readable JSON contains private instructions, teacher names and duty details. Keep it in authorised school storage. Download the timetable recovery file separately.','ops-warning'));
  d.submit('Download private JSON',async()=>{
    if(!plan.current())throw Error('Check the date and editing lock before downloading.');
    const file=new Blob([JSON.stringify(notesBackup(plan))],{type:'application/json'});
    if(file.size>maxRecoveryBytes)throw Error('This private file exceeds the recovery size. Keep your original source.');
    await plan.verifyNotes();
    downloadFile(file,'GSiS_Private_Notes_'+plan.date+'_v'+plan.version+(plan.dirty?'_draft':'')+'.json');
  });
  d.show();
}

function reviewNotes(plan,names) {
  const d=plan.dialog('Restore private planning notes',true);
  const file=el('input'),result=el('div'),consent=el('input');
  file.type='file';
  file.accept='.json,application/json';
  file.setAttribute('aria-label','Private planning notes file');
  consent.type='checkbox';
  const label=el('label',' I checked the date, teachers, duties and instructions. Replace the notes in this local draft.');
  label.prepend(consent);
  d.add(el('p',plan.date+' · Version '+plan.version+' · Restore the timetable first. This file replaces only planning notes. It cannot change lessons, teacher links or approvals.'),file,result);
  let ticket=0,reviewed;
  const apply=button('Replace notes in local draft',()=>{
    if(!reviewed || !consent.checked)return;
    if(!plan.current() || !plan.accept(plan.lessons,reviewed)) {
      d.error.textContent='The plan or editing lock changed. Reopen this date.';
      return;
    }
    d.close();
  },'primary');
  apply.disabled=true;
  d.actions.append(apply);
  consent.onchange=()=>{apply.disabled=!reviewed || !consent.checked;};
  file.onchange=async()=>{
    const id=++ticket;
    reviewed=undefined;
    result.replaceChildren();
    consent.checked=false;
    apply.disabled=true;
    d.error.textContent='';
    const selected=file.files[0];
    if(!selected)return;
    try {
      if(selected.size>maxRecoveryBytes)throw Error('This file exceeds the recovery size.');
      const text=await selected.text();
      if(id!==ticket || !file.isConnected)return;
      if(!plan.current())throw Error('Check the date and editing lock.');
      const input=JSON.parse(text);
      const sheet=restoreNotes(input,plan);
      const old=planningNotes(plan.worksheet,plan.lessons,names);
      if(old)result.append(el('h3','Current notes to replace'),old);
      const status=instructionStatus(sheet,plan.lessons);
      const incoming=planningNotes(sheet,plan.lessons,names,status);
      result.append(el('h3','Private backup · '+input.date+' · Version '+input.version+(input.local?' · Local draft':'')),
        noteCounts(sheet,status),incoming,
        el('p','Check both versions. Use Undo to reverse this change before saving. Preview and save the draft separately.','ops-warning'),label);
      reviewed=sheet;
    } catch(error) {
      if(id===ticket && file.isConnected)d.error.textContent=error instanceof SyntaxError?
        'Choose a complete private planning notes JSON file.':error.message;
    }
  };
  d.show();
}

// Imported instructions keep their source and complete team and period scope.
// New instructions apply to one period for the whole teaching team.
function writeNotes(plan,names) {
  const sheet=plan.worksheet ?? {date:plan.date,notes:[],entries:[]};
  const records=[{title:'New date note',value:''}];
  const occupied=new Set(), refs=new Set();
  sheet.notes.forEach((value,n)=>records.push({title:'Date note '+(n+1),value,n}));
  sheet.entries.forEach((entry,n)=>{
    refs.add(entry.ref);
    records.push({title:entry.ref+' · '+describe(entry,names),value:entry.instruction,n,entry});
    for(const id of entry.teachers) for(const p of periods(entry.periods,false)) occupied.add(id+':'+p);
  });
  for(const row of plan.lessons) {
    if(row.pit || row.mat || row.recess || row.suspended || row.coverFor || row.coverRefs)continue;
    for(const p of periods(row.periods,false)) {
      if(row.teachers.some(id=>occupied.has(id+':'+p)))continue;
      const entry={teachers:row.teachers,subject:row.subject,className:row.className,venue:row.venue || '',
        ...(row.groupOnly?{groupOnly:true}:{}),periods:String(p)};
      records.push({title:describe(entry,names),value:'',entry});
    }
  }
  const d=plan.dialog('Write planning notes',true);
  d.add(el('p',plan.date+' · For planners only. Instructions apply to every teacher and period shown. They stay out of relief messages and exports.'));
  const search=d.field('Find a note or duty','','search');
  search.placeholder='Teacher, period, venue or text';
  search.onkeydown=e=>{if(e.key==='Enter')e.preventDefault();};
  const select=el('select'),target=el('label','Date note or duty'),scope=el('p'),input=el('textarea');
  const label=el('label','Planner instruction');
  input.rows=5;
  input.required=true;
  input.style.font='inherit';
  input.style.minWidth='0';
  target.append(select);
  label.append(input);
  scope.style.overflowWrap='anywhere';
  scope.setAttribute('role','status');
  d.add(target,scope,label,el('p','Keep one change at a time. Preview and save the draft separately.','hint'));
  let current;
  select.onchange=()=>{
    current=records[select.value];
    scope.textContent=current?.title ?? 'No match. Change the search.';
    input.disabled=!current;
    input.value=current?.value ?? '';
    d.error.textContent='';
  };
  const searchable=records.map(r=>(r.title+' '+r.value).toLowerCase());
  search.oninput=()=>{
    const terms=words(search.value), options=[];
    records.forEach((r,i)=>{
      if(includes(searchable[i],terms))options.push(new Option(r.title,String(i)));
    });
    select.replaceChildren(...options);
    select.onchange();
  };
  input.oninput=()=>{search.disabled=select.disabled=input.value!==current.value;};
  search.oninput();
  d.submit('Keep in local draft',()=>{
    if(!current || input.value===current.value)throw Error('Select a note or duty and enter a change.');
    const {entry,n}=current, instruction=input.value;
    const next={date:sheet.date,notes:sheet.notes.slice(),entries:sheet.entries.slice()};
    if(!entry)next.notes[n ?? next.notes.length]=instruction;
    else if(n!==undefined)next.entries[n]={...entry,instruction};
    else {
      let serial=1;
      while(refs.has('Plan '+serial))serial++;
      next.entries.push({...entry,ref:'Plan '+serial,instruction});
    }
    checkWorksheet(next,plan.date,plan.lessons);
    if(!plan.current() || !plan.accept(plan.lessons,next))throw Error('The draft or editing lock changed. Reopen the date.');
  });
  d.show();
}

// Choices last only for this file review. Do not create staff, rename
// classes or carry an alias from one date to another.
function mappings(file,plan,container,invalidate) {
  const rows=file.rows;
  const teachers=plan.staff.map(t=>t.name);
  const uniqueNames=teachers.filter((name,i)=>teachers.indexOf(name)===i && teachers.lastIndexOf(name)===i);
  const classes=plannerClasses(plan.lessons,plan.knownClasses);
  const lists=(key)=>rows.map(row=>row?.[key]).filter(Array.isArray);
  const groups=[
    ['Teacher','teachers',uniqueNames,[...lists('teachers'),...(Array.isArray(file.represented)?[file.represented]:[])]],
    ['Class','classes',classes,lists('classes')],
  ];
  const choices=[];
  for(const [kind,key,options,arrays] of groups) {
    const source=new Set(arrays.flat());
    for(const value of source) {
      if(typeof value!=='string' || !value.trim() || options.includes(value))continue;
      const label=el('label',kind+' · '+value);
      const select=el('select');
      select.add(new Option('Choose a verified match',''));
      for(const name of options) if(!source.has(name))select.add(new Option(name,name));
      select.onchange=invalidate;
      label.append(select);
      container.append(label);
      choices.push({value,select,key});
    }
  }
  if(!choices.length)return;
  container.prepend(el('p','Check each source label against this plan. No automatic matches. If a verified match is missing, correct the file or plan setup. Review rows again after choosing.','ops-warning'));
  return ()=>{
    const targets={teachers:new Map(),classes:new Map()};
    for(const {value,select,key} of choices) {
      if(!select.value || [...targets[key].values()].includes(select.value))throw Error('Check the match for '+value+'. Choose a different verified name for each source label.');
      targets[key].set(value,select.value);
    }
    const next=structuredClone(file);
    for(const row of next.rows) for(const key of ['teachers','classes'])
      if(Array.isArray(row?.[key])) row[key]=row[key].map(name=>targets[key].get(name) ?? name);
    if(Array.isArray(next.represented)) next.represented=next.represented.map(name=>targets.teachers.get(name) ?? name);
    return next;
  };
}

const parkLabel='Replace all and park prior lessons';
function reviewParking(plan,ready,names) {
  function counts(rows) {
    const result=new Map();
    for(const row of rows) {
      if(row.mat || row.recess || row.suspended) continue;
      const n=periods(row.periods,false).length;
      for(const id of row.teachers) result.set(id,(result.get(id)||0)+n);
    }
    return result;
  }
  const original=counts((plan.startLessons || []).filter(row=>!row.pit)),parked=counts(ready.parked);
  const assigned=counts(ready.incoming.map(i=>i.row));
  const total=[...parked.values()].reduce((a,b)=>a+b,0);
  const holder=el('div'),cleared=[];
  const rows=plan.staff.map(({id,name})=>{
    const next=assigned.get(id)||0, prior=parked.get(id)||0;
    if(prior && !next)cleared.push(name+' · '+prior);
    return name+(plan.startLessons?' · Starting day '+(original.get(id)||0):'')+
      ' · To Pit '+prior+' · Active '+next;
  });
  holder.append(el('p','Active teacher periods '+ready.assignments+' · Teachers '+assigned.size+' · Periods moving to Card Pit '+total),
    el('p',ready.unchanged?'All current assignments already match. No duplicate cards will be added.':
      'Only incoming lessons will be active. Unlisted teachers will have no active lessons. Absences and availability stay unchanged.','ops-warning'),
    section('Teachers losing all active lessons',cleared),
    section('Teacher periods',rows),
    section('Lessons moving to Card Pit',ready.parked.map(row=>describe(row,names))));
  if(plan.startLessons) holder.append(section('Original starting lessons',plan.startLessons
    .filter(r=>!r.recess && !r.mat && !r.pit && !r.suspended).map(row=>describe(row,names))));
  else holder.append(el('p','Starting day comparison unavailable. Verify this plan before proceeding.','ops-warning'));
  return holder;
}

function review(plan,names) {
  const d=plan.dialog('Import timetable rows',true);
  const title=plan.date+' · Version '+plan.version;
  const file=el('input'),paste=el('textarea'),result=el('div');
  file.type='file';
  file.accept='.json,application/json';
  file.setAttribute('aria-label','Dated timetable JSON file');
  paste.rows=5;
  paste.style.width='100%';
  paste.setAttribute('aria-label','Dated timetable JSON');
  paste.spellcheck=false;
  paste.placeholder='Paste gsis-stapler-rows-v1 JSON here or choose a file above.';
  const consent=el('input');
  consent.type='checkbox';
  const choice=el('label',' I checked this date, the bell times, all changes and the unlisted teachers.');
  choice.prepend(consent);
  const labels=Array.from({length:plan.count},(_,p)=>'P'+p+' · '+planTime(p,plan.starts,plan.ends).join(' to '));
  d.add(el('p',title),el('p','Use one file for this date. Review the rows locally. The upload and working timetable stay unchanged. This does not confirm or publish a plan.'),
    section('Plan teachers',[...names.values()]),section('Plan classes',plannerClasses(plan.lessons,plan.knownClasses)),
    section('Period times',labels),file,paste);
  const mapping=el('div');
  const action=el('select');
  action.setAttribute('aria-label','Import action');
  action.add(new Option('Use the mode in the file','file'));
  action.add(new Option(parkLabel,'authoritative'));
  action.onchange=invalidate;
  let reviewed,ticket=0,resolve;
  const check=button('Review rows',()=>{
    invalidate();
    if(!plan.current()) return stale();
    let payload;
    try {payload=JSON.parse(paste.value);}
    catch {d.error.textContent='Check the JSON. Use one complete dated document.';return;}
    const source=payload;
    if (Array.isArray(payload?.rows) && payload.date===plan.date && payload.format==='gsis-stapler-rows-v1') {
      if (!resolve) {
        resolve=mappings(payload,plan,mapping,invalidate);
        if(resolve)return;
      } else {
        try {payload=resolve();}
        catch(error) {d.error.textContent=error.message;return;}
      }
    }
    if(action.value==='authoritative'){
      if(!['replace','authoritative'].includes(payload?.mode)) {
        d.error.textContent='Use a full day file with mode replace or authoritative. A partial file cannot replace the day.';
        return;
      }
      payload.mode='authoritative';
    }
    const ready=prepareRows(payload,plan);
    if(ready.issues.length) {
      const issues=section('Rows to correct',ready.issues);
      issues.open=true;
      result.append(issues);
      d.error.textContent='Nothing imported. Correct the source and review again.';
      return;
    }
    const {incoming,retained,removed,worksheet,moves,represented}=ready;
    const covered=new Set(incoming.flatMap(({row})=>row.teachers));
    const missing=plan.staff.filter(t=>!covered.has(t.id)).map(t=>t.name);
    const replace=payload.mode==='replace' || ready.authoritative;
    const matches=key=>{
      const labels=new Map();
      payload.rows.forEach((row,i)=>row[key]?.forEach((name,j)=>labels.set(source.rows[i][key][j],name)));
      if(key==='teachers')payload.represented?.forEach((name,i)=>labels.set(source.represented[i],name));
      return [...labels].map(([before,after])=>before===after?before+' · Exact':before+' → '+after);
    };
    result.append(el('h3',title+' · '+(ready.authoritative?parkLabel:replace?'Replace timetable':represented?'Replace selected teacher days':'Overlay named periods')),
      ready.authoritative?reviewParking(plan,ready,names):
      el('p',replace?'All active lessons will be removed without parking. Choose Replace all and park prior lessons to keep them in the Card Pit.':
        represented?'Replace the entire day for each represented teacher, including blanks. Other teachers keep their current lessons.':
        'Only the listed teacher periods change. Unlisted periods remain on this date.','ops-warning'),
      el('p',incoming.length+(ready.unchanged?' matching':' new')+' rows · '+covered.size+' teachers · '+removed.length+
        ' existing rows affected · '+retained.length+' rows kept in full or in part.'),
      el('p','Check duties with no class, custom rooms and the periods against the source. Breaks, suspension markers and Card Pit stay with the plan.'),
      gridReview(ready.lessons,plan.knownClasses,names),
      section('Teacher matches',matches('teachers')),section('Class matches',matches('classes')),
      section('Incoming rows',incoming.map(({ref,row})=>ref+' · '+describe(row,names))),
      section('Teachers without incoming rows',missing),
      ...(ready.authoritative?[]:[section('Current rows affected',removed.map(row=>describe(row,names)))]),
      section('Retained rows and breaks',retained.map(row=>describe(row,names))),
      section('Recess changes',[...moves].map(([name,block])=>name+' · P'+block.split(',').join(', P'))));
    if(represented) {
      const cleared=[...represented].filter(id=>!covered.has(id)).map(id=>names.get(id));
      result.append(section('Whole days replaced',[...represented].map(id=>names.get(id))));
      if(cleared.length) result.append(el('p','Entire day cleared for '+cleared.join(', ')+'.','ops-warning'));
    }
    if(plan.dirty) result.append(el('p','This will change your unsaved draft. Download a recovery copy first. Undo is available in Plan management.','ops-warning'));
    if(plan.worksheet) result.append(el('p',replace?'The new worksheet replaces earlier notes and duty instructions.':
      'Replaced periods use the new instructions only. Other duty instructions and earlier general notes stay in this plan.','ops-warning'));
    if(ready.archived) result.append(el('p','Changed duties kept as previous notes only · '+ready.archived+
      '. Check the original names and instructions below.','ops-warning'));
    const status=instructionStatus(worksheet,ready.lessons);
    const guidance=planningNotes(worksheet,ready.lessons,names,status);
    if(guidance) {
      result.append(noteCounts(worksheet,status),el('p','Open Planning notes to check the instructions before accepting.','hint'),guidance);
      if(ready.archived)guidance.open=true;
    }
    result.append(choice);
    reviewed=ready;
  });
  d.add(action,mapping,check,result);
  function stale(){d.error.textContent='The plan or editing lock changed. Close and reopen the current plan.';}
  function reset(){
    resolve=undefined;
    mapping.replaceChildren();
    invalidate();
  }
  function invalidate(){
    ticket++;
    reviewed=undefined;
    consent.checked=false;
    result.replaceChildren();
    d.error.textContent='';
    apply.disabled=true;
  }
  paste.oninput=()=>{file.value='';reset();};
  file.onchange=async()=>{
    reset();
    paste.value='';
    const selected=file.files[0],id=ticket;
    if(!selected)return;
    if(selected.size>maxRecoveryBytes) {d.error.textContent='This file exceeds the plan recovery size.';return;}
    try {
      const text=await selected.text();
      if(id===ticket && file.isConnected)paste.value=text;
    } catch {if(id===ticket)d.error.textContent='Could not read the file. Choose it again.';}
  };
  consent.onchange=()=>{apply.disabled=!consent.checked;};
  const apply=button('Use rows in local draft',()=>{
    if(!reviewed || !consent.checked)return;
    if(!plan.current() || !plan.accept(reviewed.lessons,reviewed.worksheet))return stale();
    d.close();
  },'primary');
  apply.disabled=true;
  d.actions.append(apply);
  d.show();
}
