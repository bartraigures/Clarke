// Other ships, as seen (docs/npcs.md stage N1, minimal): no models yet (stage
// N2), only
//  - a label with a small marker (the label layer's dot) on each ship under
//    way near the camera's focus, "brig Mary Tregarthen", nearest first, at
//    most MAX_LABELS; ships in port are on the station's Traffic board;
//  - the drive glint, as render/plume.ts draws it far off, on every ship whose
//    drive is burning anywhere in the system (torch packets on fast legs,
//    tenders on their hops, any ship at the start and end of a coast): a
//    point of light of fixed size on screen, hidden behind worlds by the
//    depth test.
//  - a plain box of her length (a quarter as broad), along her path, for the
//    one ship marked (gone to, held beside or looked at) while within a few
//    hundred km of the camera: a placeholder until stage N2 builds models.
// Positions come from the voyage records (src/sim/traffic.ts): a rough pass
// over the whole fleet a few frames at a time picks who is near or burning,
// and those are placed exactly every frame.
import * as THREE from 'three/webgpu';
import { abs, exp, float, length, smoothstep, uv, vec3 as tvec3, vec4 } from 'three/tsl';
import type { Vec3 } from '../sim/kepler';
import { NPC_CLASSES } from '../sim/npcclass';
import type { NpcShip, NpcWhere, Traffic } from '../sim/traffic';

export const MAX_LABELS = 24;
/** Label slots with the wide switch on (src/ui/contacts.ts). */
export const MAX_WIDE = 64;
/** Labels closer than this on screen are decluttered, px. */
const CLEAR_X = 90, CLEAR_Y = 13;
export const MAX_GLINTS = 48;
/** Ships refreshed in the rough pass each frame. */
const SWEEP = 100;

export interface TrafficViewHooks {
  traffic: Traffic;
  scene: THREE.Scene;
  layer: HTMLElement;
  /** A label was clicked. */
  pick(s: NpcShip): void;
}

/** Shown name: her class in lower case and her name ("brig Mary Tregarthen"). */
export const npcLabel = (s: NpcShip) => `${NPC_CLASSES[s.cls].name.toLowerCase()} ${s.name}`;

function glintMaterial(): THREE.SpriteNodeMaterial {
  const m = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  // As render/plume.ts's far glint: a soft core, a faint halo and a cross of diffraction spikes.
  const q = uv().sub(0.5).mul(2);
  const r = length(q);
  const glow = exp(r.mul(r).mul(-14)).add(exp(r.mul(-5)).mul(0.12)).mul(float(1).sub(smoothstep(0.75, 1, r)));
  const spikes = exp(abs(q.x).mul(-60)).add(exp(abs(q.y).mul(-60))).mul(exp(r.mul(-3))).mul(0.25);
  const core = new THREE.Color(0xdfe8ff);
  m.colorNode = vec4(tvec3(core.r, core.g, core.b).mul(glow.add(spikes)).mul(6), 1);
  return m;
}

export function createTrafficView(h: TrafficViewHooks) {
  const { traffic, scene, layer } = h;
  const N = traffic.ships.length;
  // The rough pass: system-frame positions and flags, refreshed SWEEP ships a frame.
  const rough = new Float64Array(3 * N);
  const flags = new Uint8Array(N); // 1 under way, 2 burning
  let sweep = 0, seeded = false;
  const w: NpcWhere = { frame: traffic.ports[0].body, r: { x: 0, y: 0, z: 0 }, state: 'port', at: null, from: null, to: null, next: 0, burning: false, voyage: null };

  const glintMat = glintMaterial();
  const glints: THREE.Sprite[] = [];
  for (let i = 0; i < MAX_GLINTS; i++) {
    const s = new THREE.Sprite(glintMat);
    s.frustumCulled = false;
    s.renderOrder = 6;
    s.visible = false;
    s.name = 'npc-glint';
    scene.add(s);
    glints.push(s);
  }
  // The placeholder hull for the marked ship: a unit box scaled to her class.
  const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardNodeMaterial({ color: 0x9a9ea2, roughness: 0.75, metalness: 0.2 }));
  box.name = 'npc-box';
  box.visible = false;
  box.frustumCulled = false;
  scene.add(box);
  const bp = { x: 0, y: 0, z: 0 }, bq = { x: 0, y: 0, z: 0 }, xAxis = new THREE.Vector3(1, 0, 0), dir = new THREE.Vector3();
  const labels: { el: HTMLDivElement; ship: NpcShip | null; x: number; y: number; z: number }[] = [];
  for (let i = 0; i < MAX_WIDE; i++) {
    const el = document.createElement('div');
    el.className = 'label npc';
    el.style.display = 'none';
    const slot = { el, ship: null as NpcShip | null, x: 0, y: 0, z: 0 };
    el.addEventListener('click', () => slot.ship && h.pick(slot.ship));
    layer.append(el);
    labels.push(slot);
  }
  let shown = 0;
  const screen = { x: 0, y: 0, visible: false };

  /** Where she is now in the system frame (the frames' bodies are placed for t already). */
  function place(s: NpcShip, t: number, out: Vec3): NpcWhere {
    traffic.where(s, t, w);
    const p = w.frame.pos;
    out.x = p.x + w.r.x; out.y = p.y + w.r.y; out.z = p.z + w.r.z;
    return w;
  }
  const tmp = { x: 0, y: 0, z: 0 };
  function roughPass(t: number, count: number) {
    for (let k = 0; k < count; k++) {
      const i = sweep;
      sweep = (sweep + 1) % N;
      const ww = place(traffic.ships[i], t, tmp);
      rough[3 * i] = tmp.x; rough[3 * i + 1] = tmp.y; rough[3 * i + 2] = tmp.z;
      flags[i] = (ww.state === 'under way' ? 1 : 0) | (ww.burning ? 2 : 0);
    }
  }

  const near: { i: number; d: number }[] = [];
  const placed: number[] = [];
  const burners: { i: number; d: number }[] = [];
  const pos = { x: 0, y: 0, z: 0 };

  return {
    /** Off: nothing drawn (another star system, say). */
    on: true,
    /** The contacts panel's switch: label every ship under way within `range` of `centre` (a live system-frame position). */
    wide: null as { range: number; centre: Vec3 } | null,
    /** The ship drawn as a placeholder box when near the camera (main.ts: the one gone to, held beside or looked at). */
    marked: null as NpcShip | null,
    /** Her system-frame position now, into out. */
    position(s: NpcShip, t: number, out: Vec3): Vec3 {
      place(s, t, out);
      return out;
    },
    /**
     * Before the render: pick and place. `cam` is the camera's system-frame
     * position (the scene is drawn relative to it), `focus` the point it looks
     * at and `dist` its distance from it.
     */
    update(t: number, cam: Vec3, focus: Vec3, dist: number, show: boolean, camera: THREE.PerspectiveCamera) {
      for (const g of glints) g.visible = false;
      shown = 0;
      box.visible = false;
      if (!show || !this.on) return;
      const m = this.marked;
      if (m) {
        place(m, t, bp);
        const x = bp.x - cam.x, y = bp.y - cam.y, z = bp.z - cam.z;
        if (Math.hypot(x, y, z) < 300e3) {
          place(m, t + 1, bq);
          const L = NPC_CLASSES[m.cls].length;
          box.position.set(x, y, z);
          box.scale.set(L, 0.25 * L, 0.25 * L);
          dir.set(bq.x - bp.x, bq.y - bp.y, bq.z - bp.z);
          if (dir.lengthSq() > 1e-6) box.quaternion.setFromUnitVectors(xAxis, dir.normalize());
          box.visible = true;
        }
      }
      if (!seeded) { roughPass(t, N); seeded = true; } else roughPass(t, SWEEP);
      const wide = this.wide;
      const reach = wide ? wide.range : Math.max(6 * dist, 2e7);
      const c = wide ? wide.centre : focus;
      near.length = burners.length = 0;
      for (let i = 0; i < N; i++) {
        const x = rough[3 * i], y = rough[3 * i + 1], z = rough[3 * i + 2];
        if (flags[i] & 1) {
          const d = Math.hypot(x - c.x, y - c.y, z - c.z);
          if (d < reach) near.push({ i, d: wide ? Math.hypot(x - cam.x, y - cam.y, z - cam.z) : d });
        }
        if (flags[i] & 2) burners.push({ i, d: Math.hypot(x - cam.x, y - cam.y, z - cam.z) });
      }
      near.sort((a, b) => a.d - b.d);
      burners.sort((a, b) => a.d - b.d);
      const pxAngle = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, innerHeight);
      let g = 0;
      for (const b of burners) {
        if (g >= MAX_GLINTS) break;
        const ww = place(traffic.ships[b.i], t, pos);
        if (!ww.burning) continue;
        const sp = glints[g++];
        const x = pos.x - cam.x, y = pos.y - cam.y, z = pos.z - cam.z;
        sp.position.set(x, y, z);
        sp.scale.setScalar(Math.hypot(x, y, z) * pxAngle * 3);
        sp.visible = true;
      }
      const most = wide ? MAX_WIDE : MAX_LABELS;
      for (const n of near) {
        if (shown >= most) break;
        const s = traffic.ships[n.i];
        const ww = place(s, t, pos);
        if (ww.state !== 'under way') continue;
        const L = labels[shown++];
        if (L.ship !== s) { L.ship = s; L.el.textContent = npcLabel(s); }
        L.x = pos.x - cam.x; L.y = pos.y - cam.y; L.z = pos.z - cam.z;
      }
    },
    /** After the render: the labels, projected as main.ts projects the others. */
    labels(project: (x: number, y: number, z: number, out: { x: number; y: number; visible: boolean }) => void) {
      placed.length = 0;
      for (let k = 0; k < MAX_WIDE; k++) {
        const L = labels[k];
        if (k >= shown) { if (L.el.style.display !== 'none') L.el.style.display = 'none'; continue; }
        project(L.x, L.y, L.z, screen);
        // Nearest first: a label overlapping one already placed is dropped.
        if (screen.visible) {
          for (let j = 0; j < placed.length; j += 2) {
            if (Math.abs(placed[j] - screen.x) < CLEAR_X && Math.abs(placed[j + 1] - screen.y) < CLEAR_Y) { screen.visible = false; break; }
          }
          if (screen.visible) placed.push(screen.x, screen.y);
        }
        L.el.style.display = screen.visible ? '' : 'none';
        if (screen.visible) L.el.style.transform = `translate(${screen.x.toFixed(1)}px, ${screen.y.toFixed(1)}px) translateY(-50%)`;
      }
    },
    /** Counts, for the debug hook. */
    counts() {
      let way = 0, burn = 0;
      for (let i = 0; i < N; i++) { if (flags[i] & 1) way++; if (flags[i] & 2) burn++; }
      return { ships: N, underWay: way, burning: burn, labelled: shown, glints: glints.filter((x) => x.visible).length };
    },
  };
}

export type TrafficView = ReturnType<typeof createTrafficView>;
