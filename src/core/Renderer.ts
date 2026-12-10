import * as THREE from "three";
import { GAME_CONFIG } from "../config/game.config";
import { QUALITY } from "../config/quality";

export function createRenderer(container: HTMLElement): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ antialias: QUALITY.antialias, powerPreference: "high-performance" });
  renderer.setSize(innerWidth, innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio, QUALITY.maxPixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Neutral tone mapping keeps paint colours saturated while still handling the bright sky.
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = GAME_CONFIG.render.exposure;
  container.appendChild(renderer.domElement);
  return renderer;
}

export function resizeRenderer(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio, QUALITY.maxPixelRatio));
}

/**
 * Dynamic resolution: watches real frame times and lowers the pixel ratio
 * when the GPU can't keep up (mostly phones, where pixels are the cost),
 * then raises it again once there is headroom. Changes are small and at most
 * every couple of seconds so they are hard to notice.
 */
export class ResolutionScaler {
  private ratio: number;
  private readonly max: number;
  private readonly min: number;
  private frames = 0;
  private time = 0;
  private fastWindows = 0;
  private last = performance.now();

  private readonly renderer: THREE.WebGLRenderer;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.max = Math.min(devicePixelRatio, QUALITY.maxPixelRatio);
    this.min = Math.min(this.max, QUALITY.minPixelRatio);
    this.ratio = this.max;
  }

  get pixelRatio(): number {
    return this.ratio;
  }

  /** Call once per rendered frame. */
  frame() {
    const now = performance.now();
    const ms = now - this.last;
    this.last = now;
    // Ignore hitches from tab switches, alerts and the like.
    if (ms > 250) return;
    this.frames++;
    this.time += ms;
    if (this.time < 1500) return;

    const avg = this.time / this.frames;
    this.frames = 0;
    this.time = 0;
    if (avg > 21 && this.ratio > this.min) {
      // Below ~48 fps: step down in proportion to how slow we are.
      this.set(this.ratio * Math.max(0.75, Math.sqrt(17 / avg)));
      this.fastWindows = 0;
    } else if (avg < 17.6 && this.ratio < this.max) {
      // Holding 60 fps: creep back up after a few calm windows.
      if (++this.fastWindows >= 3) {
        this.set(this.ratio * 1.1);
        this.fastWindows = 0;
      }
    } else {
      this.fastWindows = 0;
    }
  }

  /** Call after the window size changes. */
  resize() {
    this.renderer.setPixelRatio(this.ratio);
  }

  private set(ratio: number) {
    const next = Math.round(THREE.MathUtils.clamp(ratio, this.min, this.max) * 20) / 20;
    if (next === this.ratio) return;
    this.ratio = next;
    this.renderer.setPixelRatio(next);
  }
}
