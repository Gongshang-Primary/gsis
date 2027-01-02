import { math, equation } from './math.js';
import { installTableScroll } from './table.js';
import { button, el, modal } from './ui.js';
import { plusDays } from './suite-calendar-ui.js';
import { defaultQuotaSettings, validateQuotaSettings, calculateQuotas, openingCap, rosterGroup } from './roster-quota.js';
import { groups } from './suite-roster-policy.js';
import { archiveLink } from './roster-archive.js';

const round = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : '');
const known = (v) => v !== null && v !== undefined && v !== '';
const key = (v) => v.trim().toLowerCase();
const stat = (label, value) => el('span', label + ' ' + (known(value) ? value : 'Unavailable'));
const capFields = ['employmentCapRequired', 'actualWeeklyCap', 'actualWeeklyOccupied'];

export function quotaPreview(rows, day, history, { add = false, overwrite = false } = {}) {
  const target = structuredClone(day),
    entries = [];
  const byId = new Map(target.staff.map((r) => [r.id, r]));
  const names = new Set(target.staff.map((r) => key(r.name)));
  const first = plusDays(day.date, -((new Date(day.date).getUTCDay() + 6) % 7));
  const prior = new Map();
  let unknown = false,
    changes = 0;
  // Use only the latest publication per date. The engine subtracts today's allocations itself.
  for (let date = first; date < day.date; date = plusDays(date, 1)) {
    if (!Object.hasOwn(history, date)) continue;
    if (!history[date]) {
      unknown = true;
      continue;
    }
    for (const [id, n] of Object.entries(history[date])) {
      if (!Number.isSafeInteger(n) || n < 0) unknown = true;
      else prior.set(id, (prior.get(id) ?? 0) + n);
    }
  }
  for (const r of rows) {
    const person = byId.get(r.id),
      count = prior.get(r.id) || 0;
    const entry = {
      name: r.name,
      current: person?.quota ?? '',
      weekly: r.quota ?? '',
      given: unknown ? '' : count,
      opening: '',
      status: '',
    };
    entries.push(entry);
    if (person?.group === 'Daily ad hoc' || person?.group === 'Excluded' || person?.baseline === false) {
      entry.status = 'Outside baseline';
      continue;
    }
    // Preserve manually entered R, but never let it override the employment cap.
    const cap = openingCap(r, unknown ? null : count);
    const capChange = person && capFields.some(k => person[k] !== cap[k]);
    if (capChange) {
      for (const k of capFields) delete person[k];
      Object.assign(person, cap);
    }
    const missingCap = (cap.employmentCapRequired || person?.group === 'UT') && cap.actualWeeklyOccupied == null;
    if (unknown || !Number.isFinite(r.quota) || missingCap) {
      entry.status = unknown ? 'Check published IDs and periods' : r.reason || 'Check cap in Deploy';
      if (capChange) {
        entry.status += ' · reset cap';
        changes++;
      }
      continue;
    }
    const value = String(Math.max(0, r.quota - count));
    entry.opening = value;
    if (person) {
      const sameQuota = known(person.quota) && Number(person.quota) === Number(value);
      if (sameQuota || (known(person.quota) && !overwrite)) {
        entry.status = capChange ? 'Keep R · update cap' : sameQuota ? 'Unchanged' : 'Preserve existing';
        if (capChange) changes++;
        continue;
      }
      entry.status = known(person.quota) ? 'Replace' : 'Set R';
      person.quota = value;
    } else {
      if (names.has(key(r.name))) {
        entry.status = 'Name already linked to a different ID';
        continue;
      }
      if (!add) {
        entry.status = 'Missing from Staff';
        continue;
      }
      const group =
        [rosterGroup(r), ...(r.employmentTags || [])].find(
          (g) => groups.includes(g) && !['Daily ad hoc', 'Excluded', 'EO'].includes(g),
        ) || 'EO';
      const item = {
        id: r.id,
        name: r.name,
        group,
        ...cap,
        baseline: true,
        available: '',
        quota: value,
        given: '',
        entitlement: '',
        annual: '',
      };
      target.staff.push(item);
      names.add(key(item.name));
      byId.set(item.id, item);
      entry.status = 'Add to Staff';
    }
    changes++;
  }
  return { day: target, entries, changes, unknown };
}

export function quotaCoverage(rows,day) {
  const staff=new Map(day.staff.map(p=>[p.id,p]));
  const matched=rows.map(r=>staff.get(r.id)).filter(Boolean);
  const baseline=matched.filter(p=>p.baseline!==false && !['Daily ad hoc','Excluded'].includes(p.group));
  return {
    matched:matched.length,unmatched:rows.length-matched.length,
    positive:rows.filter(r=>r.quota>0).length,zero:rows.filter(r=>r.quota===0).length,
    unavailable:rows.filter(r=>!Number.isFinite(r.quota)).length,
    blankR:baseline.filter(p=>!known(p.quota)).length,
    blankPeriods:baseline.filter(p=>!String(p.available??'').trim() && (!day.date || p.approvedFor!==day.date)).length,
  };
}

function quotaSource(rows,day,inputs,review,saved) {
  const {positive,zero,unavailable,matched,unmatched,blankR,blankPeriods}=quotaCoverage(rows,day);
  const source=el('section',null,'quota-source');
  source.setAttribute('aria-label','Relief calculation source');
  const heading=review ? ['Latest published Deploy',inputs.planName,
    review.edition?.replace('edition:','edition ') || 'Edition unavailable',
    'Roster revision '+review.revision] : ['Offline workload',inputs.planName];
  source.append(el('strong',heading.filter(Boolean).join(' · ')),
    el('p',day.date+' · '+(saved?'Saved Roster settings':'Default Roster settings')+
      ' · '+matched+' matched by staff ID · '+unmatched+' unmatched'),
    el('p','Weekly R proposals · '+positive+' positive · '+zero+' zero · '+unavailable+' unavailable'),
    el('p','Matched baseline staff · '+blankR+' blank R · '+blankPeriods+' blank working schedule'+
      (blankPeriods===1?'':'s')+'. Applying R leaves working periods unchanged. Verified regular staff can use the relief policy default. Check Staff for overrides.','hint'));
  return source;
}

function preview(rows, day, inputs, save, review, source) {
  const m = modal('Apply R · ' + day.date, true);
  const notice = el(
    'p',
    'Weekly R less published cover since Monday. Combined classes cost zero R. Today’s duties count separately. Caps refresh even when you keep R. Set availability for new staff.',
  );
  const options = el('div', null, 'roster-copy-options');
  function choice(label) {
    const field = el('input'),
      wrap = el('label');
    field.type = 'checkbox';
    field.onchange = draw;
    wrap.append(field, label);
    options.append(wrap);
    return field;
  }
  const add = choice('Add missing teachers'),
    overwrite = choice('Replace existing R');
  const summary = el('strong'),
    grid = el('div', null, 'sheet-scroll');
  grid.style.maxHeight = '40vh';
  m.add(source(),notice, options, summary, grid);
  function current() {
    return quotaPreview(rows, day, inputs.weeklyGivenByDate || {}, {
      add: add.checked,
      overwrite: overwrite.checked,
    });
  }
  function draw() {
    const result = current();
    summary.textContent = result.unknown
      ? 'Check published IDs and periods. R stays unchanged. Unverified workload blocks auto relief for capped staff.'
      : result.changes + ' staff records will change.';
    const sheet = el('table', null, 'sheet-grid');
    const head = sheet.createTHead().insertRow();
    for (const name of ['Teacher', 'Current R', 'Weekly R', 'Prior given', 'Calculated opening R', 'Action'])
      head.append(el('th', name));
    const body = sheet.createTBody();
    for (const entry of result.entries) {
      const tr = body.insertRow();
      for (const value of [entry.name, entry.current, entry.weekly, entry.given, entry.opening, entry.status])
        tr.append(el('td', value));
    }
    grid.replaceChildren(sheet);
    installTableScroll(grid, sheet);
  }
  draw();
  m.submit('Confirm apply R', async () => {
    const result = current();
    if (!result.changes) throw Error('No records selected for change.');
    await save(result.day,review);
  });
  m.show();
}

function formulaGuide(example) {
  const guide = el('details', null, example ? 'quota-example' : 'quota-guide');
  guide.open = !example;
  guide.append(el('summary', example ? 'Formula and terms' : 'Calculation formulas'),
    el('p', 'The index i identifies one teacher. All period counts are weekly. Rates are percentages.'),
  );
  const terms = el('dl');
  for (const [symbol, meaning] of [
    ['Tᵢ', 'Teaching periods for teacher i'],
    ['M', 'Total teaching periods divided by eligible full time headcount'],
    ['OFᵢ', 'Offload rate'],
    ['Aᵢ', 'Offload allowance in periods'],
    ['sᵢ', 'Preparation and marking rate (SIUE)'],
    ['Sᵢ', 'Preparation and marking periods'],
    ['FTT', 'Form teacher time'],
    ['PD', 'Staff development periods'],
    ['Dᵢ', 'Duty periods'],
    ['Oᵢ', 'Other non teaching periods'],
    ['Wᵢ', 'Total weighted workload'],
    ['Bᵢ', 'Budget for this teacher’s employment group'],
    ['fᵢ', 'Timetable window divided by full time budget, or 1 for the FAJT budget'],
    ['Hᵢ', 'Remaining capacity under the weekly cap, unlimited if no cap applies'],
    ['Rᵢ', 'Weekly relief periods'],
  ]) {
    const term = el('dt');
    term.innerHTML = math(symbol);
    terms.append(term, el('dd', meaning));
  }
  guide.append(terms, el('p', 'Use rates as fractions of 100. Take the smaller of the budget result and remaining capacity. Keep at least zero, then round down (⌊ ⌋). Worked examples show rounded figures. Calculations use full precision.'));
  if (example) {
    guide.append(example);
    return guide;
  }
  guide.insertAdjacentHTML('beforeend', [
    equation('Allowance', 'Aᵢ = OFᵢ × M'),
    equation('Preparation', 'Sᵢ = (Tᵢ + Aᵢ) × sᵢ'),
    equation('Workload', 'Wᵢ = Tᵢ + Aᵢ + Sᵢ + FTT + PD + Dᵢ + Oᵢ'),
    equation('Weekly relief', 'Rᵢ = ⌊max(0, min(Hᵢ, fᵢ × (Bᵢ − Wᵢ)))⌋'),
  ].join(''));
  return guide;
}

function workedQuota(row, average, {showWarning=true}={}) {
  if (row.reason) return el('span', row.reason);
  const box = el('div', null, 'quota-worked');
  // Tab can reveal only part of an equation behind the pinned teacher name.
  box.addEventListener('focusin', ({target}) => {
    // 'nearest' can leave a formula behind the floating table header when
    // only the viewport height changes. Centre in the unpinned area.
    const reveal = () => target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    reveal();
    // Rotation and text resizing can move a focused formula behind a pinned
    // column. Observe only the focused control and its sheet, never scrolling.
    const sheet = target.closest('.sheet-scroll');
    if (!sheet) return;
    let frame;
    const align = () => {
      cancelAnimationFrame(frame);
      // Wait for the sheet to update its pinned widths and scrollbar.
      frame = requestAnimationFrame(() => {
        if (target === document.activeElement) reveal();
        else stop();
      });
    };
    const resize = new ResizeObserver(align);
    resize.observe(sheet);
    resize.observe(target);
    window.addEventListener('resize', align);
    function stop() {
      resize.disconnect();
      window.removeEventListener('resize', align);
      cancelAnimationFrame(frame);
    }
    target.addEventListener('blur', stop, {once:true});
  });
  const n = value => Number(value.toFixed(5));
  const { teaching, allowance, form, pd, duties, other, weight, siuePeriods, capHeadroom } = row;
  box.append(el('span', [row.offloadDescription, 'SIUE ' + row.siuePercent + '% (' + row.siueBasis + ')'].join(' ')));
  // Never floor a rounded multiplier. For 70 / 84 times 60 the quota is
  // 50, whereas flooring 0.83333 times 60 would show 49.
  const term = (value,symbol) => n(value)===value ? value : symbol;
  const raw = 'fᵢ × (' + term(row.budget,'Bᵢ') + ' − ' + term(weight,'Wᵢ') + ')';
  box.insertAdjacentHTML('beforeend', [
    equation('Allowance', `Aᵢ = ${n(row.offload * 100)}% × ${n(average)} ≈ ${n(allowance)}`),
    equation('Preparation', `Sᵢ = (${teaching} + ${n(allowance)}) × ${row.siuePercent}% ≈ ${n(siuePeriods)}`),
    equation('Workload', `Wᵢ ≈ ${teaching} + ${n(allowance)} + ${n(siuePeriods)} + ${form} + ${pd} + ${duties} + ${other} ≈ ${n(weight)}`),
    capHeadroom == null ? '' : equation('Remaining capacity', `Hᵢ = max(0, ${row.cap} − ${row.capWorkload}) = ${n(capHeadroom)}`),
    equation('Timetable share', `fᵢ ≈ ${n(row.factor * 100)}%`),
    equation('Weekly relief', `Rᵢ = ⌊max(0, ${capHeadroom == null ? raw : 'min(' + term(capHeadroom,'Hᵢ') + ', ' + raw + ')'})⌋ = ${row.quota}`),
  ].join(''));
  if (showWarning && row.missingUtCap) box.append(el('strong', 'Missing UT cap in Deploy. Auto relief is unavailable.'));
  return box;
}

function explainQuota(row, average) {
  const guide=el('div');
  const steps=el('ol');
  const periods=value=>round(value) + (round(value)===1 ? ' period' : ' periods');
  const otherWork=row.form + row.pd + row.duties + row.other;
  steps.append(
    el('li','Start with ' + periods(row.teaching) + ' of teaching.' + (otherWork ?
      ' Add ' + periods(otherWork) + ' for form time, professional development and other duties.' : '')),
    el('li','Your allowance adds ' + periods(row.allowance) + '. Preparation adds ' + periods(row.siuePeriods) + '.'),
    el('li','Your workload uses about ' + round(row.weight) + ' of your ' + row.budget + ' weekly periods.'),
    el('li','Apply your timetable share to the balance. The share is about ' + round(row.factor*100) + '%. ' +
      (row.capHeadroom == null ? '' : 'Your cap leaves at most ' + periods(row.capHeadroom) + '. ') +
      'Round down to whole periods, with a minimum of zero. This gives ' + row.quota + ' R.'),
  );
  if (row.missingUtCap) guide.append(el('strong','Missing UT cap in Deploy. Auto relief is unavailable.'));
  guide.append(steps,formulaGuide(workedQuota(row,average,{showWarning:false})));
  return guide;
}

export function personalCalculation(ctx,date,expanded,{explain=false}={}) {
  const panel = el('details',null,'quota-guide');
  const content = el('div');
  const status = el('p');
  status.setAttribute('role','status');
  panel.append(el('summary','My calculations'),status,content);
  if (!ctx.offline) panel.append(archiveLink('My Calculations'));
  const {revision} = ctx;
  let started = false;
  async function read() {
    started = true;
    status.textContent = 'Checking your published figures…';
    content.replaceChildren();
    try {
      const result = await ctx.personalQuota(date);
      if (!panel.isConnected) return;
      if (result.date !== date || revision !== ctx.revision)
        throw Error('Roster changed. Refresh to review the current figures.');
      const {calculation,average,edition,week,coverage} = result;
      status.textContent = '';
      if (calculation) {
        content.append(
          el('h3','Current weekly relief quota · ' + calculation.quota + ' R'),
          el('p','Published Deploy ' + edition.replace('edition:', 'edition ') + ' · Roster revision ' + revision +
            '. Current workload and rates give a planning estimate. They may differ from the saved opening for a previous date.'),
          explain ? explainQuota(calculation,average) : workedQuota(calculation,average),
        );
      } else {
        content.append(el('p','Your weekly quota is unavailable. Ask the duty team to check your account link and published workload.'));
      }
      const start = plusDays(date,-((new Date(date).getUTCDay()+6)%7));
      content.append(el('h3','Published duties · ' + start + ' to ' + plusDays(start,6)));
      const dates = el('dl');
      for (const row of week) {
        const opening = row.opening == null ? 'Opening unavailable' : 'Opening ' + row.opening + ' R';
        const charges = row.charges == null ? 'Charges need review' :
          row.duties + (row.duties === 1 ? ' duty' : ' duties') + ' · ' + row.charges + ' R charged';
        const term = el('dt',row.date);
        if (row.date === date) term.setAttribute('aria-current','date');
        dates.append(term,el('dd',opening + ' · ' + charges));
      }
      if (week.length) {
        content.append(dates);
        const total = week.some(row => row.charges == null) ? 'Unavailable' :
          week.reduce((n,row) => n + row.charges,0) + ' R';
        content.append(el('strong','Charges on the dates shown · ' + total));
      } else content.append(el('p','No linked publication is available for this week.'));
      content.append(
        el('p','Opening R is the saved balance before that day’s duties. Combined duties cost zero R. ' +
          'Only visible dates linked to your account count. Completion is unavailable.'),
        el('h3','Publication coverage · ' + date.slice(0,4)),
        el('p',coverage ? coverage.from + ' to ' + coverage.through + ' · ' + coverage.dates + ' dates across ' +
          coverage.weeks + ' weeks · ' + coverage.openings + ' saved openings.' : 'No linked dates available.'),
        el('p','Choose another Roster date to review its week. Missing dates do not imply zero duties.'),
      );
    } catch (error) {
      if (!panel.isConnected) return;
      status.textContent = error.message;
      content.replaceChildren(button('Retry my calculations',read));
    }
  }
  panel.ontoggle = () => { if (panel.open && !started) read(); };
  panel.open = expanded;
  return panel;
}

export function quotaView({ ctx, ui, day, admin, visible, save, render }) {
  const inputs = visible ? ctx.quotaInputs : null;
  const settings = ctx.data.quotaSettings || defaultQuotaSettings();
  const review=ctx.offline ? null : {date:day.date,revision:ctx.revision,edition:inputs?.revision};
  const source=()=>quotaSource(rows,day,inputs,review,!!ctx.data.quotaSettings);
  const wrap = el('div');
  wrap.style.width = '100%';
  const form = el('form');
  const fields = el('div', null, 'toolbar');
  const actions = el('div', null, 'toolbar');
  const feedback = el('p', null, 'error');
  feedback.setAttribute('role', 'alert');
  const controls = [];
  function control(name, key, special = false) {
    const value = special ? settings.siuePercentBySpecialism[key] : settings[key];
    const label = el('label', name);
    const input = el('input');
    input.type = 'number';
    input.step = 'any';
    input.min = 0;
    input.value = value ?? '';
    input.required = !special;
    input.readOnly = !admin;
    input.style.display = 'block';
    input.style.width = '100%';
    label.style.flex = '1 1 155px';
    label.append(input);
    fields.append(label);
    controls.push({ input, key, special });
  }
  control('Full time weekly budget periods', 'weeklyPeriods');
  control('4/5 budget fraction', 'fourFifthsFraction');
  control('FAJT weekly budget periods', 'fajtWeeklyPeriods');
  control('Weekly timetable window periods', 'timetablePeriods');
  control('Preparation and marking SIUE %', 'siuePercent');
  for (const label of ['PE', 'Art', 'Music']) control(label + ' SIUE %', label, true);
  const apply = el('button', 'Apply settings', 'primary');
  apply.type = 'submit';
  const use = button('Apply R', () => preview(rows, day, inputs, save, review, source));
  const reset = button('Reset fields', () => {
    form.reset();
    for (const { input, key, special } of controls)
      input.value = (special ? settings.siuePercentBySpecialism[key] : settings[key]) ?? '';
    use.disabled = false;
    feedback.textContent = '';
  });
  if (admin) actions.append(apply, reset);
  else actions.append(el('span', 'Administrators can change these settings.'));
  if (visible && inputs?.staff?.length) actions.append(use);
  form.oninput = () => {
    use.disabled = true;
    feedback.textContent = 'Apply settings or reset fields to use the saved figures.';
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!admin || apply.disabled) return;
    apply.disabled = reset.disabled = use.disabled = true;
    try {
      const draft = defaultQuotaSettings();
      for (const { input, key, special } of controls) {
        if (special) draft.siuePercentBySpecialism[key] = input.value === '' ? null : Number(input.value);
        else draft[key] = Number(input.value);
      }
      await ctx.save({ quotaSettings: validateQuotaSettings(draft) });
      render();
      ctx.status('Relief settings saved. Apply R separately for the selected date.');
    } catch (error) {
      feedback.textContent = error.message;
      apply.disabled = reset.disabled = false;
    }
  };
  form.append(
    fields,
    el(
      'p',
      'Blank specialist SIUE uses the general rate. For multiple specialist rates, the lowest applies.',
    ),
    actions,
    feedback,
  );
  if (!ctx.offline && ctx.personalQuota) wrap.append(personalCalculation(ctx,day.date,!visible));
  wrap.append(formulaGuide(), form);
  ui.tools.append(wrap);
  if (!inputs?.staff?.length) {
    wrap.append(
      el(
        'p',
        visible
          ? 'No published Deploy workload is available.'
          : 'Only administrators and the SMC on duty can see the team’s calculations.',
      ),
    );
    if (visible || !ctx.personalQuota) ui.render('Relief calculations', [], [['name', 'Teacher']]);
    return;
  }
  const rows = calculateQuotas(inputs, settings);
  const stats = el('div', null, 'toolbar');
  stats.append(
    stat('Teaching periods', round(inputs.demand)),
    stat('Eligible headcount', inputs.headcount),
    stat('Average', round(inputs.average)),
    stat('Unavailable', rows.filter((r) => r.quota === null).length),
  );
  wrap.append(source(),stats);
  ui.render('Relief calculations', rows, [
    ['name', 'Teacher'],
    ['offload', 'OFᵢ', null, (r) => (known(r.offload) ? round(100 * r.offload) + '%' : '')],
    ['teaching', 'Tᵢ'],
    ['weight', 'Wᵢ', null, (r) => round(r.weight)],
    ['form', 'FTT'],
    ['pd', 'PD'],
    ['duties', 'Duties'],
    ['other', 'Other non teaching'],
    ['quota', 'Rᵢ', (r) => el('strong', r.quota ?? 'Unavailable'), (r) => r.quota ?? 'Unavailable'],
    ['details', 'Details', (r) => workedQuota(r, inputs.average), (r) => r.reason || r.details],
  ]);
}
