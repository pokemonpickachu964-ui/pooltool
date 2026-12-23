import { DEFAULT_CONFIG } from '../physics/config';
import { buildTable } from '../physics/table';
import { distance, type Vec2 } from '../physics/vec';
import { CUE_BALL_ID } from '../physics/World';
import { hueGap, hueOf, straighten } from './findTable';
import { mapTable, type Corners } from './mapping';
import { median, type Picture } from './picture';

export interface BallGuess {
  /** Best guess at the number. 0 is the cue ball. Every ball has a different one. */
  readonly id: number;
  /** Centre in the picture (px). */
  readonly pos: Vec2;
  /** From 0 to 1. A score for sorting and flagging, not a probability. */
  readonly confidence: number;
}

export interface BallsFound {
  readonly balls: readonly BallGuess[];
  /** Typical ball radius at the table's scale (m), or null if no ball was clear enough. */
  readonly radius: number | null;
}

/** Ball sizes to look for (m). Drawn tables often have balls larger than real ones. */
export const BALL_RADIUS_LIMITS = { min: 0.021, max: 0.056 } as const;

/** Resolution of the straightened copy (px per metre). A standard ball is 11 px in radius. */
const SCALE = 400;
/** Cloth kept around the playing surface, so balls on the cushion are seen whole (m). */
const MARGIN = 0.05;
const MAX_OBJECT_BALLS = 15;

const { tableLength: L, tableWidth: W, ballRadius: STANDARD_RADIUS } = DEFAULT_CONFIG;
const TABLE = buildTable(DEFAULT_CONFIG);
const clamp = (value: number): number => Math.min(1, Math.max(0, value));

/**
 * How little each pixel looks like cloth, from 0 to 1. Cloth is allowed to be
 * brighter or darker than usual but not to change colour, which is what sets a ball
 * apart from a shadow or a pool of light.
 */
function findForeground(flat: Picture, bed: (x: number, y: number) => boolean): Float32Array {
  const { width, height, data } = flat;
  const channel = (samples: number[][], k: number): number => median(samples.map((rgb) => rgb[k]!));
  const sample = (x0: number, y0: number, x1: number, y1: number, step: number): number[][] => {
    const found: number[][] = [];
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y += step) {
      for (let x = Math.max(0, x0); x < Math.min(width, x1); x += step) {
        if (!bed(x, y)) continue;
        const i = (y * width + x) * 4;
        found.push([data[i]!, data[i + 1]!, data[i + 2]!]);
      }
    }
    return found;
  };
  /** Brightness relative to a cloth colour, and how far off that colour the pixel is. */
  const compare = (r: number, g: number, b: number, cloth: readonly number[]) => {
    const [cr, cg, cb] = cloth as [number, number, number];
    const shade = (r * cr + g * cg + b * cb) / (cr * cr + cg * cg + cb * cb + 1);
    return { shade, off: Math.hypot(r - shade * cr, g - shade * cg, b - shade * cb) };
  };

  const everywhere = sample(0, 0, width, height, 7);
  const usual = [0, 1, 2].map((k) => channel(everywhere, k));

  // Cloth colour on a coarse grid, because lamps light the middle more than the ends.
  const cell = 40;
  const columns = Math.ceil(width / cell) + 1;
  const rows = Math.ceil(height / cell) + 1;
  const grid: number[][] = [];
  const tints: number[] = [];
  const shades: number[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const x = column * cell;
      const y = row * cell;
      const near = sample(x - 60, y - 60, x + 60, y + 60, 6);
      const cloth = near.filter(([r, g, b]) => {
        const { shade, off } = compare(r!, g!, b!, usual);
        return off < 45 && shade > 0.35 && shade < 1.9;
      });
      if (cloth.length < near.length * 0.3 || cloth.length < 20) {
        grid.push(usual);
        continue;
      }
      const middle = [0, 1, 2].map((k) => channel(cloth, k));
      grid.push(middle);
      const each = cloth.map(([r, g, b]) => compare(r!, g!, b!, middle));
      tints.push(median(each.map(({ off }) => off)));
      shades.push(median(each.map(({ shade }) => Math.abs(shade - 1))));
    }
  }
  // Rough cloth, noise and JPEG blocks need a wider allowance. Darker cloth gets the
  // most, because balls and cushions throw shadows.
  const noise = shades.length > 0 ? median(shades) : 0;
  const allowance = Math.max(12, 4 * (tints.length > 0 ? median(tints) : 0));
  const brighter = Math.max(0.25, 5 * noise);
  const darker = Math.max(0.5, 5 * noise);

  const foreground = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const gy = y / cell;
    const row = Math.min(rows - 2, Math.floor(gy));
    for (let x = 0; x < width; x++) {
      if (!bed(x, y)) continue;
      const gx = x / cell;
      const column = Math.min(columns - 2, Math.floor(gx));
      const [fx, fy] = [gx - column, gy - row];
      const a = grid[row * columns + column]!;
      const b = grid[row * columns + column + 1]!;
      const c = grid[(row + 1) * columns + column]!;
      const d = grid[(row + 1) * columns + column + 1]!;
      const cloth = [0, 1, 2].map(
        (k) => (a[k]! * (1 - fx) + b[k]! * fx) * (1 - fy) + (c[k]! * (1 - fx) + d[k]! * fx) * fy,
      );
      const i = (y * width + x) * 4;
      const { shade, off } = compare(data[i]!, data[i + 1]!, data[i + 2]!, cloth);
      const unlike = Math.max(
        off / allowance,
        shade > 1 ? (shade - 1) / brighter : (1 - shade) / darker,
      );
      foreground[y * width + x] = clamp((unlike - 0.6) / 0.6);
    }
  }
  return foreground;
}

interface Spot {
  readonly x: number;
  readonly y: number;
  readonly score: number;
}

interface Blob {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

/**
 * The one radius whose circle has the clearest edge around all the separate balls.
 * The blobs alone read too large, because a soft shadow or glow counts as part of
 * them, and one ball alone can be misread by a ring painted on it.
 */
function sharpRadius(blobs: readonly Blob[], rough: number, rim: Rim): number {
  const tried: { value: number; radius: number }[] = [];
  for (let radius = rough * 0.75; radius <= rough * 1.08; radius += 0.4) {
    let total = 0;
    for (const { x, y } of blobs) {
      let value = 0;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          value = Math.max(value, rim(x + dx, y + dy, radius, EXACT));
        }
      }
      total += value;
    }
    tried.push({ value: total, radius });
  }
  return middleOfBest(tried, ({ radius }) => radius);
}

/**
 * An edge a few pixels wide scores the same for several circles in a row, so the
 * answer is the middle of the best ones rather than the first of them.
 */
function middleOfBest<T extends { value: number }>(tried: readonly T[], of: (one: T) => number): number {
  const top = Math.max(...tried.map(({ value }) => value));
  const best = tried.filter(({ value }) => value >= top * 0.97);
  return best.reduce((sum, one) => sum + of(one), 0) / best.length;
}

/** Radius of the separate round blobs, which are balls touching nothing (px). */
function measureRadius(
  foreground: Float32Array,
  width: number,
  height: number,
  rim: Rim,
): number | null {
  const min = BALL_RADIUS_LIMITS.min * SCALE;
  const max = BALL_RADIUS_LIMITS.max * SCALE;
  const seen = new Uint8Array(foreground.length);
  const blobs: Blob[] = [];
  const stack: number[] = [];
  for (let start = 0; start < foreground.length; start++) {
    if (seen[start] || foreground[start]! < 0.5) continue;
    let [size, minX, maxX, minY, maxY] = [0, width, 0, height, 0];
    seen[start] = 1;
    stack.push(start);
    while (stack.length > 0) {
      const at = stack.pop()!;
      const x = at % width;
      const y = (at - x) / width;
      size++;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      for (const next of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
        if (next < 0 || next >= foreground.length || seen[next] || foreground[next]! < 0.5) continue;
        seen[next] = 1;
        stack.push(next);
      }
    }
    const [w, h] = [maxX - minX + 1, maxY - minY + 1];
    const radius = (w + h) / 4;
    const full = size / (Math.PI * radius * radius);
    if (radius < min || radius > max || Math.abs(w - h) > radius * 0.35 || full < 0.8) continue;
    // A shadow can be round, but it has no edge.
    const [x, y] = [(minX + maxX + 1) / 2, (minY + maxY + 1) / 2];
    if (rim(x, y, radius, LOOSE) < 0.55) continue;
    blobs.push({ x, y, radius });
  }
  if (blobs.length === 0) return null;
  // Every ball is the same size, so go with the size that most of the blobs share.
  const agree = ({ radius }: Blob): Blob[] =>
    blobs.filter((other) => Math.abs(other.radius - radius) < radius * 0.12);
  const alike = agree(blobs.reduce((a, b) => (agree(b).length > agree(a).length ? b : a)));
  return sharpRadius(alike, median(alike.map(({ radius }) => radius)), rim);
}

/** Places where a disc of the given radius is full and its surroundings are not. */
function findSpots(
  foreground: Float32Array,
  width: number,
  height: number,
  radius: number,
  /** Tries every `stride`th pixel each way. 1 is exact. */
  stride = 1,
): Spot[] {
  // Running totals along each row make the sum over a disc quick to look up.
  const totals = new Float64Array((width + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      totals[y * (width + 1) + x + 1] = totals[y * (width + 1) + x]! + foreground[y * width + x]!;
    }
  }
  const disc = (r: number) => {
    const spans: [number, number][] = [];
    for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) {
      const half = Math.sqrt(r * r - dy * dy);
      if (half >= 0) spans.push([dy, Math.round(half)]);
    }
    const size = spans.reduce((sum, [, half]) => sum + 2 * half + 1, 0);
    const sum = (x: number, y: number): number =>
      spans.reduce((total, [dy, half]) => {
        const row = y + dy;
        if (row < 0 || row >= height) return total;
        const from = Math.max(0, x - half);
        const to = Math.min(width, x + half + 1);
        return total + totals[row * (width + 1) + to]! - totals[row * (width + 1) + from]!;
      }, 0);
    return { size, sum };
  };
  const inner = disc(radius * 0.92);
  const near = disc(radius * 1.05);
  const far = disc(radius * 1.4);
  const scores = new Float32Array(width * height);
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      if (foreground[y * width + x]! < 0.3) continue;
      const full = inner.sum(x, y) / inner.size;
      // Lower than it could be, because a blue ball on blue cloth is hard to see.
      if (full < 0.55) continue;
      const around = (far.sum(x, y) - near.sum(x, y)) / (far.size - near.size);
      scores[y * width + x] = Math.min(1, full * 1.15) - 0.35 * around;
    }
  }
  const peaks: Spot[] = [];
  const reach = Math.round((radius * 0.6) / stride) * stride;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const score = scores[y * width + x]!;
      if (score === 0) continue;
      let highest = true;
      for (let dy = -reach; dy <= reach && highest; dy += stride) {
        for (let dx = -reach; dx <= reach; dx += stride) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (scores[ny * width + nx]! > score) {
            highest = false;
            break;
          }
        }
      }
      if (highest) peaks.push({ x: x + 0.5, y: y + 0.5, score });
    }
  }
  peaks.sort((a, b) => b.score - a.score);
  const kept: Spot[] = [];
  for (const peak of peaks) {
    if (kept.every((other) => Math.hypot(other.x - peak.x, other.y - peak.y) > radius * 1.5)) {
      kept.push(peak);
    }
  }
  return kept;
}

/**
 * Measures how much of a circle has a visible edge, from 0 to 1. The edge may be up
 * to `slack` pixels in or out from the circle.
 */
type Rim = (x: number, y: number, radius: number, slack: number) => number;

/** Finds balls whose place or size is only roughly known. */
const LOOSE = 1;
/** Tells which of several nearly equal circles fits best. */
const EXACT = 0;

const RIM_STEPS = 36;

/** Touching balls have no cloth between them, but each still has an edge all round. */
function rimOf({ width, height, data }: Picture): Rim {
  const pixel = (x: number, y: number): number => {
    const px = Math.min(width - 1, Math.max(0, Math.floor(x)));
    const py = Math.min(height - 1, Math.max(0, Math.floor(y)));
    return (py * width + px) * 4;
  };
  return (x, y, radius, slack) => {
    let sum = 0;
    for (let i = 0; i < RIM_STEPS; i++) {
      const angle = (i / RIM_STEPS) * Math.PI * 2;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      let sharpest = 0;
      for (let shift = -slack; shift <= slack; shift++) {
        const a = pixel(x + cos * (radius + shift - 1.5), y + sin * (radius + shift - 1.5));
        const b = pixel(x + cos * (radius + shift + 1.5), y + sin * (radius + shift + 1.5));
        let change = 0;
        for (let k = 0; k < 3; k++) change += Math.abs(data[a + k]! - data[b + k]!);
        sharpest = Math.max(sharpest, change);
      }
      sum += clamp(sharpest / 90);
    }
    return sum / RIM_STEPS;
  };
}

/** The size that best explains everything on the cloth as whole balls (px). */
function searchRadius(foreground: Float32Array, width: number, height: number, rim: Rim): number {
  let best = { radius: STANDARD_RADIUS * SCALE, value: 0 };
  const max = BALL_RADIUS_LIMITS.max * SCALE;
  for (let radius = BALL_RADIUS_LIMITS.min * SCALE; radius <= max; radius += 1.2) {
    const value = findSpots(foreground, width, height, radius, 2)
      .slice(0, MAX_OBJECT_BALLS + 1)
      .reduce((sum, { x, y, score }) => sum + score * rim(x, y, radius, LOOSE) ** 2 * radius ** 2, 0);
    if (value > best.value) best = { radius, value };
  }
  return best.radius;
}

/**
 * Settles a ball on the circle that best fits where it meets the cloth. Directions
 * blocked by another ball, a cue or a drawn line are ignored.
 */
function settle(
  foreground: Float32Array,
  width: number,
  height: number,
  spot: Spot,
  others: readonly Spot[],
  radius: number,
): { x: number; y: number; radius: number; seen: number; open: number } {
  const value = (x: number, y: number): number => {
    const [px, py] = [Math.floor(x), Math.floor(y)];
    return px < 0 || py < 0 || px >= width || py >= height ? 0 : foreground[py * width + px]!;
  };
  let { x, y } = spot;
  let measured = radius;
  let seen = 0;
  let open = 0;
  for (let round = 0; round < 3; round++) {
    const edges: { cos: number; sin: number; rho: number }[] = [];
    open = 0;
    for (let i = 0; i < 48; i++) {
      const angle = (i / 48) * Math.PI * 2;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const blocked = others.some((other) => {
        const [dx, dy] = [other.x - x, other.y - y];
        const gap = Math.hypot(dx, dy);
        return gap > 1 && gap < radius * 2.5 && (dx * cos + dy * sin) / gap > 0.82;
      });
      if (blocked) continue;
      open++;
      for (let rho = radius * 0.65; rho < radius * 1.35; rho += 0.5) {
        const outside = value(x + cos * (rho + 0.5), y + sin * (rho + 0.5));
        const beyond = value(x + cos * (rho + 2), y + sin * (rho + 2));
        if (outside < 0.5 && beyond < 0.5) {
          edges.push({ cos, sin, rho: rho + 0.25 });
          break;
        }
      }
    }
    seen = open > 0 ? edges.length / open : 0;
    if (edges.length < 10) break;
    const middle = median(edges.map(({ rho }) => rho));
    const agree = edges.filter(({ rho }) => Math.abs(rho - middle) < radius * 0.22);
    // Least squares for a small shift: rho = r + dx·cos + dy·sin.
    let [cc, ss, cs, cr, sr] = [0, 0, 0, 0, 0];
    for (const { cos, sin, rho } of agree) {
      cc += cos * cos;
      ss += sin * sin;
      cs += cos * sin;
      cr += cos * (rho - middle);
      sr += sin * (rho - middle);
    }
    const determinant = cc * ss - cs * cs;
    if (agree.length < 10 || determinant < 4) break;
    const dx = (cr * ss - sr * cs) / determinant;
    const dy = (sr * cc - cr * cs) / determinant;
    if (Math.hypot(x + dx - spot.x, y + dy - spot.y) > radius * 0.5) break;
    x += dx;
    y += dy;
    measured = middle;
    seen = agree.length / open;
  }
  return { x, y, radius: measured, seen, open };
}

/** Centres a ball that is hemmed in by others on the nearby circle with the clearest edge. */
function center(spot: Spot, radius: number, rim: Rim): { x: number; y: number } {
  const tried: { value: number; x: number; y: number }[] = [];
  const reach = Math.ceil(radius * 0.4);
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const far = Math.hypot(dx, dy) / radius;
      if (far > 0.4) continue;
      const [x, y] = [spot.x + dx, spot.y + dy];
      tried.push({ value: rim(x, y, radius, EXACT) - far * 0.1, x, y });
    }
  }
  return { x: middleOfBest(tried, ({ x }) => x), y: middleOfBest(tried, ({ y }) => y) };
}

/** Colours painted on balls 1 to 7, as hues. 7 and 3 differ only in brightness. */
const PAINT_HUES = [48, 220, 4, 270, 26, 135, 4] as const;

interface Look {
  /** Share of the ball that is white or nearly so. */
  readonly white: number;
  /** How bright and colourless the ball is overall. Highest for the cue ball. */
  readonly pale: number;
  /** Share that is black. */
  readonly black: number;
  /** Fit of each paint colour 1 to 7, from 0 to 1. */
  readonly paint: readonly number[];
  readonly striped: boolean;
}

/** Judges a ball's colours by its middle part, away from its shaded edge. */
function inspect({ width, height, data }: Picture, x: number, y: number, radius: number): Look {
  const reach = radius * 0.86;
  let count = 0;
  let white = 0;
  let black = 0;
  let colored = 0;
  let pale = 0;
  let outer = 0;
  let outerWhite = 0;
  const hues: { hue: number; bright: number; weight: number }[] = [];
  for (let py = Math.floor(y - reach); py <= y + reach; py++) {
    for (let px = Math.floor(x - reach); px <= x + reach; px++) {
      const away = Math.hypot(px + 0.5 - x, py + 0.5 - y);
      if (away > reach) continue;
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const i = (py * width + px) * 4;
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      const bright = Math.max(r, g, b) / 255;
      const { hue, saturation } = hueOf(r, g, b);
      count++;
      pale += bright * (1 - saturation) ** 2;
      const isWhite = saturation < 0.3 && bright > 0.55;
      // Past the number, only a stripe is white.
      if (away > radius * 0.62) {
        outer++;
        if (isWhite) outerWhite++;
      }
      if (bright < 0.27) black++;
      else if (isWhite) white++;
      else if (saturation >= 0.3) {
        colored++;
        hues.push({ hue, bright, weight: saturation });
      }
    }
  }
  const total = hues.reduce((sum, { weight }) => sum + weight, 0);
  const paint = PAINT_HUES.map((target, i) => {
    let fit = 0;
    for (const { hue, bright, weight } of hues) {
      const isRed = i === 2 || i === 6;
      const shade = !isRed ? 1 : clamp(0.5 + (i === 2 ? bright - 0.66 : 0.66 - bright) * 3);
      fit += weight * clamp(1.35 - hueGap(hue, target) / 22) * shade;
    }
    return total > 0 ? fit / total : 0;
  });
  return {
    white: white / count,
    pale: pale / count,
    black: black / count,
    paint,
    // A solid's number can sit near its edge, so neither share is enough on its own.
    striped: white / count + outerWhite / outer > 0.62 && colored > count * 0.12,
  };
}

/** How well a look suits each ball number, from 0 to 1. */
function suits({ white, black, paint, striped }: Look, id: number): number {
  if (id === 8) return clamp(black * 1.6) * (1 - 0.5 * Math.max(...paint));
  const color = paint[(id - 1) % 8]!;
  const kind = id > 8 === striped ? 1 : 0.55;
  return color * kind * (1 - clamp(black - 0.2)) * (1 - 0.4 * clamp(white - 0.7));
}

/** Gives every ball its own number, the best remaining match first, and says how good it is. */
function number(looks: readonly Look[], cue: number): { id: number; fit: number }[] {
  const found = looks.map((_, i) => ({ id: i === cue ? CUE_BALL_ID : -1, fit: 1 }));
  const pairs = looks.flatMap((look, ball) =>
    ball === cue
      ? []
      : Array.from({ length: MAX_OBJECT_BALLS }, (_, i) => ({
          ball,
          id: i + 1,
          fit: suits(look, i + 1),
        })),
  );
  pairs.sort((a, b) => b.fit - a.fit || a.id - b.id);
  const taken = new Set<number>();
  for (const { ball, id, fit } of pairs) {
    if (found[ball]!.id !== -1 || taken.has(id)) continue;
    found[ball] = { id, fit };
    taken.add(id);
  }
  return found;
}

/** Looks for balls on the outlined table. */
export function findBalls(picture: Picture, corners: Corners): BallsFound {
  const mapping = mapTable(corners);
  if (!mapping) return { balls: [], radius: null };
  const { picture: flat } = straighten(picture, mapping, SCALE, MARGIN);
  const { width, height } = flat;
  const edge = MARGIN * SCALE;
  const bed = (x: number, y: number): boolean =>
    x >= edge && y >= edge && x < width - edge && y < height - edge;
  const foreground = findForeground(flat, bed);

  const rim = rimOf(flat);
  const measured = measureRadius(foreground, width, height, rim);
  const radius = measured ?? searchRadius(foreground, width, height, rim);
  const toTable = (x: number, y: number): Vec2 => ({
    x: x / SCALE - MARGIN,
    y: W + MARGIN - y / SCALE,
  });

  const spots = findSpots(foreground, width, height, radius).filter(({ x, y }) => {
    const p = toTable(x, y);
    const inset = Math.min(p.x, L - p.x, p.y, W - p.y);
    const inPocket = TABLE.pockets.some(
      (pocket) => distance(pocket.center, p) < pocket.captureRadius + 0.012,
    );
    return inset > (radius / SCALE) * 0.45 && !inPocket;
  });
  const settled = spots.map((spot) => {
    const fitted = settle(foreground, width, height, spot, spots, radius);
    if (fitted.open >= 16) return { ...fitted, score: spot.score };
    return { ...fitted, ...center(spot, radius, rim), seen: 0.85, score: Math.min(1, spot.score + 0.2) };
  });
  const looks = settled.map(({ x, y }) => inspect(flat, x, y, radius));

  const balls = settled
    .map((ball, i) => {
      const size = clamp(1.5 - Math.abs(ball.radius / radius - 1) * 4);
      const confidence = clamp(ball.score * 1.02) * clamp(0.25 + ball.seen * 0.9) * size * clamp(0.2 + rim(ball.x, ball.y, radius, LOOSE) * 1.4);
      return { ball, look: looks[i]!, confidence };
    })
    .filter(({ confidence }) => confidence > 0.3)
    .sort((a, b) => b.confidence - a.confidence);

  // The cue ball is the whitest one. Without a clear winner, say so by scoring it low.
  const whiteness = balls.map(({ look }) => (look.white > 0.6 ? look.pale : 0));
  const order = balls.map((_, i) => i).sort((a, b) => whiteness[b]! - whiteness[a]!);
  const cue: number = order.length > 0 && whiteness[order[0]!]! > 0.4 ? order[0]! : -1;
  const rival = order.length > 1 ? whiteness[order[1]!]! : 0;
  const certainty = cue < 0 ? 0 : clamp(0.5 + (whiteness[cue]! - rival) * 2);

  const others = balls.filter((_, i) => i !== cue).slice(0, MAX_OBJECT_BALLS);
  const kept = cue < 0 ? others : [balls[cue]!, ...others];
  const cueAt = cue < 0 ? -1 : 0;
  const numbers = number(kept.map(({ look }) => look), cueAt);
  const found = kept.map(({ ball, confidence }, i) => ({
    id: numbers[i]!.id,
    pos: mapping.toPicture(toTable(ball.x, ball.y)),
    // A pale disc with no paint on it may be a drawn marker rather than a ball.
    confidence: i === cueAt ? Math.min(confidence, certainty) : confidence * Math.max(0.25, clamp(numbers[i]!.fit * 1.5 - 0.25)),
  }));
  return {
    balls: found.sort((a, b) => a.id - b.id),
    radius: found.length === 0 ? null : radius / SCALE,
  };
}
