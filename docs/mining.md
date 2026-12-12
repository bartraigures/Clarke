# Asteroid mining and rock capture: plan

Status 2026-12-12: **stage 2's boulders built (sim/boulderfield.ts: fields of loose boulders, finding, hopping to, clamping and pushing them); stage 1a built (sim/mining.ts, ui/mining.ts, render/ships/miningrig.ts); 1b built (landing on lumpy asteroids); 1d built (rock grapple, clamping nose-first, pushing a whole rock: sim/grapple.ts, render/ships/grapple.ts; not yet seen in a browser), with pulsed pushing (push any way the turning rock lets her reach).** The owner asked for two things (2026-12-11): "mining of asteroids", and "capture of small asteroids with special ships" (tow a whole rock to a station or refinery). Everything below the "Owner's words" section is a proposal by Claude. Settle the open questions with the owner before building.

## Owner's words (the only fixed requirements)

- Mining of asteroids.
- Capture of small asteroids with special ships, towed to a station.
- Working craft are small (the tug was cut from 158 m to about 41 m: "the spacecraft would be a lot smaller!").
- The general rules in `CLAUDE.md` apply: real physics, open world (everything doable by hand), naval class names (the tug is a *hoy*), realistic hardware.

## Owner's decisions (2026-12-12)

- **Ore as new goods:** three ores (carbonaceous, stony, metal), bought by stations with refineries.
- **The Packet mines,** with mining gear bought and fitted at a station. No separate mining class for now.
- **Landed only:** the ship must be touched down to mine; no mining while holding station.
- **Profit about equal to trading:** slower but steady, no purchase cost; metal rocks pay best but lie far out.

- **A dredger** (new working-craft class, small): a mining ship you leave landed on a rock to dig unattended, and come back for later.
  - It **flies itself** (own drive): send it by autopilot, or switch to it and fly it by hand. So it needs **ship ownership** (several ships, switch between them), the same groundwork the tug needs.
  - **Collection:** the Packet comes back, docks or lands beside it, and moves the dredger's ore bin into its hold.
  - **No upkeep for now:** it digs until its bin is full, then waits. Wear could come later.

- **Any ship anchored to a rock can push it** (owner, 2026-12-12): once landed or clamped on an asteroid, the ship acts as a tug and moves the rock elsewhere. Real physics on the combined mass. The purpose-built tug (hoy) is just better at it (grapple, thrust, propellant).
  - **Nose-first grapple** (owner, 2026-12-12): not from the landing legs, where the drive points into the rock (the exhaust would push the rock back as hard as the anchors pull it, and blast it). The Packet fits a rock grapple at her nose (bought at yards, like the mining gear), clamps on nose-first and pushes with the drive pointing away. The hoy does the same, better.
  - Thrust must point through the combined centre of mass, or the pair turns; a spinning rock must be despun first (`despin` in `tug.ts`); anchoring holds the ship in milligravity.
  - The pair flies as one ship: mass = ship + propellant + rock; same autopilot, nodes and time warp. Rock mass from body `mu / G`.
  - Rough numbers, Packet with full tanks (1,800 t dry + 2,206 t propellant, exhaust 10,000 km/s): a 20 m boulder (~8,000 t) gets about 2,000 km/s of Δv (the earlier "2 km/s" here was a slip: the tanks are a fifth of that pair's mass); Bennu (73 million t) about 300 m/s, over weeks of thrust.

- **Very large ore containers** (owner, 2026-12-12): ore goes into external containers of about **1,000 t** each (about 10 m across), clamped to the outside of the Packet, several per trip, far beyond the 300 t hold. The dredger fills them; the Packet collects and hauls them. Carrying several slows the Packet a lot, as the physics says, so prices must be retuned for thousands of tonnes per trip.

Consequence: today only spheres are landable (`landability()` in `worldground.ts` rejects every `kind: 'asteroid'` as lumpy). So stage 1 splits:
- **1a** mining gear, ore, refineries, mining panel: works wherever the ship is landed (Ceres, moons, generated worlds).
- **1b** milligravity touchdown on the lumpy asteroids (Bennu, Eros, Ida, Psyche...), matching the rendered shape. **Built 2026-12-12** (`sim/rockshape.ts`, `rockground.ts`, `rockpilot.ts`; anchors in `landings.ts`). Gravity near a rock is still a point mass: an ellipsoid or polyhedron field for Eros-like peanuts is a known follow-up.
- **1e** ore containers: buy/own containers, clamp points on the Packet (and dredger), fill by mining, unload at refineries; mass and Δv; model; retune prices for tonnes per trip.
- **1d** pushing a rock: anchored ship + body fly as one mass; the body leaves its Kepler rails and becomes a flown object (saved); despin first; then deliver whole rocks (with stage 2's boulders) to a buyer or park them in orbit.
- **1c** ship ownership (several ships, switch, save) and the dredger: model, buying one, unattended mining over time, transferring ore to the Packet.

## Stage 1d as built (2026-12-12)

- **Rock grapple** (`sim/grapple.ts` GRAPPLE; model `render/ships/grapple.ts`): 60 t, 6,000 cr, fitted and removed at the same yards as the mining gear (`account.grapple`, a second fitting slot: the grapple is at the nose, the excavator under the keel, so both go together and their masses add in `shipLoad`). Four lattice arms carry four 4 m thrust pads with ground screws, 6 m beyond the nose tip on an 8 m circle. The push is limited by what the ground bears under the pads: 50 m2 at 200 kPa = 10 MN, a quarter of the drive's 39 MN (one figure for every rock; a real rubble pile may be weaker).
- **Which bodies:** `clampRefusal`: lumpy small bodies where the anchors' rule holds (g < 0.04 m/s2): Bennu, Apophis, Eros, Ida, Gaspra, Phobos, Deimos, and generated small asteroids. No other planet's moons, nothing with a base or a station, not Psyche, Vesta or Ceres.
- **Capture** (`judgeClamp`, measured at the pads by `Ship.noseDown`): clamps at up to 0.3 m/s in, 0.1 m/s across, within 15 deg of square to the face, turning within 0.01 rad/s of the rock, on a face up to 40 deg; anything else up to 1 m/s springs her off unharmed; 1-3 m/s damages the grapple and collar as (s - 1)^2 / 4 and rebounds; past 3 m/s she is wrecked. With no grapple a nose-first touch is still a crash.
- **Clamped state:** a `Landed` with `clamped: true` (`surface.ts settleNose`): held at the attitude she met the ground, `up` her axis reversed, `height` from the pads to her origin. `landedState` and `liftOff` handle it unchanged; letting go (`Ship.release`, key u) backs her off along her axis at 0.25 m/s (Bennu's escape speed is 0.2 m/s).
- **Autopilot:** `SurfacePilot.clamp` (mode 'clamp', saved) flies the small-rock hover guidance (`rockpilot.ts`) nose down, along the radial line through the aim or along the spin axis (`line: 'axis'`). Key 5 / "Clamp at pole" goes to `polePoint`: the nearest point to the spin axis (at the nearer pole) whose face is within 7.5 deg of square to the axis (Bennu's north pole itself is 19 deg off; the point chosen is about 17 m off the axis).
- **Pushing:** clamped, the rock's mass (`mu / G`) is counted like cargo (`applyPairLoad`: same propellant aboard, the pair's Δv by the rocket equation, accel = 10 MN / pair mass). A planned push (a `push: true` node with a fixed direction and window, set in the Manoeuvre plan's Push rows) or the hand throttle drives the pair: `Ship.advanceClamped` takes the rock's state round its parent off its rails, integrates gravity plus the gated push along her real nose (it turns with the rock; see Pulsed pushing below), and writes the osculating orbit back (`moveRock`, keeping the original as `elements0`) every frame and when the push stops. She stays clamped and rides along; the System, labels, orbit lines, landing and mining all follow the new elements. Paths (`predictPair`) and the orange live path show the pair's orbit round the rock's parent.
- **When the drive may push** (`pushRule`): only clamped nose-first (a legs-down Packet lifts off instead and never moves a rock), and with the line of thrust within `missMax` of the centre, the distance at which her attitude thrusters (1 MN at the tail) can hold the torque (about 35 m on Bennu). The thrusters' propellant for that, miss / lever of the main drive's (about 5% at Bennu's pole point), is spent too. Where she is clamped decides which ways she can push (`pushGate`), not whether. Autopilot transfers (`planLeg`) are refused while clamped; the message points to the Push way menu.
- **Figures** (full tanks, 60 t grapple; tests in `sim/grapple.test.ts`): every full-tank push takes 25.5 days at the pads' 10 MN. Bennu (73 Mt) 301 m/s, 0.136 m/s per tonne of propellant, 1 m/s in about 2 h for 7.3 t (7.7 t with the thrusters' share); Apophis (41 Mt) 536 m/s; Deimos 15 mm/s; Gaspra 12 mm/s; Eros 3.3 mm/s; Phobos 2.1 mm/s; Ida 0.5 mm/s.
- **Pulsed pushing** (added 2026-12-12, because Bennu and Apophis have no tilt in our data: their spin axis is the ecliptic normal, so a pole push is almost all out of their orbit's plane and can tilt the orbit but not raise, lower or deliver the rock):
  - *Reach.* Clamped, her nose turns with the rock and sweeps a cone about the spin axis, of half-angle `offAxis` (`PushReport`, the "reach"): 0 at a pole, 90 deg at the equator (the equatorial plane). Within `PUSH_AXIS` (5 deg) of the axis she is "polar".
  - *Window.* A push has a fixed inertial direction d and a window, +-30 deg by default (10-60, `PUSH_WINDOW`). The drive fires only while her nose's bearing round the spin axis is within the window of d's bearing (at the equator: the angle between her thrust and d). While firing, the share of thrust along d is `efficiency = n_k d_k + sin(cone) d_p sin(th)/th` (0.955 at 30 deg in the plane); the drive fires `duty = th / pi` of the time (1/6). The sideways part of every pulse is flown, not discarded. At a pole, for a d with no part across the axis, or on a rock that does not turn, there is no window: the drive fires throughout, as before. A way with under 20% of the thrust along it (`PUSH_MIN_EFFICIENCY`) is refused, saying why (e.g. prograde from Bennu's pole: about 10%, all from the orbit's 6 deg tilt).
  - *Exact under warp.* `gatedThrust` integrates her turning thrust vector over the part of each step inside the window in closed form (whole turns analytically, then the rest), so a step of any length, at any warp, gets the right impulse. Tests: the same 2-day push flown in 20 s and in 1-day frames ends 4 cm and 1.5e-10 m/s apart with identical propellant.
  - *Planned pushes* are flown in whole windows centred on d (`shapePush`): lit mid-window, the drive waits for the next window; once what is left is no more than one window gives, the last window is trimmed about the same centre. That keeps the sideways parts cancelling, which a push shorter than one turn would not otherwise do (it is piloting, not physics: every pulse is still flown as it is). `pushBudget` gives the span (first window open to last closed, after up to a turn's wait), the thrust fired, the efficiency and duty as flown. The node's Δv is what the pair gets along d. Burns save their window, first-window time and trim.
  - *Plan panel:* Push way (prograde, retrograde, radial out/in, normal, antinormal, and "along the spin axis" at a pole; each showing its share and duty, or "out of reach"), Window (+-deg), Push (Δv, 1 m/s for a new push), and a line with windows, efficiency, duty, burn time and propellant. A named way is re-resolved on the pair's orbit at the node's time until it lights; then it is fixed. `predictPair` flies the same gated, shaped push (steps no shorter than a 2,000th of the push: exact impulse per step, its timing inside the step smoothed).
  - *Hand throttle:* fires only inside the window of the Push way chosen (`Ship.pushAim`; 'auto' is the axis at a pole, else prograde): the throttle stays open, the drive lights as the nose comes round. The HUD's `hand` line shows the way, its share and duty, and IN WINDOW / opens in .. / FIRING.
  - *Clamp at equator* (Rock row; `space.grapple.clampEquator()`): `equatorPoint` takes the face within 6 deg of the equator, square within 7.5 deg to the radial line, nearest under her; she comes down the radial line, so her thrust passes through the centre (miss about 0).
  - *Figures* (tests, full tanks, 60 t grapple, clamped at the equator, 1 m/s prograde): Bennu (turn 4.3 h) window efficiency 0.950 (0.955 x the cos of prograde's 6 deg out of Bennu's equatorial plane), duty 1/6, stretched time 12.9 h; flown in 3 windows over 9.3 h after the wait for the first, 7.7 t of propellant (rocket equation with the thrusters' share: the same), 1.000 m/s along prograde and 0.105 m/s along the axis that the equator cannot cancel. Apophis (turn 30.6 h, one window gives 4.3 m/s) does it in one trimmed window of +-6.8 deg: 1.15 h of firing at 99.6%, 4.1 t, after up to 30 h for the window.
- **Saves:** version 4 adds `moved` (id, parent, orbit of every moved rock); older saves migrate to none moved; loading puts every rock back on its own orbit first, then those listed.
- **Simplifications:** the push's spin rate is taken constant over a step (true for every rock but a tidally locked moon, whose rate follows its orbit); the drawn plan smooths each step's pulses (the flight does not); the pair's orbit is the rock's centre (her mass shifts the true centre by 1 cm on Bennu); the rock's centre of mass is its centre (uniform density, not the shape's centroid); the thrusters' small sideways push on the pair is not counted; one bearing figure for all ground; a pushed rock stays on its parent's rails (no SOI hand-over: it would take a planet's flyby to need one); a tidally locked moon (Phobos) keeps facing along its new orbit rather than keeping its old spin.
- **Left for later:** despinning a rock or turning its axis (the game's bodies spin about a fixed tilted axis; `tug.ts despin` is ready when a body's attitude can change; pulsed pushing does without it, at a sixth of the speed); parking claims and selling whole rocks; the 1,000 t containers (1e); ship ownership and the hoy; per-rock regolith strength; the barycentre offset for small boulders when they come into the world.

## Stage 2 as built: boulders in the world (2026-12-12)

- **Where** (`sim/boulderfield.ts`): 240 boulders in six fields of 40, each trailing a small asteroid: Bennu (C), Apophis, Eros, Ida, Gaspra (S), Psyche (M). Each boulder is on its own heliocentric Kepler orbit with exactly its parent's period, built from the parent's state ahead of or behind it on its path plus a radial and cross-track offset and a small velocity offset, the speed then set by vis-viva for the parent's period. Equal periods make the relative motion periodic: a boulder loops round its place in the field for ever and never drifts off. Fields start at twice the parent's Hill sphere (Bennu 31 km, Apophis 21 km, Eros 1,760 km, Ida 7,800 km, Gaspra 1,870 km, Psyche 60,000 km), so the parent's own pull is left out. Reach from the parent over an orbit: Bennu 1,100 km, Apophis 1,150 km, Eros 5,800 km, Gaspra 6,700 km, Ida 18,000 km, Psyche 153,000 km. Seeded on the parent's id: the same boulders in the same places every game.
- **What**: `tug.ts makeBoulder` (density, composition in tonnes, spin), sizes 4-40 m on a cumulative law D^-2.2 (most small: medians 130-420 t a field; 98 of the 240 between 300 and 5,000 t; 13 over 5,000 t; the largest 32,000 t). Spins log-normal round 20 minutes, about a fixed random axis. **No tumblers** (the game's bodies cannot tumble; tug.ts's tumblers are left out). The shape is drawn and stood on as for every lumpy rock (`rockshape.ts`, seeded on the id).
- **As bodies**: kind `asteroid`, parent the Sun, id `bd-<parent>-NN`, name e.g. "Bennu b07", `rock` its type, `frame: 5000`. main.ts makes bodies (model, label; no orbit line until moved) only of the nearest twelve within 10,000 km, plus any targeted, clamped to, focused, moved, or holding a fleet ship; the rest stay plain data and come and go as she moves (a scan twice a second). A boulder named by a save or by a fleet ship's place is made a body on demand (`bodyById`, the save's `find`). Boulders are not in the Go to menu.
- **Frames** (`BodyDef.frame`, `system.ts sphereOfInfluence`, `Ship.changeFrame`): a boulder's Laplace sphere is metres, too small for the clamping pilot's 200 m hover. It gets a 5 km working frame instead, entered only on request (the clamp commands), never by a ship passing by: `findEvent` and `rehome` skip it. Within 5 km the Sun's tide relative to the rock is under 1e-9 m/s^2, under a centimetre over an hour's approach. Letting go of a boulder puts her back round the Sun at once.
- **findEvent fix** (`ship.ts firstEncounter`): the encounter search stepped by gap / (sum of both speeds round the Sun), a few seconds a step for a ship holding station in a field near Bennu, so 400 ms (400,000 steps) for each event search. It now also takes the step from the actual speed between the two, s, and the most both pulls towards the parent can change it, A: in time h they close at most s h + A h^2 / 2. Still rigorous; holding station by a boulder now costs what it did anywhere else.
- **Finding**: the Autopilot panel's **Boulders** row (with a grapple fitted, within 100,000 km of a field): the nearest eight, with type, tonnes and distance, and **Go**. `planHop`: Lambert to a berth 300 m off the surface behind the boulder on its own orbit, flight time for the least Δv plus 10 m/s an hour (250 km: about 4 h and 35 m/s), polished by shooting (Lambert loses metres a second to cancellation over a hop of hours against an orbit of a year: 600 m off at the far end; the Newton steps bring that under a millimetre). Then `Ship.holdStation`. Round a planet or moon she first goes by the ordinary autopilot to the field's asteroid. Up to six hops.
- **Clamping**: the Rock row (and key 5, `space.grapple.clampHere()`) acts on a boulder within 5 km of her (`rockAtHand`): into its frame, then the existing clamping pilot, which flies in the turning frame and so matches the spin. Refused, saying why, if hovering over it would need more than half her thrusters just to go round with it (`spinRefusal`): the hoy (0.126 m/s^2, pads 23 m ahead) follows 31-35 of each field's 40, the Packet 32-38.
- **Pushing**: unchanged (pole push or pulsed pushing, `advanceClamped`, `moveRock`), now with the boulder's mass. **Tow vs push:** tug.ts has no tow mode distinct from a push: its `towAccel` / `towShipParams` are the clamped pair driven by the tug's drive, which is exactly the grapple's push. A tethered tow (ship ahead on a line, drive exhaust past the rock) would be a different machine with its own dynamics and is not built.
- **Figures** (rocket equation on the pair, full tanks, 60 t grapple; tests in `sim/boulderfield.test.ts`): the hoy (150 t dry, 300 t water at 120 km/s, 4 MN) with 100 t: 81 km/s at 6.6 m/s^2; 300 t: 56 km/s, 4.9; **1,000 t: 26.6 km/s at 2.65 m/s^2**; 3,000 t: 10.7 km/s, 1.14; 10,000 t: 3.5 km/s, 0.38; 100,000 t: 359 m/s, 0.04 (Bennu: 0.5 m/s). The Packet (10 MN at the pads) with 1,000 t: 5,700 km/s at 1.97 m/s^2. (The brief's "tens of m/s for 1,000 t" was an underestimate by a factor of about a thousand: the hoy's own mass is a fifth of the pair's.) A 20 m/s push on a 1,000 t boulder in the tests: the rock's velocity changes by 20 m/s to 0.5%, along the axis, for the propellant the rocket equation gives.
- **Saving**: moved boulders go in the save's `moved` list like any rock (no new version: the save's `find` brings a named boulder into the world before the list is applied). The hop in progress (the Boulders row's target) is not saved: its burns are, but after a reload she does not take up station at the end.
- **Left for later**: selling a boulder whole or by the tonne (its ore value at base prices is in `space.boulders.info`): no station is in heliocentric orbit, and a pushed rock keeps its parent (no SOI hand-over), so a boulder cannot yet be brought to a refinery; that needs the hand-over first. Boulders orbiting the bigger asteroids (moonlets, within their spheres); tumblers; the parent's gravity on its field; the tug.ts 4,000-boulder near-Earth population (not placed: too sparse to meet); boulders as landing hazards; despinning.

## Physics rules for every mining stage (owner: "always keep in mind the physics must be real")

The only fiction is caloric fuel. Everything else is real:
- **Mass is conserved:** ore, containers, gear and pushed rocks all add their real mass; acceleration and Δv follow from the rocket equation.
- **Rates come from physics:** extraction from excavation power and the specific energy of each rock type; the derivation is written in the code.
- **Milligravity is real:** on small rocks a ship weighs almost nothing, escape speed is walking pace, and an unanchored ship drifts off; spinning rocks have real centrifugal and Coriolis effects at the surface.
- **Pushing rocks:** thrust off the combined centre of mass turns the pair; spin has to be removed with real torque and propellant.
- **No instant actions:** loading, transfers and despinning take the time the physics implies; time warp gives the same result as real time.

## Stage 1a as built

- Ores: `carbonore` (75 cr/t base; 34 before the 2026-12-12 economy retune), `stonyore` (13.5; was 2.2), `metalore` (220; was 55), bought only by refineries, sold by none. Refineries: Port Tranquil (stony, carbon-rich), Mars Roads (stony, metal), frontier stations of barren/hot worlds (all three) and icy worlds (stony, metal). No refinery buys the ore its own world gives in plenty at a high price.
- Rate: `rate = eta P / (e_dig / grade + e_crush + g h)`, P = 300 kW, eta = 0.35, e_dig C 3 / S 12 / V 15 / M 300 kJ/kg, e_crush C 4 / S 35 / V 40 / M 0 kJ/kg, h = 40 m. At grade 1: C 54, S 8, M 1.3 t/h. Grade 0.3-1.0 per 2 km cell.
- Balance (mining.test.ts), after the 2026-12-12 retune of the economy (trading had paid about a tenth of what the owner wanted): trading High Dock and Port Tranquil on Economy earns ~2,300 cr/day on a steady 25,000 cr purse (950 on 10,000, 6,800 on 100,000); mining trips at mean grade earn 2,300-2,650 cr/day (Moon stony to Tranquil, Mars stony to Mars Roads, Ceres carbon-rich to Tranquil, Psyche metal to Mars Roads). Ore is now dear for raw rock (carbon-rich ~100 cr/t realised against water's ~15) because a 300 t hold is small; the 1,000 t ore containers (1e) should bring ore prices back down. `miningCycle` takes `tonnes` a trip, for retuning when ore containers come.
- Ore stores (`OreStore`): mining fills stores in turn; the hold is the only one now. An external ore container is another store (its own room and put), and its mass and contents go into `shipLoad`.
- 1b caution: Phobos and Deimos are C-type next to Mars Roads, but Mars Roads buys no carbon-rich ore, so they still need the trip to Port Tranquil.

## What already exists

| Piece | Where | State |
|---|---|---|
| 13 real asteroids, plus Ceres and other dwarf planets | `src/sim/minor.ts` | On real JPL orbits, lumpy shapes (`render/boulders.ts`). **No spectral or composition type recorded.** |
| Station holding beside any body | `Ship.holdStation(body, behind, circle)` in `src/sim/ship.ts` | Works; the autopilot uses it at stations. |
| Landing on small bodies | `src/sim/surface.ts`, `surfacepilot.ts` | Works on Ceres; untested on km-sized rocks with milligravity. |
| Market goods | `src/sim/trade.ts` | `water` (14 cr/t), `structural` (40), `alloys` (85), `rareearths` (650). **No "ore" good.** |
| Cargo mass slowing the ship | `src/sim/loading.ts` (`applyCargo`, `loadedFigures`) | Works. Packet: 1,800 t dry, 300 t hold (`PACKET_DRY_MASS`, `PACKET_HOLD_TONNES`). |
| 4,000 small boulders (3–60 m), types C/S/M, orbit families, spin and tumbling, composition in tonnes | `src/sim/tug.ts` (`generateBoulders`, `BoulderField`, `COMPOSITION`) | Built and tested; **not in the game world**. |
| Tug spec, clamping rules, despinning, towing Δv, multi-tug teams, delivery estimate | `src/sim/tug.ts` (`TUG`, `CLAMP`, `clampCheck`, `despin`, `towAccel`, `propellantFor`, `tugTeam`, `planDelivery`) | Built and tested; **not wired in**. |
| Tug model, 41 m with grapple arms | `src/render/ships/tug.ts` | Rebuilt 2026-12-12; **never seen rendered in the browser**. |

Composition in `tug.ts` (fractions: volatiles, silicates, iron-nickel, platinum group):
C (carbon-rich) 0.15 / 0.73 / 0.12 / 2e-6 · S (stony) 0.005 / 0.84 / 0.155 / 4e-6 · M (metal) 0.001 / 0.12 / 0.879 / 25e-6.

## Proposed stage 1: mining from the Packet

Goal: fly to an asteroid, hold station or land on it, run mining gear, fill the hold with ore, sell it.

1. **Rock types for the named asteroids.** Add a `type: 'C' | 'S' | 'M'` (and perhaps V for Vesta) to `minor.ts`, from their real spectral classes (Psyche metal, Bennu and Hygiea carbon-rich, Eros and Ida stony, and so on). Generated systems' asteroids get seeded types.
2. **Ore goods.** Proposal: three new goods, `ore-carbonaceous`, `ore-stony`, `ore-metal`, cheap per tonne and bulky, bought by stations with refineries; or simpler, mined material converts straight into existing goods (`water`, `alloys`, `rareearths`) at a refining loss. *Open question.*
3. **Mining gear.** A fitted module bought at a station (cost, mass). Proposal: works only when landed or holding within about 50 m; extraction rate in tonnes per hour, slower on harder rock; uses power or a little caloric. Shown on the Packet model as a boom or drill head.
4. **Yield.** Each asteroid's composition by type; a seeded richness per site so prospecting matters. Optional later: a prospecting scan.
5. **UI.** A "Mine" panel or key while landed or holding: rate, hold filling, estimated value at the nearest buyer. Cargo mass updates acceleration through `applyCargo`.
6. **Selling.** Through the normal market; prices move with stock as for other goods, so flooding one station drops the price.
7. **Tests** in `src/sim/`: yields, rates, hold limits, mass and Δv effects, save and load.

Rough size: one agent-sized job (sim + UI + small model addition), plus a browser check.

## Proposed stage 2: catching rocks with a tug (hoy)

Goal: a second, small ship that catches a whole boulder, despins it and tows it to a station that buys it whole.

1. **Ship ownership.** The player owns more than one ship; switch between them; the tug can be bought, and possibly carried by or docked at a station. Saves must hold several ships. (Largest change: `main.ts` assumes one `ship`.)
2. **Boulders in the world.** Put `BoulderField` into the `System`: only nearby boulders become bodies; labels and Go-to entries when close; rendered with `render/boulders.ts` and the type colours.
3. **Catching.** Approach the rock's pole (`poleStation`), match its spin (`canMatchSpin`), clamp under the `CLAMP` rules (`clampCheck`), by hand or by autopilot, like docking.
4. **Despinning and towing.** `despin` and `towAccel` / `propellantFor` with the rock's mass; the joined pair flies as one ship with combined mass, using the normal autopilot and manoeuvre nodes.
5. **Delivery and payment.** A station buys the rock by tonnes and composition; or the rock is parked in orbit as a claim.
6. **Teams.** `tugTeam(n)` for rocks too big for one tug (later).

Rough size: two or three agent jobs; ownership first.

## Open questions for the owner

- Ore as new goods, or straight into existing goods?
- Can the Packet mine at all, or only purpose-built mining ships (a new class)?
- Must the ship land to mine, or can it mine while holding station?
- How profitable should mining be compared with trading?
- Stage 2: is a second owned ship wanted now, or should the tug be a hired service first?
