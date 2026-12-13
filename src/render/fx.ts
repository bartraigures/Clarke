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
  abs, cameraPosition, dot, exp, float, length, log, max, min, mrt, normalize, normalWorld, output, pass, positionGeometry, positionView, positionWorld, pow, select,
  smoothstep, texture, uniform, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { METER, NIGHT, adaptExposure, apparentSize, beaconFlash, dayBase, exposureFor, floodIntensity, meteredExposure, nightGain, skyCap, spool } from './fxmath';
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
  /**
   * Near the ground: by day the exposure set from the sunlight on the ground (fxmath.ts dayBase: sunlit regolith a
   * middle grey) and corrected a little from the screen (meteredExposure); by night on airless ground opened up for
   * planetshine, up to nightCap times (fxmath.ts nightGain).
   */
  meter: boolean;
  nightCap: number;
}

/** What the frame's exposure may know of where the eye is (main.ts). */
export interface ExposureContext {
  /** The close-up ground is drawn (metering applies only there). */
  surface: boolean;
  /** Night on airless ground: the sun under the eye's horizon, no air drawn. */
  night: boolean;
  /** Planetshine's share of the sunlight here (render/lightmath.ts). */
  planetshine: number;
  /** By day: the sunlight on level ground with the sun overhead, as three shades it (sun intensity / pi), and the sine of the sun's elevation there. */
  sunFlat?: number;
  sunSine?: number;
  /** By day under an air: its skylight on the ground (ambient intensity / pi), and the zenith's luminance as drawn (before exposure). */
  skyFlat?: number;
  skyZenith?: number;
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
  meter: true,
  nightCap: NIGHT.cap,
};

/** The sun light's intensity in full sunlight at 1 AU (main.ts sunLight: 3.2 there, falling as 1 / d^2). */
const SUN_AT_1AU = 3.2;
/** A hazy limb lit from behind is at most this many times as bright as a clear one (the forward peak, held in: the shell's profile is no image of it). */
const LIMB_FORWARD_MAX = 6;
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
      meterTex.value = scenePass.getTexture('output');
      meterDepth.value = scenePass.getTexture('depth');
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
  /** The exposure's opening beyond the light-level prior (on the ground, day or night): the stars and the ambient are scaled back by it (main.ts). */
  let nightExtra = 1;
  /** The same, by night only (the bloom is tamed by it; by day the bloom is left alone). */
  let nightOnly = 1;
  /** The day's figures last frame (space.fx.metered). */
  const day = { base: NaN, want: NaN };

  // ---------- the meter ----------
  // A 1/16-size reduction of the HDR scene (before exposure): each texel the summed log luminance of the sunlit pixels
  // among a 4 x 4 grid of taps over its part of the screen (those over meterFloor: a tenth of the key's level at the
  // day's base exposure, so shadows and black sky do not count), and how many there were; read back every METER_EVERY
  // frames (a few kB, asynchronously) and averaged on the CPU. The logs are stored over the floor (never negative)
  // and the material's own output is replaced (outputNode): a node material's lit output is clamped at 0, which read
  // every negative log (all luminance under 1) back as 0 (S1's meter: meanLog 0 at Tranquility Base).
  const METER_W = 64, METER_H = 36, METER_TAPS = 4, METER_EVERY = 8;
  const meterFloor = uniform(1e-3);
  // The scene's depth: where nothing was drawn (cleared to 1: the sky dome and the stars write none) is sky, and is not
  // metered (2026-12-13: at Mars the bright dusty sky counted as sunlit ground, lit 0.9998, and set the exposure).
  const meterDepth = texture(new THREE.DepthTexture(1, 1));
  const meterTarget = new THREE.RenderTarget(METER_W, METER_H, { type: THREE.FloatType, depthBuffer: false, generateMipmaps: false });
  const meterTex = texture(new THREE.Texture());
  const meterMat = new THREE.MeshBasicNodeMaterial({ fog: false, depthTest: false, depthWrite: false });
  {
    let sum = float(0) as unknown as THREE.Node<'float'>, n = float(0) as unknown as THREE.Node<'float'>;
    for (let i = 0; i < METER_TAPS; i++) {
      for (let j = 0; j < METER_TAPS; j++) {
        const off = vec2(((i + 0.5) / METER_TAPS - 0.5) / METER_W, ((j + 0.5) / METER_TAPS - 0.5) / METER_H);
        const L = dot(meterTex.sample(uv().add(off)).rgb, vec3(0.2126, 0.7152, 0.0722));
        const ground = meterDepth.sample(uv().add(off)).r.lessThan(0.99999);
        const lit = select(L.greaterThan(meterFloor).and(ground), float(1), float(0));
        sum = sum.add(log(max(L, meterFloor).div(meterFloor)).mul(lit)) as unknown as THREE.Node<'float'>;
        n = n.add(lit) as unknown as THREE.Node<'float'>;
      }
    }
    meterMat.outputNode = vec4(sum, n, 0, 1);
  }
  const meterQuad = new THREE.QuadMesh(meterMat);
  let meterFrames = 0, meterPending = false;
  /**
   * The latest reading: meanLog, the mean natural log of the scene-linear luminance (before exposure) of the sunlit
   * pixels; meanL its exponential (their geometric mean luminance); lit, their share of the screen; floor, the
   * threshold they were counted over; at, when (fx clock, s); reads, how many readings so far.
   */
  const meterReading = { meanLog: NaN, meanL: NaN, lit: 0, floor: NaN, at: -Infinity, reads: 0 };
  function meterRead() {
    if (++meterFrames < METER_EVERY || meterPending || !meterTex.value || !(meterTex.value as THREE.Texture).isRenderTargetTexture) return;
    meterFrames = 0;
    try {
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(meterTarget);
      meterQuad.render(renderer);
      renderer.setRenderTarget(prev);
    } catch (e) {
      console.warn('fx: the exposure meter failed; metering off (space.fx.meter).', e);
      settings.meter = false;
      return;
    }
    meterPending = true;
    const floor = meterFloor.value as number;
    (renderer.readRenderTargetPixelsAsync(meterTarget, 0, 0, METER_W, METER_H) as Promise<ArrayLike<number>>).then((px) => {
      meterPending = false;
      let sum = 0, n = 0;
      for (let k = 0; k < METER_W * METER_H; k++) {
        sum += px[4 * k];
        n += px[4 * k + 1];
      }
      meterReading.meanLog = n > 0 ? sum / n + Math.log(floor) : NaN;
      meterReading.meanL = Math.exp(meterReading.meanLog);
      meterReading.lit = n / (METER_W * METER_H * METER_TAPS * METER_TAPS);
      meterReading.floor = floor;
      meterReading.at = clock;
      meterReading.reads++;
    }, (e) => {
      meterPending = false;
      console.warn('fx: the exposure meter could not read the frame back; metering off (space.fx.meter).', e);
      settings.meter = false;
    });
  }

  // ---------- timings ----------
  /**
   * renderMs: CPU ms submitting the main view (smoothed); frameMs, fps: wall frame time.
   * GPU, from timer queries (WebGPU timestamp-query, WebGL2 EXT_disjoint_timer_query_webgl2), resolved every
   * GPU_EVERY frames: gpuSumMs, the latest frame's sum of every pass's span (three's resolveTimestampsAsync: shadow
   * maps, the scene, each post pass; gpuPasses of them, the longest gpuTopPass); smoothed into gpuMs only while it is
   * believable, else gpuMs is null and gpuNote says why. On Apple's tiled GPUs (Chrome over Metal) each pass's span
   * runs from its start to its end, waits for the passes before it included, so the spans overlap and their sum ran
   * to 36-50 ms at a steady 120 fps (2026-12-13): no GPU can be busy for longer than the wall time between frames, so a
   * sum over 1.25 frame times while the frame rate holds is not GPU time. Then frame time is the measure (as where
   * there are no timer queries: likely Safari), which the frame governor falls back to (surfacebudget.ts).
   * gpuLast: gpuSumMs when believable, else null.
   */
  const timings = {
    renderMs: 0, frameMs: 0, fps: 0, gpuMs: null as number | null, gpuLast: null as number | null, mode: 'post' as 'post' | 'plain',
    gpuSumMs: null as number | null, gpuPasses: 0, gpuTopPass: '' as string, gpuNote: 'no timer queries' as string,
  };
  const GPU_EVERY = 10, GPU_BELIEVABLE = 1.25;
  let gpuFrames = 0, gpuPending = false;
  type Pool = { timestamps?: Map<string, number> };
  const backend = (renderer as unknown as { backend?: { trackTimestamp?: boolean; timestampQueryPool?: Record<string, Pool | null> } }).backend;
  function readGpu() {
    if (++gpuFrames < GPU_EVERY || gpuPending || !backend?.trackTimestamp) return;
    gpuFrames = 0;
    gpuPending = true;
    renderer.resolveTimestampsAsync('render').then((ms) => {
      gpuPending = false;
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return;
      timings.gpuSumMs = ms;
      // The passes of the frame the sum is for (three keys them '<call>:<context>:f<frame>').
      const stamps = backend.timestampQueryPool?.render?.timestamps;
      if (stamps && stamps.size) {
        let last = -1;
        for (const uid of stamps.keys()) last = Math.max(last, +(uid.match(/:f(\d+)$/)?.[1] ?? -1));
        let n = 0, top = 0, topUid = '';
        for (const [uid, d] of stamps) {
          if (!uid.endsWith(`:f${last}`)) continue;
          n++;
          if (d > top) { top = d; topUid = uid; }
        }
        timings.gpuPasses = n;
        timings.gpuTopPass = topUid ? `${topUid.replace(/:f\d+$/, '')} ${top.toFixed(2)} ms` : '';
      }
      if (ms > GPU_BELIEVABLE * timings.frameMs && timings.frameMs > 0) {
        timings.gpuNote = `pass spans sum to ${ms.toFixed(1)} ms in a ${timings.frameMs.toFixed(1)} ms frame: overlapping (tiled GPU), not GPU time; frame time is the measure`;
        timings.gpuLast = null;
        timings.gpuMs = null;
        return;
      }
      timings.gpuNote = 'sum of pass spans';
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
  /** The sunlight where the eye is, against full sunlight at 1 AU (the limb glows are scattered sunlight: as the globes, lit by it). */
  const uLimbLight = uniform(1);
  /**
   * A limb glow for a world with air (render/airsky.ts limbOf: from the world's air record; null: nothing): the gas's
   * part as it is, the particles' (haze, dust) with their Henyey-Greenstein phase function, so a hazy limb is faint lit
   * from the front and bright lit from behind; all scaled by the sunlight.
   */
  function dressAtmosphere(object: THREE.Object3D, a: { colour: [number, number, number]; h: number; k: number; haze?: [number, number, number]; g?: number } | null, radius: number) {
    if (!a) return;
    const x0 = Math.sqrt(1 - 1 / (1 + a.h) ** 2); // n.v at the planet's own limb, seen on the shell
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const view = normalize(cameraPosition.sub(positionWorld));
    const x = abs(dot(normalWorld, view));
    const profile = smoothstep(0, x0, x).mul(exp(max(x.sub(x0), 0).mul(-2.2 / x0)));
    const sunDir = normalize(vec3(uSun).sub(positionWorld));
    const lit = smoothstep(-0.3, 0.4, dot(normalWorld, sunDir));
    const lin = (c: [number, number, number]) => colourUniform(new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace));
    const g = Math.min(0.9, Math.max(0, a.g ?? 0));
    // Scattering angle's cosine: the sunlight's way on (away from the sun) against the way to the eye.
    const cosScatter = dot(sunDir, view).negate();
    // Henyey-Greenstein, its mean over the sphere 1 as the gas's (nearly even) scattering is taken: so a hazy limb
    // lit from the front or the side is a fraction of a clear one, and lit from behind (forward scattering) brighter.
    const hg = float(1 - g * g).div(pow(float(1 + g * g).sub(cosScatter.mul(2 * g)), 1.5));
    const col = a.haze ? lin(a.colour).add(lin(a.haze).mul(min(hg, LIMB_FORWARD_MAX))) : lin(a.colour);
    mat.colorNode = vec4(col.mul(profile).mul(lit).mul(a.k).mul(uLimbLight), 1);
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
  let ctxNow: ExposureContext = { surface: false, night: false, planetshine: 0 };
  function update(dt: number, light: number, ctx: ExposureContext = { surface: false, night: false, planetshine: 0 }) {
    clock += dt;
    ctxNow = ctx;
    timings.frameMs += (dt * 1000 - timings.frameMs) * 0.05;
    timings.fps = timings.frameMs > 0 ? 1000 / timings.frameMs : 0;
    const prior = settings.autoExposure ? exposureFor(light, settings.exposure, settings.maxGain) : settings.exposure;
    let want = prior, extra = 1;
    day.base = day.want = NaN;
    if (settings.autoExposure && settings.meter && ctx.surface) {
      if (ctx.night) {
        // By night the planetshine's opening.
        extra = nightGain(ctx.planetshine, settings.nightCap);
      } else {
        // By day: from the sunlight on the ground (sunlit regolith a middle grey), then the screen's reading if fresh.
        const base = skyCap(dayBase(prior, ctx.sunFlat ?? 0, ctx.sunSine ?? 0, ctx.skyFlat ?? 0), prior, ctx.skyZenith ?? 0);
        meterFloor.value = (METER.floor * METER.key) / base;
        want = clock - meterReading.at < 1 ? meteredExposure(base, meterReading.meanLog, meterReading.lit) : base;
        // The sky's cap holds after the screen's correction too.
        want = skyCap(want, prior, ctx.skyZenith ?? 0);
        day.base = base;
        day.want = want;
      }
    }
    want *= extra;
    exposure = adaptExposure(exposure, want, dt);
    gain = exposure / settings.exposure;
    // How far past the prior the exposure stands now (follows the adaptation): what the stars and the ambient are scaled back by.
    nightExtra = Math.max(1, exposure / Math.max(1e-9, prior));
    nightOnly = ctx.night ? nightExtra : 1;
    renderer.toneMappingExposure = exposure;
    renderer.toneMapping = TONE[settings.toneMapping] ?? THREE.ACESFilmicToneMapping;
    bStrength.value = settings.bloomStrength / Math.pow(nightOnly, 0.75);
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
    uLimbLight.value = sun.intensity / SUN_AT_1AU;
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
        if (settings.meter && settings.autoExposure && ctxNow.surface && !ctxNow.night) meterRead();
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

  // ---------- other scenes (under the ice: render/underwater.ts) ----------
  // A scene drawn instead of the main one (the water under an ice shell has no sky, planets or sun): its own scene
  // pass and bloom through the same uniforms, made the first time it is drawn; the main pipeline is untouched.
  type Extras = { overlay: THREE.Scene; overlayScale: number; distTarget: { value: THREE.Texture | null } };
  const others = new Map<THREE.Scene, { pipeline: THREE.RenderPipeline; bloomNode: ReturnType<typeof bloom>; colour: any; bloomOn: boolean | null; scale: number; dist: THREE.Texture | null }>();
  /**
   * Draw `other` in place of the main view (through its own HDR pipeline, or plainly if post is off or failed).
   * With extras: pass 1 also writes each pixel's distance from the eye (MRT 'dist', for the overlay's materials),
   * and `overlay` is drawn after it at `overlayScale` of the resolution and added on before the bloom.
   */
  function renderScene(other: THREE.Scene, extras?: Extras) {
    const t0 = performance.now();
    let p = others.get(other);
    if (!p && settings.post && !failed) {
      try {
        const sp = pass(other, camera);
        let colour: any = sp.getTextureNode('output');
        let dist: THREE.Texture | null = null;
        if (extras) {
          sp.setMRT(mrt({ output, dist: vec4(length(positionView), 0, 0, 1) }));
          colour = sp.getTextureNode('output');
          dist = sp.getTexture('dist');
          const op = pass(extras.overlay, camera);
          op.setResolutionScale(extras.overlayScale);
          colour = colour.add(op.getTextureNode('output'));
        }
        const bn = bloom(colour, bStrength, bRadius, bThreshold);
        bn.smoothWidth.value = 0.8;
        p = { pipeline: new THREE.RenderPipeline(renderer), bloomNode: bn, colour, bloomOn: null, scale: 0, dist };
        others.set(other, p);
      } catch (e) {
        fail('building a scene pipeline', e);
      }
    }
    if (p && extras) extras.distTarget.value = p.dist;
    if (p && settings.post && !failed) {
      if (p.bloomOn !== settings.bloom) {
        p.bloomOn = settings.bloom;
        p.pipeline.outputNode = settings.bloom ? p.colour.add(p.bloomNode) : p.colour;
        p.pipeline.needsUpdate = true;
      }
      renderer.getDrawingBufferSize(drawSize);
      const scale = Math.min(0.5, settings.bloomWidth / Math.max(1, drawSize.x));
      if (Math.abs(scale - p.scale) > 1e-3) {
        p.scale = scale;
        p.bloomNode.setResolutionScale(scale);
      }
      try {
        p.pipeline.render();
        timings.mode = 'post';
      } catch (e) {
        fail('rendering a scene', e);
        renderer.render(other, camera);
        timings.mode = 'plain';
      }
    } else {
      renderer.render(other, camera);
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
    /**
     * The meter: its last reading (meanL: geometric mean scene luminance of the sunlit pixels, before exposure; lit:
     * their share of the screen), the day's base and wanted exposure, the exposure now, what the sunlit pixels show
     * at it (shownL; the key is METER.key, a middle grey through ACES), and the opening past the prior.
     */
    get metered() {
      return { ...meterReading, age: clock - meterReading.at, base: day.base, want: day.want, exposure, shownL: meterReading.meanL * exposure, key: METER.key, nightExtra };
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

  return {
    settings, timings, update, render, renderScene, plain, addGlow, markBeacon, dressStar, dressAtmosphere, addBeam, floods, sunVeil, debug,
    get gain() { return gain; },
    /** The exposure's opening past the light-level prior (night on the ground; 1 otherwise). */
    get nightExtra() { return nightExtra; },
  };
}

export type Fx = ReturnType<typeof createFx>;
