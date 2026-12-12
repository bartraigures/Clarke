// Thruster puffs for every ship (nozzles.ts, rcs.ts) and the radiators' colour.
import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import { RCS_NOZZLES, RCS_QUADS, rcsQuadRoll } from './packet';
import { modelNozzles, nozzleCoeffs, packetNozzles, type Coeffs, type Nozzle } from './nozzles';
import { buildRcs, nozzleLevel } from './rcs';
import { buildShipModel } from './fleetmodels';
import { buildPacket } from './packet';
import { buildTug } from './tug';
import { buildBarque } from './barque';
import { npcKit } from './npckit';

/** The Packet's puff layout exactly as rcs.ts computed it before it was generalised. */
function oldPacketLayout(): { pos: THREE.Vector3; d: THREE.Vector3; c: Coeffs }[] {
  const out: { pos: THREE.Vector3; d: THREE.Vector3; c: Coeffs }[] = [];
  const quadRot = new THREE.Quaternion();
  const d = new THREE.Vector3(), p = new THREE.Vector3(), f = new THREE.Vector3(), tau = new THREE.Vector3();
  for (const [x, y, z, outY, outZ] of RCS_QUADS) {
    quadRot.setFromAxisAngle(new THREE.Vector3(1, 0, 0), rcsQuadRoll(outY, outZ));
    for (const [dx, dy, dz] of RCS_NOZZLES) {
      d.set(dx, dy, dz).applyQuaternion(quadRot).round();
      p.set(dx * 0.6, dy * 0.6, 0.3 + dz * 0.4).addScaledVector(new THREE.Vector3(dx, dy, dz), 0.2);
      p.applyQuaternion(quadRot).add(new THREE.Vector3(x, y, z));
      f.copy(d).negate();
      tau.crossVectors(p, f);
      const c: Coeffs = [0, 0, 0, 0, 0, 0];
      if (dx !== 0) c[0] = Math.sign(f.x);
      else if (dz !== 0) {
        c[1] = Math.abs(f.y) > 0.5 ? Math.sign(f.y) : 0;
        c[2] = Math.abs(f.z) > 0.5 ? Math.sign(f.z) : 0;
        c[4] = Math.abs(tau.y) > 5 ? Math.sign(tau.y) : 0;
        c[5] = Math.abs(tau.z) > 5 ? Math.sign(tau.z) : 0;
      } else c[3] = Math.sign(tau.x);
      out.push({ pos: p.clone(), d: d.clone(), c });
    }
  }
  return out;
}

const clean = (c: Coeffs) => c.map((v) => v + 0); // -0 and 0 alike

describe('Packet thrusters', () => {
  test('layout and command mapping unchanged', () => {
    const old = oldPacketLayout();
    const now = packetNozzles();
    expect(now.length).toBe(40);
    const rcs = buildRcs();
    old.forEach((o, i) => {
      expect(now[i].pos.toArray()).toEqual(o.pos.toArray());
      expect(now[i].dir.toArray()).toEqual(o.d.toArray());
      expect(now[i].size).toBe(1);
      expect(clean(rcs.coeffs[i])).toEqual(clean(o.c));
    });
  });
});

/** Every channel and sense fires some nozzles, and what they do together pushes or turns her that way. */
function checkMapping(nozzles: Nozzle[]): void {
  const coeffs = nozzleCoeffs(nozzles);
  for (let ch = 0; ch < 6; ch++) {
    for (const sense of [1, -1]) {
      const cmd: Coeffs = [0, 0, 0, 0, 0, 0];
      cmd[ch] = sense;
      const net = new THREE.Vector3(), turn = new THREE.Vector3();
      let n = 0;
      nozzles.forEach((z, i) => {
        if (nozzleLevel(coeffs[i], cmd) <= 0) return;
        n++;
        const f = z.dir.clone().negate();
        net.add(f);
        turn.add(new THREE.Vector3().crossVectors(z.pos, f));
      });
      expect(n, `channel ${ch} sense ${sense}`).toBeGreaterThan(0);
      const got = ch < 3 ? net.getComponent(ch) : turn.getComponent(ch - 3);
      expect(sense * got, `channel ${ch} sense ${sense}`).toBeGreaterThan(0);
    }
  }
}

describe('every flown class declares thrusters', () => {
  test('packet', () => checkMapping(packetNozzles()));
  for (const [cls, min] of [['barque', 60], ['hoy', 40], ['lander', 16], ['lighter', 32], ['privateer', 40], ['lugger', 40]] as const) {
    test(cls, () => {
      const model = buildShipModel(cls);
      const nozzles = modelNozzles(model);
      expect(nozzles.length).toBeGreaterThanOrEqual(min);
      for (const z of nozzles) expect(z.dir.length()).toBeCloseTo(1, 6);
      checkMapping(nozzles);
      // One instanced mesh for all her puffs: a single draw.
      const rcs = buildRcs(nozzles);
      const meshes: THREE.Object3D[] = [];
      rcs.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o); });
      expect(meshes.length).toBe(1);
      expect((meshes[0] as THREE.InstancedMesh).count).toBe(nozzles.length);
    });
  }

  test("the barque's bow quads fire aft for a forward push, and the stern's outboard bells pitch", () => {
    const nozzles = modelNozzles(buildBarque({ lod: false }));
    const c = nozzleCoeffs(nozzles);
    const fwd = nozzles.filter((_, i) => c[i][0] === 1);
    expect(fwd.length).toBeGreaterThan(0);
    for (const z of fwd) expect(z.dir.x).toBeLessThan(-0.7);
    const pitch = nozzles.filter((_, i) => c[i][4] !== 0);
    expect(pitch.some((z) => z.pos.x < -20)).toBe(true);
    expect(pitch.some((z) => z.pos.x > 20)).toBe(true);
  });
});

describe('radiators', () => {
  const radiators = (o: THREE.Object3D) => {
    const found = new Set<THREE.MeshStandardMaterial>();
    o.traverse((m) => {
      const mat = (m as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (mat && !Array.isArray(mat) && /radiator/.test(mat.name)) found.add(mat);
    });
    return [...found];
  };
  test('dark grey, not red; no glow when cold', () => {
    const mats = [...radiators(buildPacket()), ...radiators(buildTug()), ...radiators(buildBarque({ lod: false })), npcKit().radiator as THREE.MeshStandardMaterial];
    expect(mats.length).toBeGreaterThanOrEqual(4);
    for (const m of mats) {
      const c = new THREE.Color(m.userData.previewColor as number);
      expect(c.r - Math.max(c.g, c.b), m.name).toBeLessThan(0.01);
      expect(Math.max(c.r, c.g, c.b), m.name).toBeLessThan(0.1); // near-black coating (linear)
      expect(m.emissive.r + m.emissive.g + m.emissive.b, m.name).toBe(0); // the tubes glow only through radiatorHeat
    }
  });
});
