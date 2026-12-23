import type { Session } from '../app/state';
import { MAX_TIP_OFFSET } from '../physics/config';
import type { TipOffset } from '../physics/simulation';
import { CUE_BALL_ID } from '../physics/World';
import { pocketName } from '../rendering/geometry';

export interface Reading {
  readonly value: string;
  readonly note: string;
  readonly warning?: boolean;
}

export interface Readout {
  readonly cut: Reading;
  readonly aim: Reading;
  readonly pots: Reading;
  readonly scratch: Reading;
}

/** Half of one aim step, so stepping by 0.1° can always reach "On line" (degrees). */
const ON_LINE = 0.05;

const EMPTY: Reading = { value: '–', note: '' };

export const degrees = (radians: number, digits = 1): string =>
  `${((radians * 180) / Math.PI).toFixed(digits)}°`;

/** Aim in the form shown to the player, always from 0.00 up to 359.99. */
export const aimText = (aimDegrees: number): string =>
  ((Math.round(aimDegrees * 100) / 100) % 360).toFixed(2);

/** Tip position in words, as percentages of the miscue limit. */
export function tipText({ side, height }: TipOffset): string {
  const part = (offset: number, positive: string, negative: string): string[] => {
    const percent = Math.round((offset / MAX_TIP_OFFSET) * 100);
    return percent === 0 ? [] : [`${Math.abs(percent)}% ${percent > 0 ? positive : negative}`];
  };
  const parts = [...part(height, 'follow', 'draw'), ...part(side, 'right', 'left')];
  return parts.length > 0 ? parts.join(', ') : 'Centre ball';
}

/** Turn from one direction to another in degrees, from -180 to 180. Positive is left. */
export const turnBetween = (from: number, to: number): number =>
  ((((to - from) % 360) + 540) % 360) - 180;

/** Puts the current prediction into words. */
export function readShot(session: Session, portrait: boolean): Readout {
  return {
    cut: readCut(session),
    aim: readAim(session),
    pots: readPots(session, portrait),
    scratch: readScratch(session, portrait),
  };
}

const nameOf = (session: Session, id: string | null, portrait: boolean): string | null => {
  const { table } = session.world;
  const pocket = table.pockets.find((pocket) => pocket.id === id);
  return pocket ? pocketName(pocket, table, portrait) : null;
};

function readCut({ forecast, targetId }: Session): Reading {
  if (!forecast) return EMPTY;
  const contact = forecast.intended.firstContact;
  if (!contact) return { value: 'No hit', note: 'The cue ball touches no other ball' };
  const note =
    targetId === null || contact.ballId === targetId
      ? `On ball ${contact.ballId}`
      : `Hits ball ${contact.ballId} before ball ${targetId}`;
  return { value: degrees(contact.cutAngle), note };
}

function readAim(session: Session): Reading {
  const plan = session.potPlan;
  if (!plan) {
    return session.canStrike ? { value: '–', note: 'Choose a ball and a pocket' } : EMPTY;
  }
  if (plan.problem === 'cut') {
    return { value: 'No direct pot', note: `Needs a ${degrees(plan.cutAngle)} cut. The limit is 90°` };
  }
  if (plan.problem === 'room') {
    return { value: 'No direct pot', note: 'No room for the cue ball behind it' };
  }
  const needed = (plan.angle * 180) / Math.PI;
  const turn = turnBetween(session.aimDegrees, needed);
  const direction = turn > 0 ? 'left' : 'right';
  return {
    value: `${aimText((needed + 360) % 360)}°`,
    note:
      Math.abs(turn) < ON_LINE
        ? `On line. Cut ${degrees(plan.cutAngle)}`
        : `Turn ${Math.abs(turn).toFixed(2)}° ${direction}. Cut ${degrees(plan.cutAngle)}`,
  };
}

function readPots(session: Session, portrait: boolean): Reading {
  const { forecast, targetId, pocketId } = session;
  if (!forecast) return EMPTY;
  if (targetId === null) return { value: '–', note: 'Choose a ball' };
  const { pots, shots } = forecast.count(targetId, pocketId);
  const pocket = nameOf(session, pocketId, portrait);
  const note = forecast.shots.every((shot) => shot.complete)
    ? `Ball ${targetId}, ${pocket ?? 'any pocket'}`
    : 'Too many collisions to simulate every shot fully';
  return { value: `${pots} of ${shots}`, note };
}

function readScratch(session: Session, portrait: boolean): Reading {
  const { forecast } = session;
  if (!forecast) return EMPTY;
  const { scratches, shots } = forecast.count(null, null);
  if (scratches === 0) return { value: `0 of ${shots}`, note: 'No scratch predicted' };
  const cue = forecast.intended.paths.find((path) => path.ballId === CUE_BALL_ID);
  const pocket = nameOf(session, cue?.pocketId ?? null, portrait);
  return {
    value: `${scratches} of ${shots}`,
    note: pocket
      ? `Warning: the cue ball drops, ${pocket}`
      : 'Warning: a small error drops the cue ball',
    warning: true,
  };
}
