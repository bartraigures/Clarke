// The real Sol system on Kepler rails, one ship under patched conics, and a
// manoeuvre planner. Rendering is camera-relative, so float32 GPU maths never
// sees a large coordinate.
import { reachOf } from './sim/carrier';
import * as THREE from 'three/webgpu';
import { apoapsis, elementsFromState, hyperbolaSpan, periapsis, periapsisTime, period, samplePath, stateAt, vec3, type Vec3 } from './sim/kepler';
import { AU, J2000_UNIX, SOL, SOL_FLOATS, type BodyDef, type BodyKind } from './sim/sol';
import { deckBody, deckGround, deckOf, eyeFloor, deckRefusal, deckToBodyLon, floatLatLon, floatsIn, levelOfSite, sizeOf, type Float } from './sim/aerostat';
import { buildAerostat, setAerostatNight, type AerostatLamp } from './render/aerostat';
import { DECK_SHEETS } from './render/clouddecks';
import { cometData, nextPerihelion } from './sim/comets';
import { System, type Body } from './sim/system';
import { NOSE_TIP, Ship, airWarpRate, findEvent, nodeMagnitude, predict, predictFrom, type ManeuverNode, type Patch } from './sim/ship';
import { AIR_RULES, FACES, HEAT_SHIELDS, MATERIALS, SKIN_COLD, airOf, coolSkin, density, isAirWreck, pressure as airPressure, shieldById, temperature as airTemperature, steadyLimit, type AirTrim, type Face } from './sim/aero';
import { entryState } from './sim/airflight';
import { berthBehind, parkingRadius, planLeg, standoffFor, type PlanMode } from './sim/autopilot';
import { RAMA_FLOOR, RAMA_HALF, RAMA_HULL, RAMA_ID, RAMA_OMEGA, RAMA_REACH, RAMA_TOP, fromBody, inShipAxes, isVisitor, makeRama, ramaDef, spinVector, toBody, visitorBasis, visitorClearance } from './sim/rama';
import { FIRST_BAND_MID, buildRama, buildRamaInterior, spinRama } from './render/rama';
import { buildPacket, SCALE as PACKET_SCALE } from './render/ships/packet';
import { buildRcs } from './render/ships/rcs';
import { modelNozzles } from './render/ships/nozzles';
import { radiatorHeat } from './render/hullkit';
import { createFx } from './render/fx';
import { LIGHT_UNIT, SKY_GAIN, THICK_AIR, clearDownFlux, createAirSky, limbOf, setThickAir, skyLightOnGround, skyOf, skyTransmission } from './render/airsky';
import { globeHaze, hazedGround, hazeFigures, seaSkyNode, setHaze } from './render/groundcover';
import { LAMBERT, PHOTOMETRY, bondAlbedo, planetshine } from './render/lightmath';
import { REGOLITH, photometryUniforms, regolithLighting } from './render/regolith';
import { TONE, globeTone, tonedColour, type GlobeTone } from './render/groundtone';
import { groundCover } from './sim/groundcover';
import { materialColor, materialOpacity, materialReference, normalWorld, texture, uniform, vec4 } from 'three/tsl';
import { TiledMap, slotsFor, type TexLoader, type TileRenderer } from './render/planettiles';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import type { TileInfo } from './render/tilemath';
import { attachExhaust, carrierDrive } from './render/plume';
import { createReentry, type ReentryInput } from './render/reentry';
import { nextPass, planOverfly, type OverflySite } from './sim/overfly'; // lining an orbit up over a place
import { createPlanPanel, shipDestinations, type ArrivalChoice, type Destination, type LowestChoice } from './ui/plan';
import { lowestOrbit, lowestOrbitKm, ringCrossing } from './sim/loworbit';
import { createSky } from './render/sky';
import { createSkyVeil } from './render/skyveil';
import { buildStation, spinStation } from './render/station';
import { createDockingDisplay, type PortLabel } from './ui/docking';
import { SHIP_PORT, approach, contact, portOf, stationPorts, undock, type Approach, type Port } from './sim/docking';
import { qFromAxes, qslerp } from './sim/quat';
import { DockPilot, canDock } from './sim/dockpilot';
import { CradlePilot, cradleApproachView } from './sim/cradlepilot';
import { hostShape } from './sim/cradles';
import { ringAngle } from './sim/barque';
import { SHIP_STANDOFF, isShipBody, shipBody, shipGoal, shipIdOf, shipsToMeet, type ShipGoal } from './sim/rendezvous';
import { HabPilot } from './sim/habpilot';
import { ENTER, EYE_IN, HAB_WARP, axial, habReadout, hoverState, within } from './sim/spinhab';
import { HULL, SCRAPE, collide, damageFromEnergy, stationClearance } from './sim/collision';
import { buildRock, isRock } from './render/rocks';
import { rockMake } from './sim/rockshape';
import { buildRingDisc, loadRings, ringedGlobeMaterial } from './render/rings';
import { regionAt, ringViewDirection, sunElevation, tauAt, type RingView } from './sim/rings';
import { RingPilot, hasRings, planRingOrbit, ringPresets, ringState, type RingPlan } from './sim/ringorbit'; // Go to a ringed planet: the ring orbit
import { RingNear, discFade } from './render/ringfield'; // the rings close up: pieces, sprites, haze (docs/rings.md R2)
import { RingField, pieceId, ringBasis, type RingQuality } from './sim/ringfield';
import { MOUTH_WIDTH, PLANT_RATE, conditions as harvestConditions, harvestFor, harvestRefusal, newHarvest, restoreHarvest, snapshotHarvest, type HarvestConditions } from './sim/harvest';
import { CAPTURE_MIN, RingRecord, pieceBodyDef, pieceById, pieceMass } from './sim/ringpieces'; // ring pieces taken or knocked out (docs/rings.md R3)
import { RING_SAFE, RingHitter, hullFor, speedInLayer } from './sim/ringhit'; // the ship among the ring pieces
import { PLAN_LOSS, registerRings, ringDip, ringLossText, type RingDip } from './sim/ringsafe'; // the autopilot and the warp keep out of the rings
import { disposeSurface, paintSurface, surfaceFor, surfaceTextures, type SurfaceImages, type SurfaceSpec, type SurfaceTextures } from './render/planettex';
import { createStarUi } from './ui/stars';
import { createStarMap } from './render/starmap';
import { qmul, qrotate, type Quat } from './sim/quat';
import { isCarrier } from './sim/carrier';
import { C, G0 } from './sim/voyage';
import { Starship, type Goal } from './sim/starflight';
import { applyCore, defaultSections, placesOf, registerSaveSection, resolveSnapshot, SaveError, SaveStore, takeSnapshot, memoryStore, type BerthSnap, type CrossSnap, type Slot, type Snapshot, type VisitorSnap } from './save';
import { createSaveUi } from './ui/saves';
import { idbBackend, kvBackend, NamedSaves } from './savefile';
import { buildStarSystem, estimateStar, parkingOrbit } from './sim/starsystem';
import type { Elements } from './sim/kepler';
import { bodyAxes, eulerOf } from './sim/orient';
import { LIGHT_YEAR, PARSEC, starLabel, starTemperature, temperatureColour, type Star } from './sim/stars';
import { loadCatalogue } from './sim/stars';
import { fmtDist, fmtDuration, fmtSpeed } from './ui/format';
import { climbCheck, collapseHeight, giantReadout, heightOfBar, stillAir } from './sim/giant';
import { GOODS, REACTION_MAX, addSites, bulkWaterSale, signOnFee, dvSpentAt, sell as tradeSell, type GoodId, buyPartRepair, carrierPassage, cargoMass, createEconomy, goodById, partRepairQuote, restore as restoreEconomy, sitesFromDefs, snapshot as snapshotEconomy, type StationSite } from './sim/trade';
import { ARMS, armById, armsOf, armsSoldAt, armsState, cleanArms, fitArm, hardpointsOf, removeArm } from './sim/arms';
import { SUBSYSTEMS, SUB_NAMES, WEIGHTS, autoDockRefusal, dockRefusal, driveFactor, hullOf, isSubId, partLines, sensorFactor, soundParts, spillCargo, type Conditions, type PartLayout } from './sim/damage';
import { HEAT_SHOWN, WEAPON_LIMIT, fullRejection, heatAllows, perSquareMetre, timeToFull } from './sim/heat';
import { setArms } from './render/ships/raiderkit';
import { buildPacketArms } from './render/ships/packetarms';
import { MINING_GEAR, gradeAt, rockOf, bestRefinery, gearById, gearSoldAt, holdStore, mineTo, newMining, restoreMining, shipLoad, siteAt, snapshotMining, startMining, stopMining, fittedMass } from './sim/mining';
import { createMiningPanel } from './ui/mining';
import { buildMiningRig, setRigDeploy } from './render/ships/miningrig';
import {
  GRAPPLE, GRAPPLE_BUILT_IN, GRAPPLE_RIG, clampRefusal, equatorPoint, grappleDockRefusal, grappleById, isPushDirName, movedRocks, polePoint, pushPhase, pushWindow, rockMass,
  G as GRAV, type PushDirName,
} from './sim/grapple';
import {
  Captures, HAUL_ROCK_NAME, cappedStores, deliveryRefusal, dugKg, haulBuyer, haulBuyers, haulValue, isGone, massNow, newLedger, oreLeftT, recordTaken, wholeSaleRefusal,
  restoreLedger, rockGrade, rockSite, snapshotLedger, type Haul, type HaulRock,
} from './sim/capture';
import { buildGrapple, setGrappleDeploy } from './render/ships/grapple';
import { PAIR_MODES, PairPilot, planPair, type PairMode, type PairOptions, type PairPlan } from './sim/pairpilot';
import { BoulderCatalogue, berthGap, oreValue, planHop, spinRefusal } from './sim/boulderfield';
import { Fleet, cradleOrigin, type FleetShip } from './sim/fleet';
import { Motorpool, STOW_REACH, footOf, type RoverUnit } from './sim/rovers'; // rovers (docs/rovers.md)
import {
  GRIP, ROVER_CLASSES, advanceRover, brakingDistance, climbLimit, crestSpeed, driveTo, energyShare, isRoverClass, levelRange, roverMass, speedOf, tipSlope, tripSpeed,
  type RoverClassId, type RoverEnv, type RoverInput, type RoverState,
} from './sim/rover';
import { buildRover, poseRover, roverModelClass, roverWheels, setRoverDetail } from './render/ships/rover';
import { SHIP_CLASSES, classFigures, isClassId, type ClassId } from './sim/shipclass';
import { isMerchantId } from './sim/merchants';
import { buildCradle, buildShipModel } from './render/ships/fleetmodels';
import { clampPoseOf, poseHoyClamp } from './render/ships/tug';
import { HOY_LEGS, armClearance, gapOf, padGaps, solveClamp, type ClampSolve, type RockSurface } from './sim/clamplegs';
import { setMouth, setWhalerRadiators } from './render/ships/whaler';
import { torchKeepOut } from './sim/tender';
import { GiantPilot, lowPortRadius, type GiantPilotSnap } from './sim/giantpilot';
import { FLAP_MAX, setEngineCovers, setFlap, setLighterLegs } from './render/ships/airlander';
import { createFleetPanel, type FleetRow, type RoverRow, type RoverShop, type YardView } from './ui/fleet';
import { createTradeUi } from './ui/trade';
import { fmtCr, purseLine, travelGuess } from './ui/tradeview';
// Surface landing (see the "surface" groups below).
import {
  RELIEF_SEGMENTS, type Landed, bodyFrame, enu, levelledFor, noseOf, offsetLatLon, padAt, padLatLon, pointFrame, rangeBearing, siteFrame,
  UPRIGHT, smoothGround, surfaceReadout, toFixedAxes,
  type Ground, type HeightMap, type Pad, type SurfaceReadout, type SurfaceSite,
  inertialToFixed, latLon, baseAt,
} from './sim/surface';
import { PAD_USE, PARKED, SurfacePilot, autopilotRefusal, choosePad, landHereTarget, noFreePad, padFor, parkedAt, type SurfaceTarget } from './sim/surfacepilot';
import { aimBaseSolar, buildBase, groundColour, setBaseNight } from './render/base';
// Landing on every airless body: generated ground and bases (sim/landings.ts, sim/worldground.ts, render/worldrelief.ts).
import { HEIGHT_MAP_BODIES, descentFor, generatedGround, groundAdjust, heightMapGround, knownSites, landingRule, registerSites, siteById, sitesOn, surfaceInfo, usesHeightMap } from './sim/landings';
import { attachUnitMap, attachedUnitMap, paintedTypeOf, reliefRadius, worldOf, seaAt, seaColour, siteMarket, systemSites, SITE_MOVES, type GeneratedSite, type Material } from './sim/worldground';
import { LIQUIDS, UNIT_MAP_BODIES, liquidFor, normalReflectance, unitAt, unitMapOf, type UnitMap } from './sim/liquid';
import { PATCH, globeJob, globeMask, patchCentre, patchJob, reliefSphere, type TerrainPatch } from './render/worldrelief';
import { releaseGeometryAfterUpload, releaseTextureAfterUpload, released } from './render/release';
import { MemBudget, budgetBytes, geometryBytes, memOverride, objectBytes, pixelsSoon, poolCaps, sphereBytes, textureBytes, type PoolCaps } from './render/membudget';
// Close-range ground: detail on the patch and rocks on it (render/grounddetail.ts, sim/rockfield.ts, render/rockfield.ts).
import { BOUNCE, DETAIL_ALBEDO, DETAIL_PERIOD, GROUND_FLOOR, RIM, detailAnchor, groundMaterial, groundStyle } from './render/grounddetail';
import { FrameGovernor, LAYER_NAMES, TIERS, benchRows, benchStat, defaultTier, type BenchSample, type SurfaceLayer, type SurfaceTier } from './render/surfacebudget';
import { ShipShadows, airFill, shadowSwitch, sunAngle, type ShadowInput } from './render/shadows';
import { TerrainShadows, type TerrainInput } from './render/terrainshadow';
import { CasterShadows, type CasterInput } from './render/castershadows';
import { RockLayer } from './render/rockfield';
import { ScrubLayer } from './render/scrub';
import { HAZARD_SIZE, rocksNear } from './sim/rockfield';
import { LANDER, buildLander, buildLandingLegs, setLegDeploy } from './render/ships/lander';
import { createLandingDisplay, padMarks } from './ui/landing';
// The heritage sites: Tranquility Base, Apollo 12 and 14 as they are now (sim/heritage, render/heritage.ts).
import { EAGLE, TRANQUILITY, type LocalFrame } from './sim/apollo11';
import {
  SITES, eyeAwayFromSun, findView, siteSun, heritageCaution, heritageNear, heritageObstacle, heritageOn, inHeritageDisc, nearestSite, parkingSpot, siteById as heritageSite, viewNames, type HeritageSite,
} from './sim/heritage';
import { siteTable } from './render/apollo11';
import { flagSunFrom } from './render/heritagemodels';
import { siteGroundJob as heritageGroundJob, siteHardwareJob, type SiteGround, type SiteHardware } from './render/heritage';
// Other ships: Sol's traffic as voyage records that move the markets (docs/npcs.md N1).
import { LINES as LINE_NAMES, Traffic, solPorts, type NpcShip } from './sim/traffic';
import { createTrafficView, npcLabel } from './render/traffic';
import { NPC_CLASSES, npcMassKg } from './sim/npcclass';
import { bookingKept, dockPortFor, findPort, nearestFree, portRowText, portRows, type PortRow } from './sim/portchoice';
import type { PortMenu } from './ui/plan';
import { CAP as NEAR_CAP, NearField, STILL_CAP as NEAR_STILL_CAP, nearCaps, type NearShip } from './sim/nearfield';
import { contactList, sensorRange, type ContactFilter, type Observer } from './sim/contacts';
import { stateIn } from './sim/legestimate';
import { createContactsPanel } from './ui/contacts';
import { createControlsUi } from './ui/controls';
import { createCredits } from './ui/credits';
import { detectTouch, type ControlContext } from './ui/controlsdata';
import { createTouchUi } from './ui/touch';
import { ARRIVE_BEFORE, BESIDE_PORT, NPC_BODY_PREFIX, NPC_STANDOFF, arrivalWhy, isNpcBody, npcGoal, npcIdOf, npcSegAt, npcStandoff, npcStateIn, type NpcGoal } from './sim/npcmeet';
import { inPort, inPortLong, inPortShort } from './sim/inport';
import { HOP_RANGE, STATION_MARGIN, besideStation, clearHoldPoint, coasting, courseClearance, planHop as planRoadsHop, pointBody, stationState, stationsRound, stillBeside, type Obstacle as HopObstacle } from './sim/nearhop';
import { RoadsMeet } from './sim/roadsmeet';
import { stationReach } from './sim/porttrack';
// Weapons (docs/privateer.md stage P2): the fight, ships off their timetables, the practice hulk, the panel and the effects.
import { C_LIGHT, DRONE, Fight, LASER, SLUG, TICK, presentedSize, type CombatTarget, type HeatPort, type StateFn } from './sim/combat';
import { LooseShips, lookAlong, npcDriveShare, npcLayout, type LooseShip } from './sim/npcloose';
import { Boarding, CLAMP_ON, HAIL_EVERY, boardersFrom, boardingOdds, heldWords, judgeClampOn, judgeShipDock, minCrew, prizeCargo, strikesAtHail, strikesWhenDisabled, surrenderOdds, type BoardingSnap, type ClampSpot } from './sim/boarding';
import { cargoAboard, courtRuling, courtValue, fullComplement, planSail, sailState, type PrizeInfo } from './sim/prize';
import { ClampPilot, chooseSpot, clampFace, contactNow, intoHer, type ClampMount, type Obstacle, type PilotOpts, type PoseFn } from './sim/clamppilot';
import { CLAMP_REACH, PORT_SOUND, latchOwn, letGoText, ownClampCandidates, ownClampRefusal } from './sim/reclamp';
import type { BoardView } from './ui/combat';
import { HULK_MASS, HULK_PREFIX, hulkMarks, hulkState, knockHulk, makeHulk, placeHulk, strikeHulk, type Hulk } from './sim/hulk';
import { GLOW, MARK_KINDS, addMark, coolRate, glowAt, markRoll, ringMarks, testMark, toShipAxes, weathered, type Mark, type MarkKind } from './sim/hitmarks';
import { flankPoint, showMarks } from './render/damageshow';
import { createDamageFx, FX_LOOK, FX_ON, type FxAnchor, type JetDraw, type StationMarkDraw } from './render/damagefx';
import { DEBRIS, MarkWatch, deckAir, deckPressure, crewBreaches, flakes as flakePieces, groundPieces, panelPlace, piecesFor, shards as shardPieces, sparks as sparkPieces, sunSeen, ventImpulse, ventJets, type FxShip, type Piece, type SparkKind } from './sim/debris';
import { SHAKE, crushTime, joltOf, shakeAt, type Jolt } from './render/shake';
import { damageStats, flushDamage, setDamage, tuneDamage } from './render/damageskin';
import { DAMAGE_LOOK } from './render/damagelook';
// Winged flight (docs/wings.md W0-W2): a test craft for the console, space.wings, before the gig is a class.
import { createWingTest } from './wingtest';
import { createGig, spot as gigSpot } from './gigflight';
import type { Footing } from './sim/groundroll';
import { buildStrip } from './render/strip';
import { WING_CLASSES, wingEnvelope } from './sim/wing';
import { onStrip, stripFor, wingSiteRefusal, lineUp, type Strip } from './sim/strips';
import { aimAt, resolveShips, sweepShips, type HullBody, type Lying, type RelMotion, type ShipBlow, type ShipContact } from './sim/shiphit';
import { hullReach, type HullSphere } from './sim/hulls';
import { playerAtPort } from './sim/harbour';
import { buildHulkModel, createCombatView, type CombatDraw } from './render/combat';
import { createCombatPanel, estimateParts } from './ui/combat';
import { BAR, oceanOf, oceanRule, pressures as oceanPressures, wellRefusal } from './sim/ocean';
import { lifeField, lifeNear, lifeOf, lifeSummary, newLifeSeed, readLifeSave, simulateDive, type Biosphere, type LampLevel } from './sim/oceanlife';
import { bellGo, bellNow, bellStop, newBell, underMarket, wellOf, type Bell, type Well } from './sim/well';
import { WATER_WARP_MAX, pressureAt as waterPressureAt, advanceSmack, attitude as smackAttitude, blow as blowSmack, neutralBallast, newSmack, noControls as noSmackControls, poseAt as smackPoseAt, smackReadout, wellWater, type SmackControls, type SmackState, type WaterEnv } from './sim/hydro';
import { SMACK, smackFigures } from './sim/smack';
import { LAMP_GAIN, PHORCYS_CLASS, Undersea, berthName, bellLines, drawPose, helmControls, helmLines, panelView, pilotName, propRate, readUnderSave } from './sim/undersea';
import type { PilotGoal } from './sim/phorcyspilot';
import { createUnderPanel } from './ui/undersea';
import { underIce } from './sim/underice';
import { chaseYaw, enuAxes, patchPoint, viewDir, type Axes3 } from './sim/viewground';
import { createUnderwater, type Underwater } from './render/underwater';
import { WEAR_MEM } from './render/ocean/paint';
import { OCEAN_VIEWS, oceanShot, type LampSite, type OceanViewName } from './render/watermath';

const WARPS = [1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9]; // the last two only on a crossing between stars
const BURN_MAX_WARP = 5; // x100,000 while the drive is firing

const sys = new System(SOL);
const t0 = Date.now() / 1000 - J2000_UNIX; // sim time, s since J2000
sys.update(t0);

// A packet in a 400 km parking orbit around Earth, in the Moon's orbital plane
// so that a single prograde burn can reach the Moon.
const moonEl = sys.get('moon').def.elements!;
const ship = new Ship(
  sys.get('earth'),
  { a: 6.771e6, e: 0.0005, i: moonEl.i, lan: moonEl.lan, argp: 0, M0: 0, epoch: t0 },
  t0,
);

/** Anything the camera can centre on. */
interface Target {
  name: string;
  kind: BodyKind;
  radius: number;
  pos: Vec3;
  body: Body | null;
  /** For a ship of the fleet not flown: the body she is near, for which star's family she belongs to. */
  home?: Body;
}
const shipTarget: Target = { name: 'Packet', kind: 'ship', radius: 22.5 * PACKET_SCALE, pos: vec3(), body: null };
const targets: Target[] = [
  ...sys.bodies.map((b) => ({ name: b.def.name, kind: b.def.kind, radius: b.def.radius, pos: b.pos, body: b })),
  shipTarget,
];

const state = {
  t: t0,
  warp: 0,
  paused: false,
  focus: shipTarget as Target,
  dist: 190, // camera distance from focus centre, m
  yaw: 0,
  pitch: 0,
  orbits: true,
};

function placeShip() {
  const p = ship.parent.pos;
  shipTarget.pos.x = p.x + ship.r.x;
  shipTarget.pos.y = p.y + ship.r.y;
  shipTarget.pos.z = p.z + ship.r.z;
}
placeShip();
{
  // Open with the camera on the sunward side of the ship, so it is lit.
  const p = shipTarget.pos;
  state.yaw = Math.atan2(-p.y, -p.x) + 0.5;
  state.pitch = Math.asin(-p.z / Math.hypot(p.x, p.y, p.z)) + 0.3;
}

// ---------- renderer ----------
// Ask the graphics card for 16k textures where it can do them (the default limit is 8k).
const adapter = await (navigator as any).gpu?.requestAdapter().catch(() => null);
// Phones and tablets stay at 8k: iOS closes a page that holds too much graphics memory, and Earth's 16k map alone is about 700 MB on the GPU.
const SMALL_DEVICE = detectTouch(navigator.userAgent, navigator.platform, navigator.maxTouchPoints ?? 0, '') || /Android/i.test(navigator.userAgent);
const MAX_TEXTURE: number = adapter && !SMALL_DEVICE ? Math.min(16384, adapter.limits.maxTextureDimension2D) : 8192;
const renderer = new THREE.WebGPURenderer({
  antialias: true,
  logarithmicDepthBuffer: true,
  // GPU timer queries where the device has them (space.fx.timings.gpuMs; render/fx.ts).
  trackTimestamp: true,
  ...(MAX_TEXTURE > 8192 ? { requiredLimits: { maxTextureDimension2D: MAX_TEXTURE } } : {}),
} as ConstructorParameters<typeof THREE.WebGPURenderer>[0]);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.prepend(renderer.domElement);
await renderer.init();
// The graphics memory budget (render/membudget.ts): desktop about 1.5 GB, phones and tablets about 450 MB, `?mem=` (MB) to test.
const mem = new MemBudget(
  budgetBytes({ small: SMALL_DEVICE, deviceMemoryGB: (navigator as { deviceMemory?: number }).deviceMemory, overrideMB: memOverride(location.search) }),
  { now: () => performance.now() / 1000, measured: () => (renderer.info.memory as unknown as { total?: number }).total ?? 0 },
);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);

// The camera never moves: it sits at the origin and the universe is placed around it.
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.5, 1e14);
camera.up.set(0, 0, 1);
const catalogue = await loadCatalogue(`${import.meta.env.BASE_URL}data/stars.json`);
const rings = await loadRings(import.meta.env.BASE_URL); // ring profiles (render/rings.ts; public/data/rings_*.json)
for (const [id, R] of rings) registerRings(id, R); // the planner's ring hazard (sim/ringsafe.ts)
/**
 * Saturn's ring pieces as the game's (docs/rings.md R2, R3): one field shared by
 * the drawing (render/ringfield.ts), the ship's collisions (sim/ringhit.ts) and
 * the record of pieces taken or knocked out (sim/ringpieces.ts; saved as the
 * 'rings' section). Made the first time it is wanted.
 */
let ringShared: { field: RingField; record: RingRecord; hitter: RingHitter } | null = null;
function ringWorld(): typeof ringShared {
  if (ringShared) return ringShared;
  const R = rings.get('saturn');
  if (!R) return null;
  const def = SOL.find((b) => b.id === 'saturn')!;
  const field = new RingField(R, def.mu);
  ringShared = { field, record: new RingRecord(field), hitter: new RingHitter(field, def) };
  return ringShared;
}
/** The air and ground in front of the sky (render/skyveil.ts): stars dimmed through an air, none below a world's horizon. */
const skyVeil = createSkyVeil();
const sky = createSky(catalogue, camera, () => skyVeil.node());
scene.add(sky.mesh);
/** The sky from inside an air (render/airsky.ts): blue over Earth by day, dark above the air; the stars dimmed under it. */
const airSky = createAirSky(scene, sky.mesh.material as THREE.Material);
let airBodies: Body[] = [], airBodiesOf = -1;
/** The world whose air the eye at (cx, cy, cz) is in, or null. */
function airAround(cx: number, cy: number, cz: number): Body | null {
  if (airBodiesOf !== sys.bodies.length) {
    airBodies = sys.bodies.filter((b) => b.def.kind !== 'star' && !!airOf(b.def));
    airBodiesOf = sys.bodies.length;
  }
  for (const b of airBodies) {
    const top = b.def.radius + airOf(b.def)!.top;
    if (Math.abs(b.pos.x - cx) < top && Math.abs(b.pos.y - cy) < top && Math.abs(b.pos.z - cz) < top && Math.hypot(b.pos.x - cx, b.pos.y - cy, b.pos.z - cz) < top) return b;
  }
  return null;
}

/**
 * A giant's band colour where the eye is (render/airsky.ts BandColour): the mean of its photograph's row at that
 * latitude, linear, in 2 degree bands; null for a world with ground, or before the picture is in (generated giants,
 * painted in code, keep their decks' own colours).
 */
const bandRows = new Map<string, ([number, number, number] | null)[] | null>();
function bandAt(b: Body, cx: number, cy: number, cz: number): [number, number, number] | null {
  if (!airOf(b.def)?.bottomless) return null;
  let rows = bandRows.get(b.def.id);
  if (rows === undefined) {
    const px = pixelsOf(b);
    if (!px) return null;
    const lin = (c: number) => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
    rows = [];
    for (let i = 0; i < 90; i++) {
      const y = Math.min(px.height - 1, Math.floor(((i + 0.5) / 90) * px.height));
      const acc: [number, number, number] = [0, 0, 0];
      const step = Math.max(1, Math.floor(px.width / 256));
      let n = 0;
      for (let x = 0; x < px.width; x += step, n++) {
        const k = 4 * (y * px.width + x);
        acc[0] += lin(px.data[k]); acc[1] += lin(px.data[k + 1]); acc[2] += lin(px.data[k + 2]);
      }
      rows.push(n ? [acc[0] / n, acc[1] / n, acc[2] / n] : null);
    }
    bandRows.set(b.def.id, rows);
  }
  if (!rows) return null;
  const f = bodyFrame(b, state.t), dx = cx - b.pos.x, dy = cy - b.pos.y, dz = cz - b.pos.z;
  const lat = Math.asin(Math.max(-1, Math.min(1, (dx * f.z.x + dy * f.z.y + dz * f.z.z) / Math.max(1, Math.hypot(dx, dy, dz)))));
  return rows[Math.min(89, Math.max(0, Math.floor(((Math.PI / 2 - lat) / Math.PI) * 90)))];
}

/** Worlds that hide the sky behind them for the stars' cut (render/skyveil.ts): round enough to be spheres. */
const OCCLUDERS = new Set(['planet', 'moon', 'dwarf']);
/** Meshes of distant worlds hidden this frame because the air in front of them leaves nothing (restored next frame). */
const veiled: THREE.Object3D[] = [];
const veilRGB: [number, number, number] = [1, 1, 1];
const veilDir = new THREE.Vector3();
/**
 * After placeWorld: choose the world in front of the sky (the one whose air
 * the eye is in, else the one filling most of the view) for the stars'
 * transmission, and from inside an air dim the Sun's disc and hide distant
 * worlds whose light the air leaves almost nothing of (labels stay).
 */
function veilSky(cx: number, cy: number, cz: number, airBody: Body | null, starK: number) {
  for (const o of veiled) o.visible = true;
  veiled.length = 0;
  let occ: Body | null = airBody, best = 0;
  if (!occ && !cross.ship) {
    for (const v of views) {
      const b = v.target.body;
      if (!b || !OCCLUDERS.has(b.def.kind) || !v.object.visible || isRock(b.def.id, b.def.kind, b.def.radius)) continue;
      const d = Math.hypot(b.pos.x - cx, b.pos.y - cy, b.pos.z - cz);
      const k = b.def.radius / Math.max(d, b.def.radius);
      if (k > best) { best = k; occ = b; }
    }
    if (best < 1e-3) occ = null; // under about a tenth of a degree across: its own globe hides what little it covers
  }
  skyVeil.update(occ ? { def: occ.def, rel: { x: occ.pos.x - cx, y: occ.pos.y - cy, z: occ.pos.z - cz } } : null, starK);
  let sunT: [number, number, number] = [1, 1, 1];
  if (airBody && skyVeil.sky) {
    for (const v of views) {
      const b = v.target.body;
      if (!b || b === airBody || !v.object.visible || !(b.def.kind === 'star' || OCCLUDERS.has(b.def.kind) || b.def.kind === 'asteroid' || b.def.kind === 'comet')) continue;
      veilDir.copy(v.object.position).normalize();
      skyVeil.transmit(veilDir, veilRGB);
      if (b.def.kind === 'star' && b === here().root) sunT = [veilRGB[0], veilRGB[1], veilRGB[2]];
      if (Math.max(...veilRGB) < 0.01) {
        for (const c of v.object.children) {
          if (c.visible) { c.visible = false; veiled.push(c); }
        }
      }
    }
  }
  fx.sunVeil(sunT[0], sunT[1], sunT[2]);
}

const sunLight = new THREE.PointLight(0xffffff, 3.2, 0, 0); // decay 0: constant with distance
/** The sunlight before the air: sunLight.intensity is this times sunVeil (airSky.sunVeil: cloud toward the sun, the ground at night). */
let sunRaw = 3.2, sunVeil = 1;
/** A little light everywhere (so a hull on the night side still reads); scaled back by the night's exposure (render/fx.ts nightExtra). */
const AMBIENT = 0.02;
const ambientLight = new THREE.AmbientLight(0xffffff, AMBIENT);
scene.add(sunLight, ambientLight);
flagSunFrom(sunLight); // heritage flags: sunlight through the cloth
/**
 * Planetshine (render/lightmath.ts): the light of the brightest world nearby (Earthshine on the Moon), as one
 * directional light from it, always in the scene (0 when there is none, so no shader changes as it comes and goes).
 */
const planetLight = new THREE.DirectionalLight(0xffffff, 0);
scene.add(planetLight);
/** Its share of the sunlight at the eye, this frame (for the night's exposure). */
let planetShare = 0;
/**
 * Each frame: planetshine at the eye (render/lightmath.ts) from the brightest of the worlds near the ship's: the one
 * her world goes round, and those that go round it. Hidden behind her world's limb as it sets. Its colour the world's.
 */
const psColour = new THREE.Color();
function updatePlanetshine(cx: number, cy: number, cz: number): void {
  planetShare = 0;
  planetLight.intensity = 0;
  if (cross.ship || !layerOn.planetshine) return;
  const home = ship.parent, root = here().root;
  const cands: Body[] = [];
  if (home.parent && home.parent !== root && home.parent.def.kind !== 'star') cands.push(home.parent);
  for (const c of home.children) if ((c.def.kind === 'moon' || c.def.kind === 'planet') && c.def.radius > 1e5) cands.push(c);
  if (home.def.kind === 'star') return;
  const eye = { x: cx, y: cy, z: cz };
  let best: { share: number; dir: { x: number; y: number; z: number }; b: Body } | null = null;
  for (const b of cands) {
    const r = planetshine(eye, root.pos, { pos: b.pos, radius: b.def.radius, albedo: bondAlbedo(b.def) }, { pos: home.pos, radius: home.def.radius });
    if (r.share > (best?.share ?? 0)) best = { ...r, b };
  }
  if (!best) return;
  planetShare = best.share;
  planetLight.intensity = sunRaw * best.share;
  planetLight.position.set(best.dir.x * 1e3, best.dir.y * 1e3, best.dir.z * 1e3);
  psColour.set(best.b.def.color);
  const mx = Math.max(psColour.r, psColour.g, psColour.b, 1e-6);
  planetLight.color.setRGB(psColour.r / mx, psColour.g / mx, psColour.b / mx);
}

/** The sky's light on everything under it (airSky.skylight: its colour and strength from the same scattering), 0 outside an air. */
const skyLight = new THREE.AmbientLight(0xffffff, 0);
scene.add(skyLight);

/** The axes the orbit camera's yaw and pitch were last taken in: the ground's (east, north, up) near a surface, else null. */
let viewAxes: Axes3 | null = null;
const dot3 = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => a.x * b.x + a.y * b.y + a.z * b.z;
/** East, north and up on the ground under a place r from a body's centre (system axes; sim/viewground.ts). */
const groundAxesAt = (b: Body, r: Vec3): Axes3 | null => enuAxes(r, bodyFrame(b, state.t).z);
/** East, north and up on the ground under the flown ship (system axes). */
const groundAxes = (): Axes3 | null => groundAxesAt(ship.parent, ship.r);
// The flown ship's shadow on the ground while she is low (render/shadows.ts): the Sun's light takes it as its custom shadow
// node (set before anything is compiled). Only meshes with receiveShadow sample it, and updateShadows gives the ground,
// rocks, bases and Tranquility Base's hardware receiveShadow only while the map is drawn: off, their shaders are as before.
// Stage 2: the terrain shadowing itself (render/terrainshadow.ts) and rocks, bases and Tranquility Base's hardware casting
// (render/castershadows.ts); the light's shadow is the product of the three.
const shadows = new ShipShadows();
const terrainShadows = new TerrainShadows();
const casterShadows = new CasterShadows();
renderer.shadowMap.enabled = true;
sunLight.castShadow = true;
(sunLight.shadow as unknown as { shadowNode: THREE.Node }).shadowNode = (shadows.node as THREE.Node<'float'>).mul(terrainShadows.node as THREE.Node<'float'>).mul(casterShadows.node as THREE.Node<'float'>);
shadows.prime(renderer);
casterShadows.prime(renderer);
// ---------- fx (render/fx.ts): HDR pipeline, bloom, exposure, glare, glows; window.space.fx ----------
const fx = createFx(renderer, scene, camera, sunLight);

// ---------- views ----------
interface View {
  target: Target;
  object: THREE.Object3D;
  orbit: THREE.Line | null;
  label: HTMLDivElement;
  /** The globe itself, turned about its axis each frame. */
  spin: THREE.Object3D | null;
  screen: { x: number; y: number; visible: boolean };
}

const labelLayer = document.getElementById('labels')!;

function makeLabel(text: string, kind: string): HTMLDivElement {
  const label = document.createElement('div');
  label.className = `label ${kind}`;
  label.textContent = text;
  labelLayer.append(label);
  return label;
}

function makeLine(points: Float32Array, color: number, opacity: number): THREE.Line {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(points, 3));
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity, fog: false })); // guides: never lost in a cloud's fog
  line.frustumCulled = false;
  return line;
}

const textureLoader = new THREE.TextureLoader();
const TEXTURES = `${import.meta.env.BASE_URL}textures/`;

// ---------- GPU-compressed photographs (KTX2, Basis Universal; tools/tiles/build.mjs --ktx) ----------
// Where the card can take a compressed format (BC7, ASTC, ETC; three's KTX2Loader picks and transcodes), the
// photographs listed in textures/ktx.json come as KTX2: a quarter of the memory (an eighth for the small maps).
// The small JPEGs still ship: pixelsOf reads one. `?ktx=0` (undocumented) keeps everything JPEG, for comparing.
const KTX_ON = !/[?&]ktx=0/.test(location.search);
const ktx2 = KTX_ON ? new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`).detectSupport(renderer as never) : null;
const KTX_USABLE = !!ktx2 && Object.entries((ktx2 as unknown as { workerConfig: Record<string, boolean> }).workerConfig ?? {}).some(([k, v]) => v && k !== 'astcHDRSupported');
const ktxList = { lo: new Set<string>(), full: new Set<string>(), tiles: new Set<string>() };
if (KTX_USABLE) {
  try {
    const j = (await (await fetch(`${TEXTURES}ktx.json`)).json()) as { lo?: string[]; full?: string[]; tiles?: string[] };
    for (const k of ['lo', 'full', 'tiles'] as const) for (const n of j[k] ?? []) ktxList[k].add(n);
  } catch {
    // none built: JPEG throughout
  }
}
/** The KTX2 file to load in place of a JPEG one, if there is one. */
function ktxFor(file: string): string | null {
  let m = /^lo\/([\w]+)\.jpg$/.exec(file);
  if (m) return ktxList.lo.has(m[1]) ? `lo/${m[1]}.ktx2` : null;
  m = /^tiles\/([\w]+)\/base\.jpg$/.exec(file);
  if (m) return ktxList.tiles.has(m[1]) ? `tiles/${m[1]}/base.ktx2` : null;
  m = /^([\w]+)\.jpg$/.exec(file);
  if (m) return ktxList.full.has(m[1]) ? `${m[1]}.ktx2` : null;
  return null;
}
/** GPU bytes of a loaded map: its blocks if compressed (all levels), else four bytes a texel with mips. */
function texBytes(t: THREE.Texture): number {
  if ((t as THREE.CompressedTexture).isCompressedTexture) return (t.mipmaps as { data: ArrayBufferView }[]).reduce((n, m) => n + (m.data?.byteLength ?? 0), 0);
  const img = t.image as { width: number; height: number };
  return textureBytes(img.width, img.height);
}

/** Load /textures/<file> if it exists (its KTX2 copy where there is one and the card can take it). Missing files are reported with null. */
function loadMap(file: string, use: (map: THREE.Texture | null) => void, colour = true, jpegOnly = false) {
  const k = jpegOnly || !ktx2 ? null : ktxFor(file);
  if (k) {
    ktx2!.load(TEXTURES + k, (map) => {
      map.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      map.anisotropy = 8;
      use(map);
    }, undefined, () => loadMap(file, use, colour, true)); // the JPEG instead
    return;
  }
  textureLoader.load(
    TEXTURES + file,
    (map) => {
      map.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      map.anisotropy = 8;
      use(map);
    },
    undefined,
    () => use(null),
  );
}

/**
 * A globe's surface picture. A small copy is always loaded; the full-size one
 * (and, for the Moon, real terrain) is brought in only while the globe looks
 * big on screen, since each takes hundreds of megabytes of graphics memory.
 */
interface Skin {
  body: Body;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
  slot: 'map' | 'alphaMap';
  name: string;
  terrain: boolean;
  lo?: THREE.Texture;
  hi?: THREE.Texture;
  busy?: boolean;
  noHi?: boolean;
  smooth?: THREE.BufferGeometry;
  relief?: THREE.BufferGeometry;
  normal?: THREE.Texture;
  /** The small map's GPU copy was let go under memory pressure (its picture stays: pixelsOf reads it). */
  loGone?: boolean;
  /** Priority (render/membudget.ts): pixels its globe covers in radius now, or will in a few seconds at its closing speed. */
  pri?: number;
  /** That figure for a few seconds ahead, the distance it was worked from, and when (s). */
  soon?: number;
  prevD?: number;
  prevT?: number;
  /** No new try at the full-size map before this time (s): the budget said no. */
  retry?: number;
  terrainBusy?: boolean;
  normalBusy?: boolean;
  noTerrain?: boolean;
  /** Its photograph in tiles (render/planettiles.ts): undefined until asked, null when it has none. */
  tiles?: TiledMap | null;
  tileAsk?: boolean;
  /** The small JPEG as a picture, for pixelsOf, when the GPU has a compressed copy. */
  pic?: HTMLImageElement;
  /** Last frame's time, s (tiles fade by it). */
  frameT?: number;
}
const skins: Skin[] = [];
/**
 * Photographs cut into tiles (tools/tiles/build.mjs, public/textures/tiles/<name>/): up close these
 * show a 4096 base plus full-size tiles where they are on screen, in place of the whole 8k or 16k
 * picture. `?tiles=0` (undocumented) turns them off, for comparing.
 */
const TILED = new Set(['earth', 'moon', 'pluto', 'earth_clouds', 'mercury', 'mars', 'io', 'europa', 'ganymede', 'callisto', 'charon']);
const TILES_ON = !/[?&]tiles=0/.test(location.search);
const TILE_SLOTS = slotsFor(mem.budget);
const BYTES_4K = textureBytes(4096, 2048);
/** Surface maps that exist only in black and white; these are tinted with the body's own colour. */
const GREY_MAPS = new Set(['europa', 'ganymede', 'callisto', 'titan', 'charon']);
/** Photographs that also come at 16k (public/textures/<name>_16k.jpg): the budget is asked for that much before one is fetched. */
const HAS_16K = new Set(['earth', 'moon', 'pluto']);
const BYTES_16K = textureBytes(16384, 8192), BYTES_8K = textureBytes(8192, 4096);
/** Pixels (in radius) at which a globe's full-size map is wanted (P), and below which it goes by itself. */
const SKIN_LOAD = 90, SKIN_DROP = 25;

function showSkin(k: Skin, map: THREE.Texture) {
  // Tiled or not, the picture is the material's own map or alphaMap; tiles are mixed over it (makeTiles).
  (k.material as THREE.MeshStandardMaterial)[k.slot] = map;
  if (k.slot === 'map') k.material.color.set(GREY_MAPS.has(k.name) ? k.body.def.color : 0xffffff);
  k.material.needsUpdate = true;
  k.mesh.visible = true;
}

/** Show the best map the skin has on the GPU: the full one, the small one, or none (the flat colour; no clouds). */
function skinShow(k: Skin) {
  const t = k.hi ?? (k.loGone ? undefined : k.lo);
  if (t) return showSkin(k, t);
  const m = k.material as THREE.MeshStandardMaterial;
  m[k.slot] = null;
  if (k.slot === 'map') m.color.set(k.body.def.color);
  else k.mesh.visible = false;
  m.needsUpdate = true;
}

function addSkin(k: Skin) {
  skins.push(k);
  const owner = k.body.def.id, priority = () => k.pri ?? 0;
  // The small map: under pressure a body far off (a dot) shows its flat colour; its picture stays in memory, so it comes back without a fetch.
  // Worth four times its globe's pixels: the fallback goes after the full map of the same globe, never before.
  mem.register({
    name: `lo:${k.name}`, owner, kind: 'lo', bytes: textureBytes(2048, 1024), resident: false, loadAt: 2, priority: () => 4 * priority(),
    evict: () => { k.loGone = true; k.lo?.dispose(); if (!k.hi) skinShow(k); },
  });
  mem.register({ name: `map:${k.name}`, owner, kind: 'map', bytes: BYTES_8K, resident: false, loadAt: SKIN_LOAD, priority, evict: () => evictFull(k) });
  if (k.terrain) {
    mem.register({
      name: `normal:${k.name}`, owner, kind: 'normal', bytes: textureBytes(5760, 2880), resident: false, loadAt: SKIN_LOAD, priority,
      evict: () => dropNormal(k),
    });
    mem.register({
      name: `relief:${k.name}`, owner, kind: 'relief', bytes: sphereBytes(RELIEF_SEGMENTS.w, RELIEF_SEGMENTS.h), resident: false, loadAt: SKIN_LOAD, priority,
      evict: () => {
        if (k.relief && k.mesh.geometry === k.relief && k.smooth) k.mesh.geometry = k.smooth;
        k.relief?.dispose(); // built again from the height map (kept) when wanted
        k.relief = undefined;
      },
    });
  }
  loadMap(`lo/${k.name}.jpg`, (map) => {
    if (!map) return void (k.noHi = true);
    k.lo = map;
    mem.loaded(`lo:${k.name}`, texBytes(map));
    if (!k.hi) showSkin(k, map);
  });
}

/**
 * Ask the budget for the full-size map and fetch it: the 16k one where the
 * card can take it and the budget has room, else the 8k one; neither, try
 * again in a second.
 */
function wantFull(k: Skin): void {
  const now = performance.now() / 1000;
  if (now < (k.retry ?? 0)) return;
  if (k.slot === 'map') smallPicture(k); // the sea test's picture in hand before any landing (pixelsOf)
  const name = `map:${k.name}`;
  if (TILES_ON && TILED.has(k.name) && k.tiles === undefined) {
    // First time close: what tiles it has (tiles/<name>/info.json), then the tiled shader on its material.
    if (!k.tileAsk) {
      k.tileAsk = true;
      fetch(`${TEXTURES}tiles/${k.name}/info.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
        .then((info: TileInfo | null) => { k.tiles = info ? makeTiles(k, info) : null; });
    }
    return;
  }
  if (k.tiles) {
    // The 4096 base; the tiles come as they are wanted (updateSkins).
    const bytes = KTX_USABLE && ktxList.tiles.has(k.name) ? textureBytes(4096, 2048, true, 1) : BYTES_4K;
    if (mem.admit(name, bytes)) return loadFull(k, [`tiles/${k.name}/${k.tiles.info.base.file}`], bytes);
    k.retry = now + 1;
    return;
  }
  if (MAX_TEXTURE >= 16384 && HAS_16K.has(k.name) && mem.admit(name, BYTES_16K)) return loadFull(k, [`${k.name}_16k.jpg`, `${k.name}.jpg`], BYTES_16K);
  if (mem.admit(name, BYTES_8K)) return loadFull(k, [`${k.name}.jpg`], BYTES_8K);
  k.retry = now + 1;
}

function loadFull(k: Skin, files: string[], bytes: number) {
  k.busy = true;
  const name = `map:${k.name}`;
  mem.loaded(name, bytes); // held for it while it comes
  const attempt = (i: number) =>
    loadMap(files[i], (map) => {
      if (!map && i + 1 < files.length) return attempt(i + 1);
      k.busy = false;
      if (!map) return void (k.noHi = true, mem.dropped(name));
      if (!mem.entry(name)?.resident) return void map.dispose(); // the budget took it back while it came
      mem.loaded(name, texBytes(map));
      k.hi = releaseTextureAfterUpload(map); // the full-size picture goes once on the GPU (the small one stays: pixelsOf reads it)
      showSkin(k, map);
    });
  attempt(0);
  if (k.terrain) {
    void loadTerrain(k);
    loadNormal(k);
  }
}

/**
 * A landable globe's colour: its map times colour (or its tiled photograph, makeTiles), toned as the close-up
 * patch's ground is (render/groundtone.ts: the broad patchy variation, and the lift under a thick air), then hazed
 * under a thick air (render/groundcover.ts globeHaze). Remade whenever a part changes.
 */
/** How a world's ground reflects (render/lightmath.ts PHOTOMETRY by its ground family; Lambert under a ground cover). */
function photometryOf(def: BodyDef) {
  return groundCover(def) ? LAMBERT : PHOTOMETRY[groundStyle(def).primary] ?? LAMBERT;
}
/** A landable globe reflects as its close-up patch does (render/regolith.ts), so the two agree at the patch's rim. */
function globePhotometry(m: THREE.MeshStandardMaterial, def: BodyDef): void {
  if (!groundCover(def)) regolithLighting(m, photometryUniforms(photometryOf(def)));
}
function composeGlobe(m: THREE.MeshStandardMaterial): void {
  const base = (m.userData.baseColour ?? vec4(materialColor.rgb, 1)) as THREE.Node<'vec4'>;
  const tone = m.userData.tone as GlobeTone | undefined;
  const col = tone ? tonedColour(tone, base, m.userData.wet as THREE.Node<'float'> | undefined) : base;
  if (m.userData.hazed) {
    m.userData.hazeColour = undefined;
    globeHaze(m, col);
  } else m.colorNode = col;
  m.needsUpdate = true;
}

/** A skin's tiles (render/planettiles.ts): the tiled shader on its material, its atlas under the budget. */
function makeTiles(k: Skin, info: TileInfo): TiledMap {
  const name = `tiles:${k.name}`;
  // Tiles decode as the picture under them does (loadMap loads every skin, the clouds too, as sRGB).
  const space = () => ((k.material as THREE.MeshStandardMaterial)[k.slot] as THREE.Texture | null)?.colorSpace ?? THREE.SRGBColorSpace;
  const t = new TiledMap(info, `${TEXTURES}tiles/${k.name}/`, space, TILE_SLOTS, renderer as unknown as TileRenderer, {
    mayCreate: (bytes) => {
      if (!mem.admit(name, bytes)) return false;
      mem.loaded(name, bytes);
      return true;
    },
    dropped: () => mem.dropped(name),
    sized: (bytes) => mem.loaded(name, bytes),
  }, KTX_USABLE && ktxList.tiles.has(k.name) ? (ktx2 as unknown as TexLoader) : null);
  mem.register({ name, owner: k.body.def.id, kind: 'map', bytes: t.expectedBytes, resident: false, loadAt: SKIN_LOAD, priority: () => k.pri ?? 0, evict: () => t.dropAll() });
  const m = k.material as THREE.MeshStandardMaterial;
  // The picture stays the material's own (map or alphaMap, sampled by three.js as on any globe); the tiles go over it.
  if (k.slot === 'map') {
    const tint = uniform(m.color); // the material's colour alone (materialColor is map times colour)
    const col = t.over(vec4(materialColor.rgb, 1), (s) => vec4(s.rgb.mul(tint), 1));
    // A landable globe's tone and haze (composeGlobe) go over the tiled colour.
    m.userData.baseColour = col;
    if (m.userData.tone || m.userData.hazed) composeGlobe(m);
    else m.colorNode = col;
  } else m.opacityNode = t.over(materialOpacity, (s) => (materialReference('opacity', 'float') as unknown as typeof materialOpacity).mul(s.r)); // as materialOpacity: opacity times the picture (three takes its first channel; the clouds are grey)
  m.needsUpdate = true;
  k.tiles = t;
  return t;
}

/** The full-size map goes (pressure): back to the small one. Fetched again from the file when wanted (it was released). */
function evictFull(k: Skin) {
  k.hi?.dispose();
  k.hi = undefined;
  skinShow(k);
}

function dropNormal(k: Skin) {
  const m = k.material as THREE.MeshStandardMaterial;
  if (m.normalMap) {
    m.normalMap = null;
    m.needsUpdate = true;
  }
  k.normal?.dispose();
  k.normal = undefined;
}

/** Looks small again: the full-size map and the normal map go; the relief geometry is swapped out but kept on the GPU (the budget may take it). */
function dropFull(k: Skin) {
  k.hi?.dispose();
  k.hi = undefined;
  k.tiles?.dropAll();
  skinShow(k);
  mem.dropped(`map:${k.name}`);
  if (k.terrain) {
    if (k.smooth) k.mesh.geometry = k.smooth;
    dropNormal(k);
    mem.dropped(`normal:${k.name}`);
  }
}

// ---------- surface: the ground's truth, shared by drawing and physics ----------
// Each body with a height map (public/textures/<id>_height.json + .bin) has it
// fetched ONCE, whatever the drawing's level of detail, and used twice: by
// loadTerrain for the drawn relief mesh, and by groundFor for the physics
// (Ship.groundOf). Both press the ground level under surface sites with the
// same patches (sim/surface.ts levelledFor). The physics reads the map
// smoothly interpolated, with fine detail, on the 20 m lattice
// (sim/landings.ts heightMapGround); near the ground the close-up terrain
// patch draws exactly that, and blends at its rim into the relief mesh's own
// triangles, so a pad the eye sees is the pad the ship stands on. Until the
// map is in, the physics has the mean radius with the sites' aprons
// (smoothGround). Which bodies have one: sim/surface.ts HEIGHT_MAP_TERRAIN
// (the Moon, Mars).
const TERRAIN_BODIES = HEIGHT_MAP_BODIES;
const heightMaps = new Map<string, Promise<HeightMap | null>>();
function heightMap(name: string): Promise<HeightMap | null> {
  let p = heightMaps.get(name);
  if (!p) {
    p = (async () => {
      try {
        const info = await (await fetch(`${TEXTURES}${name}_height.json`)).json();
        const data = new Uint16Array(await (await fetch(`${TEXTURES}${name}_height.bin`)).arrayBuffer());
        if (data.length !== info.width * info.height) return null;
        // Its seas and lakes, before anything is built from the map (sim/liquid.ts; the drawn relief and the ground keep them flat).
        if (UNIT_MAP_BODIES.has(name)) {
          const units = await unitMap(name);
          if (units) attachUnitMap(name, units);
        }
        return { width: info.width, height: info.height, base: info.base, scale: info.scale, data };
      } catch {
        return null; // no terrain data installed
      }
    })();
    heightMaps.set(name, p);
  }
  return p;
}
/** A body's unit map (sim/liquid.ts: its land units and its seas and lakes), public/data/<name>_units.json + .bin (zlib-deflated); null if not installed. */
async function unitMap(name: string): Promise<UnitMap | null> {
  try {
    const info = await (await fetch(`${import.meta.env.BASE_URL}data/${name}_units.json`)).json();
    const inflate = async (file: string) => {
      const res = await fetch(`${import.meta.env.BASE_URL}data/${file}`);
      if (!res.ok || !res.body) return null;
      return new Response(res.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
    };
    const [cells, shore] = await Promise.all([inflate(`${name}_units.bin`), inflate(`${name}_shore.bin`)]);
    if (!cells) return null;
    const map = unitMapOf(info, new Uint8Array(cells), shore ? new Int8Array(shore) : undefined);
    seaGloss(name, map);
    return map;
  } catch {
    return null;
  }
}
/**
 * The globe of a body with seas glints off them: a roughness and specular-intensity map from its unit map
 * (green: roughness, 1 on land; alpha: specular intensity, 0 on land, as the matte globe was). 1440 x 720, 4 MB.
 */
function seaGloss(id: string, map: UnitMap): void {
  const b = sys.has(id) ? sys.get(id) : null;
  const w = b ? worldOf(b.def) : null;
  const liquid = w?.liquid ?? LIQUIDS[liquidFor(w?.temp ?? 0) ?? 'water'];
  const v = b ? viewOfBody.get(b) : undefined;
  const sphere = v?.object.children[0] as THREE.Mesh | undefined;
  const m = sphere?.material as THREE.MeshPhysicalMaterial | undefined;
  if (!m || !(m as { isMeshPhysicalMaterial?: boolean }).isMeshPhysicalMaterial) return;
  const W = 1440, H = 720, px = new Uint8Array(W * H * 4);
  // Seen whole from orbit a glassy sea still glints broadly (the sun's disc, the haze): no smoother than 0.25.
  const rough = Math.round(255 * Math.max(0.25, liquid.roughness));
  for (let y = 0; y < H; y++) {
    const lat = -90 + ((y + 0.5) * 180) / H; // row 0 at the south pole (DataTexture, flipY off: v = 0 there)
    for (let x = 0; x < W; x++) {
      const wet = unitAt(map, lat, -180 + ((x + 0.5) * 360) / W).wet;
      const k = 4 * (y * W + x);
      px[k] = 255; px[k + 1] = Math.round(255 + (rough - 255) * wet); px[k + 2] = 255; px[k + 3] = Math.round(255 * wet);
    }
  }
  const tex = new THREE.DataTexture(px, W, H, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  m.roughnessMap = tex;
  m.specularIntensityMap = tex;
  m.specularIntensity = 1;
  // Under its air, seen from low down, the liquid mirrors the sky (render/groundcover.ts seaSkyNode, Fresnel): the
  // globe beyond the close-up patch then meets the sky at the horizon as the patch's own liquid does, not black.
  if (b && groundCover(b.def)) {
    m.userData.seaLight = seaSkyNode(normalWorld as unknown as THREE.Node<'vec3'>, normalReflectance(liquid)).mul(texture(tex).a);
  }
  // No broad tone on open liquid (render/groundtone.ts).
  m.userData.wet = texture(tex).a;
  if (m.userData.tone || m.userData.hazed) composeGlobe(m);
  m.needsUpdate = true;
}
const grounds = new Map<string, Ground>(), smoothGrounds = new Map<string, Ground>();
/**
 * The physics' ground of a body: its height map (the Moon, Mars); every other body a
 * ship can land on, its generated ground (sim/landings.ts); null for one with
 * none (atmospheres, giants, lumpy rocks: the old smooth-ball rule then holds).
 */
/**
 * After a load: anything standing where a base used to be (worldground.ts SITE_MOVES) is carried to the same
 * place relative to the base where it stands now, then settled on the ground there once that is in.
 */
function moveFromOldSites(): void {
  for (const m of SITE_MOVES) {
    const site = siteFor(m.site);
    const R = sys.has(m.body) ? sys.get(m.body).def.radius : 0;
    if (!site || !R) continue;
    const carry = (p: { lat: number; lon: number }): boolean => {
      const rb = rangeBearing(m.lat, m.lon, p.lat, p.lon, R);
      if (rb.range > m.reach) return false;
      const b = (rb.bearing * Math.PI) / 180, to = offsetLatLon(site.lat, site.lon, rb.range * Math.sin(b), rb.range * Math.cos(b), R);
      p.lat = to.lat; p.lon = to.lon;
      return true;
    };
    for (const s of [ship, ...fleet.ships.map((fs) => fs.ship)]) {
      const L = s.landed;
      if (!L || L.body !== m.body || L.deck || !carry(L)) continue;
      L.groundRadius = site.groundRadius; // levelled ground: the base's level (resettled exactly once the map is in)
      const g = grounds.get(m.body);
      if (g) s.resettle(g); else s.resettle(() => site.groundRadius);
    }
    for (const u of pool.rovers) if (u.st && u.st.body === m.body && carry(u.st)) u.st.r = site.groundRadius;
  }
}
function groundFor(b: Body): Ground | null {
  const deck = deckOf(b);
  if (deck) return deckGroundOf(deck, b.def.radius);
  // A giant's air has no floor (its 1 bar level is no ground): nothing to stand on but a station's deck, and nothing
  // to keep the eye over (the camera was pushed up to the 1 bar sphere from 1.2 bar, inside the drawn globe).
  if (airOf(b.def)?.bottomless) return null;
  const id = b.def.id;
  if (!TERRAIN_BODIES.has(id)) return generatedGround(b.def);
  const g = grounds.get(id);
  if (g) return g;
  if (!heightMaps.has(id)) {
    // The map made smooth, with fine detail, on the 20 m lattice (sim/landings.ts heightMapGround), levelled as the drawn globe is.
    void heightMap(id).then((map) => {
      const g = map ? heightMapGround(b.def, map, attachedUnitMap(id)) : smoothGround(b, levelledFor(id, sitesOn(id)));
      grounds.set(id, g);
      // A ship standing there (a saved game) stands on the ground as it is now.
      if (ship.landed && ship.landed.body === id) ship.resettle(g);
      for (const fs of fleet.ships) if (fs.ship !== ship && fs.ship.landed?.body === id && !fs.ship.landed.deck) fs.ship.resettle(g); // her other ships there too
    });
  }
  let sg = smoothGrounds.get(id);
  if (!sg) smoothGrounds.set(id, (sg = smoothGround(b, levelledFor(id, sitesOn(id)))));
  return sg;
}
// Floating stations (sim/aerostat.ts; sol.ts SOL_FLOATS): Sol's, with their figures against their worlds.
// Each world with one has its ground in that station's deck frame (Ship.frameOf): the deck is a pad there.
// Their decks are sized for the landers that may use them: every class built for thick air on a reaction drive.
// A giant's cloud station is sized for the classes built for its deep air (tenders).
const floats: Float[] = floatsIn(SOL, SOL_FLOATS, (rating) => Object.values(SHIP_CLASSES).filter((c) => c.airRating === rating && c.fixedThrust).map((c) => sizeOf(c, c.name)));
// A tender's torch is held within 30 km of any of them (sim/tender.ts): she flies on hydrogen there.
ship.torchGuard = (r, b) => torchKeepOut(floats, b, r, ship.t);
const deckGrounds = new Map<string, Ground>();
function deckGroundOf(f: Float, R: number): Ground {
  let g = deckGrounds.get(f.def.id);
  if (!g) deckGrounds.set(f.def.id, (g = deckGround(f, R)));
  return g;
}
/** The floating station of a body (the real body or its deck view), or null. */
const floatOn = (b: Body): Float | null => deckOf(b) ?? (sys.has(b.def.id) && sys.get(b.def.id) === b ? floats.find((f) => f.body === b.def.id) ?? null : null);
/** A body as the ground code sees it: the deck frame of its floating station, if it has one (sim/aerostat.ts deckBody). */
function surfOf(b: Body): Body {
  if (deckOf(b)) return b;
  const f = floatOn(b);
  return f ? deckBody(b, f) : b;
}
/** A landing site by id: a base on the ground, or a floating station's deck. */
const siteFor = (id: string): SurfaceSite | undefined => siteById(id) ?? floats.map((f) => levelOfSite(f, id)).find((l) => l)?.site;
/** The floating station whose deck (any level) this site is, if it is one. */
const floatOfSite = (site: SurfaceSite): Float | null => floats.find((f) => f.levels.some((l) => l.site === site)) ?? null;
/** Every deck of every floating station, as landing sites. */
const deckSites = (): SurfaceSite[] => floats.flatMap((f) => f.levels.map((l) => l.site));
/** True while a body's real ground is still on its way. */
const groundPending = (b: Body) => TERRAIN_BODIES.has(b.def.id) && !grounds.has(b.def.id);

/** Real relief: push the globe's surface in and out by measured heights (the normal map, loadNormal, lights it with measured slopes). */
async function loadTerrain(k: Skin) {
  if (k.terrainBusy || k.noTerrain) return;
  k.terrainBusy = true;
  try {
    if (!k.relief) {
      if (!mem.admit(`relief:${k.name}`)) return;
      mem.loaded(`relief:${k.name}`); // held for it while it is built
      const map = await heightMap(k.name);
      if (!map) return void (k.noTerrain = true, mem.dropped(`relief:${k.name}`)); // no terrain data installed
      if (!mem.entry(`relief:${k.name}`)?.resident) return; // the budget took it back meanwhile
      const R = k.body.def.radius;
      // Levelled under surface sites exactly as the physics' ground is (groundFor).
      const vr = reliefRadius(k.body.def.id, map, levelledFor(k.body.def.id, sitesOn(k.body.def.id)), R); // open liquid keeps its level (sim/worldground.ts)
      // The sphere straight into typed arrays (render/worldrelief.ts reliefSphere: the same vertices as SphereGeometry scaled, without its 100+ MB of plain arrays).
      const geo = reliefSphere(RELIEF_SEGMENTS.w, RELIEF_SEGMENTS.h, (u, y) => vr(u, y) / R);
      geo.computeBoundingSphere();
      k.relief = geo;
      if (k.mesh.geometry !== geo) k.smooth = k.mesh.geometry;
      mem.loaded(`relief:${k.name}`, geometryBytes(geo));
    }
    if (!k.hi && !k.busy) return; // moved away while loading
    k.mesh.geometry = k.relief;
    releaseGeometryAfterUpload(k.mesh, true); // its vertices go once drawn; the index stays (the terrain patch's hole is cut in it)
  } catch {
    // no terrain data installed
  } finally {
    k.terrainBusy = false;
  }
}

/** The measured slopes as a normal map, if the budget lets it in. */
function loadNormal(k: Skin) {
  const name = `normal:${k.name}`;
  if (k.normal || k.normalBusy || !mem.admit(name)) return;
  k.normalBusy = true;
  mem.loaded(name); // held for it while it comes
  loadMap(`${k.name}_normal.jpg`, (map) => {
    k.normalBusy = false;
    if (!map) return void mem.dropped(name);
    if (!mem.entry(name)?.resident) return void map.dispose(); // the budget took it back while it came
    if (!k.hi && !k.busy) return void (map.dispose(), mem.dropped(name));
    const img = map.image as { width: number; height: number };
    mem.loaded(`normal:${k.name}`, textureBytes(img.width, img.height));
    k.normal = releaseTextureAfterUpload(map);
    const m = k.material as THREE.MeshStandardMaterial;
    m.normalMap = map;
    m.needsUpdate = true;
  }, false);
}

/** Small moons and asteroids waiting to be given their lumpy shape. */
const rocks: { body: Body; mesh: THREE.Mesh; material: THREE.MeshStandardMaterial; target: Target; built?: boolean }[] = [];

/**
 * Globes with no photograph get a surface painted from noise (render/planettex.ts):
 * 1024 wide the first time they look big enough to matter, 2048 up close. The
 * painting is spread over frames, a few milliseconds a frame, one globe at a time;
 * until it is done the flat colour stays.
 */
interface Paint {
  body: Body;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  spec: SurfaceSpec;
  lo?: SurfaceTextures;
  hi?: SurfaceTextures;
  clouds?: THREE.Mesh;
  /** Pixels its globe covers in radius (the budget's priority), and no new painting before `retry` (s). */
  pri?: number;
  retry?: number;
  registered?: boolean;
}
/** Bytes of a painted surface's textures (render/membudget.ts). */
const paintBytes = (t: SurfaceTextures) =>
  [t.map, t.normal, t.emissive, t.roughness, t.clouds].reduce((n, x) => n + (x ? textureBytes((x.image as { width: number }).width, (x.image as { height: number }).height) : 0), 0);
/** The budget's entries for a painted globe: the 2048 surface (back to the 1024 one) and the 1024 one (back to the flat colour). */
function paintEntries(k: Paint) {
  if (k.registered) return;
  k.registered = true;
  const owner = k.body.def.id, priority = () => k.pri ?? 0;
  mem.register({
    name: `paint:${owner}`, owner, kind: 'paint', bytes: 4 * textureBytes(2048, 1024), resident: false, loadAt: 350, priority,
    evict: () => {
      if (painting?.k === k && painting.size > 1024) painting = null;
      if (!k.hi) return;
      showPaint(k, k.lo);
      disposeSurface(k.hi);
      k.hi = undefined;
    },
  });
  mem.register({
    name: `paintlo:${owner}`, owner, kind: 'paint', bytes: 4 * textureBytes(1024, 512), resident: false, loadAt: 8, priority,
    evict: () => {
      if (painting?.k === k && painting.size <= 1024) painting = null;
      if (!k.lo) return;
      if (!k.hi) showPaint(k, undefined);
      disposeSurface(k.lo);
      k.lo = undefined;
    },
  });
}
const paints: Paint[] = [];
let painting: { k: Paint; size: number; job: Generator<void, SurfaceImages, void> } | null = null;
const PAINT_MS = 6;

function showPaint(k: Paint, t: SurfaceTextures | undefined) {
  const m = k.material;
  m.map = t?.map ?? null;
  m.normalMap = t?.normal ?? null;
  m.roughnessMap = t?.roughness ?? null;
  m.emissiveMap = t?.emissive ?? null;
  m.color.set(t ? 0xffffff : k.body.def.color);
  m.emissive.set(t?.emissive ? 0xffffff : 0x000000);
  m.needsUpdate = true;
  if (t?.clouds && !k.clouds) {
    k.clouds = new THREE.Mesh(
      new THREE.SphereGeometry(1.006, 128, 64),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, transparent: true, depthWrite: false }),
    );
    k.mesh.add(k.clouds);
  }
  if (k.clouds) {
    const cm = k.clouds.material as THREE.MeshStandardMaterial;
    cm.alphaMap = t?.clouds ?? null;
    cm.needsUpdate = true;
    k.clouds.visible = !!t?.clouds;
  }
}

function updatePaints(pxOf: (b: Body) => number) {
  let want: Paint | null = null, wantSize = 0, wantPx = 0;
  const now = performance.now() / 1000;
  for (const k of paints) {
    const px = (k.pri = pxOf(k.body));
    if (k.hi && px < 200) {
      showPaint(k, k.lo);
      disposeSurface(k.hi);
      k.hi = undefined;
      mem.dropped(`paint:${k.body.def.id}`);
    }
    if (k.lo && px < 2) {
      showPaint(k, undefined);
      disposeSurface(k.lo);
      k.lo = undefined;
      mem.dropped(`paintlo:${k.body.def.id}`);
    }
    if (painting?.k === k && px < (painting.size > 1024 ? 250 : 4)) painting = null; // no longer worth finishing
    const size = !k.lo ? (px > 8 ? 1024 : 0) : !k.hi && px > 350 ? 2048 : 0;
    if (size && px > wantPx && now >= (k.retry ?? 0)) [want, wantSize, wantPx] = [k, size, px];
  }
  if (!painting && want) {
    const w: Paint = want;
    paintEntries(w);
    // The budget first (render/membudget.ts): no room, try again in a second.
    if (mem.admit(`${wantSize > 1024 ? 'paint' : 'paintlo'}:${w.body.def.id}`)) painting = { k: w, size: wantSize, job: paintSurface(w.spec, wantSize) };
    else w.retry = now + 1;
  }
  if (!painting) return;
  const end = performance.now() + PAINT_MS;
  while (performance.now() < end) {
    const step = painting.job.next();
    if (!step.done) continue;
    const { k, size } = painting;
    painting = null;
    const tex = surfaceTextures(step.value);
    if (size > 1024) k.hi = tex;
    else k.lo = tex;
    mem.loaded(`${size > 1024 ? 'paint' : 'paintlo'}:${k.body.def.id}`, paintBytes(tex));
    showPaint(k, tex);
    break;
  }
}

/**
 * Globes a ship can land on with generated ground (sim/landings.ts): when one
 * looks big, its sphere is rebuilt finer (render/worldrelief.ts globeJob),
 * pushed in and out by the same coarse field the physics' ground carries
 * (painted globes; photographed ones stay smooth, their relief only near the
 * ground), levelled under its bases, a few milliseconds a frame, and swapped
 * in when done; dropped again when it looks small. Each also has a hole that
 * the close-up terrain patch is drawn in (globeMask), shut until it is used.
 */
interface Relief {
  body: Body;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  mask: ReturnType<typeof globeMask>;
  smooth?: THREE.BufferGeometry;
  relief?: THREE.BufferGeometry;
  /** A height-map body (the Moon, Mars): its relief mesh is loadTerrain's, not rebuilt here; only the hole is used. */
  fixed?: boolean;
  /** Pixels its globe covers in radius (the budget's priority), and no new build before `retry` (s). */
  pri?: number;
  retry?: number;
}
const reliefs = new Map<Body, Relief>();
let reliefJob: { k: Relief; job: Generator<void, THREE.BufferGeometry, void> } | null = null;
const RELIEF_MS = 4;
/** Segments round the relief globe: chords no more than about 5 m below the vertices' level, 768 to 1536 (the Moon's). */
const reliefSegments = (R: number) => Math.min(1536, Math.max(768, 128 * Math.round((Math.PI * Math.sqrt(R / 10)) / 128)));

function updateReliefs(pxOf: (b: Body) => number) {
  let want: Relief | null = null, wantPx = 0;
  const now = performance.now() / 1000;
  // The globes' tone follows their maps (the lift's local mean).
  for (const k of reliefs.values()) (k.material.userData.tone as GlobeTone | undefined)?.sync(k.material);
  for (const k of reliefs.values()) {
    if (k.fixed) continue;
    const px = pxOf(k.body);
    if (reliefJob?.k === k && px < 120) reliefJob = null; // no longer worth finishing
    k.pri = px;
    if (k.relief && px < 120) {
      if (k.smooth) k.mesh.geometry = k.smooth;
      k.relief.dispose();
      k.relief = undefined;
      mem.dropped(`relief:${k.body.def.id}`);
    }
    if (!k.relief && px > 300 && px > wantPx && now >= (k.retry ?? 0)) [want, wantPx] = [k, px];
  }
  if (!reliefJob && want) {
    const w: Relief = want, seg = reliefSegments(w.body.def.radius), id = w.body.def.id;
    if (!mem.entry(`relief:${id}`)) {
      // The budget's entry (render/membudget.ts): under pressure back to the smooth sphere, built again when wanted.
      mem.register({
        name: `relief:${id}`, owner: id, kind: 'relief', bytes: sphereBytes(seg, seg / 2), resident: false, loadAt: 300, priority: () => w.pri ?? 0,
        evict: () => {
          if (reliefJob?.k === w) reliefJob = null;
          if (!w.relief) return;
          if (w.smooth) w.mesh.geometry = w.smooth;
          w.relief.dispose();
          w.relief = undefined;
        },
      });
    }
    if (mem.admit(`relief:${id}`)) reliefJob = { k: w, job: globeJob(w.body.def, sitesOn(id), seg, seg / 2) };
    else w.retry = now + 1;
  }
  if (!reliefJob) return;
  const end = performance.now() + RELIEF_MS;
  while (performance.now() < end) {
    const step = reliefJob.job.next();
    if (!step.done) continue;
    const k = reliefJob.k;
    reliefJob = null;
    k.smooth = k.mesh.geometry;
    k.relief = step.value;
    k.mesh.geometry = step.value;
    mem.loaded(`relief:${k.body.def.id}`, geometryBytes(step.value));
    releaseGeometryAfterUpload(k.mesh, true); // its vertices go once drawn; the index stays (the terrain patch's hole is cut in it)
    break;
  }
}

/** Bring full-size surfaces in for globes that look big, and let them go when they look small. */
function updateSkins(view: (b: Body) => THREE.Object3D) {
  const pxPerRadian = innerHeight / (2 * Math.tan((camera.fov * Math.PI) / 360));
  const pxOf = (b: Body) => {
    const o = view(b);
    return o.visible ? (b.def.radius / Math.max(1, o.position.length())) * pxPerRadian : 0;
  };
  updatePaints(pxOf);
  updateReliefs(pxOf);
  for (const k of rocks) {
    if (k.built) continue;
    const px = (k.body.def.radius / Math.max(1, view(k.body).position.length())) * pxPerRadian;
    if (px < 3) continue;
    const rock = buildRock(k.body.def.id, k.body.def.radius, rockMake(k.body.def)); // loose ice (rock 'I') an uncratered aggregate, as render/ringfield.ts draws the field's pieces
    k.mesh.geometry.dispose();
    k.mesh.geometry = rock.geometry;
    k.material.vertexColors = true;
    k.material.needsUpdate = true;
    k.target.radius = k.body.def.radius * rock.reach; // keeps the camera outside the long end
    k.built = true;
    break; // one a frame is plenty
  }
  const now = performance.now() / 1000;
  for (const k of skins) {
    const R = k.body.def.radius, d = view(k.body).position.length();
    const px = (R / Math.max(1, d)) * pxPerRadian;
    // Once a second: where it will be a few seconds from now at the closing speed seen on screen (warp included), so maps come in ahead.
    const sample = k.prevT === undefined || now - k.prevT >= 1;
    if (sample) {
      k.soon = pixelsSoon(R, d, k.prevD, now - (k.prevT ?? now), pxPerRadian);
      k.prevD = d;
      k.prevT = now;
    }
    const pri = (k.pri = Math.max(px, k.soon ?? 0));
    if (k.loGone && k.lo && pri >= 2 && mem.admit(`lo:${k.name}`)) {
      // The small map back on the GPU from its picture (never released: pixelsOf reads it).
      k.loGone = false;
      k.lo.needsUpdate = true;
      mem.loaded(`lo:${k.name}`);
      if (!k.hi) showSkin(k, k.lo);
    }
    if (pri > SKIN_LOAD && !k.hi && !k.busy && !k.noHi) wantFull(k);
    else if (pri < SKIN_DROP && k.hi && !k.busy) dropFull(k);
    // Tiles (render/planettiles.ts): the eye in the globe's own axes (radius 1; the clouds' shell is 1.004), device pixels a radian.
    if (k.tiles && k.hi && !k.busy) {
      k.mesh.updateWorldMatrix(true, false);
      const e = k.mesh.worldToLocal(tileEye.set(0, 0, 0)).divideScalar(k.slot === 'alphaMap' ? 1.004 : 1);
      k.tiles.update([e.x, e.y, e.z], pxPerRadian * renderer.getPixelRatio(), now, Math.min(0.1, now - (k.frameT ?? now)));
    }
    k.frameT = now;
    // Relief or normal map taken by the budget while the full map stayed: back when there is room.
    if (sample && k.terrain && k.hi && !k.busy) {
      if (!k.relief) void loadTerrain(k);
      else if (k.mesh.geometry !== k.relief) k.mesh.geometry = k.relief;
      if (!k.normal) loadNormal(k);
    }
  }
  if (now - memTickAt >= 1) {
    memTickAt = now;
    memTick();
  }
}

const tileEye = new THREE.Vector3();

// ---------- the graphics memory budget (render/membudget.ts) ----------
let memTickAt = 0, modelsAt = -Infinity;
const FULL_CAPS: PoolCaps = { moving: NEAR_CAP, still: NEAR_STILL_CAP };
/** Once a second: priorities, evictions over budget, the NPC near field's caps; every 5 s the models' sizes (counted, not evicted). */
function memTick() {
  const now = performance.now() / 1000;
  if (now - modelsAt >= 5) {
    modelsAt = now;
    for (const v of views) {
      const b = v.target.body;
      if (b && b.def.kind !== 'station') continue; // globes: their maps are entries of their own
      const name = `model:${v.target.name}`;
      if (!mem.entry(name)) mem.register({ name, owner: b?.def.id ?? 'ship', kind: 'model', bytes: 0, resident: false, loadAt: 0 });
      if (v.object.visible) mem.loaded(name, objectBytes(v.object));
      else mem.dropped(name);
    }
    // The NPC pool: its models share their templates, so count the whole set once.
    const npcs = scene.children.filter((o) => o.name.startsWith('npc-model'));
    if (!mem.entry('pool:npc')) mem.register({ name: 'pool:npc', owner: 'npc', kind: 'pool', bytes: 0, resident: false, loadAt: 0 });
    mem.loaded('pool:npc', objectBytes({ traverse: (f) => npcs.forEach((m) => m.traverse(f)) }));
  }
  mem.tick();
  const caps = poolCaps(mem.used() / mem.budget, nearCaps, FULL_CAPS);
  nearCaps.moving = caps.moving;
  nearCaps.still = caps.still;
}

/** Points round a body's orbit for its line: the whole ellipse, or the stretch of an unbound one within 40 AU of its star. */
function orbitPoints(b: Body): Float32Array {
  const el = b.def.elements!;
  if (el.e >= 1) {
    const span = hyperbolaSpan(el, b.orbitMu, 40 * AU) ?? [el.epoch - 3.15e7, el.epoch + 3.15e7];
    return samplePath(el, b.orbitMu, span[0], span[1], 2048);
  }
  return samplePath(el, b.orbitMu, 0, period(el.a, b.orbitMu), 2048);
}

/** Colour of a body's orbit line. */
const orbitColour = (b: Body) => (b.def.kind === 'planet' ? 0x3f6fa8 : b.def.kind === 'visitor' ? 0x8a8f96 : b.def.kind === 'comet' ? 0x5f7a86 : 0x4d6b60);

function makeView(target: Target): View {
  let spin: THREE.Object3D | null = null;
  let object: THREE.Object3D;
  let orbit: THREE.Line | null = null;
  const body = target.body;
  if (!body) {
    object = buildPacket();
  } else if (body.def.kind === 'station') {
    object = buildStation(body);
  } else if (body.def.kind === 'visitor') {
    object = buildRama(); // render/rama.ts; turned each frame by spinRama
  } else {
    const { def } = body;
    const detail = def.kind === 'planet' || def.kind === 'star' ? 256 : 64;
    const ringData = def.rings ? rings.get(def.id) : undefined;
    const material =
      ringData ? (ringedGlobeMaterial(def, ringData, sunLight) as unknown as THREE.MeshStandardMaterial) // render/rings.ts: node material with the rings' shadow; map and colour slots as a standard one
      : def.kind === 'star'
        ? new THREE.MeshBasicMaterial({ color: def.color })
        : landingRule(def).ground
          // Ground a ship can land on: matte, no specular glint even at grazing views (regolith is not glossy), as the close-up patch is drawn (render/grounddetail.ts).
          ? new THREE.MeshPhysicalMaterial({ color: def.color, roughness: 1, metalness: 0, specularIntensity: 0 })
          : new THREE.MeshStandardMaterial({ color: def.color, roughness: 1, metalness: 0 });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(1, detail, detail / 2), material);
    sphere.rotation.x = Math.PI / 2; // poles along +z; rotation.y then turns it about its axis
    sphere.scale.set(def.radius, def.polar ?? def.radius, def.radius); // oblate when it has a polar radius (Saturn)
    spin = sphere;
    // The globe's vertices go once drawn (render/release.ts); the index stays (the terrain patch's hole is cut in it). Not
    // for the lumpy rocks, whose sphere is thrown away for their shape.
    if (!isRock(def.id, def.kind, def.radius)) releaseGeometryAfterUpload(sphere, true);
    object = new THREE.Group().add(sphere);
    object.rotation.set(((def.tilt ?? 0) * Math.PI) / 180, 0, ((def.node ?? 0) * Math.PI) / 180, 'ZXY'); // Rz(node) Rx(tilt), as sim/surface.ts bodyFrame
    if (isRock(def.id, def.kind, def.radius)) {
      // A lumpy shape, made the first time the body is big enough on screen to tell.
      rocks.push({ body, mesh: sphere, material: material as THREE.MeshStandardMaterial, target });
    } else {
      // Photographic surface map, if one has been installed; otherwise one painted from noise, if it has a known make-up.
      const spec = surfaceFor(def);
      if (spec) paints.push({ body, mesh: sphere, material: material as THREE.MeshStandardMaterial, spec });
      else if (!/^s\d/.test(def.id)) addSkin({ body, mesh: sphere, material, slot: 'map', name: def.id, terrain: usesHeightMap(def) });
      // A world a ship can land on with generated ground: a finer globe when close, and a hole for the terrain patch.
      if (landingRule(def).ground && !usesHeightMap(def)) {
        const m = material as THREE.MeshStandardMaterial;
        reliefs.set(body, { body, mesh: sphere, material: m, mask: globeMask(m, sphere) });
        // The globe's tone as the patch's (render/groundtone.ts); under a thick air the same haze as the patch (render/groundcover.ts; none from outside the air).
        m.userData.tone = globeTone(def.radius, groundCover(def) ? GROUND_FLOOR : 0);
        m.userData.hazed = hazedGround(def);
        globePhotometry(m, def);
        composeGlobe(m);
      } else if (landingRule(def).ground && usesHeightMap(def)) {
        // A height-map body (the Moon, Mars): its relief is loadTerrain's; the close-up patch is drawn in a hole in it as on the generated worlds.
        const m = material as THREE.MeshStandardMaterial;
        reliefs.set(body, { body, mesh: sphere, material: m, mask: globeMask(m, sphere), fixed: true });
        m.userData.tone = globeTone(def.radius, groundCover(def) ? GROUND_FLOOR : 0);
        m.userData.hazed = hazedGround(def);
        globePhotometry(m, def);
        composeGlobe(m);
      }
    }
    if (def.id === 'earth') {
      const clouds = new THREE.Mesh(
        new THREE.SphereGeometry(1.004, 128, 64),
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, transparent: true, depthWrite: false }),
      );
      clouds.visible = false;
      sphere.add(clouds);
      addSkin({ body, mesh: clouds, material: clouds.material, slot: 'alphaMap', name: 'earth_clouds', terrain: false });
    }
    if (ringData) object.add(buildRingDisc(def, ringData, sunLight, discFade(def.id))); // render/rings.ts: real profile, lit and shadowed; fades out near the ring plane, where render/ringfield.ts's haze takes over
  }
  if (body?.parent) {
    orbit = makeLine(orbitPoints(body), orbitColour(body), 0.6);
    scene.add(orbit);
  }
  scene.add(object);
  const label = makeLabel(target.name, target.kind);
  label.addEventListener('click', () => setFocus(target));
  return { target, object, orbit, label, spin, screen: { x: 0, y: 0, visible: false } };
}
const views: View[] = targets.map(makeView);
// Winged flight test craft (src/wingtest.ts; docs/wings.md W0-W2): space.wings. Not saved; caps the warp while she flies.
/** The test craft's target, while she exists (the view looks at her in her ground's axes, with the close ground under her). */
let wingTarget: Target | null = null;
/** Put the eye behind and a little above her, horizon level, on the next frame (set when the view is put on her). */
let wingLook = false;
const wingTest = createWingTest({
  sys,
  now: () => state.t,
  here: () => (cross.ship ? null : { body: ship.parent, r: ship.r }),
  ground: (b) => groundFor(b),
  attach: (name, object, pos) => {
    const target: Target = { name, kind: 'ship', radius: 15, pos, body: null };
    wingTarget = target;
    scene.add(object);
    const label = makeLabel(name, 'ship');
    label.addEventListener('click', () => setFocus(target));
    const view: View = { target, object, orbit: null, label, spin: null, screen: { x: 0, y: 0, visible: false } };
    views.push(view);
    targets.push(target);
    return {
      focus: () => { setFocus(target); wingLook = true; },
      remove: () => {
        if (state.focus === target) setFocus(shipTarget);
        if (wingTarget === target) wingTarget = null;
        views.splice(views.indexOf(view), 1);
        targets.splice(targets.indexOf(target), 1);
        scene.remove(object);
        label.remove();
      },
    };
  },
});
const viewOfBody = new Map(views.filter((v) => v.target.body).map((v) => [v.target.body!, v]));
const shipView = views[views.length - 1];
// The main drive's exhaust (render/plume.ts), in place of the model's 'plume' cone; and fx dressing:
// the stars' glare and HDR globes, limb glow on worlds with air.
const plume = attachExhaust(shipView.object, 'packet');
const plumeUp = new THREE.Vector3(), plumeGround = new THREE.Vector3();
for (const v of views) {
  const d = v.target.body?.def;
  if (d?.kind === 'star') fx.dressStar(v.object, d.radius);
  else if (d) fx.dressAtmosphere(v.object, limbOf(d), d.radius);
}
const rcs = buildRcs(); // manoeuvring-thruster gas puffs, in the hull's design units
shipView.object.add(rcs.group);
// Fittings placed in metres (the hull itself is modelled in design units).
const fittings = new THREE.Group();
fittings.scale.setScalar(1 / PACKET_SCALE);
shipView.object.add(fittings);
{
  // The ship's own docking collar, at the tip of the nose.
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(3.2, 0.22, 10, 40), // a slim bare-metal capture ring: the model now carries the collar's own detail
    new THREE.MeshStandardMaterial({ color: 0x8d9197, roughness: 0.45, metalness: 0.85 }),
  );
  ring.rotation.y = Math.PI / 2;
  ring.position.set(SHIP_PORT.pos.x - 0.4, SHIP_PORT.pos.y, SHIP_PORT.pos.z);
  fittings.add(ring);
}
// Docking floodlights: a pair beside the port, shining straight out along its axis.
const floods = new THREE.Group();
const FLOOD_POWER = 5000;
const lamps: THREE.SpotLight[] = [], lenses: THREE.Mesh[] = [];
for (const y of [-2.4, 2.4]) {
  const lamp = new THREE.SpotLight(0xfff2dc, FLOOD_POWER, 0, 0.6, 0.6, 2);
  lamp.position.set(SHIP_PORT.pos.x, SHIP_PORT.pos.y + y, SHIP_PORT.pos.z);
  lamp.target.position.set(SHIP_PORT.pos.x + 100, SHIP_PORT.pos.y + y * 0.5, SHIP_PORT.pos.z);
  const lens = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 8), new THREE.MeshBasicMaterial({ color: 0xfff2dc }));
  lens.position.copy(lamp.position).x -= 1;
  lamp.intensity = 0;
  lens.visible = false;
  lamps.push(lamp);
  lenses.push(lens);
  floods.add(lamp, lamp.target, lens);
}
fittings.add(floods);
for (const lamp of lamps) fx.addBeam(lamp, 40); // fx: a faint beam near each lamp, and a glow on its lens
for (const lens of lenses) fx.addGlow(lens, 0xfff2dc, { size: 3, minPx: 2, maxDist: 20e3, brightness: 5 });
// Running lights: red to port, green to starboard, white at the stern (with fx glows; the white one strobes).
for (const [color, x, y, z] of [[0xff3020, 0, 12.2, 0], [0x30ff60, 0, -12.2, 0], [0xffffff, -44, 0, 9.5]] as const) {
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.35, 10, 8), new THREE.MeshBasicMaterial({ color }));
  light.position.set(x, y, z);
  fittings.add(light);
  fx.addGlow(light, color, { size: 2.5, minPx: 1.5, maxDist: 30e3, brightness: 3, blink: color === 0xffffff ? 1.3 : 0 });
}

// The view out of the docking port, and the small outside view shown with it.
const insetCam = new THREE.PerspectiveCamera(50, 1.5, 0.5, 1e14);
insetCam.up.set(0, 0, 1);
const INSET = { w: 330, h: 220, left: 14, bottom: 52 };
// Camera axes in ship terms: it looks along the nose (-Z = ship +x), with ship up as up.
const PORT_LOOK = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0)),
);
const portEye = new THREE.Vector3();
// Backdrop for the inset, since it is drawn over the main picture.
const insetBack = new THREE.Mesh(
  new THREE.SphereGeometry(6e13, 16, 8),
  new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide, depthWrite: false }),
);
insetBack.visible = false;
insetBack.renderOrder = -10;
scene.add(insetBack);
const insetFrame = document.getElementById('inset')!;
const reticle = document.getElementById('reticle')!;
Object.assign(insetFrame.style, { width: `${INSET.w}px`, height: `${INSET.h}px`, left: `${INSET.left}px`, bottom: `${INSET.bottom}px` });

// ---- Flight between stars ----
// A carrier that has got under way is flown as a Starship: a real place and
// velocity, pushed by its drive. The solar system's own bookkeeping still has
// it (and whatever is berthed on it) in its parking orbit, so those are drawn
// displaced by `off`, and the view is kept fixed to the carrier's hull: when
// she swings round, it is the rest of the universe that is drawn turned.
const B0 = { x: -1, y: 0, z: 0 }; // which way a parked carrier's bow points
const cross = {
  ship: null as Starship | null,
  carrier: null as Body | null,
  /** Where she really is, less where the bookkeeping has her, m. */
  off: { x: 0, y: 0, z: 0 },
  /** The star being made for, or lying off; null otherwise. */
  star: null as Star | null,
  starPos: { x: 0, y: 0, z: 0 },
  status: '',
  wasArrived: false,
  /** Which way the bow pointed when she left: the frame the view stays fixed to. */
  bow0: { ...B0 },
  /** The star system whose star her position is counted from. */
  frame: null as unknown as Sys,
  /** The system she is making for; 1 = on the way to its edge, 2 = coming in to her orbit there. */
  dest: null as Sys | null,
  phase: 0,
  cruise: 1,
  berth: null as Berth | null,
};

/** A star and what goes round it. Its bodies are placed from their own star; `origin` is where that star is from the Sun. */
interface Sys {
  star: Star | null;
  name: string;
  lum: number;
  origin: Vec3;
  root: Body;
  /** Where a ship arriving from another star takes up orbit. */
  park: { parent: Body; a: number };
  /** What pulls on a ship here. */
  pullers: Body[];
}
/** An orbit to arrive into. */
interface Berth { parent: Body; el: Elements }
const rootOf = (b: Body) => {
  while (b.parent) b = b.parent;
  return b;
};
const pullersIn = (root: Body) => sys.bodies.filter((b) => b.def.mu > 0 && (b.def.kind === 'star' || b.def.kind === 'planet') && rootOf(b) === root);
const SOLSYS: Sys = { star: null, name: 'Sol', lum: 1, origin: vec3(), root: sys.get('sun'), park: { parent: sys.get('earth'), a: 1.2e8 }, pullers: pullersIn(sys.get('sun')) };
const systems: Sys[] = [SOLSYS];
const sysOf = (b: Body) => {
  const r = rootOf(b);
  return systems.find((S) => S.root === r) ?? SOLSYS;
};
/** The system the ship is in (when not between stars). */
const here = () => sysOf(ship.parent);
cross.frame = SOLSYS;

// ---------- trade (src/sim/trade.ts; the panel is src/ui/trade.ts) ----------
/** The economy: markets, credits and the hold. Replaced when a save is loaded. */
let econ = createEconomy();
/** The ships owned (src/sim/fleet.ts): `ship` is the one flown; her class sets her drive, tanks, legs and port (src/sim/shipclass.ts). */
const fleet = new Fleet(ship, () => econ.account, (id) => bodyById(id)); // (a boulder is brought into the world if a ship is at one)
const flownClass = () => SHIP_CLASSES[fleet.current.cls];
// Hands (sim/fleet.ts signOn): signed on where a ship lies with a market, the station she is docked at
// (riding a docked host's cradle counts) or the base she stands at; the fee per hand is the port's (sim/trade.ts signOnFee).
fleet.portOf = (fs) => {
  const st = fleet.stationOf(fs);
  if (st) return isVisitor(st) || !econ.sites.has(st.def.id) ? null : { id: st.def.id, name: st.def.name };
  if (fs === fleet.current) {
    const m = ship.landed ? landedMarket() : null;
    return m && econ.sites.has(m.id) ? { id: m.id, name: m.name } : null;
  }
  const L = fs.ship.landed;
  if (!L || L.clamped || L.deck) return null;
  const site = baseAt(L.lat, L.lon, L.body, sitesOn(L.body));
  return site && econ.sites.has(site.id) ? { id: site.id, name: site.name } : null;
};
fleet.feeAt = (id) => signOnFee(econ, id);
/**
 * The flown ship short of hands, docked or standing on the ground: why she
 * cannot leave (sim/fleet.ts crewShort: sign on more at station services), or
 * null. Undocking, lifting off, launching and the autopilots all ask it.
 */
function crewHold(): string | null {
  if (ship.crashed || !(ship.docked || (ship.landed && !ship.landed.clamped))) return null;
  return fleet.crewShort(fleet.current);
}

// ---------- the gig: a winged craft of the fleet (src/gigflight.ts; docs/wings.md W3-W4) ----------
/** A ship class's wings (sim/wing.ts), or null for the rocket ships. */
const wingsOf = (cls: ClassId) => { const w = SHIP_CLASSES[cls].wings; return w ? WING_CLASSES[w] ?? null : null; };
/** The strip at a site, on its world (sim/strips.ts), or null. */
function stripAt(site: SurfaceSite): Strip | null {
  if (!sys.has(site.body)) return null;
  return stripFor(site, sys.get(site.body).def);
}
/** What her wheels stand on: a strip, a base's apron or a float's deck is paved; elsewhere the world's own ground. */
function gigFooting(surf: Body, lat: number, lon: number): { footing: Footing; smooth: boolean; refuse?: string | null } {
  const deck = deckOf(surf);
  if (deck) {
    const g = deckGroundOf(deck, surf.def.radius)(lat, lon);
    return g > surf.def.radius + 1 ? { footing: 'paved', smooth: true } : { footing: 'rock', smooth: false, refuse: `${surf.def.name}'s own surface, far below the decks` };
  }
  const sites = sitesOn(surf.def.id);
  const base = baseAt(lat, lon, surf.def.id, sites);
  if (base) {
    const st = stripAt(base);
    if (st && onStrip(st, base, lat, lon)) return { footing: 'paved', smooth: true };
  }
  const info = surfaceInfo(surf.def)?.(lat, lon);
  if (!info) return { footing: 'rock', smooth: false };
  if (info.apron) return { footing: 'paved', smooth: true };
  return { footing: info.material, smooth: false };
}
const gig = createGig({
  ship,
  wings: () => wingsOf(fleet.current.cls),
  now: () => state.t,
  ground: (b) => groundFor(b),
  footing: gigFooting,
  loadKg: () => fleet.loadOf(fleet.current) * 1000,
  say: (text, ms) => say(text, ms),
});
/** Market sites of each generated system made so far, to add again to an economy restored from a save. */
const tradeSites: StationSite[][] = [];
/** Every well made so far, by its head's site id (registerWells, docs/oceans.md). */
const wells = new Map<string, Well>();
// Sol's generated surface bases (Mars, Ceres, Callisto; Midbay Hard is the Moon's own): known to the
// landing code, and markets like the stations.
{
  const solSites = systemSites({ defs: SOL });
  registerSites(solSites);
  const markets: StationSite[] = solSites.map((s) => siteMarket(s, SOL));
  markets.push(...registerWells(solSites, SOL));
  tradeSites.push(markets);
  addSites(econ, markets);
}
// Floating stations (sim/aerostat.ts): markets like the stations' (sim/trade.ts SOL_TABLE).
{
  const markets: StationSite[] = floats.map((f) => ({ id: f.def.id, name: f.def.name, system: 'sol', distancePc: 0, parent: SOL.find((d) => d.id === f.body), carrier: false }));
  tradeSites.push(markets);
  addSites(econ, markets);
}

// ---------- other ships (sim/traffic.ts, render/traffic.ts; docs/npcs.md stage N1) ----------
// About 400 ships on timetables round Sol's stations, bases and workings: their
// departures and arrivals move the markets (in time order, whatever the warp),
// and the ones under way near the camera's focus are labelled, burning drives
// glinting anywhere. Only while the player is in Sol; back after a long
// absence, the queue starts again rather than replaying years.
const traffic = new Traffic({ sys, ports: solPorts(sys, knownSites()), econ: () => econ, t: state.t });
const trafficView = createTrafficView({
  traffic, scene, layer: labelLayer, pick: (s) => focusNpc(s), near: () => nearField.ships(),
  damage: (s, model) => { // a struck ship's marks on her model (render/damageskin.ts), and her pieces and venting (render/damagefx.ts)
    const l = loose.get(s);
    if (!l) return null;
    if (model) npcFxSeen.push({ s, model });
    return { marks: l.marks, parts: l.parts };
  },
});
// Stage N2 (sim/nearfield.ts): ships within a few hundred km fly real port tracks, at real ports and pads;
// traffic.where places them there. The models read nearField.ships() (position, attitude, drive).
const nearField = new NearField(traffic);
/** Ships off their timetables (stage P2, sim/npcloose.ts): fired on, they fled or drift disabled. */
const loose = new LooseShips(traffic, (id) => { try { return sys.get(id); } catch { return null; } });
let nearT = state.t;
/** The camera can follow one of them: this target is moved to her each frame. */
const npcTarget: Target = { name: '', kind: 'ship', radius: 100, pos: vec3(), body: null };
let npcFocus: NpcShip | null = null;
const inSol = () => here() === SOLSYS && !cross.ship;
function focusNpc(s: NpcShip) {
  npcFocus = s;
  npcTarget.name = npcLabel(s);
  npcTarget.radius = Math.max(50, NPC_CLASSES[s.cls].length / 2);
  trafficView.position(s, state.t, npcTarget.pos);
  setFocus(npcTarget);
  // Near the camera already (at a port, its moorings or pads): close in on her; else from far enough to find her.
  const near = Math.hypot(npcTarget.pos.x - camPos.x, npcTarget.pos.y - camPos.y, npcTarget.pos.z - camPos.z) < 300e3;
  state.dist = near ? Math.max(200, 6 * npcTarget.radius) : 2e6;
}
/** While the camera is on another ship: a button to fly to her. */
const npcGo = document.getElementById('npcgo') as HTMLButtonElement;
npcGo.addEventListener('click', () => { if (npcFocus) say(flyToNpc(npcFocus.id), 7000); });
let npcGoFor: NpcShip | null = null;
function npcGoTick(): void {
  const s = npcFocus && state.focus === npcTarget && inSol() ? npcFocus : null;
  if (s === npcGoFor) return;
  npcGoFor = s;
  npcGo.style.display = s ? 'block' : 'none';
  if (s) npcGo.textContent = `Go to ${npcLabel(s)}`;
}
function trafficTick() {
  if (npcFocus && (state.focus !== npcTarget || !inSol())) {
    if (state.focus === npcTarget) setFocus(shipTarget);
    npcFocus = null;
  }
  if (!inSol()) return;
  // 0.4 ms a frame; more if far behind (just back in Sol, or a slow frame at the top warp).
  traffic.advance(state.t, traffic.lag(state.t) > 30 * 86400 ? 1.5 : 0.4);
  nearTick();
  if (npcFocus) trafficView.position(npcFocus, state.t, npcTarget.pos);
  npcGoTick();
}
/** The near field: the player's whereabouts, and her port while docked or docking. */
function nearTick() {
  const dt = state.t - nearT;
  nearT = state.t;
  nearField.on = inSol();
  if (!(docking instanceof DockPilot) && !portChoice) nearField.releasePilot(); // (a port booked from the Port menu is held)
  // Her pad at a base: held for her from the landing's start until she lifts off (no NPC is given it meanwhile).
  nearField.setPadClaim(inSol() ? playerPadClaim() : null, state.t);
  if (!nearField.on) return nearField.update(state.t, dt, { pos: shipTarget.pos, vel: vec3(), parent: ship.parent, docked: null, landed: false }, null);
  const st = ship.docked?.station;
  let docked: { station: string; port: number } | null = null;
  if (st && st.def.kind === 'station') docked = { station: st.def.id, port: stationPorts(st).indexOf(approach(ship, st).port) };
  const p = ship.parent;
  nearField.update(state.t, dt, {
    pos: shipTarget.pos, vel: vec3(p.vel.x + ship.v.x, p.vel.y + ship.v.y, p.vel.z + ship.v.z), parent: ship.parent, docked, landed: !!ship.landed,
  }, state.focus === shipTarget ? null : state.focus.pos);
}
/** The arrivals and departures board for a port, one line each. */
function trafficBoard(id: string, limit = 10): string[] {
  return traffic.board(id, state.t, { limit }).map((l) => {
    const when = fmtDuration(Math.max(0, l.t - state.t));
    const what = l.kind === 'inbound' ? `from ${l.other.name}, due in ${when}` : l.kind === 'in port' ? `sails for ${l.other.name} in ${when}` : `sailed for ${l.other.name}, due there in ${when}`;
    const cargo = l.cargo.slice(0, 3).map((c) => {
      const g = GOODS.find((x) => x.id === c.good)!;
      return `${Math.round(c.units * g.unitMass).toLocaleString('en-GB')} t ${g.name.toLowerCase()}`;
    });
    return `${l.kind === 'inbound' ? 'In ' : l.kind === 'in port' ? 'Out' : 'Off'}  ${npcLabel(l.ship)} (${LINE_NAMES[l.ship.line]}) ${what}${cargo.length ? `: ${cargo.join(', ')}` : ''}`;
  });
}

// The contacts panel (key 7; sim/contacts.ts, ui/contacts.ts): other ships as the flown ship sees them, light-time and all.
const observer: Observer = { p: shipTarget.pos, v: vec3() };
function observe(): Observer {
  let root = ship.parent;
  while (root.parent) root = root.parent;
  stateIn(ship.parent, root, state.t, vec3(), observer.v);
  observer.v.x += ship.v.x; observer.v.y += ship.v.y; observer.v.z += ship.v.z;
  // Damaged sensors see less far (sim/damage.ts sensorFactor); sound ones see all of Sol.
  const share = sensorFactor(ship.parts);
  observer.range = share < 1 ? sensorRange(share) : undefined;
  return observer;
}
function homePort(): string | null {
  const id = ship.docked?.station.def.id ?? landedMarket()?.id;
  if (id && traffic.ports.some((p) => p.id === id)) return id;
  let best: string | null = null, bd = Infinity;
  for (const p of traffic.ports) {
    if (p.kind === 'site') continue;
    const b = p.body.pos, d = Math.hypot(b.x - shipTarget.pos.x, b.y - shipTarget.pos.y, b.z - shipTarget.pos.z);
    if (d < bd) { bd = d; best = p.id; }
  }
  return best;
}
// ---------- the autopilot to another ship (sim/npcmeet.ts): from the contacts panel's Go, or space.npc.fly ----------
/** The ship being gone to: on a rendezvous (the autopilot's target is her stand-in) or to the port she lies at or is bound for. */
let npcChase: { id: string; goal: NpcGoal['kind']; port: string | null } | null = null;
/** Holding station beside her: her stand-in is re-fitted now and then, as thruster work would keep the two together. */
let npcHold: { id: string; next: number } | null = null;
let npcRecheck = 0;
const npcPortWords = (p: { kind: string; name: string }) => (p.kind === 'station' ? `docked at ${p.name}` : p.kind === 'surface' ? `landed at ${p.name}` : `at the workings, ${p.name}`);
/** What she is doing in port now (sim/inport.ts: docked, at moorings near, approaching, ...), the long form with her mooring and call-in. */
function npcInPort(s: NpcShip, long = false): string | null {
  const ip = inPort(traffic, nearField.harbours, s, state.t);
  if (!ip) return null;
  return long ? inPortLong(ip, state.t, (d) => fmtDuration(d)) : inPortShort(ip);
}
/** Meeting a ship in a station's roads (sim/nearhop.ts): over to the station first if far, then a hop beside her, then holding there. */
let npcMeet: { id: string; port: string; stage: 'station' | 'hop' | 'hold'; meet: RoadsMeet | null } | null = null;

/** Send the flown ship to NPC ship `id`: a rendezvous if she coasts in this sphere, else the port she lies at or is bound for. */
function flyToNpc(id: string, mode: PlanMode = 'now'): string {
  const s = traffic.byId(id) ?? traffic.ships.find((x) => x.name === id);
  if (!s) return `No ship ${id}`;
  const name = npcLabel(s);
  if (!inSol()) return say('Other ships are known only in Sol'), 'Not in Sol';
  if (ship.clampedTo) return say('Clamped to a rock: let go first (u)'), 'Clamped';
  const held = clampHoldNote();
  if (held) return say(held, 10000), held;
  if (ship.burn) return say('Burning: wait for the burn to finish'), 'Burning';
  const short = crewHold();
  if (short) return say(short, 9000), short;
  if (ship.landed) {
    const m = climbToOrbit();
    if (!surface) return m;
    afterClimb = { id: NPC_BODY_PREFIX + s.id, mode, arrival: {} };
    return say(`Climbing to orbit, then on to ${name}`, 6000), m;
  }
  const g = npcGoal(traffic, s, state.t, ship.parent);
  npcHold = null;
  npcMeet = null;
  const free = () => {
    if (ship.docked) undock(ship);
    stopDocking();
    stopSurface();
    flight.on = false;
    ship.setFree(false);
    if (ship.free) return say('On a path into the ground: climb to orbit first (3)'), false;
    ship.nodes = [];
    ship.armed = false;
    return true;
  };
  const when = (t: number) => (Number.isFinite(t) ? fmtDuration(Math.max(0, t - state.t)) : 'no time set');
  if (g.kind === 'orbit') {
    if (!free()) return 'Into the ground';
    npcChase = { id: s.id, goal: 'orbit', port: null };
    Object.assign(auto, { target: g.body, mode, legs: 0, status: 'Plotting…', arrival: npcArrival(g) });
    const m = g.to ? `Autopilot: to ${name}, coasting for ${g.to.name} (arrives in ${when(g.arrive)}). Planned on her published timetable, not on where she is seen` : `Autopilot: to ${name}, off her timetable${traffic.loose?.attitude(s, state.t)?.phase ? ` (${traffic.loose.attitude(s, state.t)!.phase})` : ''}: planned on her orbit now`;
    return say(m, 8000), m;
  }
  if (g.kind === 'moored') return npcMooredGo(s, g, mode, free);
  const port = g.port;
  const why = g.kind === 'port'
    ? `${name} is ${g.at ? inPortLong(g.at, state.t, when) : npcPortWords(port)}${g.to && Number.isFinite(g.sails) ? `; sails for ${g.to.name} in ${when(g.sails)}` : ''}`
    : `Meeting ${name} at ${port.name} on arrival in ${when(g.arrive)}: ${arrivalWhy(g)}`;
  if (npcChase?.id === s.id && npcChase.goal === g.kind && npcChase.port === port.id && auto.target) return why; // already on the way
  npcChase = { id: s.id, goal: g.kind, port: port.id };
  if (port.kind === 'surface') {
    const site = knownSites().find((x) => x.id === port.id);
    if (!site) return say(`${port.name} is not a known site`), 'Unknown site';
    goToSite(site, mode);
  } else if (port.kind === 'site') {
    // The workings: down beside the diggings, as beside one of your own ships on the ground.
    const dLat = ((BESIDE_PORT / port.ground) * 180) / Math.PI;
    const lat = port.lat + (port.lat + dLat > 89 ? -dLat : dLat);
    if (ship.parent === port.body) { landAt(lat, port.lon); return say(why, 8000), why; }
    if (!free()) return 'Into the ground';
    Object.assign(auto, { target: port.body, mode, legs: 0, status: 'Plotting…', arrival: { altitude: descentFor(port.body, port.ground, ship.accel).orbit, landAt: { lat, lon: port.lon } } });
  } else {
    if (!free()) return 'Into the ground';
    Object.assign(auto, { target: port.body, mode, legs: 0, status: 'Plotting…', arrival: { standoff: 1000 } });
  }
  return say(why, 9000), why;
}
/**
 * Go to a ship in a station's roads (at her mooring, or on her way to it): far off, the autopilot to the station
 * first (npcMeetTick then hops on); within HOP_RANGE, a hop to a point beside her clear of every station, then hold there.
 */
function npcMooredGo(s: NpcShip, g: NpcGoal & { kind: 'moored' }, mode: PlanMode, free: () => boolean): string {
  const name = npcLabel(s), st = g.port.body;
  const where = inPortLong(g.at, state.t, (d) => fmtDuration(d));
  const S = stationState(st, state.t);
  const near = ship.parent === st.parent && Math.hypot(ship.r.x - S.r.x, ship.r.y - S.r.y, ship.r.z - S.r.z) < HOP_RANGE;
  if (!near) {
    if (!free()) return 'Into the ground';
    npcChase = { id: s.id, goal: 'moored', port: g.port.id };
    npcMeet = { id: s.id, port: g.port.id, stage: 'station', meet: null };
    Object.assign(auto, { target: st, mode, legs: 0, status: 'Plotting…', arrival: { standoff: 2000 } });
    const m = `${name} is ${where}. Autopilot: to ${g.port.name}, then over to her`;
    return say(m, 9000), m;
  }
  if (!free()) return 'Into the ground';
  const t0 = state.t;
  const why: string[] = [];
  const meet = RoadsMeet.plan(ship, g, t0, hopObstacles(s.id), why);
  if (!meet) {
    npcChase = null;
    const near = why.map((w) => /: (.+) at \d+ s/.exec(w)?.[1]).find((x) => x && x !== 'undefined');
    const m = `${name} is ${where}. No clear way to her round ${g.port.name}${near ? ` (${near} in the way)` : ''} found: holding off`;
    return say(m, 9000), m;
  }
  const hop = meet.hop;
  npcChase = { id: s.id, goal: 'moored', port: g.port.id };
  npcMeet = { id: s.id, port: g.port.id, stage: 'hop', meet };
  auto.target = null;
  auto.status = `Over to ${name}`;
  meet.start(ship);
  const m = `${name} is ${where}. Over to her: ${hop.nodes.length} burns, ${hop.dv.toFixed(1)} m/s, there in ${fmtDuration(hop.t2 - t0)}${hop.via ? `, round ${g.port.name}` : ''}; keeping ${NPC_STANDOFF} m off her`;
  return say(m, 9000), m;
}
/**
 * Other ships a hop in a station's roads keeps clear of (sim/nearhop.ts Obstacle): ships the near field shows lying
 * still (moving with their station), and your own (docked ones with their station, others coasting; wrecks too).
 * Not `skip` (the ship being met). Ships moving on port tracks keep clear of her themselves (nearfield.ts).
 */
function hopObstacles(skip: string): HopObstacle[] {
  const P = ship.parent, t = state.t, out: HopObstacle[] = [];
  const stationNear = (r: Vec3) => {
    for (const st of stationsRound(P)) { const S = stationState(st, t); if (Math.hypot(r.x - S.r.x, r.y - S.r.y, r.z - S.r.z) < 25e3) return st; }
    return null;
  };
  const near = (r: Vec3) => Math.hypot(r.x - ship.r.x, r.y - ship.r.y, r.z - ship.r.z) < 60e3;
  if (inSol() && nearField.on) for (const n of nearField.ships()) {
    if (n.id === skip || !n.still) continue;
    const r = vec3(n.pos.x - P.pos.x, n.pos.y - P.pos.y, n.pos.z - P.pos.z), st = stationNear(r);
    if (near(r) && st) out.push({ name: npcLabel(n.ship), reach: hullReach(hullFor(n.ship.cls)), at: stillBeside(st, r, t) });
  }
  for (const fs of fleet.ships) {
    const o = fs.ship;
    if (fs === fleet.current || fs.carriedBy || fs.tow || o.parent !== P) continue;
    const r = vec3(o.r.x, o.r.y, o.r.z);
    if (!near(r)) continue;
    const st = o.docked ? o.docked.station : null;
    out.push({ name: fs.name, reach: hullReach(fleet.hullOf(fs)), at: st && st.parent === P ? stillBeside(st, r, t) : coasting(P, r, vec3(o.v.x, o.v.y, o.v.z), t) });
  }
  return out;
}
/**
 * Meeting a ship in the roads, once a frame before the ship is moved on to state.t (sim/roadsmeet.ts): from the
 * station hop on; fly the hop's burns; then keep beside her, exactly at any warp; let go, saying why, when she moves.
 */
function npcMeetTick(): void {
  if (!npcMeet) return;
  const s = traffic.byId(npcMeet.id);
  const end = (why: string | null) => { if (why) { say(why, 9000); auto.status = why; } npcMeet = null; npcChase = null; };
  if (!s || !inSol()) return end(null);
  if (npcMeet.stage === 'station') {
    if (auto.target || ship.burn || ship.nodes.length || docking || surface) return;
    // The autopilot has stopped: arrived beside the station (hop on), or was stopped far off (let go).
    const st = traffic.ports.find((p) => p.id === npcMeet!.port)?.body ?? null;
    const S = st ? stationState(st, state.t) : null;
    const near = !!st && !!S && ship.parent === st.parent && Math.hypot(ship.r.x - S.r.x, ship.r.y - S.r.y, ship.r.z - S.r.z) < HOP_RANGE;
    npcMeet = null;
    if (near) flyToNpc(s.id, auto.mode);
    else npcChase = null;
    return;
  }
  const meet = npcMeet.meet!;
  // Flown otherwise: another course, docking, landing, hand control, or (holding) a burn of your own.
  if (flight.on) return end(`No longer going to ${npcLabel(s)}: hand control has her (a knock, or r)`);
  if (auto.target || docking || surface || ship.landed || ship.crashed) return end(`No longer going to ${npcLabel(s)}: she is flown otherwise`);
  // Free flight (eased off a touch) never lights a planned burn: back on rails, or say why not.
  if (ship.free) { ship.setFree(false); if (ship.free) return end(`No longer going to ${npcLabel(s)}: she is in free flight`); }
  if (meet.stage === 'hold' && (ship.burn || ship.nodes.length)) return end(`Holding beside ${npcLabel(s)} ends: a burn of your own`);
  const r = meet.tick(traffic, nearField.harbours, ship, state.t, npcLabel(s), (d) => fmtDuration(d));
  npcMeet.stage = meet.stage;
  if (r.end) return end(r.why ?? null);
  auto.status = r.status ?? auto.status;
}
/**
 * Station clearance (sim/nearhop.ts) for a leg the autopilot planned to another ship (or one of your own):
 * a course that would pass through a station is not flown. Near the station, first a hop out to a clear point
 * on her side of it; else hold off and say so. True: the leg may be flown.
 */
function legClearOfStations(nodes: ManeuverNode[]): boolean {
  if (!nodes.length || !auto.target) return true;
  const P = ship.parent;
  if (!stationsRound(P).length) return true;
  const last = nodes[nodes.length - 1];
  const tEnd = last.t + nodeMagnitude(last) / Math.max(1e-6, ship.accelNow) + 1800;
  const c = courseClearance(predictFrom({ parent: P, el: ship.el, t: ship.t }, nodes, ship.accelNow), P, tEnd);
  if (c.ok) return true;
  const st = c.station!, name = auto.target.def.name;
  const S = stationState(st, state.t);
  const here = vec3(ship.r.x - S.r.x, ship.r.y - S.r.y, ship.r.z - S.r.z);
  if (Math.hypot(here.x, here.y, here.z) < HOP_RANGE && auto.legs < 12) {
    // Out to a point beside the station on the side she is going (her stand-in's side), then plan again from there.
    const T = auto.target.parent === P ? vec3(auto.target.relPos.x - S.r.x, auto.target.relPos.y - S.r.y, auto.target.relPos.z - S.r.z) : here;
    const up = vec3(S.r.y * S.v.z - S.r.z * S.v.y, S.r.z * S.v.x - S.r.x * S.v.z, S.r.x * S.v.y - S.r.y * S.v.x);
    const R = stationReach(st) + STATION_MARGIN + 3000;
    for (const d of [T, here, up, vec3(-up.x, -up.y, -up.z)]) {
      if (!(Math.hypot(d.x, d.y, d.z) > 0)) continue;
      const hop = planRoadsHop({ P, r0: vec3(ship.r.x, ship.r.y, ship.r.z), v0: vec3(ship.v.x, ship.v.y, ship.v.z), t0: state.t, accel: ship.accelNow, station: st, goal: besideStation(st, d, R), obstacles: hopObstacles(npcIdOf(auto.target!) ?? '') });
      if (!hop) continue;
      ship.nodes = hop.nodes;
      ship.armed = true;
      auto.legs++;
      auto.status = `Her course from here runs through ${st.def.name}: moving out clear of it first (${hop.dv.toFixed(1)} m/s)`;
      say(auto.status, 7000);
      return false;
    }
  }
  auto.status = `The course to ${name} would pass within ${STATION_MARGIN} m of ${st.def.name}: holding off. Try again later`;
  say(auto.status, 9000);
  auto.target = null;
  npcChase = null;
  return false;
}
/** The arrival asked of the autopilot for a rendezvous with her: a berth a few hundred metres off, reached before her arc ends. */
function npcArrival(g: NpcGoal & { kind: 'orbit' }): ArrivalChoice {
  const by = g.until - ARRIVE_BEFORE;
  return { standoff: npcStandoff(g.body, Math.min(by, state.t + 2 * 86400)), by };
}
/** Each autopilot tick with her stand-in as the target: bring it up to her path now, or re-plan if she has left it. False: stop here. */
function npcAutopilotTick(): boolean {
  const s = traffic.byId(npcIdOf(auto.target!)!);
  const g = s && inSol() ? npcGoal(traffic, s, state.t, ship.parent, true) : null;
  if (!s || !g) {
    auto.status = 'She is no longer to be found';
    auto.target = null;
    return false;
  }
  if (g.kind !== 'orbit') {
    // She has reached port, lit her drive, or left this sphere: on to where she is going.
    auto.target = null;
    flyToNpc(s.id, auto.mode);
    return false;
  }
  auto.target = g.body;
  auto.arrival = { ...auto.arrival, ...npcArrival(g) };
  return true;
}
/** A rendezvous leg could not be planned: meet her at her destination instead. */
function npcPlanFailed(why: string): void {
  const s = traffic.byId(npcIdOf(auto.target!)!);
  auto.target = null;
  if (!s) return;
  const w = traffic.where(s, state.t);
  if (!w.to) return;
  npcChase = { id: s.id, goal: 'arrival', port: w.to.id };
  const m = `${why}. Meeting ${npcLabel(s)} at ${w.to.name} on arrival in ${fmtDuration(Math.max(0, w.next - state.t))} instead`;
  auto.target = w.to.kind === 'station' ? w.to.body : null;
  if (w.to.kind === 'station') Object.assign(auto, { legs: 0, arrival: { standoff: 1000 } });
  else if (w.to.kind === 'surface') { const site = knownSites().find((x) => x.id === w.to!.id); if (site) goToSite(site, auto.mode); }
  auto.status = m;
  say(m, 9000);
}
/** While holding station beside her: keep with her along her arc; let her go when she leaves it. */
function npcHoldTick(): void {
  // The one ship drawn as a placeholder box near the camera: the one held beside, gone to, or looked at.
  const markId = npcHold?.id ?? (npcChase?.goal === 'orbit' ? npcChase.id : null);
  trafficView.marked = (markId ? traffic.byId(markId) : null) ?? (npcMeet ? traffic.byId(npcMeet.id) : undefined) ?? npcFocus;
  npcMeetTick();
  if (npcChase && !npcHold && !npcMeet && !auto.target && !surface && !docking) npcChase = null; // arrived, or another course chosen
  else if (npcChase && npcChase.goal !== 'orbit' && auto.target && !isNpcBody(auto.target) && !ship.burn && !ship.nodes.length && state.t >= npcRecheck) {
    // On the way to her port: if she has sailed, or arrived somewhere else, or now coasts in this sphere, go on to her there.
    npcRecheck = state.t + 3600;
    const s = traffic.byId(npcChase.id);
    const g = s ? npcGoal(traffic, s, state.t, ship.parent) : null;
    if (s && g && (g.kind !== npcChase.goal || ('port' in g && g.port.id !== npcChase.port))) {
      auto.target = null;
      say(`${npcLabel(s)} has ${g.kind === 'port' || g.kind === 'moored' ? `put in: ${g.at ? inPortShort(g.at) : npcPortWords(g.port)}` : 'sailed'}. Re-planning`, 6000);
      flyToNpc(s.id, auto.mode);
    }
  }
  if (!npcHold || ship.burn || ship.nodes.length || auto.target || docking || surface) { if (npcHold && (ship.burn || auto.target || docking || surface)) npcHold = null; return; }
  if (state.t < npcHold.next) return;
  npcHold.next = state.t + 600;
  const s = traffic.byId(npcHold.id);
  const g = s && inSol() ? npcGoal(traffic, s, state.t, ship.parent, true) : null;
  if (!s || !g || g.kind !== 'orbit') {
    if (s) say(`${npcLabel(s)} has left her course beside you${g && g.kind !== 'orbit' ? `: ${g.kind === 'port' || g.kind === 'moored' ? (g.at ? inPortShort(g.at) : npcPortWords(g.port)) : `bound for ${g.port.name}`}` : ''}. Holding ends`, 8000);
    npcHold = null;
    return;
  }
  const gap = Math.hypot(ship.r.x - g.body.relPos.x, ship.r.y - g.body.relPos.y, ship.r.z - g.body.relPos.z);
  if (gap > 20e3) { npcHold = null; return; }
  const behind = berthBehind(g.body, reachOf(g.body) + standoffFor(g.body, npcStandoff(g.body, state.t)));
  // Her berth too near a station (she coasts close by one): held moved out of its keep-out instead (sim/nearhop.ts).
  const sp = Math.hypot(g.body.relVel.x, g.body.relVel.y, g.body.relVel.z) || 1;
  const want = vec3(g.body.relPos.x - (g.body.relVel.x / sp) * behind, g.body.relPos.y - (g.body.relVel.y / sp) * behind, g.body.relPos.z - (g.body.relVel.z / sp) * behind);
  const cl = clearHoldPoint(ship.parent, want, state.t);
  if (cl.moved > 1) ship.holdStation(pointBody(ship.parent, cl.r, g.body.relVel, state.t), 0);
  else ship.holdStation(g.body, behind);
}

const contactsPanel = createContactsPanel({
  list: (f: ContactFilter) => (inSol() ? contactList(traffic, observe(), state.t, f, 40, true) : null),
  ports: () => traffic.ports.map((p) => ({ id: p.id, name: p.kind === 'site' ? `${p.name} (workings)` : p.name })),
  homePort,
  board: (id) => (inSol() ? trafficBoard(id, 30) : []),
  pick: (id) => { const s = traffic.byId(id); if (s && inSol()) focusNpc(s); },
  go: (id) => flyToNpc(id),
  labels: (range) => (trafficView.wide = range > 0 ? { range, centre: shipTarget.pos } : null),
  now: () => state.t,
});

/** Bring a star's planets and stations into being, the first time anyone goes there. */
function ensureSystem(s: Star): Sys {
  let S = systems.find((x) => x.star === s);
  if (S) return S;
  const defs = buildStarSystem(catalogue, s);
  const sites = sitesFromDefs(defs, s);
  // Its surface bases, chosen on the worlds a ship can land on: known to the landing code, and markets.
  const bases = systemSites({ defs, star: { index: s.index, pc: s.pc } });
  registerSites(bases);
  sites.push(...bases.map((b) => siteMarket(b, defs, { index: s.index, pc: s.pc })));
  sites.push(...registerWells(bases, defs, { index: s.index, pc: s.pc })); // under-ice stations (docs/oceans.md)
  tradeSites.push(sites);
  addSites(econ, sites);
  const made = sys.add(defs);
  sys.update(state.t);
  const d = s.pc! * PARSEC, pk = parkingOrbit(defs);
  S = {
    star: s, name: starLabel(s), lum: estimateStar(s).lum,
    origin: { x: s.dir[0] * d, y: s.dir[1] * d, z: s.dir[2] * d },
    root: made[0], park: { parent: sys.get(pk.parentId), a: pk.a }, pullers: pullersIn(made[0]),
  };
  systems.push(S);
  for (const b of made) {
    const target: Target = { name: b.def.name, kind: b.def.kind, radius: b.def.radius, pos: b.pos, body: b };
    targets.push(target);
    const v = makeView(target);
    v.object.visible = false;
    views.push(v);
    viewOfBody.set(b, v);
  }
  return S;
}

/** Where a body is at any time, from its own star: exact, by its orbit and its parents'. */
const pr = vec3(), pv = vec3();
function stateOfBody(b: Body, t: number, r: Vec3, v: Vec3): void {
  r.x = r.y = r.z = v.x = v.y = v.z = 0;
  for (let k: Body | null = b; k && k.parent && k.def.elements; k = k.parent) {
    stateAt(k.def.elements, k.orbitMu, t, pr, pv);
    r.x += pr.x; r.y += pr.y; r.z += pr.z;
    v.x += pv.x; v.y += pv.y; v.z += pv.z;
  }
}
/** The orbits each carrier has kept in each system, so that she comes back to the same one. */
const berths = new Map<Body, Map<Sys, Berth>>();
function berthIn(T: Sys): Berth {
  const kept = cross.carrier && berths.get(cross.carrier)?.get(T);
  if (kept) return kept;
  const who = cross.carrier?.def.name ?? 'Packet';
  let h = 0;
  for (const c of who) h = (h * 31 + c.charCodeAt(0)) % 360;
  return { parent: T.park.parent, el: { a: T.park.a * (cross.carrier ? 1 : 0.8), e: 0, i: 0, lan: 0, argp: 0, M0: (h * Math.PI) / 180, epoch: state.t } };
}
/** Where she is from the Sun, m. */
const shipFromSol = (out: Vec3) => {
  const o = cross.ship ? cross.frame.origin : here().origin, p = cross.ship ? cross.ship.pos : shipTarget.pos;
  out.x = o.x + p.x; out.y = o.y + p.y; out.z = o.z + p.z;
  return out;
};
/** Where the solar system's bookkeeping has whatever is in star flight: the carrier's parking orbit, or the ship's own. */
const anchorPos = () => (cross.carrier ? cross.carrier.pos : shipTarget.pos);
const anchorVel = () => {
  if (cross.carrier) return cross.carrier.vel;
  const p = ship.parent.vel;
  return { x: p.x + ship.v.x, y: p.y + ship.v.y, z: p.z + ship.v.z };
};
/** How far the ship's own clock has fallen behind the clocks at home, s. */
let clockLag = 0;
const away = () => !!cross.ship;
const rides = (t: Target) => !!cross.ship && (t === shipTarget || (!!cross.carrier && t.body === cross.carrier));
const FAR = 1e14; // beyond this a planet is far less than a pixel: not drawn

const destStar = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.MeshBasicMaterial({ color: 0xffffff }));
destStar.visible = false;
scene.add(destStar);

function setStar(s: Star | null) {
  cross.star = s;
  if (!s) return;
  const d = s.pc! * PARSEC;
  cross.starPos = { x: s.dir[0] * d, y: s.dir[1] * d, z: s.dir[2] * d };
  const T = starTemperature(s) ?? 5800, L = s.lum ?? 1;
  destStar.scale.setScalar(6.957e8 * Math.sqrt(L) * (5772 / T) ** 2);
  const [r, g, b] = temperatureColour(T);
  (destStar.material as THREE.MeshBasicMaterial).color.setRGB(0.5 + 0.5 * r, 0.5 + 0.5 * g, 0.5 + 0.5 * b);
}


type StarOrder = { kind: 'star'; star: Star } | { kind: 'sol' } | { kind: 'stop' } | { kind: 'burn'; way: 'ahead' | 'astern' | 'bow' | 'star'; toward: Sys | null; dv: number };
/** The voyage on a carrier already paid for (cleared once she is no longer under way). */
let paidPassage: { carrier: string; star: number | null } | null = null;
/** The last fare paid, for the HUD. */
let farePaid = { text: '', until: 0 };
/**
 * The fare for a berth on a carrier to the system a star or Sol order names,
 * from where she is now (carrierPassage, with the hold's cargo as freight).
 * Null when nothing is due: another kind of order, the Packet under her own
 * drive, or a voyage there already paid for.
 */
function passageFare(order: StarOrder, cruise: number): { cost: number; carrier: Body; to: string; star: number | null } | null {
  if (!cross.ship) paidPassage = null; // a voyage paid for ends when she is no longer under way
  if (order.kind !== 'star' && order.kind !== 'sol') return null;
  const st = ship.docked?.station;
  const carrier = cross.ship ? cross.carrier : st && isCarrier(st) ? st : null;
  if (!carrier) return null;
  const star = order.kind === 'star' ? order.star : null;
  if (star && star.pc === null) return null;
  const index = star ? star.index : null;
  if (cross.ship && paidPassage && paidPassage.carrier === carrier.def.id && paidPassage.star === index) return null;
  const d = star ? star.pc! * PARSEC : 0;
  const from = shipFromSol(vec3());
  const dist = star ? Math.hypot(star.dir[0] * d - from.x, star.dir[1] * d - from.y, star.dir[2] * d - from.z) : Math.hypot(from.x, from.y, from.z);
  const { cost } = carrierPassage(dist, cruise, cargoMass(econ.account), flownClass().dryTonnes + fittedMass(econ.account) + fleet.current.water + fleet.carriedMass(fleet.current)); // the gear, lander water and a carried lander ride as ship
  return { cost, carrier, to: star ? starLabel(star) : 'Sol', star: index };
}

/** Give the carrier an order. `cruise` is the fastest speed to use, as a fraction of light speed. */
function orderCarrier(order: StarOrder, cruise: number): void {
  if (ship.clampedTo && !cross.ship) return void say(`Clamped to ${ship.clampedTo.def.name}: the rock autopilot goes only within this system. Let go first (u)`, 9000);
  // Passage on a carrier is paid for when she is sent to a star or to Sol; never for Stop or a burn.
  const fare = passageFare(order, cruise);
  if (fare) {
    if (fare.cost > econ.account.credits) return void say(`Passage to ${fare.to} aboard ${fare.carrier.def.name} is ${fmtCr(fare.cost)}; you have ${fmtCr(econ.account.credits)}`, 8000);
    econ.account.credits -= fare.cost;
    paidPassage = { carrier: fare.carrier.def.id, star: fare.star };
    farePaid = { text: `fare ${fmtCr(fare.cost)} paid to ${fare.carrier.def.name}`, until: performance.now() + 12000 };
  }
  let ss = cross.ship;
  if (!ss) {
    const st = ship.docked?.station;
    if (st && isCarrier(st)) {
      cross.carrier = st;
      cross.bow0 = { ...B0 };
      // Remember the orbit she is leaving, to come back to.
      if (!berths.has(st)) berths.set(st, new Map());
      berths.get(st)!.set(sysOf(st), { parent: st.parent!, el: st.def.elements! });
      ss = new Starship(st.pos, st.vel, B0);
      ss.dvBudget = 12 * C; // enough for a few hundred light-years and back before she must refuel
    } else {
      // The ship herself. Nothing stops her setting out; her tanks decide how long it takes.
      if (st) return void say('Undock first, or berth on a carrier');
      if (ship.landed) return void say('Standing on the ground: climb to orbit first (3)');
      if (ship.burn || ship.crashed) return;
      stopSurface();
      stopDocking();
      flight.on = false;
      ship.setFree(false);
      cross.carrier = null;
      const nose = qrotate(ship.q, { x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
      cross.bow0 = { ...nose };
      ss = new Starship(shipTarget.pos, anchorVel(), nose);
      ss.accel = ship.accel;
      ss.dvBudget = ship.dvLeft;
    }
    cross.ship = ss;
    ss.time = state.t;
    cross.frame = here();
    ss.gravity = gravityIn(cross.frame);
    ship.nodes = [];
    auto.target = null;
  }
  // With tanks to think of, cruise no faster than she can afterwards stop from.
  if (Number.isFinite(ss.dvBudget)) cruise = Math.min(cruise, (0.48 * (ss.dvBudget - ss.dvUsed)) / C);
  const who = cross.carrier ? cross.carrier.def.name : 'Packet';
  cross.wasArrived = false;
  if (order.kind === 'stop') {
    cross.phase = 0;
    cross.dest = null;
    ss.stop();
    return void say(`${who}: stopping`);
  }
  if (order.kind === 'burn') {
    // Point and burn: no destination, just so much change of speed one way, then coast.
    const dir = { ...ss.bow }, u = ss.u, sp = Math.hypot(u.x, u.y, u.z);
    if ((order.way === 'ahead' || order.way === 'astern') && sp > 1) {
      const k = (order.way === 'ahead' ? 1 : -1) / sp;
      dir.x = u.x * k; dir.y = u.y * k; dir.z = u.z * k;
    } else if (order.way === 'star' && order.toward) {
      const F = cross.frame.origin, O = order.toward.origin;
      ss.to({ x: O.x - F.x, y: O.y - F.y, z: O.z - F.z }, gapV);
      const d = Math.hypot(gapV.x, gapV.y, gapV.z);
      if (d > 1) { dir.x = gapV.x / d; dir.y = gapV.y / d; dir.z = gapV.z / d; }
    }
    cross.phase = 0;
    cross.dest = null;
    ss.burn(dir, order.dv);
    return void say(`${who}: burning ${fmtSpeed(order.dv)}`);
  }
  const T = order.kind === 'sol' ? SOLSYS : ensureSystem(order.star);
  setStar(T.star);
  cross.dest = T;
  cross.cruise = cruise;
  // Make first for the edge of that system, to stop there against its star; then in to her orbit.
  const F = cross.frame, o = ss.pos, park = T.park.parent.pos;
  const cx = T.origin.x - F.origin.x, cy = T.origin.y - F.origin.y, cz = T.origin.z - F.origin.z;
  const W = Math.max(0.3 * AU, 3 * Math.hypot(park.x, park.y, park.z));
  const d = Math.hypot(o.x - cx, o.y - cy, o.z - cz);
  say(`${who}: course for ${T.name}`);
  if (d < 1.5 * W) return comeIn(T);
  const k = W / d, mark = { x: cx + (o.x - cx) * k, y: cy + (o.y - cy) * k, z: cz + (o.z - cz) * k };
  cross.phase = 1;
  ss.setGoal(edgeGoal(T.name, mark, cruise));
}

/** The first leg's goal: to come to rest at `mark` (counted from the frame's star), at the edge of a system. */
function edgeGoal(name: string, mark: Vec3, cruise: number): Goal {
  const rest = { x: 0, y: 0, z: 0 };
  return { name, pos: () => mark, vel: () => rest, cruise };
}

/** The pull of a system's star and planets, at a place counted from that star. */
function gravityIn(S: Sys) {
  return (p: Vec3, out: Vec3) => {
    for (const b of S.pullers) {
      const dx = b.pos.x - p.x, dy = b.pos.y - p.y, dz = b.pos.z - p.z;
      const r2 = dx * dx + dy * dy + dz * dz, k = b.def.mu / (r2 * Math.sqrt(r2));
      out.x += dx * k; out.y += dy * k; out.z += dz * k;
    }
  };
}

/** Count her position from another star from now on (the numbers stay exact near that star). */
function rebase(T: Sys) {
  const old = cross.ship!, F = cross.frame;
  if (F === T) return;
  old.to({ x: T.origin.x - F.origin.x, y: T.origin.y - F.origin.y, z: T.origin.z - F.origin.z }, gapV); // from her to the star
  const g = old.gamma;
  const ss = new Starship({ x: -gapV.x, y: -gapV.y, z: -gapV.z }, { x: old.u.x / g, y: old.u.y / g, z: old.u.z / g }, old.bow);
  ss.accel = old.accel; ss.turnRate = old.turnRate; ss.rcsAccel = old.rcsAccel;
  ss.dvBudget = old.dvBudget; ss.dvUsed = old.dvUsed;
  ss.lag = old.lag; ss.time = old.time;
  ss.gravity = gravityIn(T);
  cross.ship = ss;
  cross.frame = T;
}

/** The last leg: from the edge of a system in to her orbit there. */
const br = vec3(), bv = vec3(), qr = vec3(), qv = vec3();
function comeIn(T: Sys) {
  rebase(T);
  const ss = cross.ship!, berth = berthIn(T);
  cross.berth = berth;
  cross.phase = 2;
  let cruise = Math.min(cross.cruise, 0.02);
  if (Number.isFinite(ss.dvBudget)) cruise = Math.min(cruise, (0.4 * (ss.dvBudget - ss.dvUsed)) / C);
  ss.setGoal(berthGoal(ss, T.name, berth, cruise));
}

/** What the ordinary autopilot is to do once a ship in star flight is back in an orbit. */
let afterArrival: { target: Body; mode: typeof auto.mode; arrival: typeof auto.arrival } | null = null;
/** The ship alone, in star flight (stopped, coasting or under way): come in to an orbit beside a place in a system. */
function comeInTo(b: Body, mode: typeof auto.mode, arrival: typeof auto.arrival) {
  const ss = cross.ship!, T = sysOf(b);
  if (T !== cross.frame) rebase(T);
  // Something that can hold an orbit: park low round it. Otherwise keep it company on its own orbit, a little astern.
  let berth: Berth;
  // High enough that the orbit curves gently (0.02 m/s2), so she can settle into it on thrusters; the autopilot takes her down.
  if (b.soi > 0) berth = { parent: b, el: { a: Math.max(parkingRadius(b), Math.min(Math.sqrt(b.def.mu / 0.02), 0.4 * b.soi)), e: 0, i: 0, lan: 0, argp: 0, M0: 0, epoch: state.t } };
  else {
    const el = b.def.elements!;
    berth = { parent: b.parent!, el: { ...el, M0: el.M0 - (b.def.radius * 4 + 2e4) / el.a } };
  }
  const s2 = cross.ship!;
  cross.berth = berth;
  cross.dest = T;
  cross.phase = 2;
  cross.wasArrived = false;
  // Within a system: Fast tops out at 1,500 km/s, the thrifty modes at 100 km/s, and never more than the tanks can stop.
  let cruise = (mode === 'fast' ? 1.5e6 : 1e5) / C;
  if (Number.isFinite(s2.dvBudget)) cruise = Math.min(cruise, (0.4 * (s2.dvBudget - s2.dvUsed)) / C);
  cross.cruise = cruise;
  s2.setGoal(berthGoal(s2, b.def.name, berth, cruise));
  afterArrival = { target: b, mode, arrival };
  say(`${fleet.current.name}: making for ${b.def.name}`);
  void ss;
}

/**
 * Drop out of star flight inside a system (no carrier): her position and velocity become an ordinary orbit
 * round whatever body's sphere of influence she is in, so the ordinary autopilot can plan from there.
 */
function leaveStarFlight(): boolean {
  const ss = cross.ship, T = cross.frame;
  if (!ss || cross.carrier || !T) return false;
  const o = T.origin, g = ss.gamma;
  const P = { x: o.x + ss.pos.x, y: o.y + ss.pos.y, z: o.z + ss.pos.z };
  const V = { x: ss.u.x / g, y: ss.u.y / g, z: ss.u.z / g };
  let parent = sys.bodies.find((b) => b.def.kind === 'star' && sysOf(b) === T);
  if (!parent) return false;
  // Down the tree into the smallest sphere of influence that holds her.
  for (let deeper = true; deeper; ) {
    deeper = false;
    for (const c of sys.bodies) {
      if (c.parent !== parent || !(c.soi > 0) || c.def.frame || c.def.kind === 'station') continue;
      if (Math.hypot(P.x - c.pos.x, P.y - c.pos.y, P.z - c.pos.z) < c.soi) { parent = c; deeper = true; break; }
    }
  }
  ship.parent = parent;
  ship.r.x = P.x - parent.pos.x; ship.r.y = P.y - parent.pos.y; ship.r.z = P.z - parent.pos.z;
  ship.v.x = V.x - parent.vel.x; ship.v.y = V.y - parent.vel.y; ship.v.z = V.z - parent.vel.z;
  ship.setOrbitFromState();
  ship.advance(state.t);
  placeShip();
  cross.ship = null;
  cross.off = { x: 0, y: 0, z: 0 };
  cross.phase = 0;
  cross.dest = null;
  cross.berth = null;
  afterArrival = null;
  cross.status = `Out of star flight: on her own orbit round ${parent.def.name}`;
  setStar(null);
  listDestinations();
  return true;
}

/** The last leg's goal: at rest in her berth's orbit, bow as it was when she left. */
function berthGoal(ss: Starship, name: string, { parent, el }: Berth, cruise: number): Goal {
  const at = (t: number) => {
    stateOfBody(parent, t, qr, qv);
    stateAt(el, parent.def.mu, t, br, bv);
  };
  return {
    name,
    pos: (t) => (at(t), { x: qr.x + br.x, y: qr.y + br.y, z: qr.z + br.z }),
    vel: (t) => (at(t ?? ss.time), { x: qv.x + bv.x, y: qv.y + bv.y, z: qv.z + bv.z }),
    cruise,
    bow: cross.bow0,
  };
}

let skyAge = 0;
const gapV = { x: 0, y: 0, z: 0 };
/** Fly the carrier on to the present, and keep the ship's clock. */
function stepCrossing(tBefore: number, dtHome: number) {
  const ss = cross.ship;
  if (!ss) {
    // Ordinary flight: the ship's clock still runs slow by its speed against the Sun, if only just.
    const p = ship.parent.vel, vx = p.x + ship.v.x, vy = p.y + ship.v.y, vz = p.z + ship.v.z;
    clockLag += (dtHome * (vx * vx + vy * vy + vz * vz)) / (2 * C * C);
    return;
  }
  const lag0 = ss.lag, used0 = ss.dvUsed;
  ss.time = tBefore;
  if (dtHome > 0) ss.step(dtHome);
  clockLag += ss.lag - lag0;
  if (!cross.carrier) ship.dvSpent += ss.dvUsed - used0; // her own tanks
  ss.to(anchorPos(), gapV);
  cross.off.x = -gapV.x; cross.off.y = -gapV.y; cross.off.z = -gapV.z;

  const g = ss.goal, T = cross.dest;
  const drive = ss.throttle > 0.02 ? `drive at ${(ss.throttle * ss.accel / G0).toFixed(2)} g` : ss.dry ? 'propellant spent, coasting' : cross.phase === 2 && ss.arrived ? 'settling into her orbit' : 'coasting (turning, cruising or on thrusters)';
  cross.status = g
    ? `${cross.phase === 2 ? 'Coming in to' : 'Making for'} ${g.name}: ${drive}`
    : ss.dry ? 'Propellant spent: coasting' : ss.burnLeft > 0 ? `Burning: ${fmtSpeed(ss.burnLeft)} to go${ss.throttle > 0.02 ? '' : ' (turning)'}` : ss.stopping ? 'Stopping: burning against her motion' : ss.speed < 1 ? 'At rest among the stars' : 'Drive cut: coasting';
  // At rest at the edge of the system: now in to her orbit.
  if (g && T && cross.phase === 1 && ss.arrived) comeIn(T);
  else if (g && cross.phase === 2 && ss.arrived && !cross.wasArrived) state.warp = Math.min(state.warp, 2);
  cross.wasArrived = !!g && cross.phase === 2 && ss.arrived;
  // In her orbit, at rest against it and pointing the way she was: hand her back to the ordinary bookkeeping, in that system.
  const b0 = cross.bow0;
  if (g && T && cross.phase === 2 && ss.arrived && ss.miss < 50 && ss.bow.x * b0.x + ss.bow.y * b0.y + ss.bow.z * b0.z > 0.999999) {
    const { parent, el } = cross.berth!, car = cross.carrier;
    ship.parent = parent;
    if (car) {
      sys.reparent(car, parent, el);
      berths.get(car)!.set(T, { parent, el });
      sys.update(state.t);
      remakeOrbit(car);
    } else {
      stateAt(el, parent.def.mu, state.t, ship.r, ship.v);
      ship.setOrbitFromState();
    }
    ship.advance(state.t);
    placeShip();
    cross.ship = null;
    cross.carrier = null;
    cross.off = { x: 0, y: 0, z: 0 };
    cross.phase = 0;
    cross.dest = null;
    cross.status = `In orbit round ${parent.def.name}, ${T.name}`;
    state.warp = 0;
    say(`Arrived: ${T.name}`);
    setStar(null);
    sky.viewFrom(T.origin.x, T.origin.y, T.origin.z);
    listDestinations();
    if (afterArrival && !car && sysOf(afterArrival.target) === T) Object.assign(auto, { ...afterArrival, legs: 0, status: 'Plotting…' });
    afterArrival = null;
    return;
  }
  if (++skyAge > 20) {
    const o = cross.frame.origin;
    sky.viewFrom(o.x + ss.pos.x, o.y + ss.pos.y, o.z + ss.pos.z);
    skyAge = 0;
  }
}

/** When each comet's orbit line was last drawn (game time). */
const cometLineAt = new Map<Body, number>();
/** Redraw a body's orbit line after its orbit has changed. */
function remakeOrbit(b: Body) {
  const v = viewOfBody.get(b);
  if (!v || !b.parent) return;
  if (v.orbit) {
    scene.remove(v.orbit);
    v.orbit.geometry.dispose();
  }
  v.orbit = makeLine(orbitPoints(b), orbitColour(b), 0.6);
  scene.add(v.orbit);
}

const qTurn = new THREE.Quaternion(), qNone = new THREE.Quaternion(), vA = new THREE.Vector3(), vB = new THREE.Vector3();
const baseQ = new WeakMap<THREE.Object3D, THREE.Quaternion>();
let turned = false;
/** Put every drawn thing where it belongs for a camera at (cx, cy, cz); `aboard` if that point rides with the carrier. */
function placeWorld(cx: number, cy: number, cz: number, aboard = rides(state.focus)) {
  placeSurface(cx, cy, cz); // surface bases (landing)
  const ss = cross.ship, o = cross.off;
  if (!ss) {
    const H = here();
    for (const v of views) {
      const p = v.target.pos;
      v.object.position.set(p.x - cx, p.y - cy, p.z - cz);
      // Only this star's family is drawn; the others are light-years off.
      const hb = v.target.body ?? v.target.home;
      v.object.visible = !hb || sysOf(hb) === H;
      if (v.orbit && !v.object.visible) v.orbit.visible = false;
      if (turned && v.target !== shipTarget) v.object.quaternion.copy(baseQ.get(v.object) ?? qNone);
      const parent = v.target.body?.parent;
      if (v.orbit && parent) {
        v.orbit.position.set(parent.pos.x - cx, parent.pos.y - cy, parent.pos.z - cz);
        if (turned) v.orbit.quaternion.identity();
      }
    }
    for (const { line, parent } of trajectory) {
      line.position.set(parent.pos.x - cx, parent.pos.y - cy, parent.pos.z - cz);
      line.visible = true;
    }
    liveLine.visible = !!liveParent;
    if (liveParent) liveLine.position.set(liveParent.pos.x - cx, liveParent.pos.y - cy, liveParent.pos.z - cz);
    if (turned) sky.setTurn(qNone);
    turned = false;
    sunLight.position.copy(viewOfBody.get(H.root)!.object.position);
    sunRaw = 3.2;
    sunLight.intensity = sunRaw * sunVeil;
    destStar.visible = false;
    return;
  }
  // The turn that takes the universe into the carrier's own (parked) frame.
  qTurn.setFromUnitVectors(vA.set(ss.bow.x, ss.bow.y, ss.bow.z), vB.set(cross.bow0.x, cross.bow0.y, cross.bow0.z));
  turned = true;
  sky.setTurn(qTurn);
  const n = anchorPos();
  // Riders sit at (place - carrier) + T; everything else at turn(place - carrier - off) + T.
  let tx: number, ty: number, tz: number;
  if (aboard) {
    tx = n.x - cx; ty = n.y - cy; tz = n.z - cz;
  } else {
    vA.set(cx - n.x - o.x, cy - n.y - o.y, cz - n.z - o.z).applyQuaternion(qTurn);
    tx = -vA.x; ty = -vA.y; tz = -vA.z;
  }
  // Bodies of another star are placed from that star, so shift them by the gap between the stars.
  const F = cross.frame.origin;
  let sx = 0, sy = 0, sz = 0;
  const outside = (x: number, y: number, z: number, into: THREE.Vector3) =>
    into.set(x + sx - n.x - o.x, y + sy - n.y - o.y, z + sz - n.z - o.z).applyQuaternion(qTurn).add(vB.set(tx, ty, tz));
  for (const v of views) {
    const p = v.target.pos, rider = rides(v.target);
    const hb = v.target.body ?? v.target.home;
    const S = hb ? sysOf(hb).origin : F;
    sx = S.x - F.x; sy = S.y - F.y; sz = S.z - F.z;
    if (rider) {
      v.object.position.set(p.x - n.x + tx, p.y - n.y + ty, p.z - n.z + tz);
      v.object.visible = true;
    } else {
      outside(p.x, p.y, p.z, v.object.position);
      v.object.visible = v.object.position.length() < FAR;
      if (!baseQ.has(v.object)) baseQ.set(v.object, v.object.quaternion.clone());
      v.object.quaternion.copy(qTurn).multiply(baseQ.get(v.object)!);
    }
    const parent = v.target.body?.parent;
    if (v.orbit && parent) {
      outside(parent.pos.x, parent.pos.y, parent.pos.z, v.orbit.position);
      v.orbit.quaternion.copy(qTurn);
      if (rider || !v.object.visible) v.orbit.visible = false;
    }
  }
  for (const { line } of trajectory) line.visible = false;
  liveLine.visible = false;
  // Light comes from whichever star is brighter here; between stars there is next to none.
  sunLight.intensity = 0;
  destStar.visible = false;
  for (const S of systems) {
    const at = viewOfBody.get(S.root)!.object.position, d = Math.max(at.length(), 1);
    const light = 3.2 * Math.min(1, S.lum * (AU / d) ** 2);
    if (light > sunLight.intensity) {
      sunLight.intensity = light;
      sunLight.position.copy(at);
    }
  }
  sunRaw = sunLight.intensity;
  sunLight.intensity = sunRaw * sunVeil;
}
const nodeLabel = makeLabel('burn', 'node');

// ---------- ship trajectory ----------
// Each leg is drawn relative to the body it orbits, where that body is now.
let patches: Patch[] = [];
let trajectory: { line: THREE.Line; parent: Body }[] = [];
let trajectoryKey = '';

// During a burn: the orbit she would coast on if the engine stopped this instant, redrawn every frame so the
// path (apoapsis, periapsis, an encounter) can be watched growing as the burn goes on. Orange, like any coast.
const LIVE_N = 512;
const liveLine = makeLine(new Float32Array(LIVE_N * 3), 0xffa040, 0.9);
liveLine.visible = false;
scene.add(liveLine);
let liveParent: Body | null = null;

function refreshLivePath() {
  // (Clamped to a rock and pushing it: the pair's orbit round the rock's parent.)
  const pushing = !!ship.clampedTo && (!!ship.burn || ship.controls.main > 0);
  const o = ship.flightOrbit();
  liveParent = (ship.burn && !ship.landed && !ship.crashed && !ship.docked) || pushing ? o.parent : null;
  if (!liveParent) return;
  const mu = liveParent.def.mu, el = o.el;
  // To the end of one lap, or where she would leave this body's sphere or meet the ground or a moon.
  const tEnd = Math.min(findEvent(liveParent, el, ship.t).t, el.e < 1 ? ship.t + period(el.a, mu) : Infinity);
  if (!(tEnd > ship.t)) { liveParent = null; return; }
  const pts = samplePath(el, mu, ship.t, tEnd, LIVE_N);
  const attr = liveLine.geometry.getAttribute('position') as THREE.BufferAttribute;
  (attr.array as Float32Array).set(pts.subarray(0, LIVE_N * 3));
  attr.needsUpdate = true;
}

function refreshTrajectory() {
  refreshLivePath();
  const n = ship.node;
  // During a burn the path ahead is redrawn twice a second, not every frame.
  const tick = ship.burn || ship.airNow ? Math.floor(performance.now() / 500) : 0; // (and in air: the pass ahead)
  const key = `${ship.version}|${tick}|${ship.nodes.length}|${n ? `${n.t},${n.prograde},${n.normal},${n.radial},${n.inertial ? Math.hypot(n.inertial.x, n.inertial.y, n.inertial.z) : ''},${n.aim ?? ''},${n.window ?? ''}` : ''}`;
  if (key === trajectoryKey) return;
  trajectoryKey = key;
  for (const { line } of trajectory) {
    scene.remove(line);
    line.geometry.dispose();
  }
  // (landing: no orbit to draw while she stands on the ground; clamped to a rock, the pair's orbit round the rock's parent)
  patches = ship.crashed || (ship.landed && !ship.clampedTo) ? [] : predict(ship);
  trajectory = patches.map((p) => {
    const pts = p.path ?? samplePath(p.el, p.parent.def.mu, p.t0, p.t1, 512);
    const line = makeLine(pts, p.planned ? 0x58c8ff : 0xffa040, p.planned ? 0.9 : 0.75);
    scene.add(line);
    return { line, parent: p.parent };
  });
}


// ---------- input ----------
// Autopilot: holds a destination and plans one leg at a time until it gets there.
let destinations = sys.bodies.filter((b) => b.def.kind !== 'star');
const auto = {
  target: null as Body | null, mode: 'now' as PlanMode, status: 'No destination set', legs: 0,
  arrival: {} as ArrivalChoice,
  /** Her delta-v spent when the last leg was planned, and how many legs running were planned with none of it flown since. */
  dvAtLeg: 0, unflown: 0,
};
/** Legs planned in a row whose burns were never flown (something wiped them, or holds her) before the autopilot stops and says so. */
const UNFLOWN_LEGS = 3;

function autopilotTick() {
  if (!auto.target || ship.burn || ship.nodes.length) return;
  // Riding a ship the clamp holds (not yet taken): no leg could ever be flown (clampTick sets her place each frame).
  const held = clampHoldNote();
  if (held) {
    auto.status = held;
    auto.target = null;
    say(held, 10000);
    return;
  }
  // One of your own ships, coasting: her stand-in body brought up to her orbit now (sim/rendezvous.ts).
  if (isShipBody(auto.target)) {
    const fs = fleet.byId(shipIdOf(auto.target)!);
    const g = fs && fs !== fleet.current ? shipGoal(fleet, fs) : null;
    if (!g || g.kind !== 'orbit') {
      auto.status = `${auto.target.def.name} is no longer where she was: choose her again`;
      auto.target = null;
      return;
    }
    auto.target = g.body;
  }
  // Another ship (sim/npcmeet.ts): her stand-in brought up to her path now, or on to where she is going.
  if (isNpcBody(auto.target) && !npcAutopilotTick()) return;
  if (auto.legs >= 16) {
    // (the last leg's own words, if any, say what kept it from arriving)
    const last = auto.status && auto.status !== 'Plotting…' ? `: last leg ${auto.status.charAt(0).toLowerCase()}${auto.status.slice(1)}` : '';
    auto.status = `Gave up on ${auto.target.def.name} after ${auto.legs} legs${last}`;
    say(auto.status, 9000);
    auto.target = null;
    return;
  }
  const leg = planLeg(ship, auto.target, auto.mode, auto.arrival);
  auto.status = leg.message;
  if (isNpcBody(auto.target)) {
    if (leg.status === 'failed') return npcPlanFailed(leg.message);
    // Beside her: the berth a few hundred metres off her hull as she moves now; then keep with her (npcHoldTick).
    if (leg.status === 'arrived') { auto.arrival.standoff = npcStandoff(auto.target, state.t); npcHold = { id: npcIdOf(auto.target)!, next: state.t + 600 }; }
  }
  if (auto.mode === 'cheapest' && !leg.prelude) auto.mode = 'now'; // only the first departure waits for a window (a climb clear of the air first is not it)
  if (leg.status === 'arrived' && !(auto.target.soi > 0)) {
    // A station, or a body too small to orbit: share its orbit from here on,
    // this far from its surface.
    const off = standoffFor(auto.target, auto.arrival.standoff);
    // Behind it on its orbit, or ahead if that is the side the autopilot came in on (sim/autopilot.ts berthBehind).
    const gap = reachOf(auto.target) + off;
    ship.holdStation(auto.target, auto.arrival.circle ? gap : berthBehind(auto.target, gap), !!auto.arrival.circle);
    auto.status = `${auto.arrival.circle ? 'Circling' : 'Holding station'} ${(off / 1e3).toFixed(1)} km from ${auto.target.def.name}`;
    if (isVisitor(auto.target)) {
      // Behind it on its path: the gap is wider than asked while it moves faster than it will far out.
      const g = auto.target.pos, p = shipTarget.pos;
      placeShip();
      const gap = visitorClearance(auto.target.def, p.x - g.x, p.y - g.y, p.z - g.z, state.t);
      auto.status = `Holding station ${(gap / 1e3).toFixed(1)} km off ${auto.target.def.name}'s hull`;
    }
    const meet = auto.arrival.ship ? fleet.byId(auto.arrival.ship) : undefined;
    if (meet) {
      // Beside one of your own ships (or the station she is docked at): a pinnace goes on to dock on the cradle if asked.
      const host = shipGoal(fleet, meet).ship;
      auto.status = `${auto.arrival.circle ? 'Circling' : 'Holding station'} ${(off / 1e3).toFixed(1)} km from ${auto.target.def.name}${host.ship.docked ? `, where ${host.name} is docked` : ''}${auto.arrival.dock ? '' : !ridesCradle() ? '' : fleet.freeSlot(host, fleet.current.cls) !== null ? '. g: dock on her cradle' : `. ${host.name} has no free cradle for her (${fleet.cradleLine(host) || 'none'})`}`;
      if (auto.arrival.dock) {
        auto.target = null;
        startCradleDocking(host);
        return;
      }
    } else if (auto.arrival.dock && canDock(auto.target)) {
      const station = auto.target;
      auto.target = null;
      startDocking(station);
      return;
    }
  }
  // Going to another ship (or one of your own): never through a station (sim/nearhop.ts).
  if (leg.status === 'planned' && (isNpcBody(auto.target) || isShipBody(auto.target)) && !legClearOfStations(leg.nodes)) return;
  if (leg.status === 'planned') {
    // The last leg's burns gone with none of them flown (nothing spent since): again and again, and no leg ever will be.
    auto.unflown = auto.legs > 0 && ship.dvSpent <= auto.dvAtLeg + 1e-6 ? auto.unflown + 1 : 0;
    if (auto.unflown >= UNFLOWN_LEGS) {
      auto.status = `Stopped going to ${auto.target.def.name}: the last ${auto.unflown} legs were planned but none of their burns was flown (something holds her where she is: hand control, a clamp or a dock). Free her, then set the course again`;
      say(auto.status, 10000);
      auto.target = null;
      return;
    }
    auto.dvAtLeg = ship.dvSpent;
    ship.nodes = leg.nodes;
    ship.armed = true;
    auto.legs++;
  } else {
    const land = leg.status === 'arrived' ? auto.arrival.land : undefined;
    const landBeside = leg.status === 'arrived' ? auto.arrival.landAt : undefined;
    // No transfer could be planned to another world's neighbourhood (too far for the tanks at full burn, or the
    // coasting search found nothing): fly there directly instead, burning, coasting and braking within what the
    // tanks allow, as a ship coming in from between the stars does, and let the autopilot finish the job there.
    const top = (b: Body) => { while (b.parent && b.parent.def.kind !== 'star') b = b.parent; return b; };
    if (leg.status !== 'arrived' && !ship.docked && !ship.landed && !ship.crashed && !cross.ship && top(auto.target) !== top(ship.parent)) {
      const { target, mode, arrival } = auto, why = leg.message;
      auto.target = null;
      orderCarrier({ kind: 'burn', way: 'bow', toward: null, dv: 0 }, 1); // the ship alone, under her own guidance
      if (cross.ship && !cross.carrier) {
        comeInTo(target, mode, arrival);
        say(`${why}. Flying direct instead, within what the tanks allow`, 9000);
        return;
      }
    }
    auto.target = null;
    // Surface: in the low orbit asked for, go on down to a free pad of the site (src/sim/surfacepilot.ts).
    if (land) landAtPad(land);
    else if (landBeside) landAt(landBeside.lat, landBeside.lon); // beside one of your ships, standing on the ground
  }
}

// Orders a carrier can be given from the same panel: home, stop, or one of the named stars within 25 light-years.
const starOrders: { label: string; order: StarOrder }[] = [
  { label: '✦ Sol: the home system', order: { kind: 'sol' } },
  { label: '✦ Stop: come to rest where she is', order: { kind: 'stop' } },
  ...catalogue.stars
    .filter((s) => s.name && s.pc !== null && s.pc * PARSEC < 25 * LIGHT_YEAR)
    .sort((a, b) => a.pc! - b.pc!)
    .map((s) => ({ label: `✦ ${s.name} (${((s.pc! * PARSEC) / LIGHT_YEAR).toFixed(1)} ly)`, order: { kind: 'star' as const, star: s } })),
];
const yrs = (s: number) => { const y = s / 3.15576e7; return y < 10 ? `${y.toFixed(1)} years` : `${Math.round(y)} years`; };
/** A crossing of d metres at 1 g, never faster than `cruise` (fraction of light speed): seconds at home and aboard. Turning time left out. */
function crossingTimes(d: number, cruise: number): { home: number; ship: number } {
  const a = G0, full = Math.sqrt((d * d) / (C * C) + (4 * d) / a); // flat out, flip at the midpoint
  const bPeak = (a * full) / 2 / Math.sqrt(1 + ((a * full) / (2 * C)) ** 2) / C;
  if (bPeak <= cruise) return { home: full, ship: ((2 * C) / a) * Math.asinh((a * full) / (2 * C)) };
  const g = 1 / Math.sqrt(1 - cruise * cruise), x1 = ((C * C) / a) * (g - 1), t1 = (g * cruise * C) / a, coast = (d - 2 * x1) / (cruise * C);
  return { home: 2 * t1 + coast, ship: ((2 * C) / a) * Math.atanh(cruise) + coast / g };
}
/** What choosing a star, Sol or Stop means right now, for the autopilot panel. */
function starAdvice(index: number): { html: string; burn: boolean; canGo: boolean } {
  const o = starOrders[index - destinations.length - landingSites().length]?.order;
  if (!o) return { html: '', burn: false, canGo: true };
  const st = ship.docked?.station, aboard = cross.ship ? cross.carrier : st && isCarrier(st) ? st : null;
  const under = !!cross.ship;
  if (o.kind === 'burn') return { html: '', burn: under, canGo: true };
  if (o.kind === 'stop') {
    return under
      ? { html: 'Brings her to rest where she is, even between stars. Press either button. No charge.', burn: true, canGo: true }
      : { html: 'Only for a ship or carrier already under way between stars.', burn: false, canGo: false };
  }
  const name = o.kind === 'sol' ? 'Sol' : starLabel(o.star);
  if (o.kind === 'sol' && !under && here() === SOLSYS) return { html: 'You are in the home system already.', burn: false, canGo: false };
  if (!aboard && !under) {
    return {
      html: `<b>To cross to ${name} you ride a carrier.</b> Dock with an Indiaman first: choose one in "Go to" and press Fast, or press <b>g</b> when beside her. Then come back to this entry.<br><span style="opacity:.75">The buttons below send the Packet alone instead: possible, but on her own tanks it takes centuries.</span>`,
      burn: false, canGo: true,
    };
  }
  const from = shipFromSol(vec3());
  const d = o.kind === 'star' && o.star.pc !== null
    ? Math.hypot(o.star.dir[0] * o.star.pc * PARSEC - from.x, o.star.dir[1] * o.star.pc * PARSEC - from.y, o.star.dir[2] * o.star.pc * PARSEC - from.z)
    : Math.hypot(from.x, from.y, from.z);
  const line = (label: string, cruise: number) => {
    const t = crossingTimes(d, cruise), fare = aboard ? passageFare(o, cruise) : null;
    const cost = fare ? `, fare <b>${fmtCr(fare.cost)}</b>${fare.cost > econ.account.credits ? ` <span class="warn">(you have ${fmtCr(econ.account.credits)})</span>` : ''}` : aboard ? ', already paid' : '';
    return `<b>${label}</b>: ${yrs(t.home)} at home, ${yrs(t.ship)} aboard${cost}`;
  };
  const who = aboard ? `Aboard ${aboard.def.name}` : 'The Packet alone';
  return {
    html: `${who}, for ${name}:<br>${line('Fast', 1)} (1 g all the way)<br>${line('Economy', 0.5)} (half light speed)${aboard ? '' : '<br><span style="opacity:.75">Her own tanks will cut these speeds a great deal.</span>'}`,
    burn: under, canGo: true,
  };
}
/** The places the autopilot can be sent: everything round this star, then the orders that mean a flight between stars. */
function destinationList(): Destination[] {
  // Headings by where things are: each planet with its moons, stations and bases; then the small worlds; then the stars.
  const top = (b: Body) => { while (b.parent && b.parent.def.kind !== 'star') b = b.parent; return b; };
  const kids = new Map<Body, number>();
  const sites = landingSites();
  for (const b of destinations) if (top(b) !== b) kids.set(top(b), (kids.get(top(b)) ?? 0) + 1);
  for (const s of sites) { const t = top(sys.get(s.body)); kids.set(t, (kids.get(t) ?? 0) + 1); }
  const where = top(ship.parent); // the ship's own neighbourhood comes first
  const far = (b: Body) => b.def.elements?.a ?? 0;
  /** Listed under a shared heading (dwarf planets, asteroids, comets), by distance from the star. */
  const smallWorld = (t: Body) => t.def.kind === 'dwarf' || t.def.kind === 'asteroid' || t.def.kind === 'comet';
  const heading = (t: Body): { group: string; rank: number } => {
    const k = t.def.kind;
    if (k === 'station' || k === 'ship') return { group: 'In orbit round the star', rank: 1 };
    if (k === 'visitor') return { group: 'Visitors', rank: 2 };
    if (t === where && t.def.kind !== 'star') return { group: `${t.def.name}: where you are`, rank: 0 };
    if (k === 'planet') return kids.get(t) ? { group: t.def.name, rank: 10 + far(t) / 1e14 } : { group: 'Planets on their own', rank: 5 };
    if (k === 'dwarf') return { group: 'Dwarf planets', rank: 20 };
    if (k === 'comet') return { group: 'Comets', rank: 22 };
    return { group: 'Asteroids', rank: 21 };
  };
  const mark = (b: Body) => (isCarrier(b) ? '➤ ' : b.def.kind === 'station' ? '⌂ ' : b.def.kind === 'moon' ? '○ ' : '');
  // Within a heading: the world itself, then what is round it, nearest first; in the shared headings, by distance from the star.
  const place = (b: Body) => {
    const t = top(b), shared = !kids.get(t) || smallWorld(t);
    const base = shared ? far(t) / 1e9 : 0;
    return b === t ? base : base + 1e-3 + (b.parent === t ? far(b) : far(b.parent!) + 1) / 1e15;
  };
  const list: Destination[] = destinations.map((b) => {
    const t = top(b), sub = b !== t && smallWorld(t);
    return {
      label: b.parent && b.parent.def.kind !== 'star' ? `${b.def.name} (${b.parent.def.name})` : b.def.name,
      station: !(b.soi > 0),
      ports: canDock(b),
      defaultAltitudeKm: Math.round((parkingRadius(b) - b.def.radius) / 1e4) * 10,
      star: false,
      surface: false,
      // A ringed planet: the ring orbit and its named places (sim/ringorbit.ts).
      rings: hasRings(b) && rings.get(b.def.id) ? ringPresets(rings.get(b.def.id)!) : undefined,
      low: b.soi > 0 ? () => lowestChoice(b) : undefined,
      sites: b.soi > 0 ? () => overflySites(b) : undefined,
      ...heading(t),
      pos: place(b),
      text: `${b !== t ? '   ' : ''}${mark(b)}${b.def.name}${sub ? ` (${t.def.name})` : ''}`,
    };
  });
  // Surface sites: fly to a low orbit over its body (high enough to clear its peaks), then land on a free pad.
  for (const site of sites) {
    const b = sys.get(site.body), t = top(b), shared = smallWorld(t);
    list.push({
      label: `${site.name} (${b.def.name})`, station: false, ports: false, defaultAltitudeKm: Math.round(siteOrbit(site) / 1e3), star: false, surface: true,
      ...heading(t), pos: place(b) + 1e-6,
      text: `   ▽ ${site.name}${b !== t || shared ? ` (on ${b.def.name})` : ' (surface)'}`,
    });
  }
  starOrders.forEach((o, n) => list.push({
    label: o.label, station: false, ports: false, defaultAltitudeKm: 0, star: true, surface: false,
    group: n < 2 ? 'Between the stars' : 'Stars within 25 light-years (by carrier)', rank: n < 2 ? 30 : 31, pos: n, text: o.label.replace(/^✦ /, ''),
  }));
  // Your own ships, last in the list (first in the menu, under their own heading): where she is, and whether a pinnace can dock on her.
  meetable = shipsToMeet(fleet, (b) => sysOf(b) === here());
  list.push(...shipDestinations(meetable));
  return list;
}
/**
 * The plan panel's lowest safe orbit at a planet or moon (sim/loworbit.ts: the
 * floor the autopilot keeps), and whether an orbit that low meets its rings.
 */
function lowestChoice(b: Body): LowestChoice {
  const lo = lowestOrbit(b.def), R = b.def.radius;
  // A small body whose sphere of influence is too tight for the margin (Bennu, Apophis, Proteus): the autopilot
  // orbits as low as the sphere allows (sim/autopilot.ts planLegRaw), so that is the lowest offered.
  const cap = Math.max(0.4 * b.soi, 1.06 * R) - R;
  const km = lo.height > cap ? Math.floor(cap / 100) / 10 : lowestOrbitKm(b.def);
  // The rings' keep-out band (sim/ringsafe.ts): the autopilot never parks with a low or high point in it.
  const band = lo.rings;
  if (band) return { km, by: lo.by, mu: b.def.mu, radius: R, ringBandKm: [Math.floor(band.inner / 1e3), Math.ceil(band.outer / 1e3)], ringClearKm: Math.ceil(band.clear / 1e3) };
  const c = hasRings(b) ? ringCrossing(b.def.rings, R + km * 1e3, rings.get(b.def.id)?.regions) : null;
  const up = (r: number) => `${Math.round((r - R) / 1e3).toLocaleString('en')} km up`;
  const note = !c ? undefined
    : c.where === 'inside' ? `That low she passes inside the rings (they begin ${up(c.inner)}): clear of them.`
    : c.where === 'in' ? `That low an inclined orbit crosses the ${c.region ?? 'rings'} twice an orbit: ring pieces can hit her (keep to a gap, the ring plane, or go higher than ${up(c.outer)}).`
    : undefined;
  return { km, by: lo.by, mu: b.def.mu, radius: R, rings: note };
}
/** The ships listed in the Go to menu, after the bodies, sites and star orders (sim/rendezvous.ts shipsToMeet). */
let meetable: ReturnType<typeof shipsToMeet> = [];
/** The ship is round a different star: the autopilot's places and the stations within reach are that star's. */
function listDestinations() {
  const H = here();
  destinations = sys.bodies.filter((b) => b.def.kind !== 'star' && !b.def.frame && sysOf(b) === H); // boulders: the Boulders row
  stations = destinations.filter((b) => b.def.kind === 'station');
  visitors = destinations.filter(isVisitor);
  plan.setDestinations(destinationList());
}
/**
 * The port booked from the Port menu (sim/portchoice.ts): held for her through the harbour (NearField.bookPort) so no NPC
 * is given it; the docking autopilot and the Go to arrival fly to it. Null: nearest free (auto). Not saved: a loaded game
 * docks at the nearest free port again.
 */
let portChoice: { station: Body; port: number } | null = null;
const plan = createPlanPanel(ship, {
  now: () => state.t,
  warpToBurn: () => (state.warp = WARPS.length - 1),
  destinations: destinationList(),
  setCourse: (index, mode, arrival) => {
    const held = clampHoldNote(); // riding a ship the clamp holds, not yet taken: board her first
    if (held) { auto.status = held; return void say(held, 10000); }
    const short = crewHold(); // short of hands in port: sign on more first
    if (short) return void say(short, 9000);
    // A port booked elsewhere (or here, but not docking on arrival) is let go: another destination releases the booking.
    if (portChoice && !bookingKept(portChoice.station, { kind: 'destination', to: destinations[index] ?? null, dock: !!arrival.dock })) releasePortChoice(`Port ${portName(portChoice)} at ${portChoice.station.def.name} released`);
    // Stars, and orders for a carrier: Fast is flat out; the others hold to half light speed.
    const sites = landingSites(); // surface sites come after the bodies
    const nShips = destinations.length + sites.length + starOrders.length; // then your own ships
    if (index >= nShips) {
      const m = meetable[index - nShips];
      return void (m && goToShip(m.i, mode, arrival));
    }
    if (index >= destinations.length + sites.length) return orderCarrier(starOrders[index - destinations.length - sites.length].order, mode === 'fast' ? 1 : 0.5);
    if (index >= destinations.length) return goToSite(sites[index - destinations.length], mode);
    if (ship.clampedTo) return pairCourse(destinations[index], mode, arrival); // the pair: the rock's autopilot (sim/pairpilot.ts)
    if (ship.landed) return say('Standing on the ground: lift off first (3: climb to orbit)');
    if (away()) {
      // Aboard a carrier she goes where the carrier goes. Alone, the ship flies in to a parking orbit by the
      // place asked for, under the same guidance as any arrival, and the ordinary autopilot takes over there.
      if (cross.carrier) return void say('Berthed on a carrier under way: choose a star, Sol, or stop');
      // A place in the system she is in: back to ordinary orbits, and the ordinary autopilot plans from there.
      if (sysOf(destinations[index]) !== cross.frame || !leaveStarFlight()) return comeInTo(destinations[index], mode, arrival);
    }
    if (ship.burn) return;
    if (arrival.ring !== undefined) return void ringCourse(destinations[index], mode, arrival.ring); // into the rings (sim/ringorbit.ts)
    // The autopilot takes the ship back from hand control, letting go of the station first.
    if (ship.docked) undock(ship);
    stopDocking('Go to took over');
    stopSurface();
    flight.on = false;
    ship.setFree(false);
    if (ship.free) return void say('On a path into the ground: climb to orbit first (3)'); // (landing) rails would see only the mean radius
    ship.nodes = [];
    Object.assign(auto, { target: destinations[index], mode, legs: 0, status: 'Plotting…', arrival: withOverfly(destinations[index], arrival) });
  },
  burn: (index, way, dvKms) => {
    const nb = destinations.length + landingSites().length;
    const o = index >= nb ? starOrders[index - nb].order : null;
    const toward = o?.kind === 'star' ? ensureSystem(o.star) : o?.kind === 'sol' ? SOLSYS : null;
    orderCarrier({ kind: 'burn', way: way === 'star' && !toward ? 'bow' : way, toward, dv: dvKms * 1e3 }, 1);
  },
  cancelCourse: () => {
    if (cross.ship && (cross.ship.goal || cross.ship.stopping || cross.ship.burnLeft > 0)) {
      cross.ship.coast();
      say('Drive cut: coasting');
    }
    if (auto.target || bgo.target) auto.status = 'Autopilot cancelled';
    if (pairPilot) stopPairPilot(), (auto.status = 'Autopilot cancelled: she stays clamped');
    pairLast = null; // (Cancel also clears a stopped trip's line)
    if (ringPilot) stopRingPilot(), (auto.status = 'Ring orbit autopilot cancelled');
    if (giantPilot) stopGiantPilot(), (auto.status = 'Free-air autopilot cancelled');
    pairOffer = null;
    ringOffer = null;
    overflyWatch = null;
    auto.target = null;
    bgo.target = null;
    stopSurface(); // and the landing autopilot
  },
  starAdvice,
  status: () => (cross.ship ? cross.status : surface ? surface.status : pairPilot ? pairPilot.status : ringPilot ? ringPilot.status : giantPilot ? giantLine(giantPilot) : auto.target ? auto.status : overflyLine(auto.status)),
  overflyPreview: (index, a) => overflyPreview(index, a),
  ports: (index) => {
    const st = index < destinations.length ? destinations[index] : null;
    return st && portChoosable(st) ? portMenu(st) : null;
  },
  choosePort: (index, value) => {
    const st = index < destinations.length ? destinations[index] : null;
    if (st) say(choosePort(st, value === 'auto' ? 'auto' : Number(value)), 7000);
  },
  // The landing buttons: from any orbit low enough for the descent autopilot (600 km, sim/surfacepilot.ts), not only
  // once the surface readout comes on at 100 km. If the orbit is too lopsided, the pilot says what it needs.
  nearSurface: () => nearGround(),
  landing: (what, at) => void (what === 'pad' ? landAtPad() : what === 'here' ? landHere() : what === 'point' ? landAtChosen(at) : climbToOrbit()),
  grapple: () => {
    if (ship.clampedTo) return 'release';
    const rock = rockAtHand(); // a boulder beside her, or the body she is round
    if (!cross.ship && !ship.docked && !ship.crashed && !!econ.account.grapple && rock === ship.parent && ringTakeable()) return 'clamp'; // a ring piece to take
    return !cross.ship && !ship.docked && !ship.crashed && !!econ.account.grapple && !clampRefusal(rock)
      && (rock !== ship.parent || Math.hypot(ship.r.x, ship.r.y, ship.r.z) < 20 * rock.def.radius + 5000) ? 'clamp' : null;
  },
  boulders: () => boulderRows,
  boulderGo: (id) => void boulderGo(id),
  giant: () => {
    if (cross.ship || ship.docked || ship.crashed || ship.airRating !== 'deep' || !airOf(ship.parent.def)?.bottomless) return null;
    const f = floats.find((x) => x.body === ship.parent.def.id && x.air.bottomless) ?? null;
    if (ship.landed) return { down: false, up: true, station: null };
    const air = inDeepAir() || (!!giantPilot && !['clear', 'wait', 'deorbit'].includes(giantPilot.phase));
    return { down: !air || giantPilot?.phase === 'hover', up: air, station: f && (!air || giantPilot?.phase === 'hover') ? f.def.name : null };
  },
  giantAct: (what, bar, way) => {
    if (what === 'station') {
      const f = floats.find((x) => x.body === ship.parent.def.id && x.air.bottomless);
      if (f) giantLand(f);
      return;
    }
    void (what === 'down' ? giantDescend(bar, way) : giantClimb());
  },
  grappleAct: (what) => void (what === 'clamp' ? clampAtPole() : what === 'clampeq' ? clampAtEquator() : releaseRock()),
});

// ---------- lining an orbit up over a place (src/sim/overfly.ts) ----------
// Go to a planet or moon with "Pass over" chosen: after the orbit asked for,
// the autopilot turns its plane (one burn at a node) so the ground track
// passes over the place as the world turns. "Time it for a landing" sets the
// plane for where the place will be when a lander's descent starts braking:
// the lander on her cradle (a Lighter, else a pinnace), or the ship herself.
// Released from the cradle, a lander keeps her host's orbit and its line-up.
/** The place being passed over, for the status line: kept after arrival until another course or Cancel. */
let overflyWatch: { body: Body; site: OverflySite; landing: boolean } | null = null;
/** Was the orbit lined up over a place on this world with Pass over? Then the landing autopilot waits for the pass it was lined up for (SurfacePilot.land lineUp). */
function linedUpOver(b: Body): boolean {
  return !!overflyWatch && overflyWatch.body === b;
}
/** The places on a world to offer (its bases, floating stations' decks), degrees. */
function overflySites(b: Body): { id: string; name: string; lat: number; lon: number }[] {
  return landingSites().filter((s) => s.body === b.def.id).map((s) => ({ id: s.id, name: s.name, lat: s.lat, lon: s.lon }));
}
/** The lander a line-up for a landing is timed for: one on her cradle that can land (a Lighter first, then a pinnace), else the ship herself. */
function overflyLander(): Ship {
  const riders = fleet.carried(fleet.current);
  return (riders.find((c) => c.cls === 'lighter') ?? riders.find((c) => c.cls === 'lander'))?.ship ?? ship;
}
/** That lander's lead for a line-up from where `from` is (SurfacePilot.landingLead), s. */
function overflyLead(body: Body, o: { lat: number; lon: number }, from: Ship): number {
  const probe = Object.create(overflyLander()) as Ship; // (her drive, legs and air figures; the orbit of the ship planning)
  Object.assign(probe, { parent: from.parent, el: from.el, t: from.t, r: { ...from.r }, v: { ...from.v } });
  return SurfacePilot.landingLead(probe, body, { kind: 'point', lat: o.lat, lon: o.lon });
}
/** The arrival with its line-up wired to the lander's lead, and the place remembered for the status line. */
function withOverfly(target: Body, a: ArrivalChoice): ArrivalChoice {
  const o = a.overfly;
  if (!o || !(target.soi > 0)) {
    overflyWatch = null;
    return a;
  }
  overflyWatch = { body: target, site: { name: o.name, lat: o.lat, lon: o.lon }, landing: o.landing };
  return { ...a, overfly: { ...o, aimEarly: o.landing ? (s: Ship) => overflyLead(target, o, s) : undefined } };
}
let overflyCache: { at: number; text: string } = { at: 0, text: '' };
/** The status line once arrived: when she next passes over the place, kept up to date (once a second). */
function overflyLine(status: string): string {
  const w = overflyWatch;
  if (!w || ship.parent !== w.body || ship.landed || ship.crashed || ship.burn || !(ship.el.e < 0.95)) return status;
  const wall = performance.now();
  if (wall - overflyCache.at > 1000) {
    const p = nextPass(w.body, ship.el, ship.t, w.site);
    overflyCache = {
      at: wall,
      text: p ? `Passes over ${w.site.name} in ${fmtDuration(p.t - ship.t)} (cross-track ${p.miss < 10e3 ? (p.miss / 1e3).toFixed(1) : Math.round(p.miss / 1e3).toLocaleString('en')} km)` : `No pass over ${w.site.name} soon`,
    };
  }
  return overflyCache.text;
}
let previewCache: { key: string; at: number; text: string } = { key: '', at: 0, text: '' };
/** The plan panel's line under "Pass over": what lining up would take from her orbit now (every two seconds at most). */
function overflyPreview(index: number, a: ArrivalChoice): string {
  const b = destinations[index], o = a.overfly;
  if (!b || !o || !(b.soi > 0)) return '';
  const key = `${b.def.id}|${o.lat}|${o.lon}|${o.incl}|${o.pick}|${o.landing}|${ship.parent.def.id}`;
  const wall = performance.now();
  if (key === previewCache.key && wall - previewCache.at < 2000) return previewCache.text;
  let text: string;
  if (ship.parent !== b || ship.landed || !(ship.el.e < 0.95)) {
    text = `Once in orbit round ${b.def.name}: one plane change at a node, timed so it turns ${o.name} under her${o.landing ? ' (for a landing)' : ''}.`;
  } else {
    const p = planOverfly(b, ship.el, ship.t, o, { incl: o.incl, pick: o.pick, accel: ship.accel, aimEarly: o.landing ? overflyLead(b, o, ship) : 0 });
    const dv = (x: number) => (x < 100 ? `${x.toFixed(1)} m/s` : `${(x / 1e3).toFixed(2)} km/s`);
    text = !p.ok ? p.reason! : !p.node
      ? `This orbit already passes over ${o.name}, in ${fmtDuration(p.tPass - ship.t)}.`
      : `From this orbit: turn the plane ${p.turn.toFixed(1)}° (to ${p.incl.toFixed(1)}° inclination), ${dv(p.dv)}, burn in ${fmtDuration(p.tBurn - ship.t)}; first pass over ${o.name} in ${fmtDuration(p.tPass - ship.t)}.`
        + (p.alt ? ` (${p.picked}; the ${p.alt.pick} pass: ${dv(p.alt.dv)}, over it in ${fmtDuration(p.alt.tPass - ship.t)})` : '')
        + (p.highOrbit ? ` Through a high orbit it would cost ${dv(p.highOrbit.dv)} (${fmtDuration(p.highOrbit.time)} more): not flown.` : '');
  }
  previewCache = { key, at: wall, text };
  return text;
}

/** The parking orbit for a surface site, m over its body's mean radius: 50 km, or higher over tall peaks (sim/landings.ts descentFor). */
function siteOrbit(site: SurfaceSite): number {
  return descentFor(surfOf(sys.get(site.body)), site.groundRadius, ship.accel).orbit;
}

/** Go to a surface site: by the ordinary autopilot to a low orbit round its body, then down on a free pad. */
function goToSite(site: SurfaceSite, mode: PlanMode) {
  const held = clampHoldNote();
  if (held) return void say(held, 10000);
  if (ship.clampedTo) return void say(`Clamped to ${ship.clampedTo.def.name}: a pair cannot land. Go to a station or an orbit with it, or let go first (u)`, 9000);
  const body = sys.get(site.body);
  // A floating station's deck: landers only (sim/aerostat.ts deckRefusal: torch drives keep out of its air).
  const deck = floatOfSite(site);
  const noDeck = deck ? deckRefusal(ship, deck) : null;
  if (noDeck) return void say(noDeck, 9000);
  const arrival = { altitude: siteOrbit(site), land: site.id };
  const short = crewHold();
  if (short) return void say(short, 9000);
  if (away()) {
    if (cross.carrier) return void say('Berthed on a carrier under way: choose a star, Sol, or stop');
    return comeInTo(body, mode, arrival);
  }
  if (ship.burn) return;
  // A ship that cannot land here (barque, privateer, lugger; or any ship with a lander on her cradle):
  // fly her to the low orbit over the site, and say how to send the lander (or another ship) down.
  if ((ship.noLanding || ship.carrying) && !ship.landed) {
    const then = ship.carrying
      ? `then launch ${ship.carrying} (6: fleet), switch to her, and Go to ${site.name}`
      : `${ship.noLanding}`;
    if (ship.parent === body && !ship.docked) return void say(`Over ${body.def.name}: ${then}`, 9000);
    if (ship.docked) undock(ship);
    stopDocking();
    stopSurface();
    flight.on = false;
    ship.setFree(false);
    if (ship.free) return void say('On a path into the ground: climb clear first');
    ship.nodes = [];
    ship.armed = false;
    Object.assign(auto, { target: body, mode, legs: 0, status: 'Plotting…', arrival: { altitude: siteOrbit(site) } });
    return void say(`To a low orbit over ${site.name} on ${body.def.name}; ${then}`, 9000);
  }
  if (ship.landed) {
    return void say(landedBase()?.site.id === site.id ? `Already down at ${site.name}` : 'Standing on the ground: lift off first (3: climb to orbit)');
  }
  if (ship.docked) undock(ship);
  stopDocking();
  stopSurface();
  flight.on = false;
  ship.setFree(false);
  if (ship.free) return void say('On a path into the ground: climb to orbit first (3)');
  ship.nodes = [];
  ship.armed = false;
  // Already round it in a low, round orbit: straight down. Otherwise the transfer first.
  if (ship.parent === body) {
    try {
      const sb = deck ? surfOf(body) : body;
      const pad = choosePad(site, ship, sb);
      if (!pad) return void say(noFreePad(site), 8000);
      surface = SurfacePilot.land(ship, sb, { kind: 'pad', site: site.id, pad: pad.id }, linedUpOver(sb));
      nearField.setPadClaim(playerPadClaim(), state.t);
      return void say(surface.status);
    } catch (e) {
      surface = null;
      if (ship.legs && ship.legsLost) return void say((e as Error).message, 9000); // no legs: said, and she stays up
    }
  }
  Object.assign(auto, { target: body, mode, legs: 0, status: 'Plotting…', arrival });
}

function minDist(t: Target) {
  return t.radius * (t.kind === 'ship' ? 1.5 : 1.15);
}

function setFocus(t: Target) {
  state.focus = t;
  state.dist = t.radius * 4;
}

const canvas = renderer.domElement;
const starUi = createStarUi(catalogue, sky, {
  accel: () => ship.accel,
  from: () => (cross.ship || here() !== SOLSYS ? shipFromSol({ x: 0, y: 0, z: 0 }) : null),
  departLabel: (s) => {
    if (s.pc === null) return null;
    const st = cross.carrier ?? ship.docked?.station;
    if (st && isCarrier(st)) {
      const fare = passageFare({ kind: 'star', star: s }, 1);
      const cost = !fare ? 'paid' : `fare ${fmtCr(fare.cost)}${fare.cost > econ.account.credits ? ` (you have ${fmtCr(econ.account.credits)})` : ''}`;
      return `Set course for ${starLabel(s)} aboard ${st.def.name}: ${cost}`;
    }
    if (ship.docked || ship.crashed || ship.landed) return null;
    // The ship herself: say how long her tanks make it.
    const o = shipFromSol({ x: 0, y: 0, z: 0 }), d = s.pc * PARSEC;
    const dist = Math.hypot(s.dir[0] * d - o.x, s.dir[1] * d - o.y, s.dir[2] * d - o.z);
    const years = dist / Math.max(1, 0.48 * (cross.ship ? cross.ship.dvBudget - cross.ship.dvUsed : ship.dvLeft)) / 3.15576e7;
    return `Set course for ${starLabel(s)} in this ship: about ${Math.round(years).toLocaleString('en')} years`;
  },
  depart: (s) => orderCarrier({ kind: 'star', star: s }, 1),
  // A star is hidden if a planet, moon or the Sun is in front of it.
  hidden: (d) =>
    views.some((v) => {
      const p = v.object.position, along = p.x * d[0] + p.y * d[1] + p.z * d[2];
      return !!v.target.body && along > 0 && p.lengthSq() - along * along < v.target.radius ** 2;
    }),
});

// The star map (m): its own scene and camera, drawn instead of the usual view while open.
const mapShip = vec3();
const starMap = createStarMap(renderer, catalogue, {
  ship: (out) => {
    shipFromSol(mapShip);
    out[0] = mapShip.x / LIGHT_YEAR; out[1] = mapShip.y / LIGHT_YEAR; out[2] = mapShip.z / LIGHT_YEAR;
  },
  shipName: () => (cross.ship && cross.carrier ? cross.carrier.def.name : 'Packet'),
  course: (out) => {
    const T = cross.ship ? cross.dest : null;
    if (!T) return null;
    out[0] = T.origin.x / LIGHT_YEAR; out[1] = T.origin.y / LIGHT_YEAR; out[2] = T.origin.z / LIGHT_YEAR;
    return T.name;
  },
  visited: () => systems,
  select: (s) => starUi.select(s),
  selected: () => starUi.selected(),
});
document.getElementById('mapbtn')!.addEventListener('click', (e) => {
  (e.currentTarget as HTMLElement).blur();
  starMap.toggle();
});

// The camera: drag (one finger) to look, wheel or pinch (two fingers) to zoom, a click or tap picks a star.
const pointers = new Map<number, { x: number; y: number }>();
const pressed = { x: 0, y: 0 };
let pinchFrom = 0, wasPinch = false;
const pinchSpan = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
const zoomBy = (f: number) => { state.dist = Math.max(minDist(state.focus), Math.min(1e13, state.dist * f)); };
canvas.addEventListener('pointerdown', (e) => {
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  canvas.setPointerCapture(e.pointerId);
  if (pointers.size === 1) {
    pressed.x = e.clientX;
    pressed.y = e.clientY;
    wasPinch = false;
  } else if (pointers.size === 2) {
    pinchFrom = pinchSpan();
    wasPinch = true;
  }
});
const pointerGone = (e: PointerEvent) => {
  if (!pointers.delete(e.pointerId)) return false;
  if (pointers.size === 2) pinchFrom = pinchSpan();
  return true;
};
canvas.addEventListener('pointerup', (e) => {
  if (!pointerGone(e)) return;
  // A click or tap that was not a drag (nor part of a pinch) picks the star under the pointer.
  if (pointers.size === 0 && !wasPinch && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < (e.pointerType === 'touch' ? 10 : 4)) starUi.click(e.clientX, e.clientY);
});
canvas.addEventListener('pointercancel', (e) => void pointerGone(e));
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX;
  p.y = e.clientY;
  if (pointers.size >= 2) {
    // Two fingers: pinch to zoom (spreading them brings the camera in).
    const span = pinchSpan();
    if (pinchFrom > 0 && span > 0) zoomBy(pinchFrom / span);
    pinchFrom = span;
    return;
  }
  if (wasPinch) return; // the finger left after a pinch: no sudden look
  state.yaw -= dx * 0.005;
  state.pitch = Math.max(-1.55, Math.min(1.55, state.pitch + dy * 0.005));
});
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    zoomBy(Math.exp(e.deltaY * 0.0015));
  },
  { passive: false },
);
// The controls popup (? or the Controls button) and, on touch screens, the button bar (ui/controls.ts, ui/touch.ts).
const touchOn = detectTouch(navigator.userAgent, navigator.platform, navigator.maxTouchPoints ?? 0, location.search);
const controlsUi = createControlsUi({ touch: touchOn });
const creditsUi = createCredits();
void creditsUi;
const touchUi = touchOn
  ? createTouchUi({
      press: (key, shift) => void pressKey(key, shift),
      hold: (key, down) => (down ? void pressKey(key) : void held.delete(key)),
      action: (id) => void (id === 'plan' && document.body.classList.toggle('planhidden')),
    })
  : null;
// On a phone the autopilot panel would cover most of the view: it starts tucked away (the Autopilot button shows it).
if (touchOn && innerWidth < 700) document.body.classList.add('planhidden');
let controlsAt = -Infinity;
/**
 * The landing buttons (1 pad, 2 here, 3 climb to orbit), on the plan panel and the touch strip alike: from any
 * orbit low enough for the descent autopilot (600 km, sim/surfacepilot.ts), not only once the surface readout
 * comes on at 100 km; so a climb stopped above that height (out of Venus's air, say) can be taken up again.
 */
function nearGround(): boolean {
  return !!sread || !!ship.landed
    || (!cross.ship && !ship.docked && !ship.crashed && !!groundFor(surfOf(ship.parent))
      && Math.hypot(ship.r.x, ship.r.y, ship.r.z) - ship.parent.def.radius < 600e3);
}
/** What she is doing, for the controls popup's order and the touch buttons (ui/controlsdata.ts). */
function controlContext(): ControlContext {
  const ap = ship.docked || ship.landed || cross.ship ? null : nearStation();
  return {
    mapOpen: starMap.open,
    docked: !!ship.docked,
    landed: !!ship.landed || !!ship.habLanded,
    nearSurface: nearGround() || !!ship.habitat,
    surfacePilot: !!surface || !!habPilot,
    nearStation: !!ap && ap.range <= 20e3,
    docking: !!docking,
    handFlying: flight.on,
    clamped: !!ship.clampedTo || !!ship.landed?.clamped,
    grapple: !!ship.grapple,
    miningGear: !!econ.account.gear,
    harvest: fleet.current.cls === 'whaler' && ship.parent.def.id === 'saturn' && !ship.landed && !ship.docked,
    starFlight: !!cross.ship && !cross.carrier,
    fleetSize: fleet.ships.length,
    armed: armedNow(),
    driving: !!driving,
    gig: gig.active() && !ship.crashed,
    gigFlying: gig.flying(),
    phorcys: !!under.helm(),
    under: under.below && !under.helm(),
    rover: (!!ship.landed && pool.aboard(fleet.current.id).length > 0) || pool.out(ship.parent.def.id).some((u) => u.st!.hull > 0),
  };
}
/** Each frame: a few times a second, the popup and the touch bar follow what she is doing. */
function controlsTick(now: number): void {
  if (now - controlsAt < 250) return;
  controlsAt = now;
  const c = controlContext();
  controlsUi.update(c);
  touchUi?.update(c);
}
// Buttons and menus give focus back once used, so the keyboard keeps driving the game.
// (A menu only does so once a choice is made: letting go on the opening click would shut it.)
for (const [type, what] of [['click', 'button'], ['change', 'select']]) {
  document.getElementById('plan')!.addEventListener(type, (e) => {
    (e.target as HTMLElement).closest<HTMLElement>(what)?.blur();
  });
}
// ---------- hand flying ----------
let stations = sys.bodies.filter((b) => b.def.kind === 'station');
/** Visitors on unbound orbits in this system (Rama): solid, so checked for collisions like the stations. */
let visitors: Body[] = [];
/** portAuto: the port view came on by itself (near a station), so it goes off by itself too. */
const flight = { on: false, note: '', noteUntil: 0, portView: false, portAuto: false, lights: false };
const held = new Set<string>();
const FLIGHT_KEYS = new Set(['w', 'a', 's', 'd', 'q', 'e', 'i', 'j', 'k', 'l', 'h', 'n']);
const dockDisplay = createDockingDisplay();
let dockMenuAt = 0;
const fmtLy = (m: number) => (m < 0.01 * LIGHT_YEAR ? `${(m / AU).toFixed(m < 100 * AU ? 2 : 0)} AU` : `${(m / LIGHT_YEAR).toFixed(3)} ly`);
const say = (text: string, ms = 4000) => {
  flight.note = text;
  flight.noteUntil = performance.now() + ms;
};

/** The docking autopilot, while it has the ship: into a station's port, or a pinnace onto her host's cradle (sim/cradlepilot.ts). */
let docking: DockPilot | CradlePilot | null = null;

function startDocking(station: Body) {
  if (ship.burn || ship.crashed || ship.docked) return;
  // The latches, thrusters strong enough to fly her in (sim/damage.ts autoDockRefusal), and something to push with
  // (a tender's thrusters feed from either tank: ship.ts THRUSTER_VE). Refused: she stays holding station where she is.
  const broken = autoDockRefusal(ship.parts) ?? ship.thrustRefusal();
  if (broken) return void say(broken, 7000);
  auto.target = null;
  ship.nodes = [];
  ship.armed = false;
  flight.on = false;
  held.clear();
  flight.lights = true;
  // The port booked from the Port menu (sim/portchoice.ts), if it is at this station and still good; else a port no other
  // ship holds (sim/harbour.ts), the nearest, held for her while she docks.
  if (portChoice && portChoice.station !== station) releasePortChoice(`Port ${portName(portChoice)} at ${portChoice.station.def.name} released: docking at ${station.def.name}`);
  if (portChoice) checkPortChoice(false);
  const free = dockPortFor(portChoice, station, () => inSol() && station.def.kind === 'station' ? nearField.portForPlayer(station.def.id, shipTarget.pos, state.t, lyingAt(station, false)) : null); // (the NPCs' own ports: the harbour's)
  docking = new DockPilot(ship, station, free);
}

// ---------- choosing a docking port (sim/portchoice.ts) ----------
/** A station or carrier whose ports can be chosen (not a visitor: its ports turn with it). */
const portChoosable = (st: Body) => canDock(st) && !isVisitor(st);
const portName = (c: { station: Body; port: number }) => stationPorts(c.station)[c.port]?.name ?? String(c.port + 1);
/** Your own ships lying docked at a station: port index to name (her port nearest the station's). */
function ownAtPorts(station: Body): Map<number, string> {
  const out = new Map<number, string>();
  const ports = stationPorts(station);
  for (const fs of fleet.ships) {
    const d = fs.ship.docked;
    if (!d || d.station !== station || d.q || fs === fleet.current) continue;
    const sp = qrotate(fs.ship.q, portOf(fs.ship).pos, vec3());
    const x = d.offset.x + sp.x, y = d.offset.y + sp.y, z = d.offset.z + sp.z;
    let best = -1, bd = 30;
    ports.forEach((p, k) => { const dd = Math.hypot(x - p.pos.x, y - p.pos.y, z - p.pos.z); if (dd < bd) { bd = dd; best = k; } });
    if (best >= 0) out.set(best, fs.name);
  }
  return out;
}
/** Every port of a station, with how it stands for her now. */
function portList(station: Body): PortRow[] {
  const states = inSol() && station.def.kind === 'station' ? nearField.portStates(station.def.id, state.t) : null;
  const d = ship.docked?.station === station ? stationPorts(station).indexOf(approach(ship, station).port) : null;
  return portRows({
    station, rel: vec3(shipTarget.pos.x - station.pos.x, shipTarget.pos.y - station.pos.y, shipTarget.pos.z - station.pos.z),
    states, own: ownAtPorts(station), greatOnly: ship.greatBerth && isCarrier(station),
    booked: portChoice?.station === station ? portChoice.port : null, docked: d,
  });
}
/** The Port menu for a station (autopilot panel and docking display). */
function portMenu(station: Body): PortMenu {
  const rows = portList(station);
  const near = nearestFree(rows);
  return {
    auto: `Nearest free (auto)${near ? `: now port ${near.name}` : ''}`,
    rows: rows.map((r) => ({ value: String(r.index), text: portRowText(r, state.t), ok: r.ok })),
    chosen: portChoice?.station === station ? String(portChoice.port) : 'auto',
  };
}
/** Let go of the booked port (back to auto); `why` is said if given. */
function releasePortChoice(why?: string): void {
  if (!portChoice) return;
  portChoice = null;
  if (docking instanceof DockPilot) return void (why && say(why, 7000)); // (the docking autopilot's own hold stays until it stops)
  nearField.releasePilot();
  if (why) say(why, 7000);
}
/** A docking autopilot flying to that station is turned to the port now chosen (or to the nearest free). */
function redock(station: Body): void {
  if (docking instanceof DockPilot && docking.station === station && !ship.docked) { stopDocking(); startDocking(station); }
}
/**
 * Book port `v` (index, or 'auto') of a station for her: through the harbour where it has one, so NPC traffic is not
 * given it. A docking autopilot already flying to that station is turned to the new port. Returns what to tell her.
 */
function choosePort(station: Body, v: number | 'auto'): string {
  if (v === 'auto') {
    const had = portChoice?.station === station;
    releasePortChoice();
    if (had) redock(station);
    return `Port at ${station.def.name}: nearest free (auto)`;
  }
  if (!portChoosable(station)) return `${station.def.name} has no ports to choose`;
  if (ship.docked?.station === station) return `Docked at ${station.def.name}: undock first to choose another port`;
  const rows = portList(station), r = rows[v];
  const fail = (why: string) => {
    const had = portChoice?.station === station;
    releasePortChoice();
    if (had) redock(station);
    return `Port ${r?.name ?? v} at ${station.def.name} not booked: ${why}. Docking will use the nearest free port (auto)`;
  };
  if (!r) return fail('no such port');
  if (!r.fits) return fail(`too small for her ${SHIP_CLASSES[fleet.current.cls].name.toLowerCase()} (great berths only)`);
  if (r.state === 'yours') return fail(`your ${r.by} is docked there`);
  if (r.state === 'taken' || r.state === 'reserved' || r.state === 'cramped') return fail(portRowText(r, state.t).replace(/^port [^:]+: /, '').split(', ')[0]);
  if (inSol() && station.def.kind === 'station' && nearField.portStates(station.def.id, state.t)) {
    const why = nearField.bookPort(station.def.id, v, state.t, lyingAt(station, false));
    if (why) return fail(why);
  } else if (portChoice) releasePortChoice();
  portChoice = { station, port: v };
  redock(station);
  return `Port ${r.name} at ${station.def.name} booked for you (${r.where}, ${r.side === 'side-on' ? 'side-on' : `${r.side} side`})`;
}
let portCheckAt = 0;
/** Is the booked port still good? A port taken after all (or a ship of yours there, or the station gone) falls back to auto, with a message. */
function checkPortChoice(redirect = true): void {
  const c = portChoice;
  if (!c) return;
  if (!sys.bodies.includes(c.station)) return releasePortChoice(`Port ${portName(c)} released: ${c.station.def.name} is not in this system`);
  if (ship.docked && !bookingKept(c.station, { kind: 'docked', at: ship.docked.station })) { portChoice = null; return; } // docked there: the booking has done its work
  const r = portList(c.station)[c.port];
  let why: string | null = !r ? 'no such port' : r.state === 'yours' ? `your ${r.by} is docked there` : null;
  if (!why && r && r.state !== 'booked' && inSol() && c.station.def.kind === 'station' && nearField.portStates(c.station.def.id, state.t)) {
    // Held through the harbour; if the hold was lost (an NPC at it after all), book it again or give up.
    why = nearField.bookPort(c.station.def.id, c.port, state.t, lyingAt(c.station, false));
  }
  if (!why) return;
  releasePortChoice(`Port ${portName(c)} at ${c.station.def.name} is no longer yours (${why}): docking will use the nearest free port (auto)`);
  if (redirect) redock(c.station);
}
/** Each frame: check the booking about once a second; undocking from the station a booking is at lets it go. */
let portDockedAt: Body | null = null;
function portChoiceTick(now: number): void {
  const at = ship.docked?.station ?? null;
  if (portDockedAt && !at && portChoice && !bookingKept(portChoice.station, { kind: 'undock', from: portDockedAt })) releasePortChoice();
  portDockedAt = at;
  if (now - portCheckAt < 1000) return;
  portCheckAt = now;
  checkPortChoice();
}
/** The port the docking display reads off: the docking autopilot's, else the booked one at that station, else none (the nearest). */
function targetPort(station: Body): { port: Port; label: PortLabel } | null {
  if (docking instanceof DockPilot && docking.station === station) return { port: docking.port, label: portChoice?.station === station ? 'booked' : 'autopilot' };
  if (portChoice?.station === station) { const p = stationPorts(station)[portChoice.port]; if (p) return { port: p, label: 'booked' }; }
  return null;
}

function dockedNote(): string {
  const st = ship.docked?.station;
  if (st && isVisitor(st)) return `Docked at ${st.def.name}, turning with it. u: undock`;
  return `Docked at ${st?.def.name ?? 'the station'}. Station services: b`;
}

/** The autopilot inside Rama (land, or climb and out), while it has the ship. */
let habPilot: HabPilot | null = null;
function stopHabPilot() {
  habPilot?.letGo();
  habPilot = null;
}
function startHabPilot(mode: 'land' | 'climb') {
  const b = ship.habitat;
  if (!b || ship.habLanded || ship.crashed) return;
  setFlight(true); // (stops any other autopilot)
  held.clear();
  habPilot = new HabPilot(ship, b, mode);
  say(mode === 'land' ? 'Landing autopilot: down where she is. 1/2/3 or r: take over' : 'Autopilot: up to the axis and out through the north passage. 1/2/3 or r: take over', 6000);
}

/**
 * End any docking autopilot. One still flying her (not docked, not wrecked) never ends silently: `why` is said
 * (empty: the caller says it itself).
 */
function stopDocking(why = 'another order took the ship') {
  if (docking && docking.phase !== 'docked' && !ship.docked && !ship.crashed && why) say(`Auto-docking ended: ${why}`, 8000);
  docking?.letGo();
  docking = null;
}

function setFlight(on: boolean) {
  if (on && (ship.burn || ship.crashed)) return;
  const takeOver = !!docking || !!surface || !!habPilot || !!pairPilot; // the landing autopilots too, and the rock's
  stopDocking('you have the controls');
  stopSurface();
  stopHabPilot();
  stopPairPilot();
  stopRingPilot();
  stopGiantPilot();
  if (takeOver && !on) on = true; // r during an automatic docking hands the ship to the pilot
  flight.on = on;
  held.clear();
  if (on) {
    // Hand flying takes over from any plan.
    auto.target = null;
    ship.nodes = [];
    ship.armed = false;
    state.warp = Math.min(state.warp, 1);
    // Close to a station, start with the view out of the port and the lights on.
    const ap = nearStation();
    if (ap && ap.range < 5000) flight.portView = flight.portAuto = flight.lights = true;
  } else flight.portView = false;
  ship.setFree(on);
  if (!on && ship.free) say('On a path into the ground: she stays in free flight'); // (landing) rails would see only the mean radius
}

/** The station nearest the ship, if they orbit the same body. */
function nearStation(): Approach | null {
  let best: Approach | null = null;
  for (const st of visitors.length ? [...stations, ...visitors] : stations) {
    if (st.parent !== ship.parent) continue;
    const ap = approach(ship, st);
    if (!best || ap.range < best.range) best = ap;
  }
  return best;
}

/** Read the keys into the ship's controls. */
function fly() {
  const c = ship.controls;
  const on = (k: string) => (flight.on && held.has(k) ? 1 : 0);
  c.thrust.x = on('h') - on('n'); // forward / back
  c.thrust.y = on('j') - on('l'); // left / right
  c.thrust.z = on('i') - on('k'); // up / down
  c.torque.x = on('e') - on('q'); // roll right / left
  c.torque.y = on('w') - on('s'); // nose down / up
  c.torque.z = on('a') - on('d'); // nose left / right
  c.fine = flight.on && held.has('shift');
  if (!flight.on) c.main = 0; // the main drive's throttle is set by its own keys (surface group)
}

addEventListener('keyup', (e) => { held.delete(e.key.toLowerCase()); gig.keyUp(e.key.toLowerCase()); });
addEventListener('blur', () => { held.clear(); gig.clearKeys(); });
addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return; // typing a number
  // Shift with a digit: the digit, shifted (shift+5 is '%' on most layouts; the grapple's out/stow key).
  const k = e.shiftKey && /^Digit\d$/.test(e.code) ? e.code.slice(5) : e.key;
  if (pressKey(k, e.shiftKey, e.repeat) === PREVENT) e.preventDefault();
});
/** pressKey's answer when the browser's own use of the key is to be stopped. */
const PREVENT = Symbol('prevent');
/** Full screen on and off (Shift+F, the bar's button). iPhones refuse it to pages: there, Add to Home Screen opens the game without the browser's bars. */
function toggleFullScreen(): void {
  const d = document as Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  if (d.fullscreenElement || d.webkitFullscreenElement) return void (d.exitFullscreen ? d.exitFullscreen() : d.webkitExitFullscreen?.());
  if (el.requestFullscreen) return void el.requestFullscreen().catch(() => say('Full screen refused by the browser'));
  if (el.webkitRequestFullscreen) return void el.webkitRequestFullscreen();
  say('This browser cannot go full screen. On an iPhone: Share, then Add to Home Screen, and open the game from there', 8000);
}
{
  // On the save bar, after Credits.
  const btn = document.createElement('button');
  btn.textContent = '⛶';
  btn.title = 'Full screen on / off (Shift+F)';
  btn.addEventListener('click', () => { btn.blur(); toggleFullScreen(); });
  const place = () => { const bar = document.getElementById('savebar'); if (bar) setTimeout(() => bar.append(btn), 0); else requestAnimationFrame(place); };
  place();
}
/**
 * A key pressed: from the keyboard, or from a touch button (ui/touch.ts), so both share one path.
 * Every key handled here (and in surfaceKey) is listed in ui/controlsdata.ts; controlsdata.test.ts checks.
 */
function pressKey(rawKey: string, shiftKey = false, repeat = false): unknown {
  const key = rawKey.toLowerCase();
  // The controls panel: ? (or /) toggles it, Esc closes it first.
  if (key === '?' || key === '/') return controlsUi.toggle();
  if (key === 'escape' && controlsUi.open) return controlsUi.close();
  // The star map: m or Esc closes it; while open only its own keys and the time-warp keys work.
  if (key === 'm' || (starMap.open && rawKey === 'Escape')) return starMap.toggle();
  if (starMap.open && (starMap.key(key) || !(rawKey === ',' || rawKey === '.' || rawKey === ' '))) return;
  if (under.below && underKey(key, rawKey, shiftKey)) return PREVENT; // under the ice (sim/undersea.ts): the smack's keys at her helm; the ship's held off
  if (key === '0') return void roverKey0(); // rovers: drive one off the landed ship, take her wheel, leave her or drive her aboard
  if (driving && roverKey(key)) return PREVENT; // driving a rover: her keys (W S A D X G C), and the ship's flying keys held off
  if (gig.active() && gig.key(key, shiftKey)) return PREVENT; // flying a gig (src/gigflight.ts): her own keys; the rocket's held off
  if (key === 'p' && !repeat) return shiftKey ? void loadSlot('quick') : quickSave(); // saved games
  if ((key === 'r' || key === 'g') && cross.ship && !cross.carrier) return say('In star flight: use the Go to menu (Sol, Stop or a star), or Clear to cut the drive');
  if (key === 'r') { const held = !flight.on && clampHold ? clampHoldNote() : null; return held ? void say(held, 10000) : setFlight(!flight.on); }
  if (key === 'g') {
    if (docking) return stopDocking(''), setFlight(true), say('Docking cancelled: you have control');
    if (ship.habitat) return say(`Inside ${ship.habitat.def.name}: fly out up the axis through the north passage first`);
    // A pinnace within a few km of a free cradle of the fleet docks on it (before any station's port).
    const cr = ridesCradle() && !ship.docked && !ship.landed ? fleet.cradleApproach(CRADLE_REACH) : null;
    if (cr) return void startCradleDocking(cr.host);
    if (shipDockPilot) return void dockWithShip();
    const ap = nearStation();
    // Ship to ship: a ship within 5 km nearer than any station's port (stage P3).
    const sd = !ship.docked && !ship.landed && !clampHold ? shipDockCandidates()[0] : undefined;
    if (sd && (!ap || sd.range < ap.range)) return void dockWithShip(sd.id);
    if (!ap || ap.range > 20e3) return say('No station within 20 km');
    // A prize in tow sits on her clamp, at her bow, where her port is: she cannot dock with it there. Close by, the
    // harbour's tugs take the prize first (hand over), then she docks; farther out, say how to get close.
    const tw = fleet.towed(fleet.current);
    if (tw.length) {
      if (ap.range > 5000 || ap.speed > 5) return say(`${tw.map((x) => x.name).join(', ')} on her ${tw[0].tow?.port ? 'port' : 'clamp'}: she cannot dock so. Bring the pair within 5 km of ${ap.station.def.name} at under 5 m/s (Go to ${ap.station.def.name}: the autopilot holds you off it), then g hands her over and docks. Now ${fmtDist(ap.range)}, ${ap.speed.toFixed(1)} m/s`, 9000);
      const m = handOver();
      if (fleet.towed(fleet.current).length) return say(m, 7000);
    }
    return startDocking(ap.station);
  }
  if (key === 'v') return void ((flight.portView = !flight.portView), (flight.portAuto = false));
  if (key === 'f' && shiftKey) return void toggleFullScreen();
  if (key === 'f') return void (flight.lights = !flight.lights);
  if (key === 'u' && ship.docked && away()) return say('Stay berthed: the carrier is away from her parking orbit');
  if (key === 'u' && ship.docked) {
    const short = crewHold();
    if (short) return say(short, 9000);
    undock(ship);
    flight.on = true;
    return say('Undocked');
  }
  if (key === 'b') {
    if (ship.docked && isVisitor(ship.docked.station)) return say('No one answers', 5000);
    return void (tradeUi.toggle() || say('Station services: dock at a station, or land on a pad, first'));
  }
  if (key === '4') return void (fleet.current.cls === 'whaler' && !ship.landed ? toggleHarvest() : toggleMining()); // mining, while landed; a whaler's harvest in a ring (sim/harvest.ts)
  if (key === '6') return void fleetPanel.toggle(); // the fleet (k is taken: hand control's slide down)
  if (key === '7') return void contactsPanel.toggle(); // other ships, as seen (sim/contacts.ts)
  if (key === '8') return void deliverRock(); // hand a captured rock over at the station beside it (sim/capture.ts)
  if (key === '9') return void combatPanel.toggle(); // weapons (k is taken: hand control's slide down)
  if (surfaceKey(key, shiftKey)) return PREVENT; // landing: throttle, legs, lift-off, landing autopilot
  if (flight.on) {
    if (key === 't') return void (ship.controls.hold = !ship.controls.hold);
    if (key === 'shift' || FLIGHT_KEYS.has(key)) {
      held.add(key);
      return PREVENT;
    }
  }
  // The keys step from the rate actually in use, which a burn may be holding
  // below the rate asked for, so each press has a visible effect at once.
  const limit = warpLimit(), inUse = Math.min(state.warp, limit);
  if (rawKey === '.') state.warp = inUse < limit ? inUse + 1 : Math.min(WARPS.length - 1, Math.max(state.warp, inUse + 1));
  else if (rawKey === ',') state.warp = Math.max(0, inUse - 1);
  else if (rawKey === ' ') state.paused = !state.paused;
  else if (rawKey === 'o') state.orbits = !state.orbits;
  else if (rawKey === 'l') starUi.cycleLabels();
  else if (rawKey === 'Escape') starUi.select(null);
  else if (rawKey === 'n') { const held = clampHoldNote(); if (held) say(held, 10000); else plan.newNode(); }
  else if (rawKey === 'c') setFocus(shipTarget); // back to the ship
  else if (rawKey === '[' || rawKey === ']') {
    const i = targets.indexOf(state.focus) + (rawKey === ']' ? 1 : -1);
    setFocus(targets[(i + targets.length) % targets.length]);
  }
}
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------- frame ----------
const hud = document.getElementById('hud')!;
const tmp = new THREE.Vector3();
const fwd = new THREE.Vector3(), up = new THREE.Vector3(), side = new THREE.Vector3();
const burnDir = vec3(), nodePos = vec3();

/** Highest warp that will not rush the ship into an armed burn, nor a rover out on the ground while she moves (x100: sim/rover.ts steps 50 a second). */
function warpLimit(): number {
  let w = shipWarpLimit();
  const wr = Math.min(wingTest.warpRate(), gig.warpRate()); // a winged craft in the air (src/wingtest.ts, src/gigflight.ts): x100 free, x10,000 in cruise
  if (wr < Infinity) while (w > 0 && WARPS[w] > wr) w--;
  // A phorcys in the water, while watched (the eye under the ice or the camera on her): x100 at most (sim/hydro.ts).
  // Unwatched she is carried on from now after a long warp (oceanTick), so warp elsewhere is not held back.
  // The player riding a bell or at a helm (sim/undersea.ts): x100 too. A berthed one (held) does not count.
  const watched = !!oceanEye || (!!oceanRun.views.smack && state.focus === oceanRun.views.smack.target);
  if ((oceanRun.smack && !oceanRun.smack.s.lost && !oceanRun.smack.held && watched) || under.warpCap() < Infinity) w = Math.min(w, WARPS.indexOf(WATER_WARP_MAX));
  return roverMoving() ? Math.min(w, 2) : w;
}
function shipWarpLimit(): number {
  if (fight?.engaged) return 0; // weapons engaged: x1 (docs/privateer.md 5.5)
  // In air (sim/airflight.ts): steps of 1/32 to 8 s on a fixed grid, the same at any warp; capped only for the work per frame.
  const airRate = airWarpRate(ship, state.t);
  const airMax = () => { let i = WARPS.length - 1; while (i > 0 && WARPS[i] > airRate) i--; return i; };
  // In air the air's own limit, and never more than the ground's (Mars: air down to the ground, and her touchdown
  // was flown at x100 and struck at 17 m/s; surfaceWarpLimit eases to x10 within 2 km and x1 when needed).
  if (ship.airNow) { const sw = surfaceWarpLimit(); return sw === null ? airMax() : Math.min(airMax(), sw); }
  if (ship.burn || (ship.clampedTo && ship.controls.main > 0)) return BURN_MAX_WARP; // (or pushing a rock by hand)
  const sw = surfaceWarpLimit(); // low over the ground, or the landing autopilot waiting
  if (sw !== null) return sw;
  if (ship.free && ship.habitat) return WARPS.indexOf(HAB_WARP); // in Rama's air: x10 at most
  if (ship.free) return 2; // stepping real forces: x100 at most
  if (cross.ship) {
    // Anything goes between stars, easing down as an order nears its end.
    let top = WARPS.length - 1;
    const left = cross.ship.timeToGo();
    if (cross.ship.goal && cross.ship.arrived) return 2; // settling into her orbit on thrusters: x100 at most
    if (Number.isFinite(left)) while (top > 0 && WARPS[top] * 0.5 > left) top--;
    return top;
  }
  let max = WARPS.length - 3;
  if (ship.armed && ship.node) {
    const wait = ship.burnStart() - state.t;
    while (max > 0 && WARPS[max] * 0.5 > wait) max--;
  }
  return Math.min(max, airMax(), ringWarpMax()); // easing down to x1,000 by the time she reaches the air; slow in the ring's layer at speed
}

/** Worlds that can hide a label behind them this frame: centre (from the camera) and radius, m. */
const occluders: { x: number; y: number; z: number; r: number }[] = [];
/** Is a point (from the camera) behind a world? Not for the world's own centre, nor a point on its near face. */
function occluded(x: number, y: number, z: number): boolean {
  const d = Math.hypot(x, y, z);
  if (!(d > 0)) return false;
  const ux = x / d, uy = y / d, uz = z / d;
  for (const o of occluders) {
    const along = o.x * ux + o.y * uy + o.z * uz;
    if (along <= 0) continue;
    const perp2 = o.x * o.x + o.y * o.y + o.z * o.z - along * along;
    if (perp2 >= o.r * o.r) continue;
    if (Math.hypot(x - o.x, y - o.y, z - o.z) < 0.5 * o.r) continue; // the world's own label
    const enter = along - Math.sqrt(o.r * o.r - perp2);
    if (enter < d - 0.002 * o.r) return true; // the line of sight goes into the world before it reaches the point
  }
  return false;
}
function project(x: number, y: number, z: number, out: { x: number; y: number; visible: boolean }) {
  tmp.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
  out.visible = tmp.z < 0 && !occluded(x, y, z);
  if (!out.visible) return;
  tmp.applyMatrix4(camera.projectionMatrix);
  out.x = (tmp.x * 0.5 + 0.5) * innerWidth;
  out.y = (-tmp.y * 0.5 + 0.5) * innerHeight;
  out.visible = out.x > -50 && out.x < innerWidth + 50 && out.y > -20 && out.y < innerHeight + 20;
}

function placeLabel(label: HTMLElement, s: { x: number; y: number }, show: boolean) {
  label.style.display = show ? '' : 'none';
  if (show) label.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) translateY(-50%)`;
}

const nodeScreen = { x: 0, y: 0, visible: false };
let last = performance.now();
let wasFlying = false;
let portWasDocked = false;
let menuFor = '';
let attitudeSet = false;

// ---------- surface: landing, standing on the ground, lifting off ----------
// The physics is src/sim/ship.ts (main drive throttle, touchdown, landed,
// lift-off) over src/sim/surface.ts; the autopilot is src/sim/surfacepilot.ts.
// Here: the ship's ground and obstacles, the bases drawn at their sites, the
// Packet's legs, the keys, the HUD lines and landing display, the landing
// autopilot's place in the frame, and the station services of a pad.
ship.groundOf = groundFor;
ship.frameOf = surfOf;
// Her own fleet standing on a pad: the autopilot keeps off it (surfacepilot.ts PAD_USE), and coming down on her is a crash.
function fleetOnGround(bodyId: string, lat: number, lon: number, within: (other: Ship) => number, radiusAt?: number): string | null {
  for (const fs of fleet.ships) {
    const o = fs.ship, L = o.landed;
    if (o === ship || fs.carriedBy) continue;
    if (L) {
      if (L.clamped || L.body !== bodyId) continue;
      if (radiusAt !== undefined && Math.abs(L.groundRadius - radiusAt) > 2) continue; // another deck of a floating station
      if (rangeBearing(L.lat, L.lon, lat, lon, L.groundRadius).range < within(o)) return fs.name;
    } else if (o.crashed && o.parent.def.id === bodyId) {
      // A wreck lies where she fell (her own clock and place, in the body's turning frame), and still blocks the pad.
      const rm = Math.hypot(o.r.x, o.r.y, o.r.z);
      if (rm - o.parent.def.radius > 30e3) continue; // lost in space, not on the ground
      const w = latLon(inertialToFixed(o.parent, o.t, o.r).r);
      if (radiusAt !== undefined && Math.abs(rm - radiusAt) > 30) continue;
      if (rangeBearing(w.lat, w.lon, lat, lon, rm).range < within(o)) return `the wreck of ${fs.name}`;
    }
  }
  return null;
}
/** One of her own fleet (or a wreck) on a pad. */
function fleetOnPad(site: SurfaceSite, pad: Pad): string | null {
  const p = padLatLon(site, pad);
  return fleetOnGround(site.body, p.lat, p.lon, (o) => pad.radius + o.gearNow.span, floats.some((f) => f.levels.some((l) => l.site.id === site.id)) ? site.groundRadius : undefined);
}
PAD_USE.others = (site, pad) => fleetOnPad(site, pad) ?? npcOnPad(site, pad);
PAD_USE.freeIn = (site, pad) => {
  if (!inSol() || PARKED[site.id]?.[pad.id] || fleetOnPad(site, pad)) return null;
  const at = nearField.padFreeAt(site.id, site.pads.indexOf(pad), state.t);
  return at === null ? null : at - state.t;
};
/** An NPC ship on a pad, or given it by the port's harbour over the next hours (sim/nearfield.ts padHolder): the autopilot keeps off it. */
function npcOnPad(site: SurfaceSite, pad: Pad): string | null {
  if (!inSol()) return null;
  const s = nearField.padHolder(site.id, site.pads.indexOf(pad), state.t);
  return s ? `the ${npcLabel(s)} (${LINE_NAMES[s.line]})` : null;
}
/** The pad the player holds at a ground port: the one her landing autopilot is bound for, or the one she stands on. */
function playerPadClaim(): { portId: string; pad: number } | null {
  const tg = surface && surface.mode === 'land' && !surface.done ? surface.target : null;
  if (tg && tg.kind === 'pad') {
    const site = siteFor(tg.site);
    const k = site ? site.pads.findIndex((p) => p.id === tg.pad) : -1;
    return site && k >= 0 ? { portId: site.id, pad: k } : null;
  }
  if (ship.landed && !ship.landed.deck) {
    const lp = landedPad();
    if (lp) return { portId: lp.site.id, pad: lp.site.pads.indexOf(lp.pad) };
  }
  return null;
}
ship.obstacle = (body, lat, lon) => parkedAt(body, lat, lon) ?? heritageObstacle(body, lat, lon)
  ?? fleetOnGround(body, lat, lon, (o) => o.gearNow.span + ship.gearNow.span);
/** The landing (or lift-off) autopilot, while it has the ship. */
let surface: SurfacePilot | null = null;
/** This frame's landing figures, when within 100 km of known ground (else null). */
let sread: SurfaceReadout | null = null;
const landDisplay = createLandingDisplay();
/** The Packet's landing legs, in her design units like the hull; how far out they are, 0..1. */
const legs = buildLandingLegs();
shipView.object.add(legs);
let legDeploy = 0;
/** When the last touchdown was reported. */
let lastTouchdown = -Infinity;
/** The bases, built the first time they come within sight. */
const bases = new Map<string, THREE.Group>();

/**
 * The close-up ground (render/worldrelief.ts): below PATCH_ALT over any
 * ground a ship can land on (the generated worlds, and the Moon once its
 * height map is in and its relief mesh shown), a patch of the physics' own
 * lattice (20 m cells under the ship, coarser outwards, 41 km across) is drawn
 * round the point below her, in the globe's own colours with close-range
 * detail over them (render/grounddetail.ts), the globe's fragments under it
 * discarded and the patch's own outside the same circle. Built a few
 * milliseconds a frame (patchJob) whenever the point below moves to another
 * patch centre (every 640 m of ground), and swapped in whole when done; a
 * build under way is always finished (then the next is begun), so a fast
 * ship is never left without one. Rocks (render/rockfield.ts) ride on it.
 */
const PATCH_ALT = 25e3;
const PATCH_MS = 5;
const patchMat = groundMaterial();
/** The ground's look switches (space.surface.look), for comparing in the browser. */
const groundLook = { tiles: true, shadowFade: true, detailAlbedo: DETAIL_ALBEDO };
const rockLayer = new RockLayer();
/** Bushes near the eye on vegetated ground (render/scrub.ts; nothing on other worlds). */
const scrubLayer = new ScrubLayer();
const closeUp = {
  body: null as Body | null,
  patch: null as TerrainPatch | null,
  job: null as { body: Body; lat: number; lon: number; gen: Generator<void, TerrainPatch, void>; t0: number; ms: number } | null,
  /** The detail frame's anchor (render/grounddetail.ts detailAnchor) and its body. */
  anchor: null as { lat: number; lon: number } | null,
  anchorBody: null as Body | null,
  /** Last patch build: wall time from start to swap (s), and the main-thread time it took (ms). */
  lastBuild: { ms: 0, wall: 0, vertices: 0, triangles: 0 },
  /**
   * Debug: the eye a few metres over the ground beside the ship (space.surface.eye), or at a given place (`at`)
   * looking at a given point (`look`, `up` m over the ground) (space.apollo.view). The patch follows it.
   */
  eye: null as { east: number; north: number; height: number; at?: { lat: number; lon: number }; look?: { lat: number; lon: number; up: number } } | null,
};
function dropPatch() {
  const p = closeUp.patch;
  if (p) {
    scene.remove(p.mesh);
    p.mesh.geometry.dispose();
  }
  if (closeUp.body) reliefs.get(closeUp.body)?.mask.hide();
  closeUp.patch = null;
  closeUp.body = null;
  rockLayer.group.removeFromParent();
  rockLayer.clear();
  scrubLayer.group.removeFromParent();
}
/** A height-map body's patch waits for its ground and for its relief mesh to be the one drawn (the patch blends into it). */
function patchReady(b: Body, k: Relief): boolean {
  if (!k.fixed) return true;
  if (groundPending(b)) return false;
  const sk = skins.find((x) => x.body === b && x.terrain);
  return !!sk?.relief && sk.mesh.geometry === sk.relief;
}
/** The craft in the air the view is on, when it is not the flown ship (the test gig, src/wingtest.ts): where she is; else null. */
function craftFocused(): ReturnType<typeof wingTest.where> {
  return wingTarget && state.focus === wingTarget ? wingTest.where() : null;
}
/** Each frame, after the landing figures: begin, carry on or drop the patch. */
function updatePatch(): void {
  // Driving a rover (or looking at one): the ground under her.
  const rvu = drivenUnit() ?? roverFocused(), rvb = rvu?.st ? roverBody(rvu) : null;
  // Looking at a craft in the air that is not the flown ship (the test gig): the ground under her (sim/viewground.ts patchPoint).
  const cf = !rvb ? craftFocused() : null;
  const sw = ship.landed ? { lat: ship.landed.lat, lon: ship.landed.lon } : sread;
  const pick = patchPoint({
    rover: rvb ? { body: rvb, lat: rvu!.st!.lat, lon: rvu!.st!.lon, height: 0 } : null,
    craft: cf && { body: cf.body, lat: cf.lat, lon: cf.lon, height: cf.height },
    ship: sw && !ship.crashed ? { body: ship.parent, ...(eyeOnGround() ?? sw), height: ship.landed ? 0 : sread!.altitude } : null,
    landed: !!ship.landed,
  }, PATCH_ALT);
  const b = pick?.body ?? ship.parent, k = reliefs.get(b);
  const where = pick;
  const low = !cross.ship && !!k && !!where && patchReady(b, k!);
  if (!low || !where || !k) {
    if (closeUp.patch) dropPatch();
    closeUp.job = null;
    return;
  }
  // The detail textures for this body's ground, a few milliseconds a frame, while there is ground to put them on (nothing once made).
  patchMat.style(groundStyle(b.def));
  patchMat.step(3);
  if (closeUp.anchorBody !== b) {
    closeUp.anchor = null;
    closeUp.anchorBody = b;
  }
  const c = patchCentre(b.def, where.lat, where.lon)!;
  const have = closeUp.patch && closeUp.body === b && closeUp.patch.lat === c.lat && closeUp.patch.lon === c.lon;
  if (closeUp.job && closeUp.job.body !== b) closeUp.job = null;
  if (!closeUp.job && !have) {
    closeUp.anchor = detailAnchor(b.def.radius, c.lat, c.lon, closeUp.anchor);
    const style = groundStyle(b.def);
    const seg = reliefSegments(b.def.radius);
    closeUp.job = {
      body: b, lat: c.lat, lon: c.lon, t0: performance.now(), ms: 0,
      gen: patchJob(b.def, c.lat, c.lon, patchMat.material, {
        sites: sitesOn(b.def.id), skirt: PATCH.skirt,
        // Ease the rim into the globe's very triangles (the Moon's are known to its world: sim/worldground.ts World.globe).
        globeSegments: !k.fixed && k.relief && k.mesh.geometry === k.relief ? { w: seg, h: seg / 2 } : undefined,
        detail: { lat: closeUp.anchor.lat, lon: closeUp.anchor.lon, period: DETAIL_PERIOD },
        secondary: style.secondaryMaterial,
        // The heritage sites' levels, craters and channels, as the physics' ground has them (sim/landings.ts groundAdjust).
        adjust: groundAdjust(b.def.id),
      }),
    };
  }
  const job = closeUp.job;
  if (!job) return;
  const start = performance.now(), end = start + PATCH_MS;
  while (performance.now() < end) {
    const step = job.gen.next();
    if (!step.done) continue;
    closeUp.job = null;
    if (closeUp.body !== b) dropPatch();
    const old = closeUp.patch;
    if (old) {
      scene.remove(old.mesh);
      old.mesh.geometry.dispose();
    }
    closeUp.patch = step.value;
    closeUp.body = b;
    step.value.mesh.frustumCulled = false; // placed afresh each frame, camera-relative
    step.value.mesh.add(rockLayer.group);
    step.value.mesh.add(scrubLayer.group);
    scene.add(step.value.mesh);
    const g = step.value.mesh.geometry;
    closeUp.lastBuild = {
      ms: job.ms + performance.now() - start, wall: (performance.now() - job.t0) / 1000,
      vertices: g.getAttribute('position').count, triangles: g.index!.count / 3,
    };
    break;
  }
  job.ms += performance.now() - start;
}
/** Where the debug eye stands on the ground (space.surface.eye, space.apollo.view), if it is in use. */
function eyeOnGround(): { lat: number; lon: number } | null {
  const e = closeUp.eye, at = ship.landed ?? sread;
  if (!e || state.focus !== shipTarget || !at) return null;
  return e.at ?? offsetLatLon(at.lat, at.lon, e.east, e.north, ship.parent.def.radius);
}
/** Put the patch where its ground is, for a camera at (cx, cy, cz), and open the globe's hole under it. */
function placePatch(cx: number, cy: number, cz: number): void {
  const p = closeUp.patch, b = closeUp.body;
  if (!p || !b) return;
  const k = reliefs.get(b)!;
  const fr = pointFrame(b, p.lat, p.lon, p.r0, state.t);
  p.mesh.position.set(b.pos.x + fr.origin.x - cx, b.pos.y + fr.origin.y - cy, b.pos.z + fr.origin.z - cz);
  p.mesh.quaternion.set(fr.q[0], fr.q[1], fr.q[2], fr.q[3]);
  p.mesh.visible = viewOfBody.get(b)?.object.visible ?? false;
  p.mesh.material = patchMat.material; // the quality's (or the plain one, detail off)
  // Ground colours from a map seen from orbit through an air come out too dark for land under that air: lifted to a floor
  // (render/grounddetail.ts set), for any world with air.
  // Only under a thick air (where the globe is lifted alike: render/groundtone.ts); a thin air's map is the ground's own.
  // The globe's tiles and normal map too: the patch shows the globe's texels and hands over to its shading at the rim.
  const skin = skins.find((x) => x.body === b && x.slot === 'map');
  patchMat.set(k.material.map, k.material.color, groundCover(b.def) ? GROUND_FLOOR : 0, {
    tiles: groundLook.tiles ? skin?.tiles ?? null : null, normal: k.material.normalMap,
  });
  patchMat.patch({ r0: p.r0, maskRadius: p.maskRadius, R: b.def.radius, detailAxes: p.detailAxes, lat: p.lat, lon: p.lon });
  terrainShadows.fadeOut(groundLook.shadowFade ? RIM[0] * p.maskRadius : Infinity, groundLook.shadowFade ? RIM[1] * p.maskRadius : Infinity);
  rockLayer.setMap(k.material.map, k.material.color);
  rockLayer.cover(!!groundCover(b.def), rockOf(b.def), !groundCover(b.def) && hazedGround(b.def));
  rockLayer.photometry.set(photometryOf(b.def));
  scrubLayer.setMap(k.material.map, k.material.color);
  // The sun in the patch's axes.
  const sun = here().root.pos;
  let sx = sun.x - b.pos.x - fr.origin.x, sy = sun.y - b.pos.y - fr.origin.y, sz = sun.z - b.pos.z - fr.origin.z;
  const sm = Math.hypot(sx, sy, sz) || 1;
  sx /= sm; sy /= sm; sz /= sm;
  const sunLocal: [number, number, number] = [sx * fr.east.x + sy * fr.east.y + sz * fr.east.z, sx * fr.north.x + sy * fr.north.y + sz * fr.north.z, sx * fr.up.x + sy * fr.up.y + sz * fr.up.z];
  patchMat.sun(sunLocal[0], sunLocal[1], sunLocal[2], sunLight.intensity / Math.PI);
  rockLayer.sun = sunLocal;
  rockLayer.light((sunLight.intensity / Math.PI) * sunLocal[2], tPatchUp.set(0, 0, 1).applyQuaternion(p.mesh.quaternion));
  patchSunZ = sunLocal[2];
  // The hole: the circle where the patch has eased into the globe's own surface (the patch draws only inside it).
  if (p.mesh.visible) k.mask.show(p.lat, p.lon, p.maskRadius / b.def.radius);
  else k.mask.hide();
}
const qInv = new THREE.Quaternion(), eyeLocal = new THREE.Vector3(), tPatchUp = new THREE.Vector3();
/** The sun's height over the patch's level (sine of its elevation at the patch's centre), this frame: night under 0. */
let patchSunZ = 1;
/** Each frame, once the patch is placed for the main camera: the rocks near the eye. */
function updateRocks(): void {
  const p = closeUp.patch, b = closeUp.body;
  if (!p || !b || !p.mesh.visible) return;
  // The camera sits at the origin: its place in the patch's axes.
  qInv.copy(p.mesh.quaternion).invert();
  eyeLocal.copy(p.mesh.position).negate().applyQuaternion(qInv);
  rockLayer.update(b.def, sitesOn(b.def.id), p.shape, [eyeLocal.x, eyeLocal.y, eyeLocal.z]);
  const w = worldOf(b.def);
  if (w) scrubLayer.update({ id: b.def.id, radius: w.R, seed: w.seed }, groundCover(b.def), sitesOn(b.def.id), p.shape, [eyeLocal.x, eyeLocal.y, eyeLocal.z], undefined, stripAt); // no bushes on the strips
}

/**
 * Each frame, just before the main render: the flown ship's shadow map
 * (render/shadows.ts), while she is within a few km of drawn ground (the
 * terrain patch) with the Sun up; nothing otherwise. Casters: her model (legs,
 * rig, grapple, cradle) and a pinnace riding her cradle.
 */
let shadowOn = false;
const shadowCasters: THREE.Object3D[] = [];
const shadowIn: ShadowInput = { anchor: shipView.object, casters: shadowCasters, sun: [0, 0, 1], up: [0, 0, 1], ground: [0, 0, 0], sunAngle: 0, fill: 0 };
const fillOf = new Map<string, number>();
function updateShadows(): void {
  const b = ship.parent, p = closeUp.patch, sp = shipView.object.position, r = sread;
  const drawn = shadows.enabled && !cross.ship && !!r && !!p && p.mesh.visible && closeUp.body === b && sunLight.intensity > 0 && shipView.object.visible;
  let sx = sunLight.position.x - sp.x, sy = sunLight.position.y - sp.y, sz = sunLight.position.z - sp.z;
  const sd = Math.hypot(sx, sy, sz) || 1;
  sx /= sd; sy /= sd; sz /= sd;
  const rl = Math.hypot(ship.r.x, ship.r.y, ship.r.z) || 1, ux = ship.r.x / rl, uy = ship.r.y / rl, uz = ship.r.z / rl;
  shadowOn = shadowSwitch(shadowOn, { altitude: r ? r.altitude : Infinity, sunSin: sx * ux + sy * uy + sz * uz, eyeDist: sp.length(), ground: drawn });
  if (!shadowOn || !r) {
    shadows.off();
    return groundShadows();
  }
  const hO = r.altitudeMean - (r.ground - b.def.radius); // her origin over the ground below
  const inp = shadowIn;
  inp.sun[0] = sx; inp.sun[1] = sy; inp.sun[2] = sz;
  inp.up[0] = ux; inp.up[1] = uy; inp.up[2] = uz;
  inp.ground[0] = sp.x - ux * hO; inp.ground[1] = sp.y - uy * hO; inp.ground[2] = sp.z - uz * hO;
  inp.sunAngle = sunAngle(here().root.def.radius, sd);
  let fill = fillOf.get(b.def.id);
  if (fill === undefined) fillOf.set(b.def.id, (fill = airFill(b.def)));
  inp.fill = fill;
  shadowCasters.length = 0;
  shadowCasters.push(shipView.object);
  for (const fs of fleet.carried(fleet.current)) {
    const fv = fleetViews.get(fs.id);
    if (fv) shadowCasters.push(fv.view.object);
  }
  shadows.update(renderer, shadowIn);
  groundShadows();
}

/**
 * Stage 2, each frame after the ship's map: the terrain's own shadows over
 * the patch (grids made a few ms a frame for the present sun and eye) and the
 * casters' map round a ground point ahead of the eye; then which meshes
 * receive. Both need the terrain patch drawn and the Sun up.
 */
const tq = new THREE.Quaternion(), tv = new THREE.Vector3(), tw = new THREE.Vector3(), tPos = new THREE.Vector3();
const terrainIn: TerrainInput = { patch: { id: '', positions: [], indices: [], lat: 0, lon: 0, r0: 0 }, sun: [0, 0, 1], eye: [0, 0, 0], sunAngle: 0, fill: 0 };
const casterRoots: (THREE.Object3D | null | undefined)[] = [];
const casterIn: CasterInput = { anchor: shipView.object, casters: casterRoots, stamp: 0, centre: [0, 0, 0], sun: [0, 0, 1], fill: 0 };
let terrainBody: Body | null = null;
function groundShadows(): void {
  const p = closeUp.patch, b = closeUp.body;
  if (cross.ship || !p || !b || !p.mesh.visible || sunLight.intensity <= 0) {
    terrainShadows.off();
    casterShadows.off();
    rockLayer.blobFade(null);
    return shadowedGround();
  }
  if (terrainBody !== b) {
    terrainShadows.reset();
    terrainBody = b;
  }
  // The sun and the eye in the patch's axes (the camera is at the origin).
  tq.copy(p.mesh.quaternion).invert();
  tv.copy(sunLight.position).sub(p.mesh.position);
  const sunDist = tv.length();
  tv.normalize().applyQuaternion(tq);
  tw.copy(p.mesh.position).negate().applyQuaternion(tq);
  const g = p.mesh.geometry;
  const ti = terrainIn;
  ti.patch.id = g.uuid;
  ti.patch.positions = g.getAttribute('position').array;
  ti.patch.indices = g.index ? g.index.array : [];
  ti.patch.lat = p.lat; ti.patch.lon = p.lon; ti.patch.r0 = p.r0;
  ti.sun[0] = tv.x; ti.sun[1] = tv.y; ti.sun[2] = tv.z;
  ti.eye[0] = tw.x; ti.eye[1] = tw.y; ti.eye[2] = tw.z;
  ti.sunAngle = sunAngle(here().root.def.radius, sunDist);
  let fill = fillOf.get(b.def.id);
  if (fill === undefined) fillOf.set(b.def.id, (fill = airFill(b.def)));
  ti.fill = fill;
  terrainShadows.update(ti, 2);
  // Place the grids' frame: the patch's own, or the one they were made in (offset from the patch's, both in the body's frame).
  const fr = terrainShadows.frame();
  if (fr) {
    if (fr.lat === p.lat && fr.lon === p.lon) terrainShadows.place(p.mesh.position, p.mesh.quaternion);
    else {
      const a = pointFrame(b, p.lat, p.lon, p.r0, state.t), c = pointFrame(b, fr.lat, fr.lon, fr.r0, state.t);
      tPos.set(c.origin.x - a.origin.x, c.origin.y - a.origin.y, c.origin.z - a.origin.z).add(p.mesh.position);
      terrainShadows.place(tPos, tq.set(c.q[0], c.q[1], c.q[2], c.q[3]));
    }
  }
  // The casters' map: round the ground a little ahead of the eye (the patch's axes), at the ground's height there.
  const half = casterShadows.half;
  const look = camera.getWorldDirection(tv).applyQuaternion(tq.copy(p.mesh.quaternion).invert());
  const lh = Math.hypot(look.x, look.y) || 1;
  const cx = tw.x + (0.5 * half * look.x) / lh, cy = tw.y + (0.5 * half * look.y) / lh;
  const hz = fr && fr.lat === p.lat && fr.lon === p.lon ? terrainShadows.heightAt(cx, cy) : null;
  // Only with the eye low enough to see rocks (they are drawn within a few hundred metres).
  if (half > 0 && hz !== null && tw.z - hz < 3000 && casterShadows.enabled) {
    // In the patch's axes: the map is made in them and kept while only the camera moves.
    const ci = casterIn;
    ci.anchor = p.mesh;
    ci.centre[0] = cx; ci.centre[1] = cy; ci.centre[2] = hz;
    ci.sun[0] = ti.sun[0]; ci.sun[1] = ti.sun[1]; ci.sun[2] = ti.sun[2];
    ci.stamp = rockLayer.stats.uploads;
    ci.fill = fill;
    casterRoots.length = 0;
    casterRoots.push(rockLayer.group);
    heritageRoots(casterRoots, false);
    // Bases within a few km of the map (the map culls their meshes to its square).
    for (const base of bases.values()) if (base.visible && base.position.lengthSq() < 8e3 * 8e3) casterRoots.push(base);
    if (ti.sun[2] > 0) casterShadows.update(renderer, ci);
    else casterShadows.off();
  } else casterShadows.off();
  const cc = casterShadows.centre;
  rockLayer.blobFade(cc ? tPos.set(cc[0], cc[1], cc[2]).applyQuaternion(p.mesh.quaternion).add(p.mesh.position) : null, half);
  shadowedGround();
}

/** The receivers take the shadows while any is drawn, or not (exactly their shaders without shadows). */
const shadowRoots: (THREE.Object3D | null | undefined)[] = [];
function shadowedGround(): void {
  const any = shadows.active || terrainShadows.active || casterShadows.active;
  const on = any;
  shadowRoots.length = 0;
  shadowRoots.push(closeUp.patch?.mesh, rockLayer.group);
  heritageRoots(shadowRoots, true);
  for (const b of bases.values()) shadowRoots.push(b);
  shadows.receive(shadowRoots, on);
  // Her own hull (and a pinnace on her cradle), with self-shadowing on.
  shadowRoots.length = 0;
  shadowRoots.push(shipView.object);
  for (const fv of fleetViews.values()) shadowRoots.push(fv.view.object);
  // Her hull: the terrain's and the casters' shadows; her own map only with self-shadowing (render/shadows.ts isHull).
  shadows.receive(shadowRoots, (shadows.active && shadows.selfShadowing) || terrainShadows.active || casterShadows.active, true);
}

const fmtLatLon = (lat: number, lon: number) =>
  `${Math.abs(lat).toFixed(3)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(3)}°${lon >= 0 ? 'E' : 'W'}`;
/** Surface sites round the present star: Midbay and Sol's generated bases, or a generated system's. A declaration: the autopilot panel, made earlier, lists them. */
function landingSites(): SurfaceSite[] {
  if (cross.ship) return [];
  const H = here();
  return [...knownSites(), ...deckSites()].filter((s) => sysOf(sys.get(s.body)) === H);
}
/** The site and pad she stands on, if she is landed on a pad (or on a floating station's deck: its nearest pad). */
function landedPad(): { site: SurfaceSite; pad: Pad } | null {
  const L = ship.landed;
  if (!L) return null;
  const deck = L.deck ? floats.find((f) => f.def.id === L.deck) : null;
  // On a floating station: the deck she stands on (by its height), its spot under her, or its first.
  const lv = deck ? deck.levels.find((l) => Math.abs(l.site.groundRadius - L.groundRadius) < 0.5) ?? deck.levels[0] : null;
  const on = padAt(L.lat, L.lon, L.body, ship.gearNow.span, lv ? [lv.site] : sitesOn(L.body));
  if (on) return { site: on.site, pad: on.pad };
  // Down on the deck between the spots: still aboard, and the station's services are hers.
  if (lv) return { site: lv.site, pad: lv.site.pads[0] };
  return null;
}
/**
 * The base she stands at: on one of its pads, or anywhere on its apron or
 * hard standing (surface.ts baseAt), where its services are hers too (pad null).
 */
function landedBase(): { site: SurfaceSite; pad: Pad | null } | null {
  const lp = landedPad();
  if (lp) return lp;
  const L = ship.landed;
  if (!L || L.deck || L.clamped) return null;
  const site = baseAt(L.lat, L.lon, L.body, sitesOn(L.body));
  return site ? { site, pad: null } : null;
}
/** Landed at a base (on a pad, or its hard standing): its market and yard, as tradeUi's dockedAt sees a station. */
function landedMarket() {
  if (under.below) return under.place.at === 'stop' && under.place.stop === 'hall' ? landedMarketAtHead() : underMarketHere(); // under the ice: its station's market (none in the bell or at the helm)
  return landedMarketAtHead();
}
function landedMarketAtHead() {
  const lp = landedBase();
  if (!lp || away()) return null;
  // A floating station's decks share its market (its id).
  const deck = ship.landed?.deck ? floats.find((f) => f.def.id === ship.landed!.deck) : null;
  if (deck) return { id: deck.def.id, name: deck.def.name, body: `in ${ship.parent.def.name}'s air, ${lp.site.name.replace(`${deck.def.name} `, '')}, spot ${lp.pad?.id ?? 1}`, system: here().name };
  return { id: lp.site.id, name: lp.site.name, body: `on the ${ship.parent.def.name}, ${lp.pad ? `pad ${lp.pad.id}` : 'hard standing'}`, system: here().name };
}

function stopSurface() {
  surface?.letGo();
  surface = null;
  afterClimb = null;
}

/** Hand the ship to the landing autopilot. Returns what it says (or why it will not). */
function startSurface(make: () => SurfacePilot): string {
  if (cross.ship) return say('In star flight: come in to an orbit first'), 'In star flight';
  if (ship.burn) return say('Burning: wait for the burn to finish'), 'Burning';
  if (ship.docked) return say('Undock first'), 'Docked';
  const short = crewHold();
  if (short) return say(short, 9000), short;
  stopDocking();
  stopSurface();
  auto.target = null;
  ship.nodes = [];
  ship.armed = false;
  flight.on = flight.portView = false;
  held.clear();
  try {
    surface = make();
  } catch (e) {
    const m = (e as Error).message;
    say(m, 7000);
    return m;
  }
  const caution = surface.mode === 'land' && surface.aim ? heritageCaution(surface.body.def.id, surface.aim.lat, surface.aim.lon) : null;
  if (caution) return say(caution, 9000), `${surface.status}. ${caution}`;
  say(surface.status);
  return surface.status;
}

/** Down on a free pad: of the site given, or the nearest base on the body she orbits. */
function landAtPad(siteId?: string, padId?: string): string {
  const body = surfOf(ship.parent);
  const ll = inertialLatLon();
  const site = siteId ? siteFor(siteId) : [...sitesOn(body.def.id), ...floats.filter((f) => f.body === body.def.id).map((f) => f.site)]
    .sort((a, b) => Math.hypot(a.lat - ll.lat, a.lon - ll.lon) - Math.hypot(b.lat - ll.lat, b.lon - ll.lon))[0];
  if (!site || site.body !== body.def.id) {
    const m = site ? `${site.name} is on ${sys.get(site.body).def.name}: choose it in the autopilot's Go to list` : `No base on ${body.def.name}`;
    return say(m), m;
  }
  // A pad asked for by name but taken (a shuttle, one of her own fleet, an NPC ship on it or due): the next free one instead.
  const pick = padFor(site, ship, body, padId);
  if ('refusal' in pick) return say(pick.refusal, 8000), pick.refusal;
  // A giant's cloud station: the free-air autopilot (sim/giantpilot.ts GiantPilot.land), not the landing autopilot.
  const deckF = floatOfSite(site);
  if (deckF && deckF.air.bottomless) return giantLand(deckF, levelOfSite(deckF, site.id)?.n ?? 1, pick.pad.id);
  const m = startSurface(() => SurfacePilot.land(ship, body, { kind: 'pad', site: site.id, pad: pick.pad.id }, linedUpOver(body)));
  nearField.setPadClaim(playerPadClaim(), state.t); // held at once, before any warp
  if (pick.note) say(pick.note, 7000);
  return m;
}
/** Down on the ground track ahead (from orbit), or below (hovering): anywhere, no services. */
/** Why there is no landing here, when there is none: no ground, an atmosphere, no surface. */
function noGround(): string | null {
  if (groundFor(ship.parent)) return null;
  const m = autopilotRefusal(ship.parent, ship.accel, ship.airRating) ?? `No known ground on ${ship.parent.def.name}`;
  return say(m, 7000), m;
}
/**
 * The small map as a picture: the JPEG it was loaded from, or, where the GPU has a compressed copy (KTX2,
 * not readable here), the small JPEG fetched for this (asked for when the globe first comes close, wantFull);
 * null until it is in.
 */
function smallPicture(k: Skin): (CanvasImageSource & { width: number; height: number }) | null {
  const img = k.lo?.image as (CanvasImageSource & { width: number; height: number; complete?: boolean }) | undefined;
  if (img && (img instanceof HTMLImageElement || (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap))) return img;
  if (!k.pic) {
    k.pic = new Image();
    k.pic.src = `${TEXTURES}lo/${k.name}.jpg`;
  }
  return k.pic.complete && k.pic.naturalWidth ? k.pic : null;
}
/** A globe's small map as pixels (for reading the photograph: open sea on Earth), once loaded; null until then. */
const mapPixels = new Map<string, ImageData | null>();
function pixelsOf(b: Body): ImageData | null {
  if (mapPixels.has(b.def.id)) return mapPixels.get(b.def.id)!;
  const k = skins.find((x) => x.body === b && x.slot === 'map');
  const img = k ? smallPicture(k) : null;
  if (!img || !img.width) return null;
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, c.width, c.height);
  mapPixels.set(b.def.id, data);
  return data;
}
/** Is (lat, lon) open sea: from the ground model (painted worlds), or the photograph's colour (sim/worldground.ts seaAt, seaColour). */
function isSea(b: Body, lat: number, lon: number): boolean {
  const known = seaAt(b.def, lat, lon);
  if (known !== null) return known;
  const px = pixelsOf(b);
  if (!px) return false;
  const x = Math.floor((((lon + 180) / 360) % 1 + 1) % 1 * px.width), y = Math.min(px.height - 1, Math.max(0, Math.floor(((90 - lat) / 180) * px.height)));
  const i = 4 * (y * px.width + x);
  return seaColour(px.data[i] / 255, px.data[i + 1] / 255, px.data[i + 2] / 255);
}
/** The sea is not modelled (no floating, no splashdown): the landing autopilot will not come down on it. */
function seaRefusal(b: Body, t: SurfaceTarget): string | null {
  if (t.kind !== 'point' || !isSea(b, t.lat, t.lon)) return null;
  const m = `That is open sea (${fmtLatLon(t.lat, t.lon)}): she cannot come down on water. Choose land, or a base`;
  return say(m, 7000), m;
}
function landHere(): string {
  const no = noGround();
  if (no) return no;
  const target = landHereTarget(ship, ship.parent);
  return seaRefusal(ship.parent, target) ?? startSurface(() => SurfacePilot.land(ship, ship.parent, target, linedUpOver(ship.parent)));
}
/** The plan panel's Land at point: the place chosen under Pass over, on the world she is round now. */
function landAtChosen(at?: { index: number; lat: number; lon: number; name: string }): string {
  if (!at) return say('Choose a place under Pass over first'), 'No place';
  const b = destinations[at.index];
  if (b && b !== ship.parent && b !== surfOf(ship.parent)) {
    const m = `${at.name} is on ${b.def.name}: get into orbit round ${b.def.name} first`;
    return say(m, 6000), m;
  }
  return landAt(at.lat, at.lon);
}
function landAt(lat: number, lon: number): string {
  const no = noGround();
  if (no) return no;
  return seaRefusal(ship.parent, { kind: 'point', lat, lon }) ?? startSurface(() => SurfacePilot.land(ship, ship.parent, { kind: 'point', lat, lon }, linedUpOver(ship.parent)));
}
/** Is the player below a well's head (in a bell, at a station or the hall, at a phorcys's helm)? Then the ship stays put. */
function belowDecks(): string | null {
  const p = under.place;
  if (p.at === 'ship') return null;
  return say('You are down the well: ride the bell back up to the head first', 6000), 'Below';
}
function climbToOrbit(heightKm?: number): string {
  const below = belowDecks();
  if (below) return below;
  if (ship.clampedTo) return say('Clamped to a rock: let go first (u)'), 'Clamped';
  const short = crewHold();
  if (short) return say(short, 9000), short;
  // In a giant's deep air (no ground): the free-air autopilot climbs her out (sim/giantpilot.ts).
  if (inDeepAir() || (ship.landed && airOf(ship.parent.def)?.bottomless)) return giantClimb(heightKm);
  const body = surfOf(ship.parent);
  if (!ship.landed && !groundFor(body)) return say('Not near any ground'), 'Not near ground';
  return startSurface(() => SurfacePilot.ascend(ship, body, heightKm === undefined ? undefined : heightKm * 1e3));
}
/** Lift off by hand: hand control, the drive at half again her weight; the pilot takes it from there. */
function liftOffByHand(): void {
  if (!ship.landed || belowDecks()) return;
  const short = crewHold();
  if (short) return void say(short, 9000);
  stopSurface();
  setFlight(true);
  const rm = Math.hypot(ship.r.x, ship.r.y, ship.r.z), g = ship.parent.def.mu / (rm * rm);
  ship.controls.main = Math.min(1, Math.ceil((150 * g) / ship.accelNow) / 100);
  say(`Lifting off: drive ${(ship.controls.main * 100).toFixed(0)}%. = - throttle, x cut, WASD steer, y legs`, 7000);
}
/** Where she is over the body she orbits, degrees. */
function inertialLatLon(): { lat: number; lon: number } {
  const f = bodyFrame(ship.parent, ship.t);
  const p = toFixedAxes(f, ship.r), rm = Math.hypot(p.x, p.y, p.z) || 1;
  return { lat: (Math.asin(p.z / rm) * 180) / Math.PI, lon: (Math.atan2(p.y, p.x) * 180) / Math.PI };
}

/** The surface keys. Returns true if the key was one of them. */
function surfaceKey(key: string, shift: boolean): boolean {
  if (key === ';') {
    // A tender's two drives (sim/shipclass.ts TENDER, ship.ts DualDrive): the torch, or hydrogen near a station.
    if (!ship.dual) return say('One drive only: drive modes are a tender\'s'), true;
    const want = ship.dual.mode === 'torch' ? 'wet' : 'torch';
    const why = ship.setDriveMode(want);
    if (!why) autoWet = false; // her choice now: not switched back by the keep-out
    return say(why ?? driveModeLine(), why ? 6000 : 4000), true;
  }
  if (key === 'y') {
    if (ship.legs && ship.legsLost) return say('No landing legs: the air tore them off (a yard\'s full repair fits new ones). She lands on her base', 7000), true;
    if (ship.landed) return say(ship.landed.clamped ? 'Clamped nose-first: the legs are not in use' : 'Standing on her legs: they stay down until she lifts off'), true;
    if (ship.habLanded) return say('Standing on her legs: they stay down until she lifts off'), true;
    ship.gear = !ship.gear;
    return say(ship.gear ? 'Landing legs: down' : 'Landing legs: up'), true;
  }
  if (key === '=' || key === '+' || key === '-' || key === '_' || key === 'z' || key === 'x') {
    if (!flight.on) return say('Main drive: take hand control first (r)'), true;
    const short = key !== 'x' && key !== '-' && key !== '_' ? crewHold() : null; // her drive will not lift her (ship.ts shortHanded)
    if (short && ship.landed) return say(short, 9000), true;
    const c = ship.controls, step = (shift ? 0.01 : 0.05) * (key === '-' || key === '_' ? -1 : 1);
    c.main = key === 'z' ? 1 : key === 'x' ? 0 : Math.min(1, Math.max(0, Math.round((c.main + step) * 100) / 100));
    return true;
  }
  if (key === 'u' && ship.clampedTo) return void releaseRock(), true;
  if (key === 'u' && (clampHold || clampPilot || shipDockPilot || fleet.towed(fleet.current).length)) return void release(), true; // the boarding clamp lets go
  if (key === 'u' && ship.landed) return liftOffByHand(), true;
  if (key === '5' && shift) return void grappleToggle(), true; // run the grapple out, or stow it
  if (key === '5') {
    if (surface?.mode === 'clamp') return stopSurface(), setFlight(true), say('Clamping autopilot off: you have control'), true;
    return void clampAtPole(), true;
  }
  if (key === 'u' && ship.habLanded) {
    if (ship.crashed) return say('Wrecked'), true;
    const b = ship.habitat!, c = b.relPos;
    const g = habReadout(b.def, { x: ship.r.x - c.x, y: ship.r.y - c.y, z: ship.r.z - c.z }, vec3(), ship.q, ship.w, ship.gearNow, NOSE_TIP).g;
    if (ship.accelNow <= g) return say(`Too heavy to lift off: her drive gives ${(ship.accelNow / 9.81).toFixed(2)} g laden, the floor's apparent gravity is ${(g / 9.81).toFixed(2)} g`, 8000), true;
    setFlight(true);
    ship.controls.main = Math.min(1, Math.ceil((115 * g) / ship.accelNow) / 100);
    return say(`Lifting off: drive ${(ship.controls.main * 100).toFixed(0)}%. = - throttle, x cut, j l i k against the drift, 2 land, 3 out`, 7000), true;
  }
  if ((key === '1' || key === '2' || key === '3') && ship.habitat && !surface) {
    if (habPilot) return stopHabPilot(), setFlight(true), say('Autopilot off: you have control'), true;
    if (ship.habLanded) return say(key === '3' ? 'Lift off first (u), then 3' : 'Already down'), true;
    return startHabPilot(key === '3' ? 'climb' : 'land'), true;
  }
  if (key === '1' || key === '2' || key === '3') {
    if (surface) {
      // Any of them again: the autopilot lets go, and the pilot has her (part way up through thick air, with the drive still lit).
      const lit = surface.drivingUp();
      stopSurface();
      setFlight(true);
      return say(lit ? `Climbing autopilot off: you have control, the drive left at ${(ship.controls.main * 100).toFixed(0)}% (in air this thick she swings tail first if it is cut). = - throttle, x cut` : 'Landing autopilot off: you have control', 9000), true;
    }
    if (key === '1') landAtPad();
    else if (key === '2') landHere();
    else climbToOrbit();
    return true;
  }
  return false;
}

/** The autopilot flies her on to the present. */
function surfaceTick(): void {
  if (!surface) return;
  if (surface.flyTo(state.t)) {
    say(surface.failed ? `Landing autopilot: ${surface.status}` : surface.status, 8000);
    state.warp = 0;
    const next = surface.mode === 'ascend' && !surface.failed ? afterClimb : null;
    surface = null;
    afterClimb = null;
    // In orbit after a climb asked for by Go to one of your ships: on to her.
    if (next?.id.startsWith(NPC_BODY_PREFIX)) flyToNpc(next.id.slice(NPC_BODY_PREFIX.length), next.mode);
    else if (next) {
      const i = fleet.indexOf(next.id);
      if (i >= 0) goToShip(i, next.mode, next.arrival);
    }
  }
}

/**
 * Time warp low over the ground: x10 within 2 km of it; otherwise free flight's
 * x100, or more while the landing autopilot is waiting for something. Null: no limit of its own.
 */
function surfaceWarpLimit(): number | null {
  if (ship.burn) return null;
  // Clamped and coasting, the pair rides the rock's rails (ship.ts advanceClamped): exact at any warp. The rock under
  // her nose is not ground she is hovering over (it held a rock's trip home at x10 for hours between pushes).
  if (ship.clampedTo && !surface) return null;
  const low = !!sread && !ship.landed && sread.altitude < 2000;
  // The landing autopilot near the ground, free or on rails, in air or not: x1 within 2 km, x10 within 20 km
  // while she is coming down (the owner's Lighter met Mars at 570 m/s with x10,000 asked for above 3 km).
  if (surface?.mode === 'land' && sread && !ship.landed && sread.altitude < 20e3) {
    // Still coasting on rails, waiting for her de-orbit burn (a low orbit can sit under 20 km): warp down to that burn.
    if (!low && surface.idle > 60) { let max = 4; while (max > 1 && WARPS[max] * 0.5 > surface.idle) max--; return max; }
    return low ? 0 : 1;
  }
  if (surface && ship.free) {
    let max = 4;
    while (max > 2 && WARPS[max] * 0.5 > surface.idle) max--;
    return low ? 1 : max;
  }
  if (ship.free && low) return 1;
  return null;
}

/** Low over a body whose real ground is still loading: hold the clock, rather than fly over a smooth ball. */
const surfaceHoldsTime = () => groundPending(ship.parent) && (ship.free || !!surface) && !!sread && sread.altitude < 20e3;

/** Each frame, after the ship has moved: the landing figures, touchdown news, the legs. */
function updateSurface(dt: number): void {
  const b = surfOf(ship.parent);
  const ground = cross.ship ? null : groundFor(b);
  sread = null;
  if (ground && !ship.crashed && Math.hypot(ship.r.x, ship.r.y, ship.r.z) - b.def.radius < 100e3) {
    sread = surfaceReadout(b, ship.t, ship.r, ship.v, ship.q, ground, { accel: ship.accelNow, gear: ship.gearNow, sites: deckOf(b) ? deckOf(b)!.levels.map((l) => l.site) : sitesOn(b.def.id) });
    // In a giant's air the deck is the only ground: off it, no surface figures (they would read from the centre).
    if (deckOf(b)?.air.bottomless && !(ground(sread.lat, sread.lon) > 0)) sread = null;
  }
  if (sread) {
    // What is below (sea or land) under 20 km, where the ground model knows it.
    const info = !deckOf(b) && sread.altitude < 20e3 ? surfaceInfo(b.def) : null;
    if (info) sread.material = info(sread.lat, sread.lon).material;
  }
  const td = ship.touchdown;
  if (td && td.t !== lastTouchdown) {
    lastTouchdown = td.t;
    state.warp = 0;
    if (td.kind === 'crash') {
      say(`CRASHED: ${td.reason}`, 12000);
      stopSurface();
      flight.on = false;
      auto.target = null;
    } else if (td.clamped) {
      say(`CLAMPED to ${ship.parent.def.name}: ${td.reason}. n: plan a push   u: let go`, 9000);
    } else {
      const lp = landedBase();
      say(`${td.kind === 'hard' ? 'HARD LANDING' : 'Touchdown'}: ${td.reason} (${td.down.toFixed(1)} m/s down, ${td.side.toFixed(1)} across)` +
        `${td.damage > 0 ? `, hull ${(ship.hull * 100).toFixed(0)}%` : ''}${lp ? '. Station services: b' : '. Open ground: no services'}`, 9000);
    }
  }
  // The legs swing out or in over four seconds.
  const want = ship.gear ? 1 : 0;
  legDeploy += Math.max(-dt * 0.25, Math.min(dt * 0.25, want - legDeploy));
  setLegDeploy(legs, legDeploy);
  legs.visible = !ship.legsLost; // torn off in the air: gone from the model too, until a yard fits new ones
}

/** The floating stations' models (render/aerostat.ts), made when first within 400 km. */
const floatModels = new Map<string, THREE.Group>();
/** Each floating station as something to focus on and a label (centre: the station's axis at its level), and its frame now. */
const floatMarks = new Map<string, { view: View; frame: ReturnType<typeof pointFrame> | null }>();
/** Each frame, before the camera: where every floating station of this system is now (its target's position). */
function placeFloatTargets(): void {
  for (const f of floats) {
    if (!sys.has(f.body)) continue;
    const body = sys.get(f.body), fl = f.def.float!;
    let mark = floatMarks.get(f.def.id);
    if (!mark) {
      const sh = f.shape, reach = Math.max(...sh.envelopes.map((e) => Math.hypot(e.x, e.y))) + f.envelope;
      const target: Target = { name: f.def.name, kind: 'station', radius: reach, pos: vec3(), body: null, home: body };
      const label = makeLabel(f.def.name, 'station');
      label.addEventListener('click', () => setFocus(target));
      const view: View = { target, object: new THREE.Group(), orbit: null, label, spin: null, screen: { x: 0, y: 0, visible: false } };
      scene.add(view.object);
      views.push(view);
      targets.push(target);
      floatMarks.set(f.def.id, (mark = { view, frame: null }));
    }
    const fr = pointFrame(surfOf(body), fl.lat, fl.lon, body.def.radius + f.level, state.t);
    mark.frame = fr;
    const p = mark.view.target.pos;
    p.x = body.pos.x + fr.origin.x; p.y = body.pos.y + fr.origin.y; p.z = body.pos.z + fr.origin.z;
  }
}
/** A showcase eye fixed in a floating station's frame (space.giant.view), local axes (x east, y north, z up, from its centre at its level); null: the usual camera. */
let giantEye: { id: string; name: string; eye: Vec3; look: Vec3; track?: boolean } | null = null;
/** The night's light on the floating stations (render/aerostat.ts setAerostatNight): tunable (space.giant.lights). */
const FLOAT_NIGHT = { fill: 0.12, flash: 0.25 };
/** Put each floating station where the wind has carried it (its deck frame: sim/aerostat.ts deckBody), seen within 400 km. */
function placeFloats(cx: number, cy: number, cz: number): void {
  for (const f of floats) {
    if (!sys.has(f.body)) continue;
    const body = sys.get(f.body), fl = f.def.float!;
    const fr = floatMarks.get(f.def.id)?.frame ?? pointFrame(surfOf(body), fl.lat, fl.lon, body.def.radius + f.level, state.t);
    const px = body.pos.x + fr.origin.x - cx, py = body.pos.y + fr.origin.y - cy, pz = body.pos.z + fr.origin.z - cz;
    let m = floatModels.get(f.def.id);
    if (cross.ship || sysOf(body) !== here() || Math.hypot(px, py, pz) > 400e3) {
      if (m) m.visible = false;
      continue;
    }
    if (!m) {
      m = buildAerostat(f);
      // Its lights as glows (bloom): obstruction lights blinking, windows, floodlights, the streets' end lamps.
      for (const l of (m.userData.lamps ?? []) as AerostatLamp[]) {
        fx.addGlow(m, l.colour, { at: l.at, size: l.size, minPx: l.kind === 'window' ? 2 : 1.5, maxDist: l.kind === 'obstruction' ? 120e3 : 60e3, brightness: l.kind === 'window' ? 1.6 : 3, blink: l.blink ? 1.5 : 0, phase: l.at.x * 1e-3 });
      }
      scene.add(m);
      floatModels.set(f.def.id, m);
    }
    m.visible = true;
    m.position.set(px, py, pz);
    m.quaternion.set(fr.q[0], fr.q[1], fr.q[2], fr.q[3]);
  }
}

/** Put each base where its site is, for a camera at (cx, cy, cz) (float64 here, small numbers to the GPU); seen within 400 km. */
function placeSurface(cx: number, cy: number, cz: number): void {
  placePatch(cx, cy, cz); // the close-up ground under a low ship
  placeApollo(cx, cy, cz); // the heritage sites (Tranquility Base, Apollo 12, Apollo 14)
  placeFloats(cx, cy, cz); // floating stations (sim/aerostat.ts)
  for (const site of knownSites()) {
    const body = sys.get(site.body);
    let base = bases.get(site.id);
    const fr = siteFrame(body, site, state.t);
    const px = body.pos.x + fr.origin.x - cx, py = body.pos.y + fr.origin.y - cy, pz = body.pos.z + fr.origin.z - cz;
    if (cross.ship || sysOf(body) !== here() || Math.hypot(px, py, pz) > 400e3) {
      if (base) base.visible = false;
      continue;
    }
    if (!base) {
      // Midbay as built; a generated base by its kind and size, on ground of its own world's colour.
      const gen = 'kind' in site ? (site as GeneratedSite) : null;
      base = gen
        ? buildBase(site, { seed: gen.seed, kind: gen.kind, size: gen.size, ground: groundColour(paintedTypeOf(body.def)?.type ?? landingRule(body.def).type, body.def.color) })
        : buildBase(site);
      // Surface shuttles parked on the pads the autopilot leaves alone (sim/surfacepilot.ts PARKED).
      for (const pad of site.pads) {
        if (!PARKED[site.id]?.[pad.id]) continue;
        const l = buildLander();
        l.rotation.y = -Math.PI / 2; // the lander's +X (its up) along the base's local up
        l.position.set(pad.east, pad.north, LANDER.foot);
        base.add(l);
      }
      // A strip where gigs fly (sim/strips.ts, render/strip.ts): on the apron's plane, clear of the works and pads.
      const strip = stripAt(site);
      if (strip) base.add(buildStrip(strip));
      scene.add(base);
      bases.set(site.id, base);
    }
    base.visible = true;
    base.position.set(px, py, pz);
    base.quaternion.set(fr.q[0], fr.q[1], fr.q[2], fr.q[3]);
    // Day and night: the sun's height over the site's horizon.
    const sun = here().root.pos;
    let sx = sun.x - body.pos.x - fr.origin.x, sy = sun.y - body.pos.y - fr.origin.y, sz = sun.z - body.pos.z - fr.origin.z;
    const sm = Math.hypot(sx, sy, sz) || 1;
    sx /= sm; sy /= sm; sz /= sm;
    const elev = sx * fr.up.x + sy * fr.up.y + sz * fr.up.z;
    setBaseNight(base, Math.min(1, Math.max(0, (0.05 - elev) / 0.1)));
    aimBaseSolar(base, { x: sx * fr.east.x + sy * fr.east.y + sz * fr.east.z, y: sx * fr.north.x + sy * fr.north.y + sz * fr.north.z });
  }
}

// ---------- Heritage sites: Tranquility Base, Apollo 12, Apollo 14 (sim/heritage, render/heritage.ts) ----------
// Each site's hardware is built the first time the camera comes within 30 km
// of it (once the Moon's ground is in), drawn within 8 km, its small pieces
// within 400 m. Of all the sites' finely drawn ground discs only the one
// nearest the camera is drawn (the patch has one hole), made a few
// milliseconds a frame while the terrain patch covers it and the camera is
// within 15 km, hung in the patch (whose material it shares), and fitted to
// each new patch. A site far away costs a few sums a frame.
const apollo = {
  /** Built hardware, by site id. */
  hw: new Map<string, SiteHardware>(),
  hwJob: null as { id: string; job: Generator<void, SiteHardware, void> } | null,
  frames: new Map<string, { frame: LocalFrame; groundZ: (x: number, y: number) => number }>(),
  /** Built ground discs, by `<site id>#<disc>`. */
  grounds: new Map<string, SiteGround>(),
  job: null as { key: string; job: Generator<void, SiteGround, void> } | null,
  /** The disc drawn now. */
  shown: null as SiteGround | null,
  /** The patch (and detail anchor) each disc was last fitted to. */
  fitted: new Map<string, string>(),
};
const APOLLO_DRAW = 8e3, APOLLO_SMALL = 400, APOLLO_GROUND = 15e3, APOLLO_PRINTS = 150, APOLLO_BUILD = 30e3;
/** Freed again beyond these (hysteresis over the build ranges): a site's hardware, and its ground discs, m. */
const APOLLO_FREE = 60e3, APOLLO_GROUND_FREE = 35e3;
const enuDot = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => a.x * b.x + a.y * b.y + a.z * b.z;
const tmpBasis = new THREE.Matrix4();

/** The heritage sites' drawn pieces (shadow casters and receivers): every built site's hardware and the disc shown. */
function heritageRoots(out: (THREE.Object3D | null | undefined)[], ground: boolean): void {
  for (const h of apollo.hw.values()) {
    if (h.large.visible) out.push(h.large);
    if (h.small.visible) out.push(h.small);
  }
  if (ground) out.push(apollo.shown?.mesh);
}

/** Give back a mesh tree's geometry (its materials are shared: kept). */
function freeTree(o: THREE.Object3D): void {
  o.removeFromParent();
  o.traverse((m) => (m as THREE.Mesh).geometry?.dispose());
}

/** Free a site's ground discs (all, or only those it no longer needs). */
function freeSiteGrounds(site: HeritageSite): void {
  site.discs.forEach((_, i) => {
    const key = `${site.id}#${i}`, g = apollo.grounds.get(key);
    if (apollo.job?.key === key) apollo.job = null;
    if (!g) return;
    if (apollo.shown === g) { apollo.shown = null; patchMat.hole(0, 0, -1); }
    freeTree(g.mesh);
    apollo.grounds.delete(key);
    apollo.fitted.delete(key);
  });
}

/** Free a site's hardware and discs (the camera went far from it; built again on coming back). */
function freeSite(site: HeritageSite): void {
  const hw = apollo.hw.get(site.id);
  if (hw) {
    freeTree(hw.large);
    freeTree(hw.small);
    apollo.hw.delete(site.id);
  }
  if (apollo.hwJob?.id === site.id) apollo.hwJob = null;
  freeSiteGrounds(site);
}

function placeApollo(cx: number, cy: number, cz: number): void {
  const moon = sys.get('moon');
  const hideGround = () => {
    for (const g of apollo.grounds.values()) g.mesh.visible = false;
    apollo.shown = null;
    patchMat.hole(0, 0, -1);
  };
  const hide = () => {
    for (const h of apollo.hw.values()) h.large.visible = h.small.visible = false;
    hideGround();
  };
  if (!moon || cross.ship || sysOf(moon) !== here()) {
    // Far away altogether: give everything back.
    for (const site of SITES) if (apollo.hw.has(site.id) || apollo.grounds.size) freeSite(site);
    return hide();
  }
  if (groundPending(moon)) return hide();
  const ground = groundFor(moon);
  if (!ground) return hide();
  // The disc nearest the camera, of every site.
  let best: { site: HeritageSite; disc: number; d: number; ll: { lat: number; lon: number }; r: number } | null = null;
  for (const site of heritageOn('moon')) {
    let f = apollo.frames.get(site.id);
    if (!f) apollo.frames.set(site.id, (f = site.frameOn(ground)));
    const fr = pointFrame(moon, site.lat, site.lon, f.frame.r, state.t);
    const px = moon.pos.x + fr.origin.x - cx, py = moon.pos.y + fr.origin.y - cy, pz = moon.pos.z + fr.origin.z - cz;
    const dist = Math.hypot(px, py, pz);
    if (dist > APOLLO_FREE) {
      if (apollo.hw.has(site.id) || apollo.hwJob?.id === site.id) freeSite(site);
      continue;
    }
    if (dist > APOLLO_GROUND_FREE) freeSiteGrounds(site);
    let hw = apollo.hw.get(site.id);
    if (!hw) {
      if (dist > APOLLO_BUILD) {
        if (apollo.hwJob?.id === site.id) apollo.hwJob = null;
        continue;
      }
      // Built a few milliseconds a frame (render/heritage.ts siteHardwareJob), from 30 km out; one site at a time.
      if (!apollo.hwJob) apollo.hwJob = { id: site.id, job: siteHardwareJob(site, f.groundZ) };
      if (apollo.hwJob.id === site.id) {
        const end = performance.now() + 4;
        while (performance.now() < end) {
          const s = apollo.hwJob.job.next();
          if (!s.done) continue;
          hw = s.value;
          apollo.hw.set(site.id, hw);
          apollo.hwJob = null;
          for (const g of [hw.large, hw.small]) scene.add(g);
          break;
        }
      }
      if (!hw) continue;
    }
    for (const g of [hw.large, hw.small]) {
      g.position.set(px, py, pz);
      g.quaternion.set(fr.q[0], fr.q[1], fr.q[2], fr.q[3]);
    }
    hw.large.visible = dist < APOLLO_DRAW;
    hw.small.visible = dist < APOLLO_SMALL;
    if (dist > APOLLO_GROUND + 2e3) continue;
    site.discs.forEach((d, i) => {
      const ll = site.latLon(d.x, d.y), r = ground(ll.lat, ll.lon);
      const cf = pointFrame(moon, ll.lat, ll.lon, r, state.t);
      const dc = Math.hypot(moon.pos.x + cf.origin.x - cx, moon.pos.y + cf.origin.y - cy, moon.pos.z + cf.origin.z - cz);
      if (!best || dc < best.d) best = { site, disc: i, d: dc, ll, r };
    });
  }

  // The ground disc, in the patch.
  const p = closeUp.patch;
  const b = best as { site: HeritageSite; disc: number; d: number; ll: { lat: number; lon: number }; r: number } | null;
  const covered = !!b && !!p && closeUp.body === moon && p.mesh.visible && b.d < APOLLO_GROUND && Number.isFinite(p.shape.radiusAt(b.ll.lat, b.ll.lon));
  if (!covered || !b) return hideGround();
  const key = `${b.site.id}#${b.disc}`;
  let sg = apollo.grounds.get(key);
  if (!sg) {
    // One disc made at a time; one begun is finished (and kept) even if another becomes the nearest meanwhile.
    apollo.job ??= { key, job: heritageGroundJob(b.site, b.disc, ground, patchMat.material) };
    const end = performance.now() + 4;
    while (performance.now() < end) {
      const s = apollo.job.job.next();
      if (s.done) {
        apollo.grounds.set(apollo.job.key, s.value);
        apollo.job = null;
        break;
      }
    }
    sg = apollo.grounds.get(key);
    if (!sg) return hideGround();
  }
  for (const g of apollo.grounds.values()) if (g !== sg) g.mesh.visible = false;
  if (sg.mesh.parent !== p!.mesh) p!.mesh.add(sg.mesh);
  const pkey = `${p!.lat}|${p!.lon}|${closeUp.anchor?.lat}|${closeUp.anchor?.lon}`;
  if (apollo.fitted.get(key) !== pkey && closeUp.anchor) {
    sg.fit(p!.shape, { lat: closeUp.anchor.lat, lon: closeUp.anchor.lon, period: DETAIL_PERIOD }, moon.def.radius);
    apollo.fitted.set(key, pkey);
  }
  // The disc's frame in the patch's: its origin, and its east, north and up in the patch's axes.
  const o = p!.shape.local(sg.frame.lat, sg.frame.lon, sg.frame.r);
  const ep = enu(p!.lat, p!.lon), es = enu(sg.frame.lat, sg.frame.lon);
  const col = (v: { x: number; y: number; z: number }) => new THREE.Vector3(enuDot(v, ep.east), enuDot(v, ep.north), enuDot(v, ep.up));
  tmpBasis.makeBasis(col(es.east), col(es.north), col(es.up));
  sg.mesh.position.set(o[0], o[1], o[2]);
  sg.mesh.quaternion.setFromRotationMatrix(tmpBasis);
  sg.mesh.visible = true;
  sg.mesh.material = sg.prints.material = patchMat.material;
  // Prints only from near by: the camera's distance from the disc centre's ground.
  sg.prints.visible = b.d < sg.radius + APOLLO_PRINTS;
  apollo.shown = sg;
  patchMat.hole(o[0], o[1], sg.radius);
}

/** Within the protected zone round a heritage site: the landing display's warning. */
function heritageWarning(lat: number, lon: number): string | undefined {
  const n = heritageNear(ship.parent.def.id, lat, lon);
  if (!n) return undefined;
  return `PROTECTED: ${n.site.name} ${fmtDist(n.range)} at ${n.bearing.toFixed(0).padStart(3, '0')}°. Heritage zone (${n.site.keepOut / 1000} km): land with care`;
}

/** The site the console hooks mean by default: the one nearest the ship on or over the Moon, else Tranquility Base. */
function apolloSite(): HeritageSite {
  const at = ship.landed ?? sread;
  if (at && ship.parent.def.id === 'moon') return nearestSite('moon', at.lat, at.lon)?.site ?? TRANQUILITY;
  return TRANQUILITY;
}

/** The sun's elevation over a site at time t, deg. */
function apolloSun(t = state.t, site: HeritageSite = apolloSite()): number {
  return (Math.asin(Math.max(-1, Math.min(1, apolloSunDir(t, site).up))) * 180) / Math.PI;
}

/** The sun's direction over a site at time t: east, north, up components (unit). */
function apolloSunDir(t = state.t, site: HeritageSite = apolloSite()): { east: number; north: number; up: number } {
  if (t !== state.t) sys.update(t);
  const d = siteSun(sys.get('moon'), SOLSYS.root, site, t);
  if (t !== state.t) sys.update(state.t);
  return d;
}

/** window.space.apollo: the heritage sites (Tranquility Base, Apollo 12, Apollo 14), for the console and screenshots. */
const apolloApi = {
  /** The sites: id, name, where, how far from the ship. */
  sites: () => {
    const at = ship.parent.def.id === 'moon' ? ship.landed ?? sread : null;
    return SITES.map((s) => ({
      id: s.id, name: s.name, mission: s.data.mission, lat: s.lat, lon: s.lon, keepOut: s.keepOut,
      discs: s.discs.map((d) => d.name), built: { hardware: apollo.hw.has(s.id), grounds: s.discs.map((_, i) => apollo.grounds.has(`${s.id}#${i}`)) },
      range: at ? +s.fromCentre(at.lat, at.lon).range.toFixed(0) : null,
    }));
  },
  /** A site's objects and craters: offsets from its descent stage (m east, north), range, latitude, longitude, source, estimated. Default: the site nearest the ship. */
  info: (id?: string) => {
    const site = (id ? heritageSite(id) : apolloSite()) ?? TRANQUILITY;
    const g = groundFor(sys.get('moon'));
    const ready = g && !groundPending(sys.get('moon'));
    return {
      site: site.name, id: site.id, mission: site.data.mission,
      centre: { lat: site.lat, lon: site.lon, ground: ready ? +(g(site.lat, site.lon) - 1737400).toFixed(1) : null, source: site.data.anchor.source },
      eagle: site === TRANQUILITY ? { ...EAGLE, ground: ready ? +(g(EAGLE.lat, EAGLE.lon) - 1737400).toFixed(1) : null } : undefined,
      keepOut: site.keepOut, objects: siteTable(site),
      built: { hardware: apollo.hw.has(site.id), ground: site.discs.some((_, i) => apollo.grounds.has(`${site.id}#${i}`)), groundShown: !!apollo.shown?.mesh.visible },
      views: Object.keys(site.views()).map((k) => (site === TRANQUILITY ? k : `${site.id}:${k}`)),
      sites: SITES.map((s) => s.id),
      sources: site.data.sources,
    };
  },
  /** Sun elevation over a site now, deg (default: the one nearest the ship). */
  sun: (id?: string) => +apolloSun(state.t, (id && heritageSite(id)) || apolloSite()).toFixed(1),
  /**
   * The camera on the ground looking at something of a site. Names: Tranquility Base's (eagle, ladder, plaque, mesa, flag, psep, lrrr,
   * experiments, tv, little-west, run, prints, prints-run, jettison, blast, overview, or any object id), any site's object id
   * (surveyor3, alsep12, met, golf-ball-1, ...), a site's own views (surveyor-crater, intrepid-surveyor, overview12, alsep14,
   * met-tracks, golf, overview14, ...), a site id for its descent stage (apollo12, apollo14), or 'site:name' (apollo12:flag12).
   * If the ship is not landed within 5 km of that site she is first set down near it (a debug move): 2.3 km west, or the nearest
   * spot round it outside every protected zone, clear of channels and on gentle ground (sim/heritage parkingSpot). A view that would look into the sun is turned round its subject (`asIs` true: as written). null: the usual camera.
   */
  view: (name: string | null = 'eagle', asIs = false): string => {
    if (name === null) {
      closeUp.eye = null;
      return 'usual camera';
    }
    const found = findView(name);
    if (!found) return `No view "${name}". Views: ${viewNames().join(', ')}`;
    const { site, view: v } = found;
    if (cross.ship) return 'In star flight';
    const moon = sys.get('moon');
    if (sysOf(moon) !== here()) return 'Not in the Sol system';
    if (groundPending(moon)) {
      groundFor(moon);
      return "The Moon's ground is still loading: try again in a moment";
    }
    const L = ship.landed;
    const near = L && L.body === 'moon' && site.fromCentre(L.lat, L.lon).range < 5e3;
    if (!near) {
      if (ship.docked) return 'Undock first';
      if (ship.parent !== moon) {
        const m = toOrbit('moon', 50, 120);
        if (ship.parent !== moon) return m;
      }
      // The nearest clear, gentle spot outside every zone, from 2.3 km west round (sim/heritage parkingSpot: not in a rille).
      const g = groundFor(moon)!, at = parkingSpot(site, g);
      if (!at) return `No clear level ground found within 5 km of ${site.name}`;
      stopSurface();
      auto.target = null;
      ship.nodes = [];
      ship.land({ body: 'moon', lat: at.lat, lon: at.lon, groundRadius: g(at.lat, at.lon), height: ship.gearNow.foot, q: UPRIGHT });
      ship.gear = true;
    }
    state.focus = shipTarget;
    state.warp = 0;
    // Not into the sun: a view looking within 60 deg of the sun's bearing is turned round its subject, so the sun is behind the camera.
    const away = asIs ? { eye: [v.eye[0], v.eye[1]] as [number, number], turned: false } : eyeAwayFromSun([v.eye[0], v.eye[1]], [v.look[0], v.look[1]], apolloSunDir(state.t, site));
    const [ex, ey] = away.eye, turned = away.turned;
    const eye = site.latLon(ex, ey), look = site.latLon(v.look[0], v.look[1]);
    closeUp.eye = { east: 0, north: 0, height: v.eye[2], at: eye, look: { lat: look.lat, lon: look.lon, up: v.look[2] } };
    const sunEl = apolloSun(state.t, site);
    return `${site.name}: ${v.what}${turned ? ' (seen from the other side: the sun behind the camera)' : ''}. Sun ${sunEl.toFixed(1)}° ${sunEl < 2 ? '(night: space.apollo.daylight() brings the morning)' : 'up'}. space.apollo.view(null): usual camera`;
  },
  /** Move time on (while she stands landed) to the next time the sun is `deg` over the nearest site's eastern horizon. */
  daylight: (deg = 15): string => {
    if (!ship.landed || cross.ship) return 'Only while landed';
    const site = apolloSite();
    const t0 = state.t;
    let prev = apolloSun(t0, site);
    for (let t = t0 + 1800; t < t0 + 32 * 86400; t += 1800) {
      const e = apolloSun(t, site);
      if (prev < deg && e >= deg) {
        state.t = t;
        sys.update(t);
        ship.advance(t);
        return `Time moved on ${((t - t0) / 86400).toFixed(1)} days: sun ${apolloSun(state.t, site).toFixed(1)}° over ${site.name}`;
      }
      prev = e;
    }
    return 'No sunrise found';
  },
  /** The ground at a site offset (m east, north of its descent stage), m from the mean radius: Little West's floor is about 4 m down. */
  groundAt: (east: number, north: number, id?: string) => {
    const site = (id && heritageSite(id)) || (id === undefined ? TRANQUILITY : null);
    if (!site) return null;
    const g = groundFor(sys.get('moon'));
    const ll = site.latLon(east, north);
    return g ? +(g(ll.lat, ll.lon) - 1737400).toFixed(3) : null;
  },
  /** Where she is from the nearest site's descent stage. */
  where: () => {
    const at = ship.landed ?? sread;
    if (!at || ship.parent.def.id !== 'moon') return 'Not on or over the Moon';
    const site = apolloSite();
    const xy = site.xy(at.lat, at.lon), rb = site.fromCentre(at.lat, at.lon);
    return { site: site.id, east: +xy.x.toFixed(1), north: +xy.y.toFixed(1), range: +rb.range.toFixed(1), inKeepOut: rb.range < site.keepOut };
  },
};

/** The landing display, when low over known ground (and the docking display is not up). Returns whether it is shown. */
function drawLanding(showDock: boolean): boolean {
  const h = sread;
  // Not for a gig (src/gigflight.ts): the display is a rocket lander's (drive, burn, touchdown rule); her own flight figures are in the HUD.
  const show = !showDock && !!h && !starMap.open && (h.altitude < 30e3 || !!ship.landed) && !gig.active();
  landDisplay.show(show);
  if (!show || !h) return false;
  const b = surfOf(ship.parent);
  const deckHere = deckOf(b);
  const marks = padMarks(deckHere ? deckHere.levels.map((l) => l.site) : sitesOn(b.def.id), b.def.id, padLatLon, (s, p) => !!PARKED[s]?.[p]);
  if (surface?.aim && surface.mode === 'land') marks.push({ lat: surface.aim.lat, lon: surface.aim.lon, label: 'aim', radius: 20, kind: 'aim' });
  // The heritage sites and their protected rings.
  for (const site of heritageOn(b.def.id)) {
    if (Math.abs(h.lat - site.lat) >= 2 || Math.abs(h.lon - site.lon) >= 2) continue;
    marks.push({ lat: site.lat, lon: site.lon, label: site.name, radius: 5, kind: 'keepout' });
    marks.push({ lat: site.lat, lon: site.lon, label: '', radius: site.keepOut, kind: 'keepout' });
  }
  const nose = toFixedAxes(bodyFrame(b, ship.t), noseOf(ship.q)), l = enu(h.lat, h.lon);
  const deg = (x: number) => (Math.asin(Math.max(-1, Math.min(1, x))) * 180) / Math.PI;
  const rm = Math.hypot(ship.r.x, ship.r.y, ship.r.z), g = b.def.mu / (rm * rm);
  const lp = landedBase(), L = ship.landed;
  landDisplay.draw(h, marks, {
    throttle: ship.controls.main, accel: ship.accelNow, g, gear: ship.gear, hold: ship.controls.hold,
    leanEast: deg(nose.x * l.east.x + nose.y * l.east.y + nose.z * l.east.z),
    leanNorth: deg(nose.x * l.north.x + nose.y * l.north.y + nose.z * l.north.z),
    landed: L ? (L.clamped ? `clamped nose-first, ${fmtLatLon(L.lat, L.lon)}  u: let go` : L.deck && lp ? `on the deck of ${lp.site.name}  b: services` : lp ? `on ${lp.site.name} ${lp.pad ? `pad ${lp.pad.id}` : 'hard standing'}  b: services` : `on open ground, ${fmtLatLon(L.lat, L.lon)}`) : null,
    auto: surface?.status ?? null,
    note: performance.now() < flight.noteUntil ? flight.note : '',
    bodyRadius: b.def.radius,
    warn: heritageWarning(h.lat, h.lon),
  });
  return true;
}

/** The ship-focus HUD's lines inside Rama: the instruments a pilot flies by in its turning air. */
function ramaHud(lines: string[]): void {
  const b = ship.habitat;
  if (!b) return;
  const c = b.relPos, cv = b.relVel;
  const r = habReadout(b.def, { x: ship.r.x - c.x, y: ship.r.y - c.y, z: ship.r.z - c.z }, { x: ship.v.x - cv.x, y: ship.v.y - cv.y, z: ship.v.z - cv.z }, ship.q, ship.w, ship.gearNow, ship.noseTip);
  if (ship.habLanded) {
    lines.push(`<b>${ship.crashed ? 'WRECKED' : 'LANDED'}</b> on the floor of ${b.def.name}, ${(r.along / 1e3).toFixed(1)} km ${r.along >= 0 ? 'north' : 'south'} of the middle   apparent g ${(r.g / 9.81).toFixed(2)}${ship.crashed ? '' : '   u: lift off'}`);
    return;
  }
  lines.push(`<b>INSIDE ${b.def.name.toUpperCase()}</b>   height <b>${fmtDist(Math.max(0, r.height))}</b>   vertical ${fmtSpeed(r.vertical)}   across ${fmtSpeed(r.across)} (through its air)   tilt ${r.tilt.toFixed(1)}°`);
  // Which way the drift goes, and the thruster keys that work against it (j/l her left/right, i/k her up/down).
  const sw = r.spinward, no = r.north, s2 = r.acrossShip, keys: string[] = [];
  if (Math.abs(s2.y) > 0.05) keys.push(`${s2.y > 0 ? 'l' : 'j'} ${Math.abs(s2.y).toFixed(1)}`);
  if (Math.abs(s2.z) > 0.05) keys.push(`${s2.z > 0 ? 'k' : 'i'} ${Math.abs(s2.z).toFixed(1)}`);
  lines.push(`        drift ${Math.abs(sw).toFixed(1)} m/s ${sw >= 0 ? 'spinward' : 'antispinward'}, ${Math.abs(no).toFixed(1)} m/s ${no >= 0 ? 'north' : 'south'}${keys.length ? `   against it: ${keys.join(', ')} m/s` : ''}`);
  if (habPilot) lines.push(`<b>AUTO</b>   ${habPilot.status}   (1/2/3 or r: take over)`);
  lines.push(`        apparent g <b>${(r.g / 9.81).toFixed(3)}</b> (${r.g.toFixed(2)} m/s², drive ${(ship.accelNow / 9.81).toFixed(2)} g)   ${(r.r / 1e3).toFixed(2)} km from the axis   air ${r.rho.toFixed(2)} kg/m³   drive ${(ship.controls.main * 100).toFixed(0)}%   legs ${ship.gear ? 'down' : '<b>up</b>'}`);
}

/** The ship-focus HUD's surface lines. */
function surfaceHud(lines: string[]): void {
  const L = ship.landed, h = sread;
  if (pairPilot) pairHud(lines);
  else if (pairLast?.failed && pairLast.failed !== 'cancelled' && !ship.crashed) {
    // Stopped for a reason: it stays said (until another trip starts).
    lines.push(`<b>AUTO STOPPED</b>   ${pairLast.status}`);
  }
  if (L?.clamped) grappleHud(lines);
  else if (L) {
    const lp = landedBase();
    lines.push(`<b>LANDED</b> ${lp ? `on ${lp.site.name}, ${lp.pad ? `pad ${lp.pad.id}` : 'hard standing'}` : 'on open ground'}, ${ship.parent.def.name}   ${fmtLatLon(L.lat, L.lon)}   ${lp ? 'b: station services   ' : ''}u: lift off   3: climb to orbit`);
  } else if (h) {
    lines.push(`surface alt <b>${fmtDist(h.altitude)}</b>   vertical ${fmtSpeed(h.vVert)}   across ${fmtSpeed(h.vHoriz)} to ${h.track.toFixed(0).padStart(3, '0')}°   tilt ${h.tilt.toFixed(1)}°`);
    lines.push(`        impact ${fmtDuration(h.timeToImpact)}   full-thrust burn ${h.burnIn <= 0 ? '<b>NOW</b>' : `in ${fmtDuration(h.burnIn)}`} at ${fmtDist(h.burnHeight)}   drive ${(ship.controls.main * 100).toFixed(0)}%   legs ${ship.gear ? 'down' : '<b>up</b>'}`);
    if (h.nearest) lines.push(`        ${h.nearest.site.name}${h.nearest.pad ? ` pad ${h.nearest.pad.id}` : ''}   ${fmtDist(h.nearest.range)}   bearing ${h.nearest.bearing.toFixed(0).padStart(3, '0')}°`);
    const warn = heritageWarning(h.lat, h.lon);
    if (warn) lines.push(`        <b>${warn}</b>`);
    if (groundPending(ship.parent)) lines.push('        loading the ground…');
    // Generated ground: what it is, and whether the autopilot may fly here.
    const rule = landingRule(ship.parent.def, ship.accel, ship.airRating);
    const notes = [rule.thinAir ? 'thin air' : '', !rule.autopilot ? `${(rule.gravity / 9.81).toFixed(2)} g: land by hand, no autopilot` : ''].filter(Boolean);
    if (notes.length) lines.push(`        ${notes.join('   ')}`);
  } else if (!cross.ship && !ship.crashed && !ship.docked) {
    // Low over a body with no landing: say why, once she is within 100 km.
    const b = ship.parent, alt = Math.hypot(ship.r.x, ship.r.y, ship.r.z) - b.def.radius;
    if (alt < 100e3 && b.def.kind !== 'star' && b.def.kind !== 'station' && !groundFor(b)) lines.push(`        ${autopilotRefusal(b, ship.accel, ship.airRating) ?? `no landing on ${b.def.name}`}`);
  }
  if (surface) lines.push(`<b>AUTO ${surface.mode === 'land' ? 'LANDING' : surface.mode === 'clamp' ? 'CLAMPING' : 'ASCENT'}</b>   ${surface.status}   (${surface.mode === 'clamp' ? '5' : '1/2/3'} or r: take over)`);
}

/**
 * For test scripts: put her in a circular orbit `heightKm` over the mean
 * radius of any body (by id), nose prograde, `shortDeg` of travel short of a
 * surface site on it (the site given, else its first; with none, longitude
 * 0), in the plane through the site whose pole is nearest the body's axis
 * (the equator, for a site on it). Height by default the site's parking
 * orbit (sim/landings.ts descentFor), or 50 km over the peaks. Moves her to
 * that body's star system if she was elsewhere (make the system first with
 * space.ensureSystem or space.surface.system).
 */
function toOrbit(bodyId: string, heightKm?: number, shortDeg = 120, siteId?: string): string {
  if (cross.ship) return 'In star flight';
  let body: Body;
  try {
    body = sys.get(bodyId);
  } catch {
    return `No body ${bodyId} (make its system first: space.surface.system(name))`;
  }
  if (body.def.kind === 'star' || body.def.kind === 'station') return `${body.def.name}: not a body to orbit low`;
  stopSurface();
  stopDocking();
  auto.target = null;
  flight.on = flight.portView = false;
  held.clear();
  const site = siteId ? siteById(siteId) : sitesOn(bodyId)[0];
  if (site && site.body !== bodyId) return `${site.name} is not on ${body.def.name}`;
  const h = heightKm !== undefined ? heightKm * 1e3 : descentFor(body, site?.groundRadius ?? body.def.radius, ship.accel).orbit;
  const f = bodyFrame(body, state.t), up = pointFrame(body, site?.lat ?? 0, site?.lon ?? 0, 0, state.t).up, z = f.z;
  let e = { x: z.y * up.z - z.z * up.y, y: z.z * up.x - z.x * up.z, z: z.x * up.y - z.y * up.x }; // east, along the site's great circle
  const em = Math.hypot(e.x, e.y, e.z) || 1;
  e = { x: e.x / em, y: e.y / em, z: e.z / em };
  const a = (-shortDeg * Math.PI) / 180, ro = body.def.radius + h, vc = Math.sqrt(body.def.mu / ro);
  const c = Math.cos(a), s = Math.sin(a);
  const r = vec3((up.x * c + e.x * s) * ro, (up.y * c + e.y * s) * ro, (up.z * c + e.z * s) * ro);
  const v = vec3((-up.x * s + e.x * c) * vc, (-up.y * s + e.y * c) * vc, (-up.z * s + e.z * c) * vc);
  const before = here();
  if (ship.docked) undock(ship);
  ship.place(body, r, v, state.t);
  ship.gear = false;
  const fw = vec3(v.x / vc, v.y / vc, v.z / vc), ru = vec3(r.x / ro, r.y / ro, r.z / ro);
  const sd = vec3(ru.y * fw.z - ru.z * fw.y, ru.z * fw.x - ru.x * fw.z, ru.x * fw.y - ru.y * fw.x);
  ship.q = qFromAxes(fw, sd, vec3(fw.y * sd.z - fw.z * sd.y, fw.z * sd.x - fw.x * sd.z, fw.x * sd.y - fw.y * sd.x));
  attitudeSet = true;
  trajectoryKey = '';
  state.warp = 0;
  placeShip();
  groundFor(body);
  const H = here();
  if (H !== before) {
    const o = H.origin;
    sky.viewFrom(o.x, o.y, o.z);
  }
  listDestinations();
  setFocus(shipTarget);
  return `In a ${(h / 1e3).toFixed(0)} km orbit round ${body.def.name}${site ? `, ${shortDeg}° short of ${site.name}` : ''}`;
}
/**
 * For looking at the ground (test scripts): put her `heightM` over the ground at (lat, lon) of a body, at rest
 * against the turning ground, nose up, under hand control, and pause (unpause and she falls: hold her up on the drive).
 * E.g. Titan's Kraken Mare from 3 km: space.surface.over(68, 50, 3000, 'titan').
 */
function overGround(lat: number, lon: number, heightM = 2000, bodyId = ship.parent.def.id): string {
  const msg = toOrbit(bodyId, undefined, 0);
  if (!msg.startsWith('In a')) return msg;
  const b = sys.get(bodyId);
  const g = groundFor(b);
  const gr = g ? g(lat, lon) : b.def.radius;
  const fr = pointFrame(b, lat, lon, gr + heightM, state.t), w = bodyFrame(b, state.t).w, r = fr.origin;
  ship.place(b, r, vec3(w.y * r.z - w.z * r.y, w.z * r.x - w.x * r.z, w.x * r.y - w.y * r.x), state.t);
  const n = fr.north, u = fr.up;
  ship.q = qFromAxes(u, n, vec3(u.y * n.z - u.z * n.y, u.z * n.x - u.x * n.z, u.x * n.y - u.y * n.x));
  ship.gear = true;
  trajectoryKey = '';
  placeShip();
  setFlight(true);
  state.paused = true;
  airWas = null; // put here, not flown here: no 'Out of the air' note for the air she was in before
  const sea = seaAt(b.def, lat, lon);
  return `${heightM} m over ${b.def.name} at ${fmtLatLon(lat, lon)}${sea ? ' (open liquid below)' : ''}; paused`;
}
/** For test scripts: put her in a circular orbit over the Moon's equator, `shortDeg` of longitude short of Midbay Hard, nose prograde. */
const toLunarOrbit = (heightKm = 50, shortDeg = 120): string => toOrbit('moon', heightKm, shortDeg, 'midbay');

/** For test scripts: make a star's system (by catalogue name or index) and say what can be landed on there and where its bases are. */
function systemInfo(star: string | number) {
  const s = typeof star === 'number' ? catalogue.stars[star] : catalogue.stars.find((x) => x.name?.toLowerCase() === star.toLowerCase());
  if (!s || s.pc === null) return `No star ${star} with a distance in the catalogue`;
  const S = ensureSystem(s);
  const bodies = sys.bodies.filter((b) => sysOf(b) === S && b.def.kind !== 'star' && b.def.kind !== 'station');
  return {
    star: S.name, index: s.index,
    landable: bodies.filter((b) => landingRule(b.def, ship.accel, ship.airRating).landable).map((b) => {
      const L = landingRule(b.def, ship.accel, ship.airRating);
      return { id: b.def.id, name: b.def.name, g: +(L.gravity / 9.81).toFixed(3), autopilot: L.autopilot, thinAir: L.thinAir, type: L.type };
    }),
    sites: siteList(S),
  };
}
/** The surface bases of a system (default: the one she is in). */
function siteList(S: Sys = here()) {
  return knownSites().filter((s) => sysOf(sys.get(s.body)) === S).map((s) => ({
    id: s.id, name: s.name, body: s.body, bodyName: sys.get(s.body).def.name, lat: s.lat, lon: s.lon, pads: s.pads.map((p) => p.id),
    kind: (s as GeneratedSite).kind ?? 'midbay', orbitKm: Math.round(siteOrbit(s) / 1e3),
  }));
}

// ---------- the surface's tiers, layers, bench and governor (render/surfacebudget.ts; docs/surfacegfx.md S0) ----------
/** The tier in use: every layer of the close-up ground set from one table. Phones and tablets start on 'phone'. */
let surfaceTier: SurfaceTier = defaultTier(SMALL_DEVICE);
/** Steps the render scale down (and back up) to hold the tier's frame rate near the ground ('space.surface.governor'). */
const governor = new FrameGovernor(TIERS[surfaceTier].frameMs);
governor.on = localStorage.getItem('space.surface.governor') !== 'off';
const BASE_PIXEL_RATIO = Math.min(devicePixelRatio, 2);
let renderScale = 0;
/** The render scale: the tier's, times the governor's rung. */
function applyRenderScale(): void {
  const s = TIERS[surfaceTier].scale * governor.factor;
  if (Math.abs(s - renderScale) < 1e-3) return;
  renderScale = s;
  renderer.setPixelRatio(BASE_PIXEL_RATIO * s);
}
function setSurfaceTier(t: SurfaceTier): void {
  const T = TIERS[t];
  if (!T) return;
  surfaceTier = t;
  patchMat.quality(T.detail);
  shadows.setQuality(T.ship);
  terrainShadows.setQuality(T.terrain);
  casterShadows.setQuality(T.casters);
  governor.reset(T.frameMs);
  applyRenderScale();
}
setSurfaceTier(surfaceTier);
/** Each frame after the render: the governor's look at the frame (a HUD note when it steps). */
function governFrame(dt: number): void {
  const step = governor.step({ dtMs: dt * 1000, gpuMs: fx.timings.gpuMs, surface: !!closeUp.patch?.mesh.visible });
  if (!step) return;
  applyRenderScale();
  say(`Graphics: render scale ${Math.round(renderScale * 100)}% ${step < 0 ? `to hold ${TIERS[surfaceTier].fps} fps` : '(headroom again)'}. space.surface.governor(false) stops this.`, 5000);
}

/** The layers' switches (none saved): each off shows what it costs (space.surface.layers, bench). */
const layerOn = Object.fromEntries(LAYER_NAMES.map((n) => [n, true])) as Record<SurfaceLayer, boolean>;
function setLayer(name: SurfaceLayer, on: boolean): void {
  layerOn[name] = on;
  switch (name) {
    case 'detail': patchMat.detail(on); break;
    case 'rocks': rockLayer.enabled = on; rockLayer.group.visible = on; break;
    case 'blobs': rockLayer.blobsOn = on; break;
    case 'shipShadow': shadows.enabled = on; break;
    case 'terrainShadows': terrainShadows.enabled = on; break;
    case 'casters': casterShadows.enabled = on; break;
    case 'scrub': scrubLayer.enabled = on; break;
    case 'macro': TONE.gain.value = on ? 1 : 0; break;
    case 'bloom': fx.settings.bloom = on; break;
    case 'haze': break; // read where the haze is set each frame
    case 'surge': REGOLITH.on.value = on ? 1 : 0; break;
    case 'bounce': BOUNCE.on.value = on ? 1 : 0; RockLayer.bounceOn.value = on ? 1 : 0; break;
    case 'planetshine': break; // read each frame
    case 'meter': fx.settings.meter = on; break;
  }
}

/** The sun's elevation (deg) over the ground's horizon at the ship's point (landed, or below her), at time t. */
function sunAtShip(t = state.t): number | null {
  const at = ship.landed ?? sread;
  if (!at || cross.ship) return null;
  const b = ship.parent;
  if (t !== state.t) sys.update(t);
  const fr = pointFrame(b, at.lat, at.lon, b.def.radius, t);
  const sun = here().root.pos;
  let sx = sun.x - b.pos.x - fr.origin.x, sy = sun.y - b.pos.y - fr.origin.y, sz = sun.z - b.pos.z - fr.origin.z;
  const m = Math.hypot(sx, sy, sz) || 1;
  sx /= m; sy /= m; sz /= m;
  const e = (Math.asin(Math.max(-1, Math.min(1, sx * fr.up.x + sy * fr.up.y + sz * fr.up.z))) * 180) / Math.PI;
  if (t !== state.t) sys.update(state.t);
  return e;
}

/** Frames for `sec` seconds: each one's wall time, GPU ms (latest resolved) and CPU submit ms. */
function benchFrames(sec: number): Promise<BenchSample[]> {
  return new Promise((done) => {
    const out: BenchSample[] = [];
    let last = performance.now();
    const t0 = last;
    const frame = (now: number) => {
      out.push({ dt: now - last, gpu: fx.timings.gpuLast, cpu: fx.timings.renderMs });
      last = now;
      if (now - t0 < sec * 1000) requestAnimationFrame(frame);
      else done(out.slice(1));
    };
    requestAnimationFrame(frame);
  });
}
let benching = false;
/**
 * The bench: at each view (eye height, east, north m from the ship; default the eye in use, or 1.7 m 20 m south of
 * her), settles, measures with every layer on, then with each layer off in turn: what each costs (GPU ms where the
 * device has timer queries, else frame time). The governor is held off meanwhile. Kept in localStorage
 * ('space.bench.last') and compared with the run before. About 2.5 s a layer: the default (one view, every layer)
 * takes about 35 s.
 */
async function surfaceBench(o: { views?: { height: number; east?: number; north?: number }[]; layers?: SurfaceLayer[]; settle?: number; measure?: number } = {}) {
  if (benching) return 'A bench is running';
  if (!closeUp.patch?.mesh.visible) return 'Only over drawn ground (landed, or below 25 km over landable ground)';
  benching = true;
  const settle = o.settle ?? 0.8, measure = o.measure ?? 1.6;
  const layers = (o.layers ?? LAYER_NAMES).filter((l) => LAYER_NAMES.includes(l));
  const eyeWas = closeUp.eye, govWas = governor.on, layersWas = { ...layerOn };
  const views = o.views ?? [eyeWas ? { height: eyeWas.height, east: eyeWas.east, north: eyeWas.north } : { height: 1.7, east: 0, north: -20 }];
  governor.on = false;
  const runs = [];
  try {
    for (const v of views) {
      closeUp.eye = { height: v.height, east: v.east ?? 0, north: v.north ?? 0 };
      await benchFrames(2 * settle);
      const all = benchStat(await benchFrames(measure));
      const off: { layer: string; stat: ReturnType<typeof benchStat> }[] = [];
      for (const l of layers) {
        if (!layersWas[l]) continue;
        setLayer(l, false);
        await benchFrames(settle);
        off.push({ layer: l, stat: benchStat(await benchFrames(measure)) });
        setLayer(l, true);
      }
      runs.push({
        view: v, body: closeUp.body?.def.id ?? ship.parent.def.id, sunDeg: +(sunAtShip() ?? NaN).toFixed(1),
        tier: surfaceTier, scale: +renderScale.toFixed(2), timer: fx.timings.gpuMs !== null, rows: benchRows(all, off),
      });
    }
  } finally {
    for (const l of LAYER_NAMES) if (layerOn[l] !== layersWas[l]) setLayer(l, layersWas[l]);
    closeUp.eye = eyeWas;
    governor.on = govWas;
    benching = false;
  }
  let previous = null;
  try {
    previous = JSON.parse(localStorage.getItem('space.bench.last') ?? 'null');
    localStorage.setItem('space.bench.last', JSON.stringify({ when: new Date().toISOString(), runs }));
  } catch {
    /* private mode */
  }
  for (const r of runs) console.table(r.rows);
  return { runs, previous };
}

/** window.space.surface: for poking at from the console, and for test scripts. */
const surfaceApi = {
  toLunarOrbit,
  toOrbit,
  over: overGround,
  system: systemInfo,
  sites: () => siteList(),
  landability: (bodyId?: string) => {
    const b = bodyId ? sys.get(bodyId) : ship.parent;
    const L = landingRule(b.def, ship.accel, ship.airRating);
    return { ...L, refusal: autopilotRefusal(b, ship.accel, ship.airRating), hasGround: !!groundFor(b) };
  },
  patch: () => ({ shown: !!closeUp.patch?.mesh.visible, centre: closeUp.patch ? { lat: closeUp.patch.lat, lon: closeUp.patch.lon } : null, building: !!closeUp.job, body: closeUp.body?.def.id ?? null }),
  relief: () => [...reliefs.values()].map((k) => ({ body: k.body.def.id, built: !!k.relief, shown: k.mesh.geometry === k.relief, building: reliefJob?.k === k })),
  /**
   * The close-up ground: patch, detail and rocks, with their costs. Draw calls
   * added: 1 for the patch, up to 19 for the rocks (6 shapes x 3 levels of
   * detail and the contact shadows; empty ones are skipped).
   */
  ground: () => {
    const p = closeUp.patch, g = p?.mesh.geometry;
    return {
      body: closeUp.body?.def.id ?? null,
      patch: p ? { centre: { lat: p.lat, lon: p.lon }, maskRadius: Math.round(p.maskRadius), vertices: g!.getAttribute('position').count, triangles: g!.index!.count / 3 } : null,
      lastBuild: closeUp.lastBuild,
      detail: { ...patchMat.info(), anchor: closeUp.anchor, style: closeUp.body ? groundStyle(closeUp.body.def) : null },
      rocks: { ...rockLayer.stats, enabled: rockLayer.enabled, triangles: rockLayer.triangles(), drawCalls: rockLayer.group.children.filter((m) => (m as THREE.InstancedMesh).count > 0).length },
      scrub: { ...scrubLayer.stats, enabled: scrubLayer.enabled },
      cover: closeUp.body ? groundCover(closeUp.body.def) : null,
    };
  },
  /** Close-range detail on the ground on or off (off: the globe's colours and the patch's own shading). */
  detail: (on = true) => (patchMat.detail(on), on),
  /**
   * The surface tier: 'phone' (phones' default: 60 fps at render scale 0.75) | 'low' | 'medium' (desktop default,
   * 120 fps) | 'high' (close-ups, about 90 fps): ground detail, shadows and render scale from one table
   * (render/surfacebudget.ts TIERS). No argument: the tier in use.
   */
  quality: (q?: SurfaceTier) => {
    if (q) setSurfaceTier(q);
    return { tier: surfaceTier, ...TIERS[surfaceTier], renderScale: +renderScale.toFixed(2), detail: patchMat.info() };
  },
  /** The frame governor on or off (kept); no argument: its state. It steps the render scale down when the GPU cannot hold the tier's frame rate near the ground, and back up with headroom. */
  governor: (on?: boolean) => {
    if (on !== undefined) {
      governor.on = on;
      if (!on) governor.reset();
      applyRenderScale();
      try {
        localStorage.setItem('space.surface.governor', on ? 'on' : 'off');
      } catch {
        /* private mode */
      }
    }
    return { on: governor.on, rung: governor.rung, renderScale: +renderScale.toFixed(2), targetMs: +governor.targetMs.toFixed(2), frameMs: +governor.frameMs.toFixed(2), displayMs: +governor.displayMs.toFixed(2), gpuMs: fx.timings.gpuMs };
  },
  /** The layers on or off (none saved), e.g. layers({ rocks: false }); returns them all. Names: render/surfacebudget.ts SURFACE_LAYERS. */
  layers: (o: Partial<Record<SurfaceLayer, boolean>> = {}) => {
    for (const [k, v] of Object.entries(o)) if (LAYER_NAMES.includes(k as SurfaceLayer)) setLayer(k as SurfaceLayer, !!v);
    return { ...layerOn };
  },
  /** Measure what each layer costs here (see surfaceBench); resolves with the table (also console.table). */
  bench: surfaceBench,
  /** The sun's elevation over the horizon at the ship's point, deg. */
  sun: () => sunAtShip(),
  /** Move time on (while she stands landed) to the next time the sun is `deg` over the horizon at her point; rising (morning) or setting. */
  daylight: (deg = 15, rising = true): string => {
    if (!ship.landed || cross.ship) return 'Only while landed';
    const t0 = state.t;
    let prev = sunAtShip(t0)!;
    const day = Math.max(3600, Math.abs(ship.parent.def.dayHours ?? 24 * 29.5) * 3600);
    const step = Math.min(1800, day / 300);
    // A solar day can be twice a sidereal one (Mercury) or a month (tidally locked moons, which have no dayHours).
    for (let t = t0 + step; t < t0 + 4.5 * day; t += step) {
      const e = sunAtShip(t)!;
      if (rising ? prev < deg && e >= deg : prev > deg && e <= deg) {
        state.t = t;
        sys.update(t);
        ship.advance(t);
        return `Time moved on ${((t - t0) / 86400).toFixed(2)} days: sun ${sunAtShip()!.toFixed(1)}°`;
      }
      prev = e;
    }
    return 'No such sun found';
  },
  /** Grey ground: the detail's own shading and albedo without the globe's colours (to judge the detail). */
  grey: (on = true) => (patchMat.grey(on), on),
  /**
   * The ground's look, part by part, to compare (uniforms; none is saved): `macro` the broad patchy tone on globe and
   * patch (render/groundtone.ts; true, false or a gain), `lift` thick air's lift from the map's local mean, `rim` the
   * patch handing over to the globe at its rim (normals, cover, detail), `apron` a base's graded ground, `tiles` the
   * globe's tiles on the patch, `shadowFade` terrain shadows fading at the rim, `detailAlbedo` the detail's albedo gain
   * (true: DETAIL_ALBEDO, false: 1, or a number). 'old' or 'new' sets them all. Returns the settings.
   */
  look: (o: 'old' | 'new' | Partial<Record<'macro' | 'lift' | 'rim' | 'apron' | 'tiles' | 'shadowFade' | 'detailAlbedo', boolean | number>> = {}) => {
    const all = (v: boolean) => ({ macro: v, lift: v, rim: v, apron: v, tiles: v, shadowFade: v, detailAlbedo: v });
    const set = o === 'old' ? all(false) : o === 'new' ? all(true) : o;
    const num = (v: boolean | number, on: number, off: number) => (v === true ? on : v === false ? off : v);
    if (set.macro !== undefined) TONE.gain.value = num(set.macro, 1, 0);
    if (set.lift !== undefined) TONE.lift.value = num(set.lift, 1, 0);
    if (set.rim !== undefined) TONE.rim.value = num(set.rim, 1, 0);
    if (set.apron !== undefined) TONE.apron.value = num(set.apron, 1, 0);
    if (set.tiles !== undefined) groundLook.tiles = !!set.tiles;
    if (set.shadowFade !== undefined) groundLook.shadowFade = !!set.shadowFade;
    if (set.detailAlbedo !== undefined) groundLook.detailAlbedo = num(set.detailAlbedo, DETAIL_ALBEDO, 1);
    patchMat.albedoGain(groundLook.detailAlbedo);
    return { macro: TONE.gain.value, lift: TONE.lift.value, rim: TONE.rim.value, apron: TONE.apron.value, tiles: groundLook.tiles, shadowFade: groundLook.shadowFade, detailAlbedo: groundLook.detailAlbedo };
  },
  /** Try other ground-cover figures here (sim/groundcover.ts GroundCover: cover, dry, green, sat, contrast, vary, tints), uniforms only, until the next body. */
  cover: (o: Record<string, unknown> = {}) => patchMat.tuneCover(o),
  /** Bushes on vegetated ground on or off (render/scrub.ts). */
  scrub: (on = true) => (scrubLayer.enabled = on),
  /** Rocks on or off. */
  rocks: (on = true) => {
    rockLayer.enabled = on;
    rockLayer.group.visible = on;
    return on;
  },
  /** The rocks (pure: sim/rockfield.ts rocksNear) within `radius` m of the ship's point on the ground, at least `minSize` m, nearest first; `hazard` marks those of HAZARD_SIZE and over. */
  rocksNear: (radius = 100, minSize = 0.3) => {
    const b = ship.parent, at = ship.landed ?? sread;
    if (!at) return 'Not over known ground';
    return rocksNear(b.def, sitesOn(b.def.id), at.lat, at.lon, radius, minSize).map((r) => ({
      size: +r.size.toFixed(2), range: +r.range!.toFixed(1), lat: r.lat, lon: r.lon, ground: +(r.ground - b.def.radius).toFixed(2), hazard: r.size >= HAZARD_SIZE,
    }));
  },
  /** Put the eye `height` m over the ground, `east`/`north` m from the ship, looking at her (null: back to the usual camera). */
  eye: (height: number | null = 2, east = 40, north = 0) => {
    closeUp.eye = height === null ? null : { east, north, height };
    return closeUp.eye ?? 'usual camera';
  },
  landAtPad,
  landHere,
  landAt,
  climbToOrbit,
  liftOffByHand,
  cancel: () => (stopSurface(), 'Landing autopilot off'),
  pilot: () => (surface ? { mode: surface.mode, phase: surface.phase, status: surface.status, idle: surface.idle, aim: surface.aim, name: surface.name } : null),
  readout: () => (sread ? { ...sread, nearest: sread.nearest ? { site: sread.nearest.site.id, pad: sread.nearest.pad?.id ?? null, range: sread.nearest.range, bearing: sread.nearest.bearing } : null } : null),
  landed: () => (ship.landed ? { ...ship.landed, site: landedBase()?.site.id ?? null, pad: landedPad()?.pad.id ?? null } : null),
  touchdown: () => (ship.touchdown ? { ...ship.touchdown, site: ship.touchdown.site?.id ?? null, pad: ship.touchdown.pad?.id ?? null } : null),
  gear: (on?: boolean) => (on === undefined || ship.landed ? ship.gear : (ship.gear = on)),
  throttle: (x?: number) => (x === undefined ? ship.controls.main : (ship.controls.main = Math.min(1, Math.max(0, x)))),
  groundReady: () => !groundPending(ship.parent),
  services: () => tradeUi.open || tradeUi.toggle(),
};

// ---------- station services ----------
/** Cargo has come aboard or gone ashore: drive and tanks follow it, with the same propellant aboard. */
const cargoChanged = () => fleet.reload(fleet.current); // (src/sim/fleet.ts: the hold, any fitted gear, a lander on her cradle; and a rock she is clamped to)
const tradeUi = createTradeUi({
  shipServices: () => !under.below,
  // The prize court (stage P3): prizes lying at this station.
  court: () => {
    const st = ship.docked?.station;
    if (!st) return [];
    return prizesAt(st).map(({ i, fs }) => ({
      i, cargo: fs.stores.hold.length > 0, value: courtValue(SHIP_CLASSES[fs.cls].price, fs.ship.hull),
      line: `${fs.name}, ${SHIP_CLASSES[fs.cls].name.toLowerCase()} (prize, taken ${fmtDuration(Math.max(0, state.t - fs.prize!.t))} ago${fs.prize!.struck ? ', struck' : ''}): hull ${Math.round(fs.ship.hull * 100)}%, ${fs.stores.hold.length ? fs.stores.hold.map((x) => `${x.units} ${goodById(x.good)?.name ?? x.good}`).join(', ') : 'hold empty'}; ${fleet.handsOf(fs)} prize crew, ${fs.prize!.prisoners} prisoners`,
    }));
  },
  courtAct: (i, act) => courtAct(i, act),
  // Hands (sim/fleet.ts signOn): the flown ship's, signed on or paid off here.
  hands: () => {
    const c = fleet.crew(fleet.current);
    return { hands: c.hands, min: c.min, full: c.full, fee: c.fee, port: c.port };
  },
  signOn: (n, commit) => signOnHands(fleet.active, n, commit),
  payOff: (n, commit) => payOffHands(fleet.active, n, commit),
  econ: () => econ,
  now: () => state.t,
  ship,
  dockedAt: () => {
    const st = ship.docked?.station;
    if (!st) return landedMarket(); // or landed on a base's pad
    if (isVisitor(st)) return null; // no market, no yard: no one at all

    return {
      id: st.def.id, name: st.def.name,
      body: away() ? 'under way' : st.parent ? `orbiting ${st.parent.def.name}` : 'in deep space',
      system: away() ? 'between the stars' : here().name,
    };
  },
  // The other stations round this star, and a fast (flip-and-burn) trip to each at the ship's present drive.
  peers: () => {
    const st = ship.docked?.station;
    const at = st ? st.pos : landedMarket() ? shipTarget.pos : null;
    if (!at || away()) return [];
    const H = here();
    const list = stations.filter((b) => b !== st && sysOf(b) === H).map((b) => {
      const distance = Math.hypot(b.pos.x - at.x, b.pos.y - at.y, b.pos.z - at.z);
      return { id: b.def.id, name: b.def.name, travel: travelGuess(distance, ship.accel), distance };
    });
    // Surface bases too: the trip there, and three hours for the descent.
    const mine = landedMarket()?.id;
    for (const site of landingSites()) {
      if (site.id === mine) continue;
      const b = sys.get(site.body);
      const distance = Math.hypot(b.pos.x - at.x, b.pos.y - at.y, b.pos.z - at.z);
      list.push({ id: site.id, name: site.name, travel: travelGuess(distance, ship.accel) + 3 * 3600, distance });
    }
    return list;
  },
  cargoChanged,
  hull: () => ({ tank: flownClass().tank, dryMass: flownClass().dryTonnes }),
  fits: () => flownClass().fits,
  armsClass: () => fleet.current.cls,
  crew: () => ({ crew: flownClass().crew, prizeCrew: flownClass().prizeCrew }),
  landerWater: () => fleet.water(),
  bulkWater: () => (Fleet.bulkCapacity(fleet.current) ? fleet.bulkWater(fleet.current) : null),
  pumpBulkWater: (commit) => {
    const st = ship.docked?.station;
    if (!st) return { ok: false, reason: 'Dock at a station first', tonnes: 0, credits: 0 };
    harvestFlush();
    const fs = fleet.current, w = fleet.bulkWater(fs);
    const q = bulkWaterSale(econ, st.def.id, state.t, w.level, commit);
    if (commit && q.ok) { fleet.setBulk(fs, w.level - q.tonnes); cargoChanged(); }
    return q;
  },
  winged: () => (gig.active() ? { caloricG: gig.caloricG() } : null),
  fillLanderWater: (tonnes, commit) => fleet.fillWater(econ, waterMarket(), state.t, tonnes, commit),
  passage: () => {
    if (away()) return paidPassage ? `Passage paid${cross.dest ? ` to ${cross.dest.name}` : ''}.` : null;
    // An example fare: home to Sol, or from Sol to the nearest named star.
    const o = here() !== SOLSYS ? starOrders[0].order : starOrders[2]?.order;
    if (!o) return null;
    const fast = passageFare(o, 1), half = passageFare(o, 0.5);
    if (!fast || !half) return null;
    const freight = cargoMass(econ.account) > 0 ? 'with freight for the hold' : 'cargo adds freight';
    return `Passage to ${fast.to}: ${fmtCr(fast.cost)} flat out, ${fmtCr(half.cost)} at half light speed (${freight}). A star's Set course button shows its fare.`;
  },
  notices: () => (here() === SOLSYS && ramaBody() ? ['Observatories report a large object on an unbound orbit: Rama.'] : []),
  traffic: (id) => (inSol() ? trafficBoard(id) : []),
});

// The economy in every save; generated systems' market sites are added again after a load.
// A gig under way (src/gigflight.ts): her craft (parked, ship.landed carries her).
registerSaveSection('wing', {
  save: () => gig.save(),
  load: (d) => { gig.load(d); if (gig.flying()) flight.on = false; },
  reset: () => gig.load(null),
});
registerSaveSection('trade', {
  save: () => ({ economy: snapshotEconomy(econ), paidPassage }),
  load: (data) => {
    try {
      const d = data as { economy: Parameters<typeof restoreEconomy>[0]; paidPassage?: typeof paidPassage };
      const next = restoreEconomy(d.economy);
      for (const s of tradeSites) addSites(next, s);
      econ = next;
      const p = d.paidPassage;
      paidPassage = p && typeof p.carrier === 'string' && (p.star === null || Number.isInteger(p.star)) ? { carrier: p.carrier, star: p.star } : null;
      // The ship's dvSpent was saved with this cargo aboard: set the capacity to match, converting nothing.
      fleet.refit(fleet.current);
    } catch (e) {
      resetTrade();
      throw e;
    }
  },
  reset: () => resetTrade(),
});
// ---------- arms ----------
// Weapons and fighting gear as fitted items (src/sim/arms.ts, docs/privateer.md stage P0: nothing fires yet).
// Fitted at a yard in the station panel's ship services; their mass rides like cargo (fittedMass). The flown
// ship's are the account's, saved in this section; the other ships' travel in the fleet's stores (save version 6).
registerSaveSection('arms', {
  save: () => ({ fitted: { ...armsOf(econ.account) } }),
  load: (d) => {
    econ.account.arms = cleanArms(fleet.current.cls, (d as { fitted?: unknown } | null)?.fitted);
    fleet.refit(fleet.current); // her dvSpent was saved with these aboard
  },
  reset: () => {
    econ.account.arms = {};
    fleet.refit(fleet.current);
  },
});
/** window.space.arms: for the console and test scripts. Fitting goes by the yard's rules (docked at a yard, paid). */
const armsApi = {
  state: () => {
    const fs = fleet.current, st = armsState(fs.cls, armsOf(econ.account)), c = SHIP_CLASSES[fs.cls];
    return { ship: fs.name, cls: fs.cls, crew: c.crew, prizeCrew: c.prizeCrew ?? 0, ...st, load: shipLoad(econ.account), accelG: ship.accel / 9.80665, dvCapacity: ship.dvCapacity };
  },
  list: () => ARMS.map((a) => ({ id: a.id, name: a.name, mount: a.mount, mass: a.mass, price: a.price, powerMW: a.power / 1e6, figures: a.figures, slots: hardpointsOf(fleet.current.cls).filter((h) => h.kind === a.mount).map((h) => h.id) })),
  fit: (item: string, slot?: string) => {
    const st = ship.docked?.station;
    if (!st) return 'Dock at a station with a yard first';
    const q = fitArm(econ, st.def.id, fleet.current.cls, item, slot);
    if (!q.ok) return q.reason ?? 'Not possible';
    cargoChanged();
    return `${armById(item)!.name} fitted in ${q.slot} for ${fmtCr(q.credits)}: drive ${(ship.accel / 9.80665).toFixed(3)} g. Now ${fmtCr(econ.account.credits)}`;
  },
  unfit: (slot: string) => {
    const st = ship.docked?.station;
    if (!st) return 'Dock at a station with a yard first';
    const it = armById(armsOf(econ.account)[slot]);
    const q = removeArm(econ, st.def.id, slot);
    if (!q.ok) return q.reason ?? 'Not possible';
    cargoChanged();
    return `${it?.name ?? 'Fitting'} taken off ${slot}; the yard paid ${fmtCr(q.credits)}. Now ${fmtCr(econ.account.credits)}`;
  },
};
// ---------- damage and heat ----------
// Her parts (sim/damage.ts) and her heat store (sim/heat.ts), docs/privateer.md P1.
let heatNoted = 0;
/** Every frame: cargo spilled by hits to the hold comes off it; news of the drive held by heat or overheating. */
function damageTick(): void {
  if (ship.cargoSpill > 0) {
    const lost = spillCargo(econ.account.hold, ship.cargoSpill);
    ship.cargoSpill = 0;
    if (lost > 0) {
      cargoChanged();
      say(`The hold is holed: ${lost.toLocaleString('en-GB')} units of cargo lost`, 6000);
    }
  }
  const C = ship.heatClass.structure + ship.heatSink;
  const full = C > 0 && ship.heat.H >= C * 0.999;
  if (full && performance.now() - heatNoted > 20000) {
    heatNoted = performance.now();
    const inp = ship.heatNow();
    say(inp.other > inp.reject ? 'OVERHEATING: the radiators cannot keep up even with the drive cut. Their loop is burning out' : `Heat store full: the drive is held to ${Math.round(ship.heatThrottle * 100)}%`, 6000);
  }
}
/** The HUD's heat and damage line: only when heat is above a fifth, the radiators are damaged or folded, or a part is badly hurt. */
function damageHud(lines: string[]): void {
  const C = ship.heatClass.structure + ship.heatSink, fill = C > 0 ? ship.heat.H / C : 0;
  const rad = ship.parts.radiators, folded = !ship.heat.extended;
  const worst = SUBSYSTEMS.filter((p) => p !== 'structure' && ship.parts[p] < 0.75);
  if (fill > HEAT_SHOWN || rad < 0.95 || folded) { // (a scrape's few percent does not count)
    const inp = ship.heatNow(), net = inp.drive * ship.heatThrottle + inp.other - inp.reject;
    const eta = fill < 0.999 && net > 0 ? `   full in ${fmtDuration(timeToFull(ship.heat.H, inp))}` : '';
    lines.push(`heat    <b>${Math.round(fill * 100)}%</b>   radiators ${folded ? '<b>folded</b>' : `${Math.round(rad * 100)}%`}   in ${(inp.drive * ship.heatThrottle / 1e6 + inp.other / 1e6).toFixed(1)} MW, out ${(Math.min(inp.reject, inp.drive * ship.heatThrottle + inp.other) / 1e6).toFixed(1)} MW of ${(inp.reject / 1e6).toFixed(1)}${ship.heatThrottle < 1 ? `   drive held to <b>${Math.round(ship.heatThrottle * 100)}%</b>` : ''}${eta}`);
  }
  if (worst.length) lines.push(`damage  ${worst.map((p) => `${SUB_NAMES[p].toLowerCase()} <b>${Math.round(ship.parts[p] * 100)}%</b>`).join('   ')}${driveFactor(ship.parts) <= 0 ? '   <b>NO DRIVE</b>' : ''}${ship.casualties >= 1 ? `   ${Math.floor(ship.casualties)} of ${ship.crew} crew lost` : ''}`);
}
/**
 * Hull damage drawn (docs/damage-visuals.md D1, render/damageskin.ts): each ship drawn hands her marks and parts to
 * her model each frame (the traffic's struck ships in render/traffic.ts); ships not drawn give their rows back.
 */
function hullLookTick(): void {
  const t = state.t;
  setDamage(shipView.object, { marks: ship.marks, parts: ship.parts }, t, fleet.current.cls);
  for (const [id, fv] of fleetViews) {
    const fs = fleet.byId(id);
    if (fs && fv.view.object.visible) setDamage(fv.view.object, { marks: fs.ship.marks, parts: fs.ship.parts }, t, fs.cls);
  }
  for (const { h, view } of hulks) setDamage(view.object, { marks: h.marks, parts: h.parts }, t);
  flushDamage();
}
// ---------- pieces off, venting, sparks, crunching (docs/damage-visuals.md D2, D3; sim/debris.ts, render/damagefx.ts) ----------
/** The pools (instanced; halved on phones). */
const damageFx = createDamageFx(scene, SMALL_DEVICE);
/** One watcher for every ship's marks (by the marks themselves): what is new, and each panel thrown once. */
const markWatch = new MarkWatch();
/** A ship drawn this frame whose marks may throw pieces or vent. */
interface FxHolder {
  root: THREE.Object3D;
  marks: Mark[];
  parts: Conditions;
  layout: PartLayout;
  hull: readonly HullSphere[];
  crew: number;
  propKg: number;
  mass: number;
  /** Her parent and her state relative to it now (an exact coasting anchor), or null: pieces follow her place. */
  parent: Body | null;
  r?: Vec3;
  v?: Vec3;
  /** On the ground: gravity's pull there, m/s^2, and up (system axes). */
  ground?: { g: number; up: Vec3 } | null;
  seed: number;
}
/** NPC ships drawn this frame with damage (render/traffic.ts hands their models over). */
const npcFxSeen: { s: NpcShip; model: THREE.Object3D }[] = [];
/** The last real jolt (a collision), for the eye's shake. */
let lastJolt: Jolt | null = null;
/** Scrapes and dents she has left on stations' hubs: cosmetic, mended by the station's crews in about ten days (docs Q5). */
const STATION_MEND = 10 * 86400;
const stationMarks: { station: Body; rel: Vec3; n: Vec3; slide: Vec3; kind: 'scrape' | 'dent'; len: number; wid: number; t: number; seed: number }[] = [];
/** Test hook queue: radiator panels to cut away one by one (space.damage.panels). */
const panelQueue: { t: number; cell: number }[] = [];
let ventHour: number | null = null;
const _fxP = new THREE.Vector3(), _fxQ = new THREE.Quaternion(), _fxS = new THREE.Vector3();

/** The flown ship as an effects holder. */
function shipFx(s: typeof ship, root: THREE.Object3D, seed: number): FxHolder {
  const h = s.marksOn();
  const landed = !!s.landed;
  const rl = Math.hypot(s.r.x, s.r.y, s.r.z) || 1;
  return {
    root, marks: s.marks, parts: s.parts, layout: h.layout, hull: h.hull, crew: s.crew, propKg: s.activeKg, mass: s.dragMass + s.loadKg,
    parent: landed ? null : s.parent, r: landed ? undefined : { ...s.r }, v: landed ? undefined : { ...s.v },
    ground: landed ? { g: s.parent.def.mu / (rl * rl), up: vec3(s.r.x / rl, s.r.y / rl, s.r.z / rl) } : null, seed,
  };
}

/** Her anchor: an exact coasting path from her state now (or her place now, landed or unknown), absolute. */
function fxAnchor(h: FxHolder, cam: Vec3): FxAnchor {
  if (h.parent && h.r && h.v) {
    const P = h.parent, el = elementsFromState(h.r, h.v, P.def.mu, state.t), tmp = vec3();
    return (t, out) => { stateAt(el, P.def.mu, t, tmp); out.x = P.pos.x + tmp.x; out.y = P.pos.y + tmp.y; out.z = P.pos.z + tmp.z; };
  }
  const root = h.root;
  return (_t, out) => { out.x = camPos.x + root.position.x; out.y = camPos.y + root.position.y; out.z = camPos.z + root.position.z; void cam; };
}

/** How much of her star she sees (eclipses by her parent and its parent). */
function sunAt(abs: Vec3): number {
  const H = here();
  const star = H.root;
  const occ: { pos: Vec3; radius: number }[] = [];
  for (let b: Body | null | undefined = ship.parent; b && b !== star; b = b.parent) occ.push({ pos: b.pos, radius: b.def.radius });
  return sunSeen(abs, star.pos, star.def.radius, occ);
}

/** Every frame before the render (her model placed): new marks throw their pieces; breaches vent; station scrapes drawn. */
function damageFxTick(cam: Vec3): void {
  const t = state.t;
  // Test hook: panels cut away one at a time on her sunlit flank.
  while (panelQueue.length && panelQueue[0].t <= t) {
    const q = panelQueue.shift()!;
    const h = ship.marksOn(), F = (damageFlank ??= sunFlank());
    // On the cell's own panel (its wing as the model has it), cut from the sunward face; her flank if no wings.
    const rad = damageStats(shipView.object).radiators, pp = rad ? panelPlace(rad, q.cell) : null;
    let at: Vec3, n: Vec3;
    if (pp) {
      const face = vec3(0, -pp.out.z, pp.out.y), sgn = face.y * F.y + face.z * F.z < 0 ? -1 : 1;
      at = pp.at; n = vec3(0, face.y * sgn, face.z * sgn);
    } else ({ at, n } = flankPoint(h.hull, 0, F, 0));
    addMark(h.list, { kind: 'gone', part: 'radiators', at, n, size: pp ? pp.w : 1, cell: q.cell, t: q.t, energy: 0, harm: 0.01, hits: 1, glow: GLOW.cut, cool: coolRate(1.5) });
  }
  const holders: FxHolder[] = [];
  if (!cross.ship) {
    if (shipView.object.visible) holders.push(shipFx(ship, shipView.object, 1));
    for (const [id, fv] of fleetViews) {
      const fs = fleet.byId(id);
      if (fs && fv.view.object.visible) holders.push(shipFx(fs.ship, fv.view.object, 2 + id.length));
    }
    for (const { h, view } of hulks) {
      if (!view.object.visible || !h.body.parent) continue;
      const r = vec3(), v = vec3();
      hulkState(h, t, r, v);
      const hm = hulkMarks(h);
      holders.push({ root: view.object, marks: h.marks, parts: h.parts, layout: h.layout, hull: hm.hull, crew: 0, propKg: 0, mass: HULK_MASS, parent: h.body.parent, r, v, seed: 3 });
    }
    for (const { s, model } of npcFxSeen) {
      const l = loose.get(s);
      if (!l || !model.visible) continue;
      const cls = NPC_CLASSES[s.cls];
      holders.push({
        root: model, marks: l.marks, parts: l.parts, layout: l.layout, hull: hullFor(s.cls), crew: cls?.crew ?? 10,
        propKg: (cls?.dryTonnes ?? 500) * 1000 * 0.5, mass: (cls?.dryTonnes ?? 500) * 1000 * 1.5, parent: null, seed: 5,
      });
    }
  }
  npcFxSeen.length = 0;
  const jets: JetDraw[] = [];
  for (const h of holders) {
    h.root.updateWorldMatrix(true, false);
    h.root.matrixWorld.decompose(_fxP, _fxQ, _fxS);
    const q: [number, number, number, number] = [_fxQ.x, _fxQ.y, _fxQ.z, _fxQ.w];
    const abs = vec3(cam.x + _fxP.x, cam.y + _fxP.y, cam.z + _fxP.z);
    // New and grown marks: what they throw, from her place now on her coasting path.
    const ev = h.marks.length ? markWatch.look(h.marks, t) : [];
    if (ev.length) {
      const rad = damageStats(h.root).radiators;
      const fs: FxShip = { q, rad, mass: h.mass };
      let pieces: Piece[] = [];
      for (const e of ev) {
        const m = e.mark;
        const seed = Math.floor(markRoll(Math.floor(m.t * 1000), Math.floor(m.at.x * 100), Math.floor(m.at.y * 100) + 7 * (m.hits ?? 1), h.seed) * 2 ** 31);
        pieces = pieces.concat(piecesFor(e, fs, markWatch, seed));
      }
      if (h.ground) pieces = groundPieces(pieces, h.ground.up, h.ground.g);
      if (pieces.length) damageFx.spawn(fxAnchor(h, cam), pieces);
    }
    // Venting: the tanks' leak and the crew deck's air, lit only by the Sun.
    if (FX_ON.vent && (h.marks.length || h.parts.tanks < 0.5)) {
      const js = ventJets({ marks: h.marks, parts: h.parts, layout: h.layout, hull: h.hull, crew: h.crew, propellantKg: h.propKg, t, seed: h.seed });
      if (js.length) {
        const sun = sunAt(abs);
        for (const j of js) {
          _fxS.set(j.at.x, j.at.y, j.at.z).applyQuaternion(_fxQ);
          const n = new THREE.Vector3(j.n.x, j.n.y, j.n.z).applyQuaternion(_fxQ);
          jets.push({ kind: j.kind, at: vec3(_fxP.x + _fxS.x, _fxP.y + _fxS.y, _fxP.z + _fxS.z), n: vec3(n.x, n.y, n.z), mdot: j.mdot, sun, seed: Math.floor(j.at.x * 13 + j.at.y * 7) });
        }
      }
    }
  }
  // Station scrapes: mended after ten days; drawn where the station is.
  for (let i = stationMarks.length - 1; i >= 0; i--) if (t - stationMarks[i].t > STATION_MEND || t < stationMarks[i].t - 1) stationMarks.splice(i, 1);
  const marks: StationMarkDraw[] = [];
  for (const m of stationMarks) {
    const p = m.station.pos, x = p.x + m.rel.x - cam.x, y = p.y + m.rel.y - cam.y, z = p.z + m.rel.z - cam.z;
    if (Math.hypot(x, y, z) > 30e3) continue;
    const age = t - m.t;
    marks.push({ at: vec3(x, y, z), n: m.n, slide: m.slide, kind: m.kind, len: m.len, wid: m.wid, fade: Math.max(0, Math.min(1, (STATION_MEND - age) / 86400)), seed: m.seed });
  }
  const pxAngle = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, innerHeight);
  damageFx.update(t, cam, pxAngle, cross.ship ? 1 : sunAt(cam), jets, marks);
}

/** A real jolt (a collision): her change of velocity, the closing speed and the blow's energy. Shakes the eye if felt. */
function joltFrom(dv: number, closing: number, energy: number): void {
  const a = joltOf(dv, closing, energy);
  if (a > 0) lastJolt = { t: state.t, a, seed: (state.t * 7.13) % 97, dur: crushTime(energy, closing) };
}

/** The eye shakes from a jolt only in port view, hand control, or the orbit camera close on her (docs Q10). */
function shakeWanted(): boolean {
  return FX_ON.shake && !!lastJolt && (flight.portView || flight.on || (state.focus === shipTarget && state.dist < 200));
}

/** A station struck: her jolt, and a cosmetic scrape or dent on its hub (not on a turning ring). */
function stationStruck(st: Body, hit: NonNullable<ReturnType<typeof collide>>): void {
  joltFrom(hit.dv ?? 0, hit.speed, hit.energy ?? 0);
  if (hit.speed < SCRAPE || hit.turns || !hit.point || !hit.normal) return;
  const sl = hit.slideV ?? vec3();
  const slide = Math.hypot(sl.x, sl.y, sl.z);
  const dent = hit.speed > 2;
  const len = dent ? Math.max(1, Math.min(5, 1 + hit.speed * 0.6)) : Math.max(1.2, Math.min(14, 1.2 + slide * 2.5));
  const wid = dent ? len : Math.max(0.6, Math.min(4, 0.5 + hit.speed * 0.6));
  stationMarks.push({ station: st, rel: { ...hit.point }, n: { ...hit.normal }, slide: slide > 1e-3 ? { ...sl } : vec3(1, 0, 0), kind: dent ? 'dent' : 'scrape', len, wid, t: state.t, seed: Math.floor(state.t) % 997 });
  while (stationMarks.length > damageFx.caps.stationMarks) stationMarks.shift();
}

/** Each game hour her venting pushes her (docs Q6): a small kick, closed form over the hours crossed, so rails stay Kepler. */
function ventTick(): void {
  const hr = Math.floor(state.t / 3600);
  if (ventHour === null || hr < ventHour) { ventHour = hr; return; }
  if (hr === ventHour) return;
  const t0 = ventHour * 3600, t1 = hr * 3600;
  ventHour = hr;
  if (!FX_ON.ventThrust || ship.docked || ship.landed || ship.crashed || ship.habLanded) return;
  if (!ship.marks.length && ship.parts.tanks >= 0.5) return;
  const h = ship.marksOn();
  const dv = ventImpulse({ marks: ship.marks, parts: ship.parts, layout: h.layout, hull: h.hull, crew: ship.crew, propellantKg: ship.activeKg, seed: 1 }, t0, t1, ship.dragMass + ship.loadKg);
  if (Math.hypot(dv.x, dv.y, dv.z) < 1e-7) return;
  ship.kick(qrotate(ship.q, dv, vec3()));
}

/** Her sunlit flank, in her axes (unit, across her): where space.damage.show puts its marks and view looks. */
let damageFlank: Vec3 | null = null;
function sunFlank(): Vec3 {
  const p = shipTarget.pos;
  let sun: Vec3 | null = null;
  try { sun = sys.get('sun').pos; } catch { sun = null; }
  const d = sun ? toShipAxes(vec3(sun.x - p.x, sun.y - p.y, sun.z - p.z), ship.q) : vec3(0, 1, 0);
  const f = vec3(0, d.y, d.z), l = Math.hypot(f.y, f.z);
  return l > 1e-6 * Math.hypot(d.x, d.y, d.z) && l > 0 ? vec3(0, f.y / l, f.z / l) : vec3(0, 1, 0);
}
/** Test hook body: marks on her sunlit flank round her middle (space.damage.show; render/damageshow.ts). */
function showDamage(kind: string, count: number): string {
  const h = ship.marksOn(), F = (damageFlank = sunFlank());
  const made = showMarks(h, kind, count, F, state.t, SHIP_CLASSES[fleet.current.cls].length);
  if (typeof made === 'string') return made;
  markWatch.look(ship.marks, state.t); // (shown marks are a still picture: they throw no pieces)
  return `${made.length} marks on her sunlit flank (${h.list.length} in all); space.damage.view() to look`;
}
/** Test hook body: the camera close on her flank (the one show() marked, else the sunlit one), the Sun behind the eye. */
function viewDamage(dist?: number): string {
  setFocus(shipTarget);
  const L = SHIP_CLASSES[fleet.current.cls].length;
  state.dist = dist ?? Math.max(20, Math.min(90, 0.42 * L));
  const F = qrotate(ship.q, damageFlank ?? sunFlank(), vec3()), nose = qrotate(ship.q, vec3(1, 0, 0), vec3());
  const p = shipTarget.pos;
  let s = vec3(0, 0, 0);
  try { const sp = sys.get('sun').pos, l = Math.hypot(sp.x - p.x, sp.y - p.y, sp.z - p.z); s = vec3((sp.x - p.x) / l, (sp.y - p.y) / l, (sp.z - p.z) / l); } catch { /* no Sun here */ }
  const d0 = vec3(F.x + 0.45 * s.x + 0.2 * nose.x, F.y + 0.45 * s.y + 0.2 * nose.y, F.z + 0.45 * s.z + 0.2 * nose.z), l = Math.hypot(d0.x, d0.y, d0.z);
  const d = vec3(d0.x / l, d0.y / l, d0.z / l);
  const a = viewAxes;
  const [x, y, z] = a ? [dot3(d, a.e), dot3(d, a.n), dot3(d, a.u)] : [d.x, d.y, d.z];
  state.yaw = Math.atan2(y, x);
  state.pitch = Math.asin(Math.max(-1, Math.min(1, z)));
  return `looking at her flank from ${state.dist.toFixed(0)} m`;
}
/** Test hook body: pieces thrown from her sunlit flank's middle, as from a blow there now. */
function fxBurst(make: (b: { at: Vec3; n: Vec3; t: number; energy: number; seed: number; closing?: number }) => Piece[]): string {
  if (cross.ship) return 'Not between stars';
  const h = ship.marksOn(), F = (damageFlank ??= sunFlank());
  const p = flankPoint(h.hull, 0, F, 0);
  const at = qrotate(ship.q, p.at, vec3()), n = qrotate(ship.q, p.n, vec3());
  const holder = shipFx(ship, shipView.object, 1);
  let pieces = make({ at, n, t: state.t, energy: 1e8, seed: Math.floor(state.t * 1000) % 1e9 });
  if (holder.ground) pieces = groundPieces(pieces, holder.ground.up, holder.ground.g);
  damageFx.spawn(fxAnchor(holder, camPos), pieces);
  return `${pieces.length} ${pieces[0]?.kind ?? 'piece'}s off her sunlit flank; space.damage.view() to look`;
}
/** Test hook body (space.damage.crunch). */
function crunchTest(speed: number, into: 'hull' | 'station' | 'hulk'): string {
  const v = Math.max(0, speed);
  if (into === 'hull') {
    if (ship.crashed) return 'She is wrecked';
    const h = ship.marksOn(), F = (damageFlank ??= sunFlank());
    const span = h.hull.map((x) => x.at.x);
    const x = Math.min(...span) + 0.75 * (Math.max(...span) - Math.min(...span));
    const p = flankPoint(h.hull, x, F, 0);
    const energy = 0.5 * (ship.dragMass + ship.loadKg) * v * v;
    joltFrom(1.3 * v, v, energy);
    if (v < SCRAPE) return `A scrape at ${v} m/s: nothing done, no jolt`;
    const centre = h.hull.reduce((b, s) => (Math.abs(s.at.x - x) < Math.abs(b.at.x - x) ? s : b), h.hull[0]).at;
    ship.hitAt(centre, damageFromEnergy(0.5 * v * v, 1), { n: p.n, energy, shipAxes: true });
    if (ship.hull <= 1e-12 && !ship.crashed) ship.wreck('a crunch (test)');
    return `Crunch at ${v} m/s: ${(energy / 1e6).toFixed(1)} MJ, dent ${(energy / 20e6).toFixed(2)} m; hull ${(ship.hull * 100).toFixed(0)}%; space.damage.view() to look`;
  }
  if (ship.docked || ship.landed || ship.crashed) return 'Undock (or lift off) first';
  const t = state.t, R = SHIP_CLASSES[fleet.current.cls].length / 2;
  if (into === 'station') {
    let best: Body | null = null, bd = Infinity;
    for (const st of stations) {
      if (st.parent !== ship.parent) continue;
      const d = Math.hypot(st.pos.x - shipTarget.pos.x, st.pos.y - shipTarget.pos.y, st.pos.z - shipTarget.pos.z);
      if (d < bd) { bd = d; best = st; }
    }
    if (!best || bd > 50e3) return 'Go within 50 km of a station first';
    const sr = vec3(), sv = vec3();
    stateAt(best.def.elements!, best.orbitMu, t, sr, sv);
    const rel = vec3(ship.r.x - sr.x, ship.r.y - sr.y, ship.r.z - sr.z), L = Math.hypot(rel.x, rel.y, rel.z) || 1;
    const d = vec3(-rel.x / L, -rel.y / L, -rel.z / L);
    // Along the line to its middle until the structure is near: her place, R + 25 m off it.
    let at: Vec3 | null = null;
    for (let s = 0; s < L; s += 2) {
      const p = vec3(rel.x + d.x * s, rel.y + d.y * s, rel.z + d.z * s);
      if (stationClearance(best, p.x, p.y, p.z, t) < R + 25) { at = p; break; }
    }
    if (!at) return `No structure found toward ${best.def.name}'s middle`;
    auto.target = null;
    stopDocking();
    ship.setFree(true);
    ship.r.x = sr.x + at.x; ship.r.y = sr.y + at.y; ship.r.z = sr.z + at.z;
    ship.v.x = sv.x + d.x * v; ship.v.y = sv.y + d.y * v; ship.v.z = sv.z + d.z * v;
    if (!flight.on) setFlight(true);
    return `Set at ${best.def.name}'s structure, closing at ${v} m/s: contact in about ${(25 / Math.max(0.01, v)).toFixed(0)} s`;
  }
  const hk = hulks.find((x) => x.h.body.parent === ship.parent);
  if (!hk) return 'No hulk here: space.combat.hulk(5) first';
  const hr = vec3(), hv = vec3();
  hulkState(hk.h, t, hr, hv);
  const rel = vec3(ship.r.x - hr.x, ship.r.y - hr.y, ship.r.z - hr.z), L = Math.hypot(rel.x, rel.y, rel.z) || 1;
  const d = vec3(-rel.x / L, -rel.y / L, -rel.z / L), off = R + hk.h.length / 2 + 25;
  auto.target = null;
  ship.setFree(true);
  ship.r.x = hr.x - d.x * off; ship.r.y = hr.y - d.y * off; ship.r.z = hr.z - d.z * off;
  ship.v.x = hv.x + d.x * v; ship.v.y = hv.y + d.y * v; ship.v.z = hv.z + d.z * v;
  if (!flight.on) setFlight(true);
  return `Set ${off.toFixed(0)} m off ${hk.h.name}, closing at ${v} m/s`;
}
/** window.space.damage: her parts and heat, for the console and test scripts. */
const damageApi = {
  /** Every part's condition and effect, the hull figure, crew, and the heat store. */
  state: () => {
    const inp = ship.heatNow(), C = inp.capacity;
    return {
      hull: +ship.hull.toFixed(4),
      parts: Object.fromEntries(partLines(ship.parts).map((l) => [l.id, { condition: +l.condition.toFixed(4), effect: l.effect, weight: WEIGHTS[l.id] }])),
      crew: ship.crew, casualties: Math.floor(ship.casualties),
      drive: { accelG: +(ship.accel / 9.80665).toFixed(4), ratedG: +(ship.accelRated / 9.80665).toFixed(4), heatThrottle: +ship.heatThrottle.toFixed(4) },
      rcs: { accel: ship.rcsAccel, angular: ship.rcsAngular },
      dock: dockRefusal(ship.parts) ?? 'can dock',
      sensors: { share: +sensorFactor(ship.parts).toFixed(4), rangeAU: +(sensorRange(sensorFactor(ship.parts)) / AU).toFixed(2) },
      heat: {
        storeGJ: +(ship.heat.H / 1e9).toFixed(3), capacityGJ: +(C / 1e9).toFixed(3), fill: C > 0 ? +(ship.heat.H / C).toFixed(4) : 0, extended: ship.heat.extended,
        inMW: { drive: +(inp.drive / 1e6).toFixed(3), sunHotelExtra: +(inp.other / 1e6).toFixed(3) }, rejectMW: +(inp.reject / 1e6).toFixed(3),
        radiators: { areaM2: ship.heatClass.radArea, tempK: ship.heatClass.radTemp, fullMW: +(fullRejection(ship.heatClass) / 1e6).toFixed(2), kWperM2: +(perSquareMetre(ship.heatClass.radTemp) / 1e3).toFixed(1) },
        weaponAllowed: heatAllows('weapon', ship.heat.H, C),
      },
    };
  },
  /** Test hook: one part (drive, radiators, sensors, rcsFore, rcsAft, tanks, hold, crew, port, structure) loses `amount` of its condition. */
  hit: (part: string, amount = 0.5) => {
    if (!isSubId(part)) return `No part ${part} (${SUBSYSTEMS.join(', ')})`;
    const r = ship.hitPart(part, amount);
    if (ship.hull <= 1e-12 && !ship.crashed) ship.wreck('broke up from her damage');
    return `${SUB_NAMES[part]} ${Math.round(ship.parts[part] * 100)}%; hull ${(ship.hull * 100).toFixed(1)}% (lost ${(r.hull * 100).toFixed(1)}%)`;
  },
  /**
   * Her hull's marks (sim/hitmarks.ts, docs/damage-visuals.md D0), or a hulk's or an NPC's ('hulk:1', 'n12'):
   * kind, part, where (her axes, m), size, energy, age, glow now, weathering.
   */
  marks: (id?: string) => {
    const hk = id ? hulks.find((x) => x.h.id === id)?.h : null, npc = id && !hk ? npcOf(id) : null;
    const list = hk ? hk.marks : npc ? loose.get(npc)?.marks ?? [] : ship.marks;
    const f = (x: number, d = 2) => +x.toFixed(d);
    return list.map((m) => ({
      kind: m.kind, part: m.part, at: [f(m.at.x), f(m.at.y), f(m.at.z)], n: [f(m.n.x, 3), f(m.n.y, 3), f(m.n.z, 3)], size: f(m.size), energyMJ: f(m.energy / 1e6, 3),
      harm: f(m.harm, 5), age: fmtDuration(Math.max(0, state.t - m.t)), glowK: Math.round(glowAt(m, state.t)), ...(m.kind === 'patch' ? { weathered: f(weathered(m, state.t), 3), was: m.was } : {}),
      ...(m.to ? { to: [f(m.to.x), f(m.to.y), f(m.to.z)] } : {}), ...(m.depth !== undefined ? { depth: f(m.depth, 3) } : {}), ...(m.cell !== undefined ? { cell: m.cell } : {}),
      ...(m.face ? { face: m.face } : {}), ...((m.hits ?? 1) > 1 ? { hits: m.hits } : {}),
    }));
  },
  /** Test hook: a mark of `kind` on `part` (seeded place), no damage done. */
  mark: (kind: string, part = 'structure') => {
    if (!(MARK_KINDS as readonly string[]).includes(kind)) return `No kind ${kind} (${MARK_KINDS.join(', ')})`;
    if (!isSubId(part)) return `No part ${part} (${SUBSYSTEMS.join(', ')})`;
    const m = testMark(ship.marksOn(), kind as MarkKind, part, state.t);
    return `${m.kind} on ${m.part} at ${m.at.x.toFixed(1)}, ${m.at.y.toFixed(1)}, ${m.at.z.toFixed(1)}; ${ship.marks.length} marks`;
  },
  /** Test hook: clear her marks. */
  clearMarks: () => { ship.marks.length = 0; return 'marks cleared'; },
  /**
   * Test hook (D1): marks on her sunlit flank: a representative set ('all'), or `n` of one kind
   * (scorch, dent, hole, cut, pits, heat, gone, patch). No damage is done. Then space.damage.view().
   */
  show: (kind = 'all', n = 4) => showDamage(kind, Math.max(1, Math.min(16, Math.floor(n)))),
  /** Test hook (D1): the camera close on her marked (or sunlit) flank, `dist` m off (default about 0.4 of her length). */
  view: (dist?: number) => viewDamage(dist),
  /** The damage look's tunables (render/damagelook.ts DAMAGE_LOOK), live: tune({ glowGain: 2, soot: [0.05, 0.04, 0.03] }). */
  tune: (set: Parameters<typeof tuneDamage>[0] = {}) => tuneDamage(set),
  /** Damage drawing: atlas rows in use, her row, her radiator panels' span (for the cells shown missing). */
  look: () => ({ ...damageStats(shipView.object), defaults: Object.keys(DAMAGE_LOOK).length }),
  // ---- D2 and D3 (docs/damage-visuals.md; sim/debris.ts, render/damagefx.ts, render/shake.ts) ----
  /**
   * Each effect on or off, live: fx({ sparks: false }). panels (cells cut out, and thrown), shards, sparks, flakes,
   * vent (jets drawn), ventThrust (their push, each game hour), stationMarks, crumple (the vertex push), shake.
   */
  fx: (set: Partial<typeof FX_ON> = {}) => {
    for (const [k, v] of Object.entries(set)) if (k in FX_ON && typeof v === 'boolean') (FX_ON as Record<string, boolean>)[k] = v;
    tuneDamage({ panelsCut: FX_ON.panels ? 1 : 0, crumpleGain: FX_ON.crumple ? (DAMAGE_LOOK.crumpleGain || 1) : 0 });
    if (!FX_ON.shards || !FX_ON.sparks || !FX_ON.flakes || !FX_ON.panels) damageFx.clear();
    return { ...FX_ON };
  },
  /** The pieces', jets' and shake's tunables (sim/debris.ts DEBRIS, render/damagefx.ts FX_LOOK, render/shake.ts SHAKE), live. */
  fxTune: (set: Record<string, unknown> = {}) => {
    for (const tab of [DEBRIS, FX_LOOK, SHAKE] as Record<string, unknown>[]) {
      for (const [k, v] of Object.entries(set)) {
        if (!(k in tab)) continue;
        if (typeof tab[k] === 'number' && typeof v === 'number' && Number.isFinite(v)) tab[k] = v;
        else if (Array.isArray(tab[k]) && Array.isArray(v)) tab[k] = [...v];
        else if (tab[k] && typeof tab[k] === 'object' && v && typeof v === 'object') Object.assign(tab[k] as object, v);
      }
    }
    return { debris: { ...DEBRIS }, look: { ...FX_LOOK }, shake: { ...SHAKE } };
  },
  /** What is drawn now: pieces by kind, jets, station marks, the last jolt and whether the eye shakes, the frame's CPU ms. */
  fxState: () => {
    const h = ship.marksOn(), br = crewBreaches(ship.marks);
    return {
      ...damageFx.counts(),
      jolt: lastJolt ? { g: +(lastJolt.a / 9.80665).toFixed(3), ago: +(state.t - lastJolt.t).toFixed(2), shaking: shakeWanted() && state.t - lastJolt.t < (lastJolt.dur ?? 0) + 8 * SHAKE.decay } : null,
      deckPressure: br.length ? +deckPressure(br, deckAir(ship.crew), state.t).toFixed(4) : 1,
      jets: ventJets({ marks: ship.marks, parts: ship.parts, layout: h.layout, hull: h.hull, crew: ship.crew, propellantKg: ship.activeKg, t: state.t, seed: 1 })
        .map((j) => ({ kind: j.kind, kgPerS: +j.mdot.toFixed(4), thrustN: +j.thrust.toFixed(2), at: [+j.at.x.toFixed(1), +j.at.y.toFixed(1), +j.at.z.toFixed(1)] })),
      stationMarks: stationMarks.map((m) => ({ station: m.station.def.name, kind: m.kind, len: +m.len.toFixed(1), age: fmtDuration(Math.max(0, state.t - m.t)) })),
    };
  },
  /**
   * Test hook (D2): a breach on her sunlit flank that vents. 'tanks': her tanks to `condition` (default 0.1,
   * leaking) and a slug hole there; 'crew': a hole `cm` across (default 10) in her crew deck. Damage is done.
   * Then space.damage.view() and space.damage.fxState().jets.
   */
  vent: (part = 'tanks', amount?: number) => {
    if (part !== 'tanks' && part !== 'crew') return 'vent("tanks", condition) or vent("crew", cm)';
    const h = ship.marksOn(), F = (damageFlank ??= sunFlank());
    const x = h.layout[part].x;
    const p = flankPoint(h.hull, x, F, 0.1);
    if (part === 'tanks') {
      const c = Math.max(0, Math.min(0.49, amount ?? 0.1));
      ship.parts.tanks = Math.min(ship.parts.tanks, c);
      ship.hull = hullOf(ship.parts);
    }
    const size = part === 'crew' ? Math.max(0.02, (amount ?? 10) / 100) : 0.35;
    addMark(h.list, { kind: 'hole', part, at: p.at, n: p.n, size, t: state.t, energy: 1.25e8, harm: 0.01, hits: 1, glow: GLOW.hole, cool: coolRate(10) });
    const js = ventJets({ marks: ship.marks, parts: ship.parts, layout: h.layout, hull: h.hull, crew: ship.crew, propellantKg: ship.activeKg, t: state.t, seed: 1 });
    return `${part} breached on her sunlit flank: ${js.map((j) => `${j.kind} ${j.mdot.toFixed(2)} kg/s (${j.thrust.toFixed(0)} N)`).join(', ') || 'nothing to vent'}; space.damage.view() to look`;
  },
  /** Test hook (D2): sparks on her sunlit flank: 'grind' (a collision's), 'slug' (a hit's molten spray), 'laser', 'coolant'; `n` of them. */
  sparks: (kind = 'slug', n?: number) => fxBurst((b) => sparkPieces(kind as SparkKind, b, n)),
  /** Test hook (D2): `n` shards off her sunlit flank, as a collision at `closing` m/s throws them (or a slug's petals: slug = true). */
  shards: (n = 12, closing = 3, slug = false) => fxBurst((b) => shardPieces({ ...b, closing }, { count: n, slug })),
  /** Test hook (D3): a puff of `n` paint flakes off her sunlit flank. */
  flakes: (n = 20) => fxBurst((b) => flakePieces(b, n)),
  /**
   * Test hook (D2): `n` radiator panels cut away from her sunlit side one at a time, `every` s of game time
   * apart (no damage done; marks as a laser walking along the wing leaves). Each drops off as it goes.
   */
  panels: (n = 4, every = 1.5) => {
    const used = new Set(ship.marks.filter((m) => m.kind === 'gone' && m.part === 'radiators').map((m) => m.cell));
    let c = 3;
    for (let k = 0; k < Math.max(1, Math.min(16, n)); k++) {
      while (used.has(c)) c++;
      used.add(c);
      panelQueue.push({ t: state.t + k * every, cell: c });
    }
    panelQueue.sort((a, b) => a.t - b.t);
    return `${n} panels to go, ${every} s apart, from cell 3 on her sunlit side; space.damage.view() to watch`;
  },
  /**
   * Test hook (D3): a crunch at `speed` m/s. 'hull' (default): a blow on her bow quarter as a station would give it
   * (damage, dent, shards, sparks, flakes, the jolt) wherever she is. 'station': she is set moving at the nearest
   * station's hub at that speed (within 50 km, undocked): the real collision does the rest. 'hulk': at the nearest hulk.
   */
  crunch: (speed = 3, into: 'hull' | 'station' | 'hulk' = 'hull') => crunchTest(speed, into),
  /** Test hook (D3): the eye's shake for a jolt of `g` (only for checking the shake itself: real shakes come from collisions). */
  jolt: (g = 1) => { lastJolt = { t: state.t, a: g * 9.80665, seed: 11 }; return shakeWanted() ? `shaking for a ${g} g jolt` : 'jolt set; the eye shakes only in port view, hand control (r), or within 200 m of her'; },
  /** Repair a part (or everything) at the yard she is docked at, paying for it. */
  repair: (part?: string) => {
    const st = ship.docked?.station;
    if (!st) return 'Dock at a station with a yard first';
    if (part === undefined) return tradeUi.repairAll();
    if (!isSubId(part)) return `No part ${part} (${SUBSYSTEMS.join(', ')})`;
    const before = { ...ship.parts };
    const q = buyPartRepair(econ, st.def.id, state.t, ship.parts, part);
    ship.repairMarks(before);
    return q.ok ? (q.cost > 0 ? `${SUB_NAMES[part]} repaired for ${fmtCr(q.cost)}; hull ${(ship.hull * 100).toFixed(1)}%` : `${SUB_NAMES[part]} is sound`) : q.reason ?? 'Not possible';
  },
  /** What repairing a part would cost here. */
  quote: (part: string) => {
    const st = ship.docked?.station;
    if (!st || !isSubId(part)) return 'Dock at a yard, and name a part';
    const q = partRepairQuote(econ, st.def.id, state.t, ship.parts, part);
    return q.ok ? `${SUB_NAMES[part]} ${Math.round(q.from * 100)}% → 100%: ${fmtCr(q.cost)}` : q.reason ?? 'Not possible';
  },
  /** Radiators out (true) or folded (false); no argument: as they are. */
  radiators: (out?: boolean) => {
    if (out !== undefined) ship.heat.extended = out;
    return ship.heat.extended ? 'Radiators out' : 'Radiators folded';
  },
  /** Extra heat coming in, MW, on top of any weapons' (a test load). */
  load: (mw = 0) => ((heatHook = ship.heatExtra = Math.max(0, mw) * 1e6), `Extra heat ${mw} MW`),
};
// Other ships: the seed and how far their events have run (sim/traffic.ts), and the ships off their timetables (sim/npcloose.ts:
// fired on, fled or adrift, with their damage). Loose ships load first, so the queue starts again without their events.
registerSaveSection('npcs', {
  save: () => ({ ...traffic.snapshot(), loose: loose.snapshot() }),
  load: (d) => { loose.load((d as { loose?: unknown } | null)?.loose); traffic.load(d, state.t); },
  reset: () => { loose.clear(); traffic.restart(state.t); },
});
// ---------- weapons ----------
// docs/privateer.md stage P2: lasers, the coilgun, drones and point defence (sim/combat.ts) against a derelict hulk
// (sim/hulk.ts, `space.combat.hulk(km)`) or the ships the near field flies (sim/nearfield.ts). A ship fired on flees off
// her timetable for good (sim/npcloose.ts); with her drive or radiators gone she drifts, disabled. The fight runs on
// fixed ticks of its own; while weapons are engaged warp is held at x1. Key 9: the panel (ui/combat.ts). No NPC fires
// back yet (P5), and there is no law yet (P4: see combatIncident).
let fight: Fight | null = null;
let fightKey = '';
/** Slugs and drones used since the last restock; a yard that fits arms restocks them (SLUG_PRICE and DRONE.price each). */
const combatAmmo = { slugsUsed: 0, dronesUsed: 0 };
const SLUG_PRICE = 40;
registerSaveSection('combat', {
  save: () => ({ ...combatAmmo }),
  load: (d) => {
    const x = d as Partial<typeof combatAmmo> | null;
    combatAmmo.slugsUsed = Math.max(0, Number(x?.slugsUsed) || 0);
    combatAmmo.dronesUsed = Math.max(0, Number(x?.dronesUsed) || 0);
    fight = null;
  },
  reset: () => { combatAmmo.slugsUsed = combatAmmo.dronesUsed = 0; fight = null; },
});
/** Weapon heat since her heat store was last brought up to date, J; and the console's extra heat (damageApi.load), W. */
let weaponHeat = 0;
let heatHook = 0;
let combatNote = '';
const combatView = createCombatView(scene);
/** The hulks placed (not saved: practice targets), each drawn as a View like one of your ships. */
const hulks: { h: Hulk; view: View }[] = [];
let hulkN = 0;
/** TODO P4 (law, sim/law.ts): every shot at another ship is an incident: who fired on whom, where, when, and when each port could know. */
interface Incident { t: number; by: string; at: string; name: string; pos: Vec3; seen: { port: string; t: number }[]; kind?: IncidentKind; struck?: boolean }
/** Stage P3: what happened: fired on (first shot), fired on after she struck (a deliberate new order), taken, boarders repelled, she scuttled. */
type IncidentKind = 'fired-on' | 'fired-on-struck' | 'capture' | 'repelled' | 'scuttled';
const incidents: Incident[] = [];

const weaponHeatPort: HeatPort = {
  allows: () => heatAllows('weapon', ship.heat.H + weaponHeat, ship.heatClass.structure + ship.heatSink),
  add: (J) => { weaponHeat += J; },
};
/** A place relative to `frame` at t, as relative to the flown ship's parent. */
function inParent(frame: Body, r: Vec3, v: Vec3, t: number, P: Body = ship.parent): void {
  if (frame === P) return;
  let root = P;
  while (root.parent) root = root.parent;
  const a = vec3(), av = vec3(), b = vec3(), bv = vec3();
  if (frame !== root) stateIn(frame, root, t, a, av);
  if (P !== root) stateIn(P, root, t, b, bv);
  r.x += a.x - b.x; r.y += a.y - b.y; r.z += a.z - b.z;
  v.x += av.x - bv.x; v.y += av.y - bv.y; v.z += av.z - bv.z;
}
/** The fight's frame is the flown ship's parent: her place at t, carried on from her last step. */
const shooterState: StateFn = (t, p, v) => {
  const dt = t - ship.t;
  p.x = ship.r.x + ship.v.x * dt; p.y = ship.r.y + ship.v.y * dt; p.z = ship.r.z + ship.v.z * dt;
  v.x = ship.v.x; v.y = ship.v.y; v.z = ship.v.z;
};
const fightGravity = (p: Vec3, out: Vec3) => {
  const d = Math.hypot(p.x, p.y, p.z), k = d > 0 ? -ship.parent.def.mu / (d * d * d) : 0;
  out.x = k * p.x; out.y = k * p.y; out.z = k * p.z;
  return out;
};
const armedNow = () => Object.values(armsOf(econ.account)).some((id) => ['laser', 'coilgun', 'drone', 'pd'].includes(id));
/** The fight, made afresh when her arms or her parent body change (a new grid from now). */
function ensureFight(): Fight {
  const arms = armsOf(econ.account);
  const key = `${fleet.current.id}|${ship.parent.def.id}|${JSON.stringify(arms)}`;
  if (fight && key === fightKey) return fight;
  const old = fight;
  fightKey = key;
  const nC = Object.values(arms).filter((x) => x === 'coilgun').length, nD = Object.values(arms).filter((x) => x === 'drone').length;
  fight = new Fight({
    t: state.t, seed: (Math.floor(state.t) ^ 0x5eed) >>> 0, shooter: { state: shooterState, heat: weaponHeatPort, arms, parts: ship.parts, layout: ship.partLayout, size: presentedSize(SHIP_CLASSES[fleet.current.cls].length), marks: () => ship.marksOn(), length: SHIP_CLASSES[fleet.current.cls].length },
    gravity: fightGravity, slugs: nC ? Math.max(0, SLUG.magazine - combatAmmo.slugsUsed) : 0, drones: Math.max(0, nD - combatAmmo.dronesUsed),
  });
  if (old) { fight.aim = old.aim; fight.autoMin = old.autoMin; }
  return fight;
}
/** The ship behind a combat id ('n12'), if an NPC. */
const npcOf = (id: string): NpcShip | null => (id.startsWith(HULK_PREFIX) ? null : traffic.byId(id) ?? null);
/** Her combat target: a hulk, or an NPC (before she is struck, her parts are sound and she has not seen it coming). */
function combatTarget(id: string): CombatTarget | null {
  const f = ensureFight();
  const had = f.targets.get(id);
  if (had) return had;
  const hk = hulks.find((x) => x.h.id === id)?.h;
  if (hk) {
    const tg: CombatTarget = {
      id, name: hk.name, parts: hk.parts, layout: hk.layout, length: hk.length, size: presentedSize(hk.length), pd: 0, jink: () => 0,
      state: (t, p, v) => { hulkState(hk, t, p, v); inParent(hk.body.parent!, p, v, t); },
      onHit: () => undefined,
      marks: () => hulkMarks(hk),
    };
    f.add(tg);
    return tg;
  }
  const s = npcOf(id);
  if (!s) return null;
  const c = NPC_CLASSES[s.cls];
  const tg: CombatTarget = {
    id, name: npcLabel(s), parts: loose.get(s)?.parts ?? soundParts(), layout: loose.get(s)?.layout ?? npcLayout(s), length: c.length, size: presentedSize(c.length), pd: 0,
    // A fleeing ship jinks at a third of what her drive gives; adrift or unaware, not at all.
    jink: (t) => { const l = loose.get(s); return l && l.burning(t) ? (l.rec.accel * l.shareAt(t)) / 3 : 0; },
    state: (t, p, v) => {
      const l = loose.get(s);
      if (l && t >= l.rec.t0) { l.stateAt(t, p, v); inParent(l.frame, p, v, t); return; }
      // Not yet struck: where the near field has her, carried on from its last frame.
      const n = nearField.ships().find((x) => x.id === s.id);
      const P = ship.parent;
      if (n) {
        const dt = t - nearField.t;
        p.x = n.pos.x - P.pos.x + (n.vel.x - P.vel.x) * dt; p.y = n.pos.y - P.pos.y + (n.vel.y - P.vel.y) * dt; p.z = n.pos.z - P.pos.z + (n.vel.z - P.vel.z) * dt;
        v.x = n.vel.x - P.vel.x; v.y = n.vel.y - P.vel.y; v.z = n.vel.z - P.vel.z;
        return;
      }
      const w = traffic.where(s, t);
      p.x = w.r.x; p.y = w.r.y; p.z = w.r.z;
      v.x = v.y = v.z = 0;
      inParent(w.frame, p, v, t);
    },
    status: (t) => { const l = loose.get(s); return !l ? null : l.struck(t) ? 'struck' : l.rec.disabled ? 'disabled' : null; },
    marks: (t) => loose.get(s)?.marksOn(t) ?? null,
    onFire: (t, from, at) => {
      if (loose.get(s)) {
        // Off her timetable already (she refused a hail, or was rammed): the first shot at her is the incident.
        if (!firedOn.has(s.id)) combatIncident(t, s, at);
        return;
      }
      // She flees: straight away from you, at full acceleration, off her timetable for good.
      const p = vec3(), v = vec3();
      tg.state(t, p, v);
      const l = loose.strike(s, t, ship.parent, p, v, vec3(at.x - from.x, at.y - from.y, at.z - from.z), 'fired on by the player');
      tg.parts = l.parts;
      tg.layout = l.layout;
      combatIncident(t, s, at);
      say(`${npcLabel(s)} is under fire: she runs, burning straight away from you`, 7000);
    },
    onHit: (t) => {
      if (loose.damaged(s, t)) {
        const l = loose.get(s)!;
        f.log(t, `${npcLabel(s)} disabled: drifting`);
        // Helpless: half of them strike by themselves (seeded); the rest strike when hailed (sim/boarding.ts).
        const strikes = !l.struck(t) && strikesWhenDisabled(traffic.seed, s.idx);
        if (strikes) { loose.heaveTo(s, t, ship.parent, vec3(), vec3(), 'disabled'); f.log(t, `${npcLabel(s)} strikes`); }
        say(`${npcLabel(s)} is disabled: her ${l.parts.radiators < 0.1 ? 'radiators are' : 'drive is'} gone, and she drifts. ${strikes || l.struck(t) ? 'She has struck: clamp on and board her (9)' : 'Hail her: she cannot run, she will strike'}`, 9000);
      }
    },
  };
  f.add(tg);
  return tg;
}
/**
 * The incident, for stage P4 (law): who fired on whom, where, when, and when each port could have seen it (light-time).
 * TODO P4: hand this to sim/law.ts (warrants, reputation, the bond) instead of only keeping it.
 */
function combatIncident(t: number, s: NpcShip, at: Vec3, kind: IncidentKind = 'fired-on', struck = loose.get(s)?.struck(t) ?? false): void {
  firedOn.add(s.id);
  const P = ship.parent;
  const pos = vec3(P.pos.x + at.x, P.pos.y + at.y, P.pos.z + at.z);
  const seen = traffic.ports.filter((p) => p.kind === 'station').map((p) => ({ port: p.name, t: t + Math.hypot(p.body.pos.x - pos.x, p.body.pos.y - pos.y, p.body.pos.z - pos.z) / C_LIGHT }))
    .sort((a, b) => a.t - b.t).slice(0, 5);
  incidents.push({ t, by: fleet.current.name, at: s.id, name: npcLabel(s), pos, seen, kind, struck });
}
/** What can be fired on from here: the hulks round her body and the ships near her (promoted, or off their timetables nearby). */
function combatTargets(): { id: string; name: string; range: number; closing: number; what: string }[] {
  const out: { id: string; name: string; range: number; closing: number; what: string }[] = [];
  const me = shipTarget.pos, P = ship.parent;
  const mv = vec3(P.vel.x + ship.v.x, P.vel.y + ship.v.y, P.vel.z + ship.v.z);
  const add = (id: string, name: string, pos: Vec3, vel: Vec3, what: string) => {
    const dx = pos.x - me.x, dy = pos.y - me.y, dz = pos.z - me.z, R = Math.hypot(dx, dy, dz);
    if (!(R <= LASER.range)) return;
    out.push({ id, name, range: R, closing: R > 0 ? -((vel.x - mv.x) * dx + (vel.y - mv.y) * dy + (vel.z - mv.z) * dz) / R : 0, what });
  };
  for (const { h } of hulks) if (h.body.parent === P) add(h.id, h.name, h.body.pos, h.body.vel, 'derelict hulk');
  if (inSol()) {
    const seen = new Set<string>();
    for (const n of nearField.ships()) {
      seen.add(n.id);
      const l = loose.get(n.ship);
      add(n.id, npcLabel(n.ship), n.pos, n.vel, l ? (l.rec.disabled ? 'disabled, adrift' : n.phase) : `${LINE_NAMES[n.ship.line]}, ${n.phase}`);
    }
    for (const l of loose.map.values()) {
      if (seen.has(l.ship.id)) continue;
      const { r, v } = l.stateAt(state.t);
      inParent(l.frame, r, v, state.t);
      add(l.ship.id, npcLabel(l.ship), vec3(P.pos.x + r.x, P.pos.y + r.y, P.pos.z + r.z), vec3(P.vel.x + v.x, P.vel.y + v.y, P.vel.z + v.z), l.rec.disabled ? 'disabled, adrift' : 'fled');
    }
  }
  return out.sort((a, b) => a.range - b.range);
}
/** Choose a target (by id), adding her to the fight. */
function selectTarget(id: string | null): string {
  const f = ensureFight();
  if (id === null) { f.target = null; return 'No target'; }
  const tg = combatTarget(id);
  if (!tg) return `No target ${id}`;
  if (f.target !== id) { f.cease(); f.target = id; }
  return `Target: ${tg.name}`;
}
function cycleTarget(dir: 1 | -1): string {
  const list = combatTargets();
  if (!list.length) return 'Nothing within reach';
  const f = ensureFight();
  const i = list.findIndex((x) => x.id === f.target);
  return selectTarget(list[(i + dir + list.length) % list.length].id);
}
/** Firing on a ship that has struck takes a second order within 10 s (it is an incident). */
let struckAsk: { id: string; t: number } | null = null;
function confirmStruck(s: NpcShip): boolean {
  const now = performance.now();
  if (struckAsk && struckAsk.id === s.id && now - struckAsk.t < 10000) { struckAsk = null; return true; }
  struckAsk = { id: s.id, t: now };
  return false;
}
/** Start firing (the lasers and the gun held on); warp drops to x1. */
function fireWeapons(kind?: 'laser' | 'coilgun' | 'drone'): string {
  if (!armedNow()) return 'No weapons fitted';
  if (ship.docked || ship.landed) return 'Not while docked or landed';
  const f = ensureFight();
  if (!f.target) { const m = cycleTarget(1); if (!f.target) return m; }
  state.warp = 0;
  const tg = f.targets.get(f.target!);
  const s = npcOf(f.target!);
  const struck = !!s && !!loose.get(s)?.struck(state.t);
  if (struck && !confirmStruck(s!)) return `${tg?.name} has struck: firing on her is an incident (the law will hear of it, stage P4). Fire again within 10 s to fire anyway`;
  if (struck) { combatIncident(state.t, s!, (() => { const p = vec3(), v = vec3(); tg!.state(state.t, p, v); return p; })(), 'fired-on-struck', true); say(`Firing on ${tg?.name}, who has struck: an incident`, 6000); }
  if (kind === 'drone') return f.launch(f.t);
  const o: { laser?: boolean; coilgun?: boolean } = {};
  if (!kind || kind === 'laser') o.laser = f.count('laser') > 0;
  if (!kind || kind === 'coilgun') o.coilgun = f.count('coilgun') > 0;
  f.order(o, state.t);
  return `Firing at ${tg?.name}: ${SUB_NAMES[f.aim].toLowerCase()}`;
}
/** Each frame, before her own step: restock at a yard; the fight up to now; its heat into her store. */
function combatTick(): void {
  // At a yard that fits arms: the magazine and the racks made up (paid for).
  const st = ship.docked?.station;
  if (st && (combatAmmo.slugsUsed > 0 || combatAmmo.dronesUsed > 0) && armsSoldAt(econ, st.def.id)) {
    const cost = combatAmmo.slugsUsed * SLUG_PRICE + combatAmmo.dronesUsed * DRONE.price;
    if (econ.account.credits >= cost) {
      econ.account.credits -= cost;
      say(`Magazine and drone racks restocked: ${fmtCr(cost)}`, 6000);
      combatAmmo.slugsUsed = combatAmmo.dronesUsed = 0;
      fight = null;
    }
  }
  for (const { h, view } of hulks) {
    placeHulk(h.body, state.t);
    const q = h.q ?? lookAlong(h.body.relVel); // as she was left: nose along her orbit
    view.object.quaternion.set(q[0], q[1], q[2], q[3]);
  }
  ship.heatExtra = heatHook;
  if (!fight) return;
  if (`${fleet.current.id}|${ship.parent.def.id}|${JSON.stringify(armsOf(econ.account))}` !== fightKey || ship.crashed) {
    fight = null; // a new ship, a new body, other arms: the fight is over
    return;
  }
  const f = fight;
  // Out of reach, docked or landed: the guns fall silent.
  if ((f.firing.laser || f.firing.coilgun || f.auto) && (ship.docked || ship.landed || !(f.range() <= LASER.range))) {
    f.cease();
    say('Target out of reach: cease fire', 5000);
  }
  if (f.engaged) f.advance(state.t);
  else f.k = Math.max(f.k, Math.floor((state.t - f.t0) / TICK)); // idle: nothing to work out
  // The automatic cease-fire's news (sim/combat.ts autoCease and the heat note): each said once.
  while (f.notices.length) { const n = f.notices.shift()!; combatNote = n.text; say(n.text, n.why === 'heat' ? 6000 : 7000); }
  combatAmmo.slugsUsed = (f.count('coilgun') ? SLUG.magazine : 0) - f.slugsLeft;
  combatAmmo.dronesUsed = f.count('drone') - f.dronesLeft;
  // The weapons' heat over this frame goes into her store as a load through her next step (heat.ts, exact at any frame).
  if (weaponHeat > 0) {
    const span = state.t - ship.heat.t;
    if (span > 1e-6) ship.heatExtra = heatHook + weaponHeat / span;
    else ship.heat.H = Math.min(ship.heatClass.structure + ship.heatSink, ship.heat.H + weaponHeat);
    weaponHeat = 0;
  }
}
/** After the render's camera is placed: beams, tracers, drones, flashes. */
function drawCombat(cam: Vec3): void {
  const P = ship.parent.pos, f = fight;
  const draw: CombatDraw = { beams: [], slugs: [], drones: [], flashes: [] };
  if (f && inFight()) {
    const tg = f.target ? f.targets.get(f.target) : null;
    const now = vec3(), nv = vec3();
    if (tg) { tg.state(state.t, now, nv); now.x += P.x; now.y += P.y; now.z += P.z; }
    const last = f.beams[f.beams.length - 1];
    if (last && tg) draw.beams.push({ from: shipTarget.pos, to: now, age: Math.max(0, state.t - last.t - TICK) });
    for (const s of f.slugs) {
      if (s.done || state.t < s.t0) continue;
      const dt = state.t - s.t0;
      draw.slugs.push({ at: vec3(P.x + s.from.x + s.vel.x * dt, P.y + s.from.y + s.vel.y * dt, P.z + s.from.z + s.vel.z * dt), vel: s.vel });
    }
    for (const d of f.drones) {
      if (!d.alive) continue;
      const dt = state.t - f.t;
      draw.drones.push({ at: vec3(P.x + d.pos.x + d.vel.x * dt, P.y + d.pos.y + d.vel.y * dt, P.z + d.pos.z + d.vel.z * dt), vel: d.vel, thrust: d.thrust > 0 && d.dvLeft > 0 });
    }
    for (const fl of f.flashes) {
      const age = state.t - fl.t;
      if (age < 0 || age > 0.6) continue;
      // On the target where she is now (she moves km a second against her parent), or where a drone died.
      const at = fl.what === 'drone-killed' || !tg ? vec3(P.x + fl.at.x, P.y + fl.at.y, P.z + fl.at.z) : now;
      draw.flashes.push({ at, age, size: fl.what === 'laser' ? 0.4 : 1 });
    }
  }
  const pxAngle = (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, innerHeight);
  combatView.update(draw, cam, pxAngle);
}
const inFight = () => !!fight && (fight.engaged || fight.beams.length > 0 || fight.flashes.length > 0 || fight.slugs.length > 0 || fight.drones.length > 0);
/** Place a hulk `km` ahead on her orbit, and take aim at it. */
function placeHulkAhead(km: number): string {
  if (ship.docked || ship.landed || ship.crashed) return 'Undock (or lift off) first: the hulk goes on your own orbit';
  const h = makeHulk(++hulkN, ship.parent, ship.r, ship.v, state.t, Math.max(1, km) * 1e3);
  const target: Target = { name: h.name, kind: 'ship', radius: h.body.def.radius, pos: h.body.pos, body: null };
  const object = buildHulkModel();
  scene.add(object);
  const label = makeLabel(h.name, 'ship');
  label.addEventListener('click', () => setFocus(target));
  const view: View = { target, object, orbit: null, label, spin: null, screen: { x: 0, y: 0, visible: false } };
  views.push(view);
  targets.push(target);
  hulks.push({ h, view });
  placeHulk(h.body, state.t);
  const q = (h.q = lookAlong(h.body.relVel)); // kept: a knock moves her, it does not turn her
  object.quaternion.set(q[0], q[1], q[2], q[3]);
  if (armedNow()) selectTarget(h.id);
  return `${h.name}: a gutted brig ${km} km ahead on your orbit${armedNow() ? '; targeted (9: weapons)' : ''}`;
}
const combatPanel = createCombatPanel({
  view: () => {
    const f = armedNow() ? ensureFight() : null;
    const tl = combatTargets();
    const tg = f?.target ? f.targets.get(f.target) ?? null : null;
    const geo = f?.geometry() ?? null;
    const C = ship.heatClass.structure + ship.heatSink;
    return {
      armed: !!f, targets: tl, target: f?.target ?? null, range: geo?.range ?? 0, closing: geo?.closing ?? 0, aim: f?.aim ?? 'radiators',
      weapons: f ? f.weapons() : [],
      heat: { fill: C > 0 ? (ship.heat.H + weaponHeat) / C : 0, limit: WEAPON_LIMIT, radiators: ship.parts.radiators, folded: !ship.heat.extended },
      seen: tg && geo ? estimateParts(tg.parts, geo.range, ship.parts.sensors) : null,
      firing: !!f && (f.firing.laser || f.firing.coilgun), auto: !!f?.auto, engaged: !!f?.engaged,
      log: f ? f.logLines.slice(-5).map((l) => `${fmtDuration(Math.max(0, state.t - l.t))} ago: ${l.text}`) : [], note: combatNote,
      board: boardView(),
    };
  },
  hail: () => (combatNote = hailShip()),
  clamp: () => (combatNote = clampOn()),
  board: () => (combatNote = boardShip()),
  release: () => (combatNote = release()),
  cycle: (d) => void (combatNote = cycleTarget(d)),
  select: (id) => void (combatNote = selectTarget(id)),
  aim: (p) => { ensureFight().aim = p; },
  fire: () => void (combatNote = fireWeapons()),
  hold: () => { ensureFight().order({ laser: false, coilgun: false }, state.t); combatNote = 'Holding fire (Auto stays as set)'; },
  cease: () => { ensureFight().cease(); combatNote = 'Cease fire'; },
  auto: (on) => { if (!armedNow()) return; const f = ensureFight(); if (on && !f.target) cycleTarget(1); f.order({ auto: on }, state.t); if (on) state.warp = 0; combatNote = on ? `Auto: firing while the odds are ${Math.round(f.autoMin * 100)}% or better` : 'Auto off'; },
  drone: () => (combatNote = fireWeapons('drone')),
  goTo: (id) => (combatNote = traffic.byId(id) ? flyToNpc(id) : 'The autopilot goes only to ships (a practice hulk: fly to her by hand)'),
});
/** window.space.combat: for the console and test scripts. */
const combatApi = {
  /** A derelict hulk `km` ahead on your orbit (default 50). */
  hulk: (km = 50) => placeHulkAhead(km),
  /** What can be fired on: id, name, km, closing m/s, what she is doing. */
  targets: () => combatTargets().map((x) => ({ id: x.id, name: x.name, km: +(x.range / 1e3).toFixed(2), closing: +x.closing.toFixed(1), what: x.what })),
  /** Choose a target by id ('hulk:1', 'n12'), or the nearest. */
  target: (id?: string) => (id === undefined ? cycleTarget(1) : selectTarget(id)),
  /** The part to aim at: drive, radiators, sensors, rcsFore, rcsAft, tanks, hold, crew, port, structure. */
  aim: (part: string) => { if (!isSubId(part)) return `No part ${part} (${SUBSYSTEMS.join(', ')})`; ensureFight().aim = part; return `Aiming at her ${SUB_NAMES[part].toLowerCase()}`; },
  /** Fire: everything (lasers and the gun held on), or 'laser', 'coilgun', or 'drone' (one launched). */
  fire: (weapon?: 'laser' | 'coilgun' | 'drone') => fireWeapons(weapon),
  hold: () => { ensureFight().order({ laser: false, coilgun: false }, state.t); return 'Holding fire'; },
  cease: () => { ensureFight().cease(); return 'Cease fire'; },
  /** Keep firing at the chosen part while the odds are at least `min` (0..1). */
  auto: (on = true, min?: number) => { if (!armedNow()) return 'No weapons fitted'; const f = ensureFight(); if (min !== undefined) f.autoMin = min; if (on && !f.target) cycleTarget(1); f.order({ auto: on }, state.t); if (on) state.warp = 0; return on ? `Auto at ${Math.round(f.autoMin * 100)}%` : 'Auto off'; },
  /** The fight: target, range, weapons, her parts, heat, ammunition, totals. */
  state: () => {
    const f = fight;
    const tg = f?.target ? f.targets.get(f.target) ?? null : null;
    const geo = f?.geometry() ?? null;
    const C = ship.heatClass.structure + ship.heatSink;
    const s = tg ? npcOf(tg.id) : null, l = s ? loose.get(s) : null;
    return {
      armed: armedNow(), engaged: !!f?.engaged, target: tg ? { id: tg.id, name: tg.name, km: geo ? +(geo.range / 1e3).toFixed(3) : null, closing: geo ? +geo.closing.toFixed(2) : null, hull: +hullOf(tg.parts).toFixed(4), parts: Object.fromEntries(SUBSYSTEMS.map((p) => [p, +tg.parts[p].toFixed(4)])), fled: !!l, disabled: !!l?.rec.disabled, struck: !!l?.struck(state.t) } : null,
      aim: f?.aim ?? null, firing: f ? { ...f.firing, auto: f.auto, autoMin: f.autoMin } : null,
      weapons: f ? f.weapons().map((w) => ({ ...w, odds: +w.odds.toPrecision(3), time: Number.isFinite(w.time) ? +w.time.toFixed(1) : null })) : [],
      heat: { fill: C > 0 ? +((ship.heat.H + weaponHeat) / C).toFixed(4) : 0, allowed: weaponHeatPort.allows(state.t) },
      ammo: { slugs: f?.slugsLeft ?? null, drones: f?.dronesLeft ?? null, ...combatAmmo },
      stats: f ? { ...f.stats } : null, inFlight: f ? { slugs: f.slugs.filter((x) => !x.done).length, drones: f.drones.filter((x) => x.alive).length } : null,
      warpCap: !!f?.engaged, drawn: combatView.counts(), incidents: incidents.length,
    };
  },
  /** The fight's log, newest last. */
  log: (n = 20) => (fight ? fight.logLines.slice(-n).map((l) => `${new Date((l.t + J2000_UNIX) * 1000).toISOString().slice(11, 19)} ${l.text}`) : []),
  /** The incidents kept for stage P4 (law). */
  incidents: () => incidents.map((x) => ({ ...x, seen: x.seen.map((s) => `${s.port} +${(s.t - x.t).toFixed(1)} s`) })),
  /** Ships off their timetables: fled or adrift. */
  loose: () => [...loose.map.values()].map((l) => ({ id: l.ship.id, name: npcLabel(l.ship), disabled: l.rec.disabled, burning: l.burning(state.t), struck: fmtDuration(Math.max(0, state.t - l.rec.t0)) + ' ago', hull: +hullOf(l.parts).toFixed(3) })),
  panel: () => combatPanel.toggle(),
  fight: () => fight,
  /** The automatic cease-fire's news so far (newest last). */
  notices: () => (fight ? fight.logLines.filter((l) => /cease fire|held .* by the heat/i.test(l.text)).map((l) => l.text) : []),
};
// ---------- boarding and prizes ----------
// docs/privateer.md stage P3 (sim/boarding.ts, sim/prize.ts, sim/clamppilot.ts): hail a ship (she strikes, or runs),
// clamp on (the autopilot, or by hand under the same rule), board her (real time, seeded), and take her as a prize:
// a fleet ship marked as a prize, towed on the clamp or sailed by a prize crew to a station, where the prize court
// condemns and sells her and her cargo (or she is kept). Every capture is lawful until P4 (prize.ts courtRuling).
/** Your clamp holding a ship not yet taken: you ride her (her centre r, attitude q; your origin and attitude in her axes). */
interface ClampHold { id: string; spot: ClampSpot; pos: [number, number, number]; q: Quat; port?: boolean; willing?: boolean }
let clampHold: ClampHold | null = null;
/** The clamp's autopilot under way: onto an NPC, or (own) onto one of your own ships adrift (sim/reclamp.ts). */
let clampPilot: { id: string; own?: boolean; p: ClampPilot } | null = null;
let boardingNow: { id: string; b: Boarding } | null = null;
/** The last contact judged by hand (for the panel), and the last refusal said (said once). */
let clampSeen: { id: string; text: string } | null = null;
let clampSaid = '';
/** NPCs whose first shot has been recorded as an incident (one per ship; a struck ship's is recorded per order). */
const firedOn = new Set<string>();
const clampFitted = () => Object.values(armsOf(econ.account)).includes('clamp');
/**
 * Why she cannot be flown anywhere now because the boarding clamp holds (or is closing on) a ship not yet taken, or
 * null. Clamped on, you ride her: her place sets yours each frame (clampTick), so no burn of yours can move the two.
 * A ship is towed only once she is yours (taken by Board: sim/boarding.ts, then Fleet.attachTow), as
 * docs/privateer.md 6.3 has it. Said at once in place of planning legs that could never be flown.
 */
function clampHoldNote(): string | null {
  if (clampPilot) return 'The clamp\'s autopilot is closing on her: wait for the latch, or Clamp on again to stop it';
  if (shipDockPilot) return 'Docking with a ship under way: wait for the latch, or g to cancel';
  if (!clampHold) return null;
  const s = npcOf(clampHold.id), name = s ? npcLabel(s) : 'her';
  return heldWords({ name, willing: clampHold.willing, port: clampHold.port, struck: !!(s && loose.get(s)?.struck(state.t)), boarding: !!boardingNow });
}
/** Her clamp: the flown class's port (its face, and axis: her +x). */
const clampMount = (): ClampMount => ({ pos: flownClass().port.pos, axis: flownClass().port.axis });
/** The NPC the fight is aimed at (not a hulk), or the one named. */
function boardNpc(id?: string): NpcShip | null {
  const k = id ?? fight?.target ?? clampHold?.id ?? null;
  return k ? npcOf(k) : null;
}
/** Her centre, velocity (the flown ship's parent's frame) and attitude at t; null if she is not off her timetable. */
function herPose(s: NpcShip, t: number): { r: Vec3; v: Vec3; q: Quat } | null {
  const l = loose.get(s);
  if (!l) return clampHold?.id === s.id && clampHold.willing || shipDockPilot?.id === s.id ? coastingPose(s, t) : null;
  const { r, v } = l.stateAt(t);
  inParent(l.frame, r, v, t);
  return { r, v, q: l.attitude(t).q };
}
/**
 * A willing ship on her timetable, coasting (not burning, not in port): her place on her passage's arc and her
 * attitude nose along her motion (parent frame); null if she is burning, in port, or not under way.
 */
function coastingPose(s: NpcShip, t: number): { r: Vec3; v: Vec3; q: Quat } | null {
  if (loose.get(s) || !traffic.present(s, t)) return null;
  const seg = npcSegAt(traffic, s, t);
  if (!seg || seg.k !== 'arc') return null;
  const { r, v } = npcStateIn(seg, t);
  const q = lookAlong(v);
  inParent(seg.frame, r, v, t);
  return { r, v, q };
}
/** Where she is now and moving (parent frame), loose or still on her timetable (via the fight's target). */
function npcNow(s: NpcShip): { p: Vec3; v: Vec3 } {
  const p = vec3(), v = vec3();
  const tg = armedNow() ? combatTarget(s.id) : null;
  if (tg) tg.state(state.t, p, v);
  else {
    const w = traffic.where(s, state.t);
    Object.assign(p, w.r);
    inParent(w.frame, p, v, state.t);
  }
  return { p, v };
}
const herState = (s: NpcShip, t = state.t): 'struck' | 'disabled' | 'scuttled' | 'running' | 'on her timetable' => {
  const l = loose.get(s);
  if (!l) return 'on her timetable';
  if (l.rec.scuttled) return 'scuttled';
  if (l.struck(t)) return 'struck';
  return l.rec.disabled ? 'disabled' : 'running';
};
/** The surrender rule (sim/boarding.ts) for her now. */
function oddsFor(s: NpcShip, range: number) {
  const l = loose.get(s);
  return surrenderOdds({
    parts: l?.parts ?? soundParts(), driveShare: l ? (l.rec.disabled ? 0 : npcDriveShare(l.parts)) : 1, herAccel: NPC_CLASSES[s.cls].accel,
    arms: armsOf(econ.account), accel: ship.accelNow, range,
  });
}
/** A note in the fight's log (when there is a fight) and on screen. */
function boardSay(text: string, ms = 7000): string {
  if (fight) fight.log(state.t, text);
  combatNote = text;
  say(text, ms);
  return text;
}
/** Hail her: she strikes (the rule's odds, a seeded roll per hail), or refuses and runs. */
function hailShip(id?: string): string {
  const s = boardNpc(id);
  if (!s) return 'Target a ship first (9: weapons)';
  const name = npcLabel(s), t = state.t;
  if (!traffic.present(s, t)) return `${name} is no longer there`;
  const l = loose.get(s);
  if (l?.rec.scuttled) return `${name} is a hulk: no one aboard answers`;
  if (l?.struck(t)) return `${name} has struck already: clamp on and board her`;
  if (l?.rec.lastHail !== undefined && t - l.rec.lastHail < HAIL_EVERY) return `${name} gave her answer ${fmtDuration(t - l.rec.lastHail)} ago: hail again in ${Math.ceil(HAIL_EVERY - (t - l.rec.lastHail))} s`;
  const { p, v } = npcNow(s);
  const range = Math.hypot(p.x - ship.r.x, p.y - ship.r.y, p.z - ship.r.z);
  if (!(range <= LASER.range)) return `${name} is ${fmtDist(range)} off: no threat she can see (within ${fmtDist(LASER.range)})`;
  const o = oddsFor(s, range);
  const n = l?.rec.hails ?? 0;
  const yes = o.helpless || strikesAtHail(traffic.seed, s.idx, n, o.odds);
  let ls: LooseShip;
  let text: string;
  if (yes) {
    ls = loose.heaveTo(s, t, ship.parent, p, v, 'hailed by the player');
    text = `${name} strikes: she cuts her drive and opens her port (${o.helpless ? 'she could not run' : `odds ${Math.round(o.odds * 100)}%`}). Clamp on and board her`;
  } else {
    const away = vec3(p.x - ship.r.x, p.y - ship.r.y, p.z - ship.r.z);
    ls = l ?? loose.strike(s, t, ship.parent, p, v, away, 'hailed by the player, refused');
    text = `${name} refuses (odds were ${Math.round(o.odds * 100)}%: ${o.reasons.join('; ') || 'nothing to fear'})${l ? '' : ': she runs, burning straight away from you'}`;
  }
  const tg = fight?.targets.get(s.id);
  if (tg) { tg.parts = ls.parts; tg.layout = ls.layout; }
  ls.rec.hails = n + 1;
  ls.rec.lastHail = t;
  return boardSay(text);
}
/** Why she cannot be clamped now, or null. */
function boardClampRefusal(s: NpcShip): string | null {
  if (!clampFitted()) return 'No boarding clamp fitted (a yard that fits arms fits one: 15,000 cr)';
  if (fleet.towed(fleet.current).length) return `${fleet.towed(fleet.current)[0].name} is on the clamp already: hand her over or let her go`;
  const st = herState(s);
  if (st === 'on her timetable' || st === 'running') return `${npcLabel(s)} is under way: disable her or make her strike first (hail)`;
  if (st === 'scuttled') return `${npcLabel(s)} is a scuttled hulk: nothing to take`;
  if (ship.docked || ship.landed || ship.crashed) return 'Undock or lift off first';
  return null;
}
/** The spot for her: her port if she has struck and it is sound, else her hull nearest your clamp now. */
function spotFor(s: NpcShip, pose: { r: Vec3; q: Quat }): ClampSpot {
  const l = loose.get(s)!;
  const tip = clampFace(ship, clampMount()).tip;
  return chooseSpot(NPC_CLASSES[s.cls].length, l.struck(state.t), l.parts.port >= 0.4, intoHer(tip, pose.r, pose.q));
}
/** Your ships the clamp could take back now (prizes, or a wrecked port or drive), nearest first, within `reach` m. */
const ownClampable = (reach = CLAMP_REACH) => ownClampCandidates(fleet.ships, fleet.current, ship.parent, (fs) => { const r = fleetPose(fs, state.t).r; return Math.hypot(r.x - ship.r.x, r.y - ship.r.y, r.z - ship.r.z); }, reach);
/** Why the clamp cannot take this ship of yours now (the same refusals as for an NPC, then hers), or null. */
function ownClampNo(fs: FleetShip): string | null {
  if (!clampFitted()) return 'No boarding clamp fitted (a yard that fits arms fits one: 15,000 cr)';
  if (clampHold) return 'Your clamp holds another ship: Release first';
  const tw = fleet.towed(fleet.current);
  if (tw.length) return tw[0] === fs ? `${fs.name} is on your clamp already` : `${tw[0].name} is on the clamp already: hand her over or let her go`;
  if (ship.docked || ship.landed || ship.crashed) return 'Undock or lift off first';
  return ownClampRefusal(fs, fleet.current, ship.parent);
}
/** The spot on one of your own: her port if it is sound, else her hull nearest your clamp now. */
function ownSpot(fs: FleetShip, pose: { r: Vec3; q: Quat }): ClampSpot {
  const tip = clampFace(ship, clampMount()).tip;
  return chooseSpot(SHIP_CLASSES[fs.cls].length, true, fs.ship.parts.port >= PORT_SOUND, intoHer(tip, pose.r, pose.q));
}
/** Clamp on to one of your own ships adrift: the same autopilot; on the latch she goes back in tow. */
function clampOnOwn(fs: FleetShip): string {
  const no = ownClampNo(fs);
  if (no) return boardSay(no, 6000);
  const pose = fleetPose(fs, state.t);
  const range = Math.hypot(pose.r.x - ship.r.x, pose.r.y - ship.r.y, pose.r.z - ship.r.z);
  if (range > CLAMP_REACH) return boardSay(`${fs.name} is ${fmtDist(range)} off: go to her first (Go to, Your ships), then Clamp on`, 7000);
  const spot = ownSpot(fs, pose);
  // Closing too fast to stop short of her: refused, and whatever flies her now goes on (sim/clamppilot.ts refusal).
  const p = new ClampPilot(ship, fs.name, SHIP_CLASSES[fs.cls].length, (t) => fleetPose(fs, t), clampMount(), spot, 'clamp', pilotOpts(fs.id, fleet.hullOf(fs)));
  if (p.stuck) return boardSay(p.stuck, 8000);
  stopDocking();
  stopSurface();
  flight.on = false;
  auto.target = null;
  ship.nodes = [];
  ship.armed = false;
  ship.burn = null;
  clampPilot = { id: fs.id, own: true, p };
  state.warp = 0;
  return boardSay(`Clamping onto ${fs.name}'s ${spot.kind === 'port' ? 'port' : 'hull'} to take her in tow: the autopilot has her (Clamp on again: stop)`, 6000);
}
/** Latched onto one of your own: she rides you in tow (as after a capture). */
function latchOwnShip(fs: FleetShip): void {
  const c = ship.controls;
  c.thrust.x = c.thrust.y = c.thrust.z = 0;
  c.torque.x = c.torque.y = c.torque.z = 0;
  c.main = 0;
  state.warp = 0;
  const text = latchOwn(fleet, fs, fleetPose(fs, ship.t).r, fs.ship.q);
  setFlight(true);
  boardSay(text, 8000);
}
/** Your own ship named for Clamp on: by fleet id ('s3') or index; with nothing named and no NPC to take, the nearest within 5 km. */
function ownClampTarget(id?: string | number): FleetShip | null {
  if (typeof id === 'number') return fleet.ships[id] ?? null;
  if (id !== undefined) return npcOf(id) ? null : fleet.byId(id) ?? null;
  const s = boardNpc();
  const npcReady = !!s && !!loose.get(s) && (herState(s) === 'struck' || herState(s) === 'disabled');
  return npcReady ? null : ownClampable()[0]?.fs ?? null;
}
/** Clamp on: the autopilot brings the clamp onto her (within 5 km); again to stop it. */
function clampOn(id?: string | number): string {
  if (clampPilot) { clampPilot.p.letGo(); clampPilot = null; setFlight(true); return boardSay('Clamping autopilot off: you have control', 4000); }
  const own = ownClampTarget(id);
  if (own) return clampOnOwn(own);
  if (typeof id === 'number') return `No ship ${id} in your fleet`;
  const s = boardNpc(id);
  if (!s) return id !== undefined ? `No ship ${id} to clamp onto` : 'Target a ship first (9: weapons), or bring her within 5 km: one of yours adrift (a prize, or a wrecked port or drive)';
  if (clampHold) return clampHold.id === s.id ? `Clamped onto ${npcLabel(s)} already: Board` : 'Your clamp holds another ship: Release first';
  const no = boardClampRefusal(s);
  if (no) return boardSay(no, 6000);
  const pose = herPose(s, state.t)!;
  const range = Math.hypot(pose.r.x - ship.r.x, pose.r.y - ship.r.y, pose.r.z - ship.r.z);
  if (range > 5000) return boardSay(`${npcLabel(s)} is ${fmtDist(range)} off: go to her first (the autopilot holds a few hundred metres off), then Clamp on`, 7000);
  const spot = spotFor(s, pose);
  const p = new ClampPilot(ship, npcLabel(s), NPC_CLASSES[s.cls].length, (t) => herPose(s, t)!, clampMount(), spot, 'clamp', pilotOpts(s.id, hullFor(s.cls)));
  if (p.stuck) return boardSay(p.stuck, 8000);
  stopDocking();
  stopSurface();
  flight.on = false;
  auto.target = null;
  ship.nodes = [];
  ship.armed = false;
  ship.burn = null;
  clampPilot = { id: s.id, p };
  state.warp = 0;
  return boardSay(`Clamping onto ${npcLabel(s)}'s ${spot.kind === 'port' ? 'port' : 'hull'}: the autopilot has her (Clamp on again: stop)`, 6000);
}
/**
 * The clamp and ship-docking pilots' figures: her own length, and what to keep clear of on the way (besides the stations,
 * which the pilot meets by their shape: a visitor round her parent within 30 km, the ships the near field flies and your own lying free nearby; not the one she goes to).
 */
function pilotOpts(skip: string, herHull?: readonly HullSphere[]): PilotOpts {
  return {
    myLength: flownClass().length,
    herHull,
    avoid: () => {
      const P = ship.parent, out: Obstacle[] = [];
      const near = (x: number, y: number, z: number, r: number) => Math.hypot(x - ship.r.x, y - ship.r.y, z - ship.r.z) < 30e3 + r;
      // Stations and carriers the pilot keeps clear of by their real shape itself (sim/clamppilot.ts); a visitor by its reach.
      for (const st of visitors) {
        if (st.parent !== P) continue;
        const x = st.pos.x - P.pos.x, y = st.pos.y - P.pos.y, z = st.pos.z - P.pos.z;
        if (near(x, y, z, st.def.radius)) out.push({ pos: vec3(x, y, z), r: st.def.radius, name: st.def.name });
      }
      if (inSol() && nearField.on) for (const n of nearField.ships()) {
        if (n.id === skip) continue;
        const x = n.pos.x - P.pos.x, y = n.pos.y - P.pos.y, z = n.pos.z - P.pos.z;
        if (near(x, y, z, 0)) out.push({ pos: vec3(x, y, z), r: hullReach(hullFor(n.ship.cls)), name: npcLabel(n.ship) });
      }
      for (const fs of fleet.ships) {
        const o = fs.ship;
        if (fs === fleet.current || fs.id === skip || fs.carriedBy || fs.tow || o.parent !== P || o.crashed) continue;
        if (near(o.r.x, o.r.y, o.r.z, 0)) out.push({ pos: { ...o.r }, r: hullReach(fleet.hullOf(fs)), name: fs.name });
      }
      return out;
    },
  };
}
/** Latched: from now you ride her (her drive is cut and her attitude held). */
function latch(s: NpcShip, spot: ClampSpot): void {
  const pose = herPose(s, ship.t)!;
  const inv: Quat = [-pose.q[0], -pose.q[1], -pose.q[2], pose.q[3]];
  const o = qrotate(inv, vec3(ship.r.x - pose.r.x, ship.r.y - pose.r.y, ship.r.z - pose.r.z), vec3());
  clampHold = { id: s.id, spot, pos: [o.x, o.y, o.z], q: qmul(inv, ship.q) };
  const c = ship.controls;
  c.thrust.x = c.thrust.y = c.thrust.z = 0;
  c.torque.x = c.torque.y = c.torque.z = 0;
  c.main = 0;
  flight.on = false;
  state.warp = 0;
  boardSay(`Clamped onto ${npcLabel(s)}'s ${spot.kind === 'port' ? 'port' : 'hull (the tube cuts a way in)'}: Board, or Release (u)`);
}
/** In the main chain, in place of her own step: the clamp's autopilot flies her, or she rides the ship she holds. */
function clampTick(): void {
  if (shipDockPilot) {
    const sd = shipDockPilot;
    if (sd.p.flyTo(state.t)) { shipDockPilot = null; shipDocked(sd.kind, sd.id); }
    else if (sd.p.stuck) { boardSay(sd.p.stuck, 8000); shipDockPilot = null; setFlight(true); }
    return;
  }
  if (clampPilot?.own) {
    const fs = fleet.byId(clampPilot.id);
    if (!fs || ownClampNo(fs)) { clampPilot.p.letGo(); clampPilot = null; setFlight(true); return; }
    if (clampPilot.p.flyTo(state.t)) { clampPilot = null; latchOwnShip(fs); }
    else if (clampPilot.p.stuck) { boardSay(clampPilot.p.stuck, 8000); clampPilot = null; setFlight(true); }
    return;
  }
  if (clampPilot) {
    const s = npcOf(clampPilot.id);
    if (!s || !loose.get(s) || boardClampRefusal(s)) { clampPilot.p.letGo(); clampPilot = null; setFlight(true); return; }
    if (clampPilot.p.flyTo(state.t)) { const sp = clampPilot.p.spot; clampPilot = null; latch(s, sp); }
    else if (clampPilot.p.stuck) { boardSay(clampPilot.p.stuck, 8000); clampPilot = null; setFlight(true); }
    return;
  }
  if (!clampHold) return;
  const s = npcOf(clampHold.id);
  const pose = s ? herPose(s, state.t) : null;
  if (!s || !pose) {
    if (s && clampHold.willing) say(`${npcLabel(s)} is getting under way: she casts you off`, 7000);
    clampHold = null; boardingNow = null; setFlight(true); return;
  }
  const d = qrotate(pose.q, vec3(...clampHold.pos), vec3());
  ship.place(ship.parent, vec3(pose.r.x + d.x, pose.r.y + d.y, pose.r.z + d.z), { ...pose.v }, state.t);
  ship.q = qmul(pose.q, clampHold.q);
  ship.w.x = ship.w.y = ship.w.z = 0;
  flight.on = false;
}
/**
 * The hull sweep (sim/shiphit.ts) leaves alone a ship your clamp holds, and one that has struck or lies disabled
 * met slower than CLAMP_ON.hard with a clamp fitted: the clamp's own rule judges that contact. Faster is a collision.
 */
function clampGrace(s: NpcShip, rel: number): boolean {
  if (clampHold?.id === s.id) return true;
  if ((clampPilot?.id === s.id || shipDockPilot?.id === s.id) && rel < CLAMP_ON.hard) return true; // faster is a collision, even under the pilot
  const l = loose.get(s);
  return !!l && clampFitted() && (l.struck(state.t) || l.rec.disabled) && !l.rec.scuttled && rel < CLAMP_ON.hard;
}
/** After her step: a hand approach judged under the clamp's rule, and the boarding fight. */
function boardTick(): void {
  if (!clampPilot && !clampHold && clampFitted() && !ship.docked && !ship.landed && !ship.crashed && inSol() && loose.map.size) {
    // By hand: the same rule, against the nearest ship that has struck or lies disabled within 300 m.
    clampSeen = null;
    for (const l of loose.map.values()) {
      if (l.rec.scuttled || !(l.struck(ship.t) || l.rec.disabled)) continue;
      const pose = herPose(l.ship, ship.t)!;
      if (Math.hypot(pose.r.x - ship.r.x, pose.r.y - ship.r.y, pose.r.z - ship.r.z) > 300) continue;
      const spot = spotFor(l.ship, pose);
      const c = contactNow(ship, clampMount(), (t) => herPose(l.ship, t)!, spot);
      const j = judgeClampOn(c, spot.kind);
      clampSeen = { id: l.ship.id, text: `${spot.kind === 'port' ? 'her port' : 'her hull'}: ${c.gap.toFixed(1)} m, ${c.off.toFixed(1)} m off, closing ${c.closing.toFixed(2)} m/s, ${c.angle.toFixed(0)} deg off square${j.reason ? ` (${j.reason})` : ''}` };
      if (j.result === 'latched' && !boardClampRefusal(l.ship)) { latch(l.ship, spot); break; }
      if (j.result === 'refused' && j.reason !== clampSaid) { clampSaid = j.reason ?? ''; say(`Clamp: ${j.reason}`, 3000); }
      break;
    }
  }
  // By hand onto one of your own adrift (sim/reclamp.ts): the clamp's same rule; on the latch she is in tow.
  if (!clampPilot && !clampHold && !shipDockPilot && clampFitted() && !fleet.towed(fleet.current).length && !ship.docked && !ship.landed && !ship.crashed) {
    const c0 = ownClampable(300)[0];
    if (c0) {
      const fs = c0.fs, pose = fleetPose(fs, ship.t);
      const spot = ownSpot(fs, pose);
      const c = contactNow(ship, clampMount(), (t) => fleetPose(fs, t), spot);
      const j = judgeClampOn(c, spot.kind);
      // Not while backing away from her (just let go of: the clamp's face is still within reach of her skin).
      if (j.result === 'latched' && c.closing > -0.02) latchOwnShip(fs);
      else if (j.result === 'refused' && j.reason !== clampSaid) { clampSaid = j.reason ?? ''; say(`Clamp: ${j.reason}`, 3000); }
    }
  }
  // Ship to ship by hand: her port onto another ship's under the docking latches' rule.
  if (!clampHold && !clampPilot && !shipDockPilot && !fleet.towed(fleet.current).length && !ship.docked && !ship.landed && !ship.crashed && !docking) {
    for (const c of shipDockCandidates(300)) {
      const fs = c.kind === 'fleet' ? fleet.byId(c.id)! : null, n = c.kind === 'npc' ? npcOf(c.id)! : null;
      const pose: PoseFn = fs ? (t) => fleetPose(fs, t) : (t) => herPose(n!, t) ?? coastingPose(n!, t)!;
      const cls = fs ? fs.cls : (n!.cls as ClassId);
      const j = judgeShipDock(contactNow(ship, clampMount(), pose, portOf2(cls)));
      if (j.result === 'latched') { shipDocked(c.kind, c.id); break; }
      if (j.result === 'refused' && j.reason !== clampSaid) { clampSaid = j.reason ?? ''; say(`Port: ${j.reason}`, 3000); }
    }
  }
  if (boardingNow) {
    const s = npcOf(boardingNow.id), b = boardingNow.b;
    const was = b.log.length;
    const r = b.advance(state.t);
    for (const line of b.log.slice(was)) boardSay(line.text, 8000);
    if (r !== 'fighting' && s) {
      boardingNow = null;
      ship.casualties = Math.min(fullComplement(flownClass()), ship.casualties + b.lost);
      const l = loose.get(s);
      if (l) l.rec.casualties = Math.min(NPC_CLASSES[s.cls].crew, l.rec.casualties + b.herLost);
      if (r === 'taken') takePrize(s, b);
      else if (r === 'scuttled') { loose.scuttle(s, state.t); combatIncident(state.t, s, { ...ship.r }, 'scuttled'); release(0.3, true); }
      else combatIncident(state.t, s, { ...ship.r }, 'repelled');
    }
  }
}
// Ship to ship, port to port (the owner, 2026-12-14: "dock ship to ship straight on to docking ports"): g within
// 5 km of a ship that holds still (one that has struck, or lies disabled, or one of your own lying free) or coasts on
// her timetable (a willing ship). The docking latches' rule (sim/boarding.ts judgeShipDock: CAPTURE's 1.2 m, 0.4 m/s,
// 6 deg), her port's pose from her class (sim/shipclass.ts port), moving with her. Docked with an NPC you ride her
// (as the clamp: a struck ship is then taken without a fight by Board); one of your own rides you (the pair flies as
// one: sim/fleet.ts tow). u undocks. A willing ship getting under way casts you off.
let shipDockPilot: { kind: 'npc' | 'fleet'; id: string; p: ClampPilot } | null = null;
/** Her port as the spot (her axes). */
const portOf2 = (cls: ClassId): ClampSpot => ({ kind: 'port', pos: { ...SHIP_CLASSES[cls].port.pos }, n: { ...SHIP_CLASSES[cls].port.axis } });
/** The pose of one of your ships, parent frame (she lies on her rails, her attitude held). */
function fleetPose(fs: FleetShip, t: number): { r: Vec3; v: Vec3; q: Quat } {
  const r = vec3(), v = vec3();
  if (fs.ship.free || fs.ship.burn) { Object.assign(r, fs.ship.r); Object.assign(v, fs.ship.v); }
  else stateAt(fs.ship.el, fs.ship.parent.def.mu, t, r, v);
  inParent(fs.ship.parent, r, v, t);
  return { r, v, q: fs.ship.q };
}
/** Ships she could dock with within 5 km: nearest first. */
function shipDockCandidates(reach = 5000): { kind: 'npc' | 'fleet'; id: string; name: string; range: number }[] {
  const out: { kind: 'npc' | 'fleet'; id: string; name: string; range: number }[] = [];
  const t = state.t;
  const dist = (r: Vec3) => Math.hypot(r.x - ship.r.x, r.y - ship.r.y, r.z - ship.r.z);
  for (const fs of fleet.ships) {
    const o = fs.ship;
    if (fs === fleet.current || fs.carriedBy || fs.tow || fs.sail || o.docked || o.landed || o.crashed || o.habitat || o.parent !== ship.parent || o.parts.port < PORT_SOUND) continue;
    const d = dist(fleetPose(fs, t).r);
    if (d <= reach) out.push({ kind: 'fleet', id: fs.id, name: fs.name, range: d });
  }
  if (inSol()) {
    for (const l of loose.map.values()) {
      if (l.rec.scuttled || !(l.struck(t) || l.rec.disabled) || l.parts.port < 0.4) continue;
      const p = herPose(l.ship, t);
      if (p && dist(p.r) <= reach) out.push({ kind: 'npc', id: l.ship.id, name: npcLabel(l.ship), range: dist(p.r) });
    }
    const me = shipTarget.pos;
    for (const n of nearField.ships()) {
      if (Math.hypot(n.pos.x - me.x, n.pos.y - me.y, n.pos.z - me.z) > reach + 1000) continue;
      const p = loose.get(n.ship) ? null : coastingPose(n.ship, t);
      if (p && dist(p.r) <= reach) out.push({ kind: 'npc', id: n.id, name: npcLabel(n.ship), range: dist(p.r) });
    }
  }
  return out.sort((a, b) => a.range - b.range);
}
/** Start docking with a ship (by id: an NPC 'n12' or one of yours 's3'; default the nearest within 5 km). */
function dockWithShip(id?: string): string {
  if (shipDockPilot) { shipDockPilot.p.letGo(); shipDockPilot = null; setFlight(true); return boardSay('Docking cancelled: you have control', 4000); }
  if (clampHold || fleet.towed(fleet.current).length) return 'Docked or clamped already: u lets go';
  if (ship.docked || ship.landed || ship.crashed) return 'Undock or lift off first';
  const list = shipDockCandidates();
  const c = id ? list.find((x) => x.id === id) : list[0];
  if (!c) return id ? `${id} is not a ship you can dock with within 5 km (she must hold still, have struck, or coast on her passage)` : 'No ship to dock with within 5 km';
  const mount = clampMount();
  let pose: PoseFn, cls: ClassId, name: string, hull: readonly HullSphere[];
  if (c.kind === 'fleet') {
    const fs = fleet.byId(c.id)!;
    pose = (t) => fleetPose(fs, t);
    cls = fs.cls;
    name = fs.name;
    hull = fleet.hullOf(fs);
  } else {
    const s = npcOf(c.id)!;
    pose = (t) => herPose(s, t) ?? coastingPose(s, t)!;
    cls = s.cls as ClassId;
    name = npcLabel(s);
    hull = hullFor(s.cls);
  }
  // Closing too fast to stop short of her (a rendezvous still braking): refused, the autopilot left to finish its hold.
  const p = new ClampPilot(ship, name, SHIP_CLASSES[cls].length, pose, mount, portOf2(cls), 'dock', pilotOpts(c.id, hull));
  if (p.stuck) return boardSay(p.stuck, 8000);
  stopDocking();
  stopSurface();
  flight.on = false;
  auto.target = null;
  ship.nodes = [];
  ship.armed = false;
  ship.burn = null;
  shipDockPilot = { kind: c.kind, id: c.id, p };
  state.warp = 0;
  return boardSay(`Docking with ${name}'s port: the autopilot has her (g: cancel)`, 6000);
}
/** Docked port to port: an NPC (you ride her), or one of yours (she rides you). */
function shipDocked(kind: 'npc' | 'fleet', id: string): void {
  if (kind === 'fleet') {
    const fs = fleet.byId(id)!;
    const her = fleetPose(fs, ship.t);
    const inv: Quat = [-ship.q[0], -ship.q[1], -ship.q[2], ship.q[3]];
    const o = qrotate(inv, vec3(her.r.x - ship.r.x, her.r.y - ship.r.y, her.r.z - ship.r.z), vec3());
    fleet.attachTow(fs, fleet.current, o, qmul(inv, her.q), Math.hypot(o.y, o.z), true);
    setFlight(true);
    boardSay(`Docked with ${fs.name}: the two fly as one (u: undock)`, 6000);
    return;
  }
  const s = npcOf(id)!;
  const willing = !loose.get(s);
  const pose = herPose(s, ship.t) ?? coastingPose(s, ship.t)!;
  const inv: Quat = [-pose.q[0], -pose.q[1], -pose.q[2], pose.q[3]];
  const o = qrotate(inv, vec3(ship.r.x - pose.r.x, ship.r.y - pose.r.y, ship.r.z - pose.r.z), vec3());
  clampHold = { id, spot: portOf2(s.cls as ClassId), pos: [o.x, o.y, o.z], q: qmul(inv, ship.q), port: true, willing };
  const c = ship.controls;
  c.thrust.x = c.thrust.y = c.thrust.z = 0;
  c.torque.x = c.torque.y = c.torque.z = 0;
  c.main = 0;
  flight.on = false;
  state.warp = 0;
  boardSay(willing
    ? `Docked with ${npcLabel(s)}: a guest at her port while she coasts (u: undock; she casts you off before her next burn)`
    : `Docked at ${npcLabel(s)}'s port: Board (she has ${loose.get(s)!.struck(state.t) ? 'struck: taken without a fight' : 'not struck: her crew will fight'}), or u to undock`, 8000);
}
/** Board her: your boarders (your hands less a watch) against her crew; a struck ship is taken without a fight. */
function boardShip(): string {
  if (!clampHold) return 'Clamp on first';
  if (boardingNow) return 'The boarders are aboard her already';
  if (clampHold.willing) return 'She is a willing ship, not your prize: you are docked as a guest';
  const s = npcOf(clampHold.id), l = s ? loose.get(s) : null;
  if (!s || !l) return 'She is gone';
  const aboard = fleet.handsOf(fleet.current);
  const struck = l.struck(state.t);
  const defenders = Math.max(0, Math.floor(NPC_CLASSES[s.cls].crew - l.rec.casualties));
  boardingNow = { id: s.id, b: new Boarding({ t0: state.t, seed: (traffic.seed ^ Math.floor(state.t)) >>> 0, idx: s.idx, boarders: boardersFrom(aboard), defenders, struck, hull: hullOf(l.parts) }) };
  return boardSay(boardingNow.b.log[0].text);
}
/** The forecast before going in. */
function boardForecast(s: NpcShip) {
  const l = loose.get(s);
  if (!l) return null;
  const boarders = boardersFrom(fleet.handsOf(fleet.current)), defenders = Math.max(0, Math.floor(NPC_CLASSES[s.cls].crew - l.rec.casualties));
  const key = `${s.id}|${boarders}|${defenders}|${l.struck(state.t)}|${hullOf(l.parts).toFixed(2)}`;
  if (forecastCache.key !== key) forecastCache = { key, v: { ...boardingOdds({ idx: s.idx, boarders, defenders, struck: l.struck(state.t), hull: hullOf(l.parts) }, 200), boarders, defenders } };
  return forecastCache.v;
}
let forecastCache: { key: string; v: ReturnType<typeof boardingOdds> & { boarders: number; defenders: number } } = { key: '', v: { taken: 0, repelled: 0, scuttled: 0, lost: 0, boarders: 0, defenders: 0 } };
/** Let go: of the ship you hold (not yet taken), or of a prize in tow. */
function release(back = 0.3, quiet = false): string {
  if (clampPilot) { clampPilot.p.letGo(); clampPilot = null; }
  if (boardingNow && !quiet) return 'The boarders are aboard her: wait for it to be decided';
  if (shipDockPilot) { shipDockPilot.p.letGo(); shipDockPilot = null; }
  if (clampHold) {
    const s = npcOf(clampHold.id), port = !!clampHold.port;
    clampHold = null;
    const ax = qrotate(ship.q, vec3(-1, 0, 0), vec3());
    ship.place(ship.parent, { ...ship.r }, vec3(ship.v.x + ax.x * back, ship.v.y + ax.y * back, ship.v.z + ax.z * back), ship.t);
    setFlight(true);
    return quiet ? '' : boardSay(`${port ? 'Undocked from' : 'Let go of'} ${s ? npcLabel(s) : 'her'}: backing off at ${back} m/s`, 5000);
  }
  const tw = fleet.towed(fleet.current)[0];
  if (tw?.tow?.port) { fleet.releaseTow(tw, back); return boardSay(`Undocked from ${tw.name}: backing apart at ${back} m/s`, 5000); }
  if (tw) { fleet.releaseTow(tw, back); return boardSay(letGoText(tw), 8000); }
  return 'Nothing on the clamp';
}
/** She is taken: a fleet ship, a prize, in tow on your clamp; out of the traffic for good. */
function takePrize(s: NpcShip, b: Boarding): void {
  const t = state.t, l = loose.get(s)!;
  const pose = herPose(s, t)!;
  const cls = s.cls as ClassId;
  const C = SHIP_CLASSES[cls];
  const cargo = prizeCargo(cargoAboard(traffic, s, l.rec.t0), l.parts.hold).filter((x) => goodById(x.good as GoodId));
  // Within her hold (the traffic's cargo is in units of the market's goods).
  let room = C.holdTonnes;
  const hold = cargo.map((x) => { const g = goodById(x.good as GoodId)!; const u = Math.max(0, Math.min(x.units, Math.floor(room / g.unitMass))); room -= u * g.unitMass; return { good: x.good as GoodId, units: u, paid: 0 }; }).filter((x) => x.units > 0);
  const ps = new Ship(ship.parent, { ...ship.el }, t);
  ps.place(ship.parent, pose.r, pose.v, t);
  ps.q = pose.q;
  const info: PrizeInfo = { npc: s.id, was: npcLabel(s), line: LINE_NAMES[s.line], seed: s.idx + 1, t, where: ship.parent.def.name, struck: b.o.struck, prisoners: b.def, crewFrom: fleet.current.id };
  const fs = fleet.addPrize(cls, ps, s.name, info, hold);
  ps.setParts({ ...l.parts });
  ps.marks = l.marks.map((m) => ({ ...m }));
  ps.casualties = 0;
  ps.dvSpent = dvSpentAt(ps, Math.max(0.05, 0.6 * l.parts.tanks));
  fleet.reload(fs);
  // A prize crew from your ship: enough to sail her, as far as yours can spare.
  const want = minCrew(C.crew), mine = fleet.handsOf(fleet.current), spare = Math.max(0, mine - minCrew(flownClass().crew));
  const n = Math.min(want, spare);
  if (n > 0) fleet.sendCrew(fleet.current, fs, n);
  // On your clamp from now: she rides you.
  const inv: Quat = [-ship.q[0], -ship.q[1], -ship.q[2], ship.q[3]];
  const o = qrotate(inv, vec3(pose.r.x - ship.r.x, pose.r.y - ship.r.y, pose.r.z - ship.r.z), vec3());
  clampHold = null;
  ship.place(ship.parent, { ...ship.r }, { ...ship.v }, ship.t);
  fleet.attachTow(fs, fleet.current, o, qmul(inv, pose.q), Math.hypot(o.y, o.z));
  // Out of the world for the traffic: her timetable, her berths.
  loose.take(s, t);
  nearField.harbours.release(s, t);
  fight?.remove(s.id, 'is taken');
  combatIncident(t, s, pose.r, 'capture', b.o.struck);
  setFlight(true);
  const tons = hold.reduce((m, x) => m + x.units * goodById(x.good)!.unitMass, 0);
  boardSay(`${fs.name} is yours: a prize, in tow on your clamp. ${n} hands put aboard her (${n >= want ? 'enough to sail her' : `she needs ${want} to sail`}); ${b.def} of her crew held as prisoners. Cargo ${Math.round(tons)} t. Take her to a station's prize court (6: fleet; station services)`, 12000);
}
/** Hand over prizes in tow at a station within 5 km and 5 m/s (or docked there): berthed at free ports. */
function handOver(): string {
  const tw = fleet.towed(fleet.current);
  if (!tw.length) return 'Nothing in tow';
  const near = ship.docked ? { station: ship.docked.station, range: 0, speed: 0 } : nearStation();
  if (!near || near.range > 5000 || near.speed > 5) return 'Bring her within 5 km of a station, at under 5 m/s, to hand her over';
  const out: string[] = [];
  for (const fs of tw) {
    const no = fleet.berthAt(fs, near.station, lyingAt(near.station));
    out.push(no ?? `${fs.name} berthed at ${near.station.def.name}`);
  }
  return boardSay(out.join('; '), 7000);
}
/** A prize crew sails prize i to a station (by id; default the nearest with a market) on her own tanks. */
function sailPrize(i: number, stationId?: string): string {
  const fs = fleet.ships[i];
  if (!fs || fs === fleet.current) return 'Choose another ship of yours';
  if (fs.tow) return `${fs.name} is in tow: let go of her first`;
  if (fs.carriedBy || fs.ship.landed || fs.ship.crashed) return `${fs.name} cannot sail from where she is`;
  const few = fleet.crewShort(fs); // (in port: sign on hands there)
  if (few) return few;
  const ports = traffic.ports.filter((p) => p.kind === 'station' && p.market);
  const here = fs.ship.docked?.station;
  const to = stationId ? ports.find((p) => p.body.def.id === stationId) : ports.filter((p) => p.body !== here).sort((a, b) => Fleet.distance(fs, a.body) - Fleet.distance(fs, b.body))[0];
  if (!to) return `No station ${stationId ?? ''} with a market in Sol`;
  if (to.body === here) return `${fs.name} is at ${to.name} already`;
  const s = fs.ship;
  if (s.docked) undock(s);
  const r = planSail({ id: fs.id, name: fs.name, frame: s.parent, r: s.r, v: s.v, t: state.t, accel: s.accelNow, dvLeft: s.dvLeft, to });
  if ('reason' in r) return r.reason;
  fs.sail = r.order;
  return boardSay(`${fs.name} sails for ${to.name} under her prize crew: ${fmtDuration(r.order.timing.arrive - state.t)}, ${(r.order.timing.dv / 1e3).toFixed(0)} km/s`, 8000);
}
/** Each frame (after the fleet moves): sailing prizes where their voyage has them, or berthed on arrival; tows handed over on docking. */
function prizeTick(): void {
  for (const fs of fleet.ships) {
    if (!fs.sail) continue;
    const to = traffic.ports.find((p) => p.kind === 'station' && p.body.def.id === fs.sail!.to);
    if (!to) { fs.sail = null; continue; }
    const at = sailState(fs.sail, to, state.t, (id) => sys.get(id));
    if (at) { fs.ship.place(at.frame, at.r, at.v, state.t); continue; }
    const dv = fs.sail.timing.dv;
    fs.ship.dvSpent += dv;
    const no = fleet.berthAt(fs, to.body, lyingAt(to.body));
    fleet.reload(fs);
    say(no ?? `${fs.name} has come in to ${to.name} under her prize crew`, 8000);
  }
  if (ship.docked && fleet.towed(fleet.current).length) {
    for (const fs of fleet.towed(fleet.current)) {
      const no = fleet.berthAt(fs, ship.docked.station, lyingAt(ship.docked.station));
      say(no ?? `${fs.name} handed to ${ship.docked.station.def.name}'s harbour tugs: berthed`, 7000);
      if (no) fleet.releaseTow(fs, 0.5);
    }
  }
}
/** Prizes lying at a station: docked there, or in tow of the flown ship docked there. */
function prizesAt(station: Body): { i: number; fs: FleetShip }[] {
  return fleet.prizes().filter(({ fs }) => fs.ship.docked?.station === station || (fs.tow?.by === fleet.current.id && ship.docked?.station === station));
}
/** The prize court's actions (station services). */
/**
 * Sign on n hands for fleet ship i where she lies (sim/fleet.ts signOn; the
 * flown ship from station services, any ship in port from the fleet panel),
 * or quote it (commit false). What it says, and whether it went.
 */
function signOnHands(i: number, n: number, commit = true): { ok: boolean; text: string } {
  const fs = fleet.ships[i];
  if (!fs) return { ok: false, text: 'No such ship' };
  const d = fleet.signOn(i, n, commit);
  if (!d.ok) return { ok: false, text: d.reason ?? 'Not possible' };
  const c = fleet.crew(fs), hands = (k: number) => `${k} hand${k === 1 ? '' : 's'}`;
  if (!commit) return { ok: true, text: `Sign on ${hands(d.n)} for ${fs.name} at ${fmtCr(d.fee)} each: ${fmtCr(d.credits)}; she would have ${c.hands + d.n} (sails with ${c.min}, full ${c.full})` };
  return { ok: true, text: `Signed on ${hands(d.n)} for ${fs.name}: ${fmtCr(d.credits)}; she has ${c.hands} (sails with ${c.min}, full ${c.full}); now ${fmtCr(econ.account.credits)}${c.short ? '' : c.hands - d.n < c.min ? '. Enough to sail' : ''}` };
}
/** Pay off (discharge) n hands from fleet ship i in port: no refund. Commit false: quote. */
function payOffHands(i: number, n: number, commit = true): { ok: boolean; text: string } {
  const fs = fleet.ships[i];
  if (!fs) return { ok: false, text: 'No such ship' };
  const c0 = fleet.crew(fs), k = Math.min(Math.floor(n), c0.hands);
  if (!commit) {
    if (!c0.port) return { ok: false, text: `${fs.name} is not at a station or base with a market: hands are paid off in port` };
    if (!(k >= 1)) return { ok: false, text: c0.hands ? 'Choose a number of hands, one at least' : `${fs.name} has no hands aboard` };
    return { ok: true, text: `Pay off ${k} hand${k === 1 ? '' : 's'} from ${fs.name} (no refund): she would have ${c0.hands - k}${c0.hands - k < c0.min ? `, too few to sail (${c0.min})` : ''}` };
  }
  const d = fleet.payOff(i, n);
  if (!d.ok) return { ok: false, text: d.reason ?? 'Not possible' };
  const c = fleet.crew(fs);
  return { ok: true, text: `Paid off ${d.n} hand${d.n === 1 ? '' : 's'} from ${fs.name}: she has ${c.hands}${c.short ? `, too few to sail (${c.min})` : ''}` };
}
function courtAct(i: number, act: 'cargo' | 'sell' | 'keep'): string {
  const st = ship.docked?.station, fs = fleet.ships[i];
  if (!st || !fs?.prize) return 'Not a prize here';
  const ruling = courtRuling(fs.prize);
  if (act === 'keep') { const no = fleet.keepPrize(i); return no ?? boardSay(`${fs.name} is yours to keep: ${ruling.note}`, 6000); }
  if (act === 'cargo') {
    let got = 0;
    const sold: string[] = [];
    const tmp = { ...econ, account: { ...econ.account, credits: 0, hold: fs.stores.hold } };
    for (const lot of [...fs.stores.hold]) {
      const r = tradeSell(tmp, st.def.id, lot.good, lot.units, state.t);
      if (r.ok) { got += r.credits; sold.push(`${lot.units} ${goodById(lot.good)!.name}`); }
    }
    econ.account.credits += got;
    fleet.reload(fs);
    return boardSay(sold.length ? `Her cargo sold here: ${sold.join(', ')} for ${fmtCr(got)}${fs.stores.hold.length ? ` (${fs.stores.hold.length} lot${fs.stores.hold.length > 1 ? 's' : ''} not traded here)` : ''}` : 'Nothing of hers is traded here', 8000);
  }
  if (fs.stores.hold.length && act === 'sell') {
    // Whatever is still in her hold (goods this market does not trade) is condemned with her: sell it first elsewhere to keep its value.
    fs.stores.hold = [];
  }
  const r = fleet.sellPrize(i, st, true);
  if (!r.ok) return r.reason ?? 'Not possible';
  return boardSay(`${fs.name} condemned and sold: ${fmtCr(r.credits)}. ${ruling.note}`, 8000);
}
// Saved: a clamp holding, a boarding under way, the incidents (for P4).
registerSaveSection('prizes', {
  save: () => ({ clamp: clampHold, boarding: boardingNow ? { id: boardingNow.id, snap: boardingNow.b.snapshot() } : null, incidents }),
  load: (d) => {
    const x = d as { clamp?: ClampHold | null; boarding?: { id: string; snap: BoardingSnap } | null; incidents?: Incident[] } | null;
    clampHold = x?.clamp && typeof x.clamp.id === 'string' && Array.isArray(x.clamp.pos) ? x.clamp : null;
    boardingNow = x?.boarding?.snap ? { id: x.boarding.id, b: Boarding.from(x.boarding.snap) } : null;
    clampPilot = null;
    incidents.length = 0;
    if (Array.isArray(x?.incidents)) incidents.push(...x.incidents);
  },
  reset: () => { clampHold = null; boardingNow = null; clampPilot = null; incidents.length = 0; },
});
/** The boarding lines of the weapons panel. */
function boardView(): BoardView | null {
  const s = boardNpc();
  if (!s || !traffic.present(s, state.t)) return ownBoardView();
  const { p } = npcNow(s);
  const range = Math.hypot(p.x - ship.r.x, p.y - ship.r.y, p.z - ship.r.z);
  const o = oddsFor(s, range), l = loose.get(s);
  const st = herState(s);
  const latched = clampHold?.id === s.id;
  const spot = st === 'struck' && (l?.parts.port ?? 0) >= 0.4 ? 'her port' : 'her hull';
  const clamp = latched ? 'you ride her: Board, or Release' : clampPilot?.id === s.id ? clampPilot.p.status : clampSeen?.id === s.id ? clampSeen.text : st === 'struck' || st === 'disabled' ? 'Clamp on (within 5 km: the autopilot), or bring the clamp onto her by hand' : 'she must strike or be disabled first';
  const b = boardingNow?.id === s.id ? boardingNow.b : null;
  return {
    state: st, odds: o.odds, reasons: o.reasons, hailIn: l?.rec.lastHail !== undefined ? Math.max(0, HAIL_EVERY - (state.t - l.rec.lastHail)) : 0, hails: l?.rec.hails ?? 0,
    clampFitted: clampFitted(), spot, clamp, latched,
    forecast: latched && !b ? boardForecast(s) : null,
    fight: b ? { att: b.att, def: b.def, left: b.ends - state.t, line: b.log[b.log.length - 1]?.text ?? '' } : null,
  };
}
/** The clamp's lines for one of your own adrift (being clamped, or the nearest within 5 km), when no NPC is targeted. */
function ownBoardView(): BoardView | null {
  const fs = clampPilot?.own ? fleet.byId(clampPilot.id) : ownClampable()[0]?.fs;
  if (!fs) return null;
  const why = [fs.prize ? 'a prize' : '', fs.ship.parts.port < PORT_SOUND ? 'port wrecked' : '', fs.ship.accelNow > 0 ? '' : 'drive gives nothing'].filter(Boolean).join(', ');
  const r = fleetPose(fs, state.t).r;
  const range = Math.hypot(r.x - ship.r.x, r.y - ship.r.y, r.z - ship.r.z);
  return {
    own: fs.name, state: `adrift ${fmtDist(range)} off (${why})`, odds: 0, reasons: [], hailIn: 0, hails: 0,
    clampFitted: clampFitted(), spot: fs.ship.parts.port >= PORT_SOUND ? 'her port' : 'her hull', latched: false,
    clamp: clampPilot?.own ? clampPilot.p.status : 'Clamp on (within 5 km: the autopilot), or bring the clamp onto her by hand',
    forecast: null, fight: null,
  };
}
/** window.space.board: for the console and test scripts. */
const boardApi = {
  /** Hail her (the target, or by id): she strikes, or refuses and runs. */
  hail: (id?: string) => hailShip(id),
  /** The surrender odds now, and why. */
  odds: (id?: string) => { const s = boardNpc(id); if (!s) return null; const { p } = npcNow(s); return oddsFor(s, Math.hypot(p.x - ship.r.x, p.y - ship.r.y, p.z - ship.r.z)); },
  /** Clamp on (the autopilot; again: stop): an NPC by id ('n12'), one of your own adrift by fleet id ('s3') or index; none: the target, else your nearest adrift. */
  clamp: (id?: string | number) => clampOn(id),
  /** Your own ships the clamp could take back in tow now (prizes, or a wrecked port or drive) within 5 km, and why each other one cannot. */
  clampable: () => fleet.ships.map((fs, i) => {
    const r = fleetPose(fs, state.t).r;
    return { i, id: fs.id, name: fs.name, km: +(Math.hypot(r.x - ship.r.x, r.y - ship.r.y, r.z - ship.r.z) / 1e3).toFixed(3), port: +fs.ship.parts.port.toFixed(2), drive: +fs.ship.parts.drive.toFixed(2), no: fs === fleet.current ? 'flown' : ownClampNo(fs) };
  }),
  board: () => boardShip(),
  release: (back = 0.3) => release(back),
  /** Prizes in tow: berthed at the station within 5 km. */
  handOver: () => handOver(),
  /** Ship to ship: dock with a ship's port (id 'n12' or one of yours 's3'; default the nearest within 5 km); again: cancel. */
  dock: (id?: string) => dockWithShip(id),
  /** Ships she could dock with now. */
  dockable: () => shipDockCandidates().map((x) => ({ ...x, km: +(x.range / 1e3).toFixed(3) })),
  /** Undock from a ship (as u). */
  undock: () => release(),
  state: () => ({
    target: boardNpc()?.id ?? null, view: boardView(), clamp: clampHold, dockPilot: shipDockPilot ? { id: shipDockPilot.id, phase: shipDockPilot.p.phase, status: shipDockPilot.p.status, last: shipDockPilot.p.last } : null, pilot: clampPilot ? { id: clampPilot.id, own: !!clampPilot.own, phase: clampPilot.p.phase, status: clampPilot.p.status, bumps: clampPilot.p.bumps } : null,
    boarding: boardingNow ? { id: boardingNow.id, result: boardingNow.b.result, att: boardingNow.b.att, def: boardingNow.b.def, lost: boardingNow.b.lost, herLost: boardingNow.b.herLost, log: boardingNow.b.log.map((x) => x.text) } : null,
    hands: fleet.handsOf(fleet.current), tow: fleet.towed(fleet.current).map((x) => x.name),
  }),
  /** Your prizes: index, name, class, where, hands (and the fewest to sail), hull, cargo, court value. */
  prizes: () => fleet.prizes().map(({ i, fs }) => ({ i, name: fs.name, cls: fs.cls, where: fleet.where(fs), hands: fleet.handsOf(fs), needs: minCrew(SHIP_CLASSES[fs.cls].crew), hull: +fs.ship.hull.toFixed(3), cargo: fs.stores.hold.map((x) => `${x.units} ${x.good}`), value: courtValue(SHIP_CLASSES[fs.cls].price, fs.ship.hull), prize: { ...fs.prize } })),
  /** Set prize i's hands to n, moving them from or to the flown ship. */
  crew: (i: number, n: number) => {
    const fs = fleet.ships[i];
    if (!fs || fs === fleet.current) return 'Choose another ship of yours';
    const d = Math.floor(n) - fleet.handsOf(fs);
    const no = d > 0 ? fleet.sendCrew(fleet.current, fs, d) : d < 0 ? fleet.sendCrew(fs, fleet.current, -d) : null;
    return no ?? `${fs.name}: ${fleet.handsOf(fs)} hands; ${fleet.current.name}: ${fleet.handsOf(fleet.current)}`;
  },
  sail: (i: number, stationId?: string) => sailPrize(i, stationId),
  /** Tow: take prize i (lying free within 150 m, under 0.6 m/s) back on your clamp as she lies; no argument: what is in tow. */
  tow: (i?: number) => {
    if (i === undefined) return fleet.towed(fleet.current).map((x) => x.name);
    const fs = fleet.ships[i];
    if (!fs || fs === fleet.current || fs.tow || fs.sail || fs.ship.docked || fs.ship.landed || fs.carriedBy) return 'Choose a ship of yours lying free';
    if (!clampFitted()) return 'No boarding clamp fitted';
    if (clampHold || fleet.towed(fleet.current).length) return 'Your clamp is in use';
    const o = fs.ship;
    if (o.parent !== ship.parent) return `${fs.name} is not near`;
    const d = vec3(o.r.x - ship.r.x, o.r.y - ship.r.y, o.r.z - ship.r.z);
    const dv = Math.hypot(o.v.x - ship.v.x, o.v.y - ship.v.y, o.v.z - ship.v.z);
    if (Math.hypot(d.x, d.y, d.z) > 150 || dv > 0.6) return `Bring the clamp to her: ${fmtDist(Math.hypot(d.x, d.y, d.z))} off, ${dv.toFixed(2)} m/s (within 150 m and 0.6 m/s)`;
    const inv: Quat = [-ship.q[0], -ship.q[1], -ship.q[2], ship.q[3]];
    const pos = qrotate(inv, d, vec3());
    fleet.attachTow(fs, fleet.current, pos, qmul(inv, o.q), Math.hypot(pos.y, pos.z));
    return boardSay(`${fs.name} on your clamp: in tow`, 5000);
  },
  sell: (i: number) => courtAct(i, 'sell'),
  sellCargo: (i: number) => courtAct(i, 'cargo'),
  keep: (i: number) => courtAct(i, 'keep'),
  incidents: () => incidents.map((x) => ({ ...x, seen: x.seen.map((s) => `${s.port} +${(s.t - x.t).toFixed(1)} s`) })),
};
// ---------- mining ----------
// Digging ore while landed, with mining gear fitted (src/sim/mining.ts; the
// panel is src/ui/mining.ts). Key 4 starts and stops it; lifting off stops it.
// The ore goes into the hold through an ore store, and its mass into the ship
// through cargoChanged, a tonne at a time as the dig rate delivers it.
let mining = newMining();
const oreStores = [holdStore(() => econ)];
const miningPanel = createMiningPanel(() => void toggleMining());
/** The gear on the hull, shown when fitted; the boom swings out while digging. */
const rig = buildMiningRig();
shipView.object.add(rig);
let rigDeploy = 0;
let refineryCache = { at: -Infinity, key: '', best: null as { name: string; value: number } | null };
function miningSite() {
  const L = ship.landed, g = gearById(econ.account.gear);
  if (L && g && captures.sourceOf(ship.parent)) return rockSite(ship.parent.def, g); // a captured rock, clamped or on her legs: worked whole (sim/capture.ts)
  return L && !L.clamped && g ? siteAt(ship.parent.def, L.lat, L.lon, g) : null; // (clamped nose-first the excavator cannot reach the ground)
}
function startDig(): string {
  if (!ship.landed) return say('Mining: land first'), 'Not landed';
  if (ship.landed.clamped && !captures.sourceOf(ship.parent)) return say('Mining: clamped nose-first, the excavator cannot reach the ground; land on her legs'), 'Clamped';
  if (!econ.account.gear) return say('Mining: no gear fitted (b: station services at a yard)'), 'No gear';
  if (landedPad()) return say("Mining: not on a base's pad; land on open ground"), 'On a pad';
  const site = miningSite();
  if (!site) return say('Nothing here to dig'), 'Nothing to dig';
  if (oreStores.every((s) => s.room() <= 0)) return say('Mining: the hold is full'), 'Hold full';
  startMining(mining, site, state.t);
  say(`Digging ${site.ore === 'metalore' ? 'metal' : site.ore === 'carbonore' ? 'carbon-rich' : 'stony'} ore: ${site.rate.toFixed(site.rate < 10 ? 2 : 0)} t/h at grade ${(site.grade * 100).toFixed(0)}%`);
  return 'Digging';
}
function toggleMining(): string {
  if (mining.on) return stopMining(mining), say('Mining stopped'), 'Stopped';
  return startDig();
}
/** Each frame: the ore dug since last time, exactly, however fast time runs. */
function miningTick(): void {
  if (!mining.on) return;
  const site = miningSite();
  if (!ship.landed || !site || landedPad()) {
    stopMining(mining);
    return void say(ship.landed ? 'Mining stopped' : 'Mining stopped: lifted off');
  }
  // A captured rock is dug away whole: no more ore than is left in it, its mass going down as it comes aboard.
  const rock = captures.sourceOf(ship.parent) ? ship.parent : null;
  const r = mineTo(mining, site, state.t, rock ? cappedStores(oreStores, () => oreLeftT(rockMass(rock), site.grade)) : oreStores);
  if (rock && r.added) rockDug(rock, r.added, site.grade);
  if (r.added) cargoChanged();
  if (rock && oreLeftT(rockMass(rock), site.grade) < 1) return void rockUsedUp(rock);
  if (r.full) say('Hold full: mining stopped', 8000);
}
/** The mining panel, while landed. */
function drawMining(dt: number): void {
  rig.visible = !!econ.account.gear;
  const want = mining.on ? 1 : 0;
  if (rigDeploy !== want) setRigDeploy(rig, (rigDeploy = want > rigDeploy ? Math.min(1, rigDeploy + dt / 4) : Math.max(0, rigDeploy - dt / 4)));
  const show = !!ship.landed && !starMap.open && !cross.ship;
  miningPanel.show(show);
  if (!show) return;
  const site = miningSite(), H = here();
  const ids = stations.filter((b) => sysOf(b) === H).map((b) => b.def.id);
  const key = `${site?.ore}|${ids.join()}`;
  if (site && (performance.now() - refineryCache.at > 1000 || refineryCache.key !== key)) {
    refineryCache = { at: performance.now(), key, best: bestRefinery(econ, ids, site.ore, econ.account.holdCapacity, state.t) };
  }
  miningPanel.draw({
    bodyName: ship.parent.def.name,
    gear: !!econ.account.gear,
    yards: stations.filter((b) => sysOf(b) === H && gearSoldAt(econ, b.def.id)).map((b) => b.def.name),
    onPad: !!landedPad(),
    site,
    on: mining.on,
    holdUsed: cargoMass(econ.account),
    holdCapacity: econ.account.holdCapacity,
    oreAboard: site ? econ.account.hold.find((l) => l.good === site.ore)?.units ?? 0 : 0,
    refinery: site ? refineryCache.best : null,
    note: '',
  });
}
registerSaveSection('mining', {
  save: () => snapshotMining(mining),
  load: (d) => void (mining = restoreMining(d)),
  reset: () => void (mining = newMining()),
});
/** window.space.mining: for the console and test scripts. */
const miningApi = {
  state: () => ({ ...mining, gear: econ.account.gear, load: shipLoad(econ.account), accel: ship.accel, dvCapacity: ship.dvCapacity }),
  /** Fit the gear for nothing (testing). */
  fit: () => ((econ.account.gear = MINING_GEAR.id), cargoChanged(), `${MINING_GEAR.name} fitted (${MINING_GEAR.mass} t)`),
  unfit: () => ((econ.account.gear = null), stopMining(mining), cargoChanged(), 'Gear removed'),
  start: () => startDig(),
  stop: () => (stopMining(mining), 'Stopped'),
  site: () => {
    const s = miningSite() ?? (ship.landed ? siteAt(ship.parent.def, ship.landed.lat, ship.landed.lon) : null);
    return s ? { rock: s.rock, ore: s.ore, grade: +s.grade.toFixed(3), rate: +s.rate.toFixed(3), energyKJ: +(s.energy / 1000).toFixed(1), key: s.key } : null;
  },
};

// ---------- the rock grapple ----------
// Clamping on nose-first to a small rock and pushing it (src/sim/grapple.ts,
// docs/mining.md stage 1d). Key 5: the clamping autopilot to the pole nearest
// her; u lets go. Clamped, the rock's mass is counted in her drive and tanks
// (cargoChanged), and pushes are planned in the Manoeuvre plan (n).
const grappleModel = buildGrapple();
shipView.object.add(grappleModel);
/** The Packet's optional arms (a turret, a clamp: sim/arms.ts), shown when fitted (dressActive). */
const packetArms = buildPacketArms();
shipView.object.add(packetArms);
let lastClamp = '', lastRockVersion = 0, lastOrbitRedraw = 0;
/** The mass of the rock she is clamped to, kg; 0 if none. */
function clampedRockKg(): number {
  const r = ship.clampedTo;
  return r ? rockMass(r) : 0;
}
/** Each frame, after the ship has moved. */
function grappleTick(): void {
  // A hoy is an asteroid tug: her grapple is built in (her own clamp gear on the model), so one taken as a prize has it too.
  const builtIn = GRAPPLE_BUILT_IN.has(fleet.current.cls);
  econ.account.grappleBuiltIn = builtIn;
  if (builtIn && !econ.account.grapple) {
    econ.account.grapple = GRAPPLE.id;
    cargoChanged(); // her figures with it (sim/fleet.ts reload: the grapple's mass)
  }
  ship.grapple = grappleById(econ.account.grapple);
  grappleModel.visible = !!ship.grapple && !builtIn; // the Packet's boom grapple; the hoy's clamps are part of her model
  setGrappleDeploy(grappleModel, ship.grappleDeployed); // stowed along her shoulders, or out on its booms (sim/grapple.ts grapplePose)
  const id = ship.clampedTo?.def.id ?? '';
  if (id !== lastClamp) {
    lastClamp = id;
    cargoChanged(); // the rock's mass in, or out, with the same propellant aboard
    trajectoryKey = '';
  }
  if (ship.rockVersion !== lastRockVersion) {
    lastRockVersion = ship.rockVersion;
    sys.update(state.t); // the rock where its new orbit has it this frame
    const now = performance.now();
    const rock = ship.clampedTo;
    if (rock && (now - lastOrbitRedraw > 500 || !ship.burn)) {
      lastOrbitRedraw = now;
      remakeOrbit(rock);
    }
  }
  const note = ship.pushNote;
  if (note && note.t !== lastPushNote) {
    lastPushNote = note.t;
    say(`Cannot push: ${note.reason}`, 9000);
  }
}
let lastPushNote = -Infinity;
/** Clamp on at the pole of this rock nearest her, by the autopilot (key 5). */
function clampAtPole(pole?: 1 | -1): string {
  const body = rockAtHand(!!ship.grapple && !ship.clampedTo);
  if (ship.clampedTo) return say(`Already clamped to ${body.def.name}: u lets go`), 'Clamped';
  if (!ship.grapple) return say('No rock grapple fitted (b: station services at a yard)'), 'No grapple';
  const no = clampRefusal(body) ?? enterRock(body);
  if (no) return say(no, 7000), no;
  const ground = groundFor(body);
  if (!ground) return say(`No ground model for ${body.def.name}`), 'No ground';
  const p = pole ?? (toFixedAxes(bodyFrame(body, ship.t), ship.r).z >= 0 ? 1 : -1);
  const at = polePoint(body, ground, p);
  return startSurface(() => SurfacePilot.clamp(ship, body, { lat: at.lat, lon: at.lon }, 'axis'));
}
/**
 * Clamp on near the equator (the Rock row's "Clamp at equator"): the square
 * face nearest under her (grapple.ts equatorPoint), down the radial line, so
 * her thrust passes through the centre. From there the pair is pushed across
 * the spin axis in pulses as the rock turns.
 */
function clampAtEquator(): string {
  const body = rockAtHand(!!ship.grapple && !ship.clampedTo);
  if (ship.clampedTo) return say(`Already clamped to ${body.def.name}: u lets go`), 'Clamped';
  if (!ship.grapple) return say('No rock grapple fitted (b: station services at a yard)'), 'No grapple';
  const no = clampRefusal(body) ?? enterRock(body);
  if (no) return say(no, 7000), no;
  const ground = groundFor(body);
  if (!ground) return say(`No ground model for ${body.def.name}`), 'No ground';
  const f = toFixedAxes(bodyFrame(body, ship.t), ship.r);
  const at = equatorPoint(ground, Math.atan2(f.y, f.x) * 180 / Math.PI);
  return startSurface(() => SurfacePilot.clamp(ship, body, { lat: at.lat, lon: at.lon }, 'radial'));
}
function clampAtPoint(lat: number, lon: number): string {
  if (!ship.grapple) return say('No rock grapple fitted (b: station services at a yard)'), 'No grapple';
  const body = rockAtHand(true), no = enterRock(body);
  if (no) return say(no, 7000), no;
  return startSurface(() => SurfacePilot.clamp(ship, body, { lat, lon }, 'radial'));
}
/** Let go of the rock (u): the screws back out and she drifts off along her axis; the pilot has her. */
function releaseRock(): string {
  const rock = ship.clampedTo;
  if (!rock) return say('Not clamped to anything'), 'Not clamped';
  stopSurface();
  ship.release();
  if (isBoulder(rock) || isRingPiece(rock)) ship.changeFrame(rock.parent!); // its pull is nothing: count her round the Sun (or Saturn) again
  ship.stowGrapple(); // the booms run in and fold back along her shoulders
  grappleTick();
  setFlight(true);
  say(`Let go of ${rock.def.name}: drifting off at 0.25 m/s, the grapple stowing. Hand control`, 7000);
  return 'Released';
}
/** Run the grapple out, or stow it (shift+5; space.grapple.deploy / stow). */
function grappleToggle(want?: 0 | 1): string {
  if (!ship.grapple) return say('No rock grapple fitted (b: station services at a yard)'), 'No grapple';
  const out = want ?? (ship.grappleWant ? 0 : 1);
  const no = out ? ship.deployGrapple() : ship.stowGrapple();
  if (no) return say(no, 6000), no;
  const line = out ? `Grapple running out: booms slewing forward, ${GRAPPLE_RIG.seconds} s` : `Grapple stowing along her shoulders, ${GRAPPLE_RIG.seconds} s`;
  say(line, 5000);
  return line;
}
/** A captured rock's line: what it is, what it would fetch and where, and how it stands against the nearest station. */
function rockLine(rock: Body): string | null {
  const h = captures.haul(rock);
  if (!h) return null;
  const best = haulBuyers(econ, stations.map((b) => b.def.id), h)[0], at = stationBeside(rock);
  const near = at ? deliveryRefusal(at.gap, at.speed, at.st.def.name) : null;
  return `rock    ${HAUL_ROCK_NAME[h.rock]}, grade ${Math.round(h.grade * 100)}%   ${best ? `worth ${best.credits.toLocaleString('en-GB')} cr at ${best.name}` : 'no station here takes rock'}` +
    (at ? `   ${near ? `${fmtDist(at.gap)} from ${at.st.def.name} at ${fmtSpeed(at.speed)}` : `<b>alongside ${at.st.def.name}</b>: 8 delivers it`}` : '');
}
/** The HUD's lines while clamped. */
function grappleHud(lines: string[]): void {
  const L = ship.landed!, rock = ship.parent;
  const M = rockMass(rock), fig = classFigures(flownClass(), shipLoad(econ.account) + fleet.carriedMass(fleet.current), M / 1000);
  const rep = ship.pushReport();
  const why = ship.pushRefusal();
  const t = (kg: number) => `${Math.round(kg / 1000).toLocaleString('en-GB')} t`;
  lines.push(`<b>CLAMPED</b> nose-first to ${rock.def.name}   ${fmtLatLon(L.lat, L.lon)}   u: let go`);
  lines.push(`pair    ${t(M)} rock + ${t(fig.mass - M)} ship = ${t(fig.mass)}   push ${(fig.push / 1e6).toFixed(1)} MN   accel ${ship.accel.toExponential(2)} m/s²   Δv left ${fmtSpeed(ship.dvLeft)}`);
  const rl = rockLine(rock);
  lines.push(rl ?? `rock    ${wholeSaleRefusal(rock.def.name, M)}`);
  if (rep) {
    const deg = (x: number) => (x * 180 / Math.PI).toFixed(0);
    const reach = rep.polar ? `at a pole: pushes along the spin axis (${rep.axis.z < 0 ? 'south' : 'north'}ward)` : `nose sweeps a cone of ${deg(rep.offAxis)}° round the spin axis`;
    lines.push(why ? `push    <b>refused</b>: ${why}`
      : `push    ${reach}   line ${rep.miss.toFixed(0)} m from the centre (${rep.missMax.toFixed(0)} allowed)   n: plan a push${ship.burn ? `   <b>PUSHING</b> ${ship.pushFiring ? 'firing' : 'waiting for the window'}` : ''}`);
    // The hand throttle fires only in the window of its aim (the Push row's way): say which, and whether she is in it.
    const h = why ? null : ship.handPush();
    if (h && !ship.burn) {
      const aim = typeof ship.pushAim.dir === 'string' ? ship.pushAim.dir : 'fixed';
      if (!h.ok) lines.push(`hand    ${aim}: <b>out of reach</b>: ${h.reason}`);
      else {
        const ph = pushPhase(rock, L, ship.t, h.dir, pushWindow(ship.pushAim.window));
        const cue = ph.always ? 'drive fires throughout' : ph.open ? `<b>IN WINDOW</b>, closes in ${fmtDuration(ph.closes)}` : `out of window, opens in ${fmtDuration(ph.opens)}`;
        lines.push(`hand    ${aim}${h.always ? '' : ` ±${deg(h.window)}°`}: ${Math.round(h.efficiency * 100)}% along it for ${Math.round(h.duty * 100)}% of the turn   ${cue}${ship.controls.main > 0 ? (ship.pushFiring ? '   <b>FIRING</b>' : '   throttle open, waiting') : ''}`);
      }
    }
  }
}
// ---------- air: drag, heating, loads (src/sim/aero.ts, src/sim/airflight.ts) ----------

const FACE_NAMES = { tail: 'tail', nose: 'nose', belly: 'belly', side: 'flank' } as const;

/** HUD lines while she is in air. */
function airHud(lines: string[]): void {
  const a = ship.airNow;
  if (!a || ship.crashed) return;
  const T = ship.skin.T[a.hottest], mat = MATERIALS[ship.skinOf(a.hottest)];
  const heat = a.heat[a.hottest], lim = steadyLimit(ship.skinOf(a.hottest));
  const trim = ship.burn ? 'nose along the burn' : a.swung ? '<b>swung tail-first</b> (the air is too strong to hold her)' : ship.airTrim
    ? `${ship.airTrim.mode === 'belly' ? `belly-first ${Math.round(((ship.airTrim.alpha ?? 50 * Math.PI / 180) * 180) / Math.PI)}°` : ship.airTrim.mode === 'tail' ? 'tail-first' : ship.airTrim.mode === 'nose' ? 'nose-first' : 'broadside'}, bank ${Math.round((ship.airTrim.bank * 180) / Math.PI)}°`
    : 'held as she is';
  const warn = (on: boolean, x: string) => (on ? `<b>${x}</b>` : x);
  const g = Math.hypot(a.gAxial, a.gLateral);
  lines.push(`<b>IN AIR</b>   ${ship.parent.def.name} ${fmtDist(a.h)} up   q <b>${a.q < 1e4 ? `${a.q.toFixed(a.q < 10 ? 2 : 0)} Pa` : `${(a.q / 1e3).toFixed(1)} kPa`}</b>   Mach ${a.mach.toFixed(1)}   air ${a.rho.toExponential(2)} kg/m³   ${(a.alpha * 180 / Math.PI).toFixed(0)}° off tail-first: ${trim}`);
  lines.push(`        heat ${warn(heat > lim, `${(heat / 1e3).toFixed(1)} kW/m²`)} on her ${FACE_NAMES[a.hottest]} (${mat.name}, ${(lim / 1e3).toFixed(0)} steady)   skin ${warn(a.near > 0.8, `${T.toFixed(0)} K`)}${Number.isFinite(mat.Tmax) ? ` of ${mat.Tmax}` : ''}   taken ${(ship.skin.Q[a.hottest] / 1e6).toFixed(1)} MJ/m²${ship.shield?.material === 'ablator' || ship.builtAbl > 0 ? `   ablator ${ship.skin.abl.toFixed(1)} kg/m²` : ''}`);
  lines.push(`        load ${warn(g > AIR_RULES.gWarn || a.gAxial > 0.8 * AIR_RULES.gAxial || a.gLateral > 0.8 * AIR_RULES.gLateral, `${g.toFixed(2)} g`)} (${a.gAxial.toFixed(2)} along, ${a.gLateral.toFixed(2)} across; limits ${AIR_RULES.gAxial}, ${AIR_RULES.gLateral})   peaks ${(ship.airPeak.heat / 1e3).toFixed(1)} kW/m², ${ship.airPeak.g.toFixed(2)} g${ship.legsLost ? '   <b>legs torn off</b>' : ''}${ship.gearAtRisk ? `   <b>legs down: raise them (y) before ${AIR_RULES.tearQ} Pa tears them off</b>` : ''}`);
}

/** HUD lines in a giant's deep air (sim/giant.ts): pressure, temperature, the deck she is in, her crush rating, whether she can climb back out. */
/** A tender's drive: the mode, both tanks, and the torch held near a floating station. */
function driveModeLine(): string {
  const t = ship.tanks;
  if (!ship.dual || !t) return '';
  const tonnes = (kg: number) => `${(kg / 1000).toFixed(kg < 10e3 ? 2 : 1)} t`;
  const mode = ship.dual.mode === 'torch' ? '<b>TORCH</b> (water, 10,000 km/s)' : '<b>WET</b> (hydrogen, 10 km/s)';
  const held = ship.torchHeld ? `   <b>${ship.torchHeld}</b>` : '';
  return `drive ${mode}   water ${tonnes(t.torch.kg)} / ${tonnes(t.torch.fullKg)}   hydrogen ${tonnes(t.wet.kg)} / ${tonnes(t.wet.fullKg)}   ; switches${held}`;
}

function giantHud(lines: string[]): void {
  if (!ship.airNow || ship.crashed) return;
  const g = giantReadout(ship.parent, ship.r, ship.t, ship);
  if (!g) return;
  const c = g.crush;
  const crush = c.over > 0 ? `<b>CRUSHING: ${Math.round(c.over * 100)}% to collapse at ${(c.collapse / 1e5).toFixed(1)} bar</b>` : `hull rated ${ship.crushBar} bar`;
  lines.push(`<b>DEEP AIR</b>   ${(g.height / 1e3).toFixed(1)} km ${g.height < 0 ? 'below' : 'above'} 1 bar   <b>${g.bar.toFixed(g.bar < 0.1 ? 3 : 2)} bar</b>   ${g.T.toFixed(0)} K   ${g.deck}   terminal fall speed ${fmtSpeed(g.terminal)} (drive off)   ${crush}`);
  lines.push(`        ${g.climb.ok ? g.climb.text : `<b>${g.climb.text}</b>`}`);
}

/** Each frame: fittings the air has torn off come off her account; the mining gear's place under her keel is known to the ship. */
let airWas: { body: string; apo: number } | null = null;
function airTick(): void {
  // Out of the air again: time warp stops (as on docking), so one aerobraking pass is not followed by more unseen.
  if (ship.airNow && !airWas) airWas = { body: ship.parent.def.name, apo: ship.el.e < 1 ? ship.el.a * (1 + ship.el.e) : Infinity };
  else if (!ship.airNow && airWas) {
    // Not while an autopilot is flying her up or down: the climb carries on to its orbit (the owner, at Venus,
    // took the stop and the aerobraking note for the end of the climb).
    const apo = ship.el.e < 1 ? ship.el.a * (1 + ship.el.e) : Infinity;
    const R = ship.parent.def.radius;
    // (Not when she was put somewhere by a hook: an apoapsis under the ground is no way out of an air.)
    if (!ship.crashed && !ship.landed && !surface && ship.parent.def.name === airWas.body && !(apo < R)) {
      state.warp = 0;
      say(Number.isFinite(apo) && Number.isFinite(airWas.apo)
        ? `Out of ${airWas.body}'s air: apoapsis ${fmtDist(apo - R)}, down ${fmtDist(airWas.apo - apo)}; peak ${(ship.airPeak.heat / 1e3).toFixed(1)} kW/m², ${ship.airPeak.g.toFixed(2)} g`
        : `Out of ${airWas.body}'s air`, 10000);
    }
    airWas = null;
  }
  for (const l of ship.airLosses.splice(0)) {
    if (l.what === 'gear' && econ.account.gear) {
      econ.account.gear = null;
      cargoChanged();
      say('The air tore the mining gear off her keel', 8000);
    } else if (l.what === 'grapple' && econ.account.grapple) {
      econ.account.grapple = null;
      cargoChanged();
      say('The air tore the grapple off her nose', 8000);
    } else if (l.what === 'legs') say('The air tore her landing legs off: a yard\'s repairs fit new ones', 8000);
  }
  ship.keelGear = !!econ.account.gear;
}

// ---------- re-entry glow: the sim's figures for render/reentry.ts ----------

/** A look at the glow without flying an entry (space.air.glowTest), or null. */
let glowTest: { heat: number; skin: number; face: Face; V: number } | null = null;
/** How charred each built-in ablative face looks (kept for the session: an ablator does not un-char). */
const charMem: Record<Face, number> = { tail: 0, nose: 0, belly: 0, side: 0 };
const rInput: ReentryInput = {
  u: [-1, 0, 0], heat: { tail: 0, nose: 0, belly: 0, side: 0 }, skinT: { tail: 0, nose: 0, belly: 0, side: 0 }, char: { tail: 0, nose: 0, belly: 0, side: 0 },
  airId: 'earth', gas: 'air', gamma: 1.4, molar: 0.029, T: 250, V: 0, mach: 0, rn: 10,
};
const rQ = new THREE.Quaternion(), rV = new THREE.Vector3();
const FACE_AXIS: Record<Face, [number, number, number]> = { tail: [-1, 0, 0], nose: [1, 0, 0], belly: [0, 0, -1], side: [0, 1, 0] };

/** How charred each face is, 0..1: a fitted ablator by what is used of it, a built-in one by the heat it has soaked up. */
function charOf(f: Face): number {
  const sh = ship.shield;
  if (sh?.material === 'ablator' && sh.face === f) {
    const left = sh.areal ? Math.max(0, ship.skin.abl / sh.areal) : 1;
    return ship.skin.Q[f] > 1e6 || left < 1 ? (left > 0 ? 0.35 + 0.65 * (1 - left) : 1) : 0;
  }
  if (ship.aero.built?.[f] === 'ablator') {
    charMem[f] = Math.max(charMem[f], 1 - Math.exp(-ship.skin.Q[f] / 20e6));
    return charMem[f];
  }
  return 0;
}

/** The figures for the glow this frame: from her flight through the air, or the glow test; null when there is nothing to draw. */
function reentryInput(): ReentryInput | null {
  const a = ship.airNow;
  const air = airOf(ship.parent.def) ?? airOf(sys.get('earth').def)!;
  rInput.airId = air.id; rInput.gas = air.gas; rInput.gamma = air.gamma; rInput.molar = air.M;
  for (const f of FACES) rInput.char[f] = charOf(f);
  if (glowTest) {
    const g = glowTest;
    rInput.u = [...FACE_AXIS[g.face]]; // moving that face first
    for (const f of FACES) {
      rInput.heat[f] = f === g.face ? g.heat : 0.1 * g.heat;
      rInput.skinT[f] = f === g.face ? g.skin : SKIN_COLD + 0.35 * (g.skin - SKIN_COLD);
    }
    rInput.T = 250; rInput.V = g.V; rInput.mach = g.V / 300; rInput.rn = ship.aero.rn[g.face];
    return rInput;
  }
  if (!a || ship.crashed || ship.landed || ship.docked) {
    // Out of the air her skin cools from red heat over minutes (the sim brings ship.skin up to date only on the
    // next entry, so cool it here for the eye as aero.ts coolSkin would): show it while it is warm enough to glow.
    if (ship.crashed) return null;
    let warm = false;
    for (const f of FACES) {
      rInput.heat[f] = 0;
      rInput.skinT[f] = coolSkin(ship.skin.T[f], ship.t - ship.skin.t);
      warm ||= rInput.skinT[f] > 650;
    }
    if (!warm) return null;
    rInput.V = 0; rInput.mach = 0;
    return rInput;
  }
  // Her motion through the air (the air turns with the world), in her own axes.
  const r = ship.r, v = ship.v, w = bodyFrame(ship.parent, ship.t).w;
  rV.set(v.x - (w.y * r.z - w.z * r.y), v.y - (w.z * r.x - w.x * r.z), v.z - (w.x * r.y - w.y * r.x));
  rQ.set(ship.q[0], ship.q[1], ship.q[2], ship.q[3]).invert();
  rV.applyQuaternion(rQ).normalize();
  rInput.u = [rV.x, rV.y, rV.z];
  let hot: Face = 'tail';
  for (const f of FACES) {
    rInput.heat[f] = a.heat[f];
    rInput.skinT[f] = ship.skin.T[f];
    if (a.heat[f] > a.heat[hot]) hot = f;
  }
  rInput.T = a.T; rInput.V = a.V; rInput.mach = a.mach; rInput.rn = ship.aero.rn[hot];
  return rInput;
}

/**
 * window.space.air: for the console and test scripts. pass() and entry()
 * put her (the flown ship) on an orbit a minute or two short of a body's
 * air: a Mars aerobraking pass, or an entry from low orbit.
 */
const airApi = {
  state: () => {
    const a = ship.airNow, air = airOf(ship.parent.def);
    return {
      body: ship.parent.def.id, top: air ? air.top : null, inAir: !!a, trim: ship.airTrim, shield: ship.shield?.id ?? null,
      height: a?.h, q: a?.q, mach: a?.mach, rho: a?.rho, alpha: a ? (a.alpha * 180) / Math.PI : undefined, heat: a ? { ...a.heat } : undefined,
      gAxial: a?.gAxial, gLateral: a?.gLateral, skin: { T: { ...ship.skin.T }, Q: { ...ship.skin.Q }, abl: ship.skin.abl },
      peak: { ...ship.airPeak }, hull: ship.hull, mass: ship.airMass, legsLost: ship.legsLost, next: ship.nextEvent.kind,
    };
  },
  /** Hold a trim in air: 'tail' | 'broadside' | 'belly' | 'nose', or null to hold her by hand. Bank and alpha in degrees. */
  trim: (mode: AirTrim['mode'] | null, bankDeg = 0, alphaDeg = 50) => {
    ship.setTrim(mode ? { mode, bank: (bankDeg * Math.PI) / 180, alpha: (alphaDeg * Math.PI) / 180 } : null);
    trajectoryKey = '';
    return mode ? `Holding ${mode}${mode === 'belly' ? ` ${alphaDeg}°` : ''}, bank ${bankDeg}°` : 'No trim: as she is held';
  },
  /**
   * The re-entry glow without flying an entry: heatKw (kW/m^2) on one face (default her tail), its skin at skinK,
   * the others a little warm, at speedKms through the parent's air (Earth's if she has none). glowTest(null) ends it.
   */
  glowTest: (heatKw: number | null = 500, skinK = 1500, face: Face = 'tail', speedKms = 7.5) => {
    if (heatKw === null) {
      glowTest = null;
      return 'Glow test off';
    }
    if (!FACES.includes(face)) return `No face ${face}: ${FACES.join(', ')}`;
    glowTest = { heat: heatKw * 1e3, skin: skinK, face, V: speedKms * 1e3 };
    return `Glow test: ${heatKw} kW/m² on her ${face}, skin ${skinK} K, ${speedKms} km/s`;
  },
  /** The glow's last figures: skin brightness, shock-layer level, stand-off (m), wake e-folding (m), stagnation temperature (K), size on screen (px). */
  glow: () => ({ ...reentry.last, shape: { ...reentry.shape } }),
  shields: () => HEAT_SHIELDS.map((x) => ({ id: x.id, name: x.name, face: x.face, material: x.material, mass: x.mass, price: x.price })),
  /** Fit a heat shield (free, for testing; yards do not sell them yet), or none. */
  shield: (id: string | null) => {
    const sh = shieldById(id);
    if (id && !sh) return `No shield ${id}: ${HEAT_SHIELDS.map((x) => x.id).join(', ')}`;
    ship.fitShield(sh);
    trajectoryKey = '';
    return sh ? `${sh.name} fitted` : 'Shield removed';
  },
  /** An aerobraking pass: an orbit apoKm x periKm (vacuum periapsis) round a body, a couple of minutes short of its air. Default: Mars, 20,000 x 65 km, broadside. */
  pass: (bodyId = 'mars', periKm = 65, apoKm = 20000, mode: AirTrim['mode'] | null = 'broadside', polar = true) => {
    const air = airOf(sys.get(bodyId).def);
    if (!air) return `${bodyId} has no air`;
    const msg = toOrbit(bodyId, air.top / 1e3 + 50, 0);
    if (!msg.startsWith('In a')) return msg;
    const b = sys.get(bodyId), e = entryState(b, { apo: apoKm * 1e3, peri: periKm * 1e3, t: state.t, lead: 120, polar });
    ship.place(b, e.r, e.v, state.t);
    ship.setTrim(mode ? { mode, bank: 0 } : null);
    trajectoryKey = '';
    placeShip();
    return `Two minutes short of ${b.def.name}'s air (top ${(air.top / 1e3).toFixed(0)} km), on a ${apoKm} x ${periKm} km orbit, ${mode ?? 'untrimmed'}`;
  },
  /**
   * Land through the air with the entry guidance (sim/entry.ts): at a base (site id; default the
   * nearest on the body she is round), from a low orbit. The Lighter on Earth: deorbit burn, lifting
   * entry steered by bank, airbrake on her engines, touchdown.
   */
  land: (siteId?: string) => landAtPad(siteId),
  /** The entry guidance now: phase, bank (deg, flown and commanded), predicted miss (km down and across range), load and heating now and at peak. */
  entryState: () => surface?.entryReport() ?? null,
  /**
   * The sky seen from inside an air (render/airsky.ts): on or off, or (no argument) its figures now: also the
   * direct sunlight's share (sunVeil), the light for the exposure, in a cloud deck its fluxes and fog
   * visibility, and the world in front of the stars (render/skyveil.ts) with the stars' transmission overhead.
   */
  sky: (on?: boolean) => {
    if (on !== undefined) airSky.enabled = on;
    const up = skyVeil.def ? skyVeil.transmit(skyVeil.up) : null;
    return {
      on: airSky.enabled, ...airSky.last, sunVeil: airSky.sunVeil, light: airSky.light,
      starsBehind: skyVeil.def ? { body: skyVeil.def.id, heightKm: skyVeil.h / 1e3, zenith: up } : null,
    };
  },
  /**
   * The cloud decks round her as sheets with depth (render/clouddecks.ts), inside an air with decks (Jupiter's at 1.2
   * bar): on or off, lightning on or off, or (no argument) what is drawn (sheets, the decks below and above, the flash
   * now, CPU ms, and per sheet: its height from the eye, reach and share of the screen); 'debug' paints the sheets magenta. figures: render/clouddecks.ts DECK_SHEETS (reach, flash rate and gain act at once; shades, cell and cover on reload).
   */
  decks: (on?: boolean | 'debug', lightning?: boolean) => {
    // 'debug': every drawn sheet painted solid magenta (again, or decks(true), to end it).
    if (on === 'debug') airSky.sheets.debug(!airSky.sheets.debugOn);
    else if (on !== undefined) { airSky.sheets.enabled = on; airSky.sheets.debug(false); }
    if (lightning !== undefined) airSky.sheets.lightning = lightning;
    return { on: airSky.sheets.enabled, debug: airSky.sheets.debugOn, lightning: airSky.sheets.lightning, ...airSky.sheets.last, figures: DECK_SHEETS };
  },
  /**
   * The thick-air correction to the sky's light (render/airsky.ts THICK_AIR: under a deep haze, as Titan's, only
   * what the column lets down lights the ground): on or off to compare (no argument: as it is), with the figures at
   * the eye: the sky light on the ground (pi times the zenith, per unit sunlight), the direct sunlight left, and for
   * 300 m and 5 km of air the transmission and the ground's share of what is seen (albedo 0.15 ground).
   */
  thick: (on?: boolean) => {
    if (on !== undefined) setThickAir(on);
    const b = airAround(camera.position.x, camera.position.y, camera.position.z) ?? ship.parent;
    const s = skyOf(b.def);
    if (!s) return { on: THICK_AIR.on, body: b.def.id, sky: null };
    const h = Math.max(0, airSky.last.heightKm * 1e3), mu = airSky.last.muSun || 0.9, R = b.def.radius;
    const r3 = (v: number[]) => v.map((x) => +x.toFixed(4));
    // Per unit sunlight on a surface facing the sun; top of the air gives level ground mu (the sun's cos zenith).
    const E = skyLightOnGround(s, R, h, mu), sunT = skyTransmission(s, R, h, Math.max(0, mu));
    const raw = skyLightOnGround(s, R, h, mu, { raw: true }), want = clearDownFlux(s, h, mu);
    const direct = sunT.map((t) => t * Math.max(0, mu));
    const total = [0, 1, 2].map((c) => E[c] + direct[c]);
    const lum = (v: number[]) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    const f = hazeFigures(b.def, h, mu, SKY_GAIN);
    // In drawn units, as the haze's light (sky units times the sky's gain): ground of albedo 0.15 lit by sun and sky.
    const ground = [0, 1, 2].map((c) => (0.15 * LIGHT_UNIT * total[c]) / Math.PI);
    const at = (d: number) => f ? [0, 1, 2].map((c) => {
      const T = Math.exp(-f.beta[c] * d), add = 0.5 * (f.toSun[c] + f.away[c]) * (1 - T);
      return { T: +T.toFixed(3), groundShare: +((ground[c] * T) / (ground[c] * T + add)).toFixed(3) };
    }) : null;
    return {
      on: THICK_AIR.on, body: b.def.id, heightM: h, muSun: mu,
      skyOnGround: r3(E), skyUnscaled: r3(raw), twoStreamDown: r3(want), sunLeft: r3(sunT), direct: r3(direct),
      groundOverTop: +(lum(total) / Math.max(1e-6, Math.max(0, mu))).toFixed(3), sunTint: airSky.sunTint, light: airSky.light,
      m300: at(300), km5: at(5000),
    };
  },

  /** An entry from just above the air, the periapsis lowered to periKm. Default: Earth, 20 km, tail-first (she burns up without a shield). */
  entry: (bodyId = 'earth', periKm = 20, mode: AirTrim['mode'] | null = 'tail') => {
    const air = airOf(sys.get(bodyId).def);
    if (!air) return `${bodyId} has no air`;
    return airApi.pass(bodyId, periKm, air.top / 1e3 + 30, mode, false).replace('Two minutes short', 'Entry: two minutes short');
  },
};

// ---------- giants' deep air (src/sim/giant.ts, docs/jupiter.md) ----------

/** window.space.giant: for the console and test scripts. */
/** The free-air autopilot flying her (src/sim/giantpilot.ts), if any. */
let giantPilot: GiantPilot | null = null;
// The free-air autopilot carries on after a load (a tender hovering at 1.2 bar must not drop): its own save section.
registerSaveSection('giantPilot', {
  save: () => (giantPilot && !giantPilot.done ? giantPilot.snapshot() : null),
  load: (d) => {
    giantPilot = null;
    const x = d as GiantPilotSnap | null;
    if (!x || ship.crashed || cross.ship || ship.docked || (ship.landed && x.phase !== 'boost') || x.body !== ship.parent.def.id) return;
    try {
      giantPilot = GiantPilot.restore(ship, ship.parent, x, (id) => floats.find((f) => f.def.id === id) ?? null);
    } catch {
      giantPilot = null;
    }
  },
  reset: () => {
    giantPilot = null;
  },
});

const giantApi = {
  /** Put the flown ship at rest in a giant's air at `bar` over (lat, lon) deg, moving with the air. Default: Jupiter, 1.2 bar, the equator. */
  dive: (bodyId = 'jupiter', bar = 1.2, lat = 0, lon = 0) => {
    const b = sys.get(bodyId), air = airOf(b.def);
    if (!air?.bottomless) return `${bodyId} is not a giant`;
    const h = heightOfBar(air, bar);
    if (!Number.isFinite(h)) return `${bar} bar is outside ${b.def.name}'s air table`;
    const msg = toOrbit(bodyId, air.top / 1e3 + 50, 0);
    if (!msg.startsWith('In a')) return msg;
    const x = stillAir(b, lat, lon, h, state.t);
    ship.place(b, x.r, x.v, state.t);
    ship.setFree(true);
    trajectoryKey = '';
    placeShip();
    const c = climbCheck(b, x.r, state.t, ship.accelNow);
    return `${fleet.current.name} at ${bar} bar in ${b.def.name}'s air, ${(h / 1e3).toFixed(1)} km from 1 bar, at rest in the air: ${c.text}`;
  },
  /** A giant's cloud decks (sim/condense.ts): name, base and top (km from 1 bar, bar, K), optical depth. Default: the body she is round. */
  clouds: (bodyId?: string) => {
    const b = bodyId ? sys.get(bodyId) : ship.parent, air = airOf(b.def);
    if (!air) return `${b.def.name} has no air`;
    return (air.clouds ?? []).map((c) => ({
      name: c.name, baseKm: +(c.base / 1e3).toFixed(1), topKm: +(c.top / 1e3).toFixed(1),
      baseBar: +(airPressure(air, c.base) / 1e5).toFixed(2), topBar: +(airPressure(air, c.top) / 1e5).toFixed(2),
      baseK: Math.round(airTemperature(air, c.base)), tau: +c.tau.toFixed(2),
    }));
  },
  /** Her figures in a giant's air now (null elsewhere): height, bar, K, deck, terminal speed, the crush and the climb check. */
  state: () => {
    const g = giantReadout(ship.parent, ship.r, ship.t, ship);
    const air = airOf(ship.parent.def);
    return g ? { ...g, crushBar: ship.crushBar, collapseKm: air ? collapseHeight(air, ship.crushBar) / 1e3 : null, hull: ship.hull, crashed: ship.crashed, wreck: ship.wreckedOn } : null;
  },
  /** Down into the flown ship's giant's air to `bar` (default 1.2) under her: 'torch' (default) or 'aero' (entry on her lift and shield, then the drive). Backs away from a station first. */
  descend: (bar = 1.2, way: 'torch' | 'aero' = 'torch', lat?: number, lon?: number) => {
    const m = giantDescend(bar, way, lat, lon);
    return giantPilot ? giantApi.pilot() : m;
  },
  /** From the air (or a hover) to a circular orbit of radius km over the 1-bar level (default: the phasing orbit under the low port). */
  climb: (km?: number) => {
    const m = giantClimb(km);
    return giantPilot ? giantApi.pilot() : m;
  },
  /** Down onto the giant's cloud station's deck (level, landing spot id): waits on her orbit for it, then down (key 1 at a giant). */
  land: (level = 1, pad?: string) => {
    const f = floats.find((x) => x.body === ship.parent.def.id && x.air.bottomless);
    if (!f) return `No cloud station in ${ship.parent.def.name}'s air`;
    const m = giantLand(f, level, pad);
    return giantPilot ? giantApi.pilot() : m;
  },
  /** A giant's cloud station's figures (default: the one round the body she is at, else Jupiter's). */
  station: (id?: string) => {
    const f = floats.find((x) => (id ? x.def.id === id : x.body === ship.parent.def.id && x.air.bottomless)) ?? floats.find((x) => x.def.id === 'weatherfloat');
    if (!f) return null;
    const ll = floatLatLon(f, state.t);
    return {
      id: f.def.id, name: f.def.name, body: f.body, levelKm: f.level / 1e3, bar: f.pressure / 1e5, K: f.temperature, windMs: f.wind, roundDays: f.period / 86400,
      envelopes: f.count, envelopeRadius: f.envelope, nodes: f.nodes?.centres.length ?? 0, deckKm: f.deckHeight / 1e3, deckRadius: f.deckRadius,
      spots: f.site.pads.map((p) => p.id), lat: ll.lat, lon: ll.lon, oneLostKm: (f.level - f.levelOneLost) / 1e3, refusal: deckRefusal(ship, f),
    };
  },
  /** Stop it (the drive cut: in the deep air she then falls). */
  /**
   * Showcase views of the giant's cloud station (or `id`'s): 'station' (from 5 km outside the ring), 'deck' (standing at
   * the landing deck's rail, looking up at a node), 'street' (beside a habitat street, along it), 'under' (below the
   * deck, looking up through the ring); null: back to the usual camera. The eye rides with the station.
   */
  view: (name: 'station' | 'deck' | 'street' | 'under' | 'tender' | null = 'station', id?: string) => {
    if (name === null) return (giantEye = null), 'Camera back';
    const f = (id ? floats.find((x) => x.def.id === id) : floats.find((x) => x.body === ship.parent.def.id && x.air.bottomless)) ?? floats.find((x) => x.def.id === 'weatherfloat');
    if (!f) return 'No floating station';
    const ring = Math.max(...f.shape.envelopes.map((e) => Math.hypot(e.x, e.y))), deck = f.shape.decks[0], Rd = f.deckRadius;
    const nd = f.nodes, c0 = nd ? nd.centres[1] : vec3(ring, 0, 0);
    let eye: Vec3, look: Vec3;
    if (name === 'deck') {
      const a = Math.PI / 4;
      eye = vec3((Rd - 6) * Math.cos(a), (Rd - 6) * Math.sin(a), deck + 1.8);
      look = vec3(c0.x, c0.y, -f.envelope * 0.6);
    } else if (name === 'street' && nd) {
      const [A, B] = nd.streets[0], mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
      const ox = mx / Math.hypot(mx, my), oy = my / Math.hypot(mx, my);
      eye = vec3(mx + ox * 90, my + oy * 90, A.z + 12);
      look = vec3(B.x, B.y, B.z);
    } else if (name === 'tender') {
      // Her on her pad, from the deck's edge beyond her, looking back in and up: the station's envelopes over her.
      // (Followed each frame while she stands on this deck; else the empty pad 1.)
      const pad = f.levels[0].site.pads[0];
      giantEye = { id: f.def.id, name, eye: vec3(pad.east, pad.north, deck), look: vec3(), track: true };
      return `Camera: ${f.def.name}, ${ship.landed?.deck === f.def.id ? 'her on the deck' : 'pad 1 (she is not on this deck)'} (space.giant.view(null) to end it)`;
    } else if (name === 'under') {
      eye = vec3(-Rd * 3, -Rd * 2, deck - 600);
      look = vec3(0, 0, -f.envelope);
    } else {
      eye = vec3(-(ring + 5000), -0.55 * ring, 150);
      look = vec3(0, 0, -400);
    }
    giantEye = { id: f.def.id, name, eye, look };
    return `Camera: ${f.def.name}, ${name} view (space.giant.view(null) to end it)`;
  },
  /**
   * Move time on to local day at the giant's cloud station (sun at least `minMu` up, cos of its zenith angle): landed on
   * its deck she rides along; in its air she is put back where she was against the station and holds there.
   */
  daylight: (minMu = 0.8) => {
    const f = floats.find((x) => x.body === ship.parent.def.id && x.air.bottomless) ?? floats.find((x) => x.def.id === 'weatherfloat');
    if (!f || cross.ship) return 'No cloud station here';
    const b = sys.get(f.body), fl = f.def.float!, root = here().root;
    const s0 = { x: root.pos.x - b.pos.x, y: root.pos.y - b.pos.y, z: root.pos.z - b.pos.z }, sl = Math.hypot(s0.x, s0.y, s0.z);
    const muAt = (t: number) => {
      const fr = pointFrame(surfOf(b), fl.lat, fl.lon, b.def.radius + f.level, t);
      return (fr.up.x * s0.x + fr.up.y * s0.y + fr.up.z * s0.z) / sl;
    };
    const t0 = state.t;
    let t1 = NaN;
    for (let t = t0; t < t0 + 3 * 86400; t += 300) if (muAt(t) >= minMu) { t1 = t; break; }
    if (!Number.isFinite(t1)) return 'No daylight found';
    if (t1 === t0) return `Already day at ${f.def.name}: sun ${(90 - (Math.acos(muAt(t0)) * 180) / Math.PI).toFixed(0)} deg up`;
    const said = () => `Time moved on ${((t1 - t0) / 3600).toFixed(1)} h: sun ${(90 - (Math.acos(muAt(t1)) * 180) / Math.PI).toFixed(0)} deg up at ${f.def.name}`;
    if (ship.landed || ship.docked) {
      state.t = t1; sys.update(t1); ship.advance(t1);
      return said();
    }
    if (inDeepAir() && ship.parent === b) {
      // Her place against the station (its local axes), kept across the jump.
      const fr0 = pointFrame(surfOf(b), fl.lat, fl.lon, b.def.radius + f.level, t0);
      const d = { x: ship.r.x - fr0.origin.x, y: ship.r.y - fr0.origin.y, z: ship.r.z - fr0.origin.z };
      const loc = { x: d.x * fr0.east.x + d.y * fr0.east.y + d.z * fr0.east.z, y: d.x * fr0.north.x + d.y * fr0.north.y + d.z * fr0.north.z, z: d.x * fr0.up.x + d.y * fr0.up.y + d.z * fr0.up.z };
      stopGiantPilot();
      state.t = t1; sys.update(t1);
      const fr1 = pointFrame(surfOf(b), fl.lat, fl.lon, b.def.radius + f.level, t1);
      const r = vec3(fr1.origin.x + fr1.east.x * loc.x + fr1.north.x * loc.y + fr1.up.x * loc.z, fr1.origin.y + fr1.east.y * loc.x + fr1.north.y * loc.y + fr1.up.y * loc.z, fr1.origin.z + fr1.east.z * loc.x + fr1.north.z * loc.y + fr1.up.z * loc.z);
      const ll = latLon(inertialToFixed(b, t1, r).r), h = Math.hypot(r.x, r.y, r.z) - b.def.radius;
      const x = stillAir(b, ll.lat, ll.lon, h, t1);
      ship.place(b, x.r, x.v, t1);
      ship.setFree(true);
      trajectoryKey = '';
      placeShip();
      giantDescend(airPressure(airOf(b.def)!, h) / 1e5);
      return `${said()}; holding where she was`;
    }
    return 'Only on its deck, docked, or in its air';
  },
  /** The floating stations' night light (fill: the lamps' light on the structure; flash: lightning's), against the day's: set or read. */
  lights: (o?: { fill?: number; flash?: number }) => (Object.assign(FLOAT_NIGHT, o ?? {}), { ...FLOAT_NIGHT }),
  stop: () => (stopGiantPilot(), 'Stopped'),
  /** The free-air autopilot: phase, why it failed, a status line, figures (delta-v, water, hydrogen, peak g, heating, ablator, time), and its aim. */
  pilot: () => (giantPilot ? { phase: giantPilot.phase, why: giantPilot.why, line: giantLine(giantPilot), fig: { ...giantPilot.fig }, look: { ...giantPilot.look } } : null),
  /** The generic low port height over 1 bar for the flown ship's body, km (lowPortRadius). */
  lowPort: () => (lowPortRadius(ship.parent.def) - ship.parent.def.radius) / 1e3,
};

// ---------- the tender (docs/jupiter.md J2; sim/shipclass.ts TENDER, ship.ts DualDrive, sim/tender.ts) ----------
const tenderApi = {
  /** The flown ship's two-mode drive: mode, both tanks (kg), delta-v left on the active one, the torch held (why) or not. Null: not a tender. */
  state: () => {
    const t = ship.tanks;
    if (!ship.dual || !t) return null;
    return {
      mode: ship.dual.mode, water: t.torch, hydrogen: t.wet, dvLeft: ship.dvLeft, accel: ship.accelNow, g: ship.accelNow / 9.80665,
      torchHeld: ship.torchHeld, keepOut: ship.torchGuard ? ship.torchGuard(ship.r, ship.parent) : null, line: driveModeLine().replace(/<[^>]+>/g, ''),
    };
  },
  /** Switch the drive: 'torch' or 'wet' (no argument: the other one). Returns why not, or the new state. */
  mode: (m?: 'torch' | 'wet') => {
    if (!ship.dual) return 'Not a tender';
    const why = ship.setDriveMode(m ?? (ship.dual.mode === 'torch' ? 'wet' : 'torch'));
    return why ?? tenderApi.state();
  },
};

// ---------- the free-air autopilot (src/sim/giantpilot.ts, docs/jupiter.md J3) ----------
// A tender (or any ship rated for the deep air) round a giant: down to a pressure
// level on the torch (or by aero entry), a hover there, and the climb back to a
// phasing orbit under the low port, from which the ordinary Go to meets the port.
// It flies her itself at set times (GiantPilot.flyTo), so warp does not change
// the flight. Not kept across a reload. Hooks only for now (space.giant).

function stopGiantPilot() {
  if (!giantPilot) return;
  ship.controls.main = 0;
  giantPilot = null;
}

function giantLine(p: GiantPilot): string {
  const f = p.fig;
  const what = { clear: 'backing away from the station', descent: 'down on the drive', deorbit: 'deorbit burn', entry: 'entry on her lift', hover: 'holding station in the air', lift: 'climbing out of the thick air',
    ascent: 'climbing to orbit', circularize: 'rounding out the orbit', orbit: 'in orbit', failed: 'failed',
    wait: 'waiting on her orbit for the station to come round', fall: 'falling to the station (drive off)', final: 'landing burn (wet)', settle: 'setting down', landed: 'down on the deck', boost: 'lifting off (wet)', coast: 'coasting up out of the torch keep-out' }[p.phase];
  return `Free-air autopilot: ${what}${p.why ? ` (${p.why})` : ''}; ${(f.waterKg / 1e3).toFixed(2)} t water, ${(f.hydrogenKg / 1e3).toFixed(2)} t hydrogen, peak ${f.peakG.toFixed(1)} g`;
}

/** In a giant's deep air (below its top, no ground to stand on), not docked or landed. */
function inDeepAir(): boolean {
  const air = airOf(ship.parent.def);
  if (!air?.bottomless || ship.docked || ship.landed || ship.crashed) return false;
  return Math.hypot(ship.r.x, ship.r.y, ship.r.z) < ship.parent.def.radius + air.top;
}

/** Down into the giant she is round (panel and hook): to `bar` at the point ahead, on the torch or by aero entry. */
function giantDescend(bar = 1.2, way: 'torch' | 'aero' = 'torch', lat?: number, lon?: number): string {
  if (ship.docked || ship.landed) return say('Undock first (u)'), 'Docked';
  if (ship.burn) return say('Burning: wait for the burn to finish'), 'Burning';
  if (ship.clampedTo) return say('Clamped to a rock: let go first (u)'), 'Clamped';
  if (!airOf(ship.parent.def)?.bottomless) return say(`${ship.parent.def.name} has no deep air`), 'No deep air';
  const ok = ship.airRating === 'deep' ? null : `${fleet.current.name} is not built for a giant's deep air: she would be crushed (a tender is)`;
  if (ok) return say(ok, 7000), ok;
  setFlight(false);
  ship.nodes = [];
  ship.armed = false;
  giantPilot = GiantPilot.descend(ship, ship.parent, { bar, lat, lon }, way);
  const line = giantLine(giantPilot);
  return say(line, 6000), line;
}

/** Down onto a giant's cloud station's deck (key 1, the panel, the hook): waits on her orbit for it to come round, then down. */
function giantLand(f: Float, level = 1, padId?: string): string {
  if (ship.docked || ship.landed) return say('Undock first (u)'), 'Docked';
  if (ship.burn) return say('Burning: wait for the burn to finish'), 'Burning';
  if (ship.clampedTo) return say('Clamped to a rock: let go first (u)'), 'Clamped';
  if (ship.parent.def.id !== f.body) return say(`${f.def.name} is in ${sys.get(f.body).def.name}'s air: go there first`), 'Elsewhere';
  const why = deckRefusal(ship, f);
  if (why) return say(why, 8000), why;
  setFlight(false);
  ship.nodes = [];
  ship.armed = false;
  giantPilot = GiantPilot.land(ship, ship.parent, f, level, padId);
  const line = giantLine(giantPilot);
  return say(line, 6000), line;
}

/** Up from a giant's air to an orbit (key 3 there, the panel, the hook): heightKm over 1 bar, default the phasing orbit under the low port. */
function giantClimb(heightKm?: number): string {
  if (!airOf(ship.parent.def)?.bottomless) return say(`${ship.parent.def.name} has no deep air`), 'No deep air';
  const r = heightKm === undefined ? undefined : ship.parent.def.radius + heightKm * 1e3;
  if (giantPilot && giantPilot.body === ship.parent && !giantPilot.done) giantPilot.climbNow(r);
  else {
    setFlight(false);
    giantPilot = GiantPilot.climb(ship, ship.parent, r);
  }
  const line = giantLine(giantPilot!);
  return say(line, 6000), line;
}

/** Set when the keep-out switched her to wet (not her own choice): switched back to the torch once outside it. */
let autoWet = false;
/**
 * Inside a station's torch keep-out (sim/tender.ts: 30 km of any station or
 * float) a tender flies wet, for the ordinary autopilot's burns too: switched
 * there between burns, and back to the torch outside if it was this that
 * switched her. The free-air autopilot does its own.
 */
function keepOutTick(): void {
  // On a giant's cloud station's deck, its gas works fill her hydrogen (docs/jupiter.md 2: the station tops her up).
  if (ship.dual && ship.landed?.deck) {
    const f = floats.find((x) => x.def.id === ship.landed!.deck);
    if (f?.air.bottomless && ship.tanks && ship.tanks.wet.kg < ship.tanks.wet.fullKg - 1) {
      const kg = ship.fillTank('wet');
      say(`${f.def.name}'s gas works fill her hydrogen: ${(kg / 1000).toFixed(1)} t`, 5000);
    }
  }
  if (!ship.dual || ship.burn || giantPilot || !ship.torchGuard || ship.crashed || ship.docked || ship.landed) return; // (berthed: her choice, nothing is lit)
  const held = ship.torchGuard(ship.r, ship.parent);
  if (held && ship.dual.mode === 'torch') {
    if (!ship.setDriveMode('wet')) autoWet = true;
  } else if (!held && autoWet && ship.dual.mode === 'wet') {
    if (!ship.setDriveMode('torch')) autoWet = false;
  }
}

function giantTick() {
  const p = giantPilot!;
  p.flyTo(state.t);
  auto.status = giantLine(p);
  if (p.done) {
    state.warp = 0;
    say(p.phase === 'orbit' ? 'In orbit: Go to the port to meet it' : giantLine(p), 8000);
    giantPilot = null;
  }
}


// ---------- the ring orbit autopilot (src/sim/ringorbit.ts) ----------
// Go to a ringed planet with "Ring orbit": the first press flies the whole trip
// on a stand-in and says what it takes; the same again within a minute goes.
// It flies her itself (RingPilot.flyTo), deciding at set times, so warp does not
// change the trip. Not kept across a reload: choose it again.
let ringPilot: RingPilot | null = null;
let ringOffer: { key: string; plan: RingPlan; at: number } | null = null;
function stopRingPilot(): void {
  ringPilot?.cancel();
  ringPilot = null;
}
/** The dry run's line: days, delta-v, tanks; the routes weighed at the planet. */
function ringPlanLine(p: RingPlan): string {
  const name = { H: 'plane changed far out', D: 'aimed into the plane', E: 'from orbit' };
  const alt = p.routes.length > 1 ? ` (weighed: ${p.routes.map((r) => `${name[r.kind]} ${(r.dv / 1e3).toFixed(2)} km/s`).join(', ')})` : '';
  return `${p.summary}; arriving ${dateOf(p.arrive)}${alt}`;
}
/** Go to a ringed planet, ring orbit at rT (m): offer the trip, or (the same again within a minute) fly it. */
function ringCourse(target: Body, mode: PlanMode, rT: number): string {
  if (!hasRings(target)) return say(`${target.def.name} has no rings`), `${target.def.name} has no rings`;
  if (ship.landed || ship.docked) {
    const why = ship.landed ? 'Standing on the ground: lift off first (3: climb to orbit)' : 'Docked: undock first (u)';
    say(why);
    return why;
  }
  const key = `${target.def.id}|${mode}|${Math.round(rT)}`;
  const now = performance.now();
  if (ringOffer && ringOffer.key === key && now - ringOffer.at < 60000) {
    ringOffer = null;
    return startRing(target, mode, rT);
  }
  const p = planRingOrbit(ship, target, rT, mode);
  if (!p.ok) {
    ringOffer = null;
    const why = `Ring orbit at ${target.def.name}: cannot. ${p.reason}`;
    auto.status = why;
    say(why, 12000);
    return why;
  }
  ringOffer = { key, plan: p, at: now };
  const line = `${ringPlanLine(p)}. Press again within a minute to go`;
  auto.status = line;
  say(line, 15000);
  return line;
}
function startRing(target: Body, mode: PlanMode, rT: number): string {
  auto.target = null;
  stopDocking();
  stopSurface();
  stopHabPilot();
  stopPairPilot();
  stopRingPilot();
  flight.on = false;
  held.clear();
  ship.controls.main = 0;
  ship.setFree(false);
  ship.nodes = [];
  ship.armed = false;
  try {
    ringPilot = new RingPilot(ship, target, rT, mode);
  } catch (e) {
    const why = `Ring orbit at ${target.def.name}: cannot. ${(e as Error).message}`;
    say(why, 12000);
    return why;
  }
  const line = `Autopilot: ring orbit at ${target.def.name}, ${Math.round(rT / 1e3).toLocaleString('en')} km. Cancel or r stops it`;
  say(line, 8000);
  return line;
}
/** Each frame while the ring orbit autopilot flies. */
function ringTick(): void {
  const p = ringPilot!;
  if (!p.flyTo(state.t)) return;
  ringPilot = null;
  ship.advance(state.t); // (on to the frame's end)
  state.warp = 0;
  auto.status = p.failed ? `Ring orbit autopilot stopped: ${p.failed}` : p.status;
  say(auto.status, 12000);
}

// ---------- the rock's autopilot (src/sim/pairpilot.ts) ----------
// "Go to" while clamped: the first press plans the trip on a stand-in and says
// what it will take; a second press of the same within a minute commits. The
// pilot pushes, changes grip and coasts by itself; r (hand control), u (let go)
// or Cancel stop it, and she stays clamped.
let pairPilot: PairPilot | null = null;
/**
 * The rock's autopilot last stopped (done, failed or cancelled), kept so that
 * why it stopped stays on the HUD and in grapple.autopilot() (it never just
 * vanishes); cleared when another trip starts.
 */
let pairLast: PairPilot | null = null;
/** The trip last offered: the same button again within a minute flies it. */
let pairOffer: { key: string; plan: PairPlan; t: number; at: number } | null = null;
/** The rock's autopilot is changing grip (said once as it starts: pairTick). */
let pairGripSaid = false;
/** Mid change of grip she is off the rock, and the rock's autopilot is not saved: a save now would load with the rock let go. */
const gripNote = () => (pairPilot?.changingGrip ? 'Changing grip on the rock: save once she is clamped on again (a minute or two)' : null);
const dateOf = (t: number) => new Date((t + J2000_UNIX) * 1000).toISOString().slice(0, 10);
function stopPairPilot(): void {
  if (pairPilot) {
    pairPilot.cancel();
    pairLast = pairPilot;
  }
  pairPilot = null;
}
function pairOptions(mode: PairMode, arrival?: ArrivalChoice): PairOptions {
  return {
    mode,
    arrival: arrival && (arrival.altitude !== undefined || arrival.apoapsis !== undefined) ? { altitude: arrival.altitude, apoapsis: arrival.apoapsis } : undefined,
    buyerNote: (st) => {
      const h = ship.clampedTo ? captures.haul(ship.clampedTo) : null;
      if (!h || haulBuyer(econ, st.def.id, h.rock).takes) return null;
      return `${st.def.name} has no yard or refinery that takes ${HAUL_ROCK_NAME[h.rock]} rock`;
    },
    reload: () => cargoChanged(),
  };
}
/** The dry run's line: time, delta-v, tanks, arrival; and any warnings. */
function pairPlanLine(plan: PairPlan): string {
  return `${plan.summary}; arriving ${dateOf(plan.arrive)}${plan.warnings.length ? `. ${plan.warnings.join('. ')}` : ''}`;
}
/** Go to, while clamped: offer the trip, or (the same again within a minute) fly it. */
function pairCourse(target: Body, mode: PairMode, arrival?: ArrivalChoice): string {
  const rock = ship.clampedTo;
  if (!rock) return 'Not clamped';
  const opts = pairOptions(mode, arrival);
  const key = `${target.def.id}|${mode}|${opts.arrival?.altitude ?? ''}|${opts.arrival?.apoapsis ?? ''}`;
  const now = performance.now();
  if (pairOffer && pairOffer.key === key && now - pairOffer.at < 60000) {
    const plan = pairOffer.plan.ok && pairOffer.t === ship.t ? pairOffer.plan : undefined; // (time moved on: planned again)
    pairOffer = null;
    return startPair(target, opts, plan);
  }
  const plan = planPair(ship, target, opts);
  if (!plan.ok) {
    pairOffer = null;
    const why = `${rock.def.name} to ${target.def.name}: cannot. ${plan.reason}`;
    say(why, 12000);
    return why;
  }
  pairOffer = { key, plan, t: ship.t, at: now };
  const line = `${pairPlanLine(plan)}. Press again within a minute to go (or try Fast, Economy, Wait for window)`;
  auto.status = line;
  say(line, 15000);
  return line;
}
function startPair(target: Body, opts: PairOptions, plan?: PairPlan): string {
  try {
    auto.target = null;
    stopDocking();
    stopSurface();
    stopHabPilot();
    stopPairPilot();
    flight.on = false;
    held.clear();
    ship.controls.main = 0;
    pairPilot = new PairPilot(ship, target, opts, plan);
    pairLast = null;
  } catch (e) {
    pairPilot = null;
    const why = `${target.def.name}: cannot. ${(e as Error).message}`;
    say(why, 12000);
    return why;
  }
  const line = `Autopilot with ${ship.clampedTo!.def.name}: ${pairPlanLine(pairPilot.plan)}. Cancel, r or u stops it`;
  say(line, 10000);
  return line;
}
/** Each frame while the rock's autopilot flies. */
function pairTick(): void {
  const p = pairPilot!;
  const done = p.flyTo(state.t);
  // A change of grip lets go of the rock for a short hop round it (sim/pairpilot.ts startGrip): said, so that it is not
  // taken for the rock falling off (owner, 2026-12-14).
  if (p.changingGrip !== pairGripSaid) {
    pairGripSaid = p.changingGrip;
    if (pairGripSaid) say(`Changing grip on ${ship.parent.def.name}: she lets go for a short hop round the rock and clamps on again for the next push. The rock autopilot still has her`, 12000);
  }
  if (!done) return;
  pairGripSaid = false;
  pairPilot = null;
  pairLast = p;
  ship.advance(state.t); // (done before the frame's end: on to it)
  state.warp = 0;
  const st = p.target.def.kind === 'station' && !p.failed ? '. 8 delivers it' : '';
  auto.status = p.failed ? `Rock autopilot stopped: ${p.status}` : p.status;
  say(p.failed ? `Rock autopilot stopped: ${p.status}` : `${p.status}${st}`, 20000);
}
/** The HUD's line while the rock's autopilot flies. */
function pairHud(lines: string[]): void {
  const p = pairPilot!, b = p.burn, plan = p.plan;
  const next = b ? (ship.burn ? `<b>PUSHING</b> ${fmtSpeed(b.dv)} ${ship.pushFiring ? 'firing' : 'waiting for the window'}` : `next push ${fmtSpeed(b.dv)} in ${fmtDuration(Math.max(0, b.t - state.t))}`)
    : p.gripping ? 'changing grip' : '';
  lines.push(`<b>AUTO</b>   ${p.status}   ${next}`);
  lines.push(`        ${PAIR_MODES[p.mode].label} to ${p.target.def.name}: arriving about ${dateOf(plan.arrive)}   Δv flown ${(p.flown / 1000).toFixed(2)} of ${(plan.dv / 1000).toFixed(2)} km/s planned   tanks ${Math.round(ship.propellant * 100)}% (plan: ${Math.round(plan.tanksAfter * 100)}% at the end)   pushes ${p.pushes}, grips ${p.regrips}`);
}

/** window.space.grapple: for the console and test scripts. */
const grappleApi = {
  state: () => {
    const rep = ship.pushReport();
    return {
      fitted: econ.account.grapple ?? null, clamped: ship.clampedTo?.def.id ?? null,
      // deployed: 0 stowed .. 1 out; moving: 'out', 'in' or null; reachM: her foremost point now, m forward of her origin
      deployed: +ship.grappleDeployed.toFixed(4), moving: ship.grappleWant && ship.grappleDeployed < 1 ? 'out' : !ship.grappleWant && ship.grappleDeployed > 0 ? 'in' : null, reachM: +ship.noseReach.toFixed(2), landed: ship.landed ? { ...ship.landed } : null,
      rockMassT: clampedRockKg() / 1000, accel: ship.accel, dvLeft: ship.dvLeft, propellant: ship.propellant,
      push: rep ? { ok: rep.ok, reason: rep.reason, missM: +rep.miss.toFixed(2), missMaxM: +rep.missMax.toFixed(1), offAxisDeg: +(rep.offAxis * 180 / Math.PI).toFixed(2), axis: rep.axis,
        // reach: the half-angle of the cone her nose sweeps round the spin axis (90 at the equator, 0 at a pole)
        reachDeg: +(rep.offAxis * 180 / Math.PI).toFixed(2), polar: rep.polar } : null,
      hand: (() => {
        const h = ship.clampedTo ? ship.handPush() : null;
        return h ? { aim: ship.pushAim.dir, windowDeg: +(h.window * 180 / Math.PI).toFixed(1), ok: h.ok, reason: h.reason, efficiency: +h.efficiency.toFixed(4), duty: +h.duty.toFixed(4), always: h.always, firing: ship.pushFiring } : null;
      })(),
      plan: (() => {
        const n = ship.node;
        const g = n?.push ? ship.pushPlan(n) : null, c = g?.ok ? ship.pushCost(n!) : null;
        return g ? { aim: n!.aim ?? null, windowDeg: +(g.window * 180 / Math.PI).toFixed(1), ok: g.ok, reason: g.reason, efficiency: +g.efficiency.toFixed(4), duty: +g.duty.toFixed(4),
          windows: c?.windows ?? null, asFlownEfficiency: c ? +c.efficiency.toFixed(4) : null, burnH: c ? +(c.span / 3600).toFixed(2) : null, firingMs: c ? +c.firing.toFixed(4) : null } : null;
      })(),
      burn: ship.burn ? { remaining: ship.burn.remaining, windowDeg: ship.burn.window !== undefined ? +(ship.burn.window * 180 / Math.PI).toFixed(2) : null, firing: ship.pushFiring, waitingUntil: ship.burn.from ?? null } : null,
      rockOrbit: ship.clampedTo ? { ...ship.clampedTo.def.elements!, moved: !!ship.clampedTo.def.elements0 } : null,
      moved: movedRocks(sys.bodies).map((m) => m.id),
    };
  },
  /** Run the grapple out (it takes GRAPPLE_RIG.seconds of game time). */
  deploy: () => grappleToggle(1),
  /** Stow it along her shoulders. */
  stow: () => grappleToggle(0),
  /** Put it at once at d (0..1) of the way out, for screenshots: it then carries on to the nearer end (pause first, space, to hold it there). */
  pose: (d: number) => {
    if (!ship.grapple) return 'No grapple';
    if (ship.clampedTo) return 'Clamped: it stays out';
    ship.grappleDeployed = Math.max(0, Math.min(1, d));
    ship.grappleWant = ship.grappleDeployed >= 0.5 ? 1 : 0;
    setGrappleDeploy(grappleModel, ship.grappleDeployed);
    return `Grapple ${Math.round(ship.grappleDeployed * 100)}% out`;
  },
  /** Fit the grapple for nothing (testing). */
  fit: () => ((econ.account.grapple = GRAPPLE.id), (ship.grapple = GRAPPLE), cargoChanged(), `${GRAPPLE.name} fitted (${GRAPPLE.mass} t)`),
  unfit: () => (econ.account.grappleBuiltIn ? 'Her grapple is built in' : ship.clampedTo ? 'Let go first' : ((econ.account.grapple = null), (ship.grapple = null), cargoChanged(), 'Grapple removed')),
  /** The clamping autopilot: to a point (degrees), coming down the radial line through it. */
  clampAt: (lat: number, lon: number) => clampAtPoint(lat, lon),
  /** The clamping autopilot: to the squarest face beside a pole (1 north, -1 south; default the nearer), down the spin axis. */
  clampHere: (pole?: 1 | -1) => clampAtPole(pole),
  release: () => releaseRock(),
  /** The hoy's clamp legs: each foot's gap to the rock's surface (m), its hold ('wrap' round a small rock, 'flat' on a big one, 'side', 'none'), run-out and hinges. */
  legs: () => hoyLegReport(),
  /** The clamping autopilot: to a square face near the equator, down the radial line (pushes across the spin axis). */
  clampEquator: () => clampAtEquator(),
  /**
   * Plan a push, armed: `dvMs` m/s given to the pair along `dir` ('prograde', 'retrograde', 'radial', 'antiradial',
   * 'normal', 'antinormal', 'axis', or a vector in system axes; default: the axis at a pole, else prograde),
   * `inSeconds` from now, in the window last set (window()).
   */
  push: (dvMs: number, inSeconds = 60, dir?: PushDirName | { x: number; y: number; z: number }) => {
    if (!ship.clampedTo) return 'Not clamped';
    const t = state.t + inSeconds;
    const aim = dir === undefined ? (isPushDirName(ship.pushAim.dir) ? ship.pushAim.dir : ship.pushReport()!.polar ? 'axis' : 'prograde') : dir;
    if (typeof aim === 'string' && !isPushDirName(aim)) return `Unknown direction ${aim}`;
    const d = ship.pushTarget(aim, t);
    if (!d) return 'No such direction';
    ship.nodes = [{ t, prograde: 0, normal: 0, radial: 0, inertial: { x: d.x * dvMs, y: d.y * dvMs, z: d.z * dvMs }, push: true, window: pushWindow(ship.pushAim.window), ...(typeof aim === 'string' ? { aim } : {}) }];
    ship.armed = true;
    const why = ship.pushRefusal() ?? (() => { const g = ship.pushPlan(ship.node!); return g && !g.ok ? g.reason : null; })();
    if (why) return why;
    const c = ship.pushCost(ship.node!)!;
    return `Push of ${dvMs} m/s ${typeof aim === 'string' ? aim : 'that way'} armed: ${c.windows ? `${c.windows} windows, ` : ''}${(c.efficiency * 100).toFixed(1)}% along it, firing ${(c.duty * 100).toFixed(1)}% of the time, ${(c.span / 3600).toFixed(1)} h of burn${c.windows ? ` after up to ${(c.turn / 3600).toFixed(1)} h for the first window` : ''}`;
  },
  /**
   * The rock's autopilot (sim/pairpilot.ts): fly the pair to a station, a world (an orbit: opts.altitude, km)
   * or a heliocentric body. mode 'fast' | 'now' (Economy) | 'cheapest' (Wait for window). Commits at once.
   */
  goto: (targetId: string, opts: { mode?: PairMode; altitude?: number } = {}) => {
    const target = sys.bodies.find((b) => b.def.id === targetId);
    if (!target) return `No such place: ${targetId}`;
    if (!ship.clampedTo) return 'Not clamped';
    pairOffer = null;
    return startPair(target, pairOptions(opts.mode ?? 'now', opts.altitude !== undefined ? { altitude: opts.altitude * 1e3 } : undefined));
  },
  /** The dry run only: time, delta-v, propellant, arrival; or why not. */
  plan: (targetId: string, opts: { mode?: PairMode; altitude?: number } = {}) => {
    const target = sys.bodies.find((b) => b.def.id === targetId);
    if (!target) return `No such place: ${targetId}`;
    const p = planPair(ship, target, pairOptions(opts.mode ?? 'now', opts.altitude !== undefined ? { altitude: opts.altitude * 1e3 } : undefined));
    return { ...p, line: p.ok ? pairPlanLine(p) : p.reason, arriveDate: dateOf(p.arrive) };
  },
  /** The rock's autopilot now (null if off). */
  autopilot: () => (pairPilot ? pairPilot.state() : pairLast ? { ...pairLast.state(), stopped: true } : null),
  /** The firing window, ±deg (10 to 60): for the hand throttle and for the next push planned (and the one planned now, if not yet lit). */
  window: (deg: number) => {
    const w = pushWindow(deg * Math.PI / 180);
    ship.pushAim = { ...ship.pushAim, window: w };
    if (ship.node?.push && !ship.burn) ship.node.window = w;
    return `Window ±${(w * 180 / Math.PI).toFixed(0)}°`;
  },
  /** Which way the hand throttle pushes (and the next push planned): a direction name, 'auto', or a vector. */
  aim: (dir: PushDirName | 'auto' | { x: number; y: number; z: number }) => {
    if (typeof dir === 'string' && dir !== 'auto' && !isPushDirName(dir)) return `Unknown direction ${dir}`;
    ship.pushAim = { ...ship.pushAim, dir: typeof dir === 'string' ? dir : { ...dir } };
    return `Hand pushes ${typeof dir === 'string' ? dir : 'that way'}, window ±${(ship.pushAim.window * 180 / Math.PI).toFixed(0)}°`;
  },
};

// ---------- the fleet ----------
// Several ships (src/sim/fleet.ts): one flown, `ship`; the others left where
// they are, each moved by her own physics every frame (fleetTick), and drawn
// with her class's model and a label. Key 6: the fleet panel (src/ui/fleet.ts):
// fly another ship, look at one, rename, launch a pinnace off the Packet's
// cradle; docked at a yard, buy, hire and sell. A flown pinnace whose port
// meets a free cradle latches on (the docking capture rules), and her host is
// flown again. Switching is refused while she is under power or an autopilot
// has her (the simplest honest rule: nothing is flown unattended).
interface FleetView { view: View; cls: ClassId }
const fleetViews = new Map<string, FleetView>();
const fleetPool: FleetView[] = []; // models no longer needed, kept for reuse
const fleetPanel = createFleetPanel({ rows: () => fleetRows(), yard: () => yardView(), act: (a, i, cls) => fleetAct(a, i, cls), rovers: () => roverRows(), roverShop: () => roverShop() });
shipView.object.add(buildCradle()); // the Packet's lander cradle, under her keel
// Re-entry glow (render/reentry.ts): hot skin on the flown ship's hull, shock layer, wake.
const reentry = createReentry(shipView.object);
reentry.patchModel(shipView.object);
reentry.setModel(shipView.object, ship.aero);

function fleetView(fs: FleetShip): FleetView {
  const k = fleetPool.findIndex((v) => v.cls === fs.cls);
  let fv: FleetView;
  if (k >= 0) {
    fv = fleetPool.splice(k, 1)[0];
    fv.view.object.visible = true;
  } else {
    const target: Target = { name: fs.name, kind: 'ship', radius: SHIP_CLASSES[fs.cls].radius, pos: vec3(), body: null };
    const object = buildShipModel(fs.cls, fs.prize?.seed ?? 1);
    scene.add(object);
    const label = makeLabel(fs.name, 'ship');
    label.addEventListener('click', () => setFocus(target));
    fv = { view: { target, object, orbit: null, label, spin: null, screen: { x: 0, y: 0, visible: false } }, cls: fs.cls };
  }
  views.push(fv.view);
  targets.push(fv.view.target);
  return fv;
}
function dropView(fv: FleetView): void {
  if (state.focus === fv.view.target) setFocus(shipTarget);
  views.splice(views.indexOf(fv.view), 1);
  targets.splice(targets.indexOf(fv.view.target), 1);
  fv.view.object.visible = false;
  fv.view.label.style.display = 'none';
  fleetPool.push(fv);
}
/** Each frame: a view for each ship not flown, where she is now; the flown ship's name on her label. */
function syncFleet(): void {
  for (const [id, fv] of fleetViews) {
    const fs = fleet.byId(id);
    if (!fs || fs === fleet.current || fs.cls !== fv.cls) {
      dropView(fv);
      fleetViews.delete(id);
    }
  }
  for (const fs of fleet.ships) {
    if (fs === fleet.current) continue;
    let fv = fleetViews.get(fs.id);
    if (!fv) fleetViews.set(fs.id, (fv = fleetView(fs)));
    const s = fs.ship, p = s.parent.pos, tg = fv.view.target;
    tg.pos.x = p.x + s.r.x; tg.pos.y = p.y + s.r.y; tg.pos.z = p.z + s.r.z;
    tg.home = s.parent;
    if (tg.name !== fs.name) fv.view.label.textContent = tg.name = fs.name;
    fv.view.object.quaternion.set(s.q[0], s.q[1], s.q[2], s.q[3]);
    if (fs.cls === 'lighter' || fs.cls === 'tender') {
      setLighterLegs(fv.view.object, s.gear || s.landed ? 1 : 0); // her legs fold and unfold on the model
      const lg = fv.view.object.getObjectByName('legs');
      if (lg) lg.visible = !s.legsLost;
    }
    if (fs.cls === 'barque') spinBarqueRing(fv.view.object);
    if (fs.cls === 'whaler') setWhalerRadiators(fv.view.object, s.heat.extended ? 1 : 0); // (her mouth stays shut while not flown)
    if (hardpointsOf(fs.cls).length) setArms(fv.view.object, fleet.storesOf(fs).arms); // her fitted arms on her model
  }
  const me = fleet.current;
  if (shipTarget.name !== me.name) shipView.label.textContent = shipTarget.name = me.name;
  shipTarget.radius = SHIP_CLASSES[me.cls].radius;
}
/** A barque's habitat ring (near and far models alike) at its angle about her spine now: about 3.5 turns a minute for 0.35 g at its floor. */
function spinBarqueRing(model: THREE.Object3D): void {
  const a = ringAngle(state.t);
  model.traverse((o) => { if (o.name === 'ring') o.rotation.x = a; });
}
/** The fleet has changed (bought, sold, switched, loaded): views and the flown ship's dress. */
function fleetChanged(): void {
  syncFleet();
  dressActive(0);
}

// The flown ship's model: the Packet is shipView itself; another class is drawn by her own model inside it, the Packet's parts hidden.
let packetParts: THREE.Object3D[] | null = null;
const packetVis = new Map<THREE.Object3D, boolean>();
const altModels = new Map<ClassId, { model: THREE.Group; plume: ReturnType<typeof attachExhaust>; rcs: ReturnType<typeof buildRcs> }>();
let dressedAs: ClassId = 'packet';
function dressActive(dt: number): void {
  const cls = fleet.current.cls;
  setArms(packetArms, cls === 'packet' ? econ.account.arms : null);
  packetParts ??= [...shipView.object.children];
  if (cls !== dressedAs) {
    if (dressedAs === 'packet') for (const c of packetParts) packetVis.set(c, c.visible);
    else altModels.get(dressedAs)!.model.visible = false;
    if (cls === 'packet') for (const c of packetParts) c.visible = packetVis.get(c) ?? true;
    else {
      let a = altModels.get(cls);
      if (!a) {
        const model = buildShipModel(cls);
        model.scale.setScalar(1); // inside shipView, already scaled to metres
        shipView.object.add(model);
        const puffs = buildRcs(modelNozzles(model)); // her thruster quads' puffs, from the nozzles her model marks
        model.add(puffs.group);
        a = { model, plume: attachExhaust(model, cls === 'hoy' ? 'tug' : cls === 'barque' || cls === 'whaler' || cls === 'privateer' || cls === 'lugger' || isMerchantId(cls) ? 'packet' : 'lander'), rcs: puffs };
        altModels.set(cls, a);
      }
      a.model.visible = true;
      reentry.patchModel(a.model);
    }
    dressedAs = cls;
    reentry.setModel(cls === 'packet' ? shipView.object : altModels.get(cls)!.model, ship.aero);
  }
  // A pinnace on her cradle: placed again after the flown ship's attitude was settled this frame, so she does not lag it.
  for (const fs of fleet.carried(fleet.current)) {
    const fv = fleetViews.get(fs.id);
    if (!fv) continue;
    fleet.ride(fs);
    const o = qrotate(ship.q, cradleOrigin(fs.cls, fleet.slotOf(fs) ?? undefined), vec3()), p = shipView.object.position;
    fv.view.object.position.set(p.x + o.x, p.y + o.y, p.z + o.z);
    fv.view.object.quaternion.set(fs.ship.q[0], fs.ship.q[1], fs.ship.q[2], fs.ship.q[3]);
  }
  if (cls === 'packet') return;
  for (const c of packetParts) c.visible = false; // (the rig, grapple and legs are shown by their own code each frame)
  if (cls === 'barque') spinBarqueRing(altModels.get(cls)!.model); // only her habitat ring turns (sim/barque.ts)
  if (cls === 'whaler') dressWhaler(altModels.get(cls)!.model, dt);
  if (cls === 'hoy') dressHoy(altModels.get(cls)!.model);
  if (hardpointsOf(cls).length) setArms(altModels.get(cls)!.model, econ.account.arms); // the arms fitted (render/ships/raiderkit.ts)
  if (cls === 'lighter' || cls === 'tender') {
    const model = altModels.get(cls)!.model;
    setLighterLegs(model, legDeploy); // her own legs, swung as the Packet's are
    const lg = model.getObjectByName('legs');
    if (lg) lg.visible = !ship.legsLost; // torn off in the air: gone from the model
    dressLighterAir(model);
  }
  if (cls === 'gig') {
    gig.pose(altModels.get(cls)!.model); // her elevons, rudders, nacelles, louvres, fans and gear, from her controls
    altModels.get(cls)!.plume.update(dt, 0, camera); // no rocket
    return;
  }
  altModels.get(cls)!.plume.update(dt, ship.burn ? 1 : (ship.free || ship.clampedTo) && ship.dvLeft > 0 ? ship.controls.main : 0, camera);
}

/**
 * The flown whaler's jaw and radiator wings (render/ships/whaler.ts), moving
 * toward where they are asked to be: the mouth (space.whaler.mouth; the harvest
 * sets it from stage H2) over about 20 s, the wings with her radiators' state
 * (folded or out, sim/heat.ts) over about 30 s. Real seconds, not game time.
 */
const whalerPose = { mouth: 0, mouthNow: 0, wingsNow: 1 };
// The hoy's clamp legs (sim/clamplegs.ts, render/ships/tug.ts): folded back when free, reaching as her grapple is run
// out, and closed onto the rock's real surface once she is clamped (CLOSE_S, in real time), opening again on release.
const HOY_CLOSE_S = 4, HOY_OPEN_S = 2.5;
const hoyClamp = { k: 0, key: '', solve: null as ClampSolve | null, rock: null as Body | null, last: 0, memo: '' };
/** The rock she is clamped to, in her axes (m from her origin): its centre and its surface radius along any direction (the drawn rock's own mesh for a lumpy one). */
function rockInShip(rock: Body): RockSurface {
  const ground = groundFor(rock);
  const R = rock.def.radius, f = bodyFrame(rock, ship.t);
  const inv: Quat = [-ship.q[0], -ship.q[1], -ship.q[2], ship.q[3]];
  const centre = qrotate(inv, vec3(-ship.r.x, -ship.r.y, -ship.r.z), vec3());
  const w = vec3();
  return {
    centre, bound: 2 * R + 100,
    radiusAt: (d) => {
      if (!ground) return R;
      const ll = latLon(toFixedAxes(f, qrotate(ship.q, d, w)));
      return ground(ll.lat, ll.lon, R);
    },
  };
}
function dressHoy(model: THREE.Object3D): void {
  const now = performance.now(), dt = (now - hoyClamp.last) / 1000;
  hoyClamp.last = now;
  const rock = ship.clampedTo;
  const key = rock && ship.landed ? `${rock.def.id}|${ship.landed.lat.toFixed(6)}|${ship.landed.lon.toFixed(6)}` : '';
  if (rock && key !== hoyClamp.key) {
    hoyClamp.key = key;
    hoyClamp.rock = rock;
    hoyClamp.solve = solveClamp(HOY_LEGS, rockInShip(rock));
  }
  if (dt > 1) hoyClamp.k = rock ? 1 : 0; // just shown (loaded, switched to her): as she is, no animation
  else hoyClamp.k = rock ? Math.min(1, hoyClamp.k + dt / HOY_CLOSE_S) : Math.max(0, hoyClamp.k - dt / HOY_OPEN_S);
  if (!rock && hoyClamp.k === 0) hoyClamp.key = '', hoyClamp.solve = null, hoyClamp.rock = null;
  const memo = `${ship.grappleDeployed}|${hoyClamp.k}|${hoyClamp.key}`;
  if (memo === hoyClamp.memo) return; // unchanged: leave the pieces where they are
  hoyClamp.memo = memo;
  poseHoyClamp(model, ship.grappleDeployed, hoyClamp.k, hoyClamp.solve);
}
/** For space.grapple.legs(): each foot's gap to the rock's surface as drawn now. */
function hoyLegReport() {
  if (fleet.current.cls !== 'hoy') return 'Not flying a hoy';
  const model = altModels.get('hoy')?.model;
  const pose = model ? clampPoseOf(model) : null;
  const rock = ship.clampedTo ?? hoyClamp.rock;
  if (!pose) return 'No pose yet';
  const surf = rock ? rockInShip(rock) : null;
  const r2 = (x: number) => +x.toFixed(3);
  return {
    rock: rock?.def.name ?? null, closing: r2(hoyClamp.k), probeM: r2(pose.probe),
    probeGapM: surf && hoyClamp.solve?.tip ? r2(gapOf(surf, { x: HOY_LEGS.probeX + pose.probe, y: 0, z: 0 })) : null,
    legs: pose.legs.map((l, i) => {
      const sol = hoyClamp.solve?.legs[i];
      const pad = surf ? padGaps(HOY_LEGS, surf, l) : null;
      return {
        leg: i, hold: sol?.kind ?? 'none', extM: r2(l.ext), shoulderDeg: +(l.shoulder * 180 / Math.PI).toFixed(1), elbowDeg: +(l.elbow * 180 / Math.PI).toFixed(1),
        // footGapM: the pad face's centre over the surface (0 = on it); corners low/high; armClearM: the nearest the leg's arm comes to the rock
        footGapM: pad ? r2(pad.centre) : null, cornersM: pad ? [r2(pad.low), r2(pad.high)] : null, armClearM: surf ? r2(armClearance(HOY_LEGS, surf, l)) : null,
      };
    }),
  };
}
function dressWhaler(model: THREE.Object3D, dt: number): void {
  const toward = (now: number, want: number, rate: number) => now + Math.max(-rate * dt, Math.min(rate * dt, want - now));
  whalerPose.mouthNow = dt > 0 ? toward(whalerPose.mouthNow, whalerPose.mouth, 1 / 20) : whalerPose.mouthNow;
  whalerPose.wingsNow = dt > 0 ? toward(whalerPose.wingsNow, ship.heat.extended ? 1 : 0, 1 / 30) : whalerPose.wingsNow;
  setMouth(model, whalerPose.mouthNow);
  setWhalerRadiators(model, whalerPose.wingsNow);
}

/**
 * The Lighter in air: her engine covers shut while she holds an entry trim
 * (or her base is heating with the drive off), open for the engines; her
 * trim flaps out on the windward side, as far as the air's push leans
 * across her axis (none in thin air).
 */
const flapNormals = [vec3(0, 1, 0), vec3(0, 0, 1), vec3(0, -1, 0), vec3(0, 0, -1)];
function dressLighterAir(model: THREE.Object3D): void {
  const a = ship.airNow;
  setEngineCovers(model, !!ship.airTrim || (!!a && a.heat.tail > 20e3 && ship.controls.main === 0));
  const f = a ? Math.hypot(a.accel.x, a.accel.y, a.accel.z) : 0;
  const body = a && a.q > 50 && f > 0 ? qrotate([-ship.q[0], -ship.q[1], -ship.q[2], ship.q[3]], vec3(a.accel.x / f, a.accel.y / f, a.accel.z / f), vec3()) : null;
  for (let i = 0; i < 4; i++) {
    const n = flapNormals[i];
    const lean = body ? -(body.x * n.x + body.y * n.y + body.z * n.z) : 0;
    setFlap(model, `flap-${i + 1}`, FLAP_MAX * Math.min(1, Math.max(0, 2.5 * lean)));
  }
}

/** Each frame, after the flown ship has moved: the others move on, and a flown pinnace may meet a cradle. */
function fleetTick(): void {
  const torn = fleet.advance(state.t); // a host down by hand with a ship on her cradle tears it off; a host wrecked in ground or air takes it with her (sim/fleet.ts)
  if (torn.length) {
    if (ship.touchdown && !ship.crashed) lastTouchdown = ship.touchdown.t; // this news instead of the touchdown's (a crash keeps its own)
    state.warp = 0;
    say(torn.join('. '), 15000);
  }
  if (ridesCradle() && ship.free && !docking && !surface && !ship.crashed) {
    const me = fleet.current.name;
    const hit = fleet.cradleContact();
    if (hit === 'recovered') {
      afterSwitch();
      say(`${me} latched onto ${fleet.current.name}'s cradle: aboard ${fleet.current.name}`, 7000);
    } else if (hit === 'bumped') say('HARD CONTACT with the cradle');
  }
}

/** Why the flown ship cannot be left now (main.ts's part: the autopilots, star flight), or null. */
function leaveRefusal(): string | null {
  if (ship.crashed) return null; // a wreck can always be left: nothing of hers flies on
  if (cross.ship) return 'Under way between the stars: wait until she is in orbit';
  if (docking) return 'The docking autopilot has her: g cancels it';
  if (surface) return 'The landing autopilot has her: let it finish, or take her by hand (r)';
  return gig.leaveRefusal(); // a gig under way: park her first
}
/** Fly ship i. */
function switchShip(i: number): string {
  if (!fleet.ships[i]) return 'No such ship';
  if (i === fleet.active) return `Already aboard ${fleet.current.name}`;
  const fromWreck = ship.crashed;
  const no = leaveRefusal() ?? fleet.switchTo(i);
  if (no) return say(no, 6000), no;
  if (fromWreck) { // whatever had the wreck (autopilots) is done with her
    surface = null;
    docking = null;
    afterClimb = null;
  }
  afterSwitch();
  const short = fleet.crewShort(fleet.current); // boarded short-handed in port: she sails once more hands are signed on
  const m = `Aboard ${fleet.current.name}: ${fleet.where(fleet.current)}${short ? `. ${short}` : ''}`;
  say(m, short ? 9000 : undefined);
  // Away from a wreck: saving resumes, and the wreck is recorded where she lies (sim/fleet.ts rescue).
  if (fromWreck) autosave();
  return m;
}
/** A different ship is flown: everything that followed the last one starts again from this one. */
function afterSwitch(): void {
  Object.assign(auto, { target: null, status: 'No destination set', legs: 0 });
  stopMining(mining);
  held.clear();
  gig.clearKeys();
  flight.on = ship.free && !ship.docked && !ship.crashed && !gig.active();
  flight.portView = flight.portAuto = false;
  lastClamp = ship.clampedTo?.def.id ?? '';
  lastRockVersion = ship.rockVersion;
  wasDocked = !!ship.docked;
  wasLanded = !!ship.landed;
  wasFlying = false;
  attitudeSet = true;
  trajectoryKey = '';
  placeShip();
  fleetChanged();
  setFocus(shipTarget);
}
function viewShip(i: number): string {
  const fs = fleet.ships[i];
  if (!fs) return 'No such ship';
  syncFleet();
  setFocus(fs === fleet.current ? shipTarget : fleetViews.get(fs.id)!.view.target);
  return `Camera on ${fs.name}`;
}
/** The yard where the flown ship is docked, or null. */
function yardHere(): Body | null {
  const st = ship.docked?.station;
  return st && !isVisitor(st) && !away() && gearSoldAt(econ, st.def.id) ? st : null;
}
function buyShip(cls: string): string {
  if (!isClassId(cls)) return `No such class (${Object.keys(SHIP_CLASSES).join(', ')})`;
  const st = yardHere();
  if (!st) return 'Dock at a station with a shipyard first';
  const q = fleet.buy(cls, st, state.t, true);
  if (!q.ok) return q.reason ?? 'Not possible';
  const fs = fleet.ships[q.index!];
  fleetChanged();
  return `Bought ${fs.name} for ${fmtCr(q.credits)}: ${fleet.where(fs)}. Now ${fmtCr(econ.account.credits)}`;
}
function hireLander(cls: string = 'lander'): string {
  if (!isClassId(cls)) return `No such class (${Object.keys(SHIP_CLASSES).join(', ')})`;
  const st = yardHere();
  if (!st) return 'Dock at a station with a shipyard first';
  const q = fleet.hire(st, state.t, true, true, cls);
  if (!q.ok) return q.reason ?? 'Not possible';
  const fs = fleet.ships[q.index!];
  fleetChanged();
  return `Hired ${fs.name} at ${fmtCr(q.credits)} a day: ${fleet.where(fs)}. Hand her back at any yard`;
}
function sellShip(i: number): string {
  const st = yardHere(), fs = fleet.ships[i];
  if (!st) return 'Dock at a station with a shipyard first';
  if (!fs) return 'No such ship';
  const q = fleet.sell(i, st, state.t, true);
  if (!q.ok) return q.reason ?? 'Not possible';
  fleetChanged();
  cargoChanged();
  return fs.hire ? `Handed back ${fs.name}: ${fmtCr(-q.credits)} for the hire. Now ${fmtCr(econ.account.credits)}` : `Sold ${fs.name} for ${fmtCr(q.credits)}. Now ${fmtCr(econ.account.credits)}`;
}
/** Scrap wreck i by salvage contract at the yard the flown ship is docked at. */
function scrapWreck(i: number): string {
  const st = yardHere(), fs = fleet.ships[i];
  if (!st) return say('Dock at a station with a shipyard first'), 'No yard here';
  const q = fleet.scrap(i, st, true);
  if (!q.ok) return say(q.reason!, 6000), q.reason!;
  fleetChanged();
  const m = `${st.def.name}'s salvage crew fetches ${fs.name} (${fmtDist(q.distance)} off): scrap ${fmtCr(q.value)} less ${fmtCr(q.fee)}, ${q.credits >= 0 ? `${fmtCr(q.credits)} to you` : `you pay ${fmtCr(-q.credits)}`}. Now ${fmtCr(econ.account.credits)}`;
  return say(m, 8000), m;
}
/** Settle a wrecked hired ship's hire at the yard the flown ship is docked at. */
function settleWreck(i: number): string {
  const st = yardHere(), fs = fleet.ships[i];
  if (!st) return say('Dock at a station with a shipyard first'), 'No yard here';
  const q = fleet.settle(i, st, true);
  if (!q.ok) return say(q.reason!, 6000), q.reason!;
  fleetChanged();
  const m = `Paid ${fmtCr(q.credits)} for the wrecked ${fs.name}: her hire is settled. Now ${fmtCr(econ.account.credits)}`;
  return say(m, 8000), m;
}
/** Abandon wreck i where she lies. */
function abandonWreck(i: number): string {
  const fs = fleet.ships[i];
  const no = fleet.abandon(i);
  if (no) return say(no, 6000), no;
  fleetChanged();
  const m = `Abandoned the wreck of ${fs.name}`;
  return say(m, 6000), m;
}
function renameShip(i: number, name: string): string {
  const no = fleet.rename(i, name);
  if (no) return no;
  syncFleet();
  return `Renamed: ${fleet.ships[i].name}`;
}
/** Launch the pinnace on the flown ship's cradle (or ship i), and fly her off it by hand. */
function launchLander(i?: number): string {
  const k = i ?? fleet.ships.findIndex((s) => s.carriedBy === fleet.current.id);
  if (k < 0) return 'Nothing on her cradle';
  const no = leaveRefusal() ?? fleet.crewShort(fleet.ships[k]);
  if (no) return say(no, 9000), no;
  const r = fleet.launch(k);
  if (typeof r === 'string') return say(r, 6000), r;
  const m = switchShip(r);
  setFlight(true);
  return `Launched: ${m}. Hand control; drifting off at 0.3 m/s`;
}

// ---------- back to your own ships ----------
// "Go to" lists the fleet's other ships (sim/rendezvous.ts): the autopilot
// meets one coasting on her rails as it meets a station (a stand-in body on
// her orbit, a berth a few hundred metres behind or ahead of her, clear of
// her), or goes where she is: her station, beside her on the ground, her host.
// A landed ship climbs to orbit first (key 3's autopilot), then carries on.
// A pinnace near a free cradle docks on it with g (sim/cradlepilot.ts), or
// by itself on arrival if "Dock, from" was chosen.

/** The flown ship can ride a cradle (a pinnace, or a lighter on a barque's). */
function ridesCradle(): boolean { return SHIP_CLASSES[fleet.current.cls].cradleRefusal === null; }
/** How near a free cradle a pinnace must be for g to dock on it, m. */
const CRADLE_REACH = 5000;
/** A course to one of your ships waiting for the climb to orbit to finish. */
let afterClimb: { id: string; mode: PlanMode; arrival: ArrivalChoice } | null = null;
/** The pinnace the cradle autopilot is taking in, by name (for the news when she latches). */
let cradlePin = '';

/** The cradle docking autopilot: the flown pinnace onto host's cradle. Returns what it says, or why not. */
function startCradleDocking(host: FleetShip): string {
  if (!ridesCradle()) return say('Only a pinnace or a lighter rides a cradle'), 'Not a lander';
  if (fleet.freeSlot(host, fleet.current.cls) === null) return say(`${host.name} has no free cradle for her`), 'Cradle taken';
  if (ship.burn || ship.crashed || ship.docked || ship.landed) return say('She must be flying free'), 'Not free';
  host.ship.advance(ship.t);
  const ap = fleet.cradleApproach(CRADLE_REACH);
  if (!ap || ap.host !== host) return say(`${host.name} is more than ${CRADLE_REACH / 1e3} km away: Go to her first`), 'Too far';
  let pilot: CradlePilot;
  try {
    pilot = new CradlePilot(ship, host.ship, host.name, () => fleet.cradleContact(), ap.cradle, ap.slot, hostShape(host.cls, host.ship.noseTip));
  } catch (e) {
    const m = (e as Error).message;
    return say(m, 7000), m;
  }
  auto.target = null;
  afterClimb = null;
  ship.nodes = [];
  ship.armed = false;
  flight.on = false;
  held.clear();
  flight.lights = true;
  docking = pilot;
  cradlePin = fleet.current.name;
  return say(`Docking on ${host.name}'s cradle. g: cancel`), pilot.status || 'Docking';
}

/** Send the flown ship to fleet ship i: by the autopilot, by the landing autopilot, after a climb to orbit if she is standing on the ground. */
function goToShip(i: number, mode: PlanMode = 'now', arrival: ArrivalChoice = {}): string {
  const fs = fleet.ships[i];
  if (!fs) return 'No such ship';
  if (fs === fleet.current) return say('That is the ship you are aboard'), 'Aboard her';
  const held = clampHoldNote();
  if (held) return say(held, 10000), held;
  const short = crewHold();
  if (short) return say(short, 9000), short;
  const g: ShipGoal = shipGoal(fleet, fs);
  if (g.kind === 'none') return say(g.reason), g.reason;
  if (g.ship === fleet.current) return say(`${fs.name} is on your own cradle`), 'On your cradle';
  if (away()) return say('Between the stars: come in to an orbit first'), 'Away';
  if (sysOf(fs.ship.parent) !== here()) return say(`${fs.name} is round another star`), 'Another star';
  if (ship.clampedTo) return say('Clamped to a rock: let go first (u)'), 'Clamped';
  if (ship.burn) return say('Burning: wait for the burn to finish'), 'Burning';
  const standoff = arrival.standoff ?? SHIP_STANDOFF;
  // Dock on arrival only where a flown pinnace can: a free cradle on a ship in space or at a station.
  const cradle = ridesCradle() && (g.kind === 'orbit' || g.kind === 'station') && fleet.freeSlot(g.ship, fleet.current.cls) !== null;
  const go = { ...arrival, standoff, ship: fs.id, dock: !!arrival.dock && cradle };
  if (ship.landed) {
    // On the ground: the climb to orbit first, then on to her.
    const m = climbToOrbit();
    if (!surface) return m;
    afterClimb = { id: fs.id, mode, arrival: go };
    return say(`Climbing to orbit, then on to ${fs.name}`, 6000), m;
  }
  if (g.kind === 'ground' && ship.parent === g.body) {
    // Already round the body she stands on: straight down beside her.
    return landAt(g.lat, g.lon);
  }
  if (ship.docked) undock(ship);
  stopDocking();
  stopSurface();
  flight.on = false;
  ship.setFree(false);
  if (ship.free) return say('On a path into the ground: climb to orbit first (3)'), 'Into the ground';
  ship.nodes = [];
  ship.armed = false;
  let target: Body, a: ArrivalChoice;
  if (g.kind === 'orbit') {
    target = g.body;
    a = go;
  } else if (g.kind === 'station') {
    // Her station: hold well off its rings (at least a kilometre), then the cradle pilot finds its way round it.
    target = g.body;
    a = { ...go, standoff: Math.max(1000, standoff) };
  } else if (g.kind === 'ground') {
    target = g.body;
    const ground = fs.ship.landed!.groundRadius || g.body.def.radius;
    a = { altitude: descentFor(g.body, ground, ship.accel).orbit, landAt: { lat: g.lat, lon: g.lon }, ship: fs.id };
  } else {
    target = g.body;
    a = { ...go, dock: false };
  }
  Object.assign(auto, { target, mode, legs: 0, status: 'Plotting…', arrival: a });
  const m = `Autopilot: to ${fs.name}${g.kind === 'station' ? ` at ${g.body.def.name}` : g.kind === 'ground' ? `, down beside her on ${g.body.def.name}` : ''}`;
  return say(m), m;
}

function fleetRows(): FleetRow[] {
  // Any ship on a cradle offers "launch"; if her host is docked or landed, the button says why not (fleet.launch).
  // On a cradle: "refuel" for any lander whose drive runs on water (it says what to buy when the hold has none); "stow" while her host is docked.
  return fleet.list().map((r) => {
    const host = r.carried ? fleet.byId(r.carried) : undefined;
    // Clamped to a captured rock: its mass, make-up and best price too.
    const rock = fleet.ships[r.i].ship.clampedTo, h = rock ? captures.haul(rock) : null;
    const best = h ? haulBuyers(econ, stations.map((b) => b.def.id), h)[0] : undefined;
    const where = h ? `${r.where} (${Math.round(h.kg / 1000).toLocaleString('en-GB')} t ${HAUL_ROCK_NAME[h.rock]}${best ? `, ~${best.credits.toLocaleString('en-GB')} cr` : ''})` : r.where;
    const cradles = r.cradles ? `${where}; cradles ${r.cradles}` : where;
    const fs = fleet.ships[r.i];
    const towed = fs.tow?.by === fleet.current.id;
    return { ...r, where: cradles, launch: !!r.carried, refuel: !!host && SHIP_CLASSES[fs.cls].tank.exhaustVelocity <= REACTION_MAX, stow: !!host?.ship.docked,
      towed, sail: !!fs.prize && !fs.tow && !fs.sail && !r.active && !fs.carriedBy && !fs.ship.crashed && r.hands >= r.needs };
  });
}
/** Refuel the pinnace on the flown ship's cradle (or ship i) from the water in her host's hold, up to `tonnes`. */
function refuelFromHost(i?: number, tonnes?: number): string {
  const k = i ?? fleet.ships.findIndex((s) => s.carriedBy === fleet.current.id);
  if (k < 0) return say('Nothing on her cradle'), 'Nothing on her cradle';
  const fs = fleet.ships[k], r = fleet.refuelFromHost(k, tonnes ?? Infinity);
  if (!r.ok) return say(r.reason!, 6000), r.reason!;
  const host = fleet.byId(fs.carriedBy!)?.name ?? 'her host';
  const src = [r.fromTanks > 0 ? `${r.fromTanks.toFixed(1)} t from ${host}'s lander tanks` : '', r.fromHold > 0 ? `${r.fromHold.toFixed(1)} t from ${host}'s hold` : ''].filter(Boolean).join(' and ');
  const m = `${fs.name} took ${r.tonnes.toFixed(1)} t of water (${src}): tanks ${(r.to * 100).toFixed(0)}%, ${(fs.ship.dvLeft / 1e3).toFixed(2)} km/s`;
  return say(m, 6000), m;
}
/** The market the flown ship can buy lander water at: the station she is docked at, or the base whose pad she stands on; null if none. */
function waterMarket(): string | null {
  const st = ship.docked?.station;
  return st ? (isVisitor(st) ? null : st.def.id) : landedMarket()?.id ?? null;
}
/** Buy lander water into the flown ship's tanks where she is docked, up to `tonnes` more (default: fill). */
function fillLanderWater(tonnes?: number): string {
  const q = fleet.fillWater(econ, waterMarket(), state.t, tonnes ?? Infinity);
  const m = q.ok ? `${fleet.current.name}'s lander water ${q.from.toFixed(0)} → ${q.to.toFixed(0)} of ${q.capacity} t: ${q.tonnes.toFixed(1)} t for ${fmtCr(q.cost)}` : q.reason!;
  return say(m, 6000), m;
}
/** Stow the pinnace on the flown ship's cradle (or ship i) at a free port of the station her host is docked at. */
function stowLander(i?: number): string {
  const k = i ?? fleet.ships.findIndex((s) => s.carriedBy === fleet.current.id);
  if (k < 0) return 'Nothing on her cradle';
  const no = fleet.stow(k);
  if (no) return say(no, 6000), no;
  const m = `${fleet.ships[k].name} stowed: ${fleet.where(fleet.ships[k])}`;
  return say(m, 6000), m;
}
// ---------- gigs at bases and floats (src/gigflight.ts; docs/wings.md W4) ----------
/** The base or float the flown ship stands at, for winged craft: where, and why none fly there (null: they do). */
function wingYardHere(): { id: string; name: string; site: SurfaceSite; refusal: string | null } | null {
  if (ship.docked || !ship.landed || ship.landed.clamped || ship.crashed || away() || under.below) return null;
  const m = landedMarketAtHead(), lp = landedBase();
  if (!m || !lp) return null;
  return { id: m.id, name: m.name, site: lp.site, refusal: wingSiteRefusal(ship.parent.def, lp.site.groundRadius) };
}
/** Where a new gig is put at a base: the strip's end (or along it), else a free pad, else beside the flown ship. */
function gigParking(site: SurfaceSite, world: Body = ship.parent): Landed {
  const cls = WING_CLASSES.gig, surf = surfOf(world), g = groundFor(surf);
  const body = world.def.id, deck = deckOf(surf)?.def.id;
  const taken = (lat: number, lon: number) => fleet.ships.some((fs) => {
    const o = fs.ship.landed;
    return !!o && o.body === body && o.deck === deck && rangeBearing(o.lat, o.lon, lat, lon, site.groundRadius).range < 35;
  });
  const at = (lat: number, lon: number, heading: number, east = 0, north = 0) => {
    const p = east || north ? offsetLatLon(lat, lon, east, north, site.groundRadius) : { lat, lon };
    return gigSpot(cls, body, p.lat, p.lon, g ? g(p.lat, p.lon) : site.groundRadius, heading, deck);
  };
  const st = deck ? null : stripAt(site);
  if (st) {
    const end = lineUp(st);
    const hd = (end.heading * Math.PI) / 180;
    // Clear of the threshold, a little in from the strip's end, 40 m further along for each gig already there.
    for (let k = 0; k < 8; k++) {
      const s = 30 + 40 * k;
      const e = s * Math.sin(hd), n = s * Math.cos(hd);
      const p = offsetLatLon(end.lat, end.lon, e, n, site.groundRadius);
      if (!taken(p.lat, p.lon)) return at(p.lat, p.lon, end.heading);
    }
  }
  for (const pad of site.pads) {
    const p = padLatLon(site, pad);
    if (!taken(p.lat, p.lon)) return at(p.lat, p.lon, 0);
  }
  return at(site.lat, site.lon, 90, 0, 120);
}
function gigYardRows(): Pick<YardView, 'buy' | 'hire'> | null {
  const y = wingYardHere();
  if (!y) return null;
  const c = SHIP_CLASSES.gig, bq = fleet.buyLanded('gig', ship.parent, ship.landed!, y, y.refusal, state.t, false), hq = fleet.buyLanded('gig', ship.parent, ship.landed!, y, y.refusal, state.t, false, true);
  return {
    buy: [{ cls: 'gig', name: c.name, price: c.price, blurb: c.blurb, ok: bq.ok, reason: bq.reason, crew: c.crew }],
    hire: c.hirePerDay === null ? [] : [{ cls: 'gig', name: c.name, rate: c.hirePerDay, ok: hq.ok, reason: hq.reason }],
  };
}
/** Buy (or hire) a gig at the base or float she stands at. */
function buyGig(hire = false): string {
  const y = wingYardHere();
  if (!y) return 'Land at a base or a floating station on a world with air first: gigs are bought and hired there';
  const q = fleet.buyLanded('gig', ship.parent, gigParking(y.site), y, y.refusal, state.t, true, hire);
  if (!q.ok) return q.reason ?? 'Not possible';
  const fs = fleet.ships[q.index!];
  fs.ship.resettle(groundFor(fs.ship.surf) ?? (() => fs.ship.landed!.groundRadius));
  fleetChanged();
  return hire
    ? `Hired ${fs.name} at ${fmtCr(q.credits)} a day: parked at ${y.name}. 6: fleet panel, Fly her`
    : `Bought ${fs.name} for ${fmtCr(q.credits)}: parked at ${y.name}. 6: fleet panel, Fly her. Now ${fmtCr(econ.account.credits)}`;
}
/** Gigs parked at this base or float (not flown), for selling or handing back. */
function gigsHere(): number[] {
  const y = wingYardHere();
  if (!y) return [];
  const body = ship.parent.def.id, deck = ship.landed!.deck;
  return fleet.ships.flatMap((fs, i) => {
    const o = fs.ship.landed;
    if (i === fleet.active || !SHIP_CLASSES[fs.cls].wings || fs.ship.crashed || !o || o.body !== body || o.deck !== deck) return [];
    return rangeBearing(o.lat, o.lon, y.site.lat, y.site.lon, y.site.groundRadius).range < 3000 ? [i] : [];
  });
}
function sellGig(i: number): string {
  if (!gigsHere().includes(i)) return 'She is not parked at this base';
  const fs = fleet.ships[i];
  const q = fleet.sellLanded(i, state.t, true);
  if (!q.ok) return q.reason ?? 'Not possible';
  fleetChanged();
  return fs.hire ? `Handed back ${fs.name}: ${fmtCr(-q.credits)} for the hire. Now ${fmtCr(econ.account.credits)}` : `Sold ${fs.name} for ${fmtCr(q.credits)}. Now ${fmtCr(econ.account.credits)}`;
}
function yardView(): YardView | null {
  const st = yardHere();
  if (!st) {
    // A base or float on a world with air: its gigs (world-bound winged craft).
    const g = gigYardRows();
    const y = g ? wingYardHere() : null;
    if (!g || !y) return null;
    return {
      station: y.name, ...g, scrap: [], settle: [],
      sell: gigsHere().map((i) => { const fs = fleet.ships[i], q = fleet.sellLanded(i, state.t, false); return { i, name: fs.name, credits: q.ok ? q.credits : 0, ok: q.ok, reason: q.reason, hired: !!fs.hire }; }),
    };
  }
  return {
    station: st.def.name,
    buy: (Object.keys(SHIP_CLASSES) as ClassId[]).filter((cls) => !SHIP_CLASSES[cls].prizeOnly).map((cls) => {
      const c = SHIP_CLASSES[cls], q = fleet.buy(cls, st, state.t, true, false);
      return { cls, name: c.name, price: c.price, blurb: c.blurb, ok: q.ok, reason: q.reason, crew: c.crew, prizeCrew: c.prizeCrew };
    }),
    hire: (Object.keys(SHIP_CLASSES) as ClassId[]).filter((cls) => SHIP_CLASSES[cls].hirePerDay !== null).map((cls) => {
      const q = fleet.hire(st, state.t, true, false, cls);
      return { cls, name: SHIP_CLASSES[cls].name, rate: SHIP_CLASSES[cls].hirePerDay!, ok: q.ok, reason: q.reason };
    }),
    scrap: fleet.ships.flatMap((fs, i) => {
      if (!fs.ship.crashed || fs.hire || i === fleet.active) return [];
      const q = fleet.scrap(i, st, true, false);
      return [{ i, name: fs.name, value: q.value, fee: q.fee, credits: q.credits, ok: q.ok, reason: q.reason }];
    }),
    settle: fleet.ships.flatMap((fs, i) => {
      if (fleet.owed(fs) === null || i === fleet.active) return [];
      const q = fleet.settle(i, st, true, false);
      return [{ i, name: fs.name, charge: q.credits, ok: q.ok, reason: q.reason }];
    }),
    sell: fleet.ships.flatMap((fs, i) => {
      if (i === fleet.active || fleet.stationOf(fs) !== st || fs.ship.crashed) return [];
      const q = fleet.sell(i, st, state.t, true, false);
      return [{ i, name: fs.name, credits: q.ok ? q.credits : 0, ok: q.ok, reason: q.reason, hired: !!fs.hire }];
    }),
  };
}
function fleetAct(act: string, i: number, cls: string): string {
  if (ROVER_ACTS.has(act)) return roverAct(act, i, cls); // rovers
  if (act === 'fly') return switchShip(i);
  if (act === 'view') return viewShip(i);
  if (act === 'launch') return launchLander(i);
  if (act === 'refuel') return refuelFromHost(i);
  if (act === 'stow') return stowLander(i);
  // Prizes (stage P3).
  if (act === 'crew+' || act === 'crew-') {
    const fs = fleet.ships[i];
    if (!fs || fs === fleet.current) return 'Choose another ship of yours';
    return fleet.sendCrew(act === 'crew+' ? fleet.current : fs, act === 'crew+' ? fs : fleet.current, 1) ?? `${fs.name}: ${fleet.handsOf(fs)} hands; ${fleet.current.name}: ${fleet.handsOf(fleet.current)}`;
  }
  // Hands, signed on where she lies (sim/fleet.ts signOn).
  if (act === 'sign' || act === 'signsail' || act === 'signfull' || act === 'payoff') {
    const fs = fleet.ships[i];
    if (!fs) return 'No such ship';
    const c = fleet.crew(fs);
    const n = act === 'signsail' ? c.min - c.hands : act === 'signfull' ? c.full - c.hands : 1;
    return (act === 'payoff' ? payOffHands(i, 1) : signOnHands(i, n)).text;
  }
  if (act === 'handover') return handOver();
  if (act === 'letgo') return release();
  if (act === 'sail') return sailPrize(i);
  if (act === 'buy' && cls === 'gig' && !yardHere()) return buyGig();
  if (act === 'hire' && cls === 'gig' && !yardHere()) return buyGig(true);
  if (act === 'sell' && !yardHere() && fleet.ships[i] && SHIP_CLASSES[fleet.ships[i].cls].wings) return sellGig(i);
  if (act === 'buy') return buyShip(cls);
  if (act === 'hire') return hireLander(cls || 'lander');
  if (act === 'sell') return sellShip(i);
  if (act === 'scrap') return scrapWreck(i);
  if (act === 'settle') return settleWreck(i);
  if (act === 'abandon') return abandonWreck(i);
  if (act === 'rename') {
    const fs = fleet.ships[i];
    const n = fs ? prompt(`A new name for ${fs.name}`, fs.name) : null;
    return n === null ? '' : renameShip(i, n);
  }
  return '';
}
/** The HUD's lines: which ship, and a flown pinnace's approach to a cradle. */
function fleetHud(lines: string[]): void {
  if (fleet.ships.length > 1) lines.push(`aboard  <b>${fleet.current.name.replace(/[<&]/g, '')}</b>, ${SHIP_CLASSES[fleet.current.cls].name}   (6: fleet of ${fleet.ships.length})`);
  const ap = fleet.cradleApproach(5000);
  if (ap) lines.push(`cradle  ${ap.host.name.replace(/[<&]/g, '')}   ${ap.range < 100 ? `${ap.range.toFixed(1)} m` : fmtDist(ap.range)}   closing ${ap.closing.toFixed(2)} m/s   ${ap.angle.toFixed(1)}° off   (latch: ≤1.2 m, ≤0.4 m/s, ≤6°)`);
}
/** window.space.npc: other ships (sim/traffic.ts), for the console and test scripts. */
const npcApi = {
  traffic,
  /** The first n ships (or those whose name or id matches). */
  list: (match: string | number = 20) => traffic.ships
    .filter((s, i) => (typeof match === 'number' ? i < match : s.id === match || s.name.toLowerCase().includes(match.toLowerCase())))
    .map((s) => { const w = traffic.where(s, state.t); return `${s.id} ${npcLabel(s)} (${s.role}, ${LINE_NAMES[s.line]}): ${w.state === 'port' ? `at ${w.at!.name}` : `${w.from!.name} > ${w.to!.name}`}${w.burning ? ', burning' : ''}`; }),
  /** Where she is and what she is doing. */
  info: (id: string) => {
    const s = traffic.byId(id) ?? traffic.ships.find((x) => x.name === id);
    if (!s) return `No ship ${id}`;
    const w = traffic.where(s, state.t), v = w.voyage;
    return { id: s.id, name: npcLabel(s), role: s.role, line: LINE_NAMES[s.line], state: w.state, doing: npcInPort(s, true), at: w.at?.name, from: w.from?.name, to: w.to?.name,
      next: fmtDuration(w.next - state.t), burning: w.burning, mode: v?.timing.mode, dv: v && Math.round(v.timing.dv), cargo: v?.cargo, slotDays: s.slot / 86400 };
  },
  /** Point the camera at her (she has no model yet: a label, and a glint when burning). */
  goto: (id: string) => { const s = traffic.byId(id) ?? traffic.ships.find((x) => x.name === id); if (!s) return `No ship ${id}`; focusNpc(s); return npcLabel(s); },
  /** The first ship under way near a body or station (by id), for goto. */
  near: (bodyId = 'earth', within = 1e9) => {
    const b = sys.get(bodyId), p = vec3();
    return traffic.ships.filter((s) => traffic.where(s, state.t).state === 'under way')
      .map((s) => ({ s, d: Math.hypot(...(['x', 'y', 'z'] as const).map((k) => trafficView.position(s, state.t, p)[k] - b.pos[k])) }))
      .filter((x) => x.d < within).sort((a, b2) => a.d - b2.d).slice(0, 10).map((x) => `${x.s.id} ${npcLabel(x.s)} ${fmtDist(x.d)}`);
  },
  /** Every ship in port at a station (by id), as described everywhere (sim/inport.ts): docked, at moorings, approaching, ... */
  roads: (id = 'highdock') => traffic.ships.filter((s) => { const w = traffic.where(s, state.t); return w.state === 'port' && w.at?.id === id; })
    .map((s) => `${s.id} ${npcLabel(s)}: ${npcInPort(s, true)}`),
  /** Arrivals and departures at a port. */
  board: (id = 'highdock', limit = 20) => trafficBoard(id, limit),
  /** Stage N2: ships flown near the player (within 200 km of her or the camera's focus), nearest first. */
  promoted: () => nearField.list(),
  /** Stage N2: who is in which port (or pad) of a station or base now, then moorings and the hard standing. */
  ports: (id = 'highdock') => nearField.ports(id, state.t).map((x) => `${x.place}: ${x.ship ?? '-'}${x.ship ? ` (${x.state})` : ''}`),
  /** Stage N2: the promoted ships' full state for the models (system-frame position, attitude, drive, throttle). */
  nearShips: () => nearField.ships(),
  nearField,
  stats: () => ({ ...traffic.stats, done: traffic.done, lag: traffic.lag(state.t), view: trafficView.counts() }),
  /** Throw the event queue away and start it from now (nothing replayed). */
  warmStart: () => traffic.restart(state.t),
  /** Labels and glints on or off. */
  show: (on = true) => (trafficView.on = on),
  /** The contacts panel (key 7): open it, set its filter ('all' | 'near' | 'burning' | 'port'), range index, port, labels (range index or false). */
  contacts: (o: { filter?: string; range?: number; port?: string; labels?: number | false } = {}) => { contactsPanel.setOpen(true); contactsPanel.set(o); },
  /** The autopilot to her (sim/npcmeet.ts): a rendezvous if she coasts in your sphere, else her port. opts.mode: 'now' | 'cheapest' | 'fast'. */
  fly: (id: string, opts: { mode?: PlanMode } = {}) => flyToNpc(id, opts.mode ?? 'now'),
  /** Where the autopilot would meet her now, and the chase and hold in hand. */
  goal: (id: string) => { const s = traffic.byId(id); if (!s) return null; const g = npcGoal(traffic, s, state.t, ship.parent); return { kind: g.kind, port: g.kind === 'orbit' ? null : g.port.name, why: g.kind === 'arrival' ? arrivalWhy(g) : null, chase: npcChase, hold: npcHold }; },
  /** Distance and relative speed to her (her true position), m and m/s. */
  gap: (id: string) => { const s = traffic.byId(id); if (!s) return null; const p = trafficView.position(s, state.t, vec3()); return { m: Math.hypot(p.x - shipTarget.pos.x, p.y - shipTarget.pos.y, p.z - shipTarget.pos.z) }; },
  /** The contacts list as text, as the panel computes it. */
  seen: (filter: ContactFilter = { kind: 'all' }, limit = 10) => contactList(traffic, observe(), state.t, filter, limit)
    .map((c) => `${c.ship.id} ${npcLabel(c.ship)} ${fmtDist(c.dist)} closing ${fmtSpeed(c.closing)} seen ${c.age.toFixed(1)} s ago ${c.state}${c.burning ? ' burning' : ''}`),
};

let compareGroup: THREE.Group | null = null;
function compareModels(classes: (string | null)[]): string {
  if (compareGroup) { shipView.object.remove(compareGroup); compareGroup = null; }
  if (classes[0] === null) return 'removed';
  const list = (classes.length ? classes : ['tender', 'lighter']) as string[];
  compareGroup = new THREE.Group();
  const feet = list.map((c) => (SHIP_CLASSES[c as ClassId]?.legs?.foot ?? 0));
  const low = Math.max(...feet);
  list.forEach((c, i) => {
    const m = buildShipModel(c as ClassId);
    if (c === 'lighter' || c === 'tender') setLighterLegs(m, 1);
    m.position.set(feet[i] - low, 80 + 60 * i, 0); // soles level with the deepest-standing one's
    compareGroup!.add(m);
  });
  shipView.object.add(compareGroup);
  setFocus(shipTarget);
  state.dist = 260;
  return `${list.join(', ')} beside the flown ship: orbit the camera round with the mouse`;
}

/**
 * window.space.whaler (docs/harvester.md H0-H1): her mouth and radiator wings on the flown whaler, her water
 * tanks, and a quick way to get one for a look.
 */
const whalerApi = {
  /** Open her mouth by f (0 shut .. 1 wide, over about 20 s); no argument: as it is. */
  mouth: (f?: number) => {
    if (fleet.current.cls !== 'whaler') return 'Not aboard a whaler (space.whaler.get() buys one at High Dock)';
    if (f !== undefined && Number.isFinite(f)) whalerPose.mouth = Math.min(1, Math.max(0, f));
    return `Mouth ${Math.round(whalerPose.mouth * 100)}% open (now ${Math.round(whalerPose.mouthNow * 100)}%)`;
  },
  /** Radiator wings out (true) or folded (false), over about 30 s; no argument: as they are. Her heat follows (folded, they reject nothing). */
  radiators: (out?: boolean) => {
    if (fleet.current.cls !== 'whaler') return 'Not aboard a whaler (space.whaler.get() buys one at High Dock)';
    if (out !== undefined) ship.heat.extended = !!out;
    return ship.heat.extended ? 'Radiators out' : 'Radiators folded';
  },
  /** Her water tanks: level and capacity, tonnes; `tonnes` sets the level (a test hook until the harvest, stage H2). */
  water: (tonnes?: number) => {
    const fs = fleet.current;
    if (!Fleet.bulkCapacity(fs)) return 'Not aboard a whaler';
    if (tonnes !== undefined) { fleet.setBulk(fs, tonnes); cargoChanged(); }
    const w = fleet.bulkWater(fs);
    return `${fs.name}: ${Math.round(w.level).toLocaleString('en-GB')} of ${w.capacity.toLocaleString('en-GB')} t of water; ${(ship.accel / 9.81).toFixed(3)} g, ${(ship.dvLeft / 1e3).toFixed(0)} km/s left`;
  },
  /** Start harvesting (as key 4): in a ring's layer, mouth open. What it says. */
  harvest: () => (harvest.on ? 'Already harvesting' : toggleHarvest()),
  /** Stop harvesting. */
  stop: () => (harvest.on ? toggleHarvest() : 'Not harvesting'),
  /** The harvest now: the run, what her mouth meets, her tanks and screens. */
  state: () => {
    const fs = fleet.current, c = harvestHere();
    return {
      on: harvest.on, rateTph: harvest.rate * 3.6, screens: harvest.on ? harvest.screens : harvestScreens[fs.id] ?? 1,
      run: { processedT: harvest.processed / 1e3, waterT: harvest.water / 1e3, rejectsT: harvest.rejects / 1e3 },
      tanks: { ...fleet.bulkWater(fs), level: fleet.bulkWater(fs).level + (harvest.on ? harvestPending : 0) },
      mouth: { asked: whalerPose.mouth, now: whalerPose.mouthNow },
      here: c && { region: c.region, km: c.radius / 1e3, heightM: c.height, sigma: c.sigma, layerM: c.layer, share: c.share, ice: c.ice,
        speed: c.speed, forward: c.forward, offeredTph: c.intake * 3.6, perMetreT: perMetreAt(c), fullSweep: fullSweepAt(c),
        refusal: harvestRefusal(c, whalerPose.mouthNow, harvestScreens[fs.id] ?? 1) },
    };
  },
  /** Docked at a station with a market: pump her tanks' water (all, or `tonnes`) into its Water & Volatiles, at the market's sell price. */
  unload: (tonnes?: number) => {
    const fs = fleet.current, st = ship.docked?.station;
    if (!Fleet.bulkCapacity(fs)) return 'Not aboard a whaler';
    if (!st) return 'Dock at a station first';
    harvestFlush();
    const w = fleet.bulkWater(fs);
    const q = bulkWaterSale(econ, st.def.id, state.t, Math.min(w.level, tonnes ?? w.level), true);
    if (!q.ok) return q.reason!;
    fleet.setBulk(fs, w.level - q.tonnes);
    cargoChanged();
    return `${q.tonnes.toLocaleString('en-GB')} t of water pumped across to ${st.def.name} for ${fmtCr(q.credits)}`;
  },
  /**
   * For a look: dock at High Dock (if not docked at a yard that builds her), add her price to the account if it is short,
   * buy a whaler and go aboard. What it says.
   */
  get: () => {
    const st = ship.docked?.station;
    if (!st || Fleet.yardRefusal('whaler', st)) {
      const r = fleetApi.dockAt('highdock');
      if (!ship.docked) return r;
    }
    const c = SHIP_CLASSES.whaler;
    if (econ.account.credits < c.price) econ.account.credits += c.price;
    const r = buyShip('whaler');
    const fs = fleet.ships.findIndex((f, i) => f.cls === 'whaler' && i !== fleet.active && f.ship.docked?.station === ship.docked?.station);
    if (fs < 0) return r;
    return `${r}. ${switchShip(fs)}`;
  },
};

// The whaler's harvest (sim/harvest.ts, docs/harvester.md H2): key 4 in a ring's layer with her mouth open.
let harvest = newHarvest();
/** Screens of each whaler in the fleet (by fleet id); the one flown is harvest.screens while harvesting. */
let harvestScreens: Record<string, number> = {};
/** The fleet ship the harvest is for, water not yet put in her tanks (t: applied in lumps, as her mass is refigured), and the last sim time. */
let harvestFor_ = '', harvestPending = 0, harvestT = 0;
/** What her mouth meets now (null: not a whaler, or not at a ringed planet). */
function harvestHere(): HarvestConditions | null {
  if (fleet.current.cls !== 'whaler' || cross.ship || ship.docked || ship.landed) return null;
  if (ship.parent.def.id !== 'saturn') return null;
  const w = ringWorld();
  if (!w) return null;
  return harvestConditions(w.field, ship.parent.def, ship.r, ship.v, ship.q, whalerPose.mouthNow);
}
function harvestFlush(): void {
  if (!harvestPending) return;
  const fs = fleet.ships.find((f) => f.id === harvestFor_);
  if (fs) { fleet.setBulk(fs, fleet.bulkWater(fs).level + harvestPending); cargoChanged(); }
  harvestPending = 0;
}
function stopHarvest(why: string): string {
  harvest.on = false;
  harvest.rate = 0;
  harvestFlush();
  if (harvestFor_) harvestScreens[harvestFor_] = harvest.screens;
  return say(why, 7000), why;
}
function toggleHarvest(): string {
  if (harvest.on) return stopHarvest(`Harvest stopped: ${Math.round(harvest.water / 1e3).toLocaleString('en-GB')} t of water taken this run`);
  const fs = fleet.current;
  const screens = harvestScreens[fs.id] ?? 1;
  const c = harvestHere();
  const no = fs.cls !== 'whaler' ? 'Not aboard a whaler' : harvestRefusal(c, whalerPose.mouthNow, screens);
  if (no) return say(no, 7000), no;
  const w = fleet.bulkWater(fs);
  if (w.level >= w.capacity - 0.5) return say('Her water tanks are full', 7000), 'Her water tanks are full';
  harvest = { ...newHarvest(screens), on: true };
  harvestFor_ = fs.id;
  harvestT = state.t;
  const m = `Harvesting in the ${c!.region || 'ring'}: ${perMetreAt(c!).toFixed(1)} t per metre swept; ${fullSweepAt(c!).toFixed(2)} m/s forward against the ice fills the plant (4 again to stop)`;
  return say(m, 8000), m;
}
const perMetreAt = (c: HarvestConditions) => (c.share > 0 ? (c.intake > 0 && c.forward > 0 ? c.intake / c.forward : c.sigma * MOUTH_WIDTH * c.share) / 1e3 : 0);
const fullSweepAt = (c: HarvestConditions) => { const m = perMetreAt(c) * 1e3; return m > 0 ? PLANT_RATE / m : Infinity; };
/** Each frame: what her plant took since last time, exactly, however fast time runs (conditions from the frame's start). */
function harvestTick(): void {
  const dt = state.t - harvestT;
  harvestT = state.t;
  if (!harvest.on) return;
  const fs = fleet.current;
  if (fs.id !== harvestFor_) return void stopHarvest('Harvest stopped: you left her');
  const c = harvestHere();
  if (!c || !(c.sigma > 0)) return void stopHarvest('Harvest stopped: out of the ring');
  if (whalerPose.mouth < 0.05) return void stopHarvest('Harvest stopped: her mouth is shut');
  const w = fleet.bulkWater(fs), room = (w.capacity - w.level - harvestPending) * 1e3;
  const r = harvestFor(harvest, c.intake, c.ice, dt, room);
  harvestPending += r.water / 1e3;
  if (harvestPending >= 10 || r.full || r.worn) harvestFlush();
  harvestScreens[fs.id] = harvest.screens;
  if (r.full) stopHarvest('Water tanks full: harvest stopped. Close her mouth (space.whaler.mouth(0)) before you go');
  else if (r.worn) stopHarvest('The screens are worn through: harvest stopped (re-line them at a yard)');
}
/** HUD lines while harvesting, or with her mouth open in a ring. */
function harvestHud(lines: string[]): void {
  if (fleet.current.cls !== 'whaler') return;
  if (!harvest.on && whalerPose.mouth < 0.05) return;
  const c = harvestHere();
  if (!c || !(c.sigma > 0)) return;
  const w = fleet.bulkWater(fleet.current), level = w.level + (harvest.on ? harvestPending : 0);
  const fwd = `${c.forward >= 0 ? '' : '<b>backing</b> '}${Math.abs(c.forward) < 0.1 ? `${(Math.abs(c.forward) * 100).toFixed(1)} cm/s` : fmtSpeed(Math.abs(c.forward))}`;
  lines.push(`<b>${harvest.on ? 'HARVEST' : 'MOUTH OPEN'}</b>   ${c.region || 'ring'}   intake <b>${((harvest.on ? harvest.rate : Math.min(c.intake, PLANT_RATE)) * 3.6).toFixed(0)} t/h</b> of 5,000   sweep ${fwd} forward (${fmtSpeed(c.speed)} against the ice)   for a full plant ${fullSweepAt(c) < 100 ? `${(fullSweepAt(c) * 100).toFixed(1)} cm/s` : '-'}`);
  lines.push(`        tanks <b>${Math.round(level).toLocaleString('en-GB')}</b> of ${w.capacity.toLocaleString('en-GB')} t   mouth ${Math.round(whalerPose.mouthNow * 100)}%, ${Math.round(c.share * 100)}% of the layer   ${Math.abs(c.height).toFixed(1)} m ${c.height >= 0 ? 'north' : 'south'}   screens ${Math.round((harvest.on ? harvest.screens : harvestScreens[fleet.current.id] ?? 1) * 100)}%${harvest.on ? `   rejects ${Math.round(harvest.rejects / 1e3).toLocaleString('en-GB')} t` : '   4: harvest'}`);
}
registerSaveSection('harvest', {
  save: () => ({ run: snapshotHarvest(harvest), ship: harvestFor_, screens: { ...harvestScreens } }),
  load: (d) => {
    const o = (d ?? {}) as { run?: unknown; ship?: string; screens?: Record<string, number> };
    harvest = restoreHarvest(o.run);
    harvestFor_ = typeof o.ship === 'string' ? o.ship : '';
    harvestScreens = {};
    for (const [k, v] of Object.entries(o.screens ?? {})) if (typeof v === 'number' && Number.isFinite(v)) harvestScreens[k] = Math.min(1, Math.max(0, v));
    harvestPending = 0;
    harvestT = state.t;
    if (harvest.on) whalerPose.mouth = whalerPose.mouthNow = 1; // she was harvesting: her mouth was open
  },
  reset: () => void (harvest = newHarvest(), harvestScreens = {}, harvestFor_ = '', harvestPending = 0),
});

/** window.space.fleet: for the console and test scripts. */
const fleetApi = {
  list: () => fleet.list(),
  switch: (i: number) => switchShip(i),
  rename: (i: number, name: string) => renameShip(i, name),
  buy: (cls: string) => buyShip(cls),
  sell: (i: number) => sellShip(i),
  /** Wrecks: scrap by salvage contract (docked at a yard), abandon anywhere, settle a hired one's charge (at a yard). */
  scrap: (i: number) => scrapWreck(i),
  abandon: (i: number) => abandonWreck(i),
  settle: (i: number) => settleWreck(i),
  /** Hire a lander: 'lander' (a pinnace, the default) or 'lighter'. */
  hire: (cls?: string) => hireLander(cls),
  /** Hands (sim/fleet.ts signOn): ship i's (default the flown) hands, sailing minimum, full complement, port and fee per hand here. */
  crew: (i?: number) => { const fs = i === undefined ? fleet.current : fleet.ships[i]; return fs ? fleet.crew(fs) : null; },
  /** Sign on n hands for ship i where she lies (a station or base with a market), at its fee: what it says. */
  signOn: (i: number, n: number) => signOnHands(i, n).text,
  /** Pay off n hands from ship i in port (no refund). */
  payOff: (i: number, n: number) => payOffHands(i, n).text,
  launch: (i?: number) => launchLander(i),
  /** Refuel the pinnace on a cradle (default: the flown ship's) from the water in her host's hold, up to `tonnes` (default: full). */
  refuelFromHost: (i?: number, tonnes?: number) => refuelFromHost(i, tonnes),
  /** The flown ship's lander water tanks (or ship i's): level and capacity, tonnes. */
  water: (i?: number) => { const fs = i === undefined ? fleet.current : fleet.ships[i]; return fs ? fleet.water(fs) : null; },
  /** Buy lander water where the flown ship is docked, up to `tonnes` more (default: fill the tanks). */
  fillWater: (tonnes?: number) => fillLanderWater(tonnes),
  /** Stow the pinnace on a docked host's cradle at a free port of that station. */
  stow: (i?: number) => stowLander(i),
  view: (i: number) => viewShip(i),
  /**
   * Show-and-compare (for a browser look; not saved): models of the given classes,
   * legs down, standing side by side 60 m apart off the flown ship's +Y side, soles
   * level, their axes along hers; the camera turned onto them. compare() alone puts
   * the tender beside the lighter; compare(null) takes them away.
   */
  compare: (...classes: (string | null)[]) => compareModels(classes),
  /** The flown pinnace's port against the nearest free cradle. */
  cradle: () => fleet.cradleApproach(),
  /** Send the flown ship to ship i by the autopilot (on arrival a pinnace docks on the cradle unless dock is false). */
  goto: (i: number, opts: { dock?: boolean; mode?: PlanMode; standoffKm?: number; circle?: boolean } = {}) =>
    goToShip(i, opts.mode ?? 'now', { dock: opts.dock ?? true, circle: opts.circle, standoff: opts.standoffKm === undefined ? undefined : opts.standoffKm * 1e3 }),
  /** The cradle docking autopilot (g): the flown pinnace onto the nearest free cradle within 5 km. */
  dockCradle: () => {
    const cr = ridesCradle() && !ship.docked && !ship.landed ? fleet.cradleApproach(CRADLE_REACH) : null;
    return cr ? startCradleDocking(cr.host) : 'No free cradle within 5 km (fly a pinnace)';
  },
  /** The ships the Go to menu lists. */
  meetable: () => shipsToMeet(fleet, (b) => sysOf(b) === here()),
  panel: () => fleetPanel.toggle(),
  /** Testing: dock the flown ship outright at a free port of a station or carrier in her system (default High Dock). */
  dockAt: (id = 'highdock') => {
    const st = findBody(id);
    if (!st || st.def.kind !== 'station' || isVisitor(st)) return `No station ${id}`;
    const no = leaveRefusal();
    if (no) return no;
    // (at a carrier, a barque takes a great berth; and a port with room for her hull beside the ships docked round it)
    const port = fleet.freePort(st, ship.greatBerth, { hull: fleet.hullOf(fleet.current), port: flownClass().port.pos }, lyingAt(st));
    if (!port) return `No free port at ${st.def.name}`;
    setFlight(false);
    Object.assign(auto, { target: null, status: 'No destination set', legs: 0 });
    Fleet.dockAt(ship, st, port);
    afterSwitch();
    return dockedNote();
  },
  fleet,
};

// ---------- rovers (sim/rover.ts, sim/rovers.ts, render/ships/rover.ts; docs/rovers.md stage 1) ----------
// Bought at a yard (or a base's) into the flown ship's hold; driven off beside
// her once she is landed (0), and back aboard within 25 m of her feet (0 again).
// One rover at a time is driven (`driving`): the keys and the camera are hers
// while the flown ship stays where she is. Every rover out on the ground is
// stepped on the sim clock's grid each frame (sim/rover.ts advanceRover):
// parked ones skip ahead, drawing only their standby power.
const pool = new Motorpool();
fleet.extraLoad = (fs) => pool.tonnesAboard(fs.id); // her rovers ride in her hold like cargo
/** The rover being driven, by id, or null (the flown ship has the helm). */
let driving: string | null = null;
/** Controls set from a script (space.rover.drive), held until changed; null: the keys. */
let roverScript: RoverInput | null = null;
interface RoverView { view: View; id: string }
const roverViews = new Map<string, RoverView>();
const roverSpare: RoverView[] = [];
const roverMat = new THREE.Matrix4(), roverAx = { f: new THREE.Vector3(), l: new THREE.Vector3(), u: new THREE.Vector3() };

const drivenUnit = (): RoverUnit | null => (driving ? pool.byId(driving) ?? null : null);
/** A rover's body (null if she is aboard, or her world is not in being). */
function roverBody(u: RoverUnit): Body | null {
  if (!u.st) return null;
  return findBody(u.st.body) ?? null;
}
/** The flown ship's tonnes of cargo (the hold's own, beside rovers). */
const cargoOf = (fs: FleetShip) => cargoMass({ credits: 0, ...fleet.storesOf(fs) });

/** Her world, as sim/rover.ts needs it: ground, gravity, what the ground is made of, air, rocks and sunlight. */
const roverEnvs = new Map<string, { env: RoverEnv; key: string }>();
/** The fleet panel's rover buttons (ui/fleet.ts). */
const ROVER_ACTS = new Set(['rbuy', 'rsell', 'rdeploy', 'rstow', 'rleave', 'rdrive', 'rview']);
function roverEnv(b: Body, s: RoverState): RoverEnv | null {
  const ground = groundFor(b);
  if (!ground) return null;
  let e = roverEnvs.get(b.def.id);
  if (!e || e.env.ground !== ground) {
    const info = surfaceInfo(b.def), air = airOf(b.def), sites = sitesOn(b.def.id);
    let mk = '', mat: Material = 'regolith';
    const env: RoverEnv = {
      ground, mu: b.def.mu,
      // What the ground is made of: asked again only every few metres (it comes from the painted map's lattice).
      material: info ? (la, lo) => {
        const k = `${la.toFixed(4)},${lo.toFixed(4)}`;
        if (k !== mk) { mk = k; mat = info(la, lo).material; }
        return mat;
      } : undefined,
      rho: air ? (r) => density(air, r - b.def.radius) : undefined,
      rocks: (la, lo, radius) => rocksNear(b.def, sites, la, lo, radius, 0.4).map((r) => ({ id: r.id, lat: r.lat, lon: r.lon, size: r.size, stands: r.size * r.flat * (1 - r.sink) })),
    };
    // The ground has changed under rovers already out (the Moon's height map arriving): each stands on it as it is now.
    if (e) for (const u of pool.out(b.def.id)) { const t = u.st!; t.r = ground(t.lat, t.lon, t.r + 2); t.vu = 0; t.onGround = true; }
    roverEnvs.set(b.def.id, (e = { env, key: '' }));
  }
  e.env.sun = sunOnLevel(b, s);
  return e.env;
}
/** Sunlight on a level panel where she is, W/m^2 (the star's light at her distance, times the sine of its height; no shadows). */
function sunOnLevel(b: Body, s: RoverState): number {
  const fr = pointFrame(b, s.lat, s.lon, s.r, state.t);
  const sun = here().root.pos;
  const dx = sun.x - b.pos.x - fr.origin.x, dy = sun.y - b.pos.y - fr.origin.y, dz = sun.z - b.pos.z - fr.origin.z;
  const d = Math.hypot(dx, dy, dz) || 1;
  const sinEl = (dx * fr.up.x + dy * fr.up.y + dz * fr.up.z) / d;
  return sinEl > 0 ? 1361 * (here().star?.lum ?? 1) * (AU / d) ** 2 * sinEl : 0;
}

/** The driver's controls: a script's, or the keys (W S ahead and back, A D steer, X brakes, Shift gently). */
function roverControls(): RoverInput {
  if (roverScript) return { ...roverScript, crewed: true };
  const on = (k: string) => (held.has(k) ? 1 : 0);
  const gentle = held.has('shift') ? 0.3 : 1;
  return { throttle: (on('w') - on('s')) * gentle, steer: (on('d') - on('a')) * (held.has('shift') ? 0.4 : 1), brake: on('x'), crewed: true };
}

/** Each frame: every rover out on the ground on to now; the driven one by her controls. Returns true if any is moving. */
function roverTick(): void {
  // Rovers aboard take their room in her hold: the market's capacity is what is left (sim/rovers.ts carryRefusal counts the same).
  const room = Math.max(0, flownClass().holdTonnes - pool.tonnesAboard(fleet.current.id));
  if (econ.account.holdCapacity !== room) econ.account.holdCapacity = room;
  for (const u of pool.rovers) {
    const s = u.st, b = u.st ? roverBody(u) : null;
    if (!s || !b || sysOf(b) !== here()) continue;
    const env = roverEnv(b, s);
    if (!env) continue;
    const mine = u.id === driving;
    let inp: RoverInput = mine ? roverControls() : { throttle: 0, steer: 0, brake: 0, crewed: false };
    // Taking the controls by hand ends her drive-to.
    if (mine && s.auto && !roverScript && (inp.throttle !== 0 || inp.steer !== 0 || inp.brake !== 0)) {
      s.auto = null;
      say('Rover autopilot off: you have her', 4000);
    }
    if (mine && s.auto) inp = { ...inp, throttle: 0, steer: 0, brake: 0 };
    const news = advanceRover(s, state.t, inp, env);
    for (const n of news) say(mine ? n : `${u.name}: ${n}`, 7000);
    if (news.some((n) => /^(Wrecked|Hit|Came down|Sliding|She has rolled|Her power)/.test(n))) state.warp = 0;
  }
  // Ships of hers gone (sold, scrapped) take the rovers in their holds with them.
  const lost = pool.dropOrphans(new Set(fleet.ships.map((fs) => fs.id)));
  if (lost.length) say(`${lost.join(', ')} went with her ship`, 7000);
  const u = drivenUnit();
  // The driven rover must be out, and on the flown ship's world (or the ship's world must be hers): else the helm goes back.
  if (driving && (!u || !u.st || u.st.body !== ship.parent.def.id || cross.ship)) leaveRover(u && u.st ? `Left ${u.name}: the ship has gone from her world` : '');
}
/** Some rover out on the ground is moving (or driving to somewhere): warp is held to x100 while she is. */
function roverMoving(): boolean {
  return pool.rovers.some((u) => {
    const s = u.st;
    return !!s && (!!s.auto || !s.onGround || Math.abs(s.vf) > 1e-3 || Math.abs(s.vs) > 1e-3 || (u.id === driving && roverControls().throttle !== 0));
  });
}

/** Each frame, after the camera is set: a model and a label for each rover out on the ground, placed, posed, and the far model when far. */
function syncRovers(): void {
  for (const [id, rv] of roverViews) {
    const u = pool.byId(id);
    if (u?.st && roverBody(u)) continue;
    if (state.focus === rv.view.target) setFocus(shipTarget);
    views.splice(views.indexOf(rv.view), 1);
    targets.splice(targets.indexOf(rv.view.target), 1);
    rv.view.object.visible = false;
    rv.view.label.style.display = 'none';
    roverViews.delete(id);
    roverSpare.push(rv);
  }
  for (const u of pool.rovers) {
    const s = u.st, b = u.st ? roverBody(u) : null;
    if (!s || !b) continue;
    let rv = roverViews.get(u.id);
    if (!rv) {
      // A spare model of her class (each class has its own design).
      const k = roverSpare.findIndex((r) => roverModelClass(r.view.object) === u.cls);
      rv = k >= 0 ? roverSpare.splice(k, 1)[0] : undefined;
      if (rv) { rv.view.object.visible = true; rv.view.object.scale.setScalar(ROVER_CLASSES[u.cls].modelScale); }
      else {
        const target: Target = { name: u.name, kind: 'ship', radius: 6, pos: vec3(), body: null };
        const object = buildRover(u.cls);
        object.scale.setScalar(ROVER_CLASSES[u.cls].modelScale); // each model is built in her class's metres over modelScale
        scene.add(object);
        const label = makeLabel(u.name, 'ship');
        label.addEventListener('click', () => setFocus(target));
        rv = { view: { target, object, orbit: null, label, spin: null, screen: { x: 0, y: 0, visible: false } }, id: u.id };
      }
      rv.id = u.id;
      views.push(rv.view);
      targets.push(rv.view.target);
      roverViews.set(u.id, rv);
    }
    const tg = rv.view.target;
    if (tg.name !== u.name) rv.view.label.textContent = tg.name = u.name;
    tg.home = b;
    placeRover(rv.view.object, tg, b, s);
  }
}
/** Put her model where she is, square to the ground under her wheels, wheels steered, turned and on the ground. */
function placeRover(model: THREE.Object3D, tg: Target, b: Body, s: RoverState): void {
  const fr = pointFrame(b, s.lat, s.lon, s.r, state.t);
  tg.pos.x = b.pos.x + fr.origin.x; tg.pos.y = b.pos.y + fr.origin.y; tg.pos.z = b.pos.z + fr.origin.z;
  const sh = Math.sin(s.heading), ch = Math.cos(s.heading), cp = Math.cos(s.pitch), sp = Math.sin(s.pitch);
  const V = (e: number, n: number, u: number, out: THREE.Vector3) => out.set(fr.east.x * e + fr.north.x * n + fr.up.x * u, fr.east.y * e + fr.north.y * n + fr.up.y * u, fr.east.z * e + fr.north.z * n + fr.up.z * u);
  const tip = s.tipped ? Math.PI / 2 : 0; // on her side: drawn lying on her left, raised by half her width
  const rr = Math.cos(s.roll + tip), rs = Math.sin(s.roll + tip);
  if (s.tipped) {
    const h = ROVER_CLASSES[s.cls].width / 2;
    tg.pos.x += fr.up.x * h; tg.pos.y += fr.up.y * h; tg.pos.z += fr.up.z * h;
  }
  V(sh * cp, ch * cp, sp, roverAx.f);
  // Her right side, raised by the roll; left is its opposite.
  V(ch * rr, -sh * rr, rs, roverAx.l).negate();
  roverAx.u.crossVectors(roverAx.f, roverAx.l).normalize();
  roverAx.l.crossVectors(roverAx.u, roverAx.f).normalize();
  roverMat.makeBasis(roverAx.f, roverAx.l, roverAx.u);
  model.quaternion.setFromRotationMatrix(roverMat);
  const dist = Math.hypot(tg.pos.x - camPos.x, tg.pos.y - camPos.y, tg.pos.z - camPos.z);
  setRoverDetail(model, dist);
  if (dist > 600) return;
  // Each wheel on its arm: the ground under it against the plane of her body.
  const env = roverEnvs.get(b.def.id)?.env, g = env?.ground;
  const rise: number[] = [];
  const R = s.r, kN = 180 / (Math.PI * R), kE = kN / Math.max(1e-6, Math.cos((s.lat * Math.PI) / 180));
  const grade = Math.tan(s.pitch), cross = Math.tan(s.roll);
  for (const w of roverWheels(s.cls)) {
    if (!g || !s.onGround || s.tipped) { rise.push(-ROVER_CLASSES[s.cls].travel / ROVER_CLASSES[s.cls].modelScale); continue; }
    const k = ROVER_CLASSES[s.cls].modelScale, wx = w.x * k, wy = w.y * k;
    const e = wx * sh - wy * ch, n = wx * ch + wy * sh;
    rise.push((g(s.lat + n * kN, s.lon + e * kE, s.r + 2) - (s.r + wx * grade - wy * cross)) / k); // in the model's own units
  }
  poseRover(model, { steer: s.steer, spin: s.spin, rise });
}
/** Where the eye was last frame (system axes): for the rovers' level of detail. */
const camPos = { x: 0, y: 0, z: 0 };

/** East, north and up on the ground under a rover (system axes), for the camera. */
function roverAxes(u: RoverUnit): Axes3 | null {
  const b = roverBody(u), s = u.st;
  if (!b || !s) return null;
  const fr = pointFrame(b, s.lat, s.lon, s.r, state.t);
  return { e: fr.east, n: fr.north, u: fr.up };
}
/** The rover whose model the camera is on, if any. */
function roverFocused(): RoverUnit | null {
  for (const [id, rv] of roverViews) if (rv.view.target === state.focus) return pool.byId(id) ?? null;
  return null;
}
/** Chase camera: behind the driven rover, a little above, easing round as she turns. */
const roverCam = { chase: true };
function roverCamera(dt: number): void {
  const u = drivenUnit();
  if (!u?.st || !roverCam.chase || roverFocused() !== u) return;
  const s = u.st;
  const want = Math.atan2(-Math.cos(s.heading), -Math.sin(s.heading)); // yaw (from east towards north) of the eye's direction: behind her
  let d = want - state.yaw;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  state.yaw += d * Math.min(1, dt * 2.5);
}

/** Take the wheel of rover u: the camera goes behind her. */
function takeWheel(u: RoverUnit): string {
  // The flown ship must not need her pilot: nothing is flown unattended (the fleet's rule for switching).
  if (surface || docking || ship.burn || pairPilot || habPilot) return say('Her ship is under an autopilot or burning: wait until she is down or done', 6000), 'Ship busy';
  if (flight.on) setFlight(false);
  held.clear();
  roverScript = null;
  driving = u.id;
  syncRovers();
  const rv = roverViews.get(u.id);
  if (rv) {
    setFocus(rv.view.target);
    state.dist = 28;
    state.pitch = 0.3;
    roverCam.chase = true;
  }
  state.warp = Math.min(state.warp, 1);
  return `Driving ${u.name}: W S ahead and back, A D steer, X brakes, G back to the ship, 0 to leave her (or drive aboard within ${STOW_REACH} m)`;
}
/** Give the helm back to the flown ship (the rover stays where she is, braked). */
function leaveRover(note = ''): string {
  const u = drivenUnit();
  driving = null;
  roverScript = null;
  held.clear();
  if (u && roverFocused() === u) setFocus(shipTarget);
  const m = note || (u ? `Left ${u.name} parked; 0 or the fleet panel to take her again` : '');
  if (m) say(m, 6000);
  return m;
}
/** Key 0: drive a rover off the landed ship; take the wheel of one out here; or, driving, drive her aboard (near a landed ship) or leave her. */
function roverKey0(): string {
  const u = drivenUnit();
  if (u?.st) {
    const host = pool.nearestHost(u, fleet.ships.filter((fs) => fs.ship.landed));
    if (host) {
      const no = pool.stow(u, host, cargoOf(host));
      if (no) return say(no, 6000), no;
      fleet.reload(host);
      leaveRover(' ');
      const m = `${u.name} drove aboard ${host.name}`;
      return say(m, 6000), m;
    }
    return leaveRover();
  }
  const aboard = pool.aboard(fleet.current.id)[0];
  if (aboard && ship.landed) return deployRover(pool.rovers.indexOf(aboard));
  const out = pool.out(ship.parent.def.id).filter((r) => r.st!.hull > 0);
  if (out.length) {
    const L = ship.landed;
    const nearest = L ? out.sort((a, b) => rangeBearing(L.lat, L.lon, a.st!.lat, a.st!.lon, 1).range - rangeBearing(L.lat, L.lon, b.st!.lat, b.st!.lon, 1).range)[0] : out[0];
    const m = takeWheel(nearest);
    return say(m, 8000), m;
  }
  const m = aboard ? 'Land first: a rover drives off a ship standing on the ground' : pool.rovers.length ? 'No rover aboard her or out on this world' : 'No rover: buy one at a yard (6: fleet panel), docked or on a base\'s pad';
  return say(m, 6000), m;
}
/** Drive rover i off her landed host, and take her wheel. */
function deployRover(i: number): string {
  const u = pool.rovers[i];
  if (!u) return 'No such rover';
  const host = u.aboard ? fleet.byId(u.aboard) : undefined;
  const no = pool.deployRefusal(u, host, host?.ship.landed ? groundFor(host.ship.parent) : null);
  if (no) return say(no, 6000), no;
  pool.deploy(u, host!, groundFor(host!.ship.parent)!, state.t);
  fleet.reload(host!);
  fleetChanged();
  if (host !== fleet.current) return `${u.name} is out beside ${host!.name}`;
  const m = takeWheel(u);
  return say(m, 8000), m;
}
/** Where rovers are for sale now: a yard the flown ship is docked at, or the base whose pad she stands on (if it has a yard). */
function roverYard(): string | null {
  const st = yardHere();
  if (st) return st.def.name;
  const lm = landedMarket();
  return lm && !ship.landed?.deck && gearSoldAt(econ, lm.id) ? lm.name : null;
}
function buyRover(cls: string): string {
  const where = roverYard();
  if (!where) return say('Rovers are sold at yards: dock at one, or land on a base\'s pad that has one', 6000), 'No yard here';
  if (!isRoverClass(cls)) return `No such rover (${Object.keys(ROVER_CLASSES).join(', ')})`;
  const r = pool.buy(cls, fleet.current, cargoOf(fleet.current), econ.account.credits);
  if (typeof r === 'string') return say(r, 6000), r;
  econ.account.credits -= ROVER_CLASSES[cls].price;
  fleet.reload(fleet.current);
  const m = `Bought ${r.name} for ${fmtCr(ROVER_CLASSES[cls].price)}: in ${fleet.current.name}'s hold. Land, then 0 to drive her off`;
  return say(m, 8000), m;
}
function sellRover(i: number): string {
  const u = pool.rovers[i];
  if (!u) return 'No such rover';
  if (!roverYard()) return 'Sell her at a yard';
  const r = pool.sell(u.id, fleet.current.id);
  if (typeof r === 'string') return say(r, 6000), r;
  econ.account.credits += r;
  fleet.reload(fleet.current);
  const m = `Sold ${u.name} for ${fmtCr(r)}`;
  return say(m, 6000), m;
}
function stowRover(i: number): string {
  const u = pool.rovers[i];
  if (!u?.st) return 'She is aboard already';
  const host = pool.nearestHost(u, fleet.ships.filter((fs) => fs.ship.landed));
  if (!host) return say(`Drive her within ${STOW_REACH} m of a landed ship of yours first`, 6000), 'No ship near';
  const no = pool.stow(u, host, cargoOf(host));
  if (no) return say(no, 6000), no;
  if (driving === u.id) leaveRover(' ');
  fleet.reload(host);
  const m = `${u.name} drove aboard ${host.name}`;
  return say(m, 6000), m;
}
/** Send rover u (default: the driven one) to (lat, lon), or back to the flown ship ('home'). */
function roverGoto(where: { lat: number; lon: number } | 'home', u = drivenUnit()): string {
  if (!u?.st) return 'No rover out';
  const s = u.st;
  if (where === 'home') {
    const hosts = fleet.ships.filter((fs) => fs.ship.landed?.body === s.body && !fs.ship.landed.deck);
    const L = (hosts.find((fs) => fs === fleet.current) ?? hosts[0])?.ship.landed;
    const fs = hosts.find((h) => h.ship.landed === L);
    if (!L || !fs) return say('No ship of yours landed on this world to drive back to', 6000), 'No ship';
    driveTo(s, L.lat, L.lon, footOf(fs) + ROVER_CLASSES[s.cls].length / 2 + STOW_REACH * 0.6, fs.name);
    return say(`${u.name} driving back to ${fs.name} (${Math.round(rangeBearing(s.lat, s.lon, L.lat, L.lon, s.r).range)} m)`, 6000), 'Driving';
  }
  driveTo(s, where.lat, where.lon, 8, `${where.lat.toFixed(3)}°, ${where.lon.toFixed(3)}°`);
  return say(`${u.name} driving to ${where.lat.toFixed(3)}°, ${where.lon.toFixed(3)}° (${Math.round(rangeBearing(s.lat, s.lon, where.lat, where.lon, s.r).range)} m)`, 6000), 'Driving';
}
/** Keys while driving (from pressKey): true if taken. */
function roverKey(key: string): boolean {
  if ((key.length === 1 && 'wasdx'.includes(key)) || key === 'shift') {
    held.add(key);
    return true;
  }
  if (key === 'g') {
    const s = drivenUnit()?.st;
    if (s?.auto) {
      s.auto = null;
      say('Rover autopilot off: you have her', 4000);
    } else roverGoto('home');
    return true;
  }
  if (key === 'c') {
    const u = drivenUnit(), rv = u ? roverViews.get(u.id) : undefined;
    if (rv) { setFocus(rv.view.target); state.dist = 28; state.pitch = 0.3; roverCam.chase = true; }
    return true;
  }
  // The ship's own flying keys do nothing while she drives (the time, camera, panels and saving keys still work).
  if (key.length === 1 && 'rqeijkhntuyz=-+_123458'.includes(key)) {
    say('Driving a rover: 0 to leave her first', 3000);
    return true;
  }
  return false;
}

/** The fleet panel's rover lines. */
function roverRows(): RoverRow[] {
  const shipName = (id: string) => fleet.byId(id)?.name ?? '?';
  const bodyName = (id: string) => findBody(id)?.def.name ?? id;
  const yard = !!roverYard();
  return pool.rovers.map((u, i) => {
    const acts: RoverRow['acts'] = [];
    const host = u.aboard ? fleet.byId(u.aboard) : undefined;
    if (u.aboard && host?.ship.landed) acts.push({ act: 'rdeploy', label: 'drive off', tip: 'Drive her off beside her ship, and take the wheel' });
    if (u.st && u.id !== driving && u.st.body === ship.parent.def.id && u.st.hull > 0) acts.push({ act: 'rdrive', label: 'drive', tip: 'Take her wheel (the camera goes behind her)' });
    if (u.id === driving) acts.push({ act: 'rleave', label: 'leave', tip: 'Leave her parked; the flown ship has the helm again' });
    if (u.st && pool.nearestHost(u, fleet.ships.filter((fs) => fs.ship.landed))) acts.push({ act: 'rstow', label: 'stow', tip: 'Drive her aboard the ship beside her' });
    if (u.st) acts.push({ act: 'rview', label: 'view', tip: 'Put the camera on her' });
    if (u.aboard === fleet.current.id && yard) acts.push({ act: 'rsell', label: `sell ${fmtCr(Motorpool.resale(u))}`, tip: 'Sell her to the yard' });
    const s = u.st;
    return {
      i, name: u.name, cls: ROVER_CLASSES[u.cls].name, where: pool.where(u, shipName, bodyName),
      power: s ? energyShare(s) : 1, hull: s?.hull ?? 1, driven: u.id === driving, acts,
    };
  });
}
function roverShop(): RoverShop | null {
  const where = roverYard();
  if (!where) return null;
  return {
    where,
    items: Object.values(ROVER_CLASSES).map((c) => {
      const r = c.price > econ.account.credits ? `A ${c.name.toLowerCase()} costs ${fmtCr(c.price)}; you have ${fmtCr(econ.account.credits)}` : pool.carryRefusal(fleet.current, c.id, cargoOf(fleet.current));
      return { cls: c.id, name: c.name, price: c.price, blurb: c.blurb, ok: !r, reason: r ?? undefined };
    }),
  };
}
function roverAct(act: string, i: number, cls: string): string {
  if (act === 'rbuy') return buyRover(cls || 'rover');
  if (act === 'rsell') return sellRover(i);
  if (act === 'rdeploy') return deployRover(i);
  if (act === 'rstow') return stowRover(i);
  if (act === 'rleave') return leaveRover();
  const u = pool.rovers[i];
  if (!u) return 'No such rover';
  if (act === 'rdrive') { const m = takeWheel(u); return say(m, 8000), m; }
  if (act === 'rview') {
    syncRovers();
    const rv = roverViews.get(u.id);
    if (!rv) return 'She is aboard';
    setFocus(rv.view.target);
    state.dist = 40;
    return `Camera on ${u.name}`;
  }
  return '';
}

/** The HUD's lines for the rover driven (or looked at). */
function roverHud(lines: string[]): void {
  const u = drivenUnit() ?? roverFocused();
  const s = u?.st, b = u ? roverBody(u) : null;
  if (!u || !s || !b) return;
  const c = ROVER_CLASSES[s.cls];
  const v = speedOf(s);
  lines.push(`<b>${driving === u.id ? 'DRIVING' : 'ROVER'}</b>  ${u.name.replace(/[<&]/g, '')}   ${(v * 3.6).toFixed(1)} km/h   heading ${((s.heading * 180 / Math.PI + 360) % 360).toFixed(0)}°${s.sliding ? '   <b>SLIDING</b>' : ''}${!s.onGround ? '   <b>OFF THE GROUND</b>' : ''}`);
  const slope = Math.atan(Math.hypot(Math.tan(s.pitch), Math.tan(s.roll))) * 180 / Math.PI;
  const env = roverEnvs.get(b.def.id)?.env;
  const mat = env?.material?.(s.lat, s.lon) ?? 'regolith', g = b.def.mu / (s.r * s.r);
  lines.push(`        slope ${slope.toFixed(0)}° (holds to ${(Math.atan(GRIP[mat]?.mu ?? 0) * 180 / Math.PI).toFixed(0)}°)   ${mat}   ${(g / 9.81).toFixed(2)} g   stop from here ${brakingDistance(v, g, GRIP[mat]?.mu ?? 0.1).toFixed(0)} m`);
  const P = energyShare(s), kWh = s.energy / 3.6e6;
  lines.push(`        power ${(P * 100).toFixed(0)}% (${kWh.toFixed(0)} of ${c.energyKWh} kWh)   condition ${(s.hull * 100).toFixed(0)}%   driven ${fmtDist(s.odometer)}${s.tipped ? '   <b>ON HER SIDE</b>' : ''}${s.hull <= 0 ? '   <b>WRECKED</b>' : ''}`);
  // Prospecting: the ore grade under her (sim/mining.ts), where the world has a rock type.
  const rock = rockOf(b.def);
  const grade = rock ? gradeAt(b.def.id, s.lat, s.lon, b.def.radius) : null;
  const L = ship.landed && ship.landed.body === s.body ? ship.landed : null;
  const back = L ? rangeBearing(s.lat, s.lon, L.lat, L.lon, s.r) : null;
  lines.push(`        ${back ? `${fleet.current.name.replace(/[<&]/g, '')} ${fmtDist(back.range)} at ${back.bearing.toFixed(0)}°   ` : ''}${grade !== null ? `ore grade here ${(grade * 100).toFixed(0)}%   ` : ''}${s.auto ? `<b>AUTO</b> to ${s.auto.name.replace(/[<&]/g, '')} (g: stop)` : driving === u.id ? '0: leave her (or drive aboard within 25 m)   g: back to the ship' : ''}`);
}

/** window.space.rover: for the console and test scripts. */
const roverApi = {
  figures: (bodyId = 'moon') => {
    const b = findBody(bodyId);
    if (!b) return null;
    const c = ROVER_CLASSES.rover, g = b.def.mu / b.def.radius ** 2, grip = GRIP.regolith!;
    return {
      massKg: roverMass(c), g, brake8: brakingDistance(8, g, grip.mu), tripSpeed: tripSpeed(c, g), climbDeg: climbLimit(c, g, grip) * 180 / Math.PI,
      tipDeg: tipSlope(c) * 180 / Math.PI, crest20: crestSpeed(20, g), rangeKm: levelRange(c, c.cruise, g, grip.crr) / 1000,
    };
  },
  list: () => roverRows(),
  /** Buy one into the flown ship's hold (at a yard, or a base's). */
  buy: (cls = 'rover') => buyRover(cls),
  /** Testing: one into the flown ship's hold for nothing. */
  give: (cls: RoverClassId = 'rover') => {
    const no = pool.carryRefusal(fleet.current, cls, cargoOf(fleet.current));
    if (no) return no;
    const u = pool.add(cls, fleet.current.id);
    fleet.reload(fleet.current);
    return `${u.name} in ${fleet.current.name}'s hold`;
  },
  /** Drive rover i (default: the first in the flown ship's hold) off the landed ship, and take her wheel. */
  deploy: (i?: number) => deployRover(i ?? pool.rovers.findIndex((u) => u.aboard === fleet.current.id)),
  /** Take the wheel (rover i; default the nearest out here) and hold these controls until changed: throttle -1..1, steer -1..1 (right +), brake 0..1. */
  drive: (throttle = 0, steer = 0, brake = 0, i?: number) => {
    const u = i === undefined ? drivenUnit() ?? pool.out(ship.parent.def.id)[0] : pool.rovers[i];
    if (!u?.st) return 'No rover out';
    if (driving !== u.id) takeWheel(u);
    roverScript = throttle === 0 && steer === 0 && brake === 0 ? null : { throttle, steer, brake, crewed: true };
    return `${u.name}: throttle ${throttle}, steer ${steer}, brake ${brake}`;
  },
  /** The driven rover's state (or rover i's). */
  state: (i?: number) => {
    const u = i === undefined ? drivenUnit() ?? pool.rovers[0] : pool.rovers[i];
    if (!u) return null;
    const s = u.st;
    return { id: u.id, name: u.name, aboard: u.aboard, driven: u.id === driving, ...(s ? { ...s, speed: speedOf(s), power: energyShare(s), auto: s.auto ? { ...s.auto } : null } : {}) };
  },
  /** Drive to (lat, lon), or back to the ship ('home'). */
  goto: (lat: number | 'home', lon?: number) => roverGoto(lat === 'home' ? 'home' : { lat, lon: lon ?? 0 }),
  stow: (i?: number) => stowRover(i ?? pool.rovers.findIndex((u) => u.id === driving)),
  leave: () => leaveRover(),
  sell: (i: number) => sellRover(i),
  /** Testing: put her back on her wheels. */
  right: (i?: number) => {
    const u = i === undefined ? drivenUnit() : pool.rovers[i];
    if (!u?.st) return 'No rover out';
    u.st.tipped = false;
    return `${u.name} righted`;
  },
  chase: (on = true) => void (roverCam.chase = on),
  moving: () => roverMoving(),
};

// ---------- oceans under the ice (docs/oceans.md O0-O2: sim/ocean.ts, sim/well.ts, sim/hydro.ts) ----------
// Wells under the well heads (bases of kind 'well'), their under-ice stations as markets, the bells, and
// one smack in the water at a time for testing (stepped on a fixed grid of home time; warp held to x100).
// Their views here carry only a label and a place (no model): the models are drawn in the underwater scene (render/underwater.ts).
/** Wells under the well heads among these bases; returns their under-ice stations' markets. */
function registerWells(bases: readonly GeneratedSite[], defs: readonly BodyDef[], star?: { index: number; pc: number | null }): StationSite[] {
  const out: StationSite[] = [];
  for (const b of bases) {
    if (b.kind !== 'well' || wells.has(b.id)) continue;
    const def = defs.find((d) => d.id === b.body), rec = def ? oceanOf(def, defs) : null;
    if (!def || !rec) continue;
    const w = wellOf(b, def, rec, defs);
    wells.set(b.id, w);
    out.push(underMarket(w, defs, star));
  }
  return out;
}
/** A smack in the water (or berthed, `held`: not stepped); `play`: one of the player's (sim/undersea.ts), not a console test one. */
interface OceanSmack { well: Well; env: WaterEnv; s: SmackState; c: SmackControls; held?: boolean; play?: boolean; name?: string; lamps?: number; spin?: number }
const oceanRun: { smack: OceanSmack | null; views: { smack: View | null; bell: View | null }; bellOf: string | null; bellPlay: boolean } = {
  smack: null, views: { smack: null, bell: null }, bellOf: null, bellPlay: false,
};
/** The player under the ice (docs/oceans.md O4, sim/undersea.ts): her place, her smacks, the bells. */
const under = new Undersea((id) => wells.get(id), (w) => waterOf(w));
const bellFor = (w: Well): Bell => under.bellFor(w);
void newBell;
/** A well by id or name; default the one nearest the flown ship's world (or the first). */
function wellBy(id?: string): Well | null {
  if (id) return wells.get(id) ?? [...wells.values()].find((w) => w.name === id || w.station.id === id || w.body === id) ?? null;
  return [...wells.values()].find((w) => w.body === ship.parent.def.id) ?? oceanRun.smack?.well ?? [...wells.values()][0] ?? null;
}
function oceanView(name: string, size: [number, number, number]): View {
  const target: Target = { name, kind: 'ship', radius: Math.max(...size), pos: vec3(), body: null };
  // No model in the space scene (the old grey placeholder box is gone): the underwater scene draws the real ones.
  const object = new THREE.Object3D();
  object.name = `ocean-marker:${name}`;
  scene.add(object);
  const label = makeLabel(name, 'ship');
  label.addEventListener('click', () => setFocus(target));
  const v: View = { target, object, orbit: null, label, spin: null, screen: { x: 0, y: 0, visible: false } };
  views.push(v);
  targets.push(target);
  return v;
}
function dropOceanView(k: 'smack' | 'bell'): void {
  const v = oceanRun.views[k];
  if (!v) return;
  if (state.focus === v.target) setFocus(shipTarget);
  views.splice(views.indexOf(v), 1);
  targets.splice(targets.indexOf(v.target), 1);
  scene.remove(v.object);
  v.label.remove();
  oceanRun.views[k] = null;
}
const oceanQ = new THREE.Quaternion(), oceanQ2 = new THREE.Quaternion();
/** Place a view at (east, north, up) m in a well's water frame (origin: the shaft's axis at the ice's underside), turned by q (her axes to east-north-up). */
function placeInWell(v: View, w: Well, x: number, y: number, z: number, q: [number, number, number, number] | null): void {
  const b = findBody(w.body);
  if (!b) return;
  const fr = pointFrame(b, w.lat, w.lon, w.groundRadius - w.shell, state.t);
  const tg = v.target;
  tg.home = b;
  tg.pos.x = b.pos.x + fr.origin.x + fr.east.x * x + fr.north.x * y + fr.up.x * z;
  tg.pos.y = b.pos.y + fr.origin.y + fr.east.y * x + fr.north.y * y + fr.up.y * z;
  tg.pos.z = b.pos.z + fr.origin.z + fr.east.z * x + fr.north.z * y + fr.up.z * z;
  oceanQ.set(fr.q[0], fr.q[1], fr.q[2], fr.q[3]);
  if (q) oceanQ.multiply(oceanQ2.set(q[0], q[1], q[2], q[3]));
  v.object.quaternion.copy(oceanQ);
}
/** Each frame: the smack stepped to now (whole steps), the bell moved, the placeholders placed. */
function oceanTick(): void {
  underBefore(); // the player's smack and bell (sim/undersea.ts): the helm's keys, which smack and bell are drawn
  const m = oceanRun.smack;
  if (m) {
    // Home time ran backwards (a load) or far ahead (a long warp elsewhere): carry her on from now.
    if (m.s.t > state.t + 1 || state.t - m.s.t > 600) m.s.t = Math.floor(state.t * 32) / 32;
    const t0 = m.s.t;
    const hm = under.helm();
    if (!m.held && m.play && hm && hm.s === m.s) {
      // At the helm: her autopilot (if engaged) sets her controls before every grid step (sim/phorcyspilot.ts).
      const was = !!hm.pilot;
      for (const n of under.advance(hm, state.t, 40000)) say(n, 7000);
      if (was && !hm.pilot) state.warp = 0; // the trip done (docking, or handed back): back to real time
    } else if (!m.held) advanceSmack(m.env, m.s, m.c, state.t, 40000);
    m.spin = ((m.spin ?? 0) + propRate(m.c.throttle * (m.held ? 0 : 1)) * Math.min(0.25, Math.max(0, m.s.t - t0))) % (2 * Math.PI);
    if (!oceanRun.views.smack) oceanRun.views.smack = oceanView(m.name ?? 'Phorcys', [SMACK.length, SMACK.beam, SMACK.beam]);
    if (m.name && !m.s.lost) oceanRun.views.smack.target.name = m.name;
    const pose = smackPoseAt(m.s, state.t);
    placeInWell(oceanRun.views.smack, m.well, pose.p.x, pose.p.y, pose.p.z, pose.q);
    if (m.s.lost && !oceanRun.views.smack.target.name.includes('lost')) say(`The phorcys is lost: ${m.s.lost}`, 8000);
    if (m.s.lost) oceanRun.views.smack.target.name = 'Phorcys (lost)';
  } else dropOceanView('smack');
  const bw = oceanRun.bellOf ? wells.get(oceanRun.bellOf) : null;
  if (bw) {
    if (!oceanRun.views.bell) oceanRun.views.bell = oceanView('Bell', [5, 5, 8]);
    const z = bellNow(bw, bellFor(bw), state.t).z;
    placeInWell(oceanRun.views.bell, bw, 0, 0, bw.shell - z, null);
  } else dropOceanView('bell');
  underAfter(); // bells arrived, hauls done, a smack lost; the camera on what the player is in
}
/** Every body's def in the systems made so far (the rule finds parents and stars by id). */
const allDefs = (): BodyDef[] => sys.bodies.map((b) => b.def);

// ---------- under the ice, drawn (docs/oceans.md O3: render/underwater.ts) ----------
// When the eye is in a well's water (or its shaft or hall), the underwater scene is drawn in place of the main one.
let underwater: Underwater | null = null;
/** The underwater scene, made the first time it is wanted (phones at the low quality). */
const underwaterScene = (): Underwater => (underwater ??= (mem.register({ ...WEAR_MEM }), createUnderwater(SMALL_DEVICE)));
/** A framed view (space.ocean.view): eye and look in a well's frame; riding with the bell if `bell`. */
let oceanEye: { well: Well; name: string; eye: Vec3; look: Vec3; bell: boolean } | null = null;
const waterEnvs = new Map<string, WaterEnv>();
function waterOf(w: Well): WaterEnv {
  let e = waterEnvs.get(w.id);
  if (!e) waterEnvs.set(w.id, (e = wellWater(w, findBody(w.body)!.def)));
  return e;
}
/** A well's frame now (x east, y north, z up from the shaft's axis at the ice's underside), or null if its world is not here. */
function wellFrameNow(w: Well) {
  const b = findBody(w.body);
  if (!b) return null;
  return { b, fr: pointFrame(b, w.lat, w.lon, w.groundRadius - w.shell, state.t) };
}
/** A point (system frame) in a well's frame. */
function toWellFrame(w: Well, x: number, y: number, z: number): Vec3 | null {
  const f = wellFrameNow(w);
  if (!f) return null;
  const dx = x - f.b.pos.x - f.fr.origin.x, dy = y - f.b.pos.y - f.fr.origin.y, dz = z - f.b.pos.z - f.fr.origin.z;
  return vec3(dot3(vec3(dx, dy, dz), f.fr.east), dot3(vec3(dx, dy, dz), f.fr.north), dot3(vec3(dx, dy, dz), f.fr.up));
}
/** A point of a well's frame in the system frame. */
function fromWellFrame(w: Well, p: Vec3): Vec3 | null {
  const f = wellFrameNow(w);
  if (!f) return null;
  const { b, fr } = f;
  return vec3(
    b.pos.x + fr.origin.x + fr.east.x * p.x + fr.north.x * p.y + fr.up.x * p.z,
    b.pos.y + fr.origin.y + fr.east.y * p.x + fr.north.y * p.y + fr.up.y * p.z,
    b.pos.z + fr.origin.z + fr.east.z * p.x + fr.north.z * p.y + fr.up.z * p.z,
  );
}
/** Room round a point of a well's frame: the sim's free water (ceiling, floor, shaft, basin, hall, the station's spheres) or the dry shaft over the hall. */
function roomAt(w: Well, p: Vec3): number {
  const e = waterOf(w);
  const dry = Math.min(w.bore / 2 - Math.hypot(p.x, p.y), w.shell - p.z, p.z - (e.topZ + 20));
  return Math.max(e.free(p.x, p.y, p.z), dry);
}
/** The well whose water (or shaft or hall) a point of the system frame is in, with the point in its frame; null if none.
 *  Anywhere in the ocean under the ice counts, at any distance from the well (sim/underice.ts); so does any eye
 *  following the phorcys or the bell while that is under the ice. */
function wellAround(x: number, y: number, z: number): { well: Well; p: Vec3 } | null {
  const cands = [oceanEye?.well, oceanRun.smack?.well, oceanRun.bellOf ? wells.get(oceanRun.bellOf) : undefined].filter((w): w is Well => !!w);
  const below = (w: Well, px: number, py: number, pz: number): Vec3 | null => {
    const b = findBody(w.body), p = toWellFrame(w, px, py, pz);
    return b && p && underIce(w, waterOf(w), p, Math.hypot(px - b.pos.x, py - b.pos.y, pz - b.pos.z)) ? p : null;
  };
  for (const w of cands) {
    const p = below(w, x, y, z);
    if (p) return { well: w, p };
  }
  const f = state.focus;
  const fw = f === oceanRun.views.smack?.target ? oceanRun.smack?.well : f === oceanRun.views.bell?.target && oceanRun.bellOf ? wells.get(oceanRun.bellOf) : null;
  const p = fw && below(fw, f.pos.x, f.pos.y, f.pos.z) ? toWellFrame(fw, x, y, z) : null;
  return fw && p ? { well: fw, p } : null;
}
/** Keep an eye following something in the water out of the ice: pulled in towards the focus to the last point with room. */
function eyeInWater(w: Well, focus: Vec3, eye: Vec3): Vec3 {
  if (roomAt(w, eye) > 0.8) return eye;
  let best = focus;
  for (let i = 1; i <= 48; i++) {
    const k = i / 48, p = vec3(focus.x + (eye.x - focus.x) * k, focus.y + (eye.y - focus.y) * k, focus.z + (eye.z - focus.z) * k);
    if (roomAt(w, p) > 0.8) best = p; else break;
  }
  return best;
}
/** The lamps' layout figures for a well (render/watermath.ts). */
function lampSiteOf(w: Well): LampSite {
  const e = waterOf(w);
  return {
    spheres: w.station.spheres.map((p) => ({ east: p.east, north: p.north, z: w.shell - p.depth, r: p.r + w.station.wall })),
    collars: w.station.collars.map((c) => ({ east: c.east, north: c.north, z: w.shell - c.depth })),
    bore: w.bore, topZ: e.topZ, roof: e.topZ + 20,
  };
}
const uwOrigin = new THREE.Vector3(), uwQ = new THREE.Quaternion(), uwFwd = new THREE.Vector3(), uwUp = new THREE.Vector3();
/** Before drawing the underwater scene: its frame, the eye, the smack and bell, her way through the water. */
function updateUnderwater(at: { well: Well; p: Vec3 }, cx: number, cy: number, cz: number): Underwater {
  const uw = underwaterScene();
  const w = at.well, f = wellFrameNow(w)!;
  uw.setWell(w, waterOf(w));
  uwOrigin.set(f.b.pos.x + f.fr.origin.x - cx, f.b.pos.y + f.fr.origin.y - cy, f.b.pos.z + f.fr.origin.z - cz);
  uwQ.set(f.fr.q[0], f.fr.q[1], f.fr.q[2], f.fr.q[3]);
  const m = oceanRun.smack && oceanRun.smack.well === w && !oceanRun.smack.s.lost ? oceanRun.smack : null;
  const pose = m ? smackPoseAt(m.s, state.t) : null;
  const bw = oceanRun.bellOf === w.id ? w : null;
  camera.getWorldDirection(uwFwd);
  uwUp.setFromMatrixColumn(camera.matrixWorld, 1);
  const following = m && state.focus === oceanRun.views.smack?.target && !oceanEye;
  const vel = following && m ? qrotate(m.s.q, m.s.v, vec3()) : vec3();
  const subject = oceanEye ? Math.hypot(oceanEye.look.x - oceanEye.eye.x, oceanEye.look.y - oceanEye.eye.y, oceanEye.look.z - oceanEye.eye.z) : state.dist;
  uw.update({
    origin: uwOrigin, q: uwQ, eye: at.p, forward: uwFwd, up: uwUp,
    smack: pose && m ? { p: pose.p, q: pose.q, pose: drawPose(m.c, m.spin ?? 0), lamps: m.lamps ?? 1 } : null,
    bell: bw ? bw.shell - bellNow(bw, bellFor(bw), state.t).z : null,
    t: state.t, vel, subject: Math.min(60, subject), pixel: (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, innerHeight),
  });
  return uw;
}
/** Frame a view (space.ocean.view): put the smack (and the bell) where it wants them and the eye on it. */
function oceanViewSet(name: OceanViewName | null, wellId?: string): unknown {
  if (name === null) {
    oceanEye = null;
    return 'Camera back';
  }
  if (!OCEAN_VIEWS.includes(name)) return `Views: ${OCEAN_VIEWS.join(', ')}`;
  let w = wellBy(wellId);
  if (!w) return 'No well';
  if (name === 'floor') {
    // The floor within her working rating: this well's, or another's.
    const reach = (x: Well) => waterPressureAt(waterOf(x), waterOf(x).floorAt(0, -66) + 12) / BAR < SMACK.workingBar;
    if (!reach(w)) {
      const other = [...wells.values()].find(reach);
      if (!other) return `The floor under ${w.name} is past her rating (${fix(waterPressureAt(waterOf(w), waterOf(w).floorAt(0, -66)) / BAR, 0)} bar) and no well has one within it`;
      w = other;
    }
  }
  const env = waterOf(w);
  const shot = oceanShot(name, { ...lampSiteOf(w), topZ: env.topZ, floorAt: env.floorAt });
  if (shot.smack) {
    const s = newSmack(env, vec3(shot.smack.p.x, shot.smack.p.y, shot.smack.p.z), state.t, shot.smack.heading);
    s.q = smackAttitude(shot.smack.heading, shot.smack.pitch ?? 0);
    oceanRun.smack = { well: w, env, s, c: noSmackControls() };
  }
  if (shot.bell !== undefined) {
    oceanRun.bellOf = w.id;
    const b = bellFor(w);
    b.z = w.shell - shot.bell;
    b.ride = null;
    bellGo(w, b, 'under', state.t);
  }
  oceanEye = { well: w, name, eye: shot.eye, look: shot.look, bell: shot.bell !== undefined };
  oceanTick();
  return { view: name, well: w.name, note: shot.note };
}
const fix = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
/** window.space.ocean: for the console and test scripts (docs/oceans.md 8). */
const oceanApi = {
  /** Bodies with an ocean in the systems made so far: shell, depth, pressures, whether a well can go there. */
  records: () => sys.bodies.map((b) => b.def).map((d) => ({ d, rec: oceanOf(d, allDefs()) })).filter((x) => x.rec).map(({ d, rec }) => {
    const p = oceanPressures(d, rec!);
    return { id: d.id, name: d.name, shellKm: fix(rec!.shell / 1e3), depthKm: fix(rec!.depth / 1e3), floor: rec!.floor, ceilingBar: fix(p.ceiling / BAR), floorBar: fix(p.floor / BAR, 0), confidence: rec!.confidence, rule: !!rec!.rule, well: wellRefusal(d, rec) ?? 'yes' };
  }),
  /** One body's record, its pressures (at a place: lat, lon), and what the generic rule makes of it. */
  info: (body = ship.parent.def.id, lat = 0, lon = 0) => {
    const b = findBody(body);
    if (!b) return null;
    const defs = allDefs(), rec = oceanOf(b.def, defs);
    const rule = oceanRule({ ...b.def, ocean: undefined }, defs);
    return { record: rec, pressures: rec ? oceanPressures(b.def, rec, lat, lon) : null, rule: { shellKm: rule.shell / 1e3, depthKm: rule.depth / 1e3, floor: rule.floor, Ts: rule.Ts }, well: wellRefusal(b.def, rec) };
  },
  /** The wells known (Sol's, and those of systems visited). */
  wells: () => [...wells.values()].map((w) => ({ id: w.id, name: w.name, station: w.station.name, body: w.body, lat: fix(w.lat, 3), lon: fix(w.lon, 3), shellKm: fix(w.shell / 1e3, 2), hallDown: fix(w.waterline, 0), footBar: fix(w.footPa / BAR), heatMW: fix(w.heatW / 1e6), station_mode: w.station.mode })),
  /** A well's figures and its bell now. */
  well: (id?: string) => {
    const w = wellBy(id);
    if (!w) return null;
    const { record, station, ...rest } = w;
    return { ...rest, station: { ...station }, bell: bellNow(w, bellFor(w), state.t) };
  },
  /** Ride the bell: to 'head', 'hall' (the moon pool's quay), 'under' (the station) or a depth, m; shows its placeholder. Returns the ride's minutes. */
  bell: (to: 'head' | 'hall' | 'under' | number = 'under', id?: string) => {
    const w = wellBy(id);
    if (!w) return 'No well';
    oceanRun.bellOf = w.id;
    const r = bellGo(w, bellFor(w), to, state.t);
    return `${w.name}: bell to ${typeof to === 'number' ? `${to} m` : to}, ${fix(r.T / 60)} min`;
  },
  /** Stop the bell by hand where it is. */
  stopBell: (id?: string) => {
    const w = wellBy(id);
    if (!w) return 'No well';
    bellStop(w, bellFor(w), state.t);
    return bellNow(w, bellFor(w), state.t);
  },
  /** Put a smack in the water `depth` m under the ice at the well's foot (east, north m from the shaft; heading deg), trimmed neutral; the camera on her. */
  dive: (depth = 50, o: { well?: string; east?: number; north?: number; heading?: number; look?: boolean } = {}) => {
    const w = wellBy(o.well);
    if (!w) return 'No well';
    const def = findBody(w.body)!.def;
    const env = wellWater(w, def);
    const s = newSmack(env, vec3(o.east ?? 0, o.north ?? -60, -depth), state.t, o.heading ?? 0);
    oceanRun.smack = { well: w, env, s, c: noSmackControls() };
    oceanTick();
    oceanEye = null;
    if (o.look !== false && oceanRun.views.smack) { setFocus(oceanRun.views.smack.target); state.dist = 45; }
    return smackReadout(env, s);
  },
  /** Hold these controls until changed: throttle, planes (+ up), rudder (+ starboard), heave, sway, pump (-1..1). */
  drive: (c: Partial<SmackControls> = {}) => {
    const m = oceanRun.smack;
    if (!m) return 'No phorcys in the water';
    Object.assign(m.c, c);
    return { ...m.c };
  },
  /** Pump the tanks to neutral trim here (and keep at it). */
  trim: () => {
    const m = oceanRun.smack;
    if (!m) return 'No phorcys in the water';
    m.c.trimTo = neutralBallast(m.env, m.s);
    return `trimming to ${fix(m.c.trimTo, 0)} kg (now ${fix(m.s.ballast, 0)})`;
  },
  /** Let go of the drop weights. */
  blow: () => (oceanRun.smack ? (blowSmack(oceanRun.smack.s), 'drop weights gone') : 'No phorcys in the water'),
  /** Turn her: heading, pitch, roll (deg), at rest. */
  pose: (heading = 0, pitch = 0, roll = 0) => {
    const m = oceanRun.smack;
    if (!m) return 'No phorcys in the water';
    m.s.q = smackAttitude(heading, pitch, roll);
    m.s.v = vec3(); m.s.w = vec3();
    return smackReadout(m.env, m.s);
  },
  /** Her instruments, position (m in the well's water frame), controls, and the bell. */
  state: () => {
    const m = oceanRun.smack;
    const bw = oceanRun.bellOf ? wells.get(oceanRun.bellOf) : null;
    return {
      smack: m ? { well: m.well.name, ...smackReadout(m.env, m.s), at: { east: fix(m.s.p.x, 2), north: fix(m.s.p.y, 2), up: fix(m.s.p.z, 2) }, t: m.s.t, controls: { ...m.c }, lastHit: m.s.lastHit, parts: { ...m.s.parts } } : null,
      bell: bw ? { well: bw.name, ...bellNow(bw, bellFor(bw), state.t) } : null,
      warpCap: WATER_WARP_MAX,
    };
  },
  /** The camera on the smack (or the bell). */
  look: (what: 'smack' | 'bell' = 'smack') => {
    const v = oceanRun.views[what];
    if (!v) return `No ${what} out`;
    setFocus(v.target);
    oceanEye = null;
    state.dist = what === 'smack' ? 45 : 22;
    return v.target.name;
  },
  /** Take the smack out of the water (and the bell's placeholder away). */
  clear: () => {
    oceanRun.smack = null;
    oceanRun.bellOf = null;
    oceanEye = null;
    oceanTick();
    return 'cleared';
  },
  /**
   * Framed views under the ice (docs/oceans.md 12; render/watermath.ts oceanShot): 'station', 'under' (the concept's
   * framing), 'ceiling', 'lamps', 'well' (riding under the bell), 'mouth' (the well foot from below), 'floor' (a well
   * whose floor is within her rating), 'hall'; null puts the camera back. Puts the smack (and the bell) where the view wants.
   */
  view: (name: OceanViewName | null = 'station', well?: string) => oceanViewSet(name, well),
  /** Lamps on or off by group: 'smack', 'station', 'foot', 'shaft', 'bell', 'hall', 'eye' (the camera's own), or 'all'. No argument: the groups. */
  lamps: (group?: string, on = true) => {
    const uw = underwaterScene();
    if (group === 'all') for (const k of Object.keys(uw.on) as (keyof typeof uw.on)[]) uw.on[k] = on;
    else if (group && group in uw.on) uw.on[group as keyof typeof uw.on] = on;
    return { ...uw.on };
  },
  /**
   * The water's look (render/watermath.ts): exposure (times the camera's own), snow and beams (gains), b (scattering /m;
   * null: from the record's clarity), g and iso (phase function), fill, wb (the camera's white balance and exposure from
   * its subject's distance on). No argument: the settings, the optics, and the camera's gain and exposure now.
   */
  optics: (patch: Partial<Underwater['settings']> = {}) => {
    const uw = underwaterScene();
    Object.assign(uw.settings, patch);
    return { settings: { ...uw.settings }, optics: uw.optics, gain: uw.stats.gain, exposure: uw.stats.exposure };
  },
  /**
   * What the underwater scene draws, to measure each part's cost against space.fx.timings: beams, snow, ceiling,
   * icicles, floor, shaft, station, hall (true or false). No argument: the switches.
   */
  parts: (patch: Partial<Underwater['parts']> = {}) => {
    const uw = underwaterScene();
    Object.assign(uw.parts, patch);
    return { ...uw.parts };
  },
  /** 'high' (desktop) or 'low' (phones: fewer lamps a surface, fewer beams and samples, less snow, coarser ice, smaller textures). */
  quality: (level?: 'high' | 'low') => {
    const uw = underwaterScene();
    if (level) uw.quality(level);
    return uw.stats.quality;
  },
  /** The underwater scene's figures: lamps in play and chosen, the ceiling's triangles, icicles, snow, rebuild ms, quality. */
  scene: () => (underwater ? { ...underwater.stats, drawn: !!wellAround(camPos.x, camPos.y, camPos.z) } : 'not made yet'),
  /** The smack's figures from her parts. */
  figures: () => ({ ...smackFigures(), rating: { working: SMACK.workingBar, collapse: SMACK.collapseBar } }),
};

// ---------- the smack in play (docs/oceans.md O4: sim/undersea.ts, ui/undersea.ts) ----------
// The player can leave her ship at a well head, ride the bell down, buy or hire a smack at the under-ice station,
// fly her by keys and dock her at a collar or in the moon pool. While she is below, the ship's own keys are held off.
/** The well whose head the flown ship stands at (aboard, landed, not wrecked), or null. */
function wellAtHead(): Well | null {
  if (!ship.landed || ship.crashed || cross.ship) return null;
  const lp = landedBase();
  return lp ? wells.get(lp.site.id) ?? null : null;
}
/** The helm's keys into her controls; which smack and bell are drawn (before the step). */
function underBefore(): void {
  const h = under.helm();
  if (h && !h.pilot) helmControls(h, held); // (on autopilot she flies herself: sim/phorcyspilot.ts)
  const w = under.well();
  const shown = w ? under.shown(w.id) : null;
  if (shown) {
    const sw = wells.get(shown.well)!;
    if (oceanRun.smack?.s !== shown.s) oceanRun.smack = { well: sw, env: waterOf(sw), s: shown.s, c: shown.c, play: true, spin: 0 };
    Object.assign(oceanRun.smack!, { c: shown.c, held: !!(shown.berth || shown.haul), name: shown.name, lamps: LAMP_GAIN[shown.lamps], play: true });
  } else if (oceanRun.smack?.play) oceanRun.smack = null;
  if (w) {
    oceanRun.bellOf = w.id;
    oceanRun.bellPlay = true;
  } else if (oceanRun.bellPlay) {
    oceanRun.bellOf = null;
    oceanRun.bellPlay = false;
  }
}
let underLast: string | null = null;
/** The camera's look, applied once the frame's axes are settled (pitch in the well's axes; chase: behind her). */
let underLook: { pitch: number; chase: boolean } | null = null;
const underCam = { chase: true };
/** After the step: news; a lost hired smack's charge; the camera on what the player is in when her place changes. */
function underAfter(): void {
  for (const n of under.tick(state.t)) say(n, 8000);
  if (under.owed) {
    econ.account.credits = Math.max(0, econ.account.credits - under.owed);
    under.owed = 0;
  }
  const p = under.place;
  const key = p.at === 'ship' ? 'ship' : p.at === 'helm' ? `helm:${p.smack}` : p.at === 'bell' ? `bell:${p.well}:${p.to}:${p.calling}` : `stop:${p.well}:${p.stop}`;
  if (key === underLast) return;
  const first = underLast === null;
  underLast = key;
  if (first && p.at === 'ship') return;
  oceanEye = null;
  held.clear();
  const w = under.well();
  if (p.at === 'ship' || !w) {
    if (!first) setFocus(shipTarget);
    return;
  }
  if (p.at === 'helm' && oceanRun.views.smack) {
    setFocus(oceanRun.views.smack.target);
    state.dist = 45;
    underCam.chase = true;
    underLook = { pitch: 0.25, chase: true };
  } else if (p.at === 'bell' && oceanRun.views.bell) {
    setFocus(oceanRun.views.bell.target);
    state.dist = 22;
    const z = bellNow(w, bellFor(w), state.t).z, to = w.stops[p.calling ?? p.to];
    underLook = { pitch: to >= z ? 1.35 : -1.35, chase: false }; // above it going down, below it going up: the shaft rushing past
  } else if (p.at === 'stop') {
    const k = under.shown(w.id);
    const v = k && k.berth && oceanRun.views.smack ? oceanRun.views.smack : oceanRun.views.bell;
    if (v) {
      setFocus(v.target);
      state.dist = v === oceanRun.views.smack ? 50 : 30;
      underLook = { pitch: v === oceanRun.views.smack ? -0.35 : 0.3, chase: false };
    }
  }
}
/** A gig under way with the camera on her: the eye eases round behind her and a little above (sim/viewground.ts chaseYaw). */
function gigChase(dt: number, rate = 1): void {
  if (!gig.chase() || state.focus !== shipTarget || !viewAxes) return;
  const r = gig.readout();
  if (!r) return;
  const want = chaseYaw(r.heading);
  let d = want - state.yaw;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  const k = Math.min(1, dt * 1.5 * Math.max(1, Math.sqrt(rate)));
  state.yaw += d * k;
  state.pitch += (0.2 - state.pitch) * k * 0.5;
}
/** The well's axes when the camera is on the smack or the bell (yaw and pitch in its east-north-up). */
function wellAxesFocused(): Axes3 | null {
  const f = state.focus;
  const w = f === oceanRun.views.smack?.target ? oceanRun.smack?.well : f === oceanRun.views.bell?.target && oceanRun.bellOf ? wells.get(oceanRun.bellOf) : null;
  const fr = w ? wellFrameNow(w)?.fr : null;
  return fr ? { e: fr.east, n: fr.north, u: fr.up } : null;
}
/** At the helm with the camera on her: the eye eases round behind her (as fast in her time at any warp: at x100 it was left facing her side or bow as she turned). */
function smackChase(dt: number, rate = 1): void {
  const h = under.helm();
  if (!h || !underCam.chase || state.focus !== oceanRun.views.smack?.target) return;
  const fw = qrotate(h.s.q, vec3(1, 0, 0), vec3());
  if (Math.hypot(fw.x, fw.y) < 0.2) return; // nose up or down the well: no heading to follow
  const want = chaseYaw((Math.atan2(fw.x, fw.y) * 180) / Math.PI);
  let d = want - state.yaw;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  state.yaw += d * Math.min(1, dt * 2 * Math.max(1, Math.sqrt(rate)));
}
/** The station's market while the player is in it (trade panel; ship services are hidden below). */
function underMarketHere() {
  const p = under.place;
  if (p.at !== 'stop' || p.stop !== 'under') return null;
  const w = wells.get(p.well)!;
  return { id: w.station.id, name: w.station.name, body: `under the ice of ${findBody(w.body)?.def.name ?? w.body}, at the foot of ${w.name}`, system: here().name };
}
/** Bell to a stop, from the head (landed there) or a stop. */
function underBell(to: 'head' | 'hall' | 'under'): string {
  const w = under.well() ?? wellAtHead();
  if (!w) return say('Land at a well head first (Ballast Well on Europa, Barque Well on Enceladus)', 6000), 'No well';
  const no = under.ride(w, to, state.t, wellAtHead() === w);
  if (no) return say(no, 6000), no;
  if (under.place.at === 'bell' && under.place.calling) return say(`Calling the bell: it comes to you first (${Math.round(bellNow(w, bellFor(w), state.t).eta)} s)`, 6000), 'calling';
  const m = `The bell: to ${to === 'head' ? `${w.name}'s head` : to === 'hall' ? 'the moon-pool hall' : w.station.name}, ${Math.ceil(bellNow(w, bellFor(w), state.t).eta / 60)} min (warp up to x${WATER_WARP_MAX})`;
  return say(m, 7000), m;
}
/** A panel button or a key: do it, and say what happened. */
function underAct(act: string, arg?: string): string {
  const t = state.t, purse = econ.account;
  const out = (m: string) => (say(m, 7000), m);
  switch (act) {
    case 'bell': return underBell((arg ?? 'under') as 'head' | 'hall' | 'under');
    case 'stopbell': return out(under.stopBell(t) ?? 'The bell is stopping');
    case 'buy': case 'hire': {
      const r = act === 'buy' ? under.buy(t, purse.credits) : under.hire(t, purse.credits);
      if (typeof r === 'string') return out(r);
      if (act === 'buy') purse.credits -= PHORCYS_CLASS.price;
      return out(`${r.name} ${act === 'buy' ? `bought for ${fmtCr(PHORCYS_CLASS.price)}` : `hired at ${fmtCr(PHORCYS_CLASS.hirePerDay)} a day`}: at ${berthName(under.well()!, r.berth!)}. u (or Launch) to take her out`);
    }
    case 'sell': {
      const k = arg ? under.byId(arg) : undefined;
      const r = under.sell(arg ?? '', t);
      if (typeof r === 'string') return out(r);
      purse.credits = Math.max(0, purse.credits + r);
      return out(r >= 0 ? `Sold ${k?.name} for ${fmtCr(r)}` : `Handed ${k?.name} back: ${fmtCr(-r)} of hire paid`);
    }
    case 'repair': {
      const r = under.repair(arg ?? '', purse.credits);
      if (typeof r === 'string') return out(r);
      purse.credits -= r;
      return out(r > 0 ? `Repaired for ${fmtCr(r)}` : 'She is sound');
    }
    case 'launch': {
      const r = under.launch(arg, t);
      if (typeof r === 'string') return out(r);
      if (tradeUi.open) tradeUi.toggle();
      return out(`${r.name} cast off: = - throttle, W S planes, A D rudder, I K thrusters up and down, Q E ballast, F lamps, G dock. ? for every key`);
    }
    case 'dock': return out(under.dock(t));
    case 'lamps': { const r = under.lamps(); return out(r === 'off' || r === 'dim' || r === 'full' ? `Lamps ${r}` : r); }
    case 'trim': { const r = under.trim(); return out(r === null ? 'Not at a phorcys\'s helm' : `Trimming to neutral: ${(r / 1000).toFixed(1)} t of ballast`); }
    case 'allstop': under.throttle(null); return out('All stop');
    case 'services': return void (tradeUi.open || tradeUi.toggle()), 'services';
    case 'pilot': return out(underPilot(arg ?? 'home'));
  }
  return 'No such action';
}
/** The autopilot from a key or the panel (sim/phorcyspilot.ts): the same choice again turns it off. */
function underPilot(what: string, goal?: PilotGoal): string {
  const h = under.helm();
  if (!h) return 'Not at a phorcys\'s helm';
  const s = h.s, f = qrotate(s.q, vec3(1, 0, 0), vec3());
  const heading = ((Math.atan2(f.x, f.y) * 180) / Math.PI + 360) % 360;
  if (!goal) {
    switch (what) {
      case 'off': return under.manual(h) ? 'Autopilot off: you have her' : 'The autopilot is off';
      case 'home': goal = { kind: 'home', to: 'auto' }; break;
      case 'pool': goal = { kind: 'home', to: 'pool' }; break;
      case 'hold': goal = { kind: 'hold', depth: Math.round(-s.p.z), heading: Math.round(heading), speed: Math.max(0, Math.round(s.v.x * 2) / 2) }; break;
      case 'ceiling': goal = { kind: 'follow', surface: 'ceiling', height: 40, heading: Math.round(heading), speed: 4 }; break;
      case 'floor': goal = { kind: 'follow', surface: 'floor', height: 20, heading: Math.round(heading), speed: 3 }; break;
      case 'up': goal = { kind: 'shaft', dir: 'up' }; break;
      case 'down': goal = { kind: 'shaft', dir: 'down' }; break;
      default: return `Autopilot: home, pool, hold, ceiling, floor, up, down or off`;
    }
    // The same again: off.
    const p = h.pilot?.goal;
    if (p && p.kind === goal.kind && JSON.stringify({ ...p, depth: 0, heading: 0, speed: 0 }) === JSON.stringify({ ...goal, depth: 0, heading: 0, speed: 0 })) {
      under.manual(h);
      return 'Autopilot off: you have her';
    }
  }
  held.clear();
  return under.autopilot(goal, state.t);
}
/** Keys while the player is under the ice (from pressKey): true if taken. At the helm, the smack's own (controlsdata.ts group 'phorcys'). */
function underKey(key: string, rawKey: string, shiftKey: boolean): boolean {
  // Time, saving, panels and the camera's own keys work as ever.
  if ([',', '.', ' ', 'p', '?', '/', 'escape', 'm', 'o', 'l', '[', ']', 'b', '6', '7'].includes(key)) return false;
  if (key === 'f' && shiftKey) return false; // full screen
  const h = under.helm();
  if (h) {
    // Any helm key takes her back from the autopilot.
    const takeOver = () => { if (under.manual(h)) say('Autopilot off: you have her', 4000); };
    if (key === 'shift') return held.add(key), true;
    if (key.length === 1 && 'wasdijklqe'.includes(key)) {
      takeOver();
      held.add(key);
      return true;
    }
    if (key === 'h') return underAct('pilot', shiftKey || rawKey === 'H' ? 'pool' : 'home'), true;
    if (key === 't') return underAct('pilot', 'hold'), true;
    if (key === '=' || key === '+') return takeOver(), under.throttle(key === '+' || shiftKey ? 0.02 : 0.1), true;
    if (key === '-' || key === '_') return takeOver(), under.throttle(key === '_' || shiftKey ? -0.02 : -0.1), true;
    if (key === 'x' && (shiftKey || rawKey === 'X')) {
      takeOver();
      if (!h.s.dropped) { blowSmack(h.s); say('Drop weights gone: she rises (new ones at a yard)', 7000); }
      return true;
    }
    if (key === 'x') return takeOver(), underAct('allstop'), true;
    if (key === 'y') return takeOver(), underAct('trim'), true;
    if (key === 'f') return underAct('lamps'), true;
    if (key === 'g') return underAct('dock'), true;
    if (key === 'c') {
      if (oceanRun.views.smack) setFocus(oceanRun.views.smack.target);
      state.dist = 45;
      underCam.chase = true;
      return true;
    }
    say(`At ${h.name}'s helm: dock her (g) to leave her. ? for her keys`, 4000);
    return true;
  }
  if (key === 'u' && under.place.at === 'stop') return underAct('launch'), true;
  if (key === 'c') {
    const v = oceanRun.views.smack && under.shown(under.well()?.id ?? '')?.berth ? oceanRun.views.smack : oceanRun.views.bell;
    if (v) setFocus(v.target);
    return true;
  }
  say(`Under the ice: the panel's bell takes you up to ${under.well()?.name ?? 'the head'} and your ship`, 4000);
  return true;
}
/** HUD lines under the ice. */
function underHud(lines: string[]): void {
  const p = under.place, w = under.well();
  if (p.at === 'ship' || !w) {
    const head = wellAtHead();
    if (head && state.focus === shipTarget) lines.push(`<b>WELL HEAD</b> ${head.name}: the bell runs down to ${head.station.name} (panel)`);
    return;
  }
  if (p.at === 'helm') {
    const h = under.helm()!;
    lines.push(...helmLines(waterOf(w), w, h, state.t));
  } else if (p.at === 'bell') lines.push(...bellLines(w, bellFor(w), p, state.t));
  else {
    const bar = waterPressureAt(waterOf(w), w.shell - w.stops.under) / BAR;
    lines.push(p.stop === 'under'
      ? `<b>UNDER THE ICE</b> at ${w.station.name}, ${bar.toFixed(bar < 10 ? 1 : 0)} bar outside   b: market   u: launch a phorcys   panel: bell, yard`
      : `<b>MOON-POOL HALL</b> of ${w.name}, ${fix(w.waterline, 0).toLocaleString('en-GB')} m down   u: launch a phorcys moored here   panel: bell`);
  }
}
const underPanel = createUnderPanel({
  view: () => starMap.open ? null : panelView(under, {
    t: state.t, credits: econ.account.credits, atHead: wellAtHead(),
    bodyName: (id) => findBody(id)?.def.name ?? id,
    bar: (w) => waterPressureAt(waterOf(w), w.shell - w.stops.under) / BAR,
  }),
  act: (a, arg) => void underAct(a, arg),
});
registerSaveSection('oceans', {
  save: () => under.snapshot(state.t),
  load: (d) => { under.restore(readUnderSave(d), state.t); underLast = null; oceanRun.smack = oceanRun.smack?.play ? null : oceanRun.smack; },
  reset: () => { under.restore(null, state.t); underLast = null; },
});
/** window.space.ocean.play: the player's side under the ice, for test scripts (the same as the panel's buttons and keys). */
const underApi = {
  state: () => ({ place: { ...under.place }, smacks: under.smacks.map((k) => ({ id: k.id, name: k.name, well: k.well, berth: k.berth, hire: k.hire, lamps: k.lamps, throttle: k.throttle, hull: k.s.hull, at: { east: fix(k.s.p.x, 2), north: fix(k.s.p.y, 2), up: fix(k.s.p.z, 2) } })), atHead: wellAtHead()?.name ?? null, panel: panelView(under, { t: state.t, credits: econ.account.credits, atHead: wellAtHead(), bodyName: (id) => id, bar: () => 0 }) }),
  act: (a: string, arg?: string) => underAct(a, arg),
  bell: (to: 'head' | 'hall' | 'under' = 'under') => underBell(to),
  /** At the helm: dock (g), or why not; check: the berth in reach, or why not. */
  dock: () => underAct('dock'),
  check: () => { const h = under.helm(); return h ? under.dockCheck(h) : 'Not at the helm'; },
  /**
   * Her autopilot (sim/phorcyspilot.ts): 'home' (return and dock), 'pool', 'hold', 'ceiling', 'floor', 'up', 'down', 'off';
   * or a goal: { kind: 'goto', x, y, depth, speed } (m east and north of the shaft's axis; depth m under the ice, null: hers),
   * { kind: 'hold', depth, heading, speed }, { kind: 'follow', surface, height, heading, speed }.
   */
  pilot: (what: string | PilotGoal = 'home') => (typeof what === 'string' ? underPilot(what) : underPilot('', what)),
  /** Go to a point: m east and north of the shaft's axis (or 'foot': the well's foot), at a depth (m under the ice; null: hers). */
  goto: (east: number | 'foot', north = 0, depth: number | null = null, speed = 5) => underPilot('', east === 'foot' ? { kind: 'goto', x: 0, y: 0, depth: depth ?? 45, speed } : { kind: 'goto', x: east, y: north, depth, speed }),
  /** Go to a point a range (m) off on a bearing (deg) from where she is now, at a depth (m under the ice; null: hers). */
  bearing: (deg: number, range: number, depth: number | null = null, speed = 5) => {
    const h = under.helm();
    if (!h) return 'Not at a phorcys\'s helm';
    const a = (deg * Math.PI) / 180;
    return underPilot('', { kind: 'goto', x: h.s.p.x + range * Math.sin(a), y: h.s.p.y + range * Math.cos(a), depth, speed });
  },
  /** The chase camera: how far the eye is from her drawn place now (m; should be the set distance, whatever the warp). */
  eye: () => { const m = oceanRun.smack; if (!m) return null; const e = toWellFrame(m.well, camPos.x, camPos.y, camPos.z), p = smackPoseAt(m.s, state.t).p; return e ? { dist: fix(Math.hypot(e.x - p.x, e.y - p.y, e.z - p.z), 2), set: state.dist, warp: WARPS[Math.min(state.warp, warpLimit())] } : null; },
  /** What the autopilot is doing. */
  autopilot: () => { const h = under.helm(); return h?.pilot ? { ...h.pilot, name: pilotName(h.pilot) } : null; },
};

// ---------- life under the ice (docs/oceanlife.md L0): an easter egg, sim only. Owner, 2026-12-13: nothing in the
// interface refers to it; these hooks are for the console only. The saved game keeps one seed (section 'life').
let lifeSeed = newLifeSeed();
const lifeCache = new Map<string, Biosphere | null>();
const lifeForce = new Set<string>();
registerSaveSection('life', {
  save: () => ({ seed: lifeSeed }),
  load: (d) => { lifeSeed = readLifeSave(d).seed; lifeCache.clear(); },
  reset: () => { lifeSeed = newLifeSeed(); lifeCache.clear(); },
});
function lifeFor(body: string): Biosphere | null {
  const key = `${body}:${lifeSeed}:${lifeForce.has(body)}`;
  if (lifeCache.has(key)) return lifeCache.get(key)!;
  const b = findBody(body);
  const defs = allDefs();
  const bio = b ? lifeOf(b.def, oceanOf(b.def, defs), defs, lifeSeed, { wells: [...wells.values()].filter((w) => w.body === body), force: lifeForce.has(body) }) : null;
  lifeCache.set(key, bio);
  return bio;
}
/** window.space.life (console only). */
const lifeApi = {
  /** A world's biosphere in round figures (gates, power, budget, spark, forms, haunts). */
  world: (body = ship.parent.def.id) => { const b = lifeFor(body); return b ? lifeSummary(b) : 'no ocean'; },
  /** Every ocean in the systems made so far. */
  all: () => allDefs().filter((d) => oceanOf(d, allDefs())).map((d) => ({ id: d.id, ...lifeSummary(lifeFor(d.id)!) })),
  /** The full record: species with every parameter, haunts. */
  species: (body = ship.parent.def.id) => lifeFor(body)?.species ?? [],
  haunts: (body = ship.parent.def.id) => lifeFor(body)?.haunts ?? [],
  /** Individuals within m of the smack in the water (or of a well's foot, `at` m east, north, up). */
  near: (m = 300, o: { well?: string; at?: [number, number, number] } = {}) => {
    const sm = oceanRun.smack, w = sm?.well ?? wellBy(o.well);
    if (!w) return 'No well';
    const bio = lifeFor(w.body), def = findBody(w.body)!.def;
    if (!bio?.alive) return bio ? 'barren' : 'no ocean';
    const p: [number, number, number] = o.at ?? (sm ? [sm.s.p.x, sm.s.p.y, sm.s.p.z] : [0, -60, -50]);
    return lifeNear(lifeField(bio, def, oceanOf(def, allDefs())!, w), p, state.t, m).map((x) => ({ ...x, plan: bio.species[x.sp].plan, d: fix(Math.hypot(x.pos[0] - p[0], x.pos[1] - p[1], x.pos[2] - p[2])) }));
  },
  /** A simulated patient dive (hours, lamps) at a well's nearest brine field, or at `at`: what would be seen. */
  dive: (hours = 3, lamp: LampLevel = 'dim', o: { well?: string; at?: [number, number, number] } = {}) => {
    const w = wellBy(o.well);
    if (!w) return 'No well';
    const bio = lifeFor(w.body), def = findBody(w.body)!.def;
    if (!bio?.alive) return bio ? 'barren' : 'no ocean';
    const f = lifeField(bio, def, oceanOf(def, allDefs())!, w);
    const h = f.haunts.filter((x) => x.h.kind === 'ceiling').sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))[0];
    const at = o.at ?? [h.x, h.y, -60];
    return { at, kmFromWell: fix(Math.hypot(at[0], at[1]) / 1e3), ...simulateDive(f, at, state.t, hours, lamp, 10) };
  },
  /** The game's seed (or set it: a different answer for every world). */
  seed: (n?: number) => { if (n !== undefined) { lifeSeed = n >>> 0; lifeCache.clear(); } return lifeSeed; },
  /** Pretend the spark took on a world (testing; not saved). */
  force: (body = ship.parent.def.id, on = true) => { if (on) lifeForce.add(body); else lifeForce.delete(body); return lifeApi.world(body); },
};

function resetTrade() {
  econ = createEconomy();
  for (const s of tradeSites) addSites(econ, s);
  paidPassage = null;
  econ.account.holdCapacity = flownClass().holdTonnes;
  fleet.refit(fleet.current);
  mining = newMining();
}

// ---------- saved games ----------
// One autosave slot and one quick-save slot (src/save.ts). Autosaves every 30 s of
// real time and whenever she docks, undocks, sets out for or arrives at a star, and
// when the page is hidden; never once she is wrecked, or heading into a planet, so
// the last good one is kept to go back to.
const AUTOSAVE_MS = 30e3;
const NOTE_KEY = 'space.save.note'; // a message to show after a deliberate reload
const saves = new SaveStore((() => {
  try {
    localStorage.getItem(NOTE_KEY);
    return localStorage;
  } catch {
    return memoryStore(); // storage refused (private mode, say): saves last as long as the page
  }
})());
let leaving = false; // reloading on purpose: save nothing more
let lastAutosave = performance.now();
let wasDocked = !!ship.docked, wasAway = false, wasLanded = false;
const starIndex = (S: Sys) => (S.star ? S.star.index : null);
const sysByIndex = (i: number | null) => (i === null ? SOLSYS : ensureSystem(catalogue.stars[i]));
const findBody = (id: string): Body | undefined => {
  try {
    return sys.get(id);
  } catch {
    return undefined;
  }
};

// ---------- visitors: bodies passing through on unbound orbits (Rama: sim/rama.ts, render/rama.ts) ----------
/** Bring a visitor into the home system: its body, model, label, orbit line and place in the Go to menu. */
function addVisitor(def: BodyDef): Body {
  if (findBody(def.id)) removeVisitor(def.id);
  const [b] = sys.add([def]);
  sys.update(state.t);
  const target: Target = { name: def.name, kind: def.kind, radius: RAMA_REACH, pos: b.pos, body: b };
  targets.push(target);
  const v = makeView(target);
  views.push(v);
  viewOfBody.set(b, v);
  listDestinations();
  return b;
}
/** Take a visitor out of the game again, and everything that pointed at it. */
function removeVisitor(id: string): void {
  const b = findBody(id);
  if (!b || !isVisitor(b)) return;
  if (auto.target === b) Object.assign(auto, { target: null, status: 'No destination set' });
  if (state.focus.body === b) setFocus(shipTarget);
  if (ramaEye.on) ramaEye.on = false;
  const v = viewOfBody.get(b);
  if (v) {
    scene.remove(v.object);
    v.object.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    if (v.orbit) {
      scene.remove(v.orbit);
      v.orbit.geometry.dispose();
    }
    v.label.remove();
    views.splice(views.indexOf(v), 1);
    targets.splice(targets.indexOf(v.target), 1);
    viewOfBody.delete(b);
  }
  sys.remove(id);
  listDestinations();
}
/** On loading a save: the visitors become exactly those it lists. */
function setVisitors(list: VisitorSnap[]): void {
  for (const b of sys.bodies.filter(isVisitor)) removeVisitor(b.def.id);
  for (const x of list) addVisitor({ ...ramaDef(x.el, x.name), id: x.id, spinAxis: { ...x.axis } });
}
// ---------- loose boulders: the hoy's work (sim/boulderfield.ts, docs/mining.md stage 2) ----------
// 240 boulders in six fields trailing small asteroids, as plain data. Only the
// nearest dozen (and any targeted, clamped to, moved, focused or holding a
// fleet ship) are bodies in the System with a model and a label; the rest
// come and go as she moves. A boulder's frame is entered only to clamp on.
const boulderCat = new BoulderCatalogue(SOL);
/** Rocks sold or mined away, and mass dug out of those left (sim/capture.ts; the save's 'rocks' section). */
let rockLedger = newLedger();
/** Boulders made bodies at most at once by nearness (more are kept for the reasons above). */
const BOULDERS_LIVE = 12;
/** Made bodies within this distance of her; listed in the Boulders row (the nearest eight) within BOULDERS_LIST. */
const BOULDERS_NEAR = 1e7, BOULDERS_LIST = 1e8;
/** Hold this far off a boulder's surface, m. */
const BOULDER_STANDOFF = 300;
const isBoulder = (b: Body | null | undefined): b is Body => !!b && !!b.def.frame && !!boulderCat.get(b.def.id);
/** A body by id, bringing a boulder into the world if it is one (for saves and the fleet). */
function bodyById(id: string): Body {
  return findBody(id) ?? addBoulder(id) ?? addRingPiece(id) ?? sys.get(id);
}
/** The asteroid whose field a boulder is in (null for anything else). */
function fieldOf(b: Body): Body | null {
  const fb = b.def.frame ? boulderCat.get(b.def.id) : undefined;
  return fb ? findBody(fb.field) ?? null : null;
}
/** Make a catalogued boulder a body, with its model and label (no orbit line until it is moved). */
function addBoulder(id: string, evenIfGone = false): Body | undefined {
  const have = findBody(id);
  if (have) return have;
  const fb = boulderCat.get(id);
  if (!fb || (!evenIfGone && isGone(rockLedger, id))) return undefined; // (a save may name one its own ledger still has: sections load last)
  const [b] = sys.add([{ ...fb.def, mu: GRAV * massNow(rockLedger, id, fb.boulder.mass), elements: { ...fb.def.elements! } }]);
  sys.update(state.t);
  looseView(b);
  return b;
}
/** A loose rock's (boulder's or ring piece's) model and label; no orbit line until it is moved. */
function looseView(b: Body): void {
  const target: Target = { name: b.def.name, kind: b.def.kind, radius: b.def.radius, pos: b.pos, body: b };
  targets.push(target);
  const v = makeView(target);
  if (v.orbit) {
    scene.remove(v.orbit);
    v.orbit.geometry.dispose();
    v.orbit = null;
  }
  views.push(v);
  viewOfBody.set(b, v);
}
/** A ring piece taken out of the field (sim/ringpieces.ts): a body round Saturn from now on, on the orbit the field gave it. */
const isRingPiece = (b: Body | null | undefined): boolean => !!b && !!b.def.frame && b.def.id.startsWith('rp:');
function addRingPiece(id: string, evenIfGone = false): Body | undefined {
  if (!id.startsWith('rp:')) return undefined;
  const have = findBody(id);
  if (have) return have;
  const w = ringWorld();
  const pc = w ? pieceById(w.field, id) : null;
  if (!w || !pc || (!evenIfGone && isGone(rockLedger, id))) return undefined; // (sold or dug away: never back)
  const sat = sys.get('saturn');
  // Made at the time it was taken (its orbit then), and as heavy as the digging has left it.
  const def = pieceBodyDef(w.field, sat.def, pc, w.record.has(id) ? w.record.entries().find((e) => e.id === id)!.t : state.t);
  const [b] = sys.add([{ ...def, mu: GRAV * massNow(rockLedger, id, pieceMass(pc.s)) }]);
  sys.update(state.t);
  w.record.add(id, 'taken', state.t);
  looseView(b);
  return b;
}
/** How far off a ring piece may be for the grapple's pilot to take it, m (looking further costs: ~3 ms at 150 m, 160 ms at 1 km). */
const TAKE_RANGE = 150;
/** Is there a ring piece she could take (a metre and up within TAKE_RANGE)? Looked at once a second, near the layer only. */
let takeableAt = -Infinity, takeable = false;
function ringTakeable(): boolean {
  const now = performance.now();
  if (now - takeableAt < 1000) return takeable;
  takeableAt = now;
  const w = ringWorld();
  takeable = false;
  if (!w || ship.parent.def.id !== 'saturn' || cross.ship) return false;
  const B = w.hitter.B, r = ship.r;
  const p = { x: r.x * B.x.x + r.y * B.x.y + r.z * B.x.z, y: r.x * B.y.x + r.y * B.y.y + r.z * B.y.z, z: r.x * B.z.x + r.y * B.z.y + r.z * B.z.z };
  if (Math.abs(p.z) > TAKE_RANGE || !(w.field.tau(Math.hypot(p.x, p.y)) > 0)) return false;
  takeable = w.field.piecesNear(state.t, p, TAKE_RANGE, CAPTURE_MIN, 1).length > 0;
  return takeable;
}
/** The nearest piece of CAPTURE_MIN and up within `within` m of her in Saturn's rings, taken out of the field as a body; null if none. */
function takeNearestPiece(within = TAKE_RANGE): Body | null {
  const w = ringWorld();
  if (!w || ship.parent.def.id !== 'saturn' || cross.ship) return null;
  const B = w.hitter.B, r = ship.r;
  const p = { x: r.x * B.x.x + r.y * B.x.y + r.z * B.x.z, y: r.x * B.y.x + r.y * B.y.y + r.z * B.y.z, z: r.x * B.z.x + r.y * B.z.y + r.z * B.z.z };
  if (Math.abs(p.z) > within + 50) return null;
  const [x] = w.field.piecesNear(state.t, p, within, CAPTURE_MIN, 1);
  return x ? addRingPiece(pieceId(x.piece)) ?? null : null;
}
function dropBoulder(b: Body): void {
  const v = viewOfBody.get(b);
  if (v) {
    scene.remove(v.object);
    v.object.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    if (v.orbit) {
      scene.remove(v.orbit);
      v.orbit.geometry.dispose();
    }
    v.label.remove();
    views.splice(views.indexOf(v), 1);
    targets.splice(targets.indexOf(v.target), 1);
    viewOfBody.delete(b);
  }
  const k = rocks.findIndex((r) => r.body === b);
  if (k >= 0) rocks.splice(k, 1);
  sys.remove(b.def.id);
}
/** Boulders that must stay bodies whatever their distance. */
function boulderKeep(b: Body): boolean {
  return !!b.def.elements0 || b === bgo.target || b === ship.parent || b === state.focus.body || fleet.ships.some((fs) => fs.ship.parent === b);
}
/** The nearest boulders to her now (heliocentric), as `near` gives them; empty away from Sol. */
function boulderScan(n: number, radius: number) {
  if (cross.ship || here() !== SOLSYS) return [];
  return boulderCat.near(shipTarget.pos, state.t, n, radius, (fb) => {
    if (isGone(rockLedger, fb.def.id)) return false;
    const b = sys.has(fb.def.id) ? sys.get(fb.def.id) : null;
    if (!b?.def.elements0) return null;
    return b.parent?.def.kind === 'star' ? b.def.elements! : { pos: b.pos, vel: b.vel }; // (pushed round a planet: where it is)
  });
}
let boulderRows: { id: string; text: string }[] = [];
let boulderScanAt = -Infinity;
/** Twice a second: bring the nearest into the world, let the far ones go, and redo the Boulders row. */
function boulderTick(): void {
  bgoTick();
  const now = performance.now();
  if (now - boulderScanAt < 500) return;
  boulderScanAt = now;
  const near = boulderScan(BOULDERS_LIVE, BOULDERS_LIST);
  const want = new Set(near.filter((x) => x.distance < BOULDERS_NEAR).map((x) => x.fb.def.id));
  for (const id of want) addBoulder(id);
  for (const b of sys.bodies.filter(isBoulder)) {
    if (want.has(b.def.id) || boulderKeep(b)) continue;
    dropBoulder(b);
  }
  const tonnes = (fb: { boulder: { mass: number } }) => Math.round(fb.boulder.mass / 1000).toLocaleString('en-GB');
  // Listed with or without a grapple: she can go and look, or mine it; clamping needs the grapple (the row says so).
  const bare = econ.account.grapple ? '' : '  (no grapple: fit one at a yard to clamp)';
  boulderRows = near.slice(0, 8).map((x, i) => ({
    id: x.fb.def.id, text: `${x.fb.def.name}  ${x.fb.def.rock}  ${tonnes(x.fb)} t  ${fmtDist(Math.max(0, x.distance - x.fb.def.radius))}${i === 0 ? bare : ''}`,
  }));
}
// Going to a boulder: hops (sim/boulderfield.ts planHop) until she is beside its berth, then station holding.
const bgo = { target: null as Body | null, hops: 0, status: '' };
function boulderGo(id: string): string {
  const b = addBoulder(id);
  if (!b) return `No boulder ${id}`;
  if (cross.ship || ship.docked || ship.landed || ship.crashed) return say('Not from here: undock, lift off or let go first'), 'Not now';
  if (ship.burn) return say('Burning: wait for the burn to finish'), 'Burning';
  if (flight.on || surface) setFlight(false);
  Object.assign(auto, { target: null });
  ship.nodes = [];
  Object.assign(bgo, { target: b, hops: 0 });
  bgoSay(`To ${b.def.name}`);
  setFocus(viewOfBody.get(b)!.target);
  return bgo.status;
}
/** The boulder pilot's status, shown where the autopilot's is. */
function bgoSay(status: string): void {
  bgo.status = status;
  if (!auto.target) auto.status = status;
}
function bgoTick(): void {
  const b = bgo.target;
  if (!b) return;
  // Hand control, another autopilot or a cancelled course: she is no longer ours.
  if (ship.crashed || ship.docked || ship.landed || cross.ship || flight.on || surface || docking) return void (bgo.target = null);
  if (ship.burn || ship.nodes.length || auto.target) return;
  const S = b.parent!;
  const behind = b.def.radius + BOULDER_STANDOFF;
  // In a boulder's own frame (one she was clamped to): back round the Sun first.
  if (ship.parent !== S && isBoulder(ship.parent)) ship.changeFrame(S);
  if (ship.parent !== S && ship.parent.parent !== S) {
    // Round a planet or moon: the ordinary autopilot takes her to the field's asteroid first.
    const fb = boulderCat.get(b.def.id)!;
    if (bgo.hops > 0) return void (bgo.target = null, bgoSay(`Could not get clear to ${b.def.name}`));
    bgo.hops = 1;
    bgoSay(`To ${sys.get(fb.field).def.name} first, then ${b.def.name}`);
    Object.assign(auto, { target: sys.get(fb.field), mode: 'now', legs: 0, arrival: {} });
    return;
  }
  const hp = vec3(), hv = vec3();
  hp.x = ship.r.x; hp.y = ship.r.y; hp.z = ship.r.z; hv.x = ship.v.x; hv.y = ship.v.y; hv.z = ship.v.z;
  if (ship.parent !== S) {
    hp.x += ship.parent.relPos.x; hp.y += ship.parent.relPos.y; hp.z += ship.parent.relPos.z;
    hv.x += ship.parent.relVel.x; hv.y += ship.parent.relVel.y; hv.z += ship.parent.relVel.z;
  }
  const g = berthGap(hp, hv, b, behind, ship.t);
  if (ship.parent === S && g.gap < 2000 && g.closing < 0.5) {
    ship.holdStation(b, behind);
    say(`Holding station ${BOULDER_STANDOFF} m off ${b.def.name}: clamp on from the Rock row (5)`, 8000);
    bgo.target = null;
    return bgoSay(`Holding station ${BOULDER_STANDOFF} m off ${b.def.name}`);
  }
  if (bgo.hops >= 6) return void (bgo.target = null, bgoSay(`Gave up on ${b.def.name}`));
  // No thrust (drive wrecked, heat-held, or bad figures): a plan she cannot fly would only wait for ever ("burn starts in never").
  if (!(ship.accelNow > 0)) {
    const why = `Cannot hop to ${b.def.name}: her drive gives no thrust (accel ${ship.accelNow}, rated ${ship.accelRated}, drive ${ship.parts.drive}, heat limit ${ship.heatThrottle})`;
    console.warn(why);
    return void (say(why, 10000), (bgo.target = null), bgoSay(why));
  }
  const hop = planHop(ship, b, behind, ship.t, Math.max(10, 0.5 * ship.dvLeft));
  if (!hop.ok) return void (say(hop.reason, 8000), (bgo.target = null), bgoSay(hop.reason));
  ship.nodes = hop.nodes;
  ship.armed = true;
  bgo.hops++;
  bgoSay(`${bgo.hops > 1 ? 'Trimming in on' : 'Hop to'} ${b.def.name}: ${fmtDuration(hop.tof)}, ${fmtSpeed(hop.dv)}`);
}
/**
 * The rock the grapple would clamp on to: a boulder or taken ring piece within
 * its frame beside her, else the body she is round. `take`: in Saturn's rings
 * with none beside her, take the nearest piece of a metre and up within
 * TAKE_RANGE out of the field (it becomes a body for good).
 */
function rockAtHand(take = false): Body {
  if (isBoulder(ship.parent) || isRingPiece(ship.parent)) return ship.parent;
  let best: Body | null = null, bestD = Infinity;
  for (const b of sys.bodies) {
    if (!(isBoulder(b) || isRingPiece(b)) || b.parent !== ship.parent) continue;
    const d = Math.hypot(ship.r.x - b.relPos.x, ship.r.y - b.relPos.y, ship.r.z - b.relPos.z);
    if (d < b.soi && d < bestD) [best, bestD] = [b, d];
  }
  if (!best && take) best = takeNearestPiece();
  return best ?? ship.parent;
}
/** Into a boulder's (or ring piece's) frame to clamp on (her state re-expressed, nothing else changed); why not, or null. */
function enterRock(body: Body): string | null {
  if (ship.parent === body || !(isBoulder(body) || isRingPiece(body))) return null;
  const spin = spinRefusal(body.def, ship.rcsAccel, ship.grappleReach);
  if (spin) return spin;
  return ship.changeFrame(body) ? null : `Cannot close on ${body.def.name} now`;
}
/** window.space.boulders: for the console and test scripts. */
const boulderApi = {
  /** The n nearest boulders: index for goto/info, id, name, rock, tonnes, diameter, turn, distance. */
  /**
   * The n nearest boulders to her: id, km (from her to its centre), t (tonnes), spinH (one turn, hours), and also
   * i (catalogue index), name, rock, diameterM, field (the asteroid whose field it is in) and live (a body now).
   */
  near: (n = 8) => boulderScan(n, 1e13).map((x) => ({
    id: x.fb.def.id, km: +(x.distance / 1e3).toFixed(1), t: Math.round(x.fb.boulder.mass / 1000), spinH: +(x.fb.boulder.spin.period / 3600).toFixed(3),
    i: x.fb.index, name: x.fb.def.name, rock: x.fb.def.rock, diameterM: +x.fb.boulder.diameter.toFixed(1), field: x.fb.field,
    live: sys.has(x.fb.def.id),
  })),
  /**
   * Each field against its asteroid now: km from the asteroid to the field's nearest boulder, and whether the
   * asteroid has been pushed off its own orbit. A field stays where its asteroid shed it: push the asteroid and it
   * leaves its field behind (prograde pushes most: a few m/s opens up hundreds of thousands of km over decades).
   */
  fields: () => boulderCat.fields.map((f) => {
    const p = findBody(f.parentDef.id), q = vec3();
    let best = Infinity;
    for (const fb of f.boulders) {
      if (!p) break;
      const live = sys.has(fb.def.id) ? sys.get(fb.def.id) : null;
      if (isGone(rockLedger, fb.def.id)) continue;
      if (live) Object.assign(q, live.pos);
      else stateAt(fb.def.elements!, SOL[0].mu + fb.def.mu, state.t, q);
      best = Math.min(best, Math.hypot(q.x - p.pos.x, q.y - p.pos.y, q.z - p.pos.z));
    }
    return { field: f.parentDef.id, nearestKm: Number.isFinite(best) ? Math.round(best / 1e3) : null, parentMoved: !!p?.def.elements0, hillKm: Math.round(f.hill / 1e3), reachKm: Math.round(f.extent / 1e3) };
  }),
  /** Fly to boulder i (catalogue index or id) and hold station beside it. */
  goto: (i: number | string) => {
    const fb = typeof i === 'number' ? boulderCat.all[i] : boulderCat.get(i);
    return fb ? boulderGo(fb.def.id) : `No boulder ${i}`;
  },
  /** One boulder in full. */
  info: (i: number | string) => {
    const fb = typeof i === 'number' ? boulderCat.all[i] : boulderCat.get(i);
    if (!fb) return `No boulder ${i}`;
    const b = findBody(fb.def.id), el = b?.def.elements ?? fb.def.elements!;
    const p = vec3();
    if (b) Object.assign(p, b.pos);
    else stateAt(el, SOL[0].mu + fb.def.mu, state.t, p);
    const c = flownClass(), load = shipLoad(econ.account) + fleet.carriedMass(fleet.current);
    const f = classFigures(c, load, fb.boulder.mass / 1000);
    const price = { C: goodById('carbonore')!.base, S: goodById('stonyore')!.base, M: goodById('metalore')!.base };
    return {
      i: fb.index, id: fb.def.id, name: fb.def.name, field: fb.field, rock: fb.def.rock, tonnes: +(fb.boulder.mass / 1000).toFixed(1),
      diameterM: +fb.boulder.diameter.toFixed(2), densityKgM3: Math.round(fb.boulder.density), turnMin: +(fb.boulder.spin.period / 60).toFixed(2),
      resourcesT: Object.fromEntries(Object.entries(fb.boulder.resources).map(([k, v]) => [k, +v.toFixed(3)])),
      oreValueCr: Math.round(oreValue(fb, price)),
      km: +(Math.hypot(p.x - shipTarget.pos.x, p.y - shipTarget.pos.y, p.z - shipTarget.pos.z) / 1e3).toFixed(2),
      moved: !!b?.def.elements0, live: !!b, round: b?.parent?.def.id ?? 'sun', gone: rockLedger.gone.find((g) => g.id === fb.def.id) ?? null,
      tonnesNow: +(massNow(rockLedger, fb.def.id, fb.boulder.mass) / 1000).toFixed(1), grade: +rockGrade(fb.def).toFixed(3),
      spin: spinRefusal(fb.def, ship.rcsAccel, ship.grappleReach) ?? 'she can follow its turn',
      // The flown ship clamped to it, on full tanks: the rocket equation on the pair.
      pair: { ship: c.name, dvFullTanksMs: Math.round(f.dvCapacity), accelMs2: +f.accel.toFixed(3), pushMN: +(f.push / 1e6).toFixed(2) },
      going: bgo.target?.def.id === fb.def.id ? bgo.status : null,
    };
  },
  status: () => bgo.status,
  catalogue: boulderCat,
  /** Hand over the rock she is clamped to (or the one named, or one beside the station she is docked at) at the station beside it. */
  deliver: (id?: string) => deliverRock(id),
  /** What a rock (default: the one she is clamped to) would fetch whole, at each station that takes it, and where it stands against the nearest. */
  value: (id?: string) => rockQuote(id),
  /** Rocks gone, and mass dug out of those left. */
  ledger: () => snapshotLedger(rockLedger),
};
// ---------- captured rocks: sold whole at a station, or mined away (sim/capture.ts) ----------
// Every source of capturable rocks registers here (the boulder fields now;
// ring pieces are meant to be another): what one is as a Haul, and how to
// take it out of the world. Delivering and mining go through this alone.
const captures = new Captures<Body>();
captures.add({
  name: 'boulders',
  owns: (b) => isBoulder(b),
  haul: (b): Haul => ({ id: b.def.id, name: b.def.name, rock: (b.def.rock ?? 'S') as HaulRock, kg: rockMass(b), grade: rockGrade(b.def) }),
  remove: (b) => dropBoulder(b),
});
captures.add({
  name: 'ring pieces',
  owns: (b) => isRingPiece(b),
  haul: (b): Haul => ({ id: b.def.id, name: b.def.name, rock: 'I', kg: rockMass(b), grade: rockGrade(b.def) }),
  remove: (b) => dropBoulder(b),
});
registerSaveSection('rocks', {
  save: () => snapshotLedger(rockLedger),
  load: (d) => void ((rockLedger = restoreLedger(d)), syncRocks()),
  reset: () => void ((rockLedger = newLedger()), syncRocks()), // (an older save: every rock as made)
});
/** A rock's mass set (dug): its GM, and its orbit's. */
function setRockKg(b: Body, kg: number): void {
  b.def = { ...b.def, mu: GRAV * Math.max(0, kg) };
  if (b.parent) b.orbitMu = b.parent.def.mu + b.def.mu;
}
/** After a load: the boulders in the world as the ledger has them (gone ones out, dug ones lighter). */
function syncRocks(): void {
  for (const b of sys.bodies.filter((x) => isBoulder(x) || isRingPiece(x))) {
    const made = isRingPiece(b) ? pieceMass(b.def.radius) : boulderCat.get(b.def.id)!.boulder.mass;
    if (!isGone(rockLedger, b.def.id)) setRockKg(b, massNow(rockLedger, b.def.id, made));
    else if (ship.parent !== b && !fleet.ships.some((fs) => fs.ship.parent === b)) dropBoulder(b);
  }
  cargoChanged();
}
/** Ore dug out of a captured rock: it is lighter by the ore and the waste thrown off with it. */
function rockDug(rock: Body, tonnes: number, grade: number): void {
  const kg = Math.min(rockMass(rock), dugKg(tonnes, grade));
  recordTaken(rockLedger, rock.def.id, kg);
  setRockKg(rock, rockMass(rock) - kg);
}
/** A captured rock dug down to its last tonne of ore: she lets go, and the rest (waste) is gone with it. */
function rockUsedUp(rock: Body): void {
  stopMining(mining);
  const kg = rockMass(rock);
  if (ship.clampedTo === rock) releaseRock();
  else if (ship.landed && ship.parent === rock) {
    stopSurface();
    ship.liftOffNow(0.25);
    if (rock.parent) ship.changeFrame(rock.parent);
    setFlight(true);
  }
  forgetRock(rock);
  captures.remove(rock, rockLedger, { id: rock.def.id, how: 'mined', t: state.t, kg });
  say(`${rock.def.name} is dug out: the last ${Math.round(kg / 1000).toLocaleString('en-GB')} t was waste, thrown off. Hand control`, 9000);
}
/** Nothing points at a rock about to leave the world. */
function forgetRock(rock: Body): void {
  if (bgo.target === rock) bgo.target = null;
  if (state.focus.body === rock) setFocus(shipTarget);
  trajectoryKey = '';
}
/** The nearest station of this system to a rock: gap (m) and speed (m/s) against it. */
function stationBeside(rock: Body): { st: Body; gap: number; speed: number } | null {
  let best: { st: Body; gap: number; speed: number } | null = null;
  for (const st of stations) {
    const gap = Math.hypot(rock.pos.x - st.pos.x, rock.pos.y - st.pos.y, rock.pos.z - st.pos.z);
    if (!best || gap < best.gap) best = { st, gap, speed: Math.hypot(rock.vel.x - st.vel.x, rock.vel.y - st.vel.y, rock.vel.z - st.vel.z) };
  }
  return best;
}
/** The rock meant: the one named, else the one she is clamped to, else a captured rock beside the station she is docked at. */
function rockMeant(id?: string): Body | null {
  if (id) return findBody(id) ?? null;
  if (ship.clampedTo) return ship.clampedTo;
  const st = ship.docked?.station;
  if (!st) return null;
  let best: Body | null = null, bestD = Infinity;
  for (const b of sys.bodies) {
    if (!captures.sourceOf(b)) continue;
    const d = Math.hypot(b.pos.x - st.pos.x, b.pos.y - st.pos.y, b.pos.z - st.pos.z);
    if (d < bestD) [best, bestD] = [b, d];
  }
  return best;
}
/** What a rock would fetch, where, and whether it can be handed over now. */
function rockQuote(id?: string) {
  const rock = rockMeant(id), h = rock ? captures.haul(rock) : null;
  if (!rock) return id ? `No captured rock ${id} in the world` : 'Not clamped to a rock';
  // Clamped (or named) but no capture source's rock: a named asteroid such as Bennu. Say why it is not for sale.
  if (!h) return { id: rock.def.id, name: rock.def.name, clamped: ship.clampedTo === rock, tonnes: +(rockMass(rock) / 1000).toFixed(1), refusal: wholeSaleRefusal(rock.def.name, rockMass(rock)) };
  const at = stationBeside(rock);
  const buyers = haulBuyers(econ, stations.map((b) => b.def.id), h);
  return {
    id: h.id, name: h.name, rock: h.rock, tonnes: +(h.kg / 1000).toFixed(1), grade: +h.grade.toFixed(3),
    buyers: buyers.map((x) => ({ station: x.id, name: x.name, credits: x.credits, ore: x.ore })),
    nearest: at ? { station: at.st.def.id, km: +(at.gap / 1000).toFixed(2), speedMs: +at.speed.toFixed(2), refusal: deliveryRefusal(at.gap, at.speed, at.st.def.name), credits: haulValue(econ, at.st.def.id, h).credits } : null,
  };
}
/** Sell a captured rock whole at the station beside it (key 8): it leaves the world for good. */
function deliverRock(id?: string): string {
  const rock = rockMeant(id);
  const no = (m: string) => (say(m, 8000), m);
  if (!rock) return no('Nothing to deliver: clamp on to a rock and bring it alongside a station, or dock beside one you have parked there');
  const h = captures.haul(rock);
  if (!h) return no(wholeSaleRefusal(rock.def.name, rockMass(rock)));
  if (ship.clampedTo === rock && (ship.burn || ship.controls.main > 0)) return no('Pushing: finish the push first');
  if (fleet.ships.some((fs) => fs !== fleet.current && fs.ship.parent === rock)) return no(`Another of your ships is on ${rock.def.name}: let her go first`);
  const at = stationBeside(rock);
  if (!at) return no('No station in this system');
  const why = deliveryRefusal(at.gap, at.speed, at.st.def.name);
  if (why) return no(why);
  const q = haulValue(econ, at.st.def.id, h);
  if (!q.ok) {
    const who = haulBuyers(econ, stations.map((b) => b.def.id), h).map((x) => x.name);
    return no(`${q.reason}. ${who.length ? `${who.join(', ')} ${who.length > 1 ? 'take' : 'takes'} rock` : 'No station in this system takes rock'}`);
  }
  if (ship.clampedTo === rock) releaseRock();
  forgetRock(rock);
  econ.account.credits += q.credits;
  captures.remove(rock, rockLedger, { id: h.id, how: 'sold', t: state.t, at: at.st.def.id, credits: q.credits, kg: h.kg });
  autosave(); // (as at a dock: money changed hands)
  const m = `Sold ${h.name} whole to ${at.st.def.name}: ${Math.round(q.tonnes).toLocaleString('en-GB')} t of ${HAUL_ROCK_NAME[h.rock]} rock for ${q.credits.toLocaleString('en-GB')} cr` +
    (q.ore > 0 ? ` (${Math.round(q.mass).toLocaleString('en-GB')} for its mass, ${Math.round(q.ore).toLocaleString('en-GB')} for its ore)` : ' (for its mass: no refinery here for its ore)');
  return say(m, 10000), m;
}
/** Rama appears: perihelion `days` from now, coming in across the Earth's orbit. */
function createRama(days = 120): string {
  const b = addVisitor(makeRama(state.t, { daysToPerihelion: days }));
  const r = Math.hypot(b.relPos.x, b.relPos.y, b.relPos.z);
  return `Rama is ${(r / AU).toFixed(2)} AU from the Sun, closest to it (0.25 AU) in ${days} days`;
}
const ramaBody = () => findBody(RAMA_ID) ?? null;
/** window.space.comet: the real comets (sim/comets.ts), for the console. */
const cometDate = (t: number) => new Date((t + J2000_UNIX) * 1000).toISOString().slice(0, 16).replace('T', ' ');
const cometApi = {
  /** Every comet: distance from the Sun now and its next perihelion. */
  list: () => sys.bodies.filter((b) => b.def.kind === 'comet').map((b) => {
    const tp = nextPerihelion(b.def.id, state.t);
    return {
      id: b.def.id, name: b.def.name,
      sunAU: +(Math.hypot(b.relPos.x, b.relPos.y, b.relPos.z) / AU).toFixed(3),
      nextPerihelion: tp === null ? null : cometDate(tp),
    };
  }),
  /** One comet in full: where it is, its orbit now, its nucleus. */
  info: (id: string) => {
    const b = findBody(id), d = cometData(id);
    if (!b || !d) return `No comet ${id}: one of ${sys.bodies.filter((c) => c.def.kind === 'comet').map((c) => c.def.id).join(', ')}`;
    const el = b.def.elements!, tp = nextPerihelion(id, state.t);
    const p = shipTarget.pos, g = b.pos;
    const sv = { x: ship.parent.vel.x + ship.v.x, y: ship.parent.vel.y + ship.v.y, z: ship.parent.vel.z + ship.v.z };
    return {
      name: d.designation, solution: d.jpl,
      sunAU: +(Math.hypot(b.relPos.x, b.relPos.y, b.relPos.z) / AU).toFixed(4),
      speedKms: +(Math.hypot(b.relVel.x, b.relVel.y, b.relVel.z) / 1e3).toFixed(3),
      fromShipKm: +(Math.hypot(p.x - g.x, p.y - g.y, p.z - g.z) / 1e3).toFixed(1),
      relativeSpeed: +Math.hypot(sv.x - b.vel.x, sv.y - b.vel.y, sv.z - b.vel.z).toFixed(2),
      nextPerihelion: tp === null ? null : cometDate(tp),
      perihelionInDays: tp === null ? null : +((tp - state.t) / 86400).toFixed(2),
      orbitNow: {
        qAU: +(periapsis(el) / AU).toFixed(4), e: +el.e.toFixed(5), iDeg: +((el.i * 180) / Math.PI).toFixed(3),
        periodYears: el.e < 1 ? +(period(el.a, b.orbitMu) / (365.25 * 86400)).toFixed(3) : null,
        aphelionAU: el.e < 1 ? +(apoapsis(el) / AU).toFixed(3) : null,
      },
      nucleus: {
        axesKm: d.axesKm, smallLobeKm: d.smallLobeKm ?? null, meanRadiusKm: +(b.def.radius / 1e3).toFixed(3),
        massKg: d.mass, density: d.density, densityMeasured: d.densityMeasured, albedo: d.albedo,
        rotHours: d.rotHours ?? `${b.def.dayHours} (assumed: not known)`,
        surfaceGravity: +(b.def.mu / b.def.radius ** 2).toExponential(3),
      },
      sphereOfInfluenceKm: +(b.soi / 1e3).toFixed(1),
      note: d.note,
    };
  },
};
/** Debug: the eye inside Rama (space.rama.eyeInside): `along` m from its middle toward the north cap, `height` m over the floor. */
const ramaEye = { on: false, along: -20000, height: 300 };
/** The placement hooks are for testing: they mend the hull and clear any crash, so testing can go on. */
function repairForTest(): void {
  stopHabPilot();
  ship.hull = 1;
  ship.touchdown = null;
  flight.noteUntil = 0;
}
const ramaApi = {
  /** Bring Rama in (replacing any there is), its perihelion this many days from now. */
  create: (daysToPerihelion = 120) => createRama(daysToPerihelion),
  remove: () => (ramaBody() ? (removeVisitor(RAMA_ID), 'Rama removed') : 'No Rama'),
  info: () => {
    const b = ramaBody();
    if (!b) return 'No Rama (space.rama.create())';
    const p = shipTarget.pos, g = b.pos;
    const sv = { x: ship.parent.vel.x + ship.v.x, y: ship.parent.vel.y + ship.v.y, z: ship.parent.vel.z + ship.v.z };
    const tp = periapsisTime(b.def.elements!, b.orbitMu, state.t);
    return {
      fromShipKm: +(Math.hypot(p.x - g.x, p.y - g.y, p.z - g.z) / 1e3).toFixed(3),
      hullClearanceKm: +(visitorClearance(b.def, p.x - g.x, p.y - g.y, p.z - g.z, state.t) / 1e3).toFixed(3),
      relativeSpeed: +Math.hypot(sv.x - b.vel.x, sv.y - b.vel.y, sv.z - b.vel.z).toFixed(3),
      sunAU: +(Math.hypot(b.relPos.x, b.relPos.y, b.relPos.z) / AU).toFixed(4),
      speedKms: +(Math.hypot(b.relVel.x, b.relVel.y, b.relVel.z) / 1e3).toFixed(3),
      perihelionInDays: +((tp - state.t) / 86400).toFixed(3),
    };
  },
  /** Put the ship `km` off Rama's hull, beside the middle of its long side, matched with it and holding station; camera on the ship. */
  toNear: (km = 100) => {
    const b = ramaBody();
    if (!b) return 'No Rama (space.rama.create())';
    if (cross.ship) return 'In star flight';
    if (here() !== SOLSYS) return 'Not in the home system';
    stopSurface();
    stopDocking();
    auto.target = null;
    flight.on = flight.portView = false;
    held.clear();
    if (ship.docked) undock(ship);
    repairForTest();
    ship.place(b.parent!, { ...b.relPos }, { ...b.relVel }, state.t);
    ship.holdStation(b, RAMA_HULL + km * 1e3);
    attitudeSet = false;
    trajectoryKey = '';
    state.warp = 0;
    placeShip();
    listDestinations();
    setFocus(shipTarget);
    state.dist = 400;
    return ramaApi.info();
  },
  /**
   * Put the ship `height` m over the north passage mouth (the docking flange), on the axis, matched with Rama,
   * nose down the axis toward it, turning with it, under hand control with attitude hold (which matches its roll).
   * g docks; or fly in by hand through the 140 m hole in the flange.
   */
  toPassage: (height = 600) => {
    const b = ramaBody();
    if (!b) return 'No Rama (space.rama.create())';
    if (cross.ship) return 'In star flight';
    if (here() !== SOLSYS) return 'Not in the home system';
    stopSurface();
    stopDocking();
    auto.target = null;
    held.clear();
    if (ship.docked) undock(ship);
    repairForTest();
    const { ex, ey, ez } = visitorBasis(b.def);
    const h = RAMA_TOP + height + 57; // her nose is 57 m ahead of her middle
    ship.place(b.parent!, { x: b.relPos.x + ez.x * h, y: b.relPos.y + ez.y * h, z: b.relPos.z + ez.z * h }, { ...b.relVel }, state.t);
    ship.q = qFromAxes(vec3(-ez.x, -ez.y, -ez.z), ey, ex);
    Object.assign(ship.w, inShipAxes(ship.q, spinVector(b.def)));
    ship.matchSpin = spinVector(b.def);
    attitudeSet = true;
    trajectoryKey = '';
    state.warp = 0;
    setFlight(true);
    ship.controls.hold = true;
    placeShip();
    listDestinations();
    setFocus(shipTarget);
    state.dist = 400;
    return `${height} m over the passage mouth, on the axis, turning with it. g: dock; or fly in by hand`;
  },
  /**
   * Put the ship inside, hovering at rest in its turning air: feet `height` m over the floor, `along` m from
   * the middle (+ toward the north cap), upright (nose toward the axis), legs down, under hand control with
   * the drive set to hold her there. Hover by throttle (= - z x); u lifts off after landing.
   */
  toInside: (along = -5000, height = 300) => {
    const b = ramaBody();
    if (!b) return 'No Rama (space.rama.create())';
    if (cross.ship) return 'In star flight';
    if (here() !== SOLSYS) return 'Not in the home system';
    stopSurface();
    stopDocking();
    auto.target = null;
    held.clear();
    if (ship.docked) undock(ship);
    repairForTest();
    const lim = RAMA_HALF - 800;
    along = Math.max(-lim, Math.min(lim, along));
    height = Math.max(0.5, Math.min(RAMA_FLOOR - 200, height));
    const h = hoverState(b.def, { r: b.relPos, v: b.relVel }, along, height, 58.5, state.t);
    ship.place(b.parent!, h.r, h.v, state.t);
    ship.q = h.q;
    Object.assign(ship.w, inShipAxes(h.q, h.spin));
    ship.gear = true;
    attitudeSet = true;
    trajectoryKey = '';
    state.warp = 0;
    setFlight(true);
    ship.enterHabitat(b);
    ship.matchSpin = h.spin;
    ship.controls.hold = true;
    const g = (RAMA_FLOOR - height - 58.5) * RAMA_OMEGA ** 2;
    ship.controls.main = Math.min(1, g / ship.accelNow);
    flight.portView = false;
    placeShip();
    setFocus(shipTarget);
    state.dist = 400;
    return ramaApi.inside();
  },
  /** The inside instruments, as numbers. */
  inside: () => {
    const b = ramaBody();
    if (!b) return 'No Rama (space.rama.create())';
    if (!ship.habitat) return 'Not inside';
    const c = b.relPos, cv = b.relVel;
    const r = habReadout(b.def, { x: ship.r.x - c.x, y: ship.r.y - c.y, z: ship.r.z - c.z }, { x: ship.v.x - cv.x, y: ship.v.y - cv.y, z: ship.v.z - cv.z }, ship.q, ship.w, ship.gearNow, ship.noseTip);
    const fx = (x: number, n = 2) => +x.toFixed(n);
    return {
      landed: !!ship.habLanded, crashed: ship.crashed, height: fx(r.height), alongKm: fx(r.along / 1e3, 3), fromAxisKm: fx(r.r / 1e3, 3),
      vertical: fx(r.vertical, 3), across: fx(r.across, 3), airSpeed: fx(r.airSpeed, 3), tiltDeg: fx(r.tilt), apparentG: fx(r.g, 3),
      airDensity: fx(r.rho, 3), drive: ship.controls.main, hull: fx(ship.hull, 3), touchdown: ship.touchdown?.reason ?? null,
    };
  },
  /** Look from inside (visual only): `along` m from the middle toward the north cap, `height` m over the floor; null for the usual camera. */
  eyeInside: (along: number | null = -20000, height = 300) => {
    const b = ramaBody();
    if (!b) return 'No Rama (space.rama.create())';
    if (along === null) return (ramaEye.on = false), 'usual camera';
    buildRamaInterior(viewOfBody.get(b)!.object, import.meta.env.BASE_URL);
    Object.assign(ramaEye, { on: true, along: Math.max(-RAMA_HALF + 500, Math.min(RAMA_HALF - 500, along)), height: Math.max(2, Math.min(RAMA_FLOOR - 10, height)) });
    return `Eye ${ramaEye.height} m over the floor, ${(ramaEye.along / 1e3).toFixed(1)} km from the middle, looking toward the ${ramaEye.along < 0 ? 'north' : 'south'} cap`;
  },
  /** Where a point (system axes, from Rama's centre) is in its turning body axes now. */
  toBody: (x: number, y: number, z: number) => { const b = ramaBody(); return b ? toBody(b.def, x, y, z, state.t) : null; },
};

function snapshotGame(): Snapshot {
  const ss = cross.ship;
  let c: CrossSnap | null = null;
  if (ss) {
    const g = ss.goal;
    c = {
      ship: ss.snapshot(), carrier: cross.carrier?.def.id ?? null, frame: starIndex(cross.frame),
      dest: cross.dest ? starIndex(cross.dest) : null, phase: cross.phase, cruise: cross.cruise,
      bow0: { ...cross.bow0 }, wasArrived: cross.wasArrived,
      goal: !g ? null
        : cross.phase === 2 && cross.berth
          ? { kind: 'berth', name: g.name, parent: cross.berth.parent.def.id, el: { ...cross.berth.el }, cruise: g.cruise }
          : { kind: 'edge', name: g.name, mark: { ...g.pos(ss.time) }, cruise: g.cruise },
    };
  }
  const kept: BerthSnap[] = [];
  for (const [car, m] of berths) for (const [S, b] of m) kept.push({ carrier: car.def.id, star: starIndex(S), parent: b.parent.def.id, el: { ...b.el } });
  return takeSnapshot({
    t: state.t, clockLag,
    systems: systems.filter((S) => S.star).map((S) => S.star!.index),
    ship: ship.snapshot(),
    carriers: placesOf(sys.bodies.filter(isCarrier)),
    berths: kept,
    cross: c,
    auto: auto.target ? { target: isShipBody(auto.target) ? auto.target.parent!.def.id : auto.target.def.id, mode: auto.mode, legs: auto.legs, arrival: { ...auto.arrival } } : null,
    docking: docking instanceof DockPilot ? docking.station.def.id : null, // (a cradle docking is not kept: g again on load)
    surface: surface ? surface.snapshot() : null,
    visitors: sys.bodies.filter(isVisitor).map((b) => ({ id: b.def.id, name: b.def.name, el: { ...b.def.elements! }, axis: { ...b.def.spinAxis! } })),
    moved: movedRocks(sys.bodies),
    fleet: fleet.snapshot(),
    rovers: pool.snapshot(),
    view: { focus: state.focus === shipTarget ? null : state.focus.body?.def.id ?? null, dist: state.dist, yaw: state.yaw, pitch: state.pitch, orbits: state.orbits },
  });
}

/**
 * Put the game back as a snapshot has it. Throws SaveError, having changed
 * nothing that matters, if the save names a star or body that cannot be found;
 * anything thrown after that has left the game half-restored (see loadSlot).
 * Returns problems with extra sections, if any.
 */
function restoreGame(s: Snapshot, mid: { changing: boolean }): string[] {
  const get = resolveSnapshot(s, {
    ensureStar: (i) => {
      const st = catalogue.stars[i];
      if (!st || st.pc === null) throw new Error('no such star in the catalogue');
      ensureSystem(st);
    },
    find: (id) => findBody(id) ?? addBoulder(id, true) ?? addRingPiece(id, true), // a boulder or ring piece named by the save comes into the world
    setVisitors,
  });
  mid.changing = true;
  stopDocking();
  stopSurface();
  flight.on = flight.portView = false;
  held.clear();
  Object.assign(cross, { ship: null, carrier: null, off: { x: 0, y: 0, z: 0 }, phase: 0, dest: null, berth: null, status: '', wasArrived: false, frame: SOLSYS });
  setStar(null);
  state.t = s.t;
  state.warp = 0;
  sys.update(state.t);
  for (const b of applyCore(s, sys, ship, get)) remakeOrbit(b); // (and rocks moved, or moved back)
  driving = null; // (the helm is the flown ship's after a load)
  roverScript = null;
  pool.restore(s.rovers); // rovers first: those in a hold count in her load
  fleet.restore(s.fleet, ship); // the other ships, each where she was (the flown one's figures again when the economy loads)
  fleetChanged();
  lastClamp = ship.clampedTo?.def.id ?? '';
  lastRockVersion = ship.rockVersion;
  moveFromOldSites(); // a base moved since the save (SITE_MOVES): ships and rovers standing there go with it
  // Standing on generated ground: on the ground as it is made now (it is derived, not saved; a height map may still be loading, and resettles her when in).
  if (ship.landed && !usesHeightMap(ship.parent.def)) {
    const g = groundFor(ship.parent);
    if (g) ship.resettle(g);
  }
  for (const c of s.carriers) remakeOrbit(get(c.id));
  clockLag = s.clockLag;
  berths.clear();
  for (const b of s.berths) {
    const car = get(b.carrier);
    if (!berths.has(car)) berths.set(car, new Map());
    berths.get(car)!.set(sysByIndex(b.star), { parent: get(b.parent), el: { ...b.el } });
  }
  if (s.cross) {
    const c = s.cross, ss = Starship.fromSnapshot(c.ship);
    cross.ship = ss;
    cross.carrier = c.carrier ? get(c.carrier) : null;
    cross.frame = sysByIndex(c.frame);
    ss.gravity = gravityIn(cross.frame);
    cross.phase = c.phase;
    cross.dest = c.phase > 0 ? sysByIndex(c.dest) : null;
    cross.cruise = c.cruise;
    cross.bow0 = { ...c.bow0 };
    cross.wasArrived = c.wasArrived;
    setStar(cross.dest?.star ?? null);
    const g = c.goal;
    if (g?.kind === 'edge') ss.resumeGoal(edgeGoal(g.name, { ...g.mark }, g.cruise));
    else if (g?.kind === 'berth') {
      cross.berth = { parent: get(g.parent), el: { ...g.el } };
      ss.resumeGoal(berthGoal(ss, g.name, cross.berth, g.cruise));
    }
    ss.to(anchorPos(), gapV);
    cross.off = { x: -gapV.x, y: -gapV.y, z: -gapV.z };
  }
  Object.assign(auto, s.auto
    ? { target: get(s.auto.target), mode: s.auto.mode, legs: s.auto.legs, arrival: { ...s.auto.arrival }, status: 'Plotting…' }
    : { target: null, legs: 0, status: 'No destination set' });
  // Bound for one of your own ships coasting on her rails: her stand-in again (saved as the body she orbits).
  const meetId = s.auto?.arrival.ship, meetFs = meetId ? fleet.byId(meetId) : undefined;
  if (auto.target && meetFs) {
    const g = shipGoal(fleet, meetFs);
    if (g.kind === 'orbit' && g.body.parent === auto.target) auto.target = g.body;
  }
  listDestinations();
  const st = s.docking ? get(s.docking) : null;
  // The landing autopilot carries on where it was (or, failing that, the pilot has her).
  const sp = s.surface;
  if (sp && !ship.crashed && !cross.ship && sp.body === ship.parent.def.id) {
    try {
      surface = SurfacePilot.restore(ship, surfOf(ship.parent), sp);
    } catch {
      surface = null;
    }
  }
  lastTouchdown = -Infinity;
  if (st && !ship.docked && !ship.crashed && !cross.ship && st.parent === ship.parent) startDocking(st);
  else if (surface) flight.on = false;
  else if (ship.free && !ship.docked && !ship.crashed) flight.on = true; // drifting under real forces: the pilot has her
  state.focus = s.view.focus ? targets.find((t) => t.body === get(s.view.focus!)) ?? shipTarget : shipTarget;
  Object.assign(state, { dist: s.view.dist, yaw: s.view.yaw, pitch: s.view.pitch, orbits: s.view.orbits });
  attitudeSet = true; // keep the attitude she was saved with
  wasFlying = ship.nodes.length > 0 || !!ship.burn || !!auto.target;
  trajectoryKey = '';
  placeShip();
  const o = cross.ship ? cross.frame.origin : here().origin, p = cross.ship ? cross.ship.pos : vec3();
  sky.viewFrom(o.x + p.x, o.y + p.y, o.z + p.z);
  wasDocked = !!ship.docked;
  wasLanded = !!ship.landed;
  wasAway = !!cross.ship;
  return defaultSections.load(s.sections);
}

/** Start the page again, with a message for after (the only safe way out of a half-made load, and how a new game begins). */
function reloadWith(note: string) {
  leaving = true;
  try {
    sessionStorage.setItem(NOTE_KEY, note);
  } catch {
    // no message, then
  }
  location.reload();
}

const SLOT_NAME = { auto: 'autosave', quick: 'quick-save' };
/** Load a slot. On failure the bad save is set aside under space.save.bad; returns whether it loaded. */
function loadSlot(slot: Slot): boolean {
  const mid = { changing: false };
  let s: Snapshot | null = null;
  try {
    s = saves.read(slot);
    if (!s) return say(`No ${SLOT_NAME[slot]} to load`), false;
    const problems = restoreGame(s, mid);
    const when = new Date(s.savedAt).toLocaleString();
    say(`Loaded ${SLOT_NAME[slot]} of ${when}. Time warp x1${problems.length ? `. Not restored: ${problems.join('; ')}` : ''}`, 8000);
    lastAutosave = performance.now();
    return true;
  } catch (e) {
    const why = e instanceof SaveError ? e.message : `restore failed: ${(e as Error).message}`;
    console.error('Save would not load', e);
    saves.setAside(slot, why);
    if (mid.changing) reloadWith(`The ${SLOT_NAME[slot]} would not load (${why}); it was kept as space.save.bad`);
    else say(`The ${SLOT_NAME[slot]} would not load (${why}); kept as space.save.bad`, 10000);
    return false;
  }
}

/** Load a save from a named slot or a file (src/ui/saves.ts). Nothing is set aside on failure: it is not in a slot. */
function loadSnapshot(s: Snapshot, what: string): boolean {
  const mid = { changing: false };
  try {
    const problems = restoreGame(s, mid);
    say(`Loaded ${what}, saved ${new Date(s.savedAt).toLocaleString()}. Time warp x1${problems.length ? `. Not restored: ${problems.join('; ')}` : ''}`, 8000);
    autosave(); // a reload carries on from here
    return true;
  } catch (e) {
    const why = e instanceof SaveError ? e.message : `restore failed: ${(e as Error).message}`;
    console.error('Save would not load', e);
    if (mid.changing) reloadWith(`${what} would not load (${why})`);
    else say(`${what} would not load (${why})`, 10000);
    return false;
  }
}

function saveTo(slot: Slot): boolean {
  if (leaving) return false;
  const err = saves.write(slot, snapshotGame());
  if (err) say(`Not saved: ${err}`);
  return !err;
}

/** Whether an autosave now would be one worth going back to. */
const goodToSave = () => !ship.crashed && !gripNote() && !(ship.nextEvent.kind === 'impact' && !cross.ship && !ship.docked && !ship.landed && !surface);
function autosave() {
  lastAutosave = performance.now();
  if (goodToSave()) saveTo('auto');
}
function quickSave() {
  if (ship.crashed) return say(fleet.anySound() ? 'Wrecked: take command of another ship first (6), then save' : 'Wrecked: nothing worth saving. Load a save or start a new game');
  const grip = gripNote();
  if (grip) return say(grip, 7000);
  if (saveTo('quick')) say('Quick-saved');
}
function newGame() {
  saves.clear();
  reloadWith('New game');
}
/** Each frame: autosave when it is time, or when something has just happened. */
function saveTick() {
  const docked = !!ship.docked, isAway = !!cross.ship, landed = !!ship.landed;
  if (docked && !wasDocked) { // just docked: what is owed for wrecked hired ships is taken here
    const owed = fleet.settleAtDock(ship.docked!.station);
    if (owed.length) { fleetChanged(); say(owed.join('. '), 10000); }
  }
  if (docked !== wasDocked || isAway !== wasAway || landed !== wasLanded || performance.now() - lastAutosave > AUTOSAVE_MS) autosave();
  wasDocked = docked;
  if (!gripNote()) wasLanded = landed; // (off the rock for a change of grip: the autosave waits for her to clamp on again)
  wasAway = isAway;
  saveUi.update(ship.crashed, wreckWhat(), ship.crashed ? fleet.rescue() : []);
}
/** How the flown ship was wrecked, in words. */
function wreckWhat(): string {
  return ship.wreckedOn ? (isAirWreck(ship.wreckedOn) ? ship.wreckedOn[0].toUpperCase() + ship.wreckedOn.slice(1) : `Wrecked in collision with ${ship.wreckedOn}`) : `Crashed into ${ship.parent.def.name}${ship.touchdown?.kind === 'crash' ? `: ${ship.touchdown.reason}` : ''}`;
}
const saveUi = createSaveUi({
  quickSave,
  quickLoad: () => void loadSlot('quick'),
  loadLast: () => {
    for (const slot of saves.newest()) if (loadSlot(slot)) return;
  },
  newGame,
  canLoad: () => saves.has('auto') || saves.has('quick'),
  snapshot: () => (ship.crashed ? 'Wrecked: nothing worth saving. Take command of another ship (6), or load a save' : gripNote() ?? snapshotGame()),
  nameOf: (id) => findBody(id)?.def.name ?? id,
  load: loadSnapshot,
  loadSlot: (slot) => void loadSlot(slot),
  slotText: (slot) => saves.raw(slot),
  say,
  // Named saves in IndexedDB (room for many; never crowding the autosave out of localStorage), else localStorage.
  named: new NamedSaves(idbBackend() ?? kvBackend((() => { try { localStorage.getItem(NOTE_KEY); return localStorage; } catch { return memoryStore(); } })())),
  switchTo: (i) => void switchShip(i),
  fleet: () => fleetPanel.toggle(),
});
addEventListener('pagehide', () => leaving || autosave());
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && !leaving && autosave());
{
  // On opening the page, carry on from the newest save there is.
  let note: string | null = null;
  try {
    note = sessionStorage.getItem(NOTE_KEY);
    sessionStorage.removeItem(NOTE_KEY);
  } catch {
    // none
  }
  const failed: string[] = [];
  let resumed = '';
  for (const slot of saves.newest()) {
    if (loadSlot(slot)) {
      resumed = flight.note.replace(/^Loaded /, '');
      break;
    }
    if (leaving) break; // reloading
    failed.push(flight.note);
  }
  if (note) failed.unshift(note);
  if (!leaving) {
    const parts = [...failed, resumed ? `Resumed from your last save: ${resumed}` : failed.length ? 'Starting fresh' : ''];
    const text = parts.filter(Boolean).join('. ');
    if (text) say(text, 12000);
  }
}

// A purse top-up for trying things out: open the page with ?credits=100000 to add that much, once.
{
  const url = new URL(location.href), gift = Number(url.searchParams.get('credits'));
  if (url.searchParams.has('credits')) {
    url.searchParams.delete('credits');
    history.replaceState(null, '', url); // so a reload does not pay out again
    if (gift > 0 && Number.isFinite(gift)) {
      econ.account.credits += Math.round(gift);
      saveTo('auto');
      say(`${fmtCr(Math.round(gift))} added to the purse: now ${fmtCr(econ.account.credits)}`, 12000);
    }
  }
}

// The visitor: open the page with ?rama to bring Rama in from interstellar space (once; the address is tidied).
{
  const url = new URL(location.href);
  if (url.searchParams.has('rama')) {
    url.searchParams.delete('rama');
    history.replaceState(null, '', url);
    const note = createRama();
    saveTo('auto');
    say(`Observatories report a large object on an unbound orbit: Rama. ${note}. It is under Visitors in the Go to menu`, 15000);
  }
}

renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  saveTick();

  // state.warp is what the player asked for. The rate actually used eases down
  // ahead of an ignition and is capped during a burn, then comes back by itself.
  const warp = Math.min(state.warp, warpLimit());
  const tBefore = state.t;
  if (!state.paused && !surfaceHoldsTime()) state.t += dt * WARPS[warp]; // (landing: held while the ground loads)
  sys.update(state.t);
  stepCrossing(tBefore, state.t - tBefore);
  trafficTick(); // other ships' departures and arrivals move the markets
  npcHoldTick(); // beside another ship: keep with her
  combatTick(); // weapons: the fight up to now, its heat into her store (sim/combat.ts)
  const ringPre = ringSnap(); // where she starts this frame, for the ring pieces she may meet on the way (ringHitTick)
  shipHitSnap(); // and for the ships she may meet (shipHitTick)
  if (docking) {
    if (docking.flyTo(state.t)) {
      state.warp = 0;
      if (docking instanceof CradlePilot) {
        // Latched: the fleet flies her host now, the pinnace aboard (sim/fleet.ts cradleContact).
        const pin = cradlePin;
        docking = null;
        afterSwitch();
        say(`${pin} latched onto ${fleet.current.name}'s cradle: aboard ${fleet.current.name}`, 7000);
      } else say(dockedNote());
    }
    if (docking?.stuck) {
      // Her tanks ran dry, or her thrusters or port failed, on the way in: the pilot gives her back, saying why.
      const why = docking.stuck;
      stopDocking('');
      state.warp = 0;
      say(why, 10000);
    }
    if (docking?.phase === 'docked' || ship.crashed) docking = null;
  } else if (surface) {
    surfaceTick(); // the landing autopilot has her
  } else if (pairPilot) {
    pairTick(); // the rock's autopilot has the pair
  } else if (ringPilot) {
    ringTick(); // the ring orbit autopilot has her
  } else if (giantPilot) {
    giantTick(); // the free-air autopilot has her
  } else if (habPilot) {
    if (habPilot.flyTo(state.t)) {
      state.warp = 0;
      say(habPilot.result === 'out' ? habPilot.status : `${habPilot.result === 'landed' ? 'Down' : 'Lost'}: ${habPilot.status}`, 8000);
      habPilot = null;
    }
  } else if (gig.flying()) {
    gig.tick(); // a gig under way (src/gigflight.ts): her own flight on her own grid; the cockpit follows her
  } else if (clampPilot || clampHold || shipDockPilot) {
    clampTick(); // the boarding clamp: its autopilot, or riding the ship she holds (stage P3)
  } else {
    fly();
    ship.advance(state.t);
  }
  airTick(); // fittings the air has torn off
  keepOutTick(); // a tender inside a station's torch keep-out flies wet
  grappleTick(); // a rock clamped or let go, or pushed: drive, tanks and the rock's orbit
  boardTick(); // the boarding clamp by hand, and a boarding under way
  fleetTick(); // the other ships move on; a pinnace may meet a cradle
  prizeTick(); // prizes sailing under prize crews; tows handed over on docking
  roverTick(); // rovers out on the ground: the driven one by her controls, the rest by their own drive-to or parked
  wingTest.tick(); // a winged test craft (space.wings), on her own grid
  damageTick(); // cargo spilled by hits; heat news
  ventTick(); // her venting's push, each game hour (sim/debris.ts ventImpulse)
  shipHullTick(); // her hull as stations and ships meet it: her class's, with any ships on her cradles
  // Structure is solid: check the ship against any station it shares an orbit with.
  if (!ship.docked && !ship.crashed && !ship.landed && !ship.habLanded && !docking) {
    for (const st of visitors.length ? [...stations, ...visitors] : stations) {
      const hit = st.parent === ship.parent ? collide(ship, st) : null;
      if (!hit) continue;
      stationStruck(st, hit); // her jolt; a scrape or dent on the hub (render/damagefx.ts)
      if (hit.wrecked) say(`WRECKED on ${st.def.name}`);
      else if (hit.damage > 0) {
        const worst = Object.entries(hit.parts ?? {}).filter(([p]) => p !== 'structure').sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0];
        say(`COLLISION ${hit.speed.toFixed(1)} m/s: hull ${(ship.hull * 100).toFixed(0)}%${worst && isSubId(worst[0]) ? `, ${SUB_NAMES[worst[0]].toLowerCase()} ${Math.round(ship.parts[worst[0]] * 100)}%` : ''}`);
      }
      else say('Scraped the station');
      if (hit.wrecked) {
        stopDocking();
        flight.on = false;
        auto.target = null;
      } else if (!flight.on) setFlight(true); // knocked off its orbit: the pilot has the ship
    }
  }
  shipHitTick(); // other ships' hulls: NPCs, hulks, her own fleet (sim/shiphit.ts)
  ringHitTick(ringPre); // Saturn's ring pieces: what she swept and struck this frame (sim/ringhit.ts)
  // (the docking display reads off the port she is bound for or has booked, not whichever is nearest: sim/portchoice.ts)
  const near0 = ship.free || ship.docked ? nearStation() : null;
  const nearPort = near0 && !ship.docked ? targetPort(near0.station) : null;
  const near = nearPort ? approach(ship, near0!.station, nearPort.port) : near0;
  if (near && ship.free && !docking && near.range < 50) {
    const hit = contact(ship, near.station);
    const pads = grappleDockRefusal(ship);
    if (hit === 'docked') say(dockedNote()); else if (hit === 'bumped') say(pads ? `HARD CONTACT: ${pads}` : near.turnError > 0.5 ? 'HARD CONTACT: not turning with it (t: attitude hold matches its roll)' : 'HARD CONTACT');
  }
  // Attitude hold near a spinning body matches its roll (hold attitude in its turning frame), so the ports stay lined up.
  // Into Rama's air through the passage: from here she flies in its frame, with its air (sim/spinhab.ts).
  const rama = ramaBody();
  if (rama && ship.free && !ship.habitat && ship.parent === rama.parent && !ship.crashed) {
    const c = rama.relPos;
    if (within(rama.def, { x: ship.r.x - c.x, y: ship.r.y - c.y, z: ship.r.z - c.z }, ENTER)) {
      ship.enterHabitat(rama);
      say(`Inside ${rama.def.name}: its air turns with it. Down is away from the axis`, 7000);
    }
  }
  if (!docking) {
    const spinning = ship.habitat ?? (near && !ship.docked && isVisitor(near.station) && near.range < 20e3 ? near.station : null);
    ship.matchSpin = spinning ? spinVector(spinning.def) : null;
  }
  // The port view is for the approach: it goes off on latching, and, if it came on by itself, on drawing away from the station
  // or when the pilot is no longer flying her.
  if (flight.portView) {
    if (ship.docked && !portWasDocked) flight.portView = false;
    else if (flight.portAuto && !ship.docked && (!near || near.range > 6000 || ship.landed || (!flight.on && !docking))) flight.portView = false;
    if (!flight.portView) flight.lights = flight.portAuto = false;
  }
  portWasDocked = !!ship.docked;
  // The "Go to" menu leads with wherever the ship now is: redo it when she comes under another world, or into another system.
  {
    let t = ship.parent;
    while (t.parent && t.parent.def.kind !== 'star') t = t.parent;
    // (and when one of your ships moves, comes or goes, or her cradle fills or empties: her line in the menu says where she is)
    const key = `${here().name}/${t.def.id}/${cross.ship ? 1 : 0}/${fleet.active}:${fleet.ships.map((fs) => `${fs.id} ${fs.name} ${fleet.where(fs)} ${fs.carriedBy ?? ''}`).join('|')}`;
    if (key !== menuFor) {
      menuFor = key;
      listDestinations();
    }
  }
  autopilotTick();
  boulderTick(); // boulders near her into the world, far ones out; a hop to one
  tradeUi.update(); // opens on docking, closes on undocking
  fleetPanel.update();
  contactsPanel.update();
  combatPanel.update();
  controlsTick(performance.now());
  portChoiceTick(performance.now());
  underPanel.tick(performance.now()); // the under-the-ice panel (ui/undersea.ts)
  // When a flight plan is finished (arrived, given up, or the last burn done), drop back to real time.
  const flying = ship.nodes.length > 0 || !!ship.burn || !!auto.target || !!surface;
  if (wasFlying && !flying) state.warp = 0;
  wasFlying = flying;
  placeShip();
  placeFloatTargets(); // the floating stations' centres now (focus and labels)
  syncFleet(); // the ships not flown, where they are now
  syncRovers(); // rovers out on the ground: models placed and posed
  oceanTick(); // a smack in the water and the bells (docs/oceans.md O1-O2; grey placeholders)
  updateSurface(dt); // landing figures, touchdown news, legs
  miningTick(); // ore dug since last frame
  harvestTick(); // a whaler's ring ice taken in since last frame
  updatePatch(); // the close-up ground under a low ship

  // A lone node left unarmed until its time has passed moves on to the next
  // orbit. A longer plan that has gone stale is dropped.
  if (ship.node && !ship.armed && !ship.burn && ship.burnStart() < state.t) {
    const o = ship.flightOrbit();
    if (ship.nodes.length === 1 && o.el.e < 1) ship.node.t += period(o.el.a, o.parent.def.mu);
    else ship.nodes = [];
    auto.target = null;
  }
  refreshTrajectory();

  // Camera position in the system frame, float64.
  const f = state.focus;
  // Low over a surface or landed, yaw and pitch are taken in the ground's east-north-up axes at the ship (pitch 0 is
  // level with the horizon); elsewhere in the system's. Changed over without a jump.
  const fRover = roverFocused();
  roverCamera(dt); // driving: the eye eases round behind her
  gigChase(dt, WARPS[Math.min(state.warp, warpLimit())]); // a gig under way: the eye eases round behind her
  smackChase(dt, WARPS[Math.min(state.warp, warpLimit())]); // at a smack's helm: the eye eases round behind her
  // (In a giant's deep air too: no ground, but a horizon to keep level.)
  // A craft in the air that is not the flown ship (the test gig, src/wingtest.ts): her own ground's axes.
  const fCraft = !fRover && !cross.ship ? craftFocused() : null;
  const wAxes = !fRover && !cross.ship ? wellAxesFocused() : null; // on the smack or the bell: the well's east-north-up
  const gAxes = wAxes ? wAxes : fRover ? roverAxes(fRover) : fCraft ? groundAxesAt(fCraft.body, fCraft.r)
    : f === shipTarget && (sread || ship.landed || inDeepAir()) && !ship.habitat ? groundAxes() : null;
  if (!!gAxes !== !!viewAxes) {
    const d = viewDir(state.yaw, state.pitch, viewAxes ?? gAxes);
    const a = gAxes ?? null;
    const [x, y, z] = a ? [dot3(d, a.e), dot3(d, a.n), dot3(d, a.u)] : [d.x, d.y, d.z];
    state.yaw = Math.atan2(y, x);
    state.pitch = Math.asin(Math.max(-1, Math.min(1, z)));
  }
  viewAxes = gAxes;
  if (underLook && wAxes) {
    state.pitch = underLook.pitch;
    if (underLook.chase) { const h = under.helm(); if (h) { const fw = qrotate(h.s.q, vec3(1, 0, 0), vec3()); state.yaw = chaseYaw((Math.atan2(fw.x, fw.y) * 180) / Math.PI); } }
    underLook = null;
  }
  if (wingLook && fCraft && gAxes) {
    // Behind her (yaw in her ground's east-north plane, from her heading) and 12 deg above her: sim/viewground.ts chaseYaw.
    state.yaw = chaseYaw(fCraft.heading);
    state.pitch = (12 * Math.PI) / 180;
    wingLook = false;
  }
  const od = viewDir(state.yaw, state.pitch, gAxes);
  const ox = state.dist * od.x, oy = state.dist * od.y, oz = state.dist * od.z;
  const ox0 = f.pos.x + ox, oy0 = f.pos.y + oy, oz0 = f.pos.z + oz;
  let cx = ox0, cy = oy0, cz = oz0;
  if (flight.portView) {
    // Eye just ahead of the docking collar, looking straight out along the port's axis.
    camera.quaternion.set(ship.q[0], ship.q[1], ship.q[2], ship.q[3]);
    const SP = ship.port ?? SHIP_PORT;
    portEye.set(SP.pos.x + 0.6, SP.pos.y, SP.pos.z).applyQuaternion(camera.quaternion);
    cx = shipTarget.pos.x + portEye.x; cy = shipTarget.pos.y + portEye.y; cz = shipTarget.pos.z + portEye.z;
    camera.quaternion.multiply(PORT_LOOK);
  } else if (ramaEye.on && ramaBody() && !cross.ship) {
    // Debug (space.rama.eyeInside): inside Rama, turning with its floor, looking along the axis.
    const b = ramaBody()!, a = FIRST_BAND_MID, rho = RAMA_FLOOR - ramaEye.height, t = state.t;
    const at = fromBody(b.def, rho * Math.cos(a), rho * Math.sin(a), ramaEye.along, t);
    const ahead = fromBody(b.def, (rho - 600) * Math.cos(a), (rho - 600) * Math.sin(a), ramaEye.along + (ramaEye.along < 0 ? 8000 : -8000), t);
    const upv = fromBody(b.def, -Math.cos(a), -Math.sin(a), 0, t); // toward the axis
    cx = b.pos.x + at.x; cy = b.pos.y + at.y; cz = b.pos.z + at.z;
    camera.up.set(upv.x, upv.y, upv.z);
    camera.lookAt(ahead.x - at.x, ahead.y - at.y, ahead.z - at.z);
  } else if (oceanEye && !cross.ship && wellFrameNow(oceanEye.well)) {
    // Framed views under the ice (space.ocean.view): an eye fixed in the well's frame, or riding under the bell.
    const w = oceanEye.well;
    const bz = oceanEye.bell && oceanRun.bellOf === w.id ? w.shell - bellNow(w, bellFor(w), state.t).z : 0;
    const e = fromWellFrame(w, vec3(oceanEye.eye.x, oceanEye.eye.y, oceanEye.eye.z + bz))!;
    const l = fromWellFrame(w, vec3(oceanEye.look.x, oceanEye.look.y, oceanEye.look.z + bz))!;
    cx = e.x; cy = e.y; cz = e.z;
    const fr = wellFrameNow(w)!.fr;
    camera.up.set(fr.up.x, fr.up.y, fr.up.z);
    camera.lookAt(l.x - cx, l.y - cy, l.z - cz);
  } else if (giantEye && floatMarks.get(giantEye.id)?.frame && !cross.ship) {
    // Showcase views of a floating station (space.giant.view): an eye fixed in its frame, carried with it on the wind.
    const fr = floatMarks.get(giantEye.id)!.frame!, b = sys.get(floats.find((x) => x.def.id === giantEye!.id)!.body);
    const W = (p: Vec3) => ({
      x: b.pos.x + fr.origin.x + fr.east.x * p.x + fr.north.x * p.y + fr.up.x * p.z,
      y: b.pos.y + fr.origin.y + fr.east.y * p.x + fr.north.y * p.y + fr.up.y * p.z,
      z: b.pos.z + fr.origin.z + fr.east.z * p.x + fr.north.z * p.y + fr.up.z * p.z,
    });
    let e = W(giantEye.eye), l = W(giantEye.look);
    if (giantEye.track) {
      // The tender view: her base on the deck (or the pad), in the station's axes; the eye 95 m out beyond her, 9 m up.
      let hx = giantEye.eye.x, hy = giantEye.eye.y, hz = giantEye.eye.z;
      if (ship.landed?.deck === giantEye.id) {
        const d = { x: shipTarget.pos.x - b.pos.x - fr.origin.x, y: shipTarget.pos.y - b.pos.y - fr.origin.y, z: shipTarget.pos.z - b.pos.z - fr.origin.z };
        hx = d.x * fr.east.x + d.y * fr.east.y + d.z * fr.east.z;
        hy = d.x * fr.north.x + d.y * fr.north.y + d.z * fr.north.z;
        hz = d.x * fr.up.x + d.y * fr.up.y + d.z * fr.up.z - ship.gearNow.foot;
      }
      const m = Math.hypot(hx, hy) || 1, ox = hx / m, oy = hy / m;
      e = W(vec3(hx + ox * 95 - oy * 30, hy + oy * 95 + ox * 30, hz + 9));
      l = W(vec3(hx - ox * 20, hy - oy * 20, hz + 38));
    }
    cx = e.x; cy = e.y; cz = e.z;
    camera.up.set(fr.up.x, fr.up.y, fr.up.z);
    camera.lookAt(l.x - cx, l.y - cy, l.z - cz);
  } else if (closeUp.eye && f === shipTarget && (ship.landed || sread)) {
    // Debug (space.surface.eye): a few metres over the ground beside the ship, looking at her.
    const b = ship.parent;
    const q = eyeOnGround()!;
    // The drawn ground: the patch's, or within a heritage site's disc the physics' own (render/heritage.ts draws that).
    const drawn = closeUp.patch && closeUp.body === b && !inHeritageDisc(b.def.id, q.lat, q.lon) ? closeUp.patch.shape.radiusAt(q.lat, q.lon) : NaN;
    const gr = Number.isFinite(drawn) ? drawn : groundFor(b)?.(q.lat, q.lon) ?? b.def.radius;
    const fr = pointFrame(b, q.lat, q.lon, gr + closeUp.eye.height, state.t);
    cx = b.pos.x + fr.origin.x; cy = b.pos.y + fr.origin.y; cz = b.pos.z + fr.origin.z;
    camera.up.set(fr.up.x, fr.up.y, fr.up.z);
    const lk = closeUp.eye.look;
    if (lk) {
      const lf = pointFrame(b, lk.lat, lk.lon, (groundFor(b)?.(lk.lat, lk.lon) ?? b.def.radius) + lk.up, state.t);
      camera.lookAt(b.pos.x + lf.origin.x - cx, b.pos.y + lf.origin.y - cy, b.pos.z + lf.origin.z - cz);
    } else camera.lookAt(shipTarget.pos.x - cx, shipTarget.pos.y - cy, shipTarget.pos.z - cz);
  } else {
    // Low over a surface, or standing on one, the horizon is kept level: "up" is away from the ground.
    const rl = Math.hypot(ship.r.x, ship.r.y, ship.r.z);
    const hab = ship.habitat;
    if (f === shipTarget && hab) {
      // Inside Rama "up" is toward its axis.
      const a = axial(hab.def, { x: ship.r.x - hab.relPos.x, y: ship.r.y - hab.relPos.y, z: ship.r.z - hab.relPos.z });
      camera.up.set(-a.out.x, -a.out.y, -a.out.z);
    } else if (f === shipTarget && (sread || ship.landed || inDeepAir()) && rl > 0) camera.up.set(ship.r.x / rl, ship.r.y / rl, ship.r.z / rl);
    else if ((fRover || fCraft) && gAxes) camera.up.set(gAxes.u.x, gAxes.u.y, gAxes.u.z);
    else camera.up.set(0, 0, 1);
    // Near the ground (landed or low), the eye is kept at least 2 m over it: never under the drawn ground.
    if ((f === shipTarget && (sread || ship.landed) && !hab) || (fRover && roverBody(fRover)) || (fCraft && !airOf(fCraft.body.def)?.bottomless)) {
      const b = fRover ? roverBody(fRover)! : fCraft ? fCraft.body : ship.parent;
      const rx = cx - b.pos.x, ry = cy - b.pos.y, rz = cz - b.pos.z, rc = Math.hypot(rx, ry, rz);
      if (rc < b.def.radius + 50e3) {
        const q = latLon(inertialToFixed(b, state.t, vec3(rx, ry, rz)).r);
        const drawn = closeUp.patch && closeUp.body === b ? closeUp.patch.shape.radiusAt(q.lat, q.lon) : NaN;
        const gr = Number.isFinite(drawn) ? drawn : eyeFloor(groundFor(surfOf(b)), b.def, q.lat, q.lon);
        if (rc < gr + 2) {
          const k = (gr + 2) / rc;
          cx = b.pos.x + rx * k; cy = b.pos.y + ry * k; cz = b.pos.z + rz * k;
        }
      }
    }
    // Following something in a well's water: the eye kept out of the ice, "up" the well's up.
    const ow = (f === oceanRun.views.smack?.target && oceanRun.smack?.well) || (f === oceanRun.views.bell?.target && oceanRun.bellOf ? wells.get(oceanRun.bellOf) : null);
    if (ow) {
      const fp = toWellFrame(ow, f.pos.x, f.pos.y, f.pos.z), ep = toWellFrame(ow, cx, cy, cz);
      if (fp && ep) {
        const e = fromWellFrame(ow, eyeInWater(ow, fp, ep))!;
        cx = e.x; cy = e.y; cz = e.z;
        const fr = wellFrameNow(ow)!.fr;
        camera.up.set(fr.up.x, fr.up.y, fr.up.z);
      }
    }
    camera.lookAt(f.pos.x - cx, f.pos.y - cy, f.pos.z - cz);
  }
  // A real jolt shakes the eye (docs/damage-visuals.md D3): port view, hand control, or close on her.
  if (shakeWanted()) {
    const sh = shakeAt(lastJolt, state.t);
    if (sh.dx || sh.dy || sh.dz || sh.pitch || sh.yaw || sh.roll) {
      _fxS.set(sh.dx, sh.dy, sh.dz).applyQuaternion(camera.quaternion);
      cx += _fxS.x; cy += _fxS.y; cz += _fxS.z;
      camera.rotateX(sh.pitch); camera.rotateY(sh.yaw); camera.rotateZ(sh.roll);
    }
  }
  camera.updateMatrixWorld();
  camPos.x = cx; camPos.y = cy; camPos.z = cz; // (the rovers' level of detail, next frame)
  /** The eye is in a well's water, shaft or hall: the underwater scene is drawn instead (render/underwater.ts). */
  const inWater = cross.ship || starMap.open ? null : wellAround(cx, cy, cz);

  // Subtract in float64, and only then hand the (now small) numbers to the GPU.
  for (const v of views) {
    const p = v.target.pos;
    v.object.position.set(p.x - cx, p.y - cy, p.z - cz);
    const b = v.target.body;
    if (v.spin && b) {
      // Which way it faces (sim/orient.ts: the Earth's true turning, IAU models, moons' locked faces), drawn as
      // Rz(node) Rx(tilt) on the group and the spin on the globe, the same axes the physics uses (sim/surface.ts bodyFrame).
      const e = eulerOf(bodyAxes(b, state.t));
      v.object.rotation.set(e.tilt, 0, e.node, 'ZXY');
      v.spin.rotation.y = e.spin;
    }
    // A comet's orbit changes (Jupiter, its own outgassing; sim/comets.ts), and so does a body's on a theory (the Moon's
    // node and perigee turn, sim/ephemeris.ts): redraw its line from its current elements now and then.
    const lineEvery = b?.def.kind === 'comet' ? 30 * 86400 : b?.def.elements?.eph ? Math.max(b.def.elements.eph.refresh, 86400) : 0;
    if (lineEvery && state.orbits && !(Math.abs(state.t - (cometLineAt.get(b!) ?? -Infinity)) < lineEvery)) {
      cometLineAt.set(b!, state.t);
      remakeOrbit(b!);
    }
    if (v.orbit) v.orbit.visible = state.orbits;
    if (b?.def.kind === 'station') {
      spinStation(v.object, b, state.t);
    } else if (b?.def.kind === 'visitor') {
      spinRama(v.object, b.def, state.t);
      const close = Math.hypot(b.pos.x - cx, b.pos.y - cy, b.pos.z - cz) < RAMA_REACH + 5000;
      // The inside is made when the eye (or the ship) first comes near enough to see into it.
      const inside = close || ship.habitat === b ? buildRamaInterior(v.object, import.meta.env.BASE_URL) : v.object.getObjectByName('interior');
      if (inside) inside.visible = close;
    }
  }
  placeWorld(cx, cy, cz);
  // In a giant's deep air (or on its station's deck) her orbit line is no orbit: hidden (it drew as a line across the horizon).
  if (inDeepAir() || (ship.landed?.deck && airOf(ship.parent.def)?.bottomless)) {
    for (const { line } of trajectory) line.visible = false;
    liveLine.visible = false;
  }
  {
    const airBody = cross.ship ? null : airAround(cx, cy, cz), starK = here().star ? starTemperature(here().star!) ?? 5772 : 5772;
    airSky.update({ x: cx, y: cy, z: cz }, airBody, sunLight.position, sunRaw / 3.2, starK, airBody ? bandAt(airBody, cx, cy, cz) : null, state.t);
    // The direct sunlight left at the eye (the cloud toward the sun; the ground once the sun has set).
    sunVeil = airSky.sunVeil;
    sunLight.intensity = sunRaw * sunVeil;
    sunLight.color.setRGB(airSky.sunTint[0], airSky.sunTint[1], airSky.sunTint[2], THREE.LinearSRGBColorSpace); // reddened by the air it crosses
    // The air's haze on the ground under a thick air (render/groundcover.ts): from the sky's own figures.
    const a = airSky.last;
    setHaze(layerOn.haze && airBody && a.drawn && hazedGround(airBody.def) ? hazeFigures(airBody.def, a.heightKm * 1e3, a.muSun, a.gain, starK) : null, sunLight.position);
    veilSky(cx, cy, cz, cross.ship ? null : airBody, starK);
    // The floating stations' own lights at night, and lightning below, on their structure (render/aerostat.ts).
    {
      // Night by the sun's height (under a ceiling the day is dim, not night: no lamp light thrown on the structure then,
      // which by day drew it flat and white). A flash lights it in the decks' own flash units (render/clouddecks.ts), a
      // fraction of that by day.
      const a = airSky.last, night = a.drawn ? Math.max(0, Math.min(1, (0.05 - a.muSun) / 0.1)) : 0;
      const day = sunRaw / 3.2, flashLight = DECK_SHEETS.flashGain * 0.5 * a.gain;
      setAerostatNight(FLOAT_NIGHT.fill * night * day, FLOAT_NIGHT.flash * airSky.sheets.last.flash * flashLight * (0.15 + 0.85 * night));
    }
    // Among a world's cloud decks (render/clouddecks.ts) its globe is not drawn: its picture is the cloud tops seen from
    // space, a shell at the 1 bar level that would stand between the eye and the decks below (restored by veilSky).
    if (airBody && airSky.sheets.last.drawn > 0) {
      const o = viewOfBody.get(airBody)?.object;
      if (o?.visible) { o.visible = false; veiled.push(o); }
    }
  }
  {
    const [r, g, bl] = airSky.skylight, m = Math.max(r, g, bl);
    skyLight.intensity = m > 0 ? sunRaw * m : 0;
    if (m > 0) skyLight.color.setRGB(r / m, g / m, bl / m, THREE.LinearSRGBColorSpace);
  }
  updatePlanetshine(cx, cy, cz);
  trafficView.update(state.t, { x: cx, y: cy, z: cz }, f.pos, state.dist, inSol() && !starMap.open, camera); // other ships: glints, and who is labelled
  drawCombat({ x: cx, y: cy, z: cz }); // beams, tracers, drones, strikes (render/combat.ts)
  // Inside Rama the Sun is behind 100 m of hull: no globe or glare showing through it.
  {
    const rb = ramaBody();
    const eyeIn = !!rb && (ramaEye.on || within(rb.def, { x: cx - rb.pos.x, y: cy - rb.pos.y, z: cz - rb.pos.z }, EYE_IN));
    if (eyeIn) viewOfBody.get(here().root)!.object.visible = false;
  }
  updateRocks(); // the rocks near the eye, on the patch just placed
  updateRingNear(cx, cy, cz); // Saturn's ring pieces round the eye, when it is near the ring plane
  updateSkins((b) => viewOfBody.get(b)!.object);
  // The lamps stay in the scene and are dimmed to nothing when off; on, fx dims them as the lit station comes close.
  fx.floods(lamps, flight.lights, near ? near.range : Infinity, FLOOD_POWER, dt);
  for (const lens of lenses) lens.visible = flight.lights;
  // The carriers' drives (render/plume.ts), lit while the one being ridden accelerates.
  for (const v of views) {
    const b = v.target.body;
    if (b?.def.kind === 'station' && isCarrier(b)) carrierDrive(v.object).update(dt, b === cross.carrier && cross.ship ? cross.ship.throttle : 0, camera);
  }

  // Ship attitude. It holds whatever attitude it has (as a real ship would),
  // except that the flight computer swings the nose onto a burn that is firing or imminent.
  const planned = ship.burn?.dir ?? (ship.armed && ship.burnStart() - state.t < 90 ? ship.burnDirection(burnDir) : null);
  if ((planned && !flight.on && !ship.docked && !ship.landed) || !attitudeSet) {
    if (planned) fwd.set(planned.x, planned.y, planned.z);
    else fwd.set(ship.v.x, ship.v.y, ship.v.z).normalize();
    up.set(ship.r.x, ship.r.y, ship.r.z).normalize();
    side.crossVectors(up, fwd);
    if (side.lengthSq() < 1e-8) side.set(-fwd.y, fwd.x, 0); // burning straight up or down
    side.normalize();
    up.crossVectors(fwd, side);
    const want = qFromAxes(fwd, side, up);
    ship.q = attitudeSet ? qslerp(ship.q, want, 1 - Math.exp(-dt * 3)) : want;
    attitudeSet = true;
  }
  shipView.object.quaternion.set(ship.q[0], ship.q[1], ship.q[2], ship.q[3]);
  // The main drive: a planned burn, or the hand throttle in free flight (landing). Low over ground the
  // exhaust is cut off at the ground and lights it (the surface code may refine this with plume.setGround).
  if (sread && !cross.ship && sread.altitude < 3000) {
    const rl = Math.hypot(ship.r.x, ship.r.y, ship.r.z) || 1;
    plumeUp.set(ship.r.x / rl, ship.r.y / rl, ship.r.z / rl);
    plumeGround.copy(shipView.object.position).addScaledVector(plumeUp, -(sread.altitudeMean - (sread.ground - ship.parent.def.radius)));
    plume.setGround(plumeUp, plumeGround);
  } else plume.setGround(null);
  plume.update(dt, ship.burn ? 1 : (ship.free || ship.clampedTo) && ship.dvLeft > 0 ? ship.controls.main : 0, camera);
  (dressedAs === 'packet' ? rcs : altModels.get(dressedAs)!.rcs).update(ship, performance.now() / 1000);
  // Radiators warm up over a minute or so of hard driving and cool over a few: their tubes glow faintly when hot.
  {
    const want = ship.burn ? 1 : (ship.free || ship.clampedTo) && ship.dvLeft > 0 ? ship.controls.main : 0;
    const h = radiatorHeat.value, step = Math.max(0, state.t - tBefore);
    radiatorHeat.value = h + (want - h) * (1 - Math.exp(-step / (want > h ? 60 : 300)));
  }

  // A flown pinnace near a free cradle: the docking display shows the cradle, if it is nearer than any station's port.
  const crAp = ridesCradle() && ship.free && !ship.habitat ? fleet.cradleApproach(CRADLE_REACH) : null;
  const dockAp = crAp && (!near || ship.docked || crAp.range < near.range) ? cradleApproachView(ship, crAp.host.ship, shipBody(crAp.host), crAp.cradle) : near;
  const showDock = !!dockAp && !ship.habitat && (dockAp.range < 20e3 || !!ship.docked);
  dockDisplay.show(showDock);
  if (showDock) {
    dockDisplay.draw(dockAp!, {
      fine: ship.controls.fine, hold: ship.controls.hold, docked: !!ship.docked, matchRoll: !!ship.matchSpin,
      note: performance.now() < flight.noteUntil ? flight.note : '',
      portLabel: dockAp === near && nearPort ? nearPort.label : 'nearest',
    });
  }
  // The Port menu under it, at a station (not a cradle) she is not docked at: a few times a second.
  if (performance.now() - dockMenuAt > 300) {
    dockMenuAt = performance.now();
    const st = showDock && dockAp === near && !ship.docked && near && portChoosable(near.station) ? near.station : null;
    dockDisplay.ports(st ? portMenu(st) : null, (v) => st && say(choosePort(st, v === 'auto' ? 'auto' : Number(v)), 7000));
  }
  const showLand = drawLanding(showDock); // the landing display, low over known ground
  drawMining(dt); // the mining panel, while landed

  dressActive(dt); // the flown ship's model, if she is not a Packet
  reentry.update(reentryInput(), camera); // re-entry glow from her heat rates and skin (render/reentry.ts)
  hullLookTick(); // hull damage on every ship drawn (render/damageskin.ts)
  damageFxTick({ x: cx, y: cy, z: cz }); // pieces off, sparks, venting, station scrapes (render/damagefx.ts; after the look: its panels' span)
  if (starMap.open) {
    fx.plain();
    starMap.render(dt);
  } else {
    starUi.update();
    // Exposure (by day metered from the screen near the ground; by night on airless ground opened for planetshine), glows, glare (in or under a cloud deck: the light it lets through).
    const onGround = !!closeUp.patch?.mesh.visible && !inWater;
    fx.update(dt, inWater ? 1 : (sunRaw / 3.2) * airSky.light, { surface: onGround, night: onGround && patchSunZ < -0.01 && !airSky.last.drawn, planetshine: planetShare, sunFlat: sunLight.intensity / Math.PI, sunSine: patchSunZ,
      skyFlat: skyLight.intensity / Math.PI, skyZenith: airSky.last.drawn ? (0.2126 * airSky.last.zenith[0] + 0.7152 * airSky.last.zenith[1] + 0.0722 * airSky.last.zenith[2]) * airSky.last.gain : 0 });
    // What the night's opening would blow out: the ambient, the stars.
    ambientLight.intensity = AMBIENT / fx.nightExtra;
    (sky.mesh.material as THREE.Material).opacity /= fx.nightExtra;
    updateShadows(); // the ship's shadow map, while she is low over drawn ground (render/shadows.ts)
    if (inWater) {
      const uw = updateUnderwater(inWater, cx, cy, cz);
      fx.renderScene(uw.scene, uw.extras); // under the ice: its own scene, then the lamps' beams (render/underwater.ts)
    }
    else fx.render(); // render/fx.ts: through the HDR pipeline, or plain renderer.render if that is off or failed
    shadows.renderDebug(renderer);
    governFrame(dt); // render scale stepped down (or up) to hold the tier's frame rate near the ground
  }
  insetFrame.style.display = reticle.style.display = flight.portView ? '' : 'none';
  if (flight.portView && !starMap.open) {
    // The usual outside view, small, in the corner; dragging and the wheel still steer it.
    placeWorld(ox0, oy0, oz0, rides(shipTarget));
    insetCam.position.set(0, 0, 0);
    insetCam.lookAt(-ox, -oy, -oz);
    insetCam.aspect = INSET.w / INSET.h;
    insetCam.updateProjectionMatrix();
    const top = innerHeight - INSET.bottom - INSET.h;
    renderer.autoClear = false;
    renderer.setViewport(INSET.left, top, INSET.w, INSET.h);
    renderer.setScissor(INSET.left, top, INSET.w, INSET.h);
    renderer.setScissorTest(true);
    renderer.clearDepth();
    insetBack.visible = true;
    renderer.render(scene, insetCam);
    insetBack.visible = false;
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, innerWidth, innerHeight);
    renderer.autoClear = true;
    placeWorld(cx, cy, cz); // labels below are placed for the main view
  }

  // Labels: none for what a world stands in front of (seen through the night side of Mars, owner 2026-12-13).
  occluders.length = 0;
  for (const v of views) {
    const b = v.target.body;
    if (!b || !v.object.visible || !(b.def.radius > 1000) || b.def.kind === 'station') continue; // worlds only: a station is open structure
    const o = v.object.position;
    occluders.push({ x: o.x, y: o.y, z: o.z, r: b.def.radius });
  }
  for (const v of views) {
    const o = v.object.position;
    project(o.x, o.y, o.z, v.screen);
  }
  for (const v of views) {
    const s = v.screen;
    let show = s.visible && v.object.visible;
    // Under the ice nothing outside it can be seen: only the smack's and the bell's labels.
    if (inWater && v !== oceanRun.views.smack && v !== oceanRun.views.bell) show = false;
    const isFocus = v.target === f;
    const parentBody = v.target.body ? (fieldOf(v.target.body) ?? v.target.body.parent) : ship.parent; // a boulder's label gives way to its field's asteroid
    const parent = parentBody && viewOfBody.get(parentBody)!.screen;
    // Drop labels that would sit on top of their parent's.
    if (show && !isFocus && parent && parent.visible) show = Math.hypot(s.x - parent.x, s.y - parent.y) > 26;
    placeLabel(v.label, s, show);
    v.label.classList.toggle('focus', isFocus);
  }
  if (!inWater) trafficView.labels(project);
  const nodePatch = patches.find((p) => p.end === 'node');
  if (nodePatch && ship.node) {
    stateAt(nodePatch.el, nodePatch.parent.def.mu, ship.node.t, nodePos);
    const pp = nodePatch.parent.pos;
    project(pp.x + nodePos.x - cx, pp.y + nodePos.y - cy, pp.z + nodePos.z - cz, nodeScreen);
    placeLabel(nodeLabel, nodeScreen, nodeScreen.visible && !inWater);
  } else {
    placeLabel(nodeLabel, nodeScreen, false);
  }

  plan.refresh(patches);

  // HUD
  const date = new Date((state.t + J2000_UNIX) * 1000).toISOString().replace('T', ' ').slice(0, 19);
  const lines = [
    `${date} UTC${clockLag > 60 ? `   ship ${new Date((state.t - clockLag + J2000_UNIX) * 1000).toISOString().replace('T', ' ').slice(0, 16)}` : ''}   <b>${state.paused ? 'PAUSED' : `x${WARPS[warp].toLocaleString('en')}`}</b>${warp < state.warp && !state.paused ? `  (${cross.ship ? 'easing down' : 'holding for burn'}; set x${WARPS[state.warp].toLocaleString('en')})` : ''}`,
    purseLine(econ.account.credits, cargoMass(econ.account), econ.account.holdCapacity) + (performance.now() < farePaid.until ? `   (${farePaid.text})` : ''),
    `focus   <b>${f.name}</b>   camera ${fmtDist(state.dist - f.radius)} away`,
  ];
  roverHud(lines); // driving a rover, or looking at one
  underHud(lines); // under the ice: the bell, the station, a smack's helm (sim/undersea.ts)
  if (f.body?.parent && !(away() && rides(f))) {
    const b = f.body;
    const r = Math.hypot(b.relPos.x, b.relPos.y, b.relPos.z);
    const spd = Math.hypot(b.relVel.x, b.relVel.y, b.relVel.z);
    lines.push(
      `orbit   ${b.parent!.def.name}   alt ${fmtDist(r - b.parent!.def.radius)}   ${fmtSpeed(spd)}   ` + (b.def.elements!.e < 1
        ? `period ${fmtDuration(period(b.def.elements!.a, b.orbitMu))}`
        : (() => { const tp = periapsisTime(b.def.elements!, b.orbitMu, state.t); return `unbound: ${tp > state.t ? `closest in ${fmtDuration(tp - state.t)}` : `closest ${fmtDuration(state.t - tp)} ago`}`; })()),
    );
  } else if (f === shipTarget && gig.active() && !cross.ship) {
    // A gig (src/gigflight.ts): her flight figures, not an orbit's.
    gig.hud(lines);
    if (ship.landed && !ship.crashed) {
      const lp = landedBase(), L = ship.landed;
      lines.push(`<b>LANDED</b> ${L.deck && lp ? `on the deck of ${lp.site.name}` : lp ? `on ${lp.site.name}` : 'on open ground'}, ${ship.parent.def.name}   ${fmtLatLon(L.lat, L.lon)}${lp ? '   b: station services' : ''}`);
    }
    damageHud(lines);
    fleetHud(lines);
    if (ship.hull < 1 && !ship.crashed) lines.push(`hull    <b>${(ship.hull * 100).toFixed(0)}%</b>   (repairs at a station's yard)`);
    if (ship.crashed) lines.push(`<b>LOST</b>: ${ship.wreckedOn ?? 'wrecked'}`);
  } else if (f === shipTarget) {
    const R = ship.parent.def.radius, el = ship.el;
    const r = Math.hypot(ship.r.x, ship.r.y, ship.r.z);
    if (!away() && !ship.landed) lines.push(`orbit   ${ship.parent.def.name}   alt ${fmtDist(r - R)}   ${fmtSpeed(Math.hypot(ship.v.x, ship.v.y, ship.v.z))}`);
    if (!away() && !ship.landed) lines.push(
      el.e < 1
        ? `        Pe ${fmtDist(periapsis(el) - R)}   Ap ${fmtDist(apoapsis(el) - R)}   period ${fmtDuration(period(el.a, ship.parent.def.mu))}`
        : `        Pe ${fmtDist(periapsis(el) - R)}   escape trajectory`,
    );
    const ev = ship.nextEvent;
    const both = ship.dualReserve; // a tender: both tanks, and what each mode has left
    lines.push(both
      ? `fuel    ${(both.fill * 100).toFixed(1)}% (both tanks)   Δv left ${fmtSpeed(ship.dvLeft)} on ${ship.dual!.mode === 'torch' ? 'the torch' : 'wet'}   (torch ${fmtSpeed(both.torch)}, wet ${fmtSpeed(both.wet)})`
      : `fuel    ${(ship.propellant * 100).toFixed(1)}%   Δv left ${fmtSpeed(ship.dvLeft)}`);
    if (ship.dual) lines.push(`        ${driveModeLine()}`); // a tender: which drive, both tanks
    damageHud(lines); // heat and damaged parts, only when they matter
    harvestHud(lines); // a whaler in a ring: intake, tanks, sweep speed
    if (ship.docked) lines.push(`<b>DOCKED</b> at ${ship.docked.station.def.name}`);
    if (ship.grapple && !ship.clampedTo && (ship.grappleDeployed > 0 || ship.grappleWant)) {
      const d = ship.grappleDeployed;
      lines.push(`<b>GRAPPLE</b> ${d >= 1 ? 'out' : d <= 0 ? 'stowed' : `${Math.round(d * 100)}% ${ship.grappleWant ? 'running out' : 'stowing'}`}   ${d > 0 ? 'no docking until stowed   ' : ''}shift+5: ${ship.grappleWant ? 'stow' : 'run out'}`);
    }
    surfaceHud(lines); // landed, or low over the ground
    airHud(lines); // in air: pressure, heating, skin, loads
    giantHud(lines); // in a giant's deep air: pressure, deck, crush, climb
    ramaHud(lines); // inside Rama
    fleetHud(lines); // which ship; a pinnace's cradle
    const ss = cross.ship;
    if (ss) {
      const beta = ss.speed / C, gam = ss.gamma;
      lines.push(`<b>UNDER WAY</b>   ${cross.status}`);
      lines.push(`speed   <b>${beta < 0.01 ? fmtSpeed(ss.speed) : `${(beta * 100).toFixed(beta > 0.999 ? 4 : 2)}% of light`}</b>   time runs <b>${gam.toFixed(gam < 10 ? 3 : 1)}×</b> slow aboard`);
      if (cross.carrier) lines.push(`carrier propellant ${(100 * (1 - ss.dvUsed / ss.dvBudget)).toFixed(1)}%`);
      if (ss.goal && !ss.arrived) {
        const left = ss.to(ss.goal.pos(state.t), gapV);
        lines.push(`to go   ${fmtLy(Math.hypot(left.x, left.y, left.z))}   about ${fmtDuration(ss.timeToGo())} by home clocks`);
      }
    }
    if (clockLag > 1) lines.push(`clock   ship's clock is <b>${fmtDuration(clockLag)}</b> behind home`);
    else if (docking) lines.push(`<b>AUTO DOCKING</b>   ${docking.status.replace(/^Docking (at|on) [^:]*: /, '')}   (g: cancel)`);
    else if (flight.on) lines.push(`<b>HAND CONTROL</b>   thrusters ${ship.controls.fine ? 'fine' : 'coarse'}   hold ${ship.controls.hold ? 'on' : 'off'}`);
    if (ship.hull < 1 && !ship.crashed) lines.push(`hull    <b>${(ship.hull * 100).toFixed(0)}%</b>   (repairs at a station's yard: b when docked)`);
    if (ship.crashed) lines.push(ship.wreckedOn ? (isAirWreck(ship.wreckedOn) ? `<b>LOST</b>: ${ship.wreckedOn}` : `<b>WRECKED</b> in collision with ${ship.wreckedOn}`) : `<b>IMPACT</b> on ${ship.parent.def.name}${ship.touchdown?.kind === 'crash' ? `: ${ship.touchdown.reason}` : ''}`);
    else if (ship.landed || (ship.free && (sread || inDeepAir()))) { /* landing, or free in a giant's deep air: the rails' events do not apply (a giant has no surface to hit) */ }
    else if (ship.burn) lines.push(`<b>BURNING</b>   ${fmtSpeed(ship.burn.remaining)} to go`);
    else if (ev.kind === 'enter') lines.push(`next    ${ev.body!.def.name} encounter in ${fmtDuration(ev.t - state.t)}`);
    else if (ev.kind === 'exit') lines.push(`next    leaves ${ship.parent.def.name} in ${fmtDuration(ev.t - state.t)}`);
    else if (ev.kind === 'impact') lines.push(`next    <b>hits ${ship.parent.def.name}</b> in ${fmtDuration(ev.t - state.t)}`);
    else if (ev.kind === 'air' && !ship.airNow) lines.push(`next    into the air of ${ship.parent.def.name} in ${fmtDuration(ev.t - state.t)}`);
  }
  if (cross.ship && rides(f)) {
    shipFromSol(gapV);
    lines.push(`sol     ${fmtLy(Math.hypot(gapV.x, gapV.y, gapV.z))}`);
  } else {
    const H = here();
    lines.push(`${H === SOLSYS ? 'sun    ' : 'star   '} ${fmtDist(Math.hypot(f.pos.x, f.pos.y, f.pos.z))}${H === SOLSYS ? '' : `   ${H.name}, ${fmtLy(Math.hypot(H.origin.x, H.origin.y, H.origin.z))} from Sol`}`);
  }
  const rl = ringLine();
  if (rl) lines.push(rl);
  const ahead = ringAheadLine();
  if (ahead) lines.push(ahead);
  // The message line, when the docking display (which shows it otherwise) is not up.
  if (!showDock && !showLand && performance.now() < flight.noteUntil) lines.push(`<b>${flight.note.replace(/[<&]/g, (ch) => (ch === '<' ? '&lt;' : '&amp;'))}</b>`);
  hud.innerHTML = lines.join('\n');
});

// ---------- Saturn's rings close up (render/ringfield.ts, sim/ringfield.ts; docs/rings.md R2) ----------
let ringNear: RingNear | null = null;
let ringNearOn = true;
let ringQuality: RingQuality = 'medium';
/** The near field for Saturn, made the first time the eye comes within 100,000 km of the rings. */
function ringNearFor(): RingNear | null {
  if (ringNear) return ringNear;
  const R = rings.get('saturn');
  if (!R) return null;
  ringNear = new RingNear(sys.get('saturn').def, R, sunLight, ringQuality, ringWorld()!.field);
  scene.add(ringNear.group);
  return ringNear;
}
function updateRingNear(cx: number, cy: number, cz: number): void {
  const R = rings.get('saturn');
  const sat = R && !cross.ship ? sys.get('saturn') : null;
  if (!R || !sat || here() !== sysOf(sat) || !ringNearOn) { ringNear?.hide(); return; }
  const e = { x: cx - sat.pos.x, y: cy - sat.pos.y, z: cz - sat.pos.z };
  if (Math.hypot(e.x, e.y, e.z) > R.outer + 100e3) { ringNear?.hide(); return; }
  ringNearFor()?.update(e, state.t, camera, innerHeight);
}
/** The HUD's ring line: where in the rings the ship is, and how fast the local ring moves past her. */
function ringLine(): string | null {
  if (!ringNear?.stats.on || ship.parent.def.id !== 'saturn' || ship.docked) return null;
  const B = ringBasis(ship.parent.def), r = ship.r, v = ship.v;
  const z = r.x * B.z.x + r.y * B.z.y + r.z * B.z.z;
  if (Math.abs(z) > 20e3) return null;
  const px = r.x - z * B.z.x, py = r.y - z * B.z.y, pz = r.z - z * B.z.z, rho = Math.hypot(px, py, pz);
  const R = rings.get('saturn')!, tau = tauAt(R, rho), reg = regionAt(R, rho);
  // The ring's flow there: a circular orbit's speed along the ring, prograde round the pole.
  const vc = Math.sqrt(ship.parent.def.mu / rho);
  const ex = (B.z.y * pz - B.z.z * py) / rho, ey = (B.z.z * px - B.z.x * pz) / rho, ez = (B.z.x * py - B.z.y * px) / rho;
  const rel = Math.hypot(v.x - vc * ex, v.y - vc * ey, v.z - vc * ez);
  return `ring    ${reg?.name ?? 'outside the rings'}  τ ${tau.toFixed(2)}  ${z >= 0 ? '+' : ''}${fmtDist(z)} off the plane  flow ${rel < 1 ? `${(rel * 100).toFixed(1)} cm/s` : fmtSpeed(rel)}`;
}
/** Debug (space.rings.enter): put her in Saturn's ring plane, matched to the local ring (plus relMs). */
function toRing(km: number, heightM: number, relMs: number, where: 'day' | 'shadow' | number, upMs = 0): string {
  // A test hook typed into the console: anything but plain numbers (and 'day' or 'shadow') is refused, never placed as NaN.
  const bad = ([['km', km], ['heightM', heightM], ['relMs', relMs], ['upMs', upMs]] as [string, unknown][]).filter(([, x]) => typeof x !== 'number' || !Number.isFinite(x));
  if (bad.length) return `Not moved: ${bad.map(([n, x]) => `${n} = ${JSON.stringify(x)}`).join(', ')} is not a number. Usage: space.rings.enter(km, heightM, relMs, where, upMs), where = 'day', 'shadow' or degrees round from the Sun`;
  if (where !== 'day' && where !== 'shadow' && !(typeof where === 'number' && Number.isFinite(where))) {
    return `Not moved: where = ${JSON.stringify(where)}; give 'day' (50° round from the Sun), 'shadow' (180°) or degrees round from the Sun. The ring is chosen by km (space.rings.places lists named places)`;
  }
  if (!(km > 0)) return `Not moved: km = ${km} must be above 0`;
  if (cross.ship) return 'In star flight';
  const sat = sys.get('saturn');
  if (here() !== sysOf(sat)) return 'Not in the Sun\'s system';
  stopSurface();
  stopDocking();
  auto.target = null;
  flight.on = flight.portView = false;
  held.clear();
  const B = ringBasis(sat.def), sun = sys.get('sun').pos;
  const s = { x: sun.x - sat.pos.x, y: sun.y - sat.pos.y, z: sun.z - sat.pos.z };
  const lamSun = Math.atan2(s.x * B.y.x + s.y * B.y.y + s.z * B.y.z, s.x * B.x.x + s.y * B.x.y + s.z * B.x.z);
  const lam = lamSun + ((where === 'day' ? 50 : where === 'shadow' ? 180 : where) * Math.PI) / 180;
  // Positive heights are on the sunlit face (the Sun is south of the rings from 2025 to 2039).
  const side = s.x * B.z.x + s.y * B.z.y + s.z * B.z.z >= 0 ? 1 : -1;
  heightM *= side;
  const rho = km * 1e3, vc = Math.sqrt(sat.def.mu / rho) + relMs;
  const c = Math.cos(lam), sn = Math.sin(lam);
  const out = { x: c * B.x.x + sn * B.y.x, y: c * B.x.y + sn * B.y.y, z: c * B.x.z + sn * B.y.z };
  const along = { x: -sn * B.x.x + c * B.y.x, y: -sn * B.x.y + c * B.y.y, z: -sn * B.x.z + c * B.y.z };
  const r = vec3(out.x * rho + B.z.x * heightM, out.y * rho + B.z.y * heightM, out.z * rho + B.z.z * heightM);
  // upMs: towards the sunlit face.
  const v = vec3(along.x * vc + B.z.x * upMs * side, along.y * vc + B.z.y * upMs * side, along.z * vc + B.z.z * upMs * side);
  const before = here();
  if (ship.docked) undock(ship);
  ship.place(sat, r, v, state.t);
  ship.hull = 1; // (a test hook: mended, as the other placement hooks do)
  ringWorld()?.hitter.reset();
  ship.gear = false;
  const fw = vec3(along.x, along.y, along.z), up = vec3(B.z.x, B.z.y, B.z.z);
  const sd = vec3(up.y * fw.z - up.z * fw.y, up.z * fw.x - up.x * fw.z, up.x * fw.y - up.y * fw.x);
  ship.q = qFromAxes(fw, sd, up);
  attitudeSet = true;
  trajectoryKey = '';
  state.warp = 0;
  placeShip();
  if (here() !== before) sky.viewFrom(here().origin.x, here().origin.y, here().origin.z);
  listDestinations();
  setFocus(shipTarget);
  state.dist = 300;
  const R = rings.get('saturn');
  const reg = R ? regionAt(R, rho)?.name ?? 'outside the rings' : 'no ring data';
  return `In the ring plane at ${km.toLocaleString('en')} km (${reg}, tau ${R ? tauAt(R, rho).toFixed(2) : '?'}), ${Math.abs(heightM)} m ${heightM * side >= 0 ? 'off the sunlit face' : 'off the unlit face'} (${heightM >= 0 ? 'north' : 'south'}), ${relMs} m/s against the ring; ${(((lam - lamSun) * 180) / Math.PI).toFixed(0)}° round from the Sun`;
}

// ---------- ship against ship (sim/shiphit.ts) ----------
// The flown ship meets other ships' hulls: the ships the near field flies (moored, docked, under way), ships off their
// timetables (sim/npcloose.ts), the practice hulks, and her own fleet (docked, parked, in orbit; a ship on a cradle is
// part of her host). Each frame her motion against each of them is swept (warp-safe: the relative motion's cubic through
// both ends of the frame, in short straight pieces); a touch is a blow by real masses (restitution 0.2), each ship damaged
// by her share of it. A struck NPC leaves her timetable as when fired on (she runs, or drifts if the blow disabled her);
// a scrape below SCRAPE leaves her on it, her station-keeping taking up the nudge. Ramming an NPC is an incident (P4).
/** Her state at the start of the frame, and her parent's place then (from the end of the last frame). */
const hitPre = { ok: false, t: 0, parent: null as Body | null, r: vec3(), v: vec3() };
const hitLastP = { t: NaN, body: null as Body | null, pos: vec3(), vel: vec3() };
/** Each promoted NPC's place at the end of the last frame (system frame), by index: her start for this frame's sweep. */
const npcPrev = new Map<number, { t: number; x: number; y: number; z: number; vx: number; vy: number; vz: number }>();
const hm: RelMotion = { t0: 0, t1: 0, r0: vec3(), v0: vec3(), r1: vec3(), v1: vec3() };
const meHit: HullBody = { q: [0, 0, 0, 1], hull: HULL, mass: 1 };
const youHit: HullBody = { q: [0, 0, 0, 1], hull: HULL, mass: 1, fixed: false };
const hv0 = vec3(), hv1 = vec3();
let shipHitNoteAt = -Infinity;
/** A lander within this much of a free cradle on a ship of her fleet is meeting it: the cradle's rules (fleet.cradleContact) have the touch. */
const CRADLE_GRACE = 40;

/** Is lander `me` within CRADLE_GRACE of a free cradle on `host` that takes her (port to collar)? */
function cradleGrace(host: FleetShip, me: FleetShip): boolean {
  const slots = Fleet.slots(host), h = host.ship, s = me.ship;
  if (h.parent !== s.parent) return false;
  for (let k = 0; k < slots.length; k++) {
    const sl = slots[k];
    if (!sl.accepts.includes(me.cls) || fleet.onSlot(host, k)) continue;
    const c = qrotate(h.q, sl.pos, hv0), p = qrotate(s.q, portOf(s).pos, hv1);
    if (Math.hypot(h.r.x + c.x - s.r.x - p.x, h.r.y + c.y - s.r.y - p.y, h.r.z + c.z - s.r.z - p.z) < CRADLE_GRACE) return true;
  }
  return false;
}

function shipHitSnap(): void {
  hitPre.ok = !(cross.ship || ship.docked || ship.landed || ship.crashed || ship.habLanded || ship.habitat);
  hitPre.t = ship.t;
  hitPre.parent = ship.parent;
  Object.assign(hitPre.r, ship.r);
  Object.assign(hitPre.v, ship.v);
}

/** Her hull, with any ships on her cradles, for stations, ring pieces and other ships; and for the harbours' ports. */
function shipHullTick(): void {
  const hull = fleet.hullOf(fleet.current);
  ship.hullSpheres = hull;
  const key = `${fleet.current.cls}:${hull.length}`;
  if (playerAtPort.key !== key) Object.assign(playerAtPort, { hull, port: flownClass().port.pos, key });
}

/** The ships lying at a station now, for choosing a port (station frame): her fleet's docked there, and the NPCs docked there. */
function lyingAt(station: Body, npcs = true): Lying[] {
  const out: Lying[] = [];
  for (const fs of fleet.ships) {
    const d = fs.ship.docked;
    if (!d || d.station !== station || d.q || fs === fleet.current) continue;
    out.push({ origin: d.offset, q: fs.ship.q, hull: fleet.hullOf(fs) });
  }
  if (npcs && inSol()) {
    for (const p of nearField.promoted.values()) {
      const n = p.near;
      if (!n || !n.still || n.phase !== 'docked') continue;
      const o = vec3(n.pos.x - station.pos.x, n.pos.y - station.pos.y, n.pos.z - station.pos.z);
      if (Math.hypot(o.x, o.y, o.z) > 3 * station.def.radius + 500) continue;
      out.push({ origin: o, q: n.q, hull: hullFor(n.cls) });
    }
  }
  return out;
}

/** Fill hm.r1/v1 (other's place and velocity against hers at t1, her parent's frame) from a place relative to `frame`; false if too far to matter. */
function hitEnd(frame: Body, r: Vec3, v: Vec3, reach: number): boolean {
  const P = ship.parent;
  hm.r1.x = frame.pos.x + r.x - P.pos.x - ship.r.x; hm.r1.y = frame.pos.y + r.y - P.pos.y - ship.r.y; hm.r1.z = frame.pos.z + r.z - P.pos.z - ship.r.z;
  hm.v1.x = frame.vel.x + v.x - P.vel.x - ship.v.x; hm.v1.y = frame.vel.y + v.y - P.vel.y - ship.v.y; hm.v1.z = frame.vel.z + v.z - P.vel.z - ship.v.z;
  const h = hm.t1 - hm.t0;
  const mine = Math.hypot(ship.v.x - hitPre.v.x, ship.v.y - hitPre.v.y, ship.v.z - hitPre.v.z);
  return Math.hypot(hm.r1.x, hm.r1.y, hm.r1.z) < reach + (Math.hypot(hm.v1.x, hm.v1.y, hm.v1.z) + mine) * h + 50;
}
/** Fill hm.r0/v0 from the other's place relative to her parent at t0 (r, v). */
function hitStart(r: Vec3, v: Vec3): void {
  hm.r0.x = r.x - hitPre.r.x; hm.r0.y = r.y - hitPre.r.y; hm.r0.z = r.z - hitPre.r.z;
  hm.v0.x = v.x - hitPre.v.x; hm.v0.y = v.y - hitPre.v.y; hm.v0.z = v.z - hitPre.v.z;
}
/** No start known (a ship just promoted): a test at the frame's end only. */
function hitStatic(): void {
  hm.t0 = hm.t1;
  Object.assign(hm.r0, hm.r1);
  Object.assign(hm.v0, hm.v1);
}

/** After she has moved this frame: her sweep against every ship near her. */
function shipHitTick(): void {
  const P = ship.parent, t1 = ship.t;
  const ok = hitPre.ok && hitPre.parent === P && t1 >= hitPre.t && !ship.docked && !ship.landed && !ship.crashed && !ship.habLanded && !ship.habitat && !cross.ship;
  if (ok) {
    meHit.q = ship.q;
    meHit.hull = ship.hullSpheres ?? HULL;
    meHit.mass = ship.airMass + ship.clampMass;
    meHit.fixed = false;
    const myReach = hullReach(meHit.hull);
    const lastOk = hitLastP.body === P && hitLastP.t === hitPre.t;
    // The ships the near field flies.
    if (nearField.on && inSol()) {
      for (const p of nearField.promoted.values()) {
        const n = p.near;
        if (!n) continue;
        hm.t0 = hitPre.t; hm.t1 = t1;
        const hull = hullFor(n.cls), reach = myReach + hullReach(hull);
        hm.r1.x = n.pos.x - P.pos.x - ship.r.x; hm.r1.y = n.pos.y - P.pos.y - ship.r.y; hm.r1.z = n.pos.z - P.pos.z - ship.r.z;
        hm.v1.x = n.vel.x - P.vel.x - ship.v.x; hm.v1.y = n.vel.y - P.vel.y - ship.v.y; hm.v1.z = n.vel.z - P.vel.z - ship.v.z;
        const h = t1 - hitPre.t;
        if (Math.hypot(hm.r1.x, hm.r1.y, hm.r1.z) > reach + (Math.hypot(hm.v1.x, hm.v1.y, hm.v1.z) + Math.hypot(ship.v.x - hitPre.v.x, ship.v.y - hitPre.v.y, ship.v.z - hitPre.v.z)) * h + 50) continue;
        const pr = npcPrev.get(n.ship.idx);
        if (pr && lastOk && pr.t === hitPre.t) {
          hv0.x = pr.x - hitLastP.pos.x; hv0.y = pr.y - hitLastP.pos.y; hv0.z = pr.z - hitLastP.pos.z;
          hv1.x = pr.vx - hitLastP.vel.x; hv1.y = pr.vy - hitLastP.vel.y; hv1.z = pr.vz - hitLastP.vel.z;
          hitStart(hv0, hv1);
        } else hitStatic();
        if (clampGrace(n.ship, Math.hypot(hm.v1.x, hm.v1.y, hm.v1.z))) continue;
        youHit.q = n.q; youHit.hull = hull; youHit.mass = npcMassKg(n.cls);
        youHit.fixed = n.still && n.phase === 'docked';
        const c = sweepShips(meHit, youHit, hm);
        if (c) { hitNpc(n, c); break; }
      }
    }
    // Ships off their timetables that the near field is not flying.
    for (const l of loose.map.values()) {
      if (ship.crashed || (nearField.on && nearField.promoted.has(l.ship.idx))) continue;
      hm.t0 = hitPre.t; hm.t1 = t1;
      const hull = hullFor(l.ship.cls);
      l.stateAt(t1, hv0, hv1);
      if (!hitEnd(l.frame, hv0, hv1, myReach + hullReach(hull))) continue;
      if (clampGrace(l.ship, Math.hypot(hm.v1.x, hm.v1.y, hm.v1.z))) continue;
      l.stateAt(hitPre.t, hv0, hv1);
      inParent(l.frame, hv0, hv1, hitPre.t, P);
      hitStart(hv0, hv1);
      youHit.q = l.attitude(t1).q; youHit.hull = hull; youHit.mass = npcMassKg(l.ship.cls); youHit.fixed = false;
      const c = sweepShips(meHit, youHit, hm);
      if (c) { hitLoose(l, c); break; }
    }
    // The practice hulks.
    for (const { h } of hulks) {
      if (ship.crashed) break;
      const B = h.body;
      if (!B.parent) continue;
      hm.t0 = hitPre.t; hm.t1 = t1;
      const hull = hullFor('hulk');
      if (!hitEnd(B.parent, B.relPos, B.relVel, myReach + hullReach(hull))) continue;
      hulkState(h, hitPre.t, hv0, hv1);
      inParent(B.parent, hv0, hv1, hitPre.t, P);
      hitStart(hv0, hv1);
      youHit.q = h.q ?? lookAlong(B.relVel); youHit.hull = hull; youHit.mass = HULK_MASS; youHit.fixed = false;
      const c = sweepShips(meHit, youHit, hm);
      if (c) { hitHulk(h, c); break; }
    }
    // Her own fleet: docked, parked, in orbit (a ship on a cradle is part of her host's hull).
    for (const fs of fleet.ships) {
      if (ship.crashed) break;
      const s = fs.ship;
      if (fs === fleet.current || fs.carriedBy || fs.tow || fs.sail || s.crashed || s.habitat) continue;
      // A lander coming in to a free cradle, or just launched from one: the cradle's own rules.
      if (cradleGrace(fleet.current, fs) || cradleGrace(fs, fleet.current)) continue;
      if (shipDockPilot?.id === fs.id && Math.hypot(s.v.x - ship.v.x, s.v.y - ship.v.y, s.v.z - ship.v.z) < CLAMP_ON.hard) continue; // her port's own rule
      // The clamp coming onto one of yours adrift, slower than a collision: the clamp's own rule (sim/reclamp.ts).
      if (clampFitted() && !clampHold && !fleet.towed(fleet.current).length && Math.hypot(s.v.x - ship.v.x, s.v.y - ship.v.y, s.v.z - ship.v.z) < CLAMP_ON.hard && (clampPilot?.id === fs.id || !ownClampRefusal(fs, fleet.current, ship.parent))) continue;
      hm.t0 = hitPre.t; hm.t1 = t1;
      const hull = fleet.hullOf(fs);
      if (!hitEnd(s.parent, s.r, s.v, myReach + hullReach(hull))) continue;
      // Her start: on rails exactly; docked, where the station was; otherwise straight back along her velocity.
      if (s.docked && !s.docked.q) {
        const st = s.docked.station;
        stateAt(st.def.elements!, st.orbitMu, hitPre.t, hv0, hv1);
        hv0.x += s.docked.offset.x; hv0.y += s.docked.offset.y; hv0.z += s.docked.offset.z;
      } else if (!s.free && !s.burn && !s.landed && !s.docked) stateAt(s.el, s.parent.def.mu, hitPre.t, hv0, hv1);
      else {
        const h = t1 - hitPre.t;
        hv0.x = s.r.x - s.v.x * h; hv0.y = s.r.y - s.v.y * h; hv0.z = s.r.z - s.v.z * h;
        Object.assign(hv1, s.v);
      }
      inParent(s.parent, hv0, hv1, hitPre.t, P);
      hitStart(hv0, hv1);
      youHit.q = s.q; youHit.hull = hull; youHit.mass = s.airMass + s.clampMass; youHit.fixed = !!(s.docked || s.landed);
      const c = sweepShips(meHit, youHit, hm);
      if (c) { hitFleet(fs, c); break; }
    }
  }
  // Where the parent and the promoted were at the end of this frame: the start of the next one's sweep.
  hitLastP.t = ship.t; hitLastP.body = P;
  Object.assign(hitLastP.pos, P.pos); Object.assign(hitLastP.vel, P.vel);
  if (nearField.on) {
    for (const p of nearField.promoted.values()) {
      const n = p.near;
      if (!n) continue;
      let e = npcPrev.get(n.ship.idx);
      if (!e) npcPrev.set(n.ship.idx, (e = { t: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }));
      e.t = ship.t; e.x = n.pos.x; e.y = n.pos.y; e.z = n.pos.z; e.vx = n.vel.x; e.vy = n.vel.y; e.vz = n.vel.z;
    }
    if (npcPrev.size > 4 * (nearField.promoted.size + 10)) for (const k of [...npcPrev.keys()]) if (!nearField.promoted.has(k)) npcPrev.delete(k);
  }
}

/** The blow at a contact, and her own part of it: her velocity, her place (on from the touch to the frame's end), her damage. */
function hitMe(c: ShipContact): { blow: ShipBlow; worst: string } | null {
  const blow = resolveShips(meHit, youHit, c.n, c.w);
  // Already touching and not closing: only eased apart.
  ship.setFree(true);
  const after = ship.t - c.t;
  const push = c.depth > 0 ? c.depth + 0.05 : 0;
  ship.r.x -= c.n.x * push; ship.r.y -= c.n.y * push; ship.r.z -= c.n.z * push;
  // A touch that knocks nothing (lying against her, or closing at a few cm/s without harm) does not take her off
  // her course or out of the autopilot's hands: eased apart, she goes back on rails with any planned burns kept
  // (a free-flying ship never lights an armed burn: an NPC meeting's hop sat forever beside a wreck at her port).
  const gentle = !blow || (blow.closing < 0.1 && blow.damageA <= 0 && blow.damageB <= 0);
  const backOnRails = () => { if (gentle && !flight.on && !docking && !ship.crashed) ship.setFree(false); };
  if (!blow) return backOnRails(), null;
  ship.r.x += blow.dvA.x * after; ship.r.y += blow.dvA.y * after; ship.r.z += blow.dvA.z * after;
  ship.v.x += blow.dvA.x; ship.v.y += blow.dvA.y; ship.v.z += blow.dvA.z;
  joltFrom(Math.hypot(blow.dvA.x, blow.dvA.y, blow.dvA.z), blow.closing, blow.energyA); // the eye's shake (render/shake.ts)
  let worst = '';
  if (blow.damageA > 0) {
    const rep = ship.hitAt(c.atA, blow.damageA, { n: c.n, energy: blow.energyA }); // (her mark: on her side toward the other ship)
    const w = Object.entries(rep.lost).filter(([p]) => p !== 'structure').sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0];
    if (w && isSubId(w[0])) worst = `${SUB_NAMES[w[0]].toLowerCase()} ${Math.round(ship.parts[w[0]] * 100)}%`;
    if (ship.hull <= 1e-12) ship.wreck('another ship');
  }
  if (ship.crashed) {
    stopDocking();
    flight.on = false;
    auto.target = null;
  } else if (!gentle && !flight.on && !docking) setFlight(true); // knocked off her course: the pilot has her
  backOnRails();
  return { blow, worst };
}
/** The last blow, for space.shiphit.last(). */
let lastShipHit: { who: string; t: number; closing: number; slide: number; energyMJ: number; dvMe: number; dvHer: number; damageMe: number; damageHer: number; hullMe: number; hers: string } | null = null;
/** The HUD line for a blow. */
function hitNote(who: string, blow: ShipBlow, worst: string, hers: string): void {
  const now = performance.now();
  lastShipHit = {
    who, t: ship.t, closing: blow.closing, slide: blow.slide, energyMJ: blow.energy / 1e6, dvMe: Math.hypot(blow.dvA.x, blow.dvA.y, blow.dvA.z),
    dvHer: Math.hypot(blow.dvB.x, blow.dvB.y, blow.dvB.z), damageMe: blow.damageA, damageHer: blow.damageB, hullMe: ship.hull, hers,
  };
  if (ship.crashed) return say(`WRECKED in a collision with ${who} at ${blow.closing.toFixed(1)} m/s`, 12000);
  if (blow.damageA <= 0 && blow.damageB <= 0) {
    if (now - shipHitNoteAt > 2000) say(`Scraped ${who} at ${blow.closing.toFixed(1)} m/s`);
  } else say(`Struck ${who} at ${blow.closing.toFixed(1)} m/s: ${blow.damageA > 0 ? `${worst || 'hull'}, hull ${(ship.hull * 100).toFixed(0)}%` : 'no harm to her'}${hers ? `, ${hers}` : ''}`, 8000);
  shipHitNoteAt = now;
}
/** Her state just after the blow at the frame's end, relative to her parent: hers before it, moved on by dv from the touch. */
function knocked(r: Vec3, v: Vec3, dv: Vec3, c: ShipContact): void {
  const after = ship.t - c.t;
  r.x += dv.x * after; r.y += dv.y * after; r.z += dv.z * after;
  v.x += dv.x; v.y += dv.y; v.z += dv.z;
}
/** An NPC rammed: off her timetable (unless only scraped), her damage, the incident. */
function strikeNpc(s: NpcShip, r: Vec3, v: Vec3, c: ShipContact, blow: ShipBlow): string {
  if (blow.damageB <= 0) return '';
  const P = ship.parent;
  // Away from her rammer: from the touch towards her.
  const res = loose.ram(s, ship.t, P, r, v, c.n, c.atB, blow.damageB, blow.energyB);
  const tg = fight?.targets.get(s.id);
  if (tg) { tg.parts = res.ship.parts; tg.layout = res.ship.layout; }
  combatIncident(ship.t, s, vec3(ship.r.x + c.point.x, ship.r.y + c.point.y, ship.r.z + c.point.z));
  const hull = Math.round(hullOf(res.ship.parts) * 100);
  return res.disabled || res.ship.rec.disabled ? `her hull ${hull}%: disabled, adrift` : `her hull ${hull}%: she runs`;
}
function hitNpc(n: NearShip, c: ShipContact): void {
  const res = hitMe(c);
  if (!res) return;
  const P = ship.parent;
  const r = vec3(n.pos.x - P.pos.x, n.pos.y - P.pos.y, n.pos.z - P.pos.z), v = vec3(n.vel.x - P.vel.x, n.vel.y - P.vel.y, n.vel.z - P.vel.z);
  knocked(r, v, res.blow.dvB, c);
  hitNote(npcLabel(n.ship), res.blow, res.worst, strikeNpc(n.ship, r, v, c, res.blow));
}
function hitLoose(l: LooseShip, c: ShipContact): void {
  const res = hitMe(c);
  if (!res) return;
  const r = vec3(), v = vec3();
  l.stateAt(ship.t, r, v);
  inParent(l.frame, r, v, ship.t);
  knocked(r, v, res.blow.dvB, c);
  // Even a scrape moves a ship adrift: her new path from here.
  const hers = res.blow.damageB > 0 ? strikeNpc(l.ship, r, v, c, res.blow) : (loose.ram(l.ship, ship.t, ship.parent, r, v, c.n, c.atB, 0), '');
  hitNote(npcLabel(l.ship), res.blow, res.worst, hers);
}
function hitHulk(h: Hulk, c: ShipContact): void {
  const res = hitMe(c);
  if (!res) return;
  const r = vec3(), v = vec3();
  hulkState(h, ship.t, r, v);
  knocked(r, v, res.blow.dvB, c);
  knockHulk(h, ship.t, r, v);
  if (res.blow.damageB > 0) strikeHulk(h, c.atB, res.blow.damageB, vec3(-c.n.x, -c.n.y, -c.n.z), res.blow.energyB, ship.t);
  hitNote(h.name, res.blow, res.worst, res.blow.damageB > 0 ? `her hull ${Math.round(hullOf(h.parts) * 100)}%` : '');
}
function hitFleet(fs: FleetShip, c: ShipContact): void {
  const res = hitMe(c);
  if (!res) return;
  const s = fs.ship;
  if (!youHit.fixed) {
    const after = ship.t - c.t, wasFree = s.free;
    s.setFree(true);
    s.r.x += res.blow.dvB.x * after; s.r.y += res.blow.dvB.y * after; s.r.z += res.blow.dvB.z * after;
    s.v.x += res.blow.dvB.x; s.v.y += res.blow.dvB.y; s.v.z += res.blow.dvB.z;
    if (!wasFree) s.setFree(false); // back on rails, on her new orbit
  }
  if (res.blow.damageB > 0) {
    s.hitAt(c.atB, res.blow.damageB, { n: vec3(-c.n.x, -c.n.y, -c.n.z), energy: res.blow.energyB });
    if (s.hull <= 1e-12) s.wreck(`a collision with ${fleet.current.name}`);
  }
  hitNote(fs.name, res.blow, res.worst, res.blow.damageB > 0 ? (s.crashed ? 'she is wrecked' : `her hull ${Math.round(s.hull * 100)}%`) : '');
}

// ---------- the ship among the ring pieces (sim/ringhit.ts; docs/rings.md R3) ----------
/** Her state at the start of a frame (null: nothing to sweep). */
function ringSnap(): { parent: Body; t: number; r: Vec3; v: Vec3; el: typeof ship.el; rails: boolean } | null {
  if (cross.ship || ship.docked || ship.landed || ship.crashed || ship.habLanded || ship.parent.def.id !== 'saturn' || !ringWorld()) return null;
  return { parent: ship.parent, t: ship.t, r: { ...ship.r }, v: { ...ship.v }, el: ship.el, rails: !ship.free && !ship.burn };
}
let ringNoteAt = -Infinity;
/** After she has moved: sweep the frame's flight through the ring; the hull, her velocity and the pieces knocked out follow. */
function ringHitTick(pre: ReturnType<typeof ringSnap>): void {
  const w = ringWorld();
  if (!pre || !w || ship.parent !== pre.parent || ship.docked || ship.landed || ship.crashed || ship.habLanded || !(ship.t > pre.t)) return;
  const mu = ship.parent.def.mu, t0 = pre.t, t1 = ship.t;
  const r1 = { ...ship.r }, v1 = { ...ship.v };
  // On rails all frame: her orbit exactly. Otherwise (a burn, free flight): a cubic through both ends' places and velocities.
  const onRails = pre.rails && !ship.free && !ship.burn && ship.el === pre.el;
  const path = onRails
    ? (t: number, r: Vec3, v: Vec3) => void stateAt(ship.el, mu, t, r, v)
    : (t: number, r: Vec3, v: Vec3) => {
      const h = t1 - t0, u = (t - t0) / h, u2 = u * u, u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
      const d00 = (6 * u2 - 6 * u) / h, d10 = 3 * u2 - 4 * u + 1, d01 = (-6 * u2 + 6 * u) / h, d11 = 3 * u2 - 2 * u;
      for (const k of ['x', 'y', 'z'] as const) {
        r[k] = h00 * pre.r[k] + h10 * h * pre.v[k] + h01 * r1[k] + h11 * h * v1[k];
        v[k] = d00 * pre.r[k] + d10 * pre.v[k] + d01 * r1[k] + d11 * v1[k];
      }
    };
  const res = w.hitter.sweep(path, ship.q, t0, t1, ship.airMass, hullFor(flownClass().id));
  for (const id of res.knocked) w.record.add(id, 'knocked', state.t);
  if (!(res.energy > 0)) return;
  ringMarks(ship.marksOn(), res, ship.t); // (her marks: dents where pieces struck, pits where the fine ice did)
  ship.hull = Math.max(0, ship.hull - res.damage);
  const R = rings.get('saturn')!;
  const B = w.hitter.B, rho = Math.hypot(r1.x * B.x.x + r1.y * B.x.y + r1.z * B.x.z, r1.x * B.y.x + r1.y * B.y.y + r1.z * B.y.z);
  const where = regionAt(R, rho)?.name ?? 'rings';
  if (ship.hull <= 0) {
    ship.wreck(`the ice of the ${where}`);
    stopSurface();
    stopDocking();
    flight.on = false;
    auto.target = null;
    say(`WRECKED in the ${where}: ${res.hits.length} pieces struck at up to ${res.speed.toFixed(1)} m/s`, 12000);
    return;
  }
  if (Math.hypot(res.dv.x, res.dv.y, res.dv.z) > 1e-6) ship.kick(res.dv);
  const now = performance.now();
  if (res.damage > 2e-4 && now - ringNoteAt > 1500) {
    ringNoteAt = now;
    const big = res.hits.length ? `, ${res.hits.length} piece${res.hits.length > 1 ? 's' : ''} struck (largest ${(2 * Math.max(...res.hits.map((h) => h.radius))).toFixed(1)} m)` : '';
    say(`RING ICE at ${res.speed.toFixed(1)} m/s${big}: hull ${(ship.hull * 100).toFixed(1)}%`, 5000);
  }
}
/**
 * The next crossing of a ring plane on her predicted path (her own orbit, or
 * the legs planned) that would cost her more than the autopilot allows
 * (sim/ringsafe.ts), for the warp and the HUD. Looked at four times a second.
 */
let ringAheadAt = -Infinity, ringAheadDip: RingDip | null = null;
function ringAhead(): RingDip | null {
  const now = performance.now();
  if (now - ringAheadAt > 250) {
    ringAheadAt = now;
    ringAheadDip = cross.ship || ship.docked || ship.landed || ship.crashed || !patches.some((p) => p.parent.def.rings) ? null
      : ringDip(patches, { massKg: ship.airMass, hull: ship.hullSpheres, plannedOnly: false, after: state.t });
  }
  return ringAheadDip && ringAheadDip.t >= state.t ? ringAheadDip : null;
}
/** The HUD's warning of a harmful ring crossing ahead (within 30 days). */
function ringAheadLine(): string | null {
  const d = ringAhead();
  if (!d || d.t - state.t > 30 * 86400) return null;
  return `rings   <b>crosses the ${d.ring}</b> of ${d.body.def.name} in ${fmtDuration(d.t - state.t)} at ${fmtSpeed(d.speed)} against the ice: ${ringLossText(d.loss)}`;
}
/**
 * Warp at most while she moves through the ring's layer against it at RING_SAFE or more: a frame carries her a chunk or two.
 * Ahead of a harmful crossing of any world's rings on her path, easing down so it is at least 5 s away at the warp set.
 */
function ringWarpMax(): number {
  const d = ringAhead();
  let ahead = WARPS.length - 1;
  if (d && d.loss > PLAN_LOSS) while (ahead > 0 && WARPS[ahead] * 5 > d.t - state.t) ahead--;
  return Math.min(ahead, ringLayerWarpMax());
}
function ringLayerWarpMax(): number {
  const w = ringWorld();
  if (!w || cross.ship || ship.parent.def.id !== 'saturn' || ship.docked || ship.landed) return WARPS.length - 1;
  const reach = Math.max(...hullFor(flownClass().id).map((h) => Math.hypot(h.at.x, h.at.y, h.at.z) + h.r));
  const s = speedInLayer(w.hitter, ship.r, ship.v, reach);
  if (s < RING_SAFE) return WARPS.length - 1;
  let i = WARPS.length - 1;
  while (i > 0 && WARPS[i] * (1 / 30) * s > 40) i--;
  return i;
}
registerSaveSection('rings', {
  save: () => ({ gone: ringWorld()?.record.save() ?? [] }),
  load: (d) => ringLoad((d as { gone?: unknown } | null)?.gone ?? []),
  reset: () => ringLoad([]),
});
/** From a save: the record, and its taken pieces as bodies (any other piece body made since goes, unless a ship is at it). */
function ringLoad(list: unknown): void {
  const w = ringWorld();
  if (!w) return;
  w.record.load(list);
  w.hitter.reset();
  const keep = new Set(w.record.taken());
  for (const b of sys.bodies.filter(isRingPiece)) {
    if (keep.has(b.def.id) || b === ship.parent || fleet.ships.some((fs) => fs.ship.parent === b)) continue;
    dropBoulder(b);
  }
  for (const id of keep) addRingPiece(id);
}

// For poking at from the console.
Object.assign(window, { space: { ensureSystem, listDestinations, cross, orderCarrier, catalogue, sys, ship, state, renderer, targets, AU, scene, flight, lamps, saves, snapshotGame, trade: { econ: () => econ, ui: tradeUi, cargoChanged }, surface: surfaceApi, mining: miningApi, grapple: grappleApi, arms: armsApi, damage: damageApi, whaler: whalerApi, air: airApi, giant: giantApi, tender: tenderApi, boulders: boulderApi, fleet: fleetApi, rover: roverApi, ocean: { ...oceanApi, play: underApi }, life: lifeApi, npc: npcApi, combat: combatApi, board: boardApi, apollo: apolloApi, rama: ramaApi, comet: cometApi, controls: { toggle: () => controlsUi.toggle(), open: () => controlsUi.open, context: controlContext, touch: touchOn, press: pressKey } } });
/** window.space.shiphit: ship against ship (sim/shiphit.ts), for the console and test scripts. */
/**
 * window.space.dock: choosing a docking port (sim/portchoice.ts), for the console and test scripts. The station is the
 * one given (id or name), else the autopilot's destination if it has ports, else the nearest station round her world,
 * else the one a port is booked at.
 */
(window as unknown as { space: Record<string, unknown> }).space.dock = (() => {
  const stationFor = (id?: string): Body | null => {
    if (id) return sys.bodies.find((b) => (b.def.id === id || b.def.name.toLowerCase() === id.toLowerCase()) && portChoosable(b)) ?? null;
    if (auto.target && portChoosable(auto.target)) return auto.target;
    const n = nearStation();
    if (n && portChoosable(n.station)) return n.station;
    return portChoice?.station ?? null;
  };
  return {
    /** Every port with its state (free, taken by whom, reserved, booked, ...), face or end, near or far side, distance, fit. */
    ports: (stationId?: string) => {
      const st = stationFor(stationId);
      if (!st) return 'No station with ports to choose';
      return portList(st).map((r) => ({ port: r.name, index: r.index, state: r.state, by: r.by, where: r.where, side: r.side, km: +(r.range / 1e3).toFixed(2), fits: r.fits, ok: r.ok, text: portRowText(r, state.t) }));
    },
    /** Book a port by name ("07", "G25") or number (7), or 'auto' for the nearest free. */
    choose: (v: string | number, stationId?: string) => {
      const st = stationFor(stationId);
      if (!st) return 'No station with ports to choose';
      if (v === 'auto') return choosePort(st, 'auto');
      const k = findPort(st, v);
      return k === null ? `${st.def.name} has no port ${v}` : choosePort(st, k);
    },
    /** The booked port (null: auto), and the port the docking autopilot flies to. */
    booked: () => ({
      booked: portChoice ? { station: portChoice.station.def.id, port: portName(portChoice) } : null,
      autopilot: docking instanceof DockPilot ? { station: docking.station.def.id, port: docking.port.name ?? null } : null,
      harbour: nearField.pilotPort,
    }),
  };
})();
(window as unknown as { space: Record<string, unknown> }).space.shiphit = {
  /**
   * Put her `m` metres from a ship, coming straight at her at `speed` m/s, `off` metres abeam of her centre: `id` an NPC
   * the near field flies ('n12': space.npc.promoted()), a hulk ('hulk:1': space.combat.hulk(km) places one), or one of
   * your own ships ('fleet:2', by index). From where she is now, along the line between them.
   */
  ram: (id: string, speed = 3, m = 300, off = 0): string => {
    if (ship.docked || ship.landed || ship.crashed) return 'Undock (or lift off) first';
    const P = ship.parent;
    let pos: Vec3 | null = null, vel: Vec3 | null = null, name = id;
    const n = nearField.ships().find((x) => x.id === id);
    const hk = hulks.find((x) => x.h.id === id)?.h;
    const fs = id.startsWith('fleet:') ? fleet.ships[Number(id.slice(6))] : undefined;
    if (n) { pos = n.pos; vel = n.vel; name = npcLabel(n.ship); }
    else if (hk && hk.body.parent === P) { pos = hk.body.pos; vel = hk.body.vel; name = hk.name; }
    else if (fs && fs !== fleet.current && !fs.carriedBy && fs.ship.parent === P) {
      pos = vec3(P.pos.x + fs.ship.r.x, P.pos.y + fs.ship.r.y, P.pos.z + fs.ship.r.z);
      vel = vec3(P.vel.x + fs.ship.v.x, P.vel.y + fs.ship.v.y, P.vel.z + fs.ship.v.z);
      name = fs.name;
    }
    if (!pos || !vel) return `No ship ${id} near her (an NPC within the near field, a hulk round ${P.def.name}, or fleet:i)`;
    const tr = vec3(pos.x - P.pos.x, pos.y - P.pos.y, pos.z - P.pos.z), tv = vec3(vel.x - P.vel.x, vel.y - P.vel.y, vel.z - P.vel.z);
    let d = vec3(ship.r.x - tr.x, ship.r.y - tr.y, ship.r.z - tr.z);
    let L = Math.hypot(d.x, d.y, d.z);
    if (!(L > 1)) { d = vec3(0, 0, 1); L = 1; }
    d = vec3(d.x / L, d.y / L, d.z / L);
    const side = Math.abs(d.z) < 0.9 ? vec3(-d.y, d.x, 0) : vec3(1, 0, 0);
    const sl = Math.hypot(side.x, side.y, side.z);
    // Nothing else flies her: no burn, throttle, autopilot or keeping beside a ship (setFlight does nothing during a burn).
    ship.burn = null;
    ship.armed = false;
    ship.nodes = [];
    ship.controls.main = 0;
    ship.aim = null;
    npcHold = null;
    npcChase = null;
    bgo.target = null;
    setFlight(true);
    stopDocking();
    auto.target = null;
    ship.setFree(true);
    const ab = vec3((side.x / sl) * off, (side.y / sl) * off, (side.z / sl) * off);
    ship.r.x = tr.x + d.x * m + ab.x; ship.r.y = tr.y + d.y * m + ab.y; ship.r.z = tr.z + d.z * m + ab.z;
    // Aimed through Earth's (her parent's) pull: where the other will be when she gets there, not along a straight line.
    // A ship lying still near a station keeps her place against it; anything else coasts.
    const T = m / Math.max(speed, 1e-3), mu = P.def.mu;
    const st = (n?.still || fs?.ship.docked) ? stations.find((b) => b.parent === P && Math.hypot(b.relPos.x - tr.x, b.relPos.y - tr.y, b.relPos.z - tr.z) < 50e3) : undefined;
    const el = elementsFromState(tr, tv, mu, state.t);
    const target = (t: number, out: Vec3): Vec3 => {
      if (st) {
        stateAt(st.def.elements!, st.orbitMu, t, out);
        out.x += tr.x - st.relPos.x + ab.x; out.y += tr.y - st.relPos.y + ab.y; out.z += tr.z - st.relPos.z + ab.z;
      } else {
        stateAt(el, mu, t, out);
        out.x += ab.x; out.y += ab.y; out.z += ab.z;
      }
      return out;
    };
    const v = aimAt(mu, ship.r, vec3(tv.x - d.x * speed, tv.y - d.y * speed, tv.z - d.z * speed), state.t, T, target);
    Object.assign(ship.v, v);
    ship.q = lookAlong(vec3(-d.x, -d.y, -d.z));
    ship.w.x = ship.w.y = ship.w.z = 0;
    state.warp = 0;
    return `${m} m from ${name}, closing at ${speed} m/s${off ? `, aimed ${off} m abeam of her centre` : ''} (aimed through ${P.def.name}'s pull: a straight line would curve aside): contact within ${T.toFixed(0)} s`;
  },
  /** The last blow: who, when, and the figures. */
  last: () => lastShipHit,
};
/**
 * Lining an orbit up over a place (src/sim/overfly.ts): `site` is a base's id
 * or name on the body, or { lat, lon } in degrees.
 *   plan(body, site, { incl, landing })  what it would take from her orbit now
 *   go(body, site, { incl, landing, km }) Go to the body (or reshape the orbit she is in) and line up
 *   next()                               the next pass over the place being watched
 *   sites(body)                          the places offered
 *   lead(body, site)                     the lander's lead for "time it for a landing", s
 */
(window as unknown as { space: Record<string, unknown> }).space.overfly = (() => {
  const where = (bodyId: string, site: string | { lat: number; lon: number; name?: string }) => {
    const b = sys.get(bodyId);
    if (typeof site !== 'string') return { b, o: { name: site.name ?? `${site.lat}, ${site.lon}`, lat: site.lat, lon: site.lon } };
    const s = overflySites(b).find((x) => x.id === site || x.name.toLowerCase() === site.toLowerCase());
    if (!s) throw new Error(`No place ${site} on ${b.def.name}: ${overflySites(b).map((x) => x.name).join(', ') || 'none listed'}`);
    return { b, o: { name: s.name, lat: s.lat, lon: s.lon } };
  };
  type Opt = { incl?: 'match' | 'polar'; pick?: 'auto' | 'cheapest' | 'soonest'; landing?: boolean; km?: number };
  return {
    sites: (bodyId: string) => overflySites(sys.get(bodyId)),
    lead: (bodyId: string, site: string | { lat: number; lon: number }) => { const { b, o } = where(bodyId, site); return overflyLead(b, o, ship); },
    plan: (bodyId: string, site: string | { lat: number; lon: number }, opt: Opt = {}) => {
      const { b, o } = where(bodyId, site);
      if (ship.parent !== b) return `Not in orbit round ${b.def.name}`;
      const p = planOverfly(b, ship.el, ship.t, o, { incl: opt.incl, pick: opt.pick, accel: ship.accel, aimEarly: opt.landing ? overflyLead(b, o, ship) : 0 });
      return { ...p, burnIn: p.tBurn - ship.t, passIn: p.tPass - ship.t };
    },
    go: (bodyId: string, site: string | { lat: number; lon: number }, opt: Opt = {}) => {
      const { b, o } = where(bodyId, site);
      const i = destinations.indexOf(b);
      if (i < 0) return `${b.def.name} is not in the Go to list here`;
      if (ship.docked || ship.landed || ship.burn || surface || cross.ship || ship.clampedTo) return 'Free in space first: undock, lift off, or let the burn finish';
      flight.on = false;
      ship.setFree(false);
      if (ship.free) return 'On a path into the ground: climb to orbit first (3)';
      const km = opt.km ?? (ship.parent === b && ship.el.e < 0.1 ? (ship.el.a - b.def.radius) / 1e3 : (parkingRadius(b) - b.def.radius) / 1e3);
      Object.assign(auto, { target: b, mode: 'now', legs: 0, status: 'Plotting…', arrival: withOverfly(b, { altitude: km * 1e3, overfly: { ...o, incl: opt.incl ?? 'match', pick: opt.pick ?? 'auto', landing: !!opt.landing } }) });
      ship.nodes = [];
      return `Going to ${b.def.name}, ${Math.round(km)} km, lining up over ${o.name}`;
    },
    next: () => {
      const w = overflyWatch;
      if (!w || ship.parent !== w.body) return null;
      const p = nextPass(w.body, ship.el, ship.t, w.site);
      return p && { site: w.site.name, inS: p.t - ship.t, missKm: p.miss / 1e3, landing: w.landing };
    },
    watch: () => overflyWatch && { body: overflyWatch.body.def.id, ...overflyWatch.site, landing: overflyWatch.landing },
  };
})();
(window as unknown as { space: Record<string, unknown> }).space.wings = Object.assign(wingTest.api, { // winged flight: the test craft (src/wingtest.ts) and the gig (src/gigflight.ts)
  /** Buy a gig at the base or float where the flown ship stands (60,000 cr; the fleet panel's yard does the same). */
  buy: () => buyGig(),
  /** Hire one there (200 cr a day, settled when she is handed back). */
  hire: () => buyGig(true),
  /** Test hook: a gig parked at a site (by id; default the base she stands at), free of charge, and flown. */
  gigAt: (siteId?: string) => {
    const site = siteId ? siteFor(siteId) : wingYardHere()?.site;
    if (!site) return `No site ${siteId ?? '(stand at a base, or give its id)'}`;
    const fl = floats.find((f) => f.levels.some((l) => l.site === site));
    const world = sys.get(fl ? fl.body : site.body);
    const no = wingSiteRefusal(world.def, site.groundRadius);
    if (no) return no;
    const q = fleet.buyLanded('gig', world, gigParking(site, world), { id: site.id, name: site.name }, null, state.t, true);
    if (!q.ok) return q.reason;
    econ.account.credits += q.credits; // (free)
    fleetChanged();
    return switchShip(q.index!);
  },
  /** Fly the first gig of the fleet (or gig number n). */
  fly: (n = 0) => {
    const i = fleet.ships.map((fs, k) => (SHIP_CLASSES[fs.cls].wings ? k : -1)).filter((k) => k >= 0)[n];
    return i === undefined ? 'No gig in the fleet: buy one at a base on a world with air (space.wings.buy())' : switchShip(i);
  },
  /** The flown gig now: parked or flying, her readout, holds, hover, brakes, trim, warp cap. */
  gig: () => {
    if (!gig.active()) return 'Not flying a gig';
    const st = gig.state(), o: Record<string, unknown> = { ...st, readout: undefined };
    if (st.readout) for (const [k, v] of Object.entries(st.readout)) o[k] = typeof v === 'number' ? +v.toFixed(2) : v;
    return o;
  },
  /** Roll and climb away (the take-off helper): full power and slats, rotation at twice the stall, gear up, holds 300 m up. */
  takeoff: () => (gig.active() ? gig.takeoff() : 'Not flying a gig'),
  /** Hover where she is (from parked: lift to 30 m), then `land()` again: straight down on her fans. */
  land: () => (gig.active() ? (gig.key('2', false), gig.state()) : 'Not flying a gig'),
  liftoff: () => (gig.active() ? (gig.key('u', false), gig.state()) : 'Not flying a gig'),
  /** Press one of her keys (as from the keyboard). */
  press: (k: string, shift = false) => (gig.active() ? gig.key(k.toLowerCase(), shift) : 'Not flying a gig'),
  /** The strip at a base (by id; default the one she stands at), or every strip on a world (`strips('earth')`). */
  strip: (siteId?: string) => { const site = siteId ? siteFor(siteId) : wingYardHere()?.site; return site ? stripAt(site) ?? 'No strip there' : 'No site'; },
  strips: (bodyId = ship.parent.def.id) => sitesOn(bodyId).map((s) => ({ site: s.id, name: s.name, strip: stripAt(s) && { length: stripAt(s)!.length, bearing: stripAt(s)!.bearing, east: stripAt(s)!.east, north: stripAt(s)!.north }, refusal: sys.has(bodyId) ? wingSiteRefusal(sys.get(bodyId).def, s.groundRadius) : null })),
  /** Can a gig fly on a world (by id): her envelope's answer, with the number. */
  flyable: (bodyId = ship.parent.def.id) => (sys.has(bodyId) ? wingEnvelope(sys.get(bodyId).def, WING_CLASSES.gig).refusal ?? 'flyable' : 'No body'),
});
(window as unknown as { space: Record<string, unknown> }).space.fx = fx.debug; // render/fx.ts: effect switches and timings
// Floating stations (sim/aerostat.ts; docs/giants.md G5): figures, and the Lighter down to the deck.
(window as unknown as { space: Record<string, unknown> }).space.aerostat = {
  /** A floating station's figures now (default the first: Leeway Float at Venus): level, air, lift margin, where it is, the wind. */
  info: (id?: string) => {
    const f = id ? floats.find((x) => x.def.id === id) : floats[0];
    if (!f) return `No floating station ${id ?? ''}`;
    const at = floatLatLon(f, state.t);
    return {
      id: f.def.id, name: f.def.name, body: f.body, gas: f.gas,
      levelKm: +(f.level / 1e3).toFixed(3), deckKm: +(f.deckHeight / 1e3).toFixed(3),
      pressureBar: +(f.pressure / 1e5).toFixed(3), temperatureK: +f.temperature.toFixed(1),
      massT: f.mass / 1000, envelopes: f.count, envelopeDiameterM: 2 * f.envelope, liftKgM3: +f.lift.toFixed(4),
      liftMarginT: Math.round(f.margin / 1000), liftMarginPct: +(100 * f.marginShare).toFixed(1),
      oneEnvelopeLost: { levelKm: +(f.levelOneLost / 1e3).toFixed(3), liftMarginT: Math.round(f.marginOneLost / 1000) },
      liftMN: +(f.liftN / 1e6).toFixed(0), envelopeVolumeKm3: +(f.volume / 1e9).toFixed(3), swayPeriodIfPendulumS: Math.round(f.swayPeriod),
      decks: f.levels.map((l) => ({ site: l.site.id, heightKm: +(l.height / 1e3).toFixed(3), pressureBar: +(l.pressure / 1e5).toFixed(3), temperatureK: +l.temperature.toFixed(1) })),
      stack: { clearM: f.stack.clear, spacingM: f.stack.spacing, deckDiameterM: 2 * f.deckRadius, spotRadiusM: f.stack.padRadius, openingM: +f.stack.opening.toFixed(0), sizedFor: f.stack.tallest.name, fits: f.stack.fit },
      bobPeriodS: +((2 * Math.PI) / f.omega).toFixed(0),
      lat: at.lat, lon: +at.lon.toFixed(4), windMs: +f.wind.toFixed(1), driftDays: +(f.period / 86400).toFixed(2),
      deckFrame: { lat: f.site.lat, lon: f.site.lon, venusLon: +deckToBodyLon(f, f.site.lon, state.t).toFixed(4) },
      landed: ship.landed?.deck === f.def.id,
    };
  },
  /** From a low orbit round its world: down onto a deck (the entry guidance, as space.air.land), from the side: level 1 (top) to 5; id the station's (default the first). */
  land: (level = 1, id?: string) => landAtPad((id ? floats.find((x) => x.def.id === id) : floats[0])?.levels[level - 1]?.site.id ?? 'none'),
  /** Go to it from anywhere (the autopilot to a low orbit round its world, then down to the deck). Landers only. */
  goto: (id?: string, mode: PlanMode = 'now') => {
    const f = id ? floats.find((x) => x.def.id === id) : floats[0];
    if (!f) return `No floating station ${id ?? ''}`;
    goToSite(f.site, mode);
    return auto.status || surface?.status || 'Going';
  },
};
/** window.space.memory(): JS heap (Chrome), GPU objects, and the CPU copies let go after upload (render/release.ts), MB. */
(window as unknown as { space: Record<string, unknown> }).space.memory = () => {
  const mb = (n: number) => Math.round(n / 1048576);
  const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
  const gpu = renderer.info.memory as unknown as Record<string, number>;
  return {
    heapMB: heap === undefined ? null : mb(heap),
    gpu: { textures: gpu.textures, texturesMB: mb(gpu.texturesSize ?? 0), geometries: gpu.geometries, attributesMB: mb((gpu.attributesSize ?? 0) + (gpu.indexAttributesSize ?? 0)) },
    released: { textures: released.textures, texturesMB: mb(released.textureBytes), geometries: released.geometries, geometryMB: mb(released.geometryBytes) },
    // The budget (render/membudget.ts): MB; resident entries largest first, with their priority (pixels); those evicted under pressure.
    ...(() => {
      const r = mem.report();
      return { budget: r.budgetMB, used: r.usedMB, tracked: r.trackedMB, resident: r.resident, evicted: r.evicted, evictions: r.evictions, nearCaps: { ...nearCaps } };
    })(),
  };
};
/** window.space.tiles(): the tiled photographs (render/planettiles.ts): per globe, its atlas, the tiles wanted (level/x_y and pixels a texel) and held (with fade). */
(window as unknown as { space: Record<string, unknown> }).space.tiles = () => ({
  on: TILES_ON, slots: TILE_SLOTS * TILE_SLOTS,
  globes: skins.filter((k) => k.tiles).map((k) => ({ ...k.tiles!.report(), base: k.hi ? 'base' : k.lo && !k.loGone ? 'small' : 'none' })),
});
/** window.space.rings: Saturn's rings (sim/rings.ts, render/rings.ts). view('lit'|'unlit'|'shadow'|'ringshadow'|'edge', km) puts the camera there. */
/** window.space.shadows: the flown ship's shadow on the ground (render/shadows.ts); the terrain's own (terrain*) and rocks', bases' and Tranquility's (casters*) (stage 2). */
(window as unknown as { space: Record<string, unknown> }).space.shadows = {
  /** On or off (on by default; drawn only while she is within a few km of drawn ground with the Sun up). */
  on: (v = true) => {
    shadows.enabled = v;
    if (!v) shadows.off();
    return shadows.info();
  },
  /** Frustum (half-width, far, reach, texel), map size, casters, fill, penumbra strength, CPU ms of the pass. */
  info: () => ({
    ...shadows.info(), switchedOn: shadowOn,
    receiving: { patch: !!closeUp.patch?.mesh.receiveShadow, rocks: rockLayer.group.children.some((m) => m.receiveShadow) },
  }),
  /** Her own hull takes her shadow too (off by default; the first switch compiles her materials' shadowed shaders). */
  self: (v = true) => (shadows.self(v), v),
  /** Show the map in the lower left corner, and darken a little the ground where the map is read (its footprint). */
  debug: (v = true) => (shadows.debug(v), v),
  /** The terrain shadowing itself (render/terrainshadow.ts): grids, sizes, build ms. */
  terrain: (v?: boolean) => {
    if (v !== undefined) {
      terrainShadows.enabled = v;
      if (!v) terrainShadows.off();
    }
    return terrainShadows.info();
  },
  /** Rocks, bases and Tranquility Base's hardware casting (render/castershadows.ts): map size, texel, reach, casters, CPU ms. */
  casters: (v?: boolean) => {
    if (v !== undefined) {
      casterShadows.enabled = v;
      if (!v) casterShadows.off();
    }
    return casterShadows.info();
  },
  /** Light share at the ground under the eye from the terrain's grids (the CPU mirror of the shader), and the ground height there. */
  terrainAt: () => {
    const p = closeUp.patch;
    if (!p) return null;
    const e = tw.copy(p.mesh.position).negate().applyQuaternion(tq.copy(p.mesh.quaternion).invert());
    const h = terrainShadows.heightAt(e.x, e.y);
    return h === null ? null : { ground: +h.toFixed(2), lit: +terrainShadows.litAt(e.x, e.y, h).toFixed(3), eyeHeight: +(e.z - h).toFixed(1) };
  },
};
/** The ringed planet a hook means: the one named, the one she is at, or Saturn. */
const ringBody = (id?: string): Body => (id ? sys.get(id) : hasRings(ship.parent) ? ship.parent : sys.get('saturn'));
/** A radius asked for, km, or the Cassini Division's middle (else the middle of the rings). */
function ringKm(b: Body, km?: number): number {
  if (km !== undefined) return km;
  const R = rings.get(b.def.id), cd = R ? ringPresets(R).find((p) => /Cassini/.test(p.name)) : undefined;
  return cd?.km ?? (b.def.rings!.inner + b.def.rings!.outer) / 2e3;
}
(window as unknown as { space: Record<string, unknown> }).space.rings = {
  info: () => {
    const b = sys.get('saturn'), z = bodyFrame(b, state.t).z, sun = sys.get('sun').pos;
    const B = sunElevation({ x: b.pos.x - sun.x, y: b.pos.y - sun.y, z: b.pos.z - sun.z }, z);
    return { sunElevationDeg: +(B * 180 / Math.PI).toFixed(3), litFace: B >= 0 ? 'north' : 'south', date: new Date((state.t + J2000_UNIX) * 1000).toISOString().slice(0, 10) };
  },
  tau: (km: number) => { const R = rings.get('saturn'); return R ? { tau: tauAt(R, km * 1e3), region: regionAt(R, km * 1e3)?.name ?? null } : null; },
  /**
   * Ring orbit (sim/ringorbit.ts): plan and go, to `km` from the centre (default the Cassini Division's middle)
   * of `body` (default the planet she is at, if it has rings, else Saturn). mode 'now', 'cheapest' or 'fast'.
   */
  orbit: (km?: number, body?: string, mode: PlanMode = 'now') => {
    const b = ringBody(body);
    return startRing(b, mode, ringKm(b, km) * 1e3);
  },
  /** The dry run only: days, delta-v, tanks, the routes weighed; nothing is flown. */
  orbitPlan: (km?: number, body?: string, mode: PlanMode = 'now') => {
    const b = ringBody(body), p = planRingOrbit(ship, b, ringKm(b, km) * 1e3, mode);
    return { ...p, burns: p.burns.map((x) => ({ ...x, dv: +x.dv.toFixed(2), when: dateOf(x.t) })), line: p.ok ? ringPlanLine(p) : p.reason };
  },
  /** The ring orbit autopilot now (null if off), and where she is against the ring. */
  orbitState: () => {
    const P = ship.parent;
    const rs = hasRings(P) ? ringState(P, ship.r, ship.v) : null;
    return {
      pilot: ringPilot ? { status: ringPilot.status, burns: ringPilot.burns.length, dv: +ringPilot.dv.toFixed(1) } : null,
      ring: rs && { km: +(rs.rho / 1e3).toFixed(3), heightM: +rs.height.toFixed(1), bobM: +rs.bob.toFixed(1), againstIceMs: +rs.rel.toFixed(4) },
    };
  },
  /** The named places to go to in the rings. */
  places: (body?: string) => { const R = rings.get(ringBody(body).def.id); return R ? ringPresets(R) : []; },

  /** Put the ship in the ring plane at `km` from Saturn's centre, `heightM` off it (positive: the sunlit face; negative: the unlit face), moving `relMs` faster than the local ring along it; `where`: 'day', 'shadow' (in Saturn's shadow) or degrees round from the Sun. */
  enter: (km = 130000, heightM = 30, relMs = 0, where: 'day' | 'shadow' | number = 'day', upMs = 0) => toRing(km, heightM, relMs, where, upMs),
  /**
   * Cross the ring (a test of R3's collisions): `belowM` m off the plane on the unlit side (default 150), moving
   * at `upMs` m/s straight through it to the sunlit side, nose first (her bow along the pole); hull mended first.
   */
  cross: (upMs = 5, km = 130000, belowM = 150, where: 'day' | 'shadow' | number = 'day') => {
    const msg = toRing(km, -belowM, 0, where, upMs);
    const B = ringBasis(sys.get('saturn').def), up = vec3(B.z.x, B.z.y, B.z.z), sideways = Math.abs(up.z) < 0.9 ? vec3(0, 0, 1) : vec3(1, 0, 0);
    const sun = sys.get('sun').pos, sat = sys.get('saturn').pos;
    const lit = (sun.x - sat.x) * up.x + (sun.y - sat.y) * up.y + (sun.z - sat.z) * up.z >= 0 ? 1 : -1;
    const fw = vec3(up.x * lit, up.y * lit, up.z * lit);
    const sd = vec3(fw.y * sideways.z - fw.z * sideways.y, fw.z * sideways.x - fw.x * sideways.z, fw.x * sideways.y - fw.y * sideways.x);
    const n = Math.hypot(sd.x, sd.y, sd.z);
    const sdn = vec3(sd.x / n, sd.y / n, sd.z / n);
    ship.q = qFromAxes(fw, sdn, vec3(fw.y * sdn.z - fw.z * sdn.y, fw.z * sdn.x - fw.x * sdn.z, fw.x * sdn.y - fw.y * sdn.x));
    return msg;
  },
  /** Pieces she could take with the grapple (CAPTURE_MIN and up) within `radiusM`, nearest first: id, distance, size, tonnes. */
  pieces: (n = 8, radiusM = 150, minSize = CAPTURE_MIN) => {
    const w = ringWorld();
    if (!w || ship.parent.def.id !== 'saturn') return 'not at Saturn';
    const B = w.hitter.B, r = ship.r;
    const p = { x: r.x * B.x.x + r.y * B.x.y + r.z * B.x.z, y: r.x * B.y.x + r.y * B.y.y + r.z * B.y.z, z: r.x * B.z.x + r.y * B.z.y + r.z * B.z.z };
    return w.field.piecesNear(state.t, p, radiusM, minSize, n).map(({ piece: pc, d }) => ({
      id: pieceId(pc), m: +d.toFixed(1), diameterM: +(2 * pc.s).toFixed(2), tonnes: +((4 / 3) * Math.PI * pc.s ** 3 * 0.5).toFixed(2),
    }));
  },
  /** Take a piece out of the field as a body (by id; default the nearest of a metre and up within 150 m) and look at it. Then space.grapple.clampHere() or 5. */
  take: (id?: string) => {
    const b = id ? addRingPiece(id) ?? null : takeNearestPiece();
    if (!b) return id ? `No piece ${id}` : `No piece of a metre or more within ${TAKE_RANGE} m`;
    const v = viewOfBody.get(b);
    if (v) setFocus(v.target);
    state.dist = Math.max(20, b.def.radius * 12);
    return `${b.def.name} (${b.def.id}), ${(rockMass(b) / 1000).toFixed(1)} t of water ice: out of the field for good. Clamp on: 5`;
  },
  /** Pieces out of the field: taken (bodies now) and knocked out by ships. */
  gone: () => ringWorld()?.record.entries() ?? [],
  /** Ring pieces near the ship (sim/ringfield.ts): within `radiusM`, at least `minSize` m in radius, nearest first. */
  near: (radiusM = 100, minSize = 0.3, n = 20) => {
    const f = ringNearFor();
    if (!f || ship.parent.def.id !== 'saturn') return 'not at Saturn';
    const B = ringBasis(ship.parent.def), r = ship.r;
    const p = { x: r.x * B.x.x + r.y * B.x.y + r.z * B.x.z, y: r.x * B.y.x + r.y * B.y.y + r.z * B.y.z, z: r.x * B.z.x + r.y * B.z.y + r.z * B.z.z };
    const t0 = performance.now();
    const list = f.field.piecesNear(state.t, p, radiusM, minSize, n);
    return {
      ms: +(performance.now() - t0).toFixed(1),
      pieces: list.map(({ piece: pc, pos, d }) => ({
        m: +d.toFixed(2), radiusM: +pc.s.toFixed(3), above: +(pos.z - p.z).toFixed(2),
        id: pieceId(pc), massT: +((4 / 3) * Math.PI * pc.s ** 3 * 0.5).toFixed(3),
      })),
    };
  },
  /** The near field's figures: pieces drawn, draw calls, CPU times, the eye's place in the rings. */
  field: () => (ringNear ? { ...ringNear.stats, drawCalls: ringNear.drawCalls() } : 'not built (the eye has not been near the rings)'),
  /** Sprite budget: 'low' | 'medium' | 'high'. */
  quality: (q: RingQuality) => { ringQuality = q; ringNear?.setQuality(q); return q; },
  /** Switch the near field off (R1's disc alone) or on. */
  on: (v = true) => { ringNearOn = v; return v; },
  /** Switch the near field's layers one by one, to measure what costs: e.g. parts({ haze: false }). Returns the switches. */
  parts: (p: Partial<{ haze: boolean; sprites: boolean; meshes: boolean }> = {}) => (ringNearFor() ? Object.assign(ringNear!.parts, p) : 'no rings'),
  view: (kind: RingView = 'lit', km = 450000) => {
    const t = targets.find((x) => x.body?.def.id === 'saturn');
    if (!t?.body) return 'no Saturn here';
    setFocus(t);
    const sun = sys.get('sun').pos, p = t.body.pos, l = Math.hypot(sun.x - p.x, sun.y - p.y, sun.z - p.z);
    const d = ringViewDirection(kind, bodyFrame(t.body, state.t).z, { x: (sun.x - p.x) / l, y: (sun.y - p.y) / l, z: (sun.z - p.z) / l });
    state.yaw = Math.atan2(d.y, d.x);
    state.pitch = Math.asin(Math.max(-1, Math.min(1, d.z)));
    state.dist = km * 1e3;
    return kind;
  },
};
