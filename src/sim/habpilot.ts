// The autopilot inside a spinning habitat (Rama): land where she is, or climb
// to the axis and fly out through the north passage. It flies with the same
// controls a pilot has (drive throttle, translation thrusters, attitude hold),
// so anything it does can be done by hand.
//
// Land ("2", or "1"): stay upright (attitude hold inside keeps the nose toward
// the axis), take out any speed through the air across the floor with the
// thrusters, and come down on a profile: the speed wanted falls as the square
// root of the height, to under a metre a second at the floor. The drive holds
// her against the apparent gravity (omega^2 r), the forward thrusters adding
// more when the drive alone is short (a heavily laden ship).
//
// Climb and out ("3"): up toward the axis on the same kind of profile; near
// it, turn the nose to point north along the axis; then run up the axis,
// centring on it, and slow to a crawl through the passage, stopping 500 m
// past its mouth, moving with Rama there.
import { stateAt, vec3, type Vec3 } from './kepler';
import { RAMA_CAP_WALL, RAMA_HALF, RAMA_TOP, inShipAxes, visitorBasis } from './rama';
import { airVelocity, apparentG, axial, floorContact } from './spinhab';
import { NOSE_TIP, type Ship } from './ship';
import { qrotate } from './quat';
import type { Body } from './system';

const TICK = 0.25;
/** How far she may lean the drive into a drift, rad. */
const MAX_LEAN = (15 * Math.PI) / 180, CLIMB_LEAN = (60 * Math.PI) / 180;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;

export type HabPhase = 'land' | 'rise' | 'turn' | 'run' | 'done';

export class HabPilot {
  phase: HabPhase;
  status = '';
  /** Where it ended: landed, crashed, out, or let go. */
  result: 'landed' | 'crashed' | 'out' | null = null;

  constructor(readonly ship: Ship, readonly hab: Body, readonly mode: 'land' | 'climb') {
    this.phase = mode === 'land' ? 'land' : 'rise';
    ship.controls.hold = true;
    ship.aim = null;
    if (mode === 'land') ship.gear = true;
  }

  /** Fly on to time t. True when finished (see result). */
  flyTo(t: number): boolean {
    const ship = this.ship;
    while (ship.t < t && this.phase !== 'done') {
      if (ship.habLanded) {
        // On the floor (or wrecked on it).
        this.result = ship.crashed ? 'crashed' : 'landed';
        this.status = ship.touchdown?.reason ?? (ship.crashed ? 'crashed' : 'landed');
        this.phase = 'done';
        break;
      }
      if (ship.crashed) {
        this.result = 'crashed';
        this.phase = 'done';
        break;
      }
      this.decide();
      ship.advance(Math.min(t, ship.t + TICK));
    }
    if (this.phase === 'done') this.letGo();
    return this.phase === 'done';
  }

  /** Controls back to the pilot: thrusters off, drive as it is, hold on, upright. */
  letGo(): void {
    const c = this.ship.controls;
    c.thrust.x = c.thrust.y = c.thrust.z = 0;
    c.torque.x = c.torque.y = c.torque.z = 0;
    if (this.ship.habLanded || this.ship.crashed) c.main = 0;
    this.ship.aim = null;
  }

  private decide(): void {
    const ship = this.ship, d = this.hab.def;
    const cr = vec3(), cv = vec3();
    stateAt(d.elements!, this.hab.orbitMu, ship.t, cr, cv);
    const p = vec3(ship.r.x - cr.x, ship.r.y - cr.y, ship.r.z - cr.z);
    const v = vec3(ship.v.x - cv.x, ship.v.y - cv.y, ship.v.z - cv.z);
    const a = axial(d, p), up = vec3(-a.out.x, -a.out.y, -a.out.z);
    const air = airVelocity(d, p);
    const rel = vec3(v.x - air.x, v.y - air.y, v.z - air.z);
    const vUp = dot(rel, up);
    const across = vec3(rel.x - vUp * up.x, rel.y - vUp * up.y, rel.z - vUp * up.z);
    const g = apparentG(a.r);
    const { ez } = visitorBasis(d);

    if (this.phase === 'land' || this.phase === 'rise') {
      let vWant: number, lean: number;
      if (this.phase === 'land') {
        const h = floorContact(d, p, v, ship.q, ship.w, ship.gearNow, NOSE_TIP).height;
        vWant = -clamp(Math.sqrt(2 * 0.08 * Math.max(0, h - 1)), 0.8, 12);
        // Lean into a drift high up; the last 40 m upright, for the legs.
        lean = h > 40 ? MAX_LEAN : 0;
        this.status = `Landing: ${h.toFixed(0)} m, down ${(-vUp).toFixed(1)} m/s, across ${Math.hypot(across.x, across.y, across.z).toFixed(1)} m/s`;
      } else {
        const togo = a.r - 500;
        vWant = clamp(Math.sqrt(2 * 0.3 * Math.max(0, togo)), 0, 25);
        lean = CLIMB_LEAN; // near the axis her weight is small: the drive must lean far to steer
        this.status = `Climbing to the axis: ${(a.r / 1e3).toFixed(2)} km from it, up ${vUp.toFixed(1)} m/s`;
        if (a.r < 700 && Math.hypot(rel.x, rel.y, rel.z) < 1.5) this.phase = 'turn';
      }
      // Up: hold her weight and close on the speed wanted. Across: take out speed through the air
      // (Coriolis builds it whenever she climbs or sinks), leaning the drive into it as a pilot would.
      const uUp = Math.max(0, g + 0.8 * (vWant - vUp));
      const lat = vec3(-0.5 * across.x, -0.5 * across.y, -0.5 * across.z);
      const want = vec3(up.x * uUp + lat.x, up.y * uUp + lat.y, up.z * uUp + lat.z);
      const ll = Math.hypot(lat.x, lat.y, lat.z);
      if (lean > 0 && ll > 0.05) {
        // Aim the drive along what is wanted, at most `lean` off upright.
        const ang = Math.min(lean, Math.atan2(ll, Math.max(uUp, 1e-6)));
        const c = Math.cos(ang), sn = Math.sin(ang);
        ship.aim = vec3(up.x * c + (lat.x / ll) * sn, up.y * c + (lat.y / ll) * sn, up.z * c + (lat.z / ll) * sn);
      } else ship.aim = null; // upright
      this.push(want, true);
      return;
    }

    // Near the axis and up it: velocities against its centre (the air there barely moves).
    const inward = clamp(0.1 * a.r, 0, 5);
    let along = 0;
    if (this.phase === 'turn') {
      ship.aim = { ...ez };
      const nose = qrotate(ship.q, vec3(1, 0, 0), vec3());
      this.status = 'Near the axis: turning to point up it, north';
      if (dot(nose, ez) > Math.cos((4 * Math.PI) / 180)) this.phase = 'run';
    } else {
      ship.aim = { ...ez };
      const goal = RAMA_TOP + 500, togo = goal - a.z;
      along = clamp(Math.sqrt(2 * 0.15 * Math.max(0, togo)), 0, 40);
      // Through the cap and the flange's 140 m hole only on the axis, and slowly.
      if (a.z > RAMA_HALF - RAMA_CAP_WALL - 1500) along = Math.min(along, a.r < 15 ? 4 : 1);
      this.status = `Up the axis to the passage: ${(togo / 1e3).toFixed(2)} km, ${dot(v, ez).toFixed(1)} m/s, ${a.r.toFixed(0)} m off the axis`;
      if (!ship.habitat && togo < 60 && Math.hypot(v.x, v.y, v.z) < 0.5) {
        this.phase = 'done';
        this.result = 'out';
        this.status = 'Out through the passage, holding over it';
        return;
      }
    }
    const vWant = vec3(ez.x * along + up.x * inward, ez.y * along + up.y * inward, ez.z * along + up.z * inward);
    this.push(vec3(0.5 * (vWant.x - v.x), 0.5 * (vWant.y - v.y), 0.5 * (vWant.z - v.z)), this.phase === 'run');
  }

  /**
   * Make an acceleration (system axes, m/s^2): along the nose by the drive (beyond what the forward
   * thrusters give) or the thrusters, across it by the thrusters.
   */
  private push(acc: Vec3, drive: boolean): void {
    const ship = this.ship, c = ship.controls, rcs = ship.rcsAccel;
    const s = inShipAxes(ship.q, acc);
    let x = s.x;
    c.main = 0;
    if (drive && x > 0) {
      // Drive first, the forward thrusters for what it cannot give.
      c.main = clamp(x / ship.accelNow, 0, 1);
      x -= c.main * ship.accelNow;
    }
    const tx = clamp(x / rcs, -1, 1), ty = clamp(s.y / rcs, -1, 1), tz = clamp(s.z / rcs, -1, 1);
    // The thrusters' total is capped at full: keep the sideways parts, trim the fore-and-aft.
    const side = Math.hypot(ty, tz);
    const k = side > 1 ? 1 / side : 1;
    c.thrust.y = ty * k;
    c.thrust.z = tz * k;
    c.thrust.x = side >= 1 ? 0 : clamp(tx, -Math.sqrt(1 - side * side), Math.sqrt(1 - side * side));
    c.fine = false;
  }
}
