import { test, expect } from '@playwright/test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inlineManual } from '../scripts/build-manual.mjs';

// Controlled content isolates the viewer from school data and product copy.
const modules = [
  {id:'deploy',title:'Deploy',summary:'Plan lessons.',chapters:[
    {id:'ip', title:'Assign teachers', role:'Admin', path:'Settings › Program › PAL',
      intro:'Set up a class.', steps:['Choose the allocation cell.','Check the lesson.'],
      keywords:['concurrent'], tips:['Look for an orange outline.'],
      images:[{src:'./images/test.png',alt:'Test image',caption:'Assignment grid',
        callouts:[{x:8,y:10,width:40,height:30,label:'Inspect the selected cell.'}]}]},
    {id:'access',title:'Review accounts',role:'Admin',intro:'Check access.'},
  ]},
  {id:'roster',title:'Roster',summary:'Manage cover.',chapters:[
    {id:'regular',title:'Daily relief',role:'Duty officer',steps:['Review the allocation.']},
    {id:'safety',title:'Check <unsafe> text',images:[{src:'https://outside.invalid/preview.png',alt:'External'}]},
  ]},
];

async function open(page, suffix='', book=modules, session={enabled:true,email:'example@gsps.edu.sg'}) {
  const images = [];
  const external = [];
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*', async route=>{
    const {origin,pathname} = new URL(route.request().url());
    if (origin !== 'https://manual.test') { external.push(origin); return route.abort(); }
    if (pathname === '/v2/api/session') return route.fulfill(session ? {json:session} : {status:503});
    const name=pathname.slice('/v2/manual/'.length)||'index.html';
    if (name === 'image-set.js' || name.startsWith('images/')) images.push(name);
    if (name === 'image-set.js') return route.fulfill({contentType:'text/javascript',body:'export const installed=["test.png"]'});
    if (name === 'chapters.js') return route.fulfill({contentType:'text/javascript',body:'export const modules='+JSON.stringify(book)});
    if (name === 'images/test.png') return route.fulfill({contentType:'image/png',
      body:await readFile(new URL('../public/roster-logo.png',import.meta.url))});
    if (!['index.html','guide.js','guide.css'].includes(name)) {
      errors.push('Unexpected resource '+name);
      return route.fulfill({status:404});
    }
    const type={html:'text/html',css:'text/css',js:'text/javascript'}[name.split('.').pop()];
    return route.fulfill({contentType:type+'; charset=utf-8',body:await readFile(new URL('../public/manual/'+name,import.meta.url))});
  });
  await page.goto('https://manual.test/v2/manual/'+suffix);
  await expect(page.locator('main h1')).toBeVisible();
  return {errors,external,images};
}

test('Manual links, nested contents and browser history are keyboard accessible',async({page})=>{
  const {errors}=await open(page);
  await page.locator('main').getByRole('link',{name:/Deploy/}).click();
  await expect(page.locator('main h1')).toHaveText('Deploy');
  const contents=page.getByRole('navigation',{name:'Contents'});
  const topic=contents.getByRole('link',{name:'Assign teachers'});
  await topic.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#deploy\/ip$/);
  await expect(topic).toHaveAttribute('aria-current','page');
  await expect(page.locator('main h1')).toHaveText('Assign teachers');
  await expect(page.locator('main')).toContainText('Settings › Program › PAL');
  await page.getByRole('link',{name:/Next.*Review accounts/}).click();
  await expect(page.locator('main h1')).toHaveText('Review accounts');
  await page.goBack();
  await expect(page.locator('main h1')).toHaveText('Assign teachers');
  await page.reload();
  await expect(page.locator('main h1')).toHaveText('Assign teachers');
  expect(errors).toEqual([]);
});

test('Search matches partial terms across steps, roles, paths and keywords with safe rendering',async({page})=>{
  const {errors,external}=await open(page,'#roster/safety');
  await expect(page.locator('main h1')).toHaveText('Check <unsafe> text');
  await expect(page.locator('main unsafe')).toHaveCount(0);
  await expect(page.locator('main img')).toHaveCount(0);
  const search=page.getByRole('searchbox',{name:'Search the manual'});
  await page.keyboard.press('/');
  await expect(search).toBeFocused();
  await search.fill('alloC');
  await expect(page.locator('main mark').first()).toBeVisible();
  await expect(page.locator('main')).toContainText('Daily relief');
  await search.fill('admin pal concu orang');
  await expect(page.locator('main')).not.toContainText('Daily relief');
  await expect(page.locator('main')).toContainText('Assign teachers');
  await search.press('Enter');
  await expect(page.locator('main h1')).toHaveText('Assign teachers');
  await page.goBack();
  await expect(search).toHaveValue('admin pal concu orang');
  await search.fill('zzzzzz');
  await expect(page.locator('main')).toContainText('No matches');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});

test('Phone navigation, image details and annotations work without horizontal page overflow',async({page})=>{
  await page.setViewportSize({width:360,height:720});
  const {errors}=await open(page,'#deploy/ip');
  await page.getByRole('button',{name:'Contents',exact:true}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('link',{name:'Assign teachers'}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('main figcaption')).toContainText('Assignment grid');
  await expect(page.locator('main')).toContainText('Inspect the selected cell.');
  await page.getByRole('button',{name:/Enlarge screenshot/}).click();
  const viewer=page.getByRole('dialog');
  await viewer.getByRole('button',{name:'Actual size'}).click();
  await viewer.getByRole('button',{name:'Hide annotations'}).click();
  await expect(viewer.getByRole('button',{name:'Show annotations'})).toBeVisible();
  await viewer.getByRole('button',{name:'Fit to window'}).click();
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('Manual numbers, navigation and paging fit a small phone at double text size', async ({page})=>{
  await page.setViewportSize({width:320,height:720});
  const {modules:book}=await import('../public/manual/chapters.js');
  await open(page,'',book);
  const oneLine = nodes=>nodes.length>0 && nodes.every(n=>{
    const range=document.createRange();
    range.selectNodeContents(n);
    return range.getClientRects().length===1;
  });
  const numbers=page.locator('.directory .number');
  await expect(numbers.last()).toHaveText('10');
  expect(await numbers.evaluateAll(oneLine)).toBe(true);
  await page.evaluate(()=>{document.documentElement.style.fontSize='32px'});
  expect(await numbers.evaluateAll(oneLine)).toBe(true);
  const brand=await page.locator('.brand').boundingBox();
  const menu=page.getByRole('button',{name:'Contents',exact:true});
  const button=await menu.boundingBox();
  expect(brand.x+brand.width<=button.x || brand.y+brand.height<=button.y).toBe(true);
  await menu.click();
  expect(await page.locator('#drawer .number').evaluateAll(oneLine)).toBe(true);
  await page.keyboard.press('Escape');
  await page.goto('https://manual.test/v2/manual/#lord/book');
  await expect(page.locator('main h1')).toHaveText('Reserve devices for a class');
  const pager=page.getByRole('navigation',{name:'Chapter navigation'});
  const previous=await pager.locator('.previous').boundingBox();
  const next=pager.locator('.next');
  expect((await next.boundingBox()).y).toBeGreaterThanOrEqual(previous.y+previous.height);
  await next.click();
  await expect(page).toHaveURL(/#lord\/amend$/);
  await page.locator('.pager .previous').click();
  await expect(page).toHaveURL(/#lord\/book$/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('Published contents have unique permalinks, valid annotations and readable chapters',async({page})=>{
  const {modules:book}=await import('../public/manual/chapters.js');
  const routes=new Set(), related=[];
  function check(entries,parent='') {
    expect(entries.length).toBeGreaterThan(0);
    for (const item of entries) {
      const key=parent+item.id;
      expect(item.id).toMatch(/^[\w-]+$/);
      expect(item.title.trim().length).toBeGreaterThan(0);
      expect(routes.has(key)).toBe(false);
      routes.add(key);
      related.push(...(item.related||[]));
      if (item.chapters?.length) check(item.chapters,key+'/');
      else expect(item.steps?.length || item.intro?.length).toBeGreaterThan(0);
      for (const image of item.images || []) {
        expect(image.src).toMatch(/^(?:\.\/|\/v2\/manual\/)?images\/[\w.-]+\.(?:webp|jpe?g)$/i);
        expect(image.alt?.length).toBeGreaterThan(0);
        for (const note of image.callouts || []) {
          expect(note.label?.length).toBeGreaterThan(0);
          for (const field of ['x','y']) {
            expect(note[field]).toBeGreaterThanOrEqual(0);
            expect(note[field]).toBeLessThanOrEqual(100);
          }
        }
      }
    }
  }
  check(book);
  for (const key of related) expect(routes.has(key)).toBe(true);
  // The repository carries descriptions and paths. Actual school pictures are private.
  const {errors,external}=await open(page,'',book);
  await expect(page.locator('main .directory a')).toHaveCount(book.length);
  for (const mod of book) {
    const chapter=mod.chapters[0];
    const key=mod.id+'/'+chapter.id;
    await page.evaluate(hash=>{location.hash=hash;},key);
    await expect(page.locator('main h1')).toHaveText(chapter.title);
    await expect(page.locator('#contents [aria-current]')).toHaveAttribute('href','#'+key);
  }
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
});

test('Owner preview opens without network, supports local images and rejects foreign sources',async({page})=>{
  const dir=await mkdtemp(join(tmpdir(),'manual-test-'));
  try {
    const sample=structuredClone(modules.slice(0,1));
    const source=sample[0].chapters[0].images[0];
    source.src='./images/test.webp';
    // This single test pixel is never copied to the product.
    await writeFile(join(dir,'test.webp'),Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA','base64'));
    sample[0].chapters[0].tips.push('</script><script>throw Error("unexpected")</script>');
    const html=await inlineManual(sample,dir);
    expect(html).not.toContain('src="./guide.js"');
    source.src='https://outside.invalid/preview.webp';
    await expect(inlineManual(sample,dir)).rejects.toThrow(/local/);
    const path=join(dir,'manual.html');
    await writeFile(path,html);
    const network=[],errors=[];
    page.on('request',r=>{ if (/^https?:/.test(r.url())) network.push(r.url()); });
    page.on('pageerror',e=>errors.push(e.message));
    await page.context().setOffline(true);
    await page.goto(pathToFileURL(path).href+'#deploy/ip');
    await expect(page.locator('main h1')).toHaveText('Assign teachers');
    await expect(page.locator('main img')).toHaveAttribute('src',/^data:image\/webp;base64,/);
    await expect(page.locator('main')).toContainText('</script>');
    await expect(page.getByRole('link',{name:'GSiS home'})).toHaveCount(0);
    await page.getByRole('searchbox').fill('concurrent');
    await expect(page.locator('main h1')).toHaveText('1 result');
    expect(network).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
});

test('Local Worker serves the workspace and online guide including the installed image list',async({page})=>{
  const failures=[];
  page.on('pageerror',e=>failures.push(e.message));
  page.on('response',r=>{
    if (new URL(r.url()).pathname.startsWith('/v2/manual/') && r.status()>=400) failures.push(r.status());
  });
  await page.goto('/v2/');
  const manual=page.getByRole('link',{name:'User manual'});
  await expect(manual).toHaveAttribute('href','/v2/manual/');
  await expect(page.locator('main section a')).toHaveCount(9);
  const response=await page.goto('/v2/manual/');
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toContain('no-store');
  await expect(page.locator('main h1')).toHaveText('User manual');
  await page.getByRole('searchbox').fill('PAL');
  await expect(page.locator('main mark').first()).toBeVisible();
  await page.locator('main .directory a').first().click();
  await expect(page.locator('#contents [aria-current]')).toHaveCount(1);
  for (const term of ['T_i', 'R_{i}', 'Wᵢ', 'SIUE']) {
    await page.getByRole('searchbox').fill(term);
    await expect(page.locator('main .directory a').first()).toHaveAttribute('href','#roster/relief-budget');
    await expect(page.locator('main mark').first()).toBeVisible();
  }
  await page.getByRole('searchbox').fill('Deploy reader');
  await expect(page.locator('main .directory a').first()).toHaveAttribute('href','#deploy/deploy-access');
  await page.getByRole('searchbox').fill('SMC on duty');
  const duty = page.locator('main .directory a[href="#roster/duty-roster"]');
  await expect(duty).toBeVisible();
  await duty.click();
  await expect(page.locator('main h1')).toHaveText('Schedule the duty team');
  await expect(page.locator('main')).toContainText('10 weekdays before closures');
  expect(failures).toEqual([]);
});

test('Anonymous readers can open every chapter and search without requesting the image list or photos', async ({page}) => {
  const {modules:book} = await import('../public/manual/chapters.js');
  const {errors,external,images} = await open(page,'#deploy/ip',book,{enabled:true});
  await expect(page.locator('main h1')).toHaveText('Assign teachers to classes and teaching groups');
  await page.getByRole('searchbox').fill('SIUE');
  await page.locator('main .directory a[href="#roster/relief-budget"]').click();
  await expect(page.locator('main')).toContainText('Calculation formulas');
  for (const mod of book) {
    for (const chapter of mod.chapters) {
      const key = mod.id+'/'+chapter.id;
      await page.evaluate(hash => new Promise(resolve => {
        if (location.hash === '#'+hash) return resolve();
        window.addEventListener('hashchange',()=>resolve(),{once:true});
        location.hash = hash;
      }), key);
      await expect(page.locator('main h1')).toHaveText(chapter.title);
      await expect(page.locator('main img')).toHaveCount(0);
    }
  }
  expect(images).toEqual([]);
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test('An unavailable session service leaves manual text readable and photos private',async({page})=>{
  const {images,errors}=await open(page,'#deploy/ip',modules,null);
  await expect(page.locator('main h1')).toHaveText('Assign teachers');
  await expect(page.locator('main img')).toHaveCount(0);
  expect(images).toEqual([]);
  expect(errors).toEqual([]);
});

for (const reason of ['expiry','logout']) {
  test('School screenshots disappear on '+reason+' while the open chapter remains readable', async ({page}) => {
    const session={enabled:true,email:'example@gsps.edu.sg'};
    const {images,errors,external}=await open(page,'#deploy/ip',modules,session);
    await page.getByRole('button',{name:/Enlarge screenshot/}).click();
    await expect(page.getByRole('dialog').locator('img')).toBeVisible();
    expect(images).toContain('images/test.png');
    const count=images.length;
    session.email='';
    await page.evaluate(reason=>{
      if (reason==='logout') window.dispatchEvent(new StorageEvent('storage',{
        key:'gsis-school-v2-session',newValue:'logout:test',
      }));
      else window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
    },reason);
    await expect(page.locator('img')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('main h1')).toHaveText('Assign teachers');
    await expect(page).toHaveURL(/#deploy\/ip$/);
    await page.getByRole('link',{name:/Next.*Review accounts/}).click();
    await expect(page.locator('main h1')).toHaveText('Review accounts');
    await page.goBack();
    await expect(page.locator('main h1')).toHaveText('Assign teachers');
    await expect(page.locator('img')).toHaveCount(0);
    expect(images).toHaveLength(count);
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  });
}
