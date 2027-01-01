// Keep the original editor and its validation. Both the preview and the
// write must derive class scope from the tile, never its group label.
function replace(source,anchor,value) {
  if (!source.includes(anchor) || source.indexOf(anchor)!==source.lastIndexOf(anchor))
    throw Error('Review Classic STAPLER bulk editing near '+anchor);
  return source.replace(anchor,()=>value);
}

export function adaptBulkModel(source) {
  const start=' function apply(plan,command,options={}){';
  source=replace(source,start,` function periodTiles(plan,periods,view) {
  return plan.tiles.filter(t=>t.kind==='lesson' && t.location==='grid' && periods.includes(t.period) &&
    (view!=='class' || t.classIds.length>0));
 }
`+start);
  source=replace(source,"next.tiles.filter(t=>t.kind==='lesson'&&t.location==='grid'&&command.periods.includes(t.period))",
    'periodTiles(next,command.periods,command.view)');
  return replace(source,' return {planId,hasDaySnapshot,',' return {periodTiles,planId,hasDaySnapshot,');
}

export function adaptBulkUI(source) {
  const setup='bindBulkChoice(s,form,needsTeacher);';
  source=replace(source,setup,setup+`
  const tiles=model().periodTiles(s.plan,[n],type);
  const skipped=needsTeacher ? model().periodTiles(s.plan,[n],'teacher').length-tiles.length : 0;
  const rows=needsTeacher?s.plan.classes:s.plan.teachers;
  const visible=s.ctx.container.querySelectorAll('[data-scroll="'+type+'"] tr:not([hidden]) [data-'+type+'-fields]').length;
  const scope=document.createElement('p');
  scope.textContent=(needsTeacher?'Class':'Teacher')+' POV · '+tiles.length+' lesson tiles in P'+n+
    (skipped?' · '+skipped+' skipped without a class':'')+'. '+
    (rows.length>visible ? 'All rows are included. Rows outside the current search ('+(rows.length-visible)+').' : '');
  form.prepend(scope);
  const preview=bulkPreview(form,el);`);
  for (const [needsTeacher,filter] of [[true,'t.classIds.includes(id)'],[false,'t.teacherId===staffId']]) {
    const bind='bindBulkChoice(s,form,'+needsTeacher+');';
    const tiles="s.plan.tiles.filter(t=>t.kind==='lesson'&&"+filter+")";
    source=replace(source,bind,bind+'const tiles='+tiles+', preview=bulkPreview(form,el,tiles);');
    source=replace(source,','+tiles+');',',tiles,preview(e));');
  }
  source=replace(source,"const tiles=s.plan.tiles.filter(t=>t.kind==='lesson'&&t.location==='grid'&&t.period===n),patch=",
    'const patch=');
  source=replace(source,'...(needsTeacher?{teacherId:form.elements.teacherId.value}:{})},tiles);',
    '...(needsTeacher?{teacherId:form.elements.teacherId.value}:{})},tiles,preview(e));');
  source=replace(source,'function applyBulk(s,el,input,tiles){','function applyBulk(s,el,input,tiles,preview){');
  const check='if(!changed&&!created){';
  return replace(source,check,`if(preview){
    if(changed||created)s.ctx.checkEdit(next);
    preview.textContent=changed+' changed · '+created+' created · '+matched+' unchanged. No changes applied.';
    return;
   }
   `+check);
}
