# Ancient megastructures at far stars: plan (an easter egg)

Status 2026-12-13: **plan only, nothing built.** Owner's brief: "alien megastructures near far away stars that people may never see". Part of the easter eggs (`docs/eastereggs.md`). Everything below is a proposal by Claude; the open questions (section 9) need the owner.

Assumed from the ocean-life egg (owner, 2026-12-13: "It's just there. Nothing referencing it"), pending the owner's word: **nothing in the interface mentions them.** No label, no Go to entry, no contact, no log line, no notice, no change to the star fact sheet, nothing in the manual or README.

## Summary

- **What:** a handful of very old, silent, dark structures built by someone long gone, at a few unremarkable far stars. Each obeys real physics: a ruined swarm of collectors, a mirror that pushed its star, a spinning ring habitat, a derelict at a Lagrange point, the quarried remains of a planet.
- **How rare:** about **5 sites in the 11,964-star catalogue**, chosen per saved game from about 6,900 qualifying stars, all **150-1,500 light years** away. A player who visits 20 random far stars has about a 1.5% chance of meeting one.
- **Why few will see one:** at 1 g by carrier, 150 ly costs about 10 years aboard, **150 years at home** and about 54,000 cr; 1,000 ly costs 13 years aboard, a thousand at home, about 75,000 cr. A ship alone would take hundreds of thousands of years. The cost is home time, not ship time.
- **How a patient player can notice:** only with real optics. A structure star flickers or goes missing in the sky **seen from the right other star**, while from Sol it looks exactly as the real catalogue says. Close to the system, the structure is plain to the eye.
- **What you can do:** look, fly among it, land on it or inside it with the real touchdown rules. No living aliens, no messages, no reward in the interface.
- **Stages:** M0 (sim, headless) is small; the swarm (M1) and the distant signs (M2) are the core; the ring habitat (M5) is large and waits for Rama's spinning-frame work.

Concept renders (section 8): `art/concepts/mega-swarm.png`, `mega-mirror.png`, `mega-surface.png`.

---

## 1. Ground rules

1. **Real physics only.** Every structure is built from known materials within known strength, heat and stability limits, and placed on real orbits. Caloric stays the only fiction; the builders did not need it (none of these needs a torch drive).
2. **Old and dead.** Ages of 5-100 million years. No lights, no signals, no machines answering, no writing. At most one passive or barely-working system where physics demands it (the mirror, section 2.2).
3. **No living aliens to meet** (recommended; question 1). No bodies, no remains, no art. Purpose is left unknowable.
4. **Generic, from data.** Sites and every parameter come from the star's catalogue record (luminosity, mass, temperature, age class) and a game seed. Nothing hand-made per star; no special cases in the code by star name.
5. **Original designs.** Physics concepts from the scientific literature (Dyson's collectors, a radiation-pressure stellar engine, a spun ring) are used as physics; no look or layout is taken from any book, film or game.
6. **Not at famous stars.** Never at a star with a traditional name, never at one with known exoplanets (no claims about real planets or real search targets), never within 150 ly.

## 2. The structures, with their physics

Reference star for the figures below: a K dwarf of 0.3 Suns' luminosity and 0.75 Suns' mass (typical of the pool). Everything scales from the star's record.

| | Structure | Scale | Mass | Kept stable by | Look today |
|---|---|---|---|---|---|
| A | Ruined collector swarm | Shell at ~0.5 AU, panels 10-50 km | ~10²¹-10²² kg (a few large asteroids) | Each panel on its own Kepler orbit | Dark panels, gaps, a debris haze |
| B | Stellar-engine mirror | Cap of a sphere ~1 AU across, 60° half-angle | ~4 × 10¹⁹ kg | Light pressure balances gravity; passive tile attitude; slow self-trim | A vast patchy crescent; star brighter on one side |
| C | Ring habitat | Radius 200-1,000 km, 50-150 km wide | ~10¹⁵-10¹⁶ kg | A rigid body in orbit (not round the star) | Spinning, airless, dusty floor between tall walls |
| D | Mirror ring round a planet | Orbiting mirrors in a ring | ~10¹⁶ kg | Each mirror a satellite | A dim spread-out ring; mirrors tumbling |
| E | Lagrange derelict | 2-8 km body | ~10¹³ kg | L4/L5 of a giant planet (stable) | Pitted, dust-covered, unknown purpose |
| F | Quarried planet | A belt where a planet should be | What is left of a Mars-mass world | Ordinary belt orbits | Blocks with cut faces among rubble |

Not used: a **solid ring or shell round a star.** It is dynamically unstable (a solid ring round a star drifts off-centre and hits it; a shell feels no net pull from the star inside it, so nothing holds it centred) and its hoop stress at 1 AU and 1 g spin (rim speed 1,210 km/s, needing v² = 1.5 × 10¹² J/kg against about 4 × 10⁷ J/kg for the best carbon) is some 36,000 times beyond any known material. Also not used: an **orbital ring held up by a moving mass stream** (needs active support; a derelict one would have fallen) and **jet-type stellar engines** (need a working fusion plant).

### 2.1 A: the ruined collector swarm

The most plausible megastructure: many independent collectors in orbit round a star, catching a share of its light.

- **Orbits.** At 0.5 AU round the reference star: period 149 days, orbital speed 36.5 km/s.
- **Panels.** Thin collectors 10-50 km across at about 10 kg/m² (a few mm of metal-equivalent). Light pressure: a panel of σ kg/m² feels β = σ*/σ of gravity pushed back, where σ* = L / (4π c G M) = 0.31 g/m² for this star (0.78 g/m² for the Sun). At 10 kg/m², β ≈ 3%: the panels orbit a little slower than Kepler says, which the sim includes as a reduced μ.
- **Temperature.** At 0.5 AU the flux is 1,630 W/m²; a black panel radiating from both faces sits at **346 K**, glowing at about 8 µm.
- **Coverage.** A band ±10° wide round the star's equator (17% of the sky as seen from the star) with an optical depth of 6% inside the band: **about 1% of the star's light** caught. Panel area 7 × 10²⁰ m²; mass at 10 kg/m² about 7 × 10²¹ kg, about seven Ceres-sized bodies taken apart (the quarried belt F is where it came from, when both are in one system). A complete swarm would be about 7 × 10²³ kg, two Mercuries.
- **Spacing.** With the panels in a thin radial layer, neighbours sit about s/√τ apart: **about 4 panel widths** (200 km for 50 km panels). Up close you see tens of panels, receding into the band. Relative speeds of neighbours are tiny (36.5 km/s × separation / orbit radius: about 0.5 m/s across 1,000 km), so the near field drifts gently.
- **Why it is a ruin.** Panels in many orbital planes at one radius cross each other's paths twice an orbit. While someone kept them phased, they never met. Once that stopped, the planets' pulls slowly broke the phasing, and collisions began. At 36.5 km/s × a few degrees, a collision is km/s: each one shatters panels into fragments that make more collisions (a collisional cascade). Today: surviving panels in the cleaner parts of the band, ragged gaps, broken and tumbling pieces, and a thin **debris and dust torus**.
- **Wear.** Micrometeoroids erode exposed rock on the Moon at roughly 1 mm per million years (CHECK for another star's dust). A few-mm panel 20 million years old is worn through in places: holes, lace-like edges on the oldest panels, a dark space-weathered surface.
- **Infrared excess.** The caught 1% is radiated again at about 350 K: a real infrared excess an all-sky infrared survey could flag (real searches have looked for this; the catalogue the game uses carries no infrared data, so nothing contradicts it). The dust torus adds more. The game has no infrared view, so this is flavour unless the owner wants a general thermal camera (question 6).

### 2.2 B: the stellar-engine mirror

A mirror on one side of a star reflects that side's light back; the star's light then leaves mostly one way, and the reaction pushes the star the other way. Its planets follow by gravity.

- **Hovering, not orbiting.** Each tile is a statite: light pressure balances gravity exactly when its areal density equals σ* (twice σ* for a perfect mirror, since reflection doubles the push): **about 0.6 g/m²** for a perfect mirror at this star. Both forces fall as 1/r², so the balance holds at any distance (neutral, not restoring).
- **Size and mass.** A cap at 1 AU with a 60° half-angle: area 7 × 10²² m², mass at 0.6 g/m² about **4 × 10¹⁹ kg**, one asteroid about 340 km across, rolled into foil.
- **Thrust.** With a cap of half-angle θ, F = (L / 2c) sin²θ: **1.4 × 10¹⁷ N**, accelerating the star at 1 × 10⁻¹³ m/s². Over 100 million years: 0.3 km/s, and about 50 light years moved. Real stars' motions are unaffected in the catalogue (the effect is tiny next to ordinary velocity spreads).
- **Attitude.** A tile with its centre of mass ahead of its centre of pressure is turned face-on by the light itself, like a shuttlecock: passively stable.
- **Why parts of it fell.** A tile that tarnishes reflects less and absorbs more; its push falls by up to half and it **falls into the star**. So the holes in the mirror are where tiles lost their shine and fell. Neutral balance also means the planets' tugs slowly spread the cap. To still be there after millions of years, the mirror must **still trim itself** (tilting tiles steers them like sails). This is the egg's one "still working" system: silent, slow, unpowered beyond starlight. Question 2.
- **Light.** On the open side the reflected light leaves past the star: seen along the axis, the light the cap catches (a quarter, for 60°) leaves in the mirror-image cone, so there the system is up to twice as bright (0.75 magnitudes) as the bare star. From inside the cap's cone, the star is hidden except through holes: **dimmed by 10-100 times**.

### 2.3 C: the ring habitat

A free-floating spinning hoop, open to space on its inner side, its floor held in by the spin and its air (once) by tall walls. It orbits the star like a planet; it does not encircle it.

- **Spin and size.** Floor gravity g_f = ω² R. Seeded 0.3-0.6 g (the Packet's drive is 1 g: she must be able to lift off inside; the landing autopilot fails above about 0.6 g). For R = 500 km at 0.5 g: ω = 3.1 × 10⁻³ rad/s, **a turn every 33.5 minutes, floor speed 1.57 km/s**.
- **Strength.** A spun hoop's stress is ρ v² (1 + k), with k the load it carries (soil, air) per kg of structure. Carbon fibre at a 25 GPa working stress and 1,600 kg/m³ allows v ≤ 4 km/s bare, about 2.8 km/s with k = 1. So R is limited to about v² / g: 1,000 km at 0.5 g is near the edge, 500 km is comfortable.
- **Mass.** Floor 2π × 500 km × 100 km = 3 × 10¹¹ m² at about 10⁴ kg/m² (structure and soil): **3 × 10¹⁵ kg**, a 15 km asteroid.
- **Air, gone.** Walls 100 km high in 0.5 g: a nitrogen molecule needs 990 m/s straight up to clear them, and at 290 K a fair share of the gas has that. Without top-ups the air leaks over the wall tops within thousands of years. So the ring today is **airless**: a dry, dusty, sterile floor. Physics says so, which suits "dead".
- **Still turning.** Nothing in vacuum slows the spin. After 50 million years it still turns, with 0.5 g on a dead floor.
- **Light and seasons.** Its spin axis stays fixed among the stars (no torque), so as it orbits, the star's light comes in over the walls at an angle that changes through its year: seasons, and long wall shadows.
- **Ruin variant.** If the hoop failed, its pieces flew off tangentially at the floor speed and now trail round the star as arcs on their own orbits.

### 2.4 D: the mirror ring round a planet

Mirrors in orbit round a cold planet, once warming it. Each is a satellite, stable on its own. Uncontrolled for millions of years, light pressure has pumped their eccentricities and spread the ring into a faint, broad, tumbling band. The world below has frozen again. Cheap to add once A's code exists (the same panel field round a planet). Optional.

### 2.5 E: the derelict at a Lagrange point

A single object, 2-8 km, 60° ahead of or behind a gas giant on its orbit. L4 and L5 are stable for a mass ratio under 1/26 (true for any giant round a star), which is why it is still there. Surface gravity about 10⁻⁴ m/s² (hold station, land with the grapple's rules). Placed on rails as the giant's orbit shifted by 60°, as with the Jupiter Trojans egg in `docs/eastereggs.md`. Pitted, dust-covered, with long rifts showing layered inner structure (the `mega-surface` render). Purpose unknown. No way in, unless the owner wants one (question 4).

### 2.6 F: the quarried planet

Where the generated system would have a planet, there is a belt instead: rubble plus blocks with flat, cut faces and straight edges, softened by impacts and dust. The material for A or B came from here. Built from the boulder-field code (`boulderfield.ts`): only the nearest dozen become bodies. Pushable and dig-able with the grapple and mining gear like any rock, as ordinary rock (question 5).

### 2.7 Giants: the roasted ruins

Most far stars in the pool are giants (section 3). A G or K giant was a main-sequence star a few hundred million years ago; anything built then at 1 AU now sees 50-100 times the light. A black panel facing a 100-Sun star at 1 AU reaches about **1,250 K**, above aluminium's melting point (933 K). So at giants: the inner structures are slag and vapour, the swarm survives only far out, and the dust torus is hot. That gives a physical reason for "abandoned" without inventing a story.

## 3. Where they are

**The pool** (from `public/data/stars.json`, counted 2026-12-13): stars with no traditional name, no known exoplanets and a measured distance of 150-1,500 ly: **6,913 stars**. Of these, about 280 are F, G, K or M main-sequence dwarfs (the catalogue is brightness-limited, so far dwarfs are rare) and about 2,300 are G and K giants. Most of the rest are hot A and B stars, too short-lived (tens to hundreds of millions of years) for builders to have arisen at them: excluded.

**Rules (recommended):**
- About **5 sites per game**: one each of A, B, C and E at dwarfs (D and F join A or B in the same system where they fit), plus **one roasted ruin at a giant**. Seeded per saved game from the game's seed (like the ocean life's). Question 3.
- Weighted towards old, steady stars: K dwarfs first, then G, then early M; F dwarfs rarely (short-lived for this); giants only for ruins.
- Not within 150 ly (no short trip reaches one); not past 1,500 ly (the catalogue thins out and fares stop rising, so further adds nothing).
- Orientation: each structure's plane or axis is seeded so that **Sol is never in a dimming direction**. Seen from Earth, the star stays exactly as the real catalogue records it.

**Reaching one** (the game's carriers: 1 g, flip at the midpoint, fare from `carrierPassage` for the Packet's 1,800 t):

| Distance | Aboard | At home | Fare | Ship alone (Packet's tanks) |
|---|---|---|---|---|
| 150 ly | ~10 years | ~152 years | ~54,000 cr | ~9,000 years |
| 300 ly | 11.1 years | 302 years | 62,000 cr | ~19,000 years |
| 500 ly | 12.1 years | 502 years | 67,500 cr | ~31,000 years |
| 1,000 ly | 13.4 years | 1,002 years | 75,000 cr | ~62,000 years |

The Economy setting (half light speed) multiplies ship time a hundredfold, so in practice only Fast reaches these stars. The Go to menu lists only named stars within 25 ly; any other star is reached by picking it on the star map and setting course from its fact sheet, which already works. The real price is coming home: Sol's economy and calendar will have moved on by centuries.

## 4. Noticing one from afar (and the interface saying nothing)

Only real signals, and only in what the game already shows:

1. **A star that flickers (A).** Panels and debris crossing the line of sight dim the star by a few percent, irregularly, over hours to days. Only from directions near the swarm's band. From Sol: never (section 3). From another star near the band's plane: the sky's point for that star dims and recovers. The sky renderer (`render/sky.ts`) gets one generic input, a brightness factor per star from any structure in front of it, seen from the ship's position; nothing else changes.
2. **A star that is missing (B).** From inside the mirror's cone the star is 10-100 times fainter than the catalogue says: a hole in a familiar pattern for a player who compares the sky with the star map. From the open side it is up to 0.75 magnitudes brighter.
3. **Transits.** A big panel or the ring habitat crossing a planet's disc is real but too small to see without instruments. Not used.
4. **Infrared.** Real, but invisible without an infrared view (question 6).
5. **On arrival.** The carrier stops at the system's edge. From tens of AU: the mirror is a crescent several degrees across, obvious to the eye; the swarm is a dark, ragged band across the star's face; the ring habitat is a thin bright ellipse near a planet's orbit.

The star fact sheet keeps showing the catalogue's data. A careful player may notice that what they see does not match it; nothing says why.

## 5. What a visitor sees

**Arrival.** After 10-14 years aboard and centuries at home, the carrier comes to rest at the system's edge. The Packet undocks and flies in on her own drive (days to weeks at 1 g).

**Scale cues.**
- The swarm: the star's disc framed by dark slabs; the nearest panel kilometres away with your floodlight lost on it; neighbours shrinking to specks along the band. The truss and edge ribs give the size (the `mega-swarm` render).
- The mirror: from 1 AU off, it fills a third of the sky. Close in, the tiles (hundreds of metres each, hexagonal) and the gaps where tiles fell. Behind it: darkness and stars.
- The ring: walls rising 100 km, the floor curving up and away on both sides, the far side of the hoop a thin line overhead, all turning once every half hour.
- The Lagrange derelict: a horizon close enough to see curve, craters on every scale, a rift exposing layers (the `mega-surface` render).

**Lighting.** One light, the star, in its colour (`temperatureColour`), as for every generated system. Collectors are near-black (albedo ~0.05): seen from the dark side they are silhouettes; their sunward faces show only near the star's direction. The mirror is the one bright structure: its reflected light lights everything on the open side a second time (a second, broad light source). No lights of their own. Shadows from the existing shadow code (`render/shadows.ts`) near the ship.

**Rendering at real scale.** The game already renders a 112 m ship and a 40 AU orbit in one scene (float64 sim, camera-relative placement, logarithmic depth). The new parts:
- **Swarm far field:** a shell shader, not geometry: optical depth from the band's analytic density times a hashed gap pattern, drawn as dimming in front of the star and faint lit faces beyond it. Plus GPU sprites for panels within about 10⁵ km (like the ring field's sprites, `render/ringfield.ts`).
- **Swarm near field:** panels from a PCG hash per cell on exact Kepler orbits (as `sim/ringfield.ts` does for ring pieces): positions a pure function of time, warp-invariant, nothing stored. Instanced meshes within about 2,000 km, a few hundred at most; a damaged-edge variant and a tumbling spin per panel.
- **Mirror:** one curved mesh per LOD ring, tiles in the shader (hex grid, tile presence and tarnish from a hash), never per-tile geometry except within a few km of the eye.
- **Ring habitat:** the hoop as curved patches with LOD by distance (like the planet patches); the floor ground from the generic ground code (an airless, dusty style); the spinning-frame flight from Rama's `sim/spinhab.ts`.
- **Budgets (recommended):** desktop at most 48 MB of GPU memory and 2 ms a frame when shown; phones 16 MB and 1.5 ms, with half the instance counts. Every texture and mesh registers with `render/membudget.ts` so it is evicted when the player leaves. Nothing is built or loaded until the player is in that system. Memory when absent: none.

## 6. Interactions (all with existing rules)

- **Fly among them, hold station:** the autopilot can't target them (no label, no Go to entry); hand flying, or Go to a nearby planet and fly the rest by hand. Recommended (question 7).
- **Land on parts:** panels, the derelict, quarried blocks: the existing touchdown rules against the moving part. Panels and blocks are small bodies with almost no gravity: the grapple's clamp rules apply (`grapple.ts`), so the Packet can clamp a panel's edge.
- **Inside the ring habitat:** fly over the wall at floor speed, settle onto the dead floor in 0.3-0.6 g, walk the camera on the ground (`surface.eye`). Coriolis and spinward drift as in Rama.
- **Collisions:** hitting a panel or the hoop at speed damages the ship as hitting a station does.
- **Salvage:** none recommended (it would need a name, a price and a market line, all of which reference the egg). Quarried blocks stay ordinary rock (question 5).

## 7. Stages

| Stage | What | Size | Risks |
|---|---|---|---|
| **M0** | `sim/megastructure.ts`, headless: pool rules, seeding, records per site (kind, star, orbit, orientation, figures from section 2), Sol-never-dimmed check; a hook into `buildStarSystem` that adds structure bodies or replaces a planet with a belt; console hooks `space.mega` only. Tests: deterministic, pool rules, no named or planet-host stars, orientation. | Small | Changing generated systems must not disturb saves of systems already visited (only egg stars change; check). |
| **M1** | Swarm A: far-field shell shader, sprites, near-field instanced panels on Kepler rails, tumbling, collisions, clamping. | Medium-large | Log depth with huge thin panels; overdraw on phones; making 1% coverage look like something from afar. |
| **M2** | Distant signs: per-star brightness factor in `render/sky.ts` from A and B, seen from the ship's position. | Small-medium | Subtle to the point of invisible; must not cost the sky any fps. |
| **M3** | Mirror B: curved shell, hex tiles, holes, second light on the open side. | Medium | A second light source in a renderer built for one. |
| **M4** | Derelict E and quarry F (reusing boulder fields and the rock models); mirror ring D optional. | Small-medium | Models must read as unfamiliar engineering, not as human hull kit. |
| **M5** | Ring habitat C: exterior LOD, spinning-frame flight inside (from Rama R3), airless dusty floor. | Large | Depends on Rama R3 (`spinhab.ts`); 1.5 km/s floor speed is much harder to match than Rama's 209 m/s. |
| **M6** | Roasted ruins at giants (variants of A and C). | Small | None new. |

Suggested order: M0, M1, M2 (a complete egg already), then M4, M3, M6, M5.

## 8. Concept renders (2026-12-13)

Made with `tools/concept.mjs`; prompts in the `.txt` beside each. Original designs; the prompts name no artist, work or programme.

- **`art/concepts/mega-swarm.png`**: from just above the nearest panel, a field of dark, flat, square collectors on open truss frames recedes towards a deep orange star, which shines through a band of broken panels. The nearest panel is torn at its edges and holed; others are tilted, folded or tumbling; the far ones shrink to a dotted line along the band. A small white human ship (truss, round tanks, one drive bell, small panels) drifts above it. Notes: the mood and scale are right. The panels are far closer together than physics allows (section 2.1: neighbours are about 4 widths apart, so the game's view is sparser); the panels' foil reads crinkled and bronze where the brief says matt black; the star's surface detail is too strong for a star seen through a band of collectors from 0.5 AU.
- **`art/concepts/mega-mirror.png`**: a yellow star beside a huge concave shell of small hexagonal tiles, seen obliquely; the tiles near the star glow with its reflected light, and dark holes where tiles are missing are scattered all over; a thin bright rim; a small banded gas giant far off at lower left. Notes: the best match to its physics brief. In the game the cap is much larger relative to the star (1 AU across versus a star a few million km wide: the star would be a point beside the mirror at this scale); the image compresses that. The patchy missing-tile pattern is exactly the "tarnished tiles fell" story.
- **`art/concepts/mega-surface.png`**: low over a vast dark brown-grey surface of hexagonal cells and broken ribs, pitted with craters of every size and coated in dust, a deep rift opens on the right exposing layered trusses and conduits. A far orange star sits low over the curved horizon. A white human ship with gold foil tanks and four bells hovers at left, her floodlight a pale pool on the dust. Notes: the reference for the Lagrange derelict (E) and the ring habitat's outer hull. The curvature suggests a body of tens of km, which suits E. The rift's detail is denser than an LOD system will show; keep it as close-in detail only.

Not to copy from the renders: crowding (the swarm), the star's size (the mirror), anything that reads as decoration.

## 9. Open questions (with recommendations)

1. **Living aliens?** *Recommended: none, ever. No bodies, no messages, no artefacts with writing.*
2. **Can anything still work?** The mirror cannot exist after millions of years unless it still trims itself. *Recommended: yes for the mirror only, silent and slow (tiles slowly tilting); everything else dead.*
3. **Seed per saved game, or one universe for everyone?** Per game makes each find a discovery and stops wiki lists; one universe suits a future shared world. *Recommended: per saved game, from the game seed already saved for the ocean life.*
4. **A way into the derelict (E)?** *Recommended: no. A sealed object is the stronger egg.*
5. **Salvage or reward?** *Recommended: none, as with Rama and the ocean life. Quarried blocks may be pushed or dug as ordinary rock, paying ordinary rock prices, with nothing saying where they came from.*
6. **An infrared view?** A general thermal camera (useful for radiators and heat damage everywhere) would make the swarm's infrared excess visible without naming it. *Recommended: not for this egg; revisit if a thermal view is wanted for other reasons.*
7. **Autopilot to a structure?** Labels and Go to entries would reference it. *Recommended: no label and no entry; the player flies in by hand from a nearby planet.*
8. **How many sites, and how far?** *Recommended: 5, at 150-1,500 ly.* Fewer (2-3) makes them near-mythical; nearer (from 50 ly) makes them a 7-year, 50-year-home trip.
9. **Real stars at all?** These are real (unnamed) catalogue stars. The game already invents planets for real stars, so an invented structure is the same kind of fiction. *Recommended: yes, with the section 3 exclusions (no names, no known planets, Sol never sees a dimming).*
10. **Console hooks on the public site.** `window.space` is open there, so `space.mega` would reveal the sites to anyone who looks. *Recommended: give the hooks only with an undocumented URL switch (like `?rama`).*
