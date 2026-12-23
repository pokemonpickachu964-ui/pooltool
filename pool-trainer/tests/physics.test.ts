import { describe, expect, it } from 'vitest';
import { Session } from '../src/app/state';
import { PracticeTable } from '../src/input/PracticeTable';
import { LAYOUTS } from '../src/physics/layouts';
import { isLegalPlacement } from '../src/physics/placement';
import { FixedStepper, stepWorld, strikeCueBall, type SimEvent } from '../src/physics/simulation';
import { distance, length } from '../src/physics/vec';
import { createWorld, findBall, isAtRest, isOnTable } from '../src/physics/World';
import {
  deepestOverlap,
  energy,
  FRICTIONLESS,
  NATURAL_ROLL,
  runAtFrameRate,
  runToRest,
  seededRandom,
} from './helpers';

const RACK = LAYOUTS[0].balls;

describe('1. rolling friction', () => {
  it('reduces speed on every step until the ball stops', () => {
    const world = createWorld([{ id: 0, x: 0.3, y: 0.6 }]);
    strikeCueBall(world, 0, 0.5);
    const cue = findBall(world, 0)!;
    let previous = length(cue.vel);
    runToRest(world, () => {
      expect(length(cue.vel)).toBeLessThan(previous);
      previous = length(cue.vel);
    });
    expect(cue.vel).toEqual({ x: 0, y: 0 });
  });

  it('matches the constant-deceleration stopping distance and time', () => {
    const world = createWorld([{ id: 0, x: 0.3, y: 0.6 }]);
    const { rollingFriction, gravity, timestep } = world.config;
    const deceleration = rollingFriction * gravity;
    const speed = 0.5;
    strikeCueBall(world, 0, speed, NATURAL_ROLL);
    runToRest(world);
    expect(findBall(world, 0)!.pos.x - 0.3).toBeCloseTo(speed ** 2 / (2 * deceleration), 5);
    expect(Math.abs(world.stepCount * timestep - speed / deceleration)).toBeLessThan(2 * timestep);
  });
});

describe('2. cushion collision', () => {
  it('reverses the normal velocity and applies the configured loss', () => {
    for (const cushionRestitution of [0.5, 0.8, 1]) {
      const world = createWorld([{ id: 0, x: 0.8, y: 0.1 }], {
        ...FRICTIONLESS,
        cushionRestitution,
        cushionFriction: 0,
      });
      strikeCueBall(world, -Math.PI / 3, 2);
      const cue = findBall(world, 0)!;
      const before = { ...cue.vel };
      const events: SimEvent[] = [];
      while (events.length === 0) stepWorld(world, events);

      expect(events[0]).toMatchObject({ type: 'cushion', ballId: 0 });
      expect(before.y).toBeLessThan(0);
      expect(cue.vel.y).toBeCloseTo(-cushionRestitution * before.y, 10);
      expect(cue.vel.x).toBeCloseTo(before.x, 10);
      // Energy in the normal direction scales with the square of the restitution.
      expect(cue.vel.y ** 2 / before.y ** 2).toBeCloseTo(cushionRestitution ** 2, 10);
    }
  });

  it('bounces where the ball touches the cushion, not where the step ends', () => {
    // One 0.5 s step: 0.25 m down to contact, then back up for the remaining time.
    const world = createWorld([{ id: 0, x: 0.8, y: 0.028575 + 0.25 }], {
      ...FRICTIONLESS,
      cushionRestitution: 0.5,
      timestep: 0.5,
    });
    strikeCueBall(world, -Math.PI / 2, 1);
    stepWorld(world);
    expect(findBall(world, 0)!.pos.y).toBeCloseTo(0.028575 + 0.25 * 0.5, 10);
  });
});

describe('3. ball-ball collision', () => {
  it.each([0, 0.5, 0.95, 1])('separates head-on balls consistently with e = %f', (e) => {
    const world = createWorld(
      [
        { id: 0, x: 0.6, y: 0.6 },
        { id: 1, x: 0.9, y: 0.6 },
      ],
      { ...FRICTIONLESS, ballRestitution: e },
    );
    strikeCueBall(world, 0, 1.5);
    const events: SimEvent[] = [];
    while (events.length === 0) stepWorld(world, events);
    const [a, b] = [findBall(world, 0)!, findBall(world, 1)!];

    expect(events).toHaveLength(1);
    expect(b.vel.x - a.vel.x).toBeCloseTo(e * 1.5, 10);
    expect(a.vel.x + b.vel.x).toBeCloseTo(1.5, 10);
    for (let i = 0; i < 60; i++) {
      stepWorld(world);
      expect(deepestOverlap(world)).toBeLessThan(1e-9);
    }
  });

  it('stops the cue ball exactly at the contact point on a full elastic hit', () => {
    const world = createWorld(
      [
        { id: 0, x: 0.6, y: 0.6 },
        { id: 1, x: 0.9, y: 0.6 },
      ],
      { ...FRICTIONLESS, ballRestitution: 1, timestep: 0.5 },
    );
    strikeCueBall(world, 0, 1);
    stepWorld(world);
    const travel = 0.3 - 2 * world.config.ballRadius;
    expect(findBall(world, 0)!.pos.x).toBeCloseTo(0.6 + travel, 10);
    expect(findBall(world, 1)!.pos.x).toBeCloseTo(0.9 + (0.5 - travel), 10);
  });

  it('sends balls apart at 90 degrees on an elastic cut shot', () => {
    const world = createWorld(
      [
        { id: 0, x: 0.6, y: 0.6 },
        { id: 1, x: 0.9, y: 0.63 },
      ],
      { ...FRICTIONLESS, ballRestitution: 1 },
    );
    strikeCueBall(world, 0, 1);
    const events: SimEvent[] = [];
    while (events.length === 0) stepWorld(world, events);
    const [a, b] = [findBall(world, 0)!.vel, findBall(world, 1)!.vel];
    expect(length(b)).toBeGreaterThan(0.1);
    expect(a.x * b.x + a.y * b.y).toBeCloseTo(0, 10);
  });

  it('clears an overlap instead of letting it persist', () => {
    const world = createWorld([
      { id: 0, x: 0.6, y: 0.6 },
      { id: 1, x: 0.64, y: 0.6 },
    ]);
    expect(deepestOverlap(world)).toBeGreaterThan(0.01);
    stepWorld(world);
    expect(deepestOverlap(world)).toBeLessThan(1e-9);
  });
});

describe('4. pocketed balls', () => {
  it('leave active simulation', () => {
    const world = createWorld([
      { id: 0, x: 0.6, y: 0.6 },
      { id: 1, x: 0.2, y: 0.2 },
    ]);
    strikeCueBall(world, (-3 * Math.PI) / 4, 1.5);
    const events = runToRest(world);
    const ball = findBall(world, 1)!;

    expect(events).toContainEqual(
      expect.objectContaining({ type: 'pocket', ballId: 1, pocketId: 'bottom-head' }),
    );
    expect(ball.pocketId).toBe('bottom-head');
    expect(ball.vel).toEqual({ x: 0, y: 0 });

    // Nothing moves it afterwards and it no longer blocks other balls.
    const resting = { ...ball.pos };
    const cue = findBall(world, 0)!;
    cue.pos = { x: 0.3, y: 0.3 };
    cue.pocketId = null;
    strikeCueBall(world, (-3 * Math.PI) / 4, 1.5);
    const later = runToRest(world);
    expect(later.filter((event) => event.type === 'ball')).toEqual([]);
    expect(cue.pocketId).toBe('bottom-head');
    expect(ball.pos).toEqual(resting);
  });

  it('stop blocking other balls within the same step', () => {
    // Both balls reach the pocket inside one long step, one behind the other.
    const world = createWorld(
      [
        { id: 0, x: 0.3, y: 0.3 },
        { id: 1, x: 0.2, y: 0.2 },
      ],
      { ...FRICTIONLESS, timestep: 1 },
    );
    for (const ball of world.balls) ball.vel = { x: -1, y: -1 };
    const events: SimEvent[] = [];
    stepWorld(world, events);
    expect(events.map((event) => [event.type, event.ballId])).toEqual([
      ['pocket', 1],
      ['pocket', 0],
    ]);
  });
});

describe('5. reset', () => {
  it.each(LAYOUTS.map((layout) => layout.id))('restores the initial state of "%s"', (layoutId) => {
    const session = new Session();
    session.selectLayout(layoutId);
    const initial = structuredClone(session.world);

    placeCueBallElsewhere(session);
    session.setAim(3);
    session.setSpeed(6);
    expect(session.strike()).toBe(true);
    for (let i = 0; i < 200; i++) session.advance(1 / 60);
    expect(session.world).not.toEqual(initial);

    session.reset();
    expect(session.world).toEqual(initial);
    expect(session).toMatchObject({ phase: 'setup', aimDegrees: 0, lastShot: null });
  });

  function placeCueBallElsewhere(session: Session): void {
    const table = new PracticeTable(session);
    const { pos } = session.cueBall;
    table.press(pos, 0.03, 0.005);
    table.move({ x: pos.x - 0.2, y: pos.y + 0.1 });
    table.release();
  }
});

describe('6. dragging', () => {
  it('never places a ball outside the legal region', () => {
    const random = seededRandom(6);
    const session = new Session();
    const table = new PracticeTable(session);
    // Worked out here rather than taken from the code under test.
    const r = 0.028575;
    const region = { minX: r, maxX: 2.54 - r, minY: r, maxY: 1.27 - r };

    for (let i = 0; i < 400; i++) {
      const ball = session.world.balls[Math.floor(random() * session.world.balls.length)]!;
      table.press({ ...ball.pos }, 0.03, 0.005);
      expect(table.draggedBallId).toBeNull();
      for (let j = 0; j < 5; j++) {
        // Targets range from the middle of the rack to well beyond the rails.
        table.move({ x: -1 + random() * 4.5, y: -1 + random() * 3.3 });
        expect(ball.pos.x).toBeGreaterThanOrEqual(region.minX);
        expect(ball.pos.x).toBeLessThanOrEqual(region.maxX);
        expect(ball.pos.y).toBeGreaterThanOrEqual(region.minY);
        expect(ball.pos.y).toBeLessThanOrEqual(region.maxY);
        expect(isLegalPlacement(session.world, ball.id, ball.pos)).toBe(true);
      }
      table.release();
    }
  });
});

describe('robustness', () => {
  it('keeps every ball on the table, apart and losing energy through hard breaks', () => {
    for (let i = 0; i < 60; i++) {
      const world = createWorld(RACK);
      strikeCueBall(world, ((i * 6 + 0.37) * Math.PI) / 180, 8);
      const { tableLength: L, tableWidth: W, ballRadius: R } = world.config;
      let previous = energy(world);
      const broken = { energyGain: 0, overlap: 0, outside: 0 };
      runToRest(world, () => {
        const now = energy(world);
        broken.energyGain = Math.max(broken.energyGain, now - previous);
        previous = now;
        broken.overlap = Math.max(broken.overlap, deepestOverlap(world));
        for (const { pos } of world.balls.filter(isOnTable)) {
          // A centre can pass the nose line only inside a pocket mouth.
          const inside = pos.x > -R && pos.x < L + R && pos.y > -R && pos.y < W + R;
          if (!inside) broken.outside++;
        }
      });
      expect(broken.outside).toBe(0);
      expect(broken.overlap).toBeLessThan(1e-9);
      expect(broken.energyGain).toBeLessThan(1e-12);
      expect(world.cappedSteps).toBe(0);
    }
  }, 60_000);

  it('does not tunnel at speeds far beyond the app limit', () => {
    // 200 m/s covers 29 ball radii per step, so discrete overlap checks would miss.
    const world = createWorld([
      { id: 0, x: 0.3, y: 0.6 },
      { id: 1, x: 1.7, y: 0.6 },
    ]);
    strikeCueBall(world, 0, 200);
    const events: SimEvent[] = [];
    stepWorld(world, events);
    stepWorld(world, events);
    expect(events[0]).toMatchObject({ type: 'ball', ballId: 0, otherId: 1 });
  });

  it('settles a frozen cluster without exhausting its collision budget', () => {
    const r = createWorld([]).config.ballRadius;
    const touching = [1, 2, 3, 4, 5].map((id) => ({ id, x: 1 + id * 2 * r, y: r }));
    const world = createWorld([{ id: 0, x: 0.6, y: r }, ...touching]);
    strikeCueBall(world, 0, 8);
    runToRest(world, () => expect(deepestOverlap(world)).toBeLessThan(1e-9));
    expect(world.cappedSteps).toBe(0);
  });
});

describe('determinism', () => {
  const play = (run: (world: ReturnType<typeof createWorld>) => unknown) => {
    const world = createWorld(RACK);
    strikeCueBall(world, 0.02, 7);
    run(world);
    return world.balls;
  };

  it('gives bit-identical results when a shot is repeated', () => {
    expect(play(runToRest)).toStrictEqual(play(runToRest));
  });

  it('gives bit-identical results at any frame rate', () => {
    const reference = play(runToRest);
    for (const frame of [1 / 144, 1 / 60, 1 / 23]) {
      expect(play((world) => runAtFrameRate(world, frame))).toStrictEqual(reference);
    }
  });

  it.each([30, 60, 144])('plays in real time at %i frames per second', (rate) => {
    const world = createWorld([{ id: 0, x: 0.3, y: 0.6 }]);
    strikeCueBall(world, 0, 3);
    const stepper = new FixedStepper();
    for (let i = 0; i < rate; i++) stepper.advance(world, 1 / rate);
    expect(Math.abs(world.stepCount * world.config.timestep - 1)).toBeLessThan(0.01);
  });

  it('clamps a long frame instead of simulating it all at once', () => {
    const session = new Session();
    session.setSpeed(8);
    session.strike();
    session.advance(30);
    const { maxFrameTime, timestep } = session.world.config;
    expect(session.world.stepCount).toBeLessThanOrEqual(Math.round(maxFrameTime / timestep));
    expect(isAtRest(session.world)).toBe(false);
  });
});

describe('layouts', () => {
  it.each(LAYOUTS.map((layout) => [layout.id, layout.balls] as const))(
    'starts every ball of "%s" in a legal position',
    (_id, balls) => {
      const world = createWorld(balls);
      for (const ball of world.balls) {
        expect(isLegalPlacement(world, ball.id, ball.pos)).toBe(true);
      }
      expect(isAtRest(world)).toBe(true);
    },
  );
});

describe('table geometry', () => {
  it('has pocket mouths of the configured width', () => {
    const { config, table } = createWorld([]);
    const noses = table.cushions.map((cushion) => cushion.segments[1]);
    noses.forEach((nose, i) => {
      const next = noses[(i + 1) % noses.length]!;
      // Cushions run counter-clockwise, so each one ends where the next mouth begins.
      const isSide = i === 0 || i === 3;
      expect(distance(nose.b, next.a)).toBeCloseTo(
        isSide ? config.sideMouth : config.cornerMouth,
        10,
      );
    });
  });
});
