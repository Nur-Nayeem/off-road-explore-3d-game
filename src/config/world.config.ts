/**
 * World generation and streaming settings. Pure data: imported by the main
 * thread and by the terrain workers, so it must not import three.js.
 */
export const WORLD_CONFIG = {
  seed: 7341,
  /** Terrain is streamed in square chunks of this size (metres). */
  chunkSize: 128,
  /** How many chunks around the player are kept (Chebyshev distance). */
  viewRadius: 10,
  /** Grid spacing (metres) by chunk ring. Ring 0/1 must be 1 m: those also feed physics. */
  lods: [
    { maxRing: 1, res: 1 },
    { maxRing: 2, res: 2 },
    { maxRing: 4, res: 4 },
    { maxRing: 7, res: 8 },
    { maxRing: 99, res: 16 },
  ],
  /** Chunk rings that get physics, trees, detailed trees, rocks and grass. */
  physicsRing: 1,
  treeRing: 4,
  treeDetailRing: 1,
  rockRing: 3,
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
