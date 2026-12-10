import * as CANNON from "cannon-es";
import { VEHICLE_CONFIG } from "../config/vehicle.config";
import { ALL_BUT_GROUND, GROUP } from "../core/collision";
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
      const shape = new CANNON.Box(new CANNON.Vec3(hx, hy, hz));
      shape.collisionFilterMask = ALL_BUT_GROUND;
      this.chassis.addShape(shape, new CANNON.Vec3(cx - com.x, cy - com.y, cz - com.z));
    }
    // Ground contact for the body (bottoming out, landing on the roof) goes through
    // small spheres hugging the body's corners: far cheaper than box-vs-heightfield.
    for (const [x, y, z, r] of chassis.groundSpheres) {
      const sphere = new CANNON.Sphere(r);
      sphere.collisionFilterMask = GROUP.GROUND;
      this.chassis.addShape(sphere, new CANNON.Vec3(x - com.x, y - com.y, z - com.z));
    }
    // The body only touches the world when scraping walls, rails or rocks: let it slide
    // instead of sticking. Tyre grip comes from the raycast wheels, not this material.
    const body = new CANNON.Material("chassis");
    world.addContactMaterial(new CANNON.ContactMaterial(body, world.defaultMaterial, { friction: 0.04, restitution: 0.05 }));
    this.chassis.material = body;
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

  /** Puts the jeep at a model-space ground position, facing `heading` (yaw, radians). */
  reset(position?: { x: number; y: number; z: number }, heading = 0) {
    this.chassis.quaternion.setFromEuler(0, heading, 0);
    if (position) {
      const { centerOfMass: com } = VEHICLE_CONFIG;
      const offset = this.chassis.quaternion.vmult(new CANNON.Vec3(com.x, com.y, com.z));
      this.chassis.position.set(position.x + offset.x, position.y + offset.y, position.z + offset.z);
    } else {
      this.placeAtSpawn();
    }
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
