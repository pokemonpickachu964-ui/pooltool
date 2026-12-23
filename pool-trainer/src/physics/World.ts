import { DEFAULT_CONFIG, type PhysicsConfig } from './config';
import { buildTable, type Table } from './table';
import { vec, type Vec2, type Vec3 } from './vec';

/** The cue ball is always id 0. Object balls use the number printed on them. */
export const CUE_BALL_ID = 0;

export interface Ball {
  readonly id: number;
  pos: Vec2;
  vel: Vec2;
  /**
   * Angular velocity (rad/s) about each axis, by the right-hand rule. x and y
   * carry follow, draw and rolling. z is side spin, positive counter-clockwise
   * as seen from above.
   */
  spin: Vec3;
  /** Pocket the ball fell into, or null while it is on the table. */
  pocketId: string | null;
}

export interface BallPlacement {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

export interface World {
  readonly config: PhysicsConfig;
  readonly table: Table;
  readonly balls: Ball[];
  /** Number of fixed steps taken. Elapsed time is stepCount × config.timestep. */
  stepCount: number;
  /** Steps that ran out of collision budget. Zero in healthy simulations. */
  cappedSteps: number;
}

export function createWorld(
  placements: readonly BallPlacement[],
  overrides: Partial<PhysicsConfig> = {},
): World {
  const config = { ...DEFAULT_CONFIG, ...overrides };
  const ids = new Set(placements.map((p) => p.id));
  if (ids.size !== placements.length) throw new Error('Ball ids must be unique.');
  return {
    config,
    table: buildTable(config),
    balls: placements.map(({ id, x, y }) => ({
      id,
      pos: vec(x, y),
      vel: vec(0, 0),
      spin: { x: 0, y: 0, z: 0 },
      pocketId: null,
    })),
    stepCount: 0,
    cappedSteps: 0,
  };
}

/**
 * An independent copy. Stepping or editing one world never affects the other.
 * The configuration and table are shared because nothing may change them.
 */
export const cloneWorld = (world: World): World => ({
  ...world,
  balls: world.balls.map((ball) => ({
    ...ball,
    pos: { ...ball.pos },
    vel: { ...ball.vel },
    spin: { ...ball.spin },
  })),
});

export const isOnTable = (ball: Ball): boolean => ball.pocketId === null;

/**
 * True while a ball is moving or its spin is about to move it, as when a cue ball
 * with draw has stopped but not yet come back. A ball that only spins on the spot
 * goes nowhere, so it does not count.
 */
export const isMoving = ({ pocketId, vel, spin }: Ball): boolean =>
  pocketId === null && (vel.x !== 0 || vel.y !== 0 || spin.x !== 0 || spin.y !== 0);

export const isAtRest = (world: World): boolean => !world.balls.some(isMoving);

export const findBall = (world: World, id: number): Ball | undefined =>
  world.balls.find((ball) => ball.id === id);
