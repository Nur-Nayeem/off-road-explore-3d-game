/**
 * All game sound, synthesised with the Web Audio API (no audio files):
 * a two-oscillator engine that follows rpm and load, tyre/gravel roar,
 * wind, skids, wooden bridge planks, suspension thumps, chimes and birds.
 *
 * Browsers only allow audio after a user gesture, so the context is created
 * on the first tap / key press.
 */
export interface VehicleSound {
  /** Absolute speed in m/s. */
  speed: number;
  /** 0..1 how hard the engine is pushing. */
  throttle: number;
  /** Wheels on the ground, 0..4. */
  grounded: number;
  /** 0..1 how much the tyres are sliding. */
  slip: number;
  /** Sum of sudden suspension compression this frame (metres). */
  impact: number;
  onBridge: boolean;
  onRoad: boolean;
}

const STORAGE_KEY = "offroad.muted";

export class AudioManager {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engine!: { a: OscillatorNode; b: OscillatorNode; sub: OscillatorNode; filter: BiquadFilterNode; gain: GainNode };
  private gravel!: { filter: BiquadFilterNode; gain: GainNode };
  private wind!: { filter: BiquadFilterNode; gain: GainNode };
  private skid!: { filter: BiquadFilterNode; gain: GainNode };
  private planks!: { gain: GainNode };
  /** Pink noise (soft hiss) and brown noise (deep rumble): far gentler than white noise. */
  private pink!: AudioBuffer;
  private brown!: AudioBuffer;
  private rpm = 0.15;
  private plankPhase = 0;
  private birdTimer = 5;
  private gust = 0;
  private impactCooldown = 0;
  private _muted = localStorage.getItem(STORAGE_KEY) === "1";
  private paused = false;

  constructor() {
    const unlock = () => {
      this.ensure();
      if (this.ctx?.state === "suspended" && !this.paused) void this.ctx.resume();
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock);
    window.addEventListener("touchend", unlock, { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (!this.ctx) return;
      if (document.hidden) void this.ctx.suspend();
      else if (!this.paused) void this.ctx.resume();
    });
  }

  get muted(): boolean {
    return this._muted;
  }

  setMuted(muted: boolean) {
    this._muted = muted;
    localStorage.setItem(STORAGE_KEY, muted ? "1" : "0");
    if (this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : 0.7, this.ctx.currentTime, 0.05);
  }

  setPaused(paused: boolean) {
    this.paused = paused;
    if (!this.ctx) return;
    if (paused) void this.ctx.suspend();
    else void this.ctx.resume();
  }

  /** Per-frame update from the game loop. */
  update(v: VehicleSound, delta: number) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    const t = ctx.currentTime;

    // --- Engine: rpm rises with speed (through 4 gears) and with throttle when bogged down.
    const gearSpan = 7.5; // m/s per gear
    const gear = Math.min(3, Math.floor(v.speed / gearSpan));
    const inGear = (v.speed - gear * gearSpan) / gearSpan;
    const airborne = v.grounded === 0;
    const targetRpm = Math.min(1, 0.18 + (gear === 0 ? inGear * 0.62 : 0.32 + inGear * 0.5) * 0.9 + v.throttle * (airborne ? 0.45 : 0.12));
    this.rpm += (targetRpm - this.rpm) * Math.min(1, delta * (targetRpm > this.rpm ? 2.5 : 1.8));
    const base = 32 + this.rpm * 70; // Hz of the firing pulse: a low, relaxed diesel
    const e = this.engine;
    e.a.frequency.setTargetAtTime(base, t, 0.12);
    e.b.frequency.setTargetAtTime(base * 0.5, t, 0.12);
    e.sub.frequency.setTargetAtTime(base * 0.5, t, 0.12);
    // A low cutoff keeps the warm body of the sound (no buzz) but enough
    // harmonics that small phone speakers still carry it.
    e.filter.frequency.setTargetAtTime(220 + this.rpm * 320 + v.throttle * 120, t, 0.12);
    e.gain.gain.setTargetAtTime(0.1 + v.throttle * 0.05 + this.rpm * 0.04, t, 0.15);

    // --- Tyres on gravel / dirt: louder and brighter with speed; quiet in the air or on planks.
    const roll = Math.min(1, v.speed / 22) * (v.grounded / 4);
    const surface = v.onBridge ? 0.25 : v.onRoad ? 1 : 0.75;
    this.gravel.gain.gain.setTargetAtTime(roll * 0.16 * surface, t, 0.15);
    this.gravel.filter.frequency.setTargetAtTime(260 + roll * 700, t, 0.15);

    // --- Wind rises with the square of speed, plus a little mountain breeze.
    const w = Math.min(1, (v.speed / 25) ** 2);
    // A slow swell makes the mountain breeze breathe instead of sounding like a constant hiss.
    this.gust += delta * 0.25;
    const breeze = 0.035 + 0.025 * (0.5 + 0.5 * Math.sin(this.gust) * Math.sin(this.gust * 0.37));
    this.wind.gain.gain.setTargetAtTime(breeze + w * 0.08, t, 0.4);
    this.wind.filter.frequency.setTargetAtTime(220 + w * 380, t, 0.4);

    // --- Skid hiss when tyres slide at speed.
    // Dirt doesn't screech: a sliding tyre just scrubs, so keep it low and soft.
    const skid = v.grounded > 0 ? Math.max(0, v.slip - 0.3) * Math.min(1, v.speed / 8) : 0;
    this.skid.gain.gain.setTargetAtTime(Math.min(0.07, skid * 0.12), t, 0.12);

    // --- Wooden bridge: a hollow knock for each plank pair passed.
    this.planks.gain.gain.setTargetAtTime(v.onBridge && v.grounded > 0 ? 1 : 0, t, 0.05);
    if (v.onBridge && v.grounded > 0 && v.speed > 0.8) {
      this.plankPhase += (v.speed * delta) / 0.92;
      if (this.plankPhase >= 1) {
        this.plankPhase %= 1;
        this.knock(0.03 + Math.min(0.05, v.speed * 0.005));
      }
    }

    // --- Suspension slams on landings and big bumps.
    this.impactCooldown -= delta;
    if (v.impact > 0.1 && this.impactCooldown <= 0) {
      this.thump(Math.min(1, v.impact * 1.8));
      this.impactCooldown = 0.3;
    }

    // --- Ambient birds every so often.
    this.birdTimer -= delta;
    if (this.birdTimer <= 0) {
      this.birdTimer = 7 + Math.random() * 14;
      this.bird();
    }
  }

  /** Bright two-note chime for a checkpoint. */
  checkpoint() {
    this.chime([659, 988], 0.18);
  }

  /** Rising arpeggio for the finish line. */
  finish() {
    this.chime([523, 659, 784, 1047], 0.16, 0.3);
  }

  /** Soft whoosh when respawning. */
  respawn() {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const src = this.noiseSource(this.pink);
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 0.5;
    filter.frequency.setValueAtTime(250, t);
    filter.frequency.exponentialRampToValueAtTime(1100, t + 0.3);
    const gain = this.envelope(t, 0.12, 0.4, 0.09);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t);
    src.stop(t + 0.5);
  }

  /** Short UI click. */
  click() {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, t);
    osc.frequency.exponentialRampToValueAtTime(600, t + 0.05);
    osc.connect(this.envelope(t, 0.004, 0.06, 0.04)).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.08);
  }

  // ------------------------------------------------------------------ setup

  private ensure() {
    if (this.ctx) return;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;

    // Gentle compression glues the layers and stops clipping on phone speakers.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 20;
    comp.ratio.value = 3;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this._muted ? 0 : 0.7;
    this.master.connect(comp);

    // Four seconds each of pink and brown noise, reused by every noisy sound.
    const len = ctx.sampleRate * 4;
    this.pink = ctx.createBuffer(1, len, ctx.sampleRate);
    this.brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const pink = this.pink.getChannelData(0), brown = this.brown.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      // Paul Kellet's economy pink-noise filter.
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      pink[i] = (b0 + b1 + b2 + white * 0.1848) * 0.2;
      last = (last + 0.02 * white) / 1.02;
      brown[i] = last * 3.5;
    }

    // Engine: detuned saw + square through a resonant low-pass, with a sine sub.
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 0.7;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const a = ctx.createOscillator();
    a.type = "sawtooth";
    const b = ctx.createOscillator();
    b.type = "triangle";
    const sub = ctx.createOscillator();
    sub.type = "sine";
    const bGain = ctx.createGain();
    bGain.gain.value = 0.5;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.6;
    a.connect(filter);
    b.connect(bGain).connect(filter);
    sub.connect(subGain).connect(gain);
    filter.connect(gain).connect(this.master);
    // A slow wobble gives the idle a lumpy, diesel feel.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 7;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 1.2;
    lfo.connect(lfoGain);
    lfoGain.connect(a.frequency);
    lfoGain.connect(b.frequency);
    for (const o of [a, b, sub, lfo]) o.start();
    this.engine = { a, b, sub, filter, gain };

    this.gravel = this.noiseLoop(this.pink, "lowpass", 500, 0.5);
    this.wind = this.noiseLoop(this.brown, "lowpass", 300, 0.3);
    this.skid = this.noiseLoop(this.pink, "bandpass", 900, 0.8);
    const planks = ctx.createGain();
    planks.gain.value = 0;
    planks.connect(this.master);
    this.planks = { gain: planks };
  }

  private noiseSource(buffer: AudioBuffer): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = Math.random();
    return src;
  }

  private noiseLoop(buffer: AudioBuffer, type: BiquadFilterType, frequency: number, q: number) {
    const ctx = this.ctx!;
    const src = this.noiseSource(buffer);
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(this.master);
    src.start(0, Math.random() * 3);
    return { filter, gain };
  }

  private envelope(t: number, attack: number, decay: number, peak: number): GainNode {
    const gain = this.ctx!.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    return gain;
  }

  // ----------------------------------------------------------- one-shots

  private knock(volume: number) {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(150 + Math.random() * 40, t);
    osc.frequency.exponentialRampToValueAtTime(85, t + 0.1);
    osc.connect(this.envelope(t, 0.006, 0.1, volume)).connect(this.planks.gain);
    osc.start(t);
    osc.stop(t + 0.14);
  }

  private thump(strength: number) {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(75, t);
    osc.frequency.exponentialRampToValueAtTime(40, t + 0.2);
    osc.connect(this.envelope(t, 0.012, 0.22, 0.1 + strength * 0.18)).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.3);
    // A muffled rattle of the body, not a crash.
    const src = this.noiseSource(this.brown);
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 400;
    src.connect(filter).connect(this.envelope(t, 0.01, 0.15, 0.05 + strength * 0.07)).connect(this.master);
    src.start(t);
    src.stop(t + 0.2);
  }

  private chime(notes: number[], spacing: number, tail = 0.5) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t0 = ctx.currentTime;
    notes.forEach((freq, i) => {
      const t = t0 + i * spacing;
      const last = i === notes.length - 1;
      for (const [mult, vol] of [[1, 0.07], [2, 0.012]] as const) {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = freq * mult;
        osc.connect(this.envelope(t, 0.02, last ? 0.6 + tail : 0.5, vol)).connect(this.master);
        osc.start(t);
        osc.stop(t + 1.4 + tail);
      }
    });
  }

  private bird() {
    const ctx = this.ctx!;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    pan.connect(this.master);
    const chirps = 2 + Math.floor(Math.random() * 4);
    const pitch = 2200 + Math.random() * 1200;
    let t = ctx.currentTime;
    for (let i = 0; i < chirps; i++) {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(pitch, t);
      osc.frequency.exponentialRampToValueAtTime(pitch * (1.12 + Math.random() * 0.15), t + 0.05);
      osc.frequency.exponentialRampToValueAtTime(pitch * 0.85, t + 0.1);
      osc.connect(this.envelope(t, 0.015, 0.08, 0.008)).connect(pan);
      osc.start(t);
      osc.stop(t + 0.14);
      t += 0.12 + Math.random() * 0.08;
    }
  }
}
