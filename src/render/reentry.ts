// Re-entry heating made visible (docs/atmospheres.md stage E), driven by the
// sim's own numbers each frame (aero.ts heat rates, airflight.ts skin
// temperatures), never by timers:
//
// - Hot skin: an emissive term added to the flown ship's hull materials. Each
//   of aero.ts's faces (tail, nose, belly, flank) glows with the blackbody
//   colour of its skin temperature and a brightness rising as sigma T^4
//   (reentrymath.ts skinGlow). A fragment's face is picked from its world
//   normal against her tail and keel directions (uniforms), so it works on any
//   model whose nose is +X and keel-up +Z (Packet, pinnace, hoy, lighter); on
//   the flanks the glow leans to the windward side. An ablative face darkens
//   (chars) as it is used.
// - Shock layer: a thin glowing shell standing off whatever part of her meets
//   the flow by the bow-shock stand-off (reentrymath.ts shockShell): its apex
//   ahead of the stagnation point along the flow, its cap following her
//   windward surface (a tilted heat shield, a cone's windward flank), its rim
//   at her silhouette seen along the flow, then a thin sheath downstream. Built
//   in her own axes, so it turns with her. Brighter at its limb (a longer path
//   through the layer), brightest where the flow meets her face squarely and
//   whiter at the stagnation point. A fainter, larger halo shell softens it.
//   Brightness from the heat rate, colour from the gas.
// - Wake: a faint ionised trail behind, an analytic Gaussian column (one
//   evaluation per pixel, no ray march) fading over a few hundred metres to a
//   few km at high heat rates.
// - Far off, a glint sprite keeps the shock layer visible as a moving bright
//   point (as plume.ts does for a drive).
//
// Nothing is drawn out of the air: the meshes are hidden and the hull's
// emissive uniforms are zero (the hull term is a few ALU ops a pixel).
import * as THREE from 'three/webgpu';
import {
  abs, atan, attribute, cameraPosition, sin, dot, exp, float, length, materialEmissive, max, min, mix, normalize, normalWorld, positionLocal,
  positionWorld, select, smoothstep, sqrt, uniform, uv, vec2, vec3, vec4, clamp,
} from 'three/tsl';
import { apparentSize } from './fxmath';
import {
  END_REACH, SHELL_ROWS, gasLook, sheathHeat, sheathLevel, shockBody, shockShell, skinEmission, stagnationTemp, standoff, wakeLength,
  type ShockBody, type ShockShell, type Vec3,
} from './reentrymath';

export type FaceName = 'tail' | 'nose' | 'belly' | 'side';
const FACE_LIST: FaceName[] = ['tail', 'nose', 'belly', 'side'];

/** What the glow needs from the sim this frame. Vectors in her own axes (+X nose, +Z keel-up). */
export interface ReentryInput {
  /** Unit direction of her motion through the air (the air co-rotates with the world). */
  u: [number, number, number];
  /** Heating of each face, W/m^2 (convective plus radiative). */
  heat: Record<FaceName, number>;
  /** Skin temperature of each face, K. */
  skinT: Record<FaceName, number>;
  /** How charred each face is, 0..1 (ablative faces only). */
  char: Record<FaceName, number>;
  /** Her air: id (for Venus's own look), gas, ratio of specific heats, molar mass, temperature (K). */
  airId: string;
  gas: string;
  gamma: number;
  molar: number;
  T: number;
  /** Speed through the air, m/s; Mach. */
  V: number;
  mach: number;
  /** Effective nose radius of the face meeting the flow, m. */
  rn: number;
}

export const reentryFx = {
  /** Everything (space.fx.reentry sets it). */
  on: true,
  /** Parts, for looking at each alone. */
  skin: true,
  sheath: true,
  wake: true,
  spark: true,
  /** Overall gain on the shock layer and wake. */
  gain: 1,
};

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _m = new THREE.Matrix4(), _inv = new THREE.Matrix4();
const _box = new THREE.Box3();
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);

function col(hex: number): THREE.Vector3 {
  const c = new THREE.Color(hex);
  return new THREE.Vector3(c.r, c.g, c.b);
}

/** Screen height in CSS px (a guess outside a browser). */
const screenH = () => Math.max(1, (globalThis as { innerHeight?: number }).innerHeight ?? 1080);

/**
 * The glow for the flown ship's model(s), hung under `host` (the object the
 * ship's attitude is set on). patchModel() each model drawn there once;
 * setModel() when the one shown changes; update() every frame.
 */
export function createReentry(host: THREE.Object3D) {
  // A group in metres, in her axes, whatever the host's scale.
  const group = new THREE.Group();
  group.name = 'reentry';
  host.add(group);
  const fitScale = () => {
    host.updateWorldMatrix(true, false);
    host.getWorldScale(_v);
    group.scale.set(1 / _v.x, 1 / _v.y, 1 / _v.z);
  };
  fitScale();

  // ---------------------------------------------------------------- hull uniforms
  const uE = { tail: uniform(new THREE.Vector3()), nose: uniform(new THREE.Vector3()), belly: uniform(new THREE.Vector3()), side: uniform(new THREE.Vector3()) };
  const uTailW = uniform(new THREE.Vector3(-1, 0, 0)), uBellyW = uniform(new THREE.Vector3(0, 0, -1)), uFlowW = uniform(new THREE.Vector3(-1, 0, 0));
  const uChar = uniform(new THREE.Vector4());
  // Her aft and forward ends in the world, and her length (for END_REACH).
  const uAftW = uniform(new THREE.Vector3()), uLen = uniform(100);
  const patched = new Map<THREE.Material, THREE.Material>();

  /** Weights of each face at this fragment (as reentrymath.ts faceWeights). */
  function weights() {
    const n = normalize(normalWorld);
    const cT = dot(n, uTailW), cB = dot(n, uBellyW);
    const along = dot(positionWorld.sub(uAftW), uTailW.negate()).div(uLen); // 0 at her stern, 1 at her nose
    const tail = smoothstep(0.35, 0.8, cT).mul(float(1).sub(smoothstep(0.5 * END_REACH, END_REACH, along)));
    const nose = smoothstep(0.35, 0.8, cT.negate()).mul(float(1).sub(smoothstep(0.5 * END_REACH, END_REACH, float(1).sub(along))));
    const flank = float(1).sub(max(tail, nose));
    const bw = smoothstep(0.2, 0.7, cB);
    const wind = smoothstep(-0.1, 0.6, dot(n, uFlowW));
    return { tail, nose, flank, bw, wind };
  }

  function patchMaterial(src: THREE.Material): THREE.Material {
    const done = patched.get(src);
    if (done) return done;
    if (src.userData.heatPatched) return src;
    const m = src as THREE.MeshStandardNodeMaterial;
    if (!(m as unknown as { isMeshStandardNodeMaterial?: boolean }).isMeshStandardNodeMaterial) return src;
    // (Material.copy deep-copies userData through JSON, and ours holds textures: set it aside.)
    const ud = m.userData;
    m.userData = {};
    const c = m.clone() as THREE.MeshStandardNodeMaterial;
    m.userData = ud;
    c.name = `${m.name}+heat`;
    c.userData = { ...ud, heatPatched: true };
    const w = weights();
    const belly = w.flank.mul(w.bw).mul(w.wind), side = w.flank.mul(float(1).sub(w.bw)).mul(w.wind);
    const e = vec3(uE.tail).mul(w.tail).add(vec3(uE.nose).mul(w.nose)).add(vec3(uE.belly).mul(belly)).add(vec3(uE.side).mul(side));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const base = (m.emissiveNode ?? materialEmissive) as any;
    c.emissiveNode = vec3(base).add(e);
    if (m.colorNode) {
      const ch = w.tail.mul(uChar.x).add(w.nose.mul(uChar.y)).add(w.flank.mul(w.bw).mul(uChar.z)).add(w.flank.mul(float(1).sub(w.bw)).mul(uChar.w));
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const prev = m.colorNode as any;
      c.colorNode = vec4(vec4(prev).rgb.mul(float(1).sub(clamp(ch, 0, 1).mul(0.6))), vec4(prev).a);
    }
    patched.set(src, c);
    return c;
  }

  /** Give a model's lit hull materials the heat glow (copies: other ships sharing the materials are untouched). */
  function patchModel(root: THREE.Object3D) {
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || o === group || isOurs(o)) return;
      if (Array.isArray(mesh.material)) mesh.material = mesh.material.map(patchMaterial);
      else if (mesh.material) mesh.material = patchMaterial(mesh.material);
    });
  }
  const isOurs = (o: THREE.Object3D): boolean => {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === group) return true;
    return false;
  };

  // ---------------------------------------------------------------- her outline
  /** Her drawn extent in her axes, metres: x from x0 to x1 about (cy, cz), radius r. */
  const shape = { x0: -56, x1: 56, cy: 0, cz: 0, r: 10 };
  /** Her outline for the shock layer (reentrymath.ts shockBody). */
  let body: ShockBody = shockBody(shape);
  /** Parts that are not her outline in flight: exhaust and puffs, legs (folded or not), flaps, a cradle. */
  const notHull = /plume|exhaust|spark|rcs|legs|^foot$|flap|cradle/i;
  const skip = (o: THREE.Object3D, root: THREE.Object3D): boolean => {
    for (let p: THREE.Object3D | null = o; p && p !== root.parent; p = p.parent) if (notHull.test(p.name)) return true;
    return false;
  };
  /**
   * Measure her from the model drawn. `aero` (aero.ts's AeroShape, or just a diameter, m): the diameter in place
   * of the box's width (fittings and cradles stick out), the face radii for her end dishes, a cone's half-angle.
   */
  function setModel(root: THREE.Object3D, aero?: number | { diameter: number; rn?: Partial<Record<FaceName, number>>; shadow?: number }) {
    const diameter = typeof aero === 'number' ? aero : aero?.diameter;
    fitScale();
    root.updateWorldMatrix(true, true);
    group.updateWorldMatrix(true, false);
    _inv.copy(group.matrixWorld).invert();
    const all = new THREE.Box3();
    root.traverseVisible((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || isOurs(o) || skip(o, root)) return;
      const geo = mesh.geometry;
      if (!geo.boundingBox) geo.computeBoundingBox();
      if (!geo.boundingBox || geo.boundingBox.isEmpty()) return;
      _m.multiplyMatrices(_inv, mesh.matrixWorld);
      all.union(_box.copy(geo.boundingBox).applyMatrix4(_m));
    });
    if (all.isEmpty() || !Number.isFinite(all.min.x)) return;
    shape.x0 = all.min.x; shape.x1 = all.max.x;
    shape.cy = (all.min.y + all.max.y) / 2; shape.cz = (all.min.z + all.max.z) / 2;
    shape.r = Math.max(1, (all.max.y - all.min.y) / 2, (all.max.z - all.min.z) / 2);
    if (diameter && diameter > 0) {
      shape.r = Math.min(shape.r, diameter / 2);
      shape.cy = THREE.MathUtils.clamp(shape.cy, -shape.r / 4, shape.r / 4);
      shape.cz = THREE.MathUtils.clamp(shape.cz, -shape.r / 4, shape.r / 4);
    }
    body = shockBody(shape, typeof aero === 'object' ? aero : undefined);
    shellKey.D = -1; // build the shell again
  }

  // ---------------------------------------------------------------- shock layer shells
  const uLo = uniform(new THREE.Vector3(1, 0.5, 1)), uHi = uniform(new THREE.Vector3(1, 0.9, 0.8));
  const uLevel = uniform(0), uHeatMix = uniform(0);
  // The shell (reentrymath.ts shockShell): a grid round the flow axis, rebuilt on the CPU when her attitude to the
  // flow or the stand-off changes (about 900 vertices), in her axes. 'shade' per vertex: the flow's incidence on the
  // face beneath, the distance from the stagnation point and the distance behind the rim (both in units of her size W).
  const COLS = 48;
  const shellGeo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(new Float32Array(SHELL_ROWS * COLS * 3), 3);
  const shadeAttr = new THREE.BufferAttribute(new Float32Array(SHELL_ROWS * COLS * 3), 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  shadeAttr.setUsage(THREE.DynamicDrawUsage);
  shellGeo.setAttribute('position', posAttr);
  shellGeo.setAttribute('shade', shadeAttr);
  {
    const idx: number[] = [];
    for (let i = 0; i + 1 < SHELL_ROWS; i++) {
      for (let j = 0; j < COLS; j++) {
        const a = i * COLS + j, b = i * COLS + ((j + 1) % COLS), c = a + COLS, d = b + COLS;
        idx.push(a, c, b, b, c, d);
      }
    }
    shellGeo.setIndex(idx);
  }
  let shell: ShockShell | undefined;
  const shellKey = { u: [0, 0, 0] as Vec3, D: -1 };
  function buildShell(u: Vec3, D: number) {
    const k = shellKey;
    if (Math.abs(D - k.D) < 0.01 * D && Math.hypot(u[0] - k.u[0], u[1] - k.u[1], u[2] - k.u[2]) < 2e-3) return; // (0.1 deg: about 0.2 ms to build)
    k.u = [u[0], u[1], u[2]];
    k.D = D;
    shell = shockShell(body, u, D, COLS, shell);
    posAttr.array.set(shell.pos);
    shadeAttr.array.set(shell.shade);
    posAttr.needsUpdate = true;
    shadeAttr.needsUpdate = true;
    shellGeo.computeVertexNormals();
  }
  function shellMaterial(gain: number) {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    const sh = attribute('shade', 'vec3');
    const inc = sh.x, q = sh.y, back = sh.z;
    const v = normalize(cameraPosition.sub(positionWorld));
    const cosv = abs(dot(normalize(normalWorld), v));
    // A thin glowing layer seen at a slant: a longer path through it.
    const limb = min(float(1).div(max(cosv, 0.05)), 3.5);
    // The cap over the face the flow meets (brightest where it meets it squarely, near the stagnation point), a
    // brighter rim where the flow turns the corner, and the sheath downstream fading over about half her size.
    const cap = inc.mul(inc).mul(0.85).add(0.15).mul(exp(q.mul(q).mul(-1 / 0.6)).mul(0.45).add(0.55)).mul(float(1).sub(smoothstep(0, 0.1, back)));
    const rim = exp(back.sub(0.05).div(0.06).pow(2).negate()).mul(0.55);
    const flank = exp(back.div(0.45).negate()).mul(0.3).mul(smoothstep(0.03, 0.12, back));
    const hot = inc.pow(8).mul(exp(q.mul(q).mul(-3))).mul(uHeatMix);
    const c = mix(vec3(uLo), vec3(uHi), clamp(hot.add(uHeatMix.mul(0.35)), 0, 1));
    m.colorNode = vec4(c.mul(cap.add(rim).add(flank)).mul(limb).mul(uLevel).mul(gain), 1);
    return m;
  }
  const bow = new THREE.Mesh(shellGeo, shellMaterial(1));
  bow.name = 'reentry-bow';
  const halo = new THREE.Mesh(shellGeo, shellMaterial(0.12));
  halo.name = 'reentry-halo';
  for (const s of [bow, halo]) {
    s.frustumCulled = false;
    s.renderOrder = 5;
    group.add(s);
  }

  // ---------------------------------------------------------------- wake
  const uWCam = uniform(new THREE.Vector3()), uWS = uniform(new THREE.Vector3(1, 1, 1));
  const uWSig = uniform(5), uWSpread = uniform(0.02), uWLen = uniform(100), uWLevel = uniform(0), uWNear = uniform(5), uTime = uniform(0);
  const wakeMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  {
    const o = vec3(uWCam);
    const pf = positionLocal.mul(uWS);
    const toFrag = pf.sub(o);
    const tFrag = length(toFrag);
    const d = normalize(toFrag).toVar();
    const bmax = vec3(uWS.x, uWS.y, uWS.z), bmin = vec3(uWS.x.negate(), 0, uWS.z.negate());
    const inv = vec3(1).div(d.add(vec3(1e-5, 1.3e-5, 1.1e-5)));
    const t0 = bmin.sub(o).mul(inv), t1 = bmax.sub(o).mul(inv);
    const tlo = min(t0, t1), thi = max(t0, t1);
    const tEnter = max(max(tlo.x, tlo.y), tlo.z), tExit = min(min(thi.x, thi.y), thi.z);
    const tNear = max(tEnter, 0);
    // Both faces are drawn: keep the entry face when outside, the far face when inside (as plume.ts).
    const keep = select(tEnter.lessThanEqual(0), float(1), select(abs(tFrag.sub(tEnter)).lessThan(abs(tFrag.sub(tExit))), float(1), float(0)));
    keep.lessThan(0.5).discard();
    const dxz2 = dot(d.xz, d.xz);
    const tStar = clamp(dot(o.xz, d.xz).negate().div(max(dxz2, 1e-8)), tNear, max(tExit, tNear));
    const q = o.add(d.mul(tStar));
    const s = clamp(q.y, 0, uWS.y);
    const sig = uWSig.mul(s.mul(uWSpread).add(1));
    const b2 = dot(q.xz, q.xz);
    // Path through a Gaussian column of width sig, crossed at a slant (at most the box's own depth).
    const path = min(sig.mul(1.7725).div(max(sqrt(dxz2), 1e-3)), max(tExit.sub(tNear), 0));
    // Turbulent, streaky: filaments round the axis and eddies running downstream (in units of the local width).
    const phi = atan(q.z, q.x);
    const sw = s.div(uWSig);
    const streak = sin(phi.mul(5).add(sw.mul(0.9)).add(sin(sw.mul(0.37).sub(uTime.mul(1.3))).mul(2))).mul(0.5).add(0.5)
      .mul(sin(sw.mul(1.7).sub(uTime.mul(6)).add(phi.mul(3))).mul(0.25).add(0.75));
    const dens = exp(s.div(uWLen).negate()).mul(exp(b2.div(sig.mul(sig)).negate())).div(sig).mul(smoothstep(0, uWNear, s))
      .mul(streak.mul(0.8).add(0.2));
    const cc = mix(vec3(uLo), vec3(uHi), uHeatMix.mul(0.5));
    wakeMat.colorNode = vec4(cc.mul(dens).mul(path).mul(uWLevel).mul(keep), 1);
  }
  const wakeGeo = new THREE.BoxGeometry(2, 1, 2);
  wakeGeo.translate(0, 0.5, 0);
  const wake = new THREE.Mesh(wakeGeo, wakeMat);
  wake.name = 'reentry-wake';
  wake.frustumCulled = false;
  wake.renderOrder = 4;
  group.add(wake);
  wake.onBeforeRender = (_r, _s, cam) => {
    _v.setFromMatrixPosition(cam.matrixWorld);
    wake.worldToLocal(_v);
    uWCam.value.set(_v.x * wake.scale.x, _v.y * wake.scale.y, _v.z * wake.scale.z);
  };

  // ---------------------------------------------------------------- far glint
  const uSparkSize = uniform(1), uSpark = uniform(0);
  const sparkMat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  {
    const q = uv().sub(0.5).mul(2);
    const r = length(q);
    const glow = exp(r.mul(r).mul(-14)).add(exp(r.mul(-5)).mul(0.12)).mul(float(1).sub(smoothstep(0.75, 1, r)));
    const spikes = exp(abs(q.x).mul(-60)).add(exp(abs(q.y).mul(-60))).mul(exp(r.mul(-3))).mul(0.25);
    sparkMat.colorNode = vec4(mix(vec3(uLo), vec3(uHi), 0.5).mul(glow.add(spikes)).mul(uSpark), 1);
    sparkMat.scaleNode = vec2(uSparkSize, uSparkSize);
  }
  const spark = new THREE.Sprite(sparkMat);
  spark.name = 'reentry-spark';
  spark.frustumCulled = false;
  spark.renderOrder = 6;
  group.add(spark);

  // ---------------------------------------------------------------- each frame
  const basis = new THREE.Matrix4(), ax = new THREE.Vector3(), bx = new THREE.Vector3(), vtx = new THREE.Vector3();
  const camW = new THREE.Vector3(), here = new THREE.Vector3();
  /** The last frame's figures, for the console. */
  const last = { skin: 0, sheath: 0, standoff: 0, wake: 0, T0: 0, px: 0 };

  function zeroHull() {
    for (const f of FACE_LIST) uE[f].value.set(0, 0, 0);
  }

  function update(input: ReentryInput | null, camera: THREE.PerspectiveCamera) {
    const on = reentryFx.on && !!input;
    if (!on || !input) {
      group.visible = false;
      zeroHull();
      uChar.value.set(0, 0, 0, 0);
      last.skin = last.sheath = last.wake = 0;
      return;
    }
    fitScale();
    group.updateWorldMatrix(true, false);
    // Her axes in the world, for the hull shader.
    uTailW.value.set(-1, 0, 0).transformDirection(group.matrixWorld);
    uBellyW.value.set(0, 0, -1).transformDirection(group.matrixWorld);
    const u = ax.set(input.u[0], input.u[1], input.u[2]);
    if (u.lengthSq() < 1e-12) u.set(-1, 0, 0);
    u.normalize();
    uFlowW.value.copy(u).transformDirection(group.matrixWorld);
    uAftW.value.set(shape.x0, shape.cy, shape.cz).applyMatrix4(group.matrixWorld);
    uLen.value = Math.max(1, shape.x1 - shape.x0);

    // Hot skin.
    let skinMax = 0;
    for (const f of FACE_LIST) {
      const e = reentryFx.skin ? skinEmission(input.skinT[f]) : [0, 0, 0];
      uE[f].value.set(e[0], e[1], e[2]);
      skinMax = Math.max(skinMax, e[0]);
    }
    uChar.value.set(input.char.tail, input.char.nose, input.char.belly, input.char.side);
    last.skin = skinMax;

    // The shock layer: brightness from the hottest face's heat rate and the gas behind the shock.
    const heat = Math.max(input.heat.tail, input.heat.nose, input.heat.belly, input.heat.side);
    const T0 = stagnationTemp(input.T, input.V, input.gamma, input.molar);
    const level = sheathLevel(heat, T0) * reentryFx.gain;
    const look = gasLook(input.airId, input.gas);
    const lo = col(look.lo), hi = col(look.hi);
    uLo.value.copy(lo);
    uHi.value.copy(hi);
    uHeatMix.value = sheathHeat(heat);
    uLevel.value = level;
    last.sheath = level;
    last.T0 = T0;
    group.visible = true;
    const sheathOn = reentryFx.sheath && level > 1e-3;
    bow.visible = halo.visible = sheathOn;

    // Her outline across the flow.
    const hx = (shape.x1 - shape.x0) / 2, r = shape.r;
    const C = here.set((shape.x0 + shape.x1) / 2, shape.cy, shape.cz);
    const ux = u.x, sinA = Math.sqrt(Math.max(0, 1 - ux * ux));
    const h = Math.abs(ux) * hx + r * sinA;
    bx.copy(X).addScaledVector(u, -ux);
    if (bx.lengthSq() < 1e-6) bx.copy(Z).addScaledVector(u, -u.z);
    bx.normalize();
    const D = standoff(Math.max(0.5, input.rn), input.mach, input.gamma);
    last.standoff = D;
    // The shell, in her axes (the bow mesh sits at the group's origin, unrotated).
    buildShell([u.x, u.y, u.z], D);
    const sh = shell!;
    const Wm = sh.W;
    vtx.set(sh.apex[0], sh.apex[1], sh.apex[2]);
    // The halo: a little further out and wider (about the silhouette's centre), faint, to soften the layer's edge.
    halo.scale.setScalar(1.06);
    halo.position.set(sh.centre[0], sh.centre[1], sh.centre[2]).multiplyScalar(1 - 1.06).addScaledVector(u, 0.6 * D);
    // The wake: from her trailing end (the body shields the flow alongside her), downstream (-u); narrower
    // than her at first, widening slowly, faint and streaky.
    const lam = wakeLength(heat) * Math.min(1, reentryFx.gain);
    last.wake = lam;
    const wakeOn = reentryFx.wake && lam > 1 && level > 1e-3;
    wake.visible = wakeOn;
    if (wakeOn) {
      const L = 4 * lam + 2 * Wm;
      const sig0 = 0.3 * Wm, spread = 3 / Math.max(L, 1);
      const HW = 3 * sig0 * (1 + spread * L);
      wake.quaternion.setFromRotationMatrix(basis.makeBasis(bx, _w.copy(u).negate(), _v.crossVectors(bx, _w).normalize()));
      // Behind the middle of her silhouette, from her downstream end.
      _v.set(sh.centre[0], sh.centre[1], sh.centre[2]);
      wake.position.copy(_v).addScaledVector(u, C.dot(u) - h - _v.dot(u));
      wake.scale.set(HW, L, HW);
      uWS.value.set(HW, L, HW);
      uWSig.value = sig0;
      uWSpread.value = spread;
      uWLen.value = lam;
      uWNear.value = 0.5 * Wm;
      uWLevel.value = 0.025 * level;
      uTime.value = (performance.now() / 1000) % 1000;
    }

    // Far off: a glint at the shock's nose, at least a few pixels across.
    spark.position.copy(vtx);
    group.updateWorldMatrix(false, true);
    _v.setFromMatrixPosition(spark.matrixWorld);
    camW.setFromMatrixPosition(camera.matrixWorld);
    const dist = Math.max(1e-3, _v.distanceTo(camW));
    const pxAngle = (2 * Math.tan((camera.fov * Math.PI) / 360)) / screenH();
    const px = (2 * Wm) / dist / pxAngle;
    last.px = px;
    const far = 1 - THREE.MathUtils.smoothstep(px, 15, 120);
    spark.visible = reentryFx.spark && sheathOn && far > 1e-3;
    uSparkSize.value = apparentSize(3 * Wm, dist, 3, pxAngle);
    uSpark.value = Math.min(6, 2.5 * level) * far;
  }

  return { group, patchModel, setModel, update, shape, last };
}

export type Reentry = ReturnType<typeof createReentry>;
