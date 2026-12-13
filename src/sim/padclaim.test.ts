// The landing autopilot and NPC traffic at a base: she only ever takes an empty
// pad, and the pad she takes is held for her (owner, 2026-12-13: the Packet came
// down at Fairlead Strand on a pad a Fairlead Lighterage lighter stood on).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SOL } from './sol';
import { System, type Body } from './system';
import { MIDBAY, PACKET_GEAR, TOUCHDOWN, baseAt, offsetLatLon, bodyFrame, padAt, pointFrame, type Ground, type SurfaceSite } from './surface';
import { systemSites, siteMarket, type GeneratedSite } from './worldground';
import { addSites, createEconomy } from './trade';
import { Traffic, solPorts } from './traffic';
import { CLAIM_CLEAR, WORK, padReserve, type Harbour, type Stay } from './harbour';
import { NearField, PAD_SPAN } from './nearfield';
import { groundSpot, stepAt } from './porttrack';
import { PAD_USE, PARKED, SurfacePilot, choosePad, noFreePad, padFor, padTaken, parkedAt } from './surfacepilot';
import { elementsFromState, vec3, type Vec3 } from './kepler';
import { qFromAxes } from './quat';
import { Ship } from './ship';
import { heightMapGround, registerSites, sitesOn } from './landings';
import { installedHeightMap } from './testmaps';

const DAY = 86400, HOUR = 3600, YEAR = 365.25 * DAY;
const T0 = 26 * YEAR;
const FAIRLEAD = 'mars-b1';

let bases: GeneratedSite[];
let site: SurfaceSite;
beforeAll(() => {
  bases = systemSites({ defs: SOL });
  registerSites(bases);
  site = bases.find((b) => b.id === FAIRLEAD)!;
});
const saved = PAD_USE.others;
const savedFree = PAD_USE.freeIn;
afterAll(() => { PAD_USE.others = saved; PAD_USE.freeIn = savedFree; delete PARKED[FAIRLEAD]; });

function world(t = T0) {
  const sys = new System(SOL);
  sys.update(t);
  const econ = createEconomy();
  addSites(econ, bases.map((b) => siteMarket(b, SOL)));
  const traffic = new Traffic({ sys, ports: solPorts(sys, [MIDBAY, ...bases]), econ: () => econ, t });
  const near = new NearField(traffic);
  let now = t;
  // As main.ts wires it: the pads NPC ships hold (or are due on) count as taken.
  PAD_USE.others = (s, pad) => {
    const n = near.padHolder(s.id, s.pads.indexOf(pad), now);
    return n ? `the ${n.name}` : null;
  };
  PAD_USE.freeIn = (s, pad) => { const a = near.padFreeAt(s.id, s.pads.indexOf(pad), now); return a === null ? null : a - now; };
  return { sys, traffic, near, at: (x: number) => { now = x; sys.update(x); } };
}

const unit = (a: Vec3) => { const m = Math.hypot(a.x, a.y, a.z); return vec3(a.x / m, a.y / m, a.z / m); };
const cross = (a: Vec3, b: Vec3) => vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

/** A Packet in a circular eastward orbit `height` up, `short` rad short of (lat, lon). */
function packetOver(body: Body, lat: number, lon: number, height: number, short: number, t: number, ground: Ground | null): Ship {
  const f = bodyFrame(body, t), up = pointFrame(body, lat, lon, 0, t).up;
  const e = unit(cross(f.z, up));
  const ro = body.def.radius + height, vc = Math.sqrt(body.def.mu / ro);
  const c = Math.cos(-short), s = Math.sin(-short);
  const r = vec3((up.x * c + e.x * s) * ro, (up.y * c + e.y * s) * ro, (up.z * c + e.z * s) * ro);
  const v = vec3((-up.x * s + e.x * c) * vc, (-up.y * s + e.y * c) * vc, (-up.z * s + e.z * c) * vc);
  const ship = new Ship(body, elementsFromState(r, v, body.def.mu, t), t);
  ship.groundOf = (b: Body) => (b === body ? ground : null);
  ship.obstacle = parkedAt;
  const n = unit(v), ru = unit(r), side = cross(ru, n);
  ship.q = qFromAxes(n, side, cross(n, side));
  return ship;
}

/**
 * The first time (every 10 min over `days`, the harbour active as while she is at Mars) at which some pad of
 * Fairlead is held by an NPC ship now or within PAD_SPAN, and `also` holds; the harbour is left at that time
 * (asking about an earlier time later would read stays it has since let go). -1 if none.
 */
function firstBusy(h: Harbour, near: NearField, from: number, days: number, also: (t: number) => boolean = () => true): number {
  for (let t = from; t < from + days * DAY; t += 600) {
    near.harbours.setActive([h.port.id], t);
    if (site.pads.some((_p, k) => near.padHolder(FAIRLEAD, k, t)) && also(t)) return t;
  }
  return -1;
}

describe('pads at a base with NPC traffic', () => {
  it('Fairlead has NPC ships on its pads, and choosePad never picks one they hold', () => {
    const { sys, near, at } = world();
    const h = near.harbours.harbour(FAIRLEAD);
    expect(h.ships.length).toBeGreaterThan(5);
    const mars = sys.get('mars');
    let busy = 0, checked = 0;
    for (let t = T0; t < T0 + 6 * DAY; t += 1800) {
      at(t);
      const ship = packetOver(mars, site.lat, site.lon, 400e3, 1.5, t, null);
      const pad = choosePad(site, ship, mars);
      const held = site.pads.filter((_p, k) => near.padHolder(FAIRLEAD, k, t));
      if (held.length) busy++;
      if (!pad) { expect(held.length).toBe(site.pads.length); continue; }
      const k = site.pads.indexOf(pad);
      expect(h.usedBy(k, t - 600, t + PAD_SPAN), `t=${t}`).toBeNull();
      checked++;
    }
    expect(busy).toBeGreaterThan(10); // not vacuous: pads are often in use
    expect(checked).toBeGreaterThan(100);
  });

  it('a claimed pad is never given to an NPC (nor a spot inside her footprint), the one due on it is moved, and a restart keeps it', () => {
    const { near } = world();
    const h = near.harbours.harbour(FAIRLEAD);
    near.harbours.setActive([FAIRLEAD], T0);
    // A time when pad k is free now but an NPC is due on it within the day.
    let tc = -1, k = -1, due: Stay | null = null;
    for (let t = T0; t < T0 + 10 * DAY && tc < 0; t += 600) {
      near.harbours.setActive([FAIRLEAD], t);
      site.pads.forEach((_p, j) => {
        if (tc >= 0 || h.usedBy(j, t - 600, t + 600)) return;
        const later = h.usedBy(j, t + 2 * HOUR, t + DAY);
        if (later) { tc = t; k = j; due = later; }
      });
    }
    expect(tc).toBeGreaterThan(0);
    near.setPadClaim({ portId: FAIRLEAD, pad: k }, tc);
    expect(h.claims.some((c) => c.berth === k)).toBe(true);
    expect(due!.spot).not.toBe(k);
    // Over the next days, as the harbour looks ahead (and restarts after a big warp), nobody is given pad k or a spot near it.
    const pk = groundSpot(site.pads, k);
    const clean = () => {
      for (const st of h.stays) {
        if (st.D <= tc || st.spot < 0) continue;
        // Where she is from the claim on: her first spot (while it is hers), and her place on the hard standing.
        const held = [...(st.spotUntil > tc ? [st.spot] : []), ...(st.rest >= 0 ? [st.rest] : [])];
        for (const j of held) {
          const sp = groundSpot(site.pads, j);
          expect(j).not.toBe(k);
          expect(Math.hypot(sp.east - pk.east, sp.north - pk.north)).toBeGreaterThanOrEqual(CLAIM_CLEAR);
        }
      }
    };
    for (let t = tc; t < tc + 3 * DAY; t += 1800) { near.harbours.setActive([FAIRLEAD], t); clean(); }
    near.harbours.setActive([], tc + 3 * DAY);
    near.harbours.setActive([FAIRLEAD], tc + 5 * DAY); // restart
    clean();
    // Let go: the pad is given out again.
    near.setPadClaim(null, tc + 5 * DAY);
    expect(h.claims.length).toBe(0);
    let given = false;
    for (let t = tc + 5 * DAY; t < tc + 15 * DAY && !given; t += 3 * HOUR) { near.harbours.setActive([FAIRLEAD], t); given = !!h.usedBy(k, t, t + DAY); }
    expect(given).toBe(true);
  });

  it('a claim made while the harbour is not active is held when it becomes active', () => {
    const { near } = world();
    const h = near.harbours.harbour(FAIRLEAD);
    near.setPadClaim({ portId: FAIRLEAD, pad: 0 }, T0);
    near.harbours.setActive([FAIRLEAD], T0 + 600);
    for (let t = T0 + 600; t < T0 + 3 * DAY; t += 3600) {
      near.harbours.setActive([FAIRLEAD], t);
      expect(h.usedBy(0, T0 + 600, Infinity)).toBeNull();
    }
  });

  it('every pad taken: no pad, and a refusal naming what holds each', () => {
    const { sys, near, at } = world();
    const h = near.harbours.harbour(FAIRLEAD);
    const t = firstBusy(h, near, T0, 10);
    at(t);
    // The pads the NPCs leave free: parked shuttles there for the test.
    PARKED[FAIRLEAD] = {};
    try {
    for (const [k, p] of site.pads.entries()) if (!near.padHolder(FAIRLEAD, k, t)) PARKED[FAIRLEAD][p.id] = 'a test shuttle';
    const mars = sys.get('mars');
    const ship = packetOver(mars, site.lat, site.lon, 400e3, 1.5, t, null);
    expect(choosePad(site, ship, mars)).toBeNull();
    const pick = padFor(site, ship, mars, site.pads[0].id);
    expect('refusal' in pick).toBe(true);
    const msg = noFreePad(site);
    expect(msg).toMatch(/^No free pad at /);
    const npc = site.pads.findIndex((_p, k) => near.padHolder(FAIRLEAD, k, t));
    expect(msg).toContain(near.padHolder(FAIRLEAD, npc, t)!.name);
    expect(msg).toMatch(/a pad frees in about \d+ (min|h)$/); // the NPC's pad, when she has done her work
    } finally { delete PARKED[FAIRLEAD]; }
  });

  it('asked for a pad an NPC holds: another free pad, saying why', () => {
    const { sys, near, at } = world();
    const h = near.harbours.harbour(FAIRLEAD);
    const t = firstBusy(h, near, T0, 10);
    at(t);
    const mars = sys.get('mars');
    const ship = packetOver(mars, site.lat, site.lon, 400e3, 1.5, t, null);
    const takenK = site.pads.findIndex((_p, k) => near.padHolder(FAIRLEAD, k, t));
    const pick = padFor(site, ship, mars, site.pads[takenK].id);
    if ('refusal' in pick) throw new Error(pick.refusal);
    expect(pick.pad.id).not.toBe(site.pads[takenK].id);
    expect(padTaken(site, pick.pad)).toBeNull();
    expect(pick.note).toMatch(new RegExp(`Pad ${site.pads[takenK].id} has the .* on it: landing on pad ${pick.pad.id} instead`));
    // A free pad asked for is taken as asked.
    const free = padFor(site, ship, mars, pick.pad.id);
    expect('pad' in free && free.pad.id === pick.pad.id && free.note === null).toBe(true);
  });

  it('pads and hard standing lie far enough apart that an NPC beside her pad is outside her gear', () => {
    for (const b of bases) {
      const P = b.pads;
      for (let k = 0; k < P.length; k++) {
        for (let j = 0; j < P.length + 60; j++) {
          if (j === k) continue;
          const a = groundSpot(P, k), s = groundSpot(P, j);
          // Her gear plus the biggest NPC lander's half-width (a 40 m lighter's base: 20 m) plus margin.
          expect(Math.hypot(a.east - s.east, a.north - s.north), `${b.id} ${k}/${j}`).toBeGreaterThan(P[k].radius + PACKET_GEAR.span + 60);
        }
      }
    }
  });
});

describe('NPC ships at a base: pads only for their work, and a reserve for the player', () => {
  it('over 30 days at every base, NPCs never use the reserved pads, so all pads are never full', () => {
    const { near } = world();
    for (const b of bases.filter((x) => near.traffic.ports.some((p) => p.id === x.id))) {
      const h = near.harbours.harbour(b.id);
      const P = b.pads.length, R = padReserve(P);
      let samples = 0, full = 0, onPad = 0;
      for (let t = T0; t < T0 + 30 * DAY; t += 1800) {
        near.harbours.setActive([b.id], t);
        samples++;
        const held = b.pads.filter((_p, k) => near.padHolder(b.id, k, t)).length;
        if (held === P) full++;
        onPad += held;
        for (let k = P - R; k < P; k++) expect(h.usedBy(k, t - DAY, t + DAY), `${b.id} pad ${k + 1}`).toBeNull();
      }
      if (b.id === FAIRLEAD) console.log(`Fairlead, 30 days: all ${P} pads full ${full} of ${samples} samples (was ~40% before the reserve); mean pads in NPC use ${(onPad / samples).toFixed(2)}`);
      expect(full).toBe(0);
    }
  });

  it('a long stay lands on a pad, works there, hops to the hard standing and sails from it; a pad never holds her longer than her work', () => {
    const { near } = world();
    const h = near.harbours.harbour(FAIRLEAD);
    const P = site.pads.length;
    const hopped = new Set<Stay>(), straightS = new Set<Stay>();
    for (let t = T0; t < T0 + 20 * DAY; t += 1800) {
      near.harbours.setActive([FAIRLEAD], t);
      for (const st of h.stays) {
        if (st.spot < 0) continue;
        if (st.rest >= 0) {
          expect(st.spot).toBeLessThan(P);
          expect(st.rest).toBeGreaterThanOrEqual(P);
          expect(st.spotUntil - st.A).toBeLessThan(WORK[st.ship.cls] + 1800);
          const plan = h.planOf(st);
          // Continuous: each step starts where the last ended.
          const r = vec3(), v = vec3(), a = vec3(), r2 = vec3();
          for (let i = 1; i < plan.length; i++) {
            stepAt(plan[i - 1], plan[i - 1].t1, r, v, a);
            stepAt(plan[i], plan[i].t0, r2, v, a);
            expect(Math.hypot(r.x - r2.x, r.y - r2.y, r.z - r2.z)).toBeLessThan(1e-6);
            expect(plan[i].t0).toBeCloseTo(plan[i - 1].t1, 6);
          }
          expect(plan.some((s) => s.what === 'to the hard standing')).toBe(true);
          const sp = groundSpot(site.pads, st.rest);
          const last = plan[plan.length - 1];
          expect(Math.hypot(last.a.x - sp.east, last.a.y - sp.north)).toBeLessThan(1e-6); // sails from the hard standing
          expect(h.spotAt(st, st.hop - 1)).toBe(st.spot);
          expect(h.spotAt(st, st.hop + 1)).toBe(st.rest);
          hopped.add(st);
        } else if (st.spot >= P) straightS.add(st);
      }
    }
    expect(hopped.size).toBeGreaterThan(10);
    console.log(`Fairlead, 20 days: ${hopped.size} stays hopped pad to hard standing, ${straightS.size} came straight down on the hard standing`);
  });
});

describe('at a base off its pads', () => {
  it('her hard standing counts as at the base (its services), open ground beyond does not', () => {
    const P = site.pads, n = site.pads.length;
    const at = (east: number, north: number) => { const ll = offsetLatLon(site.lat, site.lon, east, north, site.groundRadius); return baseAt(ll.lat, ll.lon, 'mars', [site]); };
    for (const k of [0, n, n + 20, n + 40, n + 80]) { const sp = groundSpot(P, k); expect(at(sp.east, sp.north)?.id, `spot ${k}`).toBe(FAIRLEAD); }
    expect(at(0, 3000)).toBeNull();
  });
});

describe('flown: the Packet comes down at Fairlead among the lighters', () => {
  it('takes a pad no NPC holds, holds it, and lands softly, never near an NPC ship', () => {
    const { sys, near, at } = world();
    const h = near.harbours.harbour(FAIRLEAD);
    const mars = sys.get('mars');
    const ground = heightMapGround(mars.def, installedHeightMap('mars'));
    // A time when NPC ships stand on (or are due at) two or more pads.
    const held = (x: number) => site.pads.map((p, k) => (near.padHolder(FAIRLEAD, k, x) ? p.id : null)).filter(Boolean);
    const t = firstBusy(h, near, T0, 30, (x) => held(x).length >= 2);
    expect(t).toBeGreaterThan(0);
    const npcPads = held(t);
    at(t);
    expect(sitesOn('mars').some((s) => s.id === FAIRLEAD)).toBe(true);
    const ship = packetOver(mars, site.lat, site.lon, 400e3, 2.4, t, ground);
    const pick = padFor(site, ship, mars);
    if ('refusal' in pick) throw new Error(pick.refusal);
    expect(npcPads).not.toContain(pick.pad.id);
    const k = site.pads.indexOf(pick.pad);
    const p = SurfacePilot.land(ship, mars, { kind: 'pad', site: site.id, pad: pick.pad.id });
    near.setPadClaim({ portId: FAIRLEAD, pad: k }, t);
    // Fly as the game does; at each step, every NPC ship at Fairlead (on her port track) is kept well clear of her.
    let closest = Infinity;
    while (!p.done && ship.t - t < 12 * HOUR) {
      const gc = ship.groundClearance(ground);
      p.flyTo(ship.t + (gc < 3000 ? 1 : 60));
      if (gc > 5000) continue;
      at(ship.t);
      near.harbours.setActive([FAIRLEAD], ship.t);
      const me = vec3(mars.pos.x + ship.r.x, mars.pos.y + ship.r.y, mars.pos.z + ship.r.z);
      for (const st of h.stays) {
        if (!(ship.t >= st.A - 600 && ship.t <= st.D + 600)) continue;
        const pose = near.harbours.pose(st.ship, ship.t);
        const fp = pose.frame.pos;
        closest = Math.min(closest, Math.hypot(fp.x + pose.r.x - me.x, fp.y + pose.r.y - me.y, fp.z + pose.r.z - me.z));
      }
    }
    const td = ship.touchdown;
    console.log('Fairlead among lighters:', JSON.stringify({ pad: pick.pad.id, npcPads, kind: td?.kind, down: td?.down.toFixed(2), hours: ((ship.t - t) / 3600).toFixed(2), closestM: closest.toFixed(0) }));
    expect(p.failed).toBe('');
    expect(ship.crashed).toBe(false);
    expect(td?.kind).toBe('pad');
    expect(td?.pad?.id).toBe(pick.pad.id);
    expect(td!.down).toBeLessThanOrEqual(TOUCHDOWN.down);
    const L = ship.landed!;
    expect(padAt(L.lat, L.lon, mars.def.id, PACKET_GEAR.span, sitesOn(mars.def.id))?.pad.id).toBe(pick.pad.id);
    expect(closest).toBeGreaterThan(200);
    // No NPC is on (or due on) her pad while she stands there.
    expect(h.usedBy(k, t, ship.t + DAY)).toBeNull();
  }, 240000);
});
