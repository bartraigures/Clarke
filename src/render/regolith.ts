// Regolith's reflection in the shaders (docs/surfacegfx.md S1; the
// arithmetic and its tests are render/lightmath.ts): a lighting model that
// takes three.js's physical one and replaces its direct diffuse term (Lambert)
// by Lambert times the regolith factor, a Lommel-Seeliger share and the
// opposition surge, for every direct light (the sun, planetshine, floodlights).
// Indirect light (the ambient and the sky's) is left as it was, and there is
// no specular: the grounds it is put on are fully matte.
//
// Put on: the close-up patch (render/grounddetail.ts, every world without a
// ground cover), the rocks (render/rockfield.ts) and the globes of the same
// worlds (main.ts), with the same figures, so the patch's rim and the globe
// beyond it agree. Each material gets its figures as uniforms (from its
// world's ground family: lightmath.ts PHOTOMETRY), so worlds share shaders.
// REGOLITH.on (space.surface.layers({ surge: false })) puts Lambert back.
import * as THREE from 'three/webgpu';
import { BRDF_Lambert, clamp, diffuseColor, float, max, min, mix, normalView, positionViewDirection, sqrt, uniform } from 'three/tsl';
import { LAMBERT, LS_CAP, photometryNorm, type Photometry } from './lightmath';

type F = THREE.Node<'float'>;
type UF = THREE.UniformNode<'float', number>;

/** Shared by every material with the model: 1 on, 0 Lambert. */
export const REGOLITH = { on: uniform(1) };

/** A material's figures, as uniforms (with their normalisation). */
export interface PhotometryUniforms {
  w: UF;
  B0: UF;
  h: UF;
  c: UF;
  K: UF;
  /** The figures now. */
  figures: Photometry;
  set(p: Photometry): void;
}

export function photometryUniforms(p: Photometry = LAMBERT): PhotometryUniforms {
  const u: PhotometryUniforms = {
    w: uniform(0), B0: uniform(0), h: uniform(0.1), c: uniform(1), K: uniform(1), figures: p,
    set(q) {
      const n = photometryNorm(q);
      u.w.value = q.w; u.B0.value = q.B0; u.h.value = q.h; u.c.value = n.c; u.K.value = n.K;
      u.figures = q;
    },
  };
  u.set(p);
  return u;
}

/** The factor on Lambert (lightmath.ts regolithFactor), from the cosines to the sun (mu0), to the eye (mu), and the phase angle's. */
export function regolithNode(mu0: F, mu: F, cosg: F, u: PhotometryUniforms): F {
  const ls = min(LS_CAP, u.c.div(max(mu0.add(mu), 0.05)));
  const cg = clamp(cosg, -0.999, 1);
  const t = sqrt(float(1).sub(cg).div(float(1).add(cg)));
  const B = u.B0.div(float(1).add(t.div(u.h)));
  const f = float(1).sub(u.w).add(u.w.mul(ls)).mul(float(1).add(B)).div(u.K);
  return mix(float(1), f, REGOLITH.on) as unknown as F;
}

class RegolithLightingModel extends THREE.PhysicalLightingModel {
  constructor(private readonly u: PhotometryUniforms) {
    super();
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  direct({ lightDirection, lightColor, reflectedLight }: any): void {
    const mu0 = normalView.dot(lightDirection).clamp() as unknown as F;
    const mu = max(normalView.dot(positionViewDirection), 0) as unknown as F;
    const cosg = (lightDirection as THREE.Node<'vec3'>).dot(positionViewDirection) as unknown as F;
    const f = regolithNode(mu0, mu, cosg, this.u);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    reflectedLight.directDiffuse.addAssign((mu0 as any).mul(lightColor).mul(f).mul((BRDF_Lambert as any)({ diffuseColor: diffuseColor.rgb })));
  }
}

/**
 * Give a (node) material the regolith model with these figures. Before it is
 * first drawn. Its own key (`lightingKind`) keeps its program apart from a
 * plain material's with the same nodes.
 */
export function regolithLighting(m: THREE.Material, u: PhotometryUniforms): void {
  const mm = m as unknown as { setupLightingModel: () => unknown; lightingKind?: string; needsUpdate: boolean };
  mm.setupLightingModel = () => new RegolithLightingModel(u);
  mm.lightingKind = 'regolith';
  mm.needsUpdate = true;
}
