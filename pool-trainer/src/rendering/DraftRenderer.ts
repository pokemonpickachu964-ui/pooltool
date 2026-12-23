import { DEFAULT_CONFIG } from '../physics/config';
import { buildTable } from '../physics/table';
import type { Vec2 } from '../physics/vec';
import { CUE_BALL_ID } from '../physics/World';
import { SURE, type Draft, type DraftBall } from '../vision/draft';
import { mapTable } from '../vision/mapping';
import { fitPicture, type PictureFit, type Region } from './geometry';

const OUTLINE = '#ffffff';
const SEEN = '#7be0a0';
const UNSURE = '#ffb03a';
const INK = '#10181a';

const TABLE = buildTable(DEFAULT_CONFIG);

/** What is selected for editing: a corner of the outline, by index, or a ball. */
export type Selection = number | DraftBall | null;

/** Draws a captured picture with everything found in it, for the player to check. */
export class DraftRenderer {
  fit: PictureFit = fitPicture({ x: 0, y: 0, width: 1, height: 1 }, 1, 1);
  private readonly ctx: CanvasRenderingContext2D;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser does not support the 2D canvas.');
    this.ctx = ctx;
  }

  /** Draws everything afresh, following the size the page gives the canvas. */
  render(draft: Draft, image: HTMLCanvasElement, region: Region, selected: Selection): void {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (width === 0 || height === 0) return;
    const ratio = window.devicePixelRatio;
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    this.fit = fitPicture(region, width, height);
    const { ctx, fit } = this;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const origin = fit.toScreen({ x: 0, y: 0 });
    ctx.drawImage(image, origin.x, origin.y, image.width * fit.scale, image.height * fit.scale);

    this.drawOutline(draft);
    this.drawPockets(draft);
    for (const ball of draft.balls) this.drawBall(draft, ball, ball === selected);
    draft.corners.forEach((corner, i) => this.drawHandle(fit.toScreen(corner), i === selected));
  }

  /** Strokes the current path over a dark line, so it shows on any picture. */
  private stroke(color: string, width: number, dash: readonly number[] = []): void {
    const { ctx } = this;
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgb(0 0 0 / 0.6)';
    ctx.lineWidth = width + 2;
    ctx.stroke();
    ctx.setLineDash([...dash]);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private circle({ x, y }: Vec2, radius: number): void {
    this.ctx.beginPath();
    this.ctx.arc(x, y, Math.max(1, radius), 0, Math.PI * 2);
  }

  private drawOutline({ corners, isOutlineUnsure }: Draft): void {
    const { ctx, fit } = this;
    ctx.beginPath();
    for (const corner of corners) {
      const p = fit.toScreen(corner);
      ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    this.stroke(isOutlineUnsure ? UNSURE : OUTLINE, 1.5, isOutlineUnsure ? [7, 5] : []);
  }

  /** Pockets are drawn where the outline puts them, because that is what the shot will use. */
  private drawPockets({ corners, pockets }: Draft): void {
    const mapping = mapTable(corners);
    if (!mapping) return;
    for (const { id, center, captureRadius } of TABLE.pockets) {
      const seen = pockets.find((pocket) => pocket.id === id);
      const sure = seen !== undefined && seen.confidence >= SURE - 0.15;
      this.circle(
        this.fit.toScreen(mapping.toPicture(center)),
        captureRadius * mapping.scaleAt(center) * this.fit.scale,
      );
      this.stroke(sure ? SEEN : UNSURE, 1.5, sure ? [] : [4, 4]);
    }
  }

  private drawHandle({ x, y }: Vec2, selected: boolean): void {
    const { ctx } = this;
    const half = selected ? 8 : 6;
    ctx.beginPath();
    ctx.rect(x - half, y - half, half * 2, half * 2);
    ctx.fillStyle = selected ? OUTLINE : 'rgb(255 255 255 / 0.35)';
    ctx.fill();
    this.stroke(OUTLINE, 2);
  }

  private drawBall(draft: Draft, ball: DraftBall, selected: boolean): void {
    const { ctx, fit } = this;
    const at = fit.toScreen(ball.pos);
    const radius = draft.ballPixels(ball.pos) * fit.scale;
    const unsure = draft.unsureBalls.includes(ball);
    this.circle(at, radius + 1);
    this.stroke(unsure ? UNSURE : SEEN, selected ? 3 : 1.5, unsure ? [4, 3] : []);
    if (selected) {
      this.circle(at, radius + 6);
      this.stroke(OUTLINE, 1.5);
      // The exact middle, for lining the ball up.
      this.circle(at, 1.5);
      ctx.fillStyle = OUTLINE;
      ctx.fill();
    }

    // The number sits beside the ball, so the ball itself can be compared with it.
    const text = `${ball.id === CUE_BALL_ID ? 'Cue' : ball.id}${unsure ? '?' : ''}`;
    ctx.font = '700 12px Archivo, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const width = ctx.measureText(text).width + 8;
    const left = at.x + radius + 4;
    const top = at.y - radius - 10;
    ctx.beginPath();
    ctx.roundRect(left, top, width, 16, 4);
    ctx.fillStyle = unsure ? UNSURE : OUTLINE;
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.fillText(text, left + 4, top + 8.5);
  }
}
