import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';
import {defaultPeriodStarts} from '../server/wa-roster.mjs';

const date='2099-01-05';
async function open(page,mode='normal',action='Edit relief instructions') {
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!=='https://roster.test') return route.abort();
    if(url.pathname==='/') return route.fulfill({contentType:'text/html',body:
      '<!doctype html><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/roster-absence.css"><main></main>'});
    if(!/^\/[\w.-]+\.(?:js|css)$/.test(url.pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+url.pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async({date,mode,starts})=>{
    const {absenceCalendar}=await import('./suite-absence-calendar.js');
    const {reporter}=await import('./roster-reports.js');
    const email='teacher@gsps.edu.sg';
    const row={id:'report',date,email,periods:[2,3],by:email,at:'2099-01-04T10:00:00Z',generalNote:'Private note',
      plan:[2,3].map(period=>({period,lessonId:'math',text:'Read chapter one',lessonDetails:['Math','2A','Hall',''],
        staffId:'peer',combine:period===2,...(period===2?{combineDetails:['art','Art','3B','','']}:{})}))};
    if (['free','missing','no relief','clock'].includes(mode)) delete row.plan;
    if (mode==='no relief') row.reliefRequired=false;
    if (mode==='omitted') {
      row.instructionsNA=true;
      delete row.generalNote;
      for (const item of row.plan) delete item.text;
    }
    if (mode==='original') {
      row.periods=[0,2,3,16];
      row.plan=[
        {period:0,lessonDetails:['Art','1A · Blue','Studio',''],text:'<script>old</script>\n'.padEnd(8000,'課')},
        {period:2,lessonDetails:['Drama','CL1','Hall','','TG'],staffId:'peer'},
        {period:3,lessonDetails:['Music','Combined','Music room','',JSON.stringify([['3A',false],['CL2',true]])],text:'Song'},
        {period:16,text:'Before snapshots'},
      ];
    }
    if (mode==='clock') Object.assign(row,{periods:undefined,start:'08:00',end:'09:00'});
    const preview={staffId:'teacher',name:'Teacher',lessons:[2,3].map(period=>({
      id:'math',period,subject:'Math',className:'2A',venue:'Hall'})),colleagues:[{id:'peer',name:'Peer',combine:[2],
        available:[3],lessons:[{id:'art',period:2,subject:'Art',className:mode==='changed'?'4A':'3B'}]}]};
    if (mode==='partial') {
      preview.locked=[2];
      preview.lessons.shift();
    }
    if (mode==='unverified') preview.unverified=[2];
    window.writes=[];
    const ctx={user:{email,role:'user'},periodStarts:starts,revision:5,data:{absenceCalendar:[row]},
      status(){},arrangementPreview:async input=>{
        if(mode==='retry' && !window.preview) {
          window.preview=input;
          throw Object.assign(Error('Timetable temporarily unavailable.'),{status:503});
        }
        window.preview=input;
        if (mode==='missing' || mode==='free') return {lessons:[],colleagues:[],message:mode==='free'?
          'No lessons need relief for these periods.':'No active timetable for this date.'};
        return mode==='confirmed'?{lessons:[],colleagues:[],message:'Use Lesson cover for confirmed relief.'}:preview;
      }};
    const report=reporter(ctx,async(action,input)=>{
      if(action!=='report') throw Error('Wrong endpoint.');
      window.writes.push(structuredClone(input));
      if(['lost','no relief'].includes(mode) && window.writes.length===1) throw Object.assign(Error('Response lost'),{status:503});
      return {rows:[row],applied:6,revision:6};
    });
    ctx.save=async data=>report(data.absenceEntry);
    window.stale=()=>{ctx.data.absenceCalendar=[{...row,generalNote:'Changed elsewhere'}];};
    const ui={tools:document.querySelector('main')};
    const render=()=>absenceCalendar(ctx,ui,date,render,'Mine');
    render();
  },{date,mode,starts:defaultPeriodStarts});
  await page.locator('summary[aria-label^="Actions for"]').click();
  await page.getByRole('button',{name:action,exact:true}).click();
  return page.getByRole('dialog');
}

test('edit grouped teaching text and withdraw one proposal with a single receipt after a lost response',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  const dialog=await open(page,'lost');
  const text=dialog.getByLabel('Instructions for P2 to P3');
  await expect(text).toHaveValue('Read chapter one');
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  await text.fill('Read chapter two');
  const note=dialog.getByLabel('General note for this absence');
  await expect(note).toHaveValue('Private note');
  await note.fill('');
  await dialog.getByLabel(/Withdraw P2/).check();
  await dialog.getByRole('button',{name:'Save instructions'}).click();
  await expect(dialog.getByRole('alert')).toContainText('Save unconfirmed');
  await expect(dialog.getByRole('button',{name:'Retry same instructions'})).toBeVisible();
  expect(await page.evaluate(()=>JSON.stringify(sessionStorage))).not.toMatch(/chapter|Private|teacher@/);
  await dialog.getByRole('button',{name:'Retry same instructions'}).click();
  await expect(dialog).toHaveCount(0);
  const [first,retry]=await page.evaluate(()=>window.writes);
  expect(first).toEqual(retry);
  expect(first.before.generalNote).toBe('Private note');
  expect(first.absenceEntry).toEqual({id:'report',instructions:{staffId:'teacher',generalNote:'',withdraw:[2],
    lessons:[2,3].map(period=>({period,lessonId:'math',lessonDetails:['Math','2A','Hall',''],text:'Read chapter two'}))}});
});

test('a changed colleague class needs explicit withdrawal and a stale report cannot be submitted',async({page})=>{
  const dialog=await open(page,'changed');
  await expect(dialog).toContainText('changed or is unavailable');
  await dialog.getByRole('button',{name:'Save instructions'}).click();
  await expect(dialog.getByRole('alert')).toContainText('Withdraw');
  await dialog.getByLabel(/Withdraw P2/).check();
  await page.evaluate(()=>window.stale());
  await dialog.getByRole('button',{name:'Save instructions'}).click();
  await expect(dialog.getByRole('alert')).toContainText('changed');
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});

test('confirmed periods point to Lesson cover without opening the report editor',async({page})=>{
  const dialog=await open(page,'confirmed');
  await expect(dialog.getByRole('link',{name:'Lesson cover'})).toHaveAttribute('href','?date='+date+'#Lesson%20cover');
  await expect(dialog.getByRole('button',{name:'Save instructions'})).toHaveCount(0);
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});

test('view and edit the general note on No relief with no timetable call and one receipt on retry',async({page})=>{
  const dialog=await open(page,'no relief','View');
  await expect(dialog).toContainText('Relief required · No');
  await expect(dialog).toContainText('General note · Private note');
  await dialog.getByRole('button',{name:'Close'}).click();
  await expect(page.getByRole('button',{name:'Edit relief instructions'})).toHaveCount(0);
  await page.getByRole('button',{name:'Edit general note'}).click();
  const note=dialog.getByLabel('General note for this absence');
  await expect(note).toHaveValue('Private note');
  await note.fill('New private note');
  await dialog.getByRole('button',{name:'Save general note'}).click();
  await expect(dialog.getByRole('alert')).toContainText('Save unconfirmed');
  await dialog.getByRole('button',{name:'Retry same note'}).click();
  await expect(dialog).toHaveCount(0);
  const [first,retry]=await page.evaluate(()=>window.writes);
  expect(first).toEqual(retry);
  expect(first.absenceEntry).toEqual({id:'report',generalNote:'New private note'});
  expect(first.before.reliefRequired).toBe(false);
  expect(await page.evaluate(()=>window.preview)).toBeUndefined();
  expect(await page.evaluate(()=>JSON.stringify(sessionStorage))).not.toContain('private note');
});

for (const mode of ['free','missing']) test('private notes remain editable with '+mode+' lessons',async({page})=>{
  const dialog=await open(page,mode);
  await expect(dialog).toContainText(mode==='free'?'No lessons need relief':'No active timetable');
  await expect(dialog.getByRole('button',{name:'Save instructions'})).toHaveCount(0);
  const note=dialog.getByLabel('General note for this absence');
  await expect(note).toHaveValue('Private note');
  await note.fill('');
  await dialog.getByRole('button',{name:'Save general note'}).click();
  await expect(dialog).toHaveCount(0);
  const [saved]=await page.evaluate(()=>window.writes);
  expect(saved.absenceEntry).toEqual({id:'report',generalNote:''});
});

test('a saved clock report cannot apply a general note over a concurrent edit',async({page})=>{
  const dialog=await open(page,'clock','Edit general note');
  const note=dialog.getByLabel('General note for this absence');
  await note.fill('My new text');
  await page.evaluate(()=>window.stale());
  await dialog.getByRole('button',{name:'Save general note'}).click();
  await expect(dialog.getByRole('alert')).toContainText('changed');
  await expect(note).toHaveValue('My new text');
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});

test('retry after a transient preview failure restores the reviewed lessons without saving',async({page})=>{
  const dialog=await open(page,'retry');
  await expect(dialog).toContainText('Timetable temporarily unavailable');
  await dialog.getByRole('button',{name:'Retry'}).click();
  await expect(dialog.getByLabel('Instructions for P2 to P3')).toHaveValue('Read chapter one');
  await expect(dialog.getByRole('button',{name:'Retry'})).toHaveCount(0);
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});

test('oversized paste preserves the draft and counts a selected replacement exactly',async({page})=>{
  const dialog=await open(page);
  for (const [label,limit] of [['Instructions for P2 to P3',8000],['General note for this absence',8000]]) {
    const text=dialog.getByLabel(label,{exact:true});
    const counter=text.locator('+ .note-counter');
    await text.fill('keep');
    await expect(counter).toHaveText('4 / '+limit+' characters');
    const paste=value=>text.evaluate((field,value)=>{
      field.setSelectionRange(1,3);
      const data=new DataTransfer();
      data.setData('text/plain',value);
      return field.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,cancelable:true,bubbles:true}));
    },value);
    expect(await paste('a'.repeat(limit-1))).toBe(false);
    await expect(counter).toContainText('No text added. '+(limit-2)+' characters available.');
    await expect(text).toHaveValue('keep');
    expect(await paste('a'.repeat(limit-2))).toBe(true);
    await text.fill('a'.repeat(limit));
    await expect(counter).toHaveText(limit+' / '+limit+' characters');
  }
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});

test('a confirmed period stays out of the editable subset and withdrawal controls',async({page})=>{
  const dialog=await open(page,'partial');
  await expect(dialog).toContainText('P2 already started or confirmed');
  await expect(dialog.getByRole('button',{name:'No relief instructions'})).toHaveCount(0);
  await expect(dialog.getByRole('link',{name:'Lesson cover'})).toHaveAttribute('href','?date='+date+'#Lesson%20cover');
  await expect(dialog.getByLabel(/Instructions for P2|Withdraw P2/)).toHaveCount(0);
  const field=dialog.getByLabel('Instructions for P3');
  await expect(field).toHaveValue('Read chapter one');
  await field.fill('Next chapter');
  await dialog.getByRole('button',{name:'Save instructions'}).click();
  await expect(dialog).toHaveCount(0);
  const [request]=await page.evaluate(()=>window.writes);
  expect(request.absenceEntry.instructions.lessons).toEqual([
    {period:3,lessonId:'math',lessonDetails:['Math','2A','Hall',''],text:'Next chapter'}]);
  expect(request.absenceEntry.instructions.withdraw).toEqual([]);
});

test('a former unverified proposal needs explicit withdrawal and fresh instructions',async({page})=>{
  const dialog=await open(page,'unverified');
  await expect(dialog).toContainText('previous staff links could not be verified');
  await expect(dialog.getByLabel('Instructions for P2',{exact:true})).toHaveValue('');
  await expect(dialog.getByLabel('Instructions for P3',{exact:true})).toHaveValue('Read chapter one');
  const save=dialog.getByRole('button',{name:'Save instructions'});
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('Withdraw the outdated choice');
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  await dialog.getByLabel(/Withdraw P2/).check();
  await dialog.getByLabel('Instructions for P2',{exact:true}).fill('Use current class only');
  await save.click();
  await expect(dialog).toHaveCount(0);
  const [request]=await page.evaluate(()=>window.writes);
  expect(request.absenceEntry.instructions.withdraw).toEqual([2]);
  expect(request.absenceEntry.instructions.lessons[0].text).toBe('Use current class only');
});

test('view identifies original periods, classes, teaching groups, shared members and unavailable history',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  const dialog=await open(page,'original','View');
  await expect(dialog).toContainText('P0, P2, P3, P16');
  await expect(dialog).toContainText('P0 · Art · Class 1A · TG Blue · Venue Studio');
  await expect(dialog).toContainText('P2 · Drama · TG CL1 · Venue Hall');
  await expect(dialog).toContainText('P3 · Music · Class 3A + TG CL2 · Venue Music room');
  await expect(dialog).toContainText('P16 · Original lesson details unavailable');
  await expect(dialog).toContainText('Before snapshots');
  await expect(dialog).not.toContainText('Math');
  await expect(dialog.locator('script')).toHaveCount(0);
  expect(await dialog.locator('.report-saved-notes .report-note').first().textContent()).toBe('<script>old</script>\n'.padEnd(8000,'課'));
  expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1)).toBe(true);
  expect(await page.evaluate(()=>window.preview)).toBeUndefined();
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});

test('omit a saved report after reviewing its lesson and keep the exact retry free of new draft text',async({page})=>{
  const dialog=await open(page,'lost');
  await dialog.getByText('Review saved lessons and proposals').click();
  await expect(dialog.locator('.report-saved-notes')).toContainText('P2 · Math · Class 2A · Venue Hall');
  const lesson=dialog.getByLabel('Instructions for P2 to P3');
  const general=dialog.getByLabel('General note for this absence');
  const skip=dialog.getByRole('button',{name:'No relief instructions'});
  await lesson.fill('Never submit this lesson draft');
  await general.fill('Never submit this private draft');
  const prompts=[];
  page.on('dialog',async d=>{
    prompts.push(d.message());
    if (prompts.length===1) await d.dismiss();
    else await d.accept();
  });
  await skip.click();
  await expect(lesson).toBeEditable();
  await expect(skip).toHaveAttribute('aria-pressed','false');
  await skip.click();
  await expect(lesson).not.toBeEditable();
  await expect(general).not.toBeEditable();
  await skip.click();
  await expect(lesson).toHaveValue('Never submit this lesson draft');
  await expect(general).toHaveValue('Never submit this private draft');
  await skip.click();
  await dialog.getByRole('button',{name:'Save instructions'}).click();
  await expect(dialog.getByRole('alert')).toContainText('Save unconfirmed');
  await dialog.getByRole('button',{name:'Retry same instructions'}).click();
  await expect(dialog).toHaveCount(0);
  const [request,retry]=await page.evaluate(()=>window.writes);
  expect(request).toEqual(retry);
  expect(request.absenceEntry.instructions).toMatchObject({instructionsNA:true,generalNote:'',withdraw:[],
    lessons:[{period:2,text:''},{period:3,text:''}]});
  expect(prompts).toHaveLength(3);
  expect(JSON.stringify([request,prompts])).not.toContain('Never submit');
  expect(await page.evaluate(()=>JSON.stringify(sessionStorage))).not.toMatch(/Never submit|Private note|teacher@/);
});

test('reopen explicit omission and deliberately replace it with reviewed teaching text',async({page})=>{
  const dialog=await open(page,'omitted','View');
  await expect(dialog).toContainText('No relief instructions selected');
  await expect(dialog).toContainText('Combination proposed');
  await dialog.getByRole('button',{name:'Close'}).click();
  await page.getByRole('button',{name:'Edit relief instructions'}).click();
  const skip=dialog.getByRole('button',{name:'No relief instructions'});
  const text=dialog.getByLabel('Instructions for P2 to P3');
  await expect(skip).toHaveAttribute('aria-pressed','true');
  await expect(text).not.toBeEditable();
  await skip.click();
  const value='📚'.repeat(4000);
  await text.fill(value);
  await dialog.getByRole('button',{name:'Save instructions'}).click();
  await expect(dialog).toHaveCount(0);
  const [request]=await page.evaluate(()=>window.writes);
  expect(request.absenceEntry.instructions.instructionsNA).toBe(false);
  expect(request.absenceEntry.instructions.lessons.map(item=>item.text)).toEqual([value,value]);
});

test('a stale editor cannot expand the saved snapshot',async({page})=>{
  const dialog=await open(page);
  const original=dialog.locator('details');
  await expect(original.locator('.report-saved-notes')).toHaveCount(0);
  await page.evaluate(()=>window.stale());
  await original.getByText('Review saved lessons and proposals').click();
  await expect(original).toContainText('The report or timetable changed');
  await expect(original.locator('.report-saved-notes')).toHaveCount(0);
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});
