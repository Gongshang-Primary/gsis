import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';

async function open(page,options={}) {
  await page.route('**/*',route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://recess.test') return route.abort();
    if (pathname==='/') return route.fulfill({contentType:'text/html',body:
      '<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/base.css">'+
      '<link rel="stylesheet" href="/roster-classic.css"><main><div></div></main>'});
    if (!/^\/[\w.-]+\.(js|css)$/.test(pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://recess.test/');
  await page.evaluate(async ({clash=false,start=4,length=1,forms=false,split=false})=>{
    const {sharedStapler}=await import('/roster-stapler.js');
    const {placeRecess}=await import('/stapler-board.js');
    const date='2099-01-05',user={role:'admin',email:'fixture@example.org'};
    const rows=[{id:'music',periods:forms || length===1?'2':'6',subject:'Music',className:'P4A / 4B · Blue',
      teachers:['one','two'],venue:'Hall',suspended:false}];
    if (clash) rows.push({id:'art',periods:'3',subject:'Art',teachers:['two'],className:'6A',venue:'Lab',suspended:false});
    if (split) rows[0].periods='4';
    const lessons=placeRecess(rows,forms ? ['4A','Orchid','4 Dance','4B'] : ['4A','4B'],start,start+length-1);
    const state={date,canApply:true,canEdit:true,canConfirm:true,revision:1,version:1,initialised:true,
      requests:[],sponsors:[],history:[],emptyClasses:['4A','4B'],lessons,startLessons:lessons,operational:rows,
      staff:[{id:'one',name:'One'},{id:'two',name:'Two'}]};
    if (split) Object.assign(state,{starts:['07:00','07:30','08:00','08:15','08:30'],
      ends:['07:30','08:00','08:15','08:30','09:00'],endOfDayMinutes:540});
    if (forms) Object.assign(state,{emptyClasses:['4A','Orchid','4B'],customClasses:['4 Dance'],
      formLevels:[{name:'4A',level:4},{name:'Orchid',level:4},{name:'4B',level:5}]});
    const ctx={user,status(){},stapler:async ({action})=>{
      const lock={owner:user.email,expiresAt:Date.now()+120000};
      if (action==='acquire') return {...state,token:'synthetic',lock};
      if (action==='renew') return {...state,lock};
      return state;
    }};
    sharedStapler({tools:document.querySelector('main div')},ctx,date,()=>{});
  },options);
  const button=name=>page.getByRole('button',{name,exact:true});
  const cell=name=>page.getByRole('cell',{name,exact:true});
  const pit=page.locator('.stapler-bin');
  await button('Start editing').click();
  await expect(button('Undo')).toBeDisabled();
  return {button,cell,pit};
}

for (const action of ['click','drag','keyboard','dialog']) for (const clash of [false,true]) {
  test('Recess '+action+(clash?' rejects the second teacher’s clash':' preserves the shared lesson'),async ({page})=>{
    const {button,cell,pit}=await open(page,{clash});
    const marker=cell('4A P4').getByRole('button',{name:'Recess'});
    if (action==='drag') await marker.dragTo(cell('4A P2'));
    if (action==='click') {
      await marker.click();
      await cell('4A P2').getByRole('button',{name:/Music/}).click();
    }
    if (action==='keyboard') {
      await marker.click();
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
      await expect(cell('4A P2')).toBeFocused();
      await page.keyboard.press('Enter');
    }
    if (action==='dialog') {
      await button('Manage recess').click();
      await button('4A · P4').click();
      await page.getByLabel('Start at').selectOption('2');
      await button('Move recess').click();
    }
    if (clash) {
      const message=action==='dialog' ? page.getByRole('dialog').getByRole('alert') :
        page.locator('.stapler-selection > [role=status]');
      await expect(message).toContainText(/teacher.*P3/);
      if (action==='dialog') await button('Cancel').click();
      await expect(button('Undo')).toBeDisabled();
      await expect(marker).toBeVisible();
      await expect(cell('Two P3')).toContainText('Art');
    } else {
      await expect(button('Undo')).toBeEnabled();
      await expect(cell('4A P2')).toContainText('Recess');
    }
    const period=clash?' P2':' P3';
    for (const name of ['4A','4B','One','Two']) {
      await expect(cell(name+period).getByRole('button',{name:/Music.*Blue.*Hall/})).toBeVisible();
    }
    await expect(cell('4B P4')).toContainText('Recess');
    await expect(pit).toContainText('Card Pit (0)');
  });
}

for (const start of [4,15]) test('Recess last tile drop on P'+(start+1)+' has no undo record',async ({page})=>{
  const {button,cell}=await open(page,{start,length:2});
  const tile=cell('4A P'+(start+1));
  await tile.getByRole('button',{name:'Recess'}).dragTo(tile,{targetPosition:{x:5,y:5}});
  await expect(button('Undo')).toBeDisabled();
  await expect(tile).toContainText('Recess');
  await expect(cell('4A P'+start)).toContainText('Recess');
  await expect(cell('4A P6')).toContainText('Music');
  await expect(page.locator('.stapler-selection > [role=status]')).toContainText('Drag a card');
});

test('Recess level movement identifies every affected class before it parks a lesson',async ({page})=>{
  const {button,cell,pit}=await open(page,{clash:true});
  await page.getByLabel('Recess movement').selectOption('level');
  const attempt=async ()=>{
    await cell('4A P4').getByRole('button').click();
    await cell('4B P2').getByRole('button').click();
  };
  await attempt();
  const review=page.getByRole('dialog',{name:'Review recess change'});
  await expect(review).toContainText('1 lesson card will leave');
  await expect(review).toContainText('2 classes · 4A, 4B');
  await expect(review.getByRole('listitem')).toContainText('One, Two');
  await expect(review.getByRole('listitem')).toContainText('P2 · P4A / 4B · Blue · Music · Hall');
  await review.getByRole('button',{name:'Cancel'}).click();
  await expect(button('Undo')).toBeDisabled();
  await expect(cell('4B P2')).toContainText('Music');
  await attempt();
  await review.getByRole('button',{name:'Move to Card Pit'}).click();
  await expect(pit).toContainText('Card Pit (1)');
  await expect(pit).toContainText('Music');
  await expect(cell('Two P3')).toContainText('Art');
  for (const name of ['4A','4B']) await expect(cell(name+' P2')).toContainText('Recess');
  await button('Undo').click();
  await expect(cell('4A P2')).toContainText('Music');
  await expect(pit).toContainText('Card Pit (0)');
});

for (const method of ['click','drag','keyboard','dialog']) test('Parked half hour at the final bell via '+method,async({page})=>{
  const {button,cell,pit}=await open(page,{split:true,start:2,length:2});
  await cell('4A P2').getByRole('button').click();
  await button('Send to Pit').click();
  const parked=pit.getByRole('button',{name:/Recess · 4A · P2,3/});
  const destination=cell('4A P4');
  if (method==='drag') await parked.dragTo(destination);
  if (method==='click') {
    await parked.click();
    await destination.getByRole('button',{name:/Music/}).click();
  }
  if (method==='keyboard') {
    await parked.press('Enter');
    await destination.press('Enter');
  }
  if (method==='dialog') {
    await button('Manage recess').click();
    await button('4A · Card Pit · P2,3').click();
    await page.getByLabel('Start at').selectOption('4');
    await button('Place recess').click();
  }
  const review=page.getByRole('dialog',{name:'Review recess change'});
  await expect(review).toContainText('Music');
  await expect(review).toContainText('08:30 to 09:00');
  await review.getByRole('button',{name:'Move to Card Pit'}).click();
  await expect(destination).toContainText('Recess');
  await expect(pit).toContainText('Music');
  await expect(cell('4B P2')).toContainText('Recess');
  await button('Undo').click();
  await expect(parked).toBeVisible();
  await expect(destination).toContainText('Music');
  await button('Redo').click();
  await button('Manage recess').click();
  await button('Reset recesses').click();
  for (const p of [2,3]) await expect(cell('4A P'+p)).toContainText('Recess');
  await expect(pit).toContainText('Music');
});

test('A parked recess can be placed from the Pit or reset after a class suspension',async ({page})=>{
  const {button,cell,pit}=await open(page,{length:2});
  await cell('4A P5').getByRole('button').click();
  await button('Send to Pit').click();
  const parked=pit.getByRole('button',{name:/Recess · 4A · P4,5/});
  await expect(parked).toBeVisible();
  await parked.click();
  await cell('4A P3').click();
  await expect(cell('4A P3')).toContainText('Recess');
  await expect(cell('4A P4')).toContainText('Recess');
  await expect(pit).toContainText('Card Pit (0)');
  await button('Suspend teacher or class').click();
  const d=page.getByRole('dialog',{name:'Suspend teacher or class'});
  await d.getByLabel('Target').selectOption('class');
  await d.getByLabel('Name').selectOption('4A');
  await d.getByLabel('From period').selectOption('3');
  await d.getByLabel('Through period').selectOption('3');
  await d.getByLabel('Reason').fill('Assembly');
  await d.getByRole('button',{name:'Suspend in draft'}).click();
  await expect(pit).toContainText('Recess · 4A · P3,4');
  await expect(cell('4A P3')).toContainText('Assembly');
  await expect(cell('4A P4')).not.toContainText('Recess');
  await button('Manage recess').click();
  await expect(button('4A · Card Pit · P3,4')).toBeVisible();
  await button('Reset recesses').click();
  await expect(cell('4A P3')).toContainText('Assembly');
  for (const p of [4,5]) await expect(cell('4A P'+p)).toContainText('Recess');
  await expect(pit).toContainText('Card Pit (0)');
});

test('Picking up the second tile anchors a two period recess at the chosen cell for the level',async ({page})=>{
  const {button,cell,pit}=await open(page,{length:2});
  await page.getByLabel('Recess movement').selectOption('level');
  await page.getByLabel('Find a class').fill('4A');
  await cell('4A P5').getByRole('button').dragTo(cell('4A P6'));
  const preview=page.getByRole('dialog',{name:'Review recess change'});
  await expect(preview).toContainText('2 classes · 4A, 4B');
  await expect(preview).toContainText(/P4,5 \(\d\d:\d\d to \d\d:\d\d\) to P5,6/);
  await expect(preview).toContainText('No lesson cards');
  await preview.getByRole('button',{name:'Cancel'}).click();
  await expect(button('Undo')).toBeDisabled();
  await expect(cell('4A P6')).toContainText('Music');
  await cell('4A P5').getByRole('button').dragTo(cell('4A P6'));
  await preview.getByRole('button',{name:'Move level together'}).click();
  await page.getByLabel('Find a class').clear();
  for (const name of ['4A','4B']) {
    await expect(cell(name+' P4')).toContainText('Music');
    for (const p of [5,6]) await expect(cell(name+' P'+p)).toContainText('Recess');
    await expect(cell(name+' P7')).not.toContainText('Recess');
  }
  await expect(pit).toContainText('Card Pit (0)');
  await button('Undo').click();
  await expect(cell('4A P6')).toContainText('Music');
  await expect(button('Undo')).toBeDisabled();
});

test('The recess dialog distinguishes park, place, remove, and reintroducing a break over shared teaching',async ({page})=>{
  const {button,cell,pit}=await open(page);
  await button('Manage recess').click();
  await button('4A · P4').click();
  await button('Send recess to Pit').click();
  await expect(pit).toContainText('Recess · 4A · P4');
  await button('Manage recess').click();
  await button('4A · Card Pit · P4').click();
  await page.getByLabel('Start at').selectOption('2');
  await button('Place recess').click();
  const review=page.getByRole('dialog',{name:'Review recess change'});
  await expect(review.getByRole('listitem')).toContainText('P2 · P4A / 4B · Blue · Music · Hall');
  await review.getByRole('button',{name:'Cancel'}).click();
  await expect(cell('4A P2')).toContainText('Music');
  await expect(pit).toContainText('Recess · 4A · P4');
  await button('Manage recess').click();
  await button('4A · Card Pit · P4').click();
  await button('Remove recess').click();
  await expect(pit).toContainText('Card Pit (0)');
  await button('Manage recess').click();
  const manage=page.getByRole('dialog',{name:'Manage recess'});
  await manage.getByRole('checkbox',{name:'4A'}).check();
  await manage.getByLabel('From period').selectOption('2');
  await button('Add recess').click();
  await expect(review.getByRole('listitem')).toContainText('P2 · P4A / 4B · Blue · Music · Hall');
  await review.getByRole('button',{name:'Move to Card Pit'}).click();
  await expect(pit).toContainText('Music');
  await expect(cell('4A P2')).toContainText('Recess');
  await expect(cell('4B P2')).not.toContainText('Music');
});

test('A collapsed toolbar stays closed when a teacher drags a shared lesson on the compact grid',async ({page})=>{
  await page.setViewportSize({width:640,height:900});
  const {button,cell}=await open(page);
  const options=page.locator('.stapler-selection > details');
  if (await options.evaluate(el=>el.open)) await options.locator('summary').first().click();
  const edits=page.locator('.stapler-edit-tools > details');
  await expect(edits).toHaveJSProperty('open',false);
  await expect(options).toHaveJSProperty('open',false);
  await cell('One P2').getByRole('button',{name:/Music/}).dragTo(cell('One P1'));
  await expect(edits).toHaveJSProperty('open',false);
  await expect(options).toBeVisible();
  for (const name of ['One','Two','4A','4B']) await expect(cell(name+' P1')).toContainText('Music');
  await button('Undo').click();
  await expect(cell('One P2')).toContainText('Music');
  await expect(button('Undo')).toBeDisabled();
});

test('Cancelling a native drag keeps the previous choice, grid and undo history intact',async({page})=>{
  await page.setViewportSize({width:1250,height:940});
  const {button,cell}=await open(page,{clash:true});
  const source=cell('One P2').getByRole('button',{name:/Music/});
  const original=cell('Two P3').getByRole('button',{name:/Art/});
  await original.click();
  await expect(original).toHaveAttribute('aria-pressed','true');
  await source.scrollIntoViewIfNeeded();
  await page.evaluate(()=>{
    window.dragEvents=[];
    for (const name of ['dragstart','dragend','drop'])
      document.addEventListener(name,()=>window.dragEvents.push(name),true);
  });
  const {x,y,width,height}=await source.boundingBox();
  const target=await cell('One P1').boundingBox();
  await page.mouse.move(x+width/2,y+height/2);
  await page.mouse.down();
  await page.mouse.move(target.x+target.width/2,target.y+target.height/2,{steps:12});
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(()=>page.evaluate(()=>window.dragEvents)).toEqual(['dragstart','dragend']);
  await expect(original).toHaveAttribute('aria-pressed','true');
  await expect(source).toHaveAttribute('aria-pressed','false');
  await expect(button('Undo')).toBeDisabled();
  await expect(cell('One P1')).not.toContainText('Music');
  await expect(page.locator('.drop-here')).toHaveCount(0);
  await button('Cancel move').click();
  await expect(button('Cancel move')).toBeHidden();
});

for (const action of ['click','drag','keyboard','dialog']) {
  test('Stored form levels include Orchid and exclude 4 Dance and a different level via '+action,async({page})=>{
    await page.setViewportSize({width:1600,height:1000});
    const {button,cell}=await open(page,{forms:true,length:2});
    await page.getByLabel('Find a class').fill('4A');
    if (action==='dialog') {
      await button('Manage recess').click();
      await button('4A · P4,5').click();
      const edit=page.getByRole('dialog',{name:'Move recess'});
      await edit.getByLabel('Move',{exact:true}).selectOption('level');
      await edit.getByLabel('Start at').selectOption('6');
      await button('Move recess').click();
    } else {
      await page.getByLabel('Recess movement').selectOption('level');
      const source=cell('4A P4').getByRole('button');
      if (action==='drag') await source.dragTo(cell('4A P6'));
      else {
        await source.click();
        if (action==='click') await cell('4A P6').click();
        else {
          for (let i=0;i<2;i++) await page.keyboard.press('ArrowRight');
          await expect(cell('4A P6')).toBeFocused();
          await page.keyboard.press('Enter');
        }
      }
    }
    const preview=page.getByRole('dialog',{name:'Review recess change'});
    await expect(preview).toContainText('2 classes · 4A, Orchid');
    await expect(preview).not.toContainText(/4 Dance|4B/);
    await preview.getByRole('button',{name:'Move level together'}).click();
    await page.getByLabel('Find a class').clear();
    for (const name of ['4A','Orchid']) {
      await expect(cell(name+' P4')).not.toContainText('Recess');
      for (const period of [6,7]) await expect(cell(name+' P'+period)).toContainText('Recess');
    }
    for (const name of ['4 Dance','4B']) {
      await expect(cell(name+' P6')).not.toContainText('Recess');
      for (const period of [4,5]) await expect(cell(name+' P'+period)).toContainText('Recess');
    }
    await button('Undo').click();
    await expect(cell('Orchid P4')).toContainText('Recess');
  });
}

test('Stored form levels leave an independent custom class break editable',async({page})=>{
  const {button,cell}=await open(page,{forms:true});
  await button('Manage recess').click();
  await button('4 Dance · P4').click();
  const dialog=page.getByRole('dialog',{name:'Move recess'});
  await expect(dialog.getByLabel('Move',{exact:true})).toHaveCount(0);
  await expect(dialog).toContainText('Move only this class');
  await dialog.getByLabel('Start at').selectOption('6');
  await button('Move recess').click();
  await expect(cell('4 Dance P6')).toContainText('Recess');
  await expect(cell('4A P4')).toContainText('Recess');
  await expect(cell('Orchid P4')).toContainText('Recess');
});
