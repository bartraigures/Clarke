// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Set TRACE=1 (or 2 for more) to print the flights step by step. */
declare const process: { env: Record<string, string | undefined> };
import * as THREE from 'three';
import { elementsFromState, vec3, type Vec3 } from './kepler';
import { qFromAxes, type Quat } from './quat';
import { SOL } from './sol';
import { System, type Body } from './system';
import { bodyAxes, eulerOf } from './orient';
import {
  levelled, MIDBAY, MOON_TERRAIN, PACKET_GEAR, SITES, TOUCHDOWN, UPRIGHT, aimAt, aimAtPad, bodyFrame, classifyTouchdown, contactState,
  fixedDir, fixedToInertial, guideAscent, guideDescent, heightMapRadius, inertialToFixed, landedState, latLon, levelledFor,
  liftOff, meanGround, meshGroundRadius, minSafeOrbitHeight, noseOf, padAt, padLatLon, planAscent, pointFrame, settle, siteFrame,
  spinAngle, surfaceReadout, terrainGround, terrainRange, toLocal,
  type AscentPhase, type Aim, type DescentPhase, type Ground, type HeightMap,
} from './surface';

const sys = new System(SOL);
const moon = sys.get('moon');
const MU = moon.def.mu, R = moon.def.radius;
const A = 9.81; // the Packet's main drive
const TURN = 0.05; // rad/s: the docking autopilot's turn-rate limit, used here for the nose

const info = JSON.parse(readFileSync(new URL('../../public/textures/moon_height.json', import.meta.url), 'utf8'));
const bin = readFileSync(new URL('../../public/textures/moon_height.bin', import.meta.url));
const MAP: HeightMap = { ...info, data: new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2) };
const RAW: Ground = terrainGround(MAP, R);
const GROUND: Ground = terrainGround(MAP, R, levelledFor('moon'));

// ---------- helpers ----------
const add = (a: Vec3, b: Vec3) => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a: Vec3, b: Vec3) => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
const mul = (a: Vec3, k: number) => vec3(a.x * k, a.y * k, a.z * k);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: Vec3) => mul(a, 1 / len(a));

/** An attitude with the nose along n (the rest arbitrary). */
function qNose(n: Vec3): Quat {
  const ref = Math.abs(n.z) < 0.9 ? vec3(0, 0, 1) : vec3(1, 0, 0);
  const y = unit(cross(ref, n));
  return qFromAxes(n, y, cross(n, y));
}

/** Turn unit vector a towards b by at most `ang` rad. */
function turnToward(a: Vec3, b: Vec3, ang: number): Vec3 {
  const c = Math.max(-1, Math.min(1, dot(a, b)));
  const th = Math.acos(c);
  if (th <= ang) return { ...b };
  let axis = cross(a, b);
  if (len(axis) < 1e-9) axis = unit(cross(a, Math.abs(a.x) < 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0)));
  else axis = unit(axis);
  const s = Math.sin(ang), co = Math.cos(ang);
  // Rodrigues
  return unit(add(add(mul(a, co), mul(cross(axis, a), s)), mul(axis, dot(axis, a) * (1 - co))));
}

/** One RK4 step: point-mass gravity plus constant thrust acceleration. */
function step(r: Vec3, v: Vec3, thrust: Vec3, dt: number): { r: Vec3; v: Vec3 } {
  const acc = (p: Vec3) => add(mul(p, -MU / len(p) ** 3), thrust);
  const k1v = acc(r), k1r = v;
  const k2v = acc(add(r, mul(k1r, dt / 2))), k2r = add(v, mul(k1v, dt / 2));
  const k3v = acc(add(r, mul(k2r, dt / 2))), k3r = add(v, mul(k2v, dt / 2));
  const k4v = acc(add(r, mul(k3r, dt))), k4r = add(v, mul(k3v, dt));
  return {
    r: add(r, mul(add(add(k1r, mul(k2r, 2)), add(mul(k3r, 2), k4r)), dt / 6)),
    v: add(v, mul(add(add(k1v, mul(k2v, 2)), add(mul(k3v, 2), k4v)), dt / 6)),
  };
}

interface Craft { t: number; r: Vec3; v: Vec3; nose: Vec3; rate: number; dv: number }

/** Height of the feet over the drawn ground (nose taken as the drive axis). */
function feetClearance(c: Craft, ground: Ground): number {
  const feet = sub(c.r, mul(c.nose, PACKET_GEAR.foot));
  const ll = latLon(inertialToFixed(moon, c.t, feet).r);
  return ll.radius - ground(ll.lat, ll.lon);
}

/** Clearance of the whole ship (feet or nose, whichever is lower) — for the "never below ground" check. */
function hullClearance(c: Craft, ground: Ground): number {
  const ends = [sub(c.r, mul(c.nose, PACKET_GEAR.foot)), add(c.r, mul(c.nose, 56))];
  let lo = Infinity;
  for (const p of ends) {
    const ll = latLon(inertialToFixed(moon, c.t, p).r);
    lo = Math.min(lo, ll.radius - ground(ll.lat, ll.lon));
  }
  return lo;
}

/** Fly a craft under a guidance function until it says it is done, or contact. */
function fly<P extends string>(
  c: Craft, phase: P, guide: (phase: P, s: { t: number; r: Vec3; v: Vec3; nose: Vec3 }, tf?: number) => { dir: Vec3; throttle: number; phase: P; wait: number; tf?: number },
  done: (p: P) => boolean, ground: Ground, tMax: number,
) {
  let lowest = Infinity;
  let contact = false;
  let tf: number | undefined;
  const lowByPhase: Record<string, number> = {};
  const startOf: Record<string, number> = {};
  const t0 = c.t;
  for (let guard = 0; guard < 400000 && c.t - t0 < tMax; guard++) {
    const cmd = guide(phase, c, tf);
    phase = cmd.phase;
    tf = cmd.tf;
    if (done(phase)) break;
    const h = hullClearance(c, ground);
    const near = feetClearance(c, ground);
    let dt = cmd.throttle > 0 ? (near < 300 ? 0.05 : 0.2) : Math.min(20, Math.max(0.2, cmd.wait));
    if (cmd.throttle === 0 && dot(c.nose, cmd.dir) < 0.999) dt = Math.min(dt, 0.5); // still turning
    if (near < 2000) dt = Math.min(dt, 0.1);
    const old = c.nose;
    c.nose = turnToward(c.nose, cmd.dir, TURN * dt);
    c.rate = Math.acos(Math.min(1, dot(old, c.nose))) / dt;
    const s = step(c.r, c.v, mul(c.nose, cmd.throttle * A), dt);
    c.r = s.r; c.v = s.v; c.t += dt;
    c.dv += cmd.throttle * A * dt;
    lowest = Math.min(lowest, h);
    lowByPhase[phase] = Math.min(lowByPhase[phase] ?? Infinity, h);
    startOf[phase] ??= c.t;
    if (process.env.TRACE && (guard % 200 === 0 || (process.env.TRACE === "2" && near < 3000 && guard % 10 === 0) || near < 50 && guard % 10 === 0)) {
      const rel = sub(c.v, cross(bodyFrame(moon, c.t).w, c.r)); const up = unit(c.r); const vz = dot(rel, up);
      console.log(`${phase} t=${(c.t - t0).toFixed(0)} feet=${near.toFixed(0)} vz=${vz.toFixed(1)} vh=${len(sub(rel, mul(up, vz))).toFixed(1)} thr=${cmd.throttle.toFixed(2)} dv=${c.dv.toFixed(0)} ${(cmd as { status?: string }).status ?? ''}`);
    }
    if (feetClearance(c, ground) <= 0) { contact = true; break; }
  }
  return { phase, lowest, contact, lowByPhase, startOf };
}

/** A circular orbit `height` above the mean radius whose plane passes through the aim point, heading `dirName` there, the ship `behind` rad short of it. */
function orbitOver(aim: Aim, t: number, height: number, heading: 'east' | 'north', behind: number): Craft {
  const fr = pointFrame(moon, aim.lat, aim.lon, aim.groundRadius, t + 3000);
  const d = heading === 'east' ? fr.east : fr.north;
  const n = unit(cross(fr.up, d));
  const s = fr.up, q = cross(n, s);
  const ro = R + height;
  const r = mul(add(mul(s, Math.cos(-behind)), mul(q, Math.sin(-behind))), ro);
  const v = mul(unit(cross(n, r)), Math.sqrt(MU / ro));
  return { t, r, v, nose: unit(mul(v, -1)), rate: 0, dv: 0 };
}

/** Delta-v of the ideal impulsive descent: Hohmann from the orbit to the ground, then kill the speed against the turning ground. */
function idealDescent(ro: number, rg: number, groundSpeed: number): number {
  const at = (ro + rg) / 2;
  return Math.sqrt(MU / ro) - Math.sqrt(MU * (2 / ro - 1 / at)) + Math.sqrt(MU * (2 / rg - 1 / at)) - groundSpeed;
}

// =====================================================================

describe('body-fixed frames', () => {
  it('match the renderer: three.js globe built exactly as main.ts builds it', () => {
    for (const id of ['moon', 'earth', 'mars', 'ceres', 'io']) {
      const b = sys.get(id);
      for (const t of [0, 3.7e8, -1.2e9]) {
        sys.update(t);
        // main.ts makeView + per-frame loop.
        const d = b.def;
        const object = new THREE.Group();
        const sphere = new THREE.Object3D();
        sphere.rotation.x = Math.PI / 2;
        sphere.scale.setScalar(d.radius);
        object.add(sphere);
        // (main.ts now takes node, tilt and spin from sim/orient.ts each frame.)
        const e = eulerOf(bodyAxes(b, t));
        object.rotation.set(e.tilt, 0, e.node, 'ZXY');
        sphere.rotation.y = e.spin;
        object.updateMatrixWorld(true);
        for (const [lat, lon] of [[0, 0], [10, 45], [-33, -120], [80, 170]]) {
          // A vertex of THREE.SphereGeometry at the map's (u, v): u = (lon + 180) / 360, v = (90 - lat) / 180.
          const phi = ((lon + 180) / 360) * 2 * Math.PI, th = ((90 - lat) / 180) * Math.PI;
          const p = new THREE.Vector3(-Math.cos(phi) * Math.sin(th), Math.cos(th), Math.sin(phi) * Math.sin(th));
          sphere.localToWorld(p);
          const mine = fixedToInertial(b, t, mul(fixedDir(lat, lon), d.radius)).r;
          expect(Math.hypot(p.x - mine.x, p.y - mine.y, p.z - mine.z)).toBeLessThan(1e-6 * d.radius);
        }
      }
    }
  });

  it('keep the Moon\'s longitude 0 towards the Earth', () => {
    for (const t of [0, 1e6, 5e8]) {
      sys.update(t);
      const toEarth = unit(mul(moon.relPos, -1));
      const lon0 = fixedToInertial(moon, t, fixedDir(0, 0)).r;
      // Within the librations (about 8 deg in longitude, 7 in latitude: the IAU model and her real orbit).
      expect(dot(lon0, toEarth)).toBeGreaterThan(Math.cos(10 * Math.PI / 180));
    }
  });

  it('round-trip positions and velocities, velocity including the ground\'s turning', () => {
    const t = 2.2e8;
    const r = vec3(1.2e6, -1.5e6, 3e5), v = vec3(100, 1200, -40);
    const f = inertialToFixed(moon, t, r, v);
    const back = fixedToInertial(moon, t, f.r, f.v);
    expect(len(sub(back.r, r))).toBeLessThan(1e-6);
    expect(len(sub(back.v, v))).toBeLessThan(1e-9);
    // A point on the equator, at rest on the ground, moves at w R in space: 4.6 m/s for the Moon.
    const g = fixedToInertial(moon, t, mul(fixedDir(0, 30), R), vec3());
    expect(len(g.v)).toBeCloseTo((2 * Math.PI / (27.32 * 86400)) * R, 0);
    // The angular velocity turns the axes as they really turn (the spin angle alone no longer says it: her pole moves).
    const f0 = bodyFrame(moon, t), dx = mul(sub(bodyFrame(moon, t + 10).x, bodyFrame(moon, t - 10).x), 1 / 20);
    expect(len(sub(dx, cross(f0.w, f0.x)))).toBeLessThan(1e-3 * len(f0.w));
    expect(spinAngle(moon, t)).toBeCloseTo(f0.spin, 12);
  });

  it('give orthonormal east/north/up at a site', () => {
    const fr = siteFrame(moon, MIDBAY, 1e8);
    for (const [a, b] of [[fr.east, fr.north], [fr.north, fr.up], [fr.up, fr.east]] as const) expect(Math.abs(dot(a, b))).toBeLessThan(1e-12);
    expect(len(sub(cross(fr.east, fr.north), fr.up))).toBeLessThan(1e-12);
  });
});

describe('ground', () => {
  it('reads the height map the way main.ts does, oriented right (Tycho and Copernicus are holes where they belong)', () => {
    const at = (lat: number, lon: number) => RAW(lat, lon) - R;
    expect(at(-43.3, -11.36)).toBeLessThan(at(-43.3, 11.36) - 1500);
    expect(at(9.62, -20.08)).toBeLessThan(-3000);
    expect(terrainRange(MAP, R).max).toBeCloseTo(MOON_TERRAIN.max, 0);
    expect(terrainRange(MAP, R).min).toBeCloseTo(MOON_TERRAIN.min, 0);
  });

  it('is the vertex height exactly at a mesh vertex, and between vertices lies on the drawn triangle', () => {
    const vr = (u: number, y: number) => heightMapRadius(MAP, u, y);
    // Midbay sits on vertex (774, 384).
    expect(RAW(MIDBAY.lat, MIDBAY.lon)).toBeCloseTo(vr(774 / 1536, 0.5), 3);
    expect(MIDBAY.groundRadius).toBeCloseTo(RAW(MIDBAY.lat, MIDBAY.lon), 3);
    // Between vertices the value is bounded by the corner heights (less the chord's sag).
    const r = meshGroundRadius(0.1, 1.5, vr);
    const corners = [[774, 384], [775, 384], [774, 383], [775, 383]].map(([i, j]) => vr(i / 1536, 1 - j / 768));
    expect(r).toBeGreaterThan(Math.min(...corners) - 5);
    expect(r).toBeLessThan(Math.max(...corners) + 1);
  });

  it('is levelled under the base: the physics stands on the flat apron, the drawn mesh within 2.5 m below it', () => {
    const drawn = (lat: number, lon: number) => meshGroundRadius(lat, lon, levelled((u, y) => heightMapRadius(MAP, u, y), levelledFor('moon'), R));
    for (const pad of MIDBAY.pads) {
      const p = padLatLon(MIDBAY, pad);
      const plane = aimAtPad(MIDBAY, pad).groundRadius;
      expect(GROUND(p.lat, p.lon)).toBeCloseTo(plane, 6);
      expect(plane - MIDBAY.groundRadius).toBeLessThan(0.2); // the plane rises 0.16 m over the sphere 750 m out
      const gap = plane - drawn(p.lat, p.lon);
      expect(gap).toBeGreaterThanOrEqual(-0.01);
      expect(gap).toBeLessThan(2.5);
    }
    // Unlevelled, the same spots would be up to tens of metres off.
    const p = padLatLon(MIDBAY, MIDBAY.pads[3]);
    expect(Math.abs(RAW(p.lat, p.lon) - MIDBAY.groundRadius)).toBeGreaterThan(1);
  });

  it('gives a safe orbit height above the peaks, and the site uses its own ground radius, not the mean', () => {
    const h = minSafeOrbitHeight(moon, MOON_TERRAIN);
    expect(h).toBeGreaterThan(MOON_TERRAIN.max);
    expect(h).toBeCloseTo(MOON_TERRAIN.max + 0.005 * R, 0); // 19.1 km
    expect(Math.abs(MIDBAY.groundRadius - R)).toBeGreaterThan(500);
    // The site's ground lies 680 m under the mean radius: mean-radius physics would wreck a ship 680 m up in the air over the pad.
    const fr = siteFrame(moon, MIDBAY, 0);
    const c = contactState(moon, 0, add(fr.origin, mul(fr.up, PACKET_GEAR.foot)), fr.vel, UPRIGHT_Q(fr), vec3(), GROUND);
    expect(Math.abs(c.height)).toBeLessThan(0.01);
    expect(contactState(moon, 0, add(fr.origin, mul(fr.up, PACKET_GEAR.foot)), fr.vel, UPRIGHT_Q(fr), vec3(), meanGround(moon)).height).toBeCloseTo(-680.5, 1);
  });
});

function UPRIGHT_Q(fr: ReturnType<typeof siteFrame>): Quat {
  return qFromAxes(fr.up, fr.east, fr.north);
}

describe('touchdown rules', () => {
  const pad = padLatLon(MIDBAY, MIDBAY.pads[0]);
  const base = { down: 1, side: 0.3, tilt: 0.02, rate: 0.001, ...pad };
  it('classify gentle on a pad, gentle on open ground, hard, and crash', () => {
    expect(classifyTouchdown(base, 'moon').kind).toBe('pad');
    expect(classifyTouchdown(base, 'moon').pad?.id).toBe('1');
    expect(classifyTouchdown({ ...base, lat: 10, lon: 20 }, 'moon').kind).toBe('ground');
    const hard = classifyTouchdown({ ...base, down: 4 }, 'moon');
    expect(hard.kind).toBe('hard');
    expect(hard.damage).toBeCloseTo(((Math.hypot(4, 0.15) - 2) / 4) ** 2, 3);
    expect(classifyTouchdown({ ...base, down: 7 }, 'moon').kind).toBe('crash');
    expect(classifyTouchdown({ ...base, tilt: 15 * Math.PI / 180 }, 'moon').kind).toBe('crash');
    expect(classifyTouchdown({ ...base, side: 4 }, 'moon').kind).toBe('crash');
    expect(classifyTouchdown({ ...base, tilt: 8 * Math.PI / 180 }, 'moon').kind).toBe('hard');
  });
  it('count a pad only if the whole footprint is on it', () => {
    const site = MIDBAY, p = site.pads[0];
    const edge = padLatLon(site, { ...p, east: p.east + p.radius - 10 });
    expect(padAt(edge.lat, edge.lon, 'moon', PACKET_GEAR.span)).toBeNull();
    const inner = padLatLon(site, { ...p, east: p.east + 30 });
    expect(padAt(inner.lat, inner.lon, 'moon', PACKET_GEAR.span)?.pad.id).toBe('1');
  });
  it('state the thresholds', () => {
    expect(TOUCHDOWN.down).toBe(2);
    expect(TOUCHDOWN.side).toBe(1);
  });
});

describe('landed and lift-off', () => {
  it('carry a landed ship round with the ground, anywhere, without moving her', () => {
    const t0 = 4e8;
    // Touch down somewhere far from any base, a little tilted.
    const aim = aimAt(-23.4, 141.7, GROUND);
    const fr = pointFrame(moon, aim.lat, aim.lon, aim.groundRadius, t0);
    const nose = unit(add(fr.up, mul(fr.east, 0.03)));
    const r = add(add(fr.origin, mul(nose, PACKET_GEAR.foot)), mul(fr.north, 0.0));
    const L = settle(moon, t0, r, qNose(nose), GROUND);
    expect(Math.abs(L.lat - aim.lat)).toBeLessThan(1e-6);
    expect(Math.abs(L.lon - aim.lon)).toBeLessThan(1e-6);
    for (const t of [t0, t0 + 3600, t0 + 86400 * 9]) {
      const s = landedState(moon, L, t);
      const f = inertialToFixed(moon, t, s.r, s.v);
      expect(len(f.v)).toBeLessThan(1e-9); // still against the ground
      const ll = latLon(f.r);
      expect(ll.lat).toBeCloseTo(L.lat, 9);
      expect(ll.radius).toBeCloseTo(L.groundRadius + PACKET_GEAR.foot, 3);
      // Upright: nose along local up.
      expect(dot(noseOf(s.q), unit(s.r))).toBeGreaterThan(0.999999);
    }
    const off = liftOff(moon, L, t0 + 100, 2);
    const ls = landedState(moon, L, t0 + 100);
    expect(dot(sub(off.v, ls.v), unit(ls.r))).toBeCloseTo(2, 9);
    expect(UPRIGHT[3]).toBeTypeOf('number');
  });
});

describe('manual-landing readout', () => {
  it('altitude, speeds, track and tilt over open ground', () => {
    const t = 1e7;
    const aim = aimAt(30, -60, GROUND);
    const fr = pointFrame(moon, aim.lat, aim.lon, aim.groundRadius, t);
    const r = add(fr.origin, mul(fr.up, 1000 + PACKET_GEAR.foot));
    const v = add(fr.vel, add(mul(fr.up, -20), mul(fr.north, 30)));
    const q = qNose(unit(add(fr.up, mul(fr.east, Math.tan(10 * Math.PI / 180)))));
    const h = surfaceReadout(moon, t, r, v, q, GROUND, { accel: A });
    expect(h.altitude).toBeCloseTo(1000 * Math.cos(10 * Math.PI / 180) + PACKET_GEAR.foot * (1 - Math.cos(10 * Math.PI / 180)) + (1000 - 1000 * Math.cos(10 * Math.PI / 180)), -1);
    expect(h.vVert).toBeCloseTo(-20, 6);
    expect(h.vHoriz).toBeCloseTo(30, 6);
    expect(Math.min(h.track, 360 - h.track)).toBeLessThan(0.01);
    expect(h.tilt).toBeCloseTo(10, 6);
    expect(h.nearest).toBeNull();
  });

  it('time to impact and the suicide-burn cue agree with flying it', () => {
    const t = 0;
    const aim = aimAt(-5, 80, GROUND);
    const fr = pointFrame(moon, aim.lat, aim.lon, aim.groundRadius, t);
    let c: Craft = { t, r: add(fr.origin, mul(fr.up, 3000 + PACKET_GEAR.foot)), v: add(fr.vel, mul(fr.up, -60)), nose: fr.up, rate: 0, dv: 0 };
    const q = qNose(fr.up);
    const h0 = surfaceReadout(moon, t, c.r, c.v, q, GROUND, { accel: A });
    // Fall freely: hit when predicted.
    const free: Craft = { ...c };
    while (feetClearance(free, GROUND) > 0) {
      const s = step(free.r, free.v, vec3(), 0.01);
      free.r = s.r; free.v = s.v; free.t += 0.01;
    }
    expect(Math.abs(free.t - t - h0.timeToImpact)).toBeLessThan(0.3);
    // Fall until the cue, then full thrust straight up: she stops at the ground.
    while (c.t - t < h0.burnIn) {
      const s = step(c.r, c.v, vec3(), 0.01);
      c.r = s.r; c.v = s.v; c.t += 0.01;
    }
    const hb = surfaceReadout(moon, c.t, c.r, c.v, q, GROUND, { accel: A });
    expect(Math.abs(hb.altitude - hb.burnHeight)).toBeLessThan(5);
    let vz = -1;
    while (vz < 0) {
      const s = step(c.r, c.v, mul(unit(c.r), A), 0.005);
      c.r = s.r; c.v = s.v; c.t += 0.005;
      vz = dot(sub(c.v, cross(bodyFrame(moon, c.t).w, c.r)), unit(c.r));
    }
    c = { ...c, nose: unit(c.r) };
    // Stopped within a few metres of the ground (terrain slope under the drift aside).
    expect(Math.abs(feetClearance(c, GROUND))).toBeLessThan(10);
  });

  it('gives range and bearing to the nearest pad when in reach', () => {
    const t = 0;
    const fr = pointFrame(moon, MIDBAY.lat, MIDBAY.lon - 0.2, MIDBAY.groundRadius, t); // ~6 km west
    const h = surfaceReadout(moon, t, add(fr.origin, mul(fr.up, 2000)), fr.vel, qNose(fr.up), GROUND, { accel: A });
    expect(h.nearest?.site.id).toBe('midbay');
    expect(['1', '2']).toContain(h.nearest?.pad?.id); // the western pads
    expect(h.nearest!.bearing).toBeGreaterThan(80);
    expect(h.nearest!.bearing).toBeLessThan(100);
    expect(h.nearest!.range).toBeGreaterThan(4500);
    expect(h.nearest!.range).toBeLessThan(5600);
  });
});

// ---------- the full flights ----------

interface Case { name: string; aim: Aim; heading: 'east' | 'north'; t: number; height: number; behind: number; pad?: boolean }
const PAD1 = aimAtPad(MIDBAY, MIDBAY.pads[0]);
const CASES: Case[] = [
  { name: 'Midbay pad 1 from 50 km, t=0', aim: PAD1, heading: 'east', t: 0, height: 50e3, behind: 2.5, pad: true },
  { name: 'Midbay pad 1 from 50 km, t=+5.3 yr', aim: PAD1, heading: 'east', t: 1.67e8, height: 50e3, behind: 4, pad: true },
  { name: 'Midbay pad 1 from Port Tranquil height (300 km)', aim: PAD1, heading: 'east', t: 3e7, height: 300e3, behind: 3, pad: true },
  { name: 'polar: Shackleton rim, polar orbit', aim: aimAt(-89.45, -137.3, GROUND), heading: 'north', t: 2.5e8, height: 50e3, behind: 2 },
  { name: 'equatorial far side, open ground', aim: aimAt(0.3, -160.2, GROUND), heading: 'east', t: 9e7, height: 50e3, behind: 3.5 },
  { name: 'arbitrary point (Marius Hills), inclined orbit', aim: aimAt(14.1, -56.8, GROUND), heading: 'east', t: -4e8, height: 50e3, behind: 1 },
];

describe('powered descent and ascent', () => {
  for (const k of CASES) {
    it(`lands and returns to orbit: ${k.name}`, () => {
      const plan = { body: moon, aim: k.aim, accel: A, gear: PACKET_GEAR };
      const c = orbitOver(k.aim, k.t, k.height, k.heading, k.behind);
      const t0 = c.t;
      const d = fly<DescentPhase>(c, 'deorbit', (ph, s, tf) => guideDescent(plan, ph, s, tf), (p) => p === 'down', GROUND, 4 * 3600);
      expect(d.contact).toBe(true);
      const q = qNose(c.nose);
      const w = vec3(c.rate, 0, 0);
      const cs = contactState(moon, c.t, c.r, c.v, q, w, GROUND);
      const td = classifyTouchdown(cs, 'moon');
      const missFr = pointFrame(moon, k.aim.lat, k.aim.lon, k.aim.groundRadius, c.t);
      const miss = toLocal(missFr, c.r, c.v).p;
      const ideal = idealDescent(R + k.height, k.aim.groundRadius, len(missFr.vel));
      const report = {
        dv: c.dv.toFixed(0), ideal: ideal.toFixed(0), time: ((c.t - t0) / 60).toFixed(1) + ' min',
        down: cs.down.toFixed(2), side: cs.side.toFixed(2), tiltDeg: (cs.tilt * 180 / Math.PI).toFixed(2), rateDegS: (cs.rate * 180 / Math.PI).toFixed(2),
        missM: Math.hypot(miss.x, miss.y).toFixed(1), lowestM: d.lowest.toFixed(0), kind: td.kind,
        brakingS: (d.startOf.terminal - d.startOf.braking).toFixed(0), terminalS: (c.t - d.startOf.terminal).toFixed(0),
        brakingLowestKm: (d.lowByPhase.braking / 1e3).toFixed(2), coastLowestKm: (d.lowByPhase.coast / 1e3).toFixed(1),
      };
      console.log(`descent ${k.name}:`, JSON.stringify(report));
      expect(cs.down).toBeLessThanOrEqual(TOUCHDOWN.down);
      expect(cs.side).toBeLessThanOrEqual(TOUCHDOWN.side);
      expect(cs.tilt).toBeLessThanOrEqual(TOUCHDOWN.tilt);
      expect(Math.hypot(miss.x, miss.y)).toBeLessThan(20);
      expect(td.kind).toBe(k.pad ? 'pad' : 'ground');
      expect(c.dv).toBeLessThan(ideal * 1.15);
      expect(c.dv).toBeGreaterThan(ideal - 20);
      expect(d.lowest).toBeGreaterThan(-0.5); // never below the ground before touchdown

      // Stand a while, then go back up.
      const L = settle(moon, c.t, c.r, q, GROUND);
      const tUp = c.t + 6 * 3600;
      const off = liftOff(moon, L, tUp);
      const asc = planAscent(moon, L.lat, L.lon, L.groundRadius, tUp, k.heading === 'east' ? 90 : 0, 50e3, A);
      const u: Craft = { t: tUp, r: off.r, v: off.v, nose: noseOf(off.q), rate: 0, dv: 0 };
      const a = fly<AscentPhase>(u, 'rise', (ph, s) => guideAscent(asc, ph, s), (p) => p === 'orbit', GROUND, 3 * 3600);
      expect(a.contact).toBe(false);
      const el = elementsFromState(u.r, u.v, MU, u.t);
      const peri = el.a * (1 - el.e) - R, apo = el.a * (1 + el.e) - R;
      const idealUp = Math.sqrt(MU / (R + 50e3)) - len(off.v) + 0; // a lower bound
      console.log(`ascent ${k.name}:`, JSON.stringify({ dv: u.dv.toFixed(0), time: ((u.t - tUp) / 60).toFixed(1) + ' min', periKm: (peri / 1e3).toFixed(1), apoKm: (apo / 1e3).toFixed(1), lowestM: a.lowest.toFixed(0) }));
      expect(peri).toBeGreaterThan(MOON_TERRAIN.max + 30e3); // 30 km above the highest peak on the Moon
      expect(apo).toBeLessThan(55e3);
      expect(u.dv).toBeGreaterThan(idealUp);
      expect(u.dv).toBeLessThan(2000);
    }, 60000);
  }

  it('flies by hand (a scripted pilot reading only the HUD) onto open ground far from the base', () => {
    // Start 4 km over a random spot, drifting 60 m/s sideways and 25 m/s down.
    const t0 = 7.7e7;
    const aim = aimAt(-37.2, 66.6, GROUND);
    const fr = pointFrame(moon, aim.lat, aim.lon, aim.groundRadius, t0);
    const c: Craft = {
      t: t0, r: add(fr.origin, mul(fr.up, 4000 + PACKET_GEAR.foot)),
      v: add(fr.vel, add(mul(fr.up, -25), mul(fr.east, 60))), nose: fr.up, rate: 0, dv: 0,
    };
    let hud = surfaceReadout(moon, c.t, c.r, c.v, qNose(c.nose), GROUND, { accel: A });
    for (let guard = 0; guard < 200000 && hud.altitude > 0; guard++) {
      // The pilot: lean against the drift (the velocity marker), up to 20 deg, less near the ground;
      // throttle from the suicide cue: idle above it, then hold a sink rate of a tenth of the height.
      const up = unit(c.r);
      const fw = bodyFrame(moon, c.t).w;
      const rel = sub(c.v, cross(fw, c.r));
      const horiz = sub(rel, mul(up, dot(rel, up)));
      const lean = Math.min(Math.tan(25 * Math.PI / 180), hud.vHoriz / 15);
      const want = unit(sub(up, mul(unit(add(horiz, vec3(1e-9, 0, 0))), lean)));
      // Sink at a tenth of the height (at least 0.8 m/s), but hold height low down until the drift is gone.
      const sink = hud.vHoriz > 1 && hud.altitude < 300 ? 0 : Math.max(0.8, hud.altitude / 10);
      let throttle = 0;
      if (hud.altitude < hud.burnHeight * 1.3 + 100 || hud.vVert > -sink) {
        throttle = Math.min(1, Math.max(0, (hud.gravity + (-sink - hud.vVert) * 1.2) / (A * Math.max(0.5, Math.cos(hud.tilt * Math.PI / 180)))));
      }
      const dt = 0.05;
      c.nose = turnToward(c.nose, want, 0.3 * dt);
      const s = step(c.r, c.v, mul(c.nose, throttle * A), dt);
      c.r = s.r; c.v = s.v; c.t += dt; c.dv += throttle * A * dt;
      hud = surfaceReadout(moon, c.t, c.r, c.v, qNose(c.nose), GROUND, { accel: A });
    }
    const cs = contactState(moon, c.t, c.r, c.v, qNose(c.nose), vec3(), GROUND);
    const td = classifyTouchdown(cs, 'moon');
    console.log('hand landing:', JSON.stringify({ down: cs.down.toFixed(2), side: cs.side.toFixed(2), tilt: (cs.tilt * 180 / Math.PI).toFixed(1), kind: td.kind, dv: c.dv.toFixed(0) }));
    expect(td.kind).toBe('ground');
    // Stands where she touched.
    const L = settle(moon, c.t, c.r, qNose(c.nose), GROUND);
    expect(Math.abs(L.lat - cs.lat)).toBeLessThan(1e-3);
    expect(SITES.length).toBeGreaterThan(0);
  });
});

export type { Body };
