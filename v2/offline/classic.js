import { installTableScroll } from '../public/table.js';
// Extension of the supplied offline v4.3 planner. All data stays in this tab.
(() => {
  // The supplied planner replaces these tables on edits, filters and view changes.
  // Observe only direct replacements. Never change the planner's workbook or tiles.
  for (const id of ['teacherGrid', 'classGrid', 'absenceSummaryTable', 'reliefLoadTable']) {
    const pane = document.getElementById(id);
    let view;
    const refresh = () => {
      const table = pane.querySelector(':scope > table');
      if (view?.content === table) return;
      view?.destroy();
      view = table ? installTableScroll(pane, table) : undefined;
    };
    new MutationObserver(refresh).observe(pane, { childList: true });
    refresh();
  }
  $('#fileInput')
    .closest('label')
    .insertAdjacentHTML(
      'beforebegin',
      `
    <label>Plan date<input id="blankDate" type="date"></label>
    <label>Periods per day including 0<input id="blankPeriods" type="number" min="1" max="48" value="17"></label>
    <div class="wide setupResumeRow"><button id="startBlank" type="button">Start blank plan</button></div>
    <div class="wide note">Add teachers and lessons in Plan. Use Compare baseline for a temporary Excel comparison. Import aSc to copy one date. Each file keeps one day only.</div>`,
    );
  $('#startBlank').onclick = async () => {
    const date = $('#blankDate').value;
    const day = DAYS[new Date(date).getUTCDay() - 1];
    const count = $('#blankPeriods').valueAsNumber;
    if (!normalize(state.eventName)) {
      $('#eventName').focus();
      return showStatus('Enter an event name first.', 'error');
    }
    if (!day) return alert('Choose a Monday to Friday date.');
    if (!Number.isInteger(count) || count < 1 || count > 48)
      return alert('Enter 1 to 48 periods including period 0.');
    if (state.imported && !confirm('Replace the current plan? Save a copy first to keep it.')) return;
    window.classicDay.blank(count,date,day);
    showStatus('Add a teacher, then choose Add lesson.', 'ok');
  };
  $('#applyAffectedDay').insertAdjacentHTML('afterend','<button id="newPlanDate" type="button">New date</button>');
  $('#newPlanDate').onclick=()=>{
    showView('init');
    $('#blankDate').value='';
    $('#blankDate').focus();
    showStatus('Save the current plan before starting a new date.','info');
  };

  $('#saveBtn').insertAdjacentHTML(
    'beforebegin',
    `
    <button id="addLesson">Add lesson</button>
    <button id="comparePlan">Compare baseline</button>`,
  );
  document.body.insertAdjacentHTML(
    'beforeend',
    `
    <dialog id="lessonEditor" aria-labelledby="lessonTitle">
      <h3 id="lessonTitle">Add lesson</h3>
      <form class="dialogForm">
        <label for="lessonStaff">Teacher</label><select id="lessonStaff" required></select>
        <label for="lessonPeriod">Period</label><select id="lessonPeriod" required></select>
        <label for="lessonSubject">Subject</label><input id="lessonSubject" required maxlength="120">
        <label for="lessonClass">Class / TG</label><input id="lessonClass" maxlength="120">
        <label for="lessonVenue">Venue</label><input id="lessonVenue" maxlength="120">
        <label for="lessonGroup">Group</label><input id="lessonGroup" maxlength="120">
        <div class="dialogActions"><button type="button">Cancel</button><button type="submit">Save lesson</button></div>
      </form>
    </dialog>`,
  );
  const lesson = $('#lessonEditor');
  function ready() {
    if (state.selectedDay && state.selectedDate && state.selectedSheet) return true;
    alert('Load a day in Plan first.');
    return false;
  }
  $('#addLesson').onclick = () => {
    if (!ready()) return;
    if (!state.teachers.length) {
      $('#newTeacherName').focus();
      return showStatus('Add a teacher first.', 'info');
    }
    $('form', lesson).reset();
    $('#lessonStaff').replaceChildren(...state.teachers.map((name) => new Option(name, name)));
    $('#lessonPeriod').replaceChildren(
      ...Array.from({ length: state.periodsPerDay }, (_, p) => new Option(String(p), String(p))),
    );
    lesson.showModal();
  };
  $('button', lesson).onclick = () => lesson.close();
  $('form', lesson).onsubmit = (event) => {
    event.preventDefault();
    const teacher = $('#lessonStaff').value;
    const assignedPeriod = Number($('#lessonPeriod').value);
    const subject = normalize($('#lessonSubject').value);
    const className = normalize($('#lessonClass').value);
    if (!subject) return $('#lessonSubject').focus();
    if (teacherWouldClash(null, teacher, assignedPeriod))
      return alert('This teacher already has a lesson in that period.');
    pushUndo();
    state.tiles.push({
      id: uid(),
      sheet: state.selectedSheet,
      day: state.selectedDay,
      sourcePeriod: null,
      assignedPeriod,
      sourceTeacher: teacher,
      teacher,
      subject,
      className,
      venue: normalize($('#lessonVenue').value),
      group: normalize($('#lessonGroup').value),
      sourceRow: null,
      sourceCol: null,
      location: 'teacher',
      isNew: true,
    });
    for (const key of splitCsv(className))
      if (![...state.classes, ...state.customClasses].includes(key)) state.customClasses.push(key);
    lesson.close();
    renderAll();
  };

  // The baseline lives only in a single dialog. Never add it to state, undo
  // history, saved JSON, Excel, downloads, or persistent browser storage.
  $('#comparePlan').onclick = () => {
    if (!ready()) return;
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-labelledby', 'compareTitle');
    dialog.style.cssText = 'width:min(900px,92vw);max-height:85vh;overflow:auto';
    dialog.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:1rem">
        <h3 id="compareTitle">Compare baseline</h3><button type="button">Close</button>
      </div>
      <p>Compare scheduled lessons for <b></b> before relief cover. The comparison is read only and is discarded when you close this window.</p>
      <label>Baseline workbook <input type="file" accept=".xls,.xlsx,.htm,.html"></label>
      <label hidden>Week <select></select></label>
      <p role="status"></p>
      <div class="classic-comparison"><table style="width:100%;table-layout:auto;overflow-wrap:anywhere">
        <thead><tr><th>Teacher</th><th>Period</th><th>Baseline</th><th>Plan</th></tr></thead><tbody></tbody>
      </table></div>`;
    document.body.append(dialog);
    installTableScroll(dialog.querySelector('.classic-comparison'));
    $('b', dialog).textContent = state.selectedDay + ', ' + state.selectedDate;
    const file = $('input', dialog);
    const week = $('select', dialog);
    const status = $('[role=status]', dialog);
    const rows = $('tbody', dialog);
    $('button', dialog).onclick = () => dialog.close();
    dialog.onclose = () => {
      week.onchange = null;
      file.value = '';
      dialog.remove();
    };
    file.onchange = async () => {
      const workbook = file.files[0];
      rows.replaceChildren();
      week.parentElement.hidden = true;
      week.onchange = null;
      status.textContent = '';
      if (!workbook) return;
      file.disabled = true;
      status.textContent = 'Reading workbook…';
      try {
        const meta = window.classicDay.convert(await window.readStaplerAsc(workbook));
        const { workingSheets, tiles } = validateAndIngest(meta, true);
        if (!dialog.open) return;
        week.replaceChildren(...workingSheets.map((name) => new Option(name, name)));
        week.parentElement.hidden = workingSheets.length === 1;
        if (workingSheets.includes(state.selectedSheet)) week.value = state.selectedSheet;
        else if (workingSheets.length > 1) {
          week.prepend(new Option('Choose a week', ''));
          week.value = '';
        }
        week.onchange = () => {
          rows.replaceChildren();
          if (!week.value) {
            status.textContent = 'Select the baseline week to compare.';
            return;
          }
          const baseline = tiles.filter((t) => t.sheet === week.value && t.day === state.selectedDay);
          const slots = new Map();
          const collect = (list, key) => {
            for (const t of list) {
              const id = JSON.stringify([t.teacher, t.assignedPeriod]);
              if (!slots.has(id))
                slots.set(id, { teacher: t.teacher, period: t.assignedPeriod, before: [], after: [] });
              slots.get(id)[key].push([t.subject, t.className, t.venue, t.group].map(normalize));
            }
          };
          collect(baseline, 'before');
          collect(activeTiles(), 'after');
          const diff = [...slots.values()]
            .filter((x) => JSON.stringify(x.before) !== JSON.stringify(x.after))
            .sort((a, b) => a.teacher.localeCompare(b.teacher) || a.period - b.period);
          const describe = (values) =>
            values.map((fields) => fields.map((x) => x || '—').join(' · ')).join(' / ') || 'Free';
          for (const x of diff) {
            const row = rows.insertRow();
            for (const value of [x.teacher, x.period, describe(x.before), describe(x.after)])
              row.insertCell().textContent = value;
          }
          status.textContent = diff.length
            ? diff.length +
              (diff.length === 1 ? ' changed slot.' : ' changed slots.') +
              ' Subject · Class / TG · Venue · Group'
            : 'No differences in scheduled lessons.';
        };
        week.onchange();
      } catch (e) {
        status.textContent = 'Cannot compare this workbook. ' + e.message;
      } finally {
        file.disabled = false;
      }
    };
    dialog.showModal();
  };
})();
