// The gig as a ship of the fleet (docs/wings.md W4): main.ts's side of
// winged flight. While the flown ship is a gig, this owns her: parked she
// is an ordinary landed ship (ship.landed: the yard, services, the fleet and
// saves all see her as any landed ship); as soon as her fans are asked for
// anything (throttle, hover, lift) a sim/wingflight.ts craft takes her over
// from where she stands, and the cockpit Ship is only a mirror of it (place,
// velocity, attitude) until she is stopped and parked again, when she goes
// back to ship.landed. The rocket code (fly, ship.advance) never moves her.
//
// Keys (ui/controlsdata.ts group 'wing'): W S elevator, A D rudder and
// nose wheel, Q E roll, = - throttle (Shift: fine), Z full, X cut, H N
// nacelles forward / up, I K pitch trim, J L slats, Y gear, G brakes,
// T holds, 2 hover (at speed: slow to a hover over a point ahead, the
// transition, wingflight.ts startTransit) / land vertically, U lift off
// vertically, C chase camera. Hovering: W S A D slide the hover point, I K
// up and down. With the nacelles up and the fans lifting, the stick asks
// attitude rates and she holds what it leaves (wingflight.ts FAN_AUG).
//
// Not here: autopilot routes and approaches (W5). Her caloric is counted
// (shown in the HUD and station services) but not billed: at the market's
// few hundred credits a tonne, a year at full power is under a credit.
import type * as THREE from 'three/webgpu';
import { vec3, type Vec3 } from './sim/kepler';
import { qmul, qrotate, type Quat } from './sim/quat';
import type { Body } from './sim/system';
import type { Ship } from './sim/ship';
import { airOf } from './sim/aero';
import { baseOf, deckOf } from './sim/aerostat';
import { inertialToFixed, latLon, pointFrame, offsetLatLon, rangeBearing, type Ground, type Landed } from './sim/surface';
import { WING_CLASSES, fullFlap, stallSpeed, type WingClass } from './sim/wing';
import './sim/airbreather';
import type { Footing, SurfaceHere } from './sim/groundroll';
import {
  advanceWing, handsOn, parkWing, snapWing, startTransit, transitLeft, unsnapWing, wingCtx, wingPlace, wingReadout, wingWarpRate,
  type WingCraft, type WingCtx, type WingReadout, type WingSnap,
} from './sim/wingflight';
import { elevonAngles, poseGig } from './render/ships/gig';

const D = Math.PI / 180;
const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

/** What the ground is like under a point, for her wheels (main.ts: strips, aprons and decks paved; elsewhere the world's own ground). */
export type FootingAt = (surf: Body, lat: number, lon: number) => { footing: Footing; smooth: boolean; refuse?: string | null };

export interface GigDeps {
  /** The cockpit (main.ts's `ship`: the flown ship, whatever her class). */
  ship: Ship;
  /** The flown ship's winged class, or null if she is not a winged craft. */
  wings: () => WingClass | null;
  now: () => number;
  /** The ground of a body in its surface frame (main.ts groundFor of the deck view or the world). */
  ground: (surf: Body) => Ground | null;
  footing: FootingAt;
  /** Cargo aboard, kg (her mass grows by it). */
  loadKg: () => number;
  say: (text: string, ms?: number) => void;
}

/** What the HUD and the hooks show of her. */
export interface GigState {
  parked: boolean;
  flying: boolean;
  readout: WingReadout | null;
  hold: { km: number; ms: number; heading: number } | null;
  hover: { east: number; north: number; up: number } | null;
  /** Slowing to a hover (key 2 at speed): metres to the point she will stop over. */
  transit: { dist: number } | null;
  /** The fans' attitude hold is flying her (hands on, nacelles up, fans lifting). */
  aug: boolean;
  /** Caloric burned this flight, g. */
  caloricG: number;
  brake: number;
  trim: number;
  chase: boolean;
  touch: WingCraft['touch'];
  warpCap: number;
}

const FLY_KEYS = new Set(['w', 's', 'a', 'd', 'q', 'e']);
/** Below this speed over the ground (m/s), 2 hovers her where she is; above it she slows to a hover over a point ahead first. */
const HOVER_HERE = 15;

/** The wreck's words for ship.wreckedOn (sim/aero.ts isAirWreck: "crashed: ..."), from the craft's reason ("her nose struck the ground at ..."). */
export const wreckText = (why: string) => `crashed: ${why || 'lost'}`;

export function createGig(d: GigDeps) {
  let c: WingCraft | null = null;
  let ctx: WingCtx | null = null;
  /** The surface body she flies over (the world, or a float's deck view). */
  let surf: Body | null = null;
  /** Her hull when the craft took over (touchdowns and scrapes come off it). */
  let hull0 = 1;
  /** Pitch trim (elevator, -1..1), kept while she is flown. */
  let trim = 0;
  /** The elevator, ailerons and rudder last asked by the keys (null: the keys have not touched them since a hold). */
  let keyCmd: { elev: number; ail: number; rud: number } | null = null;
  let chase = true;
  /** Shown state: gear 0 up .. 1 down, fan rotor angle. */
  const shown = { gear: 1, spin: 0, wall: 0 };
  let lastTouch: WingCraft['touch'] = null;
  /** The take-off helper (space.wings.takeoff): she rotates at twice her stall, holds 10 deg, raises her gear and levels off 300 m up. */
  let assist: 'takeoff' | null = null;
  /** A vertical lift-off waiting for the nacelles to swing up (brakes on, fans idling), then to this height, m. */
  let liftTo: number | null = null;
  /** Landing on the fans asked for: she comes down once stopped over the hover point. */
  let landing = false;
  /** Caloric burned on flights finished since the game started, kg (not saved; the craft's own count adds the flight under way). */
  let burned = 0;

  const ship = d.ship;
  const flown = () => d.wings();

  /** The ground under a point, as wingflight.ts asks for it. */
  const groundFn = (b: Body): WingCtx['ground'] => {
    const g = d.ground(b);
    if (!g) return undefined;
    return (r, t) => {
      const ll = latLon(inertialToFixed(b, t, r).r);
      return g(ll.lat, ll.lon, Math.hypot(r.x, r.y, r.z));
    };
  };
  const surfaceFn = (b: Body): ((r: Vec3, t: number) => SurfaceHere) => {
    const g = d.ground(b);
    // The footing changes slowly: kept for a cell of about 10 m (a few lookups a second, at any warp).
    let key = '', last: { footing: Footing; smooth: boolean; refuse?: string | null } = { footing: 'rock', smooth: false };
    return (r, t) => {
      const ll = latLon(inertialToFixed(b, t, r).r);
      const radius = g ? g(ll.lat, ll.lon, Math.hypot(r.x, r.y, r.z)) : b.def.radius;
      const k = `${Math.round(ll.lat * 1e4)},${Math.round(ll.lon * 1e4)}`;
      if (k !== key) { key = k; last = d.footing(b, ll.lat, ll.lon); }
      return { radius, footing: last.footing, smooth: last.smooth, refuse: last.refuse ?? null };
    };
  };

  /** Her heading (rad) from a landed attitude (local axes: x east, y north, z up). */
  const headingOfLanded = (q: Quat) => {
    const x = qrotate(q, vec3(1, 0, 0), vec3());
    return Math.atan2(x.x, x.y);
  };

  /** Take her over from where she is parked (ship.landed). Null if she cannot be (not a gig, not parked, no air). */
  function wake(): string | null {
    const cls = flown();
    if (!cls) return 'Not a winged craft';
    if (c) return null;
    const L = ship.landed;
    if (ship.crashed) return 'She is wrecked';
    if (!L) return 'She is not on the ground';
    const b = ship.surf, air = airOf(baseOf(b).def);
    if (!air) return `${b.def.name}: no air`;
    const t = d.now();
    ctx = wingCtx(b, air, t, groundFn(b), surfaceFn(b));
    c = parkWing(ctx, t, { lat: L.lat, lon: L.lon, heading: headingOfLanded(L.q), mass: cls.mass + d.loadKg(), cls });
    // The nacelles where she was parked with them (up after a vertical landing).
    c.ctl.tilt = c.cmd.tilt = Math.max(0, Math.min(cls.engine.tiltMax, L.tilt ?? 0));
    surf = b;
    hull0 = ship.hull;
    c.brake = 0;
    lastTouch = null;
    shown.gear = 1;
    ship.landed = null;
    ship.free = true;
    sync();
    return null;
  }

  /** The cockpit Ship follows the craft. */
  function sync(): void {
    if (!c) return;
    const t = d.now();
    wingPlace(c, t, ship.r);
    ship.v.x = c.v.x; ship.v.y = c.v.y; ship.v.z = c.v.z;
    ship.q = [...c.q] as Quat;
    ship.t = t;
    if (c.damage > 0) ship.hull = Math.max(0.01, hull0 * (1 - c.damage));
  }

  /** Back to ship.landed where she stopped (or lies wrecked). */
  function settle(): void {
    if (!c || !ctx || !surf) return;
    const t = c.t;
    const ll = latLon(inertialToFixed(surf, t, c.r).r);
    const rm = Math.hypot(c.r.x, c.r.y, c.r.z);
    const g = ctx.ground ? ctx.ground(c.r, t) : surf.def.radius;
    const fr = pointFrame(surf, ll.lat, ll.lon, g, t);
    const deck = deckOf(surf);
    const L: Landed = { body: baseOf(surf).def.id, lat: ll.lat, lon: ll.lon, groundRadius: g, height: Math.max(0.3, rm - g), q: qmul(conj(fr.q), c.q), tilt: c.ctl.tilt, ...(deck ? { deck: deck.def.id } : {}) };
    const crashed = c.status === 'crashed', why = c.why;
    burned += c.caloric;
    if (c.damage > 0) ship.hull = Math.max(0.01, hull0 * (1 - c.damage));
    c = null; ctx = null; surf = null; keyCmd = null; assist = null; liftTo = null; landing = false;
    ship.t = d.now();
    ship.land(L);
    if (crashed) ship.wreck(wreckText(why));
  }

  /** Each frame: fly her on, and mirror her in the cockpit. */
  function tick(): void {
    if (!c || !ctx) return;
    if (!flown()) { settle(); return; } // switched away (only while parked: see leaveRefusal)
    applyKeys();
    if (assist) takeoffAssist();
    if (liftTo !== null && c.ctl.tilt >= c.cls.engine.tiltMax - 6 * D) { const h = liftTo; liftTo = null; hoverTo(0, 0, h); }
    if (landing && c.hover) {
      const off = hoverOffset(), r = wingReadout(ctx, c);
      if (r.groundSpeed < 1.5 && off < 3) c.hover.to.z = 0;
      else c.hover.to.z = Math.max(c.hover.to.z, Math.min(5, Math.max(0, r.clear)));
    } else if (!c.hover && !c.transit) landing = false;
    advanceWing(ctx, c, d.now(), 8000);
    if (c.touch && c.touch !== lastTouch) {
      lastTouch = c.touch;
      const tk = c.touch;
      d.say(tk.kind === 'gentle' ? `Touchdown: ${tk.sink.toFixed(1)} m/s down` : tk.kind === 'hard' ? `HARD: ${tk.reason}, hull ${Math.round(hull0 * (1 - c.damage) * 100)}%` : `CRASH: ${tk.reason}`, 7000);
    }
    if (c.status === 'flying') return sync();
    if (c.status === 'crashed') d.say(`LOST: ${c.why}`, 10000);
    else d.say(c.why === 'parked' ? 'Parked: brakes on' : `Down: ${c.why}`, 5000);
    settle();
  }

  /** The held flying keys into her controls (only when they change, so the holds are left alone). */
  const held = new Set<string>();
  function applyKeys(): void {
    if (!c) return;
    const on = (k: string) => (held.has(k) ? 1 : 0);
    const fine = held.has('shift') ? 0.35 : 1;
    const any = [...FLY_KEYS].some((k) => held.has(k));
    if (c.hover) return; // hovering: the keys move the hover point (key below)
    if (!any && !keyCmd) return;
    const want = { elev: Math.max(-1, Math.min(1, trim + (on('s') - on('w')) * fine)), ail: (on('e') - on('q')) * fine, rud: (on('d') - on('a')) * fine };
    if (keyCmd && want.elev === keyCmd.elev && want.ail === keyCmd.ail && want.rud === keyCmd.rud) return;
    keyCmd = want;
    // The stick alone, for the fans' attitude hold (rates while the fans carry her).
    c.stick = { pitch: (on('s') - on('w')) * fine, roll: (on('e') - on('q')) * fine, yaw: (on('d') - on('a')) * fine };
    handsOn(c, want);
  }

  /** The take-off helper's hands: on the wheels, rotate past twice the stall; off them, the holds climb her to 300 m over the ground; gear and slats up on the way. */
  function takeoffAssist(): void {
    if (!c || !ctx) return;
    const cls = c.cls, r = wingReadout(ctx, c);
    const vs = stallSpeed(cls, c.ctl.flap, c.last.rho || 1, c.mass * gHere());
    if (r.wow > 0 && !c.hold) {
      c.cmd.elev = r.groundSpeed > 2 * vs ? Math.max(-1, Math.min(1, trim + 0.08 * (10 - r.pitch) + 1.0 * c.w.y)) : trim;
      return;
    }
    const ground = r.h - r.clear, top = ground + 300;
    if (!c.hold && r.clear > 10) {
      c.hold = { alt: top, speed: Math.max(r.V, 1.6 * vs), heading: r.heading * D };
      keyCmd = null;
    }
    if (r.clear > 60) c.gearDown = false;
    if (c.hold && r.clear > 150 && c.cmd.flap > 0) {
      c.cmd.flap = 0;
      const clean = stallSpeed(cls, 0, c.last.rho || 1, c.mass * gHere());
      c.hold.speed = Math.max(c.hold.speed, 1.6 * clean);
    }
    if (c.hold && r.clear > 250) {
      assist = null;
      d.say(`Climbed away: holding ${Math.round(c.hold.alt - ground)} m over the ground, ${Math.round(c.hold.speed)} m/s, ${Math.round(r.heading)}° (t: holds off)`, 6000);
    }
  }

  /** Start the take-off helper (from parked, or rolling). */
  function takeoff(): string {
    const cls = flown();
    if (!cls) return 'Not a winged craft';
    if (!c) { const no = wake(); if (no) return no; }
    if (c!.wow === 0) return 'Already in the air';
    handsOn(c!, { throttle: 1, flap: fullFlap(cls), tilt: 0, elev: trim, ail: 0, rud: 0 });
    c!.brake = 0;
    keyCmd = null;
    assist = 'takeoff';
    return 'Rolling: full power, full slats, brakes off; she rotates at twice her stall speed, climbs at 10° and levels off 300 m up';
  }

  /** Hover to a point east, north (m from the point under her now) and `up` m over the ground there. */
  function hoverTo(east: number, north: number, up: number): void {
    if (!c || !ctx || !surf) return;
    const ll = latLon(inertialToFixed(surf, c.t, c.r).r);
    const g = ctx.ground ? ctx.ground(c.r, c.t) : surf.def.radius;
    c.hold = null;
    keyCmd = null;
    c.hover = { aim: { lat: ll.lat, lon: ll.lon, groundRadius: g }, to: vec3(east, north, up), tol: 1 };
  }

  /** How far (m, across the ground) she is from the point she hovers over. */
  function hoverOffset(): number {
    if (!c?.hover || !surf) return Infinity;
    const a = c.hover.aim, ll = latLon(inertialToFixed(surf, c.t, c.r).r);
    const p = offsetLatLon(a.lat, a.lon, c.hover.to.x, c.hover.to.y, a.groundRadius);
    return rangeBearing(p.lat, p.lon, ll.lat, ll.lon, a.groundRadius).range;
  }

  /** Move the hover point by (east, north, up) m. */
  function nudgeHover(de: number, dn: number, du: number): void {
    if (!c?.hover) return;
    const h = c.hover.to;
    h.x += de; h.y += dn; h.z = Math.max(0, h.z + du);
  }

  /** Gravity where she is, m/s^2. */
  const gHere = () => (c && ctx ? ctx.mu / (c.r.x * c.r.x + c.r.y * c.r.y + c.r.z * c.r.z) : 9.81);

  /** The craft's readout now. */
  const readout = (): WingReadout | null => (c && ctx ? wingReadout(ctx, c) : null);

  /** A key, while the flown ship is a gig: true if it was hers (the ship's own handling is skipped). */
  function key(k: string, shift: boolean): boolean {
    const cls = flown();
    if (!cls) return false;
    if (ship.crashed) return false;
    const parked = !c;
    const step = shift ? 0.02 : 0.1;
    if (k !== 'c' && k !== 'shift') assist = null; // hands on: the take-off helper lets go
    if (k !== 'c' && k !== 'shift' && k !== '2' && !FLY_KEYS.has(k) && k !== 'i' && k !== 'k') landing = false;
    if (FLY_KEYS.has(k) || k === 'shift') {
      held.add(k);
      if (c?.hover && k !== 'shift') {
        // Hovering: slide the point she hovers over, 10 m a press (Shift: 2), along her heading.
        const r = readout()!, hd = r.heading * D, s = shift ? 2 : 10;
        const fwd = k === 'w' ? s : k === 's' ? -s : 0, right = k === 'd' ? s : k === 'a' ? -s : 0;
        nudgeHover(fwd * Math.sin(hd) + right * Math.cos(hd), fwd * Math.cos(hd) - right * Math.sin(hd), 0);
      }
      return true;
    }
    if (k === '=' || k === '+' || k === '-' || k === '_' || k === 'z' || k === 'x') {
      if (parked) { const no = wake(); if (no) return d.say(no), true; }
      const now = c!.cmd.throttle;
      const thr = k === 'z' ? 1 : k === 'x' ? 0 : Math.max(0, Math.min(1, Math.round((now + (k === '-' || k === '_' ? -step : step)) * 100) / 100));
      handsOn(c!, { throttle: thr });
      keyCmd = null;
      return true;
    }
    if (k === 'h' || k === 'n') {
      if (parked) { const no = wake(); if (no) return d.say(no), true; }
      const dt = (shift ? 5 : 15) * D * (k === 'n' ? 1 : -1);
      const tilt = Math.max(0, Math.min(cls.engine.tiltMax, c!.cmd.tilt + dt));
      const thr = c!.hover ? c!.ctl.throttle : c!.cmd.throttle;
      handsOn(c!, { tilt, throttle: thr });
      keyCmd = null;
      d.say(`Nacelles ${Math.round(tilt / D)}° (${tilt < 5 * D ? 'forward' : tilt > 80 * D ? 'up: lift fans' : 'tilted'})`, 2500);
      return true;
    }
    if (k === 'i' || k === 'k') {
      if (c?.hover) { nudgeHover(0, 0, (k === 'i' ? 1 : -1) * (shift ? 1 : 5)); return true; }
      trim = Math.max(-0.5, Math.min(0.5, Math.round((trim + (k === 'i' ? 1 : -1) * (shift ? 0.01 : 0.03)) * 100) / 100));
      if (c && !c.hold) { const e = keyCmd?.elev ?? c.cmd.elev; handsOn(c, { elev: Math.max(-1, Math.min(1, e + (k === 'i' ? 1 : -1) * (shift ? 0.01 : 0.03))) }); keyCmd = null; }
      d.say(`Pitch trim ${trim >= 0 ? '+' : ''}${trim.toFixed(2)} (nose ${trim >= 0 ? 'up' : 'down'})`, 2000);
      return true;
    }
    if (k === 'j' || k === 'l') {
      const max = cls.flaps.deg.length - 1;
      if (parked) { const no = wake(); if (no) return d.say(no), true; }
      const f = Math.max(0, Math.min(max, Math.round(c!.cmd.flap) + (k === 'l' ? 1 : -1)));
      c!.cmd.flap = f;
      d.say(`Slats ${f}/${max} (${cls.flaps.deg[f]}°)`, 2500);
      return true;
    }
    if (k === 'y') {
      if (parked) return d.say('Standing on her wheels: the gear stays down'), true;
      if (c!.wow > 0 && c!.gearDown) return d.say('Weight on the wheels: the gear stays down'), true;
      c!.gearDown = !c!.gearDown;
      d.say(c!.gearDown ? 'Gear: down' : 'Gear: up', 2500);
      return true;
    }
    if (k === 'g') {
      if (parked) return d.say('Parked: brakes on'), true;
      c!.brake = c!.brake > 0 ? 0 : 1;
      d.say(c!.brake ? 'Brakes: on' : 'Brakes: off', 2500);
      return true;
    }
    if (k === 't') {
      if (!c || c.wow > 0) return d.say('Holds: in the air only'), true;
      if (c.hold) { c.hold = null; keyCmd = null; c.cmd.elev = trim; return d.say('Holds off: hands on', 3000), true; }
      const r = readout()!, vs = stallSpeed(cls, c.ctl.flap, c.last.rho || 1, c.mass * gHere()) || 0;
      if (r.V < 1.15 * vs || c.ctl.tilt > 30 * D) return d.say('Too slow for the holds (or the nacelles tilted up): fly faster first'), true;
      c.hover = null;
      c.transit = null;
      c.hold = { alt: r.h, speed: r.V, heading: r.heading * D };
      c.cmd.tilt = 0;
      d.say(`Holding ${(r.h / 1e3).toFixed(2)} km, ${Math.round(r.V)} m/s, ${Math.round(r.heading)}° (t: off; any stick key takes her back)`, 5000);
      return true;
    }
    if (k === '2' || k === 'u') {
      if (parked) {
        if (k === '2') return d.say('Parked: u lifts her off on her fans'), true;
        const no = wake();
        if (no) return d.say(no), true;
        // Nacelles up first, on the brakes with the fans idling; then up on the lift fans.
        handsOn(c!, { tilt: cls.engine.tiltMax, throttle: 0.06 });
        c!.brake = 1;
        liftTo = 30;
        return d.say('Nacelles swinging up; then she lifts on her fans to 30 m (2: land again; H: nacelles forward to fly away)', 6000), true;
      }
      if (k === 'u') return d.say('Already off the ground'), true;
      const r = readout()!;
      if (c!.hover || c!.transit) {
        if (!landing) { landing = true; return d.say(c!.transit ? 'Then landing on her fans: once she hovers over the point she comes straight down' : 'Landing on her fans: she stops over the point, then comes straight down', 4000), true; }
        return d.say('Coming down'), true;
      }
      if (r.wow > 0 && r.groundSpeed >= HOVER_HERE) return d.say(`Rolling at ${Math.round(r.groundSpeed)} m/s: slow down to lift straight off, or fly off the strip first`, 5000), true;
      if (r.groundSpeed < HOVER_HERE) {
        hoverTo(0, 0, Math.max(5, r.clear));
        c!.gearDown = true;
        return d.say('Hovering here (2 again: land straight down; I K: up and down; W S A D: slide)', 6000), true;
      }
      // At speed: the transition (wingflight.ts startTransit): height held, slats out, nacelles up as she slows, then the hover.
      const tr = startTransit(ctx!, c!);
      keyCmd = null;
      return d.say(`Slowing to a hover: holding ${fmtM(Math.max(0, r.clear))} up, slats out, nacelles tilting up as she slows; she stops over a point ${fmtM(tr.dist)} ahead (2 again: then land; any stick key: hands on)`, 7000), true;
    }
    if (k === '1' || k === '3') return d.say('A gig is flown by hand (autopilot routes and approaches come later): t holds height, speed and heading'), true;
    if (k === 'c') { chase = !chase; return d.say(chase ? 'Chase camera: behind her' : 'Chase camera off: look round freely'), false; }
    if (k === 'r' || k === 'n' || k === '4' || k === '5' || k === '8' || k === ';') return d.say('Not on a gig: ? lists her keys'), true;
    return false;
  }
  const keyUp = (k: string) => held.delete(k);
  const clearKeys = () => held.clear();

  /** Pose her model from her controls (the craft's, or parked: at rest, gear down). */
  function pose(model: THREE.Object3D): void {
    const now = performance.now() / 1000, dt = shown.wall ? Math.min(0.1, Math.max(0, now - shown.wall)) : 0;
    shown.wall = now;
    const cls = flown();
    if (!c || !cls) {
      const tilt = ship.landed?.tilt ?? 0;
      poseGig(model, { elevL: 0, elevR: 0, rudder: 0, tilt, louvre: louvreOf(tilt), gear: 1, spin: 0 });
      shown.gear = 1;
      return;
    }
    const ctl = c.ctl;
    shown.spin = (shown.spin + dt * (3 + 45 * ctl.throttle)) % (Math.PI * 2000);
    shown.gear = c.gearPos;
    const [elevL, elevR] = elevonAngles(ctl.elev, ctl.ail);
    const rudMax = cls.surfaces.find((s) => s.kind === 'fin')?.ctrl?.max ?? 0;
    poseGig(model, {
      elevL, elevR, rudder: ctl.rud * rudMax, tilt: ctl.tilt, louvre: louvreOf(ctl.tilt), gear: shown.gear, spin: shown.spin,
    });
  }

  /** The HUD's lines. */
  function hud(lines: string[]): void {
    const cls = flown();
    if (!cls) return;
    const r = readout();
    if (!r) {
      const L = ship.landed, up = (L?.tilt ?? 0) > 45 * D;
      lines.push(`<b>GIG</b> ${ship.crashed ? 'wrecked' : `parked, brakes on${up ? ', nacelles up' : ''}   = throttle up to taxi${up ? ' (h: nacelles forward)' : ''}   u: lift off on her fans   ?: her keys`}`);
      return;
    }
    const pad = (x: number, n: number) => String(Math.round(x)).padStart(n, '0');
    const vs = stallSpeed(cls, c!.ctl.flap, c!.last.rho || 1e-6, c!.mass * gHere());
    // The wing's stall matters only while the wing flies her: not on her fans at a crawl, nor on her wheels.
    const wingborne = r.wow === 0 && r.V > 0.6 * vs;
    const stall = wingborne && (r.stalled > 0.05 || (r.V < 1.05 * vs && r.tilt < 30));
    lines.push(`<b>GIG</b>  ${Math.round(r.V)} m/s  Mach ${r.mach.toFixed(2)}   alt ${fmtM(r.h)}  radar ${fmtM(Math.max(0, r.clear))}   VS ${r.vz >= 0 ? '+' : ''}${r.vz.toFixed(1)} m/s   hdg ${pad(r.heading, 3)}°   AoA ${r.alpha.toFixed(1)}°   pitch ${r.pitch.toFixed(1)}°  bank ${r.bank.toFixed(0)}°${stall ? '   <b>STALL</b>' : ''}`);
    const gear = r.gear >= 0.999 ? 'DOWN' : r.gear <= 0.001 ? 'up' : `${r.gearDown ? 'lowering' : 'raising'} ${Math.round(r.gear * 100)}%`;
    const left = ctx ? transitLeft(ctx, c!) : null;
    const mode = c!.hover ? `<b>HOVER</b> to ${Math.round(c!.hover.to.z)} m${landing ? ', then down' : ''}` : left !== null ? `<b>TO HOVER</b> ${fmtM(left)} to go${landing ? ', then down' : ''}` : c!.aug ? '<b>FANS</b>: attitude hold (stick: rates)' : c!.hold ? `<b>HOLD</b> ${(c!.hold.alt / 1e3).toFixed(2)} km ${Math.round(c!.hold.speed)} m/s ${pad(c!.hold.heading / D, 3)}°${c!.mode === 'cruise' ? ' (cruise)' : ''}` : 'hands on';
    lines.push(`      throttle ${Math.round(r.throttle * 100)}%  thrust ${Math.round(r.thrust)} kN   nacelles ${Math.round(r.tilt)}°   slats ${Math.round(r.flap)}   trim ${trim >= 0 ? '+' : ''}${trim.toFixed(2)}   gear ${gear}   brakes ${c!.brake > 0 ? 'ON' : 'off'}   ${mode}   load ${r.nz.toFixed(1)} g   stall ${Math.round(vs)} m/s`);
    lines.push(`      ${r.groundSpeed.toFixed(1)} m/s over the ground   caloric ${r.caloricG < 1 ? r.caloricG.toFixed(3) : r.caloricG.toFixed(1)} g burned this flight${r.wow > 0 ? `   on her wheels (${r.wow}): x and g stop and park her` : ''}`);
    if (c!.touch && c!.t - c!.touch.t < 15) lines.push(`      last touchdown: ${c!.touch.kind} (${c!.touch.sink.toFixed(1)} m/s down${c!.touch.kind !== 'gentle' ? `: ${c!.touch.reason}` : ''})`);
  }
  const fmtM = (m: number) => (Math.abs(m) < 10e3 ? `${Math.round(m)} m` : `${(m / 1e3).toFixed(1)} km`);

  /** For the hooks. */
  function state(): GigState {
    const r = readout();
    return {
      parked: !c, flying: !!c, readout: r,
      hold: c?.hold ? { km: c.hold.alt / 1e3, ms: c.hold.speed, heading: c.hold.heading / D } : null,
      hover: c?.hover ? { east: c.hover.to.x, north: c.hover.to.y, up: c.hover.to.z } : null,
      transit: c && ctx && c.transit ? { dist: transitLeft(ctx, c)! } : null, aug: !!c?.aug, caloricG: c ? c.caloric * 1e3 : 0,
      brake: c?.brake ?? 1, trim, chase, touch: c?.touch ?? null, warpCap: c ? wingWarpRate(c) : Infinity,
    };
  }

  /** Saved while she flies (null parked: ship.landed carries her). */
  function save(): { craft: WingSnap; trim: number; hull0: number } | null {
    return c ? { craft: snapWing(c), trim, hull0 } : null;
  }
  /** Back from a save: the cockpit (already restored) is the gig, in the air. */
  function load(data: unknown): void {
    c = null; ctx = null; surf = null; keyCmd = null; assist = null; liftTo = null; landing = false;
    const s = data as { craft: WingSnap; trim: number; hull0: number } | null;
    if (!s?.craft) return;
    const cls = flown();
    const craft = unsnapWing(s.craft, WING_CLASSES);
    if (!cls || !craft) return;
    const b = ship.surf, air = airOf(baseOf(b).def);
    if (!air) return;
    ctx = wingCtx(b, air, craft.t, groundFn(b), surfaceFn(b));
    c = craft;
    surf = b;
    trim = s.trim ?? 0;
    hull0 = s.hull0 ?? ship.hull;
    ship.landed = null;
    ship.free = true;
    sync();
  }

  return {
    /** The flown ship is a gig. */
    active: () => !!flown(),
    /** She is moving under her own power (the craft has her; the rocket code must leave the cockpit alone). */
    flying: () => !!c,
    craft: () => c,
    ctx: () => ctx,
    wake, tick, key, takeoff, keyUp, clearKeys, pose, hud, state, readout, save, load, hoverTo,
    /** Caloric burned lately, g: flights finished since the game started and the one under way. */
    caloricG: () => (burned + (c?.caloric ?? 0)) * 1e3,
    /** The warp she allows (Infinity parked). */
    warpRate: () => (c ? wingWarpRate(c) : Infinity),
    chase: () => chase && !!c,
    setChase: (on: boolean) => (chase = on),
    /** Why the player may not leave her for another ship now, or null. */
    leaveRefusal: (): string | null => (c ? 'She is under way: stop and park first (throttle cut, brakes, stopped)' : null),
    /** For new gigs: a spot `east`, `north` m from a point, as a parked Landed (level, nose to `heading` deg). */
    spot,
  };
}

/** The lift fans' louvres open with the nacelles' tilt (0 shut, 1 open). */
function louvreOf(tilt: number): number {
  const x = Math.max(0, Math.min(1, (tilt - 10 * D) / (35 * D)));
  return x * x * (3 - 2 * x);
}

/** A gig parked at (lat, lon) on a body's ground of radius g: level, nose to heading (deg clockwise from north). */
export function spot(cls: WingClass, body: string, lat: number, lon: number, g: number, heading: number, deck?: string, east = 0, north = 0): Landed {
  const p = east || north ? offsetLatLon(lat, lon, east, north, g) : { lat, lon };
  const h = heading * D;
  // Local axes: x east, y north, z up. Her nose along the heading, left wing 90 deg to port.
  const s = Math.sin(h / 2 - Math.PI / 4), co = Math.cos(h / 2 - Math.PI / 4);
  // A turn about local up taking x (east) to the heading's direction: angle 90 deg - heading.
  const q: Quat = [0, 0, -s, co];
  return { body, lat: p.lat, lon: p.lon, groundRadius: g, height: cls.gearHeight - 0.1, q, ...(deck ? { deck } : {}) };
}

/** The stall at full slats for her mass on a world (for the panel's notes). */
export const gigStall = (cls: WingClass, rho: number, g: number) => stallSpeed(cls, fullFlap(cls), rho, cls.mass * g);
