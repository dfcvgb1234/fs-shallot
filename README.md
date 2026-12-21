# shallot-rts

A small RTS-style terrain demo built on the [Shallot](https://github.com/dylanebert/shallot) WebGPU engine.

| Farmland preset | Highlands preset | A selected field | Wheat | Harvesting |
| --- | --- | --- | --- | --- |
| ![farmland](docs/farmland.png) | ![highlands](docs/highlands.png) | ![field](docs/fields.png) | ![wheat](docs/wheat.png) | ![harvest](docs/harvest.png) |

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
- **Fields**: outline a field on the terrain and see what it is worth farming.
  - Press **F** or **Draw field**, then left-click the ground to place corners. Click the first corner, double-click or press **Enter** to close it. **Backspace** removes the last corner; **Esc** cancels. Outlines that cross themselves and fields under 50 m² are refused.
  - Left-click a field (or pick it in the **Fields** list) to select it. The card in the bottom left shows its size (area, surface area following the slope, perimeter), terrain (elevation, slope, farmable share, water, rock), simulated soil (texture class, sand/silt/clay, pH, organic matter, moisture, drainage), a fertility score, suggested crops and warnings. Rename it in the card; **Delete** removes it.
  - Soil is simulated from the terrain plus its own seeded noise: sandier near beaches, clay in low basins, silt on floodplains, wetter near water. The same seed always gives the same soil.
  - Fields show as tilled brown soil with lighter furrow ridges, drawn by the terrain shader, and they follow the terrain when it is regenerated.
  - **Crops**: switch **Wheat** on in the field card to grow ripe golden wheat, swaying in the wind. It grows on the dry, gentle ground inside the field and skips water, beaches, rock and steep banks. The card says whether wheat suits the field's soil.
  - **Harvesting**: with wheat planted, **Harvest with harvester** sends a combine harvester to a random point on the field's edge. It drives back and forth in lanes parallel to the field's longest edge, and the wheat it drives over is cut, leaving pale stubble. The card shows its progress. Turning the wheat off and on again replants the field. Regenerating the terrain resets harvests.
- **Vehicles**: every machine is a `Vehicle`, with standard values for top speed, working speed, acceleration, braking, turn speed, size and fuel. It drives a list of waypoints, slowing for corners and for its stop, and slows to working speed on working stretches. Four category classes extend it with their own standards:
  - `Harvester`: harvest width, grain tank, unload rate (and a header part as wide as the cut).
  - `Tractor`: engine power, tow capacity, widest implement.
  - `Truck`: cargo mass and volume, unload rate.
  - `Support`: service range, supply capacity and rate.

  Vehicles are drawn from a glTF/GLB model when they name one (`asset`, a path under `public/`, and `modelScale`), else as boxes. The model's frame is the vehicle's: x left, y up from the ground, z forward. Its nodes are posed every frame: nodes named `Wheel…` roll with the distance driven and the steered axle (`steering`: front, or rear on combines) turns into corners. The body pitches and rolls with the ground. The combine (`public/models/combine.glb`, at 1.5× scale with a 5 m header) also turns its `Reel` and `Header_Auger` while cutting, and swings its `Unloading_Auger` out to the left while `unloading` is set. A category or model animates other parts by overriding `nodeMotion`.

  A model extends a category and overrides only what differs. To add one, write a class in `src/vehicles/models.ts` and add it to `VEHICLE_MODELS`:

  ```ts
  export class WideCombine extends Harvester {
    readonly model = "Wide combine";
    harvestWidth = 9;
    grainTankCapacity = 12000;
  }
  ```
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
| `src/terrain/soil.ts` | simulated soil per heightmap sample, texture class, fertility, crop suggestions |
| `src/fields/geometry.ts` | polygon area, perimeter, point-in-polygon, self-intersection, cells inside |
| `src/fields/stats.ts` | `fieldStats`: size, terrain and soil statistics for one field |
| `src/fields/index.ts` | `FieldsPlugin`: drawing, selecting, renaming and deleting fields; outlines and the field-id texture |
| `src/fields/crops.ts` | `CropsPlugin`: places wheat tufts in a field and builds one mesh per planted field |
| `src/fields/harvest.ts` | `HarvestPlugin`: lane planning, the harvest job for a `Harvester` vehicle, and the cut mask the terrain and wheat shaders read |
| `src/fields/wheat-material.ts` | wheat shader (TypeGPU): procedural stalks and ears on cut-out cards, with wind sway |
| `src/vehicles/vehicle.ts` | `Vehicle`: the base class, with standard values, path driving, fuel, terrain tilt, and its model (or box) entities |
| `src/vehicles/rig.ts` | quaternion and pose helpers for posing a model's nodes |
| `src/vehicles/categories.ts` | `Harvester`, `Tractor`, `Truck`, `Support`: category classes with their standard values |
| `src/vehicles/models.ts` | concrete models (`CombineHarvester`, `CompactCombine`, `UtilityTractor`, `GrainTruck`, `FuelBowser`) and `VEHICLE_MODELS` |
| `src/vehicles/index.ts` | `VehiclesPlugin`: loads the vehicle models, the vehicle list, `addVehicle` / `removeVehicle`, and the system that drives them |
| `src/picking.ts` | screen-to-terrain rays and terrain-to-screen projection |
| `src/rts-camera.ts` | `RtsCameraPlugin`: focus point, yaw and zoom, eased toward input; limits follow the map size |
| `src/frame-stats.ts` | counts engine frames for the FPS readout |
| `src/ui.ts` | the HUD: FPS counter, camera help, terrain panel |
| `src/ui-fields.ts` | the Fields panel section and the selected field's card |
| `public/models/combine.glb` | the low-poly combine: body, wheels, unloading auger, header with cross auger and reel |
| `src/game.ts` | `GamePlugin`: sun, sky and the R key |

Heights are absolute meters, with the water at 0. Coverage sliders use the mask value at that percentile of the map, so 0.25 means about a quarter of the map. Changing the terrain only rewrites the 513×513 heightmap texture and the grid's scale. The terrain mesh is a fixed grid that the vertex shader displaces.

## checks

```bash
bun check                          # typecheck
bun test                           # noise, heightmap, camera, picking, geometry, soil, crop, harvest-path and vehicle logic
bun test ./tests/terrain.node.ts   # renders frames with the real renderer through Dawn (needs a Vulkan driver, e.g. mesa-vulkan-drivers)
bun test ./tests/fields.node.ts    # draws a field with simulated clicks, checks the soil, wheat, harvest and stats in the frame
bunx playwright test               # browser startup checks
```

`bun run dev`, `bun run preview` and the native shell serve the page with cross-origin isolation.
