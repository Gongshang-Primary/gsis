// Shared by the editor and the server. No user-provided labels become markup.
import { el, button, modal } from './ui.js';
import { plannerClassNames } from './roster-membership.js';
import { periods as lessonPeriods } from './roster-periods.js';
import { periodEnd } from './absence-periods.js';

const periods = Array.from({ length: 17 }, (_, i) => i);
const levels = [1, 2, 3, 4, 5, 6];
const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id);
const named = (s, n) => typeof s === 'string' && s === s.trim() && s && s.length <= n && !/[\x00-\x1f]/.test(s);
const fields = (row, keys) => row && typeof row === 'object' && !Array.isArray(row) &&
  Object.keys(row).every(k => keys.includes(k));
const picks = (v, choices) => Array.isArray(v) && v.length && v.length <= choices.length &&
  v.every(x => choices.includes(x)) && new Set(v).size === v.length;
const minute = (t) => t == null || (Number.isInteger(t) && t >= 0 && t < 1440);
const minutes = (time) => time ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) : null;
const clock = (n) => n == null ? '' : String(Math.floor(n / 60)).padStart(2, '0') +
  ':' + String(n % 60).padStart(2, '0');
const date = (s) => typeof s === 'string' && /^20\d\d-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

export function validateAbsenceTypes(types, previous = [], starts) {
  if (!Array.isArray(types) || types.length > 80) throw Error('Use up to 80 absence types.');
  const ids = new Set(), names = new Set();
  for (const t of types) {
    if (!fields(t, ['id','label','allowSelectAll','todayOnly','allowedPeriods','afterMinutes','minStartMinutes','leaveSchoolEarly','requiresDetail','active']) ||
      !validId(t.id) || ids.has(t.id) || !named(t.label, 100) || names.has(t.label.toLowerCase()))
      throw Error('Give each absence type a unique name.');
    if (typeof t.todayOnly !== 'boolean' || typeof t.allowSelectAll !== 'boolean' ||
      ['leaveSchoolEarly','requiresDetail','active'].some(key=>Object.hasOwn(t,key) && typeof t[key]!=='boolean') ||
      !minute(t.afterMinutes) || !minute(t.minStartMinutes) ||
      !(t.allowedPeriods === null || picks(t.allowedPeriods, periods)))
      throw Error('Check times and allowed periods for ' + t.label + '.');
    ids.add(t.id);
    names.add(t.label.toLowerCase());
  }
  // An older settings editor may omit new fields when renaming a rule.
  // Only an explicit choice can disable the old requirement or reactivate it.
  const rows=types.map(type => {
    const prior = previous.find(t => t.id === type.id);
    if (!prior) return type;
    const required = requiresReasonDetail(prior);
    return {
      ...(required || prior.requiresDetail === false ? {requiresDetail:required} : {}),
      ...(prior.active === false ? {active:false} : {}),
      ...type,
    };
  });
  const issue=starts && typeTimingIssue(rows,starts);
  if (issue) throw Error(issue);
  return rows;
}

export function typeTimingIssue(types,starts) {
  const blocked=types.find(type=>type.active!==false && !typePeriods(type,starts).length);
  return blocked ? 'Check the earliest start time and allowed periods for '+blocked.label+
    '. Each active type needs at least one period.' : '';
}

export function typePeriods(type, starts) {
  return periods.filter(p => starts?.[p] && (!type?.allowedPeriods || type.allowedPeriods.includes(p)) &&
    (type?.minStartMinutes == null || minutes(starts[p]) >= type.minStartMinutes));
}

// Older rules inferred this from the label. Once edited, the explicit
// setting follows the rule even when the administrator changes its name.
export const requiresReasonDetail = type =>
  type?.requiresDetail ?? /^others?$/i.test(type?.label?.trim() || '');

export function validateAbsenceType(types = [], input, starts, now = Date.now()) {
  if (Object.hasOwn(input,'otherReason') &&
      (typeof input.otherReason !== 'string' || input.otherReason.length > 250))
    throw Error('Use up to 250 characters for reason details.');
  const detail = input.otherReason?.trim();
  const reason = detail ? {otherReason:detail} : {};
  if (!types.some(t => t.active !== false) && input.typeId == null) return reason;
  const type = types.find(t => t.active !== false && t.id === input.typeId);
  if (!type) throw Error('Choose a current absence type.');
  if (requiresReasonDetail(type) && !detail) throw Error('Enter reason details for ' + type.label + '.');
  const sgt = new Date(now + 8 * 3600000);
  if (type.todayOnly && (input.date !== sgt.toISOString().slice(0, 10) ||
    (input.until ?? input.date) !== input.date)) throw Error('This absence type is for today only.');
  if (type.afterMinutes != null && sgt.getUTCHours() * 60 + sgt.getUTCMinutes() < type.afterMinutes)
    throw Error('Submit from ' + clock(type.afterMinutes) + ' Singapore time.');
  if (type.allowedPeriods || type.minStartMinutes != null || !type.allowSelectAll) {
    const allowed = typePeriods(type, starts);
    if (!Array.isArray(input.periods) || !input.periods.length || !input.periods.every(p => allowed.includes(p)))
      throw Error('Select permitted periods for ' + type.label + '.');
  }
  // Snapshot the administrator's choice at submission. Labels and IDs are editable.
  return { typeId: type.id, typeLabel: type.label, ...reason,
    ...(type.leaveSchoolEarly === true ? { leaveSchoolEarly:true } : {}) };
}

const recessBlock = values => picks(values, periods) &&
  values.every((p,i)=>!i || p===values[i-1]+1);

// A supplied level has either an ordered interval or an explicit None [].
// An omitted level has no recorded timing. Older uploads omit this field.
export function validateBaselineRecess(value) {
  if (!fields(value,levels.map(String)) ||
      !Object.values(value).every(v=>Array.isArray(v) && (!v.length || recessBlock(v))))
    throw Error('Choose consecutive periods from P0 to P16 or None for each recess level.');
  return value;
}

export function validateRecess(recess) {
  if (!fields(recess, ['baseName','activations']) || !named(recess.baseName,80) ||
    !Array.isArray(recess.activations) || recess.activations.length > 366)
    throw Error('Enter a group name and up to 366 recess plans.');
  const ids = new Set();
  for (const a of recess.activations) {
    if (!fields(a, ['id','from','to','levels','periodsByLevel','followLevels']) || !validId(a.id) ||
      ids.has(a.id) || !date(a.from) || !date(a.to) || a.from > a.to)
      throw Error('Check the recess dates.');
    if (!picks(a.levels, levels) || !fields(a.periodsByLevel, a.levels.map(String)) ||
      (Object.hasOwn(a,'followLevels') && !picks(a.followLevels,a.levels)) ||
      !a.levels.every(l => a.followLevels?.includes(l)
        ? !Object.hasOwn(a.periodsByLevel,l) : picks(a.periodsByLevel[l], periods)))
      throw Error('Choose periods or follow the timetable for each selected level.');
    ids.add(a.id);
  }
  return recess;
}

// A form still exists when its lesson is suspended. A venue for a lesson
// (for example a shared hall) does not establish a form classroom.
export const recessFormKey = name => name.normalize('NFKC').toLowerCase()
  .replace(/[ ._'-]/g,'').replace(/^(?:primary|pri|p)(?=[1-6])/,'');
export const recessClassNames=plannerClassNames;
export const recessClassKeys = lesson => recessClassNames(lesson).map(recessFormKey);
// Return the canonical forms from the supplied roster, including explicit
// empty classrooms. Each row contains name, key, level, suffix and venue.
export function recessForms(day) {
  const forms = new Map();
  function add(name, explicit) {
    const match = /^(?:(?:primary|pri|p)\s*)?([1-6])[ ._-]*([a-z]+(?:[ '-][a-z]+)*)$/i.exec(name);
    if (!explicit && (!match || /\bTG\b/i.test(name))) return;
    const level = Number(explicit?.level || match?.[1]);
    if (!name || !levels.includes(level)) return;
    const key = recessFormKey(name), existing = forms.get(key);
    if (existing && (existing.explicit || existing.name.length < name.length ||
        existing.name.length === name.length && existing.name <= name)) return;
    const suffix = explicit?.suffix?.trim() || match?.[2] ||
      name.replace(/^(?:(?:primary|pri|p)\s*)?[1-6][ _-]*/i,'') || name;
    forms.set(key,{name,level,key,suffix,venue:explicit?.venue?.trim() || '',explicit:!!explicit});
  }
  for (const row of day.formClasses || []) add((row.className || row.name || '').trim(),row);
  for (const lesson of day.lessons || []) {
    if (lesson.recess || lesson.pit || lesson.mat) continue;
    for (const name of recessClassNames(lesson)) add(name);
  }
  return [...forms.values()].map(({explicit,...form})=>form).sort((a,b)=>a.key.localeCompare(b.key,'en'));
}

// Old plans used the original prefix in the demand ID. Preserve each
// saved decision, including two legacy decisions for different spellings.
function recessDecisions(day) {
  const saved = new Map();
  for (const id of [...(day.assignments || []).map(a=>a.demandId), ...(day.manualNoCover || []),...(day.manualBlank || [])]) {
    const match = /^recess:([a-z0-9]{1,60}):(\d+)$/.exec(id);
    if (!match) continue;
    const key = 'recess:' + recessFormKey(match[1]) + ':' + match[2];
    if (!saved.has(key)) saved.set(key,new Set());
    saved.get(key).add(id);
  }
  return saved;
}

// Old aliases can be cleared individually. A direct save must never
// create extra cover or workload for the same form and period.
export function guardRecessDecisions(day, prior) {
  let original;
  for (const [key, ids] of recessDecisions(day)) {
    if (ids.size < 2) continue;
    original ??= recessDecisions(prior || {});
    const existing = original.get(key);
    if ([...ids].some(id=>!existing?.has(id)))
      throw Error('Keep only one recess decision per class and period. Check class aliases.');
  }
}

const singaporeToday = () => new Date(Date.now()+28800000).toISOString().slice(0,10);
const validStart = time => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
const startAt = (times,p) => times[p] ?? times['P'+p];

// A move must preserve the number of minutes, even on a nonuniform timetable.
// P16 ends after 30 minutes or at midnight, whichever comes first.
function duration(ps, times, label, issues) {
  let total = 0;
  for (const p of ps) {
    const start = startAt(times,p), end = startAt(times,p+1);
    if (!validStart(start) || p<16 && !validStart(end)) {
      issues.add(label+' P'+(!validStart(start) ? p : p+1)+' needs a start time. Check school timings.');
      return;
    }
    const length = minutes(p===16 ? periodEnd(p,{[p]:start}) : end)-minutes(start);
    if (length<=0 || minutes(start)+length>1440) {
      issues.add(label+' P'+p+' needs a valid end time. Check school timings.');
      return;
    }
    total += length;
  }
  return total;
}

// An applied plan owns its default times. Never borrow a new baseline for
// a missing marker, infer a period from a peer class or use an editor draft.
function followedBreak(day, form, markers, times, issues) {
  const applied = day.appliedRecess;
  const marker = markers.get(form.key);
  if (marker) {
    const {periods:ps,defaultPeriods:original} = marker;
    if (!recessBlock(ps) || !recessBlock(original)) {
      issues.add(form.name+' has an invalid STAPLER break. Review its periods and original timing.');
      return;
    }
    // Removing and recreating a marker resets its own default. A verified
    // level break still defines the reset span. The new placement may
    // use a different number of bells for the same checked minutes.
    const verified=applied.defaults?.[form.level];
    if (verified?.length && (!recessBlock(verified) || original.length!==verified.length)) {
      issues.add(form.name+' has changed its recess period count. Match the verified timetable break.');
      return;
    }
    // Saved duties can be read without the current school clock. A break
    // with a different cell count still needs evidence for both spans.
    if (!times && ps.length!==original.length) {
      times=applied.periodStarts;
      if (!times) {
        issues.add(form.name+' has no verified times for the changed recess period count.');
        return;
      }
    }
    if (times) {
      const current = duration(ps,times,form.name,issues);
      const expected = duration(original,times,form.name,issues);
      const baseline = verified?.length ? duration(verified,times,form.name,issues) : expected;
      if (current && ((expected && current!==expected) || (baseline && current!==baseline)))
        issues.add(form.name+' has changed recess duration. Check the moved break before applying.');
    }
    return {ps,source:'Applied STAPLER v'+applied.version};
  }
  const defaults = applied ? applied.defaults : day.baselineRecess;
  const ps = defaults?.[form.level];
  if (Array.isArray(ps) && !ps.length) return {ps,source:'No recess'};
  if (!recessBlock(ps)) {
    issues.add(form.name+' has no verified recess timing. Check the timetable or choose explicit periods.');
    return;
  }
  if (times) duration(ps,times,form.name,issues);
  return {ps,source:applied ? 'Plan default v'+applied.version : 'Baseline'};
}

// Use the same occupied classes when seeding STAPLER and checking a
// supervision plan. A shared teaching group can involve several forms.
export function recessTeachingSlots(lessons) {
  const busy = new Set();
  for (const lesson of lessons || []) {
    if (lesson.recess || lesson.pit || lesson.suspended || lesson.mat) continue;
    const keys = recessClassKeys(lesson);
    if (!keys.length) continue;
    const slots = lessonPeriods(lesson.periods,false);
    for (const key of keys) for (const p of slots) busy.add(key+':'+p);
  }
  return busy;
}

function resolveRecess(recess, day, times) {
  const slots = [], issues = new Set(), empty = {slots,issues:[],classes:[]};
  if (!day || !recess?.activations?.length) return empty;
  const active = recess.activations.filter(a=>a.from<=day.date && day.date<=a.to);
  if (!active.length || day.schoolDay===false) return empty;
  if (day.verified===false)
    return {...empty,issues:times ? ['Verify the school calendar and dated timetable.'] : []};
  const applied = day.appliedRecess;
  const following = active.some(a=>a.followLevels?.length);
  if (following && (day.staplerDate || applied) &&
      (day.staplerDate!==day.date || !Number.isSafeInteger(applied?.version) || applied.version<1 ||
       !Array.isArray(applied.forms) || !Array.isArray(applied.breaks)))
    return {...empty,issues:['Applied STAPLER recess details are unavailable. Review this date or choose explicit periods.']};
  const classes = applied ? recessForms({formClasses:applied.forms}) : recessForms(day);
  const markers = new Map(), noRecess = new Set();
  if (following && applied) {
    if (classes.length!==applied.forms.length)
      issues.add('Check for missing or duplicate form classes in the applied STAPLER plan.');
    for (const marker of applied.breaks) {
      if (typeof marker?.className!=='string' || !marker.className.trim()) {
        issues.add('Check class names on the applied STAPLER breaks.');
        continue;
      }
      const key = recessFormKey(marker.className);
      if (markers.has(key)) issues.add(marker.className+' has multiple STAPLER breaks. Check class aliases.');
      markers.set(key,marker);
    }
  }
  let teaching;
  if (following) {
    try { teaching = recessTeachingSlots(day.lessons); }
    catch { issues.add('Check the lesson periods before following the timetable.'); }
  }
  const saved = recessDecisions(day);
  for (const level of levels) {
    const plans = active.filter(a=>a.levels.includes(level));
    if (!plans.length) continue;
    const follow = plans.some(a=>a.followLevels?.includes(level));
    const forms = classes.filter(c=>c.level===level);
    const label = 'Primary '+level;
    if ((times || follow) && !forms.length)
      issues.add(label+' has no form classes. Check the timetable or remove this level.');
    const fixed = new Set(plans.flatMap(a=>a.periodsByLevel[level] || []));
    if (!fixed.size && !follow) issues.add(label+' needs a recess period.');
    if (times) for (const p of fixed) if (!validStart(startAt(times,p)))
      issues.add(label+' P'+p+' needs a start time. Configure timings or choose another period.');
    for (const c of forms) {
      if (!/^[a-z0-9]{1,60}$/.test(c.key)) {
        issues.add('Check the recess class name for '+c.name+'.');
        continue;
      }
      const timed = follow ? followedBreak(day,c,markers,times,issues) : null;
      if (timed?.ps.length===0) noRecess.add(c.key);
      const selected = new Set([...fixed,...(timed?.ps || [])]);
      for (const period of [...selected].sort((a,b)=>a-b)) {
        const key = 'recess:'+c.key+':'+period;
        if (times && saved.get(key)?.size>1)
          issues.add(c.name+' P'+period+' has multiple saved decisions. Review class aliases in Assign Relief.');
        const sources = [];
        if (fixed.has(period)) sources.push('Explicit periods');
        if (timed?.ps.includes(period)) {
          sources.push(timed.source);
          if (teaching?.has(c.key+':'+period))
            issues.add(c.name+' has a lesson during recess at P'+period+'. Check the lesson or move the break.');
        }
        for (const id of saved.get(key) || [key])
          slots.push({id,className:c.name,level,subject:'Recess',venue:c.venue,period,
            group:recess.baseName+' '+c.suffix,sources});
      }
    }
  }
  return {slots,issues:[...issues],classes,noRecess};
}

// Returns {slots,issues} for one date. Each slot includes class, level,
// period, venue, display group and timing sources. Issues are blocking
// messages. A caller must never apply a partial preview with issues.
export function reviewRecessDay(recess,day,starts) {
  const times = starts?.[day?.date] || starts || day?.periodStarts || {};
  const {slots,issues} = resolveRecess(recess,day,times);
  return {slots,issues};
}

// Saved schedules already passed the time checks at the write boundary.
// A missing source must not silently shorten the operational duty list.
export function recessSlots(recess,day) {
  const {slots,issues} = resolveRecess(recess,day);
  if (issues.length) throw Error(issues[0]);
  return slots;
}

// The preview and save check the same dated timetables. A weekend with
// an actual timetable is a school day unless explicitly marked closed.
function* recessRange(row, days, starts, today) {
  if (!date(row.from) || !date(row.to) || row.to < row.from) {
    yield {date:'Date range',issues:['Check the recess dates.']};
    return;
  }
  if (row.to < today) {
    yield {date:row.to,issues:['Past supervision cannot be changed here.']};
    return;
  }
  const first = row.from < today ? today : row.from;
  const setup = !Object.keys(days).length;
  let count = 0;
  for (let t = Date.parse(first), end = Date.parse(row.to); t <= end; t += 86400000) {
    const d = new Date(t), date = d.toISOString().slice(0,10), day = days[date];
    if (day?.verified === false || day && day.date !== date) {
      yield {date,issues:['Verify the school calendar and dated timetable.']};
      continue;
    }
    if (day?.schoolDay === false) {
      yield {date,note:'School closed. No duties.'};
      continue;
    }
    if (!day && [0,6].includes(d.getUTCDay())) {
      yield {date,note:'Weekend without a timetable. No duties.'};
      continue;
    }
    if (!day && (!setup || row.followLevels?.length)) {
      yield {date,issues:['No timetable. Save it or change the dates.']};
      continue;
    }
    count++;
    const times = starts?.[date] || starts || day?.periodStarts || {};
    if (day) yield {date,...resolveRecess({activations:[row],baseName:''},day,times)};
    else {
      const issues = [];
      for (const level of row.levels) for (const p of row.periodsByLevel[level])
        if (!validStart(startAt(times,p))) issues.push('Primary '+level+' P'+p+' needs a start time.');
      yield {date,issues,note:'Settings only. No timetables or duties yet.'};
    }
    if (setup) return;
  }
  if (!count) yield {date:first,issues:['Select a range with a school day.']};
}

export function validateRecessChange(recess, previous, starts, today = singaporeToday()) {
  for (const row of recess.activations) {
    const old = previous.recess?.activations.find(plan=>plan.id===row.id);
    if (old && JSON.stringify(old) === JSON.stringify(row)) continue;
    for (const entry of recessRange(row,previous.days || {},starts,today))
      if (entry.issues?.length) throw Error(entry.date + ' · ' + entry.issues.join(' '));
  }
}

function control(host, label, type, value, onInput) {
  const wrapper = el('label');
  const input = el('input');
  input.type = type;
  if (type === 'checkbox') {
    wrapper.className = 'check';
    input.checked = value;
    wrapper.append(input, label);
  } else {
    input.value = value;
    wrapper.append(label, input);
  }
  input.oninput = () => onInput(type === 'checkbox' ? input.checked : input.value);
  host.append(wrapper);
  return input;
}

function periodGrid(starts, value, update) {
  const grid = el('div', null, 'ops-periods');
  const selected = new Set(value);
  for (const p of periods) {
    const tile = button(null, () => {
      if (selected.has(p)) selected.delete(p);
      else selected.add(p);
      draw();
      update(periods.filter(n => selected.has(n)));
    }, 'ops-period');
    function draw() {
      const active = selected.has(p);
      tile.classList.toggle('selected', active);
      tile.setAttribute('aria-pressed', String(active));
      tile.replaceChildren(el('span', 'P' + p));
      if (starts?.[p]) {
        tile.setAttribute('aria-label', 'P' + p + ' ' + starts[p]);
        tile.append(el('small', starts[p]));
      }
    }
    draw();
    grid.append(tile);
  }
  return grid;
}

function typeEditor(host, types, starts, submit, mark) {
  for (const type of types) type.requiresDetail = requiresReasonDetail(type);
  const list = el('div',null,'ops-type-list');
  // Older types omit some defaults. Compare the values shown by the controls.
  const snapshot = () => JSON.stringify(types.map(t => [
    t.id, t.label, t.active !== false, t.requiresDetail, t.leaveSchoolEarly === true,
    t.allowSelectAll, t.todayOnly, t.afterMinutes, t.minStartMinutes,
    periods.filter(p => !t.allowedPeriods || t.allowedPeriods.includes(p)),
  ]));
  const original = snapshot();
  // Native time inputs return an empty string for both an unfinished time
  // and an intentional clear. Never erase the former on redraw or save.
  const incomplete = () => list.querySelector('input[type=time]:invalid');
  const check = () => mark(!!incomplete() || snapshot()!==original);
  const canRedraw = () => {
    const input = incomplete();
    if (!input) return true;
    input.closest('details').open = true;
    input.reportValidity();
    return false;
  };
  list.oninput = check;
  // Chromium can change badInput while the field value stays empty. In that
  // case it emits no input event for a partly typed hour or minute.
  list.onkeyup = list.onfocusout = event => {
    if (event.target.type==='time') check();
  };
  let dragged = null;
  function move(i, j) {
    if (j < 0 || j >= types.length || i === j || !canRedraw()) return;
    types.splice(j, 0, ...types.splice(i, 1));
    draw();
    list.children[j].querySelector('input').focus();
  }
  function draw() {
    list.replaceChildren();
    check();
    if (!types.length) list.append(el('p', 'No types set. Staff can report an absence without a type.', 'hint'));
    types.forEach((t, i) => {
      const card = el('section', null, 'ops-type-card');
      const row = el('div',null,'ops-toolbar');
      const handle = el('span', '⠿', 'ops-drag-handle');
      handle.setAttribute('aria-hidden','true');
      handle.draggable = true;
      handle.ondragstart = e => {
        dragged = i;
        e.dataTransfer.setData('text/plain', String(i));
      };
      handle.ondragend = () => { dragged = null; };
      card.ondragover = e => { if (dragged != null) e.preventDefault(); };
      card.ondrop = e => {
        e.preventDefault();
        if (dragged != null) move(dragged, i);
        dragged = null;
      };
      row.append(handle);
      const label = control(row,'Absence type','text',t.label,v => { t.label = v; });
      label.maxLength = 100;
      label.parentElement.className = 'wide';
      const actions = el('div',null,'ops-actions');
      const up = button('Move up', () => move(i,i-1));
      const down = button('Move down', () => move(i,i+1));
      up.disabled = !i;
      down.disabled = i === types.length-1;
      actions.append(up, down, button('Remove', () => {
        if (!canRedraw()) return;
        if (!confirm('Remove this type from new reports? Past reports keep their label.')) return;
        types.splice(i,1);
        draw();
      }, 'ops-danger-text'));
      row.append(actions);
      const details = el('details');
      const inputs = el('div',null,'fields');
      control(inputs,'Allow Select All','checkbox',t.allowSelectAll,v => { t.allowSelectAll = v; });
      control(inputs,'Today only','checkbox',t.todayOnly,v => { t.todayOnly = v; });
      control(inputs,'Submit from','time',clock(t.afterMinutes),v => { t.afterMinutes = minutes(v); });
      control(inputs,'Earliest period start','time',clock(t.minStartMinutes),v => { t.minStartMinutes = minutes(v); });
      details.append(el('summary','Timing and selection rules'), inputs,
        el('p','Select allowed periods. Times are in Singapore time.', 'hint'),
        periodGrid(starts,t.allowedPeriods ?? periods,v => {
          t.allowedPeriods = v.length === 17 ? null : v;
          check();
        }));
      card.append(row);
      control(card,'Available for new reports','checkbox',t.active !== false,v => { t.active = v; });
      control(card,'Require reason details','checkbox',t.requiresDetail,v => { t.requiresDetail = v; });
      control(card,'Leave School Early (LSE) · inform duty SMC on first report','checkbox',
        t.leaveSchoolEarly === true,v => { t.leaveSchoolEarly = v; });
      card.append(details);
      list.append(card);
    });
  }
  const actions = el('div',null,'ops-actions');
  actions.append(button('Add absence type', () => {
    if (!canRedraw()) return;
    types.push({id:'type-'+crypto.randomUUID(),label:'',todayOnly:false,allowSelectAll:true,requiresDetail:false,
      allowedPeriods:null,minStartMinutes:null,afterMinutes:null});
    draw();
    list.lastElementChild.querySelector('input').focus();
  }), button('Save absence types', () => submit(() => {
    const invalid = incomplete();
    if (invalid) {
      invalid.closest('details').open = true;
      check();
      throw Error('Complete or clear the time before saving absence types.');
    }
    const rows = validateAbsenceTypes(types.map(t => ({...t,label:t.label.trim()})),[],starts);
    return {absenceTypes:rows};
  }), 'primary'));
  host.append(el('p', 'Inactive types stay on past reports. If no types are active, staff can report without choosing a type.', 'hint'),
    list, actions);
  draw();
}

function reviewRecessEdit(row, next, days, published, starts, save) {
  const proposed = next.activations.find(a=>a.id===row.id);
  const removing = !proposed;
  const dialog = modal(removing ? 'Deactivate recess plan?' : 'Review recess changes');
  const list = el('ul');
  let blocked = false;
  const today = singaporeToday();
  const others = {...next,activations:next.activations.filter(a=>a.id!==row.id)};
  const upcoming = new Map();
  if (proposed) for (const entry of recessRange(proposed,days,starts,today)) upcoming.set(entry.date,entry);
  const dates = new Set(Object.keys(days).filter(d=>d>=today && d>=row.from && d<=row.to));
  for (const date of upcoming.keys()) dates.add(date);
  for (const date of [...dates].sort()) {
    const entry = upcoming.get(date);
    if (entry?.note) list.append(el('li',date+' · '+entry.note));
    const day = days[date];
    if (!day) continue;
    const retained = new Map(recessSlots(next,day).map(s=>[s.id,s]));
    const assigned = new Map((day.assignments || []).map(a=>[a.demandId,a.staffId]));
    const visible = new Map((published[date] || []).map(r=>[r.id,r]));
    const prior = resolveRecess({...next,activations:[row]},day);
    for (const issue of prior.issues) list.append(el('li',date+' · Previous plan · '+issue,'ops-warning'));
    const previous = new Set(prior.slots.map(s=>s.id));
    const added = (entry?.slots || []).filter(s=>!previous.has(s.id));
    const shared = new Set(added.length ? recessSlots(others,day).map(s=>s.id) : []);
    for (const slot of [...prior.slots,...added]) {
      const kept = retained.has(slot.id), staff = assigned.get(slot.id);
      const skipped = day.manualNoCover?.includes(slot.id);
      const supervisor = day.staff?.find(p=>p.id===staff)?.name;
      const status = skipped ? 'No relief' : day.manualBlank?.includes(slot.id) ? 'Manual blank' : supervisor || (staff ? 'Assigned' : 'Unfilled');
      const conflict = !kept && (staff || skipped);
      if (conflict) blocked = true;
      const result = !previous.has(slot.id) ? (shared.has(slot.id) ? 'Already in another plan' : 'Added') :
        kept ? 'Retained' : conflict ? 'Clear in Assign Relief first' : 'Removed';
      const live = visible.get(slot.id);
      list.append(el('li',[date, slot.className, 'P'+slot.period, status, result,
        ...(live ? ['Published ' + (live.cover || live.origin || 'duty')] : []),
        (retained.get(slot.id) || slot).sources.join(', ')].join(' · ')));
    }
  }
  dialog.add(el('p','Past duties and published copies stay unchanged. Review and publish separately.'),
    list.childElementCount ? list : el('p','No existing duties on this plan from today.'));
  if (blocked) dialog.error.textContent = 'Clear the affected assignments or No relief decisions before changing this plan.';
  else dialog.submit(removing ? 'Deactivate' : 'Save changes', save);
  dialog.show();
}

function periodLabel(row,level) {
  if (row.followLevels?.includes(level)) return 'Follow timetable';
  return row.periodsByLevel[level].map(p=>'P'+p).join(', ') || 'Select periods';
}

function recessEditor(host, recess, day, starts, submit, days, published, mark) {
  const draft = el('div', null, 'ops-recess-form');
  const list = el('div');
  const top = el('div', null, 'ops-actions');
  let originalName = recess.baseName;
  let showPreview, planChanged = false;
  const discardPlan = () => !planChanged || confirm('Discard unsaved changes to this recess plan?');
  const base = control(top, 'Group name', 'text', recess.baseName, v => { recess.baseName = v; showPreview(); });
  base.maxLength = 80;
  const persist = (rows, existing, savingPlan=false) => submit(() => {
    const next = validateRecess({baseName:originalName,activations:rows});
    validateRecessChange(next,{days,recess},starts);
    if (originalName!==recess.baseName) throw Error('Choose Save name or restore the group name before changing recess plans.');
    if (!savingPlan && !discardPlan()) return;
    if (!existing) return {recess:next};
    reviewRecessEdit(existing,next,days,published,starts,()=>submit(()=>({recess:next})));
  });
  top.append(button('Save name', () => submit(() => ({
    recess:validateRecess({baseName:recess.baseName.trim(),activations:recess.activations}),
  }), saved => {
    originalName = base.value = recess.baseName = saved.recess.baseName;
    showPreview();
  })));
  host.append(el('p','For indoor recess, add supervision by class. Assign and publish separately.', 'hint'),
    top, draft, list);
  function edit(existing) {
    if (!discardPlan()) return;
    draft.replaceChildren();
    const row = structuredClone(existing || {
      id:crypto.randomUUID(),from:day.date,to:day.date,levels:[],periodsByLevel:{},
    });
    const range = el('div',null,'ops-actions');
    control(range,'From','date',row.from,v => {
      row.from = v;
      end.min = v;
      if (v > row.to) row.to = end.value = v;
      show();
    });
    const end = control(range,'To','date',row.to,v => { row.to = v; show(); });
    end.min = row.from;
    const fields = el('fieldset');
    fields.append(el('legend','Levels and recess periods'),
      el('p','Follow timetable uses each class’s break in the applied STAPLER plan or the baseline for that day. Selected periods stay fixed when breaks move.', 'hint'));
    const preview = el('div', null, 'ops-recess-groups');
    preview.setAttribute('aria-live','polite');
    let originalPlan;
    showPreview = show;
    function show() {
      if (originalPlan) {
        planChanged = JSON.stringify(row)!==originalPlan;
        mark(planChanged || originalName!==recess.baseName);
      }
      preview.replaceChildren();
      if (!row.levels.length) return;
      const today = singaporeToday();
      if (row.from < today && row.to >= today) preview.append(el('p','Past dates stay unchanged.'));
      for (const entry of recessRange(row,days,starts,today)) {
        const card = el('article');
        card.append(el('strong',entry.date));
        if (entry.note) card.append(el('span',entry.note));
        for (const issue of entry.issues || []) card.append(el('span',issue,'error'));
        for (const level of row.levels) {
          const classes = entry.classes?.filter(c=>c.level===level);
          if (!classes?.length) continue;
          const duties = entry.slots.filter(s=>s.level===level);
          const times = starts?.[entry.date] || starts || days[entry.date]?.periodStarts || {};
          const count = entry.issues.length ? 'Check timetable' : duties.length+(duties.length===1?' duty':' duties');
          card.append(el('strong','Primary '+level+' · '+count));
          for (const c of classes) {
            const slots = duties.filter(s=>s.className===c.name);
            const details = [c.name,recess.baseName.trim()+' '+c.suffix,c.venue || 'Venue unconfirmed'];
            if (slots.length) details.push(slots[0].sources.join(', '),
              slots.map(s=>'P'+s.period+' '+(startAt(times,s.period) || '')).join(', '));
            else if (entry.noRecess.has(c.key)) details.push('No recess');
            card.append(el('span',details.join(' · ')));
          }
        }
        preview.append(card);
      }
    }
    for (const l of levels) {
      const line = el('div',null,'ops-recess-level');
      const holder = el('div');
      const previewTimes = el('span');
      const choice = el('div',null,'ops-recess-level');
      const grid = el('div');
      let fixed = row.periodsByLevel[l] || [];
      const follow = control(choice,'Follow timetable for P'+l,'checkbox',
        row.followLevels?.includes(l) || false,()=>refresh());
      holder.append(choice,grid);
      function refresh() {
        const selected = row.levels.includes(l);
        holder.hidden = !selected;
        const followed = row.levels.filter(level=>level===l ? follow.checked : row.followLevels?.includes(level));
        if (followed.length) row.followLevels = followed;
        else delete row.followLevels;
        grid.replaceChildren();
        if (selected && !follow.checked) {
          row.periodsByLevel[l] = fixed;
          grid.append(periodGrid(starts,fixed,v=>{
            row.periodsByLevel[l] = fixed = v;
            previewTimes.textContent = periodLabel(row,l);
            show();
          }));
        } else delete row.periodsByLevel[l];
        previewTimes.textContent = selected ? periodLabel(row,l) : '';
        show();
      }
      control(line,'Primary '+l, 'checkbox', row.levels.includes(l), on=>{
        row.levels = levels.filter(n=>n===l ? on : row.levels.includes(n));
        refresh();
      });
      line.append(previewTimes);
      fields.append(line,holder);
      holder.hidden = !row.levels.includes(l);
      if (!holder.hidden) refresh();
    }
    // Establish the starting point after normalising the period controls.
    originalPlan = JSON.stringify(row);
    planChanged = false;
    mark(originalName!==recess.baseName);
    const actions = el('div',null,'ops-actions');
    actions.append(button(existing ? 'Save changes' : 'Activate', () => persist(existing
      ? recess.activations.map(a => a.id === row.id ? row : a)
      : [...recess.activations,row],existing,true), 'primary'), button('Clear', () => edit()));
    draft.append(range,fields,el('small','Check form classes and venues on each date. Overlapping plans share duties.', 'hint'), preview,actions);
  }
  edit();
  list.append(el('h3','Recess plans'));
  if (!recess.activations.length) list.append(el('p','No recess plans yet.', 'hint'));
  for (const row of recess.activations) {
    const panel = el('div', null, 'ops-toolbar');
    const labels = row.levels.map(l => 'Primary '+l+' · '+periodLabel(row,l));
    panel.append(el('strong', row.from === row.to ? row.from : row.from+' to '+row.to),
      el('span', labels.join(' / ')),
      button('Edit', () => { edit(row); draft.querySelector('input').focus(); }),
      button('Deactivate', () => persist(recess.activations.filter(a => a.id !== row.id),row),'ops-danger-text'));
    list.append(panel);
  }
}

export function rosterRules({ui, tab, day, days, published = {}, starts, absenceTypes = [], recess, save, admin}) {
  const root = ui.tools || ui;
  root.classList.add('ops-page');
  root.replaceChildren(el('h2',tab));
  if (!admin) {
    root.append(el('p','Only administrators can edit these rules.'));
    return;
  }
  const host = el('div');
  const status = el('p',null,'error');
  status.setAttribute('role','alert');
  const warning = el('p',null,'hint');
  warning.setAttribute('role','status');
  warning.hidden = true;
  root.append(warning,host,status);
  function mark(dirty) {
    if (dirty) host.dataset.reportEditing = tab;
    else delete host.dataset.reportEditing;
    warning.hidden = !dirty;
    warning.textContent = dirty ? 'Unsaved changes' : '';
  }
  async function submit(prepare, keepEditor) {
    if (host.inert) return;
    host.inert = true;
    try {
      const changes = prepare();
      status.textContent = '';
      if (changes) {
        await save(changes,{keepEditor:!!keepEditor});
        if (keepEditor) keepEditor(changes);
        else mark(false);
      }
    } catch (e) {
      status.textContent = e.message;
    } finally {
      host.inert = false;
    }
  }
  if (tab === 'Manage Absence Type') typeEditor(host, structuredClone(absenceTypes), starts, submit, mark);
  else recessEditor(host, structuredClone(recess || {baseName:'Haze Recess',activations:[]}),
    day, starts, submit, days || {[day.date]:day}, published, mark);
}
