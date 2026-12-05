import * as THREE from "three";
import type { CameraRig } from "./ThirdPersonCamera";

/** Driver-seat view, rigidly attached to the jeep. */
export class FirstPersonCamera implements CameraRig {
  /** Driver's eye in jeep model space (left-hand drive, ground = 0). */
  readonly eye = new THREE.Vector3(-0.45, 2.26, 0.42);
  private readonly lookAhead = new THREE.Vector3(-0.45, 1.6, -12);
  private readonly lookAt = new THREE.Vector3();

  update(camera: THREE.PerspectiveCamera, target: THREE.Object3D) {
    target.updateMatrixWorld();
    camera.position.copy(this.eye).applyMatrix4(target.matrixWorld);
    camera.up.set(0, 1, 0).applyQuaternion(target.quaternion);
    camera.lookAt(this.lookAt.copy(this.lookAhead).applyMatrix4(target.matrixWorld));
  }

  snap(camera: THREE.PerspectiveCamera, target: THREE.Object3D) {
    this.update(camera, target);
  }
}
