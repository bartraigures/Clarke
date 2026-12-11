// Lumpy shapes for small moons and asteroids. Where a body's real proportions
// are known (Phobos, Deimos, Eros...) those are used; the rest get a random but
// repeatable shape, less round the smaller they are. Craters and surface
// mottling are invented, apart from Phobos's great crater Stickney.
import * as THREE from 'three/webgpu';

/** Real half-lengths in km: towards the parent / long axis, across, and pole to pole. */
const KNOWN: Record<string, [number, number, number]> = {
  phobos: [13.0, 11.4, 9.1],
  deimos: [8.0, 6.1, 5.1],
  amalthea: [125, 73, 64],
  hyperion: [180, 133, 103],
  proteus: [212, 208, 201],
  eros: [17.2, 5.6, 5.6],
  ida: [29.9, 12.7, 9.3],
  gaspra: [9.1, 5.2, 4.5],
  bennu: [0.282, 0.268, 0.249],
  apophis: [0.225, 0.17, 0.16],
  psyche: [139, 116, 94],
  vesta: [286, 279, 223],
  pallas: [284, 266, 239],
  juno: [144, 125, 100],
};

/** A named crater: longitude and latitude (deg, east positive), angular radius (rad), depth (fraction of radius). */
const LANDMARKS: Record<string, [number, number, number, number][]> = {
  phobos: [[-49, 1, 0.42, 0.11]], // Stickney, 9 km across on a 22 km moon
  vesta: [[-59, -75, 0.85, 0.07]], // Rheasilvia, the giant south-polar basin
};

function rng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** Smooth 3D value noise in 0..1, with its own lattice per seed. */
function makeNoise(seed: number) {
  const hash = (x: number, y: number, z: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ seed;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const fade = (t: number) => t * t * (3 - 2 * t);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const noise = (x: number, y: number, z: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
    return lerp(
      lerp(lerp(hash(xi, yi, zi), hash(xi + 1, yi, zi), u), lerp(hash(xi, yi + 1, zi), hash(xi + 1, yi + 1, zi), u), v),
      lerp(lerp(hash(xi, yi, zi + 1), hash(xi + 1, yi, zi + 1), u), lerp(hash(xi, yi + 1, zi + 1), hash(xi + 1, yi + 1, zi + 1), u), v),
      w,
    );
  };
  /** Several layers of noise, centred on zero. */
  return (x: number, y: number, z: number, octaves: number) => {
    let sum = 0, amp = 0.5, f = 1;
    for (let o = 0; o < octaves; o++) {
      sum += amp * (noise(x * f + 17.3, y * f + 5.1, z * f + 9.7) - 0.5);
      amp *= 0.5;
      f *= 2.03;
    }
    return sum;
  };
}

/** Bodies that get a lumpy shape: asteroids, and small moons with no photographic map. */
export function isRock(id: string, kind: string, radius: number): boolean {
  return id in KNOWN || kind === 'asteroid' || (kind === 'moon' && radius < 220e3);
}

/**
 * A unit-sized lumpy globe for the body (scale it by the body's mean radius).
 * Poles are along y and longitude 0 along +x, matching the plain spheres.
 * Also returns how far its longest axis sticks out, as a multiple of the radius.
 */
export function buildRock(id: string, radius: number): { geometry: THREE.BufferGeometry; reach: number } {
  const r = rng(id);
  const fbm = makeNoise(Math.floor(r() * 2 ** 31));

  // Proportions: real if known, otherwise random, and rounder for bigger bodies
  // (gravity pulls anything much over 200 km across into a ball).
  let axes = KNOWN[id];
  if (!axes) {
    const odd = Math.min(0.5, Math.max(0.04, 0.5 - 0.42 * Math.min(1, radius / 200e3)));
    axes = [1 + r() * odd, 1, 1 - r() * odd * 0.8];
  }
  const mean = Math.cbrt(axes[0] * axes[1] * axes[2]);
  const [ax, ay, az] = [axes[0] / mean, axes[2] / mean, axes[1] / mean]; // x: long, y: pole, z: across
  const lumpiness = Math.min(0.16, Math.max(0.02, 0.16 - 0.13 * Math.min(1, radius / 250e3)));

  // Craters: a few big ones, many small.
  const craters: { x: number; y: number; z: number; cosLimit: number; rho: number; depth: number }[] = [];
  const add = (x: number, y: number, z: number, rho: number, depth: number) =>
    craters.push({ x, y, z, cosLimit: Math.cos(Math.min(Math.PI, rho * 1.5)), rho, depth });
  for (const [lon, lat, rho, depth] of LANDMARKS[id] ?? []) {
    const l = (lon * Math.PI) / 180, p = (lat * Math.PI) / 180;
    add(Math.cos(p) * Math.cos(l), Math.sin(p), -Math.cos(p) * Math.sin(l), rho, depth);
  }
  const scatter = (count: number, lo: number, hi: number) => {
    for (let k = 0; k < count; k++) {
      const z = 2 * r() - 1, a = 2 * Math.PI * r(), s = Math.sqrt(1 - z * z);
      const rho = lo + (hi - lo) * r() * r();
      add(s * Math.cos(a), z, s * Math.sin(a), rho, rho * (0.22 + 0.12 * r()));
    }
  };
  scatter(5 + Math.floor(r() * 5), 0.12, 0.34);
  scatter(200, 0.035, 0.12);

  /** Surface radius in direction (x, y, z), and how much craters have dug in there. */
  const surface = (x: number, y: number, z: number, out: { r: number; dug: number }) => {
    let R = 1 / Math.sqrt((x / ax) ** 2 + (y / ay) ** 2 + (z / az) ** 2);
    R *= 1 + lumpiness * 2 * fbm(x * 1.6, y * 1.6, z * 1.6, 4) + 0.012 * fbm(x * 14, y * 14, z * 14, 3);
    let dug = 0;
    for (const c of craters) {
      const cos = x * c.x + y * c.y + z * c.z;
      if (cos < c.cosLimit) continue;
      const t = Math.acos(Math.min(1, cos)) / c.rho;
      if (t < 1) {
        const bowl = (1 - t * t) ** 2;
        R -= c.depth * bowl;
        dug += bowl * Math.min(1, c.rho * 6);
      }
      R += 0.22 * c.depth * Math.exp(-(((t - 1) / 0.22) ** 2)); // raised rim
    }
    out.r = R;
    out.dug = dug;
  };

  const geometry = new THREE.SphereGeometry(1, 384, 192);
  const pos = geometry.attributes.position, nor = geometry.attributes.normal;
  const col = new Float32Array(pos.count * 3);
  const s0 = { r: 0, dug: 0 }, s1 = { r: 0, dug: 0 }, s2 = { r: 0, dug: 0 };
  const d = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3();
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
  const EPS = 0.004;
  let reach = 0;
  for (let n = 0; n < pos.count; n++) {
    d.set(pos.getX(n), pos.getY(n), pos.getZ(n)).normalize();
    // Two directions along the surface, to find which way it faces.
    t1.set(-d.z, 0, d.x);
    if (t1.lengthSq() < 1e-8) t1.set(1, 0, 0);
    t1.normalize();
    t2.crossVectors(d, t1);
    surface(d.x, d.y, d.z, s0);
    p0.copy(d).multiplyScalar(s0.r);
    p1.copy(d).addScaledVector(t1, EPS).normalize();
    surface(p1.x, p1.y, p1.z, s1);
    p1.multiplyScalar(s1.r).sub(p0);
    p2.copy(d).addScaledVector(t2, EPS).normalize();
    surface(p2.x, p2.y, p2.z, s2);
    p2.multiplyScalar(s2.r).sub(p0);
    p1.cross(p2).normalize();
    if (p1.dot(d) < 0) p1.negate();
    pos.setXYZ(n, p0.x, p0.y, p0.z);
    nor.setXYZ(n, p1.x, p1.y, p1.z);
    reach = Math.max(reach, s0.r);
    // Mottled regolith, darker in crater floors, with a faint warm/cool drift.
    const shade = Math.min(1.25, Math.max(0.35,
      0.86 + 0.5 * fbm(d.x * 3, d.y * 3, d.z * 3, 4) + 0.35 * fbm(d.x * 24, d.y * 24, d.z * 24, 3) - 0.22 * Math.min(1, s0.dug)));
    const warm = 0.06 * fbm(d.x * 2 + 40, d.y * 2, d.z * 2, 2);
    col[n * 3] = shade * (1 + warm);
    col[n * 3 + 1] = shade;
    col[n * 3 + 2] = shade * (1 - warm);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geometry.computeBoundingSphere();
  return { geometry, reach };
}
