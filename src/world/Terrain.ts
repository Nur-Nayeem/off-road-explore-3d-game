import * as CANNON from "cannon-es";
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { createNoise3D, fbm } from "../utils/noise";
import { createRandom } from "../utils/random";

export interface TerrainOptions {
  size: number;
  mountainCount: number;
  seed: number;
}

/**
 * Mountain Valley terrain: a driving basin ringed by rocky peaks.
 * Milestone 4 replaces the flat ground with sculpted hills and roads.
 */
export class Terrain {
  readonly group = new THREE.Group();
  readonly groundBody: CANNON.Body;

  constructor(options: TerrainOptions) {
    const noise = createNoise3D(options.seed);
    this.group.add(this.createGround(options.size, noise, createRandom(options.seed + 1)));

    this.groundBody = new CANNON.Body({ mass: 0, shape: new CANNON.Plane() });
    this.groundBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    // Static bodies never refresh their bounding box on their own. Without this the box still
    // describes the unrotated plane, raycasts skip the ground and the wheels never touch it.
    this.groundBody.updateAABB();

    this.group.add(this.createMountains(options.mountainCount, noise, createRandom(options.seed)));
  }

  /** Grass/dirt ground: a tiling detail texture times large-scale colour patches. */
  private createGround(size: number, noise: ReturnType<typeof createNoise3D>, random: () => number): THREE.Mesh {
    const segments = 120;
    const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
    const positions = geometry.attributes.position;
    const colors = new Float32Array(positions.count * 3);
    const lush = new THREE.Color(0x6f8a3c);
    const dry = new THREE.Color(0xa59a62);
    const dirt = new THREE.Color(0x8a7150);
    const color = new THREE.Color();
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i), y = positions.getY(i);
      const patch = fbm(noise, x * 0.018, y * 0.018, 3.7, 4) * 0.5 + 0.5;
      const bare = THREE.MathUtils.smoothstep(fbm(noise, x * 0.05, y * 0.05, 9.1, 3), 0.15, 0.45);
      color.lerpColors(lush, dry, patch).lerp(dirt, bare * 0.7);
      color.toArray(colors, i * 3);
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    const detail = this.createGroundTexture(random);
    detail.repeat.set(size / 6, size / 6);
    const material = new THREE.MeshStandardMaterial({ map: detail, vertexColors: true, roughness: 0.97 });

    const ground = new THREE.Mesh(geometry, material);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    return ground;
  }

  /** Procedural grass/soil speckle, generated once on a canvas. */
  private createGroundTexture(random: () => number): THREE.CanvasTexture {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#c9c9c0";
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 26000; i++) {
      const shade = 150 + random() * 105;
      const tint = random();
      ctx.fillStyle = tint < 0.7
        ? `rgb(${shade * 0.85},${shade},${shade * 0.7})` // grass blade
        : `rgb(${shade},${shade * 0.9},${shade * 0.75})`; // soil grain
      const x = random() * 512, y = random() * 512;
      if (tint < 0.7) ctx.fillRect(x, y, 1 + random() * 1.5, 2 + random() * 5);
      else ctx.fillRect(x, y, 1 + random() * 3, 1 + random() * 3);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    return texture;
  }

  /** Rocky peaks: one noise-sculpted geometry shared by all instances (one draw call). */
  private createMountains(count: number, noise: ReturnType<typeof createNoise3D>, random: () => number): THREE.InstancedMesh {
    const mountains = new THREE.InstancedMesh(this.createMountainGeometry(noise), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), count);
    mountains.castShadow = true;
    mountains.receiveShadow = true;

    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const tint = new THREE.Color();
    const up = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i < count; i++) {
      const radius = 14 + random() * 16;
      const height = 26 + random() * 38;
      const angle = (i / count) * Math.PI * 2 + random() * 0.12;
      const distance = 85 + random() * 28;

      position.set(Math.cos(angle) * distance, -1.5, Math.sin(angle) * distance);
      rotation.setFromAxisAngle(up, random() * Math.PI * 2);
      scale.set(radius, height, radius * (0.8 + random() * 0.4));
      mountains.setMatrixAt(i, matrix.compose(position, rotation, scale));
      const shade = 0.88 + random() * 0.14;
      mountains.setColorAt(i, tint.setRGB(shade, shade, shade * (0.95 + random() * 0.08)));
    }
    mountains.computeBoundingSphere();
    return mountains;
  }

  /** Unit mountain (base radius 1, height 1) with ridges, grass at the foot and snow on top. */
  private createMountainGeometry(noise: ReturnType<typeof createNoise3D>): THREE.BufferGeometry {
    // Merge shared corners so normals come out smooth instead of faceted.
    const base = new THREE.IcosahedronGeometry(1, 5);
    base.deleteAttribute("normal");
    base.deleteAttribute("uv");
    const geometry = mergeVertices(base);
    const pos = geometry.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      // Turn the sphere into a peak: radius shrinks with height, bottom half flattened.
      const h = Math.max(v.y, 0);
      const ridges = fbm(noise, v.x * 2.2, v.y * 2.2, v.z * 2.2, 5);
      const r = (1 - h) * (1 + ridges * 0.45) + 0.03;
      const len = Math.hypot(v.x, v.z) || 1;
      v.x = (v.x / len) * r * Math.min(len * 1.6, 1);
      v.z = (v.z / len) * r * Math.min(len * 1.6, 1);
      v.y = h * (1 + ridges * 0.25);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    geometry.computeVertexNormals();

    const colors = new Float32Array(pos.count * 3);
    const grass = new THREE.Color(0x5f6f3a);
    const rock = new THREE.Color(0x7a7268);
    const darkRock = new THREE.Color(0x5a554f);
    const snow = new THREE.Color(0xf2f4f7);
    const normal = geometry.attributes.normal;
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const steep = 1 - Math.abs(normal.getY(i)); // 0 flat, 1 cliff
      const n = fbm(noise, pos.getX(i) * 6, y * 6, pos.getZ(i) * 6, 3);
      c.lerpColors(rock, darkRock, THREE.MathUtils.clamp(n * 0.5 + 0.5, 0, 1));
      c.lerp(grass, (1 - THREE.MathUtils.smoothstep(y, 0.12, 0.35)) * (1 - steep * 0.6));
      c.lerp(snow, THREE.MathUtils.smoothstep(y + n * 0.08, 0.62, 0.75) * (1 - steep * 0.5));
      c.toArray(colors, i * 3);
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return geometry;
  }
}
