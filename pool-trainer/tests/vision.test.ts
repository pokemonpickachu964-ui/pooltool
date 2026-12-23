import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/physics/config';
import { distance, type Vec2 } from '../src/physics/vec';
import { createPictureViewport, fitPicture, pocketName } from '../src/rendering/geometry';
import { buildTable } from '../src/physics/table';
import { findBalls } from '../src/vision/findBalls';
import { findTable } from '../src/vision/findTable';
import {
  isUpright,
  isUsableOutline,
  mapTable,
  turnOutline,
  type Corners,
} from '../src/vision/mapping';
import { isBlank, shrink } from '../src/vision/picture';
import { LEVEL, paintTable, plainPicture, SLANTED, UPRIGHT, type PaintedBall } from './pictures';

const { tableLength: L, tableWidth: W } = DEFAULT_CONFIG;
const TABLE_CORNERS: readonly Vec2[] = [{ x: 0, y: 0 }, { x: L, y: 0 }, { x: L, y: W }, { x: 0, y: W }];

const expectNear = (actual: Vec2, expected: Vec2, within: number): void => {
  expect(distance(actual, expected)).toBeLessThan(within);
};

describe('coordinate mapping', () => {
  it.each([['level', LEVEL], ['upright', UPRIGHT], ['slanted', SLANTED]])(
    'puts the corners of a %s outline on the corners of the table',
    (_, corners) => {
      const mapping = mapTable(corners)!;
      corners.forEach((corner, i) => {
        expectNear(mapping.toTable(corner), TABLE_CORNERS[i]!, 1e-9);
        expectNear(mapping.toPicture(TABLE_CORNERS[i]!), corner, 1e-6);
      });
    },
  );

  it('converts scale and turns picture y, which points down, into table y, which points up', () => {
    const mapping = mapTable(LEVEL)!;
    // 300 px per metre, measured from the bottom-left corner at (120, 490).
    expectNear(mapping.toTable({ x: 270, y: 340 }), { x: 0.5, y: 0.5 }, 1e-9);
    expect(mapping.scaleAt({ x: 1, y: 0.5 })).toBeCloseTo(300, 6);
  });

  it('keeps the head rail at the bottom of an upright table', () => {
    const mapping = mapTable(UPRIGHT)!;
    // Up the picture is along the table, and left in the picture is up the table.
    expectNear(mapping.toTable({ x: 490, y: 580 }), { x: 1, y: 0 }, 1e-9);
    expectNear(mapping.toTable({ x: 340, y: 880 }), { x: 0, y: 0.5 }, 1e-9);
  });

  it('comes back to the same point from anywhere on a slanted table', () => {
    const mapping = mapTable(SLANTED)!;
    for (let i = 0; i <= 10; i++) {
      for (let j = 0; j <= 10; j++) {
        const point = { x: (L * i) / 10, y: (W * j) / 10 };
        expectNear(mapping.toTable(mapping.toPicture(point)), point, 1e-9);
      }
    }
  });

  it('measures scale on a slanted table to match a small real step', () => {
    const mapping = mapTable(SLANTED)!;
    const at = { x: 2, y: 0.9 };
    const [p, q, r] = [at, { x: at.x + 1e-4, y: at.y }, { x: at.x, y: at.y + 1e-4 }].map(
      mapping.toPicture,
    ) as [Vec2, Vec2, Vec2];
    const area = Math.abs((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
    expect(mapping.scaleAt(at)).toBeCloseTo(Math.sqrt(area) / 1e-4, 1);
  });

  it('refuses outlines that are not table shapes', () => {
    const [a, b, c, d] = LEVEL;
    const crossed: Corners = [a, c, b, d];
    const mirrored: Corners = [d, c, b, a];
    const dented: Corners = [a, b, { x: 300, y: 400 }, d];
    const tiny = LEVEL.map(({ x, y }) => ({ x: x / 20, y: y / 20 })) as unknown as Corners;
    const broken: Corners = [a, b, c, { x: NaN, y: 1 }];
    for (const corners of [crossed, mirrored, dented, tiny, broken]) {
      expect(isUsableOutline(corners)).toBe(false);
      expect(mapTable(corners)).toBeNull();
    }
  });

  it('swaps the long sides and back without mirroring the table', () => {
    const turned = turnOutline(LEVEL);
    expect(isUpright(LEVEL)).toBe(false);
    expect(isUpright(turned)).toBe(true);
    expect(isUsableOutline(turned)).toBe(true);
    expect(turnOutline(turned)).toEqual(LEVEL);
  });

  it('draws and reads the table through a picture without losing position', () => {
    const picture = { width: 1000, height: 600 };
    const viewport = createPictureViewport(800, 500, DEFAULT_CONFIG, SLANTED, picture);
    const point = { x: 1.7, y: 0.3 };
    expectNear(viewport.toTable(viewport.toScreen(point)), point, 1e-9);
    // Everything on the table lands on the canvas.
    for (const corner of TABLE_CORNERS) {
      const { x, y } = viewport.toScreen(corner);
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(800);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(500);
    }
  });

  it('names pockets by where the picture shows them', () => {
    const table = buildTable(DEFAULT_CONFIG);
    const viewport = createPictureViewport(500, 800, DEFAULT_CONFIG, UPRIGHT, { width: 600, height: 1000 });
    expect(viewport.portrait).toBe(true);
    for (const pocket of table.pockets) {
      const at = viewport.toScreen(pocket.center);
      const name = pocketName(pocket, table, viewport.portrait);
      expect(name.endsWith('left')).toBe(at.x < 250);
      expect(name.startsWith('top')).toBe(at.y < 200);
      expect(name.startsWith('bottom')).toBe(at.y > 600);
    }
  });

  it('fits part of a picture into a canvas and back', () => {
    const fit = fitPicture({ x: 100, y: 50, width: 400, height: 200 }, 800, 800);
    expect(fit.scale).toBe(2);
    expect(fit.toScreen({ x: 100, y: 50 })).toEqual({ x: 0, y: 200 });
    expect(fit.toPicture(fit.toScreen({ x: 321, y: 123 }))).toEqual({ x: 321, y: 123 });
  });
});

describe('blank pictures', () => {
  it('recognises plain frames, with or without a little noise or a cursor', () => {
    expect(isBlank(plainPicture(640, 360, [0, 0, 0]))).toBe(true);
    expect(isBlank(plainPicture(640, 360, [255, 255, 255]))).toBe(true);
    expect(isBlank({ width: 0, height: 0, data: new Uint8ClampedArray() })).toBe(true);
    const withCursor = plainPicture(640, 360, [12, 12, 12]);
    for (let y = 100; y < 120; y++) {
      for (let x = 100; x < 112; x++) withCursor.data.set([255, 255, 255, 255], (y * 640 + x) * 4);
    }
    expect(isBlank(withCursor)).toBe(true);
  });

  it('accepts a picture of a table, even a dim one', () => {
    const picture = paintTable(LEVEL);
    expect(isBlank(picture)).toBe(false);
    const dim = { ...picture, data: picture.data.map((v, i) => (i % 4 === 3 ? v : v * 0.25)) };
    expect(isBlank(dim)).toBe(false);
  });
});

describe('scaling pictures down', () => {
  it('averages blocks and never enlarges', () => {
    const picture = plainPicture(400, 200, [10, 20, 30]);
    expect(shrink(picture, 800)).toBe(picture);
    const small = shrink(picture, 100);
    expect([small.width, small.height]).toEqual([100, 50]);
    expect([...small.data.slice(0, 4)]).toEqual([10, 20, 30, 255]);
  });
});

const BALLS: readonly PaintedBall[] = [
  { id: 0, x: 0.6, y: 0.5 },
  { id: 1, x: 1.2, y: 0.9 },
  { id: 3, x: 1.6, y: 0.4 },
  { id: 4, x: 2.1, y: 0.7 },
  { id: 8, x: 1.9, y: 1.1 },
  { id: 13, x: 0.9, y: 1.0 },
  { id: 10, x: 2.3, y: 0.25 },
];

describe('finding a table', () => {
  it.each([
    ['level', LEVEL, 1000, 600],
    ['upright', UPRIGHT, 600, 1000],
    ['slanted', SLANTED, 1000, 600],
  ] as const)('finds the cushion noses and pockets of a %s table', (_, corners, width, height) => {
    const table = findTable(paintTable(corners, { width, height, balls: BALLS, noise: 6 }))!;
    expect(table.confidence).toBeGreaterThan(0.6);
    // 3 px is 1 cm here.
    table.corners.forEach((corner, i) => expectNear(corner, corners[i]!, 3));
    for (const pocket of table.pockets) expect(pocket.confidence).toBeGreaterThan(0.5);
  });

  it.each([
    ['blue', [40, 130, 180]],
    ['green', [30, 125, 45]],
    ['red', [150, 30, 40]],
  ] as const)('works on %s cloth', (_, cloth) => {
    const table = findTable(paintTable(LEVEL, { cloth, balls: BALLS }))!;
    table.corners.forEach((corner, i) => expectNear(corner, LEVEL[i]!, 3));
  });

  it('is not confident about pictures without a table', () => {
    expect(findTable(plainPicture(800, 500, [128, 128, 128]))).toBeNull();
    // A coloured rectangle with no pockets, such as a banner or a photo.
    const banner = plainPicture(800, 500, [40, 40, 44]);
    for (let y = 60; y < 200; y++) {
      for (let x = 50; x < 750; x++) banner.data.set([40, 120, 200, 255], (y * 800 + x) * 4);
    }
    expect(findTable(banner)?.confidence ?? 0).toBeLessThan(0.5);
  });
});

describe('finding balls', () => {
  it.each([
    ['level', LEVEL, 1000, 600],
    ['upright', UPRIGHT, 600, 1000],
    ['slanted', SLANTED, 1000, 600],
  ] as const)('finds, places and numbers the balls on a %s table', (_, corners, width, height) => {
    const picture = paintTable(corners, { width, height, balls: BALLS, noise: 6 });
    const { balls, radius } = findBalls(picture, corners);
    const mapping = mapTable(corners)!;
    expect(balls.map(({ id }) => id)).toEqual([0, 1, 3, 4, 8, 10, 13]);
    for (const ball of balls) {
      expectNear(mapping.toTable(ball.pos), BALLS.find(({ id }) => id === ball.id)!, 0.006);
      expect(ball.confidence).toBeGreaterThan(0.6);
    }
    expect(Math.abs(radius! - DEFAULT_CONFIG.ballRadius)).toBeLessThan(0.003);
  });

  it('measures balls drawn larger than real ones', () => {
    const picture = paintTable(LEVEL, { balls: BALLS, ballRadius: 0.04 });
    const { balls, radius } = findBalls(picture, LEVEL);
    expect(balls).toHaveLength(BALLS.length);
    expect(Math.abs(radius! - 0.04)).toBeLessThan(0.003);
  });

  it('separates touching balls', () => {
    const gap = 2 * DEFAULT_CONFIG.ballRadius;
    const cluster = [
      { id: 0, x: 0.5, y: 0.6 },
      { id: 1, x: 1.6, y: 0.6 },
      { id: 3, x: 1.6 + gap, y: 0.6 },
      { id: 4, x: 1.6 + gap / 2, y: 0.6 + gap * 0.87 },
    ];
    const mapping = mapTable(LEVEL)!;
    const { balls } = findBalls(paintTable(LEVEL, { balls: cluster }), LEVEL);
    expect(balls).toHaveLength(4);
    for (const { x, y } of cluster) {
      const nearest = Math.min(...balls.map(({ pos }) => distance(mapping.toTable(pos), { x, y })));
      expect(nearest).toBeLessThan(0.01);
    }
  });

  it('finds nothing on an empty table', () => {
    expect(findBalls(paintTable(LEVEL, { noise: 6 }), LEVEL)).toEqual({ balls: [], radius: null });
  });

  it('gives every ball a different number even when two look the same', () => {
    const twins = [{ id: 0, x: 0.5, y: 0.6 }, { id: 3, x: 1.2, y: 0.4 }, { id: 3, x: 1.8, y: 0.8 }];
    const { balls } = findBalls(paintTable(LEVEL, { balls: twins }), LEVEL);
    expect(new Set(balls.map(({ id }) => id)).size).toBe(3);
    // Only one of them can be the real 3, so the pair must not both look certain.
    expect(balls.filter(({ id, confidence }) => id !== 0 && confidence >= 0.6).length).toBeLessThan(2);
  });
});
