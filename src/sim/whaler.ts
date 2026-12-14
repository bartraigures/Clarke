// The Whaler: a ring-harvest vessel (docs/harvester.md; the owner chose the
// name; art/concepts/harvester-hero.png and harvester-sheet.png). Her layout
// in metres, shared by the class (sim/shipclass.ts), her hull for collisions
// (sim/hulls.ts), her parts' places (sim/damage.ts) and her model
// (render/ships/whaler.ts). Pure, DOM-free.
//
// Ship axes as for every ship: +X the bow, +Y port, +Z up.
//
// From the bow aft (docs section 3), 260 m of hull:
//   - the armoured head and jaws, x 130 to 70: 64 m wide and 30 m tall
//     outside. The upper jaw is fixed; a short visor at its front lifts, and
//     the lower jaw hinges down 25 degrees (a bowhead's arrangement), opening
//     a mouth 56 m wide and about 20 m high. Behind the lips hang two ranks of
//     screen bars (2 m and 30 cm apart), telescoping with the jaw;
//   - the throat and roll crushers (70 to 40) and the melt plant (40 to 15);
//   - six foil-wrapped water tanks, 16 m across and 25 m long, in three pairs
//     either side of the truss spine (15 to -60): 30,000 m^3;
//   - the crew module (-60 to -75), behind the water (the water is the shield);
//   - two radiator wings (-62 to -100, 28 m out) that fold up against her sides while
//     she harvests (melting ice takes up more heat than she makes);
//   - four propellant tanks, the shadow shield and one caloric torch (-75 to -130).
// Her docking collar is at the tip of a short boom over the head (x 138),
// facing forward, so her head lies clear of a station's face when docked.
import { vec3 } from './kepler';
import type { PartLayout } from './damage';

export const WHALER = {
  /** Hull length, bell exit to the visor's lip, m (the docking boom stands 8 m further forward). */
  length: 260,
  /** Bell exit plane and the head's front (the visor's lip), m. */
  stern: -130,
  bow: 130,
  /** The head: x span, half its width, its bottom and top, m. */
  head: { x0: 70, x1: 130, half: 32, z0: -15, z1: 15 },
  /** The mouth: inside width (half), and the lip line when shut (z), m. */
  mouth: { half: 28, lip: -1, width: 56, height: 20 },
  /** Lower jaw: hinge (x, z), its floor (z, shut) and the most it opens, rad. */
  jaw: { x: 86, z: -8, floor: -12, open: (25 * Math.PI) / 180 },
  /** The visor: hinge (x, z) and the most it lifts, rad. */
  visor: { x: 112, z: 13, open: (8 * Math.PI) / 180 },
  /** Screen bars: the first rank (2 m apart) and the second (30 cm apart), x of each and their pitch, m. */
  bars: { x1: 108, pitch1: 2, x2: 98, pitch2: 0.3 },
  /** Throat and crushers, and the melt plant: x spans, m. */
  throat: { x0: 40, x1: 70 },
  plant: { x0: 15, x1: 40 },
  /** The truss spine: half its square section, and its ends, m. */
  spine: { half: 2.5, x0: -106, x1: 42 },
  /** Water tanks: three pairs, each 25 m long and 8 m round, at y = +-off; the forward end of the first pair. */
  water: { x1: 15, len: 25, r: 8, off: 10.5, pairs: 3 },
  /** Crew module: x span, half its width, bottom and top. */
  crew: { x0: -75, x1: -60, half: 7, z0: -6, z1: 8 },
  /** Radiator wings, in the XY plane when out: x span, from y0 to y1 out on each side. */
  radiators: { x0: -100, x1: -62, y0: 13, y1: 41 },
  /** Propellant tanks: four on the diagonals, `off` along y and z, from x0 to x1, radius r. */
  prop: { x0: -104, x1: -78, r: 4.5, off: 6.6 },
  /** Shadow shield (x, radius) and the drive block (x span, half width). */
  shield: { x: -106, r: 14 },
  drive: { x0: -116, x1: -107, half: 5 },
  /** Docking boom: from the head's top (x0) to the collar face (x1) at height z. */
  boom: { x0: 106, x1: 138, z: 17 },
} as const;

/** Her docking port: at the tip of the boom over the head, facing forward. */
export const WHALER_PORT = { pos: vec3(WHALER.boom.x1, 0, WHALER.boom.z), axis: vec3(1, 0, 0) };

/**
 * The class's figures (docs section 3; the owner's choices of section 10:
 * armour factor 5, no spin ring, grapple allowed, reaction mass from her own
 * harvest, generic rings).
 *  - Dry 9,700 t with the 2,500 t ice belt: head and jaws 900, bumper and
 *    hull armour 1,600, screens and crushers 600, melt plant 400, water tanks
 *    1,200, spine 700, drive, shield and thrust frame 900, radiators 400,
 *    crew 300, systems 200.
 *  - Propellant 5,000 t on the torch's 10,000 km/s: 4,160 km/s empty, about
 *    1,190 km/s with her water tanks full.
 *  - 60 MN: 0.42 g empty, 0.14 g laden.
 *  - Water tanks 30,000 t (cargo, apart from the 100 t hold); real mass.
 */
export const WHALER_FIGURES = {
  dryTonnes: 9700,
  propellantTonnes: 5000,
  waterTonnes: 30000,
  holdTonnes: 100,
  thrust: 60e6,
  exhaustVelocity: 1e7,
  rcsAccel: 0.05,
  rcsAngular: 0.006,
  crew: 30,
  price: 6_000_000,
  /** Blow energy on her armoured faces is divided by this (stage H3; docs section 2). */
  armour: 5,
  /** Her ice belt, t (in her dry mass): renewable from her own tanks (stage H3). */
  iceBelt: 2500,
} as const;

/**
 * How far from her port's axis anything of hers reaches, m (the head's
 * lower corners, the radiator tips, the jaw open): for a carrier's great
 * berths (sim/carrier.ts GREAT_ROOM leaves 60 m).
 */
export const WHALER_ENVELOPE = 50;

/** Where her parts are (sim/damage.ts): the drive aft, the water tanks as her hold, sensors and the forward quads in the head. */
export const WHALER_LAYOUT: PartLayout = {
  drive: vec3(-118, 0, 0), rcsAft: vec3(-110, 0, 0), tanks: vec3(-92, 0, 0), radiators: vec3(-82, 0, 0),
  crew: vec3(-67, 0, 1), hold: vec3(-22, 0, 0), rcsFore: vec3(96, 0, 0), sensors: vec3(116, 0, 10),
  port: vec3(WHALER_PORT.pos.x, WHALER_PORT.pos.y, WHALER_PORT.pos.z),
};

/** The jaw's and the visor's angles for a mouth open by f (0 shut .. 1 wide), rad. */
export function mouthAngles(f: number): { jaw: number; visor: number } {
  const k = Math.min(1, Math.max(0, f));
  return { jaw: k * WHALER.jaw.open, visor: k * WHALER.visor.open };
}

/** Height of the mouth's opening at x (m) for a mouth open by f: from the palate (the shut lip line) down to the jaw's floor. */
export function gapeAt(x: number, f: number): number {
  const J = WHALER.jaw, a = mouthAngles(f).jaw;
  const rz = J.floor - J.z;
  // The floor (a line rz under the hinge, in the jaw's own axes) turned down by a about the hinge, where it passes under x.
  const z = J.z - (x - J.x - rz * Math.sin(a)) * Math.tan(a) + rz * Math.cos(a);
  return WHALER.mouth.lip - z;
}
