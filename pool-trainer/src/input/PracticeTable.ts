import type { Session } from '../app/state';
import { placeBall } from '../physics/placement';
import { distance, type Vec2 } from '../physics/vec';
import { CUE_BALL_ID, findBall, isOnTable } from '../physics/World';

type Gesture =
  | { kind: 'aim' }
  /** A ball is under the pointer, but it has not moved enough to count as a drag. */
  | { kind: 'press'; ballId: number; start: Vec2; grab: Vec2; slop: number }
  | { kind: 'drag'; ballId: number; grab: Vec2 };

/**
 * Turns presses on the app's own table into ball moves and aiming. Works in
 * table coordinates (metres) and knows nothing about the DOM.
 *
 * - Drag a ball: move it, limited to legal positions.
 * - Press a ball without dragging: select it as the target and aim at its centre.
 * - Press a pocket: select it, or clear it if it was already selected.
 * - Press or drag on the cloth: aim at that point.
 */
export class PracticeTable {
  private gesture: Gesture | null = null;

  constructor(private readonly session: Session) {}

  get draggedBallId(): number | null {
    return this.gesture?.kind === 'drag' ? this.gesture.ballId : null;
  }

  /** The ball nearest to `point` within `reach` metres of its centre, if any. */
  ballAt(point: Vec2, reach: number): number | null {
    let nearest: number | null = null;
    let nearestDistance = reach;
    for (const ball of this.session.world.balls) {
      if (!isOnTable(ball)) continue;
      const d = distance(ball.pos, point);
      if (d <= nearestDistance) {
        nearest = ball.id;
        nearestDistance = d;
      }
    }
    return nearest;
  }

  /** The pocket under `point`, allowing for a fingertip wider than the hole. */
  pocketAt(point: Vec2, reach: number): string | null {
    const { pockets } = this.session.world.table;
    const hit = pockets.find(
      (p) => distance(p.center, point) <= Math.max(p.captureRadius, reach),
    );
    return hit?.id ?? null;
  }

  /** `slop` is how far the pointer may wander (m) before a press becomes a drag. */
  press(point: Vec2, reach: number, slop: number): void {
    this.gesture = null;
    if (this.session.phase !== 'setup') return;
    const ballId = this.ballAt(point, reach);
    const pocketId = this.pocketAt(point, reach);
    if (ballId !== null) {
      const { pos } = findBall(this.session.world, ballId)!;
      const grab = { x: pos.x - point.x, y: pos.y - point.y };
      this.gesture = { kind: 'press', ballId, start: point, grab, slop };
    } else if (pocketId !== null) {
      this.session.selectPocket(pocketId === this.session.pocketId ? null : pocketId);
    } else if (this.session.canStrike) {
      this.gesture = { kind: 'aim' };
      this.session.aimAt(point);
    }
  }

  move(point: Vec2): void {
    const gesture = this.gesture;
    if (!gesture || this.session.phase !== 'setup') return;
    if (gesture.kind === 'aim') {
      this.session.aimAt(point);
      return;
    }
    if (gesture.kind === 'press') {
      if (distance(point, gesture.start) <= gesture.slop) return;
      this.gesture = { kind: 'drag', ballId: gesture.ballId, grab: gesture.grab };
    }
    placeBall(this.session.world, gesture.ballId, {
      x: point.x + gesture.grab.x,
      y: point.y + gesture.grab.y,
    });
  }

  release(): void {
    const gesture = this.gesture;
    this.gesture = null;
    if (gesture?.kind !== 'press' || gesture.ballId === CUE_BALL_ID) return;
    this.session.selectTarget(gesture.ballId);
    const ball = findBall(this.session.world, gesture.ballId);
    if (ball && this.session.canStrike) this.session.aimAt(ball.pos);
  }

  /** Drops the gesture without treating it as a click. */
  cancel(): void {
    this.gesture = null;
  }
}
