// Stage 2 shadows: the terrain's ceilings against a brute-force march, a
// synthetic crater's shadow length (rim height / tan(elevation)), the
// cascades handing over, and the casters' frustum.
import { describe, expect, it } from 'vitest';
import {
  NO_GROUND, SOFT, TERRAIN_CASCADES, TerrainShadows, ceilingLit, marchCeiling, rasterHeights, rasterSSJob, sweepCeilings, sampleCeiling, toGrid, type Grid,
} from './terrainshadow';
import * as THREE from 'three/webgpu';
import { CASTER_MAP, CASTER_MIN_TEXELS, CASTER_SUN_FRAMES, CASTER_TALL, CasterShadows, casterLight, fitCasterFrustum, overSquare } from './castershadows';

const deg = Math.PI / 180;

/** A crater: a bowl of radius R and depth d, its rim `rim` m above the plain, falling off outside over R/2. */
function crater(R: number, depth: number, rim: number) {
  return (x: number, y: number) => {
    const r = Math.hypot(x, y) / R;
    if (r < 1) return rim - depth * (1 - r * r) + (rim * r ** 4 - rim) * 0 ; // bowl: rim at r = 1, floor at rim - depth
    return rim * Math.max(0, 1 - (r - 1) * 2);
  };
}

/** A grid mesh over [-L, L]^2 sampling h, in the patch's axes. */
function meshOf(h: (x: number, y: number) => number, L: number, n: number) {
  const pos: number[] = [], idx: number[] = [];
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const x = -L + (2 * L * i) / n, y = -L + (2 * L * j) / n;
      pos.push(x, y, h(x, y));
    }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      idx.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
    }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

describe('the rasteriser', () => {
  it('takes the highest surface in each texel, nothing outside', () => {
    const m = meshOf((x, y) => 0.01 * x + 0.02 * y, 100, 20);
    const g: Grid = { size: 64, cell: 2, cu: 0, cv: 0, ca: 1, sa: 0 };
    const h = rasterHeights(m.positions, m.indices, g);
    for (const [i, j] of [[0, 0], [10, 40], [63, 63], [32, 5]]) {
      const x = (i + 0.5 - 32) * 2, y = (j + 0.5 - 32) * 2;
      expect(h[j * 64 + i]).toBeCloseTo(0.01 * x + 0.02 * y, 4);
    }
    const far: Grid = { ...g, cu: 1000 };
    expect(rasterHeights(m.positions, m.indices, far)[0]).toBe(NO_GROUND);
  });
  it('turns the grid with the sun\'s azimuth', () => {
    const a = 30 * deg, g: Grid = { size: 16, cell: 1, cu: 0, cv: 0, ca: Math.cos(a), sa: Math.sin(a) };
    const [gx, gy] = toGrid(g, Math.cos(a) * 3, Math.sin(a) * 3); // 3 m towards the sun
    expect(gx).toBeCloseTo(11, 9);
    expect(gy).toBeCloseTo(8, 9);
  });
});

describe('ceilings', () => {
  it('match a brute-force march over random hills', () => {
    const hills = (x: number, y: number) => 30 * Math.sin(x / 137) * Math.cos(y / 153) + 6 * Math.sin((x + y) / 41); // slopes to ~0.4
    const az = 57 * deg, el = 4 * deg, ca = Math.cos(az), sa = Math.sin(az);
    const m = meshOf(hills, 1200, 600);
    const g: Grid = { size: 256, cell: 4, cu: 0, cv: 0, ca, sa };
    const h = rasterHeights(m.positions, m.indices, g);
    const rg = sweepCeilings(h, g, Math.tan(el), new Float32Array(2 * 256 * 256));
    let worst = 0, worstStep = 0;
    for (let k = 0; k < 200; k++) {
      const i = 20 + ((k * 37) % 200), j = 20 + ((k * 91) % 200);
      // Texel centre in the patch's axes.
      const u = (i + 0.5 - 128) * 4, v = (j + 0.5 - 128) * 4;
      const x = u * ca - v * sa, y = u * sa + v * ca;
      const reach = (256 - i - 0.5) * 4; // as far as the grid holds towards the sun
      const H = marchCeiling(hills, x, y, ca, sa, Math.tan(el), 0.5, reach - 2);
      const [Hg] = sampleCeiling(rg, 256, i + 0.5, j + 0.5);
      worst = Math.max(worst, Math.abs(H - Hg));
      // Marched in texel steps along the same row: the sweep's own sampling, so only the mesh's facets differ.
      worstStep = Math.max(worstStep, Math.abs(marchCeiling(hills, x, y, ca, sa, Math.tan(el), 4, reach - 2) - Hg));
    }
    expect(worstStep).toBeLessThan(0.3);
    // Continuously: the ground between texel centres is missed by at most its slope over a texel.
    expect(worst).toBeLessThan(0.4 * 4);
  });

  it('a crater rim casts a shadow rim height / tan(elevation) long', () => {
    // Plain at 0, a 2 km crater with its rim 60 m up; sun from the east (+x) at 4 deg.
    const R = 1000, rim = 60, h = crater(R, 300, rim);
    const el = 4 * deg, tanE = Math.tan(el);
    const m = meshOf(h, 3000, 1500);
    const g: Grid = { size: 1024, cell: 5, cu: 0, cv: 0, ca: 1, sa: 0 };
    const hh = rasterHeights(m.positions, m.indices, g);
    const rg = sweepCeilings(hh, g, tanE, new Float32Array(2 * 1024 * 1024));
    // West of the crater, on the plain beyond its outer slope (it falls to 0 at 1.5 R): shadowed out to where the rim's ray lands.
    const lit = (x: number) => {
      const [gx, gy] = toGrid(g, x, 0);
      const [H] = sampleCeiling(rg, 1024, gx, gy);
      return h(x, 0) > H;
    };
    // The western rim's own shadow runs from it; the rim at x = -R, so the shadow ends near x = -R - rim/tanE.
    const end = -R - rim / tanE;
    expect(lit(end + 40)).toBe(false);
    expect(lit(end - 40)).toBe(true);
    // Inside: the eastern rim shades the floor; with a 300 m deep bowl at 4 deg the floor near the eastern wall is dark.
    expect(lit(R * 0.8)).toBe(false);
    // East of the crater, facing the sun, lit.
    expect(lit(R * 1.2)).toBe(true);
  });

  it('the fine cascade takes its sunward edge from the coarse', () => {
    // A ridge 6 km sunward of a fine grid only 2 km wide still shades the ground in it.
    const ridge = (x: number) => (Math.abs(x - 6000) < 100 ? 400 : 0);
    const m = meshOf((x) => ridge(x), 20000, 2000);
    const t = new TerrainShadows('medium');
    const inp = {
      patch: { id: 'a', positions: m.positions, indices: m.indices, lat: 0, lon: 0, r0: 1 },
      sun: [Math.cos(3 * deg), 0, Math.sin(3 * deg)] as [number, number, number],
      eye: [0, 0, 50] as [number, number, number], sunAngle: 0.0093, fill: 0.04,
    };
    for (let k = 0; k < 400 && t.info().builds === 0; k++) t.update(inp, 50);
    expect(t.active).toBe(true);
    const fine = TERRAIN_CASCADES.medium[0];
    expect(fine.size * fine.cell).toBeLessThan(6000);
    // 400 m at 3 deg reaches 7.6 km: the eye's ground (6 km from the ridge) is dark, the far side of the shadow lit.
    expect(t.litAt(0, 0, 0)).toBeLessThan(0.1);
    expect(t.litAt(-3000, 0, 0)).toBeGreaterThan(0.95);
    // Points high above it are in the sun.
    expect(t.litAt(0, 0, 400)).toBeGreaterThan(0.95);
  });

  it('is off with the sun down, and remade when the sun moves', () => {
    const m = meshOf(() => 0, 2000, 10);
    const t = new TerrainShadows('low');
    const base = { patch: { id: 'a', positions: m.positions, indices: m.indices, lat: 0, lon: 0, r0: 1 }, eye: [0, 0, 10] as [number, number, number], sunAngle: 0.0093, fill: 0.04 };
    t.update({ ...base, sun: [0, Math.cos(0.2), -Math.sin(0.2)] }, 50);
    expect(t.active).toBe(false);
    for (let k = 0; k < 100 && t.info().builds < 1; k++) t.update({ ...base, sun: [Math.cos(0.1), 0, Math.sin(0.1)] }, 50);
    expect(t.info().builds).toBe(1);
    for (let k = 0; k < 100; k++) t.update({ ...base, sun: [Math.cos(0.1), 0, Math.sin(0.1)] }, 50);
    expect(t.info().builds).toBe(1); // nothing changed: not remade
    for (let k = 0; k < 100 && t.info().builds < 2; k++) t.update({ ...base, sun: [Math.cos(0.11), 0, Math.sin(0.11)] }, 50);
    expect(t.info().builds).toBe(2);
  });
});

describe('the casters\' map', () => {
  it('holds every caster whose shadow can reach the square', () => {
    for (const elDeg of [2, 5, 30, 89]) {
      const el = elDeg * deg, sun: [number, number, number] = [Math.cos(el), 0, Math.sin(el)];
      const half = CASTER_MAP.medium!.half;
      const f = fitCasterFrustum([0, 0, 0], half, sun, [0, 0, 1], 2048);
      // A mast CASTER_TALL high whose shadow tip lands at the square's far corner (towards the sun, the near side).
      const tipX = half, base = tipX + CASTER_TALL / Math.tan(el);
      for (const p of [[base, half, CASTER_TALL], [base, -half, 0], [-half, -half, 0], [half, half, 0]] as [number, number, number][]) {
        const [x, y, d] = casterLight(f, p);
        if (p[2] === 0 && p[0] === base) continue;
        expect(Math.abs(x), `${elDeg} x`).toBeLessThanOrEqual(f.half + 1e-6);
        expect(Math.abs(y), `${elDeg} y`).toBeLessThanOrEqual(f.half + CASTER_TALL + 1e-6);
        expect(d, `${elDeg} near`).toBeGreaterThan(f.near);
        expect(d, `${elDeg} far`).toBeLessThan(f.far);
      }
      expect(f.texel).toBeCloseTo((2 * half) / 2048, 9);
    }
  });
});

describe('smooth ceilings (no rows of false shadow along the sun)', () => {
  it('skipping the nearest texels matches a march that starts that far out', () => {
    const hills = (x: number, y: number) => 30 * Math.sin(x / 137) * Math.cos(y / 153) + 6 * Math.sin((x + y) / 41);
    const el = 4 * deg, tanE = Math.tan(el);
    const m = meshOf(hills, 1200, 600);
    const g: Grid = { size: 256, cell: 4, cu: 0, cv: 0, ca: 1, sa: 0, skip: 3 };
    const h = rasterHeights(m.positions, m.indices, g);
    const rg = sweepCeilings(h, g, tanE, new Float32Array(2 * 256 * 256));
    let worst = 0;
    for (let k = 0; k < 100; k++) {
      const i = 20 + ((k * 37) % 200), j = 20 + ((k * 91) % 200);
      const x = (i + 0.5 - 128) * 4, y = (j + 0.5 - 128) * 4;
      const H = marchCeiling(hills, x, y, 1, 0, tanE, 4, (256 - i - 0.5) * 4 - 2, 12);
      worst = Math.max(worst, Math.abs(H - sampleCeiling(rg, 256, i + 0.5, j + 0.5)[0]));
    }
    expect(worst).toBeLessThan(0.3);
  });

  it('bumps under a coarse texel leave no rows of shadow along the sun', () => {
    // 8 m bumps 40-50 m apart on a gentle slope: smaller than the coarse grid's 84 m texel. Their own shading is the
    // lighting's (N.L); the grid must not turn them into whole rows of dark, which drew stripes along the sun.
    const bumps = (x: number, y: number) => 8 * Math.sin(x / 13) * Math.sin(y / 17) + 0.02 * x;
    const m = meshOf(bumps, 6000, 1500);
    const tanE = Math.tan(4 * deg);
    const rowJump = (fixed: boolean) => {
      const spec = TERRAIN_CASCADES.medium[1];
      const g: Grid = { ...spec, ...(fixed ? {} : { skip: 1, ss: 1 }), size: 128, cu: 0, cv: 0, ca: Math.cos(0.3), sa: Math.sin(0.3) };
      const job = rasterSSJob(m.positions, m.indices, g);
      let r = job.next();
      while (!r.done) r = job.next();
      const rg = sweepCeilings(r.value, g, tanE, new Float32Array(2 * 128 * 128));
      const rows: number[] = [];
      for (let j = 10; j < 118; j++) {
        let d = 0, c = 0;
        for (let i = 10; i < 110; i++)
          for (const fx of [0.1, 0.4, 0.7]) {
            const gx = i + fx, gy = j + 0.5, [H, D] = sampleCeiling(rg, 128, gx, gy);
            const u = (gx - 64) * spec.cell, v = (gy - 64) * spec.cell, x = u * g.ca - v * g.sa, y = u * g.sa + v * g.ca;
            d += 1 - ceilingLit(bumps(x, y), H, D, 0.0093, Math.cos(4 * deg) ** 2, spec.cell, 0, 0.15 * spec.cell * tanE + 0.05, fixed ? SOFT * spec.cell * tanE : 0);
            c++;
          }
        rows.push(d / c);
      }
      let jump = 0;
      for (let k = 1; k < rows.length; k++) jump += Math.abs(rows[k] - rows[k - 1]);
      return jump / rows.length;
    };
    const before = rowJump(false), now = rowJump(true);
    expect(before).toBeGreaterThan(0.008); // as it was: rows differing
    expect(now).toBeLessThan(0.004);
  });

  it('averaging sub-samples gives the mean height of a texel', () => {
    const m = meshOf((x) => (Math.floor(x / 10) % 2 === 0 ? 10 : 0), 400, 400); // 10 m stripes
    const g: Grid = { size: 8, cell: 40, cu: 0, cv: 0, ca: 1, sa: 0, ss: 8 };
    const job = rasterSSJob(m.positions, m.indices, g);
    let r = job.next();
    while (!r.done) r = job.next();
    for (const v of r.value) expect(v).toBeGreaterThan(2), expect(v).toBeLessThan(8);
  });
});

describe('the casters\' map is cheap', () => {
  const stub = (calls: number[]) => ({
    getRenderTarget: () => null, getClearAlpha: () => 1, getClearColor: (c: THREE.Color) => c.set(0), setClearColor: () => {}, autoClear: true,
    setRenderTarget: () => {}, render: (sc: THREE.Scene) => calls.push(sc.children.filter((c) => c.visible).reduce((a, c) => a + ((c as THREE.InstancedMesh).isInstancedMesh ? (c as THREE.InstancedMesh).count : 1), 0)),
  }) as unknown as THREE.WebGPURenderer;
  function field() {
    const anchor = new THREE.Object3D();
    anchor.position.set(100, -50, 20);
    anchor.quaternion.setFromEuler(new THREE.Euler(0.3, -0.2, 1.1));
    const rocks = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.5, 0), new THREE.MeshStandardMaterial(), 2000);
    const mm = new THREE.Matrix4();
    let k = 0;
    for (let i = 0; i < 40; i++)
      for (let j = 0; j < 50; j++) {
        // A 2 km by 2.5 km field; rocks 1 m, and every fifth a pebble 10 cm across.
        const s = (i + j) % 5 === 0 ? 0.1 : 1;
        rocks.setMatrixAt(k++, mm.makeScale(s, s, s).setPosition(-1000 + 50 * i, -1250 + 50 * j, 0));
      }
    anchor.add(rocks);
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 10), new THREE.MeshStandardMaterial());
    tank.position.set(30, 0, 5);
    const far = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 5), new THREE.MeshStandardMaterial());
    far.position.set(-900, 600, 2);
    anchor.add(tank, far);
    anchor.updateMatrixWorld(true);
    return { anchor, rocks };
  }

  it('draws only the casters over its square, and not specks', () => {
    const { anchor } = field();
    const c = new CasterShadows('medium'), calls: number[] = [];
    const el = 20 * deg, sun: [number, number, number] = [Math.cos(el), 0, Math.sin(el)];
    c.update(stub(calls), { anchor, casters: [anchor], stamp: 0, centre: [0, 0, 0], sun, fill: 0.04 });
    // The square is 200 m across; with the reach up-sun (to +x) it spans about x -100..+400, y -100..100: rocks 50 m apart.
    expect(calls).toHaveLength(1);
    const f = c.frustum!;
    let expected = 1; // the tank
    for (let i = 0; i < 40; i++)
      for (let j = 0; j < 50; j++) {
        if ((i + j) % 5 === 0) continue; // pebbles: under CASTER_MIN_TEXELS
        if (overSquare(f, [-1000 + 50 * i, -1250 + 50 * j, 0], 0.5 * 1.0001)) expected++;
      }
    expect(calls[0]).toBe(expected);
    expect(calls[0]).toBeLessThan(60);
    expect(0.1 / f.texel).toBeLessThan(CASTER_MIN_TEXELS);
  });

  it('is drawn again only when the centre steps, the casters change, or the Sun moves (throttled)', () => {
    const { anchor } = field();
    const c = new CasterShadows('medium'), calls: number[] = [], r = stub(calls);
    const sun = (deg4: number): [number, number, number] => [Math.cos(deg4 * deg), 0, Math.sin(deg4 * deg)];
    const inp = { anchor, casters: [anchor], stamp: 0, centre: [0, 0, 0] as [number, number, number], sun: sun(4), fill: 0.04 };
    c.update(r, inp);
    for (let k = 0; k < 20; k++) {
      anchor.position.x += 3; // the camera moving: the anchor moves in the scene
      inp.centre = [k * 0.2, 0, 0]; // under a lattice step
      c.update(r, inp);
    }
    expect(calls).toHaveLength(1);
    inp.centre = [25, 0, 0];
    c.update(r, inp);
    expect(calls).toHaveLength(2);
    inp.stamp = 1;
    c.update(r, inp);
    expect(calls).toHaveLength(3);
    inp.sun = sun(4.01);
    for (let k = 0; k < CASTER_SUN_FRAMES + 2; k++) c.update(r, inp);
    expect(calls).toHaveLength(4);
    // Placed each frame by the anchor: the receivers' uniforms follow its turn.
    const right = new THREE.Vector3(...c.frustum!.right).applyQuaternion(anchor.quaternion);
    expect((c as any).u.right.value.distanceTo(right)).toBeLessThan(1e-9);
  });
});
