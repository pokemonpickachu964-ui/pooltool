import { isLegalPlacement } from './placement';
import { angleBetween, distance, type Vec2 } from './vec';
import { CUE_BALL_ID, findBall, isOnTable, type World } from './World';

export interface PotPlan {
  /** Where the cue ball's centre must be when it touches the target ball. */
  readonly ghost: Vec2;
  /** Direction from the cue ball to the ghost ball (radians). */
  readonly angle: number;
  /** Cut needed to send the target ball to the pocket (radians). */
  readonly cutAngle: number;
  /**
   * Why no direct shot exists: 'cut' if it needs a cut of 90° or more, 'room' if
   * a cushion or another ball is where the cue ball would have to be.
   */
  readonly problem: 'cut' | 'room' | null;
}

/**
 * Works out the ghost ball for a direct pot. This is geometry only. It does not
 * check for balls in the way, and it does not change the player's aim.
 */
export function planPot(world: World, targetId: number, pocketId: string): PotPlan | null {
  const cue = findBall(world, CUE_BALL_ID);
  const target = findBall(world, targetId);
  const pocket = world.table.pockets.find((p) => p.id === pocketId);
  if (!cue || !target || !pocket || targetId === CUE_BALL_ID) return null;
  if (!isOnTable(cue) || !isOnTable(target)) return null;

  const run = distance(target.pos, pocket.mouth);
  if (run === 0) return null;
  const toPocket = {
    x: (pocket.mouth.x - target.pos.x) / run,
    y: (pocket.mouth.y - target.pos.y) / run,
  };
  const behind = (gap: number): Vec2 => ({
    x: target.pos.x - toPocket.x * gap,
    y: target.pos.y - toPocket.y * gap,
  });
  const touching = 2 * world.config.ballRadius;
  const ghost = behind(touching);
  const travel = { x: ghost.x - cue.pos.x, y: ghost.y - cue.pos.y };
  const cutAngle = angleBetween(travel, toPocket);

  let problem: PotPlan['problem'] = null;
  if (cutAngle >= Math.PI / 2) problem = 'cut';
  // Tested a hair further out so rounding does not count as touching the target.
  else if (!isLegalPlacement(world, CUE_BALL_ID, behind(touching + 1e-6))) problem = 'room';
  return { ghost, angle: Math.atan2(travel.y, travel.x), cutAngle, problem };
}
