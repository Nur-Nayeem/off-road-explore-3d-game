import * as THREE from "three";
import { VEHICLE_CONFIG } from "../config/vehicle.config";
import type { DriveInput } from "../controls/InputManager";

export interface VehicleControls {
  /** Front-wheel steering angle in radians. */
  steering: number;
  engineForce: number;
  brakeForce: number;
}

/** Turns player input into smooth, speed-aware vehicle controls. */
export class VehicleController {
  private steering = 0;

  /** @param forwardSpeed signed speed along the nose in m/s */
  update(input: DriveInput, delta: number, forwardSpeed: number): VehicleControls {
    const { drive } = VEHICLE_CONFIG;
    const maxForward = drive.maxSpeedKmh / 3.6;
    const maxReverse = drive.maxReverseKmh / 3.6;

    // Steering: smoothed, and less lock at speed so the jeep stays controllable.
    // RaycastVehicle steers left for positive values, so "right" is negative.
    const steerTarget = Number(input.left) - Number(input.right);
    this.steering = THREE.MathUtils.damp(this.steering, steerTarget, drive.steerResponse, delta);
    const speedFactor = THREE.MathUtils.clamp(Math.abs(forwardSpeed) / maxForward, 0, 1);
    const lock = THREE.MathUtils.lerp(drive.maxSteer, drive.highSpeedSteer, speedFactor);

    // Pedals: S brakes while rolling forward, then reverses; W does the mirror image.
    // With this wheel setup a positive force drives toward -Z, the jeep's nose.
    let engineForce = 0;
    let brakeForce = 0;
    if (input.throttle && !input.reverse) {
      if (forwardSpeed < -drive.brakeSwitchSpeed) brakeForce = drive.brakeForce;
      else engineForce = drive.engineForce * Math.max(0, 1 - forwardSpeed / maxForward);
    } else if (input.reverse && !input.throttle) {
      if (forwardSpeed > drive.brakeSwitchSpeed) brakeForce = drive.brakeForce;
      else engineForce = -drive.reverseForce * Math.max(0, 1 + forwardSpeed / maxReverse);
    } else if (!input.throttle && !input.reverse) {
      brakeForce = 1.5; // gentle engine braking so the jeep doesn't roll forever
    }
    if (input.handbrake) {
      brakeForce = drive.handbrakeForce;
      engineForce = 0;
    }

    return { steering: this.steering * lock, engineForce, brakeForce };
  }

  /** Last smoothed steering input in [-1, 1] (positive = left), for the steering wheel. */
  get steeringInput(): number {
    return this.steering;
  }

  reset() {
    this.steering = 0;
  }
}
