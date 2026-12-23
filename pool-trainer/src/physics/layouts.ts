import { DEFAULT_CONFIG } from './config';
import type { Vec2 } from './vec';
import { CUE_BALL_ID, type BallPlacement } from './World';

const { tableLength: L, tableWidth: W, ballRadius: R } = DEFAULT_CONFIG;

export const HEAD_SPOT: Vec2 = { x: L / 4, y: W / 2 };
export const FOOT_SPOT: Vec2 = { x: (L * 3) / 4, y: W / 2 };

/** Racked balls sit this far apart (m). Real racks are never perfectly tight either. */
const RACK_GAP = 0.0001;

/** Row by row from the apex: 8 in the middle, one solid and one stripe in the back corners. */
const RACK_ROWS = [[1], [9, 2], [3, 8, 10], [11, 4, 12, 5], [6, 13, 14, 7, 15]];

function rack(): BallPlacement[] {
  const spacing = 2 * R + RACK_GAP;
  return RACK_ROWS.flatMap((row, depth) =>
    row.map((id, i) => ({
      id,
      x: FOOT_SPOT.x + depth * spacing * (Math.sqrt(3) / 2),
      y: FOOT_SPOT.y + (i - (row.length - 1) / 2) * spacing,
    })),
  );
}

export interface Layout {
  readonly id: string;
  readonly name: string;
  readonly balls: readonly BallPlacement[];
}

const cueBall: BallPlacement = { id: CUE_BALL_ID, ...HEAD_SPOT };

export const LAYOUTS = [
  { id: 'rack', name: 'Full rack', balls: [cueBall, ...rack()] },
  {
    id: 'spread',
    name: 'Five spread balls',
    balls: [
      cueBall,
      { id: 1, x: 1.42, y: 0.34 },
      { id: 2, x: 2.05, y: 0.98 },
      { id: 3, x: 0.52, y: 1.02 },
      { id: 9, x: 1.98, y: 0.3 },
      { id: 10, x: 1.12, y: 0.92 },
    ],
  },
  { id: 'single', name: 'Single ball', balls: [cueBall, { id: 1, ...FOOT_SPOT }] },
] as const satisfies readonly Layout[];

export type LayoutId = (typeof LAYOUTS)[number]['id'];
