// Other ships, as seen (docs/npcs.md stages N1 and N2):
//  - a label with a small marker (the label layer's dot) on each ship under
//    way near the camera's focus, "brig Mary Tregarthen", nearest first, at
//    most MAX_LABELS; ships in port are on the station's Traffic board;
//  - the drive glint, as render/plume.ts draws it far off, on every ship whose
//    drive is burning anywhere in the system (torch packets on fast legs,
//    ferries on their hops, any ship at the start and end of a coast): a
//    point of light of fixed size on screen, hidden behind worlds by the
//    depth test.
//  - models (render/ships/npcmodels.ts: her class, and a variant from her
//    id; pooled, render/npcpool.ts) for every ship the near field flies
//    (sim/nearfield.ts: where it puts her, her attitude, drive and throttle),
//    and for the one ship marked (gone to, held beside or looked at) when she
//    is not among them, while under way within a few hundred km of the
//    camera: nose along her path, or along her thrust while her drive burns
//    (forward over the first half of the voyage, braking over the second).
//    Exhausts of the shared look, without lights; the far model beyond a few
//    km.
// Positions come from the voyage records (src/sim/traffic.ts): a rough pass
// over the whole fleet a few frames at a time picks who is near or burning,
// and those are placed exactly every frame.
import { setDamage } from './damageskin';
import type { DamageSource } from './damagelook';
import * as THREE from 'three/webgpu';
import { abs, exp, float, length, smoothstep, uv, vec3 as tvec3, vec4 } from 'three/tsl';
import type { Vec3 } from '../sim/kepler';
import { burnsCaloric, NPC_CLASSES, type NpcClassId } from '../sim/npcclass';
import { createExhaust, EXHAUST, exhausts, findAnchor, type Exhaust } from './plume';
import { npcModel, npcVariantKey, seedOf, setNpcLod } from './ships/npcmodels';
import { ModelPool, placeModel, type PoolItem } from './npcpool';
import type { NearShip } from '../sim/nearfield';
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
  /** The ships the near field flies now (sim/nearfield.ts ships()): each is drawn with her model. */
  near?: () => NearShip[];
  /** Her hull's marks and parts (a ship struck: sim/npcloose.ts), drawn on her model (render/damageskin.ts); null if sound. */
  damage?: (s: NpcShip, model?: THREE.Object3D) => DamageSource | null;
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
  // Models: every promoted ship (h.near), and the marked ship when she is not among them; pooled by variant.
  interface Item extends PoolItem { exhaust: Exhaust; cls: NpcClassId }
  let pending: { cls: NpcClassId; seed: number } = { cls: 'packet', seed: 0 };
  const pool = new ModelPool<Item>((key) => {
    const { cls, seed } = pending;
    const model = npcModel(cls, seed);
    model.name = `npc-model ${key}`;
    model.visible = false;
    scene.add(model);
    const c = NPC_CLASSES[cls];
    const kind = c.model === 'hoy' ? 'tug' : burnsCaloric(c) && c.model !== 'lander' && c.model !== 'lighter' ? 'packet' : 'lander';
    // No exhaust light: a light on her model would join the scene's light list while she is drawn, so every
    // lit material in the scene would shade it, and all of them recompile each time she appears or goes.
    return { key, model, cls, exhaust: npcExhaust(model, { ...EXHAUST[kind], light: 0 }) };
  }, (item) => {
    item.model.removeFromParent();
    exhausts.delete(item.exhaust);
  });
  const keep = new Set<string>();
  function itemFor(s: NpcShip): Item {
    const seed = seedOf(s.id);
    pending = { cls: s.cls, seed };
    return pool.take(s.id, npcVariantKey(s.cls, seed));
  }
  /** Show a lent model placed for a camera `d` m away: near or far detail, or nothing when below a pixel or so. */
  function show(it: Item, d: number, throttle: number, dt: number, camera: THREE.PerspectiveCamera) {
    const L = NPC_CLASSES[it.cls].length;
    it.model.visible = d < 1500 * L;
    if (!it.model.visible) return;
    setNpcLod(it.model, d);
    it.model.updateMatrixWorld(true);
    it.exhaust.update(dt, throttle, camera);
  }
  const bp = { x: 0, y: 0, z: 0 }, xAxis = new THREE.Vector3(1, 0, 0), dir = new THREE.Vector3();
  const wa: NpcWhere = { ...w, r: { x: 0, y: 0, z: 0 } }, wb: NpcWhere = { ...w, r: { x: 0, y: 0, z: 0 } };
  let lastFrame = 0;
  function npcExhaust(model: THREE.Object3D, look: (typeof EXHAUST)['packet']): Exhaust {
    const a = findAnchor(model, 'plume');
    const anchor = a ?? { host: model, pos: new THREE.Vector3(-NPC_CLASSES.packet.length / 2, 0, 0), dir: new THREE.Vector3(-1, 0, 0), radius: 3 };
    if (a) { a.old.visible = false; a.old.layers.disableAll(); }
    const ex = createExhaust(anchor, look);
    exhausts.add(ex);
    return ex;
  }
  /** Her heading: along her path (relative to the body whose sphere she is in), or along her thrust while burning. */
  function heading(s: NpcShip, t: number, burning: boolean): boolean {
    traffic.where(s, t, wa);
    traffic.where(s, t + 2, wb);
    if (wa.frame === wb.frame) dir.set(wb.r.x - wa.r.x, wb.r.y - wa.r.y, wb.r.z - wa.r.z);
    else {
      const p = wa.frame.pos, q = wb.frame.pos;
      dir.set(q.x + wb.r.x - p.x - wa.r.x, q.y + wb.r.y - p.y - wa.r.y, q.z + wb.r.z - p.z - wa.r.z);
    }
    if (dir.lengthSq() < 1e-8) return false;
    dir.normalize();
    const T = wa.voyage?.timing;
    if (burning && T && t > (T.depart + T.arrive) / 2) dir.negate(); // braking: tail first
    return true;
  }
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
    /** The ship drawn with her model when near the camera (main.ts: the one gone to, held beside or looked at). */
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
    update(t: number, cam: Vec3, focus: Vec3, dist: number, showAll: boolean, camera: THREE.PerspectiveCamera) {
      for (const g of glints) g.visible = false;
      shown = 0;
      const now = performance.now() / 1000, dt = Math.min(0.1, lastFrame ? now - lastFrame : 0);
      lastFrame = now;
      keep.clear();
      if (!showAll || !this.on) { pool.keepOnly(keep); return; }
      // Promoted ships: where the near field flies them, her attitude, her drive.
      for (const n of h.near?.() ?? []) {
        const it = itemFor(n.ship);
        keep.add(n.id);
        const d = placeModel(it.model, n.pos, n.q, cam);
        show(it, d, n.drive ? Math.max(0.05, n.throttle) : 0, dt, camera);
        if (it.model.visible) setDamage(it.model, h.damage?.(n.ship, it.model) ?? null, t); // her own marks, though the model is shared
      }
      // The marked ship, if not promoted: under way within 300 km, nose along her path or her thrust.
      const m = this.marked;
      if (m && !keep.has(m.id)) {
        const ww = place(m, t, bp);
        const x = bp.x - cam.x, y = bp.y - cam.y, z = bp.z - cam.z, d = Math.hypot(x, y, z);
        // Under way only: in port she is placed by the near field when it is on there, else at the station's centre.
        if (d < 300e3 && ww.state === 'under way') {
          const burning = ww.burning;
          const it = itemFor(m);
          keep.add(m.id);
          it.model.position.set(x, y, z);
          if (heading(m, t, burning)) it.model.quaternion.setFromUnitVectors(xAxis, dir);
          show(it, d, burning ? 1 : 0, dt, camera);
          if (it.model.visible) setDamage(it.model, h.damage?.(m, it.model) ?? null, t);
        }
      }
      pool.keepOnly(keep);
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
      // Ships the near field flies (at a port, its moorings, its pads, arriving and sailing): labelled where drawn, nearest first.
      const flown = [...(h.near?.() ?? [])].map((n) => ({ n, d: Math.hypot(n.pos.x - cam.x, n.pos.y - cam.y, n.pos.z - cam.z) })).sort((a, b) => a.d - b.d);
      const labelled = new Set<number>();
      for (const { n } of flown) {
        if (shown >= most) break;
        const L = labels[shown++];
        if (L.ship !== n.ship) { L.ship = n.ship; L.el.textContent = npcLabel(n.ship); }
        L.x = n.pos.x - cam.x; L.y = n.pos.y - cam.y; L.z = n.pos.z - cam.z;
        labelled.add(n.ship.idx);
      }
      for (const n of near) {
        if (shown >= most) break;
        const s = traffic.ships[n.i];
        if (labelled.has(s.idx)) continue;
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
      return {
        ships: N, underWay: way, burning: burn, labelled: shown, glints: glints.filter((x) => x.visible).length,
        models: [...pool.lent].filter(([, it]) => it.model.visible).map(([id, it]) => ({
          id, variant: it.model.userData.npc?.variant, far: it.model.getObjectByName('npc-far')?.visible ?? false, km: +(it.model.position.length() / 1000).toFixed(2), throttle: +it.exhaust.level.toFixed(2),
        })),
        pool: { lent: pool.lent.size, free: pool.freeCount(), made: pool.made, dropped: pool.dropped },
      };
    },
  };
}

export type TrafficView = ReturnType<typeof createTrafficView>;
