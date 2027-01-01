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
 function exportRecovery(s){
  if(!live(s)||!s.plan)return;
  const plan=s.plan,ticket=s.loadTicket;
  try{s.ctx.files.recovery(plan,()=>live(s)&&s.plan===plan&&s.date===plan.date&&s.loadTicket===ticket);}
  catch(error){tell(s,error.message,true);}
 }
`);
  replace(' async function exportExcel(s){',' async function personal(s,holder){',` async function exportExcel(s){
  if(!live(s)||s.busy||s.accessBlocked||!s.plan)return;
  const plan=s.plan,ticket=s.loadTicket,unsaved=s.dirty;
  const currentDraft=()=>live(s)&&!s.accessBlocked&&s.plan===plan&&s.date===plan.date&&s.loadTicket===ticket;
  busy(s,true,'Preparing Excel…');
  try{
   const message=await s.ctx.files.excel(plan,window,currentDraft,unsaved);
   if(currentDraft())tell(s,message);
  }catch(error){if(currentDraft())tell(s,(error.message||'Excel export failed.')+' Use Export Excel to retry.',true);}
  finally{if(live(s)&&s.loadTicket===ticket)busy(s,false);}
 }
`);
  replace("root.querySelector('[data-export-recovery]').onclick=()=>downloadRecovery(s);",null,
    "root.querySelector('[data-export-recovery]').onclick=()=>exportRecovery(s);");
  replace('<input type="file" data-legacy-file accept=".json,application/json" hidden>',null,'');
  replace("  root.querySelector('[data-import]').onclick=","\n  root.querySelector('[data-legacy-file]').onchange=",
    "  root.querySelector('[data-import]').onclick=()=>importOffline(s);");
  replace("  root.querySelector('[data-legacy-file]').onchange=", "\n",'');
  return source;
}
