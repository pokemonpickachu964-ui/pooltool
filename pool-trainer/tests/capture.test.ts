import { describe, expect, it } from 'vitest';
import { CAPTURE_MESSAGES } from '../src/capture/messages';
import { captureFrame, CaptureError, problemFrom, type Share } from '../src/capture/capture';
import type { Picture } from '../src/vision/picture';
import { LEVEL, paintTable, plainPicture } from './pictures';

const TABLE = paintTable(LEVEL, { width: 1000, height: 600 });
const BLACK = plainPicture(320, 200, [0, 0, 0]);

/** A share whose frame and state depend on how long it has been open. */
function fakeShare(at: (ms: number) => { frame: Picture | null; live?: boolean }) {
  let elapsed = 0;
  let closed = 0;
  const share: Share = {
    get live() {
      return at(elapsed).live ?? true;
    },
    read: () => at(elapsed).frame,
    close: () => void closed++,
  };
  return {
    run: () =>
      captureFrame(
        () => Promise.resolve(share),
        (ms) => {
          elapsed += ms;
          return Promise.resolve();
        },
      ),
    get closed() {
      return closed;
    },
    get elapsed() {
      return elapsed;
    },
  };
}

const problemOf = (run: Promise<unknown>): Promise<string> =>
  run.then(
    () => 'none',
    (error) => (error as CaptureError).problem,
  );

/** Compared here, because a failed `toBe` would print every pixel of both pictures. */
const isTable = async (run: Promise<Picture>): Promise<boolean> => (await run) === TABLE;

describe('capturing one frame', () => {
  it('returns a frame and ends the share', async () => {
    const fake = fakeShare(() => ({ frame: TABLE }));
    expect(await isTable(fake.run())).toBe(true);
    expect(fake.closed).toBe(1);
  });

  it('skips the first frames, which can still show the picker', async () => {
    const picker = paintTable(LEVEL, { balls: [{ id: 0, x: 1, y: 0.5 }] });
    const fake = fakeShare((ms) => ({ frame: ms < 300 ? picker : TABLE }));
    expect(await isTable(fake.run())).toBe(true);
  });

  it('waits for a slow source, and through black frames at the start', async () => {
    const fake = fakeShare((ms) => ({ frame: ms < 2000 ? null : ms < 3000 ? BLACK : TABLE }));
    expect(await isTable(fake.run())).toBe(true);
  });

  it('never returns a blank frame', async () => {
    const fake = fakeShare(() => ({ frame: BLACK }));
    expect(await problemOf(fake.run())).toBe('blank');
    expect(fake.closed).toBe(1);
  });

  it('gives up if no frame arrives', async () => {
    const fake = fakeShare(() => ({ frame: null }));
    expect(await problemOf(fake.run())).toBe('no-frame');
    expect(fake.elapsed).toBeLessThan(10_000);
    expect(fake.closed).toBe(1);
  });

  it('refuses the last frame of a share that has stopped', async () => {
    const fake = fakeShare((ms) => ({ frame: TABLE, live: ms < 200 }));
    expect(await problemOf(fake.run())).toBe('stopped');
    expect(fake.closed).toBe(1);
  });

  it('ends the share if reading fails', async () => {
    let closed = false;
    const share: Share = {
      live: true,
      read: () => {
        throw new Error('lost the canvas');
      },
      close: () => void (closed = true),
    };
    await expect(captureFrame(() => Promise.resolve(share), () => Promise.resolve())).rejects.toThrow();
    expect(closed).toBe(true);
  });
});

describe('explaining a failure', () => {
  const named = (name: string, message = ''): Error => Object.assign(new Error(message), { name });

  it.each([
    [named('NotAllowedError', 'Permission denied'), 'refused'],
    [named('NotAllowedError', 'Permission denied by system'), 'system'],
    [
      named('NotAllowedError', 'Access to the feature "display-capture" is disallowed by permissions policy.'),
      'framed',
    ],
    [named('NotReadableError', 'Could not start video source'), 'system'],
    [named('NotSupportedError', 'Not supported'), 'unsupported'],
    [named('TypeError', 'getDisplayMedia is not a function'), 'unsupported'],
    [named('AbortError'), 'failed'],
    [new CaptureError('blank'), 'blank'],
    ['not even an error', 'failed'],
  ] as const)('%s is reported as %s', (error, problem) => {
    expect(problemFrom(error)).toBe(problem);
    expect(CAPTURE_MESSAGES[problem].length).toBeGreaterThan(20);
  });
});
