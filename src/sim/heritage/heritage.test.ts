// Every heritage site (sim/heritage): data with sources, placed where the
// sources put it, set on the ground, its craters in the physics' ground, its
// prints on its drawn discs, its warnings and obstacles, its views. The
// checks run over every site in SITES, so a new site's data is tested as soon
// as it is listed.
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { elementsFromState, vec3 } from '../kepler';
import { heightMapGround } from '../landings';
import { Ship } from '../ship';
import { SOL } from '../sol';
import { System, type Body } from '../system';
import { bodyFrame, enu, pointFrame, rangeBearing, toFixedAxes, type HeightMap } from '../surface';
import { SurfacePilot, parkedAt } from '../surfacepilot';
import { groundFor } from '../worldground';
import { rocksNear } from '../rockfield';
import { TRANQUILITY } from '../apollo11';
import {
  SITES, eyeAwayFromSun, findView, siteSun, heritageCaution, heritageNear, heritageObstacle, heritageRelief, inHeritageDisc, siteAt, siteById, viewNames,
} from './index';
import { seat } from './site';
import { craterHeight } from './geom';

const T0 = 3.1e8;
const sys = new System(SOL);
sys.update(T0);
const moon = sys.get('moon');
const MU = moon.def.mu, R = moon.def.radius;
const info = JSON.parse(readFileSync(new URL('../../../public/textures/moon_height.json', import.meta.url), 'utf8'));
const bin = readFileSync(new URL('../../../public/textures/moon_height.bin', import.meta.url));
const MAP: HeightMap = { ...info, data: new Uint16Array(bin.buffer, bin.byteOffset, bin.length / 2) };
const GROUND = heightMapGround(moon.def, MAP);
const PLAIN = groundFor(moon.def, []);

const A12 = siteById('apollo12')!, A14 = siteById('apollo14')!;

describe('the list of sites', () => {
  it('has Tranquility Base first (the same worked-out site as sim/apollo11.ts), then Apollo 12 and 14', () => {
    expect(SITES[0]).toBe(TRANQUILITY);
    expect(SITES.map((s) => s.id)).toEqual(expect.arrayContaining(['apollo11', 'apollo12', 'apollo14']));
    expect(new Set(SITES.map((s) => s.id)).size).toBe(SITES.length);
  });

  it('puts the descent stages where LROC puts them', () => {
    expect(A12.lat).toBeCloseTo(-3.0128, 4);
    expect(A12.lon).toBeCloseTo(336.5781 - 360, 4);
    expect(A14.lat).toBeCloseTo(-3.64589, 5);
    expect(A14.lon).toBeCloseTo(342.52806 - 360, 5);
    // The game's height map (about 4 km a sample, with generated detail) within some tens of metres of LROC's elevations
    // (Fra Mauro's ridges are smoothed away: 51 m out at Antares).
    expect(Math.abs(PLAIN(A12.lat, A12.lon) - (R - 1422))).toBeLessThan(40);
    expect(Math.abs(PLAIN(A14.lat, A14.lon) - (R - 1062))).toBeLessThan(80);
  });

  it('puts Surveyor 3, the ALSEPs and the Apollo 14 LRRR where LROC and laser ranging put them', () => {
    const near = (site: typeof A12, id: string, lat: number, lon: number) => {
      const o = site.objectById(id)!, ll = site.latLon(o.x, o.y);
      return rangeBearing(ll.lat, ll.lon, lat, lon, site.R).range;
    };
    expect(near(A12, 'surveyor3', -3.0162, 336.582 - 360)).toBeLessThan(0.5);
    expect(near(A12, 'alsep12', -3.0098, 336.5751 - 360)).toBeLessThan(0.5);
    expect(near(A12, 'pse12', -3.0099, 336.5752 - 360)).toBeLessThan(0.5);
    expect(near(A14, 'alsep14', -3.64419, 342.52232 - 360)).toBeLessThan(0.5);
    expect(near(A14, 'pse14', -3.64408, 342.52233 - 360)).toBeLessThan(0.5);
    expect(near(A14, 'lrrr14', -3.64422, -17.4788)).toBeLessThan(0.5);
    // Surveyor 3 some 157 m south-east of Intrepid; the Apollo 14 ALSEP some 180 m west of Antares.
    const s3 = A12.objectById('surveyor3')!;
    expect(Math.hypot(s3.x, s3.y)).toBeGreaterThan(150);
    expect(Math.hypot(s3.x, s3.y)).toBeLessThan(165);
    const cs = A14.objectById('alsep14')!;
    expect(Math.hypot(cs.x, cs.y)).toBeGreaterThan(170);
    expect(Math.hypot(cs.x, cs.y)).toBeLessThan(190);
  });
});

for (const site of SITES) {
  describe(`${site.name} (${site.id})`, () => {
    const { groundZ } = site.frameOn(GROUND);

    it('has its data in order: sources everywhere, unique ids, at least one disc, a descent stage at the origin', () => {
      expect(site.data.anchor.source.length).toBeGreaterThan(10);
      expect(site.data.sources.length).toBeGreaterThan(0);
      const ids = site.objects.map((o) => o.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const o of site.objects) {
        expect(o.source.length, o.id).toBeGreaterThan(5);
        expect(o.contacts.length, o.id).toBeGreaterThan(0);
      }
      expect(site.discs.length).toBeGreaterThan(0);
      for (const d of site.discs) expect(d.radius).toBeLessThanOrEqual(100);
      const ds = site.objects.find((o) => o.kind === 'descent-stage')!;
      expect(ds.x).toBe(0);
      expect(ds.y).toBe(0);
      // Latitude and longitude and back.
      for (const [x, y] of [[0, 0], [150, -120], [-200, 50], [-2300, 0]]) {
        const ll = site.latLon(x, y), p = site.xy(ll.lat, ll.lon);
        expect(p.x).toBeCloseTo(x, 6);
        expect(p.y).toBeCloseTo(y, 6);
      }
    });

    it('sets every object on the ground: contacts within 2 cm, no steeper than it may stand', () => {
      for (const obj of site.objects) {
        const sink = obj.sink ?? 0;
        const p = seat(obj, groundZ, sink);
        if (obj.tilt) {
          // A measured lean: no contact under the ground, the lowest touching, the rest clear by no more than 30 cm.
          const gap = p.contacts.map((c) => c[2] + sink - groundZ(c[0], c[1]));
          expect(Math.min(...gap), obj.id).toBeCloseTo(0, 6);
          expect(Math.max(...gap), obj.id).toBeLessThan(0.3);
          expect((Math.acos(p.up[2]) * 180) / Math.PI, obj.id).toBeCloseTo(obj.tilt.deg, 6);
        } else {
          // (Four feet on uneven ground do not all meet one plane: a descent stage or a rover within 4 cm.)
          const tol = obj.contacts.length > 3 && !obj.small && (obj.kind === 'descent-stage' || obj.kind === 'lrv') ? 0.04 : 0.02;
          for (const c of p.contacts) expect(Math.abs(c[2] + sink - groundZ(c[0], c[1])), obj.id).toBeLessThan(tol);
        }
        expect(p.up[2], obj.id).toBeGreaterThan(Math.cos(((obj.maxTilt ?? 6) * Math.PI) / 180));
      }
    });

    it('keeps everything but small things on a drawn disc', () => {
      for (const o of site.objects) {
        if (o.small) continue;
        expect(site.discs.some((d) => Math.hypot(o.x - d.x, o.y - d.y) < d.radius - 5), o.id).toBe(true);
      }
    });

    it('presses its craters into the physics ground, and nothing far from them', () => {
      for (const c of site.craters) {
        const ll = site.latLon(c.x, c.y);
        // Its floor, plus whatever its neighbours' ejecta add there.
        const others = site.craters.filter((q) => q !== c).reduce((h, q) => h + craterHeight(q, Math.hypot(c.x - q.x, c.y - q.y)), 0);
        const levelled = site.level(ll.lat, ll.lon, PLAIN(ll.lat, ll.lon), PLAIN(site.lat, site.lon));
        expect(GROUND(ll.lat, ll.lon) - levelled, c.name).toBeCloseTo(-c.depth + others + site.channelsAt(c.x, c.y), 3);
      }
      const far = site.latLon(4000, 4000);
      expect(heritageRelief('moon', far.lat, far.lon)).toBe(0);
      expect(Math.abs(craterHeight(site.craters[0], site.craters[0].radius * 2.6))).toBe(0);
    });

    it('walks prints only on its discs, the same every time, none on the experiments', () => {
      const prints = site.bootPrints();
      expect(prints.length).toBeGreaterThan(300);
      expect(site.bootPrints()).toBe(prints);
      for (const p of prints) expect(site.discs.some((d) => Math.hypot(p.x - d.x, p.y - d.y) < d.radius - 1)).toBe(true);
      for (const c of site.data.printClear ?? []) for (const p of prints) expect(Math.hypot(p.x - c.x, p.y - c.y)).toBeGreaterThan(c.r);
    });

    it('warns of a landing inside its zone, names itself, and is silent outside', () => {
      const ins = site.latLon(300, -400), outs = site.latLon(site.keepOut + 100, 0);
      expect(heritageCaution('moon', ins.lat, ins.lon)).toMatch(new RegExp(`Warning.*${site.name}.*heritage zone`));
      expect(heritageCaution('moon', outs.lat, outs.lon)).toBeNull();
      expect(heritageCaution('mars', site.lat, site.lon)).toBeNull();
      expect(siteAt('moon', ins.lat, ins.lon)).toBe(site);
      const n = heritageNear('moon', ins.lat, ins.lon)!;
      expect(n.site).toBe(site);
      expect(n.range).toBeCloseTo(500, -1);
    });

    it('counts coming down on its descent stage as a crash, not open ground beside it', () => {
      expect(heritageObstacle('moon', site.lat, site.lon)).toMatch(/descent stage/);
      for (const o of site.objects.filter((q) => q.obstacle)) {
        const ll = site.latLon(o.x + 0.5, o.y);
        expect(heritageObstacle('moon', ll.lat, ll.lon), o.id).toBe(o.name);
      }
      const ll = site.latLon(-30, 30);
      expect(heritageObstacle('moon', ll.lat, ll.lon)).toBeNull();
    });

    it('keeps generated rocks off its discs', () => {
      for (const d of site.discs) {
        const c = site.latLon(d.x, d.y);
        expect(inHeritageDisc('moon', c.lat, c.lon)).toBe(true);
        expect(rocksNear(moon.def, [], c.lat, c.lon, d.radius).length).toBe(0);
      }
    });

    it('has a view of its descent stage and of every object', () => {
      const v = site.views();
      expect(v[site.id]).toBeDefined();
      for (const o of site.objects) if (o.kind !== 'descent-stage') expect(v[o.id], o.id).toBeDefined();
      expect(findView(`${site.id}:${site.id}`)!.site).toBe(site);
    });
  });
}

describe('levelling', () => {
  it('lays the Apollo 12 and 14 ground to the measured elevations: the ALSEPs within a few m of the LM level, gently sloped', () => {
    for (const [site, id, dz] of [[A12, 'alsep12', 0], [A14, 'alsep14', -2]] as const) {
      const o = site.objectById(id)!, ll = site.latLon(o.x, o.y);
      // The level itself (less the craters' bowls and ejecta: Intrepid stands on Surveyor crater's).
      const lev = (la: number, lo: number) => GROUND(la, lo) - heritageRelief('moon', la, lo);
      const rise = lev(ll.lat, ll.lon) - lev(site.lat, site.lon);
      expect(Math.abs(rise - dz), id).toBeLessThan(1);
      expect(Math.hypot(...site.tilt)).toBeLessThan(0.03);
    }
    // Tranquility Base: not levelled (its ground as it always was).
    expect(TRANQUILITY.data.level).toBeUndefined();
    const far = A14.latLon(2000, 0);
    expect(GROUND(far.lat, far.lon)).toBeCloseTo(PLAIN(far.lat, far.lon) + heritageRelief('moon', far.lat, far.lon), 6);
  });
});

describe('Surveyor crater', () => {
  it('holds Surveyor 3 on its eastern inner wall, standing on some 10 deg of slope', () => {
    const c = A12.craters.find((q) => q.name === 'Surveyor crater')!, s3 = A12.objectById('surveyor3')!;
    const r = Math.hypot(s3.x - c.x, s3.y - c.y);
    expect(r).toBeLessThan(c.radius * 0.7);
    expect(s3.x).toBeGreaterThan(c.x);
    const { groundZ } = A12.frameOn(GROUND);
    const tilt = (Math.acos(seat(s3, groundZ).up[2]) * 180) / Math.PI;
    expect(tilt).toBeGreaterThan(5);
    expect(tilt).toBeLessThan(16);
    // Intrepid stands outside the rim, on its north-west.
    expect(Math.hypot(c.x, c.y)).toBeGreaterThan(c.radius);
  });
});

describe('views by name', () => {
  it('finds bare names, Tranquility Base first, and site-prefixed ones', () => {
    expect(findView('surveyor3')!.site).toBe(A12);
    expect(findView('met')!.site).toBe(A14);
    expect(findView('flag')!.site).toBe(TRANQUILITY);
    expect(findView('eagle')!.site).toBe(TRANQUILITY);
    expect(findView('apollo12')!.site).toBe(A12);
    expect(findView('apollo12:flag12')!.view.what).toMatch(/flag/);
    expect(findView('apollo14:psep')).toBeNull();
    expect(findView('nonsense')).toBeNull();
    const names = viewNames();
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('the landing autopilot', () => {
  function inOrbitOver(lat: number, lon: number): Ship {
    const t = T0, f = bodyFrame(moon, t), site = pointFrame(moon, lat, lon, R, t);
    const x = { ...site.up }, y0 = f.z;
    const e = { x: y0.y * x.z - y0.z * x.y, y: y0.z * x.x - y0.x * x.z, z: y0.x * x.y - y0.y * x.x };
    const ro = R + 50e3, vc = Math.sqrt(MU / ro), a = -2.2, c = Math.cos(a), s = Math.sin(a);
    const r = vec3((x.x * c + e.x * s) * ro, (x.y * c + e.y * s) * ro, (x.z * c + e.z * s) * ro);
    const v = vec3((-x.x * s + e.x * c) * vc, (-x.y * s + e.y * c) * vc, (-x.z * s + e.z * c) * vc);
    const ship = new Ship(moon, elementsFromState(r, v, MU, t), t);
    ship.groundOf = (b: Body) => (b === moon ? GROUND : null);
    ship.obstacle = (b, la, lo) => parkedAt(b, la, lo) ?? heritageObstacle(b, la, lo);
    return ship;
  }

  it('flies to an aim inside the Apollo 12 and 14 zones (with a warning, never a refusal)', () => {
    for (const site of [A12, A14]) {
      const ll = site.latLon(200, 200);
      expect(() => SurfacePilot.land(inOrbitOver(site.lat, site.lon), moon, { kind: 'point', lat: ll.lat, lon: ll.lon })).not.toThrow();
      expect(heritageCaution('moon', ll.lat, ll.lon)).toMatch(site.name);
    }
  });
});

describe('views and the sun', () => {
  const sun = sys.get('sun');
  const a14 = siteById('apollo14')!;
  // A morning at Apollo 14: the sun 30 deg up and climbing (what space.apollo.daylight(30) gives).
  const elev = (t: number) => { sys.update(t); return siteSun(moon, sun, a14, t).up; };
  let tm = NaN;
  for (let t = T0, prev = elev(T0); t < T0 + 32 * 86400; t += 1800) {
    const e = elev(t);
    if (prev < 0.5 && e >= 0.5) { tm = t; break; }
    prev = e;
  }

  it('puts the sun at its real bearing: in the east in the morning, matching the body-fixed sum', () => {
    expect(Number.isFinite(tm)).toBe(true);
    sys.update(tm);
    const s = siteSun(moon, sun, a14, tm);
    expect(s.east).toBeGreaterThan(0.7);
    // Independently: the sun's direction in body-fixed axes against the body-fixed east, north, up.
    const f = bodyFrame(moon, tm), l = enu(a14.lat, a14.lon);
    const v = toFixedAxes(f, { x: sun.pos.x - moon.pos.x, y: sun.pos.y - moon.pos.y, z: sun.pos.z - moon.pos.z });
    const m = Math.hypot(v.x, v.y, v.z);
    const dot = (a: { x: number; y: number; z: number }) => (v.x * a.x + v.y * a.y + v.z * a.z) / m;
    expect(s.east).toBeCloseTo(dot(l.east), 3);
    expect(s.north).toBeCloseTo(dot(l.north), 3);
    expect(s.up).toBeCloseTo(dot(l.up), 3);
    sys.update(T0);
  });

  it('turns a view that looks into the sun so the sun is behind the camera (flag14 after daylight(30))', () => {
    sys.update(tm);
    const s = siteSun(moon, sun, a14, tm);
    sys.update(T0);
    const v = findView('flag14')!.view;
    // Every way round: whatever bearing the view is written for, the result never looks within 60 deg of the sun.
    for (let deg = 0; deg < 360; deg += 15) {
      const c = Math.cos((deg * Math.PI) / 180), sn = Math.sin((deg * Math.PI) / 180);
      const dx = v.eye[0] - v.look[0], dy = v.eye[1] - v.look[1];
      const eye: [number, number] = [v.look[0] + c * dx - sn * dy, v.look[1] + sn * dx + c * dy];
      const r = eyeAwayFromSun(eye, [v.look[0], v.look[1]], s);
      const lx = v.look[0] - r.eye[0], ly = v.look[1] - r.eye[1];
      expect((lx * s.east + ly * s.north) / (Math.hypot(lx, ly) * Math.hypot(s.east, s.north))).toBeLessThanOrEqual(0.5 + 1e-9);
      expect(Math.hypot(lx, ly)).toBeCloseTo(Math.hypot(dx, dy), 6);
    }
    // The sun down: left as written.
    expect(eyeAwayFromSun([0, 0], [10, 0], { east: 1, north: 0, up: -0.1 }).turned).toBe(false);
  });
});
