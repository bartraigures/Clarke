import { describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { systemSites, siteMarket } from './worldground';
import { BAR } from './ocean';
import { BELL, bellGo, bellNow, bellStop, newBell, planRide, rideAt, rideTime, underMarket, wellOf, wellPressure, wellZone, type Well } from './well';
import { addSites, createEconomy, stationProfile, GOODS } from './trade';

const sites = systemSites({ defs: SOL });
const wellAt = (body: string): Well => {
  const s = sites.find((x) => x.body === body && x.kind === 'well')!;
  const d = SOL.find((x) => x.id === body)!;
  return wellOf(s, d, d.ocean!, SOL);
};

describe('well heads (O1)', () => {
  it("Sol's wells: one on Europa near the equator, one on Enceladus's south polar terrain; named 'X Well'", () => {
    const wells = sites.filter((s) => s.kind === 'well');
    expect(wells.map((s) => s.body).sort()).toEqual(['enceladus', 'europa']);
    for (const s of wells) expect(s.name).toMatch(/ Well$/);
    expect(Math.abs(wells.find((s) => s.body === 'europa')!.lat)).toBeLessThanOrEqual(3);
    expect(wells.find((s) => s.body === 'enceladus')!.lat).toBeCloseTo(-80, 0);
    // The other bases are as they were (their names drawn first).
    expect(sites.find((s) => s.id === 'mars-b1')!.name).toBe('Fairlead Strand');
    expect(sites.find((s) => s.id === 'callisto-b1')!.name).toBe('Shoal Wharf');
  });

  it('Europa: hall 2.3 km down, 17.7 km of wet shaft, 241 bar at the foot; Enceladus: hall 1.15 km down, 3 bar at the foot', () => {
    const e = wellAt('europa');
    expect(e.shell).toBe(20e3);
    expect(e.waterline).toBeGreaterThan(2250);
    expect(e.waterline).toBeLessThan(2380);
    expect(e.wet).toBeGreaterThan(17.6e3);
    expect(e.footPa / BAR).toBeCloseTo(241, 0);
    const n = wellAt('enceladus');
    expect(n.shell).toBeCloseTo(3000, -1);
    expect(n.waterline).toBeGreaterThan(1100);
    expect(n.waterline).toBeLessThan(1200);
    expect(n.footPa / BAR).toBeCloseTo(3.1, 1);
  });

  it('pressure down the well: vacuum, the hall at 1 bar, then the column, meeting the ice weight at the foot', () => {
    for (const w of [wellAt('europa'), wellAt('enceladus')]) {
      expect(wellPressure(w, 100)).toBe(0);
      expect(wellZone(w, 100)).toBe('dry');
      expect(wellPressure(w, w.waterline - 1)).toBe(BAR);
      expect(wellZone(w, w.waterline - 1)).toBe('hall');
      expect(wellZone(w, w.waterline + 1)).toBe('wet');
      expect(wellPressure(w, w.foot) / w.footPa).toBeCloseTo(1, 6);
      expect(wellZone(w, w.foot + 10)).toBe('ocean');
    }
  });

  it('bell rides: about 1 h on Europa and 8 min on Enceladus, head to station', () => {
    const e = wellAt('europa'), n = wellAt('enceladus');
    expect(rideTime(e, 'head', 'under') / 60).toBeGreaterThan(58);
    expect(rideTime(e, 'head', 'under') / 60).toBeLessThan(66);
    expect(rideTime(e, 'head', 'hall') / 60).toBeGreaterThan(2.5);
    expect(rideTime(e, 'head', 'hall') / 60).toBeLessThan(3.5);
    expect(rideTime(n, 'head', 'under') / 60).toBeGreaterThan(7);
    expect(rideTime(n, 'head', 'under') / 60).toBeLessThan(9.5);
  });

  it('the bell keeps to its speed limits and acceleration, and is where it is whatever the frame steps', () => {
    const w = wellAt('enceladus');
    const r = planRide(w, 0, w.stops.under, 1000);
    let last = rideAt(r, 1000);
    for (let t = 1000; t <= 1000 + r.T + 5; t += 0.5) {
      const s = rideAt(r, t);
      expect(Math.abs(s.v)).toBeLessThanOrEqual(BELL.dry + 1e-9);
      if (s.z > w.waterline + BELL.slowZone + 1) expect(Math.abs(s.v)).toBeLessThanOrEqual(BELL.wet + 1e-6);
      expect(Math.abs(s.v - last.v)).toBeLessThanOrEqual(BELL.accel * 0.5 + 1e-6);
      expect(s.z).toBeGreaterThanOrEqual(last.z - 1e-9);
      last = s;
    }
    expect(last.done).toBe(true);
    expect(last.z).toBe(w.stops.under);
    // Frame steps do not matter: the state is a function of time.
    const b1 = newBell(w), b2 = newBell(w);
    bellGo(w, b1, 'under', 0);
    bellGo(w, b2, 'under', 0);
    for (let t = 0; t < 200; t += 1 / 60) bellNow(w, b1, t);
    expect(bellNow(w, b1, 200).z).toBeCloseTo(bellNow(w, b2, 200).z, 9);
  });

  it('stopped by hand, the bell brakes to a stand; sent on, it carries on; sent back, it comes back', () => {
    const w = wellAt('europa');
    const b = newBell(w);
    bellGo(w, b, 'under', 0);
    const mid = bellNow(w, b, 600);
    expect(mid.moving).toBe(true);
    bellStop(w, b, 600);
    const s = bellNow(w, b, 700);
    expect(s.moving).toBe(false);
    expect(s.z - mid.z).toBeCloseTo((mid.v * mid.v) / (2 * BELL.accel), 3);
    bellGo(w, b, 'hall', 700);
    const h = bellNow(w, b, 700 + 4000);
    expect(h.z).toBe(w.stops.hall);
    expect(h.outsideBar).toBe(1);
  });

  it('the under-ice station: titanium spheres that float against the ice on both worlds; collars facing down beside the shaft', () => {
    for (const w of [wellAt('europa'), wellAt('enceladus')]) {
      const st = w.station;
      expect(st.name).toMatch(/ Under$/);
      expect(st.mode).toBe('floats');
      expect(st.collars.length).toBe(2);
      for (const c of st.collars) expect(Math.hypot(c.east, c.north)).toBeGreaterThan(w.bore / 2 + 10);
      for (const sp of st.spheres) expect(Math.hypot(sp.east, sp.north) - sp.r).toBeGreaterThan(w.bore / 2 + 10);
      expect(st.yard).toContain('phorcys');
    }
    // Europa: an 87 mm wall, about 80 t of titanium and 100 t of fit-out against about 297 t displaced.
    const e = wellAt('europa').station;
    expect(e.wall * 1000).toBeCloseTo(87, 0);
    expect(e.displaceT).toBeGreaterThan(280);
  });

  it('markets: the well head sells water cheap, the station specimens; both buy food', () => {
    const econ = createEconomy();
    const head = sites.find((s) => s.body === 'europa' && s.kind === 'well')!;
    const w = wellAt('europa');
    addSites(econ, [siteMarket(head, SOL), underMarket(w, SOL)]);
    const hp = stationProfile(econ, head.id)!, up = stationProfile(econ, w.station.id)!;
    const gi = (id: string) => GOODS.findIndex((g) => g.id === id);
    expect(hp.goods[gi('water')].affinity).toBeGreaterThan(0.5);
    expect(up.goods[gi('specimens')].affinity).toBeGreaterThan(0.5);
    expect(up.goods[gi('food')].affinity).toBeLessThan(0);
    expect(hp.goods[gi('food')].affinity).toBeLessThan(0.3);
  });
});
