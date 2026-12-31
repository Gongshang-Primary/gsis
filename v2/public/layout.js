import { positions } from './room-positions.js';
import { renderLayout } from './layout-renderer.js';
import { download } from './layout-excel.js';
import { unitKey } from './venue-fields.js';
import { el, button } from './ui.js';

export const colors = { 1: '#ffffe2', 2: '#ffc0cb', 3: '#fff1ae', 4: '#add8e6', 5: '#90ee90', 6: '#d7c7ed' };
const mapped = new Set(positions.map((p) => p.id));

// The IP projection belongs to the saved Plan. Never infer a class from a room's floor.
export function layoutSnapshot(plan) {
  const rooms = plan.venues.map((row) => {
    const id = unitKey(row.unit);
    const allocation = plan.ip?.venues?.[row.id];
    return {
      id,
      name: row.name,
      short: row.short,
      form: allocation?.form || '',
      groups: allocation?.groups || [],
      level: allocation?.level || '',
    };
  });
  const date = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Singapore',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date());
  return { positions, rooms, colors, title: 'CLASSROOM LAYOUT · ' + plan.name, date };
}

// Keep the register outside the exported campus drawing.
function register(rooms) {
  const section = el('section', null, 'layout-register');
  section.append(el('h2', 'Venues without a unique map boundary'));
  for (const room of rooms) {
    section.append(el('p', [room.id, room.name, room.form, ...room.groups].filter(Boolean).join(' · ')));
  }
  return section;
}

let drawing;
async function geometry() {
  drawing ??= fetch(new URL('./classroom.svg', import.meta.url))
    .then(async (response) => {
      if (!response.ok) throw Error('Campus drawing unavailable.');
      const svg = new DOMParser().parseFromString(await response.text(), 'image/svg+xml').documentElement;
      if (svg.localName !== 'svg') throw Error('Invalid campus drawing.');
      return svg;
    })
    .catch((error) => {
      drawing = null;
      throw error;
    });
  return (await drawing).cloneNode(true);
}
export function layout(root, ctx) {
  const viewport = el('div', null, 'layout-viewport'),
    toolbar = el('div', null, 'toolbar');
  let svg,
    version,
    zoom = 1,
    destroyed = false;
  const print = button('Print / Save PDF', () => window.print());
  const excel = button('Export Excel', async () => {
    try {
      excel.disabled = true;
      await download(svg);
      if (!destroyed) ctx.status('Layout exported');
    } catch (error) {
      if (!destroyed) ctx.alert(error.message);
    } finally {
      excel.disabled = !svg;
    }
  });
  function resize(next) {
    zoom = Math.min(4, Math.max(0.5, next));
    viewport.style.setProperty('--scale', Math.round(zoom * 100) + '%');
    minus.disabled = zoom <= 0.5;
    plus.disabled = zoom >= 4;
  }
  const minus = button('−', () => resize(zoom - 0.25)),
    plus = button('+', () => resize(zoom + 0.25));
  minus.title = 'Zoom out';
  plus.title = 'Zoom in';
  toolbar.append(
    print,
    excel,
    minus,
    plus,
    button('Fit', () => {
      resize(1);
      viewport.scrollLeft = 0;
    }),
  );
  if (ctx.mapTools) ctx.mapTools.append(...toolbar.children);
  else root.append(toolbar);
  root.append(viewport);
  async function update() {
    const plan = ctx.plan;
    if (version === plan.revision) return;
    const request = (version = plan.revision);
    print.disabled = excel.disabled = true;
    svg = null;
    viewport.replaceChildren();
    try {
      const next = await geometry();
      if (destroyed || version !== request) return;
      const snapshot = layoutSnapshot(plan);
      renderLayout(next, snapshot);
      const extra = snapshot.rooms.filter((r) => !mapped.has(r.id));
      next.removeAttribute('width');
      next.removeAttribute('height');
      next.setAttribute('aria-label', snapshot.title);
      viewport.replaceChildren(next);
      if (extra.length) viewport.append(register(extra));
      svg = next;
      print.disabled = excel.disabled = false;
      ctx.status(
        'Layout loaded · ' +
          (snapshot.rooms.length - extra.length) +
          ' mapped · ' +
          extra.length +
          ' listed separately',
      );
    } catch (error) {
      if (!destroyed && request === version) {
        ctx.alert(error.message);
        version = null;
      }
    }
  }
  update();
  return {
    update,
    destroy() {
      destroyed = true;
    },
  };
}

export function viewer(root, ctx) {
  const frame = el('iframe', null, 'campus-viewer');
  frame.title = 'School campus in 3D';
  frame.allowFullscreen = true;
  ctx.status('Opening 3D campus');
  function removeViewer() {
    frame.onload = null;
    // Release graphics resources while the outgoing document is still
    // accessible. Its WebGL context can otherwise outlive the iframe.
    try {
      const renderer = frame.contentWindow?.GSIS?.renderer;
      renderer?.dispose?.();
      renderer?.forceContextLoss?.();
    } catch {
      // A failed or interrupted viewer may no longer expose a usable context.
    }
    frame.remove();
  }
  frame.onload = () => {
    if (!frame.isConnected) return;
    const doc = frame.contentDocument;
    const unavailable = doc?.querySelector('#error:not([hidden])');
    if (!unavailable && frame.contentWindow?.GSIS?.renderer) {
      ctx.mountViewerTools?.(frame.contentWindow.GSIS.paths);
      ctx.status('3D campus loaded');
      return;
    }
    ctx.status('3D graphics unavailable');
    const data = unavailable && frame.contentWindow?.campusRouteData;
    if (data) ctx.onRouteData?.(structuredClone(data));
    removeViewer();
    root.replaceChildren(
      el('p', unavailable
        ? '3D graphics could not start. Use the 2D layout or enable hardware acceleration and reload.'
        : 'The campus viewer could not load. Use the 2D layout or reload to try again.'),
      button('Open 2D layout', () => ctx.go('Layout'), 'primary'),
    );
  };
  frame.src = new URL('./landmark', import.meta.url).href;
  root.append(frame);
  return {
    update() {},
    destroy: removeViewer,
  };
}
