import { WORLD_CONFIG } from "../../config/world.config.ts";
import { createSimplex2D, fbm2, ridged2, smoothstep, type Noise2D } from "../../utils/noise.ts";
import { createRandom } from "../../utils/random.ts";
import { createRoadHit, Road, type RoadHit } from "./Road.ts";
import { planRoute } from "./RoutePlanner.ts";

/** A ravine carved across the road; the road crosses it on a bridge. */
export interface Gorge {
  x: number;
  z: number;
  /** Unit vector along the road. The gorge runs across it. */
  ux: number;
  uz: number;
  halfWidth: number;
  length: number;
  depth: number;
  wobble: number;
}

export interface SurfaceSample {
  height: number;
  /** 0..1, how much of the dirt road paints this point. */
  roadMask: number;
  /** Distance to the road centre line (Infinity if far). */
  roadDist: number;
  /** 0..1 forest density. */
  forest: number;
}

/** Everything needed to rebuild the same road elsewhere (sent to the workers). */
export interface RoadData {
  xs: Float32Array;
  zs: Float32Array;
  hs: Float32Array;
  bridge: Uint8Array;
  gorges: Gorge[];
  start: { x: number; z: number; heading: number };
}

export function createSample(): SurfaceSample {
  return { height: 0, roadMask: 0, roadDist: Infinity, forest: 0 };
}

const { road: ROAD, waterLevel: WATER, treeLine: TREE_LINE } = WORLD_CONFIG;
/** Farthest distance from the road centre that the road still reshapes terrain. */
export const ROAD_INFLUENCE = ROAD.halfWidth + 1 + 34;
/** Road samples this far apart along the road count as separate stretches. */
const SEPARATE_PARTS = 12;

/**
 * Deterministic world: the same seed gives the same mountains, road, gorges
 * and bridges on the main thread and in every terrain worker. Every point is
 * computed from noise, so no area is a copy of another.
 */
export class WorldGen {
  readonly seed: number;
  readonly road: Road;
  readonly gorges: Gorge[] = [];
  readonly start: { x: number; z: number; heading: number };

  private readonly warpX: Noise2D;
  private readonly warpZ: Noise2D;
  private readonly region: Noise2D;
  private readonly ridges: Noise2D;
  private readonly hills: Noise2D;
  private readonly detail: Noise2D;
  private readonly forestNoise: Noise2D;
  private readonly bumps: Noise2D;
  private readonly hit: RoadHit = createRoadHit();
  private readonly hit2: RoadHit = createRoadHit();

  /** Pass `data` to reuse a road planned elsewhere instead of planning it again. */
  constructor(seed: number, data?: RoadData) {
    this.seed = seed;
    this.warpX = createSimplex2D(seed + 1);
    this.warpZ = createSimplex2D(seed + 2);
    this.region = createSimplex2D(seed + 3);
    this.ridges = createSimplex2D(seed + 4);
    this.hills = createSimplex2D(seed + 5);
    this.detail = createSimplex2D(seed + 6);
    this.forestNoise = createSimplex2D(seed + 7);
    this.bumps = createSimplex2D(seed + 8);

    if (data) {
      this.start = data.start;
      this.gorges.push(...data.gorges);
      this.road = new Road(data.xs, data.zs, data.hs, data.bridge);
      return;
    }
    this.start = this.findStart();
    const path = planRoute((x, z) => this.naturalHeight(x, z), {
      start: this.start,
      length: ROAD.length,
      step: ROAD.step,
      maxGrade: ROAD.maxGrade * 0.8,
      water: WATER,
    });
    const heights = this.profileHeights(path.xs, path.zs);
    this.placeGorges(path.xs, path.zs);
    const bridge = this.findBridges(path.xs, path.zs, heights);
    this.road = new Road(path.xs, path.zs, heights, bridge);
  }

  get roadData(): RoadData {
    const { xs, zs, hs, bridge } = this.road;
    return { xs, zs, hs, bridge, gorges: this.gorges, start: this.start };
  }

  /** Mountain mask in [0, 1]: 0 = lowland, 1 = high range. */
  mountainMask(x: number, z: number): number {
    return smoothstep(-0.28, 0.32, fbm2(this.region, x * 0.00032, z * 0.00032, 3));
  }

  /** Untouched landscape: domain-warped ridged mountains, rolling hills and fine detail. */
  naturalHeight(x: number, z: number): number {
    const wx = x + 170 * fbm2(this.warpX, x * 0.0011, z * 0.0011, 3);
    const wz = z + 170 * fbm2(this.warpZ, x * 0.0011, z * 0.0011, 3);
    const region = fbm2(this.region, x * 0.00032, z * 0.00032, 3);
    const mask = smoothstep(-0.28, 0.32, region);
    const ridge = ridged2(this.ridges, wx * 0.0012, wz * 0.0012, 6);
    const hills = fbm2(this.hills, wx * 0.0042, wz * 0.0042, 4);
    let h = 24 + region * 38 + mask * Math.pow(ridge, 1.45) * 400 + hills * (9 + 16 * mask);
    h += fbm2(this.detail, x * 0.031, z * 0.031, 3) * (0.7 + 2.6 * mask);
    return h;
  }

  /** Natural height with the gorges carved in. */
  baseHeight(x: number, z: number): number {
    let h = this.naturalHeight(x, z);
    for (const g of this.gorges) h -= this.gorgeCarve(g, x, z);
    return h;
  }

  /** Height of the drivable surface at road sample i: the deck on bridges, the ground elsewhere. */
  roadSurfaceAt(i: number): number {
    const x = this.road.xs[i], z = this.road.zs[i];
    return this.road.bridge[i] ? Math.max(this.road.hs[i], this.heightAt(x, z)) : this.heightAt(x, z);
  }

  /** Final ground height, including the road cut into the slopes. */
  heightAt(x: number, z: number): number {
    return this.sample(x, z, SCRATCH).height;
  }

  /**
   * Everything the terrain needs at one point. Pass `segments` (from
   * road.segmentsNear) when sampling many points in the same area.
   */
  sample(x: number, z: number, out: SurfaceSample, segments?: ArrayLike<number>): SurfaceSample {
    const base = this.baseHeight(x, z);
    let h = base;
    out.roadMask = 0;
    out.roadDist = Infinity;

    const hit = this.hit;
    const found = this.findRoad(x, z, hit, segments);
    if (found) {
      out.roadDist = hit.dist;
      h = this.shapeForRoad(x, z, base, hit);
      if (!hit.bridge) out.roadMask = 1 - smoothstep(ROAD.halfWidth - 0.7, ROAD.halfWidth + 1.3, hit.dist);
      // A second stretch of road close by (switchback legs): blend both shapings
      // by relative distance, so the slope between them stays continuous.
      const other = this.hit2;
      if (this.findRoad(x, z, other, segments, Math.floor(hit.index), SEPARATE_PARTS)) {
        const h2 = this.shapeForRoad(x, z, base, other);
        const w = 0.5 + 0.5 * smoothstep(0, 7, other.dist - hit.dist);
        h = h * w + h2 * (1 - w);
        if (!other.bridge) out.roadMask = Math.max(out.roadMask, 1 - smoothstep(ROAD.halfWidth - 0.7, ROAD.halfWidth + 1.3, other.dist));
      }
    }

    out.height = h;
    const forest = smoothstep(-0.15, 0.3, fbm2(this.forestNoise, x * 0.0032, z * 0.0032, 3));
    out.forest = forest * (1 - smoothstep(TREE_LINE - 35, TREE_LINE, h)) * smoothstep(WATER + 0.5, WATER + 3, h);
    return out;
  }

  private findRoad(x: number, z: number, out: RoadHit, segments?: ArrayLike<number>, exclude = -1, gap = 0): boolean {
    return segments
      ? this.road.nearestIn(x, z, ROAD_INFLUENCE, segments, out, exclude, gap)
      : this.road.nearest(x, z, ROAD_INFLUENCE, out, exclude, gap);
  }

  /** Terrain height at (x, z) as shaped by one road hit: flat road core, then cut/fill slopes. */
  private shapeForRoad(x: number, z: number, base: number, hit: RoadHit): number {
    if (hit.bridge) {
      // Under a bridge the ground keeps its shape, but never pokes up through the deck.
      const clearance = hit.height - 1.6;
      if (base <= clearance) return base;
      const t = 1 - smoothstep(ROAD.halfWidth + 1.5, ROAD.halfWidth + 7, hit.dist);
      return base + (clearance - base) * t;
    }
    const diff = hit.height - base;
    const core = ROAD.halfWidth + 1;
    // Cut faces (terrain above the road) are steep rock walls; fills fall away like a cliff edge.
    const fall = Math.min(34, diff < 0 ? 1.6 - diff * 0.45 : 2.2 + diff * 0.6);
    const t = 1 - smoothstep(core, core + fall, hit.dist);
    const surface = hit.height + this.roadBumps(x, z) * (1 - smoothstep(ROAD.halfWidth - 1.2, core, hit.dist) * 0.4);
    let h = base + (surface - base) * t;
    // Ragged, broken slope faces instead of perfectly smooth ramps.
    h += t * (1 - t) * 4 * fbm2(this.detail, x * 0.12, z * 0.12, 2) * Math.min(4, Math.abs(diff) * 0.25);
    return h;
  }

  /** Washboard, ruts and embedded stones: what makes the road hard to drive. */
  roadBumps(x: number, z: number): number {
    const b = this.bumps;
    const waves = b(x * 0.22, z * 0.22) * 0.11 + b(x * 0.45 + 13, z * 0.45 - 7) * 0.06;
    const stones = Math.max(0, b(x * 0.6 - 31, z * 0.6 + 17) - 0.45) * 0.42;
    return waves + stones;
  }

  private gorgeCarve(g: Gorge, x: number, z: number): number {
    const dx = x - g.x, dz = z - g.z;
    const u = dx * g.ux + dz * g.uz;
    const v = -dx * g.uz + dz * g.ux;
    if (Math.abs(v) > g.length || Math.abs(u) > g.halfWidth * 1.6) return 0;
    const wobble = this.detail(v * 0.045 + g.wobble, g.wobble);
    const hw = g.halfWidth * (1 + wobble * 0.22);
    const uu = Math.abs(u - wobble * 2.5);
    const carve = g.depth * (1 - smoothstep(hw * 0.3, hw, uu));
    return carve * (1 - smoothstep(g.length * 0.55, g.length, Math.abs(v)));
  }

  /** Lowland spot next to high mountains, so the drive starts with a climb. */
  private findStart(): { x: number; z: number; heading: number } {
    let best = { x: 0, z: 0, heading: 0, score: -Infinity };
    for (let gx = -2000; gx <= 2000; gx += 125) {
      for (let gz = -2000; gz <= 2000; gz += 125) {
        const h = this.naturalHeight(gx, gz);
        if (h < WATER + 10 || h > 70) continue;
        // Average height of the surroundings, and the direction toward the high ground.
        let sum = 0, vx = 0, vz = 0;
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2;
          const hh = this.naturalHeight(gx + Math.cos(a) * 700, gz + Math.sin(a) * 700);
          sum += hh;
          vx += Math.cos(a) * hh;
          vz += Math.sin(a) * hh;
        }
        const score = sum / 12 - Math.hypot(gx, gz) * 0.02;
        if (score > best.score) best = { x: gx, z: gz, heading: Math.atan2(vz, vx), score };
      }
    }
    return { x: best.x, z: best.z, heading: best.heading };
  }

  /** Terrain heights along the path, smoothed and limited to the maximum grade. */
  private profileHeights(xs: Float32Array, zs: Float32Array): Float32Array {
    const n = xs.length;
    let h = new Float32Array(n);
    for (let i = 0; i < n; i++) h[i] = this.naturalHeight(xs[i], zs[i]);
    for (let pass = 0; pass < 4; pass++) {
      const next = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let sum = 0, cnt = 0;
        for (let k = -5; k <= 5; k++) {
          const j = i + k;
          if (j < 0 || j >= n) continue;
          sum += h[j];
          cnt++;
        }
        next[i] = sum / cnt;
      }
      h = next;
    }
    const maxRise = ROAD.maxGrade * ROAD.step;
    for (let i = 1; i < n; i++) h[i] = Math.max(h[i - 1] - maxRise, Math.min(h[i - 1] + maxRise, h[i]));
    for (let i = n - 2; i >= 0; i--) h[i] = Math.max(h[i + 1] - maxRise, Math.min(h[i + 1] + maxRise, h[i]));
    for (let i = 0; i < n; i++) h[i] = Math.max(h[i], WATER + 1.5);
    return h;
  }

  /** Gorges on fairly straight stretches, so every few minutes there's a bridge to cross. */
  private placeGorges(xs: Float32Array, zs: Float32Array) {
    const random = createRandom(this.seed + 21);
    const step = ROAD.step;
    const spacing = Math.round(ROAD.gorgeSpacing / step);
    const n = xs.length;
    for (let center = Math.round(600 / step); center < n - 60; center += spacing) {
      let bestI = -1, bestTurn = Infinity;
      for (let i = center - 60; i <= center + 60; i += 2) {
        if (i < 12 || i >= n - 12) continue;
        const a1 = Math.atan2(zs[i] - zs[i - 10], xs[i] - xs[i - 10]);
        const a2 = Math.atan2(zs[i + 10] - zs[i], xs[i + 10] - xs[i]);
        let turn = Math.abs(a2 - a1);
        if (turn > Math.PI) turn = Math.PI * 2 - turn;
        // Keep away from other parts of the road, which would be cut too.
        if (this.otherRoadNear(xs, zs, i, 110)) continue;
        if (turn < bestTurn) {
          bestTurn = turn;
          bestI = i;
        }
      }
      if (bestI < 0 || bestTurn > 0.35) continue;
      const dx = xs[bestI + 1] - xs[bestI - 1], dz = zs[bestI + 1] - zs[bestI - 1];
      const len = Math.hypot(dx, dz);
      this.gorges.push({
        x: xs[bestI],
        z: zs[bestI],
        ux: dx / len,
        uz: dz / len,
        halfWidth: 10 + random() * 6,
        length: 60 + random() * 40,
        depth: 24 + random() * 14,
        wobble: random() * 100,
      });
    }
  }

  private otherRoadNear(xs: Float32Array, zs: Float32Array, i: number, radius: number): boolean {
    const r2 = radius * radius;
    for (let j = 0; j < xs.length; j += 2) {
      if (Math.abs(j - i) < 45) continue;
      const dx = xs[j] - xs[i], dz = zs[j] - zs[i];
      if (dx * dx + dz * dz < r2) return true;
    }
    return false;
  }

  /** Short spans where the road runs well above the ground become wooden bridges. */
  private findBridges(xs: Float32Array, zs: Float32Array, h: Float32Array): Uint8Array {
    const n = xs.length;
    const bridge = new Uint8Array(n);
    const diff = new Float32Array(n);
    for (let i = 0; i < n; i++) diff[i] = h[i] - this.baseHeight(xs[i], zs[i]);
    let i = 0;
    while (i < n) {
      if (diff[i] <= 3.5) {
        i++;
        continue;
      }
      let a = i, b = i;
      while (b + 1 < n && diff[b + 1] > 3.5) b++;
      // Extend to where the deck meets the ground.
      let ext = 0;
      while (a > 1 && diff[a - 1] > 0.3 && ext++ < 30) a--;
      ext = 0;
      while (b < n - 2 && diff[b + 1] > 0.3 && ext++ < 30) b++;
      a = Math.max(1, a - 1);
      b = Math.min(n - 2, b + 1);
      const length = (b - a) * ROAD.step;
      let peak = 0;
      for (let k = a; k <= b; k++) peak = Math.max(peak, diff[k]);
      if (length >= 8 && length <= 450 && peak > 9) for (let k = a; k <= b; k++) bridge[k] = 1;
      i = Math.max(i + 1, b + 1);
    }
    return bridge;
  }
}

const SCRATCH = createSample();
