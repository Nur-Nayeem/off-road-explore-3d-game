import * as THREE from "three";
import { WORLD_CONFIG } from "../config/world.config";
import type { WorldGen } from "./gen/WorldGen";
import { createRoadTexture } from "./render/textures";

const COLUMNS = 9;
/** Metres of road per texture repeat. */
const TEXTURE_LENGTH = 9;
/** Samples per ribbon piece, so off-screen pieces get culled. */
const PIECE = 60;

/**
 * Dirt-track ribbon laid on the terrain along the road. It follows the exact
 * ground height every metre and fades out at its edges, so tyre ruts and
 * gravel sit on the road while the terrain shader blends the verge.
 */
export function createRoadMesh(gen: WorldGen): THREE.Group {
  const group = new THREE.Group();
  const { color, normal } = createRoadTexture();
  const material = new THREE.MeshStandardMaterial({
    map: color,
    normalMap: normal,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 0.96,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -6,
  });
  const road = gen.road;
  const halfWidth = WORLD_CONFIG.road.halfWidth + 1.4;

  // Runs of non-bridge samples.
  let i = 0;
  while (i < road.count - 1) {
    if (road.isBridgeSegment(i)) {
      i++;
      continue;
    }
    let j = i;
    while (j < road.count - 1 && !road.isBridgeSegment(j) && j - i < PIECE) j++;
    group.add(buildPiece(gen, i, j, halfWidth, material));
    i = j;
  }
  return group;
}

function buildPiece(gen: WorldGen, from: number, to: number, halfWidth: number, material: THREE.Material): THREE.Mesh {
  const road = gen.road;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let rows = 0;
  const startDist = road.distance[from];
  const totalDist = road.distance[to] - startDist;
  const steps = Math.max(1, Math.round(totalDist));
  for (let s = 0; s <= steps; s++) {
    // Walk the polyline at ~1 m spacing.
    const d = startDist + (totalDist * s) / steps;
    let k = from;
    while (k < to - 1 && road.distance[k + 1] < d) k++;
    const segLen = road.distance[k + 1] - road.distance[k] || 1;
    const t = (d - road.distance[k]) / segLen;
    const x = road.xs[k] + (road.xs[k + 1] - road.xs[k]) * t;
    const z = road.zs[k] + (road.zs[k + 1] - road.zs[k]) * t;
    // Smooth direction from neighbouring samples.
    const a = Math.max(0, k - 1), b = Math.min(road.count - 1, k + 2);
    let dx = road.xs[b] - road.xs[a], dz = road.zs[b] - road.zs[a];
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    for (let c = 0; c < COLUMNS; c++) {
      const u = c / (COLUMNS - 1);
      const off = (u * 2 - 1) * halfWidth;
      const px = x - dz * off, pz = z + dx * off;
      positions.push(px, gen.heightAt(px, pz) + 0.05, pz);
      uvs.push(u, d / TEXTURE_LENGTH);
    }
    if (rows > 0) {
      const r0 = (rows - 1) * COLUMNS, r1 = rows * COLUMNS;
      for (let c = 0; c < COLUMNS - 1; c++) {
        indices.push(r0 + c, r0 + c + 1, r1 + c, r0 + c + 1, r1 + c + 1, r1 + c);
      }
    }
    rows++;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // Winding faces down for this layout; flip so the road faces the sky.
  if (geometry.attributes.normal.getY(0) < 0) {
    const index = geometry.index!;
    for (let k = 0; k < index.count; k += 3) {
      const tmp = index.getX(k + 1);
      index.setX(k + 1, index.getX(k + 2));
      index.setX(k + 2, tmp);
    }
    geometry.computeVertexNormals();
  }
  geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.renderOrder = 1;
  return mesh;
}
