import type { Viewport } from '../rendering/geometry';
import type { PracticeTable } from './PracticeTable';

/** How close to a ball's centre a press may land and still pick it up (CSS px). */
const REACH_PX = { mouse: 12, touch: 24 } as const;
/** Pointer travel that turns a press into a drag (CSS px). */
const SLOP_PX = 4;

export interface PointerOptions {
  readonly canvas: HTMLCanvasElement;
  readonly table: PracticeTable;
  readonly getViewport: () => Viewport;
  readonly onChange: () => void;
  readonly onHover: (ballId: number | null, pocketId: string | null) => void;
}

/** Connects pointer events on the practice canvas to the practice table. */
export function attachPointer(options: PointerOptions): void {
  const { canvas, table, getViewport, onChange, onHover } = options;

  const locate = (event: PointerEvent) => {
    const viewport = getViewport();
    const rect = canvas.getBoundingClientRect();
    const point = viewport.toTable({
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    });
    const minimum = event.pointerType === 'mouse' ? REACH_PX.mouse : REACH_PX.touch;
    return {
      point,
      reach: Math.max(viewport.ballRadius, minimum) / viewport.scale,
      slop: SLOP_PX / viewport.scale,
    };
  };

  canvas.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    const { point, reach, slop } = locate(event);
    table.press(point, reach, slop);
    onChange();
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!event.isPrimary) return;
    const { point, reach } = locate(event);
    if (canvas.hasPointerCapture(event.pointerId)) {
      table.move(point);
      onChange();
    } else if (event.pointerType === 'mouse') {
      onHover(table.ballAt(point, reach), table.pocketAt(point, reach));
    }
  });

  canvas.addEventListener('pointerup', (event) => {
    if (!event.isPrimary) return;
    table.release();
    onChange();
  });

  canvas.addEventListener('pointercancel', () => {
    table.cancel();
    onChange();
  });

  canvas.addEventListener('pointerleave', () => onHover(null, null));
}
