import { editSummaryTimes } from './duty-summary-editor.js';
import {subjectSettings} from './roster-subject-settings.js';
import { defaultPeerCutoff } from './roster-peer-clock.js';
import { reliefPeriods,settingsPeriods } from './roster-periods.js';
import { button, el, modal } from './ui.js';
import { pick } from './suite-calendar-ui.js';
import { defaultPolicy, matches, validatePolicy } from './suite-roster-engine.js';
import { groups, periods, PREFERENCES } from './suite-roster-policy.js';

export const preferenceDescriptions = {
  dailyCapacity: ['Daily capacity', 'Choose the lighter day, then the most room for cover.'],
  alternatives: [
    'Fewer alternative relief periods',
    'Keep staff with more eligible periods available for other lessons.',
  ],
  weeklyRemaining: ['More weekly R remaining', 'Prefer staff with more unused weekly relief quota.'],
  rotation: ['Rotation order', 'Prefer teachers earlier in the relief rotation.'],
  subjectMatch: ['Same teaching subject', 'Prefer teachers who teach the lesson subject.'],
  levelMatch: ['Same teaching level', 'Prefer teachers who teach the primary level.'],
};
const groupKey = (g) => (g === 'Daily ad hoc' ? 'dailyAdhoc' : g);
const groupName = (g) => ({ dailyAdhoc: 'Daily ad hoc', JnrKP: 'Junior KP', EO: 'Other EOs' })[g] || g;
const norm = (v) => v.trim().toUpperCase();
const unique = (items) => [...new Set(items)];
const join = (tag, cls, ...nodes) => {
  const node = el(tag, null, cls);
  node.append(...nodes);
  return node;
};
const row = (...items) => join('div', 'roster-row', ...items);
function check(label, value, change) {
  const field = el('input');
  field.type = 'checkbox';
  field.checked = value;
  field.onchange = () => change(field.checked);
  return join('label', 'roster-check', field, label);
}
function field(label, value, change, props = {}) {
  const input = el('input');
  Object.assign(input, props, { value });
  input.oninput = () => change(input.value);
  return join('label', '', label, input);
}
function limit(label, value, change, optional = true) {
  return field(label, value ?? '', (v) => change(v === '' ? null : Number(v)), {
    type: 'number',
    min: 1,
    max: 40,
    required: !optional,
    placeholder: optional ? 'No limit' : '',
  });
}
function dropTarget(node, key, move) {
  const valid = (e) => e.dataTransfer.types.includes(key);
  node.ondragover = (e) => {
    if (!valid(e)) return;
    e.preventDefault();
    node.classList.add('roster-target');
  };
  node.ondragleave = (e) => {
    if (!node.contains(e.relatedTarget)) node.classList.remove('roster-target');
  };
  node.ondrop = (e) => {
    node.classList.remove('roster-target');
    if (!valid(e)) return;
    e.preventDefault();
    move(e.dataTransfer.getData(key));
  };
}
function drag(node, key, value) {
  node.draggable = true;
  node.ondragstart = (e) => {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(key, value);
  };
}
function choices(subjects, picked, label, save) {
  const list = el('div', null, 'roster-choices');
  const selected = new Set(picked.map(norm));
  const render = (query) => {
    list.replaceChildren(
      ...subjects
        .filter((s) => norm(s).includes(norm(query)))
        .map((s) =>
          check(s, selected.has(norm(s)), (on) => {
            if (on) selected.add(norm(s));
            else selected.delete(norm(s));
            save([...selected]);
          }),
        ),
    );
    if (!list.childElementCount) list.append(el('span', 'No matching subjects.'));
  };
  render('');
  return join('div', '', field(label, '', render, { type: 'search', placeholder: 'Search subjects' }), list);
}

export function editSetting(day, save, defaultsOnly = false,ctx={}) {
  const readonly = !save;
  const policy = validatePolicy(day.policy);
  day = { ...day, policy };
  function lockFields() {
    if (!readonly) return;
    for (const control of body.querySelectorAll('button,input,select')) {
      if (control.getAttribute('aria-label') === 'Choose layer' || control.closest('.roster-subject-settings') && ['search','checkbox'].includes(control.type)) continue;
      control.disabled = true;
    }
    for (const node of body.querySelectorAll('[draggable]')) node.draggable = false;
    for (const node of body.querySelectorAll('.roster-layer,.roster-pref')) node.ondrop = null;
  }
  const dialog = modal(defaultsOnly ? 'System config · Defaults' : 'System config · ' + day.date, true);
  const nav = row(),
    body = el('div', null, 'roster-body');
  nav.classList.add('roster-tabs');
  dialog.add(nav, body);
  const subjects = unique(day.lessons.map((l) => norm(l.subject))).sort();
  const tags = groups.filter((g) => g !== 'Excluded');
  const master = defaultPolicy();
  let selected = 0,
    moving = '',
    section = 'Priority layers';
  const asString = (x) => (typeof x === 'string' ? x : x.value);
  const lines = () => policy.layers;
  function showLayers() {
    const scale = pick(
      'Number of layers',
      Array.from({ length: 9 }, (_, i) => i + 1),
      lines().length,
      (raw) => {
        const n = Number(raw);
        if (n < lines().length) {
          const removed = lines().splice(n);
          lines()
            .at(-1)
            .groups.push(...removed.flatMap((l) => l.groups));
          selected = Math.min(selected, n - 1);
        }
        while (lines().length < n) {
          const blank = structuredClone(master.layers.at(-1));
          lines().push({ ...blank, id: lines().length + 1, groups: [] });
        }
        showLayers();
      },
    );
    const board = el('div');
    const move = (g, l) => {
      if (!lines().some((a) => a.groups.includes(g))) return;
      for (const a of lines()) a.groups = a.groups.filter((x) => x !== g);
      l.groups.push(g);
      moving = '';
      paint();
    };
    function paint() {
      board.replaceChildren();
      for (const [i, l] of lines().entries()) {
        const title = button('Layer ' + (i + 1), () => move(moving, l));
        title.disabled = !moving;
        if (moving) title.setAttribute('aria-label', 'Move ' + groupName(moving) + ' to layer ' + (i + 1));
        const chips = row();
        for (const g of l.groups) {
          const chip = button(groupName(g), () => {
            moving = moving === g ? '' : g;
            paint();
            [...board.querySelectorAll('[draggable]')].find((b) => b.textContent === groupName(g))?.focus();
          });
          chip.setAttribute('aria-pressed', String(moving === g));
          drag(chip, 'application/x-roster-group', g);
          chips.append(chip);
        }
        if (!l.groups.length) chips.append(el('span', 'Drop a group here'));
        const area = join('div', 'roster-layer', title, chips);
        area.dataset.layer = i + 1;
        dropTarget(area, 'application/x-roster-group', (g) => move(g, l));
        board.append(area);
      }
    }
    const ranking = pick('Ranking within each layer', [
      ['gap', 'Largest R gap, then rotation'],
      ['capacity', 'Daily capacity and layer rules'],
    ], policy.ranking, (value) => {
      policy.ranking = value;
      showLayers();
    });
    body.replaceChildren(
      el('h3', 'Allocate in priority order'),
      row(join('label', '', 'Number of layers', scale), join('label', '', 'Ranking within each layer', ranking)),
      el('p', policy.ranking === 'gap'
        ? 'Use the most weekly R left. Rotate ties. Give daily ad hoc staff the fewest duties first.'
        : 'Use the saved priorities below. Spiral rounds give each available teacher a turn before a second duty.'),
      el('p', 'Drag a group or tap it, then tap its new layer. Removing a layer moves its groups and drops its rules.'),
      board,
      el(
        'p',
        'Daily ad hoc teachers need availability only. Other staff need a baseline timetable and weekly R remaining.',
      ),
      button('Edit layer rules', () => changeSection('Layer rules')),
    );
    paint();
  }
  function showRules() {
    const layer = lines()[selected];
    const select = pick(
      'Choose layer',
      lines().map((l, i) => [
        i,
        'Layer ' + (i + 1) + ' · ' + (l.groups.map(groupName).join(', ') || 'Empty'),
      ]),
      selected,
      (v) => {
        selected = Number(v);
        changeSection('Layer rules');
      },
    );
    const limits = join(
      'div',
      'roster-controls',
      limit('Daily total periods', layer.maxTotal, (v) => (layer.maxTotal = v)),
      limit('Daily relief periods', layer.maxRelief, (v) => (layer.maxRelief = v)),
      limit('Consecutive periods', layer.maxConsecutive, (v) => (layer.maxConsecutive = v)),
    );
    const prefs = el('div');
    const enable = new Set(layer.preferences);
    let order = unique([...(layer.preferenceOrder || layer.preferences), ...PREFERENCES]).filter(
      (k) => PREFERENCES.includes(k),
    );
    function refresh() {
      layer.preferenceOrder = [...order];
      layer.preferences = order.filter((key) => enable.has(key));
      const visible = order.filter((k) =>
        policy.ranking === 'capacity' || !['weeklyRemaining', 'rotation'].includes(k));
      prefs.replaceChildren(
        ...visible.map((key, i) => {
          const [name, hint] = preferenceDescriptions[key] || [key, ''];
          const move = (from, to) => {
            if (from < 0 || to < 0 || to >= visible.length) return;
            const target = order.indexOf(visible[to]);
            order.splice(target, 0, ...order.splice(order.indexOf(visible[from]), 1));
            refresh();
          };
          const mark = check(name, enable.has(key), (yes) => {
            if (yes) enable.add(key);
            else enable.delete(key);
            layer.preferences = order.filter((k) => enable.has(k));
          });
          const arrows = ['↑', '↓'].map((arrow, n) => {
            const j = i + (n === 0 ? -1 : 1);
            const b = button(arrow, () => {
              move(i, j);
              prefs.children[j]?.querySelectorAll('button')[n]?.focus();
            });
            b.setAttribute('aria-label', 'Move ' + name + (n ? ' down' : ' up'));
            b.disabled = j < 0 || j >= visible.length;
            return b;
          });
          const item = join(
            'div',
            'roster-pref',
            el('strong', '⠿ ' + (i + 1)),
            join('div', '', mark, el('small', hint)),
            ...arrows,
          );
          drag(item, 'application/x-roster-pref', key);
          dropTarget(item, 'application/x-roster-pref', (k) => move(visible.indexOf(k), i));
          return item;
        }),
      );
    }
    refresh();
    const rules = el('div');
    const blocks = Object.entries(layer.continuity);
    const options = unique([...subjects, ...blocks.map(([k]) => k)]).sort();
    function redraw() {
      layer.continuity = Object.fromEntries(blocks);
      const add = button('Add subject rule', () => {
        const key = options.find((k) => !Object.hasOwn(layer.continuity, k));
        if (key) {
          blocks.push([key, 2]);
          redraw();
        }
      });
      add.disabled = options.length === blocks.length;
      rules.replaceChildren(
        ...blocks.map(([key, n], i) => {
          const choice = pick(
            'Block subject ' + (i + 1),
            options.filter((s) => key === s || !Object.hasOwn(layer.continuity, s)),
            key,
            (v) => {
              blocks[i][0] = v;
              redraw();
            },
          );
          const count = limit(
            'Consecutive periods',
            n,
            (v) => {
              blocks[i][1] = v;
              layer.continuity[key] = v;
            },
            false,
          );
          const rule = row(
            join('label', '', 'Subject', choice),
            count,
            button('Remove rule', () => {
              blocks.splice(i, 1);
              redraw();
            }),
          );
          rule.classList.add('roster-rule');
          return rule;
        }),
        add,
      );
    }
    redraw();
    body.replaceChildren(
      el('h3', 'Rules within each layer'),
      select,
      el('h3', 'Maximum periods'),
      limits,
      el('p', 'Leave a maximum blank to remove that limit.'),
      policy.ranking === 'capacity'
        ? check('Spiral rounds by duties already assigned', layer.spiral, (v) => (layer.spiral = v))
        : el('p', 'Use the R gap and rotation first. The preferences below break remaining ties.'),
      el('h3', 'Same relief teacher for consecutive periods'),
      rules,
      el('h3', 'Preferences'),
      el(
        'p',
        'Drag or use arrows to reorder. Untick to skip. All limits still apply.',
      ),
      prefs,
      button('Restore default order', () => {
        order = [...PREFERENCES];
        refresh();
      }),
    );
  }
  function showSystem() {
    const toItems = (value) => unique(value.split(',').map(norm).filter(Boolean));
    function group(title, ...nodes) {
      const panel = join('details', '', el('summary', title), ...nodes);
      panel.open = true;
      return panel;
    }
    const excluded = el('div');
    function renderExcluded() {
      const patterns = policy.noReliefSubjects.map(asString).filter((x) => x.includes('*'));
      const exact = policy.noReliefSubjects.map(asString).filter((x) => !x.includes('*'));
      const input = el('input');
      input.setAttribute('aria-label', 'Wildcard pattern');
      input.placeholder = 'PD* or BLK*';
      const add = button('Add exclusion pattern', () => {
        if (!input.value.trim()) return;
        policy.noReliefSubjects = unique([...policy.noReliefSubjects, norm(input.value)]);
        renderExcluded();
      });
      input.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          add.click();
        }
      };
      const preview = el('div', null, 'roster-preview');
      function update() {
        const covered = subjects.filter((s) => matches(s, policy.noReliefSubjects));
        preview.textContent =
          'Excluded timetable subjects (' + covered.length + ') · ' + (covered.join(', ') || 'None');
      }
      const chips = patterns.map((p) =>
        button(p + ' ×', () => {
          policy.noReliefSubjects = policy.noReliefSubjects.filter((x) => asString(x) !== p);
          renderExcluded();
        }),
      );
      excluded.replaceChildren(
        el('p', 'An asterisk matches any characters. Add a pattern or choose individual subjects.'),
        row(join('label', '', 'Wildcard pattern', input), add),
        row(...chips),
        choices(
          unique([...subjects.filter((s) => !matches(s, patterns)), ...exact]),
          exact,
          'Find a subject',
          (v) => {
            policy.noReliefSubjects = [...patterns, ...v];
            update();
          },
        ),
        preview,
      );
      update();
    }
    renderExcluded();
    const saved = () =>
      policy.sharedCoverSubjects.length ? policy.sharedCoverSubjects : policy.sharedCoverOff || [];
    const shared = el('div');
    function updateShared(enabled) {
      const items = saved().map(asString);
      policy.sharedCoverSubjects = enabled ? items : [];
      policy.sharedCoverOff = enabled ? [] : items;
      shared.replaceChildren(
        check('Combine cover with a present co-teacher', enabled, updateShared),
        el(
          'p',
          'For selected subjects in the same period and venue, a present teacher covers the lesson. If all are absent, the lesson needs one relief teacher.',
        ),
      );
      if (enabled)
        shared.append(
          choices(
            unique([...subjects, ...items]),
            items,
            'Find a shared lesson subject',
            (v) => (policy.sharedCoverSubjects = v),
          ),
        );
    }
    updateShared(!!policy.sharedCoverSubjects.length);
    const numbers=settingsPeriods(day,ctx.periodStarts,ctx.rosterPeriodLimits?.[day.date]);
    const visible=new Set(numbers);
    const kept=values=>{
      const hidden=values.filter(n=>!visible.has(n));
      return hidden.length ? el('small','Saved outside this timetable · '+hidden.map(n=>'P'+n).join(', '),'hint') : '';
    };
    const required=join('div','roster-choices',...numbers.map(n=>
      check('P'+n,reliefPeriods(policy).includes(n),on=>{
        const changed=new Set(reliefPeriods(policy));
        if(on) changed.add(n);
        else changed.delete(n);
        policy.reliefPeriods=[...changed].sort((a,b)=>a-b);
      })));
    required.setAttribute('role','group');
    required.setAttribute('aria-label','Relief periods');
    const restrict = el('div');
    const rules = Object.entries(policy.employmentRestrictedPeriods);
    const allowedGroups = tags.filter((g) => g !== 'Daily ad hoc');
    function renderRestrictions() {
      function set() {
        policy.employmentRestrictedPeriods = Object.fromEntries(rules);
      }
      set();
      const add = button('Add employment rule', () => {
        const key = allowedGroups.find((g) => !rules.some(([k]) => k === g));
        if (key) {
          rules.push([key, []]);
          renderRestrictions();
        }
      });
      add.disabled = allowedGroups.every((g) => rules.some(([k]) => k === g));
      restrict.replaceChildren(
        ...rules.map(([key, values], i) => {
          const options = unique([key, ...allowedGroups.filter((g) => !rules.some(([k]) => k === g))]);
          const select = pick(
            'Employment type ' + (i + 1),
            options.map((k) => [k, groupName(k)]),
            key,
            (v) => {
              rules[i][0] = v;
              renderRestrictions();
            },
          );
          const del = button('Remove rule', () => {
            rules.splice(i, 1);
            renderRestrictions();
          });
          const times = join(
            'div',
            'roster-choices',
            ...numbers.map(period =>
              check('P' + period, values.includes(period), (on) => {
                rules[i][1] = on
                  ? [...rules[i][1], period].sort((a, b) => a - b)
                  : rules[i][1].filter((p) => p !== period);
                set();
              }),
            ),
          );
          return join('div', 'roster-rule', row(select, del), times, kept(values));
        }),
        add,
      );
    }
    renderRestrictions();
    const summaryStatus = el('p','All dates. Save these times separately from allocation rules.');
    summaryStatus.setAttribute('role','status');
    body.replaceChildren(
      el('h3', 'Before allocation'),
      defaultsOnly
        ? ''
        : field('Started periods on ' + day.date, day.started, (v) => (day.started = v), {
            placeholder: '0-3,6',
          }),
      !readonly && ctx.whatsapp ? group('Duty SMC WhatsApp summaries',summaryStatus,
        button('Edit summary times',()=>editSummaryTimes(ctx,summaryStatus))) : '',
      group('Colleague requests',
        field('Reservation cutoff in Singapore',policy.peerCutoff ?? defaultPeerCutoff,
          v=>{policy.peerCutoff=v;},{type:'time',required:true}),
        el('p','New requests hold the lesson and colleague until this time on the duty date or the first bell, whichever is earlier. Existing requests keep their original cutoff. After the hold ends, a colleague can still accept an unfilled lesson before it starts.')),
      group('Periods requiring relief',
        el('p','Select the periods that need cover on '+day.date+'. Other lessons stay on the timetable. Existing decisions stay visible for review.'),
        required,kept(reliefPeriods(policy))),
      group('Subjects excluded from automatic relief', excluded),
      group('Subject families and teaching groups',subjectSettings(policy,ctx.quotaInputs?.teachingGroupSource,readonly)),
      group('Shared lesson cover', shared),
      group(
        'Employment period restrictions',
        el('p', 'Tick periods to exclude a group from automatic relief.'),
        restrict,
      ),
      field(
        'Subjects that break a consecutive stretch',
        policy.consecutiveBreakSubjects.map(asString).join(', '),
        (v) => (policy.consecutiveBreakSubjects = toItems(v)),
      ),
    );
  }
  function changeSection(name) {
    section = name;
    const sections = { 'Priority layers': showLayers, 'Layer rules': showRules, 'System rules': showSystem };
    nav.replaceChildren(
      ...Object.keys(sections).map((n) => button(n, () => changeSection(n), n === section ? 'primary' : '')),
    );
    sections[section]();
    lockFields();
    body.scrollTop = 0;
  }
  for (const tag of tags.map(groupKey))
    if (!lines().some((l) => l.groups.includes(tag))) lines().at(-1).groups.push(tag);
  changeSection(section);
  let useAsDefault = true;
  const scope = join(
    'div',
    'roster-row roster-tabs',
    check('Use these rules for new dates too', true, (v) => (useAsDefault = v)),
    el('small', 'Other saved dates stay unchanged. Started periods apply to this date only.'),
  );
  dialog.add(readonly ? el('p', 'Only administrators can change these rules.') : scope);
  if (!readonly)
    dialog.submit('Save changes', async () => {
      periods(day.started);
      validatePolicy(policy);
      await save(day, useAsDefault);
    });
  dialog.show();
  body.closest('dialog').classList.add('roster-settings');
}
