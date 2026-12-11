// The levelled ground round a base, as the close-up patch draws it: no
// terraces. (Seen at Keelson Quay on Ceres: concentric straight-edged steps
// round the apron. Their cause was the patch's normals: computeVertexNormals
// averaged the skirts' vertical faces into every level's edge vertices, and
// the levels met in T-junctions, so each square level boundary was drawn as a
// shaded ledge on the flat levelled ground; and the physics had a plane to
// sphere step at the apron's edge. See worldground.ts section 6.)
import { describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { offsetLatLon, rangeBearing } from './surface';
import { APRON_RAMP, groundFor, latticePatch, systemSites } from './worldground';

declare const process: { env: Record<string, string | undefined> };
const say = (...a: unknown[]) => { if (process.env.TRACE) console.log(...a); };
const ceres = SOL.find((d) => d.id === 'ceres')!;
const sites = systemSites({ defs: SOL }).filter((s) => s.body === 'ceres');
const site = sites.find((s) => s.name.includes('Keelson')) ?? sites[0];

describe('levelled ground round a base, drawn', () => {
  const p = latticePatch(ceres, site.lat + 0.01, site.lon - 0.012, { sites, skirt: 60 });

  it('has normals straight up wherever the ground is level: none bent by skirts or level edges', () => {
    let worst = 0, n = 0;
    for (let k = 0; k < p.count; k++) {
      const x = p.positions[3 * k], y = p.positions[3 * k + 1], z = p.positions[3 * k + 2];
      const ll = { lat: p.uvs[2 * k + 1] * 180 - 90, lon: p.uvs[2 * k] * 360 - 180 };
      const d = rangeBearing(site.lat, site.lon, ll.lat, ll.lon, ceres.radius).range;
      // On the levelled sphere: outside the apron's ramp and its drop, inside the levelled reach.
      if (d < site.level.apron + APRON_RAMP + 150 || d > site.level.reach - 200) continue;
      const ux = x, uy = y, uz = z + p.r0, ul = Math.hypot(ux, uy, uz);
      const c = (p.normals[3 * k] * ux + p.normals[3 * k + 1] * uy + p.normals[3 * k + 2] * uz) / ul;
      worst = Math.max(worst, Math.acos(Math.min(1, c)) * (180 / Math.PI));
      n++;
    }
    say(`Keelson Quay: ${n} vertices on level ground (skirts included), worst normal off vertical ${worst.toFixed(4)} deg`);
    expect(n).toBeGreaterThan(500);
    expect(worst).toBeLessThan(0.05);
  });

  it('runs smoothly out from the apron: no step or ledge in the physics or the drawn ground', () => {
    const g = groundFor(ceres, sites);
    for (const bearing of [0, 37, 90, 135, 222, 300]) {
      let worstPhys = 0, worstDrawn = 0;
      const a = (bearing * Math.PI) / 180;
      const at = (d: number) => offsetLatLon(site.lat, site.lon, d * Math.sin(a), d * Math.cos(a), ceres.radius);
      const r = (d: number, f: (la: number, lo: number) => number) => {
        const q = at(d);
        return f(q.lat, q.lon);
      };
      // Second differences over 5 m (a ledge shows as a spike), from inside the apron out to the end of the levelled ground
      // (beyond it the natural ground's own relief comes back in).
      for (let d = site.level.apron - 300; d < site.level.reach - 100; d += 5) {
        const s0 = r(d - 5, g), s1 = r(d, g), s2 = r(d + 5, g);
        worstPhys = Math.max(worstPhys, Math.abs(s2 - 2 * s1 + s0));
        const t0 = r(d - 5, p.shape.radiusAt), t1 = r(d, p.shape.radiusAt), t2 = r(d + 5, p.shape.radiusAt);
        if ([t0, t1, t2].every(Number.isFinite)) worstDrawn = Math.max(worstDrawn, Math.abs(t2 - 2 * t1 + t0));
      }
      say(`Keelson Quay, bearing ${bearing}: worst bend over 5 m, physics ${worstPhys.toFixed(4)} m, drawn ${worstDrawn.toFixed(4)} m`);
      // 5 cm over 5 m is a slope change of half a degree: the drawn ground's 0.5 m drop under the base's apron disc, eased
      // over 100 m and followed by the 40-80 m cells of the outer levels. A terrace was metres.
      expect(worstPhys).toBeLessThan(0.05);
      expect(worstDrawn).toBeLessThan(0.08);
    }
  });
});
