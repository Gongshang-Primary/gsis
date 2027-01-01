import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { openingFixture, date, admin } from './roster-opening-fixture.mjs';

const root='https://opening.test/v2/roster/',next='2099-01-06';
const click=(page,name)=>page.getByRole('button',{name,exact:true}).click();

async function open(page,{rows,patch,tab='openingBalances',selected=date,loseReceipt=false}={}) {
  const school=openingFixture(rows,patch);
  const errors=[],saves=[];
  page.on('close',school.close);
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{delete window.WebSocket;});
  await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if (!url.href.startsWith(root)) return route.abort();
    const name=url.pathname.slice('/v2/roster/'.length) || 'roster.html';
    if (/^[\w.-]+\.(js|css|svg|html)$/.test(name))
      return route.fulfill({path:fileURLToPath(new URL('../public/'+name,import.meta.url))});
    if (!['api/state','api/save','api/opening-history'].includes(name)) {
      errors.push('Unexpected operation '+name);
      return route.abort();
    }
    try {
      const body=request.method()==='POST' ? request.postDataJSON() : undefined;
      const result=school.request(admin,name.slice(4),body);
      if (name==='api/save') {
        saves.push(body);
        if (loseReceipt && saves.length===1) delete result.openingReceipt;
      }
      return route.fulfill({json:result});
    } catch(error) {
      return route.fulfill({status:error.status || 400,json:{error:error.message}});
    }
  });
  await page.goto(root+'?date='+selected+'#'+tab);
  return {saves,errors,history:target=>school.command(admin,'opening-history',{date:target})};
}

test('A lost receipt retries the same mixed source review once, with date specific private history',async({page})=>{
  await page.setViewportSize({width:360,height:790});
  const {saves,errors,history}=await open(page,{loseReceipt:true});
  await click(page,'Paste balances');
  const dialog=page.getByRole('dialog');
  const proposal={ok:true,data:{proposed:true,archive:{id:'Archive991',readOnly:true,throughDate:'2099-01-04'},
    rows:[{staffId:'A',name:'Staff A',year:'2099',asOfDate:'2099-01-04',cumulativeDone:0,cumulativeQuota:4}]}};
  await page.getByLabel(/Open a CSV/).setInputFiles({name:'source.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(proposal))});
  await click(page,'Apply to draft');
  await page.getByLabel('Staff A · Annual R quota').fill('6');
  await click(page,'Save opening balances');
  await expect(dialog).toContainText('Classic archive proposal');
  await expect(dialog).toContainText('Manual entry');
  await dialog.getByLabel('Reason for this change').fill('Corrected quota');
  await click(page,'Save changes');
  await expect(dialog).toContainText('Opening receipt unavailable');
  await expect(dialog.getByLabel('Reason for this change')).not.toBeEditable();
  await click(page,'Retry same review');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('main')).toContainText('Opening save verified at revision 1');
  await expect(page.getByLabel('Staff A · Annual R given')).toHaveValue('0');
  await expect(page.getByLabel('Staff A · Weekly R left')).toHaveValue('5');
  expect(saves).toHaveLength(2);
  expect(saves[0]).toEqual(saves[1]);
  expect(history(date).items).toHaveLength(1);
  await click(page,'Opening history');
  await dialog.getByText(/Revision 1/).click();
  await expect(dialog).toContainText(admin.email);
  await expect(dialog).toContainText('Corrected quota');
  await expect(dialog).toContainText('Through 2099-01-04');
  await expect(dialog.getByText(/A · Annual R given/)).toContainText('Archive991');
  await expect(dialog.getByText(/A · Annual R quota/)).toContainText('Manual entry');
  expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1)).toBe(true);
  await click(page,'Close');
  await page.getByLabel('Roster date').fill(next);
  await click(page,'Opening history');
  await expect(dialog).toContainText('No saved reviews for this date.');
  await expect(dialog).not.toContainText('Archive991');
  expect(errors).toEqual([]);
});

test('The staff editor keeps an annual correction pending until the administrator confirms a reason',async({page})=>{
  const {saves,errors,history}=await open(page,{tab:'Staff',patch:{given:'2',entitlement:'5'}});
  await page.getByRole('row').filter({hasText:'Staff A'}).getByRole('button',{name:'Edit'}).click();
  await page.getByRole('spinbutton',{name:'Annual R given before today',exact:true}).fill('1');
  await click(page,'Save changes');
  const review=page.getByRole('dialog',{name:/Review annual corrections/});
  await expect(review).toContainText('2 → 1');
  await click(review,'Cancel');
  await expect(page.getByRole('dialog')).toContainText('Review cancelled');
  expect(saves).toEqual([]);
  await click(page,'Save changes');
  await review.getByLabel('Reason for this change').fill('Reviewed prior date');
  await click(review,'Confirm corrections');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(history(date).items[0]).toMatchObject({source:'staff',reason:'Reviewed prior date',
    edits:[{id:'A',field:'given',before:'2',after:'1'}]});
  expect(errors).toEqual([]);
});

test('Duplicate period evidence blocks both annual and weekly carry forward in Copy day',async({page})=>{
  const row={coverStaffId:'A',cover:'Staff A',period:2};
  const {saves,errors}=await open(page,{tab:'Relief',selected:next,patch:{given:'2',entitlement:'5'},
    rows:[{...row,id:'one'},{...row,id:'two'}]});
  await click(page,'Copy day');
  const dialog=page.getByRole('dialog');
  await expect(dialog).toContainText('Carry forward is unavailable');
  await expect(dialog.getByLabel('Carry annual R given and entitlement')).toBeDisabled();
  await expect(dialog.getByLabel('Carry remaining weekly R')).toBeDisabled();
  await click(dialog,'Cancel');
  expect(saves).toEqual([]);
  expect(errors).toEqual([]);
});
