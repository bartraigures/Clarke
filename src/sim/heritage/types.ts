// Heritage sites: the data a historic landing site is made of. One data
// module per site (sim/apollo11.ts, sim/heritage/apollo12.ts, apollo14.ts,
// ...) exports a `SiteData`; sim/heritage/index.ts lists them in SITES; the
// framework (sim/heritage/site.ts) does the rest for every site alike: the
// craters pressed into the physics' ground, the finely drawn ground discs, the
// boot prints and trodden ground, the landing warnings and obstacles, the
// models (render/heritage.ts, by `kind`), the views (space.apollo.view).
//
// ADDING A SITE
//   1. Write `src/sim/heritage/<id>.ts` exporting `const <ID>: SiteData`.
//      Pure data (and small helpers); import only from this file and
//      sim/heritage/geom.ts (no rendering, no DOM).
//   2. Add it to SITES in sim/heritage/index.ts.
//   3. Any object kind not yet modelled: write its builder (render, in its own
//      file) and register it in render/heritage.ts modelBuilders() (or call
//      registerModel(kind, builder) from the module that defines it). Until
//      then the object is drawn as a plain grey block the size of its
//      contacts (so nothing is ever missing silently).
//   4. Tests: sim/heritage/heritage.test.ts runs its checks on every site in
//      SITES (sources present, objects on the ground and inside a disc, prints
//      inside discs, warnings, obstacles, views).
//
// FRAME
//   Every offset is metres east (x) and north (y) of the descent stage's
//   centre (the site's `anchor`), on the tangent plane at radius
//   MOON_R + anchor.elevation. Bearings are degrees from north towards east.
//   An object's own frame: x along its `heading`, y to its left, z up.
//
// SOURCES
//   Every object, crater and the anchor carries a `source`. Anything not
//   measured (placed from a photograph by eye, from a crew's remark, or
//   simply arranged) says so in its source and sets `estimated: true`.

/** A thing standing or lying at the site. */
export interface SiteObjectData {
  /** Unique within the site; also a view name (space.apollo.view('<site>:<id>')). */
  id: string;
  name: string;
  /**
   * The model to draw (render/heritage.ts modelBuilders()): 'descent-stage',
   * 'flag', 'flag-standing', 'psep', 'lrrr', 'tv', 'plss', 'overshoe', 'bag',
   * 'armrest', 'packet', 'alscc', 'swc-staff', 'scrap', 'surveyor',
   * 'alsep-central', 'rtg', 'pse', 'lsm', 'sws', 'side', 'ccig', 'cplee',
   * 'mortar', 'subpallet', 'geophone-flag', 'met', 'sband', 'golf-ball',
   * 'lrv', 'hfe', 'hfe-probe', 'uvc', 'battery', 'lsg', 'leam', 'lace',
   * 'sep-transmitter', 'sep-reel', 'geophone-module', 'lrrr-300', 'tool',
   * 'figurine', 'tge', or any kind registered later.
   */
  kind: string;
  /** Where it stands, m east and north of the descent stage's centre. */
  x: number;
  y: number;
  /** Which way it faces (its own +x), bearing, deg. */
  heading: number;
  /** Points it rests on, m in its own frame (x forward along `heading`, y to its left), at its foot level. */
  contacts: [number, number][];
  /** Lies on its side, tipped over or folded: the renderer's hint. */
  lying?: boolean;
  /** Small things are drawn only from near by. */
  small?: boolean;
  /** How far its feet are pressed into the ground, m (default 0; the descent stage: LM.padSink). */
  sink?: number;
  /** A ship touching down within this many m of it has come down on it (heritageObstacle). */
  obstacle?: number;
  /** Steepest ground it may stand on, deg (tests; default 6). */
  maxTilt?: number;
  /**
   * A measured lean, imposed instead of the plane through the ground under its
   * contacts: `deg` off vertical, leaning down towards bearing `toward`. It is
   * set as low as it goes with no contact below the ground (the lowest-lying
   * contact touches; the others may stand clear, as Apollo 15's forward pad
   * did).
   */
  tilt?: { deg: number; toward: number };
  /** Where the position comes from. */
  source: string;
  /** Not measured: placed by estimate. */
  estimated?: boolean;
}

/** A crater pressed into the physics' ground (a parabolic bowl, a sharp rim, ejecta to 2.6 radii). */
export interface CraterData {
  name: string;
  x: number;
  y: number;
  /** Rim radius, m. */
  radius: number;
  /** Floor below the surrounding ground, m. */
  depth: number;
  /** Rim crest above it, m. */
  rim: number;
  source?: string;
}

/** A path they walked: boot prints along it, `passes` times (alternately out and back). */
export interface WalkData {
  name: string;
  path: [number, number][];
  /** m between successive prints. */
  stride: number;
  passes: number;
}

/** Ground worked over, prints in all directions. */
export interface TrampleData {
  name: string;
  x: number;
  y: number;
  r: number;
  /** How many prints. */
  n: number;
}

/** A darker trail on the ground (as orbital images show them), e.g. a handcart's or a rover's: albedo only. */
export interface TrailData {
  name: string;
  path: [number, number][];
  /** Width of the darkened strip, m. */
  width: number;
  /** Albedo factor at its middle (e.g. 0.9). */
  albedo: number;
  /**
   * Wheel ruts instead of one strip: two darker lines `gauge` m apart (a
   * rover's tread), each `width` m wide, centred on the path; `width` above
   * is then how far either side the trail is looked for (gauge / 2 + width).
   */
  ruts?: { gauge: number; width: number };
  source?: string;
}

/**
 * A long channel pressed into the ground (a rille): a trough along a
 * polyline, `width` m rim to rim, `depth` m deep, its floor `floor` m wide,
 * the walls a smooth fall between; its depth eases in over `taper` m at
 * either end of the line (the line is a sketch of a longer feature).
 */
export interface ChannelData {
  name: string;
  path: [number, number][];
  width: number;
  depth: number;
  floor: number;
  taper: number;
  source?: string;
}

/**
 * A disc of ground drawn at 1 m from the physics' own ground (the terrain
 * patch's 20 m lattice cannot show a small crater or a boot print). Only the
 * disc nearest the camera is drawn (the patch has one hole); boot prints show
 * only inside a disc. Keep them to about 100 m radius (35,000 points).
 */
export interface DiscData {
  /** Name for messages, e.g. 'the LM', 'the ALSEP'. */
  name: string;
  x: number;
  y: number;
  radius: number;
}

/** A cable lying in loose loops from one object to another (TV cable, geophone line). */
export interface CableData {
  name: string;
  /** From a point in an object's own frame (m, z over its foot). */
  from: { object: string; own: [number, number, number] };
  /** To an object: its centre less `back` m along its heading (its plug). */
  to: { object: string; back?: number };
  /** Side-to-side meander, m (default 1.2), and whether it has the loop near the start (default true). */
  meander?: number;
  loop?: boolean;
}

/** A camera position for space.apollo.view: eye (m east, north, height over the ground) and the point looked at (likewise). */
export interface ViewData {
  eye: [number, number, number];
  look: [number, number, number];
  what: string;
}

/**
 * Levelling: the game's height map is about 4 km a sample, with generated
 * detail on it; at some sites that leaves a slope the real ground has not
 * (Fra Mauro: 26 deg across the Apollo 14 ALSEP). Within `radius` of the
 * descent stage the ground is laid to the measured elevations instead (a
 * plane in height through the descent stage's own ground, tilted to fit the
 * points' elevations relative to the anchor's), easing back to the game's
 * ground over `fade` m. Craters are pressed in after.
 */
export interface LevelData {
  radius: number;
  fade: number;
  /** Measured elevations (m, like anchor.elevation) at site offsets. */
  points: { x: number; y: number; elevation: number; source: string }[];
}

export interface SiteData {
  /** 'apollo11', 'apollo12', ...: the view prefix (space.apollo.view('apollo12:flag')). */
  id: string;
  /** The site's own name, e.g. 'Tranquility Base'. */
  name: string;
  /** e.g. 'Apollo 11'. */
  mission: string;
  /** e.g. "Eagle's descent stage": what range and warnings are measured from. */
  centreName: string;
  body: 'moon';
  /** The descent stage's centre: latitude, longitude (east positive, -180..180), ground elevation from the 1737.4 km sphere, m. */
  anchor: { lat: number; lon: number; elevation: number; source: string };
  /** Bearing of the LM's +Z axis (forward hatch, ladder), deg. */
  forwardBearing: number;
  forwardSource: string;
  /** The heritage zone's radius, m (2,000 for every Apollo site so far). */
  keepOut: number;
  /** Finely drawn ground discs (at least one, round the descent stage). */
  discs: DiscData[];
  objects: SiteObjectData[];
  craters: CraterData[];
  /** Long channels (rilles) pressed in like the craters (optional). */
  channels?: ChannelData[];
  /** Lay the ground round the site to its measured elevations (optional). */
  level?: LevelData;
  walks: WalkData[];
  trampled: TrampleData[];
  trails?: TrailData[];
  cables?: CableData[];
  /** Places kept free of boot prints (the experiments' own feet), besides the descent stage's body and pads. */
  printClear?: { x: number; y: number; r: number }[];
  /** The prints' random seed (any fixed number: the prints are the same every time). */
  printSeed: number;
  /** Named views beyond the automatic ones (one per object; '<site id>' itself: the descent stage). */
  views?: Record<string, ViewData>;
  /** Sources used, for the info hook and the docs. */
  sources: string[];
}
