import * as CANNON from "cannon-es";
import { VEHICLE_CONFIG } from "../config/vehicle.config";
import type { VehicleControls } from "./VehicleController";

const LOCAL_FORWARD = new CANNON.Vec3(0, 0, -1);

export class VehiclePhysics {
  readonly chassis: CANNON.Body;
  readonly raycast: CANNON.RaycastVehicle;
  private readonly forward = new CANNON.Vec3();

  constructor(world: CANNON.World) {
    const { centerOfMass: com, chassis, wheel, wheelMounts, suspensionMountY } = VEHICLE_CONFIG;

    this.chassis = new CANNON.Body({ mass: chassis.mass, allowSleep: false });
    // Shapes are offset from the body origin, which is the centre of mass.
    for (const box of chassis.boxes) {
      const [hx, hy, hz] = box.half;
      const [cx, cy, cz] = box.center;
      this.chassis.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)), new CANNON.Vec3(cx - com.x, cy - com.y, cz - com.z));
    }
    this.chassis.angularDamping = chassis.angularDamping;
    this.chassis.linearDamping = chassis.linearDamping;
    this.placeAtSpawn();
    world.addBody(this.chassis);

    this.raycast = new CANNON.RaycastVehicle({
      chassisBody: this.chassis,
      indexRightAxis: 0,
      indexForwardAxis: 2,
      indexUpAxis: 1,
    });
    for (const mount of wheelMounts) {
      this.raycast.addWheel({
        ...wheel,
        directionLocal: new CANNON.Vec3(0, -1, 0),
        axleLocal: new CANNON.Vec3(-1, 0, 0),
        chassisConnectionPointLocal: new CANNON.Vec3(mount.x - com.x, suspensionMountY - com.y, mount.z - com.z),
        isFrontWheel: mount.front,
      });
    }
    this.raycast.addToWorld(world);
  }

  apply(controls: VehicleControls) {
    this.raycast.wheelInfos.forEach((info, i) => {
      if (info.isFrontWheel) this.raycast.setSteeringValue(controls.steering, i);
      // Four-wheel drive: every wheel gets engine force.
      this.raycast.applyEngineForce(controls.engineForce, i);
      this.raycast.setBrake(controls.brakeForce, i);
    });
  }

  reset() {
    this.placeAtSpawn();
    this.chassis.quaternion.set(0, 0, 0, 1);
    this.chassis.velocity.set(0, 0, 0);
    this.chassis.angularVelocity.set(0, 0, 0);
    this.chassis.wakeUp();
  }

  get speedKmh(): number {
    return this.chassis.velocity.length() * 3.6;
  }

  /** Signed speed along the jeep's nose in m/s: positive forward, negative reversing. */
  get forwardSpeed(): number {
    this.chassis.quaternion.vmult(LOCAL_FORWARD, this.forward);
    return this.chassis.velocity.dot(this.forward);
  }

  wheelTransform(index: number): CANNON.Transform {
    this.raycast.updateWheelTransform(index);
    return this.raycast.wheelInfos[index].worldTransform;
  }

  private placeAtSpawn() {
    const { spawn, centerOfMass: com } = VEHICLE_CONFIG;
    this.chassis.position.set(spawn.x + com.x, spawn.y + com.y, spawn.z + com.z);
  }
}
