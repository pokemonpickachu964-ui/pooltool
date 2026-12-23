import type { PhysicsConfig } from '../physics/config';
import type { Pocket, Table } from '../physics/table';
import type { Vec2 } from '../physics/vec';
import { isUpright, mapTable, type Corners } from '../vision/mapping';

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

/** A rectangle of picture pixels. */
export interface Region {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Shows part of a picture as large as it fits. Both directions of the conversion. */
export interface PictureFit {
  /** CSS pixels per picture pixel. */
  readonly scale: number;
  toScreen(point: Vec2): Vec2;
  toPicture(point: Vec2): Vec2;
}

export function fitPicture(region: Region, width: number, height: number): PictureFit {
  const scale = Math.max(1e-6, Math.min(width / region.width, height / region.height));
  const dx = (width - region.width * scale) / 2 - region.x * scale;
  const dy = (height - region.height * scale) / 2 - region.y * scale;
  return {
    scale,
    toScreen: ({ x, y }) => ({ x: x * scale + dx, y: y * scale + dy }),
    toPicture: ({ x, y }) => ({ x: (x - dx) / scale, y: (y - dy) / scale }),
  };
}

/** The part of a picture that shows an outlined table with its rails. */
export function regionAround(
  corners: Corners,
  picture: { readonly width: number; readonly height: number },
): Region {
  const xs = corners.map(({ x }) => x);
  const ys = corners.map(({ y }) => y);
  const [minX, maxX, minY, maxY] = [
    Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys),
  ];
  const margin = Math.min(maxX - minX, maxY - minY) * 0.14;
  const x = Math.max(0, minX - margin);
  const y = Math.max(0, minY - margin);
  return {
    x,
    y,
    width: Math.max(1, Math.min(picture.width, maxX + margin) - x),
    height: Math.max(1, Math.min(picture.height, maxY + margin) - y),
  };
}

/** Lays the table over a picture of one, so results are drawn where the picture shows them. */
export function createPictureViewport(
  width: number,
  height: number,
  config: PhysicsConfig,
  corners: Corners,
  picture: { readonly width: number; readonly height: number },
): Viewport {
  const mapping = mapTable(corners, config);
  if (!mapping) throw new Error('The outline is not a table shape.');
  const fit = fitPicture(regionAround(corners, picture), width, height);
  const middle = { x: config.tableLength / 2, y: config.tableWidth / 2 };
  const scale = fit.scale * mapping.scaleAt(middle);
  return {
    width,
    height,
    scale,
    ballRadius: config.ballRadius * scale,
    portrait: isUpright(corners),
    toScreen: (point) => fit.toScreen(mapping.toPicture(point)),
    toTable: (point) => mapping.toTable(fit.toPicture(point)),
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
