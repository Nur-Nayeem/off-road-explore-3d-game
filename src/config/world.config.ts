/**
 * World generation and streaming settings. Pure data: imported by the main
 * thread and by the terrain workers, so it must not import three.js.
 */
export const WORLD_CONFIG = {
  seed: 7341,
  /** Terrain is streamed in square chunks of this size (metres). */
  chunkSize: 128,
  /** View distance, grid spacing per ring and detailed-tree rings live in quality.ts (per device). */
  /** Chunk rings that get physics and grass (tree/rock rings are per device, in quality.ts). */
  physicsRing: 1,
  grassRing: 1,
  waterLevel: 6,
  snowLine: 235,
  treeLine: 210,
  road: {
    halfWidth: 3.3,
    /** Distance between road samples (metres). */
    step: 4,
    length: 14000,
    maxGrade: 0.16,
    /** A gorge (and a bridge over it) roughly this often, in metres. */
    gorgeSpacing: 1100,
  },
  /** A checkpoint gate every this many road samples. */
  checkpointEvery: 110,
} as const;
