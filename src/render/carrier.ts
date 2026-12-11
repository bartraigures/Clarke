// Draws an interstellar carrier from the same list of solids the collision
// code uses. Plain working hardware: bare truss, insulation foil, white
// thermal paint, pitted shields and radiators that glow dull red.
import * as THREE from 'three/webgpu';
import { carrier, type Material, type Part } from '../sim/carrier';
import { toStation } from '../sim/collision';
import { stationPorts } from '../sim/docking';
import type { Body } from '../sim/system';

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function paint(w: number, h: number, draw: (g: CanvasRenderingContext2D, rnd: () => number) => void, seed = 1): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!, rng(seed));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** One bay of lattice truss, seen from the side: two longerons, a batten and crossed diagonals. Clear between members. */
const TRUSS = paint(256, 256, (g) => {
  g.strokeStyle = '#b9bcc0';
  g.lineCap = 'square';
  g.lineWidth = 22;
  for (const y of [11, 245]) { g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke(); }
  g.lineWidth = 14;
  g.beginPath(); g.moveTo(7, 0); g.lineTo(7, 256); g.stroke();
  g.lineWidth = 10;
  g.strokeStyle = '#9da1a6';
  g.beginPath(); g.moveTo(0, 0); g.lineTo(256, 256); g.moveTo(0, 256); g.lineTo(256, 0); g.stroke();
});

/** Crinkled insulation foil: light and dark facets. */
const CRINKLE = paint(256, 256, (g, rnd) => {
  g.fillStyle = '#888';
  g.fillRect(0, 0, 256, 256);
  for (let k = 0; k < 900; k++) {
    const v = Math.floor(70 + rnd() * 185);
    g.fillStyle = `rgb(${v},${v},${v})`;
    const x = rnd() * 256, y = rnd() * 256;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (rnd() - 0.5) * 50, y + (rnd() - 0.5) * 50);
    g.lineTo(x + (rnd() - 0.5) * 50, y + (rnd() - 0.5) * 50);
    g.fill();
  }
  g.strokeStyle = 'rgba(40,40,40,0.5)';
  g.lineWidth = 2;
  for (const p of [0, 128]) { g.strokeRect(p, -1, 128, 258); }
}, 3);

/** White thermal paint in panels, lightly soiled. */
const PANELS = paint(256, 256, (g, rnd) => {
  g.fillStyle = '#d6d7d4';
  g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 64) {
    for (let x = 0; x < 256; x += 64) {
      g.fillStyle = `rgba(0,0,0,${rnd() * 0.07})`;
      g.fillRect(x, y, 64, 64);
    }
  }
  g.strokeStyle = 'rgba(60,60,60,0.55)';
  g.lineWidth = 1.5;
  for (let p = 0; p <= 256; p += 64) { g.beginPath(); g.moveTo(p, 0); g.lineTo(p, 256); g.moveTo(0, p); g.lineTo(256, p); g.stroke(); }
}, 5);

/** A shield face: dark, with impact pits. */
const PITS = paint(512, 512, (g, rnd) => {
  g.fillStyle = '#6d6f72';
  g.fillRect(0, 0, 512, 512);
  for (let k = 0; k < 500; k++) {
    const x = rnd() * 512, y = rnd() * 512, r = 1 + rnd() * rnd() * 14;
    g.fillStyle = `rgba(20,18,16,${0.3 + rnd() * 0.5})`;
    g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    g.strokeStyle = 'rgba(190,190,190,0.25)';
    g.beginPath(); g.arc(x, y, r + 1, 3.6, 5.6); g.stroke();
  }
}, 7);

/** Radiator: rows of tubes and fins. Used for both colour and glow. */
const FINS = paint(256, 256, (g) => {
  g.fillStyle = '#5a2a20';
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = 'rgba(0,0,0,0.35)';
  for (let y = 0; y < 256; y += 16) g.fillRect(0, y, 256, 5);
  g.fillStyle = '#3a3b3e';
  g.fillRect(0, 0, 8, 256);
  g.fillRect(0, 0, 256, 6);
});

function material(mat: Material, across: number, down: number): THREE.Material {
  const tiled = (t: THREE.Texture, size: number) => {
    const m = t.clone();
    m.repeat.set(Math.max(1, Math.round(across / size)), Math.max(1, Math.round(down / size)));
    return m;
  };
  switch (mat) {
    case 'foil': return new THREE.MeshStandardMaterial({ color: 0xd9a93c, map: tiled(CRINKLE, 60), roughness: 0.38, metalness: 0.85 });
    case 'silver': return new THREE.MeshStandardMaterial({ color: 0xd8dadd, map: tiled(CRINKLE, 60), roughness: 0.35, metalness: 0.9 });
    case 'white': return new THREE.MeshStandardMaterial({ map: tiled(PANELS, 40), roughness: 0.7, metalness: 0.05 });
    case 'shield': return new THREE.MeshStandardMaterial({ map: tiled(PITS, 200), roughness: 0.9, metalness: 0.3 });
    case 'radiator': {
      const map = tiled(FINS, 100);
      return new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xff4020, emissiveIntensity: 0.4, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
    }
    case 'dark': return new THREE.MeshStandardMaterial({ color: 0x2b2c2e, roughness: 0.8, metalness: 0.4 });
    default: return new THREE.MeshStandardMaterial({ color: 0x9a9ea3, roughness: 0.5, metalness: 0.7 });
  }
}

/** A lattice beam: four see-through faces round a square section, `half` each way; its length lies along the longest side. */
function lattice(half: { x: number; y: number; z: number }): THREE.Group {
  const g = new THREE.Group();
  const alongX = half.x > half.z;
  const len = 2 * (alongX ? half.x : half.z), w = alongX ? half.y : half.x;
  const map = TRUSS.clone();
  map.repeat.set(Math.max(1, Math.round(len / (2 * w))), 1);
  const m = new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.6 });
  const beam = new THREE.Group();
  for (let k = 0; k < 4; k++) {
    const face = new THREE.Mesh(new THREE.PlaneGeometry(len, 2 * w), m);
    face.position.z = w;
    const turn = new THREE.Group();
    turn.rotation.x = (k * Math.PI) / 2;
    turn.add(face);
    beam.add(turn);
  }
  if (!alongX) beam.rotation.y = -Math.PI / 2; // length along z
  g.add(beam);
  return g;
}

function mesh(p: Part): THREE.Object3D {
  let o: THREE.Object3D;
  if (p.mat === 'truss' && p.shape === 'box') {
    o = lattice(p.half!);
  } else if (p.shape === 'ball') {
    o = new THREE.Mesh(new THREE.SphereGeometry(p.r!, 48, 32), material(p.mat, 2 * Math.PI * p.r!, Math.PI * p.r!));
  } else if (p.shape === 'box') {
    const h = p.half!;
    const big = Math.max(h.x, h.y, h.z), mid = h.x + h.y + h.z - big - Math.min(h.x, h.y, h.z);
    o = new THREE.Mesh(new THREE.BoxGeometry(2 * h.x, 2 * h.y, 2 * h.z), material(p.mat, 2 * big, 2 * mid));
  } else if (p.shape === 'hoop') {
    o = new THREE.Mesh(new THREE.TorusGeometry(p.r!, 5, 10, 72), material('metal', 1, 1));
  } else {
    const r1 = p.r!, r2 = p.r2 ?? p.r!;
    const c = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, 2 * p.len!, 64), material(p.mat, 2 * Math.PI * Math.max(r1, r2), 2 * p.len!));
    c.rotation.x = Math.PI / 2; // its length along z, r2 at the +z end
    o = new THREE.Group().add(c);
  }
  o.position.set(p.at.x, p.at.y, p.at.z);
  return o;
}

/** A berth's marker board: white, with a black cross, range rings and the berth's number. Faces aft. */
function board(name: string): THREE.MeshStandardMaterial {
  const map = paint(256, 256, (g) => {
    g.fillStyle = '#e9e9e6';
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = '#111';
    g.lineWidth = 5;
    for (const r of [32, 64, 112]) { g.beginPath(); g.arc(128, 128, r, 0, 7); g.stroke(); }
    g.beginPath(); g.moveTo(128, 6); g.lineTo(128, 250); g.moveTo(6, 128); g.lineTo(250, 128); g.stroke();
    g.fillStyle = '#111';
    g.font = '700 46px Helvetica, Arial, sans-serif';
    g.fillText(name, 10, 46);
  });
  return new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.8 });
}

export function buildCarrier(body: Body): THREE.Group {
  const C = carrier(body);
  const whole = new THREE.Group();
  const out = new THREE.Group();
  out.rotation.y = -Math.PI / 2; // as for the stations: the model's z is the carrier's long axis
  whole.add(out);

  const spin = new THREE.Group();
  spin.name = 'ring+';
  spin.userData = { axis: 'z', sign: 1, rate: C.spin };
  out.add(spin);
  for (const p of C.parts) {
    if (p.unseen) continue;
    (p.turns ? spin : out).add(mesh(p));
  }

  // Struts from the truss out to the rim of whatever sits at the bow.
  const bow = C.parts[0];
  if (bow.r2 === undefined) {
    const strut = material('metal', 1, 1);
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3, from = new THREE.Vector3(0, 0, bow.at.z - 300);
      const to = new THREE.Vector3(0.85 * bow.r! * Math.cos(a), 0.85 * bow.r! * Math.sin(a), bow.at.z - bow.len!);
      const s = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, from.distanceTo(to), 6), strut);
      s.position.copy(from).add(to).multiplyScalar(0.5);
      s.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
      out.add(s);
    }
  }

  // The drive's exhaust: shown only while it fires.
  const hoops = C.parts.filter((p) => p.shape === 'hoop');
  const last = hoops[hoops.length - 1], first = hoops[0];
  const long = 14 * first.r!;
  const flame = new THREE.Mesh(
    new THREE.CylinderGeometry(0.25 * last.r!, 0.9 * first.r!, long, 48, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x9fc4ff, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
  );
  flame.rotation.x = Math.PI / 2; // narrow end forward, at the nozzle
  flame.position.z = first.at.z - long / 2;
  const core = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08 * last.r!, 0.3 * first.r!, long * 0.7, 32, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
  );
  core.rotation.x = Math.PI / 2;
  core.position.z = first.at.z - long * 0.35;
  const drive = new THREE.Group().add(flame, core);
  drive.name = 'drive';
  drive.visible = false;
  out.add(drive);

  // Berths: a marker board on the bracket, a collar, a lamp, and a clamp arm lying back along the truss.
  const collar = new THREE.MeshStandardMaterial({ color: 0xc9ccd0, roughness: 0.4, metalness: 0.8 });
  const arm = material('metal', 1, 1);
  const lamp = new THREE.MeshBasicMaterial({ color: 0xfff4dd });
  for (const port of stationPorts(body)) {
    const p = toStation(port.pos);
    const b = new THREE.Mesh(new THREE.CircleGeometry(13, 48), board(port.name ?? ''));
    b.rotation.y = Math.PI; // facing aft
    b.position.set(p.x, p.y, p.z + 3.8);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.5, 12, 40), collar);
    ring.position.set(p.x, p.y, p.z);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 4, 24), arm);
    neck.rotation.x = Math.PI / 2;
    neck.position.set(p.x, p.y, p.z + 2);
    const rho = Math.hypot(p.x, p.y), ux = p.x / rho, uy = p.y / rho;
    const light = new THREE.Mesh(new THREE.SphereGeometry(1.2, 8, 6), lamp);
    light.position.set(p.x + ux * 15, p.y + uy * 15, p.z + 3);
    // The rail a berthed ship is clamped along, close in to the truss.
    const rail = new THREE.Mesh(new THREE.BoxGeometry(ux ? 3 : 6, uy ? 3 : 6, 110), arm);
    rail.position.set(ux * (C.truss + 3), uy * (C.truss + 3), p.z - 55);
    out.add(b, ring, neck, light, rail);
  }
  return whole;
}
