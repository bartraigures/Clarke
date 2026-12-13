import { elementsFromState, stateAt, vec3, type Vec3 } from './kepler';
import { COMET_REFRESH, cometState } from './comets';
import { withEph } from './ephemeris';
import type { BodyDef } from './sol';

export interface Body {
  def: BodyDef;
  parent: Body | null;
  children: Body[];
  /** GM used for this body's orbit about its parent (parent + own). */
  orbitMu: number;
  /** Radius of the sphere of influence, m. Infinite for the star. */
  soi: number;
  /** Absolute position in the system frame, m (float64). */
  pos: Vec3;
  /** Absolute velocity, m/s. */
  vel: Vec3;
  /** Position and velocity relative to the parent. */
  relPos: Vec3;
  relVel: Vec3;
}

/**
 * Laplace sphere of influence, a (m / M)^(2/5): the region where a body's own
 * gravity, at its real strength, governs a ship's motion. Every body with mass
 * has one. For a few (Phobos, Deimos, Amalthea, Mimas, the smallest asteroids)
 * it lies inside the body or barely clears the surface, so no orbit round them
 * is possible, which is true of the real things; those get none, and a ship
 * can only keep station or loop alongside.
 */
export function sphereOfInfluence(def: BodyDef, parentMu: number): number {
  if (def.frame) return def.frame; // a loose boulder's working frame (sol.ts frame)
  // Something passing through on an unbound orbit (a < 0) is never anyone's home: no sphere of its own.
  if (!(def.elements!.a > 0) || !(def.elements!.e < 1)) return 0;
  const soi = def.elements!.a * Math.pow(def.mu / parentMu, 0.4);
  return soi > 1.5 * def.radius ? soi : 0;
}

/** A star system whose bodies all ride Kepler rails. */
export class System {
  readonly bodies: Body[] = [];
  private readonly byId = new Map<string, Body>();

  constructor(defs: BodyDef[]) {
    this.add(defs);
  }

  /** Add more bodies (another star and what goes round it, say). Defs must list parents before children. */
  add(defs: BodyDef[]): Body[] {
    const made: Body[] = [];
    for (let def of defs) {
      // A body on a theory has its mean elements remade as time goes (update): its own copy of the def, so that is
      // this System's business alone and the def keeps one identity (the caches keyed by it).
      if (def.elements?.eph) def = { ...def };
      const parent = def.parent ? this.byId.get(def.parent) : null;
      if (def.parent && !parent) throw new Error(`${def.id}: parent ${def.parent} not defined yet`);
      const body: Body = {
        def,
        parent: parent ?? null,
        children: [],
        orbitMu: parent ? parent.def.mu + def.mu : 0,
        soi: parent && def.elements ? sphereOfInfluence(def, parent.def.mu) : Infinity,
        pos: vec3(), vel: vec3(), relPos: vec3(), relVel: vec3(),
      };
      parent?.children.push(body);
      this.bodies.push(body);
      this.byId.set(def.id, body);
      made.push(body);
    }
    return made;
  }

  /** Put a body (a carrier, say) on a new orbit round a new parent. */
  reparent(body: Body, parent: Body, elements: NonNullable<BodyDef['elements']>): void {
    const old = body.parent;
    if (old) old.children.splice(old.children.indexOf(body), 1);
    body.def = { ...body.def, parent: parent.def.id, elements };
    this.byId.set(body.def.id, body);
    body.parent = parent;
    parent.children.push(body);
    body.orbitMu = parent.def.mu + body.def.mu;
    body.soi = sphereOfInfluence(body.def, parent.def.mu);
    // Parents are placed before children each step, so she goes to the back of the line.
    this.bodies.splice(this.bodies.indexOf(body), 1);
    this.bodies.push(body);
  }

  /** Take a body out (one with no children, such as a visitor that has been and gone). */
  remove(id: string): void {
    const b = this.byId.get(id);
    if (!b) return;
    if (b.children.length) throw new Error(`${id}: has bodies round it`);
    if (b.parent) b.parent.children.splice(b.parent.children.indexOf(b), 1);
    this.bodies.splice(this.bodies.indexOf(b), 1);
    this.byId.delete(id);
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  get(id: string): Body {
    const b = this.byId.get(id);
    if (!b) throw new Error(`no body ${id}`);
    return b;
  }

  /** Place every body at time t (seconds since J2000). */
  update(t: number): void {
    for (const b of this.bodies) {
      const p = b.parent;
      if (!p || !b.def.elements) continue;
      // A comet follows its true (JPL-integrated) path, unless a ship has pushed it off it (elements0).
      if (b.def.kind === 'comet' && !b.def.elements0 && cometState(b.def.id, t, b.relPos, b.relVel)) {
        // Keep its elements an osculating set near now, for the code that propagates them (ship, autopilot).
        if (Math.abs(t - b.def.elements.epoch) > COMET_REFRESH) {
          b.def = { ...b.def, elements: elementsFromState(b.relPos, b.relVel, b.orbitMu, t) };
          b.soi = sphereOfInfluence(b.def, p.def.mu);
        }
      } else {
        const el = b.def.elements;
        // A body on a theory (ephemeris.ts): keep its mean elements those of near now, for the code that reasons with
        // elements (and its drawn orbit line). Remade on a fixed grid of times, so the same at any warp.
        if (el.eph && Math.abs(t - el.epoch) > el.eph.refresh) {
          const at = Math.round(t / el.eph.refresh) * el.eph.refresh;
          b.def.elements = withEph(el.eph.mean(at, b.orbitMu), el.eph);
          b.soi = sphereOfInfluence(b.def, p.def.mu);
        }
        stateAt(b.def.elements, b.orbitMu, t, b.relPos, b.relVel);
      }
      b.pos.x = p.pos.x + b.relPos.x;
      b.pos.y = p.pos.y + b.relPos.y;
      b.pos.z = p.pos.z + b.relPos.z;
      b.vel.x = p.vel.x + b.relVel.x;
      b.vel.y = p.vel.y + b.relVel.y;
      b.vel.z = p.vel.z + b.relVel.z;
    }
  }
}
