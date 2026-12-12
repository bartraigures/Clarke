import { describe, expect, it } from 'vitest';
import { COMETS, COMET_REFRESH, cometData, cometSpan, cometState, nextPerihelion } from './comets';
import { COMET_DATA } from './cometdata';
import { stateAt, vec3 } from './kepler';
import { DAY, J2000_UNIX, SOL } from './sol';
import { System } from './system';
import { rockOf } from './mining';
import { planLeg } from './autopilot';
import { Ship } from './ship';
import { elementsFromState } from './kepler';
import { isLumpy, landability } from './worldground';

/** Seconds since J2000 of noon UTC on an ISO date. */
const at = (iso: string) => Date.parse(`${iso}T12:00:00Z`) / 1000 - J2000_UNIX;
const NOW = at('2026-12-12');
const dist = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('comets', () => {
  it('are all in Sol, round the Sun, with their data', () => {
    expect(COMETS).toHaveLength(11);
    for (const c of COMETS) {
      expect(SOL).toContain(c);
      expect(c.kind).toBe('comet');
      expect(c.parent).toBe('sun');
      expect(cometData(c.id)).toBeDefined();
    }
  });

  it('next perihelia match JPL to within a day', () => {
    // Tempel 1 and Tempel-Tuttle: JPL's osculating sets nearest those perihelia give 2028-02-12 09:09
    // and 2031-05-20 23:35 TDB; sets from years before (planets still pulling them about) say
    // 2028-02-09 and 2031-05-18, as the first check in docs/comets.md had them.
    const jpl: Record<string, string> = {
      encke: '2027-02-10', cg67p: '2028-04-09', tempel1: '2028-02-12', hartley2: '2030-04-05',
      wild2: '2029-05-14', tempeltuttle: '2031-05-20', halley: '2061-07-28',
    };
    for (const [id, iso] of Object.entries(jpl)) {
      const tp = nextPerihelion(id, NOW)!;
      expect(Math.abs(tp - at(iso)) / DAY, id).toBeLessThan(1);
    }
  });

  it('every perihelion 2020-2070 agrees with the time of perihelion in JPL\'s nearest row', () => {
    // Not 29P: its orbit is nearly round (e 0.04), so the moment of perihelion is ill-defined.
    for (const d of COMET_DATA.filter((c) => c.elements[0][1] > 0.1)) {
      const [t0, t1] = cometSpan(d.id)!;
      for (let t = t0; ; ) {
        const tp = nextPerihelion(d.id, t)!;
        if (tp > t1 - 200 * DAY) break;
        const row = d.elements.reduce((best, r) => (Math.abs(r[0] - tp) < Math.abs(best[0] - tp) ? r : best));
        expect(Math.abs(tp - row[6]) / 3600, `${d.id} ${new Date((tp + J2000_UNIX) * 1000).toISOString()}`).toBeLessThan(6);
        t = tp + 30 * DAY;
      }
    }
  });

  it('the path never jumps at a change-over between rows', () => {
    const p0 = vec3(), v0 = vec3(), p1 = vec3(), v1 = vec3();
    let worst = 0, worstV = 0;
    for (const d of COMET_DATA) {
      for (let k = 1; k < d.elements.length - 1; k++) {
        const t = d.elements[k][0];
        const h = 1;
        cometState(d.id, t - h, p0, v0);
        cometState(d.id, t + h, p1, v1);
        // Over 2h it moves 2h v; anything beyond that is a jump.
        const step = Math.hypot(p1.x - p0.x - h * (v0.x + v1.x), p1.y - p0.y - h * (v0.y + v1.y), p1.z - p0.z - h * (v0.z + v1.z));
        worst = Math.max(worst, step);
        // And its velocity changes by the Sun's pull over 2h, nothing more.
        const r = Math.hypot(p0.x, p0.y, p0.z), g = (-1.32712440018e20 / r ** 3) * 2 * h;
        worstV = Math.max(worstV, Math.hypot(v1.x - v0.x - g * p0.x, v1.y - v0.y - g * p0.y, v1.z - v0.z - g * p0.z));
      }
    }
    expect(worst).toBeLessThan(1); // m (a linear weight would not jump either; it is the velocity that needs the smooth step)
    expect(worstV).toBeLessThan(1e-3); // m/s (a linear weight jumps by up to 1.5 km/s here)
  });

  it('at each row epoch the motion is exactly that row', () => {
    const p = vec3(), v = vec3(), q = vec3(), w = vec3();
    for (const d of COMET_DATA) {
      const row = d.elements[17];
      cometState(d.id, row[0], p, v);
      const el = { a: row[2] / (1 - row[1]), e: row[1], i: (row[3] * Math.PI) / 180, lan: (row[4] * Math.PI) / 180, argp: (row[5] * Math.PI) / 180, M0: 0, epoch: row[6] };
      stateAt(el, 1.32712440018e20 + 6.6743e-11 * d.mass, row[0], q, w);
      expect(dist(p, q), d.id).toBeLessThan(10);
      expect(dist(v, w), d.id).toBeLessThan(1e-5);
    }
  });

  it('the velocity is the rate of change of the position', () => {
    const p0 = vec3(), v0 = vec3(), p1 = vec3(), v = vec3();
    for (const id of ['encke', 'halley', 'cg67p']) {
      for (const t of [NOW, at('2028-04-09'), at('2045-06-01')]) {
        const h = 60;
        cometState(id, t - h, p0, v0);
        cometState(id, t + h, p1, v0);
        cometState(id, t, vec3(), v);
        const fd = vec3((p1.x - p0.x) / (2 * h), (p1.y - p0.y) / (2 * h), (p1.z - p0.z) / (2 * h));
        expect(dist(fd, v), id).toBeLessThan(1e-3);
      }
    }
  });

  it('keeps to the first or last row\'s orbit outside 2020-2070', () => {
    const [t0, t1] = cometSpan('encke')!;
    const d = cometData('encke')!, p = vec3(), q = vec3();
    for (const [t, row] of [[t0 - 400 * DAY, d.elements[0]], [t1 + 1000 * DAY, d.elements[d.elements.length - 1]]] as const) {
      cometState('encke', t, p, vec3());
      const el = { a: row[2] / (1 - row[1]), e: row[1], i: (row[3] * Math.PI) / 180, lan: (row[4] * Math.PI) / 180, argp: (row[5] * Math.PI) / 180, M0: 0, epoch: row[6] };
      stateAt(el, 1.32712440018e20 + 6.6743e-11 * d.mass, t, q);
      expect(dist(p, q)).toBeLessThan(100);
    }
  });

  it('System.update moves them on the blended path and keeps def.elements osculating near now', () => {
    const sys = new System(SOL);
    const p = vec3(), v = vec3(), q = vec3(), w = vec3();
    for (const t of [NOW, NOW + 3 * 365 * DAY, at('2061-07-28'), NOW - 2 * 365 * DAY]) {
      sys.update(t);
      for (const d of COMET_DATA) {
        const b = sys.get(d.id);
        cometState(d.id, t, p, v);
        expect(dist(b.relPos, p)).toBe(0);
        // Refreshed (both ways in time), and its elements give back the blended state at their epoch.
        expect(Math.abs(b.def.elements!.epoch - t)).toBeLessThanOrEqual(COMET_REFRESH);
        const te = b.def.elements!.epoch;
        cometState(d.id, te, p, v);
        stateAt(b.def.elements!, b.orbitMu, te, q, w);
        expect(dist(p, q), d.id).toBeLessThan(1);
        expect(dist(v, w), d.id).toBeLessThan(1e-6);
      }
    }
  });

  it('between refreshes, def.elements stay close to the true path', () => {
    // What ship.ts and autopilot.ts see between refreshes: the Kepler orbit from the elements, at most COMET_REFRESH old.
    const sys = new System(SOL);
    const p = vec3(), v = vec3(), q = vec3();
    const off: number[] = [];
    for (let t = NOW; t < NOW + 8 * 365 * DAY; t += 3.7 * DAY) {
      sys.update(t);
      for (const d of COMET_DATA) {
        const b = sys.get(d.id);
        const t2 = b.def.elements!.epoch + COMET_REFRESH;
        cometState(d.id, t2, p, v);
        stateAt(b.def.elements!, b.orbitMu, t2, q);
        off.push(dist(p, q));
      }
    }
    off.sort((a, b) => a - b);
    expect(off[off.length >> 1]).toBeLessThan(10); // m, typically
    expect(off[Math.floor(off.length * 0.99)]).toBeLessThan(200);
    expect(off[off.length - 1]).toBeLessThan(5000);
  });

  it('periods, sizes and masses are sane', () => {
    const period = (id: string) => {
      const el = COMETS.find((c) => c.id === id)!.elements!;
      return (2 * Math.PI * Math.sqrt(el.a ** 3 / 1.32712440018e20)) / (365.25 * DAY);
    };
    expect(period('encke')).toBeCloseTo(3.3, 0);
    expect(period('halley')).toBeGreaterThan(70);
    expect(period('halley')).toBeLessThan(80);
    for (const c of COMETS) {
      const d = cometData(c.id)!;
      expect(c.radius).toBeGreaterThan(400);
      expect(c.radius).toBeLessThan(35e3);
      // Bulk density from the mass and the mean radius: comet nuclei are 0.3-0.7 g/cm3.
      const rho = d.mass / ((4 / 3) * Math.PI * c.radius ** 3) / 1000;
      expect(rho, c.id).toBeGreaterThan(0.2);
      expect(rho, c.id).toBeLessThan(1);
      expect(c.mu).toBeCloseTo(6.6743e-11 * d.mass, 0);
      expect(c.dayHours).toBeGreaterThan(1);
    }
    expect(COMETS.find((c) => c.id === 'halley')!.radius / 1e3).toBeCloseTo(4.6, 1);
  });

  it('are small lumpy bodies a ship can land on, with no ore for now', () => {
    for (const c of COMETS) {
      expect(isLumpy(c)).toBe(true);
      expect(landability(c).landable).toBe(true);
      expect(rockOf(c)).toBeNull();
    }
  });

  it('get a small sphere of influence or none', () => {
    const sys = new System(SOL);
    sys.update(NOW);
    for (const d of COMET_DATA) {
      const b = sys.get(d.id);
      expect(b.soi === 0 || b.soi > 1.5 * b.def.radius).toBe(true);
      expect(b.soi).toBeLessThan(2e8);
    }
  });

  it('the autopilot plans a leg to one from Earth orbit, Economy and Fast', { timeout: 120e3 }, () => {
    const sys = new System(SOL);
    sys.update(NOW);
    const earth = sys.get('earth');
    const r0 = 7000e3, ship = new Ship(earth, elementsFromState(vec3(r0, 0, 0), vec3(0, Math.sqrt(earth.def.mu / r0), 0), earth.def.mu, NOW), NOW);
    for (const id of ['encke', 'cg67p']) {
      for (const mode of ['now', 'fast'] as const) {
        const plan = planLeg(ship, sys.get(id), mode);
        expect(plan.status, `${id} ${mode}: ${plan.message}`).toBe('planned');
        // Fast: a torch flight to a parking orbit round the nucleus, not Economy in its place.
        if (mode === 'fast') expect(plan.message).toMatch(/^Fast to/);
        expect(plan.nodes.length).toBeGreaterThan(0);
      }
    }
  });
});
