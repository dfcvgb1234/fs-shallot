# shallot-rts

A small RTS-style terrain demo built on the [Shallot](https://github.com/dylanebert/shallot) WebGPU engine.

| Farmland preset | Highlands preset |
| --- | --- |
| ![farmland](docs/farmland.png) | ![highlands](docs/highlands.png) |

- **Layered world generation**: each terrain feature has its own seeded Perlin noise layer, and every layer has sliders in the **Terrain** panel:
  - **Land**: the broad shape. *Flatness* presses it toward open plains, which is what you want for farmland.
  - **Hills**: medium bumps and fine roughness.
  - **Mountains**: ridged peaks placed by their own mask noise. *Coverage* is the share of the map they take up, plus height, size and ridge sharpness.
  - **Lakes**: basins below the water line, with coverage, depth and size.
  - **Rivers**: winding channels with sloped valleys, with width, depth and meander size.
  - **Coast**: how much the map edge sinks into the sea, from running off the edge to an island.
  - **Surfaces**: beach top, rock line and snow line. These only recolor, without regenerating.
- **Map size** of 128, 256, 512 or 1024 m per side, plus a seed field and **presets** (Farmland, Balanced, Highlands, Lake district, Archipelago). The panel shows the share of land that is flat enough to farm and how much is water.
- Maps build in a **Web Worker**, so the view keeps running while you drag a slider.
- **FPS counter** (top left): frames the engine ran per second, with average and worst frame time.
- **Height-based surfaces**: a custom Shallot material blends sand, grass, stone and snow by height. Noise breaks up the band edges, steep slopes show bare rock, and snow stays off cliffs.
- **RTS camera**: pan with WASD, the arrow keys or the screen edges; right-drag to drag the map; rotate with Q/E or middle-drag; zoom with the wheel or +/−. **R** gives a new seed with the same settings.

```bash
bun install
bun run dev      # open the printed URL in a WebGPU browser (recent Chrome/Edge, Safari 26+, Firefox 141+)
```

## layout

| file | what |
| --- | --- |
| `src/terrain/noise.ts` | seeded Perlin noise + fBm |
| `src/terrain/generate.ts` | `TerrainSettings`, presets, the layered generator, `heightAt`, farmable/water stats, the grid mesh |
| `src/terrain/worker.ts` | builds heightmaps off the main thread |
| `src/terrain/material.ts` | terrain shader (TypeGPU): lifts the grid from the heightmap texture, blends the four surfaces |
| `src/terrain/index.ts` | `TerrainPlugin`: heightmap texture, terrain + water entities, `regenerate` / `requestRegenerate` |
| `src/rts-camera.ts` | `RtsCameraPlugin`: focus point, yaw and zoom, eased toward input; limits follow the map size |
| `src/frame-stats.ts` | counts engine frames for the FPS readout |
| `src/ui.ts` | the HUD: FPS counter, camera help, terrain panel |
| `src/game.ts` | `GamePlugin`: sun, sky and the R key |

Heights are absolute meters, with the water at 0. Coverage sliders use the mask value at that percentile of the map, so 0.25 means about a quarter of the map. Changing the terrain only rewrites the 513×513 heightmap texture and the grid's scale. The terrain mesh is a fixed grid that the vertex shader displaces.

## checks

```bash
bun check                          # typecheck
bun test                           # noise, heightmap and camera logic
bun test ./tests/terrain.node.ts   # renders frames with the real renderer through Dawn (needs a Vulkan driver, e.g. mesa-vulkan-drivers)
bunx playwright test               # browser startup checks
```

`bun run dev`, `bun run preview` and the native shell serve the page with cross-origin isolation.
