import type { DriveAction, InputManager } from "../controls/InputManager";

/**
 * Landscape touch controls: a steering pad under the left thumb (slide
 * across it without lifting) and pedals under the right thumb. Every finger
 * is tracked on its own, so steering, gas and handbrake work together.
 * Shown only on touch screens via CSS.
 */
export class MobileControls {
  readonly root: HTMLElement;
  private readonly input: InputManager;

  constructor(container: HTMLElement, input: InputManager) {
    this.input = input;
    this.root = document.createElement("div");
    this.root.className = "touch-controls";
    this.root.innerHTML = `
      <div class="steer-pad" aria-label="Steering">
        <span class="steer-half" data-side="left">◀</span>
        <span class="steer-half" data-side="right">▶</span>
      </div>
      <div class="pedals">
        <button type="button" class="pedal handbrake" data-action="handbrake" aria-label="Handbrake">HAND<br>BRAKE</button>
        <button type="button" class="pedal brake" data-action="reverse" aria-label="Brake / reverse"><i>▼</i>BRAKE</button>
        <button type="button" class="pedal gas" data-action="throttle" aria-label="Accelerate"><i>▲</i>GAS</button>
      </div>
    `;
    this.setupSteering(this.root.querySelector<HTMLElement>(".steer-pad")!);
    this.root.querySelectorAll<HTMLElement>("[data-action]").forEach((el) => this.setupPedal(el, el.dataset.action as DriveAction));
    this.root.addEventListener("contextmenu", (event) => event.preventDefault());
    container.appendChild(this.root);
  }

  private setupPedal(el: HTMLElement, action: DriveAction) {
    const fingers = new Set<number>();
    const down = (event: PointerEvent) => {
      event.preventDefault();
      el.setPointerCapture(event.pointerId);
      fingers.add(event.pointerId);
      this.input.press(`touch:${action}:${event.pointerId}`, action);
      el.classList.add("active");
      navigator.vibrate?.(8);
    };
    const up = (event: PointerEvent) => {
      if (!fingers.delete(event.pointerId)) return;
      this.input.release(`touch:${action}:${event.pointerId}`);
      if (fingers.size === 0) el.classList.remove("active");
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("lostpointercapture", up);
  }

  private setupSteering(pad: HTMLElement) {
    const halves = {
      left: pad.querySelector<HTMLElement>('[data-side="left"]')!,
      right: pad.querySelector<HTMLElement>('[data-side="right"]')!,
    };
    const fingers = new Map<number, "left" | "right" | null>();
    const refresh = () => {
      const sides = new Set(fingers.values());
      halves.left.classList.toggle("active", sides.has("left"));
      halves.right.classList.toggle("active", sides.has("right"));
    };
    const apply = (event: PointerEvent) => {
      const rect = pad.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width;
      // A small dead zone in the middle lets the thumb rest without steering.
      const side = x < 0.45 ? "left" : x > 0.55 ? "right" : null;
      if (fingers.get(event.pointerId) === side) return;
      const source = `touch:steer:${event.pointerId}`;
      if (side) this.input.press(source, side);
      else this.input.release(source);
      fingers.set(event.pointerId, side);
      refresh();
    };
    pad.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      pad.setPointerCapture(event.pointerId);
      fingers.set(event.pointerId, null);
      apply(event);
    });
    pad.addEventListener("pointermove", (event) => {
      if (fingers.has(event.pointerId)) apply(event);
    });
    const up = (event: PointerEvent) => {
      if (!fingers.delete(event.pointerId)) return;
      this.input.release(`touch:steer:${event.pointerId}`);
      refresh();
    };
    pad.addEventListener("pointerup", up);
    pad.addEventListener("pointercancel", up);
    pad.addEventListener("lostpointercapture", up);
  }
}
