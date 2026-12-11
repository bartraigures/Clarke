// The star map: the stellar neighbourhood as a true 3D scatter in light-years,
// drawn in a scene of its own with its own camera. The plane of reference is
// the ecliptic (the game's x-y plane), moved up or down to pass through the
// map's centre. The arithmetic lives in sim/starmap.ts; this file draws it
// and handles the mouse while the map is open.
import * as THREE from 'three/webgpu';
import { float, instancedBufferAttribute, smoothstep, uniform, uv, vec4 } from 'three/tsl';
import { starLabel, type Catalogue, type Star } from '../sim/stars';
import {
  FADE_END, MAX_RADIUS, MIN_RADIUS, clampRadius, declutter, featured, fmtLy, lyBetween, mapStars, pick,
  projectPoint, ringRadii, ringStep,
} from '../sim/starmap';

export interface StarMapHooks {
  /** Where the ship is, ly from the Sun. */
  ship(out: number[]): void;
  /** Her name on the map. */
  shipName(): string;
  /** If a course is set, write the destination (ly from the Sun) into `out` and return its name. */
  course(out: number[]): string | null;
  /** Star systems the player has been to (or set out for). */
  visited(): readonly { star: Star | null }[];
  /** Open (or, with null, close) the star's fact panel. */
  select(s: Star | null): void;
  selected(): Star | null;
}

/** How many stars get a name and a stalk: the nearest to the centre, then the brightest named ones. */
const NEAREST = 24;
const BRIGHT = 24;
const MAX_STALKS = 128;
const MAX_LABELS = 96;
const MAX_VISITED = 128;
const RING_SEGMENTS = 128;
const SPOKES = 12;
const MAX_RINGS = 6;

const COL = {
  ring: new THREE.Color(0x2c6a5e),
  spoke: new THREE.Color(0x1a3a34),
  stalk: new THREE.Color(0x3f6f68),
  foot: new THREE.Color(0x24423d),
  course: new THREE.Color(0xffa040),
  select: new THREE.Color(0x58c8ff),
  trail: new THREE.Color(0x4d6b60),
  planets: new THREE.Color(0x58c8ff),
  visited: new THREE.Color(0xffcf8a),
};

type Shape = 'star' | 'ring' | 'diamond' | 'dot';

export function createStarMap(renderer: THREE.WebGPURenderer, cat: Catalogue, hooks: StarMapHooks) {
  const M = mapStars(cat);
  const entryOf = new Map<Star, number>();
  M.stars.forEach((s, i) => s && entryOf.set(s, i));

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x020607);
  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.01, 1e4);
  camera.up.set(0, 0, 1);

  // Shared by every shader: things fade out beyond the view radius from the centre.
  const uCentre = uniform(new THREE.Vector3());
  const uRadius = uniform(10);

  /** Point sprites, one instance each, all in a single draw. */
  function sprites(pos: THREE.InstancedBufferAttribute, shape: Shape, size: number | THREE.InstancedBufferAttribute, colour: THREE.Color | THREE.InstancedBufferAttribute, fades = true) {
    const p = instancedBufferAttribute<'vec3'>(pos, 'vec3');
    const d = uv().sub(0.5).length().mul(2); // 0 at the middle, 1 at the edge
    const shapeAlpha =
      shape === 'star' ? float(1).sub(d).saturate().pow(2).mul(1.6).min(1) :
      shape === 'dot' ? float(1).sub(smoothstep(0.55, 1, d)) :
      shape === 'ring' ? float(1).sub(smoothstep(0.05, 0.2, d.sub(0.75).abs())) :
      float(1).sub(smoothstep(0.05, 0.2, uv().sub(0.5).abs().x.add(uv().sub(0.5).abs().y).mul(2).sub(0.75).abs()));
    const fadeAlpha = fades ? float(1).sub(smoothstep(uRadius, uRadius.mul(FADE_END), p.sub(uCentre).length())) : float(1);
    const material = new THREE.PointsNodeMaterial({
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false, sizeAttenuation: false,
    });
    material.alphaToCoverage = false;
    material.positionNode = p;
    material.sizeNode = typeof size === 'number' ? float(size) : instancedBufferAttribute<'float'>(size, 'float').mul(shape === 'star' ? 1.8 : 1);
    material.colorNode = colour instanceof THREE.Color ? vec4(uniform(colour), 1) : vec4(instancedBufferAttribute<'vec3'>(colour, 'vec3'), 1);
    material.opacityNode = shapeAlpha.mul(fadeAlpha);
    const s = new THREE.Sprite(material);
    s.count = pos.count;
    s.frustumCulled = false;
    return s;
  }

  // ---- the stars, Sol among them ----
  const stars = sprites(
    new THREE.InstancedBufferAttribute(M.pos, 3), 'star',
    new THREE.InstancedBufferAttribute(M.size, 1), new THREE.InstancedBufferAttribute(M.colour, 3),
  );
  stars.renderOrder = 2;

  // ---- rings round stars with real, catalogued planets ----
  const withPlanets = Object.keys(cat.planets).map((k) => entryOf.get(cat.stars[Number(k)])).filter((i): i is number => i !== undefined);
  const planetPos = new Float32Array(withPlanets.length * 3);
  withPlanets.forEach((i, k) => planetPos.set(M.pos.subarray(i * 3, i * 3 + 3), k * 3));
  const planetRings = sprites(new THREE.InstancedBufferAttribute(planetPos, 3), 'ring', 13, COL.planets);
  planetRings.renderOrder = 3;

  // ---- diamonds round systems already visited ----
  const visitedAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_VISITED * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const visitedMarks = sprites(visitedAttr, 'diamond', 19, COL.visited, false);
  visitedMarks.renderOrder = 3;

  // ---- feet of the stalks ----
  const footAttr = new THREE.InstancedBufferAttribute(new Float32Array((MAX_STALKS + 1) * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const feet = sprites(footAttr, 'dot', 4, COL.foot, false);
  feet.renderOrder = 1;

  function lines(capacity: number, opacity: number) {
    const geo = new THREE.BufferGeometry();
    const pos = new THREE.BufferAttribute(new Float32Array(capacity * 6), 3).setUsage(THREE.DynamicDrawUsage);
    const col = new THREE.BufferAttribute(new Float32Array(capacity * 6), 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', pos);
    geo.setAttribute('color', col);
    geo.setDrawRange(0, 0);
    const l = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity, depthWrite: false, depthTest: false, toneMapped: false,
    }));
    l.frustumCulled = false;
    let n = 0;
    return {
      object: l,
      begin() { n = 0; },
      add(ax: number, ay: number, az: number, bx: number, by: number, bz: number, c: THREE.Color, k = 1) {
        if (n >= capacity) return;
        const p = pos.array, a = col.array, o = n * 6;
        p[o] = ax; p[o + 1] = ay; p[o + 2] = az; p[o + 3] = bx; p[o + 4] = by; p[o + 5] = bz;
        a[n * 6] = a[n * 6 + 3] = c.r * k;
        a[n * 6 + 1] = a[n * 6 + 4] = c.g * k;
        a[n * 6 + 2] = a[n * 6 + 5] = c.b * k;
        n++;
      },
      end() {
        geo.setDrawRange(0, n * 2);
        pos.needsUpdate = col.needsUpdate = true;
      },
    };
  }
  // The reference plane, drawn about the origin and moved to the centre.
  const grid = lines(MAX_RINGS * RING_SEGMENTS + SPOKES + 4, 0.8);
  const stalks = lines(MAX_STALKS + 1, 0.75);
  const paths = lines(4, 0.9);
  scene.add(grid.object, stalks.object, paths.object, feet, stars, planetRings, visitedMarks);

  // ---- HTML: labels, selection ring, control bar ----
  const root = document.createElement('div');
  root.id = 'map';
  root.style.display = 'none';
  const layer = document.createElement('div');
  layer.className = 'maplayer';
  const bar = document.createElement('div');
  bar.className = 'mapbar';
  bar.innerHTML =
    `<div class="title">STAR MAP <i>ecliptic plane through the centre</i></div><div class="info"></div><div class="sel"></div>` +
    `<div class="row"><button data-act="star" title="Centre on the selected star (c, or double-click it)">Centre on selected</button>` +
    `<button data-act="ship" title="Centre on the ship (z)">Centre on ship</button>` +
    `<button data-act="close" title="Close the map (m or Esc)">Close</button></div>`;
  root.append(layer, bar);
  document.getElementById('labels')!.after(root);
  const info = bar.querySelector<HTMLDivElement>('.info')!, selInfo = bar.querySelector<HTMLDivElement>('.sel')!;
  const mark = document.createElement('div');
  mark.className = 'starmark';
  layer.append(mark);

  const pool: { el: HTMLDivElement; name: HTMLSpanElement; dist: HTMLElement; entry: number; text: string; d: string }[] = [];
  for (let k = 0; k < MAX_LABELS; k++) {
    const el = document.createElement('div');
    el.className = 'label maplabel';
    el.style.display = 'none';
    const name = document.createElement('span'), dist = document.createElement('i');
    el.append(name, dist);
    const slot = { el, name, dist, entry: -1, text: '', d: '' };
    el.addEventListener('click', () => slot.entry >= 0 && choose(slot.entry));
    el.addEventListener('dblclick', () => slot.entry >= 0 && (choose(slot.entry), centreOn(slot.entry)));
    layer.append(el);
    pool.push(slot);
  }
  const shipLabel = document.createElement('div');
  shipLabel.className = 'label ship';
  shipLabel.addEventListener('click', () => centreOnShip());
  layer.append(shipLabel);
  const ringLabels = Array.from({ length: MAX_RINGS }, () => {
    const el = document.createElement('div');
    el.className = 'ringlabel';
    layer.append(el);
    return el;
  });

  // ---- view state ----
  const view = { yaw: -Math.PI / 2, pitch: 0.55, radius: 12 };
  const centre = [0, 0, 0];
  /** Where the centre is heading: the ship (followed) or a fixed point. */
  let follow = true, locked = false;
  const fixed = [0, 0, 0];
  let fixedName = '';
  let open = false;
  let solSelected = false;
  const shipAt = [0, 0, 0], dest = [0, 0, 0], tmpV = [0, 0, 0];

  function choose(i: number) {
    const s = M.stars[i];
    solSelected = !s;
    hooks.select(s);
  }
  function selectedEntry(): number {
    const s = hooks.selected();
    if (s) {
      solSelected = false;
      return entryOf.get(s) ?? -1;
    }
    return solSelected ? M.sol : -1;
  }
  function centreOn(i: number) {
    if (i < 0) return;
    fixed[0] = M.pos[i * 3]; fixed[1] = M.pos[i * 3 + 1]; fixed[2] = M.pos[i * 3 + 2];
    const s = M.stars[i];
    fixedName = s ? starLabel(s) : 'Sol';
    follow = false;
    locked = false;
  }
  function centreOnShip() {
    follow = true;
    locked = false;
  }

  // ---- mouse ----
  let dragging = false, moved = 0;
  const down = { x: 0, y: 0 };
  const vp = new THREE.Matrix4();
  const pickAt = (x: number, y: number) => pick(M, vp.elements, innerWidth, innerHeight, x, y, centre, view.radius);
  let lastX = 0, lastY = 0;
  root.addEventListener('pointerdown', (e) => {
    if (e.target !== root || e.button !== 0) return;
    dragging = true;
    moved = 0;
    down.x = lastX = e.clientX;
    down.y = lastY = e.clientY;
    root.setPointerCapture(e.pointerId);
  });
  root.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    moved = Math.max(moved, Math.hypot(e.clientX - down.x, e.clientY - down.y));
    view.yaw -= (e.clientX - lastX) * 0.005;
    view.pitch = Math.max(-1.5, Math.min(1.5, view.pitch + (e.clientY - lastY) * 0.005));
    lastX = e.clientX;
    lastY = e.clientY;
  });
  root.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    if (moved < 4) {
      const i = pickAt(e.clientX, e.clientY);
      if (i >= 0) choose(i);
    }
  });
  root.addEventListener('dblclick', (e) => {
    if (e.target !== root) return;
    const i = pickAt(e.clientX, e.clientY);
    if (i >= 0) {
      choose(i);
      centreOn(i);
    }
  });
  root.addEventListener('wheel', (e) => {
    e.preventDefault();
    view.radius = clampRadius(view.radius * Math.exp(e.deltaY * 0.0015));
  }, { passive: false });
  bar.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    b.blur();
    const act = b.dataset.act;
    if (act === 'star') centreOn(selectedEntry());
    else if (act === 'ship') centreOnShip();
    else if (act === 'close') setOpen(false);
  });

  function setOpen(on: boolean) {
    open = on;
    root.style.display = on ? '' : 'none';
    document.body.classList.toggle('mapopen', on);
    if (on) {
      // Open on the ship.
      follow = true;
      hooks.ship(shipAt);
      centre[0] = shipAt[0]; centre[1] = shipAt[1]; centre[2] = shipAt[2];
      locked = true;
      lastKey = '';
    }
  }

  // ---- per-frame state, kept to avoid allocating ----
  let feat: number[] = [];
  const featAt = [NaN, NaN, NaN];
  let featRadius = 0;
  const order: number[] = []; // entries to label, most important first
  const boxes = new Float32Array((MAX_LABELS + 1) * 4);
  const keep = new Uint8Array(MAX_LABELS + 1);
  const scr = { x: 0, y: 0, depth: 0 };
  const scrX = new Float32Array(MAX_LABELS), scrY = new Float32Array(MAX_LABELS);
  const isNamed = (i: number) => !!M.stars[i]?.name;
  let gridKey = '';
  let lastKey = '';
  let lastSel = '';

  function rebuildGrid() {
    const rings = ringRadii(view.radius, MAX_RINGS);
    const key = `${rings.length}|${rings[0]}|${view.radius.toPrecision(3)}`;
    if (key === gridKey) return;
    gridKey = key;
    grid.begin();
    for (const r of rings) {
      for (let k = 0; k < RING_SEGMENTS; k++) {
        const a0 = (k / RING_SEGMENTS) * 2 * Math.PI, a1 = ((k + 1) / RING_SEGMENTS) * 2 * Math.PI;
        grid.add(r * Math.cos(a0), r * Math.sin(a0), 0, r * Math.cos(a1), r * Math.sin(a1), 0, COL.ring);
      }
    }
    const R = view.radius;
    for (let k = 0; k < SPOKES; k++) {
      const a = (k / SPOKES) * 2 * Math.PI;
      // The spoke towards the March equinox (+x) a little brighter, for bearings.
      grid.add(0, 0, 0, R * Math.cos(a), R * Math.sin(a), 0, COL.spoke, k === 0 ? 2.2 : 1);
    }
    grid.end();
  }

  function render(dt: number) {
    // Centre: follow the ship, or ease towards a fixed point.
    hooks.ship(shipAt);
    const goal = follow ? shipAt : fixed;
    if (locked) {
      centre[0] = goal[0]; centre[1] = goal[1]; centre[2] = goal[2];
    } else {
      const k = 1 - Math.exp(-dt * 7);
      for (let a = 0; a < 3; a++) centre[a] += (goal[a] - centre[a]) * k;
      if (lyBetween(centre, goal) < view.radius * 1e-3) locked = true;
    }
    uCentre.value.set(centre[0], centre[1], centre[2]);
    uRadius.value = view.radius;

    // Camera.
    const D = view.radius / Math.tan((camera.fov * Math.PI) / 360) * 1.15;
    const cp = Math.cos(view.pitch);
    camera.position.set(
      centre[0] + D * cp * Math.cos(view.yaw), centre[1] + D * cp * Math.sin(view.yaw), centre[2] + D * Math.sin(view.pitch),
    );
    camera.near = D * 0.01;
    camera.far = D * 4;
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    camera.lookAt(centre[0], centre[1], centre[2]);
    camera.updateMatrixWorld();
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);

    rebuildGrid();
    grid.object.position.set(centre[0], centre[1], centre[2]);

    // Which stars are named: worked out again only when the view has shifted.
    if (Math.abs(view.radius / featRadius - 1) > 0.03 || lyBetween(centre, featAt) > view.radius * 0.02 || !(featRadius > 0)) {
      feat = featured(M, centre, view.radius, NEAREST, BRIGHT, isNamed);
      featAt[0] = centre[0]; featAt[1] = centre[1]; featAt[2] = centre[2];
      featRadius = view.radius;
    }

    const sel = selectedEntry();
    const courseName = hooks.course(dest);
    const destEntry = courseName ? nearestEntry(dest) : -1;

    // Visited systems.
    let nv = 0;
    order.length = 0;
    if (sel >= 0) order.push(sel);
    if (destEntry >= 0 && destEntry !== sel) order.push(destEntry);
    if (!order.includes(M.sol)) order.push(M.sol);
    for (const S of hooks.visited()) {
      const i = S.star ? entryOf.get(S.star) : undefined;
      if (i === undefined) continue;
      if (nv < MAX_VISITED) {
        const v = visitedAttr.array;
        v[nv * 3] = M.pos[i * 3]; v[nv * 3 + 1] = M.pos[i * 3 + 1]; v[nv * 3 + 2] = M.pos[i * 3 + 2];
        nv++;
      }
      if (!order.includes(i)) order.push(i);
    }
    visitedMarks.count = nv;
    visitedMarks.visible = nv > 0;
    visitedAttr.needsUpdate = true;
    for (const i of feat) if (order.length < MAX_LABELS && !order.includes(i)) order.push(i);

    // Stalks down (or up) to the plane, with a dot at the foot.
    const lim = view.radius * FADE_END;
    const cz = centre[2];
    stalks.begin();
    let nf = 0;
    const stalk = (x: number, y: number, z: number, c: THREE.Color) => {
      stalks.add(x, y, z, x, y, cz, c);
      footAttr.array[nf * 3] = x; footAttr.array[nf * 3 + 1] = y; footAttr.array[nf * 3 + 2] = cz;
      nf++;
    };
    for (const i of order) {
      const o = i * 3;
      tmpV[0] = M.pos[o]; tmpV[1] = M.pos[o + 1]; tmpV[2] = M.pos[o + 2];
      if (nf < MAX_STALKS && lyBetween(tmpV, centre) < lim) stalk(tmpV[0], tmpV[1], tmpV[2], i === sel ? COL.select : COL.stalk);
    }
    stalk(shipAt[0], shipAt[1], shipAt[2], COL.course);
    stalks.end();
    feet.count = nf;
    footAttr.needsUpdate = true;

    // Lines: Sol to the ship, the ship to her destination, the ship to the selected star.
    paths.begin();
    const away = Math.hypot(shipAt[0], shipAt[1], shipAt[2]);
    if (away > 1e-3) paths.add(0, 0, 0, shipAt[0], shipAt[1], shipAt[2], COL.trail, 0.8);
    if (courseName) paths.add(shipAt[0], shipAt[1], shipAt[2], dest[0], dest[1], dest[2], COL.course);
    if (sel >= 0) paths.add(shipAt[0], shipAt[1], shipAt[2], M.pos[sel * 3], M.pos[sel * 3 + 1], M.pos[sel * 3 + 2], COL.select);
    paths.end();

    renderer.render(scene, camera);
    placeLabels(sel, destEntry);
    readout(sel, courseName);
  }

  /** The map entry at a point (to name the destination), or -1. */
  function nearestEntry(p: number[]): number {
    if (Math.hypot(p[0], p[1], p[2]) < 1e-6) return M.sol;
    const T = hooks.visited();
    for (const S of T) {
      const i = S.star ? entryOf.get(S.star) : undefined;
      if (i !== undefined && Math.abs(M.pos[i * 3] - p[0]) + Math.abs(M.pos[i * 3 + 1] - p[1]) + Math.abs(M.pos[i * 3 + 2] - p[2]) < 1e-3) return i;
    }
    return -1;
  }

  function placeLabels(sel: number, destEntry: number) {
    const W = innerWidth, H = innerHeight;
    // The ship first: she always gets her label.
    let n = 0;
    const shipOn = projectPoint(vp.elements, shipAt[0], shipAt[1], shipAt[2], W, H, scr);
    const shipName = hooks.shipName();
    if (shipLabel.textContent !== shipName) shipLabel.textContent = shipName;
    shipLabel.style.display = shipOn ? '' : 'none';
    if (shipOn) shipLabel.style.transform = `translate(${scr.x.toFixed(1)}px, ${scr.y.toFixed(1)}px) translateY(-50%)`;
    boxes[0] = shipOn ? scr.x : 0; boxes[1] = scr.y - 8; boxes[2] = shipOn ? 18 + shipName.length * 6.6 : 0; boxes[3] = 16;
    n = 1;
    let used = 0;
    for (const i of order) {
      if (used >= MAX_LABELS) break;
      const o = i * 3;
      const on = projectPoint(vp.elements, M.pos[o], M.pos[o + 1], M.pos[o + 2], W, H, scr) &&
        scr.x > -60 && scr.x < W + 20 && scr.y > -20 && scr.y < H + 20;
      const slot = pool[used];
      if (slot.entry !== i) {
        slot.entry = i;
        const s = M.stars[i];
        slot.text = s ? starLabel(s) : 'Sol';
        slot.name.textContent = slot.text;
        slot.el.classList.toggle('named', !s || !!s.name);
        slot.el.classList.toggle('sol', !s);
      }
      slot.el.classList.toggle('selected', i === sel);
      slot.el.classList.toggle('dest', i === destEntry);
      // Distance: from the ship for the selected star, otherwise from the map's centre.
      const from = i === sel ? shipAt : centre;
      tmpV[0] = M.pos[o]; tmpV[1] = M.pos[o + 1]; tmpV[2] = M.pos[o + 2];
      const dl = lyBetween(tmpV, from);
      const d = dl < 1e-3 ? '' : i === sel ? `  ${fmtLy(dl)} from ${shipName}` : `  ${fmtLy(dl)}`;
      if (d !== slot.d) {
        slot.d = d;
        slot.dist.textContent = d;
      }
      scrX[used] = scr.x; scrY[used] = scr.y;
      const b = n * 4;
      boxes[b] = on ? scr.x : 0; boxes[b + 1] = scr.y - 8; boxes[b + 2] = on ? 12 + (slot.text.length + d.length) * 6.6 : 0; boxes[b + 3] = 16;
      n++;
      used++;
    }
    declutter(boxes, n, keep);
    for (let k = 0; k < pool.length; k++) {
      const slot = pool[k];
      // The selected star (first in the order) is always shown.
      const show = k < used && (keep[k + 1] === 1 || (slot.entry === sel && boxes[(k + 1) * 4 + 2] > 0));
      slot.el.style.display = show ? '' : 'none';
      if (show) slot.el.style.transform = `translate(${scrX[k].toFixed(1)}px, ${scrY[k].toFixed(1)}px) translateY(-50%)`;
    }
    // Selection ring.
    const selOn = sel >= 0 && projectPoint(vp.elements, M.pos[sel * 3], M.pos[sel * 3 + 1], M.pos[sel * 3 + 2], W, H, scr);
    mark.style.display = selOn ? '' : 'none';
    if (selOn) mark.style.transform = `translate(${scr.x.toFixed(1)}px, ${scr.y.toFixed(1)}px)`;
    // Range rings, labelled on the side nearest the eye.
    const rings = ringRadii(view.radius, MAX_RINGS);
    const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw);
    for (let k = 0; k < ringLabels.length; k++) {
      const el = ringLabels[k], r = rings[k];
      const on = r !== undefined && projectPoint(vp.elements, centre[0] + r * cy, centre[1] + r * sy, centre[2], W, H, scr);
      el.style.display = on ? '' : 'none';
      if (!on) continue;
      const t = `${r} ly`;
      if (el.textContent !== t) el.textContent = t;
      el.style.transform = `translate(${scr.x.toFixed(1)}px, ${scr.y.toFixed(1)}px)`;
    }
  }

  function readout(sel: number, courseName: string | null) {
    const name = hooks.shipName();
    const fromSol = Math.hypot(shipAt[0], shipAt[1], shipAt[2]);
    const centreName = follow ? name : fixedName;
    const key = `${view.radius.toPrecision(3)}|${centreName}|${fmtLy(fromSol)}|${courseName}`;
    if (key !== lastKey) {
      lastKey = key;
      info.textContent =
        `centre ${centreName}   view ${fmtLy(view.radius)} radius   rings every ${ringStep(view.radius, MAX_RINGS)} ly\n` +
        `${name} ${fromSol < 1e-3 ? 'at Sol' : `${fmtLy(fromSol)} from Sol`}${courseName ? `   course for ${courseName}` : ''}`;
    }
    let s = '';
    if (sel >= 0) {
      tmpV[0] = M.pos[sel * 3]; tmpV[1] = M.pos[sel * 3 + 1]; tmpV[2] = M.pos[sel * 3 + 2];
      const st = M.stars[sel];
      s = `selected ${st ? starLabel(st) : 'Sol'}: ${fmtLy(lyBetween(tmpV, shipAt))} from ${name}` +
        (st ? `, ${fmtLy(Math.hypot(tmpV[0], tmpV[1], tmpV[2]))} from Sol` : '');
    }
    if (s !== lastSel) {
      lastSel = s;
      selInfo.textContent = s;
    }
  }

  return {
    get open() { return open; },
    setOpen,
    toggle() { setOpen(!open); },
    /** Keys the map itself answers to while open; true if used. */
    key(k: string): boolean {
      if (k === 'c') return centreOn(selectedEntry()), true;
      if (k === 'z') return centreOnShip(), true;
      return false;
    },
    render,
    limits: { MIN_RADIUS, MAX_RADIUS, NEAREST, BRIGHT },
  };
}
