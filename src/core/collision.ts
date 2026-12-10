/**
 * Collision groups. The ground (terrain heightfields, bridge decks) only
 * collides with the jeep's few small "bumper" spheres: sphere-vs-ground tests
 * bail out cheaply while the wheels hold the body up, whereas the big chassis
 * box against a heightfield is the most expensive test in cannon-es. The box
 * still hits everything else (rails, trees, rocks).
 */
export const GROUP = {
  DEFAULT: 1,
  GROUND: 2,
} as const;

/** Mask for shapes that should hit everything except the ground. */
export const ALL_BUT_GROUND = -1 ^ GROUP.GROUND;
