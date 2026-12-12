// Drive exhaust: a hot, fast, thin plasma jet in vacuum, drawn as a ray-marched
// glow inside a box that encloses it, so it has no hard edge and looks right
// from any side: a bright compact core at the nozzle with a few shock-diamond
// knots, and a long faint widening plume that is nearly invisible side-on at
// a distance but glows when seen end-on (the path through it is long).
// Additive, HDR (so the bloom in fx.ts picks out the core), flickering a
// little with time, and following a smoothly spooled throttle.
//
// Far off, when the jet itself is under a few pixels, a glint sprite keeps a
// burning drive visible at a fixed minimum size on screen; it also flares when
// looking straight up the nozzle. Near the ground the jet is cut off at the
// surface (setGround), a light is cast on the ground (and, in space, on the
// ship's own stern), and a dust sheet is kicked up when low.
//
// One module serves the Packet, lander and tug (found by the 'plume' mesh their
// models already carry, which it hides and replaces) and the carriers (found by
// their 'drive' group). See EXHAUST for the looks.
import * as THREE from 'three/webgpu';
import {
  Fn, Loop, atan, cos, dot, exp, float, length, max, min, normalize, positionLocal, pow, select, sin,
  smoothstep, uniform, uv, vec2, vec3, vec4, abs,
} from 'three/tsl';
import { apparentSize, plumeShape, spool } from './fxmath';

export interface ExhaustLook {
  /** Colour of the hot core and shock knots. */
  core: number;
  /** Colour of the sheath and outer plume. */
  edge: number;
  /** Overall HDR brightness (1: core about 6x a sunlit white hull). */
  brightness: number;
  /** Outer plume e-folding length at full throttle, nozzle radii. */
  tail: number;
  /** Core e-folding length at full throttle, nozzle radii. */
  coreLen: number;
  /** Growth of the outer plume's radius per nozzle radius travelled. */
  spread: number;
  /** Shock-diamond strength (0: none) and spacing, nozzle radii. */
  diamonds: number;
  gap: number;
  /** Faintness of the outer plume relative to the core. */
  tailGain: number;
  /** Jet radius as a fraction of the model's old plume radius at the nozzle end (or its widest, if that end is a point). */
  radiusScale: number;
  /** The far glint: minimum size on screen, px, and HDR brightness. */
  sparkPx: number;
  sparkGain: number;
  /** Spool time constants, s. */
  up: number;
  down: number;
  /** Lux at one nozzle radius from the exhaust light at full throttle (0: no light). */
  light: number;
}

export const EXHAUST: Record<'packet' | 'lander' | 'tug' | 'carrier', ExhaustLook> = {
  // 1 g torch: very hot, blue-white core, violet edges, long faint plume.
  packet: {
    core: 0xdfe8ff, edge: 0x6a5cff, brightness: 1, tail: 36, coreLen: 2.4, spread: 0.05, diamonds: 0.8, gap: 1.8,
    tailGain: 1, radiusScale: 1, sparkPx: 3, sparkGain: 14, up: 0.35, down: 0.5, light: 6,
  },
  // Surface shuttle: smaller, a little cooler.
  lander: {
    core: 0xe6ecff, edge: 0x7b78ff, brightness: 0.8, tail: 16, coreLen: 2, spread: 0.08, diamonds: 0.7, gap: 1.6,
    tailGain: 1, radiusScale: 0.8, sparkPx: 2.5, sparkGain: 8, up: 0.25, down: 0.35, light: 4,
  },
  // Water-fed tug: a cooler, whiter, wider steam plume with weak knots.
  tug: {
    core: 0xfff8f0, edge: 0xb8c4d8, brightness: 0.55, tail: 14, coreLen: 1.6, spread: 0.12, diamonds: 0.25, gap: 1.4,
    tailGain: 1.6, radiusScale: 0.8, sparkPx: 2.5, sparkGain: 6, up: 0.3, down: 0.5, light: 3,
  },
  // The interstellar carriers: enormous, and to be seen from very far away.
  carrier: {
    core: 0xe8eeff, edge: 0x5a6cff, brightness: 1.2, tail: 30, coreLen: 4, spread: 0.04, diamonds: 0.6, gap: 2.6,
    tailGain: 1, radiusScale: 2.5, sparkPx: 7, sparkGain: 40, up: 2, down: 3, light: 0,
  },
};

/** Effect switches shared by every exhaust (fx.ts exposes them on window.space.fx). */
export const plumeFx = {
  /** The ray-marched jet. Off: only the glint. */
  volume: true,
  /** Ray-march steps (8..32): fewer is cheaper and more banded. Takes effect on the next exhaust rebuild (setSteps). */
  steps: 20,
  /** The far/end-on glint. */
  spark: true,
  /** The light cast by the exhaust. */
  light: true,
  /** The dust sheet near the ground. */
  dust: true,
};

export interface Exhaust {
  /** The group carrying the jet, at the nozzle exit, +Y along the exhaust. */
  readonly object: THREE.Group;
  /** Spooled throttle, 0..1. */
  readonly level: number;
  /** Nozzle radius and plume length at full throttle, metres. */
  readonly radius: number;
  /**
   * Advance by dt seconds towards throttle 0..1 and get ready to draw for this
   * camera. Call once a frame after the model has been placed.
   */
  update(dt: number, throttle: number, camera: THREE.PerspectiveCamera): void;
  /**
   * The ground below, for cutting off the jet, lighting the ground and raising
   * dust: a plane through `point` (world, metres, as the scene is placed this
   * frame) facing `up`, or null when there is no ground near. Optionally the
   * dust colour. Stays as set until changed.
   */
  setGround(up: THREE.Vector3 | null, point?: THREE.Vector3, dust?: THREE.ColorRepresentation): void;
  /** Rebuild the shaders (after changing plumeFx.steps). */
  rebuild(): void;
}

interface Anchor {
  host: THREE.Object3D;
  /** In host coordinates. */
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  radius: number;
}

const _m = new THREE.Matrix4(), _inv = new THREE.Matrix4();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _s = new THREE.Vector3();

/**
 * Where the model's own placeholder exhaust (a cone or cylinder mesh named
 * `name`, or the first such mesh in a group of that name) sits: its end nearer
 * the model's origin is the nozzle, and it points away from there.
 */
export function findAnchor(root: THREE.Object3D, name: string): (Anchor & { old: THREE.Object3D }) | null {
  const named = root.getObjectByName(name);
  if (!named || !named.parent) return null;
  let mesh: THREE.Mesh | null = null;
  named.traverse((o) => {
    if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh;
  });
  if (!mesh) return null;
  const m = mesh as THREE.Mesh;
  const p = (m.geometry as THREE.CylinderGeometry).parameters as Partial<{ radius: number; radiusTop: number; radiusBottom: number; height: number }> | undefined;
  if (!p || !(p.height! > 0)) return null;
  const host = named.parent;
  root.updateWorldMatrix(true, true);
  _inv.copy(host.matrixWorld).invert();
  _m.multiplyMatrices(_inv, m.matrixWorld); // mesh -> host
  const top = _a.set(0, p.height! / 2, 0).applyMatrix4(_m);
  const bottom = _b.set(0, -p.height! / 2, 0).applyMatrix4(_m);
  const origin = _c.setFromMatrixPosition(root.matrixWorld).applyMatrix4(_inv);
  const rTop = p.radiusTop ?? 0, rBottom = p.radiusBottom ?? p.radius ?? 0;
  _s.setFromMatrixScale(_m);
  const scale = (_s.x + _s.y + _s.z) / 3;
  const topNearer = top.distanceTo(origin) < bottom.distanceTo(origin);
  const nozzle = (topNearer ? top : bottom).clone(), far = (topNearer ? bottom : top).clone();
  const rNozzle = (topNearer ? rTop : rBottom) * scale;
  const rWide = Math.max(rTop, rBottom) * scale;
  // A cone with its point at the nozzle stands for spreading gas: use a part of its width.
  const radius = rNozzle > 0.02 * rWide ? rNozzle : 0.5 * rWide;
  return { host, pos: nozzle, dir: far.sub(nozzle).normalize(), radius, old: named };
}

/** Build an exhaust at an anchor (in the host's units). */
export function createExhaust(anchor: Anchor, look: ExhaustLook): Exhaust {
  const group = new THREE.Group();
  group.name = 'exhaust';
  group.position.copy(anchor.pos);
  group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), anchor.dir);
  anchor.host.add(group);
  const R = anchor.radius * look.radiusScale;

  // ---- the jet: a box in nozzle radii, from the exit plane out along +Y ----
  const LB = 2.5 * look.tail; // box length, R
  const HB = 2.6 * (1 + look.spread * LB); // box half-width, R
  const geo = new THREE.BoxGeometry(2 * HB, LB, 2 * HB);
  geo.translate(0, LB / 2 + 0.02, 0);
  const uCam = uniform(new THREE.Vector3());
  const uLevel = uniform(0);
  const uCoreLen = uniform(look.coreLen);
  const uTail = uniform(look.tail);
  const uTime = uniform(0);
  const uGround = uniform(new THREE.Vector4(0, 1, 0, -1e9));
  const uCore = colourUniform(look.core);
  const uEdge = colourUniform(look.edge);
  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
  const jet = new THREE.Mesh(geo, material);
  jet.name = 'exhaust-jet';
  jet.scale.setScalar(R);
  jet.frustumCulled = false;
  jet.renderOrder = 5;
  group.add(jet);

  const bmin = vec3(-HB, 0.02, -HB), bmax = vec3(HB, LB + 0.02, HB);
  const TWO_PI = 2 * Math.PI;
  function buildJet() {
    const steps = Math.round(Math.min(32, Math.max(6, plumeFx.steps)));
    material.colorNode = Fn(() => {
      const o = vec3(uCam);
      const toFrag = positionLocal.sub(o);
      const tFrag = length(toFrag);
      const d = normalize(toFrag).toVar();
      // Ray against the box (slabs); a tiny bias keeps axis-parallel rays finite.
      const inv = vec3(1).div(d.add(vec3(1e-5, 1.3e-5, 1.1e-5)));
      const t0 = bmin.sub(o).mul(inv), t1 = bmax.sub(o).mul(inv);
      const tlo = min(t0, t1), thi = max(t0, t1);
      const tEnter = max(max(tlo.x, tlo.y), tlo.z).toVar();
      const tExit = min(min(thi.x, thi.y), thi.z).toVar();
      const tNear = max(tEnter, 0).toVar();
      // Both faces of the box are drawn; integrate once per pixel: from the entry face when
      // outside, or from the far face when the eye is inside the box.
      const keep = select(tEnter.lessThanEqual(0), float(1), select(abs(tFrag.sub(tEnter)).lessThan(abs(tFrag.sub(tExit))), float(1), float(0)));
      keep.lessThan(0.5).discard(); // the other face: skip the march
      const ds = max(tExit.sub(tNear), 0).div(steps).toVar();
      const acc = vec3(0).toVar();
      Loop(steps, ({ i }) => {
        const t = tNear.add(float(i).add(0.5).mul(ds));
        const p = o.add(d.mul(t));
        const s = max(p.y, 0);
        const r2 = dot(p.xz, p.xz);
        const w = s.mul(look.spread).add(1);
        const w2 = w.mul(w);
        // Turbulence: brightness ripples running down the jet.
        const flick = sin(uTime.mul(47).sub(s.mul(1.3))).mul(sin(uTime.mul(29.3).add(s.mul(0.71)))).mul(0.12).add(1);
        const coreFall = exp(s.negate().div(uCoreLen));
        const core = coreFall.mul(exp(r2.negate().div(w2.mul(0.3)))).mul(6);
        const knots = pow(cos(s.mul(TWO_PI / look.gap).div(uCoreLen.div(look.coreLen))).mul(0.5).add(0.5), 6)
          .mul(exp(s.negate().div(uCoreLen.mul(1.0)))) // gone within a few nozzle widths: seen in the browser, a slower fade striped the whole tail
          .mul(exp(r2.negate().div(w2.mul(0.12))))
          .mul(4 * look.diamonds);
        const sheath = pow(coreFall, 0.5).mul(exp(r2.negate().div(w2.mul(0.9)))).mul(0.5);
        const tail = exp(s.negate().div(uTail)).mul(exp(r2.negate().div(w2))).div(w2)
          .mul(float(1).sub(smoothstep(0.55 * LB, LB, s)))
          .mul(0.22 * look.tailGain);
        const above = smoothstep(0, 0.4, dot(p, uGround.xyz).sub(uGround.w));
        const hot = core.add(knots);
        acc.addAssign(uCore.mul(hot).add(uEdge.mul(sheath.add(tail))).mul(flick.mul(above)));
      });
      return vec4(acc.mul(ds).mul(uLevel).mul(keep).mul(look.brightness), 1);
    })();
    material.needsUpdate = true;
  }
  buildJet();
  const camLocal = new THREE.Vector3();
  jet.onBeforeRender = (_r, _s2, cam) => {
    camLocal.setFromMatrixPosition(cam.matrixWorld);
    jet.worldToLocal(camLocal);
    uCam.value.copy(camLocal);
  };

  // ---- the glint ----
  const uSparkSize = uniform(1);
  const uSpark = uniform(0);
  const sparkMat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  {
    const q = uv().sub(0.5).mul(2);
    const r = length(q);
    const glow = exp(r.mul(r).mul(-14)).add(exp(r.mul(-5)).mul(0.12)).mul(float(1).sub(smoothstep(0.75, 1, r)));
    // A faint cross of diffraction spikes reads as "very bright point".
    const spikes = exp(abs(q.x).mul(-60)).add(exp(abs(q.y).mul(-60))).mul(exp(r.mul(-3))).mul(0.25);
    sparkMat.colorNode = vec4(uCore.mul(glow.add(spikes)).mul(uSpark), 1);
    sparkMat.scaleNode = vec2(uSparkSize, uSparkSize);
  }
  const spark = new THREE.Sprite(sparkMat);
  spark.name = 'exhaust-spark';
  spark.frustumCulled = false;
  spark.renderOrder = 6;
  spark.position.set(0, 0.4 * R, 0);
  group.add(spark);
  const sparkWorld = new THREE.Vector3(), camWorld = new THREE.Vector3(), axisWorld = new THREE.Vector3();
  let sparkBase = 0, sparkFar = 0; // set in update, per frame
  let worldScale = 1;
  spark.onBeforeRender = (_r, _s2, cam) => {
    const c = cam as THREE.PerspectiveCamera;
    sparkWorld.setFromMatrixPosition(spark.matrixWorld);
    camWorld.setFromMatrixPosition(c.matrixWorld);
    const dist = sparkWorld.distanceTo(camWorld);
    const pxAngle = (2 * Math.tan(((c.fov ?? 50) * Math.PI) / 360)) / screenH();
    const size = apparentSize(3 * R * worldScale, dist, look.sparkPx, pxAngle);
    uSparkSize.value = size / Math.max(1e-9, worldScale);
    // End-on: looking up the jet into the nozzle.
    axisWorld.set(0, 1, 0).transformDirection(group.matrixWorld);
    const endOn = Math.max(0, axisWorld.dot(camWorld.sub(sparkWorld).normalize()));
    uSpark.value = sparkBase * (sparkFar + 0.5 * Math.pow(endOn, 6));
  };

  // ---- the light it casts ----
  const light = new THREE.PointLight(new THREE.Color(look.core).lerp(new THREE.Color(look.edge), 0.35), 0, 0, 2);
  light.name = 'exhaust-light';
  // On the host, not the jet's group: a light that comes and goes with a hidden parent would
  // change the scene's light list and make every lit material recompile. This one stays, dimmed.
  if (look.light > 0) anchor.host.add(light);

  // ---- dust raised from the ground ----
  const uDust = uniform(0);
  const uDustCol = colourUniform(0x9a8a76);
  const dustMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
  {
    const q = uv().sub(0.5).mul(2);
    const r = length(q);
    const a = atan(q.y, q.x);
    const ring = smoothstep(0.08, 0.4, r).mul(float(1).sub(smoothstep(0.55, 1, r)));
    const streak = sin(a.mul(23).add(r.mul(9)).sub(uTime.mul(5))).mul(sin(a.mul(11).sub(uTime.mul(2.3)))).mul(0.35).add(0.65);
    dustMat.colorNode = vec4(uDustCol, 1);
    dustMat.opacityNode = ring.mul(streak).mul(uDust);
  }
  const dust = new THREE.Mesh(new THREE.CircleGeometry(1, 48), dustMat);
  dust.name = 'exhaust-dust';
  dust.visible = false;
  dust.renderOrder = 4;
  group.add(dust);

  let level = 0;
  let groundUp: THREE.Vector3 | null = null;
  const groundAt = new THREE.Vector3();
  const nL = new THREE.Vector3(), pL = new THREE.Vector3(), cw = new THREE.Vector3(), nozzleW = new THREE.Vector3();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const t0 = performance.now() / 1000;

  function update(dt: number, throttle: number, camera: THREE.PerspectiveCamera) {
    level = spool(level, Math.min(1, Math.max(0, throttle || 0)), dt, look.up, look.down);
    const on = level > 0.003;
    group.visible = on;
    light.intensity = 0;
    if (!on) {
      level = level > 0.003 ? level : 0;
      return;
    }
    group.updateWorldMatrix(true, false);
    _s.setFromMatrixScale(group.matrixWorld);
    worldScale = (_s.x + _s.y + _s.z) / 3;
    const shape = plumeShape(level, look.tail);
    uLevel.value = shape.intensity;
    uCoreLen.value = look.coreLen * shape.core;
    uTail.value = shape.tail;
    uTime.value = performance.now() / 1000 - t0;

    // How big the jet looks from the main camera.
    nozzleW.setFromMatrixPosition(group.matrixWorld);
    cw.setFromMatrixPosition(camera.matrixWorld);
    const dist = Math.max(1e-3, nozzleW.distanceTo(cw));
    const pxAngle = (2 * Math.tan((camera.fov * Math.PI) / 360)) / screenH();
    const lenPx = (shape.tail * 1.5 * R * worldScale) / dist / pxAngle;
    jet.visible = plumeFx.volume && lenPx > 1.5;
    sparkFar = 1 - smoothstep01(15, 120, lenPx);
    sparkBase = look.sparkGain * shape.intensity;
    spark.visible = plumeFx.spark && sparkBase * (sparkFar + 0.5) > 1e-3;

    // Ground: the plane in the jet's own frame (nozzle radii).
    let tGround = Infinity;
    if (groundUp) {
      jet.updateWorldMatrix(false, false);
      _inv.copy(jet.matrixWorld).invert();
      nL.copy(groundUp).transformDirection(_inv);
      pL.copy(groundAt).applyMatrix4(_inv);
      const c = nL.dot(pL);
      uGround.value.set(nL.x, nL.y, nL.z, c);
      if (nL.y < -0.05) tGround = c / nL.y; // distance from the nozzle to the ground along the jet, R
    } else uGround.value.set(0, 1, 0, -1e9);
    const near = Number.isFinite(tGround) && tGround > 0 && tGround < 3 * look.tail;

    if (look.light > 0 && plumeFx.light) {
      const y = near && tGround < 40 ? Math.max(1.2, tGround - 1) : 1.5;
      light.position.copy(anchor.pos).addScaledVector(anchor.dir, y * R);
      const rw = R * worldScale;
      const fade = near ? Math.exp(-Math.max(0, tGround - 2) / 30) : 1;
      light.intensity = look.light * shape.intensity * rw * rw * (near ? Math.max(0.35, fade) : 0.35);
      light.distance = 80 * rw;
    }

    const dustOn = plumeFx.dust && near && tGround < 30 && !!groundUp;
    dust.visible = dustOn;
    if (dustOn) {
      const amount = shape.intensity * (1 - smoothstep01(8, 30, tGround));
      uDust.value = Math.min(0.85, amount * 0.9);
      const size = (5 + 0.6 * tGround) * R;
      dust.scale.setScalar(size);
      dust.position.set(0, (tGround - 0.15) * R, 0);
      dust.quaternion.setFromUnitVectors(zAxis, nL); // in group axes, which are the jet's (unscaled) axes
    }
  }

  return {
    object: group,
    get level() {
      return level;
    },
    radius: R,
    update,
    setGround(up, point, colour) {
      if (!up || !point) {
        groundUp = null;
        return;
      }
      groundUp = (groundUp ?? new THREE.Vector3()).copy(up).normalize();
      groundAt.copy(point);
      if (colour !== undefined) {
        const c = new THREE.Color(colour);
        uDustCol.value.set(c.r, c.g, c.b);
      }
    },
    rebuild: buildJet,
  };
}

/** A colour as a vec3 uniform (linear working space). */
export function colourUniform(c: THREE.ColorRepresentation) {
  const k = new THREE.Color(c);
  return uniform(new THREE.Vector3(k.r, k.g, k.b));
}

/** Screen height in CSS px (a guess outside a browser). */
function screenH(): number {
  return Math.max(1, (globalThis as { innerHeight?: number }).innerHeight ?? 1080);
}

function smoothstep01(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * Replace a model's placeholder plume (a mesh named 'plume', or the carrier's
 * 'drive' group) with a proper exhaust, hiding the old one for good. Falls back
 * to an exhaust at the model's origin pointing aft (-X) if none is found.
 */
export function attachExhaust(root: THREE.Object3D, kind: keyof typeof EXHAUST, name = kind === 'carrier' ? 'drive' : 'plume'): Exhaust {
  const found = findAnchor(root, name);
  let anchor: Anchor;
  if (found) {
    found.old.visible = false;
    found.old.layers.disableAll(); // stays hidden even if something turns it back on
    anchor = found;
  } else {
    // No placeholder: put it at the stern (the model's -X end), a tenth of the beam wide.
    console.warn(`exhaust: no '${name}' found on the model; placing it at the stern`);
    root.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(root);
    const inv = root.matrixWorld.clone().invert();
    const lo = box.min.clone().applyMatrix4(inv), hi = box.max.clone().applyMatrix4(inv);
    const ok = Number.isFinite(lo.x) && Number.isFinite(hi.x);
    anchor = {
      host: root,
      pos: new THREE.Vector3(ok ? Math.min(lo.x, hi.x) : 0, 0, 0),
      dir: new THREE.Vector3(-1, 0, 0),
      radius: ok ? Math.max(0.5, 0.1 * Math.abs(hi.y - lo.y)) : 3,
    };
  }
  const ex = createExhaust(anchor, EXHAUST[kind]);
  exhausts.add(ex);
  return ex;
}

/** Every exhaust made, for rebuilds after a quality change. */
export const exhausts = new Set<Exhaust>();

const carrierDrives = new WeakMap<THREE.Object3D, Exhaust>();
/** The exhaust of a carrier's model, made the first time it is asked for. */
export function carrierDrive(model: THREE.Object3D): Exhaust {
  let ex = carrierDrives.get(model);
  if (!ex) {
    ex = attachExhaust(model, 'carrier');
    carrierDrives.set(model, ex);
  }
  return ex;
}
