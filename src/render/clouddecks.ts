// Cloud decks seen from inside a world's air (giants first: Jupiter's at 1.2
// bar sit between the ammonia ceiling and the tan ammonium hydrosulphide
// floor). Drawn from the air record alone (sim/aero.ts CloudLayer: heights,
// optical depth), so any world with decks gets them; nothing is special to
// Jupiter.
//
// Impostor sheets with depth: the nearest deck below and the nearest deck
// above (vertical optical depth 1 or more) each get two curved sheets, the
// deck's face and one a few km into it, the face broken (billows and gaps through
// which the deeper, darker sheets show), so that they stand apart by
// parallax as she moves. Each sheet's colour is the air's own sky table
// (render/airsky.ts: the same light the sky shows looking that way) times a
// shade from a seeded noise anchored in the moving air (each sheet drifts
// with the zonal wind at its own height, so layers slide past each other
// where the wind shears), fading into the plain sky table towards the
// horizon: no seam with the sky beyond. Lightning (decks of water cloud in a
// bottomless air) shows as glows spreading through the deck below.
//
// Cost: four transparent sheets of about 11,000 triangles, each covering at
// most half the screen: the faces 8 octaves of value noise (the floor's 6 more
// for its relief), the deeper sheets 3, one table fetch a pixel. Two screens
// of overdraw: CHECK in a browser (space.fx.timings).
import * as THREE from 'three/webgpu';
import { clamp, dot, exp, float, floor, fract, length, max, mix, positionLocal, positionWorld, smoothstep, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { airOf, zonalWind, type CloudLayer } from '../sim/aero';
import { enu, fixedToInertial, inertialToFixed, latLon } from '../sim/surface';
import type { Body } from '../sim/system';
import type { SkyGas } from './airsky';

type N3 = THREE.Node<'vec3'>;
type N2 = THREE.Node<'vec2'>;
type N1 = THREE.Node<'float'>;

/** The sheets' layout and look. Distances m, shades as fractions of the sky table's light. */
export const DECK_SHEETS = {
  /** Depths of the sheets into the deck, as fractions of its thickness (first: the deck's face, broken). */
  depths: [0, 0.4],
  /** Most of the depth used for the sheets, m (a thick deck still shows its face's relief within a few km). */
  maxDepth: 4000,
  /** Cell of the coarsest noise octave, m (four more, each half). */
  cell: 24000,
  /** The noise repeats every this many coarse cells (so the offset stays small in single precision). */
  period: 64,
  /** The sheets fade into the sky table between these fractions of their reach. */
  fade: [0.25, 0.95] as [number, number],
  /** Reach: at most this, m, and at most this share of the distance to the horizon (sheets below). */
  reach: 700e3,
  horizonShare: 0.85,
  /** Shade of each sheet: [dark, light] (a mean near 1 keeps the sky table's mean). */
  shades: [[0.42, 1.45], [0.3, 0.68]] as [number, number][],
  /** A pixel's angular size, rad (50 deg over about 900 px): the detail's fade. */
  pixel: 1e-3,
  /** Gain of the relief term (the noise's slope towards the light). */
  relief: 7,
  /** The floor's colour against the sky's own (saturation), the ceiling's (paler) and its brightness. */
  floorSaturation: 1.35,
  ceilingSaturation: 0.45,
  ceilingGain: 1.12,
  /** Cover of the broken face: the noise level where the face starts, and where it is whole. */
  cover: [0.38, 0.6] as [number, number],
  /** Only drawn while the eye is within this far, m, under the top of the highest real deck (above it the globe's own picture shows). */
  over: 2000,
  /** Lightning: mean seconds between flashes in view (real time, not warped), their glow's size, m, and brightness against the day sky's. */
  flashEvery: 5,
  flashSize: [12e3, 35e3] as [number, number],
  flashGain: 3,
};

const RINGS = 56, SEGMENTS = 96;
/** A disc in the tangent plane, rings spaced geometrically from 30 m to 1 (scaled by the sheet's reach). */
function discGeometry(): THREE.BufferGeometry {
  const pos: number[] = [0, 0, 0], idx: number[] = [];
  const r0 = 3e-5;
  for (let i = 1; i <= RINGS; i++) {
    const r = r0 * Math.pow(1 / r0, (i - 1) / (RINGS - 1));
    for (let j = 0; j < SEGMENTS; j++) {
      const a = (j / SEGMENTS) * Math.PI * 2;
      pos.push(r * Math.cos(a), r * Math.sin(a), 0);
    }
  }
  const at = (i: number, j: number) => 1 + (i - 1) * SEGMENTS + (j % SEGMENTS);
  for (let j = 0; j < SEGMENTS; j++) idx.push(0, at(1, j), at(1, j + 1));
  for (let i = 1; i < RINGS; i++) {
    for (let j = 0; j < SEGMENTS; j++) {
      const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j), d = at(i + 1, j + 1);
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

// Hash without sine and value noise (as render/grounddetail.ts), periodic: the lattice wraps every `per` cells.
const hashN = (p: N2) => {
  const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();
  p3.addAssign(dot(p3, vec3(p3.y, p3.z, p3.x).add(33.33)));
  return fract(p3.x.add(p3.y).mul(p3.z));
};
const noiseP = (p: N2, per: number) => {
  // Quintic fade (continuous slope and curvature): the relief term takes the noise's slope, and a cubic fade showed the lattice's squares in it.
  const i = floor(p), f = fract(p), u = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10));
  // (Wrapped by hand: mod of a vector by a scalar is spelled differently by WGSL and GLSL.)
  const w = (q: N2) => hashN(q.sub(floor(q.div(per)).mul(per)) as N2);
  const a = w(i), b = w(i.add(vec2(1, 0))), c = w(i.add(vec2(0, 1))), d = w(i.add(vec2(1, 1)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
};
/** Billowy fbm 0..1: octaves halving, each periodic over the same distance. */
function fbm(p: N2, octaves: number, per: number): N1 {
  let sum: N1 = float(0), amp = 0.5, norm = 0, q = p, P = per;
  for (let o = 0; o < octaves; o++) {
    sum = sum.add(noiseP(q.add(vec2(17.1 * o, 31.7 * o)), P).mul(amp)) as N1;
    norm += amp;
    amp *= 0.5;
    q = q.mul(2) as N2;
    P *= 2;
  }
  return sum.div(norm) as N1;
}
/**
 * The finer octaves past the base (starting at 2^from times the base's
 * frequency), each faded out where a pixel covers more than a fraction of
 * its cell (`foot`: a pixel's size over the coarse cell): detail near the eye,
 * none to alias farther off. About -0.5..0.5 times the weights.
 */
function detail(p: N2, from: number, octaves: number, per: number, foot: N1): N1 {
  let sum: N1 = float(0), amp = 0.5 ** (from + 1);
  for (let o = 0; o < octaves; o++) {
    const f = 2 ** (from + o);
    const w = float(1).sub(smoothstep(0.15, 0.5, foot.mul(f)));
    sum = sum.add(noiseP(p.mul(f).add(vec2(53.3 * o, 11.9 * o)), per * f).sub(0.5).mul(amp * 2.2).mul(w)) as N1;
    amp *= 0.55;
  }
  return sum;
}

interface Sheet {
  mesh: THREE.Mesh;
  uOff: { value: THREE.Vector2 };
  uInvR: { value: number };
  uReach: { value: number };
  uFlash: { value: THREE.Vector4 };
  uFlashLight: { value: number };
  /** Below the eye (a deck's top) or above it (a deck's base). */
  below: boolean;
  k: number;
}

/**
 * The sheets, added to `scene`, coloured by `skyAt` (the sky table's light
 * looking along a world direction, in drawn units). update() each frame from
 * airsky's update.
 */
export function createDeckSheets(scene: THREE.Scene, skyAt: (dir: N3) => N3) {
  const S = DECK_SHEETS;
  const geo = discGeometry();
  const sheets: Sheet[] = [];
  // Her local east and north in system axes (shared by every sheet).
  const uE = uniform(new THREE.Vector3(1, 0, 0)), uN = uniform(new THREE.Vector3(0, 1, 0));
  // The brightest part of the sky's bearing in the east-north plane (unit; zero with the sun down), and debug (0 or 1).
  const uSunH = uniform(new THREE.Vector2(0, 0)), uDebug = uniform(0), uU = uniform(new THREE.Vector3(0, 0, 1));
  const make = (below: boolean, k: number): Sheet => {
    const uOff = uniform(new THREE.Vector2()), uInvR = uniform(0), uReach = uniform(1), uFlash = uniform(new THREE.Vector4(0, 0, 1, 0)), uFlashLight = uniform(0);
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: true, side: THREE.DoubleSide, fog: false });
    // The unit disc is scaled to its reach by the mesh's matrix (x, y) and bent down with the world's curvature (r^2 / 2R, in z, unscaled).
    const r2 = dot(positionLocal.xy, positionLocal.xy).mul(uReach).mul(uReach);
    mat.positionNode = vec3(positionLocal.x, positionLocal.y, r2.mul(uInvR).mul(-0.5));
    // Where a pixel lies, m east and north of the eye (the scene is drawn about the eye).
    const pw = positionWorld;
    const xy = vec2(dot(pw, vec3(uE)), dot(pw, vec3(uN)));
    const pat = xy.add(vec2(uOff)).div(S.cell);
    // A pixel's footprint on the sheet, in coarse cells (wider where the view grazes it).
    const dist = length(pw);
    const graze = max(dot(pw, vec3(uU)).abs().div(dist), 0.12);
    const foot = dist.mul(S.pixel).div(graze).div(S.cell);
    const face = k === 0;
    const base = fbm(pat, face ? 5 : 3, S.period);
    // The face gets finer billows near the eye (to about 190 m), faded by footprint: cloud, not a height map.
    const n = face ? clamp(base.add(detail(pat, 5, 3, S.period, foot)), 0, 1) : base;
    const d = length(xy).div(uReach);
    const fade = float(1).sub(smoothstep(S.fade[0], S.fade[1], d));
    // Billows: sharpened, so tops and hollows read apart. Seen from below, a deck's base is brighter where it is
    // thinner (less cloud between her and the light): the shade turns over.
    const tn = smoothstep(0.28, 0.72, n);
    const t = below ? tn : float(1).sub(tn);
    const [lo, hi] = S.shades[k];
    // Relief (the floor's face only): the slope towards the brightest part of the sky (the sun's bearing; none with
    // the sun down) lights the billows' sides facing it and shades the others (the base noise a little way towards it).
    let shade = mix(float(lo), float(hi), t);
    if (face && below) {
      const n2 = fbm(pat.add(vec2(uSunH).mul(0.04)), 3, S.period);
      const b3 = fbm(pat, 3, S.period);
      const relief = clamp(b3.sub(n2).mul(S.relief).add(0.5), 0, 1);
      shade = shade.mul(relief.mul(0.9).add(0.55));
    }
    // The face: broken by the cover; the deeper sheet whole.
    const cover = face ? smoothstep(S.cover[0], S.cover[1], n) : float(1);
    const sky = skyAt(pw.normalize() as N3);
    // The decks' own colour: the sky's light along the view, the floor's tan deepened, the ceiling's paled to white-grey.
    const lum = dot(sky, vec3(0.2126, 0.7152, 0.0722));
    const tint = mix(vec3(lum), sky, below ? S.floorSaturation : S.ceilingSaturation).mul(below ? 1 : S.ceilingGain);
    // Away from the eye the shade melts into the table's own light, and the sheet into the sky (the haze of the gap).
    const col = mix(sky, tint.mul(shade), fade);
    // Lightning under the deck: a glow spreading through it, brightest on the deeper sheets.
    const fd = xy.sub(vec2(uFlash.x, uFlash.y));
    // (Above: the flash lights the ceiling's underside, more faintly.)
    const glow = exp(dot(fd, fd).div(uFlash.z.mul(uFlash.z)).negate()).mul(uFlash.w).mul(uFlashLight).mul(below ? (face ? 0.55 : 1) : 0.35);
    const lit = col.add(vec3(0.78, 0.84, 1).mul(glow));
    // Debug (space.air.decks('debug')): every sheet solid magenta, so one picture shows where they are drawn.
    mat.colorNode = vec4(mix(lit, vec3(1.5, 0, 1.5), uDebug), 1);
    mat.opacityNode = mix(cover.mul(fade), float(1), uDebug);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `cloud-sheet-${below ? 'below' : 'above'}-${k}`;
    mesh.frustumCulled = false;
    // Drawn before the other transparent things, the farthest sheet first (below: the deepest; above: the highest).
    mesh.renderOrder = -15 + (below ? 0 : 2) + (S.depths.length - 1 - k);
    mesh.visible = false;
    scene.add(mesh);
    return { mesh, uOff, uInvR, uReach, uFlash, uFlashLight, below, k };
  };
  for (const below of [true, false]) for (let k = 0; k < S.depths.length; k++) sheets.push(make(below, k));

  const SC = new THREE.Vector3(), E = new THREE.Vector3(), Nn = new THREE.Vector3(), U = new THREE.Vector3(), M = new THREE.Matrix4();
  const flash = { t: 0, left: 0, x: 0, y: 0, size: 1, pulses: 0, wait: S.flashEvery };
  let last = performance.now();
  const state = {
    enabled: true,
    lightning: true,
    debugOn: false,
    /** Paint every drawn sheet solid magenta (true) or as it is (false). */
    debug(on: boolean) {
      state.debugOn = on;
      uDebug.value = on ? 1 : 0;
    },
    last: { drawn: 0, below: null as string | null, above: null as string | null, flash: 0, ms: 0, sheets: [] as { name: string; heightKm: number; reachKm: number }[] },
    /** Hide every sheet. */
    off() {
      for (const s of sheets) s.mesh.visible = false;
      state.last = { drawn: 0, below: null, above: null, flash: 0, ms: state.last.ms, sheets: [] };
    },
    /**
     * Each frame while the air's sky is drawn: the sky `s` (heights over its
     * floor), the radius `R` its heights stand on, the eye's height `h` over
     * it, the body (sim) and time `t`, the eye relative to the body's centre
     * (m, system axes), the day sky's level in drawn units (for the lightning).
     */
    update(s: SkyGas, R: number, h: number, body: Body, t: number, rel: { x: number; y: number; z: number }, dayLevel: number, sunDir: { x: number; y: number; z: number } = { x: 0, y: 0, z: 1 }) {
      const t0 = performance.now();
      const dt = Math.min(0.1, (t0 - last) / 1000);
      last = t0;
      const real = (l: CloudLayer) => l.tau >= 1;
      const decks = s.clouds.filter(real);
      const topmost = decks.length ? Math.max(...decks.map((l) => l.top)) : -Infinity;
      const inside = decks.some((l) => h > l.base && h < l.top);
      if (!state.enabled || !decks.length || inside || h > topmost + S.over) return state.off();
      const below = decks.filter((l) => l.top <= h).sort((a, b) => b.top - a.top)[0] ?? null;
      const above = decks.filter((l) => l.base >= h).sort((a, b) => a.base - b.base)[0] ?? null;
      // Her local axes (east, north, up) in system axes, and where she is in the moving air.
      const fx = inertialToFixed(body, t, rel as never).r;
      const ll = latLon(fx);
      const ax = enu(ll.lat, ll.lon);
      const toW = (v: { x: number; y: number; z: number }, out: THREE.Vector3) => {
        const w = fixedToInertial(body, t, v as never).r;
        return out.set(w.x, w.y, w.z);
      };
      toW(ax.east, E); toW(ax.north, Nn); toW(ax.up, U);
      M.makeBasis(E, Nn, U);
      uE.value.copy(E);
      uN.value.copy(Nn);
      uU.value.copy(U);
      const R0 = body.def.radius, cl = Math.cos((ll.lat * Math.PI) / 180);
      const air0 = airOf(body.def);
      const L = S.cell * S.period;
      // Lightning: in a water-cloud deck of a bottomless air somewhere under her (seen through whatever lies between).
      const storms = S.flashEvery > 0 && state.lightning && !!air0?.bottomless && s.clouds.some((l) => /water/i.test(l.name) && l.top <= h);
      if (storms) {
        flash.wait -= dt;
        if (flash.left > 0) flash.left -= dt;
        if (flash.wait <= 0 && flash.left <= 0) {
          const a = Math.random() * Math.PI * 2, r = 150e3 * Math.sqrt(Math.random());
          flash.x = r * Math.cos(a); flash.y = r * Math.sin(a);
          flash.size = S.flashSize[0] + Math.random() * (S.flashSize[1] - S.flashSize[0]);
          flash.left = 0.15 + 0.4 * Math.random();
          flash.t = 0;
          flash.pulses = 2 + Math.floor(Math.random() * 3);
          flash.wait = -Math.log(1 - Math.random()) * S.flashEvery;
        }
        flash.t += dt;
      } else flash.left = 0;
      // A few strokes a flash: bright pulses with a decaying flicker between.
      const fl = flash.left > 0 ? Math.max(0, Math.sin((flash.t / (flash.t + flash.left)) * Math.PI * flash.pulses)) ** 2 * (0.4 + 0.6 * Math.random()) : 0;
      let drawn = 0;
      const info: { name: string; heightKm: number; reachKm: number }[] = [];
      // The light's bearing: the sun's, in her east-north plane (overhead when it is down: no slope lit).
      {
        const sd = sunDir;
        const se = sd.x * E.x + sd.y * E.y + sd.z * E.z, sn = sd.x * Nn.x + sd.y * Nn.y + sd.z * Nn.z, su = sd.x * U.x + sd.y * U.y + sd.z * U.z;
        const l = Math.hypot(se, sn);
        if (su > -0.05 && l > 1e-6) uSunH.value.set(se / l, sn / l);
        else uSunH.value.set(0, 0);
      }
      for (const sh of sheets) {
        const deck = sh.below ? below : above;
        const frac = S.depths[sh.k];
        if (!deck) { sh.mesh.visible = false; continue; }
        const into = Math.min(S.maxDepth, (deck.top - deck.base) * 0.8) * frac / Math.max(...S.depths);
        const z = sh.below ? deck.top - into : deck.base + into;
        const dz = z - h;
        const Rz = R + z;
        const reach = sh.below ? Math.min(S.reach, S.horizonShare * Math.sqrt(Math.max(1, 2 * (R + h) * (h - z)))) : S.reach;
        sh.uReach.value = reach;
        sh.uInvR.value = 1 / Rz;
        // The pattern drifts with the wind at the sheet's own height (1 bar axes for the wind table), wrapped on the noise's period.
        const wind = air0 ? zonalWind(air0, z + s.floor) : 0;
        const east = R0 * cl * ((ll.lon * Math.PI) / 180) - wind * t;
        const north = R0 * ((ll.lat * Math.PI) / 180);
        sh.uOff.value.set(((east % L) + L) % L, ((north % L) + L) % L);
        sh.uFlash.value.set(flash.x, flash.y, sh.below ? flash.size : 2.5 * flash.size, fl);
        sh.uFlashLight.value = S.flashGain * dayLevel;
        sh.mesh.matrixAutoUpdate = false;
        sh.mesh.matrix.copy(M).scale(SC.set(reach, reach, 1)).setPosition(U.x * dz, U.y * dz, U.z * dz);
        sh.mesh.matrixWorldNeedsUpdate = true;
        sh.mesh.visible = true;
        drawn++;
        info.push({ name: sh.mesh.name, heightKm: dz / 1e3, reachKm: reach / 1e3 });
      }
      state.last = { drawn, below: below?.name ?? null, above: above?.name ?? null, flash: fl, ms: performance.now() - t0, sheets: info };
    },
  };
  return state;
}
