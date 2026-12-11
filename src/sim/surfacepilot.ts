// The landing autopilot. Like the docking autopilot (dockpilot.ts) it flies
// the ship through her own controls, a few times a second: the main drive's
// throttle, and the attitude thrusters to swing the nose (the drive's axis)
// where the guidance asks. The guidance itself is src/sim/surface.ts
// (guideDescent, guideAscent); this file only drives the ship with it.
//
// Landing, from a low, roughly circular orbit:
//   align     (only for a site on the equator, when the orbit is not
//             equatorial) a plane-change burn at the next equator crossing,
//             flown on rails as an ordinary planned burn, so the ground
//             track passes over the site on every orbit;
//   deorbit .. terminal   guideDescent in free flight;
//   down      the ship's own touchdown rule (ship.ts checkGround) has her.
// A ship already low and slow (hovering) starts straight in `terminal`.
//
// Lifting off to orbit: guideAscent from where she stands (or from where she
// is, as an abort from a descent), east, to a round orbit above the peaks;
// the ship is handed back on rails.
import { elementsFromState, apoapsis, periapsis, period, stateAt, vec3, type Vec3 } from './kepler';
import { qrotate, type Quat } from './quat';
import { nodeFromDeltaV, type Ship } from './ship';
import type { Body } from './system';
import {
  MOON_TERRAIN, PACKET_GEAR, SITES, aimAt, aimAtPad, bodyFrame, guideAscent, guideDescent, inertialToFixed, latLon, minSafeOrbitHeight,
  noseOf, padLatLon, planAscent, pointFrame, rangeBearing, surfaceReadout, toLocal,
  type Aim, type AscentPhase, type AscentPlan, type DescentPhase, type DescentPlan, type Pad, type SurfaceSite, type TerrainRange,
} from './surface';

// ---------- what stands where ----------

/** Measured relief of bodies with height maps (for safe orbit heights). Others are taken as smooth. */
export const TERRAIN: Record<string, TerrainRange> = { moon: MOON_TERRAIN };
export const terrainOf = (b: Body): TerrainRange => TERRAIN[b.def.id] ?? { min: 0, max: 0 };

/**
 * Pads with a surface shuttle parked on them (drawn by main.ts): the
 * autopilot never picks them, and coming down on one is a crash.
 */
export const PARKED: Record<string, Record<string, string>> = { midbay: { '4': 'the shuttle parked on pad 4' } };

/** A site's pads with nothing parked on them. */
export const freePads = (site: SurfaceSite): Pad[] => site.pads.filter((p) => !PARKED[site.id]?.[p.id]);

/** What is parked at (lat, lon), if anything: for Ship.obstacle. Anything within 30 m of a parked shuttle's centre. */
export function parkedAt(bodyId: string, lat: number, lon: number): string | null {
  for (const site of SITES) {
    if (site.body !== bodyId) continue;
    const parked = PARKED[site.id];
    if (!parked) continue;
    for (const pad of site.pads) {
      if (!parked[pad.id]) continue;
      const p = padLatLon(site, pad);
      if (rangeBearing(p.lat, p.lon, lat, lon, site.groundRadius).range < 30) return parked[pad.id];
    }
  }
  return null;
}

// ---------- the autopilot ----------

export type SurfaceTarget = { kind: 'pad'; site: string; pad: string } | { kind: 'point'; lat: number; lon: number };
export type SurfacePhase = 'align' | DescentPhase | AscentPhase;

/** The autopilot's progress as plain data, for the save. */
export interface SurfacePilotSnap {
  mode: 'land' | 'ascend';
  body: string;
  phase: SurfacePhase;
  tf: number | null;
  target: SurfaceTarget | null;
  aim: Aim | null;
  periapsis: number | null;
  ascent: { normal: Vec3; radius: number; groundRadius: number; accel: number } | null;
  aligns: number;
}

/** Seconds between control decisions under power. */
export const SURFACE_TICK = 0.1;
/** Fastest the nose is swung, rad/s (as the docking autopilot, and as surface.test.ts assumes). */
const MAX_TURN = 0.05;
/** An orbit counts as equatorial within this, rad. */
const EQUATORIAL = 0.2 * Math.PI / 180;
/** Default height of the orbit the ascent makes for, m above the mean radius (at least 10 km above the safe height). */
export const ASCENT_HEIGHT = 50e3;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => { const m = len(a) || 1; return vec3(a.x / m, a.y / m, a.z / m); };

/** Where a target is, and what to call it. */
export function resolveTarget(target: SurfaceTarget, body: Body, ship: Ship): { aim: Aim; name: string } {
  if (target.kind === 'pad') {
    const site = SITES.find((s) => s.id === target.site && s.body === body.def.id);
    const pad = site?.pads.find((p) => p.id === target.pad);
    if (!site || !pad) throw new Error(`No pad ${target.pad} at ${target.site} on ${body.def.name}`);
    return { aim: aimAtPad(site, pad), name: `${site.name} pad ${pad.id}` };
  }
  const ground = ship.groundOf(body);
  const aim = ground ? aimAt(target.lat, target.lon, ground) : { lat: target.lat, lon: target.lon, groundRadius: body.def.radius };
  return { aim, name: `${Math.abs(target.lat).toFixed(2)}°${target.lat >= 0 ? 'N' : 'S'} ${Math.abs(target.lon).toFixed(2)}°${target.lon >= 0 ? 'E' : 'W'}` };
}

/** The free pad a ship in this orbit comes to first: the westernmost for an eastward orbit, the easternmost for a westward one. */
export function choosePad(site: SurfaceSite, ship: Ship, body: Body): Pad | null {
  const pads = freePads(site);
  if (!pads.length) return null;
  const east = dot(cross(ship.r, ship.v), bodyFrame(body, ship.t).z) >= 0;
  return [...pads].sort((a, b) => (east ? a.east - b.east : b.east - a.east) || a.id.localeCompare(b.id))[0];
}

/**
 * "Land here": from orbit, the ground point the orbit will be over three
 * quarters of a turn from now (the soonest a descent can be flown down to
 * it); from low, slow flight, the point below, plus the distance it takes to
 * stop the drift.
 */
export function landHereTarget(ship: Ship, body: Body): SurfaceTarget {
  const mu = body.def.mu;
  const ground = ship.groundOf(body);
  const read = ground ? surfaceReadout(body, ship.t, ship.r, ship.v, ship.q, ground, { accel: ship.accel }) : null;
  if (read && read.altitude < 15e3 && read.vHoriz < 60) {
    const ahead = read.stopDistance;
    const R = body.def.radius;
    const d = ahead / R, b = (read.track * Math.PI) / 180, la = (read.lat * Math.PI) / 180, lo = (read.lon * Math.PI) / 180;
    const lat2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
    const lon2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(lat2));
    return { kind: 'point', lat: (lat2 * 180) / Math.PI, lon: ((((lon2 * 180) / Math.PI) + 540) % 360) - 180 };
  }
  const el = elementsFromState(ship.r, ship.v, mu, ship.t);
  const tAhead = ship.t + 0.75 * (el.e < 1 ? period(el.a, mu) : 3600);
  const r = vec3();
  stateAt(el, mu, tAhead, r);
  const ll = latLon(inertialToFixed(body, tAhead, r).r);
  return { kind: 'point', lat: ll.lat, lon: ll.lon };
}

export class SurfacePilot {
  phase: SurfacePhase;
  status = '';
  /** Finished: landed, in orbit, or given up (see failed). */
  done = false;
  /** Why it gave up, if it did. */
  failed = '';
  /** Seconds in which nothing is expected to happen (drive off, nose steady): main.ts may warp up to this. */
  idle = 0;
  /** Where she is to come down (landing). */
  aim: Aim | null = null;
  /** What to call it. */
  name = '';
  private tf: number | undefined;
  private descent: DescentPlan | null = null;
  private ascent: AscentPlan | null = null;
  private aligns = 0;

  private constructor(
    readonly ship: Ship,
    readonly body: Body,
    readonly mode: 'land' | 'ascend',
    readonly target: SurfaceTarget | null,
    phase: SurfacePhase,
  ) {
    this.phase = phase;
  }

  /**
   * Take the ship down to a target. Throws an Error with a message for the
   * pilot if it cannot be done from where she is.
   */
  static land(ship: Ship, body: Body, target: SurfaceTarget): SurfacePilot {
    if (ship.crashed) throw new Error('Ship lost');
    if (ship.parent !== body) throw new Error(`Not near ${body.def.name}`);
    if (ship.landed) throw new Error('Already down: lift off first');
    if (ship.docked) throw new Error('Undock first');
    const ground = ship.groundOf(body);
    if (!ground) throw new Error(`No ground model for ${body.def.name}`);
    const { aim, name } = resolveTarget(target, body, ship);
    const mu = body.def.mu, R = body.def.radius, terrain = terrainOf(body);
    const read = surfaceReadout(body, ship.t, ship.r, ship.v, ship.q, ground, { accel: ship.accel });
    let phase: SurfacePhase;
    if (read.altitude < 15e3 && read.vHoriz < 60) {
      // Low and slow: straight down to it.
      const off = rangeBearing(read.lat, read.lon, aim.lat, aim.lon, R).range;
      if (off > 3000) throw new Error(`${name} is ${(off / 1e3).toFixed(1)} km away: too far to hover across; climb to orbit first`);
      phase = 'terminal';
    } else {
      const el = elementsFromState(ship.r, ship.v, mu, ship.t);
      const safe = R + terrain.max + 2000;
      if (!(el.e < 0.1 && periapsis(el) > safe && apoapsis(el) < R + 600e3)) {
        throw new Error(`Needs a low, round orbit round ${body.def.name} (above ${((safe - R) / 1e3).toFixed(0)} km, below 600 km)`);
      }
      const n = unit(cross(ship.r, ship.v)), z = bodyFrame(body, ship.t).z;
      const equatorial = Math.abs(aim.lat) < 0.05;
      if (equatorial && Math.acos(Math.min(1, Math.abs(dot(n, z)))) > EQUATORIAL) phase = 'align';
      else {
        phase = 'deorbit';
        if (!equatorial) {
          // The ground track must pass over it: within 20 km over the next two orbits.
          const P = period(el.a, mu);
          let miss = Infinity;
          for (let k = 0; k <= 240; k++) {
            const t = ship.t + (k / 120) * P;
            const a = fixedToSystemDir(body, t, aim.lat, aim.lon);
            miss = Math.min(miss, Math.abs(Math.asin(clamp(dot(n, a), -1, 1))) * R);
          }
          if (miss > 20e3) throw new Error(`${name} is ${(miss / 1e3).toFixed(0)} km off the ground track: it needs a plane change first`);
        }
      }
    }
    const p = new SurfacePilot(ship, body, 'land', target, phase);
    p.aim = aim;
    p.name = name;
    p.makeDescent(null);
    p.begin();
    return p;
  }

  /** Climb to a round orbit `height` above the mean radius (from the ground, or as an abort from low flight). */
  static ascend(ship: Ship, body: Body, height = ASCENT_HEIGHT): SurfacePilot {
    if (ship.crashed) throw new Error('Ship lost');
    if (ship.parent !== body) throw new Error(`Not near ${body.def.name}`);
    if (ship.docked) throw new Error('Undock first');
    const h = Math.max(height, minSafeOrbitHeight(body, terrainOf(body)) + 10e3);
    let lat: number, lon: number, groundRadius: number, azimuth = 90, phase: SurfacePhase = 'rise';
    if (ship.landed) {
      ({ lat, lon, groundRadius } = ship.landed);
    } else {
      const ground = ship.groundOf(body);
      const R = body.def.radius;
      const read = ground ? surfaceReadout(body, ship.t, ship.r, ship.v, ship.q, ground, { accel: ship.accel }) : null;
      const ll = latLon(inertialToFixed(body, ship.t, ship.r).r);
      lat = ll.lat; lon = ll.lon;
      groundRadius = read ? read.ground : R;
      // Already moving across the ground: carry on that way, rather than turning.
      if (read && read.vHoriz > 20) azimuth = read.track;
      if (!read || read.altitude > 150) phase = 'burn';
      ship.setFree(true);
    }
    const p = new SurfacePilot(ship, body, 'ascend', null, phase);
    p.ascent = planAscent(body, lat, lon, groundRadius, ship.t, azimuth, h, ship.accel);
    p.name = `orbit ${(h / 1e3).toFixed(0)} km`;
    if (ship.landed) {
      ship.controls.main = 1;
      ship.liftOffNow();
    }
    p.begin();
    return p;
  }

  /** Carry on from a save. */
  static restore(ship: Ship, body: Body, s: SurfacePilotSnap): SurfacePilot {
    const p = new SurfacePilot(ship, body, s.mode, s.target, s.phase);
    p.tf = s.tf ?? undefined;
    p.aligns = s.aligns;
    if (s.mode === 'land') {
      if (!s.aim) throw new Error('landing with no aim');
      p.aim = { ...s.aim };
      p.name = s.target ? resolveTarget(s.target, body, ship).name : '';
      p.makeDescent(s.periapsis);
    } else {
      if (!s.ascent) throw new Error('ascent with no plan');
      p.ascent = { body, normal: { ...s.ascent.normal }, radius: s.ascent.radius, accel: s.ascent.accel, groundRadius: s.ascent.groundRadius };
      p.name = `orbit ${((s.ascent.radius - body.def.radius) / 1e3).toFixed(0)} km`;
    }
    p.begin();
    return p;
  }

  snapshot(): SurfacePilotSnap {
    const a = this.ascent;
    return {
      mode: this.mode, body: this.body.def.id, phase: this.phase, tf: this.tf ?? null,
      target: this.target ? { ...this.target } : null, aim: this.aim ? { ...this.aim } : null,
      periapsis: this.descent?.periapsis ?? null,
      ascent: a ? { normal: { ...a.normal }, radius: a.radius, groundRadius: a.groundRadius, accel: a.accel } : null,
      aligns: this.aligns,
    };
  }

  /** The descent plan. Over low ground the descent orbit's low point is raised to clear the highest peaks. */
  private makeDescent(periapsis: number | null): void {
    const aim = this.aim!, R = this.body.def.radius;
    const clear = R + terrainOf(this.body).max + 3000 - aim.groundRadius;
    // The guidance measures the descent to the legs' feet: the legs go down on the way.
    this.descent = { body: this.body, aim, accel: this.ship.accel, gear: PACKET_GEAR, periapsis: periapsis ?? Math.max(15000, clear) };
  }

  private begin(): void {
    const ship = this.ship;
    ship.controls.hold = true;
    ship.controls.fine = false;
    ship.controls.thrust.x = ship.controls.thrust.y = ship.controls.thrust.z = 0;
    if (this.phase === 'align') ship.setFree(false);
    else if (!ship.landed) ship.setFree(true);
    this.status = this.mode === 'land' ? `Landing at ${this.name}` : `Climbing to ${this.name}`;
  }

  /** Fly the ship up to time t. Returns true once finished (landed, in orbit, or given up). */
  flyTo(t: number): boolean {
    const ship = this.ship;
    for (let guard = 0; ship.t < t && !this.done && guard < 200000; guard++) {
      if (ship.crashed) break;
      if (this.phase === 'align') {
        this.alignStep(t);
        continue;
      }
      const s = { t: ship.t, r: { ...ship.r }, v: { ...ship.v }, nose: noseOf(ship.q) };
      let cmd;
      if (this.mode === 'land') {
        cmd = guideDescent(this.descent!, this.phase as DescentPhase, s, this.tf);
        this.tf = cmd.tf;
        // Legs out for the braking burn; they must be down before the ground is.
        if (cmd.phase === 'braking' || cmd.phase === 'terminal') ship.gear = true;
      } else {
        cmd = guideAscent(this.ascent!, this.phase as AscentPhase, s);
        if (cmd.phase === 'coast' || cmd.phase === 'circularise') ship.gear = false;
      }
      this.phase = cmd.phase;
      this.status = `${this.mode === 'land' ? this.name : 'Lift-off'}: ${cmd.status}`;
      if (this.phase === 'orbit') {
        ship.controls.main = 0;
        ship.setFree(false);
        this.finish(`In orbit round ${this.body.def.name}, ${this.name.replace(/^orbit /, '')}`);
        break;
      }
      const err = Math.acos(clamp(dot(s.nose, cmd.dir), -1, 1));
      this.steer(cmd.dir);
      ship.controls.main = cmd.throttle;
      this.trim(cmd.phase === 'terminal');
      const turning = err > 0.5 * Math.PI / 180 || len(ship.w) > 0.002;
      const tick = cmd.throttle > 0 ? SURFACE_TICK : turning ? 0.25 : clamp(cmd.wait, 0.25, 20);
      this.idle = cmd.throttle > 0 || turning ? 0 : cmd.wait;
      ship.advance(Math.min(t, ship.t + tick));
      if (ship.landed && this.mode === 'land') {
        this.phase = 'down';
        this.finish(ship.touchdown ? `Down: ${ship.touchdown.reason}` : `Down at ${this.name}`);
      }
    }
    if (ship.crashed && !this.done) {
      this.done = true;
      this.failed = ship.touchdown?.reason ?? 'ship lost';
      this.status = `Lost: ${this.failed}`;
    }
    if (this.done) this.letGo();
    return this.done;
  }

  /**
   * The last hundred metres: the attitude thrusters take out any slide across
   * the ground (and creep her over the aim), which the main drive, leaning on
   * a nose that swings at 3 degrees a second, can only do slowly.
   */
  private trim(on: boolean): void {
    const ship = this.ship, c = ship.controls;
    c.thrust.x = c.thrust.y = c.thrust.z = 0;
    if (!on || !this.aim) return;
    const fr = pointFrame(this.body, this.aim.lat, this.aim.lon, this.aim.groundRadius, ship.t);
    const { p, u } = toLocal(fr, ship.r, ship.v);
    if (p.z - PACKET_GEAR.foot > 120) return;
    const off = Math.hypot(p.x, p.y), creep = Math.min(0.5, 0.1 * off) / Math.max(off, 1e-6);
    const ex = -p.x * creep - u.x, ey = -p.y * creep - u.y;
    const m = Math.hypot(ex, ey);
    if (m < 0.01) return;
    const level = Math.min(1, m / ship.rcsAccel);
    const err = vec3(((fr.east.x * ex + fr.north.x * ey) / m) * level, ((fr.east.y * ex + fr.north.y * ey) / m) * level, ((fr.east.z * ex + fr.north.z * ey) / m) * level);
    const inv: Quat = [-ship.q[0], -ship.q[1], -ship.q[2], ship.q[3]];
    qrotate(inv, err, c.thrust);
  }

  private finish(status: string): void {
    this.done = true;
    this.status = status;
    this.idle = 0;
  }

  /** Give up (the pilot takes over): hand the controls back, drive cut. */
  letGo(): void {
    const c = this.ship.controls;
    c.thrust.x = c.thrust.y = c.thrust.z = 0;
    c.torque.x = c.torque.y = c.torque.z = 0;
    c.main = 0;
  }

  /** On rails: fly a plane change at the next equator crossing, until the orbit lies over the equator. */
  private alignStep(t: number): void {
    const ship = this.ship;
    const c = ship.controls;
    c.torque.x = c.torque.y = c.torque.z = 0;
    c.main = 0;
    if (ship.free) ship.setFree(false);
    if (ship.burn || ship.nodes.length) {
      this.idle = ship.burn ? 0 : Math.max(0, ship.burnStart() - ship.t);
      this.status = `${this.name}: ${ship.burn ? 'plane change burn' : `plane change to the equator in ${Math.round(this.idle)} s`}`;
      ship.advance(t);
      return;
    }
    const mu = this.body.def.mu;
    const z = bodyFrame(this.body, ship.t).z;
    const n = unit(cross(ship.r, ship.v));
    if (Math.acos(Math.min(1, Math.abs(dot(n, z)))) <= EQUATORIAL) {
      this.phase = 'deorbit';
      ship.setFree(true);
      return;
    }
    if (this.aligns >= 3) {
      this.done = true;
      this.failed = 'could not bring the orbit over the equator';
      this.status = `${this.name}: ${this.failed}`;
      return;
    }
    // The next equator crossing at least two minutes ahead (time to turn), found by bisection.
    const el = ship.el, P = period(el.a, mu), r = vec3(), v = vec3();
    const h = (tt: number) => (stateAt(el, mu, tt, r), dot(r, z));
    let a = ship.t + 120, fa = h(a), b = a;
    for (let k = 1; k <= 400; k++) {
      b = ship.t + 120 + (k / 360) * P;
      if (Math.sign(h(b)) !== Math.sign(fa)) break;
      a = b; fa = h(a);
    }
    for (let k = 0; k < 60; k++) {
      const m = (a + b) / 2;
      if (Math.sign(h(m)) === Math.sign(fa)) { a = m; fa = h(m); } else b = m;
    }
    const tn = (a + b) / 2;
    stateAt(el, mu, tn, r, v);
    const ru = unit(r), vr = dot(v, ru);
    const hz = dot(cross(r, v), z) >= 0 ? 1 : -1;
    const vh = Math.sqrt(Math.max(0, len(v) ** 2 - vr * vr));
    const along = unit(cross(z, ru));
    const vNew = vec3(ru.x * vr + along.x * vh * hz, ru.y * vr + along.y * vh * hz, ru.z * vr + along.z * vh * hz);
    const dv = vec3(vNew.x - v.x, vNew.y - v.y, vNew.z - v.z);
    ship.nodes = [nodeFromDeltaV(r, v, dv, tn)];
    ship.armed = true;
    this.aligns++;
    this.status = `${this.name}: plane change to the equator planned, ${len(dv).toFixed(0)} m/s`;
  }

  /** Swing the nose towards dir with the attitude thrusters, no faster than MAX_TURN. */
  private steer(dir: Vec3): void {
    const ship = this.ship, c = ship.controls;
    const inv: Quat = [-ship.q[0], -ship.q[1], -ship.q[2], ship.q[3]];
    const want = qrotate(inv, dir, vec3());
    const angle = Math.acos(clamp(want.x, -1, 1));
    const pitch = Math.atan2(-want.z, want.x), yaw = Math.atan2(want.y, want.x);
    const axis = (e: number, rate: number): number => {
      if (Math.abs(e) < 2e-4 && Math.abs(rate) < 2e-4) return 0;
      const wWant = Math.sign(e) * Math.min(MAX_TURN, 0.6 * Math.abs(e), Math.sqrt(1.2 * ship.rcsAngular * Math.abs(e)));
      return clamp((wWant - rate) / (ship.rcsAngular * 0.5), -1, 1);
    };
    const behind = angle > (150 * Math.PI) / 180;
    c.torque.x = 0;
    c.torque.y = behind ? 0 : axis(pitch, ship.w.y);
    c.torque.z = behind ? clamp((MAX_TURN - ship.w.z) / (ship.rcsAngular * 0.5), -1, 1) : axis(yaw, ship.w.z);
  }
}

/** A body-fixed direction (lat, lon) in system axes at time t. */
function fixedToSystemDir(body: Body, t: number, lat: number, lon: number): Vec3 {
  const f = bodyFrame(body, t);
  const la = (lat * Math.PI) / 180, lo = (lon * Math.PI) / 180;
  const x = Math.cos(la) * Math.cos(lo), y = Math.cos(la) * Math.sin(lo), z = Math.sin(la);
  return vec3(f.x.x * x + f.y.x * y + f.z.x * z, f.x.y * x + f.y.y * y + f.z.y * z, f.x.z * x + f.y.z * y + f.z.z * z);
}
