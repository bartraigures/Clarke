// A draft shape for an Apollo landing site's data (Apollo 15, 16, 17 in
// a15.ts, a16.ts, a17.ts), mirroring sim/apollo11.ts as closely as it can:
// the same frame (metres east x and north y of the descent stage's centre on
// the tangent plane at the site's ground, bearings from north towards east),
// the same object fields (heading, contacts, lying, small, source), the same
// crater relief figures (radius, depth, rim) and the same walks and trampled
// ground for boot prints. A multi-site framework will define the final
// SiteData; this is plain typed data for it to adapt.
//
// What these sites have that Apollo 11 lacks:
//   * a Lunar Roving Vehicle parked where the crew left it, with its heading
//     (render/lrv.ts draws it; LRV_CONTACTS are its wheels);
//   * rover tracks: long polylines (km), two wheel ruts 1.83 m apart, each
//     about 23 cm wide, laid over the ground beside the walks;
//   * a measured LM tilt (Apollo 15 stands about 10 deg over);
//   * landmarks too big to press in as craters (Hadley Rille, the massifs,
//     North Ray, Camelot): kept as notes and figures for terrain work;
//   * positions measured from orbit (LROC; Haase et al. 2019 for Apollo 17)
//     for many objects: kept as published latitude and longitude (`fix`, with
//     its frame) and turned into offsets from the LM in that frame, so the
//     numbers in the files are the published ones.
import { enu, fixedDir } from '../surface';

/** The Moon's mean radius as the game has it (sol.ts), m. */
export const MOON_R = 1737400;

/** Where a thing's position came from. */
export type Basis = 'measured' | 'derived' | 'estimated';

export interface DraftCrater {
  name: string;
  /** Centre, m east and north of the descent stage. */
  x: number;
  y: number;
  /** Rim radius, m. */
  radius: number;
  /** Floor below the surrounding ground, m. */
  depth: number;
  /** Rim crest above it, m. */
  rim: number;
  /** Under the descent stage on purpose: the crater its pads came to rest in, which sets its tilt (Apollo 15). */
  underLm?: boolean;
  source: string;
  basis: Basis;
}

export type DraftKind =
  | 'descent-stage' | 'flag' | 'lrv'
  | 'alsep-central' | 'rtg' | 'pse' | 'lsm' | 'sws' | 'side' | 'hfe-probe' | 'lrrr'
  | 'ase-mortar' | 'geophone' | 'uvc' | 'lsg' | 'leam' | 'lace' | 'lspe-geophone' | 'lspe-charge'
  | 'sep-transmitter' | 'sep-antenna' | 'tool' | 'other';

export interface DraftObject {
  id: string;
  name: string;
  kind: DraftKind;
  /** Where it stands, m east and north of the descent stage's centre. */
  x: number;
  y: number;
  /** Which way it faces (its own +x), bearing, deg. */
  heading: number;
  /** Points it rests on, m in its own frame (x forward along `heading`, y to its left). */
  contacts: [number, number][];
  lying?: boolean;
  small?: boolean;
  /**
   * For things measured from orbit: the published latitude and longitude and
   * the frame they were published in (a key of SiteDataDraft.frames); x, y are
   * the offset from the LM measured in that same frame (frames differ by tens
   * of metres; offsets within one agree to a metre).
   */
  fix?: { lat: number; lon: number; frame: string };
  source: string;
  basis: Basis;
}

/** A path walked or driven (polyline, m). */
export interface DraftPath {
  name: string;
  path: [number, number][];
  source: string;
  basis: Basis;
}

/** A walk, as apollo11.ts WALKS (for boot prints). */
export interface DraftWalk extends DraftPath {
  stride: number;
  passes: number;
}

/** A rover traverse: the LRV's two wheel ruts along `path`, `passes` times (out and back). */
export interface DraftDrive extends DraftPath {
  passes: number;
}

/** Ground worked over, as apollo11.ts TRAMPLED. */
export interface DraftTrampled {
  name: string;
  x: number;
  y: number;
  r: number;
  n: number;
}

/** A large feature: not pressed in, but figures for terrain work and the landing display. */
export interface DraftLandmark {
  name: string;
  /** Centre or nearest point, m east and north (or by bearing and range in the note). */
  x: number;
  y: number;
  /** Size (diameter, width) and relief (depth or height), m. */
  size?: number;
  relief?: number;
  /** For long features (a rille's centre line, a scarp): a polyline, m. */
  line?: [number, number][];
  note: string;
  source: string;
  basis: Basis;
}

export interface SiteDataDraft {
  /** 'a15', 'a16', 'a17'. */
  id: string;
  mission: string;
  /** The LM's name and the site's name as the crew called it. */
  lmName: string;
  siteName: string;
  /** Descent stage, LROC / Wagner et al. 2017 (mean Earth frame), and its elevation (GLD100), m. */
  lm: { lat: number; lon: number; elevation: number; source: string };
  /** Published coordinate frames used by `fix`: the LM's own position in each. */
  frames: Record<string, { lat: number; lon: number; source: string }>;
  /** Bearing of the LM's +Z axis (forward hatch, ladder), deg. */
  forwardBearing: number;
  forwardSource: string;
  forwardBasis: Basis;
  /** The descent stage's tilt as it stands: degrees off vertical and the bearing it leans towards, if known. */
  tilt?: { deg: number; toward: number; source: string; basis: Basis };
  /** Protected zone round the descent stage, m (Apollo 11: 2000). */
  keepOut: number;
  /** A disc to draw finely and keep clear of generated rocks: centre and radius, m. */
  disc: { x: number; y: number; r: number };
  objects: DraftObject[];
  craters: DraftCrater[];
  walks: DraftWalk[];
  trampled: DraftTrampled[];
  drives: DraftDrive[];
  landmarks: DraftLandmark[];
  /** Slope, terrain and landing concerns for this site. */
  terrain: string[];
  sources: string[];
}

/** The site's ground radius (for turning offsets into latitude and longitude). */
export const siteRadius = (s: { lm: { elevation: number } }) => MOON_R + s.lm.elevation;

/** The tangent-plane offset (m east, north) of (lat, lon) from the descent stage at (lat0, lon0), radius R: as apollo11.ts siteXY. */
export function xyFrom(lat0: number, lon0: number, R: number, lat: number, lon: number): { x: number; y: number } {
  const f = enu(lat0, lon0), d = fixedDir(lat, lon);
  const c = d.x * f.up.x + d.y * f.up.y + d.z * f.up.z;
  const t = R / c;
  return { x: t * (d.x * f.east.x + d.y * f.east.y + d.z * f.east.z), y: t * (d.x * f.north.x + d.y * f.north.y + d.z * f.north.z) };
}

/** A point `range` m out at `bearing` from (x, y). */
export function out(bearing: number, range: number, x = 0, y = 0): { x: number; y: number } {
  const D = Math.PI / 180;
  return { x: x + range * Math.sin(bearing * D), y: y + range * Math.cos(bearing * D) };
}

/** Round to centimetres (offsets kept readable). */
export const cm = (v: number) => Math.round(v * 100) / 100;

/** Rectangle of contacts, as apollo11.ts box4. */
export const box4 = (a: number, b: number): [number, number][] => [[-a, -b], [a, -b], [a, b], [-a, b]];

/** The LRV's wheel contacts (render/lrv.ts LRV_CONTACTS: wheelbase 2.29 m, tread 1.83 m). */
export const LRV_WHEELS: [number, number][] = [[1.145, 0.915], [1.145, -0.915], [-1.145, -0.915], [-1.145, 0.915]];

/** The descent stage's footpads in its own frame (as apollo11.ts). */
export const LM_PADS: [number, number][] = [[4.25, 0], [0, -4.25], [-4.25, 0], [0, 4.25]];

/**
 * Points from the LRV's navigation readouts: each is (bearing TO the LM, deg;
 * range to the LM, km), as the crews read them out (ALSJ). The point is the
 * opposite way from the LM. The navigation drifted (some 100-250 m by the
 * far stations), so these are 'derived'.
 */
export function navPoints(readings: readonly (readonly [number, number])[]): [number, number][] {
  return readings.map(([b, km]) => {
    const p = out((b + 180) % 360, km * 1000);
    return [Math.round(p.x), Math.round(p.y)];
  });
}
