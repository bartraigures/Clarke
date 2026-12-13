// The night sky: every catalogue star drawn in its true direction, coloured by
// its temperature and sized by its brightness. The camera always sits at the
// scene's origin, so quads on a huge sphere facing inward are always face-on.
import * as THREE from 'three/webgpu';
import { materialColor, vec4 } from 'three/tsl';
import { starLook } from './fxmath';
import { starTemperature, temperatureColour, type Catalogue, type Star, PARSEC } from '../sim/stars';

const SKY_RADIUS = 2e13; // m; far beyond anything in the system, inside the camera's far plane

function dot(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.85)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.18)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/**
 * The star background. `veil`: the transmission of the air and ground in
 * front of the sky toward this pixel's direction (render/skyveil.ts), which
 * dims the stars through an air and cuts them at the horizon.
 */
export function createSky(cat: Catalogue, camera: THREE.PerspectiveCamera, veil?: () => THREE.Node<'vec3'>) {
  const n = cat.stars.length;
  const material = new THREE.MeshBasicNodeMaterial({
    map: dot(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
  });
  // materialColor is the colour times the dot's picture (rgba): its alpha kept, its light dimmed.
  if (veil) material.colorNode = (materialColor as unknown as THREE.Node<'vec4'>).mul(vec4(veil(), 1));
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, n);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  const o = new THREE.Object3D(), colour = new THREE.Color();
  // One screen pixel, in radians, for a 50 degree view about 850 px tall.
  const PIXEL = 1.05e-3;
  // Where each star is seen from here, and how bright. Starts as seen from the Sun.
  const dirs = cat.stars.map((s) => [s.dir[0], s.dir[1], s.dir[2]] as [number, number, number]);
  const mags = cat.stars.map((s) => s.mag);
  function draw() {
    cat.stars.forEach((s, i) => {
      const m = mags[i], d = dirs[i];
      // Brightness spread wide enough that the bright stars (and so the constellations) stand out;
      // the brightest are HDR and catch a little bloom (render/fxmath.ts starLook).
      const { px, glow } = starLook(m);
      o.position.set(d[0], d[1], d[2]).multiplyScalar(SKY_RADIUS);
      o.lookAt(0, 0, 0);
      o.scale.setScalar(px * PIXEL * SKY_RADIUS);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      const [r, g, b] = temperatureColour(starTemperature(s) ?? 5800);
      // Pull colours towards white: stars look only faintly tinted to the eye.
      colour.setRGB((0.45 + 0.55 * r) * glow, (0.45 + 0.55 * g) * glow, (0.45 + 0.55 * b) * glow);
      mesh.setColorAt(i, colour);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
  draw();

  /**
   * Redraw the sky as seen from a point (metres from the Sun, same axes as the
   * catalogue): nearby stars shift and change brightness as the viewer moves.
   * Stars with no measured distance stay where they are.
   */
  function viewFrom(x: number, y: number, z: number) {
    cat.stars.forEach((s, i) => {
      if (s.pc === null) return;
      const d0 = s.pc * PARSEC;
      const dx = s.dir[0] * d0 - x, dy = s.dir[1] * d0 - y, dz = s.dir[2] * d0 - z;
      const d = Math.max(1, Math.hypot(dx, dy, dz));
      dirs[i] = [dx / d, dy / d, dz / d];
      mags[i] = s.mag + 5 * Math.log10(d / d0);
    });
    draw();
  }

  const v = new THREE.Vector3();
  /** The whole sky may be turned (when the view is fixed to a ship that has swung round). */
  const turn = new THREE.Quaternion();
  function setTurn(q: THREE.Quaternion) {
    turn.copy(q);
    mesh.quaternion.copy(q);
  }
  /** Where a star appears on screen, or null if it is behind the camera or off screen. */
  function project(s: Star, out: { x: number; y: number }): boolean {
    const d = dirs[s.index];
    v.set(d[0], d[1], d[2]).applyQuaternion(turn).transformDirection(camera.matrixWorldInverse);
    if (v.z >= 0) return false;
    v.applyMatrix4(camera.projectionMatrix);
    out.x = (v.x * 0.5 + 0.5) * innerWidth;
    out.y = (-v.y * 0.5 + 0.5) * innerHeight;
    return out.x > -40 && out.x < innerWidth + 40 && out.y > -20 && out.y < innerHeight + 20;
  }

  /** The star nearest a screen point, favouring brighter ones; null if none is within reach. */
  function pick(x: number, y: number): Star | null {
    const p = { x: 0, y: 0 };
    let best: Star | null = null, bestScore = 16;
    for (const s of cat.stars) {
      if (!project(s, p)) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d > 14) continue;
      const score = d + Math.max(0, mags[s.index]) * 0.7;
      if (score < bestScore) {
        bestScore = score;
        best = s;
      }
    }
    return best;
  }

  const w = new THREE.Vector3();
  const dir = (s: Star): [number, number, number] => {
    const d = dirs[s.index];
    w.set(d[0], d[1], d[2]).applyQuaternion(turn);
    return [w.x, w.y, w.z];
  };
  return { mesh, project, pick, viewFrom, setTurn, dir };
}
