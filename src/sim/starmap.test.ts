// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { type Catalogue } from './stars';
import {
  MAX_RADIUS, MIN_RADIUS, clampRadius, declutter, fade, featured, fmtLy, lyBetween, lyOf, mapStars, pick, pointSize,
  projectPoint, ringRadii, ringStep,
} from './starmap';

const cat = JSON.parse(readFileSync('public/data/stars.json', 'utf8')) as Catalogue;
cat.stars.forEach((s, i) => (s.index = i));
const star = (name: string) => cat.stars.find((s) => s.name === name)!;
const map = mapStars(cat);
const entry = (name: string) => map.stars.findIndex((s) => s?.name === name);

describe('star map positions', () => {
  it('puts stars at their real distances in light-years, and the Sun at the origin', () => {
    expect(Math.hypot(...lyOf(star('Sirius'))!)).toBeCloseTo(8.6, 1);
    expect(Math.hypot(...lyOf(star('Proxima Centauri'))!)).toBeCloseTo(4.24, 1);
    expect(map.stars[map.sol]).toBeNull();
    expect([...map.pos.slice(map.sol * 3, map.sol * 3 + 3)]).toEqual([0, 0, 0]);
    expect(map.count).toBe(cat.stars.filter((s) => s.pc !== null && s.pc > 0).length + 1);
    // Proxima and Alpha Centauri are a small fraction of a light-year apart.
    const i = entry('Proxima Centauri'), j = entry('Rigil Kentaurus');
    expect(lyBetween(map.pos.subarray(i * 3), map.pos.subarray(j * 3))).toBeLessThan(0.3);
  });

  it('draws bright stars bigger than dim ones, within limits', () => {
    expect(pointSize(1e5)).toBeGreaterThan(pointSize(25));
    expect(pointSize(25)).toBeGreaterThan(pointSize(0.001));
    expect(pointSize(1e9)).toBeLessThanOrEqual(10);
    expect(pointSize(1e-9)).toBeGreaterThanOrEqual(2);
  });
});

describe('range rings and fading', () => {
  it('chooses a 1-2-5 spacing that keeps the rings few', () => {
    expect(ringStep(3)).toBe(1);
    expect(ringStep(20)).toBe(5);
    expect(ringStep(40)).toBe(10);
    expect(ringStep(250)).toBe(50);
    expect(ringStep(500)).toBe(100);
    for (const r of [1.5, 7, 33, 120, 999, 2000]) {
      const rings = ringRadii(r);
      expect(rings.length).toBeGreaterThan(0);
      expect(rings.length).toBeLessThanOrEqual(6);
      expect(rings[rings.length - 1]).toBeLessThanOrEqual(r * 1.0001);
    }
    expect(ringRadii(20)).toEqual([5, 10, 15, 20]);
  });

  it('fades smoothly from the view radius to nothing', () => {
    expect(fade(5, 10)).toBe(1);
    expect(fade(10, 10)).toBe(1);
    expect(fade(11.25, 10)).toBeCloseTo(0.5, 5);
    expect(fade(12.5, 10)).toBe(0);
    expect(clampRadius(0.1)).toBe(MIN_RADIUS);
    expect(clampRadius(1e6)).toBe(MAX_RADIUS);
  });
});

describe('which stars are named', () => {
  it('takes the nearest to the centre, then the brightest named ones in range', () => {
    const f = featured(map, [0, 0, 0], 20, 5, 5, (i) => !!map.stars[i]?.name);
    expect(f.length).toBe(10);
    expect(f[0]).toBe(map.sol);
    expect(map.stars[f[1]]?.name).toMatch(/Proxima|Rigil|Toliman/);
    expect(new Set(f).size).toBe(f.length);
    // Every one is within range; Sirius is the brightest named star there.
    for (const i of f) expect(Math.hypot(map.pos[i * 3], map.pos[i * 3 + 1], map.pos[i * 3 + 2])).toBeLessThanOrEqual(20);
    expect(f).toContain(entry('Sirius'));
  });

  it('gives fewer when few are in range', () => {
    expect(featured(map, [0, 0, 0], 3, 30, 30, () => true)).toEqual([map.sol]);
  });
});

describe('projection and picking', () => {
  const W = 1000, H = 800;
  const cam = new THREE.PerspectiveCamera(50, W / H, 0.01, 1e5);
  cam.up.set(0, 0, 1);
  cam.position.set(0, -30, 10);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements;

  it('agrees with three.js and rejects points behind the eye', () => {
    const out = { x: 0, y: 0, depth: 0 };
    const p = new THREE.Vector3(3, 2, -1);
    expect(projectPoint(vp, p.x, p.y, p.z, W, H, out)).toBe(true);
    p.project(cam);
    expect(out.x).toBeCloseTo((p.x * 0.5 + 0.5) * W, 6);
    expect(out.y).toBeCloseTo((-p.y * 0.5 + 0.5) * H, 6);
    expect(projectPoint(vp, 0, 0, 0, W, H, out)).toBe(true);
    expect(out.x).toBeCloseTo(W / 2, 6);
    expect(out.y).toBeCloseTo(H / 2, 6);
    expect(projectPoint(vp, 0, -60, 20, W, H, out)).toBe(false);
  });

  it('picks the star under the pointer, and nothing in empty sky', () => {
    const out = { x: 0, y: 0, depth: 0 };
    const i = entry('Sirius');
    projectPoint(vp, map.pos[i * 3], map.pos[i * 3 + 1], map.pos[i * 3 + 2], W, H, out);
    expect(pick(map, vp, W, H, out.x + 3, out.y - 2, [0, 0, 0], 20)).toBe(i);
    expect(pick(map, vp, W, H, W / 2 + 1, H / 2, [0, 0, 0], 20)).toBe(map.sol);
    // A star beyond the view radius is not offered.
    expect(pick(map, vp, W, H, out.x, out.y, [0, 0, 0], 4)).not.toBe(i);
  });
});

describe('labels', () => {
  it('keeps the first of two overlapping labels only', () => {
    const keep = new Uint8Array(4);
    declutter([0, 0, 50, 14, 30, 5, 50, 14, 0, 40, 50, 14, 0, 0, 0, 0], 4, keep);
    expect([...keep]).toEqual([1, 0, 1, 0]);
  });

  it('formats distances', () => {
    expect(fmtLy(4.2465)).toBe('4.25 ly');
    expect(fmtLy(42.46)).toBe('42.5 ly');
    expect(fmtLy(1234.4)).toBe('1,234 ly');
    expect(fmtLy(0.0001)).toBe('6.3 AU');
  });
});
