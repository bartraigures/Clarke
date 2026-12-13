// Headless checks of the cloud decks' sheets (render/clouddecks.ts): which
// decks get sheets where the eye is, where the sheets sit (heights into the
// deck, flat under her, their reach inside the horizon), none inside a deck or over the cloud tops, and a world
// without decks untouched. No GPU: the shaders are built, not drawn.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { SOL, type BodyDef } from '../sim/sol';
import { System } from '../sim/system';
import { airOf } from '../sim/aero';
import { heightOfBar } from '../sim/giant';
import { skyOf } from './airsky';
import { DECK_SHEETS, createDeckSheets } from './clouddecks';

function setup() {
  const sys = new System(SOL);
  sys.update(0);
  const jup = sys.get('jupiter');
  const s = skyOf(jup.def)!;
  const scene = new THREE.Scene();
  const decks = createDeckSheets(scene, () => vec3(1, 1, 1));
  return { jup, s, scene, decks, R: jup.def.radius + s.floor };
}
/** The eye at `bar` over (lat 2, lon 0) at time t, relative to Jupiter's centre (any direction does for these checks). */
function eyeAt(def: BodyDef, s: { floor: number }, bar: number) {
  const air = airOf(def)!;
  const h1 = heightOfBar(air, bar);
  const r = def.radius + h1;
  return { rel: { x: r, y: 0, z: 0 }, h: h1 - s.floor };
}

describe('cloud decks seen from inside', () => {
  it("at 1.2 bar in Jupiter's air: the ammonia ceiling above, the ammonium hydrosulphide floor below, three sheets each", () => {
    const { jup, s, scene, decks, R } = setup();
    const e = eyeAt(jup.def, s, 1.2);
    decks.update(s, R, e.h, jup, 1000, e.rel, 1);
    const shown = scene.children.filter((o) => o.visible);
    console.log(`1.2 bar: ${decks.last.drawn} sheets, below ${decks.last.below}, above ${decks.last.above}, ${decks.last.ms.toFixed(2)} ms`);
    expect(decks.last.drawn).toBe(6);
    expect(shown.length).toBe(6);
    expect(decks.last.below).toMatch(/hydrosulphide/);
    expect(decks.last.above).toMatch(/ammonia ice/);
    // Each sheet straight under or over her, at its depth into the deck.
    const below = s.clouds.find((l) => /hydrosulphide/.test(l.name))!, above = s.clouds.find((l) => /ammonia ice/.test(l.name))!;
    const up = new THREE.Vector3(1, 0, 0);
    for (const o of shown) {
      const m = (o as THREE.Mesh).matrix, p = new THREE.Vector3().setFromMatrixPosition(m);
      const along = p.dot(up), side = p.clone().addScaledVector(up, -along).length();
      expect(side).toBeLessThan(1e-3 * Math.abs(along));
      const z = e.h + along;
      if (o.name.includes('below')) {
        expect(z).toBeLessThanOrEqual(below.top + 1e-6);
        expect(z).toBeGreaterThan(below.base);
      } else {
        expect(z).toBeGreaterThanOrEqual(above.base - 1e-6);
        expect(z).toBeLessThan(above.top);
      }
      // The sheet's reach (its x scale) inside the horizon for those below.
      const reach = new THREE.Vector3().setFromMatrixColumn(m, 0).length();
      if (o.name.includes('below')) expect(reach).toBeLessThan(Math.sqrt(2 * (R + e.h) * (e.h - z + 1)));
      expect(reach).toBeLessThanOrEqual(DECK_SHEETS.reach * (1 + 1e-9));
    }
  });

  it('none inside a deck, none high over the cloud tops, none on a world without decks', () => {
    const { jup, s, decks, R } = setup();
    const nh4sh = s.clouds.find((l) => /hydrosulphide/.test(l.name))!;
    decks.update(s, R, (nh4sh.base + nh4sh.top) / 2, jup, 0, { x: R + (nh4sh.base + nh4sh.top) / 2, y: 0, z: 0 }, 1);
    expect(decks.last.drawn).toBe(0);
    const top = Math.max(...s.clouds.filter((l) => l.tau >= 1).map((l) => l.top));
    decks.update(s, R, top + 50e3, jup, 0, { x: R + top + 50e3, y: 0, z: 0 }, 1);
    expect(decks.last.drawn).toBe(0);
    // Just over the ammonia tops: the deck below only.
    decks.update(s, R, top + 500, jup, 0, { x: R + top + 500, y: 0, z: 0 }, 1);
    expect(decks.last.drawn).toBe(3);
    expect(decks.last.above).toBe(null);
  });
});
