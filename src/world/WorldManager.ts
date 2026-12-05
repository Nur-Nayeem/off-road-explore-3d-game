import type { PhysicsWorld } from "../core/PhysicsWorld";
import type { SceneManager } from "../core/SceneManager";
import { Terrain } from "./Terrain";

/** Builds the current map. For now that's Mountain Valley only. */
export class WorldManager {
  readonly terrain: Terrain;

  constructor(scene: SceneManager, physics: PhysicsWorld) {
    this.terrain = new Terrain({ size: 240, mountainCount: 24, seed: 1337 });
    scene.add(this.terrain.group);
    physics.addBody(this.terrain.groundBody);
  }
}
