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

/** Turns off friction with the cloth, to look at collisions on their own. */
export const FRICTIONLESS = { slidingFriction: 0, rollingFriction: 0 } as const;

/** Tip height that starts the cue ball rolling at once instead of sliding. */
export const NATURAL_ROLL = { side: 0, height: 2 / 5 } as const;

/** Kinetic energy per unit mass, from movement and from spin. */
export const energy = ({ balls, config }: World): number =>
  balls.reduce(
    (sum, { vel, spin }) =>
      sum +
      (vel.x ** 2 + vel.y ** 2) / 2 +
      (config.ballRadius ** 2 * (spin.x ** 2 + spin.y ** 2 + spin.z ** 2)) / 5,
    0,
  );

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
