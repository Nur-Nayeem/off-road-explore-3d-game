import * as THREE from "three";
import { AudioManager } from "../audio/AudioManager";
import { CameraManager } from "../camera/CameraManager";
import { IS_TOUCH } from "../config/quality";
import { WORLD_CONFIG } from "../config/world.config";
import { InputManager } from "../controls/InputManager";
import { KeyboardControls } from "../controls/KeyboardControls";
import { HUD } from "../ui/HUD";
import { Minimap } from "../ui/Minimap";
import { MobileControls } from "../ui/MobileControls";
import { Vehicle } from "../vehicle/Vehicle";
import type { RoadHit } from "../world/gen/Road";
import { WorldManager } from "../world/WorldManager";
import { GameLoop } from "./GameLoop";
import { PhysicsWorld } from "./PhysicsWorld";
import { createRenderer, ResolutionScaler, resizeRenderer } from "./Renderer";
import { SceneManager } from "./SceneManager";

const NOSE = new THREE.Vector3();
const ROAD_HIT: RoadHit = { dist: 0, height: 0, index: 0, bridge: false };
const FALL_HIT: RoadHit = { dist: 0, height: 0, index: 0, bridge: false };
const UP = new THREE.Vector3();

/** How far below the nearby road (m) counts as having fallen off it. */
const FALL_DEPTH = 7;
/** Seconds the jeep may lie on its roof or hang stuck on a cliff before we rescue it. */
const STUCK_TIME = 3;
/** Seconds of fade-out before the jeep reappears at the checkpoint. */
const RESCUE_FADE = 0.9;

export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly resolution: ResolutionScaler;
  private readonly scene: SceneManager;
  private readonly physics = new PhysicsWorld();
  private readonly cameras = new CameraManager();
  private readonly input = new InputManager();
  private readonly audio = new AudioManager();
  private readonly world: WorldManager;
  private readonly vehicle: Vehicle;
  private readonly hud: HUD;
  private readonly minimap: Minimap;
  private readonly loop = new GameLoop((delta) => this.update(delta));
  private paused = false;
  /** Physics waits until the ground around the jeep has been built. */
  private loading = true;
  private time = 0;
  private driveTime = 0;
  private started = false;
  /** Time spent flipped or stuck off the road; triggers a rescue after STUCK_TIME. */
  private stuckTime = 0;
  /** Counts down while the screen fades before an automatic respawn; -1 when idle. */
  private rescueTimer = -1;
  /** No automatic rescue right after a respawn, while the jeep settles. */
  private rescueGrace = 0;
  /** Dev aid: when set, renders from this viewpoint instead of the chase camera. */
  photo: { position: THREE.Vector3; target: THREE.Vector3 } | null = null;

  constructor(container: HTMLElement) {
    this.renderer = createRenderer(container);
    this.resolution = new ResolutionScaler(this.renderer);
    this.scene = new SceneManager(this.renderer);
    this.world = new WorldManager(this.scene, this.physics);
    this.vehicle = new Vehicle(this.scene.scene, this.physics.world);
    this.placeAtCheckpoint();

    new KeyboardControls(this.input);
    new MobileControls(container, this.input);
    this.hud = new HUD(container, this.input);
    this.minimap = new Minimap(this.hud.root, this.world.gen.road, this.world.checkpoints.list);
    this.cameras.setGround((x, z) => this.world.heightAt(x, z));

    this.hud.setMuted(this.audio.muted);
    this.input.on("sound", () => {
      this.audio.setMuted(!this.audio.muted);
      this.hud.setMuted(this.audio.muted);
      this.audio.click();
    });
    this.input.on("fullscreen", () => toggleFullscreen());
    // Phones: go fullscreen and lock to landscape on the first touch. Browsers only
    // accept this from the end of a touch (not pointerdown), so listen on touchend
    // and keep trying until it works.
    if (IS_TOUCH) {
      const onTouchEnd = () => {
        void enterLandscape().then(() => {
          if (document.fullscreenElement) window.removeEventListener("touchend", onTouchEnd);
        });
      };
      window.addEventListener("touchend", onTouchEnd);
    }

    this.input.on("camera", () => {
      this.audio.click();
      this.cameras.toggle(this.vehicle.object);
      this.vehicle.model.driver.visible = this.cameras.mode !== "cockpit";
    });
    this.input.on("reset", () => this.respawn());
    this.input.on("pause", () => this.togglePause());
    window.addEventListener("resize", () => {
      resizeRenderer(this.renderer, this.cameras.camera);
      this.resolution.resize();
    });
  }

  start() {
    this.loop.start();
  }

  private update(delta: number) {
    this.time += delta;
    const target = this.vehicle.object;
    this.world.update(target.position, this.cameras.camera, this.time);

    if (this.loading) {
      this.hud.setLoading(this.world.chunks.progress);
      if (this.world.chunks.isReady(target.position.x, target.position.z)) {
        this.loading = false;
        this.hud.setLoading(null);
        this.hud.toast("MOUNTAIN PASS", "Drive the road to the finish");
      }
    }

    // Freeze the jeep if it outruns the terrain streaming (or while loading).
    const groundReady = !this.loading && this.world.chunks.isReady(target.position.x, target.position.z);
    if (!this.paused && groundReady) {
      this.vehicle.drive(this.input.drive, delta);
      this.physics.step(delta);
      if (!this.started && this.vehicle.speedKmh > 3) this.started = true;
      if (this.started && !this.world.checkpoints.finished) this.driveTime += delta;
    }
    this.vehicle.sync();
    // Runs even if the ground under the jeep is still streaming in, so a fall
    // into an unloaded area can never leave the jeep stuck.
    if (!this.paused && !this.loading) this.watchForFalls(delta);
    this.updateAudio(delta);

    this.cameras.update(target, delta);
    if (this.photo) {
      this.cameras.camera.position.copy(this.photo.position);
      this.cameras.camera.lookAt(this.photo.target);
    }
    this.scene.update(this.cameras.camera, target.position);
    this.hud.update(this.vehicle.speedKmh, this.vehicle.gear);
    this.updateProgress();

    // Nothing to see behind the loading screen; leave the CPU to the terrain workers.
    if (!this.loading) {
      this.renderer.render(this.scene.scene, this.cameras.camera);
      if (!this.paused) this.resolution.frame();
    }
  }

  private updateProgress() {
    const checkpoints = this.world.checkpoints;
    const reached = checkpoints.update(this.vehicle.object.position);
    if (reached) {
      if (checkpoints.finished) this.audio.finish();
      else this.audio.checkpoint();
      if (checkpoints.finished) this.hud.toast("FINISH!", `Time ${Math.floor(this.driveTime / 60)}:${String(Math.floor(this.driveTime % 60)).padStart(2, "0")}`);
      else this.hud.toast(reached.label, "Respawn point saved");
    }
    const { done, total } = checkpoints.distance;
    this.hud.setProgress(checkpoints.reached, checkpoints.list.length, done, total, this.driveTime, checkpoints.finished);

    NOSE.set(0, 0, -1).applyQuaternion(this.vehicle.object.quaternion);
    this.minimap.update(this.vehicle.object.position, Math.atan2(-NOSE.x, -NOSE.z), checkpoints.reached + 1);
  }

  /** Respawn on the road at the last checkpoint reached. */
  private placeAtCheckpoint() {
    const spawn = this.world.spawnAt(this.world.checkpoints.current);
    this.vehicle.reset(spawn.position, spawn.heading);
    this.cameras.snap(this.vehicle.object);
  }

  /**
   * Sends the jeep back to the last checkpoint when it can't drive on: fallen
   * into a gorge or off a cliff, in the lake, on its roof, or stuck on a
   * steep face off the road. Free driving on open ground is left alone.
   */
  private watchForFalls(delta: number) {
    if (this.rescueTimer >= 0) {
      this.rescueTimer -= delta;
      if (this.rescueTimer < 0) this.respawn();
      return;
    }
    this.rescueGrace -= delta;
    if (this.rescueGrace > 0 || this.world.checkpoints.finished) return;

    const p = this.vehicle.object.position;
    UP.set(0, 1, 0).applyQuaternion(this.vehicle.object.quaternion);
    const nearRoad = this.world.gen.road.nearest(p.x, p.z, 40, FALL_HIT);
    const offRoad = !nearRoad || FALL_HIT.dist > WORLD_CONFIG.road.halfWidth + 1.5;

    let reason = "";
    if (p.y < WORLD_CONFIG.waterLevel - 0.6) reason = "Into the water!";
    else if (nearRoad && offRoad && p.y < FALL_HIT.height - FALL_DEPTH) reason = "Fell off the road!";
    else if (nearRoad && !offRoad && FALL_HIT.bridge && p.y < FALL_HIT.height - FALL_DEPTH) reason = "Fell off the bridge!";
    else {
      // Upside down, or crawling on a steep slope off the road with no way out.
      const flipped = UP.y < 0.35;
      const hanging = offRoad && UP.y < 0.82 && this.vehicle.speedKmh < 4;
      this.stuckTime = flipped || hanging ? this.stuckTime + delta : Math.max(0, this.stuckTime - delta * 2);
      if (this.stuckTime > STUCK_TIME) reason = flipped ? "Flipped over!" : "Stuck on the mountain!";
    }
    if (!reason) return;

    this.stuckTime = 0;
    this.rescueTimer = RESCUE_FADE;
    this.hud.toast(reason, `Back to ${this.world.checkpoints.current.label.toLowerCase()}`);
    this.hud.setFade(true);
  }

  /** Puts the jeep back at the last checkpoint (button, R key or automatic rescue). */
  private respawn() {
    this.rescueTimer = -1;
    this.rescueGrace = 2.5;
    this.stuckTime = 0;
    this.placeAtCheckpoint();
    this.audio.respawn();
    this.hud.setFade(false);
  }

  private updateAudio(delta: number) {
    const state = this.vehicle.soundState(delta);
    const p = this.vehicle.object.position;
    const near = this.world.gen.road.nearest(p.x, p.z, 10, ROAD_HIT);
    const onRoad = near && ROAD_HIT.dist < WORLD_CONFIG.road.halfWidth + 0.6;
    const onBridge = onRoad && ROAD_HIT.bridge && Math.abs(p.y - ROAD_HIT.height) < 2.5;
    const active = !this.paused && !this.loading;
    this.audio.update({ ...state, speed: active ? state.speed : 0, throttle: active ? state.throttle : 0, impact: active ? state.impact : 0, onRoad, onBridge }, delta);
  }

  private togglePause() {
    this.paused = !this.paused;
    this.input.releaseAll();
    this.hud.setPaused(this.paused);
    this.audio.setPaused(this.paused);
  }
}

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen?.();
  else void enterLandscape();
}

/** Fullscreen plus a landscape lock where the browser allows it (Android); iOS ignores both. */
async function enterLandscape() {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
    await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.("landscape");
  } catch {
    // Not supported (desktop, iOS Safari): the rotate hint covers portrait.
  }
}
