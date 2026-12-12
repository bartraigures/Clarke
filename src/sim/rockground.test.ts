import { describe, expect, it } from 'vitest';
import { buildRock } from '../render/rocks';
import { ANCHOR, anchorsHold, generatedGround, judgeRock, landingRule, surfaceGravity, terrainOf } from './landings';
import { rockGround } from './rockground';
import { SOL } from './sol';
import { groundNormal, fixedDir, type Contact } from './surface';
import { System } from './system';

const sys = new System(SOL);
const D = Math.PI / 180;

describe('the ground of a lumpy rock', () => {
  it('is the drawn rock: every sampled vertex of the render mesh lies on it', () => {
    const b = sys.get('bennu').def;
    const g = rockGround(b.id, b.radius);
    const { geometry } = buildRock(b.id, b.radius);
    const pos = geometry.attributes.position;
    let worst = 0;
    for (let n = 400; n < pos.count - 400; n += 997) {
      const x = pos.getX(n), y = pos.getY(n), z = pos.getZ(n);
      const r = Math.hypot(x, y, z);
      // sphere-local (x, y up, z = -east) to latitude and longitude
      const lat = Math.asin(y / r) / D, lon = Math.atan2(-z, x) / D;
      worst = Math.max(worst, Math.abs(g(lat, lon) - r * b.radius));
    }
    expect(worst).toBeLessThan(0.01 * 1); // within a centimetre (float32 vertices) on a 490 m rock
  });

  it('is what the sim uses for every lumpy body, and they are landable', () => {
    for (const id of ['bennu', 'eros', 'ida', 'psyche', 'phobos']) {
      const def = sys.get(id).def;
      expect(landingRule(def).landable, id).toBe(true);
      const g = generatedGround(def)!;
      expect(g, id).not.toBeNull();
      const t = terrainOf(def);
      const r = g(10, 20) - def.radius;
      expect(r).toBeGreaterThanOrEqual(t.min - 1);
      expect(r).toBeLessThanOrEqual(t.max + 1);
    }
    // Eros is a 34 km peanut: its ends stand far above the mean radius.
    expect(terrainOf(sys.get('eros').def).max).toBeGreaterThan(5000);
  });

  it('has outward normals that lean on slopes', () => {
    const b = sys.get('eros').def;
    const g = rockGround(b.id, b.radius);
    let leaning = 0;
    for (let lon = -180; lon < 180; lon += 15) {
      const n = groundNormal(g, 0, lon);
      const up = fixedDir(0, lon);
      const c = n.x * up.x + n.y * up.y + n.z * up.z;
      expect(c).toBeGreaterThan(0);
      if (c < Math.cos(15 * D)) leaning++;
    }
    expect(leaning).toBeGreaterThan(2); // a peanut has sloping flanks
  });
});

describe('touching down on a small rock', () => {
  const contact = (o: Partial<Contact>): Contact => ({ down: 0.2, side: 0.05, tilt: 0, rate: 0, lat: 0, lon: 0, slope: 0, normalTilt: 0, ...o });

  it('anchors hold on the small rocks, not on Psyche or Vesta', () => {
    for (const id of ['bennu', 'apophis', 'eros', 'ida', 'gaspra', 'phobos', 'deimos']) expect(anchorsHold(sys.get(id).def), id).toBe(true);
    for (const id of ['psyche', 'vesta', 'pallas']) expect(anchorsHold(sys.get(id).def), id).toBe(false);
    // The Packet on Bennu weighs about as much as a person on Earth... times two.
    expect(surfaceGravity(sys.get('bennu').def) * ANCHOR.refMass).toBeLessThan(300);
  });

  it('is anchored when slow, square to a sloping face', () => {
    const bennu = sys.get('bennu');
    const td = judgeRock(contact({ slope: 30 * D, tilt: 30 * D, normalTilt: 2 * D }), bennu);
    expect(td.kind).toBe('ground');
    expect(td.anchored).toBe(true);
  });

  it('rebounds when too fast for the anchors to bite', () => {
    const td = judgeRock(contact({ down: 1.2 }), sys.get('bennu'));
    expect(td.kind === 'ground' || td.kind === 'hard').toBe(true);
    expect(td.bounce).toBe(true);
  });

  it('topples on a face too steep for the feet, and on Psyche past 12 degrees', () => {
    expect(judgeRock(contact({ slope: 50 * D }), sys.get('bennu')).kind).toBe('crash');
    expect(judgeRock(contact({ slope: 20 * D }), sys.get('psyche')).kind).toBe('crash');
    expect(judgeRock(contact({ slope: 5 * D, tilt: 1 * D }), sys.get('psyche')).kind).toBe('ground');
  });

});
