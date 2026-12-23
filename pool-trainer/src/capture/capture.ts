import { isBlank, type Picture } from '../vision/picture';

/** Why there is no picture to analyse. */
export type CaptureProblem =
  /** This browser has no screen capture, or the page is not allowed to use it. */
  | 'unsupported'
  /** The page sits in a frame that may not capture the screen. */
  | 'framed'
  /** The player closed the picker or refused. Browsers do not say which. */
  | 'refused'
  /** The operating system refused, whatever the player chose. */
  | 'system'
  /** The share ended, or its window stopped updating, before a frame was read. */
  | 'stopped'
  /** Sharing began, but no frame arrived. */
  | 'no-frame'
  /** The frame is a single flat colour. */
  | 'blank'
  | 'failed';

export class CaptureError extends Error {
  constructor(readonly problem: CaptureProblem) {
    super(`Screen capture: ${problem}`);
    this.name = 'CaptureError';
  }
}

/** Turns whatever the browser threw into a reason the app can explain. */
export function problemFrom(error: unknown): CaptureProblem {
  if (error instanceof CaptureError) return error.problem;
  const { name, message } = error instanceof Error ? error : { name: '', message: '' };
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      if (/permissions?[ -]policy|feature policy/i.test(message)) return 'framed';
      return /system/i.test(message) ? 'system' : 'refused';
    case 'NotReadableError':
      return 'system';
    case 'NotSupportedError':
    case 'TypeError':
      return 'unsupported';
    default:
      return 'failed';
  }
}

/** A screen or window the player is sharing. */
export interface Share {
  /** False once the share has ended or its source has stopped sending frames. */
  readonly live: boolean;
  /** The current frame, or null if none has arrived yet. */
  read(): Picture | null;
  /** Ends the share. */
  close(): void;
}

/** Longest wait for the first frame (ms). */
const FIRST_FRAME_MS = 6000;
/** The first frame can still show the picker, so a later one is used (ms). */
const SETTLE_MS = 500;
/** Some sources send black frames before the real ones (ms). */
const BLANK_PATIENCE_MS = 2000;
const POLL_MS = 100;

/**
 * Reads one frame from a new share, then ends it. The share is opened by this call
 * and closed before it returns, so the frame can never be left over from an earlier
 * capture and nothing is recorded afterwards.
 */
export async function captureFrame(
  open: () => Promise<Share>,
  wait: (ms: number) => Promise<void>,
): Promise<Picture> {
  const share = await open();
  try {
    let waited = 0;
    while (share.read() === null) {
      if (waited >= FIRST_FRAME_MS) throw new CaptureError('no-frame');
      await wait(POLL_MS);
      waited += POLL_MS;
    }
    await wait(SETTLE_MS);
    for (let patience = BLANK_PATIENCE_MS; ; patience -= POLL_MS) {
      // Checked right before each read, because a stopped source repeats its last frame.
      if (!share.live) throw new CaptureError('stopped');
      const picture = share.read();
      if (picture && !isBlank(picture)) return picture;
      if (patience <= 0) throw new CaptureError(picture ? 'blank' : 'no-frame');
      await wait(POLL_MS);
    }
  } finally {
    share.close();
  }
}
