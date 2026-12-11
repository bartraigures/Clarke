// Cold-gas puffs from the Packet's manoeuvring thrusters. A fixed pool of
// cones, one per nozzle, shown while the hand controls (or the docking
// autopilot, or attitude hold) are firing that nozzle. Built in the hull's
// design units: add the group to the ship model itself.
import * as THREE from 'three/webgpu';
import type { Ship } from '../../sim/ship';
import { RCS_NOZZLES, RCS_QUADS, rcsQuadRoll } from './packet';

/** Puff length and mouth-end width at full command, design units. */
const LENGTH = 2.6;
const WIDTH = 0.75;
/** Peak opacity (additive, so this is really brightness). */
const OPACITY = 0.5;

/** Channels: translation x, y, z, then rotation about x (roll), y (pitch), z (yaw). */
type Coeffs = [number, number, number, number, number, number];

interface Puff {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  /** For each channel, the sign of command that fires this nozzle (0: never). */
  c: Coeffs;
  phase: number;
}

export interface Rcs {
  group: THREE.Group;
  update(ship: Ship, timeSeconds: number): void;
}

function puffGeometry(): THREE.BufferGeometry {
  // A short flared tube, mouth at the origin, opening along +Y to length 1, fading out.
  const geo = new THREE.CylinderGeometry(1, 0.3, 1, 14, 4, true);
  geo.translate(0, 0.5, 0);
  const pos = geo.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const f = Math.pow(1 - pos.getY(i), 1.6);
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = f;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

export function buildRcs(): Rcs {
  const group = new THREE.Group();
  group.name = 'rcs';
  const geo = puffGeometry();
  const up = new THREE.Vector3(0, 1, 0);
  const quadRot = new THREE.Quaternion();
  const d = new THREE.Vector3(), p = new THREE.Vector3(), f = new THREE.Vector3(), tau = new THREE.Vector3();
  const puffs: Puff[] = [];

  for (const [x, y, z, outY, outZ] of RCS_QUADS) {
    quadRot.setFromAxisAngle(new THREE.Vector3(1, 0, 0), rcsQuadRoll(outY, outZ));
    for (const [dx, dy, dz] of RCS_NOZZLES) {
      // Exit direction and mouth position in ship axes (same layout as rcsQuad in packet.ts).
      d.set(dx, dy, dz).applyQuaternion(quadRot).round();
      p.set(dx * 0.6, dy * 0.6, 0.3 + dz * 0.4).addScaledVector(new THREE.Vector3(dx, dy, dz), 0.2);
      p.applyQuaternion(quadRot).add(new THREE.Vector3(x, y, z));
      // Gas leaves along d, so the ship is pushed along -d, with torque p x (-d)
      // about the hull origin.
      f.copy(d).negate();
      tau.crossVectors(p, f);
      const c: Coeffs = [0, 0, 0, 0, 0, 0];
      if (dx !== 0) {
        // Fore/aft nozzle: translation along the ship's length.
        c[0] = Math.sign(f.x);
      } else if (dz !== 0) {
        // Outboard nozzle: sideways or vertical translation, and (fired at one
        // end against the other) pitch and yaw.
        c[1] = Math.abs(f.y) > 0.5 ? Math.sign(f.y) : 0;
        c[2] = Math.abs(f.z) > 0.5 ? Math.sign(f.z) : 0;
        c[4] = Math.abs(tau.y) > 5 ? Math.sign(tau.y) : 0;
        c[5] = Math.abs(tau.z) > 5 ? Math.sign(tau.z) : 0;
      } else {
        // Across nozzle, tangential to the hull: roll.
        c[3] = Math.sign(tau.x);
      }
      const mat = new THREE.MeshBasicMaterial({
        color: 0xe6eeff, vertexColors: true, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(p);
      mesh.quaternion.setFromUnitVectors(up, d);
      mesh.visible = false;
      mesh.frustumCulled = false;
      group.add(mesh);
      puffs.push({ mesh, mat, c, phase: puffs.length * 2.399 });
    }
  }

  const cmd: Coeffs = [0, 0, 0, 0, 0, 0];

  function update(ship: Ship, time: number): void {
    const { thrust, torque, fine, hold } = ship.controls;
    const live = !ship.docked && !ship.crashed;
    // Translation: only flown in free flight (see Ship.drift), never during a main-drive burn.
    const trans = live && ship.free && !ship.burn && ship.dvLeft > 0;
    const k = fine ? 0.1 : 1;
    const level = Math.hypot(thrust.x, thrust.y, thrust.z);
    const tScale = trans && level > 0 ? (k * Math.min(1, level)) / level : 0;
    cmd[0] = thrust.x * tScale;
    cmd[1] = thrust.y * tScale;
    cmd[2] = thrust.z * tScale;
    // Rotation, as in Ship.turn: the commanded torque, or else attitude hold
    // counter-firing at full authority until the turn stops.
    const w = ship.w;
    cmd[3] = !live ? 0 : torque.x !== 0 ? torque.x * k : hold && w.x !== 0 ? -Math.sign(w.x) : 0;
    cmd[4] = !live ? 0 : torque.y !== 0 ? torque.y * k : hold && w.y !== 0 ? -Math.sign(w.y) : 0;
    cmd[5] = !live ? 0 : torque.z !== 0 ? torque.z * k : hold && w.z !== 0 ? -Math.sign(w.z) : 0;

    for (const puff of puffs) {
      let lvl = 0;
      for (let i = 0; i < 6; i++) {
        const v = cmd[i] * puff.c[i];
        if (v > lvl) lvl = v;
      }
      if (lvl < 0.005) {
        puff.mesh.visible = false;
        continue;
      }
      // Square root so fine mode (a tenth) still shows, but plainly weaker.
      const s = Math.sqrt(Math.min(1, lvl));
      const ph = puff.phase;
      const flick = 0.78 + 0.22 * Math.sin(time * 47 + ph) * Math.sin(time * 29.3 + 2.1 * ph);
      const len = LENGTH * (0.3 + 0.7 * s) * (0.9 + 0.1 * Math.sin(time * 61 + 3 * ph));
      const wid = WIDTH * (0.45 + 0.55 * s) * flick;
      puff.mesh.scale.set(wid, len, wid);
      puff.mat.opacity = OPACITY * s * flick;
      puff.mesh.visible = true;
    }
  }

  return { group, update };
}
