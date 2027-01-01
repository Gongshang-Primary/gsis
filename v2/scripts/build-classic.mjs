// Embed the original 0.9.9y editor without its online or local storage clients.
import { readFile, writeFile } from 'node:fs/promises';
import { adaptTeachers, teacherPicker } from './classic-teachers.mjs';
import { adaptFiles } from './classic-files.mjs';

const read=name=>readFile(new URL('../../roster-update/public/'+name,import.meta.url),'utf8');
const write=(type,body)=>writeFile(new URL('../public/stapler-editor.'+type,import.meta.url),body);

function workspace(source,bridge) {
  const ui=adaptTeachers(adaptFiles(source));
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
    's.ctx.absences(s.plan,s.currentAbsences)');
  replace("esc(periodLabel(p))+(s.data.canEdit?", "esc('P'+periodNumber(p))+'<br>'+esc(periodLabel(p).split(' · ').at(-1))+(s.data.canEdit?");
  replace('Baseline is available for comparison.', 'Starting day timetable available for comparison.');
  replace('Baseline comparison does not change the intended timetable. Original card provenance stays with the plan.',
    'Grey cards show the starting timetable for this plan. Later uploads do not change it.');
  // Do not advance undo history for an edit V2 cannot represent. In
  // particular, a protected cover must go through its linked review.
  replace("dateListCache=null;s.undo.push({plan:s.plan", "s.ctx.checkEdit(next);dateListCache=null;s.undo.push({plan:s.plan");
  replace('function drawComparison(s){','function drawComparison(s){Object.assign(s.data,s.ctx.compare(s.plan));');
  replace("holder.hidden=s.data?.viewMode==='confirmed'","holder.hidden=!s.data.canApply");
  replace("if(error.status===401||error.status===403)s.currentAbsences=null","s.currentAbsences=null");
  replace("navigateDate(s,()=>loadDates(s))","leavePlanner(s,'dates')");
  replace('if(date)openDate(s,date);',"if(date&&date!==s.date)leavePlanner(s,'date',date);");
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
  replace('drawLease(s);scheduleLease(s);','drawLease(s);');
  replace('Confirmed · ready for allocation','Confirmed · Check Apply in plan management');
  replace('Published revision ','Applied revision ');
  replace("Plan changed. Save to update the plan used for automatic allocation.","Plan changed. Save a draft, confirm it and review Apply separately.");
  result=result.replaceAll('Current baseline','Starting day timetable');
  if (/\.ctx\.api\(|\b(?:fetch|localStorage|sessionStorage|indexedDB)\b/.test(result))
    throw Error('Unexpected data access in the embedded STAPLER workspace.');
  return result;
}

const bridge=await readFile(new URL('../offline/editor-bridge.js',import.meta.url),'utf8');
const scripts=await Promise.all(['jszip.min.js','converter.js','roster-model.js','roster-export.js',
  'roster-stapler-model.js','roster-stapler-export.js'].map(read));
scripts.push(teacherPicker(await read('roster-operations-ui.js')));
scripts.push(workspace(await read('roster-stapler-ui.js'),bridge));
await write('js',scripts.join('\n;\n'));
const css=await Promise.all(['roster.css','roster-operations.css','roster-stapler.css'].map(read));
css.push(await readFile(new URL('../offline/editor-bridge.css',import.meta.url),'utf8'));
await write('css',css.join('\n'));
