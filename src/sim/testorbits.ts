// Test helpers: ships on chosen orbits, and the orbit autopilot flown leg by leg (overfly tests).
import { elementsFromState, vec3, type Vec3 } from './kepler';
import { planLeg, type Arrival } from './autopilot';
import { Ship } from './ship';
import type { Body } from './system';
import { bodyFrame } from './surface';

const D = Math.PI / 180;
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const unit = (a: Vec3) => { const m = Math.hypot(a.x, a.y, a.z); return vec3(a.x / m, a.y / m, a.z / m); };

/** A ship on a round orbit `height` up, inclined `incl` deg over the body's equator, its ascending node `node` deg round from an arbitrary fixed line, `phase` deg past it. */
export function shipAround(body: Body, height: number, incl: number, node: number, phase: number, t: number): Ship {
  const z = bodyFrame(body, t).z;
  const x0 = unit(cross(z, Math.abs(z.z) < 0.9 ? vec3(0, 0, 1) : vec3(1, 0, 0)));
  const y0 = cross(z, x0);
  const n = vec3(x0.x * Math.cos(node * D) + y0.x * Math.sin(node * D), x0.y * Math.cos(node * D) + y0.y * Math.sin(node * D), x0.z * Math.cos(node * D) + y0.z * Math.sin(node * D));
  const m = cross(z, n); // in the equator, 90 deg on from the node
  const w = vec3(m.x * Math.cos(incl * D) + z.x * Math.sin(incl * D), m.y * Math.cos(incl * D) + z.y * Math.sin(incl * D), m.z * Math.cos(incl * D) + z.z * Math.sin(incl * D));
  const ro = body.def.radius + height, vc = Math.sqrt(body.def.mu / ro);
  const c = Math.cos(phase * D), s = Math.sin(phase * D);
  const r = vec3((n.x * c + w.x * s) * ro, (n.y * c + w.y * s) * ro, (n.z * c + w.z * s) * ro);
  const v = vec3((-n.x * s + w.x * c) * vc, (-n.y * s + w.y * c) * vc, (-n.z * s + w.z * c) * vc);
  return new Ship(body, elementsFromState(r, v, body.def.mu, t), t);
}

/** Fly the autopilot's legs to `target` with `arrival` until it says arrived (or fails): legs, delta-v and messages. */
export function flyAuto(ship: Ship, target: Body, arrival: Arrival, maxLegs = 12) {
  const dv0 = ship.dvSpent, log: string[] = [];
  let plan = planLeg(ship, target, 'now', arrival);
  log.push(plan.message);
  for (let k = 0; k < maxLegs && plan.status === 'planned'; k++) {
    ship.nodes = plan.nodes;
    ship.armed = true;
    while ((ship.nodes.length || ship.burn) && !ship.crashed) ship.advance(ship.t + (ship.burn ? 2 : 60));
    plan = planLeg(ship, target, 'now', arrival);
    log.push(plan.message);
  }
  return { status: plan.status, dv: ship.dvSpent - dv0, log: log.join(' | ') };
}

