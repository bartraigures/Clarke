# Saturn's rings close up: plan

Status 2026-12-12: **R1 built** (far rings from the real profile, lit and shadowed both ways; Saturn's IAU pole and oblate shape: `sim/rings.ts`, `render/rings.ts`, `tools/rings/build.mjs`, `public/data/rings_saturn.json`). **R2 built, not yet seen in a browser** (the near field: `sim/ringfield.ts`, `render/ringfield.ts`; see "R2 as built" below); Saturn's crash surface is its 1 bar spheroid (`sim/spheroid.ts`). **R3 built** (collisions with the pieces, and taking pieces with the grapple: see "R3 as built"). R4 onwards not started. The owner asked (2026-12-12) to "fly into the rings and see them as real fields of ice and rock pieces, not a flat disc" (roadmap item 7 in the project guide). `docs/eastereggs.md` adds a rare egg inside them: a small moonlet with a "propeller" gap. Everything below the "Owner's words" section is a proposal by Claude. Settle the open questions with the owner before building.

## Owner's words (the only fixed requirements)

- Fly into Saturn's rings and see them as real fields of ice and rock pieces, not a flat disc.
- An egg inside them: a small moonlet with a propeller gap, as really seen (from `docs/eastereggs.md`).
- The general rules in the project guide apply: real physics and real scale (caloric is the only fiction), open world (everything doable by hand, no scripted moments), realistic look as if photographed, about 120 fps.


### Owner's answers (2026-12-12)

1. **Realism or visibility:** real. A snowfall of ice with a few big blocks, as the rings really are.
2. **Saturn's pole and shape:** as real as possible. Use the real pole direction and the oblate shape.
3. **Other ringed planets:** yes. Build the system general; fill it for Saturn first, then Uranus, then generated giants.
4. **The egg:** real. Use the real named propeller moonlets and the real small ring moons (Pan, Daphnis, Prometheus, Pandora and the others).
5. **Real ring data:** yes, download it. On 2026-12-12 these were downloaded into `data-src/rings/` (untracked): the Voyager 2 PPS delta Sco profile at 10 km (`VG_2801`, `PS1P01`) and the Cassini UVIS 126 Tau 2005-139 profile at 10 km (`COUVIS_8001`). Also downloaded: the Cassini radio profile (`CORSS_8001`, `RSS_2005_123_X43_E_TAU_10KM`, 5.2 MB).

## What exists today

| Piece | Where | State |
|---|---|---|
| Saturn | `sim/sol.ts` | A sphere of mean radius 58,232 km (real: equatorial 60,268 km, polar 54,364 km, flattening 0.098). Pole tilted 26.73° about the system x axis (`sat()` uses `lan: 0`), not the real IAU pole direction. |
| Rings | `sim/sol.ts` `rings: { inner: 7.45e7, outer: 1.4022e8 }`; `main.ts` about line 594 | One flat `RingGeometry` (256 segments) with an **unlit** `MeshBasicMaterial` and `saturn_ring.png` (8192 × 500 RGBA, Solar System Scope, CC BY 4.0) mapped across its width. No shadows either way, no lighting, no difference between the lit and unlit face. Only Saturn has rings. |
| Saturn's moons | `sim/sol.ts` | Mimas to Iapetus. None of the small ring moons (Pan, Daphnis, Atlas, Prometheus, Pandora, Janus, Epimetheus). |
| Seeded rock fields | `sim/rockfield.ts`, `render/rockfield.ts` | Deterministic cells seeded from indices; power-law sizes in factor-two classes; six stock shapes (`rockGeometry`) at three levels of detail, 18 draw calls; drawn only within a reach proportional to size (`rockReach`), shrinking out over the last 15% so none pops; work spread over frames. The pattern to copy. |
| Lumpy bodies | `render/boulders.ts`, `sim/rockshape.ts` | For moonlets (Pan, Daphnis) once they exist. |
| Free boulders | `sim/tug.ts` | 4,000 boulders with spin and composition; not in the world. |
| Hitting things | `sim/collision.ts` | Hull as eight spheres (`HULL`); damage `(speed / WRECK)²` above `SCRAPE` = 0.5 m/s, wreck at 6 m/s; path tracing so a fast ship cannot pass through. |
| Rock grapple, pushing, mining | `sim/grapple.ts`, `sim/mining.ts` | Nose-first clamping on lumpy bodies; pushing a body off its rails (`moveRock`); mining when landed. |
| Warp limit | `main.ts` `warpLimit()` | ×500,000 while burning; otherwise free. |

## The real rings

Sources (published, named in plain text): Colwell et al. 2009, "The structure of Saturn's rings", and Cuzzi et al. 2009, "Ring particle composition and size distribution", both in *Saturn from Cassini-Huygens* (Springer); Cuzzi et al. 2010 (Science, "An evolving view of Saturn's dynamic rings"); NASA NSSDCA "Saturnian Rings Fact Sheet"; Zebker, Marouf & Tyler 1985 and French & Nicholson 2000 (Icarus, particle sizes from radio and stellar occultations); Iess et al. 2019 (Science, ring mass from the Cassini Grand Finale gravity passes); Hedman & Nicholson 2013 and 2016 (Icarus, C ring and B ring surface densities from density waves); Tiscareno et al. 2007 (A ring surface density); Tiscareno et al. 2006, 2008, 2010 (propellers); Weiss, Porco & Tiscareno 2009 (Keeler Gap edge waves from Daphnis); Spitale & Porco 2010 (vertical structures at the B ring edge); Colwell et al. 2006, Hedman et al. 2007, Salo et al. 2004 (self-gravity wakes); Mitchell et al. 2013 (spokes); Bridges, Hatzes & Lin 1984 (Nature, bounciness of frosty ice at low speed); Archinal et al. 2018 (IAU report on rotational elements, Saturn's pole).

**Numbers below were written from memory of those papers and fact sheets. R1 checks every radius against the data before anything depends on it** (the same approach as the comets plan's C0).

### Radial structure (distances from Saturn's centre)

| Region | Radii (km) | Normal optical depth τ | Surface density Σ (g/cm²) | Notes |
|---|---|---|---|---|
| D ring | 66,900 – 74,500 | 10⁻⁵ – 10⁻³ | tiny | Faint, dusty, ringlets; seen in forward scattering. |
| C ring | 74,500 – 92,000 | 0.05 – 0.2; "plateaus" 0.3 – 0.5 | 1 – 5 | Darker, greyer particles (more non-ice). Colombo Gap 77,870 (Titan ringlet inside), Maxwell Gap 87,340 – 87,610 (eccentric Maxwell ringlet), Bond 88,700, Dawes 90,200. |
| B ring | 92,000 – 117,580 | 1 – 2 inner; core 2 – 5 and more (opaque) | 40 – 150 | Most of the mass. Outer edge held by the Mimas 2:1 resonance, wobbling by about 70 km; vertical walls up to about 2.5 km seen there at equinox. Spokes. |
| Cassini Division | 117,580 – 122,170 | 0.05 – 0.15; outer ramp to ~0.3 | 1 – 20 | Huygens Gap (~117,680 – 118,180, with the Huygens ringlet), Herschel, Russell, Jeffreys, Kuiper, Laplace, Bessel, Barnard gaps. Greyer, like the C ring. |
| A ring | 122,170 – 136,775 | 0.4 – 1 (≈0.5 typical) | 30 – 60 | Self-gravity wakes everywhere; hundreds of density and bending waves (Janus, Mimas, Pandora, Prometheus resonances); propeller belts at ~127,000 – 132,000 km, giant propellers beyond the Encke Gap. |
| Encke Gap | 133,420 – 133,750 (325 km wide) | ~0 (plus faint ringlets) | ~0 | Pan (mean radius ~14 km, a "walnut" with an equatorial ridge) at 133,584 km. Wavy edges and moonlet wakes downstream of Pan. |
| Keeler Gap | 136,490 – 136,530 (about 40 km wide) | ~0 | ~0 | Daphnis (about 8.6 × 8.2 × 6.4 km, mass ~8 × 10¹³ kg) at 136,505 km on a slightly eccentric, slightly inclined orbit: edge waves in and out of the plane, the vertical ones up to about 1.5 km high, casting long shadows at equinox. |
| Roche Division | 136,775 – 139,380 | ~10⁻³ (dusty) | tiny | Atlas (~15 km, ridged) at 137,670 just outside the A ring. |
| F ring | core ~140,220, core about 1 km wide in a 30 – 500 km envelope | core 0.1 – 1 | small | Kinked, clumpy, strands; shepherded by Prometheus (139,380 km, ~136 × 79 × 59 km) and Pandora (141,720 km, ~104 × 81 × 64 km). |
| Janus / Epimetheus | 151,450 | | | Co-orbital pair swapping orbits every 4 years; their resonances make the A ring's strongest density waves. |
| G ring | 166,000 – 175,000 | ~10⁻⁶ | tiny | Dust; a bright arc at 167,500 km holding the 0.3 km moonlet Aegaeon. |
| E ring | 180,000 – 480,000 (peak at Enceladus, 238,000) | ~10⁻⁵ | tiny | Micron ice grains from Enceladus's plumes; bluish; only visible in forward scattering. |

Total ring mass: 1.54 ± 0.49 × 10¹⁹ kg (Iess et al. 2019), about 0.4 of Mimas.

### Particles

- **Sizes:** a power law, number per size interval n(r) ∝ r^−q, with q ≈ 2.75 – 3.1 (A ring about 2.75 – 2.9, C ring about 3.1), radii from about 1 cm (smaller in places; a few mm to tens of cm lower cut-off depending on region) to about 5 – 10 m (C ring about 3 – 5 m). With q ≈ 3 each factor of ten in size carries about the same share of optical depth (cross-section), while the largest pieces carry most of the mass.
- **What they are:** water ice, over 90% and in the A and B rings over 95% by mass; the rest silicates and reddish non-ice material (organics or nanophase iron), more of it in the C ring and Cassini Division. Particles are loose, porous aggregates (bulk density about 0.5 g/cm³, against 0.92 for solid ice) mantled in frost and regolith, constantly sticking together and breaking up ("dynamic ephemeral bodies").
- **Colour and brightness:** A and B rings a pale salmon-tan; C ring and Cassini Division greyer and darker. Particle Bond albedo about 0.5 in the A and B rings, much lower in the C ring. Big particles scatter light back towards the Sun (an opposition surge); dust (D, F, G, E rings, spokes) scatters forward and shines brightest looking towards the Sun.

### The layer: thin and cold

- **Thickness about 10 m locally** (A ring, from wake models and wave damping; a few metres to tens of metres elsewhere); the rings are 270,000 km across, a sheet with the proportions of a sheet of paper several kilometres wide.
- **Random speeds about 1 mm/s:** the thickness is H ≈ c / Ω. With Ω = 1.3 × 10⁻⁴ s⁻¹ in the A ring, c = 1 mm/s gives H ≈ 8 m. Collisions among pieces happen at a snail's pace; the frosty ice is bouncy below about 1 cm/s (Bridges et al. 1984).
- **Orbital speed and shear** (computed here, point-mass Saturn, GM 3.7931 × 10¹⁶ m³/s²):

| r (km) | where | orbital speed | period | shear per km of radius | H for c = 1 mm/s |
|---|---|---|---|---|---|
| 85,000 | C ring | 21.1 km/s | 7.0 h | 0.37 m/s | 4 m |
| 105,000 | B ring | 19.0 km/s | 9.6 h | 0.27 m/s | 5.5 m |
| 130,000 | A ring | 17.1 km/s | 13.3 h | 0.20 m/s | 7.6 m |
| 136,505 | Keeler Gap | 16.7 km/s | 14.3 h | 0.18 m/s | 8 m |
| 140,220 | F ring | 16.4 km/s | 14.9 h | 0.18 m/s | 8.5 m |

Synchronous orbit (where pieces keep pace with Saturn's 10.656 h spin) is at 112,240 km, in the outer B ring: the spokes form near it.

- **How many pieces** (computed here from τ and q, sizes 1 cm – 5 m): in the A ring (τ 0.5, q 2.9) about 100 pieces over 1 cm per square metre of ring, 1.2 over 10 cm, one over 1 m in every 70 m², one over 3 m in every 840 m². In the 10 m layer that is a piece over 10 cm every couple of metres and a block over 1 m about every 9 m. The B ring has about five times more. The C ring (τ 0.1) one tenth. Horizontal visibility inside the layer is about H / τ: **about 20 m in the A ring, a few metres in the B ring, about 100 m in the C ring.**

### Structure at every scale

- **Self-gravity wakes** (A ring and much of B): pieces clump into trailing, sheared filaments with a wavelength λ ≈ 4π² G Σ / Ω² ≈ 60 m at Σ = 40 g/cm², tilted about 20 – 25° from the orbital direction, forming and dissolving about once an orbit, with nearly empty lanes between. They make the A ring brighter on one side of Saturn than the other.
- **Density and bending waves:** tightly wound spirals at resonances with moons, wavelengths of km to tens of km, damping out over tens to a hundred km; bending waves corrugate the sheet up and down by hundreds of metres.
- **Spokes:** dark (in backscatter) or bright (in forward scatter) radial smudges up to ~10,000 km long across the B ring near synchronous orbit, made of charged micron dust lifted off the particles; last hours; seasonal, most common near equinox (the last equinox was May 2025, so they are in season now).
- **Propellers:** moonlets of about 0.1 – 1 km embedded in the A ring are too small to clear a full gap; each makes two partial gaps, one inside and one outside its orbit, offset a few Hill radii and drawn out along the orbit (the shape of an aircraft propeller seen edge-on). Belts of small ones mid-A ring; giant ones (named after aviators by the imaging team, e.g. Blériot near 134,900 km) beyond the Encke Gap, whose structures run thousands of km along the orbit and whose positions wander by hundreds of km from a Kepler prediction.
- **Moonlet wakes and edge waves:** ring material passing Pan or Daphnis gets a gravitational kick; downstream the gap edge ripples with wavelength 3π Δa (Δa: the moon's distance from the edge), about 150 – 200 km at the Keeler Gap; Daphnis's tilt adds the vertical waves.
- **Shepherds:** Prometheus and Pandora confine the F ring and pull streamers out of it every orbit; Pan holds the Encke Gap open, Daphnis the Keeler Gap.

### Shadows and light

- **Saturn's shadow on the rings:** a band one Saturn-diameter wide across the rings on the night side, stretched out along the anti-Sun direction by 1 / sin B′ (B′: the Sun's elevation above the ring plane). In late 2026 the Sun is about 8 – 9° south of the ring plane (south face lit), so the shadow reaches across the whole main rings. It passes through the A ring in a few hours of each orbit.
- **The rings' shadow on Saturn:** a banded shadow across the northern (winter) hemisphere, its density following τ (the B ring's shadow nearly black, the C ring's grey, the Cassini Division's a bright line). Near equinox it shrinks to a thin line on the equator.
- **Unlit face:** seen from the side away from the Sun the rings glow only where light diffuses through: the C ring and Cassini Division look bright and the opaque B ring dark, the reverse of the lit face.
- **Saturnshine:** from 130,000 km Saturn fills about 50° of the sky; its lit side lights the ring particles noticeably, even inside Saturn's shadow.
- **Edge-on:** at equinox the rings almost vanish, and the vertical structures (B ring edge, Keeler Gap waves, bending waves) cast shadows kilometres long.

## Physics model for the game

### The ring is a field, not stored particles

Nothing in the rings is stored or simulated. The pieces near the ship are generated on demand, the same every time, from their place in the ring and a seed, like the rocks on the ground (`sim/rockfield.ts`). Every piece is an analytic orbit. Warp, saving and loading cannot change them.

**Lanes and cells.** The ring is cut into **lanes** of guiding-centre radius `a_L = r0 + L w` (w ≈ 4 m), and each lane into **cells** of fixed length in *its own* rotating frame: cell `C` covers longitudes `λ0 ∈ [C Δλ, (C+1) Δλ)` at the epoch. A lane turns rigidly at its own exact Kepler rate `n_L = √(GM / a_L³)`, so at time t the cell's longitude is `λ0 + n_L t`. Each cell is seeded from `(planet, L, C)`; its pieces come from Poisson counts in factor-two size classes (exactly as `rockfield.ts`), so asking only for big pieces gives the same big pieces.

- **Why lanes:** pieces at different radii must drift apart (that is the shear). Giving each lane one rate makes the drift exact between lanes and zero inside one. Inside a 4 m lane the neglected drift is 1.5 Ω × 4 m ≈ 0.8 mm/s, less than the real random speeds (about 1 mm/s), so nothing real is lost.
- **Each piece** also has an **epicycle** (radial amplitude X up to ~c / Ω, a phase) and a **vertical oscillation** (amplitude Z up to the half-thickness, a phase): the exact solutions of Hill's equations for a free particle near a circular orbit,
  `x = x_g + X cos(Ωt + φ)`, `y = y_g − (3/2) Ω x_g t − 2 X sin(Ωt + φ)`, `z = Z sin(Ωt + ψ)`,
  with x outward, y along the orbit, z north; the lane's rigid rotation already carries the `−(3/2) Ω x_g t` term. Pieces therefore move against each other at mm/s, the layer has its real thickness, and a piece is wherever its formula says at any time.
- **Precision:** the game clock is about 10⁹ s; `n_L t` is about 10⁵ rad, which float64 holds to ~10⁻¹¹ rad, about 1 mm at the A ring. Good enough; a test pins it. Positions on the GPU are float32 offsets from a field origin near the ship (under 5 km, so 0.5 mm steps).
- **Gravity model:** pieces and ship must use the **same** gravity. The game's ship flies point-mass Kepler rails, so the pieces do too. (Real Saturn's oblateness, J2 = 0.0163, shifts the rate at the rings by about half a percent: tens of m/s. If the ship ever gets J2, the ring field must get it in the same change, or a "matched" ship drifts through the pieces at tens of m/s.) Gap radii are placed where they are measured, not computed from resonances, so this costs no realism in the layout.
- **What sets the counts:** the radial profile from R1 gives τ(r) and Σ(r); each region gets (q, r_min, r_max) chosen so that both the optical depth and the surface density come out right with porous ice of 0.5 g/cm³ (a fixed q with a fixed size range does not match both: the B ring at q 2.75 would come out at 210 g/cm², too heavy). Colour and albedo per region from R1 too.
- **Wakes:** a piece's epicycle phase is set from its position (`φ = k · (x_g, y_g) + noise`), so pieces bunch into trailing filaments that form and dissolve once an orbit, with no piece ever appearing or vanishing. Wavelength from λ = 4π² G Σ / Ω², pitch about 20°. A first cut may skip wakes (uniform field) and add them once the rest works.

### Being in the rings: matching, hovering and crossing

- **Matching the flow:** a ship on a circular orbit in Saturn's equatorial plane at radius r moves with the pieces at r. Pieces 100 m further out drift back at 2 cm/s; 1 km out, 0.2 m/s. Nothing new is needed in `ship.ts`: it is an orbit with e = 0, i = 0 about Saturn's equator.
- **Getting there:** a new Go-to target, "the rings at r" (radius, and optionally a longitude and height): the autopilot plans a circular equatorial orbit at r and arrives a few hundred metres above the plane (on the lit face), then lets the player descend. The plane change into Saturn's equator is a real cost (17 km/s × sin of the angle: about 300 m/s per degree at the A ring).
- **Crossing the plane:** an orbit inclined by i crosses the ring plane twice an orbit at a vertical speed of about v · i: 1° at the A ring is 300 m/s, and 0.001° (a few metres up and down) is 0.3 m/s. So the plane is only ever crossed slowly by a ship that has matched it first.
- **Hovering above or below the sheet:** staying at height z above the plane takes a steady push of Ω² z towards it: 1.7 μm/s² at 100 m in the A ring, about 0.15 m/s a day. Cheap; station holding (`holdStation`) learns a "hold above the ring" mode.
- **Flying against the flow:** a retrograde orbit meets the pieces at 34 km/s; hanging still over one point of Saturn needs 2.2 m/s² of thrust and meets them at 17 km/s. Both are allowed (open world) and both are fatal inside the layer (R3).
- **Pushing through:** the layer is dense. Moving through the A ring the ship sweeps through about 40 kg/m³ of ice (Σ / H). At 0.3 m/s nose-first (about 280 m² of cross-section) that is 3 t of loose ice a second: a slow, gentle drag (0.0003 m/s² on a 4,000 t ship), harmless, but it is real and it is felt.
- **The ship is bigger than the rings are thick.** The Packet is 112 m long and 19 m across; the layer is about 10 m. A ship "in" the rings has the sheet slicing through her like a big boulder. Her own gravity is negligible (Hill radius 17 m).
- **Gentle contacts at matched speed:** pieces drift into the hull at mm–cm/s all the time. Each exchanges almost nothing with a 4,000 t ship (a 2 t block at 1 cm/s moves her by 5 μm/s). Rule: below SCRAPE, and when her change of speed would be under 1 mm/s, she stays on her rails and the piece is pushed aside (drawn displaced round the hull, see R3); nothing is stored.

### Collisions

- **Which pieces count:** pieces of 0.3 m and up are individual bodies in the hit test (the same set the renderer draws as meshes close up). Everything smaller is a **medium**: its mass swept per second is `ρ A v`, with ρ = Σ_small / H and A the hull's cross-section along the relative velocity.
- **Hit test:** the hull spheres of `collision.ts` (`HULL`) against piece spheres along the ship's relative path since the last check (traced, as `collide` does for stations, so a fast ship cannot pass through). Only lanes and cells the swept tube touches are generated.
- **The blow:** two-body impact with the piece's real mass (4/3 π r³ × 500 kg/m³: 56 kg at 0.3 m, 2 t at 1 m, 260 t at 5 m) and a coefficient of restitution from Bridges et al. (bouncy at mm/s, dead above m/s). Energy lost in the impact, `E = ½ μ v² (1 − ε²)` (μ the reduced mass).
- **Damage, one rule with the stations':** the station rule `(v / WRECK)²` is the same as `E / (½ M WRECK²)` for a ship striking an immovable wall. So damage = `E / E_w` with `E_w = ½ M_ship WRECK²` (about 72 MJ for the full Packet), for any blow faster than SCRAPE. The medium does the same with its swept energy.
- **What that gives** (full Packet, nose-first 280 m², broadside about 2,100 m²): crossing the A ring straight through sweeps Σ A ≈ 110 t nose-first (Σ A / sin of the crossing angle when slanting): at 1 m/s harmless (a 0.03 m/s nudge), at 5 m/s about 2% hull, at 50 m/s wrecked, at the km/s of an uncorrected arrival vaporised many times over. Through the C ring (Σ ≈ 2 g/cm², about 6 t) 10 m/s costs a fraction of a percent. Through the Encke or Keeler Gap, or the gap between the D ring and Saturn, nothing: **the real way across is through a gap,** as the Cassini spacecraft did in its last orbits.
- **Fast small grains** (above roughly 1 km/s) count as hypervelocity: the same energy rule; no separate model needed for a first cut.
- **Determinism:** hits depend only on the ship's path and the analytic pieces, so a crossing gives the same result at any warp. Warp in the layer is limited only so that one step's relative path stays under a few hundred metres when the ship is moving across the flow (matched, the relative speed is mm/s and full warp is fine).
- **Pieces that were hit or taken** (R3, R5): a short list of exceptions in the save, `{lane, cell, index, new orbit}` like `moveRock`'s list, so a boulder the player knocked away or carried off stays gone. Gentle contacts (above) are never stored.

### Clamping, mining and pushing ring pieces

- Ring boulders of 2 – 10 m are 4 – 260 t of porous ice, gravity nil. The nose grapple (`grapple.ts`) can clamp one by the same rules (≤0.3 m/s in, square to the face), but a 5 m boulder is far smaller than the 8 m pad circle: either a smaller "ice claw" gear or a rule that the grapple swallows anything under ~8 m into its arms. Clamped, it is cargo mass: the piece leaves the field (exception list) and its tonnes go into the hold or a 1,000 t ore container (mining stage 1e).
- **Ice mining:** water is the product (99% ice, almost no dirt: the cleanest ice in the solar system). Scooping pieces is fast in tonnes but each piece is small; 1,000 t is about four 5 m boulders or a cubic hectometre of loose layer. Water sells for little (14 cr/t) unless a station near Saturn wants it, which is the case for an R5 ring base. Ties in with the comets plan's rock type `I` (icy).
- **Pushing a whole piece:** trivial mass for the Packet; real pushing (`moveRock`) is for moonlets: Daphnis (8 × 10¹³ kg) would take the Packet's whole tanks to move by about 0.3 m/s (scaled from Bennu's 301 m/s in `docs/mining.md`). A propeller moonlet 800 m across (about 10¹¹ kg) gets about 170 m/s, enough to lift it out of its place in the ring: a nice end to the egg.

## Rendering plan

### One rule that makes the transitions seamless

A piece is drawn as a mesh only when it would be at least ~4 pixels across: within `k r` of the eye (r its radius, k ≈ 200 – 400 depending on screen and region). Smaller ones are sprites down to ~½ pixel; smaller still, they are part of a continuous **medium** with the leftover optical depth. Because the sizes follow a power law, the share of τ in each band is analytic (for q = 3 the share of pieces below radius s is `ln(s / r_min) / ln(r_max / r_min)`), so every fragment of the medium and the far disc can subtract exactly what the sprites and meshes already draw at that distance. **The total optical depth (and so the brightness) is the same at every distance: nothing pops, nothing doubles.** This is the same idea as `rockReach` in `rockfield.ts`, made exact.

A convenient result for budgets: with the reach `k r`, the number of meshes drawn is about **k² τ** (whatever the size range), e.g. k = 300 in the A ring (τ 0.5) about 45,000; the B ring needs a smaller k (about 200 at τ 2 – 3: 60,000 – 100,000, capped).

### The levels

1. **Far disc (R1, any distance):** a new TSL node material on an annulus (more radial and angular segments so it bends with the log depth buffer, and an inner edge at the D ring). Inputs: a 1-D profile texture of τ, lit-face reflectance colour and unlit-face transmission per radius (16,384 texels over 66,900 – 141,000 km: about 4.5 km per texel; sharp edges and ringlets narrower than that come from an analytic list), the Sun's direction, the eye's direction, Saturn's position and shape. Photometry: the classical single-scattering layer used in ring photometry, lit face `I/F = ϖ P(α) μ0 / (4 (μ + μ0)) (1 − e^(−τ (1/μ + 1/μ0)))`, unlit face its transmitted counterpart, transparency `e^(−τ / μ)` for Saturn and stars behind; a backscattering phase function for the big particles and a forward-scattering term for the dusty rings. Saturn's shadow by an analytic ray test against the oblate ellipsoid; Saturnshine from Saturn's lit fraction as seen from each point. The rings' shadow on Saturn: Saturn's material samples the same profile where the ray to the Sun crosses the ring plane.
2. **Mid (eye within ~2,000 km of the plane):** the far disc gains fine structure: density-wave ripples at their measured radii, wake striation (an azimuthal brightness asymmetry far off, sheared texture closer), propeller streaks, the F ring's strands, spokes (season and phase dependent). Procedural, in the same shader, in the ring's sheared frame.
3. **Sprites (within a few km):** one instanced quad mesh, 250,000 to 1,000,000 instances by quality, **positions generated on the GPU** from a hash of (lane, cell, slot) with the lanes' current offsets from a small per-lane texture (≤512 lanes, updated on the CPU in float64 each frame). Brightness ∝ r² / d² with the phase function and self-shadowing. Fades in by projected size as above.
4. **Meshes (within `k r`):** pieces ≥ ~0.25 m. Instance lists built on the CPU per cell and cached; the epicycle and shear motion run in the vertex shader from per-instance (x_g, y_g, X, φ, Z, ψ) and a uniform clock, so the CPU only rebuilds when cells come into or leave reach. Six stock shapes × three levels of detail = **18 draw calls**, as the ground rocks.
5. **Medium (the unresolved remainder, near):** an analytic slab in the post pass or on a large camera-centred quad: path length through the sheet along each view ray (|Δz| / |dir.z|, capped by the scene depth) × the leftover extinction, with in-scattered sunlight. From inside the sheet looking along it, this is what you see: **a thin, bright band across the whole sky at the horizon, opaque**, with the nearest pieces standing in front of it and black sky with stars and Saturn above and below.

### Lighting the pieces

- Sun with a backscattering ice phase function; colour and albedo per region (R1 data).
- **Self-shadowing in the layer:** a piece at depth z in the sheet is lit by `e^(−τ_above(z) / μ0)`, where τ_above is the share of the layer between it and the sunlit face. With the Sun 8° up, the slant optical depth of the A ring is about 3.5: **only pieces near the sunlit surface of the sheet are bright; those near the dark face are in the dusk of their neighbours.** Cheap and very real-looking.
- **Saturn's shadow** per instance (vertex shader, analytic ellipsoid test): whole stretches of the field go dark, lit only by Saturnshine and ringshine.
- **Saturnshine** from Saturn's direction, scaled by its lit fraction; **ringshine** (the sheet's own glow) as a soft fill from the plane.
- HDR, exposure and bloom from `fx.ts`; no special exposure aid (the comets plan's rule: true to life).

### Materials and models

- Shapes from `rockGeometry` (`render/rockfield.ts`) with an "icy" variant: rounder, lumpier aggregates, softer edges, frosted (high albedo, low contrast), a regolith dusting; tinted per region. No new geometry code beyond parameters.
- A frost/aggregate texture in the style of `grounddetail.ts` (procedural, triplanar), checked against a concept render.

### Budgets (on the owner's M-series Mac at the game's usual resolution)

| Item | Budget |
|---|---|
| Frame rate | 120 fps held in the A ring on "high"; never below 90 fps in the B ring. |
| Meshes | ≤ 64,000 instances, 18 draw calls (+ 1 shadow-free), ≤ 1.0 ms GPU. |
| Sprites | 250,000 (low) / 500,000 (medium) / 1,000,000 (high), 1 draw call, ≤ 1.0 ms GPU. |
| Medium and far disc | Analytic; ≤ 0.5 ms together. |
| CPU per frame | ≤ 0.3 ms steady (per-lane offsets, uniforms); cell rebuilds ≤ 2 ms a frame, spread over frames like `RockLayer`; a worker if that is not enough. |
| Memory | Instance buffers about 4 MB (64,000 × 64 bytes); profile texture under 0.5 MB; cell cache ≤ 20 MB. |
| Start-up | Nothing built until the ship is within ~50,000 km of the rings; no hitch on first approach (build the meshes and shaders ahead, while far). |

### Concept renders first (`tools/concept.mjs`)

Prompts in the project's photographic style; they name no artist, studio, film, game or space programme. Suggested (owner's OpenAI credit; about five images):

1. `rings-inside-a`: "Photograph from a spacecraft floating inside a thin planetary ring of water ice. Countless loose clumps of dirty white ice and frost, from pebbles to house-sized aggregates, scattered in a layer only a few metres thick, receding to a bright thin line at the horizon. The sun low and harsh, 8 degrees above the ring plane; nearer pieces lit on one side only, many in the shadow of others. A huge pale banded gas giant fills a third of the black sky. Deep black space, no lens flare, no haze, realistic exposure."
2. `rings-sheet-above`: "Photograph looking down from a few hundred metres above a planetary ring of ice particles: a vast flat field of countless small ice pieces fading into a grainy luminous sheet towards the horizon, faint diagonal clumped streaks of particles, harsh low sunlight, black sky, a giant ringed planet's limb at the edge of the frame. Realistic, documentary."
3. `rings-boulder`: "Close-up photograph of a single 5 metre loose aggregate of water ice and frost floating in space, rounded and lumpy, powdered with fine reddish-grey regolith, sharp shadows from a low distant sun, small ice pebbles stuck to it, smaller pieces drifting nearby, black sky."
4. `rings-propeller`: "High-resolution orbital photograph looking down on a bright planetary ring made of countless ice particles, with a small embedded moonlet a few hundred metres across and two short dark partial gaps either side of it, offset and drawn out along the orbit, grainy texture of the ring, low sun, realistic scientific imaging."
5. `rings-keeler-edge`: "Photograph of the edge of a narrow gap in a planetary ring of ice particles, the edge rippled into waves that rise out of the ring plane and cast long sharp shadows across the bright ring under a very low sun, a small lumpy moon a few kilometres across with an equatorial ridge in the gap, black sky."

## Stages

Rough sizes as in the other plans: one "agent job" is a few hundred to a thousand lines with tests, plus a browser check by the main session (budget a second pass for every graphics job).

### R1: realistic far rings (one agent job, plus a browser pass)

- **Files:** new `src/sim/rings.ts` (the ring table: regions, gaps, ringlets, moons' positions, τ, Σ, colour, albedo, size-law parameters per region; `tauAt(r)`, `sigmaAt(r)`, `regionAt(r)`, `sunElevation(t)`, `inSaturnShadow(p, t)`, ring-shadow on Saturn); `src/sim/rings.test.ts`; new `src/render/rings.ts` (profile texture, node material, mid-scale detail later); `main.ts` (replace the ring block at ~594; give Saturn's material the ring shadow); `sim/sol.ts` (rings defined by the table, not `inner/outer/color`).
- **Real pole and shape (proposed, owner to confirm):** Saturn's pole from the IAU report (right ascension 40.589°, declination 83.537°) instead of a tilt about the x axis, so the ring-plane crossings fall on the real dates (the last was May 2025; with the present pole the game's falls months later). Saturn drawn oblate (flattening 0.098), so the D ring does not float far off the cloud tops. Both also move the existing moons' orbit planes; check saves.
- **Data:** either the hand-entered table above checked against published values, or a real occultation profile (open question 3), resampled to the 16,384-texel profile by a script in `tools/rings/` like `tools/comets/`.
- **Tests:** every gap's edges and every ring boundary within a few km of the published values (Encke 133,420 – 133,750, Keeler about 136,490 – 136,530, Huygens, Maxwell, Colombo, the A ring's outer edge 136,775, the B ring's outer edge 117,580); total mass from Σ(r) within the error of Iess et al. (1.0 – 2.0 × 10¹⁹ kg); the Sun's elevation on the ring plane at a few dates (zero at the real 2025 equinox if the real pole is adopted); Saturn's shadow width on the rings at a given B′; the ring shadow's latitude on Saturn.
- **Browser check:** lit and unlit face, Saturn's shadow across the rings, the rings' shadow on Saturn, the view from near Mimas, 120 fps.

### R2: the near field and flying among the pieces (two agent jobs, plus browser passes)

- **Sim (job 1):** new `src/sim/ringfield.ts`: lanes, cells, seeded pieces, size classes per region, epicycles, `piecesNear(t, centre, radius, minSize)`, Hill-frame helpers, the medium's leftover τ for a given resolved size; the "rings at r" Go-to target and arrival above the plane (`ui/plan.ts`, `autopilot.ts`); a ring-hold mode for station holding (`ship.ts`); a ring readout (region, τ, local flow speed relative to the ship, height above the sheet) in the HUD; `space.rings` debug hooks (`toRing(km, height)`, `field()`, `pieces(n)`, `medium()`).
- **Render (job 2):** new `src/render/ringfield.ts` (meshes, sprites, medium, fades), icy variant of `rockGeometry`, wakes (if not, later), quality levels in `space.fx`.
- **Tests:** determinism (the same pieces from two different query orders, cell sizes of query, and after a save and load); **Keplerian shear** (pieces in two lanes Δr apart separate at (3/2) Ω Δr; a piece's 3D position from the field matches a full Kepler propagation of its orbit to within 1 cm over a day); warp invariance (positions at t from one jump and from a thousand steps agree); statistics (counts per size class within Poisson error of n(r); τ and Σ in a large sample within 5% of R1's profile); the layer's rms thickness; the k² τ instance count; precision at t = 10⁹ s.
- **Browser check:** descending from 100 km into the A ring; the edge-on view from inside; the B ring's whiteout; the C ring's sparse field; Saturn's shadow passing over; fps in each.

### R2 as built (2026-12-12)

- **Field** (`sim/ringfield.ts`): lanes 4 m wide, each turning rigidly at its own Kepler rate; ten size classes a factor of two wide from 1 cm (radius) to 10 m; for class k a lane is cut into rows 4^k/256 m long (4 mm to 1 km), and each cell (class, lane, row) has 4 slots, filled with probability (mean pieces in the cell)/4 from a PCG hash of (class, lane, row, slot). Size laws per region (`LAWS`: A ring q 2.9, 1 cm - 7 m; B ring q 2.9, 3 cm - 5 m; C ring and Cassini Division q 3.1, 4 mm - 3 m; dusty D, Roche and F rings q 3.5). Where a cell would need more than 4 pieces (tau over about 0.9 - 1.2 by law: the B ring) pieces are made for the cap and the rest of tau is haze. Every piece is an exact Kepler orbit about Saturn (semi-major axis its lane's, e = X/a, i = Z/a); Z is Rayleigh with sigma 0.6 mm/s / n (FWHM 10.7 m in the A ring, 5.6 m in the C ring); the radial epicycle of pieces under 16 cm is capped at 0.3 m x 2^k (truncated at 3 sigma) so the GPU windows need little margin. n t is reduced to [0, 2 pi) with exact products (at a clock of 1e9 s plain float64 is off by 2 mm, enough to make close pieces shimmer).
- **One rule for the levels:** a piece of radius s is a mesh out to kMesh s (90 / 140 / 300 by quality; less in a dense ring, aiming at 4,000 / 10,000 / 36,000 meshes), a sprite out to kRes s (220 / 300 / 550), fading over the last fifth, and beyond that haze; `RingField.unresolvedTau(r, d, kRes)` is the haze's optical depth at distance d. Tested: drawn pieces plus haze carry the profile's tau to within 4% at 0.5 m - 20 km in the A, B and C rings.
- **Render** (`render/ringfield.ts`): meshes (6 rounded snowball shapes x 3 levels of detail, two banks of 18 so a new list is made over several frames while the old one shows; ≤ 5 ms a frame); sprites (one instanced triangle draw, 0.33 / 0.54 / 1.53 M slots by quality, made on the GPU from the same hash; empty slots stop after the hash, pieces lost in the fog are not drawn); haze (a sphere of 30 km round the eye; 6 / 8 / 12 samples a pixel through the Gaussian layer, integrated exactly per step, stopping when opaque: tau from the profile less the drawn share, the Sun dimmed by the layer above it and by Saturn's spheroid per sample, Saturnshine, the sheet's diffuse glow on the unlit side, R1's phase function). The haze marches every ray across the whole ring system, so it is also the far ring near the plane. Pieces are frosty ice (half softened Lambert, half Lommel-Seeliger, a faint forward-scattered rim), the region's albedo tinted 60% towards a creamy white. The haze replaces R1's disc below 6 km from the plane (crossfade to 20 km); nothing of the near field exists beyond 25 km from the plane. A per-lane table (64 x 64 float texture) carries each lane's eye coordinate (in 4,096 m blocks and the rest) and phase, filled in float64 each frame.
- **Hooks:** `space.rings.enter(km, heightM, relMs, where)` (positive heights on the sunlit face), `near(radiusM, minSize, n)`, `field()`, `quality(q)`, `on(bool)`, `parts({haze, sprites, meshes})`; a HUD line (region, tau, height off the plane, flow speed against the local ring).
- **Not done in R2:** the Go-to "rings at r" target, a ring-hold mode in station holding, wakes, density waves, propellers, collisions (R3).

### R3: collisions and damage (one agent job)

- **Files:** new `src/sim/ringhit.ts` (swept-tube piece hits, medium sweep, the energy rule shared with `collision.ts` by a small refactor of the damage line into `damageFromEnergy`), exception list in `src/save.ts` (version bump; old saves migrate to none), warp limit in `main.ts` while crossing the flow, push-aside drawing for gentle contacts in `render/ringfield.ts`, a warning on the plan panel when a planned orbit crosses a dense ring fast ("Crosses the B ring at 2.4 km/s: certain destruction").
- **Tests:** a matched ship sits in the A ring for a week of warp with no damage and stays on her rails; crossing the A ring nose-first at 1, 5 and 50 m/s gives the numbers above (harmless, ~2%, wrecked) within 20%; crossing at 5 km/s wrecks her; crossing the Encke Gap at 1 km/s is harmless; the same crossing at warp ×1 and ×10,000 gives the same damage; a knocked-away boulder stays gone after save and load.

### R3 as built (2026-12-12; not yet seen in a browser)

- **Collisions** (`sim/ringhit.ts`, `RingHitter.sweep`): each frame (`main.ts ringHitTick`) her flight through the frame is swept, from her orbit when she coasted on rails, else a cubic through both ends (so the same at any warp: 1 and 4,000 steps give the same energy and the same pieces struck). Pieces under 32 cm are a medium: the mass she sweeps through the Gaussian layer, integrated exactly (erf). Pieces of 32 cm and up are struck one by one by closest approach to the hull's spheres (`HULLS`: the Packet's station-collision hull, lines of spheres for the Hoy, Pinnace and Lighter), over 20 m chunks. Energy counts above RING_SAFE = 1 m/s only, by the reduced mass, and damage is the stations' rule (`collision.ts damageFromEnergy`); the momentum is taken up inelastically (`Ship.kick`). Pieces struck at 1 m/s or more are knocked out of the field (the record, below).
- **Figures** (Packet, 2,700 t, nose first through the A ring at 130,000 km, 60 places): 1 m/s nothing; 2 m/s 0.4%; 5 m/s 3.3% mean, 1.8% median (about 23 pieces struck, 1.3 t of small stuff swept); 50 m/s wrecked in 35 crossings of 60, the rest losing 20 - 90%; 5 km/s always wrecked. The scatter is real: nearly all the mass is in the big pieces (227 kg/m2 against the small stuff's 8 at 130,000 km), met one at a time. No fudge factor.
- **Named gaps** hold only dust (the field's dusty law there): the Encke Gap is a way through (damage under 1% at 1 km/s).
- **Warp** is held down while she moves through the layer at 1 m/s or more against it (`ringWarpMax`), so a frame carries her at most about 40 m.
- **Taking a piece** (`sim/ringpieces.ts`): pieces have ids `rp:k:lane:row:slot`. With the grapple fitted, clamping (key 5, the Rock row, `space.grapple.clampHere()`) in the rings takes the nearest piece of 1 m radius and up within 150 m out of the field: it becomes a body round Saturn (kind asteroid, rock `I` water ice at 500 kg/m3, its orbit from the field's state then, a 2 km clamp frame), and then clamps on as on a boulder. It is pushed with the existing push physics, sold whole or dug as a captured rock (a `captures` source in main.ts: rock `I`, sold and dug as Water & Volatiles; the 'rocks' ledger records it sold or dug away).
- **The record** of pieces out of the field (`RingRecord`: taken or knocked, with the time) is the save section `rings` (no version bump; older saves: none gone). The near field leaves them out: the meshes rebuild their lists, the sprites are told the nearest 16 by a uniform. Not done: push-aside drawing of gentle contacts. (The plan-panel warning for a planned path crossing the rings fast came with the autopilot's ring guard, `sim/ringsafe.ts`, 2026-12-13: keep-out band from the profile and ringhit's energy rule, parking orbits outside the rings, reshaping below them at the ring plane's nodes, climbs and nudges out first, warp easing and a HUD line ahead of a harmful crossing.)
- **Hooks** `space.rings`: `cross(upMs, km, belowM)` puts her below the plane nose up, moving through it (hull mended); `enter(km, h, rel, where, upMs)`; `pieces(n, radiusM)` lists capturable pieces with ids; `take(id?)` takes one out as a body and looks at it; `gone()` lists the record.

### Ring orbit: the autopilot into the rings (2026-12-12; not yet seen in a browser)

Go to a ringed planet, Orbit "Ring orbit", a named place (inner and outer B ring, Cassini Division, A ring, the gaps; from the profile's regions and gaps, dusty regions left out) or a radius in km. The first press of Fast, Economy or Wait for window flies the whole trip on a stand-in and shows days, delta-v and tanks; the same again within a minute goes. `src/sim/ringorbit.ts`; hooks `space.rings.orbit(km?, body?, mode?)`, `orbitPlan(...)` (dry run), `orbitState()`, `places()`.

- The plane change is made where she is slow: far out on the approach (aim the pass so its low point lies in the ring plane outside the rings, capture into a long ellipse, turn into the plane at its far end; or aim to cross the plane far out and turn into it there), or from an orbit at its farther crossing of the plane (straight in, or via a long ellipse). The cheapest by delta-v plus 0.2 m/s an hour is taken.
- The fall is aimed (a burn of about 1 m/s, outside the rings) so its low point is 2 km (up to 8 km) over the plane and at least 500 m over the rings anywhere on the way; she is rounded off there (Newton's method on the finite burn: round, at the radius asked) and, moving with the ice, sinks to 30 m over the plane, where a last burn of a few tenths of a m/s leaves her bobbing 30 m through it at a few mm/s.
- Figures (Packet; to the Cassini Division): from a 200,000 km orbit in the ecliptic, 8.8 km/s, 20 hours (the plain way, plane change there and Hohmann down through the rings: 10.9 km/s); from Earth, Wait for window, about 7.5 years and 18 km/s in all, 8.5 km/s of it at Saturn (plain way 16.6); Fast, 9 days.
- Not kept across a reload (choose it again).

### R4: the moonlets and the propeller egg (one agent job, plus a browser pass)

- **Moons:** Pan, Daphnis, Atlas, Prometheus, Pandora, Janus, Epimetheus as bodies (`sol.ts`, real elements and sizes; JPL data with the owner's permission, or published values), lumpy shapes in `rockshape.ts` (`KNOWN`), with the equatorial ridges of Pan, Atlas and Daphnis.
- **Encounter kicks (the physics of all of it):** a piece in a lane at Δa from a moonlet last passed it at a time that is analytic (synodic period 2π / ((3/2) n Δa / a): seven years at 20 km from Daphnis). The pass gave its epicycle an amplitude of about 2.24 r_H³ / Δa² (r_H the moonlet's Hill radius: Daphnis 4.9 km, a 400 m moonlet ~580 m) with a phase set by the pass, and its vertical oscillation a kick from the moonlet's tilt; collisions damp both over a few orbits (an exponential, also analytic). That alone gives Pan's moonlet wakes, the wavy Keeler edges with their 3π Δa wavelength and 1.5 km vertical waves, and a propeller's two partial gaps (pieces passing within ~2 r_H are thrown out of the lane region and refill downstream). No piece is ever stored.
- **The egg:** one propeller moonlet, about 800 m across (radius 400 m, about 10¹¹ kg, Hill radius about 580 m), in the trans-Encke A ring: on no list, no label until the ship is within a few hundred km; findable by flying over the rings and seeing the streak (it shows in the mid level). Real named giant propellers are an option (open question 5). The moonlet can be landed on (milligravity landing from mining stage 1b) and pushed (`moveRock`: about 170 m/s with full tanks, so the player can carry it right out of the rings, leaving its propeller to fade over a few orbits).
- **Tests:** edge-wave wavelength 3π Δa and amplitude against Weiss et al. 2009 within 20%; propeller gap offset of a few r_H; kicks deterministic and warp invariant.

### R5 (optional): ice mining or a ring base

- Grapple or scoop gear for ring ice into the hold and containers (`mining.ts`, `grapple.ts`), water price retuned for Saturn, the exception list grows with what is taken.
- A small station holding in the Keeler or Encke Gap (no pieces to hit; Pan or Daphnis as a neighbour), buying ice and selling fuel: the first base at Saturn.

**Order:** R1 alone is worthwhile and safe. R2 is the big one. R3 is needed before the rings are left on in normal play (without it the ship flies through pieces). R4 and R5 can go either way round.

## Open questions for the owner

1. **Realism against visibility.** Real rings seen from inside are a dense snowfall of mostly fist-sized and smaller ice with a few house-sized blocks; you see about 20 m sideways in the A ring and a few metres in the B ring; the whole layer is thinner than the Packet is wide; from a few hundred metres above it is a grainy, luminous floor, not a field of separate asteroids. Proposal: keep it real (it is spectacular in its own way: the horizon is a razor-thin line of light), with an optional "proximity" overlay outlining the boulders over 1 m like a radar picture. Or: should the rings be made thicker or the big blocks more common for looks, against the physics?
2. **Other ringed planets.** Uranus (narrow, dark rings: the ε ring 20 – 96 km wide, τ 0.5 – 2.5, albedo a few percent, made of dark carbon-rich pieces), Neptune (faint dusty arcs), Jupiter (faint dust) and ringed giants in generated systems could use the same code with their own tables. Proposal: R1 – R3 built general but filled for Saturn only; Uranus next; generated giants get seeded rings inside their Roche limits later.
3. **Real ring profiles: download?** Options, all from NASA's Planetary Data System, Ring-Moon Systems Node (public, ASCII tables):
   - a Cassini radio occultation profile (dataset `CORSS_8001`, "Cassini RSS ring occultation profiles"): one profile at 10 km resolution, about 0.5 – 1 MB; at 1 km resolution, about 5 – 10 MB (sharper Keeler, Encke and F ring edges);
   - a Cassini ultraviolet stellar occultation profile (`COUVIS_8001`), a few MB at 1 – 10 km;
   - the Voyager photopolarimeter δ Scorpii occultation (`VG_2801`), the classic reference profile, about 1 MB at 10 km.
   Proposal: one 10 km profile of each kind (about 2 – 3 MB of downloads, shipped as a ~100 kB table), plus the published edge radii table of French et al. 2016 (small). Without downloads, R1 uses a hand-entered table from the papers above (about 60 features) and the existing texture for fine colour.
4. **Saturn's real pole and oblateness.** Adopt the IAU pole and an oblate Saturn in R1? It makes the shadows and the equinox dates right but moves every Saturn moon's orbit plane a little (saves keep working; positions shift).
5. **The egg.** An invented propeller moonlet (about 800 m across, no label), or one of the real named giant propellers on its measured orbit (their real positions wander unpredictably; ours would be a Kepler orbit near the real one)? And should the shepherd moons (Pan, Daphnis, Prometheus, Pandora) be added as ordinary bodies anyway, with labels?
6. **Damage tuning.** With the station rule applied to ice, crossing the A ring slowly costs about 2% hull at 5 m/s and wrecks the ship at 50 m/s. Is that the right severity, or should slow crossings be free?
7. **What is kept.** Only boulders the player knocks away or takes are remembered (in the save). Is that enough, or should a ship's passage leave a lasting trail through the ring (not real: the shear and collisions erase one in hours)?
