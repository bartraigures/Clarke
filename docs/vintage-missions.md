# Vintage missions: plan

Owner, 2026-12-13: "Another thing to plan- vintage missions. Some quite complex. I want you to plan an
Apollo 11 mission that's playable. In auto it would do what it did, but people can play it manually or
differently. Real to life as possible. And with the known figures it will test our physics very well."

Owner's later answers folded in (same day):

- **Flown in the game's present**, not in 1969: the player's own date, the same world and the same
  save as normal play. The flight plan keeps the real mission's shape and figures; the geometry that
  depends on the date (Moon phase, the light at the landing site, launch window, TLI time) is
  re-planned for the present date. Comparisons are made against the real figures that do not depend
  on the date. A 1969 start stays an optional later idea at most (section 9).
- **The goal:** land next to the real site, beside today's Tranquility Base (`src/sim/apollo11.ts`),
  without harming it (section 5.4).
- **Multi-stage vehicles** get their own full design (section 4), built on the real `Ship` code.

This is a plan only: no game code is written yet. Every historical figure below is from memory and
marked CHECK with its usual source:

- **MR**: Apollo 11 Mission Report, MSC-00171 (November 1969).
- **SFER**: Saturn V Launch Vehicle Flight Evaluation Report AS-506 (MPR-SAT-FE-69-9).
- **AFJ**: Apollo Flight Journal (and the Apollo Lunar Surface Journal, ALSJ, for the surface).
- **PK**: the Apollo 11 Press Kit (July 1969) and the CSM/LM news references, for hardware figures.

Verifying them needs those documents; any download needs the owner's permission first (file, source,
size). All four are public-domain US government documents, a few MB to ~60 MB each as PDFs.

---

## 1. A general framework for vintage missions

A vintage mission is **data plus a few generic mechanisms**, so later flights (Vostok 1, Gemini 6A/7
rendezvous, Apollo 13 on the LM lifeboat, Apollo 15 with a rover, Voyager 2) reuse it.

### 1.1 What a mission is (data, `src/sim/vintage/missions/<id>.ts`)

| Part | Contents |
|---|---|
| `id`, `title` | `apollo11`, "Apollo 11" (how real names show: question 1) |
| Vehicles | One `StackDef` per vehicle (section 4): stages, engines, propellant, RCS, docking ports, aero shapes, gear |
| Sites | Launch site (body, lat, lon, azimuth limits), target sites (with alternates), recovery area |
| Flight plan | Ordered `PlanEvent`s, timed in **mission time** (GET, seconds from lift-off), each with a kind (burn, staging, jettison, separation, docking, undocking, landing, lift-off, entry, chute), the vehicle, the engine, attitude rule, and a **target** (the orbit, perilune, landing point the event aims at), never only a raw Δv |
| Window rules | What the date must satisfy (sun elevation at the site at landing, free-return possible, launch azimuth limits, daylight at launch and recovery): section 5.1 |
| Reference figures | `Figure`s: name, value, unit, tolerance, date-independent or not, source, CHECK flag (section 2) |
| Checkpoints | Named start points ("On the pad", "Parking orbit", "Before TLI", "Lunar orbit, undocked", "Before PDI", "On the surface", "Before TEI", "Entry interface"): each made by running the historical plan headlessly up to that point (never stored state vectors that go stale with the date) |
| Aborts | Which abort modes exist when (section 6.3) |
| Scoring | Which figures are compared and how (section 6.4) |

### 1.2 Generic mechanisms (reused by every mission)

| Mechanism | File (proposed) | Notes |
|---|---|---|
| Multi-stage vehicles, jettison, spent stages | `sim/stack.ts`, `sim/spent.ts` | Section 4. Also useful to the game's own ships (drop tanks). |
| Chemical engines | in `sim/stack.ts` | Thrust and Isp vary with ambient pressure; throttle range; restarts; ullage. |
| Window planner | `sim/vintage/window.ts` | Finds the next present-day date that meets the mission's window rules, then times every event backwards from the target event (landing) and forwards from launch. |
| Historical pilot | `sim/vintage/historical.ts` | Flies the flight plan event by event, closed-loop to each event's target (section 6.1). |
| Flight recorder | `sim/vintage/record.ts` | Logs every event with time, masses, propellant, Δv, orbit, g, heating, landing point; feeds scoring and tests. |
| Second-crew pilot | `sim/vintage/crewpilot.ts` | Flies a vehicle the player is not flying (the CSM in lunar orbit; Collins's rescue options). |
| Mission panel | `ui/mission.ts` | GET clock, next event and countdown, flight-plan list, comparison table, checklist lines, "take over" / "hand back". |
| Mission save section | `save.ts` | Mission state inside the normal save (version bump): section 4.9. |

### 1.3 Where missions live in the world

The world is the normal present-day game: High Dock, Port Tranquil, NPC traffic, the player's other
ships. The mission vehicles are a **heritage replica** run on 1969 hardware and real chemical
propellants (no caloric), flown from the real launch site (proposal; question 2). They are ships in
the player's fleet for the duration (`sim/fleet.ts`), so switching, the fleet panel and saves work as
for any ship. Afterwards the returned capsule and anything left in space stay in the world (section
4.7): the player's own descent stage stands for good a few hundred metres from Eagle's.

---

## 2. Apollo 11 as flown (July 1969)

GET (ground elapsed time) runs from lift-off: 16 July 1969, 13:32:00 UTC (09:32 EDT), Launch Complex
39A, Kennedy Space Center (28.608 N, 80.604 W; CHECK, PK). Crew: Neil Armstrong (commander), Michael
Collins (CM pilot), Edwin "Buzz" Aldrin (LM pilot). Spacecraft: CSM-107 "Columbia", LM-5 "Eagle";
launch vehicle Saturn V AS-506.

**Column D:** D = date-independent (compared and scored in the present-day flight); d = depends on the
date or geometry (shown for interest, not scored); h = hardware figure (used to build the vehicles).

### 2.1 Vehicle figures (h; all CHECK, PK and SFER)

| Item | Figure |
|---|---|
| Whole vehicle at lift-off | about 2,938 t (6.48 million lb); 110.6 m tall |
| S-IC (first stage) | 42.1 m x 10.1 m; dry about 131 t; propellant about 2,150 t (RP-1 and liquid oxygen); 5 F-1 engines, together about 34.0 MN at sea level (flight value nearer 34.5 MN), about 38.7 MN in vacuum; Isp about 263 s sea level, 304 s vacuum; outer four engines gimballed |
| S-IC/S-II interstage | about 5 t, dropped about 30 s after S-II ignition ("second plane separation") |
| S-II (second stage) | 24.9 m x 10.1 m; dry about 36 t; propellant about 444 t (LH2/LOX); 5 J-2, each about 1,000 kN vacuum at mixture ratio 5.5 (about 820 kN after the shift to about 4.5); Isp about 421-424 s |
| S-IVB (third stage) | 17.8 m x 6.6 m; dry about 11.3 t; propellant about 107 t; 1 J-2, restartable once, about 900-1,000 kN, Isp about 421 s; APS ullage motors and attitude modules; Instrument Unit 0.9 m ring on top (about 2 t) |
| Spacecraft-LM adapter (SLA) | 8.5 m tapered shroud; four panels jettisoned at transposition |
| Launch escape system | 10 m tower, about 4.2 t; solid escape motor about 650 kN; jettison motor |
| Command module | 3.9 m wide, 3.2 m tall; about 5.56 t at launch, 5.0 t at splashdown; L/D about 0.3 (offset centre of mass); ablative heat shield |
| Service module | 3.9 m wide, 7.5 m long with the engine bell; about 23.2 t wet, of which about 18.4 t propellant (Aerozine-50 / N2O4); SPS engine about 91.2 kN, Isp about 314 s, not throttleable; four RCS quads (445 N thrusters) |
| CSM total | about 28.8 t at launch |
| LM total | about 15.1 t (LM-5) |
| LM descent stage | about 10.3 t wet, about 2.0 t dry, about 8.2 t propellant; DPS engine 45.0 kN maximum, throttle 10-60 % plus full thrust (65-92 % avoided), Isp about 311 s; four legs, footpads 9.4 m apart; 1.7 m contact probes on three legs |
| LM ascent stage | about 4.8 t wet, about 2.4 t propellant; APS engine 15.6 kN, Isp about 311 s, not throttleable; 16 RCS thrusters (445 N) |

### 2.2 Timeline and figures

| GET | Event | Figures (CHECK) | D | Source |
|---|---|---|---|---|
| -0:00:08.9 | Ignition sequence | F-1s start in pairs | D | SFER |
| 0:00:00 | Lift-off | 13:32:00 UTC 16 July | d | MR |
| 0:00:12 | Roll and pitch programme start | roll to azimuth 72.06 deg (from 90 deg pad azimuth) | d (azimuth) | SFER |
| 0:01:06 | Mach 1 | about 7.5 km up | D | SFER |
| 0:01:23 | Max Q | about 35 kPa (735 lb/ft2), about 13 km up | D | SFER |
| 0:02:15.2 | S-IC centre engine cutoff | | D | SFER |
| 0:02:41.6 | S-IC outboard cutoff | about 67 km up, about 2.76 km/s inertial; peak load about 3.9-4 g | D | SFER |
| 0:02:42.3 | S-IC/S-II separation, S-II ignition (0:02:44) | | D | SFER |
| 0:03:12 | Interstage jettison | | D | SFER |
| 0:03:17.9 | Launch escape tower jettison | | D | MR |
| 0:07:40.6 | S-II centre engine cutoff (planned, against pogo) | | D | SFER |
| 0:09:08.2 | S-II outboard cutoff; S-II separation; S-IVB ignition (0:09:12.2) | about 176 km up, about 6.8 km/s | D | SFER |
| 0:11:39.3 | S-IVB first cutoff (burn about 147 s) | | D | SFER |
| 0:11:49.3 | Earth orbit insertion | 185.9 x 183.2 km (100.4 x 98.9 nmi), incl. 32.52 deg, 7,792 m/s (25,567 ft/s), period about 88.2 min | D (inclination d) | MR, SFER |
| 2:44:16.2 | TLI ignition (S-IVB second burn), over the Pacific, second orbit | burn about 347 s; Δv about 3,180 m/s (CHECK); cutoff 2:50:03 at about 334 km, about 10,830 m/s inertial | D | MR, SFER |
| 3:17:04.6 | CSM separation from S-IVB; SLA panels open | | D | MR |
| 3:24:03.7 | Transposition and docking with the LM | | D | MR |
| 4:17:03 | LM extraction (ejection from the S-IVB) | | D | MR |
| 4:40 | S-IVB evasive burn, then LOX dump and APS burns: "slingshot" past the Moon into solar orbit | | D | SFER |
| 11:22 | MCC-1 cancelled | | D | MR |
| 26:44:58.7 | MCC-2 (SPS, about 3 s) | Δv about 6.4 m/s (20.9 ft/s) | D (small: depends on TLI errors) | MR |
| 53:55 / 70:52 | MCC-3, MCC-4 cancelled | | D | MR |
| about 61:40 | Enters the Moon's sphere of influence | about 62,600 km from the Moon (CHECK) | d | AFJ |
| 75:49:50.4 | LOI-1 (SPS about 357.5 s, behind the Moon) | Δv about 889 m/s (2,917 ft/s); orbit about 114 x 313 km (61.3 x 169 nmi; CHECK which pair) | D | MR |
| 80:11:36.8 | LOI-2 (SPS about 17 s) | Δv about 48 m/s (159 ft/s); orbit about 100 x 122 km (53.7 x 65.7 nmi) | D | MR |
| about 100:12 | Undocking ("The Eagle has wings") | | D | MR |
| 100:39:52.9 | CSM separation burn (RCS) | about 0.8 m/s radial | D | MR |
| 101:36:14 | DOI (DPS about 30 s, 10 % then 40 % thrust) | Δv about 23 m/s (76.4 ft/s); orbit about 107 x 15.7 km (perilune 50,000 ft) | D | MR |
| 102:33:05 | PDI (powered descent initiation), P63 braking phase | about 15 km up, about 1,690 m/s, about 480 km from the site; windows-down, then yaw to windows-up at about 102:37 | D | MR, AFJ |
| 102:38:22 | First 1202 programme alarm ("executive overflow") | continued: GO from the ground | D | AFJ |
| 102:39:02, 102:42:18, 102:42:43 | 1202, 1201, 1202 alarms (CHECK times) | | D | AFJ |
| about 102:39:31 | Throttle recovery (full thrust to about 57 %) | | D | MR |
| 102:41:32 | P64 approach phase ("high gate") | about 2.3 km up, about 7.5 km from the site (CHECK) | D | MR |
| about 102:43:20 | Armstrong takes semi-manual control (P66, rate of descent) at about 140 m | the computer's aim was on the boulder field near West crater; he flew on west, about 400 m (1,100 ft) further (CHECK) | D | AFJ |
| 102:44:31 / 102:45:02 | "60 seconds", "30 seconds" (to the bingo call) | | D | AFJ |
| 102:45:39.9 | Touchdown ("contact light", then "The Eagle has landed") | 20:17:40 UTC 20 July; 0.67416 N, 23.47314 E (LROC 2016, in `sim/apollo11.ts`); about 6.5 km beyond the planned point (CHECK); vertical about 0.5 m/s, small drift (CHECK); propellant left about 45 s of hover to dry tanks, later analysis (about 25 s to the low-level abort call) (CHECK) | D (sun elevation about 10.8 deg: d) | MR, ALSJ |
| | Powered descent totals | about 12 min 35 s of DPS; Δv about 2,040 m/s planned, flown slightly more (CHECK) | D | MR |
| 109:24:15 | First step (02:56:15 UTC 21 July) | EVA 2 h 31 min, hatch open 109:07:33 to closed 111:39:13; 21.6 kg of samples | D | MR |
| 124:22:00.8 | LM lift-off (APS about 435 s) | Δv about 1,850 m/s (6,070 ft/s, CHECK); insertion orbit about 17 x 87 km (9.4 x 47.3 nmi) | D | MR |
| 125:19:35 | CSI (RCS) | Δv about 15.7 m/s (51.5 ft/s) | D | MR |
| 126:17:46 | CDH (RCS) | Δv about 2.5 m/s (8.2 ft/s, CHECK) | D | MR |
| 126:57:00 | TPI (RCS) | Δv about 7.5 m/s (24.6 ft/s, CHECK); two small midcourse trims, then braking | D | MR |
| 128:03:00 | Docking | | D | MR |
| 130:09:31 | LM ascent stage jettisoned, left in lunar orbit | | D | MR |
| 135:23:42.3 | TEI (SPS about 151 s, behind the Moon) | Δv about 1,000 m/s (3,283 ft/s) | D | MR |
| 150:29:57 | MCC-5 (SPS about 10 s) | Δv about 1.5 m/s (4.8 ft/s) | D | MR |
| 194:49:12.7 | CM/SM separation | | D | MR |
| 195:03:05.7 | Entry interface (121.9 km, 400,000 ft) | 11,032 m/s (36,194 ft/s) inertial, flight-path angle -6.48 deg | D | MR |
| about 195:05 | Peak load | about 6.5 g (CHECK) | D | MR |
| about 195:12 | Drogues at about 7.3 km (24,000 ft); mains at about 3 km (10,000 ft) | three 25.4 m mains; about 9 m/s at splashdown (CHECK) | D | MR |
| 195:18:35 | Splashdown | 16:50:35 UTC 24 July; 13.30 N, 169.15 W (CHECK), about 24 km from the recovery ship; landing area moved about 400 km downrange before entry for weather (CHECK); turned over (stable II), righted by bags | D (place: d) | MR |

Spent hardware (D): S-IC into the Atlantic about 560 km downrange; S-II into the Atlantic about 4,200
km downrange; S-IVB past the Moon into solar orbit; Eagle's ascent stage left in lunar orbit (fate
unknown; a 2021 study suggests it may still be there); descent stage on the Moon; SM broke up on
entry.

**The 1202/1201 alarms (D, CHECK, AFJ):** the rendezvous radar switch was in a position that made
its resolver interface steal computer time (a phase mismatch between two 800 Hz supplies); the
guidance computer's executive ran out of core sets (1202) or VAC areas (1201), restarted, and kept the
guidance going. The game will not emulate the computer; the alarms are events with real effects
(section 6.2; tone: question 7).

### 2.3 Date-independent checks the simulation must pass

These do not move with the date and make the physics test (section 8):

1. Ascent: staging times, altitudes and speeds at S-IC and S-II cutoff, max Q and its time, peak g,
   insertion into 185 x 183 km with propellant left matching the real S-IVB load at TLI.
2. TLI Δv and burn time for the same S-IVB mass (patched conics change it a little: tolerance).
3. LOI-1 and LOI-2 Δv and burn time, the orbits they give.
4. DOI Δv; powered descent duration, Δv and propellant left (for a landing at the real distance
   from PDI); APS ascent Δv and orbit; rendezvous Δv sum.
5. TEI Δv; entry speed at 121.9 km for a return from the Moon; peak g, heating, range flown, time
   from entry interface to splashdown.
6. Masses through the flight (every stage and spacecraft, before and after each burn): the rocket
   equation and the burn durations agree.

---

## 3. What the game has, and what it lacks

### 3.1 Has (and reuses)

| Need | Code |
|---|---|
| Tranquility Base as it is now: the descent stage, flag knocked flat, experiments, discarded items, Little West, boot prints, LROC coordinates | `sim/apollo11.ts` (`EAGLE`, `OBJECTS`, `CRATERS`, `WALKS`, `bootPrints`, `siteRelief`, `withSite`), `render/apollo11.ts` (`buildDescentStage`, `buildTranquility`, `siteGroundJob`) |
| 2 km keep-out for the landing autopilot; touching the hardware counts as an obstacle | `heritageRefusal`, `heritageNear`, `heritageObstacle` (`sim/apollo11.ts`); used by `SurfacePilot` (`surfacepilot.ts` about line 565) and `ship.obstacle` (main.ts) |
| A finite-exhaust drive with the rocket equation | `Ship.fixedThrust`, `exhaustVelocity`, `accelNow` (accel grown by propellant burned), `propellant`, `dryKg`, `propKg`, `dvCapacity`, `dvSpent` (`ship.ts`) |
| Remapping the flown figures from masses (the model for staging) | `Ship.retank()` for the tender's two tanks (`ship.ts`), `fitClass`, `applyClassLoad` (`shipclass.ts`) |
| Finite-burn prediction, manoeuvre nodes, warp through burns, warp-invariant integration | `ship.ts` (`thrustAdvance`, `ignitionTime`, burn state) |
| Air: US Standard 1976 for Earth, drag, lift by attitude, Sutton-Graves and Tauber-Sutton heating, skin temperatures, ablators | `aero.ts` (`airOf`, `density`, `pressure`, `aeroForce`, `HEAT_SHIELDS`), `airflight.ts` (`flyAir`, `rk4Air`, `AirSample`) |
| Lifting entry with bank-angle range control, L/D about 0.3 (as Apollo's) | `entry.ts` (deorbit, entry predictor-corrector, `guideAirBrake`), Lighter's `LIGHTER_ENTRY` |
| Ascent through air (gravity turn, g limit, coast, circularise) | `entry.ts guideAirAscent` |
| Powered descent with explicit guidance, ascent to orbit | `surface.ts guideDescent`, `surfacepilot.ts` (`landAt`, `climbToOrbit`) |
| Moon height map (2880 x 1440, about 3.8 km a pixel) plus generated detail, rocks, shadows at a low sun | `worldrelief.ts`, `grounddetail.ts`, `rockfield.ts`, `shadows.ts`, `terrainshadow.ts` |
| Two ships at once: one flown, the others coasting on rails; carried ships' mass counted in the host | `fleet.ts` (`advance`, `carriedMass`, `carriedBy`), `cradles.ts` |
| Rendezvous and docking autopilots | `rendezvous.ts` (`fleet:<id>` stand-in bodies), `dockpilot.ts`, `cradlepilot.ts`, `docking.ts` capture rules |
| Loose objects on rails | `hulk.ts` (stand-in body, not saved), `npcloose.ts` (RK4 on a fixed grid then rails, saved as how it began) |
| Earth bases and air landings | Holdfast Landing, Cockle Staithe (generated, `worldground.ts`) |
| Buoyancy and water physics (under ice) | `hydro.ts`, `undersea.ts` |

### 3.2 Lacks (by area)

| Gap | Where | Size |
|---|---|---|
| **Multi-stage vehicles**: one tank per ship (two for the tender); no stages, jettison, spent stages | `ship.ts`, `shipclass.ts` | Large (section 4) |
| **Thrust and Isp against ambient pressure** (F-1: 34.0 MN at sea level, 38.7 MN in vacuum) | `ship.ts accelNow` has no air term; `AirSample` carries `rho` and `T`, so `pressure(air, h)` is to hand in `airflight.ts` | Small |
| **Throttle range and engine kinds**: DPS 10-60 % plus full; SPS and APS on/off; minimum impulse, restarts, ullage | `ship.ts controls.main` is 0..1 continuous | Small-medium |
| **Burns across staging**: a burn's prediction assumes one drive (`ignitionTime`, `thrustAdvance` with one `accelNow`) | `ship.ts`, `autopilot.ts planLeg` | Medium |
| **Launch-vehicle guidance**: pitch programme plus iterative (linear-tangent) guidance to an insertion target | `entry.ts guideAirAscent` is a gravity turn for one stage | Medium |
| **Free-return TLI targeting and the window planner** (sun at the site, launch azimuth, free return) | new | Medium |
| **Landing near Tranquility Base**: the 2 km keep-out refuses it; West crater and its boulder field are not in the ground (only Little West and Double Crater) | `sim/apollo11.ts` | Small-medium |
| **Lunar module guidance as flown**: P63 (braking, quadratic-acceleration targeting), P64 (approach with landing-point redesignation), P66 (rate of descent), contact-light cutoff | `surface.ts guideDescent` is close to P63; P64/P66 new | Medium |
| **Gear rules per class**: touchdown limits are global (2 m/s down, 1 m/s across, 5 deg) | `surface.ts TOUCHDOWN`, `classifyTouchdown` | Small |
| **Two crewed vehicles flying on their own**: non-flown ships only coast; a docked stack whose *carried* ship fires its engine (LM DPS pushing the stack, Apollo 13) | `fleet.ts advance`, cradles | Medium |
| **Docking port to port** (probe and drogue, CSM nose to LM top hatch) rather than a cradle | `cradles.ts`, `docking.ts` | Small-medium |
| **Parachutes** (none anywhere in `src/`) | new `sim/chutes.ts` | Small-medium |
| **Splashdown**: a touchdown on the sea is "lost" (`judgeTouchdown`, `landings.ts`); the Lighter refuses sea landings | `worldground.ts`, `landings.ts`, `hydro.ts` (buoyancy exists, flat frame) | Medium |
| **Mass properties**: attitude is driven by a fixed `rcsAngular` (rad/s^2) per class; no inertia tensor, no centre of mass | `ship.ts` | Small (as data per stage; section 4.6) |
| **Mission clock, panel, scoring, recorder** | new | Medium |
| **Launch pad** (mobile launcher tower, flame trench) at LC-39A | new model and a fixed Earth site | Medium |

### 3.3 Fidelity notes (not on the critical path)

Found while reading; they matter for a 1969 start (section 9) and for realism in general, not for the
present-day mission (which plans with the game's own Moon):

- **The Moon is on fixed J2000 Kepler elements** (`sol.ts`, `moon(384400, 0.0549, 5.145, ...)`)
  propagated with `orbitMu` = Earth + Moon, so its period is 27.28 d (real sidereal 27.32 d), its
  node does not regress (18.6 years) and its perigee does not advance (8.85 years); the Sun's large
  perturbations (evection, variation) are absent. A probe (a throwaway vitest, not committed) put the
  game's Moon at an elongation of 182 deg from the Sun at the real launch (real: a crescent, about
  25-30 deg) and 231 deg at the real landing (real: about 80 deg); on 2026-12-13 the game has 227 deg
  where the real Moon is a young crescent. Fix later with a lunar ephemeris (Meeus/ELP series, or a
  JPL Horizons table blended like the comets in `comets.ts`; download needs permission).
- **No lunar libration**: `surface.ts spinAngle` keeps longitude 0 facing Earth at every instant; the
  real Moon turns uniformly and librates up to about 7.9 deg in longitude, 6.7 deg in latitude.
- **Earth's rotation**: `dayHours: 23.9345` with `spin0: 280.46` drifts about 5 deg of longitude over
  30 years (GMST rate is 360.98564736629 deg/day, i.e. 23.93446959 h). A one-line fix; worth doing
  anyway since launch sites and Earth bases depend on it.
- **Planets held fixed at J2000 elements** (no secular rates): fine for 2026, but a Voyager mission
  (1977-1989) would want the JPL rates or a table.
- **Patched conics** everywhere: the real cislunar flight is a three-body problem. Each burn's target
  (perilune, orbit) is reachable in both, with slightly different Δv; tolerances in section 8 allow
  for it. An optional restricted n-body coast would be a later physics stage (section 7, V9).
- **Point-mass Moon**: no mascons (part of why Eagle landed long).

---

## 4. Multi-stage vehicles (`sim/stack.ts`)

Owner: "You'll need to think about how multi stage will work." Designed against `ship.ts` as it is.

### 4.1 What the code already gives

- `Ship` flies one active drive with finite exhaust speed: `fixedThrust = true` makes
  `accelNow = accel * exp(min(dvSpent, dvCapacity) / exhaustVelocity)`, i.e. constant thrust and
  falling mass; `propellant` (share left) and `propellantKg = propKg * propellant` follow from
  `dvSpent` and `dvCapacity`. This is exactly a chemical stage once `exhaustVelocity` is about 3 km/s
  (SPS, DPS, APS), 2.6-3.0 km/s (F-1) or 4.1 km/s (J-2).
- `Ship.retank()` already remaps those figures from masses for the tender (`dual`): dry, load, a
  clamped rock and the idle tank as dead mass, then `dvCapacity = ve * ln((m + P) / m)`,
  `accel = thrust / (m + P)`. **Staging is the same operation**: change what counts as dead mass and
  which tank and engine are live, then recompute.
- `fleet.ts carriedMass` counts a cradled ship's mass in her host's; non-flown ships coast on rails
  (`Fleet.advance`).
- `npcloose.ts` already flies a loose object on a fixed RK4 grid, then rails, and saves only how it
  began: the model for a dropped stage.

### 4.2 The model

A **Stack** is an ordered list of **elements**, bottom first, each either a **stage** (tank plus
engines) or a **jettisonable item** (escape tower, interstage ring, SLA panels, the LM descent stage
acting as a launch platform, the SM before entry). Each element:

| Field | Notes |
|---|---|
| `id`, `name`, `dryKg` | |
| `propKg` (full) and `propNowKg` | Per tank; a stage may have one tank set (oxidiser and fuel lumped, as one mass) |
| `engines` | count; each `thrustVac`, `thrustSL`, `ispVac`, `ispSL` (or nozzle exit area `Ae` and pressure-free thrust: `F(p) = Fvac - p Ae`, which is exact and needs one number), `throttle` (`null` = on/off; or `[min, max]` plus forbidden bands, as the DPS's 60-92 %), `restarts` (S-IVB: 1; SPS: dozens; APS: 1 in practice), `ullage` (needs settling thrust first: S-IVB APS motors, SM RCS), `gimbal` (deg), mixture-ratio steps (S-II: a time or event switch to a lower thrust and slightly higher Isp) |
| `aero` | `AeroShape` (`aero.ts`), so the air sees the stack as it is now: the whole Saturn V, then S-II/S-IVB/CSM, then the CM alone base-first |
| `rcs` | Thruster push and turning authority while this is the top live part (section 4.6) |
| `ports` | Docking ports (probe, drogue), position and axis |
| `gear` | Landing gear and touchdown limits (LM: its own, not the global `TOUCHDOWN`) |
| `heatShield` | The CM's ablator (`HEAT_SHIELDS` entry, `builtAblator` as the Lighter's) |
| `separation` | What happens when dropped: retro or ullage rockets (the S-IC's retros, the S-II's), springs (SLA panels), a push off (LM ascent off the descent stage) |

**Mapping onto `Ship`:** the **active stage** is the lowest stage still attached that has engines
and propellant. Its figures become the ship's:

```
dryKg          = active stage's dry + everything above it (dry and propellant of upper stages,
                 items) + carried ships (fleet.carriedMass)
propKg         = active stage's full propellant
dvSpent        = ve * ln((dry + full) / (dry + now))       (so propellant left is exact)
exhaustVelocity= active engines' Isp(p) * g0
accel          = thrust(p) / (dryKg + propKg)                (accelNow then grows as it burns)
fixedThrust    = true
```

so burns, prediction, warp, airflight and the HUD keep working with no change. This is
`retank()` generalised: `Stack.apply(ship, p)` in `sim/stack.ts`, called on load, on staging, on
jettison, on docking or undocking, and when ambient pressure changes enough to matter (below).

Ships without a stack (every current class) are untouched: a ship's `stack` is undefined, and the
caloric drive stays the default.

### 4.3 Ambient pressure

`airflight.ts sampleAt` already has the air's density and temperature at each step (`AirSample.rho`,
`T`), and `aero.ts pressure(air, h)` gives pressure. Proposal: the push passed to `rk4Air` (`Push.a`,
built in `ship.ts` about line 1842 from `accelNow`) uses `thrustAt(p) / massNow` for a stack ship,
with `p` from the sample at the step's start; `exhaustVelocity` follows `Isp(p)` so propellant use is
exact (mass flow is fixed for a given throttle; only thrust and Isp change). Out of the air (`p = 0`)
it is the vacuum figure and nothing changes. The F-1's 34.0 to 38.7 MN growth over the first 2.5
minutes then comes out of the physics.

### 4.4 Staging and jettison

1. **Trigger:** an event in the flight plan (historical pilot), the player's key (a free key to be chosen;
   `Shift+S` is taken as "S gently" in hand modes; `ui/controlsdata.ts`), or automatic at propellant depletion if the
   player ticks "auto-stage".
2. **Effect:** cut the dropped stage's engines; remove its element from the stack; give the dropped
   element the stack's current state (position, velocity, attitude, rates) plus its separation push;
   `Stack.apply` remaps the ship. Staging takes real time where the real one did (the S-II's ignition
   came about 1.7 s after S-IC separation, with ullage motors): modelled as a short coast with ullage
   thrust from the stage's `ullage` figures.
3. **Spent object:** becomes a **spent body** (`sim/spent.ts`), section 4.7.

### 4.5 Two crewed vehicles and docked stacks

- **CSM and LM are two ships** in the fleet. On the pad the LM rides inside the SLA as a carried
  element (mass only). At transposition the SLA panels open, the CSM separates (it is now its own
  ship: CM + SM stack), turns, and docks its probe to the LM's drogue (hand or `dockpilot.ts`); then
  the docked CSM+LM pulls the LM off the S-IVB.
- **Docked pair:** the existing cradle logic (`carriedBy`, `carriedMass`) generalised from a cradle
  slot to a **port-to-port dock**: the carried ship's ports, not a cradle frame, fix her pose. The
  flown ship's stack is then CSM elements plus "LM as payload". **Which engine fires** is a choice:
  normally the CSM's SPS; for the lifeboat case (Apollo 13) the LM's DPS pushes the pair with the CSM
  as payload: `Stack.apply` takes the firing ship's active stage plus the other ship's whole mass.
- **Apart:** after undocking each is a normal ship. The player flies one; the other is on rails, or
  flown by the **second-crew pilot** (`crewpilot.ts`), which can execute planned burns while not
  flown (today `Fleet.advance` only coasts non-flown ships). For Apollo 11 the CSM only coasts
  (plus its separation burn), so V2 can do without it; it is needed for a CSM rescue of a stranded
  LM and for Gemini-style missions.
- **Ascent off the descent stage:** the LM is one ship with a two-element stack (descent stage with
  legs and DPS, ascent stage with APS). Lift-off is a staging event whose dropped element stays on
  the ground: it becomes a **fixed surface object** (as the Tranquility hardware, drawn by
  `render/apollo11.ts buildDescentStage` with this landing's pose), saved, with the APS blast effects
  (foil torn, any flag the player set up knocked over; section 5.4).

### 4.6 Mass properties and attitude

Attitude today is a turning authority `rcsAngular` (rad/s^2) and a thruster push `rcsAccel` per
class, no inertia tensor. That is enough if each stack configuration carries its own figures:
`rcs.turn` per axis (torque over moment of inertia) and `rcs.push`, recomputed in `Stack.apply` from
the element masses and a simple centre-of-mass and inertia estimate (cylinders and cones along the
axis). The Saturn V steers with engine gimbals, not thrusters: a stage's `gimbal` gives turning
authority while the engines run (thrust times lever arm over inertia), so pitch-over rates come out
right. The LM's centre of mass moving as its tanks empty is not worth modelling at first (question 9).

### 4.7 Spent objects (`sim/spent.ts`)

A dropped element becomes a stand-in `Body` (`kind: 'ship'`, id `spent:<mission>:<element>`), like
`hulk:` and `npc:` bodies, so it is drawn, labelled, in the contacts panel and a target for "Go to".

- In vacuum: on Kepler rails from the moment of separation (plus its own short burns where it had
  them: the S-IVB's LOX dump and APS burns, as data).
- In air: flown on `airflight.ts`'s grid (as `npcloose.ts` does with RK4 then rails) until it hits
  the ground or sea, then removed with a log line ("S-IC: into the Atlantic, 560 km downrange").
- On the ground: a fixed surface object (the LM descent stage).
- Crossing spheres of influence: as `capture.ts rehomeRock` does for rocks.
- Saved as how it began (time, state, element), so its place at any time is reproducible.
- Lunar-orbit leftovers (Eagle's replica ascent stage) decay or not by the game's physics (point
  mass: they do not decay; mascons would; question 10).

### 4.8 Autopilot and planning

- **Δv budget** is the sum over stages: `Stack.dvBudget()` lists each stage's Δv with everything
  above it as payload, and the acceleration at start and end of each.
- **A burn across staging** (S-II to S-IVB during ascent; a TLI is single-stage): `thrustAdvance`
  takes one `accel`; the burn runner gets a "stage boundary" stop: when the active stage's propellant
  is gone (or at the planned staging time) the runner returns, the stage event fires, and the burn
  resumes with the next stage's figures. Prediction (`ignitionTime`, finite-burn plots) gets the same
  stepwise profile from `Stack.profile(dv)`.
- **`planLeg`** (caloric transfers) stays for caloric ships. Mission vehicles use the mission's own
  events and targets (TLI targeting, LOI, DOI); the general autopilot can still be used for "go to"
  with a stack ship, refusing legs beyond its Δv as for landers.
- **Launch guidance** (`sim/vintage/ascent.ts`): a tabulated pitch programme for the S-IC (as flown:
  roll, then pitch by time, held to about zero angle of attack through max Q), then **iterative
  guidance** for the S-II and S-IVB: linear-tangent steering re-solved every few seconds to reach
  the insertion target (radius, speed, flight-path angle zero, plane) at cutoff; tested against
  insertion at about 185 km and 7,792 m/s (25,567 ft/s). `guideAirAscent` remains for the game's
  own landers.

### 4.9 Failures, aborts and saving

- **Failures as data:** an element's engine can be marked out at a time (S-II centre engine early cut
  as on Apollo 13; an F-1 out); `Stack.apply` recomputes with the engines left; guidance burns longer.
- **Launch escape:** the tower is an element with a solid motor; "abort" in the first 3 minutes
  fires it, pulling the CM off (Mode I); later aborts use the SPS (Modes II-IV) or go to orbit.
- **Save:** version bump; per mission ship a `stack` section (elements left, propellant now per
  tank, engines out, docked partner and port), and a `spent` section (each spent object's origin
  state). Missions in progress save the event index, GET zero and the recorder's log.

### 4.10 For the game's own ships later

The model is generic, which fits the open-world rule: drop tanks for a long caloric trip (dry tanks
left on rails, collectable later); a lander's descent stage left behind to save mass for the climb;
a tug that stages a booster; NPC launchers from Earth bases. None of that is needed for Apollo 11,
but nothing in `stack.ts` should assume chemical engines or Earth.

---

## 5. Flying it in the present

### 5.1 The window planner (`sim/vintage/window.ts`)

Real Apollo picked its launch date for the light at the landing site and timed everything back from
the landing. The planner does the same with the game's own Moon, so the plan is consistent with the
world the player flies in:

1. **Landing time T_L:** sun elevation at the landing point between 5 and 14 deg in the morning
   (Apollo 11: about 10.8 deg; CHECK) and the site in view of Earth (always, on the near side). A
   search over the next lunar months using `pointFrame` (as `apolloSun` in main.ts does).
2. **Lunar events back from T_L:** PDI at T_L - 12.6 min; DOI half a lunar orbit earlier; undocking,
   LOI-2, LOI-1 at the real intervals (LOI-1 at T_L - 26 h 56 min; CHECK). The lunar orbit is chosen
   so its ground track passes over the site on the landing revolution, near-equatorial and
   retrograde as flown (the approach comes from the east with the sun behind).
3. **TLI back from LOI:** a free-return translunar trajectory (patched conics: Lambert from a TLI
   point in the parking orbit to the perilune, then the free-return check that the coast swings back
   to Earth's entry corridor) with a coast of about 73 h; the TLI point and time fix the parking
   orbit's plane.
4. **Launch:** from LC-39A, the time of day when the pad passes under that plane, with launch azimuth
   within 72-108 deg (Apollo's range); TLI on the second revolution (or first, third) at about
   2 h 44 min.
5. **Recovery:** TEI timed so splashdown is in the Pacific in daylight (as flown, near 13 N, 169 W,
   but the place follows the return geometry: d).

The result is a dated flight plan: every event at a present-day time with its target. Its output is
shown to the player as a briefing ("Next window: launch 2027-01-14 07:18 UTC; landing 2027-01-18
14:05 UTC with the sun at 10.6 deg"). If the player starts late, the planner offers the next window
or a "scrub" to the next day with the next site (Apollo's alternate sites were west of Site 2, a day
apart; here they are points along the terminator near Tranquility Base, question 4).

### 5.2 Checkpoints for quick play

Each checkpoint is made by running the historical pilot headlessly from the launch of the current
window to that point (fast: coasts are analytic, powered flight is minutes) and placing the mission
ships there. Starting "Before PDI" needs no launch model at all: it builds the lunar-orbit state
directly from the planned orbits, which is what V2 uses.

### 5.3 What is compared

Only figures marked D in section 2 are scored: Δv per burn, burn durations, masses and propellant at
each event, orbits, intervals (GET differences), landing approach figures, propellant margin at
touchdown, entry speed, peak g, heating, entry range. Date-dependent ones (UTC, Moon distance at
arrival, sun elevation, launch azimuth, splashdown place) are shown beside the real ones without a
score.

### 5.4 Landing beside Tranquility Base

The goal is to land near the real site without harming it. Today `heritageRefusal` refuses any
autopilot aim within `KEEP_OUT` (2 km) of Eagle's descent stage; hand landings are allowed but
nothing judges what the exhaust does.

Proposal:

1. **Visitor point.** A named landing point, `VISITOR`, in `sim/apollo11.ts`: about 500 m south of
   Eagle's descent stage (bearing 180, position to tune against the height map and rocks), on level
   ground, chosen so the approach from the east does **not** pass over the site, and the final
   descent is broadside to it. 500 m is beyond where a descent engine's sandblast did measurable
   harm (Apollo 12 landed about 180 m from Surveyor 3 and pitted it; CHECK); NASA's 2011
   recommendations for visitors used much larger zones (2 km for landings; CHECK); the owner
   decides (question 5).
2. **Exception, not removal.** `heritageRefusal(bodyId, lat, lon, opts?)` gains an option
   `{ visitor: true }` that allows an aim within `VISITOR_RADIUS` (say 50 m) of the visitor point.
   The mission's historical pilot and the landing panel's "Land at the visitor point" pass it; all
   other autopilot landings keep the 2 km rule. Hand landings stay allowed anywhere (open world).
3. **Exhaust and ejecta rule** (`sim/apollo11.ts plumeHarm`): while the descent or ascent engine
   fires below about 30 m above ground (CHECK the height where Apollo crews saw dust start, about
   30-40 m), every heritage object within a range scaled by thrust and height, with line of sight,
   is marked "sandblasted" in the save; the site's discs (`SITE_DISC`) and boot prints are judged
   "disturbed" if the engine fired within 100 m. The mission score and the log say so; the render
   can show it later (pitting, foil torn). No lasting change to the preserved data unless the owner
   wants consequences (question 5).
4. **West crater and the boulder field.** Add West crater (about 190 m across, about 400 m east of
   Eagle; CHECK, ALSJ) and its boulder field to `CRATERS` and as fixed rocks, so a historical-style
   approach meets what Armstrong saw: a P64 aim that lands in the boulders unless the player
   redesignates or flies on.
5. **Walk-over (later):** the camera can go to the site on the ground (`space.apollo.view`), so
   after landing the player can look at Eagle from their own LM: the photo the mission is for.

The player's descent stage then stays at the visitor point as a new fixed object, saved: a second
landing site beside the first.

---

## 6. Play design

### 6.1 Historical pilot ("auto")

Selecting **Historical** flies the whole flight plan: each event at its planned time, the real
attitude rule (e.g. LOI retrograde, heads-down; PDI windows-down, yaw at about 4 min), the real
engine and throttle schedule, and a **closed-loop target** (as the real guidance was: IGM, P40 SPS
burns to a target, P63/P64). It does not replay raw Δv open-loop, since the present-day geometry
differs; it does reproduce the real burn sizes where the physics agrees, and the recorder shows where
it does not.

- **Midcourse corrections** happen only if the trajectory needs them (as on Apollo 11: MCC-2 only).
- **Powered descent:** P63 braking to high gate (about 2.3 km, 7.5 km out); P64 approach with the
  aim shown on the window (landing-point designator grid); P66 at about 150 m: the historical pilot
  imitates Armstrong: it sees the boulder field near the aim and flies on at about 18 m/s
  horizontal, lands about 400 m further (at the visitor point in the present). Contact light (the
  1.7 m probes touch) then engine stop.
- **Surface:** time compresses (warp) through the stay; the mission panel lists the EVA timeline
  (no EVA gameplay at first; question 8).
- **Ascent and rendezvous:** APS to 17 x 87 km, then the coelliptic sequence (CSI, CDH, TPI, two
  small corrections, braking) with the LM active, then docking (dockpilot), crew transfer (a timed
  event), ascent stage jettison.
- **Return:** TEI, MCC-5 if needed, CM/SM separation, entry with Apollo's guidance (`entry.ts` with
  the CM's figures; an upcontrol skip-free entry for the long range), drogues and mains,
  splashdown.

### 6.2 Taking over

At any moment: **Take over** (hand control, keys as normal; the mission continues from wherever she
is), **Hand back** (the historical pilot re-plans from the current state to the next target, or
says it cannot). Throttle on the DPS keeps to its real range. During descent the player can:
redesignate the P64 aim (arrow keys, as Aldrin's LPD inputs), take P66 rate-of-descent control
(`=`/`-` nudges the sink rate as Armstrong's rate switch did, 0.3 m/s per click; CHECK), or full
manual.

**Alarms:** at the real times into the burn (relative to PDI), the panel shows 1202/1201 with the
real effect: guidance outputs freeze for about a second and the throttle holds; the player can call
"GO" or abort. Off by default or on (question 7).

**Fuel calls:** low-level sensor (about 5.6 % left), then "60" and "30" second calls to the bingo
point computed from the real rule (time left to the point where an abort must start).

### 6.3 Other ways to fly it

- Launch aborts: tower abort (Mode I), SPS aborts (II-III), abort to orbit (IV).
- TLI no-go: stay in Earth orbit, a different mission.
- Free return: skip LOI and come home round the Moon.
- LM lifeboat: undocked CSM disabled (failure as data), the DPS pushes the pair home (section 4.5).
- PDI aborts: "Abort" (DPS to orbit) and "Abort stage" (drop the descent stage, APS to orbit), then
  rendezvous with the CSM.
- Land elsewhere: anywhere within the LM's Δv (a hand landing; the planner shows what ascent and
  rendezvous it leaves).
- CSM rescue: the second-crew pilot flies the CSM down to a stranded LM's orbit (after V8).

### 6.4 Scoring

A **comparison card** at each checkpoint and at the end:

| Column | Example |
|---|---|
| Event | Powered descent |
| Real | 12 min 35 s, Δv 2,040 m/s, 45 s propellant left (CHECK) |
| Yours | 12 min 51 s, Δv 2,071 m/s, 31 s left |
| Difference | +16 s, +31 m/s, -14 s |

Overall grades: **Δv** (total spent against the real total for the same events), **landing**
(distance from the chosen aim; within the visitor zone; heritage untouched), **margins** (propellant
at touchdown, at TEI, at entry), **timeline** (GET differences of the key events), **safety** (peak g,
touchdown speeds, heating). No penalty for a different plan; the card says what was different.
Nothing about the score touches credits unless the owner wants it (question 3).

---

## 7. Staged build plan

Order chosen so something playable comes first: the landing from lunar orbit needs only the LM, the
landing near the real site and the comparison card.

| Stage | What | Size | Risks |
|---|---|---|---|
| **V0** Framework skeleton and site changes | `sim/vintage/` types (`Mission`, `PlanEvent`, `Figure`), the Apollo 11 figures table as data (section 2, all CHECK), `record.ts`; `heritageRefusal` visitor option, `VISITOR` point, West crater and boulder field, `plumeHarm`; per-class gear limits; Earth `dayHours` 23.93446959 (separate small commit). Tests: figures load, visitor rule, keep-out still refuses others | S-M (2 agent sessions) | West crater position (CHECK); new rocks near the site must not break the site disc rules |
| **V1** Stacks | `sim/stack.ts` (elements, engines, throttle ranges, restarts, `apply` generalising `retank`), pressure-dependent thrust in `airflight.ts`, staging and jettison, `sim/spent.ts` (rails, air, ground), burns across staging, save version bump. Tests: rocket equation per stage, Δv budget, staged burn equals the sum, spent stage reproducible after save and load, F-1 thrust rises with height | L (3-4 sessions) | Touches `ship.ts` (2,750 lines) and burn prediction; must not change any existing ship (fingerprint tests on Packet figures) |
| **V2** Eagle from lunar orbit (first playable) | LM class (descent + ascent stack, DPS 10-60 %/full, APS, RCS, gear), LM model (both stages), checkpoint "Lunar orbit before DOI" built from planned orbits, DOI, P63/P64/P66 as `SurfacePilot` modes (aim redesignation, rate of descent), contact light, fuel calls, alarms, landing at the visitor point, comparison card for the descent | L (3 sessions + browser passes) | Guidance matching Apollo's numbers; the descent stage left as a fixed object; visual faithfulness of the LM (section 8) |
| **V3** Ascent, rendezvous and the CSM | CSM class and model (CM + SM stack, SPS, RCS quads), the CSM coasting in its orbit; lift-off off the descent stage (APS blast on the player's own site and the plume rule), coelliptic rendezvous (CSI, CDH, TPI) and docking port-to-port, ascent stage jettison to a spent object | M-L | Port-to-port docking replacing cradle assumptions; dockpilot with a small LM |
| **V4** Window planner and lunar arrival | `window.ts` (sun at the site, landing back-timing, lunar orbit plane), LOI-1/LOI-2 with SPS, undocking, separation; checkpoint "Translunar coast" | M | Patched-conic arrival geometry; SOI hand-off near perilune (the known sawtooth at SOI edges) |
| **V5** Translunar | Parking orbit checkpoint, TLI with the S-IVB (restart, ullage), free-return targeting, transposition and docking (hand or auto), LM extraction, S-IVB slingshot to solar orbit, midcourse corrections | M-L | Free-return search; S-IVB model |
| **V6** Return and splashdown | TEI, CM/SM separation, CM entry figures (L/D 0.3, ablator), entry guidance tuned to Apollo's corridor and range, `sim/chutes.ts` (drogues, mains), sea touchdown (judge water landing, float; stable I/II), a recovery marker | M-L | Water touchdown in `worldground.ts judgeTouchdown`, which today counts the sea as lost (general: also gives sea landings to other craft later) |
| **V7** Launch | LC-39A pad site on Earth (mobile launcher tower, flame trench, pad), Saturn V model, ascent guidance (pitch programme, IGM), staging S-IC/S-II/S-IVB, tower and interstage jettison, spent stages into the Atlantic, parking orbit | L | Saturn V draw cost and memory (phones); ground at KSC from the painted map; launch-from-ground in air at 1 g with 3,000 t |
| **V8** Full mission | Chains V2-V7, the mission panel (GET clock, plan, take over/hand back), aborts, second-crew pilot (`crewpilot.ts`), final scoring, the mission in the menu | M | Long-run saves; warp through 8 days with two ships and spent objects |
| **V9** Physics extras (optional) | Restricted n-body cislunar coast for comparison; lunar ephemeris and librations (section 3.3); mascons; a 1969 start | M each | Changes the present-day game's Moon (Tranquility light, autopilot tests) |

The headless test harness (section 8) grows with every stage; it is not a stage of its own.

---

## 8. Test harness ("it will test our physics very well")

`src/sim/vintage/apollo11.test.ts` (and one per later mission), headless, using the same code as
play, within about 30 s (CLAUDE.md memory rule: `--maxWorkers=2`):

| Test | Pass when (tolerances to be set from the first runs; proposal) |
|---|---|
| Ascent (V7) | S-IC cutoff at 161.6 s +-3 s, altitude 67 km +-5, speed 2.76 km/s +-0.1; max Q 35 kPa +-15 % at 83 s +-5; S-II cutoff 548 s +-6; insertion 185 x 183 km +-5 km at 7,792 m/s +-15 with S-IVB propellant left within 2 % of the real |
| TLI (V5) | Burn 347 s +-10 for the real S-IVB mass; Δv within 1.5 %; free return confirmed |
| LOI (V4) | LOI-1 Δv 889 m/s +-2 % and 357 s +-8; LOI-2 48 m/s +-10 % |
| Descent (V2) | DOI 23 m/s +-10 %; powered descent from PDI at the real range lands within 50 m of the aim, 12 min 35 s +-30 s, Δv within 2 %; propellant left within 15 % of the real |
| Ascent (V3) | APS Δv 1,850 m/s +-2 %, orbit 17 x 87 km +-5 km; rendezvous Δv sum within 20 % |
| TEI and entry (V6) | TEI 1,000 m/s +-3 %; entry interface speed 11.03 km/s +-0.05; peak g 6.5 +-1; drogues at 7.3 km +-1 |
| Masses | Every stage and spacecraft mass before and after each burn within 0.5 % of the rocket equation from the logged burn |
| Open-loop replay (report only) | Fly the real Δv vectors open-loop from parking orbit and log how far patched conics drift from the real perilune; printed, not failed |

Every tolerance and every reference figure cites its `Figure` entry, so when the owner approves the
sources and someone checks the CHECK values, the tests tighten in one place.

---

## 9. Models and art

All built in code like the other ships (`render/ships/*.ts` on the hull kit where it fits), faithful
to the real hardware: white paint, black roll-pattern bands on the first stage (functional: they show
roll on film), bare aluminium, gold and black Kapton foil on the LM's descent stage, the CM's
reflective skin, the SM's white radiators and RCS quads. **No real logos, agency insignia, flags or
lettering** (question 6), no mission emblem.

| Model | File (proposed) | Notes |
|---|---|---|
| LM (descent + ascent stages, separately drawn) | `render/ships/lm.ts` | Reuse `render/apollo11.ts buildDescentStage` (already faithful) for the descent stage; new ascent stage (faceted cabin, triangular windows, docking tunnel and drogue, RCS quads, rendezvous radar dish, antennas). Two LODs |
| CSM | `render/ships/csm.ts` | CM cone (3.9 m, 33 deg half-angle), boost cover off in flight, SM cylinder with radiator panels, SPS bell, high-gain antenna, probe |
| S-IVB with IU and SLA | `render/ships/sivb.ts` | Panels hinged open at transposition |
| Saturn V (whole) | `render/ships/saturnv.ts` | Stages as separate meshes so each can drop; F-1 and J-2 bells; fins on the S-IC; tower |
| Launch pad and mobile launcher | `render/launchpad.ts` | 120 m tower with swing arms, flame trench; a fixed Earth site |
| Spent stages, chutes, flotation bags | in the above | |

**Getting faithful shapes without naming programmes in prompts:** the CLAUDE.md rule forbids naming
a real programme in image prompts, and the concept tool would at best produce approximations. Use
dimensions instead of renders:

1. The figures in section 2.1 and the dimensioned drawings in the press kit and news references (owner
   to approve downloading them: MR, PK; a few MB each), worked into a dimension table in the model
   file (as `sim/apollo11.ts` documents its sources).
2. Headless previews with `ships/softraster.ts` and `preview.test.ts`, compared by the owner with his
   own photos.
3. Concept renders only if wanted, with generic descriptive prompts ("a three-stage rocket 110 m tall
   and 10 m wide, white with black bands, five large engines...") and no names; for shapes they add
   little, so none are planned.

Faithfulness check rule (`concept-fidelity` memory): the in-game model must match the real hardware's
figures; a headless check in `shipcheck.ts` for the main dimensions.

---

## 10. Later missions on the same framework

| Mission | Needs beyond Apollo 11 |
|---|---|
| Vostok 1 (1961) | Ballistic entry, ejection seat and separate parachute landing on land |
| Gemini 6A and 7 (1965) | Two crewed ships flown at once (second-crew pilot), orbital rendezvous by hand |
| Apollo 8 | Lunar orbit only; free return |
| Apollo 13 | Failures as data, LM lifeboat (DPS pushing the docked pair), PC+2 burn |
| Apollo 15-17 | Rover (`rover.ts`), heavier LM, longer stays |
| Voyager 2 (1977) | Real planetary positions for 1977-1989 (section 3.3), gravity assists, a probe with no crew; a 1977 start or a re-planned grand tour today |

---

## 11. Open questions for the owner

1. **Names:** show real names (Apollo 11, Columbia, Eagle, Saturn V, the crew) in the mission panel
   and log, or generic ones ("the lunar module")? The ship classes use naval names; these would be
   heritage exceptions.
2. **Framing in the present:** a heritage replica flown from LC-39A by the player (paid for, or
   free)? Or a scenario that does not touch credits at all?
3. **Rewards:** does a mission pay anything, or is it its own reward (score only)?
4. **Landing site:** fixed visitor point beside Tranquility Base, or should the planner also offer
   alternates (other near-side sites) when the light at Tranquility is not right for days?
5. **Heritage protection:** the visitor point at about 500 m south of Eagle acceptable? Should
   sandblasting the site have lasting consequences (marks in the save, damage drawn), or only a score
   and a log line?
6. **Markings:** the real vehicles carried national flags and lettering. Leave all off (as the art
   rule says for logos), or allow plain functional text?
7. **Alarms:** include the 1202/1201 alarms (on by default, optional, or off)? Tone: dry readout as in
   the real cabin, or with the ground's "we're GO on that alarm" as text?
8. **Surface stay:** just warp through it with the EVA timeline, or a walk-around camera, or later an
   EVA mode?
9. **Detail level:** model the LM's centre-of-mass shift, propellant slosh (which fooled Eagle's
   low-level sensor) and the computer's display (DSKY nouns and verbs)? Or keep to the physics that
   changes the flight?
10. **Leftovers:** should spent stages (S-IVB in solar orbit, the ascent stage in lunar orbit, the
    descent stage at the visitor point) stay in the world for good, as the Tranquility hardware does?
11. **Menu or Easter egg:** a "Vintage missions" menu entry, or hidden?
12. **Mission time:** real GET with warp (8 days), or checkpoints only by default?
13. **Downloads:** may we download the Mission Report, the Saturn V flight evaluation report and the
    press kit (public domain, NASA; a few MB to about 60 MB) to check the CHECK figures and get
    drawings?
14. **1969 start:** keep as a "someday" idea (needs the lunar ephemeris and librations in section
    3.3), or drop it?
15. **Drop tanks:** use the stack model for the game's own ships later (section 4.10)?

## Owner's answers (2026-12-13)

1. Real names (Apollo 11, Columbia, Eagle, the crew) in text; no agency logos or insignia.
2. A heritage replica flight in the present, free, from the mission menu.
3. Score only (comparison card against the real flight); no credits.
4. Visitor landing point about 500 m south of Eagle; blasting the site does lasting damage (sandblasted or toppled hardware stays so).
5. Plain functional stencilled text on the vehicles; no logos or insignia.
6. 1202/1201 alarms optional, on by default.
7. Surface stay: walk-around camera now, a moonwalk (EVA) mode later.
8. A "Missions" menu entry.
9. Real mission time with warp, plus checkpoints (start from lunar orbit, TLI, launch, ...).
10. Spent stages and the descent stage stay in the world for good.
11. Yes: the stack model becomes general (drop tanks, boosters, landers on descent stages).
12. Downloads approved: Apollo 11 Mission Report, Saturn V flight evaluation report (AS-506), press kit (public domain), into the untracked data-src/ when the work starts.
13. Wrong light at Tranquility: the planner waits for the window (low morning sun), as the real flight did.
14. Model what changes the flight (centre-of-mass shift, the computer's modes and displays); no slosh.
15. A 1969 start stays a "someday" idea.
