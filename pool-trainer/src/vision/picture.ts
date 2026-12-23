/**
 * An RGBA image in memory, four bytes per pixel. A browser ImageData fits this
 * shape, but nothing here needs a browser. Positions are in pixels from the top
 * left, y pointing down, with pixel (0, 0) covering 0 to 1 on each axis.
 */
export interface Picture {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/** Largest difference from the middle colour that still looks like nothing (0 to 255). */
const BLANK_RANGE = 8;
/** A picture is blank if at least this share of it is one colour. */
const BLANK_SHARE = 0.985;

export const luminance = (r: number, g: number, b: number): number =>
  0.299 * r + 0.587 * g + 0.114 * b;

export function median(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
}

/**
 * True if the picture shows nothing usable. Protected or minimised windows, and
 * systems that have refused permission, often deliver a plain black frame instead
 * of an error.
 */
export function isBlank({ width, height, data }: Picture): boolean {
  if (width === 0 || height === 0) return true;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 20_000)));
  const samples: [number, number, number][] = [];
  for (let y = step >> 1; y < height; y += step) {
    for (let x = step >> 1; x < width; x += step) {
      const i = (y * width + x) * 4;
      samples.push([data[i]!, data[i + 1]!, data[i + 2]!]);
    }
  }
  const middle = [0, 1, 2].map((channel) => median(samples.map((rgb) => rgb[channel]!)));
  const plain = samples.filter((rgb) =>
    rgb.every((value, channel) => Math.abs(value - middle[channel]!) <= BLANK_RANGE),
  );
  return plain.length >= samples.length * BLANK_SHARE;
}

/** Averages blocks of pixels so that neither side is longer than `maxSide`. Never enlarges. */
export function shrink(picture: Picture, maxSide: number): Picture {
  const scale = Math.min(1, maxSide / Math.max(picture.width, picture.height));
  if (scale === 1) return picture;
  const width = Math.max(1, Math.round(picture.width * scale));
  const height = Math.max(1, Math.round(picture.height * scale));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * picture.height) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * picture.height) / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * picture.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * picture.width) / width));
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * picture.width + sx) * 4;
          r += picture.data[i]!;
          g += picture.data[i + 1]!;
          b += picture.data[i + 2]!;
        }
      }
      const count = (y1 - y0) * (x1 - x0);
      const o = (y * width + x) * 4;
      data[o] = r / count;
      data[o + 1] = g / count;
      data[o + 2] = b / count;
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

/**
 * Builds a new picture by looking up where each of its pixels came from, blending
 * the four nearest. Anything from outside the source is black.
 */
export function resample(
  source: Picture,
  width: number,
  height: number,
  origin: (x: number, y: number) => { x: number; y: number },
): Picture {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = origin(x + 0.5, y + 0.5);
      const o = (y * width + x) * 4;
      data[o + 3] = 255;
      if (!(from.x >= 0 && from.y >= 0 && from.x <= source.width && from.y <= source.height)) {
        continue;
      }
      const sx = Math.min(source.width - 1, Math.max(0, from.x - 0.5));
      const sy = Math.min(source.height - 1, Math.max(0, from.y - 0.5));
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(source.width - 1, x0 + 1);
      const y1 = Math.min(source.height - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;
      const a = (y0 * source.width + x0) * 4;
      const b = (y0 * source.width + x1) * 4;
      const c = (y1 * source.width + x0) * 4;
      const d = (y1 * source.width + x1) * 4;
      for (let k = 0; k < 3; k++) {
        const top = source.data[a + k]! * (1 - fx) + source.data[b + k]! * fx;
        const bottom = source.data[c + k]! * (1 - fx) + source.data[d + k]! * fx;
        data[o + k] = top * (1 - fy) + bottom * fy;
      }
    }
  }
  return { width, height, data };
}
