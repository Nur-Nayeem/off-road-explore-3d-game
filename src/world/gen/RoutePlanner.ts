/**
 * Plans the mountain road: a chain of waypoints over the high ground, joined
 * by A* paths whose cost punishes steep grades. Climbing a steep face is only
 * possible by traversing it, so switchbacks and ledge roads emerge naturally.
 */
export interface RouteOptions {
  start: { x: number; z: number; heading: number };
  length: number;
  step: number;
  maxGrade: number;
  water: number;
}

type HeightFn = (x: number, z: number) => number;

const CELL = 16;
const MOVES: [number, number][] = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
  [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2],
];
const USED_CELL = 48;
const usedKey = (x: number, z: number) => (Math.floor(x / USED_CELL) + 32768) * 65536 + (Math.floor(z / USED_CELL) + 32768);

export function planRoute(height: HeightFn, opts: RouteOptions): { xs: Float32Array; zs: Float32Array } {
  const used = new Set<number>();
  const points: [number, number][] = [[opts.start.x, opts.start.z]];
  let heading = opts.start.heading;
  let total = 0;
  let leg = 0;
  let failures = 0;

  while (total < opts.length * 1.35 && failures < 6) {
    const [cx, cz] = points[points.length - 1];
    const here = height(cx, cz);
    let path: [number, number][] | null = null;
    let target: [number, number] = [cx, cz];
    for (const candidate of pickWaypoints(height, cx, cz, here, heading, leg, used, opts.water)) {
      path = astar(height, cx, cz, candidate[0], candidate[1], used, points, opts);
      if (path && path.length >= 4) {
        target = candidate;
        break;
      }
    }
    if (!path || path.length < 4) {
      heading += 1.1;
      failures++;
      continue;
    }
    failures = 0;
    let legLength = 0;
    for (let i = 1; i < path.length; i++) {
      legLength += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
      points.push(path[i]);
    }
    // Mark the area of this leg so later legs keep their distance.
    for (const [x, z] of path) {
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) used.add(usedKey(x + dx * USED_CELL * 0.6, z + dz * USED_CELL * 0.6));
    }
    const back = path[Math.max(0, path.length - 20)];
    heading = Math.atan2(target[1] - back[1], target[0] - back[0]);
    total += legLength;
    leg++;
  }
  return resample(points, opts.step, opts.length);
}

/**
 * Candidate next waypoints 600–1000 m ahead, best first. Legs alternate
 * between climbing (higher ground, but at a drivable average grade) and
 * traversing along the range.
 */
function pickWaypoints(height: HeightFn, x: number, z: number, here: number, heading: number, leg: number, used: Set<number>, water: number): [number, number][] {
  const climb = leg % 3 !== 2;
  const scored: { p: [number, number]; score: number }[] = [];
  for (let a = -7; a <= 7; a++) {
    for (const dist of [600, 800, 1000]) {
      const angle = heading + (a / 7) * 1.4;
      const px = x + Math.cos(angle) * dist, pz = z + Math.sin(angle) * dist;
      const h = height(px, pz);
      const rise = h - here;
      // Ideal: climb 50-110 m on a climbing leg, stay level-ish on a traverse leg.
      const wantedRise = climb ? Math.min(110, Math.max(50, 260 - here)) : -20;
      let score = -Math.abs(rise - wantedRise) - 160 * (1 - Math.cos(angle - heading));
      if (Math.abs(rise) / dist > 0.12) score -= 300;
      if (h < water + 6) score -= 1000;
      if (used.has(usedKey(px, pz))) score -= 400;
      scored.push({ p: [px, pz], score });
    }
  }
  scored.sort((p, q) => q.score - p.score);
  return scored.slice(0, 6).map((s) => s.p);
}

/** Steeper than this between two nodes is treated as a cliff: no road goes there. */
const MAX_PASSABLE = 0.45;

/** Earlier road closer than this is off-limits, so the road never crosses or crowds itself. */
const KEEP_OUT = 26;

function astar(height: HeightFn, ax: number, az: number, bx: number, bz: number, used: Set<number>, previous: [number, number][], opts: RouteOptions): [number, number][] | null {
  const margin = 450;
  const x0 = Math.min(ax, bx) - margin, z0 = Math.min(az, bz) - margin;
  const W = Math.ceil((Math.max(ax, bx) + margin - x0) / CELL) + 1;
  const H = Math.ceil((Math.max(az, bz) + margin - z0) / CELL) + 1;
  const N = W * H;
  const heights = new Float32Array(N).fill(NaN);
  const g = new Float32Array(N).fill(Infinity);
  const from = new Int32Array(N).fill(-1);
  const closed = new Uint8Array(N);
  const usedNode = new Int8Array(N).fill(-1);
  const hAt = (i: number) => {
    let h = heights[i];
    if (Number.isNaN(h)) h = heights[i] = height(x0 + (i % W) * CELL, z0 + Math.floor(i / W) * CELL);
    return h;
  };
  const isUsed = (i: number) => {
    let u = usedNode[i];
    if (u < 0) u = usedNode[i] = used.has(usedKey(x0 + (i % W) * CELL, z0 + Math.floor(i / W) * CELL)) ? 1 : 0;
    return u === 1;
  };

  // Block the ground around the road built so far, except where this leg leaves from.
  const blocked = new Uint8Array(N);
  const r = Math.ceil(KEEP_OUT / CELL);
  for (const [px, pz] of previous) {
    if (Math.hypot(px - ax, pz - az) < 60) continue;
    const pi = Math.round((px - x0) / CELL), pj = Math.round((pz - z0) / CELL);
    if (pi < -r || pj < -r || pi >= W + r || pj >= H + r) continue;
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        const i = pi + di, j = pj + dj;
        if (i < 0 || j < 0 || i >= W || j >= H) continue;
        if (Math.hypot(x0 + i * CELL - px, z0 + j * CELL - pz) < KEEP_OUT) blocked[j * W + i] = 1;
      }
    }
  }

  const startI = Math.round((az - z0) / CELL) * W + Math.round((ax - x0) / CELL);
  const goalX = Math.round((bx - x0) / CELL), goalZ = Math.round((bz - z0) / CELL);
  const goalI = goalZ * W + goalX;
  const { maxGrade, water } = opts;

  // Search, then check the path against itself. Where it doubles back too
  // close (crossing, or a hairpin narrower than a road shelf), block that spot
  // and search again.
  let fallback: [number, number][] | null = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    g.fill(Infinity);
    from.fill(-1);
    closed.fill(0);
    const heap = new MinHeap();
    g[startI] = 0;
    heap.push(startI, 0);
    while (heap.size > 0) {
      const cur = heap.pop();
      if (cur === goalI) break;
      if (closed[cur]) continue;
      closed[cur] = 1;
      const cxi = cur % W, czi = Math.floor(cur / W);
      const hc = hAt(cur);
      for (const [mx, mz] of MOVES) {
        const nx = cxi + mx, nz = czi + mz;
        if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
        const ni = nz * W + nx;
        if (closed[ni] || blocked[ni]) continue;
        const d = Math.hypot(mx, mz) * CELL;
        const hn = hAt(ni);
        const grade = Math.abs(hn - hc) / d;
        if (grade > MAX_PASSABLE) continue;
        let cost = d * (1 + 25 * grade * grade);
        if (grade > maxGrade) cost += d * (grade - maxGrade) * 320;
        if (hn < water + 2.5) cost += d * 25;
        if (isUsed(ni)) cost += d * 5;
        const ng = g[cur] + cost;
        if (ng < g[ni]) {
          g[ni] = ng;
          from[ni] = cur;
          heap.push(ni, ng + Math.hypot(goalX - nx, goalZ - nz) * CELL * 1.15);
        }
      }
    }
    if (from[goalI] < 0) return fallback;
    const nodes: number[] = [];
    for (let i = goalI; i >= 0; i = from[i]) nodes.push(i);
    nodes.reverse();
    const path = nodes.map((i): [number, number] => [x0 + (i % W) * CELL, z0 + Math.floor(i / W) * CELL]);
    const conflict = selfConflict(nodes, W);
    if (conflict < 0) return path;
    fallback = path;
    const ci = conflict % W, cj = Math.floor(conflict / W);
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const i = ci + di, j = cj + dj;
        if (i >= 0 && j >= 0 && i < W && j < H && j * W + i !== startI && j * W + i !== goalI) blocked[j * W + i] = 1;
      }
    }
  }
  return fallback;
}

/** Minimum spacing between stretches of one leg that are not neighbours along it. */
const SELF_GAP = 22;

/** Returns a node where the path comes too close to an earlier part of itself, or -1. */
function selfConflict(nodes: number[], W: number): number {
  for (let b = 0; b < nodes.length; b++) {
    const bx = (nodes[b] % W) * CELL, bz = Math.floor(nodes[b] / W) * CELL;
    let along = 0;
    for (let a = b - 1; a >= 0; a--) {
      const ax = (nodes[a] % W) * CELL, az = Math.floor(nodes[a] / W) * CELL;
      const nx = (nodes[a + 1] % W) * CELL, nz = Math.floor(nodes[a + 1] / W) * CELL;
      along += Math.hypot(nx - ax, nz - az);
      // Only stretches well apart along the road count as separate.
      if (along < SELF_GAP * 3) continue;
      if (Math.hypot(bx - ax, bz - az) < SELF_GAP) return nodes[b];
    }
  }
  return -1;
}

/** Smooths the grid path into flowing curves and resamples it at a fixed spacing. */
function resample(points: [number, number][], step: number, length: number): { xs: Float32Array; zs: Float32Array } {
  let dense = evenly(points, 2);
  for (let pass = 0; pass < 4; pass++) {
    const next: [number, number][] = dense.map(([x, z], i) => {
      if (i === 0 || i === dense.length - 1) return [x, z];
      let sx = 0, sz = 0, n = 0;
      for (let k = -5; k <= 5; k++) {
        const p = dense[Math.max(0, Math.min(dense.length - 1, i + k))];
        sx += p[0];
        sz += p[1];
        n++;
      }
      return [sx / n, sz / n];
    });
    dense = next;
  }
  separate(dense, 18, 22);
  // Relaxing bunches points up, so re-space between rounds.
  for (let round = 0; round < 30; round++) {
    dense = evenly(dense, 2);
    if (relaxKinks(dense, 9)) break;
  }
  const even = evenly(dense, step);
  const count = Math.min(even.length, Math.floor(length / step));
  const xs = new Float32Array(count), zs = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    xs[i] = even[i][0];
    zs[i] = even[i][1];
  }
  return { xs, zs };
}

/**
 * Smooths only where the line bends harder than `maxTurnDeg` per sample,
 * leaving gentle curves (and switchback spacing) untouched.
 */
function relaxKinks(points: [number, number][], maxTurnDeg: number): boolean {
  const limit = (maxTurnDeg * Math.PI) / 180;
  const n = points.length;
  for (let iter = 0; iter < 20; iter++) {
    let bad = 0;
    for (let i = 2; i < n - 2; i++) {
      const [ax, az] = points[i - 1], [bx, bz] = points[i], [cx, cz] = points[i + 1];
      const a1 = Math.atan2(bz - az, bx - ax), a2 = Math.atan2(cz - bz, cx - bx);
      let d = Math.abs(a2 - a1);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if (d <= limit) continue;
      bad++;
      // Pull this point and its neighbours toward their local average.
      for (let k = -1; k <= 1; k++) {
        const j = i + k;
        const [px, pz] = points[j - 1], [nx, nz] = points[j + 1];
        points[j][0] = points[j][0] * 0.5 + (px + nx) * 0.25;
        points[j][1] = points[j][1] * 0.5 + (pz + nz) * 0.25;
      }
    }
    if (bad === 0) return true;
  }
  return false;
}

/**
 * Pushes apart parts of the road that are far apart along it but close in
 * space (tight hairpins, near-crossings), so every leg keeps its own shelf.
 * `gap` is the minimum index distance (in 2 m samples) to count as "another part".
 */
function separate(points: [number, number][], minSep: number, gap: number) {
  const cell = minSep;
  const n = points.length;
  for (let iter = 0; iter < 40; iter++) {
    const grid = new Map<number, number[]>();
    const key = (x: number, z: number) => (Math.floor(x / cell) + 32768) * 65536 + (Math.floor(z / cell) + 32768);
    points.forEach(([x, z], i) => {
      const k = key(x, z);
      let list = grid.get(k);
      if (!list) grid.set(k, (list = []));
      list.push(i);
    });
    let moved = 0;
    for (let i = 1; i < n - 1; i++) {
      const [x, z] = points[i];
      const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
      for (let ix = cx - 1; ix <= cx + 1; ix++) {
        for (let iz = cz - 1; iz <= cz + 1; iz++) {
          const list = grid.get((ix + 32768) * 65536 + (iz + 32768));
          if (!list) continue;
          for (const j of list) {
            if (Math.abs(i - j) < gap || j === 0 || j === n - 1) continue;
            const dx = points[j][0] - x, dz = points[j][1] - z;
            const d = Math.hypot(dx, dz);
            if (d >= minSep || d < 1e-3) continue;
            const push = (minSep - d) * 0.25 / d;
            points[i][0] -= dx * push;
            points[i][1] -= dz * push;
            points[j][0] += dx * push;
            points[j][1] += dz * push;
            moved++;
          }
        }
      }
    }
    // Keep the line smooth after pushing.
    for (let i = 1; i < n - 1; i++) {
      points[i][0] = points[i][0] * 0.6 + (points[i - 1][0] + points[i + 1][0]) * 0.2;
      points[i][1] = points[i][1] * 0.6 + (points[i - 1][1] + points[i + 1][1]) * 0.2;
    }
    if (moved === 0) break;
  }
}

function evenly(points: [number, number][], spacing: number): [number, number][] {
  const out: [number, number][] = [points[0]];
  let carry = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1];
    const [bx, bz] = points[i];
    const len = Math.hypot(bx - ax, bz - az);
    let t = spacing - carry;
    while (t <= len) {
      out.push([ax + ((bx - ax) * t) / len, az + ((bz - az) * t) / len]);
      t += spacing;
    }
    carry = len - (t - spacing);
  }
  return out;
}

class MinHeap {
  private items: number[] = [];
  private keys: number[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: number, key: number) {
    const items = this.items, keys = this.keys;
    let i = items.length;
    items.push(item);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      items[i] = items[p];
      keys[i] = keys[p];
      i = p;
    }
    items[i] = item;
    keys[i] = key;
  }

  pop(): number {
    const items = this.items, keys = this.keys;
    const top = items[0];
    const lastItem = items.pop()!;
    const lastKey = keys.pop()!;
    if (items.length > 0) {
      let i = 0;
      const n = items.length;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        let mk = lastKey;
        if (l < n && keys[l] < mk) {
          m = l;
          mk = keys[l];
        }
        if (r < n && keys[r] < mk) m = r;
        if (m === i) break;
        items[i] = items[m];
        keys[i] = keys[m];
        i = m;
      }
      items[i] = lastItem;
      keys[i] = lastKey;
    }
    return top;
  }
}
