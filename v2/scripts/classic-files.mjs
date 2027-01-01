// Run against the unmodified v0.9 UI. Fail the build rather than leave a
// legacy file handler or a baseline read wired to the school service.
export function adaptFiles(source) {
  function replace(start,end,value) {
    const i=source.indexOf(start), j=end ? source.indexOf(end,i+start.length) : i+start.length;
    if (i<0 || i!==source.lastIndexOf(start) || j<=i) throw Error('Check Classic STAPLER file control: '+start);
    source=source.slice(0,i)+value+source.slice(j);
  }
  replace(' async function importOffline(s,file){',' function reviewRelief(s){',` function importOffline(s){
  if(!editable(s))return;
  const plan=s.plan,ticket=s.loadTicket,token=s.importToken=crypto.randomUUID();
  const currentDraft=()=>editable(s)&&s.plan===plan&&s.date===plan.date&&s.loadTicket===ticket&&s.importToken===token;
  try{
   s.ctx.files.importPlan(plan,currentDraft,imported=>{
    mark(s,imported,true);
    tell(s,'Reviewed timetable imported into your local draft. Check the grids and Card Pit before saving. Confirmation remains separate.');
   });
  }catch(error){tell(s,error.message,true);}
 }
 function exportRecovery(s,classic=false){
  if(!live(s)||s.busy||s.accessBlocked||!s.plan)return;
  const plan=s.plan,ticket=s.loadTicket;
  try{
   const active=()=>live(s)&&!s.accessBlocked&&!s.busy&&s.plan===plan&&s.date===plan.date&&s.loadTicket===ticket;
   if(classic)s.ctx.files.exportClassic(plan,active);
   else s.ctx.files.recovery(plan,active);
  }
  catch(error){tell(s,error.message,true);}
 }
`);
  replace(' function drawMeta(s){if(!live(s))return;',null,` function drawMeta(s){if(!live(s))return;
  const day=s.ctx.container.querySelector('[data-export-excel]'),week=s.ctx.container.querySelector('[data-export-week]');
  if(day&&!s.accessBlocked&&s.date===s.plan?.date&&s.ctx.files.canWeek(s.plan)){
   if(!week){
    const button=document.createElement('button');
    button.type='button';
    button.dataset.exportWeek='';
    button.textContent='Export week Excel';
    button.title='Export this plan including unsaved changes. Other days use the original import.';
    button.onclick=()=>exportExcel(s,true);
    day.after(button);
   }
  }else week?.remove();
`);
  replace(' async function exportExcel(s){',' async function personal(s,holder){',` async function exportExcel(s,week=false){
  if(!live(s)||s.busy||s.accessBlocked||!s.plan)return;
  const plan=s.plan,ticket=s.loadTicket,unsaved=s.dirty;
  const currentDraft=()=>live(s)&&!s.accessBlocked&&s.plan===plan&&s.date===plan.date&&s.loadTicket===ticket&&s.dirty===unsaved;
  if(!currentDraft())return;
  busy(s,true,'Preparing Excel…');
  try{
   const message=week?await s.ctx.files.exportWeek(plan,currentDraft,unsaved):
    await s.ctx.files.excel(plan,window,currentDraft,unsaved);
   if(currentDraft())tell(s,message);
  }catch(error){if(currentDraft())tell(s,error.message||'Excel export failed. Please retry.',true);}
  finally{if(live(s)&&s.loadTicket===ticket)busy(s,false);}
 }
`);
  replace("root.querySelector('[data-export-recovery]').onclick=()=>downloadRecovery(s);",null,
    `const backup=root.querySelector('[data-export-recovery]');
  backup.onclick=()=>exportRecovery(s);
  const classic=document.createElement('button');
  classic.type='button';
  classic.textContent='Export Classic 4.3 JSON';
  classic.onclick=()=>exportRecovery(s,true);
  backup.before(classic);`);
  replace('<input type="file" data-legacy-file accept=".json,application/json" hidden>',null,'');
  replace("  root.querySelector('[data-import]').onclick=","\n  root.querySelector('[data-legacy-file]').onchange=",
    "  root.querySelector('[data-import]').onclick=()=>importOffline(s);");
  replace("  root.querySelector('[data-legacy-file]').onchange=", "\n",'');
  return source;
}
