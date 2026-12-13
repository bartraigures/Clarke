# Surface rovers

Owner, 2026-12-12: "Rovers and satellites" (for the future); 2026-12-13: "Surface rovers next".
Concept: `art/concepts/rover-concept.png` (six mesh wheels on independent arms, pressurised cab,
rear suitport hatch, radiator, mast antenna, manipulator arm).

This is the plan, and what stage 1 built. Everything is generic: a rover drives on whatever ground a
world has (`groundFor` in main.ts: the Moon's height map, generated relief elsewhere), with that
world's gravity, ground material, air and sunlight. No world is a special case.

## 1. Physics

All in `src/sim/rover.ts` (pure, tested in `rover.test.ts`). Figures below are for the stage 1
rover (7.4 t with crew, 90 kW, mesh wheels; section 3).

### Traction from gravity and regolith
- Normal force N = m g cos(slope), g = GM / r^2 of the world she is on.
- The tyres' grip is a **friction circle** of radius mu N, shared between driving or braking along
  her and the side force that turns her and holds her on a side slope. Ask for more and she slides:
  the steering saturates (she understeers wide) and the drive force is cut in proportion.
- mu and rolling resistance by ground material (`GRIP`, from `worldground.ts` `Material`):
  regolith 0.6 / 0.10 (the Apollo rovers' wheels saw about this), rock 0.8 / 0.04, soil 0.65 / 0.08,
  snow 0.35 / 0.15, cold ice 0.3 / 0.03, lava crust 0.8 / 0.05; open water: not drivable.
- On the Moon her **grip, not her motors**, limits her pull: 0.6 x 7.4 t x 1.62 m/s^2 = 7.2 kN of
  her 18 kN; she accelerates at about 0.8 m/s^2. On Mars and near 1 g, the motors limit her.

### Top speed from power and slope
- Motor force: stall force (18 kN), then power over speed (90 kW / v), then nothing past the wheels'
  top speed (11 m/s, 40 km/h). Cruising speed for the autopilot 8 m/s.
- Gravity along the slope slows her uphill and runs her away downhill.
- Steepest climb: grip less rolling resistance, atan(mu - crr): **26.6 deg** on lunar regolith; her
  motors would manage 35 deg on Mars but grip still holds her to 26.6; at 1 g her motors limit her to
  about 9 deg (she is built for low gravity: see the open questions).
- Brakes hold her up to atan(mu) (31 deg on regolith); steeper, she slides with them locked.

### Tip-over and slide limits
- Static tip on a side slope: atan(track / 2 / cg height) = **53 deg**: she always slides (31 deg)
  long before she tips on smooth ground, as a well-designed rover should.
- Tripped rollover: sliding sideways into an obstacle faster than
  v_trip = sqrt(2 g (sqrt(h^2 + (T/2)^2) - h)), the speed whose energy lifts her centre of mass over
  her wheels: **1.8 m/s on the Moon**, 2.7 on Mars, 4.4 at 1 g. Low gravity makes rollovers easy.
  On her side she cannot drive (stage 1: `space.rover.right()` only, for testing).

### Braking distance in low g
v^2 / (2 mu g): from 8 m/s, **33 m on the Moon**, 14 m on Mars, 5.4 m at 1 g. The HUD shows the
stopping distance from her speed now. The autopilot drives at speeds she can stop from with half her
grip, and turns at half her grip.

### Bumps and hops at low g
- She follows the ground while it pushes up on her. Where the ground's vertical speed under her falls
  faster than gravity can follow (a crest of radius R taken faster than sqrt(g R): **5.7 m/s for a
  20 m crest on the Moon**, 14 m/s at 1 g), she leaves it and flies ballistically.
- Landing: the suspension takes 3 m/s; harder hurts (wrecked at 9 m/s).
- Airborne, no traction, no steering.

### Rocks
The same rocks the ground draws (`rockfield.ts rocksNear`), cached within 60 m of her.
- Standing taller than she can climb (0.7 m, about a wheel radius): a collision. She stops against
  it; damage grows from 0.8 m/s to wrecked at 7 m/s.
- Smaller (0.3 m up): a jolt that costs some speed and, fast in low gravity, a hop: the wheel rides
  up the rock's face by what the 0.35 m suspension travel does not soak up.
- Sliding sideways into one faster than the trip speed: she rolls over.
- The autopilot steers round rocks too big to climb in its path (30 m ahead).

### Dust
Not modelled in stage 1. Plan: a rooster tail of regolith from each wheel, ballistic (no air: it
falls in clean parabolas, far in low g), drawn as particles; dust on the panels cutting their
output over time (cleaned at a base).

### Night and power
- Store: 500 kWh (batteries 120 kWh, fuel cells with 380 kWh of hydrogen and oxygen).
- Draw: the motors' power over 82% efficiency; life support and heaters 2.5 kW crewed, 0.4 kW asleep.
- Solar: 9 m^2 of roof panels at 30%: 3.7 kW in full sun at 1 AU, overhead, times the sine of the
  sun's height, falling as 1/d^2 (1.6 kW at Mars, 0.14 kW at Jupiter). No shadows yet (terrain
  horizon: `terrainshadow.ts` could give it).
- Range on the level at 8 m/s on the Moon, no sun: about **1,000 km**. Parked crewed through the
  lunar night (14.8 days): she lasts about 8 days. Asleep: 52 days.
- Stowed, she is charged from the ship.

### Air
Drag 0.5 rho CdA v^2 with CdA 12 m^2, from the world's air model (`aero.ts`): Mars 8 N at 8 m/s
(nothing), Titan about 2 kN (as much as a 12 deg slope there: real). Venus's surface (460 C,
90 bar) and Earth are not her worlds (see the open questions). Wind: none.

### Warp
Fixed steps of 1/50 s on the sim clock's grid (t = k/50), so the result is the same at any warp and
however frames cut time up (tested: a drive-to over bumpy ground with a rock, cut five ways). At rest
time skips ahead in one step. While any rover moves, warp is held to x100.

## 2. Getting a rover to a world

- **Bought at a yard** (stage 1): docked at a station with a yard, or landed on a base's pad whose base
  has one (`gearSoldAt`). She goes into the flown ship's hold: 7.4 t with her crew and kit, which
  counts like cargo in the ship's mass (`Fleet.extraLoad`). 18,000 cr; a yard buys her back at 70%,
  less her damage.
- **Carried in a hold**: any ship that lands (not the barque, privateer or lugger) with room in her
  hold: a Pinnace (20 t: two rovers), a Lighter (20 t), the Packet (300 t), even a Hoy (10 t).
- **Deployed** from a landed ship: set down 12 m beyond her feet on her east side, facing away.
- **Stowed** again: driven within 25 m of a landed ship of the fleet's feet, stopped.
- Later: carried slung under a pinnace or on a barque's cradle as cargo; bought at surface bases
  without a yard (hire); a rover left at a base garage.

## 3. The stage 1 rover

`ROVER_CLASSES.rover` (data like `shipclass.ts`):

| | |
|---|---|
| Size | 8.6 m long, 4.4 m wide, 3.6 m to the cab roof (mast 5.9 m) |
| Wheels | six mesh wheels, 1.5 m across, on independent arms; wheelbase 6.2 m, track 3.9 m, 0.75 m clearance, 0.35 m travel; front and rear pairs steer (30 deg) |
| Mass | 6.8 t dry; crew two with suits and stores 0.6 t; payload 1.5 t (not used yet) |
| Drive | six 15 kW hub motors, 90 kW, 18 kN at stall; 11 m/s top, 8 m/s cruise; brakes 30 kN |
| Power | 500 kWh store; 2.5 kW crewed, 0.4 kW asleep; 9 m^2 solar at 30% |
| Price | 18,000 cr |

**Name.** The class is called plainly **Rover**. The naval words for a ship's small boats (launch,
jolly boat, gig) are boats, not vehicles, and "pinnace" is already taken by the lander; a land vehicle
dressed as a boat would confuse. Suggested if a naval flavour is wanted: see the open questions.

## 4. Gameplay

### Built in stage 1
- Fleet panel (`6`): a **Rovers** list (drive off, drive, leave, stow, view, sell) and **Rovers for
  sale** at a yard.
- `0`: landed with a rover aboard, drive her off and take her wheel; with one out on this world, take
  her wheel; driving, drive aboard (within 25 m of a landed ship's feet, stopped) or leave her parked.
- Driving: `W` ahead, `S` back (against her motion: brakes), `A` `D` steer, `X` brakes, Shift gently;
  `G` drives her back to the ship by herself (again to stop); `C` chase camera. Touch: a pad (left,
  ahead, right, brake, back, gently) and Leave rover / Drive home / Behind buttons.
- The camera follows behind her in the ground's axes; the ground patch and rocks follow her.
- HUD: speed, heading, sliding / off the ground, slope (and what her brakes hold), ground material,
  g, stopping distance, power, condition, distance driven, range and bearing to the ship, the **ore
  grade under her** (mining's 2 km cells: `gradeAt`), autopilot status.
- Saved (version 9: aboard or out, state, drive-to order).
- `window.space.rover`: `figures(body)`, `list()`, `buy(cls)`, `give()` (free, testing),
  `deploy(i)`, `drive(throttle, steer, brake, i?)` (held until changed; all zero: back to the keys),
  `state(i)`, `goto(lat, lon)` / `goto('home')`, `stow(i)`, `leave()`, `sell(i)`, `right(i)`,
  `chase(on)`, `moving()`.

### Planned
- **Prospecting** (stage 2): drive out to a better grade, then "land the ship here" at the rover's
  place (the landing autopilot's aim = her lat/lon); sample specimens with the arm (a few kg each,
  assayed at a refinery for the site's true grade and a small sale value); a map of sampled grades.
- **Heritage sites**: Tranquility Base: the landing autopilot keeps 2 km off; for rovers, a walk-in
  boundary (suggest 75 m round the hardware, after NASA's 2011 recommendations for visiting
  vehicles; check the figure) that the rover autopilot refuses to enter and the HUD warns of; tracks
  never cross the boot prints.
- **Cargo between a pad and a remote landing** (stage 3): her 1.5 t payload as cargo lots; a trailer
  (towing: drawbar pull from her grip, the trailer's rolling resistance and mass in her braking);
  pallets set down and picked up with the arm. Hold space enforced in the market while a rover is
  aboard.
- **Towing** a stranded rover or a small lander's cargo pod; righting a rover on her side with another
  rover's arm or winch.
- **Night and power** (stage 4): terrain shadows on her panels; recharge by cable at a base or
  beside a landed ship; fuel-cell reactants bought (water split at a base); surviving the lunar night
  at a base or with the ship's power.
- **Crew**: consumables (a week's stores), EVA by suit through the suitport to pick up samples.
- **Tracks** in the ground (persistent decals on the patch, like the Apollo tracks), **dust** plumes.
- **More classes** (stage 5): an unpressurised light rover (half a tonne, two suits, like the Apollo
  one) for short trips from a base; a heavy hauler for 1 g worlds and big loads; tracked or wide-tyre
  variants for snow and soft dust; Titan variant (insulation for 94 K, drag, methane lakes refused).
- **Satellites** (the other half of the owner's idea) are a separate plan.

## 5. Stages

1. **Built (2026-12-13)**: the rover class, physics, buying, carrying, deploy and stow, hand driving
   with keys and touch, drive-to autopilot (to a point or home), chase camera, model with steering,
   turning and sprung wheels, fleet panel, HUD with ore grade, save version 9, manual.
2. Prospecting: samples, assays, "land here" from the rover, heritage keep-outs for rovers.
3. Cargo and towing; hold space enforced while a rover is aboard.
4. Night and power: shadows, cable charging, reactants, crew consumables and EVA.
5. More rover classes; air worlds (Titan) properly; dust and tracks.

## 6. Left for later (stage 1 gaps)

- Hold space: a rover's tonnes count in the ship's mass and are checked when she is bought or
  stowed, but the market does not yet stop the player filling the hold to the brim afterwards.
- A rover in the hold of a ship that is sold or scrapped goes with her (a message says so).
- She does not collide with ships, bases or Tranquility Base's hardware (only with the ground and rocks).
- No dust, no tracks, no shadows cast by the rover (the ship's shadow map is fitted to the flown ship).
- Pitch and roll come from the ground over her wheelbase and track (not a full multi-body
  suspension); the wheels drawn on their arms follow the ground under each one within the travel.
- On her side she can only be righted with `space.rover.right()`.
- Air worlds: drag only. Earth and Venus: nothing stops a rover being driven off a lighter there, but
  her figures are for low gravity (at 1 g she climbs only 9 deg).
- A rover far from the eye's world is not stepped until the player comes back; a moving one then
  catches up at most 90 s of driving and skips the rest.
- Not seen in a browser yet (written without one): the model's look, the chase camera, the patch and
  rocks following her, the touch pad.

## 7. Open questions for the owner (with suggested answers)

1. **Name.** Suggest plain **Rover** for the vehicle, keeping the naval names for things that
   float or fly: the ship's-boat words (launch, jolly boat, gig) read as boats, and "pinnace" is the
   lander already. If a naval flavour is wanted anyway, **launch** is the least strange.
2. **Buy where?** Stage 1 sells them at any yard (docked, or a base with one). Suggest also hiring
   them at surface bases by the day, like landers.
3. **1 g worlds?** Her motors are sized for the Moon and Mars. Suggest a separate heavy rover class
   for Earth-sized worlds rather than one rover for all.
4. **Rollovers:** sliding sideways into a rock at 2 m/s on the Moon tips her. Suggest keeping it
   (it is real and makes low-g driving careful), with righting by winch from the ship or another rover
   in stage 3.
5. **Crew:** two aboard, abstract. Suggest the crew comes from the ship's crew count (a Pinnace has
   two: she would be empty while they drive) once crew matter (privateer stage P4).
6. **Heritage sites:** suggest a 75 m boundary for rovers at Tranquility Base, autopilot refusing,
   hand driving allowed but costing reputation once law exists (P4).
7. **Time warp:** held to x100 while a rover moves (50 steps a second). Suggest keeping; long drives
   use the autopilot at x100 (8 m/s: a 10 km trip in 13 s of real time).
