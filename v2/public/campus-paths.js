// See v2/CAMPUS_PATHS.md for coverage, unresolved openings and route checks.
// Landmark revision 0.19 uses 7.45 drawing units per metre and 3.6 m per storey.
// These are illustrative walking links, not surveyed or certified evacuation routes.
(() => {
  'use strict';

  const scale = 7.45;
  const rise = 3.6;
  const length = (a, b) => Math.hypot((a.x - b.x) / scale, (a.z - b.z) / scale, (a.level - b.level) * rise);

  function network(scene, rooms) {
    const nodes = new Map(),
      links = new Map(),
      stops = new Map(),
      spans = [],
      segments = [];
    function node(level, x, z) {
      const key = [level, x, z].join('/');
      if (!nodes.has(key)) nodes.set(key, { level, x, z });
      return nodes.get(key);
    }
    function stop(id, label, point, note = '') {
      if (stops.has(id)) stops.get(id).doors.push(point);
      else stops.set(id, { label, doors: [point], note });
    }
    function join(a, b, name, kind = 'walk', via = []) {
      if (a === b) return;
      const points = [a, ...via, b];
      const metres = points.slice(1).reduce((sum, p, i) => sum + length(points[i], p), 0);
      const cost = metres + (kind === 'lift' ? 7 : kind === 'ground' ? metres * 0.2 : 0);
      for (const [from, to, path] of [
        [a, b, points],
        [b, a, [...points].reverse()],
      ]) {
        if (!links.has(from)) links.set(from, []);
        const segment = { a: from, b: to, name, kind, points: path, metres, cost };
        links.get(from).push(segment);
        if (from === a) segments.push(segment);
      }
    }
    // Each bend and junction is explicit. Only collinear points on the same
    // storey can subdivide a span. Proximity alone never creates an edge.
    function line(level, name, ...coords) {
      const points = coords.map(([x, z]) => node(level, x, z));
      for (let i = 1; i < points.length; i++) spans.push({ a: points[i - 1], b: points[i], name });
    }
    function outside(name, ...coords) {
      const points = coords.map(([x, z]) => node(1, x, z));
      for (let i = 1; i < points.length; i++) join(points[i - 1], points[i], name, 'ground');
    }

    // D, E and F wrap the garden. Only L1 and L3 have a garden-side C passage.
    for (let l = 1; l <= 4; l++) {
      line(l, 'D corridor', [201, 584], [507, 584]);
      line(l, 'E corridor', [201, 556], [201, 848.5]);
      line(l, 'F corridor', [201, 819], [507, 819]);
      // On L4 the bridge rail runs across Stair 4's landing.
      if (l < 4) line(l, 'Stair 4 approach', [190, 556], [201, 556]);
      line(l, 'Stair 5 approach', [190, 848.5], [201, 848.5]);
      if (l === 1) line(l, 'Garden corridor', [416, 584], [416, 819]);
      if (l === 3) {
        // L3 has an open rail bay but a one drawing unit seam between slabs.
        join(node(l, 416, 584), node(l, 416, 602), 'Garden threshold', 'ground');
        line(l, 'Garden corridor', [416, 602], [416, 819]);
      }
      line(l, 'G passage', [590, 506], [590, 584]);
      line(l, 'B corridor', [640, 595], [1044, 595]);
      line(l, 'Stair 1 approach', [1031, 574], [1031, 595]);
      line(l, 'G lift approach', [640, 580], [640, 595]);
      // The B-side approach to G stops at the lift. Its west wall is solid.
      // The south rail across the G stairs obstructs entries above ground.
    }
    for (let l = 1; l <= 5; l++) {
      line(l, 'C north junction', [507, 584], [590, 584], [590, 620]);
      line(l, 'Stair 3 approach', [590, 593.5], [595, 593.5]);
      line(l, 'H junction', [507, 819], [599, 819]);
      line(l, 'H passage', [507, 819], [507, 874], [558, 874]);
      line(l, 'Stair 6 approach', [507, 849], [516, 849]);
      if (l >= 4) line(l, 'C classrooms', [575, 584], [575, 819]);
      if (l === 2 || l === 3) {
        line(l, 'C hall passage', [590, 620], [599, 620], [599, 819]);
        line(l, 'West hall passage', [599, 819], [599, 925]);
      }
    }
    // No continuation of the D or F wings on L5. This metal landing is the
    // lift connection to the enclosed return, open at its west edge.
    line(5, 'G metal link', [590, 584], [590, 580], [640, 580]);
    line(1, 'C north offices', [507, 584], [507, 718]);
    line(1, 'C south offices', [507, 737], [507, 819]); // wall at z726
    line(1, 'C west hall passage', [599, 650], [599, 782]);
    outside('C hall return', [599, 782], [599, 819]);
    outside('Skywell crossing', [590, 620], [612, 620], [612, 660]);
    outside('North hall walk', [599, 660], [612, 660], [698, 660], [698, 636]);
    line(1, 'Canteen frontage', [599, 782], [842, 782]);
    line(1, 'Canteen aisle', [626, 782], [626, 901], [816, 901], [816, 782]);
    outside('East hall approach', [842, 629], [842, 680]);
    outside('East hall approach', [842, 730], [842, 766], [842, 782], [842, 854]);
    line(1, 'East office frontage', [842, 680], [842, 730]);
    line(1, 'Stair 2 approach', [686, 636], [698, 636], [698, 595]);
    outside('B covered walk', [698, 629], [842, 629], [1221, 629], [1310, 629]);
    outside('Arrival concourse', [1310, 629], [1310, 680], [1310, 747], [1242, 747], [1242, 766]);
    outside('Arrival stair approach', [1221, 629], [1221, 534], [1238, 534]);
    outside('Hall east walk', [842, 766], [866, 766]);
    outside('Court approach', [842, 854], [865.5, 854], [865.5, 871]);
    outside('Playground approach', [576, 819], [576, 940]);
    line(1, 'Playground path', [576, 940], [496, 940], [496, 950]);
    // Detour around a low tree crown intruding on the covered path.
    outside('Playground tree bypass', [496, 950], [507, 950], [507, 985], [496, 985]);
    line(1, 'Playground path', [496, 985], [496, 995], [240, 995]);
    line(1, 'Playground shelter', [441, 995], [441, 1087]);
    line(2, 'Hall west entrance', [599, 660], [712, 660]);
    line(2, 'Hall entrance', [712, 595], [712, 660]);
    line(2, 'Stair 2 landing', [686, 636], [712, 636]);
    // x738..768 is the open shaft. x854..1032 is a non-walkable rain cover.
    line(2, 'Hall east passage', [832, 595], [832, 952], [865.5, 952]);
    line(2, 'Playground stair landing', [599, 925], [601.5, 925], [601.5, 936]);
    line(2, 'Foyer link', [1044, 595], [1044, 631], [1242, 631], [1242, 794]);
    line(3, 'Library terrace', [564, 657], [599, 657], [649, 657], [649, 625], [675, 625], [675, 595]);

    // K has one through corridor at L2. L3 to L6 open at either end of
    // movable classroom partitions. They never act as public through routes.
    line(1, 'K covered walk', [866, 766], [1242, 766]);
    line(1, 'Heritage Gallery', [1100, 766], [1100, 805]);
    line(1, 'Foyer lift bypass', [1242, 766], [1242, 794]);
    line(2, 'K corridor', [920, 794], [1242, 794]);
    line(3, 'Play deck link', [1242, 794], [1242, 676], [1242, 624], [1261, 624], [1261, 534]);
    line(3, 'Play deck', [1242, 676], [1310, 676]);
    for (let l = 1; l <= 6; l++) {
      line(l, 'K east lobby', [1242, 794], [1261, 794]);
      line(l, 'K east stair approach', [1251.5, 794], [1251.5, 814]);
      line(l, 'K west lobby', [885, 794], [920, 794]);
      line(l, 'K west stair approach', [900.5, 794], [900.5, 814]);
      if (l === 1) line(l, 'K west entrance', [900.5, 766], [900.5, 794]);
    }

    // J4 has no south door in the mesh. End on the bridge before the wall.
    line(4, 'J link bridge', [201, 556], [201, 540], [200, 540], [200, 431]);
    outside('Sports hall west approach', [201, 556], [201, 470], [103, 470], [103, 303], [154, 303]);
    line(
      1,
      'Sports hall perimeter',
      [154, 303],
      [168, 303],
      [168, 282],
      [424, 282],
      [424, 360],
      [433, 360],
      [441.8, 360],
      [441.8, 375],
    );

    outside('Garden approach', [201, 666], [263, 666], [290, 666]);
    outside('Garden pavilion', [263, 666], [263, 654]);
    outside('Sports grounds', [1164, 766], [1164, 921], [1164, 993], [1290, 993]);
    outside('Court entrance', [1164, 921], [1050, 921], [1050, 930]);

    stop('K1-Arrival', 'K1 · Arrival concourse', node(1, 1310, 680));
    stop('A1-Canteen', 'A1 · Canteen', node(1, 626, 901));
    stop('K1-01', 'K1 · Heritage Gallery', node(1, 1100, 805));
    stop('K3-Play', 'K3 · Play deck', node(3, 1310, 676));
    stop('J1-ISH1', 'J1 · Indoor Sports Hall 1', node(1, 154, 303));
    stop(
      'J4-ISH4',
      'J4 · Sports hall bridge',
      node(4, 200, 431),
      'Stops on the bridge. The model has no hall door here.',
    );
    stop(
      'J-stair-top',
      'J4 · East stair landing',
      node(4, 439, 385),
      'Ends outside the hall. A doorway at this landing is unconfirmed.',
    );
    stop('playground', 'Playground shelter', node(1, 441, 1087));
    stop('garden', 'Garden deck steps', node(1, 290, 666));
    stop('pavilion', 'Garden pavilion', node(1, 263, 654));
    stop('court', 'Basketball court', node(1, 1050, 930));
    stop('field', 'Sports field approach', node(1, 1290, 993));

    // Trace both actual flights of the standard stairs. In particular, B is
    // entered from the south and K east is mirrored relative to K west.
    scene.traverse(({ userData, name }) => {
      for (const stair of userData.stairs || []) {
        if (!stair.entry || !stair.to || userData.block === 'G') continue;
        if (stair.number === 4 && stair.to === 4) continue;
        // The G metal deck crosses the L4 half landing below head height.
        if (stair.number === 3 && stair.to === 5) continue;
        const { x, z, w, d, from, to, entrance, pentagonal, mirrored, number } = stair;
        const label = number ? 'Stair ' + number : x === 881 ? 'K west stair' : 'K east stair';
        const [dx, dz] = { n: [0, 1], s: [0, -1], e: [-1, 0], w: [1, 0] }[entrance];
        const depth = dx ? w : d,
          width = dx ? d : w;
        const cx = x + w / 2 - (dx * depth) / 2,
          cz = z + d / 2 - (dz * depth) / 2;
        const cut = pentagonal ? Math.min(width * 0.25, depth * 0.22) : 0;
        const landing = Math.max(cut + 0.28 * scale, Math.min(scale, depth * 0.24));
        const lane = (width / 4 - 0.015 * scale) * (mirrored ? -1 : 1);
        const at = (side, along, level) => ({
          x: cx + side * lane * dz + along * dx,
          z: cz - side * lane * dx + along * dz,
          level,
        });
        join(node(from, cx, cz), node(to, cx, cz), label, 'stair', [
          at(1, landing / 2, from),
          at(1, landing, from),
          at(1, depth - landing, from + 0.5),
          at(1, depth - landing * 0.7, from + 0.5),
          at(-1, depth - landing * 0.7, from + 0.5),
          at(-1, depth - landing, from + 0.5),
          at(-1, landing, to),
          at(-1, landing / 2, to),
        ]);
      }
      if (name === 'ISH east covered metal Z stair') {
        const { run } = userData.stair,
          turn = 360 + run * scale;
        const inside = 441.8,
          outside = inside + 1.98 * scale;
        join(node(1, inside, 375), node(4, 439, 385), 'J east stair', 'stair', [
          node(2.5, inside, turn),
          node(2.5, inside, turn + 6),
          node(2.5, outside, turn + 6),
          node(2.5, outside, 354),
          node(2.5, inside, 354),
          node(2.5, inside, 360),
          node(4, inside, turn),
          node(4, inside, turn + 6),
          node(4, outside, turn + 6),
          node(4, outside, 385),
        ]);
      }
    });
    join(node(1, 1238, 534), node(3, 1261, 534), 'Arrival stair', 'stair', [
      node(1, 1261, 534),
      node(1, 1261, 539),
      node(2, 1261, 593),
      node(2, 1261, 599),
      node(2, 1242, 599),
      node(2, 1242, 593),
      node(3, 1242, 539),
      node(3, 1242, 534),
    ]);
    join(node(1, 576, 940), node(2, 601.5, 936), 'Playground stair', 'stair', [
      node(1.5, 576, 1004),
      node(1.5, 576, 1010),
      node(1.5, 601.5, 1010),
      node(1.5, 601.5, 1004),
      node(2, 601.5, 942),
    ]);
    join(node(1, 865.5, 871), node(2, 865.5, 952), 'Court stair', 'stair', [node(2, 865.5, 946)]);
    // A lift edge represents travel between lobbies. No cross-floor stops
    // can be inserted in a stair flight, even where an intermediate deck exists.
    for (let l = 1; l < 6; l++) {
      if (l < 5) join(node(l, 640, 580), node(l + 1, 640, 580), 'G lift', 'lift');
      join(node(l, 1261, 794), node(l + 1, 1261, 794), 'K foyer lift', 'lift');
      join(l === 1 ? node(l, 866, 766) : node(l, 885, 794), node(l + 1, 885, 794), 'K hall lift', 'lift');
    }

    // Only use a modelled opening that faces a nearby, parallel corridor.
    // Do not connect room centres or infer access through adjoining rooms.
    const onSpan = (p, { a, b }) =>
      p.level === a.level &&
      p.x >= Math.min(a.x, b.x) &&
      p.x <= Math.max(a.x, b.x) &&
      p.z >= Math.min(a.z, b.z) &&
      p.z <= Math.max(a.z, b.z);
    for (const room of rooms) {
      const { id, level, block, doorOpenings } = room;
      if (room.unlocated || stops.has(id) || block === 'J' || id.startsWith('A1-Stall')) continue;
      const label = id + ' · ' + room.name;
      if (id === 'D1-06B' || id === 'B1-01B') {
        stop(
          id,
          label,
          id === 'D1-06B' ? node(1, 444, 584) : node(1, 993, 595),
          'Stops in the corridor. Check clearance by the lockers.',
        );
        continue;
      }
      if (id === 'C1-18B') {
        stop(id, label, node(1, 507, 737), 'Stops south of the office passage wall. Check the doorway on site.');
        continue;
      }
      if (id === 'K2-01') {
        stop(id, label, node(2, 1220.5, 794), 'LAN Room 5 has an approximate position. Confirm it on site.');
        continue;
      }
      if (id === 'K1-02') {
        stop(id, label, node(1, 974, 766), 'Stops outside Student Care. Its modelled entrance overlaps glazing.');
        continue;
      }
      if (block === 'K' && level >= 3 && doorOpenings[0]?.side === 'w') {
        const point = node(level, 927, 794);
        stop(id, label, point);
        join(point, node(level, 920, 794), id, 'door');
        continue;
      }
      if (block === 'K' && level >= 3 && !doorOpenings.length) {
        const west = room.r.x * scale + 820 < 1080;
        stop(
          id,
          label,
          node(level, west ? 920 : 1242, 794),
          'Stops at the ' + (west ? 'west' : 'east') + ' lobby. Check internal partitions for access.',
        );
        continue;
      }
      // Keep each door as an independent terminal. The search chooses the
      // nearer entrance, without ever traversing a classroom as a shortcut.
      for (const door of doorOpenings) {
        const x = +(door.x * scale + 820).toFixed(2),
          z = +(door.z * scale + 680).toFixed(2);
        const [dx, dz] = door.out;
        let best = null,
          gap = 23;
        for (const span of spans) {
          const { a, b } = span;
          if (a.level !== level || (dx ? a.x !== b.x : a.z !== b.z)) continue;
          const distance = (a.x - x) * dx + (a.z - z) * dz;
          const point = { level, x: x + dx * distance, z: z + dz * distance };
          if (distance > 0 && distance < gap && onSpan(point, span)) {
            best = point;
            gap = distance;
          }
        }
        if (!best) continue;
        const opening = node(level, x, z);
        stop(id, label, opening);
        join(opening, node(level, best.x, best.z), id, 'door');
      }
    }
    for (const span of spans) {
      const points = [...nodes.values()].filter((p) => onSpan(p, span)).sort((a, b) => a.x - b.x || a.z - b.z);
      for (let i = 1; i < points.length; i++) join(points[i - 1], points[i], span.name);
    }

    return { route: planner(stops, links), stops, segments, links };
  }

  function planner(stops, links) {
    return function route(from, to, avoidStairs = false) {
      const start = stops.get(from)?.doors,
        end = stops.get(to)?.doors;
      if (!start || !end) return null;
      // Dijkstra search from every entrance. A small lift penalty prevents
      // unnecessary changes of floor when walking distances are close.
      const dist = new Map(start.map((p) => [p, 0])),
        prev = new Map(),
        waiting = new Set(start);
      while (waiting.size) {
        let current;
        for (const p of waiting) if (!current || dist.get(p) < dist.get(current)) current = p;
        waiting.delete(current);
        if (end.includes(current)) {
          const route = [];
          while (prev.has(current)) {
            const edge = prev.get(current);
            route.unshift(edge);
            current = edge.a;
          }
          return route;
        }
        for (const edge of links.get(current) || []) {
          if (avoidStairs && edge.kind === 'stair') continue;
          const cost = dist.get(current) + edge.cost;
          if (cost >= (dist.get(edge.b) ?? Infinity)) continue;
          dist.set(edge.b, cost);
          prev.set(edge.b, edge);
          waiting.add(edge.b);
        }
      }
      return null;
    };
  }

  function explain(display, stops, from, to, status, steps, notice) {
    const parts = [];
    for (const e of display) {
      if (e.kind === 'door') continue;
      if (parts.at(-1)?.name === e.name) parts.at(-1).b = e.b;
      else parts.push({ ...e });
    }
    const notes = [stops.get(from.value).note, stops.get(to.value).note].filter(Boolean);
    const a = display[0].a,
      b = display.at(-1).b;
    if (display.some((edge) => edge.name === 'Garden threshold')) notes.push('Check the L3 garden threshold.');
    status.textContent = ['Start on L' + a.level + ' → End on L' + b.level + '.', ...notes].join(' ');
    if (notice) notice.textContent = notes.join(' ');
    for (const { name, a, b } of parts) {
      const li = document.createElement('li');
      li.textContent = 'L' + a.level + ' · ' + name + (a.level !== b.level ? ' to L' + b.level : '');
      steps.append(li);
    }
  }

  function directions(route, stops, from, to, avoid, status, steps, notice) {
    const result = route(from.value, to.value, avoid.checked);
    if (!result) {
      status.textContent = avoid.checked
        ? 'No mapped route avoids stairs.'
        : 'No mapped route between these locations.';
      return;
    }
    if (!result.length) {
      status.textContent = 'Both use the same stop. ' + (stops.get(to.value).note || 'Choose another location.');
      return;
    }
    explain(result, stops, from, to, status, steps, notice);
    return result;
  }

  window.installCampusPaths = function ({
    THREE,
    scene,
    rooms,
    S,
    coord,
    camera,
    requestRender,
    setFloor,
    animateTo,
    closeCompactControls,
    setControls,
  }) {
    const { route, stops, segments } = network(scene, rooms);
    const panel = document.createElement('details');
    panel.id = 'walkPanel';
    panel.innerHTML = `
      <style>
        #walkPanel{flex:none;font-size:12px}
        #walkPanel summary{cursor:pointer;font-weight:650;padding:6px 0;color:var(--navy)}
        #walkPanel select{padding:6px;margin:2px 0 5px}
        #walkPanel .row{flex-wrap:wrap;margin-top:6px}
        #walkPanel button{font-size:12px;padding:6px}
        #walkLevels button{flex:1;padding:5px 3px}
        #walkLevels button[aria-pressed=true]{background:var(--navy);color:white}
        #walkPanel summary:focus-visible{outline:3px solid #66a5bf}
        @media(max-width:900px){#walkPanel button,#walkPanel select{min-height:36px}}
        #walkNotice{position:absolute;bottom:60px;left:50%;transform:translateX(-50%);max-width:min(80%,480px);width:max-content;
          border:1px solid var(--line);background:#fff;color:#63320e;padding:5px 8px;border-radius:6px;pointer-events:none;font-size:12px}
        @media(max-height:380px){#walkNotice{bottom:6px;padding:3px 6px;font-size:11px}}
        #walkNotice:empty,#campusWalkOverlay[hidden]+#walkNotice{display:none}
        #walkPanel small{display:block;color:var(--muted);margin-top:6px;font-size:11px}
        #walkPanel ol{padding-left:20px;margin:5px 0}
        #walkPanel ol:empty,#walkPanel .row:empty{display:none}
        #walkStatus{margin-top:6px}
        #campusWalkOverlay{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
      </style>
      <summary>Walking routes</summary>
      <label for="walkFrom">From</label><select id="walkFrom"></select>
      <label for="walkTo">To</label><select id="walkTo"></select>
      <label class="check"><input id="walkAvoid" type="checkbox">Avoid stairs</label>
      <div class="row"><button type="button" id="walkGo" class="active">Show route</button>
        <button type="button" id="walkNetwork">All paths</button>
        <button type="button" id="walkClear" aria-label="Clear route" hidden>Clear</button></div>
      <div id="walkStatus" role="status"></div>
      <div id="walkLevels" class="row"></div>
      <ol id="walkSteps"></ol>
      <small>Model only. Check dashed links on site. Purple marks stairs or lifts. No evacuation or accessibility guarantee.</small>
    `;
    const byId = (id) => panel.querySelector('#' + id);
    const from = byId('walkFrom'),
      to = byId('walkTo'),
      avoid = byId('walkAvoid');
    const status = byId('walkStatus'),
      levels = byId('walkLevels'),
      steps = byId('walkSteps'),
      reset = byId('walkClear');
    document.querySelector('.unit-search').before(panel);
    const groups = new Map();
    const roomIds = new Set(rooms.map((r) => r.id));
    for (const [id, { label }] of [...stops].sort((a, b) => a[1].label.localeCompare(b[1].label))) {
      const group = roomIds.has(id) ? 'Block ' + id[0] : 'Grounds and links';
      if (!groups.has(group)) {
        const groupNode = document.createElement('optgroup');
        groupNode.label = group;
        groups.set(group, groupNode);
      }
      groups.get(group).append(new Option(label, id));
    }
    for (const group of groups.values()) from.append(group);
    to.append(...Array.from(from.children, (g) => g.cloneNode(true)));
    from.value = 'K1-Arrival';
    to.value = 'A1-Canteen';

    // Project from the viewer camera after each render. CSS pixel strokes
    // stay legible at any zoom and never change physical materials or picking.
    const overlay = document.createElement('canvas');
    overlay.id = 'campusWalkOverlay';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.hidden = true;
    const notice = document.createElement('div');
    notice.id = 'walkNotice';
    document.getElementById('viewport').append(overlay, notice);
    const ctx = overlay.getContext('2d');
    const world = ({ level, x, z }) => {
      const [wx, wz] = coord(x, z);
      return new THREE.Vector3(wx, (level - 1) * rise + 0.4, wz);
    };
    let display = [],
      visible = [],
      overview = false;
    let routeSummary = '';
    function syncView() {
      visible = display.filter(
        ({ a, b }) => S.block === 'all' && (!S.floor || a.level === S.floor || b.level === S.floor),
      );
      overlay.hidden = !visible.length;
      if (display.length)
        status.textContent = overlay.hidden ? 'Route hidden in this view. Choose a level below.' : routeSummary;
      for (const btn of levels.children)
        btn.setAttribute('aria-pressed', String(+btn.value === S.floor && S.block === 'all'));
    }
    function project() {
      if (overlay.hidden) return;
      const width = overlay.clientWidth,
        height = overlay.clientHeight,
        ratio = Math.min(2, devicePixelRatio || 1);
      const w = Math.round(width * ratio),
        h = Math.round(height * ratio);
      if (overlay.width !== w || overlay.height !== h) {
        overlay.width = w;
        overlay.height = h;
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.lineCap = ctx.lineJoin = 'round';
      const projected = new Map();
      function pixel(p) {
        if (!projected.has(p)) {
          const v = world(p).project(camera);
          projected.set(p, v.z >= -1 && v.z <= 1 ? [((1 + v.x) * width) / 2, ((1 - v.y) * height) / 2] : null);
        }
        return projected.get(p);
      }
      const paths = { walk: new Path2D(), ground: new Path2D(), transfer: new Path2D() };
      const markers = new Set(),
        arrows = [];
      for (const { points, kind, a, b } of visible) {
        const vertical = a.level !== b.level;
        if (vertical && S.floor) {
          markers.add(S.floor === a.level ? a : b);
          continue;
        }
        const path = vertical ? paths.transfer : kind === 'ground' ? paths.ground : paths.walk;
        if (!overview && !vertical && pixel(a) && pixel(b)) {
          const [x, y] = pixel(a),
            [u, v] = pixel(b);
          if (Math.hypot(u - x, v - y) > 56) arrows.push([(x + u) / 2, (y + v) / 2, Math.atan2(v - y, u - x)]);
        }
        let draw = false;
        for (const p of points) {
          const xy = pixel(p);
          if (!xy) {
            draw = false;
            continue;
          }
          if (draw) path.lineTo(...xy);
          else path.moveTo(...xy);
          draw = true;
        }
      }
      for (const [path, color] of [
        [paths.walk, '#035caa'],
        [paths.ground, '#9b420c'],
        [paths.transfer, '#7037ad'],
      ]) {
        ctx.setLineDash(path === paths.ground ? [5, 6] : []);
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = overview ? 4 : 7;
        ctx.stroke(path);
        ctx.strokeStyle = color;
        ctx.lineWidth = overview ? 2 : 4;
        ctx.stroke(path);
      }
      ctx.setLineDash([]);
      for (const [x, y, turn] of arrows) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(turn);
        ctx.beginPath();
        ctx.moveTo(-4, -4);
        ctx.lineTo(2, 0);
        ctx.lineTo(-4, 4);
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.strokeStyle = '#173f58';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
      function marker(p, color, text) {
        const xy = pixel(p);
        if (!xy) return;
        ctx.beginPath();
        ctx.arc(...xy, overview ? 3 : 5, 0, 2 * Math.PI);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = 'white';
        ctx.lineWidth = 2;
        ctx.stroke();
        if (text) {
          const [x, y] = xy,
            cy = y + (text === 'Start' ? -17 : 17);
          ctx.font = 'bold 11px system-ui';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.beginPath();
          ctx.roundRect(x - 20, cy - 10, 40, 20, 5);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = 'white';
          ctx.fillText(text, x, cy);
        }
      }
      for (const p of markers) marker(p, '#7037ad');
      if (!overview) {
        const a = display[0].a,
          b = display.at(-1).b;
        if (!S.floor || S.floor === a.level) marker(a, '#007057', 'Start');
        if (!S.floor || S.floor === b.level) marker(b, '#8c3449', 'End');
      }
    }
    function clear() {
      display = [];
      visible = [];
      overlay.hidden = true;
      reset.hidden = true;
      levels.replaceChildren();
      steps.replaceChildren();
      status.textContent = '';
      notice.textContent = '';
    }
    function focus(level) {
      S.block = 'all';
      setFloor(level);
      if (!overview && visible.length) {
        const bounds = new THREE.Box3();
        for (const { points } of visible)
          for (const p of points) if (!level || p.level === level) bounds.expandByPoint(world(p));
        const size = bounds.getSize(new THREE.Vector3());
        const span = Math.max(14, size.length() + 8);
        const distance = span / (2 * Math.tan((camera.fov * Math.PI) / 360) * Math.min(1, camera.aspect));
        animateTo(bounds.getCenter(new THREE.Vector3()), distance * 1.24);
      }
      closeCompactControls?.();
      requestRender();
    }
    function show(all) {
      clear();
      overview = all;
      if (all) {
        display = avoid.checked ? segments.filter((e) => e.kind !== 'stair') : segments;
        status.textContent = 'Choose a level to inspect its paths.';
      } else {
        display = directions(route, stops, from, to, avoid, status, steps, notice) || [];
        if (!display.length) return;
      }
      routeSummary = status.textContent;
      reset.hidden = false;
      const floors = new Set(display.flatMap((e) => [e.a.level, e.b.level]));
      for (const floor of [0, ...[...floors].sort()]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.value = floor;
        button.textContent = floor ? 'L' + floor : 'All';
        button.setAttribute('aria-label', floor ? 'View level ' + floor + ' of route' : 'View full route');
        button.onclick = () => focus(floor);
        levels.append(button);
      }
      focus(all ? S.floor || 1 : floors.size === 1 ? display[0].a.level : 0);
    }
    document.addEventListener('landmark:select', ({ detail }) => {
      const id = detail.unitNumber;
      const container = document.getElementById('detail');
      if (!stops.has(id)) {
        const message = document.createElement('p');
        message.className = 'detail-note';
        message.textContent = 'No mapped walking entrance.';
        container.append(message);
        return;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Route here';
      button.onclick = () => {
        clear();
        if (from.value === id) from.value = to.value;
        to.value = id;
        panel.open = true;
        setControls(true);
        from.focus({ preventScroll: true });
        panel.scrollIntoView({ block: 'start' });
      };
      container.querySelector('.row').append(button);
    });
    const go = byId('walkGo');
    go.onclick = () => show(false);
    byId('walkNetwork').onclick = () => show(true);
    reset.onclick = clear;
    for (const el of [from, to, avoid]) el.addEventListener('change', clear);
    document.getElementById('showcase').addEventListener('click', clear);

    // Only embedded Layout calls this. Move the controls rather than copying
    // options or synchronising state between the toolbar and the viewer.
    function mountToolbar(routes, graphics) {
      const title = document.createElement('strong');
      title.textContent = 'Walking routes';
      const field = (select, text) => {
        const label = select.labels[0];
        label.replaceChildren(text, select);
        return label;
      };
      routes.replaceChildren(title, field(from, 'From:'), field(to, 'To:'), go);
      panel.querySelector('summary').textContent = 'Route options and directions';
      go.className = 'primary';
      go.onclick = () => {
        panel.open = true;
        setControls(true);
        panel.scrollIntoView({ block: 'nearest' });
        show(false);
      };
      const quality = document.getElementById('visualQuality');
      const section = quality.parentElement;
      const label = quality.labels[0];
      label.removeAttribute('class');
      graphics.replaceChildren(label, quality);
      section.remove();
    }
    return { route, syncView, project, segments, mountToolbar };
  };
  // Only transfer plain graph data. Keeping the iframe's route closure
  // here would retain the entire detached 3D scene.
  window.installCampusPaths.data = (scene, rooms) => {
    const { stops, links } = network(scene, rooms);
    return { stops, links };
  };
  window.installCampusPaths.text = ({ stops, links }, from, to, avoid, status, steps) => {
    const route = planner(stops, links);
    return () => {
      steps.replaceChildren();
      directions(route, stops, from, to, avoid, status, steps);
    };
  };
})();
