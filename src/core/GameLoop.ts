import { GAME_CONFIG } from "../config/game.config";

export type UpdateFn = (delta: number) => void;

export class GameLoop {
  private readonly update: UpdateFn;
  private last = 0;
  private frame = 0;

  constructor(update: UpdateFn) {
    this.update = update;
  }

  start() {
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  stop() {
    cancelAnimationFrame(this.frame);
  }

  private tick = (now: number) => {
    this.frame = requestAnimationFrame(this.tick);
    // rAF timestamps can be slightly older than the start() call, so clamp below too.
    const delta = Math.max(0, Math.min((now - this.last) / 1000, GAME_CONFIG.maxFrameDelta));
    this.last = now;
    this.update(delta);
  };
}
