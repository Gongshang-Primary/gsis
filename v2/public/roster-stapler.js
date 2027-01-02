import {personalTimetable} from './roster-personal-timetable.js';
import {classViewRows,teacherRows} from './stapler-order.js';
import {revisionBrowser,revisionTeachers} from './stapler-revision.js';
import {teacherImpact} from './stapler-impact.js';
import {reviewMerge} from './stapler-merge.js';
import {editRange} from './stapler-range.js';
import {placementIssue} from './stapler-placement.js';
import {classControls,validClasses} from './stapler-classes.js';
import {weeklyLoadAdvisory} from './stapler-workload.js';
import {absenceLayer} from './stapler-absences.js';
import {guardCoverEdit,reviewCover,reliefLinks} from './stapler-review.js';
import {plannerClassNames as classNames,membership,sharesClass,legacyClassKey,classLabel,plannerClassMap,resolvedClassNames} from './roster-membership.js';
import { interchange, recoveryDownload } from './roster-stapler-interchange.js';
import { bulkCards, suspendDialog, setupControls } from './roster-stapler-cards.js';
import {planStaff,createInactive} from './stapler-staff.js';
import {originalSlots,cardStatus,alignIntervals,comparisonLabels,lessonKey,rosterChanges} from './stapler-comparison.js';
import {workspace,recessDialog} from './stapler-workspace.js';
import {lessonFields} from './stapler-lesson.js';
import {worksheetControls,planningNotes} from './stapler-worksheet.js';
import {clock,planCount,planTime} from './stapler-times.js';
import {planPeriods,fillEmpty} from './stapler-board.js';
import {standaloneSetup,schoolStarts,usesSchoolDay,schoolTimingIssue} from './stapler-timing-editor.js';
import { installTableScroll } from './table.js';
import { el, button, modal } from './ui.js';
import { pick } from './suite-calendar-ui.js';
import { enhanceStaffSelect } from './staff-picker.js';
import { periods } from './suite-roster-policy.js';

import {tabDraft,markPlanPending,interruptedResult,matchesImport,matchesSavedDraft,draftSetup,localDraftOptions,recoveryIssueFor} from './stapler-tab.js';

// Never retain a readable draft or editing token in browser storage.
const drafts = new WeakMap();
const time = ms => new Date(ms).toLocaleString('en-SG',{
  timeZone:'Asia/Singapore', month:'short', day:'numeric', hour:'2-digit', minute:'2-digit',
});
function differences(before,after,names,afterNames) {
  const previous = new Map(before.map(row=>[row.id,row]));
  const result = [];
  for (const row of after) {
    const old = previous.get(row.id);
    if (lessonKey(old) !== lessonKey(row) || (names!==afterNames &&
      [...row.teachers,...(row.coverFor || [])].some(id=>names.get(id)!==afterNames.get(id))))
      result.push([old,row]);
    previous.delete(row.id);
  }
  for (const old of previous.values()) result.push([old,null]);
  return result;
}

function supervision(host,review) {
  if (!review) return;
  const {before,after,issues,priorIssues,overridden}=review;
  host.append(el('h3','Recess supervision'));
  for (const message of priorIssues) host.append(el('p','Current timetable · '+message,'ops-warning'));
  for (const message of issues) host.append(el('p',message,'ops-warning'));
  if (issues.length) return;
  if (overridden.length) host.append(el('p','Fixed periods still apply to '+overridden.join(', ')+
    '. Check the recess settings before applying this plan.','ops-warning'));
  if (!before.length && !after.length) {
    host.append(el('p','No recess supervision periods for this date.'));
    return;
  }
  const list=table(host,['Class','Current','Proposed','Timing source'],'Recess supervision');
  const rows=new Map();
  for (const [column,slots] of [['current',before],['proposed',after]]) {
    for (const slot of slots) {
      const row=rows.get(slot.className) || {current:[],proposed:[],sources:new Set()};
      row[column].push('P'+slot.period);
      if (column==='proposed') for (const source of slot.sources) row.sources.add(source);
      rows.set(slot.className,row);
    }
  }
  for (const [name,item] of rows) {
    const row=list.insertRow();
    row.append(el('th',name));
    row.insertCell().textContent=priorIssues.length ? 'Check timetable' : item.current.join(', ') || 'None';
    const proposed=row.insertCell();
    proposed.textContent=item.proposed.join(', ') || 'None';
    if (item.current.join()!==item.proposed.join()) proposed.append(el('strong',' · Changed'));
    row.insertCell().textContent=[...item.sources].join(', ') || 'No duty';
  }
}

function table(host,headers,label) {
  const box = el('div', null, 'table-scroll');
  const grid = el('table');
  grid.setAttribute('aria-label', label);
  const top = grid.createTHead().insertRow();
  for (const name of headers) top.append(el('th',name));
  box.append(grid);
  installTableScroll(box, grid);
  host.append(box);
  return grid.createTBody();
}

// A lesson with several teachers occupies its class and room once. Class / TG
// and room are free text. Matching labels need review, not a save restriction.
function reviewOverlaps(host,lessons,known=[]) {
  const forms=plannerClassMap(lessons,known);
  const slots = new Map();
  for (const lesson of lessons) {
    if (lesson.pit || lesson.suspended) continue;
    const numbers = periods(lesson.periods);
    const group=membership(lesson)[1];
    const labels=resolvedClassNames(lesson,forms).map(name=>['Class / TG',[name,group].filter(Boolean).join(' · ')]);
    for (const [kind,value] of [...labels,['Room',lesson.venue]]) {
      const label = value?.trim().replace(/\s+/g,' ');
      if (!label) continue;
      for (const period of numbers) {
        const key = JSON.stringify([period,kind,label.toLowerCase()]);
        if (!slots.has(key)) slots.set(key,{period,kind,label,rows:[]});
        slots.get(key).rows.push(lesson);
      }
    }
  }
  const overlaps = [...slots.values()].filter(item=>item.rows.length>1).sort((a,b)=>a.period-b.period);
  if (!overlaps.length) return;
  const review = el('details');
  review.open = true;
  review.append(el('summary','Possible overlaps · '+overlaps.length),
    el('p','Check these lessons. Team teaching, split groups and combined classes can share a period. You can continue if the overlap is intended.'));
  const body = table(review,['Period','Check','Lessons'],'Possible overlaps');
  for (const {period,kind,label,rows} of overlaps) {
    const line = body.insertRow();
    line.append(el('td','P'+period),el('td',kind+' · '+label));
    const descriptions = el('td');
    for (const item of rows)
      descriptions.append(el('div',[item.className,item.subject,item.venue].filter(Boolean).join(' · ')));
    line.append(descriptions);
  }
  host.append(review);
}

function setupPreview(host,setup,changes) {
  if (!setup) return;
  if (setup.guests?.length) host.append(el('p','New teachers for planning only · '+
    setup.guests.map(s=>s.name).join(', '),'ops-warning'));
  if (setup.linkReviewUnavailable)
    host.append(el('p','An earlier plan has no teacher link record. Check the teachers before restoring.','ops-warning'));
  if (changes?.length) {
    const list=el('ul');
    for (const change of changes) list.append(el('li',change));
    host.append(el('h4','Teacher changes'),list);
  } else if (setup.staffChanged) {
    host.append(el('p','Staff or links will change. Restored staff include '+
      setup.staff.map(s=>s.name+(s.guest?' (planning only)':'')).join(', ')+'.','ops-warning'));
  }
  if (setup.customClasses) host.append(el('p','Restored custom classes · '+
    (setup.customClasses.join(', ') || 'None'),'ops-warning'));
  if (setup.emptyClasses) host.append(el('p','Additional class rows · '+(setup.emptyClasses.join(', ') || 'None'),'ops-warning'));
  if (setup.formLevels!==undefined) host.append(el('p',setup.formLevels===null ? 'This version has no recorded form levels.' :
    'Planning form levels · '+(setup.formLevels.map(f=>f.name+' (P'+f.level+')').join(', ') || 'None'),'ops-warning'));
  if (setup.timesChanged ?? setup.starts) host.append(el('p',setup.starts ?
    'Restored start times · '+setup.starts.map((t,i)=>'P'+i+' '+planTime(i,setup.starts,setup.ends).join(' to ')).join(', ')+
      (setup.endOfDayMinutes ? ' · End of day '+clock(setup.endOfDayMinutes) : '') :
    'Restore school period times.','ops-warning'));
  if (!setup.canRestore && !setup.viewOnly) host.append(el('p','Only a plan manager can restore different staff, classes or times.'));
}

function comparison(host,before,after,names,title,afterNames=names) {
  const delta = differences(before,after,names,afterNames);
  showChanges(host,delta,title,comparisonLabels(before,after,names,afterNames));
}

function rosterComparison(host,before,after,names) {
  const {changes,links}=rosterChanges(before,after,differences(before,after,names,names));
  const labels=comparisonLabels(before,after,names);
  showChanges(host,changes,'Changes to Roster',labels);
  if (links.length) {
    host.append(el('p','The following lessons keep the same teachers, periods and lesson details. Their card links changed. Review existing relief before applying.','hint'));
    showChanges(host,links,'Changed card links',labels);
  }
}

function showChanges(host,delta,title,labels) {
  host.append(el('h3',title + ' · ' + delta.length));
  if (!delta.length) return;
  const body = table(host,['Before','After'],title);
  for (const pair of delta) {
    const row = body.insertRow();
    for (const text of labels(pair)) row.append(el('td',text));
  }
}

function reviewRevision(host,current,lessons,setup,title) {
  if (!current?.lessons || !current.staff || !setup?.staff)
    throw Error('Refresh to compare the complete saved plan before restoring.');
  const {changes,names,restored}=revisionTeachers(current.staff,setup);
  setupPreview(host,setup,changes);
  const notes=planningNotes(setup.worksheet,lessons,restored);
  if(notes)host.append(el('p','Saved revision instructions'),notes);
  else if(current.worksheet?.entries.length || current.worksheet?.notes.length)
    host.append(el('p','This revision has no planning notes. Restoring it removes the current notes from the new draft.','ops-warning'));
  const cards=n=>n+(n===1?' card':' cards');
  host.append(el('p','Current plan · '+cards(current.lessons.length)+' · Saved revision · '+cards(lessons.length)));
  revisionBrowser(host,lessons,{customClasses:current.customClasses,emptyClasses:current.emptyClasses,...setup},table);
  comparison(host,current.lessons,lessons,names,title,restored);
}

export function editLesson(dialog,lessons,names,original,apply,customClasses=[],options={}) {
  if (original?.mat) {
    const d=dialog('Suspension mat');
    d.add(el('p',[original.className,original.subject,'P'+original.periods].filter(Boolean).join(' · ')),el('p','Removing this marker leaves the cards in the Pit.'));
    d.submit('Remove mat',()=>{ if (!apply(lessons.filter(row=>row!==original))) throw Error('Refresh before editing.'); });
    d.show();
    return;
  }
  const d = dialog(original ? 'Edit lesson' : 'Add lesson');
  const selected = new Set(original?.teachers || []);
  const chips = el('div',null,'teacher-chips');
  chips.style.cssText='margin:0;overflow-wrap:anywhere';
  function show() {
    chips.hidden=!selected.size;
    chips.replaceChildren(...[...selected].map(id=>button((names.get(id) || 'Unknown teacher')+' ×',
      ()=>{ selected.delete(id); show(); },'teacher-chip')));
  }
  const teacher = pick('Add teacher',[['','Add teacher…'],...names],'',id=>{
    if (id) selected.add(id);
    teacher.value = '';
    show();
  });
  d.add(enhanceStaffSelect(teacher),chips);
  show();
  const readLesson=lessonFields(d,lessons,original,customClasses,options);
  const {starts,ends}=options, count=planCount(starts);
  const range=d.field('Periods',original?.periods || '');
  range.maxLength=240;
  range.placeholder=count>6 ? '1-3,6' : '0';
  const timing=el('small',null,'muted');
  timing.setAttribute('role','status');
  range.oninput=()=>{
    const limits='P0 to P'+(count-1);
    try {
      const times=planPeriods(range.value,count).map(p=>'P'+p+' '+planTime(p,starts,ends).join(' to '));
      timing.textContent=times.join(' · ');
    } catch { timing.textContent='Available periods · '+limits; }
  };
  range.oninput();
  d.add(timing);
  const mode=el('select');
  mode.setAttribute('aria-label','Placement');
  mode.add(new Option('Place on timetable','place'));
  mode.add(new Option('Keep in Card Pit','pit'));
  if (!original) mode.add(new Option('Fill empty periods only','fill'));
  if (original?.pit) mode.value='pit';
  d.add(mode);
  const quantity=!original && d.field('Copies in Card Pit','1','number');
  if (quantity) {quantity.min=1; quantity.max=100;}
  mode.onchange=()=>{
    range.required=mode.value!=='pit';
    if (quantity) {
      quantity.disabled=mode.value!=='pit';
      quantity.closest('label').hidden=quantity.disabled;
    }
  };
  mode.onchange();
  const suspended = el('input'), label = el('label',null,'check');
  suspended.type = 'checkbox';
  suspended.style.width='auto';
  suspended.checked = !!original?.suspended;
  label.append(suspended,'Suspend lesson');
  d.add(label);
  function finish(rows) {
    try { if (apply(rows)) d.close(); }
    catch (error) { d.error.textContent=error.message; }
  }
  if (original) {
    const actions=el('div',null,'actions');
    if (!original.pit) actions.append(button('Move to Card Pit',()=>
      finish(lessons.map(row=>row===original ? {...row,pit:true} : row))));
    if (original.pit && periods(original.periods).length>1) {
      actions.append(button('Split into single periods',()=>{
        const slots=periods(original.periods);
        if (lessons.length+slots.length-1>5000) {
          d.error.textContent='Use at most 5000 lesson cards.';
          return;
        }
        finish(lessons.flatMap(row=>row!==original ? [row] : slots.map((n,i)=>
          ({...row,periods:String(n),id:i ? crypto.randomUUID() : row.id}))));
      }));
    }
    actions.append(button('Remove lesson',()=>finish(lessons.filter(row=>row!==original))));
    d.add(actions);
  }
  d.submit('Update draft',()=>{
    if (!selected.size) throw Error('Choose a teacher.');
    const {values,newClasses}=readLesson();
    values.periods=range.value.trim();
    if (!values.className && !values.subject && !original) throw Error('Enter a class or subject.');
    const template={...values,id:original?.id || crypto.randomUUID(),teachers:[...selected],suspended:suspended.checked};
    const submit=rows=>{
      if (rows.length>5000) throw Error('Use at most 5000 lesson cards.');
      const updated=newClasses.length ? apply(rows,newClasses) : apply(rows);
      if (!updated) throw Error('Refresh before editing.');
    };
    if (mode.value==='pit') {
      if (values.periods) planPeriods(values.periods,count);
      if (original) return submit(lessons.map(r=>r===original ? {...template,pit:true} : r));
      if (!Number.isInteger(quantity.valueAsNumber) || quantity.valueAsNumber<1 || quantity.valueAsNumber>100)
        throw Error('Enter 1 to 100 copies.');
      return submit([...lessons,...Array.from({length:quantity.valueAsNumber},()=>({...template,id:crypto.randomUUID(),pit:true}))]);
    }
    const slots = new Set(planPeriods(values.periods,count));
    if (mode.value==='fill') return submit(fillEmpty(lessons,template,[...slots],count));
    if (!suspended.checked) for (const row of lessons) {
      if (!row.pit && row.recess && sharesClass(row,values) && periods(row.periods).some(p=>slots.has(p)))
        throw Error('This class has recess at that time.');
      if (row === original || row.pit || row.suspended || !row.teachers.some(id=>selected.has(id))) continue;
      const clash = periods(row.periods).find(p=>slots.has(p));
      if (clash !== undefined) throw Error('Teacher already has '+row.subject+' in P'+clash+'.');
    }
    submit(original ? lessons.map(row=>row === original ? template : row) : [...lessons,template]);
  });
  d.show();
}

// The displayed row, its drop target and its edit scope use the same key.
// Keep Pit-only classes available as empty rows and old rows read only.
export function plannerGridRows(lessons,names,{teacher=false,known=[],previous,order}={}) {
  const groups = new Map(teacher ? [...names].map(([id,name])=>[id,{key:id,name,cells:new Map()}]) : []);
  const forms=plannerClassMap(lessons,known);
  if (!teacher) for (const name of forms.values())
    groups.set(name,{key:name,name,cells:new Map()});
  for (const item of lessons) {
    if (item.mat && item.mat!==(teacher?'teacher':'class')) continue;
    const slots = item.pit ? [] : periods(item.periods);
    for (const key of teacher ? item.teachers : resolvedClassNames(item,forms)) {
      if (!groups.has(key)) groups.set(key,{key,name:teacher ? 'Unknown teacher' : key,cells:new Map()});
      const {cells} = groups.get(key);
      for (const n of slots) {
        if (!cells.has(n)) cells.set(n,[]);
        cells.get(n).push(item);
      }
    }
  }
  if (!teacher && previous) for (const name of previous.keys())
    if (!groups.has(name)) groups.set(name,{key:name,name,cells:new Map(),previousOnly:true});
  if (teacher) return {rows:teacherRows([...groups.values()],order),forms};
  const draftGroups=order?.classes?.some(row=>row.prospective) ? new Set(lessons.map(row=>membership(row)[1])) : null;
  const rows=classViewRows([...groups.values()].sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true})),order,draftGroups);
  const byGroup=new Map();
  for (const row of rows) if (row.tg) {
    if (!byGroup.has(row.name)) byGroup.set(row.name,new Map());
    row.cells=byGroup.get(row.name);
  }
  if (byGroup.size) for (const item of lessons) {
    if (item.pit || item.mat || item.recess) continue;
    const cells=byGroup.get(membership(item)[1]);
    if (cells) for (const n of periods(item.periods)) {
      if (!cells.has(n)) cells.set(n,[]);
      cells.get(n).push(item);
    }
  }
  return {rows,forms};
}

function grid(host,lessons,names,view,edit,starts,board) {
  const teacher=view.tab==='Teachers';
  const previous=board.original?.[teacher?'teacher':'class'];
  const {rows,forms}=plannerGridRows(lessons,names,{teacher,known:board.customClasses,previous,order:board.order});
  const last=planCount(starts)-1;
  const tools = el('div',null,'toolbar'), output = el('div',null,'roster-timetable');
  const find = el('input'), label = el('span');
  find.type = 'search';
  find.placeholder = teacher ? 'Find a teacher' : 'Find a class';
  find.setAttribute('aria-label',find.placeholder);
  if (matchMedia('(max-width: 380px)').matches) find.placeholder='Find';
  find.value = view.query;
  find.oninput = ()=>{ view.offset = 0; view.top=0; view.query = find.value; draw(); };
  function page(offset) {
    view.all=offset==='all';
    view.offset=view.all?0:Number(offset);
    view.top=0;
    draw();
  }
  const back = button('Previous',()=>page(view.offset-15));
  const next = button('Next',()=>page(view.offset+15));
  const all=button('All rows',()=>page(view.all?0:'all'));
  const picker=el('select',null,'stapler-page-select');
  picker.setAttribute('aria-label','Rows shown · '+view.tab);
  picker.onchange=()=>page(picker.value);
  all.setAttribute('aria-label','All rows · '+view.tab);
  label.setAttribute('aria-live','polite');
  tools.append(el('strong',view.tab),find);
  if (rows.length>15) {
    const paging=el('div',null,'stapler-paging');
    paging.append(back,label,next,all);
    tools.append(paging,picker);
  }
  else tools.append(label);
  host.append(tools,output);
  function draw() {
    const normal=value=>value.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
    const query=normal(view.query), alias=legacyClassKey(query);
    const matches = rows.filter(row=>normal(row.name).includes(query) ||
      !teacher && legacyClassKey(row.name).includes(alias));
    if (view.all || view.offset >= matches.length) view.offset = 0;
    const limit = view.all ? matches.length : Math.min(matches.length,view.offset+15);
    all.setAttribute('aria-pressed',String(!!view.all));
    back.hidden=next.hidden=!!view.all;
    label.textContent = !matches.length ? 'No matches' : rows.length<=15 ? matches.length+' of '+rows.length : (view.offset+1)+' to '+limit+' of '+matches.length;
    if (rows.length>15) {
      picker.replaceChildren();
      for (let start=0;start<matches.length;start+=15)
        picker.add(new Option((start+1)+'–'+Math.min(start+15,matches.length)+' of '+matches.length,String(start)));
      picker.add(new Option(matches.length?'All '+matches.length+' rows':'No matches','all'));
      picker.value=matches.length && !view.all ? String(view.offset) : 'all';
      picker.disabled=matches.length===0;
    }
    back.disabled = !view.offset;
    next.disabled = limit === matches.length;
    output.replaceChildren();
    const body = table(output,[teacher ? 'Teacher' : 'Class / TG',
      ...Array.from({length:last+1},(_,n)=>'P'+n)],view.tab+' timetable');
    const sheet = body.closest('table');
    sheet.className = 'timetable timetable-grid';
    function shortcut(cell,target) {
      if (!edit || !board.bulk) return;
      const text=cell.textContent;
      const open=button(text,()=>board.bulk({axis:teacher?'teacher':'class',...target}),'stapler-scope');
      open.title='Edit '+(target.key?'row':'period')+' · '+text;
      open.setAttribute('aria-label',open.title);
      cell.replaceChildren(open);
    }
    const pageRows=matches.slice(view.offset,limit);
    const editable=row=>!row.previousOnly && !row.tg;
    const hiddenRows=rows.filter(editable).length-pageRows.filter(editable).length;
    for (let i=0;i<=last;i++) {
      shortcut(sheet.tHead.rows[0].cells[i+1],{period:i,hiddenRows});
      const stamp=el('small',planTime(i,starts,board.ends).join(' – '));
      stamp.style.display='block';
      sheet.tHead.rows[0].cells[i+1].append(stamp);
    }
    sheet.style.minWidth = 'calc(var(--stapler-row, 118px) + '+(last+1)+' * var(--stapler-period, 110px))';
    for (const row of pageRows) {
      const line = body.insertRow();
      line.append(el('th',row.name));
      if (row.tg) line.cells[0].append(el('small',' · '+row.level+' TG'));
      if (editable(row)) shortcut(line.cells[0],{key:row.key});
      const original=row.tg ? board.original?.groups?.get(row.name) : previous?.get(row.key);
      for (let n=0; n<=last; n++) {
        const cell = line.insertCell();
        if (editable(row)) board.destination(cell,{axis:teacher?'teacher':'class',key:row.key,period:n});
        cell.setAttribute('aria-label',row.name+' P'+n);
        if (teacher) board.absences?.cell(cell,row.key,n);
        if (!row.cells.has(n)) cell.classList.add('blank');
        for (const item of row.cells.get(n) || []) {
          const who = teacher ? (item.groupOnly ? 'TG '+item.className : classLabel(item,forms)) : item.teachers.map(id=>names.get(id)).join(', ');
          if (item.mat) {
            cell.style.background='#dedede';
            const marker=['Suspended',!teacher && (membership(item)[1] || classNames(item).length>1) && classLabel(item,forms),item.subject].filter(Boolean).join(' · ');
            cell.append(edit ? button(marker,()=>edit(item),'roster-link') : el('span',marker));
            continue;
          }
          const cover=item.coverFor?.filter((id,i)=>id!==item.teachers[i]).map(id=>names.get(id)).join(', ');
          const labels=[item.subject,who,!teacher && membership(item)[1],item.venue,cover && 'For '+cover,item.suspended && 'Suspended'].filter(Boolean);
          const text = labels.join(' · ');
          const card = edit ? button(text,()=>edit(item),'stapler-card') : el('span',text,'stapler-card');
          if (text) {
            card.replaceChildren(el('strong',labels[0]));
            if (labels.length>1) card.append(el('span',labels.slice(1).join(' · ')));
            card.setAttribute('aria-label',text);
          } else card.textContent='Lesson';
          const status=board.status(item,n);
          card.dataset.origin=status;
          card.setAttribute('aria-description',status);
          card.title=status+' · '+(text || 'Lesson');
          board.bind(card,item,n,teacher?row.key:null);
          if (card.getAttribute('aria-pressed')==='true') cell.tabIndex=0;
          if (item.recess) card.classList.add('stapler-recess');
          card.style.whiteSpace = 'normal';
          if (item.suspended) card.classList.add('ops-warning-text');
          cell.append(card);
        }
        for (const text of original?.get(n) || [])
          cell.append(el('span','Was · '+text,'stapler-original'));
      }
    }
    board.scroll(sheet.closest('.table-scroll'));
  }
  draw();
}

function access(host,state,user,call,dialog) {
  const pending = state.requests || [];
  if (!state.canRequest && !pending.length) return;
  const group = el('details');
  group.open = !state.canEdit || pending.some(r=>r.status === 'pending');
  group.append(el('summary','Planning access · ' + state.date));
  if (state.canRequest) {
    if (!state.sponsors.length) group.append(el('p','Ask SMC to assign a sponsor for this date.'));
    else {
      const sponsor = enhanceStaffSelect(pick('SMC sponsor',
        [['','Choose SMC sponsor…'],...state.sponsors.map(email=>[email,email])],''));
      const request = button('Request planning access',()=>call('request',{sponsor:sponsor.value}),'primary');
      request.disabled = true;
      sponsor.onchange = ()=>{ request.disabled = !sponsor.value; };
      const actions = el('div',null,'toolbar');
      actions.append(sponsor,request);
      group.append(actions);
    }
  }
  for (const row of pending) {
    const item = el('div',null,'toolbar');
    item.append(el('strong',row.email),el('span',row.status + ' · Sponsor ' + row.sponsor));
    if (row.comment) item.append(el('span','Comment · '+row.comment));
    if (state.canSponsor && row.email !== user.email && (user.role === 'admin' || row.sponsor === user.email)) {
      const actions = row.status === 'pending' ? ['Approve','Reject'] : row.status === 'approved' ? ['Revoke'] : [];
      for (const label of actions) item.append(button(label,()=>{
        const detail = label === 'Approve' ? (state.initialised ?
          'Allow this teacher to edit, confirm and apply this plan to Roster. Replacing, moving or resetting it ends access.' :
          'Allow this teacher to start, confirm and apply a plan to Roster for this date. If someone else starts it, a new request is needed.') :
          'This changes planning access for this date only.';
        const d=dialog(label+' access');
        d.add(el('p',row.email+' · '+state.date+'. '+detail));
        if (label==='Approve') d.add(el('p','Apply changes the timetable for the whole school and can cancel conflicting venue bookings. It gives no other duty officer access.'));
        const comment=d.field('Comment, optional');
        comment.maxLength=500;
        d.add(el('p','Visible to the requester, sponsor and administrators. Do not include private information.','hint'));
        d.submit(label+' access',()=>call('decide',{id:row.id,decision:label.toLowerCase(),comment:comment.value.trim(),
          ...(label==='Approve' && {allowApply:true})}));
        d.show();
      }));
    }
    group.append(item);
  }
  host.append(group);
}

export function staplerDates(ui,ctx,date,openPlan) {
  const page=el('section',null,'stapler-dates');
  const header=el('div',null,'toolbar'), controls=el('div',null,'toolbar');
  const outcome=el('div');
  outcome.setAttribute('role','status');
  const refresh=button('Refresh dates',load), notice=el('p',null,'hint'), list=el('div');
  notice.setAttribute('role','status');
  header.append(el('h2','Suspended Timetable Advance PLannER'),refresh);
  const label=el('label','Suspension date'), input=el('input');
  Object.assign(input,{type:'date',required:true,min:'2000-01-01',max:'2099-12-31',value:date});
  label.append(input);
  const choose=mode=>{ if (input.reportValidity()) openPlan(input.value,mode); };
  const add=button('Add new suspension date',()=>choose('add'),'primary');
  const blank=button('Create blank standalone plan',()=>choose('blank'));
  const seek=button('Seek SMC sponsor',()=>choose('sponsor'),'primary');
  const guidance=el('span',null,'hint');
  controls.append(label,add,blank,seek);
  let personal;
  function showPersonal(day) {
    if (!live()) return;
    const d=personal=modal('My suspended timetable',true);
    const host=el('div');
    d.add(host,el('p','You see the last applied timetable. Saving, restoring or confirming a plan does not replace it. Relief is released separately.','hint'));
    d.show();
    personalTimetable(host,ctx,day,undefined,true);
  }
  if (ctx.teacherPattern) controls.append(button('My suspended timetable',()=>{
    if (input.reportValidity()) showPersonal(input.value);
  }));
  controls.append(guidance);
  const released=el('section');
  released.hidden=true;
  page.append(header,el('p','Preview STAPLER shows the saved grids. Preview upload checks the dated baseline separately. Neither preview locks or changes the plan. Choose Open STAPLER to edit. Use Open plan to manage access, review revisions or apply a confirmed plan.'),
    controls,released,el('h3','Suspension dates'),notice,outcome,list);
  ui.tools.after(page);
  let active=true, freshness;
  const actor=ctx.user.email;
  const live=()=>active && page.isConnected && ctx.user.email===actor;
  const format=new Intl.DateTimeFormat('en-SG',{timeZone:'Asia/Singapore',weekday:'short',day:'numeric',month:'short',year:'numeric'});
  const descriptions={
    deletePlan:['Delete plan','Keep the plan in Deleted plans and expire its access requests.'],
    movePlan:['Change date','Move to an empty date as a draft. Retain the original in Deleted plans and expire its access requests.'],
    resetPlan:['Reset plan','Clear all cards. Keep the current revision in Reset history.'],
    restorePlan:['Restore plan','Restore this plan on its original date as a draft.'],
    recoverPlan:['Restore revision','Back up the current draft and restore the previewed revision.'],
  };
  let viewer,opening=false;
  async function preview(day,snapshot,version,upload) {
    if (!live() || opening || viewer) return;
    opening=true;
    const close=()=>{viewer?.close();viewer=null;};
    try {
      const {previewPlan}=await import('./classic-preview.js');
      if (!live()) return;
      viewer=previewPlan({page,ctx,day,live,close,snapshot,version,upload,fail:message=>{notice.textContent=message;}});
      await viewer.render();
    } catch(error) {
      close();
      if (live()) notice.textContent=error.message;
    } finally { opening=false; }
  }
  async function reviewLock({date,version}) {
    const d=modal('Release abandoned lock');
    const detail=el('p','Checking editor…');
    d.add(detail);
    d.show();
    try {
      const {lock}=await ctx.stapler({action:'reviewLock',date,version});
      if (!live() || !detail.isConnected) return;
      detail.textContent=lock.owner+' is editing '+date+' until '+time(lock.expiresAt)+
        '. Check that the editor has left before releasing this lock. Unsaved changes may still be in their tab.';
      d.submit('Release lock',async()=>{
        if (!live()) throw Error('Reopen suspension dates.');
        const result=await ctx.stapler({action:'releaseAbandoned',date,version,lock});
        if (result.released!==true || result.date!==date || result.version!==version)
          throw Error('Refresh dates to verify the lock.');
        if (live()) await load();
      });
    } catch (error) {
      detail.textContent=error.message;
    }
  }
  async function manage(row,action) {
    const [title,detail]=descriptions[action];
    const recovering=action==='recoverPlan';
    const d=modal(title,recovering);
    let reviewed;
    const request={action,date:row.date,version:row.version,previousName:row.name,targetVersion:row.targetVersion};
    d.add(el('p',[row.name,row.date,'Revision '+row.version].filter(Boolean).join(' · ')),
      el('p',detail+' The baseline and absences stay unchanged. Review and confirm before applying.'));
    const destination=action==='movePlan' && d.field('New suspension date','','date');
    if (destination) destination.required=true;
    const checking=el('p','Checking the saved revision and date…','hint');
    d.add(checking);
    d.show();
    const current=()=>live() && d.actions.closest('dialog')?.open;
    try {
      const snapshot=await ctx.stapler({...request,action:recovering?'reviewReset':'prepareDateChange',operation:action});
      if (!current()) return;
      checking.remove();
      if (recovering) {
        if (snapshot.date!==row.date || snapshot.version!==row.version ||
            snapshot.targetVersion!==row.targetVersion || !snapshot.previewSetup?.canRestore)
          throw Error('Refresh dates and preview this revision again.');
        const preview=el('div');
        d.add(preview);
        reviewRevision(preview,snapshot.current,snapshot.lessons,snapshot.previewSetup,'Archived revision '+row.targetVersion);
        const acknowledge=el('label',null,'archive-confirm');
        reviewed=el('input');
        reviewed.type='checkbox';
        reviewed.required=true;
        acknowledge.append(reviewed,'I reviewed revision '+row.targetVersion+' for '+row.date+
          '. Back up revision '+row.version+' and restore this archive as an unconfirmed draft.');
        d.add(acknowledge);
      } else if (snapshot.date!==row.date || snapshot.version!==row.version || snapshot.operation!==action)
        throw Error('Refresh dates to verify this revision.');
    } catch (error) {
      if (current()) { checking.remove(); d.error.textContent=error.message; }
      return;
    }
    const kind={movePlan:'Moved',deletePlan:'Deleted',restorePlan:'Restored',resetPlan:'Reset',recoverPlan:'Recovered'}[action];
    d.submit(title,async()=>{
      if (!current()) throw Error('Reopen the suspension dates.');
      if (recovering && !reviewed.checked) throw Error('Review the archive before restoring.');
      const command={...request,requestId:crypto.randomUUID(),...(recovering ? {reviewedArchive:true} : {}),
        ...(destination?{destination:destination.value}:{})};
      const matches=r=>r?.date===row.date && r.version===row.version+1 && r.kind===kind && r.requestId===command.requestId;
      const label=[kind,row.date,command.destination && 'to '+command.destination,'revision '+(row.version+1)].filter(Boolean).join(' · ');
      if (reviewed) reviewed.disabled=true;
      outcome.replaceChildren();
      let verified=false;
      try { verified=matches(await ctx.stapler(command)); }
      catch(error) {
        if (error.status>=400 && error.status<500 && error.status!==408) {
          if (reviewed) reviewed.disabled=false;
          throw error;
        }
      }
      if (!live()) return;
      if (!verified) {
        try {
          const receipt=await ctx.stapler({...command,action:'checkDateChange',operation:action});
          verified=receipt.recorded===true && matches(receipt);
        } catch { /* Reading the receipt must never repeat the action. */ }
        if (live()) outcome.textContent=verified ? 'Verified after the connection was interrupted. '+label :
          'Unable to verify '+title+' for '+row.date+'. Check the refreshed dates and revisions before trying again.';
      } else outcome.textContent=label;
      if (live()) await load();
    });
    if (reviewed) {
      const submit=d.actions.lastElementChild;
      submit.disabled=true;
      reviewed.onchange=()=>{submit.disabled=!reviewed.checked;};
    }
  }
  function archive(title,rows,action,today) {
    const box=el('details');
    if (action==='restorePlan') box.className='deleted-plans';
    box.append(el('summary',title+' ('+rows.length+')'));
    for (const row of rows) {
      const line=el('div',null,'toolbar');
      line.append(el('strong',row.name || 'Untitled plan'),el('span',row.date+' · '+time(row.at)));
      if (action==='recoverPlan') {
        const status=row.originallyConfirmed===undefined ? 'Original status unknown' :
          row.originallyConfirmed ? 'Originally confirmed' : 'Draft';
        line.append(el('span','Revision '+row.targetVersion+' · '+status));
      }
      if (row.date>=today && !row.editing && !row.applied)
        line.append(button(action==='recoverPlan' ? 'Preview revision '+row.targetVersion : 'Restore plan',()=>manage(row,action)));
      else line.append(el('span',row.editing ? 'In use' : 'History only'));
      box.append(line);
    }
    if (!rows.length) box.append(el('p','No entries.'));
    list.append(box);
  }
  async function load() {
    if (!live() || refresh.disabled) return;
    refresh.disabled=controls.inert=true;
    add.hidden=blank.hidden=seek.hidden=true;
    input.oninput=null;
    guidance.textContent='';
    clearTimeout(freshness);
    released.hidden=true;
    released.replaceChildren();
    list.replaceChildren();
    notice.textContent='Loading suspension dates…';
    try {
      const {dates,today,revision,managedDates=[],deleted=[],resets=[],publishedDates=[]}=await ctx.stapler({date,action:'dates'});
      if (!live()) return;
      if (!Array.isArray(dates)) throw Error('Could not verify suspension dates. Refresh dates to try again.');
      if (ctx.teacherPattern && publishedDates.length) {
        released.append(el('h3','My suspended timetables'));
        const links=el('div',null,'toolbar');
        for (const day of publishedDates) {
          const text=(day===today?'Today · ':'')+format.format(new Date(day));
          links.append(button(text,()=>showPersonal(day)));
        }
        released.append(links);
        released.hidden=false;
      }
      const byDate=new Map(dates.map(row=>[row.date,row]));
      const dateCells=new Map();
      const retained=new Set(deleted.map(row=>row.date));
      input.oninput=()=>{
        const day=input.value, current=byDate.get(day);
        const manage=ctx.user.role==='admin' || managedDates.includes(day);
        const upcoming=day>=today;
        if (retained.has(day)) {
          add.hidden=blank.hidden=seek.hidden=true;
          guidance.replaceChildren(el('span','This date is in Deleted plans. '+
            (upcoming ? 'Review the saved plan before restoring it.' : 'Past dates are view only.')),
            button('Show deleted plans',()=>{
              const archive=list.querySelector('.deleted-plans');
              if (archive) {
                archive.open=true;
                archive.querySelector('summary').focus();
              }
            }));
          return;
        }
        add.hidden=blank.hidden=!manage || !upcoming || !!current?.initialised;
        seek.hidden=!upcoming || manage || !!current;
        guidance.textContent=!day ? 'Choose a date.' : current?.initialised && manage ?
          'This date already has a plan. Open or preview it below. Starting choices apply only to new dates. A later upload cannot replace this plan.' : current && (!upcoming || !manage) ?
          'See this date in the table below.' : !upcoming ? 'Past dates are view only.' : '';
        if (current) guidance.append(' ',button('Show selected date',()=>{
          const target=dateCells.get(day);
          if (!target) return;
          target.focus({preventScroll:true});
          target.closest('tr').scrollIntoView({block:'start',inline:'nearest'});
        }));
      };
      input.oninput();
      notice.textContent='Dates checked just now.';
      const checked=time(Date.now());
      freshness=setTimeout(()=>{ if (live()) notice.textContent='Dates checked '+checked+'.'; },60000);
      if (!dates.length) {
        list.append(el('p',publishedDates.length ? 'You have no planning dates. Your suspended timetables are above.' :
          'No suspension dates are available to you yet. Choose a date above to get started.'));
      }
      const headers=['Date','Saved plan','Confirmation','Access','Editing','Actions'];
      const body=dates.length && table(list,headers,'Suspension dates');
      for (const row of dates) {
        const tr=body.insertRow(), past=row.date<today;
        const decision={pending:'Access requested',rejected:'Request rejected',revoked:'Access revoked',expired:'Access expired'}[row.requestStatus];
        const requestOnly=!!decision && !row.canApply;
        const day=el('time',format.format(new Date(row.date)));
        day.dateTime=row.date;
        day.tabIndex=-1;
        dateCells.set(row.date,day);
        const cell=tr.insertCell();
        cell.append(day);
        if (row.name) cell.append(el('br'),el('strong',row.name));
        tr.insertCell().textContent=requestOnly ? '—' : row.version ? 'Revision '+row.version :
          row.initialised ? 'Started' : row.operational ? 'Suspended lessons' : 'No saved plan';
        const confirmation=[];
        if (row.confirmedVersion) confirmation.push('Confirmed · revision '+row.confirmedVersion);
        if (row.appliedVersion) confirmation.push('Applied · revision '+row.appliedVersion);
        const revisions=tr.insertCell();
        if (requestOnly || !confirmation.length) revisions.textContent=requestOnly ? '—' : 'Not confirmed';
        else for (const version of confirmation) revisions.append(el('div',version));
        const access=past ? 'Past date' : requestOnly ? decision : row.canEdit ? 'Planning access' : 'View only';
        tr.insertCell().textContent=row.pendingCount ? access+' · '+row.pendingCount+' pending' : access;
        tr.insertCell().textContent=requestOnly ? '—' : !row.canEdit ? 'View only' : row.editing ? 'In use' : 'Available';
        // On a phone these cells stack in pairs, away from the table headings.
        for (const cell of [...tr.cells].slice(1)) {
          const heading=el('span',headers[cell.cellIndex],'date-field-label');
          heading.setAttribute('aria-hidden','true');
          cell.prepend(heading);
        }
        const actions=el('div',null,'date-actions');
        tr.insertCell().append(actions);
        if (!requestOnly && row.initialised) {
          actions.append(button('Open STAPLER',()=>openPlan(row.date,'editor'),'primary'),
            button('Preview STAPLER',()=>preview(row.date)));
          if (Number.isInteger(revision) && (row.canApply || row.canPreviewUpload))
            actions.append(button('Preview upload',()=>preview(row.date,null,null,
              {previewSource:true,version:row.version,revision})));
          if (row.confirmedVersion && row.confirmedVersion!==row.version)
            actions.append(button('Preview confirmed revision '+row.confirmedVersion,
              ()=>preview(row.date,'confirmed',row.confirmedVersion)));
          if (row.appliedVersion && row.appliedVersion!==row.version && row.appliedVersion!==row.confirmedVersion)
            actions.append(button('Preview applied revision '+row.appliedVersion,
              ()=>preview(row.date,'applied',row.appliedVersion)));
        }
        actions.append(button(requestOnly ? 'View request' : row.canEdit ? 'Open plan' : 'View',()=>openPlan(row.date,'open')));
        if (row.editing && ctx.user.role==='admin')
          actions.append(button('Release abandoned lock',()=>reviewLock(row)));
        if (row.canApply && row.initialised && !row.editing && !past) {
          actions.append(button('Rename',()=>openPlan(row.date,'rename')));
          if (!row.appliedVersion) for (const action of ['movePlan','resetPlan','deletePlan'])
            actions.append(button(descriptions[action][0],()=>manage(row,action)));
        }
        if (past) actions.append(el('p','Past dates are view only.','hint'));
        else if (row.appliedVersion) actions.append(el('p','Applied plans stay on their original date.','hint'));
      }
      if (ctx.user.role==='admin' || managedDates.length || deleted.length || resets.length) {
        archive('Deleted plans',deleted,'restorePlan',today);
        archive('Reset history',resets,'recoverPlan',today);
      }
    } catch(error) {
      if (!live()) return;
      list.replaceChildren();
      notice.textContent=error.message || 'Unable to load suspension dates. Refresh dates to try again.';
    } finally {
      if (live()) refresh.disabled=controls.inert=false;
    }
  }
  ctx.status('Shared STAPLER · Suspension dates');
  load();
  return ()=>{active=false;clearTimeout(freshness);viewer?.close();personal?.close();};
}

export function sharedStapler(ui,ctx,date,render,{back,mode,switchDate}={}) {
  const page = el('section'), notice = el('p'), host = el('div');
  page.dataset.staplerApp = '';
  const returnButton=back && button('Back to dates',async()=>{
    if (busy || !canLeave()) return;
    if (mine()) await call('release',{token});
    if (live() && !mine()) back();
  });
  page.append(notice,host);
  ui.tools.after(page);
  const view = {tab:'Both'};
  function groupActions(parent,title,controls) {
    if (!controls.childElementCount) return;
    const group=el('details',null,'stapler-actions');
    group.append(el('summary',title),controls);
    parent.append(group);
  }
  const actor = ctx.user.email, role = ctx.user.role;
  const tab=tabDraft(date);
  const key = [tab.epoch,actor,role,date].join('|');
  if (!drafts.has(ctx)) drafts.set(ctx,new Map());
  const cache = drafts.get(ctx);
  let state, token, checked, restore, busy = false, active = true, timer, expires, currentDialog, expiredRenewal;
  let refreshWeeklyLoad, refreshPlacement, savingLocally;
  let undo = [], redo = [], recovery, recoveryIssue='', interrupted, outcome;
  const live = ()=>active && page.isConnected && tab.active() &&
    ctx.user.email===actor && ctx.user.role===role;
  let classic, opening=false;
  function closeClassic() {
    classic?.close();
    classic=null;
  }
  async function openClassic() {
    if (!live() || busy || opening || classic || !state?.initialised || clockChanged(state)) return;
    const issue=!state.starts && schoolTimingIssue(ctx);
    if (issue) return tell(issue+' A plan manager can correct the hours in Plan settings under Period setup.',true);
    opening=true;
    try {
      if (state.canEdit && !mine() && !state.lock &&
        !await call('acquire',{version:state.version,revision:state.revision})) return;
      if (!live() || !state || clockChanged(state)) return;
      const {editor}=await import('./classic-editor.js');
      if (!live() || !state) return;
      if (interrupted || cache.get(key)?.recovered || (changed() &&
        (!mine() || cache.get(key).version!==state.version)))
        throw Error('Check the recovered draft and current version in Plan management first.');
      const read=()=>state && ({...state,starts:state.starts ?? schoolStarts(ctx),canEdit:mine(),
        currentAbsences:absences.snapshot()});
      // The original editor keeps its own per-command history. Management
      // can undo a visit as one step, up to the next successful online save.
      let entry;
      const panel=classic=editor({
        page,live,admin:role==='admin',read,pending:()=>cache.get(key),
        week:role==='admin' ? input=>{
          if (!live() || panel!==classic || ctx.user.role!=='admin' || !state?.canApply || clockChanged(state))
            throw Error('Refresh the plan and review the selected week before exporting.');
          return ctx.stapler(input);
        } : undefined,
        updateAbsences(currentAbsences) {
          if (live() && panel===classic && state?.canApply)
            absences.accept({...state,currentAbsences});
        },
        async absences(online) {
          try {
            return await ctx.stapler({action:'absences',date,version:online.version,
              reviewedStarts:online.schoolPeriodStarts});
          } catch (error) {
            if (live() && panel===classic && [401,403].includes(error.status)) {
              closeClassic();
              stopLock();
              clearDraft();
              state=null;
              draw();
              tell('Planning access changed. Refresh the plan before continuing.',true);
            }
            throw error;
          }
        },
        resetDraft() {
          if (!live() || panel!==classic || !mine() || interrupted || !entry || (busy && busy.action!=='renew'))
            throw Error('Editing stopped. Check the current draft in Plan management.');
          const {prior,history}=entry;
          if (prior.clean) {
            clearDraft(true);
            tell('');
          } else put(prior.lessons,prior.classImport,false,prior.worksheet);
          undo=history;
          entry=undefined;
          return recoveryIssue;
        },
        retain(lessons,setup) {
          if(!live() || panel!==classic || !mine() || interrupted) throw Error('Editing stopped. Check the current draft in Plan management.');
          if (!entry) {
            entry={prior:snapshot(),history:undo};
            undo=[...undo.slice(-29),entry.prior];
            redo=[];
          }
          put(lessons,setup,false);
          return recoveryIssue;
        },
        leave(where,target) {
          if (busy) throw Error('Wait for the current check to finish.');
          if (['staff','newContact'].includes(where) && (!live() || panel!==classic || !mine() || !state.canApply ||
              changed() || clockChanged(state) || (target && !state.staffChoices?.names?.includes(target) && !state.contactChoices?.people.some(p=>p.name===target))))
            throw Error('Save any changes and refresh the plan before checking staff.');
          closeClassic();
          draw();
          if (where==='staff' || where==='newContact') {
            const guard=guarded();
            const open=where==='newContact' ? createInactive : planStaff;
            open(dialog,state,async fields=>{
              if (!live() || busy || !mine() || !state.canApply || changed() || clockChanged(state))
                throw Error('Check the current plan and editing access before saving.');
              if (!await call('configure',{...guard,...fields})) throw Error(notice.textContent);
              await openClassic();
            },target);
          }
          if (where==='dates') returnButton?.click();
          if (where==='date' && switchDate) switchDate(target);
        },
        async transact(action,edits) {
          if (!live() || busy || interrupted || panel!==classic)
            throw Error('Wait for the current result or check the saved revision in Plan management.');
          if (action==='read') {
            if (changed()) throw Error('Review your local draft first.');
            if (!await call('read')) throw Error(notice.textContent);
            return true;
          }
          if (!mine()) throw Error('Check editing access in Plan management.');
          const guard=guarded();
          if (action==='save') {
            const {lessons,setup:classImport}=edits;
            if(!await call('validate',{...guard,lessons,classImport}))
              throw Error(notice.textContent || 'Check the draft.');
            if (!mine() || classic!==panel || !checked || state.version!==guard.version)
              throw Error('The saved plan changed. Review before saving.');
            if (!confirm('Save '+checked.length+' records for '+date+' as a new draft? This does not confirm or apply the plan.')) return false;
            if (!await call('save',{...guard,lessons:checked,classImport}))
              throw Error(notice.textContent || 'Review the result in Plan management.');
          } else if (action!=='confirm' || changed() || !await call('confirm',guard)) {
            throw Error(notice.textContent || 'Check the saved plan before confirming.');
          }
          entry=undefined;
          return true;
        },
      });
      await panel.render();
    } catch(error) {
      closeClassic();
      if (live()) tell(error.message,true);
    } finally { opening=false; }
  }
  function compareCopies(copies,index=0) {
    resetReview();
    markPlanPending(date,true);
    cache.set(key,{...copies[index],owner:recovery || tab,recovered:true,copies,index});
  }
  async function loadRecovery(result) {
    if (!result.canEdit || !result.initialised) return;
    const owner=cache.get(key)?.owner || recovery;
    if (owner && !owner.matches(result.tabKey)) {
      cache.delete(key);
      markPlanPending(date,false);
      interrupted=outcome=undefined;
      undo=[]; redo=[];
      resetReview();
    }
    recovery=result.tabKey ? tabDraft(date,result.tabKey,{email:actor,role}) : undefined;
    delete result.tabKey;
    let book={drafts:[]};
    try {
      if (recovery) book=await recovery.inspect();
    } catch {
      recoveryIssue='A previous tab draft could not be opened in this session. Check the saved plan before editing.';
    }
    if (!live()) return;
    const pending=interrupted || book.pending;
    const copies=book.drafts;
    if (pending) {
      const draft=interrupted?.draft || copies[0];
      const check=interruptedResult(pending,draft,result,actor);
      if (check.matched) clearDraft();
      else {
        // Even a failed save at the same version needs deliberate review.
        // If storage was full, the in-memory preview is the freshest copy.
        if (pending.action==='save' && draft)
          compareCopies(interrupted?.draft && !book.pending ? [draft,...copies] : copies);
        interrupted=undefined;
        markPlanPending(date,changed());
        if (book.pending) await recovery.finish().catch(()=>{
          recoveryIssue='The browser could not clear the interrupted request marker.';
        });
      }
      outcome=check;
    } else if (copies.length && !changed()) compareCopies(copies);
    else if (changed() && !cache.get(key).recovered && cache.get(key).version!==result.version) {
      const {lessons,version,classImport,setup}=cache.get(key);
      compareCopies([{lessons,version,classImport,setup},...copies.slice(1)]);
    }
  }
  const absences=absenceLayer(date,host,live,input=>ctx.stapler(input),()=>call('read'),()=>refreshPlacement?.());
  const mine = ()=>!!token && state?.canEdit && state.lock?.owner === actor && state.lock.expiresAt > Date.now();
  const changed = ()=>cache.has(key);
  const current = ()=>cache.get(key)?.lessons ?? state.lessons;
  const reviewedClock=()=>state?.schoolPeriodStarts ? {reviewedStarts:state.schoolPeriodStarts} : {};
  const clockChanged=result=>result?.schoolPeriodStarts &&
    schoolStarts(ctx).some((time,p)=>time!==result.schoolPeriodStarts[p]);
  const guarded = ()=>({version:state.version,revision:state.revision,token,...reviewedClock()});
  const tell = (text,error=false)=>{
    notice.setAttribute('role',error ? 'alert' : 'status');
    notice.className = error ? 'ops-warning' : 'hint';
    notice.textContent = text;
    notice.hidden = !text;
  };
  function dialog(title,wide=false) {
    currentDialog = modal(title,wide);
    return currentDialog;
  }
  function ask(title,detail,fn) {
    const d = dialog(title);
    d.add(el('p',detail));
    d.submit(title,()=>{
      if (busy) throw Error('Wait for the current check.');
      if (live()) fn();
    });
    d.show();
  }
  function resetReview() {
    checked = restore = null;
  }
  const snapshot=()=>({lessons:current(),classImport:cache.get(key)?.classImport,worksheet:cache.get(key)?.worksheet,clean:!changed()});
  function put(lessons,classImport,redraw=true,worksheet=cache.get(key)?.worksheet) {
    resetReview();
    const draft={lessons,version:state.version,classImport,worksheet,owner:recovery || tab,
      setup:draftSetup(state,classImport,schoolStarts(ctx))};
    outcome=undefined;
    cache.set(key,draft);
    markPlanPending(date,true);
    recoveryIssue=recovery ? '' : 'Recovery is unavailable in this session. Keep this tab open until your draft is saved.';
    if (recovery) {
      savingLocally=draft;
      recovery.write(draft).catch(()=>{
        if (live() && cache.get(key)===draft) {
          recoveryIssue='Browser recovery is unavailable. Keep this tab open and save a draft before leaving.';
          tell(recoveryIssue,true);
          classic?.warn(recoveryIssue);
        }
      }).finally(()=>{if (savingLocally===draft) savingLocally=undefined;});
    }
    tell('Unsaved changes. Preview before saving.');
    if (redraw) draw();
  }
  function edit(lessons,classImport=cache.get(key)?.classImport,worksheet=cache.get(key)?.worksheet) {
    if (!live() || !mine() || busy || (classImport && !state.canApply)) return false;
    undo.push(snapshot());
    if (undo.length > 30) undo.shift();
    redo = [];
    put(lessons,classImport,true,worksheet);
    return true;
  }
  function clearDraft(keepHistory=false) {
    cache.delete(key);
    markPlanPending(date,false);
    (recovery || tab).clear();
    interrupted=outcome=undefined;
    recoveryIssue='';
    if (!keepHistory) { undo = []; redo = []; }
    resetReview();
  }
  function stopLock() {
    clearTimeout(timer);
    clearTimeout(expires);
    token = null;
    resetReview();
  }
  function release(value) {
    if (value) ctx.stapler({action:'release',date,token:value}).catch(()=>{ /* expires automatically */ });
  }
  function lostLock() {
    if (!live()) return;
    // A renewal may have succeeded on the server while its reply is
    // still in transit. Release only our token. Never detach a save.
    if (busy?.action==='renew') {
      expiredRenewal=busy;
      busy=false;
      host.inert=false;
      release(token);
      // The outstanding reply may be a sponsorship denial. Keep the
      // recoverable copy private until a fresh read verifies access.
      state=null;
      absences.accept(null);
    }
    stopLock();
    if (state) {
      state.lock=null;
      state.weeklyLoad=undefined;
    }
    currentDialog?.close();
    classic?.block('Editing expired. Go to Plan management and refresh the plan to check access.');
    tell('Editing expired. Refresh the plan and start editing again.',true);
    draw();
  }
  function lease() {
    clearTimeout(timer);
    clearTimeout(expires);
    const remaining = (state.lock?.expiresAt || 0) - Date.now();
    if (remaining <= 0) { stopLock(); return; }
    expires = setTimeout(()=>token ? lostLock() : draw(),remaining + 10);
    if (!token) return;
    timer = setTimeout(function renew() {
      if (!live() || !token) return;
      if (busy) timer = setTimeout(renew,1000);
      else call('renew',{token});
    },45000);
  }
  function accept(result,action) {
    if (result?.date !== date || !Number.isSafeInteger(result.version) || !Number.isSafeInteger(result.revision))
      throw Error('Unexpected plan response.');
    const scopeChanged=state && state.planGrant!==result.planGrant;
    if (scopeChanged) {
      closeClassic();
      currentDialog?.close();
      stopLock();
      clearDraft();
      recovery=undefined;
    }
    if (action === 'acquire') {
      if (!result.token || !result.lock) throw Error('Editing lock was not verified.');
      token = result.token;
    }
    if (!result.initialised || clockChanged(result) || (action==='read' && state?.canEdit && !result.canEdit)) closeClassic();
    if (action === 'release' || !result.canEdit || result.lock?.owner !== actor) stopLock();
    if (['save','revert','confirm','configure'].includes(action)) {
      const receipt = result.history?.[0];
      if (result.version !== state.version + 1 || receipt?.version !== result.version ||
        receipt.kind !== action || receipt.by !== actor ||
        (action === 'save' && !matchesSavedDraft(interrupted?.draft,result)) ||
        (action === 'confirm' && result.confirmedVersion !== result.version))
        throw Error('The saved version could not be verified.');
    }
    if (!result.canEdit || !result.initialised || ['save','revert','confirm','configure'].includes(action)) clearDraft();
    if (result.version !== state?.version || (state?.canApply && !result.canApply)) {
      outcome=undefined;
      resetReview();
      undo=[]; redo=[];
      currentDialog?.close();
    }
    absences.accept(result);
    state = result;
    expiredRenewal=undefined;
    lease();
  }

  // A lock belongs to this tab only. Renewals never replace the local draft.
  // Every saved or confirmed version must be acknowledged by the server.
  async function call(action,extra={}) {
    if (!live() || busy) return;
    if (['validate','save'].includes(action) && cache.get(key)?.worksheet)
      extra={...extra,worksheet:cache.get(key).worksheet};
    const locked = ['configure','rename','save','validate','preview','revert','confirm','apply','renew','release'].includes(action);
    if (locked && !mine()) return lostLock();
    const request=busy={action};
    host.inert = true;
    const quiet = action === 'renew';
    if (!quiet) tell(action === 'read' ? 'Loading plan…' : 'Checking plan…');
    const tracked=['save','confirm','apply'].includes(action);
    try {
      if (tracked) {
        const version=state.version;
        const draft=action==='save' ? {version,lessons:extra.lessons,classImport:extra.classImport,worksheet:extra.worksheet,
          setup:cache.get(key)?.setup} : undefined;
        interrupted={action,version,draft};
        markPlanPending(date,true);
        if (recovery) await recovery.begin({action,version},draft).catch(()=>{
          recoveryIssue='Browser recovery is unavailable. Keep this tab open until the result is verified.';
          tell(recoveryIssue,true);
        });
        if (!live()) return;
        if (!mine()) {
          interrupted=undefined;
          markPlanPending(date,changed());
          await recovery?.finish().catch(()=>{});
          return lostLock();
        }
      }
      if (action === 'apply') {
        await ctx.save({applyStapler:{date,...guarded(),venueReview:extra.venueReview,
          ...(extra.reviewedSupport && {reviewedSupport:true}),
          ...(state.canApplyPlan && {planGrant:state.planGrant})}});
        if (!live()) return;
        clearDraft();
        stopLock();
        if (live()) render();
        return;
      }
      const result = await ctx.stapler({date,action,...extra,
        ...(action==='acquire' ? reviewedClock() : {}),
        ...(['read','acquire'].includes(action) ? {tabRecovery:true} : {})});
      if (!live() || request!==busy) {
        if (action === 'acquire') release(result.token);
        return;
      }
      if (quiet) {
        if (!result.canEdit) {
          closeClassic();
          accept(result,action);
          draw();
          return;
        }
        if (!mine() || result.lock?.owner!==actor || !(result.lock.expiresAt>Date.now())) return lostLock();
        if (result.planGrant!==state.planGrant || result.canApplyPlan!==state.canApplyPlan ||
            result.canApply!==state.canApply || !!clockChanged(result)!==!!clockChanged(state)) {
          closeClassic();
          accept(result,action);
          draw();
          return;
        }
        absences.accept(result);
        state.lock = result.lock;
        // Losing another day's duty can revoke access to the week while
        // this day's lock remains valid. Leave edits and grid focus intact.
        state.weeklyLoad=result.canApply && result.date===date && result.version===state.version
          ? result.weeklyLoad : undefined;
        refreshWeeklyLoad?.();
        classic?.refreshWorkload();
        lease();
        return;
      }
      if (action === 'validate' && (result.validated !== true || !Array.isArray(result.preview)))
        throw Error('Preview unavailable.');
      if (action==='validate' && extra.worksheet && JSON.stringify(result.previewWorksheet)!==JSON.stringify(extra.worksheet))
        throw Error('Dated instructions could not be verified. Check the file and refresh.');
      if (action==='validate' && !matchesImport(extra.classImport,result.previewSetup,result))
        throw Error('Imported staff, classes or times could not be verified. Refresh before retrying.');
      if (action === 'preview' && !Array.isArray(result.preview)) throw Error('Version unavailable.');
      if (action === 'request' && !result.requests?.some(r=>r.email === actor &&
          r.sponsor === extra.sponsor && r.status === 'pending'))
        throw Error('Request not verified.');
      if (action === 'decide' && !result.requests?.some(r=>r.id === extra.id &&
          r.status === ({approve:'approved',reject:'rejected',revoke:'revoked'})[extra.decision]))
        throw Error('Decision not verified.');
      if (action === 'rename' && result.name !== extra.name) throw Error('Name not verified.');
      accept(result,action);
      if (action==='read' || action==='acquire') {
        await loadRecovery(result);
        if (!live()) return;
      }
      if (action === 'validate') {
        checked = result.preview;
        view.tab = 'Changes';
      } else if (action === 'preview') {
        restore = {version:extra.targetVersion,lessons:result.preview,setup:result.previewSetup};
      } else resetReview();
      const messages = {
        configure:'Plan setup saved as draft · Version '+state.version,
        save:'Saved draft · Version '+state.version, confirm:'Confirmed · Version '+state.version,
        revert:'Restored as draft · Version '+state.version,
        validate:'Preview checked. Review the changes before saving.',
        rename:'Plan name saved.',request:'Request submitted. Refresh to check the decision.',
        decide:'Access updated.',release:'Editing finished.',
      };
      tell(messages[action] || '');
      draw();
      return true;
    } catch (error) {
      const denied = error.status === 403 || error.status === 401;
      if (!live() || (request!==busy && !(denied && request===expiredRenewal))) return;
      const conflict = error.status === 409;
      // A private profile request is retained only in the active dialog.
      // The same receipt can resolve a lost reply without releasing the lease.
      if (action==='configure' && extra.provisional && !conflict && !denied) {
        tell('Check the inactive teacher request before leaving this date.',true);
        throw error;
      }
      if (tracked && error.status>=400 && error.status<500 && !denied) {
        interrupted=undefined;
        markPlanPending(date,changed());
        await recovery?.finish().catch(()=>{});
        if (!live()) return;
      }
      if (denied || conflict || quiet || !error.status || error.status >= 500) {
        closeClassic();
        const old = token;
        stopLock();
        currentDialog?.close();
        state = null;
        absences.accept(null);
        host.replaceChildren();
        if (denied) clearDraft();
        if (old && !denied && quiet) release(old);
        else if (old && !denied) {
          try { await ctx.stapler({date,action:'release',token:old}); } catch { /* lease expires */ }
        }
        if (conflict && live()) {
          try {
            const fresh = await ctx.stapler({date,action:'read',tabRecovery:true});
            if (live()) {
              accept(fresh,'read');
              await loadRecovery(fresh);
            }
          } catch (e) { if (e.status === 403 || e.status === 401) clearDraft(); }
        }
      }
      if (!live()) return;
      const unclear = !error.status || error.status >= 500;
      tell((unclear ? 'Could not verify the result. Refresh before retrying. ' : '') + error.message,true);
      draw();
    } finally {
      if (request===busy) {
        busy = false;
        host.inert = false;
      }
    }
  }

  function renamePlan(fromDates=false) {
    const {version,revision,name:previousName=''}=state;
    const d=dialog('Rename plan');
    d.add(el('p',date+' · Revision '+version));
    if (fromDates)
      d.add(el('p','Saving takes the editing lock briefly, changes the name and returns to suspension dates. The timetable and confirmation stay unchanged.'));
    const input=d.field('Plan name',previousName);
    input.required=true;
    input.maxLength=100;
    d.submit('Save name',async()=>{
      const name=input.value.trim();
      if (!name || /[\x00-\x1f\x7f]/.test(name)) throw Error('Enter a plan name.');
      if (name===previousName) throw Error('Enter a different plan name.');
      if (!live() || busy || !state?.canApply || (state.name || '')!==previousName || state.version!==version ||
          state.revision!==revision) throw Error('Refresh the plan before changing its name.');
      if (!fromDates) return call('rename',{...guarded(),previousName,name});
      if (changed() || !await call('acquire',{version,revision}) || !mine()) return;
      if (changed() || !state.canApply || state.version!==version || state.revision!==revision ||
          (state.name || '')!==previousName) {
        await call('release',{token});
        throw Error('Review the current plan and any recovered edits before renaming.');
      }
      const saved=await call('rename',{...guarded(),previousName,name});
      if (!mine()) return;
      const failure=notice.textContent;
      if (await call('release',{token}) && live()) {
        if (saved) back();
        else throw Error(failure || 'Refresh the dates and verify the plan name.');
      }
    });
    d.show();
  }

  async function inspectHistory(targetVersion) {
    const current=state;
    const {revision,version}=current;
    const review=dialog('Saved revision '+targetVersion,true);
    const body=el('div','Checking the saved revision…');
    review.add(el('p',date+' · Comparing saved revision '+version+' with revision '+targetVersion+
      '. No editing lock taken. Local changes are excluded.','hint'),body);
    review.show();
    const open=()=>live() && body.closest('dialog')?.open;
    try {
      const result=await ctx.stapler({action:'reviewHistory',date,revision,version,targetVersion,...reviewedClock()});
      if (!open()) return;
      if (current!==state || result.date!==date || result.version!==version || result.revision!==revision ||
          result.targetVersion!==targetVersion || !result.previewSetup?.viewOnly)
        throw Error('Refresh this date and review the saved revision again.');
      body.replaceChildren();
      reviewRevision(body,current,result.lessons,result.previewSetup,'Changes from current plan');
    } catch(error) {
      if (open()) body.textContent=error.message || 'Refresh to check this revision.';
    }
  }

  function reviewStart(review,label,read) {
    const reviewed=state;
    const target=pick('After starting',[['planner','Open STAPLER'],['management','Stay in plan management']],'planner');
    const choice=el('label','After starting');
    choice.append(target);
    review.add(el('p','Starting creates a dated plan and takes the editing lock. The uploaded baseline stays unchanged.'),choice);
    review.submit(label,async()=>{
      if (!live() || busy || reviewed!==state) throw Error('Refresh and review this date again.');
      const planner=target.value==='planner';
      const {version,revision}=reviewed;
      if (await call('acquire',{version,revision,...read()}) && planner) await openClassic();
    });
    review.show();
  }
  function startStandalone() {
    if (!state.canApply || !state.canEdit || state.initialised || state.lock) return;
    const {review,readSetup}=standaloneSetup(dialog,date,state,ctx);
    reviewStart(review,'Create plan',readSetup);
  }
  let uploadPreview;
  async function previewUpload(reviewed) {
    if (!live() || busy || opening || classic || uploadPreview || state!==reviewed) return;
    opening=true;
    const close=()=>{uploadPreview?.close();uploadPreview=null;};
    try {
      const {previewPlan}=await import('./classic-preview.js');
      if (!live() || state!==reviewed) return;
      uploadPreview=previewPlan({page,ctx,day:date,live,close,
        upload:{upload:reviewed.upload,revision:reviewed.revision,reviewedStarts:reviewed.schoolPeriodStarts},
        fail:message=>tell(message,true)});
      await uploadPreview.render();
    } catch (error) {
      close();
      if (live()) tell(error.message,true);
    } finally {opening=false;}
  }
  function startingPoints(host,tools) {
    const {upload,staff,lessons}=state;
    if (upload) {
      const panel=el('section',null,'stapler-source');
      const heading=el('h3','Uploaded baseline · '+({single:'Single week',odd:'Odd week',even:'Even week'})[upload.week]);
      const count=(n,label)=>n+' '+label+(n===1?'':'s');
      const summary=[count(upload.teachers,'teacher'),count(upload.lessons,'lesson'),count(upload.breaks,'recess block')].join(' · ');
      const note=el('div');
      note.append(heading,el('p',date+' · '+summary+(upload.reused?' · Reused timetable':'')));
      note.append(el('p',upload.changed ?
        'The working day below differs from the upload. Choose which lessons to copy.' :
        'The teachers and lessons match. Choose the upload to record it as the source, or use the working day as your starting point.','hint'));
      const open=button('Start from uploaded baseline',()=>{
        if (busy || state.upload!==upload) return;
        const review=dialog('Start STAPLER');
        review.add(el('p','Copy the uploaded '+({single:'single week',odd:'odd week',even:'even week'})[upload.week]+
          ' timetable for '+date+' into a new plan? '+summary+'. The working day stays unchanged until Apply.'));
        reviewStart(review,'Start STAPLER',()=>({copyLessons:true,upload}));
      },'primary');
      const actions=el('div',null,'toolbar');
      const reviewed=state;
      actions.append(button('Preview upload',()=>previewUpload(reviewed)),open);
      panel.append(note,actions);
      host.append(panel);
    } else if (state.uploadUnavailable) {
      host.append(el('p','The upload for this date could not be verified. Check the baseline and teacher links before starting from the working day.','ops-warning'));
    }
    if (lessons.length) tools.append(button('Copy these lessons once',()=>{
      const review=dialog('Start from working day');
      const summary=staff.length+' teacher'+(staff.length===1?'':'s')+' · '+
        lessons.length+' lesson'+(lessons.length===1?'':'s');
      review.add(el('strong',date+' · '+summary),
        el('p',upload?.changed ? 'Use the working staff list and edited lessons shown below?' :
          'Copy the teachers and lessons shown below?'),
        el('p','The comparison starts with the working day.'));
      reviewStart(review,'Start from working day',()=>({copyLessons:true}));
    },upload?'':'primary'));
    if (staff.length) tools.append(button('Start blank',()=>{
      const review=dialog('Start blank plan');
      review.add(el('p','Keep the staff list for '+date+' without lessons or a starting comparison? '+
        'You cannot choose a different starting point afterwards.'));
      reviewStart(review,'Start blank plan',()=>({blank:true}));
    }));
    if (state.canApply) tools.append(button('New standalone plan',startStandalone));
    if (state.copies?.length) tools.append(button('Copy a confirmed day',startCopy));
    if (!state.canApply && !staff.length && !state.copies?.length)
      host.append(el('p','Publish teacher names in Deploy or add staff for this date first.'));
  }
  function startCopy() {
    const d=dialog('Copy a confirmed day');
    const choices=state.copies;
    const from=pick('Confirmed day',choices.map((row,i)=>[String(i),row.date+' · v'+row.version]),'0');
    d.add(el('p','Copy lessons and teachers to '+date+'. Later edits stay on their own date.'),from);
    reviewStart(d,'Start with copy',()=>({copy:choices[Number(from.value)]}));
  }
  function bookingSummary(impact) {
    if (!impact) return 'Booking check unavailable. Refresh the plan before applying.';
    return impact.count ? 'Applying version '+impact.version+' will cancel '+impact.count+
      ' confirmed venue booking'+(impact.count===1?'':'s')+' on '+date+'. Review these bookings in Venues.' :
      'No confirmed venue bookings would be cancelled for version '+impact.version+'.';
  }
  const mayApply=()=>state?.canApply || state?.canApplyPlan;
  function applyPlan(names) {
    const d=dialog('Apply to Roster');
    const changes=el('div');
    const labels=new Map([...names,...(state.operationalStaff || []).map(row=>[row.id,row.name])]);
    const placed=state.lessons.filter(l=>!l.pit && !l.mat && !l.recess);
    reviewOverlaps(changes,placed,[...(state.customClasses || []),...(state.emptyClasses || [])]);
    if (state.canApply) {
      rosterComparison(changes,state.operational,placed,labels);
      supervision(changes,state.recessReview);
      if (state.reliefImpact) {
        const {kept,reopened,ended,removedHolds,unfilled,releasedChanges}=state.reliefImpact;
        if (releasedChanges) changes.prepend(el('p',releasedChanges+
          (releasedChanges===1 ? ' duty differs' : ' duties differ')+
          ' from the last release. Review Daily Notify before the affected periods. Apply does not update issued duties.',
          'ops-warning'));
        changes.prepend(el('p','Relief after Apply · '+kept+' kept · '+reopened+' reopened · '+
          ended+' no longer needed · '+removedHolds+' decisions removed · '+unfilled+' unfilled.'+
          (reopened ? ' Reopened periods are available for Auto or manual assignment.' : ''),
          reopened || removedHolds ? 'ops-warning' : 'hint'));
      }
    } else {
      changes.append(el('p','Your approval covers only this plan on '+date+'. Review '+placed.length+
        ' scheduled cards. Cards in the Pit stay out of the timetable.'));
    }
    const reviewed=state.version;
    const grant=state.planGrant;
    d.add(el('p','Replace the working timetable for '+date+' with confirmed version '+reviewed+
      '? All Roster users will see it immediately.'+
      (state.appliedVersion ? ' This replaces applied version '+state.appliedVersion+'.' : '')+
      ' Existing absences stay. Daily Notify releases relief assignments separately.'),
      el('p','Check availability and weekly R for any new teachers before allocating relief.','hint'),changes);
    const impact=state.venueImpact;
    d.add(el('p',bookingSummary(impact),impact?.count ? 'ops-warning' : 'hint'));
    if (!impact) return d.show();
    const acknowledge=el('input');
    if (impact.count) {
      const label=el('label',null,'archive-confirm');
      acknowledge.type='checkbox';
      acknowledge.required=true;
      label.append(acknowledge,'I reviewed the bookings and approve the cancellations for '+date+'.');
      d.add(label);
    }
    let supportCheck;
    if (state.supportReview?.length) {
      d.add(el('strong','Classless support duties · '+date));
      for (const p of state.supportReview)
        d.add(el('p',p.name+' · '+p.duties.map(r=>r.subject+' · P'+r.periods).join(', ')));
      const label=el('label');
      supportCheck=el('input');
      supportCheck.type='checkbox';
      label.append(supportCheck,'I reviewed these duties. These staff will not receive relief assignments or R.');
      d.add(label);
    }
    d.submit('Apply to Roster',()=>{
      if (busy || !mine() || !mayApply() || grant!==state.planGrant || state.version!==reviewed ||
          state.confirmedVersion!==reviewed || state.date!==date || changed())
        throw Error('Refresh the plan and check this date again.');
      if (impact.count && !acknowledge.checked) throw Error('Review and approve the cancellations first.');
      if (supportCheck && !supportCheck.checked) throw Error('Review the classless support duties first.');
      if (live()) call('apply',{venueReview:impact,reviewedSupport:!!supportCheck});
    });
    d.show();
  }
  // Recheck the date and tab key on the existing read path. A lease is
  // needed to change the plan, never to save a copy of an authorised edit.
  async function verifyDownload(pending,onlineVersion) {
    const selected=()=>live() && !busy && state?.canEdit && cache.get(key)===pending;
    if (!selected() || !(await call('read')) || !selected())
      throw Error('Refresh the plan and check your access before downloading.');
    const requiredVersion=onlineVersion ?? (pending.setup ? undefined : pending.version);
    if (requiredVersion!==undefined && state.version!==requiredVersion)
      throw Error('The online version changed. Check the selected copy again.');
    if (onlineVersion===undefined && pending.classImport && !state.canApply)
      throw Error('A manager must review the imported setup for this date.');
  }
  function exportButton(input,week=false) {
    const revision=state.revision;
    const download=button(week?'Export plan week to Excel':'Export day to Excel',async()=>{
      download.disabled=true;
      try {
        if (week) {
          const [{exportPlanWeek},pattern]=await Promise.all([
            import('./stapler-week.js'),ctx.stapler({action:'exportWeek',date:input.date,version:input.version,revision,...reviewedClock()})]);
          const isCurrent=()=>live() && download.isConnected && ctx.user.role==='admin' && state?.canApply &&
            state.version===input.version && state.revision===revision && !clockChanged(state);
          if (isCurrent()) await exportPlanWeek({...input,isCurrent},pattern);
          return;
        }
        const {exportStaplerDay}=await import('./roster-day-excel.js');
        if (live() && download.isConnected) await exportStaplerDay(input);
      } catch(error) {
        if (live() && download.isConnected) tell(error.message,true);
      } finally { download.disabled=false; }
    });
    return download;
  }

  function draw() {
    if (!live()) return;
    refreshWeeklyLoad=refreshPlacement=undefined;
    const tools = el('div',null,'toolbar');
    const refresh=button('Refresh plan',()=>call('read'));
    if (returnButton) tools.append(returnButton);
    tools.append(refresh);
    host.replaceChildren(tools);
    ctx.status('Shared STAPLER · '+date);
    if (!state) return;
    const {version,revision,confirmedVersion,appliedVersion,lock} = state;
    const meta = [date, version ? 'Version '+version : state.initialised ? 'Day plan' : 'New plan'];
    if (confirmedVersion) meta.push('Confirmed v'+confirmedVersion);
    if (appliedVersion) meta.push('Applied v'+appliedVersion);
    if (changed()) meta.push('Unsaved edits');
    if (state.uploadedWeek) meta.push('Uploaded baseline · '+state.uploadedWeek+' week');
    if (state.name) meta.unshift(state.name);
    tools.classList.add('stapler-header');
    const heading=el('div',null,'stapler-title');
    heading.append(el('strong',meta.join(' · ')));
    tools.prepend(heading);
    access(host,state,ctx.user,call,dialog);
    const compact=window.matchMedia('(max-width: 700px)').matches;
    if (state.canEdit || state.canViewPast) {
      const steps=el('ol',null,'stapler-stages');
      steps.setAttribute('aria-label','Plan stages for '+date);
      for (const [label,progress] of [
        ['Save draft',changed() ? 'Unsaved edits' : version ? 'Saved v'+version : 'Starting plan'],
        ['Confirm plan',confirmedVersion ? 'Agreed v'+confirmedVersion : 'Awaiting agreement'],
        ['Apply to Roster',appliedVersion ? 'Visible v'+appliedVersion : 'Not applied'],
      ]) {
        const item=el('li');
        item.append(el('strong',label),el('span',progress));
        steps.append(item);
      }
      const stages=compact ? el('details',null,'stapler-related') : host;
      if (compact) {
        stages.append(el('summary','Plan stages · '+(appliedVersion ? 'Visible v'+appliedVersion : 'Not applied')));
        host.append(stages);
      }
      stages.append(steps,el('p','Confirm records agreement. '+(state.canApplyPlan ?
        'Your approval lets you apply this plan on '+date+' only. ' :
        'A duty officer, administrator or planner with approval to apply can activate this version. ')+
        'Apply changes the timetable immediately for all Roster users. Edits and restores stay private until applied.'+
        (mayApply() ? ' Daily Notify releases relief assignments separately.' : ''),'hint'));
    }
    const fixedIssue=state.placementBlocked ? '' : state.blocked;
    if (fixedIssue && mayApply()) host.append(el('p',fixedIssue,'ops-warning'));
    if ((state.canApply || state.canApplyPlan && state.venueImpact) && version && appliedVersion!==version && !changed()) {
      const clear=state.venueImpact?.count===0;
      // Keep cancellation warnings above the grid. Zero impact can sit
      // with the plan stages on a phone and is repeated in Apply.
      const target=compact && clear ? host.querySelector('.stapler-stages')?.parentElement : host;
      (target || host).append(el('p',bookingSummary(state.venueImpact),clear?'hint':'ops-warning'));
    }
    if (state.canViewPast) tools.prepend(el('span','Past date · View only'));
    else if (!state.canEdit) {
      if (!state.lessons?.length || state.confirmedVersion !== version) {
        if (state.requests.some(r=>r.status==='approved' && r.email===actor))
          host.append(el('p','Ask the duty officer to start this date, then refresh the plan.'));
        else if (!state.canRequest && !state.requests.length)
          host.append(el('p','Planning is unavailable for this date. Ask the duty officer.'));
        return;
      }
      tools.prepend(el('span','View only'));
    }
    const pending = cache.get(key);
    if (clockChanged(state)) {
      resetReview();
      currentDialog?.close();
      const warning=el('p','School times changed. Refresh Roster and review this date again.'+
        (pending ? ' Download your local draft before refreshing.' : ''),'ops-warning');
      warning.setAttribute('role','alert');
      host.append(warning);
      if (state.canEdit && pending) host.append(recoveryDownload(dialog,
        ()=>localDraftOptions(pending,state,schoolStarts(ctx)),{
          title:'Download local draft JSON',
          detail:'Version '+pending.version+' · Check the original times before restoring these cards.',
          filename:'Local_v'+pending.version,
          verify:()=>verifyDownload(pending),
        }));
      if (mine()) tools.append(button('Finish editing',()=>call('release',{token})));
      return;
    }
    // A recovery may refer to teachers which only exist in the unsaved import.
    // Never let a local alias replace an online teacher or change a staff link.
    const guests=(pending?.classImport?.guests || []).map(({id,name})=>({id,name,guest:true}));
    const draftStaff=[...state.staff,...guests];
    const draftNames=new Map(draftStaff.map(p=>[p.id,p.name]));
    const normal=name=>name.normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
    const collisions=guests.length && (draftNames.size!==draftStaff.length ||
      new Set(draftStaff.map(p=>normal(p.name))).size!==draftStaff.length);
    const needsManager=pending?.classImport && !state.canApply;
    const mismatch=recoveryIssueFor(pending,state,schoolStarts(ctx));
    const conflict = pending && (pending.recovered || pending.version !== version || needsManager || collisions || mismatch);
    const classImport=conflict ? undefined : pending?.classImport;
    const staff=conflict ? state.staff : draftStaff;
    const names=conflict ? new Map(staff.map(p=>[p.id,p.name])) : draftNames;
    if (recoveryIssue) host.append(el('p',recoveryIssue,'ops-warning'));
    if (outcome) host.append(el('p',outcome.message,outcome.matched ? 'hint' : 'ops-warning'));
    if (state.canEdit) {
      if (mine()) {
        tools.append(button('Finish editing',()=>call('release',{token})));
      } else if (lock?.expiresAt > Date.now()) {
        tools.append(el('span',(lock.owner || 'Another editor')+' is editing · '+time(lock.expiresAt)));
      } else if (state.initialised) {
        tools.append(button('Start editing',()=>call('acquire',{version,revision}),'primary'));
      } else {
        startingPoints(host,tools);
      }
      const about=el('p',state.initialised ?
        'This plan belongs to '+date+'. Later timetable changes do not affect it.'+
        (state.history?.at(-1)?.kind==='Started blank' ? ' This plan started blank. A later upload cannot add an original comparison.' : '') :
        'Choose a starting point for '+date+'. '+(state.lessons.length ?
          'The grids show the working day. Copy these lessons once creates a dated plan and takes the editing lock.' : 'No lessons on the working day.'),'hint');
      about.classList.add('stapler-about');
      heading.append(about);
      if (conflict) {
        if (pending.copies?.length>1) {
          const options=pending.copies.map((copy,i)=>[String(i),
            (i ? 'Earlier copy '+i : 'Latest copy')+' · Based on version '+copy.version+' · '+copy.lessons.length+' cards']);
          const label=el('label','Local draft ');
          label.append(pick('Local draft',options,String(pending.index),value=>{
            if (!live() || busy || pending!==cache.get(key)) return;
            compareCopies(pending.copies,Number(value));
            draw();
            host.querySelector('select[aria-label="Local draft"]')?.focus();
          }));
          host.append(label);
        }
        host.append(el('p',pending.recovered ?
          'Recovered unsaved edits from this tab. Compare version '+pending.version+' with the online plan before using them.' :
          'The online plan changed. Compare it with your unsaved edits.','ops-warning'));
        const copy=pending.index ? 'Earlier copy '+pending.index : 'Latest copy';
        host.append(recoveryDownload(dialog,()=>localDraftOptions(pending,state,schoolStarts(ctx)),{
          title:'Download local draft JSON',
          detail:copy+' · Based on version '+pending.version+' · '+pending.lessons.length+' cards. The online plan stays unchanged.'+
            (!pending.setup && pending.version===version ? ' This older copy uses the matching online setup. Check the period times.' : ''),
          filename:'Local_v'+pending.version+'_'+(pending.index ? 'earlier_'+pending.index : 'latest'),
          verify:()=>verifyDownload(pending),
        }));
        const savedNames=pending.setup ? new Map(pending.setup.staff.map(p=>[p.id,p.name])) :
          pending.version===version ? draftNames : new Map();
        comparison(host,state.lessons,pending.lessons,names,'Online versus your draft',savedNames);
        if (pending.classImport) setupPreview(host,{...pending.classImport,canRestore:state.canApply});
        const archived=pending.version>version || state.history?.some(row=>row.version>pending.version &&
          ['Deleted','Moved','Restored','Reset','Recovered'].includes(row.kind));
        if (!archived && mine() && pending.version<version) {
          // Inspect the exact saved base without accepting a new online
          // state, substituting today's names or clearing the local copy.
          const targetVersion=pending.version;
          const inspect=button('Review saved version '+targetVersion,async()=>{
            if (busy || !live() || !mine() || pending!==cache.get(key)) return;
            const check=guarded();
            inspect.disabled=true;
            try {
              const result=await ctx.stapler({date,action:'preview',...check,targetVersion});
              if (!live() || !inspect.isConnected) return;
              if (busy || !mine() || token!==check.token || cache.get(key)!==pending ||
                  state.version!==version || state.revision!==check.revision ||
                  !result?.canEdit || !result.validated || result.version!==version ||
                  result.revision!==check.revision || result.date!==date || !Array.isArray(result.preview))
                throw Error('Refresh the plan and review the saved version again.');
              const body=el('div');
              reviewRevision(body,state,result.preview,result.previewSetup,'Saved version '+targetVersion);
              const d=dialog('Review saved version '+targetVersion,true);
              d.add(el('p','This is the saved starting point. Your unsaved copy stays in this tab.'),body);
              d.show();
            } catch(error) {
              if (live() && inspect.isConnected) tell(error.message,true);
            } finally { inspect.disabled=false; }
          });
          tools.append(inspect);
        }
        if (archived) host.append(el('p','This copy belongs to a different plan history. Review History before making new edits.','ops-warning'));
        else if (needsManager) host.append(el('p','A plan manager must review the imported setup.'));
        else if (mismatch) host.append(el('p',mismatch,'ops-warning'));
        else if (collisions || pending.lessons.some(row=>[...row.teachers,...(row.coverFor || [])].some(id=>!draftNames.has(id))))
          host.append(el('p','The teacher list has changed. These edits cannot be applied to this plan.','ops-warning'));
        else if (mine()) {
          if (pending.version<version && pending.setup && !pending.classImport && !pending.worksheet) {
            const merge=button('Merge changes',async()=>{
              if (busy || !live() || !mine() || pending!==cache.get(key)) return;
              const check=guarded();
              const ready=()=>live() && merge.isConnected && mine() && check.token===token &&
                state.version===version && state.revision===check.revision && cache.get(key)===pending;
              merge.disabled=true;
              try {
                await reviewMerge({dialog,pending,state,check,ready,school:schoolStarts(ctx),
                  request:input=>ctx.stapler(input),
                  keep:lessons=>{
                    undo=[]; redo=[];
                    put(lessons);
                  }});
              } catch(error) {
                if (live() && merge.isConnected) tell(error.message,true);
              } finally { merge.disabled=false; }
            });
            tools.append(merge);
          }
          tools.append(button('Use my draft',()=>ask('Use my draft',
          'Replace the local view with your draft. Check every difference before saving over version '+version+'.',
          ()=>{
            if (!mine() || state.version!==version || pending!==cache.get(key))
              throw Error('Refresh the plan and review this draft again.');
            undo=[]; redo=[];
            put(pending.lessons,pending.classImport,true,pending.worksheet);
          })));
        }
      }
      if (pending) tools.append(button('Discard edits',()=>ask('Discard edits',
        'Remove all local draft copies for '+date+' from this tab? The online plan stays unchanged.',
        ()=>{clearDraft();tell('');draw();})));
    }
    const editing = mine() && !conflict;
    if (state.initialised && !conflict) tools.prepend(button('Open STAPLER',openClassic,'primary'));
    const lessons = conflict ? state.lessons : current();
    const source=classImport?.starts ? classImport : state;
    const {starts=schoolStarts(ctx),ends,endOfDayMinutes}=source;
    const timing={starts,ends,endOfDayMinutes};
    const count=planCount(starts);
    const standard=usesSchoolDay(timing,ctx);
    const intervals=alignIntervals(state.initialTiming,timing,{starts:schoolStarts(ctx)});
    const schoolIssue=!standard && schoolTimingIssue(ctx);
    if (schoolIssue) host.append(el('p',schoolIssue+' Absence checks and Apply are unavailable.','ops-warning'));
    else if (!standard) host.append(el('p','Custom times · '+count+' periods · End of day '+
      (endOfDayMinutes ? clock(endOfDayMinutes) : planTime(count-1,starts,ends)[1])+
      '. Absence and weekly checks use school periods and are unavailable here.','hint'));
    let applyButton;
    if (state.canApply && standard && state.initialised && !fixedIssue) {
      const warning=el('p',null,'ops-warning');
      warning.setAttribute('role','status');
      host.append(warning);
      // The absence layer also emits while a lock or request is being
      // cleared. Keep this warning bound to the plan that rendered it.
      const {operational,canCheckOriginalPlacement,startLessons}=state;
      refreshPlacement=()=>{
        if (!live() || !state) return;
        const availability=absences.snapshot();
        const issue=placementIssue(lessons,operational || [],staff,availability,
          canCheckOriginalPlacement ? startLessons : []);
        const stale=availability && availability.revision!==revision && confirmedVersion===version && !changed();
        warning.textContent=issue || (stale ? 'Refresh Roster before applying this version.' : '');
        warning.hidden=!warning.textContent;
        if (applyButton) applyButton.hidden=!!warning.textContent;
      };
      refreshPlacement();
    }
    const {customClasses=[],emptyClasses=[],formLevels=state.formLevels}=classImport || state;
    const cohorts={customClasses,formLevels};
    const knownClasses=[...customClasses,...emptyClasses];
    const files=el('div',null,'toolbar stapler-files');
    if (state.initialised) worksheetControls(files,host,{
      date,version,dialog,staff,lessons,count,starts,ends,knownClasses:[...knownClasses,...(formLevels || []).map(f=>f.name)],
      startLessons:state.startLinksVerified && state.fromDayTimetable ? state.startLessons : null,
      worksheet:!conflict && pending?.worksheet || state.worksheet,
      verifyNotes:()=>verifyDownload(pending,version),
      editing,dirty:!!pending,
      current:()=>live() && state?.version===version && cache.get(key)===pending && current()===lessons && mine() && !busy,
      accept:(rows,worksheet)=>edit(rows,classImport,worksheet),
    });
    const namedList=knownClasses.some(name=>/[;/]/.test(name));
    if (namedList) host.append(el('p','A saved class contains a slash or semicolon. Download recovery JSON. Ask a manager to rename the class in Plan classes before editing the grid.','ops-warning'));
    const placed=lessons.filter(l=>!l.pit);
    if (!namedList && state.initialised && (placed.length || knownClasses.length)) {
      const workbook={date,lessons:placed,classLabels:plannerClassMap(lessons,knownClasses),
        before:state.startLessons,intervals,dirty:changed() && !conflict,
        ...timing,staff,customClasses,emptyClasses,version:state.version};
      files.append(exportButton(workbook));
      if (standard && state.fromDayTimetable && state.canApply && ctx.user.role==='admin') {
        if (state.weekLinked) files.append(exportButton(workbook,true));
        else files.append(el('span','Original import unverified. Export this day only.','hint'));
      }
    }
    if (state.initialised) interchange(files,{date,parity:state.parity,customClasses,emptyClasses,formLevels,classImport,canConfigure:state.canApply,staff,lessons,editing,dialog,edit,...timing,
      recovery:conflict ? {title:'Download online recovery JSON',detail:'Online version '+version+'. Your local edits stay in this tab.',
        filename:'Online_v'+version,verify:()=>verifyDownload(pending,version)} : undefined,
      canMapTeachers:ctx.user.role==='admin' && state.canApply,
      isCurrent:()=>live() && state?.version===version && cache.get(key)===pending && current()===lessons && mine() && !busy});
    if (namedList) {
      groupActions(tools,'Files',files);
      if (editing && state.canApply && !changed())
        classControls(tools,dialog,state,fields=>call('configure',{...guarded(),...fields}));
      return;
    }
    const reviewLinks=()=>reviewCover(dialog,lessons,names,
      editing ? rows=>current()===lessons && edit(rows) : null);
    if (state.initialised && (editing || lessons.some(l=>l.coverFor))) {
      const review=button('Review existing relief',reviewLinks);
      (lessons.some(l=>l.coverFor)?tools:files).append(review);
    }
    const menus=compact && state.initialised ? el('div',null,'toolbar stapler-menus') : tools;
    if (menus!==tools) {
      const about=host.querySelector('.stapler-about');
      if (about) menus.append(about);
      menus.append(refresh);
      groupActions(tools,'Plan tools',menus);
    }
    groupActions(menus,'Files',files);
    const ordinaryEdit=(next,additions)=>{
      if (current()!==lessons) throw Error('The plan changed. Review the latest cards first.');
      guardCoverEdit(lessons,next);
      if (!additions?.length) return edit(next);
      if (!state.canApply) throw Error('Ask a plan manager to add a custom class.');
      const classes=[...customClasses,...additions];
      if (!validClasses(classes) || !validClasses([...classes,...emptyClasses],1000))
        throw Error('Check for duplicate class names. Use up to 500 custom classes and 1,000 classes in all.');
      return edit(next,{...classImport,customClasses:classes,emptyClasses});
    };
    const linked=reliefLinks(lessons,names);
    const editCard = item=>{
      if (item?.coverFor || linked.has(item?.id)) return reviewLinks();
      if (item?.recess) return recessDialog(dialog,lessons,ordinaryEdit,item,starts,knownClasses,ends,names,cohorts);
      editLesson(dialog,lessons,names,item,ordinaryEdit,knownClasses,{...timing,...state.lessonCatalogue,canConfigure:state.canApply});
    };
    let editTools;
    if (editing) {
      const actions = el('div',null,'toolbar stapler-edits');
      const step = (name,from,to)=>{
        const control = button(name,()=>{
          to.push(snapshot());
          const draft=from.pop();
          if (draft.clean) { clearDraft(true); tell(''); draw(); }
          else put(draft.lessons,draft.classImport,true,draft.worksheet ?? null);
        });
        control.disabled = !from.length;
        return control;
      };
      const setup=el('div',null,'toolbar stapler-setup');
      if (state.canApply && !changed()) {
        const configure=fields=>call('configure',{...guarded(),...fields});
        setupControls(setup,dialog,state,starts,configure);
        classControls(setup,dialog,state,configure);
      }
      if (state.canApply) setup.append(button('Rename',()=>renamePlan()));
      groupActions(menus,'Plan settings',setup);
      editTools=el('div',null,'stapler-edit-tools');
      const changes=compact ? el('div',null,'toolbar') : editTools;
      changes.append(
        button('Add lesson',()=>editCard()),
        button('Manage recess',()=>recessDialog(dialog,lessons,ordinaryEdit,null,starts,knownClasses,ends,names,cohorts)),
        button('Suspend teacher or class',()=>suspendDialog(dialog,lessons,names,ordinaryEdit,knownClasses,count)),
        button('Edit multiple cards',()=>bulkCards(dialog,lessons,names,ordinaryEdit,knownClasses,count)),
      );
      if (compact) groupActions(editTools,'Edit cards',changes);
      editTools.append(step('Undo',undo,redo),step('Redo',redo,undo));
      actions.append(editTools);
      if (changed() || !version) {
        if (checked) actions.append(button('Save draft',
          ()=>call('save',{...guarded(),lessons:checked,classImport}),'primary'));
        else actions.append(button('Preview draft',()=>call('validate',{...guarded(),lessons,classImport}),'primary'));
      } else if (state.canConfirm && confirmedVersion !== version) {
        actions.append(button('Confirm plan',()=>ask('Confirm plan',
          'Confirm saved version '+version+' for '+date+' as version '+(version+1)+
          '? This records agreement only. '+(appliedVersion ? 'Applied version '+appliedVersion+' stays visible.' :
          'The working timetable stays unchanged.')+' Apply is a separate step.',
          ()=>call('confirm',guarded())),'primary'));
      } else if (mayApply() && standard && !fixedIssue && confirmedVersion === version && appliedVersion !== version) {
        if (!state.venueImpact || revision !== ctx.revision)
          actions.append(el('span','Refresh Roster before applying this version.'));
        else {
          applyButton=button('Apply to Roster',()=>applyPlan(names),'primary');
          actions.append(applyButton);
          refreshPlacement?.();
        }
      }
      host.append(actions);
    }
    const tabs = el('div',null,'subnav stapler-tabs');
    tabs.setAttribute('role','group');
    tabs.setAttribute('aria-label','Plan view');
    const choices = ['Both','Teachers','Classes'];
    if (state.canEdit && state.initialised) choices.push('Changes','History');
    else if (state.canViewPast && state.initialised) choices.push('History');
    if (!choices.includes(view.tab)) view.tab = 'Teachers';
    for (const tab of choices) {
      const b = button(tab,()=>{
        view.pitOnly=false;
        view.tab=tab;
        restore = null;
        draw();
      });
      if (tab === view.tab) b.setAttribute('aria-current','page');
      tabs.append(b);
    }
    host.append(tabs);
    if (view.tab === 'Changes') {
      const proposed = checked || lessons;
      if (classImport) setupPreview(host,{...classImport,canRestore:state.canApply});
      reviewOverlaps(host,proposed,knownClasses);
      // The grids can use a default clock. An impact count requires the
      // recorded intervals on both sides, including the school timetable.
      const school={starts:ctx.periodStarts,stale:revision!==ctx.revision};
      teacherImpact(host,{state,lessons:proposed,staff,timing:source.starts ? timing : school,school},table);
      if (changed()) comparison(host,state.lessons,proposed,names,'Changes to the saved plan');
      comparison(host,state.startLessons,proposed,names,'Card changes since day start');
      if (intervals.changed) {
        const times=table(host,['Period','At start','In plan'],'Period time changes');
        for (let n=0;n<Math.max(intervals.before.length,intervals.after.length);n++) {
          if (intervals.before[n]===intervals.after[n]) continue;
          times.insertRow().append(el('th','P'+n),el('td',intervals.before[n] || 'None'),el('td',intervals.after[n] || 'None'));
        }
      }
      if (intervals.inferred && state.startLessons?.length)
        host.append(el('p','This earlier plan did not record its starting times. The comparison uses current school times.','hint'));
      if (state.canApply) {
        const labels=new Map([...names,...(state.operationalStaff || []).map(row=>[row.id,row.name])]);
        rosterComparison(host,state.operational,proposed.filter(l=>!l.pit && !l.mat && !l.recess),labels);
        if (!changed() || checked) supervision(host,state.recessReview);
        else if (state.recessReview) host.append(el('p','Choose Preview draft to check the new supervision periods.'));
      }
    } else if (view.tab === 'History') {
      if (!state.history.length) host.append(el('p','No versions saved.'));
      else {
        if (restore) {
          const targetVersion = restore.version;
          reviewRevision(host,state,restore.lessons,restore.setup,'Restore version '+targetVersion);
          if (editing && restore.setup?.canRestore) host.append(button('Restore as draft',()=>ask('Restore as draft',
            'Copy version '+targetVersion+' to a new draft? The current Roster stays in place.',
            ()=>call('revert',{...guarded(),targetVersion})),'primary'));
        }
        const body = table(host,['Version','Change','Saved by','Singapore time','Review'],'Plan history');
        const history=state.planStart>0 || state.history.some(item=>item.version===0) ? state.history :
          [...state.history,{version:0,kind:'Day start'}];
        for (const entry of history) {
          const row = body.insertRow();
          const kind=({save:'Saved draft',confirm:'Confirmed',configure:'Plan settings changed',revert:'Restored as draft'})[entry.kind] || entry.kind;
          const detail=Number.isInteger(entry.source) ?
            (['Recovered','Reset'].includes(entry.kind) ? ' · Archived v' : ' · From v')+entry.source : '';
          for (const value of [entry.version,kind+detail,entry.by,entry.at ? time(entry.at) : '']) row.append(el('td',value));
          const cell = row.insertCell();
          if (entry.version === version) cell.textContent = 'Current';
          else if (editing && !changed()) cell.append(button('Review v'+entry.version,()=>
            call('preview',{...guarded(),targetVersion:entry.version})));
          else if (!editing && (state.canApply || state.canViewPast))
            cell.append(button('Inspect v'+entry.version,()=>inspectHistory(entry.version)));
        }
      }
    } else {
      const compare=state.initialised && state.startLessons?.length ?
        {label:state.fromDayTimetable?'Compare day timetable':'Compare plan start',
          original:view.compare ? originalSlots(state.startLessons,lessons,names,intervals,knownClasses) : null,intervals,draw} : null;
      if (state.canApply && standard && state.initialised) {
        const panel=el('div');
        host.append(panel);
        refreshWeeklyLoad=()=>{
          panel.replaceChildren();
          weeklyLoadAdvisory(panel,state,lessons,view);
        };
        refreshWeeklyLoad();
      }
      const bulk=target=>editRange(dialog,lessons,names,knownClasses,ordinaryEdit,count,target,state.canApply,state.lessonCatalogue);
      workspace(host,{dialog,cohorts,recessEdit:ordinaryEdit,editTools,compare,bulk,statusOf:cardStatus(state.startLessons || [],intervals,lessons),absences:state.canApply && standard ? absences : null,rows:lessons,customClasses:knownClasses,names,view,edit:editing?edit:null,editCard,starts,ends,grid,order:state.rowOrder});
    }
  }
  function canLeave() {
    if (!live()) return true;
    if (classic && !classic.canLeave()) return false;
    if ((busy && !['read','renew'].includes(busy.action)) || (savingLocally && savingLocally===cache.get(key))) {
      tell('Wait for the current plan check or save before leaving this date.',true);
      return false;
    }
    // Do not let changing the date, page or account silently bypass a
    // missing receipt or the only copy of a plan in a full browser tab.
    const warning=interrupted ? 'Refresh plan to check the last '+interrupted.action+' before leaving this date.' :
      changed() && recoveryIssue ? 'Save or download this draft first. Browser recovery is unavailable.' : '';
    if (!warning) return true;
    tell(warning,true);
    return confirm(warning+' Leave anyway?');
  }
  call('read').then(()=>{
    if (!live() || !state) return;
    if (mode==='editor') return openClassic();
    if (mode==='rename' && back) {
      if (!state.canApply || !state.canEdit || !state.initialised || state.lock || changed())
        return tell('Check editing access and any recovered drafts before renaming this plan.',true);
      return renamePlan(true);
    }
    if (mode!=='blank') return;
    if (state.initialised) return tell('This date already has a plan. No changes were made.');
    startStandalone();
  });
  function stop() {
    active = false;
    uploadPreview?.close();
    closeClassic();
    absences.accept(null);
    const old = token;
    stopLock();
    currentDialog?.close();
    release(old);
  }
  return Object.assign(stop,{canLeave});
}
