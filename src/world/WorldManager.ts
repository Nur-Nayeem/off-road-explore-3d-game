import * as THREE from "three";
import { WORLD_CONFIG } from "../config/world.config";
import type { PhysicsWorld } from "../core/PhysicsWorld";
import type { SceneManager } from "../core/SceneManager";
import { createBridges } from "./Bridges";
import { ChunkManager } from "./ChunkManager";
import { Checkpoints, type Checkpoint } from "./Checkpoints";
import { WorldGen } from "./gen/WorldGen";
import { createRoadMesh } from "./RoadMesh";
import { createSurfaceTextures, createTerrainMaterial } from "./render/TerrainMaterial";
import { createGrassAssets, createRockAssets, createTreeAssets, type GrassAssets } from "./render/Vegetation";
import { Water } from "./Water";

export interface SpawnPoint {
  position: THREE.Vector3;
  heading: number;
}

/**
 * The open world: procedural mountains streamed in chunks, the mountain road
 * with its bridges and checkpoints, forests, rocks, grass and lakes.
 */
export class WorldManager {
  readonly gen: WorldGen;
  readonly chunks: ChunkManager;
  readonly checkpoints: Checkpoints;
  private readonly water = new Water();
  private readonly grass: GrassAssets;

  constructor(scene: SceneManager, physics: PhysicsWorld) {
    this.gen = new WorldGen(WORLD_CONFIG.seed);
    const textures = createSurfaceTextures();
    this.grass = createGrassAssets();
    this.chunks = new ChunkManager(scene.scene, physics, createTerrainMaterial(textures), this.gen.roadData, {
      trees: createTreeAssets(),
      rocks: createRockAssets(textures),
      grass: this.grass,
    });
    this.checkpoints = new Checkpoints(this.gen);
    scene.add(createRoadMesh(this.gen), createBridges(this.gen, physics), this.checkpoints.group, this.water.mesh);
  }

  update(focus: THREE.Vector3, camera: THREE.Camera, time: number) {
    this.chunks.update(focus);
    this.water.update(camera, time);
    this.grass.time.value = time;
  }

  heightAt(x: number, z: number): number {
    return this.gen.heightAt(x, z);
  }

  /** Where to put the jeep for a checkpoint: on the road, a few metres past the gate, facing along it. */
  spawnAt(checkpoint: Checkpoint): SpawnPoint {
    const road = this.gen.road;
    const index = Math.min(road.count - 2, checkpoint.index + 5);
    const dir = road.direction(index);
    const x = road.xs[index], z = road.zs[index];
    return {
      position: new THREE.Vector3(x, this.gen.roadSurfaceAt(index) + 0.4, z),
      heading: Math.atan2(-dir.x, -dir.z),
    };
  }
}
