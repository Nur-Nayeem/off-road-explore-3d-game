export type DriveAction = "throttle" | "reverse" | "left" | "right" | "handbrake";
export type TriggerAction = "camera" | "reset" | "pause" | "sound" | "fullscreen";

export interface DriveInput {
  throttle: boolean;
  reverse: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
}

/**
 * Device-independent input. Keyboard and touch report actions here,
 * and gameplay code only ever reads actions, never raw keys.
 */
export class InputManager {
  /** source id (e.g. "key:w", "touch:throttle") -> action it holds down */
  private readonly held = new Map<string, DriveAction>();
  private readonly listeners = new Map<TriggerAction, Set<() => void>>();

  press(source: string, action: DriveAction) {
    this.held.set(source, action);
  }

  release(source: string) {
    this.held.delete(source);
  }

  releaseAll() {
    this.held.clear();
  }

  isHeld(action: DriveAction): boolean {
    for (const held of this.held.values()) if (held === action) return true;
    return false;
  }

  get drive(): DriveInput {
    return {
      throttle: this.isHeld("throttle"),
      reverse: this.isHeld("reverse"),
      left: this.isHeld("left"),
      right: this.isHeld("right"),
      handbrake: this.isHeld("handbrake"),
    };
  }

  trigger(action: TriggerAction) {
    this.listeners.get(action)?.forEach((listener) => listener());
  }

  on(action: TriggerAction, listener: () => void): () => void {
    let set = this.listeners.get(action);
    if (!set) this.listeners.set(action, (set = new Set()));
    set.add(listener);
    return () => set.delete(listener);
  }
}
