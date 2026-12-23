import type { PhysicsConfig } from './config';
import type { Segment } from './table';
import { dot, type Vec2 } from './vec';
import type { Ball } from './World';

/**
 * Below this closing speed (m/s) a contact is treated as resting rather than as
 * an impact. Without it, a cluster of touching balls could trade ever smaller
 * impacts forever inside a single step.
 */
const MIN_CLOSING_SPEED = 1e-7;

/** Below this closing speed (m/s) impacts lose all their bounce, for the same reason. */
const SOFT_CLOSING_SPEED = 1e-3;

export interface Contact {
  /** Seconds from now until contact. Zero if already touching. */
  readonly time: number;
  /** Unit contact normal at the moment of contact. */
  readonly normal: Vec2;
}

/**
 * Time for a point at `rel`, moving at `vel`, to first reach distance `radius`
 * from the origin. Returns null if it does not get there within `horizon`.
 */
function timeToCircle(rel: Vec2, vel: Vec2, radius: number, horizon: number): number | null {
  const closing = dot(rel, vel);
  if (closing >= 0) return null;
  const gap = dot(rel, rel) - radius * radius;
  if (gap <= 0) return 0;
  const discriminant = closing * closing - dot(vel, vel) * gap;
  if (discriminant < 0) return null;
  // This form of the quadratic formula stays accurate when the gap is tiny.
  const time = gap / (-closing + Math.sqrt(discriminant));
  return time <= horizon ? time : null;
}

/** Contact normal for a point that has travelled `time` towards a circle at the origin. */
function circleNormal(rel: Vec2, vel: Vec2, time: number): Vec2 {
  const x = rel.x + vel.x * time;
  const y = rel.y + vel.y * time;
  const d = Math.hypot(x, y);
  return d > 0 ? { x: x / d, y: y / d } : { x: 1, y: 0 };
}

/** First contact between two balls. The normal points from `a` to `b`. */
export function ballBallContact(
  a: Ball,
  b: Ball,
  radius: number,
  horizon: number,
): Contact | null {
  const rel = { x: b.pos.x - a.pos.x, y: b.pos.y - a.pos.y };
  const vel = { x: b.vel.x - a.vel.x, y: b.vel.y - a.vel.y };
  const time = timeToCircle(rel, vel, 2 * radius, horizon);
  if (time === null) return null;
  const normal = circleNormal(rel, vel, time);
  return -dot(vel, normal) > MIN_CLOSING_SPEED ? { time, normal } : null;
}

/**
 * First contact between a ball and a cushion segment, including its two tips.
 * The normal points from the rubber to the ball.
 */
export function ballSegmentContact(
  ball: Ball,
  segment: Segment,
  radius: number,
  horizon: number,
): Contact | null {
  let best: Contact | null = null;

  const { a, b, dir, normal } = segment;
  const height = (ball.pos.x - a.x) * normal.x + (ball.pos.y - a.y) * normal.y;
  const closing = -dot(ball.vel, normal);
  if (height > 0 && closing > MIN_CLOSING_SPEED) {
    const time = Math.max(0, (height - radius) / closing);
    if (time <= horizon) {
      const along =
        (ball.pos.x + ball.vel.x * time - a.x) * dir.x +
        (ball.pos.y + ball.vel.y * time - a.y) * dir.y;
      if (along >= 0 && along <= segment.length) best = { time, normal };
    }
  }

  for (const tip of [a, b]) {
    const rel = { x: ball.pos.x - tip.x, y: ball.pos.y - tip.y };
    const time = timeToCircle(rel, ball.vel, radius, best ? best.time : horizon);
    if (time === null || (best && time >= best.time)) continue;
    const tipNormal = circleNormal(rel, ball.vel, time);
    if (-dot(ball.vel, tipNormal) > MIN_CLOSING_SPEED) best = { time, normal: tipNormal };
  }
  return best;
}

/** Time until the ball's centre enters a pocket's capture circle. */
export function pocketEntryTime(
  ball: Ball,
  center: Vec2,
  captureRadius: number,
  horizon: number,
): number | null {
  const rel = { x: ball.pos.x - center.x, y: ball.pos.y - center.y };
  return timeToCircle(rel, ball.vel, captureRadius, horizon);
}

/**
 * Equal-mass impulse along the line of centres. There is no friction between the
 * balls, so neither spin changes: a cue ball keeps its follow or draw, which then
 * moves it after the hit. It also means there is no throw.
 */
export function resolveBallBall(a: Ball, b: Ball, normal: Vec2, restitution: number): void {
  const closing = (a.vel.x - b.vel.x) * normal.x + (a.vel.y - b.vel.y) * normal.y;
  if (closing <= 0) return;
  const e = closing < SOFT_CLOSING_SPEED ? 0 : restitution;
  const impulse = ((1 + e) * closing) / 2;
  a.vel.x -= impulse * normal.x;
  a.vel.y -= impulse * normal.y;
  b.vel.x += impulse * normal.x;
  b.vel.y += impulse * normal.y;
}

/**
 * Bounces a ball off the rubber. The speed into the cushion is reversed and
 * scaled by the restitution, whatever the spin.
 *
 * Friction then acts against the ball's surface sliding over the rubber, where
 * it touches at the height of its centre. Along the cushion this turns side spin
 * into speed and speed into side spin. Vertically it takes off roll, and the push
 * up or down is taken by the cloth, so the ball never leaves the table.
 */
export function resolveCushion(ball: Ball, normal: Vec2, config: PhysicsConfig): void {
  const { vel, spin } = ball;
  const closing = -dot(vel, normal);
  if (closing <= 0) return;
  const { ballRadius: radius, cushionFriction } = config;
  const e = closing < SOFT_CLOSING_SPEED ? 0 : config.cushionRestitution;
  // Impulses are per unit mass, so they are changes of speed.
  const impulse = (1 + e) * closing;

  // Along the cushion, a quarter turn counter-clockwise from the normal.
  const along = { x: -normal.y, y: normal.x };
  const slipAlong = dot(vel, along) - radius * spin.z;
  const slipUp = radius * (spin.y * normal.x - spin.x * normal.y);
  const slip = Math.hypot(slipAlong, slipUp);
  // For a solid ball, an impulse of 2/7 of the slip is enough to stop the sliding.
  const friction = slip > 0 ? Math.min(cushionFriction * impulse, (2 / 7) * slip) / slip : 0;
  const pushAlong = -friction * slipAlong;
  const pushUp = -friction * slipUp;

  vel.x += impulse * normal.x + pushAlong * along.x;
  vel.y += impulse * normal.y + pushAlong * along.y;
  const turn = 5 / (2 * radius);
  spin.x -= turn * pushUp * normal.y;
  spin.y += turn * pushUp * normal.x;
  spin.z -= turn * pushAlong;
}

/**
 * Pushes apart anything left overlapping by rounding error. Contact timing keeps
 * overlaps below 1e-9 m, so this is a clean-up pass and not a collision response.
 */
export function separateOverlaps(
  balls: readonly Ball[],
  segments: readonly Segment[],
  radius: number,
): void {
  const minimum = 2 * radius;
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (let i = 0; i < balls.length; i++) {
      const a = balls[i]!;
      for (let j = i + 1; j < balls.length; j++) {
        const b = balls[j]!;
        const dx = b.pos.x - a.pos.x;
        const dy = b.pos.y - a.pos.y;
        if (dx * dx + dy * dy >= minimum * minimum) continue;
        const d = Math.hypot(dx, dy);
        const nx = d > 0 ? dx / d : 1;
        const ny = d > 0 ? dy / d : 0;
        const push = (minimum - d) / 2 + 1e-12;
        a.pos.x -= nx * push;
        a.pos.y -= ny * push;
        b.pos.x += nx * push;
        b.pos.y += ny * push;
        moved = true;
      }
      for (const { a: start, dir, normal, length } of segments) {
        const rx = a.pos.x - start.x;
        const ry = a.pos.y - start.y;
        const height = rx * normal.x + ry * normal.y;
        const along = rx * dir.x + ry * dir.y;
        if (height <= 0 || height >= radius || along < 0 || along > length) continue;
        const push = radius - height + 1e-12;
        a.pos.x += normal.x * push;
        a.pos.y += normal.y * push;
        moved = true;
      }
    }
    if (!moved) return;
  }
}
