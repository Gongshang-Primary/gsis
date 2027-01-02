import { el, button, modal } from './ui.js';
import { pick, dateControl, plusDays, today, daysBetween } from './suite-calendar-ui.js';
import { periods, publishedCounts, publishedEvidence } from './suite-roster-policy.js';
import { openingEligible } from './roster-opening-source.js';
import { knownOpening } from './roster-opening-record.js';
import { historyReview } from './roster-history-review.js';
import { archiveLink } from './roster-archive.js';

const measures = [['absent', 'Known timetable periods absent'], ['relief', 'Cover periods'], ['combined', 'Combined'], ['charged', 'R used']];
const absenceDays = daily => ['absentDays',daily ? 'Teachers absent on timetable' : 'Timetable absence days'];
const pageSize = 7;
const counts = () => ({absentDays:0, absent:0, relief:0, combined:0, charged:0});
// The V2 publication stored by display() has no verified completion source.
// Neither a visible assignment nor an acknowledgement proves work performed.
const unavailable = 'Completion unavailable. Roster records publication and acknowledgement only.';

// Keep verified subtotals separate from exact figures. The table, filters and
// workbook must use the same labels, and charts must not plot incomplete bars.
function markPartial(row) {
  const {relief,combined,charged}=row;
  row.partial={relief,combined,charged};
  row.relief=row.combined=row.charged='';
}
function figure(row,key) {
  if (row.partial?.[key]===undefined) return row[key];
  return row.partial.relief ? row.partial[key]+' known' : 'Unavailable';
}

// Opening balances are dated snapshots. A newer opening supersedes the older
// opening and every publication before the new date, including copied balances.
function annualReport(data, to) {
  const from = to.slice(0,4) + '-01-01', people = new Map();
  const dates = [...new Set([...Object.keys(data.days || {}),...Object.keys(data.published || {})])]
    .filter(d => d >= from && d <= to).sort();
  for (const date of dates) {
    const duties = data.published?.[date];
    for (const person of data.days?.[date]?.staff || []) {
      const {id,name,given,entitlement,annual}=person;
      if (!openingEligible(person)) {
        if (people.has(id)) people.get(id).excluded=true;
        continue;
      }
      if (!people.has(id)) people.set(id,{id});
      const row = people.get(id);
      row.name = name;
      row.excluded=false;
      if ([given,entitlement,annual].some(v=>v!=='' && v!=null)) {
        Object.assign(row,{opening:date, given:knownOpening(given,'given') ? +given : '',
          entitlement:knownOpening(entitlement,'entitlement') ? +entitlement : '', charges:0, invalid:false});
      }
      if (duties) row.lastPublished = date;
    }
    if (!duties) continue;
    const charges = publishedCounts(duties);
    if (!charges) {
      // An unidentified charge can belong to anyone with an earlier opening.
      for (const row of people.values()) if (row.opening) row.invalid = true;
      continue;
    }
    for (const [id,count] of Object.entries(charges)) {
      const row = people.get(id);
      if (!row) continue;
      row.lastPublished = date;
      if (!count) continue;
      row.last = date;
      if (row.opening) row.charges += count;
    }
  }
  const rows = [...people.values()].map(row => {
    const valid = knownOpening(row.given,'given') && row.entitlement > 0;
    const hasPublication = row.opening && row.lastPublished >= row.opening;
    const total = valid && hasPublication && !row.invalid ? row.given + row.charges : '';
    const percent = total === '' || row.excluded ? '' : Number((100 * total / row.entitlement).toFixed(2));
    return {...row,charges:row.invalid || !hasPublication ? '' : row.charges,total,percent,
      evidence:row.excluded ? 'Historical only · Inactive or excluded' : !valid ? 'Check opening balances' : row.invalid ? 'Check published records' : hasPublication ? 'Published' : 'Opening only'};
  });
  // The printed percentage is rounded. Order by the underlying figures.
  const ratio=row=>row.percent==='' ? Infinity : row.total/row.entitlement;
  rows.sort((a,b) => ratio(a)-ratio(b) || a.total - b.total ||
    a.name.localeCompare(b.name,'en',{numeric:true}) || a.id.localeCompare(b.id));
  rows.forEach((row,i) => { if (row.percent !== '') row.rank = i+1; });
  return rows;
}

// Calendar reports can exist without a timetable. Compare counts by date
// only. Never join a historical email to a current staff ID or infer the
// periods of an all-day or timed report from the present bell schedule.
function reportDates(rows,from,to,valid,details) {
  const timetable=new Map(details.map(d=>[d.date,d.absentDays])), dates=new Map();
  // Preidentity reports can share an account with a new contribution on
  // that same school day. Never join across dates or ambiguous staff IDs.
  const ids=new Map();
  for (const row of rows || []) {
    if (!row.reportedStaffId || typeof row.email!=='string' || row.date<from || row.date>to) continue;
    const key=row.date+'|'+row.email.trim().toLowerCase();
    const prior=ids.get(key);
    ids.set(key,prior===undefined || prior===row.reportedStaffId ? row.reportedStaffId : null);
  }
  for (const {date,email,periods,reportedStaffId} of rows || []) {
    if (!valid(date) || date<from || date>to) continue;
    if (!dates.has(date)) dates.set(date,{reports:0,accounts:new Map(),missing:0});
    const day=dates.get(date);
    day.reports++;
    const address=typeof email==='string' && email.trim().toLowerCase();
    const staffId=reportedStaffId || (address && ids.get(date+'|'+address));
    const account=staffId ? 'id:'+staffId : address;
    if (!account) { day.missing++; continue; }
    const person=day.accounts.get(account) || {slots:new Set()};
    if (Array.isArray(periods) && periods.length && periods.every(n=>Number.isInteger(n) && n>=0 && n<=16)) {
      for (const n of periods) person.slots.add(n);
    } else person.unknown=true;
    day.accounts.set(account,person);
  }
  const count=(n,partial)=>partial ? n ? n+' known' : 'Unavailable' : n;
  return [...dates].sort(([a],[b])=>a.localeCompare(b)).map(([date,{reports,accounts,missing}])=>{
    const people=[...accounts.values()];
    const partial=people.filter(p=>p.unknown).length;
    const selected=people.reduce((n,p)=>n+p.slots.size,0);
    return {id:date,date,reports,accounts:count(people.length,missing),
      selected:count(selected,partial || missing),partial,missing,timetable:timetable.get(date) ?? 'No saved date'};
  });
}

export function summariseRange(data, from, to, user, mode = 'published') {
  // Never use public copies or earlier publication versions to infer identity.
  const allowed = d => user === undefined || user?.role === 'admin' ||
    (['power','user'].includes(user?.role) && !!user.email && data.onDuty?.[d]?.includes(user.email));
  const valid = d => /^20\d\d-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
  const validRange = valid(from) && valid(to) && from <= to;
  const dates = validRange ? Object.keys(data.days || {}).filter(d => d >= from && d <= to && allowed(d)).sort() : [];
  const totals = new Map(), names = new Map(), publishedStaff = new Set(), details = [], entries = [];
  const running = {...counts(),unknownDays:0}, partialStaff = new Set();
  let partialRange=false;
  let unknown = 0, countedDates = 0;
  const disputed=new Set();
  const onlyCompleted = mode === 'completed';
  const calendarDays = validRange ? daysBetween(from,to) + 1 : 0;
  const coverage = {
    calendarDays,unavailableDates:calendarDays-dates.length,hidden:0,visible:0,draft:0,assigned:0,completed:null,
  };
  for (const date of dates) {
    const day = data.days[date], published = data.published?.[date];
    const members = new Set(), activity = new Map();
    const daily = {id:date,date,...counts(),members,activity,labels:new Map(),unknownDays:0,
      status: !published ? 'Draft' : data.visibility?.[date] ? 'Visible' : 'Hidden'};
    coverage[daily.status.toLowerCase()]++;
    const person = id => {
      if (!activity.has(id)) activity.set(id, counts());
      return activity.get(id);
    };
    const entry = (staff,type,slots,values = {}) => entries.push({
      id:String(entries.length),date,staff,name:names.get(staff) || 'Unknown',type,slots,
      status:daily.status,...values,
    });
    for (const p of day.staff) {
      names.set(p.id, p.name);
      members.add(p.id);
      if (!totals.has(p.id)) totals.set(p.id, {id:p.id,...counts()});
    }
    const seen = new Map(), missing = new Set();
    for (const row of day.absences) {
      if (!seen.has(row.staff)) seen.set(row.staff, new Set());
      let slots;
      try { slots = periods(row.periods); } catch { slots = []; }
      if (!slots.length) missing.add(row.staff);
      for (const p of slots) seen.get(row.staff).add(p);
    }
    for (const [id, set] of seen) {
      person(id).absentDays = 1;
      person(id).absent = set.size;
      const slots = [...set].sort((a,b)=>a-b).join(', ');
      if (missing.has(id)) daily.unknownDays++;
      entry(id,'Timetable absence',missing.has(id) ? (slots ? slots + ' + unknown' : 'Unknown') : slots);
    }
    const incomplete = new Set();
    let unidentified=false;
    for (const {id,row,period,reason} of published ? publishedEvidence(published) : []) {
      if (id && !onlyCompleted) {
        if (!members.has(id) && row.cover) names.set(id,row.cover);
        members.add(id);
      }
      if (reason) {
        unknown++;
        if (reason==='Duplicate teacher period') disputed.add(date+'/'+id+'/'+period);
        if (onlyCompleted) continue;
        if (id) incomplete.add(id);
        else unidentified=true;
        entry(id,'Unverified cover',period===undefined ? 'Unknown' : String(period),
          {evidence:reason+' · Excluded from totals',...(id && reason.startsWith('Duplicate') &&
            {className:row.className,subject:row.subject,venue:row.venue})});
        continue;
      }
      coverage.assigned++;
      if (onlyCompleted) continue;
      const p=person(id);
      p.relief++;
      if (row.charge === 0) p.combined++;
      else p.charged++;
      entry(id,row.charge === 0 ? 'Combined' : 'Relief',String(row.period),{
        className:row.className,subject:row.subject,venue:row.venue,
        ...(user?.role==='admin' && row.cover!==names.get(id) && {publishedName:row.cover}),
        evidence:'Published',
      });
    }
    for (const id of members) daily.labels.set(id,names.get(id));
    for (const [id, cell] of activity) {
      if (!totals.has(id)) totals.set(id, {id,...counts()});
      for (const key of Object.keys(cell)) {
        totals.get(id)[key] += cell[key];
        daily[key] += cell[key];
      }
      if (missing.has(id)) {
        const total=totals.get(id);
        total.unknownDays=(total.unknownDays || 0)+1;
        cell.absent = '';
      }
    }
    for (const key of Object.keys(running)) running[key] += daily[key];
    const available = !onlyCompleted && !!published;
    if (available) {
      countedDates++;
      for (const id of members) publishedStaff.add(id);
      // A name alone cannot identify which teacher's charge is missing.
      // Limit the uncertainty to this date's roster and its range totals.
      if (unidentified || incomplete.size) {
        partialRange=true;
        markPartial(daily);
        for (const id of unidentified ? members : incomplete) {
          markPartial(person(id));
          partialStaff.add(id);
          if (!totals.has(id)) totals.set(id,{id,...counts()});
        }
      }
    } else daily.relief = daily.combined = daily.charged = '';
    daily.running = {...running};
    if (partialRange) markPartial(daily.running);
    if (!countedDates) daily.running.relief = daily.running.combined = daily.running.charged = '';
    details.push(daily);
  }
  for (const p of totals.values()) {
    p.unknownDays ??= 0;
    p.name = names.get(p.id) || 'Unknown';
    if (partialStaff.has(p.id)) markPartial(p);
    if (!publishedStaff.has(p.id)) p.relief = p.combined = p.charged = '';
  }
  const annual = user?.role === 'admin' && validRange ? annualReport(data,to) : [];
  const reports = user?.role === 'admin' && validRange ? reportDates(data.absenceCalendar,from,to,valid,details) : [];
  return {totals:[...totals.values()],details,unknown,disputedPeriods:disputed.size,entries,annual,reports,
    onlyCompleted,countedDates,coverage};
}

// Names belong to the source evidence. Label only the displayed copy,
// before filtering, so the same person keeps a label in every export.
function recordLabels({totals,entries,annual}) {
  const key=name=>String(name || 'Unknown').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  const groups=new Map(), duplicates=new Set(), reserved=new Set();
  function add(id,name) {
    if (!id) return;
    const label=key(name);
    const suffix=/ · record (\d+)$/.exec(label);
    if (suffix) reserved.add(Number(suffix[1]));
    if (!groups.has(label)) groups.set(label,id);
    else if (groups.get(label)!==id) {
      duplicates.add(groups.get(label));
      duplicates.add(id);
    }
  }
  for (const row of totals) add(row.id,row.name);
  for (const row of entries) add(row.staff,row.name);
  for (const row of annual) add(row.id,row.name);
  const labels=new Map();
  let index=0;
  for (const id of [...duplicates].sort()) {
    do { index++; } while (reserved.has(index));
    labels.set(id,'Record '+index);
  }
  return labels;
}

function distinguishTeachers(rows,labels) {
  return rows.map(p=>labels.has(p.id) ? {...p,name:p.name+' · '+labels.get(p.id)} : p);
}

function report(rows,fields,all = fields) {
  const columns = all.map(([key,label,,value = row => row[key] ?? '']) =>
    ({key,label,value,excel:value}));
  return {rows,fields,columns};
}

export function statisticsTable(summary, group, metric = 'relief', offset = 0) {
  const {totals,details,annual,entries,onlyCompleted} = summary;
  if (group === 'running') return report(details.map(({date,status,running})=>({id:date,date,status,...running})),[
    ['date','Through date'],['status','Publication'],['absentDays','Timetable absence days'],
    measures[0],['unknownDays','Teacher days with unknown periods'],...measures.slice(1).map(([key,label])=>
      [key,label,undefined,row=>figure(row,key)]),
  ]);
  if (group === 'reports') return report(summary.reports,[
    ['date','Date'],['reports','Reports'],['accounts','Distinct reported accounts'],
    ['selected','Selected periods'],['partial','Accounts with unknown periods'],
    ['missing','Reports without an account'],['timetable','Teachers absent on timetable'],
  ]);
  const labels=recordLabels(summary);
  if (group === 'annual') return report(distinguishTeachers(annual,labels),[
    ['rank','Usage rank'],['name','Teacher'],['opening','Opening date'],['given','Opening R'],
    ['charges','Published R since opening'],['total','Total R'],['entitlement','Annual R quota'],
    ['percent','R used %'],['last','Last published R'],['evidence','Basis'],
  ]);
  if (group === 'activity') return report(entries,[
    ['date','Date'],['name','Teacher'],
    ...(entries.some(e=>e.publishedName) ? [['publishedName','Published as (if different)']] : []),
    ['type','Activity'],['slots','Periods'],['className','Class / TG'],
    ['subject','Subject'],['venue','Venue'],['status','Publication'],['evidence','Duty status'],
    ...(labels.size ? [['record','Teacher record',undefined,row=>labels.get(row.staff) || '']] : []),
  ]);
  const daily = group === 'date', matrix = group === 'matrix', rows = daily ? details : distinguishTeachers(totals,labels);
  const fields = daily ? [['date','Date'],['status','Publication']] : [['name','Teacher']];
  const metrics = matrix ? measures.filter(([key]) => key === metric)
    : [absenceDays(daily), measures[0], ['unknownDays',daily ? 'Teachers with unknown periods' : 'Days with unknown periods'], ...measures.slice(1)];
  for (const [key, label] of metrics) {
    const max = rows.reduce((n,r) => Math.max(n,r[key]),0);
    fields.push([key, matrix ? 'Range · ' + label : label, row => {
      if (row[key] === '') return figure(row,key);
      const bar = el('span', row[key]);
      bar.style.cssText = 'display:block;line-height:32px;padding-inline:6px;font-variant-numeric:tabular-nums';
      if (max) bar.style.background = 'linear-gradient(90deg, #16837b35 ' + (100 * row[key] / max) + '%, transparent 0)';
      bar.title = label + ' · ' + row[key] + ' (highest ' + max + ')';
      return bar;
    },row=>figure(row,key)]);
  }
  const dates = matrix ? details.map(({date,status,members,activity}) => [
    date, date + ' · ' + status, undefined, row => {
      if (!members.has(row.id) || (metric !== 'absent' && (status === 'Draft' || onlyCompleted))) return '';
      return activity.has(row.id) ? figure(activity.get(row.id),metric) : 0;
    },
  ]) : [];
  return report(rows,[...fields,...dates.slice(offset,offset+pageSize)],[...fields,...dates]);
}

function showDetails(summary, row, daily) {
  const items = summary.entries.filter(e=>daily ? e.date === row.date : e.staff === row.id);
  const dialog = modal('Activity · ' + (daily ? row.date : row.name), true);
  const labels=recordLabels(summary);
  dialog.add(el('p', items.length + ' records. Use Activity details to filter and export the full list.'));
  if (row.partial) dialog.add(el('p','Some published duties could not be verified. Totals are incomplete.'));
  if (summary.onlyCompleted) dialog.add(el('p',unavailable));
  const list = el('ol');
  for (const e of items.slice(0,100)) {
    list.append(el('li',[e.date,e.name,labels.get(e.staff),e.publishedName && 'Published as '+e.publishedName,
      e.type,'Periods ' + e.slots,e.className,e.subject,e.venue,e.evidence]
      .filter(Boolean).join(' · ')));
  }
  dialog.add(list);
  if (items.length > 100) dialog.add(el('p','Showing the first 100 records.'));
  dialog.show();
}

function chart(host, rows, daily, open, state) {
  const measure = pick('Chart measure', [absenceDays(daily),...measures],
    state.chartMetric ?? 'relief', value => { state.chartMetric = value; offset = 0; draw(); });
  const plot = el('div'), info = el('span'), tools = el('div',null,'toolbar');
  const back = button('Previous bars',()=>{ offset -= 20; draw(); });
  const next = button('Next bars',()=>{ offset += 20; draw(); });
  tools.append(measure,back,info,next);
  host.append(tools,plot);
  let offset = 0;
  function draw() {
    const key = measure.value;
    const values = rows.filter(r => r[key] !== '');
    if (!daily) values.sort((a,b)=>b[key]-a[key] || a.name.localeCompare(b.name));
    const max = values.reduce((n,r)=>Math.max(n,r[key]),1);
    const end = Math.min(values.length,offset+20);
    back.disabled = !offset;
    next.disabled = end === values.length;
    info.textContent = end ? 'Bars '+(offset+1)+' to '+end+' of '+values.length : 'No matching values';
    plot.replaceChildren();
    for (const r of values.slice(offset,end)) {
      const bar = button('',()=>open(r));
      bar.style.cssText='display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr) auto;align-items:center;gap:10px;text-align:left;width:100%;margin-bottom:4px;overflow-wrap:anywhere';
      const track = el('span');
      track.style.cssText='height:12px;background:#e6eef1;border-radius:3px';
      const fill = el('span');
      fill.style.cssText='display:block;background:#187a74;border-radius:3px;height:100%;width:'+100*r[key]/max+'%';
      track.append(fill);
      bar.append(el('span',daily ? r.date : r.name),track,el('strong',r[key]));
      plot.append(bar);
    }
  }
  draw();
}

function pageRows(host,rows,records) {
  host.replaceChildren();
  if (rows.length <= 40) return;
  const info = el('span');
  let offset = 0;
  const back = button('Previous rows',()=>{ offset -= 40; draw(); });
  const next = button('Next rows',()=>{ offset += 40; draw(); });
  host.append(back,info,next);
  function draw() {
    const end = Math.min(offset+40,rows.length);
    back.disabled = !offset;
    next.disabled = end === rows.length;
    info.textContent = 'Rows '+(offset+1)+' to '+end+' of '+rows.length;
    rows.forEach((row,i)=>{ records.get(row).hidden = i<offset || i>=end; });
  }
  draw();
}

// Match legacy school groupings without assuming month boundaries. A term
// ending on the reference date is still in progress for the entire day.
export function pastSchoolRanges(terms, reference) {
  const year = Number(reference.slice(0,4));
  const elapsed = (terms || []).filter(row => row.to < reference &&
    [year-1,year].includes(Number(row.from.slice(0,4))));
  const ranges = {};
  for (const {from,to,term} of elapsed) {
    if (!ranges.term || ranges.term.to < to) ranges.term = {from,to};
    if (![2,4].includes(term)) continue;
    const first = elapsed.find(row => row.term === term-1 && row.to < from &&
      row.from.slice(0,4) === from.slice(0,4));
    if (first && (!ranges.semester || ranges.semester.to < to)) ranges.semester = {from:first.from,to};
  }
  return ranges;
}

const groups = {
  teacher: 'By teacher', date: 'By date', matrix: 'Teacher by date',
  running: 'Cumulative totals', activity: 'Activity details', annual: 'Annual R utilisation',
  reports: 'Reported absences by date',
};

export function statistics(ui, ctx, date, state) {
  state.from ??= date.slice(0, 8) + '01';
  state.to ??= date;
  state.metric ??= 'relief';
  state.mode ??= 'published';
  state.group ??= 'teacher';
  const allowedGroup=key=>!['annual','reports'].includes(key) || ctx.user?.role==='admin';
  if (!allowedGroup(state.group)) state.group='teacher';
  const label = (name,field) => {
    const wrapper = el('label',name);
    wrapper.append(field);
    return wrapper;
  };
  const start = dateControl('From date',state.from,d=>range(d,state.to));
  const end = dateControl('To date',state.to,d=>range(state.from,d));
  let summary;
  function range(from,to) {
    state.from = start.value = from;
    state.to = end.value = to;
    state.offset = 0;
    summary = null;
    draw();
  }
  const group = pick('Group by',Object.entries(groups).filter(([key])=>allowedGroup(key)),
    state.group,v=>{state.group=v; summary=null; draw();});
  const metric = pick('Measure',measures,state.metric,v=>{state.metric=v; draw();});
  const mode = pick('Relief figures',[['published','All published duties'],['completed','Completed duties (unavailable)']],
    state.mode,v=>{state.mode=v; summary=null; draw();});
  const back = button('Earlier dates',()=>{state.offset-=pageSize;draw();});
  const next = button('Later dates',()=>{state.offset+=pageSize;draw();});
  const monday = plusDays(date,-((new Date(date).getUTCDay()+6)%7));
  const lastMonth = plusDays(date.slice(0,8)+'01',-1);
  const lastYear = Number(date.slice(0,4))-1;
  const current = today();
  const school = pastSchoolRanges(ctx.rosterTerms, date < current ? date : current);
  const presets = pick('Past ranges',[['','Past ranges…'],['week','Past week'],['fortnight','Past fortnight'],
    ['month','Past month'],['year','Past year']], '',key=>{
    if (key==='week' || key==='fortnight') range(plusDays(monday,key==='week'?-7:-14),plusDays(monday,-1));
    if (key==='month') range(lastMonth.slice(0,8)+'01',lastMonth);
    if (key==='year') range(lastYear+'-01-01',lastYear+'-12-31');
    if (school[key]) range(school[key].from,school[key].to);
    presets.value='';
  });
  for (const key of ['term','semester']) {
    const option = new Option('Past '+key+(school[key] ? '' : ' (unavailable)'),key);
    option.disabled = !school[key];
    presets.add(option);
  }
  for (const field of [start,end]) {
    field.min = '2000-01-01';
    field.max = '2099-12-31';
    field.onchange = () => range(start.disabled ? state.from : start.value,end.value);
  }
  const startField = label('From',start);
  const clearFilters = button('Clear filters',draw);
  const compare = ctx.user?.role==='admin' && button('Compare Classic',()=>historyReview(ctx,compare,summariseRange));
  ui.tools.style.alignItems = 'end';
  ui.tools.replaceChildren(startField,label('To',end),group,metric,back,next,mode,
    button('This week',()=>range(monday,date)),button('Year to date',()=>range(date.slice(0,4)+'-01-01',date)),
    presets,...(compare ? [compare] : []));
  const hint = el('p','','hint'), results = el('div'), pager = el('div',null,'toolbar');
  const evidence = el('details'), heading = el('summary'), notes = el('p');
  evidence.append(heading,notes);
  if (!ctx.offline) evidence.append(archiveLink('Statistics · SMC / Admin'));
  ui.tools.after(hint,evidence,results,pager);
  function draw() {
    const matrix = state.group==='matrix', annual=state.group==='annual', daily=state.group==='date';
    start.disabled = presets.disabled = annual;
    start.value = annual && state.to ? state.to.slice(0,4)+'-01-01' : state.from;
    summary ??= summariseRange(ctx.data,start.value,state.to,ctx.user ?? {},state.mode);
    const {totals,details,unknown,onlyCompleted,countedDates,coverage} = summary;
    if (!state.offset || state.offset>=details.length) state.offset=0;
    metric.hidden = !matrix;
    const reports=state.group==='reports';
    mode.hidden = annual || reports;
    back.hidden = next.hidden = !matrix || details.length<=pageSize;
    back.disabled = !state.offset;
    next.disabled = state.offset+pageSize>=details.length;
    evidence.hidden = reports || !coverage.calendarDays;
    heading.textContent = 'Data coverage · '+details.length+' of '+coverage.calendarDays+' calendar dates saved and accessible';
    notes.textContent = coverage.visible+' visible publications · '+coverage.hidden+' hidden publications · '+
      coverage.draft+' drafts · '+coverage.assigned+' assigned periods with usable charge records. '+
      (summary.disputedPeriods ? summary.disputedPeriods+' teacher period'+(summary.disputedPeriods===1?'':'s')+
        ' with conflicting claims. All claims for these periods are excluded. ' : '')+
      (coverage.unavailableDates ? 'Other dates may be closed, missing or outside your access. Do not assume zero activity. ' : '')+
      unavailable+' Past terms use released Calendar dates. Semesters require both Terms 1 and 2 or both Terms 3 and 4.';
    const missing = details.filter(d=>d.unknownDays).length;
    hint.textContent = reports ?
      'Only dates with loaded calendar reports are shown. Each account and selected period counts once per day. All day and timed reports leave periods unknown. Timetable absences are separate. A missing date does not prove zero reports.' :
      annual ?
      'Each dated opening replaces earlier balances. The total includes published R from the opening date. Usage rank uses the unrounded percentage of annual quota used. It does not establish completion or allocation priority. Weekly R stays unchanged.' :
      'Absences count timetable entries only. Calendar reports alone are excluded. Combined cover uses no R. Blank means unavailable. ' +
      (onlyCompleted ? unavailable : 'Published duties include scheduled work. Completion is unverified.') +
      (details.some(d=>d.partial) ? ' Totals labelled “known” exclude unverified duties. Charts omit incomplete totals. Check Activity details.' : '') +
      (missing ? ' Some absence periods are unknown. Check Activity details.' : '') +
      (matrix ? ' Export All includes every date in range.' : '') +
      (state.group==='running' ? ' Running totals start at From and keep earlier dates when filtering.' : '');
    const table = statisticsTable(summary,state.group,state.metric,state.offset);
    if (table.columns.some(c=>c.key==='record') || table.rows.some(row=>/ · Record \d+$/.test(row.name)))
      hint.textContent+=' Record numbers distinguish people with matching names in this report only. They may change with the date range or your access.';
    const title = daily ? 'Daily statistics' : state.group === 'teacher' ? 'Teacher statistics' : groups[state.group];
    const interactive = daily || state.group==='teacher' || matrix;
    const open = row=>showDetails(summary,row,daily);
    if (interactive) table.fields[0][2] = row=>button(daily ? row.date : row.name,()=>open(row),'roster-link');
    ctx.status(!start.value || !state.to || start.validity?.valid === false || end.validity?.valid === false ?
      'Choose both dates from 2000 to 2099.' : start.value > state.to ? 'Choose an end date on or after the start.' :
      reports ? table.rows.length+' dates with reports' :
      annual ? 'Annual R through '+state.to+' · '+table.rows.length+' teachers' :
      details.length+' saved dates · '+totals.length+' teachers · '+
      (onlyCompleted ? 'Completion unavailable' : countedDates+' published dates') +
      (unknown ? ' · '+unknown+' invalid, uncertain or duplicate duty records excluded' : ''));
    ui.render(onlyCompleted && !mode.hidden ? 'Completion unavailable' : title,table.rows,table.fields,{
      columns:table.columns,
      exportHint:(onlyCompleted && !mode.hidden ? unavailable+' ' : '')+'Export All includes the full report. Export Visible includes all matching rows across pages and only the displayed columns.',
      onVisibleRows(rows, records) {
        results.replaceChildren();
        pageRows(pager,rows,records);
        if (rows.length < table.rows.length) pager.append(clearFilters);
        if (!rows.length) {
          results.append(el('p','No matching records. Check the dates and filters.','hint'));
          return;
        }
        if (!interactive) return;
        const partial=rows.some(r=>r.partial);
        const sum = key=>rows.reduce((n,r)=>n+(r.partial?.[key] ?? (r[key] || 0)),0);
        const block = el('div',null,'toolbar');
        block.style.columnGap = '1.5rem';
        block.style.fontVariantNumeric = 'tabular-nums';
        function total(key,label) {
          const item = el('span');
          item.append(el('strong',sum(key)), ' '+label);
          block.append(item);
        }
        total('absentDays',sum('absentDays')===1 ? 'timetable absence day' : 'timetable absence days');
        total('absent',sum('absent')===1 ? 'known timetable period absent' : 'known timetable periods absent');
        if (sum('unknownDays')) total('unknownDays',sum('unknownDays')===1 ?
          'teacher day with unknown periods' : 'teacher days with unknown periods');
        const prefix=partial ? 'known ' : '';
        if (partial && !sum('relief')) block.append(el('span','Cover and R unavailable'));
        else if (partial || rows.some(r=>r.relief!=='')) {
          total('relief',prefix+(sum('relief')===1 ? 'cover period' : 'cover periods'));
          total('combined',prefix+'combined');
          total('charged',prefix+'R used');
        } else block.append(el('span',onlyCompleted ? 'Completion unavailable' : 'No published duties recorded'));
        const plot = el('section');
        plot.setAttribute('aria-label', daily ? 'Daily activity chart' : 'Teacher activity chart');
        const toggle = button('Show chart',()=>{
          state.chartOpen = !state.chartOpen;
          updateChart();
        });
        function updateChart() {
          plot.hidden = !state.chartOpen;
          toggle.textContent = state.chartOpen ? 'Hide chart' : 'Show chart';
          toggle.setAttribute('aria-expanded',String(!!state.chartOpen));
          if (state.chartOpen) chart(plot,rows,daily,open,state);
          else plot.replaceChildren();
        }
        updateChart();
        block.append(toggle);
        results.append(block,plot);
      },
    });
  }
  draw();
}
