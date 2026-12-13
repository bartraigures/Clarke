// The surface's graphics budget (docs/surfacegfx.md S0): one table of tiers
// that sets every layer of the close-up ground at once, the layers that can be
// switched off one at a time to see what each costs, the frame governor that
// steps the render scale down (and back up) to hold the tier's frame rate,
// and the arithmetic of the bench (space.surface.bench in main.ts).
//
// Pure: no three.js, no DOM (main.ts applies the tiers; the headless budget
// test, surfacebudget.test.ts, checks fetches, draws, bytes and instance counts
// against the table).
//
// TIERS
//   phone   the default on phones and tablets (main.ts SMALL_DEVICE): 60 fps at
//           a render scale of 0.75, the cheapest ground detail with one shadow
//           layer, the ship's shadow map at 1024, the terrain's low, no
//           casters' map.
//   low     slow desktops: as before (detail low, shadows low).
//   medium  the desktop default (owner, 2026-12-13): must hold 120 fps.
//   high    close-ups and screenshots: may fall to about 90 fps.
//
// GOVERNOR
//   While the GPU's frame time (or, without timer queries, the frame time)
//   runs over the tier's target for HOLD_DOWN seconds near the ground, the
//   render scale steps down a rung (SCALE_LADDER); after HOLD_UP seconds with
//   headroom it steps back up. Without GPU timings the target is never below
//   the display's own frame interval (a 60 Hz screen cannot show 120 fps,
//   and that is not the ground's fault), and a step up that fails is not tried
//   again for twice as long. It only steps the render scale (stage S0); tiers
//   are the player's choice.

/** The surface tiers, cheapest first. */
export type SurfaceTier = 'phone' | 'low' | 'medium' | 'high';
export const SURFACE_TIERS: readonly SurfaceTier[] = ['phone', 'low', 'medium', 'high'];

export interface TierSpec {
  /** Ground detail quality (render/grounddetail.ts QUALITY). */
  detail: 'phone' | 'low' | 'medium' | 'high';
  /** The ship's shadow map (render/shadows.ts SHADOW_SIZE). */
  ship: 'low' | 'medium' | 'high';
  /** The terrain's own shadows (render/terrainshadow.ts TERRAIN_CASCADES). */
  terrain: 'low' | 'medium' | 'high';
  /** The casters' map (render/castershadows.ts CASTER_MAP; low: none). */
  casters: 'low' | 'medium' | 'high';
  /** The frame rate the tier must hold, and its frame time, ms. */
  fps: number;
  frameMs: number;
  /** Render scale: times the device's pixel ratio (itself capped at 2). */
  scale: number;
  /** Budgets the headless test holds the tier to (docs/surfacegfx.md 9.1). */
  budget: { fetchesWorst: number; fetchesTypical: number; draws: number; textureMB: number };
}

export const TIERS: Record<SurfaceTier, TierSpec> = {
  phone: {
    detail: 'phone', ship: 'low', terrain: 'low', casters: 'low', fps: 60, frameMs: 1000 / 60, scale: 0.75,
    budget: { fetchesWorst: 6, fetchesTypical: 6, draws: 6, textureMB: 12 },
  },
  low: {
    detail: 'low', ship: 'low', terrain: 'low', casters: 'low', fps: 120, frameMs: 1000 / 120, scale: 1,
    budget: { fetchesWorst: 4, fetchesTypical: 4, draws: 6, textureMB: 12 },
  },
  medium: {
    detail: 'medium', ship: 'medium', terrain: 'medium', casters: 'medium', fps: 120, frameMs: 1000 / 120, scale: 1,
    budget: { fetchesWorst: 11, fetchesTypical: 8, draws: 6, textureMB: 45 },
  },
  high: {
    detail: 'high', ship: 'high', terrain: 'high', casters: 'high', fps: 90, frameMs: 1000 / 90, scale: 1,
    budget: { fetchesWorst: 28, fetchesTypical: 20, draws: 6, textureMB: 75 },
  },
};

/** The default tier: phones and tablets 'phone', everything else 'medium'. */
export const defaultTier = (small: boolean): SurfaceTier => (small ? 'phone' : 'medium');

/**
 * The layers that can be switched off one at a time (space.surface.layers),
 * in the order the bench tries them, with what each is.
 */
export const SURFACE_LAYERS = {
  detail: 'close-range ground detail (render/grounddetail.ts)',
  rocks: 'rocks and boulders (render/rockfield.ts)',
  blobs: "rocks' soft contact shadows",
  shipShadow: "the flown ship's shadow map (render/shadows.ts)",
  terrainShadows: "the terrain's own shadows (render/terrainshadow.ts)",
  casters: "rocks' and bases' shadow map (render/castershadows.ts)",
  scrub: 'bushes (render/scrub.ts)',
  haze: "the air's haze on the ground (render/groundcover.ts)",
  macro: 'the broad patchy tone (render/groundtone.ts)',
  surge: 'regolith lighting and the opposition surge (render/regolith.ts)',
  bounce: 'light bounced from the sunlit ground round about (render/lightmath.ts)',
  planetshine: 'light from the brightest nearby world (render/lightmath.ts)',
  meter: 'exposure metered from the screen by day, opened for planetshine by night (render/fx.ts)',
  bloom: 'bloom (render/fx.ts)',
} as const;
export type SurfaceLayer = keyof typeof SURFACE_LAYERS;
export const LAYER_NAMES = Object.keys(SURFACE_LAYERS) as SurfaceLayer[];

// ---------------------------------------------------------------------
// The governor
// ---------------------------------------------------------------------

/** Render-scale rungs, times the tier's own scale. */
export const SCALE_LADDER = [1, 0.9, 0.8] as const;
/** Seconds over target before stepping down; with headroom before stepping up. */
export const HOLD_DOWN = 3, HOLD_UP = 10;
/** Over: GPU time above this share of the frame (the rest is the CPU's and the compositor's); frame time above this share of the target. */
export const GPU_OVER = 0.92, FRAME_OVER = 1.15;
/** Headroom: GPU time under this share of the target, scaled down by the rung's pixel share (the next rung up costs that much more). */
export const GPU_ROOM = 0.7;

export interface GovernorInput {
  /** This frame's wall time, ms. */
  dtMs: number;
  /** The GPU's time for the latest frame measured, ms; null where there are no timer queries. */
  gpuMs: number | null;
  /** The close-up ground is drawn (the governor only steps down there). */
  surface: boolean;
}

export class FrameGovernor {
  /** Rung on SCALE_LADDER. */
  rung = 0;
  on = true;
  /** Frame time smoothed, ms; the display's frame interval as seen (fastest frames). */
  frameMs = 0;
  displayMs = 0;
  private over = 0;
  private room = 0;
  /** After a step up that failed, wait this many times HOLD_UP before the next. */
  private backoff = 1;
  private lastUpAt = -Infinity;
  private clock = 0;
  private recent: number[] = [];

  constructor(public targetMs: number) {}

  /** The render scale's factor now (times the tier's scale). */
  get factor(): number {
    return SCALE_LADDER[this.rung];
  }

  /** One frame. Returns -1 (stepped down), 1 (stepped up) or 0. */
  step(inp: GovernorInput): -1 | 0 | 1 {
    const dt = Math.min(250, Math.max(0, inp.dtMs));
    this.clock += dt / 1000;
    if (!(dt > 0)) return 0;
    // Hitches (a patch or texture made on the main thread) are not the GPU's: they count as a normal frame.
    const dtc = Math.min(dt, 3 * Math.max(this.targetMs, this.displayMs || this.targetMs));
    this.frameMs = this.frameMs ? this.frameMs + (dtc - this.frameMs) * 0.05 : dtc;
    this.recent.push(dt);
    if (this.recent.length > 240) this.recent.shift();
    if (this.recent.length >= 30) {
      const s = [...this.recent].sort((a, b) => a - b);
      this.displayMs = s[Math.floor(s.length * 0.1)];
    }
    if (!this.on) return 0;
    const t = dt / 1000;
    const gpu = inp.gpuMs;
    const target = Math.max(this.targetMs, gpu === null ? this.displayMs * 0.98 : 0);
    const isOver = gpu !== null ? gpu > GPU_OVER * this.targetMs : this.recent.length >= 30 && this.frameMs > FRAME_OVER * target;
    const next = SCALE_LADDER[this.rung - 1];
    const share = next ? (next / this.factor) ** 2 : 1;
    const hasRoom = gpu !== null ? gpu * share < GPU_ROOM * this.targetMs : this.frameMs < 1.03 * target;
    this.over = isOver && inp.surface ? this.over + t : 0;
    this.room = !isOver && hasRoom ? this.room + t : 0;
    if (this.over >= HOLD_DOWN && this.rung < SCALE_LADDER.length - 1) {
      // A step up that fails soon after: wait longer before trying again.
      if (this.clock - this.lastUpAt < HOLD_UP) this.backoff = Math.min(16, this.backoff * 2);
      this.rung++;
      this.over = this.room = 0;
      return -1;
    }
    if (this.rung > 0 && this.room >= HOLD_UP * (gpu === null ? this.backoff : 1)) {
      this.rung--;
      this.over = this.room = 0;
      this.lastUpAt = this.clock;
      return 1;
    }
    if (this.clock - this.lastUpAt > 6 * HOLD_UP) this.backoff = 1;
    return 0;
  }

  reset(targetMs = this.targetMs): void {
    this.targetMs = targetMs;
    this.rung = 0;
    this.over = this.room = 0;
    this.backoff = 1;
  }
}

// ---------------------------------------------------------------------
// The bench
// ---------------------------------------------------------------------

export interface BenchSample {
  /** Frame wall time, ms. */
  dt: number;
  /** GPU ms (latest resolved), or null. */
  gpu: number | null;
  /** CPU ms spent submitting the main view. */
  cpu: number;
}
export interface BenchStat {
  frames: number;
  /** Median frame time, ms, and the frame rate it gives. */
  frameMs: number;
  fps: number;
  /** 95th percentile frame time, ms. */
  p95: number;
  /** Mean GPU ms (null: no timer queries), mean CPU submit ms. */
  gpuMs: number | null;
  cpuMs: number;
}

const median = (a: number[]) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Sum up a run of frames. */
export function benchStat(samples: readonly BenchSample[]): BenchStat {
  const dts = samples.map((s) => s.dt);
  const gpus = samples.map((s) => s.gpu).filter((g): g is number => g !== null && Number.isFinite(g));
  const s = [...dts].sort((a, b) => a - b);
  const frameMs = median(dts);
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  return {
    frames: samples.length,
    frameMs: r3(frameMs),
    fps: Math.round((10 * 1000) / frameMs) / 10,
    p95: r3(s[Math.min(s.length - 1, Math.floor(0.95 * s.length))] ?? NaN),
    gpuMs: gpus.length ? r3(gpus.reduce((a, b) => a + b, 0) / gpus.length) : null,
    cpuMs: r3(samples.reduce((a, b) => a + b.cpu, 0) / Math.max(1, samples.length)),
  };
}

export interface BenchRow extends BenchStat {
  /** 'all' for every layer on, else the layer switched off. */
  layer: string;
  /** What switching it off saved against 'all', ms (GPU where measured, else frame time): the layer's cost. */
  costMs: number | null;
}

/** The rows of a bench: 'all' first, then each layer off, with its cost against 'all'. */
export function benchRows(all: BenchStat, off: readonly { layer: string; stat: BenchStat }[]): BenchRow[] {
  const cost = (s: BenchStat): number | null => {
    if (all.gpuMs !== null && s.gpuMs !== null) return Math.round((all.gpuMs - s.gpuMs) * 1000) / 1000;
    if (Number.isFinite(all.frameMs) && Number.isFinite(s.frameMs)) return Math.round((all.frameMs - s.frameMs) * 1000) / 1000;
    return null;
  };
  return [{ layer: 'all', ...all, costMs: 0 }, ...off.map((o) => ({ layer: o.layer, ...o.stat, costMs: cost(o.stat) }))];
}

// ---------------------------------------------------------------------
// Expected instance counts (the headless budgets)
// ---------------------------------------------------------------------

/**
 * Rocks drawn round an eye at `height` m over flat ground with `density` rocks
 * per m^2 over 0.3 m, by the size law of sim/rockfield.ts (N(>D) = A (D /
 * 0.3)^-2.5, 0.3-14 m) and the reach a size is drawn to (`reach`, m): the
 * expected number, by level of detail (near, mid, far as render/rockfield.ts
 * NEAR_LOD: within 30 + 25 D, within three times that, beyond).
 */
export function expectedRocks(
  density: number, height: number, reach: (size: number) => number, nearLod: (size: number) => number,
): { near: number; mid: number; far: number; total: number } {
  const out = { near: 0, mid: 0, far: 0, total: 0 };
  const steps = 400, lo = Math.log(0.3), hi = Math.log(14);
  for (let k = 0; k < steps; k++) {
    const a = Math.exp(lo + ((hi - lo) * k) / steps), b = Math.exp(lo + ((hi - lo) * (k + 1)) / steps);
    const n = density * ((a / 0.3) ** -2.5 - (b / 0.3) ** -2.5); // per m^2 in [a, b)
    const D = Math.sqrt(a * b);
    const disc = (r: number) => Math.PI * Math.max(0, r * r - height * height);
    const L = reach(D), n1 = Math.min(L, nearLod(D)), n2 = Math.min(L, 3 * nearLod(D));
    out.near += n * disc(n1);
    out.mid += n * (disc(n2) - disc(n1));
    out.far += n * (disc(L) - disc(n2));
  }
  out.total = out.near + out.mid + out.far;
  return out;
}
