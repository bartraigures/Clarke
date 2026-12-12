# Comets: plan

Status 2026-12-12: **plan agreed with the owner (decisions below); C0 built (see the stage list); C1 next.** The owner asked (2026-12-12): "Make a plan for comets. Accurate physics including tails when closer to the sun. Accurate periods and times and sizes and materials. Good for mining!" Everything below the "Owner's words" section is a proposal by Claude. Settle the open questions with the owner before building.

## Owner's words (the only fixed requirements)

- Comets with accurate physics, including tails that grow as they near the Sun.
- Accurate periods, perihelion times, sizes and materials.
- Good for mining.
- The general rules in `CLAUDE.md` apply: real physics (caloric is the only fiction), open world (everything doable by hand), realistic hardware, and mining's physics rules in `docs/mining.md` (mass conserved, rates from physics, real milligravity, no instant actions).

## Owner's decisions (2026-12-12)

1. **Comets:** the eleven in the table below.
2. **Ore:** separate goods, because that is accurate: water, volatiles (CO2, CO, ammonia: the nitrogen source) and organics, plus the dust left over.
3. **Both:** dig raw ice and dust fast and haul it, or melt and separate on site slowly; both offered.
4. **Brightness true to life:** most comets faint, a few spectacular. No exposure aid.
5. **Non-gravitational forces: yes,** applied to the rails (JPL's A1/A2/A3).
6. **No new comets appearing:** the existing real comets are enough. C6 shrinks to comets in other star systems (later, optional).
7. **Download allowed:** comet elements and physical data from JPL's Small-Body Database.

## Why comets are worth it

- **They change with time, by real physics.** A dark, quiet rock at 5 AU becomes a body with a coma 100,000 km across and tails tens of millions of km long within a few months of perihelion, then fades again. Nothing else in the game does that.
- **They are the inner system's water and nitrogen.** Asteroids give rock and metal; comets give ice (water, CO2, CO, ammonia, methanol) and organics. Nitrogen is scarce in the inner system and habitats need it.
- **Real mining trade-offs fall out of the physics:** a comet is easiest to dig and to reach when it is far out, cold and quiet; near the Sun it is closer to the markets but blasting out gas and dust.

## The real comets (proposed starting set)

Numbers below were first written from memory. **The real values are now in `src/sim/cometdata.ts`** (fetched 2026-12-12, built by `tools/comets/build.mjs` from `tools/comets/raw/`): yearly osculating elements 2020-2070 from JPL Horizons (planets and non-gravitational forces integrated in), physical data with references from the Small-Body Database. Checked next perihelia: Encke 2027-02-10, 67P 2028-04-09, Tempel 1 2028-02-12, Hartley 2 2030-04-05, Wild 2 2029-05-14, Tempel–Tuttle 2031-05-20, Halley 2061-07-28. (Tempel 1 and Tempel–Tuttle were first written 2028-02-09 and 2031-05-18, read from element sets a year or more before perihelion; JPL's sets nearest each perihelion give 02-12 09:09 and 05-20 23:35, and so does the game.) Originally: C0 replaces every one with JPL Small-Body Database values (elements at an epoch near 2027, and physical data with sources), the way `minor.ts` was done. A dash means "look it up".

| Comet | Period | q (AU) | e | i | Nucleus | Rotation | Perihelia | Why include |
|---|---|---|---|---|---|---|---|---|
| 2P/Encke | 3.30 yr | 0.34 | 0.85 | 12° | ~4.8 km | ~11 h | 2023-10 · **~2027-02** | Shortest period; at perihelion about two months after today's date. Taurid meteors. |
| 9P/Tempel 1 | 6.0 yr (was 5.6 before Jupiter moved it) | 1.77 (was 1.54) | — | 10.5° | 7.6 × 4.9 km | 41 h | 2022-03 · **2028-02-09** | Impact crater from 2005 (egg). |
| 67P/Churyumov–Gerasimenko | 6.4 yr | 1.21 | 0.65 | 7° | two lobes, 4.1 and 2.6 km; 1.0×10¹³ kg; 0.53 g/cm³ | 12.4 h | 2021-11 · ~2028-04 | Best-measured comet; inbound now, waking up through 2027. Lander and orbiter resting on it (egg). |
| 81P/Wild 2 | 6.4 yr | 1.6 | 0.54 | 3° | 5.5 × 4.0 × 3.3 km | — | 2022-12 · ~2029-05 | Sample-return target; deep flat-floored pits. |
| 103P/Hartley 2 | 6.5 yr | 1.06 | 0.69 | 13.6° | 2.2 km peanut | 18 h | 2023-10 · ~2030 | Small and hyperactive (CO2-driven jets). |
| 19P/Borrelly | 6.8 yr | 1.3 | 0.64 | 30° | 8 × 4 km | 28 h | — | Bowling-pin shape. |
| 29P/Schwassmann–Wachmann 1 | 14.7 yr | 5.7 | 0.04 | 9° | ~60 km | — | near-circular | Always active far out; frequent outbursts. Big ice body in Jupiter–Saturn space. |
| 55P/Tempel–Tuttle | 33 yr | 0.98 | 0.91 | 162° (retrograde) | 3.6 km | — | 1998-02 · ~2031-05 | Leonid meteors. |
| 1P/Halley | ~75–76 yr | 0.59 | 0.97 | 162° (retrograde) | 15 × 8 × 8 km; ~2×10¹⁴ kg | ~2.2 d / 7.4 d (complex) | 1986-02 · **2061-07-28** | Near aphelion now (~35 AU): a long, cheap, slow trip to a famous, frozen nucleus. |
| 109P/Swift–Tuttle | 133 yr | 0.96 | 0.96 | 113° | ~26 km | — | 1992-12 · 2126-07 | Perseid meteors; large. |
| C/1995 O1 (Hale–Bopp) | ~2,400 yr | 0.91 | 0.995 | 89° | ~40–80 km | 11.4 h | 1997-04 | Huge long-period nucleus, now ~50 AU out. |

2I/Borisov (interstellar comet) is already planned in `docs/eastereggs.md` (R0) and uses the same comet code for its activity.

**Accuracy of the rails (as built in C0):** each comet's state is a blend of the Kepler states from the two yearly Horizons element sets either side of the date, with a smooth-step weight, so at each set's epoch both position and velocity are exactly JPL's and nothing jumps at a change-over. Mid-year the blend is good to tens of thousands of km (a Kepler orbit from a Sun-centred osculating set drifts that much in half a year: Jupiter's pull and the Sun's own sway about the barycentre); more round a close pass by Jupiter. Perihelion times agree with JPL's nearest set to hours. Monthly sets (about 1 MB of data in all) would cut the mid-year error about a hundredfold, if it ever matters. That carries Jupiter's pull and the outgassing forces with it. (The game otherwise holds fixed Kepler elements.) Jupiter-family comets are pushed around by Jupiter and by their own outgassing (non-gravitational forces, A1/A2/A3 in JPL's solutions), so fixed elements drift. Elements at an epoch near 2027 keep perihelion times right to about a day for the next decade. Tests check the period and the next perihelion date of each comet against JPL. The non-gravitational terms (Encke's perihelion shifts by hours per orbit) are applied too (owner): they are already inside Horizons' integrated element sets, so the blend carries them; outside 2020-2070 each comet keeps the first or last set's orbit, with no further outgassing drift.

## Physics of activity (sim/comet.ts, no rendering)

Everything is computed from the comet's distance from the Sun r, its nucleus and its make-up, deterministic in time, so time warp gives the same result.

1. **Sublimation energy balance** on each sunlit patch:
   `(1 − A) S₀ cos z / r² = ε σ T⁴ + Z(T) L`, with albedo A ≈ 0.04, S₀ = 1361 W/m², latent heat L = 2.8 MJ/kg for water ice, and the sublimation flux `Z(T) = P_v(T) √(m / 2πkT)`, `P_v = 3.56×10¹² Pa · exp(−6141.7 K / T)`. At 1 AU under the Sun's direct light this gives about 0.4 g/m²/s of water.
2. **Which ices drive it:** water turns on inside about 3 AU; CO2 out to about 10 AU; CO further still (29P, Hale–Bopp far out). Each comet has an active fraction of its surface (Halley about 10–20%, 67P a few %, Hartley 2 effectively over 100% from icy grains in its coma).
3. **Production rates** Q(r) for water, CO2 and CO (molecules/s), summed over the nucleus. Checks: Halley about 10³⁰ /s near 1 AU, 67P of order 10²⁸ /s at perihelion.
4. **Dust production** from a dust-to-gas mass ratio (about 1 to 4), with a power-law size distribution of grains from 1 µm to centimetres.
5. **Gas outflow speed** about `0.85 / √r` km/s (r in AU); **coma** by the Haser model, `n(ρ) = Q / (4π v ρ²) · e^(−ρ / ℓ)`, with water's photo-dissociation scale length ℓ ≈ 8×10⁴ km × r².
6. **Brightness** of the coma and tails comes from the same numbers (dust scattering of sunlight, gas fluorescence), not a hand-tuned magnitude.
7. **Mass loss:** the nucleus loses roughly 0.1% of its mass per perihelion passage. Tracked in the save; slow enough to be flavour, not gameplay.

## Tails (physics, then pictures)

**Dust tail: computed, not faked.** Each grain feels the Sun's gravity reduced by radiation pressure, β = F_rad / F_grav ≈ 0.57 / (ρ[g/cm³] · s[µm]). A grain therefore flies its own Kepler orbit around the Sun with μ' = μ(1 − β), starting at the nucleus with its ejection velocity. `kepler.ts` already does this. Sampling grains by size (syndynes) and by release time (synchrones) gives the real dust tail: broad, curved, lagging behind the comet in its orbital plane, yellow-white, brightest seen at high phase angle, and even an anti-tail when seen edge-on. Large grains stay along the orbit as the debris trail that makes meteor showers.

**Ion tail:** ionised gas (CO⁺ glows blue) carried by the solar wind at about 400 km/s. It points straight away from the Sun, tilted back by a few degrees: `tan α = v_comet⊥ / v_wind`. Thin, straight, streaky, 10⁷–10⁸ km long. Disconnection events (the tail snapping off) are a later extra.

**Seen from inside:** a tail is extremely thin gas and dust. Flown into, it vanishes; it is visible only from far off. The renderer gets this right by using physical densities, not by special cases.

### Rendering (render/comet.ts)

- **Far (from Earth or across the system):** tails drawn as real 3D volumes in world space (so parallax is right), using the camera-relative placement and log depth that already handle 40 AU scenes. Dust tail from a few thousand sampled grain positions turned into a ray-marched or splatted volume; ion tail as a streaked cone. HDR and bloom (`fx.ts`) handle the brightness range.
- **Middle (coma, 10–100,000 km):** a spherical glow from the Haser density, slightly offset sunward, similar to the atmosphere rims in `fx.ts`.
- **Close (the nucleus):** a very dark, rough body (albedo 0.04): a black crust with bright patches of exposed ice in fresh cliffs and pits; dust and gas jets rising from sunlit active spots, switching off at night as the nucleus turns. Grain particles drifting by the ship.
- **Performance:** grain positions are recomputed only when the comet has moved appreciably (minutes to hours of game time), in a worker if needed. Target: no fps loss with one bright comet on screen.
- **Concept renders first** (`tools/concept.mjs`): a nucleus close-up with jets, and a Packet holding station near an active nucleus.

## The nucleus: shape, ground and landing

- **Shapes:** `rockshape.ts` has triaxial shapes; comets need a **two-lobe shape** (67P, Hartley 2, Borrelly) and real sizes. Real shape models exist but are large downloads; proposal: a procedural two-lobe shape tuned to the published dimensions.
- **Milligravity:** 67P's GM is about 670 m³/s²; surface gravity about 2×10⁻⁴ m/s² and escape speed under 1 m/s. Landing uses the asteroid landing of mining stage 1b (`rockground.ts`, `rockpilot.ts`, `ANCHOR` rules in `landings.ts`). A ship that lands without anchoring bounces; anchors must hold.
- **Surface material:** very weak and porous (70–80% empty space, strength of order kPa or less) over hard sintered patches. Easy to dig; hard to anchor in loose ground.
- **Gas pressure on the ship:** near an active nucleus, outflowing gas gives a small real push away from the comet. Tiny, but the autopilot's station-holding must cope with it.

## Mining comets

**What a comet is made of** (by mass, typical; per-comet values in C0): refractory dust (silicates such as olivine and pyroxene, iron sulfides, carbon-rich organics) about 50–80%; water ice most of the rest; CO2 and CO a few to 20% of the water; ammonia, methanol, HCN and others below 1%. Density 0.4–0.6 g/cm³.

**Owner: separate goods.** Raw comet ore (`cometore`, ice and dust as dug) for refineries, and, from on-site separation, `water` (exists), `volatiles` (CO2, CO, ammonia: nitrogen for habitats) and `organics`. A new rock type `I` (icy) in `mining.ts`, with its own entries in `DIG_ENERGY`, `CRUSH_ENERGY` and composition. The ice-rich outer bodies (Pluto, Haumea and others, now `C`) could move to `I` too.

**Rates from physics, with the current formula** `rate = η P / (e_dig / grade + e_crush + g h)`:
- Raw comet material is soft: e_dig of order 1 kJ/kg, crushing near zero, lifting nothing in milligravity. At 300 kW that is about 100 kg/s, the Packet's 300 t hold full in under an hour. Realistic, and it means comet mining is limited by hauling, not digging: a natural fit for the 1,000 t ore containers (mining stage 1e).
- If the ore is to be sold as water, melting and separating it on site costs about 0.6 MJ/kg (warming from ~100 K, melting) and the rate falls to well under a tonne an hour on 300 kW. So: dig raw and haul a lot, or refine on site and haul little. Owner: both, as gear options.

**Where and when to mine (the physics makes the game):**
- **Far out (beyond ~3 AU):** cold, quiet, safe to land; but long trips and low Sun for any solar systems.
- **Near perihelion:** close to markets but active: gas and dust in the way, the ground changing, jets that can switch on under the ship as the nucleus turns, and digging exposes fresh ice that starts sublimating itself.
- **Moving a comet** with the nose grapple (mining stage 1d): with the Packet's full tanks, a 10¹³ kg nucleus like 67P gets only about 2 m/s of Δv. A small comet fragment or a boulder off the nucleus is a much better tow.

**Hazard: dust impacts at speed.** A ship that matches the comet's speed is safe. One that flies fast through the inner coma (within about 1,000 km near perihelion, at tens of km/s) is sandblasted: real grain densities from the dust model, impact rate = density × speed × cross-section, damage from impact energy through the existing hull damage in `collision.ts`. (A real spacecraft was damaged this way passing Halley at 68 km/s in 1986.)

## How it fits the code

| Piece | Where | Change |
|---|---|---|
| Comet bodies | `sol.ts` (`BodyKind`), new `sim/comets.ts` data like `minor.ts` | New kind `'comet'`, elements and physical data from JPL, rock `I`. Tiny sphere of influence, as for asteroids. |
| Activity | new `sim/comet.ts` | Sublimation, Q(r), dust, coma, tail geometry; pure functions with tests. |
| Tails, coma, jets | new `render/comet.ts`, `fx.ts` | Volumes in world space; settings in `space.fx` (`comets`). |
| Nucleus shape and ground | `rockshape.ts`, `rockground.ts`, `boulders.ts` | Two-lobe shapes; dark crust with ice patches. |
| Landing | `landings.ts`, `rockpilot.ts` | Already works on lumpy rocks; add gas push and loose-ground anchoring. |
| Mining | `mining.ts`, `trade.ts` | Rock type `I`; goods `cometore`, `volatiles`, `organics`; raw and refining gear; refinery buyers, balance test. |
| Hazards | `collision.ts` | Dust-impact damage from the dust model. |
| Labels and Go-to | `ui/plan.ts` | A "Comets" group; star-fact-style sheet with distance, activity, next perihelion. |
| Debug hooks | `space.comet` | `info(id)`, `activity(id)`, `view(id)`, `at(id, days)` (jump to a date for checking tails). |

## Stages

- **C0: real comets on their orbits. Done 2026-12-12.** `src/sim/comets.ts` turns `cometdata.ts` into eleven `kind: 'comet'` bodies round the Sun (GM from the mass, mean radius from the axes, both lobes for 67P, dark grey; where no rotation period is known (Wild 2, 29P, Tempel–Tuttle, Swift–Tuttle) a 15 h day is assumed). Motion: the blend above (`cometState`), applied by `System.update`, which also remakes `def.elements` from the true state whenever game time is more than an hour from their epoch (either way), and the sphere of influence with them, so the ship and autopilot code that propagates `def.elements` stays within metres of the true path (typically 2 m, worst about 2 km in a close pass by Jupiter). A comet pushed by a grappled ship (`elements0` set) leaves the true path for plain Kepler, like a moved rock. In the game: labels (`.label.comet`), a "Comets" group in Go-to, orbit lines redrawn from the current elements every 30 game days, lumpy ellipsoid nuclei (`rockshape.ts` KNOWN axes for Halley, Tempel 1, Borrelly, 67P (big lobe's proportions), Wild 2, Hartley 2; seeded shapes for the rest), landable as small bodies, autopilot rendezvous and orbit or hold station as for asteroids (Economy and Fast; Fast's 50 km surface clearance now asks only half the parking height round a body whose sphere of influence is too small for 50 km, such as Encke's 60 km), no ore yet (`rockOf` null). Debug: `space.comet.list()`, `space.comet.info(id)`. Tests (`comets.test.ts`): next perihelia against JPL within a day, every perihelion 2020-2070 against the nearest set's within 6 h, no jump in position or velocity at change-overs, refreshed elements reproduce the true state, sizes and densities sane, autopilot plans a leg from Earth orbit.
  Left for later: two-lobed shapes (C3); `nextPerihelion` beyond 2070 uses the last set's plain orbit; the orbit line is the osculating ellipse of the moment, not the true path; not yet seen in a browser.
- **C1: activity model. Done 2026-12-12** (`sim/comet.ts`, 35 tests in `sim/comet.test.ts`; sim only, not yet wired into the game). Sublimation energy balance for water, CO2 and CO (Fanale & Salvail vapour pressures) averaged over the sunlit nucleus; per-comet active fractions and dust-to-gas ratios in `COMET_ACTIVITY`, calibrated to observed production (Halley 6.9e29 water/s at 0.89 AU; 67P ~2e28 at perihelion and ~1e25 at 3.9 AU; Hartley 2 ~1e28 from 2.3 km; 29P ~2e28 CO/s at 6 AU; Hale-Bopp 1e31 water and 2e30 CO at perihelion). 67P loses ~0.2% of its mass per orbit, ~7e9 kg of it water. Dust in 8 size bins from 1 µm to 1 cm (q = 3.5), with radiation pressure β and Whipple-type ejection speeds; Haser gas coma; Afρ (67P ~1,100 cm at perihelion); a physical magnitude that matches Halley's law and Hale-Bopp's −0.8 (JPL's M1/K1 for Jupiter-family comets are small-aperture laws, 2–5 mag too faint for the whole coma). Everything is a pure function of time and inputs.
  - **For the renderer (C2):** `production(id, rAU)` (cheap; make the first call at load, which builds a shared table in ~0.1 s); `sampleDustTail(id, stateAt, tNow, {n, maxAge, synchrones})` gives grain positions (Kepler with μ(1−β)) and weights (cross-section, m²); brightness = weight × `DUST_ALBEDO` × phase × S₀/r². Call it when the comet has moved appreciably (~3–5 ms for 2,000 grains), not every frame. `ionTail(pos, vel, production)` gives the direction (solar wind aberrated, a few degrees), length (~3e7 km) and ion rate; `gasDensity`, `haserColumn` and `comaRadius` size the coma; `dustBins(...).apex` sizes the dust coma; `modelMagnitude` and `afrho` give brightness. `cometState(id, t)` is a continuous heliocentric path from the yearly JPL rows, for when the game's rails are not to hand.
  - **For hazards (C5):** `dustAt(id, rAU, distance)` gives the dust mass flux (kg/m²/s), mass density (kg/m³) and grain number density per size bin, with grain speeds. Impact rate = density × relative speed × cross-section. Valid near the nucleus (well inside the apex distance, thousands of km); the tail itself is in `sampleDustTail`.
  - **For mining (C4):** `massLossPerOrbit`, `nucleusArea`, `nucleusRadius`, `largestGrain` (what the gas can lift: the same physics as the gas push on a landed ship).
  - Uncertain: CO2 and CO fractions for most comets (order-of-magnitude literature values); the photo lifetimes (±50%); 29P's CO rate (1–5e28 in the literature); Encke, Borrelly, Wild 2, Tempel 1 production (approximate); Tempel–Tuttle and Swift–Tuttle have generic values. Gas emission bands are not in the magnitude.
- **C2: tails, coma and jets** in the renderer, with concept renders first and a browser pass (budget two passes, as for every graphics job). The largest job.
- **C3: nucleus close-up and landing:** two-lobe shapes, dark crust and ice, gas push, anchoring.
- **C4: mining comets:** rock type, ore, rates, refineries, balance test against trading and asteroid mining.
- **C5: hazards:** dust impacts, outbursts (29P), active ground under a landed ship.
- **C6: comets in other star systems** (later, optional): generated comets in generated systems. No new comets appear in Sol (owner). Optional: meteor showers when Earth crosses a debris trail.
- **C7: eggs** (with `docs/eastereggs.md`): the lander and orbiter resting on 67P, the impact crater on Tempel 1, Halley's return in 2061.

Order: C0 and C1 can run in parallel; C2 needs both. C4 can come straight after C1 if mining matters more than looks.

## Open questions for the owner

All seven settled on 2026-12-12; see "Owner's decisions" above.
