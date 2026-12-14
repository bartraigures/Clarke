// Meeting a ship in a station's roads (docs/npcs.md): the hop over to her
// and keeping beside her at her mooring. Pure but for flying the given Ship;
// main.ts calls `tick` once a frame, before Ship.advance to the frame's time.
//
//  - The hop: burns fixed in direction (sim/nearhop.ts planHop), flown by
//    Ship.advance like any planned burn, exactly whatever the warp (it stops
//    at each burn's ignition within a frame).
//  - Holding: her mooring point moves with the station, not on an orbit of its
//    own, so each frame she is put on the orbit through the hold point at the
//    time the frame ends (Ship.holdStation on nearhop.ts pointBody): at the end
//    of every frame she is exactly there, at any warp. This stands for the
//    thruster work of keeping station a few hundred metres off her.
//  - It ends, with a reason, when the ship sails or is called in to a port,
//    when the hop's burns are cleared before it is done, or when she is
//    flown otherwise (main.ts: hand control, another course, docking).
import { vec3 } from './kepler';
import type { Ship } from './ship';
import type { Harbours } from './harbour';
import type { NpcShip, Traffic } from './traffic';
import type { Port } from './legestimate';
import { inPort, inPortLong, inRoads, mooredSpell } from './inport';
import { mooredPoint, NPC_STANDOFF, type NpcGoal } from './npcmeet';
import { planHop, pointBody, type Hop, type Obstacle } from './nearhop';

export interface MeetTick {
  /** Over: the meeting has ended (`why` says why), or carries on. */
  end: boolean;
  why?: string;
  /** The status line while it carries on. */
  status?: string;
}

export class RoadsMeet {
  stage: 'hop' | 'hold' = 'hop';
  constructor(readonly npc: NpcShip, readonly port: Port, readonly hop: Hop) {}

  /** Plan the hop from her state now; null if no clear way to the NPC is found. */
  static plan(flown: Ship, g: NpcGoal & { kind: 'moored' }, t: number, obstacles: readonly Obstacle[] = [], why?: string[]): RoadsMeet | null {
    const hop = planHop({
      obstacles, why,
      P: flown.parent, r0: vec3(flown.r.x, flown.r.y, flown.r.z), v0: vec3(flown.v.x, flown.v.y, flown.v.z), t0: t, accel: flown.accelNow,
      station: g.port.body, goal: (tt) => { const p = mooredPoint(g, tt); return { r: p.r, v: p.v }; }, by: g.spell.t1 - 300,
    });
    return hop ? new RoadsMeet(g.ship, g.port, hop) : null;
  }

  /** Give her the hop's burns, armed. */
  start(flown: Ship): void {
    flown.nodes = this.hop.nodes.slice();
    flown.armed = true;
  }

  /**
   * Once a frame, before flown.advance(t): `t` is the time the frame ends.
   * `fmt` formats a duration, s; `name` is how she is called.
   */
  tick(traffic: Traffic, hb: Harbours | null, flown: Ship, t: number, name: string, fmt: (s: number) => string): MeetTick {
    if (this.stage === 'hop') {
      if (flown.burn || flown.nodes.length) {
        const next = flown.burn ? 0 : flown.burnStart() - t;
        return { end: false, status: `Over to ${name}: ${flown.burn ? 'burning' : `next burn in ${fmt(Math.max(0, next))}`}, there in ${fmt(Math.max(0, this.hop.t2 - t))}` };
      }
      if (flown.t < this.hop.t2 - 120) return { end: true, why: `The burns over to ${name} were cleared before she got there: no longer going to her` };
      this.stage = 'hold';
    }
    // Still at her mooring (or on her way out to it: kept beside where she will lie)?
    const ip = inPort(traffic, hb, this.npc, t);
    const spell = ip && inRoads(ip) ? mooredSpell(ip, t) : null;
    if (!ip || !spell) {
      return { end: true, why: `${name} is moving: ${ip ? inPortLong(ip, t, fmt) : 'under way'}. Holding beside her ends` };
    }
    const g: NpcGoal & { kind: 'moored' } = { kind: 'moored', ship: this.npc, port: ip.port, sails: ip.sails, to: ip.to, at: ip, spell };
    const p = mooredPoint(g, t);
    // On the orbit through the hold point at t: Ship.advance(t) ends there.
    flown.holdStation(pointBody(flown.parent, p.r, p.v, t), 0);
    return { end: false, status: `Holding ${NPC_STANDOFF} m off ${name}, ${inPortLong(ip, t, fmt)}` };
  }
}
