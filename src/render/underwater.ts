// Under the ice (docs/oceans.md stage O3): the water under an ice shell, drawn
// as its own scene in place of the main one whenever the eye is in a well's
// water (render/fx.ts renderScene): no sky, no planet, no sun. Every light is
// a lamp the game knows (render/watermath.ts): the smack's floods, the
// station's and the well foot's flood arrays, the shaft's lamps, the bell's,
// the moon-pool hall's, and the camera's own lamp.
//
// Generic: only the world's ocean record (clarity: the water's optics), the
// well's figures (sim/well.ts) and the ice and floor the sim's water has
// (sim/hydro.ts wellWater: ceilingAt, floorAt) are read. Nothing is Europa's.
//
// Every surface here has one node material (waterMaterial) that does the
// whole job per pixel: the nearest K lamps' light on it (soft spot cones, 1/r^2,
// the water's toll per channel), their fill (light scattered round them), the
// ice's translucent glow, then the water between it and the eye (Beer-Lambert
// per channel) and the light the water scatters towards the eye along that
// way (the beams: render/watermath.ts inscatter, clipped to each cone and
// integrated with equi-angular samples). A sphere round the eye does the same
// for rays that meet nothing. Marine snow: GPU sprites from a hash fixed in the
// water, lit by the same lamps in the vertex shader, streaked by her speed.
//
// Textures are procedural and anchored in the frame (the well's: x east, y
// north, z up, m from the shaft's axis at the ice's underside), so they hold
// still as the patches are rebuilt round the eye: the ceiling's melt
// scallops at two scales, frozen strata, brine channels at two scales, frozen
// bubbles that glint, all faded out by distance as a pixel outgrows them; the
// floor's sediment, cobbles and outcrops, mineral stains where the record's
// vents say so; the shaft's ice, grey high in the shell and bluer low.
//
// Cost (estimates; CHECK space.fx.timings): the in-scatter loop dominates:
// K lamps' cone clips per pixel plus N samples for each lamp whose beam the
// ray crosses (most pixels cross one to three). Desktop K 12, N 6; phones K 6,
// N 3, half the snow, a coarser ceiling, no fine detail octaves.
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import type { Well } from '../sim/well';
import type { WaterEnv } from '../sim/hydro';
import {
  FLOODS, LAMP_GAIN, LED, PHASE, SMACK_LAMPS, WARM, WATER_EXPOSURE, FILL, chooseLamps, floorRelief, iceRelief, icicles, opticsOf, shaftLamps,
  stationLamps, whiteBalance, type Lamp, type LampSite, type Optics, type V3,
} from './watermath';
import { buildBellStub, buildSmackStub, buildStationStub, type WaterMats } from './oceanmodels';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;
const {
  Fn, If, Loop, abs, atan, attribute, clamp, dFdx, dFdy, dot, exp, float, floor, fract, fwidth, instanceIndex, interleavedGradientNoise, length, max, min, mix,
  modelWorldMatrix, mx_cell_noise_float, mx_fractal_noise_float, mx_noise_float, mx_worley_noise_float, normalWorld, normalize, positionLocal, positionWorld,
  pow, screenCoordinate, select, sign, smoothstep, sqrt, tan, uint, uniformArray, varyingProperty, vec2, vec3, vec4, cross, mod, sin, cos, step,
} = TSL as any;
const uniform = TSL.uniform as any;

export interface WaterQuality {
  /** Lamps per pixel, in-scatter samples per lamp crossed. */
  lamps: number;
  samples: number;
  /** Marine snow: motes in the near box (m across) and the far box. */
  snowNear: number;
  snowFar: number;
  /** The ceiling's and floor's patches: cells a side, half-width (m). */
  cells: number;
  half: number;
  /** Icicles' share; fine texture octaves. */
  icicles: number;
  detail: boolean;
}
export const WATER_QUALITY: Record<'high' | 'low', WaterQuality> = {
  high: { lamps: 12, samples: 6, snowNear: 7000, snowFar: 9000, cells: 200, half: 130, icicles: 1, detail: true },
  low: { lamps: 6, samples: 3, snowNear: 3000, snowFar: 3500, cells: 100, half: 100, icicles: 0.4, detail: false },
};
const SNOW = { near: 16, far: 56, sinkMs: 0.0015 };
const BG_RADIUS = 600;

/** What the frame wants each frame (main.ts). */
export interface WaterFrame {
  /** The well frame's origin from the camera (m, world axes) and its axes as a quaternion (frame -> world). */
  origin: THREE.Vector3;
  q: THREE.Quaternion;
  /** The eye in the frame (m). */
  eye: V3;
  /** The camera's forward and up in world axes (for the eye's lamp and the snow's sprites). */
  forward: THREE.Vector3;
  up: THREE.Vector3;
  /** The smack's pose in the frame (null: none in the water), the bell's height in the frame (null: none). */
  smack: { p: V3; q: [number, number, number, number] } | null;
  bell: number | null;
  /** Home time, s; the eye's velocity through the water (m/s, frame axes); the subject's distance (for white balance). */
  t: number;
  vel: V3;
  subject: number;
  /** Pixel's angular size, rad. */
  pixel: number;
}

export type LampGroup = Lamp['group'];

export function createUnderwater(small: boolean) {
  let Q = WATER_QUALITY[small ? 'low' : 'high'];
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0);
  const frame = new THREE.Group();
  frame.name = 'well-frame';
  scene.add(frame);

  // ---------- uniforms (shared by every material) ----------
  let K = Q.lamps, NS = Q.samples;
  const mkArr = () => uniformArray(Array.from({ length: 16 }, () => new THREE.Vector4()), 'vec4');
  const uLA = mkArr(), uLB = mkArr(), uLC = mkArr();
  const uN = uniform(0);
  const uLit = uniform(new THREE.Vector3(0.3, 0.06, 0.02)), uView = uniform(new THREE.Vector3(0.3, 0.07, 0.03));
  const uB = uniform(0.025), uG = uniform(PHASE.g), uIso = uniform(PHASE.iso), uFill = uniform(FILL);
  const uUp = uniform(new THREE.Vector3(0, 0, 1)), uTopD = uniform(1e9);
  const uGain = uniform(new THREE.Vector3(1, 1, 1));
  const uShell = uniform(20000), uVents = uniform(0), uSeed = uniform(0);
  const uEyeF = uniform(new THREE.Vector3()), uTime = uniform(0);
  const uCamR = uniform(new THREE.Vector3(1, 0, 0)), uCamU = uniform(new THREE.Vector3(0, 1, 0)), uVelF = uniform(new THREE.Vector3());
  const uPix = uniform(1e-3), uSnow = uniform(1);
  const uHall = uniform(new THREE.Vector3(1, 0.72, 0.45));
  const settings = { exposure: WATER_EXPOSURE, snow: 1, b: null as number | null, g: PHASE.g, iso: PHASE.iso, fill: FILL, wb: true };

  // ---------- shader pieces ----------
  const PI4 = 4 * Math.PI;
  /** Height over the hall's water surface (negative: under it). */
  const hOf = (p: N) => dot(uUp, p).sub(uTopD);
  /** Share of a segment under the water from its ends' heights. */
  const share = (h0: N, h1: N) => max(h0.negate(), 0).add(max(h1.negate(), 0)).div(abs(h0).add(abs(h1)).add(1e-6));
  const phaseOf = (c: N) => {
    const g = uG, g2 = g.mul(g);
    const hgv = float(1).sub(g2).div(pow(max(float(1).add(g2).sub(g.mul(2).mul(c)), 1e-4), 1.5).mul(PI4));
    return mix(hgv, float(1 / PI4), uIso);
  };

  /** Light scattered towards the eye (at the origin) along unit ray V over [0, tMax]: the beams. */
  function inscatter(V: N, tMax: N): N {
    const acc = vec3(0).toVar();
    const jit = interleavedGradientNoise(screenCoordinate.xy).toVar();
    const he = uTopD.negate();
    const uv = dot(uUp, V);
    const uvs = select(abs(uv).lessThan(1e-5), float(1e-5), uv);
    const tw = he.negate().div(uvs);
    const w0 = select(uvs.lessThan(0), max(tw, 0), float(0)).toVar();
    const w1 = select(uvs.greaterThan(0), tw, float(1e6)).toVar();
    Loop(K, ({ i }: { i: N }) => {
      If(float(i).lessThan(uN), () => {
        const A = uLA.element(i), B = uLB.element(i), C = uLC.element(i);
        const D = B.xyz, k = B.w.mul(B.w);
        const co = A.xyz.negate();
        const vd = dot(V, D), cd = dot(co, D), vc = dot(V, co), cc = dot(co, co);
        const a = vd.mul(vd).sub(k), b = vd.mul(cd).sub(vc.mul(k)), c = cd.mul(cd).sub(cc.mul(k));
        const disc = b.mul(b).sub(a.mul(c));
        const sq = sqrt(max(disc, 0));
        const as = select(abs(a).lessThan(1e-9), select(a.lessThan(0), float(-1e-9), float(1e-9)), a);
        const r1 = b.negate().sub(sq).div(as), r2 = b.negate().add(sq).div(as);
        const lo = min(r1, r2), hi = max(r1, r2);
        const m = lo.add(hi).mul(0.5);
        const okA = disc.greaterThan(0).and(cd.add(m.mul(vd)).greaterThanEqual(0));
        const t0a = select(okA, lo, float(1e6)), t1a = select(okA, hi, float(-1e6));
        const t0b = select(disc.greaterThan(0).and(vd.greaterThan(0)), hi, float(-1e6));
        const t1b = select(disc.greaterThan(0).and(vd.lessThanEqual(0)), lo, float(1e6));
        const t0 = select(a.lessThan(0), t0a, t0b).toVar(), t1 = select(a.lessThan(0), t1a, t1b).toVar();
        const vds = select(abs(vd).lessThan(1e-6), float(1e-6), vd);
        const tp = cd.negate().div(vds);
        t0.assign(select(vds.greaterThan(0), max(t0, tp), t0));
        t1.assign(select(vds.lessThan(0), min(t1, tp), t1));
        const tc = dot(V, A.xyz), h2 = cc.sub(tc.mul(tc)), R2 = A.w.mul(A.w);
        const half = sqrt(max(R2.sub(h2), 0));
        t0.assign(max(max(t0, tc.sub(half)), w0));
        t1.assign(min(min(t1, tc.add(half)), min(w1, tMax)));
        If(t1.greaterThan(t0).and(R2.greaterThan(h2)), () => {
          const h = max(sqrt(max(h2, 0)), 0.05).toVar();
          const ta = atan(t0.sub(tc).div(h), float(1)).toVar(), tb = atan(t1.sub(tc).div(h), float(1)).toVar();
          const hA = hOf(A.xyz).toVar();
          const s = vec3(0).toVar();
          Loop(NS, ({ i: j }: { i: N }) => {
            const th = mix(ta, tb, float(j).add(jit).div(NS));
            const t = tc.add(h.mul(tan(th)));
            const q = V.mul(t);
            const w = q.sub(A.xyz), r = max(length(w), 1e-3), u = w.div(r);
            const sp = smoothstep(B.w, C.w, dot(u, D));
            const hq = hOf(q);
            const rw = r.mul(share(hA, hq)), tw2 = t.mul(share(he, hq));
            s.addAssign(exp(uLit.mul(rw).add(uView.mul(tw2)).negate()).mul(sp.mul(phaseOf(dot(u, V.negate())))));
          });
          acc.addAssign(C.xyz.mul(s).mul(tb.sub(ta).div(h.mul(NS))));
        });
      });
    });
    return acc.mul(uB);
  }

  /** The lamps' light on a surface at P (normal N, unit, towards the eye side): diffuse (wrapped by `wrap`), specular (exponent), the ice's glow. */
  function lightAt(P: N, Nn: N, V: N, wrap: number, specPow: number, glow: boolean) {
    const diff = vec3(0).toVar(), spec = vec3(0).toVar(), sss = vec3(0).toVar();
    const hP = hOf(P).toVar();
    Loop(K, ({ i }: { i: N }) => {
      If(float(i).lessThan(uN), () => {
        const A = uLA.element(i), B = uLB.element(i), C = uLC.element(i);
        const w = P.sub(A.xyz), r2 = max(dot(w, w), 0.01), r = sqrt(r2), u = w.div(r);
        const cs = dot(u, B.xyz);
        const sp = smoothstep(B.w, C.w, cs);
        const Iv = C.xyz.mul(exp(uLit.mul(r.mul(share(hOf(A.xyz), hP))).negate())).toVar();
        const nl = dot(Nn, u.negate());
        diff.addAssign(Iv.mul(sp.mul(max(nl.add(wrap).div(1 + wrap), 0)).div(r2).add(uFill.mul(nl.mul(0.4).add(0.6)).div(r2.add(4)))));
        if (specPow > 0) {
          const hv = normalize(u.negate().sub(V));
          spec.addAssign(Iv.mul(sp.mul(pow(max(dot(Nn, hv), 0), specPow)).mul(max(nl, 0)).div(r2)));
        }
        if (glow) {
          // Light entering the ice spreads a few metres round where it lands: wider than the beam, softer.
          const wide = smoothstep(B.w.sub(0.25), C.w, cs);
          sss.addAssign(Iv.mul(wide.mul(max(nl.add(0.7), 0)).div(r2.add(9))));
        }
      });
    });
    return { diff, spec, sss };
  }

  /** Bend a normal by a height field H (m) over the surface (Mikkelsen's surface gradient). */
  function bump(n0: N, H: N) {
    const dpx = dFdx(positionWorld), dpy = dFdy(positionWorld);
    const r1 = cross(dpy, n0), r2 = cross(n0, dpx);
    const det = dot(dpx, r1);
    const grad = r1.mul(dFdx(H)).add(r2.mul(dFdy(H))).mul(sign(det));
    return normalize(abs(det).mul(n0).sub(grad).add(n0.mul(1e-12)));
  }

  /** Fade a detail of `size` m out as a pixel outgrows it. */
  const keep = (size: number, fw: N) => float(1).sub(smoothstep(size * 0.25, size * 0.7, fw));

  type Kind = 'ice' | 'wall' | 'icicle' | 'rock' | 'paint' | 'plain';
  interface MatOpts { colour?: number | [number, number, number]; rough?: number; spec?: number; emissive?: [number, number, number]; vertexColours?: boolean; side?: THREE.Side }
  const built: THREE.Material[] = [];

  /** One surface's material: lamps, water and beams per pixel. */
  function waterMaterial(kind: Kind, o: MatOpts = {}): THREE.MeshBasicNodeMaterial {
    const mat = new THREE.MeshBasicNodeMaterial({ fog: false, side: o.side ?? THREE.DoubleSide });
    const col = o.colour === undefined ? new THREE.Color(0.7, 0.7, 0.7) : Array.isArray(o.colour) ? new THREE.Color(...o.colour) : new THREE.Color(o.colour);
    const base = vec3(col.r, col.g, col.b);
    mat.colorNode = Fn(() => {
      const P = positionWorld.toVar();
      const d = length(P).toVar();
      const V = P.div(max(d, 1e-4)).toVar();
      const n0 = normalize(normalWorld).toVar();
      const nf = select(dot(n0, V).greaterThan(0), n0.negate(), n0).toVar();
      let N_: N = nf, alb: N = o.vertexColours ? attribute('color', 'vec3').mul(base) : base;
      let glow = false, wrap = 0, specPow = 0, specK: N = float(0), extra: N = vec3(0);
      const F = positionLocal;
      const fw = max(fwidth(P.x).add(fwidth(P.y)).add(fwidth(P.z)), 1e-5).toVar();
      if (kind === 'ice' || kind === 'wall') {
        // Coordinates over the surface: the ceiling's x, y; the shaft's wall unrolled (round, then up).
        const q = (kind === 'ice' ? F.xy : vec2(atan(F.y, F.x).mul(6), F.z)).toVar();
        const big = mx_fractal_noise_float(vec3(q.mul(1 / 11), uSeed), 3, 2, 0.5).toVar();
        const sc1 = mx_worley_noise_float(q.mul(0.62).add(vec2(big.mul(0.6), 0))).toVar();
        const sc2 = Q.detail ? mx_worley_noise_float(q.mul(2.3)) : float(0.5);
        // Brine channels: thin dendrites of darker, bluer ice draining downward (two scales).
        const warp = vec2(mx_noise_float(vec3(q.mul(0.05), uSeed.add(3))), mx_noise_float(vec3(q.mul(0.05), uSeed.add(7)))).mul(9);
        const ch1 = float(1).sub(smoothstep(0.012, 0.05, abs(mx_noise_float(vec3(q.add(warp).mul(0.09), uSeed.add(11)))))).mul(keep(0.6, fw)).toVar();
        const ch2 = Q.detail ? float(1).sub(smoothstep(0.02, 0.07, abs(mx_noise_float(vec3(q.add(warp).mul(0.42), uSeed.add(13)))))).mul(keep(0.25, fw)).mul(0.7) : float(0);
        const chan = max(ch1, ch2).toVar();
        // Height into the ice (m): scallop dishes, small scallops, channels cut in.
        const H = sc1.mul(sc1).mul(-0.28).mul(keep(0.9, fw)).add(sc2.mul(sc2).mul(-0.07).mul(keep(0.3, fw))).add(chan.mul(0.06)).add(big.mul(0.25));
        N_ = bump(nf, H.negate()); // (H is into the ice; the bump wants height towards the water)
        // Strata: frozen layers, banded in the ice's own depth; whiter crusts, glassier blue between.
        const strata = mx_noise_float(vec3(q.x.mul(0.03), (kind === 'ice' ? q.y : q.y).mul(0.4), uSeed.add(19))).mul(0.5).add(0.5);
        const depthTint = kind === 'wall' ? smoothstep(0, uShell.mul(0.8), uShell.sub(F.z)) : float(1);
        const white = vec3(0.74, 0.84, 0.9), glass = vec3(0.42, 0.64, 0.82), grey = vec3(0.6, 0.62, 0.64);
        alb = mix(mix(grey, white, depthTint), glass, strata.mul(0.55).add(sc1.mul(0.25))).mul(float(1).sub(chan.mul(0.45))).mul(vec3(1).sub(vec3(0.2, 0.05, 0).mul(chan)));
        // Frozen bubbles: small cells, one in a few, glinting where a lamp catches them.
        const cellq = q.mul(7);
        const bub = Q.detail ? float(1).sub(smoothstep(0.06, 0.16, mx_worley_noise_float(cellq))).mul(step(0.86, mx_cell_noise_float(vec3(floor(cellq), uSeed)))).mul(keep(0.12, fw)) : float(0);
        glow = true; wrap = 0.45; specPow = 60;
        specK = float(0.25).add(bub.mul(3.5));
        extra = vec3(0.05, 0.38, 0.85).mul(float(0.55).add(chan.mul(0.6)).add(sc1.mul(0.3)));
      } else if (kind === 'icicle') {
        alb = vec3(0.62, 0.78, 0.9);
        glow = true; wrap = 0.6; specPow = 50; specK = float(0.4);
        extra = vec3(0.08, 0.45, 0.95);
      } else if (kind === 'rock') {
        const q = F.xy.toVar();
        const sed = mx_fractal_noise_float(vec3(q.mul(0.08), uSeed.add(23)), 4, 2, 0.5).mul(0.5).add(0.5);
        const cob = mx_worley_noise_float(q.mul(0.7));
        const cob2 = Q.detail ? mx_worley_noise_float(q.mul(2.9)) : float(0.5);
        const rockShare = smoothstep(0.45, 0.75, mx_fractal_noise_float(vec3(q.mul(0.03), uSeed.add(29)), 3, 2, 0.5).mul(0.5).add(0.5));
        const H = cob.mul(cob).mul(-0.35).mul(rockShare).mul(keep(0.9, fw)).add(cob2.mul(-0.06).mul(keep(0.3, fw))).add(sed.mul(0.2));
        N_ = bump(nf, H);
        const ooze = vec3(0.36, 0.34, 0.3).mul(float(0.8).add(sed.mul(0.4)));
        const basalt = vec3(0.12, 0.115, 0.11).mul(float(0.7).add(cob.mul(0.6)));
        // Mineral stains where the floor is active (record.vents): ochre iron, white silica.
        const st = mx_fractal_noise_float(vec3(q.mul(0.05), uSeed.add(31)), 3, 2, 0.5);
        const ochre = smoothstep(0.2, 0.5, st).mul(uVents), silica = smoothstep(0.35, 0.6, st.negate()).mul(uVents).mul(0.7);
        alb = mix(mix(mix(ooze, basalt, rockShare), vec3(0.5, 0.3, 0.13), ochre.mul(0.7)), vec3(0.72, 0.72, 0.68), silica);
        specPow = 20; specK = float(0.05);
      } else if (kind === 'paint') {
        // Painted metal: grime in the crevices of the frame's coordinates (subtle, functional), a soft sheen.
        const g = mx_fractal_noise_float(vec3(F.mul(0.35), uSeed.add(37)), 3, 2, 0.5).mul(0.5).add(0.5);
        alb = alb.mul(float(0.86).add(g.mul(0.18)));
        specPow = 30; specK = float(o.spec ?? 0.18);
      } else {
        specPow = o.spec ? 40 : 0; specK = float(o.spec ?? 0);
      }
      const L = lightAt(P, N_, V, wrap, specPow, glow);
      let c: N = alb.mul(1 / Math.PI).mul(L.diff).add(L.spec.mul(specK));
      if (glow) c = c.add(L.sss.mul(extra).mul(0.35));
      if (o.emissive) c = c.add(vec3(...o.emissive));
      const eyeWater = d.mul(share(uTopD.negate(), hOf(P)));
      c = c.mul(exp(uView.mul(eyeWater).negate())).add(inscatter(V, d));
      return vec4(c.mul(uGain), 1);
    })();
    built.push(mat);
    return mat;
  }

  /** Lamp heads, portholes, light strips: their own light through the water (no lamps on them). */
  function glowMaterial(rgb: [number, number, number]): THREE.MeshBasicNodeMaterial {
    const mat = new THREE.MeshBasicNodeMaterial({ fog: false });
    mat.colorNode = Fn(() => {
      const P = positionWorld, d = length(P);
      const ew = d.mul(share(uTopD.negate(), hOf(P)));
      return vec4(vec3(...rgb).mul(exp(uView.mul(ew).negate())).add(inscatter(P.div(max(d, 1e-4)), d)).mul(uGain), 1);
    })();
    built.push(mat);
    return mat;
  }

  // ---------- the materials models use ----------
  const mats: WaterMats = {
    ice: waterMaterial('ice'),
    wall: waterMaterial('wall'),
    icicle: waterMaterial('icicle'),
    rock: waterMaterial('rock'),
    paint: waterMaterial('paint', { colour: [0.78, 0.78, 0.76], vertexColours: true }),
    white: waterMaterial('paint', { colour: [0.8, 0.8, 0.78] }),
    dark: waterMaterial('plain', { colour: [0.16, 0.16, 0.17], spec: 0.3 }),
    steel: waterMaterial('plain', { colour: [0.42, 0.43, 0.44], spec: 0.25 }),
    yellow: waterMaterial('plain', { colour: [0.75, 0.55, 0.08] }),
    lining: waterMaterial('paint', { colour: [0.5, 0.52, 0.53] }),
    lamp: glowMaterial([40, 38, 34]),
    porthole: glowMaterial([2.4, 1.5, 0.8]),
    viewport: glowMaterial([0.5, 0.33, 0.2]),
    strip: glowMaterial([6, 5, 4]),
    throat: glowMaterial([3.5, 3.4, 3.1]),
  };

  // ---------- the water round the eye ----------
  const bgMat = new THREE.MeshBasicNodeMaterial({ fog: false, side: THREE.BackSide, depthWrite: false });
  bgMat.colorNode = Fn(() => {
    const V = normalize(positionWorld);
    return vec4(inscatter(V, float(BG_RADIUS)).mul(uGain), 1);
  })();
  built.push(bgMat);
  const bg = new THREE.Mesh(new THREE.SphereGeometry(BG_RADIUS, 32, 16), bgMat);
  bg.name = 'water-around';
  bg.frustumCulled = false;
  bg.renderOrder = 10; // after the opaque things, so the depth test spares the pixels they cover
  scene.add(bg);

  // ---------- the hall's water surface ----------
  const surfMat = new THREE.MeshBasicNodeMaterial({ fog: false, side: THREE.DoubleSide, transparent: true, depthWrite: false });
  surfMat.colorNode = Fn(() => {
    const P = positionWorld, d = length(P), V = P.div(max(d, 1e-4));
    const c = dot(uUp, V).abs();
    const fromBelow = uTopD.greaterThan(0);
    // From below: the hall seen through Snell's window (48.6 deg), the water mirrored outside it.
    const window = smoothstep(0.62, 0.7, c);
    const below = uHall.mul(window).mul(0.35).mul(exp(uView.mul(d).negate())).add(inscatter(V, d));
    // From above: dark water, the lamps' glints (Fresnel, a sheen of the hall's own light).
    const fres = float(0.02).add(pow(float(1).sub(c), 5).mul(0.98));
    const above = uHall.mul(fres.mul(0.5).add(0.01));
    const rgb = select(fromBelow, below, above);
    return vec4(rgb.mul(uGain), select(fromBelow, float(1), fres.mul(0.7).add(0.3)));
  })();
  built.push(surfMat);

  // ---------- marine snow ----------
  function buildSnow(count: number, box: number, size: [number, number], salt: number): THREE.Mesh {
    const pcg = (x: N) => {
      const st = x.mul(uint(747796405)).add(uint(2891336453));
      const word = st.shiftRight(st.shiftRight(uint(28)).add(uint(4))).bitXor(st).mul(uint(277803737));
      return word.shiftRight(uint(22)).bitXor(word);
    };
    const unit = (h: N) => float(h.shiftRight(uint(8))).mul(1 / 16777216);
    const vCol = varyingProperty('vec3', `vSnowCol${salt}`), vUV = varyingProperty('vec2', `vSnowUV${salt}`);
    const mat = new THREE.MeshBasicNodeMaterial({ fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    mat.positionNode = Fn(() => {
      const h0 = pcg(uint(instanceIndex).add(uint(salt * 7919))).toVar();
      const h1 = pcg(h0), h2 = pcg(h1), h3 = pcg(h2), h4 = pcg(h3);
      const base = vec3(unit(h1), unit(h2), unit(h3)).mul(box);
      // Fixed in the water, sinking slowly, a little wander; wrapped into a box round the eye.
      const tt = uTime;
      const drift = vec3(sin(tt.mul(0.05).add(unit(h4).mul(40))).mul(0.15), cos(tt.mul(0.04).add(unit(h4).mul(31))).mul(0.15), tt.mul(-SNOW.sinkMs).mod(box));
      const rel = mod(base.add(drift).sub(uEyeF).add(box / 2), float(box)).sub(box / 2);
      const pF = uEyeF.add(rel).toVar();
      const pW = modelWorldMatrix.mul(vec4(pF, 1)).xyz.toVar();
      const d = max(length(pW), 0.05).toVar();
      const s = mix(float(size[0]), float(size[1]), pow(unit(h0), 3)).toVar(); // m across
      // Lit by the lamps (the forward lobe towards the eye), through the water both ways.
      const Ls = vec3(0).toVar();
      const hP = hOf(pW);
      Loop(K, ({ i }: { i: N }) => {
        If(float(i).lessThan(uN), () => {
          const A = uLA.element(i), B = uLB.element(i), C = uLC.element(i);
          const w = pW.sub(A.xyz), r2 = max(dot(w, w), 0.09), r = sqrt(r2), u = w.div(r);
          const sp = smoothstep(B.w, C.w, dot(u, B.xyz));
          Ls.addAssign(C.xyz.mul(exp(uLit.mul(r.mul(share(hOf(A.xyz), hP))).negate())).mul(sp.mul(phaseOf(dot(u, pW.negate().div(d)))).div(r2)));
        });
      });
      const T = exp(uView.mul(d.mul(share(uTopD.negate(), hP))).negate());
      // Never under 1.2 px; what it lacks in size it gives up in brightness (the same cross-section).
      const rDraw = max(s, uPix.mul(d).mul(1.2));
      const cover = s.div(rDraw).mul(s.div(rDraw));
      // Streaks: stretched along her way through the water over a 1/30 s exposure, dimmer for it.
      // (All in the frame's axes: the mesh sits in the frame.)
      const vF = uVelF, sp = length(vF);
      const streak = sp.mul(1 / 30);
      const along = select(sp.greaterThan(1e-3), vF.div(max(sp, 1e-3)), vec3(0, 0, 1));
      const viewF = rel.div(max(length(rel), 0.05));
      const across = normalize(cross(along, viewF).add(vec3(1e-6, 2e-6, 0)));
      const corner = attribute('position', 'vec3');
      const useStreak = streak.greaterThan(rDraw);
      const ax = select(useStreak, along, uCamR), ay = select(useStreak, across, uCamU);
      const len = select(useStreak, streak.mul(0.5).add(rDraw), rDraw);
      const dim = rDraw.div(len);
      const inWater = step(hP, 0);
      vCol.assign(Ls.mul(T).mul(cover).mul(dim).mul(uSnow).mul(inWater).mul(0.9 * 6));
      vUV.assign(corner.xy);
      return pF.add(ax.mul(corner.x).mul(len).add(ay.mul(corner.y).mul(rDraw)).mul(1));
    })();
    mat.colorNode = Fn(() => {
      const r2 = dot(vUV, vUV);
      return vec4(vCol.mul(exp(r2.mul(-3))).mul(uGain), 1);
    })();
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geo.instanceCount = count;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 12;
    mesh.name = 'marine-snow';
    built.push(mat);
    return mesh;
  }

  // ---------- the patches, the shaft, the hall ----------
  const ceiling = new THREE.Mesh(new THREE.BufferGeometry(), mats.ice);
  ceiling.name = 'ice-ceiling';
  ceiling.frustumCulled = false;
  const floorMesh = new THREE.Mesh(new THREE.BufferGeometry(), mats.rock);
  floorMesh.name = 'sea-floor';
  floorMesh.frustumCulled = false;
  const cone = new THREE.ConeGeometry(1, 1, 7, 3);
  cone.rotateX(-Math.PI / 2); // axis along z: the tip (at +y) to z = -0.5
  cone.translate(0, 0, -0.5); // base at 0, tip at -1 (scaled by the icicle's length)
  const MAX_ICICLES = 1600;
  const icicleMesh = new THREE.InstancedMesh(cone, mats.icicle, MAX_ICICLES);
  icicleMesh.name = 'icicles';
  icicleMesh.frustumCulled = false;
  icicleMesh.count = 0;
  frame.add(ceiling, floorMesh, icicleMesh);

  const shaftGroup = new THREE.Group();
  shaftGroup.name = 'shaft';
  const hallGroup = new THREE.Group();
  hallGroup.name = 'hall';
  const stationGroup = new THREE.Group();
  stationGroup.name = 'station';
  frame.add(shaftGroup, hallGroup, stationGroup);
  const smackModel = buildSmackStub(mats);
  smackModel.visible = false;
  const bellModel = buildBellStub(mats);
  bellModel.visible = false;
  frame.add(smackModel, bellModel);
  let snowNear = buildSnow(Q.snowNear, SNOW.near, [0.002, 0.012], 1), snowFar = buildSnow(Q.snowFar, SNOW.far, [0.004, 0.025], 2);
  frame.add(snowNear, snowFar);

  /** A cylinder's geometry stood up along z (its own axis is y) and centred at height z, so the mesh sits at the frame's origin (the wall's texture reads the frame's coordinates). */
  function upright(g: THREE.BufferGeometry, z: number): THREE.BufferGeometry {
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, z);
    return g;
  }

  /** Empty a group, freeing its geometries on the GPU (the materials are shared and stay). */
  function clearGroup(g: THREE.Object3D) {
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
    g.clear();
  }
  /** A grid patch over the frame's x, y (cells a side, half-width), heights z(x, y); a hole round the shaft's mouth. A new geometry (the old one is freed). */
  function patchGeometry(mesh: THREE.Mesh, cx: number, cy: number, z: (x: number, y: number) => number, hole: number) {
    const n = Q.cells, half = Q.half, step_ = (2 * half) / n;
    const pos = new Float32Array((n + 1) * (n + 1) * 3);
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const x = cx - half + i * step_, y = cy - half + j * step_, k = (j * (n + 1) + i) * 3;
        pos[k] = x; pos[k + 1] = y; pos[k + 2] = z(x, y);
      }
    }
    const idx: number[] = [];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
        const mx = cx - half + (i + 0.5) * step_, my = cy - half + (j + 0.5) * step_;
        if (hole > 0 && Math.hypot(mx, my) < hole) continue;
        idx.push(a, c, b, b, c, d);
      }
    }
    mesh.geometry.dispose();
    const g = (mesh.geometry = new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }

  let well: Well | null = null, env: WaterEnv | null = null, optics: Optics = opticsOf({ clarity: 40 }), site: LampSite | null = null;
  let fixedLamps: Lamp[] = [];
  let seed = 0;
  const patchAt = { ceil: { x: NaN, y: NaN }, floor: { x: NaN, y: NaN }, shaft: NaN };
  const on: Record<LampGroup, boolean> = { smack: true, station: true, foot: true, shaft: true, bell: true, hall: true, eye: true };
  const stats = { lamps: 0, chosen: [] as string[], ceilingTris: 0, icicles: 0, snow: Q.snowNear + Q.snowFar, patchMs: 0, quality: small ? 'low' : 'high' };

  function setWell(w: Well | null, e: WaterEnv | null) {
    if (w === well) return;
    well = w; env = e;
    clearGroup(stationGroup); clearGroup(shaftGroup); clearGroup(hallGroup);
    patchAt.ceil.x = patchAt.floor.x = patchAt.shaft = NaN;
    if (!w || !e) return;
    seed = [...w.id].reduce((s, ch) => (Math.imul(s, 31) + ch.charCodeAt(0)) | 0, 7);
    optics = opticsOf(w.record, { b: settings.b ?? undefined });
    uSeed.value = (seed >>> 0) % 997;
    uShell.value = w.shell;
    uVents.value = w.record.floor === 'rock' ? Math.min(1, w.record.vents) : 0;
    site = {
      spheres: w.station.spheres.map((p) => ({ east: p.east, north: p.north, z: w.shell - p.depth, r: p.r + w.station.wall })),
      collars: w.station.collars.map((c) => ({ east: c.east, north: c.north, z: w.shell - c.depth })),
      bore: w.bore, topZ: e.topZ, roof: e.topZ + 20,
    };
    fixedLamps = stationLamps(site);
    stationGroup.add(buildStationStub(site, e.ceilingAt, mats, fixedLamps));
    buildHall(e.topZ);
  }

  function buildHall(topZ: number) {
    const roof = topZ + 20, quay = topZ + 3;
    const basin = 40, rB = 20;
    const wall = new THREE.Mesh(upright(new THREE.CylinderGeometry(rB, rB, quay - (topZ - basin), 48, 4, true), (quay + topZ - basin) / 2), mats.wall);
    const bottom = new THREE.Mesh(new THREE.RingGeometry(6, rB, 48), mats.lining);
    bottom.position.z = topZ - basin;
    // The hall: walls and roof (no floor face: the quay has the pool in it).
    const boxGeo = new THREE.BoxGeometry(60, 30, roof - quay);
    boxGeo.setIndex(Array.from(boxGeo.index!.array).slice(0, 30));
    const box = new THREE.Mesh(boxGeo, mats.lining);
    box.position.z = (roof + quay) / 2;
    const deck = new THREE.Shape([new THREE.Vector2(-30, -15), new THREE.Vector2(30, -15), new THREE.Vector2(30, 15), new THREE.Vector2(-30, 15)]);
    deck.holes.push(new THREE.Path().absarc(0, 0, rB, 0, Math.PI * 2, true));
    const quayFloor = new THREE.Mesh(new THREE.ShapeGeometry(deck, 48), mats.steel);
    quayFloor.position.z = quay + 0.01;
    const edge = new THREE.Mesh(new THREE.TorusGeometry(rB + 0.3, 0.12, 6, 64), mats.yellow);
    edge.position.z = quay + 1.1; // the quay's rail
    const water = new THREE.Mesh(new THREE.CircleGeometry(rB, 64), surfMat);
    water.position.z = topZ;
    water.renderOrder = 11;
    hallGroup.add(wall, bottom, box, quayFloor, edge, water);
    for (const [x, y] of [[-12, -6], [12, -6], [-12, 6], [12, 6]]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(10, 0.5, 0.15), mats.strip);
      strip.position.set(x, y, roof - 0.3);
      hallGroup.add(strip);
    }
  }

  /** The shaft round height z: ice wall, lining rings every 6 m, the bell's rails, lamps every 25 m; wet and dry parts. */
  function buildShaft(z: number) {
    if (!well || !env || !site) return;
    clearGroup(shaftGroup);
    const span = 320, r = well.bore / 2;
    const wetTop = env.topZ - 40, dryBottom = env.topZ + 20, top = well.shell;
    const parts: [number, number][] = [[0, wetTop], [dryBottom, top]];
    const lo = z - span, hi = z + span;
    for (const [a, b] of parts) {
      const z0 = Math.max(a, lo), z1 = Math.min(b, hi);
      if (z1 <= z0) continue;
      const cyl = new THREE.Mesh(upright(new THREE.CylinderGeometry(r, r, z1 - z0, 40, Math.max(1, Math.round((z1 - z0) / 8)), true), (z0 + z1) / 2), mats.wall);
      shaftGroup.add(cyl);
      // Lining rings and rail brackets every 6 m; two rails.
      const ringGeo = new THREE.TorusGeometry(r - 0.15, 0.16, 5, 40);
      const k0 = Math.ceil(z0 / 6), k1 = Math.floor(z1 / 6);
      const rings = new THREE.InstancedMesh(ringGeo, mats.lining, Math.max(1, k1 - k0 + 1));
      const m = new THREE.Matrix4();
      let n = 0;
      for (let k = k0; k <= k1; k++) rings.setMatrixAt(n++, m.makeTranslation(0, 0, k * 6));
      rings.count = n;
      rings.frustumCulled = false;
      shaftGroup.add(rings);
      for (const s of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.5, z1 - z0), mats.steel);
        rail.position.set(s * 2.9, 0, (z0 + z1) / 2);
        const web = new THREE.Mesh(new THREE.BoxGeometry(r - 3.0, 0.12, z1 - z0), mats.lining);
        web.position.set(s * (2.9 + (r - 2.9) / 2), 0, (z0 + z1) / 2);
        shaftGroup.add(rail, web);
      }
      // The lamps' heads (their light is in the lamp list).
      for (const l of shaftLamps(site, z, z0, z1, span)) {
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.25), mats.lamp);
        head.position.set(l.p.x, l.p.y, l.p.z);
        shaftGroup.add(head);
      }
    }
    // The mouth: a flange ring over the ice's underside.
    const flange = new THREE.Mesh(new THREE.RingGeometry(r - 0.2, r + 3.2, 48), mats.lining);
    flange.position.z = -0.15;
    shaftGroup.add(flange);
  }

  /** Rebuild what follows the eye: the ceiling and floor patches (with icicles), the shaft's stretch. */
  function follow(e: V3) {
    if (!well || !env) return;
    const t0 = performance.now();
    const ceilVisible = e.z > -optics.reach * 1.6;
    ceiling.visible = ceilVisible;
    icicleMesh.visible = ceilVisible;
    const snap = 16;
    if (ceilVisible && (Math.abs(e.x - patchAt.ceil.x) > 28 || Math.abs(e.y - patchAt.ceil.y) > 28 || !(patchAt.ceil.x === patchAt.ceil.x))) {
      const cx = Math.round(e.x / snap) * snap, cy = Math.round(e.y / snap) * snap;
      patchAt.ceil.x = cx; patchAt.ceil.y = cy;
      const ca = env.ceilingAt;
      patchGeometry(ceiling, cx, cy, (x, y) => ca(x, y) + iceRelief(x, y, seed), well.bore / 2 + 0.1);
      stats.ceilingTris = (ceiling.geometry.index?.count ?? 0) / 3;
      const ics = icicles(cx, cy, Q.half * 0.8, seed, ca, Q.icicles).slice(0, MAX_ICICLES);
      const m = new THREE.Matrix4(), s = new THREE.Vector3(), p = new THREE.Vector3(), q = new THREE.Quaternion();
      ics.forEach((c, i) => {
        p.set(c.x, c.y, c.top);
        s.set(c.r, c.r, c.len);
        icicleMesh.setMatrixAt(i, m.compose(p, q, s));
      });
      icicleMesh.count = ics.length;
      icicleMesh.instanceMatrix.needsUpdate = true;
      stats.icicles = ics.length;
    }
    const fz = env.floorAt(e.x, e.y);
    const floorVisible = e.z - fz < optics.reach * 1.6;
    floorMesh.visible = floorVisible;
    if (floorVisible && (Math.abs(e.x - patchAt.floor.x) > 28 || Math.abs(e.y - patchAt.floor.y) > 28 || !(patchAt.floor.x === patchAt.floor.x))) {
      const cx = Math.round(e.x / snap) * snap, cy = Math.round(e.y / snap) * snap;
      patchAt.floor.x = cx; patchAt.floor.y = cy;
      const fa = env.floorAt;
      patchGeometry(floorMesh, cx, cy, (x, y) => fa(x, y) + floorRelief(x, y, seed), 0);
    }
    const nearShaft = Math.hypot(e.x, e.y) < 260 && e.z > -260;
    shaftGroup.visible = nearShaft;
    if (nearShaft && !(Math.abs(e.z - patchAt.shaft) < 120)) {
      patchAt.shaft = Math.round(e.z / 25) * 25;
      buildShaft(patchAt.shaft);
    }
    hallGroup.visible = e.z > env.topZ - 260 && Math.hypot(e.x, e.y) < 200;
    stationGroup.visible = e.z < 200;
    const ms = performance.now() - t0;
    if (ms > 0.05) stats.patchMs = ms;
  }

  // ---------- per frame ----------
  const vA = new THREE.Vector3(), vB = new THREE.Vector3(), qF = new THREE.Quaternion(), mF = new THREE.Matrix4(), mInv = new THREE.Matrix3();
  const rot = (q: [number, number, number, number], v: V3): V3 => {
    vA.set(v.x, v.y, v.z).applyQuaternion(qF.set(q[0], q[1], q[2], q[3]));
    return { x: vA.x, y: vA.y, z: vA.z };
  };
  function update(f: WaterFrame) {
    if (!well || !env || !site) return;
    frame.position.copy(f.origin);
    frame.quaternion.copy(f.q);
    frame.updateMatrixWorld(true);
    follow(f.eye);
    // The water's figures.
    optics = opticsOf(well.record, { b: settings.b ?? undefined });
    uLit.value.set(...optics.lit);
    uView.value.set(...optics.view);
    uB.value = optics.b;
    uG.value = settings.g; uIso.value = settings.iso; uFill.value = settings.fill;
    const wb = settings.wb ? whiteBalance(optics, f.subject) : [1, 1, 1];
    uGain.value.set(wb[0] * settings.exposure, wb[1] * settings.exposure, wb[2] * settings.exposure);
    vA.set(0, 0, 1).applyQuaternion(f.q);
    uUp.value.copy(vA);
    vB.set(0, 0, env.topZ).applyMatrix4(frame.matrixWorld);
    uTopD.value = vA.dot(vB);
    uEyeF.value.set(f.eye.x, f.eye.y, f.eye.z);
    uTime.value = f.t % 1e5;
    uVelF.value.set(f.vel.x, f.vel.y, f.vel.z);
    uPix.value = f.pixel;
    uSnow.value = settings.snow;
    // Snow sprites' axes: the camera's right and up (world; the snow's offset is added in the frame, so turned back).
    mInv.setFromMatrix4(mF.copy(frame.matrixWorld).invert());
    const right = vA.copy(f.forward).cross(f.up).normalize();
    uCamR.value.copy(right).applyMatrix3(mInv).normalize();
    uCamU.value.copy(vB.copy(right).cross(f.forward).normalize()).applyMatrix3(mInv).normalize();
    // Models.
    smackModel.visible = !!f.smack;
    if (f.smack) {
      smackModel.position.set(f.smack.p.x, f.smack.p.y, f.smack.p.z);
      smackModel.quaternion.set(f.smack.q[0], f.smack.q[1], f.smack.q[2], f.smack.q[3]);
    }
    bellModel.visible = f.bell !== null;
    if (f.bell !== null) bellModel.position.set(0, 0, f.bell);
    // The lamps: every one in the frame, the K that matter most to the eye.
    const all: Lamp[] = [];
    for (const l of fixedLamps) if (on[l.group]) all.push(l);
    if (on.shaft && Math.hypot(f.eye.x, f.eye.y) < 200) {
      all.push(...shaftLamps(site, f.eye.z, 0, env.topZ - 40, 140), ...shaftLamps(site, f.eye.z, env.topZ + 20, well.shell, 140));
    }
    if (f.smack && on.smack) {
      for (const l of SMACK_LAMPS) {
        const p = rot(f.smack.q, l.p), d = rot(f.smack.q, l.d);
        all.push({ ...l, p: { x: f.smack.p.x + p.x, y: f.smack.p.y + p.y, z: f.smack.p.z + p.z }, d, colour: LED, range: 150, group: 'smack' });
      }
    }
    if (f.bell !== null && on.bell) {
      for (const [x, y] of [[1.4, 0], [-1.4, 0]]) all.push({ p: { x, y, z: f.bell - 4.3 }, d: { x: 0, y: 0, z: -1 }, inner: 18, outer: 40, kW: FLOODS.bell, colour: LED, range: 120, group: 'bell' });
      all.push({ p: { x: 0, y: 1.4, z: f.bell + 4.3 }, d: { x: 0, y: 0, z: 1 }, inner: 22, outer: 45, kW: FLOODS.bell * 0.6, colour: LED, range: 100, group: 'bell' });
    }
    if (on.eye) {
      // The camera's own lamp, a metre and a half over the lens, along the view (frame axes).
      mInv.setFromMatrix4(mF.copy(frame.matrixWorld).invert());
      const fw = vA.copy(f.forward).applyMatrix3(mInv).normalize();
      const up = vB.copy(f.up).applyMatrix3(mInv).normalize();
      all.push({ p: { x: f.eye.x + up.x * 1.5, y: f.eye.y + up.y * 1.5, z: f.eye.z + up.z * 1.5 }, d: { x: fw.x, y: fw.y, z: fw.z }, inner: 14, outer: 30, kW: FLOODS.eye, colour: LED, range: 100, group: 'eye' });
    }
    const chosen = chooseLamps(all, f.eye, optics, K);
    stats.lamps = all.length;
    stats.chosen = chosen.map((l) => `${l.group} ${l.kW} kW`);
    const A = uLA.array as THREE.Vector4[], B = uLB.array as THREE.Vector4[], C = uLC.array as THREE.Vector4[];
    const d2 = new THREE.Vector3();
    chosen.forEach((l, i) => {
      vA.set(l.p.x, l.p.y, l.p.z).applyMatrix4(frame.matrixWorld);
      d2.set(l.d.x, l.d.y, l.d.z).applyQuaternion(f.q).normalize();
      const I = l.kW * LAMP_GAIN;
      A[i].set(vA.x, vA.y, vA.z, l.range);
      B[i].set(d2.x, d2.y, d2.z, Math.cos((l.outer * Math.PI) / 180));
      C[i].set(l.colour[0] * I, l.colour[1] * I, l.colour[2] * I, Math.cos((l.inner * Math.PI) / 180));
    });
    uN.value = chosen.length;
  }

  /** Rebuild at another quality (phones 'low'). */
  function quality(level: 'high' | 'low') {
    Q = WATER_QUALITY[level];
    stats.quality = level;
    K = Q.lamps; NS = Q.samples;
    // Every material's graph was built with the old counts: build them again.
    for (const m of built) m.needsUpdate = true;
    frame.remove(snowNear, snowFar);
    snowNear = buildSnow(Q.snowNear, SNOW.near, [0.002, 0.012], 1);
    snowFar = buildSnow(Q.snowFar, SNOW.far, [0.004, 0.025], 2);
    frame.add(snowNear, snowFar);
    stats.snow = Q.snowNear + Q.snowFar;
    patchAt.ceil.x = patchAt.floor.x = patchAt.shaft = NaN;
  }

  return {
    scene, frame, mats, settings, stats, on,
    setWell, update, quality,
    get well() { return well; },
    /** The water's optics now (space.ocean.optics). */
    get optics() { return optics; },
    WARM,
  };
}

export type Underwater = ReturnType<typeof createUnderwater>;
void clamp; void fract; void sqrt;
