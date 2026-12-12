# Asteroid mining and rock capture: plan

Status 2026-12-12: **stage 1a built (sim/mining.ts, ui/mining.ts, render/ships/miningrig.ts; not yet seen in a browser); stage 1b (landing on lumpy asteroids) next.** The owner asked for two things (2026-12-11): "mining of asteroids", and "capture of small asteroids with special ships" (tow a whole rock to a station or refinery). Everything below the "Owner's words" section is a proposal by Claude. Settle the open questions with the owner before building.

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
  - Rough numbers, Packet with full tanks (1,800 t dry + 2,206 t propellant, exhaust 10,000 km/s): a 20 m boulder (~8,000 t) gets about 2 km/s of Δv; Bennu (73 million t) about 300 m/s, over weeks of thrust.

- **Very large ore containers** (owner, 2026-12-12): ore goes into external containers of about **1,000 t** each (about 10 m across), clamped to the outside of the Packet, several per trip, far beyond the 300 t hold. The dredger fills them; the Packet collects and hauls them. Carrying several slows the Packet a lot, as the physics says, so prices must be retuned for thousands of tonnes per trip.

Consequence: today only spheres are landable (`landability()` in `worldground.ts` rejects every `kind: 'asteroid'` as lumpy). So stage 1 splits:
- **1a** mining gear, ore, refineries, mining panel: works wherever the ship is landed (Ceres, moons, generated worlds).
- **1b** milligravity touchdown on the lumpy asteroids (Bennu, Eros, Ida, Psyche...), matching the rendered shape. **Built 2026-12-12** (`sim/rockshape.ts`, `rockground.ts`, `rockpilot.ts`; anchors in `landings.ts`). Gravity near a rock is still a point mass: an ellipsoid or polyhedron field for Eros-like peanuts is a known follow-up.
- **1e** ore containers: buy/own containers, clamp points on the Packet (and dredger), fill by mining, unload at refineries; mass and Δv; model; retune prices for tonnes per trip.
- **1d** pushing a rock: anchored ship + body fly as one mass; the body leaves its Kepler rails and becomes a flown object (saved); despin first; then deliver whole rocks (with stage 2's boulders) to a buyer or park them in orbit.
- **1c** ship ownership (several ships, switch, save) and the dredger: model, buying one, unattended mining over time, transferring ore to the Packet.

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
