import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';

const date='2099-01-05';
async function open(page) {
  await page.route('**/*', route=>{
    const {origin,pathname}=new URL(route.request().url());
    if(origin!=='https://roster.test') return route.abort();
    if(pathname==='/') return route.fulfill({contentType:'text/html',body:'<main></main>'});
    if(!/^\/[\w.-]+\.js$/.test(pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/?date='+date+'&proposal=review2#assignRelief');
  await page.evaluate(async date=>{
    const {proposalPanel,lessonCover}=await import('./roster-exchange.js');
    const {planner}=await import('./roster-planner.js');
    const {emptyDay,schedule,display}=await import('./suite-roster-policy.js');
    const day=emptyDay(date);
    day.staff=['teacher','peer'].map(id=>({id,name:id,available:'0-16',group:'EO',quota:'4'}));
    day.absences=[{id:'one',staff:'teacher',periods:'1-3'}];
    day.lessons=[{id:'math',subject:'Math',className:'2A',teachers:['teacher'],periods:'1-3'},
      {id:'art',subject:'Art',className:'3B',teachers:['peer'],periods:'2'}];
    const review={id:'review2',from:'teacher',demandId:'math_2:teacher',period:2,combine:true,label:'P2 · 2A · Math',
      fromName:'Teacher',toName:'Peer',outcome:'review',reason:'SMC must review both classes in Assign Relief.'};
    const request={...review,id:'review3',period:3,label:'P3 · 2A · Math',demandId:'math_3:teacher',
      venue:'Hall',time:'08:30 to 09:00',combine:false,outcome:'ready',reason:'Ready for review. No request sent.'};
    window.writes=[];
    const ctx={user:{role:'admin'},exchange:{[date]:{proposals:[review,request],requests:[],blocks:[]}},
      status(){},save:async data=>{window.writes.push(data);request.outcome='pending';request.reason='Cover request pending.';}};
    const ui={tools:document.querySelector('main'),render(){return {records:[]};}};
    const state={}, s=schedule(day);
    proposalPanel(ui.tools,ctx,date,{schedule:s,state});
    planner({ui,day,schedule:s,state,rows:display(day,s),assign:value=>window.writes.push(value)});
    window.mountProposal=async()=>{
      const {mount}=await import('./suite-roster.js');
      history.replaceState(null,'','?date='+date+'&proposal=review2#assignRelief');
      ui.tools.replaceChildren();
      mount(ui.tools,{...ctx,user:{role:'admin',email:'admin@gsps.edu.sg'},data:{days:{[date]:day}}});
    };
    window.cover=()=>{
      ui.tools.replaceChildren();
      lessonCover({ui,ctx,date,state:{},render:window.cover});
    };
    window.stale=()=>{
      ui.tools.replaceChildren();
      const clean={};
      review.demandId='missing';
      history.replaceState(null,'','?date='+date+'&proposal=review2#assignRelief');
      proposalPanel(ui.tools,ctx,date,{schedule:s,state:clean});
      return clean;
    };
  },date);
}

test('an SMC proposal link selects the exact lesson and never combines on navigation',async({page})=>{
  await open(page);
  await expect(page.getByRole('heading',{name:'Assign Teacher · P2'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Combine peer for P2'})).toBeVisible();
  await expect(page).not.toHaveURL(/proposal=/);
  expect(await page.evaluate(()=>window.stale())).toEqual({});
  await expect(page.getByRole('alert')).toContainText('no longer matches');
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});

test('a cover request requires a second decision and a combination never offers Send',async({page})=>{
  await open(page);
  await page.evaluate(()=>window.cover());
  const review=page.getByRole('button',{name:'Review request for P3'});
  await expect(page.getByRole('button',{name:'Review request for P2'})).toHaveCount(0);
  await expect(page.getByRole('link',{name:'Assign Relief · P2'})).toHaveAttribute('href',/proposal=review2#assignRelief$/);
  await expect(page.getByText(/P2 · 2A · Math · Venue not recorded · Time not recorded · Combine/)).toBeVisible();
  await review.click();
  await expect(page.locator('dialog[open]')).toContainText('P3 · 2A · Math · Hall · 08:30 to 09:00 · Cover by Peer');
  await page.getByRole('button',{name:'Cancel'}).click();
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
  await review.click();
  await page.getByRole('button',{name:'Send request'}).click();
  await expect(page.getByText('Cover request pending.')).toBeVisible();
  expect(await page.evaluate(()=>window.writes)).toEqual([{lessonAction:{date,id:'review3',action:'requestProposal'}}]);
});

test('duty sees the reported colleague class and a change warning before confirming',async({page})=>{
  await open(page);
  await page.evaluate(async date=>{
    const {absenceCalendar}=await import('./suite-absence-calendar.js');
    const {emptyDay}=await import('./suite-roster-policy.js');
    const day=emptyDay(date);
    day.staff=['teacher','peer'].map(id=>({id,name:id,available:'0-16',group:'EO',quota:'4'}));
    day.lessons=[{id:'math',subject:'Math',className:'2A',teachers:['teacher'],periods:'2-3'},
      {id:'art',subject:'Art',className:'4C',teachers:['peer'],periods:'2'}];
    const email='teacher@gsps.edu.sg';
    const row={id:'report',date,email,periods:[2,3],by:email,at:'2099-01-04T12:00:00Z',
      plan:[{period:2,lessonId:'math',staffId:'peer',combine:true,combineDetails:['art','Art','3B','','']},
        {period:3,lessonId:'math',staffId:'peer'}]};
    const ctx={user:{role:'admin',email:'admin@gsps.edu.sg'},data:{days:{[date]:day},absenceCalendar:[row]},
      absenceContacts:[{id:'teacher',email,name:'teacher'}],periodStarts:{2:'08:00',3:'08:30'},
      status(){},save:async data=>window.writes.push(data)};
    const ui={tools:document.querySelector('main')};
    ui.tools.replaceChildren();
    absenceCalendar(ctx,ui,date,()=>{},'Absences',date);
  },date);
  await page.locator('summary[aria-label^="Actions for"]').click();
  await page.getByRole('button',{name:'Review timetable relief'}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('Art · 3B');
  await expect(dialog).toContainText('The colleague’s lesson changed');
  await expect(dialog).toContainText('P3 · Proposed cover by peer');
  await expect(dialog).toContainText('SMC must decide each combination');
  await dialog.getByRole('button',{name:'Cancel'}).click();
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});

test('fresh Assign Relief navigation opens the proposed period in the mounted roster',async({page})=>{
  await open(page);
  await page.evaluate(()=>window.mountProposal());
  await expect(page.getByRole('heading',{name:'Assign Teacher · P2'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Combine peer for P2'})).toBeVisible();
  await expect(page).not.toHaveURL(/proposal=/);
  expect(await page.evaluate(()=>window.writes)).toEqual([]);
});
