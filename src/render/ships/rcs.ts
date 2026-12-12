// Gas jets from a ship's manoeuvring thrusters: short cold-gas/monoprop
// puffs, one per nozzle, firing while the hand controls (or the docking
// autopilot, or attitude hold) command that nozzle. Each comes up in a few
// hundredths of a second with a brief bright root on ignition, expands into a
// quickly fading cone, and tails off over about a tenth of a second when the
// valve shuts (fxmath.puffStep), so taps show and nothing pops. Fine control
// gives plainly weaker jets.
//
// Any ship: buildRcs takes her nozzles (nozzles.ts: the Packet's own table by
// default, or those a model marks with markNozzle, read by modelNozzles), and
// works out which commands fire which (nozzleCoeffs). All of a ship's puffs
// are one instanced mesh with one shader (a single draw): per-nozzle level and
// ignition flash ride in an instance attribute, size in the instance matrix.
// Built in the hull's design units: add the group to the ship model itself.
import * as THREE from 'three/webgpu';
import { abs, dot, exp, float, instancedBufferAttribute, mix, normalView, positionGeometry, positionViewDirection, pow, smoothstep, vec3, vec4 } from 'three/tsl';
import type { Ship } from '../../sim/ship';
import { puffStep, type PuffState } from '../fxmath';
import { nozzleCoeffs, packetNozzles, type Coeffs, type Nozzle } from './nozzles';

/** Puff length and mouth-end width at full command, design units. */
const LENGTH = 2.8;
const WIDTH = 0.8;
/** HDR brightness of the root at full command (the body is fainter). */
const ROOT = 1.6;
const BODY = 0.55;
/** Gas colour: cold nitrogen / decomposed monoprop, faintly blue-white. */
const TINT = new THREE.Color(0xe6eeff);

interface Puff {
  /** For each channel, the sign of command that fires this nozzle (0: never). */
  c: Coeffs;
  phase: number;
  size: number;
  pos: THREE.Vector3;
  rot: THREE.Quaternion;
  state: PuffState;
}

export interface Rcs {
  group: THREE.Group;
  update(ship: Ship, timeSeconds: number): void;
  /** Per nozzle, the sign of each command channel that fires it (for checks). */
  coeffs: readonly Coeffs[];
}

/**
 * The six command channels (translation x y z, rotation x y z, -1..1) the hand
 * controls, docking autopilot or attitude hold give her thrusters now.
 */
export function rcsCommand(ship: Ship, cmd: Coeffs = [0, 0, 0, 0, 0, 0]): Coeffs {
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
  return cmd;
}

/** How hard each nozzle fires (0..1) for a command (rcsCommand's channels). */
export function nozzleLevel(c: Coeffs, cmd: Coeffs): number {
  let lvl = 0;
  for (let i = 0; i < 6; i++) {
    const x = cmd[i] * c[i];
    if (x > lvl) lvl = x;
  }
  return lvl;
}

function puffGeometry(): THREE.BufferGeometry {
  // A short flared tube, mouth at the origin, opening along +Y to length 1.
  const geo = new THREE.CylinderGeometry(1, 0.22, 1, 16, 6, true);
  geo.translate(0, 0.5, 0);
  return geo;
}

/** Puffs for these nozzles (default: the Packet's), in the frame they are given in. */
export function buildRcs(nozzles: readonly Nozzle[] = packetNozzles()): Rcs {
  const group = new THREE.Group();
  group.name = 'rcs';
  const up = new THREE.Vector3(0, 1, 0);
  const coeffs = nozzleCoeffs(nozzles);
  const puffs: Puff[] = nozzles.map((n, i) => ({
    c: coeffs[i], phase: i * 2.399, size: n.size, pos: n.pos.clone(), rot: new THREE.Quaternion().setFromUnitVectors(up, n.dir),
    state: { level: 0, kick: 0, cmd: 0 },
  }));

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
    rcsCommand(ship, cmd);

    let any = false;
    const arr = live.array as Float32Array;
    puffs.forEach((puff, n) => {
      const s = (puff.state = puffStep(puff.state, nozzleLevel(puff.c, cmd), dt));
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
      const len = LENGTH * puff.size * (0.3 + 0.7 * size) * (1 + 0.25 * s.kick) * (0.94 + 0.06 * Math.sin(time * 61 + 3 * ph));
      const wid = WIDTH * puff.size * (0.45 + 0.55 * size) * (1 + 0.3 * s.kick) * flick;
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

  return { group, update, coeffs };
}
