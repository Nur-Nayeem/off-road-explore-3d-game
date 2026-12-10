import type * as THREE from "three";
import type { Checkpoint } from "../world/Checkpoints";
import type { Road } from "../world/gen/Road";

const SIZE = 190;
/** Metres from the centre to the edge of the map. */
const RANGE = 420;

/** Heading-up minimap of the road, bridges and checkpoints around the jeep. */
export class Minimap {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private frame = 0;
  private readonly road: Road;
  private readonly checkpoints: Checkpoint[];

  constructor(container: HTMLElement, road: Road, checkpoints: Checkpoint[]) {
    this.road = road;
    this.checkpoints = checkpoints;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "minimap";
    const ratio = Math.min(2, devicePixelRatio);
    this.canvas.width = this.canvas.height = SIZE * ratio;
    this.ctx = this.canvas.getContext("2d")!;
    this.ctx.scale(ratio, ratio);
    container.appendChild(this.canvas);
  }

  update(position: THREE.Vector3, heading: number, nextCheckpoint: number) {
    if (this.frame++ % 2) return;
    const { ctx, road } = this;
    const scale = SIZE / 2 / RANGE;
    const cos = Math.cos(heading), sin = Math.sin(heading);
    const toScreen = (x: number, z: number): [number, number] => {
      const dx = x - position.x, dz = z - position.z;
      return [SIZE / 2 + (dx * cos - dz * sin) * scale, SIZE / 2 + (dx * sin + dz * cos) * scale];
    };

    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.save();
    ctx.beginPath();
    ctx.arc(SIZE / 2, SIZE / 2, SIZE / 2 - 1, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(23, 34, 29, 0.68)";
    ctx.fill();
    ctx.clip();

    // Road, drawn in runs so bridges can be coloured differently.
    const r2 = (RANGE * 1.5) ** 2;
    ctx.lineCap = ctx.lineJoin = "round";
    for (const bridgePass of [false, true]) {
      ctx.beginPath();
      let pen = false;
      for (let i = 0; i < road.count; i += bridgePass ? 1 : 2) {
        const dx = road.xs[i] - position.x, dz = road.zs[i] - position.z;
        const visible = dx * dx + dz * dz < r2 && (!bridgePass || road.bridge[i] === 1);
        if (!visible) {
          pen = false;
          continue;
        }
        const [sx, sy] = toScreen(road.xs[i], road.zs[i]);
        if (pen) ctx.lineTo(sx, sy);
        else ctx.moveTo(sx, sy);
        pen = true;
      }
      ctx.strokeStyle = bridgePass ? "#e8b04a" : "#d9c6a4";
      ctx.lineWidth = bridgePass ? 5 : 4;
      ctx.stroke();
    }

    this.checkpoints.forEach((cp, n) => {
      const [sx, sy] = toScreen(cp.position.x, cp.position.z);
      ctx.beginPath();
      ctx.arc(sx, sy, n === nextCheckpoint ? 6 : 4, 0, Math.PI * 2);
      ctx.fillStyle = n < nextCheckpoint ? "#7a8a80" : "#ed4a32";
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });
    ctx.restore();

    // Player arrow (always pointing up).
    ctx.beginPath();
    ctx.moveTo(SIZE / 2, SIZE / 2 - 9);
    ctx.lineTo(SIZE / 2 + 6.5, SIZE / 2 + 7);
    ctx.lineTo(SIZE / 2, SIZE / 2 + 3.5);
    ctx.lineTo(SIZE / 2 - 6.5, SIZE / 2 + 7);
    ctx.closePath();
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(SIZE / 2, SIZE / 2, SIZE / 2 - 1, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.45)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}
