import { DEFAULT_CONFIG } from '../physics/config';
import { buildTable } from '../physics/table';
import type { Vec2 } from '../physics/vec';
import {
  isUpright,
  mapTable,
  turnOutline,
  type Corners,
  type TableMapping,
} from './mapping';
import { median, resample, shrink, type Picture } from './picture';

export interface PocketGuess {
  /** Id of the pocket in the physics model. */
  readonly id: string;
  readonly pos: Vec2;
  /** From 0 (nothing dark there) to 1. */
  readonly confidence: number;
}

export interface TableGuess {
  readonly corners: Corners;
  readonly pockets: readonly PocketGuess[];
  /** From 0 to 1. A score for sorting and flagging, not a probability. */
  readonly confidence: number;
}

/** Side of the small copy in which the cloth is looked for (px). */
const SEARCH_SIZE = 420;
/** Hue difference that still counts as the same cloth (degrees). */
const HUE_RANGE = 14;
/** Resolution of the straightened copy used to refine the outline (px per metre). */
const REFINE_SCALE = 400;

const { tableLength: L, tableWidth: W } = DEFAULT_CONFIG;
const TABLE = buildTable(DEFAULT_CONFIG);
const clamp = (value: number): number => Math.min(1, Math.max(0, value));

/** A straight line written as across = at + slope × along, and how many samples agree. */
interface Line {
  readonly at: number;
  readonly slope: number;
  readonly support: number;
}

/**
 * The line that most samples agree on. Every pair of a spread-out subset is tried,
 * so the result does not depend on chance and up to half the samples can be wrong.
 */
function fitLine(samples: readonly Vec2[], tolerance: number): Line | null {
  if (samples.length < 8) return null;
  const step = Math.max(1, Math.floor(samples.length / 44));
  const tried = samples.filter((_, i) => i % step === 0);
  const span = samples.at(-1)!.x - samples[0]!.x;
  let best: { at: number; slope: number; count: number } | null = null;
  for (let i = 0; i < tried.length; i++) {
    for (let j = i + 1; j < tried.length; j++) {
      const p = tried[i]!;
      const q = tried[j]!;
      if (Math.abs(q.x - p.x) < span / 5) continue;
      const slope = (q.y - p.y) / (q.x - p.x);
      const at = p.y - slope * p.x;
      let count = 0;
      for (const s of tried) if (Math.abs(s.y - at - slope * s.x) <= tolerance) count++;
      if (!best || count > best.count) best = { at, slope, count };
    }
  }
  if (!best) return null;
  const { at, slope } = best;
  const agree = samples.filter((s) => Math.abs(s.y - at - slope * s.x) <= tolerance);
  const mx = agree.reduce((sum, s) => sum + s.x, 0) / agree.length;
  const my = agree.reduce((sum, s) => sum + s.y, 0) / agree.length;
  const sxx = agree.reduce((sum, s) => sum + (s.x - mx) ** 2, 0);
  const sxy = agree.reduce((sum, s) => sum + (s.x - mx) * (s.y - my), 0);
  const better = sxx > 0 ? sxy / sxx : slope;
  return { at: my - better * mx, slope: better, support: agree.length / samples.length };
}

/** Where x = left.at + left.slope·y meets y = level.at + level.slope·x. */
function crossing(upright: Line, level: Line): Vec2 {
  const y = (level.at + level.slope * upright.at) / (1 - level.slope * upright.slope);
  return { x: upright.at + upright.slope * y, y };
}

/** Grows a mask by `radius` and shrinks it back, which closes gaps such as thin lines. */
function close(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const pass = (source: Uint8Array, value: 0 | 1, sideways: boolean): Uint8Array => {
    const out = new Uint8Array(source.length);
    const [lines, size] = sideways ? [height, width] : [width, height];
    const index = (line: number, i: number) => (sideways ? line * width + i : i * width + line);
    for (let line = 0; line < lines; line++) {
      let last = -Infinity;
      const reach = new Uint8Array(size);
      for (let i = 0; i < size; i++) {
        if (source[index(line, i)] === value) last = i;
        if (i - last <= radius) reach[i] = 1;
      }
      last = Infinity;
      for (let i = size - 1; i >= 0; i--) {
        if (source[index(line, i)] === value) last = i;
        if (last - i <= radius) reach[i] = 1;
        out[index(line, i)] = reach[i] ? value : 1 - value;
      }
    }
    return out;
  };
  return pass(pass(pass(pass(mask, 1, true), 1, false), 0, true), 0, false);
}

/** The largest connected areas of a mask, biggest first. */
function largestAreas(mask: Uint8Array, width: number, height: number, count: number) {
  const label = new Int32Array(mask.length);
  const areas: { label: number; size: number }[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || label[start]) continue;
    const id = areas.length + 1;
    let size = 0;
    label[start] = id;
    stack.push(start);
    while (stack.length > 0) {
      const at = stack.pop()!;
      size++;
      const x = at % width;
      const visit = (next: number): void => {
        if (!mask[next] || label[next]) return;
        label[next] = id;
        stack.push(next);
      };
      if (x > 0) visit(at - 1);
      if (x < width - 1) visit(at + 1);
      if (at >= width) visit(at - width);
      if (at < width * (height - 1)) visit(at + width);
    }
    areas.push({ label: id, size });
  }
  areas.sort((a, b) => b.size - a.size);
  return areas.slice(0, count).map((found) => ({
    size: found.size,
    has: (x: number, y: number) => label[y * width + x] === found.label,
  }));
}

/** Hue in degrees and saturation from 0 to 1. */
export function hueOf(r: number, g: number, b: number): { hue: number; saturation: number } {
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  if (range === 0) return { hue: 0, saturation: 0 };
  const sector =
    max === r ? ((g - b) / range + 6) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
  return { hue: sector * 60, saturation: range / max };
}

export const hueGap = (a: number, b: number): number => Math.abs((((a - b) % 360) + 540) % 360 - 180);

/** The most common strong colours, as hues. Cloth is one of them unless it is grey. */
function commonHues(hues: Float32Array): number[] {
  const bins = new Array<number>(36).fill(0);
  for (const hue of hues) if (hue >= 0) bins[Math.floor(hue / 10) % 36]!++;
  const smooth = bins.map((count, i) => count + (bins[(i + 1) % 36]! + bins[(i + 35) % 36]!) / 2);
  return smooth
    .map((count, i) => ({ count, i }))
    .filter(
      ({ count, i }) =>
        count > hues.length * 0.04 &&
        count >= smooth[(i + 1) % 36]! &&
        count > smooth[(i + 35) % 36]!,
    )
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map(({ i }) => {
      // Average around the bin, which also works across 0°.
      const middle = i * 10 + 5;
      let sum = 0;
      let count = 0;
      for (const hue of hues) {
        if (hue < 0 || hueGap(hue, middle) > 15) continue;
        sum += ((hue - middle + 540) % 360) - 180;
        count++;
      }
      return (middle + sum / count + 360) % 360;
    });
}

/** Finds four-sided areas of even colour in a small copy and returns the most table-like. */
function findCloth(picture: Picture): { corners: Corners; score: number } | null {
  const small = shrink(picture, SEARCH_SIZE);
  const { width, height, data } = small;
  const hues = new Float32Array(width * height);
  for (let i = 0; i < hues.length; i++) {
    const [r, g, b] = [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!];
    const { hue, saturation } = hueOf(r, g, b);
    hues[i] = saturation > 0.22 && Math.max(r, g, b) > 34 ? hue : -1;
  }

  let best: { corners: Corners; score: number } | null = null;
  for (const hue of commonHues(hues)) {
    const mask = Uint8Array.from(hues, (h) => (h >= 0 && hueGap(h, hue) <= HUE_RANGE ? 1 : 0));
    const closed = close(mask, width, height, Math.max(2, Math.round(width * 0.012)));
    for (const { size, has } of largestAreas(closed, width, height, 2)) {
      if (size < width * height * 0.04) continue;
      const found = fitOutline(has, size, width, height);
      if (found && (!best || found.score > best.score)) best = found;
    }
  }
  if (!best || best.score < 0.12) return null;
  const scale = picture.width / width;
  const scaleY = picture.height / height;
  return {
    corners: best.corners.map((p) => ({ x: p.x * scale, y: p.y * scaleY })) as unknown as Corners,
    score: best.score,
  };
}

/** Fits four straight sides around an area and scores how much it looks like a table bed. */
function fitOutline(
  has: (x: number, y: number) => boolean,
  size: number,
  width: number,
  height: number,
): { corners: Corners; score: number } | null {
  const left: Vec2[] = [];
  const right: Vec2[] = [];
  const top: Vec2[] = [];
  const bottom: Vec2[] = [];
  for (let y = 0; y < height; y++) {
    let first = 0;
    while (first < width && !has(first, y)) first++;
    if (first === width) continue;
    let last = width - 1;
    while (!has(last, y)) last--;
    left.push({ x: y + 0.5, y: first });
    right.push({ x: y + 0.5, y: last + 1 });
  }
  for (let x = 0; x < width; x++) {
    let first = 0;
    while (first < height && !has(x, first)) first++;
    if (first === height) continue;
    let last = height - 1;
    while (!has(x, last)) last--;
    top.push({ x: x + 0.5, y: first });
    bottom.push({ x: x + 0.5, y: last + 1 });
  }
  const sides = [left, right, top, bottom].map((samples) => fitLine(samples, 1.5));
  const [l, r, t, b] = sides;
  if (!l || !r || !t || !b) return null;

  const across: Corners = [crossing(l, b), crossing(r, b), crossing(r, t), crossing(l, t)];
  const [bl, br, tr, tl] = across;
  const wide = Math.hypot(br.x - bl.x, br.y - bl.y) + Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const tall = Math.hypot(tl.x - bl.x, tl.y - bl.y) + Math.hypot(tr.x - br.x, tr.y - br.y);
  const corners = tall > wide && !isUpright(across) ? turnOutline(across) : across;
  const mapping = mapTable(corners);
  if (!mapping) return null;

  let inside = 0;
  let total = 0;
  for (let i = 0.5; i < 60; i++) {
    for (let j = 0.5; j < 30; j++) {
      const p = mapping.toPicture({ x: (i / 60) * L, y: (j / 30) * W });
      total++;
      const [x, y] = [Math.floor(p.x), Math.floor(p.y)];
      if (x >= 0 && y >= 0 && x < width && y < height && has(x, y)) inside++;
    }
  }
  const outlineArea = (wide * tall) / 4;
  const filled = inside / total;
  const contained = clamp((filled * outlineArea) / size);
  const ratio = Math.max(wide, tall) / Math.min(wide, tall);
  const shape = ratio < 2 ? clamp((ratio - 1.2) / 0.45) : clamp((3.2 - ratio) / 0.9);
  const straight = [l, r, t, b].reduce((sum, side) => sum + side.support, 0) / 4;
  // Sides on the edge of the picture are where the picture ends, not where the table does.
  const cutOff = across.filter(
    (p) => p.x < 1.5 || p.y < 1.5 || p.x > width - 1.5 || p.y > height - 1.5,
  ).length;
  const score =
    filled * contained * shape * Math.sqrt(straight) * (cutOff > 1 ? 0.35 : cutOff ? 0.7 : 1);
  return { corners, score };
}

interface Straightened {
  readonly picture: Picture;
  /** Position in the straightened picture of a point in table metres. */
  at(point: Vec2): Vec2;
}

/** Redraws the table as if seen from straight above, y still pointing down in the pixels. */
export function straighten(
  picture: Picture,
  mapping: TableMapping,
  scale: number,
  margin: number,
): Straightened {
  // Averaging first keeps fine detail from turning into noise when the table shrinks.
  const density = mapping.scaleAt({ x: L / 2, y: W / 2 });
  const longest = Math.max(picture.width, picture.height);
  const source = density > scale * 1.4 ? shrink(picture, longest * (scale / density)) : picture;
  const sx = source.width / picture.width;
  const sy = source.height / picture.height;
  const straight = resample(
    source,
    Math.round((L + 2 * margin) * scale),
    Math.round((W + 2 * margin) * scale),
    (x, y) => {
      const p = mapping.toPicture({ x: x / scale - margin, y: W + margin - y / scale });
      return { x: p.x * sx, y: p.y * sy };
    },
  );
  return {
    picture: straight,
    at: ({ x, y }) => ({ x: (x + margin) * scale, y: (W + margin - y) * scale }),
  };
}

/** How far in from the outline each side's nose should be (m), or null if unknown. */
interface Depths {
  readonly bottom: number | null;
  readonly foot: number | null;
  readonly top: number | null;
  readonly head: number | null;
}

/**
 * Moves each side to the cushion nose, which shows as a line of change running
 * along the side. Cushions are usually covered in the same cloth, so there is also
 * a line behind the nose, and often a soft shadow in front of it. The clear line
 * nearest the expected depth is used. With no expectation, it is the first clear
 * line met coming from the middle of the table.
 */
function findNoses(picture: Picture, corners: Corners, depths: Depths, range: number): Corners {
  const mapping = mapTable(corners);
  if (!mapping) return corners;
  const { picture: flat, at } = straighten(picture, mapping, REFINE_SCALE, 0.08);
  const step = 1 / REFINE_SCALE;
  const from = -0.05;
  const count = Math.round((0.2 - from) / step);

  /** Strength of the colour change across the point, in either direction. */
  const change = (p: Vec2, q: Vec2): number => {
    const [a, b] = [at(p), at(q)];
    const i = (Math.floor(a.y) * flat.width + Math.floor(a.x)) * 4;
    const j = (Math.floor(b.y) * flat.width + Math.floor(b.x)) * 4;
    let sum = 0;
    for (let k = 0; k < 3; k++) sum += Math.abs(flat.data[i + k]! - flat.data[j + k]!);
    return sum;
  };

  /** `place` turns a distance along the side and one in from it into a table position. */
  const refine = (
    length: number,
    expected: number | null,
    place: (along: number, inward: number) => Vec2,
  ): Line => {
    const unchanged: Line = { at: 0, slope: 0, support: 0 };
    const profiles: { along: number; steps: number[] }[] = [];
    for (let i = 0; i < 64; i++) {
      const along = ((i + 0.5) / 64) * length;
      const nearPocket =
        along < 0.16 || along > length - 0.16 || (length === L && Math.abs(along - L / 2) < 0.14);
      if (nearPocket) continue;
      const steps = Array.from({ length: count }, (_, k) => {
        const inward = from + k * step;
        return change(place(along, inward - step), place(along, inward + step));
      });
      profiles.push({ along, steps });
    }
    const typical = Array.from({ length: count }, (_, k) =>
      median(profiles.map(({ steps }) => Math.max(steps[k - 1] ?? 0, steps[k]!, steps[k + 1] ?? 0))),
    );
    const strongest = Math.max(...typical);
    const enough = expected === null ? Math.max(12, strongest * 0.12) : 12;
    let nose = -1;
    let best = 0;
    for (let k = count - 2; k > 0; k--) {
      const strength = typical[k]!;
      const isPeak = strength >= typical[k - 1]! && strength >= typical[k + 1]!;
      const inward = from + k * step;
      if (!isPeak || strength < enough) continue;
      if (expected === null) {
        if (inward > 0.12) continue;
        nose = k;
        break;
      }
      const score = Math.min(60, strength) * Math.exp(-(((inward - expected) / range) ** 2));
      if (score > best) [best, nose] = [score, k];
    }
    if (nose < 0) return unchanged;
    const samples = profiles.map(({ along, steps }) => {
      let sum = 0;
      let weighted = 0;
      for (let k = Math.max(0, nose - 4); k <= Math.min(count - 1, nose + 4); k++) {
        const weight = steps[k]! ** 2;
        sum += weight;
        weighted += weight * (from + k * step);
      }
      return { x: along, y: sum > 0 ? weighted / sum : NaN };
    });
    const line = fitLine(samples.filter(({ y }) => Number.isFinite(y)), 0.004);
    return line && line.support > 0.4 && Math.abs(line.slope) < 0.03 ? line : unchanged;
  };

  const bottom = refine(L, depths.bottom, (along, inward) => ({ x: along, y: inward }));
  const top = refine(L, depths.top, (along, inward) => ({ x: along, y: W - inward }));
  const head = refine(W, depths.head, (along, inward) => ({ x: inward, y: along }));
  const foot = refine(W, depths.foot, (along, inward) => ({ x: L - inward, y: along }));
  const flipped = (line: Line, size: number): Line => ({
    at: size - line.at,
    slope: -line.slope,
    support: line.support,
  });
  const right = flipped(foot, L);
  const up = flipped(top, W);
  const refined = [
    crossing(head, bottom),
    crossing(right, bottom),
    crossing(right, up),
    crossing(head, up),
  ].map(mapping.toPicture) as unknown as Corners;
  return mapTable(refined) ? refined : corners;
}

/** Pockets at least this clear are trusted to place the outline. */
const CLEAR_POCKET = 0.45;

/**
 * Looks for a dark hole within `reach` metres of where each pocket should be.
 *
 * With `inmost`, the outline is taken to be the edge of the cloth, so the pockets
 * must lie further in than expected. Of several convincing holes it then picks the
 * one nearest the middle of the table, because a dark frame can look like a hole too.
 */
export function findPockets(
  picture: Picture,
  corners: Corners,
  reach = 0.06,
  inmost = false,
): PocketGuess[] {
  const mapping = mapTable(corners);
  if (!mapping) return [];
  const scale = 200;
  const margin = 0.2 + reach;
  const { picture: flat, at } = straighten(picture, mapping, scale, margin);
  const { width, height, data } = flat;
  // The brightest channel, because a deep red rail has low luminance but is not a hole.
  const light = new Float32Array(width * height);
  for (let i = 0; i < light.length; i++) {
    light[i] = Math.max(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!);
  }
  const cloth: number[] = [];
  for (let i = 1; i < 40; i++) {
    for (let j = 1; j < 20; j++) {
      const p = at({ x: (i / 40) * L, y: (j / 20) * W });
      cloth.push(light[Math.floor(p.y) * width + Math.floor(p.x)]!);
    }
  }
  const bright = median(cloth);
  // Squared, so a black hole counts for much more than the dark frame it may sit in.
  const dark = light.map((value) => clamp((bright * 0.5 - value) / (bright * 0.38)) ** 2);

  /** Mean darkness, and its centre, from `inner` to `outer` pixels around a point. */
  const measure = (center: Vec2, inner: number, outer: number) => {
    let sum = 0;
    let count = 0;
    let mx = 0;
    let my = 0;
    for (let y = Math.max(0, Math.floor(center.y - outer)); y <= center.y + outer; y++) {
      for (let x = Math.max(0, Math.floor(center.x - outer)); x <= center.x + outer; x++) {
        const d = Math.hypot(x + 0.5 - center.x, y + 0.5 - center.y);
        if (d > outer || d < inner || x >= width || y >= height) continue;
        const value = dark[y * width + x]!;
        sum += value;
        mx += value * (x + 0.5);
        my += value * (y + 0.5);
        count++;
      }
    }
    return { mean: count > 0 ? sum / count : 0, x: mx / sum, y: my / sum, sum };
  };
  /** High for a dark spot with something lighter around it, unlike a dark rail. */
  const holeAt = (p: Vec2): number =>
    clamp(measure(p, 0, 0.04 * scale).mean * 1.1 - measure(p, 0.085 * scale, 0.105 * scale).mean * 0.6);

  return TABLE.pockets.map(({ id, center }) => {
    const expected = at(center);
    const steps = Math.ceil(reach / 0.02);
    const spots: { p: Vec2; value: number; order: number }[] = [];
    for (let i = -steps; i <= steps; i++) {
      for (let j = -steps; j <= steps; j++) {
        const far = Math.hypot(i, j) / steps;
        if (far > 1) continue;
        const p = { x: expected.x + i * 0.02 * scale, y: expected.y + j * 0.02 * scale };
        const order = inmost ? Math.hypot(p.x - width / 2, p.y - height / 2) : far;
        spots.push({ p, value: holeAt(p), order });
      }
    }
    const strongest = Math.max(...spots.map(({ value }) => value));
    const first = spots
      .filter(({ value }) => value >= strongest * 0.85)
      .reduce((a, b) => (b.order < a.order ? b : a));
    let pos = first.p;
    let confidence = first.value;
    // Settle on the middle of the dark spot.
    for (let i = 0; i < 4 && confidence > 0.2; i++) {
      const { x, y, sum } = measure(pos, 0, 0.07 * scale);
      if (sum < 3) break;
      pos = { x, y };
    }
    confidence = holeAt(pos);
    const table = { x: pos.x / scale - margin, y: W + margin - pos.y / scale };
    return { id, pos: mapping.toPicture(confidence > 0.35 ? table : center), confidence };
  });
}

/**
 * How far in from the outline each nose should be, judging by the clear pockets.
 * The model says how far a pocket's middle lies behind the nose. Using the median
 * of a side's pockets means one wrong find cannot tilt or move the side.
 */
function depthsFrom(pockets: readonly PocketGuess[], corners: Corners): Depths {
  const mapping = mapTable(corners);
  const clear = pockets.filter(({ confidence }) => confidence >= CLEAR_POCKET);
  const depth = (side: string, inward: (p: Vec2) => number): number | null => {
    const found = clear.flatMap(({ id, pos }) => {
      const { center } = TABLE.pockets.find((pocket) => pocket.id === id)!;
      const onSide = id.startsWith(side) || id.endsWith(side);
      return mapping && onSide ? [inward(mapping.toTable(pos)) - inward(center)] : [];
    });
    const middle = found.length >= 2 ? median(found) : NaN;
    // A nose cannot be outside the cloth, so holes that say so are something else.
    return middle > -0.03 && middle < 0.18 ? middle : null;
  };
  return {
    bottom: depth('bottom', ({ y }) => y),
    top: depth('top', ({ y }) => W - y),
    head: depth('head', ({ x }) => x),
    foot: depth('foot', ({ x }) => L - x),
  };
}

const ON_THE_NOSE: Depths = { bottom: 0, foot: 0, top: 0, head: 0 };

/** Looks for a pool table seen from above. Returns null if nothing resembles one. */
export function findTable(picture: Picture): TableGuess | null {
  const cloth = findCloth(picture);
  if (!cloth) return null;
  const depths = depthsFrom(findPockets(picture, cloth.corners, 0.16, true), cloth.corners);
  const rough = findNoses(picture, cloth.corners, depths, 0.025);
  const corners = findNoses(picture, rough, ON_THE_NOSE, 0.012);
  const pockets = findPockets(picture, corners);
  const found = pockets.reduce((sum, pocket) => sum + pocket.confidence, 0) / 6;
  return { corners, pockets, confidence: clamp(cloth.score * (0.45 + 0.7 * found)) };
}
