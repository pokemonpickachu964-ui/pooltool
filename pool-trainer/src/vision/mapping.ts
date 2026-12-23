import { DEFAULT_CONFIG, type PhysicsConfig } from '../physics/config';
import type { Vec2 } from '../physics/vec';

/** The size of the playing surface is all the mapping needs from the physics. */
export type TableSize = Pick<PhysicsConfig, 'tableLength' | 'tableWidth'>;

/**
 * Corners of the playing surface in the picture, cushion nose to cushion nose. In
 * order they stand for the table's bottom-head, bottom-foot, top-foot and top-head
 * corners, which run counter-clockwise as you look at the picture.
 */
export type Corners = readonly [Vec2, Vec2, Vec2, Vec2];

/** Converts between picture pixels (y down) and table metres (y up). */
export interface TableMapping {
  toTable(point: Vec2): Vec2;
  toPicture(point: Vec2): Vec2;
  /** Pixels per metre around a point given in table metres. */
  scaleAt(point: Vec2): number;
}

/** Smallest table worth reading, as the area of its outline (px²). */
const MIN_AREA = 80 * 40;

/** A 3 × 3 projective transform, row by row. */
type Homography = readonly number[];

/** Solves a square system in place. Returns null if it has no single solution. */
function solve(rows: number[][]): number[] | null {
  const n = rows.length;
  for (let column = 0; column < n; column++) {
    let pivot = column;
    for (let row = column + 1; row < n; row++) {
      if (Math.abs(rows[row]![column]!) > Math.abs(rows[pivot]![column]!)) pivot = row;
    }
    if (!(Math.abs(rows[pivot]![column]!) > 1e-12)) return null;
    [rows[column], rows[pivot]] = [rows[pivot]!, rows[column]!];
    const lead = rows[column]!;
    for (let row = 0; row < n; row++) {
      if (row === column) continue;
      const factor = rows[row]![column]! / lead[column]!;
      for (let k = column; k <= n; k++) rows[row]![k]! -= factor * lead[k]!;
    }
  }
  return rows.map((row, i) => row[n]! / row[i]!);
}

function invert(h: Homography): number[] {
  const [a, b, c, d, e, f, g, i, j] = h as number[] as [
    number, number, number, number, number, number, number, number, number,
  ];
  return [
    e * j - f * i, c * i - b * j, b * f - c * e,
    f * g - d * j, a * j - c * g, c * d - a * f,
    d * i - e * g, b * g - a * i, a * e - b * d,
  ];
}

const apply = (h: Homography, { x, y }: Vec2): Vec2 => {
  const w = h[6]! * x + h[7]! * y + h[8]!;
  return {
    x: (h[0]! * x + h[1]! * y + h[2]!) / w,
    y: (h[3]! * x + h[4]! * y + h[5]!) / w,
  };
};

/** The projective transform that carries four points onto four others, or null if none does. */
function fitHomography(from: Corners, to: Corners): number[] | null {
  // Two equations per point, for the first eight entries. The ninth is fixed at 1.
  const rows = from.flatMap(({ x, y }, i) => {
    const q = to[i]!;
    return [
      [x, y, 1, 0, 0, 0, -q.x * x, -q.x * y, q.x],
      [0, 0, 0, x, y, 1, -q.y * x, -q.y * y, q.y],
    ];
  });
  const solution = solve(rows);
  return solution && [...solution, 1];
}

const cornersOf = ({ tableLength: L, tableWidth: W }: TableSize): Corners => [
  { x: 0, y: 0 },
  { x: L, y: 0 },
  { x: L, y: W },
  { x: 0, y: W },
];

/** Signed area, positive when the corners run counter-clockwise as seen in the picture. */
function area(corners: Corners): number {
  let twice = 0;
  corners.forEach((p, i) => {
    const q = corners[(i + 1) % 4]!;
    twice -= p.x * q.y - q.x * p.y;
  });
  return twice / 2;
}

/** True if the corners make a table-like shape: no crossed or inward-bent sides. */
export function isUsableOutline(corners: Corners): boolean {
  const turnsLeft = corners.every((p, i) => {
    const q = corners[(i + 1) % 4]!;
    const r = corners[(i + 2) % 4]!;
    return -((q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x)) > 1;
  });
  return turnsLeft && area(corners) >= MIN_AREA;
}

/** Maps the outlined area onto the playing surface, or returns null if it cannot be one. */
export function mapTable(corners: Corners, size: TableSize = DEFAULT_CONFIG): TableMapping | null {
  if (!isUsableOutline(corners)) return null;
  const toPicture = fitHomography(cornersOf(size), corners);
  if (!toPicture) return null;
  const toTable = invert(toPicture);
  const [a, b, c, d, e, f, g, h, i] = toPicture as [
    number, number, number, number, number, number, number, number, number,
  ];
  const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return {
    toTable: (point) => apply(toTable, point),
    toPicture: (point) => apply(toPicture, point),
    // Square root of how much the transform stretches areas here.
    scaleAt: ({ x, y }) => Math.sqrt(Math.abs(determinant / (g * x + h * y + i) ** 3)),
  };
}

/** True if the table's long axis runs up the picture rather than across it. */
export function isUpright([a, b, c, d]: Corners): boolean {
  const across = b.x + c.x - a.x - d.x;
  const down = b.y + c.y - a.y - d.y;
  return Math.abs(down) > Math.abs(across);
}

/**
 * Swaps which way the long axis runs. The head rail stays on the left or at the
 * bottom, as on the practice table. The other two ways round are the same table
 * turned by half a circle, so they would not change any result.
 */
export function turnOutline(corners: Corners): Corners {
  const [a, b, c, d] = corners;
  return isUpright(corners) ? [d, a, b, c] : [b, c, d, a];
}
