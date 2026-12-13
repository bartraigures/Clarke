# Jupiter: heavy landers and cloud stations: plan

Status 2026-12-13: **plan only, nothing built.** This is the Jupiter part of `docs/giants.md` (stages G1, G5 and G6), worked out further for the owner's request. Figures marked *(game)* come from a throwaway script on the game's own air table (`aero.ts airOf`) and heating law; the rest are textbook values (CHECK each one when its stage is built).

**Owner (2026-12-13):** "heavy landers for cloud stations in Jupiter's atmosphere. And very large cloud stations in Jupiter. Multiple nodes with living habitats in between. Beautifully textured and beautiful views of Jupiter's clouds inside."
**Already decided** (`docs/giants.md`): the Jupiter craft is a strong torch class called **tender**; radiation is shown on a dial only (no harm); floating stations Venus first (built: Leeway Float), then the giants.

## Summary

- **No ship in the game can leave Jupiter's air today.** Gravity at the clouds is 2.4 g; climbing to orbit needs about 38-44 km/s. The Lighter cannot even hover there. A reaction drive at 10 km/s would need a mass ratio of about 80: impossible.
- **The tender** is a heavy lander with a **two-mode caloric drive**: the torch (10,000 km/s) for the descent and the climb (about 4 t of water each way), and hydrogen at 10 km/s ("wet mode") within 30 km of a station, so the torch's plume never touches it. The station refuels her hydrogen from the air. Size (since 2026-12-13, the Lighter's design half as big again): 60 m tall, 24 m across the base, 940 t full, 40 MN (4.3 g; 1.7 times her weight at Jupiter).
- **The cloud station** floats at about **1.2 bar**, in the clear gap between the white ammonia ceiling and the tan ammonium hydrosulphide floor. It has six buoyant **nodes** (7 hot-hydrogen envelopes each, about 770 m across) on a ring about 9 km across. Truss **spans** about 3 km long hold the nodes apart, and the habitat streets hang under them. The tender lands on **pier rings over open air**, so her plume goes down through the open middle of the ring. The station drifts east with the equatorial wind and goes round Jupiter in about 52 days.
- **All of it is generic.** Cloud decks come from each giant's temperature profile through a condensation rule. The station's level, size and drift come from its air record. So Saturn, Uranus, Neptune and generated gas giants get the same station, and no code names Jupiter.
- There are **eight stages, J0-J7**. Each one can be checked in the browser.

## 1. Physics

### Where and what the air is (game table, Jupiter; real equatorial figures in brackets)

| Pressure | Height vs 1 bar | Temperature | Density | Hot-H₂ lift | Clouds |
|---|---|---|---|---|---|
| 0.5 bar | +16 km | 148 K | 0.090 kg/m³ | 0.049 kg/m³ | ammonia ice deck 0.5-0.9 bar (white) |
| **1.2 bar** | **−4 km** | **~177 K** | **0.18** | **0.099** | **clear gap: the station** |
| 2 bar | −18 km | 202 K | 0.27 | 0.145 | NH₄SH deck 1.5-3 bar (tan, brown) |
| 5 bar | −49 km | 263 K | 0.51 | 0.28 | water deck 5-7 bar, lightning |
| 10 bar | −78 km | 321 K | 0.83 | 0.45 | |

- **Air:** H₂ 90%, He 10%, 2.22 g/mol. There is no surface: the hydrogen thickens smoothly into hot fluid.
- **Gravity:** 25.9 m/s² *(game)*, because `sol.ts` gives Jupiter its mean radius (real: 24.8 at the 1-bar equator). At the equator the spin takes off about 2.2, so people feel **2.3-2.4 g**. It is lowest at the equator, which is one more reason to put the station there. Crews live at 2.4 g. That is real and cannot be engineered away (spinning only adds to it), so expect rotations of weeks, reclining work stations and heavy-g furniture. Saturn's equator is 0.92 g.
- **What lifts in hydrogen:** only **hot hydrogen**. At twice the ambient temperature it lifts 55% of the air's density (`aerostat.ts liftGasFor`, already generic). A vacuum envelope is ruled out: no shell light enough could stand 1 bar without buckling. Breathable air is heavier than this air and sinks.
- **Winds:** they blow along latitude circles. The equatorial zone runs about **100 m/s east** at 1 bar. The 1995 probe found it rising to about 170 m/s by 4 bar. The fastest jet is about 150 m/s near 24° N. The station rides its band: about 52 days round the planet against the interior. Across 9 km the wind hardly changes (about 0.1 m/s). Over the station's 1 km height it changes by about 0.7 m/s: a small steady drag. Thunderstorm updrafts in the water deck are the real weather hazard, and at 1.2 bar the station sits 45 km above them.
- **Radiation:** dial only (owner). The low port (section 3) sits in the gap between the cloud tops and the inner belt, where the dose is low.

### Coming down (from a 2,000 km circular orbit, prograde over the equator, 29.7 km/s relative to the air)

| Way down | Peak heating | Heat load | Peak load | Cost |
|---|---|---|---|---|
| **Torch descent** (default): brake to the air's speed above the air top, then let herself down on the torch | well under 0.1 MW/m² | small | about 2.5-4 g | about 45 km/s of Δv: **about 4 t of water** on the torch, a few hundred credits |
| **Aero entry** (lift up, L/D 0.3, β about 1,000 kg/m²) *(game, convective only)* | 1.5-1.6 MW/m² | 1.1-1.2 GJ/m² | 6 g | ablator, below |
| Ballistic (no lift) *(game)* | 3.3 MW/m² | 0.6 GJ/m² | **29 g**: kills the crew | |

- The game's heating for hydrogen has **no radiative term** (`aero.ts tauberSutton` returns 0 for `h2he`). At 30 km/s the shock layer's own radiation may add a third to a half again, so plan on 1.5-2.5 GJ/m², which is **40-60 kg/m² of ablator eaten per aero entry**. The 1995 probe came in at 47.4 km/s and lost about half its shield.
- From an interplanetary arrival (47.5 km/s) heating is far worse. The tender never does that: she works from low orbit.

### Going up (from 1.2 bar at the equator, eastward, using the air's 12.6 km/s)

- At 4 g the climb costs **about 38-40 km/s and takes about 16 minutes** (`giants.md` 3.4; at 3 g it is 44 km/s). On the torch that is about 0.4% of her mass: roughly 4 t of water and a few hundred credits of caloric. Chemical rockets could never do it. With caloric, **thrust is the limit, not fuel.**
- **Rule:** lift-off needs thrust of at least 1.3 times her local weight. At Jupiter that means about 3.2 g, so the tender's 4.3 g passes. A super-Jupiter (about 10 g) refuses every ship, with the reason given.

## 2. The heavy lander: the tender

### Name

The owner already chose **tender** (`giants.md`, answer 5): a vessel that serves ships lying off a harbour, which is exactly this job. One clash: `traffic.ts` and `npcclass.ts` already use `'tender'` as an NPC *role* (pinnaces, lighters and sloops on short hops). If the owner would rather keep that word for the role, these names also have a 19th-century basis:

- **keel:** the heavy flat-bottomed carrier that took coal out to colliers lying off the Tyne;
- **bomb:** the bomb vessel, the most strongly built hull of the age (and therefore the polar exploration ship), though the name reads as armed;
- **galliot:** a sturdy Dutch cargo coaster.

### Figures (proposed)

| | |
|---|---|
| Shape | The Lighter's design built 1.5 times as big (`TENDER_SCALE`; owner 2026-12-13: "make it like the Lighter, just a bit bigger"): **60 m tall, 24 m across the base**, four trim flaps, docking port on top, four heavier legs on broad pads (feet on a 17 m circle). Her own: the torch's magnetic nozzle (copper coil rings) in the middle of the base, eight hydrogen engines round it, all behind covers for entry; bigger hydrogen capsules in both bays and a foil-wrapped tank band between them; pressure-hull frames every 1.5 m. Model `render/ships/airlander.ts buildTender`; entry and aero figures are the Lighter's scaled (`TENDER_ENTRY`, `TENDER_AERO`). |
| Masses | Dry **520 t**: pressure cabin and structure rated **10 bar outside**, ablative base 42 t (60 kg/m² over 707 m²: one aero entry with margin), engines 90 t, tanks, legs. Payload **200 t** (hold, plus up to 40 people in couches). |
| Propellants | **Liquid hydrogen 200 t** for wet mode, 10 km/s: 2.4 km/s laden. **Water 20 t** for the torch, 10,000 km/s: about 190 km/s laden. Full and laden **940 t**. |
| Thrust | **40 MN** (the Packet's 39 MN class) in either mode: **4.3 g full, 1.7 times her weight** at Jupiter's clouds. Wet-mode jet power 200 GW. |
| Crew, rating | 6 crew. `airRating` a new **`'deep'`**, `crushBar` 10. Loads: about 4 g eyeballs-in for 16 minutes on the climb, 6 g in an aero entry. |
| Price | about 1,600,000 cr (Barque 2.4 M, privateer 0.9 M). Sold and hired at the low port. |

### Flying her

1. **Descent:** a torch burn above the air top, then a torch-held descent to a **gate** about 30 km beside the station and 100 km above it, with her plume aimed down and away (`aerostat.ts plumeClearance`).
2. Torch off, wet mode on. She falls base-first at terminal speed (about 400 m/s at the station's level), gliding sideways on her body lift (L/D 0.3) toward the pier.
3. **Landing burn** in wet mode: about 0.9 km/s, mostly lost to gravity (25 m/s of Δv for every second of hovering at 2.4 g). Then a short hover (under 30 s) and touchdown on the pier ring. In all, about 1.6 km/s, about 140 t of hydrogen. **The station tops her hydrogen back up.**
4. **Climb:** lift off in wet mode, move sideways out to 30 km (about 1.5-2 km/s), light the torch with its plume aimed away from the station, then the 16-minute climb to the low port.

**Aero entry** stays available, by hand or as an autopilot choice, and is the fallback if the torch fails. Each one costs a re-lining of the ablator at the low port.

**Pier rings:** each landing spot is a ring of deck at the end of a pier from a node, with **open air beneath and above it**. Her feet land on the ring and her plume goes down through the 20 m open well in its middle. This avoids Leeway's slide in under an overhead deck, which at 2.4 g would cost about 25 m/s for every second of hovering.

## 3. The cloud station (and its low port)

| | Proposed (generic rule in brackets) |
|---|---|
| Level | **1.2 bar, about 177 K** (between the first two cloud decks in the air record) |
| Mass | **1,000,000 t**, 3.3 times Leeway |
| Lift | about 10 km³ of hot hydrogen: **6 nodes × 7 envelopes, 770 m across** (`envelopeFor`, already in `aerostat.ts`) |
| Layout | Six nodes on a ring about 9 km across. Each node is a cluster of envelopes about 2.4 km across on a truss ring (Leeway's design). Between neighbours runs a **span**: a lattice truss boom in compression that holds the nodes apart against the spans' weight (a bicycle wheel's rim), with gimbal joints at both ends so each node bobs on its own, and the **habitat street** hung below it on hangers: pressure hulls at 1 bar inside (1.2 bar outside: a shallow submarine's load), gardens, quarters, galleries with big windows. Under each node: the plant gondola (gas works, hydrogen liquefier, heaters) and **2-4 piers** reaching out past the envelopes, each ending in a landing ring. |
| Heat | Hot envelopes lose heat. Insulated multilayer skins (about 0.3 W/m²K over 7.8e7 m²) need **about 4 GW**; bare ones would need 70-140 GW. The heat comes from caloric, and the habitats' waste heat goes into the envelopes too. So the station is a big buyer of caloric. |
| Holding the level | Heater power trims each node (more heat, more lift; minutes to respond); liquid ammonia condensed from the air is dumpable ballast. A landing tender (about 800 t) sinks the station about 22 m before the trim takes it out. Losing one envelope out of 42: about 2% of lift, a few hundred metres down. |
| Where | Equatorial zone, latitude 0-5°: lowest felt gravity, the air's 12.6 km/s helps every climb, and the wind there is steady. Longitude drifts at the wind's speed (`Float.drift`; the deck frame already handles it). |
| Market | Sells liquid hydrogen (the tenders' fuel; stand-in Water & Volatiles until G4's goods), helium-3 later (G4), ammonia and deuterium. Buys **caloric** (heating), food, machinery and medicines. Environment `gasgiant`, already in `trade.ts`. |
| Low port | A new orbital station at about **3,000 km above 1 bar** (above `airsafe.ts`'s air-top margin; inside the radiation gap; 42 km/s, a 3 h orbit). Packets dock here; tenders shuttle down. It sells and hires tenders, re-lines ablator, and handles cargo transfer. Generic: any giant with a float gets one. |
| NPCs | About 12 NPC tenders, `mode 'local'` between the low port and the float, as the lighters run between Mars Roads and Fairlead; the low port goes on the trade lines. |
| Other giants | The same rule gives Saturn about 2.5 bar at 0.92 g (where the Lighter cannot climb back out either; the tender can), Uranus and Neptune with their methane decks, and generated giants with a seeded chance of a float. Names are placeholders for the owner (e.g. *Weather Float* and *Jove Roads*). |

## 4. Visuals

- **Cloud decks as data (cheap, first).** A condensation rule (Weidenschilling and Lewis 1973) turns any giant's temperature profile plus its abundances (data, or seeded at 1-5 times solar) into `CloudLayer`s: ammonia, NH₄SH and water for Jupiter and Saturn, methane and H₂S for the ice giants, and silicates later for hot Jupiters. The existing `airsky.ts` / `clouds.ts` pipeline then draws the overcast ceiling, the fog inside and the dimming at once.
- **Colour from the planet:** a 1-D band-colour table by latitude, taken from the small planet map when it loads (before `release.ts` drops the CPU copy). The NH₄SH floor takes the belt's tan, the ammonia ceiling the zone's white, so near and far agree. Above the decks: H₂ Rayleigh blue (`GAS_RAYLEIGH.h2he` 0.2, already there) fading to black. The light is dim: 50 W/m² of sunlight at the top and perhaps a quarter of that under the ceiling, which the auto exposure handles.
- **Volumetric near clouds:** ray-march about the nearest 50 km with three slabs: wispy ammonia ceiling, billowed NH₄SH floor, towering water-deck cumulus seen through gaps. Use a tiled 128³ noise texture (2 MB), shear it with the wind table, light it with the slab two-stream light plus a short shadow march, render it at half resolution with temporal smoothing, and give it quality levels as `grounddetail.ts` has. **Phones:** no ray-march; two textured cloud sheets and the existing fog.
- **Lightning** in the water deck, 45 km below: flashes glowing through the NH₄SH floor from beneath and lighting the station's undersides; rate per area as data (CHECK Juno counts). Also a rarer shallow kind near 1-2 bar.
- **Station look** (realistic hardware): insulated pale envelopes with load tapes, frost and tan stains low down (as Leeway's `aerotex.ts`); white stiffened pressure hulls with ring frames; truss booms; piers with flame-blackened ring edges, floodlights and functional markings only. Instanced envelopes and modules, LOD by distance, textures registered with `membudget.ts`. Targets: about 150 MB desktop, under 40 MB on phones, 120 fps when not inside the clouds.
- **"Views inside":** besides being inside the clouds, a **gallery view** (as port view `v`): the camera at a habitat window looking out over the cloud canyon.

## 5. Stages

Each stage ends with tests; each visual one also needs a browser look and a second pass (agents cannot see renders).

| Stage | What | Browser check |
|---|---|---|
| **J0** Deep air (`giants.md` G0+G1 core) | Giants' 1-bar equatorial radius and `polar`; below 1 bar is flyable: the "below radius = crashed" floor goes, the crush rule `crushBar` comes in; new `airRating` `'deep'`; the "can she climb?" check; HUD pressure, temperature, deck; Jupiter's equatorial wind rows (probe profile). | A Packet dropped into Jupiter sinks, is warned she cannot climb, and is crushed at 3 bar. |
| **J1** Cloud decks from data | The condensation rule fills `Air.clouds` for every giant; band colours from the map. | Camera at 1.2 bar: white ceiling, tan floor, dim light; Saturn and a generated giant too. |
| **J2** The tender (sim) | Class figures; **two tanks and a drive mode** in `Ship` (save version bump, exact under warp); key to switch modes by hand; plume keep-out rule; exclude `'deep'` from Leeway's `stackFit` lander list. | Hover at 1.2 bar by hand in wet mode; light the torch; climb out. |
| **J3** Low port and the free-air autopilot | Low port station (orbit, ports, market, yard); the torch descent to a point in the air and the climb back (extending `entry.ts` and `surfacepilot.ts`), aero entry as an option. | Low port to 1.2 bar and back on autopilot; fuel and time as section 1. |
| **J4** The cloud station (sim) | `aerostat.ts` generalised: nodes, spans, piers, level set by pressure, envelope sizes derived; pier-ring landing spots; gate, fall and landing-burn approach; market; one float per giant (deck frame as now). | Tender lands on every pier and leaves; the station drifts with the wind. |
| **J5** The station model | Concept renders first, then the model in code; LOD; `membudget`; gallery view. | Close and far views, 120 fps, phone memory. |
| **J6** Near clouds and lightning | Ray-marched slabs, quality levels, phone fallback, lightning. | Inside the gap, at dawn and dusk; fps desktop and phone mode. |
| **J7** Traffic and other giants | NPC tenders and lines; floats at Saturn and in generated giants; the radiative heating term (G2) if aero entries are to be exact. | Traffic board at the float; a generated giant's float. |

**J3 as built (2026-12-13):** the descent and climb are a new free-air autopilot, `sim/giantpilot.ts` (`GiantPilot`), not an extension of `entry.ts`/`surfacepilot.ts` (another agent was working there; it only borrows `liftTrim`/`trimAlpha`). The low port is Jove Roads (`sol.ts`, generic height `lowPortRadius`: 1.5 times the air-safe height, 3,248 km over 1 bar at Jupiter; market in `trade.ts`; yard for tenders). The climb ends on a phasing orbit 600 km under the port (`GIANT_PILOT.phaseBelow`), because the ordinary autopilot cannot plan a meeting from nearly the port's own orbit; from there Go to meets it in one leg. Headless round trip (`giantpilot.test.ts`, tender with 20 t water, no load): down 61 km/s, 4.5 t water, 35 min, 3.6 g, 0.1 kW/m2; 60 s hover 1.3 km/s; up 42 km/s, 3.2 t, 21 min, 3.6 g, 4.5 kW/m2; whole trip with the meeting 7.7 t. Aero option: 9 kg/m2 of ablator, 0.4 t water, 5.7 g, 1.2 MW/m2 peak, about 2 h. Loads: the autopilot keeps to 3.6 g (crew) or 0.9 of the class's axial rating (`AeroShape.gAxial`, new; tender 8 g, others still `AIR_RULES.gAxial`). Hooks `space.giant.descend(bar, way, lat, lon)`, `climb(km)`, `stop()`, `pilot()`, `lowPort()`. Follow-up (2026-12-13, after a browser crash into Jove Roads): started within 32 km of a station she first backs away (thrusters only, attitude kept, to 3.5 km; then wet, to a point behind and below the station, about 11 min and 7.6 t of hydrogen); the torch keep-out covers every station in orbit, not only floats (`tender.ts nearestStation`), and main.ts switches a tender to wet inside it between burns and back outside; panel row Clouds (Descend at N bar, torch or aero; Climb to orbit), key 3 climbs in deep air; the pilot is saved (section `giantPilot`); HUD and `propellantOf`/`classFigures` count both tanks (`Ship.dualReserve`).

**J4 as built (2026-12-13):** Weather Float (`sol.ts SOL_FLOATS`, `float.nodes` and `float.rating: 'deep'`, generic in `aerostat.ts floatOf`): 42 envelopes of 384 m in six nodes of seven on a 4.5 km ring; spans at 430 m under the envelopes' centres and habitat streets 60 m under them (keep-out segments); one landing deck (four spots for a tender, radius 180 m) 700 m under the middle of the ring, bridled to the nodes. Floats at 1.20 bar, 174 K, wind 109 m/s, round in 47.5 days; one envelope lost: 0.9 km lower. Deviation from section 3: one central landing deck rather than piers under each node (the whole landing code is the deck stack's); the landing rings over open air come with J5's model. In a giant's air the deck is the only ground (`deckGround` gives nothing off it; ship.ts keeps the crush there). Landing is the free-air autopilot's (`GiantPilot.land`): wait on the orbit for the station to come round under the descent's own point (`DECK.lineUp` 0.5 deg), torch to a gate 35 km over the spot, fall drive-off (to about 600 m/s), wet landing burn (structure-limited, 5 g cap), hover, touchdown. Off the deck: wet boost, coast out of the keep-out (25.6 km up), torch climb. Headless (`cloudland.test.ts`, from 5 km behind Jove Roads): 111 min in all (67 of them waiting), 4.4 t water, 129 t hydrogen, peak 4.8 g, 0.7 kW/m2; up: 139 t hydrogen (2.08 km/s wet), 2.4 t water, 40 km/s torch, 5.0 g, 20 min. The deck's gas works fill her hydrogen (free); market `weatherfloat` in `trade.ts`; a tender may switch drive modes while docked or landed (to buy water at Jove Roads). Hooks `space.giant.land(level, pad)`, `station()`. Not built: NPC ferries (traffic stays as it was).

**J5 as built (2026-12-13):** the view inside. `render/clouddecks.ts`: the nearest real deck below and above the eye (tau 1 or more) each get three curved impostor sheets (the face broken into billows and gaps, two deeper and darker ones whole), coloured by the sky table itself (`airsky.ts skyAt`, so they melt into the sky towards the horizon without a seam), shaded by a periodic value noise anchored in the moving air (each sheet drifts with the zonal wind at its own height); none inside a deck (the fog does that) or more than 2 km over the highest deck's top (the globe's picture). Lightning: glows spreading through the deck below when a water deck lies under her in a bottomless air (mean 5 s apart within 150 km, real time). Generic: any world with decks in its air record gets them. The station model (`render/aerostat.ts buildNodes`): hexagonal truss platforms under each node's seven envelopes, columns down to the span joints, 4.5 km triangular span girders with obstruction lights, habitat streets of pressure hulls (radius 18 m) with lit windows, collars, bellows and a walkway, hung from the spans; envelopes in one LOD per node (fine within 2.5 km of a node). About 0.75 M triangles in the worst case (beside one node). Not built: the open-middle landing rings (the sim's deck is a solid disc), interiors (the gallery concept), NPC ferries.

**Station look (2026-12-13):** the floats' structure was drawn flat white from a distance by day: the lamp fill was keyed to the light at the eye (under the ceiling the day is dim, so it counted as night) and lightning lit the structure at night strength by day. Now night is by the sun's height and a flash is in the decks' own flash units, a seventh of that by day. Between a giant's decks everything drawn has the clear gas's aerial perspective (`gasSigma`: Jupiter at 1.2 bar about 9e-6 /m green, 2e-5 blue, visibility about 420 km; the fog colour the deck light looking level). `space.giant.view('tender')`: her on the deck from beyond her, the envelopes over her (pad 1 if she is not there).

**Clearing fix (2026-12-13):** bought at Jove Roads' far ports (16, 20: on the spine 1.9-2.3 km from its middle) the 60 m tender backed away "straight from the centre", which on a spine is along it, and was wrecked on it after about a minute (1.4 t of hydrogen on the thrusters). The clearing now backs out along the way the station's clearance grows fastest, and within 400 m of the structure never moves towards it (`CLEAR.margin` in `sim/giantpilot.ts`). `sim/tenderport.test.ts`: every port, tender and Lighter, drift, land and descend at 1/60 s and warp 100, and the docking autopilot latching a tender.

**J5 follow-ups (2026-12-13):** two sheets per deck (face and one 4 km in), quintic value noise with finer octaves near the eye faded by a pixel's footprint, relief only on the floor's face; `space.air.decks('debug')`. Floating stations are focus targets with labels; their lamps (`AerostatLamp`: 89 obstruction, 66 window, 16 flood, 12 end at Weather Float) are fx glows; at night their structure gets a little emitted light (`setAerostatNight`, tunable with `space.giant.lights`) and lightning flashes on it and the ceiling. Showcase hooks `space.giant.view('station'|'deck'|'street'|'under'|null)`, `space.giant.daylight(minMu)`. Orbit lines hidden in deep air; the eye's floor and star veil fixed for an oblate giant.

**Risks:** the two-tank drive touches `ship.ts`'s core (warp invariance, saves, autopilot Δv sums). The landing autopilot is noted to fail above about 3.6 g and has never flown at 2.4 g against a 1.7 thrust-to-weight. Without the `'deep'` filter, adding the tender would resize Leeway's decks. Volumetric clouds cost fps (the rings' haze cost about 15). The 27 km/pixel Jupiter photograph and the procedural near clouds may not match. Heating at 30 km/s is low until G2 adds radiation.

## 6. Open questions (only those that change the build)

**Owner's answers (2026-12-13):**
1. **Name:** tender, yes. The NPC role formerly called 'tender' (`traffic.ts`, `npcclass.ts`) is renamed **ferry**.
2. **Station level:** **1.2 bar** (the best views).
3. **Torch near stations / default way down:** **torch descent by default**; aero entry an option that eats ablator: yes. Wet mode within 30 km.
4. *(see 3)*
5. **Tender base:** a **new low orbital port**.
6. **Size:** **1,000,000 t, about 11 km, six nodes, six habitat spans:** yes.

The questions as asked:

1. **Name:** keep **tender** (your choice) and rename the NPC role to *ferry*? Or call the class *keel*? *Recommended: tender; rename the role.*
2. **Station level:** 1.2 bar (cold, 177 K, bright, the clearest view between two cloud decks) or 5-6 bar (room temperature but dim, inside the storm deck; the tender's hull and everything else get heavier)? *Recommended: 1.2 bar.*
3. **Torch near stations:** wet mode within **30 km**, torch only beyond that and aimed away. A smaller radius means smaller hydrogen tanks; a larger one, bigger tanks. *Recommended: 30 km.*
4. **Default way down:** torch descent (gentle, about 4 t of water) with aero entry as a choice that eats about 40-60 kg/m² of ablator? *Recommended: yes.*
5. **Where tenders are based:** a new low orbital port in the radiation gap (Packets dock there) or Callisto's Shoal Wharf (about 20 km/s each way and through Io's belt)? *Recommended: the new low port.*
6. **Size:** a 1,000,000 t station about 11 km across, with six nodes and six habitat spans? *Recommended: yes; the rule scales it.*

## 7. Concept-render prompts

1. *"Photograph-like wide view inside the clouds of a gas giant: a floating industrial station about ten kilometres across hangs in a clear layer between a white ammonia-ice cloud ceiling above and a rolling tan-brown cloud floor below. Six clusters of huge pale insulated balloon envelopes, each cluster on a triangular truss ring, joined in a hexagon by long lattice truss bridges; under each bridge hangs a street of white cylindrical pressure modules with rows of windows. Dim diffuse amber daylight, haze softening the far side, faint lightning glowing inside the cloud floor far below. Bare engineering hardware, insulation fabric, load tapes, functional markings only, no logos."*
2. *"Close view of a heavy blunt-cone landing craft, 44 m tall, base first, six landing legs, settling onto a ring-shaped landing platform at the end of a long open-truss pier over empty air; the bright blue-white exhaust of its engines passes straight down through the open centre of the ring into the cloud deck below. Floodlights, flame-darkened ring edge, pale balloon envelopes looming above and behind, tan cloud floor kilometres below. Realistic hardware, scuffed white thermal paint, ablative base charred dark, no logos."*
3. *"Interior of a habitat gallery in a floating station inside a gas giant's clouds: a long room with heavy ring-framed windows looking out across a canyon of clouds: white ammonia overcast above, tan and brown billows below, a far balloon cluster and the next habitat bridge in haze, a lightning flash lighting the cloud floor from beneath. Practical fittings, padded reclining seats for high gravity, warm interior lights. Photographic, realistic, no logos."*
