// Taking one of your own ships back in tow (owner, 2026-12-14): a prize let go
// of, or any ship of yours whose port or drive is wrecked, lies adrift and
// cannot be moved by docking port to port (her port will not latch) or by
// sailing (her drive gives nothing). The boarding clamp takes her as it takes
// a ship that has struck: the clamp's autopilot (sim/clamppilot.ts) brings it
// onto her port if it is sound, else onto her hull nearest the clamp, under
// the clamp's rule (sim/boarding.ts judgeClampOn); on the latch she rides
// your bow in tow exactly as after a capture (sim/fleet.ts attachTow), so `g`
// at a station hands her over and the prize court sells her. No boarding: she
// is yours already. Her damage, cargo, marks and prize record stay as they are.
// Pure, DOM-free; main.ts wires it to the Clamp on control and window.space.board.
import { vec3, type Vec3 } from './kepler';
import { qmul, qrotate, type Quat } from './quat';
import type { Fleet, FleetShip } from './fleet';

/** A port at or above this share latches (docking port to port; the clamp goes onto it). Below: wrecked. */
export const PORT_SOUND = 0.4;

/** How far off the Clamp on autopilot takes a ship (as for an NPC), m. */
export const CLAMP_REACH = 5000;

/** The figures of one of your ships that the clamp's rules look at. */
export interface OwnClampShip {
  name: string;
  prize?: unknown | null;
  carriedBy: string | null;
  tow?: unknown | null;
  sail?: unknown | null;
  ship: {
    docked: unknown; landed: unknown; crashed: unknown; habitat?: unknown;
    parent: unknown; parts: { port: number; drive: number }; accelNow: number;
  };
}

/** Her port latches. */
export const portWorks = (fs: OwnClampShip): boolean => fs.ship.parts.port >= PORT_SOUND;
/** Her drive gives thrust (damage.ts driveFactor and her heat: sim/ship.ts accel). */
export const driveWorks = (fs: OwnClampShip): boolean => fs.ship.accelNow > 0;

/** She needs the clamp to be moved: a prize, or a ship whose port or drive is wrecked. */
export const wantsClamp = (fs: OwnClampShip): boolean => !!fs.prize || !portWorks(fs) || !driveWorks(fs);

/**
 * Why the clamp cannot take this ship of yours now, or null. `flown` is the ship you fly; `parent` the body she
 * flies round. Whether a clamp is fitted and free is the caller's (the same refusals as for an NPC).
 */
export function ownClampRefusal(fs: OwnClampShip, flown: OwnClampShip, parent: unknown): string | null {
  if (fs === flown) return 'That is the ship you fly';
  if (fs.carriedBy) return `${fs.name} rides a cradle: launch her first`;
  if (fs.tow) return `${fs.name} is in tow or docked already`;
  if (fs.sail) return `${fs.name} is sailing under her prize crew`;
  const s = fs.ship;
  if (s.docked) return `${fs.name} is docked at a station`;
  if (s.landed) return `${fs.name} is on the ground`;
  if (s.crashed) return `${fs.name} is a wreck on the ground`;
  if (s.habitat) return `${fs.name} is inside a habitat`;
  if (s.parent !== parent) return `${fs.name} is not near: she flies round another body`;
  if (!wantsClamp(fs)) return `${fs.name}'s port and drive both work: dock with her port to port (g), or fly her`;
  return null;
}

/** Your ships the clamp could take now within `reach` m, nearest first (`range` gives her distance from you). */
export function ownClampCandidates<T extends OwnClampShip & { id: string }>(ships: readonly T[], flown: T, parent: unknown, range: (fs: T) => number, reach = CLAMP_REACH): { fs: T; range: number }[] {
  const out: { fs: T; range: number }[] = [];
  for (const fs of ships) {
    if (ownClampRefusal(fs, flown, parent)) continue;
    const d = range(fs);
    if (d <= reach) out.push({ fs, range: d });
  }
  return out.sort((a, b) => a.range - b.range);
}

/** The tow's figures for her latched as she lies: her centre and attitude in the tower's axes, and her centre off its axis. */
export function towFromPose(myR: Vec3, myQ: Quat, herR: Vec3, herQ: Quat): { pos: Vec3; q: Quat; lateral: number } {
  const inv: Quat = [-myQ[0], -myQ[1], -myQ[2], myQ[3]];
  const pos = qrotate(inv, vec3(herR.x - myR.x, herR.y - myR.y, herR.z - myR.z), vec3());
  return { pos, q: qmul(inv, herQ), lateral: Math.hypot(pos.y, pos.z) };
}

/** Latched onto her: she rides the flown ship in tow, as after a capture (not docked port to port). */
export function latchOwn(fleet: Fleet, fs: FleetShip, herR: Vec3, herQ: Quat): string {
  const host = fleet.current, t = towFromPose(host.ship.r, host.ship.q, herR, herQ);
  fleet.attachTow(fs, host, t.pos, t.q, t.lateral);
  return `${fs.name} back on your clamp: in tow${fs.prize ? '. Take her to a station\'s prize court (g within 5 km and 5 m/s hands her over)' : ' (g at a station within 5 km and 5 m/s hands her over)'}`;
}

/**
 * What letting go of a ship in tow tells the player: how she can be moved again. Clamp on always (a clamp is
 * fitted: she was on it); port to port only if her port works; a prize crew only if her drive works.
 */
export function letGoText(fs: OwnClampShip): string {
  const ways = ['Clamp on again to take her back in tow'];
  if (portWorks(fs)) ways.push('dock port to port with g');
  if (driveWorks(fs)) ways.push(fs.prize ? 'send a prize crew to sail her' : 'switch to her and fly her (6: fleet)');
  const list = ways.length > 1 ? `${ways.slice(0, -1).join(', ')}, or ${ways[ways.length - 1]}` : ways[0];
  return `Let go of ${fs.name}: she drifts on her own orbit (${list}${driveWorks(fs) ? '' : '; her drive gives nothing'})`;
}
