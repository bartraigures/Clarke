# The Greenlandman: a ring harvest vessel (concept plan)

Owner, 2026-12-13: "a concept plan for a ring harvest vessel whose main job is harvesting ice en masse from planet rings. Heavily armoured, and a mouth like a whale".

Plan only; no game code yet. Concept renders: `art/concepts/harvester-hero.png`, `art/concepts/harvester-sheet.png` (section 9).

## Summary

- **Name: Greenlandman** (proposed). The 19th-century Arctic whaler that went into the ice: "fortified" with doubled planking and iron-sheathed bows. It matches "Indiaman", and the bowhead (the Greenland whale) is the baleen whale with the biggest mouth. Fallback: **Whaler**. Neither name is taken.
- **What she is:** 260 m. An armoured, flattened head with a 56 m x 20 m mouth between two jaws. Inside, baleen-like screens grade the ice. Then crushers, a melt plant, 30,000 t of water tanks, and a caloric torch at the stern.
- **How she works:** she matches the ring's orbit (ring-orbit mode exists) and sweeps through the ice layer at centimetres to about a metre a second against the local flow.
- **She eats en masse.** The A ring holds about 235 kg of ice per m² (the game's own profile). Her mouth takes about 13 t per metre swept, so 0.1 m/s fills her plant (5,000 t/h). She fills in about 6 hours.
- **Physics sets the speed:** the plant, not the ring, is the limit. In the B ring she creeps at 2-3 cm/s; in the thin C ring she moves at about 1.3 m/s.
- **Armour:** at harvesting speed nothing harms her (the game's rule: under 1 m/s, ring ice does no damage). The armour covers the rest:
  - ploughing the layer with the mouth shut;
  - mistakes on arrival;
  - very big pieces;
  - privateers.
- **Armour layers (Whipple-style):** bumper plates, then a 2 m belt of packed ice frozen from her own harvest, then the steel hull. She can re-ice the belt herself in the ring.
- **The ring never runs out:** a swept lane closes within about a day. A year of nonstop harvesting takes a few billionths of the rings' mass.
- **Money:**
  - About 1.8 M cr a load at a proposed bulk-water price of 60 cr/t.
  - About a 75-day round trip to the inner system: roughly 23,000 cr a day.
  - Price 6 M cr. A big earner, but less per credit invested than trading.
  - **Needs an owner decision:** the market's water price (14 cr/t) and the captured-rock price for ice (500 cr/t) disagree by 35 times (section 6).

## 1. How harvesting works (real physics)

### The ring she flies in

The game's ring field (`sim/ringfield.ts`, docs/rings.md R2/R3) already has what she needs:

- The pieces are on real Kepler orbits.
- The layer is Gaussian, about 10 m thick (full width at half maximum) in the A ring and 5.6 m in the C ring.
- The surface density comes from the real profile.

Matched to the ring, she sees the ice almost still. Neighbouring pieces drift at mm/s (velocity dispersion 0.6 mm/s). The shear across her mouth is 1.5 n w:

- n = 1.31e-4 rad/s at 130,000 km (orbital period 13.3 h);
- w = 56 m (the mouth's width);
- so the ring at her mouth's inner edge moves 1.1 cm/s against its outer edge.

That is visible in a slow time-lapse and harmless.

| Region | Σ, kg/m² | Ice share | Layer (FWHM) |
|---|---|---|---|
| A ring (130,000 km) | 235 in the game's field (published 300-600) | over 95% | ~10 m |
| B ring core | 400-1,500 (opaque) | over 95% | ~7-10 m |
| Cassini Division | 10-200 (outer ramp heaviest) | ~90% | ~8 m |
| C ring | 10-50 | ~90%, greyer | ~5.6 m |
| Named gaps (Encke, Keeler) | dust only | | |

### The mouth

The gape is 56 m wide and 20 m high: 1,120 m².

- The 20 m height covers ±2.4 sigma of the A ring's layer, so she takes about 97% of the column.
- The shape is wide and low, like a whale's, because the ring is wide and thin: a round mouth would waste most of its area on empty space.
- She swallows **Σ x 56 m x 0.97 per metre swept**:
  - A ring: about 12.8 t per metre;
  - B ring core: about 54 t;
  - C ring: about 1.1 t.

### The baleen screens (front to back)

1. **Lip and first rank:** steel bars 2 m apart across the mouth. Pieces bigger than about 2 m are fended off by the armoured lips and the bars, or taken by the grapple.
   - The A ring's law runs to 7 m. A piece of radius 5 m is 260 t and one of 7 m is 720 t (porous ice, 500 kg/m³).
   - **The bite:** the jaws can crush a piece of up to about 4 m between them.
2. **Second rank:** bars 30 cm apart. Everything bigger than 30 cm goes to the jaw crushers.
3. **The throat:** a slowly moving floor (a screw conveyor) carries the pieces to roll crushers. Ice is soft and porous at 70-90 K, so crushing is cheap.
4. **The melt plant:** warming ice from about 80 K to 0 °C takes ~250 kJ/kg, and melting it another 334, so about 610 kJ/kg in all.
   - At full plant rate (1.39 t/s) that is **0.85 GW**.
   - Caloric gives about 2.5e15 J per kg (from the torch: 2% of the propellant heats it to 10,000 km/s). **A whole 30,000 t fill takes about 8 g of caloric.** Heat is no limit.
   - Melting is a heat sink: the harvest takes up 0.85 GW, which is more than her hotel load and the sunlight on her. She can fold her radiators while harvesting, which protects them.
5. **Settling and rejects:**
   - Water goes to the tanks.
   - Silicate grit and dark matter settle out. The rejects (5-10% in the C ring and the Cassini Division, under 5% in A and B) are pumped out aft and downward as a slurry, which freezes into a faint grey plume.

### Intake and sweep speed

The plant is rated at **5,000 t/h** (1.39 t/s). Big mining crushers handle that today, and porous ice is far softer than rock. The sweep speed that keeps the plant full:

| Region | t per m swept | Sweep speed for 5,000 t/h | Fill 30,000 t |
|---|---|---|---|
| A ring | 12.8 | 0.11 m/s (400 m/h) | 6 h, 2.4 km of lane |
| B ring core (Σ 1,000) | 54 | 0.026 m/s | 6 h, 560 m |
| Cassini Division outer ramp (Σ 100) | 5.4 | 0.26 m/s | 6 h |
| C ring (Σ 20) | 1.1 | 1.27 m/s | 6 h, 27 km |

- **The forces are tiny:**
  - **Intake drag:** ṁ v = 140 N at 0.1 m/s.
  - **Holding a straight along-track sweep:** at relative speed v this needs a radial push of 2 n v (Hill's equations): 2.6e-5 m/s² at 0.1 m/s.
  - Her thrusters carry all of it; the torch stays cold in the ring.
- **Sweep along-track, not across:** she stays in one region and one size law, and Saturn's shear helps feed the mouth's edges.
- **The real rule:** sweeping faster than the plant can take overloads the throat, so the jaws throttle the gape (they close part-way).
  - "En masse" is set by the plant rating; a faster sweep does not raise it.
  - Variants can carry bigger plants (section 4).

### Does the ring refill?

- **Within one orbit (13 h):** the pieces' radial epicycles (about 5 m sigma in the field) blur the lane's edges.
- **Within about a day:** viscous spreading closes the lane. The A ring's kinematic viscosity is about 100-300 cm²/s (from the damping of density waves); the time is (half-width)²/ν = 28²/0.01-0.03 s, which is 0.3-0.9 days.
- **She never meets her own lane again:** sweeping along-track at 0.1 m/s, she would come round to the same piece of ring only after 2πr/v, about 260 years.
- **The rings as a whole:** a year of nonstop harvesting is 4.4e10 kg, against 1.54e19 kg of rings (Iess et al. 2019): 3 billionths. No depletion in any game's lifetime.
- **Recommendation:** no lane record in the save. Draw a cosmetic wake behind her: a darker strip in the haze that fades over a day.

## 2. Armour

### Why she needs it, honestly

At harvesting speed the game's rule (`ringhit.ts`) gives no damage: E = ½ m (v² − 1²) below `RING_SAFE` = 1 m/s. The swallowed stream does not hit the hull; it wears the screens (a new wear part, below). The armour is for these:

1. **Ploughing with the mouth shut.** Moving through the layer at a few m/s (to a new ground, or running from trouble), she meets the full column on her 64 m x 30 m face. In the A ring at 2 m/s:
   - mass met: Σ x 64 x v ≈ 30 t/s;
   - energy: ½ ṁ (v² − 1) = 45 kW, 1.6e8 J an hour;
   - `damageFromEnergy`, unarmoured, empty (14,700 t): **61% of hull an hour**; laden (44,700 t): 20%;
   - at 1.5 m/s: 19% an hour empty.
   - The inelastic drag (ṁ v ≈ 60 kN) also slows her about 4 mm/s every second. **The clever move is to lift 30 m out of the plane** (the layer is only 10 m thick), which costs nothing. Ploughing is the mistake the armour forgives.
2. **Crossing the plane on arrival.** Scaled from R3's Packet figures (2,700 t, 280 m² of nose, 3.3% mean per crossing at 5 m/s):
   - 5 m/s: about 4% empty, 1.4% laden;
   - 50 m/s: unarmoured empty she is wrecked; laden ~150%, also wrecked.
3. **Big pieces:** 5-7 m, 260-720 t, met one at a time. They are harmless at 0.1 m/s; at a 3 m/s hand-flying error, 2.3 MJ (0.3% of hull) each.
4. **Privateers** (P2): coilgun slugs and lasers. A ship carrying 30,000 t of water is a prize.
5. **Radiation:** Saturn's belts lie outside the A ring (the rings themselves soak up the belts' particles), so this matters mainly in transit. The ice belt and the full water tanks shield the crew.

### The layers (Whipple-style, from the bow back)

| Layer | What | Mass |
|---|---|---|
| Bumper | Ceramic-faced aluminium plates, 5 cm, on posts 2 m out from the hull. They break incoming pieces into spray. Bolt-on, sacrificial; changed at a yard | 500 t |
| Ice belt | Packed ice blocks 2 m thick over the head and jaws, frozen from her own tanks: it soaks up the spray. Renewable at sea | 2,500 t |
| Hull | Steel plate on the head's frames | 1,100 t (in the head's structure) |
| Jaw lips | Hardened steel edges, replaceable | in the jaws |

- **Game rule proposal:** an `armour` factor on the class (5 for her). Blow energy on the armoured faces (head, jaws, the forward third) is divided by it.
  - The first `armour` share goes into a new damage part, `armour`, instead of the hull.
  - With the factor 5, a 50 m/s crossing costs about 30% laden or 90% empty: she survives a bad mistake, and a Packet would not.
  - Ploughing at 2 m/s costs 12% an hour empty, 4% laden.
- **Re-icing:** the "re-ice" order (at sea, mouth shut, 6 h) restores the `armour` part. The ice belt's share of it costs 2,500 t of tank water; bumper plates need a yard.
- **Screens:** a wear part, `screens`. It loses 1% per 20,000 t processed, plus the bites; re-lined at a yard. Below 50% the plant rate falls in step; at 0 the mouth must stay shut.

Damage parts: add `armour` and `screens` to `damage.ts`'s ten (for harvesters only, or as zero-weight parts on other classes). `hold` and `tanks` cover the water tanks; the drive and the rest stay as they are.

## 3. The ship

Layout from the bow (x, m, bow +x):

| Part | Where | Notes |
|---|---|---|
| Head and jaws | 130 to 70 | 64 m wide, 30 m tall outside. The upper jaw is fixed; the lower jaw hinges down 25° (a bowhead's arrangement), and a short upper visor lifts. Floodlights inside the lips, thruster quads at the head's four corners |
| Screens, throat, crushers | 70 to 40 | Two ranks of bars, the conveyor floor, roll crushers |
| Melt plant and settling tanks | 40 to 15 | Heat exchangers fed from the drive's caloric plant; reject pump outlet aft-down |
| Water tanks | 15 to -60 | Six foil-wrapped tanks of 16 m by 25 m, round the spine, 30,000 m³ |
| Crew module | -60 to -75 | 30 crew, behind the tanks (water is the shield). No spin ring: crews rotate every trip; a later variant may carry one |
| Radiators | -60 to -100 | Two wings, folded while harvesting |
| Propellant tanks, shadow shield, drive | -75 to -130 | One caloric torch, 10,000 km/s exhaust, as the Packet's |

### Figures (proposed, for `shipclass.ts`)

| | Greenlandman | Barque | Packet |
|---|---|---|---|
| Length | 260 m | 180 m | 112 m |
| Dry mass (with the 2,500 t ice belt) | 9,700 t | 2,600 t | 1,800 t |
| Propellant, full | 5,000 t | 2,640 t | 2,210 t |
| Water tanks (cargo) | 30,000 t | | |
| Hold (other cargo) | 100 t | 150 t | 300 t |
| Δv, empty | 4,160 km/s | 7,000 | 8,000 |
| Δv, full tanks of water | 1,190 km/s | | |
| Thrust | 60 MN | 26 MN | |
| Accel, empty / laden | 0.42 g / 0.14 g | 0.5 g | 1 g |
| Thrusters | 0.05 m/s², 0.006 rad/s² (laden less) | 0.12, 0.015 | 0.25, 0.06 |
| Crew | 30 | 40 | 12 |
| Price | 6,000,000 cr | 2,400,000 | 1,500,000 |

**Dry mass breakdown:**

| Part | Mass |
|---|---|
| Head and jaws | 900 t |
| Bumper and hull armour | 1,600 t |
| Screens and crushers | 600 t |
| Melt plant | 400 t |
| Water tanks | 1,200 t |
| Spine | 700 t |
| Drive, shield and thrust frame | 900 t |
| Radiators | 400 t |
| Crew | 300 t |
| Systems | 200 t |
| Ice belt | 2,500 t |

**Trips:**
- **Saturn to Earth, laden (9 AU):**
  - 0.14 g to 500 km/s (4 days), then a 27-day coast, then 4 days braking: **about 36 days**, using about 1,000 km/s;
  - about 4,200 t of propellant, of which 84 t is caloric (27,000 cr).
- **Back empty:** about 25 days, about 20 t of caloric.
- **Reaction mass:** her own harvest refills it. That is real physics (the torch heats "mostly water"); the caloric must be bought.

**Never lands:** she gets `landRefusal`, no legs, and air rating 'thin'.

**Yards:** built only at stations of 1.5 km and more (`yardMinRadius`, as the barque): High Dock and Port Tranquil. Not for hire.

**Grapple:** she may fit one (`fits.grapple`), to take pieces too big to swallow whole and sell them through `capture.ts`.

## 4. Variants (builder options)

| Option | Choices |
|---|---|
| Mouth | 40 m (plant 2,500 t/h), 56 m (5,000), 72 m (8,000) |
| Tanks | 4, 6 or 8 (20,000 / 30,000 / 40,000 t) |
| Radiators | Two wings, or four in a cross |
| Crew module | Plain, or with a small spin ring |

## 5. Gameplay

### Getting there and starting
- Go to Saturn, then Orbit → **Ring orbit** (`ringorbit.ts`). It already ends within 50 m of the plane, moving with the ice.
- **Key `4`** (today "dig ore"): open the jaws and start harvesting. Again to stop and close.
- `space.harvest.state()` and friends for tests.

### Hand flying
- She points nose along-track.
- H / N set the sweep speed against the ring; the HUD shows the ring flow already.
- IJKL slide her up and down to centre the layer in the mouth. The HUD shows the fraction captured (from the Gaussian layer) and the plant load.
- At overload the jaws throttle the gape themselves.

### Autopilot "harvest lane"
- It picks a radius, ends a ring orbit there, opens the jaws and sweeps at the plant's speed.
- It stops when:
  - the tanks are full;
  - the screens are worn;
  - a gap is ahead (dust only: nothing to take);
  - a piece over the bite limit lies ahead within 300 m (`RingField.piecesNear`). It steers round it, or offers the grapple.
- It shuts the jaws and lifts 30 m out of the plane to move between grounds.

### Harvesting under warp
Intake is exact per step: constant Σ along a lane, so tonnes = rate x time, capped by the plant and the tanks. That is warp-invariant, as the mining, heat and ring-hit code already are.

### Hazards
- Big pieces.
- Ploughing with the jaws shut.
- Plane crossings at speed.
- The F ring's shepherd moons and Pan's and Daphnis's wakes (when wakes exist).
- Saturn's shadow: cold dark harvesting, the ice at 70 K. Physics barely cares; the view does.
- Privateers.

### Selling
- Water is pumped off at a station's works over hours, docked (bulk, not the hold's market).
- A new **bulk water** price is needed (section 6).

### With the grapple and capture
- Take 5-7 m pieces whole and deliver them, or bite them up.
- The Packet's existing grapple route stays the small-scale trade.

### What the player sees
- The head nosing through a thin glittering sheet.
- The jaws slowly opening; floodlights in the mouth.
- Pieces drifting in between the bars at a walking pace or slower, piling against the second rank, then sliding down the throat.
- Behind her: a faint grey reject plume and a darker lane closing over a day.
- The mood is slow and vast: a glacier being eaten, not a hose.

## 6. Economics

**The conflict to settle:**
- Water & Volatiles has a market price of 14 cr/t (`trade.ts`, depth 6,000). 30,000 t would crash any market.
- `capture.ts` pays 500 cr/t for any delivered rock, ring ice included. At that price a load is worth 15 M cr, which would break the economy.

**Proposal:**
- A **bulk water works price**: each station's works buy delivered ice or water at a set price from its water affinity. Suggested prices:

| Station | Price |
|---|---|
| Leeway Float | ~80 cr/t |
| High Dock | 60 cr/t |
| Mars Roads and Jove Roads | 20-30 cr/t |

- A cap per station per month (say 60,000 t), so one harvester cannot flood Sol.
- The market price stays as it is for small lots.

**At 60 cr/t:**
- A load is about 1.8 M cr.
- Round trip about 75 days (36 out, 6 harvesting, 25 back, docking time).
- Costs: about 40,000 cr of caloric, screens about 30,000 a trip, crew wages if those come.
- **About 23,000 cr a day** on a 6 M cr ship: payback in about 9 months of game time.

**Compared with the other ways to earn:**

| Way | Earnings |
|---|---|
| Trading | 2,300 cr/day on 25,000, 17,000 on 1 M |
| Hoy hauling | 2,400-5,400 cr/day |
| Packet grappling | A 5 m ring piece is 260 t: 130,000 cr at today's 500 cr/t, but months of pushing |
| Greenlandman | More cr a day than anything, less per credit invested than trading. A late-game industry ship |

**Recommendation:** lower `capture.ts`'s price for rock `I` (ice) to the same works price. 500 cr/t of plain ice is generous next to 14 on the market.

## 7. Rendering budget and model notes

| What | Budget |
|---|---|
| Near model | ~30 draw calls, ~150,000 triangles. Two instanced bar ranks: 30 and 180 bars, one draw each |
| Far model (beyond 4 km) | 8 draw calls, ~1,500 triangles, as the barque's |
| Jaws | Hinge groups named `jaw` and `visor`, animated as the barque's ring is turned (`main.ts spinBarqueRing`) |
| Ice stream | 1. Hide field pieces inside the mouth's box (a clip box uniform in the ring-field shaders; no record, since swallowed pieces are cut out by the box). 2. A pooled instanced stream of ~1,500 frosty fragments in the throat, moving at sweep speed. 3. A sprite puff at the crushers. Under 2 ms a frame |
| Reject plume | A few hundred sprites |
| Wake | The ring haze shader darkens a strip behind her (Σ lowered along her lane, fading in a day) |
| Materials | Hull kit: grey scuffed armour plate (a new `armour` detail kind: pitted, chipped, frost in the seams), white thermal paint aft, gold and silver foil tanks, bare truss |
| Markings | Functional only: small hazard marks at the jaw hinges and thruster quads, plain small labels. No livery, no stripes, no big numerals or registration letters |
| Frame rate | Inside the rings the field costs ~15 fps each for haze and sprites already, so aim for 90+ fps near her in the ring |

## 8. Stages

| Stage | What | Size | Risk |
|---|---|---|---|
| H0 | Class and figures in `shipclass.ts`; placeholder model; yards | S | Low |
| H1 | Model: head, jaws, bars, tanks, drive, far model; previews | M | Medium (needs a browser pass) |
| H2 | `sim/harvest.ts`: intake from Σ, gape, layer fraction, plant limit, tanks, rejects, screens wear; exact under warp; key `4`; hooks | M | Low |
| H3 | Armour: class factor, `armour` and `screens` parts, re-icing; `ringhit.ts` uses the factor on the head | S-M | Low |
| H4 | Harvest-lane autopilot, hazard look-ahead, lift-and-move, HUD | M | Medium |
| H5 | Visuals: jaws moving, mouth clip box, ice stream, reject plume, wake | M | Medium-high (fps) |
| H6 | Economy: bulk works price, monthly caps, capture's ice price | S | Medium (balance) |
| H7 | Later: NPC harvesters on timetables, a Saturn ring works station, other planets' rings (generic from each ring table) | L | Medium |

## 9. Concept renders

### `art/concepts/harvester-hero.png` (1536x1024)

**What it shows:**
- Three-quarter front, low over the ring sheet.
- A heavy, flattened, scuffed grey armoured head, unmistakably whale-like:
  - an overhanging upper jaw;
  - a long lower jaw;
  - between them about 40 tall vertical steel bars, with white ice chunks jammed against them and spilling at the lips;
  - floodlights under the upper lip.
- Behind it: a long open truss with gold and silver foil tanks, white cylinders, pipework, thruster quads and a lit drive at the stern.

**What is wrong:**
- **Solar panels on top:** they should be radiators, as on the barque.
- **The ring is drawn as a dense ice field like ground:** in truth, at τ ≈ 0.5 the pieces near her are metres apart, the sheet bright only edge-on into the distance.
- **The planet looks Jupiter-like with no rings:** in game, Saturn is drawn from data.

**Keep:** the head, the jaws, the bars and the armour texture.

### `art/concepts/harvester-sheet.png` (1536x1024)

**What it shows:**
- **Side and top views:** a wedge head of plated armour about a third of her length; a pipework plant section; six pairs of foil tanks in a truss (gold and silver alternating); a white crew module aft; the drive with a large dark shadow shield.
- **Front views:** closed, a blunt rounded armoured wedge with thruster quads at the corners; open, a wide oval mouth with about 25 vertical bars and a dark throat.

**What is wrong:**
- **Solar arrays again:** they should be radiators.
- **The open mouth is oval and taller than planned:** the plan wants it wider and lower, 56 x 20 m.

**A good base for the model.**

### A third prompt for later (not rendered)

"Realistic view from inside the open mouth of an industrial ice-harvesting spacecraft, looking forward out between rows of tall grey steel screen bars, chunks of white frosty ice drifting slowly in from a thin sheet of ring particles outside, floodlights on the bars, frost on scuffed armour plate, a vast pale gold planet beyond; functional markings only, no logos, no livery, no stripes, no large numbers or letters; as if photographed."

## 10. Open questions (with recommendations)

1. **Name:** Greenlandman or Whaler? *Greenlandman* (ice-strengthened whaler; matches Indiaman).
2. **Ice price:** a bulk works price (~60 cr/t inner system, capped monthly), and capture's ring ice brought to the same? *Yes to both.*
3. **A Saturn station** (a ring works in low orbit or at Mimas) to sell and refit near the rings? *Later (H7).* Not needed for H0-H5; she sells in the inner system.
4. **Armour factor:** 5 (survives a 50 m/s plane crossing laden)? *5.*
5. **Reaction mass from her own harvest, caloric bought:** *yes.*
6. **Spin ring for the crew:** *no by default* (trips are short); a variant.
7. **Grapple fit:** *yes*, for the pieces too big to bite.
8. **Ploughing damage:** keep the real figure (61% an hour empty at 2 m/s unarmoured, 12% armoured), so players learn to lift out of the plane? *Yes.*
9. **Other rings** (Uranus's dark narrow rings, Jupiter's dust): generic from each ring table once filled; intake falls with Σ, and the rejects rise with the dark share. *Generic, no special cases.*
