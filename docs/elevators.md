# Space elevators: tethers, climbers, release orbits, hazards and trade: plan

Status 2026-12-13: **plan only, nothing built.** Everything below "Owner's words" is a proposal by Claude. The numbers come from throwaway scripts (not committed): effective potentials, taper integrals, string eigenmodes, free-fall drops, and release orbits, all using the game's own constants (`sol.ts` GM, radii, `dayHours`). Figures marked CHECK should be compared against a source when their stage is built, as the comets and giants plans do.

Companion plans: `docs/atmospheres.md` (the Lighter, air at the base), `docs/giants.md` (radiation dose dial, G3), `docs/mining.md` and `docs/comets.md` (rocks as counterweights), `docs/npcs.md` (traffic), `docs/privateer.md` (letters, outlawry).

## Owner's words (the only fixed requirements)

- 2026-12-13: "Also plan space elevators." The idea list in the project guide, item 8: "Space elevators; multiplayer in one universe; …".
- Standing rules: real physics everywhere, and caloric is the only fiction; an open world, so anything the autopilot does, the player can do by hand; generic worlds, with Sol's worlds as data points and never special cases; plausible engineering hardware; naval names; never name a game, film, studio, artist or real programme.

---

## What the code does today

| Piece | Where | State |
|---|---|---|
| Body spin | `sol.ts` `dayHours`, `tilt`, `node`, `spin0`; `surface.ts spinAngle`, `bodyFrame`, `fixedToInertial` | Every world has a sidereal day or is tidally locked (no `dayHours`: longitude 0 faces the parent, following the true anomaly). Body-fixed frames exist, so anything held to a world can be placed exactly at any time. |
| Locked moons | `surface.ts` | The Moon has no `tilt`, so its axis is the ecliptic pole while its orbit is inclined 5.145°: in the game Earth wanders **±5.1° in latitude** in the lunar sky each month and not at all in longitude. The real Moon wanders ±6.7° and ±7.9°. |
| Moons in the way | `sol.ts` | **Phobos and Deimos are exactly in Mars's equatorial plane** (`sat(MARS, …)`; the real ones are inclined 1.08° and 1.79°). Any Mars elevator in the game would be struck by Phobos on every pass. |
| Stations near equators | `sol.ts` | High Dock: 7,571 km from Earth's centre, in the Moon's plane (18 to 29° to the equator). Port Tranquil: 2,037 km round the Moon, i = 0 to the ecliptic (about 5° to the Moon's orbit plane). Mars Roads: 3,890 km, i = 0 to the ecliptic (about 25° to Mars's equator). Indiamen Meridian and Halcyon at 60,000 and 90,000 km, in the Moon's plane. |
| Earth bases | `worldground.ts`, `landings.ts` | Generated; Holdfast Landing is at 0.25° N, 9.9° E (on the equator). The Lighter lands there and refuses to land at sea. |
| Collision kit | `collision.ts` (stations, `SCRAPE`, `WRECK`), `hulls.ts` (spheres for every class), `shiphit.ts` (swept sphere pairs, Hermite relative path, energy shares) | Ready to reuse for climbers, and with a capsule test, for the ribbon. |
| NPCs | `traffic.ts` | 400 ships on voyage records with analytic positions; `CargoLot.market` moves station stock. |
| Lighter costs | `shipclass.ts`, `trade.ts` | 76 t dry, 160 t of hydrogen bought tonne for tonne off the water market, 20 t payload, 9.8 km/s laden, 120,000 cr or 400 cr a day. A trip to orbit costs her owner about 2,200 to 3,000 cr of hydrogen: **about 130 cr per tonne lifted**. |
| Caloric | `trade.ts` | 320 cr/t; a torch burns 2% caloric to throw reaction mass at 10,000 km/s, so a kilogram of caloric carries about **2.5e15 J**. Energy is nearly free in this world: lifting a tonne to synchronous height (48 GJ) takes about 20 mg of caloric. |

---

## 1. Physics

### 1.1 Why it stands

A tether hanging from the equator out past synchronous orbit and turning with the world is in tension everywhere. Below the synchronous radius r_s each piece is pulled down (gravity beats the centrifugal pull of the turning frame); above it each piece is flung outward. The two halves pull on each other through the middle, and a counterweight at the top end takes the place of the missing tether beyond.

In the frame turning with the world, the effective potential per kilogram is

  U(r) = −GM/r − ½ ω² r²,

whose slope g_eff = GM/r² − ω² r is the net downward pull. It is zero at r_s = (GM/ω²)^(1/3), where U has its maximum. Tension in a hanging tether rises from the anchor to r_s and falls again above it.

**Taper.** The lightest tether is one at the same working stress σ everywhere; its cross-section then grows from the anchor to the peak as

  A(r_s) / A(R) = exp( ΔU / s ),  ΔU = U(r_s) − U(R) = GM/R + ½ ω²R² − (3/2)(GM ω)^(2/3),

where **s = σ / ρ is the material's specific strength**, in J/kg, called the **yuri** (1 Pa·m³/kg; one MYuri = 1 MJ/kg = 1 GPa per g/cm³ = 1 N/tex). Characteristic length L_c = s / g₀ (1 MYuri ≈ 102 km). The taper is exponential in ΔU / s: a material twice as strong takes the square root of the taper. That one fact decides which worlds can have elevators.

**Tidally locked moons** (the Moon, Titan, Callisto) turn once per orbit, so their synchronous radius lies outside their own Hill sphere: there is no synchronous orbit. The tether instead runs from the sub-planet point (or the far side) out through the planet–moon **L1 (or L2)** point, where the moon's pull, the planet's pull and the centrifugal pull balance, to a counterweight beyond. The same formula holds with U the full three-body effective potential along the planet–moon line.

### 1.2 Materials

Working stress is taken as **half the ultimate** (a long-lived structure under fatigue, creep, heat and small cuts; CHECK each against sources). Fibre figures from makers' data sheets and the literature: Kevlar 49, Zylon AS (PBO), UHMWPE, intermediate-modulus carbon fibre (7.0 GPa class); carbon-nanotube fibre: Taylor et al. 2021 (continuous spun fibre, about 4 GPa), Bai et al. 2018, Nature Nanotechnology (centimetre-long bundles of a few tubes, over 80 GPa); single tubes and graphene: Yu et al. 2000, Lee et al. 2008, Science (about 100 to 130 GPa).

| Material | Ultimate strength | Density | Ultimate s (MYuri) | Working s (MYuri) | Notes |
|---|---|---|---|---|---|
| High-strength steel wire | 2.5 GPa | 7,850 kg/m³ | 0.32 | 0.16 | The best drawn wire about twice this. |
| Kevlar 49 (aramid) | 3.6 | 1,440 | 2.5 | 1.25 | UV-sensitive; insulator. |
| UHMWPE | 3.6 | 970 | 3.7 | 1.85 | Creeps; melts at about 145 °C: no use in sunlight in space. |
| Zylon (PBO) | 5.8 | 1,560 | 3.7 | 1.85 | Weakens in UV and damp; insulator. |
| Carbon fibre, best grade | 7.0 | 1,790 | 3.9 | 1.95 | |
| **Carbon-nanotube fibre, best made at length today** | about 4 to 7 | about 1,300 to 1,500 | **about 5** (CHECK) | **2.5** | Short test lengths have shown about twice this. Conducts electricity. |
| CNT bundles, centimetres long | over 80 | about 1,300 | about 60 | — | A laboratory result, not a fibre. |
| **Single tube or graphene, ideal** | 100 to 130 | 1,300 to 2,200 | **about 50 to 100** | **25 to 50** | Measured on single molecules. Nothing macroscopic yet. |

### 1.3 Taper ratios, world by world

ΔU from the game's GM, radius and day (L1/L2 cases from the planar three-body potential). Taper at working stress (half the ultimate); "∞" means over 10¹⁰.

| World | Kind | Peak point (from the centre) | ΔU (MJ/kg) | Steel | Kevlar | Zylon / UHMWPE | CNT fibre today | CNT ideal (25) |
|---|---|---|---|---|---|---|---|---|
| **Earth** | spinning, 23.93 h | GEO 42,164 km (35,786 up) | **48.4** | ∞ | 7e16 | 2e11 | **2.6e8** | **6.9** |
| **Mars** | spinning, 24.62 h | 20,428 km (17,032 up) | **9.5** | ∞ | 2,000 | 170 | **45** | 1.5 |
| **Moon** | locked; Earth–Moon L1 | 58,000 km (56,300 up); L2 64,500 | **2.7** | 2e7 | **8.7** | **4.3** | 2.9 | 1.1 |
| **Titan** | locked; Saturn–Titan L1 | 51,600 km (49,100 up) | 3.2 | 6e8 | 13 | 5.7 | 3.6 | 1.1 |
| **Callisto** | locked; Jupiter–Callisto L1 | 49,700 km (47,300 up) | 2.8 | 3e7 | 9.1 | 4.5 | 3.0 | 1.1 |
| Ganymede | locked; L1 | 31,400 km | 3.3 | 8e8 | 14 | 5.9 | 3.7 | 1.1 |
| Europa | locked; L1 (5 Sv a day of radiation) | 13,600 km | 1.7 | 4e4 | 3.9 | 2.5 | 2.0 | 1.1 |
| **Ceres** | spinning, 9.07 h | 1,192 km (710 up) | **0.055** | **1.4** | 1.05 | 1.03 | 1.02 | 1 |
| Vesta | spinning, 5.34 h | 545 km | 0.018 | 1.12 | 1.01 | 1.01 | 1 | 1 |
| Psyche | spinning, 4.20 h | 207 km | 0.0037 | 1.02 | 1 | 1 | 1 | 1 |
| Ida | spinning, 4.63 h | 27 km | 4e-5 | 1 | 1 | 1 | 1 | 1 |
| Eros | spinning, 5.27 h | 16.0 km: **inside its own 17 km half-length** | 1.5e-5 | 1 | 1 | 1 | 1 | 1 |
| Bennu | spinning, 4.30 h | 309 m (64 m above the ground) | 1e-9 | 1 | 1 | 1 | 1 | 1 |
| **Pluto–Charon bridge** | mutually locked; joins both | L1, 12,560 km above Pluto, 5,240 above Charon | 0.65 (Pluto side), 0.15 (Charon side) | 57 / 2.5 | **1.7 / 1.1** | 1.4 / 1.1 | 1.3 / 1.06 | 1 |
| **Phobos ladder** (hangs from Phobos down towards Mars) | Phobos is the anchor | tip 100 to 400 km above Mars | 4.8 to 5.7 | ∞ | 50 to 100 | 13 to 22 | **7 to 10** | 1.2 |
| **Earth skyhook** (a rotating tether in low orbit, tip 3 to 3.5 km/s) | not an elevator | tip at about 150 km | 4.5 to 6.1 | ∞ | 37 to 134 | 11 to 27 | **6 to 12** | 1.2 |
| Venus | 243 d retrograde | r_s 1.54 million km, outside its Hill sphere (1.0 million) | — | impossible | | | | |
| Mercury | 58.6 d, 3:2 resonance | r_s 243,000 km, outside its Hill sphere (about 220,000) | — | impossible | | | | |
| Jupiter / Saturn | no surface | r_s 160,000 / 112,000 km (Saturn's inside the B ring) | 660 / 171 | impossible | | | | |

What it says:
- **Every small body works with steel** (Ceres 1.4, Vesta 1.1). Below a few hundred kilometres across, a tether is just a rope. At Eros the synchronous radius lies inside the asteroid's own length: its tips are nearly weightless already, and a short tether off the end of the long axis is a free launcher.
- **The Moon, Titan, Callisto and Ganymede work with today's fibres** (Kevlar 9 to 14, Zylon 4 to 6). Heavy, but nothing new is needed.
- **Pluto and Charon can be joined by a Kevlar bridge** 17,800 km long, still in both worlds' frames (each keeps the same face to the other). The tension peaks at L1; climbers cross from one world to the other.
- **Mars needs the best carbon-nanotube fibre made today** (taper 45) or Zylon (170). Plausible but very heavy (section 1.6). The Phobos ladder works with today's fibre at taper 7 to 10.
- **Earth needs the ideal material.** With today's best fibre the taper is 2.6e8: the ribbon at GEO would be 260 million times wider than at the anchor. Even an ultimate strength of 20 MYuri (four times today's best fibre, a fifth of a single tube's) gives 127. A practical Earth ribbon (taper under 10) needs about **25 MYuri working, 50 ultimate**: half the measured strength of a single perfect tube, made kilometres long.

### 1.4 Earth: the choices for the owner

The honest position: an Earth elevator needs a material whose strength is measured on single molecules and short bundles, but which nobody can make in bulk. That is not new physics (the strength is real and measured), but it is **a second fiction**: an engineering advance as large as anything in the game except caloric itself.

| Option | What Earth gets | Fiction | Cost to the game |
|---|---|---|---|
| **A. Strict** | No Earth elevator. Elevators where real fibres work: the Moon (L1), Titan, Callisto, Ganymede, Ceres and the asteroids, the Pluto–Charon bridge, the Phobos ladder, and a heavy Mars elevator of today's best CNT fibre. | None. | Earth stays a Lighter world. |
| **B. Ideal ribbon** | A full Earth elevator of "long-tube" carbon ribbon at 25 MYuri working (taper 6.9). One constant in the code; every number below follows from it. | A second fiction, stated openly in the manual: macroscopic fibre at half the single-tube strength. | Changes Earth's trade (section 4.4). Mars becomes easy too (taper 1.5), and generated super-Earths possible. |
| **C. Earth skyhook** | A rotating tether in low orbit whose tip dips to about 150 km at 3 to 3.5 km/s below orbital speed. A Lighter meets the tip on a suborbital hop of about 5 km/s instead of 9.7, halving her hydrogen. The tether loses orbital energy with every catch and is reboosted by a caloric drive (cheap). | None (today's CNT fibre, taper 6 to 12). | A new kind of structure; a hard catch (seconds to match a moving hook). |
| D. A dynamic (actively supported) structure: a stream of masses shot up and turned at the top, holding up a platform | A tower held up by momentum and power rather than strength. | Only caloric (unlimited cheap power). | The stream must cross the air at several km/s; very complex; not recommended. |

**Recommendation:** build the code generic, with the material's working strength as a single constant, and **start strict (A)**: the Moon's L1 elevator, Ceres and the small worlds, the Pluto–Charon bridge, Titan and Callisto, Mars on today's best fibre, generated worlds by the rule in 4.7. Then the owner decides **B** (one line: Earth and Mars become full elevators) or **C** for Earth. If the owner accepts B, say so in the manual as plainly as caloric is said. Everything in sections 2 to 4 below uses Earth as the worked example because it is the largest case and the one the owner named; the same physics serves every other world with smaller numbers.

### 1.5 A proposed Earth design (option B)

Working strength 25 MYuri, density 1,300 kg/m³ (σ 32.5 GPa), ribbon to **100,000 km from Earth's centre** (93,600 km up; the reason for that length is the oscillation table in 3.5). At rest the ribbon is at its working stress everywhere and the anchor holds the base tension; climbers below GEO spend that base tension (their weight is taken from the anchor's pull, not added to the ribbon), and loads above GEO pull outward and use the margin between working and ultimate strength.

All masses scale with the anchor tension. The table gives a small "unit" design and the proposed one (3 MN at the anchor, of which 2 MN may be spent on climbers and 1 MN is kept so the ribbon never goes slack).

| | Unit design | **Proposed** |
|---|---|---|
| Anchor tension | 0.4 MN | **3 MN** |
| Section at the anchor | 12 mm² (16 g/m) | **92 mm² (120 g/m)**: a band 30 cm wide and 0.3 mm thick |
| Section at GEO (taper 6.9) | 85 mm² (111 g/m) | **640 mm² (830 g/m)**: about 1 m wide, 0.6 mm thick |
| Tension at GEO | 2.8 MN | 20.8 MN |
| Ribbon mass to 100,000 km | 8,200 t | **61,000 t** |
| Counterweight at 100,000 km | 2,900 t | **22,000 t** |
| Same, ribbon to 144,000 km, no extra counterweight | 9,800 t + 650 t | 73,000 t + 4,900 t |
| Climbers it carries at the base (spent tension) | 20 t | 205 t gross |

**Riding capacity by height (proposed design):**

| Height | g_eff | Tension | Loads it can take |
|---|---|---|---|
| 0 (anchor) | 9.76 m/s² | 3.0 MN | 205 t gross of climbers in all |
| 1,000 km | 7.28 | 4.2 MN | 275 t |
| 10,000 km | 1.40 | 13.5 MN | 1,430 t |
| 18,700 km | 0.50 | 18.3 MN | **4,000 t: a fully laden Packet** can ride from here up |
| 35,786 km (GEO) | 0 | 20.8 MN | anything: weightless |
| 56,900 km (Mars release) | −0.24 (outward) | 18.6 MN | 19,700 t |
| 93,600 km (top) | −0.49 | 10.8 MN | 5,500 t |

### 1.6 Mars, Phobos and Deimos

Areostationary radius 20,428 km (17,032 km up). With today's best CNT fibre (2.5 MYuri working) and a top at 30,000 km, the unit design (0.4 MN anchor) needs a **141,000 t ribbon and a 139,000 t counterweight**; with Zylon, 680,000 t and 490,000 t; with the ideal ribbon, 600 t and 5,500 t. The heavy versions are a captured rock of 50 to 70 m across for a counterweight: a job for hoys (`docs/mining.md` stage 2).

**Phobos** orbits at 9,376 km (6,000 km up), inside the ribbon's span, every 7.65 h against Mars's 24.62 h: it **passes the ribbon every 11.1 h at 1.47 km/s**. The real Phobos is inclined 1.08°, so at the ribbon it is anywhere within ±177 km of the equatorial plane; with its 11 to 13 km radius about **5% of passes** (one every ten days) would strike. The answer used in studies: the ribbon **dodges**, by moving the anchor hours ahead and sending a sideways wave up the ribbon (wave speed √s, about 1.6 to 5 km/s, so a wave launched at the anchor reaches 6,000 km up within an hour or so). In the game Phobos is exactly equatorial, so it would strike on every pass: **E6 gives Phobos and Deimos their real inclinations** (a data fix, true to life) and the dodge rule covers the rest.

**Deimos** (23,463 km) lies above areostationary, inside a 30,000 km ribbon: it passes every 131 h at 0.31 km/s, ±733 km out of the plane (real inclination 1.79°): a strike once in about two years without dodging.

**The Phobos ladder** (the alternative): a tether hanging from Phobos's sub-Mars point down to 100 to 400 km above Mars, moving with Phobos. Its tip passes over the ground at **550 to 600 m/s**: a lander climbs to the tip's height and matches that speed for perhaps 1.5 km/s, against about 4 km/s to Mars orbit. Taper 7 to 10 on today's CNT fibre. It is not stationary, so a ship meets the tip on a schedule (once per 11.1 h pass over a base's longitude).

### 1.7 The Moon, Titan and Callisto through L1

**The Moon.** Anchored at the sub-Earth point (0°, 0°), through L1 at 56,300 km up, to a counterweight towards Earth. With the unit anchor tension (0.4 MN: about 120 t of climbers at lunar gravity):

| Top (from the Moon's centre) | Kevlar ribbon + counterweight | Zylon | CNT fibre today |
|---|---|---|---|
| 100,000 km | 252,000 + 1,352,000 t | 86,000 + 681,000 t | 44,000 + 470,000 t |
| 150,000 km | 376,000 + 526,000 t | 130,000 + 278,000 t | 67,000 + 197,000 t |
| 200,000 km | 476,000 + 203,000 t | 167,000 + 119,000 t | 87,000 + 89,000 t |
| 250,000 km | 541,000 + 55,000 t | 195,000 + 39,000 t | 103,000 + 32,000 t |

Heavy, because the L1 pull is weak and the ribbon is very long; lighter loads scale it down in proportion. A **far-side elevator through L2** (64,500 km) is the same within 1%, and looks away from Earth.

**Release from the lunar ribbon** (the far end moves round Earth with the Moon, slower than orbital speed): a payload let go at a point d from the Moon's centre falls towards Earth:

| Released at (from the Moon) | Speed | Perigee height above Earth | Days to perigee |
|---|---|---|---|
| 58,000 km (L1) | 870 m/s | 140,000 km | 6.6 |
| 132,000 km | 690 m/s | 35,800 km (GEO height) | 3.3 |
| 150,000 km | 625 m/s | 24,000 km | 2.8 |
| 215,500 km | 450 m/s | 1,190 km (High Dock's height) | 1.6 |
| **221,800 km** | 435 m/s | **100 km: into Earth's air**, aerobraking | 1.5 |

So a lunar ribbon reaching 220,000 km drops lunar goods into Earth's air or to High Dock's height without a burn (a plane match and a circularising burn still remain; perigee in the Moon's plane). Releases near L1 are where patched conics are poorest (the game's spheres of influence switch at 66,000 km from the Moon): CHECK the rails against a three-body integration in E6.

**Libration.** The Earth is not fixed in the lunar sky: in the game it wanders ±5.1° in latitude each month (the real Moon: ±6.7° and ±7.9° in longitude). The ribbon follows the tidal pull, so its far end swings: ±5° at 200,000 km is ±17,000 km. Real, slow (27.3 days), and drawn.

**Titan** (taper 5.7 in Zylon) and **Callisto** (4.5) are the same kind, through their planets' L1 at about 49,000 and 47,000 km up. Callisto's radiation is negligible; Shoal Wharf is there already. Titan's thick, cold air (1.5 bar, 5.4 kg/m³ at the ground, gravity 1.35 m/s²) is gentle on the lowest ribbon (winds about 1 m/s at the surface). Europa's L1 elevator would work (taper 2.5) but sits in 5 Sv a day.

### 1.8 Small worlds and the bridge

- **Ceres:** synchronous 1,192 km from the centre (710 km up). A 0.4 MN steel ribbon to 2,500 km: 6,300 t plus a 4,700 t counterweight; in Kevlar, 670 t plus 4,800 t. Release above 1,502 km escapes Ceres; at 2,500 km the tip moves at 480 m/s, enough to leave Ceres's sphere towards nearby rocks with a few hundred m/s to spare. Ceres is the natural first elevator in a strict game: a real world, real fibre, and Keelson Quay already there.
- **Asteroids:** Vesta (545 km), Psyche (207 km), Ida (27 km), Eros (16 km), Bennu (309 m: 64 m above its ground). Tethers of plain rope. On a rock under about a kilometre the momentum budget is real (section 3.2): every tonne flung off slows its spin.
- **Pluto–Charon bridge:** 17,800 km from Pluto's sub-Charon point to Charon's sub-Pluto point, held at both ends, no counterweight. Kevlar taper 1.7 on Pluto's side, 1.1 on Charon's. Climbers go uphill from both ends to the L1 point 12,560 km above Pluto, then downhill.

---

## 2. Climbing

### 2.1 Climbers, power and trip times

A climber grips the ribbon between rollers and drives itself; nothing is thrown, so nothing reacts against the ribbon but its weight and the Coriolis push. Lifting to GEO stores **48.4 MJ per kg (13.5 kWh/kg)**; above GEO the climber is pulled outward and must brake, so a regenerative climber gets energy back there.

**Power.** Two plausible sources: a laser beamed from the anchor onto photovoltaic panels (real technology: a 10 m mirror at 1 µm keeps a 9 m spot at GEO distance; 30 to 50% end to end), or a small caloric heat engine aboard. With caloric costing nothing for this (about 20 mg per tonne lifted), the limit is not energy but **machinery mass, waste heat and the rollers' speed on the ribbon**. Proposed: **0.33 MW per tonne of climber** (30 MW for a 100 t climber), a top speed of 200 m/s (720 km/h, high-speed rail), and 50 m/s through the lowest 20 km of air.

At constant power the speed is P / (m g_eff), so a climber crawls at the bottom and races higher up:

| Power per tonne | Top speed | To GEO | To the Mars release (56,900 km up) | To the top (93,600 km up) |
|---|---|---|---|---|
| 0.17 MW/t | 100 m/s | 5.6 days | 8.0 days | 12.3 days |
| 0.33 MW/t | 100 m/s | 4.5 days | 7.0 days | 11.2 days |
| **0.33 MW/t** | **200 m/s** | **2.8 days** | **4.0 days** | **6.2 days** |
| 0.33 MW/t | 300 m/s | 2.3 days | 3.1 days | 4.5 days |
| 0.67 MW/t | 300 m/s | 1.7 days | 2.5 days | 3.9 days |
| (constant 50 m/s, a common design-study figure) | 50 m/s | 8.3 days | 13.2 days | 21.7 days |

Smaller worlds are quick: Ceres's synchronous point is 710 km up (an hour at 200 m/s); the Moon's L1 is 56,000 km at a sixth of Earth's gravity (about 3.5 days at the same top speed).

**Cadence.** Climbers below GEO spend the anchor's tension, and a climber weighs most in its first slow hours. Simulating departures (each leaves as soon as the weights of all climbers on the ribbon allow): with 2 MN to spend and 100 t climbers (two climbers' weight at the anchor), **about 2 a day**: 140 t of payload a day, seven Lighter loads. With one climber's weight to spend, 0.4 a day; with three, 3.4; with four, 4.8 (a 5 MN anchor, 1.7 times the ribbon mass). Throughput grows in proportion to the ribbon's mass.

### 2.2 The Coriolis load and the lean

A climber rising at speed v in the turning frame is pushed westward by the Coriolis force 2 m ω v: **for a 100 t climber at 200 m/s, 2.9 kN**, against its 980 kN weight at the anchor. It bends the ribbon backwards by a fraction of a milliradian locally. Over a whole climb it adds up to exactly the angular momentum the payload must gain to turn with the world at a greater radius, m ω (r² − R²): **1.27e14 kg m²/s per tonne lifted to GEO**, 7.3e14 per tonne lifted to 100,000 km. The ribbon gets it from the anchor (section 3.2).

### 2.3 Release orbits

A payload let go at radius r keeps the ribbon's speed ω r, which is the circular speed only at GEO.

**Below GEO** the release point becomes the apogee of an ellipse:

| Released at (height) | Speed | Perigee height | Period |
|---|---|---|---|
| 2,000 km | 611 m/s | below the ground (lands in 13 min, 74 km east of the anchor) | — |
| 10,000 km | 1,194 m/s | below the ground (lands in 56 min, 1,280 km east) | — |
| 20,000 km | 1,924 m/s | below the ground (lands in 2.4 h, 6,200 km east, at 9.6 km/s) | — |
| 23,500 km | 2,175 m/s | **100 km: grazes the air** | 6.7 h |
| 24,500 km | 2,248 m/s | 1,190 km (High Dock's height, but in the equatorial plane) | 7.4 h |
| 30,000 km | 2,653 m/s | 10,800 km | 12.1 h |
| 35,786 km (GEO) | 3,075 m/s | circular | 23.93 h |

So anything let go below about 23,500 km up comes back down, landing east of the anchor (it keeps its angular momentum and gains angular speed as it falls). Between 23,500 km and GEO it stays in orbit. A circularising burn at perigee puts it in a low equatorial orbit.

**Above GEO** the payload moves faster than circular. At 2^(1/3) r_s it reaches escape:

| Released at (height) | Radius | Speed | v∞ (escape excess) | Reaches (a Hohmann departure, if timed) |
|---|---|---|---|---|
| **46,745 km** | 53,124 km | 3,874 m/s | **0** (just escapes) | — |
| 50,000 km | 56,378 km | 4,111 | 1.66 km/s | |
| **54,074 km** | 60,452 km | 4,408 | **2.50** | **Venus** |
| **56,884 km** | 63,262 km | 4,613 | **2.95** | **Mars** |
| 88,947 km | 95,325 km | 6,951 | 6.32 | Ceres |
| 93,622 km (the proposed top) | 100,000 km | 7,292 | 6.72 | beyond Ceres |
| 103,363 km | 109,741 km | 8,002 | 7.53 | Mercury |
| 119,059 km | 125,438 km | 9,147 | 8.79 | Jupiter |
| 138,339 km | 144,717 km | 10,553 | 10.29 | Saturn |

(The brief's "about 47,000 km to Mars or Venus" is the escape height; Venus and Mars need 54,000 and 57,000 km.)

**Caveats, all real:**
- **Direction:** the release velocity lies in Earth's equatorial plane, tilted 23.4° to the ecliptic. The time of day picks the direction within that plane. The departure a transfer needs points along Earth's orbital velocity, which lies in the equatorial plane only near the solstices; near the equinoxes it is up to 23.4° out of it. Then the free release leaves the transfer up to about 2° out of the ecliptic, and fixing that costs up to about 1 km/s (a midcourse plane change; less with a Lambert solution that accepts the tilt). **Free launch is exact twice a year, nearly free most of the year**, and the planner shows the remainder.
- **Timing:** the ribbon passes each inertial direction once a sidereal day; release waits for the right hour.
- **The Moon:** the patched-conic planner should check lunar flybys on the way out.

**Catching, the reverse:** a payload from Earth arriving at Mars with v∞ 2.65 km/s, aimed for periapsis at 42,400 km from Mars's centre, meets a Mars ribbon's tip there moving at the same speed in the same direction (the release table run backwards). An Earth ribbon throwing and a Mars ribbon catching move cargo between the planets with no propellant at all, given a Mars ribbon reaching 42,400 km and good timing (stage E7).

### 2.4 The counterweight

The counterweight's outward pull holds the ribbon up. In the proposed Earth design it is 22,000 t at 100,000 km, pulling 10.8 MN. Choices:
- **A captured rock.** 22,000 t is a boulder of about 25 m (the game's boulder fields hold rocks of 46 to 32,000 t); a construction contract for hoys to deliver one, using the grapple and the pair autopilot already built.
- **The ribbon itself, longer:** to 144,000 km, the counterweight falls to 4,900 t. But the second oscillation mode then sits near 12 hours, the tidal period (3.5).
- **A station:** a working mass with its own uses (a port for outbound releases at 6.7 km/s v∞, an observatory, caloric trim thrusters, see 3.2).

Above GEO a ship holding still beside the ribbon must thrust inward: 0.21 m/s² at 60,000 km, 0.49 at 100,000 km. Below GEO she must thrust upward (8.1 m/s² at 7,000 km from the centre, 0.89 at 20,000). Only near GEO can a ship lie beside the ribbon freely.

---

## 3. Hazards

### 3.1 Collisions

The ribbon is a line in the equatorial plane turning with the world. Anything crossing the equatorial plane inside the ribbon's reach can hit it.

| What | Encounter | Chance, and the answer |
|---|---|---|
| A random equator crossing at radius r | ribbon width w plus the object's size D, out of 2π r | (w + D) / 2π r per crossing. |
| **High Dock** (7,571 km, 2.4 km collision radius, 18 to 29° to the equator) | 26 equator crossings a day; the ribbon sweeps by at 552 m/s, the station crosses at about 7 km/s | 1e-4 per crossing: **once in about 380 days on its rails**. Dodged (below). |
| **Port Tranquil** and a lunar ribbon (2,037 km, about 5° to the Moon's plane) | 23 crossings a day | Once in about 190 days. Dodged. |
| **Mars Roads** and a Mars ribbon (3,890 km, about 25° to Mars's equator) | | Similar. Dodged. |
| Indiamen Meridian (60,000 km) and Halcyon (90,000 km) | about one crossing a day each | Once in centuries. Checked all the same. |
| **The synchronous ring** | stations at GEO keep their longitude, so they never meet the ribbon unless placed on it | A station 100 km above or below GEO drifts 1.3° a day: slow, predictable, and kept clear by a slot rule. |
| Phobos and Deimos | see 1.6 | Dodged, or a Phobos ladder instead. |
| NPC ships | voyage records are analytic | Conjunctions are found from each leg's equator crossings and dodged. |
| **The player** | unpredictable when flown by hand | **Not dodged**: she must keep clear. If she flies on autopilot, her path is known and the ribbon dodges her as it does NPCs (a "filed course"). |
| Debris and meteoroids (the real Earth has about 30,000 tracked objects; the game has none) | | The ribbon is a mesh of many strands with cross-links so a small cut does not spread. Repair climbers patch it (flavour). |
| **Drive plumes** | a torch exhaust at 10,000 km/s cuts the ribbon | A keep-out cone: no burn whose plume crosses the ribbon within 1,000 km. The planner refuses one; by hand it is her fault. |

**Dodging, as physics:** the anchor platform moves a few kilometres hours ahead, sending a sideways wave up the ribbon at √s (5 km/s on the ideal ribbon, 1.6 km/s on today's fibre); the ribbon is a few kilometres aside at the right height at the right minute. The game models a dodge as a smooth bump in the ribbon's sideways offset, a function of height and time, computed when the conjunction is found.

### 3.2 The momentum budget

Lifting a payload gives it angular momentum (2.2); releasing it above GEO carries that away for good. Gravity is central, so **the only torque on the ribbon comes from the anchor**: the ribbon leans westward until the anchor's sideways pull, F = τ / R, supplies the torque.

| Anchor tension kept | Lean at the anchor | Steady lift to GEO | Steady release at 100,000 km |
|---|---|---|---|
| 0.2 MN | 5° | 76 t a day | 13 t a day |
| 0.2 MN | 10° | 151 t a day | 26 t a day |
| 1 MN | 5° | 380 t a day | 66 t a day |
| 2 MN | 10° | 1,510 t a day | 264 t a day |

The proposed design (1 MN kept) leans about 1.8° for its 140 t a day lifted to GEO. Earth pays the angular momentum from its spin; a million tonnes a year lengthens the day by about 10 ns. Downward traffic and catches give momentum back.

A **caloric trim drive at the counterweight** takes over any surplus: 12 kN at 100,000 km supplies the torque of 140 t a day released at the top. On the torch's 10,000 km/s exhaust that is about 2 kg of caloric a day (under a credit); on a 100 km/s exhaust, 10 t of reaction mass a day. The same drive damps oscillations. So in this world **momentum is a design figure, not a crisis**: the elevator never runs down, but its throughput and its lean are real.

**Small bodies are different:** an anchored rock's own spin pays. Flinging 1,000 t from 400 m off a Bennu-sized rock takes about 1e-4 of its spin; a million tonnes would change its day by tens of percent. For Ceres and anything over a few km, negligible.

### 3.3 If it is cut

The ribbon is very light for its length (120 g/m at the proposed anchor, 830 g/m at GEO) and stores a great deal of elastic energy (strain about 3% at working stress on a 1 TPa ribbon: about 0.4 MJ/kg).

| Cut at | What goes up | What comes down |
|---|---|---|
| **The anchor** | Everything. The whole ribbon and counterweight (83,000 t in the proposed design) have their centre of mass at about 65,000 km, moving faster than escape: **the elevator leaves Earth** at a v∞ of about 3.2 km/s, the cut end whipping upward. | Nothing but the anchor's stub. |
| **GEO** | The upper part (about 61,000 t with the counterweight; centre of mass about 80,000 km) **escapes** at about 4.9 km/s v∞. | The lower 23,000 t loses its support and falls. The part below 23,500 km up (13,000 t in the proposed design) comes down within about three hours, **draped eastward along the equator from the anchor to about 100° east**: pieces from 2,000 km land 74 km east, from 10,000 km 1,280 km east at 8.7 km/s, from 23,000 km 11,000 km east at 9.7 km/s. Most of it, a thin film, burns or flutters down; the heavier lower part falls near the anchor. The part between 23,500 km and GEO goes into ellipses and is debris until swept up. |
| **10,000 km up** | The 98% above escapes. | The lowest 10,000 km falls within an hour, across 1,300 km east of the anchor. |
| The ends | **The cut ends spring back at about 900 m/s** (strain times the 28 km/s sound speed in the ribbon). A ship within a few km of the cut is struck. | |

A cut is the worst thing that can happen to an elevator: the whole investment leaves for interplanetary space. Real designs plan a "seed ribbon" to rebuild (years). In the game: the elevator is closed, the stations at GEO and the top become ordinary stations on new orbits (the GEO station stays at GEO; the top station flies off on its escape path and may be recovered), and whoever cut it carries the blame (4.5).

### 3.4 Weather, air and lightning at the base

- **Wind:** a flat band face-on to a 20 m/s wind through the lowest 12 km takes over a meganewton, beyond the anchor's tension. So the lowest ribbon is a **round braided cable** (a few mm across at the anchor): 8 kN in a 20 m/s wind, 32 kN in a 40 m/s gale, a lean of under 2°. A ship-borne anchor also turns to keep the cable edge-on.
- **Storms:** within about 5° of the equator the Coriolis effect vanishes and tropical cyclones do not form; an equatorial anchor is already in the calmest belt.
- **Lightning:** a conductive carbon cable from the ground into the clouds is a lightning rod. A 30 kA stroke through a few-mm carbon cable deposits about 2 MJ/kg (CHECK the fibre's resistivity): enough to vaporise it. Lightning is about ten times rarer over open ocean than over land. Remedies: **anchor in open ocean**, far from land and from the tropics' thunderstorm belts; make the lowest 50 to 100 km of an insulating fibre (Zylon or aramid: in the lowest 100 km ΔU is under 1 MJ/kg, taper about 1.3); move the floating anchor away from storms; close the lower ribbon in bad weather.
- **Atomic oxygen** (200 to 800 km up) erodes carbon: a thin coating there.
- **Radiation belts:** a climber crawls through Earth's inner belt (about 1,000 to 6,000 km up) for most of a day and the outer belt for one to two days. With the owner's rule for radiation (no deaths: a dose on a dial, `docs/giants.md` G3), passenger climbers carry a water-walled shelter and the dial shows the dose. Mars, the Moon and the small worlds have no belts.
- **Other worlds:** Mars's air is too thin to load a ribbon (a 30 m/s dust storm presses 9 Pa); Titan's is thick but still; worlds with no air need none of this. The rules come from each world's air record (`aero.ts`), never from its name.

### 3.5 Oscillation modes

The ribbon is a string under huge tension, anchored at one end with a mass at the other. Its lowest modes, from a finite-difference eigen-solution with the real tension and mass profiles (sideways forces from gravity and the turning frame included; the Coriolis coupling left out, CHECK):

| Design | Out of plane (north–south): periods | In plane (east–west): periods |
|---|---|---|
| Earth, ideal ribbon, top 100,000 km | **23.7 h**, 9.0, 5.0, 3.4 h | **158 h** (6.6 days), 9.7, 5.1, 3.4 h |
| Earth, top 144,000 km | 23.7 h, **11.5**, 7.0 h | 167 h, **13.2**, 7.3 h |
| Earth, ribbon at 10 MYuri, top 100,000 km | 23.9 h, 11.7, 7.2 h | 456 h, 13.4, 7.5 h |
| Mars, today's CNT fibre, top 30,000 km | 24.5 h, 8.2, 4.4 h | 285 h, 8.6, 4.5 h |
| Ceres, steel, top 2,500 km | 8.3 h, 2.6, 1.4 h | 20.7 h, 2.7 h |

- **The out-of-plane fundamental is always about one sidereal day:** a mass at GEO tipped out of the equator is simply on an inclined orbit. That puts it near the **diurnal tides** (the Moon's and Sun's 23.9 h and 25.8 h): it must be damped, by the anchor moving and the counterweight's trim drive.
- **The second modes must stay clear of the 12.0 h and 12.4 h tides.** The 100,000 km design puts them near 9 to 10 h; the 144,000 km one at 11.5 to 13.2 h, in the tides' way. That is why the proposed ribbon ends at 100,000 km.
- **The in-plane fundamental is a slow pendulum** (days): climbers leaving at a steady rhythm must not pump it, so the timetable avoids a cadence near it, and the trim drive damps what remains.
- Every climber's start is a small impulse; the game shows the resulting slow sway as the ribbon's drawn shape (a few km at most), which is also what a ship flying near it must allow for.

---

## 4. Gameplay

### 4.1 Riding

- **Ride as cargo or passenger:** at the anchor or the GEO station, buy passage for goods (freight lots, like the hold) or for the crew. Freight arrives after the trip time (2.8 days to GEO on the proposed climbers), costs a fee per tonne, and appears in the station's warehouse. No ship needed.
- **Ride with your ship:** a light ship lands on (or docks to) a **cradle climber**, a bare frame with a docking collar and clamps. On Earth's proposed ribbon, a light Lighter (106 t with 10 t of hydrogen) or a pinnace rides from the ground; a Packet only from about 18,700 km up (her 4,000 t at that height weighs what 205 t weighs at the ground), so she meets a climber high up and rides outward from there. Time warp runs; the climber's position is exact (section 5).
- **Dock with a moving climber by hand:** allowed wherever she can hold herself beside it (her thrust above the local g_eff). Near GEO it is like docking with a station; at 1,000 km up she must hover at 7.3 m/s². The docking autopilot does it at the stations and on climbers that have stopped; on the move, by hand.
- **Costs and times** are in 4.4.

### 4.2 Release

The "release at any height" free launch. A release panel lists heights and what each one buys, from the tables in 2.3: "Let go at 23,500 km: perigee in the air (aerobrake). At 35,786 km: geostationary. At 46,745 km: escape. At 56,900 km: Mars, if released on <date> at <hour>, with 0.4 km/s to fix the plane." The player can also let go anywhere by hand (undock); the ship simply takes the climber's state and goes onto rails. The planner shows the resulting orbit before release (the existing conic drawing).

Unpowered **cargo pods** released for Mars arrive 260 days later and must be caught: by a ship (rendezvous), by aerocapture, or (E7) by Mars's own ribbon.

### 4.3 Stations

- **The anchor:** a floating platform on the equator in open ocean (for Earth; on land for airless worlds), with a pad for landers. The Lighter today refuses to land at sea: the platform is a pad, so she can. A generated name such as *X Mooring*.
- **The synchronous station:** at GEO on the ribbon, weightless, a port and market. Built as an ordinary drum or spine station from `structkit.ts` with the ribbon passing through its hub. Naval name proposal: **Crosstrees** (the platform high on a mast).
- **The top station and counterweight:** a port for outbound releases (6.7 km/s v∞ at 100,000 km), and the trim drive. Proposal: **Truck** (the cap at a masthead).
- **The ribbon itself:** proposal **Halyard** (the line that hoists sails up a mast). All names are for the owner (question 7).
- **Waystations:** climbers can stop anywhere; fixed stops at 23,500 km ("Grazing release") and 56,900 km ("Mars release") are useful.

### 4.4 Trade

Energy is nearly free in this world (lifting a tonne to GEO takes 48 GJ, about 20 mg of caloric, a hundred-thousandth of a credit), so the fee pays for the machine, not the power. Proposed fees (question 5):

| Way to orbit | Payload | Time | Cost per tonne | Limits |
|---|---|---|---|---|
| **Lighter**, ground to low orbit | 20 t | under an hour | **about 130 cr** (160 t of hydrogen plus her hire) | One base, any weather, any world with air. |
| **Elevator freight**, ground to GEO | any (lots) | 2.8 days | **15 cr** proposed | 140 t a day for the whole elevator (more with a heavier ribbon); equator only. |
| Elevator, GEO down to the ground | any | 2.8 days | 5 cr (it gives back energy and momentum) | |
| Elevator release beyond GEO | any | +1 to 3 days | 5 to 15 cr more | Release dates fixed by the planets. |
| Passenger | per head | 2.8 days, a dose on the dial | 50 to 100 cr | |
| Ride with your own ship | by mass | as freight | 10 cr/t | From the height where her weight fits. |

**What it changes:**
- **Bulk becomes exportable.** Water (base 14 cr/t), structural stock (40), refined metals (85) and food (110) cannot pay a Lighter's 130 cr/t; today an Earth base exports only dear goods. With a 15 cr/t elevator, Earth's surface market is joined to the GEO station's: **the GEO price is the ground price plus the fee**, and Earth becomes a bulk exporter. The throughput (140 t a day) caps the flood, as `CargoLot.market` caps NPC lots.
- **The Packet's Earth trade moves to GEO.** From GEO, a departure for Mars costs her 2.2 km/s instead of 3.6 km/s from low orbit (irrelevant on caloric), but the main gain is that the GEO station holds Earth's bulk goods.
- **The Lighter keeps every other base and every other air world**, Earth's high-value or urgent loads (hours against days), and anyone who cannot wait for a slot.
- **Slow ships and pods gain most:** a hoy or an unpowered pod gets a free departure to Mars, Venus or Ceres; the Packet hardly cares.
- **On a strict game (option A)** the same table applies at the Moon, Ceres and Mars with their own numbers: on the Moon, lunar regolith and water reach Earth's air or High Dock's height for a release and a circularising burn.

### 4.5 Flying near it, by hand

- **Seeing it:** a 1 m ribbon is invisible beyond a few km except as a **glint** when sunlight strikes its face at the right angle, and by its **beacon lamps** (the HUD draws it as a line on request, like orbits). Climbers carry lights.
- **Where it is dangerous:** only where her path crosses the equatorial plane within the ribbon's reach and longitude. The HUD predicts the closest approach on her current path and warns.
- **Contact rules (proposal), by relative speed across the ribbon:**

| Relative speed | The ribbon | Her |
|---|---|---|
| under 5 m/s | Slides round her hull (it is a string under meganewtons of tension). Frayed: a fine. | A scrape (the station `SCRAPE` rule). |
| 5 to 50 m/s | Strands cut: damaged, a large fine; the operator closes it for repair. | Minor. |
| over 50 m/s (anything in a low orbit meets it at about 7 km/s) | **Cut** (3.3). | The swept ribbon (a few kg across her beam) hits her like a small bomb: 12 MJ at 7 km/s from 16 g/m, more from the heavier upper ribbon; a part damaged, a few % of hull. Then the cut ends spring back at 900 m/s. |
| A climber, the GEO station or the counterweight | Solid bodies: the existing station and ship-to-ship rules. | **A 100 t climber at 7 km/s carries 2.5 TJ: fatal.** |

So in physics it is mostly **fatal for the ribbon**, and **fatal for her** only if she meets a climber or the hardware. That matches the brief for this plan: "collision is fatal for the ribbon or for her".
- **Consequences of a cut:** the operator's loss is enormous; the player is liable (a fine beyond reach) and outlawed in Sol (`docs/privateer.md` letters and consequences). Whether the player may cut it deliberately is a question (8).

### 4.6 NPCs

- **Climbers are NPCs:** timetabled freight and passenger climbers, each with a deterministic schedule (departure times from a seeded timetable, like `traffic.ts` slots), cargo lots moving stock between the anchor's market and the GEO station's.
- **NPC ships use the GEO station** as Earth's port for some lines (tramps and liners), and slow tramps leave by release (a voyage record whose first leg is "ride to 56,900 km, release").
- **NPC traffic is dodged** (3.1), and NPC voyages refuse burns whose plumes cross the ribbon.
- **The traffic board** at the stations lists climbers as arrivals and departures.

### 4.7 The generic rule: which worlds get one

From each world's data, never its name:

1. **Solid ground** (`landability` not "no surface"). Giants never.
2. **A peak point exists:** a spinning world whose synchronous radius lies within half its Hill radius; or a world locked to its parent (an L1/L2 elevator); or a mutually locked pair (a bridge). Slow spinners (Venus, Mercury) fail.
3. **Taper:** exp(ΔU / s) ≤ 10 with the game's chosen material (option A: today's best fibre; option B: the ideal ribbon). With today's fibre: ΔU up to about 6 MJ/kg (the Moon, Titan, Callisto, small worlds); Mars (9.5) as a heavy exception allowed at taper 50. With the ideal ribbon: ΔU up to about 58 MJ/kg (Earth, and super-Earths up to about 1.2 Earth's ΔU).
4. **Clear span:** no ring inside the span (Saturn's synchronous point lies in the B ring); moons crossing the span are allowed if their inclination leaves them mostly clear (dodging), refused if they would hit on most passes.
5. **Settled:** the world has bases and its system has a station market; the chance grows with the number of bases (seeded per world, so it is the same every game).
6. **Air at the base:** worlds with air put the anchor at sea if they have seas (sea mask from the map, the farthest equatorial ocean point from land), else on land; worlds without air on land at the equator (or the sub-parent point).

---

## 5. How it fits the code: stages

Sizes are rough lines of code including tests.

### E0: data and physics (about 500 lines)

- **New `src/sim/elevator.ts`:** `ElevatorDef` (world, anchor latitude and longitude, kind 'spin' | 'l1' | 'l2' | 'bridge', top radius, material: working s and density, anchor tension, counterweight mass, ribbon width profile); `ueff(def, r)` (two-body or three-body along the line), the taper, section, tension and mass profiles, g_eff, capacity by height (1.5), the release state at any height, `releaseOrbit`, `releaseFor(targetVinf)` and `catchRadius`. The material is one constant (`RIBBON`), so option A or B is one line.
- **Generic rule** `elevatorFor(body, sys)` (4.7) for generated worlds; Sol's from the same rule plus the owner's choices.
- **Data fix:** Phobos 1.08°, Deimos 1.79° to Mars's equator (`sol.ts`).
- **Tests:** the taper table (1.3) within 1%; Earth's synchronous radius, escape radius and the release table (2.3) to 1 km and 1 m/s; mass and counterweight for the unit design; the Moon's L1 at 58,000 km within 0.5%; generated worlds deterministic per seed.

### E1: the ribbon in the world, drawn (about 900 lines plus models; budget browser passes)

- **Placement:** the ribbon is static in the body-fixed frame (`surface.ts bodyFrame`), a curve from the anchor through its points at fixed radii, plus the slow lean (3.2), the sway (3.5) and any dodge bumps, all analytic functions of time. Its world position at any instant comes from `fixedToInertial` in float64.
- **Drawing 100,000 km with camera-relative rendering:** each frame, choose about 200 sample points along the ribbon, **packed geometrically round the point nearest the camera** (metres apart near her, thousands of km apart far off), compute each in float64 relative to the camera (as `placeWorld` does), and write them into one small dynamic buffer: a camera-facing strip whose width is the true width, never less than one pixel. Where the true width is under a pixel, the strip is one pixel wide with its brightness scaled by coverage (true width over pixel width), so it fades out with distance as a real ribbon does. The logarithmic depth buffer already spans metres to 40 AU, so the whole length sorts correctly. Frustum culling off; bounds computed by hand.
- **Look:** carbon is near-black; a sun glint when the band's normal bisects the Sun and the eye (the band twists slightly, so glints travel along it); beacon lamps every few km in the air and near the stations (`lamps` and glows); climbers as small models with lights. Close up, the band is a woven mesh of strands with cross-links, and a round braided cable in the lowest 100 km.
- **The GEO station** is an ordinary station body: a circular equatorial orbit at exactly r_s has exactly the sidereal day, so Kepler rails keep it on the ribbon (phase set from the anchor longitude and `spin0`). The anchor is a surface site with a pad (a sea pad allowed). The counterweight and climbers are **held bodies** (new: body-fixed points that are not on rails).
- **Concept renders first** (`tools/concept.mjs`): the anchor platform at sea, a climber with a ship on its cradle, the GEO station on the ribbon.

### E2: climbers and riding (about 900 lines)

- **New `src/sim/climbers.ts`:** each climber's height as a function of time, **exact at any warp**: a climb profile precomputed once per climber class as a table of time against radius (constant power with a speed cap, air limit, braking above GEO), integrated finely and inverted by binary search; departures from a seeded timetable. Position = ribbon point at that radius (body-fixed) through `fixedToInertial`; velocity = ω × r plus the climb speed along the ribbon. A pure function of time, like the NPC positions, so warp at x100,000 is the same as x1.
- **Docking to a climber:** a port on a moving held target (`docking.ts` with a target acceleration term); docked, her state is the climber's.
- **Release:** undocking sets her state to the climber's and puts her on rails (`ship.ts`); the planner previews the orbit. The release panel (4.2).
- **Freight and passage:** lots in transit, delivered on arrival; save section `elevator` (lots in transit, ships riding).
- **Hooks:** `space.elevator.info()`, `climbers()`, `ride(height)`, `release()`, `releaseFor(target)`.
- **Tests:** a climber's position at x1 and x100,000 identical; a ship released at 56,884 km has v∞ 2.95 km/s; released at 23,500 km she grazes 100 km.

### E3: stations and trade (about 600 lines)

- **`src/sim/trade.ts`:** the GEO station's market tied to the anchor's (price plus fee), freight fees, passage, ride fees; throughput capped by the cadence (2.1).
- **UI:** an elevator page in station services (book freight, passage, a ride, a release).
- **Tests:** bulk goods priced at GEO within the fee of the ground; a Lighter load against an elevator load as in 4.4.

### E4: NPCs (about 500 lines)

- **`src/sim/traffic.ts`:** climbers as a line of timetabled NPCs; NPC lines calling at the GEO station; release departures for slow tramps; conjunction checks of NPC legs against the ribbon and dodge bumps.
- **Tests:** stock moved by climbers matches the timetable; no NPC leg passes through the ribbon un-dodged.

### E5: hazards (about 700 lines)

- **New `src/sim/ribbonhit.ts`:** her hull spheres (`hulls.ts`) against the ribbon as a chain of capsules in the body-fixed frame, swept over the frame like `shiphit.ts`; and **exact under warp**: on rails, her equator crossings are found analytically (like `ship.ts findEvent`), and each crossing's radius and longitude compared with the ribbon's at that moment. The contact rules (4.5), the whip-back, plume keep-out.
- **Cut:** the pieces' fates (3.3) as a scripted event: the upper part becomes a body on an escape path, the lower part falls along the equator (drawn as a falling, glowing line); stations re-homed; the elevator closed.
- **Weather:** seeded closures of the lower ribbon for worlds with weather; lightning flashes drawn.
- **Radiation:** dose for riders, once `docs/giants.md` G3 exists.
- **Tests:** a hand-flown pass through the ribbon at 7 km/s cuts it at x1 and at x1,000; High Dock's conjunctions are all dodged over ten years of rails.

### E6: other worlds (about 600 lines plus models)

- The Moon's L1 (and L2) elevator; Ceres; Mars with the Phobos dodge (or the Phobos ladder); the Pluto–Charon bridge; Titan and Callisto; generated worlds by the rule. Three-body release check near L1.

### E7: throw and catch (about 400 lines)

- Earth release to Mars and a catch at Mars's tip (2.3); a counterweight construction contract for hoys (2.4).

**Order and why:** E0 makes every number right and costs nothing. E1 puts it in the sky (and needs browser checks). E2 is the first thing a player can do: ride and let go. E3 and E4 make it part of the economy. E5 makes it dangerous. E6 spreads it to every world the rule allows. E7 is the reward for having two.

---

## 6. Open questions for the owner

1. **Earth:** (A) strict, no Earth elevator, elevators only where today's fibres work; (B) an ideal carbon ribbon as a stated second fiction; or (C) a rotating skyhook for Earth on today's fibre? Recommended: start with A, then choose B or C.
2. **Which worlds first?** Proposed: Ceres (simplest, real fibre, a base already), then the Moon's L1 ribbon, then Earth (if B), Mars, the Pluto–Charon bridge.
3. **Phobos:** give Phobos and Deimos their real small inclinations (a data fix), then dodge? Or the Phobos ladder instead of a Mars elevator?
4. **Climber speed:** 200 m/s top speed (GEO in 2.8 days), or slower (50 m/s, 8 days, closer to design studies), or faster?
5. **Fees:** 15 cr/t up, 5 cr/t down, 10 cr/t to ride with your ship, 50 to 100 cr a passenger: about a tenth of the Lighter's cost to orbit?
6. **Power:** caloric engines aboard the climbers (simple), or beamed power from the anchor (real technology, more to draw)?
7. **Names:** the ribbon *Halyard*, the GEO station *Crosstrees*, the top station *Truck*, the anchor *… Mooring*?
8. **Cutting it:** may the player cut a ribbon on purpose (open world, with outlawry and a fine beyond reach), or only by accident?
9. **Dodging the player:** should the ribbon dodge her when she is on autopilot (a filed course), as it dodges NPCs?
10. **Elevators in generated systems:** as often as the rule allows, or rare (one in several eligible settled worlds)?
