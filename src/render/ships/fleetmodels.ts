// A model for each ship class (src/sim/shipclass.ts), for the fleet's ships
// not being flown, and the Packet's lander cradle (src/sim/fleet.ts CRADLE).
// Every model is a group in metres (scaled by its SCALE, 2.5, like buildPacket)
// with +X forward, so main.ts places them all alike.
import * as THREE from 'three/webgpu';
import { SHIP_CLASSES, partLayoutOf, type ClassId } from '../../sim/shipclass';
import { tagParts } from '../parttags';
import { CRADLE } from '../../sim/fleet';
import { buildPacket, SCALE } from './packet';
import { buildTug } from './tug';
import { buildLander } from './lander';
import { buildAirLander, buildTender } from './airlander';
import { buildBarque } from './barque';
import { buildWhaler } from './whaler';
import { buildPrivateer } from './privateer';
import { buildLugger } from './lugger';
import { buildGig } from './gig';
import { buildPacketArms } from './packetarms';
import { buildBrig } from './brig';
import { buildTransport } from './transport';
import { buildSloop } from './sloop';
import { buildCutter } from './cutter';

let cradleMat: THREE.Material | null = null;

/**
 * The cradle under the Packet's keel, in her design units (add it to the
 * Packet's group): a short pylon from the belly tray down to a docking collar
 * facing straight down, with four latch blocks round it.
 */
export function buildCradle(): THREE.Group {
  cradleMat ??= new THREE.MeshStandardMaterial({ color: 0x8d9197, roughness: 0.45, metalness: 0.85 });
  const g = new THREE.Group();
  g.name = 'cradle';
  const x = CRADLE.pos.x / SCALE, top = -3.9, face = CRADLE.pos.z / SCALE;
  const pylon = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.55, top - face, 16), cradleMat);
  pylon.rotation.x = Math.PI / 2; // cylinder along z
  pylon.position.set(x, 0, (top + face) / 2);
  g.add(pylon);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.08, 8, 32), cradleMat);
  ring.position.set(x, 0, face + 0.04);
  g.add(ring);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4;
    const latch = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.3), cradleMat);
    latch.position.set(x + 0.8 * Math.cos(a), 0.8 * Math.sin(a), face + 0.15);
    g.add(latch);
  }
  return g;
}

/**
 * A ship of this class, in metres. The Packet comes with her cradle and her optional arms (hidden until fitted).
 * The merchant and revenue classes (flown only as prizes) are the traffic's own models; `seed` picks her variant
 * (render/ships/npckit.ts seedOf her NPC id), so a prize looks as she did.
 */
export function buildShipModel(cls: ClassId, seed = 1): THREE.Group {
  const g = buildClassModel(cls, seed);
  tagParts(g, partLayoutOf(SHIP_CLASSES[cls])); // every vertex's part (render/parttags.ts), for the damage looks
  return g;
}
function buildClassModel(cls: ClassId, seed: number): THREE.Group {
  if (cls === 'brig') return buildBrig({ seed });
  if (cls === 'transport') return buildTransport({ seed });
  if (cls === 'sloop') return buildSloop({ seed });
  if (cls === 'cutter') return buildCutter({ seed });
  if (cls === 'hoy') return buildTug();
  if (cls === 'lander') return buildLander();
  if (cls === 'lighter') return buildAirLander();
  if (cls === 'barque') return buildBarque(); // her cradles are part of her; the ships on them are drawn as ships of their own
  if (cls === 'whaler') return buildWhaler(); // her jaw, visor, bars and radiator wings move (setMouth, setWhalerRadiators)
  if (cls === 'privateer') return buildPrivateer(); // her fitted arms are shown by setArms (render/ships/raiderkit.ts)
  if (cls === 'lugger') return buildLugger();
  if (cls === 'gig') return buildGig(); // the flying wing (render/ships/gig.ts), posed by her controls in main.ts
  if (cls === 'tender') return buildTender(); // the Lighter's design, half as big again (airlander.ts)
  const p = buildPacket();
  p.add(buildCradle());
  p.add(buildPacketArms()); // a turret and a clamp, shown when fitted (setArms)
  return p;
}
