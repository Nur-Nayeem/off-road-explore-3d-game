import type { InputManager, TriggerAction } from "../controls/InputManager";
import type { Gear } from "../vehicle/Vehicle";

const TEMPLATE = `
  <div class="brand"><span class="brand-mark">4×4</span><span>OFF-ROAD<br><b>EXPLORER</b></span></div>
  <div class="mission">
    <span class="eyebrow">MOUNTAIN VALLEY</span>
    <strong>Free Drive</strong>
    <small>Explore the trail and test your jeep</small>
  </div>
  <div class="speed-card">
    <span class="eyebrow">SPEED</span>
    <strong data-ref="speed">000</strong><span>KM/H</span>
    <i class="gear" data-ref="gear">N</i>
  </div>
  <div class="tips">WASD <span>DRIVE</span> &nbsp; SPACE <span>HANDBRAKE</span></div>
  <div class="actions">
    <button data-action="camera">CAMERA <kbd>C</kbd></button>
    <button data-action="reset">RESET <kbd>R</kbd></button>
    <button data-action="pause"><span data-ref="pauseLabel">PAUSE</span> <kbd>ESC</kbd></button>
  </div>
  <div class="paused hidden" data-ref="paused">PAUSED</div>
`;

export class HUD {
  readonly root: HTMLElement;
  private readonly speed: HTMLElement;
  private readonly gear: HTMLElement;
  private readonly paused: HTMLElement;
  private readonly pauseLabel: HTMLElement;
  private lastSpeed = -1;
  private lastGear = "";

  constructor(container: HTMLElement, input: InputManager) {
    this.root = document.createElement("div");
    this.root.className = "hud";
    this.root.innerHTML = TEMPLATE;
    container.appendChild(this.root);

    const ref = (name: string) => this.root.querySelector<HTMLElement>(`[data-ref="${name}"]`)!;
    this.speed = ref("speed");
    this.gear = ref("gear");
    this.paused = ref("paused");
    this.pauseLabel = ref("pauseLabel");

    this.root.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((button) => {
      button.addEventListener("click", () => {
        input.trigger(button.dataset.action as TriggerAction);
        button.blur(); // keep Space/Enter from re-clicking the button while driving
      });
    });
  }

  update(speedKmh: number, gear: Gear) {
    const speed = Math.round(speedKmh);
    if (speed !== this.lastSpeed) {
      this.speed.textContent = String(speed).padStart(3, "0");
      this.lastSpeed = speed;
    }
    if (gear !== this.lastGear) {
      this.gear.textContent = gear;
      this.lastGear = gear;
    }
  }

  setPaused(paused: boolean) {
    this.paused.classList.toggle("hidden", !paused);
    this.pauseLabel.textContent = paused ? "RESUME" : "PAUSE";
  }
}
