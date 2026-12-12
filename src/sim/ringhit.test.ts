// Ring collisions and ring pieces taken out of the field (docs/rings.md R3):
// sim/ringhit.ts and sim/ringpieces.ts.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { elementsFromState, stateAt, vec3, type Vec3 } from './kepler';
import { ringsFromFile, type RingFile } from './rings';
import { SOL } from './sol';
import { RingField, pieceId, ringBasis } from './ringfield';
import { HULLS, HIT_MIN, RingHitter, speedInLayer } from './ringhit';
import { CAPTURE_MIN, RingRecord, parsePieceKey, pieceBodyDef, pieceById } from './ringpieces';
import { ORE_OF, rockOf } from './mining';
import { PACKET_DRY_MASS } from './trade';
import type { Quat } from './quat';

const R = ringsFromFile(JSON.parse(readFileSync('public/data/rings_saturn.json', 'utf8')) as RingFile);
const sat = SOL.find((b) => b.id === 'saturn')!;
const B = ringBasis(sat);
const T0 = 1e9;
/** The Packet with half tanks: 2,700 t. */
const PACKET_KG = (PACKET_DRY_MASS + 900) * 1000;

const toSys = (a: Vec3) => vec3(a.x * B.x.x + a.y * B.y.x + a.z * B.z.x, a.x * B.x.y + a.y * B.y.y + a.z * B.z.y, a.x * B.x.z + a.y * B.y.z + a.z * B.z.z);
/** Her nose (ship x) along the ring's pole. */
const noseUp: Quat = (() => {
  const z = B.z, ax = vec3(0, -z.z, z.y), n = Math.hypot(ax.x, ax.y, ax.z), h = Math.acos(z.x) / 2;
  return [(ax.x / n) * Math.sin(h), (ax.y / n) * Math.sin(h), (ax.z / n) * Math.sin(h), Math.cos(h)];
})();
/** An orbit through the ring at radius rho, longitude lam, height z0 (ring axes), with the local flow plus vz up and dvr outwards. */
function orbitAt(rho: number, lam: number, z0: number, vz: number, dvAlong = 0) {
  const c = Math.cos(lam), s = Math.sin(lam), vc = Math.sqrt(sat.mu / rho) + dvAlong;
  return elementsFromState(toSys(vec3(rho * c, rho * s, z0)), toSys(vec3(-vc * s, vc * c, vz)), sat.mu, T0);
}
const rails = (el: ReturnType<typeof orbitAt>) => (t: number, r: Vec3, v: Vec3) => void stateAt(el, sat.mu, t, r, v);

/** Crossings of the A ring nose first at vz, at n places: damage each. */
function crossings(vz: number, n: number, km = 130000) {
  const F = new RingField(R, sat.mu);
  const H = new RingHitter(F, sat);
  return Array.from({ length: n }, (_, j) => {
    H.reset();
    const el = orbitAt(km * 1e3 + j * 997, j * 0.3, -200, vz);
    return H.sweep(rails(el), noseUp, T0, T0 + 400 / vz, PACKET_KG, HULLS.packet);
  });
}

describe('ship and ring', () => {
  it('a ship matched with the A ring sits in it for a week of warp unharmed and untouched (and costs nothing)', () => {
    const F = new RingField(R, sat.mu);
    const H = new RingHitter(F, sat);
    const el = orbitAt(130000e3, 1, 30, 0);
    const c0 = performance.now();
    for (let t = T0; t < T0 + 7 * 86400; t += 1000) {
      const s = H.sweep(rails(el), noseUp, t, t + 1000, PACKET_KG, HULLS.packet);
      expect(s.energy).toBe(0);
      expect(Math.hypot(s.dv.x, s.dv.y, s.dv.z)).toBe(0);
      expect(s.hits.length).toBe(0);
    }
    expect(performance.now() - c0).toBeLessThan(2000);
    // Not even moving against it: nothing for the warp limit either.
    const r = vec3(), v = vec3();
    stateAt(el, sat.mu, T0 + 3e5, r, v);
    expect(speedInLayer(H, r, v, 57)).toBe(0);
  });

  it('crossing the A ring nose first: harmless at 1 m/s, a few per cent at 5 m/s, wrecked at 50 m/s', () => {
    const at1 = crossings(1, 12), at5 = crossings(5, 60), at50 = crossings(50, 60);
    // (A ship crossing at 1 m/s meets the ice at that and a hair more, as her orbit bends: nothing to speak of.)
    expect(Math.max(...at1.map((s) => s.damage))).toBeLessThan(1e-4);
    const mean5 = at5.reduce((a, s) => a + s.damage, 0) / at5.length;
    expect(mean5).toBeGreaterThan(0.015);
    expect(mean5).toBeLessThan(0.05);
    // At 50 m/s the energy is 100 times as much: on average more than the whole hull. The big pieces
    // carry most of the mass and come one at a time, so a crossing that misses them all comes through, badly hurt.
    const mean50 = at50.reduce((a, s) => a + s.damage, 0) / at50.length;
    expect(mean50).toBeGreaterThan(1);
    expect(at50.filter((s) => s.damage >= 1).length).toBeGreaterThan(at50.length * 0.4);
    expect(Math.min(...at50.map((s) => s.damage))).toBeGreaterThan(0.05);
    // She is slowed against the flow, never sped up: her dv is against her motion through the ring.
    for (const s of at5) {
      const up = s.dv.x * B.z.x + s.dv.y * B.z.y + s.dv.z * B.z.z;
      expect(up).toBeLessThanOrEqual(1e-9);
    }
  });

  it('crossing at 5 km/s wrecks her every time; crossing the Encke Gap at 1 km/s is harmless', () => {
    for (const s of crossings(5000, 8)) expect(s.damage).toBeGreaterThanOrEqual(1);
    const F = new RingField(R, sat.mu);
    const H = new RingHitter(F, sat);
    const km = 133589;
    expect(F.tau(km * 1e3)).toBeLessThan(0.01); // a little dust in the gap's middle
    for (let j = 0; j < 5; j++) {
      const el = orbitAt(km * 1e3 + j * 1000, j, -500, 1000);
      expect(H.sweep(rails(el), noseUp, T0, T0 + 1, PACKET_KG, HULLS.packet).damage).toBeLessThan(0.01);
    }
  });

  it('gives the same damage and the same pieces hit at any step (x1 or x10,000)', () => {
    const run = (steps: number) => {
      const F = new RingField(R, sat.mu);
      const H = new RingHitter(F, sat);
      const el = orbitAt(129500e3, 2.2, -200, 5);
      let energy = 0;
      const hits: string[] = [];
      for (let i = 0; i < steps; i++) {
        const s = H.sweep(rails(el), noseUp, T0 + (80 * i) / steps, T0 + (80 * (i + 1)) / steps, PACKET_KG, HULLS.packet);
        energy += s.energy;
        hits.push(...s.hits.map((h) => h.id));
      }
      return { energy, hits: hits.sort() };
    };
    const one = run(1), many = run(4000);
    expect(one.energy).toBeGreaterThan(0);
    expect(Math.abs(many.energy / one.energy - 1)).toBeLessThan(0.01);
    expect(many.hits).toEqual(one.hits);
  });

  it('knocks out the pieces it hits for good: the field leaves them out, after a save and a load too', () => {
    const at5 = crossings(5, 4);
    const knocked = at5.flatMap((s) => s.knocked);
    expect(knocked.length).toBeGreaterThan(0);
    const F = new RingField(R, sat.mu);
    const rec = new RingRecord(F);
    for (const id of knocked) rec.add(id, 'knocked', T0);
    const inField = (G: RingField, id: string) => {
      const q = parsePieceKey(id)!;
      return G.cell(q.k, q.L, q.row).some((pc) => pc.slot === q.slot);
    };
    for (const id of knocked) expect(inField(F, id)).toBe(false);
    const saved = JSON.parse(JSON.stringify(rec.save()));
    const G = new RingField(R, sat.mu);
    for (const id of knocked) expect(inField(G, id)).toBe(true);
    new RingRecord(G).load(saved);
    for (const id of knocked) expect(inField(G, id)).toBe(false);
    // And a sweep over the same path no longer meets them.
    const H = new RingHitter(G, sat);
    const again = H.sweep(rails(orbitAt(130000e3, 0, -200, 5)), noseUp, T0, T0 + 80, PACKET_KG, HULLS.packet);
    for (const h of again.hits) expect(knocked).not.toContain(h.id);
  });
});

describe('taking a piece', () => {
  it('makes a piece a body on the very orbit the field gives it, of water ice', () => {
    const F = new RingField(R, sat.mu);
    const p = vec3(130000e3 * Math.cos(0.7), 130000e3 * Math.sin(0.7), 0);
    const big = F.piecesNear(T0, p, 400, CAPTURE_MIN, 5);
    expect(big.length).toBeGreaterThan(0);
    const pc = big[0].piece;
    expect(pc.s).toBeGreaterThanOrEqual(CAPTURE_MIN);
    expect(pieceById(F, pieceId(pc))).toEqual(pc);
    const def = pieceBodyDef(F, sat, pc, T0);
    expect(def.id).toBe(pieceId(pc));
    expect(rockOf(def)).toBe('I');
    expect(ORE_OF.I).toBe('water');
    expect(def.radius).toBe(pc.s);
    // A day on: the body's Kepler orbit and the field's piece are within a few centimetres.
    for (const dt of [0, 3600, 86400]) {
      const a = vec3(), b = vec3();
      stateAt(def.elements!, sat.mu, T0 + dt, a);
      const q = F.position(pc, T0 + dt);
      const w = toSys(q);
      b.x = w.x; b.y = w.y; b.z = w.z;
      expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(0.05);
    }
    // Taken, it is out of the field (and the record says so), but still found by its id.
    const rec = new RingRecord(F);
    rec.add(def.id, 'taken', T0);
    expect(F.piecesNear(T0, p, 400, CAPTURE_MIN).some((x) => pieceId(x.piece) === def.id)).toBe(false);
    expect(pieceById(F, def.id)).toEqual(pc);
    expect(rec.taken()).toEqual([def.id]);
    // Knocking it later does not undo the taking.
    rec.add(def.id, 'knocked', T0 + 1);
    expect(rec.taken()).toEqual([def.id]);
    expect(HIT_MIN).toBeCloseTo(0.32, 9);
  });
});


describe('clamping on to a taken piece and pushing it out of the ring', () => {
  it('the grapple pilot clamps nose first at its pole; a push moves it off its ring orbit', async () => {
    const { System } = await import('./system');
    const { Ship } = await import('./ship');
    const { SurfacePilot } = await import('./surfacepilot');
    const { generatedGround } = await import('./landings');
    const { GRAPPLE, applyPairLoad, clampRefusal, polePoint, pushRule, rockMass } = await import('./grapple');
    const { bodyFrame, fixedDir, fromFixedAxes } = await import('./surface');
    const sys = new System(SOL);
    sys.update(T0);
    const F = new RingField(R, sat.mu);
    const rec = new RingRecord(F);
    // The biggest piece within 400 m of a spot in the A ring.
    const spot = vec3(129800e3 * Math.cos(1.1), 129800e3 * Math.sin(1.1), 0);
    const pc = F.piecesNear(T0, spot, 400, 2).sort((a, b) => b.piece.s - a.piece.s)[0].piece;
    const [body] = sys.add([pieceBodyDef(F, sys.get('saturn').def, pc, T0)]);
    sys.update(T0);
    rec.add(body.def.id, 'taken', T0);
    expect(clampRefusal(body)).toBeNull();
    // A Packet 1.5 km off it, over its north, all but at rest against it.
    const f = bodyFrame(body, T0);
    const u = fromFixedAxes(f, fixedDir(60, 0));
    const r = vec3(u.x * 1500, u.y * 1500, u.z * 1500);
    const side = vec3(-u.y, u.x, 0), sn = Math.hypot(side.x, side.y, side.z);
    const ship = new Ship(body, elementsFromState(r, vec3((side.x / sn) * 0.01, (side.y / sn) * 0.01, (side.z / sn) * 0.01), body.def.mu, T0), T0);
    const g = generatedGround(body.def)!;
    ship.groundOf = (b) => (b === body ? g : null);
    ship.grapple = GRAPPLE;
    const at = polePoint(body, g, 1);
    const p = SurfacePilot.clamp(ship, body, { lat: at.lat, lon: at.lon }, 'axis');
    const end = ship.t + 24 * 3600;
    while (!p.done && !ship.crashed && ship.t < end) p.flyTo(ship.t + 120);
    expect(p.failed).toBe('');
    expect(ship.landed?.clamped).toBe(true);
    applyPairLoad(ship, GRAPPLE.mass, rockMass(body));
    const rep = pushRule(body, ship.landed!, ship.t);
    expect(rep.ok).toBe(true);
    // Push 2 m/s along her axis (out of the ring plane: the pole), and see the piece leave its ring orbit.
    const t1 = ship.t + 60;
    ship.nodes = [{ t: t1, prograde: 0, normal: 0, radial: 0, inertial: vec3(rep.axis.x * 2, rep.axis.y * 2, rep.axis.z * 2), push: true }];
    ship.armed = true;
    for (let t = ship.t; t < t1 + 200; t += 20) ship.advance(t + 20);
    expect(ship.burn).toBeNull();
    expect(body.def.elements0).toBeDefined();
    const a = vec3(), b = vec3(), va = vec3(), vb = vec3();
    stateAt(body.def.elements0!, sat.mu, t1 + 200, a, va);
    stateAt(body.def.elements!, sat.mu, t1 + 200, b, vb);
    // (Just after the push: later the orbits' difference swings as the vertical kick turns into an oscillation.)
    expect(Math.hypot(vb.x - va.x, vb.y - va.y, vb.z - va.z)).toBeGreaterThan(1.98);
    expect(Math.hypot(vb.x - va.x, vb.y - va.y, vb.z - va.z)).toBeLessThan(2.02);
    // And it is out of the field: the field shows a gap where it was.
    expect(F.piecesNear(T0, spot, 400, 2).some((x) => pieceId(x.piece) === body.def.id)).toBe(false);
  }, 60000);
});
