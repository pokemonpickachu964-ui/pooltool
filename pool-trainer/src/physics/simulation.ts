import {
  ballBallContact,
  ballSegmentContact,
  pocketEntryTime,
  resolveBallBall,
  resolveCushion,
  separateOverlaps,
} from './collisions';
import type { Pocket } from './table';
import type { Vec2 } from './vec';
import { CUE_BALL_ID, findBall, isAtRest, isOnTable, type Ball, type World } from './World';

/** Positions are where the ball centres were at the moment of the event. */
export type SimEvent =
  | {
      readonly type: 'ball';
      readonly time: number;
      readonly ballId: number;
      readonly pos: Vec2;
      readonly otherId: number;
      readonly otherPos: Vec2;
    }
  | { readonly type: 'cushion'; readonly time: number; readonly ballId: number; readonly pos: Vec2 }
  | {
      readonly type: 'pocket';
      readonly time: number;
      readonly ballId: number;
      readonly pos: Vec2;
      readonly pocketId: string;
    };

/**
 * Launches the cue ball. The angle is measured from the table's long axis,
 * counter-clockwise, in radians. Returns false if the shot is not possible.
 */
export function strikeCueBall(world: World, angle: number, speed: number): boolean {
  const cue = findBall(world, CUE_BALL_ID);
  if (!cue || !isOnTable(cue) || !isAtRest(world) || !(speed > 0) || !Number.isFinite(angle)) {
    return false;
  }
  cue.vel.x = Math.cos(angle) * speed;
  cue.vel.y = Math.sin(angle) * speed;
  return true;
}

/** Slows every ball by a constant deceleration, stopping it rather than reversing it. */
function applyRollingFriction(balls: readonly Ball[], deceleration: number, dt: number): void {
  const loss = deceleration * dt;
  for (const ball of balls) {
    const speed = Math.hypot(ball.vel.x, ball.vel.y);
    if (speed === 0) continue;
    const scale = speed > loss ? (speed - loss) / speed : 0;
    ball.vel.x *= scale;
    ball.vel.y *= scale;
  }
}

function drift(balls: readonly Ball[], dt: number): void {
  for (const ball of balls) {
    ball.pos.x += ball.vel.x * dt;
    ball.pos.y += ball.vel.y * dt;
  }
}

/** Slack on the skip tests in `nextEvent`, far larger than any rounding error (m). */
const REACH_MARGIN = 1e-6;

type Pending =
  | { kind: 'ball'; time: number; a: Ball; b: Ball; normal: Vec2 }
  | { kind: 'cushion'; time: number; a: Ball; normal: Vec2 }
  | { kind: 'pocket'; time: number; a: Ball; pocket: Pocket };

/**
 * Earliest event within `horizon`. Ties go to the first found, so order is stable.
 *
 * Most balls are nowhere near anything, so each exact contact test is skipped
 * when the distance a ball can cover makes contact impossible. That only saves
 * time: it cannot change which event is found.
 */
function nextEvent(world: World, balls: readonly Ball[], horizon: number): Pending | null {
  const { ballRadius: radius, pocketCaptureRadius } = world.config;
  const { segments, pockets, length, width } = world.table;
  const speeds = balls.map((ball) => Math.hypot(ball.vel.x, ball.vel.y));
  // Cushions and pocket centres lie outside the nose lines, so a ball that stays
  // further inside than this can reach neither.
  const edge = Math.max(radius, pocketCaptureRadius);
  let best: Pending | null = null;
  const limit = (): number => (best ? best.time : horizon);
  const isEarlier = (time: number): boolean => !best || time < best.time;

  for (let i = 0; i < balls.length; i++) {
    const a = balls[i]!;
    const speed = speeds[i]!;
    const inset = edge + speed * limit() + REACH_MARGIN;
    const nearEdge =
      a.pos.x < inset || a.pos.x > length - inset || a.pos.y < inset || a.pos.y > width - inset;
    if (speed > 0 && nearEdge) {
      for (const pocket of pockets) {
        const time = pocketEntryTime(a, pocket.center, pocket.captureRadius, limit());
        if (time !== null && isEarlier(time)) best = { kind: 'pocket', time, a, pocket };
      }
      for (const segment of segments) {
        const contact = ballSegmentContact(a, segment, radius, limit());
        if (contact && isEarlier(contact.time)) best = { kind: 'cushion', a, ...contact };
      }
    }
    for (let j = i + 1; j < balls.length; j++) {
      const closing = speed + speeds[j]!;
      if (closing === 0) continue;
      const b = balls[j]!;
      const dx = b.pos.x - a.pos.x;
      const dy = b.pos.y - a.pos.y;
      const reach = 2 * radius + closing * limit() + REACH_MARGIN;
      if (dx * dx + dy * dy > reach * reach) continue;
      const contact = ballBallContact(a, b, radius, limit());
      if (contact && isEarlier(contact.time)) best = { kind: 'ball', a, b, ...contact };
    }
  }
  return best;
}

/**
 * Advances the world by one fixed timestep and appends what happened to `events`.
 *
 * Friction is applied as half a step before and half a step after the motion,
 * which reproduces constant deceleration exactly between collisions. In the
 * middle, balls move in straight lines and the step is cut at each collision
 * time, so a ball cannot pass through another ball or a cushion however fast it is.
 */
export function stepWorld(world: World, events: SimEvent[] = []): void {
  const { config } = world;
  const dt = config.timestep;
  const deceleration = config.rollingFriction * config.gravity;
  const startTime = world.stepCount * dt;
  let balls = world.balls.filter(isOnTable);

  applyRollingFriction(balls, deceleration, dt / 2);

  let remaining = dt;
  let budget = config.maxEventsPerStep;
  while (remaining > 0) {
    const next = nextEvent(world, balls, remaining);
    if (!next) {
      drift(balls, remaining);
      break;
    }
    if (budget-- === 0) {
      // Dropping the rest of the step is safe: balls pause, they never tunnel.
      world.cappedSteps++;
      break;
    }
    drift(balls, next.time);
    remaining -= next.time;
    const time = startTime + (dt - remaining);
    const ballId = next.a.id;
    const pos = { ...next.a.pos };

    if (next.kind === 'ball') {
      resolveBallBall(next.a, next.b, next.normal, config.ballRestitution);
      events.push({
        type: 'ball',
        time,
        ballId,
        pos,
        otherId: next.b.id,
        otherPos: { ...next.b.pos },
      });
    } else if (next.kind === 'cushion') {
      resolveCushion(next.a, next.normal, config.cushionRestitution);
      events.push({ type: 'cushion', time, ballId, pos });
    } else {
      next.a.pocketId = next.pocket.id;
      next.a.vel.x = 0;
      next.a.vel.y = 0;
      balls = balls.filter(isOnTable);
      events.push({ type: 'pocket', time, ballId, pos, pocketId: next.pocket.id });
    }
  }

  applyRollingFriction(balls, deceleration, dt / 2);
  separateOverlaps(balls, world.table.segments, config.ballRadius);
  world.stepCount++;
}

/**
 * Converts irregular frame times into whole fixed steps. Leftover time carries
 * over to the next frame, so the result does not depend on the frame rate.
 */
export class FixedStepper {
  private accumulator = 0;
  private previous = new Map<number, Vec2>();

  reset(): void {
    this.accumulator = 0;
    this.previous.clear();
  }

  /** Runs the steps due for this frame and returns how many were taken. */
  advance(world: World, frameSeconds: number, events: SimEvent[] = []): number {
    const { timestep, maxFrameTime } = world.config;
    const elapsed = Number.isFinite(frameSeconds) ? frameSeconds : 0;
    this.accumulator += Math.min(Math.max(elapsed, 0), maxFrameTime);
    let steps = 0;
    while (this.accumulator >= timestep && !isAtRest(world)) {
      this.accumulator -= timestep;
      for (const ball of world.balls) this.previous.set(ball.id, { ...ball.pos });
      stepWorld(world, events);
      steps++;
    }
    if (isAtRest(world)) this.reset();
    return steps;
  }

  /** Position to draw, blended between the last two steps so motion looks smooth. */
  displayPosition(world: World, ball: Ball): Vec2 {
    const from = this.previous.get(ball.id);
    if (!from) return ball.pos;
    const t = this.accumulator / world.config.timestep;
    return {
      x: from.x + (ball.pos.x - from.x) * t,
      y: from.y + (ball.pos.y - from.y) * t,
    };
  }
}
