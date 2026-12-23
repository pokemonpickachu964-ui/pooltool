import { describe, expect, it } from 'vitest';
import { Session } from '../src/app/state';
import { PracticeTable } from '../src/input/PracticeTable';
import { SPEED_LIMITS } from '../src/physics/config';
import { HEAD_SPOT } from '../src/physics/layouts';
import { nearestLegalPlacement } from '../src/physics/placement';
import { distance } from '../src/physics/vec';
import { createWorld, findBall, type World } from '../src/physics/World';
import { modelRows, statusText } from '../src/ui/Controls';
import { readShot, tipText, turnBetween } from '../src/ui/readout';

const finishShot = (session: Session): void => {
  while (session.phase === 'running') session.advance(1 / 60);
};

/** One object ball in front of a corner pocket, cue ball lined up behind it. */
function straightShot(): Session {
  const session = new Session();
  session.selectLayout('single');
  findBall(session.world, 0)!.pos = { x: 0.6, y: 0.6 };
  findBall(session.world, 1)!.pos = { x: 0.2, y: 0.2 };
  session.setAim(225);
  return session;
}

describe('shot flow', () => {
  it('plays a shot, reports the pocketed ball and allows the next one', () => {
    const session = straightShot();
    session.setSpeed(1);
    expect(session.strike()).toBe(true);
    expect(session.canStrike).toBe(false);
    expect(session.strike()).toBe(false);
    expect(statusText(session, null)).toBe('Balls are rolling.');
    finishShot(session);
    expect(session.lastShot).toEqual({ pocketed: [1], cappedSteps: 0 });
    expect(statusText(session, null)).toBe('Pocketed ball 1.');
    expect(session.canStrike).toBe(true);
  });

  it('blocks the next shot after a scratch until the cue ball is back', () => {
    const session = straightShot();
    findBall(session.world, 1)!.pos = { x: 2, y: 1 };
    session.setSpeed(2);
    session.strike();
    finishShot(session);
    expect(session.lastShot?.pocketed).toEqual([0]);
    expect(session.canStrike).toBe(false);
    expect(statusText(session, null)).toContain('Put it back');

    expect(session.returnBall(0)).toBe(true);
    expect(session.cueBall.pos).toEqual(HEAD_SPOT);
    expect(session.canStrike).toBe(true);
  });

  it('lists several pocketed balls in the order they fell', () => {
    const session = new Session();
    session.lastShot = { pocketed: [6, 15, 1], cappedSteps: 0 };
    expect(statusText(session, null)).toBe('Pocketed balls 6, 15 and 1.');
  });

  it('warns when a shot ran out of collision budget', () => {
    const session = new Session();
    session.lastShot = { pocketed: [], cappedSteps: 1 };
    expect(statusText(session, null)).toContain('do not rely on it');
  });

  it('keeps speed and aim within range and ignores invalid input', () => {
    const session = new Session();
    session.setSpeed(99);
    expect(session.speed).toBe(SPEED_LIMITS.max);
    session.setSpeed(NaN);
    expect(session.speed).toBe(SPEED_LIMITS.max);
    session.setAim(-90);
    expect(session.aimDegrees).toBe(270);
    session.setAim(NaN);
    expect(session.aimDegrees).toBe(270);
  });
});

describe('practice table gestures', () => {
  it('aims at a ball that is clicked and leaves it where it is', () => {
    const session = straightShot();
    session.setAim(0);
    const table = new PracticeTable(session);
    table.press({ x: 0.21, y: 0.2 }, 0.03, 0.005);
    table.move({ x: 0.212, y: 0.2 });
    table.release();
    expect(findBall(session.world, 1)!.pos).toEqual({ x: 0.2, y: 0.2 });
    expect(session.aimDegrees).toBeCloseTo(225, 10);
  });

  it('aims at a point on the cloth and follows the pointer', () => {
    const session = straightShot();
    const table = new PracticeTable(session);
    table.press({ x: 1.6, y: 0.6 }, 0.03, 0.005);
    expect(session.aimDegrees).toBeCloseTo(0, 10);
    table.move({ x: 0.6, y: 1.1 });
    expect(session.aimDegrees).toBeCloseTo(90, 10);
  });

  it('keeps the grab point under the pointer, so a ball does not jump when picked up', () => {
    const session = straightShot();
    const table = new PracticeTable(session);
    table.press({ x: 0.22, y: 0.2 }, 0.03, 0.005);
    table.move({ x: 1.22, y: 0.7 });
    expect(table.draggedBallId).toBe(1);
    expect(findBall(session.world, 1)!.pos.x).toBeCloseTo(1.2, 10);
    expect(findBall(session.world, 1)!.pos.y).toBeCloseTo(0.7, 10);
  });

  it('ignores input while balls are rolling', () => {
    const session = straightShot();
    const table = new PracticeTable(session);
    session.strike();
    session.advance(1 / 60);
    const before = structuredClone(session.world.balls);
    table.press({ ...findBall(session.world, 1)!.pos }, 0.03, 0.005);
    table.move({ x: 1.5, y: 0.9 });
    table.release();
    expect(session.world.balls).toEqual(before);
    expect(session.aimDegrees).toBe(225);
  });
});

describe('replay', () => {
  /** A hand-made setup with a selection, played to the end. */
  function played(): { session: Session; start: World; end: World } {
    const session = new Session();
    session.selectLayout('spread');
    const table = new PracticeTable(session);
    table.press({ ...findBall(session.world, 2)!.pos }, 0.03, 0.005);
    table.move({ x: 1.7, y: 0.7 });
    table.release();
    session.selectTarget(2);
    session.selectPocket('top-foot');
    session.setAim(3.21);
    session.setSpeed(4);
    session.setTip({ side: 0.2, height: -0.3 });
    const start = structuredClone(session.world);
    session.strike();
    finishShot(session);
    return { session, start, end: structuredClone(session.world) };
  }

  it('restores the setup from before the shot and plays the same shot again', () => {
    const { session, start, end } = played();
    expect(session.world.balls).not.toEqual(start.balls);

    // Everything the player might touch between the shot and the replay.
    const table = new PracticeTable(session);
    table.press({ ...findBall(session.world, 3)!.pos }, 0.03, 0.005);
    table.move({ x: 0.3, y: 0.3 });
    table.release();
    session.setAim(200);
    session.setSpeed(1);
    session.setTip({ side: 0, height: 0.4 });
    session.selectTarget(9);
    session.selectPocket(null);

    expect(session.replay()).toBe(true);
    expect(session).toMatchObject({
      phase: 'running',
      aimDegrees: 3.21,
      speed: 4,
      tip: { side: 0.2, height: -0.3 },
      targetId: 2,
      pocketId: 'top-foot',
    });
    // Nothing has moved yet, so the balls are where they were before the shot.
    expect(session.world.balls.map(({ pos, pocketId }) => ({ pos, pocketId }))).toStrictEqual(
      start.balls.map(({ pos, pocketId }) => ({ pos, pocketId })),
    );
    finishShot(session);
    expect(session.world).toStrictEqual(end);
  });

  it('can be repeated, including while the balls are still rolling', () => {
    const { session, end } = played();
    for (let i = 0; i < 3; i++) {
      session.replay();
      for (let j = 0; j < 20 * i; j++) session.advance(1 / 60);
    }
    session.replay();
    finishShot(session);
    expect(session.world).toStrictEqual(end);
  });

  it('brings back balls that the shot pocketed, including the cue ball', () => {
    const session = straightShot();
    findBall(session.world, 1)!.pos = { x: 2, y: 1 };
    session.setSpeed(2);
    session.strike();
    finishShot(session);
    expect(session.canStrike).toBe(false);
    expect(session.replay()).toBe(true);
    expect(session.cueBall).toMatchObject({ pos: { x: 0.6, y: 0.6 }, pocketId: null });
  });

  it('is separate from reset, which returns to the layout and forgets the shot', () => {
    const { session } = played();
    session.reset();
    const fresh = new Session();
    fresh.selectLayout('spread');
    expect(session.world).toStrictEqual(fresh.world);
    expect(session).toMatchObject({
      canReplay: false,
      targetId: null,
      pocketId: null,
      tip: { side: 0, height: 0 },
    });
    expect(session.replay()).toBe(false);
    expect(session.phase).toBe('setup');
  });
});

describe('selection', () => {
  it('selects a clicked ball, and toggles a clicked pocket without changing the aim', () => {
    const session = straightShot();
    const table = new PracticeTable(session);
    table.press({ x: 0.2, y: 0.2 }, 0.03, 0.005);
    table.release();
    expect(session.targetId).toBe(1);

    const pocket = session.world.table.pockets.find(({ id }) => id === 'top-side')!;
    const aim = session.aimDegrees;
    table.press(pocket.center, 0.03, 0.005);
    table.release();
    expect(session).toMatchObject({ pocketId: 'top-side', aimDegrees: aim });
    table.press(pocket.center, 0.03, 0.005);
    expect(session.pocketId).toBeNull();
  });

  it('does not select a ball that is only being moved, or the cue ball', () => {
    const session = straightShot();
    const table = new PracticeTable(session);
    table.press({ x: 0.2, y: 0.2 }, 0.03, 0.005);
    table.move({ x: 0.9, y: 0.9 });
    table.release();
    expect(session.targetId).toBeNull();
    table.press({ ...session.cueBall.pos }, 0.03, 0.005);
    table.release();
    expect(session.targetId).toBeNull();
  });

  it('never turns the aim towards the ghost ball by itself', () => {
    const session = straightShot();
    session.setAim(10);
    session.selectTarget(1);
    session.selectPocket('top-foot');
    expect(session.aimDegrees).toBe(10);
  });

  it('is dropped once the selected ball has been pocketed', () => {
    const session = straightShot();
    session.selectTarget(1);
    session.setSpeed(1);
    session.strike();
    finishShot(session);
    expect(session.targetId).toBeNull();
  });
});

describe('aim adjustment', () => {
  it('stores a typed angle exactly', () => {
    const session = new Session();
    session.setAim(3.21);
    expect(session.aimDegrees).toBe(3.21);
  });

  it('moves in steps of 0.1 degrees and wraps past zero', () => {
    const session = new Session();
    session.nudgeAim(-0.1);
    expect(session.aimDegrees).toBeCloseTo(359.9, 10);
    session.nudgeAim(0.1);
    session.nudgeAim(0.1);
    expect(session.aimDegrees).toBeCloseTo(0.1, 10);
  });

  it('updates the forecast when, and only when, the shot changes', () => {
    const session = new Session();
    const first = session.forecast;
    expect(session.forecast).toBe(first);
    session.nudgeAim(0.1);
    const second = session.forecast;
    expect(second).not.toBe(first);
    session.setSpeed(3);
    const third = session.forecast;
    expect(third).not.toBe(second);
    session.setTip({ side: 0.1, height: 0 });
    expect(session.forecast).not.toBe(third);
    session.spreadId = 'off';
    expect(session.forecast).toBeNull();
  });
});

describe('cue tip position', () => {
  it('is held inside the miscue limit without changing direction', () => {
    const session = new Session();
    session.setTip({ side: 0.6, height: -0.8 });
    expect(session.tip.side).toBeCloseTo(0.3, 12);
    expect(session.tip.height).toBeCloseTo(-0.4, 12);
    session.setTip({ side: NaN, height: 0 });
    expect(session.tip.side).toBeCloseTo(0.3, 12);
    expect(session.strike()).toBe(true);
  });

  it('is used by the shot, and described as a share of the limit', () => {
    const session = new Session();
    expect(tipText(session.tip)).toBe('Centre ball');
    session.setTip({ side: -0.1, height: 0.4 });
    expect(tipText(session.tip)).toBe('80% follow, 20% left');
    session.setTip({ side: 0.25, height: -0.25 });
    expect(tipText(session.tip)).toBe('50% draw, 50% right');
    session.strike();
    expect(session.cueBall.spin.y).toBeLessThan(0);
    expect(session.cueBall.spin.z).toBeGreaterThan(0);
  });
});

describe('shot readout', () => {
  const completeForecast = (session: Session): void => {
    while (!session.forecast!.isComplete) session.forecast!.computeNext();
  };

  it('describes a lined-up pot', () => {
    const session = straightShot();
    session.selectTarget(1);
    session.selectPocket('bottom-head');
    session.setSpeed(1);
    completeForecast(session);
    expect(readShot(session, false)).toEqual({
      cut: { value: '0.0°', note: 'On ball 1' },
      aim: { value: '225.00°', note: 'On line. Cut 0.0°' },
      pots: { value: '15 of 15', note: 'Ball 1, bottom left' },
      scratch: { value: '0 of 15', note: 'No scratch predicted' },
    });
    expect(readShot(session, true).pots.note).toBe('Ball 1, bottom right');
  });

  it('says how far to turn, and which way', () => {
    const session = straightShot();
    session.selectTarget(1);
    session.selectPocket('bottom-head');
    session.setAim(224.3);
    expect(readShot(session, false).aim.note).toMatch(/^Turn 0\.70° left/);
    session.setAim(225.4);
    expect(readShot(session, false).aim.note).toMatch(/^Turn 0\.40° right/);
    expect(turnBetween(359, 1)).toBe(2);
    expect(turnBetween(1, 359)).toBe(-2);
  });

  it('warns about a predicted scratch and names the pocket', () => {
    const session = straightShot();
    findBall(session.world, 1)!.pos = { x: 2, y: 1 };
    completeForecast(session);
    expect(readShot(session, false).scratch).toEqual({
      value: '15 of 15',
      note: 'Warning: the cue ball drops, bottom left',
      warning: true,
    });
  });

  it('warns when only some nearby shots scratch', () => {
    const session = straightShot();
    findBall(session.world, 1)!.pos = { x: 2, y: 1 };
    // Far enough off line that the intended shot misses the pocket.
    findBall(session.world, 0)!.pos = { x: 1.9, y: 1.0 };
    session.spreadId = 'wide';
    let warned = false;
    for (let aim = 205; aim < 212 && !warned; aim += 0.1) {
      session.setAim(aim);
      if (session.forecast!.intended.paths[0]!.pocketId !== null) continue;
      completeForecast(session);
      const { scratch } = readShot(session, false);
      if (scratch.value.startsWith('0 ')) continue;
      expect(scratch).toMatchObject({
        note: 'Warning: a small error drops the cue ball',
        warning: true,
      });
      warned = true;
    }
    expect(warned).toBe(true);
  });

  it('says when another ball is hit before the selected one', () => {
    const session = new Session();
    session.selectTarget(8);
    expect(readShot(session, false).cut.note).toBe('Hits ball 1 before ball 8');
  });
});

describe('nearest legal placement', () => {
  it('slides a ball around the one it is dropped on', () => {
    const world = createWorld([
      { id: 0, x: 0.5, y: 0.5 },
      { id: 1, x: 1, y: 0.6 },
    ]);
    const placed = nearestLegalPlacement(world, 0, { x: 0.99, y: 0.6 })!;
    expect(distance(placed, { x: 1, y: 0.6 })).toBeCloseTo(2 * world.config.ballRadius, 5);
    expect(placed.x).toBeLessThan(1);
    expect(placed.y).toBeCloseTo(0.6, 10);
  });

  it('is as close as a fine grid search can find, even in a crowded corner', () => {
    const r = createWorld([]).config.ballRadius;
    const world = createWorld([
      { id: 0, x: 1, y: 1 },
      { id: 1, x: 0.05, y: 0.05 },
      { id: 2, x: 0.05 + 2.4 * r, y: 0.04 },
      { id: 3, x: 0.04, y: 0.05 + 2.6 * r },
    ]);
    const desired = { x: 0.02, y: 0.02 };
    const placed = nearestLegalPlacement(world, 0, desired)!;
    let best = Infinity;
    for (let x = r; x < 0.4; x += 0.001) {
      for (let y = r; y < 0.4; y += 0.001) {
        const clear = [1, 2, 3].every(
          (id) => distance(findBall(world, id)!.pos, { x, y }) >= 2 * r,
        );
        if (clear) best = Math.min(best, distance({ x, y }, desired));
      }
    }
    expect(distance(placed, desired)).toBeLessThanOrEqual(best + 1e-5);
  });

  it('rejects coordinates that are not numbers', () => {
    const world = createWorld([{ id: 0, x: 0.5, y: 0.5 }]);
    expect(nearestLegalPlacement(world, 0, { x: NaN, y: 0.5 })).toBeNull();
  });
});

it('shows the running configuration in the assumptions table', () => {
  const rows = new Map(modelRows(createWorld([], { ballRestitution: 0.9 }).config));
  expect(rows.get('Ball radius')).toBe('28.575 mm');
  expect(rows.get('Ball to ball speed returned')).toBe('90%');
  expect(rows.get('Time step')).toBe('1/240 s, cut at each collision');
});
