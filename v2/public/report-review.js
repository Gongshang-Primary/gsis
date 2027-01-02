import { instructionDelivery, noteCounter } from './roster-note-field.js';
import { el, button, modal } from './ui.js';
import { periodTime } from './roster-period-time.js';
import { arrangements, lessonDetails, lessonLabel, savedLessonLabel, validChoice, sameSavedLesson, canKeepArrangement } from './roster-arrangements.js';

function lessonGroup(row) {
  const values = lessonDetails(row).map(value => value.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase());
  if (values[0] === '.') values[0] = '';
  return JSON.stringify([...values,row.shared===true,row.teamIndex ?? null]);
}

export function instructionGroups(lessons, notes) {
  const result = [];
  for (const row of lessons) {
    const previous = result.at(-1)?.at(-1);
    if (previous && row.period === previous.period + 1 &&
        (notes.get(previous.period) || '') === (notes.get(row.period) || '') &&
        lessonGroup(previous) === lessonGroup(row)) {
      result.at(-1).push(row);
    } else result.push([row]);
  }
  return result;
}

function instructionTable(draft, starts, changed, intakeOnly) {
  const wrap = el('div', null, 'review-table');
  const table = el('table');
  table.setAttribute('aria-label', 'Relief instructions');
  const headers = table.createTHead().insertRow();
  const tip = el('th', 'Relief instructions');
  tip.append(el('small', 'External relief teachers may lack Shared Drive access and printing. Include links they can open.'));
  headers.append(el('th', 'Period and time'), el('th', 'Subject or TG / class / venue'), tip);
  const body = table.createTBody();
  for (const group of instructionGroups(draft.lessons, draft.notes)) {
    for (const lesson of group) {
      const row = body.insertRow();
      const period = el('th', 'P' + lesson.period);
      period.scope = 'row';
      for (const value of periodTime(lesson.period, starts)) period.append(el('small', value));
      row.append(period);
      if (lesson !== group[0]) continue;
      const details = row.insertCell();
      details.rowSpan = group.length;
      if (lesson.shared) details.append(el('small','Shared lesson'));
      if (lesson.groupName) details.append(el('strong', lesson.groupName));
      details.append(el('strong', lesson.subject || '—'), el('div', lessonLabel(lesson) || '—'),
        el('div', lesson.venue || '—'));
      const cell = row.insertCell();
      cell.rowSpan = group.length;
      const text = el('textarea');
      text.rows = Math.max(3, group.length * 2);
      text.setAttribute('aria-label', 'Instructions for P' + lesson.period +
        (group.length > 1 ? ' to P' + group.at(-1).period : ''));
      text.value = draft.notes.get(lesson.period) || '';
      text.oninput = () => {
        for (const item of group) draft.notes.set(item.period, text.value);
        changed();
      };
      cell.append(text,noteCounter(text).counter);
    }
  }
  wrap.append(table,el('p',intakeOnly ? 'Saved with your report for the duty team. No message is sent.' : instructionDelivery,'hint'));
  return wrap;
}

// Rebuild lesson previews after a start date change. Retain dated drafts
// within the reporting role, even when temporarily outside the range.
// Never reuse the general note, reviewed timetable or colleague availability.
export function retainedReview(review,canReview) {
  if (!review) return {};
  const lessons=map=>new Map([...(map || [])].filter(([key])=>{
    const [day,address]=JSON.parse(key);
    return canReview(day,address);
  }));
  const personal=new Map([...(review.personal || [])].filter(([,item])=>canReview(item.date,item.email)));
  const generalCleared=!!(review.general?.trim() || review.generalCleared);
  return {omit:review.omit===true,notes:lessons(review.notes),choices:lessons(review.choices),personal,generalCleared};
}

function planRows(drafts, omitNotes) {
  const result = [];
  for (const {date, email, lessons, selected, notes} of drafts.values()) {
    for (const lesson of lessons) {
      const {id,period} = lesson;
      const text = !omitNotes && notes.get(period)?.trim();
      const pick = selected.find(row => row.period === period);
      if (!text && !pick) continue;
      const item = {date, email, period, lessonId:id, lessonDetails:lessonDetails(lesson)};
      if (lesson.review) item.review = lesson.review;
      if (pick?.colleagueReview) item.colleagueReview = pick.colleagueReview;
      if (text) item.text = text;
      if (pick) item.staffId = pick.staffId;
      if (pick?.combine) Object.assign(item,{combine:true,combineDetails:pick.combineDetails});
      result.push(item);
    }
  }
  return result;
}

export function reportReview(ctx, starts, dateText, memory = {}) {
  const panel = el('section', null, 'report-review');
  const title = el('h3', 'Relief instructions');
  title.tabIndex = -1;
  let ticket = 0, dialog;
  // Only this open form owns drafts. A change of teacher or date must never
  // copy a note or proposal to another person, lesson or reporting group.
  const notes = memory.notes ??= new Map();
  const choices = memory.choices ??= new Map();
  const personal = memory.personal ??= new Map();
  const lessonKey = (draft,row) => JSON.stringify([draft.date,draft.email,row.id,row.period,
    draft.staffId,lessonDetails(row),row.shared===true,row.review]);

  function reset() {
    ticket++;
    dialog?.close();
    panel.replaceChildren(title, el('p', 'Select your absent periods above, then continue to review each lesson.'));
  }

  function show(input, email, dates, commit, teachers = []) {
    reset();

    const people = teachers.length ? teachers : [{name:email,email}];
    const addresses = people.map(person=>person.email).sort();
    const scope = JSON.stringify([addresses,dates]);
    // A general note belongs to the exact selection. The exclusion applies
    // to this whole report until the author explicitly switches it off.
    if (memory.scope !== scope) {
      if (memory.general?.trim()) memory.generalCleared=true;
      Object.assign(memory,{scope,general:'',generalTeachers:new Map(),noteReview:undefined});
    }
    const generalTeachers = memory.generalTeachers ??= new Map();
    const included = (day,address) => dates.includes(day) && addresses.includes(address);
    const selection = JSON.stringify([scope,input.periods,input.reliefRequired,input.start,input.end]);
    if (memory.selection !== selection) Object.assign(memory,{selection,drafts:new Map()});
    const drafts = memory.drafts;
    function remember() {
      for (const row of active.lessons) {
        const key = lessonKey(active,row);
        if (active.notes.get(row.period)?.trim()) notes.set(key,active.notes.get(row.period));
        else notes.delete(key);
      }
      describe();
    }
    const toolbar = el('div', null, 'review-tools');
    toolbar.append(title);
    function selector(label, options) {
      const field = el('label', label), select = el('select');
      select.setAttribute('aria-label',label);
      for (const [key, value] of options) select.add(new Option(value, key));
      select.onchange = load;
      field.append(select);
      toolbar.append(field);
      return select;
    }
    const teacher = people.length > 1
      ? selector('Absent teacher', people.map(person => [person.email, person.name || person.email])) : null;
    const date = selector('Absence date', dates.map(day => [day, dateText(day)]));
    function hasInstructions() {
      if (memory.general.trim() || [...personal.values()].some(row=>included(row.date,row.email))) return true;
      for (const key of notes.keys()) {
        const [day,address,,period] = JSON.parse(key);
        if (included(day,address) && input.periods?.includes(period)) return true;
      }
      return false;
    }
    const skip = button('No relief instructions', () => {
      if (!memory.omit && hasInstructions() && !window.confirm(
          'Omit instructions and notes for ' + (multiple ? 'all selected teachers and dates' : 'this absence') +
          '? Your text stays in this form. Relief arrangements are unchanged.')) return;
      memory.omit = !memory.omit;
      describe();
      panel.dispatchEvent(new Event('input',{bubbles:true}));
    });
    const own = button('Own arrangements', choose);
    toolbar.append(skip);
    if (!ctx.intakeOnly) toolbar.append(own);
    const content = el('div');
    const status = el('p', null, 'hint');
    status.setAttribute('role', 'status');
    const summary = el('p', null, 'review-summary');
    summary.setAttribute('aria-live', 'polite');
    const submit = button('Submit absence', save, 'primary');
    const note = el('label', 'General note for this absence');
    const general = el('textarea');
    general.rows = 3;
    general.value = memory.general;
    const cleared=el('small','The teachers or dates changed. The earlier general note was cleared. Enter a new note only if it applies to this selection.','ops-warning');
    if (memory.generalCleared) note.append(cleared);
    general.oninput = () => {
      memory.general = general.value;
      memory.generalCleared=false;
      cleared.remove();
    };
    general.setAttribute('aria-label','General note for this absence');
    const multiple = people.length * dates.length > 1;
    note.append(el('small','For duty review. Enter teaching instructions in the lesson table for the assigned relief teacher.'));
    if (multiple) note.append(el('small','Applies to every selected teacher and date unless you enter a separate note below.'));
    const generalCount=noteCounter(general);
    note.append(general,generalCount.counter);
    const override = el('label','Note for this teacher and date');
    const individual = el('textarea');
    individual.rows = 2;
    individual.setAttribute('aria-label','Note for this teacher and date');
    const individualCount=noteCounter(individual);
    override.append(individual,individualCount.counter);
    panel.replaceChildren(toolbar, status, content, note, override, summary, submit);
    let active;
    if ((notes.size || choices.size) && !drafts.size) {
      const reminder = el('p','Revisit each teacher and date to restore matching notes and arrangements.', 'hint');
      toolbar.after(reminder);
    }
    title.focus();
    return load();

    async function preview(day, address) {
      const result = await ctx.arrangementPreview({date:day, email:address,
        periods:input.reliefRequired===false ? [] : input.periods || [],
        ...(people.length>1 ? {batch:addresses,noteDates:dates} : {})});
      if (people.length === 1) return result;
      // Keep local unsaved choices distinct even when both teachers are
      // entering instructions for the same shared lesson.
      const absent = new Set((ctx.absenceContacts || []).filter(p=>addresses.includes(p.email))
        .map(p=>p.staplerByDate?.[day] || p.id));
      const reserved = new Set(), shared = new Set();
      for (const draft of drafts.values()) {
        if (draft.date !== day || draft.email === address) continue;
        absent.add(draft.staffId);
        for (const pick of draft.selected) {
          reserved.add(pick.staffId+'|'+pick.period);
          if (draft.lessons.some(l=>l.period===pick.period && l.shared) &&
              result.lessons?.some(l=>l.period===pick.period && l.shared && l.id===pick.lessonId))
            shared.add(pick.period);
        }
      }
      const colleagues = (result.colleagues || []).filter(c=>!absent.has(c.id)).map(c=>{
        const free = p=>!shared.has(p) && !reserved.has(c.id+'|'+p);
        return {...c,available:c.available.filter(free),combine:(c.combine || []).filter(free)};
      }).filter(c=>c.available.length || c.combine.length);
      const message = shared.size ? 'A colleague is already proposed for ' + [...shared].map(p=>'P'+p).join(', ') +
        '. Change the proposal under the other teacher.' : result.message;
      return {...result,colleagues,message};
    }

    function describe() {
      const names = (active?.selected || []).filter(pick=>validChoice(active,pick)).map(pick => {
        const colleague = active.colleagues.find(person => person.id === pick.staffId);
        return 'P' + pick.period + ' · ' + (colleague?.name || 'Colleague') + (pick.combine ? ' (combine)' : '');
      });
      summary.textContent = names.length ? 'Proposed arrangements: ' + names.join(', ') : '';
      const items = planRows(drafts,memory.omit).length;
      if (items) summary.append(el('div', items + (items === 1 ? ' period' : ' periods') +
        ' with instructions or arrangements across this report.'));
      skip.setAttribute('aria-pressed', String(!!memory.omit));
      for (const text of panel.querySelectorAll('textarea')) text.readOnly = memory.omit;
      if (memory.omit) summary.append(el('div','All instructions and general notes are excluded. Relief choices are unchanged. Select No relief instructions again to include matching text.'));
    }

    // A fresh review can invalidate every lesson reference. Keep the author's
    // text separate from editable instructions and never rebind a proposal.
    function earlierDrafts() {
      if (!active.staffId) return;
      const current = new Set(active.lessons.map(row=>lessonKey(active,row)));
      const earlier = el('details');
      const keys = [];
      for (const key of new Set([...notes.keys(),...choices.keys()])) {
        const [day,address,,period,staff,details] = JSON.parse(key);
        if (day!==active.date || address!==active.email || staff!==active.staffId ||
            !input.periods?.includes(period) || current.has(key)) continue;
        keys.push(key);
        earlier.append(el('strong','P'+period+' · '+savedLessonLabel(details)));
        if (notes.has(key)) {
          const original = el('p',notes.get(key));
          original.style.whiteSpace = 'pre-wrap';
          original.style.overflowWrap = 'anywhere';
          earlier.append(original);
        }
        if (choices.has(key)) earlier.append(el('p','Choose a colleague again.'));
      }
      if (!keys.length) return;
      earlier.prepend(el('summary','Earlier instructions excluded'),
        el('p','The lesson changed or your review expired. Check each lesson before copying any text into the new review.'));
      earlier.append(button('Discard earlier drafts',()=>{
        if (!window.confirm('Discard these earlier drafts for this teacher and date?')) return;
        for (const key of keys) {
          notes.delete(key);
          choices.delete(key);
        }
        earlier.remove();
        describe();
      }));
      content.append(earlier);
    }

    function draw() {
      own.hidden = !active.lessons.length;
      submit.disabled = false;
      status.textContent = active.message || (active.lessons.length ? '' : 'No lessons need relief instructions.');
      if (!ctx.intakeOnly && active.lessons.some(l=>l.shared))
        status.append(el('p','Shared lessons need cover only when all their teachers are confirmed absent. Each teacher can add instructions. Choose one colleague per shared period.'));
      content.replaceChildren();
      earlierDrafts();
      if (active.lessons.length) content.append(instructionTable(active, starts, remember, ctx.intakeOnly));
      describe();
    }

    async function load() {
      const current = ++ticket;
      const address = teacher?.value || people[0].email;
      const day = date.value;
      const key = day + '|' + address;
      active = undefined;
      general.disabled=people.length>1;
      individual.disabled = true;
      individual.value = '';
      individualCount.update();
      individual.oninput = () => {
        if (individual.value.trim()) personal.set(key,{date:day,email:address,text:individual.value,
          ...(active?.staffId && {reviewedStaff:active.staffId})});
        else personal.delete(key);
      };
      override.style.display = multiple || personal.has(key) ? '' : 'none';
      content.replaceChildren();
      summary.textContent = '';
      own.hidden = submit.disabled = true;
      describe();
      status.textContent = 'Checking lessons…';
      let result = {};
      const lessons=input.reliefRequired!==false && input.periods?.length;
      if ((lessons || people.length>1) && ctx.arrangementPreview) {
        try {
          result = await preview(day, address);
          if (!lessons) result={noteReview:result.noteReview};
        } catch {
          if (ticket !== current) return;
          drafts.delete(key);
          individual.disabled = false;
          individual.value = personal.get(key)?.reviewedStaff ? '' : personal.get(key)?.text || '';
          individualCount.update();
          describe();
          status.textContent = people.length>1
            ? 'Cannot check the selected teachers. Try again before adding a general note, or use No relief instructions to submit without notes.'
            : 'Lessons unavailable. You can still submit the absence without instructions.';
          content.append(button('Try again', load));
          submit.disabled = false;
          return;
        }
      }
      if (ticket !== current) return;
      general.disabled=false;
      // An unchanged email address can now refer to another teacher. Track
      // each date separately because a STAPLER day can use a local ID.
      if (input.reliefRequired === false) result.message = 'Relief is not required for this absence.';
      const changedBatch=memory.noteReview && memory.noteReview!==result.noteReview;
      if ((changedBatch || (generalTeachers.has(key) && generalTeachers.get(key).staffId !== result.staffId)) && general.value.trim()) {
        memory.general = general.value = '';
        memory.generalCleared = true;
        generalCount.update();
        note.append(cleared);
      }
      if (changedBatch) generalTeachers.clear();
      memory.noteReview=result.noteReview;
      if (result.staffId) generalTeachers.set(key,{date:day,email:address,staffId:result.staffId});
      else generalTeachers.delete(key);
      const previous = personal.get(key);
      const changedTeacher = previous?.reviewedStaff && previous.reviewedStaff !== result.staffId;
      individual.disabled = false;
      individual.value = changedTeacher ? '' : previous?.text || '';
      individualCount.update();
      if (changedTeacher) result.message = 'This teacher changed. The earlier personal note is excluded. Check the name and enter a new note if needed.';
      active = {
        email:address, date:day, staffId:result.staffId, name:result.name || people.find(p => p.email === address)?.name || address,
        lessons:[...(result.lessons || [])].sort((a,b) => a.period - b.period),
        colleagues:result.colleagues || [], message:result.message, notes:new Map(), selected:[],
      };
      for (const row of active.lessons) {
        const id = lessonKey(active,row);
        const text = notes.get(id);
        if (text) active.notes.set(row.period,text);
        const pick = choices.get(id);
        if (pick?.colleagueReview && pick.colleagueReview !== active.colleagues.find(c=>c.id===pick.staffId)?.review) {
          active.message = 'A colleague changed or is no longer available. Choose a colleague again.';
        } else if (pick) active.selected.push(pick);
      }
      drafts.set(key, active);
      draw();
    }

    function choose() {
      const current = ticket, draft = active;
      const {date, email, name, selected} = draft;
      dialog = arrangements({date, name, starts, selected,
        load: async () => {
          const result = await preview(date, email);
          if (ticket !== current || !panel.isConnected) throw Error('Review the absence again.');
          const updated = result.lessons || [];
          if (updated.length !== draft.lessons.length || draft.lessons.some(row =>
            !updated.some(next => lessonKey({...result,date,email},next) === lessonKey(draft,row))))
            throw Error('The timetable has changed. Review the absence again.');
          draft.colleagues = result.colleagues || [];
          return result;
        },
        onKeep: picks => {
          if (ticket !== current || !panel.isConnected) throw Error('Review the absence again.');
          draft.selected = picks;
          panel.dispatchEvent(new Event('input',{bubbles:true}));
          for (const row of draft.lessons) {
            const id = lessonKey(draft,row);
            const pick = picks.find(pick=>pick.period===row.period);
            if (pick) choices.set(id,pick);
            else choices.delete(id);
          }
          describe();
        },
      });
    }

    async function save() {
      if (submit.disabled || !submit.isConnected) return;
      if (dates.length > 1 && !window.confirm('Save ' + dates.length +
          ' calendar days, including weekends, for ' + people.map(p => p.name || p.email).join(', ') + '?')) return;
      const unreviewed = key => {
        const [day,address,,period] = JSON.parse(key);
        if (!included(day,address) || !input.periods?.includes(period)) return false;
        const draft = drafts.get(day+'|'+address);
        return !draft?.lessons.some(row => lessonKey(draft,row) === key);
      };
      if (input.reliefRequired !== false && !memory.omit && [...notes.keys()].some(unreviewed) &&
          !window.confirm('Some unsaved notes have no matching lesson in this review. Submit without those notes?')) return;
      const missingChoice = key => {
        const [day,address,,period] = JSON.parse(key);
        if (!included(day,address) || !input.periods?.includes(period)) return false;
        return unreviewed(key) || !drafts.get(day+'|'+address).selected.includes(choices.get(key));
      };
      if (input.reliefRequired !== false && [...choices.keys()].some(missingChoice) &&
          !window.confirm('Some arrangements no longer match the lesson or colleague. Submit without those arrangements?')) return;
      for (const draft of drafts.values()) {
        if (draft.selected.some(pick=>!validChoice(draft,pick))) {
          status.textContent = draft.name+' · '+dateText(draft.date)+': a colleague is no longer available. Open Own arrangements to remove or replace the choice.';
          return;
        }
      }
      const plan = planRows(drafts,memory.omit);
      const generalNote = !memory.omit && general.value.trim();
      if (generalNote && general.disabled) {
        status.textContent='Try again to verify the teachers for the general note, or select No relief instructions.';
        return;
      }
      const generalNotes = [];
      if (!memory.omit) for (const row of personal.values()) {
        if (!included(row.date,row.email)) continue;
        const reviewed = drafts.get(row.date+'|'+row.email);
        if (row.reviewedStaff && row.reviewedStaff !== reviewed?.staffId) {
          if (!window.confirm('A dated note no longer matches a reviewed teacher. Submit without that note?')) return;
        } else generalNotes.push(row);
      }
      panel.inert = submit.disabled = true;
      try {
        await commit({...input, ...(memory.omit ? {instructionsNA:true} : {}),
          ...(plan.length ? {plan} : {}), ...(generalNote ? {generalNote} : {}),
          ...(generalNote && generalTeachers.size ? {generalTeachers:[...generalTeachers.values()]} : {}),
          ...(generalNote && memory.noteReview ? {noteReview:memory.noteReview} : {}),
          ...(generalNotes.length ? {generalNotes} : {})});
      } catch (error) {
        status.textContent = error.message;
      } finally {
        panel.inert = submit.disabled = false;
      }
    }
  }
  reset();
  return {panel, reset, show};
}

// Compare the actor, dated access and the exact saved report before
// preparing a new command. A pending receipt always retries its own body.
export function reportGuard(ctx,row) {
  const {email,role}=ctx.user;
  const revision=ctx.revision, before=JSON.stringify(row);
  return ()=>revision===ctx.revision && email===ctx.user.email && role===ctx.user.role &&
    ['admin','power','user'].includes(role) &&
    (email===row.email || role==='admin' || role==='power' || ctx.data.onDuty?.[row.date]?.includes(email)) &&
    JSON.stringify(ctx.data.absenceCalendar?.find(r=>r.id===row.id))===before;
}
const staleReport='The report or timetable changed. Refresh before editing instructions.';

export function savedInstructions(row) {
  const content=el('section',null,'report-saved-notes');
  if (row.instructionsNA) content.append(el('p','No relief instructions selected. No teaching text or general note was saved.'));
  if (!row.plan?.length) return content;
  content.append(el('h3','Saved relief instructions'));
  for (const item of row.plan) {
    content.append(el('strong','P'+item.period+' · '+savedLessonLabel(item.lessonDetails)));
    if (item.text) content.append(el('p',item.text,'report-note'));
    if (item.staffId) content.append(el('p',item.combine?'Combination proposed':'Cover proposed'));
  }
  content.append(el('p','Check Lesson cover for the current status of any requests.','hint'));
  return content;
}

function generalField(row) {
  const general=el('textarea');
  general.rows=3;
  general.value=row.generalNote || '';
  const label=el('label','General note for this absence');
  general.setAttribute('aria-label','General note for this absence');
  label.append(general,noteCounter(general).counter);
  return {general,label};
}

function noteOnly(dialog,panel,ctx,row,command,refresh,unchanged) {
  const {general,label}=generalField(row);
  if (row.instructionsNA) panel.append(el('p','No relief instructions selected. Adding a general note will clear that choice.'));
  panel.append(label,el('p','For duty review only. Saving does not change lesson instructions, cover or arrangements. Leave blank to clear the note.','hint'));
  dialog.submit('Save general note',async()=>{
    panel.inert=true;
    try {
      if (command.pending()) await command.retry();
      else {
        if (!unchanged()) throw Error(staleReport);
        await command.save({id:row.id,generalNote:general.value.trim()});
      }
    } finally {
      panel.inert=command.pending();
      dialog.actions.lastElementChild.textContent=command.pending()?'Retry same note':'Save general note';
    }
    refresh();
    ctx.status('General note saved.');
  });
}

export function editGeneralNote(ctx,row,command,refresh) {
  const unchanged=reportGuard(ctx,row);
  if (!unchanged()) return ctx.status(staleReport);
  const dialog=modal('Edit general note');
  const panel=el('div',null,'report-review');
  dialog.add(el('strong',row.email+' · '+row.date),panel);
  noteOnly(dialog,panel,ctx,row,command,refresh,unchanged);
  dialog.show();
}

// Edit a single saved report. Only the server may carry forward a proposal.
// After confirmation the separate Lesson cover workflow owns the instructions.
export async function editReportInstructions(ctx, row, starts, command, refresh) {
  const unchanged=reportGuard(ctx,row);
  if (!unchanged()) return ctx.status(staleReport);
  const dialog = modal('Edit relief instructions', true);
  const {id, date, email, periods} = row;
  const panel = el('div', null, 'report-review');
  dialog.add(el('strong', email + ' · ' + date),panel);
  dialog.show();
  async function load() {
    panel.textContent='Checking the current timetable…';
    let view;
    try {
      if (!unchanged()) throw Error(staleReport);
      view = await ctx.arrangementPreview({reportId:id, date, email, periods});
      if (!panel.isConnected) return;
      if (!unchanged()) throw Error(staleReport);
    } catch (error) {
      if (!panel.isConnected) return;
      panel.textContent = unchanged() ? error.message : staleReport;
      if (unchanged() && (!error.status || error.status>=500)) panel.append(button('Retry',load));
      return;
    }
    if (row.plan?.length) {
      const original=el('details');
      const preview=el('div');
      original.append(el('summary','Review saved lessons and proposals'),preview);
      original.ontoggle=()=>{
        preview.replaceChildren();
        if (original.open) preview.append(unchanged() ? savedInstructions(row) : staleReport);
      };
      panel.before(original);
    }
    if (!view.lessons.length) {
      panel.replaceChildren(el('p', view.message || 'No eligible lessons.'));
      const link = el('a', 'Lesson cover');
      link.href = '?date=' + encodeURIComponent(date) + '#Lesson%20cover';
      panel.append(link);
      noteOnly(dialog,panel,ctx,row,command,refresh,unchanged);
      return;
    }
    show(view);
  }
  return load();

  function show(view) {
    const notes = new Map(), withdraw = new Set(), required = new Set();
    const choices = el('div');
    const locked = new Set(view.locked);
    for (const item of row.plan || []) {
      if (locked.has(item.period)) continue;
      const unverified = view.unverified?.includes(item.period);
      const matches = !unverified && sameSavedLesson(view, item);
      if (matches && item.text) notes.set(item.period, item.text);
      if (matches && !item.staffId) continue;
      const valid = canKeepArrangement(view, item);
      if (!valid) required.add(item.period);
      const colleague = !unverified && view.colleagues.find(c => c.id === item.staffId);
      const label = el('label', null, 'check');
      const box = el('input');
      box.type = 'checkbox';
      box.onchange = () => box.checked ? withdraw.add(item.period) : withdraw.delete(item.period);
      const title = item.staffId ? (item.combine ? 'proposed combination' : 'proposed cover') : 'old instructions';
      label.append(box, ['Withdraw P' + item.period + ' ' + title, colleague?.name,
        unverified ? 'The previous staff links could not be verified. Withdraw this item and enter any new instructions.' :
          !valid && 'The lesson or colleague changed or is unavailable.'].filter(Boolean).join(' · '));
      choices.append(label);
    }
    const {general,label}=generalField(row);
    panel.replaceChildren(el('p', 'Only lesson instructions go to relief teachers. Leave a field blank to clear it.'),
      instructionTable({lessons:view.lessons,notes}, starts, () => {}, ctx.intakeOnly), label,
      el('p', 'The general note stays with the absence report. Saving does not send a request or confirm relief.'),
      choices);
    // A report-wide omission cannot override started or confirmed periods.
    // Leave these fields editable for the other lessons in a partial review.
    let omit=!locked.size && row.instructionsNA===true;
    if (!locked.size) {
      const skip=button('No relief instructions',()=>{
        if (!omit && (general.value.trim() || [...notes.values()].some(text=>text.trim()) ||
            row.generalNote || row.plan?.some(item=>item.text)) && !window.confirm(
          'Omit all teaching instructions and the general note for this absence? Saving removes the text from this report. Earlier versions stay in the private audit.')) return;
        omit=!omit;
        describe();
      });
      const status=el('p',null,'hint');
      status.setAttribute('role','status');
      panel.prepend(skip,status);
      function describe() {
        skip.setAttribute('aria-pressed',String(omit));
        for (const text of panel.querySelectorAll('textarea')) text.readOnly=omit;
        status.textContent=omit ? 'Teaching text and the general note will be excluded when you save. Proposals stay unless withdrawn below.' : '';
      }
      describe();
    }
    if (view.lessons.some(l=>l.shared))
      panel.prepend(el('p','Shared lessons need cover only when all their teachers are confirmed absent.'));
    if (locked.size) {
      const message = el('p',[...locked].map(p=>'P'+p).join(', ') +
        ' already started or confirmed. These instructions stay unchanged. Check confirmed periods in ');
      const link = el('a','Lesson cover');
      link.href = '?date=' + encodeURIComponent(date) + '#Lesson%20cover';
      message.append(link,'.');
      panel.prepend(message);
    }
    dialog.submit('Save instructions', async () => {
      panel.inert = true;
      try {
        if (command.pending()) await command.retry();
        else {
          if (!unchanged()) throw Error(staleReport);
          for (const p of required) if (!withdraw.has(p))
            throw Error('Withdraw the outdated choice for P' + p + ' before saving.');
          const lessons = view.lessons.map(l => ({period:l.period, lessonId:l.id,
            lessonDetails:lessonDetails(l), text:omit ? '' : (notes.get(l.period) || '').trim()}));
          await command.save({id, instructions:{staffId:view.staffId, generalNote:omit ? '' : general.value.trim(),
            ...(!locked.size && (omit || row.instructionsNA) ? {instructionsNA:omit} : {}),
            lessons, withdraw:[...withdraw]}});
        }
      } finally {
        panel.inert = command.pending();
        dialog.actions.lastElementChild.textContent = command.pending() ? 'Retry same instructions' : 'Save instructions';
      }
      refresh();
      ctx.status('Report instructions saved.');
    });
  }
}
