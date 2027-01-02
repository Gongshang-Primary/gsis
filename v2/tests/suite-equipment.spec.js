import { test, expect } from '@playwright/test';

test('LORD book, collect and partial return. OVERLORD inspects activity, reconciles and exports records.', async ({
  page,
  baseURL,
}) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('https://**/*', (route) => route.abort());
  const cart = 'Tablet cart ' + Date.now();
  const btn = (name, locator = page) => locator.getByRole('button', { name, exact: true });
  const click = async (name, locator = page) => btn(name, locator).click();
  const field = (name) => page.getByLabel(name, { exact: true });
  const dialog = page.getByRole('dialog');
  const logo = page.locator('.school-wordmark');
  await page.goto('/v2/overlord/');
  await expect(page.locator('.topbar h1')).toHaveText('OVERLORD');
  await click('Inventory');
  await click('Add asset');
  await field('Asset name').fill(cart + ' A');
  await field('Cart name (optional)').fill(cart);
  await field('Quantity').fill('10');
  await field('Turnaround periods').fill('1');
  await field('Collection point').fill('Store');
  await click('Save changes', dialog);
  await expect(dialog).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/v2/lord/');
  await expect(page.locator('.app-header h1')).toHaveText('LORD');
  await expect(logo).toHaveJSProperty('complete', true);
  expect(await logo.evaluate((node) => node.naturalWidth)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await click('Book Devices Reserve a cart for a class or student group');
  await click(cart + ' · 08:00');
  await click(cart + ' · 09:00');
  await expect(field('End')).toHaveValue('09:30');
  await field('Number of devices').fill('5');
  await field('Class / TG or activity (public)').fill('3A');
  await field('Subject (public)').fill('English');
  await field('Notes').fill('Sample notes');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await click('Confirm booking');
  const mine = page.locator('.loan-record').filter({ hasText: cart });
  await expect(mine).toContainText('Booked');
  await expect(mine).toContainText('Email not sent');
  await expect(mine).toContainText('WhatsApp skipped');
  await click('View original receipt', mine);
  await expect(dialog).toContainText('Requested quantity: 5');
  await expect(dialog).toContainText('Sample notes');
  await click('Close', dialog);
  const ref = (await mine.innerText()).match(/Loan [A-F0-9]{8}/)[0];
  await expect(mine).toContainText('3A · English');
  await click('Home');
  await click('Collect Devices Declare collection against an existing booking');
  await click('Collect', mine);
  await click('Collect', dialog);
  await expect(dialog).toHaveCount(0);
  await click('Home');
  await click('Return Devices Complete a device return declaration');
  await click('Return', mine);
  await dialog.getByRole('spinbutton').fill('2');
  await expect(dialog).toContainText('Quantity mismatch');
  await dialog.getByLabel('Describe the issue or missing items').fill('Three devices remain in class.');
  await dialog.getByLabel(/correct trolley in the same orientation/).check();
  await click('Return', dialog);
  await expect(mine).toContainText('× 3');
  await click('Home');
  await click('Book Devices Reserve a cart for a class or student group');
  await expect(btn(cart + ' · 09:00')).toBeDisabled();
  await click(cart + ' · 09:30');
  await click(cart + ' · 09:30');
  const reason = field('Administrator reason for shortening the turnaround buffer');
  await expect(reason).toBeVisible();
  expect(await reason.evaluate(node => node.required && !node.checkValidity())).toBe(true);
  await reason.fill('Teacher confirms the trolley is ready.');
  expect(await reason.evaluate(node => node.checkValidity())).toBe(true);
  await expect(btn(cart + ' · 10:00')).toBeEnabled();
  await page.goto('/v2/overlord/');
  await expect(page.locator('.metric-grid')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1400, height: 810 });
  await page
    .locator('.movement.booking')
    .and(page.getByRole('button', { name: new RegExp(ref) }))
    .click();
  await expect(page.locator('.detail-panel')).toContainText(ref);
  await expect(page.locator('.detail-panel')).toContainText(cart);
  await expect(page.locator('.detail-panel')).toContainText('Sample notes');
  const details = page.locator('.detail-panel');
  const inspect = details.getByRole('combobox', { name: 'Inspect any booking' });
  const selectedId = await inspect.inputValue();
  expect(selectedId).toBeTruthy();
  await inspect.selectOption('');
  await expect(details.locator('.empty-state')).toHaveText('Nothing selected.');
  await expect(details.locator('dl, button')).toHaveCount(0);
  await expect(details).not.toContainText('Sample notes');
  await inspect.selectOption(selectedId);
  await expect(details.locator('dl')).toContainText('Sample notes');
  await click('Return', page.locator('.detail-panel'));
  await dialog.getByLabel(/correct trolley in the same orientation/).check();
  await click('Return', dialog);
  await expect(page.locator('.movement.returned')).not.toHaveCount(0);
  await click('Activity');
  await expect(page.locator('.sheet-grid')).toContainText(cart);
  await click('REIGN');
  await expect(btn('Export to Google Drive')).toBeDisabled();
  await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(3);
  const download = page.waitForEvent('download');
  await click('Download Archive');
  const file = await download;
  const chunks = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk);
  const exported = JSON.parse(Buffer.concat(chunks).toString());
  expect(exported.sheets.Bookings.rows.find((row) => row.includes(cart))).toContain('Returned');
  expect(exported.sheets['Session Trolleys'].rows.find((row) => row.includes(cart + ' A')).slice(-2)).toEqual(
    [5, 5],
  );
  expect(exported.provenance.archivedByEmail).toBe('admin@gsps.edu.sg');
  expect(exported.access).toBeUndefined();
  await click('Users');
  await expect(page.getByText('second@gsps.edu.sg', { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('The dashboard waits for its stylesheet on a narrow phone', async ({ page, baseURL }) => {
  test.skip(!baseURL?.startsWith('http://127.0.0.1:'), 'Local worker only');
  await page.setViewportSize({ width: 360, height: 780 });
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  await page.route('**/suite-equipment.css', async (route) => {
    await hold;
    await route.continue();
  });
  await page.goto('/v2/overlord/', { waitUntil: 'domcontentloaded' });
  const metrics = page.locator('.metric-grid');
  try {
    await expect(metrics).toBeAttached();
    await expect(metrics).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    release();
  }
  await expect(metrics).toBeVisible();
  for (const family of ['Arial', 'DejaVu Sans', 'DejaVu Sans Mono', 'Times New Roman']) {
    const style = await page.addStyleTag({ content: 'body * {font-family:"' + family + '" !important}' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await style.evaluate((node) => node.remove());
  }
  await page.setViewportSize({width:320,height:740});
  await page.evaluate(()=>{
    const nodes=Array.from(document.querySelectorAll('.topbar *, .metric-grid *, .panel-heading *'));
    const sizes=nodes.map(n=>parseFloat(getComputedStyle(n).fontSize));
    nodes.forEach((n,i)=>{n.style.fontSize=2*sizes[i]+'px'});
  });
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(await page.locator('.metric-card,.panel-heading').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth+1))).toBe(true);
});

test('Singapore clock, period editing and private collection previews on both grids', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 804 });
  await page.clock.install({ time: new Date('2027-01-08T01:00:00Z') });
  const email = 'admin@gsps.edu.sg';
  const asset = {id:'trolley', name:'Group', cart:'Cart', enabled:true, capacity:14, buffer:30, deviceType:'Samsung Tablet'};
  const base = {
    name:'Cart', date:'2027-01-08', owner:email, requested:5, className:'Test group', subject:'Math',
    items:[{...asset, out:0, returned:0}],
  };
  const booking = {...base, id:'00000001', status:'Booked', from:'09:30', to:'10:30'};
  const loan = {...base, id:'00000002', status:'Collected', from:'07:00', to:'08:00', collectedAt:'2027-01-08T07:00:00+08:00'};
  const data = { items:[asset], bookings:[booking, loan], events:[],
    jobs:['first','second','../bad'].map(fileId=>({type:'photo',booking:loan.id,status:'done',fileId,filename:fileId + '.jpg'})) };
  const state = { user:{email,role:'admin'}, revision:1, data };
  await page.route('**/api/state', route=>route.fulfill({json:state}));
  await page.route('https://drive.google.com/**', route=>route.fulfill({contentType:'text/html',body:'Private preview'}));
  let edit;
  await page.route('**/api/save', route=>{
    edit = route.request().postDataJSON().data;
    booking.subject = edit.subject;
    state.revision++;
    return route.fulfill({json:state});
  });
  const clock = async () => {
    const line = page.locator('.equipment-now');
    await expect(line).toBeVisible();
    const x = () => line.evaluate(n=>n.getBoundingClientRect().left);
    const before = await x();
    await page.clock.fastForward(5 * 60000);
    expect(await x()).toBeGreaterThan(before + 6);
  };
  await page.goto('/v2/lord/');
  await page.getByRole('button',{name:'Book Devices Reserve a cart for a class or student group',exact:true}).click();
  await expect(page.locator('.resource-name small')).toHaveText('Samsung Tablet');
  await clock();
  await page.getByLabel('Date',{exact:true}).fill('2027-01-09');
  await expect(page.locator('.equipment-now')).toBeHidden();
  await page.goto('/v2/overlord/');
  await clock();
  await page.locator('.movement.booking').filter({hasText:email}).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('Edit booking');
  await expect(dialog.getByLabel('Start',{exact:true})).toHaveValue('09:30');
  await dialog.getByLabel('Subject (public)').fill('Science');
  await dialog.getByRole('button',{name:'Save booking changes'}).click();
  await expect(dialog).toHaveCount(0);
  expect(edit).toMatchObject({action:'editBooking',id:booking.id,subject:'Science',startPeriod:5,endPeriod:6});
  await page.locator('.movement:not(.booking)').first().click();
  await expect(dialog).toContainText('1 of 2');
  await expect(dialog.locator('iframe')).toHaveAttribute('src','https://drive.google.com/file/d/first/preview');
  await dialog.getByText('Next photo').click();
  await expect(dialog.locator('iframe')).toHaveAttribute('src','https://drive.google.com/file/d/second/preview');
  await dialog.getByText('Close',{exact:true}).click();
  state.user.role = 'power';
  await page.reload();
  await page.locator('.movement:not(.booking)').first().click();
  await expect(page.locator('dialog, iframe')).toHaveCount(0);
});

test('Phone users can cross a booking grid with one Tab and skip unavailable slots', async ({page}) => {
  await page.setViewportSize({width:320,height:680});
  await page.clock.install({time:new Date('2027-01-08T01:00:00Z')});
  const email = 'admin@gsps.edu.sg';
  const items = Array.from({length:10}, (_,i)=>({
    id:'c'+i, name:'Tray '+i, cart:'Cart '+i, enabled:true, capacity:14, buffer:30, deviceType:'iPad',
  }));
  const bookings = items.map((item,i)=>({
    id:'0000000'+i, owner:email, name:item.cart, subject:'Science', className:'Class',
    date:'2027-01-08', from:'08:00', to:'08:30', requested:8, status:'Booked', items:[item],
  }));
  const state = {user:{email,role:'admin'},revision:1,data:{items,bookings,events:[]}};
  await page.route('**/api/state', route=>route.fulfill({json:state}));
  await page.goto('/v2/lord/');
  await page.getByRole('button',{name:'Book Devices Reserve a cart for a class or student group',exact:true}).click();
  const slots = page.locator('.timetable-cell');
  const focused = page.locator('.timetable-cell:focus');
  await expect(slots.first()).toBeVisible();
  expect(await slots.evaluateAll(nodes=>nodes.filter(n=>n.tabIndex===0).length)).toBe(1);
  await slots.first().focus();
  await expect(focused).toHaveAccessibleDescription('P0 · iPad');
  const move = async (key, name) => {
    await page.keyboard.press(key);
    await expect(focused).toHaveAccessibleName(name);
    expect(await focused.evaluate(node=>{
      const box=node.getBoundingClientRect(), wrap=node.closest('.resource-timetable-wrap');
      const start=wrap.querySelector('.resource-name').getBoundingClientRect().right;
      return box.left >= start-1 && box.right <= wrap.getBoundingClientRect().right+1;
    })).toBe(true);
  };
  await move('ArrowRight','Cart 0 · 07:30');
  await move('ArrowRight','Cart 0 · 08:30');
  await move('ArrowDown','Cart 1 · 08:30');
  await move('End','Cart 1 · 17:30');
  await move('Home','Cart 1 · 07:00');
  await move('Enter','Cart 1 · 07:00');
  await move('ArrowRight','Cart 1 · 07:30');
  await move('Space','Cart 1 · 07:30');
  await expect(focused).toHaveAttribute('aria-pressed','true');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Equipment',{exact:true})).toBeFocused();
  const largeText = `
    body.lord, body.lord input { font-size:32px !important }
    body.lord .product-lockup h1 { font-size:46px !important }
    body.lord .subtitle { font-size:22px !important }
    body.lord .resource-name, body.lord .slot-time { font-size:26px !important }
    body.lord .resource-name small { font-size:24px !important }
  `;
  const exposed = node=>{
    const box=node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
  };
  // A font change and keyboard navigation can precede the next ResizeObserver delivery.
  await slots.last().evaluate((node,css)=>{
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    node.focus();
    for (let n=0;n<6;n++)
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true}));
  },largeText);
  await expect(focused).toHaveAccessibleName('Cart 3 · 17:30');
  await expect.poll(()=>focused.evaluate(exposed)).toBe(true);
  await slots.last().focus();
  for (let i=8;i>=0;i--) {
    await move('ArrowUp','Cart '+i+' · 17:30');
    await expect.poll(()=>focused.evaluate(exposed)).toBe(true);
  }
  const subject=page.getByLabel('Subject (public)');
  await subject.focus();
  await page.setViewportSize({width:320,height:370});
  await expect.poll(()=>subject.evaluate(exposed)).toBe(true);
  await page.setViewportSize({width:320,height:680});
  await page.goto('/v2/overlord/');
  const bar = page.locator('.movement.booking').first();
  await expect(bar).toBeVisible();
  expect((await bar.boundingBox()).height).toBeGreaterThanOrEqual(32);
  await bar.press('Enter');
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Edit booking');
  await page.keyboard.press('Escape');
  await expect(bar).toBeFocused();
});
