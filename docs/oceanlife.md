# Life under the ice: plan (an easter egg)

Status 2026-12-13: **stage L0 built (sim only, headless, console hooks; section 11).** Owner's brief: "weird underwater life that is extremely weird looking and elusive", then "Subtle, sparse and gelatinous!"; on the renders: "Lovely sea creature renders".

**Owner's decision (2026-12-13): "And don't mention the life anywhere in the interface. It's just there. Nothing referencing it".** So nothing surfaces it to the player: no logbook, no sighting messages or log lines, no science buyer or payments, no photograph or sample rules, no naming, no sonar labels or contact names, nothing in the HUD, panels, market, manual or save-game text. The creatures simply exist in the water and behave (light-shy, glow set off by the wake, drifting; on sonar at most unlabelled raw echoes) and can be seen by a patient player. Sections 5.2-5.4 and the gameplay parts of 7-9 are **dropped**; the `space.life` hooks are for the console only. The open questions' other recommendations (section 9) are taken as **provisional defaults pending the owner**: seed per saved game, about 50% of habitable oceans alive, the giant untouchable, never harmful. Part of the easter eggs (`docs/eastereggs.md`); builds on the oceans plan (`docs/oceans.md`, stages O0-O8).

**Note:** the oceans plan's question 4 ("no visible life", agreed 2026-12-13) stands for the oceans as built. This egg is a deliberate, bounded exception: most oceans stay barren, nothing in the game says life exists, and the player finds it only by looking.

## Summary

- **What:** in a few of the ice-covered oceans, life. Sparse, slow, mostly tiny, gelatinous and translucent, with no eyes and no teeth. Pale filament tufts and mats on warm vents and in brine channels of the ice ceiling; small glassy drifters in the water; and, very rarely, a ghostly veil-like giant several metres across.
- **Why so sparse:** a dark ocean runs on chemistry alone: hydrogen from warm rock, and oxidants made by radiation in the surface ice and carried down. Published estimates for Europa's whole ocean run from about a hundred to about a hundred thousand tonnes of carbon, for Enceladus about a whale's worth. Earth's ocean holds a few milligrams of carbon per cubic metre; Europa's, at best, about a hundred-thousandth of that.
- **Why elusive:** they live in total darkness and shun light. With the floodlights on you see empty water. Dim the lamps, stop the pump, wait: faint cold blue-green pulses appear at the edge of sight. Swing a lamp at them and the lights go out.
- **Generic:** every ocean in the game (Sol's moons and every generated icy world) gets its own biosphere or none, from its ocean record and a seed. No hand-made Europa creatures; Europa may turn out barren in a given game.
- **Gameplay:** none beyond seeing them (owner, 2026-12-13). The earlier proposal (logbook, photographs and samples sold to a science buyer) is dropped.
- **Stages:** L0 sim built; L1 rendering after O3; L2 and L4 after O4 (smack in play); L3 dropped.

Concept renders (section 10): `art/concepts/oceanlife-edge.png` (a giant at the edge of dimmed lamps), `oceanlife-vent.png` (a vent with filament colonies and drifters), `oceanlife-plates.png` (six body plans, specimen plate).

---

## 1. Physics first: the energy budget

### 1.1 No sunlight, so chemistry

Under kilometres of ice no light arrives. Any life must run on **chemical disequilibrium**: a reductant meeting an oxidant. Two sources are known for these oceans:

1. **Rock-water reactions at the floor.** Water circulating through hot rock (serpentinisation, hydrothermal vents) releases hydrogen (H₂) and reduced compounds. With dissolved CO₂, H₂ feeds **methanogenesis**: CO₂ + 4 H₂ → CH₄ + 2 H₂O. On Earth this feeds vent microbes with no sunlight at all.
2. **Oxidants from the surface ice.** Charged particles from a giant planet's magnetosphere split water ice at the surface into O₂, H₂O₂ and other oxidants (radiolysis). If the shell overturns or melts through, they reach the ocean, where they can burn the floor's reductants (aerobic-like metabolism: far more energy per mole).

### 1.2 Published orders of magnitude

| | Source | What | Figure |
|---|---|---|---|
| Enceladus | Waite et al. 2017, *Science* 356:155 (Cassini mass spectrometer) | H₂ in the plume, 0.4-1.4% by volume; H₂ out of the ocean | about 3 × 10⁹ mol a year (confirmed only via a Cassini habitability summary of the paper; the range CHECK); methanogenesis there yields roughly 50-120 kJ per mol CH₄ (CHECK) |
| Enceladus | Affholder et al. 2022, *Planetary Science Journal* 3(12) (doi 10.3847/PSJ/aca275) | A methanogen biosphere at the floor | under 10 t of carbon ("the biomass of one single whale") |
| Europa | Chyba 2000, *Nature* 403:381; Chyba & Phillips 2001, *PNAS* 98:801 | Radiolytic oxidants and organics delivered to the ocean | 10⁷-10¹⁰ g of biomass (10-10,000 t), the upper end later corrected downward by the author (Nature's correction notice) |
| Europa | Hand, Carlson & Chyba 2007, *Astrobiology* 7:1006 | Oxidant production and delivery | delivery rate the main unknown (CHECK) |
| Europa | Greenberg 2010, *Astrobiology* 10:275 | Oxidant delivery by resurfacing, upper end | about 3 × 10¹¹ mol O₂ a year, enough for about 3 million tonnes of macrofauna at Earth-like respiration (abstract) |
| Europa | Vance et al. 2016, *Geophysical Research Letters* 43:4871 | H₂ and oxidant production | within about an order of magnitude of each other, an Earth-like ratio (CHECK) |
| Earth | Bar-On, Phillips & Milo 2018, *PNAS* 115:6506 | All life on Earth | about 550 Gt of carbon; marine about 6 Gt C |

**Worked check (the game's formula, section 4.2).** A biosphere's carrying capacity is the chemical power it can capture divided by what each kilogram of life needs just to stay alive (maintenance):

> B = ε · P / m

- P: chemical power available (flux × free energy per mole).
- ε: share captured by life, about 10%.
- m: maintenance power of cold life, about 10 W per kg of carbon near 0 °C (warm anaerobes need about 100 W/kg C; cold cuts that roughly tenfold; CHECK, after Tijhuis et al. 1993 and Price & Sowers 2004, *PNAS* 101:4631).

| | P | B (carbon) | B (wet, gelatinous at ~0.5% carbon) |
|---|---|---|---|
| Enceladus: 3 × 10⁹ mol H₂/yr → 7.5 × 10⁸ mol CH₄ × 100 kJ | 2.4 MW | **about 24 t C** | about 5,000 t |
| Europa, low (oxidants 10⁹ mol O₂/yr × 400 kJ) | 13 MW | **about 130 t C** | about 26,000 t |
| Europa, high (10¹² mol O₂/yr, Greenberg's end) | 13 GW | **about 130,000 t C** | about 26 million t |

The game (section 11) uses this formula with a seeded factor centred at a quarter (0.025-2.5), so the small moon lands under Affholder's 10 t C at the median.

The formula lands on the published spread. That is enough for a game: it is honest physics with honest uncertainty, and the uncertainty becomes the seed.

### 1.3 What that means for density

Europa's ocean holds about 2-3 × 10¹⁸ m³ (twice Earth's). Even at the high end, 130,000 t C over that volume is **about 0.05 mg C per cubic metre** on average, a hundred times sparser than Earth's ocean on average (about 5 mg C per m³); at the low end, a hundred thousand times sparser. Enceladus's 24 t C in its ~1.5 × 10¹⁶ m³ ocean is about 0.002 mg C per m³. So:

- **Sparse.** Almost all water is empty. Life gathers where the energy is: vent plumes (reductants) and the ice ceiling's brine channels (oxidants seeping down). Between them, the water column is a near desert.
- **Slow.** Near 271 K, rates are about a third to a tenth of a temperate ocean's (Q₁₀ of 2-3). Cold life pulses slowly, drifts, waits.
- **Small, mostly.** Most of the biomass is microbial: mats and films. Multicellular forms are few and small (millimetres to centimetres).
- **Gelatinous, when large.** A jelly is 95-98% water: a large body for very little carbon. On Earth, gelatinous animals dominate the food-poor midwater for exactly this reason. A 10 m veil, 5 mm thick, weighs about 500 kg wet but holds only a few kg of carbon, and its maintenance is tiny. Large and gelatinous is the cheapest way to be big in a starved ocean. That is the physical reason for the owner's "gelatinous", and it limits the giants to a few hundred (low case) to a few hundred thousand (high case) in a whole ocean if they hold 1% of the biomass.

### 1.4 Where it lives

| Region | Energy | Life |
|---|---|---|
| **Vent fields** (rock floors with `vents` > 0) | H₂, sulphide, warmth; the richest | Mats on warm rock, filament tufts on chimney flanks, the densest drifters in the plume's rise |
| **Ice ceiling, brine channels** | Oxidants from above seeping through brine channels; the ocean's upper boundary | Thin films in channels and on keels; tufts hanging from the ice; some drifters |
| **Water column** | What drifts up from vents or down from the ceiling | Rare drifters; the giants, which cruise the plume tops and the ceiling |
| **Mid-depths far from both** | Almost none | Practically nothing |

## 2. Elusive, for a physical reason

- **Adapted to total darkness.** In an ocean that has never seen light, the only light is their own. A light-sensitive surface (no eyes: eyeless photoreception, as in some Earth animals' skins) tells them something strange is near. A smack's floodlights are 20 kW each: blinding. Real deep-sea animals are damaged by submersible lights (vent shrimp retinas, Herring et al. 1999, CHECK).
- **Response to lamp light:** above a threshold irradiance they stop glowing within about a second and drift or pulse away at 0.05-0.2 m/s. With floods on, a drifter in the beam shows only as a faint glassy outline for a moment, then is gone into the dark.
- **Bioluminescence:** cold blue-green (about 470-490 nm), the colour that carries farthest in water (absorption least at blue-green; matches the oceans plan's per-channel absorption). Most Earth midwater animals glow (76% of individuals observed, Martini & Haddock 2017, *Scientific Reports* 7:45750). Flashes are triggered by disturbance: the smack's bow wave and pump wake set off faint flashes along her track, as on Earth. Brightness of order 10⁹-10¹¹ photons per flash (CHECK): visible to a dark-adapted low-light camera at a few tens of metres in clear water, never at floodlight range when the floods are on.
- **Acoustically faint.** Jellies are nearly the density of water, so they barely reflect sound. Small ones are invisible to sonar. Only the giants (and colonies with mineral or gas inclusions) give faint, smeared echoes at 100-800 m that come and go: raw, unlabelled echoes like any other (owner, 2026-12-13: nothing names them).
- **So the patient player's way (never told):** dim the lamps (dim is a general lamp level, red-filtered), stop the pump, drift, wait, and watch for pulses. Turn a lamp on them and they go dark. No warp rule and no sighting stops warp: that would give them away.

## 3. Forms: subtle, sparse, gelatinous

### 3.1 Rules

- Translucent, mostly water, ghostly. No eyes, mouths, teeth, faces, limbs or suckers. Nothing cartoonish, nothing menacing.
- Body plans are physically plausible for a viscous, cold, dark, low-energy ocean: radial pulsing bells, undulating ribbons, colonies of repeated units, sheets, ciliated spindles, sessile tufts.
- Glow: points, lines and slow travelling waves of cold blue-green. Never bright; never more than a handful in view.
- The look follows `oceanlife-plates.png`.

### 3.2 Six body plans (parameterised)

| Plan | Look (plate number) | Size | Moves | Lives |
|---|---|---|---|---|
| **Bell** | Radial dome, 4-12 ribbed canals, fringe of hair-thin filaments (1) | 1 cm-40 cm; giant form 3-8 m | Slow jet pulses, period 4-20 s | Water column, plume tops |
| **Ribbon** | Flat transparent spiral, pearly edge (2) | 2 cm-1 m | Undulates, coils and uncoils | Column, near ceiling |
| **Chain** | Colony of identical clear beads on a thread (3) | 5 cm-5 m (10-200 units) | Drifts; waves pass along it | Column, plume |
| **Veil** | Thin folded sheet with a branching glowing network (4) | 10 cm; giant form 5-20 m | Billows slowly, almost passive | Ceiling and plume tops: **the giant** |
| **Spindle** | Ribbed spindle with rows of tiny glassy plates (5) | 1-15 cm | Steady glide; plate rows ripple and diffract lamp light into faint rainbows | Near vents |
| **Tuft** | Sessile filaments from a small pale base (6) | 2-30 cm | Sways in the current; filaments retract when lit | Vent flanks, ice keels |
| **Mat** (not a form, a habitat) | Pale cream and grey patchy films on rock and ice | patches 0.1-5 m | None | Warm rock, brine channel mouths |

### 3.3 Parameters per species

A species is a body plan plus a seeded parameter set:

- size (median and spread), aspect ratio, symmetry count (bells: 4-12), filament count and length ratio, unit count (chains), fold depth (veils), plate-row count (spindles)
- translucency (0.85-0.98), rim sheen, a faint body tint (grey-violet to grey-green, never saturated)
- glow pattern (points, lines, wave), glow hue (465-500 nm), pulse period (2-30 s), light threshold and dimming time
- motion: pulse period, cruise speed (0.01-0.2 m/s), depth band, region (vent, ceiling, column)
- density per region (from the biosphere budget, section 4)

A world has **1-6 species**, from the budget: a poor ocean has mats and one or two tiny drifters; a rich one has all plans, and the giant form only above a threshold budget (proposed 1,000 t C).

## 4. Generation (generic, from the ocean record)

### 4.1 Inputs

From `OceanRecord` (`sim/sol.ts`) and the body: `vents`, `floor` (rock or ice), `Tb`, `salinity`, `depth`, `shell`, `clarity`, `confidence`; from `oceanRule`: `qRadio`, `qTide` (heat through the floor); from the system: the parent (giant or star) for oxidant production.

### 4.2 The biosphere record

A new pure module `sim/oceanlife.ts`, `lifeOf(def, rec, defs, seed)` → `Biosphere | null`:

1. **Gates (barren if any fails):** confidence not `'possible'`; floor `'rock'` with `vents` > 0, or a ceiling oxidant supply (below); salinity under about 150 g/kg (proposed; brines over that are hostile to Earth life, CHECK); no gate on pressure (Earth's microbes live to about 1,100 bar, CHECK, and these are alien).
2. **Reductant power:** P_red = vents × floor heat flux × floor area × a yield (J of chemical energy per J of heat in a vent system; calibrated so Enceladus gives its published H₂ flux). Rock floors only.
3. **Oxidant power:** P_ox = surface oxidant production × delivery. Production from the parent's charged-particle environment: generic proxy from the parent's kind and mass and the moon's distance in parent radii (calibrated so Europa's falls in the published range, Ganymede's lower, Callisto's far lower); a star's own UV and cosmic rays give a small floor for planets. Delivery scales with resurfacing (the tidal share of heat) and inversely with shell thickness. CHECK and calibrate in L0.
4. **Power:** P = min(P_red, P_ox × 4) + P_red's methanogenic share (oxidants need reductants to burn; methanogenesis needs none). Budget B = ε P / m (section 1.2), with a seeded factor spread over two orders of magnitude (the real uncertainty).
5. **The spark:** a seeded roll: does life exist at all? Proposed odds 50% for a habitable ocean. **This is the main source of barren oceans.** Sol's oceans roll like any other.
6. **Species:** count from log₁₀ B; plans drawn from those the regions support; parameters seeded.
7. **Haunts:** seeded places where life gathers: the vent fields (from the floor generator, O7), the ceiling's brine fields; and for giants, one or two haunts per ocean (a plume top or a stretch of ceiling).

### 4.3 Placement (warp-invariant, cheap)

As the ring pieces (`sim/ringfield.ts`): a hash grid in the water's body-fixed frame (cells of 200 m), each cell holding a Poisson number of individuals from the local density (region and haunt). Each individual's position is analytic in time: the cell's slow current plus its own seeded drift loop. Only individuals within about 300 m of the smack become live objects with state (the light response); the rest are formulae. Taking a sample removes one from its cell (saved, like the rings' `taken`).

### 4.4 Seed

Proposed: **per saved game** (like Rama's orbit), mixed with the body id. Whether Europa lives is then a discovery in each new game, and no world is special. The alternative, a fixed seed per body, makes Sol's answers the same for everyone (easier for players comparing notes, less of a find).

## 5. Rarity (and the dropped gameplay)

### 5.1 Rarity targets (tuning goals; densities are then set within the budget)

| Find | Where | How often (lamps dim, patient) |
|---|---|---|
| Mats | Any active vent field on a living world | First visit; can't flee |
| Tufts | Vent flanks, ice keels | Most vent or keel visits |
| Small drifters (glow seen) | Vent plumes, ceiling brine fields | About 1-3 an hour in a haunt; one every few hours elsewhere |
| Medium (10 cm-1 m) | Haunts | About one per 3-5 dives |
| **The giant** | Its haunt only | **About 1 in 15-30 dives at the haunt**, only with lamps dim and the smack still; a soft sonar contact first |
| Anything, floods on | Anywhere | Glassy flickers only; never a clean photograph of a drifter |

A test checks that these targets fit within each world's budget (section 7).

### 5.2 Logbook (DROPPED, owner 2026-12-13)

A **Life** page in the fleet or contacts panel, per world: each form seen, with plan, size, where and when, sightings, first photograph, first sample. Designations are plain catalogue entries ("Europa form 3, veil"); the player may rename a form (question 3). Shown only once something is found; before that, nothing hints at life.

### 5.3 Photograph and sample (DROPPED, owner 2026-12-13)

- **Photograph:** a camera key in sub mode. A good photograph needs the form within range, in frame, and either glowing (lamps off or dim: a faint image) or lit (lamps on: a sharp image, but it goes dark and leaves within about a second, so aim first, then light). Quality from range, light and motion; the best is kept.
- **Sample:** mats and tufts with the manipulators into the sample bay (the existing sample skid). Drifters only with a **gentle sampler** (a fitted item, suction sampler on the skid; jellies tear in grabs and nets): match speed within 0.1 m/s and hold 5 s; chance of an intact specimen, else a fragment. **The giant cannot be sampled**, only photographed (or a tissue swab from a shed fragment: question 4).
- Samples must stay cold and at pressure: the bay keeps them for about 48 h, then they degrade to ordinary Specimens & Cores.

### 5.4 What they sell for, and to whom (DROPPED, owner 2026-12-13)

The **science buyer** at under-ice stations (the station's laboratory), and at stations whose market already favours specimens (`affinity`); not a market good with stock but one-off payments, like a bounty:

| Item | Proposed pay |
|---|---|
| First photograph of a form (per world) | 20,000 cr |
| First intact sample of a form | 50,000 cr |
| Further samples | 3 × the Specimens & Cores price each, falling with each sale |
| Mat cores | 5,000 cr first, then as Specimens & Cores ×1.5 |
| **First photograph of a giant** | **250,000 cr** |
| A world's first life of any kind | 100,000 cr bonus |

For scale: a smack costs about 600,000 cr; Economy to Toliman about 5,900 cr. A full find at one world (four forms photographed and sampled, plus mats) pays about 400,000 cr; a giant adds 250,000. The owner's Rama rule was "no reward: the trip is the reward"; here money is the natural science market, but it could be nil (question 5).

## 6. Rendering notes (after O3)

- **One translucent material** for all forms: fresnel rim sheen plus faint transmission tint over the near-black water (true refraction is barely visible against black and is skipped; a cheap screen-space refraction only on the giant, optional). Depth write off, premultiplied blending; few objects, so sorting is cheap.
- **Glow** as an emissive mask on vertices or strip UVs (points, lines, travelling wave from a time uniform and a per-individual phase), picked up by bloom; attenuated by the O3 water pass per channel, which keeps blue-green and kills red as it should. Dimming when lit is one uniform per individual.
- **Geometry:** bells and spindles as lathes; ribbons as strips twisted in the vertex shader; chains as instanced spheres on a curve; veils as a displaced plane with a vein texture (one 256² texture shared); tufts and fringes as line segments waved in the vertex shader. All animation in the vertex shader from time and phase: no CPU per frame beyond the light response.
- **Count:** never more than 6 forms drawn at once (the near field picks the nearest glowing or lit ones); a giant counts as three. Mats are decals on the O3 floor and ceiling patches.
- **Budget:** under 0.3 ms desktop, 0.4 ms phone (half the filaments); textures under 1 MB, registered with `membudget.ts`.
- **Lighting:** the forms are lit only by the smack's lamps and their own glow (the oceans plan's rule: every lit pixel has a source). Lamp light shows the glassy body; darkness shows only the glow.

## 7. Hooks and tests (as planned; what was built is in section 11)

- **Hooks** `space.life`: `info(body)` (gates, power, budget, spark, species), `species(body)`, `haunts(body)`, `near()` (live individuals and their state), `show(plan, params?)` (a specimen 5 m in front of the camera for art checks, with lamps dim or full), `lamp('off'|'dim'|'full')`, `log()`, `photo()`, `sample()`, `force(on)` (pretend the spark succeeded, for testing; undocumented).
- **Headless tests:**
  - Determinism: the same seed gives the same biosphere; a different game seed can differ.
  - Budget: summed biomass of placed individuals (expected over the ocean) never exceeds B.
  - Gates: frozen, `possible`, ice-floored and oxidant-poor oceans are barren; Sol's figures fall in the published ranges (Enceladus tonnes to tens of tonnes C; Europa 10²-10⁵ t C).
  - **No Sol special case:** a test that `oceanlife.ts` contains no body ids or names (as the generic-worlds rule demands).
  - Rarity: a Monte Carlo of simulated dives meets the targets of 5.1 within a factor of two.
  - Warp invariance: positions at ×1 and ×10 match.
  - Light response: a lit individual stops glowing within its dimming time and moves away.

## 8. Stages

| Stage | What | Size | Needs |
|---|---|---|---|
| L0 | `sim/oceanlife.ts`: gates, budget, spark, species, haunts, hash-grid placement; tests; hook `info` | ~500 lines | O0 (done) |
| L1 | Rendering of the six plans and mats; `show()` specimen viewer; one browser pass against `oceanlife-plates.png` and a second | ~700 | **O3** (underwater pass, lamps) |
| L2 | Near field, light response, glow-on-disturbance, lamp dim level, soft sonar contacts | ~500 | O4 (smack in play) |
| L3 | ~~Logbook, photograph, gentle sampler item, science buyer~~ DROPPED (owner, 2026-12-13: nothing in the interface refers to the life) | — | — |
| L4 | The giant: haunts, behaviour, its own browser pass against `oceanlife-edge.png` | ~300 | L2 |

L0 can go to a worktree agent now with the tests as the spec. L1 and L4 need browser looks and a second pass.

## 9. Open questions (with recommendations; answered or dropped 2026-12-13: 1, 3, 5, 8 and 9 dropped by the owner's no-interface rule; 2, 4, 6, 7 taken as provisional defaults pending the owner)

1. **Confirm the exception to the oceans plan's "no visible life".** *Recommended: yes, as an egg: never announced, most oceans barren, the ocean plan's samples still read as chemistry unless the player has found life.*
2. **Seed per saved game or per body?** *Recommended: per saved game, so Europa's life is a discovery each time.*
3. **Naming:** catalogue designations only, or may the player name forms? *Recommended: designations, renamable by the player (like ships).*
4. **The giant:** photograph only, or a swab from shed tissue? *Recommended: photograph only. It stays untouchable.*
5. **Reward:** money (section 5.4), or nothing as with Rama? *Recommended: money at the science buyer, since specimens are already trade goods; first finds only pay well.*
6. **Odds of life (the spark):** *Recommended: 50% for a habitable ocean.* Lower (20%) makes a living world a real rarity across a game with many stars.
7. **Should life ever harm or hinder?** *Recommended: no. Nothing stings, fouls or attacks. Fragile life, a careful player.*
8. **A rule against harm to it?** (bumping a giant with the smack, or over-sampling a vent): *Recommended: a log line ("the form was torn") and no further sightings of that individual; no law or fine.*
9. **Warp while waiting dim and still:** *Recommended: up to ×10, stopping on a sighting.*

## 10. Concept renders (2026-12-13)

Made with `tools/concept.mjs`; prompts in the `.txt` beside each.

- **`art/concepts/oceanlife-edge.png`**: the mood reference. From over the smack's white bow (two conical viewports, a dimmed lamp throwing a weak warm cone full of marine snow, a manipulator reaching out), a huge glassy bell-and-veil drifts at the edge of the light under a faint rough ice ceiling: a broad transparent dome several metres across, seen almost only by its refraction and sheen, trailing a curtain of long hair-fine filaments, with scattered tiny points of cold blue-green along its rim. Everything else is black. Exactly the brief: subtle, ghostly, barely there. Notes: the lamp is warm (the smack's lamps should read neutral to cool in game); the giant here reads as an Earth jellyfish in outline, so the game's giant should lean to the veil plan (plate 4) or a lower, flatter bell to look less familiar.
- **`art/concepts/oceanlife-vent.png`**: a dark vent chimney on rubbly basalt, its plume shown only as grey haze and shimmer (no glow, as the oceans plan requires), lit by one beam from the left. Fine white glassy filament tufts grow from the chimney's flanks and the rocks, with pale cream mat patches at their bases. In the water: a ribbed spindle, a coiled spiral ribbon, a bead chain and a small faint bell with a cyan glow spot. Sparse and fragile. Notes: the drifters are drawn a little too bright and crisp (game: fainter, mostly glow); the marine snow in unlit water at upper right reads as stars (the oceans plan says: snow only in beams).
- **`art/concepts/oceanlife-plates.png`**: specimen plate on black, numbered 1-6: (1) a radial bell with eight ribbed canals and a fringe; (2) a flat transparent spiral ribbon with blue-green dots along it; (3) a bead chain of clear spheres, each with a cyan core; (4) a folded veil with a branching glowing network; (5) a ribbed spindle with rows of glassy plates and a glowing midline; (6) a sessile filament tuft on a pale base on rock. The reference for L1's body plans and the parameter set. Notes: the glow is denser here than it should be in the water (specimen lighting); in game, glow points are fewer and pulse.

Not to copy: anything that reads as an Earth animal species outright; bright glow; motes outside beams.

## 11. Built: L0 (2026-12-13)

`src/sim/oceanlife.ts` (pure, headless; names no world: a test checks) and `oceanlife.test.ts` (14 tests). Wiring in `main.ts`: save section `life` (only the game's seed; a new game or an old save draws a fresh one) and console hooks `space.life`. Nothing is drawn and nothing in the interface refers to it.

**The budget** (`budgetOf`): H₂ from a rock floor = `vents` × heat out of the ocean (`oceanRule` qRadio + qTide over the surface) × 0.184 mol/yr per W (calibrated: 3 × 10⁹ mol/yr for the small moon's record). Oxidant production = 1.26 × 10⁻³ mol O₂/yr per m² × (Mp / 1.898 × 10²⁷ kg)⁵ × (a / Rp / 9.4)⁻⁴ (a giant's belts; a planet gets a 10⁻⁶ floor from its star), delivered × tidal share × (20 km / shell) (calibrated: 3 × 10¹⁰ mol/yr for a 20 km shell at 9.4 parent radii with 0.78 tidal share). Aerobic-like burns min(O₂, H₂/2) at 400 kJ/mol O₂; methanogens the H₂ left at 100 kJ/mol CH₄. B = 0.1 P / (10 W/kg C) × a seeded factor 0.25 × 10^(±1). Gates: not `possible`; rock floor with vents; salinity ≤ 150 g/kg. Spark: 50%.

**Forms** (`lifeOf`): count 1-6 from log₁₀ B (`speciesCount`); a drifter first, then a tuft, then the rest seeded; distinct plans; the giant (a veil, 5-20 m) only at B ≥ 1,000 t C. Every parameter of section 3.3 seeded. Mats on every living world's haunts.

**Haunts:** 4-11 brine fields seeded under the ice plus one 5-20 km from each well; vent fields seeded (more with `vents`) plus one under a thin spot. Giants: a few tens in one brine field (the one near the last well given).

**Densities:** from the rarity targets (section 5.1): drifters per m³ so a still smack with lamps dim sees about 2 small an hour and 0.25 medium a dive (3 h) in a haunt, the current carrying water past through a disc of glow range plus the form's loop; outside haunts 15% (small) or 0.5% (medium) in the top 300 m, 0.03% / 0.001% deeper. Multicellular carbon summed over the ocean is held to 20% of B: where it would exceed that, every density is scaled down (`scale`), so poor oceans are emptier than the targets. Tufts and mats per m² so one shows within 30 m of a haunt's ice 80% / 60% of the time.

**Placement** (`lifeField`, `lifeNear`): a site's local frame (as the well's water frame); 200 m hash cells in the water, carried by a seeded current of 1.5-4 cm/s; Poisson counts per cell; each drifter on its own slow loop; positions a pure function of time (warp-invariant, tested). Sessile forms on a fixed grid on the ice and floor; giants wander their haunt in two slow loops 15-130 m under the ice.

**Behaviour:** lamps `off | dim | full` (dim = 2% power through red filters, 2 × 10⁻⁴ effective); threshold 0.01-0.3 W/m² (giants 0.3×): over it the glow falls to nothing within the dimming time (0.5-1.5 s) and it flees at 0.05-0.2 m/s; glow recovers slowly after. Glow range from 10⁹-10¹¹ photons a flash, a 0.01 m² dark-adapted camera and the water's clarity: about 14 m (1 cm) to 46 m (1 m) and 70 m (10 m) with lamps dim; under the floods a few cm form is invisible beyond about a metre. Wake flashes within a few metres of her track when she moves over 0.3 m/s or pumps. Giants keep 200 m off a lit, moving or pumping smack. Sonar: no echo under 1 m, chains with inclusions about 100 m, giants 100-800 m, half the pings.

**Monte Carlo** (the rarity test): Europa-like seeds where the budget carries the targets: small 1.5 an hour, medium 0.15-0.25 a dive, giant about 1 in 16-20 dives at its haunt, tufts in view at 80% of haunt ice visits, mats 60%.

**Figures, game seed 2028** (both alive):

| | Europa | Enceladus |
|---|---|---|
| H₂ / O₂ delivered, mol/yr | 7.8 × 10¹⁰ / 3.0 × 10¹⁰ | 3.0 × 10⁹ / 6.1 × 10⁷ |
| Power (aerobic share) | 398 MW (97%) | 3.1 MW (25%) |
| Budget, raw × factor | 3,980 × 0.062 = **248 t C** | 30.6 × 1.7 = **51 t C** |
| Forms | spindle 1.4 cm (vents), tuft 2.2 cm, chain 5.3 cm, veil 52 cm | spindle 1.5 cm (vents), tuft 5.9 cm, ribbon 9 cm |
| Giant | no (needs 1,000 t C) | no |
| Density scale (budget-bound) | 0.27 | 0.54 |
| Nearest brine field to the well | 17.6 km | 15.0 km (vent field under the thin spot 40 km) |
| Patient dive at it | 3 small in 3 h | about 0.6 small an hour (brine field), 1 an hour at the plume top over the vents |

Across 300 game seeds: Europa's budget median about 1,000 t C (100-10,000), Enceladus's about 8 t C (0.8-80); about half of each alive; a giant at Europa in about half the games where it lives (the factor above its centre). Ganymede, Titan (ice floors), Callisto and Triton (`possible`) are always barren; Mimas and Dione can live (tens of t C).

**Hooks `space.life` (console only):** `world(body)` (gates, power, budget, spark, forms, haunts), `all()`, `species(body)`, `haunts(body)`, `near(m, {well, at})` (individuals round the smack or a well's foot), `dive(hours, lamp, {well, at})` (a simulated patient dive at the well's nearest brine field), `seed(n?)`, `force(body, on)` (pretend the spark took; not saved).

**What L1 (rendering, after O3) needs:** the O3 underwater pass (per-channel absorption, lamp list with spot cones, bloom slot) to show glow and lamp-lit glass correctly; a near-field that calls `lifeNear` each frame or two around the eye (about 300 m), keeping per-individual light-response state (`lightResponse`, `litFor`) from the actual lamp cones (`lampIrradiance` along each lamp's axis); the six plan meshes from `Species` parameters (section 6) with one shared translucent material and the glow mask from `glowAt`; mats as decals on the O3 ceiling and floor patches; a specimen viewer hook for art checks against `oceanlife-plates.png`; and a way to dim the smack's lamps (`off | dim | full`) as a plain lamp control that says nothing about life. Wake flashes need her track and speed (`wakeFlash`). Sonar echoes (`sonarRange`, `sonarShows`) only if the sonar display draws raw echoes.
