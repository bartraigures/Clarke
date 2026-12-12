// Manoeuvring-thruster nozzles as a ship model declares them, for the gas
// puffs in rcs.ts. A model marks each bell's mouth with an empty object named
// NOZZLE (markNozzle, called inside its quad builder: the empty survives
// bake(), which only merges meshes); modelNozzles reads them back in the
// model root's own frame (design units, +X forward), which is where rcs.ts
// puts its puffs. The Packet keeps its own table (packet.ts RCS_QUADS), read
// by packetNozzles in exactly the arithmetic rcs.ts always used.
//
// nozzleCoeffs works out which command channels fire each nozzle, by the
// Packet's rules generalised: a nozzle firing along her length translates
// fore and aft; one firing outboard (along the radius from her axis)
// translates sideways or up and down and, fired at one end against the other,
// pitches and yaws; one firing across (tangential) rolls. A channel that no
// nozzle serves by those rules (a lander whose quads have no outboard bells)
// falls back to the nozzles that push or turn hardest that way.
import * as THREE from 'three/webgpu';
import { RCS_NOZZLES, RCS_QUADS, rcsQuadRoll } from './packet';

/** Name of the empties marking nozzle mouths. */
export const NOZZLE = 'rcs-nozzle';

export interface Nozzle {
  /** Mouth position, model root frame (design units). */
  pos: THREE.Vector3;
  /** Exit direction (unit): the gas leaves this way, the ship is pushed the other. */
  dir: THREE.Vector3;
  /** Puff size relative to the Packet's (1). */
  size: number;
}

/** Channels: translation x, y, z, then rotation about x (roll), y (pitch), z (yaw). */
export type Coeffs = [number, number, number, number, number, number];

/**
 * Mark a bell's mouth: `bell` is the bell's own group, its +X the exit axis; the
 * mouth is `mouth` along it. `size`: puff size relative to the Packet's.
 */
export function markNozzle(bell: THREE.Object3D, mouth: number, size: number): void {
  const e = new THREE.Object3D();
  e.name = NOZZLE;
  e.position.set(mouth, 0, 0);
  e.userData.puff = size;
  bell.add(e);
}

/** The nozzles a model declares (markNozzle), in its root's own frame. */
export function modelNozzles(model: THREE.Object3D): Nozzle[] {
  model.updateMatrixWorld(true);
  const inv = model.matrixWorld.clone().invert();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const out: Nozzle[] = [];
  model.traverse((o) => {
    if (o.name !== NOZZLE) return;
    const pos = new THREE.Vector3();
    m.multiplyMatrices(inv, o.matrixWorld).decompose(pos, q, s);
    out.push({ pos, dir: new THREE.Vector3(1, 0, 0).applyQuaternion(q).normalize(), size: (o.userData.puff as number | undefined) ?? 1 });
  });
  return out;
}

/** The Packet's 40 nozzles, from RCS_QUADS and RCS_NOZZLES (the layout rcsQuad in packet.ts builds). */
export function packetNozzles(): Nozzle[] {
  const out: Nozzle[] = [];
  const quadRot = new THREE.Quaternion();
  for (const [x, y, z, outY, outZ] of RCS_QUADS) {
    quadRot.setFromAxisAngle(new THREE.Vector3(1, 0, 0), rcsQuadRoll(outY, outZ));
    for (const [dx, dy, dz] of RCS_NOZZLES) {
      const dir = new THREE.Vector3(dx, dy, dz).applyQuaternion(quadRot).round();
      const pos = new THREE.Vector3(dx * 0.6, dy * 0.6, 0.3 + dz * 0.4).addScaledVector(new THREE.Vector3(dx, dy, dz), 0.2);
      pos.applyQuaternion(quadRot).add(new THREE.Vector3(x, y, z));
      out.push({ pos, dir, size: 1 });
    }
  }
  return out;
}

/** For each nozzle and channel, the sign of command that fires it (0: never). See the file comment. */
export function nozzleCoeffs(nozzles: readonly Nozzle[]): Coeffs[] {
  // Turning lever below which a nozzle does not count as pitching or yawing: a share of her length.
  const reach = Math.max(1e-6, ...nozzles.map((n) => Math.abs(n.pos.x)));
  const lever = 0.3 * reach;
  const f = new THREE.Vector3(), tau = new THREE.Vector3(), radial = new THREE.Vector3();
  const forces = nozzles.map((n) => f.copy(n.dir).negate().clone());
  const torques = nozzles.map((n, i) => new THREE.Vector3().crossVectors(n.pos, forces[i]));
  const out = nozzles.map((n, i): Coeffs => {
    const c: Coeffs = [0, 0, 0, 0, 0, 0];
    f.copy(forces[i]);
    tau.copy(torques[i]);
    radial.set(0, n.pos.y, n.pos.z);
    const rl = radial.length();
    if (Math.abs(n.dir.x) > 0.7) {
      // Fore/aft nozzle: translation along her length.
      c[0] = Math.sign(f.x);
    } else if (rl > 1e-6 && Math.abs(n.dir.dot(radial) / rl) > 0.7) {
      // Outboard nozzle: sideways or vertical translation, and (fired at one end against the other) pitch and yaw.
      c[1] = Math.abs(f.y) > 0.5 ? Math.sign(f.y) : 0;
      c[2] = Math.abs(f.z) > 0.5 ? Math.sign(f.z) : 0;
      c[4] = Math.abs(tau.y) > lever ? Math.sign(tau.y) : 0;
      c[5] = Math.abs(tau.z) > lever ? Math.sign(tau.z) : 0;
    } else {
      // Across nozzle, tangential to the hull: roll.
      c[3] = Math.sign(tau.x);
    }
    return c;
  });
  // A channel and sense no nozzle serves: the nozzles that push (or turn) hardest that way.
  for (let ch = 0; ch < 6; ch++) {
    const amount = (i: number) => (ch < 3 ? forces[i].getComponent(ch) : torques[i].getComponent(ch - 3));
    for (const sense of [1, -1]) {
      if (out.some((c) => c[ch] === sense)) continue;
      let best = 0;
      nozzles.forEach((_, i) => { best = Math.max(best, sense * amount(i)); });
      if (best < 1e-6) continue;
      nozzles.forEach((_, i) => { if (sense * amount(i) >= 0.5 * best && out[i][ch] === 0) out[i][ch] = sense; });
    }
  }
  return out;
}
