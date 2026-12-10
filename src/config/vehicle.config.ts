/**
 * All positions are in MODEL space: y = 0 is the ground under a settled jeep,
 * the nose points to -Z and +X is the jeep's right side.
 * The physics body origin sits at the centre of mass; VehiclePhysics converts.
 */

export interface WheelMount {
  x: number;
  z: number;
  front: boolean;
}

export interface ChassisBox {
  half: [number, number, number];
  center: [number, number, number];
}

const WHEEL_X = 1.12;
const WHEEL_Z = 1.45;

export const VEHICLE_CONFIG = {
  /** Kept low so the jeep doesn't wheelie or tip in corners. */
  centerOfMass: { x: 0, y: 1.0, z: 0 },
  /** Model-space spawn point (y = a small drop onto the ground). */
  spawn: { x: 0, y: 0.25, z: 0 },
  chassis: {
    mass: 900,
    angularDamping: 0.4,
    linearDamping: 0.05,
    boxes: [
      { half: [1.06, 0.44, 2.45], center: [0, 1.21, -0.05] }, // body + bumpers
      { half: [0.98, 0.45, 1.5], center: [0, 2.1, 0.66] }, // cabin
    ] satisfies ChassisBox[],
    /** [x, y, z, radius]: spheres that touch the ground, tracing the boxes' outline. */
    groundSpheres: [
      // lower body: front, middle and rear corners
      [-0.62, 1.22, -2.05, 0.45], [0.62, 1.22, -2.05, 0.45],
      [-0.62, 1.22, -0.05, 0.45], [0.62, 1.22, -0.05, 0.45],
      [-0.62, 1.22, 1.95, 0.45], [0.62, 1.22, 1.95, 0.45],
      // roof corners
      [-0.54, 2.1, -0.4, 0.45], [0.54, 2.1, -0.4, 0.45],
      [-0.54, 2.1, 1.72, 0.45], [0.54, 2.1, 1.72, 0.45],
    ] as [number, number, number, number][],
  },
  wheel: {
    radius: 0.62,
    suspensionStiffness: 40,
    suspensionRestLength: 0.35,
    maxSuspensionTravel: 0.3,
    frictionSlip: 6,
    dampingRelaxation: 2.4,
    dampingCompression: 4.4,
    maxSuspensionForce: 200000,
    rollInfluence: 0.02,
  },
  /** Height of the suspension top mounts. Chosen so wheel centres settle at y = radius. */
  suspensionMountY: 0.915,
  wheelMounts: [
    { x: -WHEEL_X, z: -WHEEL_Z, front: true },
    { x: WHEEL_X, z: -WHEEL_Z, front: true },
    { x: -WHEEL_X, z: WHEEL_Z, front: false },
    { x: WHEEL_X, z: WHEEL_Z, front: false },
  ] satisfies WheelMount[],
  drive: {
    /** Per wheel (four-wheel drive). */
    engineForce: 2500,
    reverseForce: 1100,
    maxSpeedKmh: 90,
    maxReverseKmh: 25,
    /** Pressing the opposite pedal above this speed (m/s) brakes instead. */
    brakeSwitchSpeed: 1.0,
    brakeForce: 30,
    handbrakeForce: 45,
    /** Full lock at low speed, reduced at top speed for stability. */
    maxSteer: 0.52,
    highSpeedSteer: 0.2,
    steerResponse: 6,
  },
  paint: 0xc8180f,
};
