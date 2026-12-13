// What a surface base builds round its centre, and where: the footprint of
// render/base.ts buildBase, kept here (pure, no three.js) so that the pad
// layouts of generated bases (sim/worldground.ts padLayout) keep clear of
// exactly what is drawn. Site axes: metres east and north of the centre.
//
// A base builds a subset of the works by its kind and size (worksFor):
// Midbay Hard and the big ports everything; a mine its cargo rail and mass
// driver; an ice works its tank farm and ice hall; an outpost a hut, a few
// solar masts and a mast. The footprint of every part is listed whether or
// not a base builds it, so pads keep clear of the full set and a base never
// has to move a pad.

export type WorksPart = 'core' | 'solar' | 'cargo' | 'massdriver' | 'shuttles' | 'rovers';

/** [east0, north0, east1, north1] boxes, m, of each part as buildBase builds it at full size. */
export const BASE_WORKS: { part: WorksPart; box: [number, number, number, number]; what: string }[] = [
  { part: 'core', box: [-300, -280, 280, 260], what: 'habitat, works, tank farm, ice hall, radiators, dishes, floodlights' },
  { part: 'solar', box: [-380, -60, -190, 130], what: 'solar masts' },
  { part: 'cargo', box: [30, -200, 410, -130], what: 'rail, gantry crane and containers' },
  { part: 'massdriver', box: [360, -270, 1340, -210], what: 'mass driver and its loader' },
  { part: 'shuttles', box: [-130, 380, 130, 460], what: 'surface-shuttle stand' },
  { part: 'rovers', box: [290, 130, 310, 150], what: 'a rover out on the tracks' },
  { part: 'rovers', box: [-430, 200, -410, 220], what: 'a rover out on the tracks' },
];

/** Where pads must keep clear: every part's box. */
export const BASE_KEEPOUT: [number, number, number, number][] = BASE_WORKS.map((w) => w.box);

/** Kind of base (worldground.ts SiteKind); none for Midbay Hard. */
export type BaseKind = 'mine' | 'iceworks' | 'port' | 'outpost' | 'well';

/** How much a base builds: which parts, and how many of the repeated things. */
export interface BaseWorks {
  parts: Set<WorksPart>;
  /** Habitat modules under mounds (1 or 3). */
  habitat: 1 | 3;
  /** Solar masts (2..6), radiator panels (1..4), tank spheres (2..6) and cylinders (0..4). */
  solar: number;
  radiators: number;
  spheres: number;
  cylinders: number;
  /** The ice hall and hopper. */
  iceHall: boolean;
  /** Ore heaps by the rail (a mine). */
  heaps: boolean;
}

/** What a base of this kind and size builds. No kind: Midbay Hard, everything. */
export function worksFor(kind?: BaseKind, size: 1 | 2 | 3 = 3): BaseWorks {
  const all: BaseWorks = { parts: new Set(['core', 'solar', 'cargo', 'massdriver', 'shuttles', 'rovers']), habitat: 3, solar: 6, radiators: 4, spheres: 6, cylinders: 4, iceHall: true, heaps: false };
  if (!kind) return all;
  const small = size === 1, mid = size === 2;
  const w: BaseWorks = {
    parts: new Set(['core', 'solar', 'rovers']),
    habitat: small ? 1 : 3,
    solar: small ? 2 : mid ? 4 : 6,
    radiators: small ? 1 : mid ? 2 : 4,
    spheres: small ? 2 : mid ? 4 : 6,
    cylinders: small ? 0 : mid ? 2 : 4,
    iceHall: kind === 'iceworks' || kind === 'port',
    heaps: kind === 'mine',
  };
  if (kind === 'port') {
    for (const p of ['cargo', 'massdriver', 'shuttles'] as const) w.parts.add(p);
  } else if (kind === 'mine') {
    w.parts.add('cargo');
    if (!small) w.parts.add('massdriver');
  } else if (kind === 'iceworks') {
    w.spheres = Math.min(6, w.spheres + 2);
    w.cylinders = Math.min(4, w.cylinders + 2);
    if (size === 3) w.parts.add('cargo');
  } else if (kind === 'well') {
    // A well head (docs/oceans.md 3.4; its headframe, mains and tunnels: render/ocean/wellhead.ts): an ice works' tanks for the
    // water pumped up; a caloric plant and radiators, no solar arrays (docs/oceans.md 12.5).
    w.spheres = Math.min(6, w.spheres + 2);
    w.parts.delete('solar');
    w.solar = 0;
  }
  return w;
}
