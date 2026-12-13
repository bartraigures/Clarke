# Easter eggs that obey real physics: plan

Status 2026-12-12: **owner decisions recorded; concept renders and floor textures made; R1 built and merged (`?rama`, orbit, autopilot, collision, exterior, interior visuals via `space.rama.eyeInside`); next R2 (docking at the rolling hub), then R3 (flying and landing inside).** The owner asked (2026-12-12): "make a plan for some easter eggs that work with real physics. Start with Rama." Everything below is a proposal by Claude. Settle the open questions with the owner before building.

The rule for every egg: it must be findable and usable with the game's real physics alone. No scripted teleports or fake orbits. Caloric fuel is still the only fiction. An egg is something a curious player can find by looking, flying and landing; nothing tells the player to go there.

---

## 1. The visitor (working name "Rama")

A huge alien cylinder falls in from interstellar space on a hyperbolic orbit, swings close past the Sun and leaves. The player gets one chance per saved game to catch it, match its speed, dock at its spinning hub, fly inside and land on the inside of the hull.

**This is a homage to the novel, not a copy of it.** Our own dimensions, our own interior and no names or text from the book. Whether the in-game name is "Rama" or an astronomer's designation (such as `4I/2027 A1`, after the real interstellar objects 1I, 2I and 3I) is the owner's call.

### The numbers (proposed)

| Quantity | Value | Why |
|---|---|---|
| Size | 50 km long, 20 km across (inner floor radius 8 km; the hull between is 2 km thick, the end caps 200 m) | The classic scale; dwarfs a 2 km station. |
| Spin | Period 240 s, four minutes as in the book (ω = 0.0262 rad/s) | ω²r = 5.48 m/s² on the inner floor: 0.56 g (owner, 2026-12-12). A Packet's 1 g drive lifts her off at about 60% throttle. |
| Floor speed | ωr ≈ 209 m/s | What a ship must match to land inside. |
| Hub roll rate | 1.5 °/s | Docking at the axis means matching this roll. The three ports on the flange across the passage mouth are 100 m off the axis: they move at 2.6 m/s. |
| Mass | ~1×10¹⁶ kg (GM ≈ 6.7×10⁵ m³/s²) | A hollow shell. Outside gravity is about 0.007 m/s², so the ship holds station beside it like an asteroid. |
| Hyperbolic excess speed | 35 km/s | Between 'Oumuamua (26) and 3I/ATLAS (58). |
| Perihelion | 0.25 AU, ~91 km/s | A Sun-dive. |
| Speed crossing Earth's orbit | ~55 km/s heliocentric | Rendezvous costs tens of km/s, so the player needs a torch flight. |
| Window | Seen at ~5 AU inbound, about 6 months before perihelion; gone past Jupiter about 6 months after | Enough time to fit out, fly out and explore. |

The Packet's Δv (exhaust speed 10,000 km/s) is far more than this needs. The real limits are acceleration, fuel **cost** and the time left in the window, which is the right kind of challenge.

### How it fits the code we have

- **The orbit:** `kepler.ts` already handles hyperbolas (`a < 0`, `e > 1`). The visitor is a `BodyDef` of a new `kind: 'visitor'` with `parent: 'sun'` and hyperbolic elements. `System.update` places it like any other body. `sphereOfInfluence` needs a guard because `a < 0` gives NaN. The visitor gets no SOI, like Phobos, so ships hold station beside it.
- **Getting there:** the autopilot treats it like a station or small moon: rendezvous, then hold station. Lambert on long hyperbolic arcs needs a test; "Fast" torch transfers should cover it. Hand flying works unchanged.
- **Collision:** a spinning cylinder shell. `collision.ts` already has rotating rings; this is one ring 50 km wide with capped ends, plus damage.
- **Docking:** ports on the still axis of the end cap. Docking with a rolling port (match 1.5 °/s of roll, then the ≤6° and ≤0.4 m/s capture rules) is new and is the physics puzzle of the egg. Attitude hold (`t`) gets a "match roll" mode; the dock autopilot (`g`) learns it too.

### Stages

**R0: interstellar objects, real ones first.** Add the real 1I/'Oumuamua, 2I/Borisov and 3I/ATLAS on their published hyperbolic elements (fetched from JPL's small-body database, a few kB; needs the owner's permission). By the game's date they are all heading out: 3I/ATLAS is about 13 AU out at 58 km/s, and it can be chased with a torch. This tests the whole hyperbolic-body path (placing, labels, "Go to" menu, autopilot rendezvous) on real data before anything invented appears. It is a small egg in itself.

**R1: the cylinder seen from outside.**
- Its orbit is seeded per saved game (see the open questions), and it shows up only once it is "discovered" (in range of the observatories, about 5 AU). After that it has a label and an entry under **Visitors** in the "Go to" menu.
- The discovery is announced only by a line in the station services notices: "Observatories report a large object on an unbound orbit…". No mission, no marker beyond the label.
- The model is built in code: a smooth grey hull, faint seams, end caps with a still central hub and fine radial structure. Clearly *not human* engineering, so it should not use the hull kit's foil, paint or markings. A concept render first, with a generic prompt that names no book, film or artist.
- Rendezvous, station holding and collision, with the right rotation shown (its hull moves at 264 m/s).

**R2: docking at the axis.**
- Hub ports on the axis; the ship must roll with the cylinder to dock.
- Once docked, the ship spins with it. Undocking leaves the ship with that roll rate, which the player must stop.
- An airlock into the interior is "open": a passage along the axis big enough for the Packet.

**R3: inside.** This is the best of the physics, and the hardest to build.
- **No real gravity inside, only rotation.** The ship moves in straight lines (inertial frame); the floor turns under it. Let go at the axis and you float. Drop from 1 km "up" and you land well "spinward" of the point beneath you (Coriolis). A ballistic hop curves.
- **Landing on the floor** needs the ship to match the floor's 209 m/s. The touchdown rules are the existing ones (≤2 m/s down, ≤1 m/s across, ≤5° tilt), measured against the moving floor. Hovering "above" the floor means thrusting toward the axis to supply ω²r, which is what the player feels as weight. The readouts switch to the rotating frame (height above floor, speed over floor, apparent g).
- **Air:** the interior air turns with the cylinder. A first, simple drag model (drag against the local air velocity ω×r, slow speeds, no heating) is real physics and is the groundwork for atmospheric flight (roadmap item 3). Simpler alternative for a first cut: no air.
- **Visuals:** the landscape curves up overhead on all sides and meets itself over your head; light comes from long strips along the hull. An inner sea band, structures near the ends, a stepped end cap. Our own design, nothing copied from the book. A camera on the floor (`surface.eye`) is needed to see it properly.
- The landing code today assumes gravity pulls toward a body's centre (`surface.ts`, `surfacepilot.ts`). Inside, "down" points **away** from the axis and comes from rotation alone. This needs a new frame (`sim/spinhab.ts`): an inertial integration against a rotating floor, plus instruments in the rotating frame. The descent autopilot (`1`, `2`) could work there later; hand landing comes first.

**R4: departure.**
- Near perihelion it makes one burn deep in the Sun's well (the Oberth effect: the most change in final speed per unit of Δv). Real physics means it must throw out something: a visible, very faint drive glow (reuse the far-off drive glint) and conserved momentum. An optional lore hook: its drive glows like a caloric torch, a hint at where caloric came from. Owner's call.
- The burn bends the outbound hyperbola so that its asymptote points at a **real catalogue star** (picked from HYG as the star nearest the new direction). The star map shows where it is going.
- **If the player is still inside when it leaves,** they go too. At 35-odd km/s the nearest star is tens of thousands of years away. The game's star-flight code can play that out honestly: home time and ship time are almost equal at that speed, so the date jumps by millennia. The player can of course just fly out of the open axis before then.

### Owner's decisions (2026-12-12)

1. **Name: Rama.**
2. **Trigger: a URL switch for now** (`?rama`, tidied from the address like `?credits`). Later it arrives on a fixed date. The book catalogues it as "31/439" (the 439th find of 2131), so the proposed date is **2131**; the owner first suggested 1 January 2200. Settle it when the date mode is built.
3. **No reward.** The trip is the reward.
4. **Air inside** (co-rotating, simple drag).
5. **The landscape resembles the book's,** with textures made with OpenAI. Concepts: `art/concepts/rama-exterior`, `rama-interior-a` (the best match), `rama-endcap`, and `rama-interior-b` (too green; the interior is barren). Floor tiles, top-down: `rama-tex-north` (grooved field plain, block towns), `rama-tex-sea` (ring sea, walled tower island, cliff shore), `rama-tex-south` (hexagons, ribs, rings, spires, domes). Converted to `public/textures/rama/floor-*.jpg`. Prompts name no book, film or artist.

Layout of the inner floor (radius 8 km, circumference 50.3 km, length 50 km): three land bands, each about 1/6 of the circumference, alternating with three light troughs of the same width. The ring sea is about 10 km wide across the middle, with the island in it; the south shore is a 500 m cliff. North of the sea: the field plain; south: the stranger plain. North end cap: three great stairways from the hub to the floor. South end cap: a great central spike ringed by six smaller ones.

---

### To fix later (owner, 2026-12-12)

Seen in the browser after R3 was merged:
- Labels of solar-system bodies (Sun, Venus, Halley, asteroids) show through the hull while the camera is inside Rama. Hide labels that are behind the hull when the eye is inside.
- The light troughs read as plain white bands with fine lines, not glazing. Give them depth and structure: recessed glazing, visible frames and mullions, a softer glow.

## 2. Other eggs: a short list

Each one rests on code that exists or on code that the visitor builds anyway.

| Egg | Physics hook | Cost |
|---|---|---|
| **Historic landing sites.** Lander stages, rovers and laser reflectors at their real latitude and longitude on the Moon and Mars. Land beside them by hand (`surface.landAt`). Generic hardware models with no insignia or logos. | Real coordinates on the real height map; low-g landing. | Small: models plus a list of sites. |
| **Deep-space probes on their real escape paths.** The two Voyagers, the two Pioneers and New Horizons, at their real positions (Voyager 1 is about 170 AU out at 17 km/s). They are tiny and dark: finding them means flying to where the orbit says they are. | Hyperbolic orbits (R0 code). Light delay to Earth shown. | Small once R0 exists. Elements from JPL Horizons (permission). |
| **The car in orbit.** The sports car launched in 2018, on its real heliocentric orbit (a ≈ 1.32 AU). Unbranded red roadster. | Real elements; rendezvous with a 4 m object. | Small. |
| **Earth's quasi-moon.** Kamo'oalewa on its real heliocentric orbit. Followed with Earth in view, it loops round Earth once a year while never orbiting it. | Pure Kepler rails produce the loop. A "relative to Earth" orbit view would show it. | Small (plus an optional rotating-frame plot). |
| **Jupiter's Trojans.** A derelict probe 60° ahead of Jupiter, among the real Trojans. Rails at Jupiter's orbit, shifted 60° in phase. | Lagrange-point geometry (stable only as rails in patched conics, which matches the real long-term behaviour). | Small. |
| **Fastest human.** A quiet note in the log when the ship beats the Parker Solar Probe's 192 km/s at a Sun-dive perihelion. Again at 1% of c, 10%, 50%. | Plain speed relative to the Sun; star-flight speeds. | Tiny. |
| **Compound interest across relativity.** Credits left in a station account earn interest in *home* time. A player back from a long relativistic crossing finds decades of interest waiting. | Ship clock vs home clock (already in `starflight.ts`). | Small, but it touches the economy: check the balance with the owner. |
| **Life under the ice** (planned 2026-12-13: `docs/oceanlife.md`). Rare, light-shy, gelatinous life in a few ice-covered oceans, generated per world from its ocean record (most barren). Seen only with lamps dimmed, as faint blue-green pulses; photograph and sample for the science buyer; a ghostly giant veil as the trophy. | Chemosynthetic energy budget (vents, radiolytic oxidants) sets how much life there can be; darkness, cold and sonar. | Medium: after oceans O3 (rendering) and O4. |
| **Ancient megastructures at far stars** (planned 2026-12-13: `docs/megastructures.md`). About five silent, dark, millions-of-years-old structures (a ruined collector swarm, a stellar-engine mirror, a spinning ring habitat, a Lagrange-point derelict, a quarried planet) at unnamed stars 150-1,500 ly away, seeded per game; never mentioned in the interface. | Light pressure, orbits, hoop stress, heat; real distances and relativity (10-14 years aboard, centuries at home); from afar only a star that flickers or goes missing, seen from the right other star. | Small (M0) to large (ring habitat, after Rama R3). |
| **Saturn's rings, close up** (already on the owner's list). A rare egg inside them: a small moonlet with a "propeller" gap, as Cassini really saw. | Ring particle field (future work). | Large; comes with roadmap item 7. |

## Suggested order

1. **R0** (real interstellar objects): small, all real data, and it proves out hyperbolic bodies.
2. The cheap list eggs that use R0 code: probes, the car, Kamo'oalewa, landing sites.
3. **R1 → R2** (the visitor seen from outside, then docking with a rolling port).
4. **R3** (inside), which shares work with atmospheric flight.
5. **R4** (departure).
