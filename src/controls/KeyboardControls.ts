import type { DriveAction, InputManager, TriggerAction } from "./InputManager";

const DRIVE_KEYS: Record<string, DriveAction> = {
  w: "throttle",
  arrowup: "throttle",
  s: "reverse",
  arrowdown: "reverse",
  a: "left",
  arrowleft: "left",
  d: "right",
  arrowright: "right",
  " ": "handbrake",
};

const TRIGGER_KEYS: Record<string, TriggerAction> = {
  c: "camera",
  r: "reset",
  escape: "pause",
  m: "sound",
  f: "fullscreen",
};

export class KeyboardControls {
  private readonly input: InputManager;

  constructor(input: InputManager) {
    this.input = input;
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
  }

  dispose() {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
  }

  private onKeyDown = (event: KeyboardEvent) => {
    const key = event.key.toLowerCase();
    const drive = DRIVE_KEYS[key];
    if (drive) {
      event.preventDefault();
      this.input.press(`key:${key}`, drive);
      return;
    }
    const trigger = TRIGGER_KEYS[key];
    if (trigger && !event.repeat) this.input.trigger(trigger);
  };

  private onKeyUp = (event: KeyboardEvent) => {
    this.input.release(`key:${event.key.toLowerCase()}`);
  };

  private onBlur = () => this.input.releaseAll();
}
