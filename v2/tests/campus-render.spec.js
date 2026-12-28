import { test, expect } from '@playwright/test';

test.use({
  viewport: { width: 800, height: 540 },
  launchOptions: {
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    args: ['--enable-unsafe-swiftshader'],
  },
});

test('cinematic lighting respects the existing geometry and can be switched off', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (/Shader Error|INVALID_|GL_INVALID|Framebuffer is incomplete/i.test(msg.text()))
      errors.push(msg.text());
  });
  await page.goto('/deploy/landmark');
  await page.waitForFunction(() => window.GSIS?.renderer.shadowMap.enabled);
  await expect(page.locator('#visualQuality')).toHaveValue('cinematic');
  const values = await page.evaluate(() => {
    const { scene, camera, effects, renderer, setVisualQuality } = window.GSIS;
    const geometry = new Map();
    let lamps = 0;
    const textures = new Set();
    scene.traverse((mesh) => {
      if (!mesh.isMesh) return;
      geometry.set(mesh, mesh.geometry);
      const material = mesh.material;
      if (material.emissiveIntensity > 1) lamps++;
      if (material.map && material.roughnessMap && material.bumpMap) textures.add(material.map);
    });
    // Look across the varnished floor toward the lamps and windows in the main hall.
    camera.position.set(-12.3, 7.88, 36.85);
    camera.lookAt(-13, 6.8, 31);
    camera.updateMatrixWorld();
    const targets = new Map();
    const render = renderer.render.bind(renderer);
    renderer.render = (...args) => {
      const buffer = renderer.getRenderTarget();
      if (buffer) targets.set(buffer.texture.name, buffer);
      return render(...args);
    };
    const rendered = effects.render();
    renderer.render = render;
    const gl = renderer.getContext();
    const bytes = new Uint8Array(4 * gl.drawingBufferWidth * gl.drawingBufferHeight);
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    // A grazing view of the railing once fed NaNs into the blur, producing
    // giant white flashes. Validate the actual floating-point buffers.
    const peaks = {};
    for (const [name, buffer] of targets) {
      const pixels = new Uint16Array(4 * buffer.width * buffer.height);
      renderer.readRenderTargetPixels(buffer, 0, 0, buffer.width, buffer.height, pixels);
      let peak = 0;
      for (let i = 0; i < pixels.length; i += 4)
        peak = Math.max(peak, window.THREE.DataUtils.fromHalfFloat(pixels[i]));
      peaks[name] = peak;
    }
    setVisualQuality('lite');
    return {
      lamps,
      textures: textures.size,
      rendered,
      peaks,
      contrast: new Set(bytes).size,
      normalPass: !effects.render() && !renderer.shadowMap.enabled && !renderer.getRenderTarget(),
      geometryUnchanged: [...geometry].every(([mesh, original]) => mesh.geometry === original),
      error: gl.getError(),
    };
  });
  expect(values).toMatchObject({ rendered: true, normalPass: true, geometryUnchanged: true, error: 0 });
  expect(values.lamps).toBeGreaterThan(0);
  expect(values.textures).toBeGreaterThanOrEqual(4);
  expect(values.peaks['Campus reflection']).toBeGreaterThan(1);
  expect(values.peaks['Campus HDR']).toBeGreaterThan(1);
  expect(values.peaks['Campus bloom']).toBeGreaterThan(0);
  for (const peak of Object.values(values.peaks)) expect(peak).toBeLessThan(16);
  expect(values.contrast).toBeGreaterThan(20);
  expect(errors).toEqual([]);
});

test('hardware without half float targets retains the original interactive viewer', async ({ page }) => {
  await page.addInitScript(() => {
    const get = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (name) {
      return name === 'EXT_color_buffer_float' ? null : get.call(this, name);
    };
  });
  await page.goto('/deploy/landmark');
  await expect(page.locator('#visualQuality')).toHaveValue('balanced');
  await expect(page.locator('#visualQuality option[value=cinematic]')).toBeDisabled();
  await page.waitForFunction(() => window.GSIS.renderer.info.render.triangles > 0);
  expect(await page.evaluate(() => window.GSIS.renderer.getContext().getError())).toBe(0);
});
