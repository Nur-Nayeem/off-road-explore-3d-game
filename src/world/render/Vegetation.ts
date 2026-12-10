import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { createNoise3D, fbm } from "../../utils/noise";
import { createRandom } from "../../utils/random";
import type { SurfaceTextures } from "./TerrainMaterial";

/** Paints a whole geometry with one colour, or a vertical gradient. */
function paintGeometry(geometry: THREE.BufferGeometry, bottom: THREE.Color, top: THREE.Color, y0: number, y1: number, jitter: number, random: () => number) {
  const pos = geometry.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = THREE.MathUtils.clamp((pos.getY(i) - y0) / (y1 - y0), 0, 1);
    c.lerpColors(bottom, top, t).multiplyScalar(1 - jitter + random() * jitter * 2);
    c.toArray(colors, i * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

/** One foliage tier: a cone whose rim droops and whose outline is ragged. */
function foliageTier(radius: number, height: number, y: number, segments: number, random: () => number): THREE.BufferGeometry {
  const cone = new THREE.ConeGeometry(radius, height, segments, 2, true);
  const pos = cone.attributes.position;
  const v = new THREE.Vector3();
  const jitter = Array.from({ length: segments + 1 }, () => 0.75 + random() * 0.5);
  jitter[segments] = jitter[0];
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const rim = 1 - (v.y + height / 2) / height; // 1 at the bottom rim, 0 at the tip
    const angle = Math.atan2(v.z, v.x);
    const k = Math.round(((angle + Math.PI) / (Math.PI * 2)) * segments) % (segments + 1);
    const scale = THREE.MathUtils.lerp(1, jitter[k], rim);
    v.x *= scale;
    v.z *= scale;
    v.y -= rim * rim * height * 0.22; // drooping branch tips
    pos.setXYZ(i, v.x, v.y + y + height / 2, v.z);
  }
  cone.computeVertexNormals();
  // Normals pointing more upward light the canopy like a soft, round mass.
  const nrm = cone.attributes.normal;
  for (let i = 0; i < nrm.count; i++) {
    v.fromBufferAttribute(nrm, i);
    v.y += 0.6;
    v.normalize();
    nrm.setXYZ(i, v.x, v.y, v.z);
  }
  return cone;
}

function buildPine(tiers: number, width: number, totalHeight: number, segments: number, trunk: boolean, seed: number): THREE.BufferGeometry {
  const random = createRandom(seed);
  const parts: THREE.BufferGeometry[] = [];
  const trunkTop = totalHeight * 0.4;
  if (trunk) {
    const t = new THREE.CylinderGeometry(0.1, 0.3, trunkTop + 0.6, 7, 1, true).translate(0, (trunkTop + 0.6) / 2 - 0.3, 0);
    paintGeometry(t, new THREE.Color(0x3f2e22), new THREE.Color(0x5b4334), 0, trunkTop, 0.12, random);
    parts.push(t);
  }
  const startY = totalHeight * 0.16;
  const span = totalHeight - startY;
  for (let k = 0; k < tiers; k++) {
    const f = k / tiers;
    const radius = width * (1 - f * 0.86) * (0.92 + random() * 0.16);
    const height = (span / tiers) * 2.1;
    const y = startY + f * span * 0.88;
    const tier = foliageTier(radius, height, y, segments, random);
    paintGeometry(tier, new THREE.Color(0x1d3320), new THREE.Color(0x48663a), y, y + height, 0.1, random);
    parts.push(tier);
  }
  const merged = mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
  parts.forEach((p) => p.dispose());
  merged.computeBoundingSphere();
  return merged;
}

export interface TreeAssets {
  /** [variant][0 = detailed, 1 = far] */
  geometries: [THREE.BufferGeometry, THREE.BufferGeometry][];
  material: THREE.MeshStandardMaterial;
}

export function createTreeAssets(): TreeAssets {
  return {
    geometries: [
      [buildPine(6, 2.7, 12, 11, true, 1), buildPine(3, 2.7, 12, 6, true, 2)],
      [buildPine(8, 2.1, 15, 10, true, 3), buildPine(3, 2.1, 15, 6, true, 4)],
    ],
    material: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide }),
  };
}

export interface RockAssets {
  /** [near, far]: the far boulder has ~1/6 of the triangles and the same silhouette. */
  geometries: [THREE.BufferGeometry, THREE.BufferGeometry];
  material: THREE.MeshStandardMaterial;
}

/** One noisy boulder; instances get non-uniform scale and rotation, so no two look alike. */
export function createRockAssets(textures: SurfaceTextures): RockAssets {
  const noise = createNoise3D(91);
  const boulder = (detail: number) => {
    const base = new THREE.IcosahedronGeometry(1, detail);
    base.deleteAttribute("normal");
    base.deleteAttribute("uv");
    const geometry = mergeVertices(base);
    const pos = geometry.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n = fbm(noise, v.x * 1.6, v.y * 1.6, v.z * 1.6, 4);
      // Chunky facets: quantise the radius a little, like fractured stone.
      let r = 1 + n * 0.45;
      r = THREE.MathUtils.lerp(r, Math.round(r * 5) / 5, 0.35);
      v.multiplyScalar(r);
      if (v.y < -0.2) v.y = -0.2 + (v.y + 0.2) * 0.3;
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    geometry.computeVertexNormals();
    return geometry;
  };

  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tRock = { value: textures.rock.color };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vObjPos;\nvarying vec3 vObjN;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvObjPos = position;\nvObjN = normal;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D tRock;\nvarying vec3 vObjPos;\nvarying vec3 vObjN;")
      .replace(
        "#include <map_fragment>",
        `vec3 bw = pow(abs(normalize(vObjN)), vec3(4.0));
        bw /= dot(bw, vec3(1.0));
        vec3 p = vObjPos * 0.55;
        vec3 rc = texture2D(tRock, p.zy).rgb * bw.x + texture2D(tRock, p.xz).rgb * bw.y + texture2D(tRock, p.xy).rgb * bw.z;
        float moss = smoothstep(0.55, 0.85, normalize(vObjN).y) * 0.55;
        rc = mix(rc, vec3(0.26, 0.31, 0.17), moss);
        diffuseColor.rgb *= rc;`,
      );
  };
  material.customProgramCacheKey = () => "rock-v1";
  return { geometries: [boulder(4), boulder(1)], material };
}

export interface GrassAssets {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  time: { value: number };
}

/** A tuft of curved blades. Blades sway in the wind and shrink away with distance. */
export function createGrassAssets(): GrassAssets {
  const random = createRandom(77);
  const positions: number[] = [];
  const colors: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const base = new THREE.Color(0x3b5524);
  const tip = new THREE.Color(0x9ba65a);
  const dry = new THREE.Color(0xb3a66a);
  const c = new THREE.Color();
  const blades = 9;
  for (let b = 0; b < blades; b++) {
    const angle = random() * Math.PI * 2;
    const r = random() * 0.22;
    const ox = Math.cos(angle) * r, oz = Math.sin(angle) * r;
    const facing = random() * Math.PI;
    const fx = Math.cos(facing), fz = Math.sin(facing);
    const lean = (random() - 0.5) * 0.5;
    const height = 0.3 + random() * 0.35;
    const width = 0.035 + random() * 0.03;
    const tipColor = random() < 0.15 ? dry : tip;
    const start = positions.length / 3;
    const segments = 3;
    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const w = width * (1 - t * 0.9);
      const bend = lean * t * t;
      const y = height * t;
      const cx = ox + Math.cos(facing + Math.PI / 2) * bend;
      const cz = oz + Math.sin(facing + Math.PI / 2) * bend;
      positions.push(cx - fx * w, y, cz - fz * w, cx + fx * w, y, cz + fz * w);
      c.lerpColors(base, tipColor, t);
      colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
      normals.push(0, 1, 0, 0, 1, 0);
    }
    for (let s = 0; s < segments; s++) {
      const a = start + s * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();

  const time = { value: 0 };
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vec3 rootW = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float fade = 1.0 - smoothstep(38.0, 62.0, distance(rootW, cameraPosition));
        float k = position.y * position.y * 4.0;
        float gust = sin(uTime * 1.6 + rootW.x * 0.21 + rootW.z * 0.13) * 0.6 + sin(uTime * 3.1 + rootW.x * 0.7) * 0.25;
        transformed.x += gust * 0.09 * k;
        transformed.z += cos(uTime * 1.3 + rootW.z * 0.19) * 0.05 * k;
        transformed *= fade;`,
      );
  };
  material.customProgramCacheKey = () => "grass-v1";
  return { geometry, material, time };
}
