/**
 * Graphics preset picked once at start-up. Phones and tablets get a shorter
 * view distance, lower resolution and smaller shadows so the mountains stay
 * smooth; `?quality=low|high` in the URL overrides the guess.
 */
const params = new URLSearchParams(location.search);

/** True on touch-first devices (phones, tablets). */
export const IS_TOUCH = matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 1 && !matchMedia("(pointer: fine)").matches;

const requested = params.get("quality");
const low = requested === "low" || (requested !== "high" && IS_TOUCH);

export const QUALITY = low
  ? {
      name: "low",
      viewRadius: 6,
      maxPixelRatio: 1.25,
      antialias: false,
      shadowMapSize: 2048,
      /** Thicker haze so the closer edge of the world fades out. */
      fogDensity: 0.0015,
      grass: false,
    }
  : {
      name: "high",
      viewRadius: 10,
      maxPixelRatio: 2,
      antialias: true,
      shadowMapSize: 4096,
      fogDensity: 0.00085,
      grass: true,
    };
