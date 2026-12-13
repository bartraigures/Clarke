# Player-built stations

Owner, 2026-12-13: "I'd love to be able to have users build new orbital and surface stations."

This is a plan only; no game code is written yet. Figures marked *(first guess)* are starting values to tune in a balance test, the way mining's were (`docs/mining.md`).

Rules it keeps (CLAUDE.md):

- **Real physics:** real orbits, real mass, spin gravity from real rotation rates, heat leaves by radiators.
- **Open world:** whatever the builder does for you, you can do by hand.
- **Generic from data:** the same rules on every world (Sol's or a generated one), using its gravity, air, ground, light and temperature.
- **Hardware look:** bare truss, foil, white thermal paint, radiators.
- **Station shape:** a still hub carries the ports and only the habitat rings turn.
- A finished player station is **just another station**: it has a label, appears in Go to, takes the docking autopilot, has a market and berths, and NPCs call at it.

---

## 1. How building plays

### 1.1 Two routes to a station

| Route | What the player does | Cost and time |
|---|---|---|
| **Found a station** (light) | At any yard, choose a site (an orbit round a body, or a point on the ground) and a prefab layout ("Outpost", "Fuel depot", "Ore works", "Port"). Pay, then wait. | The builder's price (modules plus a contract fee, about 25% *(first guess)*). The wait is the real transport time from the yard to the site plus assembly days. |
| **Build it yourself** | Buy modules at a yard, carry or tow them to the site, and fit each one to a free port (orbit) or set it down on levelled ground (surface). | Module prices only. The time is your own flying. |

The builder's work is real. Its hoys and lighters fly real voyages (they are NPC voyage records, `traffic.ts` and `legestimate.ts`) and show in Contacts (key `7`). You can meet them, watch the berthing, or race them. A contract can be stopped part way, and the modules already delivered stay yours. Anything the builder can do, the player can also do by hand, with the same modules and the same rules.

### 1.2 Modules (orbital)

Every module is a real object. It has a mass, a size, ports at known places (a **module port** is a common berthing ring, separate from the ship docking ports), and a role.

| Module | Size, mass *(first guess)* | What it does |
|---|---|---|
| **Core** (still hub) | 30 m x 60 m, 400 t | Holds the crew, control, a small hold, 6 module ports, 4 ship ports and a 1 MW caloric plant. A core on its own is already a station (B0). |
| **Docking hub** | 25 m node, 120 t | Adds 6 ship ports (two size classes: ordinary, and great for a barque) and 2 module ports. |
| **Truss segment** | 50 m, 30 t | A spacer. It carries pipes and power, keeps approach corridors clear, and puts radiators and arrays out of the way. |
| **Habitat ring pair** | radius 100 to 600 m | Two rings turning opposite ways on one axle off the core (section 2.2). Crew and population live here. Sold only in counter-rotating pairs. |
| **Radiator wing** | 40 x 15 m, two-sided, 25 t | Rejects heat (section 2.3). |
| **Solar array** | 40 x 40 m, 20 t | Power that falls off with the square of the distance from the star (section 2.3). |
| **Caloric plant** | 60 t | Reactor power: 20 MW, burning caloric from stock. |
| **Tank farm** | 2,000 t of water, 80 t dry | Stores propellant and water for fuel sales. |
| **Cargo store** | 5,000 t, 150 t dry | Market depth: the stock the station can hold. |
| **Refinery** | 900 t, 15 MW | Takes ore and captured rocks and makes structural goods, alloys and water (section 3.4). |
| **Ice plant** | 300 t, 4 MW | Melts and cleans ice (ring ice, comet ice, ice rocks) into water. |
| **Shipyard frame** | 200 m open frame, 600 t | Repairs, fits gear, and later builds modules on site. |
| **Mining plant** | (surface only, 1.3) | |

### 1.3 Modules (surface)

| Module | Footprint *(first guess)* | What it does |
|---|---|---|
| **Landing pad** | 60 m disc, levelled and sintered | A pad (`SurfaceSite.pads`). Must be 300 m or more from other works, or behind a berm (2.5). |
| **Habitat** | 30 m, buried under a regolith mound | Crew. Shielding comes from 2 to 3 m of regolith piled on top. |
| **Berm** | a 200 m arc, 6 m high | Stops landing-burn ejecta. Pushed up by a dozer rover (`sim/rover.ts`). |
| **Power** | solar masts, or a caloric plant plus radiators | The same rules as orbital power. |
| **Tank farm, cargo store** | as in orbit | |
| **Mine** | 200 m pit, conveyor | Digs ore at the site's grade (`mining.ts rockOf` and the site grade). |
| **Ice plant** | 60 m hall | Needs ice in the ground (icy worlds, polar cold traps). |
| **Well head** | as `well.ts` | On ice-shell ocean worlds (Europa). The ocean is reached through the existing well (`sim/well.ts`, `sim/hydro.ts`). |
| **Mass driver** | 1 km rail | Throws ore to orbit. Only on low-g, airless worlds (a later stage). |
| **Printer** (gantry module or rover) | 25 t gantry, or 8 t rover | Prints pads, berms, shelters and habitat shells from the ground itself (section 2.7). |

### 1.4 Getting modules to the site

- **In the hold:** a small module packs into a container lot (truss, radiator, array, tank shell; 300 t or less fits the Packet's hold). It is a `CargoLot` of a new kind, carrying a module id, with its mass counted by `loading.ts`.
- **Towed:** a pressurised module (core, hub, ring segments, refinery) is too big for a hold. It has a **grapple fixture** at one end, so a Hoy (or a Packet with a grapple) clamps it and pushes it. This uses the same clamp and push rules as rocks (`grapple.ts`, `ship.ts advanceClamped`, `pairpilot.ts`). Example: a Hoy carrying a 400 t core has about 120 x ln(850/550) = 52 km/s of delta-v, enough for Earth to Mars and back.
- **Flown down (surface):** a surface module comes with a one-shot **descent stage** (legs, tanks, engines). It is a fleet ship of its own (a class `'module'` in `shipclass.ts`), flown by the landing autopilot (`surfacepilot.ts`) or by hand. Once it is down and in place it stops being a ship and becomes part of the base. This is the open-world way: you can land a habitat anywhere a lander can land.

### 1.5 Assembly

**In orbit:** bring the module within 50 m of a free module port, at 0.2 m/s or less, with its own port facing it within 10° *(first guess)*. The station's arm then **berths** it: the arm takes the last 50 m, as a robot arm berths cargo craft today. The rule is a `judgeBerth` like `docking.ts CAPTURE`, with looser figures, because an arm does the last metres.

- **Hand:** fly the Hoy to that box yourself.
- **Auto:** a berthing autopilot that is the docking autopilot with the clamped pair as "the ship" and a module port as the target (`dockpilot.ts`, pair figures from `grapple.ts pairFigures`).

**On the ground:** land the module on a spot in the base's levelled area. A slide of up to 20 m to its exact place is allowed (crawlers). Placement rules are in 2.5.

**Founding:** the first core released at rest in an orbit becomes a station body (B0). Its orbit is the core's state, turned into elements by `kepler.ts`.

---

## 2. Physics and engineering

### 2.1 Orbit choice and station-keeping

- Station bodies are on Kepler rails with `mu: 0`, as today. A station keeps a fixed inertial attitude: `collision.ts toStation` and `fromStation`, rings' axis north. Built stations use the same frame, so modules are placed in station axes and nothing turns.
- **Where:** a station may orbit any planet, moon, dwarf planet or asteroid, or the star itself (the open world: "stop anywhere"). Patched conics have no third bodies, so an orbit stays fixed for ever except for drag. Lagrange points are not modelled; say so in the panel and offer none.
- **Drag:** below `airsafe.ts airSafeRadius` (the air's top plus a margin), the station pays to stay up. The drag is `0.5 rho v^2 Cd A`, with rho from `aero.ts density(airOf(def), h)` and A the station's frontal area summed over modules (arrays and radiators count edge-on or face-on as built). The decay is worked out exactly over the elapsed time, like `heat.ts stepHeat`, so warp makes no difference. Reboosting draws water from the station's own stock at the station's own exhaust speed (a modest 40 km/s ion-class thruster *(first guess)*, not a torch).
  - Example: a 2,000 t station of 4,000 m² Cd·A at 400 km round Earth (rho about 3e-12) needs about 0.4 N, about 15 m/s a year. That is cheap to pay. Without stock, the station decays in years and then burns up.
  - Placing is refused if the orbit's periapsis is inside the air's top (`aero.ts airTopRadius`) or the low-orbit floor from `loworbit.ts`.
- **Rings:** a station inside Saturn's ring plane is hit by ring pieces (`ringhit.ts`). Allow it only in named gaps, or above or below the plane. Taking ring ice from a "ring orbit" station is a selling point (3.4).
- **Generated systems:** `starsystem.ts` already keeps its stations above the air (`airSafeRadius`). A player station there uses the same rule.

### 2.2 Mass, spin and stresses

- **Spin gravity:** `omega = sqrt(a / R)`. This is the one rule, generalising `collision.ts wheelRate`, which assumes 1 g at the station's radius. A built ring has its own R and a target a (0.3, 0.5 or 1 g).
  - At 1 g: R = 224 m gives 2.0 rpm; R = 600 m gives 1.2 rpm.
  - Default limit 2 rpm (comfort). Open question 7.
- **Hoop stress** of a spinning rim from its own mass: `sigma = rho v^2 = rho a R`, multiplied by (1 + contents/structure).
  - Steel at 1 g and R = 600 m: about 46 MPa x 2. Easy.
  - At R = 2,400 m (High Dock's size): about 185 MPa x 2. That is near the working limit for steel, so the biggest rings need the costlier "composite" ring option. This is the real reason ring size costs more than its length.
  - Validation refuses an over-stressed ring and names the stress.
  - Pressure hoop stress in the tube (`p r / t`) is folded into the ring's dry mass per metre, not simulated.
- **Counter-rotation:** rings come in pairs turning opposite ways, so the hub carries no net angular momentum and stays still (the existing designs already do this). Spin-up energy is `0.5 I omega^2`, a few GJ, which is small. Spin-up takes a day of station power, shown as "ring spinning up".
- **Balance:** pairs must be symmetric about the axle. Off-axis masses (hubs, refinery) do not matter, because the hub does not turn.
- **Mass** affects nothing on rails (`mu: 0`). It is used for module prices, delivery delta-v, and docking (none).

### 2.3 Power and heat

- **Solar:** `heat.ts sunlightAt(parent, r, t)` gives the distance and the star's luminosity, so it is generic.
  - Arrays give about 25% of 1,361 W/m² at 1 AU, scaled by `L / d^2`: 340 W/m² at Earth, 13 W/m² at Jupiter.
  - In a low orbit, eclipse takes up to about 40% of each orbit. Store the energy, or carry a caloric plant.
  - A shortfall slows the works first; the crew comes last.
- **Caloric plant:** steady power at a caloric cost per MWh, set from `trade.ts` caloric figures so that it matches the ship drives. This is where the fictional fuel earns its keep away from the sun.
- **Heat:** a station has its own heat store, solved exactly as `heat.ts stepHeat` solves a ship's.
  - Loads: hotel load (`HOTEL_BASE` plus `HOTEL_PER_CREW` x crew), works waste heat (refinery, ice plant, plant inefficiency), and sunlight (`sunLoad`).
  - Rejection: radiator area x `perSquareMetre(T)`. At 300 K that is 830 W/m² of panel (both faces).
  - Example: a 200-crew station with a running refinery is about 25 MW of heat, which needs about 30,000 m² at 300 K, or 4,000 m² of hot (500 K) refinery radiators. Radiators are therefore a big share of what a station is, and that matches the hardware look.
  - Overheating slows the works. It never hurts docking ships, in keeping with the owner's rule that heat never limits normal flying.

### 2.4 Ports and approach corridors

- Each ship port faces outward. Its **corridor** is a cylinder from the port out along its axis to the zone edge: porttrack's `GATE_N` to `ZONE` lines, the same test `stationGeo` uses for moorings.
- Validation refuses a module whose shape comes within 60 m *(first guess)* of a corridor, or of a ring's swept volume.
- Every ship port needs a clear corridor, or it is closed: shown greyed, and never given to NPCs.
- **Size classes:** an ordinary port takes a Packet, Hoy or pinnace. A great port takes a barque (as `Port.great` on carriers).
- **Moorings** come free from `porttrack.ts stationGeo` once the ports and reach are generic.

### 2.5 Collision shapes

- `collision.ts stationClearance` today is a distance function for two fixed designs (drum and spine), built from `layout()`.
- A built station needs a **union of module primitives**:
  - capsule (truss, core)
  - box (radiators, arrays, yard frame)
  - torus (ring, turning at its own rate)
  - spoke capsules (turning with their ring)
  - sphere (tank)
- The union is the minimum of each primitive's own distance. A coarse bounding-sphere tree keeps the cost down for 100 or more modules.
- Hits and damage use the existing `collide()` and `damageFromEnergy`. NPC keep-outs use `harbour.ts` and `shiphit.ts`, through the same distance function.

### 2.6 Surface: ground, levelling, dust

- **Site test:** use `worldground.ts surfaceAt(def)` (slope, material, liquid) over the footprint.
  - Refuse liquid (`isLiquid`) and slopes over 12° (the existing topple rule).
  - Slopes of 5° to 12° need levelling (a dozer rover's days, or the builder's fee).
- **Air:** worlds under thick air (`airSeverity(def) === 'thick'`) can be served only by lighters (as `traffic.ts solPorts` already rules). Allow building there, but NPC traffic then comes by lighter only.
- **Gravity:** the landing autopilot fails above about 3.6 g. Module descent stages are rated per world, as a ship class is.
- **Levelling:** a built base adds a `Levelled` patch (`surface.ts levelled`, `apronGround`) to the ground of its body. This is the mechanism Midbay Hard and the generated bases already use (`landings.ts registerSites`, `worldground.ts groundFor(def, sites)`), so the terrain patch, shadows and landing all see the new flat ground.
- **Dust and ejecta:** on airless worlds, a landing burn throws regolith at 1 to 2 km/s for kilometres. The rule: a pad within 300 m of a habitat, tank or array, with no berm between them, damages those works a little on each landing *(first guess: 0.5% per landing)*. This is what drives berms and pad spacing; `baseworks.ts` already keeps pads clear of works by the same thinking. The plume's dust sheet (`render/plume.ts dust`) is already drawn.
- **Shadows:** surface modules join the caster map (`render/castershadows.ts`) as the bases do.

### 2.7 Printing with the ground (owner, 2026-12-13: "3d print regolith into habitats")

Owner's idea: on the surface you need not only land prefab modules. A printer lands with a small kit and builds most of the base's mass from the ground it stands on. Only the airtight liner, the airlocks and the machinery come from a yard.

**Methods.** Each method needs its own feedstock, energy and conditions. Every figure below is *(CHECK)* against the literature before it is fixed.

| Method | How | Energy *(CHECK)* | Print rate per printer *(CHECK)* | Needs | Limits |
|---|---|---|---|---|---|
| **Microwave sintering** | Heat regolith grains to about 1,100 to 1,200 °C until they fuse. Lunar regolith couples well (it holds nanophase iron). | Heating 1 kg by about 1,100 K takes about 1.1 MJ. With losses this is 3 to 5 MJ/kg, or 7 to 12 GJ/m³ at about 2,300 kg/m³. | About 1.5 m³/day at 200 kW. | Power only. | Slow. Best for surface layers 5 to 10 cm thick (pads, roads) and thin shells. |
| **Solar sintering** | A Fresnel lens or mirror focuses sunlight onto the grains (as in ESA's lunar brick tests). | No electricity; sunlight about 3 to 5 MJ/kg. | 0.5 to 2 m³/day per 10 m² of collector at 1 AU, scaled by `L / d^2` and sun elevation. | Sunlight. | Stops at night (14 days on the Moon) and fails far from the star. Generic from `heat.ts sunlightAt` and the local sun angle. |
| **Binder jet** (magnesium oxide or polymer binder) | Lay a layer of loose regolith and spray binder onto it. | About 0.2 MJ/kg of machine energy. | 10 to 25 m³/day. | Binder about 5 to 10% of mass, carried in from a yard as the good `structural`, or made from carbon-rich ore at a refinery. | Uses imported mass, so it costs money for every cubic metre. |
| **Sulphur concrete** | Molten sulphur at about 130 to 140 °C is mixed with about 75 to 80% regolith aggregate by mass, then extruded. | About 0.3 to 0.5 MJ/kg. | 15 to 30 m³/day. | Sulphur: local on Io, in Mars's sulphate soils, or from troilite at a refinery. Otherwise it is brought in. | Softens above about 115 °C, so it is refused where the surface's day temperature exceeds about 100 °C (Mercury's day side, hot worlds). This is a generic rule from the world's temperature record. |
| **Regolith cement** | Portland-style cement made from calcium-rich soil. | 1 to 2 MJ/kg (kiln) | 10 m³/day | Water about 10% (from an ice plant) | Water is dear; it suits icy and Mars-like worlds. |
| **Ice printing** | Water ice or an ice and regolith mix, sprayed and frozen in place (Mars "ice house" studies). | Melting and freezing about 0.4 MJ/kg | 10 to 20 m³/day | Ice in the ground, or water from stock | Only where the surface stays well below 0 °C (worlds below about 200 K); ice also makes good radiation shielding. |

**Which ground can be printed.** This is generic, from each world's data and never a per-world list:

- **Rock type** comes from `mining.ts rockOf(def)`:
  - C (carbon-rich): friable, so it prints well with binder or cement, and makes poor sinter.
  - S and V (stony, basaltic): sintering, sulphur and binder all work.
  - M (metal): its fines sinter well, but digging them costs a lot (`mining.ts` 300 kJ/kg).
  - I (ice): ice printing.
- **Material at the spot** comes from `worldground.ts surfaceAt` (`'regolith' | 'rock' | 'ice' | 'sand' | 'soil' | 'snow'` print; `'lava' | 'water' | 'sea'` do not). Bare rock must be crushed first, at the energies in `mining.ts`.
- **No solid surface means no printing.** This covers gas and ice giants (`isBottomless`), liquids, and lava.
- **Low-g rocks** (asteroids): the shell weighs almost nothing, so printing is easy. Anchoring follows `landings.ts anchorsHold`.

**Structure.**

- **Real loads:** a printed shell is strong in compression and weak in tension. A dome or barrel vault carries its own weight (and any pile of loose regolith on top) in compression.
- **The liner holds the air:** internal pressure is far larger than the weight of the shell.
  - Example: 3 m of regolith at 1,600 kg/m³ weighs about 7.8 kPa on the Moon and about 18 kPa on Mars, against 101 kPa of air inside.
  - So the air pressure is held by an **inflatable liner** inside (the bought part, carrying the pressure in tension and anchored to a printed footing), not by the shell.
  - The game states this as a rule, not a stress solver: printed shell plus bought liner equals habitat.
- **Shielding:** micrometeorites are stopped by tens of centimetres. Thermal swing is buffered by about 0.5 m. Cosmic rays need 1 to 3 m of regolith (about 150 to 500 g/cm²) *(CHECK)*, and a thin shell can be topped up with loose regolith pushed on by a dozer rover. The habitat's crew rating comes from shell thickness: under 1 m it is a "shelter" (short stays), 2 m or more makes it a "habitat".

**Pads and berms first.**

- **Pad:** a sintered pad needs only its top 5 to 10 cm fused. A 60 m disc is then about 280 m³: weeks with one sintering printer, days with binder.
- **Dust:** a printed pad cuts landing ejecta almost to nothing. On a printed pad the dust rule in 2.6 does not apply and the plume's dust sheet (`render/plume.ts dust`) is off.
- **Berm:** a printed berm (or a pushed one) does the same for a bare landing spot nearby.

**The printer.**

- **Gantry module:** 25 t, landed with a descent stage like any surface module. It prints inside a 40 m frame (pads, shelters, habitat shells in place), then crawls to the next job.
- **Printer rover:** 8 t, a rover class in `sim/rover.ts`, carried down by a pinnace or Lighter. It is slower, but it can print a pad far from any base, anywhere a lander can land (the open-world rule).
- **Power:** from the base's power works, or the printer's own arrays or caloric plant (2.3). Waste heat goes into the base's heat store (`heat.ts stepHeat`). A sintering printer is mostly a heat engine, so its radiators set the pace.
- **Feedstock:** the printer digs its own feed at `mining.ts digRate` energies, so it is slower on hard ground. Binder, sulphur or water come from base stock.

**Growth over game time: exact under warp.**

- **The rate:** a print job (pad, berm, shell) has a volume and a method. Its rate is piecewise constant between events: sunrise and sunset for solar methods, power shortfall, feedstock running out, and job done. Progress is integrated exactly between those events, as `mining.ts` mines exactly under warp. Any warp gives the same result.
- **Saves:** jobs go in the `stations` save section (volume done, time of the last update).
- **Example *(first guess)*:** a 10 m radius habitat dome with a 2 m shell is about 1,500 m³. That is about 900 days for one sintering printer at 200 kW, about 80 days with sulphur concrete, and about 2 weeks with a team of five binder printers. Faster costs more: more printers, more power, or imported binder.

**How it looks.** Generic, from the world's data, with no per-world art:

- **Colour:** the ground's own colour and tone (`render/base.ts groundColour(type, bodyColour)`, `render/groundtone.ts`) and the regolith texture (`structkit.ts REGOLITH`).
- **Tint by method:** sintered surfaces are darker and slightly glassy (more specular, lower roughness). Sulphur concrete is tinted pale yellow-grey. Ice is translucent blue-white. Binder-jet surfaces are matte and close to the ground's own colour.
- **Layers:** printed layers show as fine horizontal banding at the layer height (2 to 5 cm, a shader stripe on height above the footing). Coarser lift lines every 0.5 m. Loose regolith piled on top looks like the ground around it.
- **A shell being printed** is drawn whole and clipped in the shader at the current print height (a uniform). The geometry is never changed, as `render/release.ts` requires. A dust haze sits at the print head while the printer works.
- **Shadows:** printed shells are casters (`render/castershadows.ts`).

---

## 3. Economy

### 3.1 What a station is in the market

- A built station is a market site (`trade.ts StationSite` passed to `addSites`) with a profile built from its modules, not only from its world:
  - `env` from its parent, as `environmentOf` already does generically;
  - `affinity` leanings from its works (ice plant: water +0.8; refinery: ores −0.8, structural and alloys +0.5; habitat: food and medicines −0.5);
  - `dev` from its size (crew and cargo stores).
- **Owned stock is real.** NPC stations' stock relaxes towards an equilibrium (`stockAt`). An owned station's stock is a ledger: what you deliver, what its works make, what NPC traffic buys or sells (`shipTraffic`), and what its crew eats. Prices still come from the same pricing (k, spread, drift) around that real stock, so NPCs trade with it sensibly.
- **Owner's take:** the spread on every trade, docking fees, fuel margin, refinery tolls and rent. All of it goes to the station's **account**, which the player draws on when docked there (or anywhere, after a light-time delay, once comms are in).

### 3.2 Services it offers (by module)

| Service | Needs | Hooks into |
|---|---|---|
| Fuel (water, and caloric if stocked) | tank farm | `fuelQuote`, `buyFuel`, `landerWaterQuote`, priced from its own stock |
| Cheap fuel from local ice | ice plant, plus ice rocks, ring pieces or comet ice delivered | `capture.ts` (rock type `I` gives water), `ringpieces.ts` |
| Refinery for captured rocks | refinery | `capture.ts haulBuyer`: a refinery that takes its ores; `refineryOres` reads the profile |
| Repairs | shipyard frame | `repairQuote`, `partRepairQuote` (station has a yard) |
| Fittings, grapples, arms | shipyard frame | `grappleSoldAt` and the yards lists in `shipclass.ts`, `arms.ts` (later) |
| Berths for your fleet | docking hub | `fleet.ts` stow; NPC berths through `harbour.ts` |

### 3.3 Running costs and crew

- **Crew:** each module needs crew *(first guess: core 12, hub 4, refinery 30, ice plant 10, yard 40, ring pair holds 500)*. This uses the `crew` numbers ships already carry (`shipclass.ts`).
  - Crew eat food and use medicines from the station's own stock, about 2 kg and 0.05 kg a day each *(first guess)*.
  - They are paid wages per day.
  - Short of food: works slow, and after weeks the crew leaves.
- **Maintenance:** 2% of module price a year *(first guess)*, paid in structural goods and machinery from stock, or in credits.
- **Station-keeping:** water for reboost in drag (2.1).
- **Power:** caloric for the plants (2.3).

### 3.4 Tie-ins

- **Mining:** a station next to a rich site (`mining.ts` grade cells) buys your ore at a low price and refines it on the spot.
- **Moving asteroids:** a captured rock parked by the station (`capture.ts`, `pairpilot.ts`) is raw material. Its tonnes go into the refinery at its rock type's ore. A metal rock parked at your own refinery is the big money move. Rock can also be **building material**: refined structural goods and alloys pay up to half of a module's price when it is built at your own shipyard frame (a later stage).
- **Ring ice:** a station in a ring gap with an ice plant turns pieces taken with the grapple (`ringpieces.ts`) into water. This makes the outer system's fuel depot.
- **Oceans:** a surface base on an ice-shell world (Europa) can add a well head. `well.ts wellOf` and `underMarket` already give a well head's market leanings (`WELL_HEAD_BIAS`: cheap water, specimens). Built, the player's well head reuses that whole machinery: the bell, the shaft, and the Phorcys from `hydro.ts`, with its smack in the water frame.
- **Comets:** comet ice delivered to an ice plant (`docs/comets.md`).
- **Trade routes:** a fleet ship on an automated route (owner's idea 13) between your station and a big port is the natural supply line.

### 3.5 NPC traffic

- `traffic.ts SOL_GROUPS` is a fixed, seeded timetable of 400 ships. `solPorts` lists three station ids by hand.
- A built station starts to get calls once it has a market, docking hub, fuel and crew.
  - **Callers:** a new group of tramps and sloops, `n` growing with the station's size and how long it has stood *(first guess: 2 ships at founding, up to 30)*.
  - Their timetables are seeded from the station's id, so the existing 400 ships keep their timetables (the `npcs` save section keeps `seed` and `done`).
  - Lines (liners) are added only for big stations (open question 3).
- Arriving NPCs pay docking fees and trade through `shipTraffic`. The TRAFFIC board shows them as for any port.

### 3.6 Costs and payback *(all first guesses, to balance)*

| Build | Price | Income at a busy site | Payback |
|---|---|---|---|
| B0 outpost (core only, fuel from stock you deliver) | 300,000 cr | 1,000 to 3,000 cr a day (fees, fuel margin) | about 6 months game time |
| Fuel depot with ice plant in a ring gap | 900,000 cr | 4,000 to 8,000 cr a day | about 6 months |
| Ore works (refinery, radiators, plant) | 3,000,000 cr | 10,000 to 30,000 cr a day with rocks delivered | 6 to 12 months |
| Full port (2 hubs, ring pair, yard) | 15 to 25 million cr | 50,000 cr a day and up | 1 to 2 years |

Compare: Packet 1.5M, Barque 2.4M, Hoy 180,000. A trader with 100,000 cr earns a few thousand a day. Building is the late-game sink for credits. A balance test (as `mining.ts` has its whole-trip estimator) should check payback against plain trading.

---

## 4. The code today, and what must become generic

### 4.1 How stations are defined and drawn now

| Thing | Where | Today |
|---|---|---|
| Definition | `sim/sol.ts` `SOL` array (highdock, tranquil, marsroads, joveroads, meridian, halcyon), `FLOATS` (aerostats); `starsystem.ts` `station()` for generated systems | `BodyDef` with `kind: 'station'`, `radius`, `design` (`'drum' \| 'spine' \| 'truss' \| 'needle' \| 'aerostat'`), elements |
| Shape | `sim/collision.ts layout(station)` | Every dimension is a fraction of `radius`, by design. `wheelRate` assumes 1 g at `radius`. |
| Ports | `sim/docking.ts stationPorts` | Switch on design: 24 on a drum, 40 on a spine, carriers from `carrier.ts`, Rama from `rama.ts`. Cached per body. |
| Collision | `collision.ts stationClearance`, `collide`; `carrier.ts carrierClearance` | Distance function per design |
| NPC berths | `porttrack.ts stationGeo`, `stationReach`; `harbour.ts Harbour/Harbours`, `berthsClash` | Built from `stationPorts`, so they are generic once ports are; `stationReach` switches on design |
| Model | `render/station.ts buildStation` → `buildStationModel` (drum), `buildSpine`, `buildCarrier`; `addRings`, `addBay`; `spinStation` | Parametric on `radius` and `layout`, drawn with `structkit.ts` (`Kit`, `bandStack`, `merge`, material sets `PLATING`, `FOIL`, `RADIATOR`, `SOLAR`) |
| Surface bases | `surface.ts SITES = [MIDBAY]`, `SurfaceSite`, `Pad`; `landings.ts registerSites`, `sitesOn`; `worldground.ts` generated sites; `sim/baseworks.ts BASE_WORKS`, `worksFor(kind, size)`; `render/base.ts buildBase(site, opts)`, `basePads`; `render/basetex.ts padPixels`, `apronPixels` | A base is a fixed layout of parts at full size, cut down by kind and size. Pads keep clear of every part's box. |
| Markets | `trade.ts sitesFromDefs`, `surfaceSites`, `addSites`, `buildProfile`, `environmentOf`, `SOL_REFINERIES` | Profile from the world and a hand table for Sol's refineries |
| Traffic | `traffic.ts solPorts` (hard-coded `['highdock', 'tranquil', 'marsroads']`), `SOL_GROUPS`, `WORKINGS` | Fixed |
| Scene, labels, Go to | `main.ts`: `stations` (line ~3071), `listDestinations` (~2653), object build at ~1343, `canDock` (`dockpilot.ts`) | Built from `sys.bodies` at load and on refresh; `System.add`/`remove` already exist |
| Saves | `src/save.ts` (`SAVE_VERSION` 11, `MIGRATIONS`, sections registry) | Rocks, rings, oceans, npcs already use sections |

### 4.2 What changes

1. **A station plan (data):** new `sim/stationplan.ts`.
   - `StationPlan = { modules: PlacedModule[] }`. Each placed module has a module id from a table `sim/modules.ts`, its parent module port, roll, build state (`delivered | berthed | working | damaged`), and its own condition.
   - Pure functions over the plan:
     - `planPorts(plan)` gives the ship ports;
     - `planClearance(plan, p, t)` is the distance function;
     - `planReach`;
     - `planRings` gives R, rate and axis per ring pair;
     - `planPower`, `planHeat`, `planCrew`, `planProfile` give power, heat, crew and the market leanings;
     - `validate(plan)` reports corridor clashes, over-stressed rings, overlaps and a missing hub.
2. **`BodyDef.design: 'built'`** with `plan` (or a `planId` looked up in a registry). Every switch on design gains a `'built'` branch that calls the plan's function:
   - `layout`/`stationClearance`, `stationPorts`, `stationReach`, `buildStationModel`, `spinStation`;
   - `wheelRate`, which becomes per ring.
   
   Better still, in the same stage turn drum and spine into **built-in plans**. Then one code path serves every station, and Sol's stations prove the plan code. This is a refactor with a strong test: the ports, distance function and look must not change, checked with the headless renderer (`render/ships/softraster.ts` previews).
3. **Surface:** a `SurfaceSite` gains `works?: PlacedWork[]` (east, north, rotation, module id). `buildBase` draws from `works` when it is given, and `BASE_WORKS` becomes the default works list. `padLayout` and the keep-outs read the same list. Player sites go through `registerSites` and `levelledFor`, so the ground, shadows and landing autopilot see them at once.
4. **Markets:** `StationSite` gains `owned?: true` and `works` leanings. `buildProfile` blends world and works. `stockAt` reads the owned ledger instead of equilibrium relaxation. `refineryOres` reads the profile (it already does), so `SOL_REFINERIES` stays for Sol's stations only.
5. **Traffic:** `solPorts` takes the station list from the system (every non-carrier station with a market), not a literal. `SOL_GROUPS` gains appended "callers" groups seeded per port. Check that adding a port does not reshuffle any existing ship (a test: the voyages of the first 400 ships are unchanged).
6. **Main and UI:**
   - After a station is founded, `sys.add([def])` then `listDestinations()`.
   - The scene builds the object as for any station.
   - The model is **rebuilt** whenever the plan changes: dispose the old group and build a new one. `release.ts` rules forbid changing or re-uploading released geometry, so a rebuild, never an edit.
   - Rebuilds are debounced, so a berthing does not rebuild twice.
7. **Saves:** a new section `stations`, holding each plan, its account, ledger stock, orbit (elements, decayed), site, and the contracts in progress. No version bump is needed for a new section (as `oceans` and `rings` show). Body ids are `built:<n>`.
8. **Generated systems:** plans are keyed by system as well. `ensureSystem` adds the player's stations of that system when it loads.

### 4.3 Memory and frame-rate budgets

- **Draw calls:** a station is drawn today in roughly 20 to 40 draw calls after `structkit.ts merge` per material. A built station of 100 modules must stay near that:
  - merge every still module's geometry by material into one mesh per material;
  - keep each ring pair as its own merged pair (they turn);
  - instance repeated trusses, radiators and arrays (`THREE.InstancedMesh`), or merge them as well;
  - target 60 draw calls or fewer for any built station *(first guess)*.
- **Detail:** close-in detail through `structkit.ts nearOnly` (LOD) for the hub around the player's port, as today. A far model (boxes and discs) beyond 5 km.
- **Textures:** the shared lazy sets (`PLATING`, `FOIL`, `RADIATOR`, `SOLAR`) are reused, so there is no new texture memory per station. `targetTextures(radius)` is per port size class, not per station.
- **Memory:** register each built station's geometry with `render/membudget.ts` (`objectBytes`) as an evictable entry with a priority from screen size. Far stations drop to the far model on phones (450 MB budget).
- **Budget test:** a 100-module station in a headless budget test (`surfacebudget.test.ts` style) counting triangles and draw calls.
- **Frame rate:** at most one detailed station rebuild per frame, and the generation in a worker later (the known start-up hitch).

---

## 5. The building interface (simple first)

- **Yard panel** (station services, key `b`): a new tab **Build**.
  - Module list with price, mass and delivery (hold or tow).
  - "Buy and load" puts a hold module in the hold.
  - "Buy and tow" puts a towed module at the yard's moorings ready to be clamped.
  - "Found a station…" opens the site picker (prefab layouts, a builder's quote with days and delta-v, as the pair autopilot's two-press plan already shows).
- **Site picker:** the existing Go to and arrival-orbit choices (`ui/plan.ts`: body, then orbit height and inclination, or "ring orbit", or "surface: here / lat-lon").
  - Feedback: drag cost a year, sunlight W/m², eclipse share, slope and material at the spot.
- **Construction view** (key `0` *(first guess)*, near your own station within 20 km):
  - Free camera round the station.
  - Free module ports are shown as rings and closed corridors as red cylinders.
  - Pick a module (from your hold, a towed module, or "order"), then `[` `]` to cycle through the free ports, `q` `e` to roll 90°, and `Enter` to set the **plan**.
  - The ghost model shows where the module will go. Validation messages appear in plain words.
  - Setting a plan does not place anything. It marks the target port, which the berthing autopilot (or your hand flying) then fills.
  - Snap only to ports: no free placement in the first stages.
- **Surface construction:** the same view on the ground. It uses the levelled disc's grid (10 m cells) and the rotation in 15° steps, with red cells for slope, liquid or keep-out.
- **Hooks** (`window.space.build`): `modules()`, `plan(stationId)`, `found(site, layout)`, `quote(...)`, `berth(moduleId, port)`, `place(moduleId, east, north, rot)`, `validate()`, `account(stationId)`.

---

## 6. Stages

| Stage | What | Size | Risks |
|---|---|---|---|
| **B0. Outpost (soonest playable)** | Buy a "core" at a yard. It sits clamped by a Hoy (or the Packet with a grapple). Tow it to any orbit and press "Found station here" at rest. It becomes a named body (`built:1`, the player names it) with the 4 ship ports of a core, a fixed prefab model (a single core, no rings), and a fuel depot market: a tank farm in the core, stocked from your hold (sell water to your own station, it then sells fuel). Labels, Go to, docking autopilot and save section `stations`. No NPCs yet. | Medium: about 1,500 lines with tests | The design switch refactor: give `'built'` its own branch first, not the full plan refactor. Clamping a module needs `grapple.ts clampRefusal` to accept a "module" body (it accepts small rocks today). |
| **B0p. Printed pad** (surface, early) | A printer rover (`sim/rover.ts` class, carried down by a pinnace or Lighter) sinters a pad, or pushes and prints a berm, at any spot. The pad becomes a registered surface site with one pad (`landings.ts registerSites`, levelled patch); landings on it raise no dust. The print job is exact under warp. No market yet. | Small to medium | The ground patch must pick up a new levelled site at run time; a shader for printed layers and the clip height. |
| **B1. Station plans** | `sim/modules.ts` and `sim/stationplan.ts`: generic ports, distance function, reach and model from a plan. Drum and spine as built-in plans, with no visible change to Sol's stations. | Large | Must not change Sol's stations: tests on ports and the distance function, plus a browser look. Draw calls. |
| **B2. Orbital assembly** | Berthing rule, berthing autopilot, construction view, hold modules and towed modules. Truss, hub, radiator, array, tank, cargo store. Validation of corridors. | Large | The berthing autopilot on a clamped pair. Validator messages that make sense. |
| **B3. Running a station** | Owned stock ledger, the station's account, crew, food, wages, maintenance, power and heat stores, and drag station-keeping. Panel: the station's books. | Medium | Balance; exact solutions under warp (as heat). |
| **B4. Traffic calls** | Generic `solPorts`, callers groups seeded per port, fees, and a TRAFFIC board for your station. | Medium | Keeping the 400 existing timetables unchanged; harbour berth classes. |
| **B5. Works** | Refinery (captured rocks and ore), ice plant (ring ice, ice rocks), shipyard frame (repairs). Tie-ins to `capture.ts` and `ringpieces.ts`. | Medium | Balance against selling rocks to NPC refineries. |
| **B6. Rings** | Habitat ring pairs (radius and g choice, stress rule, spin-up), collision torus per ring, crew capacity. | Medium | Collision of a ship with a ring of any size; rpm comfort. |
| **B7. Surface bases** | Surface modules with descent stages (fleet class `'module'`), site test, levelled patch, `SurfaceSite.works`, pads, berms with the dozer rover, the dust rule, and a surface market. Printed shelters and habitat shells (gantry printer, the methods in 2.7, liner bought at a yard, crew rating from shell thickness). | Large | The ground patch and shadows with player-made levelling; landing module autopilot per world. |
| **B8. The builder** | "Found a station" contracts: NPC hoys and lighters fly real voyages, with progress and cancel. Prefab layouts. | Medium | Visible builder voyages through `traffic.ts` records. |
| **B9. Extras** | Well heads on ocean worlds; mass driver; building modules on site from your own refined goods; stations in generated systems; trade-route supply ships. | Each small to medium | |

B0p gives the surface its first step: land a printer rover on Mars and leave it sintering a pad, then come back to a dust-free landing spot of your own.

B0 alone gives the owner a playable loop: buy a core, tow it with the Hoy, found "My Depot" round Ceres, and fill it with water from Ceres ice so Packets refuel there.

---

## 7. Open questions for the owner

1. **Freedom or prefabs:** free assembly from modules at ports (as planned), prefab layouts only, or both (prefabs as the builder's offer)?
2. **Look:** keep built stations in the drum and spine family (one hub, rings in pairs), or let them grow lopsided as they are added to (more "real", messier)?
3. **NPC companies:** should NPC lines also found new stations over time, and compete with yours?
4. **Loss and capture:** can your station be damaged, raided or captured by privateers (combat exists), and can you capture NPC stations? Or are stations safe?
5. **Law and ownership:** who grants a site? Free anywhere, or a charter from Sol's authorities (ties in with letters in privateer P4)?
6. **Names:** the player names each station freely? Any naming theme (the existing names are nautical: Roads, Hard, Quay, Staithe)?
7. **Ring comfort:** limit rings to 2 rpm (1 g needs R ≥ 224 m), or allow faster small rings with a crew-comfort penalty?
8. **Drag in low orbit:** allow stations below the safe line and charge station-keeping (planned), or forbid them?
9. **Surface delivery:** surface modules with their own descent stage, flown like a ship (planned), or always landed by a builder's lander?
10. **Money from afar:** collect station income only when docked there, or anywhere (after light time)?
11. **Upkeep failure:** if food or money runs out, does the crew leave and the station go dark (planned), or is it just slowed?
12. **Generated systems:** allow building in other star systems from the start, or Sol first?
13. **Concept renders:** make OpenAI concept renders of modules (core, hub, refinery, surface habitat) before the models, as for ships?
14. **Printing methods:** offer every method from 2.7 (sintering, solar sintering, binder, sulphur, cement, ice), each with its own trade-off, or only two or three to keep it simple (for example sintering for pads, sulphur or binder for shells)?
15. **Printing speed:** keep the real slow rates (a sintered habitat takes years for one printer, so you would run many printers or use binder), or speed printing up for play?

## Owner's answers (2026-12-13)

1. Both: ready-made layouts and free assembly from modules.
2. Stations may grow lopsided; no forced drum/spine look.
3. NPC companies found stations too, slowly.
4. Stations are fully capturable (damage, raids and capture).
5. Build anywhere, free; keep-out only round existing stations and heritage sites.
6. Real print rates (time warp to wait).
7. No concept renders; build the module models straight from the plan.
8. Rings: hard limit 2 rpm.
9. Low orbits in air allowed, with station-keeping upkeep; neglected stations decay and re-enter.
10. Income reaches the owner from afar, light-time delayed.
11. Out of food or money: the station winds down to a derelict that can be restarted.
12. Building in other star systems from the start (modules carried by Indiaman).
13. Three printing methods: microwave sintering, regolith cement, ice printing.
14. Surface modules landed by the player or by a builder.
15. The player names stations (free text, with a nautical suggestion).
