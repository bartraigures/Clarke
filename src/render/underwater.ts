// Under the ice (docs/oceans.md stages O3, O3b): the water under an ice
// shell, drawn as its own scene in place of the main one whenever the eye is
// in a well's water (render/fx.ts renderScene): no sky, no planet, no sun.
// Every light is a lamp the game knows (render/watermath.ts): the smack's
// floods, the station's and the well foot's flood arrays, the shaft's lamps,
// the bell's, the moon-pool hall's, and the camera's own lamp.
//
// Generic: only the world's ocean record (clarity: the water's optics), the
// well's figures (sim/well.ts) and the ice and floor of the sim's water
// (sim/hydro.ts wellWater: ceilingAt, floorAt) are read. Nothing is Europa's.
//
// Two passes (fx.renderScene with an overlay):
//   1. The opaque scene. Each surface is lit by at most a few lamps chosen
//      for what the view looks at (6 on desktop, 4 on phones; the ice has its
//      own few, the lamps that reach it): soft spot cones, 1/r^2, the water's
//      toll per channel, the lamps' fill (light scattered round them), the
//      ice's translucent glow; then the water between it and the eye. It also
//      writes each pixel's distance (an MRT target, 'dist'). Marine snow is
//      drawn here too (additive, writing no distance).
//   2. The beams, at half resolution: one cone mesh per lamp (its back faces,
//      so each pixel the cone covers is drawn once), integrating the light the
//      water scatters towards the eye along the stretch of the view ray inside
//      that cone and short of the surface behind (pass 1's distance): clipped
//      analytically, then equi-angular samples. Added onto pass 1, then bloom.
// So the beams cost only where beams are, and the surfaces carry no beam loop.
//
// Textures: baked once, tiling (watermath.ts bakeIce 512 px, bakeFloor 256 px;
// about 0.4 s on first entering the water, 1.5 MB with mipmaps), sampled at three scales and
// rotations so they do not repeat, anchored in the well's frame: the ice's
// melt scallops, small scallops, brine channels and frozen bubbles; the
// floor's cobbles, sediment, stains and grain.
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import type { Well } from '../sim/well';
import type { WaterEnv } from '../sim/hydro';
import {
  CROSSTALK, FLOODS, LAMP_GAIN, LUMA, lampAt, LED, PHASE, SMACK_LAMPS, FILL, ICE_TILE, FLOOR_TILE, bakeFloor, bakeIce, cameraFor, chooseFor, chooseLamps, floorRelief, iceRelief, icicles,
  opticsOf, shaftLamps, stationLamps, type Lamp, type LampSite, type Optics, type V3,
} from './watermath';
import { buildBellStub, buildSmackStub, buildStationStub, poseSmack, type SmackPose, type WaterMats } from './oceanmodels';
import { hullSurface } from './ocean/paint';

/* eslint-disable @typescript-eslint/no-explicit-any */
type N = any;
const {
  Fn, If, Loop, abs, atan, attribute, cos, cross, dFdx, dFdy, dot, exp, float, instanceIndex, interleavedGradientNoise, length, max, min, mix, mod,
  modelWorldMatrix, normalWorld, normalize, positionLocal, positionWorld, pow, screenCoordinate, screenUV, select, sign, sin, smoothstep,
  sqrt, step, tan, texture, uint, uniformArray, varyingProperty, vec2, vec3, vec4,
} = TSL as any;
const uniform = TSL.uniform as any;

export interface WaterQuality {
  /** Lamps on a surface (general, and the ice's own), beams drawn, samples a beam pixel. */
  lamps: number;
  iceLamps: number;
  beams: number;
  samples: number;
  /** The beams' pass's resolution (share of the screen's). */
  beamScale: number;
  /** Marine snow: motes in the near box and the far box. */
  snowNear: number;
  snowFar: number;
  /** The ceiling's and floor's patches: cells a side, half-width (m). */
  cells: number;
  half: number;
  /** Icicles' share; the baked textures' size. */
  icicles: number;
  tex: number;
}
export const WATER_QUALITY: Record<'high' | 'low', WaterQuality> = {
  high: { lamps: 6, iceLamps: 4, beams: 12, samples: 6, beamScale: 0.4, snowNear: 5000, snowFar: 6000, cells: 130, half: 95, icicles: 1, tex: 512 },
  low: { lamps: 4, iceLamps: 3, beams: 6, samples: 4, beamScale: 0.4, snowNear: 2000, snowFar: 2500, cells: 80, half: 80, icicles: 0.4, tex: 512 },
};
const SNOW = { near: 16, far: 56, sinkMs: 0.0015 };
/** How far (m) from the station's spheres or the shaft its hardware is drawn; beyond a lamp's range by how much its lamps are still looked at. */
const STATION_SIGHT = 1500, LAMP_SIGHT = 120;
/** x wrapped into [0, box). */
const wrapIn = (x: number, box: number) => x - Math.floor(x / box) * box;
const BG_RADIUS = 600;
/** Light carried sideways through the ice's first metres (its scattering): a broad glow over the lit ice, taken once from its radiance where the view looks (uIceL), not per lamp. */
const ICE_SPREAD_K = 0.6;
/** The lit ice as a light from above on hardware: its radiance from its lamps (times its albedo), times this for the glow from inside it. */
const ICE_FILL = 3;
const MAX_SET = 8;

/** What the frame wants each frame (main.ts). */
export interface WaterFrame {
  /** The well frame's origin from the camera (m, world axes) and its axes as a quaternion (frame -> world). */
  origin: THREE.Vector3;
  q: THREE.Quaternion;
  /** The eye in the frame (m). */
  eye: V3;
  /** The camera's forward and up in world axes (for the eye's lamp, the snow's sprites and choosing lamps). */
  forward: THREE.Vector3;
  up: THREE.Vector3;
  /** The smack's pose in the frame (null: none in the water), the bell's height in the frame (null: none). */
  smack: { p: V3; q: [number, number, number, number]; pose?: Partial<SmackPose>; /** Her floods' brightness, 0 (off) .. 1 (full; the default). */ lamps?: number } | null;
  bell: number | null;
  /** Home time, s; the eye's velocity through the water (m/s, frame axes); the subject's distance (white balance, exposure). */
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
  const beamScene = new THREE.Scene();
  beamScene.background = new THREE.Color(0);
  const frame = new THREE.Group();
  frame.name = 'well-frame';
  scene.add(frame);
  /** The same frame in the overlay (beams and marine snow, drawn at the beams' resolution over pass 1). */
  const frameB = new THREE.Group();
  frameB.name = 'well-frame-overlay';
  beamScene.add(frameB);

  // ---------- uniforms ----------
  const mkSet = () => ({ A: uniformArray(Array.from({ length: MAX_SET }, () => new THREE.Vector4()), 'vec4'), B: uniformArray(Array.from({ length: MAX_SET }, () => new THREE.Vector4()), 'vec4'), C: uniformArray(Array.from({ length: MAX_SET }, () => new THREE.Vector4()), 'vec4'), n: uniform(0) });
  type Set = ReturnType<typeof mkSet>;
  const setS = mkSet(), setI = mkSet(), setSnow = mkSet();
  const uLit = uniform(new THREE.Vector3(0.3, 0.06, 0.02)), uView = uniform(new THREE.Vector3(0.3, 0.07, 0.03));
  const uB = uniform(0.025), uG = uniform(PHASE.g), uIso = uniform(PHASE.iso), uFill = uniform(FILL);
  const uUp = uniform(new THREE.Vector3(0, 0, 1)), uTopD = uniform(1e9);
  const uGain = uniform(new THREE.Vector3(1, 1, 1));
  /** What reaches the camera to what it records: white balance and exposure, then its channels' crosstalk (watermath.ts crosstalk). */
  const cam = (c: N) => { const g = c.mul(uGain); return mix(g, vec3(dot(g, vec3(...LUMA))), CROSSTALK); };
  const uShell = uniform(20000), uVents = uniform(0);
  const uEyeF = uniform(new THREE.Vector3()), uTime = uniform(0);
  /** Where the ceiling's and the floor's patches sit in the frame (m): their vertices are kept relative to it, so they
   *  stay exact in float32 tens of km from the well; the textures take it back to be anchored in the frame. */
  const uCeilOff = uniform(new THREE.Vector2()), uFloorOff = uniform(new THREE.Vector2());
  const uCamR = uniform(new THREE.Vector3(1, 0, 0)), uCamU = uniform(new THREE.Vector3(0, 1, 0)), uVelF = uniform(new THREE.Vector3());
  const uPix = uniform(1e-3), uSnow = uniform(1), uBeam = uniform(1);
  const uHall = uniform(new THREE.Vector3(1, 0.72, 0.45));
  /** The lit ice's glow as a light from above (underwater.ts update): its radiance (before the camera), its height along up (world), the lit patch's radius (m). */
  const uIceL = uniform(new THREE.Vector3()), uCeil = uniform(0), uIceR = uniform(30);
  /** The camera's exposure alone (lamp lenses: a clipped sensor is white whatever the balance). */
  const uExp = uniform(1);
  /** The dark water's own faint glow as recorded (light scattered many times from every lamp in the well): very dark navy. */
  const uNavy = uniform(new THREE.Vector3(0.0035, 0.009, 0.02));
  /** Pass 1's distances (render/fx.ts renderScene sets it). */
  const uDist = texture(new THREE.Texture());
  let distNow: THREE.Texture | null = null;
  const distTex = { get value() { return distNow; }, set value(t: THREE.Texture | null) { distNow = t; if (t) uDist.value = t; } };
  const settings = { exposure: 1, snow: 1, beams: 1, iceFill: 1, b: null as number | null, g: PHASE.g, iso: PHASE.iso, fill: FILL, wb: true };

  // ---------- baked textures ----------
  let iceTex: THREE.DataTexture, floorTex: THREE.DataTexture;
  const makeTex = (data: Uint8Array, n: number) => {
    const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const bake = () => {
    iceTex = makeTex(bakeIce(Q.tex), Q.tex);
    floorTex = makeTex(bakeFloor(Q.tex >> 1), Q.tex >> 1);
  };
  bake();
  const uIce = texture(iceTex!), uFloor = texture(floorTex!);

  // ---------- shader pieces ----------
  const PI4 = 4 * Math.PI;
  const hOf = (p: N) => dot(uUp, p).sub(uTopD);
  const share = (h0: N, h1: N) => max(h0.negate(), 0).add(max(h1.negate(), 0)).div(abs(h0).add(abs(h1)).add(1e-6));
  const phaseOf = (c: N) => {
    const g = uG, g2 = g.mul(g);
    const hgv = float(1).sub(g2).div(pow(max(float(1).add(g2).sub(g.mul(2).mul(c)), 1e-4), 1.5).mul(PI4));
    return mix(hgv, float(1 / PI4), uIso);
  };

  /** A set's lamps on a surface at P (normal Nn towards the eye's side; V eye to P): diffuse (wrapped), specular, the ice's glow. */
  function lightAt(set: Set, K: number, P: N, Nn: N, V: N, wrap: number, specPow: number, glow: boolean) {
    const diff = vec3(0).toVar(), spec = vec3(0).toVar(), sss = vec3(0).toVar();
    const hP = hOf(P).toVar();
    Loop(K, ({ i }: { i: N }) => {
      If(float(i).lessThan(set.n), () => {
        const A = set.A.element(i), B = set.B.element(i), C = set.C.element(i);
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
          // (Its broad spread tens of metres round comes once, from uIceL, not per lamp.)
          const wide = smoothstep(B.w.sub(0.3), C.w, cs);
          sss.addAssign(Iv.mul(wide.mul(max(nl.add(0.8), 0)).div(r2.add(6))));
        }
      });
    });
    return { diff, spec, sss };
  }

  /** Bend a normal by a height field H (m, towards the eye's side) over the surface (Mikkelsen's surface gradient). */
  function bump(n0: N, H: N) {
    const dpx = dFdx(positionWorld), dpy = dFdy(positionWorld);
    const r1 = cross(dpy, n0), r2 = cross(n0, dpx);
    const det = dot(dpx, r1);
    const grad = r1.mul(dFdx(H)).add(r2.mul(dFdy(H))).mul(sign(det));
    return normalize(abs(det).mul(n0).sub(grad).add(n0.mul(1e-12)));
  }
  const rot2 = (q: N, a: number) => vec2(q.x.mul(Math.cos(a)).sub(q.y.mul(Math.sin(a))), q.x.mul(Math.sin(a)).add(q.y.mul(Math.cos(a))));

  type Kind = 'ice' | 'wall' | 'icicle' | 'rock' | 'paint' | 'plain';
  interface MatOpts { colour?: number | [number, number, number]; spec?: number; emissive?: [number, number, number]; vertexColours?: boolean; side?: THREE.Side; surface?: () => { alb: N; H: N; spec: N } }
  const built: THREE.Material[] = [];

  /** One surface's material: its lamps and the water to the eye. */
  function waterMaterial(kind: Kind, o: MatOpts = {}): THREE.MeshBasicNodeMaterial {
    const mat = new THREE.MeshBasicNodeMaterial({ fog: false, side: o.side ?? THREE.DoubleSide });
    const col = o.colour === undefined ? new THREE.Color(0.7, 0.7, 0.7) : Array.isArray(o.colour) ? new THREE.Color(...o.colour) : new THREE.Color(o.colour);
    const base = vec3(col.r, col.g, col.b);
    const iceLike = kind === 'ice' || kind === 'wall' || kind === 'icicle';
    mat.colorNode = Fn(() => {
      const P = positionWorld.toVar();
      const d = length(P).toVar();
      const V = P.div(max(d, 1e-4)).toVar();
      const n0 = normalize(normalWorld).toVar();
      const nf = select(dot(n0, V).greaterThan(0), n0.negate(), n0).toVar();
      let N_: N = nf, alb: N = o.vertexColours ? attribute('color', 'vec3').mul(base) : base;
      let glow = false, wrap = 0, specPow = 0, specK: N = float(0), extra: N = vec3(0);
      const F = positionLocal;
      if (kind === 'ice' || kind === 'wall') {
        // Coordinates over the surface (m): the ceiling's x, y; the shaft's wall unrolled (round, then up).
        const q0 = (kind === 'ice' ? F.xy.add(uCeilOff) : vec2(atan(F.y, F.x).mul(6), F.z)).toVar();
        // A large, blurred sample first (strata, patches), whose figures warp and rescale the finer ones: no cells in rows.
        const s3 = uIce.sample(rot2(q0, 2.3).div(ICE_TILE * 9)).toVar();
        const q = q0.add(s3.zw.sub(0.5).mul(9)).toVar();
        const sc = mix(float(0.75), float(1.35), s3.x);
        const s1 = uIce.sample(q.div(sc.mul(ICE_TILE))).toVar();
        const s2 = uIce.sample(rot2(q, 1.1).div(ICE_TILE * 0.37).add(vec2(0.31, 0.57))).toVar();
        const chan = max(s1.z.mul(smoothstep(0.3, 0.6, s3.y)), s2.z.mul(0.5)).toVar();
        const H = s1.x.mul(0.12).add(s2.y.mul(0.05)).sub(chan.mul(0.04));
        N_ = bump(nf, H);
        const rel = kind === 'ice' ? attribute('relief', 'float') : float(2);
        const depthTint = kind === 'wall' ? smoothstep(0, uShell.mul(0.8), uShell.sub(F.z)) : float(1);
        // Frozen layering: bands with the depth of the hollows, broken up by the large sample.
        const band = smoothstep(0.35, 0.65, sin(rel.mul(3.1).add(s3.y.mul(5))).mul(0.5).add(0.5));
        const white = vec3(0.82, 0.9, 0.94), glass = vec3(0.42, 0.68, 0.82), grey = vec3(0.62, 0.64, 0.66);
        alb = mix(mix(grey, white, depthTint), glass, band.mul(0.35).add(float(1).sub(s1.x).mul(0.2))).mul(float(1).sub(chan.mul(0.35)));
        glow = true; wrap = 0.6; specPow = 0; // no per-lamp highlight on the ice (the frozen bubbles glint through the glow instead)
        specK = float(0);
        // Light inside the ice: turquoise, strongest in thin hanging lobes (little relief) and along brine channels.
        const thin = float(1).sub(smoothstep(0.5, 4, rel));
        extra = vec3(0.16, 0.78, 0.9).mul(float(0.8).add(thin.mul(0.9)).add(chan.mul(0.7)).add(band.mul(0.25)).add(s1.w.mul(1.5)));
      } else if (kind === 'icicle') {
        alb = vec3(0.66, 0.8, 0.9);
        glow = true; wrap = 0.6; specPow = 0;
        extra = vec3(0.14, 0.7, 0.92);
      } else if (kind === 'rock') {
        const q = F.xy.add(uFloorOff).toVar();
        const t1 = uFloor.sample(q.div(FLOOR_TILE)).toVar();
        const t2 = uFloor.sample(rot2(q, 0.9).div(FLOOR_TILE * 0.23)).toVar();
        const t3 = uFloor.sample(rot2(q, 2.1).div(FLOOR_TILE * 7)).toVar();
        const rockShare = smoothstep(0.5, 0.7, t3.y);
        const H = t1.x.mul(0.3).mul(rockShare).add(t2.x.mul(0.05)).add(t1.y.mul(0.25));
        N_ = bump(nf, H);
        const ooze = vec3(0.4, 0.38, 0.33).mul(float(0.75).add(t1.y.mul(0.4)).add(t2.w.mul(0.15)));
        const basalt = vec3(0.13, 0.125, 0.12).mul(float(0.7).add(t1.x.mul(0.6)));
        const ochre = smoothstep(0.62, 0.8, t3.z).mul(uVents), silica = smoothstep(0.62, 0.8, float(1).sub(t3.z)).mul(uVents).mul(0.7);
        alb = mix(mix(mix(ooze, basalt, rockShare.mul(t1.x)), vec3(0.5, 0.3, 0.13), ochre.mul(0.7)), vec3(0.72, 0.72, 0.68), silica);
        specPow = 20; specK = float(0.05);
      } else if (kind === 'paint') {
        specPow = 30; specK = float(o.spec ?? 0.18);
        // The models' paint (render/ocean/paint.ts): albedo, panel and rivet relief, specular per pixel.
        if (o.surface) { const sf = o.surface(); alb = sf.alb; N_ = bump(nf, sf.H); specK = sf.spec; specPow = 40; }
      } else {
        specPow = o.spec ? 40 : 0; specK = float(o.spec ?? 0);
      }
      const eyeWater = d.mul(share(uTopD.negate(), hOf(P)));
      const T = exp(uView.mul(eyeWater).negate()).toVar();
      const out = vec3(0).toVar();
      const albV = alb.toVar(), NV = N_.toVar(), extraV = extra.toVar();
      // Beyond what the water lets through (green under 0.4%), the lamps are not looked at: only the navy.
      If(T.y.greaterThan(0.004), () => {
      const L = lightAt(iceLike ? setI : setS, iceLike ? Q.iceLamps : Q.lamps, P, NV, V, wrap, specPow, glow);
      let c: N = albV.mul(1 / Math.PI).mul(L.diff);
      if (specPow > 0) c = c.add(L.spec.mul(specK));
      if (glow) c = c.add(L.sss.add(uIceL.mul(ICE_SPREAD_K)).mul(extraV).mul(0.8));
      if (!iceLike) {
        // The lit ice overhead as a broad light from above (a disc of radius uIceR at the ceiling's height): white paint near the ice reads pale.
        const h = max(uCeil.sub(dot(uUp, P)), 0.5);
        const E = uIceL.mul(Math.PI).mul(uIceR.mul(uIceR).div(h.mul(h).add(uIceR.mul(uIceR)))).mul(exp(uLit.mul(h).negate()));
        c = c.add(albV.mul(1 / Math.PI).mul(E).mul(dot(NV, uUp).mul(0.5).add(0.5)));
      }
      if (o.emissive) c = c.add(vec3(...o.emissive));
      out.assign(cam(c.mul(T)));
      });
      return vec4(out.add(uNavy.mul(float(1).sub(T.y))), 1);
    })();
    built.push(mat);
    return mat;
  }

  /** Lamp lenses, portholes, light strips: their own light through the water. */
  function glowMaterial(rgb: [number, number, number]): THREE.MeshBasicNodeMaterial {
    const mat = new THREE.MeshBasicNodeMaterial({ fog: false });
    mat.colorNode = Fn(() => {
      const P = positionWorld, d = length(P);
      const ew = d.mul(share(uTopD.negate(), hOf(P)));
      // A bright source clips the camera's sensor in every channel: the core stays nearly white while green gets through.
      const T = exp(uView.mul(ew).negate());
      const lens = rgb[0] > 5 ? vec3(...rgb).mul(T.y).mul(uExp) : cam(vec3(...rgb).mul(T)); // lamp lenses clip white; portholes and strips keep their colour
      return vec4(lens.add(uNavy.mul(float(1).sub(T.y))), 1);
    })();
    built.push(mat);
    return mat;
  }

  const mats: WaterMats = {
    ice: waterMaterial('ice', { side: THREE.FrontSide }), // seen from below only (the patch's triangles face down)
    wall: waterMaterial('wall'),
    icicle: waterMaterial('icicle'),
    rock: waterMaterial('rock'),
    paint: waterMaterial('paint', { colour: [0.8, 0.8, 0.78], vertexColours: true }),
    white: waterMaterial('paint', { colour: [0.82, 0.82, 0.8] }),
    dark: waterMaterial('plain', { colour: [0.16, 0.16, 0.17], spec: 0.3 }),
    steel: waterMaterial('plain', { colour: [0.45, 0.46, 0.47], spec: 0.25 }),
    yellow: waterMaterial('plain', { colour: [0.85, 0.62, 0.08] }),
    lining: waterMaterial('paint', { colour: [0.55, 0.57, 0.58] }),
    lamp: glowMaterial([6, 6, 6]),
    porthole: glowMaterial([2.2, 1.45, 0.8]),
    viewport: glowMaterial([0.6, 0.4, 0.24]),
    strip: glowMaterial([5, 4.2, 3.4]),
    throat: glowMaterial([2.6, 2.5, 2.3]),
    hull: waterMaterial('paint', { surface: hullSurface }),
  };

  // ---------- the water round the eye: black (what the beams do not light), at 600 m for the distance target ----------
  const bgMat = new THREE.MeshBasicNodeMaterial({ fog: false, side: THREE.BackSide, depthWrite: false });
  bgMat.colorNode = vec4(uNavy, 1);
  built.push(bgMat);
  const bg = new THREE.Mesh(new THREE.SphereGeometry(BG_RADIUS, 16, 8), bgMat);
  bg.name = 'water-around';
  bg.frustumCulled = false;
  bg.renderOrder = 10;
  scene.add(bg);

  // ---------- the hall's water surface (opaque: dark water seen from above, Snell's window from below) ----------
  const surfMat = new THREE.MeshBasicNodeMaterial({ fog: false, side: THREE.DoubleSide });
  surfMat.colorNode = Fn(() => {
    const P = positionWorld, d = length(P), V = P.div(max(d, 1e-4));
    const c = dot(uUp, V).abs();
    const fromBelow = uTopD.greaterThan(0);
    const window = smoothstep(0.62, 0.7, c);
    const below = uHall.mul(window).mul(0.35).mul(exp(uView.mul(d).negate()));
    const fres = float(0.02).add(pow(float(1).sub(c), 5).mul(0.98));
    const above = uHall.mul(fres.mul(0.5).add(0.01));
    return vec4(cam(select(fromBelow, below, above)), 1);
  })();
  built.push(surfMat);

  // ---------- the beams (pass 2): a cone mesh per lamp ----------
  // Unit cone: apex at the origin, axis +z, base radius 1 at z = 1 (scaled per lamp).
  const coneGeo = new THREE.ConeGeometry(1, 1, 28, 1, false);
  coneGeo.rotateX(-Math.PI / 2);
  coneGeo.translate(0, 0, 0.5);
  interface Beam { mesh: THREE.Mesh; A: N; B: N; C: N }
  const beams: Beam[] = [];
  function beamMaterial() {
    const uA = uniform(new THREE.Vector4()), uBv = uniform(new THREE.Vector4()), uC = uniform(new THREE.Vector4());
    const mat = new THREE.MeshBasicNodeMaterial({ fog: false, side: THREE.BackSide, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
    mat.colorNode = Fn(() => {
      const V = normalize(positionWorld).toVar();
      const tMax = uDist.sample(screenUV).x.toVar();
      const A = uA, B = uBv, C = uC;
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
      // The water on the ray: under the hall's surface.
      const he = uTopD.negate(), uv = dot(uUp, V);
      const uvs = select(abs(uv).lessThan(1e-5), float(1e-5), uv);
      const tw = he.negate().div(uvs);
      const w0 = select(uvs.lessThan(0), max(tw, 0), float(0)), w1 = select(uvs.greaterThan(0), tw, float(1e6));
      t0.assign(max(max(t0, tc.sub(half)), w0));
      t1.assign(min(min(t1, tc.add(half)), min(w1, tMax)));
      const out = vec3(0).toVar();
      If(t1.greaterThan(t0).and(R2.greaterThan(h2)), () => {
        const jit = interleavedGradientNoise(screenCoordinate.xy);
        const h = max(sqrt(max(h2, 0)), 0.05).toVar();
        const ta = atan(t0.sub(tc).div(h), float(1)).toVar(), tb = atan(t1.sub(tc).div(h), float(1)).toVar();
        const hA = hOf(A.xyz).toVar();
        const s = vec3(0).toVar();
        const NS = Q.samples;
        Loop(NS, ({ i: j }: { i: N }) => {
          const th = mix(ta, tb, float(j).add(jit).div(NS));
          const t = tc.add(h.mul(tan(th)));
          const q = V.mul(t);
          const w = q.sub(A.xyz), r = max(length(w), 1e-3), u = w.div(r);
          const sp = smoothstep(B.w, C.w, dot(u, D));
          const hq = hOf(q);
          s.addAssign(exp(uLit.mul(r.mul(share(hA, hq))).add(uView.mul(t.mul(share(he, hq)))).negate()).mul(sp.mul(phaseOf(dot(u, V.negate())))));
        });
        out.assign(C.xyz.mul(s).mul(tb.sub(ta).div(h.mul(NS))).mul(uB).mul(uBeam));
      });
      return vec4(cam(out), 1);
    })();
    built.push(mat);
    return { mat, A: uA, B: uBv, C: uC };
  }
  function makeBeams(n: number) {
    for (const b of beams) beamScene.remove(b.mesh);
    beams.length = 0;
    for (let i = 0; i < n; i++) {
      const m = beamMaterial();
      const mesh = new THREE.Mesh(coneGeo, m.mat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.name = 'beam';
      beamScene.add(mesh);
      beams.push({ mesh, A: m.A, B: m.B, C: m.C });
    }
  }
  makeBeams(Q.beams);

  // ---------- marine snow (pass 1, additive, writing no distance) ----------
  /** Each snow box's eye, wrapped into the box on the CPU (float64), so the motes stay exact far from the well. */
  const snowWrap: { u: ReturnType<typeof uniform>; box: number }[] = [];
  function buildSnow(count: number, box: number, size: [number, number], salt: number): THREE.Mesh {
    const uWrap = uniform(new THREE.Vector3());
    snowWrap.push({ u: uWrap, box });
    const pcg = (x: N) => {
      const st = x.mul(uint(747796405)).add(uint(2891336453));
      const word = st.shiftRight(st.shiftRight(uint(28)).add(uint(4))).bitXor(st).mul(uint(277803737));
      return word.shiftRight(uint(22)).bitXor(word);
    };
    const unit = (h: N) => float(h.shiftRight(uint(8))).mul(1 / 16777216);
    const vCol = varyingProperty('vec3', `vSnowCol${salt}`), vUV = varyingProperty('vec2', `vSnowUV${salt}`), vDist = varyingProperty('float', `vSnowD${salt}`);
    const SNOW_AMB = vec3(0.0008, 0.0025, 0.004); // the dark water's glow on a mote: faint snow everywhere
    const mat = new THREE.MeshBasicNodeMaterial({ fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    mat.positionNode = Fn(() => {
      const h0 = pcg(uint(instanceIndex).add(uint(salt * 7919))).toVar();
      const h1 = pcg(h0), h2 = pcg(h1), h3 = pcg(h2), h4 = pcg(h3);
      const base = vec3(unit(h1), unit(h2), unit(h3)).mul(box);
      const tt = uTime;
      const drift = vec3(sin(tt.mul(0.05).add(unit(h4).mul(40))).mul(0.15), cos(tt.mul(0.04).add(unit(h4).mul(31))).mul(0.15), tt.mul(-SNOW.sinkMs).mod(box));
      // The mesh sits at the eye (set each frame): its local position is the mote's offset from the eye.
      const rel = mod(base.add(drift).sub(uWrap).add(box / 2), float(box)).sub(box / 2).toVar();
      const pF = rel;
      const pW = modelWorldMatrix.mul(vec4(pF, 1)).xyz.toVar();
      const d = max(length(pW), 0.05).toVar();
      const s = mix(float(size[0]), float(size[1]), pow(unit(h0), 3)).toVar();
      const Ls = vec3(0).toVar();
      const hP = hOf(pW);
      Loop(MAX_SET, ({ i }: { i: N }) => {
        If(float(i).lessThan(setSnow.n), () => {
          const A = setSnow.A.element(i), B = setSnow.B.element(i), C = setSnow.C.element(i);
          const w = pW.sub(A.xyz), r2 = max(dot(w, w), 0.09), r = sqrt(r2), u = w.div(r);
          const sp = smoothstep(B.w, C.w, dot(u, B.xyz));
          Ls.addAssign(C.xyz.mul(exp(uLit.mul(r.mul(share(hOf(A.xyz), hP))).negate())).mul(sp.mul(phaseOf(dot(u, pW.negate().div(d)))).div(r2)));
        });
      });
      const T = exp(uView.mul(d.mul(share(uTopD.negate(), hP))).negate());
      const rDraw = max(s, uPix.mul(d).mul(1.2));
      const cover = s.div(rDraw).mul(s.div(rDraw));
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
      vCol.assign(Ls.mul(T).add(SNOW_AMB).mul(cover).mul(dim).mul(uSnow).mul(inWater).mul(5));
      vDist.assign(d);
      vUV.assign(corner.xy);
      return rel.add(ax.mul(corner.x).mul(len).add(ay.mul(corner.y).mul(rDraw)));
    })();
    // Drawn in the overlay: hidden behind whatever pass 1 drew nearer (its distance target).
    mat.colorNode = Fn(() => vec4(cam(vCol.mul(exp(dot(vUV, vUV).mul(-3)))).mul(step(vDist, uDist.sample(screenUV).x)), 1))();
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geo.instanceCount = count;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 12;
    mesh.name = 'marine-snow';
    (mat as THREE.Material).depthTest = false;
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
  const icicleGeo = new THREE.ConeGeometry(1, 1, 7, 3);
  icicleGeo.rotateX(-Math.PI / 2); // axis along z: the tip (at +y) to z = -0.5
  icicleGeo.translate(0, 0, -0.5); // base at 0, tip at -1 (scaled by the icicle's length)
  const MAX_ICICLES = 3000;
  /** How long an icicle may hang at (x, y): none in the shaft's mouth, short ones only over the station (it must not hang into it). */
  const icicleRoom = (x: number, y: number): number => {
    if (Math.hypot(x, y) < (well ? well.bore / 2 + 5 : 9)) return 0;
    if (site) {
      for (const q of site.spheres) if (Math.hypot(x - q.east, y - q.north) < q.r + 10) return 1.2;
      const e0 = Math.min(...site.spheres.map((q) => q.east)) - 6, e1 = Math.max(...site.spheres.map((q) => q.east)) + 6;
      const n0 = site.spheres[0]?.north ?? 0;
      if (x > e0 && x < e1 && Math.abs(y - n0) < 9) return 1.2;
    }
    return 99;
  };
  const icicleMesh = new THREE.InstancedMesh(icicleGeo, mats.icicle, MAX_ICICLES);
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
  frameB.add(snowNear, snowFar);

  function clearGroup(g: THREE.Object3D) {
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
    g.clear();
  }
  function upright(g: THREE.BufferGeometry, z: number): THREE.BufferGeometry {
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, z);
    return g;
  }
  /** A patch round (cx, cy): cells finer near the middle (where the eye is) and coarser out to the edge; `relief` (m) kept as an attribute. */
  function patchGeometry(mesh: THREE.Mesh, cx: number, cy: number, z: (x: number, y: number) => number, hole: number, relief?: (x: number, y: number) => number) {
    const n = Q.cells, half = Q.half;
    const at = (i: number) => { const u = (2 * i) / n - 1; return half * Math.sign(u) * Math.pow(Math.abs(u), 1.5); };
    const pos = new Float32Array((n + 1) * (n + 1) * 3), rel = new Float32Array((n + 1) * (n + 1));
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const x = cx + at(i), y = cy + at(j), k = j * (n + 1) + i;
        const r = relief ? relief(x, y) : 0;
        pos[k * 3] = x - cx; pos[k * 3 + 1] = y - cy; pos[k * 3 + 2] = z(x, y) + r; // relative to the patch's middle (float32 far out)
        rel[k] = r;
      }
    }
    // Cells nearest the middle (where the eye is) first, so the GPU's depth test throws away most of what the
    // lobes hide behind them before it is shaded (the relief folds the ice over itself at a low angle).
    const cellsIn: [number, number][] = [];
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const mx = cx + (at(i) + at(i + 1)) / 2, my = cy + (at(j) + at(j + 1)) / 2;
        if (hole > 0 && Math.hypot(mx, my) < hole) continue;
        cellsIn.push([j * n + i, Math.max(Math.abs(2 * i + 1 - n), Math.abs(2 * j + 1 - n))]);
      }
    }
    cellsIn.sort((p, q) => p[1] - q[1]);
    const idx = new Uint32Array(cellsIn.length * 6);
    cellsIn.forEach(([k], m) => {
      const i = k % n, j = (k - i) / n;
      const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
      idx.set([a, c, b, b, c, d], m * 6);
    });
    mesh.geometry.dispose();
    const g = (mesh.geometry = new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('relief', new THREE.BufferAttribute(rel, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    mesh.position.set(cx, cy, 0);
  }

  let well: Well | null = null, env: WaterEnv | null = null, optics: Optics = opticsOf({ clarity: 40 }), site: LampSite | null = null;
  let fixedLamps: Lamp[] = [];
  let seed = 0;
  const patchAt = { ceil: { x: NaN, y: NaN }, floor: { x: NaN, y: NaN }, shaft: NaN };
  /** What is drawn, for measuring each part's cost (space.ocean.parts). */
  const parts = { beams: true, snow: true, ceiling: true, icicles: true, floor: true, shaft: true, station: true, hall: true };
  const on: Record<LampGroup, boolean> = { smack: true, station: true, foot: true, shaft: true, bell: true, hall: true, eye: true };
  const stats = { lamps: 0, surface: [] as string[], ice: [] as string[], beams: 0, ceilingTris: 0, icicles: 0, snow: Q.snowNear + Q.snowFar, patchMs: 0, quality: small ? 'low' : 'high', gain: [1, 1, 1], exposure: 1 };

  /** Within d m (horizontally) of the station's spheres or the shaft's axis. */
  function nearSite(e: V3, d: number): boolean {
    if (Math.hypot(e.x, e.y) < d) return true;
    return !!site?.spheres.some((q) => Math.hypot(e.x - q.east, e.y - q.north) < d + q.r);
  }

  function setWell(w: Well | null, e: WaterEnv | null) {
    if (w === well) return;
    well = w; env = e;
    clearGroup(stationGroup); clearGroup(shaftGroup); clearGroup(hallGroup);
    patchAt.ceil.x = patchAt.floor.x = patchAt.shaft = NaN;
    if (!w || !e) return;
    seed = [...w.id].reduce((s, ch) => (Math.imul(s, 31) + ch.charCodeAt(0)) | 0, 7);
    optics = opticsOf(w.record, { b: settings.b ?? undefined });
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
    const boxGeo = new THREE.BoxGeometry(60, 30, roof - quay);
    boxGeo.setIndex(Array.from(boxGeo.index!.array).slice(0, 30));
    const box = new THREE.Mesh(boxGeo, mats.lining);
    box.position.z = (roof + quay) / 2;
    const deck = new THREE.Shape([new THREE.Vector2(-30, -15), new THREE.Vector2(30, -15), new THREE.Vector2(30, 15), new THREE.Vector2(-30, 15)]);
    deck.holes.push(new THREE.Path().absarc(0, 0, rB, 0, Math.PI * 2, true));
    const quayFloor = new THREE.Mesh(new THREE.ShapeGeometry(deck, 48), mats.steel);
    quayFloor.position.z = quay + 0.01;
    const edge = new THREE.Mesh(new THREE.TorusGeometry(rB + 0.3, 0.12, 6, 64), mats.yellow);
    edge.position.z = quay + 1.1;
    const water = new THREE.Mesh(new THREE.CircleGeometry(rB, 64), surfMat);
    water.position.z = topZ;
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
      shaftGroup.add(new THREE.Mesh(upright(new THREE.CylinderGeometry(r, r, z1 - z0, 40, Math.max(1, Math.round((z1 - z0) / 8)), true), (z0 + z1) / 2), mats.wall));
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
      for (const l of shaftLamps(site, z, z0, z1, span)) {
        const head = new THREE.Mesh(new THREE.CircleGeometry(0.28, 12), mats.lamp);
        head.position.set(l.p.x, l.p.y, l.p.z);
        head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(l.d.x, l.d.y, l.d.z));
        shaftGroup.add(head);
      }
    }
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
    if (ceilVisible && (Math.abs(e.x - patchAt.ceil.x) > 20 || Math.abs(e.y - patchAt.ceil.y) > 20 || !(patchAt.ceil.x === patchAt.ceil.x))) {
      const cx = Math.round(e.x / snap) * snap, cy = Math.round(e.y / snap) * snap;
      patchAt.ceil.x = cx; patchAt.ceil.y = cy;
      const ca = env.ceilingAt;
      patchGeometry(ceiling, cx, cy, ca, well.bore / 2 + 0.1, (x, y) => iceRelief(x, y, seed));
      uCeilOff.value.set(cx, cy);
      stats.ceilingTris = (ceiling.geometry.index?.count ?? 0) / 3;
      const ics = icicles(cx, cy, Q.half * 0.8, seed, ca, Q.icicles, icicleRoom).slice(0, MAX_ICICLES);
      const m = new THREE.Matrix4(), s = new THREE.Vector3(), p = new THREE.Vector3(), q = new THREE.Quaternion();
      ics.forEach((c, i) => {
        p.set(c.x - cx, c.y - cy, c.top); // relative to the patch (the mesh sits at its middle)
        s.set(c.r, c.r, c.len);
        icicleMesh.setMatrixAt(i, m.compose(p, q, s));
      });
      icicleMesh.position.set(cx, cy, 0);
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
      uFloorOff.value.set(cx, cy);
    }
    const nearShaft = Math.hypot(e.x, e.y) < 260 && e.z > -260;
    shaftGroup.visible = nearShaft;
    if (nearShaft && !(Math.abs(e.z - patchAt.shaft) < 120)) {
      patchAt.shaft = Math.round(e.z / 25) * 25;
      buildShaft(patchAt.shaft);
    }
    hallGroup.visible = e.z > env.topZ - 260 && Math.hypot(e.x, e.y) < 200;
    // The station (and the well foot's ring) only within sight: none of it can show through more than a few hundred m of water.
    stationGroup.visible = e.z < 200 && nearSite(e, STATION_SIGHT);
    const ms = performance.now() - t0;
    if (ms > 0.05) stats.patchMs = ms;
  }

  // ---------- per frame ----------
  const vA = new THREE.Vector3(), vB = new THREE.Vector3(), qF = new THREE.Quaternion(), mF = new THREE.Matrix4(), mInv = new THREE.Matrix3();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const rot = (q: [number, number, number, number], v: V3): V3 => {
    vA.set(v.x, v.y, v.z).applyQuaternion(qF.set(q[0], q[1], q[2], q[3]));
    return { x: vA.x, y: vA.y, z: vA.z };
  };
  /** Load lamps into a uniform set (world positions from the frame's). */
  function load(set: Set, lamps: readonly Lamp[], qFrame: THREE.Quaternion) {
    const A = set.A.array as THREE.Vector4[], B = set.B.array as THREE.Vector4[], C = set.C.array as THREE.Vector4[];
    lamps.forEach((l, i) => {
      vA.set(l.p.x, l.p.y, l.p.z).applyMatrix4(frame.matrixWorld);
      vB.set(l.d.x, l.d.y, l.d.z).applyQuaternion(qFrame).normalize();
      const I = l.kW * LAMP_GAIN;
      A[i].set(vA.x, vA.y, vA.z, l.range);
      B[i].set(vB.x, vB.y, vB.z, Math.cos((l.outer * Math.PI) / 180));
      C[i].set(l.colour[0] * I, l.colour[1] * I, l.colour[2] * I, Math.cos((l.inner * Math.PI) / 180));
    });
    set.n.value = lamps.length;
  }
  /** How far a lamp's beam goes before it meets ice, floor or a station sphere (m, up to its range). */
  function beamReach(l: Lamp): number {
    if (!env) return l.range;
    let t = 1.5;
    while (t < l.range) {
      const f = env.free(l.p.x + l.d.x * t, l.p.y + l.d.y * t, l.p.z + l.d.z * t);
      if (f < 0.3 && t > 3) return t + 2;
      t += Math.max(1, f * 0.8);
    }
    return l.range;
  }
  const reachCache = new WeakMap<Lamp, number>();

  function update(f: WaterFrame) {
    if (!well || !env || !site) return;
    frame.position.copy(f.origin);
    frame.quaternion.copy(f.q);
    frame.updateMatrixWorld(true);
    frameB.position.copy(f.origin);
    frameB.quaternion.copy(f.q);
    frameB.updateMatrixWorld(true);
    follow(f.eye);
    ceiling.visible &&= parts.ceiling; icicleMesh.visible &&= parts.icicles; floorMesh.visible &&= parts.floor;
    shaftGroup.visible &&= parts.shaft; stationGroup.visible &&= parts.station; hallGroup.visible &&= parts.hall;
    snowNear.visible = snowFar.visible = parts.snow;
    optics = opticsOf(well.record, { b: settings.b ?? undefined });
    uLit.value.set(...optics.lit);
    uView.value.set(...optics.view);
    uB.value = optics.b;
    uG.value = settings.g; uIso.value = settings.iso; uFill.value = settings.fill;
    const cam = cameraFor(optics, f.subject);
    const g = settings.wb ? cam.gain : [1, 1, 1];
    const ex = cam.exposure * settings.exposure;
    stats.gain = g.map((x) => Math.round(x * 100) / 100); stats.exposure = Math.round(ex * 100) / 100;
    uGain.value.set(g[0] * ex, g[1] * ex, g[2] * ex);
    uExp.value = ex;
    vA.set(0, 0, 1).applyQuaternion(f.q);
    uUp.value.copy(vA);
    vB.set(0, 0, env.topZ).applyMatrix4(frame.matrixWorld);
    uTopD.value = vA.dot(vB);
    uEyeF.value.set(f.eye.x, f.eye.y, f.eye.z);
    for (const sm of [snowNear, snowFar]) sm.position.set(f.eye.x, f.eye.y, f.eye.z);
    for (const w of snowWrap) (w.u.value as THREE.Vector3).set(wrapIn(f.eye.x, w.box), wrapIn(f.eye.y, w.box), wrapIn(f.eye.z, w.box));
    uTime.value = f.t % 1e5;
    uVelF.value.set(f.vel.x, f.vel.y, f.vel.z);
    uPix.value = f.pixel / Q.beamScale; // the snow is drawn at the overlay's resolution
    uSnow.value = settings.snow;
    uBeam.value = settings.beams;
    mInv.setFromMatrix4(mF.copy(frame.matrixWorld).invert());
    const right = vA.copy(f.forward).cross(f.up).normalize();
    uCamR.value.copy(right).applyMatrix3(mInv).normalize();
    uCamU.value.copy(vB.copy(right).cross(f.forward).normalize()).applyMatrix3(mInv).normalize();
    const fwF = vA.copy(f.forward).applyMatrix3(mInv).normalize();
    const fw = { x: fwF.x, y: fwF.y, z: fwF.z };
    const upF = vB.copy(f.up).applyMatrix3(mInv).normalize();
    const upv = { x: upF.x, y: upF.y, z: upF.z };
    // Models.
    smackModel.visible = !!f.smack;
    if (f.smack) {
      smackModel.position.set(f.smack.p.x, f.smack.p.y, f.smack.p.z);
      smackModel.quaternion.set(f.smack.q[0], f.smack.q[1], f.smack.q[2], f.smack.q[3]);
      if (f.smack.pose) poseSmack(smackModel, f.smack.pose);
    }
    bellModel.visible = f.bell !== null;
    if (f.bell !== null) bellModel.position.set(0, 0, f.bell);
    // Every lamp in play, in the frame.
    const all: Lamp[] = [];
    // The station's and the well foot's lamps only within their reach of what the view looks at (none tens of km out).
    for (const l of fixedLamps) if (on[l.group] && Math.hypot(l.p.x - f.eye.x, l.p.y - f.eye.y, l.p.z - f.eye.z) < l.range + LAMP_SIGHT) all.push(l);
    if (on.shaft && Math.hypot(f.eye.x, f.eye.y) < 200) {
      all.push(...shaftLamps(site, f.eye.z, 0, env.topZ - 40, 140), ...shaftLamps(site, f.eye.z, env.topZ + 20, well.shell, 140));
    }
    if (f.smack && on.smack && (f.smack.lamps ?? 1) > 0) {
      const lg = f.smack.lamps ?? 1;
      for (const l of SMACK_LAMPS) {
        const p = rot(f.smack.q, l.p), d = rot(f.smack.q, l.d);
        all.push({ ...l, kW: l.kW * lg, p: { x: f.smack.p.x + p.x, y: f.smack.p.y + p.y, z: f.smack.p.z + p.z }, d, colour: LED, range: 90, group: 'smack' });
      }
    }
    if (f.bell !== null && on.bell) {
      for (const [x, y] of [[1.4, 0], [-1.4, 0]]) all.push({ p: { x, y, z: f.bell - 4.3 }, d: { x: 0, y: 0, z: -1 }, inner: 18, outer: 40, kW: FLOODS.bell, colour: LED, range: 80, group: 'bell' });
      all.push({ p: { x: 0, y: 1.4, z: f.bell + 4.3 }, d: { x: 0, y: 0, z: 1 }, inner: 22, outer: 45, kW: FLOODS.bell * 0.6, colour: LED, range: 70, group: 'bell' });
    }
    if (on.eye) all.push({ p: { x: f.eye.x + upv.x * 1.5, y: f.eye.y + upv.y * 1.5, z: f.eye.z + upv.z * 1.5 }, d: fw, inner: 14, outer: 30, kW: FLOODS.eye, colour: LED, range: 60, group: 'eye' });
    stats.lamps = all.length;
    // Points the view looks at: along the view, and on the ice over them.
    const e = f.eye, pts: V3[] = [], icePts: V3[] = [];
    for (const s of [5, 12, 22, 36, 55]) {
      const p = { x: e.x + fw.x * s, y: e.y + fw.y * s, z: e.z + fw.z * s };
      pts.push(p);
      icePts.push({ x: p.x, y: p.y, z: env.ceilingAt(p.x, p.y) - 0.5 });
    }
    if (f.smack) pts.push(f.smack.p);
    const S = chooseFor(all, pts, optics, Q.lamps);
    const I = chooseFor(all, icePts, optics, Q.iceLamps, (l) => l.d.z > -0.5 || l.group === 'shaft');
    const near = chooseLamps(all, e, optics, MAX_SET);
    load(setS, S, f.q); load(setI, I, f.q); load(setSnow, near, f.q);
    if (!parts.beams) beams.forEach((b) => (b.mesh.visible = false));
    stats.surface = S.map((l) => `${l.group} ${l.kW}`); stats.ice = I.map((l) => `${l.group} ${l.kW}`);
    // The lit ice overhead as a light (its radiance where the view looks, and over the eye): its chosen lamps on it, its albedo, its inner glow.
    {
      const over = [...icePts, { x: e.x, y: e.y, z: env.ceilingAt(e.x, e.y) - 0.5 }];
      const Lr = [0, 0, 0];
      for (const q of over) for (const l of I) { const L = lampAt(l, q, optics); Lr[0] += L[0]; Lr[1] += L[1]; Lr[2] += L[2]; }
      const k = (0.8 / Math.PI) * ICE_FILL * settings.iceFill / over.length; // albedo, plus the glow from inside
      uIceL.value.set(Lr[0] * k, Lr[1] * k, Lr[2] * k);
      vA.set(0, 0, env.ceilingAt(e.x, e.y)).applyMatrix4(frame.matrixWorld);
      uCeil.value = uUp.value.dot(vA);
    }
    // Beams: the lamps that matter most to the eye, each its cone.
    const bl = chooseLamps(all, e, optics, beams.length);
    stats.beams = bl.length;
    beams.forEach((b, i) => {
      const l = bl[i];
      b.mesh.visible = !!l && settings.beams > 0 && parts.beams;
      if (!l) return;
      let L = reachCache.get(l);
      if (L === undefined || l.group === 'smack' || l.group === 'eye' || l.group === 'bell') { L = beamReach(l); if (l.group !== 'smack' && l.group !== 'eye' && l.group !== 'bell') reachCache.set(l, L); }
      vA.set(l.p.x, l.p.y, l.p.z).applyMatrix4(frame.matrixWorld);
      vB.set(l.d.x, l.d.y, l.d.z).applyQuaternion(f.q).normalize();
      const R = L * Math.tan((Math.min(80, l.outer) * Math.PI) / 180) * 1.06;
      b.mesh.position.copy(vA);
      b.mesh.quaternion.setFromUnitVectors(zAxis, vB);
      b.mesh.scale.set(R, R, L);
      const Iw = l.kW * LAMP_GAIN;
      b.A.value.set(vA.x, vA.y, vA.z, L);
      b.B.value.set(vB.x, vB.y, vB.z, Math.cos((l.outer * Math.PI) / 180));
      b.C.value.set(l.colour[0] * Iw, l.colour[1] * Iw, l.colour[2] * Iw, Math.cos((l.inner * Math.PI) / 180));
    });
  }

  /** Rebuild at another quality (phones 'low'). */
  function quality(level: 'high' | 'low') {
    Q = WATER_QUALITY[level];
    stats.quality = level;
    for (const m of built) m.needsUpdate = true;
    makeBeams(Q.beams);
    frameB.remove(snowNear, snowFar);
    snowWrap.length = 0;
    snowNear = buildSnow(Q.snowNear, SNOW.near, [0.002, 0.012], 1);
    snowFar = buildSnow(Q.snowFar, SNOW.far, [0.004, 0.025], 2);
    frameB.add(snowNear, snowFar);
    stats.snow = Q.snowNear + Q.snowFar;
    patchAt.ceil.x = patchAt.floor.x = patchAt.shaft = NaN;
  }

  return {
    scene, beamScene, frame, mats, settings, stats, on, parts, distTex,
    setWell, update, quality,
    /** What fx.renderScene needs: the beams' overlay, its resolution, where to put pass 1's distances. */
    get extras() { return { overlay: beamScene, overlayScale: Q.beamScale, distTarget: distTex }; },
    get well() { return well; },
    get optics() { return optics; },
  };
}

export type Underwater = ReturnType<typeof createUnderwater>;
