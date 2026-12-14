# Winged flight: plan

Status 2026-12-14: **W0-W4 built**, first browser flight's fixes done (transition to hover on 2, ram drag, fans' attitude hold: see "After the first browser flight"): the gig is a playable class (headless tests; W3-W4 not yet seen in a browser). Status 2026-12-13: **W0, W1 and W2 built** (headless; not yet seen in a browser). Owner agreed all five recommendations of section 8 (answers recorded there). See "Built so far" below. Earlier: plan only. Owner's question: "Would our atmosphere physics enable winged flight?" Answer: not yet. The air records, the in-air integrator, heating, loads, Mach and thin-air blends all exist. Wings, aerodynamic moments, control surfaces and an air-breathing engine do not. Owner said yes to a plan.

Figures marked *(game)* come from a throwaway script on the game's own air tables (`aero.ts airOf`) and its gravity and spin data. Textbook values are marked CHECK where they should be checked against a source when built.

## Summary

**What the player will be able to do**

- Buy or hire a **gig** at a base or float on a world with air. It is a small tailless flying wing (since 2026-12-13: see "The gig as a flying wing" below) with four buried lift fans and two tilting cruise fans, 26 m span, 26 t, 2 crew plus 6 passengers or 5 t of cargo.
- Fly her **by hand** with stick-style pitch, roll and yaw, throttle, flaps, trim and gear, using the keyboard or a touch stick on the iPhone. She has an airspeed, angle-of-attack, vertical-speed and attitude HUD, and a chase camera.
- **Take off and land** on a strip at a base (rolling), or **vertically** anywhere, including the decks of floating stations. Fans tilt up for hover and forward for flight.
- **Autopilot**: hold altitude, heading and speed; fly to a base or float; approach and land on a strip or vertically. Cruise under time warp.
- **No fuel worry in the air.** The engines heat the air itself with the caloric core and carry no reaction mass. A gram of caloric lasts about a week at full power. Range is set by crew and stores, not tanks.

**Where it works** (all decided from each world's air record, gravity and temperature, never by name)

| World | Verdict *(game)* |
|---|---|
| **Titan** | Easiest place in the system: slats stall 7.4 m/s at the ground, hover T/W 19 |
| **Earth** | Good: stall 41 m/s, hover T/W 1.5 at sea level, cruise 8 km at M 0.75 |
| **Venus 50-55 km** | Good: stall 43 m/s, hover T/W 1.33 at the float's decks |
| **Generated thick-air worlds** | 100% flyable (stall under 90 m/s); 86% allow hover (my sample of 200) |
| **Uranus, Neptune 3-5 bar** | Flyable, hover T/W 1.4-1.9 (later, with giant floats) |
| **Saturn** | Wing-borne only at 5 bar; no hover (T/W 0.99) |
| **Mars, Pluto, Triton** | No: Mars slats stall is 227 m/s (Mach 1.0) |
| **Jupiter** | No: stall 173 m/s at 1 bar, 99 m/s at her 5 bar rating (2.3 g at the clouds) |

**The gig is world-bound** in the first build: she never reaches orbit. On Titan a later "orbit pod" (stage W7) makes her a true single-stage spaceplane, needing about 2.2 km/s. Earth and Venus orbit would need a Lighter-sized hydrogen load, so no.

## Built so far (2026-12-13)

- **W0** `sim/wing.ts`: lifting surfaces as class data (`GIG`), Helmbold/Ackeret lift slope, a lift curve rounded to CLmax and falling to the flat plate, Korn/Lock wave drag, strip build-up of forces and moments (`wingAero`), trim (`trimFor`), trimmed polar (`polarOf`), `wingEnvelope(def, cls)` from air record, gravity and spin only (levels by pressure from the ground or the hull's 5 bar rating up, flyable band, reference level, hover T/W, top speed, ceiling, refusal with the number). Gig: trimmed CLmax 1.50 clean, 2.29 full flaps, L/D max 17.0, static margin 9% of the mean chord.
- **W1** `sim/wingflight.ts`: 13-state RK4 with Euler's equations and per-class inertia (scaled with mass), fixed 1/32 s steps on the grid. Holds (height, speed, heading) fly her free (attitude by dynamic inversion of the surfaces' moments) until settled, then as a trimmed point mass on grid steps up to 2 s. `advanceWing` takes whole steps only, so any frame length gives exactly the same state (tested: 0 m apart at 1/60 s and 1.7 s frames). Warp caps x100 free, x10,000 cruise (`wingWarpRate`). Turn co-ordination on by default for hand flying.
- **W2** `sim/airbreather.ts`: Brayton cycle from the gas (ram included), momentum-theory fans, tip-speed cap, Mach fade 0.85-1.0, caloric burned (2.5e15 J/kg). Tilting nacelles at 8 deg/s; puffers past 30 deg tilt. Hover reuses `surface.ts guideHoverTo` with the fans' axis as the "nose" (`thrustAttitude`).
- Console hooks `space.wings` (`src/wingtest.ts`, grey placeholder, not saved): `envelope(body)`, `levels(body)`, `drop(body, km, ms, {heading, hold, lat, lon, flap})`, `state()`, `hold({km, ms, heading})`, `hands({elev, ail, rud, throttle, tilt, flap})`, `kick(degS, axis)`, `hover(east, north, up)`, `coord(on)`, `remove()`, `craft()`.

### W3: on the ground (2026-12-14)

- **Wheels** `sim/groundroll.ts` (`GIG_GEAR`, `GEAR_SPECS`): nose wheel at 4.1 m (steers), mains at 1.2 m behind the centre of mass and 2.4 m out (brakes), all 2.6 m down where the model has them. Each leg is a spring sized to sag 0.1 m under its share of her weight, damped at 0.6 of critical, 0.6 m of travel then the stops (ten times as stiff: a blow to the gear, judged; struck at over 4 m/s it collapses). Tyres: friction from the footing (paved 0.75; loose ground from the rover's grip table, `rover.ts`), rolling resistance, a friction circle shared by braking and cornering, tanh slip curves. Nose-wheel steering from the rudder pedals, up to 55 deg at a crawl and fading with speed (`steerAngle`). Wheels and hull points are contacts inside the same RK4 step as the air (`wheelGround`, `wheelLoads`), so the take-off and landing are on the warp-invariant grid like the rest (tested: the same state at 1/64 s and 1.25 s frames).
- **Hull points** (nose, tail, wingtips, belly) touch as skids: a scrape (`judgeScrape`) damages her; a wingtip dug in at speed cartwheels her; gear up she slides in on her belly, badly damaged (0.65 in the test) but not lost.
- **Touchdown rule** (`judgeWheels`, first wheel down after flight): sink 3 m/s, side 3 m/s, pitch -2 to 16.7 deg (a flying wing lands nose high: 1.3 times the stall is about 16 deg; her tail touches at about 19 deg, `tailStrike`), bank 5 deg. Past them hard (damage), at twice them a crash; liquid, molten rock or a refused place (a float's world below its decks) always lost; rough ground (not a strip, apron or deck) at speed is hard.
- **Parking**: stopped on her wheels (or belly) with the throttle closed she is `down`; any throttle, hover or lift wakes her (`parkWing`, `snapWing`/`unsnapWing` for saves).
- **Vertical landings**: hovering down onto her wheels (`hover.to.z` 0) lets the fans go at the first touch when slow; she then parks. Earth and Titan in tests, at 0.1-0.3 m/s down.
- **Figures** (tests): Earth sea level take-off roll 372 m, lift-off 86 m/s (the elevons cannot lift the nose much earlier: the mains are close behind the centre of mass, as on any tailless wing); Titan 92 m at 24 m/s on 8% throttle (full power there is 19 times her weight); landing rolls 410 m (Earth, approach 54 m/s) and 108 m (Titan).
- **Strips** `sim/strips.ts` (`stripFor`, `stripFigures`, `placeStrip`, `onStrip`, `lineUp`, `wingSiteRefusal`): every base on a world where she can fly at its height has one. Length from her own rolls at that base (take-off at full power to 2.1 times the slats' stall, landing from 1.3 times it with 0.35 g braking after 2 s to lower the nose), each with its air distance over a 15 m screen, half again, rounded up to 100 m, at least 600 m. Placed by a search over bearings and offsets on the base's apron (whose ground is a true plane in the physics and the drawn lattice, so the strip needs no levelling of its own), 60 m inside its edge, 40 m clear of every part of the works (`baseworks.ts BASE_KEEPOUT`) and every pad; nearest to the middle wins. Sol: Holdfast Landing and Cockle Staithe (Earth) 1,300 m, Marline Hard 700 m and Foreshore Staithe 600 m (Titan); none on Mars, the Moon, Ceres, Callisto, Europa, Enceladus (no air, or air too thin: the refusal with the number). None of the near generated systems' bases is on a flyable world (tested for NaNs and placement anyway). Floats: vertical only (a deck is 340 m across). Drawn by `render/strip.ts` (paving, overruns, edge lines, dashed centre line, threshold and touchdown-zone bars), added to the base model.

### W4: the gig as a ship of the fleet (2026-12-14)

- **Class** `sim/shipclass.ts` `gig` (`ShipClass.wings`: the wing class id): 60,000 cr, or hired at 200 cr a day; crew 2, 2 t hold. A token rocket tank (the rocket code never moves her). Hull spheres, heat panels, fleet model (`buildGig`).
- **Bought or hired only at bases and floats** on worlds where she flies at their height (`strips.ts wingSiteRefusal`, from her envelope; never by name): the fleet panel's yard appears when the flown ship stands at such a base or deck (`main.ts wingYardHere`, `gigYardRows`, `buyGig`, `gigsHere`, `sellGig`; `fleet.ts buyLanded`, `sellLanded`). Station yards list her as refused ("a craft of one world's air"). A new gig is parked 30 m in from a strip's end facing down it (40 m further for each one already there), else on a free pad.
- **Flying** `src/gigflight.ts` (`createGig`): parked she is an ordinary landed ship (`ship.landed`: services, yard, fleet, saves). Throttle, lift-off or hover wakes a `wingflight.ts` craft from where she stands; the cockpit `Ship` then only mirrors it (place, velocity, attitude, hull less the craft's damage) and the frame loop skips `fly()` and `ship.advance()` for her. Stopped and parked she goes back to `ship.landed` (on a deck with the deck's id); lost, she is wrecked where she lies. She cannot be left (fleet switch) while under way.
- **Keys** (`ui/controlsdata.ts` group `wing`, the manual's "Flying a gig"): W S pitch, Q E roll, A D rudder and nose wheel (Shift: gently), = - throttle (Shift fine), Z full, X closed, H N nacelles forward / up 15 deg (Shift 5), I K pitch trim, J L slats, Y gear, G brakes, T holds (height, speed, heading; cruise at warp), 2 hover here (below 40 m/s over the ground) then 2 again to land straight down (she first stops over the point), U from parked: nacelles up on the brakes, then up on the fans to 30 m, C chase camera. Hovering, W S A D slide the hover point 10 m and I K move it 5 m up and down. The rocket's keys (r, 1, 3, 4, 5, 8, n) are refused with a note.
- **Touch**: her own bar (throttle, full, cut, nacelles, slats, gear, brakes, hold, hover or lift off, chase, services) and a held pad (pitch, roll, yaw, gently).
- **HUD**: speed through the air, Mach, height over the mean surface and radar height, climb rate, heading, angle of attack, pitch, bank, STALL; throttle, thrust, nacelles, slats, trim, gear, brakes, hold or hover, load, stall speed; wheels and ground speed on the ground; the last touchdown.
- **Camera**: the chase view eases round behind her at 0.2 rad up while she is under way (C toggles it), in her ground's axes.
- **Warp**: her caps (x100 free, x10,000 in cruise) apply to the game's warp while she is under way.
- **Saves**: version 13; section `wing` holds her craft while she is under way (`snapWing`), null when parked.
- **Hooks** `space.wings` (the W0-W2 test-craft hooks kept): `buy()`, `hire()`, `gigAt(siteId?)` (test hook: a free gig at a site, flown), `fly(n)`, `gig()` (state), `takeoff()` (helper: full power and slats, rotates at twice the stall, the holds climb her to 300 m over the ground, gear and slats up on the way), `land()`, `liftoff()`, `press(key, shift)`, `strip(siteId?)`, `strips(bodyId)`, `flyable(bodyId)`.
- Tests: `sim/groundroll.test.ts`, `sim/strips.test.ts`, `gigflight.test.ts` (take-off helper to the holds, vertical lift-off, hover and landing back to a landed ship, throttle roll and park, save and restore under way, keys).
- **Gaps**: not seen in a browser yet (strip markings, the model's gear and nacelles posed from her controls, the chase camera, the HUD, the touch pad); her caloric is burned but not billed (see 2026-12-14 below: not worth a credit); no autopilot routes or approaches (W5); rough ground under the wheels uses the generated ground's material (rover grip table), a height-map world's (the Moon) has no air anyway; the gig on a deck has not been flown in a test (deck ground and refusal off the decks are wired from `aerostat.ts deckGround`).

### After the first browser flight (2026-12-14)

The owner flew the gig at Holdfast Landing: take-off helper, climb, vertical lift-off, hover and vertical landing worked. Fixed after that flight:

- **The crash and its cause.** Slowed by hand (stick back, throttle closed, slats, nacelles up), full throttle at about 90 m/s pitched her to 85 deg, stalled and nosed in. Headless replay: the fans' 1.5 times her weight went on top of a wing still carrying all of it, so she accelerated upward at about 1.5 g; her path bent up and, being statically stable, she weathercocked her nose after it, which tilted the fans' thrust back: a loop that ends in a stall. That part is real physics. What was missing from the model was the fans' **ram (momentum) drag**: air swallowed across the ducts' axis leaves with none of that cross speed, a force of the mass flow times the cross speed (`airbreather.ts FanOut.mdot`, `wingflight.ts ramDrag`, weighted by sin(tilt): the lift fans; with the nacelles forward the cruise fans' intake momentum is already in the thrust). At 90 m/s and full power on Earth it is about 180-300 kN, roughly a g: in reality she would have braked hard instead of zooming. Applied at the nacelle pivot, inside the RK4 step (warp-invariant).
- **The fans' attitude hold** (`FAN_AUG`): hands on, nacelles past 30 deg, throttle over 10%, off the ground, the stick asks pitch, roll and yaw rates (10, 15, 10 deg/s) and she holds the attitude it leaves, pitch within 20 deg and bank within 30, through the elevons and the bleed-air puffers (`steerTo`). Off the fans the surfaces are the hands' again. Replayed, the owner's input now holds her within a degree while the ram drag slows her.
- **2 at any speed: the transition** (`startTransit`, `transitStep`, `TRANSIT`): below 15 m/s over the ground she hovers where she is; faster, she stops over a point ahead along her track, as far as she needs: braking a(v) = min(2.5, min(1.2, g tan 8 deg) + v / 60 s) m/s^2, plus 6 s at the first speed for the nacelles' swing. She holds her height (at least 30 m over the ground), slats out, gear down. Each step: the force wanted (braking along the track, drift across it taken out, height held); the wing's share of her weight (all of it while fast and its drag brakes enough; less as the fans' ram drag is wanted to brake, T = 2 R^2 / (rho A V^2) for a ram drag R; none below about half the slats' stall); the angle of attack for that share (trimFor, at most 12 deg) along her path; slow, the fans leaned the way the force wanted lies; pitch and bank within 15 deg; then the nacelle angle that points the fans along what the air and ram drag leave (moved only for a force over 3% of her weight: no hunting) and the throttle for its part along where the nacelles are. Below 6 m/s within 120 m of the point (or below 2 m/s anywhere) the hover takes over over the point. Saved (`WingSnap.transit`).
  - Tests (`wingflight.test.ts`): Earth 300 m at 110 m/s: point 3.4 km ahead, hovering after 59 s, stopped on the point, pitch -10.5 to +11.9 deg, height 295-301 m, no stall. Titan 300 m at 40 m/s: 1.6 km, 73 s, pitch -6.8 to +15. Titan at 120 m/s: 6.2 km, 128 s. Warp invariant (0 m apart at 1/60 s and 1.7 s frames).
- **Hover lean** capped at 15 deg from the vertical (`HOVER_LEAN`; Titan's thick air had the guidance leaning her 17 deg), and the hover guidance now leans against the ram drag too (it held a float's deck hover 8 m off the point in Venus's wind until it did).
- **HUD**: the rocket lander's landing display (impact, burn, drive, touchdown rule) is not shown for a gig; her own lines add what flies her (hands, holds, **TO HOVER** with the distance, hover, **FANS** attitude hold), speed over the ground and caloric burned; STALL only while the wing flies her (over 0.6 of her stall speed, off the wheels: it read STALL in every hover). Landed, a gig line instead of the rocket's ("3: climb to orbit").
- **Station services** for a gig: her caloric burned in place of the rocket's fuel line and its fill buttons, and "flies on her wings and fans" in place of the drive's figures. **Caloric is not billed**: at the market's few hundred credits a tonne, 0.14 g an hour at full power is well under a credit a year.
- **Bushes** keep off strips and their overruns with 15 m round them (`render/scrub.ts onStripClear`, from `strips.ts stripFor` per base; tested at Holdfast Landing: 501 bushes on the strip without, none with). Rocks were already kept off the whole apron.
- **Parked as she landed**: `Landed.tilt` keeps her nacelles' tilt (up after a vertical landing); the model is posed with it and a wake keeps it.
- **Crash words**: a gig's wreck reads "crashed: her nose struck the ground at 19.4 m/s" (`gigflight.ts wreckText`; `aero.ts isAirWreck` now takes "crashed" as a whole phrase, as "burnt up" and "broke up"), not "wrecked on her nose struck ...".

### The gig as a flying wing (2026-12-13)

Owner: "The flier looks crappy. Render one with openai that looks good then work off that. Smooth curved lines of a flying wing". Three renders (`art/concepts/gig-hero.png` over Titan, `gig-hover.png` on her fans over a pad, `gig-sheet.png` top, side and front views) came out as one consistent design; **the design sheet is the one followed** (with the hero render for the look): a blended wing with a bulbous centre body and a wrap-round cockpit band at the nose, about 40 deg of leading-edge sweep outboard, a near-straight trailing edge with elevons, canted tip fins, four louvred lift fans buried in the inner wing, two cruise fans in pods on the aft body, white paint with grey composite on the spine, leading edges and elevons. The renders' registration letters were left off (no big numerals or lettering).

- **Model** `render/ships/gig.ts` (`buildGig`, `poseGig`, `elevonAngles`): the skin is one smooth height field over the planform (`leX`, `teX`: a cubic blend from the nose into straight outer edges; NACA four-digit sections 19% thick at the centre for the cabin, 12.5% at the body join, 9% at the tip; 2 deg dihedral). Lift-fan holes with duct walls, rims, louvres (instanced, open with the pods' tilt) and rotors (instanced, spin with throttle); elevons and rudders on their hinge lines; cruise pods tilt about their pivot; tricycle gear folds into the body (doors and bays shown with it down); cockpit glazing, seams (ramp, hatch, panels), stencils (NO STEP, LIFT FAN - KEEP CLEAR, CREW ACCESS, CARGO RAMP, TOW, FAN INTAKE - KEEP CLEAR), nav lights, strobes, beacons, eight bleed-air puffer ports (`markNozzle`). About 62,000 triangles, 42 draw calls. Headless test and previews: `render/ships/gig.test.ts` (`SHIP_PREVIEW=<folder>` writes PNGs).
- **Flight data** `sim/wing.ts GIG`: no tail. The planform (202 m² with the centre body; the old straight wing was 70 m²) flies as its equivalent trapezoid: span 26 m, taper 0.12, 33 deg quarter-chord sweep, 4 deg washout, a slightly reflexed section (Cm0 +0.005), 2 deg dihedral, section CLmax 1.35. Elevons over the outer 60% of the span take both pitch and roll (`ctrl.pitch`; the sum is held within the stops), 30 deg each way. Two tip fins (3.8 m² each, 6.3 m behind the centre of mass) with rudders; their strips stand at the tips (`at.y`). The flap notches are **leading-edge slats** (a tailless wing cannot trim flaps' nose-down moment). Static margin 5.6% of the 9.5 m mean chord; elevons -0.14 (a little trailing edge down) in cruise at Earth 3 km, 150 m/s. Inertia 3.8e5 / 4.4e5 / 8.0e5 kg m². Engine figures unchanged (the same 24.6 m² of fan disc: four 2.5 m lift fans and two 1.7 m cruise fans in the model).
- **What moved**: trimmed CLmax 1.04 clean, 1.20 with slats (was 1.50 / 2.29: elevon trim costs lift), but the wing loading is a third of before, so stall speeds fell (Earth 44.5 / 41 m/s, was 63 / 51). Best L/D 15.1 (was 16.6-17). Earth flyable to 12.9 km (was about 10). Top speeds within a few % (power-limited).
- **Stall**: full back stick alone only mushes her (the elevons, trailing edges up, keep the outer wing flying; the centre third stalls and the nose drops): benign, as tailless wings with washout are. With full rudder as well a wing drops (39 deg of bank); centred controls recover in about 3 s for 135 m. The test now asks for back stick with rudder.
- Dutch roll still damped (last 5 s within 19% of the peak; the fins are close to the centre of mass, so less margin than the T-tail had).
- Not modelled: the fins' 12 deg cant (flown upright), spanwise flow on the swept wing (no sweep dihedral effect), the separate lift fans and cruise fans (one thrust axis at the pivot, as before: the model's lift fans sit about 1 m behind the centre of mass, the cruise pods 8.5 m; in the game's model the fans would be throttled differentially).

**Measured against the plan** (tests `wing.test.ts`, `wingflight.test.ts`): stall clean/flaps and best-L/D speeds within 2% of 3.3 on every world listed; hover T/W 1.50, 0.85, 1.33, 18.7, 3.2, 1.64, 0.99 as 3.3; shaft efficiency Earth 35.7%, Venus 27.4%, Titan 39.2%, Uranus 40.9%; holds 10 min on Earth, Titan and Venus within 0.01 m; full back stick stalls her, a wing drops into a spin, centred controls at idle recover in about 10 s for 820 m; hover 60 m across on Earth and Titan ends within 0.3 m. Cost about 13 µs a free step on desktop (plan guessed 2-3): x100 is about 0.7 ms a frame.

**Where the plan was wrong or changed**

- Top speeds (fans forward, full power) come out lower than 3.3 says: Earth 0 km 263 m/s (plan 291), Earth 8 km 262 (282), Venus 54 km 225 (240), Titan 0 km 163 (171), Titan 40 km 151 (170), Uranus 3 bar 367 (369), Saturn 5 bar 420 (423). Power, not drag rise, sets them low down.
- Jupiter is **not** "past her limit in level flight": 2.3 g is inside the 3.8 g limit (manoeuvre margin 1.65). It is unflyable because the air is too thin for her above her 5 bar rating (stall 212 m/s with flaps at 1 bar; about 120 m/s at 5 bar). The gig needs a hull rating (`crushBar` 5, assumed) or the envelope finds flyable air at 20 bar.
- Venus: flyable from her 5 bar rating (36.7 km, 460 K) up to 61.5 km; the reference level is 36.7 km with hover T/W 2.2. An inlet air limit of 500 K (`maxAirT`, assumed) keeps her off the hot ground.
- The nacelle pivot had to come down near the centre of mass (0.4 m above it): at 1.2 m full thrust out-pitched the tail and she could not recover from a spin.
- The fuselage's cross-flow is spread along its length (6 stations): without it there is no spin damping and she tumbled.
- Generated thick-air worlds (my sample of 200): 100% flyable, 83% hover at T/W 1.3 (plan: 98% and 63% at 1.15, on a different sample).
- Not modelled yet: alpha-dot damping (tail downwash lag), ground effect, vortex-ring state (sinking into her own jet takes inflow 0), Mach effect on CLmax.

**The view round the test gig** (2026-12-13): with the view on her (`space.wings.drop` puts it there) the orbit camera takes yaw and pitch in her own ground's east-north-up axes (pitch 0 level, yaw about the local vertical; the drop puts the eye behind her, 12 deg up), keeps the eye 2 m over the ground, and the close terrain patch (`worldrelief.ts`, as under a landed Lighter) is built under her below 25 km instead of under the flown ship. Pure parts in `sim/viewground.ts` (`enuAxes`, `viewDir`, `chaseYaw`, `patchPoint`), tested in `viewground.test.ts`; `wingtest.ts where()`. Before this the camera used system axes and the patch followed only the flown ship, so the gig was seen from below against sky with only the far coarse globe at the horizon.

Second pass (2026-12-13): small craters now come from each world's data (`sim/worldground.ts craterSurvival`: 1 airless; exp(-p0 / 1,000 Pa) under an air, so Mars 0.53 and Earth, Titan and Venus 0; times 0.3 with seas), in the ground's fine craters and in the close detail's crater layer, its shadow heights and its bright halos (`render/grounddetail.ts premix`, `DetailFields.albPlain`; at 1 bit for bit as before). The dark line at the horizon was the sky table's rows below the dip: black (no air mass into the ground), and with rows 0.8 deg apart there the table blended the dark up over the ground's edge; clear air over ground now gives those rows the dip's own light (`render/airsky.ts fillSkyLut`; decks and giants unchanged). Patch rebuild on Earth (headless, warm): 90-160 ms of main-thread work in about 400 slices, mostly under 5 ms, a few 6-9 ms; at 150 m/s one every 4.3 s, spread over ~25 frames at PATCH_MS 5. First build after load up to ~30 ms in one slice (cold code).

## Stages

| Stage | What | Size | Risk |
|---|---|---|---|
| W0 | Wing data, envelope maths, "flyable here?" per world, tests | ~400 lines | Low |
| W1 | Wing and tail aerodynamics with moments; 6-DOF flight on the warp-invariant grid; headless tests | ~900 | Medium: tuning stability |
| W2 | Caloric air-breather, tilting fans, hover; thrust along any body axis | ~600 | Medium |
| W3 | Wheels on the ground, rolling take-off and landing, touchdown rules, strips at bases | ~700 | Medium: levelled strips |
| W4 | The gig as a class (placeholder model), hand flight keys, touch stick, HUD, chase camera, saves | ~1,200 | Medium-high: browser and phone passes |
| W5 | Autopilot: stability augmentation, holds, cruise at warp, fly to base or float, approaches (strip and vertical, float decks) | ~1,200 | High: guidance tuning |
| W6 | Concept renders, the real model, yards and hire, manual and key table | ~800 + renders | Medium: browser passes |
| W7 | Later: Titan orbit pod, wind records (Earth, Titan), gusts, NPC winged traffic, giants' floats, a Mars ultralight | separate | — |

W0-W3 are headless and can go to worktree agents with tests as the spec. W4-W6 each need a browser look and a second pass (agents cannot see renders).

---

## 1. What exists (the ground this plan stands on)

- **Air records** (`aero.ts`): density and temperature tables per world (Earth US76; Mars, Venus, Titan, Pluto, Triton integrated; giants; generated worlds from type and temperature), gas, γ, molar mass, sound speed, mean free path, zonal wind tables (Venus, Jupiter), clouds.
- **In-air integrator** (`airflight.ts`): RK4 on a **power-of-two time grid** (1/32 s to 8 s; steps end on whole multiples of their size), so flights match at any warp. Gravity, drag, lift, thrust, skin heating, loads, ground clearance.
- **Shapes** (`AeroShape`): blunt-body force areas. Axial force ~cos²α and normal force ~sin²α (Newtonian), blended across Mach and Knudsen number. `finArea` adds normal force only. Lift over drag is about 0.3-1. No wing aerodynamics.
- **Attitude in air** is kinematic. Either a held trim (`AirTrim`: tail, broadside, belly at α, bank) or the pilot's quaternion. Above `AIR_RULES.holdQ` an unpowered blunt hull swings tail-first. There are **no aerodynamic moments**.
- **Rotation** (`ship.ts turn`): angular velocity `w` with a flat thruster authority `rcsAngular` (rad/s²) on all axes. There is **no inertia tensor** and no Euler equations.
- **Free flight in air** is capped at x100 warp (`airWarpRate`). Unpowered passes allow x1,000-x10,000.
- **Landing and hover guidance** (`surface.ts guideDescent`, `guideHoverTo`; `entry.ts`; `surfacepilot.ts`). Thrust is assumed along the nose (tail-sitters). The side approach to float decks (`Aim.side`) exists.
- **Floats** (`aerostat.ts`): Leeway Float on Venus. Decks 340 m across, 146 m apart, 70 m openings between lines, sized from the landers by `stackFit`.
- **Bases** (`worldground.ts`): generated pads round a levelled disc. The apron's flat plane reaches 1.5 km and the levelling 12 km. Earth has Holdfast Landing and an outpost, 2,830 km apart. Titan has Marline Hard and Foreshore Staithe, 4,200 km apart.
- **Rover** (`rover.ts`): friction circle, rolling resistance by ground material, brakes. This is the model for wheels.
- **Caloric energy** (`trade.ts`): 2% of propellant drives a 10,000 km/s exhaust, so 1 kg of caloric releases about **2.5 × 10¹⁵ J**.

## 2. Physics

### 2.1 Wings as class data

Each winged class lists **lifting surfaces** (wing, horizontal tail, fin; canards later) and a **fuselage**. No world or class is special.

Per surface:

- planform area S, span b (aspect ratio A = b²/S), sweep Λ, taper λ, mean chord c̄
- position (root quarter-chord in ship axes) and orientation (its normal: up for wings and tailplanes, sideways for fins), dihedral Γ, incidence
- section lift slope (2π, CHECK per aerofoil), CLmax clean, stall angle
- control surface: chord fraction (gives effectiveness τ, about 0.5 at 30% chord), deflection limits, rate limit (40°/s)
- flaps (wing only): notches 0/10/25/40°, ΔCLmax per notch (to 2.3 total), ΔCD0, pitch-down ΔCm

Fuselage: CD0 area, volume (for the destabilising Munk moment), side area.

**Lift slope with Mach** (one formula across speed):

- Subsonic: Helmbold/DATCOM: CLα = 2πA / (2 + √(A²β²(1 + tan²Λ/β²) + 4)), with β = √(1 − M²). This is Prandtl-Glauert compressibility built in.
- Supersonic: Ackeret, CLα = 4 / √(M² − 1).
- Blend between M 0.9 and 1.2. Drag rise past the drag-divergence Mach (about 0.75 for the gig's thick straight wing; Korn's relation from thickness and sweep).
- Above Mach 3, blend to the existing Newtonian flat-plate normal force (`machBlend`), so entries keep working. The rarefied blend (`rarefied`) is unchanged.

**Stall and post-stall**, per surface at its own local angle of attack:

- Linear up to near CLmax, a rounded top, then a fall towards the flat-plate value CN = CD90 sin α (CD90 about 1.2, CHECK). Lift is CN cos α and drag is CN sin α plus CD0.
- Each surface sees its own local flow, including ω × r. So a rolling wing stalls one side first. Wing drop and spins come out of the physics, not out of a script.

**Drag**: CD = CD0 + CL² / (π A e) + wave drag. Oswald e is about 0.8 (CHECK). For the gig, K = 0.041, so L/Dmax = 1 / (2√(K·CD0)) = **16.6** with CD0 0.022.

**Downwash on the tail**: ε = 2 CL_wing / (π A), with the wing's lift lagged by the tail-arm transit time (this gives the α̇ damping).

**Ground effect** (optional, cheap): induced drag times φ = (16h/b)² / (1 + (16h/b)²) (McCormick, CHECK). Gives float in the flare.

### 2.2 Body + wing + tail, and the moments

Forces and moments are **built up from components**, not from a table of derivatives. Each surface gives a lift and drag at its own point. The moment is the sum of r × F. Static stability, pitch, roll and yaw damping, dihedral effect, weathercock stability and control power all follow from geometry:

- **Pitch**: the static margin comes from where the tail and the centre of mass sit. Target about 10% of c̄. A tail volume of about 0.7 gives a tail of about 13 m² at 10 m. Pitch damping comes from the tail's local α changing with pitch rate.
- **Yaw**: fin volume about 0.06 (fin about 11.5 m² at 9.5 m) gives Cnβ > 0 and yaw damping.
- **Roll**: damping from the wing's spanwise local α (strip theory). Dihedral of about 3° gives Clβ < 0 (spiral mode near neutral).
- **Controls**: elevator, ailerons and rudder change their surface's CL by τ·δ·CLα. Adverse yaw from aileron drag comes out naturally.
- **Centre of mass** moves with cargo and the Titan pod's hydrogen. Class data gives each load's position.

Checks (headless, W1): short-period frequency and damping, phugoid period close to π√2·V/g, Dutch roll damped, roll mode time constant. For the gig at Earth 3 km and 150 m/s, the short period is about 1.6 rad/s and the roll mode about 2.5 /s. Both are slow next to a 1/32 s step.

### 2.3 Six degrees of freedom in air

New: **an inertia tensor per class** (principal moments at gross mass, scaled with mass).

- For the gig: Ixx 3.2 × 10⁵, Iyy 3.9 × 10⁵, Izz 7.3 × 10⁵ kg·m², from typical radii of gyration (CHECK against the model).
- Euler's equations: I ω̇ = M_aero + M_thrust + M_rcs − ω × Iω.
- Thrusters and puffers become a **torque**. The existing `rcsAngular` authority is kept as `rcsAngular · I`, so other classes fly exactly as before.
- The state has 13 numbers (r, v, quaternion, ω), stepped together by RK4 in a new `wingflight.ts`, on the **same grid** (`ladder`, `gridEnd`).
- Winged mode uses a **fixed 1/32 s step** below the cruise mode (2.5), so a hand flight at x1 and x100 takes the same steps.
- The blunt-body rules stay for blunt bodies. Classes with wings skip the "swing tail-first" rule (their moments decide) and the held `AirTrim` (except in cruise mode).

### 2.4 Wind and gusts

- **Zonal winds** already reach every flight through `airflight.ts airRel` (Venus 68 m/s at the float's level). The float drifts with the wind, so relative to the air the deck stands still. A gig flying away is carried at the same rate.
- **Data to add** (W7): wind tables for Earth (jet streams by latitude, which needs u(h, lat), not only u(h)·cos lat) and Titan (Huygens Doppler Wind Experiment, CHECK). Until then, both have still air.
- **Gusts** (W7, optional): a seeded turbulence field (Dryden-like spectra), a pure function of position in the body frame and sim time. It is deterministic and warp-invariant. Strength comes from height and cloud layers. Off in cruise mode.

### 2.5 Time warp in powered level flight

Measured *(game, Node on the M-series Mac)*: a toy 13-state RK4 step with a full wing and tail evaluation costs **0.94 µs**. Air lookups cost 0.05 µs. The real step with four components, flaps and fans is estimated at 2-3 µs on desktop and 6-9 µs on a phone.

- **Full 6-DOF** (hand flying, take-off, landing, manoeuvres): warp capped at **x100**, as free flight in air already is. That is 3,200 steps per second, about 0.2 ms per frame on desktop and 0.5 ms on a phone.
- **Cruise mode**: when an autopilot hold or route is engaged **and settled** (rates small, inside the envelope), she flies as a **trimmed point mass**:
  - Each step solves the trim (α, elevator, throttle) for steady flight, and bank for the commanded turn rate.
  - She steps r and v by RK4 on grid steps of up to 2 s (smaller when turning or near terrain).
  - Warp up to x10,000 then.
  - The switch depends on **sim state, not on warp**, so a route flown at x1 and at x10,000 takes the same steps.
  - Any hand input, a gust stage, an approach or the envelope edge returns her to 6-DOF with the trim attitude and zero rates.
- This reuses today's idea: a trim is an attitude held against the flow.

## 3. Propulsion: the caloric air-breather

### 3.1 The engine

A ducted fan driven by a **caloric-heated core**. Air is compressed, heated through a sealed exchanger by the caloric core (no combustion, so **no oxygen needed**), expanded through a turbine that drives the fan, and then leaves as a hot jet.

- It works in **any air whose gas can be heated**: nitrogen (Titan), carbon dioxide (Venus, Mars), Earth air, hydrogen and helium (giants).
- It carries **no reaction mass**.

The model is generic, built from the air record:

- **Gas**: cp = γR / ((γ − 1)M), γ, molar mass, and sound speed from `Air`.
- **Core cycle**: pressure ratio 8, peak gas temperature T4 ≤ 1,600 K (the exchanger wall; CHECK), component efficiencies 0.85 and 0.90. The shaft efficiency follows from the gas and the inlet temperature:

| Air | Shaft efficiency *(game)* |
|---|---|
| Earth air, 288 K | 36% |
| Venus CO₂, 54 km | 27% (low γ, warm) |
| Titan N₂, 94 K | 39% (cold air) |
| H₂/He giants | 39-41% |

- **Heat**: up to 100 MW into the air. The rest of the heat leaves in the jet, so no radiators are needed.
- **Fans**: four 2.8 m ducts (24.6 m² in all), thrust by momentum theory: 0.85·P_shaft = T(V + vᵢ), with T = 2ρA(V + vᵢ)vᵢ. Static thrust rises as (ρA)^⅓.
- **Cap**: T ≤ 0.25 ρ A V_tip², with V_tip ≤ min(260 m/s, 0.9a). It binds in Titan's cold air and with low-density hydrogen air (CHECK the 0.25 for ducted fans).
- **Ram**: the inlet's total temperature T0(1 + (γ−1)M²/2) raises the compressor exit temperature. Each kg then takes less heat, efficiency falls, and the fans fade past about Mach 0.9. The gig is subsonic. A ram mode (caloric ramjet, Mach 1.5-5) is left for a later class.
- **Fuel**: P_heat / 2.5 × 10¹⁵ J/kg = **0.14 g of caloric an hour at 100 MW**, and a few hundredths of a gram in cruise. It is billed through the existing caloric accounts.
- **Fouling**: Titan's methane cracks on hot exchangers (soot). Folded into wear (open question 5).

### 3.2 Tilting fans, hover and the rockets

- **Nacelle tilt** runs from 0° (forward flight) to 95° (hover), at 8°/s. The four fans sit on the wing, two each side.
- **Hover attitude** comes from bleed-air puffers at the nose, tail and wingtips. Real practice in jump-jets: the reaction control valves fed from the engines. They are the class's `rcs` here.
- **Thrust along any body axis**: today guidance assumes thrust along the nose. W2 adds a per-ship `thrustAxis` (body +x for tail-sitters, tilted towards +z by the nacelle angle for the gig). The guidance's "point the thrust along this vector" then sets attitude for either. `guideHoverTo`, `guideDescent`'s terminal phase and the float side approach are reused unchanged.
- **Rockets**: the gig has none in the first build. The Titan orbit pod (W7) adds a hydrogen rocket mode on the same core, 10 km/s like the landers, about 300 kN.

### 3.3 Figures per world (the gig at 26 t, 100 MW) *(game)*

Air at each flight level:

| World, height | p bar | T K | ρ kg/m³ | a m/s | g m/s² | wind m/s |
|---|---|---|---|---|---|---|
| Earth 0 km | 1.01 | 288 | 1.225 | 340 | 9.79 | 0 |
| Earth 8 km | 0.35 | 236 | 0.521 | 308 | 9.76 | 0 |
| Venus 50 km | 1.06 | 350 | 1.58 | 289 | 8.73 | 64 |
| Venus 54 km (decks) | 0.61 | 312 | 1.02 | 273 | 8.71 | 68 |
| Titan 0 km | 1.47 | 94 | 5.24 | 198 | 1.35 | 0 |
| Titan 40 km | 0.16 | 71 | 0.74 | 173 | 1.31 | 0 |
| Mars 0 km | 0.006 | 214 | 0.015 | 231 | 3.71 | 0 |
| Uranus 3 bar | 3.0 | 108 | 0.88 | 700 | 8.63 | 0 |
| Saturn 5 bar | 5.0 | 226 | 0.55 | 1144 | 8.87 | 0 |
| Jupiter 1 bar | 1.0 | 165 | 0.16 | 943 | 22.6 | 100 |

g is net of the spin at the equator.

What the gig does there:

| World, height | Stall clean / flaps m/s | Best L/D speed | Hover T/W | Top speed |
|---|---|---|---|---|
| Earth 0 km | 44.5 / 41 | 86 (M 0.25) | 1.50 | 281 (M 0.82) |
| Earth 8 km | 68 / 63 | 132 (M 0.43) | 0.85 | 271 (M 0.88) |
| Venus 54 km | 46 / 43 | 89 (M 0.33) | 1.33 | 238 (M 0.87) |
| Titan 0 km | 8 / 7.4 | 15.5 (M 0.08) | 18.7 | 170 (M 0.86) |
| Titan 40 km | 21 / 19.6 | 41 (M 0.24) | 3.2 | 160 (M 0.92) |
| Mars 0 km | 244 / 227 | — | 0.04 | none |
| Uranus 3 bar | 49 / 46 | 96 (M 0.14) | 1.64 | 340 (M 0.49) |
| Saturn 5 bar | 63 / 59 | 123 (M 0.11) | 0.99 | 392 (M 0.34) |
| Jupiter 1 bar | 186 / 173 | 361 | 0.11 | — |

(2026-12-13: the flying-wing gig, game figures; "flaps" are leading-edge slats. The plan's straight-wing figures were 63 / 51, 96 / 78, 65 / 52, 11 / 9, 30 / 24, 344 / 278, 70 / 56, 89 / 72, 263 / 212 m/s. The ground rolls below are the plan's and will come out shorter with the lower stall speeds.)

Top speed is set by drag rise, not power. Power needed at the best L/D speed is 0.03 MW (Titan) to 2.1 MW (Earth 8 km), a small part of what the fans can take.

**Ground figures** (rolling, MTOW; take-off at full thrust with fans forward, landing on brakes μ 0.4 from 1.3 × flaps stall, no reverse thrust):

| World | Take-off roll | Landing roll |
|---|---|---|
| Earth sea level | 160 m | 560 m |
| Earth 3 km plateau | 240 m | 760 m |
| Venus 54 km (no strip there: decks are vertical only) | 220 m | 670 m |
| Titan ground | 2 m | 130 m |

**Range**: not limited by fuel (3.1). Typical trips:

- Earth: Holdfast Landing to the plateau outpost, 2,830 km at 230 m/s, 8 km up: **3.4 h**. Shaft power about 5.5 MW.
- Titan: Marline Hard to Foreshore Staithe, 4,200 km at 150 m/s, 30-40 km up: **about 8 h**.

**Generated worlds** (400 sampled thick-air worlds *(game)*): median flaps stall 43 m/s, 90th percentile 76 m/s; 98% under 90 m/s. Hover T/W over 1.15 on 63%. The other 37% are strip-only or no-go for hover, decided per world.

**Why not Mars**: to stall at 60 m/s on Mars a craft needs a wing loading of **45 N/m²**. The gig has 1,378. That is a different machine (a 3 t ultralight with 250 m² of wing). W7 can add one if wanted.

### 3.4 Flight envelope as data

`wingEnvelope(def, cls)` (W0) returns from the air record:

- flight levels where flaps stall is under 0.5a and under 90 m/s
- hover T/W at the ground or deck
- best L/D speed, top speed and ceiling (thrust equals drag)
- structural check: the local g against the wing's limit (below)

The yard, the "Go to" panel and the autopilot read it. Refusals give the number, as landings do now: "Mars: air too thin, stall 278 m/s (Mach 1.2)".

**Structure**: limit load 3.8 and −1.5 in Earth g (ultimate 1.5 times that), as a new `AeroShape` lift-axis rating. On Titan 1 local g is 0.14 Earth g, so she can pull hard. On Jupiter she is past her limit in level flight. Overstress uses the existing `loadDamage`. Wings fold at ultimate load when `AIR_RULES.wreck` is on.

## 4. Controls, HUD, camera, autopilot

### 4.1 Keys (hand control, winged class)

The same keys as hand flying everywhere else, with winged meanings where the old one makes no sense (the rover does the same):

| Key | Winged meaning |
|---|---|
| W / S | stick forward / back (elevator) |
| A / D | rudder left / right (yaw, as today) |
| Q / E | roll left / right (ailerons) |
| = / -, z, x | throttle up / down, full, cut |
| H / N | nacelles forward / up (today: thrusters forward / back) |
| I / K | trim nose down / up |
| J / L | flaps up / down a notch |
| y | gear up / down |
| t | stability augmentation and wing leveller on / off (today: attitude hold) |
| c | chase camera (as the rover's) |
| 1 / 2 | land at a strip or pad (vertical or rolling, autopilot chooses) / land here (vertical) |

- **Stick feel from digital keys**: a held key drives its surface towards full deflection at a set rate. On release it returns to centre (or to the trim).
- Shift gives fine control, as now.
- **Turn co-ordination** is on by default: rudder follows the ailerons, so Q/E alone flies clean turns.
- New `'wing'` group in `controlsdata.ts`. `manualkeys.test.ts` then forces the manual's key table to follow.

### 4.2 Touch (iPhone)

- **A virtual stick** on the left thumb area for pitch and roll, proportional. The touch flight pad's button grid stays for hover slides.
- **A throttle slider** on the right.
- Buttons for flaps, gear, trim, nacelles, SAS, chase and land, from `touchButtons` context `winged`.
- Tilt steering (device orientation) is left for later: on iOS it needs a permission prompt.

### 4.3 HUD

- Airspeed (indicated and true), Mach, angle of attack with a stall cue, vertical speed, height over the ground (radar) and over the datum, heading, g, throttle, nacelle angle, flaps, gear, trim, wind.
- A small **attitude indicator** (horizon, pitch ladder, bank scale and flight-path marker) drawn on a 2D canvas at 10-20 Hz.
- Warnings: stall, overspeed (Mach), gear speed, terrain, over-g.
- On phones a compact line set, as the existing HUD's media rule does.

### 4.4 Camera

- A **chase view** behind and above her, along her path, with lag. It turns with her bank optionally.
- The orbit camera is in ground axes when low, as when landed.
- Port view (`v`) acts as a cockpit view.

### 4.5 Autopilot (W5)

- **Stability augmentation** (pitch, roll and yaw dampers) and a wing leveller.
- **Holds**: altitude, vertical speed, heading, speed (throttle). Pitch commands track altitude. Bank-to-turn steers to heading, with bank limited to 25°.
- **Fly to**: a base, float or point.
  - A great-circle route, with a cruise level chosen from the envelope (fast, under the drag rise).
  - Terrain clearance from the ground model (`groundFor`), sampled along the route.
  - Descent planned to the approach gate.
  - Under warp it runs in cruise mode (2.5).
- **Approach and land**:
  - **Strip**: a 3° glide path with flare, touchdown in the zone, rollout on brakes.
  - **Vertical**: slow down while the nacelles tilt up, then `guideHoverTo` to the pad. On **float decks** this is the existing side approach (`Aim.side`): the gig's 26 m span fits the decks' 70 m openings with every margin (`stackFit` checks it).
- **Take-off**: rolling from a strip, or vertical (climb to 30 m, then convert).
- **Go to panel**: "Fly to" for winged classes on their world. Refusals give reasons. Landing on liquid is refused, as now.

### 4.6 Ground: wheels, strips and touchdown

- **Tricycle wheels**:
  - The rover's friction circle per axle (`rover.ts` grip and rolling resistance by ground material).
  - Nose-wheel steering, brakes.
  - A **kinematic ground-roll state** like `landed`, but moving. It avoids stiff spring-dampers that would need tiny steps.
- **Touchdown rule** (new `judgeWheels`):
  - gentle: sink ≤ 3 m/s, pitch −2° to +12° (tail strike past it), bank ≤ 5°, drift ≤ 3 m/s across the wheels
  - hard: damage to the gear and part damage (`damage.ts`)
  - crash: past twice those
  - Vertical landings use today's leg rule, with wheels as feet.
- **Off-strip**: vertical anywhere the existing landing rules allow (slope, rocks, no sea). Rolling off-strip only on flat, smooth ground (slope < 2°, ground material not rock), with rock damage odds from `rocksNear`.
- **Strips at bases**:
  - A generated strip at every base on a world where some winged class is flyable.
  - Length from class data: 1.5 × the worst class's take-off and landing roll plus air distance, about **1.2 km × 40 m** for the gig at Earth sea level.
  - Placed by a search like `padLayout`, clear of `BASE_KEEPOUT` and the pads, as its own levelled rectangle (a new `Levelled` kind with a flat plane along it), so physics ground and drawn ground match.
  - Rolling take-off allows a heavier load (32 t against 26-30 t vertical): a reason to use strips.
- **Float decks**: vertical only (Venus landing roll is 670 m; decks are 340 m).

## 5. The first winged class: the gig

**Name.** A **gig** was the light, fast boat a ship carried for errands ashore. Light, quick and for local work fits a world-bound flier. (Alternatives if wanted: yawl, felucca. "Pinnace" is the lander; "cutter" and "sloop" are NPC classes; `docs/rovers.md` keeps "launch" for vehicles.)

**Figures (proposed)**

| | |
|---|---|
| Size | 16 m long (centre body; 16.3 m with the pods), 26 m span, 5.9 m tall over the fins (gear down) |
| Wing | (2026-12-13) blended flying wing, 202 m² with the centre body, aspect ratio 3.3, 40° leading-edge sweep outboard, 4° washout, 2° dihedral, elevons, leading-edge slats (was: 70 m², aspect ratio 9.7, high straight wing, slotted flaps) |
| Tail | none: two canted tip fins with rudders, 3.8 m² each, 6.3 m behind the centre of mass (was: T-tail) |
| Mass | 20 t dry: structure 8.5, wing and tail 4, four fan units with exchangers 4, core and shielding 1.5, gear 1, cabin and systems 1 |
| Load | 6 t: crew 2, up to 6 passengers, or 5 t of cargo; 26 t gross. Vertical take-off needs hover T/W 1.3 (the Lighter's lift-off rule): 26 t from a Venus deck, 30 t at Earth sea level. Rolling from a strip: 32 t |
| Engines | four 2.5 m lift fans under louvres in the inner wing and two 1.7 m cruise fans in tilting pods (the same 24.6 m² of disc), 100 MW caloric heat; bleed-air puffers for hover |
| Inertia | Ixx 3.8e5, Iyy 4.4e5, Izz 8.0e5 kg·m² at 26 t |
| Structure | +3.8 / −1.5 Earth g limit |
| Air rating | thick (no shield; subsonic) |
| Price | 60,000 cr; hire 200 cr a day (pinnace 45,000, Lighter 120,000) |
| Sold at | yards of bases and floats on worlds where `wingEnvelope` says she flies: Holdfast Landing, Marline Hard, Foreshore Staithe, Leeway Float, and generated bases with yards |

- **Look** (2026-12-13, `art/concepts/gig-sheet.png`): a blended flying wing, white thermal paint with bare grey composite on the walkway spine, leading edges and elevons, a wrap-round cockpit band at the nose, a belly cargo ramp, louvred lift fans in the inner wing, two cruise-fan pods on the aft body, canted tip fins, tricycle gear, functional markings only. (Was: a straight-wing, T-tail design.)
- **Streamlined**: she flies in air, so shape follows physics.

**How she ferries.** She stays on her world.

- **Earth**: between the two bases, carrying people and goods that came down by Lighter.
- **Titan**: between Marline Hard and Foreshore Staithe (methane by the shore is cheap) and anywhere off-base (survey, mining sites).
- **Venus**: from Leeway Float out and back (sightseeing and survey). Only one float exists today, so Venus gig work grows when more floats are added.
- She shares markets and fleet switching with everything else (`6`).

**Cradles.** She does **not** ride a barque or Packet cradle in the first build: she cannot reach orbit. With the Titan orbit pod (W7) she could take a barque's lighter slot at Titan. That needs a new slot shape for a 26 m span (open question 1).

**Concept-render prompts** (`tools/concept.mjs`, house style)

1. `gig-concept-a`: "Photographic concept render of a small working aircraft parked on a gravel strip under a dim orange hazy sky, low sun. High straight wing of 26 metres span, deep boxy fuselage with a rear loading ramp open, T-tail, four ducted fans in tilting nacelles on the wing, two each side, turned upright for vertical take-off. Tricycle landing gear with large low-pressure tyres. White thermal paint, bare brushed aluminium panels, small functional markings and stencilled service labels only, access panels, sensor blisters. Realistic plausible engineering hardware, photographed, no logos, no decorative stripes."
2. `gig-concept-b`: "Photographic concept render of the same kind of aircraft in level flight above a cloud deck, nacelles turned forward, three-quarter view from below and behind, pale yellow sky over a sea of sulphuric-acid cloud, a giant tethered balloon station small in the distance. White thermal paint, bare aluminium, heat shimmer behind the fan ducts, functional markings only. Realistic plausible engineering hardware, no logos."
3. `gig-concept-c`: "Technical side and top views of a small vertical-take-off utility aircraft on a plain grey background: straight high wing, four tilting ducted fans, T-tail, tricycle gear, cabin windows for eight people, rear ramp, reaction control valves at nose, tail and wingtips marked. Engineering drawing style with light shading, no text other than small dimension lines."

## 6. Integration

- **Code layout (new)**:
  - `sim/wing.ts`: surfaces, coefficients, component build-up, envelope.
  - `sim/wingflight.ts`: 6-DOF RK4, trim solver, cruise mode.
  - `sim/airbreather.ts`: cycle, fans, tilt, caps.
  - `sim/groundroll.ts`: wheels, touchdown.
  - `sim/wingpilot.ts`: SAS, holds, routes, approaches.
  - `render/ships/gig.ts`; `ui/winghud.ts`.
  - `ship.ts airAdvance` hands winged classes to `wingflight` while they are not in entry.
- **Entry then wings** (Titan pod only, W7): she enters belly-first under the existing entry trim and guidance. Measured *(game)*: peak heating **3.7 kW/m²** and 0.3 g from a Titan parking orbit, so bare hull is fine and no shield is needed. Once subsonic (Mach < 0.8, about 40 km up) control passes to wings.
- **Spaceplanes elsewhere: not now.** Earth or Venus orbit from the air needs 9-9.5 km/s. Air-breathing to Mach 0.85 saves almost nothing. On 10 km/s hydrogen that is a mass ratio of about 2.5: some 65 t of hydrogen (900 m³) for a 26 t craft, a Lighter-sized vehicle with wings.
- **Titan orbit pod**: the climb from 40 km at 170 m/s to the 1,230 km parking orbit (Titan's air top is 1,119 km plus the safe margin) is about **2.2 km/s** with losses *(game)*. That is 5-6.5 t of hydrogen in a 90 m³ belly pod, refilled at Titan's bases.
- **Air safety**:
  - The orbit rules (`airsafe.ts`) are untouched.
  - New in-air rules: terrain clearance for routes; minimum heights over bases and floats (keep-outs as `aerostat.ts` has them: envelopes, lines, plume of the fans' hot jet).
  - Envelope protection in SAS (alpha limit, g limit; off when SAS is off).
- **Saves** (version 11): per ship
  - control surface positions, flaps, trim, nacelle angle, gear
  - ω (already saved as `w`)
  - the ground-roll state (on a strip)
  - autopilot mode and targets
  - strips need no save (generated)
- **NPC traffic** (W7): winged NPCs between bases on the same world, as voyage records (`traffic.ts`), drawn when near.
- **Manual and keys**: a "Winged flight" page in `public/manual/` with screenshots; the key table through `controlsdata.ts` (`manualkeys.test.ts` checks it); tips in `ui/tips.ts`.

### Tests (headless)

| Test | Pass if |
|---|---|
| Stall | Slow, level, a gentle α ramp: speed at the break is within 2% of √(2W / ρ S CLmax), clean and each flap notch |
| Glide | Engines idle, trimmed at best L/D speed: measured L/D within 3% of 16.6; sink rate as predicted |
| Trimmed level flight | SAS and holds hands-off for 10 min: height within 5 m, speed within 1 m/s, heading within 0.5° |
| Modes | Short-period and phugoid periods and damping inside set bands; Dutch roll damped; spiral slow |
| Stall and spin | Full-back stick, rudder: a wing drops; centred controls recover within set height |
| Take-off and landing | Rolling distances within 10% of 3.3's figures on Earth, Venus and Titan; touchdown rule outcomes at set sink rates |
| Hover | Hover T/W per world matches 3.3; vertical landing on a pad and on each Leeway Float deck, keep-outs never crossed |
| Warp-invariance | The same hand-input script at x1 and x100 ends within 1 cm; a 1,000 km route at x1, x1,000 and x10,000 (cruise mode) ends within 1 m |
| Generic worlds | `wingEnvelope` on 400 generated worlds is never NaN; refusals give numbers; no world id appears in the code |
| Saves | Save mid-flight, load, fly on: the same path as without the save |

## 7. Performance and phones

- **CPU**: 6-DOF at x100 is about 0.2 ms a frame on desktop and 0.5 ms on a phone. Cruise mode at x10,000 is under 0.1 ms. The HUD's canvas and DOM updates are kept to 10-20 Hz.
- **Terrain streaming is the real risk.** The close ground patch is rebuilt every ~640 m of travel (`worldrelief.ts`). At 200 m/s low down that is every 3 s, and at warp much faster. The plan:
  - Show the patch only below about 3 km over the ground (phones: 1 km).
  - Above that, the globe and the ground cover only.
  - Low and fast, warp is held to x4 so the patch job keeps up.
  - Measure in the browser in W4 before tuning.
- **GPU**: one small model (pooled like NPC models). The re-entry glow is not needed subsonic. The sky is the existing `airsky.ts` LUT.
- **Phones**: touch stick, compact HUD, the surface tier `phone` and the 450 MB memory budget (`membudget.ts`). The gig adds no large textures.

## 8. Open questions (only those that change the build)

**Answered by the owner, 2026-12-13: all five recommendations agreed.**

1. World-bound gig first; the Titan orbit pod later (W7).
2. Tilting fans for vertical take-off, plus strips.
3. Keep the current keys (A/D yaw, Q/E roll), with turn co-ordination on.
4. Strips at every base on a flyable world.
5. A service charge of about 40 cr per flight hour, hours since service kept in the save.

The questions as they were put:

1. **World-bound gig first, or a spaceplane?** Recommend **world-bound** (W0-W6), with a Titan orbit pod as W7. Earth and Venus spaceplanes would be Lighter-sized vehicles with wings (section 6).
2. **Vertical take-off (tilting fans) or strips only?** Recommend **tilting fans**. Floats and "land anywhere" need them. Strips still pay through heavier loads.
3. **Keys: keep A/D for yaw and Q/E for roll (as hand flying today), or swap to A/D roll in winged mode?** Recommend **keep**, with turn co-ordination on, so Q/E alone turns her cleanly and the hand-flying keys mean one thing everywhere.
4. **Strips at every base on a flyable world** (generated from class data), or only at named bases? Recommend **every base**: it is generic and cheap (a levelled rectangle and markings).
5. **Running cost**, since caloric is nearly free in the air: a per-flight-hour service charge at yards (core and exchanger wear, Titan soot)? Recommend **yes, about 40 cr an hour**, kept in the save as hours since service. Otherwise flying costs nothing at all.
