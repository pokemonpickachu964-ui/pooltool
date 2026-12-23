import { CaptureError } from '../capture/capture';
import { CAPTURE_MESSAGES } from '../capture/messages';
import { captureScreen } from '../capture/screen';
import { PracticeTable } from '../input/PracticeTable';
import { attachPointer } from '../input/pointer';
import { placementRegion } from '../physics/placement';
import { findBall, isOnTable } from '../physics/World';
import { CanvasRenderer, type TablePicture } from '../rendering/CanvasRenderer';
import { Controls } from '../ui/Controls';
import { Review } from '../ui/Review';
import { Draft } from '../vision/draft';
import type { Picture } from '../vision/picture';
import { Session } from './state';

/** Time per frame for simulating nearby shots, leaving the rest for drawing (ms). */
const PREDICTION_BUDGET_MS = 8;

function toCanvas({ width, height, data }: Picture): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const image = canvas.getContext('2d')!.createImageData(width, height);
  image.data.set(data);
  canvas.getContext('2d')!.putImageData(image, 0, 0);
  return canvas;
}

/**
 * Lets the browser paint before the main thread is busy for a while. Choosing a window
 * can put this page in the background, where nothing is painted, so the wait is limited.
 */
const afterPaint = (): Promise<void> =>
  new Promise((done) => {
    requestAnimationFrame(() => setTimeout(done, 0));
    setTimeout(done, 200);
  });

/** Wires the session, input, renderer and controls together and runs the frame loop. */
export class App {
  private readonly session = new Session();
  private readonly table = new PracticeTable(this.session);
  private readonly canvas = document.querySelector<HTMLCanvasElement>('#table')!;
  private readonly renderer = new CanvasRenderer(
    this.canvas,
    this.session.world.config,
    this.session.world.table,
  );
  private readonly controls: Controls;
  private readonly review: Review;
  private readonly notice = document.querySelector<HTMLElement>('#notice')!;
  private readonly captureButton = document.querySelector<HTMLButtonElement>('#capture')!;
  /** The picture the current setup came from, or null for a built-in layout. */
  private picture: TablePicture | null = null;
  /** True while a capture is being taken or read. */
  private capturing = false;
  private hovered: { ballId: number | null; pocketId: string | null } = {
    ballId: null,
    pocketId: null,
  };
  private frameRequested = false;
  /** True when the controls no longer match the session. */
  private controlsStale = true;
  /** Timestamp of the previous frame while the loop is running, otherwise null. */
  private lastFrame: number | null = null;

  constructor() {
    this.controls = new Controls(this.session, {
      onChange: () => this.refresh(),
      onRestart: () => this.restart(),
      onViewChange: () => this.restart(),
    });
    this.review = new Review({
      onUse: (setup, { corners }, image) => {
        const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        this.picture = { image, corners };
        this.session.useCaptured({ ...setup, name: `Picture, ${time}` });
        this.controls.showPicture = true;
        this.setReviewing(false);
        this.restart();
        this.canvas.scrollIntoView({ block: 'nearest' });
      },
      onCancel: () => this.setReviewing(false),
      onRetake: () => void this.capture(),
    });
    this.captureButton.addEventListener('click', () => void this.capture());
    document.querySelector('#dismiss')!.addEventListener('click', () => this.say(null));
    attachPointer({
      canvas: this.canvas,
      table: this.table,
      getViewport: () => this.renderer.viewport,
      onChange: () => this.refresh(),
      onHover: (ballId, pocketId) => {
        if (ballId === this.hovered.ballId && pocketId === this.hovered.pocketId) return;
        this.hovered = { ballId, pocketId };
        this.requestFrame();
      },
    });
    // Size the canvas before the first frame is drawn, then follow the layout.
    this.resize();
    new ResizeObserver(() => this.resize()).observe(this.canvas);
    // Ball numbers are drawn on the canvas, which does not reflow when a font arrives.
    void document.fonts.load('700 12px Archivo').then(() => this.refresh());
    this.refresh();
  }

  /** Shows a message above the table, or clears it. */
  private say(text: string | null): void {
    this.notice.hidden = text === null;
    this.notice.querySelector('p')!.textContent = text ?? '';
  }

  private setReviewing(reviewing: boolean): void {
    if (!reviewing) this.review.close();
    document.querySelector<HTMLElement>('#review')!.hidden = !reviewing;
    document.querySelector<HTMLElement>('#practice')!.hidden = reviewing;
    document.querySelector<HTMLElement>('.setup')!.hidden = reviewing;
  }

  /** Takes one picture after the player asks for it and opens it for checking. */
  private async capture(): Promise<void> {
    if (this.capturing) return;
    this.capturing = true;
    this.captureButton.disabled = true;
    // An earlier picture that was never accepted is dropped first, so it cannot be
    // mistaken for the new one if this capture fails.
    this.setReviewing(false);
    this.say('Choose the window that shows the table. One picture is taken, then sharing ends.');
    try {
      const picture = await captureScreen();
      this.say('Looking for the table and balls…');
      await afterPaint();
      const draft = new Draft(picture);
      this.setReviewing(true);
      this.review.open(draft, toCanvas(picture));
      this.say(null);
    } catch (error) {
      this.setReviewing(false);
      this.say(CAPTURE_MESSAGES[error instanceof CaptureError ? error.problem : 'failed']);
      if (!(error instanceof CaptureError)) throw error;
    } finally {
      this.capturing = false;
      this.captureButton.disabled = false;
    }
  }

  /** Call after the balls were put somewhere else or another view was chosen. */
  private restart(): void {
    this.table.cancel();
    if (!this.session.captured) this.picture = null;
    const { config, table } = this.session.world;
    this.renderer.show(config, table, this.controls.showPicture ? this.picture : null);
    this.resize();
    this.refresh();
  }

  private resize(): void {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (width === 0 || height === 0) return;
    this.renderer.resize(width, height, window.devicePixelRatio);
    // Setting the canvas size clears it, so draw now rather than next frame.
    this.draw(performance.now());
    // Pocket names depend on which way up the table is.
    this.refresh();
  }

  /** Call after any change to the session. Updates happen once, in the next frame. */
  private refresh(): void {
    this.controlsStale = true;
    this.requestFrame();
  }

  private requestFrame(): void {
    if (this.frameRequested) return;
    this.frameRequested = true;
    requestAnimationFrame((now) => this.frame(now));
  }

  /** Frames are only requested while something is moving or has just changed. */
  private frame(now: number): void {
    this.frameRequested = false;
    const elapsed = this.lastFrame === null ? 0 : (now - this.lastFrame) / 1000;

    const wasRunning = this.session.phase === 'running';
    if (wasRunning) {
      for (const { ballId, pocketId } of this.session.advance(elapsed)) {
        const ball = findBall(this.session.world, ballId)!;
        this.renderer.startDrop(ballId, ball.pos, pocketId, now);
        this.controlsStale = true;
      }
    }
    const running = this.session.phase === 'running';
    if (wasRunning && !running) this.controlsStale = true;

    const predicting = this.extendForecast();
    if (this.controlsStale) {
      this.controlsStale = false;
      this.controls.update(this.table.draggedBallId, this.renderer.viewport.portrait);
    }
    const animating = this.draw(now);
    this.lastFrame = running || animating ? now : null;
    if (running || animating || predicting) this.requestFrame();
  }

  /** Simulates nearby shots for a few milliseconds. Returns true if some are left. */
  private extendForecast(): boolean {
    const { forecast } = this.session;
    if (!forecast || forecast.isComplete) return false;
    const deadline = performance.now() + PREDICTION_BUDGET_MS;
    do forecast.computeNext();
    while (!forecast.isComplete && performance.now() < deadline);
    this.controlsStale = true;
    return !forecast.isComplete;
  }

  private draw(now: number): boolean {
    const { session, table } = this;
    const draggedId = table.draggedBallId;
    const setup = session.phase === 'setup';
    const highlightId = setup ? (draggedId ?? this.hovered.ballId) : null;
    this.canvas.dataset.cursor = !setup
      ? 'busy'
      : draggedId !== null
        ? 'drag'
        : highlightId !== null
          ? 'ball'
          : this.hovered.pocketId !== null
            ? 'pocket'
            : 'aim';
    const plan = session.potPlan;

    return this.renderer.render(
      {
        balls: session.world.balls
          .filter(isOnTable)
          .map((ball) => ({ id: ball.id, pos: session.displayPosition(ball) })),
        aim: session.canStrike
          ? {
              from: session.cueBall.pos,
              degrees: session.aimDegrees,
              speed: session.speed,
              side: session.tip.side,
            }
          : null,
        shots: session.forecast?.shots ?? [],
        targetId: setup ? session.targetId : null,
        pocketId: session.pocketId,
        ghost: plan && plan.problem === null ? plan.ghost : null,
        highlightId,
        pictureIsOld: !session.matchesPicture,
        region: draggedId === null ? null : placementRegion(session.world),
      },
      now,
    );
  }
}
