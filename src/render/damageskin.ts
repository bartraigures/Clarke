// Hull damage you can see (docs/damage-visuals.md stage D1): the GPU half.
//
// Every hull-kit surface (render/hullkit.ts surface(): plating, machinery,
// foil, radiators) draws a ship's marks (sim/hitmarks.ts) the same way on
// every class: scorched and blistered paint going brown-black, laser slots
// with a molten lip glowing as it cools, slug holes with petalled torn metal
// round a dark hole, dents and buckled plating (in the shading: the normal is
// bent by the dent's slope), canister pits, heat tint, missing radiator
// panels, and fresh patches weathering back. Below 70% the structure's
// plating goes wavy between its frames.
//
// Data: one shared float atlas (render/damagelook.ts: a row a ship, her
// marks, her structure's condition and buckets along her length). A drawn
// ship's model root carries a skin (setDamage, each frame she is drawn):
// her row, and her axes. Per-object uniforms (the row; the mesh's matrix
// into her axes in metres; her turn) let models that share materials and
// geometry (pooled NPC clones) each show their own damage. A ship with no
// marks has no row: her fragments skip the whole look on one uniform test.
//
// Marks are cast onto the model along their normals (they sit on the class's
// hull spheres, which are not the model's skin): a surface facing the mark,
// within a few metres below or above its point, takes it, by distance in the
// mark's plane. Glow: skinEmission (render/reentrymath.ts) of the mark's
// temperature now (packed each frame while any glows: it cools exactly as
// hitmarks.ts glowAt has it), into the emissive, so bloom picks it up.
//
// The atlas is our own and changes: never passed to render/release.ts.
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import {
  ATLAS_ROWS, BUCKETS, BUCKET_COL, DAMAGE_LOOK, EXTRA_COL, RADIATORS, ROW_TEXELS, SLOTS, damageSignature, needsRow, packDamageRow,
  type DamageLook, type DamageSource, type RadiatorSpan,
} from './damagelook';
import { skinEmission } from './reentrymath';
import { radiatorWings } from '../sim/debris';
import { ARMOUR } from '../sim/combat';

// The node graph below is untyped (three's TSL typings fight swizzles and mixed vector widths).
/* eslint-disable @typescript-eslint/no-explicit-any */
const {
  Fn, If, Loop, abs, atan, cameraViewMatrix, clamp, cos, cross, dot, exp, float, floor, fract, int, ivec2, length, materialEmissive, max, min, mix,
  mx_noise_float, normalLocal, normalize, positionLocal, pow, property, renderGroup, select, sin, smoothstep, sqrt, step, textureLoad, uniform, varying, vec2, vec3, vec4,
} = TSL as any;

// ------------------------------------------------------------------ data

const atlasData = new Float32Array(ROW_TEXELS * ATLAS_ROWS * 4);
const atlas = new THREE.DataTexture(atlasData, ROW_TEXELS, ATLAS_ROWS, THREE.RGBAFormat, THREE.FloatType);
atlas.minFilter = atlas.magFilter = THREE.NearestFilter;
atlas.generateMipmaps = false;
atlas.name = 'damage-atlas';
atlas.needsUpdate = true;

/** Glow colour times brightness by temperature (skinEmission), GLOW_T0 + GLOW_STEP per texel. */
const GLOW_T0 = 600, GLOW_STEP = 25, GLOW_N = 128;
const glowData = new Float32Array(GLOW_N * 4);
for (let i = 0; i < GLOW_N; i++) {
  const e = skinEmission(GLOW_T0 + i * GLOW_STEP);
  glowData.set([e[0], e[1], e[2], 1], i * 4);
}
const glowTex = new THREE.DataTexture(glowData, GLOW_N, 1, THREE.RGBAFormat, THREE.FloatType);
glowTex.minFilter = glowTex.magFilter = THREE.NearestFilter;
glowTex.generateMipmaps = false;
glowTex.name = 'damage-glow';
glowTex.needsUpdate = true;

interface Skin {
  root: THREE.Object3D;
  row: number;
  sig: number;
  hot: boolean;
  patches: boolean;
  /** Dents deep enough to crumple (D3): the vertex push runs only then. */
  deep: number;
  packedAt: number;
  touched: number;
  rad: RadiatorSpan | null;
  radKey: unknown;
  /** World (camera-relative) to her axes in metres; her turn in the world. */
  inv: THREE.Matrix4;
  rot: THREE.Matrix4;
}
const skins = new WeakMap<THREE.Object3D, Skin>();
const meshSkin = new WeakMap<THREE.Object3D, Skin>();
const withRows = new Set<Skin>();
const freeRows: number[] = Array.from({ length: ATLAS_ROWS }, (_, i) => ATLAS_ROWS - 1 - i);
let frameNo = 1;
let dirty = false;
/** Patches weather slowly: their rows are packed again after this much game time, s. */
const WEATHER_STEP = 86400;

function skinOf(o: THREE.Object3D): Skin | null {
  const c = meshSkin.get(o);
  if (c) return c;
  for (let p: THREE.Object3D | null = o; p; p = p.parent) {
    const s = skins.get(p);
    if (s) { meshSkin.set(o, s); return s; }
  }
  return null;
}

// ------------------------------------------------------------------ uniforms

type Frame = { object?: THREE.Object3D | null };
/** Her row in the atlas, or -1 (no damage drawn): per object. */
const uRow = uniform(-1).onObjectUpdate((f: Frame) => {
  const s = f.object ? skinOf(f.object) : null;
  return s && s.row >= 0 ? s.row : -1;
});
const toShipM = new THREE.Matrix4();
/** The mesh's own frame to her axes, metres: per object (only worked out for a ship with a row). */
const uToShip = uniform(new THREE.Matrix4()).onObjectUpdate((f: Frame) => {
  const s = f.object ? skinOf(f.object) : null;
  if (!s || s.row < 0) return undefined;
  return toShipM.multiplyMatrices(s.inv, f.object!.matrixWorld);
});
const fromShipM = new THREE.Matrix4();
/** Her axes (metres) back to the mesh's own frame: per object, only for a ship with a crumpled dent (D3's vertex push). */
const uFromShip = uniform(new THREE.Matrix4()).onObjectUpdate((f: Frame) => {
  const s = f.object ? skinOf(f.object) : null;
  if (!s || s.row < 0 || !s.deep) return undefined;
  return fromShipM.multiplyMatrices(s.inv, f.object!.matrixWorld).invert();
});
/** Her turn in the (camera-relative) world: per object. */
const uShipRot = uniform(new THREE.Matrix4()).onObjectUpdate((f: Frame) => {
  const s = f.object ? skinOf(f.object) : null;
  return s && s.row >= 0 ? s.rot : undefined;
});

/** The tunables as uniforms (space.damage.tune sets both). */
type U = { [K in keyof DamageLook]: any };
const U = {} as U;
for (const [k, v] of Object.entries(DAMAGE_LOOK)) {
  // Shared by every draw (the render group), not copied into each object's uniforms.
  (U as Record<string, any>)[k] = (Array.isArray(v) ? uniform(new THREE.Vector3(v[0], v[1], v[2])) : uniform(v as number)).setGroup(renderGroup);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const u = (k: keyof DamageLook): any => U[k];

// ------------------------------------------------------------------ the shader

// What the marks do to a fragment, worked out once (in the colour) and read by the other outputs.
const P_ = {
  soot: property('float', 'dmgSoot'),
  burn: property('float', 'dmgBurn'),
  bare: property('float', 'dmgBare'),
  hole: property('float', 'dmgVoid'),
  patch: property('float', 'dmgPatch'),
  oil: property('float', 'dmgOil'),
  oilNear: property('float', 'dmgOilNear'),
  tint: property('vec4', 'dmgTint'),
  glow: property('vec3', 'dmgGlow'),
  shade: property('float', 'dmgShade'),
  paint: property('vec4', 'dmgPaint'),
  grad: property('vec3', 'dmgGrad'),
};

// Her axes at the fragment (from the vertex stage): position in metres, and the surface's normal.
const vShipPos = varying(uToShip.mul(vec4(positionLocal, 1)).xyz, 'dmgPos');
const vShipNor = varying(uToShip.mul(vec4(normalLocal, 0)).xyz, 'dmgNor');

const hash = (p: any, k: any) => fract(sin(dot(p, vec2(127.1, 311.7)).add(k)).mul(43758.5453));
const lut = (T: any) => textureLoad(glowTex, ivec2(int(clamp(T.sub(GLOW_T0).div(GLOW_STEP), 0, GLOW_N - 1)), int(0))).xyz;
const smax = (p: any, x: any) => p.assign(max(p, x));

/** A hole's look (a slug's, or a part's cell gone): dark core, torn lip, soot. `petals` 0 for a burnt-out ragged edge. */
function holeLook(o: { w: any; r: any; R: any; ang: any; ph: any; qh: any; th: any; P: any; T: any; petals: number }) {
  const { w, r, R, ang, ph, qh, th, P, T } = o;
  const nz = mx_noise_float(P.mul(float(6).div(max(R, 0.05))));
  const m = o.petals || 9;
  // Petals: torn tongues of plate, pointed (a sharp power of a cosine), uneven in length, jagged at the edge.
  const ja = ang.add(nz.mul(0.35));
  const pr = pow(cos(ja.mul(m).add(ph)).mul(0.5).add(0.5), 2.5).toVar();
  const rc = R.mul(nz.mul(0.22).add(0.78)).toVar();
  const lenK = fract(sin(floor(ja.mul(m).add(ph).div(6.2832).add(0.5)).mul(12.9898).add(ph)).mul(43758.5453)).mul(0.6).add(0.55);
  const lipR = rc.add(R.mul(u('holeLip').sub(0.8)).mul(pr).mul(lenK).mul(o.petals ? 1 : 0.35)).add(R.mul(0.12));
  const core = float(1).sub(smoothstep(rc.mul(0.94), rc, r));
  const lip = smoothstep(rc.mul(0.94), rc, r).mul(float(1).sub(smoothstep(lipR.mul(0.9), lipR.add(0.004), r))).toVar();
  smax(P_.hole, w.mul(core));
  smax(P_.bare, w.mul(lip).mul(o.petals ? 1 : 0.45));
  // Petals bend out: slope down and away, twisted; their roots (by the hole) in shadow.
  if (o.petals) {
    P_.grad.addAssign(w.mul(lip).mul(qh.mul(u('petalSlope').mul(pr.add(0.3)).negate()).add(th.mul(u('petalSlope').mul(0.7).mul(sin(ja.mul(m).add(ph)))))));
    smax(P_.shade, w.mul(lip).mul(float(1).sub(smoothstep(rc, rc.mul(1.35), r))).mul(0.55));
  }
  // Soot blown out round it, ragged, the paint burnt brown beyond.
  const xs = r.div(R.mul(u('holeScorch'))).mul(nz.mul(0.35).add(1));
  const so = float(1).sub(lip).mul(float(1).sub(core)).mul(float(1).sub(smoothstep(0.25, 0.75, xs))).mul(0.9);
  smax(P_.soot, w.mul(so));
  smax(P_.burn, w.mul(float(1).sub(smoothstep(0.7, 1.25, xs))).mul(0.85));
  const e = exp(r.sub(rc).div(R.mul(u('holeGlow'))).pow(2).negate());
  P_.glow.addAssign(lut(T).mul(w.mul(e)).mul(u('glowGain')));
}

/**
 * Blisters (paint bubbles) where `amt` > 0: a dark rim and a raised crown (in the shading). Returns the crown
 * (0..1) for the caller to lighten its own colour there.
 */
function blisterField(o: { w: any; amt: any; pu: any; pv: any; idx: any; t1v: any; t2v: any }) {
  const g = vec2(o.pu, o.pv).div(u('blisterCell'));
  const cell = floor(g), f = fract(g);
  const k = o.idx.mul(5.3);
  const off = vec2(hash(cell.add(2.3), k), hash(cell.add(5.9), k)).mul(0.5).add(0.25);
  const br = hash(cell.add(8.1), k).mul(0.18).add(0.14);
  const dv = f.sub(off);
  const d = length(dv);
  const on = step(float(1).sub(u('blisters').mul(o.amt)), hash(cell, k)).mul(o.w);
  smax(P_.shade, on.mul(smoothstep(br.mul(0.7), br, d).sub(smoothstep(br, br.mul(1.3), d))).mul(0.35));
  const gs = dv.mul(float(1).sub(smoothstep(0, br, d))).mul(-2.5).mul(on); // a dome: the normal leans out from its crown
  P_.grad.addAssign(o.t1v.mul(gs.x).add(o.t2v.mul(gs.y)));
  return float(1).sub(smoothstep(br.mul(0.5), br, d)).mul(on);
}

/**
 * D2: how much of a radiator surface at P (her axes) lies in a gone cell's panel (its texels t0, t2 as
 * damagelook.ts packs them: x, wing, out along it, width; -, height, thickness), grown by `grow` m all round.
 * damagelook.ts panelCut is the CPU mirror (grow 0); keep the two the same.
 */
function panelRect(P: any, t0: any, t2: any, row: any, grow: number) {
  const wr = textureLoad(atlas, ivec2(int(EXTRA_COL + 3).add(int(t0.y.add(0.5))), row));
  const d = vec2(P.y.sub(wr.x), P.z.sub(wr.y));
  const sv = dot(d, wr.zw);
  const across = abs(d.x.mul(wr.w).sub(d.y.mul(wr.z)));
  const hw = t0.w.mul(0.5).add(grow), hh = t2.y.mul(0.5).add(grow);
  const inX = float(1).sub(smoothstep(hw.mul(0.98), hw, abs(P.x.sub(t0.x))));
  const inS = float(1).sub(smoothstep(hh.mul(0.98), hh, abs(sv.sub(t0.z))));
  return inX.mul(inS).mul(step(across, t2.z));
}

/** One mark (its four texels, its index) on this fragment: into the P_ properties. */
function markLook(o: { P: any; Ns: any; t0: any; t1: any; t2: any; t3: any; idx: any; radOn: any; isRad: boolean; sc: any; row: any }) {
  const { P, Ns, t0, t1, t2, t3, idx } = o;
  const at = t0.xyz, size = t0.w, n = normalize(t1.xyz), kp = t1.w;
  const part = floor(kp.div(16).add(0.01));
  const kind = kp.sub(part.mul(16));
  const to = t2.xyz, ext = t2.w, T = t3.x, wea = t3.y, harm = t3.z;
  const R = max(size.mul(0.5), 0.005).toVar();
  const rel = P.sub(at).toVar();
  const along = dot(rel, n).toVar();
  const q = rel.sub(n.mul(along)).toVar();
  const r = length(q).toVar();
  // The plane's axes, one along her hull where it can be: patches square to her frames, angles for petals and creases.
  const t1v = normalize(select(abs(n.x).lessThan(0.9), cross(n, vec3(1, 0, 0)), cross(n, vec3(0, 1, 0)))).toVar();
  const t2v = cross(n, t1v).toVar();
  const pu = dot(q, t1v).toVar(), pv = dot(q, t2v).toVar();
  const qh = q.div(max(r, 1e-4)).toVar();
  const th = cross(n, qh).toVar();
  const ang = atan(pv, pu).toVar();
  const ph = fract(sin(idx.mul(7.31).add(at.x.mul(1.7)).add(at.y)).mul(43758.5453)).mul(6.2832).toVar();
  const facing = smoothstep(u('facing'), u('facing').add(0.25), dot(Ns, n));
  const depthW = smoothstep(u('projectDepth').negate(), u('projectDepth').mul(-0.7), along).mul(float(1).sub(smoothstep(u('projectUp').mul(0.6), u('projectUp'), along)));
  const w = facing.mul(depthW).toVar();
  const wAll = w;
  const isK = (k: number) => kind.greaterThan(k - 0.5).and(kind.lessThan(k + 0.5));

  // gone: a radiator panel missing (by cell, across the panels on her side), else a part's cell burnt out.
  const panel = part.greaterThan(RADIATORS - 0.5).and(part.lessThan(RADIATORS + 0.5)).and(o.radOn.greaterThan(0.5));
  If(isK(6), () => {
    if (o.isRad) {
      If(panel, () => {
        // The cell's panel on its wing: void inside (cut away by the mask), a scorched rim round it.
        const inner = panelRect(P, t0, t2, o.row, 0);
        smax(P_.hole, inner);
        smax(P_.soot, panelRect(P, t0, t2, o.row, 0.18).sub(inner).max(0).mul(0.9));
      });
    }
    If(panel.not(), () => holeLook({ w, r, R, ang, ph, qh, th, P, T, petals: 0 }));
  });

  // Cheap gate: facing, within the projection's depth, and near enough in the plane (a cut is measured along its slot below).
  const near = isK(3).or(isK(5)).or(r.lessThan(R.mul(8).add(0.5))); // damagelook.ts nearGate
  If(w.greaterThan(0.001).and(near), () => {
    // scorch: brown-black core, rusty fringe, streaked along a seeded direction, ragged.
    If(isK(0), () => {
      // Streaks run along her length (t2v is along her where it can be), tilted a little by the seed.
      const a = ph.sub(3.1416).mul(0.12);
      const sd = cos(a).mul(pv).add(sin(a).mul(pu)), sp = cos(a).mul(pu).sub(sin(a).mul(pv));
      const Rk = max(R, 0.3);
      const st = mx_noise_float(vec3(sd.mul(0.35).div(Rk), sp.mul(6).div(Rk), idx.mul(3.7))).toVar(); // long streaks
      const fine = mx_noise_float(vec3(sd.mul(4), sp.mul(16), idx)).toVar(); // ragged edge
      const x = length(vec2(sd.div(u('streak')), sp)).div(R);
      const e = x.add(st.mul(u('streakDepth'))).add(fine.mul(0.06)).toVar();
      const core = float(1).sub(smoothstep(u('scorchCore'), u('scorchCore').add(u('scorchEdge')), e)).toVar();
      const sootAmt = w.mul(core).mul(u('scorchStrength')).mul(st.mul(0.15).add(0.85));
      smax(P_.soot, sootAmt);
      const fringe = float(1).sub(smoothstep(u('scorchReach').sub(0.25), u('scorchReach'), e));
      smax(P_.burn, w.mul(max(fringe.mul(fine.mul(0.2).add(0.75)), core)));
      // Blisters: paint bubbles in the brown, a pale crown with a dark rim, raised (in the shading).
      const ring = fringe.mul(float(1).sub(core)).toVar();
      If(ring.greaterThan(0.01), () => {
        const crown = blisterField({ w, amt: ring, pu, pv, idx, t1v, t2v });
        P_.burn.assign(P_.burn.mul(float(1).sub(crown.mul(0.45))));
      });
    })
    // dent: a soft, shallow, irregular dish (in the shading: the normal tilts into the bowl), a few creases,
    // paint chipped to bare metal at its deepest.
      .ElseIf(isK(1), () => {
        // Nothing of a dent's reaches past dentReach (damagelook.ts dentTouches): its look, peel and waves stay local.
        const Rl = max(size.mul(0.5), 0.3).mul(u('crumpleReach'));
        const inReach = float(1).sub(smoothstep(Rl.mul(0.9), Rl, r));
        const w = wAll.mul(inReach).toVar();
        smax(P_.oilNear, w);
        const d = ext.mul(u('dentGain'));
        const wob = mx_noise_float(vec3(cos(ang).mul(1.3), sin(ang).mul(1.3), idx.mul(2.1)));
        const Re = R.mul(wob.mul(u('dentIrregular')).add(1)).toVar(); // a ragged outline
        const x = clamp(r.div(Re), 0, 1).toVar();
        const inside = float(1).sub(smoothstep(0.9, 1, r.div(Re))).toVar();
        const lump = mx_noise_float(P.mul(float(2.5).div(max(R, 0.3))));
        const dh = d.mul(4).mul(x).mul(float(1).sub(x.mul(x))).div(Re).mul(lump.mul(0.35).add(1));
        // Creases: a few narrow folds out from near the middle, wandering.
        const ca = ang.mul(u('creases').mul(0.5)).add(ph).add(wob.mul(1.2)).add(x.mul(0.9));
        const cc = pow(abs(cos(ca)), 16).toVar();
        const cf = x.mul(float(1).sub(x)).mul(4);
        const ht = d.mul(u('crease')).mul(sin(ca)).mul(pow(abs(cos(ca)), 8)).mul(cf).mul(6).div(max(Re, 0.3));
        P_.grad.addAssign(w.mul(inside).mul(qh.mul(dh).add(th.mul(ht))));
        // A little darker in the bowl and along the folds (the light reaches into it less).
        smax(P_.shade, w.mul(inside).mul(float(1).sub(x).mul(u('dentShade')).add(cc.mul(cf).mul(0.12))));
        // Paint chipped and scuffed off at the deepest point.
        const chip = smoothstep(0.15, 0.4, mx_noise_float(P.mul(float(9).div(max(R, 0.3))).add(idx)))
          .mul(float(1).sub(smoothstep(0.08, 0.32, x))).mul(clamp(ext.div(0.06), 0, 1));
        smax(P_.bare, w.mul(chip).mul(u('dentChips')));
        // D3: round a crumpled dent (deeper than crumpleFrom) on a failing structure, the plating peels in strips
        // along her frames: dark gaps between, torn bright edges lifted (in the shading). Off for every lesser dent.
        If(ext.greaterThan(u('crumpleFrom')).and(o.sc.lessThan(u('peelBelow'))), () => {
          const sw = u('peelStrip');
          const g = pv.div(sw);
          const f = fract(g);
          const lifted = step(0.45, hash(vec2(floor(g), idx), float(3.1))).toVar();
          const ring = smoothstep(0.3, 0.55, x).mul(float(1).sub(smoothstep(1.05, 1.35, r.div(Re)))).mul(lifted).mul(w).toVar(); // w: within dentReach
          const gap = float(1).sub(smoothstep(0.04, 0.1, f));
          const edge = smoothstep(0.08, 0.12, f).mul(float(1).sub(smoothstep(0.12, 0.3, f)));
          smax(P_.hole, ring.mul(gap).mul(0.9));
          smax(P_.bare, ring.mul(edge));
          P_.grad.addAssign(t2v.mul(ring.mul(edge).mul(-1.2)));
        });
      })
      // hole: a slug's, petalled.
      .ElseIf(isK(2), () => holeLook({ w, r, R: R.mul(u('holeScale')), ang, ph, qh, th, P, T, petals: 6 }))
      // cut: the slot, its molten lip (glowing in beads while hot, dark after), a soot band, a brown edge.
      .ElseIf(isK(3), () => {
        const seg = to.sub(at);
        const L2 = dot(seg, seg);
        const tt = clamp(dot(rel, seg).div(max(L2, 1e-6)), 0, 1);
        const c0 = rel.sub(seg.mul(tt));
        const c = c0.sub(n.mul(dot(c0, n)));
        const dc = length(c).toVar();
        const s = tt.mul(sqrt(L2));
        const nz = mx_noise_float(P.mul(9));
        const W = u('cutWidth').mul(clamp(size.div(0.1), 1, 3)).mul(nz.mul(0.25).add(1)).toVar(); // damagelook.ts cutHalfWidth
        const slot = float(1).sub(smoothstep(W.mul(0.7), W, dc));
        const lip = smoothstep(W.mul(0.7), W, dc).mul(float(1).sub(smoothstep(W.add(u('cutEdge').mul(0.5)), W.add(u('cutEdge')), dc))).toVar();
        const beads = sin(s.mul(u('cutBeads')).mul(6.2832).add(nz.mul(4))).mul(0.45).add(0.55);
        smax(P_.hole, w.mul(slot));
        smax(P_.soot, w.mul(lip).mul(0.95));
        const sw = u('cutScorch').mul(nz.mul(0.4).add(1));
        // Soot along the slot, streaked along it; the paint burnt brown beyond.
        const ss = mx_noise_float(vec3(s.mul(0.6), dc.mul(8), idx)).mul(0.35).add(1);
        smax(P_.soot, w.mul(exp(dc.div(sw.mul(ss)).pow(2).negate())).mul(0.85));
        smax(P_.burn, w.mul(exp(dc.div(sw.mul(ss).mul(1.8)).pow(2).negate())).mul(0.9));
        P_.glow.addAssign(lut(T).mul(w.mul(lip).mul(beads)).mul(u('glowGain')));
        P_.grad.addAssign(w.mul(lip).mul(c.div(max(dc, 1e-4))).mul(float(1).sub(smoothstep(W, W.add(u('cutEdge')), dc).mul(2))).mul(0.5));
      })
      // pits: a speckle of small holes with bright rims over a sooted patch.
      .ElseIf(isK(4), () => {
        const nz = mx_noise_float(P.mul(1.3));
        const inR = float(1).sub(smoothstep(0.6, 1, r.div(R).mul(nz.mul(0.25).add(1)))).toVar();
        smax(P_.soot, w.mul(inR).mul(nz.mul(0.15).add(0.4)));
        const g = vec2(pu, pv).div(u('pitCell'));
        const cell = floor(g), f = fract(g);
        const k = idx.mul(13.1);
        const off = vec2(hash(cell.add(1.3), k), hash(cell.add(7.9), k)).mul(0.5).add(0.25);
        const pr = u('pitRadius').mul(hash(cell.add(4.1), k).add(0.5));
        const dp = length(f.sub(off)).mul(u('pitCell'));
        const present = step(float(1).sub(u('pitDensity').mul(inR)), hash(cell, k));
        const pit = present.mul(float(1).sub(smoothstep(pr.mul(0.6), pr, dp)));
        const ring = present.mul(smoothstep(pr.mul(0.6), pr, dp).sub(smoothstep(pr, pr.mul(1.8), dp)));
        smax(P_.hole, w.mul(pit).mul(0.95));
        smax(P_.bare, w.mul(ring).mul(0.7));
        P_.glow.addAssign(lut(T).mul(w.mul(pit).mul(0.8)).mul(u('glowGain')));
      })
      // heat: temper colours over the face that ran hot (straw to blue), glowing while it cools.
      .ElseIf(isK(5), () => {
        const wf = smoothstep(0.25, 0.75, dot(Ns, n));
        const nz = mx_noise_float(vec3(pu, pv, idx.mul(2.3)).mul(vec3(float(1.6).div(max(R, 0.5)), float(1.6).div(max(R, 0.5)), 1)));
        const xn = r.div(R).add(nz.mul(0.18)).toVar();
        const k = wf.mul(clamp(harm.mul(20).add(0.5), 0, 1)).toVar();
        // Bare metal: temper colours (blue where hottest, straw toward the edge).
        const amt = k.mul(float(1).sub(smoothstep(0.3, 1, xn))).mul(u('heatStrength')).toVar();
        const colr = mix(u('blue'), u('straw'), smoothstep(0.15, 0.7, xn));
        If(amt.greaterThan(P_.tint.w), () => { P_.tint.assign(vec4(colr, amt)); });
        // Paint: yellowed through the middle, a darker straw-to-brown ring where the hot face ended, blistered.
        const yel = k.mul(float(1).sub(smoothstep(0.5, 0.8, xn))).mul(u('heatPaint'));
        const ring = k.mul(smoothstep(0.45, 0.72, xn).sub(smoothstep(0.8, 1, xn))).mul(u('heatRing')).toVar();
        const crown = blisterField({ w, amt: k.mul(float(1).sub(smoothstep(0.55, 0.9, xn))), pu, pv, idx, t1v, t2v });
        const pa = max(yel, ring).mul(w).mul(float(1).sub(crown.mul(0.35)));
        const pc = mix(u('heatYellow'), u('heatBrown'), smoothstep(0.55, 0.85, xn));
        If(pa.greaterThan(P_.paint.w), () => { P_.paint.assign(vec4(pc, pa)); });
        P_.glow.addAssign(lut(T).mul(amt.mul(0.6)).mul(u('glowGain')));
      })
      // patch: a fresh plate square to her frames, seams and fasteners, weathering back.
      .ElseIf(isK(7), () => {
        const fresh = float(1).sub(wea);
        const d = max(abs(pu), abs(pv));
        const inside = float(1).sub(smoothstep(R.sub(0.004), R, d)).toVar();
        smax(P_.patch, w.mul(inside).mul(mix(u('patchFloor'), float(1), fresh)));
        // The seam: a fine dark line; the plate's edge a touch raised (in the shading).
        smax(P_.shade, w.mul(float(1).sub(smoothstep(0, u('patchSeam'), abs(d.sub(R))))).mul(0.4));
        // Rivet heads in a row inside the edge: small domes, a little darker.
        const e = abs(d.sub(R.sub(u('fastenerInset'))));
        const alongB = select(abs(pu).greaterThan(abs(pv)), pv, pu);
        const fp = fract(alongB.div(u('fastenerPitch'))).sub(0.5);
        const fd = length(vec2(fp.mul(u('fastenerPitch')), e));
        smax(P_.shade, w.mul(inside).mul(float(1).sub(smoothstep(u('fastenerRadius').mul(0.6), u('fastenerRadius'), fd))).mul(0.22));
      });
  });
}

/** The loop over the marks reaching this fragment's bucket, and the structure's waves: fills P_. Returns dmgSoot. */
function makeRun(isRad: boolean) {
  return Fn(() => {
    P_.soot.assign(0); P_.burn.assign(0); P_.bare.assign(0); P_.hole.assign(0); P_.patch.assign(0); P_.oil.assign(0); P_.oilNear.assign(0);
    P_.tint.assign(vec4(0)); P_.glow.assign(vec3(0)); P_.grad.assign(vec3(0)); P_.shade.assign(0); P_.paint.assign(vec4(0));
    If(uRow.greaterThanEqual(0), () => {
      const row = int(uRow).toVar();
      const P = vec3(vShipPos).toVar();
      const Ns = normalize(vShipNor).toVar();
      const ex = textureLoad(atlas, ivec2(int(EXTRA_COL), row)).toVar();
      const rx = textureLoad(atlas, ivec2(int(EXTRA_COL + 1), row)).toVar();
      const b = int(clamp(floor(P.x.sub(ex.y).mul(ex.z)), 0, BUCKETS - 1)).toVar();
      Loop(SLOTS, ({ i }: { i: any }) => {
        const q4 = i.div(4);
        const comp = i.sub(q4.mul(4));
        const bt = textureLoad(atlas, ivec2(int(BUCKET_COL).add(b.mul(SLOTS / 4)).add(q4), row)).toVar();
        const idx = select(comp.equal(0), bt.x, select(comp.equal(1), bt.y, select(comp.equal(2), bt.z, bt.w))).toVar();
        If(idx.greaterThanEqual(0), () => {
          const base = int(idx).mul(4).toVar();
          const t0 = textureLoad(atlas, ivec2(base, row)).toVar();
          const t1 = textureLoad(atlas, ivec2(base.add(1), row)).toVar();
          const t2 = textureLoad(atlas, ivec2(base.add(2), row)).toVar();
          const t3 = textureLoad(atlas, ivec2(base.add(3), row)).toVar();
          markLook({ P, Ns, t0, t1, t2, t3, idx, radOn: rx.w, isRad, sc: ex.w, row });
        });
      });
      // The structure below oilStart: plating wavy between its frames (oil-canning), seams opening.
      // With oilLocal, only round her dents (P_.oilNear, from the marks' loop): a crunch's waves stay by the crunch.
      const k = clamp(u('oilStart').sub(ex.w).div(u('oilStart')), 0, 1).mul(mix(float(1), P_.oilNear, u('oilLocal'))).toVar();
      If(k.greaterThan(0), () => {
        const F = u('oilFreq');
        const ax = P.x.mul(F), ay = P.y.mul(F).mul(1.13).add(1.7), az = P.z.mul(F).mul(0.91).add(0.4);
        const g = vec3(cos(ax).mul(sin(ay)).mul(sin(az)), sin(ax).mul(cos(ay)).mul(sin(az)).mul(1.13), sin(ax).mul(sin(ay)).mul(cos(az)).mul(0.91)).mul(u('oilSlope')).mul(k);
        P_.grad.addAssign(g);
        P_.oil.assign(k);
      });
      // Only the slope along the surface bends the normal.
      P_.grad.assign(P_.grad.sub(Ns.mul(dot(P_.grad, Ns))));
    });
    return P_.soot;
  });
}

/**
 * D2: radiator panels cut away. A 'gone' radiator mark's cell (moved onto the model's panels by packDamageRow)
 * is discarded on her side: the panel is really missing (render/damagefx.ts throws its loose copy). The same
 * test as markLook's black strip (damagelook.ts panelCut is its CPU mirror). Off (panelsCut 0): the D1 strip.
 */
const panelMask = Fn(() => {
  const keep = float(1).toVar();
  If(uRow.greaterThanEqual(0).and(u('panelsCut').greaterThan(0.5)), () => {
    const row = int(uRow).toVar();
    const rx = textureLoad(atlas, ivec2(int(EXTRA_COL + 1), row)).toVar();
    If(rx.w.greaterThan(0.5), () => {
      const P = vec3(vShipPos).toVar();
      const ex = textureLoad(atlas, ivec2(int(EXTRA_COL), row)).toVar();
      const b = int(clamp(floor(P.x.sub(ex.y).mul(ex.z)), 0, BUCKETS - 1)).toVar();
      Loop(SLOTS, ({ i }: { i: any }) => {
        const q4 = i.div(4);
        const comp = i.sub(q4.mul(4));
        const bt = textureLoad(atlas, ivec2(int(BUCKET_COL).add(b.mul(SLOTS / 4)).add(q4), row)).toVar();
        const idx = select(comp.equal(0), bt.x, select(comp.equal(1), bt.y, select(comp.equal(2), bt.z, bt.w))).toVar();
        If(idx.greaterThanEqual(0), () => {
          const base = int(idx).mul(4).toVar();
          const t1 = textureLoad(atlas, ivec2(base.add(1), row)).toVar();
          const part = floor(t1.w.div(16).add(0.01));
          const kind = t1.w.sub(part.mul(16));
          If(kind.greaterThan(5.5).and(kind.lessThan(6.5)).and(part.greaterThan(RADIATORS - 0.5)).and(part.lessThan(RADIATORS + 0.5)), () => {
            const t0 = textureLoad(atlas, ivec2(base, row)).toVar();
            const t2 = textureLoad(atlas, ivec2(base.add(2), row)).toVar();
            If(panelRect(P, t0, t2, row, 0).greaterThan(0.5), () => { keep.assign(0); });
          });
        });
      });
    });
  });
  return keep.greaterThan(0.5);
});

/**
 * D3: crumpling. Round each dent deeper than crumpleFrom the hull's vertices are pushed in along the blow
 * (a smooth bowl, folds across it), in her axes, then back into the mesh's frame. Runs only for a ship whose
 * row holds such a dent (a count in the row's extras): one uniform test and one texel otherwise.
 */
const crumplePosition = Fn(() => {
  const push = vec3(0).toVar();
  If(uRow.greaterThanEqual(0).and(u('crumpleGain').greaterThan(0)), () => {
    const row = int(uRow).toVar();
    const ex2 = textureLoad(atlas, ivec2(int(EXTRA_COL + 2), row)).toVar();
    If(ex2.x.greaterThan(0.5), () => {
      const P = uToShip.mul(vec4(positionLocal, 1)).xyz.toVar();
      const Ns = normalize(uToShip.mul(vec4(normalLocal, 0)).xyz).toVar();
      const ex = textureLoad(atlas, ivec2(int(EXTRA_COL), row)).toVar();
      const b = int(clamp(floor(P.x.sub(ex.y).mul(ex.z)), 0, BUCKETS - 1)).toVar();
      Loop(SLOTS, ({ i }: { i: any }) => {
        const q4 = i.div(4);
        const comp = i.sub(q4.mul(4));
        const bt = textureLoad(atlas, ivec2(int(BUCKET_COL).add(b.mul(SLOTS / 4)).add(q4), row)).toVar();
        const idx = select(comp.equal(0), bt.x, select(comp.equal(1), bt.y, select(comp.equal(2), bt.z, bt.w))).toVar();
        If(idx.greaterThanEqual(0), () => {
          const base = int(idx).mul(4).toVar();
          const t1 = textureLoad(atlas, ivec2(base.add(1), row)).toVar();
          const t2 = textureLoad(atlas, ivec2(base.add(2), row)).toVar();
          const part = floor(t1.w.div(16).add(0.01));
          const kind = t1.w.sub(part.mul(16));
          If(kind.greaterThan(0.5).and(kind.lessThan(1.5)).and(t2.w.greaterThan(u('crumpleFrom'))), () => {
            const t0 = textureLoad(atlas, ivec2(base, row)).toVar();
            const n = normalize(t1.xyz).toVar();
            const rel = P.sub(t0.xyz).toVar();
            const along = dot(rel, n);
            const q = rel.sub(n.mul(along)).toVar();
            const R = max(t0.w.mul(0.5), 0.3).mul(u('crumpleReach')).toVar();
            const x = length(q).div(R).toVar();
            // As the shader's gates: facing it, within the projection's depth (damagelook.ts markGate).
            const facing = smoothstep(u('facing'), u('facing').add(0.25), dot(Ns, n));
            const depthW = smoothstep(u('projectDepth').negate(), u('projectDepth').mul(-0.7), along).mul(float(1).sub(smoothstep(u('projectUp').mul(0.6), u('projectUp'), along)));
            const bowl = float(1).sub(x.mul(x)).max(0).pow(2);
            // Folds across her length (t: along her where it can be), wandering with the mark.
            const tv = normalize(select(abs(n.x).lessThan(0.9), cross(n, vec3(1, 0, 0)), cross(n, vec3(0, 1, 0))));
            const fold = sin(dot(q, cross(n, tv)).div(R).mul(u('crumpleFolds')).mul(3.1416).add(idx.mul(1.7))).mul(u('crumpleFold')).add(1);
            push.subAssign(n.mul(min(t2.w.mul(u('crumpleGain')), u('crumpleMax')).mul(bowl).mul(fold).mul(facing).mul(depthW)));
          });
        });
      });
    });
  });
  return positionLocal.add(uFromShip.mul(vec4(push, 0)).xyz);
});

const runs = new Map<boolean, any>();

/**
 * The damage look for a hull-kit surface: each takes the surface's own value
 * and returns it with the damage applied. `albedo` must go into the colour
 * (built first: it runs the marks' loop that the others read).
 */
export function damageLook(isRadiator: boolean) {
  let run = runs.get(isRadiator);
  if (!run) runs.set(isRadiator, (run = makeRun(isRadiator)));
  const r = run;
  return {
    /**
     * Albedo: burn, heat tint, patch, torn metal, soot, holes; seams open with a failing structure (`cavity`: the
     * tile's B). It holds the marks' loop (the colour is built before the other outputs, which read what it left).
     */
    albedo: (a: any, cavity: any, metal: any = float(0)) => {
      const soot = r(); // the loop: emitted here, before this expression is assigned
      // Heat first: temper colours multiply bare metal (an oxide film); paint yellows and browns instead.
      const mt = clamp(metal, 0, 1);
      let c = a.mul(mix(vec3(1), P_.tint.xyz, P_.tint.w.mul(mt)));
      c = mix(c, P_.paint.xyz, P_.paint.w.mul(float(1).sub(mt.mul(0.85))));
      c = mix(c, u('burn'), P_.burn);
      c = mix(c, u('patch'), P_.patch);
      c = mix(c, u('bare'), P_.bare);
      c = c.mul(float(1).sub(P_.shade)); // dents' sides, petals' roots, blisters' rims, a patch's seam and rivets
      c = mix(c, u('soot'), soot);
      c = mix(c, u('void'), P_.hole);
      return c.mul(mix(float(1), cavity.mul(cavity), P_.oil.mul(0.6)));
    },
    roughness: (x: any) => mix(mix(mix(mix(x, float(0.5), P_.patch), u('bareRough'), P_.bare), float(0.9), P_.soot), float(1), P_.hole),
    metalness: (x: any) => mix(mix(mix(mix(x, float(0.05), P_.patch), u('bareMetal'), P_.bare), float(0.05), P_.soot), float(0), P_.hole),
    ao: (x: any) => x.mul(float(1).sub(P_.hole.mul(0.95))),
    /** The (view-space) normal bent by the marks' slopes. */
    normal: (nView: any) => normalize(vec3(nView).sub(cameraViewMatrix.mul(uShipRot.mul(vec4(P_.grad, 0))).xyz)),
    emissive: (base: any) => vec3(base ?? materialEmissive).add(P_.glow),
    /** D2: the radiator panels' mask (cells gone are discarded): for radiator surfaces only. */
    mask: () => panelMask(),
    /** D3: the vertex position, pushed in round crumpled dents. */
    position: () => crumplePosition(),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

// ------------------------------------------------------------------ feeding it

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1);
const _box = new THREE.Box3(), _m = new THREE.Matrix4();

const _pt = new THREE.Vector3(), _rel = new THREE.Matrix4(), _pp = new THREE.Vector3(), _pq = new THREE.Quaternion(), _ps = new THREE.Vector3();

/**
 * Her radiator panels (D2): their span along her axis and the wings they make, from the radiator points
 * parttags.ts tagParts kept (userData.radPts, in that model's axes, metres) or, failing those, the corners of
 * each visible radiator surface's box. Null: none.
 */
function radiatorSpan(s: Skin): RadiatorSpan | null {
  let x0 = Infinity, x1 = -Infinity;
  const pts: { x: number; y: number; z: number }[] = [];
  const kept = new Set<THREE.Object3D>();
  s.root.traverseVisible((o) => {
    const ra = o.userData?.radPts as number[] | undefined;
    if (!Array.isArray(ra) || ra.length < 3) return;
    kept.add(o);
    o.matrixWorld.decompose(_pp, _pq, _ps);
    _rel.multiplyMatrices(s.inv, _m.compose(_pp, _pq, _one));
    for (let i = 0; i + 2 < ra.length; i += 3) {
      _pt.set(ra[i], ra[i + 1], ra[i + 2]).applyMatrix4(_rel);
      pts.push({ x: _pt.x, y: _pt.y, z: _pt.z });
    }
  });
  s.root.traverseVisible((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material | undefined;
    if (mat?.userData?.detail !== 'radiator' || !mesh.geometry?.boundingBox) return;
    _box.copy(mesh.geometry.boundingBox).applyMatrix4(_m.multiplyMatrices(s.inv, mesh.matrixWorld));
    x0 = Math.min(x0, _box.min.x);
    x1 = Math.max(x1, _box.max.x);
    let up: THREE.Object3D | null = mesh;
    while (up && !kept.has(up)) up = up.parent;
    if (up) return; // its points are kept
    // Its box filled with points (a flat panel's box is the panel).
    const b = mesh.geometry.boundingBox;
    _m.multiplyMatrices(s.inv, mesh.matrixWorld);
    const N = 8;
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) for (let k = 0; k <= N; k++) {
      _pt.set(b.min.x + ((b.max.x - b.min.x) * i) / N, b.min.y + ((b.max.y - b.min.y) * j) / N, b.min.z + ((b.max.z - b.min.z) * k) / N).applyMatrix4(_m);
      pts.push({ x: _pt.x, y: _pt.y, z: _pt.z });
    }
  });
  if (!(x1 > x0)) return null;
  return { x0, x1, cells: ARMOUR.radiators.cells, wings: radiatorWings(pts) };
}

function freeRow(s: Skin): void {
  if (s.row < 0) return;
  freeRows.push(s.row);
  s.row = -1;
  withRows.delete(s);
}

/**
 * Each frame a ship is drawn, after her model is placed: her marks and parts
 * (null: none) at game time `now`. `key` (her class, say) says when the
 * model's radiator panels may have changed. A ship with nothing to show
 * gives her row back.
 */
export function setDamage(root: THREE.Object3D, src: DamageSource | null, now: number, key: unknown = null): void {
  let s = skins.get(root);
  if (!s) {
    s = { root, row: -1, sig: NaN, hot: false, patches: false, deep: 0, packedAt: -Infinity, touched: 0, rad: null, radKey: undefined, inv: new THREE.Matrix4(), rot: new THREE.Matrix4() };
    skins.set(root, s);
  }
  s.touched = frameNo;
  if (!needsRow(src)) { freeRow(s); return; }
  if (s.row < 0) {
    const row = freeRows.pop();
    if (row === undefined) return; // the atlas is full: drawn sound
    s.row = row;
    s.sig = NaN;
    withRows.add(s);
  }
  root.updateWorldMatrix(true, false);
  root.matrixWorld.decompose(_p, _q, _s);
  s.inv.compose(_p, _q, _one).invert();
  s.rot.makeRotationFromQuaternion(_q);
  if (s.radKey !== key || s.radKey === undefined) {
    root.updateMatrixWorld(true);
    s.rad = radiatorSpan(s);
    s.radKey = key;
    s.sig = NaN;
  }
  const sig = damageSignature(src!);
  if (sig === s.sig && !s.hot && !(s.patches && Math.abs(now - s.packedAt) > WEATHER_STEP)) return;
  const out = atlasData.subarray(s.row * ROW_TEXELS * 4, (s.row + 1) * ROW_TEXELS * 4);
  const r = packDamageRow(src!, now, s.rad, out);
  s.sig = sig;
  s.hot = r.hot;
  s.patches = r.patches;
  s.deep = r.deep;
  s.packedAt = now;
  dirty = true;
}

/** Stop drawing damage on this model (it is gone, or no longer a ship). */
export function dropDamage(root: THREE.Object3D): void {
  const s = skins.get(root);
  if (s) freeRow(s);
}

/** Once a frame, before the render: rows of ships not drawn this frame go back; the atlas goes up if anything changed. */
export function flushDamage(): void {
  for (const s of [...withRows]) if (s.touched !== frameNo) freeRow(s);
  if (dirty) { atlas.needsUpdate = true; dirty = false; }
  frameNo++;
}

/** Live tuning (space.damage.tune): the look's values now, after setting any given. Rows are packed again (reaches may change). */
export function tuneDamage(set: Partial<Record<keyof DamageLook, number | [number, number, number]>> = {}): DamageLook {
  for (const [k, v] of Object.entries(set)) {
    if (!(k in DAMAGE_LOOK)) continue;
    const key = k as keyof DamageLook;
    const cur = DAMAGE_LOOK[key];
    if (Array.isArray(cur) && Array.isArray(v) && v.length === 3) {
      (DAMAGE_LOOK as Record<string, unknown>)[key] = [v[0], v[1], v[2]];
      (U[key].value as THREE.Vector3).set(v[0], v[1], v[2]);
    } else if (typeof cur === 'number' && typeof v === 'number' && Number.isFinite(v)) {
      (DAMAGE_LOOK as Record<string, unknown>)[key] = v;
      U[key].value = v;
    }
  }
  for (const s of withRows) s.sig = NaN;
  return JSON.parse(JSON.stringify(DAMAGE_LOOK));
}

/** For space.damage: rows in use, and a model's row (or -1). */
export function damageStats(root?: THREE.Object3D): { rows: number; of: number; row: number | null; radiators: RadiatorSpan | null } {
  const s = root ? skins.get(root) : undefined;
  return { rows: withRows.size, of: ATLAS_ROWS, row: s ? s.row : null, radiators: s?.rad ?? null };
}

/** Test hooks: the atlas row of a model, and the per-object row lookup as the shader gets it. */
export const _test = {
  rowData: (root: THREE.Object3D) => {
    const s = skins.get(root);
    return s && s.row >= 0 ? atlasData.slice(s.row * ROW_TEXELS * 4, (s.row + 1) * ROW_TEXELS * 4) : null;
  },
  rowFor: (o: THREE.Object3D) => {
    const s = skinOf(o);
    return s && s.row >= 0 ? s.row : -1;
  },
  atlas,
};
