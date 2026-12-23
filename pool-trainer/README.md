# Pool Trainer

A standalone pool practice table. Set up balls, choose a ball and a pocket, see where
your shot and small variations of it would go, then play it. It runs in your browser
on your own computer and needs no connection once installed.

**Status: Phases 1 and 2 are built. Phases 3 and 4 are planned and not implemented.**

| Phase | Scope | Status |
|---|---|---|
| 1 | Practice table, dragging, striking, physics, tests | Done |
| 2 | Ball and pocket selection, path prediction, cut angles, ghost ball, replay | Done |
| – | Spin: follow, draw and side, with sliding and cushion friction | Done |
| 3 | Stop-here targets and shot search | Planned |
| 4 | OpenCV.js analysis of images and video you supply | Planned |

Sending a ball to a chosen point instead of a pocket is also planned.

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
- **Add spin:** press or drag on the cue tip control, which shows the cue ball as you see it
  down the cue. High gives follow, low gives draw, and either side gives side spin. Pressing
  near the middle snaps to centre. The arrow keys move the tip by 5% and Home centres it.
- **Shoot:** set the cue ball speed and press Strike.
- **Replay shot:** puts every ball back where it was before your last shot, restores that
  shot's aim, speed, spin and selection, and plays it again. The result is identical.
- **Reset table:** restores the selected layout, centres the cue tip and forgets the last shot.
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
  ball or scratch. Only aim and speed vary. Cue tip position, friction, bounce and ball
  positions are taken as exact.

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
| Sliding friction | 0.2 | Ball on cloth while it skids: 0.2 × 9.81 = 1.96 m/s² |
| Rolling friction | 0.01 | Constant deceleration of 0.01 × 9.81 = 0.0981 m/s² |
| Side spin decay | 10 rad/s² | How fast spin about the vertical axis dies away |
| Ball restitution | 0.95 | Share of closing speed returned between balls |
| Cushion restitution | 0.80 | Share of speed into the cushion that is returned |
| Cushion friction | 0.2 | Limit on the sideways and rolling grip of the cushion |
| Pocket capture radius | 0.060 m | A ball drops when its centre comes this close to the pocket centre |
| Corner / side mouth | 0.117 / 0.130 m | Opening between cushion tips |
| Strike speed | 0.2 to 8 m/s | Cue ball speed after the hit |
| Miscue limit | 0.5 ball radii | Furthest the tip may be from the centre of the cue ball |

These are typical published values, not measurements of a particular table. Most come from
Dr. Dave Alciatore's [table of pool physical properties](https://drdavepoolinfo.com/faq/physics/physical-properties/).
Published cushion friction varies more, from about 0.14 to 0.25.

### Spin

- The cue is level. Hitting a distance `d` from the centre at speed `v` gives the ball a spin
  of `5vd / 2R²`, where `R` is its radius.
- **Sliding:** while the bottom of the ball slips on the cloth, friction acts against the slip.
  It changes both speed and spin, and bends the path if the two point different ways. That is
  what makes follow and draw curve after a cut.
- **Rolling:** once the slip is gone the ball rolls and slows gently. A centre-ball hit reaches
  this at 5/7 of its starting speed.
- **Cushions:** friction there acts along the rail and up the face of the cushion. Side spin
  changes the rebound angle, and a ball meeting a cushion at an angle picks up side spin.

### How a step works

1. Apply half a step of cloth friction to speed and spin.
2. Find the earliest contact among all balls, cushion noses, pocket facings, cushion tips
   and pockets. Move everything to that moment, resolve it, and repeat until the step is used up.
3. Apply the other half step of friction.

Contact times are solved, not sampled, so fast balls cannot pass through each other or
through cushions. The same setup always gives bit-identical results in the same browser,
at any frame rate.

### Known limitations

- **No friction between balls.** Cut shots and side spin do not throw the object ball, and no
  spin passes from one ball to another.
- **Always a level cue.** Side spin does not push the cue ball off line (squirt) or curve it on
  the way to the first contact (swerve). Real shots with side spin need an aim adjustment that
  the app does not show.
- **Simple cushions.** The share of speed returned is the same at every speed, and the cushion
  touches the ball at the height of its centre. Real cushions touch higher and give way.
- **Flat pockets.** Capture depends only on position. Rattles off the facings are simulated,
  but a ball cannot hop over a pocket or bounce out of one.
- **Strictly two-dimensional.** No jumps, cue elevation, table slope or cloth nap.
- **Contacts are resolved one at a time.** In a tight cluster, real balls share an impact.
  Racked balls start 0.1 mm apart.
- **Small errors grow.** The table shows how far the worse-placed ball ended from its original
  finish in 490 random centre-ball shots at 1 to 4 m/s, each hitting one other ball with nothing
  dropping. Treat anything after two or three collisions as one plausible outcome.

  | Change | Median | 1 shot in 10 moved more than |
  |---|---|---|
  | Aim by 0.1° | 86 mm | 466 mm |
  | Speed by 1% | 29 mm | 85 mm |
  | Tip height by 0.7 mm (5% on the control) | 70 mm | 172 mm |
  | Time step cut to an eighth | 1.2 mm | 7.5 mm |

- **Aiming at a full rack at high speed is slower.** Each prediction simulates a whole break
  15 times, so the frame rate can dip and the faint lines arrive a moment after the main one.
- **Balls can only be positioned with a pointer.** Selection, aim, speed, spin and all buttons work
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
    ui/         Controls.ts  SpinPad.ts  readout.ts  styles.css
  tests/        physics.test.ts  spin.test.ts  prediction.test.ts
                session.test.ts  helpers.ts
```

`vision/` arrives with Phase 4. OpenCV.js is not installed yet because nothing uses it.

## Scope

Pool Trainer works only on its own practice table. It does not read, control or draw over
other programs, send input to them, collect usage data, or download code. Phase 4 will
accept only media you choose to import.
