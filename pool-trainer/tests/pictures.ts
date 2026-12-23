import { DEFAULT_CONFIG } from '../src/physics/config';
import { buildTable } from '../src/physics/table';
import type { Vec2 } from '../src/physics/vec';
import { mapTable, type Corners } from '../src/vision/mapping';
import type { Picture } from '../src/vision/picture';
import { seededRandom } from './helpers';

type Rgb = readonly [number, number, number];

const IVORY: Rgb = [244, 241, 232];
/** Paint of balls 1 to 8. Stripes add eight. */
const PAINT: readonly Rgb[] = [
  [234, 185, 31], [36, 86, 184], [207, 58, 44], [106, 58, 156],
  [230, 125, 34], [18, 137, 79], [133, 33, 50], [26, 27, 30],
];

export interface PaintedBall {
  readonly id: number;
  /** Position in table metres. */
  readonly x: number;
  readonly y: number;
}

export interface PictureOptions {
  readonly width?: number;
  readonly height?: number;
  readonly balls?: readonly PaintedBall[];
  readonly ballRadius?: number;
  readonly cloth?: Rgb;
  /** Random change to every channel, up or down (0 to 255). */
  readonly noise?: number;
}

export function plainPicture(width: number, height: number, [r, g, b]: Rgb): Picture {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([r, g, b, 255], i);
  return { width, height, data };
}

/**
 * Paints a simple table seen from above, with its playing surface at `corners`. It
 * is made here so that the right answers are known exactly.
 */
export function paintTable(corners: Corners, options: PictureOptions = {}): Picture {
  const { width = 1000, height = 600, balls = [], cloth = [30, 120, 110], noise = 0 } = options;
  const { ballRadius = DEFAULT_CONFIG.ballRadius } = options;
  const { tableLength: L, tableWidth: W, cushionDepth } = DEFAULT_CONFIG;
  const { pockets } = buildTable(DEFAULT_CONFIG);
  const mapping = mapTable(corners);
  if (!mapping) throw new Error('Bad corners.');
  const random = seededRandom(7);

  const colorAt = (p: Vec2): Rgb => {
    const ball = balls.find(({ x, y }) => Math.hypot(p.x - x, p.y - y) < ballRadius);
    if (ball) {
      if (ball.id === 0) return IVORY;
      const [dx, dy] = [(p.x - ball.x) / ballRadius, (p.y - ball.y) / ballRadius];
      if (Math.hypot(dx, dy) < 0.4) return IVORY;
      return ball.id > 8 && Math.abs(dy) > 0.52 ? IVORY : PAINT[(ball.id - 1) % 8]!;
    }
    if (pockets.some(({ center }) => Math.hypot(p.x - center.x, p.y - center.y) < 0.06)) {
      return [8, 8, 10];
    }
    const outside = Math.max(-p.x, p.x - L, -p.y, p.y - W);
    if (outside <= 0) return cloth;
    if (outside < cushionDepth) return cloth.map((value) => value * 0.7) as unknown as Rgb;
    return outside < cushionDepth + 0.1 ? [92, 58, 40] : [58, 60, 66];
  };

  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Two samples per pixel give edges the softness of a real picture.
      const sum = [0, 0, 0];
      for (const [sx, sy] of [[0.25, 0.25], [0.75, 0.75]] as const) {
        const color = colorAt(mapping.toTable({ x: x + sx, y: y + sy }));
        for (let k = 0; k < 3; k++) sum[k]! += color[k]! / 2;
      }
      const i = (y * width + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = sum[k]! + (random() - 0.5) * 2 * noise;
      data[i + 3] = 255;
    }
  }
  return { width, height, data };
}

/** Straight on, long side across: 2.54 m over 762 px, so 300 px per metre. */
export const LEVEL: Corners = [
  { x: 120, y: 490 },
  { x: 882, y: 490 },
  { x: 882, y: 109 },
  { x: 120, y: 109 },
];

/** Long side up the picture, for a picture 600 wide and 1000 high. */
export const UPRIGHT: Corners = [
  { x: 490, y: 880 },
  { x: 490, y: 118 },
  { x: 109, y: 118 },
  { x: 109, y: 880 },
];

/** A little turned and seen slightly from one side. */
export const SLANTED: Corners = [
  { x: 105, y: 500 },
  { x: 893, y: 478 },
  { x: 858, y: 104 },
  { x: 140, y: 122 },
];
