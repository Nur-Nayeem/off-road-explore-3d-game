import type { InputManager, TriggerAction } from "../controls/InputManager";
import type { Gear } from "../vehicle/Vehicle";

const svg = (body: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICONS = {
  soundOn: svg('<path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>'),
  soundOff: svg('<path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M17 9l5 6M22 9l-5 6"/>'),
  camera: svg('<rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 11l5-3v8l-5-3"/>'),
  reset: svg('<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/>'),
  fullscreen: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  pause: svg('<path d="M8 5v14M16 5v14"/>'),
  play: svg('<path d="M7 5l12 7-12 7z" fill="currentColor"/>'),
};

const TEMPLATE = `
  <div class="brand"><span class="brand-mark">4×4</span><span>OFF-ROAD<br><b>EXPLORER</b></span></div>
  <div class="mission">
    <span class="eyebrow">MOUNTAIN PASS</span>
    <strong data-ref="cpLabel">Reach the summit</strong>
    <small data-ref="cpInfo">Follow the dirt road over the peaks</small>
    <div class="progress"><i data-ref="bar"></i></div>
  </div>
  <div class="speed-card">
    <span class="eyebrow">SPEED</span>
    <strong data-ref="speed">000</strong><span>KM/H</span>
    <i class="gear" data-ref="gear">N</i>
  </div>
  <div class="tips">WASD <span>DRIVE</span> &nbsp; SPACE <span>HANDBRAKE</span> &nbsp; R <span>RESPAWN</span> &nbsp; M <span>SOUND</span></div>
  <div class="actions">
    <button data-action="sound" aria-label="Sound on/off"><i class="ico" data-ref="soundIcon"></i><span class="lbl">SOUND</span><kbd>M</kbd></button>
    <button data-action="camera" aria-label="Change camera"><i class="ico">${ICONS.camera}</i><span class="lbl">CAMERA</span><kbd>C</kbd></button>
    <button data-action="reset" aria-label="Respawn at checkpoint"><i class="ico">${ICONS.reset}</i><span class="lbl">RESPAWN</span><kbd>R</kbd></button>
    <button data-action="fullscreen" aria-label="Fullscreen"><i class="ico">${ICONS.fullscreen}</i><span class="lbl">FULLSCREEN</span><kbd>F</kbd></button>
    <button data-action="pause" aria-label="Pause"><i class="ico" data-ref="pauseIcon">${ICONS.pause}</i><span class="lbl" data-ref="pauseLabel">PAUSE</span><kbd>ESC</kbd></button>
  </div>
  <div class="rotate-hint">
    <div class="rotate-phone"></div>
    <strong>Rotate your phone</strong>
    <small>Mountain Pass is played in landscape</small>
  </div>
  <div class="fade" data-ref="fade"></div>
  <div class="toast hidden" data-ref="toast"></div>
  <div class="paused hidden" data-ref="paused">PAUSED<small>Tap or press Esc to resume</small></div>
  <div class="loading" data-ref="loading">
    <div class="loading-card">
      <span class="eyebrow">MOUNTAIN PASS</span>
      <strong>Building the mountains</strong>
      <div class="progress"><i data-ref="loadBar"></i></div>
    </div>
  </div>
`;

const formatTime = (seconds: number) => {
  const m = Math.floor(seconds / 60), s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
};

export class HUD {
  readonly root: HTMLElement;
  private readonly refs: Record<string, HTMLElement> = {};
  private lastSpeed = -1;
  private lastGear = "";
  private lastInfo = "";
  private toastTimer = 0;

  constructor(container: HTMLElement, input: InputManager) {
    this.root = document.createElement("div");
    this.root.className = "hud";
    this.root.innerHTML = TEMPLATE;
    container.appendChild(this.root);

    this.root.querySelectorAll<HTMLElement>("[data-ref]").forEach((el) => (this.refs[el.dataset.ref!] = el));
    this.root.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((button) => {
      button.addEventListener("click", () => {
        input.trigger(button.dataset.action as TriggerAction);
        button.blur(); // keep Space/Enter from re-clicking the button while driving
      });
    });
    this.refs.paused.addEventListener("click", () => input.trigger("pause"));
  }

  update(speedKmh: number, gear: Gear) {
    const speed = Math.round(speedKmh);
    if (speed !== this.lastSpeed) {
      this.refs.speed.textContent = String(speed).padStart(3, "0");
      this.lastSpeed = speed;
    }
    if (gear !== this.lastGear) {
      this.refs.gear.textContent = gear;
      this.lastGear = gear;
    }
  }

  setProgress(reached: number, total: number, doneMetres: number, totalMetres: number, seconds: number, finished: boolean) {
    const label = finished ? "Finished!" : reached === 0 ? "Reach the summit" : `Checkpoint ${reached} / ${total - 1}`;
    const info = `${(doneMetres / 1000).toFixed(1)} / ${(totalMetres / 1000).toFixed(1)} km  ·  ${formatTime(seconds)}`;
    if (info === this.lastInfo) return;
    this.lastInfo = info;
    this.refs.cpLabel.textContent = label;
    this.refs.cpInfo.textContent = info;
    this.refs.bar.style.width = `${Math.min(100, (doneMetres / totalMetres) * 100).toFixed(1)}%`;
  }

  toast(text: string, sub = "") {
    const toast = this.refs.toast;
    toast.innerHTML = `<strong>${text}</strong>${sub ? `<small>${sub}</small>` : ""}`;
    toast.classList.remove("hidden");
    toast.classList.remove("pop");
    void toast.offsetWidth; // restart the animation
    toast.classList.add("pop");
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => toast.classList.add("hidden"), 2600);
  }

  /** Pass null when loading is done. */
  setLoading(progress: number | null) {
    if (progress === null) {
      this.refs.loading.classList.add("done");
      return;
    }
    this.refs.loadBar.style.width = `${Math.round(progress * 100)}%`;
  }

  setPaused(paused: boolean) {
    this.refs.paused.classList.toggle("hidden", !paused);
    this.refs.pauseLabel.textContent = paused ? "RESUME" : "PAUSE";
    this.refs.pauseIcon.innerHTML = paused ? ICONS.play : ICONS.pause;
  }

  /** Dark curtain used while the jeep is carried back to a checkpoint. */
  setFade(on: boolean) {
    this.refs.fade.classList.toggle("on", on);
  }

  setMuted(muted: boolean) {
    this.refs.soundIcon.innerHTML = muted ? ICONS.soundOff : ICONS.soundOn;
    this.refs.soundIcon.parentElement!.classList.toggle("off", muted);
  }
}
