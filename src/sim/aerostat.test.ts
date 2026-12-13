// Floating stations (docs/giants.md G5, Venus first): buoyancy and the level,
// the drift with the wind, the Lighter from Venus orbit down to the deck and
// back up, who may come, the market, and a save made on the deck.
import { describe, expect, it } from 'vitest';
import { elementsFromState, periapsis, vec3, type Vec3 } from './kepler';
import { qFromAxes } from './quat';
import { Ship } from './ship';
import { SOL, SOL_FLOATS } from './sol';
import { System, type Body } from './system';
import { SHIP_CLASSES, applyClassLoad, fitClass, type ShipClass } from './shipclass';
import { SurfacePilot, choosePad } from './surfacepilot';
import { descentFor } from './landings';
import {
  BOB, TORCH_ON_DECK, baseOf, keepOutClearance, toStation, bob, buoyancy, deckBody, deckGround, deckOf, deckRefusal, deckToBodyLon, floatLatLon, floatLevel, floatsIn, liftGasFor, restoring,
} from './aerostat';
import { airOf, zonalWind } from './aero';
import { TOUCHDOWN, bodyFrame, inertialToFixed, latLon, pointFrame, rangeBearing } from './surface';
import { addSites, createEconomy, fuelQuote, marketView, type StationSite } from './trade';

const T0 = 4.2e8;
/** The deck she stands on, if any. */
const onDeck = (s: Ship): string | undefined => s.landed?.deck;
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

function setup() {
  const sys = new System(SOL);
  sys.update(T0);
  const venus = sys.get('venus');
  const f = floatsIn(SOL, SOL_FLOATS)[0];
  const deck = deckBody(venus, f);
  const ground = deckGround(f, venus.def.radius);
  return { sys, venus, f, deck, ground };
}

/** Hooks main.ts gives every ship: Venus's ground is the deck, in its frame. */
function hook(ship: Ship, venus: Body, deck: Body, ground: ReturnType<typeof deckGround>): void {
  ship.frameOf = (b) => (b === venus ? deck : b);
  ship.groundOf = (b) => (deckOf(b) ? ground : null);
}

/** A ship of class `cls` round Venus in the deck's landing orbit, `ahead` rad along it from over the deck. */
function inOrbit(cls: ShipClass = SHIP_CLASSES.lighter, ahead = -1.0) {
  const s = setup();
  const { venus, f, deck } = s;
  const site = f.site;
  const h = descentFor(deck, site.groundRadius, cls.accel).orbit;
  const up = pointFrame(deck, site.lat, site.lon, 0, T0).up, z = bodyFrame(deck, T0).z;
  const e = cross(z, up), em = len(e);
  e.x /= em; e.y /= em; e.z /= em;
  const ro = venus.def.radius + h, vc = Math.sqrt(venus.def.mu / ro);
  const c = Math.cos(ahead), sn = Math.sin(ahead);
  const r = vec3((up.x * c + e.x * sn) * ro, (up.y * c + e.y * sn) * ro, (up.z * c + e.z * sn) * ro);
  const v = vec3((-up.x * sn + e.x * c) * vc, (-up.y * sn + e.y * c) * vc, (-up.z * sn + e.z * c) * vc);
  const ship = new Ship(venus, elementsFromState(r, v, venus.def.mu, T0), T0);
  fitClass(ship, cls);
  const n = vec3(v.x / vc, v.y / vc, v.z / vc), ru = vec3(r.x / ro, r.y / ro, r.z / ro), side = cross(ru, n);
  ship.q = qFromAxes(n, side, cross(n, side));
  hook(ship, venus, deck, s.ground);
  return { ...s, ship, orbit: h };
}

/** Fly a pilot in frames of `frame` seconds until it finishes; the least clearance her origin kept from the station's keep-out volume, m (sampled every frame, and at 0.5 s within 5 km of it). */
function fly(p: SurfacePilot, frame: number, tMax: number): number {
  const t0 = p.ship.t, ship = p.ship;
  const f = deckOf(ship.frameOf(ship.parent));
  let least = Infinity;
  const look = () => {
    if (!f) return Infinity;
    const q = toStation(ship.frameOf(ship.parent), f, ship.r, ship.t);
    const c = keepOutClearance(f, q);
    least = Math.min(least, c);
    return c;
  };
  while (!p.done && ship.t - t0 < tMax) {
    const near = look() < 5000;
    p.flyTo(ship.t + (near ? Math.min(frame, 0.5) : frame));
  }
  look();
  return least;
}

/** From the landing orbit onto the deck, laden with 20 t. */
function landOnDeck(frame = 1) {
  const s = inOrbit();
  const { ship, f, deck } = s;
  applyClassLoad(ship, SHIP_CLASSES.lighter, 20);
  const dv0 = ship.dvLeft;
  const pad = choosePad(f.site, ship, deck)!;
  const p = SurfacePilot.land(ship, deck, { kind: 'pad', site: f.site.id, pad: pad.id });
  const clear = fly(p, frame, 6 * 3600);
  const L = ship.landed;
  const off = L ? rangeBearing(L.lat, L.lon, p.aim!.lat, p.aim!.lon, f.site.groundRadius).range : Infinity;
  return { ...s, p, off, dvUsed: dv0 - ship.dvLeft, clear };
}

describe('a floating station: buoyancy and level', () => {
  const { f, venus } = setup();
  const air = airOf(venus.def)!;

  it('floats Leeway Float in Venus\'s cloud deck, at shirtsleeve pressure and temperature, on breathable air', () => {
    console.log(`Leeway Float: ${(f.mass / 1e6).toFixed(0)} kt, ${f.count} envelopes of ${2 * f.envelope} m, level ${(f.level / 1e3).toFixed(2)} km (deck ${(f.deckHeight / 1e3).toFixed(2)}), ${(f.pressure / 1e5).toFixed(3)} bar, ${f.temperature.toFixed(0)} K, lift ${f.lift.toFixed(3)} kg/m^3, margin ${(f.margin / 1e6).toFixed(0)} kt (${(100 * f.marginShare).toFixed(0)} %), bob ${((2 * Math.PI) / f.omega).toFixed(0)} s, wind ${f.wind.toFixed(1)} m/s, round Venus in ${(f.period / 86400).toFixed(2)} days; one envelope lost: level ${(f.levelOneLost / 1e3).toFixed(2)} km, margin ${(f.marginOneLost / 1e6).toFixed(0)} kt; open column ${f.gate.toFixed(0)} m; pendulum ${f.swayPeriod.toFixed(0)} s`);
    expect(f.gas).toBe('breathable');
    expect(f.level / 1e3).toBeGreaterThan(53);
    expect(f.level / 1e3).toBeLessThan(55.5);
    expect(f.pressure / 1e5).toBeGreaterThan(0.45);
    expect(f.pressure / 1e5).toBeLessThan(1);
    expect(f.temperature).toBeGreaterThan(295);
    expect(f.temperature).toBeLessThan(335);
    expect(f.count).toBeGreaterThanOrEqual(4);
    expect(2 * f.envelope).toBeGreaterThan(200);
    expect(2 * f.envelope).toBeLessThan(800);
    expect(f.margin).toBeGreaterThan(0);
    // Losing any one envelope does not drop her: she settles lower, still above 1 bar, with lift to spare.
    expect(Number.isFinite(f.levelOneLost)).toBe(true);
    expect(f.levelOneLost).toBeLessThan(f.level);
    expect(f.marginOneLost).toBeGreaterThan(0);
    expect(f.pressure / 1e5).toBeLessThan(1);
    // The deck hangs 300-500 m below the envelopes, and the column of sky over it is clear of the keep-out volume.
    const below = -f.shape.deck.z - f.envelope;
    expect(below).toBeGreaterThanOrEqual(300);
    expect(below).toBeLessThanOrEqual(500);
    for (let z = f.shape.deck.z; z < f.shape.deck.z + 3000; z += 10) {
      for (const [x, y] of [[0, 0], [f.deckRadius * 0.7, 0], [-f.deckRadius * 0.7, 0], [0, f.deckRadius * 0.7], [0, -f.deckRadius * 0.7]]) {
        expect(keepOutClearance(f, vec3(x, y, z)), `${x} ${y} ${z}`).toBeGreaterThan(0);
      }
    }
    // ...and the envelopes and tethers themselves are inside it.
    for (const e of f.shape.envelopes) expect(keepOutClearance(f, e)).toBeLessThan(0);
    expect(keepOutClearance(f, f.shape.tethers[0][0])).toBeLessThan(0);
  });

  it('holds lift equal to weight at its level within 1 %, and its level within 1 % under load', () => {
    const g = venus.def.mu / (venus.def.radius + f.level) ** 2;
    expect(Math.abs(buoyancy(air, f.level, f.volume) / (f.mass * g) - 1)).toBeLessThan(0.01);
    // Restoring: lift short of weight above the level, over it below.
    expect(restoring(air, f.volume, f.mass, f.level + 500)).toBeLessThan(0);
    expect(restoring(air, f.volume, f.mass, f.level - 500)).toBeGreaterThan(0);
    // A laden Lighter (256 t) on her deck moves the level by far less than 1 %.
    const laden = floatLevel(air, f.volume, f.mass + 256e3);
    expect(Math.abs(laden - f.level) / f.level).toBeLessThan(0.01);
    // A gust kicks her 1 km off her level (2 %): within 1 % again inside two bob periods, at any step size.
    const P = (2 * Math.PI) / f.omega;
    const after = bob(1000, 0, 2 * P, f.omega);
    expect(Math.abs(after.x) / f.level).toBeLessThan(0.01);
    let x = 1000, v = 0;
    for (let i = 0; i < 200; i++) ({ x, v } = bob(x, v, (2 * P) / 200, f.omega, BOB.zeta));
    expect(Math.abs(x - after.x)).toBeLessThan(1e-6);
  });

  it('chooses its lifting gas from the air, not the world: breathable air in CO2, hydrogen in nitrogen, hot hydrogen in hydrogen', () => {
    expect(liftGasFor(airOf(SOL.find((d) => d.id === 'venus')!)!).gas).toBe('breathable');
    expect(liftGasFor(airOf(SOL.find((d) => d.id === 'titan')!)!).gas).toBe('hydrogen');
    expect(liftGasFor(airOf(SOL.find((d) => d.id === 'saturn')!)!).gas).toBe('hot hydrogen');
  });

  it('has a zonal wind on Venus only (Earth and Titan still turn with the ground), and no NaN anywhere', () => {
    expect(zonalWind(air, 54e3)).toBeGreaterThan(60);
    expect(zonalWind(air, 54e3)).toBeLessThan(80);
    expect(zonalWind(air, 68e3)).toBeGreaterThan(95);
    for (const id of ['earth', 'titan', 'mars']) expect(airOf(SOL.find((d) => d.id === id)!)!.wind).toBeUndefined();
    for (const k of ['level', 'pressure', 'temperature', 'lift', 'margin', 'omega', 'wind', 'drift', 'rate', 'period', 'deckHeight'] as const) expect(Number.isFinite(f[k]), k).toBe(true);
    const g = deckGround(f, venus.def.radius);
    for (const [la, lo] of [[f.site.lat, f.site.lon], [0, 0], [89.9, 179.9], [-90, -180]]) expect(Number.isFinite(g(la, lo))).toBe(true);
  });
});

describe('a floating station: drift with the wind', () => {
  it('drifts round Venus with the wind at its level, the same over hours at any step', () => {
    const { f, venus, deck } = setup();
    const dt = 6 * 3600;
    const lon0 = floatLatLon(f, T0).lon, lon1 = floatLatLon(f, T0 + dt).lon;
    // Westward with Venus's own retrograde turn (positive wind: with the spin), u / r rad/s.
    const expected = (f.drift * dt * 180) / Math.PI;
    expect(Math.abs(((lon1 - lon0 + 540) % 360) - 180 - expected)).toBeLessThan(1e-9);
    expect(Math.abs(f.drift * (venus.def.radius + f.level))).toBeCloseTo(zonalWind(f.air, f.level), 6);
    // The deck frame agrees: the deck's centre, seen in Venus's own frame, moves by the same longitude.
    const where = (t: number) => latLon(inertialToFixed(venus, t, pointFrame(deck, f.site.lat, f.site.lon, f.site.groundRadius, t).origin).r);
    const a = where(T0), b = where(T0 + dt);
    expect(Math.abs(((b.lon - a.lon + 540) % 360) - 180 - expected)).toBeLessThan(1e-6);
    expect(Math.abs(a.lat - b.lat)).toBeLessThan(1e-9);
    expect(Math.abs(deckToBodyLon(f, f.site.lon, T0 + dt) - b.lon)).toBeLessThan(1e-6);
    // A ship standing on the deck rides with it: one 6 h step or 2,160 short ones, the same place.
    const L = landOnDeck().ship;
    const L2 = new Ship(venus, { ...L.el }, L.t);
    L2.restore(L.snapshot(), () => venus);
    hook(L2, venus, deck, deckGround(f, venus.def.radius));
    const t1 = L.t + dt;
    L.advance(t1);
    for (let t = L2.t; t < t1;) { t = Math.min(t1, t + 10); L2.advance(t); }
    expect(len(vec3(L.r.x - L2.r.x, L.r.y - L2.r.y, L.r.z - L2.r.z))).toBeLessThan(0.01);
    const sitePos = pointFrame(deck, f.site.lat, f.site.lon, f.site.groundRadius, t1).origin;
    expect(len(vec3(L.r.x - sitePos.x, L.r.y - sitePos.y, L.r.z - sitePos.z))).toBeLessThan(f.deckRadius + 20);
  }, 60000);
});

describe('the Lighter and the deck', () => {
  for (const frame of [1, 8, 60]) {
    it(`comes down from Venus orbit onto the deck within the touchdown rules (frames of ${frame} s)`, () => {
      const { ship, p, off, dvUsed, f, clear } = landOnDeck(frame);
      const td = ship.touchdown!;
      console.log(`Venus deck, frames ${frame} s: ${off.toFixed(2)} m off the pad, down ${td.down.toFixed(2)} m/s, across ${td.side.toFixed(2)} m/s, peak ${ship.airPeak.g.toFixed(2)} g, peak heating ${(ship.airPeak.heat / 1e3).toFixed(0)} kW/m^2, ${dvUsed.toFixed(0)} m/s used, ablator ${ship.skin.abl.toFixed(1)} kg/m^2 left, kept ${clear.toFixed(0)} m clear of the keep-out volume`);
      // Straight down the open column: never inside the keep-out volume (her origin at least her own radius clear).
      expect(clear).toBeGreaterThan(8);
      expect(p.failed).toBe('');
      expect(ship.crashed).toBe(false);
      expect(td.kind).toBe('pad');
      expect(td.site?.id).toBe(f.site.id);
      expect(td.down).toBeLessThanOrEqual(TOUCHDOWN.down);
      expect(td.side).toBeLessThanOrEqual(TOUCHDOWN.side);
      expect(td.tilt).toBeLessThanOrEqual(TOUCHDOWN.tilt);
      expect(ship.landed?.deck).toBe(f.def.id);
      expect(off).toBeLessThan(30);
      expect(ship.hull).toBe(1);
      expect(ship.airPeak.g).toBeLessThan(4);
      expect(dvUsed).toBeLessThan(1500);
    }, 60000);
  }

  it('climbs from the deck back to orbit, laden and empty, with the delta-v it takes', () => {
    const s = landOnDeck();
    const { ship, venus, deck } = s;
    const air = airOf(venus.def)!;
    for (const load of [20, 0]) {
      if (!ship.landed) {
        const back = SurfacePilot.land(ship, deck, { kind: 'pad', site: s.f.site.id, pad: '1' });
        ship.refuel();
        fly(back, 1, 6 * 3600);
        expect(onDeck(ship)).toBe(s.f.def.id);
      }
      applyClassLoad(ship, SHIP_CLASSES.lighter, load);
      ship.refuel();
      const dv0 = ship.dvLeft;
      const up = SurfacePilot.ascend(ship, deck);
      const clear = fly(up, 1, 4 * 3600);
      const used = dv0 - ship.dvLeft;
      console.log(`Venus deck to orbit, ${load} t aboard: ${used.toFixed(0)} of ${dv0.toFixed(0)} m/s, ${ship.dvLeft.toFixed(0)} left, ${clear.toFixed(0)} m clear of the keep-out volume; ${up.status}`);
      expect(clear).toBeGreaterThan(8);
      expect(up.failed).toBe('');
      expect(ship.crashed).toBe(false);
      expect(periapsis(ship.el) - venus.def.radius).toBeGreaterThan(air.top);
      expect(ship.hull).toBe(1);
      expect(used).toBeGreaterThan(8000);
      expect(used).toBeLessThan(9800);
    }
  }, 120000);

  it('refuses a climb her tanks cannot make, with the reason', () => {
    const { ship, deck } = landOnDeck();
    ship.dvSpent = ship.dvCapacity - 4000;
    expect(() => SurfacePilot.ascend(ship, deck)).toThrow(/Not enough propellant to reach orbit/);
  }, 60000);
});

describe('who may come to the deck', () => {
  it('refuses torch craft and ships not built for thick air, saying to take a lander', () => {
    const { f } = setup();
    for (const cls of [SHIP_CLASSES.packet, SHIP_CLASSES.barque, SHIP_CLASSES.lander]) {
      const { ship, deck } = inOrbit(cls);
      const why = deckRefusal(ship, f);
      expect(why, cls.id).toMatch(/lander/i);
      expect(() => SurfacePilot.land(ship, deck, { kind: 'pad', site: f.site.id, pad: '1' })).toThrow();
    }
    expect(deckRefusal(inOrbit().ship, f)).toBeNull();
  });

  it('a torch drive brought down onto the deck by hand is lost, not landed', () => {
    const { venus, f, deck, ground } = setup();
    const ship = new Ship(venus, { a: 7e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: T0 }, T0);
    fitClass(ship, SHIP_CLASSES.packet);
    hook(ship, venus, deck, ground);
    // Standing just above the deck's middle, sinking at 1 m/s with the deck, upright.
    const fr = pointFrame(deck, f.site.lat, f.site.lon, f.site.groundRadius, T0);
    const r = vec3(fr.origin.x + fr.up.x * (ship.gearNow.foot + 0.5), fr.origin.y + fr.up.y * (ship.gearNow.foot + 0.5), fr.origin.z + fr.up.z * (ship.gearNow.foot + 0.5));
    const wr = cross(fr.w, r);
    ship.place(venus, r, vec3(wr.x - fr.up.x, wr.y - fr.up.y, wr.z - fr.up.z), T0);
    ship.gear = true;
    ship.q = qFromAxes(fr.up, fr.east, fr.north);
    ship.setFree(true);
    ship.advance(T0 + 5);
    expect(ship.crashed).toBe(true);
    expect(ship.touchdown?.reason).toBe(TORCH_ON_DECK);
  });
});

describe('the station\'s market and fuel', () => {
  it('sells building stock and specimens, buys water, food and machinery dear; landers\' water costs more than at High Dock', () => {
    const { f } = setup();
    const econ = createEconomy();
    const leeway: StationSite = { id: f.site.id, name: f.def.name, system: 'sol', distancePc: 0, parent: SOL.find((d) => d.id === 'venus'), carrier: false };
    addSites(econ, [leeway, { id: 'highdock', name: 'High Dock', system: 'sol', distancePc: 0, parent: SOL.find((d) => d.id === 'earth'), carrier: false }]);
    const m = marketView(econ, 'leeway', T0)!, hd = marketView(econ, 'highdock', T0)!;
    const line = (v: typeof m, g: string) => v.lines.find((l) => l.good === g)!;
    expect(line(m, 'structural').role).toBe('produces');
    expect(line(m, 'specimens').role).toBe('produces');
    for (const g of ['water', 'food', 'machinery']) expect(line(m, g).role, g).toBe('consumes');
    expect(line(m, 'water').buy).toBeGreaterThan(line(hd, 'water').buy);
    const tank = { ...SHIP_CLASSES.lighter.tank, dvSpent: SHIP_CLASSES.lighter.tank.dvCapacity * 0.6 };
    const here = fuelQuote(econ, 'leeway', T0, tank, 1, SHIP_CLASSES.lighter.dryTonnes);
    const there = fuelQuote(econ, 'highdock', T0, tank, 1, SHIP_CLASSES.lighter.dryTonnes);
    console.log(`Lighter refuel from 40 %: Leeway Float ${here.cost.toFixed(0)} cr (${here.reactionTonnes.toFixed(0)} t of water), High Dock ${there.cost.toFixed(0)} cr`);
    expect(here.ok).toBe(true);
    expect(here.reactionTonnes).toBeGreaterThan(0);
    expect(here.cost).toBeGreaterThan(there.cost);
  });
});

describe('a save made on the deck', () => {
  it('loads standing on the deck, carried on with the station', () => {
    const { ship, venus, deck, f } = landOnDeck();
    const snap = JSON.parse(JSON.stringify(ship.snapshot()));
    const again = new Ship(venus, { ...ship.el }, ship.t);
    fitClass(again, SHIP_CLASSES.lighter);
    hook(again, venus, deck, deckGround(f, venus.def.radius));
    again.restore(snap, () => venus);
    expect(again.landed?.deck).toBe(f.def.id);
    const t1 = ship.t + 3600;
    ship.advance(t1);
    again.advance(t1);
    expect(len(vec3(ship.r.x - again.r.x, ship.r.y - again.r.y, ship.r.z - again.r.z))).toBeLessThan(1e-3);
    expect(again.crashed).toBe(false);
    // And from there, back to orbit.
    again.refuel();
    const up = SurfacePilot.ascend(again, deck);
    fly(up, 4, 4 * 3600);
    expect(up.failed).toBe('');
    expect(baseOf(deck)).toBe(venus);
  }, 60000);
});

