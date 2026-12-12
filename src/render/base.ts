// A permanent base on an airless surface, built in code at true scale for
// 112 m ships (src/sim/surface.ts SurfaceSite). Plain working engineering:
// graded and sintered regolith, four ringed landing pads behind blast berms,
// habitat modules buried under regolith mounds and joined by tunnels,
// radiators, solar arrays on masts, a tank farm (the base makes propellant
// from ice), a gantry crane over a cargo rail and a short mass driver, dishes
// pointed at the Earth overhead, rover tracks, floodlights and beacons that
// read through the fortnight-long night. Dusty greys with a little safety
// yellow and amber; pad numbers are the only lettering. Informed by
// art/concepts/moonbase-a.png and moonbase-b.png.
//
// Generated bases (sim/worldground.ts) build less by kind and size
// (sim/baseworks.ts worksFor: an outpost is a hut and a few masts; a mine
// has its rail and mass driver; an ice works its tanks and ice hall), and
// stand on graded ground of their own world's colour (groundColour), not the
// Moon's grey. The footprint of every part is sim/baseworks.ts BASE_WORKS,
// which the pad layouts keep clear of.
//
// LOCAL SITE AXES: x = east, y = north, z = up, metres, origin on the site's
// level ground at its centre (sim/surface.ts siteFrame: place the group at
// siteFrame(...).origin and turn it by siteFrame(...).q). Pad tops are at
// z = 0, which is exactly the physics' ground (the apron plane).
//
// Materials follow render/station.ts and render/carrier.ts:
// MeshStandardMaterial, rough and mostly non-metallic, canvas textures.
import * as THREE from 'three/webgpu';
import type { SurfaceSite } from '../sim/surface';
import { worksFor, type BaseKind } from '../sim/baseworks';
import { buildLander, LANDER } from './ships/lander';

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, rnd: () => number) => void, seed = 1): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, rng(seed));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Speckled regolith tone. */
function dust(g: CanvasRenderingContext2D, w: number, h: number, rnd: () => number, base: string, n = 30000) {
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  for (let k = 0; k < n; k++) {
    const v = rnd();
    g.fillStyle = v < 0.5 ? `rgba(0, 0, 0, ${0.04 + v * 0.1})` : `rgba(255, 250, 240, ${(v - 0.5) * 0.08})`;
    const s = 1 + rnd() * 3;
    g.fillRect(rnd() * w, rnd() * h, s, s);
  }
}

// ---------- materials ----------
/** The lunar grey Midbay is graded from. */
export const LUNAR_GROUND = 0x77746e;
/** Ground-coloured materials: graded regolith, mounds and berms (a shade darker), sintered block (darker still). */
interface Soil { REGOLITH: THREE.MeshStandardMaterial; MOUND: THREE.MeshStandardMaterial; BERM: THREE.MeshStandardMaterial; SINTER: THREE.MeshStandardMaterial }
const soils = new Map<number, Soil>();
function soilOf(hex: number): Soil {
  let s = soils.get(hex);
  if (s) return s;
  const c = new THREE.Color(hex);
  const lunar = hex === LUNAR_GROUND; // Midbay's own shades, exactly as first built
  const mound = lunar ? new THREE.Color(0x6f6c66) : c.clone().multiplyScalar(0.86);
  const sinter = lunar ? new THREE.Color(0x5c5b58) : c.clone().multiplyScalar(0.62);
  s = {
    REGOLITH: new THREE.MeshStandardMaterial({ color: c.clone(), roughness: 1, metalness: 0 }),
    MOUND: new THREE.MeshStandardMaterial({ color: mound, roughness: 1, metalness: 0, flatShading: true }),
    BERM: new THREE.MeshStandardMaterial({ color: mound.clone(), roughness: 1, metalness: 0, flatShading: true, side: THREE.DoubleSide }),
    SINTER: new THREE.MeshStandardMaterial({ color: sinter, roughness: 0.95, metalness: 0.02 }),
  };
  soils.set(hex, s);
  return s;
}
/** The soil of the base being built (buildBase sets it; the part builders read it). */
let soil = soilOf(LUNAR_GROUND);

/**
 * The colour a base's graded ground takes on a world painted as `type`
 * (worldground.ts GroundType), drawn a third of the way to the body's own
 * colour so each world's bases look like its ground.
 */
export function groundColour(type: string | null, bodyColour: number): number {
  const tone: Record<string, number> = { airless: 0x77746e, desert: 0x8a6a50, ice: 0xb4bec6, lava: 0x45403c, generic: 0x7a756e };
  const a = new THREE.Color(tone[type ?? ''] ?? 0x77746e), b = new THREE.Color(bodyColour);
  return a.lerp(b, 0.33).getHex();
}
const CONCRETE = new THREE.MeshStandardMaterial({ color: 0x9a978f, roughness: 0.95, metalness: 0.02 });
const HULL = new THREE.MeshStandardMaterial({ color: 0xc9c7c0, roughness: 0.7, metalness: 0.15 });
const STEEL = new THREE.MeshStandardMaterial({ color: 0x8c8f94, roughness: 0.5, metalness: 0.7 });
const DARK = new THREE.MeshStandardMaterial({ color: 0x2c2d30, roughness: 0.75, metalness: 0.4 });
const YELLOW = new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.7, metalness: 0.2 });
const RADIATOR = new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.9, metalness: 0.2, emissive: 0x6a1806, emissiveIntensity: 0.2, side: THREE.DoubleSide });
const SOLAR = new THREE.MeshStandardMaterial({ color: 0x1b2433, roughness: 0.3, metalness: 0.6, side: THREE.DoubleSide });
const DISH = new THREE.MeshStandardMaterial({ color: 0xd8d6d0, roughness: 0.6, metalness: 0.2, side: THREE.DoubleSide });
const TANK = new THREE.MeshStandardMaterial({ color: 0xd4d2cc, roughness: 0.55, metalness: 0.3 });

/** Things that shine by their own light; dimmed by setBaseNight. [material, full intensity] */
type Glow = [THREE.MeshStandardMaterial, number];
const lampMat = (color: number, intensity: number): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ color: 0x111111, emissive: color, emissiveIntensity: intensity, roughness: 0.4, metalness: 0 });

// ---------- helpers (build in a y-up work frame; the group turns it to z-up) ----------
/** Work-frame position of local (east, north, up). */
const at = (e: number, n: number, u: number) => new THREE.Vector3(e, u, -n);

function put<T extends THREE.Object3D>(g: THREE.Object3D, o: T, e: number, n: number, u: number): T {
  o.position.copy(at(e, n, u));
  g.add(o);
  return o;
}
const box = (g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, e: number, n: number, u: number) =>
  put(g, new THREE.Mesh(new THREE.BoxGeometry(sx, sz, sy), mat), e, n, u); // sx east, sy north, sz up
/** Upright cylinder, base at height u. */
function post(g: THREE.Object3D, mat: THREE.Material, r: number, h: number, e: number, n: number, u = 0, sides = 10) {
  return put(g, new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, sides), mat), e, n, u + h / 2);
}
/** Level cylinder from (e0, n0) to (e1, n1) at axis height u. */
function pipe(g: THREE.Object3D, mat: THREE.Material, r: number, e0: number, n0: number, e1: number, n1: number, u: number, sides = 16) {
  const a = at(e0, n0, u), b = at(e1, n1, u), d = new THREE.Vector3().subVectors(b, a);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), sides), mat);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  g.add(m);
  return m;
}

// ---------- pads ----------
const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';

/** The painted face of a pad: rings and a cross to judge height and line by, ranging ticks every 10 m, the pad's number at its south edge. */
function padFace(R: number, id: string, seed: number): THREE.MeshStandardMaterial {
  const S = 1024, C = S / 2, PX = S / (2 * R);
  const map = canvasTexture(S, S, (g, rnd) => {
    dust(g, S, S, rnd, '#5d5c59', 20000);
    // Exhaust scorch, darkest at the middle.
    const sc = g.createRadialGradient(C, C, 0, C, C, 0.45 * R * PX);
    sc.addColorStop(0, 'rgba(20, 18, 16, 0.55)');
    sc.addColorStop(1, 'rgba(20, 18, 16, 0)');
    g.fillStyle = sc;
    g.fillRect(0, 0, S, S);
    const ring = (r: number, w: number, col: string) => {
      g.strokeStyle = col;
      g.lineWidth = w * PX;
      g.beginPath();
      g.arc(C, C, r * PX, 0, Math.PI * 2);
      g.stroke();
    };
    const WHITE = 'rgba(226, 222, 212, 0.9)', YEL = 'rgba(214, 170, 40, 0.9)';
    ring(R - 3, 2, WHITE); // edge of the flat
    ring(0.72 * R, 2.5, YEL); // touchdown limit for a 16 m footprint
    ring(0.42 * R, 1.5, WHITE);
    ring(0.16 * R, 1.2, YEL);
    // Cross, 3 m wide arms out to the inner ring, with 10 m ranging ticks.
    g.fillStyle = WHITE;
    const arm = 0.42 * R;
    g.fillRect(C - arm * PX, C - 1.5 * PX, 2 * arm * PX, 3 * PX);
    g.fillRect(C - 1.5 * PX, C - arm * PX, 3 * PX, 2 * arm * PX);
    for (let d = 10; d < R - 5; d += 10) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = C + dx * d * PX, y = C + dy * d * PX;
        const l = (d % 50 === 0 ? 4 : 2) * PX;
        if (dx) g.fillRect(x - 0.4 * PX, y - l, 0.8 * PX, 2 * l);
        else g.fillRect(x - l, y - 0.4 * PX, 2 * l, 0.8 * PX);
      }
    }
    // The number, 14 m tall, at the south edge (bottom of the canvas = south), reading with north up.
    g.fillStyle = WHITE;
    g.font = `800 ${14 * PX}px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(id, C, C + 0.86 * R * PX);
  }, seed);
  return new THREE.MeshStandardMaterial({ map, roughness: 0.95, metalness: 0.02 });
}

/** A ring of blast berm: steep inside, sloping outside; a gap faces the base for rovers. */
function berm(inner: number, gapAt: number): THREE.Mesh {
  const prof = [
    new THREE.Vector2(inner + 18, 0), new THREE.Vector2(inner + 9, 2.6), new THREE.Vector2(inner + 4, 4.2),
    new THREE.Vector2(inner + 1.5, 3.6), new THREE.Vector2(inner, 0),
  ];
  const gap = 0.32;
  // LatheGeometry sweeps from +z towards +x in the work frame: phi measured from work +z (= south).
  const start = gapAt + gap / 2;
  const geo = new THREE.LatheGeometry(prof, 48, start, Math.PI * 2 - gap);
  return new THREE.Mesh(geo, soil.BERM);
}

function buildPad(id: string, R: number, towardBase: number, lampWhite: THREE.MeshStandardMaterial, lampRed: THREE.MeshStandardMaterial, seed: number): THREE.Group {
  const g = new THREE.Group();
  // Sintered plinth, top at z = 0, with a skirt to bury its edge in uneven ground.
  put(g, new THREE.Mesh(new THREE.CylinderGeometry(R + 1, R + 2.5, 4, 64, 1, true), soil.SINTER), 0, 0, -2);
  const face = new THREE.Mesh(new THREE.CircleGeometry(R + 1, 64), padFace(R, id, seed));
  face.rotation.x = -Math.PI / 2; // faces up; texture's top is north
  put(g, face, 0, 0, 0.02);
  // Berm, its gap towards the base. LatheGeometry's phi runs from work +z
  // (south) towards work +x (east), so a bearing b (from north, east
  // positive) is phi = PI - b.
  g.add(berm(R + 3, Math.PI - towardBase));
  // Edge lights: 24 round the flat.
  const edge = new THREE.InstancedMesh(new THREE.BoxGeometry(0.8, 0.5, 0.8), lampWhite, 24);
  const m4 = new THREE.Matrix4();
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2;
    m4.makeTranslation(at((R - 0.5) * Math.sin(a), (R - 0.5) * Math.cos(a), 0.25));
    edge.setMatrixAt(k, m4);
  }
  g.add(edge);
  // Two floodlight masts and four red beacons on the berm.
  for (const a of [towardBase + 2.2, towardBase - 2.2]) {
    const e = (R + 6) * Math.sin(a), n = (R + 6) * Math.cos(a);
    post(g, STEEL, 0.4, 18, e, n, 0, 8);
    box(g, DARK, 3, 1, 1.4, e, n, 18.4);
    box(g, lampWhite, 2.6, 1.2, 0.2, e, n, 17.6); // lamp face, shining down
  }
  for (let k = 0; k < 4; k++) {
    const a = towardBase + Math.PI / 4 + (k * Math.PI) / 2;
    const b = put(g, new THREE.Mesh(new THREE.SphereGeometry(0.6, 8, 6), lampRed), (R + 7) * Math.sin(a), (R + 7) * Math.cos(a), 4.6);
    b.name = 'beacon';
  }
  return g;
}

// ---------- the habitat and works ----------
function mound(g: THREE.Object3D, r: number, h: number, e: number, n: number, rnd: () => number) {
  const geo = new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  // Lumpy: nudge the vertices a little so it reads as piled regolith, not a dome.
  const p = geo.attributes.position;
  for (let k = 0; k < p.count; k++) {
    const y = p.getY(k);
    const f = 1 + (rnd() - 0.5) * 0.08 * (1 - y);
    p.setXYZ(k, p.getX(k) * f, y * (1 + (rnd() - 0.5) * 0.05), p.getZ(k) * f);
  }
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, soil.MOUND);
  m.scale.set(r, h, r);
  return put(g, m, e, n, -0.5);
}

/** A buried module's entrance: a concrete portal with a lit door. */
function portal(g: THREE.Object3D, e: number, n: number, facing: number, door: THREE.MeshStandardMaterial) {
  const p = new THREE.Group();
  box(p, CONCRETE, 8, 6, 6, 0, 3, 3);
  box(p, door, 3, 0.3, 3.6, 0, 6.05, 1.8);
  box(p, DARK, 9, 7, 0.6, 0, 3, 6.3);
  p.rotation.y = -facing; // facing: bearing from north, east positive
  put(g, p, e, n, 0);
}

export interface BaseOptions {
  /** Park surface shuttles on their stand beside the pads. Default true. */
  shuttles?: boolean;
  /** Real lights (one per pad, one over the habitat) as well as glowing lamps. Default true. */
  lights?: boolean;
  seed?: number;
  /** A generated base's kind and size: how much it builds (sim/baseworks.ts worksFor). Leave out for Midbay Hard: everything. */
  kind?: BaseKind;
  size?: 1 | 2 | 3;
  /** Colour of the graded ground (groundColour). Default the lunar grey. */
  ground?: number;
}

/** Pad centres in the base's local axes (east, north, up = 0) — the site's own pad list, unchanged. */
export function basePads(site: SurfaceSite): { id: string; x: number; y: number; z: number; radius: number }[] {
  return site.pads.map((p) => ({ id: p.id, x: p.east, y: p.north, z: 0, radius: p.radius }));
}

export function buildBase(site: SurfaceSite, opts: BaseOptions = {}): THREE.Group {
  const rnd = rng(opts.seed ?? 1871);
  const works = worksFor(opts.kind, opts.size ?? 3);
  const has = (p: Parameters<typeof works.parts.has>[0]) => works.parts.has(p);
  const groundHex = opts.ground ?? LUNAR_GROUND;
  soil = soilOf(groundHex);
  const { MOUND, SINTER } = soil;
  const root = new THREE.Group();
  root.name = `base-${site.id}`;
  const g = new THREE.Group();
  g.rotation.x = Math.PI / 2; // work y (up) -> local z; work -z (north) -> local y
  root.add(g);

  const glow: Glow[] = [];
  const lamp = (color: number, intensity: number) => {
    const m = lampMat(color, intensity);
    glow.push([m, intensity]);
    return m;
  };
  const WHITE_LAMP = lamp(0xfff1d6, 2.2), RED_LAMP = lamp(0xff3020, 2.5), AMBER_LAMP = lamp(0xffb347, 2.0), DOOR = lamp(0xffd9a0, 1.2);
  const lights: [THREE.PointLight, number][] = [];

  // ---- the apron: the ground itself is the graded apron (the close-up terrain patch draws it level, in the ground's own
  // colours, its detail fine-grained there: render/grounddetail.ts); over it lies a see-through decal of what the base has
  // done to it: rover tracks, the blast-swept halo and soot round each pad. No disc of its own colour, no edge.
  const A = site.level.apron;
  {
    const S = 2048, PX = S / (2 * A), C = S / 2;
    const map = canvasTexture(S, S, (cg, r) => {
      // Rover tracks: twin lines from the habitat to each pad and round the works.
      cg.lineCap = 'round';
      const track = (pts: [number, number][]) => {
        for (const off of [-1.2, 1.2]) {
          cg.strokeStyle = 'rgba(40, 38, 34, 0.35)';
          cg.lineWidth = 0.9 * PX;
          cg.beginPath();
          pts.forEach(([e, n], k) => {
            const x = C + (e + off) * PX, y = C - (n + off) * PX;
            if (k) cg.lineTo(x, y); else cg.moveTo(x, y);
          });
          cg.stroke();
        }
      };
      for (const p of site.pads) {
        const mid: [number, number] = [p.east * 0.5 + (r() - 0.5) * 60, p.north * 0.5 + (r() - 0.5) * 60];
        track([[0, 0], mid, [p.east * 0.85, p.north * 0.85]]);
      }
      for (let k = 0; k < 14; k++) {
        const a0 = r() * Math.PI * 2, rr = 120 + r() * 900;
        const pts: [number, number][] = [];
        for (let s = 0; s < 6; s++) pts.push([rr * Math.cos(a0 + s * 0.25) + (r() - 0.5) * 30, rr * Math.sin(a0 + s * 0.25) + (r() - 0.5) * 30]);
        track(pts);
      }
      // Round each pad the exhaust has swept the regolith: a bright blast halo (as round the Apollo landers) out to ~250 m, sooty next to the berm.
      for (const p of site.pads) {
        const x = C + p.east * PX, y = C - p.north * PX;
        const halo = cg.createRadialGradient(x, y, (p.radius + 10) * PX, x, y, (p.radius + 250) * PX);
        halo.addColorStop(0, 'rgba(255, 250, 240, 0.10)');
        halo.addColorStop(0.5, 'rgba(255, 250, 240, 0.05)');
        halo.addColorStop(1, 'rgba(255, 250, 240, 0)');
        cg.fillStyle = halo;
        cg.fillRect(x - (p.radius + 250) * PX, y - (p.radius + 250) * PX, 2 * (p.radius + 250) * PX, 2 * (p.radius + 250) * PX);
        const soot = cg.createRadialGradient(x, y, p.radius * PX, x, y, (p.radius + 45) * PX);
        soot.addColorStop(0, 'rgba(22, 20, 18, 0.32)');
        soot.addColorStop(1, 'rgba(22, 20, 18, 0)');
        cg.fillStyle = soot;
        cg.fillRect(x - (p.radius + 45) * PX, y - (p.radius + 45) * PX, 2 * (p.radius + 45) * PX, 2 * (p.radius + 45) * PX);
      }
      // Tracks and halos fade out towards the apron's edge.
      cg.globalCompositeOperation = 'destination-in';
      const fade = cg.createRadialGradient(C, C, 0.8 * C, C, C, C);
      fade.addColorStop(0, 'rgba(0, 0, 0, 1)');
      fade.addColorStop(1, 'rgba(0, 0, 0, 0)');
      cg.fillStyle = fade;
      cg.fillRect(0, 0, S, S);
      cg.globalCompositeOperation = 'source-over';
    }, (opts.seed ?? 1871) + 5);
    // Above the drawn ground (worldground.ts APRON_DROP: 0.15 m under the plane) and under the pads' faces (+0.02).
    // Lambert: the same diffuse light as the matte ground under it, at a fraction of the physical material's cost per pixel (it can cover half the screen).
    const decal = new THREE.MeshLambertMaterial({ map, transparent: true, depthWrite: false });
    const apron = new THREE.Mesh(new THREE.CircleGeometry(A, 128), decal);
    apron.rotation.x = -Math.PI / 2;
    apron.renderOrder = 1;
    put(g, apron, 0, 0, -0.05);
  }

  // ---- landing pads
  site.pads.forEach((p, k) => {
    const toward = Math.atan2(-p.east, -p.north); // bearing from the pad back to the base centre
    const pad = buildPad(p.id, p.radius, toward, WHITE_LAMP, RED_LAMP, (opts.seed ?? 1871) + 17 * k);
    put(g, pad, p.east, p.north, 0);
    if (opts.lights !== false) {
      const l = new THREE.PointLight(0xffe6c0, 0, 420, 2);
      put(g, l, p.east, p.north, 40);
      lights.push([l, 3.5e4]);
    }
  });

  // ---- habitat: three modules under regolith mounds, tunnels between, a surface lock and garage
  const hab = [
    { e: -40, n: 30, r: 34, h: 13 },
    { e: 45, n: 10, r: 30, h: 12 },
    { e: 0, n: -55, r: 26, h: 11 },
  ].slice(0, works.habitat === 1 ? 1 : 3);
  for (const m of hab) {
    mound(g, m.r, m.h, m.e, m.n, rnd);
    portal(g, m.e + (m.r - 2) * Math.sin(2.6), m.n + (m.r - 2) * Math.cos(2.6), 2.6, DOOR);
  }
  for (const [a, b] of (hab.length === 3 ? [[0, 1], [1, 2], [2, 0]] as const : [])) {
    // Pressurised tunnels, half buried.
    pipe(g, HULL, 2.6, hab[a].e, hab[a].n, hab[b].e, hab[b].n, 1.8, 14);
    pipe(g, MOUND, 3.4, hab[a].e * 0.6 + hab[b].e * 0.4, hab[a].n * 0.6 + hab[b].n * 0.4, hab[a].e * 0.4 + hab[b].e * 0.6, hab[a].n * 0.4 + hab[b].n * 0.6, 0.6, 10);
  }
  // Exposed working modules: airlock, workshop and garage on the south side.
  pipe(g, HULL, 4.5, -15, -100, 25, -100, 4.5, 20);
  pipe(g, HULL, 4.5, 40, -95, 40, -125, 4.5, 20);
  for (const e of [-15, 25]) post(g, DARK, 4.7, 0.6, e, -100, 4.2, 20).rotation.z = Math.PI / 2;
  box(g, CONCRETE, 26, 16, 8, -40, -110, 4);
  box(g, DOOR, 10, 0.3, 6, -40, -118.2, 3);
  pipe(g, HULL, 2.2, 0, -66, 0, -95, 2.2, 12);
  // Windows along the workshop.
  for (let k = 0; k < 6; k++) box(g, DOOR, 1.6, 0.3, 0.9, -11 + k * 6, -104.4, 5.5);

  // ---- radiators: dark vertical panels north of the habitat
  for (let k = 0; k < works.radiators; k++) {
    const e = -80 + k * 28, n = 115;
    box(g, RADIATOR, 24, 0.4, 10, e, n, 7);
    box(g, STEEL, 25, 0.8, 0.6, e, n, 12.2);
    post(g, STEEL, 0.4, 12, e - 12, n);
    post(g, STEEL, 0.4, 12, e + 12, n);
  }
  pipe(g, STEEL, 0.5, -80, 108, -80 + 28 * works.radiators, 108, 1.2, 8); // coolant header

  // ---- solar arrays on masts, west of the habitat; panels stand vertical and turn to follow the low sun
  const solar: THREE.Object3D[] = [];
  for (let k = 0; k < (has('solar') ? works.solar : 0); k++) {
    const e = -230 - (k % 3) * 55, n = 80 - Math.floor(k / 3) * 90;
    post(g, STEEL, 0.9, 42, e, n, 0, 10);
    const wing = new THREE.Group();
    box(wing, SOLAR, 0.25, 14, 30, 0, 0, 0);
    box(wing, STEEL, 0.4, 14.4, 0.4, 0, 0, 15.2);
    box(wing, STEEL, 0.4, 0.4, 30, 0, 0, 0);
    put(g, wing, e, n, 24);
    solar.push(wing);
  }
  root.userData.solar = solar;

  // ---- tank farm, south-west: spheres for oxygen and water, cylinders for propellant
  for (let k = 0; k < works.spheres; k++) {
    const e = -150 - (k % 3) * 20, n = -150 - Math.floor(k / 3) * 22;
    put(g, new THREE.Mesh(new THREE.SphereGeometry(7.5, 20, 14), TANK), e, n, 10);
    for (const [de, dn] of [[-4, -4], [4, -4], [-4, 4], [4, 4]]) post(g, STEEL, 0.35, 6, e + de, n + dn, 0, 6);
  }
  for (let k = 0; k < works.cylinders; k++) {
    const n = -150 - k * 12;
    pipe(g, TANK, 4.2, -100, n, -70, n, 5, 18);
    for (const e of [-96, -74]) box(g, STEEL, 1, 8, 1.2, e, n, 0.6);
  }
  pipe(g, STEEL, 0.6, -70, -150, -20, -150, 1.5, 8);
  pipe(g, STEEL, 0.6, -20, -150, -20, -110, 1.5, 8);
  if (works.iceHall) {
    // The ice works: a low processing hall with a hopper.
    box(g, CONCRETE, 30, 20, 10, -110, -95, 5);
    put(g, new THREE.Mesh(new THREE.ConeGeometry(7, 9, 12, 1, true), STEEL), -128, -95, 14.5).rotation.x = Math.PI;
  }

  // ---- cargo: a rail line east, a portal gantry crane over it, containers, and a short mass driver
  if (has('cargo')) {
    for (const off of [-2, 2]) box(g, STEEL, 360, 0.5, 0.5, 220, -170 + off, 0.25);
    const crane = new THREE.Group();
    for (const de of [-22, 22]) {
      for (const dn of [-6, 6]) post(crane, YELLOW, 0.8, 30, de, dn, 0, 8);
      box(crane, YELLOW, 1.6, 14, 1.6, de, 0, 30);
    }
    box(crane, YELLOW, 46, 2.2, 2.6, 0, -5, 31.5);
    box(crane, YELLOW, 46, 2.2, 2.6, 0, 5, 31.5);
    box(crane, DARK, 6, 12, 2, 4, 0, 29);
    post(crane, STEEL, 0.12, 14, 4, 0, 15, 4);
    box(crane, HULL, 6, 3, 3, 4, 0, 13.5);
    const beacon = put(crane, new THREE.Mesh(new THREE.SphereGeometry(0.6, 8, 6), AMBER_LAMP), 0, 0, 33.5);
    beacon.name = 'beacon';
    put(g, crane, 180, -170, 0);
    for (let k = 0; k < 10; k++) box(g, k % 3 ? HULL : YELLOW, 12, 3, 3, 150 + (k % 5) * 14, -150 + Math.floor(k / 5) * 5, 1.5 + (k % 2) * 3);
    if (works.heaps) {
      // A mine's ore heaps along the rail, waiting for the cars.
      for (let k = 0; k < 4; k++) {
        const heap = new THREE.Mesh(new THREE.ConeGeometry(14 + 4 * rnd(), 9 + 3 * rnd(), 9), MOUND);
        put(g, heap, 262 + k * 34, -148, 4.5);
      }
    }
  }
  // Mass driver: an elevated rail 900 m long running east, coil rings every 30 m.
  if (has('massdriver')) {
    const MD0 = 420, MD1 = 1320, MDN = -240;
    box(g, STEEL, MD1 - MD0, 3, 1.2, (MD0 + MD1) / 2, MDN, 6);
    const rings = new THREE.InstancedMesh(new THREE.TorusGeometry(3.2, 0.5, 6, 16), DARK, 31);
    const supports = new THREE.InstancedMesh(new THREE.BoxGeometry(1.2, 6, 4), CONCRETE, 31);
    const m4 = new THREE.Matrix4(), turn = new THREE.Matrix4().makeRotationY(Math.PI / 2);
    for (let k = 0; k < 31; k++) {
      const e = MD0 + k * 30;
      m4.makeTranslation(at(e, MDN, 7.5)).multiply(turn);
      rings.setMatrixAt(k, m4);
      m4.makeTranslation(at(e, MDN, 3));
      supports.setMatrixAt(k, m4);
    }
    g.add(rings, supports);
    box(g, CONCRETE, 40, 16, 9, MD0 - 25, MDN, 4.5); // loader house
    box(g, DOOR, 0.3, 6, 3, MD0 - 45.2, MDN, 3);
  }

  // ---- comms: two dishes pointed near the zenith (the Earth stands overhead at Midbay)
  for (const [e, n, size] of [[90, 90, 9], [120, 70, 5]] as const) {
    post(g, CONCRETE, 2.2, 3, e, n, 0, 10);
    post(g, STEEL, 0.6, 6, e, n, 3, 8);
    const dish = new THREE.Mesh(new THREE.SphereGeometry(size, 24, 6, 0, Math.PI * 2, 0, 0.55), DISH);
    dish.rotation.x = Math.PI; // concave side up
    dish.rotation.z = 0.12;
    put(g, dish, e, n, 9 + size);
    pipe(g, STEEL, 0.1, e, n, e + 0.1, n, 9 + size * 0.6, 4);
  }
  post(g, STEEL, 0.25, 30, 70, 60, 0, 6);
  const mastTop = put(g, new THREE.Mesh(new THREE.SphereGeometry(0.7, 8, 6), RED_LAMP), 70, 60, 30.5);
  mastTop.name = 'beacon';

  // ---- floodlight masts round the works
  for (const [e, n] of [[-120, 40], [120, -60], [-60, -140], [60, 120], [200, -130], [-200, -110]] as const) {
    post(g, STEEL, 0.35, 16, e, n, 0, 8);
    box(g, DARK, 2.4, 1.2, 1, e, n, 16.4);
    box(g, WHITE_LAMP, 2.2, 1.3, 0.2, e, n, 15.9);
  }
  if (opts.lights !== false) {
    const l = new THREE.PointLight(0xffe0b0, 0, 600, 2);
    put(g, l, 0, -40, 60);
    lights.push([l, 6e4]);
  }

  // ---- rovers parked by the garage and out on the tracks
  for (const [e, n, a] of ([[-52, -125, 0.2], [-30, -126, -0.1], [300, 140, 1.2], [-420, 210, 2.3]] as const).slice(0, works.habitat === 1 ? 2 : 4)) {
    const rv = new THREE.Group();
    box(rv, HULL, 7, 3.2, 2.2, 0, 0, 1.9);
    box(rv, DARK, 2, 3, 1.4, 2.4, 0, 3.4);
    for (const de of [-2.5, 2.5]) for (const dn of [-1.8, 1.8]) pipe(rv, DARK, 0.8, de, dn - 0.25, de, dn + 0.25, 0.8, 10);
    rv.rotation.y = a;
    put(g, rv, e, n, 0);
  }

  // ---- surface shuttles on their stand, between the north pads
  if (opts.shuttles !== false && has('shuttles')) {
    for (const e of [-90, 90]) {
      put(g, new THREE.Mesh(new THREE.CylinderGeometry(26, 27, 1.2, 40), SINTER), e, 420, -0.6);
      const l = buildLander();
      l.rotation.z = Math.PI / 2; // lander +X (its up) -> work +y (local up)
      put(g, l, e, 420, LANDER.foot);
    }
  }

  root.userData.glow = glow;
  root.userData.lights = lights;
  setBaseNight(root, 0);
  return root;
}

/**
 * How dark it is at the base, 0 (lunar day) to 1 (night). The lamps and
 * beacons always show; at night they are at full strength and the pad and
 * yard floodlights light the ground.
 */
export function setBaseNight(base: THREE.Object3D, level: number): void {
  const k = Math.min(1, Math.max(0, level));
  for (const [m, full] of (base.userData.glow as Glow[]) ?? []) m.emissiveIntensity = full * (0.35 + 0.65 * k);
  for (const [l, full] of (base.userData.lights as [THREE.PointLight, number][]) ?? []) {
    l.intensity = full * k;
    l.visible = k > 0.01;
  }
}

/** Turn the solar wings to face the sun: sunDir in the base's local axes (x east, y north, z up). */
export function aimBaseSolar(base: THREE.Object3D, sunDir: { x: number; y: number }): void {
  const a = Math.atan2(sunDir.y, sunDir.x);
  for (const w of (base.userData.solar as THREE.Object3D[]) ?? []) w.rotation.y = a; // panel normal starts along east
}
