// The same Landmark scene, pickable meshes and camera serve every graphics mode.
// This optional pass uses only the bundled Three.js r160 and local textures.
(() => {
  'use strict';

  // Packed maps in linear space. R = bump height, G = roughness, B = metalness.
  // Use repeatable metre-scale samples so instanced walls do not stretch the grain.
  function surfaceMaps(T, kind) {
    const size = 256;
    const paint = new Uint8Array(size * size * 4);
    const finish = new Uint8Array(paint.length);
    let seed = 83;
    const noise = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let y = 0, i = 0; y < size; y++) {
      for (let x = 0; x < size; x++, i += 4) {
        const grain = noise() - 0.5;
        const pattern = Math.sin(((x + 2 * y) * Math.PI) / 32) * Math.cos((y * Math.PI) / 16);
        let tone = 244 + grain * 20;
        let bump = 128 + grain * 40;
        let roughness = 210 + grain * 24;
        let metal = 0;
        if (kind === 'timber') {
          const board = Math.floor(y / 16);
          const seam = y % 16 === 0 || (x + board * 53) % 128 === 0;
          const stripe = Math.sin(y * 3.14 + pattern + board);
          tone = seam ? 148 : 226 + stripe * 10 + Math.sin(board * 6.8) * 13 + grain * 10;
          bump = seam ? 52 : 128 + stripe * 8;
          roughness = seam ? 186 : 67 + stripe * 7;
        } else if (kind === 'metal') {
          const rib = x % 32 < 2;
          bump = rib ? 230 : 125 + grain * 6;
          tone = rib ? 176 : 237 + grain * 16;
          metal = 85;
          roughness = 126 + grain * 24;
        } else if (kind === 'lawn') {
          tone = 206 + grain * 58 + pattern * 12 + (x < 128 ? 7 : -7);
          bump = 128 + grain * 202;
          roughness = 248;
        } else if (kind === 'paving') {
          const joint = x % 32 === 0 || y % 32 === 0;
          tone = joint ? 170 : 239 + grain * 28;
          bump = joint ? 53 : 128 + grain * 30;
          roughness = joint ? 236 : 145 + grain * 45;
        }
        paint[i] = paint[i + 1] = paint[i + 2] = tone;
        finish[i] = bump;
        finish[i + 1] = roughness;
        finish[i + 2] = metal;
        paint[i + 3] = finish[i + 3] = 255;
      }
    }
    function texture(data) {
      const map = new T.DataTexture(data, size, size);
      map.wrapS = map.wrapT = T.RepeatWrapping;
      map.magFilter = T.LinearFilter;
      map.minFilter = T.LinearMipmapLinearFilter;
      map.generateMipmaps = true;
      map.needsUpdate = true;
      return map;
    }
    const detail = texture(finish);
    return { map: texture(paint), bumpMap: detail, roughnessMap: detail, metalnessMap: detail };
  }

  // Landmark uses box instances, custom faces without UVs, and separate floor
  // meshes. Project onto the dominant plane after applying instance transforms.
  const worldUV = `
    #include <project_vertex>
    vec3 p = cameraPosition + (vec4(mvPosition.xyz, 0.) * viewMatrix).xyz;
    vec3 n = abs((vec4(transformedNormal, 0.) * viewMatrix).xyz);
    vec2 surface = n.y > max(n.x,n.z) ? p.xz : (n.x > n.z ? p.zy : p.xy);
    vMapUv = vBumpMapUv = vRoughnessMapUv = vMetalnessMapUv = surface * .25;
  `;

  const reflectedLight = `
    if (mirrorWeight > 0. && mirrorPosition.w > 0.) {
      vec2 mirrorUv = mirrorPosition.xy / mirrorPosition.w * .5 + .5;
      vec3 reflected = textureLod(mirrorImage, mirrorUv, 1. + 3. * roughnessFactor).rgb;
      float fresnel = pow(1. - clamp(dot(normal,normalize(vViewPosition)),0.,1.), 3.);
      outgoingLight = mix(outgoingLight, reflected, mirrorWeight * (.18 + .52 * fresnel) * (1. - roughnessFactor));
    }
    #include <opaque_fragment>
  `;

  // Only the varnished floor needs the hall lamps. Sampling their real positions
  // here avoids nine extra light calculations for every surface on campus.
  const litTimber = `
    vec3 floorPoint = cameraPosition - (vec4(vViewPosition, 0.) * viewMatrix).xyz;
    float pool = 0.;
    for (int i = 0; i < LAMP_COUNT; ++i) {
      vec3 direction = lampPositions[i] - floorPoint;
      float r2 = max(dot(direction, direction), .01);
      float cone = max(direction.y, 0.) * inversesqrt(r2);
      pool += pow(cone, 5.) / r2;
    }
    outgoingLight += diffuseColor.rgb * vec3(1.,.86,.68) * 11. * pool;
  `;

  function surfaces(T, scene, groundGroup, mirror) {
    const maps = new Map();
    const materials = new Map();
    const meshes = [];
    const ribs = [];
    const lamps = [];
    const lampPositions = { value: [] };
    const roofs = new Set([0x65717b, 0x73808c, 0x737b7c, 0xc7cecb]);
    const greens = new Set([0x91af76, 0x87a968, 0x91ad77, 0x8aab71, 0x66865b, 0x80a964]);

    // Landmark stores the finishes as colours, shared by every instance of a batch.
    function finishOf(mesh, rgb) {
      if (mesh.material.transparent) return 'glass';
      if (rgb === 0xf8f0d4) return 'lamp';
      if (rgb === 0x816442) return 'timber';
      if (mesh.parent === groundGroup && rgb === 0xe3e2d9) return 'paving';
      if (roofs.has(rgb)) return 'metal';
      if (greens.has(rgb)) return 'lawn';
      return 'plaster';
    }

    function convert(old, kind, rgb, instance) {
      const key = [kind, rgb, old.side, old.opacity, old.depthWrite, instance].join('/');
      if (materials.has(key)) return materials.get(key);
      const mat = new T.MeshStandardMaterial({
        name: 'Campus ' + kind,
        color: old.color,
        side: old.side,
        transparent: old.transparent,
        opacity: old.opacity,
        depthWrite: old.depthWrite,
      });
      materials.set(key, mat);
      if (kind === 'lamp') {
        mat.emissive.set(0xffe2ad);
        mat.emissiveIntensity = 9;
      } else if (kind === 'glass') {
        mat.roughness = 0.29;
        mat.metalness = 0.11;
        mat.color.set(0x5e9dba);
        mat.opacity = Math.min(0.8, old.opacity * 1.45);
      } else {
        if (!maps.has(kind)) maps.set(kind, surfaceMaps(T, kind));
        mat.setValues(maps.get(kind));
        mat.bumpScale = kind === 'plaster' ? 0.015 : 0.04;
        mat.metalness = 1;
        if (kind === 'timber') mat.color.set(0xc69054);
        if (kind === 'metal') mat.color.multiplyScalar(1.15);
        const reflective = mirror.weights[kind];
        mat.customProgramCacheKey = () => (reflective ? 'campus-' + kind : 'campus-surface');
        mat.onBeforeCompile = (shader) => {
          shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', worldUV);
          // Extremely thin railings can have zero-area derivatives at grazing angles.
          // A degenerate bump vector must not enter the lighting or bloom pass.
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <normal_fragment_maps>',
            `
            #include <normal_fragment_maps>
            if (!(dot(normal, normal) > .01)) normal = nonPerturbedNormal;
          `,
          );
          if (!reflective) return;
          Object.assign(shader.uniforms, {
            mirrorImage: mirror.image,
            mirrorMatrix: mirror.matrix,
            mirrorWeight: reflective,
          });
          shader.vertexShader =
            'uniform mat4 mirrorMatrix; varying vec4 mirrorPosition;\n' +
            shader.vertexShader.replace(
              '#include <worldpos_vertex>',
              `
              #include <worldpos_vertex>
              mirrorPosition = n.y > .99 ? mirrorMatrix * vec4(p, 1.) : vec4(0.);
            `,
            );
          const wood = kind === 'timber' && lamps.length;
          if (wood) {
            shader.defines.LAMP_COUNT = lamps.length;
            shader.uniforms.lampPositions = lampPositions;
            shader.fragmentShader = 'uniform vec3 lampPositions[LAMP_COUNT];\n' + shader.fragmentShader;
          }
          shader.fragmentShader =
            'uniform sampler2D mirrorImage; uniform float mirrorWeight; varying vec4 mirrorPosition;\n' +
            shader.fragmentShader.replace(
              '#include <opaque_fragment>',
              (wood ? litTimber : '') + reflectedLight,
            );
        };
      }
      return mat;
    }

    // The original cloud shader writes display colours. Convert them to
    // linear before applying the common grade. Restore it for original mode.
    const sky = scene.getObjectByName('Blue sky with clouds');
    const originalSky = sky.material;
    const linearSky = originalSky.clone();
    linearSky.fragmentShader = originalSky.fragmentShader.replace(
      'gl_FragColor=vec4(col,1.);',
      'gl_FragColor=vec4(pow(col,vec3(2.2)),1.);',
    );
    scene.traverse((mesh) => {
      if (!mesh.isMesh || !mesh.material?.isMeshLambertMaterial) return;
      const rgb = mesh.material.color.getHex();
      const kind = finishOf(mesh, rgb);
      const rib = mesh.isInstancedMesh && rgb === 0x9ba6ae;
      const material = convert(mesh.material, kind, rgb, rib ? mesh.id : null);
      if (mirror.bounds[kind]) mirror.bounds[kind].expandByObject(mesh);
      // The stage and perimeter aisles extend beyond the polished floor.
      if (mesh.userData.room?.id === 'A2-01' && !mesh.userData.roof) mirror.bounds.hall.expandByObject(mesh);
      if (kind === 'lamp') {
        lamps.push(mesh);
        lampPositions.value.push(new T.Vector3());
      }
      // The hall's 23 mm seams become subpixel pinstripes at campus scale.
      // At distance use the filtered roof finish in place of individual ribs.
      if (rib) {
        mesh.computeBoundingSphere();
        ribs.push({ material, center: mesh.localToWorld(mesh.boundingSphere.center.clone()) });
      }
      meshes.push({
        mesh,
        old: mesh.material,
        cast: mesh.castShadow,
        receive: mesh.receiveShadow,
        material,
        rib,
      });
    });
    function swap(enabled) {
      sky.material = enabled ? linearSky : originalSky;
      for (const { mesh, old, cast, receive, material, rib } of meshes) {
        mesh.material = enabled ? material : old;
        mesh.castShadow = enabled ? !rib && !old.transparent && material.name !== 'Campus paving' : cast;
        mesh.receiveShadow = enabled || receive;
      }
    }
    function updateDetails(camera, height) {
      lamps.forEach((lamp, index) => {
        const point = lampPositions.value[index];
        if (lamp.visible) lamp.getWorldPosition(point);
        else point.set(0, -1000, 0);
      });
      const focalLength = height * camera.projectionMatrix.elements[5] * 0.5;
      for (const { material, center } of ribs) {
        material.visible = (0.023 * focalLength) / camera.position.distanceTo(center) >= 0.32;
      }
    }
    return { swap, updateDetails };
  }

  // Draw one reflected camera at a time. An oblique near plane clips all objects
  // below the selected floor, including the continuous ground under the model.
  function reflectionPass(T, scene, renderer, camera, state, target) {
    const view = new T.PerspectiveCamera();
    const uniforms = {
      matrix: { value: new T.Matrix4() },
      image: { value: null },
      weights: { timber: { value: 0 }, paving: { value: 0 } },
      bounds: { hall: new T.Box3(), timber: new T.Box3(), paving: new T.Box3() },
    };
    function render(moving) {
      const { x, y, z } = camera.position;
      const { timber, paving } = uniforms.weights;
      timber.value = paving.value = 0;
      uniforms.image.value = null;
      if (moving || state.plan || y > 40) return;
      const { min, max } = uniforms.bounds.hall;
      const floor = uniforms.bounds.timber.max.y;
      const hall =
        y > floor &&
        x >= min.x &&
        x <= max.x &&
        z >= min.z &&
        z <= max.z &&
        (!state.floor || state.floor === 2) &&
        (state.block === 'all' || state.block === 'A');
      if (!hall && (!state.grounds || (state.floor && state.floor !== 1))) return;
      const height = hall ? floor : uniforms.bounds.paving.max.y;
      if (!Number.isFinite(height)) return;
      view.copy(camera);
      view.position.y = 2 * height - y;
      const direction = camera.getWorldDirection(new T.Vector3());
      direction.y *= -1;
      view.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
      view.up.y *= -1;
      view.lookAt(direction.add(view.position));
      view.updateMatrixWorld();
      const plane = new T.Plane(new T.Vector3(0, 1, 0), -height - 0.005).applyMatrix4(
        view.matrixWorldInverse,
      );
      const clip = new T.Vector4(...plane.normal.toArray(), plane.constant);
      const q = new T.Vector4(Math.sign(clip.x), Math.sign(clip.y), 1, 1).applyMatrix4(
        view.projectionMatrixInverse,
      );
      if (clip.dot(q) <= 0) return;
      clip.multiplyScalar(2 / clip.dot(q));
      const m = view.projectionMatrix.elements;
      m[2] = clip.x;
      m[6] = clip.y;
      m[10] = clip.z + 1;
      m[14] = clip.w;
      view.projectionMatrixInverse.copy(view.projectionMatrix).invert();
      uniforms.matrix.value.multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse);
      renderer.setRenderTarget(target);
      renderer.render(scene, view);
      uniforms.image.value = target.texture;
      if (hall) timber.value = 0.58;
      else paving.value = 0.24 * (1 - T.MathUtils.smoothstep(y, 20, 40));
    }
    return { uniforms, render };
  }

  const quadVertex = `
    varying vec2 pixel;
    void main() {
      pixel = uv;
      gl_Position = vec4(position.xy, 0., 1.);
    }`;

  // Filter above white in linear HDR so only luminous sources and highlights glow.
  const blur = `
    varying vec2 pixel;
    uniform sampler2D source;
    uniform vec2 stepSize;
    uniform float cutoff;
    vec3 sampleGlow(float offset) {
      vec3 c = texture2D(source, pixel + offset * stepSize).rgb;
      return max(vec3(0.), c - cutoff);
    }
    void main() {
      vec3 glow = .227027 * sampleGlow(0.);
      glow += .316216 * (sampleGlow(1.384615) + sampleGlow(-1.384615));
      glow += .070270 * (sampleGlow(3.230769) + sampleGlow(-3.230769));
      gl_FragColor = vec4(glow, 1.);
    }`;

  const composite = `
    #include <packing>
    varying vec2 pixel;
    uniform sampler2D hdr, depth, glow, shade;
    uniform mat4 worldFromClip, lightFromWorld;
    uniform vec3 eye, sunlight;

    uniform bool moving;
    uniform vec2 nearFar;
    uniform vec2 projectionScale;
    float eyeDepth(vec2 uv) {
      return -perspectiveDepthToViewZ(texture2D(depth,uv).r, nearFar.x, nearFar.y);
    }
    // Opposite taps cancel on flat slopes. Limit sampling to nearby surfaces
    // so a distant roof does not cast a screen-space outline on the ground.
    float contact(vec2 delta, float z) {
      vec2 steps = z - vec2(eyeDepth(pixel + delta), eyeDepth(pixel - delta));
      float gap = max(abs(steps.x),abs(steps.y));
      return smoothstep(.05, .9, steps.x + steps.y) * (1. - smoothstep(1.2, 4., gap));
    }
    float occlusion() {
      float z = eyeDepth(pixel);
      vec2 d = projectionScale / max(15., z);
      float weight = contact(vec2(d.x,0.),z) + contact(vec2(0.,d.y),z);
      weight += contact(d * .55,z) + contact(d * vec2(.55,-.55),z);
      return 1. - .085 * weight;
    }
    // Integrate sunlight along the actual visible ray through the lower 35 m.
    // The school's shadow map cuts the shafts off behind roofs and solid walls.
    vec3 air(vec3 surface, vec3 color) {
      vec3 path = surface - eye;
      vec3 ray = normalize(path);
      float reach = min(length(path), 360.);
      float a = (-.82 - eye.y) / (ray.y + .000001);
      float b = (35. - eye.y) / (ray.y + .000001);
      float start = clamp(min(a, b), 0., reach);
      float span = clamp(max(a, b), 0., reach) - start;
      if (span < .01) return color;
      float jitter = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711,.00584))));
      float sun = 0.;
      int samples = moving ? 4 : 12;
      for (int i = 0; i < samples; ++i) {
        vec3 p = eye + ray * (start + span * (float(i) + jitter) / float(samples));
        vec3 light = (lightFromWorld * vec4(p, 1.)).xyz;
        float visible = 1.;
        if (all(greaterThan(light, vec3(0.))) && all(lessThan(light, vec3(1.))))
          visible = step(light.z - .0005, unpackRGBAToDepth(texture2D(shade, light.xy)));
        sun += visible * exp(-max(p.y, 0.) * .06);
      }
      float phase = .33 + 2.9 * pow(max(dot(ray, sunlight), 0.), 8.);
      float haze = 1. - exp(-span * .0013);
      return mix(color, vec3(.47,.63,.82), haze) + vec3(1.,.85,.63) * phase * haze * sun / float(samples);
    }

    void main() {
      vec4 pos = worldFromClip * vec4(vec3(pixel, texture2D(depth,pixel).x) * 2. - 1., 1.);
      vec3 c = air(pos.xyz / pos.w, texture2D(hdr,pixel).rgb * (moving ? 1. : occlusion()));
      c += texture2D(glow,pixel).rgb * .32;
      // Warm highlights and cool shadows, with a shoulder for the sun and lamps.
      float lum = dot(c,vec3(.2126,.7152,.0722));
      c = mix(vec3(lum),c,1.09) * mix(vec3(.9,.99,1.11),vec3(1.035,1.,.99),smoothstep(.08,.85,lum));
      c = max(vec3(0.), c * 1.13 - .013);
      c = c * (1. + c * .09) / (1. + c * .32);
      gl_FragColor = vec4(c, 1.);
      #include <colorspace_fragment>
    }`;

  function pipeline(T, { renderer, camera, scene, sun, state, groundGroup, isMoving }) {
    const gl = renderer.getContext();
    const pixels = window.matchMedia('(pointer: coarse)').matches ? 800000 : 1600000;
    const samples = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES)[0] || 0;
    function target(name, depthBuffer, samples = 0) {
      const buffer = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer, samples });
      buffer.texture.name = 'Campus ' + name;
      return buffer;
    }
    const hdr = target('HDR', true, Math.min(4, samples));
    hdr.depthTexture = new T.DepthTexture(1, 1);
    const mirror = target('reflection', true);
    mirror.texture.generateMipmaps = true;
    mirror.texture.minFilter = T.LinearMipmapLinearFilter;
    const horizontal = target('bright', false);
    const vertical = target('bloom', false);
    const reflection = reflectionPass(T, scene, renderer, camera, state, mirror);
    const { swap, updateDetails } = surfaces(T, scene, groundGroup, reflection.uniforms);
    const size = new T.Vector2();
    const projection = new T.Matrix4();
    const light = new T.Vector3();
    function shader(fragmentShader, values) {
      const uniforms = {};
      for (const [name, value] of Object.entries(values)) uniforms[name] = { value };
      return new T.ShaderMaterial({
        uniforms,
        vertexShader: quadVertex,
        fragmentShader,
        depthTest: false,
        depthWrite: false,
      });
    }
    const bright = shader(blur, { source: hdr.texture, stepSize: new T.Vector2(), cutoff: 1.18 });
    const bloom = shader(blur, { source: horizontal.texture, stepSize: new T.Vector2(), cutoff: 0 });
    const grade = shader(composite, {
      hdr: hdr.texture,
      depth: hdr.depthTexture,
      glow: vertical.texture,
      shade: null,
      lightFromWorld: sun.shadow.matrix,
      worldFromClip: projection,
      eye: camera.position,
      sunlight: light,
      moving: false,
      nearFar: new T.Vector2(camera.near, camera.far),
      projectionScale: new T.Vector2(),
    });
    const quad = new T.Mesh(new T.PlaneGeometry(2, 2), grade);
    quad.frustumCulled = false;
    function pass(material, output) {
      quad.material = material;
      renderer.setRenderTarget(output);
      renderer.render(quad, camera);
    }
    function render() {
      renderer.getDrawingBufferSize(size);
      // Cap expensive buffers independently of the hardware pixel ratio.
      const scale = Math.min(1, Math.sqrt(pixels / (size.x * size.y)));
      const w = Math.max(1, Math.round(size.x * scale));
      const h = Math.max(1, Math.round(size.y * scale));
      const resized = hdr.width !== w || hdr.height !== h;
      hdr.setSize(w, h);
      horizontal.setSize(Math.ceil(w / 4), Math.ceil(h / 4));
      vertical.setSize(horizontal.width, horizontal.height);
      mirror.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
      bright.uniforms.stepSize.value.set(1 / horizontal.width, 0);
      bloom.uniforms.stepSize.value.set(0, 1 / vertical.height);
      updateDetails(camera, h);
      const moving = !!isMoving?.();
      grade.uniforms.moving.value = moving;
      reflection.render(moving);
      renderer.setRenderTarget(hdr);
      if (resized && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw new Error('The HDR buffer is incomplete.');
      renderer.render(scene, camera);
      projection.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
      const p = camera.projectionMatrix.elements;
      grade.uniforms.projectionScale.value.set(0.6 * p[0], 0.6 * p[5]);
      light.copy(sun.position).normalize();
      grade.uniforms.shade.value = sun.shadow.map.texture;
      pass(bright, horizontal);
      pass(bloom, vertical);
      pass(grade, null);
    }
    function release() {
      for (const buffer of [hdr, mirror, horizontal, vertical]) buffer.dispose();
      sun.shadow.dispose();
      sun.shadow.map = null;
    }
    return { swap, render, release };
  }

  window.installCampusRender = (options) => {
    const { THREE: T, renderer, sun, skyLight, requestRender } = options;
    if (!renderer.capabilities.isWebGL2 || !renderer.extensions.has('EXT_color_buffer_float')) return null;
    const position = sun.position.clone();
    const ground = skyLight.groundColor.clone();
    let fx;
    let enabled = false;
    function setEnabled(value) {
      if (value) fx ??= pipeline(T, options);
      if (enabled !== value) {
        fx?.swap(value);
        if (!value) fx?.release();
      }
      enabled = value;
      sun.castShadow = renderer.shadowMap.enabled = enabled;
      sun.position.copy(position);
      skyLight.groundColor.copy(ground);
      if (!enabled) return;
      renderer.shadowMap.type = T.PCFSoftShadowMap;
      renderer.shadowMap.needsUpdate = true;
      sun.position.set(-125, 155, 90);
      sun.color.set(0xfff2d8);
      sun.intensity = 3.1;
      skyLight.color.set(0xe3f1ff);
      skyLight.groundColor.set(0xd3cec5);
      skyLight.intensity = 1.42;
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.bias = -0.00016;
      sun.shadow.normalBias = 0.075;
      Object.assign(sun.shadow.camera, { left: -137, right: 137, top: 122, bottom: -122, near: 5, far: 370 });
      sun.shadow.camera.updateProjectionMatrix();
    }
    // Release targets while their old context is lost. Otherwise Three retains
    // stale disposal listeners and tries to delete old buffers after a resize.
    renderer.domElement.addEventListener('webglcontextlost', () => {
      if (enabled) fx.release();
    });
    renderer.domElement.addEventListener('webglcontextrestored', () => {
      if (enabled) setEnabled(true);
      requestRender();
    });
    function fallback(error) {
      console.warn('Cinematic graphics unavailable, using the original viewer.', error);
      renderer.setRenderTarget(null);
      setEnabled(false);
      options.setVisualQuality('balanced', false);
    }
    // Let the original camera and model paint once before compiling the
    // additional shaders. Changing mode cancels this and a drag defers it.
    let pending = false;
    let warmFrame = 0;
    function choose(value) {
      cancelAnimationFrame(warmFrame);
      warmFrame = 0;
      pending = value && !fx && renderer.info.render.frame === 0;
      if (pending) return;
      try {
        setEnabled(value);
      } catch (error) {
        fallback(error);
      }
    }
    return {
      setEnabled: choose,
      render() {
        if (renderer.getContext().isContextLost()) return false;
        if (pending && !warmFrame && !options.isMoving()) {
          warmFrame = requestAnimationFrame(() => {
            warmFrame = 0;
            if (!pending || options.isMoving() || renderer.getContext().isContextLost()) return;
            choose(true);
            requestRender();
          });
        }
        if (!enabled) return false;
        try {
          fx.render();
          if (renderer.info.programs.some((p) => p.diagnostics?.runnable === false))
            throw new Error('A shader could not be compiled.');
          return true;
        } catch (error) {
          fallback(error);
          return false;
        }
      },
    };
  };
})();
