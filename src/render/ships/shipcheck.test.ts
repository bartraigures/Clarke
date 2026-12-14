// Headless checks on the ship models: they build without a DOM, carry no
// broken triangles, keep their outer figures and the names and constants
// main.ts, rcs.ts and sim/ rely on, stay within a draw-call budget, and have
// no parts adrift; and the procedural textures tile.
import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import { buildPacket, hullCentreZ, paintPacketAtlas, RCS_NOZZLES, RCS_QUADS, SCALE } from './packet';
import { HOY_LEGS, padGaps, solveClamp } from '../../sim/clamplegs';
import { buildTug, clampPoseOf, poseHoyClamp, setGrapple, TUG_ENGINE, TUG_GRAPPLE, TUG_PORT, TUG_RCS_QUADS } from './tug';
import { buildLander, buildLandingLegs, LANDER, setLegDeploy } from './lander';
import { buildAirLander, FLAP_MAX, setEngineCovers, setFlap, setFlaps, setLighterLegs } from './airlander';
import { LIGHTER, LIGHTER_AERO, SHIP_CLASSES } from '../../sim/shipclass';
import { ablatorTile, armourTile, shieldTile } from '../hullkit';
import { inspect, inwardFraction, strays, type ShipReport } from './shipcheck';
import { BARQUE_FAR, buildBarque, buildBarqueFar } from './barque';
import { BARQUE } from '../../sim/barque';
import { WHALER_FAR, buildWhaler, buildWhalerFar, setMouth, setWhalerRadiators } from './whaler';
import { WHALER, WHALER_PORT, gapeAt, lipLine } from '../../sim/whaler';
import { PRIVATEER_FAR, PRIVATEER_SLOTS, buildPrivateer, buildPrivateerFar } from './privateer';
import { LUGGER_FAR, LUGGER_SLOTS, buildLugger, buildLuggerFar } from './lugger';
import { ARM_PREFIX, setArms } from './raiderkit';
import { LUGGER, PRIVATEER } from '../../sim/raiders';
import { armForMount, hardpointsOf } from '../../sim/arms';
import { modelNozzles } from './nozzles';
import { buildPacketArms } from './packetarms';
import { SHIP_PORT } from '../../sim/docking';
import { heightToNormal, machineryTile, platingTile, revolve, chamferBox } from '../hullkit';

const metres = (o: THREE.Object3D) => new THREE.Group().add(o);

function sane(r: ShipReport, budget: number) {
  expect(r.nan).toBe(0);
  expect(r.degenerate).toBe(0);
  expect(r.drawCalls).toBeLessThanOrEqual(budget);
  // Nothing wholly outside the ship's own overall bounds by more than a metre (strays are parts in empty space).
  expect(strays(r, r.box, 1)).toEqual([]);
}

describe('Packet', () => {
  const p = buildPacket({ numeral: '27', seed: 3 });
  const r = inspect(metres(p));

  test('is whole, light on draw calls, and keeps her size', () => {
    sane(r, 40);
    const s = r.box.getSize(new THREE.Vector3());
    expect(s.x).toBeGreaterThan(112);
    expect(s.x).toBeLessThan(118);
    expect(s.y).toBeLessThan(31);
    expect(r.box.max.x).toBeLessThan(57.5); // nothing past the docking port face (57 m) bar the collar lip
    expect(r.triangles).toBeLessThan(60000);
  });

  test('her hull shell faces outward', () => {
    const hull = p.getObjectByName('hull') as THREE.Mesh;
    expect(hull).toBeTruthy();
    expect(inwardFraction(hull, 'x', (x) => [0, hullCentreZ(x)])).toBe(0);
  });

  test('keeps what main.ts and rcs.ts look up', () => {
    const plume = p.getObjectByName('plume')!;
    expect(plume).toBeTruthy();
    expect(plume.visible).toBe(false);
    expect(SCALE).toBe(2.5);
    expect(RCS_QUADS.length).toBe(8);
    expect(RCS_QUADS[0]).toEqual([13.5, 0, 1.85, 0, 1]);
    expect(RCS_QUADS[7]).toEqual([-15, -4.3, -0.6, -1, 0]);
    expect(RCS_NOZZLES).toEqual([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1]]);
  });

  test('legs reach the gear figures when down, and fold along the hull when up', () => {
    const legs = buildLandingLegs();
    const g = new THREE.Group().add(legs); // design units, as in buildPacket's group
    setLegDeploy(legs, 1);
    let lo = inspect(g).box;
    expect(lo.min.x).toBeCloseTo(-23.4, 1); // soles at sim/surface.ts PACKET_GEAR.foot (58.5 m)
    setLegDeploy(legs, 0);
    lo = inspect(g).box;
    expect(lo.min.x).toBeGreaterThan(-17.2);
    expect(lo.max.x).toBeLessThan(-8);
  });

  test('her paint is deterministic per seed and differs between hulls', () => {
    const a = paintPacketAtlas({ numeral: '7', accent: '#d4502a', seed: 1, weathering: 0.5 });
    const b = paintPacketAtlas({ numeral: '7', accent: '#d4502a', seed: 1, weathering: 0.5 });
    const c = paintPacketAtlas({ numeral: '12', accent: '#2a6fd4', seed: 2, weathering: 0.9 });
    expect(a.length).toBe(2048 * 1536 * 4);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });
});

describe('tug', () => {
  test('is whole in every grapple pose', () => {
    const t = buildTug();
    for (const open of [0, 0.5, 1]) {
      setGrapple(t, open);
      const r = inspect(metres(t));
      sane(r, 45);
      expect(r.box.getSize(new THREE.Vector3()).x).toBeGreaterThan(36);
    }
    expect(t.getObjectByName('plume')!.visible).toBe(false);
    expect(t.getObjectByName('grapple')).toBeTruthy();
  });

  test('closes her legs onto a rock: whole at every step, pads where the solve put them', () => {
    const t = buildTug();
    const rock = { centre: { x: 26, y: 0, z: 0 }, radiusAt: () => 3, bound: 3 };
    const solve = solveClamp(HOY_LEGS, rock);
    for (const k of [0, 0.3, 0.6, 0.8, 1]) {
      poseHoyClamp(t, 1, k, solve);
      sane(inspect(metres(t)), 45);
    }
    const pose = clampPoseOf(t)!;
    expect(pose.probe).toBeCloseTo(solve.probe, 6);
    for (const l of pose.legs) expect(Math.abs(padGaps(HOY_LEGS, rock, l).centre)).toBeLessThan(0.03);
    // The instanced pad really sits there: its matrix's position is the wrist.
    const pad = t.getObjectByName('leg-pad-0') as THREE.InstancedMesh;
    const m = new THREE.Matrix4();
    pad.getMatrixAt(2, m);
    const p = new THREE.Vector3().setFromMatrixPosition(m);
    expect(p.distanceTo(new THREE.Vector3(pose.legs[2].wrist.x, pose.legs[2].wrist.y, pose.legs[2].wrist.z))).toBeLessThan(1e-4);
  });

  test('keeps the layout figures sim/tug.ts gives', () => {
    expect(TUG_PORT.pos).toEqual([17 / 2.5, 0, 0]);
    expect(TUG_GRAPPLE).toEqual([19.5 / 2.5, 0, 0]);
    expect(TUG_ENGINE).toEqual([-20 / 2.5, 0, 0]);
    expect(TUG_RCS_QUADS.length).toBe(8);
    // The engine bells end at the engine exit plane.
    const r = inspect(metres(buildTug()));
    expect(r.box.min.x).toBeGreaterThan(-20.2);
    expect(r.box.min.x).toBeLessThan(-19.8);
  });
});

describe('lander', () => {
  const l = buildLander();
  const r = inspect(metres(l));
  test('is whole and stands on its feet', () => {
    sane(r, 20);
    expect(r.box.min.x).toBeCloseTo(-LANDER.foot, 1);
    expect(r.box.max.x).toBeGreaterThan(LANDER.port - 0.1);
    expect(r.box.max.x).toBeLessThan(LANDER.port + 0.6); // guide petals stand a little proud of the port face
    expect(l.getObjectByName('plume')!.visible).toBe(false);
  });
  test('shares geometry and materials between copies', () => {
    const a = buildLander(), b = buildLander();
    const meshes = (o: THREE.Object3D) => { const m: THREE.Mesh[] = []; o.traverse((c) => { if ((c as THREE.Mesh).isMesh) m.push(c as THREE.Mesh); }); return m; };
    expect(meshes(a)[0].geometry).toBe(meshes(b)[0].geometry);
  });
});

describe('lighter (air lander)', () => {
  test('is whole, light on draw calls, and stands on its feet at the class figures', () => {
    const l = buildAirLander();
    setLighterLegs(l, 1);
    const r = inspect(metres(l));
    sane(r, 32);
    expect(r.triangles).toBeLessThan(40000);
    // Soles at LIGHTER.foot below the origin; the port face (and its guide petals) at the top.
    expect(r.box.min.x).toBeCloseTo(-LIGHTER.foot, 1);
    expect(r.box.max.x).toBeGreaterThan(LIGHTER.port - 0.05);
    expect(r.box.max.x).toBeLessThan(LIGHTER.port + 0.6);
    expect(SHIP_CLASSES.lighter.port.pos.x).toBe(LIGHTER.port);
    // The shield's shoulder is the widest part of the hull.
    expect(r.box.max.y).toBeGreaterThan(LIGHTER.radius);
    expect(LIGHTER_AERO.diameter).toBe(2 * LIGHTER.radius);
    // Feet on a LIGHTER.span circle at 45 degrees: each pad's centre about span / sqrt 2 out in y and z.
    const lr = inspect(metres(l.getObjectByName('legs')!.clone()));
    expect(lr.box.min.x).toBeCloseTo(-LIGHTER.foot, 1);
    expect(lr.box.max.y).toBeGreaterThan(LIGHTER.span / Math.SQRT2);
    expect(lr.box.max.y).toBeLessThan(LIGHTER.span / Math.SQRT2 + 1.4);
    expect(l.getObjectByName('plume')!.visible).toBe(false);
  });

  test('legs fold flat up the cone, clear of the shield face, and swing down', () => {
    const l = buildAirLander();
    setLighterLegs(l, 0);
    const up = inspect(metres(l.getObjectByName('legs')!.clone()));
    expect(up.box.min.x).toBeGreaterThan(-LIGHTER.base + 0.5);
    // Folded, nothing reaches more than a leg's depth out from the cone.
    expect(up.box.max.y).toBeLessThan(LIGHTER.radius + 0.5);
    setLighterLegs(l, 1);
    expect(inspect(metres(l.getObjectByName('legs')!.clone())).box.min.x).toBeCloseTo(-LIGHTER.foot, 1);
  });

  test('the trim flaps swing out from the shoulder on named hinges, and the engine covers close', () => {
    const l = buildAirLander();
    for (let i = 1; i <= 4; i++) expect(l.getObjectByName(`flap-${i}`)).toBeTruthy();
    const reach = () => {
      const f = l.getObjectByName('flap-1')!;
      f.updateMatrixWorld(true);
      const g = new THREE.Group();
      g.add(f.clone());
      return inspect(g).box;
    };
    setFlaps(l, 0);
    const flush = reach();
    setFlap(l, 'flap-1', FLAP_MAX);
    const out = reach();
    // Its lower edge swings out (+Y for flap-1) into the flow; the hinge stays put.
    expect(out.max.y).toBeGreaterThan(flush.max.y + 1);
    expect(out.max.x).toBeCloseTo(flush.max.x, 0);
    for (const s of [0, 0.3, FLAP_MAX]) {
      setFlaps(l, s);
      sane(inspect(metres(l)), 32);
    }
    const covers = l.getObjectByName('covers')!;
    expect(covers.visible).toBe(false);
    setEngineCovers(l, true);
    expect(covers.visible).toBe(true);
  });

  test('shares geometry and materials between copies', () => {
    const a = buildAirLander(), b = buildAirLander();
    const meshes = (o: THREE.Object3D) => { const m: THREE.Mesh[] = []; o.traverse((c) => { if ((c as THREE.Mesh).isMesh) m.push(c as THREE.Mesh); }); return m; };
    expect(meshes(a)[0].geometry).toBe(meshes(b)[0].geometry);
    // Each copy swings its own legs.
    setLighterLegs(a, 1);
    setLighterLegs(b, 0);
    expect(a.getObjectByName('legs')!.children[0].quaternion.equals(b.getObjectByName('legs')!.children[0].quaternion)).toBe(false);
  });
});

describe('barque', () => {
  const b = buildBarque({ lod: false });
  const r = inspect(metres(b));

  test('is whole, within her budgets, and keeps her size', () => {
    sane(r, 40);
    const s = r.box.getSize(new THREE.Vector3());
    expect(s.x).toBeGreaterThan(179);
    expect(s.x).toBeLessThan(182);
    expect(r.box.max.x).toBeLessThan(BARQUE.bow + 0.1); // nothing ahead of her docking port's face
    expect(r.box.min.x).toBeGreaterThan(BARQUE.stern - 0.5); // the bells' lips are her stern
    expect(s.y).toBeLessThan(2 * BARQUE.radiators.y1 + 1); // the radiator wings are her widest
    expect(s.z).toBeLessThan(2 * (BARQUE.ring.r + BARQUE.ring.tube) + 1); // the ring is her tallest (no landers aboard)
    expect(r.triangles).toBeLessThan(150000);
  });

  test('keeps what main.ts looks up: a hidden plume at the bells, and the ring as its own turning group', () => {
    const plume = b.getObjectByName('plume')!;
    expect(plume).toBeTruthy();
    expect(plume.visible).toBe(false);
    const ring = b.getObjectByName('ring')!;
    expect(ring).toBeTruthy();
    expect(ring.position.x).toBe(BARQUE.ring.x);
    // Turned about her axis, the ring stays where it is: it is round, on her spine.
    const before = inspect(metres(buildBarque({ lod: false }).getObjectByName('ring')!.clone())).box;
    const turned = buildBarque({ lod: false });
    turned.getObjectByName('ring')!.rotation.x = 1.1;
    const rr = inspect(metres(turned)).box;
    expect(rr.min.z).toBeCloseTo(r.box.min.z, 0);
    expect(before.getSize(new THREE.Vector3()).y).toBeCloseTo(2 * (BARQUE.ring.r + BARQUE.ring.tube), 0);
  });

  test('has a far model, cheap, of the same size, with its own turning ring', () => {
    const lodded = buildBarque();
    const lod = lodded.getObjectByName('barque-lod') as THREE.LOD;
    expect(lod.levels.length).toBe(2);
    expect(lod.levels[1].distance).toBe(BARQUE_FAR);
    const far = buildBarqueFar();
    const f = inspect(metres(far));
    sane(f, 12);
    expect(f.triangles).toBeLessThan(2500);
    expect(far.getObjectByName('ring')).toBeTruthy();
    expect(f.box.getSize(new THREE.Vector3()).x).toBeCloseTo(r.box.getSize(new THREE.Vector3()).x, -1);
  });

  test('every variant builds whole', () => {
    for (const o of [{ tanks: 'eight' as const }, { radiators: 'cross' as const }, { spokes: 4 as const, survey: 'radar' as const }, { spokes: 8 as const, survey: 'optical' as const }]) {
      sane(inspect(metres(buildBarque({ ...o, lod: false }))), 40);
    }
  });
});

describe('whaler', () => {
  const w = buildWhaler({ lod: false });
  const r = inspect(metres(w));

  test('is whole, within her budgets (about 30 draws, 150k triangles), and keeps her size', () => {
    sane(r, 31);
    expect(r.triangles).toBeLessThan(150000);
    const s = r.box.getSize(new THREE.Vector3());
    expect(r.box.max.x).toBeLessThan(WHALER_PORT.pos.x + 0.05); // nothing ahead of her docking port's face
    expect(r.box.min.x).toBeGreaterThan(WHALER.stern - 0.5); // the bell's lip is her stern
    expect(s.x).toBeGreaterThan(WHALER.length + 7);
    // The head is 64 m across and 30 m tall (thruster quads stand a little proud); the radiator wings are her widest.
    expect(s.y).toBeLessThan(2 * WHALER.radiators.y1 + 1);
    expect(r.box.min.z).toBeGreaterThan(WHALER.head.z0 - 4);
  });

  test('her mouth opens: the jaw drops, the visor lifts, the bars reach the jaw\'s floor, about 20 m of opening at the lips', () => {
    const m = buildWhaler({ lod: false });
    const shut = inspect(metres(m.getObjectByName('jaw')!.clone())).box;
    setMouth(m, 1);
    const jaw = m.getObjectByName('jaw')!, visor = m.getObjectByName('visor')!;
    expect(jaw.rotation.y).toBeCloseTo(WHALER.jaw.open, 9);
    expect(visor.rotation.y).toBeCloseTo(-WHALER.visor.open, 9);
    const open = inspect(metres(m)).box;
    expect(open.min.z).toBeLessThan(shut.min.z - 8); // the jaw's lip has dropped
    // The lips' gap: the visor's front edge and the top of the jaw's lip wall, through the hinges, on the model.
    m.updateMatrixWorld(true);
    const upper = visor.localToWorld(new THREE.Vector3(WHALER.bow - WHALER.visor.x, 0, lipLine(WHALER.bow) - WHALER.visor.z));
    const lower = jaw.localToWorld(new THREE.Vector3(WHALER.jaw.front - 0.15 - WHALER.jaw.x, 0, lipLine(WHALER.jaw.front) - WHALER.jaw.z));
    expect(upper.z - lower.z).toBeGreaterThan(18);
    expect(upper.z - lower.z).toBeLessThan(24);
    expect(m.getObjectByName('bars-1')!.scale.z).toBeCloseTo(gapeAt(WHALER.bars.x1, 1) - 0.8, 9);
    expect(gapeAt(WHALER.bars.x1, 0)).toBeCloseTo(WHALER.mouth.lip - WHALER.jaw.floor, 9);
    // Two ranks of bars, instanced: about 27 at 2 m and 180 at 30 cm.
    const ranks = ['bars-1-mesh', 'bars-2-mesh'].map((n) => (m.getObjectByName(n) as THREE.InstancedMesh).count);
    expect(ranks[0]).toBeGreaterThanOrEqual(26);
    expect(ranks[1]).toBeGreaterThan(170);
    setMouth(m, 0);
    expect(inspect(metres(m.getObjectByName('jaw')!.clone())).box.min.z).toBeCloseTo(shut.min.z, 6);
  });

  test('her radiator wings fold up against her sides and back out', () => {
    const m = buildWhaler({ lod: false });
    setWhalerRadiators(m, 0);
    const folded = inspect(metres(m)).box;
    expect(folded.getSize(new THREE.Vector3()).y).toBeLessThan(2 * WHALER.head.half + 10); // the head is her widest now
    expect(folded.max.z).toBeGreaterThan(WHALER.radiators.y1 - WHALER.radiators.y0 - 1); // the wings stand up
    setWhalerRadiators(m, 1);
    expect(inspect(metres(m)).box.getSize(new THREE.Vector3()).y).toBeGreaterThan(2 * WHALER.radiators.y1 - 1);
  });

  test('keeps what main.ts looks up: a hidden plume at the bell; thruster nozzles at both ends', () => {
    const plume = w.getObjectByName('plume')!;
    expect(plume).toBeTruthy();
    expect(plume.visible).toBe(false);
    const n = modelNozzles(w);
    expect(n.length).toBe(40); // eight quads of five
    expect(n.some((z) => z.pos.x * 2.5 > 60)).toBe(true);
    expect(n.some((z) => z.pos.x * 2.5 < -100)).toBe(true);
  });

  test('has a far model: 8 draws, about 1,500 triangles, the same size, its jaw and wings moving with the near one', () => {
    const lod = buildWhaler().getObjectByName('whaler-lod') as THREE.LOD;
    expect(lod.levels.length).toBe(2);
    expect(lod.levels[1].distance).toBe(WHALER_FAR);
    const far = buildWhalerFar();
    const f = inspect(metres(far));
    sane(f, 8);
    expect(f.triangles).toBeLessThan(2000);
    expect(f.box.getSize(new THREE.Vector3()).x).toBeCloseTo(WHALER.length + 0.15, -1);
    expect(far.getObjectByName('jaw')).toBeTruthy();
    expect(far.getObjectsByProperty('name', 'radiator-wing').length).toBe(2);
  });
});

describe('the armed ships (privateer, lugger)', () => {
  const cases = [
    { cls: 'privateer' as const, build: buildPrivateer, far: buildPrivateerFar, FAR: PRIVATEER_FAR, L: PRIVATEER, slots: PRIVATEER_SLOTS, tris: 60000, opts: [{ radiators: 'short' as const }, { bay: 'plated' as const }] },
    { cls: 'lugger' as const, build: buildLugger, far: buildLuggerFar, FAR: LUGGER_FAR, L: LUGGER, slots: LUGGER_SLOTS, tris: 40000, opts: [{ radiators: 'port' as const }, { patches: 'light' as const }] },
  ];
  const all = (cls: 'privateer' | 'lugger') => Object.fromEntries(hardpointsOf(cls).map((h) => [h.id, armForMount(h.kind).id]));
  for (const c of cases) {
    describe(c.cls, () => {
      const bare = buildShip(c);
      const armed = buildShip(c);
      setArms(armed, all(c.cls));
      const rb = inspect(metres(bare)), ra = inspect(metres(armed));

      test('is whole, within the Packet\'s budgets bare and fully armed, and keeps her size', () => {
        sane(rb, 40);
        sane(ra, 40);
        expect(ra.triangles).toBeLessThan(c.tris);
        const s = ra.box.getSize(new THREE.Vector3());
        expect(s.x).toBeGreaterThan(c.L.length - 0.5);
        expect(s.x).toBeLessThan(c.L.length + 1);
        expect(ra.box.max.x).toBeLessThan(c.L.bow + 0.1); // nothing ahead of her docking port's face
        expect(ra.box.min.x).toBeGreaterThan(c.L.stern - 0.5); // the bell's lip is her stern
        expect(ra.triangles).toBeGreaterThan(rb.triangles);
      });

      test('an unfitted hardpoint shows its empty mount; each fitted item is its own group, shown by setArms', () => {
        for (const h of hardpointsOf(c.cls)) {
          const g = armed.getObjectByName(ARM_PREFIX + h.id);
          expect(g, h.id).toBeTruthy();
          expect(g!.visible).toBe(true);
          expect(bare.getObjectByName(ARM_PREFIX + h.id)!.visible).toBe(false);
          expect(c.slots[h.id], h.id).toBeTruthy();
        }
        // One turret off: its group hidden, the rest still shown.
        const fitted = all(c.cls);
        delete fitted.turret1;
        setArms(armed, fitted);
        expect(armed.getObjectByName(ARM_PREFIX + 'turret1')!.visible).toBe(false);
        expect(armed.getObjectByName(ARM_PREFIX + 'clamp1')!.visible).toBe(true);
        setArms(armed, all(c.cls));
      });

      test('keeps what main.ts looks up: a hidden plume at the bell, and thruster nozzles at both ends', () => {
        const plume = bare.getObjectByName('plume')!;
        expect(plume).toBeTruthy();
        expect(plume.visible).toBe(false);
        const n = modelNozzles(c.build());
        expect(n.length).toBeGreaterThanOrEqual(40);
        expect(Math.min(...n.map((z) => z.pos.x * 2.5))).toBeLessThan(-c.L.length / 3);
        expect(Math.max(...n.map((z) => z.pos.x * 2.5))).toBeGreaterThan(c.L.length / 4);
      });

      test('has a far model, cheap, of the same size', () => {
        const lodded = c.build();
        const lod = lodded.getObjectByName(`${c.cls}-lod`) as THREE.LOD;
        expect(lod.levels.length).toBe(2);
        expect(lod.levels[1].distance).toBe(c.FAR);
        const f = inspect(metres(c.far()));
        sane(f, 12);
        expect(f.triangles).toBeLessThan(1500);
        expect(f.box.getSize(new THREE.Vector3()).x).toBeCloseTo(ra.box.getSize(new THREE.Vector3()).x, -1);
      });

      test('every variant builds whole', () => {
        for (const o of c.opts) {
          const m = (c.build as (o: object) => THREE.Group)({ ...o, lod: false });
          setArms(m, all(c.cls));
          sane(inspect(metres(m)), 40);
        }
      });
    });
  }
  test("a Packet's optional arms: hidden until fitted, short of her port face, within her budget", () => {
    const p = buildPacket({ numeral: '27', seed: 3 });
    const before = inspect(metres(p)).drawCalls;
    p.add(buildPacketArms());
    expect(inspect(metres(p)).drawCalls).toBe(before);
    setArms(p, { turret1: 'laser', clamp1: 'clamp' });
    const r = inspect(metres(p));
    sane(r, 46);
    expect(r.drawCalls).toBeGreaterThan(before);
    expect(r.box.max.x).toBeLessThan(SHIP_PORT.pos.x + 0.6);
  });
  function buildShip(c: { build: (o: { lod: boolean }) => THREE.Group }) {
    return c.build({ lod: false });
  }
});

describe('hull kit', () => {
  test('detail tiles wrap without a step at their edges', () => {
    for (const t of [platingTile(5, 256), machineryTile(6, 128), shieldTile(51, 256), ablatorTile(61, 256), armourTile(71, 256)]) {
      const n = heightToNormal(t);
      const S = t.size;
      let edge = 0, inner = 0;
      for (let y = 0; y < S; y++) {
        // Slope across the wrap versus across an interior column.
        edge += Math.abs(t.height[y * S] - t.height[y * S + S - 1]);
        inner += Math.abs(t.height[y * S + S / 2] - t.height[y * S + S / 2 - 1]);
      }
      expect(edge).toBeLessThan(inner * 3 + 1e-6);
      // Normals are unit-ish and mostly facing out.
      let up = 0;
      for (let i = 0; i < S * S; i++) if (n[i * 4 + 2] > 200) up++;
      expect(up / (S * S)).toBeGreaterThan(0.8);
    }
  });

  test('chamfered boxes and revolved shells face outward', () => {
    const g = new THREE.Group().add(new THREE.Mesh(chamferBox(2, 1, 0.5, 0.1)));
    expect(inspect(g).degenerate).toBe(0);
    expect(inwardFraction(g.children[0] as THREE.Mesh, 'z')).toBe(0);
    const tube = new THREE.Mesh(revolve([[0, 1], [3, 1]], 16));
    expect(inwardFraction(tube, 'x')).toBe(0);
    const inner = new THREE.Mesh(revolve([[0, 1], [3, 1]], 16, true));
    expect(inwardFraction(inner, 'x')).toBe(1);
  });
});

describe('mining rig', () => {
  test('builds whole; stowed clear of the ground under the feet, working its drum reaches it', async () => {
    const { buildMiningRig, setRigDeploy } = await import('./miningrig');
    const rig = buildMiningRig();
    const g = new THREE.Group().add(rig); // design units, as on the ship
    const r = inspect(g);
    sane(r, 8);
    let box = inspect(g).box;
    expect(box.min.x).toBeGreaterThan(-23.4);
    expect(box.max.x).toBeLessThan(0);
    setRigDeploy(rig, 1);
    box = inspect(g).box;
    expect(box.min.x).toBeLessThan(-23.3);
    expect(box.min.x).toBeGreaterThan(-24);
    expect(box.min.z).toBeLessThan(-6);
  });
});

describe('rock grapple', () => {
  test('builds whole; deployed, its pads stand 6 m forward of the nose tip on an 8 m circle round the port, as the sim has them', async () => {
    const { buildGrapple, setGrappleDeploy } = await import('./grapple');
    const grapple = buildGrapple();
    const g = new THREE.Group().add(grapple); // design units, as on the ship
    grapple.visible = true;
    setGrappleDeploy(grapple, 1);
    const r = inspect(g);
    sane(r, 120);
    const box = r.box;
    // The pads' faces at 63 m, only the ground screws' points beyond them.
    expect(box.max.x * SCALE).toBeGreaterThan(63);
    expect(box.max.x * SCALE).toBeLessThan(63 + 0.6);
    // Out to the pads' circle (8 m) plus the pads' own radius (2 m) round the port's axis, and the pedestals on her shoulders.
    expect(box.max.y * SCALE).toBeGreaterThan(9.5);
    expect(box.max.y * SCALE).toBeLessThan(12);
    // The pads' mid-planes, from the model's own meshes, where the sim puts them.
    const { grapplePose } = await import('../../sim/grapple');
    const pads: THREE.Object3D[] = [];
    grapple.traverse((o) => { if (o.name === 'grapple-pad') pads.push(o); });
    expect(pads.length).toBe(4);
    g.updateMatrixWorld(true);
    grapplePose(1).forEach((a, i) => {
      const w = pads[i].getWorldPosition(new THREE.Vector3()).multiplyScalar(SCALE); // the wrist pin, m
      expect(w.distanceTo(new THREE.Vector3(a.wrist.x, a.wrist.y, a.wrist.z))).toBeLessThan(1e-6);
      expect(a.face.x).toBeCloseTo(63, 6);
      expect(Math.hypot(a.face.y, a.face.z - SHIP_PORT.pos.z)).toBeCloseTo(8, 6);
    });
  });

  test('stowed, it lies along her shoulders well aft of the docking collar: nothing forward of 25 m', async () => {
    const { buildGrapple, setGrappleDeploy } = await import('./grapple');
    const grapple = buildGrapple();
    const g = new THREE.Group().add(grapple);
    grapple.visible = true;
    setGrappleDeploy(grapple, 0);
    const box = inspect(g).box;
    expect(box.max.x * SCALE).toBeLessThan(25);
    expect(SHIP_PORT.pos.x - box.max.x * SCALE).toBeGreaterThan(30);
    // Close against the hull: no more than about 2.5 m proud of her widest (11.5 m half-width, 8.5 m roof).
    expect(box.max.y * SCALE).toBeLessThan(14);
    expect(box.max.z * SCALE).toBeLessThan(10);
  });

  test('clear of her hull at every point of deploying and stowing: booms, pads and ground screws', async () => {
    const { GRAPPLE_RIG, grapplePose } = await import('../../sim/grapple');
    const { hullClearance } = await import('./packet');
    const clear = (x: number, y: number, z: number) => hullClearance(x / SCALE, y / SCALE, z / SCALE) * SCALE;
    let worstBoom = Infinity, worstPad = Infinity;
    for (let k = 0; k <= 100; k++) {
      for (const a of grapplePose(k / 100)) {
        // The boom's underside (half its depth below its axis) all along it.
        for (let s = 0; s <= a.length; s += 0.25) worstBoom = Math.min(worstBoom, clear(a.root.x + a.x.x * s - a.z.x * 0.35, a.root.y + a.x.y * s - a.z.y * 0.35, a.root.z + a.x.z * s - a.z.z * 0.35));
        // The pad's rim, both faces, and the screw's point.
        for (let j = 0; j < 36; j++) {
          const th = (j * Math.PI) / 18, c = Math.cos(th) * GRAPPLE_RIG.padRadius, sn = Math.sin(th) * GRAPPLE_RIG.padRadius;
          for (const off of [-GRAPPLE_RIG.padThick / 2, GRAPPLE_RIG.padThick / 2]) {
            worstPad = Math.min(worstPad, clear(a.centre.x + a.p.x * off + a.q.x * c + a.r.x * sn, a.centre.y + a.p.y * off + a.q.y * c + a.r.y * sn, a.centre.z + a.p.z * off + a.q.z * c + a.r.z * sn));
          }
        }
        worstPad = Math.min(worstPad, clear(a.face.x + a.p.x * 0.35, a.face.y + a.p.y * 0.35, a.face.z + a.p.z * 0.35));
      }
    }
    expect(worstBoom).toBeGreaterThan(0.5);
    expect(worstPad).toBeGreaterThan(0.05);
  });
});
