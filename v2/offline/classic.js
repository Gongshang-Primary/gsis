// Extension of the supplied offline v4.3 planner. All data stays in this tab.
(() => {
  // A blank workbook with just four header rows keeps Excel export and saved
  // state fully compatible with the original planner, even with no staff.
  async function emptyWorkbook(periodCount) {
    const zip = new JSZip();
    const sheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const pkg = 'http://schemas.openxmlformats.org/package/2006';
    const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
    const relationships = (entries) =>
      '<Relationships xmlns="' +
      pkg +
      '/relationships">' +
      entries
        .map(([type, path], i) => `<Relationship Id="rId${i + 1}" Type="${rel}/${type}" Target="${path}"/>`)
        .join('') +
      '</Relationships>';
    zip.file(
      '[Content_Types].xml',
      `<Types xmlns="${pkg}/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="${mime}sheet.main+xml"/>
      <Override PartName="/xl/styles.xml" ContentType="${mime}styles+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${mime}worksheet+xml"/>
    </Types>`,
    );
    zip.file('_rels/.rels', relationships([['officeDocument', 'xl/workbook.xml']]));
    zip.file(
      'xl/workbook.xml',
      `<workbook xmlns="${sheet}" xmlns:r="${rel}">
      <sheets><sheet name="Week" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    );
    zip.file(
      'xl/_rels/workbook.xml.rels',
      relationships([
        ['worksheet', 'worksheets/sheet1.xml'],
        ['styles', 'styles.xml'],
      ]),
    );
    zip.file(
      'xl/styles.xml',
      `<styleSheet xmlns="${sheet}">
      <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
      <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
      <borders count="1"><border/></borders>
      <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
      <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>
      <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
    </styleSheet>`,
    );
    let headings = '',
      periods = '';
    DAYS.forEach((day, i) => {
      const start = 2 + i * periodCount;
      headings += `<c r="${numToCol(start)}3" t="inlineStr"><is><t>${day}</t></is></c>`;
      for (let p = 0; p < periodCount; p++) periods += `<c r="${numToCol(start + p)}4"><v>${p}</v></c>`;
    });
    zip.file(
      'xl/worksheets/sheet1.xml',
      `<worksheet xmlns="${sheet}">
      <sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="4" topLeftCell="B5" state="frozen"/></sheetView></sheetViews>
      <cols><col min="1" max="1" width="25" customWidth="1"/><col min="2" max="${periodCount * 5 + 1}" width="16" customWidth="1"/></cols>
      <sheetData><row r="3">${headings}</row><row r="4">${periods}</row></sheetData>
    </worksheet>`,
    );
    return new File([await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })], 'Plan.xlsx');
  }

  $('#fileInput')
    .closest('label')
    .insertAdjacentHTML(
      'beforebegin',
      `
    <label>Plan date<input id="blankDate" type="date"></label>
    <label>Periods per day including 0<input id="blankPeriods" type="number" min="1" max="48" value="17"></label>
    <div class="wide setupResumeRow"><button id="startBlank" type="button">Start blank plan</button></div>
    <div class="wide note">Add teachers and lessons in Plan. Use Compare baseline for a temporary Excel comparison. Importing below makes the workbook part of your editable plan.</div>`,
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
    $('#startBlank').disabled = true;
    try {
      const file = await emptyWorkbook(count);
      await handleFile(file);
      if (!state.imported || state.fileName !== file.name || state.selectedDay) return;
      $('#fileInput').value = '';
      state.selectedDay = day;
      state.selectedSheet = 'Week';
      state.selectedDate = date;
      renderAll();
      showStatus('Add a teacher, then choose Add lesson.', 'ok');
    } finally {
      $('#startBlank').disabled = false;
    }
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
      <label>Baseline workbook <input type="file" accept=".xlsx"></label>
      <label hidden>Week <select></select></label>
      <p role="status"></p>
      <table style="width:100%;table-layout:auto;overflow-wrap:anywhere">
        <thead><tr><th>Teacher</th><th>Period</th><th>Baseline</th><th>Plan</th></tr></thead><tbody></tbody>
      </table>`;
    document.body.append(dialog);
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
        const meta = await parseWorkbook(await workbook.arrayBuffer(), true);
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
