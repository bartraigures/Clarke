# The Barque

An interplanetary exploration mother ship (owner, 2026-12-12: "a slightly larger interplanetary ship that has docking ports on it, so that you can dock the 2 types of lander and maybe a packet to it, and it in turn could dock with the interstellar ship"). Concept renders approved by the owner: `art/concepts/barque-hero.png`, `art/concepts/barque-ortho.png`.

## Design

180 m of open truss, from the stern forward:

| Part | Where (x, m; bow +x) | Notes |
|---|---|---|
| Three torch bells, drive block, thrust frame | -90 to -67 | Caloric torch, 10,000 km/s exhaust, as the Packet's |
| Shadow shield | -68 | 19 m across |
| Radiator wings | -66 to -30, 16 to 40 m out | Two wings in her waist plane (or four in a cross, a variant). Replace the concept's solar panels: a torch drive needs radiators, not panels |
| Four foil-wrapped propellant tanks | -62 to -30 | On the diagonals round the spine (or eight shorter ones, a variant) |
| Still hub and spinning habitat ring | -14 | 53 m across; only the ring turns |
| Three cradle frames on her back (+z) | 6, 30, 54 | Pinnace, Lighter, pinnace |
| Bow module: bridge, labs, survey kit | 68 to 90 | Radar dish, telescope, probe launcher rack; docking port at the bow tip |

Owner's choices: two pinnaces and one Lighter on open cradles outside along the spine (order pinnace, Lighter, pinnace); a small spinning habitat ring mid-ship; visible survey kit at the bow; she rides an Indiaman between stars. Changes from the render: radiators for the solar panels; the cradled ships are the game's real pinnace and Lighter (each a ship of her own, drawn on the cradle); the Lighter sits with her heat shield facing outward. No streamlining: she never lands.

Layout figures: `src/sim/barque.ts` (`BARQUE`). Model: `src/render/ships/barque.ts` (`buildBarque`, options `tanks`, `radiators`, `spokes`, `survey`, `lod`; far model `buildBarqueFar` beyond 4 km). Previews: `SHIP_PREVIEW=art/previews SHIP_PREVIEW_ONLY=barque npx vitest run src/render/ships/preview.test.ts` (`SHIP_PREVIEW_CRAFT=0` leaves the landers off).

Model budgets (near / far): 22 / 8 draw calls, about 104,000 / 1,000 triangles.

## Stats (`src/sim/shipclass.ts`, `BARQUE_FIGURES`)

| | Barque | Packet |
|---|---|---|
| Length | 180 m | 112 m |
| Dry mass | 2,600 t | 1,800 t |
| Propellant (full) | 2,640 t | 2,210 t |
| Delta-v, empty | 7,000 km/s | 8,000 km/s |
| Delta-v, all three landers fuelled and a full hold | about 6,100 km/s | |
| Delta-v, empty but full lander water (500 t) | about 6,150 km/s | |
| Acceleration, full tanks, empty | 0.5 g (26 MN) | 1 g |
| Hold | 150 t | 300 t |
| Lander water tanks | 500 t | 40 t |
| Price | 2,400,000 cr | 1,500,000 cr |
| Thrusters | 0.12 m/s², 0.015 rad/s² | 0.25, 0.06 |

Dry mass: spine and frames 500 t, ring, hub, bearing and the crew's quarters 600, tanks 260, drive, shield and thrust frame 500, radiators 250, bow module and survey kit 300, cradles 90, systems 100.

Built only at yards of stations 1.5 km across or more (`yardMinRadius`): High Dock and Port Tranquil in Sol, and the bigger generated stations; not Mars Roads. Not for hire. Bought, she comes with empty cradles.

## Habitat ring

0.35 g at the floor (26 m from her axis): 0.363 rad/s, 3.5 rpm, under the 4 rpm usually taken as comfortable. `ringRate`, `ringRpm`, `ringAngle(t)` in `sim/barque.ts`; `main.ts spinBarqueRing` turns every object named `ring` in her model (near and far). The ship herself does not turn; the ring's angular momentum is not modelled (a real ship would carry a counter-rotating mass or live with the gyroscopic stiffness).

## Cradles (`src/sim/cradles.ts`)

The Packet's single `CRADLE` is now one slot of a list per class (`SLOTS`), each with the classes it takes and its own refusal:

- Packet: one slot under the keel, a pinnace.
- Barque: slot 1 a pinnace, slot 2 the Lighter, slot 3 a pinnace. Each a collar facing up (+z) on four posts inside an open bed frame; the carried ship stands crown-down, her base out.

`FleetShip.slot` says which slot she rides. Saves keep it as `slot`; saves from before (the Packet's one cradle) have none and load with slot 0 (`Fleet.settleSlots`, which also mends a slot that no longer fits). The save version stays 5.

Per slot: buying or hiring a lander while docked puts her on the first free slot that takes her; `launch(i)` pushes her out along her slot's axis; `cradleApproach` and `cradleContact` find the nearest free slot that takes the flown lander (the Lighter now rides a cradle too: the barque's); `CradlePilot` takes a slot and the host's keep-out shape (`hostShape`: the Packet's capsule, or the barque's core, ring disc, radiator wings and the other frames); `refuelFromHost` works for any carried lander (water from the host's lander water tanks first, then her hold; the Lighter's 10 km/s drive runs on it as the pinnace's does). The fleet panel's "where" line lists a host's cradles.

She never lands: `landRefusal` (Ship `noLanding`) makes the landing autopilot refuse with the reason, and a touchdown by hand wrecks her. Lift-off rules are moot.

## Indiamen (`src/sim/carrier.ts`)

The ordinary berths stand 32 m (Meridian) and 30 m (Halcyon) out from the truss: a barque reaches 48 m from her own axis with the Lighter aboard (`BARQUE_ENVELOPE`), so she does not fit. Each Indiaman now has one frame of four **great berths**, `GREAT_ROOM` (60 m) out from the truss's face: Meridian at z 2,000 m (below the ordinary frames by more than a barque's length, above the tanks), Halcyon at z 520 m. Ports carry `great`; a ship with `greatBerth` (the barque) is offered only great berths at a carrier (`docking.ts approach`, `Fleet.freePort(st, true)`); other ships may use either. Fares are as for any ship, by mass: hers, her fittings and her landers (`main.ts passageFare` counts `carriedMass`), which ride along on their cradles.

## Thrusters and radiators

Thruster puffs (`ships/rcs.ts`) work for any ship: a model marks each bell's mouth with `markNozzle` (`ships/nozzles.ts`); `modelNozzles` reads them back and `nozzleCoeffs` works out which command channel fires which nozzle (fore/aft bells translate along her length, outboard bells translate across and pitch or yaw, tangential bells roll; channels no bell serves by those rules fall back to the bells that push or turn hardest that way). Barque, Hoy, pinnace and Lighter all puff; the Packet keeps her own table and is unchanged. One instanced mesh per ship. NPC ships do not puff yet.

Radiators (all ships) are dark grey coated panels; only their coolant tubes glow, faintly, after hard driving (`hullkit.ts radiatorHeat`, set in `main.ts` from the flown ship's drive: up over about a minute, down over five). Before, every radiator material had a constant red-orange emissive over the whole panel and the Barque's and Hoy's base colour was red-brown, which read as maroon slabs in sunlight.

## Known gaps

- Done (2026-12-12): every class has its own hull spheres (`sim/hulls.ts`; the barque 79, her ring as 30 spheres carrying its spin, so a touch against it slides at 9.5 m/s), used for stations, ring pieces and other ships (`sim/shiphit.ts`). Ships on her cradles are part of her hull.
- Done (2026-12-12): ports are given only with room for her hull beside the ships lying at the neighbouring ports (`shiphit.ts portClear`, `harbour.ts berthsClash`, DOCK_CLEAR 5 m, her roll taken as any).
- Not yet seen in a browser.

## Ideas for the survey kit (visual only for now)

- A survey action at a body: radar mapping from orbit (reveals landing sites and rock grades, `mining.ts` site grades, without landing), telescope work (comets, distant moons, exoplanet transits from a new system), and probes launched from the rack (one-way, cheap, to a body or a comet nucleus; report back after a light-time delay).
- Survey data as a trade good sold to the companies and authorities of `docs/privateer.md`.
- A crew complement on the ring (about forty) as a running cost.

## Lander water (2026-12-12)

The barque's hold is 150 t, but one Lighter takes about 160 t of water from empty and she carries up to three landers. So she has dedicated lander water tanks, 500 t, apart from the hold (owner agreed); the Packet has 40 t for her one pinnace (a fill is 37 t). Class figure `landerWater` in `src/sim/shipclass.ts` (0 for every other class).

- Kept per fleet ship (`FleetShip.water`, tonnes); saved from version 8 (older saves load with empty tanks).
- Real mass: counted in `Fleet.loadOf`, so in her acceleration and delta-v like cargo. Full, the barque has about 6,150 km/s instead of 7,000, and 0.46 g instead of 0.5.
- Bought docked at a station (or on a base's pad): station services, "Lander water" line, +10% (of capacity) or Fill, at the station's Water & Volatiles price as stock goes; stock falls and the purse pays as for a market purchase (`trade.ts landerWaterQuote`, `Fleet.fillWater`).
- `refuelFromHost` takes from these tanks first, then from Water & Volatiles in the hold; `HoldRefuel.fromTanks` and `fromHold` say how much from each. The caloric still comes from the host's own tanks.
- The fleet panel's cradles text shows "water 320/500 t".
- Hooks: `space.fleet.water(i?)` (level and capacity), `space.fleet.fillWater(tonnes?)` (default: fill).
- Tests: `src/sim/landerwater.test.ts`.
