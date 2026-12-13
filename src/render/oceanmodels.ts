// Placeholder models under the ice for stage O3 (docs/oceans.md): the smack,
// the bell and the under-ice station, in plain shapes with the right sizes,
// layout and lamps, so the light has something to fall on. Stage O6 replaces
// them with models built from the concepts (ocean-smack.png, ocean-under.png).
// Every lamp head sits where render/watermath.ts puts its light.
import * as THREE from 'three/webgpu';
import { SMACK_LAMPS, type Lamp, type LampSite } from './watermath';

/** The underwater materials (render/underwater.ts waterMaterial): every one lit by the lamps through the water. */
export interface WaterMats {
  ice: THREE.Material; wall: THREE.Material; icicle: THREE.Material; rock: THREE.Material;
  paint: THREE.Material; white: THREE.Material; dark: THREE.Material; steel: THREE.Material; yellow: THREE.Material; lining: THREE.Material;
  lamp: THREE.Material; porthole: THREE.Material; viewport: THREE.Material; strip: THREE.Material; throat: THREE.Material;
}

/** Merge geometries (positions and normals) into one, non-indexed. */
export function mergeAll(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const g of parts) n += g.getAttribute('position').count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of parts) {
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    pos.set(g.getAttribute('position').array as Float32Array, o * 3);
    nor.set(g.getAttribute('normal').array as Float32Array, o * 3);
    o += g.getAttribute('position').count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.computeBoundingSphere();
  return out;
}

const up = new THREE.Vector3(0, 1, 0);
/** A rod (thin cylinder) from a to b. */
function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 5): THREE.BufferGeometry {
  const d = b.clone().sub(a), L = d.length();
  const g = new THREE.CylinderGeometry(r, r, L, sides, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, d.normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}
/** A triangular lattice truss from a to b: three chords and zigzag diagonals (the stations' trusses' build). */
export function truss(a: THREE.Vector3, b: THREE.Vector3, width: number, chord = 0.09, every = 1.4): THREE.BufferGeometry[] {
  const d = b.clone().sub(a), L = d.length(), ax = d.clone().normalize();
  const p = Math.abs(ax.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
  const u = p.clone().cross(ax).normalize(), v = ax.clone().cross(u).normalize();
  const corner = (k: number) => u.clone().multiplyScalar(Math.cos((k * 2 * Math.PI) / 3) * width * 0.577).add(v.clone().multiplyScalar(Math.sin((k * 2 * Math.PI) / 3) * width * 0.577));
  const out: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 3; k++) out.push(rod(a.clone().add(corner(k)), b.clone().add(corner(k)), chord));
  const n = Math.max(1, Math.round(L / every));
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) {
      const s0 = (i / n) * L, s1 = ((i + 1) / n) * L;
      const p0 = a.clone().add(ax.clone().multiplyScalar(s0)).add(corner(k));
      const p1 = a.clone().add(ax.clone().multiplyScalar(s1)).add(corner((k + 1) % 3));
      out.push(rod(p0, p1, chord * 0.6, 4));
    }
  }
  return out;
}

/** A lamp head: a small bright box facing along d. */
function lampHead(mats: WaterMats, p: { x: number; y: number; z: number }, d: { x: number; y: number; z: number }, w: number, h: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.25), mats.lamp);
  m.position.set(p.x, p.y, p.z);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(d.x, d.y, d.z).normalize());
  return m;
}

/** The smack (placeholder) in her own axes: x forward, y to port, z up, m from her middle; 32 m by 6.4 m. */
export function buildSmackStub(mats: WaterMats): THREE.Group {
  const g = new THREE.Group();
  g.name = 'smack-stub';
  // The fairing: a lathe along x; a darker band of pressure hull along her sides (as in ocean-under.png).
  const prof: [number, number][] = [[-16, 0.9], [-15, 1.5], [-13.5, 2.2], [-11, 2.9], [-8, 3.2], [9, 3.2], [11.5, 3.0], [13.5, 2.5], [14.8, 1.7], [15.5, 0.9], [15.8, 0]];
  const pts = prof.map(([x, r]) => new THREE.Vector2(r, x));
  const hull = new THREE.LatheGeometry(pts, 48);
  hull.rotateZ(-Math.PI / 2); // lathe axis y -> her x
  // (The lathe's radius was along x before the turn: now along -y and z.)
  const pos = hull.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const band = Math.abs(z) < 1.1 && x > -7 && x < 11.5 ? 0.3 : 1;
    const seam = Math.abs(((x + 16) % 4) - 2) < 0.06 ? 0.8 : 1; // panel seams every 4 m
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = band * seam;
  }
  hull.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.add(new THREE.Mesh(hull, mats.paint));
  // Sail with a mast, docking skirt on top over the lock.
  const sail = new THREE.Mesh(new THREE.BoxGeometry(6, 1.3, 2.4), mats.white);
  sail.position.set(-7, 0, 4.0);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 2.4, 6), mats.steel);
  mast.rotation.x = Math.PI / 2;
  mast.position.set(-8.5, 0, 6.3);
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.7, 1.0, 32), mats.lining);
  skirt.rotation.x = Math.PI / 2;
  skirt.position.set(-0.5, 0, 3.5);
  g.add(sail, mast, skirt);
  // Pump-jet duct and the cruciform tail; bow planes.
  const duct = new THREE.Mesh(new THREE.TorusGeometry(1.9, 0.38, 10, 40), mats.white);
  duct.rotation.y = Math.PI / 2;
  duct.position.set(-15.6, 0, 0);
  g.add(duct);
  for (let k = 0; k < 4; k++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.18, 2.8), mats.white);
    fin.position.set(-13.4, 0, 0);
    fin.rotation.x = (k * Math.PI) / 2;
    fin.translateZ(2.8);
    g.add(fin);
  }
  for (const s of [-1, 1]) {
    const plane = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.4, 0.16), mats.white);
    plane.position.set(10, s * 3.7, 0.2);
    g.add(plane);
    // Paired external tanks low along each side.
    for (const z of [-2.0, -1.0]) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 7.5, 16), mats.dark);
      tank.rotation.z = Math.PI / 2;
      tank.position.set(-1.5, s * 2.75, z - 0.4);
      g.add(tank);
    }
  }
  // Five viewports on the crew sphere's bow, lit faintly from inside.
  for (const [x, y, z] of [[15.35, 0, 0.35], [14.6, 1.15, 0.85], [14.6, -1.15, 0.85], [14.75, 1.05, -0.45], [14.75, -1.05, -0.45]]) {
    const v = new THREE.Mesh(new THREE.SphereGeometry(0.34, 12, 8), mats.viewport);
    v.position.set(x, y, z);
    g.add(v);
  }
  for (const l of SMACK_LAMPS) g.add(lampHead(mats, l.p, l.d, 0.6, 0.45));
  return g;
}

/** The bell (placeholder): 5 m across, 8 m tall, a band of windows, lamps under and over; centre at the origin. */
export function buildBellStub(mats: WaterMats): THREE.Group {
  const g = new THREE.Group();
  g.name = 'bell-stub';
  const body = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 8, 32), mats.white);
  body.rotation.x = Math.PI / 2;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(2.53, 2.53, 0.9, 32, 1, true), mats.porthole);
  band.rotation.x = Math.PI / 2;
  band.position.z = 1.2;
  g.add(body, band);
  for (const s of [-1, 1]) {
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.8, 7), mats.steel);
    shoe.position.set(s * 2.7, 0, 0);
    g.add(shoe);
  }
  for (const [x, y] of [[1.4, 0], [-1.4, 0]]) g.add(lampHead(mats, { x, y, z: -4.15 }, { x: 0, y: 0, z: -1 }, 0.7, 0.7));
  g.add(lampHead(mats, { x: 0, y: 1.4, z: 4.15 }, { x: 0, y: 0, z: 1 }, 0.6, 0.6));
  return g;
}

/** The under-ice station (placeholder) in the well's frame: spheres, tubes, lattice legs frozen into the ice, collars, walkways, lamp heads. */
export function buildStationStub(site: LampSite, ceilingAt: (x: number, y: number) => number, mats: WaterMats, lamps: readonly Lamp[] = []): THREE.Group {
  const g = new THREE.Group();
  g.name = 'station-stub';
  const legs: THREE.BufferGeometry[] = [];
  site.spheres.forEach((s, i) => {
    const sph = new THREE.Mesh(new THREE.SphereGeometry(s.r, 48, 28), mats.white);
    sph.position.set(s.east, s.north, s.z);
    g.add(sph);
    // Weld seams: the equator and a meridian.
    const eq = new THREE.Mesh(new THREE.TorusGeometry(s.r + 0.02, 0.07, 6, 64), mats.lining);
    eq.position.copy(sph.position);
    const mer = eq.clone();
    mer.rotation.x = Math.PI / 2;
    g.add(eq, mer);
    // A walkway round it with a yellow rail (functional safety colour), a little under the equator.
    const deck = new THREE.Mesh(new THREE.RingGeometry(s.r * 0.97, s.r + 1.1, 48), mats.steel);
    deck.position.set(s.east, s.north, s.z - 0.9);
    const rail = new THREE.Mesh(new THREE.TorusGeometry(s.r + 1.05, 0.05, 4, 64), mats.yellow);
    rail.position.set(s.east, s.north, s.z + 0.2);
    g.add(deck, rail);
    // Portholes, warm, round the equator.
    for (const a of [25, 155, 205, 335, 270]) {
      const r = (a * Math.PI) / 180;
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 6), mats.porthole);
      p.position.set(s.east + Math.cos(r) * s.r, s.north + Math.sin(r) * s.r, s.z + 0.6);
      g.add(p);
    }
    // Tubes to the next sphere.
    const nx = site.spheres[i + 1];
    if (nx) {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, Math.hypot(nx.east - s.east, nx.north - s.north) - 2 * s.r + 0.6, 24, 1, true), mats.white);
      tube.rotation.z = Math.PI / 2;
      tube.position.set((s.east + nx.east) / 2, (s.north + nx.north) / 2, s.z);
      g.add(tube);
      for (const f of [-1, 1]) {
        const fl = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.12, 6, 24), mats.lining);
        fl.rotation.y = Math.PI / 2;
        fl.position.set((s.east + nx.east) / 2 + f * ((nx.east - s.east) / 2 - s.r - 0.2), s.north, s.z);
        g.add(fl);
      }
    }
    // Four lattice legs from its shoulders up into the ice (frozen in 1.5 m).
    for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const a = new THREE.Vector3(s.east + dx * s.r * 0.5, s.north + dy * s.r * 0.5, s.z + s.r * 0.62);
      const tx = s.east + dx * 7.5, ty = s.north + dy * 6.5;
      const b = new THREE.Vector3(tx, ty, ceilingAt(tx, ty) + 1.5);
      legs.push(...truss(a, b, 0.9));
    }
  });
  if (legs.length) g.add(new THREE.Mesh(mergeAll(legs), mats.steel));
  // The collars, facing down: a trunk, a flange with its lamp ring, a lit throat.
  for (const c of site.collars) {
    const s = site.spheres.reduce((b, x) => (Math.hypot(x.east - c.east, x.north - c.north) < Math.hypot(b.east - c.east, b.north - c.north) ? x : b));
    const top = s.z - s.r * 0.8, len = top - c.z;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.3, len, 32, 1, true), mats.white);
    trunk.rotation.x = Math.PI / 2;
    trunk.position.set(c.east, c.north, (top + c.z) / 2);
    const flange = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.35, 10, 40), mats.lining);
    flange.position.set(c.east, c.north, c.z + 0.2);
    const throat = new THREE.Mesh(new THREE.CircleGeometry(2.0, 32), mats.throat);
    throat.position.set(c.east, c.north, c.z + 0.9);
    g.add(trunk, flange, throat);
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      g.add(lampHead(mats, { x: c.east + Math.cos(a) * 3.05, y: c.north + Math.sin(a) * 3.05, z: c.z + 0.1 }, { x: 0, y: 0, z: -1 }, 0.35, 0.35));
    }
  }
  // Flood arrays and the other lamps' heads.
  for (const l of lamps) {
    if (l.group !== 'station' && l.group !== 'foot') continue;
    if (l.kW >= 40) g.add(lampHead(mats, l.p, l.d, 2.2, 1.2));
    else if (l.kW >= 15 && Math.abs(l.d.z) < 0.99) g.add(lampHead(mats, l.p, l.d, 1.2, 0.8));
  }
  return g;
}
