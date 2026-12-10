/** Result of a nearest-road query. Reuse one object to avoid garbage. */
export interface RoadHit {
  /** Horizontal distance to the road centre line. */
  dist: number;
  /** Road surface height at the closest point (without bumps). */
  height: number;
  /** Fractional sample index of the closest point (segment + t). */
  index: number;
  /** True if the closest point is on a bridge span. */
  bridge: boolean;
}

export function createRoadHit(): RoadHit {
  return { dist: Infinity, height: 0, index: 0, bridge: false };
}

const CELL = 32;
const cellKey = (ix: number, iz: number) => (ix + 32768) * 65536 + (iz + 32768);

/**
 * The finished road: a polyline of samples with a smoothed height profile,
 * bridge flags and a spatial grid for fast "closest road point" queries.
 */
export class Road {
  readonly count: number;
  /** Cumulative distance along the road at each sample (metres). */
  readonly distance: Float32Array;
  private readonly grid = new Map<number, number[]>();
  readonly xs: Float32Array;
  readonly zs: Float32Array;
  readonly hs: Float32Array;
  readonly bridge: Uint8Array;

  constructor(xs: Float32Array, zs: Float32Array, hs: Float32Array, bridge: Uint8Array) {
    this.xs = xs;
    this.zs = zs;
    this.hs = hs;
    this.bridge = bridge;
    this.count = xs.length;
    this.distance = new Float32Array(this.count);
    for (let i = 1; i < this.count; i++) {
      this.distance[i] = this.distance[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
    }
    for (let s = 0; s < this.count - 1; s++) {
      const minX = Math.floor(Math.min(xs[s], xs[s + 1]) / CELL), maxX = Math.floor(Math.max(xs[s], xs[s + 1]) / CELL);
      const minZ = Math.floor(Math.min(zs[s], zs[s + 1]) / CELL), maxZ = Math.floor(Math.max(zs[s], zs[s + 1]) / CELL);
      for (let ix = minX; ix <= maxX; ix++) {
        for (let iz = minZ; iz <= maxZ; iz++) {
          const key = cellKey(ix, iz);
          let list = this.grid.get(key);
          if (!list) this.grid.set(key, (list = []));
          list.push(s);
        }
      }
    }
  }

  get length(): number {
    return this.distance[this.count - 1];
  }

  /** Is segment s (between samples s and s+1) part of a bridge span? */
  isBridgeSegment(s: number): boolean {
    return this.bridge[s] === 1 && this.bridge[s + 1] === 1;
  }

  /** Unique segment indices whose cells touch the given box. */
  segmentsNear(minX: number, minZ: number, maxX: number, maxZ: number): number[] {
    const found = new Set<number>();
    for (let ix = Math.floor(minX / CELL); ix <= Math.floor(maxX / CELL); ix++) {
      for (let iz = Math.floor(minZ / CELL); iz <= Math.floor(maxZ / CELL); iz++) {
        const list = this.grid.get(cellKey(ix, iz));
        if (list) for (const s of list) found.add(s);
      }
    }
    return [...found];
  }

  /**
   * Closest road point within maxDist, checking only the given segments.
   * With `exclude`, ignores segments within `gap` samples of that index
   * (used to find a second, separate part of the road nearby).
   */
  nearestIn(x: number, z: number, maxDist: number, segments: ArrayLike<number>, out: RoadHit, exclude = -1, gap = 0): boolean {
    let best = maxDist * maxDist;
    let bestSeg = -1;
    let bestT = 0;
    const { xs, zs } = this;
    for (let k = 0; k < segments.length; k++) {
      const s = segments[k];
      if (exclude >= 0 && Math.abs(s - exclude) < gap) continue;
      const ax = xs[s], az = zs[s];
      const dx = xs[s + 1] - ax, dz = zs[s + 1] - az;
      const len2 = dx * dx + dz * dz || 1;
      let t = ((x - ax) * dx + (z - az) * dz) / len2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = ax + dx * t - x, pz = az + dz * t - z;
      const d2 = px * px + pz * pz;
      if (d2 < best) {
        best = d2;
        bestSeg = s;
        bestT = t;
      }
    }
    if (bestSeg < 0) {
      out.dist = Infinity;
      return false;
    }
    out.dist = Math.sqrt(best);
    out.height = this.hs[bestSeg] + (this.hs[bestSeg + 1] - this.hs[bestSeg]) * bestT;
    out.index = bestSeg + bestT;
    out.bridge = this.isBridgeSegment(bestSeg);
    return true;
  }

  /** Closest road point within maxDist, using the spatial grid (see nearestIn for exclude/gap). */
  nearest(x: number, z: number, maxDist: number, out: RoadHit, exclude = -1, gap = 0): boolean {
    let best = maxDist * maxDist;
    let bestSeg = -1;
    let bestT = 0;
    const { xs, zs } = this;
    const r = Math.ceil(maxDist / CELL);
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let ix = cx - r; ix <= cx + r; ix++) {
      for (let iz = cz - r; iz <= cz + r; iz++) {
        const list = this.grid.get(cellKey(ix, iz));
        if (!list) continue;
        for (const s of list) {
          if (exclude >= 0 && Math.abs(s - exclude) < gap) continue;
          const ax = xs[s], az = zs[s];
          const dx = xs[s + 1] - ax, dz = zs[s + 1] - az;
          const len2 = dx * dx + dz * dz || 1;
          let t = ((x - ax) * dx + (z - az) * dz) / len2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const px = ax + dx * t - x, pz = az + dz * t - z;
          const d2 = px * px + pz * pz;
          if (d2 < best) {
            best = d2;
            bestSeg = s;
            bestT = t;
          }
        }
      }
    }
    if (bestSeg < 0) {
      out.dist = Infinity;
      return false;
    }
    out.dist = Math.sqrt(best);
    out.height = this.hs[bestSeg] + (this.hs[bestSeg + 1] - this.hs[bestSeg]) * bestT;
    out.index = bestSeg + bestT;
    out.bridge = this.isBridgeSegment(bestSeg);
    return true;
  }

  /** Unit direction of travel at sample i (horizontal). */
  direction(i: number): { x: number; z: number } {
    const a = Math.max(0, Math.min(this.count - 2, Math.floor(i)));
    const dx = this.xs[a + 1] - this.xs[a], dz = this.zs[a + 1] - this.zs[a];
    const len = Math.hypot(dx, dz) || 1;
    return { x: dx / len, z: dz / len };
  }
}
