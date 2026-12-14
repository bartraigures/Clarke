// The Whaler: a ring-harvest vessel (docs/harvester.md; the owner chose the
// name; art/concepts/harvester-hero.png and harvester-sheet.png). Her layout
// in metres, shared by the class (sim/shipclass.ts), her hull for collisions
// (sim/hulls.ts), her parts' places (sim/damage.ts) and her model
// (render/ships/whaler.ts). Pure, DOM-free.
//
// Ship axes as for every ship: +X the bow, +Y port, +Z up.
//
// From the bow aft (docs section 3; the head lengthened to 110 m at the
// owner's word, 2026-12-14, "a longer, more whale-like head"), 280 m of hull:
//   - the armoured head and jaws, x 150 to 30: a long blunt oval in plan,
//     64 m wide a third of the way back, with a high rounded forehead (40 m
//     tall) sweeping down to the overhanging upper lip, and a deep, long lower
//     jaw whose lip line arches up along her sides (a bowhead's "smile").
//     The upper jaw is fixed; a short visor at its front lifts, and the lower
//     jaw hinges down 15 degrees at its back, opening a mouth 56 m wide and
//     about 20 m high at the lips. Behind the lips hang two ranks of screen
//     bars (2 m and 30 cm apart), telescoping with the jaw; behind them the
//     throat and roll crushers (80 to 40), inside the head's tapering back;
//   - the melt plant (40 to 15);
//   - six foil-wrapped water tanks, 16 m across and 25 m long, in three pairs
//     either side of the truss spine (15 to -60): 30,000 m^3;
//   - the crew module (-60 to -75), behind the water (the water is the shield);
//   - two radiator wings (-62 to -100, 28 m out) that fold up against her sides while
//     she harvests (melting ice takes up more heat than she makes);
//   - four propellant tanks, the shadow shield and one caloric torch (-75 to -130).
// Her docking collar is at the tip of a short boom over the head (x 158),
// facing forward, so her head lies clear of a station's face when docked.
import { vec3 } from './kepler';
import type { PartLayout } from './damage';

export const WHALER = {
  /** Hull length, bell exit to the visor's lip, m (the docking boom stands 8 m further forward). */
  length: 280,
  /** Bell exit plane and the head's front (the visor's lip), m. */
  stern: -130,
  bow: 150,
  /** The head: x span, half its widest width, its bottom and top (extremes), m. */
  head: { x0: 30, x1: 150, half: 32, z0: -20, z1: 20.6 },
  /** The mouth: inside width (half), and the palate's height (z): the lip line inside, m. */
  mouth: { half: 28, lip: -1, width: 56, height: 20 },
  /** Lower jaw: hinge (x, z), its floor (z, shut), its front (the lip), and the most it opens, rad. */
  jaw: { x: 80, z: -8, floor: -12, front: 146, open: (15 * Math.PI) / 180 },
  /** The visor: hinge (x, z) and the most it lifts, rad. */
  visor: { x: 128, z: 13.5, open: (8 * Math.PI) / 180 },
  /** Screen bars: the first rank (2 m apart) and the second (30 cm apart), x of each and their pitch, m. */
  bars: { x1: 126, pitch1: 2, x2: 116, pitch2: 0.3 },
  /** Throat and crushers, and the melt plant: x spans, m. */
  throat: { x0: 40, x1: 80 },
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
  boom: { x0: 122, x1: 158, z: 20 },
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

// ---------- the head's shape (shared by her model and her hull spheres) ----------

const lerpTable = (t: readonly (readonly [number, number])[], x: number): number => {
  if (x <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (x <= t[i][0]) {
      const [x0, y0] = t[i - 1], [x1, y1] = t[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return t[t.length - 1][1];
};
/**
 * Half-width of the head at x, m: a long blunt oval in plan, widest (32 m) a
 * third of the way back from the bow (x 115), 21 m at the lip, narrowing aft
 * to 10 m where it fairs into the melt plant (x 30).
 */
export function headHalf(x: number): number {
  const a = x >= 115 ? 47 : 90;
  return WHALER.head.half * Math.sqrt(Math.max(0, 1 - ((x - 115) / a) ** 2));
}
/** The roof's crest at x: a bowhead's high rounded forehead, sweeping down to the overhanging upper lip, m. */
const TOP: readonly (readonly [number, number])[] = [
  [30, 7.5], [40, 9.5], [50, 12], [60, 14.8], [70, 17.4], [78, 19.3], [86, 20.4], [94, 20.6], [102, 19.8], [110, 18.2],
  [118, 16], [126, 13.4], [134, 10.4], [140, 7.6], [145, 4.6], [148, 2.2], [150, 0.4],
];
/** The belly's keel at x: the deep, long lower jaw, its belly curving up toward the lip, m. */
const BOT: readonly (readonly [number, number])[] = [
  [30, -7.5], [40, -9.5], [50, -12], [60, -14.4], [70, -16.4], [80, -18], [90, -19.2], [100, -19.8], [110, -20], [120, -19.4],
  [128, -18.2], [136, -16.6], [142, -15.2], [146, -14.2],
];
export const headTop = (x: number): number => lerpTable(TOP, x);
export const headBot = (x: number): number => lerpTable(BOT, x);
/**
 * The lip line along her sides at x, m (where the upper jaw meets the lower
 * outside): it arches up from the jaw's hinge to 8.5 m over the palate midway
 * and comes down again to the lip (the bowhead's "smile"). Behind the hinge
 * and in front of the jaw it is half a metre over the palate.
 */
export function lipLine(x: number): number {
  const J = WHALER.jaw, t = (x - J.x) / (J.front - J.x);
  const arch = t > 0 && t < 1 ? Math.sin(Math.PI * t) ** 0.8 : 0;
  return WHALER.mouth.lip + 0.5 + 8 * arch;
}

/** Where her parts are (sim/damage.ts): the drive aft, the water tanks as her hold, sensors and the forward quads in the head. */
export const WHALER_LAYOUT: PartLayout = {
  drive: vec3(-118, 0, 0), rcsAft: vec3(-110, 0, 0), tanks: vec3(-92, 0, 0), radiators: vec3(-82, 0, 0),
  crew: vec3(-67, 0, 1), hold: vec3(-22, 0, 0), rcsFore: vec3(110, 0, 0), sensors: vec3(132, 0, 12),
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
