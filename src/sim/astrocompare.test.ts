// The game's sky against the full JPL Horizons tables in data-src/astro
// (downloaded with the owner's permission; not in git). Skipped when they are
// absent. Prints the error of every body; asserts nothing beyond what
// astrofixture.test.ts asserts on its committed sample.
//
//   ASTRO_DATA=/path/to/data-src/astro npx vitest run src/sim/astrocompare.test.ts
//
// (Without ASTRO_DATA it looks in data-src/astro of this checkout.)
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { System } from './system';
import { SOL } from './sol';
import { TABLES, compareRows, parseHorizons } from './astrocheck';

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.ASTRO_DATA;
const DIR = env ? `${env.replace(/\/$/, '')}/horizons/` : new URL('../../data-src/astro/horizons/', import.meta.url).pathname;
const have: boolean = existsSync(`${DIR}moon-geo.txt`);

describe.skipIf(!have)('the sky against JPL Horizons (full tables)', () => {
  it('reports every body', () => {
    const sys = new System(SOL);
    const f = (x: number, d = 0) => x.toFixed(d).padStart(10);
    const lines = ['body          rows   rms km    max km   rms "    max "   max dlon"  max dlat"  max dr km'];
    for (const tb of TABLES) {
      const p = `${DIR}${tb.file}.txt`;
      if (!existsSync(p)) continue;
      const s = compareRows(sys, tb.body, tb.kind, parseHorizons(readFileSync(p, 'utf8')));
      lines.push(`${tb.body.padEnd(12)}${String(s.n).padStart(6)}${f(s.rmsKm, 1)}${f(s.maxKm, 1)}${f(s.rmsAs, 1)}${f(s.maxAs, 1)}${f(s.maxLonAs, 1)}${f(s.maxLatAs, 1)}${f(s.maxDistKm, 1)}`);
    }
    console.log(lines.join('\n'));
  }, 120000);
});
