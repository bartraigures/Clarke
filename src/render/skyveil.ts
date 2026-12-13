// What the air (and the ground) in front of the sky leaves of it: the stars,
// the Sun's disc and the planets seen from inside or near a world are dimmed
// by the optical depth of its air and cloud decks along the line of sight
// (render/airsky.ts skyTransmission, Beer-Lambert), and nothing outside shows
// below its horizon, wherever the eye is: on the ground, in a cloud deck, or
// in orbit over the night side.
//
// The world in front of the sky (the "occluder") is chosen in main.ts: the
// one whose air the eye is in, else the one that fills most of the view. The
// transmission depends only on the view's cos(zenith) for that world, so it
// is a small table (VEIL_N texels) made on the CPU when the eye's height
// moves; per star pixel one dot, one sqrt and one lookup, and a smooth cut
// at the geometric horizon. Off (no occluder, star flight): nothing changes.
import * as THREE from 'three/webgpu';
import { dot, max, mix, normalize, positionWorld, smoothstep, sqrt, texture, uniform, vec2, vec3 } from 'three/tsl';
import { VEIL_N, fillVeil, skyOf, skyTransmission, type SkyGas } from './airsky';
import { horizonMu, type RGB } from '../sim/clouds';
import type { BodyDef } from '../sim/sol';
import { surfaceRadius } from '../sim/spheroid';

type V3 = THREE.Node<'vec3'>;

export function createSkyVeil() {
  const data = new Float32Array(VEIL_N * 4).fill(1);
  const tex = new THREE.DataTexture(data, VEIL_N, 1, THREE.RGBAFormat, THREE.FloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  const uUp = uniform(new THREE.Vector3(0, 0, 1));
  const uMuH = uniform(-1);
  const uOn = uniform(0);
  /** Half-width of the horizon's cut, in cos(zenith) (about a tenth of a degree). */
  const W = 1.5e-3;

  /** The transmission toward world direction `dir` (unit), as a colour factor: 1 when off. */
  function node(dir: V3 = normalize(positionWorld) as unknown as V3): V3 {
    const up = vec3(uUp);
    const mu = dot(dir, up);
    const v = sqrt(max(mu.sub(uMuH), 0).div(max(uMuH.oneMinus(), 1e-6))).min(1);
    const T = texture(tex, vec2(v.mul((VEIL_N - 1) / VEIL_N).add(0.5 / VEIL_N), 0.5)).rgb;
    const cut = smoothstep(uMuH.sub(W), uMuH.add(W), mu);
    return mix(vec3(1), T.mul(cut), uOn) as unknown as V3;
  }

  let made = { def: null as BodyDef | null, sky: null as SkyGas | null, h: NaN };
  const state = {
    enabled: true,
    /** The world in front of the sky now (null: none), its sky (null: airless) and the eye's height over it, m. */
    def: null as BodyDef | null,
    sky: null as SkyGas | null,
    R: 1,
    h: 0,
    up: new THREE.Vector3(0, 0, 1),
    node,
    /**
     * Each frame: the occluding world (its centre relative to the eye, scene
     * axes, m) or null for none. starK: the star's temperature (the sky's tint).
     */
    update(occ: { def: BodyDef; rel: { x: number; y: number; z: number } } | null, starK = 5772) {
      if (!occ || !state.enabled) {
        uOn.value = 0;
        state.def = null;
        return;
      }
      const d = Math.hypot(occ.rel.x, occ.rel.y, occ.rel.z);
      // Never cut more than the body hides: the smaller radius of an oblate world (a giant's sky stands on its floor, airsky.ts SkyGas.floor).
      const sky = skyOf(occ.def, starK);
      let R = Math.min(occ.def.radius, occ.def.polar ?? occ.def.radius) + (sky?.floor ?? 0);
      if (!(d > 0)) {
        uOn.value = 0;
        return;
      }
      // Inside its air the column over her is the one over the spheroid where she is (as airsky.ts): measured from the
      // smaller radius of an oblate world, an eye at Jupiter's equator was 4,700 km up, over every deck, and saw the stars.
      const top = sky?.air ? sky.air.top : 0;
      const Rs = surfaceRadius(occ.def, { x: -occ.rel.x, y: -occ.rel.y, z: -occ.rel.z }) + (sky?.floor ?? 0);
      if (sky && d - Rs < top) R = Rs;
      const h = Math.max(0, d - R);
      state.up.set(-occ.rel.x / d, -occ.rel.y / d, -occ.rel.z / d);
      uUp.value.copy(state.up);
      uMuH.value = horizonMu(R, h);
      uOn.value = 1;
      state.def = occ.def; state.sky = sky; state.R = R; state.h = h;
      if (made.def !== occ.def || made.sky !== sky || !(Math.abs(h - made.h) <= 0.002 * Math.max(h, sky ? Math.min(sky.hR, sky.hM) : 1e3))) {
        fillVeil(sky, R, h, data);
        tex.needsUpdate = true;
        made = { def: occ.def, sky, h };
      }
    },
    /** The transmission toward a world direction (unit, scene axes), on the CPU: 1s when off. */
    transmit(dir: { x: number; y: number; z: number }, out: RGB = [1, 1, 1]): RGB {
      if (!state.def || uOn.value === 0) {
        out[0] = out[1] = out[2] = 1;
        return out;
      }
      const mu = dir.x * state.up.x + dir.y * state.up.y + dir.z * state.up.z;
      return skyTransmission(state.sky, state.R, state.h, mu, out);
    },
  };
  return state;
}
export type SkyVeil = ReturnType<typeof createSkyVeil>;
