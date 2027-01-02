import { enhanceStaffSelect } from './staff-picker.js';
import { button, el, modal } from './ui.js';
import { actions, pick } from './suite-calendar-ui.js';

function choose(ctx, row, render) {
  const dialog = modal('Shorten or cancel timetable absence');
  if (row.retained?.length) {
    dialog.add(el('p',row.retained.map(p=>'P'+p).join(', ')+
      ' still covered by another absence report. Review that report before releasing cover.','ops-warning'));
    if (!row.periods.length) {
      dialog.add(el('p',row.name+' · '+row.date));
      dialog.show();
      return;
    }
  }
  const group = el('fieldset');
  group.append(el('legend', 'Periods to release'));
  const summary = el('p');
  const choices = new Map();
  const selected = () => row.periods.filter((p) => choices.get(p).checked);
  const update = () => {
    const release = selected();
    summary.textContent = release.length
      ? 'Release cover for ' +
        release.map((p) => 'P' + p).join(', ') +
        '. Cover still needed for another absence stays in place.'
      : 'Select the periods when the teacher will be back.';
  };
  for (const period of row.periods) {
    const label = el('label');
    const checkbox = el('input');
    checkbox.type = 'checkbox';
    checkbox.onchange = update;
    label.append(checkbox, ' P' + period);
    choices.set(period, checkbox);
    group.append(label);
  }
  const chooseAll = (value) => {
    for (const item of choices.values()) item.checked = value;
    update();
  };
  dialog.add(
    el('strong', row.name + ' · ' + row.date),
    el('p', 'Started periods and calendar entries stay unchanged. Published relief updates immediately.'),
    el('p', 'Older rosters may lack saved times. Check the current bell times with the duty officer before releasing cover.', 'hint'),
    actions(
      button('All remaining periods', () => chooseAll(true)),
      button('Clear selection', () => chooseAll(false)),
    ),
    group,
    summary,
  );
  update();
  const revision = ctx.revision;
  dialog.submit('Confirm release', async () => {
    const periods = selected();
    if (!periods.length) throw Error('Choose at least one period.');
    if (revision !== ctx.revision) throw Error('The roster changed. Review the latest periods first.');
    const saved=await ctx.save({ releaseAbsence: { id: row.id, date: row.date, periods, confirmed: true } });
    render();
    ctx.status(saved?.warning || 'Timetable absence updated for ' + row.date + '.');
  });
  dialog.show();
}

export function releaseButton(ctx, date, id, render) {
  const row = ctx.timetableAbsences?.find((a) => a.date === date && a.id === id);
  return row ? button('Shorten or cancel', () => choose(ctx, row, render)) : null;
}

// A separate section avoids linking calendar entries to timetable absence IDs.
export function myReleases(ctx, ui, render) {
  const rows = ctx.timetableAbsences || [];
  const section = el('section', null, 'ops-table-panel');
  function add(items, mine) {
    if (!items.length) return;
    const wrapper = el('details');
    wrapper.open = mine;
    wrapper.append(el('summary', mine ? 'My timetable absences' : 'Manage timetable absences'));
    const list = items.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
    const selector = pick(
      'Timetable absence',
      list.map((row, i) => [String(i), row.date + ' · ' + row.name + ' · ' +
        (row.periods.length ? 'P'+row.periods.join(', ') : 'Cover still needed')]),
      '0',
    );
    wrapper.append(
      actions(
        selector,
        button('Shorten or cancel', () => choose(ctx, list[selector.selectedIndex], render)),
      ),
    );
    if (!mine) enhanceStaffSelect(selector);
    section.append(wrapper);
  }
  add(
    rows.filter((a) => a.mine),
    true,
  );
  add(
    rows.filter((a) => !a.mine),
    false,
  );
  if (section.childElementCount) ui.tools.querySelector('[data-ops-body]')?.before(section);
}
