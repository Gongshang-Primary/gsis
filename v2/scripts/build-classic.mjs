import { adaptEditorModel } from './classic-model.mjs';
// Embed the original 0.9.9y editor without its online or local storage clients.
import { readFile, writeFile } from 'node:fs/promises';
import { adaptTeachers, teacherPicker } from './classic-teachers.mjs';
import { adaptBulkUI, adaptBulkModel } from './classic-bulk.mjs';
import { adaptFiles } from './classic-files.mjs';

const read=name=>readFile(new URL('../../roster-update/public/'+name,import.meta.url),'utf8');
const write=(type,body)=>writeFile(new URL('../public/stapler-editor.'+type,import.meta.url),body);

function workspace(source,bridge) {
  const ui=adaptBulkUI(adaptTeachers(adaptFiles(source)));
  function block(first,last) {
    const start=ui.indexOf(first), end=ui.indexOf(last,start+first.length);
    if(start<0 || end<0 || ui.lastIndexOf(first)!==start || ui.lastIndexOf(last)!==end)
      throw Error('Review STAPLER editor source at '+first+' through '+last);
    return ui.slice(start,end);
  }
  let result=[
    block('(()=>{',' function stopLease('),
    block(' function closeDialog(', ' function confirmUnavailable('),
    block(' function editable(', ' async function navigateDate('),
    block(' function renderWorkspace(', ' async function personal('),
    bridge,
    '})();',
  ].join('\n');
  function replace(before,after) {
    if(!result.includes(before) || result.indexOf(before)!==result.lastIndexOf(before))
      throw Error('Review STAPLER editor integration near '+before);
    result=result.replace(before,()=>after);
  }
  replace("s.ctx.api('operations',{operation:'stapler',date,absencesOnly:true,leaseSessionId})",
    's.ctx.absences(s.plan,s.currentAbsences,applicable)');
  replace("esc(periodLabel(p))+(s.data.canEdit?", "esc('P'+periodNumber(p))+'<br>'+esc(periodLabel(p).split(' · ').at(-1))+(s.data.canEdit?");
  // A hidden pane cannot follow until layout resumes. The divider updates
  // both panes immediately. Ignore its queued echo if the other pane has
  // already moved again before the next animation frame.
  replace("el.onscroll=()=>{s.scrollLeft=el.scrollLeft;",
    "el.onscroll=()=>{if(!el.clientWidth||el.scrollLeft===s.scrollLeft)return;s.scrollLeft=el.scrollLeft;");
  replace("classList.toggle('single-view',!s.views.teacher||!s.views.class);}",
    "classList.toggle('single-view',!s.views.teacher||!s.views.class);alignViews(s);}");
  replace("const min=Math.min(.45,40/Math.max(1,left.clientHeight));s.heightRatio=Math.max(min,Math.min(1-min,ratio));",
    "s.heightRatio=dividerRatio(left,bar,ratio);");
  replace("};resize(s.heightRatio);","};s.fitDivider=()=>resize(s.heightRatio);s.fitDivider();");
  replace('function drawMeta(s){if(!live(s))return;', 'function drawMeta(s){if(!live(s))return;drawSelection(s);');
  replace("else if(e.key==='Escape'){s.selected=null;drawTables(s);}",
    "else if(e.key==='Escape'&&s.selected){e.preventDefault();clearSelection(s);}");
  replace("'Change undone. Save when ready.'",
    "s.dirty?'Change undone. Save when ready.':s.data.staplerRevision?'Change undone. Back to the saved revision.':'Change undone. Back to the starting plan.'");
  replace('Baseline is available for comparison.', 'Starting day timetable available for comparison.');
  replace('Baseline comparison does not change the intended timetable. Original card provenance stays with the plan.',
    'Grey cards show the starting timetable. Later uploads do not change it. Compare lesson cells here. Review relief, suspensions and recess separately.');
  // Do not advance undo history for an edit V2 cannot represent. In
  // particular, a protected cover must go through its linked review.
  replace("dateListCache=null;s.undo.push({plan:s.plan", "s.ctx.checkEdit(next);dateListCache=null;s.undo.push({plan:s.plan");
  // Only Classic move and pit commands change exactly one lesson. Carry
  // that fact along the history edge in either direction, never on a plan.
  replace('apply(previous,value,{previous:s.nativeImport?previous:s.data.plan})',
    'apply(previous,value,{localLesson:true,previous:s.nativeImport?previous:s.data.plan})');
  replace('mark(s,next);tell(s,(unplaced',
    "mark(s,next,s.nativeImport,['move','pit'].includes(value.type)?value.tileId:null);tell(s,(unplaced");
  replace('function mark(s,next,nativeImport=s.nativeImport){',
    'function mark(s,next,nativeImport=s.nativeImport,moved=null){const previous=s.plan;');
  replace('dateListCache=null;s.undo.push({plan:s.plan','dateListCache=null;s.undo.push({moved,plan:s.plan');
  for(const [from,to] of [['undo','redo'],['redo','undo']]){
    replace(`s.${to}.push({plan:s.plan,nativeImport:!!s.nativeImport});const restored=s.${from}.pop();`,
      `const previous=s.plan,restored=s.${from}.pop(),moved=restored.moved;s.${to}.push({moved,plan:previous,nativeImport:!!s.nativeImport});`);
  }
  const redraw='persistDraft(s);drawComparison(s);drawTables(s);drawMeta(s);';
  if(result.split(redraw).length!==4) throw Error('Review STAPLER edit and history rendering.');
  result=result.replaceAll(redraw,'persistDraft(s);refreshTables(s,previous,moved);drawMeta(s);');
  replace("root.querySelectorAll('[data-tile]').forEach(el=>{el.classList.toggle('selected',el.dataset.tile===s.selected);el.setAttribute('aria-pressed',String(el.dataset.tile===s.selected));});",
    'highlightSelection(s);');
  const pit="const pit=s.ctx.container.querySelector('[data-pit-selected]');if(pit)pit.disabled=!editable(s)||s.recessMode!=='individual'&&!!model().recessGroups(s.plan).find(g=>g.tileIds.includes(s.selected));";
  replace(pit,'updatePitAction(s);');
  replace('highlightSelection(s);drawMeta(s);return;',
    'highlightSelection(s);drawSelection(s);return;');
  replace('function drawSelection(s) {','function updatePitAction(s){'+pit+'}\nfunction drawSelection(s) {');
  replace("root.querySelectorAll('[data-target=\"teacher\"][data-row][data-period]').forEach(cell=>",
    "if(!slots.size)return;root.querySelectorAll('[data-target=\"teacher\"][data-row][data-period]').forEach(cell=>");
  // A V2 draft uses the same conversion as a file import. The verified
  // dated snapshot decides comparison eligibility.
  replace('if(!s.showComparison||s.nativeImport)return [];',
    'if(!s.showComparison)return [];if(Array.isArray(s.data.comparisonGhosts))return s.data.comparisonGhosts;');
  replace("const available=!s.nativeImport&&s.data.comparisonAvailable===true,issues=s.nativeImport?['Save the imported draft to refresh baseline comparison for its own periods and identities.']:s.data.comparisonIssues||[];",
    'const available=s.data.comparisonAvailable===true,issues=s.data.comparisonIssues||[];');
  // Blank and retimed plans can have staff with no matching original card.
  replace('(s.plan.baseline?.tiles||[]).map(t=>t.teacherId)','(s.plan.baseline?.teachers||[]).map(t=>t.staffId)');
  replace('const ghosts=tiles.filter(t=>!model().sameCell(',
    'const ghosts=tiles.filter(t=>t.changedMembership||!model().sameCell(');
  // Add V2 markers at their exact periods, including nonadjacent slots.
  replace("const head='<tr><th class=\"planner-name\"",
    "const individual=addMarkers(s,type,matCells,put);const head='<tr><th class=\"planner-name\"");
  replace("+old.map(t=>tileHtml(s,t,true)).join('')+cards.map(t=>tileHtml(s,t)).join('')",
    "+(individual.get(key)||'')+cards.map(t=>tileHtml(s,t)).join('')+old.map(t=>tileHtml(s,t,true)).join('')");
  // Row order belongs to the view. The editor model and its tile IDs stay unchanged.
  replace("const rows=type==='teacher'?people(s):s.plan.classes.map((row,index)=>({row,index})).sort((a,b)=>(a.row.level||7)-(b.row.level||7)||(groupByClass.get(a.row.id)?.order??groups.length)-(groupByClass.get(b.row.id)?.order??groups.length)||a.index-b.index).map(x=>x.row).filter",
    "const rows=type==='teacher'?s.ctx.displayRows(type,people(s)):s.ctx.displayRows(type,s.plan.classes,s.plan.tiles).filter");
  replace("for(const group of groups)group.visibleRows=rows.filter(row=>group.classIds.includes(idOf(row)));",
    "const tgRows=displayGroups(rows,groups,idOf);");
  replace("ids=t=>type==='teacher'?[t.teacherId]:t.classIds;",
    "ids=t=>type==='teacher'?[t.teacherId]:tgRows.has(t.group)?t.classIds.concat(tgRows.get(t.group)):t.classIds;");
  replace("type==='class'&&s.data.canEdit?classFields(s,row)",
    "row.tg?'<small> '+esc(row.level)+' TG</small>':type==='class'&&s.data.canEdit?classFields(s,row)");
  replace("return '<td data-target=\"'+type+'\" data-row=\"'+esc(id)",
    "return '<td '+(row.tg?'data-tg=\"'+esc(row.name)+'\"':'data-target=\"'+type+'\"')+' data-row=\"'+esc(id)");
  // Keep the original single drag target unless a comparison requires
  // individual class rows. All fragments still move the whole level.
  replace("if(group.visibleRows[0].id!==id||n!==group.period)return '';",
    `if(n!==group.period)return '';
    group.splitRows??=group.separated || group.visibleRows.some(row=>group.periods.some(p=>oldCells.has(row.id+'|'+p)));
    if(!group.splitRows&&group.visibleRows[0].id!==id)return '';`);
  replace(`rowspan="'+group.visibleRows.length+'"`,`rowspan="'+(group.splitRows?1:group.visibleRows.length)+'"`);
  replace("+'</div></div></td>';", "+'</div></div>'+recessComparison(s,group,id,oldCells)+'</td>';");
  replace("pit.map(t=>tileHtml(s,t)).join('')||", "pit.map(t=>tileHtml(s,t)).join('')+extraPit(s,q)||");
  replace("s.plan.tiles.filter(t=>t.location==='pit').length+' in Pit'",
    "(s.plan.tiles.filter(t=>t.location==='pit').length+s.ctx.controls.markers(s.plan).breaks.filter(b=>b.pit).length)+' in Pit'");
  replace("root.onclick=e=>{const remove=e.target.closest('[data-remove-relief]');",
    "root.onclick=e=>{const marker=e.target.closest('[data-individual-break]');if(marker){manageMarkers(s,'recess',marker.dataset.individualBreak);return;}const remove=e.target.closest('[data-remove-relief]');");
  replace("root.querySelector('[data-reset-recess]').onclick=()=>{if(confirm(",
    "root.querySelector('[data-reset-recess]').onclick=()=>{if(s.ctx.controls.markers(s.plan).breaks.length)return manageMarkers(s,'reset');if(confirm(");
  replace("root.ondragstart=e=>{const tile=e.target.closest('[data-tile]');",
    `root.ondragstart=e=>{
      const individual=e.target.closest('[data-individual-break]');
      if(individual&&editable(s)){
        const card=s.ctx.controls.markers(s.plan).breaks.find(b=>b.id===individual.dataset.individualBreak);
        if(!card){e.preventDefault();return;}
        s.dragged={card,plan:s.plan};
        e.dataTransfer.effectAllowed='move';
        e.dataTransfer.setData('text/plain','Recess');
        return;
      }
      const tile=e.target.closest('[data-tile]');`);
  replace('destination(s,s.dragged,target,e);',
    'if(s.dragged.card){if(s.dragged.plan===s.plan)dropBreak(s,s.dragged.card,target);}else destination(s,s.dragged,target,e);');
  replace('if(command(s,cmd)){closeDialog();flyToPit(s,flights);}',
    `const extra=cmd.target==='class'&&s.ctx.controls.markers(s.plan).breaks.some(b=>!b.pit&&b.classId===cmd.targetId&&
      b.periods.some(n=>n>=cmd.fromPeriod&&n<=cmd.toPeriod));
    if(extra?manageMarkers(s,'suspend',null,cmd):command(s,cmd)){closeDialog();flyToPit(s,flights);}`);
  replace("+' in Pit'+(s.data.published?",
    `+' in Pit'+(s.data.staplerRevision?' · Viewing revision '+s.data.staplerRevision:'')+
    (s.data.confirmedVersion?' · Confirmed revision '+s.data.confirmedVersion:'')+(s.data.published?`);
  replace('destination(s,s.selected,e.target);','keyboardDestination(s,s.selected,e.target);');
  replace('const workload=s.data.workloadWarnings||[],messages=[...(s.plan.warnings||[]),',
    'const {workloadWarnings:workload,workloadStatus}=s.ctx.checkWorkload(s.plan),messages=[...(s.plan.warnings||[]),...(workloadStatus?[workloadStatus]:[]),');
  replace("+(s.dirty?' Save to update warnings for your edits.':'')+"," + ");
  replace('function drawComparison(s){','function drawComparison(s){Object.assign(s.data,s.ctx.compare(s.plan));');
  replace("holder.hidden=s.data?.viewMode==='confirmed'","holder.hidden=!s.data.canApply");
  replace("if(error.status===401||error.status===403)s.currentAbsences=null","s.currentAbsences=null");
  replace("navigateDate(s,()=>loadDates(s))","leavePlanner(s,'dates')");
  replace("root.querySelector('[data-plan-date]').onchange=e=>{const date=e.target.value;e.target.value=s.date;if(date)openDate(s,date);};",
    "bindPlanDate(s,root.querySelector('[data-plan-date]'));");
  replace("command(s,{type:'move',tileId,period:destinationPeriod,[type==='teacher'?'teacherId':'classId']:target.dataset.row});",
    "moveLesson(s,tile,type,target.dataset.row,destinationPeriod);");
  replace("mutate(s,s.nativeImport?'importStapler':'saveStapler',{plan:s.plan})","transact(s,'save')");
  replace("()=>confirmPlan(s)","()=>transact(s,'confirm')");
  replace("()=>reviewRelief(s);",`()=> {
    if(!editable(s)) return;
    const original=s.plan;
    try {
      if(!s.ctx.relief(original,next=>{
        if(!editable(s)||s.plan!==original) return false;
        mark(s,next);
        tell(s,'Relief updated in this draft. Save after reviewing the changes.');
        return true;
      })) reviewRelief(s);
    } catch(error) { tell(s,error.message,true); }
  };`);
  replace("root.querySelector('[data-add-class]').onclick=()=>addClass(s);",
    "root.querySelector('[data-add-class]').disabled=!d.canApply;root.querySelector('[data-add-class]').onclick=()=>addClass(s);");
  replace('drawRequests(s);drawAbsences(s);','drawAbsences(s);');
  replace('Math.max(460,height)','Math.max(minimumWorkspaceHeight(workspace),height)');
  replace("bar.setAttribute('aria-valuemin','460')","bar.setAttribute('aria-valuemin',String(minimumWorkspaceHeight(workspace)))");
  replace('drawLease(s);scheduleLease(s);','drawLease(s);');
  replace('Confirmed · ready for allocation','Confirmed · Check Apply in plan management');
  replace('Published revision ','Applied revision ');
  replace("s.data.staplerRevision?'Draft saved':'New draft · not saved'",
    "s.data.staplerRevision?'Draft saved':s.data.previewUpload?'Uploaded baseline · Preview':'Starting plan · Save before confirming'");
  replace("Plan changed. Save to update the plan used for automatic allocation.","Plan changed. Save a draft, confirm it and review Apply separately.");
  result=result.replaceAll('Current baseline','Starting day timetable');
  if (/\.ctx\.api\(|\b(?:fetch|localStorage|sessionStorage|indexedDB)\b/.test(result))
    throw Error('Unexpected data access in the embedded STAPLER workspace.');
  return result;
}

const bridge=await readFile(new URL('../offline/editor-bridge.js',import.meta.url),'utf8');
const scripts=await Promise.all(['jszip.min.js','converter.js','roster-model.js','roster-export.js',
  'roster-stapler-model.js','roster-stapler-export.js'].map(read));
scripts[4]=adaptEditorModel(adaptBulkModel(scripts[4]));
scripts.push(teacherPicker(await read('roster-operations-ui.js')));
scripts.push(workspace(await read('roster-stapler-ui.js'),bridge));
await write('js',scripts.join('\n;\n'));

const css=await Promise.all(['roster.css','roster-operations.css','roster-stapler.css'].map(read));
css.push(await readFile(new URL('../offline/editor-bridge.css',import.meta.url),'utf8'));
await write('css',css.join('\n'));
