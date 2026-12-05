export const GAME_CONFIG = {
  physics: {
    gravity: -9.82,
    fixedStep: 1 / 60,
    maxSubSteps: 3,
  },
  /** Longest frame we simulate; protects physics after tab switches or hitches. */
  maxFrameDelta: 1 / 30,
  render: {
    maxPixelRatio: 2,
    shadowMapSize: 2048,
    /** Half-size of the shadow box around the player, in metres. Smaller = sharper. */
    shadowArea: 40,
    exposure: 0.95,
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
    fogColor: 0xb9cde0,
    fogNear: 140,
    fogFar: 480,
  },
  camera: {
    fov: 60,
    near: 0.1,
    far: 500,
  },
} as const;
