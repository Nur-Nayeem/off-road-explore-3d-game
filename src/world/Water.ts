import * as THREE from "three";
import { WORLD_CONFIG } from "../config/world.config";
import { createRandom } from "../utils/random";

/** Ripple normal map: overlapping soft wavelets, tiled. */
function createRippleNormals(): THREE.Texture {
  const size = 256;
  const random = createRandom(501);
  const heights = new Float32Array(size * size);
  for (let w = 0; w < 60; w++) {
    const kx = Math.round((random() - 0.5) * 16), ky = Math.round((random() - 0.5) * 16);
    const phase = random() * Math.PI * 2;
    const amp = 1 / (1 + Math.hypot(kx, ky));
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        heights[y * size + x] += Math.sin(((kx * x + ky * y) / size) * Math.PI * 2 + phase) * amp;
      }
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(size, size);
  const at = (x: number, y: number) => heights[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 2, dy = (at(x, y + 1) - at(x, y - 1)) * 2;
      const len = Math.hypot(dx, dy, 1);
      const o = (y * size + x) * 4;
      image.data[o] = (-dx / len * 0.5 + 0.5) * 255;
      image.data[o + 1] = (-dy / len * 0.5 + 0.5) * 255;
      image.data[o + 2] = (1 / len * 0.5 + 0.5) * 255;
      image.data[o + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(220, 220);
  return texture;
}

/** Lakes: one large sheet at water level that follows the camera, reflecting the sky. */
export class Water {
  readonly mesh: THREE.Mesh;
  private readonly normals: THREE.Texture;

  constructor() {
    this.normals = createRippleNormals();
    const material = new THREE.MeshStandardMaterial({
      color: 0x2a5560,
      roughness: 0.06,
      metalness: 0.1,
      transparent: true,
      opacity: 0.86,
      normalMap: this.normals,
      normalScale: new THREE.Vector2(0.35, 0.35),
      envMapIntensity: 1.4,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000), material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.y = WORLD_CONFIG.waterLevel;
    this.mesh.receiveShadow = true;
  }

  update(camera: THREE.Camera, time: number) {
    // Snap to the ripple tile so the pattern doesn't slide with the camera.
    const tile = 5000 / 220;
    this.mesh.position.x = Math.round(camera.position.x / tile) * tile;
    this.mesh.position.z = Math.round(camera.position.z / tile) * tile;
    this.normals.offset.set(time * 0.004, time * 0.0025);
  }
}
