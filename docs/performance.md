# Performance

## Measuring

- `bench` in the console goes through fixed views and prints frames per second, the mean frame and the slowest 1%, with blur, grass, crops and shadows switched off in turn, and crops with the quicker shadows. Compare runs at the same window size and on the same map.
- `?profile` in the address adds the engine's profiler (F3), and time on the graphics card to what `bench` prints.
- `?stress=500` starts on an 8 km map with that many machines and their fields, at work.
- `bun test ./tests/scale.node.ts` prints the processor time of every system. `SCALE_MACHINES` sets how many machines there are.

## What a frame costs

- **What the camera sees**: grass, crops, trees, bales, animals and the parts of machines are only laid out near the camera, and what is built is only looked at again when its version changes.
- **What is at work**: machines drive in every step but are posed once a frame, and those that rest in their bay only now and then. Haulers look for new loads every half second of game time. A round of all rotations is spread over frames on farms with more than 40 fields.
- **What is not at work**: a search is dearest when it finds nothing, as it is made again and again. So first look up once what there is to do, and only then who could do it (`offers` in `src/haul/index.ts`, `dispatch` in `src/fields/treatment.ts`). At 30× a driving step of more than about 3 ms can't keep up: each frame then has more steps to catch up with, up to 30. Lists that stay the same for all steps of a frame come from `finished` in `src/structures/finished.ts`, and sums over all stores from `summed` in `src/haul/goods-jobs.ts`.
- **When it is too much after all**: driving gets at most 8 ms of a frame (`Clock.budget`, set in `src/app.ts`). What doesn't fit isn't caught up: the clock goes slower than its button says, never below 1×, and the top bar shows how fast it really goes. Checks run without that limit. `bench` prints the real speed and what a step costs for each view.
- **What a pixel shows**: the ground's shader works out fields, yards and roads only where they are, and the crop's only the plant that stands there. A new surface or crop belongs in a branch of its own, with `fwidth` outside it.

- **What hides what**: a crop pixel is dear, because the engine reads the shadow maps before the crop's shader can tell that it is a gap. So crops are drawn from near to far, for the graphics card to skip what is hidden. The engine draws meshes in the order they were added but the copies of one mesh in any order, so each distance has a mesh of its own, with its tufts sorted for each side the camera can be on (`nearFirst` in `src/fields/crops.ts`).
- **Shadows**: three maps up close and two from about 70 m up. The quicker setting reads them once a pixel, the sharp one nine times.

All levels of a mesh whose shader hangs on exact positions, such as the grass, need the same bounds: the engine stores positions as fractions of them.

## Maps larger than 8 km

What stands in the way, none of it changed yet:

- **Heights**: `RESOLUTION` is 1,025 samples a side whatever the size, so they are 8 m apart at 8 km and would be 16 m at 16 km, too coarse for rivers and slopes. It takes more samples, best in tiles loaded near the camera.
- **Pages**: `TABLE` in `src/terrain/ground.ts` has 128 pages of 64 m a side, which is 8,192 m exactly. A table of 256 does for 16 km.
- **Page atlas**: 128 pages across and at most 8,192 texels high, so 16,384 pages, or 67 km² of ground with fields, crops, roads or yards on it. A fully built 16 km map would need up to four times that: more layers, or only the pages near the camera on the graphics card.
- **Fields**: a cell holds the number of its field in 13 bits, so 8,191 of them.
- **Precision**: places are 32-bit floats, a millimeter apart at 8 km from the middle, which is enough for 16 km.
