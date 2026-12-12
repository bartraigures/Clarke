// Builds src/sim/cometdata.ts from the JPL files in tools/comets/raw/.
//   node tools/comets/build.mjs
//
// raw/h_<id>.txt     JPL Horizons osculating elements, heliocentric, ecliptic
//                    J2000, TDB, one row a year 2020-2070 (fetched 2026-12-12).
//                    Horizons integrates the planets' pull and the comet's
//                    non-gravitational forces, so the yearly rows carry both.
// raw/sbdb_<id>.json JPL Small-Body Database: physical data with references,
//                    and the non-gravitational parameters A1, A2, A3, DT.
//
// Refetch (per comet, e.g. 67P; "C/1995 O1" for Hale-Bopp):
//   https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND='DES=67P; CAP; NOFRAG'
//     &OBJ_DATA=NO&MAKE_EPHEM=YES&EPHEM_TYPE=ELEMENTS&CENTER='500@10'
//     &START_TIME='2020-01-01'&STOP_TIME='2071-01-01'&STEP_SIZE='365 d'
//     &REF_PLANE=ECLIPTIC&CSV_FORMAT=YES&OUT_UNITS=KM-S
//   https://ssd-api.jpl.nasa.gov/sbdb.api?sstr=67P&phys-par=1
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const raw = (f) => readFileSync(join(here, 'raw', f), 'utf8');

// What JPL does not hold, from the mission and survey literature. Sizes in km
// (full lengths of the three axes), rotation in hours, density in g/cm3.
// `measured: false` marks a density assumed (0.5 g/cm3, near 67P's measured
// 0.533 and Tempel 1's estimates); the mass then follows from the volume.
const HAND = {
  '1P': { id: 'halley', name: 'Halley', axes: [15.3, 7.2, 7.2], rot: 52.8, note: 'axes from the 1986 flybys; spin is complex (52.8 h, with 7.4 d nodding)' },
  '2P': { id: 'encke', name: 'Encke', axes: [4.8, 4.8, 4.8], rot: 11.083 },
  '9P': { id: 'tempel1', name: 'Tempel 1', axes: [7.6, 4.9, 4.9], rot: 40.7, note: 'axes from the 2005 impactor flyby' },
  '19P': { id: 'borrelly', name: 'Borrelly', axes: [8.0, 3.2, 3.2], rot: 28.0, bilobe: true, note: 'bowling-pin shape, 2001 flyby' },
  '29P': { id: 'sw1', name: 'Schwassmann–Wachmann 1', axes: [60.4, 60.4, 60.4], rot: null, note: 'rotation not known with confidence' },
  '55P': { id: 'tempeltuttle', name: 'Tempel–Tuttle', axes: [3.6, 3.6, 3.6], rot: null },
  '67P': { id: 'cg67p', name: 'Churyumov–Gerasimenko', axes: [4.1, 3.3, 1.8], small: [2.6, 2.3, 1.8], rot: 12.4043, bilobe: true, measured: true,
    note: 'two lobes (big 4.1 x 3.3 x 1.8 km, small 2.6 x 2.3 x 1.8 km); mass from GM (Patzold et al. 2016); spin after the 2015 perihelion' },
  '81P': { id: 'wild2', name: 'Wild 2', axes: [5.5, 4.0, 3.3], rot: null, note: '2004 sample-return flyby' },
  '103P': { id: 'hartley2', name: 'Hartley 2', axes: [2.33, 0.9, 0.9], rot: 18.1, bilobe: true, note: 'peanut, 2.33 km long, 2010 flyby' },
  '109P': { id: 'swifttuttle', name: 'Swift–Tuttle', axes: [26, 26, 26], rot: null },
  'C_1995_O1': { id: 'halebopp', name: 'Hale–Bopp', axes: [60, 60, 60], rot: 11.35, note: 'size uncertain (40-80 km)' },
};

const JD2000 = 2451545.0;
const out = [];
for (const [key, hand] of Object.entries(HAND)) {
  const h = raw(`h_${key}.txt`);
  const sb = JSON.parse(raw(`sbdb_${key}.json`));
  const source = /source: (JPL#[^}\s]+)/.exec(h)?.[1] ?? '';
  const body = h.split('$$SOE')[1].split('$$EOE')[0].trim().split('\n');
  // CSV columns: JDTDB, date, EC, QR(km), IN, OM, W, Tp(JD), N, MA, TA, A, AD, PR
  const rows = body.map((line) => {
    const c = line.split(',').map((s) => s.trim());
    const t = (+c[0] - JD2000) * 86400; // s since J2000 (TDB; the game's clock ignores the ~69 s to UTC)
    return [t, +c[2], +c[3] * 1e3, +c[4], +c[5], +c[6], (+c[7] - JD2000) * 86400];
  });
  const phys = Object.fromEntries((sb.phys_par ?? []).map((p) => [p.name, p]));
  const model = Object.fromEntries((sb.orbit.model_pars ?? []).map((m) => [m.name, +m.value]));
  const [a, b, c] = hand.axes.map((x) => x * 500); // semi-axes, m
  let vol = (4 / 3) * Math.PI * a * b * c;
  if (hand.small) { const [p, q, r] = hand.small.map((x) => x * 500); vol += (4 / 3) * Math.PI * p * q * r; }
  const G = 6.6743e-11;
  const gm = phys.GM ? +phys.GM.value * 1e9 : null; // km3/s2 -> m3/s2
  const density = phys.density ? +phys.density.value : 0.5;
  const mass = gm ? gm / G : density * 1000 * vol;
  out.push({
    id: hand.id, name: hand.name, designation: sb.object.fullname, jpl: source,
    axesKm: hand.axes, ...(hand.small ? { smallLobeKm: hand.small } : {}), bilobe: !!hand.bilobe,
    diameterKm: phys.diameter ? +phys.diameter.value : null,
    rotHours: hand.rot, albedo: phys.albedo ? +phys.albedo.value : 0.04,
    density, densityMeasured: !!phys.density, mass: +mass.toPrecision(3),
    M1: phys.M1 ? +phys.M1.value : null, K1: phys.K1 ? +phys.K1.value : null,
    nongrav: { A1: model.A1 ?? 0, A2: model.A2 ?? 0, A3: model.A3 ?? 0, DT: model.DT ?? 0 },
    refs: Object.fromEntries(Object.entries(phys).map(([k, p]) => [k, p.ref])),
    note: hand.note ?? '',
    elements: rows,
  });
}

const ts = `// GENERATED by tools/comets/build.mjs from JPL Horizons and the JPL Small-Body
// Database (fetched 2026-12-12). Do not edit by hand; edit the build script.
//
// elements: one row a year, 2020-2070, osculating heliocentric elements in the
// ecliptic J2000 frame from Horizons (planets' pull and the comet's own
// outgassing already integrated in):
//   [t (s since J2000), e, q (m), i (deg), node (deg), argument of perihelion (deg), time of perihelion (s since J2000)]
// nongrav: Marsden's A1, A2, A3 (au/d^2) and DT (days) as JPL fitted them; for
// reference, as the rows already include their effect.

export interface CometData {
  id: string;
  name: string;
  designation: string;
  /** Horizons orbit solution used. */
  jpl: string;
  /** Full lengths of the nucleus's three axes, km (the big lobe for a two-lobed nucleus). */
  axesKm: [number, number, number];
  smallLobeKm?: [number, number, number];
  bilobe: boolean;
  /** JPL's effective diameter, km, where it has one. */
  diameterKm: number | null;
  /** Rotation period, hours; null where it is not known. */
  rotHours: number | null;
  albedo: number;
  /** Bulk density, g/cm3; assumed 0.5 unless densityMeasured. */
  density: number;
  densityMeasured: boolean;
  /** kg. */
  mass: number;
  /** Total-magnitude law m = M1 + 5 log10(delta) + K1 log10(r). */
  M1: number | null;
  K1: number | null;
  nongrav: { A1: number; A2: number; A3: number; DT: number };
  refs: Record<string, string>;
  note: string;
  elements: [number, number, number, number, number, number, number][];
}

export const COMET_DATA: CometData[] = ${JSON.stringify(out, null, 1).replace(/\[\n\s+([-\d.e+]+),\n\s+([-\d.e+]+),\n\s+([-\d.e+]+)(,\n\s+([-\d.e+]+),\n\s+([-\d.e+]+),\n\s+([-\d.e+]+),\n\s+([-\d.e+]+))?\n\s+\]/g,
  (m) => m.replace(/\s+/g, ''))};
`;
writeFileSync(join(here, '../../src/sim/cometdata.ts'), ts);
console.log(`wrote ${out.length} comets, ${out.reduce((n, c) => n + c.elements.length, 0)} element rows`);
