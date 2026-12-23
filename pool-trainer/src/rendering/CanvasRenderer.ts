import type { PhysicsConfig } from '../physics/config';
import { FOOT_SPOT, HEAD_SPOT } from '../physics/layouts';
import type { BallPath, ShotPrediction } from '../physics/prediction';
import type { Table } from '../physics/table';
import type { Vec2 } from '../physics/vec';
import { CUE_BALL_ID } from '../physics/World';
import { drawBall } from './balls';
import type { Corners } from '../vision/mapping';
import {
  createPictureViewport,
  createViewport,
  distanceToBounds,
  fitPicture,
  RAIL_WIDTH,
  regionAround,
  type Viewport,
} from './geometry';

const CLOTH = '#2a6e72';
const CUSHION = '#1f575b';
const CUSHION_NOSE = '#4b8d90';
const RAIL = '#4a2a20';
const RAIL_EDGE = '#341c15';
const SIGHT = '#e9dfcf';
const POCKET = '#0e1112';
const CHALK = '#6fa8e6';
const FERRULE = '#f7f4ec';

const TARGET = '#ffd35c';
const WARNING = '#ff8370';

/** Each role has its own line pattern, so paths can be told apart without colour. */
const PATH_STYLES = {
  cue: { color: '#ffffff', dash: [], width: 2 },
  target: { color: TARGET, dash: [9, 5], width: 2 },
  other: { color: '#cfe6e4', dash: [1, 5], width: 2 },
} as const;

const DROP_MS = 200;
const CUE_LENGTH = 1.47;

export interface Scene {
  readonly balls: readonly { readonly id: number; readonly pos: Vec2 }[];
  /** Predicted shots, the intended one first. Empty if there is nothing to show. */
  readonly shots: readonly ShotPrediction[];
  readonly targetId: number | null;
  readonly pocketId: string | null;
  /** Where the cue ball has to be to pot the target, or null. */
  readonly ghost: Vec2 | null;
  /** Cue direction, or null while there is nothing to aim. */
  readonly aim: {
    readonly from: Vec2;
    readonly degrees: number;
    readonly speed: number;
    /** Tip offset to the player's right, as a share of the ball radius. */
    readonly side: number;
  } | null;
  /** Ball under the pointer or being dragged. */
  readonly highlightId: number | null;
  /** True if the balls have moved since the picture on show was taken. */
  readonly pictureIsOld: boolean;
  /** Where ball centres may go. Shown only during a drag. */
  readonly region: { minX: number; maxX: number; minY: number; maxY: number } | null;
}

/** A captured picture and where the table is in it. */
export interface TablePicture {
  readonly image: HTMLCanvasElement;
  readonly corners: Corners;
}

interface Drop {
  readonly id: number;
  readonly from: Vec2;
  readonly to: Vec2;
  readonly start: number;
}

/**
 * Draws the practice table, or the same table laid over a captured picture. Reads
 * simulation state and never changes it.
 */
export class CanvasRenderer {
  viewport: Viewport;
  private readonly ctx: CanvasRenderingContext2D;
  /** The table itself, redrawn only when the canvas size changes. */
  private readonly backdrop = document.createElement('canvas');
  private drops: Drop[] = [];
  private picture: TablePicture | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private config: PhysicsConfig,
    private table: Table,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser does not support the 2D canvas.');
    this.ctx = ctx;
    this.viewport = createViewport(1, 1, config, 0);
  }

  /** Changes what is drawn. Call `resize` afterwards to lay it out. */
  show(config: PhysicsConfig, table: Table, picture: TablePicture | null): void {
    this.config = config;
    this.table = table;
    this.picture = picture;
    this.drops = [];
  }

  resize(width: number, height: number, pixelRatio: number): void {
    for (const target of [this.canvas, this.backdrop]) {
      target.width = Math.round(width * pixelRatio);
      target.height = Math.round(height * pixelRatio);
      target.getContext('2d')!.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    }
    const { picture } = this;
    const backdrop = this.backdrop.getContext('2d')!;
    if (picture) {
      const { image, corners } = picture;
      this.viewport = createPictureViewport(width, height, this.config, corners, image);
      const region = regionAround(corners, image);
      const { scale, toScreen } = fitPicture(region, width, height);
      const at = toScreen(region);
      backdrop.clearRect(0, 0, width, height);
      backdrop.drawImage(
        image,
        region.x, region.y, region.width, region.height,
        at.x, at.y, region.width * scale, region.height * scale,
      );
    } else {
      this.viewport = createViewport(width, height, this.config, width < 640 ? 8 : 20);
      this.drawTable(backdrop);
    }
  }

  startDrop(id: number, from: Vec2, pocketId: string, now: number): void {
    const pocket = this.table.pockets.find((p) => p.id === pocketId);
    if (pocket) this.drops.push({ id, from, to: pocket.center, start: now });
  }

  clearDrops(): void {
    this.drops = [];
  }

  /** Returns true while an animation needs further frames. */
  render(scene: Scene, now: number): boolean {
    const { ctx, viewport } = this;
    const { width, height, ballRadius } = viewport;
    ctx.clearRect(0, 0, width, height);
    // Balls in an old picture are faded, so they are not taken for the ones in play.
    ctx.globalAlpha = this.picture && scene.pictureIsOld ? 0.35 : 1;
    ctx.drawImage(this.backdrop, 0, 0, width, height);
    ctx.globalAlpha = 1;

    this.drops = this.drops.filter((drop) => now - drop.start < DROP_MS);
    for (const drop of this.drops) this.drawDrop(drop, now);

    if (scene.region) this.drawRegion(scene.region);
    this.drawPocketMarks(scene);
    if (scene.shots.length > 0) this.drawForecast(scene);
    else if (scene.aim) this.drawAimLine(scene.aim);
    if (scene.ghost) this.ring(scene.ghost, TARGET, [4, 3]);

    const balls = scene.balls.map(({ id, pos }) => ({ id, at: viewport.toScreen(pos) }));
    ctx.fillStyle = 'rgb(0 0 0 / 0.26)';
    for (const { at } of balls) {
      ctx.beginPath();
      ctx.arc(at.x + ballRadius * 0.14, at.y + ballRadius * 0.24, ballRadius, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const { id, at } of balls) {
      drawBall(ctx, id, at, ballRadius);
      if (id !== scene.highlightId && id !== scene.targetId) continue;
      ctx.beginPath();
      ctx.arc(at.x, at.y, ballRadius + 3, 0, Math.PI * 2);
      ctx.strokeStyle = id === scene.highlightId ? '#fff' : TARGET;
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    if (scene.aim) this.drawCue(scene.aim);
    return this.drops.length > 0;
  }

  private drawTable(ctx: CanvasRenderingContext2D): void {
    const { viewport, config, table } = this;
    const { width, height, scale } = viewport;
    const { tableLength: L, tableWidth: W, cushionDepth } = config;
    ctx.clearRect(0, 0, width, height);

    /** Screen rectangle for the playing surface grown by `margin` metres. */
    const grown = (margin: number): [number, number, number, number] => {
      const p = viewport.toScreen({ x: -margin, y: -margin });
      const q = viewport.toScreen({ x: L + margin, y: W + margin });
      return [
        Math.min(p.x, q.x),
        Math.min(p.y, q.y),
        Math.abs(p.x - q.x),
        Math.abs(p.y - q.y),
      ];
    };
    const dot = (at: Vec2, r: number, color: string): void => {
      const p = viewport.toScreen(at);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    };

    // Rails.
    ctx.save();
    ctx.shadowColor = 'rgb(20 30 30 / 0.35)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
    ctx.beginPath();
    ctx.roundRect(...grown(cushionDepth + RAIL_WIDTH), 0.07 * scale);
    ctx.fillStyle = RAIL_EDGE;
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.roundRect(...grown(cushionDepth + RAIL_WIDTH - 0.008), 0.062 * scale);
    ctx.fillStyle = RAIL;
    ctx.fill();

    // Cloth, lit from above the middle of the table.
    const [x, y, w, h] = grown(cushionDepth);
    ctx.fillStyle = CLOTH;
    ctx.fillRect(x, y, w, h);
    const light = ctx.createRadialGradient(
      x + w / 2, y + h / 2, 0,
      x + w / 2, y + h / 2, Math.hypot(w, h) / 2,
    );
    light.addColorStop(0, 'rgb(255 255 255 / 0.09)');
    light.addColorStop(1, 'rgb(0 0 0 / 0.14)');
    ctx.fillStyle = light;
    ctx.fillRect(x, y, w, h);

    // Head string and spots.
    const top = viewport.toScreen({ x: HEAD_SPOT.x, y: W });
    const bottom = viewport.toScreen({ x: HEAD_SPOT.x, y: 0 });
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(bottom.x, bottom.y);
    ctx.strokeStyle = 'rgb(255 255 255 / 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();
    dot(FOOT_SPOT, Math.max(1.5, 0.006 * scale), 'rgb(255 255 255 / 0.4)');

    for (const { outline } of table.cushions) {
      const points = outline.map((p) => viewport.toScreen(p));
      ctx.beginPath();
      points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = CUSHION;
      ctx.fill();
      ctx.beginPath();
      points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.strokeStyle = CUSHION_NOSE;
      ctx.lineWidth = Math.max(1, 0.004 * scale);
      ctx.stroke();
    }

    // Drawn at the capture radius, so what looks like the hole is the hole.
    for (const pocket of table.pockets) {
      dot(pocket.center, (pocket.captureRadius + 0.007) * scale, RAIL_EDGE);
      dot(pocket.center, pocket.captureRadius * scale, POCKET);
    }

    // Sights divide the long rails into eighths and the short rails into quarters.
    const inset = cushionDepth + RAIL_WIDTH / 2;
    const sight = Math.max(1.5, 0.008 * scale);
    for (const i of [1, 2, 3, 5, 6, 7]) {
      dot({ x: (L * i) / 8, y: -inset }, sight, SIGHT);
      dot({ x: (L * i) / 8, y: W + inset }, sight, SIGHT);
    }
    for (const i of [1, 2, 3]) {
      dot({ x: -inset, y: (W * i) / 4 }, sight, SIGHT);
      dot({ x: L + inset, y: (W * i) / 4 }, sight, SIGHT);
    }
  }

  /** Outline the size of a ball. */
  private ring(at: Vec2, color: string, dash: readonly number[] = []): void {
    const { ctx, viewport } = this;
    const p = viewport.toScreen(at);
    ctx.beginPath();
    ctx.arc(p.x, p.y, viewport.ballRadius - 0.75, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([...dash]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private drawPocketMarks({ shots, pocketId }: Scene): void {
    const { ctx, viewport } = this;
    const scratched = new Set(
      shots.flatMap((shot) => shot.paths.filter((path) => path.ballId === CUE_BALL_ID)).map(
        (path) => path.pocketId,
      ),
    );
    for (const { id, center, captureRadius } of this.table.pockets) {
      const p = viewport.toScreen(center);
      const mark = (gap: number, color: string): void => {
        ctx.beginPath();
        ctx.arc(p.x, p.y, captureRadius * viewport.scale + gap, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        ctx.stroke();
      };
      if (id === pocketId) mark(2, TARGET);
      if (scratched.has(id)) mark(-3, WARNING);
    }
  }

  /**
   * Draws every simulated shot. The nearby ones are faint, so together they show
   * how far the result could drift, and the intended one is drawn over them.
   */
  private drawForecast({ shots, targetId }: Scene): void {
    const { ctx, viewport } = this;
    const [intended, ...nearby] = shots;
    if (!intended) return;
    // Until a target is chosen, treat the first ball hit as the target.
    const target = targetId ?? intended.firstContact?.ballId;
    const styleOf = ({ ballId }: BallPath) =>
      PATH_STYLES[ballId === CUE_BALL_ID ? 'cue' : ballId === target ? 'target' : 'other'];
    const trace = (path: BallPath): void => {
      ctx.beginPath();
      path.points.forEach((point, i) => {
        const p = viewport.toScreen(point);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
    };

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const path of nearby.flatMap((shot) => shot.paths)) {
      const { color } = styleOf(path);
      const isOther = color === PATH_STYLES.other.color;
      const end = viewport.toScreen(path.points.at(-1)!);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.globalAlpha = isOther ? 0.1 : 0.22;
      trace(path);
      ctx.beginPath();
      ctx.arc(end.x, end.y, 2, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.globalAlpha = isOther ? 0.35 : 0.7;
      ctx.fill();
    }
    for (const path of intended.paths) {
      const { color, dash, width } = styleOf(path);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.globalAlpha = 0.85;
      ctx.setLineDash([...dash]);
      trace(path);
    }
    ctx.restore();

    // Where each ball ends up, numbered like the ball itself.
    for (const path of intended.paths) {
      const pocket = this.table.pockets.find(({ id }) => id === path.pocketId);
      const end = pocket?.center ?? path.points.at(-1)!;
      ctx.globalAlpha = 0.6;
      drawBall(ctx, path.ballId, viewport.toScreen(end), viewport.ballRadius);
      ctx.globalAlpha = 1;
      this.ring(end, styleOf(path).color);
    }
    if (intended.firstContact) this.ring(intended.firstContact.cuePos, PATH_STYLES.cue.color);
  }

  private drawDrop(drop: Drop, now: number): void {
    const t = (now - drop.start) / DROP_MS;
    const at = this.viewport.toScreen({
      x: drop.from.x + (drop.to.x - drop.from.x) * t,
      y: drop.from.y + (drop.to.y - drop.from.y) * t,
    });
    this.ctx.globalAlpha = 1 - t;
    drawBall(this.ctx, drop.id, at, this.viewport.ballRadius * (1 - 0.3 * t));
    this.ctx.globalAlpha = 1;
  }

  private drawRegion(region: NonNullable<Scene['region']>): void {
    const { ctx } = this;
    const { minX, maxX, minY, maxY } = region;
    ctx.beginPath();
    for (const [x, y] of [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]] as const) {
      const p = this.viewport.toScreen({ x, y });
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgb(255 255 255 / 0.4)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  /** Shows direction only. Used when predictions are hidden. */
  private drawAimLine({ from, degrees }: NonNullable<Scene['aim']>): void {
    const { ctx, viewport, config } = this;
    const angle = (degrees * Math.PI) / 180;
    const dir = { x: Math.cos(angle), y: Math.sin(angle) };
    const reach = distanceToBounds(from, dir, {
      minX: config.ballRadius,
      maxX: config.tableLength - config.ballRadius,
      minY: config.ballRadius,
      maxY: config.tableWidth - config.ballRadius,
    });
    const start = viewport.toScreen(from);
    const end = viewport.toScreen({ x: from.x + dir.x * reach, y: from.y + dir.y * reach });
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.strokeStyle = 'rgb(255 255 255 / 0.62)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  /** The cue sits behind the ball, drawn back further for faster shots. */
  private drawCue({ from, degrees, speed, side }: NonNullable<Scene['aim']>): void {
    const { ctx, viewport, config } = this;
    const { scale } = viewport;
    const at = viewport.toScreen(from);
    const angle = (degrees * Math.PI) / 180;
    const tip = config.ballRadius + 0.012 + speed * 0.03;
    ctx.save();
    ctx.translate(at.x, at.y);
    // Taken from the screen, because the table may be upright or seen at a slant.
    const ahead = viewport.toScreen({
      x: from.x + Math.cos(angle) * 0.01,
      y: from.y + Math.sin(angle) * 0.01,
    });
    ctx.rotate(Math.atan2(ahead.y - at.y, ahead.x - at.x));
    ctx.scale(scale, scale);
    ctx.translate(0, side * config.ballRadius);
    const taper = (from: number, to: number, color: string): void => {
      const half = (d: number): number => 0.0065 + (0.009 * (d - tip)) / CUE_LENGTH;
      ctx.beginPath();
      ctx.moveTo(-from, -half(from));
      ctx.lineTo(-to, -half(to));
      ctx.lineTo(-to, half(to));
      ctx.lineTo(-from, half(from));
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    };
    ctx.save();
    ctx.shadowColor = 'rgb(0 0 0 / 0.35)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 4;
    taper(tip, tip + CUE_LENGTH, '#dcb984');
    ctx.restore();
    taper(tip + 0.85, tip + CUE_LENGTH, '#2b1a16');
    taper(tip + 0.83, tip + 0.85, SIGHT);
    taper(tip + 0.01, tip + 0.035, FERRULE);
    taper(tip, tip + 0.01, CHALK);
    ctx.restore();
  }
}
