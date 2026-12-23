import {
  CENTRE_BALL,
  isCurving,
  stepWorld,
  strikeCueBall,
  type SimEvent,
  type TipOffset,
} from './simulation';
import { angleBetween, type Vec2 } from './vec';
import { cloneWorld, CUE_BALL_ID, isAtRest, type Ball, type World } from './World';

/** Gives up on a shot that is still moving after this long (simulated seconds). */
const MAX_DURATION = 120;

/**
 * Steps between points recorded on a curving path. Joining them with straight
 * lines strays less than 0.1 mm from the true curve.
 */
const CURVE_STEPS = 4;

export interface BallPath {
  readonly ballId: number;
  /**
   * The ball's centre at the start, at each of its collisions, and where it
   * finished, with extra points wherever spin bends its path. Joining them up
   * gives the whole path.
   */
  readonly points: readonly Vec2[];
  /** Pocket the ball fell into, or null if it stopped on the table. */
  readonly pocketId: string | null;
}

export interface FirstContact {
  readonly ballId: number;
  /** Centre of the cue ball at the moment it touches the other ball. */
  readonly cuePos: Vec2;
  /** Angle between the cue ball's travel and the line through both centres (radians). */
  readonly cutAngle: number;
}

export interface ShotPrediction {
  /** Radians, counter-clockwise from the table's long axis. */
  readonly angle: number;
  readonly speed: number;
  /** One path for every ball that moved. */
  readonly paths: readonly BallPath[];
  /** First ball the cue ball touches, or null if it touches none. */
  readonly firstContact: FirstContact | null;
  /** False if the shot had too many collisions or never settled, so cannot be trusted. */
  readonly complete: boolean;
}

/**
 * Plays a shot to its end on a copy of the world, using the same strike and step
 * functions as the live table. With the same input the live shot ends in
 * bit-identical positions. Returns null if the shot cannot be played.
 */
export function predictShot(
  world: World,
  angle: number,
  speed: number,
  tip: TipOffset = CENTRE_BALL,
): ShotPrediction | null {
  const copy = cloneWorld(world);
  copy.cappedSteps = 0;
  if (!strikeCueBall(copy, angle, speed, tip)) return null;

  const points = new Map(world.balls.map((ball) => [ball.id, [{ ...ball.pos }]]));
  const visit = (id: number, pos: Vec2): void => {
    const path = points.get(id)!;
    const last = path.at(-1)!;
    if (last.x !== pos.x || last.y !== pos.y) path.push({ ...pos });
  };
  let firstContact: FirstContact | null = null;
  const curving = new Set<Ball>();
  const events: SimEvent[] = [];
  const lastStep = copy.stepCount + MAX_DURATION / copy.config.timestep;

  while (!isAtRest(copy) && copy.stepCount < lastStep) {
    events.length = 0;
    stepWorld(copy, events);
    for (const event of events) {
      visit(event.ballId, event.pos);
      if (event.type !== 'ball') continue;
      visit(event.otherId, event.otherPos);
      firstContact ??= contactWithCue(event);
    }
    for (const ball of copy.balls) {
      const curves = isCurving(ball, copy.config.ballRadius);
      // Also marks the step where a curve starts or straightens out.
      if (curves !== curving.has(ball) || (curves && copy.stepCount % CURVE_STEPS === 0)) {
        visit(ball.id, ball.pos);
      }
      if (curves) curving.add(ball);
      else curving.delete(ball);
    }
  }
  for (const ball of copy.balls) visit(ball.id, ball.pos);

  return {
    angle,
    speed,
    paths: copy.balls
      .map(({ id, pocketId }) => ({ ballId: id, points: points.get(id)!, pocketId }))
      .filter((path) => path.points.length > 1),
    firstContact,
    complete: copy.cappedSteps === 0 && isAtRest(copy),
  };
}

function contactWithCue(event: Extract<SimEvent, { type: 'ball' }>): FirstContact | null {
  const cueFirst = event.ballId === CUE_BALL_ID;
  if (!cueFirst && event.otherId !== CUE_BALL_ID) return null;
  const [cuePos, travel, otherPos] = cueFirst
    ? [event.pos, event.vel, event.otherPos]
    : [event.otherPos, event.otherVel, event.pos];
  return {
    ballId: cueFirst ? event.otherId : event.ballId,
    cuePos,
    cutAngle: angleBetween(travel, { x: otherPos.x - cuePos.x, y: otherPos.y - cuePos.y }),
  };
}

/** How far a real shot might stray from the one intended. */
export interface Tolerance {
  /** Largest aiming error either way (radians). */
  readonly angle: number;
  /** Largest speed error either way, as a share of the intended speed. */
  readonly speed: number;
}

const ANGLE_STEPS = [0, -1, 1, -0.5, 0.5];
const SPEED_STEPS = [0, -1, 1];

/** An even grid of shots around the intended one, which comes first. */
export function nearbyShots(
  angle: number,
  speed: number,
  tolerance: Tolerance,
): { angle: number; speed: number }[] {
  return SPEED_STEPS.flatMap((s) =>
    ANGLE_STEPS.map((a) => ({
      angle: angle + a * tolerance.angle,
      speed: speed * (1 + s * tolerance.speed),
    })),
  );
}

export interface ForecastCounts {
  /** Shots simulated so far, including the intended one. */
  readonly shots: number;
  /** Shots in which the cue ball drops. */
  readonly scratches: number;
  /** Shots in which the chosen ball drops in the chosen pocket. */
  readonly pots: number;
}

/**
 * The intended shot together with the shots around it. All use the same cue tip
 * position, which is taken as exact.
 *
 * The intended shot is simulated straight away and the rest one at a time, so
 * the app can spread the work over several frames and stay responsive.
 */
export class Forecast {
  readonly intended: ShotPrediction;
  /** Every shot simulated so far. The intended one is first. */
  readonly shots: ShotPrediction[];
  private readonly world: World;
  private readonly pending: { angle: number; speed: number }[];

  constructor(
    world: World,
    angle: number,
    speed: number,
    tolerance: Tolerance,
    private readonly tip: TipOffset = CENTRE_BALL,
  ) {
    // Later shots must start from this setup even if the table changes meanwhile.
    this.world = cloneWorld(world);
    const intended = predictShot(this.world, angle, speed, tip);
    if (!intended) throw new Error('This shot cannot be played from the current table.');
    this.intended = intended;
    this.shots = [intended];
    this.pending = nearbyShots(angle, speed, tolerance).slice(1);
  }

  get isComplete(): boolean {
    return this.pending.length === 0;
  }

  /** Simulates one more nearby shot. */
  computeNext(): void {
    const next = this.pending.shift();
    const shot = next && predictShot(this.world, next.angle, next.speed, this.tip);
    if (shot) this.shots.push(shot);
  }

  /** With no pocket chosen, a drop in any pocket counts as a pot. */
  count(targetId: number | null, pocketId: string | null): ForecastCounts {
    const drops = (shot: ShotPrediction, id: number, into: string | null): boolean =>
      shot.paths.some(
        (path) =>
          path.ballId === id && path.pocketId !== null && (into === null || path.pocketId === into),
      );
    return {
      shots: this.shots.length,
      scratches: this.shots.filter((shot) => drops(shot, CUE_BALL_ID, null)).length,
      pots:
        targetId === null
          ? 0
          : this.shots.filter((shot) => drops(shot, targetId, pocketId)).length,
    };
  }
}
