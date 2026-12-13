// The under-ice station (docs/oceans.md 4, stage O6), from
// art/concepts/ocean-under.png and ocean-cutaway.png, laid out by the sim
// (sim/well.ts STATION: five titanium spheres in a row east-west beside the
// shaft's mouth, two collars facing down, the hub in the middle) and lit by
// the lamps of render/watermath.ts stationLamps, each drawn as a housing with
// its lens exactly where its light comes from.
//
// Each sphere: white plating in gores with weld seams and rivet rows, chips
// and rust streaks running down (render/ocean/paint.ts), a structural girth
// belt, warm portholes in heavy rims, a bolted hatch, pipes and junction
// boxes; a ring catwalk of grating with yellow rails; four square lattice legs
// up to foot plates frozen into the ice; its flood array hanging under it on
// struts; its anchor lamp recessed in its upper south shoulder; ice-wash
// floods on the necks. Between spheres: necks with bolted flanges, ribbed
// cylindrical modules (some with lit windows), a catwalk along the south side,
// pipe runs, tanks and bottle racks slung underneath. Under the collar
// spheres: a trunk down to a flared docking collar with its ring of lamps,
// capture marks and lit throat. Over the hub: the bell's trunk up into the
// ice. Round the shaft's mouth: the well foot's ring girder with its four
// flood arrays.
//
// LOD: each sphere's bay (the sphere, its legs, catwalk, lamps' housings and
// the module to its east) is a THREE.LOD: full detail within LOD_NEAR m of the
// eye, a plain version beyond. Lamp lenses, portholes and throats are always
// drawn (one mesh each: they are the lights a far eye sees).
//
// Frame: the well's (x east, y north, z up, m from the shaft's axis at the
// ice's underside), as render/underwater.ts places stationGroup.
import * as THREE from 'three/webgpu';
import type { Lamp, LampSite } from '../watermath';
import type { WaterMats } from '../oceanmodels';
import { STATION } from '../../sim/well';
import { C, OKit, V, at, box, cyl, disc, grating, lattice, latheZ, panels, plain, ring, rod, sphere, titanium, torus, type Paint } from './okit';

/** Full detail within this distance of a bay's sphere (m); the plain version beyond. */
export const LOD_NEAR = 75;

/** Shared with the sim's collision solids (sim/hydro.ts stationSolids). */
const SH = STATION.shape;
const NECK = SH.neck, MODULE = SH.module, TRUNK = SH.trunk;
const deg = Math.PI / 180;
/** The legs' steel: dark gunmetal (ocean-under.png). */
const LEG: [number, number, number] = [0.25, 0.26, 0.27];
const hash = (i: number, j: number) => {
  const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
type S = LampSite['spheres'][number];

/** A frame with z along dir and x along `across` (made square to dir). */
function face(p: THREE.Vector3, dir: THREE.Vector3, across = V(1, 0, 0)): THREE.Matrix4 {
  const ez = dir.clone().normalize();
  let ex = across.clone().addScaledVector(ez, -across.dot(ez));
  if (ex.lengthSq() < 1e-6) ex = V(0, 1, 0).addScaledVector(ez, -ez.y);
  ex.normalize();
  const ey = ez.clone().cross(ex);
  return new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(p);
}
const v3 = (p: { x: number; y: number; z: number }) => V(p.x, p.y, p.z);

/** The station's lamps sorted by what they hang on. */
function lampsOf(lamps: readonly Lamp[]) {
  const st = lamps.filter((l) => l.group === 'station'), foot = lamps.filter((l) => l.group === 'foot');
  return { st, foot };
}

/** Build the station (both detail levels) in the well's frame. */
export function buildStation(site: LampSite, ceilingAt: (x: number, y: number) => number, mats: WaterMats, lamps: readonly Lamp[] = []): THREE.Group {
  const root = new THREE.Group();
  root.name = 'under-station';
  const glow = new OKit(); // lenses, portholes, throats: always drawn
  const shared = new OKit(); // the foot ring, the hub trunk: always drawn in full (few triangles)
  const { st, foot } = lampsOf(lamps);
  const sp = site.spheres;
  const hubI = sp.length ? sp.reduce((b, s, i) => (Math.abs(s.east) < Math.abs(sp[b].east) ? i : b), 0) : -1;
  const collarOf = (s: S) => site.collars.find((c) => Math.hypot(c.east - s.east, c.north - s.north) < 1);

  sp.forEach((s, i) => {
    const c = V(s.east, s.north, s.z);
    const next = sp[i + 1];
    const k = new OKit(), far = new OKit();
    const r = s.r;

    // ---- the sphere: plating in 16 gores and 8 rows (geometry on the same grid, so each plate is painted whole)
    const pw = (2 * Math.PI * r) / 16, ph = (Math.PI * r) / 8;
    const platePaint = (_c: THREE.Vector3, uv: [number, number]): Paint => {
      const col = Math.floor(uv[0] / pw), row = Math.floor(uv[1] / ph);
      const h = hash(col + i * 17, row);
      return h < 0.08 ? panels(C.grey, pw, ph, 0.7) : h < 0.15 ? panels(C.cream, pw, ph, 0.8) : panels(C.white, pw, ph, 0.65);
    };
    k.add('hull', sphere(r, 64, 32), at(c.x, c.y, c.z), platePaint);
    far.add('hull', sphere(r, 24, 14), at(c.x, c.y, c.z), panels(C.white, pw, ph, 0.6));
    // Girth belt at the equator and a lower ring (the floods' and catwalk's brackets bear on it).
    k.add('hull', cyl(r + 0.07, r + 0.07, -0.3, 0.3, 64, true), at(c.x, c.y, c.z), titanium(C.mid, (2 * Math.PI * r) / 32, 0.6, 0.5));
    for (const dz of [-0.3, 0.3]) k.add('hull', torus(r + 0.07, 0.06, 4, 64), at(c.x, c.y, c.z + dz), plain(C.dark, 0.5));
    const lowZ = -0.72 * r, lowR = Math.sqrt(r * r - lowZ * lowZ);
    k.add('hull', torus(lowR + 0.05, 0.1, 6, 48), at(c.x, c.y, c.z + lowZ), plain(C.mid, 0.6));
    // Portholes in heavy rims, warm; the big bolted hatch on the south side.
    const ports: [number, number][] = [[-62, 14], [-118, 14], [-90, 30], [55, 12], [125, 12]];
    for (const [az, el] of ports) {
      const n = V(Math.cos(el * deg) * Math.cos(az * deg), Math.cos(el * deg) * Math.sin(az * deg), Math.sin(el * deg));
      const p = c.clone().addScaledVector(n, r);
      const m = face(p, n, V(0, 0, 1));
      k.add('hull', cyl(0.5, 0.42, -0.1, 0.14, 20), m, titanium(C.mid, 0, 0, 0.5));
      k.add('hull', torus(0.31, 0.07, 6, 20), m.clone().multiply(at(0, 0, 0.15)), plain(C.steel, 0.4));
      for (let q = 0; q < 10; q++) {
        const b = (q / 10) * Math.PI * 2;
        k.add('hull', cyl(0.03, 0.03, 0.14, 0.19, 5), m.clone().multiply(at(0.43 * Math.cos(b), 0.43 * Math.sin(b), 0)), plain(C.steel));
      }
      glow.add('porthole', disc(0.27, 16), m.clone().multiply(at(0, 0, 0.12)));
    }
    {
      const n = V(0, -Math.cos(28 * deg), -Math.sin(28 * deg)), p = c.clone().addScaledVector(n, r);
      const m = face(p, n, V(1, 0, 0));
      k.add('hull', cyl(0.95, 0.9, -0.1, 0.12, 28), m, plain(C.grey, 0.7));
      k.add('hull', cyl(0.72, 0.72, 0.12, 0.2, 28), m, plain(C.mid, 0.5));
      for (let q = 0; q < 16; q++) {
        const b = (q / 16) * Math.PI * 2;
        k.add('hull', cyl(0.04, 0.04, 0.12, 0.18, 5), m.clone().multiply(at(0.84 * Math.cos(b), 0.84 * Math.sin(b), 0)), plain(C.steel));
      }
      k.add('hull', box(0.3, 0.45, 0.25), m.clone().multiply(at(0, 0.95, 0.12)), plain(C.dark)); // hinge
      k.add('hull', rod(V(-0.35, 0, 0.24), V(0.35, 0, 0.24), 0.04, 6), m, plain(C.yellow, 0.4)); // the handle
    }
    // Pipes over the north shoulder and junction boxes.
    for (const az of [70, 110]) {
      const g = torus(r + 0.28, 0.09, 6, 24, Math.PI * 0.42);
      const m = new THREE.Matrix4().makeRotationZ(az * deg).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)).setPosition(c);
      k.add('hull', g, m, plain(C.steel, 0.5));
    }
    for (const [az, el] of [[20, -10], [160, -12], [90, 20]] as const) {
      const n = V(Math.cos(el * deg) * Math.cos(az * deg), Math.cos(el * deg) * Math.sin(az * deg), Math.sin(el * deg));
      k.add('hull', box(0.7, 0.5, 0.4), face(c.clone().addScaledVector(n, r + 0.15), n, V(0, 0, 1)), plain(C.grey, 0.7));
    }

    // ---- the ring catwalk: grating, toe band, brackets, yellow rails
    const dz = SH.deck * r, ri = Math.sqrt(r * r - dz * dz) - 0.1, ro = ri + SH.deckW;
    k.add('hull', ring(ri, ro, 64), at(c.x, c.y, c.z + dz), grating(C.mid, 0.5));
    k.add('hull', cyl(ro, ro, -0.18, 0.08, 64, true), at(c.x, c.y, c.z + dz), plain(C.yellow, 0.5));
    k.add('hull', cyl(ro, ro, -0.18, 0, 64, true), at(c.x, c.y, c.z + dz - 0.01), plain(C.dark));
    for (const h of [0.55, 1.1]) k.add('hull', torus(ro - 0.05, 0.035, 4, 64), at(c.x, c.y, c.z + dz + h), plain(C.yellow, 0.4));
    for (let q = 0; q < 20; q++) {
      const a = (q / 20) * Math.PI * 2, x = c.x + (ro - 0.05) * Math.cos(a), y = c.y + (ro - 0.05) * Math.sin(a);
      k.add('hull', rod(V(x, y, c.z + dz), V(x, y, c.z + dz + 1.1), 0.03, 4), null, plain(C.yellow, 0.4));
      if (q % 4 === 0) k.add('hull', rod(V(c.x + ro * Math.cos(a), c.y + ro * Math.sin(a), c.z + dz - 0.1), V(c.x + lowR * Math.cos(a), c.y + lowR * Math.sin(a), c.z + lowZ), 0.07, 5), null, plain(C.mid));
    }

    // ---- legs: square lattice from the shoulders up to foot plates frozen into the ice
    for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const n = V(dx * 0.55, dy * 0.55, 0.63).normalize();
      const a = c.clone().addScaledVector(n, r + 0.1);
      const tx = c.x + dx * SH.legOut[0], ty = c.y + dy * SH.legOut[1];
      const top = ceilingAt(tx, ty);
      const b = V(tx, ty, top + 1.2);
      for (const g of lattice(a, b, 1.4, 0.13, 1.4)) k.add('hull', g, null, plain(LEG, 0.55));
      k.add('hull', box(1.6, 1.6, 0.35), face(c.clone().addScaledVector(n, r + 0.05), n), plain(C.dark, 0.6));
      k.add('hull', box(2.8, 2.8, 0.5), at(tx, ty, top - 0.05), titanium(C.mid, 1.4, 1.4, 0.8));
      for (const [ex, ey] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) k.add('hull', rod(V(tx + ex * 1.1, ty + ey * 1.1, top - 0.3), V(tx + ex * 1.1, ty + ey * 1.1, top + 1.5), 0.09, 6, false), null, plain(C.steel, 0.6));
      // Far: one square member.
      const d = b.clone().sub(a), L = d.length();
      far.add('hull', box(1.1, 1.1, L), face(a.clone().add(b).multiplyScalar(0.5), d), plain(LEG, 0.5));
    }

    // ---- the neck and module to the next sphere east
    if (next) {
      const x0 = c.x, x1 = next.east;
      const L = x1 - x0;
      const sIn = Math.sqrt(r * r - NECK * NECK) - 0.15, sOut = Math.sqrt(next.r * next.r - NECK * NECK) - 0.15;
      // Neck, a domed bulkhead, the ribbed body, a dome, the neck into the next sphere.
      const d0 = r + 1.5, d1 = L - next.r - 1.5, dl = 1.5;
      const dome = (z0: number, dir: number): [number, number][] =>
        Array.from({ length: 5 }, (_, q) => { const a = ((q + 1) / 5) * (Math.PI / 2); return [z0 + dir * dl * (1 - Math.cos(a)), NECK + (MODULE - NECK) * Math.sin(a)] as [number, number]; });
      const mod: [number, number][] = [
        [sIn, NECK], [d0, NECK], ...dome(d0, 1),
        ...dome(d1, -1).reverse(), [d1, NECK], [L - sOut, NECK],
      ];
      const b0 = d0 + dl, b1 = d1 - dl;
      // A lathe about x: latheZ then turn z -> x.
      const toX = new THREE.Matrix4().makeRotationY(Math.PI / 2);
      const rib = 1.4;
      const modPaint = (_c: THREE.Vector3, uv: [number, number]): Paint => {
        const col = Math.floor(uv[0] / ((2 * Math.PI * MODULE) / 12)), row = Math.floor(uv[1] / rib);
        return hash(col + i * 5, row + 3) < 0.1 ? panels(C.cream, (2 * Math.PI * MODULE) / 12, rib, 0.75) : panels(C.white, (2 * Math.PI * MODULE) / 12, rib, 0.65);
      };
      // The body's rings on the plating's rows (multiples of rib along it), so each plate is painted whole.
      const profile: [number, number][] = mod.slice(0, 7);
      for (let z = Math.ceil(b0 / rib + 0.01) * rib; z < b1 - 0.05; z += rib) profile.push([z, MODULE]);
      profile.push(...mod.slice(7));
      k.add('hull', latheZ(profile, 48, MODULE), toX.clone().setPosition(c), modPaint);
      far.add('hull', latheZ(mod, 16, MODULE), toX.clone().setPosition(c), panels(C.white, 1.2, 1.4, 0.6));
      // Flanges at the necks (bolted), ribs along the module.
      for (const fx of [r + 1.1, L - next.r - 1.1]) {
        k.add('hull', torus(NECK + 0.12, 0.14, 6, 32), toX.clone().setPosition(c.x + fx, c.y, c.z), plain(C.mid, 0.6));
        for (let q = 0; q < 16; q++) {
          const b = (q / 16) * Math.PI * 2;
          k.add('hull', rod(V(c.x + fx - 0.18, c.y + (NECK + 0.2) * Math.cos(b), c.z + (NECK + 0.2) * Math.sin(b)), V(c.x + fx + 0.18, c.y + (NECK + 0.2) * Math.cos(b), c.z + (NECK + 0.2) * Math.sin(b)), 0.035, 5), null, plain(C.steel));
        }
      }
      for (let fx = Math.ceil(b0 / rib + 0.01) * rib; fx < b1 - 0.05; fx += rib) {
        k.add('hull', torus(MODULE + 0.04, 0.06, 4, 48), toX.clone().setPosition(c.x + fx, c.y, c.z), plain(C.mid, 0.6));
      }
      // Windows (lit rooms) along the south side of the modules next to the hub.
      if (i === hubI - 1 || i === hubI) {
        for (let fx = Math.ceil(b0 / rib + 0.01) * rib; fx < b1 - 1.4; fx += rib) {
          const nn = V(0, -Math.cos(10 * deg), Math.sin(10 * deg));
          const p = V(c.x + fx + 0.7, c.y + nn.y * MODULE, c.z + nn.z * MODULE);
          k.add('hull', torus(0.2, 0.05, 5, 16), face(p.clone().addScaledVector(nn, 0.03), nn), plain(C.steel, 0.4));
          glow.add('porthole', disc(0.19, 12), face(p.clone().addScaledVector(nn, 0.04), nn));
        }
      }
      // The south catwalk along it: deck, toe band, rails on the outer side, brackets.
      const y = c.y - MODULE - SH.walkOut, zc = c.z + dz;
      const xa = c.x + ro - 0.4, xb = c.x + L - ro + 0.4;
      k.add('hull', box(xb - xa, 1.3, 0.06), at((xa + xb) / 2, y, zc), grating(C.mid, 0.5));
      for (const sy of [-1, 1]) k.add('hull', box(xb - xa, 0.05, 0.2), at((xa + xb) / 2, y + sy * 0.65, zc - 0.05), plain(sy < 0 ? C.yellow : C.dark, 0.5));
      for (const h of [0.55, 1.1]) k.add('hull', rod(V(xa, y - 0.62, zc + h), V(xb, y - 0.62, zc + h), 0.035, 5), null, plain(C.yellow, 0.4));
      for (let x = xa; x <= xb + 0.01; x += (xb - xa) / Math.round((xb - xa) / 1.6)) {
        k.add('hull', rod(V(x, y - 0.62, zc), V(x, y - 0.62, zc + 1.1), 0.03, 4), null, plain(C.yellow, 0.4));
      }
      for (let x = xa + 1; x < xb; x += 3) k.add('hull', rod(V(x, y + 0.65, zc - 0.05), V(x, c.y - MODULE * 0.6, c.z - MODULE * 0.75), 0.06, 5), null, plain(C.mid));
      // Pipe runs along the north top, on saddles.
      for (const [py, pz, pr] of [[2.3, 1.95, 0.13], [2.75, 1.3, 0.09]] as const) {
        k.add('hull', rod(V(c.x + r + 1.0, c.y + py, c.z + pz), V(c.x + L - next.r - 1.0, c.y + py, c.z + pz), pr, 8), null, plain(pr > 0.1 ? C.steel : C.grey, 0.5));
        for (let x = c.x + r + 2.6; x < c.x + L - next.r - 2; x += 2.8) k.add('hull', box(0.15, 0.35, 0.35), at(x, c.y + py - 0.08, c.z + pz - 0.12), plain(C.dark));
      }
      // What hangs under it: a long tank, or a rack of bottles.
      if (i % 2 === 0) {
        const tz = c.z - MODULE - 1.7, tL = Math.min(8, L - 2 * r - 6), tx = c.x + L / 2;
        const tp: [number, number][] = [];
        for (let q = 0; q <= 6; q++) { const a = (q / 6) * (Math.PI / 2); tp.push([-tL / 2 + 1.2 - 1.2 * Math.cos(a), 1.2 * Math.sin(a)]); }
        for (let q = 0; q <= 6; q++) { const a = (q / 6) * (Math.PI / 2); tp.push([tL / 2 - 1.2 + 1.2 * Math.sin(a), 1.2 * Math.cos(a)]); }
        k.add('hull', latheZ(tp, 24, 1.2), toX.clone().setPosition(tx, c.y + 0.6, tz), panels(C.white, (2 * Math.PI * 1.2) / 8, 1.6, 0.7));
        for (const ox of [-tL / 4, tL / 4]) {
          k.add('hull', torus(1.24, 0.07, 4, 24), toX.clone().setPosition(tx + ox, c.y + 0.6, tz), plain(C.dark));
          for (const sy of [-0.8, 0.8]) k.add('hull', rod(V(tx + ox, c.y + 0.6 + sy, tz + 0.8), V(tx + ox, c.y + sy * 0.9, c.z - MODULE * 0.9), 0.06, 5), null, plain(C.mid));
        }
        far.add('hull', cyl(1.2, 1.2, -tL / 2, tL / 2, 10), toX.clone().setPosition(tx, c.y + 0.6, tz), plain(C.white));
      } else {
        const tx = c.x + L / 2, tz = c.z - MODULE - 0.4;
        k.add('hull', box(4.2, 1.8, 0.2), at(tx, c.y, tz), plain(C.mid, 0.6));
        for (const [ox, oy] of [[-1.5, -0.45], [-0.5, -0.45], [0.5, -0.45], [1.5, -0.45], [-1.0, 0.45], [0, 0.45], [1.0, 0.45]]) {
          const bp: [number, number][] = [[-2.8, 0], [-2.8, 0.32], [-2.65, 0.42], [-0.3, 0.42], [-0.1, 0.2], [0, 0]];
          k.add('hull', latheZ(bp, 14, 0.42), at(tx + ox, c.y + oy, tz), titanium(C.grey, 0, 0, 0.6));
          k.add('hull', torus(0.44, 0.035, 4, 14), at(tx + ox, c.y + oy, tz - 1.0), plain(C.dark));
        }
        for (const [ox, oy] of [[-2, -0.8], [2, -0.8], [-2, 0.8], [2, 0.8]]) k.add('hull', rod(V(tx + ox, c.y + oy, tz), V(tx + ox * 0.9, c.y + oy * 0.9, c.z - MODULE * 0.85), 0.05, 4), null, plain(C.mid));
      }
    } else {
      // The east end: a lamp boom out from the sphere.
      endBoom(k, c, r, 1);
    }
    if (i === 0) endBoom(k, c, r, -1);

    // ---- the collar under it (a trunk down to a flared docking collar)
    const col = collarOf(s);
    if (col) {
      const top = c.z - Math.sqrt(r * r - TRUNK * TRUNK) + 0.2, mz = col.z;
      k.add('hull', cyl(TRUNK, TRUNK, mz + 1.0, top, 32, true), at(col.east, col.north, 0), panels(C.white, (2 * Math.PI * TRUNK) / 8, 1.0, 0.7));
      far.add('hull', cyl(TRUNK, TRUNK, mz + 1.0, top, 12, true), at(col.east, col.north, 0), plain(C.white));
      collar(k, far, glow, V(col.east, col.north, mz));
    }
    // The hub: the bell's trunk up into the ice.
    if (i === hubI) {
      const top = ceilingAt(c.x, c.y) + 2.5, z0 = c.z + Math.sqrt(r * r - 4) - 0.2;
      const tp: [number, number][] = [];
      for (let z = z0; z < top; z += 1.5) tp.push([z, 2.0]);
      tp.push([top, 2.0]);
      shared.add('hull', latheZ(tp, 40, 2.0), at(c.x, c.y, 0), panels(C.white, (2 * Math.PI * 2) / 10, 1.5, 0.75));
      for (let z = z0 + 1.5; z < top - 1; z += 1.5) shared.add('hull', torus(2.05, 0.07, 4, 40), at(c.x, c.y, z), plain(C.mid, 0.6));
      shared.add('hull', torus(2.2, 0.18, 6, 40), at(c.x, c.y, z0 + 0.6), plain(C.mid, 0.6));
      const iz = ceilingAt(c.x, c.y);
      shared.add('hull', cyl(3.6, 3.2, iz - 0.6, iz + 0.3, 40), at(c.x, c.y, 0), titanium(C.mid, 1.8, 0.9, 0.8));
    }

    // ---- this sphere's lamps: housings (detail), and their lenses (always)
    for (const l of st) {
      const p = v3(l.p), d = v3(l.d).normalize();
      const own = Math.hypot(p.x - c.x, p.y - c.y) < r + 3.2 && Math.abs(p.z - c.z) < r + 3;
      if (!own) continue;
      const m = face(p, d, V(1, 0, 0));
      if (p.y < c.y - r - 0.5 && p.z > c.z) {
        // A hull-wash flood on an outrigger from the south leg's shoulder: a can, a yoke, two struts back to the leg.
        k.add('hull', cyl(0.4, 0.44, -0.6, 0.02, 18), m, plain(C.grey, 0.6));
        k.add('hull', torus(0.4, 0.055, 6, 20), m.clone().multiply(at(0, 0, 0.02)), plain(C.dark));
        far.add('hull', cyl(0.42, 0.42, -0.6, 0.02, 8), m, plain(C.grey));
        glow.add('lamp', disc(0.33, 16), m.clone().multiply(at(0, 0, 0.025)));
        for (const sx of [-0.5, 0.5]) k.add('hull', rod(V(sx, 0, -0.3).applyMatrix4(m), V(sx * 1.1, 0, -0.75).applyMatrix4(m), 0.04, 5), null, plain(C.mid));
        const back = p.clone().addScaledVector(d, -0.75);
        const side = Math.sign(p.x - c.x) || 1;
        const n = V(side * 0.55, -0.55, 0.63).normalize();
        const shoulder = c.clone().addScaledVector(n, r + 0.3), up = c.clone().addScaledVector(n, r + 2.4);
        k.add('hull', rod(back, shoulder, 0.11, 6, false), null, plain(LEG, 0.55));
        k.add('hull', rod(back, up, 0.08, 6, false), null, plain(LEG, 0.55));
        k.add('hull', box(0.4, 0.4, 0.4), at(back.x, back.y, back.z), plain(C.dark));
        far.add('hull', rod(back, shoulder, 0.12, 4, false), null, plain(LEG));
      } else if (l.kW >= 60 && l.d.z < -0.5) {
        // The flood array under the sphere: a housing of six lamps on struts.
        k.add('hull', box(2.5, 1.2, 0.45), m.clone().multiply(at(0, 0, -0.24)), plain(C.dark, 0.6));
        k.add('hull', box(2.7, 1.4, 0.08), m.clone().multiply(at(0, 0, -0.02)), plain(C.mid, 0.5));
        far.add('hull', box(2.5, 1.2, 0.5), m.clone().multiply(at(0, 0, -0.25)), plain(C.dark));
        for (const [ox, oy] of [[-0.85, -0.3], [0, -0.3], [0.85, -0.3], [-0.85, 0.3], [0, 0.3], [0.85, 0.3]]) {
          glow.add('lamp', disc(0.22, 12), m.clone().multiply(at(ox, oy, 0.01)));
          k.add('hull', torus(0.24, 0.035, 4, 14), m.clone().multiply(at(ox, oy, 0.01)), plain(C.steel));
        }
        // Struts from the housing's back corners up to the sphere's underside.
        for (const [ox, oy] of [[-1.1, -0.45], [1.1, -0.45], [-1.1, 0.45], [1.1, 0.45]]) {
          const q = V(ox, oy, -0.45).applyMatrix4(m);
          const top = V(q.x * 0.6 + c.x * 0.4, q.y * 0.6 + c.y * 0.4, c.z - Math.sqrt(Math.max(0, r * r - (q.x - c.x) ** 2 * 0.36 - (q.y - c.y) ** 2 * 0.36)) + 0.1);
          k.add('hull', rod(q, top, 0.07, 5), null, plain(C.mid, 0.5));
        }
      } else if (l.kW >= 40 && l.d.z > 0.5 && Math.hypot(p.x - c.x, p.y - c.y) < r) {
        // The anchor lamp: recessed in the sphere's shoulder.
        k.add('hull', cyl(0.5, 0.5, -0.5, 0.08, 18), m, plain(C.dark, 0.4));
        k.add('hull', torus(0.48, 0.07, 6, 20), m.clone().multiply(at(0, 0, 0.08)), plain(C.steel));
        glow.add('lamp', disc(0.4, 16), m.clone().multiply(at(0, 0, 0.09)));
      } else if (l.kW >= 40) {
        // Ice-wash and end-wash floods: a can on a bracket.
        k.add('hull', cyl(0.46, 0.5, -0.7, 0.02, 18), m, plain(C.grey, 0.6));
        k.add('hull', torus(0.45, 0.06, 6, 20), m.clone().multiply(at(0, 0, 0.02)), plain(C.dark));
        far.add('hull', cyl(0.48, 0.48, -0.7, 0.02, 8), m, plain(C.grey));
        glow.add('lamp', disc(0.38, 16), m.clone().multiply(at(0, 0, 0.025)));
        // The bracket: from the can's back down to the neck or boom under it.
        const back = p.clone().addScaledVector(d, -0.65);
        const under = V(back.x, c.y + (back.y - c.y) * 0.3, c.z + (back.z - c.z) * 0.3);
        k.add('hull', rod(back, under, 0.1, 6, false), null, plain(C.mid, 0.6));
        k.add('hull', box(0.5, 0.5, 0.5), at(under.x, under.y, under.z), plain(C.dark));
      }
    }

    // ---- the LOD: the bay drawn about its sphere's centre
    const lod = new THREE.LOD();
    lod.name = `bay-${i}`;
    lod.position.copy(c);
    const near = k.build(mats, `bay-${i}`), farG = far.build(mats, `bay-${i}-far`);
    for (const g of [near, farG]) {
      g.traverse((o) => { const mesh = o as THREE.Mesh; if (mesh.isMesh) { mesh.geometry.translate(-c.x, -c.y, -c.z); mesh.geometry.computeBoundingSphere(); } });
    }
    lod.addLevel(near, 0);
    lod.addLevel(farG, LOD_NEAR);
    root.add(lod);
  });

  // ---- collars' approach lights and the foot's arrays (the foot ring is shared)
  for (const l of st) {
    if (l.kW > 20 || l.d.z > -0.99) continue;
    // The collar's approach light: a small lamp on the throat's hatch (watermath.ts stationLamps).
    glow.add('lamp', disc(0.25, 12, true), at(l.p.x, l.p.y, l.p.z));
  }
  if (foot.length) footRing(shared, glow, site, foot);

  root.add(shared.build(mats, 'station-shared'));
  root.add(glow.build(mats, 'station-glow'));
  return root;
}

/** A lamp boom off an end sphere (side +1 east, -1 west): the end-wash and ice-wash floods' platform. */
function endBoom(k: OKit, c: THREE.Vector3, r: number, side: number) {
  const toX = new THREE.Matrix4().makeRotationY((side * Math.PI) / 2).setPosition(c);
  k.add('hull', latheZ([[r - 0.4, 0.95], [r + 1.7, 0.95], [r + 1.7, 0.6], [r + 1.75, 0]], 24, 0.95), toX, panels(C.grey, 1.0, 1.0, 0.7));
  k.add('hull', torus(1.0, 0.1, 6, 24), toX.clone().multiply(at(0, 0, r + 0.6)), plain(C.dark));
  k.add('hull', box(2.4, 2.6, 0.12), at(c.x + side * (r + 0.9), c.y + 0.3, c.z + 0.95), grating(C.mid));
}

/** The docking collar at mouth m (facing down): a flared lathe, the bolt ring, lamps, capture marks, the lit throat. */
function collar(k: OKit, far: OKit, glow: OKit, m: THREE.Vector3) {
  const z = m.z;
  // Profile (z, r) running so the outside faces out: up the inside of the throat, then down the outside.
  const R = SH.collarR, T = SH.throatR, H = SH.throatH;
  const outer: [number, number][] = [[z + SH.collarH, TRUNK], [z + 0.75, 2.2], [z + 0.6, R - 0.05], [z + 0.05, R], [z, R - 0.15], [z, T + 0.14], [z + 0.05, T], [z + H + 0.02, T], [z + H + 0.02, 0]];
  // latheZ faces out on the left of the profile's direction: run it from the throat's hatch outwards so the faces point out and down.
  const prof = outer.slice().reverse();
  k.add('hull', latheZ(prof, 48, 2.9), at(m.x, m.y, 0), titanium(C.mid, (2 * Math.PI * 2.9) / 24, 0.5, 0.6));
  far.add('hull', latheZ(prof, 16, 2.9), at(m.x, m.y, 0), plain(C.mid));
  // Bolt ring on the flange's face, capture marks (functional: yellow and black), the lamp ring.
  for (let q = 0; q < 32; q++) {
    const a = (q / 32) * Math.PI * 2;
    k.add('hull', cyl(0.045, 0.045, z - 0.06, z, 5), at(m.x + 2.38 * Math.cos(a), m.y + 2.38 * Math.sin(a), 0), plain(C.steel));
  }
  for (let q = 0; q < 4; q++) {
    const a = (q / 4) * Math.PI * 2;
    k.add('hull', box(0.5, 0.12, 0.02), new THREE.Matrix4().makeRotationZ(a).setPosition(m.x + 2.05 * Math.cos(a), m.y + 2.05 * Math.sin(a), z - 0.01), plain(C.yellow, 0.3));
  }
  for (let q = 0; q < 8; q++) {
    const a = ((q + 0.5) / 8) * Math.PI * 2, x = m.x + 2.65 * Math.cos(a), y = m.y + 2.65 * Math.sin(a);
    k.add('hull', cyl(0.18, 0.18, z - 0.15, z + 0.05, 10), at(x, y, 0), plain(C.dark));
    glow.add('lamp', disc(0.13, 10, true), at(x, y, z - 0.155));
  }
  glow.add('throat', disc(1.82, 32, true), at(m.x, m.y, z + 0.88));
  k.add('hull', torus(1.2, 0.05, 4, 32), at(m.x, m.y, z + 0.86), plain(C.dark)); // hatch seam
}

/** The well foot: a ring girder round the shaft's mouth carrying its four flood arrays. */
function footRing(k: OKit, glow: OKit, site: LampSite, lamps: readonly Lamp[]) {
  const ri = site.bore / 2 + 0.4, ro = site.bore / 2 + 3.9;
  k.add('hull', latheZ([[-1.0, ro], [-0.2, ro], [-0.2, ri], [-1.0, ri], [-1.0, ro]], 64, ro), null, titanium(C.mid, (2 * Math.PI * ro) / 32, 0.8, 0.7));
  for (let q = 0; q < 16; q++) {
    const a = (q / 16) * Math.PI * 2;
    k.add('hull', box(ro - ri, 0.25, 0.6), new THREE.Matrix4().makeRotationZ(a).setPosition(((ri + ro) / 2) * Math.cos(a), ((ri + ro) / 2) * Math.sin(a), -1.3), plain(C.dark, 0.6));
  }
  for (let q = 0; q < 48; q++) {
    const a = (q / 48) * Math.PI * 2;
    k.add('hull', cyl(0.05, 0.05, -1.08, -1.0, 5), at((ri + 0.4) * Math.cos(a), (ri + 0.4) * Math.sin(a), 0), plain(C.steel));
  }
  for (const l of lamps) {
    const p = v3(l.p), d = v3(l.d).normalize();
    const m = face(p, d, V(-p.y, p.x, 0));
    k.add('hull', box(2.2, 1.1, 0.45), m.clone().multiply(at(0, 0, -0.24)), plain(C.dark, 0.6));
    for (const [ox, oy] of [[-0.7, -0.27], [0, -0.27], [0.7, -0.27], [-0.7, 0.27], [0, 0.27], [0.7, 0.27]]) {
      glow.add('lamp', disc(0.2, 12), m.clone().multiply(at(ox, oy, 0.01)));
      k.add('hull', torus(0.22, 0.03, 4, 14), m.clone().multiply(at(ox, oy, 0.01)), plain(C.steel));
    }
    const back = V(0, 0, -0.5).applyMatrix4(m);
    k.add('hull', rod(back, V(back.x, back.y, -1.0), 0.12, 6), null, plain(C.mid));
  }
}
