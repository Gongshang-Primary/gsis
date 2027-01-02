import { indexDay, fields, visibleFields, cardLines } from './roster-timetable-cells.js';
import { periodTimeLabels } from './roster-period-time.js';
import { installTableScroll } from './table.js';
import { button, el } from './ui.js';
import { pick } from './suite-calendar-ui.js';
import { excelExport } from './excel.js';
import { periods } from './suite-roster-policy.js';

const views = { teacher: 'Teacher', class: 'Class', tg: 'TG' };
const preferences = new WeakMap();
const order = new Intl.Collator('en', { numeric: true });

// Restore only presentation choices for this account in this tab. Search
// terms, selected records and lesson data stay out of browser storage.
function displaySettings(ctx) {
  const owner=ctx.user?.email;
  const cached=preferences.get(ctx);
  if (cached && cached.owner===owner) return cached;
  const key=owner && 'gsis:roster:timetable:'+owner;
  const settings={owner,type:'teacher',chosen:{},hidden:{}};
  if (key) try {
    const saved=JSON.parse(sessionStorage.getItem(key));
    if (Number.isInteger(saved?.last) && saved.last>=0 && saved.last<40) settings.last=saved.last;
    for (const type of Object.keys(views)) {
      const hidden=saved?.hidden?.[type];
      if (Array.isArray(hidden))
        settings.hidden[type]=new Set(fields(type).map(([name])=>name).filter(name=>hidden.includes(name)));
    }
  } catch { /* Storage can be blocked or stale. */ }
  settings.remember=()=>{
    if (!key) return;
    const hidden=Object.fromEntries(Object.entries(settings.hidden).map(([type,set])=>[type,[...set]]));
    try { sessionStorage.setItem(key,JSON.stringify({last:settings.last,hidden})); }
    catch { /* Session choices remain available in memory. */ }
  };
  preferences.set(ctx,settings);
  return settings;
}

function grid(row, columns, printOnly = false) {
  const sheet = el('section', null, 'week-sheet');
  const title = row.label + ' · ' + row.name + ' · ' + row.date;
  sheet.append(el('h3', title), el('p', row.fields, 'sheet-subtitle'));
  const box = el('div', null, 'table-scroll');
  const table = el('table', null, 'timetable timetable-grid');
  table.setAttribute('aria-label', title);
  const head = table.createTHead();
  const print = head.insertRow();
  print.className = 'timetable-print-title';
  const caption = el('th', title);
  caption.colSpan = columns.length;
  caption.append(el('small', row.fields));
  print.append(caption);
  const labels = head.insertRow();
  const line = table.createTBody().insertRow();
  for (const column of columns) {
    const th = el('th', column.label);
    th.scope = 'col';
    labels.append(th);
    const text = column.value(row);
    if (column.label === 'Day') {
      const day = el('th', text);
      day.scope = 'row';
      line.append(day);
    } else {
      const cell = line.insertCell();
      if (!text) cell.className = 'blank';
      for (const card of text.split('\n\n')) {
        if (!card) continue;
        if (cell.firstChild) cell.append('\n\n');
        const [subject, ...details] = card.split('\n');
        cell.append(el('strong', subject));
        if (details.length) cell.append('\n' + details.join('\n'));
      }
    }
  }
  box.append(table);
  if (!printOnly) installTableScroll(box, table);
  sheet.append(box);
  return sheet;
}

export function printPages(pages) {
  const output = el('div');
  output.id = 'rosterPrint';
  output.append(...pages);
  document.body.append(output);
  document.body.classList.add('printing-roster');
  try {
    window.print();
  } finally {
    output.remove();
    document.body.classList.remove('printing-roster');
  }
}

export function timetable({ ui, day, ctx, go, readOnly = false }) {
  if (!readOnly && ctx.user.role !== 'admin' && !ctx.data.onDuty?.[day.date]?.includes(ctx.user.email)) return;
  // Without dated lessons the directory can still supply authorised weekly
  // names. A school staff list alone is not evidence of a daily timetable.
  const index = indexDay(day.lessons.length ? day : {...day,staff:[]});
  const settings=displaySettings(ctx);
  const nav = el('div', null, 'subnav');
  nav.setAttribute('aria-label', 'Timetable pages');
  ui.tools.before(nav);
  ui.tools.classList.add('tools');
  const result = el('div', null, 'roster-timetable');
  ui.tools.after(result);
  const date = ui.tools.querySelector('input[type=date]');
  if (date) {
    const label = el('label', 'Date');
    label.append(date);
    ui.tools.append(label);
  }
  const limit = ctx.teacherPattern ? Math.max(16,index.last) : index.last;
  const max = Math.min(settings.last ?? limit, limit);
  const last = pick(
    'Last period to show',
    Array.from({ length: limit + 1 }, (_, n) => [String(n), 'P' + n]),
    String(max),
    (v) => {
      settings.last = Number(v);
      settings.remember();
      draw();
    },
  );
  // An imported day in the other week may finish later than today's lessons.
  function weekCutoff(days,maxPeriod=0) {
    let end=Math.max(maxPeriod,last.options.length-1);
    for (const day of days) {
      if (day.missing) continue;
      for (const lesson of day.lessons)
        end=Math.max(end,periods(lesson.periods).at(-1) ?? 0);
    }
    while (last.options.length<=end) {
      const n=last.options.length;
      last.add(new Option('P'+n,String(n)));
    }
    last.value=String(Math.min(end,settings.last ?? end));
    return Number(last.value);
  }
  const cutoff = el('label', 'Last period to show');
  cutoff.append(last);
  const toggles = el('div', null, 'field-toggles');
  const hasTimetable = day.lessons.length || !!ctx.teacherPattern;
  if (hasTimetable) ui.tools.append(cutoff, toggles);
  const directory=ctx.teacherPattern ?
    ctx.teacherPattern(day.date,undefined,'directory').then(result=>result.names).catch(()=>null) : null;
  if (!readOnly) ui.tools.append(button('Edit lessons', () => go('Lessons')));
  const datedSource=readOnly ? (ctx.appliedVersion ? 'Applied suspended' :
    ctx.baselineTimetable ? 'Baseline' : 'Published') : 'Working';
  function projection(type, names) {
    const chosen = visibleFields(type,settings.hidden[type]);
    const numbers = Array.from({ length: Number(last.value) + 1 }, (_, n) => n);
    const columns = [
      { label: 'Day', value: (r) => r.date },
      ...numbers.map((n) => ({ label: 'P' + n, value: (r) => r.cells[n] })),
    ];
    const rows = names.map((name) => ({
      date: day.date,
      name,
      label: datedSource + ' ' + views[type],
      fields: chosen.map(([, label]) => label).join(' / '),
      cells: numbers.map((n) =>
        (index[type].get(name).get(n) || [])
          .map(card=>cardLines(card,chosen,type).join('\n'))
          .join('\n\n'),
      ),
    }));
    return { columns, rows };
  }
  function output(type, names) {
    const { columns, rows } = projection(type, names);
    const fileColumns = [{ label: views[type], value: (r) => r.name }, ...columns];
    const excel = excelExport({
      name: datedSource + ' ' + views[type] + ' ' + day.date,
      columns: fileColumns,
      rows,
      sheet: { visibleColumns: () => fileColumns, visibleRows: () => rows },
    });
    return { print: button('Save PDF / Print', () => printPages(rows.map(row=>grid(row,columns,true)))), excel, rows, columns };
  }
  function draw() {
    const type = settings.type;
    nav.replaceChildren();
    for (const [key, label] of [
      ...Object.entries(views).map(([key, name]) => [key, name + ' timetables']),
      ['export', 'Export'],
    ]) {
      const tab = button(label, () => {
        settings.type = key;
        draw();
      });
      if (key === type) tab.setAttribute('aria-current', 'page');
      nav.append(tab);
    }
    result.replaceChildren();
    toggles.replaceChildren();
    if (!hasTimetable) {
      result.append(
        el('p', readOnly ? (ctx.appliedVersion ? 'No lessons in the applied timetable.' : 'Timetable not yet available for this date.') :
          'No timetable for this date. Use Edit lessons to add or import lessons.', 'empty-state'),
      );
      return;
    }
    if (!readOnly && !day.lessons.length) result.append(el('p','No lessons on the selected date.','hint'));
    if (type === 'export') {
      toggles.append(el('p', 'Uses the field selections for each view.', 'hint'));
      const box = el('section', null, 'export-panel');
      box.append(el('h3', 'Export all timetables'), el('p',
        (readOnly ? datedSource+' timetable · ' : 'Current roster · ') + day.date));
      for (const [key, label] of [
        ['teacher', 'All teachers'],
        ['class', 'All classes'],
        ['tg', 'All TGs'],
      ]) {
        if (!index[key].size) continue;
        const actions = el('div', null, 'tools');
        const { print, excel } = output(key, [...index[key].keys()].sort(order.compare));
        actions.append(el('strong', label), print, excel);
        box.append(actions);
      }
      if (ctx.teacherPattern && ctx.user.role==='admin' && !readOnly)
        allWeeks(box,ctx,day.date,settings.hidden,weekCutoff);
      result.append(box);
      return;
    }
    const fieldset = el('fieldset');
    fieldset.append(el('legend', 'Fields to show'));
    const hidden = (settings.hidden[type] ??= new Set());
    let tgTeachers;
    for (const [key, label] of fields(type)) {
      const checkbox = el('input');
      checkbox.type = 'checkbox';
      checkbox.checked = !hidden.has(key);
      if (key==='tgTeachers') {
        tgTeachers=checkbox;
        checkbox.disabled=hidden.has('teachers');
      }
      checkbox.onchange = () => {
        if (checkbox.checked) hidden.delete(key);
        else hidden.add(key);
        if (tgTeachers) tgTeachers.disabled=hidden.has('teachers');
        settings.remember();
        show();
      };
      const control = el('label', null, 'check');
      control.append(checkbox, label);
      fieldset.append(control);
    }
    toggles.append(fieldset);
    if (type==='teacher' && index.ambiguous.size)
      result.append(el('p','Some teachers have the same name. Check their timetable names before viewing their lessons.','ops-warning'));
    if (type !== 'teacher')
      result.append(
        el('p', 'Teaching groups are listed by class or language level. Check older single labels against the original timetable.', 'timetable-caption'),
      );
    let names = [...index[type].keys()].sort(order.compare);
    const tools = el('div', null, 'tools selection-tools');
    const picker = el('div', null, 'name-picker');
    const label = el('label', views[type]);
    const search = el('input');
    search.type = 'search';
    search.autocomplete = 'off';
    search.placeholder = 'Type part of a name';
    search.id = 'nameSearch';
    label.htmlFor = search.id;
    const choices = el('datalist');
    choices.id = 'nameOptions';
    search.setAttribute('list', choices.id);
    for (const name of names) choices.append(new Option(name, name));
    search.value = names.includes(settings.chosen[type]) ? settings.chosen[type] : '';
    search.onfocus = () => search.select();
    search.oninput = show;
    search.onkeydown = (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      const query = search.value.trim().toLowerCase();
      if (!query) return;
      const matches = names.filter((name) => name.toLowerCase().includes(query));
      if (matches.length !== 1) return;
      e.preventDefault();
      search.value = matches[0];
      show();
    };
    picker.append(label, search, choices);
    const actions = el('div', null, 'tools'),
      body = el('div');
    body.setAttribute('aria-live', 'polite');
    tools.append(picker, actions);
    result.append(tools, body);
    function show() {
      const query = search.value.trim();
      const matches = names.filter(n=>n.toLowerCase()===query.toLowerCase());
      const name = matches.includes(query) ? query : matches.length===1 ? matches[0] : null;
      actions.replaceChildren();
      if (!name) {
        body.replaceChildren(
          el('p', 'Select a ' + views[type].toLowerCase() + ' to show a timetable.', 'hint'),
        );
        return;
      }
      settings.chosen[type] = name;
      function datedActions() {
        if (!index[type].has(name)) {
          actions.append(el('span','No matching entry on the selected date.','hint'));
          return null;
        }
        const daily=output(type,[name]);
        actions.replaceChildren();
        if (ctx.teacherPattern) actions.append(el('span',datedSource+' · '+day.date,'hint'));
        actions.append(daily.print,daily.excel);
        return daily;
      }
      const daily=datedActions();
      if (!ctx.teacherPattern) {
        const {rows,columns}=daily;
        body.replaceChildren(grid(rows[0], columns));
        if (type === 'teacher') {
          const weekPanel = el('div');
          body.append(weekPanel);
          const toggle = button('Weekly timetable', async () => {
            if (toggle.getAttribute('aria-expanded') === 'true') {
              toggle.setAttribute('aria-expanded', 'false');
              weekPanel.replaceChildren();
              return;
            }
            toggle.setAttribute('aria-expanded', 'true');
            const status = el('p', 'Loading available dates…');
            weekPanel.replaceChildren(status);
            const days = await teacherWeek(ctx, day, readOnly);
            if (!status.isConnected) return;
            const available = days.filter(day=>!day.missing);
            const week = available.length && available.every(d => d.week === available[0].week) ? available[0].week : null;
            status.textContent = 'Unavailable days have no verified timetable. Print and Excel use the selected date.';
            weekPanel.append(weeklyGrid(name, week, days, ctx.periodStarts,{type,hidden,last:settings.last}));
          });
          toggle.setAttribute('aria-expanded', 'false');
          actions.prepend(toggle);
        }
        return;
      }
      const loading = el('p', 'Loading weekly timetable…', 'hint');
      body.replaceChildren(loading);
      ctx.teacherPattern(day.date,name,type).then(async ({days,week,active,comparisonSource,patternSource,maxPeriod}) => {
        if (!loading.isConnected) return;
        const opts = {type,hidden,last:weekCutoff(days,maxPeriod),patternSource};
        if (daily && daily.columns.length!==opts.last+2) datedActions();
        const panels = [];
        const suspended=day.staplerDate===day.date || (readOnly && active);
        const baseline=days.find(row=>row.date===day.date);
        // Dated exports always use the authorised day in front of us. Show
        // that same day when an edit differs from the saved weekly pattern.
        if (suspended || (week && differs(index,baseline,type,name))) {
          panels.push(weeklyGrid(name,null,[day,baseline || {date:day.date,missing:true}],ctx.periodStarts,
            {...opts,comparison:true,currentLabel:suspended ? 'Suspended' : datedSource,comparisonSource}));
        }
        if (week) {
          const pages=patternPages([name],week,days,ctx.periodStarts,opts);
          if (pages.some(page=>page.rows.some(row=>row.cells))) {
            const exports=el('div',null,'tools');
            weeklyActions(exports,day.date,pages);
            panels.push(exports);
          }
          panels.push(...pages.map(page=>renderWeekly(page)));
        }
        // An applied day may still have its original comparison without a
        // linked weekly pattern. Keep the authorised calendar dates too.
        if (!week) {
          const available = await teacherWeek(ctx,day,readOnly);
          if (!loading.isConnected) return;
          panels.push(weeklyGrid(name,null,available,ctx.periodStarts,{...opts,
            patternSource:suspended ? 'Calendar week' : undefined,last:weekCutoff(available)}));
        }
        body.replaceChildren(...panels);
        // Keep comparable periods aligned on a narrow screen.
        const panes=body.querySelectorAll('.roster-weekly-scroll');
        for (const pane of panes) pane.addEventListener('scroll',()=>{
          for (const other of panes)
            if (other!==pane && other.scrollLeft!==pane.scrollLeft) other.scrollLeft=pane.scrollLeft;
        },{passive:true});
      }).catch(() => {
        if (loading.isConnected) body.replaceChildren(...(daily?[grid(daily.rows[0],daily.columns)]:[]),
          el('p','Weekly timetable unavailable. Refresh to try again.', 'hint'));
      });
    }
    show();
    directory?.then(entries=>{
      if (!search.isConnected) return;
      if (!names.length && !entries?.[type]?.length) {
        const text=entries ? 'No '+views[type].toLowerCase()+' names in the available timetable.' :
          'Weekly timetable unavailable. Refresh to try again.';
        body.replaceChildren(el('p',text,'hint'));
        return;
      }
      if (!entries?.[type]) return;
      const combined=new Set([...names,...entries[type]]);
      if (type==='teacher') for (const name of index.ambiguous) combined.delete(name);
      if (combined.size===names.length) return;
      const previous=names;
      names=[...combined].sort(order.compare);
      choices.replaceChildren(...names.map(name=>new Option(name,name)));
      if (!search.value && document.activeElement!==search && names.includes(settings.chosen[type]))
        search.value=settings.chosen[type];
      if (!previous.includes(search.value) && names.includes(search.value)) show();
    });
  }
  draw();
}

async function teacherWeek(ctx, current, readOnly) {
  const monday = new Date(current.date);
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const days = await Promise.all(Array.from({ length: 5 }, async (_, i) => {
    const date = new Date(+monday + i * 86400000).toISOString().slice(0, 10);
    if (date === current.date) return current;
    if (!readOnly && (ctx.user.role === 'admin' || ctx.data.onDuty?.[date]?.includes(ctx.user.email))) {
      const working = ctx.data.days?.[date];
      return working?.date === date ? working : null;
    }
    // Outside a user's duty dates, only an explicit publication is eligible.
    try {
      const result = await ctx.readTimetable?.(date);
      return result?.day?.date === date ? result.day : null;
    } catch {
      return null;
    }
  }));
  return days.map((day,i)=>day || {missing:true,weekday:i+1});
}

// These rows come from authorised dates only. A missing publication must never
// look like a free day, including in a printed or exported timetable.
const weekNames = { odd:'Odd week', even:'Even week', single:'Single week' };
const dayNames = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

// Compare the lessons, independently of display settings or source order.
// Teacher reads project only the selected teacher. Class and TG reads
// include their full teaching team, identified by name rather than dated IDs.
function lessonKey(lessons,type) {
  return lessons.map(card=>JSON.stringify([
    card.subject,card.classes,card.group,card.venue || '',!!card.suspended,!!card.recess,
    type==='teacher' ? null : [...card.people].sort(),
  ])).sort().join('\n');
}

function differs(index,baseline,type,name) {
  const current=index[type].get(name);
  if (!baseline) return !!current;
  const before=indexDay(baseline)[type].get(name);
  if (!before || !current) return !!(before?.size || current?.size);
  if (before.size!==current.size) return true;
  for (const [p,cards] of current)
    if (lessonKey(cards,type)!==lessonKey(before.get(p) || [],type)) return true;
  return false;
}

export function weeklyPage(name, week, days, starts, {type='teacher',hidden,last,comparison=false,
    currentLabel='Suspended',comparisonSource='Baseline',patternSource,maxPeriod=0,sourceTimes}={}) {
  const parity = weekNames[week];
  const title = [views[type] + ': ' + name,
    comparison ? currentLabel+' timetable · '+days[0].date : parity,
    comparison ? null : patternSource].filter(Boolean).join(' · ');
  const visible=visibleFields(type,hidden);
  const rows = [];
  let end=Math.max(16,maxPeriod);
  for (const day of days) {
    if (week && day.week && day.week!==week) continue;
    const weekday = day.weekday ?? new Date(day.date).getUTCDay();
    if (!comparison && !(weekday>=1 && weekday<=5)) continue;
    const source=comparison ? (rows.length ? comparisonSource : currentLabel) : day.dayStart ? 'Day start' : '';
    const label=[source,dayNames[weekday]].filter(Boolean).join(' ');
    const row={date:day.date,label};
    rows.push(row);
    if (day.missing) continue;
    const index=day.index || indexDay(day);
    if (type==='teacher' && !index.teacher.has(name)) continue;
    const slots=index[type].get(name) || new Map();
    end=Math.max(end,index.last);
    row.cells=new Map();
    if (comparison) row.keys=new Map();
    for (const [p,lessons] of slots) {
      if (comparison) row.keys.set(p,lessonKey(lessons,type));
      row.cells.set(p,lessons.map(card=>cardLines(card,visible,type)));
    }
  }
  const times=sourceTimes ? sourceTimes.slice(0,(last ?? sourceTimes.length-1)+1) :
    Array.from({length:(last ?? end)+1},(_,p)=>periodTimeLabels(p,starts));
  return {name,type,title,parity,comparison,patternSource,fields:visible.map(([,label])=>label).join(' / '),rows,times};
}

export function renderWeekly({title,type,fields,rows,times,comparison,offset=0,sourceCaption},printOnly=false) {
  const panel=el('section',null,'roster-weekly');
  panel.append(el('h3',title));
  if (sourceCaption) {
    panel.classList.add('source-print');
    panel.append(el('p',sourceCaption));
  }
  panel.append(el('p','Fields: '+(fields || 'Lesson status')));
  if (!rows.length) {
    panel.append(el('p','No matching timetable dates.'));
    return panel;
  }
  const scroll=el('div',null,'roster-weekly-scroll');
  scroll.tabIndex=0;
  scroll.setAttribute('role','region');
  scroll.setAttribute('aria-label','Scroll '+views[type].toLowerCase()+' timetable');
  const grid=el('table');
  grid.setAttribute('aria-label',title);
  grid.style.setProperty('--period-count',times.length);
  const head=grid.createTHead();
  const time=head.insertRow(),numbers=head.insertRow();
  time.append(el('th','Time'));
  numbers.append(el('th','Day'));
  for (const [p,labels] of times.entries()) {
    const cell=el('th');
    for (const label of labels) cell.append(el('span',label));
    time.append(cell);
    const number=el('th','P'+(p+offset));
    number.scope='col';
    numbers.append(number);
  }
  const body=grid.createTBody();
  for (const {date,label,cells} of rows) {
    const row=body.insertRow();
    const day=el('th',label);
    day.scope='row';
    row.append(day);
    if (date) {
      const stamp=el('time',date);
      stamp.dateTime=date;
      day.append(stamp);
    }
    if (!cells) {
      const empty=row.insertCell();
      empty.colSpan=times.length;
      empty.textContent='Unavailable';
      continue;
    }
    for (let p=offset;p<times.length+offset;p++) {
      const cell=row.insertCell();
      if (comparison && row.sectionRowIndex===0 && rows[1]?.cells &&
          rows[0].keys.get(p)!==rows[1].keys.get(p))
        cell.append(el('small','Changed','weekly-change'));
      for (const card of cells.get(p)||[]) {
        const item=el('div');
        for (const [i,text] of card.entries()) item.append(el(i?'span':'strong',text));
        cell.append(item);
      }
    }
  }
  scroll.append(grid);
  if (!printOnly) installTableScroll(scroll,grid);
  panel.append(scroll);
  return panel;
}

export function weeklyGrid(name,week,days,starts,options) {
  return renderWeekly(weeklyPage(name,week,days,starts,options));
}

function patternPages(names,week,days,starts,options) {
  const indexed=days.map(day=>({date:day.date,week:day.week,dayStart:day.dayStart,index:indexDay(day)}));
  const result=[];
  for (const parity of week==='single'?['single']:['odd','even']) {
    const weekdays=Array.from({length:5},(_,i)=>
      indexed.find(row=>row.week===parity && new Date(row.date).getUTCDay()===i+1)
        || {missing:true,weekday:i+1});
    for (const name of names) result.push(weeklyPage(name,parity,weekdays,starts,options));
  }
  return result;
}

function weeklySheets(pages) {
  const sheets=new Map();
  for (const {name,type,parity,times,rows} of pages) {
    if (!sheets.has(parity)) sheets.set(parity,{
      name:parity,headers:[views[type],'Day','Date',...times.map((t,p)=>'P'+p+' · '+t.join(' to '))],
      widths:[28,16,16,...times.map(()=>25)],rows:[],
    });
    for (const {label,date,cells} of rows) {
      const values=cells ? times.map((_,p)=>(cells.get(p)||[]).map(card=>card.join('\n')).join('\n\n'))
        : ['Unavailable'];
      sheets.get(parity).rows.push([name,label,date,...values]);
    }
  }
  return [...sheets.values()];
}

function weeklyActions(target,date,pages) {
  const {patternSource,type,fields}=pages[0];
  const scope=patternSource==='Published week' ? 'published' : 'baseline';
  const print=button('Save '+scope+' PDF / Print',()=>printPages(pages.map(page=>renderWeekly(page,true))));
  const status=el('span',null,'hint');
  status.setAttribute('role','status');
  const excel=button('Export '+scope+' Excel',async()=>{
    excel.disabled=true;
    status.textContent='Preparing Excel…';
    try {
      const {exportTimetableWeeks}=await import('./roster-day-excel.js');
      if (!target.isConnected) return;
      await exportTimetableWeeks(date,weeklySheets(pages),[patternSource,views[type],fields].filter(Boolean).join(' · '));
      status.textContent='';
    } catch (error) { status.textContent=error.message; }
    finally { excel.disabled=false; }
  });
  target.append(print,excel,status);
}

// Fetch the authorised pattern once on demand, never one request per person.
function allWeeks(box,ctx,date,hidden,weekCutoff) {
  const hint=el('p','Use the saved baseline without suspended changes.','hint');
  hint.setAttribute('role','status');
  const downloads=el('div');
  const load=button('Show weekly exports',async()=>{
    load.disabled=true;
    hint.textContent='Loading baseline…';
    try {
      const {days,week,patternSource,maxPeriod}=await ctx.teacherPattern(date,undefined,'all');
      if (!load.isConnected) return;
      if (!week || !days.length) {
        hint.textContent='No saved weekly pattern for this date.';
        return;
      }
      const last=weekCutoff(days,maxPeriod);
      const indexes=days.map(indexDay);
      for (const [type,label] of [['teacher','All teachers'],['class','All classes'],['tg','All TGs']]) {
        const names=[...new Set(indexes.flatMap(index=>[...index[type].keys()]))].sort(order.compare);
        if (!names.length) continue;
        const actions=el('div',null,'tools');
        actions.append(el('strong',label));
        weeklyActions(actions,date,patternPages(names,week,days,ctx.periodStarts,{type,hidden:hidden[type],last,patternSource}));
        downloads.append(actions);
      }
      hint.textContent='Weekly baseline · Excludes suspended changes.';
      load.remove();
    } catch (error) { hint.textContent=error.message; load.disabled=false; }
  });
  box.append(el('h3','Weekly timetables'),hint,load,downloads);
}
