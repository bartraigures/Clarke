# The privateer: an armed raider that boards and takes prizes: ideas

Status 2026-12-14: **stages P0, P1, P2 and P3 built** (P2: weapons fire; P3: boarding, prizes, ship-to-ship docking; see section 8). Stage P0 built (the privateer and lugger classes, `sim/raiders.ts`, `sim/shipclass.ts`; arms as fitted items, `sim/arms.ts`; models `render/ships/privateer.ts`, `lugger.ts`, `packetarms.ts` on `raiderkit.ts`; save version 6). **For P4:** both classes are built only at High Dock and Mars Roads (`sim/raiders.ts PRIVATEER_YARDS`) until letters of marque exist; P4 must turn that list into "yards whose authority issues letters". The rest of this document is still ideas. Everything below "Owner's words" is a proposal by Claude, for the owner to pick from. Numbers were worked out by hand or in a throwaway script (not committed), using the game's own figures where they exist (`sim/shipclass.ts`, `sim/npcclass.ts`, `sim/grapple.ts`, `sim/trade.ts`). Sources are listed at the end.

Companion plans: `docs/npcs.md` (the traffic, factions, the revenue cutters, stages N3 contacts, N5 reputation, N6 hostile NPCs), `docs/mining.md` (fitted items, the grapple), `docs/atmospheres.md`, `docs/giants.md`.

## 1. Owner's words

- 2026-12-12: "get a background agent to give ideas for a new ship called a privateer that has weapons and can board and steal other vessels. ideas document for now. online research if necessary."
- Earlier (2026-12-11, combat notes): "Most warfare is long-distance shooting"; a ship can sometimes "clamp on to another and board it"; a smaller vessel might attach to a captured ship and tow it to a station, where its goods are sold.
- Class names (2026-12-12): **frigate** is kept for the warship, **privateer** for the pirate-like raider. Piracy was deferred to the combat stage in `docs/npcs.md` (owner's answer 5: "piracy will be added later. Space is peaceful until then").
- Standing direction (project guide): real physics everywhere (real orbits and distances, Kepler, light-time, relativity), caloric the only fiction; the open world (anything an autopilot does, the player can do by hand); 19th-century naval names; big, functional ships with visible thrusters; plausible engineering hardware, no decorative livery; concept render before the model.

---

## Owner's answers (2026-12-12)

1. **Lethality:** disable mostly. Ships are usually crippled and taken, rarely destroyed. The player's own ship can be lost for good, but only by fighting on past surrender.
2. **Piracy:** yes, with consequences. Raiding without a letter brings outlaw status, bounties, Revenue cutters hunting you, and black markets only.
3. **Fights:** real time. Warp drops to x1 in a fight; the player picks a subsystem (drive, radiators, sensors) and the guns aim themselves.
4. **Weapons:** all four: lasers, coilgun slugs, drones on hydrogen (no caloric torch), and point defence.
5. **Crew:** numbers for now. Named officers maybe later.
6. **Letters of marque:** issued by today's companies and station authorities, from seeded quarrels in Sol.
7. **Danger:** rare. Raids are rare events and trading stays mostly peaceful.
8. **Captured NPC-only classes** (brig, transport, sloop, cutter) become flyable, each with a class entry and a model.

## 2. What a privateer is, and how it maps to the game

### 2.1 History in brief

- A **privateer** was a privately owned, armed ship carrying a **commission** from a sovereign (a **letter of marque**) to attack the shipping of a named enemy in wartime and take it as **prizes**. The commission usually covered one ship, named her officers and ran for a set period. Owners posted a **bond** against misconduct.
- The commission was the whole difference between a privateer and a **pirate**. Taking a ship of a non-enemy nation, or raiding after the commission ran out or after peace, made a privateer a pirate. A captain who could not produce his papers could hang for it.
- A capture was not the captor's until a **prize court** (an Admiralty or Vice-Admiralty court) **condemned** it as lawful prize. Then ship and cargo were sold, usually at auction, and the proceeds shared. In the Seven Years' War, British privateer owners took half, agents about 10%, the captain 8%, and the officers and crew shared the rest. American privateers in 1812 split the net roughly half to owners and half to crew. The Royal Navy had fixed eighths: the captain a quarter, the admiral an eighth, the crew a quarter (half after 1812). On top came **head money**, a bounty per enemy crewman taken (£5 from 1708).
- **Recaptures** went back to their owners on payment of **salvage** to the recapturing ship (an eighth of the value from 1643).
- Privateers sailed with **far larger crews** than merchantmen of their size, because every prize needed a **prize crew** to sail her home. A cruise often ended when the captain ran out of men to put aboard prizes.
- The scale was large: English privateers took over 1,000 Dutch merchantmen in the First Anglo-Dutch War. In the War of 1812, Bermudian privateers alone took 298 of the 1,593 vessels captured by British naval and private ships in the western Atlantic.
- Captors could also **ransom** a prize back to her master for a promissory bill, with a hostage held against payment. This was common in the 17th and 18th centuries; Britain later forbade its merchants to ransom captured ships. (From general history: worth a check before it is used in game text.)
- News was slow, so the Treaty of Ghent (1814) set **time limits by distance** after which captures had to be returned: 12 days off the American coast, 30 in the rest of the North Atlantic, up to 120 days in "all other parts of the world without exception". The light-time of the game is exactly this problem.
- The Declaration of Paris (1856) abolished privateering among its signatories: "Privateering is and remains abolished."

### 2.2 Mapped to the game

| Historical | In the game (proposal) |
|---|---|
| Sovereign issuing commissions | A **station authority** or a **chartered company** issuing letters against a named rival during a quarrel (below). The Revenue Service issues **bounty commissions** against named outlaws. |
| Letter of marque | An item on the player's account: issuer, target faction(s), start and end times (home clock), the ship it names, the bond posted. Shown on the station panel and checked by the prize court. |
| Letter of reprisal (for a specific wrong) | Issued to a trader who was robbed: lets her recover up to the proven loss from the robber's owner's ships. A natural first letter for a player who was raided. |
| Bond | Credits held by the issuer (proposal: 50,000 cr), forfeited for taking a neutral, killing crew who struck, raiding after expiry, or firing a drive inside a station's control zone. |
| Prize court | A service at stations whose authority recognises the letter. Condemnation takes days to weeks (a hearing date), so the prize must be held, docked, until it clears. |
| Pirate | A player or NPC raiding without a letter, or outside its terms. Hunted by revenue cutters, with a bounty on the ship and a warrant at every station that hears of it. |
| News limits (Treaty of Ghent) | A peace or a new letter is known at a place only after its **light-time** (minutes in Sol). Captures made before news could arrive are lawful; after, they are returned. Between stars this is years, so letters carried by Indiamen are a real thing. |
| Crew shares | The player owns the ship and pays the crew: half of the net to the crew as shares is the default, set when hiring. The crew's mood follows how the shares go. |

### 2.3 Where quarrels come from

Today Sol is peaceful and the factions are commercial (`traffic.ts LINES`): Cislunar Carrying Company, Inner Planets Line, Belt and Jovian Line, General Packet Office, Miners' Guild, Ceres Towing Company, Tranquil and Fairlead Lighterage, the Revenue Service, the station authorities (High Dock, Port Tranquil, Mars Roads, Keelson Quay, Shoal Wharf), and independents. Ideas for where hostility comes from, from mild to strong:

- **Trade wars between authorities**, seeded on the game clock (a pure function of seed and time, like the timetables): "Mars Roads against Cislunar shipping, 2 May to 30 August". During one, each side issues letters against the other's companies. Each quarrel has a cause in the economy (an ore embargo, a carrier monopoly) and moves prices through `trade.ts`.
- **Reprisals**: a raided ship's owner is granted reprisal against the raider's owner. This lets violence beget violence without any declared war.
- **Outlaws**: pirates (NPC or player) are always fair game under a Revenue Service bounty commission, war or no war.
- **Between stars**: a generated system's authority can be at odds with Sol's companies. Its letters are carried by Indiamen and are years old by arrival.

---

## 3. The ship

### 3.1 Job and size

A privateer must **find** prey, **catch** it (out-accelerate it), **stop** it without wrecking it, **match velocity** and **board**, then **send the prize away** with part of her crew and keep hunting. That calls for high acceleration, good sensors, precise weapons that disable rather than destroy, a boarding clamp, and a large crew with berths for it. She lives out for months, so she is a long-haul ship by the owner's size rule, but lighter and faster than a trader.

| | Length | Dry | Hold | Tanks (empty hull) | Drive (full, empty hold) | Crew |
|---|---|---|---|---|---|---|
| Packet | 112 m | 1,800 t | 300 t | 8,000 km/s | 1 g | about 12 plus passengers |
| Brig (NPC) | 170 m | 2,600 t | 2,000 t | 6,000 km/s | 0.5 g (0.35 g laden) | about 15 |
| Transport (NPC) | 280 m | 6,000 t | 8,000 t | 4,000 km/s | 0.25 g | about 20 |
| Sloop (NPC) | 64 m | 420 t | 150 t | 8,000 km/s | 1.2 g | about 6 |
| Revenue cutter (NPC) | 58 m | 380 t | 20 t | 12,000 km/s | 2 g | about 14 |
| **Privateer (proposal)** | **96 m** | **900 t** | **150 t** | **10,000 km/s** | **2.5 g** | **40 (up to 60)** |

Figures for the proposal, on the same rules as every class (`shipclass.ts classFigures`, caloric torch at 10,000 km/s exhaust):

- Propellant 1,546 t (the tanks give 10,000 km/s on the empty hull); full mass 2,450 t.
- Thrust 60 MN (2.5 g full); jet power about 3 x 10^14 W. With a full prize hold of 150 t she still makes 2.35 g.
- Dry mass budget (rough): structure and spine 230 t, drive 200 t, tanks 155 t (10% of the propellant), crew decks for 60 with stores for six months 150 t, weapons and magazines 70 t, radiators and heat sink 50 t, boarding clamp and tube 20 t, drones and racks 20 t, sensors 5 t.
- Price: about 900,000 cr (the Packet is 1.5 million). Sold only at yards whose authority issues letters; an unlicensed buyer pays more at an outlaw yard (section 7).

Why 2.5 g: she must out-accelerate every trader (the Packet's 1 g, a laden brig's 0.35 g) and roughly match the Revenue cutter's 2 g, so a cutter can catch a privateer only by planning, numbers or ambush. Sustained 2.5 g is hard on crews for more than hours; long chases at 1 g.

**What caloric does to the contest.** With 10,000 km/s exhaust every torch ship has thousands of km/s of tank, and a chase costs almost nothing: a 0.5 g brig running for 1.25 hours spends 22 km/s, about 15 t of propellant and 0.3 t of caloric (about 100 cr). So in this setting **delta-v is not the armour; acceleration is.** Thrust over mass decides who catches whom, and a laden trader who **jettisons cargo** goes faster (a brig from 0.35 g to 0.5 g), exactly as merchantmen did when chased. The second limit is **heat**, and the third is the crew's tolerance of g.

### 3.2 Weapon mounts and magazines

- **Spinal coilgun** along her axis: the whole ship aims it, as a torch ship must point her drive anyway. 30 t, 10 kg slugs at 5 km/s (125 MJ each), one every 10 s; magazine 400 slugs (4 t). Recoil is trivial (5 cm/s per shot on her mass; the RCS takes it out).
- **Two laser turrets** on the forward shoulders, each a 3 m mirror behind a shutter, 10 MW in the beam, gimballed to cover the forward hemisphere and the flanks.
- **Point defence**: four small laser or slug turrets (one per quarter) against drones.
- **Drone racks**: six torch-drones or missiles (section 4.3), launched from racks in the waist.
- Every mount is a **hardpoint** with a power and heat cost; builder options choose what fills them (3.7).

### 3.3 Radiators and the heat budget

Waste heat is a warship's real limit. A laser that puts 10 MW in the beam at about a third efficiency rejects some 20 MW; two of them, 40 MW. Radiating it (two-sided panels, emissivity 0.9):

| Radiator temperature | Rejects | Area for 20 MW |
|---|---|---|
| 500 K (water loop) | 6.4 kW/m^2 | 3,100 m^2 |
| 1,000 K (liquid metal) | 102 kW/m^2 | 200 m^2 |
| 1,200 K | 212 kW/m^2 | 95 m^2 |

- The crew and electronics loop runs cool (about 300 K) on its own panels; the weapons loop runs hot (liquid lithium or sodium at about 1,000 K).
- Radiators are **thin, large and fragile**: they are what a laser cuts first, and cutting them is the classic disabling shot. So she **retracts** them in a fight and fights on a **heat sink**: tanks of water or lithium that soak up heat by warming and boiling. Water takes about 2.6 MJ/kg to warm and boil; 20 MW for a minute is about 460 kg. A 40 t sink gives about an hour of one laser.
- Gameplay: a **heat bar**. Firing, burning hard and sunlight fill it; extended radiators empty it. Full means weapons cut out, then the drive throttles down. This makes fights come in bursts and gives the prey a way to win: outlast the hunter's heat.

### 3.4 Boarding clamp, boarding tube, prize crew berths

- **Boarding clamp** at the nose: four lattice arms with pads, grown from the rock grapple (`grapple.ts`: 4 m pads, 8 m radius, ground screws), but with **magnetic and mechanical grips** for hulls instead of screws for rock. 20 t.
- **Boarding tube**: a telescoping, pressurised tube from the clamp's centre with a soft seal and a **hull cutter** at its end, to make a way in where there is no port. If the prey yields, she mates to the prey's docking port instead (`docking.ts` capture rules).
- **Prize crew berths**: the extra crew live in a separate deck; each prize takes 4 to 10 of them. Shown as "Prize crews: 5 of 6".
- **Brig** (the lock-up, not the class): space for prisoners taken off prizes (head money, ransom, exchange).

### 3.5 Sensors

- A **wide-field infrared telescope** (2 m) that sweeps the sky in a few hours, a **narrow tracking telescope** for fire control, **radar and lidar** for ranging under 100,000 km, and a **radio and transponder** suite.
- Her edge is not secret sensors but **better** sensors and **patience**: she can lie quiet on a coasting orbit with radiators edge-on to the lanes while traders burn in plain view.

### 3.6 Look

Real-physics shapes, plausible hardware, functional markings only, no livery:

- A long, narrow **bare truss spine** with the coilgun's coil stack running down its core; the drive and its shadow-shield at the aft end; **spherical propellant tanks** clustered forward of the shield in foil-wrapped cradles.
- A **crew drum** amidships (not spinning: she thrusts too often for spin gravity to pay), white thermal paint, small square ports.
- **Radiator wings** on hinged booms, folded flat against the spine in combat: dark grey hot-loop panels and white cool-loop panels.
- Two **laser turrets**: domed shutters over the mirrors, the inside of each dome stained by heat.
- **Stand-off shields** (thin bumper plates a metre off the hull) on the forward faces, dented and patched.
- At the bow, the **boarding clamp**: four folded lattice arms around a docking collar and a telescoping tube.
- **RCS clusters** prominent at bow and stern; **drone racks** in the waist, open cradles.
- Markings: hull number and name in plain stencil, hazard chevrons only at the cutter, the drive and the coilgun muzzle; tow points.

### 3.7 Variants (builder options)

As the Packet and hoy builders take options, a privateer builder takes `{ length, crewDecks, spinal: 'coilgun' | 'none', turrets: 0..4, drones: 0..12, clamp: 'arms' | 'collar', radiators: 'long' | 'short' }`. Named variants:

- **Hunter**: lasers and sensors, few crew. Disables at long range; takes few prizes but takes them clean.
- **Boarder**: short and heavy, 60 crew, two boarding tubes, a small laser. Takes many prizes, needs to get close.
- **Lugger** (small, 60 m, 2 g, 15 crew): a cheap first privateer for the player. One turret, no spinal.
- **Letter-of-marque trader**: historically a merchantman that also carried a commission. A Packet or brig with one turret and a clamp fitted at a yard; trades first, takes prizes when chance offers.
- **Disguised raider**: looks like a brig on the outside. Her drive flare gives her away when she burns at 2 g, because a plume's brightness and Doppler shift tell thrust and mass. A sensor-skill game.

### 3.8 Concept-render prompt

For `tools/concept.mjs privateer "<prompt>"`:

> Photorealistic render of a large armed spacecraft in orbit, 96 metres long, built as plausible engineering hardware: a long narrow open truss spine with a stacked electromagnetic coil barrel running down its core, a drive bell and shadow shield at the stern, clusters of foil-wrapped spherical propellant tanks, a squat white non-rotating crew drum with small square windows amidships, two domed turret shutters on the forward shoulders, folded radiator wings with dark grey hot panels and white cool panels laid flat along the spine, thin bumper shield plates standing off the forward hull, four folded lattice clamp arms around a docking collar and telescoping tube at the bow, prominent reaction-control thruster clusters at bow and stern, open racks of small drones at the waist. White thermal paint, bare aluminium, gold and silver insulation foil, scorch and wear, plain stencilled hull number and name, functional hazard chevrons only near the clamp and the muzzle. No livery, no stripes, no logos. Hard sunlight, black sky, Earth far below, as if photographed from a nearby spacecraft.

---

## 4. Weapons with real physics

### 4.1 Kinetics (coilgun, railgun)

- **Muzzle speeds.** Today's naval railgun prototypes reach about 2 to 2.5 km/s with 32 MJ of muzzle energy and wear their rails fast. A space coilgun (no rail contact) at **5 km/s** is plausible for the setting; 10 to 20 km/s is a long stretch.
- **Time of flight** at 5 km/s (plus any closing speed): 100 km in 20 s, 1,000 km in 200 s, 10,000 km in 33 minutes.
- **Dodging.** A target at 1 g moves 15 m (half a hull) in 1.75 s. So against a target that jinks, unguided slugs hit only within about **9 km** (5 km/s) to 35 km (20 km/s). At 1,000 km a jinking target has moved 196 km by the time the slug arrives.
- **What slugs are for**, then:
  - targets that **cannot or will not manoeuvre**: a coasting ship that has not noticed, a ship out of fuel, docked, clamped to a rock, or a disabled prize;
  - **close range** after the lasers have done their work;
  - **forcing burns**: a slug cloud on her coasting path makes the prey burn to clear it, which shows her and spends her heat.
- **Energy.** A 10 kg slug at 5 km/s carries 125 MJ, about 30 kg of TNT. Closing speeds add: at 20 km/s relative it is 2 GJ. That kills, so slugs are the weapon a privateer *least* wants to use on a prize. Proposal: slugs are for warships, wrecks and outlaws.
- **Shot**: a canister bursting into a cone of small pellets before the target trades kill power for hit chance; pellets shred radiators and sensors without holing the pressure hull. Good for disabling.

### 4.2 Lasers

Diffraction sets the spot: diameter about 2.44 x wavelength x range / mirror diameter. For a 1.06 µm laser:

| Range | Spot, 2 m mirror | Spot, 4 m mirror | 10 MW in the 4 m spot | Cuts aluminium (about 35 GJ/m^3) |
|---|---|---|---|---|
| 100 km | 13 cm | 6.5 cm | 3,000 MW/m^2 | 87 mm/s |
| 1,000 km | 1.3 m | 0.65 m | 30 MW/m^2 | 0.9 mm/s |
| 10,000 km | 13 m | 6.5 m | 0.3 MW/m^2 (220 suns) | none: heats, blinds |

(Halve the spots for green light at 0.5 µm. Real beams are worse than ideal by a beam-quality factor and pointing jitter.)

- So a 3 m mirror and 10 MW **cuts thin things** (radiator tubes, sensor optics, antennas, RCS nozzles, tank insulation) at **up to about 1,000 to 2,000 km**, **heats and blinds** out to 10,000 km, and does little to a thick hull anywhere but close in.
- **Light-time** limits aim against a jinking target: the gunner sees her where she was R/c ago, and the beam arrives R/c later. At 1 g a target strays 10 m in 1.4 s, which is a 2R/c of about 210,000 km. Inside 10,000 km (0.07 s round trip) light-lag does not matter; diffraction is the binding limit.
- **Defences against lasers**: rolling the ship to spread the heat; stand-off shields that ablate; retracting radiators; pointing an end (smaller target, thicker structure) at the shooter; dumping heat with a water spray cloud (it absorbs the beam briefly).
- **Power**: caloric is a superb power source (the drive puts out 10^14 W), so power is not the limit. **Heat is** (3.3).

The laser is the privateer's natural weapon: it works at light speed, so it cannot be dodged within its range, and it can be aimed at **parts** of a ship. That is exactly what taking prizes needs.

### 4.3 Missiles and torch-drones

- **Do small craft get torches?** The game already says no, in effect: the pinnace and the lighter burn hydrogen at 10 km/s, and the hoy water at 120 km/s. Proposal: a caloric torch has a **minimum size** (the fiction may say why: the reaction needs a large chamber), so drones fly on **hydrogen heated to 10 km/s**, like the landers. Otherwise a 1 t drone with 0.2 t of caloric propellant would have 2,200 km/s and nothing could escape it.
- **A drone** on that rule: 3 t wet, 1.8 t of hydrogen, 1.2 t dry: **9.2 km/s** of delta-v, 10 to 30 g. Against a 1 g target over a 10-minute flight (the target spends 3.5 km/s and moves sideways up to 1,800 km), a drone has enough to follow, but only just, and only once.
- **Payloads**: a shot canister (above), a kinetic penetrator, a **drive-killer** (a shaped charge aimed into the nozzle), a sensor picket (a drone that just watches, extending the hunter's sight by light-minutes), or a **tag**: a beacon clamped to the hull that broadcasts her position after she runs.
- **Torch drones** (only if the owner allows small torches) would be strategic weapons; proposal: keep them out of normal play.

### 4.4 Point defence

- Drones are **soft**: thin skins over cryogenic hydrogen. A PD laser that heats a tank for a fraction of a second kills one at 100 to 500 km.
- Slugs are **hard**: a 10 kg slug cannot be burned away in seconds. The defence against slugs is not to be where they arrive: jinking, and not coasting on a predictable path when a hostile is near.
- A short-range **PD slug or shot screen** works against both inside about 10 km.

### 4.5 The torch exhaust itself

The biggest weapon on any ship is her drive. A Packet's torch puts out about 2 x 10^14 W. If the exhaust spreads in a cone of 10 degrees half-angle (a setting choice):

| Behind her | Exhaust flux |
|---|---|
| 1,000 km | 2 kW/m^2 (about one and a half suns) |
| 100 km | 200 kW/m^2 (radiators overheat) |
| 10 km | 20 MW/m^2 (cuts like the laser at 1,000 km) |

- Consequences: a **fleeing ship's drive points at her pursuer**, so a privateer never chases straight up a wake: she closes **off-axis** and brakes into the boarding position from the side. Port rules already ban drive firing in control zones for this reason (`docs/npcs.md`).
- A cornered trader may flip and **burn at the boarder**: a real defence, and one a privateer must respect inside 100 km.
- A privateer does not use her drive as a weapon on a prize she wants. Using it on anything near a station is a crime everywhere.

### 4.6 Disabling, not destroying

A prize is worth something only intact. So the design pushes the player toward **disabling shots** at chosen subsystems:

| Shot at | Effect on the prey | Cost to the captor |
|---|---|---|
| **Radiators** | Heat bar fills: her drive must throttle back, then shut down. The surest stop. | Must be repaired at a yard before she can sail far; the prize crew sails her slowly on the heat sink. |
| **Sensors** | She cannot see or aim; she cannot tell where to run. | Cheap to fix. |
| **RCS clusters** | She cannot turn to point her drive or her guns. | Moderate. |
| **Drive** | She cannot burn at all. | The prize must be **towed** (section 6.3); let go of, the clamp takes her back in tow (`sim/reclamp.ts`). |
| **Tanks** | Propellant leaks; she may be stranded. | Loses value; risks killing crew. |
| **Hull, crew decks** | Casualties; loss of the ship. | A dead ship pays salvage, not prize, and kills cost reputation and the bond. |

The good privateer cuts radiators and sensors at 1,000 km, then closes to demand surrender.

---

## 5. The engagement

### 5.1 Detection (no stealth in space)

- **A burning torch is seen across the system.** A Packet's 2 x 10^14 W, if even 1% leaves as light, is a star of about magnitude 9 at 1 AU, plain in any telescope; if all of it, magnitude 4, naked-eye. The plume's brightness and Doppler shift give thrust and so mass. Any burning ship anywhere in Sol is on everyone's contacts, light-delayed (stage N3 already draws far glints).
- **A coasting ship** is seen by her own warmth. A passive-detection estimate quoted by technical writers gives range in km as 13.4 x sqrt(area in m^2) x T^2. For a Packet side-on (2,240 m^2 at 285 K) that is about **50 million km** (0.34 AU, 170 light-seconds); for the privateer about 44 million km. Hot radiators push it out further. A full-sky sweep takes hours, so the first sighting of a coasting ship is a matter of hours, but there is no hiding.
- **Light-time**: everything on the contacts board is old: 3.3 s per million km; 8.3 minutes per AU. Where a ship *is* is a prediction from her last seen conic, which is exact while she coasts (traffic records are analytic).
- **So the game is not hide-and-seek.** It is about **timing and geometry**: being where she must pass, at the moment it is too late for her to change her plan, far from the cutters.

### 5.2 Hunting grounds

- Traders sail on **published timetables** (the TRAFFIC board) and mostly on **Economy transfers**: months of predictable coasting. Every brig mid-transfer is on a known conic.
- The privateer's problem is the Revenue Service. Ports are chokepoints (every voyage starts and ends there), but cutters patrol them. Mid-transfer is far from help: a cutter at 2 g needs about **11 hours** to cover 0.05 AU and **1.4 days** to cover 0.5 AU, brachistochrone, plus the light-time of the distress call. **That window is the privateer's time to take and send off a prize.**
- Proposal: the "Go to" menu gains **intercept a contact**: `rendezvous.ts` already plans meetings with the player's own ships (stand-in bodies `fleet:<id>`); a contact's predicted conic becomes such a stand-in, so the existing autopilot plans the intercept. It plans to a stand-off point (say 2,000 km, off her drive axis), not to contact.

### 5.3 The chase

- When the prey sees the hunter burning toward her, she chooses: **run** (burn away, dump cargo to go faster), **turn for help** (toward the nearest cutter or port), **fight** (if armed), or **heave to**.
- Worked chase: the hunter at 2.5 g and a brig at 0.5 g, 100,000 km apart, no relative speed. The hunter gains at 2 g net: about **1.25 hours** to close and match. The brig spends 22 km/s of her tank (cheap). Dumping cargo buys 40% more acceleration: still not enough against 2.5 g, but enough against a 1 g lugger or with a cutter coming.
- A trader who started her transfer already moving away fast (a Fast leg) may simply be out of reach: a chase against 1 g with 50 km/s head start needs the hunter to carry the closing speed and then brake it off.

### 5.4 Surrender

- Once inside laser range (about 2,000 km), running no longer helps: the beam cannot be dodged and cuts radiators in seconds. The hunter hails (light-delayed, but only milliseconds now) with **terms**:
  - **Heave to**: cut the drive, extend no weapons, open the port for boarding. Crew unharmed, taken off or left aboard; personal effects kept. (The historical custom: a ship that struck was spared.)
  - **Ransom** (if allowed): pay a sum by bill (charged to her owner's account at the next station), keep the ship. Quick, no prize court, but a reputation mark with the owner.
  - **Cargo only**: transfer chosen lots to the privateer's hold (150 t) or jettison them for a later pick-up; the ship goes free.
- The NPC master's choice depends on the odds (relative acceleration, cutters near, her own arms), her owner's policy and her insurance (insured cargo is given up more easily).
- **Striking** is binding: a ship that struck and then fights or runs may be fired on without breaching the bond.

### 5.5 Time warp

- The chase runs at warp like any burn (warp eases for burns today). **Warp drops** when a hostile contact comes within a set range (proposal: 20,000 km) or when anyone fires, and stays at x1 to x10 while weapons are in range.
- The combat sim runs on **fixed ticks** (0.25 s, like `DockPilot`), with seeded rolls (no `Math.random`), so a fight comes out the same at any frame rate and is reproducible in tests.
- **NPC-on-NPC raids** far from the player are **events** in the traffic queue (`traffic.ts`), resolved by odds in one step: "brig Mary Tregarthen taken by a privateer 0.3 AU from Mars". They move markets through `trade.ts shipTraffic` like any arrival.

---

## 6. Boarding and taking a prize

### 6.1 Matching velocity and clamping

- **With a yielding prey**: dock at her port with the existing docking capture rules (within 1.2 m, 0.4 m/s, 6 degrees). The docking autopilot does it.
- **With a non-yielding or disabled prey**: clamp onto her hull with the boarding clamp. The rule grows from `grapple.ts judgeClamp`: speed into the hull under 0.3 m/s, sideways under 0.4 m/s, angle within the arms' reach; the hull's local curvature must suit the pads. A **tumbling** target (RCS shot away, or spinning on purpose) must first be de-spun or matched: the clamp only takes within a set spin rate, like the grapple's rule on rocks.
- Once clamped, the two are **one body** for the drive: combined mass, one thrust (`grapple.ts pairFigures`, `applyPairLoad`), which is also how the prize is towed (6.3).

### 6.2 The boarding action, resolved simply

- **If she struck**: no fight. The boarding party takes the bridge; the prize crew goes aboard.
- **If she resists**: a short resolution, not a shooter:
  - attackers: boarders sent (up to the privateer's crew less a watch), their arms and armour, morale;
  - defenders: her crew, her arms locker, internal bulkheads and locked hatches (a merchant fitting), morale (low if cut off, high if a cutter is coming);
  - a few rounds of seeded odds, each costing time (minutes), with outcomes: **taken**, **repulsed** (the clamp lets go), or **scuttled** (her crew opens the tanks or fires her drive: she is lost to both sides).
- Casualties are **numbers** (wounded, dead), each one a reputation and bond matter for the captor if the prey had struck.

### 6.3 Prize crew, then sail or tow

- **Sail her**: put aboard a prize crew (4 for a sloop, 6 for a brig, 10 for a transport). She becomes a **fleet ship run by a hired master** (`fleet.ts`; in NPC terms a T1 voyage record, `docs/npcs.md`) with orders: "to Mars Roads prize court". She flies the real conic and can be **recaptured** on the way (salvage to the recaptor, the historical eighth).
- **Tow her**: if her drive is cut, the privateer (or a hoy hired for the job) clamps on and pushes. On the game's rules the push is held to what the clamp bears (the rock grapple's 10 MN) and the pair's acceleration falls: a privateer (2,450 t) towing a laden brig (6,700 t) at 10 MN makes about 0.11 g. Slow, visible and vulnerable: the cost of having cut her drive.
- **Cargo only**: shift lots across (hours, by the hold transfer rate) and let her go.
- **Running out of men**: every prize costs a prize crew. A privateer with no prize crews left must go home, as in history. Crew come back when their prizes are condemned.
- **Signing on hands (built 2026-12-14)**: any station or base with a market signs on hands for any of your ships lying there (docked, riding a docked host's cradle, or standing at the base), up to her full complement (crew plus prize-crew berths), at `SIGN_ON_FEE` (sim/trade.ts, 2,000 cr) a hand, scaled by the port's development (x0.8 at the big ports to x1.2 on the frontier: `signOnFee`). Paying off is free and refunds nothing. Station services has a crew line for the flown ship; the fleet panel has +hand, crew to sail, crew to full and pay off for any ship in port. A short-handed ship in port can be boarded (`Fleet.switchTo`) but will not undock, lift off, launch or take an autopilot course (main.ts `crewHold`; `Ship.shortHanded` keeps her drive from lifting her off the ground). Adrift, she still needs a prize crew before she can be boarded. Hooks `space.fleet.crew(i)`, `signOn(i, n)`, `payOff(i, n)`. Saved in the fleet's `hands`.

### 6.4 Selling: prize court against the black market

| | Prize court (with a letter) | Black market (no letter, or outside its terms) |
|---|---|---|
| Where | Stations of the issuing authority, and its allies | Outlaw ports: an unlisted habitat on a small rock (a new site type), certain independent yards |
| Time | A hearing: days to weeks; the prize lies docked till then | At once |
| Price | Ship at about 70% of new; cargo at the market price | Ship at about 35%, refitted and renamed; cargo at about 60% |
| Deductions | Issuer's share 10%, court and agents 5%, crew shares (half the net, as set) | Fence's cut in the price; crew shares still paid |
| Risk | The court may **refuse** (neutral owner, letter expired before the light-time, unpapered): the prize is returned and the bond docked | Warrant, bounty, Revenue Service attention |

### 6.5 The prize joins the fleet

- Instead of selling, the player may **buy her in** at the court's valuation and keep her: she joins `Fleet` with her class, cargo and damage, and the player may switch to her (`space.fleet.switch`).
- Open point for code: the NPC-only classes (brig, transport, sloop, cutter) are not in `SHIP_CLASSES` and have no models yet. A prize brig needs a full class entry (legs, ports, RCS, aero shape) and a model; until then, only Packets, hoys and landers could join.
- A ship taken off an outlaw **as a pirate prize** is the cleanest: no owner to grieve, bounty on top.

---

## 7. Consequences

### 7.1 Law and reputation

- **Reputation per faction** (`docs/npcs.md` N5): a privateer with a letter from Mars Roads gains there and loses with Cislunar shipping. Lawful captures cost little with neutrals; killing crew, taking neutrals, or raiding after peace cost much everywhere.
- Reputation gates: berths, yard service, prize court access, letters offered, insurance rates, and whether cutters wave you through or board you to inspect.
- **Warrants** spread at light speed (minutes in Sol), and by ship between stars (years). A pirate is safe in Toliman until the news arrives on an Indiaman.

### 7.2 Bounties

- The Revenue Service and the injured owners post **bounties** on pirates, on the ship and on her master. A bounty board at stations.
- The player can hunt pirates under a **bounty commission**: the lawful way into combat, with no faction made angry.

### 7.3 Revenue cutters hunting the player

- Cutters (58 m, 2 g, 12,000 km/s) already patrol. With combat they gain arms (lasers, a coilgun, a boarding party) and orders: **inspect** ships under suspicion, **pursue** ships with warrants, **escort** high-value sailings.
- A cutter cannot out-accelerate a privateer at 2.5 g, but cutters come in pairs, wait at ports, and have the authority to seize the privateer's prizes at any court. A pirate eventually runs out of ports.
- Being caught: the ship is seized (or a fine, if the crime is minor), the bond is forfeit, and the master (the player) is fined or sentenced (lose the ship, keep the fleet? see questions).

### 7.4 NPC privateers and pirates

- Raiders join the traffic (`traffic.ts`), as N6 planned: a few licensed privateers during quarrels, a few pirates always (say 5 to 15 in Sol), each with a beat (a stretch of a lane far from cutters).
- Their raids are **traffic events**: a voyage that meets a raider loses cargo (or the whole ship), and the stock never arrives. That moves prices exactly through the existing market model: a raided lane shows up as a slow rise in the destination's price. The balance test (20 years headless) gets a raid rate that keeps prices in band.
- **News**: "the Belt and Jovian Line reports brig *Hellas Star* taken". News reaches each station after its light-time (`trade.ts newsDelay`).

### 7.5 Escorts, convoys and insurance

- **Convoys**: liners on a dangerous lane sail together on the same transfer window (a natural thing for Economy transfers, which cluster at windows anyway), with an escort (a cutter or a hired privateer). Raiders prefer stragglers.
- **Escort contracts** for the player: guard a convoy, paid by the line (`docs/npcs.md` N4 contracts).
- **Insurance**: a per-voyage premium on cargo, priced by lane, season and the raids reported. Insured cargo lost to raiders is paid out at the destination price, less excess. The player as trader can insure; NPC lines always do, and their premiums show up as price spreads.

### 7.6 The player as prey

A trader player must have answers:

- **Run**: dump cargo to gain acceleration; choose Fast legs on dangerous lanes.
- **Defend**: fit a **turret** (a point-defence laser doubles as a deterrent), **stand-off shields**, a **water-spray** curtain, a **hull lock-down** fitting (internal bulkheads that make boarding cost more), and a drone or two. Yards sell these as fittings like mining gear.
- **Deter**: a trader's drive pointed at the boarder (4.5) is a real threat inside 100 km.
- **Pay**: accept ransom terms, or give up cargo only. Insured cargo makes that cheap.
- **Sail in convoy** or hire an escort.
- **Report**: call the cutters (light-delayed), and take a letter of reprisal afterwards.

---

## 8. How it fits the code

| Piece | Where | Change |
|---|---|---|
| The class | `sim/shipclass.ts` | `ClassId` gains `'privateer'` (and later `'lugger'`): length, masses, tank, accel, ports, legs (none: she does not land), `fits` gains `arms: number` (hardpoints) and `clamp: boolean`, crew and prize crew berths. Price and yard availability. |
| Fittings | new `sim/arms.ts` | Weapons as fitted items like `MINING_GEAR` and `GRAPPLE`: id, mass, power, heat per shot or per second, range figures, price, resale; `fitArm`, `removeArm`; account's `arms: string[]` counted in `fittedMass`. Defensive fittings (shields, spray, lock-down) here too. |
| Heat | new `sim/heat.ts` | Heat sink, radiators (area, temperature, extended or not), sunlight, drive and weapon loads; closed-form between ticks so it is warp-safe. |
| Combat | new `sim/combat.ts` | Pure, DOM-free. Engagements in a local inertial frame around the two ships (fine over minutes and 10,000 km; checked against the conics). Slugs as short-lived kinematic objects; lasers as instant beams with diffraction spot and light-time; drones as small `Ship`s with fixed thrust (`fixedThrust` like the landers). Fixed 0.25 s ticks, seeded rolls. |
| Damage | `sim/collision.ts` extended, new `sim/damage.ts` | Today `ship.hull` is one number. Add **subsystems** per class at positions in ship axes (drive, radiators, sensors, RCS quads, tanks, hold, crew decks, port), each 0..1 with effects (accel, heat rejection, sensor range, turn rate, tank leak). Collision hits are mapped onto the nearest subsystem by the `HULL` sphere they struck. Repairs priced per subsystem at yards (`trade.ts` repair cost). |
| Boarding | new `sim/boarding.ts` | Hull clamp rule (from `grapple.ts judgeClamp`), pair flight (`pairFigures`, `applyPairLoad`, `ship.ts advanceClamped`), boarding resolution, prize crews, cargo transfer. |
| Prizes | new `sim/prize.ts`, `sim/fleet.ts` | Prize court hearings, valuations, shares, black market, buy-in to the fleet, recapture and salvage. |
| Law | new `sim/law.ts` (with N5's `reputation.ts`) | Seeded quarrels on the clock, letters (issuer, target, times, bond), news by light-time, warrants, bounties, ransom bills. |
| NPCs | `sim/traffic.ts`, `sim/npcclass.ts`, `docs/npcs.md` N6 | `NpcRole` gains `'privateer'` and `'pirate'`; raider beats; raid events on voyages; cutters armed; convoys at transfer windows. Promoted raiders near the player fly as T3 ships with a combat pilot. |
| Intercept | `sim/rendezvous.ts`, `ui/plan.ts` | Contacts as stand-in bodies; "Intercept" plans to a stand-off point off her drive axis. |
| UI | new `ui/combat.ts`, `ui/contacts.ts` (N3) | Contacts with light-time, heat bar, weapon panel (target subsystem, fire, hold), hail and terms, boarding report, prize ledger. Keys proposed: `k` weapons panel, `Tab` cycle contacts, `5` clamp (as the grapple). |
| Rendering | `render/ships/privateer.ts`, `render/combat.ts` | Model on the hull kit with builder options; laser beams only visible where they hit (vacuum; a faint glow if spray or dust is in the path), slug tracers as glints, hits as sparks and venting, radiators glowing with heat. |
| Save | `save.ts` | Version bump: account `arms`, heat, subsystems per ship, crew and prize crews, letters, pending prize cases, reputation, warrants, bounties; NPC raider state is seeded so only `done` events and known raiders are saved. |
| Hooks | `space.combat`, `space.law` | `state()`, `target(id, part)`, `fire(mount)`, `hail(terms)`, `board()`, `heat()`; `letters()`, `issue(faction)`, `court()`, `warrants()`. |

### Stages (rough sizes)

- **P0: the class and the fittings, no fighting** (BUILT 2026-12-12; about 800 lines plus the model). Privateer and lugger classes, `arms.ts` fittings with mass and price, yards, concept render first, model with a browser pass (budget two). Tests: class figures, fitted mass reduces acceleration.
- **P1: subsystems and heat** (BUILT 2026-12-12). `sim/damage.ts`: ten parts per ship (drive, radiators, sensors, thrusters fore and aft, tanks, hold, crew decks, docking port, structure) placed along each class's hull, each 0..1; `ship.hull` is their weighted mean (setting it spreads the change, so old code paths still work). Effects reach the real code: `ship.accel` (and so burns and the autopilot's plans) is the rated drive times the drive's condition (full down to 75%, none below 2%) times the heat limit; `rcsAccel`/`rcsAngular` (hand control, docking autopilot) times the thrusters' (knee 60%, floor 5%); tanks below 50% leak exponentially (to 10% a day); hold hits spill cargo; crew-deck hits cost lives (`casualties`); a port below 40% will not latch (`dockRefusal`: contact, DockPilot, cradle pilot, `g`); sensors' cube sets the contacts' reach (`Observer.range`; a burning torch seen four times farther). Collisions land on the structure (40%) and the two parts nearest the struck hull sphere (2:1), same total as before. Repairs per part at yards (`trade.ts partRepairQuote`, its share of a full repair at the same rate per percent); station services lists the parts with Repair and Repair all. `sim/heat.ts`: one store per ship (dry mass x 18 kJ/kg plus a fitted heat sink); drive waste (1e-7 of jet power for the torch, 2e-5 the hoy's wet drive, 4e-4 the landers' hydrogen), sunlight (inverse square, 2.5% of broadside sunlight gets in), hotel load (50 kW + 20 kW a head), `heatExtra` for weapons; radiators area x 2 eps sigma T^4 x condition x (extended or 5%); exact piecewise-linear steps (same at 1/60 s or a day); full store throttles the drive; overheating burns radiators to 25% then hurts the crew; `heatAllows('weapon')`. Every class sized to reject full thrust plus hotel plus sunlight at 0.3 AU with 15% to spare (table in heat.ts). HUD heat line only above 20% or with radiators damaged or folded. Save v7. Hooks `space.damage`: `state()`, `hit(part, amount)`, `repair(part?)`, `quote(part)`, `radiators(out)`, `load(MW)`. Radiators are folded only by hook for now (no key: nothing in normal play needs it).
- **P2: weapons** (BUILT 2026-12-12). `sim/combat.ts`: lasers (diffraction spot 2.44 lambda R / D with 0.1 urad jitter, intensity over the spot, cutting at I / 35 GJ/m^3 above 2 MW/m^2, each part a thickness and a number of cells, 0.5 s to move to the next cell; light-time lead from her motion as seen; dazzle on sensors), coilgun slugs (intercept time, fire control predicts her path in the same gravity and any steady thrust it sees; odds (size / miss)^2 with miss from jinking 0.5 a T^2, her unforeseen motion and 20 urad dispersion; harm = 0.5 m v^2 against each part's energy), drones (9.16 km/s of hydrogen, 20 g, zero-effort-miss pursuit with a closing term, closest approach each tick; a canister on the part and its neighbours), point defence on both sides (1 MW, 1 m mirror: lock-on 1 s plus 1 MJ/m^2 of skin; a roll per turret per tick). Hits land on parts along her hull about the part chosen with a spread from range and accuracy; the structure takes 15%. Fixed 0.25 s ticks from the fight's start, seeded rolls: the same fight at any frame step (tested). Weapon heat goes into the ship's heat store as `heatExtra` over each frame; a weapon fires only while `heatAllows('weapon')`. Figures: two lasers cut a brig's radiators away in 6 s at 10-100 km, 45 s at 1,000 km, 2.7 min at 2,000 km, not at all beyond 2,850 km; slug odds against a 0.5 g jink on a brig 32% at 20 km, 0.8% at 50 km, 1 in 2,000 at 100 km, sure against a hulk; PD kills a drone in 1.05 s at 100 km, 2.3 s at 500 km. Targets: a practice hulk (`sim/hulk.ts`, a darkened brig on the player's orbit, not saved) and the ships the near field flies. A ship fired on flees (`sim/npcloose.ts`): straight away from the shooter at her class's acceleration for 10 minutes, then coasts, off her timetable for good (`Traffic.strike` drops her events: her cargo never arrives); her flight is RK4 on the fight's grid, then Kepler; drive or radiators gone: disabled, drifting, a stand-in `npc:` body (`disabled` flag ready for P3). Loose ships and their damage are saved in the npcs section; slugs and drones used in a `combat` section, restocked for a price at arms yards. UI `ui/combat.ts` on key **9** (k is hand control's slide down), touch button when armed; effects `render/combat.ts` (beam line, tracers, drone glints, strike flashes; no lights). Hooks `space.combat`: `hulk(km)`, `targets()`, `target(id)`, `aim(part)`, `fire(weapon?)`, `hold()`, `cease()`, `auto(on, min?)`, `state()`, `log()`, `incidents()`, `loose()`. For P4: `combatIncident` in main.ts keeps who fired on whom, where, when, and each port's light-time (TODO hand to law.ts). Known gaps: the coilgun does not turn the ship (the whole ship should aim it); a struck ship that held a berth keeps it booked in the harbour; a loose ship keeps her gravity frame (no sphere changes); not yet seen in a browser.
- **P3: boarding and prizes** (BUILT 2026-12-14, not yet seen in a browser). Pure rules in `sim/boarding.ts`, prize records and voyages in `sim/prize.ts`, the clamp's and the ship-docking autopilot in `sim/clamppilot.ts`, wiring in main.ts (`space.board`), panels `ui/combat.ts` (boarding row: Hail, Clamp on, Board, Release), `ui/fleet.ts` (prize rows: hands, +hand/-hand, sail, hand over, let go), `ui/trade.ts` (prize court). Save version 14 (fleet ships' `prize`, `hands`, `tow`, `sail`; section `prizes`: a clamp holding, a boarding under way, the incidents).
  - *Surrender* (`surrenderOdds`): helpless (drive share 0) strikes at any hail, and AUTO_STRIKE 50% strike by themselves when disabled; else +0.35 your lasers within cutting range (~2,850 km), or +0.10 within beam reach; +0.20 your coilgun within 20 km; +0.20 your acceleration at least twice hers; +0.6 x (1 - hull); +0.15 radiators below half; capped 0.95; none with no weapons. One seeded roll per hail (`roll(seed, idx, n, 41)`), one hail a minute; a refusal sets her running (off her timetable). A struck ship cuts her drive and holds her attitude (`LooseShips.heaveTo`).
  - *Clamp* (`judgeClampOn`): face within 2.5 m of her skin, 1 m off her port's axis (3 m off a hull spot), closing <= 0.6 m/s, sideways <= 0.5, square within 12 deg, her turn <= 1 deg/s; > 2 m/s is a collision (the hull sweep leaves slower contacts to this rule). Port if she struck and her port is >= 40%, else the hull (capsule 7% of her length across). Autopilot `ClampPilot` within 5 km (round her at L/2 + 80 m if behind the spot, a 40 m gate, in at 0.15-0.4 m/s); the same rule by hand. Clamped before capture: the player rides her.
  - *Boarding* (`Boarding`): boarders = hands - max(2, 25%); defenders = her crew less casualties. Struck: taken in 30 s. Else rounds of 10 s, at most 18: defenders lose 0.05 x boarders, boarders lose 0.03 x defenders x 1.5 (bulkheads) x morale (0.4 + 0.6 hull), seeded rounding; taken at 30% of defenders left, repelled at 50% of boarders or after 3 min; scuttle 1.2% a round while she is losing. Losses go to `ship.casualties`. `boardingOdds` forecasts (a privateer's 45 against a brig's 15 at hull 60%: taken > 90%).
  - *Prizes*: a fleet ship of her class (brig, transport, sloop, cutter are now player classes, `sim/merchants.ts`, prize-only: no yard sells them), her parts, her voyage's cargo less what her hold lost, tanks at 60% x her tanks' condition, `hands` 0 then a prize crew of min(40% of her crew, what your ship can spare above its own 40%). In tow on the clamp (`Fleet.attachTow`: rides the bow; the pair's push capped by `towPush`: 10 MN grips, and the thrusters' torque against a missed centre of mass). Hand over within 5 km and 5 m/s of a station (or by docking): berthed at a free port. Or `sail`: a prize crew of at least 40% sails her on a fast torch leg (`legestimate.ts voyageTiming`, her tanks; `sailState` places her), berthed on arrival. Ships with too few hands cannot sail or be flown.
  - *Court* (station services): her cargo on that market, the ship for 60% of her class's price x hull (`prizeValue`), or keep her. Prize crew go home on sale. `courtRuling` in `sim/prize.ts` is the P4 hook (always lawful now). Incidents (`kind`: fired-on, fired-on-struck, capture, repelled, scuttled; `struck`) are saved.
  - *Traffic*: a taken ship is `Traffic.remove`d (struck and gone: placed nowhere, never listed or drawn) and her berths are given back (`Harbours.release` / `Harbour.drop`).
  - *Automatic cease-fire* (`Fight.autoCease`, owner: "they used to stick on fire"): the guns stop with a message and log line when the aimed part is destroyed (no move to another part), the target is disabled, strikes, or is gone/taken; firing on after that is a deliberate new order (on a struck ship: Fire twice within 10 s, recorded as an incident). Heat holding fire for 5 s says so once (orders stand).
  - *Ship-to-ship docking* (owner, 2026-12-14): port to port under the stations' latches (`judgeShipDock`: 1.2 m, 0.4 m/s, 6 deg, 0.5 deg/s relative turn), her port from her class, moving with her (spot velocity by central difference, so a coasting ship turning with her orbit is matched). `g` within 5 km when a ship is nearer than any station; by hand too. Docked with a struck ship: Board takes her without a fight; a willing coasting ship: a guest until she burns (cast off); one of your own: she rides your port and the pair flies as one (`tow.port`), u undocks.
  - Pilot safety (fixed 2026-12-14 after the first browser run damaged a privateer): the clamp and ship-docking pilots steer her centre, keeping her whole length clear of the other ship (round on a sphere of her half-length + your half-length + 60 m, 40 deg steps, until your centre is within 30 deg of the spot's normal and your hull trails away from it); speed tapers to 0.5 m/s + 5% of the clearance near her and 1 m/s + 2% near anything else; near-field ships and your own lying free are rounded wide (radius + your half-length + 150 m, less if she lies closer than that); stations by their real shape (second fix, 2026-12-14, after the pilot flew a just-undocked privateer into High Dock: the station was a sphere round its centre and she started inside it, then turned her ends into the hub): rings' spokes taken as solid discs, a margin of 500 m (`STATION_MARGIN`, less if she or the gate lies closer in, never under 30 m), starting within it she backs straight out up the clearance gradient (along her port's axis) without turning until her ends cannot swing into it, then legs are checked against the shape (never closer than the margin, nor than she has been, nor than a close-in end allows) and go round by one or two waypoints beside the station (26 directions), replanned every 10 s; drifting 40 m inside the margin sends her out again. Checked from 100 starts (High Dock and Mars Roads ports, privateer and packet, moorings and ships struck 400 m off other ports, x100 frames): no contact, latched in 17-19 min; the hull sweep's grace for the pilot's target holds only below 2 m/s. With a prize in tow (on the clamp, where the port is) `g` hands her over within 5 km and 5 m/s of a station and then docks; farther out it says to Go to the station first.
  - *Taking your own back in tow* (owner, 2026-12-14: a released prize with a dead drive and a wrecked port could not be moved). `sim/reclamp.ts`: Clamp on also takes your own fleet ships lying free (not flown, docked, landed, carried, in tow or sailing, round the same body) that are prizes or have a wrecked port (< `PORT_SOUND` 40%) or a drive that gives nothing (`ownClampRefusal`, `ownClampCandidates`); a sound non-prize is refused (dock port to port or fly her). Same `ClampPilot` (station-clearance back-out included) onto her port if sound, else her hull, same `judgeClampOn` (and by hand, but not while backing off her); on the latch `latchOwn` puts her in tow (`Fleet.attachTow`, not `port`), damage, cargo, marks and prize record untouched; no boarding. The hull sweep leaves such a ship to the clamp's rule below 2 m/s. Clamp on with no NPC ready to take (struck or disabled) picks the nearest such ship within 5 km; `space.board.clamp('s3')` or `clamp(4)` names one; `space.board.clampable()` lists every fleet ship and why not. The weapons panel's boarding lines show a YOUR SHIP row for her. Letting go says truly what moves her again (`letGoText`: Clamp on always; port to port only if her port works; a prize crew only if her drive works). Port-to-port docking with your own ships now also needs her port at 40% (it already did for NPCs). `planSail`'s dead-drive refusal points to Clamp on.
  - Gaps: a willing ship's attitude is taken as nose along her motion (the near-field model may differ); transfers between docked ships (fuel, cargo, crew) not built beyond prize crews (+hand/-hand); prize sailing is a fast leg only (no economy option) and draws her on the leg's path; prisoners are only a number; black market and law wait for P4.
- **P4: law** (about 1,000 lines; with N5). Quarrels, letters, bonds, light-time news, warrants, bounties, ransom, reputation effects.
- **P5: hostile NPCs** (about 1,500 lines; this is N6). Raiders in the traffic, raid events moving markets, armed cutters, NPC combat pilots, convoys. 20-year balance test with raids.
- **P6: defence for traders and insurance** (about 700 lines). Defensive fittings, insurance, escort contracts (needs N4).
- **P7: visuals** (about 1,200 lines). Beams, tracers, hits, venting, hot radiators, damage on the hull kit. Agents cannot see renders: budget two browser passes.

Order: P0, P1, P2 can start any time (they need only ship ownership, which is built). P3 needs N2 (promoted NPC ships near the player). P4 goes with N5. P5 needs P2 to P4. P6 and P7 last.

---

## 9. Open questions for the owner

1. **Lethality.** Can ships be destroyed and crews killed, and can the player lose her own ship for good (an insurance payout, or a restart from the last save)? Proposal: ships can be wrecked, crews are numbers, the player's loss is the ship and cargo, never the game.
2. **Pirate as well as privateer?** Can the player raid without a letter (and be hunted as an outlaw, with outlaw ports and a black market), or only lawfully, under letters and bounty commissions?
3. **Real time or warp?** Fights at x1 near the target with warp for the chase (proposed), or fights resolved by odds under warp with a report? And how much is by hand: aiming the turret yourself, or choosing a target subsystem and letting fire control shoot?
4. **Which weapons?** Lasers, coilguns and drones (proposed), or a smaller set? And should drones be barred from carrying a caloric torch (proposed: a torch has a minimum size), which keeps missiles from being unstoppable?
5. **Crew.** Numbers only (crew, prize crews, casualties, morale as a figure), or named people who can be hurt, promoted and paid shares?
6. **Who issues letters, and why?** Invented quarrels between today's companies and station authorities on a seeded calendar (proposed), or an outside power (a generated star system's authority) as the enemy, so Sol itself stays mostly at peace?
7. **How dangerous should trading become?** How often should NPC raiders strike, and should some lanes (cislunar, near ports) be safe by law and patrol so a peaceful trader can still play?
8. **Prize ships of NPC-only classes.** Taking a brig or transport means those classes become flyable by the player, each needing a full class entry and a model. Allow that, or limit prizes in the fleet to classes the player can already buy?

---

## Sources

History:
- Privateer: Wikipedia, https://en.wikipedia.org/wiki/Privateer (commissions, bonds, prize law, crews, Bermudian and Dutch-war figures, the Declaration of Paris 1856).
- Prize money: Wikipedia, https://en.wikipedia.org/wiki/Prize_money (prize courts, condemnation and sale, Royal Navy eighths and the 1812 revision, privateer shares in the Seven Years' War and 1812, head money, salvage on recaptures).
- Treaty of Ghent (1814), Article II, time limits for captures by region: Wikisource, https://en.wikisource.org/wiki/Treaty_of_Ghent
- Ransoming of prizes and its later prohibition in Britain: from general history, not checked against a source in this pass.

Physics:
- Detection in space (coasting-ship thermal range formula, full-sky search times, drive plume detection, why heat cannot be hidden): Atomic Rockets technical site, "Space War: Detection", https://www.projectrho.com/public_html/rocket/spacewardetect.php (the range formulas are attributed there to Karl Schilling).
- Diffraction-limited spot size (Rayleigh criterion, spot about 1.22 x wavelength x range / aperture, so diameter about 2.44 x): standard optics; beam quality and jitter limits as in laser debris-removal work, e.g. "Pulsed Laser Interactions with Space Debris: Target Shape Effects", https://arxiv.org/pdf/1305.3659
- Directed-energy heating of targets (spot temperatures of about 3,000 K vaporising any material): Lubin et al., "Toward Directed Energy Planetary Defense", Optical Engineering 2014, https://www.deepspace.ucsb.edu/wp-content/uploads/2013/09/SPIE-Optical-Engineering-Towards-Directed-Energy-Planetary-Defense-Lubin-at-al-2014.pdf
- Naval railgun figures (32 MJ muzzle energy, about Mach 6 to 7.5): IEEE Spectrum, https://spectrum.ieee.org/us-navy-readies-a-fullscale-railgun-for-sea-trials ; Military Times, https://www.militarytimes.com/news/2013/03/21/electromagnetic-railgun-test-sets-world-record/
- Radiator figures: Stefan-Boltzmann law (5.67 x 10^-8 W/m^2/K^4), emissivity 0.9, two-sided panels. Water heat sink: about 0.3 MJ/kg to warm from 300 K to boiling plus 2.26 MJ/kg to boil.
- Game figures: `src/sim/shipclass.ts`, `src/sim/npcclass.ts`, `src/sim/grapple.ts`, `src/sim/trade.ts`, `docs/npcs.md`.
