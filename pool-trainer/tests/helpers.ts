import { FixedStepper, stepWorld, type SimEvent } from '../src/physics/simulation';
import { distance } from '../src/physics/vec';
import { isAtRest, isOnTable, type World } from '../src/physics/World';

/** Steps until every ball stops. Throws if that takes implausibly long. */
export function runToRest(world: World, onStep?: () => void): SimEvent[] {
  const events: SimEvent[] = [];
  const limit = 300 / world.config.timestep;
  let steps = 0;
  while (!isAtRest(world)) {
    if (steps++ > limit) throw new Error('Balls were still moving after 300 simulated seconds.');
    stepWorld(world, events);
    onStep?.();
  }
  return events;
}

/** Runs the world with a given frame rate, as the app does, until every ball stops. */
export function runAtFrameRate(world: World, frameSeconds: number): SimEvent[] {
  const events: SimEvent[] = [];
  const stepper = new FixedStepper();
  while (!isAtRest(world)) stepper.advance(world, frameSeconds, events);
  return events;
}

/** Deepest overlap between any two balls on the table (m). Negative means a gap. */
export function deepestOverlap(world: World): number {
  const balls = world.balls.filter(isOnTable);
  let deepest = -Infinity;
  balls.forEach((a, i) => {
    for (const b of balls.slice(i + 1)) {
      deepest = Math.max(deepest, 2 * world.config.ballRadius - distance(a.pos, b.pos));
    }
  });
  return deepest;
}

/** Kinetic energy per unit mass. */
export const energy = (world: World): number =>
  world.balls.reduce((sum, { vel }) => sum + (vel.x ** 2 + vel.y ** 2) / 2, 0);

/** Small seeded generator, so randomised tests repeat exactly. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
