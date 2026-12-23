import { DEFAULT_CONFIG } from '../physics/config';
import { distance, type Vec2 } from '../physics/vec';
import { CUE_BALL_ID } from '../physics/World';
import { ballLabel, ballName, drawBall } from '../rendering/balls';
import { DraftRenderer, type Selection } from '../rendering/DraftRenderer';
import { regionAround, type Region } from '../rendering/geometry';
import type { Draft, DraftBall, Problem, TableSetup } from '../vision/draft';

/** How close a press has to be to pick something up (CSS px). */
const REACH_PX = { mouse: 12, touch: 24 } as const;

const list = new Intl.ListFormat('en-GB', { type: 'conjunction' });

const capital = (text: string): string => text[0]!.toUpperCase() + text.slice(1);

/** "ball 3", "balls 2 and 7" or "the cue ball and ball 7". */
function nameBalls(ids: readonly number[]): string {
  const numbers = ids.filter((id) => id !== CUE_BALL_ID).sort((a, b) => a - b);
  const parts = numbers.length < ids.length ? ['the cue ball'] : [];
  if (numbers.length > 0) {
    parts.push(`${numbers.length > 1 ? 'balls' : 'ball'} ${list.format(numbers.map(String))}`);
  }
  return parts.join(' and ');
}

/** What has to be put right, with balls that share a problem in one line. */
function problemLines(problems: readonly Problem[], usesPicturedSize: boolean): string[] {
  const lines: string[] = [];
  const has = (kind: Problem['kind']): boolean => problems.some((each) => each.kind === kind);
  const ballsThat = (kind: 'off-table' | 'no-room'): number[] =>
    problems.flatMap((each) => (each.kind === kind ? [each.id] : []));
  const say = (ids: readonly number[], where: string, fix: string): void => {
    if (ids.length === 0) return;
    const [are, them] = ids.length > 1 ? ['are', 'them'] : ['is', 'it'];
    lines.push(`${capital(nameBalls(ids))} ${are} ${where}. Move or remove ${them}${fix}.`);
  };

  if (has('no-outline')) {
    lines.push(
      'No table was found. Drag the four corners to the inner edges of the cushions, then press Find balls.',
    );
  }
  if (has('bad-outline')) lines.push('The outline is not a table shape. Move its corners.');
  if (has('no-cue-ball')) {
    lines.push(
      'There is no cue ball. Select the right ball and number it Cue ball, or add one.',
    );
  }
  say(ballsThat('off-table'), 'outside the outline', '');
  say(
    ballsThat('no-room'),
    'in a pocket or on top of another ball',
    usesPicturedSize ? ', or try the standard ball size' : '',
  );
  return lines;
}

/** What the player should look at before using the setup, most important first. */
export function reviewText(draft: Draft): string[] {
  const result = draft.convert();
  const lines = 'problems' in result ? problemLines(result.problems, draft.usePicturedSize) : [];
  if (draft.outlineMissing) return lines;
  if (draft.isOutlineUnsure) {
    lines.push('The table edges were hard to see. Check all four corners.');
  }
  const unsure = draft.unsureBalls.map(({ id }) => id);
  if (unsure.length > 0) {
    const them = unsure.length > 1 ? 'them' : 'it';
    lines.push(`Not sure about ${nameBalls(unsure)}. Confirm, correct or remove ${them}.`);
  }
  if ('shifted' in result && result.shifted.length > 0) {
    const moves = result.shifted.map(({ id, by }) => `${ballName(id)} by ${Math.round(by * 1000)} mm`);
    lines.push(`To fit on the table, these will move: ${list.format(moves)}.`);
  }
  if (lines.length === 0) {
    const count = draft.balls.length;
    lines.push(`Found the table and ${count} ${count === 1 ? 'ball' : 'balls'}. Check them against the picture.`);
  }
  return lines;
}

export interface ReviewOptions {
  readonly onUse: (setup: TableSetup, draft: Draft, image: HTMLCanvasElement) => void;
  readonly onCancel: () => void;
  readonly onRetake: () => void;
}

const element = <T extends HTMLElement>(id: string): T => {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing element: #${id}`);
  return found as T;
};

/** The step between capturing a picture and using it: shows what was found and lets it be fixed. */
export class Review {
  private readonly canvas = element<HTMLCanvasElement>('picture');
  private readonly messages = element('review-messages');
  private readonly found = element('found');
  private readonly number = element<HTMLSelectElement>('ball-number');
  private readonly accept = element<HTMLButtonElement>('accept-ball');
  private readonly remove = element<HTMLButtonElement>('remove-ball');
  private readonly add = element<HTMLButtonElement>('add-ball');
  private readonly size = element<HTMLSelectElement>('ball-size');
  private readonly zoom = element<HTMLButtonElement>('zoom');
  private readonly use = element<HTMLButtonElement>('use-setup');
  private readonly renderer = new DraftRenderer(this.canvas);

  private draft: Draft | null = null;
  private image: HTMLCanvasElement | null = null;
  private region: Region = { x: 0, y: 0, width: 1, height: 1 };
  private wholePicture = false;
  private selected: Selection = null;
  private adding = false;
  /** Offset from the pointer to what is being dragged (picture px), or null. */
  private grip: Vec2 | null = null;
  private frameRequested = false;

  constructor(options: ReviewOptions) {
    for (let id = CUE_BALL_ID; id <= 15; id++) this.number.add(new Option(ballLabel(id), String(id)));

    this.number.addEventListener('change', () => {
      const ball = this.selectedBall;
      if (ball) this.draft?.renumber(ball, Number(this.number.value));
      this.refresh();
    });
    this.accept.addEventListener('click', () => {
      if (this.selectedBall) this.draft?.accept(this.selectedBall);
      this.selectNextUnsure();
    });
    this.remove.addEventListener('click', () => this.removeSelected());
    this.add.addEventListener('click', () => {
      this.adding = !this.adding;
      this.refresh();
    });
    this.size.addEventListener('change', () => {
      if (this.draft) this.draft.usePicturedSize = this.size.value === 'pictured';
      this.refresh();
    });
    this.zoom.addEventListener('click', () => {
      this.wholePicture = !this.wholePicture;
      this.frame();
      this.refresh();
    });
    element('turn-table').addEventListener('click', () => {
      this.draft?.turn();
      this.refresh();
    });
    element('find-balls').addEventListener('click', () => {
      if (!this.draft) return;
      // The player has seen the outline and is asking to go on with it.
      if (this.draft.outlineMissing) this.draft.outlineConfidence = null;
      this.draft.checkPockets();
      this.draft.findBalls();
      this.selectNextUnsure();
    });
    element('retake').addEventListener('click', () => options.onRetake());
    element('cancel-review').addEventListener('click', () => options.onCancel());
    this.use.addEventListener('click', () => {
      const result = this.draft?.convert();
      if (this.draft && this.image && result && 'setup' in result) {
        options.onUse(result.setup, this.draft, this.image);
      }
    });
    this.attachPointer();
    this.attachKeys();
    new ResizeObserver(() => this.refresh()).observe(this.canvas);
  }

  open(draft: Draft, image: HTMLCanvasElement): void {
    this.draft = draft;
    this.image = image;
    this.adding = false;
    this.grip = null;
    this.wholePicture = draft.outlineMissing;
    this.frame();
    this.selectNextUnsure();
  }

  /** Forgets the picture, so nothing can be read from it again. */
  close(): void {
    this.draft = null;
    this.image = null;
    this.selected = null;
  }

  private get selectedBall(): DraftBall | null {
    return typeof this.selected === 'object' ? this.selected : null;
  }

  private frame(): void {
    if (!this.draft) return;
    const { picture, corners } = this.draft;
    this.region = this.wholePicture
      ? { x: 0, y: 0, width: picture.width, height: picture.height }
      : regionAround(corners, picture);
  }

  private select(selected: Selection): void {
    this.selected = selected;
    this.refresh();
  }

  private removeSelected(): void {
    if (!this.draft || !this.selectedBall) return;
    this.draft.removeBall(this.selectedBall);
    this.selectNextUnsure();
  }

  private selectNextUnsure(): void {
    this.select(this.draft?.unsureBalls[0] ?? null);
  }

  private moveSelected(to: Vec2): void {
    const { draft, selected } = this;
    if (!draft || selected === null) return;
    if (typeof selected === 'number') draft.moveCorner(selected, to);
    else draft.moveBall(selected, to);
  }

  /** The corner or ball under a point, nearest first. Corners win, as they are smaller. */
  private itemAt(point: Vec2, reach: number): Selection {
    const { draft } = this;
    if (!draft) return null;
    const corner = draft.corners.findIndex((each) => distance(each, point) <= reach);
    if (corner >= 0) return corner;
    const near = draft.balls
      .map((ball) => ({ ball, away: distance(ball.pos, point) }))
      .filter(({ ball, away }) => away <= Math.max(reach, draft.ballPixels(ball.pos)))
      .sort((a, b) => a.away - b.away);
    return near[0]?.ball ?? null;
  }

  private attachPointer(): void {
    const { canvas } = this;
    const locate = (event: PointerEvent): { point: Vec2; reach: number } => {
      const rect = canvas.getBoundingClientRect();
      const { fit } = this.renderer;
      const reach = event.pointerType === 'mouse' ? REACH_PX.mouse : REACH_PX.touch;
      return {
        point: fit.toPicture({ x: event.clientX - rect.left, y: event.clientY - rect.top }),
        reach: reach / fit.scale,
      };
    };

    canvas.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || event.button !== 0 || !this.draft) return;
      canvas.setPointerCapture(event.pointerId);
      const { point, reach } = locate(event);
      let item = this.itemAt(point, reach);
      if (this.adding && item === null) {
        item = this.draft.addBall(point);
        this.adding = false;
      }
      const at = typeof item === 'number' ? this.draft.corners[item]! : item?.pos;
      this.grip = at ? { x: at.x - point.x, y: at.y - point.y } : null;
      this.select(item);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!event.isPrimary) return;
      const { point, reach } = locate(event);
      if (this.grip && canvas.hasPointerCapture(event.pointerId)) {
        this.moveSelected({ x: point.x + this.grip.x, y: point.y + this.grip.y });
        this.refresh();
      } else {
        const over = this.itemAt(point, reach) !== null;
        canvas.dataset.cursor = this.adding && !over ? 'aim' : over ? 'ball' : '';
      }
    });
    const release = (): void => {
      if (this.grip && typeof this.selected === 'number') this.draft?.checkPockets();
      this.grip = null;
      this.refresh();
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
  }

  private attachKeys(): void {
    const steps: Record<string, readonly [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    this.canvas.addEventListener('keydown', (event) => {
      if (event.key === 'Delete' && this.selectedBall) {
        event.preventDefault();
        this.removeSelected();
        return;
      }
      const step = steps[event.key];
      if (!step || this.selected === null || !this.draft) return;
      event.preventDefault();
      const { selected } = this;
      const from = typeof selected === 'number' ? this.draft.corners[selected]! : selected.pos;
      const by = event.shiftKey ? 10 : 1;
      this.moveSelected({ x: from.x + step[0] * by, y: from.y + step[1] * by });
      if (typeof selected === 'number') this.draft.checkPockets();
      this.refresh();
    });
  }

  private refresh(): void {
    if (this.frameRequested) return;
    this.frameRequested = true;
    requestAnimationFrame(() => {
      this.frameRequested = false;
      this.update();
    });
  }

  private update(): void {
    const { draft, image } = this;
    if (!draft || !image) return;
    this.renderer.render(draft, image, this.region, this.selected);

    const lines = reviewText(draft);
    if (this.adding) lines.unshift('Press the picture where the ball is.');
    const text = lines.join('\n');
    if (this.messages.dataset.text !== text) {
      this.messages.dataset.text = text;
      this.messages.replaceChildren(
        ...lines.map((line) => {
          const p = document.createElement('p');
          p.textContent = line;
          return p;
        }),
      );
    }

    const ball = this.selectedBall;
    this.number.disabled = this.remove.disabled = ball === null;
    this.accept.disabled = ball === null || !draft.unsureBalls.includes(ball);
    this.number.value = ball ? String(ball.id) : '';
    this.add.disabled = draft.balls.length > 15;
    this.add.setAttribute('aria-pressed', String(this.adding));
    this.zoom.textContent = this.wholePicture ? 'Zoom to table' : 'Show whole picture';

    const mm = (radius: number): number => Math.round(radius * 2000);
    const { picturedRadius } = draft;
    this.size.replaceChildren(
      ...(picturedRadius ? [new Option(`As pictured, ${mm(picturedRadius)} mm`, 'pictured')] : []),
      new Option(`Standard, ${mm(DEFAULT_CONFIG.ballRadius)} mm`, 'standard'),
    );
    this.size.value = draft.usePicturedSize ? 'pictured' : 'standard';
    this.size.disabled = picturedRadius === null;

    this.use.disabled = 'problems' in draft.convert();
    const unsure = draft.unsureBalls.length;
    this.use.textContent =
      unsure > 0 && !this.use.disabled
        ? `Use with ${unsure} unchecked ${unsure === 1 ? 'ball' : 'balls'}`
        : 'Use this setup';
    this.updateFound(draft);
  }

  private updateFound(draft: Draft): void {
    const unsure = new Set(draft.unsureBalls);
    const balls = [...draft.balls].sort((a, b) => a.id - b.id);
    const key = balls.map((b) => `${b.id}${unsure.has(b)}${b === this.selected}`).join();
    if (this.found.dataset.key === key) return;
    this.found.dataset.key = key;
    const hadFocus = this.found.contains(document.activeElement);
    const buttons = balls.map((ball) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.classList.toggle('unsure', unsure.has(ball));
      button.setAttribute('aria-pressed', String(ball === this.selected));
      button.setAttribute(
        'aria-label',
        `Select ${ballName(ball.id)}${unsure.has(ball) ? ', not sure' : ''}`,
      );
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 56;
      drawBall(canvas.getContext('2d')!, ball.id, { x: 28, y: 28 }, 27);
      button.append(canvas);
      button.addEventListener('click', () => this.select(ball));
      return button;
    });
    this.found.replaceChildren(...buttons);
    if (hadFocus) this.found.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  }
}
