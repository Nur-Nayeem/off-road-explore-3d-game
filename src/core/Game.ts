import type * as THREE from "three";
import { CameraManager } from "../camera/CameraManager";
import { InputManager } from "../controls/InputManager";
import { KeyboardControls } from "../controls/KeyboardControls";
import { HUD } from "../ui/HUD";
import { MobileControls } from "../ui/MobileControls";
import { Vehicle } from "../vehicle/Vehicle";
import { WorldManager } from "../world/WorldManager";
import { GameLoop } from "./GameLoop";
import { PhysicsWorld } from "./PhysicsWorld";
import { createRenderer, resizeRenderer } from "./Renderer";
import { SceneManager } from "./SceneManager";

export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: SceneManager;
  private readonly physics = new PhysicsWorld();
  private readonly cameras = new CameraManager();
  private readonly input = new InputManager();
  private readonly vehicle: Vehicle;
  private readonly hud: HUD;
  private readonly loop = new GameLoop((delta) => this.update(delta));
  private paused = false;

  constructor(container: HTMLElement) {
    this.renderer = createRenderer(container);
    this.scene = new SceneManager(this.renderer);
    new WorldManager(this.scene, this.physics);
    this.vehicle = new Vehicle(this.scene.scene, this.physics.world);

    new KeyboardControls(this.input);
    new MobileControls(container, this.input);
    this.hud = new HUD(container, this.input);

    this.input.on("camera", () => {
      this.cameras.toggle(this.vehicle.object);
      this.vehicle.model.driver.visible = this.cameras.mode !== "cockpit";
    });
    this.input.on("reset", () => this.resetVehicle());
    this.input.on("pause", () => this.togglePause());
    window.addEventListener("resize", () => resizeRenderer(this.renderer, this.cameras.camera));

    this.cameras.snap(this.vehicle.object);
  }

  start() {
    this.loop.start();
  }

  private update(delta: number) {
    if (!this.paused) {
      this.vehicle.drive(this.input.drive, delta);
      this.physics.step(delta);
    }
    this.vehicle.sync();

    const target = this.vehicle.object;
    this.cameras.update(target, delta);
    this.scene.update(this.cameras.camera, target.position);
    this.hud.update(this.vehicle.speedKmh, this.vehicle.gear);

    this.renderer.render(this.scene.scene, this.cameras.camera);
  }

  private resetVehicle() {
    this.vehicle.reset();
    this.cameras.snap(this.vehicle.object);
  }

  private togglePause() {
    this.paused = !this.paused;
    this.input.releaseAll();
    this.hud.setPaused(this.paused);
  }
}
