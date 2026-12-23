import { describe, expect, it } from 'vitest';
import { Session } from '../src/app/state';
import { planPot } from '../src/physics/aiming';
import { LAYOUTS } from '../src/physics/layouts';
import { Forecast, nearbyShots, predictShot, type BallPath } from '../src/physics/prediction';
import { stepWorld, strikeCueBall } from '../src/physics/simulation';
import { distance, type Vec2 } from '../src/physics/vec';
import { createWorld, findBall, isAtRest, type World } from '../src/physics/World';
import { FRICTIONLESS, seededRandom } from './helpers';

const RAD = Math.PI / 180;
const R = 0.028575;
const TOLERANCE = { angle: 0.25 * RAD, speed: 0.05 };

const pathOf = (paths: readonly BallPath[], id: number): BallPath =>
  paths.find((path) => path.ballId === id)!;
const endOf = (path: BallPath): Vec2 => path.points.at(-1)!;

/** Makes any write to the world throw, however deep. */
function deepFreeze<T extends object>(value: T): T {
  for (const child of Object.values(value)) {
    if (typeof child === 'object' && child !== null) deepFreeze(child);
  }
  return Object.freeze(value);
}

describe('predictions leave the live table alone', () => {
  it('never writes to the world it is given', () => {
    for (const { balls } of LAYOUTS) {
      const world = createWorld(balls);
      const before = structuredClone(world);
      deepFreeze(world);
      expect(predictShot(world, 0.1, 6)!.paths.length).toBeGreaterThan(0);
      const forecast = new Forecast(world, 0.1, 6, TOLERANCE);
      while (!forecast.isComplete) forecast.computeNext();
      expect(world).toStrictEqual(before);
    }
  });

  it('does not change a session when its forecast is read', () => {
    const session = new Session();
    const { world } = session;
    const before = structuredClone(world);
    const forecast = session.forecast!;
    while (!forecast.isComplete) forecast.computeNext();
    expect(session.world).toBe(world);
    expect(world).toStrictEqual(before);
    expect(session).toMatchObject({ phase: 'setup', lastShot: null, canReplay: false });
  });

  it('keeps simulating the original setup if balls move before it finishes', () => {
    const world = createWorld(LAYOUTS[1].balls);
    const run = (disturb: boolean) => {
      const forecast = new Forecast(world, 0.2, 3, TOLERANCE);
      if (disturb) findBall(world, 2)!.pos = { x: 0.2, y: 0.2 };
      while (!forecast.isComplete) forecast.computeNext();
      return forecast.shots;
    };
    const undisturbed = run(false);
    expect(run(true)).toStrictEqual(undisturbed);
  });
});

describe('predictions match the live simulation', () => {
  it('ends every ball in exactly the predicted place', () => {
    const random = seededRandom(21);
    for (let i = 0; i < 30; i++) {
      const session = new Session();
      session.selectLayout(LAYOUTS[i % 3]!.id);
      session.setAim((random() - 0.5) * 40);
      session.setSpeed(1 + random() * 7);
      const start = structuredClone(session.world.balls);
      const { intended } = session.forecast!;

      session.strike();
      while (session.phase === 'running') session.advance(1 / 60);

      for (const [index, ball] of session.world.balls.entries()) {
        const path = intended.paths.find(({ ballId }) => ballId === ball.id);
        expect(ball.pos).toStrictEqual(path ? endOf(path) : start[index]!.pos);
        expect(ball.pocketId).toBe(path?.pocketId ?? null);
      }
    }
  });

  it('draws paths that the balls actually follow', () => {
    const world = createWorld(LAYOUTS[1].balls);
    const prediction = predictShot(world, 13 * RAD, 4)!;
    const offPath = ({ x, y }: Vec2, points: readonly Vec2[]): number =>
      Math.min(
        ...points.slice(1).map((b, i) => {
          const a = points[i]!;
          const [dx, dy] = [b.x - a.x, b.y - a.y];
          const t = ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy);
          const s = Math.min(1, Math.max(0, t));
          return Math.hypot(x - a.x - s * dx, y - a.y - s * dy);
        }),
      );
    let worst = 0;
    strikeCueBall(world, 13 * RAD, 4);
    while (!isAtRest(world)) {
      stepWorld(world);
      for (const path of prediction.paths) {
        worst = Math.max(worst, offPath(findBall(world, path.ballId)!.pos, path.points));
      }
    }
    expect(prediction.paths.length).toBeGreaterThan(1);
    // Curves are drawn as short straight lines, to within a tenth of a millimetre.
    expect(worst).toBeLessThan(1e-4);
  });
});

describe('representative shots', () => {
  it('predicts a straight pot, with the cue ball following it in unless it is drawn back', () => {
    const world = createWorld([
      { id: 0, x: 0.6, y: 0.6 },
      { id: 1, x: 0.2, y: 0.2 },
    ]);
    const centre = predictShot(world, 225 * RAD, 1.2)!;
    expect(pathOf(centre.paths, 1).pocketId).toBe('bottom-head');
    expect(pathOf(centre.paths, 0).pocketId).toBe('bottom-head');

    const draw = { side: 0, height: -0.5 };
    const { paths, firstContact, complete } = predictShot(world, 225 * RAD, 1.2, draw)!;
    expect(complete).toBe(true);
    expect(pathOf(paths, 1).pocketId).toBe('bottom-head');
    expect(pathOf(paths, 0).pocketId).toBeNull();
    expect(firstContact!.ballId).toBe(1);
    expect(firstContact!.cutAngle).toBeCloseTo(0, 8);
    expect(distance(firstContact!.cuePos, { x: 0.2, y: 0.2 })).toBeCloseTo(2 * R, 10);
  });

  it('measures the cut angle of an offset hit', () => {
    // Centre lines one ball radius apart: sin(cut) = R / 2R, so the cut is 30°.
    const world = createWorld([
      { id: 0, x: 0.6, y: 0.6 },
      { id: 1, x: 1.2, y: 0.6 + R },
    ]);
    const { firstContact, paths } = predictShot(world, 0, 1)!;
    expect(firstContact!.cutAngle / RAD).toBeCloseTo(30, 8);
    const [from, to] = pathOf(paths, 1).points;
    expect(Math.atan2(to!.y - from!.y, to!.x - from!.x) / RAD).toBeCloseTo(30, 6);
  });

  it('follows a collision on to a third ball', () => {
    const world = createWorld([
      { id: 0, x: 0.5, y: 0.6 },
      { id: 1, x: 0.9, y: 0.6 },
      { id: 2, x: 1.3, y: 0.6 },
      { id: 3, x: 2.2, y: 1.1 },
    ]);
    const { paths } = predictShot(world, 0, 2.5)!;
    expect(paths.map((path) => path.ballId)).toEqual([0, 1, 2]);
    // Ball 1 stops short after passing its speed to ball 2.
    expect(pathOf(paths, 1).points[1]!.x).toBeCloseTo(1.3 - 2 * R, 10);
    // Ball 2 runs straight to the foot cushion before it comes back.
    expect(pathOf(paths, 2).points[1]!.x).toBeCloseTo(2.54 - R, 10);
  });

  it('predicts a bank shot into the opposite side pocket', () => {
    // Without friction the bank angle can be worked out by hand.
    const smooth = { ...FRICTIONLESS, cushionFriction: 0 };
    const world = createWorld([]);
    const { cushionRestitution: e, tableLength: L, tableWidth: W } = world.config;
    const target = { x: 1.6, y: 0.5 };
    // The cushion returns only a share of the upward speed, so the way back
    // drifts further sideways than a mirror would suggest.
    const up = W - R - target.y;
    const down = (W - R) / e;
    const drift = (L / 2 - target.x) / (up + down);
    const norm = Math.hypot(drift, 1);
    const angle = Math.atan2(1, drift);
    const cue = { x: target.x - (drift / norm) * 0.3, y: target.y - 0.3 / norm };
    const setup = [{ id: 0, ...cue }, { id: 1, ...target }];
    const { paths } = predictShot(createWorld(setup, smooth), angle, 2)!;

    const banked = pathOf(paths, 1);
    expect(banked.pocketId).toBe('bottom-side');
    expect(banked.points).toHaveLength(3);
    expect(banked.points[1]!.y).toBeCloseTo(W - R, 10);

    // With friction the ball still carries its roll into the cushion after it
    // bounces, so the bank comes back wider and has to be aimed 1.2° straighter.
    const bankAt = (degrees: number): BallPath => {
      const [dx, dy] = [Math.cos(degrees * RAD), Math.sin(degrees * RAD)];
      const behind = { id: 0, x: target.x - 0.3 * dx, y: target.y - 0.3 * dy };
      const real = createWorld([behind, { id: 1, ...target }]);
      return pathOf(predictShot(real, degrees * RAD, 2)!.paths, 1);
    };
    expect(angle / RAD).toBeCloseTo(98.2, 1);
    expect(bankAt(98.2).pocketId).not.toBe('bottom-side');
    const real = bankAt(97);
    expect(real.pocketId).toBe('bottom-side');
    expect(real.points.filter(({ y }) => Math.abs(y - (W - R)) < 1e-9)).toHaveLength(1);
  });

  it('predicts a scratch', () => {
    const world = createWorld([{ id: 0, x: 0.4, y: 0.4 }]);
    const forecast = new Forecast(world, 225 * RAD, 1, TOLERANCE);
    while (!forecast.isComplete) forecast.computeNext();
    expect(pathOf(forecast.intended.paths, 0).pocketId).toBe('bottom-head');
    expect(forecast.intended.firstContact).toBeNull();
    expect(forecast.count(null, null)).toEqual({ shots: 15, scratches: 15, pots: 0 });
  });

  it('returns null when there is no shot to predict', () => {
    const world = createWorld([{ id: 0, x: 0.4, y: 0.4 }]);
    expect(predictShot(world, 0, 0)).toBeNull();
    findBall(world, 0)!.pocketId = 'top-side';
    expect(predictShot(world, 0, 1)).toBeNull();
  });
});

describe('uncertainty spread', () => {
  const longPot = (): World =>
    createWorld([
      { id: 0, x: 0.4, y: 0.635 },
      { id: 1, x: 1.9, y: 0.9 },
    ]);
  const forecastFor = (degrees: number, speed: number): Forecast => {
    const world = longPot();
    const plan = planPot(world, 1, 'top-foot')!;
    const forecast = new Forecast(world, plan.angle, 2, { angle: degrees * RAD, speed });
    while (!forecast.isComplete) forecast.computeNext();
    return forecast;
  };
  /** Widest distance between any two finishing points of the cue ball. */
  const width = ({ shots }: Forecast): number => {
    const ends = shots.map((shot) => endOf(pathOf(shot.paths, 0)));
    return Math.max(...ends.flatMap((a) => ends.map((b) => distance(a, b))));
  };

  it('covers the whole tolerance evenly, with the intended shot first', () => {
    const shots = nearbyShots(1, 2, { angle: 0.1, speed: 0.05 });
    expect(shots).toHaveLength(15);
    expect(shots[0]).toEqual({ angle: 1, speed: 2 });
    const angles = [...new Set(shots.map((shot) => shot.angle.toFixed(6)))].sort();
    const speeds = [...new Set(shots.map((shot) => shot.speed.toFixed(6)))].sort();
    expect(angles).toEqual(['0.900000', '0.950000', '1.000000', '1.050000', '1.100000']);
    expect(speeds).toEqual(['1.900000', '2.000000', '2.100000']);
  });

  it('simulates every nearby shot rather than copying the intended one', () => {
    const { shots, intended } = forecastFor(0.25, 0.05);
    expect(shots).toHaveLength(15);
    expect(shots[0]).toBe(intended);
    const ends = new Set(shots.map((shot) => JSON.stringify(endOf(pathOf(shot.paths, 0)))));
    expect(ends.size).toBe(15);
  });

  it('collapses without tolerance and widens as tolerance grows', () => {
    expect(width(forecastFor(0, 0))).toBe(0);
    const narrow = width(forecastFor(0.02, 0.01));
    expect(narrow).toBeGreaterThan(0);
    expect(width(forecastFor(0.1, 0.05))).toBeGreaterThan(narrow);
  });

  it('shows that a makeable shot can still be missed', () => {
    const safe = forecastFor(0.01, 0.01).count(1, 'top-foot');
    const risky = forecastFor(1, 0.05).count(1, 'top-foot');
    expect(safe.pots).toBe(15);
    expect(risky.pots).toBeGreaterThan(0);
    expect(risky.pots).toBeLessThan(15);
  });

  it('counts only the chosen pocket, or any pocket if none is chosen', () => {
    const forecast = forecastFor(0.01, 0.01);
    expect(forecast.count(1, 'bottom-head').pots).toBe(0);
    expect(forecast.count(1, null).pots).toBe(15);
    expect(forecast.count(null, null).pots).toBe(0);
  });
});

describe('ghost ball', () => {
  it('pots the ball in the chosen pocket whenever it reports a direct shot', () => {
    const random = seededRandom(77);
    const { pockets } = createWorld([]).table;
    let tried = 0;
    for (let i = 0; i < 1200; i++) {
      const at = (): Vec2 => ({ x: R + random() * (2.54 - 2 * R), y: R + random() * (1.27 - 2 * R) });
      const [cue, target] = [at(), at()];
      if (distance(cue, target) < 0.15) continue;
      const pocket = pockets[i % 6]!;
      const world = createWorld([{ id: 0, ...cue }, { id: 1, ...target }]);
      const plan = planPot(world, 1, pocket.id)!;
      // Thin cuts and shallow side-pocket angles are possible but not dependable.
      const slant = Math.atan2(Math.abs(target.x - 1.27), Math.abs(target.y - pocket.mouth.y));
      if (plan.problem || plan.cutAngle > 60 * RAD) continue;
      if (pocket.id.endsWith('side') && slant > 55 * RAD) continue;
      tried++;
      expect(distance(plan.ghost, target)).toBeCloseTo(2 * R, 10);

      const { paths, firstContact } = predictShot(world, plan.angle, 3)!;
      expect(distance(firstContact!.cuePos, plan.ghost)).toBeLessThan(1e-7);
      expect(firstContact!.cutAngle).toBeCloseTo(plan.cutAngle, 5);
      expect(pathOf(paths, 1).pocketId).toBe(pocket.id);
    }
    expect(tried).toBeGreaterThan(200);
  });

  it('reports cuts of 90 degrees or more as impossible', () => {
    // The pocket lies along the diagonal from the target, so the ghost ball is at
    // 0.8 + 2R/√2 = 0.8404 on both axes. The cut is exactly 90 degrees for a cue
    // ball where x + y = 1.6808.
    const cutFrom = (x: number, y: number) =>
      planPot(createWorld([{ id: 0, x, y }, { id: 1, x: 0.8, y: 0.8 }]), 1, 'bottom-head')!;
    const thin = cutFrom(0.5, 1.2);
    expect(thin.cutAngle / RAD).toBeCloseTo(88.4, 1);
    expect(thin.problem).toBeNull();
    const impossible = cutFrom(0.5, 1.16);
    expect(impossible.cutAngle / RAD).toBeCloseTo(91.8, 1);
    expect(impossible.problem).toBe('cut');
  });

  it('reports when a cushion or ball leaves no room behind the target', () => {
    const frozen = createWorld([
      { id: 0, x: 0.3, y: 1.1 },
      { id: 1, x: 1.27, y: 1.27 - R },
    ]);
    const plan = planPot(frozen, 1, 'bottom-foot')!;
    expect(plan.cutAngle / RAD).toBeLessThan(90);
    expect(plan.problem).toBe('room');

    const blocked = createWorld([
      { id: 0, x: 1.2, y: 1.2 },
      { id: 1, x: 0.5, y: 0.5 },
      { id: 2, x: 0.55, y: 0.55 },
    ]);
    expect(planPot(blocked, 1, 'bottom-head')!.problem).toBe('room');
  });

  it('needs a target ball and cue ball that are on the table', () => {
    const world = createWorld([
      { id: 0, x: 0.4, y: 0.4 },
      { id: 1, x: 0.8, y: 0.8 },
    ]);
    expect(planPot(world, 0, 'top-side')).toBeNull();
    expect(planPot(world, 9, 'top-side')).toBeNull();
    findBall(world, 1)!.pocketId = 'top-side';
    expect(planPot(world, 1, 'top-side')).toBeNull();
  });
});
