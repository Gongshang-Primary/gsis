import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test.use({
  viewport: { width: 1100, height: 600 },
  launchOptions: {
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    args: ['--enable-unsafe-swiftshader'],
  },
});

test.beforeEach(async ({ page }) => {
  test.setTimeout(60000);
  await page.addInitScript(() => localStorage.setItem('gsis-visual-quality', 'lite'));
});

test('campus walk graph uses model doors, level links and real stair landings', async ({ page }) => {
  await page.goto('/deploy/landmark');
  await expect(page.getByText('Walking routes', { exact: true })).toBeAttached();
  const seed = JSON.parse(readFileSync(new URL('../server/venue-seed.json', import.meta.url), 'utf8'));
  const check = await page.evaluate((seed) => {
    const { paths, rooms } = window.GSIS;
    const route = (a, b, avoidStairs = false) => paths.route(a, b, avoidStairs);
    const explore = [
      'A2-01',
      'B4-04',
      'C5-19',
      'D2-07',
      'E3-11',
      'F4-15',
      'G1-Boys',
      'H5-Girls',
      'J1-ISH1',
      'J4-ISH4',
      'K3-Play',
      'K6-03B',
      'K6-01A',
      'playground',
      'garden',
      'court',
      'field',
    ];
    const ids = Array.from(document.querySelectorAll('#walkFrom option'), (option) => option.value);
    const deadEnds = [...new Set([...explore, ...ids])]
      .filter((id) => id !== 'K1-Arrival')
      .filter((id) => !route('K1-Arrival', id)?.length || !route(id, 'K1-Arrival')?.length);
    const links = (a, b, avoid) =>
      route(a, b, avoid)
        .filter((e) => e.a.level !== e.b.level)
        .map((e) => e.name);
    const room = rooms.find((v) => v.id === 'D2-07');
    const end = route('C2-17', 'D2-07').at(-1).b;
    const door = room.doorOpenings.some(
      (d) => Math.abs(d.x * 7.45 + 820 - end.x) < 0.1 && Math.abs(d.z * 7.45 + 680 - end.z) < 0.1,
    );
    const edge = route('J4-ISH4', 'D4-09')[0].a;
    return {
      deadEnds,
      door,
      count: ids.length,
      seedMismatches: seed.filter(
        ([id, , , block, level]) =>
          rooms.filter((r) => r.id === id && r.block === block && r.level === +level).length !== 1,
      ),
      missingSeed: seed
        .map(([id]) => id)
        .filter((id) => !ids.includes(id))
        .sort(),
      withoutStairs: ids.filter((id) => route('K1-Arrival', id, true)).length,
      nearestDoor: route('D1-09', 'D1-08')[0].a.x,
      libraryShortcut: route('E3-11', 'A3-18').some((e) => e.name === 'C3-17'),
      blocked: paths.segments.filter(
        (e) =>
          e.kind === 'stair' &&
          ((e.name === 'Stair 4' && e.b.level === 4) || (e.name === 'Stair 3' && e.b.level === 5)),
      ),
      bridge: [edge.x, edge.z, edge.level],
      eStair: links('E1-10', 'E3-10'),
      lift: links('B1-05B', 'C5-19', true),
      noLift: route('J1-ISH1', 'J-stair-top', true),
      disconnected: route('B1-05A', 'B1-05B'),
      same: route('C2-17', 'C2-17'),
      kUpper: links('K6-03B', 'K6-01A'),
      kPlay: links('K3-Play', 'K2-02B'),
    };
  }, seed);
  expect(check.seedMismatches).toEqual([]);
  expect(check.missingSeed).toEqual([
    'A1-24',
    'A1-24A',
    'A1-24B',
    'A1-25',
    'A1-28',
    'A1-29',
    'B1-01A',
    'B1-05A',
    'B2-05A',
    'B2-05B',
    'D1-06A',
    'E2-12B',
  ]);
  expect(check.withoutStairs).toBeGreaterThanOrEqual(137);
  expect(check.deadEnds).toEqual([]);
  expect(check.count).toBeGreaterThanOrEqual(160);
  expect(check.door).toBe(true);
  expect(check.nearestDoor).toBeGreaterThan(270);
  expect(check.libraryShortcut).toBe(false);
  expect(check.blocked).toEqual([]);
  expect(check.bridge).toEqual([200, 431, 4]);
  expect(check.eStair).toEqual(Array(2).fill('Stair 4'));
  expect(check.lift.length).toBeGreaterThan(0);
  expect(check.lift.every((name) => name === 'G lift')).toBe(true);
  expect(check.noLift).toBeNull();
  expect(check.disconnected).toBeNull();
  expect(check.same).toEqual([]);
  expect(check.kUpper.length).toBeGreaterThan(0);
  expect(check.kPlay).not.toContain('Arrival stair');
});

test('route controls display a route, filter by level and clear on change', async ({ page }) => {
  await page.goto('/deploy/landmark');
  await page.getByText('Walking routes', { exact: true }).click();
  await page.getByLabel('From', { exact: true }).selectOption('K1-Arrival');
  await page.getByLabel('To', { exact: true }).selectOption('J4-ISH4');
  await page.getByRole('button', { name: 'Show route' }).click();
  const overlay = page.locator('#campusWalkOverlay');
  await expect(overlay).toBeVisible();
  await expect(page.locator('#walkStatus')).toContainText('bridge');
  await expect
    .poll(() =>
      overlay.evaluate((canvas) => {
        const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        return data.some((channel) => channel !== 0);
      }),
    )
    .toBe(true);
  await page.locator('#levels [data-floor="6"]').click();
  await expect(overlay).toBeHidden();
  await expect(page.locator('#walkStatus')).toContainText('Route hidden');
  await page.locator('#levels [data-floor="4"]').click();
  await expect(overlay).toBeVisible();
  await page.getByLabel('To', { exact: true }).selectOption('A1-Canteen');
  await expect(overlay).toBeHidden();
  await page.getByLabel('Avoid stairs').check();
  await page.getByRole('button', { name: 'Show route' }).click();
  await expect(overlay).toBeVisible();
  await page.getByRole('button', { name: 'Clear route' }).click();
  await expect(overlay).toBeHidden();
  await page.getByRole('button', { name: 'All paths' }).click();
  await expect(overlay).toBeVisible();
  await page.getByRole('button', { name: 'View level 6 of route' }).click();
  await expect(page.locator('#floorCaption')).toHaveText('Level 6');
  await expect(overlay).toBeVisible();
});

test('phone users can select a room, inspect a route and see missing access', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 600 });
  await page.goto('/deploy/landmark');
  await page.evaluate(() => window.GSIS.selectRoom('K2-01'));
  await page.getByRole('button', { name: 'Route here' }).click();
  await expect(page.locator('#walkTo')).toHaveValue('K2-01');
  await expect(page.locator('#walkFrom')).toBeFocused();
  await page.getByRole('button', { name: 'Show route' }).click();
  await expect(page.locator('#sidebar')).toBeHidden();
  await expect(page.locator('#campusWalkOverlay')).toBeVisible();
  await page.locator('#menu').click();
  await expect(page.locator('#walkStatus')).toContainText('LAN Room 5');
  await page.setViewportSize({ width: 640, height: 320 });
  await page.locator('#walkFrom').selectOption('J4-ISH4');
  await page.locator('#walkTo').selectOption('K4-02A');
  await page.getByRole('button', { name: 'Show route' }).click();
  await expect(page.locator('#walkNotice')).toBeVisible();
  await expect(page.locator('#walkNotice')).toHaveCSS('bottom', '6px');
  await page.setViewportSize({ width: 375, height: 600 });
  await page.locator('#menu').click();
  await page.locator('#walkFrom').selectOption('K2-01');
  await page.locator('#walkTo').selectOption('J-stair-top');
  await page.getByLabel('Avoid stairs').check();
  await page.getByRole('button', { name: 'Show route' }).click();
  await expect(page.locator('#campusWalkOverlay')).toBeHidden();
  await expect(page.locator('#walkStatus')).toContainText('No mapped route');
  await page.evaluate(() => window.GSIS.selectRoom('A1-24'));
  await expect(page.locator('#detail')).toContainText('No mapped walking entrance');
});

// Use actual model triangles, including hidden floors and InstancedMesh walls.
// This is a sampled collision regression, not a field clearance certification.
test('walk segments clear the static model at walking and head heights', async ({ page }) => {
  await page.goto('/deploy/landmark');
  const collisions = await page.evaluate(() => {
    const { scene, paths } = window.GSIS;
    const { Box3, Matrix4, Mesh, MeshBasicMaterial, DoubleSide, Raycaster, Vector3 } = window.THREE;
    scene.updateMatrixWorld(true);
    const shapes = [],
      matrix = new Matrix4(),
      bounds = new Box3();
    const tester = new Mesh(undefined, new MeshBasicMaterial({ side: DoubleSide }));
    const ray = new Raycaster();
    scene.traverse((mesh) => {
      if (!mesh.isMesh) return;
      const { geometry, matrixWorld, isInstancedMesh } = mesh;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      for (let i = 0; i < (isInstancedMesh ? mesh.count : 1); i++) {
        if (isInstancedMesh) {
          mesh.getMatrixAt(i, matrix);
          matrix.premultiply(matrixWorld);
        } else matrix.copy(matrixWorld);
        const box = geometry.boundingBox.clone().applyMatrix4(matrix);
        shapes.push({
          geometry,
          matrix: matrix.clone(),
          box,
          name: mesh.parent.name || mesh.parent.userData.key,
        });
      }
    });
    const world = (p) => new Vector3((p.x - 820) / 7.45, (p.level - 1) * 3.6, (p.z - 680) / 7.45);
    const hits = [];
    for (const { kind, points, name } of paths.segments) {
      if (kind === 'lift') continue;
      for (let i = 1; i < points.length; i++) {
        const a = world(points[i - 1]),
          b = world(points[i]),
          direction = b.clone().sub(a);
        ray.far = direction.length();
        direction.normalize();
        const side = new Vector3(direction.z, 0, -direction.x).normalize();
        bounds.setFromPoints([a, b]).expandByScalar(0.25);
        bounds.max.y += 1.95;
        for (const shape of shapes) {
          if (!bounds.intersectsBox(shape.box) || shape.box.max.y < Math.min(a.y, b.y) + 0.53) continue;
          tester.geometry = shape.geometry;
          tester.matrixWorld.copy(shape.matrix);
          for (const offset of [-0.25, 0, 0.25]) {
            for (const height of [0.53, 0.8, 1.1, 1.35, 1.65, 1.95]) {
              const origin = a.clone().addScaledVector(side, offset);
              origin.y += height;
              ray.set(origin, direction);
              const results = [];
              tester.raycast(ray, results);
              if (results.length)
                hits.push({ name, level: points[i - 1].level, obstacle: shape.name, height, offset });
            }
          }
        }
      }
    }
    return hits;
  });
  expect(collisions).toEqual([]);
});
