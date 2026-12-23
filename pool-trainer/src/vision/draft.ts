import { DEFAULT_CONFIG, type PhysicsConfig } from '../physics/config';
import { nearestLegalPlacement } from '../physics/placement';
import { distance, offset, type Vec2 } from '../physics/vec';
import { createWorld, CUE_BALL_ID, findBall, type BallPlacement, type World } from '../physics/World';
import { findBalls } from './findBalls';
import { findPockets, findTable, type PocketGuess } from './findTable';
import { mapTable, turnOutline, type Corners } from './mapping';
import type { Picture } from './picture';

/** Anything below this is marked for the player to check. */
export const SURE = 0.6;
/** An outline scoring less than this is not worth looking for balls in. */
const PLAUSIBLE_TABLE = 0.3;
const HIGHEST_BALL = 15;
/** Moving a ball further than this to make it fit is worth mentioning (m). */
const NOTABLE_SHIFT = 0.01;

/** A ball on the picture. Positions are in picture pixels until the setup is used. */
export interface DraftBall {
  id: number;
  pos: Vec2;
  /** From 0 to 1, or null once the player has placed, numbered or accepted it. */
  confidence: number | null;
}

/** A setup in the physics model's terms, ready for the session. */
export interface TableSetup {
  readonly placements: readonly BallPlacement[];
  readonly config: Partial<PhysicsConfig>;
}

/** Something that has to be put right before the setup can be used. */
export type Problem =
  | { readonly kind: 'no-outline' }
  | { readonly kind: 'bad-outline' }
  | { readonly kind: 'no-cue-ball' }
  | { readonly kind: 'off-table'; readonly id: number }
  | { readonly kind: 'no-room'; readonly id: number };

export interface Conversion {
  readonly setup: TableSetup;
  /** Balls that had to move a little so that none overlap or stick into a cushion. */
  readonly shifted: readonly { readonly id: number; readonly by: number }[];
}

/**
 * The model for a table whose balls have another size. Pockets are scaled with the
 * balls, because a table drawn with large balls is drawn with large pockets too.
 */
export function configForBall(radius: number): Partial<PhysicsConfig> {
  const k = radius / DEFAULT_CONFIG.ballRadius;
  return {
    ballRadius: radius,
    pocketCaptureRadius: DEFAULT_CONFIG.pocketCaptureRadius * k,
    cornerMouth: DEFAULT_CONFIG.cornerMouth * k,
    sideMouth: DEFAULT_CONFIG.sideMouth * k,
    cornerShelf: DEFAULT_CONFIG.cornerShelf * k,
    sideShelf: DEFAULT_CONFIG.sideShelf * k,
  };
}

/**
 * Pushes overlapping balls apart by equal amounts. Without this, a ball in the middle
 * of a tight rack that is seen a millimetre off would have to leave the rack to fit.
 */
function separate(world: World): void {
  const gap = 2 * world.config.ballRadius + 2e-6;
  const { balls } = world;
  for (let pass = 0; pass < 200; pass++) {
    let deepest = 0;
    balls.forEach((a, i) => {
      for (const b of balls.slice(i + 1)) {
        const apart = distance(a.pos, b.pos);
        // Balls at one spot are the same ball found twice, which only the player can settle.
        if (apart >= gap || apart < gap / 4) continue;
        const push = (gap - apart) / 2 / apart;
        const away = { x: b.pos.x - a.pos.x, y: b.pos.y - a.pos.y };
        a.pos = offset(a.pos, away, -push);
        b.pos = offset(b.pos, away, push);
        deepest = Math.max(deepest, gap - apart);
      }
    });
    if (deepest < 1e-6) return;
  }
}

/** Where to start the outline if no table was found: a table shape in the middle. */
function defaultOutline({ width, height }: Picture): Corners {
  const halfWidth = Math.min(width * 0.4, height * 0.8);
  const [cx, cy] = [width / 2, height / 2];
  const [dx, dy] = [halfWidth, halfWidth / 2];
  return [
    { x: cx - dx, y: cy + dy },
    { x: cx + dx, y: cy + dy },
    { x: cx + dx, y: cy - dy },
    { x: cx - dx, y: cy - dy },
  ];
}

/**
 * What was found in one picture, for the player to correct. Nothing here reaches
 * the simulation until `convert` succeeds and the player accepts the result.
 */
export class Draft {
  corners: Corners;
  /** From 0 to 1, or null once the player has moved the outline. */
  outlineConfidence: number | null = 0;
  pockets: readonly PocketGuess[] = [];
  balls: DraftBall[] = [];
  /** Ball radius measured in the picture (m), or null if there was nothing to measure. */
  picturedRadius: number | null = null;
  /** Use the measured ball size rather than a standard one. */
  usePicturedSize = false;

  constructor(readonly picture: Picture) {
    this.corners = defaultOutline(picture);
    const table = findTable(picture);
    if (!table || table.confidence < PLAUSIBLE_TABLE) return;
    this.corners = table.corners;
    this.outlineConfidence = table.confidence;
    this.pockets = table.pockets;
    this.findBalls();
  }

  /** True if the outline is still only a starting shape, not something seen or set. */
  get outlineMissing(): boolean {
    return this.outlineConfidence === 0;
  }

  /** Looks for balls inside the outline, replacing all the current ones. */
  findBalls(): void {
    const { balls, radius } = findBalls(this.picture, this.corners);
    this.balls = balls.map(({ id, pos, confidence }) => ({ id, pos, confidence }));
    this.picturedRadius = radius;
    this.usePicturedSize = radius !== null;
  }

  /** Checks for dark holes where the outline puts the pockets. */
  checkPockets(): void {
    this.pockets = findPockets(this.picture, this.corners);
  }

  private inPicture({ x, y }: Vec2): Vec2 {
    const clampTo = (value: number, max: number) => Math.min(max, Math.max(0, value));
    return { x: clampTo(x, this.picture.width), y: clampTo(y, this.picture.height) };
  }

  /** Moves a corner. Returns false if that would not leave a table shape. */
  moveCorner(index: number, to: Vec2): boolean {
    const corners = this.corners.map((corner, i) =>
      i === index ? this.inPicture(to) : corner,
    ) as unknown as Corners;
    if (!mapTable(corners)) return false;
    this.corners = corners;
    this.outlineConfidence = null;
    return true;
  }

  /** Swaps which sides of the outline are the long rails. */
  turn(): void {
    this.corners = turnOutline(this.corners);
    this.outlineConfidence = null;
    this.checkPockets();
  }

  moveBall(ball: DraftBall, to: Vec2): void {
    ball.pos = this.inPicture(to);
    ball.confidence = null;
  }

  /** Records that the player has checked a ball and found it right. */
  accept(ball: DraftBall): void {
    ball.confidence = null;
  }

  /** Gives a ball a number. If another ball has it, the two swap. */
  renumber(ball: DraftBall, id: number): void {
    const other = this.balls.find((candidate) => candidate !== ball && candidate.id === id);
    if (other) {
      other.id = ball.id;
      // The player chose this ball's number, not the other one's.
      if (other.confidence !== null) other.confidence = Math.min(other.confidence, SURE - 0.01);
    }
    ball.id = id;
    ball.confidence = null;
  }

  /** Adds a ball with the first free number, the cue ball first. Returns null if all are used. */
  addBall(at: Vec2): DraftBall | null {
    const used = new Set(this.balls.map(({ id }) => id));
    for (let id = CUE_BALL_ID; id <= HIGHEST_BALL; id++) {
      if (used.has(id)) continue;
      const ball: DraftBall = { id, pos: this.inPicture(at), confidence: null };
      this.balls.push(ball);
      return ball;
    }
    return null;
  }

  removeBall(ball: DraftBall): void {
    this.balls = this.balls.filter((other) => other !== ball);
  }

  /** Balls the player has not touched and the detector was unsure about. */
  get unsureBalls(): readonly DraftBall[] {
    return this.balls.filter(({ confidence }) => confidence !== null && confidence < SURE);
  }

  get isOutlineUnsure(): boolean {
    return this.outlineConfidence !== null && this.outlineConfidence < SURE;
  }

  /** Radius of a ball around a table position, in picture pixels. */
  ballPixels(at: Vec2): number {
    const mapping = mapTable(this.corners);
    return mapping ? this.modelRadius * mapping.scaleAt(mapping.toTable(at)) : 8;
  }

  private get modelRadius(): number {
    return (this.usePicturedSize && this.picturedRadius) || DEFAULT_CONFIG.ballRadius;
  }

  /**
   * Converts the draft from picture pixels to a table setup in metres, or says what
   * stands in the way. Balls that touch a cushion or each other in the picture can
   * overlap slightly, so they are moved apart and into the nearest place where they fit.
   */
  convert(): Conversion | { readonly problems: readonly Problem[] } {
    if (this.outlineMissing) return { problems: [{ kind: 'no-outline' }] };
    const mapping = mapTable(this.corners);
    if (!mapping) return { problems: [{ kind: 'bad-outline' }] };

    const radius = this.modelRadius;
    const config = this.usePicturedSize && this.picturedRadius ? configForBall(radius) : {};
    const problems: Problem[] = [];
    if (!this.balls.some(({ id }) => id === CUE_BALL_ID)) problems.push({ kind: 'no-cue-ball' });

    const seen = [...this.balls]
      .sort((a, b) => a.id - b.id)
      .map(({ id, pos }) => ({ id, ...mapping.toTable(pos) }));
    const world = createWorld(seen, config);
    const { tableLength, tableWidth } = world.config;
    for (const { id, x, y } of seen) {
      const outside = Math.max(-x, x - tableLength, -y, y - tableWidth);
      if (!(outside < radius / 2)) problems.push({ kind: 'off-table', id });
    }
    if (problems.length > 0) return { problems };

    separate(world);
    const shifted: { id: number; by: number }[] = [];
    for (const { id, x, y } of seen) {
      const legal = nearestLegalPlacement(world, id, findBall(world, id)!.pos);
      const by = legal ? distance(legal, { x, y }) : Infinity;
      if (!legal || by > 2 * radius) {
        problems.push({ kind: 'no-room', id });
        continue;
      }
      findBall(world, id)!.pos = legal;
      if (by > NOTABLE_SHIFT) shifted.push({ id, by });
    }
    if (problems.length > 0) return { problems };
    const placements = world.balls.map(({ id, pos }) => ({ id, x: pos.x, y: pos.y }));
    return { setup: { placements, config }, shifted };
  }
}
