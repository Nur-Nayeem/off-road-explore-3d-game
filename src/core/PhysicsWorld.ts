import * as CANNON from "cannon-es";
import { GAME_CONFIG } from "../config/game.config";

export class PhysicsWorld {
  readonly world: CANNON.World;

  constructor() {
    this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, GAME_CONFIG.physics.gravity, 0) });
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.allowSleep = true;
  }

  /** Advances the simulation in fixed steps so driving feels the same at any frame rate. */
  step(delta: number) {
    const { fixedStep, maxSubSteps } = GAME_CONFIG.physics;
    this.world.step(fixedStep, delta, maxSubSteps);
  }

  addBody(body: CANNON.Body) {
    this.world.addBody(body);
  }
}
