import { planPot, type PotPlan } from '../physics/aiming';
import { MAX_TIP_OFFSET, SPEED_LIMITS } from '../physics/config';
import { FOOT_SPOT, HEAD_SPOT, LAYOUTS, type LayoutId } from '../physics/layouts';
import { placeBall } from '../physics/placement';
import { Forecast } from '../physics/prediction';
import {
  CENTRE_BALL,
  FixedStepper,
  strikeCueBall,
  type SimEvent,
  type TipOffset,
} from '../physics/simulation';
import { distance, type Vec2 } from '../physics/vec';
import {
  cloneWorld,
  createWorld,
  CUE_BALL_ID,
  findBall,
  isAtRest,
  isOnTable,
  type Ball,
  type World,
} from '../physics/World';
import {
  SPREADS,
  type CapturedSetup,
  type PocketDrop,
  type SessionPhase,
  type ShotResult,
  type SpreadId,
} from './types';

const INITIAL_AIM_DEGREES = 0;

function worldFor(layoutId: LayoutId): World {
  return createWorld(LAYOUTS.find((layout) => layout.id === layoutId)!.balls);
}

/** Everything needed to play a shot again. The world is a private copy. */
interface ShotSetup {
  readonly world: World;
  readonly aimDegrees: number;
  readonly speed: number;
  readonly tip: TipOffset;
  readonly targetId: number | null;
  readonly pocketId: string | null;
}

/** Everything the app knows about the current practice session. Contains no DOM code. */
export class Session {
  layoutId: LayoutId = 'rack';
  /** The setup read from a picture while it is in use, or null for a built-in layout. */
  captured: CapturedSetup | null = null;
  world: World = worldFor('rack');
  phase: SessionPhase = 'setup';
  /** Degrees counter-clockwise from the table's long axis, in [0, 360). */
  aimDegrees = INITIAL_AIM_DEGREES;
  /** Cue ball launch speed (m/s). */
  speed: number = SPEED_LIMITS.initial;
  /** Where the cue tip meets the cue ball. */
  tip: TipOffset = CENTRE_BALL;
  /** The latest finished shot, or null before one has been played. */
  lastShot: ShotResult | null = null;

  /** Object ball the player wants to pot, or null. */
  targetId: number | null = null;
  /** Pocket the player wants to use, or null. */
  pocketId: string | null = null;
  spreadId: SpreadId = 'medium';

  private readonly stepper = new FixedStepper();
  private pocketed: number[] = [];
  /** The table as it was just before the latest shot. */
  private shotSetup: ShotSetup | null = null;
  private forecastCache: { key: string; forecast: Forecast } | null = null;

  /**
   * Restores the selected layout, or the setup from the picture, and clears the aim, spin, selection, shot result
   * and replay. The speed and spread settings are kept.
   */
  reset(): void {
    this.world = this.captured
      ? createWorld(this.captured.placements, this.captured.config)
      : worldFor(this.layoutId);
    this.phase = 'setup';
    this.aimDegrees = INITIAL_AIM_DEGREES;
    this.tip = CENTRE_BALL;
    this.lastShot = null;
    this.targetId = null;
    this.pocketId = null;
    this.shotSetup = null;
    this.pocketed = [];
    this.stepper.reset();
    if (this.captured) this.aimAtNearest();
  }

  selectLayout(layoutId: LayoutId): void {
    this.layoutId = layoutId;
    this.captured = null;
    this.reset();
  }

  /** Puts a setup read from a picture on the table. Reset then returns to it. */
  useCaptured(setup: CapturedSetup): void {
    this.captured = setup;
    this.reset();
  }

  /** A ball to aim at first. Along the table, as the layouts do, is no use for a real setup. */
  private aimAtNearest(): void {
    const from = this.cueBall.pos;
    const [nearest] = this.world.balls
      .filter((ball) => ball.id !== CUE_BALL_ID)
      .sort((a, b) => distance(a.pos, from) - distance(b.pos, from));
    if (nearest) this.aimAt(nearest.pos);
  }

  /** True while every ball is where the picture shows it. */
  get matchesPicture(): boolean {
    return (
      this.captured !== null &&
      this.captured.placements.every(({ id, x, y }) => {
        const ball = findBall(this.world, id);
        return ball !== undefined && isOnTable(ball) && ball.pos.x === x && ball.pos.y === y;
      })
    );
  }

  setSpeed(speed: number): void {
    if (!Number.isFinite(speed)) return;
    this.speed = Math.min(SPEED_LIMITS.max, Math.max(SPEED_LIMITS.min, speed));
  }

  /** Positions past the miscue limit are pulled straight back to it. */
  setTip({ side, height }: TipOffset): void {
    const offset = Math.hypot(side, height);
    if (!Number.isFinite(offset)) return;
    const scale = offset > MAX_TIP_OFFSET ? MAX_TIP_OFFSET / offset : 1;
    this.tip = { side: side * scale, height: height * scale };
  }

  setAim(degrees: number): void {
    if (!Number.isFinite(degrees)) return;
    // Angles already in range are stored exactly as given.
    const turned = degrees % 360;
    this.aimDegrees = turned < 0 ? (turned + 360) % 360 : turned;
  }

  nudgeAim(degrees: number): void {
    this.setAim(this.aimDegrees + degrees);
  }

  private get aimRadians(): number {
    return (this.aimDegrees * Math.PI) / 180;
  }

  selectTarget(id: number | null): void {
    const ball = id === null ? undefined : findBall(this.world, id);
    this.targetId = ball && isOnTable(ball) && ball.id !== CUE_BALL_ID ? ball.id : null;
  }

  selectPocket(id: string | null): void {
    this.pocketId = this.world.table.pockets.some((pocket) => pocket.id === id) ? id : null;
  }

  /** Ghost ball and cut for the selected ball and pocket, or null if either is missing. */
  get potPlan(): PotPlan | null {
    if (!this.canStrike || this.targetId === null || this.pocketId === null) return null;
    return planPot(this.world, this.targetId, this.pocketId);
  }

  /**
   * Prediction for the shot as currently set up, or null if there is none to show.
   * The same object is returned until the table, aim, speed, spin or spread changes.
   */
  get forecast(): Forecast | null {
    const spread = SPREADS.find(({ id }) => id === this.spreadId);
    if (!spread || !this.canStrike) return null;
    const balls = this.world.balls.map(({ pos, pocketId }) => pocketId ?? `${pos.x},${pos.y}`);
    const { side, height } = this.tip;
    const key = [spread.id, this.aimDegrees, this.speed, side, height, ...balls].join('|');
    if (this.forecastCache?.key !== key) {
      const tolerance = { angle: (spread.degrees * Math.PI) / 180, speed: spread.speedShare };
      const forecast = new Forecast(this.world, this.aimRadians, this.speed, tolerance, this.tip);
      this.forecastCache = { key, forecast };
    }
    return this.forecastCache.forecast;
  }

  /** Points the cue ball at a spot on the table. */
  aimAt(target: Vec2): void {
    const cue = this.cueBall;
    const dx = target.x - cue.pos.x;
    const dy = target.y - cue.pos.y;
    if (dx !== 0 || dy !== 0) this.setAim((Math.atan2(dy, dx) * 180) / Math.PI);
  }

  get cueBall(): Ball {
    return findBall(this.world, CUE_BALL_ID)!;
  }

  get canStrike(): boolean {
    return this.phase === 'setup' && isOnTable(this.cueBall);
  }

  strike(): boolean {
    if (!this.canStrike) return false;
    this.world.cappedSteps = 0;
    const { aimDegrees, speed, tip, targetId, pocketId } = this;
    const setup = { world: cloneWorld(this.world), aimDegrees, speed, tip, targetId, pocketId };
    if (!strikeCueBall(this.world, this.aimRadians, speed, tip)) return false;
    this.shotSetup = setup;
    this.pocketed = [];
    this.lastShot = null;
    this.stepper.reset();
    this.phase = 'running';
    return true;
  }

  get canReplay(): boolean {
    return this.shotSetup !== null;
  }

  /**
   * Puts every ball back where it was before the latest shot, restores that
   * shot's aim, speed, spin and selection, and plays it again. Works mid-shot too.
   */
  replay(): boolean {
    if (!this.shotSetup) return false;
    const { world, aimDegrees, speed, tip, targetId, pocketId } = this.shotSetup;
    // The snapshot can become the live table, because strike() takes a new one.
    this.world = world;
    this.aimDegrees = aimDegrees;
    this.speed = speed;
    this.tip = tip;
    this.targetId = targetId;
    this.pocketId = pocketId;
    this.phase = 'setup';
    return this.strike();
  }

  /** Puts a pocketed ball back on its spot, or as near to it as there is room. */
  returnBall(id: number): boolean {
    const ball = findBall(this.world, id);
    if (this.phase !== 'setup' || !ball || isOnTable(ball)) return false;
    return placeBall(this.world, id, id === CUE_BALL_ID ? HEAD_SPOT : FOOT_SPOT);
  }

  /** Runs the simulation for one rendered frame. Returns balls that fell during it. */
  advance(frameSeconds: number): PocketDrop[] {
    if (this.phase !== 'running') return [];
    const events: SimEvent[] = [];
    this.stepper.advance(this.world, frameSeconds, events);
    const drops = events.flatMap((event) =>
      event.type === 'pocket' ? [{ ballId: event.ballId, pocketId: event.pocketId }] : [],
    );
    this.pocketed.push(...drops.map((drop) => drop.ballId));
    if (isAtRest(this.world)) {
      this.phase = 'setup';
      this.lastShot = { pocketed: this.pocketed, cappedSteps: this.world.cappedSteps };
      // Drops the selection if the selected ball has gone.
      this.selectTarget(this.targetId);
    }
    return drops;
  }

  displayPosition(ball: Ball): Vec2 {
    return this.stepper.displayPosition(this.world, ball);
  }
}
