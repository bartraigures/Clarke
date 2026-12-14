# Visible damage, destruction, impacts and break-up: a plan

Status 2026-12-14: D0 (hit records) and D1 (hull damage looks) built and browser-approved; D2 (pieces off, venting, sparks) and D3 (crunching) built, not yet seen in a browser; the rest is plan only. Numbers were worked out by hand or in a throwaway script (not committed), from the game's own figures where they exist (`sim/damage.ts`, `sim/collision.ts`, `sim/surface.ts`, `sim/aero.ts`, `sim/combat.ts`, `sim/trade.ts`, `sim/heat.ts`). Figures marked *(check)* need checking by the stage that uses them.

Companion plans: `docs/privateer.md` (stage P7 "visuals": beams, tracers, hits, venting, damage on the hull kit; this plan takes over the hits, venting and hull damage, and leaves beams and tracers to P7), `docs/surfacegfx.md` (S3 traces, S4 craters, S6 dust, S9 wrecks: this plan's ground scars feed those), `docs/atmospheres.md` (burn-up rules), `docs/rings.md` R3 (ring hits).

## 1. Owner's words

- 2026-12-14: "we need a plan for visible damage especially to the structure, and destruction explosions and crunching on impact or massive explosions/craters for hitting the ground. breaking up in a streak of meteorite-like fireballs when burning up in the atmosphere"
- Standing direction (project guide): real physics everywhere, caloric the only fiction; generic worlds from data, never per-world special cases; plausible engineering hardware, as if photographed; anything the game does, it does the same at any time warp.

## 2. Summary

- **Ships show what has happened to them.** Each of the ten parts in `sim/damage.ts` gets a look that follows its condition and the actual hits it took: scorch, dents, slug holes with petalled edges, glowing laser cuts that cool, buckled plating, radiator panels cut away one by one, propellant and air venting where the tanks and crew decks are breached. Marks stay until a yard repairs the part. The same works for NPC ships, prizes and the hulk.
- **Hits and collisions crunch.** A station or ship hit dents the hull by an amount worked out from the blow's energy, throws a few pieces and short-lived glowing droplets, and shakes the camera by the ship's real jolt.
- **A ship destroyed in space comes apart, mostly quietly.** There is no fireball in vacuum. Only a drive that is firing holds enough live energy for a real flash. The pieces fly apart on real paths, glow while they cool, and leave a wreck field that stays in the save. Its big pieces can be salvaged.
- **Hitting the ground depends on speed.** Under a few m/s she topples. Up to about 50 m/s she crumples into a heap. Above that she makes a real crater (pi-group scaling) with an ejecta curtain, plus a flash at km/s. The crater is pressed into the physics ground, so you can later land in it, and it is saved.
- **Breaking up in air** uses the existing aero loads and heating. The ship splits into fragments, each with its own mass, drag and heating. They spread into a long streak of separate fireballs: light pieces stop first and high, dense ones go on. Most burn out. A few go dark and fall to the ground as a debris footprint you can visit.
- **Order:** D0 (hit records) and D1 (hull damage looks) first, as the owner asked ("especially the structure"). Then venting and loose panels, crunching, breaking apart, ground impacts, and air break-up.

## 3. What exists today

### 3.1 The simulation

| What | Where | What it does |
|---|---|---|
| Ten parts | `sim/damage.ts` | `drive, radiators, sensors, rcsFore, rcsAft, tanks, hold, crew, port, structure`, each 0..1, with weights summing to 1. `ship.hull` is their weighted mean. Effects are real: thrust, heat rejection, sensor reach, thruster authority, a propellant leak below 50% (`leakRate`, up to 10% a day), spilled cargo, casualties, no docking below 40%. |
| Where parts are | `damage.ts PACKET_LAYOUT`, `layoutForHull` | A point in ship axes per part (+X the bow). Generic `layoutForHull(length, bow)` strings them along any hull. |
| Where a blow lands | `damage.ts hitAt`, `hitPart` | The struck hull sphere's centre picks the two nearest parts. The structure takes 40%, the nearest part 2/3 of the rest. `HitReport` says what each part lost. |
| Station hits | `sim/collision.ts` | Sweeps the hull spheres (`sim/hulls.ts`) against the station's shape. Under `SCRAPE` (0.5 m/s) nothing happens. Damage = energy / (½ M · 6²), so 6 m/s straight in wrecks a sound ship. `Hit` carries `speed`, `damage`, `parts` and `at` (the sphere that struck). |
| Ship against ship | `sim/shiphit.ts` | Exact sphere sweeps, momentum with restitution 0.2. Each ship's share of the reduced-mass energy becomes damage by the station rule. |
| Ring pieces | `sim/ringhit.ts` | The same energy rule. Speed above 1 m/s counts. |
| Weapons | `sim/combat.ts` | Laser spots (8.6 cm at 100 km) cut each part's cells (`ARMOUR`: radiators 24 cells of 1.5 mm, drive 12 of 100 mm, and so on), with 0.5 s between cells. Coilgun slugs are 10 kg at 5 km/s (125 MJ). Drone canisters hit a part and its neighbours. Hits land on parts with a spread (`landsOn`). Runs on fixed 0.25 s ticks, so the result is the same at any frame step. |
| Landing | `sim/surface.ts classifyTouchdown` | A hard landing costs ((s − 2)/(6 − 2))² of the hull. Crashes come from more than 6 m/s down, 3 m/s sideways, 12° tilt or 4°/s turning. A crash sets `hull = 0` and `crashed = true`, and `touchdown` keeps the reason. |
| Air | `sim/aero.ts`, `sim/airflight.ts` | Per-face Sutton-Graves and Tauber-Sutton heating, skin temperatures (`skinStep`), heat damage past each material's `Tmax` (bare hull 800 K), loads (`loadDamage`: limits 4 g along her axis, 2.5 g across; past twice the limit `broken`). `AIR_RULES.wreck`. Wreck texts: "burnt up …", "broke up …". |
| Wreck | `ship.wreck(what)`, `ship.crashed`, `wreckedOn` | The ship stops where she is. Wrecks stay in the fleet list (`fleet.ts rescue`, scrap, settle, abandon). A ground wreck blocks the pad (`main.ts` "the wreck of …"). |
| Loose NPCs and the hulk | `sim/npcloose.ts`, `sim/hulk.ts` | Struck NPCs keep their parts (saved in `npcs`). The hulk is a darkened brig, not saved. |
| Craters in the ground | `sim/heritage/geom.ts craterHeight`, `heritageAdjuster`, `landings.ts groundAdjust` | Heritage craters are pressed into the physics ground of height-map bodies (the Moon). The drawn terrain patch takes the same adjuster (`PatchOptions.adjust`). Generated grounds (`generatedGround`) have no adjuster hook yet. |

### 3.2 Rendering

| What | Where | Notes for damage |
|---|---|---|
| Hull materials | `render/hullkit.ts surface()` | Two layers: a repeating detail tile (mask + normal) on box-projected `uv`, and a per-ship atlas (Packet) or slow noise on `uv1`. `bake()` merges **every mesh of a material into one mesh per material**, so after baking there are no per-part meshes. Damage must ride on vertex attributes or on positions in the ship's own axes. |
| NPC models | `render/ships/npckit.ts`, `npcmodels.ts`, `render/npcpool.ts` | Pooled clones of templates that **share geometry and materials**. Damage that differs per ship needs per-object data. TSL's `uniform().onObjectUpdate` already does this in `render/shadows.ts`. |
| Nozzles and thrusters | `render/ships/nozzles.ts markNozzle`, `ships/rcs.ts` | Thruster clusters are tagged before baking: the same trick can tag parts. |
| Re-entry glow | `render/reentry.ts`, `reentrymath.ts` | Blackbody colour and brightness (`blackbodyRgb`, `skinGlow`, glow from 650 K), shock layer, wake, far glint. This is the physics for every glowing fragment in this plan. |
| Weapons effects | `render/combat.ts` | A fixed pool of beam lines, tracers, drone glints and strike flash sprites. No lights ("an NPC drive light once cost 40 fps"). |
| HDR and bloom | `render/fx.ts` | Bloom picks up anything bright. Flashes need no lights of their own. |
| Ground | `render/worldrelief.ts`, `grounddetail.ts`, `sim/worldground.ts` | The patch is drawn from the physics' ground with `adjust`. |
| Released GPU data | `render/release.ts` | Static geometry and textures drop their CPU copies after upload: **never `needsUpdate` them again, never read them back.** Damage data that changes must live in its own small textures or uniforms, never in released attributes. |
| Memory | `render/membudget.ts` | Desktop 1,536 MB, phones 450 MB. |

### 3.3 What you see today when things go wrong

Nothing changes on the model. A ship at 5% hull looks new. A wreck on the Moon stands or lies whole where she struck. A ship wrecked on a station stops dead beside it. A ship that "broke up" in air vanishes behind a message. Combat shows a small flash sprite where a hit lands.

## 4. The physics, with figures

Ship masses used below: the Packet is 1,800 t dry, 2,206 t of propellant full (8,000 km/s on a 10,000 km/s exhaust), up to 300 t in the hold, so about 3,000 t at half tanks. The pinnace is 45 t dry, 82 t full.

### 4.1 Where the energy is: caloric, and what really explodes

A ship has three kinds of stored energy. Which one is released decides whether her end is a flash or a quiet coming-apart.

| Store | Packet figure | How it comes out |
|---|---|---|
| Caloric in the tanks | 2% of 2,206 t = 44 t. At 2.5 × 10¹⁵ J/kg (`trade.ts`, `docs/elevators.md`) that is **1.1 × 10²⁰ J, about 26 gigatons**. | Only if caloric can go off by itself. If it could, one Packet lost at High Dock would destroy everything within hundreds of km. **Recommendation (Q1): caloric is inert outside the drive's heater.** A breached caloric tank sprays dark slush, which could even be salvaged. |
| The drive while firing | Jet power ½ F vₑ = ½ × 39.3 MN × 10⁷ m/s = **2 × 10¹⁴ W**. The caloric being burned at any instant, say 20 ms of full power *(Q1)*, holds **4 × 10¹² J ≈ 1 kt**. | A real flash, but only if the drive is lit when the ship dies. It scales with throttle. A cold drive holds nothing. |
| Pressure and heat | Crew-deck air: p V / (γ − 1) ≈ 10⁵ Pa × 5,000 m³ / 0.4 ≈ **1.3 × 10⁹ J**. Tank ullage gas is small. Hot radiator loops are a few GJ of heat. | Venting and a slow burst. No flame without an oxidiser: the crew air holds oxygen, but only a few tonnes of it, and it is spread thin within seconds. |

So in vacuum there is **no fireball** unless the drive is lit. What you see is a flash (from the drive's live energy, or from a hypervelocity impact), incandescent metal, white ice-crystal clouds from water and air boiling into vacuum and freezing, and pieces flying apart.

Fragment speeds: if 30% of the energy goes into motion, v ≈ √(2 × 0.3 E / M).

| Case | Energy | Fragment speeds (Packet dry 1,800 t) |
|---|---|---|
| Wrecked cold (station at 6 m/s) | 54 MJ of impact, 1.3 GJ of air | A few m/s: she folds and opens up slowly |
| Drive lit at 25% throttle | 1 × 10¹² J | about 600 m/s |
| Drive lit at full thrust | 4 × 10¹² J | about 1,100 m/s |

Weapon hits are small hypervelocity impacts:

- **Coilgun slug.** 10 kg of steel (about 13.5 cm across) at 5 km/s carries 125 MJ. Above about 3 km/s, both slug and plate melt and partly vaporise. The slug punches an entry hole about 2 to 3 slug diameters across (30-40 cm) through thin plate. A cone of molten spray goes on inside, so the exit damage is wider and ragged. The flash is about 10⁻³ of the energy, about 100 kJ of light for a few ms *(check)*.
- **Laser cut.** Aluminium boils at 2,743 K (white-yellow). The beam leaves a slot of molten-edged holes, one per cell, 0.5 s apart. The edges cool by conduction into the plate within seconds, and leave a dark, rough-edged slot.
- **Drone canister.** A shotgun cone of pellets over a part and its neighbours: many small holes, pitting and scorch.

### 4.2 Cooling glow

A hot piece radiating to space follows C dT/dt = −ε σ A T⁴, which has an exact answer: T(t) = (T₀⁻³ + 3 k t)^(−1/3), with k = ε σ A / C. Glow shows from about 650 K (`reentrymath.ts GLOW_ON`). This formula holds at any warp.

| Piece | From 900 K to dark (650 K) |
|---|---|
| 1.5 mm radiator panel, painted (ε 0.85, both faces) | about 30 s |
| 5 mm hull plate, painted | about 1.5 min |
| 50 mm frame member | about 15 min |
| Bare aluminium (ε about 0.1) | about 8 times longer, but dimmer |

### 4.3 Venting

| What | Figures | Look |
|---|---|---|
| Propellant (water) through a breach | `leakRate` at condition 0 loses 10% a day: 2.55 kg/s for a full Packet. Liquid at about 3 bar leaves at √(2Δp/ρ) ≈ 25 m/s, so the thrust is 2.55 × 25 ≈ 60 N, which gives 1.5 × 10⁻⁵ m/s², about 1.3 m/s a day. | A jet that flashes to vapour and ice. It is white in sunlight and invisible in shadow, and widens to a cone of about 60°. |
| Crew air through a hole | Choked flow, 236 kg/s per m² at 1 bar and 293 K. A 10 cm hole loses 1.9 kg/s. A 5,000 m³ deck (6 t of air) falls to half pressure in about 40 minutes. | A thin white jet of frozen moisture, fading as the deck empties. Lit by the sun only. |

The leak's thrust is real momentum. It is tiny, but the owner may want it counted *(Q6)*.

### 4.4 Collisions and crumpling

The existing rule says a blow takes (v / 6 m/s)² of the hull. For the dent, use the energy over a local crush force: d = E / F. Take F ≈ 20 MN as a stiffened hull frame crushing over the struck area (about 1 MPa over 20 m², *check*).

| Packet (3,000 t) into a station at | Energy | Hull lost | Dent depth |
|---|---|---|---|
| 1 m/s | 1.5 MJ | 3% | 7 cm: scuffed and dimpled |
| 2 m/s | 6 MJ | 11% | 30 cm: a dent, popped rivets |
| 4 m/s | 24 MJ | 44% | 1.2 m: a crumpled bow or flank, pieces thrown |
| 6 m/s | 54 MJ | 100%, wrecked | 2.7 m: folded, hull opened |

The time the blow takes is about the dent depth over the speed (0.1-0.5 s). The jolt is v / t, about 2-20 m/s² (0.2-2 g), and that is what shakes the camera.

**Sparks in vacuum** are not burning metal, since that needs oxygen. They are bits of metal heated by friction or impact. They glow for a fraction of a second and fly straight (no air to slow them). At m/s grinding speeds there are only a few, orange and short-lived. At km/s (slugs) there is a bright spray of molten droplets.

### 4.5 Hitting the ground

**Typical speeds.** Falling from a low orbit without braking, she hits at about the orbital speed: Moon 1.7 km/s, Callisto 1.7, Mars 3.5 (thin air barely slows a heavy ship), Ceres 0.36. Falling from a hover at height h: √(2 g h). On the Moon, 1 km up gives 57 m/s.

**Three regimes**, from the ship's own strength. A hull crushing end-on absorbs roughly its mean crush force times its crushable length. With the crush force about half the axial limit (`AIR_RULES.gAxial` 4 g × her mass) and about 70% of her length crushable, the speed she can absorb by crushing alone is

  v_c ≈ √(2 × 0.5 × 4 g₀ × 0.7 L) (her mass cancels out),

which gives **about 55 m/s for the Packet** and 28 m/s for the pinnace.

| Speed | What happens | Look |
|---|---|---|
| Under 6 m/s, crash by tilt, slide or spin | She topples | She falls onto her side and lies there, dented where she struck. Legs bent. Dust. |
| 6 m/s to v_c | She crumples into a heap | The model squashed along the blow by the crush depth, with folds. The hull splits at the weakest frames. Pieces within tens of metres, a dust burst, a shallow scar. No crater. |
| Above v_c | Crater | The energy left after crushing makes a crater by pi-group scaling. The ship is shattered; above about 3 km/s much of her melts or vaporises. A flash above about 2 km/s, an ejecta curtain, wreckage scattered and in the crater. |

**Energy.** For a 3,000 t Packet, E = ½ M v². 1 t TNT = 4.184 × 10⁹ J.

| Speed | Energy | TNT |
|---|---|---|
| 6 m/s | 5.4 × 10⁷ J | 13 kg |
| 20 m/s | 6.0 × 10⁸ J | 140 kg |
| 100 m/s | 1.5 × 10¹⁰ J | 3.6 t |
| 1 km/s | 1.5 × 10¹² J | 360 t |
| 1.7 km/s (Moon orbit) | 4.3 × 10¹² J | 1 kt |
| 3.4 km/s (Mars orbit) | 1.7 × 10¹³ J | 4 kt |
| 7 km/s | 7.4 × 10¹³ J | 18 kt |

**Crater size: pi-group scaling** (Holsapple 1993; Holsapple and Housen's published material tables). Crater volume:

  π_V = K₁ [ π₂ (ρ/δ)^((6ν−2−μ)/(3μ)) + ( π₃ (ρ/δ)^((6ν−2)/(3μ)) )^((2+μ)/2) ]^(−3μ/(2+μ)),

with π₂ = g a / U², π₃ = Y / (ρ U²), π_V = ρ V / m. Here a is the impactor's radius as an equal-mass sphere, δ its bulk density, ρ the ground's density and Y its strength. The rim diameter is D = 2 K_r V^(1/3). For loose regolith (dry sand: K₁ 0.132, μ 0.41, ν 0.4, K_r 1.4, ρ 1,500-1,600 kg/m³, Y about 5 kPa *check*), with the Packet as a 3,000 t hollow body (bulk density about 70 kg/m³, so a ≈ 22 m):

| Packet (3,000 t) at | Moon (1.62 m/s²) | Mars (3.71) | Ceres (0.28) | Earth (9.81) |
|---|---|---|---|---|
| 100 m/s | crumpled heap (crush takes about 30% of the energy); pit about 40 m | heap; pit about 35 m | heap; pit about 55 m | heap; pit about 30 m |
| 1 km/s | **about 100 m** | about 90 m | about 135 m | about 75 m |
| 1.7 km/s | about 120 m | about 105 m | about 165 m | about 90 m |
| 7 km/s | **about 200 m** | about 175 m | about 265 m | about 145 m |

Depth is about a fifth of the diameter for simple craters. The pinnace (82 t) at 1.7 km/s on the Moon makes about 46 m.

Calibration: the same formula gives about 33 m for a 14 t spent stage striking the Moon at 2.5 km/s. Craters from such impacts, photographed from lunar orbit, measure about 30-40 m. The figures are therefore about right.

At 100 m/s the formula is outside its range, because a hollow ship is softer than the ground. The rule above handles it: take the crush energy off first, and treat what is left as a pit, not a crater.

Ice worlds and rock use other material rows of the same table *(check: ice K₁, μ)*. Ground material comes from `surfaceInfo` / `worldground.ts`, never from which world it is.

**Ejecta.** In the gravity regime, ejecta leave at v(x) ≈ C √(g R) (x/R)^(−1/μ). The fast material comes from near the centre, the slow from near the rim. On airless worlds the ejecta form a sharp-edged inverted cone, a "curtain" at about 45°. It sweeps outward and lays a continuous blanket to about 2-3 crater radii, with sparse rays beyond. Range is v² / g, so 30 m/s on the Moon goes 550 m. Formation takes about 0.8 √(D / g): 6 s for a 100 m lunar crater. The curtain falls for 30-60 s. **No air: no billowing, no hanging dust**; every grain is on a ballistic arc. **With air** (Mars, Earth, Titan), fine dust is held back by drag and billows. It hangs for minutes on Earth and longer on Mars (low gravity, fine dust). Only the coarse clumps fly ballistic.

**Flash.** Real impact flashes on the Moon put about 10⁻³ of the energy into visible light at 15-20 km/s, much less below about 3 km/s, and essentially none at m/s *(check the curve)*. A Packet at 7 km/s (say 5 × 10⁻⁴) gives about 4 × 10¹⁰ J of light in about 0.1 s. Seen from Earth that is about magnitude −3 for a tenth of a second, brighter than Jupiter.

**Into the sea.** Already refused for landing (`worldground.ts`: water is lost whatever the speed). A crash into water makes no crater. It makes a splash column and a ring wave, and the wreck sinks. Same energy rules, different look *(later; Q4)*.

**Gas giants.** No ground. A ship falling in is crushed at depth (`giant.ts crushText`). The visual is the break-up of §4.6 high up, then the glow fades into the cloud deck.

### 4.6 Breaking up in the air

**When.** The existing rules decide it: `loadDamage(...).broken` (more than 2 times the limits: 8 g along her axis, 5 g across) or the hull reaching 0 by heat. Example: an uncontrolled Packet re-entry from low Earth orbit at about 2° has peak deceleration V² sin γ / (2 e H), about 5.5 g. Tumbling broadside, it passes 5 g lateral near 60-75 km, which is where large real spacecraft break up (about 78 km).

**What she breaks into.** She breaks into her parts (§5 D4). Each fragment has a mass, a drag area and a nose radius, taken from the class's parts:

| Fragment | Mass | Ballistic coefficient β = m/(C_d A) | Nose radius |
|---|---|---|---|
| Radiator panels, plating | 50-500 kg | 5-20 kg/m² | 0.2-1 m |
| Frames, booms, thruster quads | 1-10 t | 100-500 | 0.5 m |
| Crew-deck sections, hold | 50-300 t | 300-1,000 | 3-8 m |
| Drive core, shield, tanks' heads | 50-200 t | 3,000-10,000 | 2-4 m |

**Why it becomes a streak.** Each piece slows to 1/e of its speed where the air density reaches about 2 β sin γ / H. Different β means different heights, so the pieces string out along the path. The lightest stop first and highest; the densest lead and go deepest.

| β (kg/m²) | Earth (H 7.2 km), 2° entry | Mars (H 11.1 km), 2° entry |
|---|---|---|
| 10 | about 68 km | about 64 km |
| 100 | about 51 km | about 38 km |
| 1,000 | about 35 km | about 13 km |
| 10,000 | about 18 km | **reaches the ground at km/s** (a crater) |

**Spread across the path.** Pieces push apart in each other's shock waves at about V √(ρ_air / ρ_piece). For dense pieces this is metres to tens of m/s, so the train widens to a few km. The train is tens to hundreds of km long.

**Heating per piece.** Sutton-Graves: q ∝ √(ρ / r_n) v³. Small pieces have small nose radii and heat faster; they also have little mass to soak it up. Thin aluminium melts (933 K) and is blown off at about 1-2 MJ/kg, so plating and radiators burn out. Dense lumps with high-melting metals, and pieces with a lot of mass behind a blunt face, survive. In real large re-entries about 10-40% of the dry mass reaches the ground. **Dark flight:** below about 3 km/s a piece stops glowing and falls dark at its terminal speed, so the survivors land unseen.

**What you see.**

| From | Look |
|---|---|
| Close (within a km) | Tumbling chunks: the hull kit's own geometry with glowing edges (blackbody by skin temperature), molten droplets streaming off the lee, each piece in its own small shock glow (`reentrymath.ts shockShell` at its own size). Sparks of burning-off metal. The trail behind her is incandescent near and smoky further back. |
| From the ground | A slow procession of separate fireballs crossing a large part of the sky in 30-90 s, each with a short bright head and a tail. They break into more, the small ones fade first, the leaders last. A smoke and dust trail stays behind, lit by the sun long after (very visible at twilight). |
| From orbit | A bright, slowly moving streak with beads along it against the planet's night side, and the wake glow fading behind. By day, a faint grey trail. |

## 5. Stages

Each stage is one agent job (plus a browser pass by the main session, since agents cannot see renders). Line counts are estimates. Budgets assume the owner's M-series Mac at 1440p, 120 fps desktop. Phones are capped by `render/membudget.ts` (450 MB) and get halved particle and fragment counts.

### D0: Hit records (sim only, about 450 lines)

The marks a ship carries, as data. Pure and DOM-free.

- New `sim/hitmarks.ts`: a `Mark` is `{ kind, part, at (ship axes), n (outward normal), size (m), energy (J), t, glow? }`. Kinds: `scorch`, `dent`, `hole` (slug), `cut` (a laser slot: two end points), `pits` (canister), `heat` (a face over its limit in air), `gone` (a cell cut away: part and cell index), `patch` (a repaired spot).
- Points come from the hull spheres (`sim/hulls.ts`): the struck sphere's centre pushed out along the blow's normal to the sphere's surface. That needs no model, so it works for every class.
- Made by `collision.ts` (has `at`, `speed`), `shiphit.ts`, `ringhit.ts`, `combat.ts` (seeded point near the part's layout position, from `landsOn`; laser cells become `cut` and then `gone` per cell lost, from `ARMOUR.cells`), `surface.ts` hard landings (on the drive skirt and legs) and `airflight.ts` heat damage per face.
- Each ship keeps at most 64 marks. Merge nearby small ones, keep the worst.
- **Repairs:** a part repaired to full (`partRepairCost`, station services) clears its marks and leaves `patch` marks. A partial hull repair clears the oldest marks in proportion.
- **Save** v15: `marks` on fleet ships and on loose NPCs (in `npcs`), about 1 kB a ship at most. Old saves load clean. The hulk is not saved, as today.
- Tests: the same fight at two frame steps gives the same marks; repairs clear the right ones; save round trip; the marks' parts agree with the `HitReport`.
- Hook: `space.damage.marks()`, `space.damage.mark(kind, part)`.

**Built 2026-12-14** (`sim/hitmarks.ts`, tests `sim/hitmarks.test.ts` and one in `sim/npcloose.test.ts`). As planned, with these details and changes:

- A `Mark` also carries `harm` (the hull figure it stands for: the cap keeps the worst by it), `cool` (its cooling constant, so its glow is a function of the mark alone), `depth` (dent), `cell` (gone), `face` (heat), `was` (patch) and `hits` (marks merged into it). Kind `scorch` is also a scuff: a blow under 2 cm of crush (`DENT_MIN`). Dents are d = E / 20 MN, across the chord of that cap on the struck sphere.
- A mark's part is the report's worst placed part (so it agrees with the `HitReport`), else the nearest. Heat on her belly and sides is on `structure`.
- Merging: nearby marks of a kind on a part (closer than half their sizes; heat by face and side) become one, energy, harm and depth added. Two slug holes that close become one ragged hole. Over 64: oldest patches go, then close pairs merge, then the least harmful go (cells gone last).
- Repairs: one rule for every repair (`repairMarks(before, after)`, called from station services and `space.damage.repair`): a part made whole mends all its marks; a part partly repaired mends its oldest marks in proportion to the damage made good. Mended marks become patches (`weathered()`: 1 − e^(−age / 120 days)).
- Weapons: lasers grow one `cut` per part while the beam stays on it (5 s), by the cells' share cut along the part's span (`ARMOUR.size` × her length); every hit that crosses a cell boundary adds a `gone` mark per cell (not for the structure). Marks face the shooter when the target's attitude is known (NPCs: `LooseShip.attitude`; the hulk only if `h.q` is set, else a seeded side). A drone at the player pits her radiators on the side it came from.
- Air: `skinStepAll` now also returns `perFace` heat damage; each face over its limit grows one `heat` mark (sides: one each way). Legs torn off by the air leave a scuff at her stern.
- Landings: a hard landing, a rebound off a small rock and a crash dent her stern rim (tail-first) or her bow (nose-first clamp crash), energy ½ M v².
- Ring ice: `RingSweep` gains `face` (the struck side, energy-weighted) and each `RingContact` its `sphere` and `n`: a dent per piece, pits on the windward face for the fine ice.
- **Save size:** about 60-90 bytes a mark packed, so up to about 5 kB for a ship with all 64, not 1 kB (most ships carry a handful).
- **D1 texture layout** (`packMarkTexels`, 64 marks × 4 RGBA float texels, 4 kB): texel 0 `at.xyz, size`; texel 1 `n.xyz, kind + 16 × part`; texel 2 `to.xyz` (a cut's far end, else `at`), depth / cell / face index; texel 3 glow now (K, 0 when under 650 K), weathering, harm, hits. Kind 15 is an empty slot.
- **Found:** the Packet's hull spheres (`collision.ts HULL`) have no radiator wings (her radiators are on booms), so her radiator marks sit on her body at the radiators' place; D1 should draw radiator marks by `part` and `cell` on the radiator geometry (or the Packet's hulls gain wing spheres, which would change her collisions). NPC classes have wing spheres and their radiator marks lie on the wings.
- **Not yet marked:** rover, hydro, gig and cradle-tear damage (they set `hull` directly, with no place), crushing in a giant, overload in air (the structure's look in D1 covers it), heat's crew losses, the `space.damage.hit` test hook (use `space.damage.mark`). A prize taken from an NPC does not yet take her marks into the fleet (main.ts prize code, one line: `ps.marks = l.marks.map((m) => ({ ...m }))`).
- Hooks: `space.damage.marks(id?)` (the flown ship's, or a hulk's or an NPC's by id), `space.damage.mark(kind, part)`, `space.damage.clearMarks()`.

### D1: Hull damage you can see, "especially the structure" (about 900 lines, two browser passes)

Every hull-kit material learns to draw damage, the same way on every class.

- **Part tags in the geometry.** `bake()` writes a `part` vertex attribute (one byte per vertex). A source mesh's part is its `userData.part` where the builder sets it (radiator wings, drive bell and shield, thruster clusters via `markNozzle`, the port collar, sensor mast, crew-deck ring). Otherwise it is the nearest point in the class's `PartLayout` to the mesh's bounding-box centre. That fallback is generic, so NPC kits work without edits. Radiator panels also get a `cell` index (their order along the wing), so D2 can remove them one at a time. Static attributes are fine for `release.ts`, since they are written once before upload.
- **Damage data per ship:** a small float `DataTexture` (64 marks × 4 texels, 4 kB) plus the ten part conditions. It is fed through `uniform().onObjectUpdate` from `object.userData.damage`, so pooled NPC models sharing one material each show their own damage. These textures are never passed to `release.ts`.
- **In the shader** (`hullkit.ts surface()`, `bellMaterial`, `hazardMaterial`), using the fragment's position in ship axes:
  - **scorch:** a darkened, rougher, less reflective ring that fades out over 1-3 sizes, with streaks along the blow's direction;
  - **dent:** normal bent into a dish with radial creases; coarse vertex push for big ones (hull meshes are low-poly, so most of the look is in the normals);
  - **hole:** a ragged dark cavity with petalled, bright torn metal at the lip. Drawn as a dark interior with faint frames inside, not `discard` (a single-shell hull shows nothing behind a hole);
  - **cut:** a slot along the beam's track. It glows white-yellow while hot (blackbody from `reentrymath.ts blackbodyRgb`, cooling by §4.2) and leaves a dark, beaded edge;
  - **pits:** a speckle of small holes and scorch over the canister's footprint;
  - **heat:** discoloured skin on the face that went over its limit (heat tint on bare metal, crazed tiles), keyed to `aero` faces as `reentry.ts` does;
  - **structure condition:** below about 70%, panels between frames go wavy (oil-canning) and seams open, over the whole hull and growing as it falls. This is the "structure" look the owner asked for, and it needs no marks;
  - **patch:** a fresh, cleaner plate with new fasteners, slowly weathering back over months.
- Cost when a ship has no marks: one uniform test (a loop of zero). With 64 marks on a ship filling the screen: about +0.25 ms *(budget; measure)*. Memory: 4 kB a ship, under 200 kB for 40 ships.
- Tests: part tagging on every class's template (no vertex left untagged, radiators tagged `radiators`); shader fingerprints unchanged for ground shaders; a softraster preview of a damaged Packet (`ships/softraster.ts`) is not empty and differs from a sound one.
- Browser checks: `space.combat.hulk(5)`, then lasers and slugs on her radiators, drive and crew decks. Look from 50 m and 2 km. A Packet at 30% hull after `space.damage.hit('structure', 0.7)`. A pooled NPC brig struck while two others of the same variant stay clean. Repair at a yard: marks gone, patches left. 120 fps held.
- Hooks: `space.damage.show(on)`, `space.damage.preview(part, kind)`.

**Built 2026-12-14** (`render/damagelook.ts` CPU rows and tunables, `render/damageskin.ts` atlas, per-object uniforms and the TSL look, `render/parttags.ts`; tests `damagelook.test.ts`, `damageskin.test.ts`, `parttags.test.ts`). Not yet seen in a browser. As planned, with these details and changes:

- **One shared atlas, not a texture a ship:** a float texture of 48 rows (one a ship drawn with damage) × 356 texels: the 64 marks as `packMarkTexels` lays them out, extras (count, the buckets' start and scale, structure condition, the radiator panels' span), then 32 buckets along her length holding up to 12 mark indexes each. A fragment reads its bucket and only the marks that reach it. Per-object uniforms (`onObjectUpdate`): her row (-1 when sound: the whole look is skipped on that one test), the mesh's matrix into her axes in metres, and her turn (for bending the normal). So pooled NPC clones sharing materials and geometry each show their own marks. Rows of ships not drawn in a frame go back (`flushDamage`); the atlas is uploaded only when a row changed or a mark still glows (it is packed again each frame then, so it cools exactly as `glowAt`).
- **Marks are projected:** they sit on the hull spheres, not on the model's skin, so each is cast along its normal: a surface facing it (cos > 0.12) within 12 m below or 8 m above its point takes it, by distance in the mark's plane (`damagelook.ts markGate` is the CPU mirror of the shader's gates; `damageshow.test.ts` casts every `show()` mark onto every class's model through them). The first pass allowed 3 m above: models stand up to ~5 m proud of their spheres (brig), so most of a brig's marks, and some of others', were dropped. Missing radiator panels (`gone` on `radiators`) are moved onto the model's radiator surfaces: the panels' span along her axis is measured from the model, the cell index picks the strip (one cell wide, on her side of the mark). This also fixes the Packet's radiator marks lying on her body for `gone`; her other radiator marks (cuts, holes) still draw on her body near the radiators' layout place.
- **Shading, not geometry:** dents, petals, cut beads and oil-canning bend the normal by their analytic slopes (no screen derivatives, so the code is uniform-safe for every WGSL compiler). No vertex push yet (D3).
- **Glow:** a 128-texel table of `skinEmission` (600-3,775 K) times `glowGain`, into the emissive (bloom picks it up).
- **Part tags:** `bake()` carries a builder's `userData.part` (mesh or group) and radiator surfaces into a one-byte `part` attribute; `tagParts(root, layout)` (in `buildPacket`, `buildShipModel`, `buildNpcModel`) fills the rest by nozzle marks (thruster clusters) and the nearest layout point per triangle. The shader does not read it yet (the hull-kit materials are also used by models without it); it is there for D2's panels and D4's chunks.
- **Not done:** `gone` panels are drawn black, not cut away (D2's `discard` and loose panels); bell and hazard materials take no marks; no softraster preview of damage (it cannot run TSL).
- Hooks: `space.damage.show(kind = 'all', n)` (marks on her sunlit flank, no damage done), `space.damage.view(dist?)`, `space.damage.tune({...})` (every tunable live), `space.damage.look()`.
- **Second pass (2026-12-14, after the first browser look):** `show()` (now `render/damageshow.ts`) placed every mark of a part on one point (its sphere's middle), so they merged into one and sat away from where `view()` looks; it now lays the set out round her middle on the sunlit flank, kept apart. Scorch redone as brown-black burnt paint with a sharp ragged edge in long streaks along her, blistered in its brown fringe (it was soft grey noise). Slug holes drawn 1.6x (`holeScale`) with pointed, uneven petals, shadowed roots, rough bright metal (`bareMetal`, `bareRough`: shiny metal only mirrored the black sky). Cuts: a visible slot (9 cm, wider with the mark's size) with streaked soot. Dents darken their steep sides and crease valleys (`dentShade`: bent normals alone vanish with the light behind the eye). Pits larger. Heat tint multiplies the surface (straw to blue), full on bare metal, a third on paint, and `show('heat')` is local. Patches: a slightly whiter plate, a fine dark seam and rivet heads (no bright metal). The salmon-outlined square seen on the Packet's flank is her main hatch (accent-paint surround and handrails), not a patch.
- **Third pass (2026-12-14):** dents were big pale discs with a chrome starburst (seven radial creases, bare metal on every ridge): now a soft irregular dish (ragged outline, lumpy floor) shaded mostly by the normal's tilt, three wandering folds, the paint's own roughness, a little darker at the deepest, paint chipped to bare metal at the centre; `show('dent')` makes 2-3 m dents. Heat was invisible on white paint (the temper tint, at a third strength on paint, barely moved white): paint now yellows through the middle with a darker straw-to-brown ring and blisters (`heatYellow`, `heatBrown`, `heatPaint`, `heatRing`); temper colours stay on bare metal only. The gate test now also casts `show('heat', 1)` and `show('dent', 3)`.

### D2: Pieces off, venting and sparks (about 700 lines, one browser pass)

- **Radiator panels gone:** each `gone` mark hides its panel by `cell` index (`discard` is right here: the panel is really missing). At the same moment it spawns a loose copy: a generic plate fragment in the radiator material, sized like the panel, flying off with the blow's momentum and spinning, and glowing while hot. The same goes for sensor heads, dishes and whip aerials, and for thruster quads when their part is below 20%.
- **Shards:** a shared set of 6 generic fragment shapes (bent plate, beam stub, tube, frame corner, tank segment, cable bundle) in the hull-kit materials. They are instanced (up to 512 a scene, 256 on phones). Each moves analytically: straight lines in the wreck's frame for the first minutes, then Kepler (§D4). Positions are a function of time, so warp is free.
- **Venting:** a jet from each breach of `tanks` (water: white ice cone, about 60°) or `crew` (air: thin white jet), aimed along the hole's normal. Its strength follows the real `leakRate` and the deck's pressure as it falls (§4.3). It is a camera-facing cone of a few sprites with its own small material, lit only by sunlight (dark in shadow). Optional thrust *(Q6)*.
- **Sparks:** short-lived incandescent droplets, straight lines in vacuum and falling arcs on the ground. A few at grinding hits, a spray at slug hits (§4.4).
- **Hot radiators:** already done (`radiatorHeat`). Broken loops leak their hot coolant as a glowing droplet spray.
- Budget: +0.2 ms with everything on screen, 0 otherwise; 100 kB of geometry; no lights.
- Tests: venting rate equals `leakRate` at every condition; shard positions identical at two frame steps; a panel cut is hidden and spawned once.
- Browser checks: lasers walking along the hulk's radiator wing, panels dropping off one by one; a tank breach venting in sunlight and in eclipse.

**Built 2026-12-14** (`sim/debris.ts` the physics, pure; `render/damagefx.ts` the pools; `render/damagelook.ts panelCut` and `render/damageskin.ts panelMask` the cut-out panels; main.ts `damageFxTick`, `ventTick`; tests `sim/debris.test.ts`, `render/damagefx.test.ts`). Not yet seen in a browser. As planned, with these details:

- **What throws what:** one `MarkWatch` (by the marks themselves, so every ship drawn: the flown ship, fleet ships, hulks, struck NPCs) sees each mark new or grown since the last frame, and `piecesFor` turns it into pieces: a `gone` radiator cell its panel (once ever: `MarkWatch.once`) plus a spray of hot coolant drops; a `gone` sensor or thruster cell a couple of shards (tube, corner); a slug `hole` a molten spray (60 drops, 200-2,200 m/s, 2,400-3,000 K) and 3-6 hot petals; `pits` a third of a spray; a `cut` growing a few beads of melt at the beam's end; a `dent` or `scorch` from a blow grinding sparks, shards and paint flakes (D3). Marks first seen older than 30 minutes (a load, a ship coming into view) throw nothing; younger ones throw what is still in flight (it is all closed form). `space.damage.show()`'s marks are a still picture and throw nothing.
- **Panels cut out:** radiator surfaces get a `maskNode` that discards a `gone` cell's strip on her side (the same test as D1's black strip; `panelsCut` 0 brings the black strip back). The loose panel is a thin plate the size of the cell (`RadiatorSpan` gained `h` and `mid`, measured from the model), as it hung, drifting off at 0.4-1 m/s after a laser and faster after a slug (10^-3 of its energy), turning slowly, its cut edges glowing and cooling as 1.5 mm plate.
- **Anchors:** pieces fly straight relative to her exact coasting orbit at the moment they were thrown (`elementsFromState` at the event, Kepler after), so a ship under thrust leaves them behind and nothing drifts under warp. Landed: the ground under her, with gravity, each piece gone when it falls back to where it started. NPCs: their place now (their velocity is not known here; a gap if they thrust).
- **Venting:** `ventJets` gives water from the tanks (their whole `leakRate` times the propellant aboard, shared among the tanks' breach marks by area, or one seeded place at the tanks if no mark shows where) and air from each breach of the crew deck, the deck's pressure falling as exp(-236 A t / m_air) through all its breaches (deck air 125 m^3 a crew member: the Packet's 6 t). Drawn as a flared cone (water about 60 deg across, air a thin jet), length from the flow, streaming, additive, lit only by the Sun (`sunSeen`: an eclipse by her parent or its parent; invisible in shadow).
- **Venting thrust (Q6):** `ventTick` kicks her once per game hour crossed with the closed-form impulse since the last (`ventImpulse`: water at its rate, air integrated exactly through the falling pressure, breach by breach), so the rails stay Kepler and an hour at a time equals a day at once. Only the flown ship, only coasting or burning (not docked, landed or wrecked).
- **Caps** (`FX_CAPS`, phones half): shards 512 (85 a shape), panels 64, sparks 1,024, flakes 256, jets 16, station marks 32; over a cap the oldest of a kind go. Each kind is one instanced draw, hidden when empty.
- **Gaps:** thruster quads below 20% throw nothing of their own (only their `gone` cells do); no softraster preview; NPC venting does not push them; loose pieces end after 15-20 minutes (D4 takes them on to Kepler fields); cells do not line up with the radiator tile's painted 2 m seams; a class with more than two radiator wings uses the two biggest; the privateer's radiators come out as one thick cluster (a cell cut there goes through 3.9 m of it).

### D3: Crunching (about 500 lines, one browser pass)

- From `collision.ts` and `shiphit.ts` hits: a `dent` mark sized by §4.4 (d = E / F), shards in proportion to the energy, a few sparks, a dust puff of paint flakes, and marks on the other ship too.
- **Crumpled bow or flank:** beyond about 0.5 m the hull bends inward around the struck point (vertex shader, from the mark: smooth inward push with folds across the blow direction). Below about 40% hull at that end, plating peels.
- **Camera shake** from the ship's real jolt (Δv over the crush time, §4.4), in port view and hand control, and in the orbit camera within 200 m. Never on its own timer *(Q10)*.
- **Stations:** scrape and dent marks on the station's hub where she struck, cosmetic only (stations have no damage in the sim) *(Q5)*.
- Tests: dent depth from energy; shake amplitude zero for a scrape under `SCRAPE`.
- Browser checks: the Packet nudged into High Dock's hub at 1, 3 and 5 m/s (`space.ship` set by hook), and into a hulk.

**Built 2026-12-14** (`render/shake.ts`, `render/damageskin.ts crumplePosition` and the peel look, `render/damagefx.ts` station marks, `sim/collision.ts Hit` gains the touch's place, normal, slide, `turns`, `dv` and energy; tests `render/shake.test.ts`, `sim/debris.test.ts`). Not yet seen in a browser. As planned, with these details:

- **Pieces:** the blow's dent (D0 already made it, and marks on the other ship) is seen by D2's watcher: grinding sparks (orange, 20-60 um drops, glowing well under a second), shards (one per 2 MJ, up to 24, at about 0.6 of the closing speed) and a puff of paint flakes (lit by the Sun, drifting for half a minute).
- **Crumpling:** every hull-kit material has a `positionNode`: for a ship whose row holds a dent deeper than `crumpleFrom` (0.5 m: about 2.6 m/s for a Packet) its vertices within 1.3 dent radii are pushed in along the blow (a smooth bowl, `crumpleFolds` ripples across it), in her axes and back into the mesh's frame (a per-object inverse matrix). A count of deep dents in the row's extras (texel 258) keeps it to one texel read otherwise; no lesser dent (none of D1's) is touched. Round a crumpled dent, below `peelBelow` (40%) structure, the plating peels in strips along her frames (dark gaps, torn bright edges).
- **Shake:** `joltOf(dv, closing, E)` = dv over the crush time (the dent depth over the closing speed, 0.05-0.5 s); zero under SCRAPE. The shake holds for the crush time and rings down (0.35 s) at 7 and 12 Hz, eye offset 6 cm and 0.35 deg per g (capped), a function of game time since the blow. From station hits and ship-on-ship blows; only in port view, hand control, or the orbit camera within 200 m of her. Note: with the crush force fixed at 20 MN, a Packet's jolt is about 1.8 g at any speed (F / M); a harder blow shakes longer, not harder. Small ships hit the cap.
- **Stations (Q5):** a scrape (along the slide, 1-14 m, dark smudge with bright scratches) or above 2 m/s a dent (a dark dish) as a lit decal on the hub where she struck; not on turning rings; mended after 10 days (faded over the last); not saved; up to 32.
- **Second pass (2026-12-14, after the first browser look):**
  - *Panels were long slats, not from the wings.* The loose panel had been sized from the whole radiator span (all wings' radial extent, under 1 m wide), and placed on her body flank. Now the wings are found from the model (`sim/debris.ts radiatorWings`: radiator points kept by `parttags.ts tagParts` as `userData.radPts` before `release.ts` empties the arrays, grouped by bearing round her axis, a plane fitted to each). Cells go round the wings in turn and fill each in a grid of near-square panels (`panelCell`): the Packet's two 14 m x 11 m wings hold 12 cells each, 3.5 m x 3.67 m. A `gone` radiator mark is packed as its cell (x, wing, place out along the wing, width; height and wing thickness in its third texel; the wings in texels 259-260, buckets now from 264, row 360 texels), and both the D1 look and the D2 mask cut exactly that rectangle of that wing (`panelRect`, CPU mirror `panelCut`). The loose panel is that rectangle (x along her, y out along the wing, 5 cm thick), in the radiator paint (0x2a2c2f) with its tube normals, turning at 0.03-0.3 rad/s. `space.damage.panels()` now puts its marks on the cells' own panels. Wing finding is generic; a radiator band all round a hull gives no wings and keeps D1's look.
  - *A crunch mottled the whole hull.* That was D1's oil-canning: `crunch(5)` drops structure below 70%, and the waves covered her whole hull. With `oilLocal` (default 1) the waves show only within `dentReach` of a dent (0 brings back D1's whole-hull waves). Everything a dent does (dish, creases, chips, peel, waves, vertex push) is cut off at `dentReach` = max(size/2, 0.3 m) x `crumpleReach`; the buckets now reach that far (a bucket edge could cut a push off and fold long triangles). The push is capped at `crumpleMax` (0.4 m), so coarse long triangles do not fold through the layers above them. CPU mirrors `crumplePush` and `dentTouches`; `render/crunchpanels.test.ts` checks every Packet vertex beyond reach is untouched.
  - *Sparks were static orange squares.* Sparks are now streaks: one quad each from where it was `sparkStreak` (1/30 s) ago to where it is, at least `sparkMinPx` long and `sparkPx` wide, round-ended, brightest at the head, brightness capped at `sparkMax`. How long each kind is seen is capped (`DEBRIS.sparkSeen`: slug 0.3 s, grind 0.7 s, laser 0.6 s, coolant 1.5 s).
  - *Venting:* water cone longer and brighter (`jetLength` 12, `jetGain` 1.3); the air jet as bright as water (`airGain` 1) and wider (`airHalf` 0.2).
- **Hooks (D2 and D3, `space.damage`):** `fx({...})` switches (panels, shards, sparks, flakes, vent, ventThrust, stationMarks, crumple, shake); `fxTune({...})` (sim/debris.ts `DEBRIS`, damagefx.ts `FX_LOOK`, shake.ts `SHAKE`; crumple and peel values through `tune`); `fxState()` (what is drawn, jets, deck pressure, last jolt, station marks, CPU ms); `vent('tanks', condition)` / `vent('crew', cm)`; `sparks(kind, n)`; `shards(n, closing, slug)`; `flakes(n)`; `panels(n, every)`; `crunch(speed, 'hull' | 'station' | 'hulk')`; `jolt(g)`.
- **Gaps:** hard landings and ring hits do not shake the eye (only collisions); the shake setting is a console switch (`space.damage.fx({ shake: false })`), not yet in an options panel, and not kept across reloads; low-poly hulls show the crumple only where they have vertices (most of a dent's look stays in the normals).

### D4: Breaking apart and destruction in space (about 1,000 lines, two browser passes)

The model comes apart along its parts. The same machinery serves D5 and D6.

- **Chunks:** the baked model drawn once per chunk, each draw showing only its parts (a uniform part mask; `discard` elsewhere) under its own transform. A ship has up to 10 chunks (one per part, joining small parts to their neighbours: thrusters to the hull end, sensors to the bow). Torn edges at the cuts are drawn as glowing then dark ragged rims, found from the part boundary in the `part` attribute.
- **What drives it** (§4.1): the cause of the wreck (`ship.wreckedOn`, a combat kill, a hull falling to 0), her energy stores and whether the drive is lit. **Cold:** chunks drift apart at a few m/s with the blow's momentum, the crew decks vent white, the tanks spill a slowly spreading ice and slush cloud. **Drive lit:** a white flash at the drive (a sprite whose size and brightness come from the energy, with bloom, held for its real duration and fading as it cools), fragments at hundreds of m/s, a spherical shell of glowing droplets cooling through orange to dark (§4.2), and the water cloud expanding at a few hundred m/s and thinning as 1/r².
- **A wreck field that stays.** A record `{ seed, t₀, parent body, centre-of-mass state, energy, class }`. Every fragment's own orbit follows from it (its Δv drawn from the seed), so where each piece is at any time is exact Kepler, the same at any warp, and it costs nothing when far away. Over days the field shears along the orbit into a ring arc, as real debris does.
- **Salvage:** the biggest 1-3 chunks become stand-in bodies (`wreck:<id>`, like `hulk:` and `npc:`), which the autopilot can go to. They carry what was in their part (the hold's cargo share, the drive's value as scrap). Boarding or clamping a chunk links to `sim/boarding.ts` and `capture.ts` *(later)*.
- **Save** `wrecks`: about 80 bytes each; keep the last 30 *(Q2)*.
- **NPCs:** a combat kill that drops hull to 0 (rare: "disable mostly") uses the same path. A struck NPC that drifts disabled keeps its marks from D1.
- Budget: a breaking ship adds up to 60 draws for a minute, then the chunks merge into static meshes per chunk. Fragments use D2's instanced shards. +0.4 ms at worst, 0.5 MB.
- Tests: fragment orbits are the same at two frame steps and across a save and load; the total momentum of the fragments equals the ship's; no flash when the drive is cold.
- Browser checks: wreck the Packet against High Dock (cold); kill the hulk under drive (`space.damage.blowUp(throttle)`); come back 3 days later and find the field strung along the orbit; go to the biggest chunk.

### D5: Hitting the ground (about 1,200 lines, two agents: D5a sim, D5b visuals; two browser passes)

**D5a, sim** (`sim/impact.ts`, `sim/scars.ts`):

- `impactOf(massKg, speed, angle, class, ground)` → regime (topple, crumple, crater), crush depth, crater diameter, depth and rim from pi-group scaling (§4.5), ejecta speed law, flash energy, the share of the ship that is melted, in pieces or whole.
- Material parameters by ground kind (regolith, rock, ice, sand, wet soil), read from the ground's own material (`surfaceInfo`, `worldground.ts`). Gravity is μ/R². Nothing per world.
- **Scars:** a list per body (lat, lon, crater radius, depth, rim, ejecta radius, t). It goes through one adjuster chain for both height-map grounds (`heightMapGround`, alongside `heritageAdjuster`) and generated grounds (`generatedGround` gains the same hook). Memoised grounds are rebuilt when a scar is added, and so is the drawn patch (`PatchOptions.adjust` already takes it). The crater shape reuses `heritage/geom.ts craterHeight`. Later landings feel the real crater: slopes, a rim to topple on.
- **Wreckage on the ground:** a topple leaves the whole ship lying on her side (a pose found by settling her hull spheres onto the ground: rotate about the contact edge until two more touch). A crumple leaves the heap. A crater leaves chunks in and around it (D4's chunks placed ballistically, ending on the ground; ballistic only on airless worlds, with drag where there is air).
- **Save** `scars`: about 40 bytes each, capped at 200 *(Q4)*. A wreck's lying pose is saved with the fleet entry (`fleet.ts rescue` already records where she lies).
- Tests: the calibration figure (a 14 t stage at 2.5 km/s on the Moon gives 30-40 m); the regime switch at v_c for each class; the crater pressed into the ground at exactly its centre and depth; a landing on the rim judged on the new slope; save round trip.

**D5b, visuals:**

- **Flash** (above about 2 km/s, §4.5): a sprite and a short exposure kick, brightness from the flash energy. Seen from orbit too.
- **Ejecta curtain:** GPU particles whose positions are worked out in the vertex shader from launch speed and angle: p = p₀ + v t + ½ g t². That is exact on airless worlds and warp-proof (each grain is a function of time). On worlds with air the fine fraction uses linear drag (closed form), so it billows and settles over minutes, with colour from the ground. 20,000 particles on desktop, 8,000 on phones, for the first 60 s.
- **Crater look:** the drawn patch takes the new shape at once. Fresh ejecta tone (darker or brighter than the ground by material) and rays come through the patch shader as a small list of nearby scars (up to 8 uniforms), until `docs/surfacegfx.md` S3's trace map exists and takes over. On worlds with weather it fades as S3 plans.
- **Crumple and topple:** the D3 vertex crumple, applied to the whole hull along the blow; dust burst; shards.
- Budget: 0 normally; +0.5 ms for the first minute after an impact; 0.6 MB.
- Browser checks: a Packet dropped on the Moon at 4, 30, 300 and 1,700 m/s (hooks `space.damage.drop(mps, angle)`); the same at 300 m/s on Mars (dust billows); land beside the crater the next day and walk the rim with `space.surface.eye`; reload the save, crater still there.

### D6: Break-up in the air (about 1,000 lines, one agent plus two browser passes)

- **`sim/breakup.ts`:** when `airflight.ts` ends in `wreck` by load or heat, the ship becomes N fragments (6-12 chunks from D4 and 20-60 smaller pieces from the parts list, each with mass, β, nose radius and material from §4.6). Each flies on the same power-of-two RK4 grid as `airflight.ts`, with gravity, drag (`aeroForce` with its own shape), wind (`addWind`), heating (`faceHeating`), skin temperature (`skinStep`) and ablation of melting metal (mass lost at the melt temperature). The step grid is the same, so the result is the same at any warp. Pieces that burn out vanish. Survivors fall dark, land, and become D5 scars (small ones are crater-less impact pits) plus wreckage records: a real debris footprint tens to hundreds of km long.
- Lateral spread between pieces from §4.6 (√(ρ_air / ρ_piece) V), seeded.
- **Visuals:** each piece draws with the hull kit's glow (`reentry.ts`'s hull emissive by its own skin temperature) when close, its own small shock shell when hot (`reentrymath.ts shockShell` sized to the piece), and a far glint sprite beyond a few km. A trail per piece: a short bright ionised wake (`wakeLength`) and a long faint smoke and dust ribbon (a ribbon of the last N positions, fading, lit by the sun, colour from the gas look `GAS_LOOK`). The smoke stays drawn for several minutes after.
- Camera: the view follows the largest piece (the "ship" for HUD purposes) until it lands or burns out. A key cycles the pieces.
- From the ground: `space.surface.eye` at a place under the track sees the procession. From orbit: the streak against the night side (the far glints and ribbons scale down well).
- Budget: 60 pieces at +0.5 ms during the minute or two it lasts; ribbons 64 points × 60 = small; 0 otherwise.
- Tests: β ordering (pieces with higher β end lower and further); the same footprint at two warps; total mass conserved minus ablated mass; no break-up on airless worlds (there is none to have).
- Browser checks: the Packet tumbling into Earth's air from low orbit (`space.air.entry('earth', 80)` with trim off); the same at Mars (heavy pieces reach the ground and make craters); watch from a base under the track (Holdfast Landing).

### D7: Later, not planned in detail

- Debris as a hazard: big chunks collide through `shiphit.ts` spheres; small debris as a thin medium like ring ice (`ringhit.ts`) *(Q3)*.
- Splashes and sinking at sea.
- Salvage contracts for wreck chunks and ground wreckage.
- Visible repair crews and scaffolding at yards.

## 6. Rules that apply to every stage

- **Generic from data.** Everything is driven by each world's data (gravity μ/R², air from `airOf`, ground material from `surfaceInfo`, star colour for lighting) and each class's data (length, masses, `PartLayout`, hull spheres, aero shape). There are no per-world or per-class special cases. A class without explicit part tags falls back to the nearest-layout-point rule.
- **Warp invariance.** Fragments move by Kepler or closed-form ballistics. Cooling is the exact T(t) formula. Venting follows `leakRate`. Break-up uses the airflight step grid. Flashes and ejecta are events at sim times: at high warp you see the settled result, never a skipped or doubled event.
- **No lights.** Flashes are sprites plus bloom, as in `render/combat.ts`.
- **`release.ts` rules.** Damage data lives in small textures and uniforms that are never released. The `part` and `cell` attributes are written before the first upload and never changed.
- **Save format.** v15 adds `marks` (per ship), `wrecks`, `scars`, and the lying pose of ground wrecks. Each list is capped, and old saves load without them.
- **Nothing shows people.** Crew losses stay numbers *(Q7)*.
- **Concept renders first** for the look of damaged hardware *(Q12)*.

## 7. Recommended order

1. **D0 + D1** (hit records and hull damage): the owner's "especially the structure". It is visible at once in combat, collisions and hard landings, and everything else builds on it.
2. **D2** (pieces off, venting): makes combat damage read as real hardware failing.
3. **D3** (crunching): small, and it uses D1 directly.
4. **D4** (breaking apart, wreck fields): the chunk machinery that D5 and D6 need.
5. **D5** (ground impacts and craters): crash landings are the commonest wreck.
6. **D6** (break-up in air): the biggest set piece; needs D4 and D5.

Total about 5,750 lines in 7 agent jobs and about 11 browser passes.

## 8. Owner's decisions (2026-12-14)

The owner agreed every recommendation below, except 7, which is changed: an occasional floating body may be seen near a ship that has broken apart or been holed (rare, small, at a distance, never graphic). Concept renders (12) are approved; the three renders were made on 2026-12-14 (`art/concepts/damage-hull.png`, `damage-breakup-space.png`, `damage-breakup-air.png`) and the owner liked them ("Great damage images"): D1, D4 and D6 must match them.


1. **Does caloric explode?** (a) It is inert outside the drive's heater: a ship killed cold comes apart quietly, and only a lit drive gives a flash (about 1 kt for a Packet at full thrust). (b) The tanks go off too: 26 gigatons a Packet, which would wipe out any station nearby and make every crash a catastrophe. **Recommended: (a)**, and the live inventory is 20 ms of full-thrust burn.
2. **How long do wreck fields last?** **Recommended:** forever, as real debris would. The fields shear around the orbit over weeks, the big chunks stay salvageable, and the save keeps the last 30 events.
3. **Is debris a hazard to ships?** **Recommended:** yes, but later (D7): big chunks collide like ships, small debris is a thin medium like ring ice and mostly harmless at matched speeds.
4. **Are craters permanent?** **Recommended:** yes on every world: the hole stays and its fresh colour fades with the world's weather (surfacegfx S3). Cap at 200 in the save. Crashes into sea make splashes, not craters (D7).
5. **Can stations show damage?** **Recommended:** cosmetic scrape and dent marks where a ship struck, with no effect in the sim, mended by the station's crews after about 10 days.
6. **Does venting push the ship?** **Recommended:** yes. It is real momentum but tiny (a Packet with her tanks shot through drifts about 1 m/s a day). Apply it as small impulses each game hour, so the rails stay Kepler.
7. **People?** **Decided (owner):** crew losses stay numbers, but you might get the occasional floating dead one: rarely, a single body drifts among the debris of a ship holed or broken apart (from her crew losses; seeded; small and seen at a distance, never graphic).
8. **Forgiveness:** `AIR_RULES.wreck` can already keep a ship at a sliver of hull. **Recommended:** the visuals follow whatever the rules decide; no separate setting.
9. **Repaired look:** **Recommended:** repaired spots show fresh plates and fasteners that weather back over months, so a ship's history shows.
10. **Camera shake:** **Recommended:** only from the ship's real jolt, only in port view, hand control and close orbit view, with a setting to turn it off.
11. **Brightness of flashes:** **Recommended:** physically sized (a 1 kt drive flash will wash out the screen for a moment, through auto-exposure), with no lights added.
12. **Concept renders:** **Recommended:** three renders before D1 and D4 (a damaged Packet hull close up, with cut radiators and venting; a Packet broken apart in space with an ice cloud; a break-up streak over a planet's night side from orbit). About three images of OpenAI credit.

## 9. Sources

- Holsapple, K. A. (1993), "The scaling of impact processes in planetary sciences", Annual Review of Earth and Planetary Sciences 21, 333-373; and Holsapple's crater-scaling material tables (dry sand, wet soil, rock, ice). Housen, K. R. and Holsapple, K. A. (2011), "Ejecta from impact craters", Icarus 211, 856-875.
- Passey, Q. R. and Melosh, H. J. (1980), "Effects of atmospheric breakup on crater field formation", Icarus 42, 211-233 (lateral separation of fragments).
- Allen, H. J. and Eggers, A. J. (1958), ballistic entry: deceleration peak and the β-density relation.
- Sutton, K. and Graves, R. A. (1971) stagnation heating, as already used in `sim/aero.ts`.
- Lunar impact flash luminous efficiency of about 10⁻³: published lunar impact-flash monitoring studies *(check the speed dependence)*.
- Orbital photographs of spent-stage impact craters on the Moon (about 30-40 m), for calibration.
- Choked-flow mass rate for venting: standard gas dynamics. Radiative cooling: Stefan-Boltzmann.
