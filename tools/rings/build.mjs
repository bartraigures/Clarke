// Builds public/data/rings_saturn.json, the radial profile of Saturn's rings
// the game draws (src/sim/rings.ts, src/render/rings.ts), from three real
// occultation profiles in NASA's Planetary Data System, Ring-Moon Systems Node
// (public domain):
//
//   PS1P01.TAB                            Voyager 2 photopolarimeter, delta Sco, 1981-08-26,
//                                         0.264 um, 10 km (dataset VG_2801). Ring elevation 28.7 deg.
//   UVIS_HSP_2005_139_126TAU_E_TAU10KM    Cassini UVIS high-speed photometer, 126 Tau, 2005-05-19,
//                                         ultraviolet, 10 km (COUVIS_8001). Ring elevation 21.1 deg.
//   RSS_2005_123_X43_E_TAU_10KM           Cassini radio science, X band (3.6 cm), Rev 7 egress,
//                                         2005-05-03, 10 km resolution sampled every 2.5 km
//                                         (CORSS_8001). Ring elevation 23.6 deg.
//
// The raw files are not in git (5 MB). Run with the folder holding them:
//   node tools/rings/build.mjs [data-src/rings]
//
// Which profile where (all three agree on edge radii to a few km; see the
// printout at the end):
//
//   - Primary: Cassini UVIS. Cassini's radius scale is the best of the three,
//     and a stellar occultation measures the optical depth that light sees,
//     which is what the renderer needs.
//   - Dense B ring: UVIS saturates (its column "maximum detectable normal
//     optical depth" is about 1.85 there; 695 of the B ring's bins sit at the
//     limit). There the radio profile is used, scaled to optical. The radio
//     signal's coherent part loses the light diffracted by each particle as
//     well as what it blocks, so radio tau is about twice the optical tau
//     (extinction efficiency 2); wakes and geometry move the ratio a little.
//     The scale is measured, not assumed: the median UVIS / radio ratio over
//     the unsaturated B ring (about 0.47). UVIS hands over to radio smoothly
//     between 35% and 60% of UVIS's limit.
//   - UVIS bins flagged "data corrupted" (flag 64, 81,928 - 84,188 km in the
//     C ring): Voyager PPS, scaled to UVIS by their median ratio over the
//     rest of the C ring (PPS looked at the rings more steeply; the C ring
//     ratio is about 1.23).
//   - Inside 74,490 km (the C ring's inner edge) the occultations see nothing
//     above their noise: the D ring, tau about 1e-4 to 1e-3 (Hedman et al.
//     2007), is put in as 2e-4 from 66,900 km, marked dusty.
//   - Noise: values below 0.002 are set to 0 (UVIS's noise in the empty
//     gaps is about 0.002 at 10 km).
//
// Optical depth depends on viewing geometry in the A and inner B rings
// (self-gravity wakes): steeper views see more gaps between the wakes. The
// profile is that of one geometry (ring elevation about 21 - 24 deg), fine for
// a far view; R2 can add the azimuthal wake effect.
//
// Colour and particle albedo per region are not in occultation data. They
// come from published ring photometry (Cuzzi et al. 2009, "Ring particle
// composition and size distribution", in Saturn from Cassini-Huygens; Cuzzi
// et al. 2002; Nicholson et al. 2008 for colour), from memory, kept subtle:
// the C ring and Cassini Division darker and greyer, the B ring the brightest
// and most tan, the A ring slightly less tan. `albedo` is the particles'
// single-scattering albedo in visible light as the renderer's photometry uses
// it; `tint` multiplies it per colour channel; `dust` is the fraction of the
// scattering done by micron dust (strong forward scattering).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const src = process.argv[2] ?? 'data-src/rings';
const rows = (f) => readFileSync(join(src, f), 'utf8').trim().split(/\r?\n/).map((l) => l.split(',').map(Number));

const pps = rows('PS1P01.TAB').map((c) => ({ r: c[0], tau: c[3] >= 99 ? NaN : c[3], ok: c[1] !== 0 }));
const uvis = rows('UVIS_HSP_2005_139_126TAU_E_TAU10KM.TAB').map((c) => ({ r: c[0], tau: c[4], max: c[5], flag: c[11] }));
// Radio radius: column 1 plus the two corrections (improved pole, timing), as the label advises.
const rss = rows('RSS_2005_123_X43_E_TAU_10KM.TAB').map((c) => ({ r: c[0] + c[1] + c[2], tau: c[6], thr: c[8] }));

/** Linear interpolation of field `k` in a profile sorted by r; NaN outside it. */
function interp(a, r, k = 'tau') {
  if (r < a[0].r || r > a[a.length - 1].r) return NaN;
  let lo = 0, hi = a.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m].r <= r) lo = m; else hi = m; }
  const f = (r - a[lo].r) / (a[hi].r - a[lo].r);
  return a[lo][k] + (a[hi][k] - a[lo][k]) * f;
}
/** Mean of the radio profile's 2.5 km samples within a 10 km bin. */
function rssBin(r) {
  let s = 0, n = 0;
  for (let i = lowerBound(rss, r - 5); i < rss.length && rss[i].r < r + 5; i++) { s += rss[i].tau; n++; }
  return n ? s / n : NaN;
}
function lowerBound(a, r) {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m].r < r) lo = m + 1; else hi = m; }
  return lo;
}
const median = (v) => { const s = [...v].sort((x, y) => x - y); return s[s.length >> 1]; };
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

// Measured scales between the profiles.
const uvOk = (u) => u.flag === 0 && u.tau >= 0;
const ratioRadio = median(uvis.filter((u) => uvOk(u) && u.r > 92100 && u.r < 117300 && u.tau > 0.2 && u.tau < 0.5 * u.max).map((u) => u.tau / rssBin(u.r)));
const ratioPps = median(uvis.filter((u) => uvOk(u) && u.r > 74600 && u.r < 91900 && u.tau > 0.04).map((u) => u.tau / interp(pps, u.r)).filter((x) => x > 0 && isFinite(x)));

const R0 = 66900, R1 = 141400, STEP = 10;
const N = Math.round((R1 - R0) / STEP) + 1;
const C_INNER = 74490;
const tau = new Array(N);
const used = { uvis: 0, radio: 0, pps: 0, dring: 0 };
for (let i = 0; i < N; i++) {
  const r = R0 + i * STEP;
  let t;
  if (r < C_INNER - 10) { t = 2e-4; used.dring++; }
  else {
    const u = interp(uvis, r), umax = interp(uvis, r, 'max'), flagged = uvis[Math.min(uvis.length - 1, lowerBound(uvis, r))].flag !== 0;
    if (flagged || !isFinite(u) || u < -0.5) { t = interp(pps, r) * ratioPps; used.pps++; }
    else {
      const w = smooth(0.35 * umax, 0.6 * umax, u);
      const radio = rssBin(r) * ratioRadio;
      t = w > 0 && isFinite(radio) ? (1 - w) * u + w * radio : u;
      if (w > 0.5) used.radio++; else used.uvis++;
    }
    if (!isFinite(t) || t < 0.002) t = 0;
  }
  tau[i] = t;
}

// Regions: published boundaries (Colwell et al. 2009, French et al. 2016; checked against this profile's edges by
// src/sim/rings.test.ts). Albedos and tints: see the note at the top.
const regions = [
  { name: 'D ring', inner: 66900, outer: 74490, albedo: 0.5, tint: [0.98, 0.99, 1.03], dust: 1 },
  { name: 'C ring', inner: 74490, outer: 91980, albedo: 0.24, tint: [1.04, 1.0, 0.95], dust: 0.04 },
  { name: 'B ring', inner: 91980, outer: 117570, albedo: 0.7, tint: [1.08, 0.99, 0.85], dust: 0.01 },
  { name: 'Cassini Division', inner: 117570, outer: 122050, albedo: 0.3, tint: [1.04, 1.0, 0.95], dust: 0.04 },
  { name: 'A ring', inner: 122050, outer: 136770, albedo: 0.64, tint: [1.06, 0.99, 0.89], dust: 0.02 },
  { name: 'Roche Division', inner: 136770, outer: 139380, albedo: 0.5, tint: [1.0, 1.0, 1.0], dust: 0.9 },
  { name: 'F ring', inner: 139380, outer: 141400, albedo: 0.5, tint: [1.0, 1.0, 1.0], dust: 0.9 },
];
const gaps = [
  // Named gaps inside the main rings (km), for labels and tests; their edges are in the profile itself.
  { name: 'Colombo Gap', inner: 77750, outer: 77990 },
  { name: 'Maxwell Gap', inner: 87340, outer: 87610 },
  { name: 'Huygens Gap', inner: 117680, outer: 118185 },
  { name: 'Encke Gap', inner: 133423, outer: 133745 },
  { name: 'Keeler Gap', inner: 136485, outer: 136530 },
];

const fmt = (x) => (x === 0 ? 0 : Number(x.toPrecision(3)));
const out = {
  planet: 'saturn',
  about: 'Normal optical depth of Saturn\'s rings every 10 km from Saturn\'s centre, built by tools/rings/build.mjs from NASA PDS Ring-Moon Systems Node occultation profiles (VG_2801 Voyager 2 PPS delta Sco; COUVIS_8001 Cassini UVIS 126 Tau 2005-139; CORSS_8001 Cassini RSS Rev 7 X band). Public domain.',
  units: 'km',
  inner: R0,
  step: STEP,
  tau: tau.map(fmt),
  regions,
  gaps,
};
const file = 'public/data/rings_saturn.json';
writeFileSync(file, JSON.stringify(out));

// What was used, and the profiles' edges side by side.
const edge = (a, lo, hi, th) => {
  for (let i = 1; i < a.length; i++) {
    const x = a[i - 1], y = a[i];
    if (x.r < lo || y.r > hi || !isFinite(x.tau) || !isFinite(y.tau)) continue;
    if ((x.tau - th) * (y.tau - th) < 0) return Math.round(x.r + ((th - x.tau) / (y.tau - x.tau)) * (y.r - x.r));
  }
  return '-';
};
console.log(`ratios: UVIS/radio (B ring) ${ratioRadio.toFixed(3)}, UVIS/PPS (C ring) ${ratioPps.toFixed(3)}`);
console.log(`bins: ${N}; from UVIS ${used.uvis}, radio ${used.radio}, PPS ${used.pps}, D ring fill ${used.dring}`);
const mine = tau.map((t, i) => ({ r: R0 + i * STEP, tau: t }));
for (const [name, lo, hi, th] of [['C ring inner edge', 74300, 74700, 0.03], ['Encke inner', 133300, 133600, 0.15], ['Encke outer', 133600, 133900, 0.15], ['Keeler inner', 136400, 136510, 0.15], ['Keeler outer', 136510, 136650, 0.15], ['A ring outer', 136650, 136900, 0.15]]) {
  console.log(`${name.padEnd(18)} PPS ${edge(pps, lo, hi, th)}  UVIS ${edge(uvis, lo, hi, th)}  radio ${edge(rss, lo, hi, 2 * th)}  table ${edge(mine, lo, hi, th)}`);
}
console.log(`wrote ${file}: ${(readFileSync(file).length / 1024).toFixed(1)} kB`);
