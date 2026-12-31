// This file is bundled with the supplied Classic planner. Imports are a
// temporary chooser. The working plan never refers back to its workbook.
window.classicDay = (()=>{
  const check=(ok,message)=>{ if (!ok) throw Error(message); };
  const validDate=(date,day)=>typeof date==='string' && /^20\d\d-\d\d-\d\d$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date &&
    DAYS.includes(day) && DAYS[new Date(date).getUTCDay()-1]===day;
  function template(periods,names,blocks) {
    check(Number.isInteger(periods) && periods>=1 && periods<=48,'Check the number of periods.');
    check(Array.isArray(names) && names.length<=512 && names.every(n=>typeof n==='string' && n.trim()) &&
      new Set(names).size===names.length,'Check names in the plan.');
    // Classic expects four fields for each teacher, starting after four
    // headers. Use only the normalized values, never raw workbook metadata.
    const cellMap = {};
    for (const [i,name] of DAYS.entries()) {
      const first=2+i*periods;
      cellMap[numToCol(first)+'3']=name;
      for (let p=0;p<periods;p++) cellMap[numToCol(first+p)+'4']=p;
    }
    names.forEach((name,i)=>{
      const row=5+4*i;
      cellMap['A'+row]=name;
      cellMap['A'+(row+3)]='';
      blocks?.[i].cells.forEach((cell,k)=>cell.forEach((value,n)=>{
        if(value) cellMap[numToCol(2+k)+(row+n)] = value;
      }));
    });
    return {cellMap};
  }
  function convert(source) {
    const weeks=source.single?[['Week',source.single]]:[['Odd Week',source.odd],['Even Week',source.even]];
    return {sheets:Object.fromEntries(weeks.map(([name,w])=>
      [name,template(w.perDay,w.blocks.map(b=>b.name),w.blocks)]))};
  }
  function initialise(meta) {
    validateAndIngest(meta);
    Object.assign(state,{selectedSheet:'',selectedDay:'',selectedDate:'',teacherFilter:'',classFilter:'',
      planMode:'classes',reliefAbsences:[],selectedAbsenceId:'',selectedReliefPeriod:null,
      workbookBase64:'',workbookMeta:null,fileName:'',zip:null});
    clearAbsenceForm();
  }
  function detach(restoring=false) {
    check(validDate(state.selectedDate,state.selectedDay),'Check the selected weekday and date.');
    check(state.sheetNames.includes(state.selectedSheet),'Choose a valid timetable week.');
    state.sheetNames=[state.selectedSheet];
    state.tiles=state.tiles.filter(t=>t.sheet===state.selectedSheet && t.day===state.selectedDay)
      .map(t=>({...t,sourceRow:null,sourceCol:null}));
    const labels=key=>[...new Set(state.tiles.flatMap(t=>splitCsv(t[key])))].sort();
    state.classes=labels('className');
    state.subjects=[...new Set(state.tiles.map(t=>normalize(t.subject)).filter(Boolean))].sort();
    state.groups=labels('group');
    state.venues=labels('venue');
    // Source week settings must not introduce unrelated subjects.
    if (!restoring) state.reliefSettings=defaultReliefSettings(state.subjects);
    state.zip=state.workbookMeta=null;
    state.fileName=state.workbookBase64='';
    state.undo=[];
    state.redo=[];
    $('#fileInput').value='';
    $('#blankDate').value=state.selectedDate;
  }
  function blank(periods,date,day) {
    initialise({sheets:{Week:template(periods,[])}});
    Object.assign(state,{selectedSheet:'Week',selectedDate:date,selectedDay:day});
    detach();
    showView('plan');
  }
  let reading=false;
  async function importFile(file) {
    if (!file || reading) return;
    if (state.selectedDate && !confirm('Replace this plan? Save the current date first.')) {
      $('#fileInput').value='';
      return;
    }
    reading=true;
    const setup=$('#setup');
    setup.inert=true;
    try {
      const source=await window.readStaplerAsc(file);
      initialise(convert(source));
      showView(normalize(state.eventName)?'plan':'init');
      renderAll();
      showStatus('Choose the timetable week and date. Only that day will be copied.','ok');
    } catch(error) {
      showStatus(error.message,'error');
      alert(error.message);
    } finally {
      reading=false;
      setup.inert=false;
      $('#fileInput').value='';
    }
  }
  async function readState(file) {
    check(file.size<=32*1024*1024,'Choose a STAPLER state under 32 MB.');
    const p=JSON.parse(await file.text());
    check(['Staple','Stapler'].includes(p?.app) && validDate(p.selectedDate,p.selectedDay) &&
      typeof p.selectedSheet==='string' && p.selectedSheet.trim() && Array.isArray(p.tiles),
      'Choose a STAPLER file with a dated plan.');
    let meta;
    if (p.dayFormat===1) {
      check(p.tiles.every(t=>t.sheet===p.selectedSheet && t.day===p.selectedDay),
        'This file contains lessons for another day.');
      meta={sheets:{[p.selectedSheet]:template(p.periodsPerDay,p.teachers)}};
    } else {
      // Earlier backups embedded the original file. Read it once, then
      // discard the entire workbook and all other weekdays when opening.
      check(typeof p.workbookBase64==='string' && p.workbookBase64,'Choose a valid STAPLER state.');
      meta=await parseWorkbook(arrayBufferFromB64(p.workbookBase64),true);
    }
    check(Object.hasOwn(meta.sheets,p.selectedSheet),'The selected week is unavailable.');
    const ids=new Set();
    for (const t of p.tiles) {
      check(t && typeof t.id==='string' && /^[\w.-]+$/.test(t.id) && !ids.has(t.id),'Check the saved lesson identifiers.');
      ids.add(t.id);
    }
    for (const field of ['suspensions','teacherSuspensions','customClasses','selectedSuspClasses',
        'selectedSuspTeachers','adHocTeachers','addedTeachers','reliefAbsences']) {
      check(p[field]==null || Array.isArray(p[field]),'Check the saved plan details.');
    }
    for (const a of p.reliefAbsences || []) {
      check(a && Array.isArray(a.periods) && (!a.noRelief || Array.isArray(a.noRelief)),
        'Check the saved absence periods.');
    }
    return {p,meta};
  }

  // The Classic loader mutates the shared plan during ingestion. Take the
  // snapshot after the file read, then apply synchronously or roll back.
  async function restore(file,apply) {
    if (!file || reading) return false;
    reading=true;
    try {
      const {p,meta}=await readState(file);
      if (state.selectedDate && !confirm('Replace the plan for '+state.selectedDate+'? Save a copy first to keep your changes.'))
        return false;
      const before=structuredClone(state);
      try {
        return apply(p,meta);
      } catch (error) {
        for (const key of Object.keys(state)) if (!Object.hasOwn(before,key)) delete state[key];
        Object.assign(state,before);
        $('#eventName').value=state.eventName;
        $('#blankDate').value=state.selectedDate;
        showView(state.currentView);
        throw error;
      }
    } finally {
      reading=false;
    }
  }

  // Start from a new workbook. Editing the source workbook in place could
  // silently retain another weekday, week tab, comment or hidden worksheet.
  function workbook(mode) {
    const date=state.selectedDate, count=state.periodsPerDay;
    check(validDate(date,state.selectedDay),'Open a dated plan first.');
    check(!tileClashes().size,'Resolve teacher clashes before exporting.');
    const relief=mode==='relief';
    const names=[...new Set([...state.teachers,...(relief?state.adHocTeachers:[])])];
    const lessons=workingDayTiles();
    const rows=new Map(names.map(n=>[n,Array.from({length:count},()=>({values:[]}))]));
    function cell(teacher,p) {
      const slot=rows.get(teacher)?.[p];
      check(slot,'Check '+teacher+' in period '+p+'.');
      return slot;
    }
    function put(teacher,p,tile,subject,fill) {
      Object.assign(cell(teacher,p),{values:[subject,tile?.className,tile?.venue,tile?.group],fill});
    }
    for (const tile of state.tiles) {
      if (tile.day!==state.selectedDay || tile.sheet!==state.selectedSheet) continue;
      if (!tile.isNew && tile.sourcePeriod!=null && rows.has(tile.sourceTeacher))
        cell(tile.sourceTeacher,tile.sourcePeriod).fill='FFD9D9D9';
    }
    for (const t of lessons) {
      put(t.teacher,t.assignedPeriod,t,t.subject,t.isNew?'FFFFDCE3':tileChanged(t)?'FFDFF3DF':null);
      cell(t.teacher,t.assignedPeriod).lesson=t;
    }
    for (const s of state.teacherSuspensions)
      for (let p=Number(s.from);p<=Number(s.to);p++) cell(s.teacher,p).fill='FFDDEBF7';
    if (relief) {
      for (const a of state.reliefAbsences) for (const p of a.periods) {
        const target=cell(a.teacher,p);
        target.absent=true;
        put(a.teacher,p,target.lesson,target.lesson?(target.lesson.subject||'Lesson')+' (absent)':'Absent','FFD9D9D9');
      }
      for (const a of state.reliefAbsences) for (const [p,teacher] of Object.entries(a.assignments||{})) {
        const target=cell(teacher,p), slot=cell(a.teacher,p), swap=!!a.swaps?.[p];
        check(slot.absent && slot.lesson && !target.absent && !target.cover && (!target.lesson || swap),
          'Check relief for '+a.teacher+' in period '+p+'.');
        target.cover=true;
        put(teacher,p,slot.lesson,(slot.lesson.subject||'Relief')+(swap?' (swapped with ':' (for ')+a.teacher+')','FFFFC000');
        if (swap && target.lesson)
          put(a.teacher,p,target.lesson,(target.lesson.subject||'Lesson')+' (dropped on swap with '+teacher+')','FFD9D9D9');
      }
    }
    const book=new window.ExcelJS.Workbook();
    const title=relief?'Relief':'Plan';
    book.title=title+' '+date;
    const sheet=book.addWorksheet(date,{
      views:[{state:'frozen',xSplit:1,ySplit:4}],
      pageSetup:{orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:'1:4'},
    });
    sheet.getColumn(1).width=26;
    sheet.mergeCells(1,1,1,count+1);
    sheet.getCell('A1').value=[title,date,state.selectedDay,state.eventName].join(' · ');
    sheet.getCell('A1').font={bold:true,size:14,color:{argb:'FF154961'}};
    sheet.getRow(1).height=24;
    sheet.getCell('A3').value='Teacher';
    sheet.getCell('A4').value='Period';
    for (let p=0;p<count;p++) {
      sheet.getColumn(2+p).width=19;
      sheet.getCell(3,2+p).value=timeLabel(p);
      sheet.getCell(4,2+p).value=p;
    }
    const paint=(cell,fill)=>{cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:fill}};};
    sheet.getRow(4).eachCell(c=>{
      paint(c,'FF154961');
      c.font={bold:true,color:{argb:'FFFFFFFF'}};
    });
    for (const [i,teacher] of names.entries()) {
      const row=5+i*4;
      sheet.mergeCells(row,1,row+3,1);
      const heading=sheet.getCell(row,1);
      heading.value=String(teacher);
      heading.font={bold:true};
      heading.alignment={wrapText:true,vertical:'middle'};
      const shade=i%2?'FFEAF3F9':'FFFFFFFF';
      paint(heading,shade);
      rows.get(teacher).forEach(({values,fill},p)=>{
        for (let k=0;k<4;k++) {
          const c=sheet.getCell(row+k,2+p);
          const value=String(values[k]??'');
          c.value=value;
          c.alignment={wrapText:true,vertical:'middle'};
          if (!k) c.font={bold:true};
          paint(c,fill||shade);
          const lines=value.split('\n').reduce((n,s)=>n+Math.max(1,Math.ceil(s.length/15)),0);
          const r=sheet.getRow(row+k);
          r.height=Math.max(r.height||0,Math.min(405,lines*15+4));
        }
      });
    }
    return book;
  }
  async function exportDay(mode) {
    try {
      if (mode==='relief') reconcileReliefWithPlan();
      setExportProgress(10,'Building this day…');
      const book=workbook(mode);
      const name=book.title+' '+safeFilenamePart(state.eventName)+'.xlsx';
      setExportProgress(50,'Saving Excel…');
      const buffer=await book.xlsx.writeBuffer();
      downloadBlob(new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),name);
      showStatus('Excel ready · '+book.title,'ok');
    } catch(error) {
      showStatus(error.message,'error');
      alert(error.message);
    } finally { closeExportProgress(); }
  }
  return {blank,detach,readState,restore,convert,importFile,exportDay};
})();
