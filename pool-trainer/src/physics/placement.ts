import { distance, type Vec2 } from './vec';
import { findBall, isOnTable, type World } from './World';

/** Gap left when a ball is placed against another, so they start just apart (m). */
const CLEARANCE = 1e-6;

/** Rectangle a ball's centre must stay inside to be clear of the cushions. */
export function placementRegion(world: World) {
  const { ballRadius: r, tableLength, tableWidth } = world.config;
  return { minX: r, maxX: tableLength - r, minY: r, maxY: tableWidth - r };
}

const otherBalls = (world: World, id: number): Vec2[] =>
  world.balls.filter((ball) => ball.id !== id && isOnTable(ball)).map((ball) => ball.pos);

/** True if the ball fits here: on the playing surface, off the pockets, touching no ball. */
export function isLegalPlacement(world: World, id: number, pos: Vec2): boolean {
  const region = placementRegion(world);
  // Written so that NaN coordinates fail.
  const inside =
    pos.x >= region.minX && pos.x <= region.maxX && pos.y >= region.minY && pos.y <= region.maxY;
  return (
    inside &&
    world.table.pockets.every((p) => distance(p.center, pos) > p.captureRadius) &&
    otherBalls(world, id).every((other) => distance(other, pos) >= 2 * world.config.ballRadius)
  );
}

/**
 * The legal position closest to `desired`, or null if there is none.
 *
 * The allowed area is a rectangle with a disc cut out around each other ball.
 * Its closest point to `desired` is `desired` itself, a projection onto one
 * boundary, or a point where two boundaries cross, so checking those is exact.
 */
export function nearestLegalPlacement(world: World, id: number, desired: Vec2): Vec2 | null {
  if (!Number.isFinite(desired.x) || !Number.isFinite(desired.y)) return null;
  const { minX, maxX, minY, maxY } = placementRegion(world);
  const clamped = {
    x: Math.min(maxX, Math.max(minX, desired.x)),
    y: Math.min(maxY, Math.max(minY, desired.y)),
  };
  if (isLegalPlacement(world, id, clamped)) return clamped;

  const centers = otherBalls(world, id);
  const reach = 2 * world.config.ballRadius + CLEARANCE;
  const candidates: Vec2[] = [
    { x: minX, y: clamped.y },
    { x: maxX, y: clamped.y },
    { x: clamped.x, y: minY },
    { x: clamped.x, y: maxY },
    { x: minX, y: minY },
    { x: minX, y: maxY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
  ];

  centers.forEach((c, i) => {
    // If the pointer is exactly on a ball's centre, any direction is as close as any other.
    const d = distance(c, desired);
    const ux = d > 0 ? (desired.x - c.x) / d : 1;
    const uy = d > 0 ? (desired.y - c.y) / d : 0;
    candidates.push({ x: c.x + ux * reach, y: c.y + uy * reach });

    for (const x of [minX, maxX]) {
      const h = Math.sqrt(reach ** 2 - (x - c.x) ** 2);
      if (h >= 0) candidates.push({ x, y: c.y + h }, { x, y: c.y - h });
    }
    for (const y of [minY, maxY]) {
      const h = Math.sqrt(reach ** 2 - (y - c.y) ** 2);
      if (h >= 0) candidates.push({ x: c.x + h, y }, { x: c.x - h, y });
    }
    for (const other of centers.slice(i + 1)) {
      const gap = distance(c, other);
      const h = Math.sqrt(reach ** 2 - (gap / 2) ** 2);
      if (!(h >= 0) || gap === 0) continue;
      const nx = -(other.y - c.y) / gap;
      const ny = (other.x - c.x) / gap;
      const mx = (c.x + other.x) / 2;
      const my = (c.y + other.y) / 2;
      candidates.push({ x: mx + nx * h, y: my + ny * h }, { x: mx - nx * h, y: my - ny * h });
    }
  });

  let best: Vec2 | null = null;
  let bestDistance = Infinity;
  for (const candidate of candidates) {
    const d = distance(candidate, desired);
    if (d < bestDistance && isLegalPlacement(world, id, candidate)) {
      best = candidate;
      bestDistance = d;
    }
  }
  return best;
}

/** Moves a ball as close to `desired` as the rules allow. Returns false if it cannot move. */
export function placeBall(world: World, id: number, desired: Vec2): boolean {
  const ball = findBall(world, id);
  const target = nearestLegalPlacement(world, id, desired);
  if (!ball || !target) return false;
  ball.pos = target;
  ball.vel = { x: 0, y: 0 };
  ball.spin = { x: 0, y: 0, z: 0 };
  ball.pocketId = null;
  return true;
}
