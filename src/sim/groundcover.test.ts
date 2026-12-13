// The ground cover of worlds with thick air (sim/groundcover.ts): which worlds
// get one and of what kind, from their data alone; the colour model (no NaN,
// saturation capped, the map's hue kept, variation at every scale); noise
// that wraps where it must.
import { describe, expect, it } from 'vitest';
import { SOL, type BodyDef } from './sol';
import { worldOf, airClassOf } from './worldground';
import {
  COVER_SCALES, SAT_OTHER, SAT_VEGETATED, bushDensity, capSaturation, coverColour, coverNoise, coverShare, groundCover, saturationOf, snowLine,
  uvCells, wrappedNoise, type GroundCover,
} from './groundcover';

declare const process: { env: Record<string, string | undefined> };
const say = (...a: unknown[]) => { if (process.env.TRACE) console.log(...a); };
const def = (id: string) => SOL.find((d) => d.id === id)!;
const lum = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** A generated rocky world (as starsystem.ts makes them: a kind and a temperature). */
const world = (id: string, kind: string, temp: number, radius = 6.4e6): BodyDef =>
  ({ id, name: id, kind: 'planet', parent: 'x', mu: 3.98e14 * (radius / 6.371e6) ** 3, radius, color: 0x888888, surface: { kind, temp } }) as BodyDef;

describe('which worlds have a ground cover', () => {
  it('none on the airless and thin-air worlds (their ground is unchanged)', () => {
    for (const id of ['moon', 'mercury', 'mars', 'ceres', 'callisto', 'europa', 'io', 'pluto']) expect(groundCover(def(id)), id).toBeNull();
  });

  it('Earth is vegetated: from its type, temperature and air, not its name', () => {
    const c = groundCover(def('earth'))!;
    expect(c.kind).toBe('vegetated');
    expect(c.bushes).toBeGreaterThan(0);
    expect(c.rocks).toBeLessThan(1);
    expect(c.sat).toBe(SAT_VEGETATED);
    // A generated world with Earth's data gets the same cover.
    const twin = generated().find((d) => worldOf(d)?.type === 'temperate' && Math.abs((worldOf(d)!.temp ?? 0) - 288) < 15);
    expect(twin).toBeTruthy();
    expect(groundCover(twin!)!.kind).toBe('vegetated');
  });

  it('Titan arid (organic sands over ice: cold enough for liquid methane), Venus arid (its ground is not landable, but the chooser is general)', () => {
    expect(groundCover(def('titan'))!.kind).toBe('arid');
    expect(groundCover(def('venus'))!.kind).toBe('arid');
  });

  function generated(): BodyDef[] {
    const out: BodyDef[] = [];
    let k = 0;
    for (const T of [150, 230, 260, 280, 290, 300, 315, 340, 450])
      for (let i = 0; i < 12; i++) out.push(world(`gen-${T}-${i}-${k++}`, 'temperate rocky planet', T));
    return out;
  }

  it('generated worlds: the cover follows the world type and temperature', () => {
    const seen: Record<string, number> = {};
    for (const d of generated()) {
      const w = worldOf(d), c = groundCover(d);
      if (!w) continue;
      const key = `${w.type}/${airClassOf(d)}/${c?.kind ?? 'none'}`;
      seen[key] = (seen[key] ?? 0) + 1;
      if (airClassOf(d) !== 'thick') { expect(c).toBeNull(); continue; }
      expect(c).not.toBeNull();
      if ((w.type === 'temperate' || w.type === 'ocean') && w.temp >= 255 && w.temp <= 330) expect(c!.kind).toBe('vegetated');
      if (w.type === 'desert') expect(c!.kind).toBe('arid');
      if (w.type === 'ice') expect(c!.kind).toBe(w.temp >= 85 && w.temp <= 190 ? 'arid' : 'frozen'); // organic sands where methane is liquid
      if (w.type === 'airless') throw new Error('airless with thick air');
      expect(c!.sat).toBeLessThanOrEqual(SAT_VEGETATED);
    }
    say('generated covers:', JSON.stringify(seen));
    expect(Object.keys(seen).some((k) => k.endsWith('/vegetated'))).toBe(true);
    expect(Object.keys(seen).some((k) => k.endsWith('/arid'))).toBe(true);
  });
});

describe('the cover colour (as the shader)', () => {
  const kinds: [string, GroundCover][] = [
    ['earth', groundCover(def('earth'))!], ['titan', groundCover(def('titan'))!], ['venus', groundCover(def('venus'))!],
    ...['tundra', 'barren'].map((k): [string, GroundCover] => [k, { ...groundCover(def('earth'))!, kind: k as GroundCover['kind'] }]),
  ];
  // A seeded sweep of map colours, from black to white, saturated greens and browns among them.
  let h = 12345;
  const rnd = () => ((h = (Math.imul(h, 1664525) + 1013904223) >>> 0) / 4294967296);
  const maps: [number, number, number][] = [[0, 0, 0], [1, 1, 1], [0.01, 0.2, 0.005], [0.3, 0.12, 0.02], [0.05, 0.05, 0.3]];
  for (let i = 0; i < 300; i++) maps.push([rnd() ** 2, rnd() ** 2, rnd() ** 2]);

  it('never makes NaN, never negative, and keeps saturation under the cap', () => {
    let worst = 0;
    for (const [name, c] of kinds) {
      for (const m of maps) {
        const mb = m.map((x) => x * (0.6 + 0.8 * rnd()));
        const n = { large: rnd(), mid: rnd(), clump: rnd(), fine: rnd() };
        const col = coverColour(c, m, mb, n, rnd(), rnd() < 0.2 ? rnd() : 0);
        for (const x of col) {
          expect(Number.isFinite(x), `${name} ${m}`).toBe(true);
          expect(x).toBeGreaterThanOrEqual(-1e-9);
        }
        worst = Math.max(worst, saturationOf(col) - c.sat);
      }
    }
    say('worst saturation over the cap:', worst);
    expect(worst).toBeLessThan(1e-6);
  });

  it('caps saturation keeping the luminance, and leaves grey alone', () => {
    const green: [number, number, number] = [0.04, 0.3, 0.01];
    const c = capSaturation(green, 0.6);
    expect(saturationOf(c)).toBeCloseTo(0.6, 6);
    expect(lum(c)).toBeCloseTo(lum(green), 9);
    expect(c[1]).toBeGreaterThan(c[0]); // still green
    expect(capSaturation([0.2, 0.2, 0.2], 0.3)).toEqual([0.2, 0.2, 0.2]);
    expect(capSaturation([0, 0, 0], 0.3).every(Number.isFinite)).toBe(true);
  });

  it('Earth: the lifted map\'s bright green comes out a muted olive, varied, near the map\'s brightness', () => {
    const c = groundCover(def('earth'))!;
    // A rainforest map colour lifted to the floor (grounddetail.ts GROUND_FLOOR): bright, saturated green.
    const m: [number, number, number] = [0.07, 0.2, 0.035];
    expect(saturationOf(m)).toBeGreaterThan(0.8);
    const R = def('earth').radius, out: number[][] = [];
    for (let i = 0; i < 4000; i++) {
      // Points over 20 km, seen from close (footprint 2 cm).
      const x = 20e3 * (i / 4000), y = 7e3 * Math.sin(i);
      const u = 0.53 + x / (2 * Math.PI * R), v = 0.5 + y / (Math.PI * R);
      out.push(coverColour(c, m, m, coverNoise(R, u, v, x % 4096, y % 4096, 0.02, 4096), 0, 0));
    }
    const L = out.map(lum), mean = L.reduce((a, b) => a + b, 0) / L.length;
    const sd = Math.sqrt(L.reduce((a, b) => a + (b - mean) ** 2, 0) / L.length);
    const sats = out.map(saturationOf), greener = out.filter((o) => o[1] > o[0]).length / out.length;
    const browner = out.filter((o) => o[0] > o[1] * 0.97).length / out.length;
    say('earth: mean lum', mean.toFixed(3), 'map', lum(m).toFixed(3), 'sd/mean', (sd / mean).toFixed(2), 'max sat', Math.max(...sats).toFixed(2), 'green share', greener.toFixed(2), 'brownish', browner.toFixed(2));
    expect(Math.max(...sats)).toBeLessThanOrEqual(SAT_VEGETATED + 1e-9);
    expect(mean).toBeGreaterThan(0.6 * lum(m));
    expect(mean).toBeLessThan(1.3 * lum(m));
    // Varied: patches, not one flat colour.
    expect(sd / mean).toBeGreaterThan(0.12);
    // Mostly green, with dry and bare patches among it.
    expect(greener).toBeGreaterThan(0.5);
    expect(browner).toBeGreaterThan(0.01) // few bare patches: Holdfast's map is wet tropics (tuned in the browser 2026-12-12);
  });

  it('a desert and an icy world vary too (not one flat colour)', () => {
    for (const [name, c] of kinds.slice(1, 3)) {
      const m: [number, number, number] = name === 'venus' ? [0.3, 0.2, 0.1] : [0.35, 0.3, 0.2];
      const L: number[] = [];
      for (let i = 0; i < 2000; i++) {
        const x = 9 * i, y = 3e3 * Math.cos(i);
        L.push(lum(coverColour(c, m, m, coverNoise(2.5e6, 0.3 + x / 1.6e7, 0.5 + y / 8e6, x % 4096, y % 4096, 0.05, 4096), 0, 0)));
      }
      const mean = L.reduce((a, b) => a + b, 0) / L.length, sd = Math.sqrt(L.reduce((a, b) => a + (b - mean) ** 2, 0) / L.length);
      say(name, 'sd/mean', (sd / mean).toFixed(2));
      expect(sd / mean, name).toBeGreaterThan(0.08);
    }
  });

  it('steep ground is bare, a base\'s graded ground is too, snow above the snow line', () => {
    const c = groundCover(def('earth'))!;
    const n = { large: 0.5, mid: 0.5, clump: 0.5 };
    expect(coverShare(c, 0.6, n, 0)).toBeGreaterThan(0.5);
    expect(coverShare(c, 0.6, n, 1)).toBe(0);
    // The snow line falls towards the poles.
    expect(snowLine(c, 0)).toBeGreaterThan(5000);
    expect(snowLine(c, 70)).toBeLessThan(snowLine(c, 30));
    const snowy = coverColour(c, [0.07, 0.2, 0.035], [0.07, 0.2, 0.035], { ...n, fine: 0.5 }, 0, 1);
    expect(lum(snowy)).toBeGreaterThan(0.6);
    expect(SAT_OTHER).toBeLessThan(SAT_VEGETATED);
  });
});

describe('the cover noise', () => {
  it('wraps at the date line and with the detail period (no seam, no jump when the patch is rebuilt)', () => {
    const R = 6.371e6;
    const [lu, lv] = uvCells(R, COVER_SCALES.large);
    expect(Number.isInteger(lu)).toBe(true);
    for (const v of [0.2, 0.5, 0.77]) expect(wrappedNoise(0 * lu, v * lv, lu, lv)).toBeCloseTo(wrappedNoise(1 * lu, v * lv, lu, lv), 9);
    // A point's fine noise is the same whichever whole number of periods was taken off its detail coordinates.
    for (const [x, y] of [[13.7, 900.2], [4000.1, -55.5]]) {
      const a = coverNoise(R, 0.4, 0.5, x, y, 0.01, 4096), b = coverNoise(R, 0.4, 0.5, x + 4096, y - 8192, 0.01, 4096);
      expect(a.clump).toBeCloseTo(b.clump, 9);
      expect(a.fine).toBeCloseTo(b.fine, 9);
    }
  });

  it('fades the fine noise to its mean as the pixel footprint grows (no shimmer far off)', () => {
    const far = coverNoise(6.4e6, 0.4, 0.5, 123.4, 567.8, 50, 4096);
    expect(far.fine).toBe(0.5);
    expect(far.clump).toBe(0.5);
  });

  it('puts bushes where the cover is vegetation only', () => {
    const c = groundCover(def('earth'))!;
    expect(bushDensity(c, { large: 0.9, mid: 0.8, clump: 0.8 }, 0)).toBeGreaterThan(0.5 * c.bushes);
    expect(bushDensity(c, { large: 0.05, mid: 0.1, clump: 0.1 }, 0)).toBe(0);
    expect(bushDensity(groundCover(def('titan'))!, { large: 0.9, mid: 0.9, clump: 0.9 }, 0)).toBe(0);
  });
});
