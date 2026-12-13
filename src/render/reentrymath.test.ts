import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import {
  GLOW_REF, blackbodyLuminance, blackbodyRgb, blackbodyXY, faceWeights, planckianXY, sheathLevel, shockDensityRatio, skinGlow,
  stagnationTemp, standoff, wakeLength, gasLook, bodyField, shockBody, shockShell, stagnationPoint, SHELL_CAP, SHELL_ROWS,
  type ShockBody, type ShockShell, type Vec3,
} from './reentrymath';
import { buildAirLander } from './ships/airlander';
import { buildPacket } from './ships/packet';
import { createReentry } from './reentry';
import { LIGHTER, LIGHTER_AERO } from '../sim/shipclass';

// The Planckian locus in CIE 1931 (x, y), from the CIE tables (Wyszecki and Stiles).
const LOCUS: [number, number, number][] = [
  [1000, 0.6528, 0.3444],
  [1500, 0.5857, 0.3931],
  [2000, 0.5267, 0.4133],
  [3000, 0.4369, 0.4041],
  [6500, 0.3135, 0.3237],
];

describe('blackbody colour', () => {
  test('the glow colour sits on the Planckian locus (1,000 K and 1,500 K within 0.002)', () => {
    for (const [T, x, y] of LOCUS) {
      const [px, py] = planckianXY(T);
      expect(Math.abs(px - x)).toBeLessThan(0.002);
      expect(Math.abs(py - y)).toBeLessThan(0.002);
    }
  });
  test('the spectral integration agrees with it to the fit\'s accuracy', () => {
    for (const [T, x, y] of LOCUS) {
      const [sx, sy] = blackbodyXY(T);
      expect(Math.abs(sx - x)).toBeLessThan(0.015);
      expect(Math.abs(sy - y)).toBeLessThan(0.015);
    }
  });
  test('dull red at 900 K, orange at 1,200-1,600 K, yellowing above, white at 6,500 K', () => {
    const c9 = blackbodyRgb(900), c12 = blackbodyRgb(1200), c16 = blackbodyRgb(1600), c20 = blackbodyRgb(2000), c65 = blackbodyRgb(6500);
    expect(c9[0]).toBe(1);
    expect(c9[1]).toBeLessThan(0.03);
    expect(c9[2]).toBe(0);
    expect(c12[1]).toBeGreaterThan(c9[1]);
    expect(c16[1]).toBeGreaterThan(c12[1]);
    expect(c20[1]).toBeGreaterThan(c16[1]);
    for (const k of c65) expect(k).toBeGreaterThan(0.9);
  });
  test('luminance climbs far faster than T^4 (why the glow is exposed for, not absolute)', () => {
    const r = blackbodyLuminance(1600) / blackbodyLuminance(800);
    expect(r).toBeGreaterThan(1e5);
    // A 1,000 K skin is a few cd/m^2; a 1,500 K one some thousands.
    expect(blackbodyLuminance(1000)).toBeGreaterThan(0.5);
    expect(blackbodyLuminance(1000)).toBeLessThan(20);
    expect(blackbodyLuminance(1500)).toBeGreaterThan(2e3);
  });
});

describe('glow scaling', () => {
  test('skin: zero below 650 K, monotonic, sigma T^4 above 900 K, 1 at 1,600 K', () => {
    expect(skinGlow(250)).toBe(0);
    expect(skinGlow(650)).toBe(0);
    let prev = 0;
    for (let T = 600; T <= 2500; T += 25) {
      const g = skinGlow(T);
      expect(g).toBeGreaterThanOrEqual(prev);
      prev = g;
    }
    expect(skinGlow(GLOW_REF)).toBeCloseTo(1, 6);
    expect(skinGlow(1200) / skinGlow(1600)).toBeCloseTo((1200 / 1600) ** 4, 6);
    expect(skinGlow(800)).toBeGreaterThan(0.01);
  });
  test('shock layer: zero below 10 kW/m^2 or in slow gas, monotonic in the heat rate', () => {
    expect(sheathLevel(5e3, 2e4)).toBe(0);
    expect(sheathLevel(1e6, 2000)).toBe(0);
    let prev = 0;
    for (let q = 1e3; q < 1e7; q *= 1.3) {
      const s = sheathLevel(q, 2e4);
      expect(s).toBeGreaterThanOrEqual(prev);
      prev = s;
    }
    expect(sheathLevel(200e3, 2e4)).toBeGreaterThan(0.8);
    expect(sheathLevel(200e3, 2e4)).toBeLessThan(1.2);
  });
  test('stagnation temperature: Earth entry hot enough to glow, the Packet at Titan not', () => {
    expect(stagnationTemp(250, 7000, 1.4, 0.029)).toBeGreaterThan(20000);
    expect(stagnationTemp(94, 1300, 1.4, 0.028)).toBeLessThan(1000);
  });
  test('wake: none under 100 kW/m^2, longer with heat, at most 1.5 km', () => {
    expect(wakeLength(50e3)).toBe(0);
    expect(wakeLength(300e3)).toBeGreaterThan(wakeLength(150e3));
    expect(wakeLength(3e6)).toBeGreaterThan(wakeLength(300e3));
    expect(wakeLength(1e9)).toBeLessThanOrEqual(1500);
  });
  test('gas colours: Venus has its own; Mars and Titan by gas', () => {
    expect(gasLook('venus', 'co2')).not.toBe(gasLook('mars', 'co2'));
    expect(gasLook('titan', 'n2').lo).toBe(0x7f6cff);
  });
});

describe('bow-shock stand-off', () => {
  test('Delta = 0.8 r_n rho_inf / rho_s', () => {
    expect(shockDensityRatio(1e6, 1.4)).toBeCloseTo(6, 3);
    expect(standoff(10, 2)).toBeCloseTo((0.8 * 10) / shockDensityRatio(2, 1.4), 9);
  });
  test('about 0.1 r_n when hypersonic; wider when slower', () => {
    const d = standoff(10, 25) / 10;
    expect(d).toBeGreaterThan(0.08);
    expect(d).toBeLessThan(0.1);
    expect(standoff(10, 2)).toBeGreaterThan(2.5 * standoff(10, 25));
    let prev = Infinity;
    for (let M = 1.2; M < 40; M *= 1.2) {
      const s = standoff(10, M);
      expect(s).toBeLessThanOrEqual(prev + 1e-12);
      prev = s;
    }
  });
});

describe('face mask', () => {
  test('orientation in her axes (+X nose, +Z keel-up)', () => {
    const tailFirst: [number, number, number] = [-1, 0, 0];
    expect(faceWeights([-1, 0, 0], tailFirst).tail).toBe(1);
    expect(faceWeights([1, 0, 0], tailFirst).nose).toBe(1);
    expect(faceWeights([1, 0, 0], tailFirst).tail).toBe(0);
    // The keel, belly-first, takes the belly's glow; seen from the lee side it does not.
    expect(faceWeights([0, 0, -1], [0, 0, -1]).belly).toBe(1);
    expect(faceWeights([0, 0, -1], [0, 0, 1]).belly).toBe(0);
    expect(faceWeights([0, 1, 0], [0, 1, 0]).side).toBe(1);
    expect(faceWeights([0, 1, 0], [0, 1, 0]).belly).toBe(0);
    // An aft-facing ledge half way along her is not her tail; one at her stern is.
    expect(faceWeights([-1, 0, 0], tailFirst, 0, -50, 50).tail).toBe(0);
    expect(faceWeights([-1, 0, 0], tailFirst, -48, -50, 50).tail).toBe(1);
    expect(faceWeights([1, 0, 0], tailFirst, 0, -50, 50).nose).toBe(0);
  });

  /** Area-weighted mean tail weight of the triangles of a model whose centres satisfy `pick` (positions in her axes, metres). */
  function tailShare(root: THREE.Object3D, x0: number, x1: number, pick: (p: THREE.Vector3) => boolean, mesh = /./): number {
    root.updateMatrixWorld(true);
    const re = mesh;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), m = new THREE.Vector3();
    let sum = 0, area = 0;
    root.traverseVisible((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !re.test(mesh.name)) return;
      const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
      const pos = g.attributes.position;
      for (let i = 0; i + 2 < pos.count; i += 3) {
        a.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        b.fromBufferAttribute(pos, i + 1).applyMatrix4(mesh.matrixWorld);
        c.fromBufferAttribute(pos, i + 2).applyMatrix4(mesh.matrixWorld);
        m.copy(a).add(b).add(c).divideScalar(3);
        if (!pick(m)) continue;
        n.subVectors(b, a).cross(c.clone().sub(a));
        const A = n.length() / 2;
        if (!(A > 0)) continue;
        n.normalize();
        // Outward: the shell faces away from her axis or her ends (the face plate faces -X).
        sum += A * faceWeights([n.x, n.y, n.z], [-1, 0, 0], m.x, x0, x1).tail;
        area += A;
      }
    });
    return area > 0 ? sum / area : NaN;
  }

  test('the lighter\'s base, her shield face, is her tail; her white upper hull is not', () => {
    const g = new THREE.Group().add(buildAirLander());
    const x0 = -LIGHTER.base; // her shield's face
    // The ablative face plate (the engine bays' walls and bells set into it aside).
    expect(tailShare(g, x0, x0 + 37.3, (p) => Math.abs(p.x - x0) < 0.3 && Math.hypot(p.y, p.z) < 7, /ablator/)).toBeGreaterThan(0.95);
    expect(tailShare(g, x0, x0 + 37.3, (p) => p.x > x0 + 15 && p.x < x0 + 30 && Math.hypot(p.y, p.z) > 2)).toBeLessThan(0.05);
  });

  test('the Packet\'s nose half carries no tail glow', () => {
    const g = new THREE.Group().add(buildPacket({ numeral: '27', seed: 3 }));
    expect(tailShare(g, -57, 57, (p) => p.x > 0 && p.x < 50)).toBeLessThan(0.05);
  });

  test('patching a model gives her own copies of the hull materials, once', () => {
    const host = new THREE.Group();
    const a = buildAirLander(), b = buildAirLander();
    host.add(a);
    const r = createReentry(host);
    const before = new Set<THREE.Material>();
    b.traverse((o) => { if ((o as THREE.Mesh).isMesh) before.add((o as THREE.Mesh).material as THREE.Material); });
    r.patchModel(host);
    const once = new Set<THREE.Material>();
    a.traverse((o) => { if ((o as THREE.Mesh).isMesh) once.add((o as THREE.Mesh).material as THREE.Material); });
    r.patchModel(host);
    const twice = new Set<THREE.Material>();
    a.traverse((o) => { if ((o as THREE.Mesh).isMesh) twice.add((o as THREE.Mesh).material as THREE.Material); });
    expect([...twice]).toEqual([...once]);
    const patched = [...once].filter((m) => m.userData.heatPatched);
    expect(patched.length).toBeGreaterThan(2);
    for (const m of patched) expect(before.has(m)).toBe(false); // the other lighter keeps the originals
    // Her outline, measured from the model: about 40 m along her axis and 16 m across.
    r.setModel(a);
    expect(r.shape.x1 - r.shape.x0).toBeGreaterThan(36);
    expect(r.shape.x1 - r.shape.x0).toBeLessThan(46);
    expect(r.shape.r).toBeGreaterThan(7);
    expect(r.shape.r).toBeLessThan(10);
  });
});

describe('the shock layer\'s shell', () => {
  const deg = Math.PI / 180;
  // The lighter as measured from her model (base face at x = -12, 40 m long, 16 m across), and the Packet (a 112 m x 20 m cylinder).
  const lighter = shockBody({ x0: -12, x1: 28, cy: 0, cz: 0, r: 8 }, LIGHTER_AERO);
  const packet = shockBody({ x0: -56, x1: 56, cy: 0, cz: 0, r: 10 }, { rn: { tail: 10, nose: 8 } });
  /** Motion alpha off tail-first, leaning toward the side at angle phi about her axis (her axes). */
  const tailFirst = (alpha: number, phi = 0): Vec3 => [-Math.cos(alpha), Math.sin(alpha) * Math.cos(phi), Math.sin(alpha) * Math.sin(phi)];
  const rotX = (p: Vec3, a: number): Vec3 => [p[0], p[1] * Math.cos(a) - p[2] * Math.sin(a), p[1] * Math.sin(a) + p[2] * Math.cos(a)];
  const at = (sh: ShockShell, row: number, col: number): Vec3 => {
    const i = 3 * (row * sh.cols + col);
    return [sh.pos[i], sh.pos[i + 1], sh.pos[i + 2]];
  };
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  /** Points on her surface, for support checks. */
  function surface(b: ShockBody): Vec3[] {
    const out: Vec3[] = [];
    for (let i = 0; i <= 200; i++) {
      const x = b.x0 + ((b.x1 - b.x0) * i) / 200;
      // March in from far out to her surface at x, in 36 directions.
      for (let k = 0; k < 36; k++) {
        const t = (2 * Math.PI * k) / 36;
        let lo = 0, hi = 2 * b.rTail + 1;
        if (bodyField(b, [x, 0, 0]) > 0) continue;
        for (let j = 0; j < 40; j++) {
          const m = (lo + hi) / 2;
          if (bodyField(b, [x, m * Math.cos(t), m * Math.sin(t)]) > 0) hi = m;
          else lo = m;
        }
        out.push([x, lo * Math.cos(t), lo * Math.sin(t)]);
      }
    }
    return out;
  }

  test('her outline: the lighter\'s dish meets her cone at the shoulder; she narrows to her cabin', () => {
    expect(lighter.dishTail).toBeCloseTo(19.2, 6);
    expect(lighter.xRimT - lighter.x0).toBeGreaterThan(1);
    expect(lighter.xRimT - lighter.x0).toBeLessThan(2.5);
    expect(lighter.rNose).toBeLessThan(2);
    expect(bodyField(lighter, [-12, 0, 0])).toBeCloseTo(0, 6);
    expect(bodyField(lighter, [0, 0, 0])).toBeLessThan(-5);
    expect(bodyField(lighter, [0, 0, 20])).toBeGreaterThan(5);
  });

  test('the stagnation point is her most upstream point, on her surface', () => {
    for (const [b, u] of [[lighter, tailFirst(0)], [lighter, tailFirst(18 * deg)], [lighter, tailFirst(40 * deg, 1)], [packet, tailFirst(18 * deg)],
      [packet, tailFirst(90 * deg)], [packet, tailFirst(150 * deg, 2)]] as [ShockBody, Vec3][]) {
      const S = stagnationPoint(b, u).p;
      expect(Math.abs(bodyField(b, S))).toBeLessThan(0.02);
      const sMax = Math.max(...surface(b).map((p) => dot(p, u)));
      expect(dot(S, u)).toBeGreaterThan(sMax - 0.05);
    }
    // 18 deg off base-first, the lighter's stagnation point moves along her dish toward the leading rim: R sin 18 deg off her axis.
    const S = stagnationPoint(lighter, tailFirst(18 * deg)).p;
    expect(S[1]).toBeCloseTo(19.2 * Math.sin(18 * deg), 3);
    // Side-on, the Packet's whole windward generator meets the flow: the middle of it.
    const side = stagnationPoint(packet, [0, 0, -1]).p;
    expect(Math.abs(side[0])).toBeLessThan(1);
    expect(side[2]).toBeCloseTo(-10, 3);
  });

  test('the apex stands off the stagnation point along the flow; the shell\'s axis is the flow', () => {
    for (const [b, u] of [[lighter, tailFirst(18 * deg, 146 * deg)], [packet, tailFirst(30 * deg)], [packet, [0, 0.6, -0.8] as Vec3]] as [ShockBody, Vec3][]) {
      const D = 1.7;
      const sh = shockShell(b, u, D);
      for (let k = 0; k < 3; k++) expect(sh.axis[k]).toBeCloseTo(u[k], 9);
      const S = stagnationPoint(b, u).p;
      for (let k = 0; k < 3; k++) {
        expect(sh.apex[k]).toBeCloseTo(S[k] + D * u[k], 4);
        expect(at(sh, 0, 5)[k]).toBeCloseTo(sh.apex[k], 4);
      }
      // Nothing of the shell is further upstream than the apex, and it is ahead of every part of her.
      for (let i = 0; i < SHELL_ROWS * sh.cols; i++) expect(dot([sh.pos[3 * i], sh.pos[3 * i + 1], sh.pos[3 * i + 2]], u)).toBeLessThan(dot(sh.apex, u) + 1e-3);
      expect(dot(sh.apex, u)).toBeGreaterThan(Math.max(...surface(b).map((p) => dot(p, u))) + 0.9 * D);
    }
  });

  test('the cap hugs her windward face at about the stand-off; nothing of the shell is inside her', () => {
    // The owner\'s picture: Mach 23.7, 18 deg off base first, banked 146 deg. And end-on, and steeper.
    for (const [alpha, phi] of [[0, 0], [8, 30], [18, 146], [35, 270]]) {
      const u = tailFirst(alpha * deg, phi * deg), D = standoff(19.2, 23.7);
      const sh = shockShell(lighter, u, D);
      for (let j = 0; j < sh.cols; j++) {
        for (let k = 1; k <= SHELL_CAP; k++) {
          const f = bodyField(lighter, at(sh, k, j));
          expect(f, `alpha ${alpha} row ${k} col ${j}`).toBeGreaterThan(0.9 * D);
          expect(f, `alpha ${alpha} row ${k} col ${j}`).toBeLessThan(5 * D);
        }
        for (let k = SHELL_CAP + 1; k < SHELL_ROWS; k++) expect(bodyField(lighter, at(sh, k, j))).toBeGreaterThan(0.5 * D);
      }
    }
  });

  test('its rim is attached to the rim of the base while the base hides the rest of her', () => {
    // Within the cone's 10 deg half-angle the silhouette along the flow is the base's rim: the shell's rim ring sits on it.
    for (const alpha of [0, 5, 9]) {
      const u = tailFirst(alpha * deg, 0.7), D = standoff(19.2, 23.7);
      const sh = shockShell(lighter, u, D);
      for (let j = 0; j < sh.cols; j++) {
        const p = at(sh, SHELL_CAP, j);
        expect(Math.abs(p[0] - lighter.xRimT)).toBeLessThan(3 * D);
        expect(Math.hypot(p[1], p[2])).toBeGreaterThan(lighter.rRimT);
        expect(Math.hypot(p[1], p[2])).toBeLessThan(lighter.rRimT + 4 * D);
      }
    }
    // 18 deg off, the leading side of the rim ring is still on the base's rim (the flank behind it is in the base's lee).
    const u = tailFirst(18 * deg), sh = shockShell(lighter, u, 1.7);
    let nearRim = 0;
    for (let j = 0; j < sh.cols; j++) {
      const p = at(sh, SHELL_CAP, j);
      if (Math.abs(p[0] - lighter.xRimT) < 5 && Math.hypot(p[1], p[2]) < lighter.rRimT + 6) nearRim++;
    }
    expect(nearRim).toBeGreaterThan(sh.cols / 3);
  });

  test('banking about her axis turns the shell with her, exactly', () => {
    for (const b of [lighter, packet]) {
      const u0 = tailFirst(18 * deg), base = shockShell(b, u0, 1.7);
      const copy = { pos: base.pos.slice(), apex: [...base.apex] as Vec3 };
      for (const bank of [37, 146, 251]) {
        const a = bank * deg, sh = shockShell(b, rotX(u0, a), 1.7);
        for (let k = 0; k < 3; k++) expect(sh.apex[k]).toBeCloseTo(rotX(copy.apex, a)[k], 4);
        for (let i = 0; i < SHELL_ROWS * sh.cols; i++) {
          const want = rotX([copy.pos[3 * i], copy.pos[3 * i + 1], copy.pos[3 * i + 2]], a);
          for (let k = 0; k < 3; k++) expect(Math.abs(sh.pos[3 * i + k] - want[k])).toBeLessThan(2e-3);
        }
      }
    }
  });

  test('side-on and nose-first it hugs the face that leads', () => {
    const D = standoff(10, 20);
    for (const u of [[0, 0, -1], [0.98, 0.2, 0], [1, 0, 0]] as Vec3[]) {
      const sh = shockShell(packet, u, D);
      for (let j = 0; j < sh.cols; j++) {
        for (let k = 1; k <= SHELL_CAP; k++) {
          const f = bodyField(packet, at(sh, k, j));
          expect(f).toBeGreaterThan(0.9 * D);
          expect(f).toBeLessThan(5 * D);
        }
      }
    }
  });
});
