import { test,expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { personalFixture,user,monday } from './roster-personal-fixture.mjs';

for(const scenario of ['visible','ordinary','withheld','unlinked']) {
  test('My suspended timetable on suspension dates · '+scenario,async({page})=>{
    const actor=scenario==='unlinked'?{...user,email:'unlinked@gsps.edu.sg'}:user;
    const fixture=personalFixture(), calls=[];
    try {
      fixture.publish({visible:scenario!=='withheld',stapler:scenario!=='ordinary'});
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());
        if (url.origin!=='https://roster.test') return route.abort();
        if (url.pathname==='/') return route.fulfill({contentType:'text/html',body:'<main><header></header></main>'});
        if (!/^\/[\w.-]+\.js$/.test(url.pathname)) return route.abort();
        return route.fulfill({path:fileURLToPath(new URL('../public'+url.pathname,import.meta.url))});
      });
      await page.exposeFunction('mine',(day,teacher,type)=>{
        calls.push([day,teacher,type]);
        return fixture.read(day,actor);
      });
      await page.goto('https://roster.test');
      await page.evaluate(async ({user,date,dates})=>{
        const {staplerDates}=await import('./roster-stapler.js');
        staplerDates({tools:document.querySelector('header')},{
          user,revision:0,teacherPattern:(...args)=>window.mine(...args),status(){},
          stapler:async ({action})=>{
            if(action!=='dates') throw Error('Unexpected plan request');
            return {today:date,dates:[],publishedDates:dates};
          }
        },date);
      },{user:actor,date:monday,dates:scenario==='visible'?[monday]:[]});
      const released=page.getByRole('heading',{name:'My published suspensions'});
      if(scenario==='visible') {
        await expect(released).toBeVisible();
        await page.getByLabel('Suspension date').fill('2027-01-07');
        await page.getByRole('button',{name:/Today ·/}).click();
      } else {
        await expect(released).toHaveCount(0);
        await page.getByRole('button',{name:'My suspended timetable'}).click();
      }
      const dialog=page.getByRole('dialog',{name:'My suspended timetable'});
      if(scenario==='visible') {
        await expect(dialog.locator('tbody tr').first()).toContainText('Switched Science');
        await expect(dialog.locator('tbody tr').last()).toContainText('Math');
        await expect(dialog.locator('thead th')).toHaveCount(18);
      } else {
        await expect(dialog).toContainText('No published suspended timetable');
        await expect(dialog.locator('table')).toHaveCount(0);
      }
      await expect(dialog).not.toContainText('Private draft');
      await expect(dialog).not.toContainText('Never visible');
      await dialog.getByRole('button',{name:'Close'}).click();
      await expect(dialog).toHaveCount(0);
      expect(calls).toEqual([[monday,undefined,'mine']]);
    } finally {fixture.db.close();}
  });
}
