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

describe('standing on a lumpy rock', () => {
  it('rests on its four feet: none below the rock, at least one on it', async () => {
    const { settleSquare, landedState, bodyFrame, toFixedAxes, latLon, PACKET_GEAR } = await import('./surface');
    const { qrotate } = await import('./quat');
    const body = sys.get('bennu');
    const g = rockGround(body.def.id, body.def.radius);
    const t = 1e6;
    const f = bodyFrame(body, t);
    const gear = PACKET_GEAR;
    let worstTilt = 0;
    for (const [lat, lon] of [[10, 60], [-25, 140], [40, -70], [0, 0], [-50, -150]]) {
      // A ship hanging upright over the spot: nose along the local vertical, origin gear.foot above the ground.
      const up = fixedDir(lat, lon);
      const rF = { x: up.x * (g(lat, lon) + gear.foot), y: up.y * (g(lat, lon) + gear.foot), z: up.z * (g(lat, lon) + gear.foot) };
      const r = { x: f.x.x * rF.x + f.y.x * rF.y + f.z.x * rF.z, y: f.x.y * rF.x + f.y.y * rF.y + f.z.y * rF.z, z: f.x.z * rF.x + f.y.z * rF.y + f.z.z * rF.z };
      const nose = r, n = Math.hypot(nose.x, nose.y, nose.z);
      // attitude: nose (+x ship) along r
      const { qFromAxes } = await import('./quat');
      const noseU = { x: nose.x / n, y: nose.y / n, z: nose.z / n };
      const any = Math.abs(noseU.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
      const port = (() => { const c = { x: any.y * noseU.z - any.z * noseU.y, y: any.z * noseU.x - any.x * noseU.z, z: any.x * noseU.y - any.y * noseU.x }; const m = Math.hypot(c.x, c.y, c.z); return { x: c.x / m, y: c.y / m, z: c.z / m }; })();
      const roof = { x: noseU.y * port.z - noseU.z * port.y, y: noseU.z * port.x - noseU.x * port.z, z: noseU.x * port.y - noseU.y * port.x };
      const q = qFromAxes(noseU as never, port as never, roof as never);
      const L = settleSquare(body, t, r as never, q, g, gear);
      const s = landedState(body, L, t);
      const nz = qrotate(s.q, { x: 1, y: 0, z: 0 } as never, { x: 0, y: 0, z: 0 } as never);
      const py = qrotate(s.q, { x: 0, y: 1, z: 0 } as never, { x: 0, y: 0, z: 0 } as never);
      const pz = qrotate(s.q, { x: 0, y: 0, z: 1 } as never, { x: 0, y: 0, z: 0 } as never);
      const clear: number[] = [];
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        const foot = {
          x: s.r.x - nz.x * gear.foot + (py.x * Math.cos(a) + pz.x * Math.sin(a)) * gear.span,
          y: s.r.y - nz.y * gear.foot + (py.y * Math.cos(a) + pz.y * Math.sin(a)) * gear.span,
          z: s.r.z - nz.z * gear.foot + (py.z * Math.cos(a) + pz.z * Math.sin(a)) * gear.span,
        };
        const ll = latLon(toFixedAxes(f, foot as never));
        clear.push(ll.radius - g(ll.lat, ll.lon));
      }
      expect(Math.min(...clear), `${lat},${lon}: ${clear.map((c) => c.toFixed(2))}`).toBeGreaterThan(-0.3);
      // A foot touches, unless a knob under her middle holds her up on the drive bell's 0.25 m margin.
      const onBell = L.height <= gear.foot - 2 + 1e-9;
      if (!onBell) expect(Math.min(...clear.map(Math.abs)), `${lat},${lon}: ${clear.map((c) => c.toFixed(2))}`).toBeLessThan(0.3);
      worstTilt = Math.max(worstTilt, Math.acos(Math.min(1, (L.up?.z ?? 1))) / D);
    }
    expect(worstTilt).toBeGreaterThan(1); // the rock is lumpy: she does lean
  });
});
