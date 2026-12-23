import type { Session } from '../app/state';
import { MAX_TIP_OFFSET } from '../physics/config';
import { CENTRE_BALL, type TipOffset } from '../physics/simulation';
import { tipText } from './readout';

/** One press of an arrow key, as a share of the miscue limit. */
const KEY_STEP = 0.05;
/** Presses this close to the middle count as exactly centre (share of the ball radius). */
const SNAP = 0.035;

const KEYS: Record<string, TipOffset> = {
  ArrowLeft: { side: -1, height: 0 },
  ArrowRight: { side: 1, height: 0 },
  ArrowUp: { side: 0, height: 1 },
  ArrowDown: { side: 0, height: -1 },
};

export interface SpinPadElements {
  /** Face of the cue ball as the player sees it, exactly one ball across. */
  readonly pad: HTMLElement;
  /** Sliders for keyboards and screen readers. They are not visible. */
  readonly side: HTMLInputElement;
  readonly height: HTMLInputElement;
  readonly value: HTMLOutputElement;
}

/** Lets the player choose where the cue tip meets the cue ball. */
export class SpinPad {
  constructor(
    private readonly session: Session,
    private readonly elements: SpinPadElements,
    onChange: () => void,
  ) {
    const { pad, side, height } = elements;
    const set = (tip: TipOffset): void => {
      if (session.phase !== 'setup') return;
      session.setTip(tip);
      onChange();
    };

    const point = (event: PointerEvent): void => {
      const box = pad.getBoundingClientRect();
      const x = ((event.clientX - box.left) / box.width) * 2 - 1;
      const y = 1 - ((event.clientY - box.top) / box.height) * 2;
      set(Math.hypot(x, y) < SNAP ? CENTRE_BALL : { side: x, height: y });
    };
    pad.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      pad.setPointerCapture(event.pointerId);
      point(event);
    });
    // Stops a drag from selecting text, which scrolls the page at the window's edge,
    // and lets the arrow keys fine-tune the position after a click.
    pad.addEventListener('mousedown', (event) => {
      event.preventDefault();
      side.focus({ preventScroll: true });
    });
    pad.addEventListener('pointermove', (event) => {
      if (pad.hasPointerCapture(event.pointerId)) point(event);
    });

    // Every arrow key works from either slider, so one Tab stop is enough to aim both ways.
    pad.addEventListener('keydown', (event) => {
      const direction = KEYS[event.key];
      if (!direction && event.key !== 'Home') return;
      event.preventDefault();
      if (!direction) return set(CENTRE_BALL);
      const move = (from: number, by: number): number =>
        (Math.round(from / MAX_TIP_OFFSET / KEY_STEP) + by) * KEY_STEP * MAX_TIP_OFFSET;
      const { tip } = session;
      set({
        side: direction.side ? move(tip.side, direction.side) : tip.side,
        height: direction.height ? move(tip.height, direction.height) : tip.height,
      });
    });
    // Assistive technology can also set the sliders directly.
    for (const input of [side, height]) {
      input.addEventListener('input', () =>
        set({
          side: (side.valueAsNumber / 100) * MAX_TIP_OFFSET,
          height: (height.valueAsNumber / 100) * MAX_TIP_OFFSET,
        }),
      );
    }
  }

  update(): void {
    const { pad, side, height, value } = this.elements;
    const { tip, phase } = this.session;
    pad.style.setProperty('--side', String(tip.side));
    pad.style.setProperty('--height', String(tip.height));
    pad.classList.toggle('disabled', phase !== 'setup');
    const text = tipText(tip);
    for (const [input, offset] of [[side, tip.side], [height, tip.height]] as const) {
      input.disabled = phase !== 'setup';
      input.value = String(Math.round((offset / MAX_TIP_OFFSET) * 100));
      input.setAttribute('aria-valuetext', text);
    }
    if (value.textContent !== text) value.textContent = text;
  }
}
