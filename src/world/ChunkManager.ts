import * as CANNON from "cannon-es";
import * as THREE from "three";
import { QUALITY } from "../config/quality";
import { WORLD_CONFIG } from "../config/world.config";
import { GROUP } from "../core/collision";
import type { PhysicsWorld } from "../core/PhysicsWorld";
import { GRASS_STRIDE, perimeterIndices, ROCK_STRIDE, TREE_STRIDE, type ChunkData, type ChunkRequest } from "./gen/ChunkBuilder";
import type { RoadData } from "./gen/WorldGen";
import type { GrassAssets, RockAssets, TreeAssets } from "./render/Vegetation";
import type { WorkerInbound } from "./workers/terrain.worker";

const { chunkSize: S, physicsRing, grassRing } = WORLD_CONFIG;
const { lods, treeDetailRing, treeRing, rockRing } = QUALITY;
/** Grass is invisible past ~62 m (it shrinks away in the shader); don't even draw it beyond this. */
const GRASS_DRAW_DISTANCE = 70;
/** Main-thread time per frame for turning finished chunks into meshes and bodies. */
const APPLY_BUDGET_MS = 4;
/** View distance in chunks; `?view=6` in the URL lowers it for slower machines. */
const viewRadius = Math.max(3, Math.min(14, Number(new URLSearchParams(location.search).get("view")) || QUALITY.viewRadius));

interface Chunk {
  key: string;
  cx: number;
  cz: number;
  ring: number;
  res: number;
  wantedRes: number;
  mesh: THREE.Mesh | null;
  heights: Float32Array | null;
  trees: Float32Array | null;
  rocks: Float32Array | null;
  treeMeshes: THREE.InstancedMesh[];
  rockMesh: THREE.InstancedMesh | null;
  grassMesh: THREE.InstancedMesh | null;
  body: CANNON.Body | null;
  treeDetail: boolean;
  rockDetail: boolean;
}

interface Job {
  key: string;
  req: ChunkRequest;
  priority: number;
}

const resForRing = (ring: number) => lods.find((l) => ring <= l.maxRing)!.res;
const chunkKey = (cx: number, cz: number) => `${cx},${cz}`;

/**
 * Streams the endless terrain around the player. Chunks are built in Web
 * Workers at a detail level that depends on distance; the nearest ones also
 * get physics heightfields, trees, rocks and grass.
 */
export class ChunkManager {
  private readonly chunks = new Map<string, Chunk>();
  private readonly queue = new Map<string, Job>();
  private readonly workers: Worker[] = [];
  private readonly busy: (string | null)[] = [];
  private readonly indexCache = new Map<number, THREE.BufferAttribute>();
  private readonly group = new THREE.Group();
  private readonly colliders = new PropColliders();
  private centerX = Number.NaN;
  private centerZ = Number.NaN;
  private readonly scene: THREE.Scene;
  private readonly physics: PhysicsWorld;
  private readonly material: THREE.Material;
  private readonly treeAssets: TreeAssets;
  private readonly rockAssets: RockAssets;
  /** Finished chunks from the workers, waiting to be turned into meshes. */
  private readonly results: ChunkData[] = [];
  private readonly grassAssets: GrassAssets;

  constructor(scene: THREE.Scene, physics: PhysicsWorld, material: THREE.Material, road: RoadData, assets: { trees: TreeAssets; rocks: RockAssets; grass: GrassAssets }) {
    this.scene = scene;
    this.physics = physics;
    this.material = material;
    this.treeAssets = assets.trees;
    this.rockAssets = assets.rocks;
    this.grassAssets = assets.grass;
    scene.add(this.group);

    const count = Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
    for (let i = 0; i < count; i++) {
      const worker = new Worker(new URL("./workers/terrain.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<{ id: number; data: ChunkData }>) => {
        // Free the worker at once, but build the meshes inside the frame budget.
        this.busy[i] = null;
        this.results.push(event.data.data);
      };
      const init: WorkerInbound = { type: "init", seed: WORLD_CONFIG.seed, road };
      worker.postMessage(init);
      this.workers.push(worker);
      this.busy.push(null);
    }
  }

  /** True once the ground under and around (x, z) has physics. */
  isReady(x: number, z: number): boolean {
    const cx = Math.floor(x / S), cz = Math.floor(z / S);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (!this.chunks.get(chunkKey(cx + dx, cz + dz))?.body) return false;
      }
    }
    return true;
  }

  /** Fraction of the view built so far, for the loading screen. */
  get progress(): number {
    let done = 0;
    for (const chunk of this.chunks.values()) if (chunk.mesh) done++;
    return this.chunks.size ? done / this.chunks.size : 0;
  }

  update(focus: THREE.Vector3) {
    const cx = Math.floor(focus.x / S), cz = Math.floor(focus.z / S);
    if (cx !== this.centerX || cz !== this.centerZ) {
      this.centerX = cx;
      this.centerZ = cz;
      this.recenter();
    }
    this.applyResults();
    this.cullGrass(focus);
    this.colliders.update(focus, this.chunks.values(), this.physics);
    this.dispatch();
  }

  /**
   * Turns finished chunks into meshes, nearest first, within a time budget so a
   * burst of results can't stall a frame. Chunks the jeep needs right now
   * (physics rings) are never deferred.
   */
  private applyResults() {
    if (this.results.length === 0) return;
    const ringOf = (data: ChunkData) => Math.max(Math.abs(data.cx - this.centerX), Math.abs(data.cz - this.centerZ));
    this.results.sort((a, b) => ringOf(a) - ringOf(b));
    const start = performance.now();
    while (this.results.length > 0) {
      const urgent = ringOf(this.results[0]) <= physicsRing;
      if (!urgent && performance.now() - start > APPLY_BUDGET_MS) break;
      this.onResult(this.results.shift()!);
    }
  }

  /** Only chunks whose nearest edge is within grass range draw their grass. */
  private cullGrass(focus: THREE.Vector3) {
    for (const chunk of this.chunks.values()) {
      if (!chunk.grassMesh) continue;
      const x0 = chunk.cx * S, z0 = chunk.cz * S;
      const dx = Math.max(x0 - focus.x, 0, focus.x - (x0 + S));
      const dz = Math.max(z0 - focus.z, 0, focus.z - (z0 + S));
      chunk.grassMesh.visible = QUALITY.grass && dx * dx + dz * dz < GRASS_DRAW_DISTANCE * GRASS_DRAW_DISTANCE;
    }
  }

  private recenter() {
    const { centerX: cx, centerZ: cz } = this;
    // Drop chunks that are now out of range.
    for (const [key, chunk] of this.chunks) {
      if (Math.max(Math.abs(chunk.cx - cx), Math.abs(chunk.cz - cz)) > viewRadius + 1) {
        this.unload(chunk);
        this.chunks.delete(key);
        this.queue.delete(key);
      }
    }
    for (let dx = -viewRadius; dx <= viewRadius; dx++) {
      for (let dz = -viewRadius; dz <= viewRadius; dz++) {
        const key = chunkKey(cx + dx, cz + dz);
        let chunk = this.chunks.get(key);
        if (!chunk) {
          chunk = {
            key, cx: cx + dx, cz: cz + dz, ring: 0, res: 0, wantedRes: 0, mesh: null, heights: null, trees: null, rocks: null,
            treeMeshes: [], rockMesh: null, grassMesh: null, body: null, treeDetail: false, rockDetail: false,
          };
          this.chunks.set(key, chunk);
        }
      }
    }
    for (const chunk of this.chunks.values()) {
      chunk.ring = Math.max(Math.abs(chunk.cx - cx), Math.abs(chunk.cz - cz));
      chunk.wantedRes = resForRing(Math.min(chunk.ring, viewRadius));
      const needsDetail = chunk.ring <= physicsRing && !chunk.heights;
      if (chunk.res !== chunk.wantedRes || needsDetail) {
        this.queue.set(chunk.key, {
          key: chunk.key,
          req: { cx: chunk.cx, cz: chunk.cz, res: chunk.wantedRes, detail: chunk.ring <= Math.max(physicsRing, grassRing) },
          priority: chunk.ring + (chunk.mesh ? 0.5 : 0),
        });
      } else {
        this.queue.delete(chunk.key);
      }
      this.applyVisibility(chunk);
    }
  }

  private dispatch() {
    for (let w = 0; w < this.workers.length; w++) {
      if (this.busy[w] !== null || this.queue.size === 0) continue;
      let best: Job | null = null;
      for (const job of this.queue.values()) if (!best || job.priority < best.priority) best = job;
      if (!best) return;
      this.queue.delete(best.key);
      this.busy[w] = best.key;
      const msg: WorkerInbound = { type: "build", id: 0, req: best.req };
      this.workers[w].postMessage(msg);
    }
  }

  private onResult(data: ChunkData) {
    const chunk = this.chunks.get(chunkKey(data.cx, data.cz));
    if (!chunk) return;
    // A stale result is still better than a hole in the ground.
    if (data.res !== chunk.wantedRes && chunk.mesh) return;

    if (chunk.mesh) {
      this.group.remove(chunk.mesh);
      chunk.mesh.geometry.dispose();
    }
    chunk.mesh = this.createMesh(data);
    chunk.res = data.res;
    this.group.add(chunk.mesh);

    if (data.heights) {
      chunk.heights = data.heights;
      // New, finer heights: rebuild the physics body from them.
      if (chunk.body) {
        this.physics.world.removeBody(chunk.body);
        chunk.body = null;
      }
    }
    if (data.trees.length && !chunk.trees) {
      chunk.trees = data.trees;
      chunk.treeMeshes = this.createTrees(data.trees, chunk.ring <= treeDetailRing);
      chunk.treeDetail = chunk.ring <= treeDetailRing;
      this.group.add(...chunk.treeMeshes);
    }
    if (data.rocks.length && !chunk.rocks) {
      chunk.rocks = data.rocks;
      chunk.rockDetail = chunk.ring <= treeDetailRing;
      chunk.rockMesh = this.createRocks(data.rocks, chunk.rockDetail);
      this.group.add(chunk.rockMesh);
    }
    if (QUALITY.grass && data.grass.length && !chunk.grassMesh) {
      chunk.grassMesh = this.createGrass(data.grass);
      this.group.add(chunk.grassMesh);
    }
    this.applyVisibility(chunk);
  }

  /** Shows/hides the chunk's extras and adds/removes its physics for its current ring. */
  private applyVisibility(chunk: Chunk) {
    const { ring } = chunk;
    if (chunk.mesh) {
      chunk.mesh.castShadow = ring <= 1;
    }
    const detail = ring <= treeDetailRing;
    if (chunk.treeMeshes.length && detail !== chunk.treeDetail) {
      chunk.treeDetail = detail;
      chunk.treeMeshes.forEach((mesh, variant) => {
        mesh.geometry = this.treeAssets.geometries[variant][detail ? 0 : 1];
        mesh.castShadow = detail;
      });
    }
    chunk.treeMeshes.forEach((mesh) => (mesh.visible = ring <= treeRing));
    if (chunk.rockMesh) {
      chunk.rockMesh.visible = ring <= rockRing;
      if (detail !== chunk.rockDetail) {
        chunk.rockDetail = detail;
        chunk.rockMesh.geometry = this.rockAssets.geometries[detail ? 0 : 1];
        chunk.rockMesh.castShadow = detail;
      }
    }

    // Low quality builds the outer physics ring at 2 m; it is refined when the jeep gets close.
    const wantBody = ring <= physicsRing && chunk.heights !== null && chunk.res <= 2;
    if (wantBody && !chunk.body) {
      chunk.body = this.createBody(chunk);
      this.physics.addBody(chunk.body);
    } else if (!wantBody && chunk.body) {
      this.physics.world.removeBody(chunk.body);
      chunk.body = null;
    }
    if (ring > grassRing && chunk.grassMesh) {
      this.group.remove(chunk.grassMesh);
      chunk.grassMesh.dispose();
      chunk.grassMesh = null;
    }
    if (ring > physicsRing) chunk.heights = null;
  }

  private createMesh(data: ChunkData): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(data.normals, 3));
    geometry.setAttribute("surf", new THREE.BufferAttribute(data.surf, 2));
    geometry.setIndex(this.indexFor(data.n));
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.position.set(data.cx * S, 0, data.cz * S);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }

  /** Grid triangles plus skirt quads (both windings, so skirts show from any side). */
  private indexFor(n: number): THREE.BufferAttribute {
    let index = this.indexCache.get(n);
    if (index) return index;
    const ring = perimeterIndices(n);
    const P = ring.length;
    const indices = new Uint32Array((n - 1) * (n - 1) * 6 + P * 12);
    let k = 0;
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const a = j * n + i, b = a + n, c = a + 1, d = b + 1;
        indices[k++] = a; indices[k++] = b; indices[k++] = c;
        indices[k++] = c; indices[k++] = b; indices[k++] = d;
      }
    }
    for (let p = 0; p < P; p++) {
      const top0 = ring[p], top1 = ring[(p + 1) % P];
      const bot0 = n * n + p, bot1 = n * n + ((p + 1) % P);
      indices[k++] = top0; indices[k++] = bot0; indices[k++] = top1;
      indices[k++] = top1; indices[k++] = bot0; indices[k++] = bot1;
      indices[k++] = top0; indices[k++] = top1; indices[k++] = bot0;
      indices[k++] = top1; indices[k++] = bot1; indices[k++] = bot0;
    }
    index = new THREE.BufferAttribute(indices, 1);
    this.indexCache.set(n, index);
    return index;
  }

  private createTrees(trees: Float32Array, detail: boolean): THREE.InstancedMesh[] {
    const count = trees.length / TREE_STRIDE;
    const byVariant: number[][] = [[], []];
    for (let t = 0; t < count; t++) byVariant[trees[t * TREE_STRIDE + 5]].push(t);
    const matrix = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const color = new THREE.Color();
    return byVariant.map((list, variant) => {
      const mesh = new THREE.InstancedMesh(this.treeAssets.geometries[variant][detail ? 0 : 1], this.treeAssets.material, Math.max(1, list.length));
      mesh.count = list.length;
      list.forEach((t, i) => {
        const o = t * TREE_STRIDE;
        const scale = trees[o + 3];
        p.set(trees[o], trees[o + 1], trees[o + 2]);
        q.setFromAxisAngle(up, trees[o + 4]);
        s.set(scale, scale * (0.9 + trees[o + 6] * 0.2), scale);
        mesh.setMatrixAt(i, matrix.compose(p, q, s));
        const shade = 0.78 + trees[o + 6] * 0.38;
        mesh.setColorAt(i, color.setRGB(shade * 0.96, shade, shade * (0.88 + trees[o + 6] * 0.15)));
      });
      mesh.castShadow = detail;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      return mesh;
    });
  }

  private createRocks(rocks: Float32Array, detail: boolean): THREE.InstancedMesh {
    const count = rocks.length / ROCK_STRIDE;
    const mesh = new THREE.InstancedMesh(this.rockAssets.geometries[detail ? 0 : 1], this.rockAssets.material, count);
    const matrix = new THREE.Matrix4();
    const e = new THREE.Euler();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const color = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const o = i * ROCK_STRIDE;
      p.set(rocks[o], rocks[o + 1], rocks[o + 2]);
      s.set(rocks[o + 3], rocks[o + 4], rocks[o + 5]);
      q.setFromEuler(e.set(rocks[o + 7] * 0.3 - 0.15, rocks[o + 6], rocks[o + 7] * 0.2 - 0.1));
      mesh.setMatrixAt(i, matrix.compose(p, q, s));
      const shade = 0.75 + rocks[o + 7] * 0.4;
      mesh.setColorAt(i, color.setRGB(shade, shade * 0.98, shade * 0.94));
    }
    mesh.castShadow = detail;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  private createGrass(grass: Float32Array): THREE.InstancedMesh {
    const count = grass.length / GRASS_STRIDE;
    const mesh = new THREE.InstancedMesh(this.grassAssets.geometry, this.grassAssets.material, count);
    const matrix = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const color = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const o = i * GRASS_STRIDE;
      p.set(grass[o], grass[o + 1], grass[o + 2]);
      q.setFromAxisAngle(up, grass[o + 4]);
      const scale = grass[o + 3];
      s.set(scale, scale * (0.8 + grass[o + 5] * 0.5), scale);
      mesh.setMatrixAt(i, matrix.compose(p, q, s));
      const shade = 0.75 + grass[o + 5] * 0.4;
      mesh.setColorAt(i, color.setRGB(shade * (0.95 + grass[o + 5] * 0.15), shade, shade * 0.9));
    }
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  /** cannon heightfield: data[i][j] is the height at x = i·res, and z running backwards from the far edge. */
  private createBody(chunk: Chunk): CANNON.Body {
    const heights = chunk.heights!;
    const n = Math.round(Math.sqrt(heights.length));
    const res = S / (n - 1);
    const matrix: number[][] = [];
    for (let i = 0; i < n; i++) {
      const row: number[] = new Array(n);
      for (let j = 0; j < n; j++) row[j] = heights[(n - 1 - j) * n + i];
      matrix.push(row);
    }
    const body = new CANNON.Body({ mass: 0, collisionFilterGroup: GROUP.GROUND });
    const shape = new CANNON.Heightfield(matrix, { elementSize: res });
    shape.collisionFilterGroup = GROUP.GROUND;
    body.addShape(shape);
    body.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    body.position.set(chunk.cx * S, 0, chunk.cz * S + S);
    body.updateAABB();
    return body;
  }

  private unload(chunk: Chunk) {
    if (chunk.mesh) {
      this.group.remove(chunk.mesh);
      chunk.mesh.geometry.dispose();
    }
    for (const mesh of chunk.treeMeshes) {
      this.group.remove(mesh);
      mesh.dispose();
    }
    if (chunk.rockMesh) {
      this.group.remove(chunk.rockMesh);
      chunk.rockMesh.dispose();
    }
    if (chunk.grassMesh) {
      this.group.remove(chunk.grassMesh);
      chunk.grassMesh.dispose();
    }
    if (chunk.body) this.physics.world.removeBody(chunk.body);
  }

  dispose() {
    this.workers.forEach((w) => w.terminate());
    this.scene.remove(this.group);
  }
}

/** Only trees and rocks close to the jeep get physics bodies, so the world stays cheap. */
class PropColliders {
  private readonly bodies = new Map<string, CANNON.Body>();
  private frame = 0;
  private readonly radius = 45;

  update(focus: THREE.Vector3, chunks: Iterable<Chunk>, physics: PhysicsWorld) {
    if (this.frame++ % 15 !== 0) return;
    const wanted = new Set<string>();
    const r2 = this.radius * this.radius;
    for (const chunk of chunks) {
      if (chunk.ring > 1) continue;
      const { trees, rocks } = chunk;
      if (trees) {
        for (let t = 0; t < trees.length; t += TREE_STRIDE) {
          const dx = trees[t] - focus.x, dz = trees[t + 2] - focus.z;
          if (dx * dx + dz * dz > r2) continue;
          const key = `${chunk.key}:t${t}`;
          wanted.add(key);
          if (!this.bodies.has(key)) {
            const scale = trees[t + 3];
            const body = new CANNON.Body({ mass: 0, shape: new CANNON.Cylinder(0.32 * scale, 0.38 * scale, 5, 8) });
            body.position.set(trees[t], trees[t + 1] + 2.5, trees[t + 2]);
            this.add(key, body, physics);
          }
        }
      }
      if (rocks) {
        for (let r = 0; r < rocks.length; r += ROCK_STRIDE) {
          const sx = rocks[r + 3], sy = rocks[r + 4], sz = rocks[r + 5];
          if (Math.min(sx, sz) < 0.7) continue;
          const dx = rocks[r] - focus.x, dz = rocks[r + 2] - focus.z;
          if (dx * dx + dz * dz > r2) continue;
          const key = `${chunk.key}:r${r}`;
          wanted.add(key);
          if (!this.bodies.has(key)) {
            const radius = (sx + sz) * 0.5 * 0.85;
            const body = new CANNON.Body({ mass: 0, shape: new CANNON.Sphere(radius) });
            body.position.set(rocks[r], rocks[r + 1] + sy * 0.9 - radius, rocks[r + 2]);
            this.add(key, body, physics);
          }
        }
      }
    }
    for (const [key, body] of this.bodies) {
      if (wanted.has(key)) continue;
      physics.world.removeBody(body);
      this.bodies.delete(key);
    }
  }

  private add(key: string, body: CANNON.Body, physics: PhysicsWorld) {
    body.updateAABB();
    physics.addBody(body);
    this.bodies.set(key, body);
  }
}
