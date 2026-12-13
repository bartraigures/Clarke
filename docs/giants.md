# Gas giants: their air, diving, climbing out, radiation, scooping and floating stations: plan

Status 2026-12-12: **plan only, nothing built.** Everything below "Owner's words" is a proposal by Claude, with numbers worked out in throwaway scripts (not committed) that use the game's own air tables (`sim/aero.ts airOf`) and heating law. The questions at the end are about details only: the owner wants every idea here built.

Companion plans: `docs/atmospheres.md` (drag, heating, shields, landers, the first sketch of floating stations in its "Later" section), `docs/rings.md` (Saturn's rings, the view from inside them), `docs/mining.md` (fitted gear, ore as cargo), `docs/eastereggs.md`, `docs/comets.md`.

## Owner's words (the only fixed requirements)

- 2026-12-12: "we need to think about atmospheres and gas giants".
- 2026-12-12, on the list of gas-giant ideas (the real giants and their air; entry, diving and the crush depth; climbing out; radiation belts; skimming the upper air to scoop hydrogen as fuel or helium-3 to sell; floating balloon stations in the giants and on Venus; deep-probe easter eggs; cloud decks and rings seen from inside): **"All those ideas are good".** So all of them are wanted, not optional. The stages in section 5 are ordered so that each one can be reached and played with what the stages before it built.
- From the project guide and `docs/atmospheres.md`: real physics everywhere (caloric is the only fiction); the open world (anything the autopilot does, the player can do by hand); naval class names; plausible hardware; shape follows physics; atmospheric work after airless work; "atmospheric flight and landing, then gas-giant floating stations".
- The owner's air decisions that this plan builds on (`docs/atmospheres.md`): heat shields are fitted items; landers do the entries, and the Packet need not enter thick air; the air lander is the Lighter, a base-first cone on an ablative shield; landers burn hydrogen heated by caloric to **10 km/s** ("whatever is more realistic").

---


### Owner's answers (2026-12-12)

1. **Radiation:** "no!" No deaths, sickness or losses. Just show the dose on a dial.
2. **Helium-3 as a good, and liquid hydrogen for landers:** yes.
3. **Floating stations:** Venus first, then the gas giants.
4. **Packet dives and climbs at Saturn and Uranus:** "maybe need a special ship or special add-on drive you can fit at cost". So the Packet stays held at 1 g. A purchasable booster-drive fitting, or a dedicated ship, unlocks deep giant work.
5. **Jupiter craft:** a new strong torch class named **tender**.

## What the code does today

| Piece | Where | State |
|---|---|---|
| Giant airs | `sim/aero.ts SOL_AIRS` (`giant()`) | Jupiter, Saturn, Uranus and Neptune: 1 bar at the body's `radius`, hydrostatic from a temperature profile (dry adiabat below, cold tropopause near 0.1 bar, hot thermosphere aloft). Tables go down only to **250 km below 1 bar** (Jupiter 126 bar, Saturn 18.5, Uranus 82, Neptune 205). Air tops (where drag on a light ship falls under 1e-6 m/s²): **Jupiter 1,814 km, Saturn 3,108, Uranus 3,884, Neptune 2,516 km** above 1 bar. |
| Generated giants | `aero.ts generatedAir` | Painted `gas` or `icegiant`: 1 bar at the radius, molar mass 2.3 or 2.6 g/mol, a thermosphere up to 800 K, the table to 10 scale heights down. |
| Heating in hydrogen | `aero.ts SUTTON_GRAVES.h2he = 0.6556e-4`; `tauberSutton` returns **0 for h2he** | Convective only. At Jupiter's entry speeds the shock layer's own radiation is the larger part in reality (see 3.1). |
| Below 1 bar | `ship.ts airAdvance` | With no ground record, falling below `radius` marks the ship **crashed**: today the 1-bar level is a floor. |
| Landability | `worldground.ts landability` | Giants already refused: "no solid surface". `airClassOf` returns `'none'` for giants (they have air in `aero.ts`, but no air class). |
| Shapes | `sol.ts` | Saturn is oblate (equatorial 60,268 km, polar 54,364 km, `polar` field, real IAU pole). **Jupiter, Uranus and Neptune are spheres of their mean radius** (69,911, 25,362, 24,622 km), not their 1-bar equatorial radius. |
| Limb glows | `render/fx.ts AIR` | Earth, Venus, Mars, Titan only. No giant haze. |
| Giant surfaces | `render/planettex.ts giant()` | Banded, jets shearing the noise, storms; Sol's giants use photographic maps (16k across Jupiter is about 27 km a pixel: far too coarse from inside the clouds). |
| Rings | `sim/rings.ts` | Saturn's real profile; `ringShadow`, `planetShadow`, `planetShine` ready to reuse for clouds under the rings. |
| Ships | `sim/shipclass.ts` | **Packet**: 1,800 t dry, 2,200 t propellant, 39 MN held at **1 g** (so 2.2 g at most, dry and empty, if the hold on 1 g were lifted), exhaust 10,000 km/s. **Pinnace**: 45 t dry, 37 t hydrogen at 10 km/s, 1.5 MN (14.7 m/s² full), 4.5 km/s laden; airless only. **Lighter**: 76 t dry, 160 t hydrogen at 10 km/s, 3.8 MN (14.8 m/s² full and laden), 9.8 km/s laden, base-first ablative shield 35 kg/m² on a 201 m² face. **Hoy**: 4 MN on 450 t, 120 km/s; no shield. |
| Goods | `sim/trade.ts` | 14 goods plus three ores. Caloric is "distilled from **helium-3** and heavy volatiles". Station environments `gasgiant` and `icegiant` already lean to caloric and water. No hydrogen or helium-3 good. |

---

## 1. Owner's words

See above. Treated as: build all of it, in a reachable order, and ask about details.

---

## 2. The real giants

Sources, in plain text (numbers below are from memory of these; every figure marked CHECK is to be compared against the source when its stage is built, as the comets and rings plans do):
NASA NSSDCA planetary fact sheets (Jupiter, Saturn, Uranus, Neptune); Archinal et al. 2018, IAU Working Group report on cartographic coordinates and rotational elements (radii, poles); Lindal et al. 1981, 1985, 1987, 1992 (Voyager radio occultations: temperature against pressure for all four); Seiff et al. 1998, JGR (Galileo probe atmospheric structure, to 22 bar); Niemann et al. 1998 and von Zahn et al. 1998, JGR (Galileo probe composition, helium mass fraction 0.234); Mahaffy et al. 2000 (Jupiter's ³He/⁴He = 1.66e-4); Atkinson et al. 1998 (Galileo probe Doppler winds); Weidenschilling and Lewis 1973, and Atreya et al. 1999 (equilibrium cloud condensation models); Sánchez-Lavega, "An Introduction to Planetary Atmospheres" (2010) and Sánchez-Lavega et al. 2019 (zonal winds of the four giants); Simon et al. 2018 (the shrinking Great Red Spot); Bagenal, Dowling and McKinnon (eds.) 2004, "Jupiter: the planet, satellites and magnetosphere" (magnetosphere, Io torus); Divine and Garrett 1983 and Garrett et al. 2003 (Jupiter radiation models); Connerney et al. 2018 (Jupiter's field from Juno); Ness et al. 1986 and 1989 (Uranus and Neptune fields, Voyager 2); Milos et al. 1999, J. Spacecraft and Rockets (Galileo probe heat shield ablation); Moses et al. (homopause heights).

### 2.1 Size, shape and speeds at the cloud tops

"1 bar" is the reference level; there is no surface. Escape and circular speed are at the 1-bar equator; rotation speed is the air's own (co-rotating) speed there, which a prograde equatorial ship gets free.

| | Jupiter | Saturn | Uranus | Neptune |
|---|---|---|---|---|
| Mass | 1.898e27 kg (318 Earths) | 5.683e26 kg (95) | 8.681e25 kg (14.5) | 1.024e26 kg (17.1) |
| GM, m³/s² (`sol.ts`) | 1.26687e17 | 3.79312e16 | 5.79394e15 | 6.83653e15 |
| Equatorial / polar radius at 1 bar | 71,492 / 66,854 km | 60,268 / 54,364 km | 25,559 / 24,973 km | 24,764 / 24,341 km |
| Flattening | 0.0649 | 0.0980 | 0.0229 | 0.0171 |
| Day (interior) | 9 h 55.5 m | 10 h 39 m (`sol.ts` 10.656 h) | 17.24 h, retrograde (tilt 97.8°) | 16.11 h |
| Gravity at 1 bar, equator (GM/R²) | 24.8 m/s² (2.53 g) | 10.4 (1.07 g) | 8.9 (0.90 g) | 11.2 (1.14 g) |
| Less the spin: felt at the equator | about 23 m/s² (2.35 g) | about 9.0 (0.92 g) | about 8.6 (0.88 g) | about 10.9 (1.11 g) |
| At the pole | about 27 (2.75 g) | about 12.2 (1.24 g) | about 9.3 | about 11.5 |
| Escape speed | 59.5 km/s | 35.5 | 21.3 | 23.5 |
| Circular speed at the cloud tops | 42.1 km/s | 25.1 | 15.1 | 16.6 |
| The air's own speed at the equator | 12.6 km/s | 9.9 | 2.6 | 2.7 |
| Entry speed from a transfer orbit, relative to the air (prograde, equatorial) | **about 47.5 km/s** (the 1995 probe: 47.4) | about 26 | about 18 | about 20 |

Flattening follows the spin: f ≈ 0.7 q, with q = ω²R³/GM (Jupiter q 0.089, f 0.065; Saturn q 0.155, f 0.098). That rule serves the generated giants.

### 2.2 The air: composition, temperature against pressure, scale height

| | Jupiter | Saturn | Uranus | Neptune |
|---|---|---|---|---|
| Composition by volume | H₂ 89.8%, He 10.2% | H₂ 96.3%, He 3.3% (helium uncertain; it has rained inward) | H₂ 82.5%, He 15.2%, CH₄ 2.3% | H₂ 80%, He 19%, CH₄ 1.5% |
| Helium by mass | 0.234 (probe) | 0.18 to 0.25 (CHECK) | about 0.26 | about 0.26 |
| Mean molar mass | 2.22 g/mol | 2.07 | 2.64 | 2.6 |
| 0.1 bar (tropopause) | 112 K | 84 K | 53 K | 55 K |
| 1 bar | 165 K, 0.16 kg/m³ | 134 K, 0.19 | 76 K, 0.42 | 72 K, 0.45 |
| Pressure scale height at 1 bar | 27 km | 59.5 km | 27.7 km | 19.7 km |

**Below 1 bar** the air follows a dry adiabat, T ∝ p^((γ−1)/γ) ≈ p^0.31, so the temperature roughly doubles for every tenfold rise in pressure, and density rises nearly as fast as pressure. From the game's tables (height relative to 1 bar; negative is down):

| Pressure | Jupiter | Saturn | Uranus | Neptune |
|---|---|---|---|---|
| 0.1 bar | +46 km, 116 K | +89 km, 87 K | +51 km, 53 K | +41 km, 56 K |
| 2 bar | −19 km, 202 K | −41 km, 168 K | −21 km, 95 K | −16 km, 88 K |
| 3 bar | −31 km, 227 K | −69 km, 192 K | −35 km, 107 K | −27 km, 99 K |
| 5 bar | −49 km, 263 K | −109 km, 226 K | −56 km, 126 K | −42 km, 114 K |
| 10 bar | −78 km, 321 K | −177 km, 284 K | −90 km, 157 K | −67 km, 138 K |
| 22 bar | −119 km, 403 K (probe: about 425 K at its last reading) | below the table | −138 km, 200 K | −101 km, 173 K |
| 100 bar | −229 km, 623 K | | −250 km, 301 K | −192 km, 264 K |

Deeper (from interior models, for the HUD's "what lies below" and for the crush rule): Jupiter reaches about 1,000 bar and 1,400 K some 500 to 600 km down; hydrogen is far above its critical point (33 K, 13 bar) everywhere, so it never boils or forms a sea: it just thickens smoothly into a hot fluid, metallic at about 2 Mbar, some 15,000 km down. Saturn's metallic layer begins about halfway to the centre. Uranus and Neptune turn into a hot, dense "ice" fluid (water, ammonia, methane) at about 0.8 of their radius. **There is nothing to land on, ever.**

**Cloud decks** (equilibrium condensation, rough pressures):
- **Jupiter:** ammonia ice 0.5 to 0.9 bar (white zones, about 150 K); ammonium hydrosulphide 1.5 to 3 bar (tan, brown); water 5 to 7 bar (near 270 to 290 K: **room temperature at about 5 to 6 bar**), where most lightning is. Hazes above 0.3 bar.
- **Saturn:** the same three decks, deeper and colder, and buried under thick haze: ammonia about 1.4 bar, NH₄SH 4 to 5 bar, water 10 to 20 bar (room temperature near 10 bar).
- **Uranus and Neptune:** methane ice 1.2 to 1.5 bar (methane absorbs red light: the blue-green colour); hydrogen sulphide 3 to 5 bar; NH₄SH 20 to 40 bar; water 50 to 100 bar or deeper. Haze above.

**Homopause** (above it each gas thins with its own scale height, so helium falls behind hydrogen): near 1 µbar at Jupiter (a few hundred km above 1 bar), similar order for the others. CHECK per giant. It matters to scooping (4.1).

### 2.3 Winds

Winds are measured against the interior's rotation (System III); they blow along latitude circles (zonal jets).
- **Jupiter:** alternating jets, the fastest about 150 m/s eastward near 24° N; the equator about 100 m/s. The 1995 probe found winds rising with depth to about 170 m/s near 4 bar and steady below. **Great Red Spot**, 22° S: an anticyclone about 16,000 by 11,000 km (shrinking; it was twice as long a century ago), its rim winds 120 to 150 m/s, turning in about six days. White ovals, brown barges.
- **Saturn:** a broad equatorial jet of **400 to 500 m/s** eastward; the north polar **hexagon** (a six-sided jet about 29,000 km across) round a polar vortex; great white storms every 20 to 30 years.
- **Uranus:** the equator blows retrograde at about 100 m/s; prograde jets of about 250 m/s near 60° N and S.
- **Neptune:** the fastest winds measured anywhere: retrograde **about 400 m/s at the equator** (up to 600 m/s in places); dark spots come and go.

### 2.4 Magnetospheres and radiation belts

| | Jupiter | Saturn | Uranus | Neptune |
|---|---|---|---|---|
| Field at the equator, 1 bar | about 4.2 gauss (Earth 0.31) | 0.21 | 0.23 | 0.14 |
| Dipole tilt to the spin axis | about 10° | under 0.1° | 59°, offset 0.3 R from the centre | 47°, offset 0.55 R |
| Magnetopause (towards the Sun) | 45 to 100 R_J | about 20 R_S | about 18 R_U | about 25 R_N |
| Belts | the most intense in the Solar System; fed by Io's plasma; electrons of tens of MeV | modest; the main rings absorb the particles that cross them, and the moons sweep lanes clear | electrons about as intense as Earth's belts | weaker |

**Jupiter's radiation, as dose rates** (behind a thin spacecraft wall, at the moons' orbits, near the magnetic equator; widely quoted figures, CHECK against the radiation models above):

| Where | Distance | Dose rate | What it means |
|---|---|---|---|
| Between the cloud tops and the innermost belt | 1.02 to 1.1 R_J | low (a gap a polar orbiter threads) | Skimming orbits sit here. |
| Inner belts, inside the main ring and out to Amalthea | 1.1 to 3 R_J | hundreds to thousands of Sv/day | Death in minutes. Electronics dead within hours. |
| **Io** | 5.9 R_J | **about 36 Sv/day** | A lethal dose (4 to 5 Sv) in about **3 hours**. |
| Europa | 9.4 R_J | about 5.4 Sv/day | A lethal dose in a day. |
| Ganymede | 15 R_J | about 0.08 Sv/day | Fine for days, not for months. |
| Callisto | 26 R_J | about 0.0001 Sv/day | Negligible. (Shoal Wharf is on Callisto: good.) |

For scale: a year on Earth's surface is about 0.003 Sv; 1 Sv brings radiation sickness; 4 to 5 Sv kills half of those exposed; 8 Sv is fatal. Electronics: ordinary parts fail after 10 to 100 krad (0.1 to 1 kGy) of total dose; hardened parts take about 1 Mrad.

Saturn's worst belt (between Mimas and Dione) is roughly a hundred to a thousand times milder than Jupiter's at Io (CHECK); Uranus's and Neptune's are of Earth's order.

**Io's plasma torus:** Io's volcanoes put about a tonne of sulphur and oxygen a second into a ring of plasma at 5.9 R_J, about 1 R_J thick, some 2,000 electrons per cm³. It co-rotates with Jupiter's field at 74 km/s, while Io orbits at 17 km/s, so it streams past Io at 57 km/s. The circuit between Io and Jupiter carries millions of amperes and about a terawatt, and makes a bright auroral spot where Io's field line meets Jupiter. The torus glows faintly red (ionised sulphur) inside a fainter yellow sodium cloud. It is far too thin to drag a ship.

### 2.5 The generated giants

`starsystem.ts` names planets "gas giant", "ice giant" or "sub-Neptune" and sizes them with `radiusFromMass` (giants near 14 Earth radii whatever their mass). Some examples, derived the same way as Sol's:

| Kind (example mass) | Radius | Gravity at 1 bar | Escape speed | Notes |
|---|---|---|---|---|
| Sub-Neptune (8 M⊕) | 2.7 R⊕ | 10.5 m/s² | 19 km/s | Thick hydrogen envelope over rock or water. |
| Ice giant (15 M⊕) | 4.0 R⊕ | 9.4 | 22 | Like Uranus. |
| Saturn-mass (100 M⊕) | 12 R⊕ | 6.7 | 32 | Easier than Saturn. |
| Jupiter-mass (318 M⊕) | 13.7 R⊕ | 16.7 | 54 | |
| Super-Jupiter (5 M_J) | 12.7 R⊕ | 96 (9.8 g) | 125 | Nothing comes back out. |
| Hot Jupiter (1 M_J, 1,500 K) | about 14 R⊕ or inflated | 16 | 54 | Scale height about 330 km; clouds of silicate and iron instead of ammonia and water; tidally locked, with winds of km/s from day to night side. |

Rules for them: oblateness from spin (f ≈ 0.7 q); cloud decks from the temperature (which condensates exist at that temperature range: ammonia under about 150 K at 1 bar, water to about 400 K, then alkali and silicate clouds for hot worlds); winds seeded (a few hundred m/s); a magnetic field scaled from mass and spin, and belts intense only where an inner volcanic or icy moon feeds them.

---

## 3. What a ship can and cannot do there

All numbers below come from planar integrations through the game's own air tables (`aero.ts`) with gravity, drag, lift and co-rotating air, and Sutton–Graves convective heating at the stagnation point. Vehicles: **Packet** tail-first (C_D A 470 m², nose radius 10 m; full 4,000 t, β 8,500 kg/m²; dry 1,800 t), Packet **belly-first lifting** (1,340 m², L/D 0.5); **Lighter** base-first (281 m², nose radius 19 m, L/D 0.3; 256 t full and laden, 106 t light); **Pinnace** (no shield; included only to show it cannot go). Arrivals from transfer orbits with excess speeds of 5.6 (Jupiter), 5.4 (Saturn), 4.7 (Uranus) and 4.0 km/s (Neptune).

### 3.1 Entry speeds and heating, and a reference

A check of the model: a probe of the 1995 Jupiter probe's figures (339 kg, 1.26 m across, 47.4 km/s relative to the air at −8.5°) flown through the game's Jupiter gives **288 g peak and 217 MW/m² convective**; the real probe measured **228 g**, and its peak heating was estimated at roughly 300 MW/m² or more, **mostly radiation from the hot hydrogen shock layer**. Its heat shield (152 kg of carbon phenolic, 45% of the probe) lost about 80 kg. So the model is in the right range for loads, and **low on heating at Jupiter speeds, because `aero.ts` has no radiative term for hydrogen.** Below about 25 to 30 km/s that term is small; at Jupiter it dominates. Stage G2 adds it, calibrated on the probe's published ablation data. Treat every Jupiter heating figure below as a floor (perhaps half the truth).

Ablator use in the game: 1 kg/m² per 40 MJ/m² absorbed (`MATERIALS.ablator`). Tiles (360 kW/m²) and carbon (770 kW/m²) are useless at giants: every pass that matters heats at **MW/m²**. Only ablators serve.

### 3.2 Aerocapture: the corridors, and who survives

Corridor = the range of vacuum periapsis heights (above 1 bar) for which one pass captures her into an orbit with its apoapsis inside the outer big moon (Callisto, Titan, Oberon, Triton), without falling in. For lifting vehicles, the range between lift fully up and fully down (a bank-angle guidance flies anywhere between). Then cut by what she can bear: the Packet's structural limits (4 g along her axis, 2.5 g across, `AIR_RULES`), and about 5 g for the Lighter's crew.

| Giant | Vehicle | Corridor (vacuum periapsis) | Inside the g limits | Peak heat | Heat load → ablator needed |
|---|---|---|---|---|---|
| Jupiter | Packet tail-first, full | 90 to 130 km | **120 to 130 km (about 15 km wide)** | 29 to 37 MW/m² (floor) | 3 to 3.8 GJ/m² → **75 to 95 kg/m²** |
| Jupiter | Packet tail-first, dry | 110 to 140 km | 135 to 140 km | 22 to 28 MW/m² | 2.3 to 2.9 GJ/m² → 60 to 70 kg/m² |
| Jupiter | Packet belly-first, full | −300 to 160 km | 140 to 160 km (2.5 g across) | 17 MW/m² | 1.6 to 2.2 GJ/m² on the whole keel |
| Jupiter | Lighter, full | −150 to 180 km | 150 to 180 km | 7 to 9 MW/m² | 0.7 to 0.9 GJ/m² → 17 to 22 kg/m² (**she has 35**) |
| Saturn | Packet tail-first, full | **200 to 300 km (about 110 km wide)** | all of it (3.8 g at the bottom) | 4.6 to 8.8 MW/m² | 1.3 to 2.7 GJ/m² → 32 to 66 kg/m² |
| Saturn | Packet tail-first, dry | 240 to 340 km | all | 3.2 to 6 MW/m² | 0.9 to 1.8 GJ/m² → 22 to 46 kg/m² |
| Saturn | Packet belly-first, full | −300 to 380 km | 230 to 380 km | 2.7 to 4.5 MW/m² | 0.7 to 1.7 GJ/m² |
| Saturn | Lighter, full | 20 to 440 km | 220 to 440 km | 1 to 2.4 MW/m² | 0.3 to 0.5 GJ/m² → 8 to 12 kg/m² |
| Uranus | Packet tail-first, full | 120 to 150 km (about 40 km) | all (2.9 g) | 2.6 to 4.5 MW/m² | 0.57 to 0.96 GJ/m² → 14 to 24 kg/m² |
| Uranus | Lighter, full | 60 to 230 km | 110 to 230 km | 0.6 to 1.3 MW/m² | about 0.2 GJ/m² → 5 kg/m² |
| Neptune | Packet tail-first, full | 90 to 110 km (about 30 km) | 100 to 110 km | 4.4 to 5.9 MW/m² | 0.7 to 0.9 GJ/m² → 17 to 23 kg/m² |
| Neptune | Lighter, full | 30 to 170 km | 100 to 170 km | 0.8 to 1.6 MW/m² | about 0.2 GJ/m² |

What it says:
- **Saturn's huge scale height makes it the friendliest giant to aerocapture at:** a 100 km wide ballistic corridor for the Packet, flown at under 4 g.
- **The Packet's existing ablative tail ring** (30 kg/m², about 1.2 GJ/m²) does **one** tail-first capture at Uranus or Neptune, or one at the top edge of Saturn's corridor nearly dry. Proposed: a **heavy ablative tail ring** (100 kg/m² over the same 400 m², 40 t) for Saturn with margin and Jupiter at all (once the radiative term is in, Jupiter may need more).
- **Jupiter tail-first is a 15 km corridor at 4 g and 30+ MW/m².** Possible with the heavy ring, but a knife-edge: the guidance must be good and the upper air's day-to-day swings matter.
- **The Lighter can aerocapture at every giant**, even Jupiter (her lift widens the corridor and her shield is thick enough at these loads, convective only). She then sits in orbit. What she cannot do is go down and come back (3.4).
- **Is it worth it?** On caloric, a propulsive capture at Jupiter (about 1 to 2 km/s into a long orbit) costs the Packet well under a tonne of propellant. As in `docs/atmospheres.md` Q3, aerocapture at giants is craft and spectacle, not economy.
- **Aerobraking** (many passes) is gentler: from a captured orbit, passes high in the thermosphere at under a few hundred kW/m² (Saturn about 830 to 930 km up, Jupiter about 350 to 390 km) lower the apoapsis over days. The same planner as `docs/atmospheres.md` stage B.

### 3.3 Diving in: depth, pressure, heat and what "crash" means

**Falling in from orbit** (deorbited from the air top to a low point below 1 bar):

| Giant | Vehicle | Peak heat | Peak g | Speed (relative to the air) on reaching 1 bar |
|---|---|---|---|---|
| Jupiter | Lighter, lift up | 1.5 MW/m² | 6.2 | 340 m/s |
| Jupiter | Packet tail-first, dry | 13 MW/m² | 31 (breaks her) | 1,480 m/s |
| Jupiter | Packet belly-first, lift up | 3.1 MW/m² | 4.4 | 630 m/s |
| Saturn | Lighter | 0.23 MW/m² | 1.9 | 190 m/s |
| Saturn | Packet belly-first, dry | 0.5 MW/m² | 1.5 | 350 m/s |
| Saturn | Packet tail-first, dry | 1.4 MW/m² | 7.0 | 650 m/s |
| Uranus | Lighter | 0.23 MW/m² | 2.6 | 125 m/s |
| Uranus | Packet belly-first, dry | 0.55 MW/m² | 1.8 | 230 m/s |
| Neptune | Lighter | 0.30 MW/m² | 3.4 | 140 m/s |
| Neptune | Packet belly-first, dry | 0.72 MW/m² | 2.3 | 260 m/s |

**Terminal speed** below the clouds, √(2 β g / ρ): the Packet tail-first full falls at about 1.65 km/s at Jupiter's 1 bar and 730 m/s at 10 bar; broadside and dry about 510 and 220 m/s; the light Lighter 400 and 180 m/s. At Saturn, Uranus and Neptune: roughly 1,000 / 600 / 670 m/s tail-first and 150 to 240 m/s for the Lighter at 1 bar, halving by 10 bar. So once slowed, she sinks fast; nothing stops her but her drive.

**What kills her down there, in the order it comes:**
1. **The crush.** A crewed hull is a pressure vessel built for 1 bar inside and vacuum outside. External pressure is the weak way to load it (thin shells buckle). Proposed rating: **3 bar outside** for the Packet, the Lighter and the Pinnace (2 bar net inward), damage growing from the rating to 1.5 times it, and collapse beyond. That puts her **crush depth at about −31 km at Jupiter, −69 at Saturn, −35 at Uranus and −27 at Neptune** (all near or under the second cloud deck). Each class gets a `crushBar`; a purpose-built deep craft (thick-walled, or kept at ambient pressure with a heliox-breathing crew, as saturation divers live at 30 bar) could take 10 to 100 bar later.
2. **Heat.** Well below the crush depths for our ships: the hull's 800 K limit is about 200 bar down at Jupiter. It matters for a deep craft, and for long soaks (the air conducts heat in; a hull at ambient pressure and 400 K needs cooling power).
3. **Sinking.** If her drive cannot hold her up (local gravity above her thrust), she sinks at terminal speed to the crush depth. The HUD must say so the moment she is committed: "Drive 1.00 g, gravity here 2.35 g: she cannot climb out". This is the "point of no return" of a giant.

**Definition of crash for giants:** there is no ground contact. The ship is lost when (a) the outside pressure exceeds her collapse pressure ("crushed at 4.4 bar in the air of Jupiter"), (b) a face or the cabin passes its temperature limit ("cooked at ..."), or (c) the existing burn-up or break-up rules fire on the way in. A ship that is sinking but not yet crushed is alive, and can still be saved if the player has thrust to spare (for example by dumping cargo to lift the thrust-to-weight ratio). The `ship.ts` rule that makes the 1-bar level a floor is replaced by these rules; `landability` says "no surface: the air thickens into hot fluid", and every landing autopilot refuses giants.

### 3.4 Climbing out

The cost of reaching a low orbit from 1 bar at the equator, eastward (taking the air's own speed for free), climbing first to above the dense air (about 250 km at Jupiter, 400 at Saturn, 250 at Uranus, 220 at Neptune), then accelerating sideways while holding height. Crude (no drag on the way up, a simple pitch programme); good to perhaps 10%.

| Giant | Orbit speed there minus the air's | Packet at 1 g (9.81 m/s²) | At 1.5 g (14.7) | At 2.2 g (21.7: the Packet dry at full 39 MN) | At 3 g | At 4 g |
|---|---|---|---|---|---|---|
| Jupiter | 42.5 − 12.3 = 30.2 km/s | **cannot lift off** (needs over 2.35 g) | cannot | cannot | **43.9 km/s, 24 min** | 38.3 km/s, 16 min |
| Saturn | 25.0 − 9.9 = 15.1 | **27.8 km/s, 47 min** (thrust only 1.08 times her weight: equator only) | 20.6 km/s, 23 min | 19.0 | 18.5 | 18.2 |
| Uranus | 15.0 − 2.6 = 12.4 | **22.9 km/s, 39 min** | 16.9 | 15.6 | 15.2 | 14.9 |
| Neptune | 16.6 − 2.7 = 13.9 | **cannot lift off** (needs 1.11 g) | 20.8 km/s, 24 min | 17.9 | 17.1 | 16.7 |

What that means for each ship:
- **Packet (torch, 10,000 km/s exhaust):** propellant is no object (28 km/s is 0.3% of her mass: about 11 t, with about 0.2 t of caloric, under 100 cr). Thrust is everything. Held at 1 g as today, she can climb out of **Uranus** (anywhere) and **Saturn** (near the equator only: at its poles Saturn pulls 1.24 g), each a 40 to 50 minute climb on a margin of 6 to 12%. With the 1 g hold lifted (full 39 MN as she lightens: 2.2 g dry and empty), **Neptune** too. **Jupiter never:** even dry and empty she has 2.2 g against 2.35 g. Brutal: any loss of thrust in the first half hour and she sinks. And her hovering drive puts out about 180 TW (40 kt of TNT a second) into the hydrogen around her.
- **Lighter (10 km/s hydrogen):** thrust 1.5 g full: she could hover at Saturn, Uranus and Neptune, but the climb needs 17 to 21 km/s and she carries 9.8 laden (11.3 empty): a mass ratio of 5 to 8 against her 3.1. **She cannot climb out of any giant.** In torch mode (`LIGHTER_DRIVES.torch`, same thrust) she could leave Saturn, Uranus and Neptune, not Jupiter.
- **Pinnace:** no shield, 4.5 km/s: neither in nor out.
- **Jupiter needs a new craft:** at least 3 g of thrust on a torch-class drive (or a reaction drive near 50 km/s with a mass ratio of about 2.5). No ship in the game today can leave Jupiter's air once in it.

### 3.5 Radiation as a hazard rule

Dose rate D at a point, Sv per day, from a table per giant against the magnetic L-shell (distance where her field line crosses the magnetic equator, in planet radii) and magnetic latitude (rates fall steeply off the equator), times her shielding:
- **Field:** a tilted, offset dipole per giant (2.4), turning with the planet, so the belts wobble past a moon or a ship once per rotation (Jupiter's tilt of 10° makes Io's dose pulse every 5 hours).
- **Shielding factor:** her quarters behind the hull and decks about 0.1 (CHECK); a **storm shelter** behind the propellant tanks (the Packet's reaction mass is "mostly water", an excellent shield) about 0.02 while the tanks are over half full. The Lighter's and Pinnace's cabins about 0.3.
- **Crew dose** accumulates (Sv), exactly under any warp (integrated along her rails by quadrature, like the per-pass drag impulses). **Electronics dose** (krad) accumulates the same way.

| Where (Packet, quarters / shelter) | Crew dose a day | A lethal dose (4.5 Sv) after |
|---|---|---|
| Inside 3 R_J | hundreds / tens of Sv | minutes / an hour |
| Io's orbit | 3.6 / 0.7 Sv | **30 hours / 6 days** |
| Europa's orbit | 0.5 / 0.1 Sv | 9 days / 6 weeks |
| Ganymede's orbit | 8 / 1.6 mSv | years (but 1 Sv, a career's limit, in 4 months / 2 years) |
| Callisto's orbit, Saturn anywhere outside the rings, Uranus, Neptune | negligible to a few mSv | never in practice |

Proposed consequences (strictness is a question for the owner): HUD warnings by rate; at 1 Sv accumulated, the crew is sick (hand control slowed and noisy, as for g blackouts); at 4.5 Sv, crew deaths (the ship is lost, or crew replaced at great cost); passengers' fares lost above 0.1 Sv. Electronics past their dose: autopilot and instrument faults until repaired at a yard. Dose decays only with time ashore (crew rotation); repairs reset electronics.

---

## 4. Gameplay, each idea grounded

### 4.1 Atmospheric scooping

**The physics.** A ship in a low orbit inside the thin upper air sweeps up gas at a mass rate ṁ = ρ v A (intake area A, air-relative speed v). Bringing each kilogram to rest relative to her costs momentum v (her drive must make it up) and dumps energy ½ v² as heat in the intake. Two consequences:
- **Momentum is cheap for a torch.** The make-up thrust ṁ v costs ṁ v / v_e of propellant: with a 10,000 km/s exhaust, 0.15% of what is scooped at Saturn (15 km/s). Scooping works *because* caloric drives are so fast; with a chemical rocket it would be a loss.
- **Heat is the limit.** The heat to reject is ½ v² per kg: at prograde equatorial skim speeds, **Jupiter 0.45 GJ/kg (30 km/s), Saturn 0.11 (15 km/s), Uranus 0.076 (12.3 km/s), Neptune 0.095 (13.8 km/s)**. Liquefying the hydrogen adds about 40 MJ/kg of refrigeration work. So the yield is set by the radiators: **ṁ = P_reject / (½ v² + 40 MJ/kg)**.

**A scoop as a fitted item** (like the mining gear and the grapple): an intake of about 300 m² at the nose (it takes the grapple's place), compressor and liquefier, and its own radiators. Proposal: **50 MW of heat rejection** (about 4,000 m² of radiator at 600 K; the scoop's intake face itself takes about 170 kW/m², tile territory), about 80 t, priced beside the mining gear. Yields with it:

| Giant | Skim height (intake at 170 kW/m²) | Air density there | Gas scooped | ³He in it |
|---|---|---|---|---|
| Jupiter | about 390 km | 1.3e-8 kg/m³ | 0.10 kg/s, **9 t a day** | about 0.25 kg a day |
| Saturn | about 930 km | 1.0e-7 | 0.33 kg/s, **29 t a day** | about 0.8 kg a day |
| Uranus | about 600 km | 1.8e-7 | 0.43 kg/s, **37 t a day** | about 1.1 kg a day |
| Neptune | about 450 km | 1.3e-7 | 0.37 kg/s, **32 t a day** | about 0.9 kg a day |

- **Holding the orbit:** drag at these heights is about 1e-3 m/s² on the Packet (about 100 m/s a day), which her drive makes up at negligible cost. Proposal: a "skim" mode (like "dig") that holds a circular orbit at a chosen height by continuous low thrust, on analytic rails (no air integration needed while held), so it runs at any warp and the yield is exact.
- **Helium-3:** Jupiter's gas is 23% helium by mass with ³He/⁴He = 1.66e-4 by number: **about 29 g of ³He per tonne** of gas (Uranus and Neptune a little more). Above the homopause helium thins faster than hydrogen, so skimming high yields less helium: the scoop's composition comes from the height (diffusive separation above the homopause, CHECK the heights). That gives a real choice: higher is cooler and safer, lower is richer.
- **Why it is worth having:** the lore already says caloric is distilled from ³He. Hydrogen is the Lighter's and Pinnace's reaction mass (160 t and 37 t a fill), bought today at stations "cracked from ice". So giant-moon stations buy hydrogen, and caloric works (Port Tranquil, generated `gasgiant` stations) buy ³He. **Proposed goods:** *Liquid Hydrogen* (cryogenic, 1 t units, near water's price) and *Helium-3* (sold by the kilogram, priced so a day's scooping pays about like a day's trading: about 2,000 cr/kg). The scooped hydrogen can also top up the Packet's own reaction mass (it saves little money: the caloric is the cost).
- **Jupiter is the poor scoop** (hot intake, radiation outside the gap); Uranus and Neptune the best; Saturn the closest good one (and under its rings).

### 4.2 Floating stations

**Lift** (from `docs/atmospheres.md` "Later"): buoyancy (ρ_air − ρ_gas) g V. In hydrogen air only hot hydrogen lifts: at twice the ambient temperature the lift is half the air's density.

| Where | Air density there | Lift per m³ | A 1 km sphere lifts | Heating to keep it up |
|---|---|---|---|---|
| Jupiter, 1 bar | 0.16 kg/m³ | 0.08 kg | 42,000 t (at 2.35 g) | about 0.5 GW insulated, 5 GW bare |
| Saturn, 1 bar | 0.19 | 0.09 | 49,000 t | similar |
| Uranus, 1 bar | 0.42 | 0.21 | 110,000 t | similar |
| Neptune, 1 bar | 0.43 | 0.22 | 114,000 t | similar |
| **Venus, 50 to 55 km** | 1.0 to 1.5 (CO₂) | about 0.5 with plain breathable air inside | **260,000 t** | none: breathable air is itself a lifting gas in CO₂ |

- **Venus is the better case.** 0.5 to 1 bar and 300 to 350 K at 50 to 55 km (shirtsleeve pressure and temperature), sulphuric-acid cloud around it, super-rotating winds of about 100 m/s that carry a station round the planet in about 4 days, gravity 0.9 g. **The Lighter can reach it and leave it:** entry from low orbit about 365 kW/m² on her ablator; the climb from 55 km to orbit about 7.5 to 8 km/s against her 9.8 laden, at 1.7 times her weight. Venus can be built with the Lighter as she is.
- **Giants:** a station floats at about 1 to 2 bar (cold, 134 to 165 K at Saturn and Jupiter, but within the Packet's 3 bar rating), drifting with the zonal wind at its latitude. Deeper levels are warm (room temperature near 5 to 6 bar at Jupiter, 10 at Saturn) but out of reach of any 3-bar hull. **Who can visit:** at Saturn (equatorial stations) and Uranus, the Packet (3.4) and a torch-mode Lighter; at Neptune, the Packet with her 1 g hold lifted, or the torch Lighter; **at Jupiter, nobody yet** (it needs a 3 g torch craft).
- **Docking in air:** a station rides the wind, not Kepler rails: its position is body-fixed latitude and longitude drifting at the wind's speed, at a fixed pressure level. A ship berths on a **deck on outrigger booms beside the gondola**, clear of the envelope, setting down from above on her drive like a landing on a moving pad (reusing the surface landing code with a moving frame). The torch plume is the problem: the Packet hovering at Saturn puts about 180 TW into the air under her. Proposal: stations are served by reaction-mode craft at Venus, and torch craft keep a keep-out distance and approach from below and beside (see the questions).
- **What they trade:** giant stations sell hydrogen and ³He (they run scoops on drop lines or skim tenders), ammonia, methane (ice giants), deuterium (D/H about 2e-5); they buy food, machinery, caloric, medicines; they are caloric works sites (gas giant environment: caloric already 0.9 in `trade.ts`). Venus stations sell nitrogen (Venus's air holds about four times Earth's nitrogen: breathable air for habitats everywhere), carbon and oxygen cracked from CO₂, sulphur and sulphuric acid; they buy water (Venus is bone dry), food and machinery.

### 4.3 Deep probes as easter eggs

- **A drop probe** (a consumable fitted item, a few tonnes): released on a dive trajectory, it sends temperature, pressure, winds and composition until it is crushed (around 20 to 100 bar, depending on its build), which the player sells as *Specimens & Cores* data or turns in for a contract. Real physics end to end: the entry (a probe of its mass and shield; 3.1), the parachute descent, the crush.
- **Historic probe sites, as data only:** points in each giant's interior frame with a short factual note, findable by flying low over them, never labelled from afar. Nothing remains at them (the probes melted and vaporised deep down); the egg is the place and the record, e.g. "Probe entry, 7 December 1995, 6.5° N: descended 58 minutes to 22 bar". Candidates: the 1995 Jupiter probe's entry; the end of the Jupiter orbiter (2003); the end of the Saturn orbiter (2017, about 9° N); the 1994 comet impact latitudes on Jupiter (about 44° S). The game's Jupiter profile is itself built from that first probe's measurements, which is worth saying in the note.
- **An invented egg in a generated giant:** a long-forgotten survey aerostat (hot-hydrogen balloon, caloric-heated) still drifting at 1 bar, its beacon faint, dockable on its deck, with a log. Real physics keeps it up (4.2); its drift is the local wind.

### 4.4 Visuals

- **Cloud decks seen from inside:** layered, procedurally detailed slabs at their pressure levels (ammonia white above, NH₄SH tan and brown below, the water deck dark and deep at Jupiter; methane decks for the ice giants), lit by a Sun 27 to 900 times dimmer than at Earth (the exposure control already copes). The photographic maps (27 km a pixel at Jupiter) cannot carry the close view: it needs a detail shader like `grounddetail.ts`, keyed to the same band pattern so far and near agree.
- **Sky colours:** Rayleigh scattering in hydrogen: a blue sky above Jupiter's and Saturn's clouds (paler and yellower under Saturn's haze), fading to black overhead in the thin upper air; blue-green at Uranus and Neptune where methane eats the red; brown dusk below the decks.
- **Lightning:** flashes in Jupiter's water clouds (and shallower ones near 1 to 2 bar), seen lighting the decks from below; Saturn's lightning in its great storms. Aurorae at the poles of all four; Io's auroral spot.
- **Rings from inside Saturn's air:** the rings arch across the sky from horizon to horizon (higher latitudes see them stand up as a bow), lit or seen from their unlit face by season, with **the rings' shadow as a dark band across the clouds** in the winter hemisphere (`rings.ts ringShadow` already does the geometry) and planetshine.
- **Entry glow in hydrogen:** the shock layer at giant speeds is the brightest of any entry; colour from hydrogen emission (pink-white), feeding the bloom. Stage E of the atmospheres plan does the shader; this adds the gas.
- **Limb hazes** for the giants in `fx.ts AIR` (derived from each air record, as that plan proposes).

### 4.5 Moons and rings interplay

- **Io's plasma torus:** a faint red ring at Io's orbit, a yellow sodium cloud trailing Io, the auroral spot at the foot of Io's field line; the torus's ions add to the radiation dose near Io (in the 3.5 table).
- **Saturn's rings shadowing the clouds:** the seasonal shadow band, and the cooler, bluer northern hemisphere seen in winter (a real, observed effect). "Ring rain" (charged ice grains falling along field lines into the mid-latitudes) is a faint haze to add later.
- **Moons in the sky:** from inside Jupiter's air, Io looks a little larger than the Moon does from Earth; the Galilean moons' shadows cross the clouds (and the Packet's own scoop orbit passes beneath them).
- **Enceladus's plumes and the E ring** above Saturn; **Triton**, retrograde, over Neptune.

---

## 5. How it fits the code: stages

Each stage is playable on its own once the stages before it are built. Sizes are rough lines of code including tests.

### G0: the giants' data and deep air (about 500 lines)

- **New `src/sim/giants.ts`:** a record per giant (Sol's from 2, generated ones from seed and kind): radii, flattening, spin, composition, helium mass fraction and ³He ratio, homopause, cloud decks (pressure, temperature, colour), zonal wind profile against latitude, magnetic dipole (moment, tilt, offset), belt dose table. Pure data and lookups.
- **`src/sim/sol.ts`:** Jupiter, Uranus and Neptune get their 1-bar equatorial radius and `polar`, as Saturn has (moons' orbits are unchanged; saves keep working).
- **`src/sim/aero.ts`:** deep profiles: extend the giant tables to about 1 kbar on the adiabat (Jupiter anchored on the 1995 probe's profile, 22 bar ≈ 425 K; the others on the Voyager occultations); `crushHeight(def, bar)`; a `deep` flag on giant airs.
- **`src/sim/worldground.ts`:** `airClassOf` returns a new `'deep'` class for giants (today `'none'`), and `landability` gains `ground: 'none'` with the reason "no surface: the air thickens into hot fluid"; generated giants alike.
- **Tests:** fact-sheet figures within 2%; hydrostatic consistency of the extended tables; Jupiter's table through the probe's points within 5%; generated giants deterministic per seed; the flattening rule reproduces Jupiter and Saturn within 15%.

### G1: diving, the crush and climbing out (about 800 lines)

- **`src/sim/ship.ts airAdvance`:** below 1 bar the flight goes on; the "below the radius = crashed" rule is replaced, for deep airs, by the crush, cooking and break-up rules (3.3); per-class `crushBar` and deep temperature limit in `shipclass.ts`; wreck texts.
- **Can she climb?** A pure function in `aero.ts` or `airflight.ts`: local effective gravity against her available thrust; the HUD's point-of-no-return warning.
- **`src/sim/surfacepilot.ts` or a new `giantpilot.ts`:** an "ascent to orbit" autopilot from inside a giant's air (vertical climb out of the dense air, then the horizontal burn eastward), refused with the reason where she cannot.
- **`src/main.ts` HUD:** outside pressure (bar) and temperature, height relative to 1 bar, the deck she is in, terminal speed, "can climb: needs X g, has Y g"; `space.giant` debug hooks (`dive(id, bar)`, `climb()`, `state()`).
- **Tests:** the Packet held at Jupiter's 1 bar is flagged unable to climb; at Uranus she climbs to orbit on 21 to 25 km/s; a sinking Packet is crushed at 3 bar (within 1 km of `crushHeight`); the same dive at warp x1 and x100 identical on the step grid.

### G2: entry at giant speeds (about 500 lines; needs atmospheres stages B and C)

- **`src/sim/aero.ts`:** a radiative heating term for hydrogen and helium shock layers, calibrated so a probe of the 1995 probe's figures loses about its measured shield mass; heavy ablative tail ring in `HEAT_SHIELDS`.
- **Autopilot:** aerocapture and aerobraking arrivals at giants (the atmospheres plan's planners), with routing to the equator for the air's help and away from the inner belts at Jupiter.
- **Tests:** the corridor table (3.2) reproduced within 10% (convective part); the probe check: peak load within 25% of 228 g and shield loss within 30% of 80 kg; the Lighter's Jupiter aerocapture survives on her own shield.

### G3: radiation and magnetospheres (about 600 lines)

- **New `src/sim/radiation.ts`:** tilted offset dipoles turning with each planet, L-shell and magnetic latitude, dose-rate tables (2.4), shielding by her quarters and shelter (tank fill), crew and electronics dose integrated exactly along rails at any warp; consequences per the owner's choice; save version bump.
- **HUD and planner:** dose rate and accumulated dose; the plan panel warns when a planned orbit crosses the inner belts ("Crosses Jupiter's inner belt: 40 Sv in quarters").
- **Tests:** rates at Io, Europa, Ganymede and Callisto within 20% of the table; dose identical at x1 and x100,000; shelter factor applied by tank fill; the 5-hour pulse at Io from the tilt.

### G4: scooping (about 800 lines; needs G1 for the air, `mining.ts` patterns)

- **New `src/sim/scoop.ts`:** the scoop as a fitted item (record like `MINING_GEAR`; excludes the grapple at the nose), yields from 4.1, composition by height, the skim-hold mode on analytic rails, drag make-up.
- **`src/sim/trade.ts`:** goods *Liquid Hydrogen* and *Helium-3*; who buys them (giant-moon stations, caloric works, landers' fuel at bases); `ui/` a scoop panel beside the mining one; `space.scoop` hooks.
- **Tests:** yields within 5% of the formula for each giant; exact under warp; the intake face held under its heating limit at the chosen height; prices give about a trading day's income per scooping day.

### G5: floating stations (about 1,500 lines plus models; Venus needs the Lighter's entry, atmospheres stage D)

- **New `src/sim/aerostat.ts`:** buoyancy, the pressure level it floats at, drift with the zonal wind (body-fixed latitude, longitude advancing); a station `design: 'aerostat'` in `sol.ts` and `starsystem.ts`; its deck as a moving landing pad for the surface code; markets (4.2).
- **Order:** **Venus first** (the Lighter reaches it today's way), then Saturn and Uranus (the Packet and torch craft), then Neptune; Jupiter with the new strong craft.
- **Render:** envelope, gondola, outrigger decks, radiators; a concept render first (`tools/concept.mjs`), then the model in code.
- **Tests:** a station holds its pressure level within 1%; drift matches the wind; a Lighter lands on a Venus station's deck and climbs back to orbit within her propellant; the Packet does the same at Saturn's equator.

#### G5 Venus: built (2026-12-13)

**Leeway Float** (`sol.ts SOL_FLOATS`; leeway is the drift a vessel makes before the wind, a float a landing stage boats come alongside). Owner's shape (2026-12-13): "longer tethers with vertical landing on a deck and multiple balloons", then "much longer lines with platforms on multiple levels the same width. Needs to be enormous", and the decks spaced for an autopilot landing with any lander.

- **Physics, generic** (`src/sim/aerostat.ts`; nothing Venus-specific in code): buoyancy (rho_air - rho_gas) g V; the lifting gas chosen from the air (breathable air in air heavier than it, hot hydrogen at 2x ambient in hydrogen air, hydrogen otherwise); the level by bisection on lift density = m / V; an exactly damped bob (zeta 0.4) restoring it; a zonal wind table as air data (`Air.wind`, `aero.ts VENUS_WIND`: Pioneer Venus / VIRA, Vega balloons, cloud tracking), also felt by every ship flying in Venus's air (`airflight.ts airRel`). Fixed latitude, longitude advancing with the wind: the station stands still in a **deck frame** turning at Venus's rate plus u / r (`deckBody`, a view of Venus), so the surface code, entry guidance and landed state work on the decks unchanged.
- **Figures:** 16 envelopes of breathable air, 500 m across, on a ring 2.7 km across (1.05 km³); 300,000 t; lift 2,610 MN; level 55.45 km, 0.49 bar, 299 K; margin to 1 bar 232,000 t (77 %); **one envelope lost: she settles at 54.93 km with 199,000 t still in hand**; bob 190 s; wind 72 m/s at the level, round Venus in 6.1 days. Five decks, all 340 m across, the top one 1 km below the envelopes, 146 m apart: 54.45 km 0.57 bar 307 K; 54.30 km 0.58 bar 309 K; 54.16 km 0.60 bar 310 K; 54.01 km 0.61 bar 312 K; 53.86 km 0.62 bar 313 K. Lines: eight vertical lines round the decks' rims, bridled up to the truss ring.
- **Sized from the landers** (`stackFit`; main.ts passes every class with `airRating: 'thick'` on a reaction drive; today the Lighter, 43.5 m tall legs down, 23 m across her feet): clear height between decks = the larger of 3 x the tallest (headroom, data) and hover height 30 m + her height + 10 m vertical error + 5 m sway + 20 m clear over her top, rounded up to 10 m: **140 m clear** (fits a lander up to 75 m tall with every margin). Spots: radius the larger of 0.75 x the widest and half her width + 2 x 10 m lateral error: **35 m**, four per deck 65 m from the middle. Opening between two lines, less their 30 m keep-out: at least 3 x the widest: **70 m** (fits up to 30 m across). A larger class added to `SHIP_CLASSES` makes the stack grow; one too big for a given stack is refused with the reason (`deckRefusal`).
- **Side approach** (`Aim.side`, `SurfacePilot` hover paths, `surface.ts guideHoverTo`): entry as to the ground; the airbrake ends 150 m over the top deck at a point beside the stack, 250 m beyond the rim on the spot's own line (between two lines); she comes down there to hover with her feet 30 m over her deck, slides in under the deck above, and comes straight down. Lift-off is the same backwards, then straight up beside the stack and through the open middle of the ring to 100 m over the envelopes' keep-out before she pitches over. Keep-out volumes: 100 m round each envelope, 30 m round each line, the decks solid; her plume is kept off the envelopes (a line 1 km long from her drive). Tests fly it on every deck at frames of 1, 8 and 60 s and check her middle, her top and her plume against them all the way.
- **Landing figures** (Lighter laden, from a 203 km parking orbit): peak 3.3 g, peak heating 1,820 kW/m² on the base (CO₂ radiative heating at 6.7 km/s, 90 km up: far more than 3.1's 365 kW/m² convective estimate; she loses about 1.2 kg/m² of her 69.6 of ablator), touchdown 0.8 m/s down, under 0.1 across, within half a metre of the spot; 1.35-1.93 km/s used (the hovering beside and under the decks costs about 0.5-1 km/s of it).
- **Climb:** 9.55-9.60 km/s laden (about 0.2 km/s left of 9.8), 9.44 km/s empty (1.9 left of 11.3): the slide out costs about 0.45 km/s, the rest is 3.4's thick-air climb from 54 km. The refusal before lift-off adds the slide out to the usual thick-air estimate. Not 7.5-8 km/s as 4.2 guessed: the heat-limited climb through thick air costs about 1.25 v_c, as at Earth.
- **Who may come:** landers built for thick air on a reaction drive. Ships not built for thick air: "Take a lander (the Lighter)". **Torch craft are refused** by the autopilot ("a torch drive's plume would burn the station's air and envelope"); a torch drive brought down on a deck by hand is lost. Hand flying works on any deck (the ground under her is the deck below her, `deckGround` given her height).
- **Market** (`trade.ts SOL_TABLE.leeway`, shared by all decks): sells structural stock and specimens; buys water (very dear: Venus is dry), food, machinery and medicines; water for landers costs about 27 % more than at High Dock. `b` works on any deck.
- **Model** (`render/aerostat.ts`): placeholder, not browser-checked: one instanced sphere for the envelopes, one instanced disc for the decks, one set of line segments for the lines and truss ring, a box gondola.
- **Hooks:** `space.aerostat.info()`, `land(level = 1)`, `goto()`; `space.air.land('leeway')` (top deck) or `'leeway:3'`.
- **Gaps:** no collision with the envelopes, lines or deck undersides for a hand-flown ship (only the autopilots keep out); no sway (the bridled stack is held rigid; a single pendulum of the whole hang would swing at 85 s); the level is held trimmed, not bobbed by landers or cargo; one floating station per world; no gas good (Water & Volatiles stands in for air too); NPCs do not visit; the climb leaves a laden Lighter little in hand; the placeholder model and the deck pads' marks need a browser look; a concept render first for the real model.

### G6: visuals (about 1,000 lines; agents cannot see renders, so budget browser passes)

- Giant limb hazes; the sky from inside; cloud decks with close detail; lightning; aurorae; the ring arch and shadow from inside Saturn's air; Io's torus and sodium cloud; hydrogen entry glow. Parts can start as soon as G1 lets a ship sit inside the clouds.

### G7: probes and eggs (about 300 lines)

- The drop probe item; historic probe sites as data markers; the derelict aerostat in a generated giant.

**Order and why:** G0 makes every later number right. G1 is the first thing a player can do (dive, be crushed, or climb out of Uranus). G2 makes arriving at giants an event. G3 is independent and can go any time after G0 (and should come before stations or scoops near Jupiter). G4 gives giants a living. G5 needs G1 and G4's goods, and Venus needs the Lighter's entry. G6 and G7 follow.

---

## 6. Open questions for the owner (details only)

1. **Scooping yield and goods.** A 50 MW scoop gives about 9 t a day at Jupiter and about 30 to 37 t a day at Saturn, Uranus and Neptune, with about 1 kg of helium-3. Bigger radiators, bigger yield. Is that rate right, and should the scoop separate helium-3 itself or sell crude gas to stations that do?
2. **Helium-3 as a good:** priced so a day of scooping pays like a day of trading (about 2,000 cr/kg), and tied to caloric (the lore already says caloric is distilled from it, so caloric works buy it)? And liquid hydrogen as a good for the landers' tanks?
3. **Radiation strictness:** (a) as physics says (crew can die and the ship is lost; Io's orbit kills in a day or two); (b) sickness, costs and lost fares but no deaths; (c) warnings only. And should electronics fail?
4. **Floating stations: Venus first or giants first?** Proposed Venus first: the Lighter can reach and leave it today, and it is the more habitable place. Giants then at Saturn and Uranus.
5. **The Packet in a giant:** she can dive into Saturn (equator only) and Uranus and climb out on her 1 g, slowly and with a thin margin. Allow it? Should the 1 g hold be liftable in an emergency (2.2 g dry, which opens Neptune)? Jupiter stays impossible for her.
6. **Jupiter needs a new craft** (3 g or more on a torch, a shield for 47 km/s). Wanted, and its naval name (a *tender*?), or is Jupiter's air off-limits to people (probes only)?
7. **Torch plumes near stations in air:** the Packet hovering puts about 180 TW into the air. Keep torch ships at a distance from aerostats (reaction-mode craft only on the decks), or ignore the plume as the game does on airless pads today?
8. **Crush rating:** 3 bar outside for today's ships, and a deep-rated craft (10 to 100 bar) later?
9. **Winds:** real zonal winds for the giants (needed for aerostat drift; they also shift entries and skims), or still air?
10. **Probe sites:** name the historic probes and dates in the notes (as data), or keep them anonymous ("a probe, 1995")?
