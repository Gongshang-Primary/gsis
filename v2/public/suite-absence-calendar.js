import { installTableScroll } from './table.js';
import { pendingReceipt, uncertainReport } from './roster-reports.js';
import { privateDialog, receiptButton, instructionEvidence } from './report-evidence.js';
import { button, el, modal } from './ui.js';
import { form, pick, plusDays, today } from './suite-calendar-ui.js';
import { absenceOverlap } from './absence-periods.js';
import { reportClockPanel, selectedHours } from './roster-report-hours.js';
import { periodTime } from './roster-period-time.js';
import { reviewHours } from './roster-issued-hours.js';
import { reportReview, editReportInstructions, editGeneralNote, savedInstructions } from './report-review.js';
import { editOwnArrangements } from './report-proposals.js';
import { mergeImpact, reviewMerge } from './report-merge.js';
import { proposalPanel } from './roster-exchange.js';
import { matchesReviewedLesson, combinationMatches, combinationLabel, lessonLabel } from './roster-arrangements.js';
import { confirmationReview, eligibleRelief, previewRelief, reportedAway } from './roster-confirm.js';
import { typePeriods, validateAbsenceType, requiresReasonDetail } from './roster-rules.js';
import { download, excelExport } from './excel.js';
import { display, periods } from './suite-roster-policy.js';

const cancellationLimit = 366;
const dateText = (date) =>
  new Date(date).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }) +
  ' (' +
  new Date(date).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }) +
  ')';

function field(label, input) {
  const wrapper = el('label', label);
  wrapper.append(input);
  return wrapper;
}

// Keep typed fragments separate from the address committed to the absence.
function teacherPicker(input, ctx, existing = '', draft) {
  if (input.readOnly || (!draft && !ctx.absenceContacts?.length)) return;
  const contacts = ctx.absenceContacts || [];
  const matches = el('div', null, 'absence-matches');
  const hint = el('small', null, 'hint');
  hint.setAttribute('aria-live', 'polite');
  input.autocomplete = 'off';
  input.placeholder = draft ? 'Search and add teachers' : 'Name, school alias or email';
  input.closest('label').after(hint, matches);
  const choices = () => [...matches.querySelectorAll('button')];
  const chips = el('div', null, 'report-teacher-chips');
  if (draft) {
    draft.teachers ??= [];
    matches.after(chips);
    renderChips();
  }
  const selected = email => draft?.teachers.some(person => person.email === email);
  function renderChips() {
    input.required = draft.teachers.length === 0;
    chips.replaceChildren();
    for (const person of draft.teachers) {
      const remove = button(person.name + ' ×', () => {
        draft.teachers = draft.teachers.filter(item => item.email !== person.email);
        renderChips();
        change(input.value);
      });
      remove.title = person.email;
      remove.setAttribute('aria-label', 'Remove ' + person.name + ' · ' + person.email);
      chips.append(remove);
    }
  }
  function choose(person) {
    if (draft && !selected(person.email) && contacts.filter(item => item.email === person.email).length <= 1) {
      draft.teachers.push({ name: person.name, email: person.email });
      renderChips();
      change('');
    } else change(person.email);
  }
  function offer(person) {
    if (!selected(person.email))
      matches.append(button(person.name === person.email ? person.email : person.name + ' · ' + person.email, () => choose(person)));
  }
  function change(value) {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  }
  function search() {
    const q = input.value.trim().toLowerCase();
    const address = q.includes('@') ? q : q + '@gsps.edu.sg';
    const exact = contacts.filter((person) => person.email === address);
    matches.replaceChildren();
    input.setCustomValidity('');
    if (selected(address)) {
      hint.textContent = 'Already selected. Clear the search or choose another teacher.';
      return;
    }
    if (exact.length === 1) {
      if (draft && document.activeElement === input) offer(exact[0]);
      hint.textContent = exact[0].name + ' · ' + address;
      return;
    }
    if (!exact.length && (address === ctx.user.email || address === existing)) {
      if (draft && document.activeElement === input) offer({ name: ctx.user.name || address, email: address });
      hint.textContent = address;
      return;
    }
    if (!q) {
      hint.textContent = 'Find a teacher or enter a full school email.';
      return;
    }
    if (exact.length > 1) {
      hint.textContent = 'Multiple contacts use this email. Check Contacts.';
      input.setCustomValidity(hint.textContent);
      return;
    }
    if (!contacts.length && /^[a-z0-9][a-z0-9._-]*$/.test(q)) {
      hint.textContent = address;
      return;
    }
    if (/^[a-z0-9][a-z0-9._-]*@gsps\.edu\.sg$/.test(q)) {
      if (draft) offer({name:q, email:q});
      hint.textContent = 'Email not found in Contacts. Check the address before saving.';
      return;
    }
    const found = contacts.filter(({ name, email }) =>
      !selected(email) && (name.toLowerCase().includes(q) || email.split('@')[0].includes(q)),
    );
    const message = found.length
      ? 'Choose a teacher or enter a full school email.'
      : 'No match. Enter a full school email.';
    input.setCustomValidity(message);
    hint.textContent = message;
    for (const person of found) offer(person);
  }
  const container = input.closest('[data-absence-teacher]');
  if (container) {
    const buttons = el('div', null, 'report-teacher-actions');
    const clear = button('×', () => change(''));
    clear.setAttribute('aria-label', 'Clear absent teacher');
    const list = button('▾', () => {
      if (matches.childElementCount) matches.replaceChildren();
      else for (const person of contacts) offer(person);
      input.focus();
    });
    list.setAttribute('aria-label', 'Show teachers');
    buttons.append(clear, list);
    container.classList.add('report-teacher-picker');
    container.append(buttons);
    container.addEventListener('focusout', event => {
      if (!container.contains(event.relatedTarget)) matches.replaceChildren();
    });
  }
  input.addEventListener('input', search);
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape' && matches.firstChild) {
      e.preventDefault();
      matches.replaceChildren();
    } else if (e.key === 'ArrowDown' && matches.firstChild) {
      e.preventDefault();
      matches.firstChild.focus();
    } else if (e.key === 'Enter' && matches.childElementCount === 1) {
      e.preventDefault();
      matches.firstChild.click();
    }
  });
  matches.onkeydown = (e) => {
    if (!['ArrowUp', 'ArrowDown', 'Escape'].includes(e.key)) return;
    e.preventDefault();
    const buttons = choices();
    const next = buttons.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1);
    (e.key === 'Escape' ? input : buttons[next] || input).focus();
    if (e.key === 'Escape') matches.replaceChildren();
  };
  search();
  if (draft) return people => {
    draft.teachers = people;
    renderChips();
    change('');
  };
}

function dateField(date, label, min = '2000-01-01') {
  const input = el('input');
  Object.assign(input, { type: 'date', value: date, min, max: '2099-12-31', required: true });
  input.setAttribute('aria-label', label);
  return input;
}

const timeLabel = row => row.periods?.length
  ? row.periods.map(p => 'P' + p).join(', ')
  : row.start ? row.start + ' to ' + row.end : 'All day';

const rowLabel = row => row.date + ' ' + row.email + ' · ' + timeLabel(row);
const needsRelief = row => row.reliefRequired !== false;

// A fresh, single date snapshot. Never use a filtered page or substitute today's
// bell times for a legacy report. Each instruction gets its own Excel cell.
function reconciliation(ctx,date) {
  const control=button('Download duty register',async()=>{
    control.disabled=true;
    try {
      const result=await ctx.intakeRegister(date);
      if (!control.isConnected || result.date!==date) return;
      const {rows,revision,checked}=result;
      const sgt=value=>new Date(value).toLocaleString('en-SG',{timeZone:'Asia/Singapore'});
      const periods=[...new Set(rows.flatMap(r=>r.plan?.filter(i=>i.text).map(i=>i.period) || []))].sort((a,b)=>a-b);
      const columns=[
        ['Date',()=>date],['Revision',()=>revision],['Checked SGT',()=>sgt(checked)],
        ['Active reports',()=>rows.length],['Report ID',r=>r.id],['Absentee',r=>r.email],
        ['Absent for',r=>r.id ? timeLabel(r) : 'No active reports'],
        ['Saved hours SGT',r=>r.periods?.length ? r.periods.map(p=>'P'+p+' '+(r.periodTimes?.[p] || 'Check hours')).join('\n') : r.id ? timeLabel(r) : ''],
        ['Relief required',r=>r.id ? needsRelief(r) ? 'Yes' : 'No' : ''],
        ['Reported by',r=>r.by],['Reported SGT',r=>r.at && sgt(r.at)],
        ['Edited by',r=>r.editedBy],['Edited SGT',r=>r.editedAt && sgt(r.editedAt)],
        ['General note',r=>r.generalNote],['Instructions omitted',r=>r.instructionsNA ? 'Yes' : ''],
        ...periods.map(p=>['P'+p+' instructions',r=>r.plan?.find(i=>i.period===p)?.text]),
      ].map(([label,value])=>({label,value}));
      await download('Absences '+date,columns,rows.length ? rows : [{}]);
      ctx.status('Duty register · '+date+' · '+rows.length+' active reports · revision '+revision);
    } catch(error) { ctx.status(error.message); }
    finally { control.disabled=false; }
  });
  return control;
}
const reasonDetail = row => (row.otherReason || '').trim();
const sameDetails = (a,b) => needsRelief(a) === needsRelief(b) && reasonDetail(a) === reasonDetail(b);
const reportDetails = row => (needsRelief(row) ? 'Relief required' : 'No relief required') +
  ' · ' + (reasonDetail(row) || 'No reason detail');

// A merge is one reviewed edit to one authorised record. Never split a range
// or turn a mixture of clock times and periods into an all-day absence.
export function reviewAbsence(entries, input, starts) {
  const alias = input.alias.trim().toLowerCase();
  const target = alias.includes('@') ? alias : alias + '@gsps.edu.sg';
  const until = input.until || input.date;
  const related = entries.filter(row => row.date >= input.date && row.date <= until && row.email === target);
  const overlaps = selection => related.filter(row => row.id !== selection.id &&
    (starts || !row.periods) && absenceOverlap(row, selection, starts));
  const conflicts = overlaps(input);
  const old = conflicts[0];
  if (conflicts.length !== 1 || input.id || input.aliases || until !== input.date || old.typeId !== input.typeId ||
    !!old.periods !== !!input.periods || !sameDetails(old,input)) return { conflicts };
  // Extend only this calendar record. The server retains its private details
  // and plan. Draft notes and colleague choices need a separate lesson review.
  const edit = {alias:input.alias, date:input.date, ...(input.typeId ? {typeId:input.typeId} : {})};
  let duplicate, merge;
  if (old.periods) {
    duplicate = old.periods.length === input.periods.length && input.periods.every(p => old.periods.includes(p));
    if (input.periods.some(p => !old.periods.includes(p)))
      merge = { ...edit, id:old.id, periods:[...new Set([...old.periods,...input.periods])].sort((a,b)=>a-b) };
  } else {
    duplicate = (old.start || '') === input.start && (old.end || '') === input.end;
    if (old.start && (!input.start || input.start < old.start || input.end > old.end))
      merge = { ...edit, id:old.id, start:input.start < old.start ? input.start : old.start,
        end:!input.end || input.end > old.end ? input.end : old.end };
  }
  if (merge) {
    // A bell change can bring a previously saved period into conflict with
    // another clock entry, even if the newly requested periods are clear.
    const additional = overlaps(merge);
    const unknown = starts ? [] : related.filter(row => row.periods);
    if (unknown.length) return {conflicts:[old,...additional,...unknown],timingsUnavailable:true};
    if (additional.length) return {conflicts:[old,...additional]};
  }
  return {conflicts,duplicate,merge};
}

// Keep the original command only in memory. reporter() owns the request ID.
// Changing a form must never silently replace a save of unknown outcome.
export function reportSubmitter(ctx) {
  const displayed=ctx.periodStarts && {...ctx.periodStarts};
  let original;
  async function send() {
    try {
      await ctx.save({ absenceEntry: original });
      original = undefined;
    } catch (err) {
      if (!uncertainReport(err)) {
        original = undefined;
        throw err;
      }
      throw Error('Save unconfirmed. Retry the same report to check its receipt.');
    }
  }
  return {
    pending: () => !!original,
    async save(input) {
      if (original) throw Error('Retry the same report before changing it.');
      if (input.date<today() || (input.id && ctx.data?.absenceCalendar?.find(row=>row.id===input.id)?.date<today()))
        throw Error('Past absence reports are view only. Review the date.');
      if (displayed && input.periods &&
          JSON.stringify(selectedHours(input.periods,displayed)) !== JSON.stringify(selectedHours(input.periods,ctx.periodStarts)))
        throw Error('School bell times changed. Refresh and review the selected periods before saving.');
      original = structuredClone(input);
      await send();
    },
    async retry() {
      if (!original) throw Error('No pending report.');
      await send();
    },
  };
}

// v0.9's record table, with V2's existing Excel writer and scoped data.
function records(container, name, rows, columns, { school, actions, remove, view = {}, exportHint, scope }) {
  const panel = el('section', null, 'ops-table-panel');
  const tools = el('div', null, 'ops-toolbar'),
    search = el('input');
  search.type = 'search';
  search.placeholder = 'Search entries';
  search.value = view.search || '';
  const searchField = field('Search', search);
  searchField.className = 'ops-search';
  const filters = view.filters || {},
    selected = new Set();
  let page = view.page || 0,
    size = view.size || (school ? 50 : 15),
    sort = columns.find(c => c.label === view.sort) || columns[0],
    direction = view.direction || 1,
    found = [];
  const matching = el('p',null,'hint');
  if (actions) {
    matching.setAttribute('role','status');
    exportHint='Export Visible includes all matching pages. Export All includes every report in '+scope+'.';
  }
  const exportButton = excelExport({
    name,
    columns,
    rows,
    exportHint,
    sheet: { visibleRows: () => found, visibleColumns: () => columns },
  });
  exportButton.textContent = 'Download Excel';
  exportButton.className = 'primary';
  tools.append(exportButton);
  if (school) {
    const sizes = pick('Entries per page', ['50', '100', '150', '200'], String(size), (value) => {
      size = Number(value);
      page = 0;
      draw();
    });
    tools.append(field('Entries per page', sizes));
  }
  tools.append(searchField);
  const selection = el('div', null, 'ops-toolbar ops-selection-bar');
  const selectedCount = el('span'),
    clear = button('Clear selection', () => {
      selected.clear();
      draw();
    });
  const del = button('Delete selected', () => remove([...selected]), 'ops-danger');
  selectedCount.setAttribute('role','status');
  selection.append(
    button('Select all matching entries', () => {
      for (const row of found) if (row.date>=today()) selected.add(row);
      draw();
    }),
    clear,
    selectedCount,
    del,
  );
  const scroll = el('div', null, 'ops-record-scroll'),
    table = el('table', null, 'ops-record-table');
  table.setAttribute('aria-label', name);
  const header = table.createTHead(),
    title = header.insertRow();
  const filterRow = !school && header.insertRow();
  if (filterRow) filterRow.className = 'ops-filter-row';
  if (remove) title.append(el('th', 'Select'));
  if (school) title.append(el('th', '#'));
  if (filterRow && remove) filterRow.append(el('th'));
  for (const column of columns) {
    const th = el('th');
    const toggle = button(column.label, () => {
      direction = sort === column ? -direction : 1;
      sort = column;
      page = 0;
      draw();
    });
    const arrow = el('span', '↕');
    arrow.setAttribute('aria-hidden', 'true');
    toggle.append(arrow);
    th.append(toggle);
    title.append(th);
    column.heading = th;
    if (filterRow) {
      const input = el('input');
      input.type = 'search';
      input.placeholder = 'Filter';
      input.value = filters[column.label] || '';
      input.setAttribute('aria-label', 'Filter ' + column.label);
      const cell = el('th');
      cell.append(input);
      filterRow.append(cell);
      input.oninput = () => {
        filters[column.label] = input.value;
        reset();
      };
    }
  }
  if (actions) {
    title.append(el('th', 'Action'));
    if (filterRow) filterRow.append(el('th'));
  }
  const body = table.createTBody();
  const pagination = el('div', null, 'ops-pagination'),
    count = el('span'),
    number = el('span');
  const prev = button('Previous', () => {
      page--;
      draw();
    }),
    next = button('Next', () => {
      page++;
      draw();
    });
  const nav = el('div');
  nav.append(prev, number, next);
  pagination.append(count, nav);
  scroll.append(table);
  installTableScroll(scroll, table);
  panel.append(tools);
  if (actions) panel.append(matching);
  if (remove) panel.append(selection);
  panel.append(scroll, pagination);
  container.append(panel);
  function update() {
    const tooMany = selected.size > cancellationLimit;
    selectedCount.textContent = selected.size + ' selected' +
      (tooMany ? '. Select up to ' + cancellationLimit + ' at a time. Narrow your search or untick entries.' : '');
    del.disabled = !selected.size || tooMany;
  }
  function reset() {
    page = 0;
    selected.clear();
    draw();
  }
  search.oninput = reset;
  function draw() {
    const query = search.value.trim().toLowerCase();
    for (const col of columns)
      col.heading.setAttribute(
        'aria-sort',
        col === sort ? (direction === 1 ? 'ascending' : 'descending') : 'none',
      );
    found = rows.filter(
      (row) =>
        columns.every((c) =>
          c
            .value(row)
            .toLowerCase()
            .includes((filters[c.label] || '').toLowerCase()),
        ) &&
        (!query || columns.some((c) => c.value(row).toLowerCase().includes(query))),
    );
    if (actions) matching.textContent='Matching reports · '+found.length+' of '+rows.length+'. '+exportHint;
    const key = (row) => sort.sortValue?.(row) ?? sort.value(row);
    found.sort((a, b) => direction * key(a).localeCompare(key(b), 'en', { numeric: true }));
    page = Math.min(page, Math.max(0, Math.ceil(found.length / size) - 1));
    // Keep view preferences only. Never keep old report rows or selected IDs.
    Object.assign(view, { page, size, sort: sort.label, direction, search: search.value, filters });
    const start = page * size;
    body.replaceChildren();
    for (const [i, row] of found.slice(start, start + size).entries()) {
      const tr = body.insertRow();
      if (row.date < today()) tr.className = 'ops-past';
      if (remove) {
        const box = el('input');
        box.type = 'checkbox';
        box.disabled = row.date<today();
        box.checked = selected.has(row);
        box.setAttribute('aria-label', 'Select ' + rowLabel(row));
        box.onchange = () => {
          if (box.checked) selected.add(row);
          else selected.delete(row);
          update();
        };
        tr.insertCell().append(box);
      }
      if (school) tr.insertCell().textContent = start + i + 1;
      for (const col of columns) tr.insertCell().textContent = col.value(row);
      if (actions) tr.insertCell().append(actions(row));
    }
    if (!found.length) {
      const cell = body.insertRow().insertCell();
      cell.colSpan = title.cells.length;
      cell.textContent = 'No matching entries.';
    }
    count.textContent = found.length
      ? 'Showing ' +
        (start + 1) +
        ' to ' +
        Math.min(start + size, found.length) +
        ' of ' +
        found.length +
        ' entries'
      : '0 entries';
    number.textContent = page + 1 + ' / ' + Math.max(1, Math.ceil(found.length / size));
    prev.disabled = page === 0;
    next.disabled = start + size >= found.length;
    update();
  }
  draw();
  return () => selected.size > 0 || !!panel.querySelector('details[open]');
}

const managesDraft = ({user,data},date) => user.role==='admin' ||
  (['power','user'].includes(user.role) && !!data.onDuty?.[date]?.includes(user.email));

// A single date review is a projection. Never reconstruct missing dates
// or let a Power user's access to reports grant access to private drafts.
export function dailyAssignments(ctx,date) {
  const {data,user}=ctx;
  if (data.reviewDate && data.reviewDate!==date) return null;
  const manager=managesDraft(ctx,date);
  const published=data.published?.[date];
  if (published!=null && (!Array.isArray(published) || published.some(r=>!r || r.date!=null && r.date!==date)))
    return manager ? {manager,draft:null,publication:null,issue:'Check the publication date in Assign Relief.'} : null;
  const visible=Array.isArray(published) &&
    (data.visibility?.[date] ?? ctx.rosterSummary?.[date]?.published)===true;
  if (!manager && !(user.role==='power' && visible)) return null;
  const hours=manager && reviewHours(ctx,date,published);
  // Only the fields in this table can be passed to Excel. The public copy
  // does not distinguish an unfilled period from a No relief decision.
  function project(row,publication) {
    const {period,subject,venue,cover}=row;
    const className=lessonLabel(row);
    const status=cover ? manager && row.charge===0 ? 'Combined' : 'Covered' :
      !manager ? 'No cover listed' : row.origin==='No relief' ? 'No relief' : 'Unassigned';
    return {date,period,className,subject,venue,cover,status,publication,
      ...(manager ? {absent:row.absent,issuedHours:hours.previous(period) || 'Not recorded'} : {})};
  }
  const publication=published?.map(r=>project(r,visible?'Published':'Hidden')) ?? null;
  const result={manager,visible,publication,draft:null};
  if (!manager) return result;
  const day=data.days?.[date];
  if (day?.date!==date) return {...result,issue:'No draft timetable is available for this date.'};
  let rows;
  try { rows=display(day); }
  catch { return {...result,issue:'The draft cannot be verified. Check this date in Assign Relief.'}; }
  // Compare saved identities as well as display labels. A renamed teacher
  // and two teachers sharing the same name must both show up as changes.
  const signature=r=>JSON.stringify([r.period,r.coverStaffId,r.cover,r.absent,r.className,r.subject,
    r.venue,r.origin,r.charge??1,r.members,r.groupOnly===true]);
  const prior=new Map((published || []).map(r=>[r.id,signature(r)]));
  const adjusted=new Set();
  let changedRows=0;
  const draft=rows.map(row=>{
    const match=prior.get(row.id)===signature(row);
    prior.delete(row.id);
    if (!match) changedRows++;
    const before=hours.previous(row.period), after=hours.draft(row.period);
    const changed=before && after && before!==after;
    if (changed) adjusted.add(row.period);
    return {...project(row,match && visible && !changed?'Published':'Unpublished'),
      draftHours:after || 'Unavailable',
      timeChange:!published ? 'No publication' : !before || !after ? 'Unknown' : changed ? 'Changed' : 'Unchanged'};
  });
  return {...result,draft,removed:prior.size,changedRows,changedTimes:adjusted.size,clockWarning:hours.warning,
    unassigned:draft.filter(r=>r.status==='Unassigned').length,
    unpublished:draft.filter(r=>r.publication==='Unpublished').length};
}

function assignmentReview(area,ctx,from,until,view) {
  const toolbar=el('div',null,'ops-toolbar');
  const initial=view.reliefDate>=from && view.reliefDate<=until ? view.reliefDate : from;
  const picker=dateField(initial,'Relief date',from);
  picker.max=until;
  const options=el('div',null,'ops-actions'), content=el('div');
  toolbar.append(field('Relief date',picker),options);
  area.append(toolbar,content);
  picker.onchange=()=>{if (picker.validity.valid) show(picker.value);};
  show(initial);
  function show(date) {
    view.reliefDate=date;
    options.replaceChildren();
    content.replaceChildren();
    const result=dailyAssignments(ctx,date);
    if (!result) {
      content.append(el('p','No relief assignments are available to you on '+dateText(date)+'.','hint'));
      return;
    }
    const {draft,publication,manager,visible,issue}=result;
    const choices=[];
    if (draft) choices.push(['draft','Current draft']);
    if (publication) choices.push(['published',visible?'Published roster':'Hidden publication']);
    if (manager) {
      const link=el('a','Assign Relief');
      link.href='?date='+encodeURIComponent(date)+'#assignRelief';
      options.append(link);
    }
    if (!choices.length) {
      content.append(el('p',issue || 'No relief assignments for this date.','hint'));
      return;
    }
    const source=pick('Roster view',choices,choices.some(([id])=>id===view.reliefSource)
      ? view.reliefSource : choices[0][0],id=>{view.reliefSource=id;draw(id);});
    options.prepend(field('Roster view',source));
    function draw(id) {
      const current=id==='draft';
      const label=current?'Draft':visible?'Published':'Hidden';
      content.replaceChildren(el('h3',label+' relief · '+dateText(date)));
      if (issue) content.append(el('p',issue,'ops-warning'));
      if (current) {
        const {unassigned,unpublished,removed}=result;
        const summary=el('div',null,'roster-summary');
        summary.setAttribute('aria-label','Draft totals');
        for (const [number,text] of [
          [draft.filter(r=>r.cover).length,'covered'],
          [unassigned,'unassigned'],
          [draft.filter(r=>r.status==='No relief').length,'no relief'],
          [unpublished,'unpublished'],
          [result.changedRows,result.changedRows===1?'new or changed row':'new or changed rows'],
          ...(result.changedTimes ? [[result.changedTimes,result.changedTimes===1?'period with changed hours':'periods with changed hours']] : []),
          ...(removed ? [[removed,'removed since publication']] : []),
        ]) summary.append(el('span',number+' '+text,text==='unassigned' && number?'needs-cover':''));
        content.append(summary,el('p',(!publication?'No publication yet. ':visible?'The last publication is visible. ':
          'The last publication is hidden. ')+'Review and publish changes in Assign Relief.','hint'));
      } else if (!visible) content.append(el('p','This publication is hidden from teachers.','ops-warning'));
      if (result.clockWarning) content.append(el('p',result.clockWarning,'ops-warning'));
      const columns=[
        {label:'Date',value:r=>dateText(r.date)},
        ...(manager ? [{label:'Absentee',value:r=>r.absent || ''}] : []),
        {label:'Period',value:r=>'P'+r.period},
        ...(manager ? [{label:'Last publication hours',value:r=>r.issuedHours}] : []),
        ...(current ? [{label:'Draft hours',value:r=>r.draftHours},{label:'Time change',value:r=>r.timeChange}] : []),
        ...[['cover','Relief teacher'],['className','Class / TG'],['subject','Subject'],['venue','Venue'],
          ['status','Status'],['publication','Publication']].map(([key,label])=>({label,value:r=>r[key] || ''})),
      ];
      records(content,label+' relief '+date,current?draft:publication,columns,{
        school:true,view:view.relief ??= {},
        exportHint:'Only this date and roster view are included. Export Visible includes every matching page.',
      });
    }
    draw(source.value);
  }
}

function periodPicker(starts, draft, changed, type, reportActions) {
  const node = el('div'),
    actions = el('div', null, 'ops-actions'),
    tiles = el('div', null, 'ops-periods'),
    status = el('span', null, 'hint');
  tiles.setAttribute('role', 'group');
  tiles.setAttribute('aria-label', 'Periods');
  status.setAttribute('aria-live', 'polite');
  const periods = Object.keys(starts).map(Number).sort((a, b) => a - b);
  const allowed = typePeriods(type, starts);
  // The same reason can become more restrictive after the original save.
  // Keep the old selections in the editor until the change is confirmed.
  const blocked = draft.id ? draft.periods.filter(p=>!allowed.includes(p)) : [];
  const buttons = periods.map((p) => {
    const [start, end] = periodTime(p, starts);
    const tile = button(null, () => {
      const selected = new Set(draft.periods);
      if (selected.has(p)) selected.delete(p);
      else selected.add(p);
      update(periods.filter((n) => selected.has(n)));
    }, 'ops-period');
    tile.dataset.period = p;
    tile.disabled = !allowed.includes(p);
    tile.setAttribute('aria-label', 'Period ' + p + ', ' + start + ' to ' + end);
    const times = el('small', start);
    times.append(el('br'), end);
    tile.append(el('span', 'P' + p), times);
    tiles.append(tile);
    return tile;
  });
  function update(selection) {
    const eligible = selection.filter(p=>allowed.includes(p));
    draft.periods = [...eligible,...blocked].sort((a,b)=>a-b);
    buttons.forEach((tile, i) => {
      const pressed = draft.periods.includes(periods[i]);
      tile.classList.toggle('selected', pressed);
      tile.setAttribute('aria-pressed', String(pressed));
    });
    status.textContent = eligible.length + ' of ' + allowed.length + ' selected';
    changed?.();
  }
  actions.append(
    ...(type?.allowSelectAll === false ? [] : [button('Select All', () => update(allowed), 'primary')]),
    button('Clear periods', () => update([])),
    status,
  );
  update(draft.periods || []);
  if (blocked.length) {
    const warning=el('p','This reason no longer allows '+blocked.map(p=>'P'+p).join(', ')+
      '. These periods stay marked for review. Choose another reason or cancel to keep them. '+
      'Saving will ask you to confirm their removal.','ops-warning');
    warning.setAttribute('role','status');
    node.append(warning);
  }
  if (reportActions) {
    reportActions.replaceChildren(actions);
    node.append(el('h3', 'Periods and timings'), tiles);
    return node;
  }
  node.append(el('h3', 'Periods and timings'), actions, tiles,
    el('p', 'Select every period you are unavailable, including free periods. Times are Singapore time.', 'hint'));
  return node;
}

function typePicker(types, starts, draft, changed, report = false) {
  const node = el('div');
  const info = el('p', null, 'hint');
  const picker = el('div');
  const choices = types.length ? [['', report ? 'Choose a reason' : 'Choose a type'],
    ...types.map(t => [t.id,t.label])] : [['', 'Others']];
  const label = report ? 'Reason' : 'Absence type';
  const input = pick(label, choices, draft.typeId || '', refresh);
  input.required = types.length > 0;
  const actions = report ? el('div') : null;
  const detail = el('input');
  detail.maxLength = 250;
  detail.autocomplete = 'off';
  detail.dataset.reasonDetail = '';
  detail.value = draft.otherReason || '';
  detail.oninput = () => { draft.otherReason = detail.value; };
  const specify = field('Please specify', detail);
  function refresh(id) {
    const type = types.find(t => t.id === id);
    if (report) draft.reason = type?.label || (types.length ? '' : 'Others');
    detail.required = requiresReasonDetail(type);
    specify.hidden = !detail.required && !(report && !types.length);
    detail.disabled = specify.hidden;
    if (specify.hidden || (draft.typeId && draft.typeId !== id)) {
      delete draft.otherReason;
      detail.value = '';
    }
    draft.typeId = id;
    const notes = [];
    if (type?.todayOnly) notes.push('Today only');
    if (type?.afterMinutes != null) {
      const n = type.afterMinutes;
      notes.push('Submit from ' + String(Math.floor(n / 60)).padStart(2,'0') + ':' +
        String(n % 60).padStart(2,'0') + ' Singapore time');
    }
    info.textContent = notes.join(' · ');
    info.hidden = !notes.length;
    if (starts) picker.replaceChildren(periodPicker(starts, draft, changed, type, actions));
  }
  refresh(input.value);
  if (report) {
    const row = el('div', null, 'report-reason');
    row.append(field(label,input), actions);
    node.append(row, specify, info, picker);
  } else node.append(field(label,input),specify,info,picker);
  return node;
}

// Retain the original clock form for installations without school timings.
function clockPicker(draft) {
  const times = el('div', null, 'ops-form-top'),
    start = el('input'),
    end = el('input');
  start.type = end.type = 'time';
  start.value = draft.start || '';
  end.value = draft.end || '';
  const duration = pick(
    'Absent for',
    ['Full day', ['Time range', 'Start and end time']],
    draft.mode || 'Full day',
    toggle,
  );
  const startLabel = field('Start time', start),
    endLabel = field('End time', end);
  times.append(field('Absent for', duration), startLabel, endLabel);
  function toggle() {
    const timed = duration.value === 'Time range';
    startLabel.hidden = endLabel.hidden = start.disabled = end.disabled = !timed;
    start.required = end.required = timed;
    end.setCustomValidity(
      timed && start.value && end.value && start.value >= end.value
        ? 'Enter an end time after the start time.'
        : '',
    );
  }
  toggle();
  times.oninput = () => {
    Object.assign(draft, { start: start.value, end: end.value, mode: duration.value });
    toggle();
  };
  return times;
}

export function absenceCalendar(ctx, ui, date, select, tab, until = date, draft = {}, view = {}) {
  const mine = tab === 'Mine',
    report = tab === 'Report';
  const school = !mine && !report;
  if (school && draft.until >= date) until = draft.until;
  const { email, role } = ctx.user;
  const canManage = d => role === 'power' || managesDraft(ctx,d);
  const manage = canManage(date);
  const authorized = row => ctx.user.email===email && ctx.user.role===role && ['admin','power','user'].includes(role) &&
    (row.email===email || (!mine && canManage(row.date)));
  const entries = (ctx.data.absenceCalendar || []).filter(authorized);
  const firstTime = (row) => ctx.periodStarts?.[row.periods?.[0]] || row.start || '';
  const rows = entries
    .filter((r) => mine || (r.date >= date && r.date <= until))
    .map((r) => ({
      ...r,
      time: timeLabel(r),
    }))
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || firstTime(a).localeCompare(firstTime(b)) || a.email.localeCompare(b.email),
    );

  const root = ui.tools;
  root.className =
    'ops-page roster-absence' + (report ? ' ops-report-page' : school ? ' ops-daily-page' : '');
  const title = report ? 'Report Absence' : mine ? 'Manage my absences' : 'Manage school-wide absences';
  const head = el('div', null, 'page-heading'),
    labels = el('div');
  labels.append(el('h2', title));
  head.append(labels);
  const freshness = el('div', null, 'ops-freshness');
  freshness.append(button('Refresh records', () => location.reload()));
  const receipts=ctx.reportReceipts && receiptButton(ctx);
  if (receipts) {
    const last=ctx.lastReportReceipt;
    if (last?.email===email && last.role===role) freshness.append(el('span','Saved · receipt '+last.applied));
    freshness.append(receipts);
  }
  const body = el('div');
  body.dataset.opsBody = '';
  root.replaceChildren(head, freshness, body);
  ctx.status(title);
  const refresh = () => select(date, school ? { until } : {});
  if (draft.movedDate) {
    const target=draft.movedDate;
    delete draft.movedDate;
    const notice=el('p','Absence moved outside this date range. ','banner');
    notice.append(button('Open '+target,()=>select(target)));
    body.append(notice);
  }
  const starts = ctx.periodStarts;
  const types = (ctx.data.absenceTypes || []).filter(type => type.active !== false);
  const missingPeriods = 'Select at least one period.';
  const calendarOnly = 'Timetable cover stays separate. Check Lesson cover before removing instructions. Confirmed duties and their instructions stay active until separately changed. Use Shorten or cancel to release confirmed periods.';
  function review(row) {
    if (!currentReport(row) || !managesDraft(ctx,row.date))
      return ctx.status('Access or the report changed. Refresh before reviewing relief.');
    const revision = ctx.revision;
    let preview;
    try {
      preview = previewRelief(row, ctx.data.days?.[row.date], ctx.absenceContacts || [], starts);
    } catch (error) {
      const explanation = modal('Review timetable relief');
      explanation.add(el('p', error.message));
      explanation.show();
      return;
    }
    const { staff, selected, lessons } = preview;
    const reviewed = confirmationReview(
      ctx.data.absenceCalendar.find(item => item.id === row.id), ctx.data.days[row.date], starts, preview);
    const dialog = modal('Review timetable relief');
    dialog.add(
      el('strong', staff.name + ' · ' + dateText(row.date)),
      el('p', 'Mark unavailable for ' + selected.map((p) => 'P' + p).join(', ') + ', including free periods.'),
      el('p', 'Started and previously recorded periods are excluded. This updates the timetable draft. ' +
        'Assignments and publications stay unchanged.'),
      reportClockPanel(row,starts,selected),
      el('strong', lessons.length + ' lesson periods requiring relief'),
    );
    if(row.otherReason) dialog.add(el('p','Reason details · '+row.otherReason));
    if(row.generalNote) dialog.add(el('p','General note · '+row.generalNote,'report-note'));
    if(row.instructionsNA) dialog.add(el('p','No relief instructions selected.'));
    if (row.plan?.some(item => item.staffId))
      dialog.add(el('p', 'Confirmation records proposals only. Review free period requests in Lesson cover. ' +
        'SMC must decide each combination in Assign Relief.'));
    for(const item of row.plan || []) {
      if (!lessons.some(lesson=>matchesReviewedLesson(item,lesson))) {
        dialog.add(el('p','P'+item.period+' · Lesson changed or unavailable. Its instructions and proposals cannot be applied.'));
        continue;
      }
      const name=ctx.data.days[row.date].staff.find(p=>p.id===item.staffId)?.name;
      const colleague = item.staffId && (name ? (item.combine ? 'Proposed combination with ' : 'Proposed cover by ') + name :
        'The colleague is no longer available.');
      const other = combinationLabel(item.combineDetails);
      const changed = name && item.combine && !combinationMatches(ctx.data.days[row.date], item);
      dialog.add(el('p', ['P' + item.period, item.text, colleague, other,
        changed && 'The colleague’s lesson changed or cannot be verified. Check both classes in Assign Relief.']
        .filter(Boolean).join(' · '),'report-note'));
    }
    for (const d of lessons)
      dialog.add(el('p', ['P' + d.period, lessonLabel(d), d.subject, d.venueId].filter(Boolean).join(' · ')));
    dialog.submit('Confirm relief periods', async () => {
      if (revision !== ctx.revision || !currentReport(row) || !managesDraft(ctx,row.date))
        throw Error('The roster changed. Review the latest report.');
      const saved=await ctx.save({ confirmRelief: {
        id: row.id, date: row.date, staffId: staff.id, periods: selected, confirmed: true,
      } }, {reviewed});
      await refresh();
      ctx.status(saved?.warning || 'Timetable absence saved. Review Assign Relief for ' + row.date + '.');
    });
    dialog.show();
  }
  function reviewMove(row, input, required) {
    const alias = input.alias.trim().toLowerCase();
    const address = alias.includes('@') ? alias : alias+'@gsps.edu.sg';
    const sameTeacher = address === row.email;
    if (!currentReport(row)) throw Error('The report changed. Refresh and review it again.');
    const move=!sameTeacher || input.date!==row.date;
    const effects=[];
    const changed=required!==(sameTeacher ? needsRelief(row) : true);
    if (changed) input.reliefRequired=required;
    if (sameTeacher) {
      if (changed) effects.push('Relief required will change to '+(required?'Yes.':'No.'));
      else if (move && !required) effects.push('No relief stays selected.');
      if (move && row.generalNote) effects.push('The general note moves with this teacher.');
    } else {
      effects.push(required ? 'The new teacher will require relief.' : 'The new teacher will not require relief.');
      if (row.generalNote) effects.push('The old general note will be removed.');
    }
    if (move && row.instructionsNA) effects.push('The No relief instructions choice will not move.');
    if (move && row.otherReason) effects.push('The previous reason details will not move.');
    const dropped=(row.periods || []).filter(p=>!input.periods?.includes(p));
    const removed=move ? row.periods || [] : dropped;
    if (dropped.length)
      effects.push('Periods removed from the original report · '+dropped.map(p=>'P'+p).join(', ')+'.');
    const discarded=(row.plan || []).filter(item=>!required || removed.includes(item.period));
    for (const item of discarded) effects.push('P'+item.period+' · Remove '+
      [item.text && 'lesson instructions',item.staffId && 'colleague proposal'].filter(Boolean).join(' and ')+'.');
    if (discarded.some(item=>item.staffId)) {
      const proposals=ctx.exchange?.[row.date]?.proposals || [];
      for (const proposal of proposals) {
        if (proposal.reportId!==row.id || !discarded.some(item=>item.period===proposal.period)) continue;
        if (proposal.outcome==='pending') effects.push('P'+proposal.period+' · The pending cover request will expire.');
        if (proposal.outcome==='accepted') effects.push('P'+proposal.period+' · The accepted duty stays in place.');
      }
      effects.push('Pending requests linked to removed proposals cannot be accepted. Review Lesson cover.');
    }
    const day=ctx.data.days?.[row.date];
    if ((removed.length || changed) && row.periods && day?.absences?.length) {
      const [linked]=reportedAway(day,[row],ctx.absenceContacts,starts);
      const active=day.absences.filter(a=>a.staff===linked?.staffId).flatMap(a=>periods(a.periods))
        .filter(p=>removed.includes(p) || (changed && row.periods.includes(p)));
      if (active.length) effects.push('Already on the timetable · '+active.map(p=>'P'+p).join(', ')+'.');
    }
    if (effects.length && !window.confirm((move?'Move':'Update')+' this absence for '+address+' on '+input.date+'?\n'+
        effects.join('\n')+'\n'+calendarOnly))
      throw Error('Nothing saved. Review the teacher, relief choice and date.');
  }
  function currentReport(row) {
    const {time,...saved}=row;
    const current=ctx.data.absenceCalendar?.find(item=>item.id===saved.id);
    return authorized(saved) && JSON.stringify(current)===JSON.stringify(saved);
  }
  function edit(row) {
    if ((row?.date || date)<today()) return ctx.status('Past absence reports are view only.');
    if (row && !currentReport(row)) return ctx.status('The report changed. Refresh before editing.');
    // Preserve legacy time ranges verbatim. A period entry must never silently become all day.
    if (row?.periods && !starts) return ctx.status('Period timings unavailable. Refresh before editing.');
    const selection = starts && (!row || row.periods) ? (row ? {id:row.id,periods:row.periods} : {}) : null;
    const choice = selection || {};
    if (row?.typeId && types.some(t => t.id === row.typeId)) {
      choice.typeId = row.typeId;
      if (row.otherReason) choice.otherReason = row.otherReason;
    }
    const retired=row?.typeId && !choice.typeId;
    const dateManager = row ? canManage(row.date) : manage;
    const required=pick('Is relief required?', ['Yes','No'], row && !needsRelief(row) ? 'No' : 'Yes');
    const initial = row || { email: manage ? '' : email, date };
    const command = reportSubmitter(ctx);
    const inputs = form(
      row ? 'Edit absence' : 'Record absence',
      [
        [
          'alias',
          'School alias or @gsps.edu.sg email',
          'text',
          { required: true, readOnly: mine || !dateManager, maxLength: 76, placeholder: 'e.g. tan.mei' },
        ],
        ['date', 'Absence date', 'date', { required: true, min: today(), max: '2099-12-31' }],
        ...(selection ? [] : [
          ['start', 'Start time (leave both blank for all day)', 'time'],
          ['end', 'End time', 'time'],
        ]),
      ],
      { ...initial, alias: initial.email.split('@')[0] },
      async (values) => {
        if (selection && !selection.periods.length) throw Error(missingPeriods);
        const input = { ...values, ...choice, ...(row ? { id: row.id } : {}) };
        if (!command.pending()) {
          if (retired && input.typeId===row.typeId) delete input.typeId;
          const keepRetired=retired && !input.typeId && input.date===row.date &&
            [row.email,row.email.split('@')[0]].includes(input.alias.toLowerCase());
          if (row && selection) {
            const allowed=typePeriods(types.find(type=>type.id===input.typeId),starts);
            input.periods=selection.periods.filter(p=>allowed.includes(p));
            if (!input.periods.length)
              throw Error('Select at least one permitted period or cancel to keep the saved report.');
          }
          validateAbsenceType(keepRetired ? [] : types, input, starts);
          if (row) reviewMove(row,input,required.value==='Yes');
          else if (required.value==='No') input.reliefRequired=false;
        }
        const modalForm = inputs.date.form;
        try {
          if (command.pending()) await command.retry();
          else await command.save(input);
        } finally {
          for (const child of modalForm.children)
            if (!child.classList.contains('buttons') && !child.classList.contains('error'))
              child.inert = command.pending();
          const send = modalForm.querySelector('.buttons button:last-child');
          if (send) send.textContent = command.pending() ? 'Retry same report' : 'Save absence';
        }
        if (mine || (values.date>=date && values.date<=until)) refresh();
        else if (row) select(date,{until,movedDate:values.date});
        else select(values.date);
        ctx.status('Absence saved in Roster · ' + values.date);
      },
      'Save absence',
    );
    if (types.length) {
      const available=[...types];
      if (retired) {
        choice.typeId=row.typeId;
        available.unshift({id:row.typeId,label:(row.typeLabel || 'Saved reason')+' (retired)',allowSelectAll:true});
      }
      const picker = typePicker(available, selection ? starts : null, choice);
      inputs.date.closest('label').after(picker);
      // The alias picker can switch to another teacher in a single click.
      // Never prefill a new teacher or date with the previous private reason.
      const clearDetail = () => {
        delete choice.otherReason;
        picker.querySelector('[data-reason-detail]').value = '';
      };
      inputs.alias.addEventListener('input', clearDetail);
      inputs.date.addEventListener('input', clearDetail);
    } else if (selection) inputs.date.closest('label').after(periodPicker(starts, selection));
    inputs.date.closest('label').after(field('Is relief required?',required));
    if (row) {
      inputs.alias.closest('label').after(el('p', calendarOnly, 'hint'));
      const hours=reportClockPanel(row,starts);
      if (hours) inputs.date.closest('label').after(hours);
      inputs.alias.addEventListener('input',()=>{
        const alias=inputs.alias.value.trim().toLowerCase();
        required.value=[row.email,row.email.split('@')[0]].includes(alias) && !needsRelief(row) ? 'No' : 'Yes';
      });
    }
    inputs.alias.autocapitalize = 'none';
    inputs.alias.spellcheck = false;
    teacherPicker(inputs.alias, ctx, row?.email);
  }
  function cancel(targets) {
    const label = targets.length === 1 ? 'Cancel absence' : 'Delete selected';
    const detail =
      targets.length === 1
        ? targets[0].email + ' · ' + targets[0].date + ' · ' + targets[0].time
        : 'Delete ' + targets.length + ' selected absences?';
    if (!targets.every(authorized)) return ctx.status('Access changed. Refresh Roster.');
    const command=reportSubmitter(ctx);
    const review = modal(label);
    review.add(el('p',detail));
    if (targets.length > 1) {
      const list = el('ol',null,'absence-cancel-list');
      list.tabIndex = 0;
      list.setAttribute('aria-label','Absences to cancel');
      for (const row of targets) list.append(el('li',row.date+' · '+row.email+' · '+row.time));
      review.add(list);
    }
    review.add(el('p',calendarOnly));
    const active=privateDialog(review,ctx);
    review.submit(label, async () => {
      if (!active() || !targets.every(authorized)) throw Error('Access changed. Refresh Roster.');
      if (!command.pending()) {
        if (targets.some(row=>row.date<today())) throw Error('Past absence reports are view only. Review the selection.');
        const saved = new Map((ctx.data.absenceCalendar || []).map(row=>[row.id,row]));
        for (const {time,...row} of targets)
          if (JSON.stringify(saved.get(row.id)) !== JSON.stringify(row))
            throw Error('A selected absence changed. Refresh and review the selection.');
      }
      try {
        if (command.pending()) await command.retry();
        else await command.save(targets.length === 1
          ? {id:targets[0].id,cancel:true}
          : {ids:targets.map(row=>row.id),cancel:true});
      } catch (error) {
        if (!active()) return;
        review.actions.lastElementChild.textContent=command.pending() ? 'Retry same cancellation' : label;
        if (receipts) receipts.textContent=pendingReceipt() ? 'Check last save' : 'My save receipts';
        if (command.pending())
          throw Error('Cancellation unconfirmed. Retry the same cancellation to check its receipt, or close and use Check last save before trying again.');
        throw error;
      }
      if (!active()) return;
      refresh();
      ctx.status(targets.length === 1 ? 'Absence cancelled' : targets.length+' absences cancelled');
    });
    review.show();
  }
  const dateColumn = { label: 'Date', value: (r) => dateText(r.date), sortValue: (r) => r.date };
  const columns = [
    dateColumn,
    ...(mine ? [] : [{ label: 'Absentee', value: (r) => r.email }]),
    ...(types.length || rows.some(r => r.typeLabel) ? [{ label: 'Type', value: (r) => r.typeLabel || '' }] : []),
    { label: 'Absent for', value: (r) => r.time },
    { label: 'Reported by', value: (r) => r.by || 'Not recorded' },
    {
      label: 'Reported at',
      value: (r) => r.at ? new Date(r.at).toLocaleString('en-SG', { timeZone: 'Asia/Singapore' }) : 'Not recorded',
      sortValue: (r) => r.at || '',
    },
  ];
  function viewReport(row) {
    if (!currentReport(row)) return ctx.status('The report changed. Refresh before viewing it.');
    const dialog = modal('Absence');
    for (const col of columns) dialog.add(el('p', col.label + ' · ' + col.value({...row,time:timeLabel(row)})));
    if (row.editedBy) dialog.add(el('p','Last edited by · '+row.editedBy+' · '+
      new Date(row.editedAt).toLocaleString('en-SG',{timeZone:'Asia/Singapore'})));
    const hours=reportClockPanel(row,starts);
    if (hours) dialog.add(hours);
    dialog.add(el('p','Relief required · '+(needsRelief(row)?'Yes':'No')));
    if (row.otherReason) dialog.add(el('p','Reason details · '+row.otherReason));
    dialog.add(el('p','General note · '+(row.generalNote || 'None'),'report-note'));
    if (row.plan?.length || row.instructionsNA) dialog.add(savedInstructions(row));
    instructionEvidence(dialog,ctx,row,()=>currentReport(row));
    dialog.show();
  }
  function actions(row, reviewOnly = false) {
    const choices = el('div');
    const {time,...saved}=row;
    choices.append(button('View',()=>viewReport(row)));
    if (row.date<today()) {
      choices.append(el('span','View only','hint'));
      return choices;
    }
    choices.append(button('Edit general note',()=>editGeneralNote(ctx,saved,reportSubmitter(ctx),refresh)));
    const editButton = button('Edit', () => edit(row)),
      remove = button('Delete', () => cancel([row]), 'ops-danger-text');
    remove.setAttribute('aria-label', 'Cancel absence');
    if (row.periods?.length && row.reliefRequired !== false && ctx.arrangementPreview) {
      choices.append(button('Edit relief instructions', () =>
        editReportInstructions(ctx, saved, starts, reportSubmitter(ctx), refresh)));
      if (!ctx.intakeOnly) choices.append(button('Edit own arrangements', () =>
        editOwnArrangements(ctx, saved, starts, reportSubmitter(ctx), refresh)));
    }
    if (report) {
      choices.className = 'ops-actions';
      if (!reviewOnly) choices.append(editButton, remove);
      return choices;
    }
    const menu = el('details', null, 'ops-row-menu'),
      summary = el('summary', '⋯');
    summary.setAttribute('aria-label', 'Actions for ' + rowLabel(row));
    if (!ctx.intakeOnly && school && row.periods?.length && (role === 'admin' || ctx.data.onDuty?.[row.date]?.includes(email)) &&
        eligibleRelief(row, ctx.data.days?.[row.date], ctx.absenceContacts || [], starts))
      choices.append(button('Review timetable relief', () => review(row)));
    choices.append(editButton,remove);
    menu.append(summary, choices);
    return menu;
  }
  if (mine) {
    ui.reportsBusy = records(body, 'My reported absences', rows, columns, { actions, remove: cancel, view, scope:'My reported absences' });
    return;
  }
  if (school) {
    labels.append(el('p', 'Gongshang Primary School', 'ops-school-name'));
    head.append(el('span', 'SMC', 'access-label'));
    const headingDate = el('div', null, 'ops-heading-date');
    const range = el('form', null, 'ops-absence-range'),
      start = dateField(date, 'Start date'),
      end = dateField(until, 'End date', date);
    start.onchange = () => {
      end.min = start.value;
      if (end.value < start.value) end.value = start.value;
    };
    range.append(field('Start date', start), field('End date', end), el('button', 'Apply dates'));
    range.onsubmit = (e) => {
      e.preventDefault();
      select(start.value, { until: end.value });
    };
    headingDate.append(range);
    head.append(headingDate);
    const card = el('div', null, 'ops-daily-card'),
      tabs = el('div', null, 'subnav ops-daily-tabs'),
      area = el('div');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Daily absences views');
    area.setAttribute('role', 'tabpanel');
    card.append(tabs, area);
    body.append(card);
    const teachers = button('Absent Teachers', () => show(false)),
      relief = button('Relief Assignments', () => show(true));
    let busy;
    ui.reportsBusy = () => view.assignments || start.value !== date || end.value !== until || busy?.();
    for (const tabButton of [teachers, relief]) tabButton.setAttribute('role', 'tab');
    tabs.append(teachers);
    if (!ctx.intakeOnly) tabs.append(relief);
    function show(assignments) {
      view.assignments = assignments;
      const active = assignments ? relief : teachers;
      for (const b of [teachers, relief]) {
        b.setAttribute('aria-selected', String(b === active));
        if (b === active) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      }
      area.replaceChildren();
      if (assignments) {
        assignmentReview(area,ctx,date,until,view);
      } else {
        if (ctx.intakeOnly) {
          area.append(el('p',date===until && canManage(date)
            ? 'Private duty register includes every active report and instruction for '+date+'. Compare report IDs with the previous register. Check missing or changed entries before updating Classic.'
            : 'Select one authorised date to download its duty register.', 'hint'));
          if (date===until && canManage(date)) area.append(reconciliation(ctx,date));
        } else area.append(el('p', 'All reports are listed. The duty team can review relief for matching lessons that have yet to start.', 'hint'));
        if (!ctx.intakeOnly) for (const d of Object.keys(ctx.exchange || {}).sort())
          if (d >= date && d <= until && (role === 'admin' || ctx.data.onDuty?.[d]?.includes(email)))
            proposalPanel(area, ctx, d);
        busy = records(area, title, rows, columns, { school, actions, remove: cancel, view, scope:date+' to '+until });
        if (date>=today() && canManage(date)) area.querySelector('.ops-toolbar').append(button('Record absence', () => edit(), 'primary'));
      }
    }
    show(!ctx.intakeOnly && !!view.assignments);
    return;
  }
  // After a confirmed merge, take the reporter to the currently authorised
  // editors. Never carry text or proposals from the abandoned draft into them.
  const merged = draft.mergedReport && rows.find(row => row.id === draft.mergedReport.id &&
    row.email === draft.mergedReport.email && row.date === date);
  delete draft.mergedReport;
  if (merged) {
    const panel = el('section',null,'report-review');
    panel.setAttribute('aria-label','Review merged absence');
    const title = el('h3','Review merged absence');
    title.tabIndex = -1;
    panel.append(title, el('strong',merged.email + ' · ' + date + ' · ' + merged.time),
      el('p','The draft details were discarded. Review the saved report and add any new notes or proposals separately.'),
      actions(merged,true));
    body.append(panel);
    requestAnimationFrame(() => title.focus());
  }
  const entry = el('form');
  entry.dataset.absenceForm = '';
  const top = el('div', null, 'ops-form-top');
  const alias = el('input'),
    ownAlias = email.split('@')[0];
  alias.value = manage ? (draft.alias ?? ownAlias) : ownAlias;
  alias.required = true;
  alias.readOnly = !manage;
  alias.maxLength = 76;
  alias.spellcheck = false;
  alias.autocapitalize = 'none';
  alias.setAttribute('aria-label', 'School alias or @gsps.edu.sg email');
  alias.placeholder = 'School alias or email';
  const from = dateField(date, 'Start date', today()),
    to = dateField(draft.to >= date ? draft.to : date, 'End date', date);
  const firstField = field('Start date', from),
    lastField = field('End date', to),
    endHint = el('span', dateText(to.value), 'hint');
  firstField.append(el('span', dateText(date), 'hint'));
  lastField.append(endHint);
  const teacher = el('div');
  teacher.dataset.absenceTeacher = '';
  teacher.append(field('Absent teacher(s)', alias));
  const replaceTeachers = teacherPicker(alias, ctx, '', draft);
  top.append(teacher, firstField, lastField);
  draft.reliefRequired ??= true;
  const relief = pick('Is relief required?', ['Yes','No'], draft.reliefRequired ? 'Yes' : 'No',
    value => { draft.reliefRequired = value === 'Yes'; });
  const submitLabel = "I'm not available during the above selected periods";
  const submit = el('button', submitLabel, 'primary'),
    submitRow = el('div', null, 'ops-actions'),
    error = el('p', null, 'error');
  submitRow.append(submit, el('span', 'Review relief instructions below. Nothing is saved yet.', 'hint'));
  error.setAttribute('role', 'alert');
  const hint = el('p', 'Times are Singapore time.', 'hint');
  const notice = el('p', 'You can report an absence without a timetable. The duty team reviews cover for matching lessons separately.', 'banner');
  entry.append(top, field('Is relief required?', relief), el('hr'));
  const choices = el('div', null, 'ops-actions');
  const reliefReview = reportReview(ctx, starts, dateText, draft.review ??= {});
  let mergeDialog;
  const resetReview = () => {
    mergeDialog?.close();
    mergeDialog = undefined;
    reliefReview.reset();
  };
  view.resetReview = resetReview;
  const clearError = () => { resetReview(); error.textContent = ''; choices.replaceChildren(); };
  entry.append(typePicker(types, starts, draft, clearError, true));
  if (!starts) entry.append(el('h3', 'Periods and timings'), clockPicker(draft), hint);
  if (starts) entry.append(el('p', 'Select every period you are unavailable, including free periods. Unselected periods may be assigned for relief.', 'report-info'));
  else entry.append(notice);
  entry.append(error, choices, submitRow);
  body.append(entry, reliefReview.panel);
  if (date<today()) {
    error.textContent='Past absence reports are view only. Change the start date to today or later.';
    submit.disabled=true;
  }
  if (!manage && draft.alias && ![ownAlias, email].includes(draft.alias.trim().toLowerCase())) {
    error.textContent = 'You can only report your own absence on this date.';
  }
  // A private detail belongs to the selected teachers and starting date.
  const detail = entry.querySelector('[data-reason-detail]');
  function targets() {
    const typed = alias.value.trim().toLowerCase();
    const emails = manage ? (draft.teachers || []).map(p => p.email) : [];
    if (typed) emails.push(typed.includes('@') ? typed : typed+'@gsps.edu.sg');
    return emails;
  }
  function resetPrivateReason() {
    delete draft.otherReason;
    delete draft.reasonTargets;
    detail.value = '';
  }
  function checkReasonTarget() {
    const current = targets();
    if (!draft.otherReason?.trim() || draft.reasonTargets?.some(email => current.includes(email))) return true;
    resetPrivateReason();
    return false;
  }
  entry.oninput = (event) => {
    if (event.target === detail) {
      // Editing part of an existing reason does not give consent to share
      // the rest. Only an empty field starts a fresh draft for the group.
      if (!detail.value.trim()) delete draft.reasonTargets;
      else if (!draft.reasonTargets || targets().every(address=>draft.reasonTargets.includes(address)))
        draft.reasonTargets = targets();
    }
    if (event.target === alias && (!event.isTrusted || !alias.value.trim())) checkReasonTarget();
    clearError();
    Object.assign(draft, { alias: alias.value, to: to.value });
  };
  teacher.addEventListener('focusout', event => {
    if (!teacher.contains(event.relatedTarget)) checkReasonTarget();
  });
  function selectStart(value) {
    if (value !== date) resetPrivateReason();
    draft.to = to.value === date || to.value < value ? value : to.value;
    select(value, draft);
  }
  from.onchange = () => {
    if (from.value && from.validity.valid) selectStart(from.value);
  };
  to.onchange = () => {
    endHint.textContent = to.value ? dateText(to.value) : '';
  };
  const command = reportSubmitter(ctx);
  let mergedReport;
  async function commit(input, followUp) {
    if (submit.disabled) return;
    if (!command.pending()) mergedReport = followUp;
    submit.disabled = true;
    entry.dataset.reportEditing ||= 'absence';
    entry.inert = true;
    try {
      if (command.pending()) await command.retry();
      else await command.save(input);
      if (entry.isConnected) {
        delete entry.dataset.reportEditing;
        // Opening the brief Report page completes asynchronously. Show
        // the saved date after its title has been restored.
        await select(date, mergedReport ? {mergedReport} : undefined);
      }
      ctx.status('Absence saved · ' + date + (to.value > date ? ' to ' + to.value : ''));
    } catch (err) {
      error.textContent = err.message;
    } finally {
      for (const node of entry.children)
        if (node !== error && node !== submitRow) node.inert = command.pending();
      entry.inert = false;
      submit.disabled = false;
      submit.textContent = command.pending() ? 'Retry same report' : submitLabel;
      if (command.pending()) {
        entry.dataset.reportEditing = 'pending';
        reliefReview.reset();
      }
      if (error.textContent) error.scrollIntoView({block:'nearest'});
    }
  }
  function resolveOverlap(plan, input) {
    const { conflicts, merge, duplicate } = plan;
    const saved = conflicts[0];
    error.textContent = 'An absence already covers this time on ' + dateText(saved.date) + '. ' +
      (duplicate ? 'This report is already saved.' : 'No changes saved.');
    if (plan.timingsUnavailable)
      error.textContent += ' School times are unavailable. Refresh before comparing clock and period entries.';
    else if (conflicts.some(row => !sameDetails(row,input)))
      error.textContent += ' The relief choice or reason differs. Edit the reports to keep the periods separate.';
    choices.replaceChildren(el('span', 'New report · ' + reportDetails(input)));
    for (const row of conflicts) {
      const line = el('div', null, 'ops-actions');
      line.append(el('strong', row.email + ' · ' + row.date + ' · ' + timeLabel(row)),
        el('span', 'Existing report · ' + reportDetails(row)),
        button('Edit existing', () => edit(row)));
      choices.append(line);
    }
    const impact = mergeImpact(saved,draft.review);
    choices.append(button('Keep existing', () => {
      if (impact.discard.length && !window.confirm('Keep the existing report and discard these drafts?\n' +
          impact.discard.join('\n'))) return;
      delete entry.dataset.reportEditing;
      select(date);
      ctx.status('Existing report kept. No changes saved.');
    }), button('Edit new report', () => { clearError(); from.focus(); }));
    if (!merge) return;
    const preview = el('div', null, 'ops-actions');
    const before = JSON.stringify(saved), revision = ctx.revision, timings = JSON.stringify(starts);
    function checkMerge() {
      const current = reviewAbsence((ctx.data.absenceCalendar || []).filter(authorized),
        {...input,alias:merge.alias},ctx.periodStarts);
      if (!preview.isConnected || command.pending() || date < today() || revision !== ctx.revision ||
          timings !== JSON.stringify(ctx.periodStarts) || JSON.stringify(current.conflicts[0]) !== before ||
          JSON.stringify(current.merge) !== JSON.stringify(merge))
        throw Error('The report or timetable changed. Refresh before merging.');
      validateAbsenceType(ctx.data.absenceTypes,{...merge,otherReason:saved.otherReason || ''},ctx.periodStarts);
    }
    preview.append(el('span', 'Merged report · ' + timeLabel(merge)), button('Merge into existing', () => {
      try {
        checkMerge();
        mergeDialog = reviewMerge({saved,input,merge,impact,timeLabel,starts,save:() => {
          checkMerge();
          return commit(merge,impact.discard.length ? {id:saved.id,email:saved.email} : undefined);
        }});
      } catch (err) {
        error.textContent = err.message;
      }
    }, 'primary'));
    choices.append(preview);
  }
  entry.onsubmit = async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    if (command.pending()) return commit();
    if (date<today()) {
      error.textContent='Past absence reports are view only. Change the start date to today or later.';
      return;
    }
    clearError();
    if (!checkReasonTarget()) {
      error.textContent = 'The teacher changed. Review the reason details before submitting.';
      return;
    }
    const teachers=manage ? [...(draft.teachers || [])] : [];
    const typed=alias.value.trim().toLowerCase();
    const address=typed.includes('@') ? typed : typed+'@gsps.edu.sg';
    if(typed && !teachers.some(p=>p.email===address))
      teachers.push({email:address,name:ctx.absenceContacts?.find(p=>p.email===address)?.name || typed});
    if(!teachers.length){error.textContent='Choose an absent teacher.';return;}
    const target=teachers[0].email, who=teachers.length===1 && typed ? typed : target;
    if (starts && !draft.periods.length) {
      error.textContent = missingPeriods;
      return;
    }
    const values = starts ? { periods: draft.periods }
      : draft.mode === 'Time range' ? { start: draft.start, end: draft.end } : { start: '', end: '' };
    if (types.length) {
      values.typeId = draft.typeId;
      try {
        validateAbsenceType(types, { ...values, date, until: to.value, otherReason:draft.otherReason || '' }, starts);
      } catch (err) {
        error.textContent = err.message;
        return;
      }
    }
    if (to.value > plusDays(date, 365)) {
      error.textContent = 'Report up to 366 calendar days at a time.';
      return;
    }
    const dates = [];
    for (let d = date; d <= to.value; d = plusDays(d, 1)) {
      if (teachers.some(p=>p.email!==email) && !canManage(d)) {
        error.textContent = 'You can only report your own absence on ' + dateText(d) + '.';
        return;
      }
      dates.push(d);
    }
    const range = dates.length > 1 ? { until: to.value } : {};
    if (dates.length * teachers.length > 366) {
      error.textContent = 'Submit up to 366 teacher dates at a time.';
      return;
    }
    const input = { alias: who, date, ...values, ...range };
    if(draft.reliefRequired===false) input.reliefRequired=false;
    if(draft.otherReason?.trim()) input.otherReason=draft.otherReason.trim();
    if(teachers.length>1) input.aliases=teachers.map(p=>p.email);
    const reports=(ctx.data.absenceCalendar || []).filter(authorized);
    const conflicts=[];
    for (const person of teachers) {
      const plan=reviewAbsence(reports,{...input,alias:person.email},starts);
      if (!plan.conflicts.length) continue;
      if (teachers.length===1) return resolveOverlap(plan,input);
      for (const row of plan.conflicts) conflicts.push({person,row});
    }
    if (conflicts.length) {
      error.textContent=conflicts.length+' overlapping '+(conflicts.length===1?'absence':'absences')+
        '. Check every listed teacher and date. Nothing saved.';
      const list=el('ul');
      list.setAttribute('aria-label','Conflicting reports');
      for (const {person,row} of conflicts) {
        const item=el('li',null,'ops-actions');
        item.append(el('strong',[person.name,person.email,row.date,timeLabel(row)].join(' · ')),
          button('View',()=>viewReport(row)),button('Edit existing',()=>edit(row)));
        list.append(item);
      }
      choices.append(list);
      const blocked = new Set(conflicts.map(({person}) => person.email));
      const remaining = teachers.filter(person => !blocked.has(person.email));
      if (replaceTeachers && remaining.length) {
        const revision = ctx.revision;
        const kept = remaining.length + (remaining.length === 1 ? ' teacher' : ' teachers');
        choices.append(button('Review remaining teachers', () => {
          const dialog = mergeDialog = modal('Change the teacher selection?');
          const span = dates.length === 1 ? date : date + ' to ' + dates.at(-1);
          dialog.add(el('p', 'Remove the following teachers from this draft for every selected date, ' + span + '.'),
            el('strong', [...blocked].join(', ')),
            el('p', 'Keep ' + kept + ' for the same dates and periods.'),
            el('strong', remaining.map(p => p.email).join(', ')),
            el('p', 'Existing reports stay unchanged. Review the remaining lessons before you submit. No absence will be saved now.'));
          dialog.submit('Keep ' + kept, () => {
            if (!list.isConnected || command.pending() || date < today() || revision !== ctx.revision ||
                !dates.every(canManage) || !conflicts.every(({row}) => currentReport(row)))
              throw Error('The selection or records changed. Cancel and check the report again.');
            mergeDialog = undefined;
            replaceTeachers(remaining);
            choices.append(el('p', 'Kept ' + kept + '. Check the selected periods and continue to review. Nothing saved.', 'hint'));
          });
          dialog.show();
        }));
      }
      choices.append(button('Edit new report',()=>{clearError();alias.focus();}));
      return;
    }
    if (input.otherReason) {
      const added = teachers.filter(person=>!draft.reasonTargets?.includes(person.email));
      if (added.length && !window.confirm('Use the existing reason details for the newly selected teachers?\n' +
          added.map(person=>person.email).join(', ') +
          '\nCancel to keep the draft and change the selection or enter a new reason.')) {
        error.textContent = 'Reason details kept. Review the teachers or clear the details and enter a new reason.';
        detail.focus();
        return;
      }
    }
    return reliefReview.show(input,target,dates,commit,teachers);
  };
  records(body, 'Absence calendar', rows, columns, { actions, scope:'this calendar view' });
}
