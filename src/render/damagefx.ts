// Pieces off, sparks, venting and station scrapes, drawn (docs/damage-visuals.md
// D2 and D3; the physics is sim/debris.ts).
//
// Everything is a fixed pool made once, instanced, one draw a kind: radiator
// panels cut away, shards in six generic shapes (bent plate, beam stub, tube,
// frame corner, tank segment, cable bundle), sparks and paint flakes (point
// sprites), venting jets (flared cones, as the thruster puffs are) and the
// scrapes and dents a ship leaves on a station's hub (decals). No lights:
// hot things glow through the emissive and bloom picks them up. A kind with
// nothing to draw is hidden (nothing drawn when idle).
//
// Pieces are positions as functions of game time (sim/debris.ts pieceAt),
// relative to an anchor the caller gives with them (the ship's coasting path
// at the blow: render here is only "where is it now"), so warp neither piles
// them up nor skips them. Instance buffers are our own and rewritten each
// frame something is alive: never passed to render/release.ts.
import * as THREE from 'three/webgpu';
import {
  abs, atan, attribute, cos, dot, exp, float, instancedBufferAttribute, max as tmax, mix, mx_noise_float, normalMap, normalView, positionGeometry, positionViewDirection, pow, smoothstep, sqrt, step, texture, uniform, uv, vec2, vec3 as tvec3, vec4,
} from 'three/tsl';
import { FX_CAPS, SHARD_SHAPES, pieceAt, type FxCaps, type Piece, type PieceNow, type PieceKind } from '../sim/debris';
import type { Vec3 } from '../sim/kepler';
import { skinEmission } from './reentrymath';
import { detail } from './hullkit';

/** Where a group's pieces are measured from at game time t: absolute (system frame), m. */
export type FxAnchor = (t: number, out: Vec3) => void;

interface Group { anchor: FxAnchor; pieces: Piece[]; end: number; at: Vec3 }

/** A venting jet to draw this frame: camera-relative place and direction, size and brightness. */
export interface JetDraw {
  kind: 'water' | 'air';
  /** Camera-relative, m; unit direction out. */
  at: Vec3;
  n: Vec3;
  /** Mass flow, kg/s (its size), and how much of the Sun lights it, 0..1. */
  mdot: number;
  sun: number;
  seed: number;
}

/** A scrape or dent on a station's hub (cosmetic, docs Q5): camera-relative place, its outward normal, the slide's direction. */
export interface StationMarkDraw {
  at: Vec3;
  n: Vec3;
  slide: Vec3;
  kind: 'scrape' | 'dent';
  /** Length along the slide and width, m. */
  len: number;
  wid: number;
  /** 1 fresh .. 0 mended. */
  fade: number;
  seed: number;
}

/** Each effect on or off (space.damage.fx). */
export const FX_ON = { panels: true, shards: true, sparks: true, flakes: true, vent: true, ventThrust: true, stationMarks: true, crumple: true, shake: true };
/** Drawing tunables (space.damage.fxTune). */
export const FX_LOOK = {
  /** Spark brightness (times skinEmission at its temperature, capped at sparkMax), and their width on screen at least, px. */
  sparkGain: 1.2,
  sparkPx: 2.2,
  sparkMax: 6,
  /** A spark is drawn as the streak it makes in this long, s (a camera's exposure), and at least this many px long. */
  sparkStreak: 1 / 30,
  sparkMinPx: 3,
  /** Flake brightness in full sunlight, and size on screen at least, px. */
  flakeGain: 0.5,
  flakePx: 1.4,
  /** A jet's length per sqrt(kg/s), m, and its least and most; its brightness in full sunlight. */
  jetLength: 12,
  jetMin: 3,
  jetMax: 50,
  jetGain: 1.3,
  /** An air jet's brightness against a water one's (the frost of the deck's moisture freezing out). */
  airGain: 1,
  /** Cone half-angles: water flashes to a wide cone (docs 4.3: about 60 deg across), air a thin jet. */
  waterHalf: 0.52,
  airHalf: 0.2,
  /** Hot glow of shards and panels' cut edges (times skinEmission). */
  glowGain: 1,
};

// ------------------------------------------------------------------ geometry

/** Concatenate non-indexed copies of geometries (position, normal, uv). */
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uvs: number[] = [];
  for (const p of parts) {
    const g = p.index ? p.toNonIndexed() : p;
    g.computeVertexNormals();
    pos.push(...(g.attributes.position.array as Float32Array));
    nor.push(...(g.attributes.normal.array as Float32Array));
    const u = g.attributes.uv?.array as Float32Array | undefined;
    if (u) uvs.push(...u); else for (let i = 0; i < g.attributes.position.count; i++) uvs.push(0, 0);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.computeBoundingSphere();
  return out;
}

/** The six generic shard shapes, about a unit across along X (scaled per piece by its size). */
function shardGeometry(shape: (typeof SHARD_SHAPES)[number]): THREE.BufferGeometry {
  switch (shape) {
    case 'plate': {
      // A torn, bent plate: a ragged outline, bent across.
      const g = new THREE.PlaneGeometry(1, 1, 6, 4);
      const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i);
        const edge = Math.abs(x) > 0.49 || Math.abs(y) > 0.49;
        const j = edge ? 0.12 * Math.sin(17 * x + 31 * y) : 0;
        p.setXYZ(i, x * (1 - j), y * (1 + j), 0.35 * x * x - 0.15 * y * y + 0.2 * x * y);
      }
      return merge([g]);
    }
    case 'beam': {
      // A stub of I-section frame, one end torn (sheared at an angle).
      const web = new THREE.BoxGeometry(1, 0.06, 0.3), f1 = new THREE.BoxGeometry(1, 0.25, 0.04), f2 = new THREE.BoxGeometry(0.8, 0.25, 0.04);
      f1.translate(0, 0, 0.15); f2.translate(-0.1, 0, -0.15);
      return merge([web, f1, f2]);
    }
    case 'tube': {
      const g = new THREE.CylinderGeometry(0.07, 0.07, 1, 8, 3, true);
      g.rotateZ(Math.PI / 2);
      const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + 0.12 * p.getX(i) * p.getX(i)); // bent
      return merge([g]);
    }
    case 'corner': {
      // A frame corner: two members and a gusset.
      const a = new THREE.BoxGeometry(1, 0.12, 0.12), b = new THREE.BoxGeometry(0.12, 0.7, 0.12), c = new THREE.BoxGeometry(0.3, 0.3, 0.03);
      a.translate(0, -0.29, 0); b.translate(-0.44, 0.06, 0); c.translate(-0.3, -0.15, 0);
      return merge([a, b, c]);
    }
    case 'tank': {
      // A curved piece of tank shell.
      const g = new THREE.CylinderGeometry(0.9, 0.9, 0.8, 10, 2, true, 0, 1.1);
      g.translate(0, 0, -0.9);
      g.rotateZ(Math.PI / 2);
      return merge([g]);
    }
    default: {
      // A cable bundle: three thin tubes, splayed.
      const out: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 3; k++) {
        const g = new THREE.CylinderGeometry(0.025, 0.025, 1, 5, 1, true);
        g.rotateZ(Math.PI / 2 + (k - 1) * 0.15);
        g.translate(0, (k - 1) * 0.05, (k - 1) * 0.03);
        out.push(g);
      }
      return merge(out);
    }
  }
}

// ------------------------------------------------------------------ the pools

/** Paint, bare metal, dark machinery (Piece.tone for shards). */
const TONES: [number, number, number][] = [[0.78, 0.78, 0.76], [0.55, 0.56, 0.58], [0.16, 0.16, 0.17]];
/** A loose radiator panel: the hull kit's radiator paint (ships/packet.ts 0x2a2c2f), linear. */
const PANEL_TONE = (() => { const c = new THREE.Color(0x2a2c2f); return [c.r, c.g, c.b]; })();

export function createDamageFx(scene: THREE.Scene, small: boolean) {
  const caps: FxCaps = { ...(small ? FX_CAPS.phone : FX_CAPS.desktop) };
  const groups: Group[] = [];
  const tNow = uniform(0);

  // Shards and panels: lit hull-kit-like plate, glowing by temperature.
  const plating = detail('plating'), radiator = detail('radiator');
  // A panel's height over its width, per instance (its tiles up it).
  let aspect: THREE.InstancedBufferAttribute | null = null;
  function solid(n: number, geo: THREE.BufferGeometry, isPanel: boolean): { mesh: THREE.InstancedMesh; glow: THREE.InstancedBufferAttribute; tone: THREE.InstancedBufferAttribute } {
    if (isPanel) aspect = new THREE.InstancedBufferAttribute(new Float32Array(n).fill(1), 1).setUsage(THREE.DynamicDrawUsage);
    const glow = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const tone = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    const g = instancedBufferAttribute<'vec3'>(glow, 'vec3'), c = instancedBufferAttribute<'vec4'>(tone, 'vec4');
    const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
    const d = isPanel ? radiator : plating;
    // tone.w: tiles across the piece's width; a panel's tiles up it in proportion (its tubes keep their pitch).
    const tuv = isPanel ? uv().mul(vec2(c.w, c.w.mul(instancedBufferAttribute<'float'>(aspect!, 'float')))) : uv().mul(c.w);
    const mask = texture(d.mask, tuv);
    m.colorNode = vec4(c.xyz.mul(mask.r.mul(2)).mul(mix(float(1), mask.b, 0.6)), 1);
    m.roughnessNode = isPanel ? float(0.65).add(mask.g.sub(0.5).mul(0.6)) : float(0.5).add(mask.g.sub(0.5).mul(0.6));
    m.metalnessNode = isPanel ? float(0.4) : float(0.35);
    if (isPanel) m.normalNode = normalMap(texture(d.normal, tuv));
    // A panel glows only along its cut edges; a hot shard all over.
    const e = isPanel ? float(1).sub(smoothstep(0.0, 0.06, uv().x.min(uv().y).min(float(1).sub(uv().x)).min(float(1).sub(uv().y)))) : float(1);
    m.emissiveNode = g.mul(e);
    const mesh = new THREE.InstancedMesh(geo, m, n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    scene.add(mesh);
    return { mesh, glow, tone };
  }
  const perShape = Math.max(8, Math.floor(caps.shards / SHARD_SHAPES.length));
  const shardPools = SHARD_SHAPES.map((s) => solid(perShape, shardGeometry(s), false));
  const panelGeo = new THREE.BoxGeometry(1, 1, 1);
  const panelPool = solid(caps.panels, panelGeo, true);
  panelPool.mesh.name = 'damage-panels';
  shardPools.forEach((p, i) => { p.mesh.name = `damage-shards-${SHARD_SHAPES[i]}`; });

  // Sparks and flakes: point sprites, sized in pixels, additive.
  function points(n: number, rounded: boolean) {
    const pos = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const size = new THREE.InstancedBufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage);
    const col = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const m = new THREE.PointsNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: false, toneMapped: true });
    m.positionNode = instancedBufferAttribute<'vec3'>(pos, 'vec3');
    m.sizeNode = instancedBufferAttribute<'float'>(size, 'float');
    const d = uv().sub(0.5).length().mul(2);
    m.colorNode = vec4(instancedBufferAttribute<'vec3'>(col, 'vec3'), 1);
    m.opacityNode = rounded ? exp(d.mul(d).mul(-3)).mul(float(1).sub(smoothstep(0.8, 1, d))) : float(1).sub(smoothstep(0.6, 1, d));
    const s = new THREE.Sprite(m);
    s.count = 0;
    s.frustumCulled = false;
    s.visible = false;
    s.renderOrder = 6;
    scene.add(s);
    return { s, pos, size, col };
  }
  // Sparks: short streaks (where each went in an exposure's time), round-ended, brightest at the head.
  function streaks(n: number) {
    const pos = new THREE.BufferAttribute(new Float32Array(n * 12), 3).setUsage(THREE.DynamicDrawUsage);
    const col = new THREE.BufferAttribute(new Float32Array(n * 16), 4).setUsage(THREE.DynamicDrawUsage);
    const uvs = new Float32Array(n * 8), idx = new Uint16Array(n * 6);
    for (let i = 0; i < n; i++) {
      uvs.set([0, 0, 0, 1, 1, 0, 1, 1], i * 8);
      const a = i * 4;
      idx.set([a, a + 2, a + 1, a + 1, a + 2, a + 3], i * 6);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', pos);
    geo.setAttribute('sparkCol', col);
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.setDrawRange(0, 0);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e12);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    const k = attribute<'vec4'>('sparkCol', 'vec4');
    const a = uv().y.mul(2).sub(1), x = uv().x, cap = k.w;
    // Distance from the streak's line, in half-widths: round ends (the caps take `cap` of its length each).
    const dx = tmax(tmax(cap.sub(x), x.sub(float(1).sub(cap))), float(0)).div(tmax(cap, float(1e-3)));
    const d = sqrt(dx.mul(dx).add(a.mul(a)));
    const fall = exp(d.mul(d).mul(-2.5)).mul(float(1).sub(smoothstep(0.75, 1, d)));
    m.colorNode = vec4(k.xyz.mul(fall).mul(mix(float(0.25), float(1), x)), 1);
    const mesh = new THREE.Mesh(geo, m);
    mesh.name = 'damage-sparks';
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = 6;
    scene.add(mesh);
    return { mesh, pos, col };
  }
  const sparkPool = streaks(caps.sparks);
  const flakePool = points(caps.flakes, false);

  // Venting jets: flared cones (render/ships/rcs.ts's look), white where the Sun lights them, streaming.
  const jetLive = new THREE.InstancedBufferAttribute(new Float32Array(caps.jets * 2), 2).setUsage(THREE.DynamicDrawUsage);
  const jetMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  {
    const v = instancedBufferAttribute<'vec2'>(jetLive, 'vec2');
    const along = positionGeometry.y;
    const facing = pow(abs(dot(normalView, positionViewDirection)), 1.2);
    const ang = atan(positionGeometry.z, positionGeometry.x);
    // Ice and vapour streaming out: lumps moving along the cone (time in game seconds; only its pattern moves).
    const stream = mx_noise_float(tvec3(cos(ang).mul(2.5), along.mul(5).sub(tNow.mul(3)), v.y)).mul(0.45).add(0.75);
    const body = exp(along.mul(-2.2)).mul(float(1).sub(smoothstep(0.6, 1, along))).mul(smoothstep(0, 0.04, along));
    jetMat.colorNode = vec4(tvec3(0.92, 0.94, 1).mul(body).mul(stream).mul(mix(float(0.25), float(1), facing)).mul(v.x), 1);
  }
  const jetGeo = new THREE.CylinderGeometry(1, 0.06, 1, 16, 8, true);
  jetGeo.translate(0, 0.5, 0);
  const jetMesh = new THREE.InstancedMesh(jetGeo, jetMat, caps.jets);
  jetMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  jetMesh.frustumCulled = false;
  jetMesh.count = 0;
  jetMesh.visible = false;
  jetMesh.renderOrder = 5;
  scene.add(jetMesh);

  // Station scrapes and dents: lit decals just off the hub's skin.
  const markInfo = new THREE.InstancedBufferAttribute(new Float32Array(caps.stationMarks * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const markMat = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  {
    const k = instancedBufferAttribute<'vec4'>(markInfo, 'vec4'); // kind (0 scrape, 1 dent), fade, seed, aspect
    const p = uv().sub(0.5).mul(2); // -1..1: x along the slide, y across
    const nz = mx_noise_float(tvec3(p.x.mul(k.w).mul(1.5), p.y.mul(3), k.z));
    const fine = mx_noise_float(tvec3(p.x.mul(k.w).mul(0.6), p.y.mul(40), k.z.add(3)));
    // Scrape: a smudge along the slide, ragged, with bright scratches through the paint.
    const smudge = float(1).sub(smoothstep(0.55, 1, abs(p.y).add(nz.mul(0.2)))).mul(float(1).sub(smoothstep(0.6, 1, abs(p.x).add(nz.mul(0.15)))));
    const scratch = smoothstep(0.55, 0.75, fine).mul(smudge);
    // Dent: a dark, irregular dish.
    const rr = p.length().add(nz.mul(0.18));
    const dish = float(1).sub(smoothstep(0.55, 1, rr));
    const dk = step(0.5, k.x);
    const a = mix(smudge.mul(0.75).max(scratch), dish.mul(0.6), dk);
    const colour = mix(tvec3(0.06, 0.055, 0.05), tvec3(0.7, 0.7, 0.72), scratch.mul(float(1).sub(dk)));
    markMat.colorNode = vec4(colour, 1);
    markMat.opacityNode = a.mul(k.y);
    markMat.roughnessNode = mix(float(0.85), float(0.35), scratch);
    markMat.metalnessNode = scratch.mul(0.6);
  }
  const markMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), markMat, caps.stationMarks);
  markMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  markMesh.frustumCulled = false;
  markMesh.count = 0;
  markMesh.visible = false;
  scene.add(markMesh);

  // ------------------------------------------------------------ per frame
  const now: PieceNow = { pos: { x: 0, y: 0, z: 0 }, angle: 0, T: 0, fade: 1 };
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), Qa = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3(), A = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1), X = new THREE.Vector3();
  const live: Record<PieceKind, number> = { panel: 0, shard: 0, spark: 0, flake: 0 };
  let lastJets = 0, lastMarks = 0, cpuMs = 0;

  /** Drop the oldest pieces of a kind until there is room for `need` more. */
  function makeRoom(kind: PieceKind, need: number, cap: number): void {
    let have = 0;
    for (const g of groups) for (const p of g.pieces) if (p.kind === kind) have++;
    let over = have + need - cap;
    // Groups are oldest first.
    for (const g of groups) {
      if (over <= 0) break;
      g.pieces = g.pieces.filter((p) => {
        if (p.kind !== kind || over <= 0) return true;
        over--;
        return false;
      });
    }
  }

  const _h = new THREE.Vector3(), _d = new THREE.Vector3(), _sd = new THREE.Vector3(), _t = new THREE.Vector3();
  /**
   * Spark i as a streak: its head where it is now (camera-relative x, y, z), its tail where it was sparkStreak s
   * before, at least sparkMinPx long and sparkPx wide on screen (`mPerPx` m a pixel at its distance), round-ended.
   */
  function streakQuad(pool: ReturnType<typeof streaks>, i: number, p: Piece, t: number, x: number, y: number, z: number, mPerPx: number, r: number, g: number, b: number): void {
    const dt = t - p.t0, a = p.acc;
    _d.set(p.v.x + (a ? a.x * dt : 0), p.v.y + (a ? a.y * dt : 0), p.v.z + (a ? a.z * dt : 0));
    const sp = _d.length();
    _h.set(x, y, z);
    const half = Math.max(p.size.x, FX_LOOK.sparkPx * mPerPx) / 2;
    let len = Math.max(sp * Math.min(FX_LOOK.sparkStreak, dt), FX_LOOK.sparkMinPx * mPerPx - 2 * half, 0);
    // Square to the line of sight; along the flight as seen (none if it flies straight at the eye: a round dot).
    _sd.crossVectors(_d, _h);
    if (sp < 1e-9 || _sd.lengthSq() < 1e-12 * _d.lengthSq() * _h.lengthSq()) {
      _sd.set(-_h.y, _h.x, 0);
      if (_sd.lengthSq() < 1e-12) _sd.set(1, 0, 0);
      _d.crossVectors(_h, _sd);
      len = 0;
    }
    _sd.normalize().multiplyScalar(half);
    _d.normalize();
    const L = len + 2 * half, cap = half / L;
    _t.copy(_h).addScaledVector(_d, -len - half); // the tail's end
    _h.addScaledVector(_d, half); // the head's end
    const P = pool.pos.array as Float32Array, o = i * 12;
    P[o] = _t.x - _sd.x; P[o + 1] = _t.y - _sd.y; P[o + 2] = _t.z - _sd.z;
    P[o + 3] = _t.x + _sd.x; P[o + 4] = _t.y + _sd.y; P[o + 5] = _t.z + _sd.z;
    P[o + 6] = _h.x - _sd.x; P[o + 7] = _h.y - _sd.y; P[o + 8] = _h.z - _sd.z;
    P[o + 9] = _h.x + _sd.x; P[o + 10] = _h.y + _sd.y; P[o + 11] = _h.z + _sd.z;
    const C = pool.col.array as Float32Array;
    for (let v = 0, o4 = i * 16; v < 4; v++, o4 += 4) { C[o4] = r; C[o4 + 1] = g; C[o4 + 2] = b; C[o4 + 3] = cap; }
  }

  return {
    caps,
    /** Throw pieces (sim/debris.ts), measured from `anchor`. Over the caps the oldest of a kind go first. */
    spawn(anchor: FxAnchor, pieces: Piece[]): void {
      const list = pieces.filter((p) => (p.kind === 'panel' ? FX_ON.panels : p.kind === 'shard' ? FX_ON.shards : p.kind === 'spark' ? FX_ON.sparks : FX_ON.flakes));
      if (!list.length) return;
      const capOf: Record<PieceKind, number> = { panel: caps.panels, shard: perShape * SHARD_SHAPES.length, spark: caps.sparks, flake: caps.flakes };
      for (const k of ['panel', 'shard', 'spark', 'flake'] as PieceKind[]) {
        const n = list.filter((p) => p.kind === k).length;
        if (n) makeRoom(k, n, capOf[k]);
      }
      const end = Math.max(...list.map((p) => p.t0 + p.life));
      groups.push({ anchor, pieces: list.slice(0, Math.max(...Object.values(capOf))), end, at: { x: 0, y: 0, z: 0 } });
    },
    /**
     * Before the render: every live piece placed for the camera at `cam` (system frame) at game time t; jets and
     * station marks as given (camera-relative). `pxAngle`: radians a pixel; `sun`: how much sunlight reaches the
     * scene near the eye (flakes are lit by it).
     */
    update(t: number, cam: Vec3, pxAngle: number, sun: number, jets: readonly JetDraw[], marks: readonly StationMarkDraw[]): void {
      const c0 = performance.now();
      tNow.value = t % 1000;
      // Groups whose pieces are all gone go.
      for (let i = groups.length - 1; i >= 0; i--) if (t > groups[i].end || groups[i].pieces.length === 0) groups.splice(i, 1);
      const nShape = new Array(SHARD_SHAPES.length).fill(0);
      let nPanel = 0, nSpark = 0, nFlake = 0;
      for (const g of groups) {
        g.anchor(t, g.at);
        const ax = g.at.x - cam.x, ay = g.at.y - cam.y, az = g.at.z - cam.z;
        for (const p of g.pieces) {
          if (!pieceAt(p, t, now)) continue;
          const x = ax + now.pos.x, y = ay + now.pos.y, z = az + now.pos.z;
          const dist = Math.hypot(x, y, z);
          if (p.kind === 'spark') {
            if (nSpark >= caps.sparks) continue;
            const e = skinEmission(now.T);
            const peak = Math.max(e[0], e[1], e[2]);
            if (peak <= 0) continue;
            const k = FX_LOOK.sparkGain * now.fade * Math.min(1, FX_LOOK.sparkMax / peak);
            streakQuad(sparkPool, nSpark, p, t, x, y, z, dist * pxAngle, e[0] * k, e[1] * k, e[2] * k);
            nSpark++;
            continue;
          }
          if (p.kind === 'flake') {
            const pool = flakePool;
            const i = nFlake;
            if (i >= caps.flakes) continue;
            (pool.pos.array as Float32Array).set([x, y, z], i * 3);
            const col = pool.col.array as Float32Array;
            {
              // Lit by the Sun, twinkling as they turn.
              const tw = 0.55 + 0.45 * Math.abs(Math.sin(now.angle));
              const k = FX_LOOK.flakeGain * sun * p.tone * tw * now.fade;
              if (k <= 1e-4) continue;
              col[i * 3] = k; col[i * 3 + 1] = k; col[i * 3 + 2] = k * 0.98;
              (pool.size.array as Float32Array)[i] = Math.max(FX_LOOK.flakePx, p.size.x / Math.max(1e-9, dist * pxAngle));
              nFlake++;
            }
            continue;
          }
          // Solids: placed, turned about their axis from their first attitude, a little smaller as they go.
          const pool = p.kind === 'panel' ? panelPool : shardPools[p.shape];
          const i = p.kind === 'panel' ? nPanel : nShape[p.shape];
          if (i >= (p.kind === 'panel' ? caps.panels : perShape)) continue;
          Q.set(p.q0[0], p.q0[1], p.q0[2], p.q0[3]);
          Qa.setFromAxisAngle(A.set(p.axis.x, p.axis.y, p.axis.z), now.angle);
          Q.premultiply(Qa);
          const f = 0.3 + 0.7 * now.fade;
          S.set(p.size.x * f, p.size.y * f, (p.kind === 'panel' ? p.size.z : Math.max(p.size.z, 0.5 * p.size.x)) * f);
          M.compose(P.set(x, y, z), Q, S);
          pool.mesh.setMatrixAt(i, M);
          const e = now.T > 0 ? skinEmission(now.T) : [0, 0, 0];
          const k = FX_LOOK.glowGain;
          (pool.glow.array as Float32Array).set([e[0] * k, e[1] * k, e[2] * k], i * 3);
          const tone = p.kind === 'panel' ? PANEL_TONE : TONES[Math.min(2, Math.max(0, Math.round(p.tone)))];
          const tile = p.kind === 'panel' ? p.size.x / radiator.metres : Math.max(0.3, p.size.x / plating.metres);
          (pool.tone.array as Float32Array).set([tone[0], tone[1], tone[2], tile], i * 4);
          if (p.kind === 'panel') (aspect!.array as Float32Array)[i] = p.size.y / Math.max(1e-3, p.size.x);
          if (p.kind === 'panel') nPanel++; else nShape[p.shape]++;
        }
      }
      const finish = (mesh: THREE.InstancedMesh, n: number, attrs: THREE.InstancedBufferAttribute[]) => {
        mesh.count = n;
        mesh.visible = n > 0;
        if (n > 0) { mesh.instanceMatrix.needsUpdate = true; for (const a of attrs) a.needsUpdate = true; }
      };
      shardPools.forEach((sp, s) => finish(sp.mesh, nShape[s], [sp.glow, sp.tone]));
      finish(panelPool.mesh, nPanel, [panelPool.glow, panelPool.tone, aspect!]);
      flakePool.s.count = nFlake;
      flakePool.s.visible = nFlake > 0;
      if (nFlake > 0) { flakePool.pos.needsUpdate = true; flakePool.size.needsUpdate = true; flakePool.col.needsUpdate = true; }
      sparkPool.mesh.geometry.setDrawRange(0, nSpark * 6);
      sparkPool.mesh.visible = nSpark > 0;
      if (nSpark > 0) { sparkPool.pos.needsUpdate = true; sparkPool.col.needsUpdate = true; }
      live.panel = nPanel; live.shard = nShape.reduce((a, b) => a + b, 0); live.spark = nSpark; live.flake = nFlake;

      // Jets.
      let nj = 0;
      const jl = jetLive.array as Float32Array;
      if (FX_ON.vent) {
        for (const j of jets) {
          if (nj >= caps.jets) break;
          const b = FX_LOOK.jetGain * j.sun;
          if (b <= 1e-3 || j.mdot <= 0) continue;
          const len = Math.max(FX_LOOK.jetMin, Math.min(FX_LOOK.jetMax, FX_LOOK.jetLength * Math.sqrt(j.mdot)));
          const wid = len * Math.tan(j.kind === 'water' ? FX_LOOK.waterHalf : FX_LOOK.airHalf);
          Q.setFromUnitVectors(Y, X.set(j.n.x, j.n.y, j.n.z).normalize());
          M.compose(P.set(j.at.x, j.at.y, j.at.z), Q, S.set(wid, len, wid));
          jetMesh.setMatrixAt(nj, M);
          jl[nj * 2] = b * (j.kind === 'water' ? 1 : FX_LOOK.airGain);
          jl[nj * 2 + 1] = j.seed % 97;
          nj++;
        }
      }
      jetMesh.count = nj;
      jetMesh.visible = nj > 0;
      if (nj > 0) { jetMesh.instanceMatrix.needsUpdate = true; jetLive.needsUpdate = true; }
      lastJets = nj;

      // Station marks.
      let nm = 0;
      const mi = markInfo.array as Float32Array;
      if (FX_ON.stationMarks) {
        for (const m of marks) {
          if (nm >= caps.stationMarks) break;
          if (m.fade <= 0) continue;
          // Flat on the skin: its +Z the normal, its +X along the slide.
          Z.set(m.n.x, m.n.y, m.n.z).normalize();
          X.set(m.slide.x, m.slide.y, m.slide.z);
          X.addScaledVector(Z, -X.dot(Z));
          if (X.lengthSq() < 1e-8) X.set(1, 0, 0).addScaledVector(Z, -Z.x);
          X.normalize();
          const Yv = A.crossVectors(Z, X);
          M.makeBasis(X, Yv, Z);
          Q.setFromRotationMatrix(M);
          M.compose(P.set(m.at.x + Z.x * 0.06, m.at.y + Z.y * 0.06, m.at.z + Z.z * 0.06), Q, S.set(m.len, m.wid, 1));
          markMesh.setMatrixAt(nm, M);
          mi.set([m.kind === 'dent' ? 1 : 0, Math.min(1, m.fade), m.seed % 31, m.len / Math.max(0.1, m.wid)], nm * 4);
          nm++;
        }
      }
      markMesh.count = nm;
      markMesh.visible = nm > 0;
      if (nm > 0) { markMesh.instanceMatrix.needsUpdate = true; markInfo.needsUpdate = true; }
      lastMarks = nm;
      Z.set(0, 0, 1);
      cpuMs = performance.now() - c0;
    },
    /** What is drawn now. */
    counts() {
      return { ...live, jets: lastJets, stationMarks: lastMarks, groups: groups.length, cpuMs: +cpuMs.toFixed(3), caps: { ...caps, perShape } };
    },
    /** Everything thrown so far gone. */
    clear(): void { groups.length = 0; },
  };
}

export type DamageFx = ReturnType<typeof createDamageFx>;
