# Pool Trainer

A standalone pool practice table. Set up balls, choose a ball and a pocket, see where
your shot and small variations of it would go, then play it. It runs in your browser
on your own computer and needs no connection once installed.

**Status: Phases 1 and 2 are built. Phases 3 and 4 are planned and not implemented.**

| Phase | Scope | Status |
|---|---|---|
| 1 | Practice table, dragging, striking, physics, tests | Done |
| 2 | Ball and pocket selection, path prediction, cut angles, ghost ball, replay | Done |
| 3 | Stop-here targets and shot search | Planned |
| 4 | OpenCV.js analysis of images and video you supply | Planned |

Spin, and sending a ball to a chosen point instead of a pocket, are also planned.

## Run it on Windows

Install Node.js (22.12 or newer, or 24) once. Open a new terminal afterwards so
`node` is found:

```powershell
winget install OpenJS.NodeJS.LTS
```

Then, from the root of this repository:

```powershell
cd pool-trainer
npm.cmd ci
npm.cmd run dev
```

Open <http://localhost:5173>. Press Ctrl+C in the terminal to stop.

The commands use `npm.cmd` because PowerShell's default script policy can block
plain `npm`. On macOS and Linux, use `npm`.

### Tests

```powershell
npm.cmd test
npm.cmd run typecheck
```

### Build a copy that opens with a double-click

```powershell
npm.cmd run build
start .\dist\index.html
```

`dist` is self-contained: it needs neither Node.js nor a server. Its content security
policy makes the browser refuse every network connection from the page.

## Using it

- **Move a ball:** drag it. It stays on the playing surface and never overlaps another ball.
- **Choose a shot:** click a ball, then a pocket, or use the Ball and Pocket lists. Clicking
  a ball also aims at its centre. Clicking the chosen pocket again clears it.
- **Aim:** press or drag on the cloth, type an angle, or use the −0.1 and +0.1 buttons. In
  the angle field, the arrow keys turn by 0.1° and Shift with an arrow key by 1°.
- **Shoot:** set the cue ball speed and press Strike.
- **Replay shot:** puts every ball back where it was before your last shot, restores that
  shot's aim, speed and selection, and plays it again. The result is identical.
- **Reset table:** restores the selected layout and forgets the last shot.
- **Put a ball back:** click it in the row of pocketed balls.

Angles run counter-clockwise from the table's long axis, and 0° points at the foot rail.
So +0.1 turns left as you look down the cue.

## Predictions

The app plays your shot on a copy of the table, using the same code that moves the real
balls, so the intended path matches what Strike then does. It also plays 14 shots around
it: five angles by three speeds, across the range set under Nearby shots.

| On the table | Meaning |
|---|---|
| Solid white line | Cue ball |
| Dashed yellow line | The selected ball, or the first ball hit if none is selected |
| Dotted pale line | Any other ball that moves |
| Faint lines and dots | The nearby shots, and where each ball stops in them |
| See-through numbered ball | Where that ball finishes in the intended shot |
| White ring | The cue ball at the moment it first touches another ball |
| Dashed yellow ring | Ghost ball: where the cue ball must be to pot the selected ball |
| Red ring in a pocket | The cue ball drops there in at least one of the 15 shots |

- **Cut angle** is measured from the simulated shot, at the first ball hit.
- **Aim to pot** is geometry only. It aims for the middle of the pocket opening and does not
  check for balls in the way. It tells you how far to turn, and never turns the aim for you.
- **The counts are not odds of success.** They say how many of the 15 simulated shots pot the
  ball or scratch. Only aim and speed vary. Friction, bounce and ball positions are taken as exact.

## Physics model

SI units throughout: metres, seconds, metres per second. All balls have equal mass, so
mass cancels out. Every value lives in `src/physics/config.ts`, and the app displays the
main ones from the same object.

| Quantity | Value | Meaning |
|---|---|---|
| Playing surface | 2.54 × 1.27 m | 9 ft table, cushion nose to cushion nose |
| Ball radius | 0.028575 m | 2¼ in diameter |
| Time step | 1/240 s | Fixed, and cut at each collision |
| Frame clamp | 0.1 s | Most real time one rendered frame may simulate |
| Rolling friction | 0.01 | Constant deceleration of 0.01 × 9.81 = 0.0981 m/s² |
| Ball restitution | 0.95 | Share of closing speed returned between balls |
| Cushion restitution | 0.80 | Share of speed into the cushion that is returned |
| Pocket capture radius | 0.060 m | A ball drops when its centre comes this close to the pocket centre |
| Corner / side mouth | 0.117 / 0.130 m | Opening between cushion tips |
| Strike speed | 0.2 to 8 m/s | Cue ball speed after the hit |

These are typical values, not measurements of a particular table.

### How a step works

1. Apply half a step of friction.
2. Find the earliest contact among all balls, cushion noses, pocket facings, cushion tips
   and pockets. Move everything to that moment, resolve it, and repeat until the step is used up.
3. Apply the other half step of friction.

Contact times are solved, not sampled, so fast balls cannot pass through each other or
through cushions. The same setup always gives bit-identical results in the same browser,
at any frame rate.

### Known limitations

- **No sliding phase or spin.** Balls roll from the first instant. Follow, draw, stun and
  English are not modelled. After a full hit the cue ball nearly stops, and after a cut the
  balls part at close to 90°. Real rolling balls behave differently.
- **No friction between balls**, so there is no throw.
- **Simple cushions.** The loss is the same at every speed and angle, and speed along the
  cushion is unaffected. Real rebound angles depend on speed and spin.
- **Flat pockets.** Capture depends only on position. Rattles off the facings are simulated,
  but a ball cannot hop over a pocket or bounce out of one.
- **Strictly two-dimensional.** No jumps, cue elevation, table slope or cloth nap.
- **Contacts are resolved one at a time.** In a tight cluster, real balls share an impact.
  Racked balls start 0.1 mm apart.
- **Long shots are very sensitive.** In 315 random two-ball shots where nothing dropped,
  turning the aim by 0.01° moved the worst-placed ball a median of 42 mm by the time everything
  stopped. The time step itself accounted for a median of 0.3 mm. Treat anything after two or
  three collisions as one plausible outcome.
- **Aiming at a full rack at high speed is slower.** Each prediction simulates a whole break
  15 times, so the frame rate can dip and the faint lines arrive a moment after the main one.
- **Balls can only be positioned with a pointer.** Selection, aim, speed and all buttons work
  from the keyboard.

## Project layout

```
pool-trainer/
  index.html
  vite.config.ts           build settings, offline policy
  tsconfig.physics.json    compiles the simulation with no DOM types
  src/
    main.ts
    app/        App.ts (frame loop)  state.ts (session)  types.ts
    physics/    config.ts  table.ts  World.ts  collisions.ts
                simulation.ts  prediction.ts  aiming.ts
                placement.ts  layouts.ts  vec.ts
    rendering/  CanvasRenderer.ts  geometry.ts  balls.ts
    input/      PracticeTable.ts (drag and aim rules)  pointer.ts (browser events)
    ui/         Controls.ts  readout.ts  styles.css
  tests/        physics.test.ts  prediction.test.ts  session.test.ts  helpers.ts
```

`vision/` arrives with Phase 4. OpenCV.js is not installed yet because nothing uses it.

## Scope

Pool Trainer works only on its own practice table. It does not read, control or draw over
other programs, send input to them, collect usage data, or download code. Phase 4 will
accept only media you choose to import.
