// Clamped to a ship not yet taken (owner, 2026-12-14: "Gave up on Earth after
// 16 legs" with the Packet clamped onto the hoy Bulldog, not boarded). Held,
// she rides the other ship: main.ts clampTick sets her place each frame with
// Ship.place, which wipes any planned burns, so every leg the autopilot planned
// was gone before it could be flown. The autopilot now refuses at once with
// boarding.ts heldWords; these tests pin the words and the mechanism, and read
// the owner's save when it is on this machine (skipped otherwise; never copied).
import { describe, expect, it } from 'vitest';
// @ts-expect-error Node's own module; the project does not otherwise need Node's type definitions.
import { existsSync, readFileSync } from 'node:fs';
import { SOL } from './sol';
import { System } from './system';
import { MIDBAY } from './surface';
import { systemSites, siteMarket } from './worldground';
import { addSites, createEconomy } from './trade';
import { Traffic, solPorts } from './traffic';
import { LooseShips } from './npcloose';
import { heldWords } from './boarding';
import { qrotate } from './quat';
import { vec3 } from './kepler';
import { Ship } from './ship';

const SAVE = '/private/tmp/claude-501/s/401593977521/scratchpad/hoy.clarke.json';

describe('clamped to a ship not yet yours', () => {
  it('says to board her first (or let go), never to plan legs', () => {
    const w = heldWords({ name: 'hoy Bulldog', struck: true });
    expect(w).toMatch(/^Clamped to hoy Bulldog, who is not yet yours/);
    expect(w).toMatch(/Board her first \(9: weapons, Board; she has struck: taken without a fight\)/);
    expect(w).toMatch(/let go \(u\)/);
    expect(heldWords({ name: 'hoy Bulldog', struck: false, port: true })).toMatch(/^Docked at hoy Bulldog.*her crew will fight/);
    expect(heldWords({ name: 'brig X', struck: true, boarding: true })).toMatch(/boarders are aboard brig X/);
    expect(heldWords({ name: 'brig X', struck: false, willing: true })).toMatch(/guest.*Undock \(u\)/);
  });

  it('riding her (Ship.place each frame) wipes any planned burn: why every leg was lost', () => {
    const sys = new System(SOL);
    sys.update(0);
    const mars = sys.get('mars');
    const s = new Ship(mars, { a: 5e6, e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: 0 }, 0);
    s.nodes = [{ t: 100, prograde: 50, normal: 0, radial: 0 } as (typeof s.nodes)[number]];
    s.armed = true;
    s.place(mars, { ...s.r }, { ...s.v }, 1);
    expect(s.nodes.length).toBe(0);
    expect(s.armed).toBe(false);
  });

  it.runIf(existsSync(SAVE))("the owner's save: the Packet rides the hoy Bulldog on her clamp; Bulldog has struck, adrift round Mars", () => {
    const j = JSON.parse(readFileSync(SAVE, 'utf8')).save;
    const t: number = j.t;
    const bases = systemSites({ defs: SOL });
    const econ = createEconomy();
    addSites(econ, bases.map((b) => siteMarket(b, SOL)));
    const sys = new System(SOL);
    sys.update(t);
    const traffic = new Traffic({ sys, ports: solPorts(sys, [MIDBAY, ...bases]), econ: () => econ, t });
    const loose = new LooseShips(traffic, (id) => sys.get(id));
    loose.load(j.sections.npcs.loose);
    traffic.load(j.sections.npcs, t);
    const c = j.sections.prizes.clamp;
    expect(c?.id).toBe('n246');
    expect(j.sections.prizes.boarding).toBeNull();
    const s = traffic.byId('n246')!;
    expect(s.name).toBe('Bulldog');
    const l = loose.get(s)!;
    expect(l.struck(t)).toBe(true);
    expect(l.rec.disabled).toBe(true);
    expect(l.frame.def.id).toBe('mars');
    expect(j.ship.parent).toBe('mars');
    // Her place and the clamp's offset give the Packet's saved place: she rides her.
    const { r, v } = l.stateAt(t);
    const d = qrotate(l.attitude(t).q, vec3(...(c.pos as [number, number, number])), vec3());
    expect(Math.hypot(r.x + d.x - j.ship.r.x, r.y + d.y - j.ship.r.y, r.z + d.z - j.ship.r.z)).toBeLessThan(0.01);
    expect(Math.hypot(v.x - j.ship.v.x, v.y - j.ship.v.y, v.z - j.ship.v.z)).toBeLessThan(1e-6);
    // Still bound to Mars (her 39 s of flight did not carry her out of its sphere).
    expect(l.elements(t).e).toBeLessThan(1);
    // What the autopilot now says at once.
    expect(heldWords({ name: `hoy ${s.name}`, struck: l.struck(t), port: !!c.port })).toMatch(/Board her first.*taken without a fight/);
  });
});
