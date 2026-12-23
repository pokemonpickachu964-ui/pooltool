import type { Session } from '../app/state';
import { SPREADS, type SpreadId } from '../app/types';
import { SPEED_LIMITS, type PhysicsConfig } from '../physics/config';
import { LAYOUTS } from '../physics/layouts';
import { CUE_BALL_ID, isOnTable } from '../physics/World';
import { ballName, drawBall } from '../rendering/balls';
import { pocketName } from '../rendering/geometry';
import { aimText, readShot, type Reading } from './readout';
import { SpinPad } from './SpinPad';

/** One press of an aim button or arrow key (degrees). */
const AIM_STEP = 0.1;

export interface ControlsOptions {
  /** Something changed that needs a redraw. */
  readonly onChange: () => void;
  /** The balls were put somewhere else, by a reset, a new layout or a replay. */
  readonly onRestart: () => void;
  /** The player switched between the picture and the practice table. */
  readonly onViewChange: () => void;
}

const list = new Intl.ListFormat('en-GB', { type: 'conjunction' });

export function statusText(session: Session, draggedId: number | null): string {
  if (draggedId !== null) return `Moving ${ballName(draggedId)}.`;
  if (session.phase === 'running') return 'Balls are rolling.';
  if (!isOnTable(session.cueBall)) {
    return 'The cue ball went in a pocket. Put it back to shoot again.';
  }
  const shot = session.lastShot;
  if (!shot && session.captured) {
    return 'This is the setup from your picture. Click a ball and a pocket, or press the cloth to aim.';
  }
  if (!shot) return 'Drag balls to set up the table. Press the cloth to aim, or click a ball and a pocket.';
  const pocketed = shot.pocketed.filter((id) => id !== CUE_BALL_ID).map(String);
  const noun = pocketed.length === 1 ? 'ball' : 'balls';
  const result =
    pocketed.length > 0 ? `Pocketed ${noun} ${list.format(pocketed)}.` : 'Nothing pocketed.';
  return shot.cappedSteps > 0
    ? `${result} This shot had too many collisions to simulate fully, so do not rely on it.`
    : result;
}

/** The numbers shown in the app come from the running configuration, so they cannot drift. */
export function modelRows(config: PhysicsConfig): [string, string][] {
  const mm = (metres: number): string => `${Number((metres * 1000).toFixed(3))} mm`;
  const percent = (share: number): string => `${Math.round(share * 100)}%`;
  const sliding = (config.slidingFriction * config.gravity).toFixed(2);
  const rolling = (config.rollingFriction * config.gravity).toFixed(3);
  return [
    ['Playing surface', `${config.tableLength} × ${config.tableWidth} m`],
    ['Ball radius', mm(config.ballRadius)],
    ['Sliding friction', `${config.slidingFriction} (slows ${sliding} m/s²)`],
    ['Rolling friction', `${config.rollingFriction} (slows ${rolling} m/s²)`],
    ['Side spin slows by', `${config.spinDeceleration} rad/s each second`],
    ['Ball to ball speed returned', percent(config.ballRestitution)],
    ['Cushion speed returned', percent(config.cushionRestitution)],
    ['Cushion friction', String(config.cushionFriction)],
    ['Pocket capture radius', mm(config.pocketCaptureRadius)],
    ['Time step', `1/${Math.round(1 / config.timestep)} s, cut at each collision`],
  ];
}

function element<T extends Element>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`Missing element: ${selector}`);
  return found;
}

/** Binds the page's form controls to the session. */
export class Controls {
  /** Draw results on the captured picture, while the setup comes from one. */
  showPicture = true;
  private readonly view = element<HTMLSelectElement>('#view');
  private readonly viewLabel = element<HTMLElement>('label[for="view"]');
  private readonly status = element<HTMLElement>('#status');
  private readonly tray = element<HTMLElement>('#tray');
  private readonly layout = element<HTMLSelectElement>('#layout');
  private readonly speed = element<HTMLInputElement>('#speed');
  private readonly speedValue = element<HTMLOutputElement>('#speed-value');
  private readonly aim = element<HTMLInputElement>('#aim');
  private readonly strike = element<HTMLButtonElement>('#strike');
  private readonly replay = element<HTMLButtonElement>('#replay');
  private readonly spread = element<HTMLSelectElement>('#spread');
  private readonly target = element<HTMLSelectElement>('#target');
  private readonly pocket = element<HTMLSelectElement>('#pocket');
  private readonly aimButtons = [
    element<HTMLButtonElement>('#aim-right'),
    element<HTMLButtonElement>('#aim-left'),
  ];
  private readonly scratchCell = element<HTMLElement>('#scratch-cell');
  private readonly spin: SpinPad;
  private trayKey = '';
  private targetKey = '';
  private pocketKey = '';
  private config: PhysicsConfig | null = null;

  constructor(
    private readonly session: Session,
    private readonly options: ControlsOptions,
  ) {
    for (const { id, name } of LAYOUTS) this.layout.add(new Option(name, id));
    this.layout.addEventListener('change', () => {
      const layout = LAYOUTS.find(({ id }) => id === this.layout.value);
      if (layout) session.selectLayout(layout.id);
      options.onRestart();
    });
    this.view.addEventListener('change', () => {
      this.showPicture = this.view.value === 'picture';
      options.onViewChange();
    });
    element<HTMLButtonElement>('#reset').addEventListener('click', () => {
      session.reset();
      options.onRestart();
    });

    this.speed.min = String(SPEED_LIMITS.min);
    this.speed.max = String(SPEED_LIMITS.max);
    this.speed.addEventListener('input', () => {
      session.setSpeed(this.speed.valueAsNumber);
      options.onChange();
    });

    this.aim.addEventListener('input', () => {
      session.setAim(this.aim.valueAsNumber);
      options.onChange();
    });
    // Typing is left alone until the field is done with, then shown normalised.
    this.aim.addEventListener('change', () => this.showAim());
    const nudge = (degrees: number): void => {
      session.nudgeAim(degrees);
      this.showAim();
      options.onChange();
    };
    this.aim.addEventListener('keydown', (event) => {
      const direction = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0;
      if (direction === 0) return;
      event.preventDefault();
      nudge(direction * AIM_STEP * (event.shiftKey ? 10 : 1));
    });
    this.aimButtons.forEach((button, i) =>
      button.addEventListener('click', () => nudge(i === 0 ? -AIM_STEP : AIM_STEP)),
    );

    this.spin = new SpinPad(
      session,
      {
        pad: element('#spin-pad'),
        side: element('#spin-side'),
        height: element('#spin-height'),
        value: element('#spin-value'),
      },
      options.onChange,
    );

    for (const { id, degrees, speedShare } of SPREADS) {
      this.spread.add(new Option(`±${degrees}°, ±${speedShare * 100}% speed`, id));
    }
    this.spread.add(new Option('Hide predictions', 'off'));
    this.spread.addEventListener('change', () => {
      session.spreadId = this.spread.value as SpreadId;
      options.onChange();
    });
    this.target.addEventListener('change', () => {
      session.selectTarget(this.target.value === '' ? null : Number(this.target.value));
      options.onChange();
    });
    this.pocket.addEventListener('change', () => {
      session.selectPocket(this.pocket.value || null);
      options.onChange();
    });

    this.strike.addEventListener('click', () => {
      if (isOnTable(session.cueBall)) session.strike();
      else session.returnBall(CUE_BALL_ID);
      options.onChange();
    });
    this.replay.addEventListener('click', () => {
      session.replay();
      options.onRestart();
    });
  }

  update(draggedId: number | null, portrait: boolean): void {
    const { session } = this;
    const setup = session.phase === 'setup';

    const status = statusText(session, draggedId);
    if (this.status.textContent !== status) this.status.textContent = status;

    this.updateLayouts();
    this.updateModel();
    this.speed.value = String(session.speed);
    this.speedValue.textContent = `${session.speed.toFixed(1)} m/s`;
    this.speed.setAttribute('aria-valuetext', `${session.speed.toFixed(1)} metres per second`);
    if (document.activeElement !== this.aim) this.showAim();
    for (const control of [this.aim, ...this.aimButtons, this.speed, this.target, this.pocket]) {
      control.disabled = !setup;
    }
    this.spin.update();
    this.strike.disabled = !setup;
    this.replay.disabled = !session.canReplay;
    this.spread.value = session.spreadId;
    this.strike.textContent = setup && !session.canStrike ? 'Put cue ball back' : 'Strike';

    this.updateSelection(portrait);
    const { cut, aim, pots, scratch } = readShot(session, portrait);
    this.show('cut', cut);
    this.show('needed', aim);
    this.show('pots', pots);
    this.show('scratch', scratch);
    this.scratchCell.classList.toggle('warning', scratch.warning === true);

    this.updateTray();
  }

  /** Lists the setup from the picture next to the built-in layouts while it is in use. */
  private updateLayouts(): void {
    const { captured, layoutId } = this.session;
    const listed = this.layout.querySelector<HTMLOptionElement>('[value="captured"]');
    if (captured && !listed) this.layout.add(new Option(captured.name, 'captured'), 0);
    else if (captured && listed) listed.textContent = captured.name;
    else listed?.remove();
    this.layout.value = captured ? 'captured' : layoutId;
    this.view.hidden = this.viewLabel.hidden = captured === null;
    this.view.value = this.showPicture ? 'picture' : 'table';
  }

  private updateModel(): void {
    const { config } = this.session.world;
    if (config === this.config) return;
    this.config = config;
    const rows = modelRows(config).map(([term, value]) => {
      const row = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = term;
      dd.textContent = value;
      row.append(dt, dd);
      return row;
    });
    element('#model').replaceChildren(...rows);
  }

  private show(id: string, { value, note }: Reading): void {
    element(`#${id}`).textContent = value;
    // Unchanged text is left alone so screen readers do not repeat it.
    const noteElement = element(`#${id}-note`);
    if (noteElement.textContent !== note) noteElement.textContent = note;
  }

  /** Options are rebuilt only when they change, so an open list is not disturbed. */
  private updateSelection(portrait: boolean): void {
    const { session } = this;
    const { balls, table } = session.world;
    const ids = balls.filter((b) => isOnTable(b) && b.id !== CUE_BALL_ID).map((b) => b.id);
    if (this.targetKey !== ids.join()) {
      this.targetKey = ids.join();
      this.target.replaceChildren(
        new Option('None', ''),
        ...ids.map((id) => new Option(`Ball ${id}`, String(id))),
      );
    }
    if (this.pocketKey !== String(portrait)) {
      this.pocketKey = String(portrait);
      const options = table.pockets.map((pocket) => {
        const name = pocketName(pocket, table, portrait);
        return new Option(name[0]!.toUpperCase() + name.slice(1), pocket.id);
      });
      this.pocket.replaceChildren(new Option('None', ''), ...options);
    }
    this.target.value = String(session.targetId ?? '');
    this.pocket.value = session.pocketId ?? '';
  }

  private showAim(): void {
    this.aim.value = aimText(this.session.aimDegrees);
  }

  private updateTray(): void {
    const { session } = this;
    const pocketed = session.world.balls.filter((ball) => !isOnTable(ball)).map((ball) => ball.id);
    const setup = session.phase === 'setup';
    const key = `${setup}:${pocketed.join()}`;
    if (key === this.trayKey) return;
    this.trayKey = key;

    const buttons = pocketed.map((id) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.disabled = !setup;
      button.title = `Put ${ballName(id)} back on the table`;
      button.setAttribute('aria-label', button.title);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 56;
      drawBall(canvas.getContext('2d')!, id, { x: 28, y: 28 }, 27);
      button.append(canvas);
      button.addEventListener('click', () => {
        session.returnBall(id);
        this.options.onChange();
      });
      return button;
    });
    this.tray.replaceChildren(...buttons);
  }
}
