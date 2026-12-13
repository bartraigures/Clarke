// The sky and the ground style for any world with air, from its data alone
// (render/airsky.ts skyOf, render/grounddetail.ts groundStyle): Sol's worlds
// and generated exoplanets alike, nothing made by hand.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SOL, type BodyDef } from '../sim/sol';
import { buildStarSystem, estimateStar } from '../sim/starsystem';
import type { Catalogue } from '../sim/stars';
import { airSeverity, landability, seaAt, seaColour, worldOf } from '../sim/worldground';
import { airOf } from '../sim/aero';
import { LUT_H, LUT_W, VEIL_N, cloudSky, fillSkyLut, fillVeil, limbOf, lutRow, skyOf, skyRadiance, skyTransmission, starTint, clearDownFlux, skyLightOnGround, thickAirScale, LIGHT_UNIT, SKY_GAIN, veilMu, type SkyGas } from './airsky';
import { hazeFigures } from './groundcover';
import { horizonMu } from '../sim/clouds';
import { GROUND_FLOOR, groundStyle, liftGround } from './grounddetail';

const sol = (id: string) => SOL.find((d) => d.id === id)!;
const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const zenith = (s: SkyGas, R: number, h: number, muSun = 0.9) => skyRadiance(s, R, h, 1, muSun, muSun);

describe('the sky from any air', () => {
  it('Earth: blue at noon, darker with height, black above the air; red near the sun at sunset; still blue overhead at dusk; dark at night', () => {
    const s = skyOf(sol('earth'))!, R = sol('earth').radius;
    expect(s.kind).toBe('aerosol');
    const [r, g, b] = zenith(s, R, 0, 0.8); // the sun 37 deg from the zenith
    expect(b).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(r);
    expect(lum(zenith(s, R, 10e3))).toBeLessThan(lum(zenith(s, R, 0)));
    expect(lum(zenith(s, R, 30e3))).toBeLessThan(0.2 * lum(zenith(s, R, 0)));
    expect(lum(zenith(s, R, 120e3))).toBeLessThan(1e-4 * lum(zenith(s, R, 0)));
    const sunset = skyRadiance(s, R, 0, 0.05, 0.0, 0.99);
    expect(sunset[0]).toBeGreaterThan(sunset[2]);
    const dusk = skyRadiance(s, R, 0, 1, -0.02, -0.02);
    expect(dusk[2]).toBeGreaterThan(dusk[0]); // the blue hour (ozone's Chappuis band), not olive
    expect(lum(skyRadiance(s, R, 0, 1, -0.3, -0.3))).toBeLessThan(1e-3);
  });

  it('Mars dusty butterscotch, Titan orange haze, Venus yellow-white cloud: from their air records', () => {
    const mars = skyOf(sol('mars'))!, titan = skyOf(sol('titan'))!, venus = skyOf(sol('venus'))!;
    expect([mars.kind, titan.kind, venus.kind]).toEqual(['dust', 'organic', 'cloud']);
    const m = zenith(mars, sol('mars').radius, 0);
    expect(m[0]).toBeGreaterThan(m[1]);
    expect(m[1]).toBeGreaterThan(m[2]);
    const t = zenith(titan, sol('titan').radius, 0);
    expect(t[0]).toBeGreaterThan(t[2]);
    const v = zenith(venus, sol('venus').radius, 50e3);
    expect(v[0]).toBeGreaterThan(0.9 * v[1]);
    expect(v[2]).toBeLessThan(v[0]);
  });

  it('a red dwarf\'s light is red, a hot star\'s blue-white (luminance 1)', () => {
    const m = starTint(3200), f = starTint(7500);
    expect(m[0]).toBeGreaterThan(m[2]);
    expect(f[2]).toBeGreaterThan(f[0]);
    expect(lum(m)).toBeCloseTo(1, 5);
    const s = skyOf(sol('earth'), 3200)!;
    expect(s.sun[0]).toBeGreaterThan(s.sun[2]);
  });
});

describe('generated worlds with air: landability, sky and ground, all from their data', () => {
  const cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8')) as Catalogue;
  const near = cat.stars.filter((s) => s.pc !== null).sort((a, b) => a.pc! - b.pc!);
  const found: { def: BodyDef; starK: number }[] = [];
  for (const star of near.slice(0, 300)) {
    for (const def of buildStarSystem(cat, star)) {
      if (def.kind === 'star' || !airOf(def) || airSeverity(def) !== 'thick') continue;
      if (!landability(def, { rating: 'thick' }).ground) continue;
      found.push({ def, starK: estimateStar(star).temp });
    }
    if (found.length >= 6) break;
  }

  it('finds thick-air worlds the Lighter may land on, or is told why not', () => {
    expect(found.length).toBeGreaterThanOrEqual(3);
    let open = 0;
    for (const { def } of found) {
      const L = landability(def, { rating: 'thick', accel: 30 });
      if (L.landable) open++;
      else expect(L.reason.length).toBeGreaterThan(5);
      // The thin-rated pinnace is always refused there, saying it is the air.
      expect(landability(def, { rating: 'thin' }).needsAtmosphere || !landability(def, { rating: 'thin' }).landable).toBe(true);
    }
    expect(open).toBeGreaterThan(0);
  });

  it('gives each a finite, sensible sky (blue-ish Rayleigh or a haze colour), black above its air', () => {
    for (const { def, starK } of found) {
      const s = skyOf(def, starK)!;
      expect(s).not.toBeNull();
      const z = zenith(s, def.radius, 0);
      for (const c of z) expect(Number.isFinite(c)).toBe(true);
      expect(lum(z)).toBeGreaterThan(1e-3);
      expect(lum(z)).toBeLessThan(5);
      const top = airOf(def)!.top;
      expect(lum(zenith(s, def.radius, top))).toBeLessThan(1e-3 * lum(z) + 1e-6);
    }
  });

  it('chooses a ground style from type, temperature and air (scrub or soil with snow on wet worlds, sand on thick-air deserts)', () => {
    for (const { def } of found) {
      const w = worldOf(def)!, st = groundStyle(def);
      if (w.type === 'temperate' || w.type === 'ocean') {
        expect(['scrub', 'soil']).toContain(st.primary);
        expect(st.secondaryMaterial).toBe('snow');
      }
      if (w.type === 'desert') expect(st.primary).toBe('sand');
    }
    expect(groundStyle(sol('earth')).primary).toBe('scrub');
    expect(groundStyle(sol('mars')).primary).toBe('dust');
  });

  it('knows open sea on painted wet worlds from their ground, and on photographed ones from the picture\'s colour', () => {
    const wet = found.find(({ def }) => worldOf(def)!.sea && !worldOf(def)!.photo);
    if (wet) {
      let sea = 0, land = 0;
      for (let lat = -60; lat <= 60; lat += 10) for (let lon = -180; lon < 180; lon += 10) (seaAt(wet.def, lat, lon) ? sea++ : land++);
      expect(sea).toBeGreaterThan(0);
      expect(land).toBeGreaterThan(0);
    }
    expect(seaAt(sol('earth'), 0, -30)).toBeNull(); // Earth: from the photograph
    expect(seaAt(sol('mars'), 0, 0)).toBe(false);
    expect(seaColour(30 / 255, 59 / 255, 117 / 255)).toBe(true); // Earth's Atlantic in the map
    expect(seaColour(76 / 255, 92 / 255, 70 / 255)).toBe(false); // the coast at Holdfast Landing
    expect(seaColour(0.95, 0.95, 0.97)).toBe(false); // ice or cloud
  });
});

describe("the sky's lookup table", () => {
  // The shader's lookup on the CPU: bilinear between the table's samples.
  const lookup = (t: Float32Array, mu: number, phi: number): number[] => {
    const x = (phi / Math.PI) * (LUT_W - 1), y = lutRow(mu) * (LUT_H - 1);
    const i = Math.min(LUT_W - 2, Math.floor(x)), j = Math.min(LUT_H - 2, Math.floor(y)), fx = x - i, fy = y - j;
    const at = (a: number, b: number, c: number) => t[4 * (b * LUT_W + a) + c];
    return [0, 1, 2].map((c) => (1 - fy) * ((1 - fx) * at(i, j, c) + fx * at(i + 1, j, c)) + fy * ((1 - fx) * at(i, j + 1, c) + fx * at(i + 1, j + 1, c)));
  };

  it('matches the full sum (Earth at noon, low sun and dusk; Mars; Titan) away from the sun', () => {
    const t = new Float32Array(LUT_W * LUT_H * 4);
    const cases: [string, number, number][] = [['earth', 0, 0.8], ['earth', 0, 0.1], ['earth', 0, -0.03], ['earth', 8e3, 0.4], ['mars', 0, 0.5], ['titan', 0, 0.6]];
    let worst = 0, ms = 0;
    for (const [id, h, muSun] of cases) {
      const s = skyOf(sol(id))!, R = sol(id).radius;
      const t0 = performance.now();
      fillSkyLut(s, R, h, muSun, t);
      ms = Math.max(ms, performance.now() - t0);
      const sinS = Math.sqrt(1 - muSun * muSun);
      for (let k = 0; k < 400; k++) {
        const mu = 0.02 + 0.98 * ((k * 0.618) % 1), phi = Math.PI * ((k * 0.377) % 1);
        const cosT = mu * muSun + Math.sqrt(1 - mu * mu) * sinS * Math.cos(phi);
        if (cosT > 0.9) continue; // the sun's own glare is smoothed by the table's columns
        const want = skyRadiance(s, R, h, mu, muSun, cosT), got = lookup(t, mu, phi);
        const err = Math.abs(lum(got) - lum(want)) / Math.max(lum(want), 1e-6);
        worst = Math.max(worst, err);
      }
    }
    console.log(`sky table: worst ${(100 * worst).toFixed(1)} %, made in ${ms.toFixed(1)} ms`);
    expect(worst).toBeLessThan(0.05);
  });
});

describe('ground under an air', () => {
  const lin = (c: number) => ((c / 255 + 0.055) / 1.055) ** 2.4;
  it("lifts a dark map colour seen from orbit (Earth's land near Holdfast) to land's albedo, leaving bright ground and hue alone", () => {
    const land = liftGround([lin(76), lin(92), lin(70)]);
    expect(lum(land)).toBeGreaterThanOrEqual(GROUND_FLOOR - 1e-9);
    expect(lum(land)).toBeLessThan(0.25);
    expect(land[1]).toBeGreaterThan(land[0]); // still green
    const sand = [lin(200), lin(170), lin(130)] as [number, number, number];
    expect(liftGround(sand)).toEqual(sand);
    // Never more than the cap: black stays dark.
    expect(lum(liftGround([0.005, 0.005, 0.005]))).toBeLessThan(0.02);
  });
});

describe('what the air leaves of the sky: stars, the Sun, the planets', () => {
  const T = (id: string, h: number, mu: number) => lum(skyTransmission(skyOf(sol(id)), sol(id).radius, h, mu));

  it('Venus: nothing from outside shows inside or below the cloud deck; above it, the sky clears', () => {
    for (const h of [0, 20e3, 47e3, 54e3, 60e3]) for (const mu of [1, 0.5, 0.1]) expect(T('venus', h, mu)).toBeLessThan(0.01);
    expect(T('venus', 54e3, 1)).toBeLessThan(1e-5); // Leeway Float's level
    expect(T('venus', 0, 1)).toBeLessThan(1e-12);
    expect(T('venus', 100e3, 1)).toBeGreaterThan(0.8);
    expect(T('venus', 400e3, 1)).toBeGreaterThan(0.99);
    // The sun's disc: none at the float, a dim one at the cloud tops.
    const v = skyOf(sol('venus'))!, R = sol('venus').radius;
    expect(lum(cloudSky(v, R, 54e3, 0.9).sunVeil)).toBeLessThan(1e-5);
    expect(lum(cloudSky(v, R, 75e3, 0.9).sunVeil)).toBeGreaterThan(0.3);
  });

  it("Titan's haze: stars all but gone from the ground (more than 4 magnitudes at the zenith), none low down", () => {
    expect(T('titan', 0, 1)).toBeLessThan(0.02);
    expect(T('titan', 0, 0.3)).toBeLessThan(1e-3);
    expect(T('titan', 2000e3, 1)).toBeGreaterThan(0.99);
  });

  it('Earth and Mars: stars dimmed a little overhead, much more low down; airless worlds not at all', () => {
    expect(T('earth', 0, 1)).toBeGreaterThan(0.7);
    expect(T('earth', 0, 1)).toBeLessThan(0.95);
    expect(T('earth', 0, 0.09)).toBeLessThan(0.5 * T('earth', 0, 1));
    expect(T('mars', 0, 1)).toBeGreaterThan(0.4);
    expect(T('mars', 0, 1)).toBeLessThan(0.9);
    expect(skyOf(sol('moon'))).toBeNull();
    for (const mu of [1, 0.3, 0.01]) expect(lum(skyTransmission(null, sol('moon').radius, 0, mu))).toBe(1);
  });

  it('never shows anything below the horizon: on the ground, in a deck, or in orbit over the night side, air or none', () => {
    for (const id of ['venus', 'earth', 'mars', 'titan', 'moon']) {
      const d = sol(id), s = skyOf(d);
      for (const h of [0, 54e3, 400e3, 20000e3]) {
        const muH = horizonMu(d.radius, h);
        expect(lum(skyTransmission(s, d.radius, h, muH - 1e-4))).toBe(0);
        expect(lum(skyTransmission(s, d.radius, h, -1))).toBe(0);
      }
    }
    // Grazing the limb from orbit the air dims the stars (they set through it); just above it none is left.
    expect(T('earth', 400e3, horizonMu(sol('earth').radius, 400e3) + 1e-4)).toBeLessThan(0.05);
    expect(T('earth', 400e3, 0)).toBeGreaterThan(0.99);
  });

  it("the stars' table follows the sum, crowding its rows above the horizon", () => {
    const t = new Float32Array(VEIL_N * 4);
    for (const [id, h] of [['venus', 54e3], ['earth', 0], ['earth', 400e3], ['titan', 0], ['moon', 0]] as const) {
      const d = sol(id), s = skyOf(d);
      fillVeil(s, d.radius, h, t);
      const muH = horizonMu(d.radius, h);
      for (const i of [5, 40, 90, VEIL_N - 1]) {
        const mu = veilMu(i / (VEIL_N - 1), muH);
        expect(t[4 * i + 1]).toBeCloseTo(skyTransmission(s, d.radius, h, mu)[1], 5);
      }
      expect(t[4 * (VEIL_N - 1) + 1]).toBeCloseTo(skyTransmission(s, d.radius, h, 1)[1], 5);
    }
  });
});

describe('under and in a cloud deck', () => {
  const v = skyOf(sol('venus'))!, R = sol('venus').radius;
  const sky = (h: number, mu: number, muSun: number) => skyRadiance(v, R, h, mu, muSun, mu * muSun);

  it('at Leeway Float (54 km) by day: overcast all round, bright, yellow-white; pitch dark at night', () => {
    const z = sky(54e3, 1, 0.8), hz = sky(54e3, 0, 0.8), dn = sky(54e3, -0.6, 0.8);
    expect(lum(z)).toBeGreaterThan(0.2);
    expect(lum(z) / lum(hz)).toBeLessThan(2);
    expect(lum(dn) / lum(z)).toBeGreaterThan(0.5); // looking down: cloud, as bright as above
    expect(z[0]).toBeGreaterThan(z[2]);
    expect(z[1]).toBeGreaterThan(z[2]);
    expect(z[2]).toBeGreaterThan(0.25 * z[1]); // yellow-white, not orange
    for (const mu of [1, 0, -0.6]) expect(lum(sky(54e3, mu, -0.3))).toBe(0);
    // Dimmer as the sun gets lower.
    expect(lum(sky(54e3, 1, 0.2))).toBeLessThan(0.5 * lum(z));
  });

  it('on the ground under it: dim, orange, a few % of the sunlight getting through', () => {
    const f = cloudSky(v, R, 0, 0.9).field[1];
    expect(f.down / 0.9).toBeGreaterThan(0.01);
    expect(f.down / 0.9).toBeLessThan(0.08);
    const z = sky(0, 1, 0.9);
    expect(z[0]).toBeGreaterThan(z[1]);
    expect(z[1]).toBeGreaterThan(z[2]);
  });

  it('seen from above, the cloud tops reflect most of the light (Venus: about 0.9 red, 0.85 green, 0.65 blue)', () => {
    const f = cloudSky(v, R, 120e3, 0.8).field;
    expect(f[1].up / 0.8).toBeGreaterThan(0.75);
    expect(f[1].up / 0.8).toBeLessThan(0.95);
    expect(f[2].up).toBeLessThan(f[0].up);
  });

  it('hides the ground from inside or above the deck (fog a few km deep), and hands over to the globe above it', () => {
    const at = hazeFigures(sol('venus'), 54e3, 0.7, 1.2)!;
    expect(at.on).toBe(1);
    expect(at.beta[1] * 54e3).toBeGreaterThan(10); // the ground at least 54 km off: tau over 10
    const above = hazeFigures(sol('venus'), 80e3, 0.7, 1.2)!;
    expect(above.beta[1] * 80e3).toBeGreaterThan(20);
    expect(above.on).toBeGreaterThan(0.5);
    expect(hazeFigures(sol('venus'), 110e3, 0.7, 1.2)!.on).toBe(0);
    expect(hazeFigures(sol('venus'), 54e3, -0.4, 0)!.toSun).toEqual([0, 0, 0]);
  });

  it('its sky table matches the full sum', () => {
    const t = new Float32Array(LUT_W * LUT_H * 4);
    for (const [h, muSun] of [[54e3, 0.7], [20e3, 0.4], [80e3, 0.5], [0, 0.9]] as const) {
      fillSkyLut(v, R, h, muSun, t);
      const sinS = Math.sqrt(1 - muSun * muSun);
      for (let j = 34; j < LUT_H; j += 5) {
        const mu = Math.sin((((j / (LUT_H - 1)) * 2 - 1) ** 2 * Math.PI) / 2);
        const want = skyRadiance(v, R, h, mu, muSun, mu * muSun - Math.sqrt(1 - mu * mu) * sinS);
        const k = 4 * (j * LUT_W + LUT_W - 1);
        expect(Math.abs(lum([t[k], t[k + 1], t[k + 2]]) - lum(want))).toBeLessThan(1e-4 + 1e-3 * lum(want));
      }
    }
  });
});

describe('thick clear air: the sky sheds no more light than the air lets down (Titan white-out, 2026-12-13)', () => {
  const lum = (v: readonly number[]) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  const MUS = [0.05, 0.1, 0.2, 0.4, 0.6, 0.8, 0.9, 1];
  const generated = () => {
    // Generated worlds with thick air (hazy, decked, plain), the first few of each sky kind among the nearest stars.
    const cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8')) as Catalogue;
    const near = cat.stars.filter((st) => st.pc !== null).sort((x, y) => x.pc! - y.pc!);
    const out: BodyDef[] = [], kinds = new Map<string, number>();
    for (const star of near.slice(0, 300)) {
      for (const def of buildStarSystem(cat, star)) {
        if (def.kind === 'star' || !airOf(def) || (airOf(def) as { bottomless?: boolean }).bottomless || airSeverity(def) !== 'thick') continue;
        const sk = skyOf(def);
        if (!sk) continue;
        const k = sk.kind + (sk.clouds.length ? '+decks' : '');
        if ((kinds.get(k) ?? 0) >= 2) continue;
        kinds.set(k, (kinds.get(k) ?? 0) + 1);
        out.push(def);
      }
      if (out.length >= 8) break;
    }
    expect(out.length).toBeGreaterThanOrEqual(3);
    return out;
  };

  it('over every sun height, on Titan, Earth, Mars, Venus and generated thick airs: the sky sheds no more light than the air lets down', () => {
    const worlds: BodyDef[] = [sol('titan'), sol('earth'), sol('venus'), sol('mars'), ...generated()];
    for (const d of worlds) {
      const s = skyOf(d)!, R = d.radius;
      for (const h of [0, 300, 5000]) for (const mu of MUS) {
        const E = skyLightOnGround(s, R, h, mu), T = skyTransmission(s, R, h, mu), want = clearDownFlux(s, h, mu);
        // The sky's light: at most the two-stream's diffuse flux down (luminance), each channel under the light on the top of the air.
        expect(lum(E), `${d.id} h ${h} muSun ${mu}`).toBeLessThanOrEqual(lum(want) * 1.001 + 1e-9);
        for (let c = 0; c < 3; c++) {
          const at = `${d.id} h ${h} muSun ${mu} channel ${c}`;
          expect(E[c], at).toBeLessThan(mu * s.sun[c]);
          // Sky and sun together: the top of the air's light, give or take the light the ground throws back down and the
          // two-stream's own error (within 15 %), and the colour room thin air's sky keeps (a tenth of the whole).
          expect(E[c] + T[c] * mu, at).toBeLessThanOrEqual(mu * (1.15 * s.sun[c] + 0.1 * lum(s.sun)) + 1e-6);
        }
      }
    }
  });

  it('Titan: the ground gets 5-18 % of the light on the top of the air at any sun height, mostly from the sky, orange', () => {
    const d = sol('titan'), s = skyOf(d)!, R = d.radius;
    for (const mu of MUS) {
      const E = skyLightOnGround(s, R, 0, mu), T = skyTransmission(s, R, 0, mu);
      const total = [0, 1, 2].map((c) => E[c] + T[c] * mu);
      const share = lum(total) / (mu * lum(s.sun));
      expect(share, `muSun ${mu}`).toBeGreaterThan(0.05);
      expect(share, `muSun ${mu}`).toBeLessThan(0.18);
      expect(lum(E), 'mostly diffuse').toBeGreaterThan(lum(T.map((t) => t * mu)));
      expect(total[0]).toBeGreaterThan(total[1]);
      expect(total[1]).toBeGreaterThan(total[2]);
    }
  });

  it('Titan: ground of albedo 0.15 draws darker than the sky over it; 300 m of air a light veil (Rayleigh alone gives about 4 % extinction there), 5 km one the ground still shows through', () => {
    const d = sol('titan'), s = skyOf(d)!, R = d.radius;
    for (const mu of [0.2, 0.5, 0.9, 1]) {
      const E = skyLightOnGround(s, R, 0, mu), T = skyTransmission(s, R, 0, mu);
      // Drawn units: lit ground LIGHT_UNIT * albedo * light / pi; the sky its sum times its gain.
      const ground = [0, 1, 2].map((c) => (LIGHT_UNIT * 0.15 * (E[c] + T[c] * mu)) / Math.PI);
      const sky = skyRadiance(s, R, 0, 0.5, mu, 0.5 * mu).map((x) => x * SKY_GAIN);
      expect(lum(ground), `muSun ${mu}`).toBeLessThan(lum(sky));
      // 5 km off: with the sun up a fair way (the probe's descent was at about 50 deg); a low sun leaves the ground too dim under the veil.
      for (const [h, dist, minT, minShare] of [[120, 300, 0.95, 0.65], ...(mu >= 0.5 ? [[5000, 5000, 0.45, 0.1] as const] : [])] as const) {
        const f = hazeFigures(d, h, mu, SKY_GAIN)!;
        const Tv = [0, 1, 2].map((c) => Math.exp(-f.beta[c] * dist));
        expect(Tv[1], `T at ${dist} m`).toBeGreaterThan(minT);
        // What reaches the eye from the ground and from the air between, in luminance.
        const seen = lum([0, 1, 2].map((c) => ground[c] * Tv[c]));
        const add = lum([0, 1, 2].map((c) => 0.5 * (f.toSun[c] + f.away[c]) * (1 - Tv[c])));
        const share = seen / (seen + add);
        expect(share, `ground's share of the light at ${dist} m, muSun ${mu}`).toBeGreaterThan(minShare);
      }
    }
  });

  it('Earth by day keeps its blue sky (dimmed at most to half) and its sunlight; the sun reddens near the horizon', () => {
    const d = sol('earth'), s = skyOf(d)!, R = d.radius;
    for (const mu of [0.4, 0.7, 1]) {
      const k = thickAirScale(s, R, 0, mu);
      for (const x of k) expect(x).toBeGreaterThan(0.45);
      expect(k[2]).toBeGreaterThanOrEqual(k[0]);
    }
    const noon = skyTransmission(s, R, 0, 1), low = skyTransmission(s, R, 0, 0.05);
    expect(noon[1]).toBeGreaterThan(0.75);
    expect(low[2] / low[0]).toBeLessThan(noon[2] / noon[0]);
  });
});

describe('the limb glow from any air (limbOf)', () => {
  const sum = (l: NonNullable<ReturnType<typeof limbOf>>) => [0, 1, 2].map((i) => l.colour[i] + l.haze[i]);
  it('Earth: a Rayleigh-blue limb at full strength', () => {
    const l = limbOf(sol('earth'))!;
    const c = sum(l);
    expect(c[2]).toBeGreaterThan(c[1]);
    expect(c[1]).toBeGreaterThan(1.5 * c[0]);
    expect(l.colour[2]).toBeGreaterThan(0.9); // the gas's
    expect(l.k).toBeGreaterThan(1);
    expect(l.h).toBeGreaterThan(0.01);
    expect(l.h).toBeLessThan(0.03);
  });
  it("Mars: its dust's butterscotch, fainter", () => {
    const l = limbOf(sol('mars'))!;
    const c = sum(l);
    expect(c[0]).toBeGreaterThan(c[1]);
    expect(c[1]).toBeGreaterThan(c[2]);
    expect(l.haze[0]).toBeGreaterThan(10 * l.colour[0]);
    expect(l.k).toBeLessThan(1);
  });
  it('the giants: a pale haze limb (no blue gas rim), thrown forward, in a thin shell', () => {
    for (const id of ['jupiter', 'saturn', 'uranus', 'neptune']) {
      const l = limbOf(sol(id))!;
      const c = sum(l);
      expect(Math.min(...c) / Math.max(...c)).toBeGreaterThan(0.85);
      expect(Math.max(...l.colour)).toBeLessThan(0.05);
      expect(l.g).toBeGreaterThan(0.5);
      expect(l.h).toBeLessThan(0.035);
    }
  });
});
