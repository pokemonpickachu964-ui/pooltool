import type { Vec2 } from '../physics/vec';
import { CUE_BALL_ID } from '../physics/World';

const IVORY = '#f4f1e8';

/** Colours shared by a solid and the stripe eight numbers above it. */
const COLORS = [
  '#eab91f',
  '#2456b8',
  '#cf3a2c',
  '#6a3a9c',
  '#e67d22',
  '#12894f',
  '#852132',
  '#1a1b1e',
];

export const ballColor = (id: number): string =>
  id === CUE_BALL_ID ? IVORY : COLORS[(id - 1) % 8]!;

const COLOR_NAMES = ['yellow', 'blue', 'red', 'purple', 'orange', 'green', 'maroon', 'black'];

export const isStripe = (id: number): boolean => id > 8;

export const ballName = (id: number): string => (id === CUE_BALL_ID ? 'cue ball' : `ball ${id}`);

/** Describes a ball by number and paint, such as "11, red stripe". */
export const ballLabel = (id: number): string =>
  id === CUE_BALL_ID
    ? 'Cue ball'
    : `${id}, ${COLOR_NAMES[(id - 1) % 8]!}${isStripe(id) ? ' stripe' : ''}`;

/** Draws one ball in canvas pixels. The number is what identifies it, not the colour. */
export function drawBall(
  ctx: CanvasRenderingContext2D,
  id: number,
  { x, y }: Vec2,
  radius: number,
): void {
  const disc = (r: number, color: string): void => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };

  if (isStripe(id)) {
    disc(radius, IVORY);
    ctx.save();
    ctx.clip();
    ctx.fillStyle = ballColor(id);
    ctx.fillRect(x - radius, y - radius * 0.62, radius * 2, radius * 1.24);
    ctx.restore();
  } else {
    disc(radius, ballColor(id));
  }

  if (id !== CUE_BALL_ID) {
    disc(radius * 0.56, IVORY);
    ctx.fillStyle = '#1a1b1e';
    ctx.font = `700 ${radius * (id > 9 ? 0.78 : 0.9)}px Archivo, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    // Centre on the digits themselves; font metrics leave room for descenders.
    const { actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent } =
      ctx.measureText(String(id));
    ctx.fillText(String(id), x, y + (ascent - descent) / 2);
  }

  ctx.beginPath();
  ctx.arc(x, y, radius - 0.5, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgb(0 0 0 / 0.28)';
  ctx.lineWidth = 1;
  ctx.stroke();
}
