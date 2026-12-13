// The rock grapple stows and deploys (sim/grapple.ts GRAPPLE_RIG): its poses
// against the clamp rules' figures, the deploy clock (and time warp), the
// rules for clamping, docking and stowing, and the save.
import { describe, expect, it } from 'vitest';
import { elementsFromState, stateAt, vec3 } from './kepler';
import { SOL } from './sol';
import { System } from './system';
import { NOSE_TIP, Ship } from './ship';
import { qFromAxes, qrotate } from './quat';
import { SHIP_PORT, contact, stationPorts } from './docking';
import { DockPilot } from './dockpilot';
import { generatedGround } from './landings';
import { bodyFrame, fixedDir, fromFixedAxes } from './surface';
import { SurfacePilot } from './surfacepilot';
import {
  GRAPPLE, GRAPPLE_RIG, PACKET_AXIS, clampNotReady, deployRefusal, grappleDockRefusal, grappleOut, grapplePose, polePoint, stepDeploy, stowRefusal,
} from './grapple';

const T0 = 8.5e8;

describe('the grapple\'s poses', () => {
  it('deployed, the pads\' faces stand GRAPPLE.reach forward of her nose tip on the circle GRAPPLE.padRadius round the port, facing forward', () => {
    expect(GRAPPLE_RIG.portZ).toBe(SHIP_PORT.pos.z);
    expect(PACKET_AXIS.noseTip).toBe(NOSE_TIP);
    const arms = grapplePose(1);
    expect(arms).toHaveLength(4);
    for (const a of arms) {
      expect(a.face.x).toBeCloseTo(NOSE_TIP + GRAPPLE.reach, 9);
      expect(Math.hypot(a.face.y, a.face.z - SHIP_PORT.pos.z)).toBeCloseTo(GRAPPLE.padRadius, 9);
      expect(a.p.x).toBeCloseTo(1, 9);
      expect(a.unfold).toBe(1);
      expect(a.extend).toBe(1);
    }
    // One in each quarter round the port.
    expect(new Set(arms.map((a) => `${Math.sign(a.face.y)}${Math.sign(a.face.z - SHIP_PORT.pos.z)}`)).size).toBe(4);
  });

  it('stowed, every part lies aft of 25 m (the docking port is at 57 m) and each pad faces into its nest on the hull', () => {
    for (const a of grapplePose(0)) {
      for (const p of [a.root, a.wrist, a.centre, a.face]) expect(p.x).toBeLessThan(25);
      expect(a.wrist.x + GRAPPLE_RIG.padRadius).toBeLessThan(SHIP_PORT.pos.x - 30);
      // Face-down: the pad's normal points into the hull, along its pedestal's axis reversed (within 5 deg).
      expect(-(a.p.x * a.n.x + a.p.y * a.n.y + a.p.z * a.n.z)).toBeGreaterThan(Math.cos(5 * Math.PI / 180));
      expect(a.length).toBe(GRAPPLE_RIG.retracted);
    }
  });

  it('her foremost point moves from her nose tip (stowed) to the pads (deployed), never back on the way out', () => {
    expect(grappleOut(0)).toBe(0);
    expect(grappleOut(1)).toBe(1);
    let last = 0;
    for (let k = 0; k <= 200; k++) {
      const o = grappleOut(k / 200);
      expect(o).toBeGreaterThanOrEqual(last - 1e-12);
      last = o;
    }
    expect(grappleOut(0.45)).toBe(0); // the booms still slewing round: no pad ahead of her nose yet
  });

  it('runs in GRAPPLE_RIG.seconds either way, and a long step (time warp) lands exactly on the end', () => {
    expect(stepDeploy(0, 1, 1)).toBeCloseTo(1 / GRAPPLE_RIG.seconds, 12);
    expect(stepDeploy(0, 1, GRAPPLE_RIG.seconds / 2)).toBeCloseTo(0.5, 12);
    expect(stepDeploy(0, 1, 1e7)).toBe(1);
    expect(stepDeploy(1, 0, 1e7)).toBe(0);
    expect(stepDeploy(0.3, 1, 0)).toBe(0.3);
    expect(stepDeploy(0.3, 1, -5)).toBe(0.3);
  });
});

/** A Packet with the grapple fitted, facing High Dock's first port `out` m off it, at rest against it (docking.test.ts onApproach). */
function facingPort(out: number, speed = 0) {
  const sys = new System(SOL);
  const dock = sys.get('highdock');
  const ship = new Ship(dock.parent!, { ...dock.def.elements! }, T0);
  ship.holdStation(dock, 0);
  const port = stationPorts(dock)[0], n = port.axis;
  const nose = vec3(-n.x, -n.y, -n.z);
  const ref = Math.abs(n.z) > 0.9 ? vec3(1, 0, 0) : vec3(0, 0, 1);
  const d = ref.x * nose.x + ref.y * nose.y + ref.z * nose.z;
  const up = vec3(ref.x - d * nose.x, ref.y - d * nose.y, ref.z - d * nose.z);
  const m = Math.hypot(up.x, up.y, up.z);
  up.x /= m; up.y /= m; up.z /= m;
  const side = vec3(up.y * nose.z - up.z * nose.y, up.z * nose.x - up.x * nose.z, up.x * nose.y - up.y * nose.x);
  ship.q = qFromAxes(nose, side, up);
  const tip = qrotate(ship.q, SHIP_PORT.pos, vec3());
  const s = vec3(), sv = vec3();
  stateAt(dock.def.elements!, dock.orbitMu, T0, s, sv);
  ship.r.x = s.x + port.pos.x - tip.x + n.x * out;
  ship.r.y = s.y + port.pos.y - tip.y + n.y * out;
  ship.r.z = s.z + port.pos.z - tip.z + n.z * out;
  ship.v.x = sv.x - n.x * speed; ship.v.y = sv.y - n.y * speed; ship.v.z = sv.z - n.z * speed;
  ship.setFree(true);
  ship.grapple = GRAPPLE;
  return { sys, dock, ship };
}

describe('deploying and stowing her grapple', () => {
  it('runs out and in on her own clock as she flies', () => {
    const { ship } = facingPort(500);
    expect(ship.grappleDeployed).toBe(0);
    expect(ship.noseReach).toBe(NOSE_TIP);
    expect(ship.grappleReach).toBe(NOSE_TIP + GRAPPLE.reach);
    expect(ship.deployGrapple()).toBeNull();
    ship.advance(ship.t + 4);
    expect(ship.grappleDeployed).toBeCloseTo(0.4, 9);
    ship.advance(ship.t + 60);
    expect(ship.grappleDeployed).toBe(1);
    expect(ship.noseReach).toBeCloseTo(NOSE_TIP + GRAPPLE.reach, 9);
    expect(ship.stowGrapple()).toBeNull();
    ship.advance(ship.t + 3);
    expect(ship.grappleDeployed).toBeCloseTo(0.7, 9);
    ship.advance(ship.t + 3600); // a long step under warp: exactly stowed
    expect(ship.grappleDeployed).toBe(0);
  });

  it('refuses to deploy with none fitted, docked or wrecked; refuses to stow while clamped', () => {
    const { ship } = facingPort(500);
    expect(deployRefusal({ ...ship, grapple: null, docked: null, crashed: false, landed: null, grappleDeployed: 0 })).toMatch(/No rock grapple/);
    expect(deployRefusal({ grapple: GRAPPLE, grappleDeployed: 0, crashed: false, docked: {}, landed: null })).toMatch(/Docked/);
    expect(deployRefusal({ grapple: GRAPPLE, grappleDeployed: 0, crashed: true, docked: null, landed: null })).toMatch(/lost/);
    expect(stowRefusal({ grapple: GRAPPLE, grappleDeployed: 1, crashed: false, docked: null, landed: { clamped: true } })).toMatch(/let go first/);
    expect(stowRefusal({ grapple: GRAPPLE, grappleDeployed: 1, crashed: false, docked: null, landed: null })).toBeNull();
    expect(clampNotReady({ grapple: GRAPPLE, grappleDeployed: 0.5, crashed: false, docked: null, landed: null })).toMatch(/not out \(50%\)/);
    expect(clampNotReady({ grapple: GRAPPLE, grappleDeployed: 1, crashed: false, docked: null, landed: null })).toBeNull();
    // With none fitted nothing is out, whatever was asked.
    ship.grappleWant = 1;
    ship.grappleDeployed = 0.5;
    ship.grapple = null;
    ship.advance(ship.t + 1);
    expect(ship.grappleDeployed).toBe(0);
  });

  it('will not latch on to a station\'s port with the grapple out (the pads stand beyond the port); stowed, the same approach docks', () => {
    for (const out of [1, 0.2, 0]) {
      const { dock, ship } = facingPort(0.5, 0.1);
      ship.grappleDeployed = out;
      ship.grappleWant = out > 0 ? 1 : 0;
      expect(grappleDockRefusal(ship) === null).toBe(out === 0);
      let hit = null;
      for (let k = 0; k < 200 && !hit; k++) {
        ship.advance(ship.t + 0.05);
        hit = contact(ship, dock);
      }
      expect(hit).toBe(out === 0 ? 'docked' : 'bumped');
      if (out === 0) expect(deployRefusal(ship)).toMatch(/Docked/);
    }
  });

  it('the docking autopilot stows it on the way in', () => {
    const { dock, ship } = facingPort(300);
    ship.grappleDeployed = ship.grappleWant = 1;
    const p = new DockPilot(ship, dock);
    expect(ship.grappleWant).toBe(0);
    p.flyTo(ship.t + 30);
    expect(ship.grappleDeployed).toBe(0);
  });

  it('is kept through save and load, out or moving; an older save (none recorded) has it stowed', () => {
    const { sys, ship } = facingPort(500);
    ship.deployGrapple();
    ship.advance(ship.t + 3);
    const snap = JSON.parse(JSON.stringify(ship.snapshot()));
    expect(snap.grapple).toEqual({ out: expect.closeTo(0.3, 9), want: 1 });
    const back = new Ship(ship.parent, { ...ship.el }, ship.t);
    back.restore(snap, (id) => sys.get(id));
    expect(back.grappleDeployed).toBeCloseTo(0.3, 9);
    expect(back.grappleWant).toBe(1);
    delete snap.grapple;
    back.restore(snap, (id) => sys.get(id));
    expect(back.grappleDeployed).toBe(0);
    expect(back.grappleWant).toBe(0);
  });

  it('the clamping autopilot runs it out first, and she clamps on with it fully out', () => {
    const sys = new System(SOL);
    const t0 = 3.1e8;
    sys.update(t0);
    const body = sys.get('bennu');
    const f = bodyFrame(body, t0);
    const u = fromFixedAxes(f, fixedDir(60, 0));
    const dist = body.def.radius * 3 + 1500;
    const r = vec3(u.x * dist, u.y * dist, u.z * dist);
    const sd = Math.hypot(-u.y, u.x) || 1;
    const ship = new Ship(body, elementsFromState(r, vec3((-u.y / sd) * 0.01, (u.x / sd) * 0.01, 0), body.def.mu, t0), t0);
    const g = generatedGround(body.def)!;
    ship.groundOf = (b) => (b === body ? g : null);
    ship.grapple = GRAPPLE;
    expect(ship.grappleDeployed).toBe(0);
    const at = polePoint(body, g, 1);
    const p = SurfacePilot.clamp(ship, body, { lat: at.lat, lon: at.lon }, 'axis');
    expect(ship.grappleWant).toBe(1);
    const end = ship.t + 24 * 3600;
    while (!p.done && !ship.crashed && ship.t < end) p.flyTo(ship.t + 120);
    expect(p.failed).toBe('');
    expect(ship.landed?.clamped).toBe(true);
    expect(ship.grappleDeployed).toBe(1);
    expect(stowRefusal(ship)).toMatch(/let go first/);
    // Let go: the grapple stays out until it is stowed.
    ship.release();
    expect(ship.stowGrapple()).toBeNull();
    ship.advance(ship.t + GRAPPLE_RIG.seconds);
    expect(ship.grappleDeployed).toBe(0);
  }, 60000);
});
