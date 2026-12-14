// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { apoapsis, elementsFromState, periapsis, vec3, type Vec3 } from './kepler';
import { Ship } from './ship';
import { SOL } from './sol';
import { System, type Body } from './system';
import {
  MIDBAY, MOON_TERRAIN, PACKET_GEAR, TOUCHDOWN, aimAtPad, bodyFrame, levelledFor, noseOf, padAt, pointFrame,
  siteFrame, terrainGround, type HeightMap,
} from './surface';
import { PAD_USE, PARKED, SurfacePilot, choosePad, freePads, landHereTarget, padTaken, parkedAt } from './surfacepilot';

const T0 = 3.1e8;
const sys = new System(SOL);
sys.update(T0);
const moon = sys.get('moon');
const R = moon.def.radius, MU = moon.def.mu;

const info = JSON.parse(readFileSync(new URL('../../public/textures/moon_height.json', import.meta.url), 'utf8'));
const bin = readFileSync(new URL('../../public/textures/moon_height.bin', import.meta.url));
const MAP: HeightMap = { ...info, data: new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2) };
const GROUND = terrainGround(MAP, R, levelledFor('moon'));

const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;

/** A Packet in a circular orbit `height` above the mean radius, `ahead` rad round from Midbay (negative: short of it), inclined `inc` rad to the equator. */
function packetInOrbit(height: number, ahead: number, inc = 0, t = T0): Ship {
  const f = bodyFrame(moon, t);
  const site = siteFrame(moon, MIDBAY, t);
  const x = { ...site.up };
  const y0 = f.z;
  const y1 = { x: y0.y * x.z - y0.z * x.y, y: y0.z * x.x - y0.x * x.z, z: y0.x * x.y - y0.y * x.x }; // east at the site
  // Tilt the orbit about the site's radius by inc.
  const e = { x: y1.x * Math.cos(inc) + y0.x * Math.sin(inc), y: y1.y * Math.cos(inc) + y0.y * Math.sin(inc), z: y1.z * Math.cos(inc) + y0.z * Math.sin(inc) };
  const ro = R + height, vc = Math.sqrt(MU / ro);
  const c = Math.cos(ahead), s = Math.sin(ahead);
  const r = vec3((x.x * c + e.x * s) * ro, (x.y * c + e.y * s) * ro, (x.z * c + e.z * s) * ro);
  const v = vec3((-x.x * s + e.x * c) * vc, (-x.y * s + e.y * c) * vc, (-x.z * s + e.z * c) * vc);
  const ship = new Ship(moon, elementsFromState(r, v, MU, t), t);
  ship.groundOf = (b: Body) => (b === moon ? GROUND : null);
  ship.obstacle = parkedAt;
  // Nose prograde, as the autopilot leaves her.
  const n = { x: v.x / vc, y: v.y / vc, z: v.z / vc };
  const up = { x: r.x / ro, y: r.y / ro, z: r.z / ro };
  const side = { x: up.y * n.z - up.z * n.y, y: up.z * n.x - up.x * n.z, z: up.x * n.y - up.y * n.x };
  const top = { x: n.y * side.z - n.z * side.y, y: n.z * side.x - n.x * side.z, z: n.x * side.y - n.y * side.x };
  ship.q = qAxes(n, side, top);
  return ship;
}

function qAxes(x: Vec3, y: Vec3, z: Vec3): [number, number, number, number] {
  // Same as quat.ts qFromAxes, inlined to keep the test's imports plain.
  const tr = x.x + y.y + z.z;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    return [(y.z - z.y) * s, (z.x - x.z) * s, (x.y - y.x) * s, 0.25 / s];
  }
  if (x.x > y.y && x.x > z.z) {
    const s = 2 * Math.sqrt(1 + x.x - y.y - z.z);
    return [0.25 * s, (y.x + x.y) / s, (z.x + x.z) / s, (y.z - z.y) / s];
  }
  if (y.y > z.z) {
    const s = 2 * Math.sqrt(1 + y.y - x.x - z.z);
    return [(y.x + x.y) / s, 0.25 * s, (z.y + y.z) / s, (z.x - x.z) / s];
  }
  const s = 2 * Math.sqrt(1 + z.z - x.x - y.y);
  return [(z.x + x.z) / s, (z.y + y.z) / s, 0.25 * s, (x.y - y.x) / s];
}

/** Fly a pilot in one-minute calls (as the game's frames would, coarsely), watching the touchdown and the lowest point. */
function fly(p: SurfacePilot, tMax: number) {
  const ship = p.ship;
  const t0 = ship.t;
  let lowest = Infinity;
  const phases: string[] = [];
  const dv0 = ship.dvSpent;
  while (!p.done && ship.t - t0 < tMax) {
    // Short calls near the ground, so the clearance is sampled finely.
    const gc = ship.groundClearance(GROUND);
    p.flyTo(ship.t + (gc < 3000 ? 1 : 60));
    if (!ship.landed && !ship.crashed) lowest = Math.min(lowest, ship.groundClearance(GROUND));
    if (phases[phases.length - 1] !== p.phase) phases.push(p.phase);
  }
  return { time: ship.t - t0, dv: ship.dvSpent - dv0, lowest, phases };
}

describe('the landing autopilot flies the real Ship', () => {
  it('from a 50 km equatorial orbit down to a free pad at Midbay, and back up to orbit', () => {
    const ship = packetInOrbit(50e3, -2.2);
    const pad = choosePad(MIDBAY, ship, moon)!;
    expect(pad).not.toBeNull();
    expect(PARKED.midbay[pad.id]).toBeUndefined();
    expect(freePads(MIDBAY).length).toBeGreaterThanOrEqual(2);
    const p = SurfacePilot.land(ship, moon, { kind: 'pad', site: 'midbay', pad: pad.id });
    expect(p.phase).toBe('deorbit');
    const d = fly(p, 6 * 3600);
    const td = ship.touchdown!;
    console.log('Ship descent:', JSON.stringify({
      pad: pad.id, kind: td.kind, down: td.down.toFixed(2), side: td.side.toFixed(2), tiltDeg: (td.tilt * 180 / Math.PI).toFixed(2), rateDegS: (td.rate * 180 / Math.PI).toFixed(2), reason: td.reason,
      minutes: (d.time / 60).toFixed(1), dv: d.dv.toFixed(0), lowestM: d.lowest.toFixed(0), phases: d.phases.join(','), hull: ship.hull,
    }));
    expect(p.failed).toBe('');
    expect(ship.crashed).toBe(false);
    expect(ship.landed).not.toBeNull();
    expect(td.kind).toBe('pad');
    expect(td.pad?.id).toBe(pad.id);
    expect(td.down).toBeLessThanOrEqual(TOUCHDOWN.down);
    expect(td.side).toBeLessThanOrEqual(TOUCHDOWN.side);
    expect(td.tilt).toBeLessThanOrEqual(TOUCHDOWN.tilt);
    expect(td.rate).toBeLessThanOrEqual(TOUCHDOWN.rate);
    expect(ship.hull).toBe(1);
    expect(d.lowest).toBeGreaterThan(-0.5);
    expect(d.dv).toBeLessThan(2300);
    expect(ship.controls.main).toBe(0);
    expect(ship.gear).toBe(true);
    const L = ship.landed!;
    expect(padAt(L.lat, L.lon, 'moon', PACKET_GEAR.span)?.pad.id).toBe(pad.id);

    // Stands there, carried by the Moon, at any time warp.
    ship.advance(ship.t + 6 * 3600);
    expect(ship.landed).not.toBeNull();
    const up = { x: ship.r.x / len(ship.r), y: ship.r.y / len(ship.r), z: ship.r.z / len(ship.r) };
    expect(dot(noseOf(ship.q), up)).toBeGreaterThan(0.9999);
    // A snapshot keeps her there.
    const snap = JSON.parse(JSON.stringify(ship.snapshot()));
    const copy = new Ship(moon, ship.el, ship.t);
    copy.restore(snap, (id) => sys.get(id));
    expect(copy.landed).toEqual(ship.landed);
    expect(len({ x: copy.r.x - ship.r.x, y: copy.r.y - ship.r.y, z: copy.r.z - ship.r.z })).toBeLessThan(1e-6);

    // Back up.
    const up0 = ship.t;
    const a = SurfacePilot.ascend(ship, moon);
    expect(ship.landed).toBeNull();
    const u = fly(a, 3 * 3600);
    const el = ship.el;
    console.log('Ship ascent:', JSON.stringify({
      minutes: ((ship.t - up0) / 60).toFixed(1), dv: u.dv.toFixed(0), periKm: ((periapsis(el) - R) / 1e3).toFixed(1),
      apoKm: ((apoapsis(el) - R) / 1e3).toFixed(1), phases: u.phases.join(','),
    }));
    expect(a.failed).toBe('');
    expect(a.done).toBe(true);
    expect(ship.free).toBe(false); // on rails again
    expect(periapsis(el) - R).toBeGreaterThan(MOON_TERRAIN.max + 25e3);
    expect(apoapsis(el) - R).toBeLessThan(56e3);
    expect(u.dv).toBeLessThan(2000);
    expect(ship.gear).toBe(false);
  }, 120000);

  it('from an inclined orbit: a plane change to the equator first, then down on a pad', () => {
    const ship = packetInOrbit(50e3, 1.0, 12 * Math.PI / 180, T0 + 4e6);
    const pad = choosePad(MIDBAY, ship, moon)!;
    const p = SurfacePilot.land(ship, moon, { kind: 'pad', site: 'midbay', pad: pad.id });
    expect(p.phase).toBe('align');
    // The plane change is flown on rails as a planned burn.
    const d = fly(p, 10 * 3600);
    console.log('Ship descent after plane change:', JSON.stringify({ kind: ship.touchdown?.kind, down: ship.touchdown?.down.toFixed(2), side: ship.touchdown?.side.toFixed(2), hours: (d.time / 3600).toFixed(2), dv: d.dv.toFixed(0), phases: d.phases.join(',') }));
    expect(d.phases[0]).toBe('align');
    expect(ship.touchdown?.kind).toBe('pad');
    expect(d.dv).toBeLessThan(2300 + 2 * 1650 * Math.sin(6.5 * Math.PI / 180));
  }, 120000);

  it('"land here" from orbit comes down on open ground on the ground track', () => {
    const ship = packetInOrbit(50e3, 2.5, 0, T0 + 9e6);
    const target = landHereTarget(ship, moon);
    const p = SurfacePilot.land(ship, moon, target);
    fly(p, 6 * 3600);
    expect(ship.touchdown?.kind).toBe('ground');
    const L = ship.landed!;
    expect(Math.hypot(L.lat - (target as { lat: number }).lat, L.lon - (target as { lon: number }).lon) * Math.PI / 180 * R).toBeLessThan(30);
  }, 120000);

  it('picks up again from a save made in the middle of the braking burn', () => {
    const ship = packetInOrbit(50e3, -1.2, 0, T0 + 2e6);
    const p = SurfacePilot.land(ship, moon, { kind: 'pad', site: 'midbay', pad: '2' });
    while (p.phase !== 'braking' && ship.t < T0 + 2e6 + 6 * 3600) p.flyTo(ship.t + 10);
    p.flyTo(ship.t + 60);
    expect(p.phase).toBe('braking');
    const saved = JSON.parse(JSON.stringify({ ship: ship.snapshot(), pilot: p.snapshot() }));
    const copy = new Ship(moon, ship.el, ship.t);
    copy.groundOf = ship.groundOf;
    copy.obstacle = parkedAt;
    copy.restore(saved.ship, (id) => sys.get(id));
    const q = SurfacePilot.restore(copy, moon, saved.pilot);
    fly(q, 3600);
    expect(copy.touchdown?.kind).toBe('pad');
    expect(copy.touchdown?.pad?.id).toBe('2');
  }, 120000);

  it('refuses what it cannot do, with a reason', () => {
    const high = packetInOrbit(900e3, 0);
    expect(() => SurfacePilot.land(high, moon, { kind: 'pad', site: 'midbay', pad: '1' })).toThrow(/low, round orbit/);
    const ship = packetInOrbit(50e3, 0);
    expect(() => SurfacePilot.land(ship, moon, { kind: 'pad', site: 'midbay', pad: '9' })).toThrow(/No pad/);
    // A point far off an equatorial ground track.
    expect(() => SurfacePilot.land(ship, moon, { kind: 'point', lat: 30, lon: 10 })).toThrow(/off the ground track/);
  });
});

describe('the Ship over real ground, by hand', () => {
  /** Standing still `height` m (feet) over the middle of Midbay's pad 1, upright, legs down, in free flight. */
  function hovering(height: number) {
    const t = T0;
    const pad = aimAtPad(MIDBAY, MIDBAY.pads[0]);
    const fr = pointFrame(moon, pad.lat, pad.lon, pad.groundRadius, t);
    const r = vec3(fr.origin.x + fr.up.x * (height + PACKET_GEAR.foot), fr.origin.y + fr.up.y * (height + PACKET_GEAR.foot), fr.origin.z + fr.up.z * (height + PACKET_GEAR.foot));
    const ship = new Ship(moon, elementsFromState(r, fr.vel, MU, t), t);
    ship.groundOf = (b: Body) => (b === moon ? GROUND : null);
    ship.place(moon, r, fr.vel, t);
    ship.q = qAxes(fr.up, fr.east, fr.north);
    ship.gear = true;
    ship.setFree(true);
    return { ship, fr };
  }

  it('the landing autopilot, started low over a pad, refuses a hover her tanks cannot make (any world: surface.ts hoverNeed)', () => {
    const full = hovering(2000).ship;
    expect(() => SurfacePilot.land(full, moon, { kind: 'pad', site: 'midbay', pad: MIDBAY.pads[0].id })).not.toThrow();
    const dry = hovering(2000).ship;
    dry.dvSpent = dry.dvCapacity - 50;
    expect(() => SurfacePilot.land(dry, moon, { kind: 'pad', site: 'midbay', pad: MIDBAY.pads[0].id })).toThrow(/too far to hover there on what is left in her tanks/);
  });

  it('is not wrecked by the mean radius: Midbay lies 680 m below it, and she may hover there', () => {
    const { ship } = hovering(300);
    expect(len(ship.r)).toBeLessThan(R); // below the mean radius
    const g = MU / len(ship.r) ** 2;
    ship.controls.main = g / ship.accel; // hover
    const dv0 = ship.dvSpent;
    ship.advance(ship.t + 20);
    expect(ship.crashed).toBe(false);
    expect(ship.landed).toBeNull();
    expect(ship.dvSpent - dv0).toBeCloseTo(g * 20, 0); // the main drive spends its delta-v
    // Leaving free flight is refused on a path into the Moon: rails would only see the mean radius.
    ship.setFree(false);
    expect(ship.free).toBe(true);
  });

  it('drive cut low over the pad: a gentle drop lands her, a long fall wrecks her', () => {
    const a = hovering(1).ship; // 1 m: lands at about 1.8 m/s
    a.advance(a.t + 5);
    expect(a.landed).not.toBeNull();
    expect(a.touchdown?.kind).toBe('pad');
    const b = hovering(30).ship; // 30 m in lunar gravity: about 9.9 m/s
    b.advance(b.t + 10);
    expect(b.crashed).toBe(true);
    expect(b.touchdown?.kind).toBe('crash');
    const c = hovering(1).ship;
    c.gear = false; // legs stowed: on the drive bell
    c.advance(c.t + 5);
    expect(c.touchdown?.kind).toBe('hard');
    expect(c.hull).toBeLessThanOrEqual(0.5);
  });

  it('lifts off when the throttle passes her weight, and not before', () => {
    const { ship } = hovering(0.5);
    ship.advance(ship.t + 5);
    expect(ship.landed).not.toBeNull();
    const g = MU / len(ship.r) ** 2;
    ship.controls.main = 0.9 * g / ship.accel;
    ship.advance(ship.t + 10);
    expect(ship.landed).not.toBeNull();
    // Short of hands (sim/fleet.ts crewShort): her drive will not lift her, whatever the throttle.
    ship.shortHanded = 'too few hands';
    ship.controls.main = 2 * g / ship.accel;
    ship.advance(ship.t + 10);
    expect(ship.landed).not.toBeNull();
    ship.shortHanded = null;
    ship.advance(ship.t + 10);
    expect(ship.landed).toBeNull();
    expect(ship.groundClearance(GROUND)).toBeGreaterThan(50);
  });

  it('a parked shuttle is solid', () => {
    const pad4 = MIDBAY.pads.find((p) => p.id === '4')!;
    const { lat, lon } = { lat: MIDBAY.lat + (pad4.north / MIDBAY.groundRadius) * 180 / Math.PI, lon: MIDBAY.lon + (pad4.east / MIDBAY.groundRadius) * 180 / Math.PI };
    expect(parkedAt('moon', lat, lon)).toMatch(/shuttle/);
    expect(parkedAt('moon', MIDBAY.lat, MIDBAY.lon)).toBeNull();
  });
});

describe('pads taken by her own fleet (owner, 2026-12-13: the autopilot kept landing on an occupied pad on Mars)', () => {
  it('a pad with one of her ships on it is not free, and is never chosen', () => {
    const sys = new System(SOL), moon = sys.get('moon');
    const free = freePads(MIDBAY);
    const first = free[0];
    PAD_USE.others = (site, pad) => (site.id === MIDBAY.id && pad.id === first.id ? 'Pinnace 1' : null);
    try {
      expect(padTaken(MIDBAY, first)).toBe('Pinnace 1');
      expect(freePads(MIDBAY).map((p) => p.id)).not.toContain(first.id);
      const R = moon.def.radius + 50e3, v = Math.sqrt(moon.def.mu / R);
      const ship = new Ship(moon, elementsFromState(vec3(R, 0, 0), vec3(0, v, 0), moon.def.mu, 0), 0);
      expect(choosePad(MIDBAY, ship, moon)?.id).not.toBe(first.id);
    } finally {
      PAD_USE.others = () => null;
    }
  });
});
