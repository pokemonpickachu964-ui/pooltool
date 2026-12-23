import type { TableSetup } from '../vision/draft';

/** 'setup' while the balls are still and can be moved, 'running' while they roll. */
export type SessionPhase = 'setup' | 'running';

export interface ShotResult {
  /** Balls pocketed by the most recent shot, in the order they fell. */
  readonly pocketed: readonly number[];
  /** Fixed steps that hit the collision limit. Non-zero means the result is suspect. */
  readonly cappedSteps: number;
}

/** A ball that has just fallen, so the renderer can show it dropping. */
export interface PocketDrop {
  readonly ballId: number;
  readonly pocketId: string;
}

/** How far the nearby shots stray from the intended one, or 'off' to hide predictions. */
export const SPREADS = [
  { id: 'narrow', degrees: 0.1, speedShare: 0.02 },
  { id: 'medium', degrees: 0.25, speedShare: 0.05 },
  { id: 'wide', degrees: 0.5, speedShare: 0.1 },
] as const;

export type SpreadId = (typeof SPREADS)[number]['id'] | 'off';

/** A setup read from a captured picture and accepted by the player. */
export interface CapturedSetup extends TableSetup {
  /** Shown where the layouts are listed, such as "Picture, 14:05". */
  readonly name: string;
}
