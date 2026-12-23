/**
 * Every tunable number in the simulation. SI units throughout: metres, seconds,
 * metres per second. All balls have equal mass, so mass cancels out of every
 * equation and is not listed.
 *
 * These are typical textbook values, not measurements of a particular table.
 */
export interface PhysicsConfig {
  /** Playing surface along the long axis, cushion nose to cushion nose (m). */
  readonly tableLength: number;
  /** Playing surface across the short axis, cushion nose to cushion nose (m). */
  readonly tableWidth: number;
  /** Ball radius (m). */
  readonly ballRadius: number;

  /** Gravitational acceleration (m/s²). */
  readonly gravity: number;
  /** Friction between the cloth and a ball that is sliding on it. */
  readonly slidingFriction: number;
  /** Rolling friction coefficient. Deceleration is rollingFriction × gravity. */
  readonly rollingFriction: number;
  /** Rate at which the cloth slows side spin (rad/s²). */
  readonly spinDeceleration: number;
  /** Ball-to-ball restitution: 1 is perfectly elastic, 0 is perfectly plastic. */
  readonly ballRestitution: number;
  /** Share of the speed into a cushion that is returned on the way out. */
  readonly cushionRestitution: number;
  /** Friction between a ball and the cushion rubber. */
  readonly cushionFriction: number;

  /** A ball drops when its centre is within this distance of a pocket centre (m). */
  readonly pocketCaptureRadius: number;
  /** Corner pocket opening, cushion tip to cushion tip (m). */
  readonly cornerMouth: number;
  /** Side pocket opening, cushion tip to cushion tip (m). */
  readonly sideMouth: number;
  /** Distance from the corner mouth line to the edge of the drop (m). */
  readonly cornerShelf: number;
  /** Distance from the side mouth line to the edge of the drop (m). */
  readonly sideShelf: number;
  /** Angle inside the rubber between cushion nose and corner facing (degrees). */
  readonly cornerFacingAngle: number;
  /** Angle inside the rubber between cushion nose and side facing (degrees). */
  readonly sideFacingAngle: number;
  /** Cushion depth from nose to the wooden rail (m). */
  readonly cushionDepth: number;

  /** Fixed simulation step (s). */
  readonly timestep: number;
  /** Longest slice of real time one rendered frame may simulate (s). */
  readonly maxFrameTime: number;
  /** Collision budget for one step. Exceeding it ends the step early. */
  readonly maxEventsPerStep: number;
}

export const DEFAULT_CONFIG: PhysicsConfig = {
  tableLength: 2.54,
  tableWidth: 1.27,
  ballRadius: 0.028575,

  gravity: 9.81,
  slidingFriction: 0.2,
  rollingFriction: 0.01,
  spinDeceleration: 10,
  ballRestitution: 0.95,
  cushionRestitution: 0.8,
  cushionFriction: 0.2,

  pocketCaptureRadius: 0.06,
  cornerMouth: 0.117,
  sideMouth: 0.13,
  cornerShelf: 0.04,
  sideShelf: 0.005,
  cornerFacingAngle: 142,
  sideFacingAngle: 104,
  cushionDepth: 0.05,

  timestep: 1 / 240,
  maxFrameTime: 0.1,
  maxEventsPerStep: 2000,
};

/** Cue ball launch speeds offered by the app (m/s). */
export const SPEED_LIMITS = { min: 0.2, max: 8, initial: 2.5 } as const;

/**
 * Furthest the cue tip can strike from the middle of the ball, as a share of the
 * ball radius. Beyond about half a radius the tip slips off, which is a miscue.
 */
export const MAX_TIP_OFFSET = 0.5;
