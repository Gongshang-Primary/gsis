// Exercise Classic's own export headings, date cells, metadata and ZIP.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const require=createRequire(import.meta.url);
const stats=require('../../shared/roster-statistics.js');
const operations=require('../../shared/roster-operations.js');
export const date='2026-10-30';
export function twoDates() {
  const from='2026-10-29', person={id:'T1',name:'Sam Lee',active:true};
  const state=operations.initial();
  const ctx={today:date,minute:660,iso:date+'T03:00:00.000Z',user:{admin:true},people:[person]};
  Object.assign(state,{revision:1,statisticsTrackingFrom:from,accountingYears:{2026:{verified:true}},
    assignments:[from,date].map((day,i)=>({date:day,id:'d'+i,staffId:person.id,name:person.name,period:1,status:'published'}))});
  return {payload:stats.project(state,ctx,{from,to:date}),fairness:stats.fairness(state,ctx)};
}
export function classic() {
  const state=operations.initial();
  const ctx={today:date,minute:660,iso:date+'T03:00:00.000Z',user:{admin:true},
    people:[{id:'T',name:'Example A',active:true},{id:'B',name:'Example B',active:true}]};
  state.revision=12;
  state.statisticsTrackingFrom=date;
  state.accountingYears['2026']={verified:true};
  state.absences=[{id:'private',date,staffId:'B',periods:[1,2],typeLabel:'Private reason'}];
  state.assignments=[1,2].map(period=>({id:'covered'+period,staffId:'T',period,date,
    status:'published',combination:period===2}));
  state.entitlements=[{staffId:'T',year:'2026',week:'2026-10-26',quota:10}];
  state.importedRelief=[{id:'weekly',staffId:'T',date:'2026-10-26',period:null,
    status:'completed',rCost:3,origin:'imported'}];
  return {payload:stats.project(state,ctx,{from:date,to:date}),fairness:stats.fairness(state,ctx)};
}
export async function workbook(id='daily',filtered=false,source=classic()) {
  let blob;
  const node=()=>({classList:{toggle(){}},dataset:{},append(){},querySelector:node,click(){}});
  const env=vm.createContext({window:{GSISRosterStatistics:stats},document:{createElement:node},
    URL:{createObjectURL:b=>{blob=b;}},setTimeout(){},TextEncoder,Blob});
  for (const name of ['excel-export.js','roster-statistics-ui.js']) {
    const source=readFileSync(new URL('../../roster-update/public/'+name,import.meta.url),'utf8');
    vm.runInContext(source.replace('return {render,unmount};','return {draw,exportTable};'),env);
  }
  const st={...source,report:node(),ctx:{},tables:new Map(),views:new Map(),
    charts:{},matrixOffset:0,status:node()};
  const ui=env.window.RosterStatisticsUI;
  ui.draw(st);
  if (filtered) st.views.get(id).filters={name:'Example'};
  ui.exportTable(st,st.tables.get(id));
  return Buffer.from(await blob.arrayBuffer());
}
