# shallot-rts

A small RTS-style terrain demo built on the [Shallot](https://github.com/dylanebert/shallot) WebGPU engine.

![overview](docs/overview.png) ![close-up](docs/closeup.png)

- **Random world**: every start (and every press of **R**) generates a new island from seeded Perlin fBm with ridged mountains and an edge falloff.
- **Height-based surfaces**: a custom Shallot material blends sand, grass, stone and snow by height. Noise breaks up the band edges, steep slopes show bare rock, and snow stays off cliffs. The surface "textures" are procedural, so there are no image assets.
- **RTS camera**: pan with WASD, the arrow keys or the screen edges; right-drag to drag the map; rotate with Q/E or middle-drag; zoom with the wheel or +/−. The camera tilts toward the horizon as you zoom in and follows the ground height.

```bash
bun install
bun run dev      # open the printed URL in a WebGPU browser (recent Chrome/Edge, Safari 26+, Firefox 141+)
```

## layout

| file | what |
| --- | --- |
| `src/terrain/noise.ts` | seeded Perlin noise + fBm |
| `src/terrain/generate.ts` | heightmap generation, `heightAt` sampler, flat grid mesh, height bands |
| `src/terrain/material.ts` | terrain shader (TypeGPU): lifts the grid from the heightmap texture, blends the four surfaces |
| `src/terrain/index.ts` | `TerrainPlugin`: heightmap texture, terrain + water entities, `regenerate(world, seed)` |
| `src/rts-camera.ts` | `RtsCameraPlugin`: focus point, yaw and zoom, eased toward input |
| `src/game.ts` | `GamePlugin`: sun, sky, the R key, and the DOM HUD |

Regenerating only rewrites the 257×257 heightmap texture. The terrain mesh is a fixed grid that the vertex shader displaces.

## checks

```bash
bun check                          # typecheck
bun test                           # noise, heightmap and camera logic
bun test ./tests/terrain.node.ts   # renders frames with the real renderer through Dawn (needs a Vulkan driver, e.g. mesa-vulkan-drivers)
bunx playwright test               # browser startup checks
```

`bun run dev`, `bun run preview` and the native shell serve the page with cross-origin isolation.
