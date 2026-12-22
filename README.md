<div align="center">
  <img src="assets/apex-racer-banner.png" alt="Apex GP" width="100%" />
</div>

# Apex GP

A top-down arcade racer that runs in the browser. Built with Next.js (App Router) and React, rendered on a 2D canvas. No game engine and no external assets: the track, the cars and the sound are all generated in code.

Four laps against five AI rivals on a closed circuit with a long straight, a set of esses and one tight hairpin.

Play it: https://sohailmulla.github.io/apex-racer/

![Apex GP, lap 1 of 4, six cars on the grid](assets/apex-racer-shot.png)

## Run it locally

```bash
npm install
npm run dev
```

Then open <http://localhost:3000>.

To preview the exact production build:

```bash
npm run build
npx serve out
```

## Put it on GitHub Pages

The project is set up to export as static HTML (`output: 'export'` in `next.config.mjs`), and `.github/workflows/deploy.yml` builds and deploys it on every push to `main`.

**1. Create the repo and push.** From the folder that holds this project:

```bash
git init
git add .
git commit -m "Apex GP"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/apex-racer.git
git push -u origin main
```

Create the empty repo on GitHub first, and swap in your own username. If you use the GitHub CLI instead, `gh repo create apex-racer --public --source=. --push` does the same thing in one step.

**2. Turn Pages on.** In the repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**. That is the only setting; the workflow supplies everything else.

**3. Watch the first deploy.** The **Actions** tab shows the run. It takes about a minute. The site then lives at:

```
https://YOUR-USERNAME.github.io/apex-racer/
```

Every later `git push` to `main` redeploys it.

### How the subfolder path is handled

A project site is served from `/<repo-name>/`, not from the root, so every asset URL has to carry that prefix. The workflow reads the repo name and passes it as `NEXT_PUBLIC_BASE_PATH`, which `next.config.mjs` feeds into Next's `basePath` and `assetPrefix`. Nothing to edit by hand.

Two cases where it differs:

- **A user site** (repo named `YOUR-USERNAME.github.io`) is served from the root. The workflow detects that and leaves the base path empty.
- **A custom domain** is also served from the root. Set `NEXT_PUBLIC_BASE_PATH: ''` in the workflow's build step, or delete that env line.

To build for a subfolder by hand:

```bash
NEXT_PUBLIC_BASE_PATH=/apex-racer npm run build
```

`out/` is then ready to serve from any host under `/apex-racer/`.

## Controls

| Key | Action |
| --- | --- |
| `↑` / `W` | Accelerate |
| `↓` / `S` | Brake, then reverse |
| `←` `→` / `A` `D` | Steer |
| `Space` / `Shift` | Handbrake (breaks grip for a drift) |
| `Enter` | Start / restart |
| `M` or the speaker button | Mute |

On a phone the game shows touch controls: arrows on the left, brake and throttle on the right, plus a drift button.

## How it works

- **Driving model.** Velocity is kept in world space and split into forward and sideways components every frame. Throttle and brakes act on the forward component, grip bleeds off the sideways component. Drop the grip with the handbrake and the car slides, because the body keeps rotating while the velocity vector lags behind it. Grass cuts grip and top speed. Barriers scrub speed and nudge the nose back along the track so a scrape does not pin you.
- **Track.** A hand-placed control polygon is resampled to uniform spacing and relaxed until no corner is tighter than a 420-unit radius, so the layout keeps its character but never produces a cusp. Everything else (lap detection, the AI racing line, barrier collision) works off that sampled centre line. The start line is placed automatically on the flattest part of the circuit.
- **Laps.** Four checkpoints per lap. A lap only counts when all four were visited in order, so cutting the course or reversing over the line does not score. Best lap is kept in `localStorage` between runs.
- **AI.** Five drivers with different pace and cornering appetite. They follow a smoothed racing line, brake for the tightest curvature inside their braking zone, avoid the car directly ahead, and reverse out if they get pinned. A gentle rubber band keeps the pack honest.
- **Camera.** North-up, follows the car with a look-ahead offset, zooms out with speed, shakes on contact.
- **Rendering.** The circuit is painted once into an offscreen canvas at startup, then blitted per frame with only the visible slice copied. Cars, particles and skid marks are drawn on top. Skid marks and tyre smoke come from the actual slip value, so they only appear when the car is really sliding.
- **Sound.** WebAudio only: two detuned oscillators through a low-pass for the engine, filtered noise for tyre squeal, short blips for the countdown and lap times. Starts on the first click or key press, as browsers require.

## Layout

```
app/
  layout.tsx        metadata and viewport
  page.tsx          renders the game
  globals.css       HUD, overlays, touch controls
components/
  RacerGame.tsx     canvas host, HUD wiring, overlays
lib/game/
  types.ts          shared types, tuning constants
  track.ts          circuit generation, projection, grid slots
  car.ts            driving model, collisions, lap logic
  ai.ts             rival driver
  render.ts         track painting, car and minimap drawing
  audio.ts          engine, tyres, blips
  input.ts          keyboard + touch
  engine.ts         game loop, race state, camera, particles
.github/workflows/
  deploy.yml        build and deploy to GitHub Pages
```

## Change things

Most of the feel lives in a handful of constants:

- `lib/game/types.ts`: `MAX_SPEED`, `TOTAL_LAPS`, car dimensions.
- `lib/game/car.ts`: `ENGINE_ACCEL`, `BRAKE_DECEL`, `MAX_STEER`, `GRIP`, `HANDBRAKE_GRIP`. Lower `GRIP` for a looser, drifter car; raise `MAX_STEER` for sharper turn-in.
- `lib/game/track.ts`: `CONTROL_POINTS` for the layout, `TRACK_HALF_WIDTH` for road width, `relaxTrack(scaled, 700, 420)` for how tight corners are allowed to get.
- `lib/game/engine.ts`: the `RIVALS` array holds each driver's pace and cornering, which is the difficulty dial.
- `app/globals.css`: HUD and overlay styling. The palette sits in `:root`.

## Demo mode

Add `?demo=1` to the URL and the AI drives the player car, so the race runs itself. Useful for watching the pack or for capturing footage.

## Notes

- Needs a browser with canvas 2D and `ResizeObserver`; anything current is fine.
- Audio needs one user gesture before it starts, which the start button provides.
- No external fonts, images or APIs. It runs offline once built.
