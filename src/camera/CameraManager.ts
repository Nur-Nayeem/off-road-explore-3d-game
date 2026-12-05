import * as THREE from "three";
import { GAME_CONFIG } from "../config/game.config";
import { FirstPersonCamera } from "./FirstPersonCamera";
import { ThirdPersonCamera, type CameraRig } from "./ThirdPersonCamera";

export type CameraMode = "chase" | "cockpit";

export class CameraManager {
  readonly camera: THREE.PerspectiveCamera;
  private readonly rigs: Record<CameraMode, CameraRig> = {
    chase: new ThirdPersonCamera(),
    cockpit: new FirstPersonCamera(),
  };
  private currentMode: CameraMode = "chase";

  constructor() {
    const { fov, near, far } = GAME_CONFIG.camera;
    this.camera = new THREE.PerspectiveCamera(fov, innerWidth / innerHeight, near, far);
  }

  get mode(): CameraMode {
    return this.currentMode;
  }

  toggle(target: THREE.Object3D) {
    this.currentMode = this.currentMode === "chase" ? "cockpit" : "chase";
    this.camera.up.set(0, 1, 0);
    this.rigs[this.currentMode].snap(this.camera, target);
  }

  snap(target: THREE.Object3D) {
    this.rigs[this.currentMode].snap(this.camera, target);
  }

  update(target: THREE.Object3D, delta: number) {
    this.rigs[this.currentMode].update(this.camera, target, delta);
  }
}
