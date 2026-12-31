import { layout, viewer } from './layout.js';
import { button, el, modal } from './ui.js';
import './campus-paths.js';

function walkingRoutes(data) {
  const dialog = modal('Walking routes');
  const from = el('select'),
    to = el('select');
  const avoid = el('input'),
    status = el('p'),
    steps = el('ol');
  avoid.type = 'checkbox';
  status.setAttribute('role', 'status');
  for (const [id, { label }] of [...data.stops].sort((a, b) => a[1].label.localeCompare(b[1].label))) {
    from.append(new Option(label, id));
    to.append(new Option(label, id));
  }
  from.value = 'K1-Arrival';
  to.value = 'A1-Canteen';
  for (const [label, control] of [
    ['From', from],
    ['To', to],
    ['Avoid stairs', avoid],
  ]) {
    const field = el('label', label);
    if (control === avoid) field.className = 'layout-avoid';
    field.append(control);
    dialog.add(field);
  }
  const update = window.installCampusPaths.text(data, from, to, avoid, status, steps);
  for (const control of [from, to, avoid]) control.onchange = update;
  dialog.add(status, steps, el('small', 'For guidance only. Follow posted evacuation routes in an emergency.'));
  update();
  dialog.show();
}

export function mount(root, ctx) {
  const bar = document.querySelector('#suite-actions');
  const modes = el('div', null, 'layout-modes');
  const routes = el('div', null, 'layout-routes');
  const graphics = el('div', null, 'layout-graphics');
  const mapTools = el('div', null, 'layout-map-tools');
  bar.append(modes, routes, graphics, mapTools);
  let current;
  let routeData;
  function offerDirections(data) {
    routeData = data;
    routes.replaceChildren(button('Walking routes', () => walkingRoutes(data)));
  }
  function show(mode, focus = false) {
    current?.destroy();
    root.replaceChildren();
    for (const group of [routes, graphics, mapTools]) group.replaceChildren();
    modes.replaceChildren(
      ...['Campus map', '3D'].map((name) => {
        const active = name === mode;
        const select = () => {
          // Keep the active camera, route and map zoom. Allow retry after a failed load.
          if (!active || (name === '3D' && !root.querySelector('.campus-viewer'))) show(name, true);
          else current.update();
        };
        const b = button(name, select, active ? 'primary' : '');
        b.setAttribute('aria-pressed', String(active));
        return b;
      }),
    );
    current = (mode === 'Campus map' ? layout : viewer)(root, {
      ...ctx,
      mapTools,
      mountViewerTools: (paths) => paths?.mountToolbar?.(routes, graphics),
      onRouteData: offerDirections,
      go: () => show('Campus map', true),
      plan: ctx.plan || { name: 'Campus', revision: 1, venues: [] },
    });
    if (mode === 'Campus map' && routeData) offerDirections(routeData);
    if (focus) modes.querySelector('[aria-pressed="true"]').focus();
  }
  show(ctx.plan ? 'Campus map' : '3D');
  return {
    destroy() {
      current?.destroy();
      for (const group of [modes, routes, graphics, mapTools]) group.remove();
    },
  };
}
