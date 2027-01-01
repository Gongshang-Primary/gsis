import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const shell=readFileSync(new URL('../public/roster.html',import.meta.url),'utf8')
  .replace('<script type="module" src="./suite.js"></script>','');

async function open(page,width,height=900) {
  await page.setViewportSize({width,height});
  await page.route('**/*',route=>{
    const {origin,pathname}=new URL(route.request().url());
    if (origin!=='https://roster.test') return route.abort();
    if (pathname==='/') return route.fulfill({contentType:'text/html',body:shell});
    if (!/^\/[\w.-]+\.(js|css)$/.test(pathname)) return route.abort();
    return route.fulfill({path:fileURLToPath(new URL('../public'+pathname,import.meta.url))});
  });
  await page.goto('https://roster.test/');
  await page.evaluate(async()=>{
    const {arrangements}=await import('./roster-arrangements.js');
    const starts=Array.from({length:17},(_,p)=>String(7+Math.floor(p/2)).padStart(2,'0')+(p%2?':30':':00'));
    const lessons=[0,15,16].map(period=>({id:'l'+period,period,subject:'Art',className:'3A'}));
    const colleagues=Array.from({length:100},(_,i)=>({
      id:'staff'+i,name:'Teacher '+i,available:[0,15],combine:[16],
      lessons:[{id:'class'+i,period:16,subject:'Art',className:'3B'}]
    }));
    window.colleagues=colleagues;
    arrangements({date:'2099-01-05',name:'Planner',starts,load:async()=>({lessons,colleagues}),
      onKeep:choices=>{window.kept=choices;}});
  });
  await expect(page.locator('.arrange-scroll tr')).toHaveCount(102);
  return name=>page.getByRole('button',{name,exact:true}).click();
}

for (const width of [320,390,1366]) test('Own arrangements keeps the absent lesson visible through the last colleague at '+width,async({page})=>{
  const click=await open(page,width);
  await click('P15 · Art · 3A');
  const scroll=page.locator('.arrange-scroll');
  await scroll.evaluate(el=>{el.scrollLeft=el.scrollWidth;el.scrollTop=el.scrollHeight;});
  const layout=()=>scroll.evaluate(el=>{
    const grid=el.querySelector('table'),box=node=>node.getBoundingClientRect();
    const header=box(grid.tHead.rows[0].cells[16]), first=box(grid.rows[1].cells[16]);
    const last=box(grid.rows[101].cells[16]),name=box(grid.rows[101].cells[0]);
    return {aligned:Math.abs(header.bottom-first.top)<2 && Math.abs(first.x-last.x)<1,
      accessible:last.top>=first.bottom && last.right<=box(el).right+1 && last.left>=name.right-1,
      teacher:Math.abs(name.left-box(el).left)<2};
  });
  await expect.poll(layout).toEqual({aligned:true,accessible:true,teacher:true});
  if(width===390) {
    const edge=await scroll.evaluate(el=>{
      const row=el.querySelector('thead tr');
      return row.cells[15].getBoundingClientRect().left-row.cells[0].getBoundingClientRect().right;
    });
    expect(Math.abs(edge)).toBeLessThan(1);
  }
  await click('Cover by Teacher 99 · P15');
  await click('P16 · Art · 3A');
  await expect(page.getByRole('button',{name:'Cover by Teacher 99 · P15'})).toHaveAttribute('aria-pressed','true');
  await click('Combine with Teacher 99 · P16');
  await page.getByLabel('Find colleagues').fill('Teacher 99');
  await expect(page.locator('.arrange-scroll tr')).toHaveCount(3);
  await click('Refresh availability');
  await expect(page.locator('.arrange-chosen')).toHaveCount(2);
  expect(await page.evaluate(()=>window.kept)).toBeUndefined();
  await click('Keep arrangements');
  expect(await page.evaluate(()=>window.kept.map(c=>[c.period,c.staffId,!!c.combine]))).toEqual([
    [15,'staff99',false],[16,'staff99',true]]);
});

test('A removed cover returns focus to its period and a changed class needs a new choice',async({page})=>{
  const click=await open(page,390,844);
  await click('P15 · Art · 3A');
  await click('Cover by Teacher 99 · P15');
  await click('P16 · Art · 3A');
  await click('Combine with Teacher 99 · P16');
  await click('Cover by Teacher 99 · P15');
  await expect(page.getByRole('button',{name:'P15 · Art · 3A'})).toBeFocused();
  await expect(page.locator('.arrange-chosen')).toHaveCount(1);
  await page.evaluate(()=>{window.colleagues[99].lessons[0].className='3C';});
  await click('Refresh availability');
  await expect(page.locator('.arrange-chosen')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Keep arrangements'})).toBeDisabled();
  await click('Remove P16 · Unavailable. Remove this choice.');
  await expect(page.getByRole('button',{name:'P16 · Art · 3A'})).toBeFocused();
  await click('Keep arrangements');
  expect(await page.evaluate(()=>window.kept)).toEqual([]);
});
