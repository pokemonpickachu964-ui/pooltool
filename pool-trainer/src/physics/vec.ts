/**
 * Table coordinates: origin at one corner of the playing surface, x along the
 * long axis from the head rail to the foot rail, y across it, y pointing up.
 */
export interface Vec2 {
  x: number;
  y: number;
}

/** As Vec2, with z pointing up out of the table. */
export interface Vec3 extends Vec2 {
  z: number;
}

export const vec = (x: number, y: number): Vec2 => ({ x, y });

export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;

export const distance = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

export const length = (a: Vec2): number => Math.hypot(a.x, a.y);

/** Unsigned angle between two directions, in radians from 0 to π. */
export function angleBetween(a: Vec2, b: Vec2): number {
  return Math.atan2(Math.abs(a.x * b.y - a.y * b.x), a.x * b.x + a.y * b.y);
}

/** Returns origin + a·s + b·t. */
export const offset = (origin: Vec2, a: Vec2, s: number, b: Vec2 = a, t = 0): Vec2 => ({
  x: origin.x + a.x * s + b.x * t,
  y: origin.y + a.y * s + b.y * t,
});
