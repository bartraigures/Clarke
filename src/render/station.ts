// The standard wheel station: a spoked rim round a hub with a docking port at
// each end. Built in metres to the proportions the collision code uses, and
// painted with things of known size (4 m hull plates, 1.2 m windows, a ranging
// target round each port) so a pilot can judge distance by eye.
import * as THREE from 'three/webgpu';
import { layout, toStation, wheelAngle } from '../sim/collision';
import { stationPorts } from '../sim/docking';
import { isCarrier } from '../sim/carrier';
import type { Body } from '../sim/system';
import { buildCarrier } from './carrier';

const CREAM = '#e4dccb', ORANGE = '#d9622b', CHARCOAL = '#2c2d30', LIT = '#ffd98a';

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

interface Paint {
  g: CanvasRenderingContext2D;
  /** The same picture in light only: what glows in shadow. */
  e: CanvasRenderingContext2D;
  w: number;
  h: number;
}

function canvases(w: number, h: number): Paint & { finish: () => { map: THREE.CanvasTexture; glow: THREE.CanvasTexture } } {
  const a = document.createElement('canvas'), b = document.createElement('canvas');
  a.width = b.width = w;
  a.height = b.height = h;
  const g = a.getContext('2d')!, e = b.getContext('2d')!;
  e.fillStyle = '#000';
  e.fillRect(0, 0, w, h);
  return {
    g, e, w, h,
    finish: () => {
      const map = new THREE.CanvasTexture(a), glow = new THREE.CanvasTexture(b);
      for (const t of [map, glow]) {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
      }
      return { map, glow };
    },
  };
}

/** Hull plating: plates `plate` px square in slightly varying tones, with seams, rivet rows and grime. */
function plating(p: Paint, plate: number, rnd: () => number, base = CREAM) {
  const { g, w, h } = p;
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += plate) {
    for (let x = 0; x < w; x += plate * (rnd() < 0.3 ? 2 : 1)) {
      const t = rnd();
      g.fillStyle = t < 0.5 ? `rgba(0, 0, 0, ${0.02 + t * 0.14})` : `rgba(255, 255, 255, ${(t - 0.5) * 0.16})`;
      g.fillRect(x, y, plate * 2, plate);
    }
  }
  g.strokeStyle = 'rgba(30, 25, 20, 0.45)';
  g.lineWidth = Math.max(1, plate / 24);
  for (let y = 0; y <= h; y += plate) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  for (let x = 0; x <= w; x += plate) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  for (let k = 0; k < (w * h) / 500; k++) {
    g.fillStyle = `rgba(${60 + rnd() * 40}, ${45 + rnd() * 30}, 30, ${0.03 + rnd() * 0.08})`;
    const s = 1 + rnd() * plate * 0.12;
    g.fillRect(rnd() * w, rnd() * h, s * (1 + rnd() * 4), s);
  }
}

function hazard(g: CanvasRenderingContext2D, y: number, height: number, w: number) {
  g.fillStyle = '#e8b62a';
  g.fillRect(0, y, w, height);
  g.fillStyle = CHARCOAL;
  for (let x = -height; x < w; x += height * 2) {
    g.beginPath();
    g.moveTo(x, y + height); g.lineTo(x + height, y); g.lineTo(x + height * 2, y); g.lineTo(x + height, y + height);
    g.fill();
  }
}

/**
 * A ranging target round a port. Rings every 10 m with
 * their radius painted beside them, a cross to line up on, lamps every 5 m
 * along the cross, and a solid arrow marking the station's "up" for roll.
 */
function capSkin(radius: number, seed: number) {
  const S = 2048, PX = S / (2 * radius), C = S / 2;
  const p = canvases(S, S);
  const rnd = rng(seed);
  plating(p, 4 * PX, rnd, '#8d8a82');
  const { g, e } = p;
  g.lineWidth = 0.5 * PX;
  for (let r = 10; r < radius; r += 10) {
    g.strokeStyle = r % 20 === 0 ? '#f4efe3' : ORANGE;
    g.beginPath();
    g.arc(C, C, r * PX, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#f4efe3';
    g.font = `900 ${3.2 * PX}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
    g.textAlign = 'left';
    g.textBaseline = 'bottom';
    for (const a of [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4]) {
      g.fillText(String(r), C + Math.cos(a) * r * PX + PX, C + Math.sin(a) * r * PX);
    }
  }
  // The cross, with a lamp every 5 m.
  g.fillStyle = '#f4efe3';
  g.fillRect(C - radius * PX, C - 0.4 * PX, 2 * radius * PX, 0.8 * PX);
  g.fillRect(C - 0.4 * PX, C - radius * PX, 0.8 * PX, 2 * radius * PX);
  for (let r = 10; r < radius; r += 5) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (const ctx of [g, e]) {
        ctx.fillStyle = dy < 0 ? '#7dffb0' : '#fff2dc'; // the "up" arm is green
        ctx.beginPath();
        ctx.arc(C + dx * r * PX, C + dy * r * PX, 0.45 * PX, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  // "Up" arrow, 8 m long, pointing away from the port.
  g.fillStyle = ORANGE;
  g.beginPath();
  g.moveTo(C, C - 54 * PX); g.lineTo(C - 4 * PX, C - 46 * PX); g.lineTo(C + 4 * PX, C - 46 * PX);
  g.fill();
  // Hazard collar round the port itself, 4 to 8 m out, in twelve blocks.
  for (let k = 0; k < 24; k++) {
    g.fillStyle = k % 2 ? CHARCOAL : '#e8b62a';
    g.beginPath();
    g.moveTo(C, C);
    g.arc(C, C, 8 * PX, (k * Math.PI) / 12, ((k + 1) * Math.PI) / 12);
    g.fill();
  }
  g.fillStyle = CHARCOAL;
  g.beginPath();
  g.arc(C, C, 4 * PX, 0, Math.PI * 2);
  g.fill();
  const t = p.finish();
  t.map.wrapS = t.map.wrapT = t.glow.wrapS = t.glow.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

const loader = new THREE.TextureLoader();
const CREAM_TILE = loader.load(`${import.meta.env.BASE_URL}textures/hull-cream.jpg`);
const MECH_TILE = loader.load(`${import.meta.env.BASE_URL}textures/hull-mech.jpg`);
for (const t of [CREAM_TILE, MECH_TILE]) {
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
}
/** Metres covered by one repeat of the plating picture. Its panels then come out 5 to 9 m across. */
const TILE = 22;

/** One 64 m square of lit windows, to glow over the plating. Returns the glow picture only. */
function windowGlow(seed: number): THREE.CanvasTexture {
  const PX = 8;
  const p = canvases(64 * PX, 64 * PX);
  const rnd = rng(seed);
  for (const y of [6, 11, 16, 38, 43, 48]) {
    for (let x = 1; x < 64; x += 3.2) {
      if (rnd() < 0.42) {
        p.e.fillStyle = LIT;
        p.e.fillRect(x * PX, y * PX, 1.4 * PX, 1.1 * PX);
      }
    }
  }
  return p.finish().glow;
}

/** Hull plating over an area `across` by `down` metres, optionally with window lights. */
function plated(across: number, down: number, glow?: THREE.Texture, tile = CREAM_TILE): THREE.MeshStandardMaterial {
  const map = tile.clone();
  map.repeat.set(Math.max(1, Math.round(across / TILE)), Math.max(1, Math.round(down / TILE)));
  let emissiveMap: THREE.Texture | undefined;
  if (glow) {
    emissiveMap = glow.clone();
    emissiveMap.repeat.set(Math.max(1, Math.round(across / 64)), Math.max(1, Math.round(down / 64)));
  }
  return new THREE.MeshStandardMaterial({
    map, emissiveMap, emissive: emissiveMap ? 0xffffff : 0x000000, emissiveIntensity: 1.6, roughness: 0.8, metalness: 0.1,
  });
}

/** Paint that lies over the plating: see-through except where there is livery. */
function livery(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeatX = 1): THREE.MeshStandardMaterial {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  draw(g);
  // Worn paint: nick small holes in it.
  const rnd = rng(w * 31 + h);
  g.globalCompositeOperation = 'destination-out';
  for (let k = 0; k < 2500; k++) {
    g.fillStyle = `rgba(0, 0, 0, ${0.3 + rnd() * 0.6})`;
    g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 5, 1 + rnd() * 3);
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeatX, 1);
  return new THREE.MeshStandardMaterial({
    map, transparent: true, alphaTest: 0.5, roughness: 0.75, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
}

const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';

/** A flat face of the core: plating, twelve bay recesses with their numbers, and a big central mark. */
function faceSkin(coreR: number, bays: { x: number; y: number; name: string }[], seed: number): THREE.MeshStandardMaterial {
  const S = 4096, PX = S / (2 * coreR), C = S / 2;
  const p = canvases(S, S);
  const { g, e } = p;
  plating(p, 8 * PX, rng(seed));
  for (const bay of bays) {
    const a = Math.atan2(bay.y, bay.x), r0 = 0.4 * coreR, r1 = 0.82 * coreR, half = 0.2;
    // Canvas y runs downward, so angles are mirrored.
    const pt = (r: number, da: number): [number, number] => [C + r * Math.cos(a + da) * PX, C - r * Math.sin(a + da) * PX];
    g.beginPath();
    g.moveTo(...pt(r0, -half * 0.8)); g.lineTo(...pt(r1, -half)); g.lineTo(...pt(r1, half)); g.lineTo(...pt(r0, half * 0.8));
    g.closePath();
    g.fillStyle = '#5a5b5e';
    g.fill();
    g.strokeStyle = '#e8b62a';
    g.lineWidth = 2.5 * PX;
    g.setLineDash([6 * PX, 4 * PX]);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = CHARCOAL;
    g.font = `900 ${0.085 * coreR * PX}px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(bay.name, ...pt(0.895 * coreR, 0));
    // Bay floodlights at the outer corners.
    for (const da of [-half, half]) {
      for (const ctx of [g, e]) {
        ctx.fillStyle = '#fff2dc';
        ctx.beginPath();
        ctx.arc(...pt(r1 + 4, da), 2.2 * PX, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  g.strokeStyle = '#b8322a';
  g.lineWidth = 0.014 * coreR * PX;
  for (const r of [0.12, 0.22]) {
    g.beginPath();
    g.arc(C, C, r * coreR * PX, 0, Math.PI * 2);
    g.stroke();
  }
  g.fillStyle = CHARCOAL;
  g.fillRect(C - 0.3 * coreR * PX, C - PX, 0.6 * coreR * PX, 2 * PX);
  g.fillRect(C - PX, C - 0.3 * coreR * PX, 2 * PX, 0.6 * coreR * PX);
  const t = p.finish();
  for (const x of [t.map, t.glow]) x.wrapS = x.wrapT = THREE.ClampToEdgeWrapping;
  // The faces are floodlit: they show dimly by their own light even in shadow.
  return new THREE.MeshStandardMaterial({
    map: t.map, emissiveMap: t.map, emissive: 0xffffff, emissiveIntensity: 0.22, roughness: 0.8, metalness: 0.1,
  });
}

/** Diagonal livery blocks and a big numeral, for the outside of a band `aspect` times longer than wide. */
const bandPaint = (numeral: string, repeat: number) =>
  livery(2048, 256, (g) => {
    for (const [x, colour] of [[260, ORANGE], [520, '#b8322a']] as const) {
      g.fillStyle = colour;
      g.beginPath();
      g.moveTo(x, 256); g.lineTo(x + 210, 256); g.lineTo(x + 420, 0); g.lineTo(x + 210, 0);
      g.fill();
    }
    g.fillStyle = '#b8322a';
    g.font = `900 190px ${FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(numeral, 1400, 136);
  }, repeat);

/**
 * Build a station, in metres: a still twelve-sided core with docking bays on
 * its two faces (the station's z axis), and two habitat rings turning on an
 * axle through it (the x axis). The rings are the groups "ring+" and "ring-".
 */
export function buildStation(body: Body): THREE.Group {
  if (isCarrier(body)) return buildCarrier(body);
  const L = layout(body);
  if (L.design === 'spine') return buildSpine(body);
  const seed = [...body.def.id].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) >>> 0;
  // Modelled in the station's own axes, then turned to its fixed attitude (axle to the north).
  const whole = new THREE.Group();
  const out = new THREE.Group();
  out.rotation.y = -Math.PI / 2;
  whole.add(out);
  const glow = windowGlow(seed);
  const ports = stationPorts(body).map((p) => ({ ...p, pos: toStation(p.pos) }));

  // ---- the still core ----
  const side = plated(2 * Math.PI * L.coreR, 2 * L.coreHalf, glow);
  side.flatShading = true;
  const core = new THREE.Mesh(new THREE.CylinderGeometry(L.coreR, L.coreR, 2 * L.coreHalf, 12, 1, true), side);
  core.rotation.x = Math.PI / 2;
  out.add(core);
  // Livery and the station's name round the core's sides.
  const sidePaint = livery(4096, 512, (g) => {
    for (const x0 of [0, 2048]) {
      for (const [x, colour] of [[150, ORANGE], [420, '#b8322a']] as const) {
        g.fillStyle = colour;
        g.beginPath();
        g.moveTo(x0 + x, 512); g.lineTo(x0 + x + 230, 512); g.lineTo(x0 + x + 560, 0); g.lineTo(x0 + x + 330, 0);
        g.fill();
      }
      g.fillStyle = CHARCOAL;
      g.font = `italic 900 210px ${FONT}`;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(body.def.name.toUpperCase(), x0 + 1000, 262, 950);
    }
    hazard(g, 0, 26, 4096);
    hazard(g, 486, 26, 4096);
  });
  sidePaint.flatShading = true;
  const paint = new THREE.Mesh(new THREE.CylinderGeometry(L.coreR + 0.8, L.coreR + 0.8, 2 * L.coreHalf, 12, 1, true), sidePaint);
  paint.rotation.x = Math.PI / 2;
  out.add(paint);

  // Faces, bays and their ranging targets.
  const target = capSkin(60, seed + 1);
  const targetMat = new THREE.MeshStandardMaterial({
    map: target.map, emissiveMap: target.glow, emissive: 0xffffff, emissiveIntensity: 1.6, roughness: 0.8, metalness: 0.1,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  const collar = new THREE.MeshStandardMaterial({ color: 0xff8a3c, roughness: 0.6, metalness: 0.2, emissive: 0x552200 });
  const throat = new THREE.MeshStandardMaterial({ map: MECH_TILE, roughness: 0.7, metalness: 0.4 });
  for (const sign of [1, -1]) {
    const mine = ports.filter((p) => Math.sign(p.pos.z) === sign);
    // The south face is the north one turned over about x, which flips y.
    const face = new THREE.Mesh(
      new THREE.CircleGeometry(L.coreR, 12),
      faceSkin(L.coreR, mine.map((p) => ({ x: p.pos.x, y: sign * p.pos.y, name: p.name ?? '' })), seed + (sign > 0 ? 5 : 6)),
    );
    face.position.z = sign * L.coreHalf;
    if (sign < 0) face.rotation.x = Math.PI;
    out.add(face);
    for (const port of mine) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(60, 96), targetMat);
      disc.position.set(port.pos.x, port.pos.y, sign * (L.coreHalf + 0.4));
      if (sign < 0) disc.rotation.x = Math.PI;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.5, 12, 40), collar);
      ring.position.set(port.pos.x, port.pos.y, port.pos.z);
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, Math.abs(port.pos.z) - L.coreHalf, 24), throat);
      neck.rotation.x = Math.PI / 2;
      neck.position.set(port.pos.x, port.pos.y, (port.pos.z + sign * L.coreHalf) / 2);
      out.add(disc, ring, neck);
    }
  }

  // ---- the axle and its bearings ----
  const axleLong = 2 * (L.ringX + L.ringWide / 2 + 0.02 * L.R);
  const axle = new THREE.Mesh(
    new THREE.CylinderGeometry(L.axleR, L.axleR, axleLong, 40),
    plated(2 * Math.PI * L.axleR, axleLong, undefined, MECH_TILE),
  );
  axle.rotation.z = Math.PI / 2;
  out.add(axle);
  const stripes = livery(1024, 128, (g) => hazard(g, 0, 128, 1024), 6);
  for (const sign of [1, -1]) {
    for (const x of [L.coreR + 0.012 * L.R, L.ringX - L.ringWide / 2 - 0.012 * L.R]) {
      const bearing = new THREE.Mesh(new THREE.CylinderGeometry(L.axleR * 1.7, L.axleR * 1.7, 0.02 * L.R, 48), stripes);
      bearing.rotation.z = Math.PI / 2;
      bearing.position.x = sign * x;
      const drum = new THREE.Mesh(
        new THREE.CylinderGeometry(L.axleR * 1.68, L.axleR * 1.68, 0.02 * L.R, 48),
        plated(2 * Math.PI * L.axleR * 1.7, 0.02 * L.R, undefined, MECH_TILE),
      );
      drum.rotation.z = Math.PI / 2;
      drum.position.x = sign * x;
      out.add(drum, bearing);
    }
  }

  addRings(out, body, glow);
  return whole;
}

/** The two turning habitat rings, with spokes and beacons, as groups named "ring+" and "ring-". */
function addRings(out: THREE.Group, body: Body, glow: THREE.Texture): void {
  const L = layout(body);
  const ro = L.R + L.ringThick / 2, ri = L.R - L.ringThick / 2, round = 2 * Math.PI * L.R;
  const outer = plated(round, L.ringWide);
  const inner = plated(round, L.ringWide, glow);
  inner.side = THREE.BackSide;
  const wall = plated(2 * ro, 2 * ro, glow);
  const spokeMat = plated(2 * L.R, 2 * L.spoke, glow);
  const beacon = new THREE.MeshBasicMaterial({ color: 0xff3020 });
  for (const sign of [1, -1]) {
    const spin = new THREE.Group();
    spin.name = sign > 0 ? 'ring+' : 'ring-';
    spin.userData = { axis: L.ringAxis, sign };
    spin.position[L.ringAxis] = sign * L.ringX;
    // Built round the y axis, then laid over so that axis is the one the ring turns about.
    const g = new THREE.Group();
    if (L.ringAxis === 'x') g.rotation.z = Math.PI / 2;
    else g.rotation.x = Math.PI / 2;
    spin.add(g);
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(ro, ro, L.ringWide, 256, 1, true), outer));
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(ri, ri, L.ringWide, 256, 1, true), inner));
    g.add(new THREE.Mesh(new THREE.CylinderGeometry(ro + 0.8, ro + 0.8, L.ringWide, 256, 1, true), bandPaint(sign > 0 ? '04' : '07', 6)));
    for (const s of [1, -1]) {
      const w = new THREE.Mesh(new THREE.RingGeometry(ri, ro, 256), wall);
      w.rotation.x = -s * Math.PI / 2;
      w.position.y = s * L.ringWide / 2;
      g.add(w);
    }
    for (let k = 0; k < 3; k++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(2 * ri, 2 * L.spoke, 2 * L.spoke), spokeMat);
      spoke.rotation.y = -(k * Math.PI) / 3;
      g.add(spoke);
    }
    for (let k = 0; k < 36; k++) {
      const a = (k * Math.PI) / 18;
      for (const s of [1, -1]) {
        const m = new THREE.Mesh(new THREE.SphereGeometry(3, 8, 6), beacon);
        m.position.set(ro * Math.cos(a), s * L.ringWide / 2, ro * Math.sin(a));
        g.add(m);
      }
    }
    out.add(spin);
  }
}

/**
 * The spine station: a long square spine with bays down its four sides at
 * both ends, cargo stacked between them, a tower at each tip, and the two
 * rings turning round a hub at its middle.
 */
function buildSpine(body: Body): THREE.Group {
  const L = layout(body);
  const seed = [...body.def.id].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) >>> 0;
  const rnd = rng(seed);
  const whole = new THREE.Group();
  const out = new THREE.Group();
  out.rotation.y = -Math.PI / 2;
  whole.add(out);
  const glow = windowGlow(seed);
  const a = L.spineWide, long = 2 * L.spineHalf;

  // Spine: plated on its four long sides.
  const sideMat = plated(long, 2 * a, glow);
  const endMat = plated(2 * a, 2 * a);
  const spine = new THREE.Mesh(new THREE.BoxGeometry(long, 2 * a, 2 * a), [endMat, endMat, sideMat, sideMat, sideMat, sideMat]);
  spine.rotation.y = -Math.PI / 2; // its length along z
  out.add(spine);
  // Hub the rings turn on, with hazard bearings.
  const hubLong = 2 * (L.ringX + L.ringWide / 2 + 0.03 * L.R);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(L.hubR, L.hubR, hubLong, 48), plated(2 * Math.PI * L.hubR, hubLong, undefined, MECH_TILE));
  hub.rotation.x = Math.PI / 2;
  out.add(hub);
  const stripes = livery(1024, 128, (g) => hazard(g, 0, 128, 1024), 8);
  for (const z of [hubLong / 2 - 0.012 * L.R, -(hubLong / 2 - 0.012 * L.R)]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(L.hubR + 0.8, L.hubR + 0.8, 0.024 * L.R, 48, 1, true), stripes);
    band.rotation.x = Math.PI / 2;
    band.position.z = z;
    out.add(band);
  }
  // A control tower at each tip, with a mast.
  for (const end of [1, -1]) {
    const tower = new THREE.Mesh(new THREE.BoxGeometry(3.2 * a, 3.2 * a, 2.4 * a), plated(3.2 * a, 3.2 * a, glow));
    tower.position.z = end * (L.spineHalf + 1.2 * a);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(2, 4, 3 * a, 8), new THREE.MeshStandardMaterial({ map: MECH_TILE, roughness: 0.6, metalness: 0.5 }));
    mast.position.set(0, 1.6 * a + 1.5 * a, end * (L.spineHalf + 1.2 * a));
    const lampTop = new THREE.Mesh(new THREE.SphereGeometry(4, 8, 6), new THREE.MeshBasicMaterial({ color: end > 0 ? 0x30ff60 : 0xff3020 }));
    lampTop.position.copy(mast.position).y += 1.5 * a + 4;
    out.add(tower, mast, lampTop);
  }

  // Bays: a ranging target, collar and number on the spine's side for each.
  const target = capSkin(60, seed + 1);
  const targetMat = new THREE.MeshStandardMaterial({
    map: target.map, emissiveMap: target.glow, emissive: 0xffffff, emissiveIntensity: 1.6, roughness: 0.8, metalness: 0.1,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  const collar = new THREE.MeshStandardMaterial({ color: 0xff8a3c, roughness: 0.6, metalness: 0.2, emissive: 0x552200 });
  const throat = new THREE.MeshStandardMaterial({ map: MECH_TILE, roughness: 0.7, metalness: 0.4 });
  const Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3(0, 1, 0);
  const used: number[] = [];
  for (const port of stationPorts(body)) {
    const pos = toStation(port.pos), ax = toStation(port.axis);
    const n = new THREE.Vector3(ax.x, ax.y, ax.z);
    const face = new THREE.Vector3(pos.x, pos.y, pos.z).addScaledVector(n, -4); // on the spine's skin
    const disc = new THREE.Mesh(new THREE.CircleGeometry(Math.min(60, a - 6), 96), targetMat);
    disc.quaternion.setFromUnitVectors(Z, n);
    disc.position.copy(face).addScaledVector(n, 0.4);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.5, 12, 40), collar);
    ring.quaternion.copy(disc.quaternion);
    ring.position.set(pos.x, pos.y, pos.z);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 4, 24), throat);
    neck.quaternion.setFromUnitVectors(Y, n);
    neck.position.copy(face).addScaledVector(n, 2);
    // Bay number, 40 m tall, on the skin beside the target, towards the middle of the station.
    const label = new THREE.Mesh(new THREE.PlaneGeometry(80, 40), livery(512, 256, (g) => {
      g.fillStyle = '#b8322a';
      g.font = `900 230px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(port.name ?? '', 256, 138, 480);
    }));
    label.quaternion.copy(disc.quaternion);
    label.position.copy(face).addScaledVector(n, 0.5);
    label.position.z -= Math.sign(pos.z) * 115;
    out.add(disc, ring, neck, label);
    used.push(pos.z);
  }

  // Cargo: stacks of containers on the skin between the bays.
  const colours = [0xb8322a, 0xd9622b, 0x8a8f96, 0xe4dccb, 0x3f5c7a, 0x2c2d30];
  const box = new THREE.BoxGeometry(12, 6, 6);
  const stacks = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.2 }), 1400);
  const m = new THREE.Matrix4(), col = new THREE.Color(), q = new THREE.Quaternion(), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  let count = 0;
  const X = new THREE.Vector3(1, 0, 0);
  for (const end of [1, -1]) {
    for (const f of [0.875, 1.225, 1.575, 1.925]) { // midway between bays
      for (const [nx, ny] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        if (rnd() < 0.25) continue;
        const n = new THREE.Vector3(nx, ny, 0), across = new THREE.Vector3(-ny, nx, 0);
        // Box length along the spine, height along the face's normal.
        q.setFromUnitVectors(X, Z).premultiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n));
        const tall = 2 + Math.floor(rnd() * 4);
        for (let i = -3; i <= 3; i++) {
          for (let j = -4; j <= 4; j++) {
            const h = Math.max(0, tall - Math.floor(rnd() * 3));
            for (let k = 0; k < h && count < 1400; k++) {
              v.set(0, 0, end * f * L.R + i * 12.6).addScaledVector(n, a + 3 + k * 6.2).addScaledVector(across, j * 6.6);
              stacks.setMatrixAt(count, m.compose(v, q, one));
              stacks.setColorAt(count++, col.setHex(colours[Math.floor(rnd() * colours.length)]));
            }
          }
        }
      }
    }
  }
  stacks.count = count;
  out.add(stacks);

  addRings(out, body, glow);
  return whole;
}

/** Turn a built station's rings (or a carrier's habitat) to where they are at time t. */
export function spinStation(object: THREE.Object3D, body: Body, t: number): void {
  const a = wheelAngle(body, t);
  for (const name of ['ring+', 'ring-']) {
    const ring = object.getObjectByName(name);
    if (!ring) continue;
    const rate = ring.userData.rate as number | undefined;
    ring.rotation[ring.userData.axis as 'x' | 'z'] = rate === undefined ? ring.userData.sign * a : (rate * t) % (2 * Math.PI);
  }
}
