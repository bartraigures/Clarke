// Weapons, drawn simply (docs/privateer.md stage P2; the full effects are
// P7): a thin additive line for a laser while it burns (the beam itself is
// infrared and invisible in vacuum; the line stands for it), a short streak
// for each slug in flight, a small glint with a faint exhaust line for each
// drone, a brief flash where something strikes, and the derelict hulk: a
// brig's model, darkened. Everything is a fixed pool made once: lines are a
// unit segment moved, turned and stretched (no buffer is rewritten), flashes
// are sprites with their own small material. No lights (an NPC drive light
// once cost 40 fps).
import * as THREE from 'three/webgpu';
import { exp, float, length, smoothstep, uniform, uv, vec3 as tvec3, vec4 } from 'three/tsl';
import type { Vec3 } from '../sim/kepler';
import { buildNpcModel } from './ships/npcmodels';

const BEAMS = 4, TRACERS = 12, DRONES = 8, FLASHES = 10;
const Z = new THREE.Vector3(0, 0, 1);

function unitLine(color: number, opacity: number): THREE.Line {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 1], 3));
  const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
  const l = new THREE.Line(g, m);
  l.frustumCulled = false;
  l.visible = false;
  l.renderOrder = 7;
  return l;
}

function glow(rgb: [number, number, number]): { mat: THREE.SpriteNodeMaterial; level: { value: number } } {
  const m = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const q = uv().sub(0.5).mul(2);
  const r = length(q);
  const level = uniform(1);
  const g = exp(r.mul(r).mul(-10)).add(exp(r.mul(-4)).mul(0.15)).mul(float(1).sub(smoothstep(0.8, 1, r)));
  m.colorNode = vec4(tvec3(rgb[0], rgb[1], rgb[2]).mul(g).mul(level).mul(5), 1);
  return { mat: m, level: level as unknown as { value: number } };
}

/** Stretch a unit line from a to b (camera-relative, m). */
function span(l: THREE.Line, ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
  const d = new THREE.Vector3(bx - ax, by - ay, bz - az);
  const n = d.length();
  if (!(n > 0)) { l.visible = false; return; }
  l.position.set(ax, ay, az);
  l.quaternion.setFromUnitVectors(Z, d.divideScalar(n));
  l.scale.set(1, 1, n);
  l.visible = true;
}

export interface CombatDraw {
  /** Beams burning now: from and to (system frame). */
  beams: { from: Vec3; to: Vec3; age: number }[];
  /** Slugs in flight: where each is and its velocity (system frame). */
  slugs: { at: Vec3; vel: Vec3 }[];
  /** Drones flying: where, velocity, thrusting. */
  drones: { at: Vec3; vel: Vec3; thrust: boolean }[];
  /** Strikes: where and how long ago (s, game time), and how bright (1 a slug or drone, 0.5 a beam). */
  flashes: { at: Vec3; age: number; size: number }[];
}

export function createCombatView(scene: THREE.Scene) {
  const beams = Array.from({ length: BEAMS }, () => unitLine(0xffc8b0, 0.85));
  const tracers = Array.from({ length: TRACERS }, () => unitLine(0xfff0d0, 0.9));
  const trails = Array.from({ length: DRONES }, () => unitLine(0x9fc8ff, 0.5));
  const droneGlow = glow([0.85, 0.9, 1]);
  const drones = Array.from({ length: DRONES }, () => { const s = new THREE.Sprite(droneGlow.mat); s.visible = false; s.frustumCulled = false; s.renderOrder = 7; return s; });
  const flashes = Array.from({ length: FLASHES }, () => {
    const g = glow([1, 0.75, 0.45]);
    const s = new THREE.Sprite(g.mat);
    s.visible = false; s.frustumCulled = false; s.renderOrder = 7;
    return { s, level: g.level };
  });
  for (const o of [...beams, ...tracers, ...trails, ...drones, ...flashes.map((f) => f.s)]) scene.add(o);
  return {
    /** Before the render: everything placed relative to the camera at `cam` (system frame). `pxAngle`: radians a pixel. */
    update(d: CombatDraw, cam: Vec3, pxAngle: number) {
      let i = 0;
      for (const b of d.beams) {
        if (i >= BEAMS) break;
        const l = beams[i++];
        span(l, b.from.x - cam.x, b.from.y - cam.y, b.from.z - cam.z, b.to.x - cam.x, b.to.y - cam.y, b.to.z - cam.z);
        (l.material as THREE.LineBasicMaterial).opacity = 0.85 * Math.max(0, 1 - b.age / 0.3);
      }
      for (; i < BEAMS; i++) beams[i].visible = false;
      i = 0;
      for (const s of d.slugs) {
        if (i >= TRACERS) break;
        // A streak a fifth of a second of flight long (a km at 5 km/s), relative to the camera's own drift.
        const x = s.at.x - cam.x, y = s.at.y - cam.y, z = s.at.z - cam.z;
        span(tracers[i++], x - s.vel.x * 0.2, y - s.vel.y * 0.2, z - s.vel.z * 0.2, x, y, z);
      }
      for (; i < TRACERS; i++) tracers[i].visible = false;
      i = 0;
      for (const dr of d.drones) {
        if (i >= DRONES) break;
        const x = dr.at.x - cam.x, y = dr.at.y - cam.y, z = dr.at.z - cam.z;
        const s = drones[i];
        s.position.set(x, y, z);
        s.scale.setScalar(Math.max(3, Math.hypot(x, y, z) * pxAngle * 4));
        s.visible = true;
        const sp = Math.hypot(dr.vel.x, dr.vel.y, dr.vel.z) || 1;
        if (dr.thrust) span(trails[i], x, y, z, x - (dr.vel.x / sp) * 60, y - (dr.vel.y / sp) * 60, z - (dr.vel.z / sp) * 60);
        else trails[i].visible = false;
        i++;
      }
      for (; i < DRONES; i++) { drones[i].visible = false; trails[i].visible = false; }
      i = 0;
      for (const f of d.flashes) {
        if (i >= FLASHES) break;
        const fl = flashes[i++];
        const x = f.at.x - cam.x, y = f.at.y - cam.y, z = f.at.z - cam.z;
        fl.s.position.set(x, y, z);
        fl.s.scale.setScalar(Math.max(8 * f.size, Math.hypot(x, y, z) * pxAngle * 14 * f.size));
        fl.level.value = Math.max(0, 1 - f.age / 0.6);
        fl.s.visible = fl.level.value > 0;
      }
      for (; i < FLASHES; i++) flashes[i].s.visible = false;
    },
    counts() {
      return { beams: beams.filter((l) => l.visible).length, tracers: tracers.filter((l) => l.visible).length, drones: drones.filter((s) => s.visible).length, flashes: flashes.filter((f) => f.s.visible).length };
    },
  };
}

/** The derelict hulk's model: a brig's, every material copied once and darkened (an old hull, scorched and dull). Near detail only. */
export function buildHulkModel(): THREE.Group {
  const m = buildNpcModel('brig', 4242);
  m.name = 'hulk';
  m.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const dim = (mat: THREE.Material) => {
      const c = mat.clone() as THREE.Material & { color?: THREE.Color; colorNode?: unknown; emissive?: THREE.Color };
      const node = c.colorNode as { mul?: (x: number) => unknown } | null | undefined;
      if (node && typeof node.mul === 'function') c.colorNode = node.mul(0.32);
      else if (c.color) c.color.multiplyScalar(0.32);
      if (c.emissive) c.emissive.setRGB(0, 0, 0);
      return c;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(dim) : dim(mesh.material);
  });
  return m;
}

export type CombatViewR = ReturnType<typeof createCombatView>;
