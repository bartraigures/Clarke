// Surface shuttle: a squat four-legged lander that works between a surface
// base and low orbit (ferry and set dressing for now). Plain working
// hardware: a foil-wrapped descent stage with four spherical tanks and four
// engine bells under it, a white pressurised crew and cargo module on top
// with a docking port at its crown, thruster quads round the shoulders, and
// four splayed legs on round feet. Informed by art/concepts/moonbase-b.png
// (the shuttle parked beside the base). No livery, no markings.
//
// Axes as for the Packet: +X is the THRUST AXIS and, landed, LOCAL UP (the
// engines fire towards -X, the docking port faces +X); +Y and +Z are the two
// level directions (Y "port", Z the side with the hatch and ladder). Like
// buildPacket the returned group is scaled by SCALE, so main.ts can treat
// both alike; the parts are laid out in metres inside it.
//
// The origin is the middle of the crew module's floor, LANDER.foot above
// the ground when standing on its legs.
import * as THREE from 'three/webgpu';

/** Metres per design unit (the same as the Packet's). */
export const SCALE = 2.5;

/** Shape figures, metres. */
export const LANDER = {
  /** Thrust axis and, standing, local up: ship +X. */
  thrustAxis: [1, 0, 0] as const,
  upAxis: [1, 0, 0] as const,
  /** From the origin back along -X to the soles of the feet. */
  foot: 11,
  /** Radius of the circle the feet stand on. */
  span: 10.5,
  /** Overall height, feet to the top of the docking port. */
  height: 28.4,
  /** Docking port face, from the origin along +X. */
  port: 17.4,
};

const WHITE = new THREE.MeshStandardMaterial({ color: 0xdcdad4, roughness: 0.75, metalness: 0.05 });
const GREY = new THREE.MeshStandardMaterial({ color: 0x8e9196, roughness: 0.55, metalness: 0.6 });
const DARK = new THREE.MeshStandardMaterial({ color: 0x2f3033, roughness: 0.7, metalness: 0.45 });
const FOIL = new THREE.MeshStandardMaterial({ color: 0xc9a24a, roughness: 0.35, metalness: 0.85 });
const BELL = new THREE.MeshStandardMaterial({ color: 0x2c2826, roughness: 0.45, metalness: 0.85, side: THREE.DoubleSide });
const GLASS = new THREE.MeshStandardMaterial({ color: 0x10161d, roughness: 0.2, metalness: 0.3, emissive: 0xffd9a0, emissiveIntensity: 0.35 });
const AMBER = new THREE.MeshBasicMaterial({ color: 0xffb347 });

/** A cylinder (or frustum) along X from x0 (radius r0) to x1 (radius r1). */
function tubeX(g: THREE.Object3D, mat: THREE.Material, x0: number, x1: number, r0: number, r1: number, sides = 16, open = false) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, x1 - x0, sides, 1, open), mat);
  m.rotation.z = -Math.PI / 2;
  m.position.x = (x0 + x1) / 2;
  g.add(m);
  return m;
}

/** A strut (thin box) between two points. */
function strut(g: THREE.Object3D, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, w: number) {
  const d = new THREE.Vector3().subVectors(b, a);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(w, w, d.length(), 6), mat);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  g.add(m);
  return m;
}

export function buildLander(): THREE.Group {
  const outer = new THREE.Group();
  outer.scale.setScalar(SCALE);
  const g = new THREE.Group();
  g.scale.setScalar(1 / SCALE);
  outer.add(g);

  // ---- descent stage: an eight-sided foil-wrapped box, x -7 .. -1.5
  const deck = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 6.2, 5.5, 8), FOIL);
  deck.rotation.z = -Math.PI / 2;
  deck.rotation.x = Math.PI / 8;
  deck.position.x = -4.25;
  g.add(deck);
  tubeX(g, GREY, -1.6, -1.2, 6.3, 6.3, 8).rotation.x = Math.PI / 8; // upper deck rim
  tubeX(g, DARK, -7.3, -7.0, 6.3, 6.3, 8).rotation.x = Math.PI / 8; // heat-shield floor
  // Four spherical propellant tanks standing proud in the bays between the legs.
  for (let k = 0; k < 4; k++) {
    const a = (k + 0.5) * (Math.PI / 2);
    const s = new THREE.Mesh(new THREE.SphereGeometry(2.3, 16, 10), GREY);
    s.position.set(-4.2, 5.3 * Math.cos(a), 5.3 * Math.sin(a));
    g.add(s);
  }
  // Four engines under the stage, slightly canted out.
  const profile: THREE.Vector2[] = [];
  for (let k = 0; k <= 10; k++) {
    const s = k / 10;
    profile.push(new THREE.Vector2(0.45 + 0.75 * Math.pow(s, 0.6), s * 1.9));
  }
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    const e = new THREE.Group();
    e.position.set(-7.3, 2.0 * Math.cos(a), 2.0 * Math.sin(a));
    const bell = new THREE.Mesh(new THREE.LatheGeometry(profile, 20), BELL);
    bell.rotation.z = Math.PI / 2; // throat at the stage floor, opening 1.9 m below it towards -X
    e.add(bell);
    tubeX(e, DARK, 0, 0.4, 0.5, 0.6, 10);
    g.add(e);
  }

  // ---- crew and cargo module: a white cylinder x -1.5 .. 9, then a short cone and the port
  tubeX(g, WHITE, -1.2, 9, 4.4, 4.4, 20);
  tubeX(g, WHITE, 9, 13.5, 4.4, 2.0, 20);
  tubeX(g, GREY, 13.5, 15.6, 1.7, 1.7, 16); // tunnel
  tubeX(g, DARK, 15.6, 16.6, 2.1, 2.1, 16); // docking collar
  tubeX(g, GREY, 16.6, 17.4, 1.9, 1.6, 16); // guide ring
  // Belt of hull ribs and a dark band for the windows on the hatch side (+Z).
  for (const x of [1.5, 5.5]) tubeX(g, GREY, x - 0.15, x + 0.15, 4.5, 4.5, 20);
  for (let k = -2; k <= 2; k++) {
    const w = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.9, 0.2), GLASS);
    const a = k * 0.28;
    w.position.set(7.2, 4.38 * Math.sin(a), 4.38 * Math.cos(a));
    w.rotation.x = -a;
    g.add(w);
  }
  // Hatch, porch and ladder down the leg on the +Z side.
  const hatch = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.6, 0.3), DARK);
  hatch.position.set(0.6, 0, 4.45);
  g.add(hatch);
  const porch = new THREE.Mesh(new THREE.BoxGeometry(0.25, 2.4, 2.2), GREY);
  porch.position.set(-1.1, 0, 5.4);
  g.add(porch);

  // ---- thruster quads at the shoulders
  for (let k = 0; k < 4; k++) {
    const a = (k + 0.5) * (Math.PI / 2);
    const q = new THREE.Group();
    q.position.set(8.2, 4.6 * Math.cos(a), 4.6 * Math.sin(a));
    q.add(new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.9), DARK));
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      // Nozzles fore, aft and either way round the hull.
      const tx = -Math.sin(a), tz = Math.cos(a);
      const dir = new THREE.Vector3(dx, dy * tx, dy * tz).normalize();
      const n = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.1, 0.45, 8, 1, true), BELL);
      n.position.copy(dir).multiplyScalar(0.6);
      n.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      q.add(n);
    }
    g.add(q);
  }
  // Antennae and a mast lamp (amber, on when landed or flying).
  strut(g, GREY, new THREE.Vector3(11, 0, 3.2), new THREE.Vector3(14.5, 0, 4.8), 0.06);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 6), AMBER);
  lamp.position.set(13.6, 2.0, 0);
  g.add(lamp);

  // ---- legs: four, between the tanks' bays (on the Y and Z axes)
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    const r = new THREE.Vector3(0, Math.cos(a), Math.sin(a));
    const at = (x: number, rad: number) => new THREE.Vector3(x, r.y * rad, r.z * rad);
    const foot = at(-LANDER.foot + 0.4, LANDER.span);
    strut(g, GREY, at(-2.2, 5.8), foot, 0.32); // main strut with its shock absorber
    strut(g, DARK, at(-3.8, 6.0), at(-6.0, 7.8), 0.42); // absorber sleeve
    strut(g, GREY, at(-6.8, 5.6), foot, 0.18); // lower brace
    for (const side of [-1, 1]) {
      const t = new THREE.Vector3(0, -r.z, r.y).multiplyScalar(side * 3.2);
      strut(g, GREY, at(-6.8, 5.4).add(t), at(-8.6, 8.4), 0.12); // side braces
    }
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 0.4, 14), GREY);
    pad.rotation.z = -Math.PI / 2;
    pad.position.copy(at(-LANDER.foot + 0.2, LANDER.span));
    g.add(pad);
  }

  // Plume, shown only while the engines fire (name matches the Packet's).
  const plume = new THREE.Mesh(
    new THREE.ConeGeometry(4, 16, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  );
  plume.name = 'plume';
  plume.rotation.z = -Math.PI / 2; // apex up, widening downward
  plume.position.x = -9.2 - 8;
  plume.visible = false;
  g.add(plume);

  return outer;
}

// ---------------------------------------------------------------------
// Landing legs for the Packet (src/render/ships/packet.ts)
// ---------------------------------------------------------------------
//
// The Packet lands on her tail. Her drive bell's rim is 22.5 design units
// (56.25 m) aft of her origin and nothing else can take her weight, so she
// needs legs: four, hinged round the rim of her shield plate at 45 degrees
// between her thruster quads. Stowed they lie forward along the hull;
// deployed they swing out and aft, umbrella-fashion, until their feet are
// 23.4 units (58.5 m, sim/surface.ts PACKET_GEAR.foot) aft of her origin on a
// 6.4 unit (16 m, PACKET_GEAR.span) radius: 2.25 m below the bell's rim.
//
// buildLandingLegs() returns a group in the Packet's DESIGN UNITS: add it to
// the group buildPacket returns (which is scaled by SCALE). setLegDeploy(legs,
// 0..1) swings them.

const HINGE_X = -16.5, HINGE_R = 4.6, FOOT_X = -23.4, FOOT_R = 6.4;
const LEG_LEN = Math.hypot(FOOT_X - HINGE_X, FOOT_R - HINGE_R);
const LEG_OPEN = Math.PI - Math.atan2(FOOT_R - HINGE_R, HINGE_X - FOOT_X);

export function buildLandingLegs(): THREE.Group {
  const legs = new THREE.Group();
  legs.name = 'landing-legs';
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2;
    const r = new THREE.Vector3(0, Math.cos(a), Math.sin(a));
    const pivot = new THREE.Group();
    pivot.position.set(HINGE_X, r.y * HINGE_R, r.z * HINGE_R);
    pivot.userData.axis = new THREE.Vector3(1, 0, 0).cross(r).normalize();
    // The leg lies along the pivot's +X; its foot at the far end.
    const beam = new THREE.Mesh(new THREE.BoxGeometry(LEG_LEN, 0.55, 0.55), GREY);
    beam.position.x = LEG_LEN / 2;
    pivot.add(beam);
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(LEG_LEN * 0.4, 0.8, 0.8), DARK);
    sleeve.position.x = LEG_LEN * 0.25;
    pivot.add(sleeve);
    const foot = new THREE.Group();
    foot.position.x = LEG_LEN;
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.05, 0.25, 14), GREY);
    pad.rotation.z = -Math.PI / 2; // flat across the ship's axis
    pad.position.x = -0.12;
    foot.add(pad);
    pivot.add(foot);
    pivot.userData.foot = foot;
    legs.add(pivot);
  }
  setLegDeploy(legs, 0);
  return legs;
}

const qa = new THREE.Quaternion();
/** Swing the legs: 0 stowed along the hull, 1 standing. Feet stay level (square to the ship's axis). */
export function setLegDeploy(legs: THREE.Object3D, deploy: number): void {
  const d = Math.min(1, Math.max(0, deploy));
  for (const pivot of legs.children) {
    pivot.quaternion.setFromAxisAngle(pivot.userData.axis as THREE.Vector3, d * LEG_OPEN);
    (pivot.userData.foot as THREE.Object3D).quaternion.copy(qa.copy(pivot.quaternion).invert());
  }
}
