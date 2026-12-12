// Gas jets from the Packet's manoeuvring thrusters: short cold-gas/monoprop
// puffs, one per nozzle, firing while the hand controls (or the docking
// autopilot, or attitude hold) command that nozzle. Each comes up in a few
// hundredths of a second with a brief bright root on ignition, expands into a
// quickly fading cone, and tails off over about a tenth of a second when the
// valve shuts (fxmath.puffStep), so taps show and nothing pops. Fine control
// gives plainly weaker jets.
//
// All 40 are one instanced mesh with one shader (a single draw): per-nozzle
// level and ignition flash ride in an instance attribute, size in the
// instance matrix. Built in the hull's design units: add the group to the
// ship model itself.
import * as THREE from 'three/webgpu';
import { abs, dot, exp, float, instancedBufferAttribute, mix, normalView, positionGeometry, positionViewDirection, pow, smoothstep, vec3, vec4 } from 'three/tsl';
import type { Ship } from '../../sim/ship';
import { puffStep, type PuffState } from '../fxmath';
import { RCS_NOZZLES, RCS_QUADS, rcsQuadRoll } from './packet';

/** Puff length and mouth-end width at full command, design units. */
const LENGTH = 2.8;
const WIDTH = 0.8;
/** HDR brightness of the root at full command (the body is fainter). */
const ROOT = 1.6;
const BODY = 0.55;
/** Gas colour: cold nitrogen / decomposed monoprop, faintly blue-white. */
const TINT = new THREE.Color(0xe6eeff);

/** Channels: translation x, y, z, then rotation about x (roll), y (pitch), z (yaw). */
type Coeffs = [number, number, number, number, number, number];

interface Puff {
  /** For each channel, the sign of command that fires this nozzle (0: never). */
  c: Coeffs;
  phase: number;
  pos: THREE.Vector3;
  rot: THREE.Quaternion;
  state: PuffState;
}

export interface Rcs {
  group: THREE.Group;
  update(ship: Ship, timeSeconds: number): void;
}

function puffGeometry(): THREE.BufferGeometry {
  // A short flared tube, mouth at the origin, opening along +Y to length 1.
  const geo = new THREE.CylinderGeometry(1, 0.22, 1, 16, 6, true);
  geo.translate(0, 0.5, 0);
  return geo;
}

export function buildRcs(): Rcs {
  const group = new THREE.Group();
  group.name = 'rcs';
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
      puffs.push({
        c, phase: puffs.length * 2.399, pos: p.clone(), rot: new THREE.Quaternion().setFromUnitVectors(up, d),
        state: { level: 0, kick: 0, cmd: 0 },
      });
    }
  }

  // Per nozzle: x = jet level (brightness), y = ignition flash.
  const live = new THREE.InstancedBufferAttribute(new Float32Array(puffs.length * 2), 2);
  live.setUsage(THREE.DynamicDrawUsage);
  const v = instancedBufferAttribute<'vec2'>(live, 'vec2');
  const along = positionGeometry.y; // 0 at the nozzle, 1 at the far end
  // Seen across, the cone's middle is a longer path through the gas than its rim: brightest face-on.
  const facing = pow(abs(dot(normalView, positionViewDirection)), 1.3);
  const soft = mix(float(0.18), float(1), facing);
  const root = exp(along.mul(-9)).mul(float(1).add(v.y.mul(1.5))).mul(ROOT);
  const body = exp(along.mul(-2.6)).mul(float(1).sub(smoothstep(0.55, 1, along))).mul(BODY);
  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
  material.colorNode = vec4(vec3(TINT.r, TINT.g, TINT.b).mul(root.add(body)).mul(soft).mul(v.x), 1);

  const mesh = new THREE.InstancedMesh(puffGeometry(), material, puffs.length);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.visible = false;
  group.add(mesh);

  const cmd: Coeffs = [0, 0, 0, 0, 0, 0];
  const m = new THREE.Matrix4(), sc = new THREE.Vector3();
  let last = -1;

  function update(ship: Ship, time: number): void {
    const dt = last < 0 ? 0 : Math.min(0.1, Math.max(0, time - last));
    last = time;
    const { thrust, torque, fine, hold } = ship.controls;
    const alive = !ship.docked && !ship.crashed;
    // Translation: only flown in free flight (see Ship.drift), never during a main-drive burn.
    const trans = alive && ship.free && !ship.burn && ship.dvLeft > 0;
    const k = fine ? 0.1 : 1;
    const level = Math.hypot(thrust.x, thrust.y, thrust.z);
    const tScale = trans && level > 0 ? (k * Math.min(1, level)) / level : 0;
    cmd[0] = thrust.x * tScale;
    cmd[1] = thrust.y * tScale;
    cmd[2] = thrust.z * tScale;
    // Rotation, as in Ship.turn: the commanded torque, or else attitude hold
    // counter-firing at full authority until the turn stops.
    const w = ship.w;
    cmd[3] = !alive ? 0 : torque.x !== 0 ? torque.x * k : hold && w.x !== 0 ? -Math.sign(w.x) : 0;
    cmd[4] = !alive ? 0 : torque.y !== 0 ? torque.y * k : hold && w.y !== 0 ? -Math.sign(w.y) : 0;
    cmd[5] = !alive ? 0 : torque.z !== 0 ? torque.z * k : hold && w.z !== 0 ? -Math.sign(w.z) : 0;

    let any = false;
    const arr = live.array as Float32Array;
    puffs.forEach((puff, n) => {
      let lvl = 0;
      for (let i = 0; i < 6; i++) {
        const x = cmd[i] * puff.c[i];
        if (x > lvl) lvl = x;
      }
      const s = (puff.state = puffStep(puff.state, lvl, dt));
      if (s.level < 0.004 && s.kick < 0.01) {
        arr[n * 2] = 0;
        m.makeScale(0, 0, 0);
        mesh.setMatrixAt(n, m);
        return;
      }
      any = true;
      // Square root so fine mode (a tenth) still shows, but plainly weaker.
      const size = Math.sqrt(Math.min(1, s.level));
      const ph = puff.phase;
      const flick = 0.9 + 0.1 * Math.sin(time * 47 + ph) * Math.sin(time * 29.3 + 2.1 * ph);
      const len = LENGTH * (0.3 + 0.7 * size) * (1 + 0.25 * s.kick) * (0.94 + 0.06 * Math.sin(time * 61 + 3 * ph));
      const wid = WIDTH * (0.45 + 0.55 * size) * (1 + 0.3 * s.kick) * flick;
      m.compose(puff.pos, puff.rot, sc.set(wid, len, wid));
      mesh.setMatrixAt(n, m);
      arr[n * 2] = Math.pow(Math.min(1, s.level), 0.7) * flick;
      arr[n * 2 + 1] = s.kick;
    });
    mesh.visible = any;
    if (any) {
      mesh.instanceMatrix.needsUpdate = true;
      live.needsUpdate = true;
    }
  }

  return { group, update };
}
