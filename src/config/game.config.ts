export const GAME_CONFIG = {
  physics: {
    gravity: -9.82,
    fixedStep: 1 / 60,
    maxSubSteps: 3,
  },
  /** Longest frame we simulate; protects physics after tab switches or hitches. */
  maxFrameDelta: 1 / 30,
  render: {
    /** Half-size of the shadow box around the player, in metres. Smaller = sharper. */
    shadowArea: 55,
    exposure: 1.0,
  },
  sky: {
    /** Degrees above the horizon. */
    sunElevation: 38,
    /** Degrees around the vertical axis. */
    sunAzimuth: 145,
    turbidity: 6,
    rayleigh: 1.6,
    mieCoefficient: 0.004,
    mieDirectionalG: 0.82,
    /** Aerial perspective: distant ridges fade into this haze. */
    fogColor: 0xa9bfd3,
  },
  camera: {
    fov: 60,
    near: 0.2,
    far: 3200,
  },
} as const;
