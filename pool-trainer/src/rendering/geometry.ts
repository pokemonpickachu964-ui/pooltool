import type { PhysicsConfig } from '../physics/config';
import type { Pocket, Table } from '../physics/table';
import type { Vec2 } from '../physics/vec';

/** Width of the wooden rail behind the cushions (m). Decorative only. */
export const RAIL_WIDTH = 0.1;

/** Maps table metres (y up) to canvas CSS pixels (y down) and back. */
export interface Viewport {
  readonly width: number;
  readonly height: number;
  /** CSS pixels per metre. */
  readonly scale: number;
  /** Ball radius in CSS pixels. */
  readonly ballRadius: number;
  /** True when the table is drawn upright, with the foot rail at the top. */
  readonly portrait: boolean;
  toScreen(point: Vec2): Vec2;
  toTable(point: Vec2): Vec2;
}

/** Fits the whole table, rails included, into a canvas. Tall canvases get an upright table. */
export function createViewport(
  width: number,
  height: number,
  config: PhysicsConfig,
  margin: number,
): Viewport {
  const { tableLength: L, tableWidth: W, cushionDepth, ballRadius } = config;
  const border = 2 * (cushionDepth + RAIL_WIDTH);
  const portrait = height > width;
  const [across, up] = portrait ? [W, L] : [L, W];
  const scale = Math.max(
    1,
    Math.min((width - 2 * margin) / (across + border), (height - 2 * margin) / (up + border)),
  );
  const cx = width / 2;
  const cy = height / 2;
  return {
    width,
    height,
    scale,
    ballRadius: ballRadius * scale,
    portrait,
    toScreen: ({ x, y }) =>
      portrait
        ? { x: cx - (y - W / 2) * scale, y: cy - (x - L / 2) * scale }
        : { x: cx + (x - L / 2) * scale, y: cy - (y - W / 2) * scale },
    toTable: ({ x, y }) =>
      portrait
        ? { x: L / 2 - (y - cy) / scale, y: W / 2 - (x - cx) / scale }
        : { x: L / 2 + (x - cx) / scale, y: W / 2 - (y - cy) / scale },
  };
}

/**
 * Names a pocket by where it appears, such as "top left". An upright table turns
 * the pockets with it, so the same pocket has another name there.
 */
export function pocketName(pocket: Pocket, table: Table, portrait: boolean): string {
  const third = (value: number, size: number): -1 | 0 | 1 =>
    value < size / 3 ? -1 : value > (size * 2) / 3 ? 1 : 0;
  const x = third(pocket.center.x, table.length);
  const y = third(pocket.center.y, table.width);
  const [across, up] = portrait ? [-y, x] : [x, y];
  const row = up > 0 ? 'top' : up < 0 ? 'bottom' : 'middle';
  const column = across > 0 ? 'right' : across < 0 ? 'left' : 'middle';
  return `${row} ${column}`;
}

/** Distance from `from` along `direction` to the edge of a rectangle that contains it. */
export function distanceToBounds(
  from: Vec2,
  direction: Vec2,
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
): number {
  const along = (position: number, step: number, min: number, max: number): number =>
    step === 0 ? Infinity : ((step > 0 ? max : min) - position) / step;
  return Math.max(
    0,
    Math.min(
      along(from.x, direction.x, bounds.minX, bounds.maxX),
      along(from.y, direction.y, bounds.minY, bounds.maxY),
    ),
  );
}
