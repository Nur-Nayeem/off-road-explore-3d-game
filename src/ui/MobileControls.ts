import type { DriveAction, InputManager } from "../controls/InputManager";

const BUTTONS: { action: DriveAction; label: string; icon: string; area: string }[] = [
  { action: "left", label: "Steer left", icon: "◀", area: "left" },
  { action: "right", label: "Steer right", icon: "▶", area: "right" },
  { action: "handbrake", label: "Handbrake", icon: "⏸", area: "handbrake" },
  { action: "reverse", label: "Brake / reverse", icon: "▼", area: "reverse" },
  { action: "throttle", label: "Accelerate", icon: "▲", area: "throttle" },
];

/** On-screen driving buttons, shown on small/touch screens via CSS. */
export class MobileControls {
  readonly root: HTMLElement;

  constructor(container: HTMLElement, input: InputManager) {
    this.root = document.createElement("div");
    this.root.className = "touch-controls";

    for (const { action, label, icon, area } of BUTTONS) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = icon;
      button.setAttribute("aria-label", label);
      button.style.gridArea = area;

      const source = `touch:${action}`;
      const down = (event: PointerEvent) => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        input.press(source, action);
      };
      const up = (event: PointerEvent) => {
        event.preventDefault();
        input.release(source);
      };
      button.addEventListener("pointerdown", down);
      button.addEventListener("pointerup", up);
      button.addEventListener("pointercancel", up);
      button.addEventListener("lostpointercapture", up);
      button.addEventListener("contextmenu", (event) => event.preventDefault());
      this.root.appendChild(button);
    }
    container.appendChild(this.root);
  }
}
