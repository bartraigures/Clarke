// A heritage site worked out from its data (./types SiteData): the frame,
// the craters in the ground, the drawn discs, protection, the boot prints and
// the marks on the ground. The same code for every site; sim/heritage/index.ts
// holds the list. Pure maths, DOM-free.
import { enu, fixedDir, offsetLatLon, rangeBearing, type Ground } from '../surface';
import { D, LM, MOON_R, craterHeight, out, rng, rotate, smoothstep } from './geom';
import type { ChannelData, CraterData, DiscData, SiteData, SiteObjectData, ViewData } from './types';

/** A local frame on the Moon: east, north, up at (lat, lon), origin at radius r. */
export interface LocalFrame {
  lat: number;
  lon: number;
  r: number;
}

/** A body-fixed point (lat, lon, radius) in a local frame's axes, m (as surface.ts pointFrame places a model). */
export function localIn(f: LocalFrame, lat: number, lon: number, radius: number): [number, number, number] {
  const a = enu(f.lat, f.lon), d = fixedDir(lat, lon);
  const px = d.x * radius - a.up.x * f.r, py = d.y * radius - a.up.y * f.r, pz = d.z * radius - a.up.z * f.r;
  return [
    px * a.east.x + py * a.east.y + pz * a.east.z,
    px * a.north.x + py * a.north.y + pz * a.north.z,
    px * a.up.x + py * a.up.y + pz * a.up.z,
  ];
}

/** A pose on the ground: origin (local frame), heading, and up (the normal of the plane through its contacts). */
export interface Pose {
  x: number;
  y: number;
  z: number;
  heading: number;
  up: [number, number, number];
  /** Contacts in the local frame, where the pose puts them. */
  contacts: [number, number, number][];
}

/** The ground's slope (dz/dx, dz/dy) at (x, y), over 0.3 m either way. */
export function slopeAt(groundZ: (x: number, y: number) => number, x: number, y: number, s = 0.3): [number, number] {
  return [(groundZ(x + s, y) - groundZ(x - s, y)) / (2 * s), (groundZ(x, y + s) - groundZ(x, y - s)) / (2 * s)];
}

/**
 * Set an object on the ground: its contacts meet it (least-squares plane
 * through the ground under them; one contact: the ground's own slope), less
 * `sink` (feet pressed in).
 */
export function seat(obj: SiteObjectData, groundZ: (x: number, y: number) => number, sink = 0): Pose {
  const pts = obj.contacts.map(([cx, cy]) => {
    const [dx, dy] = rotate(obj.heading, cx, cy);
    return [obj.x + dx, obj.y + dy, groundZ(obj.x + dx, obj.y + dy)] as [number, number, number];
  });
  let b = 0, c = 0, a: number;
  if (obj.tilt) {
    // A measured lean: the plane's slope given (down towards `toward`), set as low as it goes with no contact under the ground.
    const t = Math.tan(obj.tilt.deg * D), s = Math.sin(obj.tilt.toward * D), q = Math.cos(obj.tilt.toward * D);
    b = -t * s;
    c = -t * q;
    a = -Infinity;
    for (const p of pts) a = Math.max(a, p[2] - b * (p[0] - obj.x) - c * (p[1] - obj.y));
  } else if (pts.length >= 3) {
    // z = a + b (x - x0) + c (y - y0), least squares.
    let sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0, mz = 0;
    for (const p of pts) mz += p[2];
    mz /= pts.length;
    const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length, my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    for (const p of pts) {
      const dx = p[0] - mx, dy = p[1] - my, dz = p[2] - mz;
      sxx += dx * dx; sxy += dx * dy; syy += dy * dy; sxz += dx * dz; syz += dy * dz;
    }
    const det = sxx * syy - sxy * sxy;
    if (det > 1e-6 * (sxx + syy) ** 2) {
      b = (sxz * syy - syz * sxy) / det;
      c = (syz * sxx - sxz * sxy) / det;
    } else {
      // Contacts in a line (a staff lying down): the ground's own slope, the height through them.
      [b, c] = slopeAt(groundZ, mx, my);
    }
    a = mz + b * (obj.x - mx) + c * (obj.y - my);
  } else {
    [b, c] = slopeAt(groundZ, obj.x, obj.y);
    a = groundZ(obj.x, obj.y);
  }
  const n = Math.hypot(b, c, 1);
  const z = a - sink;
  return {
    x: obj.x, y: obj.y, z, heading: obj.heading, up: [-b / n, -c / n, 1 / n],
    contacts: pts.map((p) => [p[0], p[1], z + b * (p[0] - obj.x) + c * (p[1] - obj.y)]),
  };
}

export interface Print {
  x: number;
  y: number;
  /** Toe direction, bearing, deg. */
  heading: number;
}

/** A boot print's size: the overshoe sole, 33 by 15 cm (ALSJ photogrammetry). */
export const SOLE = { length: 0.33, width: 0.15 };

/**
 * The descent engine's mark on the ground at (x, y) m from the descent stage:
 * `albedo` a factor on the ground's brightness (the blast zone round a
 * landing site is brighter: the fine dust scoured off, LROC), `smooth` 0..1
 * how much of the small relief was blown flat.
 */
export function blast(x: number, y: number): { albedo: number; smooth: number } {
  const r = Math.hypot(x, y);
  // Radial streaks: the exhaust spread along the ground in rays.
  const a = Math.atan2(y, x);
  const streak = 0.5 * Math.sin(a * 23 + 1.3) + 0.3 * Math.sin(a * 57 + 0.4) + 0.2 * Math.sin(a * 131 + 2.2);
  const halo = smoothstep(2, 10, r) * (1 - smoothstep(30, 90, r));
  const albedo = 1 + 0.09 * halo * (1 + 0.35 * streak) - 0.04 * (1 - smoothstep(1.5, 5, r));
  return { albedo, smooth: 0.8 * (1 - smoothstep(6, 35, r)) };
}

/** How trodden the ground is at (x, y): about the number of prints within half a metre. */
export function trodden(x: number, y: number, prints: readonly Print[]): number {
  let s = 0;
  for (const p of prints) {
    const dx = p.x - x, dy = p.y - y, d2 = dx * dx + dy * dy;
    if (d2 < 1.2) s += Math.exp(-d2 / (2 * 0.3 * 0.3));
  }
  return s;
}

/** Distance from (x, y) to a polyline. */
function toPath(x: number, y: number, path: readonly [number, number][]): number {
  let best = Infinity;
  for (let k = 0; k + 1 < path.length; k++) {
    const [x0, y0] = path[k], [x1, y1] = path[k + 1];
    const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.min(1, Math.max(0, ((x - x0) * dx + (y - y0) * dy) / L2)) : 0;
    best = Math.min(best, Math.hypot(x - x0 - t * dx, y - y0 - t * dy));
  }
  return best;
}

/** Distance from a polyline, and how far along it the nearest point is (m from its start), with its whole length. */
function alongPath(x: number, y: number, path: readonly [number, number][]): { d: number; s: number; L: number } {
  let best = Infinity, bs = 0, run = 0;
  for (let k = 0; k + 1 < path.length; k++) {
    const [x0, y0] = path[k], [x1, y1] = path[k + 1];
    const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy, L = Math.sqrt(L2);
    const t = L2 > 0 ? Math.min(1, Math.max(0, ((x - x0) * dx + (y - y0) * dy) / L2)) : 0;
    const d = Math.hypot(x - x0 - t * dx, y - y0 - t * dy);
    if (d < best) { best = d; bs = run + t * L; }
    run += L;
  }
  return { d: best, s: bs, L: run };
}

/** Height of a channel's relief at (x, y) (0 outside it), m. */
export function channelHeight(ch: ChannelData, x: number, y: number): number {
  const { d, s, L } = alongPath(x, y, ch.path);
  const half = ch.width / 2;
  if (d >= half) return 0;
  const ends = smoothstep(0, ch.taper, s) * smoothstep(0, ch.taper, L - s);
  if (ends <= 0) return 0;
  return -ch.depth * ends * (1 - smoothstep(ch.floor / 2, half, d));
}

/** How a view's camera stands back from each kind of object (m), and the height looked at. */
const VIEW_BACK: Record<string, number> = {
  flag: 4.5, 'flag-standing': 6, psep: 4, tv: 4, lrrr: 3, surveyor: 8, sband: 6, met: 4, 'alsep-central': 4, rtg: 3, pse: 3.5, lsm: 4, sws: 3, side: 3, mortar: 3, subpallet: 3, cplee: 2.5,
};
const VIEW_LOOK: Record<string, number> = { tv: 0.9, surveyor: 1.3, sband: 1.0, 'flag-standing': 1.5, 'alsep-central': 0.4, met: 0.5 };

export class HeritageSite {
  readonly data: SiteData;
  readonly id: string;
  readonly name: string;
  /** The site's ground radius (MOON_R + elevation), for turning offsets into latitude and longitude. */
  readonly R: number;
  readonly lat: number;
  readonly lon: number;
  readonly keepOut: number;
  /** How far round the site the relief and discs reach, deg (a quick rejection). */
  readonly reach: number;
  /** The level's slope (m per m east, north). */
  tilt: [number, number] = [0, 0];
  /** East, north, up at the descent stage (made on first use). */
  private axes: ReturnType<typeof enu> | null = null;
  private printsMemo: Print[] | null = null;
  private viewsMemo: Record<string, ViewData> | null = null;

  constructor(data: SiteData) {
    this.data = data;
    this.id = data.id;
    this.name = data.name;
    this.R = MOON_R + data.anchor.elevation;
    this.lat = data.anchor.lat;
    this.lon = data.anchor.lon;
    this.keepOut = data.keepOut;
    let far = 0;
    for (const c of data.craters) far = Math.max(far, Math.hypot(c.x, c.y) + 2.6 * c.radius);
    for (const d of data.discs) far = Math.max(far, Math.hypot(d.x, d.y) + d.radius + 20);
    for (const ch of data.channels ?? []) for (const [x, y] of ch.path) far = Math.max(far, Math.hypot(x, y) + ch.width);
    if (data.level) far = Math.max(far, data.level.radius + data.level.fade);
    // The level's tilt: least squares through the anchor (elevation differences from it, m per m east and north), damped
    // (ridge) so that points close together cannot make a wild slope across the direction they do not span.
    if (data.level) {
      let sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0;
      for (const p of data.level.points) {
        const z = p.elevation - data.anchor.elevation;
        sxx += p.x * p.x; sxy += p.x * p.y; syy += p.y * p.y; sxz += p.x * z; syz += p.y * z;
      }
      const lam = 0.1 * (sxx + syy) + 1;
      sxx += lam; syy += lam;
      const det = sxx * syy - sxy * sxy;
      this.tilt = [(sxz * syy - syz * sxy) / det, (syz * sxx - sxz * sxy) / det];
    }
    this.reach = (far / this.R / D) * 1.5;
  }

  get objects(): readonly SiteObjectData[] { return this.data.objects; }
  get craters(): readonly CraterData[] { return this.data.craters; }
  get discs(): readonly DiscData[] { return this.data.discs; }
  objectById(id: string): SiteObjectData | undefined { return this.data.objects.find((o) => o.id === id); }

  // ---------- frame ----------

  /** Latitude and longitude of a site offset (x east, y north, m). */
  latLon(x: number, y: number): { lat: number; lon: number } {
    return offsetLatLon(this.lat, this.lon, x, y, this.R);
  }

  /** The site offset of a latitude and longitude (the exact inverse of latLon). */
  xy(lat: number, lon: number): { x: number; y: number } {
    const f = (this.axes ??= enu(this.lat, this.lon)), d = fixedDir(lat, lon);
    const c = d.x * f.up.x + d.y * f.up.y + d.z * f.up.z;
    const t = this.R / c;
    return { x: t * (d.x * f.east.x + d.y * f.east.y + d.z * f.east.z), y: t * (d.x * f.north.x + d.y * f.north.y + d.z * f.north.z) };
  }

  /** Quick test: (lat, lon) within `k` reaches of the site. */
  close(lat: number, lon: number, k = 1): boolean {
    return Math.abs(lat - this.lat) <= this.reach * k && Math.abs(lon - this.lon) <= this.reach * k;
  }

  /**
   * The hardware's frame: east, north, up at the descent stage, origin on the
   * ground under its centre. `groundZ(x, y)` is the ground's height in it at
   * local (x, y) (taken along the radial through the tangent-plane point).
   */
  frameOn(ground: Ground): { frame: LocalFrame; groundZ: (x: number, y: number) => number } {
    const r0 = ground(this.lat, this.lon);
    const frame: LocalFrame = { lat: this.lat, lon: this.lon, r: r0 };
    const groundZ = (x: number, y: number) => {
      const ll = offsetLatLon(this.lat, this.lon, x, y, r0);
      return localIn(frame, ll.lat, ll.lon, ground(ll.lat, ll.lon))[2];
    };
    return { frame, groundZ };
  }

  // ---------- the ground ----------

  /** The site's craters at (lat, lon), m to add to the ground radius (0 away from them). */
  relief(lat: number, lon: number): number {
    if (!this.close(lat, lon)) return 0;
    return this.reliefAt(this.xy(lat, lon));
  }

  /** The craters' relief at a site offset, m. */
  private reliefAt(p: { x: number; y: number }): number {
    let h = 0;
    for (const c of this.data.craters) {
      const dx = p.x - c.x, dy = p.y - c.y, R = 2.6 * c.radius;
      if (dx > R || dx < -R || dy > R || dy < -R) continue;
      const r = Math.hypot(dx, dy);
      if (r < R) h += craterHeight(c, r);
    }
    for (const ch of this.data.channels ?? []) h += channelHeight(ch, p.x, p.y);
    return h;
  }

  /** The channels' relief at a site offset, m (0 without any). */
  channelsAt(x: number, y: number): number {
    let h = 0;
    for (const ch of this.data.channels ?? []) h += channelHeight(ch, x, y);
    return h;
  }

  /**
   * The game's ground radius `g` at (lat, lon) as this site makes it: levelled
   * (`g0`: the game's ground under the descent stage) and with its craters;
   * the offset worked out once (the physics' ground calls this for every
   * sample near a site: sim/heritage/index.ts withHeritage).
   */
  adjust(lat: number, lon: number, g: number, g0: number): number {
    if (!this.close(lat, lon)) return g;
    const p = this.xy(lat, lon);
    const L = this.data.level;
    if (L) {
      const w = 1 - smoothstep(L.radius, L.radius + L.fade, Math.hypot(p.x, p.y));
      if (w > 0) g += w * (g0 + this.tilt[0] * p.x + this.tilt[1] * p.y - g);
    }
    return g + this.reliefAt(p);
  }

  /**
   * The ground laid to the measured elevations (SiteData.level): `g` the
   * game's ground radius at (lat, lon), `g0` its radius under the descent
   * stage. Without a level, or out of its reach, `g` as it is.
   */
  level(lat: number, lon: number, g: number, g0: number): number {
    const L = this.data.level;
    if (!L || !this.close(lat, lon)) return g;
    const p = this.xy(lat, lon), r = Math.hypot(p.x, p.y);
    const w = 1 - smoothstep(L.radius, L.radius + L.fade, r);
    if (w <= 0) return g;
    return g + w * (g0 + this.tilt[0] * p.x + this.tilt[1] * p.y - g);
  }

  /** The disc (index) containing (lat, lon) widened by margin, or -1. */
  discAt(lat: number, lon: number, margin = 0): number {
    if (!this.close(lat, lon, 3)) return -1;
    const p = this.xy(lat, lon);
    return this.data.discs.findIndex((d) => Math.hypot(p.x - d.x, p.y - d.y) < d.radius + margin);
  }

  /** Albedo factor of the trails (orbital-image dark strips) at (x, y): 1 off them. */
  trailAlbedo(x: number, y: number): number {
    let a = 1;
    for (const t of this.data.trails ?? []) {
      const d = toPath(x, y, t.path);
      if (d >= t.width) continue;
      if (t.ruts) {
        // Two ruts, gauge apart: darkest on each wheel's line.
        const e = Math.abs(d - t.ruts.gauge / 2), w = t.ruts.width;
        if (e < w) a *= 1 - (1 - t.albedo) * (1 - smoothstep(w * 0.3, w, e));
      } else a *= 1 - (1 - t.albedo) * (1 - smoothstep(t.width * 0.3, t.width, d));
    }
    return a;
  }

  // ---------- protection ----------

  /** Range and bearing from the descent stage, m and deg. */
  fromCentre(lat: number, lon: number) {
    return rangeBearing(this.lat, this.lon, lat, lon, this.R);
  }

  /** The warning for a landing aimed within the zone (the autopilot still flies it), or null. */
  caution(lat: number, lon: number): string | null {
    const { range } = this.fromCentre(lat, lon);
    if (range >= this.keepOut) return null;
    return `Warning: landing ${range < 1000 ? `${range.toFixed(0)} m` : `${(range / 1000).toFixed(2)} km`} from ${this.data.centreName}, inside ${this.name}'s ` +
      `${this.keepOut / 1000} km heritage zone. Her blast will scour the site, and she can come down on the hardware.`;
  }

  /** Within the zone: range and bearing from her to the descent stage. */
  near(lat: number, lon: number): { range: number; bearing: number } | null {
    if (Math.abs(lat - this.lat) > 1 || Math.abs(lon - this.lon) > 1) return null;
    const { range, bearing } = this.fromCentre(lat, lon);
    if (range >= this.keepOut) return null;
    return { range, bearing: (bearing + 180) % 360 };
  }

  /** Touching down on the hardware itself (objects with an `obstacle` radius): its name, or null. */
  obstacle(lat: number, lon: number): string | null {
    if (Math.abs(lat - this.lat) > 0.01 || Math.abs(lon - this.lon) > 0.01) return null;
    const p = this.xy(lat, lon);
    for (const o of this.data.objects) if (o.obstacle && Math.hypot(p.x - o.x, p.y - o.y) < o.obstacle) return o.name;
    return null;
  }

  // ---------- the descent stage ----------

  /** The four legs: name and bearing. */
  legBearings(): { leg: '+Z' | '-Z' | '+Y' | '-Y'; bearing: number }[] {
    const f = this.data.forwardBearing;
    return [
      { leg: '+Z', bearing: f },
      { leg: '+Y', bearing: (f + 90) % 360 },
      { leg: '-Z', bearing: (f + 180) % 360 },
      { leg: '-Y', bearing: (f + 270) % 360 },
    ];
  }

  /** Footpad centres. */
  footpads() {
    return this.legBearings().map((l) => ({ leg: l.leg, ...out(l.bearing, LM.padRadius) }));
  }

  // ---------- boot prints ----------

  /** Every boot print, from the walks and the trampled ground (seeded: always the same). */
  bootPrints(): Print[] {
    if (this.printsMemo) return this.printsMemo;
    const res: Print[] = [];
    const rnd = rng(this.data.printSeed);
    for (const w of this.data.walks) {
      for (let pass = 0; pass < w.passes; pass++) {
        const back = pass % 2 === 1;
        const pts = back ? [...w.path].reverse() : w.path;
        // Each pass a little to one side of the last.
        const shift = (pass - (w.passes - 1) / 2) * 0.45 + (rnd() - 0.5) * 0.2;
        let carry: number = rnd() * w.stride, foot = 0;
        for (let k = 0; k + 1 < pts.length; k++) {
          const [x0, y0] = pts[k], [x1, y1] = pts[k + 1];
          const L = Math.hypot(x1 - x0, y1 - y0);
          const ux = (x1 - x0) / L, uy = (y1 - y0) / L;
          const heading = Math.atan2(ux, uy) / D;
          let s = carry;
          for (; s < L; s += w.stride) {
            // Left and right feet either side of the line (side > 0: to the right of the way walked).
            const side = (foot++ % 2 ? 1 : -1) * 0.12 + shift;
            res.push({
              x: x0 + ux * s + uy * side + (rnd() - 0.5) * 0.06,
              y: y0 + uy * s - ux * side + (rnd() - 0.5) * 0.06,
              heading: heading + (rnd() - 0.5) * 14,
            });
          }
          carry = s - L;
        }
      }
    }
    for (const a of this.data.trampled) {
      for (let k = 0; k < a.n; k++) {
        const r = a.r * Math.sqrt(rnd()), t = rnd() * 2 * Math.PI;
        res.push({ x: a.x + r * Math.cos(t), y: a.y + r * Math.sin(t), heading: rnd() * 360 });
      }
    }
    // None under the descent stage's footpads, inside its body's shadow on the ground, or in the experiments' own feet; none off the drawn discs.
    const pads = this.footpads();
    const clear = this.data.printClear ?? [];
    return (this.printsMemo = res.filter((p) =>
      Math.hypot(p.x, p.y) > 1.9 && pads.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > 0.65) &&
      clear.every((c) => Math.hypot(p.x - c.x, p.y - c.y) > c.r) &&
      // Only where a disc is drawn (prints are its children).
      this.data.discs.some((d) => Math.hypot(p.x - d.x, p.y - d.y) < d.radius - 1)));
  }

  // ---------- views ----------

  /** The named views: the site's own, one per object, and '<id>' itself (the descent stage from the south-west). */
  views(): Record<string, ViewData> {
    if (this.viewsMemo) return this.viewsMemo;
    const v: Record<string, ViewData> = {};
    v[this.id] = { eye: [-11, -9, 1.7], look: [0, 0, 1.8], what: `${this.data.centreName} from the south-west` };
    for (const o of this.data.objects) {
      if (o.kind === 'descent-stage') continue;
      const d = VIEW_BACK[o.kind] ?? 2.2;
      const lookAt: [number, number] = o.kind === 'flag' ? [o.x + 1.6 * Math.sin(o.heading * D), o.y + 1.6 * Math.cos(o.heading * D)] : [o.x, o.y];
      v[o.id] = { eye: [lookAt[0] - d * 0.7, lookAt[1] - d * 0.7, o.small ? 1.2 : 1.6], look: [lookAt[0], lookAt[1], VIEW_LOOK[o.kind] ?? 0.15], what: o.name };
    }
    Object.assign(v, this.data.views ?? {});
    return (this.viewsMemo = v);
  }

  /** Where the site's things are, for space.apollo.info: each object and crater with its offset and latitude, longitude. */
  table() {
    const rows = this.data.objects.map((o) => {
      const ll = this.latLon(o.x, o.y);
      return { id: o.id, name: o.name, east: +o.x.toFixed(2), north: +o.y.toFixed(2), range: +Math.hypot(o.x, o.y).toFixed(1), lat: +ll.lat.toFixed(6), lon: +ll.lon.toFixed(6), source: o.source, estimated: o.estimated ?? /estimat|invented|arranged/i.test(o.source) };
    });
    for (const c of this.data.craters) {
      const ll = this.latLon(c.x, c.y);
      rows.push({ id: c.name.toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, ''), name: `${c.name}, ${(2 * c.radius).toFixed(0)} m across, ${c.depth} m deep`, east: c.x, north: c.y, range: +Math.hypot(c.x, c.y).toFixed(1), lat: +ll.lat.toFixed(6), lon: +ll.lon.toFixed(6), source: c.source ?? `traverse map (see sim data for ${this.data.mission})`, estimated: true });
    }
    return rows;
  }
}
