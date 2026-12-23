import { describe, expect, it } from 'vitest';
import { Session } from '../src/app/state';
import { DEFAULT_CONFIG } from '../src/physics/config';
import { isLegalPlacement } from '../src/physics/placement';
import { strikeCueBall } from '../src/physics/simulation';
import { distance } from '../src/physics/vec';
import { createWorld, findBall } from '../src/physics/World';
import { statusText } from '../src/ui/Controls';
import { reviewText } from '../src/ui/Review';
import { configForBall, Draft, type Conversion, type Problem } from '../src/vision/draft';
import { mapTable, type Corners } from '../src/vision/mapping';
import { deepestOverlap, energy, runToRest, seededRandom } from './helpers';
import { LEVEL, paintTable, plainPicture, SLANTED, type PaintedBall } from './pictures';

const { ballRadius: R, tableLength: L, tableWidth: W } = DEFAULT_CONFIG;
const BALLS: readonly PaintedBall[] = [
  { id: 0, x: 0.6, y: 0.5 },
  { id: 1, x: 1.2, y: 0.9 },
  { id: 3, x: 1.7, y: 0.4 },
];

/** A draft with a known outline and no balls, without running the detector. */
function emptyDraft(corners: Corners = LEVEL): Draft {
  const draft = new Draft(plainPicture(1000, 600, [90, 90, 90]));
  draft.corners = corners;
  draft.outlineConfidence = null;
  return draft;
}

/** Adds balls at table positions, as if the player had pressed on them. */
function place(draft: Draft, balls: readonly PaintedBall[]): void {
  const mapping = mapTable(draft.corners)!;
  for (const { id, x, y } of balls) {
    const ball = draft.addBall(mapping.toPicture({ x, y }))!;
    draft.renumber(ball, id);
  }
}

const problemsOf = (draft: Draft): readonly Problem[] => {
  const result = draft.convert();
  return 'problems' in result ? result.problems : [];
};

const converted = (draft: Draft): Conversion => {
  const result = draft.convert();
  if ('problems' in result) throw new Error(JSON.stringify(result.problems));
  return result;
};

describe('from picture to table setup', () => {
  it('reads a whole picture into positions in metres', () => {
    const draft = new Draft(paintTable(SLANTED, { balls: BALLS, noise: 4 }));
    const { setup } = converted(draft);
    expect(setup.placements.map(({ id }) => id)).toEqual([0, 1, 3]);
    for (const ball of BALLS) {
      const found = setup.placements.find(({ id }) => id === ball.id)!;
      expect(distance(found, ball)).toBeLessThan(0.012);
    }
  });

  it('converts exact pixels to exact metres', () => {
    const draft = emptyDraft(SLANTED);
    place(draft, BALLS);
    const { setup, shifted } = converted(draft);
    setup.placements.forEach((placement, i) => {
      expect(placement.id).toBe(BALLS[i]!.id);
      expect(distance(placement, BALLS[i]!)).toBeLessThan(1e-9);
    });
    expect(shifted).toEqual([]);
    expect(setup.config).toEqual({});
  });

  it('moves balls that touch the cushion or each other to where they fit', () => {
    const draft = emptyDraft();
    place(draft, [
      { id: 0, x: 0.6, y: 0.5 },
      { id: 2, x: 1.2, y: R * 0.5 },
      { id: 5, x: 1.8, y: 0.6 },
      { id: 6, x: 1.8 + R * 1.8, y: 0.6 },
    ]);
    const { setup, shifted } = converted(draft);
    const world = createWorld(setup.placements, setup.config);
    for (const { id, pos } of world.balls) expect(isLegalPlacement(world, id, pos)).toBe(true);
    // 14 mm off the cushion is worth telling the player about. The 6 mm overlap is not.
    expect(shifted.map(({ id }) => id)).toEqual([2]);
  });

  it('keeps a tight rack together when every ball is seen slightly off', () => {
    const random = seededRandom(5);
    const rack = Array.from({ length: 5 }, (_, row) =>
      Array.from({ length: row + 1 }, (_, i) => ({
        x: 1.9 + row * R * Math.sqrt(3),
        y: W / 2 + (2 * i - row) * R,
      })),
    ).flat();
    const seen = rack.map(({ x, y }, i) => ({
      id: i + 1,
      x: x + (random() - 0.5) * 0.004,
      y: y + (random() - 0.5) * 0.004,
    }));
    const draft = emptyDraft();
    place(draft, [{ id: 0, x: 0.6, y: 0.6 }, ...seen]);
    const { setup, shifted } = converted(draft);
    const world = createWorld(setup.placements, setup.config);
    for (const { id, pos } of world.balls) expect(isLegalPlacement(world, id, pos)).toBe(true);
    expect(shifted).toEqual([]);
  });

  it('uses the ball size seen in the picture, with pockets to match', () => {
    const draft = new Draft(paintTable(LEVEL, { balls: BALLS, ballRadius: 0.04 }));
    expect(draft.usePicturedSize).toBe(true);
    const { ballRadius, pocketCaptureRadius } = converted(draft).setup.config;
    expect(Math.abs(ballRadius! - 0.04)).toBeLessThan(0.003);
    expect(pocketCaptureRadius! / ballRadius!).toBeCloseTo(DEFAULT_CONFIG.pocketCaptureRadius / R, 9);
    draft.usePicturedSize = false;
    expect(converted(draft).setup.config).toEqual({});
  });
});

describe('what stops a setup from being used', () => {
  it('needs a table outline', () => {
    const draft = new Draft(plainPicture(800, 500, [120, 120, 120]));
    expect(draft.outlineMissing).toBe(true);
    expect(draft.balls).toEqual([]);
    expect(problemsOf(draft)).toEqual([{ kind: 'no-outline' }]);
    expect(reviewText(draft)[0]).toContain('No table was found');
    // The outline shown to start from can be corrected by hand.
    expect(draft.moveCorner(0, { x: 100, y: 450 })).toBe(true);
    expect(problemsOf(draft)).toEqual([{ kind: 'no-cue-ball' }]);
  });

  it('needs a cue ball', () => {
    const draft = emptyDraft();
    place(draft, [{ id: 4, x: 1, y: 0.6 }]);
    expect(problemsOf(draft)).toEqual([{ kind: 'no-cue-ball' }]);
    expect(reviewText(draft)[0]).toContain('no cue ball');
  });

  it('refuses balls outside the outline', () => {
    const draft = emptyDraft();
    place(draft, [
      { id: 0, x: 0.6, y: 0.5 },
      { id: 2, x: 1.2, y: -0.1 },
      { id: 7, x: L + 0.2, y: W / 2 },
    ]);
    expect(problemsOf(draft)).toEqual([
      { kind: 'off-table', id: 2 },
      { kind: 'off-table', id: 7 },
    ]);
    expect(reviewText(draft)).toEqual([
      'Balls 2 and 7 are outside the outline. Move or remove them.',
    ]);
  });

  it('points at balls that have nowhere to go, all in one line', () => {
    const draft = emptyDraft();
    // Nine balls on one spot in a corner cannot all be settled close by.
    place(
      draft,
      Array.from({ length: 9 }, (_, id) => ({ id, x: 0.12 + id * 1e-4, y: 0.12 })),
    );
    const problems = problemsOf(draft);
    expect(problems.length).toBeGreaterThan(1);
    expect(problems.every(({ kind }) => kind === 'no-room')).toBe(true);
    expect(reviewText(draft)).toHaveLength(1);
    expect(reviewText(draft)[0]).toContain('in a pocket or on top of another ball');
  });
});

describe('correcting a draft', () => {
  it('marks what it is unsure about until the player deals with it', () => {
    const draft = emptyDraft();
    place(draft, BALLS);
    const [cue, one, three] = draft.balls as [Draft['balls'][0], Draft['balls'][0], Draft['balls'][0]];
    cue.confidence = 0.95;
    one.confidence = 0.4;
    three.confidence = 0.3;
    expect(draft.unsureBalls).toEqual([one, three]);
    expect(reviewText(draft)).toEqual(['Not sure about balls 1 and 3. Confirm, correct or remove them.']);
    draft.accept(one);
    draft.removeBall(three);
    expect(draft.unsureBalls).toEqual([]);
    expect(reviewText(draft)).toEqual([
      'Found the table and 2 balls. Check them against the picture.',
    ]);
  });

  it('swaps numbers instead of making duplicates, and asks about the other ball', () => {
    const draft = emptyDraft();
    place(draft, BALLS);
    const [cue, one] = draft.balls as [Draft['balls'][0], Draft['balls'][0]];
    cue.confidence = 0.9;
    draft.renumber(one, 0);
    expect([cue.id, one.id]).toEqual([1, 0]);
    expect(draft.unsureBalls).toEqual([cue]);
    expect(new Set(draft.balls.map(({ id }) => id)).size).toBe(3);
  });

  it('adds the cue ball first and stops at sixteen balls', () => {
    const draft = emptyDraft();
    const ids = Array.from({ length: 17 }, () => draft.addBall({ x: 400, y: 300 })?.id ?? null);
    expect(ids).toEqual([...Array.from({ length: 16 }, (_, i) => i), null]);
  });

  it('keeps corners inside the picture and refuses to fold the outline', () => {
    const draft = emptyDraft();
    expect(draft.moveCorner(0, { x: -50, y: 900 })).toBe(true);
    expect(draft.corners[0]).toEqual({ x: 0, y: 600 });
    const before = draft.corners;
    expect(draft.moveCorner(0, { x: 990, y: 5 })).toBe(false);
    expect(draft.corners).toBe(before);
  });

  it('leaves balls where they are in the picture when the outline changes', () => {
    const draft = emptyDraft();
    place(draft, BALLS);
    const before = draft.balls.map(({ pos }) => ({ ...pos }));
    // The bottom rail was really 30 px (10 cm) lower.
    draft.moveCorner(0, { x: 120, y: 520 });
    draft.moveCorner(1, { x: 882, y: 520 });
    expect(draft.balls.map(({ pos }) => pos)).toEqual(before);
    const cue = converted(draft).setup.placements[0]!;
    // 150 px above the old rail is now 180 of 411 px up a 1.27 m table.
    expect(cue.y).toBeCloseTo((180 / 411) * W, 6);
  });
});

describe('playing a captured setup', () => {
  const setup = { placements: BALLS, config: configForBall(0.038), name: 'Picture, 14:05' };

  it('runs on the existing simulation and prediction', () => {
    const session = new Session();
    session.useCaptured(setup);
    expect(session.world.config.ballRadius).toBe(0.038);
    expect(session.world.config.rollingFriction).toBe(DEFAULT_CONFIG.rollingFriction);
    expect(statusText(session, null)).toContain('setup from your picture');
    // Aimed at the nearest ball, so the first prediction already shows a contact.
    const forecast = session.forecast!;
    while (!forecast.isComplete) forecast.computeNext();
    expect(forecast.shots[0]!.firstContact?.ballId).toBe(1);

    const predicted = forecast.shots[0]!.paths.find(({ ballId }) => ballId === 1)!;
    session.strike();
    while (session.phase === 'running') session.advance(1 / 60);
    const ball = findBall(session.world, 1)!;
    expect(ball.pocketId).toBe(predicted.pocketId);
    if (!ball.pocketId) expect(ball.pos).toEqual(predicted.points.at(-1));
  });

  it('comes back to the picture on Reset and leaves it for another layout', () => {
    const session = new Session();
    session.useCaptured(setup);
    const { aimDegrees } = session;
    expect(session.matchesPicture).toBe(true);
    session.setAim(12);
    session.strike();
    session.advance(1 / 60);
    expect(session.matchesPicture).toBe(false);
    session.reset();
    expect(session.matchesPicture).toBe(true);
    expect(session.aimDegrees).toBe(aimDegrees);
    expect(session.world.config.ballRadius).toBe(0.038);

    session.selectLayout('single');
    expect(session.captured).toBeNull();
    expect(session.matchesPicture).toBe(false);
    expect(session.world.config.ballRadius).toBe(R);
  });

  it('works without any object balls', () => {
    const session = new Session();
    session.useCaptured({ ...setup, placements: [BALLS[0]!] });
    expect(session.canStrike).toBe(true);
    expect(session.forecast).not.toBeNull();
  });

  it('stays stable with other ball sizes', () => {
    const random = seededRandom(11);
    for (const radius of [0.022, 0.034, 0.04, 0.054]) {
      for (let shot = 0; shot < 6; shot++) {
        const placements = Array.from({ length: 8 }, (_, id) => ({
          id,
          x: 0.25 + (id % 4) * 0.6 + random() * 0.1,
          y: 0.3 + Math.floor(id / 4) * 0.55 + random() * 0.1,
        }));
        const world = createWorld(placements, configForBall(radius));
        strikeCueBall(world, random() * Math.PI * 2, 1 + random() * 6);
        let previous = energy(world);
        runToRest(world, () => {
          const now = energy(world);
          expect(now).toBeLessThanOrEqual(previous + 1e-9);
          previous = now;
        });
        expect(world.cappedSteps).toBe(0);
        expect(deepestOverlap(world)).toBeLessThan(1e-6);
        for (const { pos, pocketId } of world.balls) {
          if (pocketId) continue;
          expect(pos.x).toBeGreaterThan(0);
          expect(pos.x).toBeLessThan(L);
          expect(pos.y).toBeGreaterThan(0);
          expect(pos.y).toBeLessThan(W);
        }
      }
    }
  });
});
