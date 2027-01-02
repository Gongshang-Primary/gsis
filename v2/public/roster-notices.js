// Directions are evaluated against each published duty. A draft preview must
// use the same projection and matching rules as publication and acknowledgement.
import { button, el, modal } from './ui.js';
import { actions, confirmAction } from './suite-calendar-ui.js';
import { classNames, membership, validMembership, lessonTextLimit } from './roster-membership.js';
import { display } from './suite-roster-policy.js';

const choices = (values, max, valid) => Array.isArray(values) &&
  values.length <= max && new Set(values).size === values.length && values.every(valid);
const plain = (s, limit) => typeof s === 'string' && s === s.trim() && !!s &&
  s.length <= limit && !/[\u0000-\u001f\u007f]/.test(s);
const keys = ['id', 'text', 'enabled', 'levels', 'periods', 'classes', 'groups'];

export function validateCustomInstructions(rows) {
  if (!Array.isArray(rows) || rows.length > 50 || JSON.stringify(rows).length > 60000)
    throw Error('Use up to 50 short directions.');
  const ids = new Set();
  for (const r of rows) {
    if (!r || Object.keys(r).some(k => !keys.includes(k)) ||
      !plain(r.id, 64) || !/^[a-z0-9_-]+$/i.test(r.id) || ids.has(r.id) ||
      typeof r.enabled !== 'boolean' || !plain(r.text, 500) ||
      !choices(r.levels, 6, n => Number.isInteger(n) && n >= 1 && n <= 6) ||
      !choices(r.periods, 17, n => Number.isInteger(n) && n >= 0 && n <= 16) ||
      !choices(r.classes, 100, value => plain(value, 120)) ||
      (Object.hasOwn(r,'groups') && !choices(r.groups,100,value=>plain(value,lessonTextLimit))))
      throw Error('Check the levels, periods, classes, teaching groups and message.');
    ids.add(r.id);
  }
  return rows;
}

const levelOf=name=>Number(name.match(/^(?:P(?:ri(?:mary)?)?\s*)?([1-6])(?!\d)/i)?.[1]);
const matches=(values,name)=>!values.length || values.some(value=>value.toLowerCase()===name.toLowerCase());

// A shared row's summary can combine different classes and groups. Never
// synthesize a relationship between labels from different members.
function members(row) {
  const source=Object.hasOwn(row,'members') ? row.members : [row];
  if (!Array.isArray(source)) return [];
  return source.flatMap(member=>{
    if (!member || !validMembership(member) || !member.className.trim()) return [];
    return [{classes:classNames(member),group:membership(member)[1]}];
  });
}

export function applies(rule,row) {
  if (rule.periods.length && !rule.periods.includes(row.period)) return false;
  // A missing groups field identifies earlier exact-label rules. Opening,
  // pausing or editing one must not expand its audience to partial matches.
  if (!Object.hasOwn(rule,'groups')) {
    const label=String(row.className || '').trim();
    const level=Number(label.match(/^(?:P(?:rimary)?\s*)?([1-6])(?!\d)/i)?.[1]);
    return (!rule.levels.length || (!row.groupOnly && rule.levels.includes(level))) &&
      matches(rule.classes,label);
  }
  if (!rule.classes.length && !rule.levels.length && !rule.groups.length) return true;
  return members(row).some(({classes,group})=>matches(rule.groups,group) &&
    ((!rule.classes.length && !rule.levels.length) || classes.some(name=>
      matches(rule.classes,name) && (!rule.levels.length || rule.levels.includes(levelOf(name))))));
}

export function directions(rules, row) {
  return [...new Set((rules || []).filter(r => r.enabled && applies(r, row)).map(r => r.text))];
}

function checks(label, start, end, values) {
  const group = el('fieldset', null, 'ops-inline-checks');
  group.append(el('legend', label));
  for (let i = start; i <= end; i++) {
    const line = el('label', null, 'check');
    const input = el('input');
    input.type = 'checkbox';
    input.value = String(i);
    input.checked = values.includes(i);
    line.append(input, 'P' + i);
    group.append(line);
  }
  return group;
}

// Use lines, not punctuation, to preserve a literal comma in a group or a
// saved combined label. A future date may introduce names not yet listed.
function targetField(dialog,label,values,options) {
  const wrapper=el('label',label);
  const input=el('textarea');
  input.rows=2;
  input.value=values.join('\n');
  input.placeholder='One exact name per line';
  const read=()=>[...new Set(input.value.split('\n').map(s=>s.trim()).filter(Boolean))];
  wrapper.append(input);
  dialog.add(wrapper);
  if (options.size) {
    const select=el('select');
    select.setAttribute('aria-label','Add from this date · '+label);
    select.add(new Option('Add from this date…',''));
    for (const value of [...options].sort((a,b)=>a.localeCompare(b,'en',{numeric:true})))
      select.add(new Option(value,value));
    select.onchange=()=>{
      if (select.value) {
        input.value=[...new Set([...read(),select.value])].join('\n');
        input.dispatchEvent(new Event('input'));
      }
      select.value='';
    };
    dialog.add(select);
  }
  return {input,read};
}

// This is a guide to names seen on loaded dates, not a count of recipients.
// Use original lesson members, not the combined caption of a shared duty.
function groupIndex(data) {
  const result=new Map(), seen=new Set();
  function collect(rows) {
    for (const row of rows || []) {
      const parts=Object.hasOwn(row,'members') ? row.members : [row];
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        if (typeof part?.className!=='string' || (!part.groupOnly && !part.className.includes(' · '))) continue;
        const key=(part.groupOnly ? 'group:' : 'class:')+part.className;
        if (seen.has(key) || !validMembership(part)) continue;
        seen.add(key);
        const group=membership(part)[1].toLowerCase();
        const names=result.get(group) || new Set();
        if (part.groupOnly) names.add('');
        else for (const name of classNames(part)) names.add(name);
        result.set(group,names);
      }
    }
  }
  for (const day of Object.values(data.days || {})) collect(day.lessons);
  for (const rows of Object.values(data.published || {})) collect(rows);
  return result;
}

const broadGroup=rule=>rule.groups?.length && !rule.classes.length;
const broadNote='This applies to all matching classes across dates. The other filters still apply.';

export function customNotices(ui, ctx, date, render) {
  if (ctx.user?.role!=='admin') return;
  const rules = ctx.data.customInstructions || [];
  const published = ctx.data.published?.[date];
  let known;
  function scope(rule) {
    known ??= groupIndex(ctx.data);
    const names=new Set();
    for (const group of rule.groups)
      for (const name of known.get(group.toLowerCase()) || []) names.add(name);
    const standalone=names.delete('');
    const classes=[...names].sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
    const text=[
      classes.length ? 'Loaded dates include '+classes.join(', ')+' before level and period filters.' :
        'No linked class found on loaded dates.',
      standalone && 'Also seen without a class.',
    ].filter(Boolean).join(' ');
    return {classes,text};
  }
  function activationNote(row) {
    return !row.enabled && broadGroup(row)
      ? [broadNote,scope(row).text,'Use Edit to limit the classes. Current duties stay unchanged.'].join(' ')
      : 'This affects future publications. Current duties stay unchanged.';
  }
  const persist = async next => {
    await ctx.save({ customInstructions: validateCustomInstructions(next) });
    render();
  };
  function edit(current) {
    const rule = current || { id: crypto.randomUUID(), text: '', levels: [], periods: [], classes: [], groups:[], enabled: false };
    const exact=!Object.hasOwn(rule,'groups');
    let draft;
    try { if (ctx.data.days?.[date]) draft=display(ctx.data.days[date]); }
    catch { /* An incomplete draft cannot establish future recipients. */ }
    const rows=[...(draft || []),...(published || [])];
    const labels=rows.flatMap(members);
    const dialog = modal('Relief directions', true);
    const levels = checks('Primary levels', 1, 6, rule.levels);
    const periods = checks('Periods', 0, 16, rule.periods);
    dialog.add(el('p', exact ?
      'This saved rule matches the full Class / TG label. Add a new rule to target individual classes or teaching groups.' :
      'Leave a filter blank for all. Level, class and teaching group must match the same lesson and class.'), levels, periods,
      el('p','Choose from this date or enter one exact name per line.','hint'));
    const classes=targetField(dialog,exact ? 'Exact Class / TG labels' : 'Classes',rule.classes,
      new Set(exact ? rows.map(r=>r.className).filter(Boolean) : labels.flatMap(m=>m.classes)));
    const groups=exact ? null : targetField(dialog,'Teaching groups',rule.groups,
      new Set(labels.map(m=>m.group).filter(Boolean)));
    const message = dialog.field('Instructions for relief teachers', rule.text);
    message.maxLength = 500;
    message.required = true;
    const enabled = dialog.field('Apply on future publications', '', 'checkbox');
    enabled.checked = rule.enabled;
    const audience=el('fieldset',null,'notice-audience');
    const summary=el('p');
    const limit=el('select');
    limit.setAttribute('aria-label','Limit to class');
    limit.onchange=()=>{
      if (!limit.value) return;
      classes.input.value=limit.value;
      showMatches();
      classes.input.focus();
    };
    const include=el('input');
    include.type='checkbox';
    const consent=el('label',null,'check');
    consent.append(include,'Include all matching classes');
    include.oninput=()=>{ dialog.error.textContent=''; };
    audience.append(el('legend','Teaching group scope'),summary,limit,consent);
    dialog.add(audience);
    const preview = el('div', null, 'hint');
    preview.setAttribute('role', 'status');
    dialog.add(preview,el('p','Saving sends nothing. Review WhatsApp updates when publishing.','hint'));
    const picks = field => [...field.querySelectorAll('input:checked')].map(input => Number(input.value));
    const read = () => ({
      id: rule.id, text: message.value.trim(), levels: picks(levels), periods: picks(periods),
      classes:classes.read(), ...(groups && {groups:groups.read()}),
      enabled: enabled.checked,
    });
    function showMatches() {
      const filter = read();
      dialog.error.textContent='';
      include.checked=false;
      audience.hidden=!broadGroup(filter);
      if (!audience.hidden) {
        const found=scope(filter);
        summary.textContent=broadNote+' '+found.text;
        limit.hidden=!found.classes.length;
        limit.replaceChildren(new Option('Limit to class…',''),...found.classes.map(c=>new Option(c,c)));
        consent.hidden=!filter.enabled;
      }
      preview.replaceChildren(el('strong','Matching assignments · '+date));
      for (const [label,source] of [['Draft',draft],['Published',published]]) {
        if (!source) {
          preview.append(el('div',label+' unavailable'));
          continue;
        }
        const matches=source.filter(r=>r.coverStaffId && applies(filter,r));
        const list=matches.slice(0,8).map(r=>'P'+r.period+' '+(r.groupOnly ? 'TG ' : '')+(r.className || 'Class unavailable'));
        preview.append(el('div',[label+' · '+matches.length,...list,matches.length>8 && '…'].filter(Boolean).join(' · ')));
      }
    }
    for (const input of [levels,periods,classes.input,groups?.input,enabled].filter(Boolean)) input.oninput = showMatches;
    showMatches();
    dialog.submit('Save directions', () => {
      const row = read();
      if (row.enabled && broadGroup(row) && !include.checked) {
        include.focus();
        throw Error('Limit the classes or confirm that you want to include all matching classes.');
      }
      return persist(current ? rules.map(r => r === current ? row : r) : [...rules, row]);
    });
    dialog.show();
  }
  ui.tools.append(button('Add directions', () => edit(), 'primary'));
  ui.tools.after(el('p', 'Active rules apply when you publish. Only matching relief teachers see them. Changes require a new publication.', 'hint'));
  ui.render('Custom Notifications', rules.map(r => ({
    ...r, status: r.enabled ? 'On' : 'Off',
    filters: [
      r.levels.length ? 'Levels ' + r.levels.join(', ') : 'All levels',
      r.periods.length ? 'Periods ' + r.periods.join(', ') : 'All periods',
      ...(Object.hasOwn(r,'groups') ? [
        r.classes.length ? 'Classes '+r.classes.join(' / ') : 'All classes',
        r.groups.length ? 'Teaching groups '+r.groups.join(' / ') : 'All teaching groups',
      ] : ['Exact labels · '+(r.classes.join(' / ') || 'All classes and TGs')]),
    ].join(' · '),
  })), [
    ['status','Status'], ['filters','Applies to'], ['text','Instructions'],
    ['actions','Actions', row => actions(
      button('Edit', () => edit(rules.find(r => r.id === row.id))),
      button(row.enabled ? 'Pause' : 'Activate', () => confirmAction(
        row.enabled ? 'Pause directions?' : 'Activate directions?',
        activationNote(row),
        row.enabled ? 'Pause' : 'Activate',
        () => persist(rules.map(r => r.id === row.id ? { ...r, enabled: !r.enabled } : r)))),
      button('Remove', () => confirmAction('Remove directions?', 'Earlier publications keep their instructions.',
        'Remove', () => persist(rules.filter(r => r.id !== row.id)))),
    )],
  ]);
}
