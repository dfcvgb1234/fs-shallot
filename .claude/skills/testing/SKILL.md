---
name: testing
description: How to test this repository without a GPU, and which checks a change needs. Read it before running any test, browser check, renderer check or screenshot here, when one is slow, times out or finds no WebGPU adapter or browser, and when planning how to verify a change.
---

# Testing

Claude's cloud machines have no GPU. Everything that draws runs on the processor, and takes seconds where a real GPU takes milliseconds. That is expected: don't investigate it again. Pick few checks, and run them with `tests/run.sh`.

## What to run

| When | Run |
|---|---|
| While you write | `bun check` (2 s) and `bun test ./src/<area>/<file>.test.ts` (seconds) |
| Before you finish, once | `bun check`, `bun test` (about 1 minute), and the one to three checks below that fit the change |
| Everything | leave it to CI, which runs every check on a pull request to `main` |

Put new rules (prices, states, what is allowed) in `*.test.ts`. They run in milliseconds and need no GPU. One that needs the whole farm at work starts `SimPlugin` alone (`src/sim/sim.test.ts`): that needs no GPU either, and a month takes about a second. `hashSim` (`src/sim/hash.ts`) tells whether two runs went the same, and in which part not. Game time passes in ticks of 0.1 s: at normal speed most frames have none, so step until one has passed. Write a renderer check only for what must be seen in a frame or needs the whole game, and a browser check only for panels and clicks. Prefer another step in a check that exists to a new file: each file starts the game again.

Before you add a renderer check, look for a unit test that already plays the same story: one that does is enough. Ask of each check what would break unseen without it. "The machine drives, works and the stock adds up" is a unit test. "It is drawn from its model" or "clicking there builds it" is a renderer check, and has to assert that, not just draw it for SHALLOT_CAPTURE_DIR.

A change to text, comments, CSS or documentation needs no renderer check. A change to a check itself needs only that check.

```bash
bash tests/run.sh tests/fields.node.ts land.e2e.ts
```

It installs what is missing, uses time limits that suit this machine, and runs two checks at a time. Run it in the background and carry on with other work. Don't start other heavy work beside it: checks that share the processor time out.

## Which checks fit

| Changed | Renderer, `tests/*.node.ts` | Browser, `*.e2e.ts` |
|---|---|---|
| terrain shape, ground material | `terrain`, `overlays` | |
| terrain tools | `terrain-tools` | |
| fields, crops, soil, harvest | `fields`, `seasons` | `overlays` for soil samples |
| tillage, drills, headers, implements | the one of that name | `tillage` |
| straw, balers, bales, hay shelter | `baling`, `baling-rotation` | `tillage`, `rotations`, `hauling` for the cards |
| grass, mower, hay | `grass`, `baling`, `fields` | `overlays`, `hauling`, `paths` for the cards |
| several machines, rotations | `crew`, `rotation` | `crew`, `rotations` |
| weather, sky, light | `weather`, `seasons` | `weather` |
| watering, water tanks, sprinklers | `weather` | `rotations` for the rotation's choice |
| hauling, silos, markets | `hauling` | `hauling` |
| seed, fertilizer and herbicide stores, filling up | `seasons` | `hauling` for the store's card |
| prices, planning, orders | `economy` | `economy` |
| productions: mill, dairy, seed plant and so on | `production` | `hauling` for the card |
| animals, their barns and machines, manure | `animals`, `treatment` | `hauling` for the build menu, `rotations` |
| land, neighbours, auctions, map roads | `countryside` | `land`, `auction` |
| contracts, whose field or grain it is | `hauling` | `contracts` |
| roads, bridges | `curved-roads`, `bridges` | `paths` |
| buildings, vehicles, parking | `structures`, `parking` | `parking` |
| areas, hedges, fences | `decorations` | `decorations` |
| trees, bushes, grass | `vegetation` | |
| depth of field | `depth-of-field` | |
| console, map debugging | `map-debug` | `console` |
| dock, menus, settings, starting a game | | `settings`, `main-menu` |
| sound | | `sound` |
| `index.html`, loading, new shaders or pipelines | `terrain` | `startup` |

No renderer check takes more than a minute, most 10 to 40 seconds, and most browser checks half a minute.

Run all of them (`bash tests/run.sh renderer`, then `browser`) only when the change reaches everything: a new Shallot or Playwright version, or `tests/run.sh`, `tests/browser-helpers.ts` or `playwright.config.ts` themselves. For `src/game.ts`, run the checks of what you added to it.

## When one fails

1. Read the failure. A wrong value is a real failure: fix it, or say so. A timeout may be the machine: run that check once more, alone.
2. If it still fails, see whether CI fails on `main` too before suspecting your change: `gh api "repos/{owner}/{repo}/actions/runs?branch=main&per_page=3"`. That is cheaper than running the old code here.
3. Don't raise a time limit, skip a check or loosen it to get it to pass.

- *No WebGPU adapter*: the software driver is missing. `tests/run.sh` installs it; for a plain `bun test` install `mesa-vulkan-drivers` yourself.
- *Executable doesn't exist*: `playwright.config.ts` falls back to the Chromium in `/opt/pw-browsers`. Don't run `playwright install`.
- Renderer checks need `CI=1` here, which `tests/run.sh` sets: without it their time limits are those for a real GPU. Browser checks need no such thing.

## Renderer checks draw only what they look at

A drawn frame takes about half a second without a GPU, one that is not drawn a few hundredths. So `restDrawing(app.world)` right after `openGpuApp` stops the drawing, and `takePicture(world, size, name)` draws one picture in full, shadows included (`tests/picture.ts`). Don't attach a view for longer than that. Clicks work without one.

When a check is slow, measure before you change it: `ProfilePlugin` and the `/elapsed_gpu` paths in `DiagnosticsStore` say which pass takes the time.

## Browser checks don't draw the map

`load` and `open` in `tests/browser-helpers.ts` have the game draw at a quarter of the resolution, without shadows and without the map (`src/light-drawing.ts`). That makes a frame many times faster. The page, the panels and the clicks are the same. `startup.e2e.ts` loads the page without it, and so checks the full drawing, and so do the renderer checks. A fault in how something on the map is drawn, or a shader that is made too late, shows only in those.

`load` and `open` also turn the weather off, which would stop harvests and change yields; `weather.e2e.ts` keeps it on. Renderer checks do the same with `startInSummer` or `setMonth` from `tests/dates.ts`, or `withoutWeather` from `src/weather`.

For pictures, set `SHALLOT_CAPTURE_DIR` to a folder outside the repository. The browser then draws in full and is slow again, so prefer a renderer check, and take pictures from one check only.
