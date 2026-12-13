// A winged test craft for the console (docs/wings.md W0-W2), before the gig
// is a class (W4): `space.wings`. Drop a gig-shaped craft into the air of a
// world at a height and speed, trimmed, and watch her fly (a grey
// placeholder model: fuselage, wing, T-tail and four nacelles that tilt).
// Not saved. Flown by sim/wingflight.ts on the warp-invariant grid; the
// game's warp is capped by her (x100 free, x10,000 in cruise).
import * as THREE from 'three/webgpu';
import { vec3, type Vec3 } from './sim/kepler';
import type { Body, System } from './sim/system';
import { airOf } from './sim/aero';
import { inertialToFixed, latLon, type Ground } from './sim/surface';
import { GIG, wingEnvelope, type Envelope } from './sim/wing';
import './sim/airbreather';
import {
  advanceWing, dropWing, handsOn, wingCtx, wingPlace, wingReadout, wingWarpRate,
  type WingControls, type WingCraft, type WingCtx,
} from './sim/wingflight';

const D = Math.PI / 180;

export interface WingTestDeps {
  sys: System;
  now: () => number;
  /** The flown ship's body and position (relative to it), to drop the craft over her ground point. */
  here: () => { body: Body; r: Vec3 } | null;
  /** The ground of a body (lat, lon in degrees), if known. */
  ground: (b: Body) => Ground | null;
  /** Show an object in the scene at a position kept up to date (absolute, system axes); returns the means to focus and remove it. */
  attach: (name: string, object: THREE.Object3D, pos: Vec3) => { focus: () => void; remove: () => void };
}

/** The grey placeholder: body axes x forward, y left, z up, origin at the centre of mass. */
function placeholder(): { root: THREE.Group; nacelles: THREE.Object3D[] } {
  const root = new THREE.Group();
  root.name = 'wingtest';
  const mat = new THREE.MeshStandardMaterial({ color: 0x9a9da2, roughness: 0.6, metalness: 0.2 });
  const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    m.position.set(x, y, z);
    root.add(m);
    return m;
  };
  box(19, 3.0, 3.2, -0.5, 0, 0); // fuselage
  box(3.6, 3.0, 2.4, 9.5, 0, -0.2).scale.set(1, 0.8, 0.8); // nose
  box(2.7, 26, 0.35, 1.0, 0, 1.75); // wing
  box(1.9, 7.6, 0.25, -9.0, 0, 5.0); // tailplane (T-tail)
  box(2.7, 0.3, 4.2, -8.8, 0, 3.0); // fin
  const nacelles: THREE.Object3D[] = [];
  for (const y of [-8, -4, 4, 8]) {
    const pivot = new THREE.Group();
    pivot.position.set(1.0, y, 1.75);
    const duct = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 2.2, 20, 1, true), mat);
    duct.rotation.z = -Math.PI / 2; // its axis along x (the thrust's axis at tilt 0)
    (duct.material as THREE.Material).side = THREE.DoubleSide;
    pivot.add(duct);
    root.add(pivot);
    nacelles.push(pivot);
  }
  for (const y of [-2.5, 2.5]) box(1.2, 0.8, 1.6, 2, y, -2.2); // gear pods
  return { root, nacelles };
}

interface Flown {
  c: WingCraft;
  ctx: WingCtx;
  body: Body;
  pos: Vec3;
  view: { focus: () => void; remove: () => void };
  model: ReturnType<typeof placeholder>;
}

export function createWingTest(d: WingTestDeps) {
  let flown: Flown | null = null;

  const groundOf = (body: Body): WingCtx['ground'] => {
    const g = d.ground(body);
    if (!g) return undefined;
    return (r, t) => {
      const ll = latLon(inertialToFixed(body, t, r).r);
      return g(ll.lat, ll.lon, Math.hypot(r.x, r.y, r.z));
    };
  };

  function tick(): void {
    const f = flown;
    if (!f) return;
    const t = d.now();
    advanceWing(f.ctx, f.c, t, 8000);
    const p = wingPlace(f.c, t);
    f.pos.x = f.body.pos.x + p.x; f.pos.y = f.body.pos.y + p.y; f.pos.z = f.body.pos.z + p.z;
    const q = f.c.q;
    f.model.root.quaternion.set(q[0], q[1], q[2], q[3]);
    for (const n of f.model.nacelles) n.rotation.y = -f.c.ctl.tilt; // up: about -y turns x towards z
  }

  /** The game's warp cap while she flies (Infinity: none). */
  const warpRate = () => (flown ? wingWarpRate(flown.c) : Infinity);

  const fmtEnv = (e: Envelope) => ({
    body: e.body, flyable: e.flyable, hover: e.hover, refusal: e.refusal,
    bandKm: e.band && [+(e.band[0] / 1e3).toFixed(1), +(e.band[1] / 1e3).toFixed(1)],
    ceilingKm: +(e.ceiling / 1e3).toFixed(1),
    ref: e.ref && {
      km: +(e.ref.h / 1e3).toFixed(1), bar: +(e.ref.p / 1e5).toFixed(3), T: Math.round(e.ref.T), rho: +e.ref.rho.toFixed(4), g: +e.ref.g.toFixed(2),
      stallClean: +e.ref.stallClean.toFixed(1), stallFlaps: +e.ref.stallFlaps.toFixed(1), bestLD: +e.ref.bestLD.toFixed(1), hoverTW: +e.ref.hoverTW.toFixed(2), top: Math.round(e.ref.top),
    },
  });

  const remove = () => {
    if (!flown) return 'No test craft';
    flown.view.remove();
    flown = null;
    return 'Test craft removed';
  };

  const api = {
    /** Her flight envelope on a body (default the flown ship's): flyable band, reference level, stall, best glide, hover, top speed, ceiling, refusal. */
    envelope: (bodyId?: string) => {
      const b = bodyId ? d.sys.get(bodyId) : d.here()?.body;
      if (!b) return 'No body';
      return fmtEnv(wingEnvelope(b.def, GIG));
    },
    /** Every flight level of the envelope (km, bar, K, stall clean/flaps, best L/D, hover T/W, top, ok). */
    levels: (bodyId?: string) => {
      const b = bodyId ? d.sys.get(bodyId) : d.here()?.body;
      if (!b) return 'No body';
      return wingEnvelope(b.def, GIG).levels.map((l) => ({
        km: +(l.h / 1e3).toFixed(2), bar: +(l.p / 1e5).toFixed(3), T: Math.round(l.T), stall: Math.round(l.stallClean), flaps: Math.round(l.stallFlaps),
        bestLD: Math.round(l.bestLD), hoverTW: +l.hoverTW.toFixed(2), top: Math.round(l.top), ok: l.ok,
      }));
    },
    /**
     * Drop a gig-shaped test craft into the air of a body (default the flown
     * ship's) at `km` over its mean radius (a giant: its 1 bar level), over the ground point under the ship (or lat/lon, deg),
     * `ms` m/s through the air on `heading` (deg), trimmed for level flight.
     * opts.hold (default true): height, speed and heading held (cruise once
     * settled); false: hands off with the trim set. ms 0: at rest in the air
     * on the fans. Puts the camera on her.
     */
    drop: (bodyId?: string, km = 3, ms = 150, opts: { heading?: number; hold?: boolean; lat?: number; lon?: number; flap?: number } = {}) => {
      const h = d.here();
      const b = bodyId ? d.sys.get(bodyId) : h?.body;
      if (!b) return 'No body';
      const air = airOf(b.def);
      if (!air) return `${b.def.name}: no air`;
      remove();
      const t = d.now();
      let lat = opts.lat, lon = opts.lon;
      if ((lat === undefined || lon === undefined) && h && h.body === b) {
        const ll = latLon(inertialToFixed(b, t, h.r).r);
        lat ??= ll.lat; lon ??= ll.lon;
      }
      const ctx = wingCtx(b, air, t, groundOf(b));
      const c = dropWing(ctx, t, { lat: lat ?? 0, lon: lon ?? 0, h: km * 1e3, V: ms, heading: (opts.heading ?? 90) * D, hold: opts.hold ?? ms > 0, flap: opts.flap });
      const model = placeholder();
      const pos = vec3();
      const view = d.attach('Test gig', model.root, pos);
      flown = { c, ctx, body: b, pos, view, model };
      tick();
      view.focus();
      const env = wingEnvelope(b.def, GIG);
      return `Test gig over ${b.def.name} at ${km} km, ${ms} m/s${c.hold ? ' (holds on)' : ' (hands off, trimmed)'}: alpha ${(c.trim.alpha / D).toFixed(1)} deg, throttle ${(c.ctl.throttle * 100).toFixed(0)}%${env.flyable ? '' : `. ${env.refusal}`}`;
    },
    /** Her readout now (HUD figures). */
    state: () => {
      if (!flown) return 'No test craft (space.wings.drop())';
      const r = wingReadout(flown.ctx, flown.c);
      const o: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(r)) o[k] = typeof v === 'number' ? +v.toFixed(3) : v;
      o.hold = flown.c.hold && { km: flown.c.hold.alt / 1e3, ms: flown.c.hold.speed, heading: flown.c.hold.heading / D };
      o.hover = !!flown.c.hover;
      o.lagS = +(d.now() - flown.c.t).toFixed(3);
      o.warpCap = wingWarpRate(flown.c);
      return o;
    },
    /** Set the holds (any of: km, ms, heading deg): she flies to them, then cruises. */
    hold: (o: { km?: number; ms?: number; heading?: number } = {}) => {
      if (!flown) return 'No test craft';
      const c = flown.c, r = wingReadout(flown.ctx, c);
      c.hover = null;
      c.hold = { alt: (o.km ?? (c.hold?.alt ?? r.h) / 1e3) * 1e3, speed: o.ms ?? c.hold?.speed ?? r.V, heading: (o.heading ?? (c.hold ? c.hold.heading / D : r.heading)) * D };
      c.cmd.tilt = 0; // nacelles forward
      return { km: c.hold.alt / 1e3, ms: c.hold.speed, heading: c.hold.heading / D };
    },
    /** Hands on: elev, ail, rud (-1..1), throttle (0..1), tilt (deg), flap (notch 0-3). The holds let go. */
    hands: (o: Partial<Omit<WingControls, 'tilt'>> & { tilt?: number } = {}) => {
      if (!flown) return 'No test craft';
      const { tilt, ...rest } = o;
      handsOn(flown.c, { ...rest, ...(tilt !== undefined ? { tilt: tilt * D } : {}) });
      return { ...flown.c.cmd, tilt: flown.c.cmd.tilt / D };
    },
    /** A pitch kick: nose up `degS` deg/s (static stability: watch alpha return). */
    kick: (degS = 6, axis: 'pitch' | 'roll' | 'yaw' = 'pitch') => {
      if (!flown) return 'No test craft';
      const w = flown.c.w;
      if (axis === 'pitch') w.y -= degS * D; else if (axis === 'roll') w.x += degS * D; else w.z += degS * D;
      return wingReadout(flown.ctx, flown.c);
    },
    /** Hover on the fans to a point `east`, `north` m from where she is now and `up` m over the ground there (the nacelles tilt up). */
    hover: (east = 0, north = 0, up = 30) => {
      if (!flown) return 'No test craft';
      const { c, body } = flown;
      const ll = latLon(inertialToFixed(body, c.t, c.r).r);
      const g = flown.ctx.ground ? flown.ctx.ground(c.r, c.t) : body.def.radius;
      c.hold = null;
      c.hover = { aim: { lat: ll.lat, lon: ll.lon, groundRadius: g }, to: { x: east, y: north, z: up }, tol: 1 };
      return `Hovering to ${east} m E, ${north} m N, ${up} m up (slow down first: the guidance is for hovering speeds)`;
    },
    /** Turn co-ordination on or off (hands flying). */
    coord: (on = true) => { if (flown) flown.c.coord = on; return on; },
    remove,
    /** The craft itself (for the console). */
    craft: () => flown?.c ?? null,
  };

  return { tick, warpRate, api };
}
