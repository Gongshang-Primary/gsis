import { el, button } from './ui.js';
import { periodTime } from './roster-period-time.js';
import { arrangements } from './roster-arrangements.js';

function groups(lessons, notes) {
  const result = [];
  for (const row of lessons) {
    const previous = result.at(-1)?.at(-1);
    if (previous && row.period === previous.period + 1 &&
        (notes.get(previous.period) || '') === (notes.get(row.period) || '') &&
        ['subject', 'className', 'venue'].every(key => previous[key] === row[key])) {
      result.at(-1).push(row);
    } else result.push([row]);
  }
  return result;
}

function instructionTable(draft, starts, changed) {
  const wrap = el('div', null, 'review-table');
  const table = el('table');
  table.setAttribute('aria-label', 'Relief instructions');
  const headers = table.createTHead().insertRow();
  const tip = el('th', 'Relief instructions');
  tip.append(el('small', 'External relief teachers may lack Shared Drive access and printing. Include links they can open.'));
  headers.append(el('th', 'Period and time'), el('th', 'Subject or TG / class / venue'), tip);
  const body = table.createTBody();
  for (const group of groups(draft.lessons, draft.notes)) {
    for (const lesson of group) {
      const row = body.insertRow();
      const period = el('th', 'P' + lesson.period);
      period.scope = 'row';
      for (const value of periodTime(lesson.period, starts)) period.append(el('small', value));
      row.append(period);
      if (lesson !== group[0]) continue;
      const details = row.insertCell();
      details.rowSpan = group.length;
      details.append(el('strong', lesson.subject || '—'), el('div', lesson.className || '—'),
        el('div', lesson.venue || '—'));
      const cell = row.insertCell();
      cell.rowSpan = group.length;
      const text = el('textarea');
      text.rows = Math.max(3, group.length * 2);
      text.maxLength = 500;
      text.setAttribute('aria-label', 'Instructions for P' + lesson.period +
        (group.length > 1 ? ' to P' + group.at(-1).period : ''));
      text.value = draft.notes.get(lesson.period) || '';
      text.oninput = () => {
        for (const item of group) draft.notes.set(item.period, text.value);
        changed();
      };
      cell.append(text);
    }
  }
  wrap.append(table);
  return wrap;
}

function planRows(drafts) {
  const result = [];
  for (const {date, email, lessons, selected, notes} of drafts.values()) {
    for (const {id, period} of lessons) {
      const text = notes.get(period)?.trim();
      const pick = selected.find(row => row.period === period);
      if (!text && !pick) continue;
      const item = {date, email, period, lessonId:id};
      if (text) item.text = text;
      if (pick) item.staffId = pick.staffId;
      if (pick?.combine) item.combine = true;
      result.push(item);
    }
  }
  return result;
}

export function reportReview(ctx, starts, dateText) {
  const panel = el('section', null, 'report-review');
  const title = el('h3', 'Relief instructions');
  title.tabIndex = -1;
  let ticket = 0, dialog;
  // In memory only. A general note belongs to one exact reporting group.
  const reviews = new Map();

  function reset() {
    ticket++;
    dialog?.close();
    panel.replaceChildren(title, el('p', 'Select your absent periods above, then continue to review each lesson.'));
  }

  function show(input, email, dates, commit, teachers = []) {
    reset();

    const people = teachers.length ? teachers : [{name:email,email}];
    const scope = JSON.stringify(people.map(person=>person.email).sort());
    if (!reviews.has(scope)) reviews.set(scope,{notes:new Map(),general:''});
    const saved = reviews.get(scope);
    const selection = JSON.stringify([dates,input.periods,input.reliefRequired,input.start,input.end]);
    if (saved.selection !== selection) {
      saved.selection = selection;
      saved.drafts = new Map();
    }
    const drafts = saved.drafts;
    const lessonKey = (day,address,row) => JSON.stringify([day,address,row.id,row.period,row.subject,row.className,row.venue]);
    function remember() {
      for (const row of active.lessons) {
        const key = lessonKey(active.date,active.email,row);
        if (active.notes.get(row.period)?.trim()) saved.notes.set(key,active.notes.get(row.period));
        else saved.notes.delete(key);
      }
      describe();
    }
    const toolbar = el('div', null, 'review-tools');
    toolbar.append(title);
    function selector(label, options) {
      const field = el('label', label), select = el('select');
      for (const [key, value] of options) select.add(new Option(value, key));
      select.onchange = load;
      field.append(select);
      toolbar.append(field);
      return select;
    }
    const teacher = people.length > 1
      ? selector('Absent teacher', people.map(person => [person.email, person.name || person.email])) : null;
    const date = selector('Absence date', dates.map(day => [day, dateText(day)]));
    const clear = button('No relief instructions', () => {
      for (const key of saved.notes.keys()) {
        const [day,address,,period] = JSON.parse(key);
        if (day===active.date && address===active.email && input.periods?.includes(period))
          saved.notes.delete(key);
      }
      active.notes.clear();
      remember();
      draw();
    });
    const own = button('Own arrangements', choose);
    toolbar.append(clear, own);
    const content = el('div');
    const status = el('p', null, 'hint');
    status.setAttribute('role', 'status');
    const summary = el('p', null, 'review-summary');
    summary.setAttribute('aria-live', 'polite');
    const submit = button('Submit absence', save, 'primary');
    const note = el('label', 'General note for this absence');
    const general = el('textarea');
    general.maxLength = 1000;
    general.rows = 3;
    general.value = saved.general;
    general.oninput = () => { saved.general = general.value; };
    note.append(general);
    panel.replaceChildren(toolbar, status, content, summary, submit, note);
    let active;
    if (saved.notes.size && !drafts.size) {
      const reminder = el('p','Revisit each teacher and date to restore matching notes. Check own arrangements again before submitting.', 'hint');
      toolbar.after(reminder);
    }
    title.focus();
    return load();

    function preview(day, address) {
      return ctx.arrangementPreview({date:day, email:address, periods:input.periods});
    }

    function describe() {
      const names = active.selected.map(pick => {
        const colleague = active.colleagues.find(person => person.id === pick.staffId);
        return 'P' + pick.period + ' · ' + (colleague?.name || 'Colleague') + (pick.combine ? ' (combine)' : '');
      });
      summary.textContent = names.length ? 'Own arrangements requested: ' + names.join(', ') : '';
      const items = planRows(drafts).length;
      if (items) summary.append(el('div', items + (items === 1 ? ' period' : ' periods') +
        ' with instructions or arrangements across this report.'));
      clear.setAttribute('aria-pressed', String(![...active.notes.values()].some(text => text.trim())));
    }

    function draw() {
      own.hidden = !active.lessons.length;
      clear.hidden = own.hidden && ![...saved.notes.keys()].some(key => {
        const [day,address,,period] = JSON.parse(key);
        return day===active.date && address===active.email && input.periods?.includes(period);
      });
      submit.disabled = false;
      status.textContent = active.message || (active.lessons.length ? '' : 'No lessons need relief instructions.');
      content.replaceChildren();
      if (active.lessons.length) content.append(instructionTable(active, starts, remember));
      describe();
    }

    async function load() {
      const current = ++ticket;
      const address = teacher?.value || people[0].email;
      const day = date.value;
      const key = day + '|' + address;
      active = drafts.get(key);
      if (active) return draw();
      content.replaceChildren();
      summary.textContent = '';
      clear.hidden = own.hidden = submit.disabled = true;
      status.textContent = 'Checking lessons…';
      let result = {};
      if (input.reliefRequired === false) result.message = 'Relief is not required for this absence.';
      else if (input.periods?.length && ctx.arrangementPreview) {
        try {
          result = await preview(day, address);
        } catch {
          if (ticket !== current) return;
          status.textContent = 'Lessons unavailable. You can still submit the absence without instructions.';
          content.append(button('Try again', load));
          submit.disabled = false;
          return;
        }
      }
      if (ticket !== current) return;
      active = {
        email:address, date:day, name:result.name || people.find(p => p.email === address)?.name || address,
        lessons:[...(result.lessons || [])].sort((a,b) => a.period - b.period),
        colleagues:result.colleagues || [], message:result.message, notes:new Map(), selected:[],
      };
      for (const row of active.lessons) {
        const text = saved.notes.get(lessonKey(day,address,row));
        if (text) active.notes.set(row.period,text);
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
            !updated.some(next => next.period === row.period && next.id === row.id)))
            throw Error('The timetable has changed. Review the absence again.');
          draft.colleagues = result.colleagues || [];
          return result;
        },
        onKeep: picks => {
          if (ticket !== current || !panel.isConnected) throw Error('Review the absence again.');
          draft.selected = picks;
          describe();
        },
      });
    }

    async function save() {
      if (submit.disabled || !submit.isConnected) return;
      if (dates.length > 1 && !window.confirm('Save ' + dates.length +
          ' calendar days, including weekends, for ' + people.map(p => p.name || p.email).join(', ') + '?')) return;
      const unreviewed = [...saved.notes.keys()].some(key => {
        const [day,address,,period] = JSON.parse(key);
        if (!dates.includes(day) || !input.periods?.includes(period)) return false;
        const draft = drafts.get(day+'|'+address);
        return !draft?.lessons.some(row => lessonKey(day,address,row) === key);
      });
      if (input.reliefRequired !== false && unreviewed &&
          !window.confirm('Some unsaved notes have no matching lesson in this review. Submit without those notes?')) return;
      const plan = planRows(drafts);
      const generalNote = general.value.trim();
      panel.inert = submit.disabled = true;
      try {
        await commit({...input, ...(plan.length ? {plan} : {}), ...(generalNote ? {generalNote} : {})});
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
