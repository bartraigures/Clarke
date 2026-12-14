// Choosing a docking port (sim/portchoice.ts, NearField.portStates and bookPort).
import { beforeAll, describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { System, type Body } from './system';
import { MIDBAY } from './surface';
import { systemSites, siteMarket } from './worldground';
import { addSites, createEconomy } from './trade';
import { Traffic, solPorts } from './traffic';
import { NearField, type PlayerNear } from './nearfield';
import { stationPorts } from './docking';
import { stateAt, vec3, type Vec3 } from './kepler';
import type { Port } from './legestimate';
import { Ship } from './ship';
import { SHIP_CLASSES, fitClass } from './shipclass';
import { DockPilot } from './dockpilot';
import { fromStation } from './collision';
import { bookingKept, dockPortFor, findPort, nearestFree, portPlace, portRowText, portRows, portSide } from './portchoice';

const DAY = 86400, YEAR = 365.25 * DAY;
const T0 = 26 * YEAR;

let ports: (sys: System) => Port[];
let markets: ReturnType<typeof siteMarket>[];
beforeAll(() => {
  const bases = systemSites({ defs: SOL });
  markets = bases.map((b) => siteMarket(b, SOL));
  ports = (sys) => solPorts(sys, [MIDBAY, ...bases]);
});

function world(t = T0) {
  const sys = new System(SOL);
  const econ = createEconomy();
  addSites(econ, markets);
  const traffic = new Traffic({ sys, ports: ports(sys), econ: () => econ, t });
  return { sys, traffic, nf: new NearField(traffic) };
}

function playerAt(sys: System, stationId: string, t: number, off: Vec3): PlayerNear {
  sys.update(t);
  const st = sys.get(stationId);
  return { pos: vec3(st.pos.x + off.x, st.pos.y + off.y, st.pos.z + off.z), vel: vec3(st.vel.x, st.vel.y, st.vel.z), parent: st.parent!, docked: null, landed: false };
}

describe('the Port menu', () => {
  it('lists every port with the harbour\'s free, taken and reserved states, and your own ships', () => {
    const { sys, nf } = world();
    const st = sys.get('highdock');
    const states = nf.portStates('highdock', T0)!;
    expect(states.length).toBe(stationPorts(st).length);
    const h = nf.harbours.harbour('highdock');
    // Taken: exactly the ports an NPC stay uses now.
    for (let k = 0; k < states.length; k++) {
      const now = (h.uses[k] ?? []).find((u) => u.stay && u.t0 <= T0 && u.t1 > T0);
      if (now) {
        expect(states[k].state).toBe('taken');
        expect(states[k].by).toContain(now.stay!.ship.name);
      } else expect(states[k].state).not.toBe('taken');
    }
    expect(states.some((s) => s.state === 'free')).toBe(true);
    const own = new Map([[states.findIndex((s) => s.state === 'free'), 'Petrel']]);
    const rows = portRows({ station: st, rel: vec3(5000, 0, 0), states, own, greatOnly: false, booked: null, docked: null });
    for (const r of rows) {
      if (own.has(r.index)) { expect(r.state).toBe('yours'); expect(r.by).toBe('Petrel'); expect(r.ok).toBe(false); }
      else if (states[r.index].state === 'free') expect(r.ok).toBe(true);
      else expect(r.ok).toBe(false); // taken, reserved or cramped: listed, not choosable
      expect(r.where).toMatch(/^face [AB], \d+ o'clock$/);
      expect(portRowText(r, T0)).toContain(`port ${r.name}: `);
    }
    expect(rows.length).toBe(24);
  });

  it('says where each port is: face or end, and the near or far side from her', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const drum = sys.get('highdock'), spine = sys.get('marsroads');
    expect(portPlace(drum, 0)).toMatch(/^face A/);
    expect(portPlace(drum, 12)).toMatch(/^face B/);
    expect(portPlace(spine, 0)).toMatch(/^end A, side \d, bay 1 of 5/);
    expect(portPlace(spine, 39)).toMatch(/^end B, side \d, bay 5 of 5/);
    // Far out along a port's axis she is on its near side; the port on the other face is on the far side.
    const p = stationPorts(drum)[0];
    const rel = vec3(p.pos.x + p.axis.x * 5000, p.pos.y + p.axis.y * 5000, p.pos.z + p.axis.z * 5000);
    expect(portSide(drum, 0, rel)).toBe('near');
    expect(portSide(drum, 12, rel)).toBe('far');
    expect(findPort(drum, '07')).toBe(6);
    expect(findPort(drum, 7)).toBe(6);
    expect(findPort(drum, 'port 24')).toBe(23);
    expect(findPort(drum, 99)).toBeNull();
  });

  it('marks a carrier\'s ordinary berths too small for a barque', () => {
    const sys = new System(SOL);
    const carrier = sys.bodies.find((b) => stationPorts(b).some((p) => p.great === true));
    if (!carrier) return; // (no carrier in Sol's bodies: nothing to check)
    const rows = portRows({ station: carrier, rel: vec3(1e4, 0, 0), states: null, own: new Map(), greatOnly: true, booked: null, docked: null });
    for (const r of rows) expect(r.fits).toBe(stationPorts(carrier)[r.index].great !== false);
    expect(rows.filter((r) => !r.fits).every((r) => r.state === 'too small' && !r.ok)).toBe(true);
  });

  it('auto still picks the nearest free port', () => {
    const { sys, nf } = world();
    const st = sys.get('highdock');
    sys.update(T0);
    const off = vec3(3000, 2000, -4000);
    const from = vec3(st.pos.x + off.x, st.pos.y + off.y, st.pos.z + off.z);
    const k = nf.portForPlayer('highdock', from, T0);
    const rows = portRows({ station: st, rel: off, states: nf.portStates('highdock', T0), own: new Map(), greatOnly: false, booked: null, docked: null });
    expect(k).not.toBeNull();
    expect(k).toBe(nearestFree(rows)!.index);
  });

  it('booking a port holds it: NPC traffic is not given it, a taken port is refused', () => {
    const { sys, nf } = world();
    const h = nf.harbours.harbour('highdock');
    nf.portStates('highdock', T0);
    // A port an NPC is due at some hours on (not within two hours): booking it moves her.
    const states = nf.portStates('highdock', T0)!;
    const k = h.uses.findIndex((l, i) => !!l && states[i].state === 'free' && l.some((u) => u.stay && u.t0 > T0 + 3 * 3600));
    expect(k).toBeGreaterThanOrEqual(0);
    expect(nf.bookPort('highdock', k, T0)).toBeNull();
    expect(nf.pilotPort).toEqual({ station: 'highdock', port: k });
    expect(nf.portStates('highdock', T0)![k].state).toBe('held');
    // Over two days near the station, nobody else is given it.
    for (let t = T0; t < T0 + 2 * DAY; t += 600) nf.update(t, 600, playerAt(sys, 'highdock', t, vec3(40e3, 0, 0)), null);
    expect(h.uses[k].filter((u) => u.stay && u.t1 > T0).length).toBe(0);
    expect(nf.portStates('highdock', T0 + 2 * DAY - 600)![k].state).toBe('held');
    // A port an NPC is at now cannot be booked.
    const t1 = T0 + 2 * DAY - 600;
    const s1 = nf.portStates('highdock', t1)!;
    const taken = s1.findIndex((s) => s.state === 'taken');
    if (taken >= 0) expect(nf.bookPort('highdock', taken, t1)).toMatch(/is at it/);
    // Let go: the hold goes, and the harbour may give it out again.
    nf.releasePilot();
    nf.update(t1 + 1, 1, playerAt(sys, 'highdock', t1 + 1, vec3(40e3, 0, 0)), null);
    expect(nf.portStates('highdock', t1 + 1)![k].state).not.toBe('held');
  });

  it('a booking is let go on undocking there or on a new destination, kept otherwise', () => {
    const A = 'highdock', B = 'tranquil';
    expect(bookingKept(A, { kind: 'undock', from: A })).toBe(false);
    expect(bookingKept(A, { kind: 'undock', from: B })).toBe(true); // booked ahead at the next stop
    expect(bookingKept(A, { kind: 'destination', to: B, dock: true })).toBe(false);
    expect(bookingKept(A, { kind: 'destination', to: null, dock: true })).toBe(false);
    expect(bookingKept(A, { kind: 'destination', to: A, dock: false })).toBe(false);
    expect(bookingKept(A, { kind: 'destination', to: A, dock: true })).toBe(true);
    expect(bookingKept(A, { kind: 'docked', at: A })).toBe(false);
    expect(bookingKept(A, { kind: 'docked', at: B })).toBe(true);
  });

  it('the docking autopilot is given the chosen port', () => {
    const sys = new System(SOL);
    sys.update(T0);
    const st: Body = sys.get('highdock');
    const ship = new Ship(st.parent!, { ...st.def.elements! }, T0);
    fitClass(ship, SHIP_CLASSES.packet);
    ship.holdStation(st, 0);
    const s = vec3(), sv = vec3();
    stateAt(st.def.elements!, st.orbitMu, T0, s, sv);
    const d = fromStation(vec3(0, 0, 3000));
    ship.r.x = s.x + d.x; ship.r.y = s.y + d.y; ship.r.z = s.z + d.z;
    ship.v.x = sv.x; ship.v.y = sv.y; ship.v.z = sv.z;
    ship.setFree(true);
    const chosen = 17;
    let autoAsked = false;
    const k = dockPortFor({ station: st, port: chosen }, st, () => { autoAsked = true; return 3; });
    expect(autoAsked).toBe(false);
    const pilot = new DockPilot(ship, st, k);
    expect(pilot.port).toBe(stationPorts(st)[chosen]);
    // Booked at another station: auto here.
    expect(dockPortFor({ station: sys.get('tranquil'), port: chosen }, st, () => 3)).toBe(3);
    expect(dockPortFor(null, st, () => null)).toBeNull();
  });
});
