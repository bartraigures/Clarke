# Other ships and people (NPCs): plan

Status 2026-12-12: **N0, N1 and N2b (ships flown near the player) built** (below); N2's models are being built in parallel; N3 onwards planned. The owner asked (2026-12-12) to "plan NPCs". Everything below the "Owner's words" section is a proposal by Claude.

### Built: N0 and N1

- **Classes** (`sim/npcclass.ts`): the player's class table unchanged (an NPC Packet is `SHIP_CLASSES.packet`), plus NPC-only Brig (170 m, 2,000 t hold, 0.5 g), Transport (280 m, 8,000 t, 0.25 g), Sloop (64 m, 150 t, 1.2 g) and Cutter (58 m, 2 g), each with its roles and the model drawn for it until it has its own. NPC-only classes are not sold at yards.
- **Fleet** (`sim/traffic.ts`): 400 ships in Sol from a seed: 100 liners (46 transports, 54 brigs), 60 tramps (brigs, sloops, Packets), 30 packets on fast legs, 40 miners (Packets with gear, at workings on the Moon, Mars, Psyche and Pallas), 60 hoys (ore containers from Psyche, Vesta, Juno and Ceres; bulk containers High Dock to Port Tranquil), 10 revenue cutters, 100 ferries (pinnaces Port Tranquil to Midbay Hard and the south-pole ice, lighters Mars Roads to Fairlead Strand, sloops High Dock to Port Tranquil). Owners: Cislunar Carrying Company, Inner Planets Line, Belt and Jovian Line, General Packet Office, Miners' Guild, Ceres Towing Company, Tranquil Lighterage, Fairlead Lighterage, Revenue Service, independents.
- **Names:** 400 unique names without numbers, drawn per role from people, virtues, birds, working words and Martian and lunar places ("Lady Zainab", "City of Reiner", "Long Expected", "Whinchat"), all invented or generic.
- **Timetables:** each ship's time is cut into fixed slots (sized for her longest passage) from a seeded phase; in slot n she lies at port P(n) for a seeded spell, then sails to P(n+1). Everything (route, times, cargo) is a pure function of seed and clock, so the fleet is under way at once on a new game or a load, and nothing is replayed.
- **Voyages** (`sim/legestimate.ts`): Economy legs are Lambert arcs per sphere of influence crossed (escape, cruise, capture; the cruise time picked from four candidates by least excess speed); fast legs are flip-at-midpoint torch flights between the moving ports; local hops (station to ground, ground to ground) swing round the world, leaving when the station passes over. Positions are continuous; arcs are nudged onto their end points (under 31 m off); paths never pass inside a world.
- **Markets:** one event queue in time order; a departure loads cargo and caloric, an arrival lands it, through `trade.ts shipTraffic` (stock only, back-dated exactly when applied late). Cargo is chosen from the day's price lists at equilibrium (`listPrice`), filling 70-95% of the hold with one to three goods (a hoy tows one 400-900 t container). Only part of each lot (`CargoLot.market`) moves the stations' stock: enough that each group's flow on a leg moves a market's stock by a set share (`LOT_SHARE`); the rest is taken to pass through to buyers and sellers not modelled (about 14% of the tonnage moves the markets). Caloric bought is scaled the same way. Same history at x10 and x10,000,000 (tested bit for bit).
- **Balance** (20 years headless, `traffic.test.ts`): prices 0.61x to 1.66x base, the largest move by traffic 0.72x (medicines at Mars Roads); nothing out of 0.4-2.5x or near empty; the player's best loop earns 89-93% of today's.
- **Seen:** labels ("brig Mary Tregarthen") on ships under way near the camera's focus (24 nearest), drive glints on every burning ship in the system (48 nearest), a TRAFFIC list on the station services panel, `space.npc` hooks. No models yet (N2).
- **Saved:** `npcs` section: seed and the time events have run to (44 bytes).
- **Cost:** 0.21 ms a frame at x10,000,000 and 120 fps (64 events), 0.04 ms at x1,000,000; 0.4 ms budget a frame (1.5 ms when a month behind); after more than a year away the queue starts again 120 days back.
- **Simplified for now:** ships on the ground stand at the world's mean radius; a ship delivers what she planned to load even if the port ran short (about 4% of loadings); glints and labels are drawn where the ship is, not where she was a light-time ago (the contacts list is light-time correct).

### Built: N2b, ships flying near the player

`sim/porttrack.ts` (canned tracks), `sim/harbour.ts` (berths, stays, joins), `sim/nearfield.ts` (promotion, keep-out, poses); tests in `sim/nearfield.test.ts`.
- **The timetable stays the truth.** A ship is in port from her arrival to her sailing, exactly as in N1; the markets move at those times. Port tracks only decide where in the port she is meanwhile. Tested: with the near field running beside High Dock for three days, the traffic stats and every market are identical to a run without it.
- **Active ports:** the ports of the world the player is at (High Dock round Earth; Port Tranquil, Midbay Hard and the lunar workings round the Moon; and so on), plus her own station. Ships there are placed on port tracks by `traffic.where` (so labels, glints, contacts and the camera see the same place). Other ports are as in N1 (at the station, or at the port's point on the ground).
- **Station tracks:** she arrives (her arrival time) at rest at the edge of a 20 km control zone (`ZONE`; the main drive is never lit nearer), on her port's axis line; turns (120 s, eased, at most 0.04 rad/s); comes in on her thrusters (a trapezoid using 40% of her thruster push, cap 30 m/s; tides included in the check); stops at the gate 40 m out, lines up 20 s, creeps in at 0.3 m/s top and touches at 0.1 m/s (capture limit 0.4); works cargo (`WORK`: transport 14 h, brig 10 h, Packet 5 h, hoy 4 h, sloop 3 h, cutter, pinnace and lighter 2 h); backs out and moves to a **mooring in the roads** (a point of her own 2.5 km or more outside the structure, on a radial line of its own kept 1.2 km from every port's line in), lies there, then goes out along her mooring's line to the zone's edge and turns for the burn. Short stays sail straight from the port. Moves in the roads keep clear of the structure (sphere tracing on `collision.ts`'s distance function; if a line is not clear she goes out along her port's axis to a safe sphere, round it in chords, and in).
- **Ground tracks:** she arrives hovering 400 m over a pad (or a spot on the hard standing, rings of spots 160 m apart round the pads), comes straight down (0.6 m/s², 8 m/s top) to touch at 1.0 m/s with no sideways speed, nose up; stands; climbs back to the hover point to sail. The drive holds her up (tested within her drive at Midbay, Fairlead Strand and the Mare Nubium workings).
- **Joins to the records:** where the record would arrive at the station's centre with an impulsive capture, she flies `x = K + (R - K)(1-s)^2(1+2s+3s^2)` from her record R to the zone point K over up to 8 h (at most 0.45 of the voyage), the shortest that keeps the push within 90% of her drive. Both R (coasting) and K (the station's orbit) are in free fall, so gravity costs little; the push is worked out by differences. Positions and velocities are continuous at both ends (tested).
- **Berths** (`Harbour`, per port, first come first served in arrival order, a day ahead): a port is given only if free for her whole time at it (approach, lining up, work, backing out, clearing the line). If none is free she goes to her mooring and is **called in** when one frees (if in time); else she lies at her mooring until she sails. Moorings, pads and spots likewise one ship each. The player's port is held for her while docked, and while her docking autopilot is bound for it (`g` now picks the nearest port no ship holds over the next two hours: `DockPilot` takes a port index); a clash moves the ship that had it (smoothed over 30 s if seen). On the ground, pads and spots within 360 m of where the player stands are not given. Tested over six days at all three stations and Midbay: no overlaps; with 22 of High Dock's 24 ports held, ships wait at moorings and are called in.
- **Promotion:** within 200 km of the flown ship or the camera's focus (demoted beyond 400 km), at most 10 moving and 30 lying still (docked, moored, standing), nearest first. A promoted ship moving on a port track looks ahead along it as far as she needs to stop; if it comes within 300 m (60 m while the player lies docked or landed: ports are packed closer) plus half her length of the player's predicted position, she slows her track's clock within her thruster push and waits, then carries on, late. The lateness is dropped once she lies still again at the same place, or when demoted (out of sight she rejoins her track exactly; tested). Tested: a transport coming in stops >300 m short of a player parked on her line, waits, and docks late by about her wait.
- **Warp:** everything is worked out, not stepped, so tracks are right at any warp; above 600 s of game time a frame (about x70,000) nothing is promoted and ports are placed as in N1.
- **For the models** (`nearField.ships()`, `space.npc.nearShips()`): each promoted ship's id, class, system-frame position and velocity, attitude quaternion (ship axes, nose +x, to system axes), drive on/off and throttle (0-1), thruster push vector, phase ('approach', 'final approach', 'docked', 'moored', 'descent', 'braking for High Dock', ...), place ('port 07, mooring 3', 'pad 2', 'hard standing 5'), still flag and range. Geometry per class in `npcclass.ts` (`rcsAccel`, `nose`: origin to port tip, `foot`: origin height standing).
- **Cost:** 0.21 ms a frame at x1 and x10,000 beside Port Tranquil (18 promoted), headless. Making a port active costs about 40-70 ms once (a day of stays and their places); each join is worked out once (about 1 ms) as a ship comes within 8 h of it.
- **Hooks:** `space.npc.promoted()` (who is flown, phase, place, km, lateness), `space.npc.ports('highdock')` (each port: who, doing what; then moorings and the hard standing), `space.npc.nearShips()`, `space.npc.nearField`.
- **Limits:** joins for interplanetary arrivals at High Dock (low orbit) often need more than the drive (median 0.86 of it, up to about 3x for transports): the records' Lambert arcs plunge straight at the station at about 10 km/s, which a real ship would brake into a parking orbit and then rendezvous for over many hours; lunar and Mars joins are mostly within. Ships do not keep clear of each other (separate lines and moorings make clashes rare, not impossible). Keep-out does not apply on joins (outside the zone, at km/s). A player parked on a ship's line indefinitely keeps her waiting indefinitely. Hand docking into a port an NPC holds moves her (a visible jump, smoothed). Ships on the hard standing stand at the port's ground radius (the levelled ground at bases, the mean radius at workings), whatever the terrain there.

### Built: N3, the contacts part (no hailing yet)

Owner (2026-12-12): "can i view traffic when i'm out and about?"
- **Contacts panel, key 7** (`ui/contacts.ts`, `sim/contacts.ts`), anywhere in Sol: ships nearest first, with class, owner (her line), range, closing speed, how old the sighting is, what she is doing (bound for, docked or landed at, sails in, burning) and her cargo when under way. Positions are retarded: where she was when the light now arriving left her (|P(t - tau) - O| = c tau, by fixed-point iteration); velocity, state and drive as of then. Filters: all, near me (1,000 km to 5 AU), burning, by port. Clicking a row puts the camera on her (`c` back).
- **Any port's board from afar:** the panel's port list (stations, bases and workings) shows that port's arrivals and departures.
- **Labels switch:** every ship under way within a chosen range of the flown ship (up to 64), nearest to the camera first; labels that would overlap on screen are dropped (applies to the usual near-focus labels too).
- **Cost:** a pre-pass on present positions picks candidates, only the 40 listed get the light-time solution; about 1-3 ms a refresh, 2.5 refreshes a second while open.
- Debug: `space.npc.contacts({filter, range, port, labels})`, `space.npc.seen(filter, n)`.

### Built: going to another ship (autopilot)

Owner (2026-12-12): "From the NPC panel, can we navigate to them?" `sim/npcmeet.ts`, on the own-ship rendezvous pattern (`sim/rendezvous.ts`):
- **Go** on each contacts row, or `space.npc.fly(id, {mode})`. The autopilot plans on her true, published timetable, not on where she is seen a light-time ago.
- **Coasting on an arc in your own sphere** (round the body you are round): a stand-in Body `npc:<id>` whose orbit is fitted to her exact state on the arc (segPos plus the arc's slow end correction), refreshed every leg; planLeg treats her as a station. Transfers must arrive two hours before her arc ends (`Arrival.by`, new in autopilot.ts); a target on a lopsided orbit is met where it is, without first circularising (autopilot.ts). The asked stand-off is scaled by her speed so the berth is a few hundred metres off her hull (`npcStandoff`). Then the ship holds station, re-fitted every 10 min of game time, until she leaves her arc. Tested: four of the first five ships found coasting out of High Dock met at 470-976 m and 0.00-0.05 m/s (3.2-3.5 km/s, 42-82 h).
- **In port:** to the port (station: hold 1 km off, `g` to dock; base: down on a pad; workings: down 400 m beside), saying when she sails.
- **Under thrust (torch legs), on a short hop, in the last 3 h of an arc, or coasting round another body** (for instance between the planets while you are at Earth: a chase there would take months and tens of km/s, longer than her arc): to her destination, to meet her on arrival. If a rendezvous leg cannot be planned, the same.
- **Re-planning:** each leg re-fits her stand-in; if she has reached port, lit her drive or left your sphere, the goal moves to her port or destination. On the way to a port, a check every game hour follows her if she sails or puts in elsewhere.
- **Seen:** her model (N2a, below) within 300 km of the camera while she is under way, for the ship gone to, held beside or looked at; her label as before.
- **Models for the near field (2026-12-12):** every ship `nearField.ships()` lists is drawn with her model (`render/npcpool.ts`: pooled clones by variant, at most 2 waiting per variant and 16 in all; placed at her position and attitude `q`; exhaust of the shared look, no light, at her throttle; far model by distance; nothing drawn past 1,500 lengths). Player classes drawn for NPCs get a far prism too. No RCS puffs yet (`ships/rcs.ts` is the Packet's). The cutter now has a docking collar at her bow tip (nose 29 m). `space.npc.stats().view.models` lists what is drawn, `.pool` the pool.
- **N2a models (2026-12-12):** `render/ships/brig.ts`, `transport.ts`, `sloop.ts`, `cutter.ts` on a shared kit (`npckit.ts`), 8 to 31 variants each from a seed (her id: hold layout, rack section and load, bells, radiator wings and panels, tanks, sensors); `npcmodels.ts` picks the builder from `NpcClass.model` and clones one template per variant. Near 14k-35k triangles in 19-21 draw calls; far model (beyond 25 lengths, at least 2.5 km) under 170 triangles in 2 calls. `render/traffic.ts` draws the marked ship's model nose along her path, or along her thrust while burning (tail first when braking, second half of the voyage), with her exhaust lit while she burns. Checks: `npcships.test.ts`; previews: `npcpreview.test.ts`.
- Not in the Go to menu (the contacts panel lists them, nearest first, with filters).

## Owner's words (the only fixed requirements)

- "Plan NPCs" (2026-12-12).
- Standing direction from `CLAUDE.md` that bears on it:
  - **Real physics everywhere:** real scale, Kepler orbits, real distances and travel times, real relativity between stars. Caloric fuel is the one fiction: fast trips cost a lot of fuel, slow coasting trips are nearly free. NPCs obey the same rules as the player.
  - **Open world, manual possible:** anything an autopilot does, the player can do by hand. Turned around: anything the player can do (dock, land, trade, tow) is what NPCs do, with the same autopilots.
  - **Ship classes use 19th-century naval names:** packet, cutter, brig, frigate, transport, sloop, hoy (tug), Indiaman (interstellar carrier).
  - **Interstellar:** system ships cross between stars docked to an Indiaman that accelerates to the midpoint and brakes, with real relativity.
  - **Combat (later):** "mostly long-range gunnery; clamp-and-board; towing prizes to sell their cargo".
  - **Multiplayer in one universe** is a far idea; nothing here should rule it out.
  - **Performance:** the game holds about 120 fps with ground detail and rocks; NPCs must not cost that.


### Owner's answers (2026-12-12)

1. **How busy:** about 400 ships in Sol is fine.
2. **Talking to NPCs:** fixed menus for now.
3. **NPCs and prices:** keep it simple for now. NPC trades move stock on top of today's model, and do not set prices.
4. **Carriers:** yes. Indiamen sail on timetables carrying NPC ships, and NPCs travel between stars.
5. **Danger:** piracy will be added later. Space is peaceful until then.

## What exists to build on

| Piece | Where | What NPCs get from it |
|---|---|---|
| Ship on rails, integrated only under thrust | `sim/ship.ts` (`Ship`, `predict`, `ShipSnapshot`) | Promoted NPCs are plain `Ship` objects: exact at any warp while coasting. |
| Leg planner | `sim/autopilot.ts` (`planLeg`, modes fast / now / cheapest) | Promoted NPCs fly real legs. Too slow to call for thousands of far ships (iterative Lambert searches), so far ships use a cheap estimate (below). |
| Docking and landing pilots | `sim/dockpilot.ts` (fixed 0.25 s ticks), `surfacepilot.ts`, `rockpilot.ts` | NPC docking, landing at bases, mining landings. Fixed ticks make them frame-rate independent. |
| Ports and collisions | `sim/docking.ts` (`stationPorts`, `CAPTURE`), `collision.ts` | Berth allocation; fines for knocks. |
| Markets | `sim/trade.ts` | Stock relaxes to an equilibrium in closed form; prices from stock plus seeded drift; deterministic, no `Math.random`. `buy`/`sell` already move stock, so NPC trades can use the same maths. |
| News delay | `trade.ts` `newsDelay` | Light-time between systems already exists for markets. |
| Carriers | `sim/carrier.ts`, `starflight.ts`, `voyage.ts`, `main.ts orderCarrier` | Meridian and Halcyon exist as bodies parked in Earth orbit. **Today they sail only when the player orders them;** they have no timetable yet (see stage N7). |
| Far drive glint | `render/plume.ts` | A burning ship far off still shows as a point of light. |
| Labels | `main.ts makeLabel` | NPC labels reuse it. |

**Dependency: ship ownership** (being built in parallel). NPC ships must use the same data-driven class table (dry mass, hold, tanks, acceleration, ports, gear points, model builder) and the same per-ship state record. Today much of the Packet is hard-coded (`PACKET_DRY_MASS`, `PACKET_HOLD_TONNES`, `NOSE_TIP`, `SHIP_PORT`, `BELLY_GEAR`); the ownership work has to lift these into the class table, and NPCs reuse that table unchanged. An owned ship that the player is not flying (a hired master runs her) **is** an NPC as far as simulation goes, so the two pieces of work share the tier machinery below. Build ownership first, or at least its class table.

## Who is out there

### Ships

| Kind | Classes | What they do |
|---|---|---|
| **Liners** (scheduled freight) | transport, brig | Fixed routes on a timetable, contract cargo whatever the price. Most freight. |
| **Tramps** (free traders) | brig, sloop, Packet variants | Choose cargo and route from the prices they know (stale, by news delay). Compete with the player. |
| **Packets** | Packet | Passengers and mail on timetables; often "Fast" (torch) legs, so their drives are seen burning. |
| **Working craft** | hoy (tug), dredger, Packet with mining gear | Mining at asteroids and moons, towing rocks and ore containers to refineries. |
| **Carriers** | Indiaman | Between stars, carrying system ships in berths. |
| **Station traffic** | ferries, yard hoys, landers | Short hops: station to surface base (Port Tranquil and Midbay Hard), station to carrier, yard work. What makes a station look busy. |
| **Revenue cutters** (patrols) | cutter | Hold station near ports, enforce port rules, answer distress calls. |
| **Later: privateers and pirates** | sloop, brig, cutter | Only with the combat stage. |

### People

Every ship has a master and crew (names and a few traits from a seed). Every station has a small cast: **harbour master** (berths, fines), **brokers** (contracts, cargo), **yard foreman** (repairs, fittings, ships for sale), **carrier line agent** (passages), **guild agent** at mining bases, and a **crew pool** of people for hire. People are records, not bodies: a name, a role, a faction, a few traits, a memory of dealings with the player.

### Population (proposal)

Sol today has 7 trading sites (High Dock, Port Tranquil, Mars Roads, Midbay Hard, Fairlead Strand, Keelson Quay, Shoal Wharf) plus two carriers. Numbers should scale with sites and their development level D (`trade.ts` profiles), so that adding stations later adds traffic by itself.

| | Sol (proposal) | A developed generated system (D ≈ 0.6) | A frontier system (D ≈ 0.2) |
|---|---|---|---|
| Liners and tramps | 150 | 40 | 8 |
| Packets | 30 | 8 | 2 |
| Working craft (mining, towing) | 120 | 25 | 6 |
| Revenue cutters | 10 | 3 | 0–1 |
| Station traffic (local craft) | 80 | 20 | 4 |
| Carriers (all systems together) | 6 (2 exist) | visiting | visiting |
| People at stations | about 15 per site | about 10 per site | about 5 per site |
| **Ships in all** | **about 400** | **about 100** | **about 20** |

What that looks like at real scale: an economy leg Earth to Mars takes months, so 150 freighters make only a few long-haul arrivals a day across all of Sol. Cislunar runs (days) and station traffic (an arrival or departure every 15–30 minutes at High Dock) carry the "busy port" feeling. This is the honest consequence of real distances; the owner may want more (question 1).

## Simulating at real scale

The hard part: hundreds to thousands of ships on months-long voyages, at time warp up to ×10⁷ in a system (about 116 days a second), deterministic, saved, and nearly free per frame.

### Tiers of fidelity

| Tier | What it is | Where | Cost |
|---|---|---|---|
| **T0 flow** | No individual ships: a route's traffic as a rate (tonnes a year), applied to markets in closed form. | Star systems the player is not in and has not built (`ensureSystem`), and the space between stars. | Nothing per frame. |
| **T1 voyage record** | One named ship on a planned voyage: departure, arrival, transfer type, cargo, and the planned conics. Position at any time from Kepler (`kepler.ts stateAt`) on the stored legs. | Every NPC in the player's current system unless promoted. | Only at events (departure, arrival). |
| **T2 local track** | A ship within a station's control zone on a canned approach or departure path (straight-in along the port axis, braking within the docking rules, as `DockPilot` would fly it), placed kinematically. | Station traffic when the player is near but not interfering. | A few µs a frame each. |
| **T3 flown** | A full `Ship` with its NPC pilot: `planLeg`, `DockPilot`, `SurfacePilot`, `rockpilot`. Collisions, docking contacts and hull damage are real. | Within promotion range of the player, or anything the player touches. | Like the player's ship. |

**The voyage record** (T1):
```
{ ship: id, from: siteId, to: siteId, depart: t, arrive: t,
  mode: 'now' | 'cheapest' | 'fast',
  legs: [{ parent: bodyId, el: Elements, t0, t1, burn?: { dir, accel } }],
  cargo: [{ good, tonnes, bought }], passengers, fuelAfter }
```
At departure the leg is planned with a **cheap estimator**, not `planLeg`: a Hohmann-like ellipse with the departure date snapped to the next window for 'cheapest'; one Lambert solve (`lambert.ts`) for 'now'; the closed-form brachistochrone (constant acceleration, flip at midpoint) for 'fast'. Capture and escape are stored as hyperbolic legs in the planets' spheres of influence, so a record's position is continuous. It does not have to match `planLeg` to the second; it has to be a real, flyable conic, and it is re-planned properly if the ship is promoted.

**Promotion (T1 → T3):** when a record's position comes within range of the player: inside the same sphere of influence and within about 1,000 km, or within about 50,000 km in interplanetary space, or arriving at or leaving the station where the player is. The `Ship` is created from the record's state at that time (position, velocity, mass, fuel), and its pilot is given the record's goal: "be at Mars Roads by t". The pilot calls `planLeg` for the rest of the trip. A ship the player hails, docks with, collides with, tows or shoots at is pinned at T3 until the player leaves.

**Demotion (T3 → T1):** beyond twice the promotion range (hysteresis, so ships do not flip at the boundary), the record is rebuilt from the `Ship`'s actual state: its current conic plus a fresh estimate to the destination. The arrival time may shift; the event queue is updated. Nothing jumps, because the new record starts from where the ship actually is.

**T2 ↔ T3** inside a control zone: canned tracks are cheap and look right; if the player comes within about 5 km, crosses a track, or asks for a berth that is in use, the ship is promoted and flown properly from its kinematic state. A canned track must already obey the rules (thruster acceleration limits, capture speed at the port), so the switch is invisible.

**Cap:** at most about 12 ships at T3 at once (sim cost), and at most about 8 full models drawn (GPU). Beyond the cap, the nearest win; the others stay T2 or T1.

### Events and determinism

- T1 is an **event-driven simulation**: one priority queue of timed events (depart, arrive, start mining, finish mining, berth freed, refuel), processed in strict time order whatever the frame size or warp. Each event reads the state at its own time, so ×10 and ×10⁷ give the same history.
- Every choice comes from a seeded hash of (system seed, ship id, event number), like `trade.ts` (no `Math.random`, no real clock).
- Promoted (T3) ships use fixed pilot ticks, as `DockPilot` does (0.25 s), so their flight does not depend on the frame rate either. Under high warp near the player, the same rules the player's ship follows apply (warp eases down for burns: NPC burns near the player use the same "holding for burn" logic, or are flown as exact finite burns under warp as the player's are).
- The player is the only thing that breaks determinism, which is the point.

**Warm start.** A system's fleet does not need its history. When the player arrives in a system (or loads a game with no fleet for it), every ship is placed at a seeded phase of its route cycle: some in port, some mid-voyage on a real conic, some mining. This also covers Sol after a long absence: if the player has been away more than about a year of home time (e.g. a crossing between stars), Sol's fleet is warm-restarted rather than replayed, keeping only **known ships** (any the player has dealt with) and their records.

**Other star systems** stay at T0 while the player is not there; their markets keep today's closed-form relaxation, with the T0 flows folded into the equilibrium. Visited systems are dropped back to T0 when the player leaves, except known ships.

### Saving

- Saved: the current system's fleet (per ship: id, record or T3 `ShipSnapshot`, cargo, fuel, hull, flags), the event queue's next times, known ships everywhere, people with memory of the player, reputations, open contracts.
- Not saved: anything derivable from seeds (names, classes, routes, timetables, canned tracks).
- Size budget: under about 200 bytes a ship in compact JSON; Sol's 400 ships about 80 kB. Whole NPC part of a save under 300 kB (localStorage allows about 5 MB in all). A save version bump with a migration that warm-starts the fleet on old saves.
- A T3 ship mid-docking is saved as a snapshot and restored at T3, so a quick-load does not make it jump.

### Budgets (per frame at 120 fps, 8.3 ms in all)

| | Average | Worst |
|---|---|---|
| T1 events (Sol at ×10⁷ warp: roughly 20–40 events a frame, each a few µs: market update, one estimator solve) | 0.1 ms | 0.5 ms (time-sliced: if the queue falls behind, it catches up over the next frames, which nobody can see far away) |
| T2 tracks (up to about 30) | 0.05 ms | 0.1 ms |
| T3 flown ships (up to about 12; `planLeg` calls spread over frames, at most one a frame) | 0.3 ms | 1 ms |
| Contacts and labels | 0.05 ms | 0.1 ms |
| Rendering: ≤ 8 merged ship models, the rest as glints or nothing | 0.5 ms GPU | 1 ms |
| Memory: records, people, queue | about 5 MB | 20 MB |

Tests measure the T1 event cost and the 20-year warm-run time headlessly; the frame cost is checked with `space.fx.timings` in the browser.

## Economy coupling

**Proposal: NPC trades are real stock movements on top of the existing model, not a replacement of it.**

- A tramp or liner at departure **buys** its cargo from the station's market with the same integrals as the player (`trade.ts` needs an account parameter, or a market-only variant that moves stock without the player's credits). On arrival it **sells**. Prices dip after a big delivery and rise after a big purchase, then relax back with each good's time constant (2–6 weeks).
- Today's relaxation and seeded drift stay. Relaxation keeps the system stable: it stands for each station's own production and consumption and all traffic not modelled, and it always pulls stock back to equilibrium, so NPC impulses cannot run away. That is the main safeguard.
- **Visible consequences:** "Brig Mary Tregarthen landed 800 t of metals at Mars Roads yesterday; price down 11%". Competition: the player and a tramp both racing to the same thin market. News of a glut at Mars reaches Earth only after the light-time and the next packet.

**Leaving the player room to profit:**
- **Liners** (most tonnage) carry contract freight on timetables and ignore prices; their effect is a steady, predictable pulse.
- **Tramps** see prices only as old as their information (the station they are at, plus news carried by arriving ships and light-time broadcasts), and choose by weighted chance among their top few routes, not always the best. They are few, and slow (they coast: economy transfers).
- **Each NPC's cargo is capped** at its hold, and its purse limits it, like the player.
- **Balance test** (headless, like `mining.test.ts`): run Sol for 20 years with NPCs on. Checks: no price outside 0.4–2.5× base for more than a few weeks; no good stuck empty at any station; the player's best Economy loop still earns 70–110% of today's (about 2,300 cr a day on a 25,000 cr purse).

**Later, optional:** let the trailing average of NPC deliveries move each station's equilibrium (a station that is fed well grows; one starved shrinks). More alive, but needs a stability analysis; only after the simple version has been played.

## Seeing them

- **Labels:** promoted ships and records within a range get labels with class and name ("brig Mary Tregarthen"), sharing the label layer and its clutter rules. Hidden by default beyond a distance, toggled like orbits.
- **Drive glint:** physics makes torch ships visible across a system. A 2,000 t ship burning at 1 g with exhaust at 10,000 km/s puts out of order 10¹⁴ W of jet power, so its exhaust glow is a real point of light from AU away. NPC records on 'fast' legs show the existing far glint at their light-delayed position; coasting ships are dark.
- **Station traffic:** T2 tracks at the ports: ferries coming in, yard hoys moving containers, landers between Port Tranquil and Midbay Hard landing on the real pads with `SurfacePilot`, ships docked at many ports (stations are kilometres across with many docks).
- **Contacts panel** (new `ui/contacts.ts`): what the ship can know, not what the game knows:
  - **Transponders:** every lawful ship broadcasts identity and state. Shown with the **real light-time delay**: a ship 3 AU away is shown where it was 25 minutes ago (retarded position from the record: solve t' = t − |r(t')|/c by two or three iterations, cheap because records are analytic).
  - **Drive flares:** any burning ship in the system, transponder or not.
  - **Close sensing:** within a few thousand km, anything, by radar and optics.
  - Columns: name, class, distance, range rate, light-time, status (docked, in transfer to X, burning, mining, out of fuel). Click to focus the camera or set as target.
- **Radio and hailing:** a hail to a ship 10 light-minutes away is answered no sooner than 20 minutes later (plus the master's own delay), shown in a message log with sent and received times. Fixed menus first (question 2). Port control talks on arrival: berth assigned, approach lane, speed limit.

## Interactions

- **Contracts** (station board, from brokers), generated deterministically from the same economy as the NPCs:
  - **Cargo runs:** liner freight that missed its sailing; deadlines checked against a real feasible transfer (an Economy leg, or a 'fast' leg costing fuel), pay scaling with urgency.
  - **Passenger runs:** people with a deadline and comfort needs; a Packet's berths.
  - **Tows:** an ore container or a small rock to a refinery (with the grapple, `grapple.ts`, and the hoy when it exists).
  - **Rescue:** an NPC that ran dry (records can end "out of fuel" on a real coasting orbit). Distress call delayed by light-time; the player matches orbit, docks ship to ship and transfers propellant, or tows her in. The cutters answer the same calls, so it is a race.
- **Buying cargo from NPCs:** at a station from a master who has just arrived (cheaper than the market, before it is sold in), or in space after a rendezvous and ship-to-ship docking.
- **Reputation:** per station and per faction, from contracts kept or broken, rescues, fines and dealings. Gates better contracts, berth priority, credit, and (later) whether cutters wave you through.
- **Hiring crew:** from the station's crew pool. Ties into ship ownership: a hired master can run an owned ship as a T1/T3 NPC on a route the player sets, sending back profit (and sometimes trouble).
- **Derelicts and towing:** wrecks from NPC accidents (rare, from real collision or fuel events) drift on rails; tow one in with the grapple for salvage, after the salvage rules of its faction.
- **Combat hooks (sketch only, for N6):**
  - **Gunnery ranges** follow light-time and projectile speed: at 1,000 km a 10 km/s slug takes 100 s, enough to dodge, so hits come at short range or against a ship that cannot manoeuvre (out of fuel, docked, clamped to a rock). Long-range gunnery is about predicting a coasting target's conic, which the records make exact.
  - **Torch exhaust is itself deadly** at short range; the port rules below exist because of it.
  - **Clamp-and-board:** dock with or clamp a disabled ship; crew numbers decide.
  - **Prizes:** tow a captured ship to a station and sell her and her cargo through a prize court; reputation consequences for whose ship it was.

## Factions and the legal frame (light)

- **Station owners** (each station's port authority): berth fees, port rules, harbour master.
- **Carrier lines:** own the Indiamen; fares, timetables, freight.
- **Miners' guild:** at mining bases and asteroids; claims on rocks, ore prices at refineries.
- **Revenue service:** the cutters; customs, rescue, enforcement of port rules.
- **Independents:** tramps and the player.
- **Port rules, from the physics:** within a station's control zone (say 50 km) no main drive firing (torch exhaust would cut a station apart), speed limits on the approach lanes, use the assigned port. **Fines** for collisions (from `collision.ts` damage), firing the drive in the zone, blocking a port (staying docked past the berth time without paying), and leaving with unpaid fees. Fines go to the station's ledger and cost reputation.

## How it fits the code

| Piece | Where | Change |
|---|---|---|
| Class table | from ship ownership (e.g. `sim/shipclass.ts`) | NPCs reference a class id; no Packet constants in NPC code. |
| Fleet, records, event queue, warm start | new `sim/fleet.ts` | Pure, seeded, testable headless. |
| Cheap leg estimator | new `sim/legestimate.ts` | Hohmann, single Lambert, brachistochrone; returns legs as stored patches. |
| NPC pilots | new `sim/npcpilot.ts` | Wraps `planLeg`, `DockPilot`, `SurfacePilot` with a goal and a deadline; promotion and demotion. |
| Canned station tracks | new `sim/porttraffic.ts` | Approach and departure paths per port, berth allocation. |
| Markets | `sim/trade.ts` | Trades on behalf of an NPC account; market-only buy and sell; news carried by ships. |
| People, contracts, reputation | new `sim/people.ts`, `sim/contracts.ts`, `sim/reputation.ts` | Seeded casts per station; contract generation and checking. |
| Contacts, comms | new `ui/contacts.ts`, `ui/comms.ts` | Light-delayed contacts and messages. |
| Rendering | `main.ts`, `render/ships/*`, `render/plume.ts` | NPC models through the class table's builder; glints for far burners; labels. |
| Save | `save.ts` | Fleet part, version bump, warm-start migration. |
| Debug hooks | `space.npc` | `list()`, `info(id)`, `promote(id)`, `demote(id)`, `goto(id)` (camera), `events(n)`, `warmStart()`, `market(siteId)` (recent NPC trades). |

## Stages

Sizes: small (one agent job), medium (one job plus a browser pass), large (several jobs).

- **N0: class table hook.** Wait for or share the ship-ownership class table; add NPC fields (role, typical routes). Small. Tests: every class has mass, hold, tanks, acceleration.
- **N1: voyage records that move markets** (medium; sim only). `fleet.ts`, `legestimate.ts`, event queue, warm start, NPC trades through `trade.ts`, save. Tests: determinism (same history at different step sizes and warps), records' positions continuous across legs, estimator conics hit the destination within tolerance, the 20-year balance test, event cost under budget, save round trip.
- **N2: promoted ships near the player** (large). `npcpilot.ts`, promotion and demotion with hysteresis, T2 port tracks, berth allocation, NPC models through the class builder (Packet and hoy models exist; other classes appear as Packet variants until their models are built), labels and glints. Tests: promote then demote returns a record within tolerance of the original arrival; no two ships given one port; canned tracks obey thruster and capture limits. Browser pass at High Dock and Port Tranquil (budget two, as for every graphics job).
- **N3: contacts panel and hailing** (medium; the contacts panel is built, see above). Transponders, drive flares, close sensing, light-time positions, message log with delayed replies, port control. Tests: retarded positions, reply times.
- **N4: contracts** (medium). Cargo, passengers, tows, rescue; feasibility checks against real transfers; people at stations. Tests: every offered contract is feasible; pay against the balance figures.
- **N5: reputation, factions, port rules and fines** (medium). Tests: fines from collision events and drive firing in the zone.
- **N6: hostile NPCs** (large; with the combat stage). Privateers, gunnery, boarding, prizes. Planned with combat.
- **N7: carriers on timetables** (small to medium). Indiamen sail on schedules with NPC ships in their berths; the player can still order a private passage (question 4).

Order: N0, then N1. N2 and N3 can run in parallel after N1. N4 needs N3 (people and comms). N5 any time after N2.

## Open questions for the owner

1. **How many, how busy?** The real-scale numbers above give a few long-haul arrivals a day across Sol, and a busy port mainly from local traffic. Is that alive enough, or should Sol have several times more ships (costs CPU and save size, but nothing physical)?
2. **Talking to NPCs:** fixed menus with generated text, or free-text conversation through a language model (needs a key, network, cost per message, and a public repo must not hold the key)? Proposal: menus first, a model later as an option.
3. **NPCs and the economy:** should NPC trades just move stock on top of today's model (safe, proposed), or should NPC traffic eventually set each station's equilibrium (more alive, riskier)? How much should NPCs compete with the player?
4. **Carriers:** should Indiamen sail on timetables carrying NPC ships (wait for the next sailing, or pay extra for a private passage), and do NPCs travel between stars at all, or only appear already there?
5. **Factions and names:** names and character of the station owners, carrier lines, guild and revenue service; and how much faction politics.
6. **Violence:** how dangerous should space be before the combat stage (none, accidents only, rare piracy)? And later: can the player become a pirate?
7. **People:** how deep should station characters go: names and roles only, or recurring people with memory and personal missions?
