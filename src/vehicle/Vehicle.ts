import * as CANNON from "cannon-es";
import type * as THREE from "three";
import { VEHICLE_CONFIG } from "../config/vehicle.config";
import type { DriveInput } from "../controls/InputManager";
import { VehicleController } from "./VehicleController";
import { VehicleModel } from "./VehicleModel";
import { VehiclePhysics } from "./VehiclePhysics";

export type Gear = "D" | "N" | "R";

/** Model origin (ground level) relative to the physics body origin (centre of mass). */
const { centerOfMass: COM } = VEHICLE_CONFIG;
const MODEL_OFFSET = new CANNON.Vec3(-COM.x, -COM.y, -COM.z);

/** Ties the physics vehicle, the visual model and the controller together. */
export class Vehicle {
  readonly model = new VehicleModel();
  readonly physics: VehiclePhysics;
  private readonly controller = new VehicleController();
  private readonly modelPosition = new CANNON.Vec3();
  private lastInput: DriveInput | null = null;

  constructor(scene: THREE.Scene, world: CANNON.World) {
    this.physics = new VehiclePhysics(world);
    scene.add(this.model.body, ...this.model.wheels);
    this.sync();
  }

  /** The object cameras follow. */
  get object(): THREE.Object3D {
    return this.model.body;
  }

  /** Call before the physics step. */
  drive(input: DriveInput, delta: number) {
    this.lastInput = input;
    this.physics.apply(this.controller.update(input, delta, this.physics.forwardSpeed));
    this.model.setSteering(this.controller.steeringInput);
  }

  /** Call after the physics step: copies physics transforms onto the visuals. */
  sync() {
    const { chassis } = this.physics;
    chassis.pointToWorldFrame(MODEL_OFFSET, this.modelPosition);
    this.model.body.position.set(this.modelPosition.x, this.modelPosition.y, this.modelPosition.z);
    this.model.body.quaternion.set(chassis.quaternion.x, chassis.quaternion.y, chassis.quaternion.z, chassis.quaternion.w);

    this.model.wheels.forEach((wheel, i) => {
      const { position, quaternion } = this.physics.wheelTransform(i);
      wheel.position.set(position.x, position.y, position.z);
      wheel.quaternion.set(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
    });
  }

  reset() {
    this.physics.reset();
    this.controller.reset();
    this.sync();
  }

  get speedKmh(): number {
    return this.physics.speedKmh;
  }

  get gear(): Gear {
    const speed = this.physics.forwardSpeed;
    if (speed > 0.4) return "D";
    if (speed < -0.4) return "R";
    if (this.lastInput?.reverse) return "R";
    if (this.lastInput?.throttle) return "D";
    return "N";
  }
}
