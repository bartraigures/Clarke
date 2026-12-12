// The "letter-of-marque trader" (docs/privateer.md 3.7): a Packet's optional
// arms (sim/arms.ts HARDPOINTS.packet), shown only when fitted: a laser turret
// on her roof forward of the roof gear and the boarding clamp's four arms round her docking
// collar at the nose (her pads stop short of the port face). She carries no
// empty mounts: a Packet is a trader first, and the yard bolts them on.
// Add the group to the Packet's model (design units, like render/ships/
// grapple.ts); render/ships/raiderkit.ts setArms shows what is fitted.
import * as THREE from 'three/webgpu';
import { SCALE } from './packet';
import { PACKET_AXIS } from '../../sim/grapple';
import { SHIP_PORT } from '../../sim/docking';
import { V, clampArms, laserTurret, raiderMaterials, slotGroup, turretMount } from './raiderkit';

/** Where her turret stands, m: on her roof just aft of the bridge, forward of the roof gear (packet.ts STATIONS: the roof is 2.8 design units up there). */
export const PACKET_TURRET = { x: 24, z: 2.8 * SCALE };

/** The Packet's arms group, in her design units. Hidden items until setArms shows them. */
export function buildPacketArms(): THREE.Group {
  const k = raiderMaterials();
  const g = new THREE.Group();
  g.name = 'packet-arms';
  const m = new THREE.Group(); // metres inside
  m.scale.setScalar(1 / SCALE);
  g.add(m);
  // The turret, with its ring (the ring comes with it: no empty mount on a trader's roof).
  const t = slotGroup(m, 'turret1', V(PACKET_TURRET.x, 0, PACKET_TURRET.z), V(0, 0, 1));
  turretMount(t, k, V(0, 0, 0), V(0, 0, 1), 2.1);
  laserTurret(t, k, 2.0);
  // The clamp: hinges on the nose's flanks round the docking collar's axis, pads short of the port face.
  const c = slotGroup(m, 'clamp1', V(0, 0, 0), V(0, 0, 1));
  clampArms(c, k, PACKET_AXIS.noseTip - 10, SHIP_PORT.pos.x - 0.5, SHIP_PORT.pos.z, 4.6, 6.8, 3.0, 0.55, Math.PI / 4);
  return g;
}
