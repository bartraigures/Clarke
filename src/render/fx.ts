// Scene-wide rendering: the HDR post-processing pipeline (scene pass, bloom,
// tone mapping), exposure that adapts to how much light there is, the sun's
// glare, atmosphere limbs, glow sprites for lights and blinking beacons, and
// the docking floodlights' dimming and soft beams. Every effect has a switch
// in `settings` (window.space.fx in the console), and the whole pipeline falls
// back to a plain renderer.render if it cannot be built or throws.
//
// Settings persist in localStorage ('space.fx'); `?fx=off` in the URL starts
// with post-processing off; `space.fx.reset()` puts everything back.
import * as THREE from 'three/webgpu';
import {
  abs, cameraPosition, dot, exp, float, length, max, normalize, normalWorld, pass, positionGeometry, positionWorld, pow,
  smoothstep, uniform, uv, vec3, vec4,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { adaptExposure, apparentSize, beaconFlash, exposureFor, floodIntensity, spool } from './fxmath';
import { colourUniform, exhausts, plumeFx } from './plume';
import { reentryFx } from './reentry';

type FloatUniform = { value: number };

export interface FxSettings {
  /** The HDR pipeline (scene pass + bloom + tone map). Off: plain renderer.render, as before. */
  post: boolean;
  bloom: boolean;
  /** Bloom amount, how far it spreads (0..1), and the HDR level it starts at (a sunlit white hull is about 1). */
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  /** Widest bloom buffer, px (the bloom is computed at a fraction of the screen; this caps its cost). */
  bloomWidth: number;
  toneMapping: 'aces' | 'agx' | 'neutral';
  /** Exposure in full sunlight. */
  exposure: number;
  /** Open the exposure up as the light fails (between the stars), up to maxGain times. */
  autoExposure: boolean;
  maxGain: number;
  /** HDR brightness of star surfaces (so the sun blooms) and their glare sprite. */
  sunBoost: number;
  sunGlare: boolean;
  /** Glow sprites on running lights, floodlight lenses and beacons; beacons blink. */
  glows: boolean;
  /** The floodlights' faint visible beam near the lamp. */
  beams: boolean;
  /** Floodlights dim as the lit surface comes close (to about floodLux on it). */
  floodDim: boolean;
  floodLux: number;
  /** Limb glow on worlds with air. */
  atmospheres: boolean;
  /** Re-entry heating: hot skin, shock layer, wake (render/reentry.ts). */
  reentry: boolean;
}

const DEFAULTS: FxSettings = {
  post: true,
  bloom: true,
  bloomStrength: 0.55,
  bloomRadius: 0.35,
  bloomThreshold: 1.25,
  bloomWidth: 1280,
  toneMapping: 'aces',
  exposure: 1,
  autoExposure: true,
  maxGain: 3.5,
  sunBoost: 8,
  sunGlare: true,
  glows: true,
  beams: true,
  floodDim: true,
  floodLux: 2.5,
  atmospheres: true,
  reentry: true,
};

const TONE = { aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping } as const;
const STORE = 'space.fx';

/** Worlds with air worth a limb glow: colour, shell height (fraction of radius), strength. */

interface Glow {
  sprite: THREE.Sprite;
  /** True size, metres. */
  size: number;
  minPx: number;
  maxDist: number;
}

export function createFx(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, sun: THREE.PointLight) {
  const settings: FxSettings = { ...DEFAULTS };
  try {
    Object.assign(settings, JSON.parse(localStorage.getItem(STORE) ?? '{}'));
  } catch {
    /* ignore a bad store */
  }
  if (/[?&]fx=(off|0)/.test(location.search)) settings.post = false;
  const save = () => {
    try {
      localStorage.setItem(STORE, JSON.stringify(settings));
    } catch {
      /* private mode */
    }
  };

  // ---------- pipeline ----------
  let pipeline: THREE.RenderPipeline | null = null;
  let sceneColour: ReturnType<ReturnType<typeof pass>['getTextureNode']> | null = null;
  let bloomNode: ReturnType<typeof bloom> | null = null;
  let failed = false;
  let bloomOn: boolean | null = null;
  let bloomScale = 0;
  const bStrength = uniform(settings.bloomStrength), bRadius = uniform(settings.bloomRadius), bThreshold = uniform(settings.bloomThreshold);

  function fail(what: string, e: unknown) {
    if (!failed) console.error(`fx: ${what} failed; drawing without post-processing (space.fx.post).`, e);
    failed = true;
    pipeline = null;
  }
  function build() {
    if (pipeline || failed) return;
    try {
      const scenePass = pass(scene, camera);
      sceneColour = scenePass.getTextureNode('output');
      bloomNode = bloom(sceneColour, bStrength, bRadius, bThreshold);
      bloomNode.smoothWidth.value = 0.8;
      pipeline = new THREE.RenderPipeline(renderer);
      bloomOn = null;
      wire();
    } catch (e) {
      fail('building the pipeline', e);
    }
  }
  function wire() {
    if (!pipeline || !sceneColour || !bloomNode) return;
    const want = settings.bloom;
    if (want === bloomOn) return;
    bloomOn = want;
    // Out of the graph, the bloom costs nothing.
    pipeline.outputNode = want ? sceneColour.add(bloomNode) : sceneColour;
    pipeline.needsUpdate = true;
  }

  // ---------- exposure ----------
  let exposure = settings.exposure;
  /** How much the exposure is opened up beyond the sunlit setting (1 in sunlight). */
  let gain = 1;

  // ---------- timings ----------
  /**
   * renderMs: CPU ms submitting the main view (smoothed); frameMs, fps: wall frame time; gpuMs: the GPU's time for a
   * whole frame (every pass: shadow maps, the scene, post), from timer queries (WebGPU timestamp-query, WebGL2
   * EXT_disjoint_timer_query_webgl2), resolved every GPU_EVERY frames and smoothed; null where the device has none
   * (likely Safari): then frame time is the measure. gpuLast: the latest frame's, unsmoothed.
   */
  const timings = { renderMs: 0, frameMs: 0, fps: 0, gpuMs: null as number | null, gpuLast: null as number | null, mode: 'post' as 'post' | 'plain' };
  const GPU_EVERY = 10;
  let gpuFrames = 0, gpuPending = false;
  const backend = (renderer as unknown as { backend?: { trackTimestamp?: boolean } }).backend;
  function readGpu() {
    if (++gpuFrames < GPU_EVERY || gpuPending || !backend?.trackTimestamp) return;
    gpuFrames = 0;
    gpuPending = true;
    renderer.resolveTimestampsAsync('render').then((ms) => {
      gpuPending = false;
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return;
      timings.gpuLast = ms;
      timings.gpuMs = timings.gpuMs === null ? ms : timings.gpuMs + (ms - timings.gpuMs) * 0.3;
    }, () => {
      gpuPending = false;
    });
  }

  // ---------- glows ----------
  const glows: Glow[] = [];
  const glowMats = new Map<string, { mat: THREE.SpriteNodeMaterial; bright: FloatUniform; base: number; blink: number; phase: number }>();
  function glowMaterial(colour: THREE.Color, brightness: number, blink: number, phase: number) {
    const key = `${colour.getHexString()}/${brightness}/${blink}/${phase}`;
    let g = glowMats.get(key);
    if (!g) {
      const mat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
      const bright = uniform(brightness);
      const r = uv().sub(0.5).mul(2).length();
      const fall = exp(r.mul(r).mul(-10)).add(exp(r.mul(-6)).mul(0.15)).mul(float(1).sub(smoothstep(0.8, 1, r)));
      mat.colorNode = vec4(vec3(colour.r, colour.g, colour.b).mul(fall).mul(bright), 1);
      g = { mat, bright, base: brightness, blink, phase };
      glowMats.set(key, g);
    }
    return g.mat;
  }
  /**
   * A glow sprite on a light: `parent` is the lamp (or the object it is on),
   * `at` its place in the parent's units. size: the glow's true width in
   * metres; it never shrinks below minPx on screen, and goes out beyond maxDist.
   * blink: flash period in seconds (0: steady). For model authors: call this
   * (or name a small lamp mesh 'beacon') to give a light a glow.
   */
  function addGlow(
    parent: THREE.Object3D, colour: THREE.ColorRepresentation,
    opts: { at?: THREE.Vector3; size?: number; minPx?: number; maxDist?: number; brightness?: number; blink?: number; phase?: number } = {},
  ): THREE.Sprite {
    const c = new THREE.Color(colour);
    const peak = Math.max(c.r, c.g, c.b, 1e-6);
    c.multiplyScalar(1 / peak);
    const sprite = new THREE.Sprite(glowMaterial(c, opts.brightness ?? 3, opts.blink ?? 0, opts.phase ?? 0));
    sprite.name = 'glow';
    sprite.userData.glow = true;
    sprite.frustumCulled = false;
    sprite.renderOrder = 7;
    if (opts.at) sprite.position.copy(opts.at);
    parent.add(sprite);
    glows.push({ sprite, size: opts.size ?? 2, minPx: opts.minPx ?? 2, maxDist: opts.maxDist ?? 60e3 });
    return sprite;
  }
  /** Mark a mesh as a blinking beacon (it gets a glow when fx next looks at the scene). */
  function markBeacon(mesh: THREE.Object3D, period = 1.6) {
    mesh.userData.beacon = period;
  }
  // Beacons: any mesh named 'beacon' (or marked with markBeacon) in anything added to the scene.
  const scanned = new WeakSet<THREE.Object3D>();
  function scan() {
    for (const top of scene.children) {
      if (scanned.has(top)) continue;
      scanned.add(top);
      top.traverse((o) => {
        if (o.userData.glow || o.userData.beaconGlow) return;
        if (o.name !== 'beacon' && o.userData.beacon === undefined) return;
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const mat = mesh.material as THREE.MeshBasicMaterial;
        const colour = mat?.color ? mat.color.clone() : new THREE.Color(0xff3020);
        mesh.geometry.computeBoundingSphere();
        const r = mesh.geometry.boundingSphere?.radius ?? 1;
        const s = new THREE.Vector3();
        mesh.getWorldScale(s);
        o.userData.beaconGlow = true;
        addGlow(mesh, colour, {
          size: 10 * r * ((s.x + s.y + s.z) / 3), minPx: 2, maxDist: 300e3, brightness: 4,
          blink: typeof o.userData.beacon === 'number' ? o.userData.beacon : 1.6,
        });
      });
    }
  }

  // ---------- sun glare and star surfaces ----------
  const glares: { object: THREE.Object3D; radius: number; sprite: THREE.Sprite }[] = [];
  const glareMat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const uGlare = uniform(1);
  {
    const q = uv().sub(0.5).mul(2);
    const r = length(q);
    // A hot centre, a wide soft halo, and faint spikes: what a bright star does to an eye or a lens.
    const halo = exp(r.mul(r).mul(-60)).mul(1.5).add(exp(r.mul(-7)).mul(0.22)).add(exp(r.mul(-2.5)).mul(0.04));
    const spikes = exp(abs(q.x).mul(-90)).add(exp(abs(q.y).mul(-90))).mul(exp(r.mul(-4))).mul(0.18);
    const fade = float(1).sub(smoothstep(0.85, 1, r));
    glareMat.colorNode = vec4(vec3(1, 0.97, 0.92).mul(halo.add(spikes)).mul(fade).mul(uGlare), 1);
  }
  const boosted = new WeakSet<THREE.Material>();
  /** Make a star's globe HDR-bright (so it blooms) and give it a glare. Call once per star view. */
  function dressStar(object: THREE.Object3D, radius: number) {
    object.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
      if (m && (m as THREE.MeshBasicMaterial).isMeshBasicMaterial && !boosted.has(m)) {
        boosted.add(m);
        m.userData.baseColour = m.color.clone();
      }
    });
    const sprite = new THREE.Sprite(glareMat);
    sprite.name = 'glare';
    sprite.frustumCulled = false;
    sprite.renderOrder = 8;
    object.add(sprite);
    glares.push({ object, radius, sprite });
  }
  let sunBoostSet = '';
  /** What the air in front of the sun leaves of its disc (r, g, b; render/skyveil.ts): 1s outside any air. */
  const veil = new THREE.Color(1, 1, 1);
  function applySunBoost() {
    const key = `${settings.sunBoost}/${settings.post && !failed}/${veil.r.toPrecision(3)}/${veil.g.toPrecision(3)}/${veil.b.toPrecision(3)}`;
    if (sunBoostSet === key) return;
    sunBoostSet = key;
    for (const g of glares) {
      g.object.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
        if (m?.userData?.baseColour) m.color.copy(m.userData.baseColour).multiplyScalar(settings.post && !failed ? settings.sunBoost : 1).multiply(veil);
      });
    }
  }
  /** Dim the stars' discs and glare by the air in front of them (r, g, b transmission; 1s for none). */
  function sunVeil(r: number, g: number, b: number) {
    veil.setRGB(r, g, b, THREE.LinearSRGBColorSpace);
  }

  // ---------- atmospheres ----------
  const uSun = uniform(new THREE.Vector3());
  const airs: THREE.Mesh[] = [];
  /** A limb glow for a world with air (render/airsky.ts limbOf: from the world's air record; null: nothing). */
  function dressAtmosphere(object: THREE.Object3D, a: { colour: [number, number, number]; h: number; k: number } | null, radius: number) {
    if (!a) return;
    const x0 = Math.sqrt(1 - 1 / (1 + a.h) ** 2); // n.v at the planet's own limb, seen on the shell
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const view = normalize(cameraPosition.sub(positionWorld));
    const x = abs(dot(normalWorld, view));
    const profile = smoothstep(0, x0, x).mul(exp(max(x.sub(x0), 0).mul(-2.2 / x0)));
    const sunDir = normalize(vec3(uSun).sub(positionWorld));
    const lit = smoothstep(-0.3, 0.4, dot(normalWorld, sunDir));
    const col = colourUniform(new THREE.Color().setRGB(a.colour[0], a.colour[1], a.colour[2], THREE.LinearSRGBColorSpace));
    mat.colorNode = vec4(col.mul(profile).mul(lit).mul(a.k), 1);
    const shell = new THREE.Mesh(new THREE.SphereGeometry(1 + a.h, 96, 48), mat);
    shell.name = 'atmosphere';
    shell.scale.setScalar(radius);
    shell.renderOrder = 3;
    object.add(shell);
    airs.push(shell);
  }

  // ---------- floodlights ----------
  const beams: { mesh: THREE.Mesh; level: FloatUniform }[] = [];
  let floodLevel = 0;
  /** A faint soft beam from a spotlight towards its target, length in the lamp's parent units. */
  function addBeam(lamp: THREE.SpotLight, length: number) {
    const geo = new THREE.CylinderGeometry(1, 0.08, 1, 24, 8, true);
    geo.translate(0, 0.5, 0);
    const level = uniform(0);
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    const s = positionGeometry.y; // 0 at the lamp, 1 at the far end
    const facing = pow(abs(dot(normalWorld, normalize(cameraPosition.sub(positionWorld)))), 1.5);
    mat.colorNode = vec4(vec3(1, 0.95, 0.86).mul(exp(s.mul(-3.5))).mul(float(1).sub(smoothstep(0.7, 1, s))).mul(facing).mul(level).mul(0.05), 1);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'flood-beam';
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    mesh.position.copy(lamp.position);
    const dir = lamp.target.position.clone().sub(lamp.position).normalize();
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    const w = Math.tan(lamp.angle * 0.7) * length;
    mesh.scale.set(w, length, w);
    mesh.visible = false;
    lamp.parent?.add(mesh);
    beams.push({ mesh, level });
  }
  /**
   * Drive the floodlights: on/off, and the range to what they light (Infinity
   * if nothing): they dim so a close surface gets about floodLux, scaled down
   * as the exposure opens up, so a close target is not washed out white.
   */
  function floods(lamps: THREE.SpotLight[], on: boolean, range: number, max: number, dt: number) {
    const target = !on ? 0 : settings.floodDim ? floodIntensity(range, max, settings.floodLux / gain) : max;
    floodLevel = spool(floodLevel, target, dt, 0.25, 0.15);
    if (!on && floodLevel < max * 1e-3) floodLevel = 0;
    for (const lamp of lamps) lamp.intensity = floodLevel;
    for (const b of beams) {
      b.mesh.visible = settings.beams && floodLevel > 0;
      b.level.value = Math.sqrt(floodLevel / max);
    }
  }

  // ---------- per frame ----------
  const pxAngle = () => (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, innerHeight);
  const camPos = new THREE.Vector3(), tmp = new THREE.Vector3(), ws = new THREE.Vector3();
  const drawSize = new THREE.Vector2();
  let clock = 0;

  /** Once a frame, before render(): adapt exposure, size the glows, blink the beacons. light: sunlight here, 1 = full. */
  function update(dt: number, light: number) {
    clock += dt;
    timings.frameMs += (dt * 1000 - timings.frameMs) * 0.05;
    timings.fps = timings.frameMs > 0 ? 1000 / timings.frameMs : 0;
    const want = settings.autoExposure ? exposureFor(light, settings.exposure, settings.maxGain) : settings.exposure;
    exposure = adaptExposure(exposure, want, dt);
    gain = exposure / settings.exposure;
    renderer.toneMappingExposure = exposure;
    renderer.toneMapping = TONE[settings.toneMapping] ?? THREE.ACESFilmicToneMapping;
    bStrength.value = settings.bloomStrength;
    bRadius.value = settings.bloomRadius;
    bThreshold.value = settings.bloomThreshold;
    applySunBoost();

    if (settings.glows) scan();
    camPos.setFromMatrixPosition(camera.matrixWorld);
    const px = pxAngle();
    for (const g of glows) {
      const s = g.sprite;
      if (!settings.glows || !s.parent) {
        s.visible = false;
        continue;
      }
      tmp.setFromMatrixPosition(s.matrixWorld); // last frame's: near enough for a size
      const d = tmp.distanceTo(camPos);
      s.visible = d < g.maxDist;
      if (!s.visible) continue;
      s.parent.getWorldScale(ws);
      s.scale.setScalar(apparentSize(g.size, d, g.minPx, px) / Math.max(1e-9, ws.x));
    }
    for (const g of glowMats.values()) {
      g.bright.value = g.blink > 0 ? g.base * (0.04 + 0.96 * beaconFlash(clock, g.blink, g.phase)) : g.base;
    }

    // Sun glare: in front of the star's globe, sized by how bright the star looks from here.
    for (const g of glares) {
      g.sprite.visible = settings.sunGlare && g.object.visible;
      if (!g.sprite.visible) continue;
      g.object.updateWorldMatrix(true, false);
      tmp.setFromMatrixPosition(g.object.matrixWorld);
      const d = Math.max(tmp.distanceTo(camPos), g.radius * 1.2);
      // Apparent radius against the Sun's from 1 AU (4.65e-3 rad): the glare grows with it.
      const ratio = g.radius / d / 4.65e-3;
      const angle = Math.min(0.3, Math.max(5 * px, 0.07 * ratio));
      const size = 2 * Math.tan(angle) * d;
      // Just in front of the globe, towards the eye, in the star's own (unscaled) group.
      ws.copy(camPos).sub(tmp).normalize().multiplyScalar(1.08 * g.radius).add(tmp);
      g.sprite.position.copy(g.object.worldToLocal(ws));
      g.sprite.scale.setScalar(size);
    }
    uGlare.value = Math.min(1.5, 0.6 + 0.9 / Math.max(1, gain)) * (0.2126 * veil.r + 0.7152 * veil.g + 0.0722 * veil.b);

    reentryFx.on = settings.reentry;
    uSun.value.copy(sun.position);
    for (const a of airs) a.visible = settings.atmospheres && sun.intensity > 0;
  }

  /** Draw the main view: through the pipeline, or plainly if it is off or has failed. */
  function render() {
    const t0 = performance.now();
    if (settings.post && !failed) build();
    if (pipeline && settings.post && !failed) {
      wire();
      renderer.getDrawingBufferSize(drawSize);
      const scale = Math.min(0.5, settings.bloomWidth / Math.max(1, drawSize.x));
      if (bloomNode && Math.abs(scale - bloomScale) > 1e-3) {
        bloomScale = scale;
        bloomNode.setResolutionScale(scale);
      }
      try {
        pipeline.render();
        timings.mode = 'post';
      } catch (e) {
        fail('rendering', e);
        renderer.render(scene, camera);
        timings.mode = 'plain';
      }
    } else {
      renderer.render(scene, camera);
      timings.mode = 'plain';
    }
    timings.renderMs += (performance.now() - t0 - timings.renderMs) * 0.1;
    readGpu();
  }

  /** Before drawing something else entirely (the star map): plain exposure. */
  function plain() {
    renderer.toneMappingExposure = 1;
  }

  // ---------- the console object ----------
  const QUALITY = {
    low: { post: true, bloom: false, beams: false, atmospheres: false, sunGlare: true, glows: true, steps: 10 },
    medium: { post: true, bloom: true, bloomWidth: 900, beams: true, atmospheres: true, sunGlare: true, glows: true, steps: 16 },
    high: { post: true, bloom: true, bloomWidth: 1280, beams: true, atmospheres: true, sunGlare: true, glows: true, steps: 20 },
  } as const;
  const debug: Record<string, unknown> = {
    /** Live readings: CPU ms spent submitting the main view, frame time, fps, GPU ms a frame (null without timer queries), and whether post is in use. */
    timings,
    get exposure() {
      return exposure;
    },
    get failed() {
      return failed;
    },
    /** Exhaust switches: volume, steps, spark, light, dust. */
    plume: plumeFx,
    /** Re-entry parts: skin, sheath, wake, spark, and gain (the shock layer's brightness). */
    reentryParts: reentryFx,
    /** Set several at once: space.fx.set({ bloom: false, exposure: 1.2 }). */
    set(patch: Partial<FxSettings> & { steps?: number }) {
      const { steps, ...rest } = patch;
      Object.assign(settings, rest);
      if (steps !== undefined) {
        plumeFx.steps = steps;
        for (const ex of exhausts) ex.rebuild();
      }
      if (rest.post === true) failed = false; // try again
      save();
    },
    /** 'low' | 'medium' | 'high'. */
    quality(level: keyof typeof QUALITY) {
      const q = QUALITY[level];
      if (q) (debug.set as (p: object) => void)(q);
    },
    reset() {
      Object.assign(settings, DEFAULTS);
      failed = false;
      save();
    },
    settings,
    addGlow,
    markBeacon,
  };
  for (const key of Object.keys(DEFAULTS) as (keyof FxSettings)[]) {
    Object.defineProperty(debug, key, {
      enumerable: true,
      get: () => settings[key],
      set: (v) => (debug.set as (p: object) => void)({ [key]: v }),
    });
  }

  return { settings, timings, update, render, plain, addGlow, markBeacon, dressStar, dressAtmosphere, addBeam, floods, sunVeil, debug, get gain() { return gain; } };
}

export type Fx = ReturnType<typeof createFx>;
