import * as THREE from "three";
import { WORLD_CONFIG } from "../config/world.config";
import type { WorldGen } from "./gen/WorldGen";

export interface Checkpoint {
  /** Road sample index. */
  index: number;
  label: string;
  position: THREE.Vector3;
  /** Yaw that faces along the road. */
  heading: number;
}

function bannerTexture(label: string, finish: boolean): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext("2d")!;
  if (finish) {
    const cell = 16;
    for (let y = 0; y < 96; y += cell) {
      for (let x = 0; x < 512; x += cell) {
        ctx.fillStyle = ((x + y) / cell) % 2 === 0 ? "#111" : "#f4f4f4";
        ctx.fillRect(x, y, cell, cell);
      }
    }
    ctx.fillStyle = "#f4f4f4";
    ctx.fillRect(120, 14, 272, 68);
  } else {
    ctx.fillStyle = "#e9452f";
    ctx.fillRect(0, 0, 512, 96);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 512, 6);
    ctx.fillRect(0, 90, 512, 6);
  }
  ctx.fillStyle = finish ? "#111" : "#ffffff";
  ctx.font = "800 58px 'Barlow Condensed', Impact, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, 256, 50);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * Checkpoint gates along the road (start, numbered checkpoints, finish) and
 * the logic that tracks how far along the road the player has driven.
 */
export class Checkpoints {
  readonly group = new THREE.Group();
  readonly list: Checkpoint[] = [];
  /** Index into `list` of the last checkpoint reached. */
  reached = 0;
  /** Furthest road sample reached. */
  progressIndex = 0;
  private trackIndex = 0;
  private readonly gen: WorldGen;
  private frame = 0;

  constructor(gen: WorldGen) {
    this.gen = gen;
    const road = gen.road;
    const every = WORLD_CONFIG.checkpointEvery;
    const indices = [3];
    for (let i = every; i < road.count - every / 2; i += every) {
      let k = i;
      while (k < road.count - 2 && (road.bridge[k] || road.bridge[k + 1])) k++;
      indices.push(k);
    }
    indices.push(road.count - 4);

    const post = new THREE.CylinderGeometry(0.16, 0.2, 5, 8);
    const wood = new THREE.MeshStandardMaterial({ color: 0x6a4a30, roughness: 0.9 });
    indices.forEach((index, n) => {
      const finish = n === indices.length - 1;
      const label = n === 0 ? "START" : finish ? "FINISH" : `CHECKPOINT ${n}`;
      const dir = road.direction(index);
      const heading = Math.atan2(-dir.x, -dir.z);
      const position = new THREE.Vector3(road.xs[index], gen.heightAt(road.xs[index], road.zs[index]), road.zs[index]);
      this.list.push({ index, label, position, heading });
      this.group.add(this.createGate(position, heading, label, finish, post, wood));
    });
  }

  private createGate(position: THREE.Vector3, heading: number, label: string, finish: boolean, post: THREE.BufferGeometry, wood: THREE.Material): THREE.Group {
    const gate = new THREE.Group();
    const span = WORLD_CONFIG.road.halfWidth + 1.3;
    const gen = this.gen;
    const cos = Math.cos(heading), sin = Math.sin(heading);
    for (const side of [-1, 1]) {
      const lx = side * span;
      const wx = position.x + lx * cos, wz = position.z - lx * sin;
      const ground = gen.heightAt(wx, wz) - position.y;
      const mesh = new THREE.Mesh(post, wood);
      mesh.position.set(lx, ground + 2.3, 0);
      mesh.castShadow = true;
      gate.add(mesh);
    }
    const banner = new THREE.Mesh(
      new THREE.PlaneGeometry(span * 2 + 0.2, 1.2),
      new THREE.MeshStandardMaterial({ map: bannerTexture(label, finish), side: THREE.DoubleSide, roughness: 0.8 }),
    );
    banner.position.set(0, 4.25, 0);
    banner.castShadow = true;
    gate.add(banner);
    gate.position.copy(position);
    gate.rotation.y = heading;
    return gate;
  }

  /**
   * Tracks the closest road sample near the player. Returns the newly reached
   * checkpoint, if any.
   */
  update(position: THREE.Vector3): Checkpoint | null {
    const road = this.gen.road;
    // Local search around the last known index; a full scan now and then in case of a long jump.
    const full = this.frame++ % 60 === 0;
    const from = full ? 0 : Math.max(0, this.trackIndex - 40);
    const to = full ? road.count - 1 : Math.min(road.count - 1, this.trackIndex + 40);
    let best = Infinity, bestIndex = this.trackIndex;
    for (let i = from; i <= to; i++) {
      const dx = road.xs[i] - position.x, dz = road.zs[i] - position.z;
      const d = dx * dx + dz * dz;
      if (d < best) {
        best = d;
        bestIndex = i;
      }
    }
    if (best > 40 * 40) return null; // off the road: no progress
    this.trackIndex = bestIndex;
    // Progress can only move forward one stretch at a time (no skipping by shortcuts).
    if (bestIndex > this.progressIndex && bestIndex - this.progressIndex < 30) this.progressIndex = bestIndex;
    const next = this.list[this.reached + 1];
    if (next && this.progressIndex >= next.index) {
      this.reached++;
      return next;
    }
    return null;
  }

  get current(): Checkpoint {
    return this.list[this.reached];
  }

  get finished(): boolean {
    return this.reached === this.list.length - 1;
  }

  /** Distance driven along the road and total length, in metres. */
  get distance(): { done: number; total: number } {
    const road = this.gen.road;
    return { done: road.distance[this.progressIndex], total: road.length };
  }
}
