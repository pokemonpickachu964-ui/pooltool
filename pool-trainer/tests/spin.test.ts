import { describe, expect, it } from 'vitest';
import { Session } from '../src/app/state';
import { resolveCushion } from '../src/physics/collisions';
import { DEFAULT_CONFIG } from '../src/physics/config';
import { placeBall } from '../src/physics/placement';
import { Forecast, predictShot } from '../src/physics/prediction';
import {
  isCurving,
  stepWorld,
  strikeCueBall,
  type SimEvent,
  type TipOffset,
} from '../src/physics/simulation';
import { length } from '../src/physics/vec';
import { createWorld, findBall, isAtRest, type Ball, type World } from '../src/physics/World';
import { energy, NATURAL_ROLL, runToRest, seededRandom } from './helpers';

const RAD = Math.PI / 180;
const { ballRadius: R, gravity: g, slidingFriction: MU, timestep } = DEFAULT_CONFIG;

const DRAW = { side: 0, height: -0.4 };
const slipOf = ({ vel, spin }: Ball): number =>
  Math.hypot(vel.x - R * spin.y, vel.y + R * spin.x);

const runUntil = (world: World, done: () => boolean): void => {
  for (let i = 0; !done(); i++) {
    if (i > 100_000) throw new Error('Condition was never met.');
    stepWorld(world);
  }
};

describe('sliding and rolling', () => {
  it('turns a centre-ball hit into rolling at 5/7 of its speed, at the known time and place', () => {
    const world = createWorld([{ id: 0, x: 0.3, y: 0.6 }], { rollingFriction: 0 });
    strikeCueBall(world, 0, 2);
    const cue = findBall(world, 0)!;
    runUntil(world, () => slipOf(cue) < 1e-9);
    expect(length(cue.vel)).toBeCloseTo((5 / 7) * 2, 10);
    expect(Math.abs(world.stepCount * timestep - (2 * 2) / (7 * MU * g))).toBeLessThan(timestep);
    // Distance covered while sliding, plus the rest of the last step at rolling speed.
    const slide = (12 * 2 ** 2) / (49 * MU * g);
    const spare = world.stepCount * timestep - (2 * 2) / (7 * MU * g);
    expect(cue.pos.x - 0.3).toBeCloseTo(slide + spare * (10 / 7), 4);
  });

  it('rolls from the start when struck 2/5 of a radius above centre', () => {
    const world = createWorld([{ id: 0, x: 0.3, y: 0.6 }]);
    strikeCueBall(world, 0.4, 1, NATURAL_ROLL);
    const cue = findBall(world, 0)!;
    expect(slipOf(cue)).toBeLessThan(1e-12);
    for (let i = 0; i < 100; i++) {
      stepWorld(world);
      expect(slipOf(cue)).toBeLessThan(1e-12);
    }
  });

  it('keeps a struck ball on a straight line whatever the spin, because the cue is level', () => {
    const world = createWorld([{ id: 0, x: 0.3, y: 0.6 }]);
    strikeCueBall(world, 0, 2, { side: 0.3, height: -0.3 });
    const cue = findBall(world, 0)!;
    for (let i = 0; i < 150; i++) {
      stepWorld(world);
      expect(cue.pos.y).toBe(0.6);
      expect(isCurving(cue, R)).toBe(false);
    }
  });

  it('wears side spin away at a steady 10 rad/s each second', () => {
    const world = createWorld([{ id: 0, x: 0.3, y: 0.6 }]);
    strikeCueBall(world, 0, 1, { side: -0.3, height: 0 });
    const cue = findBall(world, 0)!;
    const start = cue.spin.z;
    expect(start).toBeCloseTo((-5 * 0.3) / (2 * R), 10);
    for (let i = 0; i < 240; i++) stepWorld(world);
    expect(cue.spin.z).toBeCloseTo(start + 10, 8);
  });

  it('leaves no spin on a ball that is picked up and placed', () => {
    const world = createWorld([{ id: 0, x: 0.3, y: 0.6 }]);
    strikeCueBall(world, 0, 1, { side: 0.3, height: 0.3 });
    expect(placeBall(world, 0, { x: 1, y: 0.6 })).toBe(true);
    expect(isAtRest(world)).toBe(true);
    expect(findBall(world, 0)!.spin).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('refuses a tip position that would miscue', () => {
    const world = createWorld([{ id: 0, x: 0.3, y: 0.6 }]);
    expect(strikeCueBall(world, 0, 2, { side: 0.4, height: 0.4 })).toBe(false);
    expect(strikeCueBall(world, 0, 2, { side: NaN, height: 0 })).toBe(false);
    expect(isAtRest(world)).toBe(true);
    expect(strikeCueBall(world, 0, 2, { side: 0.3, height: 0.4 })).toBe(true);
  });

  it('comes to rest even if a ball would still be spinning on the spot', () => {
    const world = createWorld([{ id: 0, x: 0.3, y: 0.6 }]);
    strikeCueBall(world, 0, 0.3, { side: 0.5, height: 0 });
    runToRest(world);
    // At 10 rad/s² this much side spin would take 6.6 s more to die away.
    expect(world.stepCount * timestep).toBeLessThan(5);
    expect(findBall(world, 0)!.spin).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('after a full hit', () => {
  const fullHit = (tip: TipOffset, speed: number) => {
    const world = createWorld(
      [
        { id: 0, x: 0.8, y: 0.6 },
        { id: 1, x: 1.2, y: 0.6 },
      ],
      { ballRestitution: 1, rollingFriction: 0 },
    );
    strikeCueBall(world, 0, speed, tip);
    const events: SimEvent[] = [];
    while (events.length === 0) stepWorld(world, events);
    const [cue, object] = [findBall(world, 0)!, findBall(world, 1)!];
    runUntil(world, () => slipOf(cue) < 1e-9 && slipOf(object) < 1e-9);
    return { cue, object };
  };

  it('a rolling cue ball follows at 2/7 of its speed, and the object ball rolls at 5/7', () => {
    const { cue, object } = fullHit(NATURAL_ROLL, 0.7);
    expect(cue.vel.x).toBeCloseTo(0.2, 2);
    expect(object.vel.x).toBeCloseTo(0.5, 2);
    expect(cue.vel.x + object.vel.x).toBeCloseTo(0.7, 10);
  });

  it('draw brings the cue ball back, and stun leaves it where it hit', () => {
    expect(fullHit(DRAW, 2).cue.vel.x).toBeLessThan(-0.1);
    // Just enough draw to have worn off by the time the balls meet:
    // 5v·height/2 of backspin, less 5/2 · μg·t of friction, with t = distance / speed.
    const v = 3;
    const gap = 0.4 - 2 * R;
    const time = (v - Math.sqrt(v ** 2 - 2 * MU * g * gap)) / (MU * g);
    const stun = { side: 0, height: (-MU * g * time) / v };
    expect(Math.abs(fullHit(stun, v).cue.vel.x)).toBeLessThan(0.02);
  });
});

describe('the 30 degree rule', () => {
  /** Final direction of a rolling cue ball after a cut, in degrees from its first line. */
  const deflection = (cut: number): number => {
    const world = createWorld(
      [
        { id: 0, x: 0.8, y: 0.6 },
        { id: 1, x: 1.1, y: 0.6 - 2 * R * Math.sin(cut) },
      ],
      { ballRestitution: 1, rollingFriction: 0 },
    );
    strikeCueBall(world, 0, 0.8, NATURAL_ROLL);
    const events: SimEvent[] = [];
    while (events.length === 0) stepWorld(world, events);
    const cue = findBall(world, 0)!;
    runUntil(world, () => slipOf(cue) < 1e-9);
    return Math.atan2(cue.vel.y, cue.vel.x) / RAD;
  };

  it('matches the published curve, which peaks at 33.7 degrees for a 28.1 degree cut', () => {
    for (const cut of [5, 15, 28.1, 45, 60, 80]) {
      const [sin, cos] = [Math.sin(cut * RAD), Math.cos(cut * RAD)];
      const expected = Math.atan2(sin * cos, sin ** 2 + 2 / 5) / RAD;
      expect(deflection(cut * RAD)).toBeCloseTo(expected, 4);
    }
    const peak = deflection(28.1 * RAD);
    expect(peak).toBeCloseTo(33.7, 1);
    expect(deflection(24 * RAD)).toBeLessThan(peak);
    expect(deflection(32 * RAD)).toBeLessThan(peak);
  });

  it('bends the path gradually instead of turning it at the contact', () => {
    const world = createWorld([
      { id: 0, x: 0.8, y: 0.6 },
      { id: 1, x: 1.1, y: 0.6 - R },
    ]);
    const { paths } = predictShot(world, 0, 2.5, NATURAL_ROLL)!;
    const points = paths.find(({ ballId }) => ballId === 0)!.points;
    const heading = (i: number): number =>
      Math.atan2(points[i + 1]!.y - points[i]!.y, points[i + 1]!.x - points[i]!.x) / RAD;
    // It leaves close to square to the object ball's path, then swings forward.
    expect(heading(1)).toBeGreaterThan(50);
    expect(heading(12)).toBeLessThan(heading(6));
    expect(heading(6)).toBeLessThan(heading(1));
  });
});

describe('cushions and spin', () => {
  const ballWith = (vel: { x: number; y: number }, spin: Ball['spin']): Ball => ({
    id: 0,
    pos: { x: 1, y: R },
    vel,
    spin,
    pocketId: null,
  });
  const rebound = (tip: TipOffset): Ball => {
    const world = createWorld([{ id: 0, x: 2.2, y: 0.6 }]);
    strikeCueBall(world, 0, 2, tip);
    const events: SimEvent[] = [];
    while (events.length === 0) stepWorld(world, events);
    return findBall(world, 0)!;
  };

  it('sends a ball struck on the right off to the player\'s right, and mirrors it for left', () => {
    const [left, none, right] = [-0.4, 0, 0.4].map((side) => rebound({ side, height: 0 }).vel);
    // Travelling along +x, the player's right is -y.
    expect(right!.y).toBeLessThan(-0.2);
    expect(left!.y).toBeCloseTo(-right!.y, 12);
    expect(none!.y).toBeCloseTo(0, 12);
    // Speed off the cushion does not depend on side spin. The rest of the step's
    // friction is why this is not exact.
    expect(right!.x).toBeCloseTo(none!.x, 2);
  });

  it('gives a rolling ball side spin when it meets the cushion at an angle', () => {
    const ball = ballWith({ x: 1, y: -1 }, { x: 1 / R, y: 1 / R, z: 0 });
    resolveCushion(ball, { x: 0, y: 1 }, DEFAULT_CONFIG);
    expect(ball.vel.x).toBeLessThan(1);
    expect(Math.abs(ball.spin.z)).toBeGreaterThan(1);
  });

  it('returns the set share of the speed into it, never adds energy or reverses the slip', () => {
    const random = seededRandom(5);
    const spread = (range: number): number => (random() * 2 - 1) * range;
    for (let i = 0; i < 2000; i++) {
      const angle = spread(Math.PI);
      const normal = { x: Math.cos(angle), y: Math.sin(angle) };
      const ball = ballWith(
        { x: spread(5), y: spread(5) },
        { x: spread(300), y: spread(300), z: spread(300) },
      );
      const into = -(ball.vel.x * normal.x + ball.vel.y * normal.y);
      if (into < 0.01) continue;
      const world = { ...createWorld([]), balls: [ball] };
      const slip = () => ({
        along: ball.vel.y * normal.x - ball.vel.x * normal.y - R * ball.spin.z,
        up: R * (ball.spin.y * normal.x - ball.spin.x * normal.y),
      });
      const [energyBefore, slipBefore] = [energy(world), slip()];
      resolveCushion(ball, normal, DEFAULT_CONFIG);
      const slipAfter = slip();
      expect(ball.vel.x * normal.x + ball.vel.y * normal.y).toBeCloseTo(0.8 * into, 10);
      expect(energy(world)).toBeLessThan(energyBefore);
      expect(slipAfter.along * slipBefore.along).toBeGreaterThan(-1e-12);
      expect(slipAfter.up * slipBefore.up).toBeGreaterThan(-1e-12);
    }
  });
});

describe('robustness with spin', () => {
  it('plays every nearby shot with the chosen spin', () => {
    const world = createWorld([
      { id: 0, x: 0.8, y: 0.6 },
      { id: 1, x: 1.2, y: 0.6 },
    ]);
    const forecast = new Forecast(world, 0, 2, { angle: 0.1 * RAD, speed: 0.02 }, DRAW);
    while (!forecast.isComplete) forecast.computeNext();
    expect(forecast.shots).toHaveLength(15);
    for (const { paths } of forecast.shots) {
      const cue = paths.find(({ ballId }) => ballId === 0)!;
      // It stops short of the contact point, having drawn back. A centre hit follows on.
      expect(cue.points.at(-1)!.x).toBeLessThan(1.2 - 3 * R);
    }
  });

  it('always settles, never gains energy and predicts the live shot exactly', () => {
    const random = seededRandom(31);
    for (let i = 0; i < 40; i++) {
      const session = new Session();
      session.selectLayout(i % 2 ? 'spread' : 'rack');
      session.setAim(random() * 360);
      session.setSpeed(0.5 + random() * 7.5);
      session.setTip({ side: random() - 0.5, height: random() - 0.5 });
      const { intended } = session.forecast!;
      const { world } = session;
      session.strike();
      let previous = energy(world);
      while (!isAtRest(world)) {
        stepWorld(world);
        const now = energy(world);
        expect(now - previous).toBeLessThan(1e-12);
        previous = now;
      }
      expect(intended.complete).toBe(true);
      for (const { ballId, points, pocketId } of intended.paths) {
        expect(findBall(world, ballId)).toMatchObject({ pos: points.at(-1), pocketId });
      }
    }
  });

  it('plays a mirrored shot as an exact mirror image', () => {
    const end = (sign: number) => {
      const world = createWorld([
        { id: 0, x: 0.7, y: 0.635 },
        { id: 1, x: 1.5, y: 0.635 + sign * 0.02 },
      ]);
      strikeCueBall(world, sign * 0.01, 4, { side: sign * 0.3, height: -0.2 });
      const events = runToRest(world);
      expect(events.length).toBeGreaterThan(2);
      return world.balls.map(({ pos }) => ({ x: pos.x, y: sign * (pos.y - 0.635) }));
    };
    const [one, other] = [end(1), end(-1)];
    one.forEach((pos, i) => {
      expect(other[i]!.x).toBeCloseTo(pos.x, 6);
      expect(other[i]!.y).toBeCloseTo(pos.y, 6);
    });
  });
});
