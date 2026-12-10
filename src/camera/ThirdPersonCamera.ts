import * as THREE from "three";

export interface CameraRig {
  update(camera: THREE.PerspectiveCamera, target: THREE.Object3D, delta: number): void;
  /** Jump straight to the ideal position, e.g. after a reset or a mode switch. */
  snap(camera: THREE.PerspectiveCamera, target: THREE.Object3D): void;
}

/** Smooth chase camera that follows the jeep's heading, ignoring pitch and roll. */
export class ThirdPersonCamera implements CameraRig {
  distance = 9.5;
  height = 4.2;
  /** Look-at point above the jeep's model origin (ground level). */
  lookHeight = 1.5;
  stiffness = 4;
  /** Ground height lookup, so the camera never dips into a hillside. */
  groundAt: ((x: number, z: number) => number) | null = null;

  private readonly heading = new THREE.Vector3(0, 0, -1);
  private readonly desired = new THREE.Vector3();
  private readonly lookAt = new THREE.Vector3();
  private readonly nose = new THREE.Vector3();

  update(camera: THREE.PerspectiveCamera, target: THREE.Object3D, delta: number) {
    this.computeDesired(target);
    camera.position.lerp(this.desired, 1 - Math.exp(-this.stiffness * delta));
    this.keepAboveGround(camera);
    camera.lookAt(this.lookAt);
  }

  snap(camera: THREE.PerspectiveCamera, target: THREE.Object3D) {
    this.computeDesired(target);
    camera.position.copy(this.desired);
    this.keepAboveGround(camera);
    camera.lookAt(this.lookAt);
  }

  private keepAboveGround(camera: THREE.PerspectiveCamera) {
    if (!this.groundAt) return;
    const min = this.groundAt(camera.position.x, camera.position.z) + 1.3;
    if (camera.position.y < min) camera.position.y = min;
  }

  private computeDesired(target: THREE.Object3D) {
    // Flatten the nose direction so a tilted or flipped jeep doesn't drag the camera underground.
    this.nose.set(0, 0, -1).applyQuaternion(target.quaternion).setY(0);
    if (this.nose.lengthSq() > 1e-4) this.heading.copy(this.nose.normalize());

    this.lookAt.copy(target.position).y += this.lookHeight;
    this.desired.copy(this.lookAt).addScaledVector(this.heading, -this.distance);
    this.desired.y += this.height;
  }
}
