import { WORLD_CONFIG } from "../../config/world.config.ts";
import { createRandom } from "../../utils/random.ts";
import { createSample, ROAD_INFLUENCE, type WorldGen } from "./WorldGen.ts";

export interface ChunkRequest {
  cx: number;
  cz: number;
  /** Grid spacing in metres. */
  res: number;
  /** Also produce the physics heightmap and grass (near chunks only). */
  detail: boolean;
}

/**
 * Raw chunk data, all typed arrays so it can be transferred from a worker
 * without copying. Mesh positions are local to the chunk corner; trees,
 * rocks and grass are in world space.
 */
export interface ChunkData extends ChunkRequest {
  /** Vertices per side of the main grid. */
  n: number;
  positions: Float32Array;
  normals: Float32Array;
  /** Per vertex: road mask, forest density. */
  surf: Float32Array;
  /** n*n heights, row-major by z then x (only when detail). */
  heights: Float32Array | null;
  /** Per tree: x, y, z, scale, rotation, variant (0/1), shade. */
  trees: Float32Array;
  /** Per rock: x, y, z, sx, sy, sz, rotation, shade. */
  rocks: Float32Array;
  /** Per grass tuft: x, y, z, scale, rotation, shade. */
  grass: Float32Array;
}

export const TREE_STRIDE = 7;
export const ROCK_STRIDE = 8;
export const GRASS_STRIDE = 6;

const { chunkSize: S, road: ROAD, waterLevel: WATER, snowLine: SNOW } = WORLD_CONFIG;

/** Skirt depth hides cracks between chunks of different detail. */
const skirtDepth = (res: number) => 1.5 + res * 1.2;

export function buildChunk(gen: WorldGen, req: ChunkRequest): ChunkData {
  const { cx, cz, res } = req;
  const n = Math.round(S / res) + 1;
  const pad = n + 2;
  const x0 = cx * S, z0 = cz * S;
  const segments = gen.road.segmentsNear(x0 - ROAD_INFLUENCE - res, z0 - ROAD_INFLUENCE - res, x0 + S + ROAD_INFLUENCE + res, z0 + S + ROAD_INFLUENCE + res);
  const sample = createSample();

  // Heights on a padded grid so normals at the edges match the neighbours.
  const H = new Float32Array(pad * pad);
  const perimeter = 4 * (n - 1);
  const vertexCount = n * n + perimeter;
  const surf = new Float32Array(vertexCount * 2);
  for (let j = 0; j < pad; j++) {
    for (let i = 0; i < pad; i++) {
      const x = x0 + (i - 1) * res, z = z0 + (j - 1) * res;
      gen.sample(x, z, sample, segments);
      H[j * pad + i] = sample.height;
      if (i >= 1 && j >= 1 && i <= n && j <= n) {
        const v = (j - 1) * n + (i - 1);
        surf[v * 2] = sample.roadMask;
        surf[v * 2 + 1] = sample.forest;
      }
    }
  }

  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const v = j * n + i;
      const p = (j + 1) * pad + (i + 1);
      positions[v * 3] = i * res;
      positions[v * 3 + 1] = H[p];
      positions[v * 3 + 2] = j * res;
      const nx = H[p - 1] - H[p + 1], ny = 2 * res, nz = H[p - pad] - H[p + pad];
      const len = Math.hypot(nx, ny, nz);
      normals[v * 3] = nx / len;
      normals[v * 3 + 1] = ny / len;
      normals[v * 3 + 2] = nz / len;
    }
  }

  // Skirt: a copy of the border ring, pushed down.
  const depth = skirtDepth(res);
  const ring = perimeterIndices(n);
  for (let k = 0; k < perimeter; k++) {
    const src = ring[k], dst = n * n + k;
    positions[dst * 3] = positions[src * 3];
    positions[dst * 3 + 1] = positions[src * 3 + 1] - depth;
    positions[dst * 3 + 2] = positions[src * 3 + 2];
    normals.copyWithin(dst * 3, src * 3, src * 3 + 3);
    // Road mask -1 marks skirt vertices; the shader paints them as shadowed rock.
    surf[dst * 2] = -1;
    surf[dst * 2 + 1] = surf[src * 2 + 1];
  }

  let heights: Float32Array | null = null;
  if (req.detail) {
    heights = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) heights[j * n + i] = H[(j + 1) * pad + (i + 1)];
  }

  const random = createRandom(hashChunk(gen.seed, cx, cz));
  // Props only exist near the player; far chunks never show them.
  const props = res <= 4;
  const trees = props ? placeTrees(gen, x0, z0, segments, random) : new Float32Array(0);
  const rocks = props ? placeRocks(gen, x0, z0, segments, random) : new Float32Array(0);
  const grass = req.detail ? placeGrass(x0, z0, n, positions, normals, surf, random) : new Float32Array(0);

  return { ...req, n, positions, normals, surf, heights, trees, rocks, grass };
}

/** Border vertex indices of an n×n grid, walking around the edge. */
export function perimeterIndices(n: number): Uint32Array {
  const out = new Uint32Array(4 * (n - 1));
  let k = 0;
  for (let i = 0; i < n - 1; i++) out[k++] = i; // top edge, z = 0
  for (let j = 0; j < n - 1; j++) out[k++] = j * n + (n - 1); // right edge
  for (let i = n - 1; i > 0; i--) out[k++] = (n - 1) * n + i; // bottom edge
  for (let j = n - 1; j > 0; j--) out[k++] = j * n; // left edge
  return out;
}

function hashChunk(seed: number, cx: number, cz: number): number {
  let h = seed ^ Math.imul(cx, 0x27d4eb2d) ^ Math.imul(cz, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}

/** Slope (0 flat .. 1 vertical) from four extra samples around a point. */
function slopeAt(gen: WorldGen, x: number, z: number, segments: number[], scratch: ReturnType<typeof createSample>): number {
  const e = 1.2;
  const hx = gen.sample(x + e, z, scratch, segments).height - gen.sample(x - e, z, scratch, segments).height;
  const hz = gen.sample(x, z + e, scratch, segments).height - gen.sample(x, z - e, scratch, segments).height;
  const ny = (2 * e) / Math.hypot(hx, 2 * e, hz);
  return 1 - ny;
}

function placeTrees(gen: WorldGen, x0: number, z0: number, segments: number[], random: () => number): Float32Array {
  const out: number[] = [];
  const spacing = 6.5;
  const sample = createSample();
  const scratch = createSample();
  for (let gz = 0; gz < S; gz += spacing) {
    for (let gx = 0; gx < S; gx += spacing) {
      const x = x0 + gx + random() * spacing, z = z0 + gz + random() * spacing;
      const roll = random();
      const sizeRoll = random(), rot = random() * Math.PI * 2, variant = random() < 0.55 ? 0 : 1, shade = random();
      gen.sample(x, z, sample, segments);
      if (sample.roadDist < ROAD.halfWidth + 3.5) continue;
      const density = sample.forest * 0.85 + 0.03;
      if (roll > density) continue;
      if (sample.height < WATER + 1) continue;
      const slope = slopeAt(gen, x, z, segments, scratch);
      if (slope > 0.42) continue;
      out.push(x, sample.height - 0.3, z, 0.65 + sizeRoll * 0.75, rot, variant, shade);
    }
  }
  return new Float32Array(out);
}

function placeRocks(gen: WorldGen, x0: number, z0: number, segments: number[], random: () => number): Float32Array {
  const out: number[] = [];
  const spacing = 9;
  const sample = createSample();
  const scratch = createSample();
  for (let gz = 0; gz < S; gz += spacing) {
    for (let gx = 0; gx < S; gx += spacing) {
      const x = x0 + gx + random() * spacing, z = z0 + gz + random() * spacing;
      const roll = random(), s1 = random(), s2 = random(), s3 = random(), rot = random() * Math.PI * 2, shade = random();
      gen.sample(x, z, sample, segments);
      const slope = slopeAt(gen, x, z, segments, scratch);
      const shoulder = sample.roadDist > ROAD.halfWidth + 1.8 && sample.roadDist < ROAD.halfWidth + 10;
      const chance = 0.035 + 0.4 * Math.max(0, Math.min(1, (slope - 0.3) / 0.35)) + (shoulder ? 0.14 : 0);
      if (roll > chance) continue;
      const big = slope > 0.35;
      const scale = big ? 1.6 + s1 * 3.2 : 0.35 + s1 * s1 * 1.6;
      if (sample.roadDist < ROAD.halfWidth + 1.6 + scale * 0.9) continue;
      if (sample.height < WATER - 1) continue;
      // Sink rocks deeper on slopes so the downhill side never floats.
      out.push(x, sample.height - scale * (0.28 + slope * 0.9), z, scale * (0.8 + s2 * 0.5), scale * (0.55 + s3 * 0.45), scale * (0.8 + s3 * 0.4), rot, shade);
    }
  }
  return new Float32Array(out);
}

/** Grass tufts on gentle, non-road ground, using the already built 1 m grid. */
function placeGrass(x0: number, z0: number, n: number, positions: Float32Array, normals: Float32Array, surf: Float32Array, random: () => number): Float32Array {
  const out: number[] = [];
  const spacing = 1.25;
  const res = S / (n - 1);
  for (let gz = 0; gz < S - spacing; gz += spacing) {
    for (let gx = 0; gx < S - spacing; gx += spacing) {
      const lx = gx + random() * spacing, lz = gz + random() * spacing;
      const roll = random(), scale = random(), rot = random() * Math.PI * 2, shade = random();
      const i = Math.min(n - 2, Math.floor(lx / res)), j = Math.min(n - 2, Math.floor(lz / res));
      const v = j * n + i;
      const fx = lx / res - i, fz = lz / res - j;
      const h00 = positions[v * 3 + 1], h10 = positions[(v + 1) * 3 + 1];
      const h01 = positions[(v + n) * 3 + 1], h11 = positions[(v + n + 1) * 3 + 1];
      const h = (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
      const ny = normals[v * 3 + 1];
      const road = surf[v * 2];
      const forest = surf[v * 2 + 1];
      if (road > 0.05 || ny < 0.82 || h < WATER + 0.6 || h > SNOW - 25) continue;
      if (roll > 0.85 - forest * 0.45) continue;
      out.push(x0 + lx, h - 0.05, z0 + lz, 0.6 + scale * 0.8, rot, shade);
    }
  }
  return new Float32Array(out);
}
