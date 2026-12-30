import { button, el } from './ui.js';
import { confirmAction } from './suite-calendar-ui.js';
import { snapshot } from './suite-calendar-policy.js';

// Teacher visibility and Google delivery are independent. Hiding a year keeps
// the last publication available for review, even if there are new draft edits.
export function publicationActions(bar, ctx, year, draw, review) {
  const entry = ctx.data.years?.[year];
  const published = entry?.published;
  const visible = !!published && entry.visible !== false;
  const dirty = ctx.calendarDraft.dirty;
  const revision = ctx.revision;
  const blocked = dirty ? 'Save or discard local changes first.' : !entry ? 'Save a year first.' : '';
  bar.replaceChildren();
  function change(show) {
    const count = entry.events.filter(e => !e.hidden).length;
    const hidden = entry.events.length - count;
    const message = show
      ? 'Teachers will see ' + count + (count === 1 ? ' event' : ' events') + ' and daily planning notes. ' +
        hidden + ' hidden ' + (hidden === 1 ? 'event stays' : 'events stay') + ' private.'
      : 'Teachers will lose access to this year in GSiS. The saved draft and last publication will be kept.';
    confirmAction(
      (show ? 'Publish ' : 'Hide ') + year + (show ? ' for teachers?' : ' from teachers?'),
      message + ' Google calendars will not change.',
      show ? 'Show to teachers' : 'Hide calendar',
      async () => {
        if (ctx.calendarDraft.dirty || ctx.revision !== revision || !bar.isConnected)
          throw Error('Calendar changed. Close and review the saved year again.');
        await ctx.save({ publishYear: year, visible: show });
        draw();
        ctx.status(year + (show ? ' visible to teachers.' : ' hidden from teachers.') + ' Google calendars unchanged.');
      },
    );
  }
  function action(label, handler, hint, disabled, style) {
    const control = button(label, handler, style);
    control.disabled = !!disabled;
    control.title = disabled || hint;
    bar.append(control);
  }
  const changed = visible && JSON.stringify(snapshot(entry)) !== JSON.stringify(published);
  bar.append(el('small', visible ? 'Visible to teachers' : 'Hidden from teachers', visible ? 'selected' : 'cal-draft'));
  if (!visible || changed)
    action(visible ? 'Publish changes' : 'Publish', () => change(true), 'Show the saved year to teachers', blocked, 'primary');
  if (visible)
    action('Hide from teachers', () => change(false), 'Hide this year in GSiS only', blocked);
  if (!['admin', 'power'].includes(ctx.user.role) || !ctx.data.calendars) return;
  const reason = blocked || (!published && 'Publish this year before syncing.');
  for (const [label, target] of [['Sync staff', 'school'], ['Sync parent', 'parent']])
    action(label, () => review(target), 'Review the last publication before syncing to Google Calendar', reason);
}
