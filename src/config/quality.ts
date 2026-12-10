/**
 * Graphics preset picked once at start-up. Phones and tablets get a shorter
 * view distance, coarser near terrain, simpler shaders and smaller shadows so
 * the mountains stay smooth; `?quality=low|high` in the URL overrides the guess.
 * On top of this, the renderer scales its resolution to hold the frame rate.
 */
const params = new URLSearchParams(location.search);

/** True on touch-first devices (phones, tablets). */
export const IS_TOUCH = matchMedia("(pointer: coarse)").matches || (navigator.maxTouchPoints > 1 && !matchMedia("(pointer: fine)").matches);

const requested = params.get("quality");
const low = requested === "low" || (requested !== "high" && IS_TOUCH);

export interface Quality {
  name: "low" | "high";
  viewRadius: number;
  /** Terrain grid spacing (m) per ring of chunks around the player. */
  lods: { maxRing: number; res: number }[];
  /** Rings that get full-detail (shadow-casting) pines and boulders. */
  treeDetailRing: number;
  /** Rings that show any trees / rocks at all. */
  treeRing: number;
  rockRing: number;
  /** Resolution limits; the renderer moves between them to hold ~60 fps. */
  maxPixelRatio: number;
  minPixelRatio: number;
  antialias: boolean;
  shadowMapSize: number;
  /** Half-size of the shadow box around the player, in metres. */
  shadowArea: number;
  fogDensity: number;
  grass: boolean;
  /** Fewer texture lookups and no detail normals in the terrain shader. */
  simpleTerrain: boolean;
}

export const QUALITY: Quality = low
  ? {
      name: "low",
      viewRadius: 6,
      lods: [
        { maxRing: 0, res: 1 },
        { maxRing: 1, res: 2 },
        { maxRing: 3, res: 4 },
        { maxRing: 5, res: 8 },
        { maxRing: 99, res: 16 },
      ],
      treeDetailRing: 0,
      treeRing: 3,
      rockRing: 1,
      // Phones keep a fixed, sharp resolution (capped at the screen's own ratio):
      // anything lower looked pixelated and shimmery. The other savings pay for it.
      maxPixelRatio: 2,
      minPixelRatio: 2,
      antialias: true,
      shadowMapSize: 1024,
      shadowArea: 35,
      /** Thicker haze so the closer edge of the world fades out. */
      fogDensity: 0.0015,
      grass: false,
      simpleTerrain: true,
    }
  : {
      name: "high",
      viewRadius: 10,
      lods: [
        { maxRing: 1, res: 1 },
        { maxRing: 2, res: 2 },
        { maxRing: 4, res: 4 },
        { maxRing: 7, res: 8 },
        { maxRing: 99, res: 16 },
      ],
      treeDetailRing: 1,
      treeRing: 4,
      rockRing: 3,
      maxPixelRatio: 2,
      minPixelRatio: 0.85,
      antialias: true,
      shadowMapSize: 4096,
      shadowArea: 55,
      fogDensity: 0.00085,
      grass: true,
      simpleTerrain: false,
    };
