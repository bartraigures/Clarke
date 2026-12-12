# Atmospheric flight: drag, heating, aerobraking, aerocapture and landing in air: plan

Status 2026-12-12: **plan only, nothing built.** Everything below the "Owner's words" and "Owner's decisions" sections is a proposal by Claude, with numbers worked out in throwaway scripts (not committed). Settle the open questions with the owner before building.

## Owner's words (the only fixed requirements)

From the project guide:

- **Order of physics work:** airless bodies first, atmospheres later. Atmospheric flight "requires thought": drag, heating, lift.
- **Atmospheric flight and landing, then gas-giant floating stations.**
- **Aerobraking** (2026-12-12): "dip through an atmosphere to shed speed instead of burning fuel".
- The general rules apply: real physics everywhere (caloric fuel is the only fiction), open world (anything the autopilot does can be done by hand), naval class names, plausible hardware, shape follows physics (streamlining only on ships that land; the Packet lands tail-first and is streamlined).

## Owner's decisions (2026-12-12)

1. **Heat shields can be a fitted item,** bought and fitted at yards like the mining gear (`sim/mining.ts MINING_GEAR`) and the rock grapple (`sim/grapple.ts GRAPPLE`). Sized for the Packet's tail: mass, cost, what it protects against, how it wears or ablates. (Proposed in "Heat shields as fitted items" below.)
2. **A new ship type, the lander:** a small craft carried on other ships, or hired or taken from space stations in orbit, that goes down to a surface and back up.
   - Big ships like the Packet need not enter thick air at all. The lander does the entries.
   - There is already a lander model (`render/ships/lander.ts`).
   - It needs ship ownership (several ships, switching between them), which is being built next. Landers add carried ships to it: ships riding on a host and launched from it.

---

## What the code does today (the ground this plan stands on)

- **Flight** (`sim/ship.ts`): coasting is exact Kepler rails with patched conics; `findEvent` looks ahead for the next orbit end, SOI exit or entry, or `impact` (periapsis below the radius). Burns are integrated with RK4 (`thrustStep`, step `thrustDt` = 0.2% of the local orbital timescale, 0.5 to 60 s). Free flight (hand flying, landing) steps real forces at up to 0.05 s per step near ground; `warpLimit` in `main.ts` caps free flight at x100 and burns at x100,000. `predict` draws coasting legs as conics and burn legs as sampled paths (`Patch.path`).
- **Air already exists in one place:** `sim/spinhab.ts` flies the Packet inside Rama's spinning air with quadratic drag against moving air (`dragAccel`), a leapfrog step that keeps circling with the air stable, and the Packet's **drag areas: 250 m² end-on (Cd 0.8 on 314 m²) and 2,240 m² broadside (Cd 1.0 on 112 x 20 m)**, interpolated by sin² of the angle off the nose. That is subsonic; this plan adds hypersonic values.
- **Who has air** (`sim/worldground.ts`): `SOL_PHOTO` and `SOL_AIR` mark Venus, Earth and Titan `thick`; Mars, Pluto and Triton `thin`. Generated worlds get `thick` if painted temperate or ocean, or if any non-airless type has escape speed over 7 km/s. `landability` refuses thick air ("entry and drag not modelled yet") and lets thin air through, ignored. So **Mars is landed on today as if airless** (Fairlead Strand), and `surfacepilot.ts autopilotRefusal` refuses Venus, Earth and Titan.
- **The surface code was written to take air later:** the notes at the bottom of `sim/surface.ts` list the only places that assume vacuum: `guideDescent`/`guideAscent` (no drag), the touchdown rules (no wind), and `surfaceReadout`'s time to impact (no drag).
- **The Packet** (`render/ships/packet.ts`, `sim/grapple.ts`, `sim/trade.ts`): 112 m long, an eight-sided hull about 23 m wide and 17 m deep, blunt nose set low, drive bell at the tail (her belly gear rests on the bell's rim, 9 m out from the axis, so **the bell fills most of the tail**), a **charcoal belly** and white thermal paint, two radiator panels folding out in a V over the stern. Dry mass 1,800 t, propellant 2,200 t, full mass 4,000 t; **drive thrust 39 MN, held at 1 g** (`Ship.accel` = 9.81 m/s², constant as she lightens); exhaust speed 10,000 km/s; thrusters 1 MN (0.25 m/s²).
- **The lander model** (`render/ships/lander.ts`): a four-legged surface shuttle, 28.4 m tall, a white crew and cargo module 8.8 m across on a foil-wrapped descent stage with four spherical tanks and four engine bells; docking port at its crown; feet on a 21 m circle. It is set dressing at bases today. It is an **airless-world** design (foil, exposed tanks and legs).
- **Rendering:** `render/fx.ts` has limb glows for four bodies only (`AIR`: Earth, Venus, Mars, Titan); `plume.ts` has the ray-marched drive exhaust; no plasma, no sky colour from inside air.
- **Two findings from the code that matter at once:**
  - `autopilot.ts parkingRadius` puts the parking orbit at 1.1 R + 100 km. At **Titan that is 357 km up, well inside its air** (about 7e-5 kg/m³: she would lose roughly 1 km/s a day). At **Pluto it is 219 km up**, inside its extended thin air (orbit decay in weeks, uncertain). Earth (737 km), Mars (439 km) and Venus (705 km) are clear. Stage A must lift parking orbits above each body's air.
  - **The Packet cannot hover on Earth.** Her drive is held at 1 g; Earth's surface gravity is 9.82 m/s² (9.78 net of the spin at the equator). Venus (8.87 m/s², 0.90 g) leaves a 10% margin. `landability` already refuses anything over 0.7 of her thrust. No amount of air changes this: drag can slow a falling ship but cannot hold it up at zero speed.

---

## 1. The physics model (proposals)

### 1.1 Atmospheres per body

Each air is a table of density against height, read by log-linear interpolation (exact, cheap, deterministic), plus temperature, mean molar mass and the ratio of specific heats for the speed of sound. Surface (or 1-bar) values are from the NASA planetary fact sheets; profiles are rounded from the named reference models and **must be replaced by the published tables when building** (typing in a few dozen numbers from a paper is not a download).

| Body | Surface or 1 bar: pressure, density, temperature | Scale height near the bottom | Composition (molar mass) | Profile source |
|---|---|---|---|---|
| Venus | 92 bar, 65 kg/m³, 737 K | 15.9 km | CO₂ 96.5%, N₂ 3.5% (43.4 g/mol) | Venus International Reference Atmosphere (VIRA). 1 bar at about 50 km. |
| Earth | 1.013 bar, 1.225 kg/m³, 288 K | 8.5 km | N₂ 78%, O₂ 21% (29.0) | US Standard Atmosphere 1976; above 120 km an exospheric model (density then depends on solar activity; take a mean). |
| Mars | about 6 mbar (varies with season and height), 0.015 to 0.020 kg/m³, 210 K | 11.1 km | CO₂ 95%, N₂ 2.8%, Ar 2% (43.3) | Mars-GRAM style mean profile; densities measured by orbiters while aerobraking (about 1e-7 kg/m³ at 100 km, 1e-8 at 120 km). |
| Titan | 1.47 bar, 5.3 kg/m³, 94 K | 20 km, about 45 km in the warm stratosphere | N₂ about 95%, CH₄ up to 5% (about 28) | Huygens probe atmospheric structure (HASI) profile and Titan engineering models: about 1 mbar at 200 km, 0.1 mbar at 300 km; air out past 1,000 km. |
| Jupiter | 1 bar level: 0.16 kg/m³, 165 K | 27 km | H₂ 90%, He 10% (2.22) | Fact sheet; cloud decks: ammonia about 0.7 bar, water about 5 bar. |
| Saturn | 1 bar: 0.19 kg/m³, 134 K | 59.5 km | H₂ 96%, He 3% (2.07) | Fact sheet. |
| Uranus | 1 bar: 0.42 kg/m³, 76 K | 27.7 km | H₂ 83%, He 15%, CH₄ 2% (2.64) | Fact sheet. |
| Neptune | 1 bar: 0.45 kg/m³, 72 K | 19.7 km | H₂ 80%, He 19%, CH₄ 1.5% (2.6) | Fact sheet. |
| Triton | 14 µbar (1.4 Pa), 1.2e-4 kg/m³, 38 K | about 14 km, rising aloft | N₂, trace CH₄ (28) | Flyby occultation results. |
| Pluto | about 11 µbar (1.1 Pa), 8.6e-5 kg/m³, 40 K at the ground | about 20 km low down, 50 to 60 km aloft (warm upper air near 100 K) | N₂, CH₄ and CO traces (28) | Flyby occultation results; haze to 200 km and beyond. |

Mean values only; Mars's dust seasons and Earth's solar cycle change the upper air by factors of several, which is exactly what makes real aerobraking hard (see the open questions).

**Speed of sound** a = √(γ R T / M): Earth 340 m/s, Mars 230 to 240, Titan about 195 at the ground, Venus 410 at the ground; giants about 1,100 (light hydrogen).

**Generated worlds** (`starsystem.ts`, painted by `planettex.ts`): extend the `SOL_AIR`/`SOL_PHOTO` fields into an air record per body, `{ class: 'none' | 'thin' | 'thick', p0, T0, M, gamma }`, made deterministically from the same seed (`seedOf(def.id)`) that paints it:
- the class as today (painted type, temperature, escape speed);
- surface pressure from a seeded roll per class: thin 0.1 to 20 mbar; thick 0.5 to 5 bar; a hot (over 600 K) thick desert or lava world 10 to 100 bar (a runaway greenhouse);
- composition from the type: temperate N₂/O₂ (29), ocean N₂/CO₂/H₂O (about 30), desert and lava CO₂ (44), ice N₂/CH₄ (28);
- T0 the painted temperature; g = μ/R²; scale height H = R T / (M g); ρ0 = p0 M / (R T);
- profile: a troposphere at that H to about 0.1 bar, then a cooler layer with a smaller H, then a warm upper layer with H twice the bottom one, shaped like Earth's and Titan's profiles, so the upper air of a big warm world reaches realistically far.

One `airOf(def)` then serves the sim, the landing rules and the renderer (so `fx.ts`'s limb-glow table is derived from the same record, coloured by composition, with its height from H / R).

### 1.2 Drag, lift and ballistic coefficient

Aerodynamic force on her: drag D = ½ ρ v² C_D A along minus the air-relative velocity, lift L = (L/D) D at right angles to it in the plane set by the bank angle. Air-relative velocity: her velocity minus the air's, the air co-rotating with the body (ω x r about its spin axis, from `surface.ts spinRate` and `bodyFrame`). The figure of merit is the **ballistic coefficient β = m / (C_D A)**, kg/m²: the higher it is, the deeper she must go before the air slows her.

**Hypersonic coefficients** (modified Newtonian flow, the standard first estimate; the subsonic ones stay as in `spinhab.ts`):
- **Tail-first:** a blunt flat-ish face, C_D about 1.5 on 314 m²: C_D A ≈ **470 m²**. L/D 0 when flown straight.
- **Broadside:** a cylinder in cross-flow, C_D about 1.2 on 112 x 20 m: C_D A ≈ **2,700 m²**. L/D 0.
- **In between, at angle of attack α off tail-first:** normal force ≈ 2,700 sin²α m² (cross-flow on the long hull) and axial force ≈ 470 cos²α m² (the tail face). Lift = N cos α − A sin α, drag = N sin α + A cos α. At α = 50° that gives C_D A ≈ 1,340 m² and L/D ≈ 0.65 before skin friction; **take L/D 0.5 for a belly-first lifting attitude** (keel to the wind, which is where her charcoal belly already is).

| Packet | Mass | β tail-first | β belly-first (α 50°, L/D 0.5) | β broadside |
|---|---|---|---|---|
| Full tanks | 4,000 t | **8,500 kg/m²** | 3,000 | 1,480 |
| Dry | 1,800 t | **3,800 kg/m²** | 1,340 | 670 |

For scale: blunt crew capsules and winged gliders sit at roughly 300 to 500 kg/m², and Mars landers at 60 to 150. **Tail-first, the Packet is 10 to 30 times denser than anything that has entered an atmosphere.** She falls through air almost as if it were not there, which is the root of most numbers below.

**Lift and bank:** lift is steered by rolling the lift vector about the velocity (bank angle σ); the vertical part is (L/D) cos σ. Up holds her high (less heat, longer flight, risk of skipping out); down drives her deeper. Bank reversals keep her in plane. This is how the aerocapture and entry guidance flies.

**Regimes, at the detail that matters:**
- Mach number from the speed of sound above. Hypersonic (M > 5): the Newtonian values. Supersonic (1.2 to 5): blend toward the subsonic values. Transonic: a C_D bump of 10 to 20%. Subsonic: `spinhab.ts`'s 250 and 2,240 m².
- Rarefied flow: the Packet is 112 m long, so she stays in continuum or near it down to very thin air (mean free path about 1 cm at 70 km on Mars). Free-molecular C_D (about 2.2) only matters for orbit decay high up; bridge between the two by Knudsen number.
- **Attitude and torques:** her drive end is heavy, so tail-first is naturally stable (centre of mass behind the centre of pressure as she flies). Holding any other attitude takes torque: her thrusters give about 1 MN at a 50 m lever, 50 MN·m, while aerodynamic torque at 10 kPa of dynamic pressure, 1,000 m² and a 10 m offset is 100 MN·m. Proposal: no full aerodynamic torque model at first; above a dynamic pressure where the thrusters cannot hold (about 2 to 5 kPa) she may only be held at a **trim attitude** (tail-first, or belly-first at a fixed α with a shift of ballast or a small flap), and bank about the velocity.

### 1.3 Heating

**Convective, at the stagnation point:** Sutton–Graves, q = k √(ρ / r_n) v³ (W/m², ρ kg/m³, r_n m, v m/s), with k for each gas:
- Earth air 1.7415e-4; Mars (CO₂/N₂) 1.9027e-4 (Sutton and Graves, 1971);
- Venus (CO₂/N₂) about 1.896e-4;
- Titan (N₂/CH₄): take the nitrogen value, about 1.74e-4 (to be checked);
- hydrogen and helium giants about 0.65e-4 (to be checked against the original table).

Effective nose radius r_n: **10 m** for her tail (the bell and the tail face) and for her flank (half her width); **12 m** for a 10 m lander shield (blunt shields have r_n about 1.2 times their diameter). A cylinder's stagnation line gets about 0.7 of a sphere's heating; ignored (conservative). In very thin air the free-molecular limit ½ ρ v³ caps the rate; take the smaller.

**Radiative, from the hot shock layer, at high speed:** the Tauber–Sutton correlation (1991), q_rad = C r_n^a ρ^b f(v): Earth C = 4.736e4, b = 1.22, a = 1.072e6 v^−1.88 ρ^−0.325 (capped at 1), f(v) a table from 9 km/s (1.5 W/cm²) through 11 km/s (151) to 16 km/s (2,040); Mars has its own constants from about 6 km/s. Nothing below 9 km/s at Earth, so **it only matters for lunar-return and interplanetary entries.** It grows with nose radius, so big bodies suffer: her 10 m face is far outside the radii the correlation was fitted on; treat its result as an upper bound (a big shock layer cools itself by radiating), but even divided by ten it rules those entries out.

**Heat load:** Q = ∫ q dt, J/m², per face.

**Thermal protection, as a lumped surface per face** (tail, belly, flanks, nose): areal heat capacity C (J/m²K), emissivity ε, temperature limit T_max. Each step: C dT/dt = q_in − ε σ (T⁴ − T_sky⁴). A short peak above the equilibrium limit can be soaked up; a long one cannot. The steady limit is the rate at which the surface radiates away what comes in at T_max:

| Surface | T_max | Steady rate limit (ε 0.85) | Notes |
|---|---|---|---|
| Bare hull (white thermal paint over a metal skin, about 12 kJ/m²K) | 800 K | **20 kW/m²** | What the Packet has today, everywhere. |
| Reusable ceramic tiles | 1,650 K | **360 kW/m²** | No wear in normal use; inspection and repair at yards. |
| High-temperature ceramic or carbon composite | 2,000 K | 770 kW/m² | Leading edges. |
| Ablator (charring, low density) | holds its surface at the char temperature | no practical rate limit here (tens of MW/m²) | Consumed: about 1 kg/m² per 40 MJ/m² absorbed (effective heat of ablation about 40 MJ/kg). |

**Damage, in the style of `collision.ts`** (hull 1 sound to 0 lost; collisions take (speed / WRECK)²):
- Above T_max a face loses hull at a rate ((T − T_max) / 200 K)² per minute: 200 K over the limit takes the whole hull in a minute; just over the limit, scorching.
- At hull 0 in air she breaks up: wrecked, "burnt up on entry over (place)".
- **What fails first:** things that stick out. Deployed radiators (folding panels over the stern) are torn off above a few hundred Pa of dynamic pressure and must be folded for any pass; deployed landing legs and the mining gear under the keel are lost above about 1 kPa or when their face overheats; the rock grapple at the nose is lost if the nose faces the flow. Each loss is a fitted item gone (bought again at a yard), not hull. Antennas and floodlights are scorched (cosmetic).
- **Retropropulsion:** while the main drive fires into the flow at more than a quarter throttle, its plume pushes the shock away and the tail face takes no convective heating (real supersonic retropropulsion behaves like this). Her flanks still heat. This keeps today's powered landings on Mars legal and gives the hand pilot a real trade.

### 1.4 Deceleration loads

Total aerodynamic acceleration (drag and lift) plus thrust, as felt along her axes:
- **Crew and passengers:** warnings at 3 g; above 5 g sustained for more than 30 s, or 8 g at any moment, the hand controls drop (crew blacked out; the autopilot carries on); above 12 g, injuries (passenger fares lost, crew hurt). Tail-first the load pushes toward the tail, the same way her own drive does, which suits a ship whose decks are laid out for thrust. (Which way is "down" inside her decks should be checked against the interior layout.)
- **Structure:** she is built to push 39 MN along her axis. Proposed limit loads: **4 g along the axis, 2.5 g across it** (a 112 m beam loaded along its length when broadside). Beyond the limit, hull damage ((g / g_limit) − 1)² per second; beyond twice the limit, structural failure.

### 1.5 Integration: leaving the rails in air

Rails stay exact wherever the air does not matter. Three bands per body, from its air record and her β:

1. **Above the air top** (where drag at circular speed is under 1e-9 m/s² for the lightest ship): pure rails, as today.
2. **Upper air, slow decay** (drag under about 1e-4 m/s², or less than 1 m/s per periapsis pass): rails, with **one drag impulse per periapsis pass**, computed by quadrature of drag along the conic through the pass and applied at periapsis. Exact enough, works at any warp, and gives real orbit decay (Titan's and Pluto's low orbits, a slowly dipping aerobraking orbit).
3. **Sensible air** (below that): she leaves the rails. `findEvent` gains an event **`air`** at the time her orbit falls through the band's top radius (the same `timeAtRadius` the `impact` event uses). From there `Ship.advance` integrates gravity + thrust + drag + lift with RK4, as burns are, until she climbs back out with positive radial speed (back on rails with the new elements, `setOrbitFromState`) or meets the ground (the existing `checkGround`/touchdown rules; a fast touchdown is a crash).

**Step size:** the smallest of 1 s, 0.05 H / |vertical speed| (resolve the scale height), 0.02 v / a_drag (drag must not change speed by more than 2% a step) and the existing ground-proximity cap. Drag is stiff at terminal velocity; reuse `spinhab.ts`'s guard that drag may not reverse the air-relative velocity within a step.

**Deterministic and warp-invariant:** today a step is clipped at the frame's end (`dtMax = tTarget − t`), so the sequence of steps depends on the frame rate and the warp. In air that would make the outcome of an entry depend on warp. Proposal: **steps on a fixed grid.** Step sizes come from a power-of-two ladder (1/32 s to 1 s); a step size may change only at a time that is a whole multiple of the larger size; a frame that ends between grid points is shown by Hermite interpolation of the committed states either side, without committing it. Then x1 and x1,000 fly bit-identical entries, and the test for that is trivial (fly an entry in one call, and in 10,000 calls; compare).

**Warp:** an aerobraking pass spends 3 to 6 minutes in the sensible air; an entry 5 to 20 minutes. At 0.25 s steps that is a few thousand RK4 steps: at x1,000 about 70 steps a frame, cheap. Proposal: in air, warp up to **x1,000 when the autopilot flies**, **x100 when flown by hand** (the pilot must be able to react), and automatic easing down to x10 when the HUD's limits are within 20% (as `warpLimit` already eases toward an armed burn). Between passes the rails warp runs as usual, easing down before the next `air` event.

**`predict` through air:** a new leg end `air`, and a leg kind like today's `burn` legs, with a sampled `path` drawn from the same integrator on the same grid. The attitude for the prediction is the scheduled one (the autopilot's bank programme, or "hold as now" for hand flight), so prediction and flight agree exactly when nothing is touched. After the leg, ordinary conic patches resume (or the leg ends at the ground, marked where she would come down and how fast). Cached per `ship.version`; a whole pass or entry is a few thousand steps, so recomputing it when the pilot changes attitude is affordable.

### 1.6 Rotation and winds

- The air co-rotates with the body (solid-body, about its spin axis). At Earth's equator that is 465 m/s: an eastward entry meets the air 465 m/s slower. On Venus the solid body barely turns (1.8 m/s at the equator) but the cloud-top air **super-rotates at about 100 m/s**; on Titan the stratosphere blows about 100 m/s. Those are winds.
- **Winds are optional** (see the questions): a zonal wind profile per body (speed against height and latitude) added to the co-rotation, smooth and deterministic. Gusts and weather are later.

---

## 2. Worked numbers for the Packet

From a planar RK4 integration of gravity, drag and lift through the tabulated airs above (step 0.1 s; vacuum periapsis = where the orbit would reach its low point with no air). Convective heating by Sutton–Graves at the stagnation point, r_n 10 m. Rounded.

### 2.1 Ballistic coefficient

See 1.2: **tail-first 8,500 kg/m² full, 3,800 dry; broadside 1,480 full, 670 dry; belly-first lifting (L/D 0.5) 3,000 full, 1,340 dry.**

### 2.2 Mars aerobraking

One pass, starting from an orbit with apoapsis 20,000 km:

| Attitude, mass | Vacuum periapsis | Δv per pass | Apoapsis drop | Peak heat rate | Peak g |
|---|---|---|---|---|---|
| Tail-first, full | 70 km | 2.8 m/s | 220 km | 24 kW/m² | 0.002 |
| Tail-first, full | 60 km | 9 m/s | 690 km | 43 kW/m² | 0.006 |
| Tail-first, full | 50 km | 27 m/s | 1,930 km | 72 kW/m² | 0.02 |
| Broadside, full | 80 km | 4.7 m/s | 360 km | 13 kW/m² | 0.004 |
| Broadside, full | 70 km | 16 m/s | 1,215 km | 24 kW/m² | 0.012 |
| Broadside, full | 60 km | 53 m/s | 3,545 km | 42 kW/m² | 0.04 |
| Broadside, dry | 70 km | 36 m/s | 2,560 km | 24 kW/m² | 0.03 |

(From an apoapsis of 2,000 km the same periapsis gives the same Δv but a much smaller apoapsis drop, about a tenth: apoapsis falls fastest while the orbit is long.)

**A whole campaign**, apoapsis 20,000 km down to under 500 km (about 1,000 m/s taken off in all):
- broadside, full tanks, periapsis held at 65 km: **30 passes over 6.3 days**, peak 32 kW/m², 0.02 g;
- tail-first, full tanks, periapsis 55 km: 56 passes over 11.5 days, peak 55 kW/m²;
- bare hull (20 kW/m² limit): broadside at about 75 km, roughly 110 passes, three weeks.

Notes:
- **She must go deep.** Light real orbiters aerobrake Mars at 100 to 130 km; her β puts her passes at **55 to 75 km**, where the air is 1,000 times denser. Heating there is 20 to 55 kW/m²: at or above the bare hull's limit, well inside what tiles take. **Aerobraking with a bare hull works only slowly (broadside, high, three weeks); with a fitted tail or keel shield it takes about a week.**
- Loads are trivial (hundredths of a g). Heat and the upper air's day-to-day changes (factors of 2 to 3 on Mars) are the hazards, which is why real campaigns trim the periapsis between passes. The autopilot should do the same.
- **Economics, an honest flag:** on caloric fuel, 1 km/s costs her about 0.4 t of propellant (about 8 kg of caloric). Aerobraking saves very little money. Its worth in this game is the craft of it, and missions where time matters less than tanks (a dredger or tug far from fuel, a pushed rock). See the questions.

### 2.3 Earth entry

Entry interface 120 km. From low orbit: 7.6 km/s relative to the air, path angle −1.5°. From lunar return: 11.0 km/s, −6.5°. Lifting cases fly lift-up throughout (no bank modulation).

| Case | Peak convective | Peak radiative | Heat load | Peak g | Outcome |
|---|---|---|---|---|---|
| LEO, tail-first, full | 2.3 MW/m² | 0 | 200 MJ/m² | 10.9 | **Hits the ground at 1.6 km/s.** |
| LEO, tail-first, dry | 1.5 MW/m² | 0 | 136 MJ/m² | 10.8 | Hits the ground at about 0.8 km/s. |
| LEO, broadside, dry | 560 kW/m² | 0 | 58 MJ/m² | 10.1 | Slows to 200 m/s by 10 km; 10 g broadside breaks her (2.5 g limit). |
| LEO, belly-first L/D 0.5, dry | 520 kW/m² | 0 | 150 MJ/m² | 2.0 | **Survivable with a keel shield**; subsonic at 12 km, 256 m/s at 10 km. |
| Lunar return, tail-first, dry | 3.6 MW/m² | about 41 MW/m² | 1.9 GJ/m² | 8.7 | Burns up. |
| Lunar return, belly-first, dry | 1.8 MW/m² | about 13 MW/m² | 650 MJ/m² | 3.8 | Skips out with lift up; even with banking, far beyond tiles. |

**Without a shield she survives no Earth entry at all** (every case is 25 to 100 times the bare hull's limit). Tail-first she cannot shed her speed at all: too dense. The only plausible Earth entry for the Packet is **from low orbit, belly-first, nearly dry, on a full keel shield**, and then she still cannot land (1 g drive in 1 g gravity). **Lunar-return speeds are out of reach for her shape**; the sensible thing, and nearly free on caloric fuel, is to burn down to low orbit first (or aerobrake in many shallow passes).

### 2.4 Mars aerocapture corridor

Arrival on a typical Earth–Mars transfer: hyperbolic excess 2.65 km/s, 5.6 km/s at 125 km. Target: captured with apoapsis at most 2,000 km (a small burn at apoapsis then raises the periapsis out of the air). Corridor = the range of vacuum periapsis heights for which some constant bank angle meets the target without coming within 5 km of the datum. Swept from −40 to +90 km:

| Vehicle | Corridor (vacuum periapsis) | Lowest point flown | Peak g | Peak heat |
|---|---|---|---|---|
| Packet, tail-first, full | **none**: even flown into the ground she sheds only about 0.6 km/s, and capture needs over 1 km/s | | | |
| Packet, broadside, full (L/D 0) | a knife-edge near 25 km (no lift to correct with) | about 20 km | 1.3 | 300 kW/m² |
| Packet, belly-first, full (L/D 0.5) | below −40 to +20 km (60 km or more wide) | **5 to 17 km** | 3.8 | 660 kW/m² |
| Packet, belly-first, dry | below −40 to +33 km | 12 to 28 km | 4.3 | 460 kW/m² |
| Lander, 80 t, L/D 0.3 | +3 to +44 km (41 km wide) | 24 to 38 km | 2.8 | 250 kW/m² |

- **Tail-first the Packet cannot aerocapture at Mars at all; broadside without lift there is only a knife-edge.** Lift is what makes a corridor.
- **Belly-first the corridor is wide but low.** She must fly hypersonically 5 to 30 km above the datum. Mars's highlands reach several km and Tharsis and Olympus Mons over 20 km, so the guidance must route the pass over the northern lowlands. Heating of 460 to 660 kW/m² is beyond tiles (360) and needs ablator or carbon composite on the keel.
- For comparison, **Titan** (excess 4 km/s, 4.6 km/s at entry) gives tail-first, full: a narrow corridor near 130 km vacuum periapsis, 380 kW/m², 1.1 g. Titan's deep, extended air makes it the friendliest aerocapture in the Solar System.

### 2.5 Entry and descent to the ground (Mars, Titan, Venus)

From a low orbit (Mars 3.5 km/s at 125 km; Titan 1.5 km/s at 1,000 km; Venus 7.3 km/s at 160 km):

| Body, vehicle | Peak heat | Peak g | Speed at 5 km up | At the ground |
|---|---|---|---|---|
| Mars, Packet tail-first, full | 170 kW/m² | 0.7 | 3.0 km/s | 2.9 km/s (the air barely touches her) |
| Mars, Packet belly-first, dry | 39 kW/m² | 0.6 | 1.2 km/s | about 1.0 km/s |
| Mars, lander 80 t | 31 kW/m² | 0.8 | 1.0 km/s | about 0.8 km/s |
| Titan, Packet tail-first, full | **17 kW/m²** | 0.5 | 79 m/s | terminal 69 m/s |
| Titan, Packet broadside, dry | 5 kW/m² | 0.3 | 21 m/s | terminal 19 m/s |
| Venus, Packet tail-first, full | 1.9 MW/m² | 8.0 | 56 m/s | terminal 48 m/s |
| Venus, Packet belly-first, dry | 470 kW/m² | 1.8 | 21 m/s | terminal 18 m/s |
| Venus, lander 80 t | 365 kW/m² | 2.5 | 15 m/s | terminal 13 m/s |

What this says:
- **Mars: the air helps a little and is mostly a heat problem.** It takes perhaps a third of the orbital speed; powered descent still has to remove 1 to 3 km/s. Today's tail-first powered landing stays the right way for the Packet, *provided* the braking burn happens while she is still high and fast (the plume shields the tail) and the coast to the low point stays above about 60 km. Today's descent orbit (`worldground.ts descentOptions`) coasts down to a low point of 15 km or the highest terrain plus 5 km, at about 3.4 km/s; at 15 km in real air that is about 150 kW/m² on a bare tail and 2.6 m/s² of drag: it must be re-tuned for bodies with air in stage A.
- **Titan: the air does everything.** Tail-first, full tanks, her bare hull stays under its 20 kW/m² limit, and she reaches the ground at terminal speed under 70 m/s with 0.5 g at most. Her drive hovers with ease (Titan's gravity is 0.14 g). **The Packet can enter Titan with no shield.**
- **Venus: the air brakes beautifully, the planet kills.** Terminal speeds are tens of m/s, but the ground is 737 K at 92 bar (a pressurised hull built for 1 bar inside and vacuum outside collapses long before), and hovering takes 90% of her drive. Venus's surface is no place for the Packet; the upper air (about 1 bar at 50 km, 1.6 kg/m³, about 350 K) is.
- **Earth:** see 2.3. She cannot land (1 g in 1 g).
- **Does air help the landing autopilot's 0.6 g limit?** For landing, slightly: drag removes speed for free and lowers the braking needed, and in thick air terminal velocity is low. But the limit is about hovering and climbing out, and air cannot help hover or ascent; on ascent it adds drag and heat. So air does not lift the limit; the answer for heavy worlds is a craft with more thrust (the lander).

### 2.6 What her shape and mass imply

- **Tail-first is the wrong attitude for slowing down** (β 8,500) and the right one for passing through the air quickly and stably (it is how she already lands on airless worlds, and it is fine in thin air when the drive is doing the work).
- **Belly-first is the right attitude for using air**: β 1,340 to 3,000, L/D about 0.5, and **her charcoal belly is where a keel shield would go.** A keel shield of tiles is about 1,900 m² (25 kg/m² with its carrier structure: about 50 t).
- **A tail shield is small and cheap,** because the drive bell fills most of the tail and is built to survive its own exhaust; only the shoulder ring and the aft quarter of the hull need cover. It serves tail-first aerobraking, Titan entry with margin, and Mars descents.
- **Nothing makes the Packet an Earth or Venus lander.** That job belongs to the lander (owner's decision 2).

---

## 3. Heat shields as fitted items (owner's decision 1)

Fitted and removed at the same yards that fit the mining gear and grapple (`grappleSoldAt`), with the same record shape (`id, name, price, resale, mass, blurb`), counted like cargo in `shipLoad`. Prices sit beside the grapple (6,000 cr) and mining gear (8,000 cr).

| Item | Mass | Price | Protects | Limit | Wear |
|---|---|---|---|---|---|
| **Tail shield (tiles)**: a ring of ceramic tiles round the drive bell's shoulder and over the aft 25 m of the hull (about 400 m²); the bell itself takes the heat by design | 12 t | 9,000 cr | Tail-first passes: aerobraking at Mars (55 to 65 km passes), Titan aerocapture tail-first (with an ablative ring, below), Mars descents | 360 kW/m² steady | None in normal use; each pass over 80% of the limit adds 1% to a "needs inspection" figure; a yard repairs it for a share of the price. A damaged tile area loses its limit. |
| **Ablative tail ring**: the same area in a charring ablator, 30 kg/m² | 15 t | 6,000 cr, refurbished per kg | Short hard passes: aerocapture tail-first at Titan, emergencies | none in this range | Consumed: 1 kg/m² per 40 MJ/m² at the stagnation point. 30 kg/m² is about 1.2 GJ/m², several aerocaptures; refurbishment priced by the fraction used. Burnt through, the face is bare. |
| **Keel shield (tiles, carbon leading edges)**: the whole charcoal belly, about 1,900 m² | 50 t | 20,000 cr | Belly-first lifting flight: fast aerobraking, aerocapture at Mars (with an ablator on the leading strip for the hottest cases), Earth entry from low orbit | 360 kW/m², 770 on the carbon edges | Inspection figure, as for the tail. Incompatible with the mining gear under the keel (it sits where the tiles go), so one or the other. |

The HUD and the planner read the fitted shields' limits; the burn-up rule (1.3) uses them per face.

---

## 4. The lander (owner's decision 2)

### 4.1 What a lander must be

A lander's job: low orbit to the ground and back with crew and cargo. **Its propellant need depends entirely on which exhaust speed caloric gives a small, high-thrust drive in air**, and that is the one real decision here:

- **At the Packet's 10,000 km/s**, propellant is trivial everywhere (9.7 km/s for an Earth ascent is 0.1% of the mass). But the **jet power** of a drive is ½ × thrust × exhaust speed: a 75 t lander lifting off Earth at 1.5 g puts out about 5.5 TW, about 1.3 kilotonnes of TNT a second, into the air under it. (The Packet hovering on Mars already releases about 18 kt a second, 47 at full thrust; the game currently lets that pass.) In air that is a fireball, not a landing.
- **A "reaction mass" mode** at about **10 km/s** (caloric heating a lot of propellant, twice what the best chemical engines do) puts out about 5 GW for the same lift-off (12 GW for the laden 175 t Earth lander below): still enormous, but a rocket rather than a weapon. Then propellant matters, as for a real lander.

Proposal: **landers burn caloric in a high-thrust reaction-mass mode with exhaust speed about 10 km/s** (and the same mode would be the honest one for the Packet within a few kilometres of any ground). The table below uses it. Lander: **10 m blunt shield, dry 45 t** (structure 25, shield 8, engines and legs 8, systems 4), **payload 20 t** (crew, up to eight passengers, cargo), so 65 t before propellant; reserve 0.2 km/s.

| World | Down: powered after the air | Up to low orbit (losses included) | Propellant, round trip (no refuelling) | Ascent only (refuelled at the base) | Entry from orbit (lander) | Verdict |
|---|---|---|---|---|---|---|
| Titan | 0.1 km/s (terminal 20 to 30 m/s) | about 2.5 km/s (orbit 1.5 km/s above the air; drag low at low speed) | 21 t | 20 t | 3 to 5 kW/m², 0.2 g | **Easy.** Even the Packet can do it. |
| Mars | 0.8 to 1.0 km/s | about 4.2 km/s | 47 t | 36 t | 30 to 50 kW/m², under 1 g | **Plausible**; tiles are plenty. |
| Earth | 0.2 to 0.3 km/s (terminal under 100 m/s) | about 9.4 km/s | about 110 t (gross 175 t) | about 107 t | 390 kW/m², 2.9 g at 80 t (lift-up, no banking); 660 kW/m² at 215 t | **Hard but plausible:** a single-stage craft like the hardest real designs, made possible by the 10 km/s exhaust. Needs **lift-off thrust/weight at least 1.3, about 2.5 MN**. Best to come down light and refuel at the base (β 550 instead of 1,460). Ablator or tiles at the limit. |
| Venus | almost none (terminal 13 m/s) | about 11 km/s from the ground through 92 bar; about 7.5 to 8 km/s from a balloon or floating base at 50 to 60 km | about 135 t from the ground | | 365 kW/m², 2.5 g | **Ground: not plausible** for a reusable lander. A pressure hull for 92 bar at 737 K is a submarine-grade vessel and passive cooling buys an hour or two (active cooling powered by caloric is a fiction lever). **Upper air: plausible** (a floating station at 50 to 55 km, see Later). |

Earth and Venus ascents are the hard cases, as expected. With the 10,000 km/s exhaust instead, every row needs well under 1 t of propellant and all four are easy on paper: the decision in 4.1 decides the whole feel of landers.

### 4.2 Shape: two lander variants

**Owner's final choice (2026-12-12), replacing the winged rocket described next:** concept C, `art/concepts/airlander-c.png`, "base first entry will be good". It is a squat cone-and-cylinder about 35 m tall and 14 m across the base. The whole wide base is the ablative heat shield, with a ring of eight engines set into it. It enters base-first, steered by four small trim flaps on the shield's shoulder. Upper hull: white aluminium with stiffener rings, open truss bays showing foil-wrapped tanks, and a crew cabin under a docking collar at the top. Four long legs fold up against the cone. The earlier winged design (`airlander.png`, and `airlander-b.png`, a flat-bellied body) looked too much like an existing vehicle (owner).

**Owner's design for the air lander (2026-12-12), superseded:** "like a large rocket with a heat shield and little wings to guide it, and large engines for landing and taking off again vertically." So: a tall, slender rocket with a heat shield along one side, entering side-on with that shield facing the flow and steered by small wings or fins. Low over the ground it swings upright and lands tail-first on its main engines, and it lifts off again vertically. It has no parachutes. The figures in 4.1 (blunt 10 m shield) need redoing for this shape: drag area broadside, lift and control from the fins, the swing upright and its propellant, and thrust of at least 1.3 times its weight at Earth.


- **Airless lander** (the existing model, `lander.ts`): foil-wrapped descent stage, four bells under it, legs. For the Moon, Mercury, Callisto, Ceres, generated airless worlds. No shield; may fly at Mars if it is given a small one (thin air, low heating) but its exposed tanks and legs argue against it.
- **Air lander** (new model): the same 8.8 m crew and cargo module on a **10 m blunt shield**, tanks inside, legs stowed behind the shield, and **engines canted outward through the shield's shoulder** so they can fire through the flow and land without dropping the shield (reusable). A centre-of-mass offset trims it at about 20° for **L/D 0.3**; it steers by bank angle like any lifting capsule. Visible thruster quads (shape follows physics). It flies its own entry guidance (stage D) and lands on its legs.

### 4.3 How landers are carried, docked and hired

- **Carried:** on the Packet, at the nose docking collar (the lander's port is at its crown) or in a dorsal cradle. The nose collar conflicts with the rock grapple, which is also at the nose, so the cradle is the likelier home. Carried, its mass (65 to 175 t) adds to hers through `shipLoad`; a fitted cradle is another yard item.
- **Station landers:** stations over worlds with bases (High Dock over Earth, Mars Roads over Mars, generated stations over generated worlds) keep their own landers for hire, priced per trip or per day, or take passengers and cargo down as a ferry service.
- **Ship ownership dependency:** landers need the ship ownership being built next (several ships, switching between them, each saved). On top of that, landers need **carried ships**: a ship whose state is "riding on host H at port P" (like `docked`, but the host is a ship, not a `Body`), moved with the host every step, its mass added to the host's, launched by undocking (the existing `undock` push), recovered by docking to the host (the existing capture rules, ≤ 1.2 m, ≤ 0.4 m/s, ≤ 6°, with the host as target, which `dockpilot.ts` must learn). The player switches to the lander to fly it down; the host waits in orbit on rails (or holds station on autopilot).

### 4.4 What this changes in the plan

- **Thick air (Earth, Venus, and generated thick-air worlds) is for landers only.** The Packet's `landability` keeps refusing them; the refusal message says to take a lander.
- **Titan: both.** The Packet can enter and land there without a shield (2.5). It is the natural first thick-air world to build and test against.
- **Mars: the Packet keeps landing tail-first** (it works today, and with the plume shielding rule and a re-tuned descent it stays physical), and Mars also gets landers for players who do not want to take the big ship down. This is the question for the owner (Q7 below).

---

## 5. Stages (build order, rough sizes, files, tests)

Sizes are lines of code including tests, roughly.

### Stage A: drag in air, heating, safe re-entry or burn-up (about 1,500 lines)

- **New `src/sim/air.ts`:** per-body air records (Sol tables, generated worlds), `density(def, h)`, `temperature`, `soundSpeed`, `airVelocity` (co-rotation, later winds), air top and band heights for a ship's β.
- **New `src/sim/aero.ts`:** C_D A and L/D against attitude and Mach (Packet, lander), Sutton–Graves and Tauber–Sutton heating, thermal faces (lumped C, ε, T_max), damage and loss of fittings, g loads. Pure functions.
- **`src/sim/ship.ts`:** the `air` event in `findEvent`; an in-air flight mode in `advance` on the fixed step grid; per-pass drag impulses in the upper band; face temperatures, shield wear and loads as state; wreck by burn-up or break-up; `predict` legs through air.
- **`src/sim/autopilot.ts`:** `parkingRadius` lifted above each body's sensible air (Titan, Pluto).
- **`src/sim/landings.ts`, `worldground.ts`, `surface.ts`:** Mars's descent re-tuned (coast above 60 km, brake high); `surfaceReadout` gains terminal velocity and drag in time-to-impact; Mars and other thin airs switch from "ignored" to modelled.
- **`src/main.ts`:** HUD lines in air: dynamic pressure (kPa), heat rate at the hottest face (kW/m², and % of its limit), face temperature, g (and % of limits), Mach; warp limits in air; `space.air` debug hooks (`state()`, `pass()`, `entry()`).
- **`src/save.ts`:** save version bump: face temperatures, shield wear, air-flight state; older saves migrate cold and unworn.
- Plasma glow, at its simplest (Stage E does it properly).
- **Tests:**
  - `air.test.ts`: tables reproduce their sources at the tabulated heights; ρ0 = p0 M / (R T0) within 2% for every Sol body; generated airs are deterministic per seed and their H matches R T / (M g).
  - **Allen–Eggers, analytic:** a ballistic entry with gravity off, a straight path at constant angle γ, an exponential atmosphere: v = v_E exp(−ρ H / (2 β sin γ)); peak deceleration v_E² sin γ / (2 e H) at density β sin γ / H with v = v_E e^(−1/2); peak Sutton–Graves heating at density β sin γ / (3 H) with v = v_E e^(−1/6). The integrator matches all within 0.5%.
  - **Warp invariance:** one entry flown in one `advance` call and in 10,000 small calls: identical states (bit for bit) at the same grid times.
  - **Prediction = flight:** the predicted path through a Mars pass ends where the flown pass ends, to under 1 m.
  - Burn-up: a tail-first Earth entry from low orbit with no shield wrecks the ship; a Titan entry tail-first with no shield does not.
  - Regression: today's Moon and Ceres landings unchanged; the Fairlead Strand (Mars) landing still succeeds with air on.

### Stage B: aerobraking passes (about 500 lines)

- **`src/sim/autopilot.ts`:** an aerobraking planner: from a captured orbit, choose the periapsis height for a Δv per pass within the fitted shield's limit (with a margin for the day-to-day changes of the upper air), plan small periapsis trims at apoapsis to hold it, stop when the apoapsis reaches the target, then raise the periapsis out of the air. Attitude for each pass: tail-first or broadside or belly-first, from what is fitted.
- **`src/ui/plan.ts`:** an "Aerobrake" arrival option and a pass counter.
- **Optional realism switch:** day-to-day upper-air density variation (seeded) so periapsis trims matter.
- **Tests:** a Mars campaign from 20,000 x 65 km broadside, full tanks, ends in a 400 ± 25 km round orbit in 25 to 35 passes and under 8 days, never exceeding the limit, with under 20 m/s of trims; a Venus or Earth campaign as a second case; every pass identical at x1 and x1,000.

### Stage C: aerocapture on arrival (about 500 lines)

- **`src/sim/autopilot.ts`:** an "Aerocapture" arrival option replacing the capture burn: target the corridor centre at the approach (a trim burn days out), then a **numerical predictor-corrector bank guidance** in the air (every few seconds, fly the rest of the pass ahead with the same integrator and adjust the bank so the exit apoapsis meets the target; bank reversals hold the plane), then the periapsis raise at apoapsis. Refused, with the reason, where the ship has no corridor (the Packet tail-first at Mars) or the shield cannot take the heat. Routing over low ground at Mars.
- **Tests:** the corridor widths in 2.4 reproduced within 10%; Titan (tail-first, full) and Mars (lander) aerocaptures with ±1° entry-angle errors and ±30% density errors end within 10% of the target apoapsis.

### Stage L: the lander (about 1,500 lines plus the model; needs ship ownership)

- Carried ships on ship ownership: riding on a host, mass added, launch and recovery, `dockpilot.ts` docking to a moving host; station landers for hire (`src/sim/trade.ts`, `ui/trade.ts`).
- **`src/render/ships/airlander.ts`:** the air lander (concept render first with `tools/concept.mjs`, then the model in code).
- Lander figures (mass, thrust, exhaust speed, shield) as a class record, not Packet constants.
- **Tests:** launch and recover at x1 and x100; the host's mass and Δv change by the lander's mass; a hired lander's bill.

### Stage D: entry, descent and landing in air (about 1,000 lines)

**Built (2026-12-12) for Earth and the Lighter, awaiting a browser look.** `src/sim/entry.ts`: deorbit planned by flying the whole entry ahead (`planDeorbit`, -1.5 deg at the 120 km entry interface, about 110 m/s from 400 km); lifting entry at L/D 0.3, range steered by bank with a numerical predictor-corrector (`solveBank` every 4 s, 2 s when slow; bank reversals on a narrowing crossrange deadband; a load limiter at 3.6 g); a density filter (measured over modelled, `SurfacePilot` entry `k`); ignition where a full burn with the air still helping stops her over the aim (`brakeHeight`); the airbrake (`guideAirBrake`: suicide-burn vertical with feedback, ZEM across, the air's push fed forward), then `guideDescent`'s terminal descent with drag in its command (`GuideState.drag`). Climb (`guideAirAscent`): straight up, a 4 deg kick, a pitch schedule to 10 km, then a heat-limited loft (`heatFloor`: her bare nose kept under its radiative limit), coast, circularise. Figures (entry.test.ts): on the pad within 2 m, peak 3.1-3.3 g, 235 kW/m^2 on the base (skin 1,480 K, no ablator used), about 1 km/s of reaction mass for the landing; with the guidance's air 20 % wrong, still on the pad. Climb laden (20 t): 9.62 of 9.81 km/s, 0.19 km/s left; 10 t: 0.94 km/s left; empty: 1.79 km/s left. Landability by `airRating` (`ShipClass.airRating`: Lighter 'thick', Packet 'mild', Hoy and Pinnace 'thin'; `worldground.ts airSeverity`). Titan ('mild', slow deep air) was at first landable by hand only; see "Deep air" below: the autopilot now lands there too. No wind (zero; noted). Earth's sea is not modelled (land here works over the ocean). Sky: `render/airsky.ts`.

**Deep air: Titan and generated low-gravity thick-air worlds (2026-12-12, awaiting a browser look).** Generic, from each world's air record and gravity: a world counts as deep air (`entry.ts deepAir`) when its orbital speed at the ground is under `MILD_AIR_SPEED` (3 km/s; `worldground.ts airSeverity` 'mild'); Titan is one data point. Its air reaches far up (Titan's top is 1,118 km, its parking orbit 1,148 km) and she meets it slowly, so the flight down takes hours. The same entry guidance as Earth's, with these changes (all switched by `deepAir`, so Earth's flights are bit for bit as before; checked against `main`):
- **Deorbit** (`deorbitDvFor`): at least enough to bring the vacuum periapsis down to `captureHeight`, where a grazing pass's air column (rho sqrt(2 pi r H)) is `DEEP.capture` (3) times her ballistic coefficient. Titan, the Lighter (840 kg/m^2): about 170 km; about 130 m/s from the parking orbit. (The -6 deg at Titan's 2e-8 kg/m^3 interface, 758 km up, only grazed: she was still 670 km up after six hours.)
- **Predictions** (`flyEntry`) fly half an orbit further ahead (the coast down from a high parking orbit).
- **Cadence:** the bank is solved no more often than a share of the time to go (1/600 hypersonic), and only every 60 s while the air pushes her less than 0.005 g. The guidance acts only on its own time grid (8, 1, 0.5 s; the powered phases at fixed moments, `SurfacePilot.nextAct`), so the flight is the same at any time warp: 1, 16 and 100 s frames land 2.36 m from the pad on 207-209 m/s.
- **Glide** (`glideSteer`), below `ENTRY.vLate` (600 m/s, about 115 km on Titan): no predictor. She falls near her terminal speed, steeply; drag damps any drift across the ground in V/drag seconds, so her ground speed settles at her lift over drag times her fall. The lift is rolled to push toward the aim and trimmed only as strong as wanted: the glide ratio that covers the drift's miss in the height left (times 1.5), up to L/D 0.3 (reach about 0.3 of her height: 35 km from 115 km). (The constant-bank predictor spiralled at a near-vertical fall and was sensitive to the frame size.)
- Then the airbrake and the terminal descent as at Earth; the air's terminal speed at the ground (25 m/s for the Lighter on Titan) does most of the braking.
- **Climb** (`guideAirAscent` with `AirAscentPlan.deep`): through the thick of the air her velocity is steered to a climb at her terminal speed nose first (drag equal to her weight: the speed at which gravity and drag losses together are least, 2 g / V_t a metre), the path angle from upright at the ground to 20 deg where the air thins to `DEEP.climbRho` (3e-3 kg/m^3, about 150 km on Titan), then the ordinary burn; on the coast to apoapsis through the upper air the apoapsis is topped up as drag wears it down. Need estimated by `deepClimbNeed` (refused before lift-off if her tanks cannot cover it, with the reason). Any ship rated for the air climbs this way on a deep-air world (`climbsThroughAir`: the Packet too).
- **Refusals from the physics** (`entryCheck`, in place of the old blanket "not tuned" refusal of 'mild' air): before the deorbit, the whole flight is flown ahead at the plan's bank with her skin and hull followed as the ship takes them; refused, with the figures, if she would be lost or hurt (heat or load: a worn-through shield, a fast heavy world), brake harder than her axial limit, skip out, still be high after the time allowed, or meet the ground faster than her drive can stop. The ratings (`airRating`) and the static rules (hot ground, no ground, gravity over her thrust) stay as they were.

Figures (`deepair.test.ts`): the Lighter, empty, from Titan's parking orbit to Marline Hard: 5.1 h from the parking orbit (about 2 h of it the coast down), peak 0.23 g in the entry and 0.64 g at the airbrake, 4.1 kW/m^2, touchdown 0.8 m/s down, 0.27 m/s across, 0.9 deg, 2.4 m from the pad, 207 m/s of reaction mass; the climb back to the 1,148 km parking orbit: 5.54 km/s (estimated 5.60) of the 11.12 left, 5.59 km/s left over; peak 2.75 g, 5.2 kPa, 35 kW/m^2, an hour. A generated world (Deepworld 1: g 1.23, 3.6 kg/m^3 at the ground, air top 5,126 km): on the aim within 3 m after 12.9 h, 0.78 g, 7.1 kW/m^2. The Packet lands at Marline Hard on her drive (guideDescent with the drag fed in, unhurt) and climbs back through the air unhurt. Refused: the Lighter at Earth with her ablator worn through (170 kW/m^2 at 67 km on bare hull), and a temperate super-Earth with 12 km/s orbits (27 MW/m^2, 6 g).

**Ground under a thick air (2026-12-12, awaiting a browser look).** `sim/groundcover.ts` (`groundCover(def)`: from the world's type, temperature and air only; null for airless and thin-air worlds, whose shaders are unchanged bit for bit, tested by fingerprint): vegetated (liquid water, 255-330 K), tundra, arid, frozen, barren. The patch shader (`render/groundcover.ts coverColourNode`, built into separate covered materials in `grounddetail.ts`) keeps the map's hue and brings out its own variation (local contrast against a blurred mip), mixes the hue 40-80% towards the kind's palette (dark olive, dry yellow-brown, soil brown, rock grey), varies cover, dryness and rock outcrops with noise at 1.6 km and 330 m (globe uv) and 32 m, 4 m (detail coordinates, footprint-faded), bares steep ground (a base's 1.5 km apron keeps its cover, thinned and drier; bushes only kept off its works), adds snow above a snow line from the world's own temperature rule, and caps saturation (0.6 linear HSV on vegetated ground, 0.5 otherwise). Aerial perspective: `HAZE` uniforms from the sky's own figures (`hazeFigures`: extinction from `skyOf`, averaged over the eye's height; inscatter the sky's horizon radiance towards and away from the sun), on the patch, the globe round it (`globeHaze`), rocks and bushes; handed over to the limb glow between 30 and 60 km. Rocks under a cover are the world's rock type's colour and 0.35 as many off slopes (`sim/rockfield.ts`). Bushes (`render/scrub.ts`): 5 m cells in latitude rows, density from the same noise, within 130 m. Hooks: `space.surface.ground()` (`cover`, `scrub`), `space.surface.cover({...})` (try other figures live), `space.surface.scrub(on)`.

- **`src/sim/surface.ts` and `surfacepilot.ts`:** an **entry phase** before `guideDescent`: deorbit, entry flown on bank angle to a target point (range control by bank, as the aerocapture guidance), then the powered descent from where the air leaves her (its predictions now with drag), then touchdown. Wind at touchdown in the rules (side speed is relative to the ground, as now; wind adds a push to hold against).
- **`src/sim/worldground.ts landability`:** "needs atmosphere" becomes "needs a lander or a ship rated for it": Titan open to the Packet; Earth and thick generated worlds open to the air lander; Venus open only to its upper air; giants never.
- **Order of worlds:** Titan (the Packet, unshielded; easy numbers), then Mars with air on (the Packet tail-first, re-tuned; the air lander), then Earth by lander, then generated thick-air worlds. Venus ground last or never (Q4).
- **Tests:** the Packet lands at a Titan base from orbit within 50 m of the pad, peak heat under 20 kW/m²; Mars landing with air on within today's tolerances; the air lander's Earth entry from low orbit lands within 100 m of a pad at under 3 g and under the shield's limit; lift-off to orbit from Mars and Earth by lander within the propellant in 4.1.

### Stage E: visuals (about 600 lines; agents cannot see renders, so budget a browser look and a second pass)

**Built (2026-12-12), awaiting a browser look:** `render/reentry.ts` and `render/reentrymath.ts`. Hot skin: each face's skin temperature as blackbody colour (Planckian locus, Krystek's fit) at an HDR brightness of (T / 1,600 K)^4, faded in from 650 to 900 K, masked per face from the hull normal and position in her axes, leaning windward on the flanks; ablative faces char (darken) as used. Shock layer: a shell about the velocity through the air, nearly flat over the windward face, curling round its rim and running back as a thin fading sheath along the flanks (plus a faint halo), standing off by 0.8 r_n rho_inf / rho_s (about 0.09 r_n hypersonic), brightness 2.6 (q / 1 MW/m^2)^0.6 from 10 kW/m^2 when the stagnation temperature passes 2,500 to 6,000 K; colour by gas. Wake: a faint, streaky analytic Gaussian column from her trailing end, narrower than her at first and widening, e-folding 150 m at 300 kW/m^2 to 1.5 km. A far glint. `space.fx.reentry`, `space.fx.reentryParts`, `space.air.glowTest(kW, K, face, km/s)`, `space.air.glow()`.

- **Plasma sheath and shock-layer glow:** a shell ahead of the windward face, its brightness from the heat rate (zero below about 50 kW/m², the brightest at a few MW/m²), colour from the gas and temperature (air: orange-pink to white; CO₂: paler; nitrogen and methane on Titan: violet-pink), feeding bloom; a wake trail behind.
- **Heated surfaces:** face temperature drives an emissive tint on the hull (dull red at 800 K up to orange-white).
- **Contrails, dust and haze:** a condensation or haze trail in cold air; landing-burn dust (exists) raised much higher in air; Titan's haze.
- **Sky from inside the air:** sky colour and brightness from density and composition (Rayleigh scattering for Earth, dusty butterscotch Mars, orange Titan, yellow-white overcast Venus), fading to black at the top; the star field dimmed by day; the existing limb glows (`fx.ts AIR`) driven by the air record for every world.

### Later

- **Floating stations.** Buoyancy = (ρ_air − ρ_gas) g V.
  - **Venus, 50 to 55 km**: about 1 bar, 300 to 350 K; ordinary breathable air (29 g/mol) lifts in carbon dioxide (44 g/mol): about 0.5 kg per m³, so a 1 km sphere lifts about 250,000 t. Reached by lander; the best place on Venus.
  - **Titan**: cold, dense air (5 kg/m³ at the ground) lifts easily even with warmed nitrogen.
  - **Gas giants**: only hot-hydrogen balloons lift in hydrogen air (about 0.1 kg/m³ when heated to twice the ambient temperature at the 1 bar level: a 1 km sphere lifts about 50,000 t). Getting there is the hard part. Orbital speeds of 25 km/s (Saturn) to 42 km/s (Jupiter), gravity 0.9 g (Uranus) to 2.5 g (Jupiter): **no lander on a 10 km/s exhaust can climb back out of a giant's air**, and with the 10,000 km/s exhaust it needs thrust/weight over about 2. Uranus (0.9 g) and Saturn (1.07 g) are the only candidates. Entry heating at those speeds needs very heavy ablators.
- **Winds and weather:** zonal winds per body (Venus super-rotation, Titan's stratosphere, Earth's jet streams), then gusts, dust storms on Mars (the upper air thickens: an aerobraking hazard), seasons.
- **Aerobraking in other systems:** automatic once generated airs exist.
- **Gliding:** a winged class (a "cutter" variant?) for real atmospheric flight with lift; shape follows physics: only ships that fly in air get wings.

---

## 6. Open questions for the owner

1. **Burn-up: realism or forgiveness?** Real physics says a bare Packet dies on any Earth entry and a mistimed Mars pass scorches her. Options: (a) as physics says (wrecked, autosave before every entry); (b) heavy damage and an emergency climb-out, never a wreck below some line; (c) as physics says, but the HUD and planner warn loudly and refuse to plan anything over the limit.
2. **What is caloric's exhaust in air?** Keep 10,000 km/s everywhere (propellant is no object; landings are kiloton fireballs, and the Packet's are already), or give drives a high-thrust reaction-mass mode about 10 km/s near ground and in air (landers then need real propellant and Earth ascent is a genuine single-stage feat)? This one choice sets how landers feel.
3. **Is aerobraking worth it on caloric fuel?** It saves the Packet about 0.4 t of propellant per km/s. Keep it as craft and realism (the owner asked for it), or give it a gameplay reason: caloric scarcer or dearer at outer stations, tugs with heavy rocks that cannot spare Δv, or time-limited contracts?
4. **Which ships may enter which air?** Proposed: the Packet into Titan's air (unshielded) and Mars's (tail-first, powered, as today), aerobraking and aerocapture anywhere with the right shield; Earth and thick generated worlds by lander only; Venus's surface by nobody, or by a special hardened lander with a time limit; giants by nobody until a floating-station stage.
5. **Earth landing at all?** Earth is the home world: are there bases (spaceports) and rules (landing permits, fees, restricted areas, no landing at all outside ports)? Or is Earth off-limits for landing and served by its stations?
6. **Winds:** none, steady zonal winds per body (cheap, deterministic), or weather?
7. **Mars: does the Packet keep landing there** (tail-first, re-tuned for real air, with the plume shielding rule), or is that left to the lander, as for Earth?
8. **Landers:**
   - carried by the player (cradle as a fitted item) or hired from stations, or both?
   - crew: does the player fly the lander while the Packet waits on autopilot, or is a crew needed for each?
   - cargo capacity: 20 t proposed (a fraction of the Packet's 300 t hold), so trade with surface bases takes several trips: right?
   - can a lander trade at surface bases on its own (its own little hold and market access)?
   - price to buy and to hire (a guess: 40,000 to 80,000 cr to buy; 500 to 2,000 cr a round trip to hire)?
   - naval name for the class: a ship's boat, e.g. **pinnace** or **launch** ("cutter" is taken by a ship class)?
9. **Heat shields:** happy with three items (tail tiles, ablative tail ring, keel shield) and the keel shield excluding the mining gear? Should ablator refurbishment be a running cost, as fuel is?
10. **Time compression in air:** proposed x1,000 when the autopilot flies a pass or an entry, x100 by hand, easing to x10 near the limits. A Mars campaign then takes a few minutes of real time. Too fast, too slow?
11. **Upper-air variability:** should densities wander from pass to pass (real, and why aerobraking is careful work) or stay fixed (predictable)?
12. **Crew g limits** as proposed (controls lost above 5 g sustained or 8 g peak; injuries above 12 g), and which way "down" is inside her decks?
