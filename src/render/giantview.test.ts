// What is drawn in front of what inside a giant's air (the first browser look
// at 1.2 bar in Jupiter's air showed one flat beige: the orbit camera had been
// pushed up to the 1 bar sphere, onto the drawn globe). Headless: the camera's
// floor there, the fog the scene gets from the sky's own uniforms (at 20 m and
// 15 km), and the sky dome and the deck sheets' depth and blending settings,
// so that the ship, the station and the decks are drawn over the sky.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { SOL, SOL_FLOATS } from '../sim/sol';
import { System } from '../sim/system';
import { SHIP_CLASSES } from '../sim/shipclass';
import { airOf } from '../sim/aero';
import { heightOfBar } from '../sim/giant';
import { deckGround, eyeFloor, floatsIn, sizeOf } from '../sim/aerostat';
import { createAirSky, fogSigma, gasSigma, skyOf } from './airsky';
import { createSkyVeil } from './skyveil';

const floats = floatsIn(SOL, SOL_FLOATS, (rating) => Object.values(SHIP_CLASSES).filter((c) => c.airRating === rating && c.fixedThrust).map((c) => sizeOf(c, c.name)));
const wf = floats.find((f) => f.def.id === 'weatherfloat')!;
const jupiter = SOL.find((b) => b.id === 'jupiter')!;

describe("inside a giant's air: nothing in front of the scene", () => {
  it('the camera has no floor off the deck (0), the deck top on it; other worlds keep their radius', () => {
    const g = deckGround(wf, jupiter.radius);
    const s = wf.site;
    expect(eyeFloor(g, jupiter, s.lat + 1, s.lon)).toBe(0);
    expect(eyeFloor(g, jupiter, s.lat, s.lon)).toBeCloseTo(s.groundRadius, 6);
    expect(eyeFloor(null, jupiter, 0, 0)).toBe(0);
    const moon = SOL.find((b) => b.id === 'moon')!;
    expect(eyeFloor(null, moon, 0, 0)).toBe(moon.radius);
    // An eye 20 m from a tender holding at 1.2 bar is over its floor: it stays where it is.
    const h = heightOfBar(airOf(jupiter)!, 1.2);
    expect(jupiter.radius + h - 20).toBeGreaterThan(eyeFloor(g, jupiter, s.lat + 1, s.lon) + 2);
  });

  it('the fog: none between the decks at 1.2 bar; thick inside the decks themselves', () => {
    const s = skyOf(jupiter)!;
    const hEye = heightOfBar(airOf(jupiter)!, 1.2) - s.floor;
    const T = (h: number, d: number) => Math.exp(-fogSigma(s, h)[1] * d);
    console.log(`1.2 bar: fog T at 20 m ${T(hEye, 20).toFixed(4)}, at 15 km ${T(hEye, 15e3).toFixed(4)}`);
    expect(T(hEye, 20)).toBe(1);
    expect(T(hEye, 15e3)).toBe(1);
    const nh4sh = s.clouds.find((l) => /hydrosulphide/.test(l.name))!, mid = (nh4sh.base + nh4sh.top) / 2;
    console.log(`in the ammonium hydrosulphide deck: fog T at 20 m ${T(mid, 20).toFixed(4)}, at 15 km ${T(mid, 15e3).toExponential(2)}`);
    expect(T(mid, 20)).toBeGreaterThan(0.9); // a ship 20 m off still shows in the cloud
    expect(T(mid, 15e3)).toBeLessThan(0.01);
  });

  it('the sky dome is drawn first and under everything; the deck sheets are depth-tested over it and write no depth', () => {
    const sys = new System(SOL);
    sys.update(0);
    const jup = sys.get('jupiter');
    const scene = new THREE.Scene();
    const stars = new THREE.MeshBasicMaterial();
    const sky = createAirSky(scene, stars);
    const s = skyOf(jupiter)!;
    const r = jupiter.radius + heightOfBar(airOf(jupiter)!, 1.2);
    // The eye at 1.2 bar, on the line from Jupiter to the Sun (noon).
    const sp = jup.pos, d = Math.hypot(sp.x, sp.y, sp.z);
    const u = { x: -sp.x / d, y: -sp.y / d, z: -sp.z / d };
    const eye = { x: sp.x + u.x * r, y: sp.y + u.y * r, z: sp.z + u.z * r };
    sky.update(eye, jup, new THREE.Vector3(u.x, u.y, u.z), 1, 5772, null, 0);
    expect(sky.last.drawn).toBe(true);
    // Between the decks only the clear gas's own aerial perspective: hundreds of km of visibility (a cluster 5 km off keeps 95%).
    const g = gasSigma(s, heightOfBar(airOf(jupiter)!, 1.2) - s.floor)[1];
    expect(sky.last.cloud!.fogSigma).toBeGreaterThan(0.5 * g);
    expect(sky.last.cloud!.fogSigma).toBeLessThan(2 * g);
    expect(sky.last.cloud!.visibility).toBeGreaterThan(200e3);
    expect(Math.exp(-sky.last.cloud!.fogSigma * 5e3)).toBeGreaterThan(0.9);
    expect(sky.sheets.last.drawn).toBe(4);
    const dome = scene.getObjectByName('air-sky') as THREE.Mesh;
    const dm = dome.material as THREE.Material;
    expect(dm.depthTest).toBe(false);
    expect(dm.depthWrite).toBe(false);
    expect(dm.transparent).toBe(false); // opaque: in the opaque list, first by its render order
    const sheets = scene.children.filter((o) => o.name.startsWith('cloud-sheet') && o.visible) as THREE.Mesh[];
    expect(sheets.length).toBe(4);
    for (const m of sheets) {
      const mt = m.material as THREE.Material;
      expect(mt.depthTest).toBe(true);
      expect(mt.depthWrite).toBe(false);
      expect(mt.transparent).toBe(true);
      expect(m.renderOrder).toBeGreaterThan(dome.renderOrder);
    }
    expect(Math.min(...scene.children.map((o) => o.renderOrder))).toBe(dome.renderOrder);
    // Nothing else the sky adds is opaque or drawn without the depth test.
    for (const o of scene.children) {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (!m || o === dome) continue;
      expect(m.depthTest, o.name).toBe(true);
    }
    expect(s.floor).toBeLessThan(0);
  });

  it('the stars: none through the ammonia deck overhead at 1.2 bar (the veil measured over the spheroid where she is)', () => {
    const veil = createSkyVeil();
    const r = jupiter.radius + heightOfBar(airOf(jupiter)!, 1.2);
    // At the equator (Jupiter is oblate: from the polar radius she was 4,700 km up and saw every star).
    veil.update({ def: jupiter, rel: { x: -r, y: 0, z: 0 } });
    const up = veil.transmit({ x: 1, y: 0, z: 0 });
    console.log(`1.2 bar: stars overhead let through ${up.map((x) => x.toExponential(1)).join(', ')}; eye ${(veil.h / 1e3).toFixed(1)} km over the sky's floor`);
    expect(Math.max(...up)).toBeLessThan(0.01);
    expect(veil.h / 1e3).toBeLessThan(100);
    // From orbit, 2,000 km over the cloud tops: the stars over her show.
    veil.update({ def: jupiter, rel: { x: -(jupiter.radius + 2e6), y: 0, z: 0 } });
    expect(Math.min(...veil.transmit({ x: 1, y: 0, z: 0 }))).toBeGreaterThan(0.9);
  });
});
